'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const vm = require('node:vm');
const { join } = require('node:path');
const { EventEmitter } = require('node:events');
const { WebSocket } = require('ws');
const { IDBFactory, IDBKeyRange } = require('fake-indexeddb');

const { Archive, dataOf, STATS_CACHE_VERSION } = require('../server/db.cjs');
const { Queries } = require('../server/query.cjs');
const { RoomManager, encodePacket } = require('../server/collector.cjs');
const { createApp } = require('../server/main.cjs');
const { inspectArchive, overshootBucket } = require('../server/diagnostics.cjs');
const SE = require('../server/scene-evidence.cjs');
const { CONFIG_SCHEMA } = require('../server/original-config.cjs');
const { Autostart } = require('../server/autostart.cjs');

const room = '288167';
const otherRoom = '288168';
const shortRoom = '167';
const baseNow = Date.parse('2026-12-26T20:00:00+08:00');

function mem(t, nowFn = () => baseNow) {
    const a = new Archive(':memory:', { now: nowFn });
    t.after(() => a.close());
    return a;
}
function tempDir(t, prefix = 'toolbox167-') {
    const dir = fs.mkdtempSync(join(os.tmpdir(), prefix));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));
    return dir;
}
function noRegistry() {
    return new Autostart({ platform: 'test', executor: () => { throw Error('real registry prohibited'); } });
}
async function appFixture(t) {
    const directory = fs.mkdtempSync(join(os.tmpdir(), 'toolbox167-app-'));
    const app = createApp({ directory, autostart: noRegistry(), bilibili: { initialize: async () => {}, status: () => ({}) } });
    t.after(() => { app.close(); fs.rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); });
    const base = await app.start(0);
    const request = async (path, body) => {
        const r = await fetch(base + path, {
            method: body === undefined ? 'GET' : 'POST',
            headers: { 'Content-Type': 'application/json', 'X-Toolbox-Token': app.token },
            ...(body === undefined ? {} : { body: JSON.stringify(body) })
        });
        return { status: r.status, data: await r.json() };
    };
    return { app, base, directory, request };
}
function req(r) { return new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); }); }
function done(tx) { return new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onabort = () => reject(tx.error); }); }

function makeV2Scene(r, startedAt, extra = {}) {
    return {
        id: r + ':' + startedAt,
        room: r,
        startedAt,
        lastLiveAt: startedAt + 10000,
        endedAt: 0,
        anchorName: 'Anchor167',
        title: 'Title',
        coverage: [[startedAt, startedAt + 10000]],
        protocolVersion: 2,
        ...extra
    };
}
function makeChat(id, r, sceneId, time, extra = {}) {
    return {
        room: r, key: r + ':dmid:' + id, id: String(id), sceneId, time,
        uid: '10001', user: 'ViewerA', text: 'hello ' + id, emojis: [], guardLevel: 0,
        ...extra
    };
}
function makeGift(id, r, sceneId, time, extra = {}) {
    return {
        room: r, key: r + '|gift|' + id + '|1', kind: 'gift', sceneId, time,
        uid: '10001', user: 'ViewerA', text: '灯牌', quantity: 1, price: 0.1, coinType: 'gold',
        ...extra
    };
}

// ---------------------------------------------------------------------------
// S01: Interruption 5 min -> same-scene recovery -> ends at 600, 606, 900, 7500s
// ---------------------------------------------------------------------------
test('167-S01 interruption 5min reopen and final ends at 600/606/900/7500s never truncate coverage or stats', t => {
    for (const finalOffsetSec of [600, 606, 900, 7500]) {
        let clock = baseNow;
        const a = mem(t, () => clock);
        const q = new Queries(a);
        const t0 = baseNow - 10000 * 1000;
        const sid = room + ':' + t0;
        const end1 = t0 + 100 * 1000;
        const reopenFrom = end1 + 240 * 1000;
        const reopenTo = end1 + 300 * 1000; // 5 min interruption, 60s verified recovery span
        const finalEnd = end1 + finalOffsetSec * 1000;

        clock = end1;
        a.push({
            scenes: [makeV2Scene(room, t0, {
                lastLiveAt: end1 - 1000,
                endedAt: end1,
                endEvidenceAt: end1,
                endEvidenceSource: 'desktop-ws-preparing',
                endEvidenceId: 'end-1',
                coverage: [[t0, end1]]
            })],
            chats: [makeChat('c1', room, sid, t0 + 5000)]
        });

        clock = reopenTo;
        const recRes = a.push({
            scenes: [makeV2Scene(room, t0, {
                lastLiveAt: reopenTo,
                endedAt: 0,
                recovery: {
                    sceneId: sid, targetEndAt: end1, targetEndId: 'end-1',
                    from: reopenFrom, to: reopenTo, source: 'desktop-ws', wsAuthenticated: true, samples: 3
                },
                coverage: [[reopenFrom, reopenTo]]
            })],
            chats: [makeChat('c2', room, sid, reopenTo + 1000)]
        });
        assert.deepEqual(recRes.rejected, []);
        let sc = a.scenes(room)[0];
        assert.equal(sc.sceneState, 'LIVE');
        assert.equal(sc.endedAt, 0, 'endedAt cleared on reopen');

        clock = finalEnd;
        a.push({
            scenes: [makeV2Scene(room, t0, {
                lastLiveAt: finalEnd - 1000,
                endedAt: finalEnd,
                endEvidenceAt: finalEnd,
                endEvidenceSource: 'desktop-ws-preparing',
                endEvidenceId: 'end-final-' + finalOffsetSec,
                coverage: [[reopenFrom, finalEnd]]
            })],
            chats: [makeChat('c3', room, sid, finalEnd - 500)]
        });

        sc = a.scenes(room)[0];
        assert.equal(sc.sceneState, 'ENDED');
        assert.equal(sc.endedAt, finalEnd, `finalEnd=${finalOffsetSec}s must not lock at old endedAt`);
        assert.equal(sc.coverage.length, 2, 'interruption gap preserved');
        const st = q.stats(new URLSearchParams({ room, scene: sid, window: 'all' }), finalEnd + 5000);
        assert.equal(st.total, 3);
        assert.equal(st.coverage.rawCoverage.at(-1)[1], finalEnd);
    }
});

// ---------------------------------------------------------------------------
// S02: Counterexample test: live=100, inferredAt=1000, est=100, replay=105, recovery=1200
// ---------------------------------------------------------------------------
test('167-S02 inferredAt prevents stale offline replay resurrection while valid recovery reopens to LIVE', t => {
    const t0 = baseNow - 500000;
    let clock = t0 + 200000;
    const a = mem(t, () => clock);
    const sid = room + ':' + t0;

    // 1. Live at t0 + 100_000
    clock = t0 + 100000;
    a.push({ scenes: [makeV2Scene(room, t0, { lastLiveAt: t0 + 100000, coverage: [[t0, t0 + 100000]] })] });

    // 2. Confirmed offline at t0 + 1_000_000 (inferred), estimatedEndedAt = t0 + 100_000
    clock = t0 + 1000000;
    a.push({
        scenes: [makeV2Scene(room, t0, {
            lastLiveAt: t0 + 100000,
            endedAt: 0,
            inferredAt: t0 + 1000000,
            inferredSource: 'desktop-init-poll',
            inferredId: 'inf-1',
            estimatedEndedAt: t0 + 100000,
            coverage: []
        })]
    });
    let sc = a.scenes(room)[0];
    assert.equal(sc.sceneState, 'INFERRED_ENDED');
    assert.equal(sc.endedAt, 0);

    // 3. Delayed offline heartbeat at t0 + 105_000 (< inferredAt): MUST remain INFERRED_ENDED!
    clock = t0 + 1010000;
    a.push({ scenes: [makeV2Scene(room, t0, { lastLiveAt: t0 + 105000, coverage: [[t0, t0 + 105000]] })] });
    sc = a.scenes(room)[0];
    assert.equal(sc.sceneState, 'INFERRED_ENDED', 'stale offline heartbeat < inferredAt must not revive scene');
    assert.equal(sc.endedAt, 0);
    assert.equal(sc.estimatedEndedAt, t0 + 105000);

    // 4. Valid verified recovery at t0 + 1_200_000 (> inferredAt): flips to LIVE!
    clock = t0 + 1200000;
    const res = a.push({
        scenes: [makeV2Scene(room, t0, {
            lastLiveAt: t0 + 1200000,
            endedAt: 0,
            recovery: {
                sceneId: sid, targetEndAt: t0 + 1000000, targetEndId: 'inf-1',
                from: t0 + 1140000, to: t0 + 1200000, source: 'desktop-ws', wsAuthenticated: true, samples: 3
            },
            coverage: [[t0 + 1140000, t0 + 1200000]]
        })]
    });
    assert.deepEqual(res.rejected, []);
    sc = a.scenes(room)[0];
    assert.equal(sc.sceneState, 'LIVE');
    assert.equal(sc.endedAt, 0);
    assert.equal(sc.lastLiveAt, t0 + 1200000);
});

// ---------------------------------------------------------------------------
// S03: Empty evidence, same-ms tie priority, old recovery proof replay, bare boolean, future skew
// ---------------------------------------------------------------------------
test('167-S03 empty evidence, same-ms tie priority, old recovery proof replay, and future clock skew', t => {
    const t0 = baseNow - 600000;
    const sid = room + ':' + t0;
    let clock = baseNow;
    const a = mem(t, () => clock);

    // 1. Empty evidence -> UNKNOWN, not active
    assert.equal(SE.deriveSceneState({ id: sid, room, startedAt: t0, lastLiveAt: 0, endEvidenceAt: 0, inferredAt: 0 }), 'UNKNOWN');
    a.push({ scenes: [{ id: sid, room, startedAt: t0, lastLiveAt: 0, endedAt: 0, protocolVersion: 2, coverage: [] }] });
    let sc = a.scenes(room)[0];
    assert.equal(sc.sceneState, 'UNKNOWN');
    assert.equal(a.active(sc, baseNow), false);

    // 2. Same-millisecond tie: ENDED > INFERRED_ENDED > LIVE
    const tie = t0 + 50000;
    assert.equal(SE.deriveSceneState({ lastLiveAt: tie, endEvidenceAt: tie, inferredAt: tie }), 'ENDED');
    assert.equal(SE.deriveSceneState({ lastLiveAt: tie, endEvidenceAt: 0, inferredAt: tie }), 'INFERRED_ENDED');

    // 3. Old recovery proof replay cannot overturn a NEWER endEvidenceAt; bare boolean is rejected
    const end1 = t0 + 100000;
    const recTo = t0 + 200000;
    const end2 = t0 + 300000;
    a.push({ scenes: [makeV2Scene(room, t0, { lastLiveAt: end1, endedAt: end1, endEvidenceAt: end1, endEvidenceId: 'e1' })] });
    // Bare boolean verifiedRecovery alone must fail
    const bareRes = a.push({ scenes: [makeV2Scene(room, t0, { lastLiveAt: recTo, endedAt: 0, verifiedRecovery: true })] });
    assert.equal(bareRes.rejected.length, 1);
    assert.equal(bareRes.rejected[0].reason, 'recovery_unverified');
    assert.equal(a.scenes(room)[0].sceneState, 'ENDED');

    // Valid recovery against e1 succeeds
    const oldProof = { sceneId: sid, targetEndAt: end1, targetEndId: 'e1', from: recTo - 60000, to: recTo, source: 'desktop-ws', wsAuthenticated: true, samples: 2 };
    assert.equal(a.push({ scenes: [makeV2Scene(room, t0, { lastLiveAt: recTo, endedAt: 0, recovery: oldProof })] }).rejected.length, 0);
    assert.equal(a.scenes(room)[0].sceneState, 'LIVE');

    // Newer end e2 at end2
    a.push({ scenes: [makeV2Scene(room, t0, { lastLiveAt: end2 - 1000, endedAt: end2, endEvidenceAt: end2, endEvidenceId: 'e2' })] });
    assert.equal(a.scenes(room)[0].sceneState, 'ENDED');

    // Replaying oldProof against e2 MUST fail!
    const replayRes = a.push({ scenes: [makeV2Scene(room, t0, { lastLiveAt: end2 + 50000, endedAt: 0, recovery: oldProof })] });
    assert.equal(replayRes.rejected.length, 1);
    assert.equal(replayRes.rejected[0].reason, 'recovery_target_mismatch');
    assert.equal(a.scenes(room)[0].sceneState, 'ENDED');
    assert.equal(a.scenes(room)[0].endedAt, end2);

    // 4. Future clock skew (>120s ahead of now) is quarantined / rejected
    const futureRes = a.push({ scenes: [makeV2Scene(room, t0, { lastLiveAt: baseNow + 300000, endedAt: 0 })] });
    assert.equal(futureRes.rejected.length, 1);
    assert.equal(futureRes.rejected[0].reason, 'future_clock_skew');
    assert.equal(a.scenes(room)[0].endedAt, end2);
    assert.ok(a.sceneEvents(room, sid).some(e => e.type === 'EVIDENCE_QUARANTINED' && e.reason === 'future_clock_skew'));
});

