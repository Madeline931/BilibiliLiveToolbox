'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { fixture } = require('./next-fixture.cjs');
const { createApp } = require('../server/main.cjs');
const { build } = require('../server/search.cjs');

test('text trend, history and CSV share the same literal message filter before and after indexing', async t => {
  const { a, file, room, ids, start, dir, p } = fixture(t);
  const scene = ids[0];
  const phrases = ['蓝莓 派对', '派对 欢迎 蓝莓', '蓝莓 派对！', 'A|B "OR" -x', 'OR', '他说"你好', '纯文本'];
  const chats = phrases.map((text, i) => ({
    room, sceneId: scene, text, user: i === 6 ? '蓝莓 派对' : '甲', uid: '90123',
    time: start + 1000 + i, key: room + ':dmid:literal' + i,
  }));
  assert.deepEqual(a.push({ chats }).rejected, []);
  const app = createApp({
    directory: dir,
    autostart: { status: async () => ({}), reconcile: async () => {} },
    bilibili: { initialize: async () => {}, status: () => ({}) },
  });
  const base = await app.start(0);
  const request = (route, params) => fetch(base + '/api/' + route + '?' + params, {
    headers: { 'X-Toolbox-Token': app.token },
  });
  try {
    for (const indexed of [false, true]) {
      if (indexed) await build(file);
      for (const [q, n] of [['蓝莓 派对', 2], ['A|B "OR" -x', 1], ['OR', 2], ['他说"你好', 1], ['90123', 0]]) {
        const trend = await (await request('term-trend', p({ type: 'text', q }))).json();
        assert.equal(trend.series[0].total, n);
        const params = p({ scene, advanced: 1, literal: 1, q, limit: 1 });
        const result = await (await request('chats', params)).json();
        assert.equal(result.searchEngine, indexed && [...q].length >= 3 ? 'fts5' : 'scan');
        const rows = [...result.items];
        if (result.next) {
          params.set('before', result.next[0]);
          params.set('beforeKey', result.next[1]);
          rows.push(...(await (await request('chats', params)).json()).items);
        }
        assert.deepEqual(rows.map(x => x.text), phrases.filter(s => s.includes(q)).reverse());
        const csv = await request('export', p({ type: 'chats', scene, advanced: 1, literal: 1, q }));
        assert.equal(csv.status, 200);
        const lines = (await csv.text()).trim().split(/\r?\n/);
        assert.equal(lines.length, n + 1);
        if (q === '蓝莓 派对') assert.ok(lines.every(l => !l.includes('派对 欢迎 蓝莓')));
      }
      const advanced = await (await request('chats', p({ scene, advanced: 1, q: '蓝莓 派对' }))).json();
      assert.ok(advanced.items.some(x => x.text === '派对 欢迎 蓝莓'));
    }
    for (const q of ['z'.repeat(201), 'x\0y']) {
      for (const route of ['chats', 'export']) {
        const res = await request(route, p({ scene, advanced: 1, literal: 1, type: 'chats', q }));
        assert.equal(res.status, 400);
      }
    }
  } finally {
    app.close();
  }
});
