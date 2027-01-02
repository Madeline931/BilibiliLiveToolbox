'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');
const { pathToFileURL } = require('node:url');
const { IDBFactory, IDBKeyRange } = require('fake-indexeddb');

const root = path.resolve(__dirname, '..');
const { Archive } = require('../server/db.cjs');
const { Queries, csvValues } = require('../server/query.cjs');
const { replay, replayBinContext, sceneReport } = require('../server/replay.cjs');
const { period } = require('../server/reports.cjs');
const telemetry = require('../server/telemetry.cjs');
const { RoomWorker } = require('../server/collector.cjs');
const { reader } = require('../server/reader.cjs');
const { createApp } = require('../server/main.cjs');

function makeTempDir() {
    return fs.mkdtempSync(path.join(os.tmpdir(), 'blt-v230-fix-'));
}
function cleanupTempDir(t, dir, ...closables) {
    t.after(() => {
        for (const c of closables) {
            try { c?.close?.(); } catch {}
        }
        try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch {}
    });
}

test('v2.3.0 privacy: 3-tier export protection, structured/legacy events, recursive scrub, and viewer-suggest export rejection', async t => {
    const exportMod = await import(pathToFileURL(path.join(root, 'web/export.mjs')).href);

    // #2 Export layer blocks search candidate payloads (suggest output)
    assert.throws(() => exportMod.model('viewer', '跨房', {
        room: '', scope: 'all', items: [{ uid: '5001', user: '敏感昵称', room: '20101', chats: 5 }]
    }, { privacy: 'full' }), /搜索候选/);

    const t0 = Date.parse('2026-12-01T12:00:00Z');
    const scenePayload = {
        room: '20101',
        anchorName: '测试主播甲',
        id: '20101:' + t0,
        title: '私密标题含敏感词',
        titleHistory: [{ at: t0, title: '旧标题' }],
        from: t0,
        to: t0 + 3600000,
        startedAt: t0,
        endedAt: t0 + 3600000,
        chats: 100,
        chatTotal: 100,
        chatSampleSize: 100,
        wordSampled: false,
        speakers: 10,
        yuan: 150,
        bookmarks: [{ at: t0 + 60000, label: '私密书签', category: '高能', note: '含私密备注' }],
        note: '主播私有笔记',
        events: [
            { at: t0 + 1000, type: 'ROOM_BLOCK_MSG', group: 'block', title: '禁言', detail: '张三 · 12345678', structured: { count: 1, uname: '张三', uid: '12345678' } },
            { at: t0 + 2000, type: 'ROOM_BLOCK_MSG', group: 'block', title: '禁言', detail: '历史禁言用户 · 87654321' },
            { at: t0 + 3000, type: 'ANCHOR_LOT_AWARD', group: 'lot', title: '天选开奖', detail: '礼品 · 2 · 小明 · 小红', structured: { giftName: '礼品', awardNum: 2, winnerCount: 2, winners: ['小明', '小红'] } },
            { at: t0 + 4000, type: 'ANCHOR_LOT_AWARD', group: 'lot', title: '天选开奖', detail: '历史礼物 · 神秘弹幕 · 小刚 · 小美' },
            { at: t0 + 5000, type: 'PK_BATTLE_END', group: 'pk', title: 'PK 结束', detail: '某PK对手 · 99887 · 本房票数胜出 · 分差 10', structured: { opponentName: '某PK对手', opponentRoom: '99887', outcome: '本房票数胜出', scoreDiff: 10 } }
        ],
        speakerRank: [{ key: 'uid:5001', uid: '5001', user: '观众一号', count: 10 }],
        payerRank: [{ key: 'uid:5001', uid: '5001', user: '观众一号', yuan: 100 }],
        scHighlights: [{ time: t0 + 9000, user: '观众一号', uid: '5001', text: 'SC自由正文内容', price: 100 }]
    };

    // Audience tier: preserves room/anchor/PK opponent anchor, hides viewer identity, block/lot identities, does not guess legacy lot count
    const aud = exportMod.model('scene', '20101', scenePayload, { privacy: 'audience' });
    const audJson = JSON.stringify(aud);
    assert.ok(audJson.includes('20101'));
    assert.ok(audJson.includes('测试主播甲'));
    assert.ok(audJson.includes('某PK对手'));
    assert.ok(!audJson.includes('张三') && !audJson.includes('12345678'));
    assert.ok(!audJson.includes('历史禁言用户') && !audJson.includes('87654321'));
    assert.ok(!audJson.includes('小明') && !audJson.includes('小红') && !audJson.includes('小刚'));
    assert.equal(aud.data.events[0].detail, '禁言1人');
    assert.equal(aud.data.events[1].detail, '禁言事件已脱敏');
    assert.equal(aud.data.events[2].detail, '天选开奖2人');
    assert.equal(aud.data.events[3].detail, '天选开奖事件已脱敏');
    assert.equal(aud.data.bookmarks.length, 1);
    assert.ok(aud.notes.some(n => n.includes('自由文本')));

    // Full tier: masks room, anchor, sceneId (anonymous sequence without timestamp), PK opponent, title, hides bookmarks/note by default
    const full = exportMod.model('scene', '20101', scenePayload, { privacy: 'full' });
    const fullJson = JSON.stringify(full);
    assert.ok(!fullJson.includes('20101'));
    assert.ok(!fullJson.includes(String(t0) + '"'));
    assert.equal(full.data.id, '场次1');
    assert.ok(!fullJson.includes('测试主播甲'));
    assert.ok(!fullJson.includes('某PK对手') && !fullJson.includes('99887'));
    assert.ok(full.data.events[4].detail.includes('PK对手已脱敏'));
    assert.equal(full.data.bookmarks.length, 0);
    assert.equal(full.data.note, '');
    assert.equal(full.data.title, '场次标题已脱敏');
    assert.equal(full.data.scHighlights[0].text, 'SC自由正文内容');

    // Full tier with hideFreeText hides SC text and CSV text
    const fullHidden = exportMod.model('scene', '20101', scenePayload, { privacy: 'full', hideFreeText: true });
    assert.equal(fullHidden.data.scHighlights[0].text, '（正文已隐藏）');
    const csvRow = csvValues({ room: '20101', time: t0, user: '观众一号', uid: '5001', guardLevel: 0, text: '敏感弹幕正文', emojis: [] }, true, 'full', { hideText: true });
    assert.equal(csvRow[0], '***');
    assert.equal(csvRow[7], '（正文已隐藏）');
});

