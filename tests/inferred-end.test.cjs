'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Archive } = require('../server/db.cjs');
const { RoomManager } = require('../server/collector.cjs');
const { Queries } = require('../server/query.cjs');
const { compare } = require('../server/reports.cjs');
const { createApp } = require('../server/main.cjs');
const SE = require('../server/scene-evidence.cjs');

function mkDir() {
    return fs.mkdtempSync(path.join(os.tmpdir(), 'blt-inf-end-'));
}

test('shutdown marks desktop-shutdown inferred end and reboot while still live reconciles without fake offlineIntervals', t => {
    const base = Date.UTC(2026, 11, 20, 18, 0, 0);
    let now = base;
    const room = '19901';
    const uid = '88001';
    const startedAt = base;
    const sceneId = room + ':' + startedAt;
    const db = new Archive(':memory:', { now: () => now });
    t.after(() => db.close());
    const q = new Queries(db);

    db.watch({ room, entered: room, uid, anchorName: '测试主播', title: '初次见面！' }, true);

    const mgr1 = new RoomManager(db, { gifts: async () => [], emotes: async () => ({ groups: [] }) }, () => {}, {
        now: () => now, setInterval: () => 1, clearInterval() {}, setTimeout: () => 1, clearTimeout() {}
    });
    t.after(() => mgr1.stop());
    mgr1.enable(db.watched()[0]);
    const w1 = mgr1.workers.get(room);
    w1.connect = async () => {};
    w1.refreshCatalog = async () => {};

    const sock1 = { readyState: 1, send() {}, ping() {}, terminate() {} };
    w1.socket = sock1;
    now = startedAt + 3000;
    w1.applyMeta({ room, uid, live: true, startedAt, title: '初次见面！', anchorName: '测试主播' });
    w1.frame(sock1, 8, Buffer.from('{"code":0}'));
    w1.frame(sock1, 3, Buffer.alloc(4));

    // Collect continuously for 90 minutes, then simulate PC auto-shutdown at +90m.
    for (let m = 1; m <= 90; m++) {
        now = startedAt + m * 60000;
        w1.lastTick = now;
        w1.frame(sock1, 3, Buffer.alloc(4));
    }
    w1.applyMeta({ room, uid, live: true, startedAt, title: '初次见面！', anchorName: '测试主播' });
    mgr1.stop({ markShutdown: true });

    const afterShutdown = db.scenes(room)[0];
    assert.equal(afterShutdown.id, sceneId);
    assert.equal(afterShutdown.sceneState, 'INFERRED_ENDED');
    assert.equal(afterShutdown.endedAt, 0);
    assert.equal(afterShutdown.inferredSource, 'desktop-shutdown');
    assert.ok(afterShutdown.inferredId.startsWith('desktop-shutdown:'));
    assert.equal(afterShutdown.estimatedEndedAt, startedAt + 90 * 60000);

    const covPending = q.coverage(afterShutdown, now);
    assert.equal(covPending.endUncertain, true);
    assert.equal(covPending.pendingVerify, true);
    assert.equal(covPending.ratio, null);
    assert.ok(covPending.observedRatio > 0.999);
    assert.deepEqual(covPending.uncertainTail, [startedAt + 90 * 60000, 0]);
    assert.equal(covPending.minRatio, null);

    // PC reboots 30 minutes later (+120m) and streamer is STILL LIVE in the same stream.
    now = startedAt + 120 * 60000;
    const mgr2 = new RoomManager(db, { gifts: async () => [], emotes: async () => ({ groups: [] }) }, () => {}, {
        now: () => now, setInterval: () => 1, clearInterval() {}, setTimeout: () => 1, clearTimeout() {}
    });
    t.after(() => mgr2.stop());
    mgr2.enable(db.watched()[0]);
    const w2 = mgr2.workers.get(room);
    w2.connect = async () => {};
    w2.refreshCatalog = async () => {};

    const sock2 = { readyState: 1, send() {}, ping() {}, terminate() {} };
    w2.socket = sock2;
    const meta = { room, uid, live: true, startedAt, title: '初次见面！', anchorName: '测试主播' };
    w2.applyMeta(meta);
    assert.equal(w2.phase, '核实恢复中');
    for (let i = 1; i <= 16; i++) {
        now = startedAt + 120 * 60000 + i * 5000;
        if (i === 1) w2.frame(sock2, 8, Buffer.from('{"code":0}'));
        w2.heartbeatTick(sock2, now);
        w2.frame(sock2, 3, Buffer.alloc(4));
        if (i % 4 === 0) w2.applyMeta(meta);
    }
    const reopened = db.scenes(room)[0];
    assert.equal(reopened.sceneState, 'LIVE');
    assert.equal(reopened.endedAt, 0);
    assert.equal((reopened.offlineIntervals || []).length, 0, 'PC shutdown gap must NOT be recorded as streamer offlineIntervals');
    const reopenEv = db.sceneEvents(room, sceneId).find(e => e.type === 'REOPENED');
    assert.equal(reopenEv?.reason, 'shutdown_reconciled');

    // Stream truly ends at +180m -> real coverage deducts the ~30m shutdown gap.
    for (let m = 122; m <= 180; m++) {
        now = startedAt + m * 60000;
        w2.lastTick = now;
        w2.frame(sock2, 3, Buffer.alloc(4));
    }
    w2.applyMeta({ room, uid, live: false, startedAt: 0, title: '初次见面！', anchorName: '测试主播' }, { fromPreparing: true });
    const finalScene = db.scenes(room)[0];
    assert.equal(finalScene.sceneState, 'ENDED');
    assert.equal(finalScene.endedAt, startedAt + 180 * 60000);
    const covFinal = q.coverage(finalScene, now);
    assert.equal(covFinal.endUncertain, false);
    assert.ok(covFinal.ratio > 0.82 && covFinal.ratio < 0.84, 'real coverage should reflect ~30m missed shutdown: ' + covFinal.ratio);
    assert.equal(covFinal.gaps.length, 1);
});

