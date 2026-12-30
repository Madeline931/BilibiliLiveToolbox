'use strict';
const test = require('node:test'),
  assert = require('node:assert/strict'),
  fs = require('node:fs'),
  path = require('node:path');
const { fixture } = require('./next-fixture.cjs'),
  { Archive } = require('../server/db.cjs'),
  search = require('../server/search.cjs'),
  tools = require('../server/archive-tools.cjs');
const page = (a, p) => {
  const q = new (require('../server/query.cjs').Queries)(a);
  return (term, f = {}) => q.page('chats', p({ advanced: 1, q: term, ...f }));
};
for (const damage of [
  'DROP TRIGGER chat_edit',
  'DROP TABLE chat_fts',
  "UPDATE metadata SET value='{' WHERE key='search-v1'",
]) {
  test('preflight restart skips invalid index ' + damage, async (t) => {
    const { a, file, p, room } = fixture(t);
    await search.build(file);
    a.db.exec(damage);
    const b = new Archive(file);
    try {
      const find = page(b, p);
      assert.equal(find('蓝莓派').searchEngine, 'scan');
      b.run("INSERT INTO chats VALUES('extra',?,'s',9,'42','名字','恢复测试',0,'{}')", room);
      assert.equal(find('恢复测试').items.length, 1);
      await search.build(file);
      assert.equal(find('恢复测试').searchEngine, 'fts5');
      assert.equal(find('恢复测试').items.length, 1);
    } finally {
      b.close();
    }
  });
}
test('preflight literal, phrase, boolean, exclusions, names, emoji, filters and blank query', async (t) => {
  const { a, p, file, room } = fixture(t),
    find = page(a, p);
  a.run('DELETE FROM chats');
  const data = ['蓝莓派 直播', '蓝莓派🍇 A_B%', '看直播 蓝莓', '🍇🍇🍇 | -', 'Foo OR bar', 'foo? OR bar'];
  data.forEach((text, i) => {
    const row = {
      key: 'r' + i,
      text,
      time: i,
      user: i === 1 ? 'ABC同学' : '甲',
      uid: String(80911 + i),
      guardLevel: i,
      medalName: '蓝鲸',
      medalLevel: 20 + i,
      emojis: i === 1 ? [{ id: '77' }] : [],
    };
    a.run(
      'INSERT INTO chats VALUES(?,?,?,?,?,?,?,?,?)',
      row.key,
      room,
      's',
      i,
      row.uid,
      row.user,
      text,
      i,
      JSON.stringify(row),
    );
  });
  const all = [0, 1, 2, 3, 4, 5],
    cases = [
      ['', all],
      ['莓', [0, 1, 2]],
      ['蓝莓', [0, 1, 2]],
      ['蓝莓派 -直播', [1]],
      ['蓝莓派 直播', [0]],
      ['蓝莓派 OR 看直播', [0, 1, 2]],
      ['蓝莓派 | 看', [0, 1, 2]],
      ['"foo or bar"', [4]],
      ['"OR"', [4, 5]],
      ['-蓝莓', [3, 4, 5]],
      ['A_B%', [1]],
      ['🍇🍇🍇', [3]],
      ['" | -"', [3]],
      ['ABC同', [1]],
      ['80912', [1]],
      ['809', []],
      ['蓝莓派', [1], { guard: 1, emoji: 1, level: 21, medal: '蓝鲸' }],
      ['蓝莓派', [], { level: 22 }],
      ['蓝莓派', [0, 1], { advanced: 0 }],
      ['   ', all],
    ];
  for (const state of ['scan', 'fts5', 'rebuild']) {
    if (state !== 'scan') await search.build(file, undefined, true);
    for (const [q, want, f] of cases)
      assert.deepEqual(
        find(q, f)
          .items.map((x) => Number(x.key.slice(1)))
          .sort(),
        want,
        state + ' ' + JSON.stringify(q),
      );
    for (const q of ['|蓝', 'A |', '"', '-', '""']) assert.throws(() => find(q));
  }
});
test('preflight missing and late telemetry cannot fabricate or overwrite snapshots', (t) => {
  const { a, room, start, ids } = fixture(t),
    w = { room, scene: { id: ids[0], startedAt: start }, owner: { archive: a } };
  const { capture, flush } = require('../server/telemetry.cjs');
  const send = (num, ms) => capture(w, 'WATCHED_CHANGE', { data: { num } }, start + ms);
  send(12, 3000);
  send(11, 1000);
  send(undefined, 60000);
  send([], 61000);
  flush(w, start + 62000, true);
  assert.equal(w.pulse.values.watched, 12);
  assert.equal(a.one('select count(*) n from scene_metrics').n, 1);
  assert.equal(a.one('select watched from scene_metrics').watched, 12);
});
test('preflight do not write through a linked backup directory', async (t) => {
  const { dir, file } = fixture(t),
    target = path.join(dir, 'elsewhere'),
    link = path.join(dir, 'junction');
  fs.mkdirSync(target);
  fs.symlinkSync(target, link, 'junction');
  await assert.rejects(tools.snapshot(file, link));
  assert.deepEqual(fs.readdirSync(target), []);
});
test('preflight interruption before publication, exact count, replaced automatic and traversal', async (t) => {
  const { dir, file } = fixture(t),
    out = path.join(dir, 'snap'),
    job = { dir: out, source: file, action: 'backup', policy: { keepCount: 2 } };
  const one = await tools.run(job),
    two = await tools.run(job);
  assert.deepEqual(two.retention.removed, []);
  await assert.rejects(
    tools.run(job, (_, pct) => {
      if (pct === 100) throw Error('pause');
    }),
    /pause/,
  );
  assert.equal(tools.available(out).length, 2);
  assert.ok(!fs.readdirSync(out).some((x) => x.endsWith('.partial')));
  assert.throws(() => tools.select(out, '../' + one.file));
  const old = path.join(out, one.file);
  fs.renameSync(old, old + '.saved');
  fs.copyFileSync(old + '.saved', old);
  job.policy.keepCount = 1;
  const last = await tools.run(job);
  assert.deepEqual(last.retention.removed, [two.file]);
  assert.ok(fs.existsSync(old));
  assert.ok(fs.existsSync(path.join(out, last.file)));
});

