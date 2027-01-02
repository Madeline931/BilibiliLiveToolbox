'use strict';

const { createHash, randomUUID } = require('node:crypto');
const { brotliDecompressSync, inflateSync } = require('node:zlib');
const { appendFileSync, closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, unlinkSync, writeSync } = require('node:fs');
const { dirname, join } = require('node:path');
const { WebSocket } = require('ws');
const { safeJSON, USER_AGENT } = require('./bilibili.cjs');
const { createEventParser, extractDanmuWsBadges, timestamp } = require('./original-events.cjs');

const { stripUpower, cleanName, cleanId } = require('./emojis.cjs');
const { roomId, millis, dataOf } = require('./db.cjs');
const D = require('./deletions.cjs');
const SE = require('./scene-evidence.cjs');

const POLL_INTERVAL = 6000, FALLBACK_INTERVAL = 20000;
const HEARTBEAT_INTERVAL = 20000, SILENCE_TIMEOUT = 38000, PONG_TIMEOUT = 20000, WAKE_GAP = 45000, WATCHDOG_INTERVAL = 1000;
const RECONNECT_DELAYS = [500, 1500, 4000, 10000, 30000, 60000];
const WRITE_BACKOFF_MAX = 60000;
const DEFAULT_MAX_QUEUE = 10000;
const batchUid = value => { const uid = roomId(value); return uid && Number.isSafeInteger(Number(uid)) ? uid : ''; };
const maxFrame = 16 * 1024 * 1024;
const liveCommands = new Set(['LIVE', 'PREPARING', 'ROOM_CHANGE']);

function encodePacket(op, value = '') {
    const payload = Buffer.from(typeof value === 'string' ? value : JSON.stringify(value));
    const header = Buffer.alloc(16);
    header.writeUInt32BE(16 + payload.length, 0);
    header.writeUInt16BE(16, 4);
    header.writeUInt16BE(1, 6);
    header.writeUInt32BE(op, 8);
    header.writeUInt32BE(1, 12);
    return Buffer.concat([header, payload]);
}

function decodePackets(frame, consume) {
    let expanded = 0;
    function read(buffer, depth) {
        if (depth > 4 || buffer.length > maxFrame) throw Error('直播数据包超出解压限制');
        let offset = 0;
        while (offset < buffer.length) {
            if (buffer.length - offset < 16) throw Error('直播数据包头不完整');
            const size = buffer.readUInt32BE(offset);
            const header = buffer.readUInt16BE(offset + 4);
            const version = buffer.readUInt16BE(offset + 6);
            const op = buffer.readUInt32BE(offset + 8);
            if (header < 16 || size < header || offset + size > buffer.length) throw Error('直播数据包长度无效');
            const body = buffer.subarray(offset + header, offset + size);
            offset += size;
            if (version === 2 || version === 3) {
                const expand = version === 2 ? inflateSync : brotliDecompressSync;
                const remaining = maxFrame - expanded;
                if (remaining < 16) throw Error('直播数据解压超限');
                const output = expand(body, { maxOutputLength: remaining });
                expanded += output.length;
                read(output, depth + 1);
            } else if (version === 0 || version === 1) {
                consume(op, body);
            }
        }
    }
    read(Buffer.isBuffer(frame) ? frame : Buffer.from(frame), 0);
}

function asObject(value) {
    if (typeof value !== 'string') return value && typeof value === 'object' ? value : {};
    try { return safeJSON(value); } catch { return {}; }
}

function decodeChat(room, event, parser, catalog = new Map()) {
    const info = event?.info;
    if (!Array.isArray(info)) return null;
    const header = Array.isArray(info[0]) ? info[0] : [];
    const meta = asObject(header[15]);
    const extra = asObject(meta.extra);
    const entry = info[2] || [];
    const own = extractDanmuWsBadges(event) || {};
    const uid = String(entry[0] || meta.user?.uid || own.uid || '').replace(/^0$/, '');
    const user = String(entry[1] || meta.user?.base?.name || own.user || '未知用户');
    const badge = parser.UserBadgeCache.resolve(uid, user, own, room, false);
    const stamp = String(header[4] || extra.timestamp || '');
    const explicit = [event.data?.id_str, event.data?.dmid_str, event.data?.dmid, event.dmid, extra.dmid_str, extra.dmid, meta.dmid_str, meta.dmid, extra.id_str, event.msg_id]
        .find(value => value != null && !['0', ''].includes(String(value)));
    const id = explicit == null ? '' : String(explicit);
    const text = stripUpower(String(info[1] || extra.content || '').trim());
    const emojiEntries = new Map();
    const add = (raw, value = {}) => {
        const candidate = stripUpower(String(value.emoticon_unique || value.id || value.emoji_id || raw || '').trim());
        const emojiId = candidate.replace(/^\[(.*)\]$/, '$1');
        const name = cleanName(value.emoticon_name || value.emoji || value.name || raw || emojiId || '表情');
        const rawName = stripUpower(String(raw || name));
        const image = String(value.url || value.img_url || value.emoji_url || value.image || catalog.get(cleanId(raw))?.image || catalog.get(cleanId(emojiId))?.image || '');
        const type = /^UPOWER_/i.test(emojiId) ? '充电' : /^UP_/i.test(emojiId) ? '粉丝团'
            : /^room_/i.test(emojiId) ? '房间' : '通用';
        const key = (emojiId || rawName).toLowerCase();
        const old = emojiEntries.get(key);
        if (!old || image) emojiEntries.set(key, { id: emojiId, rawName, name, image, type });
    };
    for (const [raw, value] of Object.entries(extra.emots || extra.emoticons || {})) {
        if (value && typeof value === 'object') add(raw, value);
    }
    if (header[13]?.url) add(text, header[13]);
    for (const match of text.matchAll(/\[[^\]\n]{1,100}\]/g)) if (/^\[(?:UPOWER|UP)_/i.test(match[0]) || catalog.has(cleanId(match[0]))) add(match[0], catalog.get(cleanId(match[0])) || {});
    const imageOnly = Boolean(header[13]?.url || extra.emoticon_unique || Number(extra.dm_type) === 1);
    if (!text && !emojiEntries.size) return null;
    const time = timestamp(stamp);
    const salt = header[5] || extra.id_str || '';
    const key = id ? room + ':dmid:' + id : room + ':local:' + (
        stamp && salt ? createHash('sha256').update(JSON.stringify([room, stamp, salt, text])).digest('hex') : randomUUID());
    return { room, key, id, stamp, time, user, text, emojis: [...emojiEntries.values()], imageOnly, ...badge, uid };
}

const SCENE_GAP_LIMIT = SE.SCENE_GAP_LIMIT;
const ENDED_REOPEN_GRACE = SE.ENDED_REOPEN_GRACE;

