'use strict';

// Shared scene evidence model and event receipt pairing.
// Embedded into the generated userscript alongside server/guards.cjs.
const PROTOCOL_VERSION = 2;
const SCENE_GAP_LIMIT = 2 * 3600 * 1000;
const ENDED_REOPEN_GRACE = 10 * 60 * 1000;
const FUTURE_SKEW_LIMIT = 120 * 1000;
const RECOVERY_MIN_SPAN_MS = 60 * 1000;
const MAX_TIME_MS = 8640000000000000;
const RECEIVED_SOURCE_ORDER = ['desktop-ws', 'userscript-ws', 'userscript-dom', 'desktop-poll', 'userscript-poll', 'legacy', 'unknown', ''];

const evMillis = value => Number.isSafeInteger(Number(value)) && Number(value) > 0 && Number(value) <= MAX_TIME_MS ? Number(value) : 0;
const evStr = (value, max = 400) => String(value ?? '').slice(0, max);
const isShutdownInferredId = id => typeof id === 'string' && id.startsWith('desktop-shutdown:');

function evRangesUnion(ranges) {
    const grouped = [];
    const valid = (Array.isArray(ranges) ? ranges : [])
        .filter(range => Array.isArray(range) && evMillis(range[0]) && evMillis(range[1]) >= evMillis(range[0]));
    for (const [from, to] of valid.map(values => [Number(values[0]), Number(values[1])]).sort((a, b) => a[0] - b[0])) {
        const last = grouped.at(-1);
        if (last && from <= last[1]) last[1] = Math.max(last[1], to);
        else grouped.push([from, to]);
    }
    return grouped;
}

function receivedSourceRank(src) {
    const idx = RECEIVED_SOURCE_ORDER.indexOf(String(src || ''));
    return idx >= 0 ? idx : RECEIVED_SOURCE_ORDER.length;
}

function mergeReceivedPair(old, row) {
    const aTime = evMillis(old?.receivedAt);
    const bTime = evMillis(row?.receivedAt);
    const aSrc = evStr(old?.receivedSource || (aTime ? (old?.source === 'dom' ? 'userscript-dom' : old?.source || 'unknown') : ''), 60);
    const bSrc = evStr(row?.receivedSource || (bTime ? (row?.source === 'dom' ? 'userscript-dom' : row?.source || 'unknown') : ''), 60);
    if (!aTime && !bTime) return null;
    if (aTime && !bTime) return { receivedAt: aTime, receivedSource: aSrc || 'unknown' };
    if (!aTime && bTime) return { receivedAt: bTime, receivedSource: bSrc || 'unknown' };
    if (aTime < bTime) return { receivedAt: aTime, receivedSource: aSrc || 'unknown' };
    if (bTime < aTime) return { receivedAt: bTime, receivedSource: bSrc || 'unknown' };
    const ra = receivedSourceRank(aSrc), rb = receivedSourceRank(bSrc);
    if (ra < rb) return { receivedAt: aTime, receivedSource: aSrc || 'unknown' };
    if (rb < ra) return { receivedAt: bTime, receivedSource: bSrc || 'unknown' };
    const ka = String(old?.key || ''), kb = String(row?.key || '');
    return ka <= kb
        ? { receivedAt: aTime, receivedSource: aSrc || 'unknown' }
        : { receivedAt: bTime, receivedSource: bSrc || 'unknown' };
}

function deriveSceneState(scene) {
    if (!scene) return 'UNKNOWN';
    const live = evMillis(scene.lastLiveAt);
    const ended = evMillis(scene.endEvidenceAt);
    const inferredAt = evMillis(scene.inferredAt);
    if (ended > 0 && ended >= live) return 'ENDED';
    if (inferredAt > 0 && inferredAt >= live) return 'INFERRED_ENDED';
    if (live > 0) return 'LIVE';
    return 'UNKNOWN';
}

function sceneClosedEvidence(scene) {
    const state = deriveSceneState(scene);
    if (state === 'ENDED') {
        const at = evMillis(scene.endEvidenceAt);
        return { state, at, id: evStr(scene.endEvidenceId || (at ? 'end:' + scene.id + ':' + at : ''), 180) };
    }
    if (state === 'INFERRED_ENDED') {
        const at = evMillis(scene.inferredAt);
        return { state, at, id: evStr(scene.inferredId || (at ? 'inf:' + scene.id + ':' + at : ''), 180) };
    }
    return { state, at: 0, id: '' };
}