// ---------------------------------------------------------------------------
// S04: 3h offline same-scene recovery (60s + WS span), brief stale live_time residue, newer scene
// ---------------------------------------------------------------------------
test('167-S04 3h offline recovery requires >=60s span + WS, newer scene blocks revival while preserving historical coverage', async t => {
    const t0 = baseNow - 4 * 3600 * 1000;
    const sid = room + ':' + t0;
    let clock = t0 + 30 * 60 * 1000;
    const a = new Archive(':memory:', { now: () => clock });

    class FakeSocket extends EventEmitter {
        constructor() { super(); this.readyState = WebSocket.OPEN; }
        send() {}
        ping() {}
        terminate() { this.readyState = WebSocket.CLOSED; this.emit('close'); }
    }
    const sockets = [];
    const mockBili = {
        room: async () => ({ room, uid: '1', live: true, startedAt: t0, title: 'LongStream', anchorName: 'A' }),
        danmu: async () => ({ nodes: [{ host: 'a.bilibili.com', wss_port: 443 }], uid: 0, token: 't', buvid: '' }),
        gifts: async () => [],
        emotes: async () => ({ groups: [] })
    };
    const mgr = new RoomManager(a, mockBili, () => {}, {
        now: () => clock, setInterval: () => 1, clearInterval() {}, setTimeout: () => 1, clearTimeout() {}, random: () => 0,
        createSocket: () => { const s = new FakeSocket(); sockets.push(s); return s; }
    });
    t.after(() => { mgr.stop(); a.close(); });

    // Initial scene ended/paused 3 hours ago
    a.watch({ room, entered: room, uid: '1', anchorName: 'A', title: 'LongStream' }, true);
    a.push({ scenes: [makeV2Scene(room, t0, { lastLiveAt: clock, endedAt: 0, inferredAt: clock + 1000, estimatedEndedAt: clock, coverage: [[t0, clock]] })] });

    // Jump 3 hours forward
    clock += 3 * 3600 * 1000;
    mgr.enable(a.watched()[0]);
    const w = mgr.workers.get(room);
    w.scene = null;

    // Poll 1 at T+0s: enters VERIFYING, holds scene=null
    w.applyMeta({ room, uid: '1', live: true, startedAt: t0, title: 'LongStream', anchorName: 'A' });
    assert.equal(w.scene, null);
    assert.equal(w.status().runtimeState, 'VERIFYING');
    await new Promise(r => setImmediate(r));
    const sock = sockets.at(-1);
    sock.emit('open');
    sock.emit('message', encodePacket(8, { code: 0 }));

    // 2-3 polls at 6s intervals (T+6s, T+12s, T+18s) do NOT satisfy 60s span!
    for (const dt of [6000, 12000, 18000]) {
        clock += 6000;
        w.heartbeatTick(sock);
        sock.emit('message', encodePacket(3, ''));
        w.applyMeta({ room, uid: '1', live: true, startedAt: t0, title: 'LongStream', anchorName: 'A' });
        assert.equal(w.scene, null, `must stay VERIFYING at +${dt}ms`);
    }
    // Queue an event during verification (stored as unassigned)
    a.push({ chats: [makeChat('pending-1', room, 'unassigned', clock - 1000)] });

    // Advance past 60s span in normal heartbeat intervals (<45s WAKE_GAP) with valid WS frames -> recovery succeeds!
    for (const step of [20000, 20000, 10000]) {
        clock += step;
        w.heartbeatTick(sock);
        sock.emit('message', encodePacket(3, ''));
    }
    w.applyMeta({ room, uid: '1', live: true, startedAt: t0, title: 'LongStream', anchorName: 'A' });
    assert.equal(w.scene?.id, sid);
    assert.equal(w.status().runtimeState, '');
    assert.equal(a.scenes(room)[0].sceneState, 'LIVE');
    assert.equal(a.one('SELECT sceneId FROM chats WHERE key=?', room + ':dmid:pending-1').sceneId, sid);

    // Newer scene arrives -> stale residue of older scene cannot revive it, while historical coverage IS merged!
    const t1 = clock + 60000;
    clock = t1 + 5000;
    a.push({ scenes: [makeV2Scene(room, t1, { lastLiveAt: clock, coverage: [[t1, clock]] })] });
    const oldBefore = a.scenes(room).find(s => s.id === sid);
    assert.equal(oldBefore.sceneState, 'INFERRED_ENDED');
    const histRes = a.push({
        scenes: [makeV2Scene(room, t0, {
            lastLiveAt: clock + 5000,
            endedAt: 0,
            coverage: [[t0 + 2000000, t0 + 2100000]] // valid non-overlapping historical coverage from earlier in t0
        })]
    });
    const oldAfter = a.scenes(room).find(s => s.id === sid);
    assert.equal(oldAfter.sceneState, 'INFERRED_ENDED', 'older scene stays closed when newer scene exists');
    assert.ok(oldAfter.coverage.some(([a0, b0]) => a0 === t0 + 2000000 && b0 === t0 + 2100000), 'valid historical coverage preserved');
    assert.ok(histRes.diagnostics.some(d => d.diagnostics.includes('newer_scene_exists')));
});

// ---------------------------------------------------------------------------
// S05: Generated userscript evidence capture paths
// ---------------------------------------------------------------------------
test('167-S05 userscript distinguishes online end, reopened-tab inferred end, >40s network reset, next-scene close, and finishCoverage', async t => {
    const source = fs.readFileSync(join(__dirname, '../bilibili-live-toolbox.user.js'), 'utf8');
    let part = source.slice(source.indexOf('    const LocalSyncModule = (() => {'), source.indexOf('    const ChatStatsModule = (() => {'));
    const indexedDB = new IDBFactory();
    const realNow = Date.now();
    let mockStatus = { code: 0, data: { live_status: 1, live_time: Math.floor((realNow - 600000) / 1000) } };
    const ctx = {
        indexedDB, IDBKeyRange, crypto: globalThis.crypto, AbortController: globalThis.AbortController, CONFIG_SCHEMA,
        gmGet: (_k, d) => d, gmSet() {}, gmWatch() {},
        Config: { get: k => CONFIG_SCHEMA[k]?.default, set() {} }, sanitizeConfigValue: (_k, v) => v,
        IS_LIVE_HOST: true, isLiveRoomHostFrame: () => true,
        window: { addEventListener() {} }, document: { addEventListener() {}, querySelector: () => null, title: '' }, navigator: {},
        queueMicrotask, setTimeout: (fn) => { return 1; }, clearTimeout() {}, notifyUI() {}, console, LOG_PREFIX: 'test',
        fetch: async (url) => ({
            json: async () => url.includes('room_init') ? mockStatus : { code: 0, data: { title: 'T', anchor_info: { base_info: { uname: 'U' } } } }
        }),
        GM_xmlhttpRequest() {}
    };
    vm.createContext(ctx);
    vm.runInContext(part + '\nthis.archive=LiveArchive;this.se=SceneEvidence;', ctx);
    const db = await ctx.archive.open();
    t.after(() => db.close());

    // 1. Live -> PREPARING produces confirmed endEvidenceAt
    ctx.archive.activate(room);
    await ctx.archive.check(room, true);
    let list = await ctx.archive.listScenes(room);
    assert.equal(list.length, 1);
    assert.equal(list[0].sceneState, 'LIVE');

    // Simulate closing/reopening tab (entry.live resets to null) and polling offline -> MUST produce INFERRED_ENDED (endedAt=0), NOT endEvidenceAt!
    ctx.archive.activate('999999');
    mockStatus = { code: 0, data: { live_status: 0, live_time: 0 } };
    ctx.archive.activate(room);
    await ctx.archive.check(room, true);
    list = await ctx.archive.listScenes(room);
    assert.equal(list[0].sceneState, 'INFERRED_ENDED');
    assert.equal(list[0].endedAt, 0);
    assert.ok(list[0].inferredAt > 0);
    assert.equal(list[0].endEvidenceAt, 0);

    // 2. Continuous live=true -> polling offline produces confirmed ENDED (endEvidenceAt > 0)
    const s2Start = Math.floor((realNow - 120000) / 1000);
    mockStatus = { code: 0, data: { live_status: 1, live_time: s2Start } };
    await ctx.archive.check(room, true);
    mockStatus = { code: 0, data: { live_status: 0, live_time: 0 } };
    await ctx.archive.check(room, true);
    list = await ctx.archive.listScenes(room);
    const s2 = list.find(s => s.id === room + ':' + (s2Start * 1000));
    assert.equal(s2.sceneState, 'ENDED');
    assert.ok(s2.endEvidenceAt > 0 && s2.endedAt === s2.endEvidenceAt);

    // 3. New scene starting closes previous unended scene with INFERRED_ENDED bounded by new startedAt
    const s3Start = Math.floor((realNow - 60000) / 1000);
    mockStatus = { code: 0, data: { live_status: 1, live_time: s3Start } };
    await ctx.archive.check(room, true);
    const s4Start = Math.floor((realNow - 10000) / 1000);
    mockStatus = { code: 0, data: { live_status: 1, live_time: s4Start } };
    await ctx.archive.check(room, true);
    list = await ctx.archive.listScenes(room);
    const s3 = list.find(s => s.id === room + ':' + (s3Start * 1000));
    assert.equal(s3.sceneState, 'INFERRED_ENDED');
    assert.ok(s3.estimatedEndedAt <= s4Start * 1000);
});

// ---------------------------------------------------------------------------
// S06: 10-minute stream with 45s gap -> exact 92.5% coverage ratio even when UI folds <=60s gap
// ---------------------------------------------------------------------------
test('167-S06 10-minute stream with 45s gap computes exact 92.5% coverage ratio', t => {
    const a = mem(t);
    const q = new Queries(a);
    const t0 = baseNow - 600000;
    const end = baseNow;
    const sid = room + ':' + t0;
    // 10 min (600s) with 45s gap in the middle: [0..255s] + [300s..600s] = 555s covered -> 555/600 = 0.925
    a.push({
        scenes: [makeV2Scene(room, t0, {
            lastLiveAt: end,
            endedAt: end,
            endEvidenceAt: end,
            coverage: [[t0, t0 + 255000], [t0 + 300000, end]]
        })]
    });
    const cov = q.coverage(a.scenes(room)[0], end);
    assert.equal(Number((cov.ratio * 100).toFixed(1)), 92.5);
    assert.equal(cov.exactGaps.length, 1);
    assert.deepEqual(cov.exactGaps[0], [t0 + 255000, t0 + 300000]);
    // UI-folded coverage may merge the <=60s chip without changing exact ratio!
    assert.equal(cov.coverage.length, 1);
});

// ---------------------------------------------------------------------------
// Y01: Reverse-order, out-of-order, repeated replay converge identically; scene_events never duplicate
// ---------------------------------------------------------------------------
test('167-Y01 reverse-order and repeated scene evidence replays converge identically without duplicate scene_events', t => {
    const t0 = baseNow - 1000000;
    const sid = room + ':' + t0;
    const p1 = makeV2Scene(room, t0, { lastLiveAt: t0 + 100000, title: 'T1', titleHistory: [{ title: 'T1', at: t0 }], coverage: [[t0, t0 + 100000]] });
    const p2 = makeV2Scene(room, t0, {
        lastLiveAt: t0 + 100000, endedAt: t0 + 150000, endEvidenceAt: t0 + 150000, endEvidenceId: 'e1',
        title: 'T2', titleHistory: [{ title: 'T2', at: t0 + 120000 }], coverage: [[t0 + 100000, t0 + 150000]]
    });
    const p3 = makeV2Scene(room, t0, {
        lastLiveAt: t0 + 300000, endedAt: t0 + 350000, endEvidenceAt: t0 + 350000, endEvidenceId: 'e2',
        recovery: { sceneId: sid, targetEndAt: t0 + 150000, targetEndId: 'e1', from: t0 + 220000, to: t0 + 290000, source: 'desktop-ws', wsAuthenticated: true, samples: 3 },
        coverage: [[t0 + 220000, t0 + 350000]]
    });

    const a1 = mem(t);
    const a2 = mem(t);
    for (const p of [p1, p2, p3, p2, p3]) a1.push({ scenes: [p] });
    for (const p of [p3, p1, p2, p1, p3]) a2.push({ scenes: [p] });

    const s1 = a1.scenes(room)[0], s2 = a2.scenes(room)[0];
    assert.equal(s1.sceneState, s2.sceneState);
    assert.equal(s1.endedAt, s2.endedAt);
    assert.equal(s1.lastLiveAt, s2.lastLiveAt);
    assert.deepEqual(s1.coverage, s2.coverage);
    assert.deepEqual(s1.titleHistory, s2.titleHistory);

    const evCountBefore = a1.sceneEvents(room, sid).length;
    a1.push({ scenes: [p3] });
    a1.push({ scenes: [p3] });
    assert.equal(a1.sceneEvents(room, sid).length, evCountBefore, 'repeated pushes must not duplicate scene_events');
});