class RoomWorker {
    constructor(manager, entry, startingMeta) {
        this.owner = manager;
        this.entry = entry;
        this.room = entry.room;
        this.live = null;
        this.phase = '连接中';
        this.lastError = '';
        this.parser = createEventParser(key => manager.config[key]);
        this.socket = null;
        this.authenticated = false;
        this.authenticatedAt = 0;
        this.lastBusinessFrameAt = 0;
        this.interrupted = false;
        this.wsDisconnectedAt = 0;
        this.wsDisconnectedSceneId = '';
        this.wsDisconnectReason = '';
        this.wsStopping = false;
        this.wsConnectedScenes = new Set();
        this.verifying = null;
        this.verifyingCoverage = [];
        this.liveConfirmedSceneId = '';
        this.pendingUnassignedCount = 0;
        this.retries = 0;
        this.nodeIndex = 0;
        this.coveredFrom = 0;
        this.lastFrame = 0;
        this.lastPong = 0; this.lastPing = 0; this.lastTick = 0; this.lastHeartbeat = 0; this.pingAnswered = false; this.fastReconnect = false;
        this.queue = [];
        this.maxQueueSize = Number(manager.maxQueueSize) || DEFAULT_MAX_QUEUE;
        this.spillPath = manager.spillDir ? join(manager.spillDir, `spill-${this.room}.jsonl`) : '';
        this.writeFailures = 0;
        this.writeBackoffUntil = 0;
        this.lastWriteOkAt = 0;
        this.spilledCount = 0;
        this.spillPending = false;
        this.droppedCount = 0;
        this.rejectedCount = 0;
        this.persistenceFailed = false;
        this.catalog = new Map();
        this.catalogAt = 0;
        this.controller = new AbortController();
        this.scene = manager.archive.scenes(this.room)[0];
        this.metaEpoch = 0;
        this.lastRefreshAt = -Infinity;
        this.writer = setInterval(() => this.flush(), 1000);
        if (this.spillPath && existsSync(this.spillPath)) {
            this.spillPending = true;
            try {
                this.spilledCount = this._countSpillLines();
                if (this.spilledCount === 0) this.spillPending = false;
            } catch (error) {
                this.spilledCount = 1; // At least one pending unread spill file; will retry on flush().
                this.report(error);
            }
        }
        if (startingMeta) this.applyMeta(startingMeta);
    }

    status() {
        return {
            startedAt:this.scene?.startedAt,
            metrics:this.live&&this.pulse&&this.pulse.sceneId===this.scene?.id?this.pulse.values:{},
            room: this.room,
            entered: this.entry.entered || this.room,
            uid: this.entry.uid || '',
            enabled: true,
            watched: true,
            groupName: this.entry.groupName || '',
            sortOrder: Number(this.entry.sortOrder || 0),
            pinned: Boolean(this.entry.pinned),
            notifyMuted: Boolean(this.entry.notifyMuted),
            live: this.live,
            phase: this.phase,
            title: this.entry.title,
            anchorName: this.entry.anchorName,
            cover: this.entry.cover || this.owner.archive.coverOf(this.room),
            sceneId: this.scene?.id || '',
            error: this.lastError,
            runtimeState: this.verifying ? 'VERIFYING' : this.interrupted ? 'INTERRUPTED' : '',
            verifying: this.verifying ? {
                sceneId: this.verifying.sceneId,
                since: this.verifying.firstAt,
                samples: this.verifying.samples,
                pendingEvents: this.pendingUnassignedCount
            } : null,
            writeHealth: {
                pending: this.queue.length+(this.samples?.size||0)+(this.moments?.size||0),
                spilled: this.spilledCount,
                rejected: this.rejectedCount,
                dropped: this.droppedCount,
                failures: this.writeFailures,
                backoffUntil: this.writeBackoffUntil,
                lastWriteOkAt: this.lastWriteOkAt,
                persistenceFailed: this.persistenceFailed,
                spillPath: this.spillPath
            }
        };
    }

    async refresh({ force = false } = {}) {
        if (this.controller.signal.aborted || this.refreshing || (!force && this.owner.now() - this.lastRefreshAt < FALLBACK_INTERVAL)) return;
        this.refreshing = true;
        this.lastRefreshAt = this.owner.now();
        const epoch = this.metaEpoch;
        try {
            const meta = await this.owner.bilibili.room(this.room, this.controller.signal);
            if (!this.controller.signal.aborted && epoch === this.metaEpoch) this.applyMeta(meta);
        } catch (error) {
            if (!this.controller.signal.aborted && epoch === this.metaEpoch) this.report(error);
        } finally {
            this.refreshing = false;
            if (!this.controller.signal.aborted) this.owner.change('rooms', this.room);
        }
    }

    _resetVerifying() {
        this.verifying = null;
        this.verifyingCoverage = [];
        this.pendingUnassignedCount = 0;
    }

    _adoptVerifiedWindow(scene, from, to) {
        if (!scene || !from || to < from) return 0;
        let adopted = 0;
        const archive = this.owner.archive;
        archive.atomic(() => {
            for (const table of ['chats', 'records']) {
                const rows = archive.rows(
                    "SELECT key,payload FROM " + table + " WHERE room=? AND sceneId='unassigned' AND time BETWEEN ? AND ?",
                    this.room, from, to
                );
                for (const r of rows) {
                    const obj = dataOf(r);
                    if (D.deleted(archive, table, { ...obj, sceneId: scene.id })) {
                        archive.run('DELETE FROM ' + table + ' WHERE key=?', r.key);
                        adopted++;
                        continue;
                    }
                    const upd = archive.run(
                        "UPDATE " + table + " SET sceneId=?,payload=json_set(payload,'$.sceneId',?) WHERE key=?",
                        scene.id, scene.id, r.key
                    );
                    if (upd.changes > 0) adopted++;
                }
            }
            if (adopted > 0) {
                archive.bumpSceneDataVersion(this.room, 'unassigned');
                archive.bumpSceneDataVersion(this.room, scene.id);
                archive.invalidateSceneCache(this.room, 'unassigned');
                archive.invalidateSceneCache(this.room, scene.id);
            }
        });
        if (adopted > 0) {
            archive.dataVersion++;
            archive.bumpRoom(this.room);
        }
        return adopted;
    }

