'use strict';
const assert = require('node:assert/strict'),
  fs = require('node:fs');
const { chromium } = require('playwright');
const { fixture } = require('../tests/next-fixture.cjs');
const { createApp } = require('../server/main.cjs');
async function run() {
  let release, app, b;
  const errors = [];
  try {
    const { dir, room, ids, start } = fixture({ after: (f) => (release = f) });
    app = createApp({
      directory: dir,
      autostart: { status: async () => ({}), reconcile: async () => {} },
      bilibili: { initialize: async () => {}, status: () => ({}) },
    });
    const addr = await app.start(0);
    app.rooms.statuses = () => [
      {
        room,
        live: true,
        enabled: true,
        sceneId: ids[0],
        startedAt: start,
        title: '测试中',
        metrics: { online: 55, onlineRank: 55 },
        writeHealth: { pending: 1, failures: 1 },
      },
      {
        room: '10202',
        enabled: true,
        live: true,
        startedAt: start + 1000,
        title: '稍后开播',
        metrics: { onlineRank: 22 },
      },
      { room: '10203', enabled: true, live: false, title: '已下播' },
      { room: '10204', enabled: false, live: false, title: '停用房间' },
    ];
    b = await chromium.launch({
      executablePath: process.env.TEST_BROWSER,
      headless: true,
      args: ['--disable-gpu'],
    });
    const page = await b.newPage();
    page.setDefaultTimeout(9000);
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => {
      if (/Content Security Policy|Refused to (apply|execute)/i.test(m.text())) errors.push(m.text());
    });
    await page.route('**/*', (r) =>
      new URL(r.request().url()).origin === new URL(addr).origin ? r.continue() : r.abort(),
    );
    const el = (id) => page.locator('#' + id),
      tab = (id) => page.locator('[data-tab="' + id + '"]').click(),
      click = (id) => el(id).click();
    const wait = (id, text) => el(id).filter({ hasText: text }).waitFor();
    let exported;
    async function download(fmt) {
      await el('export-format').selectOption(fmt);
      const [dl] = await Promise.all([page.waitForEvent('download'), click('export-report')]);
      const buf = fs.readFileSync(await dl.path());
      if (fmt === 'json') {
        exported = JSON.parse(buf);
        assert.equal(exported.version, '2.1.0');
        const { data: d, scope: s } = exported;
        console.log(s.kind, s.room, d.part, d.chats, d.yuan, d.rows?.length, d.people?.[0]?.chats);
        if (s.kind === 'period') {
          assert.equal(d.chats, 1);
          assert.equal(d.yuan, 12.34);
          assert.equal(d.speakers, 1);
          assert.equal(
            d.trend.reduce((sum, b) => sum + b.chats, 0),
            1,
          );
          assert.ok(d.previous && d.changes && d.retention && d.speakerRank.length);
          assert.equal(d.part, 'full');
        } else if (d.pairs) {
          assert.deepEqual(s.rooms.sort(), ['10201', '10202']);
          assert.equal(d.pairs[0].count, 0);
          assert.equal(s.period, 'day');
        } else if (s.kind === 'compare') {
          assert.equal(d.rows.length, 2);
          assert.ok(d.rows.every((x) => x.yuan === 12.34 && x.chats === 1));
        } else {
          assert.equal(s.kind, 'viewer');
          assert.equal(d.people[0].chats, 2);
          assert.equal(String(d.people[0].uid), '701');
        }
      }
      if (fmt === 'md') {
        assert.ok(buf.toString().includes('统计口径'));
        assert.ok(buf.toString().includes(exported.scope.kind === 'viewer' ? 'UID 701' : '12.34'));
      }
      if (fmt === 'png') {
        assert.equal(buf.readUInt32BE(16), 1560);
        assert.ok(buf.readUInt32BE(20) > 500);
        if (process.env.REVIEW_OUT)
          fs.writeFileSync(
            require('node:path').join(
              process.env.REVIEW_OUT,
              (exported.data.pairs ? 'rooms' : exported.scope.kind) + '.png',
            ),
            buf,
          );
      }
      console.log(dl.suggestedFilename(), buf.length);
    }
    await page.goto(addr);
    await el('wall-mode').selectOption('wall');
    await wait('wall-grid', '在线55');
    const rankOnly = page.locator('.wall-card').filter({ hasText: '稍后开播' });
    assert.match(await rankOnly.innerText(), /在线—/);
    assert.match(await rankOnly.innerText(), /高能22/);
    assert.doesNotMatch(await page.locator('.wall-card').filter({ hasText: '测试中' }).innerText(), /高能55/);
    assert.equal(await page.locator('.wall-card').count(), 3);
    await el('wall-only').check();
    await page.waitForFunction(() => document.querySelectorAll('.wall-card').length === 2);
    await el('wall-sort').selectOption('startedAt');
    await page.locator('.wall-card').first().filter({ hasText: '稍后开播' }).waitFor();
    await el('wall-sort').selectOption('yuan');
    await page.locator('.wall-card').first().filter({ hasText: '测试中' }).waitFor();
    await page.locator('.wall-card').first().click();
    assert.equal(await el('wall-mode').inputValue(), 'detail');
    assert.match(await page.locator('.room.selected').innerText(), /10201/);
    console.log('PASS active only, enabled only, sort by start/revenue and select');
    await tab('settings');
    await wait('health', '告警');
    await click('diagnose');
    await wait('issues', '未归场');
    await click('index-start');
    await wait('index-info', '可用');
    await tab('history');
    await el('history-room').selectOption(room);
    await el('history-scene').selectOption(ids[0]);
    await page.locator('#notebook summary').click();
    await el('tags').fill('歌回，纪念日');
    await el('scene-note').fill('整场测试');
    await Promise.all([
      page.waitForResponse((r) => r.url().includes('scene-meta') && r.request().method() === 'PUT' && r.ok()),
      click('meta-save'),
    ]);
    await el('pulse-axis').selectOption('online');
    await wait('recap-meta', '暂无快照');
    await click('bookmark-add');
    await el('mark-label').fill('=第一首歌');
    await click('mark-save');
    await wait('marks', '第一首歌');
    await click('cue-open');
    await el('cue-format').selectOption('csv');
    assert.match(await el('cue-text').inputValue(), /'=第一首歌/);
    await click('cue-close');
    await el('marks').getByText('编辑', { exact: true }).click();
    await el('mark-label').fill('<b>文本标签</b>');
    await click('mark-save');
    await wait('marks', '<b>文本标签</b>');
    assert.equal(await page.locator('#marks b').count(), 0);
    await el('marks').getByText('删除', { exact: true }).click();
    await click('confirm-ok');
    await el('marks').getByText('删除', { exact: true }).waitFor({ state: 'detached' });
    await el('history-q').fill('蓝莓派 -排除');
    await wait('engine', 'FTS5');
    await tab('reports');
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
    await el('report-period').selectOption('day');
    await el('report-date').fill('2026-12-06');
    await click('report-go');
    await wait('content-result', '热词');
    await wait('audience-result', '发言榜');
    for (const fmt of ['json', 'md', 'png']) await download(fmt);
    await page.emulateMedia({ colorScheme: 'light' });
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'light');
    await click('tab-compare');
    await el('tag-filter').selectOption('歌回');
    assert.equal(await page.locator('#compare-list input:checked').count(), 1);
    await el('scene-filter').fill('2026');
    assert.equal(await page.locator('#compare-list label:visible').count(), 1);
    await el('scene-filter').fill('');
    await el('tag-filter').selectOption('');
    await click('pick-recent');
    await click('compare-go');
    await wait('compare-result', '发言人数');
    for (const fmt of ['json', 'md', 'png']) await download(fmt);
    await el('compare-mode').selectOption('rooms');
    await page.locator('#compare-rooms input[value="10202"]').check();
    await click('compare-go');
    await wait('compare-result', '共同活跃观众');
    for (const fmt of ['json', 'md', 'png']) await download(fmt);
    await click('tab-viewer');
    await el('viewer-key').fill('701');
    await click('viewer-go');
    await wait('viewer-result', 'UID 701');
    for (const fmt of ['json', 'md', 'png']) await download(fmt);
    await click('tab-trend');
    await el('terms-type').selectOption('emoji');
    await el('terms').fill('蓝莓,不存在');
    await click('terms-go');
    await wait('terms-result', '峰值');
    await el('terms-mode').selectOption('perMille');
    await wait('terms-result', '峰值');
    await page.setViewportSize({ width: 420, height: 900 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await page.locator('#terms-result button').first().click();
    await el('clear-rank').waitFor();
    // Add these after the exports so their original fixture totals remain unchanged.
    const phrase = '蓝莓 派对';
    const messages = [phrase, '派对 欢迎 蓝莓', '无关弹幕'];
    const added = app.archive.push({
      chats: messages.map((text, i) => ({
        room, sceneId: ids[0], key: room + ':dmid:phrase' + i, time: start + 500 + i,
        user: i === 2 ? phrase : '甲', uid: '902', text,
      })),
    });
    assert.deepEqual(added.rejected, []);
    await tab('reports');
    await click('tab-trend');
    await el('terms').fill(phrase);
    await el('terms-type').selectOption('text');
    await wait('terms-result', phrase + ' · 1次');
    const historyResponse = (term) => page.waitForResponse(r => {
      const u = new URL(r.url());
      return u.pathname === '/api/chats' && u.searchParams.get('q') === term;
    });
    const [history] = await Promise.all([
      historyResponse(phrase), page.locator('#terms-result button').first().click(),
    ]);
    assert.deepEqual((await history.json()).items.map(x => x.text), [phrase]);
    await wait('engine', '原文匹配');
    const [edited] = await Promise.all([historyResponse('派对 蓝莓'), el('history-q').fill('派对 蓝莓')]);
    assert.ok((await edited.json()).items.some(x => x.text === phrase));
    console.log('PASS literal trend drill-down, manual AND search, missing online and equal-count deduplication');
    assert.deepEqual(errors, []);
    console.log('PASS wall, diagnostics, FTS, notes, bookmark, cues, tags, twelve downloads, trend and CSP');
  } finally {
    if (errors.length) console.error(errors);
    if (b) await b.close();
    app?.close();
    release?.();
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