test('shutdown then reboot after offline upgrades to desktop-init-poll, preserves earliest verify bound, and marks coverage uncertain', t => {
    const base = Date.UTC(2026, 11, 20, 18, 0, 0);
    let now = base;
    const room = '19901';
    const uid = '88001';
    const startedAt = base;
    const db = new Archive(':memory:', { now: () => now });
    t.after(() => db.close());
    const q = new Queries(db);

    db.watch({ room, entered: room, uid, anchorName: '测试主播甲', title: '初次见面！' }, true);
    const makeMgr = () => new RoomManager(db, { gifts: async () => [], emotes: async () => ({ groups: [] }) }, () => {}, {
        now: () => now, setInterval: () => 1, clearInterval() {}, setTimeout: () => 1, clearTimeout() {}
    });

    const mgr1 = makeMgr();
    t.after(() => mgr1.stop());
    mgr1.enable(db.watched()[0]);
    const w1 = mgr1.workers.get(room);
    w1.connect = async () => {};
    w1.refreshCatalog = async () => {};
    const sock = { readyState: 1, send() {}, ping() {}, terminate() {} };
    w1.socket = sock;
    now = startedAt + 3000;
    w1.applyMeta({ room, uid, live: true, startedAt, title: '初次见面！', anchorName: '测试主播甲' });
    w1.frame(sock, 8, Buffer.from('{"code":0}'));
    for (let m = 1; m <= 90; m++) {
        now = startedAt + m * 60000;
        w1.lastTick = now;
        w1.frame(sock, 3, Buffer.alloc(4));
    }
    w1.applyMeta({ room, uid, live: true, startedAt, title: '初次见面！', anchorName: '测试主播甲' });
    mgr1.stop({ markShutdown: true });

    // Reboot at +360m when stream is already offline.
    now = startedAt + 360 * 60000;
    const mgr2 = makeMgr();
    t.after(() => mgr2.stop());
    mgr2.enable(db.watched()[0]);
    const w2 = mgr2.workers.get(room);
    w2.connect = async () => {};
    w2.refreshCatalog = async () => {};
    w2.applyMeta({ room, uid, live: false, startedAt: 0, title: '初次见面！', anchorName: '测试主播甲' });
    mgr2.stop();

    const verified = db.scenes(room)[0];
    assert.equal(verified.sceneState, 'INFERRED_ENDED');
    assert.equal(verified.inferredSource, 'desktop-init-poll');
    assert.equal(verified.inferredAt, startedAt + 360 * 60000);
    assert.equal(verified.estimatedEndedAt, startedAt + 90 * 60000);

    // Another reboot at +480m must NOT stretch inferredAt past +360m.
    now = startedAt + 480 * 60000;
    const mgr3 = makeMgr();
    t.after(() => mgr3.stop());
    mgr3.enable(db.watched()[0]);
    const w3 = mgr3.workers.get(room);
    w3.connect = async () => {};
    w3.refreshCatalog = async () => {};
    w3.applyMeta({ room, uid, live: false, startedAt: 0, title: '初次见面！', anchorName: '测试主播甲' });
    mgr3.stop();
    assert.equal(db.scenes(room)[0].inferredAt, startedAt + 360 * 60000);

    const cov = q.coverage(db.scenes(room)[0], now);
    assert.equal(cov.endUncertain, true);
    assert.equal(cov.pendingVerify, false);
    assert.equal(cov.ratio, null);
    assert.ok(cov.observedRatio > 0.999);
    assert.deepEqual(cov.uncertainTail, [startedAt + 90 * 60000, startedAt + 360 * 60000]);
    assert.ok(cov.minRatio > 0.24 && cov.minRatio < 0.26);

    // Multi-scene compare must NOT report 99.9% as exact coverageRatio for INFERRED_ENDED.
    const s2Start = startedAt - 24 * 3600000;
    db.push({
        scenes: [{
            id: room + ':' + s2Start, room, startedAt: s2Start, lastLiveAt: s2Start + 3600000,
            endedAt: s2Start + 3600000, endEvidenceAt: s2Start + 3600000, endEvidenceSource: 'desktop-poll',
            protocolVersion: 2, title: '正常场', coverage: [[s2Start, s2Start + 3060000]]
        }]
    });
    const cmpParams = new URLSearchParams({ room });
    cmpParams.append('id', verified.id);
    cmpParams.append('id', room + ':' + s2Start);
    const cmp = compare(q, cmpParams);
    const infRow = cmp.rows.find(r => r.id === verified.id);
    const okRow = cmp.rows.find(r => r.id === room + ':' + s2Start);
    assert.equal(infRow.coverageRatio, null);
    assert.equal(infRow.coverageUncertain, true);
    assert.ok(infRow.observedCoverageRatio > 0.999);
    assert.ok(infRow.minCoverageRatio > 0.24 && infRow.minCoverageRatio < 0.26);
    assert.equal(okRow.coverageRatio, 0.85);
    assert.equal(okRow.coverageUncertain, false);
});