    applyMeta(input, { fromPreparing = false } = {}) {
        if (this.controller.signal.aborted) return false;
        if (!input || input.room !== this.room || typeof input.live !== 'boolean' || (input.live && !millis(input.startedAt))) return false;
        this.metaEpoch++;
        const now = this.owner.now();
        const prevLive = this.live;
        const prevSceneId = this.scene?.id || '';
        const prevStartedAt = this.scene?.startedAt || 0;
        const meta = { ...input, uid: roomId(input.uid) || this.entry.uid || '', title: input.title || this.entry.title || '', anchorName: input.anchorName || this.entry.anchorName || '', cover: input.cover || this.entry.cover || '' };
        this.entry = { ...this.entry, ...meta };
        this.owner.archive.updateWatchedMeta(this.room, meta);

        if (!meta.live) {
            this._resetVerifying();
            this.liveConfirmedSceneId = '';
            this.interrupted = false;
            if (this.scene) {
                if (this.live === true) {
                    // Direct observation of live -> offline or PREPARING produces confirmed end evidence.
                    this.endSceneConfirmed(now, fromPreparing ? 'desktop-ws-preparing' : 'desktop-poll');
                } else {
                    const st = SE.deriveSceneState(this.scene);
                    if (st === 'LIVE' || (st === 'INFERRED_ENDED' && this.scene.inferredSource === 'desktop-shutdown')) {
                        // Init / offline discovery of an unended or shutdown-inferred scene produces boot-verified inferred end evidence.
                        this.endSceneInferred(now, 'desktop-init-poll');
                    }
                }
            }
            this.live = false; this.phase = '未开播'; this.lastError = '';
            this.owner.clearTimeout(this.retryTimer); this.retryTimer = null; this.fastReconnect = false;
            this.wsDisconnectedAt = 0; this.wsDisconnectedSceneId = ''; this.wsDisconnectReason = '';
            this.socket?.terminate();
            if (prevLive === true) {
                this.owner.onLiveTransition?.({
                    kind: 'liveEnd',
                    room: this.room,
                    anchorName: meta.anchorName,
                    title: meta.title,
                    sceneId: prevSceneId,
                    startedAt: prevStartedAt,
                    endedAt: now,
                    muted: Boolean(this.entry.notifyMuted)
                });
            }
        } else {
            meta.startedAt = millis(meta.startedAt);
            const id = this.room + ':' + meta.startedAt;
            const roomScenes = this.owner.archive.scenes(this.room);
            const stored = this.scene?.id === id ? this.scene : roomScenes.find(s => s.id === id) || null;
            const newerExists = roomScenes.some(s => s.startedAt > meta.startedAt);
            const storedState = stored ? SE.deriveSceneState(stored) : 'NONE';
            const staleEnded = Boolean(stored && (storedState === 'ENDED' || storedState === 'INFERRED_ENDED'));
            // Cold-start constructor-loaded scenes are NOT liveConfirmedSceneId yet, so >2h offline gap always triggers VERIFYING.
            const staleGap = Boolean(stored && stored.lastLiveAt > 0 && now - stored.lastLiveAt > SCENE_GAP_LIMIT && this.liveConfirmedSceneId !== id);

            if (newerExists) {
                // Never revive an older scene when a newer scene already exists.
                this._resetVerifying();
                this.liveConfirmedSceneId = '';
                if (this.scene) {
                    const st = SE.deriveSceneState(this.scene);
                    if (st === 'LIVE' || (st === 'INFERRED_ENDED' && this.scene.inferredSource === 'desktop-shutdown')) {
                        this.endSceneInferred(now, 'desktop-newer-exists');
                    }
                }
                this.scene = null; this.coveredFrom = 0; this.live = true; this.phase = '待核实';
                void this.refreshCatalog();
                if (!this.socket && !this.retryTimer && !this.connecting) void this.connect();
                if (!this.refreshing) void this.refresh({ force: false });
                this.owner.change('rooms', this.room);
                return true;
            }

            if (staleEnded || staleGap) {
                const closed = SE.sceneClosedEvidence(stored);
                const targetEndAt = closed.at;
                const targetEndId = closed.id;

                // Multi-sample recovery verification (VERIFYING runtime state):
                // requires same room + same startedAt + no newer scene + >=60s span + >=2 samples
                // + valid WS auth AND real business frame (op=3/5, never op=8 auth frame alone).
                if (!this.verifying || this.verifying.sceneId !== id || this.verifying.targetEndAt !== targetEndAt || this.verifying.targetEndId !== targetEndId) {
                    this.verifying = {
                        sceneId: id,
                        startedAt: meta.startedAt,
                        targetEndAt,
                        targetEndId,
                        firstAt: now,
                        lastAt: now,
                        samples: 1
                    };
                    this.verifyingCoverage = [];
                    this.pendingUnassignedCount = 0;
                    if (!this.refreshing) void this.refresh({ force: false });
                } else {
                    if (now < this.verifying.lastAt) {
                        // Backwards clock resets verification.
                        this.verifying.firstAt = now;
                        this.verifying.samples = 1;
                        this.verifyingCoverage = [];
                    } else if (now > this.verifying.lastAt) {
                        this.verifying.samples++;
                    }
                    this.verifying.lastAt = now;
                }

                const span = now - this.verifying.firstAt;
                const wsVerified = Boolean(
                    this.authenticated &&
                    this.authenticatedAt > 0 &&
                    this.lastBusinessFrameAt >= this.verifying.firstAt &&
                    this.lastBusinessFrameAt >= this.authenticatedAt
                );
                const ready = span >= SE.RECOVERY_MIN_SPAN_MS && this.verifying.samples >= 2 && wsVerified;

                if (!ready) {
                    if (this.scene && this.scene.id !== id) {
                        const st = SE.deriveSceneState(this.scene);
                        if (st === 'LIVE' || (st === 'INFERRED_ENDED' && this.scene.inferredSource === 'desktop-shutdown')) {
                            this.endSceneInferred(now, 'desktop-verifying-other');
                        }
                    }
                    this.scene = null; this.live = true; this.phase = '核实恢复中';
                    void this.refreshCatalog();
                    if (!this.socket && !this.retryTimer && !this.connecting) void this.connect();
                    this.owner.change('rooms', this.room);
                    return true;
                }

                // Recovery verified: collect ONLY real authenticated coverage intervals (never pre-auth time!).
                const v = this.verifying;
                const realRanges = [...this.verifyingCoverage];
                if (this.authenticated && this.coveredFrom > 0 && this.lastBusinessFrameAt >= this.coveredFrom) {
                    realRanges.push([Math.max(meta.startedAt, this.coveredFrom), Math.min(now, this.lastBusinessFrameAt)]);
                }
                this._resetVerifying();
                const recovery = {
                    sceneId: id,
                    targetEndAt: v.targetEndAt,
                    targetEndId: v.targetEndId,
                    from: v.firstAt,
                    to: now,
                    source: 'desktop-ws',
                    wsAuthenticated: true,
                    samples: v.samples
                };
                const previous = stored?.titleHistory || [];
                const titleAt = Math.max(now, (previous.at(-1)?.at || 0) + 1);
                const titleHistory = meta.title && previous.at(-1)?.title !== meta.title ? [...previous, { at: titleAt, title: meta.title }] : previous;
                this.live = true;
                this.liveConfirmedSceneId = id;
                this.interrupted = false;
                this.phase = this.authenticated ? '采集中' : '连接中';
                const candidate = {
                    ...stored,
                    id, room: this.room, startedAt: meta.startedAt,
                    lastLiveAt: now, endedAt: 0,
                    anchorName: meta.anchorName, title: meta.title, titleHistory,
                    protocolVersion: SE.PROTOCOL_VERSION,
                    ...(v.targetEndAt > 0 ? { recovery } : {}),
                    coverage: realRanges
                };
                const res = this.owner.archive.push({ scenes: [candidate], client: 'desktop-ws' });
                if (res.rejected.length) {
                    this.scene = null; this.liveConfirmedSceneId = ''; this.phase = '待核实';
                    this.owner.change('rooms', this.room);
                    return true;
                }
                this.scene = this.owner.archive.scenes(this.room).find(s => s.id === id) || candidate;
                this._adoptVerifiedWindow(this.scene, v.firstAt, now);
                void this.refreshCatalog();
                this.owner.change('rooms', this.room);
                return true;
            }

            // Normal live scene transition or continuation.
            this._resetVerifying();
            if (this.scene && this.scene.id !== id) {
                const st = SE.deriveSceneState(this.scene);
                if (st === 'LIVE' || (st === 'INFERRED_ENDED' && this.scene.inferredSource === 'desktop-shutdown')) {
                    this.endSceneInferred(now, 'desktop-next-scene', meta.startedAt);
                }
                this.scene = null;
                this.coveredFrom = this.authenticated ? now : 0;
            }
            const previous = this.scene?.titleHistory || [];
            const titleAt = Math.max(now, (previous.at(-1)?.at || 0) + 1);
            const titleHistory = meta.title && previous.at(-1)?.title !== meta.title ? [...previous, { at: titleAt, title: meta.title }] : previous;
            this.live = true;
            this.liveConfirmedSceneId = id;
            void this.refreshCatalog();
            this.scene = {
                ...(this.scene || {}),
                id, room: this.room, startedAt: meta.startedAt,
                lastLiveAt: now, endedAt: 0,
                anchorName: meta.anchorName, title: meta.title, titleHistory,
                protocolVersion: SE.PROTOCOL_VERSION
            };
            this.saveScene(this.authenticated ? Math.min(now, this.lastFrame) : 0);
            if (!this.socket && !this.retryTimer && !this.connecting) void this.connect();
            if (prevLive === false || (prevLive === true && prevSceneId && prevSceneId !== id)) {
                this.owner.onLiveTransition?.({
                    kind: 'liveStart',
                    room: this.room,
                    anchorName: meta.anchorName,
                    title: meta.title,
                    sceneId: id,
                    startedAt: meta.startedAt,
                    muted: Boolean(this.entry.notifyMuted)
                });
            }
        }
        this.owner.change('rooms', this.room);
        return true;
    }