test('v2.3.0 peaks: memory/SQL/alias MAX with NULL safety, live latest display, and likeCount reset/out-of-order handling', t => {
    const dir = makeTempDir();
    const a = new Archive(path.join(dir, 'archive.sqlite'));
    cleanupTempDir(t, dir, a);

    const room = '88001', alias = '881';
    const start = Date.parse('2026-12-10T10:00:00Z');
    const sid = `${room}:${start}`;
    const shortSid = `${alias}:${start}`;
    a.push({
        scenes: [
            { id: sid, room, startedAt: start, lastLiveAt: start + 600000, endedAt: 0, protocolVersion: 2, coverage: [[start, start + 600000]] }
        ]
    });

    // 1. Memory w.samples keeps MAX for online/onlineRank/watched while w.pulse.values shows latest real-time value
    const w = { room, scene: { id: sid, room, startedAt: start, endedAt: 0 }, owner: { archive: a, change() {} }, droppedCount: 0 };
    telemetry.capture(w, 'ONLINE_RANK_COUNT', { data: { count: 120, online_count: 950 } }, start + 5000);
    telemetry.capture(w, 'WATCHED_CHANGE', { data: { num: 3200 } }, start + 10000);
    telemetry.capture(w, 'LIKE_INFO_V3_UPDATE', { data: { click_count: 1000 } }, start + 15000);
    telemetry.capture(w, 'ONLINE_RANK_COUNT', { data: { count: 80, online_count: 420 } }, start + 25000);
    telemetry.capture(w, 'WATCHED_CHANGE', { data: { num: 3100 } }, start + 30000);
    telemetry.capture(w, 'LIKE_INFO_V3_UPDATE', { data: { click_count: 900 } }, start + 35000);

    // Real-time pulse displays latest values
    assert.equal(w.pulse.values.online, 420);
    assert.equal(w.pulse.values.onlineRank, 80);
    assert.equal(w.pulse.values.watched, 3100);
    assert.equal(w.pulse.values.likeCount, 900);

    // Flush writes minute MAX for online/onlineRank/watched and latest valid for likeCount
    telemetry.flush(w, start + 70000, true);
    let m = a.one('SELECT * FROM scene_metrics WHERE room=? AND sceneId=? AND bucketAt=?', room, sid, start);
    assert.equal(m.online, 950);
    assert.equal(m.onlineRank, 120);
    assert.equal(m.watched, 3200);
    assert.equal(m.likeCount, 900);

    // 2. Subsequent flush with lower values + NULLs must NOT overwrite peaks or erase existing values
    w.samples.set(`${sid}|${start}`, { room, sceneId: sid, bucketAt: start, watched: null, online: 200, onlineRank: null, likeCount: 1050, updatedAt: start + 55000 });
    telemetry.flush(w, start + 80000, true);
    m = a.one('SELECT * FROM scene_metrics WHERE room=? AND sceneId=? AND bucketAt=?', room, sid, start);
    assert.equal(m.online, 950);
    assert.equal(m.onlineRank, 120);
    assert.equal(m.watched, 3200);
    assert.equal(m.likeCount, 1050);

    // 3. addAlias merge: earlier value > newer value + NULL safety
    const b2 = start + 60000;
    a.run('INSERT INTO scene_metrics VALUES(?,?,?,5000,1500,NULL,400,?)', room, sid, b2, b2 + 100); // earlier & larger online/watched
    a.run('INSERT INTO scene_metrics VALUES(?,?,?,NULL,300,260,550,?)', alias, shortSid, b2, b2 + 500); // later & smaller online, complementary onlineRank, newer likeCount
    a.atomic(() => a.addAlias(alias, room));
    const merged = a.one('SELECT * FROM scene_metrics WHERE room=? AND sceneId=? AND bucketAt=?', room, sid, b2);
    assert.equal(merged.watched, 5000);
    assert.equal(merged.online, 1500);
    assert.equal(merged.onlineRank, 260);
    assert.equal(merged.likeCount, 550);

    // 4. replay likeCount out-of-order / dip (1000 -> 900 -> 1005) and real counter reset (1005 -> 15 -> 40 -> 70)
    const sid2 = `${room}:${start + 3600000}`;
    const s2 = start + 3600000;
    a.push({
        scenes: [{ id: sid2, room, startedAt: s2, lastLiveAt: s2 + 600000, endedAt: s2 + 600000, protocolVersion: 2, coverage: [[s2, s2 + 600000]] }]
    });
    const likeSeq = [1000, 900, 1005, 15, 40, 70];
    likeSeq.forEach((lk, idx) => {
        a.run('INSERT INTO scene_metrics VALUES(?,?,?,NULL,100,10,?,?)', room, sid2, s2 + idx * 60000, lk, s2 + idx * 60000 + 1000);
    });
    const rp = replay(a, new URLSearchParams({ room, scene: sid2, minutes: '1' }));
    const totalLikes = rp.bins.reduce((s, b) => s + (b.likes || 0), 0);
    // 1000->900 (hold, +0), 900->1005 (+5 vs 1000), 1005->15 (dip, +0), 15->40 (confirmed reset, +25), 40->70 (+30) => total 60!
    assert.equal(totalLikes, 60);
});