test('reconcilePendingScenes verifies paused/unwatched rooms on boot (offline, next-scene, and still-live)', async t => {
    const base = Date.UTC(2026, 11, 20, 18, 0, 0);
    let now = base + 360 * 60000;
    const db = new Archive(':memory:', { now: () => now });
    t.after(() => db.close());

    // Room A (paused): shutdown-inferred, now offline -> desktop-init-poll at bootNow
    const rA = '10001', rB = '10002', rC = '10003';
    db.watch({ room: rA, entered: rA, uid: '501', anchorName: 'A', title: 'A' }, false);
    db.watch({ room: rB, entered: rB, uid: '502', anchorName: 'B', title: 'B' }, false);
    db.watch({ room: rC, entered: rC, uid: '503', anchorName: 'C', title: 'C' }, false);

    db.push({
        scenes: [
            {
                id: rA + ':' + base, room: rA, startedAt: base, lastLiveAt: base + 60 * 60000,
                endedAt: 0, inferredAt: base + 60 * 60000, inferredSource: 'desktop-shutdown',
                inferredId: 'desktop-shutdown:' + rA + ':' + base + ':' + (base + 60 * 60000),
                estimatedEndedAt: base + 60 * 60000, protocolVersion: 2, coverage: [[base, base + 60 * 60000]]
            },
            {
                id: rB + ':' + base, room: rB, startedAt: base, lastLiveAt: base + 60 * 60000,
                endedAt: 0, inferredAt: base + 60 * 60000, inferredSource: 'desktop-shutdown',
                inferredId: 'desktop-shutdown:' + rB + ':' + base + ':' + (base + 60 * 60000),
                estimatedEndedAt: base + 60 * 60000, protocolVersion: 2, coverage: [[base, base + 60 * 60000]]
            },
            {
                id: rC + ':' + base, room: rC, startedAt: base, lastLiveAt: base + 60 * 60000,
                endedAt: 0, inferredAt: base + 60 * 60000, inferredSource: 'desktop-shutdown',
                inferredId: 'desktop-shutdown:' + rC + ':' + base + ':' + (base + 60 * 60000),
                estimatedEndedAt: base + 60 * 60000, protocolVersion: 2, coverage: [[base, base + 60 * 60000]]
            }
        ]
    });

    const nextStartB = base + 180 * 60000;
    const mockBili = {
        async statusesByUids() {
            return {
                '501': { uid: '501', room: rA, live: false, startedAt: 0, anchorName: 'A', title: 'A' },
                '502': { uid: '502', room: rB, live: true, startedAt: nextStartB, anchorName: 'B', title: 'B2' },
                '503': { uid: '503', room: rC, live: true, startedAt: base, anchorName: 'C', title: 'C' }
            };
        }
    };
    const mgr = new RoomManager(db, mockBili, () => {}, {
        now: () => now, setInterval: () => 1, clearInterval() {}, setTimeout: () => 1, clearTimeout() {}
    });
    mgr.pollController = new AbortController();
    t.after(() => mgr.stop());

    await mgr.reconcilePendingScenes();

    const sA = db.scenes(rA)[0];
    assert.equal(sA.inferredSource, 'desktop-init-poll');
    assert.equal(sA.inferredAt, now);

    const sB = db.scenes(rB)[0];
    assert.equal(sB.inferredSource, 'desktop-next-scene');
    assert.equal(sB.inferredAt, nextStartB, 'next-scene boot reconciliation should tighten upper bound to next startedAt');

    const sC = db.scenes(rC)[0];
    assert.equal(sC.inferredSource, 'desktop-shutdown', 'paused room still live in same scene must not be falsely finalized as offline');
});