    saveScene(to) {
        if (!this.scene) return;
        const from = Math.max(this.coveredFrom, this.scene.startedAt);
        const coverage = this.coveredFrom && to >= from ? [[from, to]] : [];
        const payload = { ...this.scene, protocolVersion: SE.PROTOCOL_VERSION, coverage };
        const res = this.owner.archive.push({ scenes: [payload], client: 'desktop' });
        if (res.changedCounts?.scenes) {
            const latest = this.owner.archive.scenes(this.room).find(s => s.id === this.scene.id);
            if (latest) this.scene = latest;
        }
    }

    endSceneConfirmed(at, source = 'desktop-poll') {
        if (!this.scene || !at) return;
        const endAt = Math.max(this.scene.startedAt, at);
        const from = Math.max(this.coveredFrom, this.scene.startedAt);
        const covEnd = Math.min(endAt, this.lastFrame);
        const coverage = this.coveredFrom && covEnd >= from ? [[from, covEnd]] : [];
        const payload = {
            ...this.scene,
            protocolVersion: SE.PROTOCOL_VERSION,
            endedAt: endAt,
            endEvidenceAt: endAt,
            endEvidenceSource: source,
            endEvidenceId: 'desktop-end:' + this.scene.id + ':' + endAt,
            coverage
        };
        this.owner.archive.push({ scenes: [payload], client: 'desktop' });
        const latest = this.owner.archive.scenes(this.room).find(s => s.id === this.scene.id);
        this.scene = latest || payload;
        this.coveredFrom = 0;
    }

    endSceneInferred(at, source = 'desktop-init-poll', nextStartedAt = 0) {
        if (!this.scene || !at) return;
        const maxCov = (this.scene.coverage || []).reduce((m, r) => Math.max(m, millis(r?.[1])), 0);
        const effectiveAt = Math.max(millis(at), millis(this.scene.lastLiveAt), maxCov, this.scene.startedAt);
        const upper = nextStartedAt > 0 ? Math.min(effectiveAt, nextStartedAt) : effectiveAt;
        const est = Math.min(upper, Math.max(this.scene.lastLiveAt || this.scene.startedAt, maxCov));
        const prefix = source === 'desktop-shutdown' ? 'desktop-shutdown:' : 'desktop-inf:';
        const payload = {
            ...this.scene,
            protocolVersion: SE.PROTOCOL_VERSION,
            endedAt: 0,
            inferredAt: effectiveAt,
            inferredSource: source,
            inferredId: prefix + this.scene.id + ':' + effectiveAt,
            estimatedEndedAt: est,
            coverage: []
        };
        this.owner.archive.push({ scenes: [payload], client: 'desktop' });
        const latest = this.owner.archive.scenes(this.room).find(s => s.id === this.scene.id);
        this.scene = latest || payload;
        this.coveredFrom = 0;
    }

    // Back-compat alias used by older internal callers/tests.
    endScene(at) {
        if (!this.scene || this.scene.endedAt || !at) return;
        this.endSceneConfirmed(at, 'desktop-poll');
    }

    report(error) {
        this.lastError = String(error?.message || error).slice(0, 170);
        this.phase = this.verifying ? '核实恢复中' : this.authenticated ? '采集中' : '等待重连';
        this.owner.change('rooms', this.room);
    }

    async refreshCatalog() {
        if (this.catalogLoading || Date.now() - this.catalogAt < 300000) return;
        this.catalogLoading = true; this.catalogAt = Date.now();
        try {
            const result = await this.owner.bilibili.emotes({ room: this.room });
            for (const group of result.groups) for (const emoji of group.items) {
                for (const name of [emoji.id, emoji.rawName, emoji.name]) if (name) this.catalog.set(cleanId(name), emoji);
                const prefix = group.label === '充电' ? 'UPOWER' : group.label === '粉丝团' ? 'UP' : '';
                if (prefix && result.uid && emoji.name) this.catalog.set(cleanId(prefix + '_' + result.uid + '_' + emoji.name), emoji);
            }
            if (result.groups.length) this.catalogAt = Date.now();
        } catch {} finally { this.catalogLoading = false; }
    }

    _recordConnEvent(type, reason, details, at = this.owner?.now?.() ?? Date.now()) {
        const s = this.scene;
        if (!s || !s.id || this.verifying) return;
        const a = this.owner?.archive;
        if (!a || typeof a.recordSceneEvent !== 'function') return;
        try {
            if (!a.one('SELECT 1 FROM scenes WHERE room=? AND id=?', this.room, s.id)) return;
            const salt = type === 'WS_CONNECT' ? 'connect' : `${at}:${reason || ''}:${details?.disconnectedAt || 0}`;
            const eventId = createHash('sha256')
                .update(JSON.stringify([this.room, s.id, type, salt]))
                .digest('hex');
            a.recordSceneEvent({
                eventId,
                room: this.room,
                sceneId: s.id,
                type,
                reason: String(reason || '').slice(0, 60),
                source: 'desktop-ws',
                observedAt: at,
                details: { group: 'conn', ...details }
            });
        } catch {}
    }

    async connect() {
        if (this.connecting || this.socket || this.retryTimer || !this.live || this.controller.signal.aborted) return;
        this.wsStopping = false;
        this.connecting = true;
        this.phase = this.verifying ? '核实恢复中' : '正在认证';
        const signal = this.controller.signal;
        try {
            void this.refreshCatalog();
            const auth = await this.owner.bilibili.danmu(this.room, signal);
            if (signal.aborted || !this.live) return;
            const node = auth.nodes[this.nodeIndex++ % auth.nodes.length];
            const url = 'wss://' + node.host + ':' + node.wss_port + '/sub';
            const socket = this.owner.createSocket(url, {
                maxPayload: maxFrame, perMessageDeflate: false, handshakeTimeout: 10000,
                headers: {
                    Origin: 'https://live.bilibili.com', 'User-Agent': USER_AGENT,
                    ...(auth.cookie && /(?:^|\.)bilibili\.com$/.test(node.host) ? { Cookie: auth.cookie } : {})
                }
            });
            this.socket = socket;
            socket.on('open', () => {
                socket.send(encodePacket(7, {
                    uid: auth.uid, roomid: Number(this.room), protover: 3,
                    platform: 'web', type: 2, key: auth.token, buvid: auth.buvid
                }));
                this.authTimer = setTimeout(() => { this.report(Error('B 站弹幕认证超时')); socket.terminate(); }, 10000);
            });
            socket.on('message', data => {
                if (this.socket !== socket || socket.readyState !== WebSocket.OPEN) return;
                try { decodePackets(data, (op, body) => { if (this.socket === socket && socket.readyState === WebSocket.OPEN) this.frame(socket, op, body); }); }
                catch (error) { this.report(error); }
            });
            socket.on('pong', () => this.receivePong(socket));
            socket.on('error', error => {
                this.wsDisconnectReason = 'socket_error';
                this.report(error);
            });
            socket.on('close', () => {
                if (this.socket !== socket) return;
                clearTimeout(this.authTimer);
                if (this.heartbeat != null) this.owner.clearInterval(this.heartbeat); this.heartbeat = null;
                const wasAuth = this.authenticated;
                const now = this.owner?.now?.() ?? Date.now();
                if (wasAuth) {
                    if (this.verifying && this.coveredFrom > 0 && this.lastBusinessFrameAt >= this.coveredFrom) {
                        this.verifyingCoverage.push([Math.max(this.verifying.startedAt, this.coveredFrom), this.lastBusinessFrameAt]);
                    }
                    try { this.saveScene(this.lastFrame); } catch (error) { this.report(error); }
                }
                if (this.live) this.interrupted = true;
                if (wasAuth && this.live && !this.wsStopping && !this.controller.signal.aborted && this.scene && !this.scene.endedAt && !this.verifying) {
                    const reason = this.wsDisconnectReason || 'socket_close';
                    const reasonLabels = {
                        silence_timeout: '静默超时断线',
                        pong_timeout: '心跳超时断线',
                        clock_gap: '系统休眠或时钟跳变',
                        socket_error: '连接错误断开',
                        heartbeat_error: '心跳发送失败',
                        socket_close: '连接异常关闭'
                    };
                    if (!this.wsDisconnectedAt || this.wsDisconnectedSceneId !== this.scene.id) {
                        this.wsDisconnectedAt = now;
                        this.wsDisconnectedSceneId = this.scene.id;
                    }
                    this._recordConnEvent('WS_DISCONNECT', reason, {
                        title: '采集断线',
                        detail: reasonLabels[reason] || '连接异常断开'
                    }, now);
                }
                this.wsDisconnectReason = '';
                this.authenticated = false;
                this.authenticatedAt = 0;
                this.coveredFrom = 0;
                this.socket = null;
                this.flush();
                this.reconnect();
            });
            void this.owner.bilibili.gifts(this.room, signal).then(groups =>
                groups.forEach(group => this.parser.ingestGiftConfigData(group))).catch(() => {});
        } catch (error) {
            if (!signal.aborted) {
                this.report(error);
                this.reconnect();
            }
        } finally {
            this.connecting = false;
            this.owner.change('rooms', this.room);
        }
    }