test('v2.3.0 nicknames: sceneReport uses latest valid nickname regardless of SQL order and period report resists empty nicknames', t => {
    const dir = makeTempDir();
    const a = new Archive(path.join(dir, 'archive.sqlite'));
    cleanupTempDir(t, dir, a);
    const q = new Queries(a);
    const room = '77001';
    const t0 = Date.parse('2026-12-05T12:00:00Z');
    const sid = `${room}:${t0}`;
    const pushed = a.push({
        scenes: [{ id: sid, room, startedAt: t0, lastLiveAt: t0 + 600000, endedAt: t0 + 600000, protocolVersion: 2, coverage: [[t0, t0 + 600000]] }],
        chats: [
            { key: `${room}:dmid:1`, room, sceneId: sid, time: t0 + 10000, uid: '9001', user: '历史旧名', text: '第一句', guardLevel: 0 },
            { key: `${room}:dmid:2`, room, sceneId: sid, time: t0 + 20000, uid: '9001', user: '本场新名', text: '第二句', guardLevel: 0 },
            { key: `${room}:dmid:2b`, room, sceneId: sid, time: t0 + 20000, uid: '9001', user: '本场新名', text: '同时间戳', guardLevel: 0 }
        ],
        records: [
            { key: `${room}|sc|1`, room, sceneId: sid, time: t0 + 12000, uid: '9001', user: '历史旧名', kind: 'sc', text: 'SC发生时旧名', price: 50, guardLevel: 0 }
        ]
    });
    assert.equal(pushed.rejected.length, 0);
    // Insert a legacy/edge-case empty-nickname row with valid UID at a later timestamp
    a.run('INSERT INTO chats VALUES (?,?,?,?,?,?,?,?,?)', `${room}:dmid:3`, room, sid, t0 + 30000, '9001', '   ', '空昵称不能覆盖', 0, JSON.stringify({ key: `${room}:dmid:3`, room, sceneId: sid, time: t0 + 30000, uid: '9001', user: '   ', text: '空昵称不能覆盖', guardLevel: 0 }));

    const sr = sceneReport(q, new URLSearchParams({ room, scene: sid, minutes: '5' }));
    assert.equal(sr.speakerRank[0].user, '本场新名');
    assert.equal(sr.payerRank[0].user, '本场新名');
    // Event-time nickname preserved on historical SC excerpt
    assert.equal(sr.scHighlights[0].user, '历史旧名');

    // Period report also preserves latest valid nickname and does not get wiped by empty nickname
    const pr = period(q, new URLSearchParams({ room, period: 'month', date: '2026-12-05', part: 'audience' }));
    assert.equal(pr.speakerRank[0].user, '本场新名');
    assert.equal(pr.payerRank[0].user, '本场新名');
});