test('preflight active note and bookmark persist, update, validation and delete', (t) => {
  const { a, file, p, ids, start } = fixture(t),
    { handle } = require('../server/annotations.cjs');
  const req = p({ scene: ids[0] }),
    label = '<b>仅文本</b>',
    note = '一\n二';
  handle(a, 'scene-meta', 'PUT', req, { tags: [' 测试 ', '测试'], note });
  const { id } = handle(a, 'bookmarks', 'POST', req, { label, at: start });
  const b = new Archive(file);
  try {
    const meta = handle(b, 'scene-meta', 'GET', req);
    assert.deepEqual(meta.tags, ['测试']);
    assert.equal(meta.note, note);
    assert.equal(handle(b, 'bookmarks', 'GET', req).items[0].label, label);
    handle(b, 'bookmarks', 'PUT', req, { id, at: start + 1000, label: '编辑' });
    assert.equal(handle(b, 'bookmarks', 'GET', req).items[0].label, '编辑');
    for (const at of [start - 1, start + 300001, NaN, Infinity, String(start)])
      assert.throws(() => handle(b, 'bookmarks', 'POST', req, { label, at }));
    for (const tags of [[null], [''], ['a'.repeat(41)], Array(33).fill('t')])
      assert.throws(() => handle(b, 'scene-meta', 'PUT', req, { tags }));
    assert.throws(() => handle(b, 'bookmarks', 'DELETE', p({ scene: ids[1] }), { id }));
    handle(b, 'bookmarks', 'DELETE', req, { id });
    assert.equal(handle(b, 'bookmarks', 'GET', req).items.length, 0);
  } finally {
    b.close();
  }
});
test('preflight trend cache hit, ratios, granularity and drill-down', async (t) => {
  const { a, r, p, start, ids } = fixture(t);
  const params = p({ type: 'emoji', q: '蓝莓,不存在' });
  let d;
  for (let i = 0; i < 60; i++) {
    d = await r.run('term-trend', params);
    if (!d.pending) break;
    await new Promise((resolve) => setTimeout(resolve, 70));
  }
  assert.equal(d.pending, 0);
  assert.equal(d.series[0].first.at, start + 100);
  assert.equal(d.series[1].total, 0);
  assert.equal(d.series[1].peak, null);
  for (const unit of ['scene', 'day', 'week', 'month']) {
    params.set('granularity', unit);
    const x = await r.run('term-trend', params);
    assert.equal(x.pending, 0);
    assert.equal(x.series[0].total, 2);
    assert.ok(x.series[0].points.every((s) => s.perMille === 1000));
    const { rank, id } = x.series[0].points[0].scene;
    assert.equal(id, ids[0]);
    assert.equal((await r.run('chats', p({ scene: id, rank }))).items.length, 1);
  }
  await assert.rejects(r.run('term-trend', p({ q: '1,2,3,4,5,6' })));
});
const http = require('node:http'),
  { createApp } = require('../server/main.cjs');
