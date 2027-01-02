'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const root = path.resolve(__dirname, '..');
const { Archive } = require('../server/db.cjs');
const { Queries, csvValues, maskDisplayName } = require('../server/query.cjs');
const { viewer, suggest } = require('../server/viewer.cjs');
const { replay, replayBinContext, replayTerms, sceneReport } = require('../server/replay.cjs');
const { createApp } = require('../server/main.cjs');
const { consumePendingFocus, parseDeepLinkPayload } = require('../server/notifications.cjs');

function makeTempDir(t) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'blt-v230-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
    return dir;
}

function seedFixture(t) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'blt-v230-'));
    const a = new Archive(path.join(dir, 'archive.sqlite'));
    t.after(() => {
        try { a.close(); } catch {}
        fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    });
    const q = new Queries(a);
    const r1 = '20101', r2 = '20202';
    const t0 = Date.parse('2026-12-01T12:00:00Z');
    const s1 = `${r1}:${t0}`;
    const s2 = `${r2}:${t0 + 60000}`;

    a.watch({ room: r1, entered: r1, uid: '1001', anchorName: '测试主播甲', title: '测试歌回' });
    a.watch({ room: r2, entered: r2, uid: '1002', anchorName: '测试主播乙', title: '测试杂谈' });
    a.push({
        scenes: [
            { id: s1, room: r1, startedAt: t0, lastLiveAt: t0 + 900000, endedAt: t0 + 900000, title: '测试歌回', coverage: [[t0, t0 + 900000]], titleHistory: [{ at: t0, title: '测试歌回' }] },
            { id: s2, room: r2, startedAt: t0 + 60000, lastLiveAt: t0 + 960000, endedAt: t0 + 960000, title: '测试杂谈', coverage: [[t0 + 60000, t0 + 960000]] }
        ],
        chats: [
            { key: `${r1}:dmid:1`, room: r1, sceneId: s1, time: t0 + 30000, uid: '5001', user: '星尘旧名', text: '好好听哇太棒了', guardLevel: 3, medalName: '星牌', medalLevel: 12 },
            { key: `${r1}:dmid:2`, room: r1, sceneId: s1, time: t0 + 90000, uid: '5001', user: '星尘新名', text: '好好听哇 [热词表情]', guardLevel: 3, emojis: [{ id: 'em1', name: '热词表情', rawName: '[热词表情]', image: 'https://i0.hdslb.com/em1.png' }] },
            { key: `${r1}:dmid:3`, room: r1, sceneId: s1, time: t0 + 95000, uid: '5002', user: '路人小王', text: '好好听哇太强了', guardLevel: 0 },
            { key: `${r1}:dmid:4`, room: r1, sceneId: s1, time: t0 + 320000, uid: '', user: '同名无UID', text: '房间一匿名发言', guardLevel: 0 },
            { key: `${r2}:dmid:5`, room: r2, sceneId: s2, time: t0 + 120000, uid: '5001', user: '星尘新名', text: '跨房来串门啦', guardLevel: 0 },
            { key: `${r2}:dmid:6`, room: r2, sceneId: s2, time: t0 + 180000, uid: '', user: '同名无UID', text: '房间二匿名发言', guardLevel: 0 }
        ],
        records: [
            { key: `${r1}|sc|1`, room: r1, sceneId: s1, time: t0 + 92000, uid: '5001', user: '星尘新名', kind: 'sc', text: '这首歌太顶了！', price: 100, guardLevel: 3 },
            { key: `${r1}|gift|1`, room: r1, sceneId: s1, time: t0 + 100000, uid: '5002', user: '路人小王', kind: 'gift', text: '小心心', quantity: 5, price: 50, guardLevel: 0 },
            { key: `${r2}|sc|2`, room: r2, sceneId: s2, time: t0 + 200000, uid: '5001', user: '星尘新名', kind: 'sc', text: '跨房SC支持', price: 50, guardLevel: 0 }
        ]
    });
    a.run('INSERT INTO scene_annotations(room,sceneId,tags,note,updatedAt) VALUES(?,?,?,?,?)', r1, s1, JSON.stringify(['歌回', '精选']), '整场状态极佳', t0 + 910000);
    a.run('INSERT INTO scene_bookmarks(id,room,sceneId,at,label,category,note,createdAt,updatedAt) VALUES(?,?,?,?,?,?,?,?,?)', 'bm-1', r1, s1, t0 + 90000, '安可高能', '高能', '全场刷屏', t0 + 910000, t0 + 910000);
    return { dir, a, q, r1, r2, s1, s2, t0 };
}