    sendHeartbeat(socket, now) {
        if (socket.readyState !== WebSocket.OPEN) return;
        this.lastHeartbeat = now; this.lastPing = now; this.pingAnswered = false;
        try { socket.send(encodePacket(2, '[object Object]')); socket.ping(); }
        catch (error) { this.wsDisconnectReason = 'heartbeat_error'; this.report(error); socket.terminate(); }
    }

    clockGap(socket, now) {
        if (!this.lastTick) return false;
        const gap = now - this.lastTick;
        if (gap <= WAKE_GAP && gap >= 0) return false;
        this._resetVerifying();
        this.liveConfirmedSceneId = '';
        this.fastReconnect = true; this.retries = 0;
        this.wsDisconnectReason = 'clock_gap';
        socket.terminate();
        void this.owner.poll();
        return true;
    }

    receivePong(socket) {
        if (this.socket !== socket || !this.authenticated || socket.readyState !== WebSocket.OPEN) return;
        const now = this.owner.now(); if (this.clockGap(socket, now)) return;
        this.lastPong = now; this.pingAnswered = true;
    }

    heartbeatTick(socket, now = this.owner.now()) {
        if (this.socket !== socket || !this.authenticated || !this.live || socket.readyState !== WebSocket.OPEN) return;
        if (this.clockGap(socket, now)) return;
        this.lastTick = now;
        if (now - this.lastFrame >= SILENCE_TIMEOUT ||
            (this.lastPing > 0 && !this.pingAnswered && now - this.lastPing >= PONG_TIMEOUT)) {
            this.wsDisconnectReason = now - this.lastFrame >= SILENCE_TIMEOUT ? 'silence_timeout' : 'pong_timeout';
            socket.terminate(); return;
        }
        if (now - this.lastHeartbeat >= HEARTBEAT_INTERVAL) this.sendHeartbeat(socket, now);
    }

    frame(socket, op, body) {
        const now = this.owner?.now?.() ?? Date.now();
        if (op === 8) {
            const response = safeJSON(body.toString());
            clearTimeout(this.authTimer);
            if (response.code !== 0) {
                this.report(Error('B 站弹幕节点认证返回 ' + response.code));
                socket.terminate();
                return;
            }
            this.authenticated = true;
            this.authenticatedAt = now;
            this.interrupted = false;
            this.phase = this.verifying ? '核实恢复中' : '采集中';
            this.lastError = '';
            this.retries = 0;
            this.coveredFrom = now;
            // Transport silence anchor only; lastBusinessFrameAt advances strictly on op=3 or op=5.
            this.lastFrame = now;
            if (!this.verifying) this.saveScene(now);
            if (!this.verifying && this.scene && !this.scene.endedAt) {
                if (!this.wsConnectedScenes.has(this.scene.id)) {
                    this.wsConnectedScenes.add(this.scene.id);
                    if (this.wsConnectedScenes.size > 32) this.wsConnectedScenes.delete(this.wsConnectedScenes.values().next().value);
                    this._recordConnEvent('WS_CONNECT', 'connected', { title: '建立采集连接', detail: 'WebSocket认证成功' }, now);
                }
                if (this.wsDisconnectedAt > 0 && this.wsDisconnectedSceneId === this.scene.id) {
                    const durationMs = Math.max(0, now - this.wsDisconnectedAt);
                    this._recordConnEvent('WS_RECONNECT', 'reconnected', {
                        title: '重连成功',
                        disconnectedAt: this.wsDisconnectedAt,
                        durationMs,
                        detail: '耗时' + Math.max(1, Math.round(durationMs / 1000)) + '秒'
                    }, now);
                    this.wsDisconnectedAt = 0;
                    this.wsDisconnectedSceneId = '';
                }
            }
            this.owner.change('rooms', this.room);
            this.lastTick = now; this.lastPong = 0; this.lastPing = 0; this.pingAnswered = false;
            if (this.heartbeat != null) this.owner.clearInterval(this.heartbeat);
            this.heartbeat = this.owner.setInterval(() => this.heartbeatTick(socket), WATCHDOG_INTERVAL);
            this.sendHeartbeat(socket, now);
        } else if (this.authenticated && (op === 3 || op === 5)) {
            if (this.lastTick && this.clockGap(socket, now)) return;
            this.lastFrame = now; this.lastBusinessFrameAt = now; this.pingAnswered = true;
            if (op === 5) try { this.event(safeJSON(body.toString())); } catch (error) { this.report(error); }
        }
    }

    event(payload) {
        const command = String(payload?.cmd || '').split(':', 1)[0];
        if(this.live&&require('./telemetry.cjs').capture(this,command,payload,this.owner.now()))return;
        if (liveCommands.has(command)) {
            if (command === 'PREPARING') {
                this.applyMeta({ ...this.entry, room: this.room, live: false, startedAt: 0 }, { fromPreparing: true });
            } else {
                const title = String(payload.data?.title || '').trim();
                if (this.scene && !this.scene.endedAt && title && title !== this.scene.title) {
                    this.scene.title = title;
                    const at = Math.max(this.owner.now(), (this.scene.titleHistory?.at(-1)?.at || 0) + 1);
                    this.scene.titleHistory = [...(this.scene.titleHistory || []), { title, at }];
                    this.entry.title = title; this.owner.archive.updateWatchedMeta(this.room, this.entry);
                    this.saveScene(this.lastFrame);
                }
                this.metaEpoch++;
                void this.refresh({ force: true });
            }
            this.owner.change('rooms', this.room);
            return;
        }
        if (!this.live) return;
        const now = this.owner.now();
        const sceneId = this.scene?.id || 'unassigned';
        let added = 0;
        if (command === 'DANMU_MSG') {
            const chat = decodeChat(this.room, payload, this.parser, this.catalog);
            if (chat) {
                this._enqueue({ table: 'chats', row: { ...chat, sceneId, receivedAt: now, receivedSource: 'desktop-ws' } });
                added++;
            }
        } else if (this.owner.config.liveRecordsEnabled) {
            const rows = command === 'SEND_GIFT_V2' ? this.parser.extractSendGiftV2Records(this.room, payload)
                : [this.parser.extractRecord(this.room, payload)].filter(Boolean);
            for (const record of rows) {
                this._enqueue({ table: 'records', row: { ...record, sceneId, receivedAt: now, receivedSource: 'desktop-ws' } });
                added++;
            }
        }
        if (added && this.verifying && sceneId === 'unassigned') this.pendingUnassignedCount += added;
        if (this.queue.length >= 150 && now >= this.writeBackoffUntil) this.flush();
    }