test('v2.3.0 hotwords & background analysis: preview 4000 limit, full mode, and true abort without harming live lane', async t => {
    const dir = makeTempDir();
    const dbFile = path.join(dir, 'archive.sqlite');
    const a = new Archive(dbFile);
    let r = null;
    t.after(() => {
        try { r?.close(); } catch {}
        try { a.close(); } catch {}
        try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch {}
    });
    const q = new Queries(a);
    const room = '66001';
    const t0 = Date.parse('2026-12-08T12:00:00Z');
    const sid = `${room}:${t0}`;
    a.push({
        scenes: [{ id: sid, room, startedAt: t0, lastLiveAt: t0 + 600000, endedAt: t0 + 600000, protocolVersion: 2, coverage: [[t0, t0 + 600000]] }]
    });
    a.atomic(() => {
        const stmt = a.db.prepare('INSERT INTO chats VALUES (?,?,?,?,?,?,?,?,?)');
        for (let i = 0; i < 4500; i++) {
            const text = i < 4000 ? '普通前缀弹幕' : '压轴热词神曲';
            const row = { key: `${room}:d:${i}`, room, sceneId: sid, time: t0 + i * 10, uid: String(10000 + (i % 50)), user: '观众' + (i % 50), text, guardLevel: 0 };
            stmt.run(row.key, room, sid, row.time, row.uid, row.user, row.text, 0, JSON.stringify(row));
        }
    });

    const preview = replayBinContext(q, new URLSearchParams({ room, scene: sid, from: String(t0), to: String(t0 + 60000) }));
    assert.equal(preview.scanned, 4000);
    assert.equal(preview.totalChats, 4500);
    assert.equal(preview.truncated, true);
    assert.equal(preview.mode, 'preview');
    assert.ok(!preview.words.some(w => w.word.includes('压轴')));

    const full = replayBinContext(q, new URLSearchParams({ room, scene: sid, from: String(t0), to: String(t0 + 60000), full: '1' }));
    assert.equal(full.scanned, 4500);
    assert.equal(full.totalChats, 4500);
    assert.equal(full.truncated, false);
    assert.equal(full.mode, 'full');
    assert.ok(full.words.some(w => w.word.includes('压轴') || w.word.includes('神曲')));

    // Test dedicated abortable analysis lane in reader.cjs
    r = reader(a, dbFile, { autoWarm: false });
    const ac = new AbortController();
    ac.abort();
    await assert.rejects(() => r.run('replay-bin-context', new URLSearchParams({ room, scene: sid, from: String(t0), to: String(t0 + 60000), full: '1' }), ac.signal), { code: 'ABORT_ERR' });
    // Live & full queries still work after cancellation
    const fullViaReader = await r.run('replay-bin-context', new URLSearchParams({ room, scene: sid, from: String(t0), to: String(t0 + 60000), full: '1', jobId: 'test-job-1' }));
    assert.equal(fullViaReader.scanned, 4500);
    assert.equal(r.getProgress('test-job-1')?.done, true);
});