test('v2.3.0 cross-room viewer suggest merges UIDs across rooms and keeps no-UID entries separate per room', t => {
    const { q, r1, r2 } = seedFixture(t);

    // Search by historical alias across all rooms without passing room
    const byOldName = suggest(q, new URLSearchParams({ scope: 'all', q: '星尘旧名' }));
    assert.equal(byOldName.scope, 'all');
    assert.equal(byOldName.items.length, 1);
    assert.equal(byOldName.items[0].uid, '5001');
    assert.equal(byOldName.items[0].user, '星尘新名');
    assert.equal(byOldName.items[0].chats, 3);
    assert.equal(byOldName.items[0].roomCount, 2);
    assert.deepEqual(new Set(byOldName.items[0].rooms), new Set([r1, r2]));

    // No-UID same-name entries across two rooms must stay separate
    const unnamed = suggest(q, new URLSearchParams({ scope: 'all', q: '同名无UID' }));
    assert.equal(unnamed.items.length, 2);
    assert.deepEqual(new Set(unnamed.items.map(x => x.room)), new Set([r1, r2]));
    assert.ok(unnamed.items.every(x => x.uid === '' && x.confidence === 'scene-name'));

    // Cross-room viewer profile works without specifying room param
    const prof = viewer(q, new URLSearchParams({ scope: 'all', uid: '5001' }));
    assert.equal(prof.people.length, 1);
    assert.equal(prof.people[0].chats, 3);
    assert.equal(prof.people[0].footprints.length, 2);
    assert.equal(prof.people[0].yuan, 150);
});

test('v2.3.0 replay bin context, term curve overlay, and single-scene battle report work accurately', t => {
    const { a, q, r1, s1, t0 } = seedFixture(t);
    const rp = replay(a, new URLSearchParams({ room: r1, scene: s1, minutes: '1' }));
    assert.ok(rp.bins.length >= 15);

    // Bin context on minute 1 (t0+60000 .. t0+119999) has 2 chats, 1 emoji, 1 SC
    const ctx = replayBinContext(q, new URLSearchParams({ room: r1, scene: s1, from: String(t0 + 60000), to: String(t0 + 119999) }));
    assert.equal(ctx.scanned, 2);
    assert.ok(ctx.words.length > 0);
    assert.equal(ctx.emotes[0].name, '热词表情');
    assert.equal(ctx.scs.length, 1);
    assert.equal(ctx.scs[0].price, 100);

    // Reject excessive window (>2 hours)
    assert.throws(() => replayBinContext(q, new URLSearchParams({ room: r1, scene: s1, from: String(t0), to: String(t0 + 8000000) })), { status: 400 });

    // Term curve overlay aligns binCount with replay
    const termParams = new URLSearchParams({ room: r1, scene: s1, minutes: '1' });
    termParams.append('q', '好好听');
    termParams.append('q', 'e:热词表情');
    const overlay = replayTerms(q, termParams);
    assert.equal(overlay.binCount, rp.bins.length);
    assert.equal(overlay.series.length, 2);
    assert.equal(overlay.series[0].total, 3);
    assert.equal(overlay.series[0].counts[0], 1);
    assert.equal(overlay.series[0].counts[1], 2);
    assert.equal(overlay.series[1].total, 1);
    assert.equal(overlay.series[1].counts[1], 1);

    // Single-scene battle report aggregates all sections
    const report = sceneReport(q, new URLSearchParams({ room: r1, scene: s1, minutes: '5' }));
    assert.equal(report.room, r1);
    assert.equal(report.anchorName, '测试主播甲');
    assert.equal(report.chats, 4);
    assert.equal(report.yuan, 150);
    assert.equal(report.scOrders, 1);
    assert.equal(report.bookmarks.length, 1);
    assert.deepEqual(report.tags, ['歌回', '精选']);
    assert.equal(report.note, '整场状态极佳');
    assert.equal(report.scHighlights.length, 1);
    assert.ok(report.speakerRank.length >= 2);
    assert.ok(report.payerRank.length >= 2);
});

