'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createApp } = require('../server/main.cjs');
const { sanitizeFileName, uniqueTargetPath } = require('../server/export-prefs.cjs');

const root = path.join(__dirname, '..');

function mktemp(prefix = 'blt-exp-') {
    return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('UI skins, split settings sections, and replay UI contracts satisfy strict CSP', () => {
    const html = fs.readFileSync(path.join(root, 'web/index.html'), 'utf8');
    const css = fs.readFileSync(path.join(root, 'web/style.css'), 'utf8');
    const js = fs.readFileSync(path.join(root, 'web/app.mjs'), 'utf8');

    // Strict CSP: no inline styles or scripts, exact 3 role="tab"
    assert.doesNotMatch(html, /<progress\b|\sstyle=|<script(?![^>]*\bsrc=)/i);
    assert.equal((html.match(/role="tab"/g) || []).length, 3);

    // Settings clearly separates Desktop Local Settings vs Browser Script Sync Settings
    assert.ok(html.includes('桌面端本地设置'));
    assert.ok(html.includes('浏览器脚本联动与同步设置'));
    assert.ok(html.indexOf('桌面端本地设置') < html.indexOf('id="skin-open"'));
    assert.ok(html.indexOf('id="skin-open"') < html.indexOf('浏览器脚本联动与同步设置'));
    assert.ok(html.indexOf('浏览器脚本联动与同步设置') < html.indexOf('id="settings-form"'));
    assert.ok(!html.includes('脚本猫联动') && !html.includes('脚本猫配对') && !html.includes('脚本猫插件'));
    assert.ok(!js.includes('脚本猫'));

    // Skin dialog & all 8 dedicated skins + auto skin tokens
    assert.ok(html.includes('id="skin-dialog"'));
    assert.ok(html.includes('id="export-settings"'));
    assert.ok(html.includes('id="archive-export"'));
    assert.ok(html.includes('id="replay-yaxis-right"'));
    assert.ok(html.includes('id="replay-type-bar"'));
    assert.ok(html.includes('id="replay-type-line"'));
    assert.ok(html.includes('id="replay-mode-fit"'));
    assert.ok(html.includes('id="replay-mode-scroll"'));
    assert.ok(!html.includes('id="pulse-axis"'));
    assert.ok(js.includes('北京时间（点击查看明细）'));
    assert.ok(js.includes('toolbox.replayChartType'));
    assert.ok(js.includes('toolbox.replaySeries'));
    assert.ok(!html.includes('切换 UI 皮肤'));
    assert.ok(!html.includes('支持 8 套'));

    for (const skin of ['bili-auto', 'bili-light', 'paper-warm', 'mint-sea', 'iris-mist', 'bili-dark', 'nord-frost', 'forest-pine', 'amber-noir']) {
        assert.ok(js.includes(`id: '${skin}'`), `app.mjs defines ${skin}`);
        assert.ok(css.includes(`[data-preview-skin=${skin}]`), `style.css defines preview token for ${skin}`);
    }
    for (const skin of ['paper-warm', 'mint-sea', 'iris-mist', 'nord-frost', 'forest-pine', 'amber-noir']) {
        assert.ok(css.includes(`:root[data-skin=${skin}]`), `style.css defines theme variables for ${skin}`);
    }
    assert.ok(js.includes('toolbox.uiSkin'));
    assert.ok(js.includes('网页脚本面板明暗'));
});

test('sanitizeFileName and uniqueTargetPath guard filenames and avoid overwrites', t => {
    const dir = mktemp();
    t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
    assert.equal(sanitizeFileName('主播:标题/测试?*.csv', 'csv'), '主播_标题_测试_.csv');
    assert.equal(sanitizeFileName('CON', 'txt'), '_CON.txt');
    assert.equal(sanitizeFileName('report', 'png'), 'report.png');

    const first = uniqueTargetPath(dir, 'data.csv');
    assert.equal(path.basename(first), 'data.csv');
    fs.writeFileSync(first, 'a');
    const second = uniqueTargetPath(dir, 'data.csv');
    assert.equal(path.basename(second), 'data (1).csv');
    fs.writeFileSync(second, 'b');
    const third = uniqueTargetPath(dir, 'data.csv');
    assert.equal(path.basename(third), 'data (2).csv');
});

test('export path preferences, native dialog routing, CSV/file/backup writes and security guards', async t => {
    const dataDir = mktemp('blt-data-');
    const exportDir = mktemp('blt-out-');
    const customDir = mktemp('blt-custom-');
    const prevDir = mktemp('blt-prev-');
    let app, prevApp;
    t.after(() => {
        prevApp?.close();
        app?.close();
        for (const d of [dataDir, exportDir, customDir, prevDir]) {
            fs.rmSync(d, { recursive: true, force: true, maxRetries: 8, retryDelay: 120 });
        }
    });

    let nextSaveTarget = '';
    let nextPickDir = '';
    let nextPickImg = '';
    const revealed = [];
    const dialogs = {
        supported: true,
        async pickSavePath({ suggestedName }) {
            if (nextSaveTarget === '__CANCEL__') return '';
            return nextSaveTarget || path.join(exportDir, suggestedName);
        },
        async pickDirectory() {
            if (nextPickDir === '__CANCEL__') return '';
            return nextPickDir || customDir;
        },
        async pickImageFile() {
            if (nextPickImg === '__CANCEL__') return '';
            return nextPickImg;
        },
        reveal(p) { revealed.push(p); return true; }
    };

    const mockBilibili = { initialize: async () => {}, status: () => ({ account: null, authError: '', saved: false }) };
    const mockAutostart = { status: async () => ({ supported: false, enabled: false }), reconcile: async () => {} };
    app = createApp({ directory: dataDir, dialogs, bilibili: mockBilibili, autostart: mockAutostart });
    const base = await app.start(0);

    const api = async (p, opts = {}) => {
        const headers = { 'X-Toolbox-Token': app.token, ...(opts.headers || {}) };
        if (opts.body !== undefined && !opts.raw) headers['Content-Type'] = 'application/json';
        const res = await fetch(base + p, {
            method: opts.method || 'GET',
            headers,
            body: opts.body === undefined ? undefined : (opts.raw ? opts.body : JSON.stringify(opts.body))
        });
        const json = await res.json().catch(() => ({}));
        return { status: res.status, json };
    };

    // Seed one scene + chat + record
    const now = Date.now() - 60000;
    const sceneId = '10201:' + now;
    const pushRes = await api('/api/sync/push', {
        method: 'POST',
        body: {
            scenes: [{ id: sceneId, room: '10201', startedAt: now, lastLiveAt: now + 30000, endedAt: now + 30000, title: '测试场次', anchorName: '测试主播', coverage: [[now, now + 30000]] }],
            chats: [{ key: '10201:dmid:c1', id: 'c1', room: '10201', sceneId, time: now + 5000, uid: '701', user: '观众A', text: '测试导出弹幕', guardLevel: 0, emojis: [] }],
            records: [{ key: '10201|sc|r1', room: '10201', sceneId, time: now + 8000, kind: 'sc', uid: '701', user: '观众A', text: 'SC留言', price: 30, coinType: 'gold', quantity: 1 }]
        }
    });
    assert.equal(pushRes.status, 200);
    assert.deepEqual(pushRes.json.rejected, []);

    // 1. Bootstrap exposes exportPrefs on local
    const boot = await api('/api/bootstrap');
    assert.equal(boot.status, 200);
    assert.equal(boot.json.exportPrefs.mode, 'ask');
    assert.equal(boot.json.exportPrefs.supported, true);

    // 2. Ask mode: prepare + write binary payload + single-use token rejection
    nextSaveTarget = path.join(exportDir, 'custom-report.png');
    const prep = await api('/api/export/prepare', { method: 'POST', body: { suggestedName: 'report.png', ext: 'png' } });
    assert.equal(prep.status, 200);
    assert.equal(prep.json.cancelled, false);
    assert.equal(prep.json.path, nextSaveTarget);

    const payload = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);
    const written = await api('/api/export/write?token=' + prep.json.token, {
        method: 'POST',
        raw: true,
        headers: { 'Content-Type': 'application/octet-stream' },
        body: payload
    });
    assert.equal(written.status, 200);
    assert.equal(written.json.path, nextSaveTarget);
    assert.equal(written.json.bytes, payload.length);
    assert.deepEqual(fs.readFileSync(nextSaveTarget), payload);

    // Reusing the same token must fail with 409
    const replay = await api('/api/export/write?token=' + prep.json.token, {
        method: 'POST',
        raw: true,
        headers: { 'Content-Type': 'application/octet-stream' },
        body: payload
    });
    assert.equal(replay.status, 409);

    // 3. Cancel dialog returns cancelled: true cleanly
    nextSaveTarget = '__CANCEL__';
    const cancelled = await api('/api/export/prepare', { method: 'POST', body: { suggestedName: 'cancel.md', ext: 'md' } });
    assert.equal(cancelled.status, 200);
    assert.equal(cancelled.json.cancelled, true);

    // 4. Pick dir & switch to fixed mode
    nextPickDir = customDir;
    const picked = await api('/api/export/pick-dir', { method: 'POST', body: { save: true } });
    assert.equal(picked.status, 200);
    assert.equal(picked.json.dir, fs.realpathSync(customDir));
    assert.equal(picked.json.prefs.defaultDir, fs.realpathSync(customDir));

    const fixedPrefs = await api('/api/export-prefs', { method: 'POST', body: { mode: 'fixed' } });
    assert.equal(fixedPrefs.status, 200);
    assert.equal(fixedPrefs.json.mode, 'fixed');

    // 5. Save CSV directly in fixed mode (streams directly to disk, deduplicates on second run)
    nextSaveTarget = '__CANCEL__'; // should NOT be called in fixed mode!
    const csv1 = await api('/api/export/save-csv', {
        method: 'POST',
        body: { type: 'chats', params: { room: '10201', scene: sceneId }, suggestedName: 'B站-弹幕-10201.csv' }
    });
    assert.equal(csv1.status, 200);
    assert.equal(path.dirname(csv1.json.path), fs.realpathSync(customDir));
    assert.match(fs.readFileSync(csv1.json.path, 'utf8'), /测试导出弹幕/);

    const csv2 = await api('/api/export/save-csv', {
        method: 'POST',
        body: { type: 'chats', params: { room: '10201', scene: sceneId }, suggestedName: 'B站-弹幕-10201.csv' }
    });
    assert.equal(csv2.status, 200);
    assert.notEqual(csv2.json.path, csv1.json.path);
    assert.match(path.basename(csv2.json.path), /\(1\)\.csv$/);

    // 6. Save archive backup snapshot directly to fixed custom directory
    const archSnap = await api('/api/export/save-archive-backup', { method: 'POST', body: {} });
    assert.equal(archSnap.status, 200);
    assert.equal(archSnap.json.mode, 'snapshot');
    assert.equal(path.dirname(archSnap.json.path), fs.realpathSync(customDir));
    assert.ok(fs.statSync(archSnap.json.path).size > 0);

    // 7. Save history delete-backup JSON to custom path
    const backupsDir = path.join(dataDir, 'backups');
    fs.mkdirSync(backupsDir, { recursive: true });
    const delName = 'delete-backup-10201-2027-01-02T01-00-00-000Z-deadbeef.json';
    fs.writeFileSync(path.join(backupsDir, delName), JSON.stringify({ ok: true }));
    const delSaved = await api('/api/export/save-history-backup', { method: 'POST', body: { file: delName } });
    assert.equal(delSaved.status, 200);
    assert.equal(JSON.parse(fs.readFileSync(delSaved.json.path, 'utf8')).ok, true);

    // 8. Open folder allows exported files & blocks arbitrary unrelated paths
    const openOk = await api('/api/export/open-folder', { method: 'POST', body: { path: csv1.json.path } });
    assert.equal(openOk.status, 200);
    assert.equal(revealed.at(-1), path.resolve(csv1.json.path));

    const openBlocked = await api('/api/export/open-folder', { method: 'POST', body: { path: path.resolve(os.tmpdir()) } });
    assert.equal(openBlocked.status, 400);

    // 9. Native titlebar theme sync (/api/ui-theme) and custom splash image (/api/splash*)
    const uiThemeOk = await api('/api/ui-theme', { method: 'POST', body: { dark: true, bg: '#0e1715', text: '#eaf3ef', border: '#20352e' } });
    assert.equal(uiThemeOk.status, 200);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dataDir, 'ui-theme.json'), 'utf8')).bg, '#0e1715');
    const uiThemeBad = await api('/api/ui-theme', { method: 'POST', body: { dark: true, bg: 'red', text: '#ffffff' } });
    assert.equal(uiThemeBad.status, 400);

    const samplePng = path.join(exportDir, 'hero.png');
    fs.writeFileSync(samplePng, Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64)]));
    nextPickImg = samplePng;
    const spPick = await api('/api/splash/pick', { method: 'POST', body: {} });
    assert.equal(spPick.status, 200);
    assert.equal(spPick.json.custom, true);
    assert.equal(spPick.json.mime, 'image/png');
    assert.equal(spPick.json.name, 'hero.png');
    assert.ok(fs.existsSync(path.join(dataDir, 'custom-splash.bin')));

    const badImg = path.join(exportDir, 'fake.png');
    fs.writeFileSync(badImg, Buffer.from('not an image file at all'));
    nextPickImg = badImg;
    const spBad = await api('/api/splash/pick', { method: 'POST', body: {} });
    assert.equal(spBad.status, 400);

    const spReset = await api('/api/splash', { method: 'DELETE' });
    assert.equal(spReset.status, 200);
    assert.equal(spReset.json.custom, false);
    assert.equal(fs.existsSync(path.join(dataDir, 'custom-splash.bin')), false);

    // 10. Preview mode strictly blocks all write/export-pref/splash mutations
    prevApp = createApp({ directory: prevDir, preview: true, dialogs, bilibili: mockBilibili, autostart: mockAutostart });
    const prevBase = await prevApp.start(0);
    const prevPost = await fetch(prevBase + '/api/export-prefs', {
        method: 'POST',
        headers: { 'X-Toolbox-Token': prevApp.token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'ask' })
    });
    assert.equal(prevPost.status, 403);
});