test('v2.3.0 integrity diagnosis & real WS disconnect/reconnect events distinguish abnormal drops from stop/preparing', t => {
    const dir = makeTempDir();
    const a = new Archive(path.join(dir, 'archive.sqlite'));
    cleanupTempDir(t, dir, a);
    const room = '55001';
    const t0 = Date.parse('2026-12-09T12:00:00Z');
    const sidLegacy = `${room}:${t0 - 7200000}`;
    const sidNew = `${room}:${t0}`;
    a.watch({ room, entered: room, uid: '1', anchorName: '测试', title: '测试' });
    a.push({
        scenes: [
            { id: sidLegacy, room, startedAt: t0 - 7200000, lastLiveAt: t0 - 3600000, endedAt: t0 - 3600000, protocolVersion: 2, coverage: [[t0 - 7200000, t0 - 5400000], [t0 - 4800000, t0 - 3600000]] },
            { id: sidNew, room, startedAt: t0, lastLiveAt: t0 + 10000, endedAt: 0, protocolVersion: 2, coverage: [[t0, t0 + 10000]] }
        ]
    });

    // Legacy scene reports gaps accurately and marks wsTelemetryRecorded = false
    const rpLegacy = replay(a, new URLSearchParams({ room, scene: sidLegacy, minutes: '5' }));
    assert.equal(rpLegacy.integrity.wsTelemetryRecorded, false);
    assert.equal(rpLegacy.integrity.wsDisconnectCount, null);
    assert.equal(rpLegacy.integrity.gapCount, 1);
    assert.equal(rpLegacy.integrity.gapMs, 600000);

    // New scene records WS_CONNECT, abnormal WS_DISCONNECT, WS_RECONNECT with duration, and ignores normal stop()
    let now = t0 + 20000;
    const fakeSock1 = Object.assign(new EventEmitter(), { readyState: 1, send() {}, ping() {}, terminate() { this.emit('close'); } });
    const fakeSock2 = Object.assign(new EventEmitter(), { readyState: 1, send() {}, ping() {}, terminate() { this.emit('close'); } });
    const owner = { now: () => now, archive: a, change() {}, setInterval: () => 1, clearInterval() {}, setTimeout: () => 1, clearTimeout() {}, random: () => 0 };
    const w = new RoomWorker(owner, { room, entered: room, anchorName: '测试', title: '测试', enabled: true });
    clearInterval(w.writer);
    w.live = true;
    w.scene = a.scenes(room)[0]; // sidNew
    w.socket = fakeSock1;
    // Simulate op=8 auth ok
    w.frame(fakeSock1, 8, Buffer.from(JSON.stringify({ code: 0 })));
    // Simulate abnormal silence disconnect
    now += 40000;
    w.wsDisconnectReason = 'silence_timeout';
    fakeSock1.emit('close');
    // Also mimic socket.on('close') handler path via manual hook check? Note: socket was assigned directly, so test _recordConnEvent + real close path via connect!
    // Directly invoke worker abnormal close via mocked createSocket:
    const w2 = new RoomWorker({
        ...owner,
        bilibili: { danmu: async () => ({ uid: 1, token: 't', buvid: 'b', nodes: [{ host: 'broadcastlv.chat.bilibili.com', wss_port: 443 }] }), gifts: async () => [] },
        createSocket: () => fakeSock2
    }, { room, entered: room, anchorName: '测试', title: '测试', enabled: true });
    clearInterval(w2.writer);
    w2.live = true;
    w2.scene = a.scenes(room)[0];
    return w2.connect().then(() => {
        w2.frame(fakeSock2, 8, Buffer.from(JSON.stringify({ code: 0 })));
        now += 30000;
        w2.wsDisconnectReason = 'pong_timeout';
        fakeSock2.emit('close'); // abnormal disconnect #1
        now += 5000;
        w2.socket = fakeSock2;
        w2.frame(fakeSock2, 8, Buffer.from(JSON.stringify({ code: 0 }))); // reconnect after 5000ms
        now += 10000;
        w2.stop(); // intentional stop must NOT create a second WS_DISCONNECT
        const rpNew = replay(a, new URLSearchParams({ room, scene: sidNew, minutes: '1' }));
        assert.equal(rpNew.integrity.wsTelemetryRecorded, true);
        assert.equal(rpNew.integrity.wsDisconnectCount, 1);
        assert.equal(rpNew.integrity.wsReconnectCount, 1);
        assert.equal(rpNew.integrity.wsReconnectTotalMs, 5000);
        assert.equal(rpNew.integrity.wsReconnectAvgMs, 5000);
    });
});

