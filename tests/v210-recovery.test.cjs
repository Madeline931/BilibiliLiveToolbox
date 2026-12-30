'use strict';
const test = require('node:test'),
  assert = require('node:assert/strict'),
  path = require('node:path'),
  fs = require('node:fs');
const { fixture } = require('./next-fixture.cjs'),
  search = require('../server/search.cjs');
test('210 interrupted index remains readable, resumes after concurrent edits and an insert', async (t) => {
  const { a, file, room, ids, p } = fixture(t);
  a.db
    .prepare(
      "WITH RECURSIVE seq(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM seq WHERE i<5100) INSERT INTO chats SELECT 'b'||i,?, ?,i,'1','人','模拟检索',0,json_object('key','b'||i,'time',i,'text','模拟检索') FROM seq",
    )
    .run(room, ids[0]);
  await assert.rejects(
    search.build(file, () => {
      throw Error('pause');
    }),
    /pause/,
  );
  assert.equal(search.status(a.db).covered, 5000);
  const q = new (require('../server/query.cjs').Queries)(a);
  const find = (term) => q.page('chats', p({ advanced: 1, q: term }));
  assert.equal(find('模拟检索').searchEngine, 'scan');
  a.run("DELETE FROM chats WHERE key IN ('b1','b5100')");
  a.run("UPDATE chats SET text='修改旧值' WHERE key='b2'");
  a.run("INSERT INTO chats VALUES('new',?,?,100,'1','人','追加记录',0,'{}')", room, ids[0]);
  await search.build(file);
  assert.equal(search.status(a.db).covered, a.one('SELECT count(*) n FROM chats').n);
  assert.equal(find('修改旧值').items.length, 1);
  assert.equal(find('追加记录').items.length, 1);
  assert.equal(find('模拟检索').searchEngine, 'fts5');
  a.run("DELETE FROM chats WHERE key='b2'");
  assert.equal(search.status(a.db).covered, a.one('SELECT count(*) n FROM chats').n);
});
test('210 migration and vacuum preserve rowid lookup, notes and exact index hits', async (t) => {
  const { a, file, room, dir, ids } = fixture(t);
  const { Archive } = require('../server/db.cjs');
  a.db.exec('DROP TABLE scene_annotations;DROP TABLE scene_bookmarks;DROP TABLE scene_metrics');
  for (let i = 0; i < 2; i++) new Archive(file).close();
  assert.equal(search.status(a.db).state, 'idle');
  a.run('DELETE FROM chats WHERE rowid=1');
  a.run("INSERT INTO scene_annotations VALUES(?,?,'[]','note',1)", room, ids[1]);
  await search.build(file);
  const dest = path.join(dir, 'moved');
  const store = require('../server/storage.cjs').storage(dir);
  store.plan({ action: 'move', confirm: true, target: dest });
  assert.equal(store.activate(), dest);
  const b = new Archive(path.join(dest, 'archive.sqlite'));
  try {
    assert.equal(b.one('SELECT note FROM scene_annotations').note, 'note');
    assert.equal(
      b.one(
        "SELECT count(*) n FROM chats WHERE rowid IN (SELECT rowid FROM chat_fts WHERE chat_fts MATCH '蓝莓派')",
      ).n,
      1,
    );
  } finally {
    b.close();
  }
});
test('210 quota rotation protects manual, unknown, latest and failed snapshots', async (t) => {
  const { file: source, dir } = fixture(t),
    out = path.join(dir, 'backups');
  const { run, available } = require('../server/archive-tools.cjs');
  const manual = await run({ source, dir: out, action: 'backup' });
  const job = { source, dir: out, action: 'backup', policy: { maxTotalGB: 0.000001, keepCount: 0 } };
  const first = await run(job),
    unknown = 'archive-auto-20260101-000000-abcdef123456.sqlite';
  fs.copyFileSync(path.join(out, manual.file), path.join(out, unknown));
  await assert.rejects(run({ ...job, source: path.join(dir, 'missing') }));
  assert.equal(available(out).length, 3);
  const last = await run(job);
  assert.deepEqual(last.retention.removed, [first.file]);
  assert.ok(last.retention.freed > 0);
  for (const f of [manual.file, last.file, unknown]) assert.ok(fs.existsSync(path.join(out, f)));
});
test('210 filters, regex errors and bounded evaluation do not kill interactive reader', async (t) => {
  const { a, r, p } = fixture(t);
  a.run("UPDATE chats SET guardLevel=2,payload=json_set(payload,'$.medalName','月亮','$.medalLevel',17)");
  const select = (data) =>
    r.run('chats', p({ advanced: 1, emoji: 1, medal: '月亮', guard: 2, level: 17, ...data }));
  assert.equal((await select({ regex: 1, q: '^蓝.派$' })).items.length, 2);
  assert.equal((await select({ level: 18 })).items.length, 0);
  await assert.rejects(select({ regex: 1, q: '[' }));
  await assert.rejects(select({ regex: 1, q: 'a'.repeat(81) }));
  a.run("UPDATE chats SET payload=json_set(payload,'$.text',?)", 'a'.repeat(500) + '!');
  await assert.rejects(select({ regex: 1, q: '^(a+)+$' }), /预算/);
  assert.equal((await select({ q: '蓝莓派' })).items.length, 2);
});
test('210 wall rates over 60 and 300 seconds, peak reports, missing denominator', async (t) => {
  const { a, r, p, ids, room, start } = fixture(t),
    { wall } = require('../server/live-window.cjs');
  t.mock.method(Date, 'now', () => start + 1000);
  const sample = wall(a, new URLSearchParams({ [room]: ids[0] }))[room];
  assert.equal(sample.minute, 1);
  assert.equal(sample.five, 0.2);
  assert.equal(sample.yuan, 12.34);
  a.run('INSERT INTO scene_metrics VALUES(?,?,?,10,2,1,3,?)', room, ids[0], start, start);
  const args = p();
  for (const id of ids) args.append('id', id);
  const { rows } = await r.run('compare', args);
  assert.equal(rows[0].interactionRate, 0.5);
  assert.equal(rows[1].interactionRate, null);
});