// ---------------------------------------------------------------------------
// Y02: Full scene pull with transactional IDB cursor, mid-pull interrupt, nonce guard, no echo-back
// ---------------------------------------------------------------------------
test('167-Y02 scene cursor pull resumes safely, remote apply never enqueues outbox, old receipt never deletes newer outbox version', async t => {
    const { app, base } = await appFixture(t);
    const a = app.archive;
    const t1 = baseNow - 500000, t2 = baseNow - 300000;
    a.push({ scenes: [makeV2Scene(room, t1, { lastLiveAt: t1 + 50000, endedAt: t1 + 50000, endEvidenceAt: t1 + 50000 })] });
    a.push({ scenes: [makeV2Scene(room, t2, { lastLiveAt: t2 + 50000, endedAt: t2 + 50000, endEvidenceAt: t2 + 50000 })] });

    const source = fs.readFileSync(join(__dirname, '../bilibili-live-toolbox.user.js'), 'utf8');
    let part = source.slice(source.indexOf('    const LocalSyncModule = (() => {'), source.indexOf('    const ChatStatsModule = (() => {'));
    part = part.replace(
        'return { enqueue, success, attach, card, outbox, tombstones, rememberDanmu, matchDanmu, guard, isBlocked, rememberTombstones, matchesDeletion, queueDeletion, notifyDeleted };',
        'return { enqueue, success, attach, card, outbox, tombstones, rememberDanmu, matchDanmu, guard, isBlocked, rememberTombstones, matchesDeletion, queueDeletion, notifyDeleted, tick, acknowledge };'
    );
    const indexedDB = new IDBFactory();
    const port = Number(new URL(base).port);
    const values = new Map([['toolbox.desktopPairing', { port, token: app.token }]]);
    let failScenePullOnce = true;

    const ctx = {
        indexedDB, IDBKeyRange, crypto: globalThis.crypto, AbortController: globalThis.AbortController, CONFIG_SCHEMA,
        gmGet: (k, d) => values.has(k) ? values.get(k) : d, gmSet: (k, v) => values.set(k, v), gmWatch() {},
        Config: { get: k => CONFIG_SCHEMA[k]?.default, set() {} }, sanitizeConfigValue: (_k, v) => v,
        IS_LIVE_HOST: true, isLiveRoomHostFrame: () => true,
        window: { addEventListener() {} }, document: { addEventListener() {}, querySelector: () => null, title: '' }, navigator: {},
        queueMicrotask, setTimeout: () => 1, clearTimeout() {}, notifyUI() {}, console, LOG_PREFIX: 'test',
        GM_xmlhttpRequest(opts) {
            if (failScenePullOnce && opts.url.includes('tables=scenes')) {
                failScenePullOnce = false;
                opts.onerror();
                return;
            }
            fetch(opts.url, { method: opts.method, headers: opts.headers, body: opts.data })
                .then(async r => opts.onload({ status: r.status, responseText: await r.text() }))
                .catch(opts.onerror);
        }
    };
    vm.createContext(ctx);
    vm.runInContext(part + '\nthis.bridge=LocalSyncModule;this.archive=LiveArchive;', ctx);
    ctx.bridge.attach();
    const db = await ctx.archive.open();
    t.after(() => db.close());

    // First tick fails mid scene pull -> cursor stays 0
    await ctx.bridge.tick();
    assert.equal((await req(db.transaction('scenes').objectStore('scenes').getAll())).length, 0);

    // Second tick succeeds -> pulls both scenes into IDB without adding anything to outbox!
    await ctx.bridge.tick();
    const localScenes = await req(db.transaction('scenes').objectStore('scenes').getAll());
    assert.equal(localScenes.length, 2);
    assert.equal((await req(db.transaction('desktopOutbox').objectStore('desktopOutbox').getAll())).length, 0, 'remote scene pull must not echo to outbox');
    const meta = await req(db.transaction('desktopSyncMeta').objectStore('desktopSyncMeta').getAll());
    assert.equal(meta.length, 1);
    assert.ok(meta[0].cursor >= a.maxSceneRevision());

    // Old receipt (stale nonce) MUST NOT delete a newer version of the same key in outbox!
    const key = room + ':dmid:nonce-test';
    const tx = db.transaction('desktopOutbox', 'readwrite');
    tx.objectStore('desktopOutbox').put({ table: 'chats', key, stamp: Date.now(), nonce: 'nonce-v2', row: makeChat('nonce-test', room, room + ':' + t2, t2 + 1000) });
    await done(tx);
    await ctx.bridge.acknowledge([{ table: 'chats', key, nonce: 'nonce-v1' }]);
    const remaining = await req(db.transaction('desktopOutbox').objectStore('desktopOutbox').getAll());
    assert.equal(remaining.length, 1);
    assert.equal(remaining[0].nonce, 'nonce-v2');
});

// ---------------------------------------------------------------------------
// Y03: New desktop + old script, new script + old desktop degrade, deletion blocks replay & scene_events
// ---------------------------------------------------------------------------
test('167-Y03 bidirectional compatibility and tombstone deletion blocks replay and audit regeneration', async t => {
    const { app, request } = await appFixture(t);
    const a = app.archive;
    const t0 = baseNow - 400000;
    const sid = room + ':' + t0;

    // 1. Old script (v1 payload without protocolVersion) pushing same scene twice: counts includes same!
    const v1Scene = { id: sid, room, startedAt: t0, lastLiveAt: t0 + 30000, endedAt: t0 + 30000, coverage: [[t0, t0 + 30000]], title: 'Old' };
    const r1 = await request('/api/sync/push', { client: 'scriptcat', scenes: [v1Scene] });
    assert.equal(r1.data.counts.scenes, 1);
    assert.equal(r1.data.changedCounts.scenes, 1);
    const r2 = await request('/api/sync/push', { client: 'scriptcat', scenes: [v1Scene] });
    assert.equal(r2.data.counts.scenes, 1, 'old script counts contract includes same');
    assert.equal(r2.data.changedCounts.scenes, 0);
    assert.equal(r2.data.sameCounts.scenes, 1);

    // 2. Delete whole scene -> clears scene_events, and offline replay neither resurrects scene nor regenerates scene_events!
    assert.ok(a.sceneEvents(room, sid).length > 0);
    const p = a.previewDeletion({ scope: 'scene', room, sceneId: sid, kind: 'all' });
    a.deleteHistory({ scope: 'scene', room, sceneId: sid, kind: 'all' }, p.counts);
    assert.equal(a.sceneEvents(room, sid).length, 0, 'full scene delete cleans scene_events');
    const replay = await request('/api/sync/push', { client: 'scriptcat', scenes: [v1Scene] });
    assert.deepEqual(replay.data.rejected, []);
    assert.equal(a.scenes(room).length, 0);
    assert.equal(a.sceneEvents(room, sid).length, 0, 'replaying deleted scene must not recreate scene_events');

    // 3. New script connected to an old desktop (status lacks capabilities.sceneCursor) degrades cleanly without advancing cursor
    const source = fs.readFileSync(join(__dirname, '../bilibili-live-toolbox.user.js'), 'utf8');
    let part = source.slice(source.indexOf('    const LocalSyncModule = (() => {'), source.indexOf('    const ChatStatsModule = (() => {'));
    part = part.replace(
        'return { enqueue, success, attach, card, outbox, tombstones, rememberDanmu, matchDanmu, guard, isBlocked, rememberTombstones, matchesDeletion, queueDeletion, notifyDeleted };',
        'return { enqueue, success, attach, card, outbox, tombstones, rememberDanmu, matchDanmu, guard, isBlocked, rememberTombstones, matchesDeletion, queueDeletion, notifyDeleted, tick };'
    );
    const indexedDB = new IDBFactory();
    const values = new Map([['toolbox.desktopPairing', { port: 19999, token: app.token }]]);
    let sawTablesScenes = false;
    const ctx = {
        indexedDB, IDBKeyRange, crypto: globalThis.crypto, AbortController: globalThis.AbortController, CONFIG_SCHEMA,
        gmGet: (k, d) => values.has(k) ? values.get(k) : d, gmSet: (k, v) => values.set(k, v), gmWatch() {},
        Config: { get: k => CONFIG_SCHEMA[k]?.default, set() {} }, sanitizeConfigValue: (_k, v) => v,
        IS_LIVE_HOST: true, isLiveRoomHostFrame: () => true,
        window: { addEventListener() {} }, document: { addEventListener() {}, querySelector: () => null, title: '' }, navigator: {},
        queueMicrotask, setTimeout: () => 1, clearTimeout() {}, notifyUI() {}, console, LOG_PREFIX: 'test',
        GM_xmlhttpRequest(opts) {
            if (opts.url.includes('tables=scenes')) sawTablesScenes = true;
            if (opts.url.endsWith('/status')) return opts.onload({ status: 200, responseText: JSON.stringify({ online: true, revision: 0, boot: 'old', version: '1.6.6' }) });
            return opts.onload({ status: 200, responseText: JSON.stringify({ scenes: [], settings: [], custom_dict: [], deletions: [], more: false, revision: 0 }) });
        }
    };
    vm.createContext(ctx);
    vm.runInContext(part + '\nthis.bridge=LocalSyncModule;this.archive=LiveArchive;', ctx);
    ctx.bridge.attach();
    const db = await ctx.archive.open();
    t.after(() => db.close());
    await ctx.bridge.tick();
    assert.equal(sawTablesScenes, false, 'degrades cleanly when desktop lacks sceneCursor capability');
    assert.equal((await req(db.transaction('desktopSyncMeta').objectStore('desktopSyncMeta').getAll())).length, 0);
});

// ---------------------------------------------------------------------------
// Y04: Gift DOM<->WS & Guard order promotion preserve earliest (receivedAt, receivedSource) pair
// ---------------------------------------------------------------------------
test('167-Y04 gift DOM/WS both orders and guard order promotion preserve earliest receivedAt/receivedSource pair without breaking source/pricing', t => {
    const t0 = baseNow - 60000;
    const sid = room + ':' + t0;
    const domGift = makeGift('dom|10001|灯牌|1|100', room, sid, t0 + 1000, {
        key: `${room}|gift|dom|10001|灯牌|1|100`, source: 'dom', receivedAt: t0 + 900, receivedSource: 'userscript-dom'
    });
    const wsGift = makeGift('tid-y04', room, sid, t0 + 2000, {
        receivedAt: t0 + 1900, receivedSource: 'desktop-ws', medalName: '牌', medalLevel: 20
    });

    for (const seq of [[domGift, wsGift], [wsGift, domGift]]) {
        const a = mem(t);
        for (const r of seq) a.push({ records: [r] });
        const rows = a.rows("SELECT payload FROM records WHERE kind='gift'").map(dataOf);
        assert.equal(rows.length, 1);
        assert.equal(rows[0].key, wsGift.key);
        assert.notEqual(rows[0].source, 'dom', 'business source stays canonical non-dom');
        assert.equal(rows[0].receivedAt, t0 + 900, 'earliest receivedAt preserved in both arrival orders');
        assert.equal(rows[0].receivedSource, 'userscript-dom', 'paired receivedSource preserved');
        assert.equal(rows[0].price, 0.1);
    }

    // Guard order promotion preserves earliest receivedAt/receivedSource pair & exact price
    const a = mem(t);
    const buy = { room, key: room + '|guard|buy-1', kind: 'guard', sceneId: sid, time: t0 + 3000, uid: '55', user: 'GUser', text: '舰长', guardLevel: 3, quantity: 1, price: 198, priceExact: false, guardCommand: 'GUARD_BUY', receivedAt: t0 + 2950, receivedSource: 'desktop-ws' };
    const toast = { room, key: room + '|guard|order|ord-55', kind: 'guard', sceneId: sid, time: t0 + 4000, uid: '55', user: 'GUser', text: '舰长', guardLevel: 3, quantity: 1, price: 138, priceExact: true, guardCommand: 'USER_TOAST_MSG_V2', orderId: 'ord-55', receivedAt: t0 + 3950, receivedSource: 'userscript-ws' };
    a.push({ records: [buy] });
    a.push({ records: [toast] });
    const g = a.rows("SELECT payload FROM records WHERE kind='guard'").map(dataOf);
    assert.equal(g.length, 1);
    assert.equal(g[0].key, toast.key);
    assert.equal(g[0].price, 138);
    assert.equal(g[0].receivedAt, t0 + 2950);
    assert.equal(g[0].receivedSource, 'desktop-ws');
});

// ---------------------------------------------------------------------------
// C01: Duplicate scene/chat, tombstone intercept, combo aggregate replaced by detail
// ---------------------------------------------------------------------------
test('167-C01 idempotent ops do not bump versions; combo aggregate deletion marks all affected scenes', t => {
    const a = mem(t);
    const t0 = baseNow - 300000, t1 = baseNow - 100000;
    const sA = room + ':' + t0, sB = room + ':' + t1;
    a.push({
        scenes: [
            makeV2Scene(room, t0, { lastLiveAt: t0 + 60000, endedAt: t0 + 60000, endEvidenceAt: t0 + 60000 }),
            makeV2Scene(room, t1, { lastLiveAt: t1 + 60000, endedAt: t1 + 60000, endEvidenceAt: t1 + 60000 })
        ],
        chats: [makeChat('dup1', room, sA, t0 + 1000)]
    });
    const rv1 = a.roomVersion(room);
    const dv1 = a.sceneDataVersion(room, sA);
    const rev1 = a.change;

    // Duplicate scene & chat -> status 'same', NO version bumps!
    const dupRes = a.push({
        scenes: [makeV2Scene(room, t0, { lastLiveAt: t0 + 60000, endedAt: t0 + 60000, endEvidenceAt: t0 + 60000 })],
        chats: [makeChat('dup1', room, sA, t0 + 1000)]
    });
    assert.equal(dupRes.changedCounts.scenes, 0);
    assert.equal(dupRes.changedCounts.chats, 0);
    assert.equal(dupRes.sameCounts.scenes, 1);
    assert.equal(dupRes.sameCounts.chats, 1);
    assert.equal(a.roomVersion(room), rv1);
    assert.equal(a.sceneDataVersion(room, sA), dv1);
    assert.equal(a.change, rev1);

    // Tombstone intercept -> 'same', no version bump
    const plan = a.previewDeletion({ scope: 'chat', room, targetKey: room + ':dmid:dup1' });
    a.deleteHistory({ scope: 'chat', room, targetKey: room + ':dmid:dup1' }, plan.counts);
    const rvAfterDel = a.roomVersion(room);
    const dvAfterDel = a.sceneDataVersion(room, sA);
    const blocked = a.push({ chats: [makeChat('dup1', room, sA, t0 + 1000)] });
    assert.equal(blocked.changedCounts.chats, 0);
    assert.equal(blocked.sameCounts.chats, 1);
    assert.equal(a.roomVersion(room), rvAfterDel);
    assert.equal(a.sceneDataVersion(room, sA), dvAfterDel);

    // Combo aggregate in sA replaced by detailed gift in sB -> BOTH sA and sB data versions bump!
    a.push({ records: [makeGift('combo-1', room, sA, t0 + 2000, { comboId: 'cb-1', isCombo: true, price: 10 })] });
    const dvA = a.sceneDataVersion(room, sA);
    const dvB = a.sceneDataVersion(room, sB);
    const rep = a.push({ records: [makeGift('detail-1', room, sB, t1 + 2000, { comboId: 'cb-1', isCombo: false, price: 10 })] });
    assert.equal(rep.changedCounts.records, 1);
    assert.ok(a.sceneDataVersion(room, sA) > dvA, 'source scene sA invalidated when combo deleted');
    assert.ok(a.sceneDataVersion(room, sB) > dvB, 'target scene sB invalidated when detail inserted');
});

