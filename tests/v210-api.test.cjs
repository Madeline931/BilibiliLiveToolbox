'use strict';
const test = require('node:test'),
  assert = require('node:assert/strict'),
  http = require('node:http');
const { fixture } = require('./next-fixture.cjs'),
  { createApp } = require('../server/main.cjs');
for (const preview of [false, true])
  test('210 permissions through HTTP preview=' + preview, async (t) => {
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
        ['search-index', 'POST', {}],
        ['storage', 'POST', { action: 'schedule', hours: 24 }],
      ];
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
                headers: { ...headers, Host: addr.host },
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
test('210 whole scene and room cleanup with incremental FTS', async (t) => {
  const { a, room, file, ids, start } = fixture(t);
  await require('../server/search.cjs').build(file);
  for (const id of ids) {
    a.run("INSERT INTO scene_annotations VALUES(?,?,'[]','',0)", room, id);
    a.run('INSERT INTO scene_metrics VALUES(?,?,0,1,1,1,1,0)', room, id);
    a.run("INSERT INTO scene_bookmarks VALUES(?,?,?,0,'','','',0,0)", id, room, id);
  }
  for (const scope of ['scene', 'room']) {
    const spec = { scope, kind: 'all', room, sceneId: ids[0] };
    a.deleteHistory(spec, a.previewDeletion(spec).counts);
    for (const table of ['scene_annotations', 'scene_metrics', 'scene_bookmarks', 'chat_fts'])
      assert.equal(a.one('SELECT count(*) n FROM ' + table).n, scope === 'room' ? 0 : 1);
  }
});
test('210 authenticated WSS event routing, flush and block cap', (t) => {
  const { a, room, start, ids } = fixture(t),
    { RoomWorker } = require('../server/collector.cjs');
  const w = Object.assign(Object.create(RoomWorker.prototype), {
    scene: { id: ids[0], startedAt: start },
    room,
    authenticated: true,
    live: true,
    owner: { now: () => start + 100, archive: a },
    queue: [],
  });
  for (const cmd of [
    'WATCHED_CHANGE',
    'PK_BATTLE_START',
    'PK_BATTLE_START_NEW',
    'PK_BATTLE_END',
    'ANCHOR_LOT_AWARD',
  ])
    w.event({ cmd, data: { num: 120, pk_id: 100 } });
  for (let uid = 1; uid <= 65; uid++) w.event({ cmd: 'ROOM_BLOCK_MSG', data: { uid } });
  w.flush({ force: true });
  assert.equal(a.one('SELECT watched FROM scene_metrics').watched, 120);
  assert.equal(a.one("SELECT count(*) n FROM scene_events WHERE type='ROOM_BLOCK_MSG'").n, 20);
  assert.equal(a.one("SELECT count(*) n FROM scene_events WHERE type LIKE 'PK_%'").n, 2);
});
test('210 export schema and literal Markdown', async () => {
  const { model, markdown } = await import('../web/export.mjs');
  const d = model('period', '12', { wordRank: [{ word: 'a|b', count: 1 }], chats: 1, trend: [] });
  assert.equal(d.version, require('../package.json').version);
  assert.equal(d.scope.kind, 'period');
  assert.ok(markdown(d).includes('a\\|b'));
});