function normalizeLegacyScene(scene) {
    if (!scene || typeof scene !== 'object') return null;
    const startedAt = evMillis(scene.startedAt);
    const lastLiveAt = evMillis(scene.lastLiveAt);
    const legacyEnded = evMillis(scene.endedAt);
    const protocolVersion = Number(scene.protocolVersion) || 1;
    let endEvidenceAt = evMillis(scene.endEvidenceAt);
    let endEvidenceSource = evStr(scene.endEvidenceSource || '', 60);
    let endEvidenceId = evStr(scene.endEvidenceId || '', 180);
    let endOccurredAt = evMillis(scene.endOccurredAt) || null;
    let inferredAt = evMillis(scene.inferredAt);
    let inferredSource = evStr(scene.inferredSource || '', 60);
    let inferredId = evStr(scene.inferredId || '', 180);
    let estimatedEndedAt = evMillis(scene.estimatedEndedAt);

    if (!endEvidenceAt && legacyEnded > 0 && !(protocolVersion >= 2 && inferredAt > 0 && !endEvidenceAt)) {
        endEvidenceAt = legacyEnded;
        endEvidenceSource = endEvidenceSource || 'legacy-unknown';
        endEvidenceId = endEvidenceId || ('legacy:' + (scene.id || '') + ':' + legacyEnded);
    }
    return {
        ...scene,
        startedAt,
        lastLiveAt,
        endEvidenceAt,
        endEvidenceSource,
        endEvidenceId,
        endOccurredAt,
        inferredAt,
        inferredSource,
        inferredId,
        estimatedEndedAt,
        protocolVersion
    };
}

function mergeTitleHistories(items) {
    const ordered = new Map();
    for (const item of items) {
        if (!item) continue;
        const entries = Array.isArray(item.titleHistory) && item.titleHistory.length
            ? item.titleHistory
            : (item.title ? [{ title: item.title, at: evMillis(item.titleAt) || evMillis(item.lastLiveAt) || evMillis(item.startedAt) }] : []);
        for (const entry of entries) {
            const title = evStr(entry?.title, 400).trim();
            const at = evMillis(entry?.at);
            if (title && at) ordered.set(JSON.stringify([at, title]), { title, at });
        }
    }
    return [...ordered.values()]
        .sort((a, b) => a.at - b.at || a.title.localeCompare(b.title))
        .filter((entry, index, history) => index === 0 || history[index - 1].title !== entry.title);
}

function validateRecoveryProof(recovery, sceneId, closed, incomingLive, now) {
    if (!recovery || typeof recovery !== 'object') {
        return { ok: false, reason: 'recovery_unverified' };
    }
    if (recovery.sceneId && recovery.sceneId !== sceneId) {
        return { ok: false, reason: 'recovery_scene_mismatch' };
    }
    const from = evMillis(recovery.from);
    const to = evMillis(recovery.to);
    const targetEndAt = evMillis(recovery.targetEndAt);
    const targetEndId = evStr(recovery.targetEndId || '', 180);
    const samples = Number(recovery.samples) || 0;
    const wsOk = recovery.wsAuthenticated === true;
    const span = to >= from ? to - from : 0;

    if (!from || !to || span < RECOVERY_MIN_SPAN_MS || samples < 2 || !wsOk) {
        return { ok: false, reason: 'recovery_insufficient_proof' };
    }
    if (to > now + FUTURE_SKEW_LIMIT || from > now + FUTURE_SKEW_LIMIT) {
        return { ok: false, reason: 'future_clock_skew' };
    }
    // Must explicitly identify and strictly match the current closed evidence,
    // and the verification window must occur strictly after the closed evidence.
    if (closed.at > 0) {
        if (!targetEndId || (closed.id && targetEndId !== closed.id)) {
            return { ok: false, reason: 'recovery_target_mismatch' };
        }
        if (targetEndAt !== closed.at) {
            return { ok: false, reason: 'recovery_target_mismatch' };
        }
        if (from <= closed.at || to <= closed.at) {
            return { ok: false, reason: 'recovery_stale_window' };
        }
    }
    if (incomingLive > 0 && to < closed.at) {
        return { ok: false, reason: 'recovery_stale_window' };
    }
    return { ok: true, reason: '' };
}