// ---------------------------------------------------------------------------
// C02: Explicit unassigned, missing sceneId, same-key A -> B migration, untouched C keeps cache
// ---------------------------------------------------------------------------
test('167-C02 explicit unassigned, missing sceneId auto-scope, and A->B migration invalidate exact scenes while untouched C stays cached', t => {
    const a = mem(t);
    const q = new Queries(a);
    const tA = baseNow - 600000, tB = baseNow - 400000, tC = baseNow - 200000;
    const sA = room + ':' + tA, sB = room + ':' + tB, sC = room + ':' + tC;
    a.push({
        scenes: [
            makeV2Scene(room, tA, { lastLiveAt: tA + 60000, endedAt: tA + 60000, endEvidenceAt: tA + 60000 }),
            makeV2Scene(room, tB, { lastLiveAt: tB + 60000, endedAt: tB + 60000, endEvidenceAt: tB + 60000 }),
            makeV2Scene(room, tC, { lastLiveAt: tC + 60000, endedAt: tC + 60000, endEvidenceAt: tC + 60000 })
        ],
        chats: [
            makeChat('move-1', room, sA, tA + 1000),
            makeChat('keep-c', room, sC, tC + 1000)
        ]
    });

    // Populate persistent scene_cache for A, B, C
    assert.equal(q.stats(new URLSearchParams({ room, scene: sA, window: 'all' }), baseNow).total, 1);
    assert.equal(q.stats(new URLSearchParams({ room, scene: sB, window: 'all' }), baseNow).total, 0);
    assert.equal(q.stats(new URLSearchParams({ room, scene: sC, window: 'all' }), baseNow).total, 1);
    assert.equal(a.one('SELECT COUNT(*) n FROM scene_cache WHERE room=?', room).n, 3);

    // 1. Explicit unassigned push does NOT wipe sA/sB/sC persisted cache!
    a.push({ chats: [makeChat('u-1', room, 'unassigned', baseNow - 10000)] });
    assert.equal(a.one('SELECT COUNT(*) n FROM scene_cache WHERE room=? AND sceneId=?', room, sC).n, 1);

    // 2. Omitted sceneId auto-scoped to sB invalidates sB (not sC)
    a.push({ chats: [{ room, key: room + ':dmid:auto-b', id: 'auto-b', time: tB + 2000, uid: '2', user: 'U2', text: 'auto' }] });
    assert.equal(a.one('SELECT COUNT(*) n FROM scene_cache WHERE room=? AND sceneId=?', room, sB).n, 0);
    assert.equal(a.one('SELECT COUNT(*) n FROM scene_cache WHERE room=? AND sceneId=?', room, sC).n, 1);
    assert.equal(q.stats(new URLSearchParams({ room, scene: sB, window: 'all' }), baseNow).total, 1);

    // 3. Reassign move-1 from sA -> sB: BOTH sA and sB caches invalidate, sC stays cached!
    a.push({ chats: [makeChat('move-1', room, sB, tA + 1000)] });
    assert.equal(a.one('SELECT COUNT(*) n FROM scene_cache WHERE room=? AND sceneId=?', room, sA).n, 0);
    assert.equal(a.one('SELECT COUNT(*) n FROM scene_cache WHERE room=? AND sceneId=?', room, sB).n, 0);
    assert.equal(a.one('SELECT COUNT(*) n FROM scene_cache WHERE room=? AND sceneId=?', room, sC).n, 1);

    // Even after recreating Queries (simulating restart), counts are 0 and 2!
    const q2 = new Queries(a);
    assert.equal(q2.stats(new URLSearchParams({ room, scene: sA, window: 'all' }), baseNow).total, 0);
    assert.equal(q2.stats(new URLSearchParams({ room, scene: sB, window: 'all' }), baseNow).total, 2);
});

// ---------------------------------------------------------------------------
// C03: Ended scene 5000 chats + 1 late chat -> immediately 5001, persists after restart, stale write-back refused
// ---------------------------------------------------------------------------
test('167-C03 ended scene 5000+1 late chat updates immediately without 10s staleness and rejects stale cache write-back', t => {
    const a = mem(t);
    const q = new Queries(a);
    const t0 = baseNow - 600000;
    const end = baseNow - 300000;
    const sid = room + ':' + t0;
    a.push({ scenes: [makeV2Scene(room, t0, { lastLiveAt: end, endedAt: end, endEvidenceAt: end })] });
    // Bulk insert 5000 chats quickly
    a.atomic(() => {
        for (let i = 0; i < 5000; i++) {
            const c = makeChat('m' + i, room, sid, t0 + 1000 + i);
            a.run('INSERT INTO chats VALUES (?,?,?,?,?,?,?,?,?)', c.key, c.room, c.sceneId, c.time, c.uid, c.user, c.text, 0, JSON.stringify(c));
        }
        a.bumpSceneDataVersion(room, sid);
    });
    const p = new URLSearchParams({ room, scene: sid, window: 'all' });
    assert.equal(q.stats(p, baseNow).total, 5000);

    // Simulate stale async computation racing with a late-arriving chat:
    // Clear cache first, start stats() and mutate DB in beforeCacheWrite hook!
    a.invalidateSceneCache(room, sid);
    q.statsCache.clear();
    const raced = q.stats(p, baseNow, {
        beforeCacheWrite() {
            a.push({ chats: [makeChat('late-5001', room, sid, end - 100)] });
        }
    });
    assert.equal(raced.total, 5000);
    // Stale 5000 result MUST NOT have been written to scene_cache or statsCache!
    assert.equal(a.one('SELECT COUNT(*) n FROM scene_cache WHERE room=? AND sceneId=?', room, sid).n, 0);
    // Immediate next read sees 5001 (no 10s stale cache reuse!) and persists 5001 across restart
    assert.equal(q.stats(p, baseNow).total, 5001);
    const qAfterRestart = new Queries(a);
    assert.equal(qAfterRestart.stats(p, baseNow).total, 5001);
});

// ---------------------------------------------------------------------------
// C04: Deletion, dict change, short-room merge, migration, and cross-scene consistency
// ---------------------------------------------------------------------------
test('167-C04 deletion, dict change, short-room alias merge and cross-scene stats stay consistent', t => {
    const a = mem(t);
    const q = new Queries(a);
    const t0 = baseNow - 400000, t1 = baseNow - 200000;
    const sA = room + ':' + t0, sB = room + ':' + t1;

    // Insert via short room first, then canonical room
    a.push({
        scenes: [makeV2Scene(shortRoom, t0, { lastLiveAt: t0 + 30000, endedAt: t0 + 30000, endEvidenceAt: t0 + 30000 })],
        chats: [makeChat('s1', shortRoom, shortRoom + ':' + t0, t0 + 1000, { uid: '77', user: 'SameViewer', text: '测试专词' })]
    });
    a.push({
        scenes: [makeV2Scene(room, t1, { lastLiveAt: t1 + 30000, endedAt: t1 + 30000, endEvidenceAt: t1 + 30000 })],
        chats: [makeChat('s2', room, sB, t1 + 1000, { uid: '77', user: 'SameViewer', text: '测试专词' })]
    });
    a.atomic(() => a.addAlias(shortRoom, room));

    const cross = q.stats(new URLSearchParams({ room, window: 'all' }), baseNow);
    assert.equal(cross.total, 2);
    assert.equal(cross.uniqueUsers, 1, 'unique users deduplicated across scenes by uid');

    // Dict change invalidates cached word ranks immediately
    a.push({ custom_dict: [{ key: 'toolbox.customWords', value: '测试专词', updatedAt: baseNow }] });
    const afterDict = q.stats(new URLSearchParams({ room, window: 'all' }), baseNow);
    assert.equal(afterDict.wordRank[0].word, '测试专词');
    assert.equal(afterDict.wordRank[0].count, 2);

    // Migrate s1 from sA -> sB and delete s2
    a.push({ chats: [makeChat('s1', room, sB, t0 + 1000, { uid: '77', user: 'SameViewer', text: '测试专词' })] });
    const dp = a.previewDeletion({ scope: 'chat', room, targetKey: room + ':dmid:s2' });
    a.deleteHistory({ scope: 'chat', room, targetKey: room + ':dmid:s2' }, dp.counts);
    assert.equal(q.stats(new URLSearchParams({ room, window: 'all' }), baseNow).total, 1);
    assert.equal(q.stats(new URLSearchParams({ room, scene: sA, window: 'all' }), baseNow).total, 0);
    assert.equal(q.stats(new URLSearchParams({ room, scene: sB, window: 'all' }), baseNow).total, 1);
});

// ---------------------------------------------------------------------------
// P01: Sparse rank pagination past scan budget, bidirectional empty pages + frontend pagedFeed
// ---------------------------------------------------------------------------
test('167-P01 sparse rank pagination across scan budget and bidirectional empty pages with non-null next', async t => {
    const a = mem(t);
    // Use a smaller scan budget (100) to simulate 43,911 sparse position fast and deterministically.
    const q = new Queries(a, { pageScanBudget: 100 });
    const t0 = baseNow - 600000;
    const sid = room + ':' + t0;
    a.atomic(() => {
        for (let i = 0; i < 250; i++) {
            // Put 10 matches in the earliest region (i = 0..9, reverse index 240..249 > 100 scan budget)
            const text = i < 10 ? '稀有目标词' : '普通弹幕';
            const c = makeChat('p' + String(i).padStart(4, '0'), room, sid, t0 + i * 1000, { text });
            a.run('INSERT INTO chats VALUES (?,?,?,?,?,?,?,?,?)', c.key, c.room, c.sceneId, c.time, c.uid, c.user, c.text, 0, JSON.stringify(c));
        }
    });
    a.push({ custom_dict: [{ key: 'toolbox.customWords', value: '稀有目标词', updatedAt: baseNow }] });

    // Reverse scan (desc): page 1 returns empty items BUT non-null next cursor!
    const found = [];
    let cursor = null;
    let emptyPages = 0;
    for (let step = 0; step < 5; step++) {
        const p = new URLSearchParams({ room, scene: sid, rank: 'w:稀有目标词', order: 'desc', limit: '80' });
        if (cursor) { p.set('before', String(cursor[0])); p.set('beforeKey', cursor[1]); }
        const res = q.page('chats', p);
        if (!res.items.length && res.next) emptyPages++;
        found.push(...res.items);
        cursor = res.next;
        if (!cursor) break;
    }
    assert.ok(emptyPages >= 1, 'sparse scan yields empty page with non-null next cursor');
    assert.equal(found.length, 10, 'all sparse matches recovered across pages');

    // Forward scan (asc) starting from earliest with matches only at the tail: empty page with non-null next!
    const pFwd = new URLSearchParams({ room, scene: sid, rank: 'w:稀有目标词', order: 'asc', limit: '80', after: String(t0 + 20 * 1000), afterKey: room + ':dmid:p0020' });
    const fwd1 = q.page('chats', pFwd);
    assert.equal(fwd1.items.length, 0);
    assert.ok(fwd1.next, 'forward empty scan preserves next cursor');

    // Frontend pagedFeed keeps 'newer' button visible on empty later page when next is non-null, and clears cursors on reset!
    const web = fs.readFileSync(join(__dirname, '../web/app.mjs'), 'utf8');
    const fnStart = web.indexOf('async function pagedFeed(');
    const fnEnd = web.indexOf('async function loadArchive(', fnStart);
    const code = web.slice(fnStart, fnEnd);
    const nodes = { 'archive-more': { hidden: true }, 'archive-newer': { hidden: true } };
    const state = { archiveOrder: 'asc', archiveEpoch: 1 };
    const feedStates = new Map();
    let resp, lastMsg = '', lastUrlArgs = null;
    const ctx = {
        state, feedStates, $: id => nodes[id],
        url: (_p, args) => { lastUrlArgs = args; return args; },
        api: async () => resp,
        feed: (_target, rows, msg) => { lastMsg = msg; feedStates.set('archive-feed', { rows }); }
    };
    vm.createContext(ctx);
    vm.runInContext(code + '\nthis.page=pagedFeed;', ctx);

    // Empty initial page with next -> shows continuation message, keeps more visible
    resp = { items: [], next: [1000, 'k1'] };
    await ctx.page('archive', 'archive-feed', '/api/chats', {}, 1, '', '暂无归档');
    assert.equal(nodes['archive-more'].hidden, false);
    assert.match(lastMsg, /继续搜索/);

    // Empty 'later' page with next -> keeps newer button visible and advances state.archiveLater!
    resp = { items: [], next: [2000, 'k2'] };
    await ctx.page('archive', 'archive-feed', '/api/chats', {}, 1, 'later', '暂无归档');
    assert.equal(nodes['archive-newer'].hidden, false, 'newer button must stay visible on empty later page with next');
    assert.deepEqual(state.archiveLater, [2000, 'k2']);

    // Next 'later' call uses saved archiveLater cursor
    resp = { items: [{ time: 3000, key: 'k3' }], next: null };
    await ctx.page('archive', 'archive-feed', '/api/chats', {}, 1, 'later', '暂无归档');
    assert.equal(lastUrlArgs.after, 2000);
    assert.equal(lastUrlArgs.afterKey, 'k2');
});