test('v2.3.0 privacy desensitization protects audience and full exports without mutating source data', async t => {
    const { q, r1, s1 } = seedFixture(t);
    const report = sceneReport(q, new URLSearchParams({ room: r1, scene: s1, minutes: '5' }));
    const exportMod = await import(pathToFileURL(path.join(root, 'web/export.mjs')).href);

    // Audience-only masking keeps room & anchor, masks viewer names & UIDs
    const audModel = exportMod.model('scene', r1, report, { privacy: 'audience' });
    const audMd = exportMod.markdown(audModel);
    assert.ok(audMd.includes(r1), 'audience privacy preserves room id');
    assert.ok(audMd.includes('测试主播甲'), 'audience privacy preserves anchor name');
    assert.ok(!audMd.includes('星尘新名'), 'audience privacy masks viewer nickname');
    assert.ok(!audMd.includes('路人小王'), 'audience privacy masks payer nickname');
    assert.ok(!JSON.stringify(audModel).includes('5001'), 'audience privacy masks UIDs');
    // Original report untouched
    assert.equal(report.scHighlights[0].user, '星尘新名');
    assert.equal(report.scHighlights[0].uid, '5001');

    // Full privacy additionally masks room id and anchor name
    const fullModel = exportMod.model('scene', r1, report, { privacy: 'full' });
    const fullJson = JSON.stringify(fullModel);
    assert.ok(!fullJson.includes(r1), 'full privacy masks room id');
    assert.ok(!fullJson.includes('测试主播甲'), 'full privacy masks anchor name');
    assert.ok(!fullJson.includes('星尘新名'), 'full privacy masks viewer names');

    // CSV privacy masking
    assert.equal(maskDisplayName('星尘新名'), '星***名');
    assert.equal(maskDisplayName('李四'), '李*');
    assert.equal(maskDisplayName('单'), '*');
    const row = { room: r1, time: Date.now(), user: '星尘新名', uid: '5001', guardLevel: 3, wealthLevel: 20, medalName: '星牌', medalLevel: 12, text: '好听', emojis: [] };
    const audCsv = csvValues(row, true, 'audience');
    assert.equal(audCsv[0], r1);
    assert.equal(audCsv[2], '星***名');
    assert.equal(audCsv[3], '***');
    const fullCsv = csvValues(row, true, 'full');
    assert.equal(fullCsv[0], '***');
    assert.equal(fullCsv[2], '星***名');
    assert.equal(fullCsv[3], '***');
    assert.equal(fullCsv[6], '*** Lv12');
});