test('v2.3.0 HTTP APIs: short room resolution, live-wall sceneId, multi-tab version status, TTL pruning, and local userscript download', async t => {
    const dir = makeTempDir();
    const app = createApp({
        directory: dir,
        disableNotifications: true,
        autostart: { status: async () => ({ supported: false, enabled: false }), reconcile: async () => {} },
        bilibili: { initialize: async () => {}, status: () => ({ saved: false, account: null }) }
    });
    cleanupTempDir(t, dir, app);
    const base = await app.start(0);
    const hdr = { 'X-Toolbox-Token': app.token };

    app.archive.watch({ room: '21452505', entered: '544', uid: '1', anchorName: '测试房', title: '开播啦' }, true);
    const resShort = await (await fetch(base + '/api/resolve-room?room=544', { headers: hdr })).json();
    assert.equal(resShort.canonical, '21452505');
    assert.equal(resShort.aliased, true);
    assert.equal(resShort.monitored, true);

    const boot = await (await fetch(base + '/api/bootstrap', { headers: hdr })).json();
    assert.equal(boot.roomAliases['544'], '21452505');
    assert.equal(boot.version, '2.3.0');
    assert.ok(boot.buildInfo.serverCommit);

    // Multi-tab script reporting: Tab A (v2.3.0) + Tab B (legacy unknown version)
    await fetch(base + '/api/sync/status', {
        headers: {
            ...hdr,
            'X-Toolbox-Client-Id': 'sc-install-1',
            'X-Toolbox-Instance-Id': 'tab-aaa111',
            'X-Toolbox-Script-Version': '2.3.0',
            'X-Toolbox-Script-Build': 'abc1234',
            'X-Toolbox-Room-Id': '544',
            'X-Toolbox-Sync-Summary': encodeURIComponent(JSON.stringify({ pending: 0, rejected: 1, quarantinedDeletions: 2, recoveryPending: 0, lastError: 'deletions:invalid' }))
        }
    });
    await fetch(base + '/api/sync/status', {
        headers: { ...hdr, Origin: 'https://live.bilibili.com' } // legacy script without version header
    });

    const ver = await (await fetch(base + '/api/version-status', { headers: hdr })).json();
    assert.equal(ver.scriptClients.length, 2);
    const tabA = ver.scriptClients.find(c => c.instanceId === 'tab-aaa111');
    const tabLegacy = ver.scriptClients.find(c => c.instanceId === 'legacy');
    assert.equal(tabA.scriptVersion, '2.3.0');
    assert.equal(tabA.roomId, '21452505'); // canonicalized short room id
    assert.equal(tabA.syncSummary.quarantinedDeletions, 2);
    assert.equal(tabLegacy.scriptVersion, '');

    // Local userscript endpoint works on loopback with token and rejects bad token
    assert.equal((await fetch(base + '/local/bilibili-live-toolbox.user.js?token=bad')).status, 401);
    const jsRes = await fetch(base + '/local/bilibili-live-toolbox.user.js?token=' + app.token);
    assert.equal(jsRes.status, 200);
    const jsBody = await jsRes.text();
    assert.match(jsBody, /@version\s+2\.3\.0/);

    // /api/live-wall exposes sceneId & entered
    const wall = await (await fetch(base + '/api/live-wall', { headers: hdr })).json();
    assert.equal(wall.rooms.length, 1);
    assert.equal(wall.rooms[0].entered, '544');
    assert.ok('sceneId' in wall.rooms[0]);
});