test('PUT /api/scene-end validates bounds, recalculates coverage and gaps, supports re-edit/clear, and enforces preview security', async t => {
    const dir = mkDir();
    const base = Date.now() - 10 * 3600000;
    const room = '19901';
    const sceneId = room + ':' + base;
    const nextStart = base + 5 * 3600000;
    const app = createApp({
        directory: dir,
        autostart: { status: async () => ({}), reconcile: async () => {} },
        bilibili: { initialize: async () => {}, status: () => ({}) }
    });
    t.after(() => { app.close(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 120 }); });

    app.archive.push({
        scenes: [
            {
                id: sceneId, room, startedAt: base, lastLiveAt: base + 90 * 60000 + 234,
                endedAt: 0, inferredAt: base + 4 * 3600000, inferredSource: 'desktop-init-poll',
                estimatedEndedAt: base + 90 * 60000 + 234, protocolVersion: 2,
                title: '初次见面！', coverage: [[base + 3000, base + 90 * 60000 + 234]]
            },
            {
                id: room + ':' + nextStart, room, startedAt: nextStart, lastLiveAt: nextStart + 3600000,
                endedAt: nextStart + 3600000, endEvidenceAt: nextStart + 3600000, endEvidenceSource: 'desktop-poll',
                protocolVersion: 2, title: '第二场', coverage: [[nextStart, nextStart + 3600000]]
            }
        ]
    });

    const baseUrl = await app.start(0);
    const putEnd = (sid, body, extraHeaders = {}) => fetch(
        baseUrl + '/api/scene-end?room=' + room + '&scene=' + encodeURIComponent(sid),
        {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json', 'X-Toolbox-Token': app.token, ...extraHeaders },
            body: JSON.stringify(body)
        }
    );

    // Unauthorized token rejected
    assert.equal((await putEnd(sceneId, { endedAt: base + 180 * 60000 }, { 'X-Toolbox-Token': '0'.repeat(64) })).status, 401);
    // Earlier than coverage/lastLiveAt rejected
    assert.equal((await putEnd(sceneId, { endedAt: base + 80 * 60000 })).status, 400);
    // Later than next scene startedAt rejected
    assert.equal((await putEnd(sceneId, { endedAt: nextStart + 60000 })).status, 400);
    // Future rejected
    assert.equal((await putEnd(sceneId, { endedAt: Date.now() + 3600000 })).status, 400);
    // Clearing non-manual confirmed scene rejected
    assert.equal((await putEnd(room + ':' + nextStart, { clear: true })).status, 400);

    // Sub-second truncation within same second succeeds cleanly
    const resSameSec = await putEnd(sceneId, { endedAt: base + 90 * 60000 });
    assert.equal(resSameSec.status, 200);
    assert.equal((await resSameSec.json()).scene.endedAt, base + 90 * 60000 + 234);

    // Manual correction to +180m -> ~50% coverage and gap [90m, 180m]
    const manualEnd = base + 180 * 60000;
    const resSet = await putEnd(sceneId, { endedAt: manualEnd });
    assert.equal(resSet.status, 200);
    const stats1 = await (await fetch(baseUrl + '/api/stats?room=' + room + '&scene=' + encodeURIComponent(sceneId), {
        headers: { 'X-Toolbox-Token': app.token }
    })).json();
    assert.equal(stats1.coverage.endUncertain, false);
    assert.equal(stats1.coverage.endEvidenceSource, 'manual');
    assert.ok(stats1.coverage.ratio > 0.49 && stats1.coverage.ratio < 0.51);
    assert.equal(stats1.coverage.gaps.length, 1);

    // Re-edit manual end earlier to +120m -> ~75% coverage
    const resEdit = await putEnd(sceneId, { endedAt: base + 120 * 60000 });
    assert.equal(resEdit.status, 200);
    const stats2 = await (await fetch(baseUrl + '/api/stats?room=' + room + '&scene=' + encodeURIComponent(sceneId), {
        headers: { 'X-Toolbox-Token': app.token }
    })).json();
    assert.ok(stats2.coverage.ratio > 0.74 && stats2.coverage.ratio < 0.76);

    // Revert back to inferred unknown
    const resClear = await putEnd(sceneId, { clear: true });
    assert.equal(resClear.status, 200);
    const stats3 = await (await fetch(baseUrl + '/api/stats?room=' + room + '&scene=' + encodeURIComponent(sceneId), {
        headers: { 'X-Toolbox-Token': app.token }
    })).json();
    assert.equal(stats3.coverage.endUncertain, true);
    assert.equal(stats3.coverage.ratio, null);
    assert.ok(stats3.coverage.observedRatio > 0.999);

    // Preview mode must block PUT /api/scene-end with 403
    const previewDir = mkDir();
    const previewApp = createApp({
        directory: previewDir,
        preview: true,
        autostart: { status: async () => ({}), reconcile: async () => {} },
        bilibili: { initialize: async () => {}, status: () => ({}) }
    });
    t.after(() => { previewApp.close(); fs.rmSync(previewDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 120 }); });
    const previewUrl = await previewApp.start(0);
    const previewRes = await fetch(previewUrl + '/api/scene-end?room=' + room + '&scene=' + encodeURIComponent(sceneId), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'X-Toolbox-Token': previewApp.token },
        body: JSON.stringify({ endedAt: manualEnd })
    });
    assert.equal(previewRes.status, 403);
});