test('v2.3.0 extended bltbox:// deep link payloads, HUD assets, and cross-room HTTP APIs work end-to-end', async t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'blt-v230-'));
    const app = createApp({
        directory: dir,
        disableNotifications: true,
        autostart: { status: async () => ({ supported: false, enabled: false }), reconcile: async () => {} },
        bilibili: { initialize: async () => {}, status: () => ({ saved: false, account: null }) }
    });
    t.after(() => {
        try { app.close(); } catch {}
        fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    });
    const base = await app.start(0);
    const hdr = { 'X-Toolbox-Token': app.token };

    // Deep link parsing for all 4 kinds
    assert.deepEqual(parseDeepLinkPayload({ kind: 'room', room: '12345', ts: 1 }), { kind: 'room', room: '12345', ts: 1 });
    assert.deepEqual(parseDeepLinkPayload({ kind: 'viewer', uid: '9988', scope: 'all', room: '12345', ts: 2 }), { kind: 'viewer', uid: '9988', scope: 'all', room: '12345', ts: 2 });
    assert.deepEqual(parseDeepLinkPayload({ kind: 'scene', room: '12345', sceneId: '12345:1700000000000', at: 1700000060000, ts: 3 }), { kind: 'scene', room: '12345', sceneId: '12345:1700000000000', at: 1700000060000, ts: 3 });
    assert.deepEqual(parseDeepLinkPayload({ kind: 'search', q: '名场面', room: '', ts: 4 }), { kind: 'search', q: '名场面', room: '', ts: 4 });
    assert.equal(parseDeepLinkPayload({ kind: 'viewer', uid: 'bad' }), null);
    assert.equal(parseDeepLinkPayload({ kind: 'scene', room: '12345', sceneId: '../etc' }), null);

    // Pending focus file consumption over HTTP /api/ui-focus
    fs.writeFileSync(path.join(dir, 'pending-focus.json'), JSON.stringify({ kind: 'viewer', uid: '7777', scope: 'all', room: '20101', ts: Date.now() }));
    const focusRes = await fetch(base + '/api/ui-focus', { headers: hdr });
    assert.equal(focusRes.status, 200);
    const focusJson = await focusRes.json();
    assert.equal(focusJson.focus.kind, 'viewer');
    assert.equal(focusJson.focus.uid, '7777');
    assert.equal(consumePendingFocus(dir), null, 'pending focus is consumed once');

    // HUD assets served with local token injection on /hud.html & /api/hud-state persistence
    const hudHtmlRes = await fetch(base + '/hud.html');
    assert.equal(hudHtmlRes.status, 200);
    const hudHtml = await hudHtmlRes.text();
    assert.ok(hudHtml.includes(app.token), 'hud.html receives local token over loopback');
    assert.ok(hudHtml.includes('id="hud-orb"') && hudHtml.includes('id="hud-orb-btn"'), 'hud.html has orb and collapse trigger');
    assert.doesNotMatch(hudHtml, /<progress\b|\sstyle=|<script(?![^>]*\bsrc=)/i);
    assert.equal((await fetch(base + '/hud.mjs')).status, 200);
    assert.equal((await fetch(base + '/hud.css')).status, 200);

    const hudDef = await (await fetch(base + '/api/hud-state', { headers: hdr })).json();
    assert.equal(hudDef.mode, 'orb');
    fs.writeFileSync(path.join(dir, 'hud-state.json'), JSON.stringify({ mode: 'bar', barWidth: 520, barHeight: 240, opacity: 0.8 }));
    const hudSaved = await (await fetch(base + '/api/hud-state', { headers: hdr })).json();
    assert.deepEqual(hudSaved, { mode: 'bar', barWidth: 520, barHeight: 240, opacity: 0.8 });
});

test('v2.3.0 UI, sidecar manifest, Rust HUD/protocol, and userscript Scheme A contracts hold', () => {
    const html = fs.readFileSync(path.join(root, 'web/index.html'), 'utf8');
    const sidecar = fs.readFileSync(path.join(root, 'scripts/build-sidecar.cjs'), 'utf8');
    const rust = fs.readFileSync(path.join(root, 'src-tauri/src/main.rs'), 'utf8');
    const userjs = fs.readFileSync(path.join(root, 'bilibili-live-toolbox.user.js'), 'utf8');

    assert.doesNotMatch(html, /<progress\b|<datalist\b|\sstyle=|<script(?![^>]*\bsrc=)/i);
    assert.equal((html.match(/role="tab"/g) || []).length, 3);
    for (const id of ['live-summary-btn', 'live-summary-pop', 'hud-toggle', 'live-presets', 'history-presets', 'row-menu', 'preset-dialog', 'replay-zoom-reset', 'replay-term-input', 'scene-export-btn', 'privacy-mode-history', 'privacy-mode-reports', 'export-privacy-default']) {
        assert.ok(html.includes(`id="${id}"`), `index.html contains #${id}`);
    }
    for (const asset of ['hud.html', 'hud.mjs', 'hud.css']) {
        assert.ok(sidecar.includes(asset), `build-sidecar.cjs embeds ${asset}`);
    }
    for (const sym of ['parse_bltbox_url', 'extract_deep_link_from_args', 'toggle_hud_window', 'open_hud_window', 'hudstate::restore', 'hudstate::set_mode', 'hudstate::save_bar_size_now', 'hudstate::set_opacity']) {
        assert.ok(rust.includes(sym), `main.rs contains ${sym}`);
    }
    assert.ok(userjs.includes('bltbox://viewer/'), 'userscript includes viewer deep link');
    assert.ok(userjs.includes('bltbox://room/'), 'userscript includes room deep link');
});