    _enqueue(item) {
        this.queue.push(item);
        if (this.queue.length > this.maxQueueSize) {
            const overflow = this.queue.splice(0, this.queue.length - this.maxQueueSize);
            this._spillItems(overflow);
        }
    }

    _countSpillLines() {
        const text = readFileSync(this.spillPath, 'utf8');
        return text.split('\n').filter(Boolean).length;
    }

    _spillItems(items) {
        if (!items.length) return true;
        if (!this.spillPath) {
            this.droppedCount += items.length;
            this.persistenceFailed = true;
            this.report(Error(`内存队列已满且未配置备用落盘路径，可能已丢失 ${this.droppedCount} 条记录`));
            return false;
        }
        try {
            mkdirSync(dirname(this.spillPath), { recursive: true, mode: 0o700 });
            const lines = items.map(x => JSON.stringify(x)).join('\n') + '\n';
            appendFileSync(this.spillPath, lines, 'utf8');
            this.spilledCount += items.length;
            this.spillPending = true;
            return true;
        } catch (error) {
            this.droppedCount += items.length;
            this.persistenceFailed = true;
            this.report(Error(`主库与备用落盘均失败，可能已丢失 ${this.droppedCount} 条：${String(error.message || error).slice(0, 80)}`));
            return false;
        }
    }

    _replaySpill() {
        if (!this.spillPath || !existsSync(this.spillPath)) {
            this.spilledCount = 0;
            this.spillPending = false;
            return;
        }
        // Let read errors propagate to flush() so unreadable/busy spill files trigger backoff instead of false success.
        const raw = readFileSync(this.spillPath, 'utf8');
        const lines = raw.split('\n').filter(Boolean);
        if (!lines.length) {
            try { unlinkSync(this.spillPath); } catch {}
            this.spilledCount = 0;
            this.spillPending = false;
            return;
        }
        const chunk = lines.slice(0, 150);
        const remaining = lines.slice(chunk.length);
        const batch = { chats: [], records: [] };
        for (const line of chunk) {
            try {
                const item = JSON.parse(line);
                if (item && (item.table === 'chats' || item.table === 'records') && item.row) batch[item.table].push(item.row);
            } catch {
                this.rejectedCount++;
            }
        }
        if (batch.chats.length || batch.records.length) {
            const res = this.owner.archive.push(batch);
            this.rejectedCount += res.rejected.length;
            if (res.changedCounts?.chats || res.changedCounts?.records) {
                this.owner.change('events', this.room, res.affectedScenes?.[this.room] || []);
            }
        }
        if (remaining.length) {
            const tmp = this.spillPath + '.tmp';
            let fd;
            try {
                fd = openSync(tmp, 'w', 0o600);
                writeSync(fd, remaining.join('\n') + '\n', null, 'utf8');
                fsyncSync(fd);
                closeSync(fd);
                fd = undefined;
                renameSync(tmp, this.spillPath);
            } catch (err) {
                if (fd !== undefined) try { closeSync(fd); } catch {}
                try { rmSync(tmp, { force: true }); } catch {}
                throw err;
            }
        } else {
            unlinkSync(this.spillPath);
        }
        this.spilledCount = remaining.length;
        this.spillPending = remaining.length > 0;
    }

    flush({ force = false } = {}) {
        const now = this.owner.now();
        if (!force && now < this.writeBackoffUntil) return { ok: false, backedOff: true };
        try{
         if(require('./telemetry.cjs').flush(this,now,force||!this.live||!this.authenticated||this.scene?.endedAt)){
           this.lastWriteOkAt=now;
           if(!this.queue.length&&!this.spilledCount){this.writeFailures=0;this.writeBackoffUntil=0}
         }
        }
        catch(error){this._onWriteFailure([],error,now);return {ok:false,error}}
        const hasSpill = this.spilledCount > 0 || this.spillPending || Boolean(this.spillPath && existsSync(this.spillPath));
        if (!this.queue.length) {
            if (hasSpill) {
                try {
                    this._replaySpill();
                    this.writeFailures = 0;
                    this.writeBackoffUntil = 0;
                    this.lastWriteOkAt = now;
                    this.persistenceFailed = false;
                } catch (error) {
                    this._onWriteFailure([], error, now);
                    return { ok: false, error };
                }
            }
            return { ok: true };
        }
        const queued = this.queue.splice(0, 150);
        const batch = { chats: [], records: [] };
        for (const { table, row } of queued) batch[table].push(row);
        try {
            const result = this.owner.archive.push(batch);
            this.writeFailures = 0;
            this.writeBackoffUntil = 0;
            this.lastWriteOkAt = now;
            this.persistenceFailed = false;
            if (result.rejected?.length) {
                this.rejectedCount += result.rejected.length;
                this.report(Error(`跳过 ${this.rejectedCount} 条校验失败记录`));
            }
            if (result.changedCounts?.chats || result.changedCounts?.records) {
                this.owner.change('events', this.room, result.affectedScenes?.[this.room] || []);
            }
            if ((this.spilledCount > 0 || this.spillPending) && !this.queue.length) {
                try {
                    this._replaySpill();
                } catch (spillError) {
                    this._onWriteFailure([], spillError, now);
                    return { ok: false, error: spillError };
                }
            }
            return { ok: true, result };
        } catch (error) {
            this._onWriteFailure(queued, error, now);
            return { ok: false, error };
        }
    }

    _onWriteFailure(queued, error, now) {
        if (queued.length) this.queue.unshift(...queued);
        if (this.queue.length > this.maxQueueSize) {
            const overflow = this.queue.splice(0, this.queue.length - this.maxQueueSize);
            this._spillItems(overflow);
        }
        this.writeFailures++;
        const base = Math.min(WRITE_BACKOFF_MAX, 1000 * 2 ** Math.min(this.writeFailures - 1, 6));
        const jitter = Math.floor(this.owner.random() * 500);
        this.writeBackoffUntil = now + base + jitter;
        const msg = String(error?.message || error).slice(0, 100);
        this.report(Error(`写入失败（积压 ${this.queue.length + this.spilledCount} 条，退避重试中）：${msg}`));
    }

    reconnect() {
        if (!this.live || this.controller.signal.aborted || this.retryTimer) return;
        this.phase = this.verifying ? '核实恢复中' : '等待重连';
        const fast = this.fastReconnect === true;
        this.fastReconnect = false;
        const base = fast ? 0 : RECONNECT_DELAYS[Math.min(this.retries++, RECONNECT_DELAYS.length - 1)];
        if (fast) this.retries = 0;
        const delay = base + Math.floor(this.owner.random() * 301);
        this.retryTimer = this.owner.setTimeout(() => { this.retryTimer = null; void this.connect(); }, delay);
        this.owner.change('rooms', this.room);
    }

