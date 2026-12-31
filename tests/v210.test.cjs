'use strict';
const test = require('node:test'),
  assert = require('node:assert/strict'),
  path = require('node:path'),
  fs = require('node:fs');
const { fixture } = require('./next-fixture.cjs');
test('210 minute boundaries, count vs online, idempotence and replay', async (t) => {
  const { a, r, room, ids, start } = fixture(t),
    w = { room, scene: { id: ids[0], startedAt: start }, owner: { archive: a } };
  const { capture, flush } = require('../server/telemetry.cjs');
  for (let i = 0; i < 2; i++) {
    capture(w, 'ONLINE_RANK_COUNT', { data: { online_count: 123, count: 22 } }, start);
    capture(w, 'LIKE_INFO_V3_UPDATE', { data: { click_count: 100 + i } }, start + i * 60000);
    capture(w, 'ANCHOR_LOT_START', { data: { id: 11, danmu: '口令' } }, start + i);
    flush(w, start + i * 60000, true);
  }
  const d = await r.run('replay', new URLSearchParams({ room, scene: ids[0] }));
  assert.equal(d.bins[0].online, 123);
  assert.equal(d.bins[0].onlineRank, 22);
  assert.equal(d.bins[1].likes, 1);
  assert.equal(d.events.filter((e) => e.group === 'lot').length, 1);
});
test('210 only registered automatic snapshots rotate', async (t) => {
  const { dir } = fixture(t),
    source = path.join(dir, 'archive.sqlite'),
    out = path.join(dir, 'snap');
  const { run, available } = require('../server/archive-tools.cjs'),
    job = { source, dir: out, action: 'backup' };
  const manual = await run(job);
  for (let i = 0; i < 4; i++) await run({ ...job, policy: { keepCount: 3 } });
  assert.equal(available(out).length, 4);
  assert.ok(fs.existsSync(path.join(out, manual.file)));
});
test('210 notes, bookmark scope, tags and offline union', (t) => {
  const { a, ids, start, p } = fixture(t),
    { handle } = require('../server/annotations.cjs'),
    one = p({ scene: ids[0] });
  handle(a, 'scene-meta', 'PUT', one, { tags: ['歌回', '歌回'], note: '笔记' });
  assert.deepEqual(handle(a, 'scene-tags', 'GET', p()).tags, ['歌回']);
  const { id } = handle(a, 'bookmarks', 'POST', one, { at: start, label: '开始' });
  assert.throws(() => handle(a, 'bookmarks', 'DELETE', p({ scene: ids[1] }), { id }));
  assert.throws(() => handle(a, 'bookmarks', 'POST', one, { at: start - 1, label: '越界' }));
  const src = fs.readFileSync(path.join(__dirname, '../web/app.mjs'), 'utf8');
  const time = Function(
    src.slice(src.indexOf('function cueTime'), src.indexOf('function cues()')) + ';return cueTime',
  )();
  assert.equal(
    time(
      {
        from: 0,
        offline: [
          [1000, 2000],
          [3000, 5000],
        ],
      },
      4000,
      true,
    ),
    '00:00:02',
  );
});