// ---------------------------------------------------------------------------
// P02: Rank sample truncation exact boundary (limit-1, limit, limit+1) + custom window
// ---------------------------------------------------------------------------
test('167-P02 rank truncation flag triggers strictly above sample limit without truncating full total', t => {
    const a = mem(t);
    const limit = 20; // exact boundary test for limit-1 (19), limit (20), limit+1 (21) — mirrors 299999/300000/300001
    const q = new Queries(a, { rankSampleLimit: limit });
    const t0 = baseNow - 600000;
    const sid = room + ':' + t0;
    a.push({ scenes: [makeV2Scene(room, t0, { lastLiveAt: t0 + 100000, endedAt: t0 + 100000, endEvidenceAt: t0 + 100000 })] });

    const insertN = (fromIdx, count) => {
        a.atomic(() => {
            for (let i = fromIdx; i < fromIdx + count; i++) {
                const c = makeChat('r' + i, room, sid, t0 + 1000 + i * 100, { text: '测试词' });
                a.run('INSERT INTO chats VALUES (?,?,?,?,?,?,?,?,?)', c.key, c.room, c.sceneId, c.time, c.uid, c.user, c.text, 0, JSON.stringify(c));
            }
            a.bumpSceneDataVersion(room, sid);
            a.invalidateSceneCache(room, sid);
        });
    };

    // limit - 1
    insertN(0, limit - 1);
    let st = q.stats(new URLSearchParams({ room, scene: sid, window: 'all' }), baseNow);
    assert.equal(st.total, limit - 1);
    assert.equal(st.sample, limit - 1);
    assert.equal(st.truncated, false);

    // exact limit
    insertN(limit - 1, 1);
    st = q.stats(new URLSearchParams({ room, scene: sid, window: 'all' }), baseNow);
    assert.equal(st.total, limit);
    assert.equal(st.sample, limit);
    assert.equal(st.truncated, false);

    // limit + 1 -> truncated=true, sample=limit, full total=limit+1!
    insertN(limit, 1);
    st = q.stats(new URLSearchParams({ room, scene: sid, window: 'all' }), baseNow);
    assert.equal(st.total, limit + 1, 'full total is never truncated');
    assert.equal(st.sample, limit);
    assert.equal(st.truncated, true);

    // Custom time window containing only 5 rows -> NOT truncated!
    const win = q.stats(new URLSearchParams({ room, scene: sid, window: 'custom', from: String(t0 + 1000), to: String(t0 + 1400) }), baseNow);
    assert.equal(win.total, 5);
    assert.equal(win.truncated, false);
});

// ---------------------------------------------------------------------------
// F01: Write lock backoff, spill-to-disk, spill failure warning, rejection isolation, idempotent recovery replay
// ---------------------------------------------------------------------------
test('167-F01 write backoff prevents retry storm, spills to JSONL, warns on spill failure, isolates rejections, and replays idempotently', t => {
    const dir = fs.mkdtempSync(join(os.tmpdir(), 'toolbox167-spill-'));
    let clock = baseNow;
    const a = new Archive(':memory:', { now: () => clock });
    const mgr = new RoomManager(a, {}, () => {}, {
        now: () => clock, setInterval: () => 1, clearInterval() {}, setTimeout: () => 1, clearTimeout() {}, random: () => 0,
        spillDir: join(dir, 'spill'), maxQueueSize: 5
    });
    a.watch({ room, entered: room, uid: '1', anchorName: 'A', title: 'T' }, true);
    mgr.enable(a.watched()[0]);
    const w = mgr.workers.get(room);
    w.live = true;
    t.after(() => { mgr.stop(); a.close(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); });

    // 1. Force DB push failure -> triggers backoff, no retry storm during backoff, overflows to JSONL spill
    const origPush = a.push.bind(a);
    let pushCalls = 0;
    a.push = () => { pushCalls++; throw Error('SQLITE_BUSY: database is locked'); };
    for (let i = 0; i < 8; i++) {
        w._enqueue({ table: 'records', row: makeGift('f' + i, room, 'unassigned', baseNow + i, { price: 10 }) });
    }
    assert.equal(w.queue.length, 5, 'memory queue capped at maxQueueSize');
    assert.equal(w.spilledCount, 3, 'overflow spilled to JSONL');

    const f1 = w.flush();
    assert.equal(f1.ok, false);
    assert.equal(pushCalls, 1);
    assert.ok(w.writeBackoffUntil > clock);

    // Repeated flush calls during backoff do NOT call archive.push (no retry storm!)
    clock += 500;
    assert.equal(w.flush().backedOff, true);
    assert.equal(pushCalls, 1);

    // 2. Restore DB and advance past backoff -> flushes memory queue & replays JSONL without duplicate revenue!
    a.push = origPush;
    clock = w.writeBackoffUntil + 100;
    assert.equal(w.flush().ok, true);
    assert.equal(w.queue.length, 0);
    assert.equal(w.spilledCount, 0);
    assert.equal(a.one("SELECT COUNT(*) n FROM records WHERE room=?", room).n, 8);
    assert.equal(a.one("SELECT SUM(price) s FROM records WHERE room=?", room).s, 80);

    // 3. Single invalid row rejected -> counted in rejectedCount, NOT re-queued!
    w._enqueue({ table: 'chats', row: { room: 'bad-room', key: 'bad', time: 0 } });
    assert.equal(w.flush().ok, true);
    assert.equal(w.queue.length, 0);
    assert.equal(w.rejectedCount, 1);

    // 4. Spill failure surfaces explicit persistenceFailed & droppedCount warning
    w.spillPath = join(dir, 'not-a-dir', 'spill.jsonl');
    fs.writeFileSync(join(dir, 'not-a-dir'), 'file-blocking-dir');
    for (let i = 0; i < 7; i++) w._enqueue({ table: 'chats', row: makeChat('drop' + i, room, 'unassigned', baseNow + 1000 + i) });
    assert.equal(w.persistenceFailed, true);
    assert.equal(w.droppedCount, 2);
    assert.match(w.lastError, /可能已丢失/);
});

// ---------------------------------------------------------------------------
// M01: Repeated idempotent v1.6.7 migration, read-only diagnostics, preservation of legacy data
// ---------------------------------------------------------------------------
test('167-M01 legacy v1.6.6 DB migrates idempotently, preserves counts/revenues/deletions, and read-only diagnostics classify anomalies', t => {
    const dir = tempDir(t, 'toolbox167-mig-');
    const dbPath = join(dir, 'archive.sqlite');

    // Create a simulated v1.6.6 DB (pre-v167-migration, old scene_cache schema without cacheVer/dataRev)
    const t0 = baseNow - 800000, t1 = baseNow - 400000;
    const s0 = room + ':' + t0, s1 = room + ':' + t1;
    let a = new Archive(dbPath);
    a.atomic(() => {
        a.run("DELETE FROM metadata WHERE key='v167-migration'");
        const legacyScene0 = { id: s0, room, startedAt: t0, lastLiveAt: t0 + 100000, endedAt: t0 + 100000, title: 'Legacy0', coverage: [[t0, t0 + 115000]] };
        const legacyScene1 = { id: s1, room, startedAt: t1, lastLiveAt: t1 + 50000, endedAt: 0, title: 'Unended1', coverage: [[t1, t1 + 50000]] };
        a.run('INSERT INTO scenes VALUES (?,?,?,?,?,?,?)', s0, room, t0, legacyScene0.lastLiveAt, legacyScene0.endedAt, 1, JSON.stringify(legacyScene0));
        a.run('INSERT INTO scenes VALUES (?,?,?,?,?,?,?)', s1, room, t1, legacyScene1.lastLiveAt, legacyScene1.endedAt, 2, JSON.stringify(legacyScene1));
        const ch = makeChat('leg1', room, s0, t0 + 110000); // 10s beyond endedAt (0_30s bucket)
        const preWait = makeChat('pre1', room, 'unassigned', t1 - 10 * 60 * 1000); // 10m before s1 -> pre_start_waiting
        const g = makeGift('legG', room, s0, t0 + 2000, { price: 50 });
        a.run('INSERT INTO chats VALUES (?,?,?,?,?,?,?,?,?)', ch.key, room, ch.sceneId, ch.time, ch.uid, ch.user, ch.text, 0, JSON.stringify(ch));
        a.run('INSERT INTO chats VALUES (?,?,?,?,?,?,?,?,?)', preWait.key, room, preWait.sceneId, preWait.time, preWait.uid, preWait.user, preWait.text, 0, JSON.stringify(preWait));
        a.run('INSERT INTO records VALUES (?,?,?,?,?,?,?,?,?,?,?)', g.key, room, g.sceneId, g.time, g.uid, g.user, g.text, 'gift', 50, 0, JSON.stringify(g));
        // Insert an old v1.6.6 cache row with cacheVer=1
        a.run('INSERT INTO scene_cache(cacheKey,room,sceneId,dictHash,sceneRev,cacheVer,dataRev,payload) VALUES (?,?,?,?,?,?,?,?)',
            JSON.stringify([room, s0, 'all']), room, s0, '', 1, 1, 0, '{}');
    });
    a.close();

    // First open runs v167-migration
    a = new Archive(dbPath);
    const sc0 = a.scenes(room).find(s => s.id === s0);
    assert.equal(sc0.sceneState, 'ENDED');
    assert.equal(sc0.endEvidenceAt, t0 + 100000);
    assert.equal(sc0.endEvidenceSource, 'legacy-unknown', 'legacy end source preserved as unknown');
    assert.equal(a.one('SELECT COUNT(*) n FROM scene_cache').n, 0, 'pre-v167 cache invalidated');
    // Chats do NOT get fabricated receivedAt
    const legChat = dataOf(a.one('SELECT payload FROM chats WHERE key=?', room + ':dmid:leg1'));
    assert.equal(legChat.receivedAt, undefined, 'legacy chats keep receivedAt unknown');

    const snapshot1 = inspectArchive(a, baseNow);
    assert.equal(snapshot1.totals.scenes, 2);
    assert.equal(snapshot1.totals.chats, 2);
    assert.equal(snapshot1.totals.giftYuan, 50);
    assert.equal(snapshot1.unendedScenes.length, 1);
    assert.equal(snapshot1.coverageBeyondEnd.length, 1);
    assert.equal(snapshot1.coverageBeyondEnd[0].bucket, '0_30s');
    assert.equal(snapshot1.eventsBeyondEnd.length, 1);
    assert.equal(snapshot1.unassignedSummary.preStartWaiting, 1);
    assert.equal(overshootBucket(30000), '0_30s');
    assert.equal(overshootBucket(150000), '30s_5m');
    assert.equal(overshootBucket(10 * 60 * 1000), '5m_30m');
    assert.equal(overshootBucket(31 * 60 * 1000), 'gt_30m');
    const revBeforeReopen = a.change;
    a.close();

    // Second open is strictly idempotent (zero changes!)
    a = new Archive(dbPath);
    assert.equal(a.change, revBeforeReopen);
    const snapshot2 = inspectArchive(a, baseNow);
    assert.deepEqual(snapshot2.totals, snapshot1.totals);
    assert.equal(STATS_CACHE_VERSION, 3);
    a.close();
});

