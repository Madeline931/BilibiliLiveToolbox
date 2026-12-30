'use strict';
const os = require('node:os'),
  path = require('node:path'),
  fs = require('node:fs'),
  assert = require('node:assert/strict');
const { Archive } = require('../server/db.cjs'),
  { reader } = require('../server/reader.cjs'),
  { baseline, compare } = require('../server/archive-tools.cjs'),
  search = require('../server/search.cjs');
const file = fs.realpathSync(process.argv[2]);
assert.equal(file, path.join(fs.realpathSync(os.tmpdir()), 'synthetic-200.sqlite'));
const log = (o) => console.log(JSON.stringify(o)),
  now = () => performance.now();
function stats(ns) {
  ns.sort((a, b) => a - b);
  return {
    n: ns.length,
    p50: ns[Math.floor(ns.length * 0.5)],
    p95: ns[Math.floor(ns.length * 0.95)],
    max: ns.at(-1),
  };
}
async function review() {
  const raw = new (require('node:sqlite').DatabaseSync)(file, { readOnly: true });
  assert.equal(raw.prepare('SELECT count(*) n FROM chats').get().n, 2294148);
  log({
    platform: os.platform(),
    version: os.release(),
    node: process.version,
    sqlite: raw.prepare('select sqlite_version() v').get().v,
    cpu: os.cpus()[0].model,
    bytes: fs.statSync(file).size,
  });
  const original = baseline(raw);
  raw.close();
  log(original);
  let a, r;
  function open() {
    let t = now();
    a = new Archive(file);
    log({ openMs: now() - t, status: search.status(a.db) });
  }
  open();
  a.close();
  open();
  compare(original, baseline(a.db));
  log({ digest: 'matched' });
  const q = new URLSearchParams({ room: '200000', advanced: 1, q: '测试弹幕29999', limit: 100 });
  let keys;
  async function measure(engine, n) {
    const times = [];
    for (let i = 0; i < n; i++) {
      const t = now(),
        d = await r.run('chats', q);
      times.push(now() - t);
      assert.equal(d.searchEngine, engine);
      const ids = d.items.map((x) => x.key);
      keys ??= ids;
      assert.deepEqual(ids, keys);
      assert.ok(keys.length);
    }
    log({ engine, hits: keys.length, ms: stats(times) });
  }
  function job(interrupt) {
    return new Promise((resolve, reject) => {
      let killed = false,
        result;
      const c = require('node:child_process').fork(
        path.join(__dirname, '../server/main.cjs'),
        ['--archive-task'],
        { windowsHide: true, silent: true },
      );
      c.on('error', reject);
      c.on('exit', (code) => (killed || result ? resolve(result) : reject(Error('exit ' + code))));
      c.on('message', (m) => {
        if (m.error) reject(Error(m.error));
        else if (m.result) result = m.result;
        else if (interrupt && !killed && m.percent >= 2) {
          killed = c.kill();
          log({ interrupt: m.stage });
        }
      });
      c.send({ source: file, action: 'index', restart: interrupt });
    });
  }
  let timer;
  try {
    const first = now();
    await job(true);
    const elapsed = now() - first;
    a.close();
    open();
    a.close();
    open();
    assert.equal(search.status(a.db).state, 'building');
    r = reader(a, file, { autoWarm: false });
    await measure('scan', 4);
    const start = now(),
      writes = [],
      room = '984567',
      at = Date.now() - 300000;
    let i = 0,
      failed = 0;
    timer = setInterval(() => {
      const t = now();
      try {
        const b = a.push({
          chats: Array.from({ length: 10 }, () => ({
            room,
            user: '测试用户',
            uid: '301',
            key: room + ':dmid:review' + ++i,
            time: at + i * 3,
            text: '并发测试' + i,
          })),
        });
        failed += b.rejected.length;
      } catch (e) {
        failed += 10;
        log({ writeError: e.message });
      }
      writes.push(now() - t);
    }, 200);
    const task = job(false);
    await measure('scan', 3);
    const result = await task;
    clearInterval(timer);
    const ms = now() - start,
      covered = search.status(a.db).covered;
    log({
      interruptedMs: elapsed,
      resumeMs: ms,
      rowsPerSecond: 2294148000 / (elapsed + ms),
      result,
      covered,
      writeMs: stats(writes),
      submitted: i,
      failed,
      bytes: a.one('PRAGMA page_count').page_count * a.one('PRAGMA page_size').page_size,
    });
    assert.equal(failed, 0);
    assert.equal(covered, 2294148 + i);
    assert.equal(a.one("SELECT count(*) n FROM chat_fts WHERE chat_fts MATCH '并发测试'").n, i);
    await measure('fts5', 20);
    a.db.exec("INSERT INTO chat_fts(chat_fts) VALUES('integrity-check')");
    log({ integrity: 'ok' });
  } finally {
    clearInterval(timer);
    r?.close();
    a.close();
  }
}
review().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