test('210 FTS scan parity and incremental mutations', async (t) => {
  const { a, file, room, p } = fixture(t);
  const q = new (require('../server/query.cjs').Queries)(a);
  const find = (x, f = {}) => q.page('chats', p({ advanced: 1, q: x, ...f }));
  const search = require('../server/search.cjs');
  assert.equal(find('蓝莓派').searchEngine, 'scan');
  await search.build(file);
  assert.equal(find('蓝莓派').searchEngine, 'fts5');
  assert.equal(find('蓝莓派 -不存在 | "不会命中"').items.length, 2);
  assert.equal(find('蓝莓').searchEngine, 'scan');
  assert.equal(find('蓝莓派', { emoji: '1' }).items.length, 2);
  assert.throws(() => find('"错误'));
  a.run("UPDATE chats SET text='另一条弹幕' WHERE room=?", room);
  assert.equal(find('蓝莓派').items.length, 0);
  assert.equal(find('另一条').items.length, 2);
  a.run('DELETE FROM chats WHERE room=?', room);
  assert.equal(find('另一条').items.length, 0);
  a.run("INSERT INTO chats VALUES('zz',?,'scene',123,'22','user','新增测试',0,'{}')", room);
  assert.equal(find('新增测试').items.length, 1);
  search.detach(a.db);
  assert.equal(find('新增测试').searchEngine, 'scan');
});
test('210 lifecycle uses complete cached scene counts', async (t) => {
  const { r, p } = fixture(t),
    params = p({ q: '蓝莓', type: 'emoji', granularity: 'month' });
  let d = await r.run('term-trend', params);
  for (let i = 0; d.pending && i < 60; i++) {
    await new Promise((ok) => setTimeout(ok, 60));
    d = await r.run('term-trend', params);
  }
  assert.equal(d.pending, 0);
  assert.equal(d.series[0].total, 2);
  assert.equal(d.series[0].points[0].perMille, 1000);
  await assert.rejects(r.run('term-trend', p({ q: '1,2,3,4,5,6' })));
});

test('210 review fixes: metrics bucket index, late-chat bookmark, whitespace export and UI guards', async (t) => {
  const { a, dir, room, ids, start, p } = fixture(t);
  const { peaks } = require('../server/telemetry.cjs');
  const { handle } = require('../server/annotations.cjs');
  const { createApp } = require('../server/main.cjs');

  // 1. scene_metrics peaks filter by bucketAt and use covering index
  a.run('INSERT INTO scene_metrics VALUES(?,?,?,?,?,?,?,?)', room, ids[0], start, 500, 120, 30, 10, start + 86400000);
  const plan = a.rows(
    'EXPLAIN QUERY PLAN SELECT max(online) peakOnline,max(onlineRank) peakRank,max(watched) peakWatched FROM scene_metrics WHERE room=? AND bucketAt>=? AND bucketAt<?',
    room,
    start,
    start + 60000,
  ).map((x) => x.detail).join(' ');
  assert.match(plan, /scene_metrics_room_bucket/);
  assert.equal(peaks(a, room, 12, null, start, start + 60000).peakOnline, 120);
  assert.equal(peaks(a, room, 12, null, start + 86400000, start + 86460000).peakOnline, null);

  // 2. Late post-end chat in the same scene can be bookmarked; beyond last event still rejected
  const lateTime = start + 305000;
  const latePayload = JSON.stringify({ key: 'late-1', room, sceneId: ids[0], time: lateTime, uid: '701', user: '用户', text: '下播晚安', guardLevel: 0 });
  a.run("INSERT INTO chats VALUES('late-1',?,?,?,?,?,?,0,?)", room, ids[0], lateTime, '701', '用户', '下播晚安', latePayload);
  const req = p({ scene: ids[0] });
  const { id } = handle(a, 'bookmarks', 'POST', req, { at: lateTime, label: '晚安弹幕' });
  assert.ok(id);
  assert.throws(() => handle(a, 'bookmarks', 'POST', req, { at: lateTime + 1, label: '超界' }));

  // 3. Whitespace-only advanced export matches /api/chats behavior (HTTP 200)
  const app = createApp({
    directory: dir,
    autostart: { status: async () => ({}), reconcile: async () => {} },
    bilibili: { initialize: async () => {}, status: () => ({}) },
  });
  const base = await app.start(0);
  try {
    const res = await fetch(base + '/api/export?type=chats&advanced=1&room=' + room + '&q=%20%20', {
      headers: { 'X-Toolbox-Token': app.token },
    });
    assert.equal(res.status, 200);
    const csv = await res.text();
    assert.ok(csv.includes('下播晚安'));
  } finally {
    app.close();
  }

  // 4. Frontend guards (keeping legacy v166/v200 static contracts intact)
  const appSrc = fs.readFileSync(path.join(__dirname, '../web/app.mjs'), 'utf8');
  assert.ok(appSrc.includes("archiveFilters(type === 'chats' ? 'chats' : null)"));
  assert.ok(appSrc.includes('const editable=state.local&&!state.preview'));
  assert.ok(appSrc.includes('if(state.preview)$(\'manage-scene\').hidden=true;'));
  assert.ok(appSrc.includes("invalid:'状态异常，需重建'"));
});