// ---------------------------------------------------------------------------
// R1-R6, F2, Y05, Y06 + standalone recovery loop + version synchronization
// ---------------------------------------------------------------------------
test('167-R1-R3 cold-start 3.5h offline enters VERIFYING, op=8 auth frame alone cannot verify, and pre-auth gap is never fabricated into coverage', t => {
    let clock = baseNow;
    const t0 = baseNow - 4 * 3600 * 1000;
    const sid = room + ':' + t0;
    const meta = { room, uid: '1', live: true, startedAt: t0, title: 'ColdStart', anchorName: 'A' };
    const unended = makeV2Scene(room, t0, { lastLiveAt: t0 + 600000, endedAt: 0, coverage: [[t0, t0 + 600000]] });

    // R1: Cold start WITHOUT clearing constructor-loaded w.scene MUST enter VERIFYING and keep lastLiveAt unchanged!
    const a1 = new Archive(':memory:', { now: () => clock });
    a1.watch({ ...meta, entered: room }, true);
    a1.push({ scenes: [unended] });
    const m1 = new RoomManager(a1, { gifts: async () => [], emotes: async () => ({ groups: [] }) }, () => {}, {
        now: () => clock, setInterval: () => 1, clearInterval() {}, setTimeout: () => 1, clearTimeout() {}
    });
    m1.enable(a1.watched()[0]);
    const w1 = m1.workers.get(room);
    w1.connect = async () => {}; w1.refreshCatalog = async () => {};
    t.after(() => { m1.stop(); a1.close(); });
    assert.equal(w1.scene?.id, sid, 'constructor loaded last scene from DB');
    w1.applyMeta(meta);
    assert.equal(w1.status().runtimeState, 'VERIFYING');
    assert.equal(w1.scene, null);
    assert.equal(a1.scenes(room)[0].lastLiveAt, unended.lastLiveAt);

    // R2 & R3: Auth frame (op=8) at 59s without business frame cannot confirm recovery,
    // and once a real business frame arrives later, coverage starts strictly at authenticatedAt (never t=0!).
    const ended = makeV2Scene(room, t0, { lastLiveAt: t0 + 600000, endedAt: t0 + 600000, endEvidenceAt: t0 + 600000, endEvidenceId: 'endOne', coverage: [[t0, t0 + 600000]] });
    const a2 = new Archive(':memory:', { now: () => clock });
    a2.watch({ ...meta, entered: room }, true);
    a2.push({ scenes: [ended] });
    const m2 = new RoomManager(a2, { gifts: async () => [], emotes: async () => ({ groups: [] }) }, () => {}, {
        now: () => clock, setInterval: () => 1, clearInterval() {}, setTimeout: () => 1, clearTimeout() {}
    });
    m2.enable(a2.watched()[0]);
    const w2 = m2.workers.get(room);
    w2.connect = async () => {}; w2.refreshCatalog = async () => {};
    t.after(() => { m2.stop(); a2.close(); });

    const begin = clock;
    w2.applyMeta(meta);
    for (let i = 1; i <= 9; i++) { clock += 6000; w2.applyMeta(meta); }
    clock += 5000; // +59s
    const authAt = clock;
    const fakeSock = { send() {}, ping() {}, readyState: WebSocket.OPEN, terminate() {} };
    w2.socket = fakeSock;
    w2.frame(fakeSock, 8, Buffer.from('{"code":0}'));
    clock += 1000; // +60s, still NO business frame (op=3/5)
    w2.applyMeta(meta);
    assert.notEqual(a2.scenes(room)[0].sceneState, 'LIVE', 'R2: op=8 auth frame alone cannot confirm recovery');
    assert.equal(a2.scenes(room)[0].coverage.some(([a, b]) => a < authAt && b > begin), false, 'R3: pre-auth 59s never fabricated into coverage');

    // Now deliver a real business frame (op=3) at +62s and confirm -> recovers with coverage starting at authAt!
    clock += 2000;
    const bizAt = clock;
    w2.frame(fakeSock, 3, Buffer.from(''));
    w2.applyMeta(meta);
    const recovered = a2.scenes(room)[0];
    assert.equal(recovered.sceneState, 'LIVE');
    const recInterval = recovered.coverage.find(([, b]) => b >= begin);
    assert.deepEqual(recInterval, [authAt, bizAt], 'only real authenticated interval [authAt, bizAt] is recorded');
});

test('167-R4-R6 strict recovery proof requires exact targetEndId, exact targetEndAt, and window strictly after closed.at', () => {
    const t0 = baseNow - 4 * 3600 * 1000;
    const sid = room + ':' + t0;
    const endedAt = t0 + 600000;
    const ended = makeV2Scene(room, t0, { lastLiveAt: endedAt, endedAt, endEvidenceAt: endedAt, endEvidenceId: 'endOne', coverage: [[t0, endedAt]] });
    const cases = [
        ['R4 missing targetEndId', { targetEndAt: endedAt }],
        ['R5 targetEndAt +1ms with wrong ID', { targetEndAt: endedAt + 1, targetEndId: 'wrong' }],
        ['R6 window ending at closed.at', { targetEndAt: endedAt, targetEndId: 'endOne', from: t0 + 10000, to: endedAt }],
        ['R6b window starting before closed.at', { targetEndAt: endedAt, targetEndId: 'endOne', from: endedAt - 1000, to: endedAt + 70000 }]
    ];
    for (const [label, patch] of cases) {
        const recovery = { sceneId: sid, from: baseNow - 70000, to: baseNow, samples: 2, wsAuthenticated: true, ...patch };
        const res = SE.validateAndMergeScene(ended, { ...ended, endedAt: 0, endEvidenceAt: 0, lastLiveAt: baseNow, recovery }, { now: baseNow });
        assert.notEqual(res.scene?.sceneState, 'LIVE', label);
        assert.equal(res.rejected, true, label + ' must report rejected=true');
        assert.ok(res.reason, label + ' must report stable reason code');
    }
});

test('167-F2 stop() isolates saveScene SQLITE_FULL failure, spills memory queue atomically, replays on restart, and isolates multi-room stop', t => {
    const dir = fs.mkdtempSync(join(os.tmpdir(), 'toolbox167-f2-'));
    let clock = baseNow;
    const a = new Archive(':memory:', { now: () => clock });
    const t0 = baseNow - 300000;
    const sid = room + ':' + t0;
    a.watch({ room, entered: room, uid: '1', anchorName: 'A', title: 'T' }, true);
    a.watch({ room: otherRoom, entered: otherRoom, uid: '2', anchorName: 'B', title: 'T2' }, true);
    a.push({ scenes: [makeV2Scene(room, t0, { lastLiveAt: baseNow - 1000, coverage: [[t0, baseNow - 1000]] })] });

    const mgr = new RoomManager(a, { gifts: async () => [], emotes: async () => ({ groups: [] }) }, () => {}, {
        now: () => clock, setInterval: () => 1, clearInterval() {}, setTimeout: () => 1, clearTimeout() {}, spillDir: dir
    });
    t.after(() => { a.close(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); });
    for (const row of a.watched()) mgr.enable(row);
    const w1 = mgr.workers.get(room);
    const w2 = mgr.workers.get(otherRoom);
    w1.authenticated = true;
    w1._enqueue({ table: 'chats', row: makeChat('f2-chat-1', room, sid, baseNow) });
    w2._enqueue({ table: 'chats', row: makeChat('f2-chat-2', otherRoom, 'unassigned', baseNow) });

    // Simulate SQLITE_FULL on every DB push during shutdown
    const origPush = a.push.bind(a);
    a.push = () => { throw Error('SQLITE_FULL simulated'); };
    const report = mgr.stop();
    assert.equal(report.unsavedCount, 2);
    assert.equal(report.spilledCount, 2);
    assert.equal(report.droppedCount, 0);
    assert.equal(w1.queue.length, 0);
    assert.equal(w2.queue.length, 0);
    const spill1 = join(dir, 'spill-' + room + '.jsonl');
    const spill2 = join(dir, 'spill-' + otherRoom + '.jsonl');
    assert.ok(fs.existsSync(spill1) && fs.readFileSync(spill1, 'utf8').includes('f2-chat-1'));
    assert.ok(fs.existsSync(spill2) && fs.readFileSync(spill2, 'utf8').includes('f2-chat-2'));

    // Restart worker after disk recovers -> replays JSONL atomically without .tmp residue or duplicates
    a.push = origPush;
    const mgr2 = new RoomManager(a, { gifts: async () => [], emotes: async () => ({ groups: [] }) }, () => {}, {
        now: () => clock, setInterval: () => 1, clearInterval() {}, setTimeout: () => 1, clearTimeout() {}, spillDir: dir
    });
    t.after(() => mgr2.stop());
    mgr2.enable(a.watched()[0]);
    const rw = mgr2.workers.get(room);
    assert.equal(rw.spilledCount, 1);
    assert.equal(rw.flush().ok, true);
    assert.equal(rw.spilledCount, 0);
    assert.equal(fs.existsSync(spill1), false);
    assert.equal(fs.existsSync(spill1 + '.tmp'), false);
    assert.equal(a.one('SELECT COUNT(*) n FROM chats WHERE key=?', room + ':dmid:f2-chat-1').n, 1);
});

test('167-Y05-Y06 standalone userscript blocks unverified CLOSED scene assignment, completes verified >10min reopen, and never churns inferredAt', async t => {
    let clock = baseNow;
    let start = Math.floor((clock - 1200000) / 1000);
    let live = 1;
    const source = fs.readFileSync(join(__dirname, '../bilibili-live-toolbox.user.js'), 'utf8');
    const part = source.slice(source.indexOf('    const LocalSyncModule = (() => {'), source.indexOf('    const ChatStatsModule = (() => {'));
    const ctx = {
        indexedDB: new IDBFactory(), IDBKeyRange, crypto: globalThis.crypto, AbortController: globalThis.AbortController, CONFIG_SCHEMA,
        Date: class extends Date { static now() { return clock; } },
        gmGet: (_k, d) => d, gmSet() {}, gmWatch() {},
        Config: { get: k => CONFIG_SCHEMA[k]?.default, set() {} }, sanitizeConfigValue: (_k, v) => v,
        IS_LIVE_HOST: true, isLiveRoomHostFrame: () => true,
        window: { addEventListener() {} }, document: { addEventListener() {}, querySelector: () => null, title: '' }, navigator: {},
        queueMicrotask, setTimeout: () => 1, clearTimeout() {}, notifyUI() {}, console, LOG_PREFIX: 'test',
        fetch: async (url) => ({
            json: async () => url.includes('room_init')
                ? { code: 0, data: { live_status: live, live_time: start } }
                : { code: 0, data: { title: 'T', anchor_info: { base_info: { uname: 'U' } } } }
        }),
        GM_xmlhttpRequest() {}
    };
    vm.createContext(ctx);
    vm.runInContext(part + '\nthis.arc=LiveArchive;', ctx);
    const arc = ctx.arc;
    const db = await arc.open();
    t.after(() => db.close());

    async function step(sec, st) {
        clock += sec * 1000;
        live = st;
        await arc.check(room, true);
        return (await arc.listScenes(room)).at(-1);
    }

    // 1. Live -> ENDED -> 10.5 min later live poll #1: MUST NOT assign new events to old ENDED scene (Y05)
    arc.activate(room);
    await step(0, 1);
    await step(10, 0);
    const stored = await step(630, 1);
    assert.equal(stored.sceneState, 'ENDED');
    assert.equal(arc.state(room).scene, null);
    assert.equal(arc.sceneFor(room, clock), arc.untimed);

    // 2. With real WS auth (op=8) + fresh business frames (op=3/5) and >=60s continuous polling (past 10 minutes after original end!), standalone recovery completes to LIVE!
    arc.markListening(room, 'ws', true);
    arc.markWsAuth(room, true, clock);
    await step(20, 1);
    arc.markWsFrame(room, clock);
    await step(20, 1);
    arc.markWsFrame(room, clock);
    const reopened = await step(20, 1); // 630+60 = 690s (>10 min after end!) with continuous <=20s polls & fresh WS frames
    assert.equal(reopened.sceneState, 'LIVE');
    assert.equal(reopened.endedAt, 0);
    assert.equal(arc.sceneFor(room, clock), reopened.id);

    // 3. Reopened tab polling offline repeatedly MUST write inferredAt ONCE, never refreshing every 20s (Y06)
    start = Math.floor((clock - 2000) / 1000);
    await step(1, 1);
    arc.activate('9999999');
    arc.activate(room);
    const first = await step(10, 0);
    const second = await step(20, 0);
    const third = await step(20, 0);
    assert.equal(first.sceneState, 'INFERRED_ENDED');
    assert.ok(first.inferredAt > 0);
    assert.equal(second.inferredAt, first.inferredAt);
    assert.equal(third.inferredAt, first.inferredAt);
});

test('167 version consistency across package, lockfile, Cargo, Tauri, NSIS installer, and generated userscript', () => {
    const root = join(__dirname, '..');
    const pkg = JSON.parse(fs.readFileSync(join(root, 'package.json'), 'utf8'));
    const lock = JSON.parse(fs.readFileSync(join(root, 'package-lock.json'), 'utf8'));
    const tauri = JSON.parse(fs.readFileSync(join(root, 'src-tauri/tauri.conf.json'), 'utf8'));
    const cargo = fs.readFileSync(join(root, 'src-tauri/Cargo.toml'), 'utf8');
    const cargoLock = fs.readFileSync(join(root, 'src-tauri/Cargo.lock'), 'utf8');
    const nsi = fs.readFileSync(join(root, 'scripts/installer.nsi'), 'utf8');
    const userjs = fs.readFileSync(join(root, 'bilibili-live-toolbox.user.js'), 'utf8');
    assert.equal(pkg.version, '1.9.5');
    assert.equal(lock.version, '1.9.5');
    assert.equal(lock.packages[''].version, '1.9.5');
    assert.equal(tauri.version, '1.9.5');
    assert.match(cargo, /^version = "1\.9\.5"/m);
    assert.match(cargoLock, /name = "bilibili-live-toolbox"\r?\nversion = "1\.9\.5"/);
    assert.match(nsi, /Name "Bilibili Live Toolbox 1\.9\.5"/);
    assert.match(nsi, /VIProductVersion "1\.9\.5\.0"/);
    assert.match(nsi, /"FileVersion" "1\.9\.5"/);
    assert.match(nsi, /"DisplayVersion" "1\.9\.5"/);
    assert.match(userjs, /@version\s+1\.9\.5/);
});