for (const preview of [false, true])
  test('preflight write matrix preview=' + preview, async (t) => {
    const { dir, ids, room } = fixture(t);
    const app = createApp({
      directory: dir,
      preview,
      networkInterfaces: () => ({ test: [{ family: 'IPv4', internal: false, address: '192.0.2.9' }] }),
      autostart: { status: async () => ({}), reconcile: async () => {} },
      bilibili: { initialize: async () => {}, status: () => ({}) },
    });
    const base = await app.start(0),
      token = app.token;
    const headers = { 'X-Toolbox-Token': token, 'Content-Type': 'application/json' };
    const request = (route, method, body) =>
      fetch(base + '/api/' + route, { method, headers, body: body && JSON.stringify(body) });
    try {
      const meta = 'scene-meta?room=' + room + '&scene=' + ids[0];
      assert.equal((await fetch(base + '/api/' + meta, { method: 'PUT', body: '{}' })).status, 401);
      assert.equal((await request(meta, 'GET')).status, 200);
      const writes = [
        [meta, 'PUT', { tags: ['歌回'] }],
        ['bookmarks?room=' + room + '&scene=' + ids[0], 'POST', {}],
        ['bookmarks?room=' + room + '&scene=' + ids[0], 'PUT', {}],
        ['bookmarks?room=' + room + '&scene=' + ids[0] + '&id=absent', 'DELETE', {}],
        ['search-index', 'POST', {}],
        ['storage', 'POST', { action: 'schedule', hours: 24 }],
      ];
      for (const [path, method] of writes) {
        for (const [h, expected] of [
          [{}, 401],
          [{ 'X-Toolbox-Token': 'invalid' }, 401],
          [{ ...headers, Origin: 'https://example.invalid' }, 403],
          [{ ...headers, Origin: 'null' }, 403],
        ]) {
          assert.equal(
            (await fetch(base + '/api/' + path, { headers: h, method, body: '{}' })).status,
            expected,
            path + ' ' + method,
          );
        }
      }
      if (preview) {
        for (const args of writes) assert.equal((await request(...args)).status, 403);
      } else {
        assert.equal((await request(...writes[0])).status, 200);
        const listen = http.Server.prototype.listen;
        const patch = t.mock.method(http.Server.prototype, 'listen', function (port, host, cb) {
          return listen.call(this, 0, '127.0.0.1', () => {
            peer = this.address().port;
            cb();
          });
        });
        let peer;
        const net = await (await request('network', 'POST', { enabled: true })).json();
        patch.mock.restore();
        const addr = new URL(net.addresses[0]);
        for (const [path, method] of writes) {
          const status = await new Promise((resolve, reject) => {
            const req = http.request(
              {
                hostname: '127.0.0.1',
                port: peer,
                path: '/api/' + path,
                method,
                headers: { ...headers, Host: addr.host, 'Content-Length': '2' },
              },
              (res) => {
                res.resume();
                resolve(res.statusCode);
              },
            );
            req.on('error', reject);
            req.end('{}');
          });
          assert.equal(status, 403);
        }
      }
    } finally {
      app.close();
    }
  });