// A snapshot can cross several offline breaks. Link each verified recovery to
// its predecessor so a receiver can walk back to its own exact closing event.
// The ID is deterministic across the browser and the desktop, including replay.
function canonicalRecovery(raw, scene, now, previousId = '') {
    if (!raw || raw.sceneId !== scene.id || typeof raw.targetEndId !== 'string' ||
        !raw.targetEndId || raw.targetEndId.length > 180) return null;
    const at = evMillis(raw.targetEndAt), from = evMillis(raw.from), to = evMillis(raw.to);
    if (at < scene.startedAt || to > scene.lastLiveAt || !Number.isSafeInteger(raw.samples)) return null;
    if (!validateRecoveryProof(raw, scene.id, {at, id:raw.targetEndId}, scene.lastLiveAt, now).ok) return null;
    const recoveryId = JSON.stringify([scene.id, at, raw.targetEndId, from, to]);
    if (raw.recoveryId != null && raw.recoveryId !== recoveryId) return null;
    const parent = raw.previousRecoveryId ?? previousId;
    if (typeof parent !== 'string' || parent.length > 1500 || parent === recoveryId) return null;
    return {
        sceneId: scene.id, targetEndAt: at, targetEndId: raw.targetEndId,
        from, to, source: evStr(raw.source || 'v2-sync', 60),
        wsAuthenticated: true, samples: raw.samples, recoveryId, previousRecoveryId: parent
    };
}

function recoveryList(scene, now) {
    if (!scene) return [];
    const list = Array.isArray(scene.recoveryHistory) ? scene.recoveryHistory : [];
    return [...list, scene.lastRecovery].map(p => canonicalRecovery(p, scene, now)).filter(Boolean);
}

function unionRecoveries(records) {
    const byId = new Map();
    for (const p of records) {
        const prior = byId.get(p.recoveryId);
        // Prefer a linked copy to the same proof sent by an earlier v2 client.
        if (!prior || Number(!!p.previousRecoveryId) > Number(!!prior.previousRecoveryId) ||
            (!!p.previousRecoveryId === !!prior.previousRecoveryId && JSON.stringify(p) < JSON.stringify(prior))) {
            byId.set(p.recoveryId, p);
        }
    }
    return [...byId.values()].sort((a,b) => a.targetEndAt - b.targetEndAt ||
        a.to - b.to || (a.recoveryId < b.recoveryId ? -1 : 1));
}

function recoveryPath(scene, closed, history, head, now) {
    const raw = scene.recovery || scene.lastRecovery;
    // Preserve the detailed legacy rejection reasons, even for malformed rows.
    const fallback = validateRecoveryProof(raw, scene.id, closed, scene.lastLiveAt, now);
    if (!head) return { reason: fallback.reason || 'recovery_invalid_proof' };
    // A proof for an earlier interruption must not skip a later known ending.
    for (const [at,id] of [[scene.endEvidenceAt,scene.endEvidenceId],[scene.inferredAt,scene.inferredId]]) {
        if (at && at < scene.lastLiveAt && (at > head.targetEndAt ||
            (at === head.targetEndAt && id && id !== head.targetEndId))) {
            return { reason: 'recovery_target_mismatch' };
        }
    }
    const byId = new Map(history.map(p => [p.recoveryId,p]));
    const path = [];
    for (let p = head; p; ) {
        path.push(p);
        if (p.targetEndAt === closed.at && p.targetEndId === closed.id) return { path: path.reverse() };
        if (p.targetEndAt <= closed.at || !p.previousRecoveryId) break;
        const prev = byId.get(p.previousRecoveryId);
        // Strict time ordering also makes cycles impossible.
        if (!prev || prev.to > p.targetEndAt) return { reason: 'recovery_history_incomplete' };
        p = prev;
    }
    return { reason: 'recovery_target_mismatch' };
}