// ---------------------------------------------------------------------------
// R7, F3, F4, Y07, Y07b, Y08, Y09, Y10: round-3 recovery & spill-rewrite suite
// ---------------------------------------------------------------------------
test('167-R7 desktop authenticated recovery with heartbeat replies continues live capture and extends coverage', t => {
    let clock = baseNow;
    const t0 = baseNow - 4 * 3600 * 1000;
    const sid = room + ':' + t0;
    const meta = { room, uid: '1', live: true, startedAt: t0, title: 'R7', anchorName: 'A' };
    const ended = makeV2Scene(room, t0, { lastLiveAt: t0 + 600000, endedAt: t0 + 600000, endEvidenceAt: t0 + 600000, endEvidenceId: 'endOne', coverage: [[t0, t0 + 600000]] });
    const a = new Archive(':memory:', { now: () => clock });
    a.watch({ ...meta, entered: room }, true);
    a.push({ scenes: [ended] });
    const mgr = new RoomManager(a, { gifts: async () => [], emotes: async () => ({ groups: [] }) }, () => {}, {
        now: () => clock, setInterval: () => 1, clearInterval() {}, setTimeout: () => 1, clearTimeout() {}
    });
    t.after(() => { mgr.stop(); a.close(); });
    mgr.enable(a.watched()[0]);
    const w = mgr.workers.get(room);
    w.connect = async () => {}; w.refreshCatalog = async () => {};
    const start = clock, sock = { readyState: 1, send() {}, ping() {}, terminate() {} };
    w.socket = sock;
    w.applyMeta(meta);
    for (let i = 1; i <= 16; i++) {
        clock = start + i * 5000;
        if (i === 1) w.frame(sock, 8, Buffer.from('{"code":0}'));
        w.heartbeatTick(sock, clock);
        if (i % 2 === 0) w.frame(sock, 3, Buffer.alloc(4));
        if (i % 4 === 0) w.applyMeta(meta);
    }
    const saved = a.scenes(room)[0];
    assert.equal(saved.sceneState, 'LIVE');
    assert.equal(saved.lastLiveAt, clock);
    assert.ok(saved.coverage.some(([from, to]) => from === start + 5000 && to >= clock));
});

test('167-F3-F4 spill tmp rewrite failure propagates to flush backoff, and 321-row chunked replay survives restarts idempotently', t => {
    const dir = fs.mkdtempSync(join(os.tmpdir(), 'toolbox167-f34-'));
    let clock = baseNow;
    const t0 = baseNow - 4 * 3600 * 1000;
    const sid = room + ':' + t0;
    const a = new Archive(':memory:', { now: () => clock });
    a.watch({ room, entered: room, uid: '1', anchorName: 'A', title: 'F34' }, true);
    a.push({ scenes: [makeV2Scene(room, t0, { lastLiveAt: t0 + 600000, coverage: [[t0, t0 + 600000]] })] });
    t.after(() => { a.close(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); });

    const makeMgr = () => {
        const m = new RoomManager(a, { gifts: async () => [], emotes: async () => ({ groups: [] }) }, () => {}, {
            now: () => clock, setInterval: () => 1, clearInterval() {}, setTimeout: () => 1, clearTimeout() {}, spillDir: dir
        });
        m.enable(a.watched()[0]);
        const w = m.workers.get(room);
        w.connect = async () => {}; w.refreshCatalog = async () => {};
        return [m, w];
    };
    const total = () => a.one('SELECT COUNT(*) n FROM chats').n;

    const [m0, w0] = makeMgr();
    for (let i = 0; i < 321; i++) w0._enqueue({ table: 'chats', row: makeChat('replay' + i, room, sid, baseNow + i) });
    const origPush = a.push.bind(a);
    a.push = () => { throw Error('SQLITE_FULL simulated'); };
    const report = w0.stop();
    a.push = origPush;
    m0.stop();
    assert.equal(report.spilledCount, 321);

    // F3: blocking .tmp creation must fail flush(), increment writeFailures, and trigger backoff!
    const [m1, w1] = makeMgr();
    const tmp = w1.spillPath + '.tmp';
    try {
        fs.mkdirSync(tmp);
        const res = w1.flush();
        assert.equal(res.ok, false);
        assert.equal(w1.writeFailures, 1);
        assert.equal(w1.spilledCount, 321);
        assert.equal(total(), 150);
        const retry = w1.flush();
        assert.equal(retry.backedOff, true);
    } finally {
        if (fs.existsSync(tmp)) fs.rmdirSync(tmp);
        m1.stop();
    }

    // F4: after fault clears, chunked replay + mid-restart + repeat finishes with 321 unique chats & deletes spill file
    const [m2, w2] = makeMgr();
    assert.equal(w2.flush({ force: true }).ok, true);
    assert.equal(total(), 150);
    assert.equal(w2.spilledCount, 171);
    m2.stop();

    const [m3, w3] = makeMgr();
    try {
        assert.equal(w3.flush({ force: true }).ok, true);
        assert.equal(total(), 300);
        assert.equal(w3.flush({ force: true }).ok, true);
        assert.equal(total(), 321);
        assert.equal(w3.spilledCount, 0);
        assert.equal(fs.existsSync(w3.spillPath), false);
    } finally { m3.stop(); }
});

