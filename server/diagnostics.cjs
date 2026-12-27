'use strict';

const { deriveSceneState, evMillis } = require('./scene-evidence.cjs');
const D = require('./deletions.cjs');

function overshootBucket(ms) {
    if (ms <= 0) return 'none';
    if (ms <= 30000) return '0_30s';
    if (ms <= 5 * 60 * 1000) return '30s_5m';
    if (ms <= 30 * 60 * 1000) return '5m_30m';
    return 'gt_30m';
}

/**
 * Strictly read-only archive diagnostic inspection (Chapter 5.2 & 5.4).
 * Never mutates any table or record.
 */
function inspectArchive(archive, now = Date.now()) {
    const rooms = archive.rooms();
    const result = {
        checkedAt: now,
        totals: {
            rooms: rooms.length,
            scenes: archive.one('SELECT COUNT(*) AS n FROM scenes').n,
            chats: archive.one('SELECT COUNT(*) AS n FROM chats').n,
            records: archive.one('SELECT COUNT(*) AS n FROM records').n,
            giftYuan: archive.one("SELECT COALESCE(SUM(CASE WHEN kind='gift' THEN price ELSE 0 END),0) AS y FROM records").y,
            guardYuan: archive.one("SELECT COALESCE(SUM(CASE WHEN kind='guard' THEN price ELSE 0 END),0) AS y FROM records").y,
            scYuan: archive.one("SELECT COALESCE(SUM(CASE WHEN kind='sc' THEN price ELSE 0 END),0) AS y FROM records").y
        },
        unendedScenes: [],
        overlappingScenes: [],
        coverageBeyondEnd: [],
        liveBeyondEnd: [],
        eventsBeyondEnd: [],
        unassignedSummary: { total: 0, preStartWaiting: 0, postEndInteraction: 0, needsReview: 0, samples: [] },
        orphanScenes: [],
        tombstoneConflicts: [],
        buckets: { '0_30s': 0, '30s_5m': 0, '5m_30m': 0, 'gt_30m': 0 }
    };

    const sceneIndex = new Map();
    for (const room of rooms) {
        const scenes = archive.scenes(room); // DESC by startedAt
        const asc = [...scenes].reverse();
        for (let i = 0; i < asc.length; i++) {
            const sc = asc[i];
            sceneIndex.set(sc.id, sc);
            const next = asc[i + 1] || null;
            const state = deriveSceneState(sc);
            const ended = evMillis(sc.endedAt);
            const maxCov = (sc.coverage || []).reduce((m, r) => Math.max(m, evMillis(r?.[1])), 0);

            if (state !== 'ENDED') {
                result.unendedScenes.push({
                    room, sceneId: sc.id, startedAt: sc.startedAt, state,
                    hasNewerScene: Boolean(next), nextSceneId: next?.id || '',
                    lastLiveAt: sc.lastLiveAt || 0, estimatedEndedAt: sc.estimatedEndedAt || 0
                });
            }
            if (next) {
                const effEnd = ended || (state === "INFERRED_ENDED" && evMillis(sc.estimatedEndedAt)) || evMillis(sc.lastLiveAt);
                if (effEnd > next.startedAt) {
                    const overlapMs = effEnd - next.startedAt;
                    const bucket = overshootBucket(overlapMs);
                    result.overlappingScenes.push({ room, firstSceneId: sc.id, secondSceneId: next.id, overlapMs, bucket });
                    result.buckets[bucket]++;
                }
            }
            if (ended > 0 && maxCov > ended) {
                const diffMs = maxCov - ended;
                const bucket = overshootBucket(diffMs);
                result.coverageBeyondEnd.push({ room, sceneId: sc.id, endedAt: ended, maxCoverageEnd: maxCov, diffMs, bucket });
                result.buckets[bucket]++;
            }
            if (ended > 0 && evMillis(sc.lastLiveAt) > ended) {
                const diffMs = evMillis(sc.lastLiveAt) - ended;
                const bucket = overshootBucket(diffMs);
                result.liveBeyondEnd.push({ room, sceneId: sc.id, endedAt: ended, lastLiveAt: sc.lastLiveAt, diffMs, bucket });
                result.buckets[bucket]++;
            }
            if (ended > 0) {
                const chatOver = archive.one('SELECT COUNT(*) AS n, MAX(time) AS maxTime FROM chats WHERE room=? AND sceneId=? AND time>?', room, sc.id, ended);
                const recOver = archive.one('SELECT COUNT(*) AS n, MAX(time) AS maxTime FROM records WHERE room=? AND sceneId=? AND time>?', room, sc.id, ended);
                if ((chatOver?.n || 0) + (recOver?.n || 0) > 0) {
                    const maxTime = Math.max(chatOver?.maxTime || 0, recOver?.maxTime || 0);
                    const diffMs = maxTime - ended;
                    const bucket = overshootBucket(diffMs);
                    result.eventsBeyondEnd.push({
                        room, sceneId: sc.id, endedAt: ended,
                        chats: chatOver?.n || 0, records: recOver?.n || 0,
                        maxDiffMs: diffMs, bucket
                    });
                    result.buckets[bucket]++;
                }
            }
        }

        // Unassigned display classification (never mutates DB)
        for (const table of ['chats', 'records']) {
            const rows = archive.rows("SELECT key,time,payload FROM " + table + " WHERE room=? AND sceneId='unassigned' ORDER BY time", room);
            for (const raw of rows) {
                result.unassignedSummary.total++;
                const t = raw.time;
                const nextScene = asc.find(s => s.startedAt >= t && s.startedAt - t <= 30 * 60 * 1000);
                const prevScene = [...asc].reverse().find(s => {
                    const e = evMillis(s.endedAt) || (deriveSceneState(s)==="INFERRED_ENDED" && (evMillis(s.estimatedEndedAt)||evMillis(s.lastLiveAt)));
                    return e > 0 && t >= e && t - e <= 5 * 60 * 1000;
                });
                let category = 'needs_review';
                if (nextScene) {
                    category = 'pre_start_waiting';
                    result.unassignedSummary.preStartWaiting++;
                } else if (prevScene) {
                    category = 'post_end_interaction';
                    result.unassignedSummary.postEndInteraction++;
                } else {
                    result.unassignedSummary.needsReview++;
                }
                if (result.unassignedSummary.samples.length < 50) {
                    result.unassignedSummary.samples.push({ table, room, key: raw.key, time: t, category });
                }
            }
        }

        // Orphan scene IDs referenced by chats/records without a parent scenes row
        const orphanRows = archive.rows(
            "SELECT sceneId, COUNT(*) AS n FROM (SELECT sceneId FROM chats WHERE room=? AND sceneId!='unassigned' UNION ALL SELECT sceneId FROM records WHERE room=? AND sceneId!='unassigned') WHERE sceneId NOT IN (SELECT id FROM scenes WHERE room=?) GROUP BY sceneId",
            room, room, room
        );
        for (const o of orphanRows) {
            result.orphanScenes.push({ room, sceneId: o.sceneId, count: o.n });
        }
    }

    // Tombstone conflicts: check if any existing scenes match an active 'all' deletion tombstone
    for (const sc of sceneIndex.values()) {
        if (D.deleted(archive, 'scenes', sc)) {
            result.tombstoneConflicts.push({ scope: 'scene', room: sc.room, id: sc.id });
        }
    }

    return result;
}

module.exports = { inspectArchive, overshootBucket };