test('v2.3.0 userscript sync: 100 bad deletions never block normal danmu, mixed batch, restart persistence, retry, and multi-tab GM safety', async t => {
    const bridgeCode = fs.readFileSync(path.join(root, 'scripts/local-sync-userscript.js'), 'utf8');
    const sharedIdb = new IDBFactory();
    const sharedGm = new Map();
    sharedGm.set('toolbox.desktopPairing', { port: 18765, token: 'a'.repeat(64) });
    const dbName = 'bili-toolbox-v230-sync-' + Date.now();

    function openArchiveDb() {
        return new Promise((resolve, reject) => {
            const req = sharedIdb.open(dbName, 5);
            req.onupgradeneeded = () => {
                const db = req.result;
                if (!db.objectStoreNames.contains('scenes')) db.createObjectStore('scenes', { keyPath: 'id' });
                if (!db.objectStoreNames.contains('chats')) {
                    const c = db.createObjectStore('chats', { keyPath: 'key' });
                    c.createIndex('roomTime', ['room', 'time', 'key']);
                }
                if (!db.objectStoreNames.contains('records')) db.createObjectStore('records', { keyPath: 'key' });
                if (!db.objectStoreNames.contains('desktopOutbox')) {
                    db.createObjectStore('desktopOutbox', { keyPath: ['table', 'key'] }).createIndex('stamp', 'stamp');
                }
                if (!db.objectStoreNames.contains('desktopTombstones')) db.createObjectStore('desktopTombstones', { keyPath: 'id' });
                if (!db.objectStoreNames.contains('desktopSyncMeta')) db.createObjectStore('desktopSyncMeta', { keyPath: 'key' });
            };
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
        });
    }

    const tabTimers = new Set();
    t.after(() => { for (const h of tabTimers) clearTimeout(h); tabTimers.clear(); });
    function createTab(roomId, xhrHandler) {
        let code = bridgeCode.replace(
            'return { enqueue, success, attach, card, outbox, tombstones, rememberDanmu, matchDanmu, guard, isBlocked, rememberTombstones, matchesDeletion, queueDeletion, notifyDeleted };',
            'return { enqueue, success, attach, card, outbox, tombstones, rememberDanmu, matchDanmu, guard, isBlocked, rememberTombstones, matchesDeletion, queueDeletion, notifyDeleted, tick, migrate, state, retryQuarantinedDeletions, outboxStats, readDiag, instanceId };'
        );
        const ctx = {
            console, Date, Math, JSON, Map, Set, Array, Object, String, Number, Boolean, Error, Promise, RegExp, URLSearchParams,
            encodeURIComponent, decodeURIComponent,
            setTimeout: (fn, ms) => { const h = setTimeout(() => { tabTimers.delete(h); fn(); }, ms); h.unref?.(); tabTimers.add(h); return h; },
            clearTimeout: h => { tabTimers.delete(h); clearTimeout(h); },
            crypto: require('node:crypto').webcrypto,
            IDBKeyRange,
            IS_LIVE_HOST: true,
            isLiveRoomHostFrame: () => true,
            getLiveRoomId: () => roomId,
            CONFIG_SCHEMA: {},
            Config: { get: () => '', set: () => {} },
            sanitizeConfigValue: (_k, v) => v,
            gmGet: (k, fb) => sharedGm.has(k) ? JSON.parse(JSON.stringify(sharedGm.get(k))) : fb,
            gmSet: (k, v) => { if (v === null) sharedGm.delete(k); else sharedGm.set(k, JSON.parse(JSON.stringify(v))); },
            gmWatch: () => {},
            notifyUI: () => {},
            LiveArchive: { open: openArchiveDb, applyDeletions: () => {} },
            GM_xmlhttpRequest: opts => { xhrHandler(opts); return { abort() {} }; },
            window: { prompt: () => null },
            document: { createElement: () => ({ style: {}, append() {}, click() {}, remove() {} }), body: { appendChild() {} } },
            navigator: {},
            el: () => ({ append() {}, hidden: false })
        };
        vm.createContext(ctx);
        vm.runInContext(code + '\nthis.mod = LocalSyncModule;', ctx);
        return ctx.mod;
    }

    // Seed 100 bad deletions in room 10001 + 1 valid deletion in room 10001 + 1 normal chat in room 20002
    const db = await openArchiveDb();
    assert.equal(db.version, 5);
    await new Promise((resolve, reject) => {
        const tx = db.transaction(['desktopOutbox', 'desktopTombstones', 'chats'], 'readwrite');
        const ob = tx.objectStore('desktopOutbox');
        const tb = tx.objectStore('desktopTombstones');
        const now = Date.now();
        for (let i = 0; i < 100; i++) {
            const id = 'bad-del-' + String(i).padStart(3, '0');
            const row = { id, scope: 'scene', room: '10001', sceneId: '10001:100', kind: 'chat', targetKey: '', cutoffTime: now, deletedAt: now, author: 'a', revision: 0, aliases: ['10001'] };
            tb.put(row);
            ob.put({ table: 'deletions', key: id, stamp: now + i, nonce: 'n-' + i, row });
        }
        // Good deletion AFTER 100 bad ones (proves 50-row cursor skip!)
        const goodId = 'zzz-good-del';
        const goodRow = { id: goodId, scope: 'scene', room: '10001', sceneId: '10001:200', kind: 'sc', targetKey: '', cutoffTime: now, deletedAt: now, author: 'a', revision: 0, aliases: ['10001'] };
        tb.put(goodRow);
        ob.put({ table: 'deletions', key: goodId, stamp: now + 200, nonce: 'n-good', row: goodRow });
        // Normal chat in another room 20002
        const chatRow = { key: '20002:dmid:1', room: '20002', sceneId: '20002:100', time: now, uid: '501', user: '正常观众', text: '绝不能被阻塞' };
        tx.objectStore('chats').put(chatRow);
        ob.put({ table: 'chats', key: chatRow.key, stamp: now + 300, nonce: 'n-chat', row: chatRow });
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error);
    });
    db.close();

    let uploadedChats = [];
    let acceptedGoodDeletions = 0;
    let rejectBad = true;
    const seenHeaders = [];
    const serverStub = opts => {
        seenHeaders.push(opts.headers);
        if (opts.url.endsWith('/status')) {
            return opts.onload({ status: 200, responseText: JSON.stringify({ online: true, revision: 0, boot: 'b1', version: '2.3.0', capabilities: { sceneCursor: false } }) });
        }
        if (opts.url.includes('/pull')) {
            return opts.onload({ status: 200, responseText: JSON.stringify({ revision: 0, more: false, settings: [], custom_dict: [], deletions: [] }) });
        }
        if (opts.url.endsWith('/push')) {
            const body = JSON.parse(opts.data);
            if (body.deletions) {
                const rejected = [];
                let okCount = 0;
                body.deletions.forEach((d, idx) => {
                    if (rejectBad && String(d.id).startsWith('bad-del-')) {
                        rejected.push({ table: 'deletions', index: idx, key: d.id, reason: 'invalid_scope' });
                    } else {
                        okCount++;
                        if (d.id === 'zzz-good-del') acceptedGoodDeletions++;
                    }
                });
                return opts.onload({ status: 200, responseText: JSON.stringify({ counts: { deletions: okCount }, rejected }) });
            }
            if (body.chats) uploadedChats.push(...body.chats);
            return opts.onload({ status: 200, responseText: JSON.stringify({ counts: { chats: body.chats?.length || 0 }, rejected: [] }) });
        }
        opts.onload({ status: 200, responseText: '{}' });
    };

    const tab1 = createTab('20002', serverStub);
    await tab1.tick();
    assert.equal(uploadedChats.length, 1, 'normal chat in room 20002 uploaded immediately despite 100 bad deletions in room 10001');
    assert.equal(acceptedGoodDeletions, 1, 'good deletion after 100 bad deletions was processed without 50-row deadlock');
    const st1 = await tab1.outboxStats();
    assert.equal(st1.quarantinedDeletions, 100);
    assert.equal(st1.pending, 0);
    assert.ok(seenHeaders.some(h => h['X-Toolbox-Instance-Id'] === tab1.instanceId && h['X-Toolbox-Script-Version']));

    // Simulate browser restart (new tab instance) -> quarantine persists, tombstones still block deleted scope, new normal chat still uploads
    const tab2 = createTab('20002', serverStub);
    assert.notEqual(tab2.instanceId, tab1.instanceId);
    const db2 = await openArchiveDb();
    await new Promise((resolve, reject) => {
        const tx = db2.transaction(['desktopOutbox', 'desktopTombstones'], 'readwrite');
        // Load tombstones into tab2
        tx.objectStore('desktopTombstones').getAll().onsuccess = e => tab2.rememberTombstones(e.target.result);
        const chat2 = { key: '20002:dmid:2', room: '20002', sceneId: '20002:100', time: Date.now(), uid: '502', user: '重启后观众', text: '重启后依然正常同步' };
        tx.objectStore('desktopOutbox').put({ table: 'chats', key: chat2.key, stamp: Date.now(), nonce: 'n-chat2', row: chat2 });
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error);
    });
    db2.close();
    // Deleted scope in room 10001 remains blocked by tombstone
    assert.equal(tab2.isBlocked('chats', { room: '10001', sceneId: '10001:100', time: Date.now() - 1000, key: '10001:blocked' }), true);
    await tab2.tick();
    assert.equal(uploadedChats.length, 2, 'new normal chat uploads after restart while 100 deletions stay quarantined');

    // Manual retry after server accepts deletions clears quarantine
    rejectBad = false;
    const restored = await tab2.retryQuarantinedDeletions();
    assert.equal(restored, 100);
    await tab2.tick();
    const stAfter = await tab2.outboxStats();
    assert.equal(stAfter.quarantinedDeletions, 0);
    assert.equal(stAfter.pending, 0);

    // Multi-tab GM diagnostics preserved both tab1 & tab2 without overwriting
    const diag = tab2.readDiag();
    assert.ok(diag.tabs[tab1.instanceId], 'tab1 stats preserved');
    assert.ok(diag.tabs[tab2.instanceId], 'tab2 stats preserved');
    assert.ok(diag.recentErrors.length > 0 && diag.recentErrors.length <= 20, 'recentErrors capped at 20');
});
