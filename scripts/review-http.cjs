'use strict';
const fs = require('node:fs'),
  os = require('node:os'),
  path = require('node:path'),
  assert = require('node:assert/strict');
const { DatabaseSync, backup } = require('node:sqlite');
const { createApp } = require('../server/main.cjs'),
  { RoomWorker } = require('../server/collector.cjs');
const { monitorEventLoopDelay } = require('node:perf_hooks');
async function run() {
  const tmp = fs.realpathSync(os.tmpdir()),
    file = fs.realpathSync(process.argv[2]);
  assert.equal(file, path.join(tmp, 'synthetic-200.sqlite'));
  const input = new DatabaseSync(file, { readOnly: true });
  const dir = fs.mkdtempSync(path.join(tmp, 'http-review-'));
  let app, w, timer;
  const delay = monitorEventLoopDelay({ resolution: 10 });
  try {
    try {
      assert.equal(input.prepare('SELECT count(*) n FROM monitored_rooms').get().n, 0);
      assert.equal(
        input.prepare("SELECT count(*) n FROM chats WHERE room='984567'").get().n + 2294148,
        input.prepare('SELECT count(*) n FROM chats').get().n,
      );
      await backup(input, path.join(dir, 'archive.sqlite'), { rate: 4096 });
    } finally {
      input.close();
    }
    app = createApp({
      directory: dir,
      autostart: { status: async () => ({}), reconcile: async () => {} },
      bilibili: { initialize: async () => {}, status: () => ({}) },
    });
    const url = await app.start(0),
      room = '951024';
    const get = async (route) => {
      const res = await fetch(url + '/api/' + route, { headers: { 'X-Toolbox-Token': app.token } });
      assert.ok(res.ok, route + ' ' + res.status);
      return res.json();
    };
    w = new RoomWorker(app.rooms, { room });
    w.live = true;
    w.authenticated = true;
    const n = performance.now.bind(performance),
      start = n(),
      ms = [],
      responses = [];
    let sent = 0;
    delay.enable();
    timer = setInterval(() => {
      for (let i = 0; i < 10; i++)
        w.event({
          cmd: 'DANMU_MSG',
          dmid: String(++sent),
          info: [[0, 0, 0, 0, Date.now()], '并发采集验收' + sent, [701, '演示']],
        });
      const t = n();
      responses.push(
        get('health').then((s) => {
          assert.equal(s.ready, true);
          ms.push(n() - t);
        }),
      );
    }, 100);
    const ids = async (advanced) => {
      const begin = n(),
        d = await get(
          'chats?' + new URLSearchParams({ room: '200000', q: '测试弹幕29999', limit: 100, advanced }),
        );
      console.log(JSON.stringify({ engine: d.searchEngine, hits: d.items.length, timeMs: n() - begin }));
      assert.equal(d.items.length, 38);
      return d.items.map((x) => x.key);
    };
    for (let i = 0; i < 3; i++) assert.deepEqual(await ids(0), await ids(1));
    clearInterval(timer);
    await Promise.all(responses);
    w.flush({ force: true });
    delay.disable();
    const { spillPath, ...health } = w.status().writeHealth;
    ms.sort((a, b) => a - b);
    console.log(
      JSON.stringify({
        elapsed: n() - start,
        sent,
        health,
        probes: ms.length,
        p50: ms[Math.floor(ms.length * 0.5)],
        p95: ms[Math.floor(ms.length * 0.95)],
        max: ms.at(-1),
        eventLoopP95Ms: delay.percentile(95) / 1e6,
        eventLoopMaxMs: delay.max / 1e6,
      }),
    );
    assert.ok(sent >= 10);
    for (const k of ['pending', 'spilled', 'rejected', 'dropped', 'failures', 'backoffUntil'])
      assert.equal(health[k], 0);
    assert.equal(app.archive.one('SELECT count(*) n FROM chats WHERE room=?', room).n, sent);
    assert.equal(
      app.archive.one("SELECT count(*) n FROM chat_fts WHERE chat_fts MATCH '并发采集验收'").n,
      sent,
    );
  } finally {
    delay.disable();
    clearInterval(timer);
    if (w) {
      w.authenticated = false;
      w.stop();
    }
    app?.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