test('167-Y07-Y10 userscript requires real WS auth+business frame (not open), PREPARING resets verifying, and recovery bounds coverage & adoption', async t => {
    const source = fs.readFileSync(join(__dirname, '../bilibili-live-toolbox.user.js'), 'utf8');
    const startAt = source.indexOf('    const LocalSyncModule = (() => {');
    const endAt = source.indexOf('    const ChatStatsModule = (() => {');
    const part = source.slice(startAt, endAt);

    async function runMode(mode) {
        let clock = baseNow;
        const start = Math.floor((clock - 1200000) / 1000);
        let live = 1;
        const ctx = {
            indexedDB: new IDBFactory(), IDBKeyRange, crypto: globalThis.crypto, AbortController: globalThis.AbortController, CONFIG_SCHEMA,
            Date: class extends Date { static now() { return clock; } },
            gmGet: (_k, d) => d, gmSet() {}, gmWatch() {},
            Config: { get: k => CONFIG_SCHEMA[k]?.default, set() {} }, sanitizeConfigValue: (_k, v) => v,
            IS_LIVE_HOST: true, isLiveRoomHostFrame: () => true,
            window: { addEventListener() {} }, document: { addEventListener() {}, querySelector: () => null, title: '' }, navigator: {},
            queueMicrotask, setTimeout: () => 1, clearTimeout() {}, notifyUI() {}, console, LOG_PREFIX: 'test',
            fetch: async (url) => ({
                json: async () => url.includes('room_init')
                    ? { code: 0, data: { live_status: live, live_time: start } }
                    : { code: 0, data: { title: 'T', anchor_info: { base_info: { uname: 'U' } } } }
            }),
            GM_xmlhttpRequest() {}
        };
        vm.createContext(ctx);
        vm.runInContext(part + '\nthis.arc=LiveArchive;', ctx);
        const arc = ctx.arc;
        const db = await arc.open();
        async function step(sec, st) {
            clock += sec * 1000;
            live = st;
            await arc.check(room, true);
            return (await arc.listScenes(room)).at(-1);
        }
        try {
            arc.activate(room);
            await step(0, 1);
            if (mode === 'coverage') {
                arc.markListening(room, 'ws', true);
                arc.markWsAuth(room, true, clock);
                arc.markWsFrame(room, clock);
            }
            const closed = await step(10, 0);
            const end = clock;
            if (mode === 'coverage') {
                clock += 90000;
                arc.archiveChat(room, { archiveKey: 'waiting', time: clock, text: 'waiting' }, arc.untimed);
                await arc.flushChats();
                await step(210, 1);
            } else {
                await step(300, 1);
            }
            const candidate = clock;
            arc.markListening(room, 'ws', true);
            if (mode === 'coverage' || mode === 'interrupt') {
                arc.markWsAuth(room, true, clock);
            }
            await step(20, 1);
            if (mode === 'coverage' || mode === 'interrupt') {
                arc.markWsFrame(room, clock);
            }
            if (mode === 'coverage') {
                arc.archiveChat(room, { archiveKey: 'during', time: clock, text: 'during' }, arc.untimed);
                await arc.flushChats();
            }
            await step(20, 1);
            if (mode === 'coverage' || mode === 'interrupt') {
                arc.markWsFrame(room, clock);
            }
            if (mode === 'interrupt') {
                clock += 19000;
                arc.signal(room, 'PREPARING');
                assert.equal(arc.state(room).verifying, null, 'Y08: PREPARING must clear verifying state');
                const saved = await step(1, 1);
                assert.notEqual(saved.sceneState, 'LIVE', 'Y08: 1s after PREPARING cannot reopen');
                assert.notEqual(arc.sceneFor(room, clock), saved.id, 'Y08: must not assign to closed scene');
            } else if (mode === 'open') {
                const saved = await step(20, 1);
                assert.notEqual(saved.sceneState, 'LIVE', 'Y07: WS open alone without auth/business frames cannot reopen');
                const desktop = new Archive(':memory:', { now: () => clock });
                try {
                    desktop.push({ scenes: [closed] });
                    assert.equal(desktop.scenes(room)[0].sceneState, 'ENDED');
                    desktop.push({ scenes: [saved] });
                    assert.equal(desktop.scenes(room)[0].sceneState, 'ENDED', 'Y07b: desktop stays ENDED');
                } finally { desktop.close(); }
            } else {
                const saved = await step(20, 1);
                assert.equal(saved.sceneState, 'LIVE', 'Y09: verified recovery with real WS auth+frames reopens to LIVE');
                const coveredOffline = (saved.coverage || []).reduce((s, [a, b]) => s + Math.max(0, Math.min(b, candidate) - Math.max(a, end)), 0);
                assert.equal(coveredOffline, 0, 'Y09: 300s offline break must NOT be counted as coverage');
                assert.ok(saved.coverage.some(([a, b]) => a >= candidate && b > a), 'Y09: real post-recovery coverage interval must be persisted');
                const rows = await req(db.transaction('chats').objectStore('chats').getAll());
                const assigned = Object.fromEntries(rows.map(r => [r.key, r.sceneId === saved.id ? 'scene' : r.sceneId]));
                assert.equal(assigned.waiting, arc.untimed, 'Y10: offline waiting chat remains unassigned');
                assert.equal(assigned.during, 'scene', 'Y10: in-window verifying chat is adopted');
            }
        } finally { db.close(); }
    }

    await runMode('open');
    await runMode('interrupt');
    await runMode('coverage');

    // Also verify generated parsePackets wires real binary op=8 (auth) and op=3/op=5 (business frames) per socket to LiveArchive!
    assert.match(source, /if \(operation === 8\) \{[\s\S]*?LiveArchive\.markWsAuth\(room, ok, Date\.now\(\), socket\)/);
    assert.match(source, /if \(operation === 3\) \{[\s\S]*?LiveArchive\.markWsFrame\(room, Date\.now\(\), socket\)/);
    assert.match(source, /LiveArchive\.markWsFrame\(room, Date\.now\(\), socket\);\s*parseBody\(/);
});

// ---------------------------------------------------------------------------
// Round-4: F5-F7, W1-W10, D1-D3, and multi-interruption offlineIntervals
// ---------------------------------------------------------------------------
test('167-F5-F7 spill read failures propagate backoff and startup unreadable spill auto-replays once readable', t => {
    const dir = fs.mkdtempSync(join(os.tmpdir(), 'toolbox167-f57-'));
    let clock = baseNow;
    const t0 = baseNow - 4 * 3600 * 1000;
    const sid = room + ':' + t0;
    const a = new Archive(':memory:', { now: () => clock });
    a.watch({ room, entered: room, uid: '1', anchorName: 'A', title: 'F57' }, true);
    a.push({ scenes: [makeV2Scene(room, t0, { lastLiveAt: t0 + 600000, coverage: [[t0, t0 + 600000]] })] });
    t.after(() => { a.close(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); });

    const makeMgr = () => {
        const m = new RoomManager(a, { gifts: async () => [], emotes: async () => ({ groups: [] }) }, () => {}, {
            now: () => clock, setInterval: () => 1, clearInterval() {}, setTimeout: () => 1, clearTimeout() {}, spillDir: dir
        });
        m.enable(a.watched()[0]);
        const w = m.workers.get(room);
        w.connect = async () => {}; w.refreshCatalog = async () => {};
        return [m, w];
    };

    const [m0, w0] = makeMgr();
    w0._enqueue({ table: 'chats', row: makeChat('spillread1', room, sid, baseNow + 1) });
    const origPush = a.push.bind(a);
    a.push = () => { throw Error('SQLITE_FULL simulated'); };
    w0.stop();
    a.push = origPush;
    m0.stop();

    const spillFile = join(dir, 'spill-' + room + '.jsonl');
    const spillBackup = spillFile + '.bak';
    const blockSpill = () => { fs.renameSync(spillFile, spillBackup); fs.mkdirSync(spillFile); };
    const unblockSpill = () => {
        if (fs.existsSync(spillFile) && fs.statSync(spillFile).isDirectory()) fs.rmdirSync(spillFile);
        if (fs.existsSync(spillBackup)) fs.renameSync(spillBackup, spillFile);
    };

    // F5: runtime spill read failure (EISDIR) must fail flush(), trigger backoff, increment writeFailures, and NOT advance lastWriteOkAt
    const [m1, w1] = makeMgr();
    try {
        w1.lastWriteOkAt = clock - 10000;
        const beforeOk = w1.lastWriteOkAt;
        blockSpill();
        const res = w1.flush();
        assert.equal(res.ok, false);
        assert.equal(w1.writeFailures, 1);
        assert.equal(w1.lastWriteOkAt, beforeOk);
        assert.equal(w1.flush().backedOff, true);
    } finally {
        unblockSpill();
        m1.stop();
    }

    // F7 + F6: startup read failure must keep spill pending (spilledCount > 0) and auto-replay once readable
    blockSpill();
    const [m2, w2] = makeMgr();
    try {
        assert.ok(w2.spilledCount > 0, 'F7: unreadable spill at startup must keep backlog pending');
        unblockSpill();
        const res = w2.flush({ force: true });
        assert.equal(res.ok, true);
        assert.equal(a.one('SELECT COUNT(*) n FROM chats').n, 1);
        assert.equal(w2.spilledCount, 0);
        assert.equal(fs.existsSync(spillFile), false);
    } finally {
        unblockSpill();
        m2.stop();
    }
});

test('167-W1-W10-D1-D3 binary WS auth/per-socket/sleep-reset and dual-end offlineIntervals persistence', async t => {
    const source = fs.readFileSync(join(__dirname, '../bilibili-live-toolbox.user.js'), 'utf8');
    const arcCode = source.slice(source.indexOf('    const LocalSyncModule = (() => {'), source.indexOf('    const ChatStatsModule = (() => {'));
    const decCode = source.slice(source.indexOf('        async function decompress(bytes, version)'), source.indexOf('        function parseDomGiftRow('));
    const wsCode = source.slice(source.indexOf('        function install() {\n            if (!IS_LIVE_HOST || typeof pageWin.WebSocket'), source.indexOf('        function normalizeLegacyRecord('));

    const pack = (op, body) => {
        const b = Buffer.isBuffer(body) ? body : Buffer.from(body);
        const h = Buffer.alloc(16);
        h.writeUInt32BE(16 + b.length, 0);
        h.writeUInt16BE(16, 4);
        h.writeUInt16BE(0, 6);
        h.writeUInt32BE(op, 8);
        h.writeUInt32BE(1, 12);
        return Buffer.concat([h, b]);
    };

    function createHarness() {
        let clock = baseNow;
        const start = Math.floor((clock - 1200000) / 1000);
        let live = 1;
        const sockets = [];
        class FakeWS {
            constructor(url) {
                this.url = url;
                this.listeners = new Map();
                sockets.push(this);
            }
            addEventListener(type, fn) {
                if (!this.listeners.has(type)) this.listeners.set(type, new Set());
                this.listeners.get(type).add(fn);
            }
            emit(type, ev = {}) {
                for (const fn of this.listeners.get(type) || []) fn.call(this, ev);
            }
        }
        const pageWin = { WebSocket: FakeWS };
        const ctx = {
            indexedDB: new IDBFactory(), IDBKeyRange, crypto: globalThis.crypto, AbortController: globalThis.AbortController,
            TextDecoder, DataView, Uint8Array, ArrayBuffer, DecompressionStream, Response, URL, CONFIG_SCHEMA,
            Date: class extends Date { static now() { return clock; } },
            gmGet: (k, d) => k === 'toolbox.desktopPairing' ? { port: 18765, token: 't' } : d, gmSet() {}, gmWatch() {},
            Config: { get: k => CONFIG_SCHEMA[k]?.default, set() {}, on() {} }, sanitizeConfigValue: (_k, v) => v,
            IS_LIVE_HOST: true, isLiveRoomHostFrame: () => true, getRoomId: () => room, getLiveRoomId: () => room, pageWin,
            onRouteChange() {}, hookRouteChanges() {},
            window: { addEventListener() {} }, document: { addEventListener() {}, querySelector: () => null, title: '' }, navigator: {},
            queueMicrotask, setTimeout: () => 1, clearTimeout() {}, notifyUI() {}, console, LOG_PREFIX: 'test',
            fetch: async (url) => ({
                json: async () => url.includes('room_init')
                    ? { code: 0, data: { live_status: live, live_time: start } }
                    : { code: 0, data: { title: 'T', anchor_info: { base_info: { uname: 'U' } } } }
            }),
            GM_xmlhttpRequest() {}
        };
        vm.createContext(ctx);
        vm.runInContext(
            arcCode +
            '\nconst wsBridge = (() => {\n  const decoder = new TextDecoder();\n  const connected = new Map();\n  let receiveError = "";\n  function ingest() {}\n  function writeRecords() {}\n  function ensureGiftCatalog() {}\n  function refresh() {}\n  let wsHooked = false;\n' +
            decCode + '\n' + wsCode +
            '\n  return { install };\n})();\nthis.arc = LiveArchive; this.sync = LocalSyncModule; this.wsBridge = wsBridge; this.toAB = arr => Uint8Array.from(arr).buffer;',
            ctx
        );
        ctx.wsBridge.install();
        const openSocket = () => {
            const ws = new ctx.pageWin.WebSocket('wss://broadcastlv.chat.bilibili.com/sub');
            ws.emit('open');
            return ws;
        };
        const send = async (ws, op, body) => {
            const buf = pack(op, body);
            ws.emit('message', { data: ctx.toAB(buf) });
            await new Promise(r => setImmediate(r));
        };
        const step = async (sec, st) => {
            clock += sec * 1000;
            live = st;
            await ctx.arc.check(room, true);
            return (await ctx.arc.listScenes(room)).at(-1);
        };
        return {
            arc: ctx.arc, sync: ctx.sync, openSocket, send, step,
            get clock() { return clock; }, set clock(v) { clock = v; },
            set live(v) { live = v; }
        };
    }

    // 1. W1 + W9 + W10 + D1 + D2 + D3: real binary handshake + heartbeat, subsequent polls keep waiting chat unassigned, and all 3 desktop sync orders agree!
    {
        const h = createHarness();
        const db = await h.arc.open();
        t.after(() => db.close());
        h.arc.activate(room);
        const ws = h.openSocket();
        await h.send(ws, 8, '{"code":0}');
        await h.send(ws, 3, Buffer.alloc(4));
        await h.step(0, 1);
        const closed = await h.step(10, 0);
        const endAt = h.clock;

        const waitKey = room + ':dmid:waiting';
        const durKey = room + ':dmid:during';
        h.clock += 90000;
        h.arc.archiveChat(room, { archiveKey: waitKey, time: h.clock, text: 'waiting' }, h.arc.untimed);
        await h.arc.flushChats();

        await h.step(210, 1);
        const candAt = h.clock;
        await h.step(20, 1);
        await h.send(ws, 3, Buffer.alloc(4));
        h.arc.archiveChat(room, { archiveKey: durKey, time: h.clock, text: 'during' }, h.arc.untimed);
        await h.arc.flushChats();
        await h.step(20, 1);
        await h.send(ws, 3, Buffer.alloc(4));
        const recovered = await h.step(20, 1);
        assert.equal(recovered.sceneState, 'LIVE', 'W1: binary auth+heartbeat completes recovery');
        assert.deepEqual(recovered.offlineIntervals, [[endAt, candAt]], 'offlineIntervals records exact offline break');

        // W9 + W10: 2 more normal polls must keep waiting chat unassigned and preserve offline coverage gap
        const poll1 = await h.step(20, 1);
        const poll2 = await h.step(20, 1);
        const rows = await req(db.transaction('chats').objectStore('chats').getAll());
        const map = Object.fromEntries(rows.map(r => [r.key, r.sceneId === recovered.id ? 'scene' : r.sceneId]));
        assert.equal(map[waitKey], h.arc.untimed, 'W9: waiting chat remains unassigned after subsequent polls');
        assert.equal(map[durKey], 'scene', 'W9: during chat stays in scene');
        const gapCov = (poll2.coverage || []).reduce((s, [a, b]) => s + Math.max(0, Math.min(b, candAt) - Math.max(a, endAt)), 0);
        assert.equal(gapCov, 0, 'W10: subsequent polls never fill offline break');

        // Read actual outbox keys and resolve real payloads from IndexedDB stores, then test D1, D2, D3 on desktop Archive
        const outbox = await req(db.transaction(h.sync.outbox).objectStore(h.sync.outbox).getAll());
        const chatMap = new Map(rows.map(r => [r.key, r]));
        const sceneList = await h.arc.listScenes(room);
        const sceneMap = new Map(sceneList.map(s => [s.id, s]));
        const chats = outbox.filter(x => x.table === 'chats').map(x => chatMap.get(x.key)).filter(Boolean);
        const scenes = outbox.filter(x => x.table === 'scenes').map(x => sceneMap.get(x.key)).filter(Boolean);
        assert.equal(chats.length, 2, 'outbox contains both waiting and during chats');
        assert.equal(scenes.length, 1, 'outbox contains recovered scene');
        const checkDesktop = (label, setup) => {
            const desk = new Archive(':memory:', { now: () => h.clock });
            try {
                setup(desk);
                const byKey = Object.fromEntries(desk.db.prepare('SELECT key, sceneId FROM chats').all().map(r => [r.key, r.sceneId === recovered.id ? 'scene' : r.sceneId]));
                assert.equal(byKey[waitKey], 'unassigned', `${label}: waiting stays unassigned`);
                assert.equal(byKey[durKey], 'scene', `${label}: during stays in scene`);
            } finally { desk.close(); }
        };
        checkDesktop('D1 desktop already has ended scene', d => { d.push({ scenes: [closed] }); d.push({ scenes, chats }); });
        checkDesktop('D2 empty desktop first sync', d => { d.push({ scenes, chats }); });
        checkDesktop('D3 chats arrive before scene', d => { d.push({ chats }); d.push({ scenes }); });
    }

    // 2. W5, W6, W7, W8: malformed auth JSON, missing code, closing authenticated socket leaving unauth socket, and 1h sleep jump
    for (const badMode of ['malformed', 'missing_code', 'multi_socket', 'sleep_jump']) {
        const h = createHarness();
        const db = await h.arc.open();
        t.after(() => db.close());
        h.arc.activate(room);
        await h.step(0, 1);
        await h.step(10, 0);
        await h.step(300, 1);

        if (badMode === 'malformed') {
            const ws = h.openSocket();
            await h.send(ws, 8, '{not-json');
            await h.send(ws, 3, Buffer.alloc(4));
            assert.equal(h.arc.state(room).wsAuthenticated, false, 'W5: malformed JSON must not authenticate');
            await h.step(20, 1); await h.step(20, 1);
            assert.equal((await h.step(20, 1)).sceneState, 'ENDED', 'W5: stays ENDED');
        } else if (badMode === 'missing_code') {
            const ws = h.openSocket();
            await h.send(ws, 8, '{}');
            await h.send(ws, 3, Buffer.alloc(4));
            assert.equal(h.arc.state(room).wsAuthenticated, false, 'W6: {} without code===0 must not authenticate');
            await h.step(20, 1); await h.step(20, 1);
            assert.equal((await h.step(20, 1)).sceneState, 'ENDED', 'W6: stays ENDED');
        } else if (badMode === 'multi_socket') {
            const wsA = h.openSocket();
            const wsB = h.openSocket();
            await h.send(wsA, 8, '{"code":0}');
            await h.send(wsA, 3, Buffer.alloc(4));
            await h.step(20, 1);
            wsA.emit('close');
            assert.equal(h.arc.state(room).wsAuthenticated, false, 'W7: closing auth socket A clears auth even while unauth B stays open');
            await h.step(20, 1);
            assert.equal((await h.step(20, 1)).sceneState, 'ENDED', 'W7: cannot reopen on unauth socket B');
            wsB.emit('close');
        } else {
            const ws = h.openSocket();
            await h.send(ws, 8, '{"code":0}');
            await h.step(20, 1);
            await h.send(ws, 3, Buffer.alloc(4));
            const jumped = await h.step(3600, 1);
            assert.equal(jumped.sceneState, 'ENDED', 'W8: 1h sleep jump resets verification and stays ENDED');
        }
    }

    // 3. Multiple offline breaks in a single stream: both offline intervals persist and exclude waiting chats independently!
    {
        const desk = new Archive(':memory:', { now: () => baseNow + 900000 });
        t.after(() => desk.close());
        const t0 = baseNow;
        const sid = room + ':' + t0;
        const sc = makeV2Scene(room, t0, {
            lastLiveAt: t0 + 800000,
            coverage: [[t0, t0 + 100000], [t0 + 200000, t0 + 400000], [t0 + 500000, t0 + 800000]],
            offlineIntervals: [[t0 + 100000, t0 + 200000], [t0 + 400000, t0 + 500000]]
        });
        desk.push({
            chats: [
                makeChat('gap1', room, 'unassigned', t0 + 150000),
                makeChat('live2', room, 'unassigned', t0 + 300000),
                makeChat('gap2', room, 'unassigned', t0 + 450000),
                makeChat('live3', room, 'unassigned', t0 + 600000)
            ]
        });
        desk.push({ scenes: [sc] });
        const byKey = Object.fromEntries(desk.db.prepare('SELECT key, sceneId FROM chats').all().map(r => [r.key, r.sceneId]));
        assert.equal(byKey[room + ':dmid:gap1'], 'unassigned', 'first offline break stays unassigned');
        assert.equal(byKey[room + ':dmid:live2'], sid, 'segment 2 adopted');
        assert.equal(byKey[room + ':dmid:gap2'], 'unassigned', 'second offline break stays unassigned');
        assert.equal(byKey[room + ':dmid:live3'], sid, 'segment 3 adopted');
        assert.deepEqual(desk.scenes(room)[0].offlineIntervals, [[t0 + 100000, t0 + 200000], [t0 + 400000, t0 + 500000]]);
    }
});