test('210 UI polish: arbitrary text trend (scan & FTS5), room covers, and UI controls', async (t) => {
  const { a, r, file, room, ids, start, p } = fixture(t);
  const { build } = require('../server/search.cjs');
  // Insert an arbitrary phrase that Intl.Segmenter splits into discarded single chars
  const phraseTime = start + 15000;
  const payload = JSON.stringify({ key: 'phrase-1', room, sceneId: ids[0], time: phraseTime, uid: '701', user: '用户', text: '你活了哈哈', guardLevel: 0 });
  a.run("INSERT INTO chats VALUES('phrase-1',?,?,?,?,?,?,0,?)", room, ids[0], phraseTime, '701', '用户', '你活了哈哈', payload);

  // Word mode does not contain '你活了', while text mode finds it immediately (scan)
  const wordRes = await r.run('term-trend', p({ type: 'word', q: '你活了', granularity: 'scene' }));
  assert.equal(wordRes.series[0].total, 0);
  const textScan = await r.run('term-trend', p({ type: 'text', q: '你活了', granularity: 'scene' }));
  assert.equal(textScan.pending, 0);
  assert.equal(textScan.searchEngine, 'scan');
  assert.equal(textScan.series[0].total, 1);
  assert.equal(textScan.series[0].first.at, phraseTime);
  assert.equal(textScan.series[0].peak.q, '你活了');

  // After FTS5 build, text mode uses FTS5 for >=3-char phrase with identical results
  await build(file);
  const textFts = await r.run('term-trend', p({ type: 'text', q: '你活了', granularity: 'scene' }));
  assert.equal(textFts.searchEngine, 'fts5');
  assert.equal(textFts.series[0].total, 1);

  // Room cover persistence without breaking monitored_rooms schema
  a.watch({ room, entered: room, uid: '100', anchorName: '主播A', title: '测试', cover: 'https://i0.hdslb.com/bfs/live/demo.jpg' });
  assert.equal(a.coverOf(room), 'https://i0.hdslb.com/bfs/live/demo.jpg');

  // UI assertions: renamed tab, no native datalist on trend/tags, switch-right on wall-only
  const html = fs.readFileSync(path.join(__dirname, '../web/index.html'), 'utf8');
  assert.ok(html.includes('>词频趋势</button>'));
  assert.ok(!html.includes('<datalist'));
  assert.match(html, /<span>仅看开播中<\/span><input id="wall-only"/);
  assert.ok(html.includes('<option value="text">任意文本</option>'));
});

test('210 reader abort & history cancellation prevent socket starvation', async (t) => {
  const { r, p } = fixture(t);

  // Pre-aborted signal rejects immediately without spawning or queuing work
  const pre = new AbortController();
  pre.abort();
  await assert.rejects(() => r.run('calendar', p({ month: '2026-12' }), pre.signal), err => err.code === 'ABORT_ERR');

  // Aborting an active and a queued interactive job cleanly recovers the lane
  const ac1 = new AbortController();
  const ac2 = new AbortController();
  const p1 = r.run('stats', p({}), ac1.signal);
  const p2 = r.run('calendar', p({ month: '2026-12' }), ac2.signal);
  ac2.abort();
  ac1.abort();
  await assert.rejects(() => p2, err => err.code === 'ABORT_ERR');
  await assert.rejects(() => p1, err => err.code === 'ABORT_ERR');

  // Lane remains healthy immediately after cancellation
  const cal = await r.run('calendar', p({ month: '2026-12' }));
  assert.ok(Array.isArray(cal.days) && cal.days.length === 31);

  // Frontend guards: history requests abort on tab leave & auto-pick room/scene
  const appSrc = fs.readFileSync(path.join(__dirname, '../web/app.mjs'), 'utf8');
  assert.ok(appSrc.includes("if(tab!=='history')stopHistory();"));
  assert.ok(appSrc.includes("if(tab!=='live'){cancelLive();"));
  assert.ok(appSrc.includes('void loadScenes(true).catch(fail);'));
});