    stop({ markShutdown = false } = {}) {
        this.wsStopping = true;
        this.wsDisconnectedAt = 0;
        this.wsDisconnectedSceneId = '';
        this.controller.abort();
        clearInterval(this.writer);
        if (this.heartbeat != null) this.owner.clearInterval(this.heartbeat); this.heartbeat = null;
        clearTimeout(this.authTimer);
        this.owner.clearTimeout(this.retryTimer); this.retryTimer = null;
        const socket = this.socket;
        this.socket = null;
        try { socket?.terminate(); } catch {}
        if (this.authenticated && !this.verifying) {
            try { this.saveScene(this.lastFrame); }
            catch (error) { this.report(error); }
        }
        if (markShutdown && this.live === true && this.scene && !this.verifying && SE.deriveSceneState(this.scene) === 'LIVE') {
            try { this.endSceneInferred(this.owner.now(), 'desktop-shutdown'); }
            catch (error) { this.report(error); }
        }
        if(!this.queue.length&&(this.samples?.size||this.moments?.size))this.flush({force:true});
        while (this.queue.length) {
            const before = this.queue.length;
            const res = this.flush({ force: true });
            if (!res.ok || this.queue.length >= before) break;
        }
        if (this.queue.length) {
            const remaining = this.queue.splice(0);
            this._spillItems(remaining);
        }
        return { unsavedCount: this.queue.length + this.spilledCount + this.droppedCount+(this.samples?.size||0)+(this.moments?.size||0), spilledCount: this.spilledCount, droppedCount: this.droppedCount };
    }
}

class RoomManager {
    constructor(archive, bilibili, change, timing = {}) {
        Object.assign(this, { archive, bilibili, change });
        this.now = timing.now || Date.now;
        this.setInterval = timing.setInterval || setInterval;
        this.clearInterval = timing.clearInterval || clearInterval;
        this.setTimeout = timing.setTimeout || setTimeout;
        this.clearTimeout = timing.clearTimeout || clearTimeout;
        this.random = timing.random || Math.random;
        this.createSocket = timing.createSocket || ((url, options) => new WebSocket(url, options));
        this.spillDir = timing.spillDir || '';
        this.maxQueueSize = timing.maxQueueSize || DEFAULT_MAX_QUEUE;
        this.onLiveTransition = typeof timing.onLiveTransition === 'function' ? timing.onLiveTransition : null;
        this.workers = new Map();
        this.polling = false;
        this.batchRetryAt = 0;
        this.batchFailures = 0;
        this.refreshConfig();
    }

    refreshConfig() { this.config = this.archive.settings(); }

    start() {
        if (this.pollController) return;
        this.pollController = new AbortController();
        this.batchRetryAt = 0; this.batchFailures = 0;
        for (const row of this.archive.watched()) if (row.enabled) this.enable(row);
        this.pollTimer = this.setInterval(() => void this.poll(), POLL_INTERVAL);
        void this.poll();
        void this.reconcilePendingScenes();
    }

    async reconcilePendingScenes() {
        const controller = this.pollController;
        if (!controller || controller.signal.aborted || this.reconcilingPending) return;
        const canBatch = typeof this.bilibili?.statusesByUids === 'function';
        const canSingle = typeof this.bilibili?.room === 'function';
        if (!canBatch && !canSingle) return;
        this.reconcilingPending = true;
        try {
            const latestRows = this.archive.rows(
                'SELECT s.room, s.payload FROM scenes s INNER JOIN (SELECT room, MAX(startedAt) AS maxStart FROM scenes GROUP BY room) m ON s.room=m.room AND s.startedAt=m.maxStart ORDER BY s.startedAt DESC LIMIT 50'
            );
            const pending = [];
            for (const row of latestRows) {
                if (this.workers.has(row.room)) continue;
                const sc = dataOf(row);
                if (!sc) continue;
                const st = SE.deriveSceneState(sc);
                if (st === 'LIVE' || (st === 'INFERRED_ENDED' && sc.inferredSource === 'desktop-shutdown')) {
                    pending.push({ room: row.room, scene: sc });
                }
            }
            if (!pending.length) return;
            const uidByRoom = new Map();
            for (const r of this.archive.watched()) if (batchUid(r.uid)) uidByRoom.set(r.room, batchUid(r.uid));
            for (const r of this.archive.history()) if (r.room && batchUid(r.uid) && !uidByRoom.has(r.room)) uidByRoom.set(r.room, batchUid(r.uid));
            let statuses = null;
            const uids = [...new Set(pending.map(p => uidByRoom.get(p.room)).filter(Boolean))];
            if (canBatch && uids.length) {
                try {
                    statuses = await this.bilibili.statusesByUids(uids, controller.signal);
                } catch {}
            }
            if (controller.signal.aborted || this.pollController !== controller) return;
            for (const item of pending) {
                if (controller.signal.aborted || this.pollController !== controller) return;
                if (this.workers.has(item.room)) continue;
                const uid = uidByRoom.get(item.room);
                let meta = uid ? (statuses instanceof Map ? statuses.get(uid) : statuses?.[uid]) : null;
                if ((!meta || meta.room !== item.room || (meta.live === true && !millis(meta.startedAt))) && canSingle) {
                    try { meta = await this.bilibili.room(item.room, controller.signal); }
                    catch { meta = null; }
                }
                if (controller.signal.aborted || this.pollController !== controller) return;
                if (!meta || meta.room !== item.room || typeof meta.live !== 'boolean' || this.workers.has(item.room)) continue;
                const current = this.archive.scenes(item.room)[0];
                if (!current || current.id !== item.scene.id) continue;
                const curState = SE.deriveSceneState(current);
                if (!(curState === 'LIVE' || (curState === 'INFERRED_ENDED' && current.inferredSource === 'desktop-shutdown'))) continue;
                const now = this.now();
                const maxCov = (current.coverage || []).reduce((m, r) => Math.max(m, millis(r?.[1])), 0);
                const effectiveAt = Math.max(now, millis(current.lastLiveAt), maxCov, current.startedAt);
                if (!meta.live) {
                    const est = Math.min(effectiveAt, Math.max(current.lastLiveAt || current.startedAt, maxCov));
                    const payload = {
                        ...current,
                        protocolVersion: SE.PROTOCOL_VERSION,
                        endedAt: 0,
                        inferredAt: effectiveAt,
                        inferredSource: 'desktop-init-poll',
                        inferredId: 'desktop-inf:' + current.id + ':' + effectiveAt,
                        estimatedEndedAt: est,
                        coverage: []
                    };
                    this.archive.push({ scenes: [payload], client: 'desktop' });
                    this.change('archive', item.room, [current.id]);
                } else if (millis(meta.startedAt) > current.startedAt) {
                    const nextStart = millis(meta.startedAt);
                    const boundedAt = Math.max(Math.min(effectiveAt, nextStart), millis(current.lastLiveAt), maxCov, current.startedAt);
                    const est = Math.min(boundedAt, Math.max(current.lastLiveAt || current.startedAt, maxCov));
                    const payload = {
                        ...current,
                        protocolVersion: SE.PROTOCOL_VERSION,
                        endedAt: 0,
                        inferredAt: boundedAt,
                        inferredSource: 'desktop-next-scene',
                        inferredId: 'desktop-inf:' + current.id + ':' + boundedAt,
                        estimatedEndedAt: est,
                        coverage: []
                    };
                    this.archive.push({ scenes: [payload], client: 'desktop' });
                    this.change('archive', item.room, [current.id]);
                }
            }
        } catch {} finally {
            this.reconcilingPending = false;
        }
    }