function isInOfflineInterval(scene, time) {
    const t = evMillis(time);
    if (!t || !scene || !Array.isArray(scene.offlineIntervals) || !scene.offlineIntervals.length) return false;
    return scene.offlineIntervals.some(range => Array.isArray(range) && t > evMillis(range[0]) && t < evMillis(range[1]));
}

function maxCoverageEnd(ranges) {
    let maxEnd = 0;
    for (const r of (Array.isArray(ranges) ? ranges : [])) {
        if (Array.isArray(r) && evMillis(r[1]) > maxEnd) maxEnd = evMillis(r[1]);
    }
    return maxEnd;
}

/**
 * Validates incoming scene evidence and merges it with existing scene state.
 * Returns { scene, events, rejected, reason, diagnostics, revivalBlocked }.
 */
function validateAndMergeScene(rawOld, rawIncoming, ctx = {}) {
    const now = evMillis(ctx.now) || Date.now();
    const nextSceneStartedAt = evMillis(ctx.nextSceneStartedAt);
    const old = rawOld ? normalizeLegacyScene(rawOld) : null;
    const incoming = normalizeLegacyScene(rawIncoming);
    const events = [];
    const diagnostics = [];

    if (!incoming || !incoming.id || !incoming.room || !incoming.startedAt) {
        return { scene: old, events, rejected: true, reason: 'invalid_scene', diagnostics, revivalBlocked: false };
    }
    if (incoming.startedAt > now + FUTURE_SKEW_LIMIT) {
        return { scene: old, events, rejected: true, reason: 'future_clock_skew', diagnostics, revivalBlocked: false };
    }

    const isV2 = incoming.protocolVersion >= PROTOCOL_VERSION;
    const src = evStr(ctx.source || incoming.evidenceSource || (isV2 ? 'v2-sync' : 'legacy'), 60);
    const futureLimit = now + FUTURE_SKEW_LIMIT;

    // 1. Check future clock skew on incoming timestamps.
    let incomingLive = incoming.lastLiveAt;
    let incomingEnd = incoming.endEvidenceAt;
    let incomingInferred = incoming.inferredAt;
    let incomingEstEnd = incoming.estimatedEndedAt;
    let skewBlocked = false;

    if (incomingLive > futureLimit) {
        skewBlocked = true;
        incomingLive = 0;
        diagnostics.push('future_clock_skew:lastLiveAt');
        events.push({
            eventId: 'skew:live:' + incoming.id + ':' + incoming.lastLiveAt,
            sceneId: incoming.id, room: incoming.room, type: 'EVIDENCE_QUARANTINED',
            reason: 'future_clock_skew', source: src, observedAt: now, occurredAt: null,
            details: { field: 'lastLiveAt', value: incoming.lastLiveAt }
        });
    }
    if (incomingEnd > futureLimit) {
        skewBlocked = true;
        incomingEnd = 0;
        diagnostics.push('future_clock_skew:endEvidenceAt');
        events.push({
            eventId: 'skew:end:' + incoming.id + ':' + incoming.endEvidenceAt,
            sceneId: incoming.id, room: incoming.room, type: 'EVIDENCE_QUARANTINED',
            reason: 'future_clock_skew', source: src, observedAt: now, occurredAt: null,
            details: { field: 'endEvidenceAt', value: incoming.endEvidenceAt }
        });
    }
    if (incomingInferred > futureLimit) {
        skewBlocked = true;
        incomingInferred = 0;
        diagnostics.push('future_clock_skew:inferredAt');
        events.push({
            eventId: 'skew:inf:' + incoming.id + ':' + incoming.inferredAt,
            sceneId: incoming.id, room: incoming.room, type: 'EVIDENCE_QUARANTINED',
            reason: 'future_clock_skew', source: src, observedAt: now, occurredAt: null,
            details: { field: 'inferredAt', value: incoming.inferredAt }
        });
    }

    const oldClosed = sceneClosedEvidence(old);
    const oldState = oldClosed.state;
    const oldLive = evMillis(old?.lastLiveAt);
    const oldEnd = evMillis(old?.endEvidenceAt);
    const oldInferred = evMillis(old?.inferredAt);
    const oldEstEnd = evMillis(old?.estimatedEndedAt);
    const oldRefEnd = old ? (oldEnd || oldInferred || oldLive || old.startedAt) : 0;

    // 2. Check whether incoming attempts to revive a closed or superseded scene.
    let revivalBlocked = false;
    let blockReason = '';
    const existing = unionRecoveries(recoveryList(old, now));
    const received = isV2 ? recoveryList(incoming, now) : [];
    // A freshly verified local observation has no link yet. Never invent links
    // for a forwarded lastRecovery or use a time interval as proof.
    const parent = existing.at(-1);
    const fresh = isV2 && incoming.recovery ? canonicalRecovery(incoming.recovery, incoming, now,
        parent && parent.to <= evMillis(incoming.recovery.targetEndAt) ? parent.recoveryId : '') : null;
    if (fresh) received.push(fresh);
    const combined = unionRecoveries([...existing, ...received]);
    const head = incoming.recovery ? fresh : canonicalRecovery(incoming.lastRecovery, incoming, now);
    const incomingIsSelfClosed = (incomingEnd > 0 && incomingEnd >= incomingLive) || (incomingInferred > 0 && incomingInferred >= incomingLive);

    if (nextSceneStartedAt > 0 && incomingLive > 0 && (!old || oldClosed.at === 0 || incomingLive > oldClosed.at)) {
        // A newer scene already exists for this room: never allow reopening into LIVE,
        // and never advance lastLiveAt beyond nextSceneStartedAt.
        if (!incomingIsSelfClosed || incomingLive > nextSceneStartedAt) {
            revivalBlocked = true;
            blockReason = 'newer_scene_exists';
            diagnostics.push('newer_scene_exists');
            if (oldClosed.at > 0) incomingLive = 0;
            else incomingLive = Math.min(incomingLive, nextSceneStartedAt);
            events.push({
                eventId: 'block:newer:' + incoming.id + ':' + incoming.lastLiveAt,
                sceneId: incoming.id, room: incoming.room, type: 'REVIVAL_BLOCKED',
                reason: 'newer_scene_exists', source: src, observedAt: now, occurredAt: null,
                details: { attemptedLiveAt: incoming.lastLiveAt, nextSceneStartedAt }
            });
        }
    } else if (old && oldClosed.at > 0 && incomingLive > oldClosed.at) {
        if (isV2) {
            const check = recoveryPath(incoming, oldClosed, combined, head, now);
            if (!check.path || skewBlocked) {
                revivalBlocked = true;
                blockReason = check.reason || 'future_clock_skew';
                incomingLive = 0;
                if (incomingEnd > oldEnd) {
                    // Do not let an unverified revival fabricate a newer endEvidenceAt either.
                    incomingEnd = 0;
                }
                if (incomingInferred > oldInferred) { incomingInferred = 0; incomingEstEnd = 0; }
                diagnostics.push(blockReason);
                events.push({
                    eventId: 'block:' + blockReason + ':' + incoming.id + ':' + incoming.lastLiveAt + ':' + oldClosed.at,
                    sceneId: incoming.id, room: incoming.room, type: 'REVIVAL_BLOCKED',
                    reason: blockReason, source: src, observedAt: now, occurredAt: null,
                    details: { attemptedLiveAt: incoming.lastLiveAt, closedAt: oldClosed.at, closedId: oldClosed.id }
                });
            }
        } else {
            // Legacy v1 compatibility screen: 10m reopen grace / 2h gap limit.
            const staleLegacy = Boolean(
                (oldEnd > 0 && incomingLive - oldEnd > ENDED_REOPEN_GRACE) ||
                (oldRefEnd > 0 && incomingLive - oldRefEnd > SCENE_GAP_LIMIT)
            );
            if (staleLegacy) {
                revivalBlocked = true;
                blockReason = 'legacy_stale_revival';
                incomingLive = 0;
                if (incomingEnd > oldEnd && incomingEnd - oldEnd > SCENE_GAP_LIMIT) incomingEnd = 0;
                diagnostics.push('legacy_stale_revival');
                events.push({
                    eventId: 'block:legacy:' + incoming.id + ':' + incoming.lastLiveAt + ':' + oldClosed.at,
                    sceneId: incoming.id, room: incoming.room, type: 'REVIVAL_BLOCKED',
                    reason: 'legacy_stale_revival', source: src, observedAt: now, occurredAt: null,
                    details: { attemptedLiveAt: incoming.lastLiveAt, closedAt: oldClosed.at }
                });
            }
        }
    } else if (!isV2 && old && oldRefEnd > 0 && incomingLive > oldRefEnd + SCENE_GAP_LIMIT) {
        // Legacy >2h gap protection on an unclosed scene.
        revivalBlocked = true;
        blockReason = 'legacy_gap_limit';
        incomingLive = 0;
        diagnostics.push('legacy_gap_limit');
    }

    // 3. Merge trustworthy historical coverage, offlineIntervals, and titleHistory even when revival was blocked.
    const oldOffline = Array.isArray(old?.offlineIntervals) ? old.offlineIntervals : [];
    const incomingOffline = Array.isArray(incoming.offlineIntervals) ? incoming.offlineIntervals : [];
    const history = revivalBlocked || skewBlocked ? existing : combined;
    const priorIds = new Set(existing.map(p => p.recoveryId));
    const derivedOffline = [];
    for (const p of history) {
        if (!isShutdownInferredId(p.targetEndId)) derivedOffline.push([p.targetEndAt, p.from]);
        if (priorIds.has(p.recoveryId)) continue;
        events.push({
            eventId: 'reopen:' + incoming.id + ':' + p.targetEndAt + ':' + p.to,
            sceneId: incoming.id, room: incoming.room, type: 'REOPENED',
            reason: isShutdownInferredId(p.targetEndId) ? 'shutdown_reconciled' : 'verified_recovery',
            source: p.source, observedAt: p.to, occurredAt: null,
            details: { from: p.from, to: p.to, targetEndAt: p.targetEndAt, targetEndId: p.targetEndId, recoveryId: p.recoveryId }
        });
    }
    const mergedOfflineIntervals = evRangesUnion([
        ...oldOffline,
        ...((!revivalBlocked && !skewBlocked) ? incomingOffline : []),
        ...derivedOffline
    ].filter(r => Array.isArray(r) && evMillis(r[0]) >= incoming.startedAt && evMillis(r[1]) > evMillis(r[0]) && evMillis(r[1]) <= futureLimit));

    const oldCov = Array.isArray(old?.coverage) ? old.coverage : [];
    const maxOldCovEnd = maxCoverageEnd(oldCov) || oldRefEnd;
    const rawIncomingCov = Array.isArray(incoming.coverage) ? incoming.coverage : [];
    const filteredCov = rawIncomingCov.filter(range => {
        if (!Array.isArray(range)) return false;
        const a = evMillis(range[0]), b = evMillis(range[1]);
        if (!a || !b || b < a) return false;
        if (b > futureLimit || a > futureLimit) return false;
        if (revivalBlocked && !isV2 && old && maxOldCovEnd && a > maxOldCovEnd + SCENE_GAP_LIMIT) return false;
        if (revivalBlocked && oldClosed.at > 0 && a > oldClosed.at) return false;
        if (nextSceneStartedAt > 0 && a > nextSceneStartedAt) return false;
        return true;
    });
    const mergedCoverage = evRangesUnion([...oldCov, ...filteredCov]);

    const mergedTitleHistory = mergeTitleHistories([
        old,
        (!revivalBlocked && !skewBlocked) ? incoming : (
            // Still accept valid historical explicit titleHistory entries within bounds,
            // without synthesizing a fallback entry that mutates an existing title's timestamp.
            {
                titleHistory: (Array.isArray(incoming.titleHistory) ? incoming.titleHistory : [])
                    .filter(e => {
                        const at = evMillis(e?.at);
                        if (!at || at > futureLimit) return false;
                        if (revivalBlocked && oldClosed.at > 0 && at > oldClosed.at) return false;
                        if (nextSceneStartedAt > 0 && at > nextSceneStartedAt) return false;
                        return true;
                    })
            }
        )
    ]);

    // 4. Merge evidence timestamps monotonically (commutative/associative/idempotent on validated evidence).
    const mergedLive = Math.max(oldLive, incomingLive);

    let mergedEnd = oldEnd;
    let mergedEndSource = old?.endEvidenceSource || '';
    let mergedEndId = old?.endEvidenceId || '';
    let mergedEndOccurredAt = old?.endOccurredAt || null;
    if (incomingEnd > mergedEnd) {
        mergedEnd = incomingEnd;
        mergedEndSource = incoming.endEvidenceSource || src;
        mergedEndId = incoming.endEvidenceId || ('end:' + incoming.id + ':' + incomingEnd);
        mergedEndOccurredAt = incoming.endOccurredAt || null;
    } else if (incomingEnd > 0 && incomingEnd === mergedEnd && !mergedEndId && incoming.endEvidenceId) {
        mergedEndId = incoming.endEvidenceId;
        mergedEndSource = mergedEndSource || incoming.endEvidenceSource || src;
    }

    let mergedInferred = oldInferred;
    let mergedInferredSource = old?.inferredSource || '';
    let mergedInferredId = old?.inferredId || '';
    if (incomingInferred > mergedInferred || (
        incomingInferred > 0 && incomingInferred === mergedInferred &&
        mergedInferredSource === 'desktop-shutdown' && incoming.inferredSource && incoming.inferredSource !== 'desktop-shutdown'
    )) {
        mergedInferred = incomingInferred;
        mergedInferredSource = incoming.inferredSource || src;
        mergedInferredId = incoming.inferredId || ('inf:' + incoming.id + ':' + incomingInferred);
    }

    let mergedEstEnd = Math.max(oldEstEnd, incomingEstEnd);

    // If a newer scene already exists and this scene is neither ENDED nor INFERRED_ENDED,
    // infer it ended at observation time so it cannot stay LIVE.
    if (nextSceneStartedAt > 0 && !(mergedEnd > 0 && mergedEnd >= mergedLive) && !(mergedInferred > 0 && mergedInferred >= mergedLive)) {
        const inferAt = Math.max(now, mergedLive, nextSceneStartedAt);
        mergedInferred = Math.max(mergedInferred, inferAt);
        mergedInferredSource = mergedInferredSource || 'next-scene-constraint';
        mergedInferredId = mergedInferredId || ('inf-next:' + incoming.id + ':' + nextSceneStartedAt);
    }

    let needsReview = Boolean(old?.needsReview || skewBlocked);
    let reviewReason = evStr(old?.reviewReason || (skewBlocked ? 'future_clock_skew' : ''), 100);

    // Bound estimatedEndedAt when inferred.
    if (mergedInferred > 0) {
        const upperBound = nextSceneStartedAt > 0 ? Math.min(mergedInferred, nextSceneStartedAt) : mergedInferred;
        const lowerEvidence = Math.max(mergedEstEnd, mergedLive, maxCoverageEnd(mergedCoverage));
        if (lowerEvidence > upperBound && nextSceneStartedAt > 0) {
            needsReview = true;
            reviewReason = reviewReason || 'overlaps_next_scene';
            // Keep raw coverage untouched; estimatedEndedAt stays within upperBound if not previously conflicting.
            if (!mergedEstEnd) mergedEstEnd = upperBound;
        } else if (lowerEvidence > 0) {
            mergedEstEnd = Math.min(upperBound, Math.max(mergedEstEnd, lowerEvidence));
        }
    }

    // 5. Derive final scene state & backward-compatible endedAt.
    const candidate = {
        lastLiveAt: mergedLive,
        endEvidenceAt: mergedEnd,
        inferredAt: mergedInferred
    };
    const nextState = deriveSceneState(candidate);
    // Compatibility rule: endedAt is non-zero ONLY when state === 'ENDED'; cleared to 0 on reopen or INFERRED_ENDED!
    const compatEndedAt = nextState === 'ENDED' ? Math.max(incoming.startedAt, mergedEnd) : 0;

    // Emit audit events for meaningful state transitions.
    if (!old) {
        events.push({
            eventId: 'start:' + incoming.id,
            sceneId: incoming.id, room: incoming.room, type: 'SCENE_CREATED',
            reason: nextState, source: src, observedAt: mergedLive || mergedEnd || mergedInferred || now,
            occurredAt: incoming.startedAt, details: { state: nextState }
        });
    }
    if (mergedEnd > oldEnd) {
        events.push({
            eventId: 'end:' + incoming.id + ':' + mergedEnd,
            sceneId: incoming.id, room: incoming.room, type: 'END_OBSERVED',
            reason: mergedEndSource || 'observed', source: mergedEndSource || src,
            observedAt: mergedEnd, occurredAt: mergedEndOccurredAt,
            details: { endEvidenceId: mergedEndId, prevState: oldState }
        });
    }
    if (mergedInferred > oldInferred || (
        mergedInferred > 0 && mergedInferred === oldInferred &&
        old?.inferredSource === 'desktop-shutdown' && mergedInferredSource && mergedInferredSource !== 'desktop-shutdown'
    )) {
        events.push({
            eventId: 'inferred:' + incoming.id + ':' + mergedInferred + (mergedInferredSource !== 'desktop-shutdown' && old?.inferredSource === 'desktop-shutdown' && mergedInferred === oldInferred ? ':reconciled' : ''),
            sceneId: incoming.id, room: incoming.room, type: 'INFERRED_END',
            reason: mergedInferredSource || 'inferred', source: mergedInferredSource || src,
            observedAt: mergedInferred, occurredAt: null,
            details: { estimatedEndedAt: mergedEstEnd, inferredId: mergedInferredId, prevState: oldState }
        });
    }

    const base = { ...(old || {}) };
    delete base.recovery;
    delete base.recoveryHistory;
    delete base.lastRecovery;
    delete base.titleAt;
    delete base.evidenceSource;
    delete base.endOccurredAt;
    if (mergedEndSource !== 'manual') {
        delete base.manualEndAt;
        delete base.manualEndUpdatedAt;
    }

    const merged = {
        ...base,
        id: incoming.id,
        room: incoming.room,
        startedAt: incoming.startedAt,
        anchorName: incoming.anchorName || old?.anchorName || '',
        titleHistory: mergedTitleHistory,
        title: mergedTitleHistory.at(-1)?.title || incoming.title || old?.title || '',
        lastLiveAt: mergedLive,
        endedAt: compatEndedAt,
        endEvidenceAt: mergedEnd,
        endEvidenceSource: mergedEndSource,
        endEvidenceId: mergedEndId,
        ...(mergedEndOccurredAt ? { endOccurredAt: mergedEndOccurredAt } : {}),
        inferredAt: mergedInferred,
        inferredSource: mergedInferredSource,
        inferredId: mergedInferredId,
        estimatedEndedAt: mergedEstEnd,
        sceneState: nextState,
        coverage: mergedCoverage,
        ...(mergedOfflineIntervals.length ? { offlineIntervals: mergedOfflineIntervals } : {}),
        protocolVersion: Math.max(old?.protocolVersion || 1, incoming.protocolVersion || 1),
        ...(history.length ? { recoveryHistory: history, lastRecovery: history.at(-1) } : {}),
        ...(needsReview ? { needsReview: true, reviewReason } : {})
    };

    const oldTitles = mergeTitleHistories([old]);
    const unchanged = Boolean(rawOld && JSON.stringify(rawOld) === JSON.stringify(merged));
    const rejected = Boolean((revivalBlocked || skewBlocked) && old && (unchanged || (
        evMillis(merged.lastLiveAt) === oldLive &&
        evMillis(merged.endEvidenceAt) === oldEnd &&
        evMillis(merged.inferredAt) === oldInferred &&
        JSON.stringify(merged.coverage) === JSON.stringify(oldCov) &&
        JSON.stringify(merged.titleHistory) === JSON.stringify(oldTitles)
    )));
    return {
        scene: merged,
        events,
        rejected,
        reason: rejected ? (blockReason || 'future_clock_skew') : '',
        diagnostics,
        revivalBlocked
    };
}

module.exports = {
    PROTOCOL_VERSION,
    SCENE_GAP_LIMIT,
    ENDED_REOPEN_GRACE,
    FUTURE_SKEW_LIMIT,
    RECOVERY_MIN_SPAN_MS,
    RECEIVED_SOURCE_ORDER,
    evMillis,
    evRangesUnion,
    mergeReceivedPair,
    deriveSceneState,
    sceneClosedEvidence,
    normalizeLegacyScene,
    validateRecoveryProof,
    validateAndMergeScene,
    isInOfflineInterval,
    isShutdownInferredId
};