test('UI copy for inferred end and manual edit uses no spaces around numbers or words', () => {
    const appSrc = fs.readFileSync(path.join(__dirname, '../web/app.mjs'), 'utf8');
    const htmlSrc = fs.readFileSync(path.join(__dirname, '../web/index.html'), 'utf8');
    assert.ok(htmlSrc.includes('id="edit-scene-end"'));
    assert.ok(htmlSrc.includes('id="scene-end-dialog"'));
    assert.ok(appSrc.includes("下播时间未知（截至停采"));
    assert.ok(appSrc.includes("停采后未观测（"));
    assert.ok(appSrc.includes("'未知(≤'+percent(r.observedCoverageRatio)+')'"));
    assert.ok(!appSrc.includes("'约 '+fmt(v)"), 'no space after 约 before number');
    const addedSnippets = [
        '下播时间待下次启动校验（截至停采',
        '下播时间未知（截至停采',
        '按校验区间下限',
        '停采后未观测（',
        '停采于',
        '补录下播',
        '修改补录下播',
        '补录下播时间',
        '补录真实下播时间',
        '恢复为下播未知',
        '未知(≤',
        '未观测到真实下播，无法确定整场采集覆盖率'
    ];
    for (const s of addedSnippets) {
        assert.ok(!/[\u4e00-\u9fff]\s+[A-Za-z0-9]|[A-Za-z0-9]\s+[\u4e00-\u9fff]/.test(s), 'unexpected space around number/word in: ' + s);
    }
});