    async poll() {
        const controller = this.pollController;
        if (!controller || controller.signal.aborted || this.polling) return;
        this.polling = true;
        try {
            const snapshots = [...this.workers.values()].map(worker => ({ worker, uid: batchUid(worker.entry.uid), epoch: worker.metaEpoch }));
            const uids = [...new Set(snapshots.map(x => x.uid).filter(Boolean))];
            let statuses = null;
            if (uids.length && this.now() >= this.batchRetryAt) {
                try {
                    statuses = await this.bilibili.statusesByUids(uids, controller.signal);
                    if (controller.signal.aborted || this.pollController !== controller) return;
                    if (!statuses || typeof statuses !== 'object') throw Error('批量状态响应无效');
                    this.batchFailures = 0; this.batchRetryAt = 0;
                } catch (error) {
                    if (controller.signal.aborted || this.pollController !== controller) return;
                    this.batchFailures++;
                    this.batchRetryAt = this.now() + Math.min(60000, POLL_INTERVAL * 2 ** Math.min(this.batchFailures, 4));
                    statuses = null;
                }
            }
            if (controller.signal.aborted || this.pollController !== controller) return;
            const fallback = [];
            for (const { worker, uid, epoch } of snapshots) {
                if (worker.controller.signal.aborted || this.workers.get(worker.room) !== worker || epoch !== worker.metaEpoch) continue;
                const meta = uid ? (statuses instanceof Map ? statuses.get(uid) : statuses?.[uid]) : null;
                if (meta && meta.room === worker.room && meta.live === true && !millis(meta.startedAt)) {
                    const force = !worker.missingStart;
                    worker.missingStart = true;
                    fallback.push(worker.refresh({ force })); continue;
                }
                worker.missingStart = false;
                try { if (meta && worker.applyMeta(meta)) continue; } catch (error) { worker.report(error); }
                fallback.push(worker.refresh());
            }
            await Promise.allSettled(fallback);
        } finally {
            if (this.pollController === controller) this.polling = false;
        }
    }

    enable(row, meta) {
        if (!this.workers.has(row.room)) this.workers.set(row.room, new RoomWorker(this, row, meta));
    }

    async add(entered) {
        const meta = await this.bilibili.room(entered);
        this.archive.watch(meta);
        this.enable(this.archive.one('SELECT * FROM monitored_rooms WHERE room=?', meta.room), meta);
        this.change('rooms', meta.room);
        return meta;
    }

    set(room, enabled) {
        const row = this.archive.one('SELECT * FROM monitored_rooms WHERE room=?', room);
        if (!row) throw Object.assign(Error('房间不在监测列表'), { status: 404 });
        if (enabled) {
            this.archive.run('UPDATE monitored_rooms SET enabled=1 WHERE room=?', room);
            this.enable({ ...row, enabled: 1 });
        } else {
            this.archive.run('UPDATE monitored_rooms SET enabled=0 WHERE room=?', room);
            this.workers.get(room)?.stop();
            this.workers.delete(room);
        }
        this.change('rooms', room);
    }

    delete(room) {
        this.set(room, false);
        this.archive.run('DELETE FROM monitored_rooms WHERE room=?', room);
        this.archive.roomsCache = null;
        this.change('rooms', room);
    }

    updatePrefs(room, patch) {
        const updated = this.archive.updateRoomPrefs(room, patch);
        const worker = this.workers.get(updated.room);
        if (worker) {
            worker.entry.groupName = updated.groupName || '';
            worker.entry.sortOrder = Number(updated.sortOrder || 0);
            worker.entry.pinned = Number(updated.pinned || 0);
            worker.entry.notifyMuted = Number(updated.notifyMuted || 0);
        }
        this.change('rooms', updated.room);
        return updated;
    }

    reorder(items) {
        const rows = this.archive.reorderRooms(items);
        for (const row of rows) {
            const worker = this.workers.get(row.room);
            if (worker) {
                worker.entry.groupName = row.groupName || '';
                worker.entry.sortOrder = Number(row.sortOrder || 0);
                worker.entry.pinned = Number(row.pinned || 0);
                worker.entry.notifyMuted = Number(row.notifyMuted || 0);
            }
        }
        this.change('rooms');
        return rows;
    }

    renameGroup(fromGroup, toGroup) {
        const res = this.archive.renameRoomGroup(fromGroup, toGroup);
        for (const row of this.archive.watched()) {
            const worker = this.workers.get(row.room);
            if (worker) worker.entry.groupName = row.groupName || '';
        }
        this.change('rooms');
        return res;
    }

    statuses(enabledOnly=false) {
        const watchedRows = this.archive.watched();
        const watched = new Map(watchedRows.map(row => [row.room, row]));
        const covers = this.archive.covers();
        const watchedOrder = watchedRows.filter(x => !enabledOnly || x.enabled).map(x => x.room);
        const list = enabledOnly
            ? watchedOrder
            : [...watchedOrder, ...this.archive.rooms().filter(r => !watched.has(r))];
        const withPrefs = (item, row) => ({
            ...item,
            groupName: row?.groupName || '',
            sortOrder: Number(row?.sortOrder || 0),
            pinned: Boolean(row?.pinned),
            notifyMuted: Boolean(row?.notifyMuted)
        });
        return list.flatMap(room => {
            const row = watched.get(room), worker = this.workers.get(room), cover = covers.get(room) || '';
            if (worker && worker.authenticated) return [withPrefs(worker.status(), row)];
            const scene=enabledOnly?JSON.parse(this.archive.one('SELECT payload FROM scenes WHERE room=? ORDER BY startedAt DESC LIMIT 1',room)?.payload||'null'):this.archive.scenes(room)[0];
            if (this.archive.active(scene)) return [withPrefs({ ...row, room, watched: !!row, enabled: !!row?.enabled, live: true, phase: '脚本同步', startedAt:scene.startedAt,writeHealth:worker?.status().writeHealth, anchorName: scene.anchorName || row?.anchorName || '', title: scene.title, cover, sceneId: scene.id, error: '' }, row)];
            if (worker) return [withPrefs(worker.status(), row)];
            return row ? [withPrefs({ ...row, watched: true, enabled: !!row.enabled, live: null, phase: '已暂停', cover, error: '' }, row)] : [];
        });
    }

    syncScene(room, scene) {
        const worker = this.workers.get(room);
        if (worker && scene && worker.scene?.id === scene.id) worker.scene = scene;
    }

    restart() {
        this.stop();
        this.start();
    }

    stop({ markShutdown = false } = {}) {
        this.pollController?.abort(); this.pollController = null;
        this.clearInterval(this.pollTimer); this.pollTimer = null; this.polling = false;
        let unsavedCount = 0, spilledCount = 0, droppedCount = 0;
        const errors = [];
        for (const worker of this.workers.values()) {
            try {
                const report = worker.stop({ markShutdown });
                if (report?.unsavedCount) unsavedCount += report.unsavedCount;
                if (report?.spilledCount) spilledCount += report.spilledCount;
                if (report?.droppedCount) droppedCount += report.droppedCount;
            } catch (error) {
                errors.push({ room: worker.room, error: String(error?.message || error) });
            }
        }
        this.workers.clear();
        return { unsavedCount, spilledCount, droppedCount, errors };
    }
}

module.exports = {
    RoomManager, RoomWorker,
    POLL_INTERVAL, FALLBACK_INTERVAL, HEARTBEAT_INTERVAL, SILENCE_TIMEOUT, PONG_TIMEOUT, WAKE_GAP, WATCHDOG_INTERVAL, RECONNECT_DELAYS,
    WRITE_BACKOFF_MAX, DEFAULT_MAX_QUEUE,
    encodePacket, decodePackets, decodeChat
};
