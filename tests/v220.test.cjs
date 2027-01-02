'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { DatabaseSync } = require('node:sqlite');
const { Archive } = require('../server/db.cjs');
const { RoomManager } = require('../server/collector.cjs');
const { createApp } = require('../server/main.cjs');
const {
    xmlEscape,
    buildToastXml,
    isWithinDnd,
    compareSemver,
    createNotificationManager
} = require('../server/notifications.cjs');

const root = path.join(__dirname, '..');

function mktemp(prefix = 'blt-v220-') {
    return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('v2.2.0 toast XML escaping, dual protocol actions, DND window and semver comparison', () => {
    assert.equal(xmlEscape('A & <B> "C" \'D\''), 'A &amp; &lt;B&gt; &quot;C&quot; &apos;D&apos;');

    const xml = buildToastXml({
        title: '测试<主播>开播了',
        body: '歌回 & 杂谈',
        attribution: 'B站直播工具箱 · 房间10201',
        room: '10201',
        sound: false,
        desktopAvailable: true
    });
    assert.ok(xml.includes('launch="bltbox://room/10201" activationType="protocol"'));
    assert.ok(xml.includes('content="打开桌面端" activationType="protocol" arguments="bltbox://room/10201"'));
    assert.ok(xml.includes('content="进入直播间" activationType="protocol" arguments="https://live.bilibili.com/10201"'));
    assert.ok(xml.includes('<audio silent="true" />'));
    assert.ok(xml.includes('测试&lt;主播&gt;开播了'));

    const webFallback = buildToastXml({ title: '测试', room: '10201', desktopAvailable: false, webPort: 19999 });
    assert.ok(webFallback.includes('arguments="http://127.0.0.1:19999/?room=10201"'));

    // Overnight DND (23:00 - 08:00)
    const night = { dndEnabled: true, dndStart: '23:00', dndEnd: '08:00' };
    assert.equal(isWithinDnd(night, new Date(2027, 0, 2, 23, 30)), true);
    assert.equal(isWithinDnd(night, new Date(2027, 0, 2, 3, 15)), true);
    assert.equal(isWithinDnd(night, new Date(2027, 0, 2, 12, 0)), false);

    // Daytime DND (12:00 - 14:00)
    const noon = { dndEnabled: true, dndStart: '12:00', dndEnd: '14:00' };
    assert.equal(isWithinDnd(noon, new Date(2027, 0, 2, 13, 0)), true);
    assert.equal(isWithinDnd(noon, new Date(2027, 0, 2, 15, 0)), false);

    assert.equal(compareSemver('2.2.1', '2.2.0'), 1);
    assert.equal(compareSemver('v2.10.0', '2.2.9'), 1);
    assert.equal(compareSemver('2.2.0', 'v2.2.0'), 0);
    assert.equal(compareSemver('2.1.9', '2.2.0'), -1);
});

test('v2.2.0 notification manager cooldown, scene dedup, per-room mute and live transitions', async t => {
    const dir = mktemp();
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    let clock = new Date(2027, 0, 2, 15, 0, 0).getTime();
    const sent = [];
    const mgr = createNotificationManager(dir, {
        platform: 'win32',
        appExe: 'C:\\Mock\\bilibili-live-toolbox.exe',
        now: () => clock,
        sender: async payload => { sent.push(payload); return { ok: true }; }
    });

    // Default: liveStart=true, liveEnd=false
    assert.equal(mgr.status().liveStart, true);
    assert.equal(mgr.status().liveEnd, false);

    const r1 = await mgr.notifyLiveStart({ room: '10201', anchorName: '星穹电台', title: '开播啦', sceneId: '10201:1000', muted: false });
    assert.equal(r1.sent, true);
    assert.equal(sent.length, 1);

    // Same scene dedup blocks repeat
    clock += 120000;
    const r2 = await mgr.notifyLiveStart({ room: '10201', anchorName: '星穹电台', title: '开播啦', sceneId: '10201:1000', muted: false });
    assert.equal(r2.sent, false);
    assert.equal(r2.reason, 'scene-dedup');

    // Per-room mute blocks even new scene
    const r3 = await mgr.notifyLiveStart({ room: '10201', anchorName: '星穹电台', title: '二播', sceneId: '10201:2000', muted: true });
    assert.equal(r3.sent, false);
    assert.equal(r3.reason, 'room-muted');

    // liveEnd is off by default, then fires when enabled
    const r4 = await mgr.notifyLiveEnd({ room: '10201', anchorName: '星穹电台', sceneId: '10201:1000', startedAt: clock - 3600000, endedAt: clock });
    assert.equal(r4.sent, false);
    assert.equal(r4.reason, 'kind-disabled');

    mgr.update({ liveEnd: true });
    const r5 = await mgr.notifyLiveEnd({ room: '10201', anchorName: '星穹电台', sceneId: '10201:1000', startedAt: clock - 3600000, endedAt: clock });
    assert.equal(r5.sent, true);
    assert.equal(sent.length, 2);

    // Collector transition: boot already-live does NOT notify; offline->live DOES notify; live->offline DOES notify
    const archive = new Archive(':memory:', { now: () => clock });
    t.after(() => archive.close());
    const transitions = [];
    const rm = new RoomManager(archive, { gifts: async () => [], emotes: async () => ({ groups: [] }) }, () => {}, {
        now: () => clock,
        setInterval: () => 1, clearInterval() {}, setTimeout: () => 1, clearTimeout() {},
        createSocket: () => ({ on() {}, send() {}, terminate() {}, close() {} }),
        onLiveTransition: ev => transitions.push(ev)
    });
    archive.watch({ room: '10201', entered: '10201', anchorName: '星穹电台', title: '初始' }, true);
    rm.enable(archive.one('SELECT * FROM monitored_rooms WHERE room=?', '10201'));
    const worker = rm.workers.get('10201');
    // Cold boot: null -> false (offline) should not notify
    worker.applyMeta({ room: '10201', uid: '1', live: false, title: '未开播', anchorName: '星穹电台' });
    assert.equal(transitions.length, 0);
    // Offline -> live fires liveStart
    clock += 5000;
    worker.applyMeta({ room: '10201', uid: '1', live: true, startedAt: clock - 1000, title: '歌回', anchorName: '星穹电台' });
    assert.equal(transitions.length, 1);
    assert.equal(transitions[0].kind, 'liveStart');
    assert.equal(transitions[0].room, '10201');
    // Live -> offline fires liveEnd
    clock += 60000;
    worker.applyMeta({ room: '10201', uid: '1', live: false, title: '歌回', anchorName: '星穹电台' });
    assert.equal(transitions.length, 2);
    assert.equal(transitions[1].kind, 'liveEnd');
    rm.stop();
});

test('v2.2.0 SQLite migration upgrades pre-v2.2.0 monitored_rooms and HTTP routes enforce security', async t => {
    const dir = mktemp();
    // Pre-create a legacy database without groupName/sortOrder/pinned/notifyMuted
    const dbPath = path.join(dir, 'archive.sqlite');
    const rawDb = new DatabaseSync(dbPath);
    rawDb.exec(`
        CREATE TABLE monitored_rooms (
            room TEXT PRIMARY KEY, entered TEXT NOT NULL, enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
            anchorName TEXT NOT NULL DEFAULT '', title TEXT NOT NULL DEFAULT '', addedAt INTEGER NOT NULL, uid TEXT NOT NULL DEFAULT ''
        );
        INSERT INTO monitored_rooms VALUES ('10201','10201',1,'星穹电台','旧标题',100,'1');
        INSERT INTO monitored_rooms VALUES ('10202','10202',1,'海盐音乐盒','旧标题2',200,'2');
    `);
    rawDb.close();

    const sent = [];
    const mockBilibili = {
        async initialize() {},
        status: () => ({ loggedIn: false, account: null }),
        async room(entered) { return { room: String(entered), entered: String(entered), uid: String(entered), anchorName: '主播' + entered, title: '标题', live: false }; },
        async gifts() { return []; },
        async emotes() { return { groups: [] }; }
    };
    const mockAutostart = {
        async status() { return { supported: true, enabled: false, path: '' }; },
        async reconcile() {},
        async setEnabled(v) { return { supported: true, enabled: Boolean(v), path: '' }; }
    };
    const app = createApp({
        directory: dir,
        bilibili: mockBilibili,
        autostart: mockAutostart,
        notifySender: async p => { sent.push(p); return { ok: true }; },
        updateFetch: async () => ({
            ok: true,
            status: 200,
            async json() {
                return {
                    tag_name: 'v9.9.0',
                    html_url: 'https://github.com/Madeline931/BilibiliLiveToolbox/releases/tag/v9.9.0',
                    published_at: '2027-02-01T00:00:00Z',
                    body: '新增测试更新说明'
                };
            }
        })
    });
    const base = await app.start(0);
    t.after(() => {
        app.close();
        fs.rmSync(dir, { recursive: true, force: true });
    });

    const req = async (p, method = 'GET', bodyObj) => {
        const res = await fetch(base + p, {
            method,
            headers: { 'X-Toolbox-Token': app.token, ...(bodyObj !== undefined ? { 'Content-Type': 'application/json' } : {}) },
            body: bodyObj !== undefined ? JSON.stringify(bodyObj) : undefined
        });
        return { status: res.status, data: await res.json() };
    };

    // Migrated rooms keep existing rows and default metadata
    const initial = await req('/api/rooms');
    assert.equal(initial.status, 200);
    assert.deepEqual(initial.data.rooms.map(r => r.room), ['10201', '10202']);

    // Pin + group + mute on 10202 moves it ahead of 10201
    const patchRes = await req('/api/rooms/10202', 'PATCH', { pinned: true, groupName: '歌回', notifyMuted: true });
    assert.equal(patchRes.status, 200);
    const afterPin = await req('/api/rooms');
    assert.deepEqual(afterPin.data.rooms.map(r => r.room), ['10202', '10201']);
    assert.equal(afterPin.data.rooms[0].pinned, true);
    assert.equal(afterPin.data.rooms[0].groupName, '歌回');
    assert.equal(afterPin.data.rooms[0].notifyMuted, true);

    // Group rename
    const renameRes = await req('/api/rooms/group-rename', 'POST', { from: '歌回', to: '主推歌回' });
    assert.equal(renameRes.status, 200);
    assert.equal(renameRes.data.changed, 1);

    // Reorder
    const reorderRes = await req('/api/rooms/reorder', 'POST', {
        items: [
            { room: '10201', sortOrder: 0, groupName: '主推歌回', pinned: false },
            { room: '10202', sortOrder: 1, groupName: '主推歌回', pinned: false }
        ]
    });
    assert.equal(reorderRes.status, 200);
    assert.deepEqual(reorderRes.data.rooms.map(r => r.room), ['10201', '10202']);

    // Notifications API + Test dispatch
    const nUpd = await req('/api/notifications', 'POST', { liveEnd: true, sound: false, cooldownSec: 30 });
    assert.equal(nUpd.status, 200);
    assert.equal(nUpd.data.liveEnd, true);
    assert.equal(nUpd.data.sound, false);
    const nTest = await req('/api/notifications/test', 'POST', { room: '10201', anchorName: '星穹电台' });
    assert.equal(nTest.status, 200);
    assert.equal(nTest.data.sent, true);
    assert.equal(sent.length, 1);

    // Desktop closeAction prefs
    const dUpd = await req('/api/desktop-prefs', 'POST', { closeAction: 'exit' });
    assert.equal(dUpd.status, 200);
    assert.equal(dUpd.data.closeAction, 'exit');
    const badD = await req('/api/desktop-prefs', 'POST', { closeAction: 'invalid' });
    assert.equal(badD.status, 400);

    // Pending focus consumption
    fs.writeFileSync(path.join(dir, 'pending-focus.json'), JSON.stringify({ room: '10202', ts: Date.now() }));
    const f1 = await req('/api/ui-focus');
    assert.equal(f1.data.focus?.room, '10202');
    const f2 = await req('/api/ui-focus');
    assert.equal(f2.data.focus, null);

    // Tray summary
    const tray = await req('/api/tray-summary');
    assert.equal(tray.status, 200);
    assert.equal(tray.data.totalCount, 2);
    assert.equal(tray.data.closeAction, 'exit');

    // Manual update checker
    const upd = await req('/api/check-update');
    assert.equal(upd.status, 200);
    assert.equal(upd.data.hasUpdate, true);
    assert.equal(upd.data.latestVersion, '9.9.0');
    assert.match(upd.data.releaseUrl, /^https:\/\/github\.com\/Madeline931\/BilibiliLiveToolbox\//);
});

test('v2.2.0 UI, Rust shell, and GitHub Actions workflow contracts stay intact', () => {
    const html = fs.readFileSync(path.join(root, 'web/index.html'), 'utf8');
    const appJs = fs.readFileSync(path.join(root, 'web/app.mjs'), 'utf8');
    const rust = fs.readFileSync(path.join(root, 'src-tauri/src/main.rs'), 'utf8');
    const ci = fs.readFileSync(path.join(root, '.github/workflows/ci.yml'), 'utf8');
    const rel = fs.readFileSync(path.join(root, '.github/workflows/release.yml'), 'utf8');

    assert.doesNotMatch(html, /<progress\b|\sstyle=|<script(?![^>]*\bsrc=)/i);
    assert.ok(!appJs.includes('setUiSkin('), 'app.mjs should not call undefined setUiSkin');
    assert.ok(!appJs.includes("section:'切换UI皮肤'"), 'Ctrl+K palette should not include removed UI skin section');
    assert.equal((html.match(/role="tab"/g) || []).length, 3);
    for (const id of ['cmd-dialog', 'cmd-open', 'notify-settings', 'desktop-close-action', 'check-update-btn', 'room-org-dialog', 'room-group-dialog', 'wall-group']) {
        assert.ok(html.includes(`id="${id}"`), `index.html contains #${id}`);
    }

    for (const sym of ['winstate::restore', 'winstate::save_now', 'read_close_action', 'toggle_window', 'extract_focus_room_from_args', 'dispatch_pending_focus']) {
        assert.ok(rust.includes(sym), `main.rs contains ${sym}`);
    }

    assert.ok(ci.includes('npm test') && ci.includes('cargo check'));
    assert.ok(rel.includes('package-windows.ps1') && rel.includes('SHA256SUMS.txt') && rel.includes('softprops/action-gh-release'));
});
