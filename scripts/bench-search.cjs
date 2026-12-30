'use strict';
const path = require('node:path'),
  os = require('node:os'),
  fs = require('node:fs'),
  assert = require('node:assert/strict');
const { Archive } = require('../server/db.cjs'),
  { reader } = require('../server/reader.cjs');
const file = fs.realpathSync(process.argv[2]);
if (
  !file.startsWith(fs.realpathSync(os.tmpdir()) + path.sep) ||
  path.basename(file) !== 'synthetic-200.sqlite'
)
  throw Error('仅限临时合成库');
async function run() {
  const started = performance.now(),
    a = new Archive(file),
    r = reader(a, file, { autoWarm: false });
  const metrics = { open: performance.now() - started, bytes: fs.statSync(file).size };
  try {
    assert.equal(a.one('SELECT count(*) n FROM chats').n, 2294148);
    const params = new URLSearchParams({ room: '200000', q: '测试弹幕29999', advanced: '1', limit: 100 });
    const time = async (key) => {
      const t = performance.now(),
        d = await r.run('chats', params);
      metrics[key] = performance.now() - t;
      metrics[key + 'Engine'] = d.searchEngine;
      return d.items.map((x) => x.key);
    };
    const expected = await time('scan'),
      before = performance.now();

    // Use the same SEA worker IPC with an explicit synthetic database path.
    const child = require('node:child_process').fork(
      path.join(__dirname, '../server/main.cjs'),
      ['--archive-task'],
      { windowsHide: true, silent: true },
    );
    const wait = [];
    let next = 0;
    const result = await new Promise((resolve, reject) => {
      child.on('error', reject);
      child.on('exit', (code) => reject(Error('worker exit ' + code)));
      child.on('message', (m) => {
        if (m.error) reject(Error(m.error));
        else if (m.result) resolve(m.result);
        else if (m.percent >= next) {
          const t = performance.now();
          a.atomic(() => a.run("INSERT OR REPLACE INTO metadata VALUES('bench','1')"));
          wait.push(performance.now() - t);
          console.log(m.stage);
          next += 10;
        }
      });
      child.send({ source: file, action: 'index', restart: true });
    });
    metrics.build = performance.now() - before;
    metrics.maxWriteWait = Math.max(...wait);
    metrics.indexed = result.covered;
    assert.equal(result.covered, 2294148);
    assert.deepEqual(await time('indexedQuery'), expected);
    assert.equal(metrics.indexedQueryEngine, 'fts5');
    metrics.hits = expected.length;
    metrics.after = a.one('PRAGMA page_count').page_count * a.one('PRAGMA page_size').page_size;
    console.log(metrics);
  } finally {
    r.close();
    a.close();
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