test('preflight linked rooms preserve newest overlapping metrics and complementary fields', (t) => {
  const { a, room, start, ids } = fixture(t),
    alias = '553',
    short = alias + ':' + start;
  a.run('INSERT INTO scene_metrics VALUES(?,?,?,10,2,NULL,NULL,?)', room, ids[0], start, start + 50);
  a.run('INSERT INTO scene_metrics VALUES(?,?,?,30,NULL,17,40,?)', alias, short, start, start + 100);
  a.atomic(() => a.addAlias(alias, room));
  const m = a.one('select * from scene_metrics where room=?', room);
  assert.deepEqual([m.watched, m.online, m.onlineRank, m.likeCount], [30, 2, 17, 40]);
});
test('preflight WSS disconnect, PREPARING, delta and PK outcome', async (t) => {
  const { a, r, p, ids, room, start } = fixture(t),
    { RoomWorker } = require('../server/collector.cjs');
  let now = start + 300;
  const w = Object.assign(Object.create(RoomWorker.prototype), {
    scene: { id: ids[0], room, startedAt: start },
    entry: { room },
    room,
    authenticated: true,
    live: true,
    controller: new AbortController(),
    owner: { now: () => now, archive: a, change() {}, clearTimeout() {} },
    queue: [],
    coveredFrom: 0,
    lastFrame: now,
  });
  w.event({ cmd: 'LIKE_INFO_V3_UPDATE', data: { click_count: 50 } });
  w.authenticated = false;
  w.flush();
  assert.equal(a.one('SELECT likeCount FROM scene_metrics').likeCount, 50);
  now += 60000;
  w.authenticated = true;
  w.event({ cmd: 'LIKE_INFO_V3_UPDATE', data: { click_count: 53 } });
  const pk = {
    cmd: 'PK_BATTLE_END',
    data: {
      pk_id: 404,
      init_info: { room_id: room, votes: 30 },
      match_info: { room_id: '1211', votes: 28, uname: '对手' },
    },
  };
  w.event(pk);
  w.event(pk);
  w.event({ cmd: 'PREPARING' });
  w.flush();
  const d = await r.run('replay', p({ scene: ids[0] }));
  assert.equal(d.bins[1].likes, 3);
  const events = d.events.filter((e) => e.type === pk.cmd);
  assert.equal(events.length, 1);
  assert.match(events[0].detail, /对手.*胜.*分差 2/);
});

test('preflight automatic backup, rehearse, failed restore, successful restore and incremental FTS', async (t) => {
  const { a, file, dir, p, room, start, ids } = fixture(t);
  const { storage } = require('../server/storage.cjs');
  const store = storage(dir),
    backup = path.join(dir, 'archive-backups'),
    target = path.join(dir, 'restored');
  a.run("INSERT INTO scene_annotations VALUES(?,?,'[]','备份文本',1)", room, ids[0]);
  a.run("INSERT INTO scene_bookmarks VALUES('one',?,?,?,'书签','其他','',1,1)", room, ids[0], start);
  a.run('INSERT INTO scene_metrics VALUES(?,?,?,10,2,3,4,?)', room, ids[0], start, start);
  await search.build(file);
  const snap = await tools.run({ dir: backup, source: file, action: 'backup', policy: { keepCount: 3 } });
  const saved = tools.select(backup, snap.file);
  tools.review(saved, true);
  const plan = { action: 'restore', confirm: true, target, file: snap.file };
  a.run('DELETE FROM chats WHERE room=?', room);
  store.plan(plan);
  assert.equal(
    store.activate((step) => {
      if (step === 'verify') throw Error('interrupt');
    }),
    dir,
  );
  assert.ok(!fs.existsSync(target));
  assert.equal(a.one('select count(*) n from chats').n, 0);
  assert.equal(tools.review(saved, false).integrity, 'ok');
  store.plan(plan);
  assert.equal(storage(dir).activate(), target);
  const b = new Archive(path.join(target, 'archive.sqlite'));
  try {
    const find = page(b, p);
    assert.equal(find('蓝莓派').searchEngine, 'fts5');
    assert.equal(find('蓝莓派').items.length, 2);
    assert.equal(b.one('select note from scene_annotations').note, '备份文本');
    assert.equal(b.one('select label from scene_bookmarks').label, '书签');
    assert.equal(b.one('select online from scene_metrics').online, 2);
    b.run('DELETE FROM chats WHERE sceneId=?', ids[0]);
    assert.equal(find('蓝莓派').items.length, 1);
    assert.equal(search.status(b.db).covered, 1);
  } finally {
    b.close();
  }
});
test('preflight cached trend avoids any raw chat statement', async (t) => {
  const { a, p, room, ids } = fixture(t),
    q = new (require('../server/query.cjs').Queries)(a);
  const { trend } = require('../server/trend.cjs'),
    params = p({ type: 'emoji', q: '蓝莓' });
  const computed = trend(q, params, true);
  const sql = a.sql.bind(a);
  t.mock.method(a, 'sql', (text, ...args) => {
    if (/\bfrom\s+chats\b/i.test(text)) assert.fail('raw scan on warm trend: ' + text);
    return sql(text, ...args);
  });
  assert.deepEqual(trend(q, params), computed);
});
