'use strict';
const { badInput, roomFor } = require('./analysis-common.cjs');
const { dateKey, day, zone } = require('./replay.cjs');
const { rollup } = require('./insights.cjs');
const search = require('./search.cjs');

function bucketLabel(unit, at, id) {
  if (unit === 'scene') return id;
  if (unit === 'week') return dateKey(at - ((new Date(at + zone).getUTCDay() + 6) % 7) * day);
  return dateKey(at).slice(0, unit === 'month' ? 7 : 10);
}

function textTrend(a, room, unit, terms, scenes) {
  const series = terms.map((term) => ({ term, total: 0, first: null, peak: null, points: [] }));
  if (!scenes.length) return { room, type: 'text', granularity: unit, series, pending: 0, searchEngine: 'scan' };
  const ready = search.status(a.db).state === 'ready';
  const sceneSet = new Set(scenes.map((s) => s.id));
  const totals = new Map();
  for (const r of a.rows(
    "SELECT sceneId,count(*) n FROM chats INDEXED BY chats_stats_idx WHERE room=? AND sceneId!='unassigned' GROUP BY sceneId",
    room,
  )) {
    if (sceneSet.has(r.sceneId)) totals.set(r.sceneId, r.n);
  }
  const ftsReady = ready && terms.every((t) => [...t].length >= 3);
  const hitMaps = terms.map((term) => {
    const map = new Map();
    const useFts = ready && [...term].length >= 3;
    let rows;
    if (useFts) {
      const match = '"' + term.replaceAll('"', '""') + '"';
      rows = a.rows(
        "SELECT sceneId,count(*) n,min(time) firstAt FROM chats WHERE room=? AND sceneId!='unassigned' AND rowid IN (SELECT rowid FROM chat_fts WHERE chat_fts MATCH ?) AND instr(lower(text),lower(?))>0 GROUP BY sceneId",
        room,
        match,
        term,
      );
    } else {
      rows = a.rows(
        "SELECT sceneId,count(*) n,min(time) firstAt FROM chats WHERE rowid IN (SELECT rowid FROM chats INDEXED BY chats_room_text_time WHERE room=? AND instr(lower(text),lower(?))>0) AND sceneId!='unassigned' GROUP BY sceneId",
        room,
        term,
      );
    }
    for (const r of rows) if (sceneSet.has(r.sceneId)) map.set(r.sceneId, r);
    return map;
  });

  for (const sc of scenes) {
    const at = sc.startedAt;
    const label = bucketLabel(unit, at, sc.id);
    const messages = totals.get(sc.id) || 0;
    for (let idx = 0; idx < series.length; idx++) {
      const s = series[idx];
      const hit = hitMaps[idx].get(sc.id);
      const n = hit?.n || 0;
      const time = hit?.firstAt ?? at;
      const row = { id: sc.id, at, count: n, q: s.term };
      if (n && (!s.first || time < s.first.at)) s.first = { ...row, at: time };
      if (n && (!s.peak || n > s.peak.count)) s.peak = row;
      s.total += n;
      let b = s.points.at(-1);
      if (!b || b.label !== label) {
        b = { label, count: 0, chats: 0, scene: row };
        s.points.push(b);
      }
      if (n > b.scene.count) b.scene = row;
      b.count += n;
      b.chats += messages;
      b.perMille = b.chats ? (b.count * 1000) / b.chats : null;
    }
  }
  return { room, type: 'text', granularity: unit, series, pending: 0, searchEngine: ftsReady ? 'fts5' : 'scan' };
}

function trend(q, p, fill = false) {
  const a = q.archive,
    room = roomFor(a, p),
    type = p.get('type') || 'word',
    unit = p.get('granularity') || 'scene';
  const terms = [
    ...new Set(
      p
        .getAll('q')
        .flatMap((x) => x.split(/[,，]/))
        .map((x) => x.trim())
        .filter(Boolean),
    ),
  ];
  const from = Number(p.get('from') || 0),
    to = Number(p.get('to') || 8640000000000000);
  if (
    !['word', 'text', 'emoji'].includes(type) ||
    !['scene', 'day', 'week', 'month'].includes(unit) ||
    !terms.length ||
    terms.length > 5 ||
    terms.some((x) => x.length > 200) ||
    !Number.isSafeInteger(from) ||
    !Number.isSafeInteger(to) ||
    from < 0 ||
    from >= to
  )
    throw badInput('请选择有效时间和1至5个词条');
  const scenes = a.rows(
    'SELECT room,id,startedAt,endedAt,revision FROM scenes WHERE room=? AND startedAt>=? AND startedAt<? ORDER BY startedAt,id',
    room,
    from,
    to,
  );
  if (type === 'text') return textTrend(a, room, unit, terms, scenes);
  q.dictionary();
  const series = terms.map((term) => ({ term, total: 0, first: null, peak: null, points: [] }));
  let pending = 0;
  for (const sc of scenes) {
    const d = rollup(q, sc, fill ? 'fill' : 'peek');
    if (!d) {
      pending++;
      continue;
    }
    const words = new Map(d.words),
      first = new Map(d.first),
      at = sc.startedAt;
    const label = bucketLabel(unit, at, sc.id);
    for (const s of series) {
      const t = s.term,
        emoji = type === 'emoji';
      const hits = emoji
        ? d.emotes.filter((e) => [e.key, e.name, e.rawName, e.fullName, e.id].includes(t))
        : [];
      const n = emoji ? hits.reduce((v, e) => v + e.count, 0) : words.get(t) || 0;
      const time = emoji ? Math.min(...hits.map((e) => first.get('e:' + e.key) ?? at)) : first.get('w:' + t);
      const row = { id: sc.id, at, count: n, rank: emoji ? 'e:' + (hits[0]?.key || t) : 'w:' + t };
      if (n && (!s.first || time < s.first.at)) s.first = { ...row, at: time ?? at };
      if (n && (!s.peak || n > s.peak.count)) s.peak = row;
      s.total += n;
      let b = s.points.at(-1);
      if (!b || b.label !== label) {
        b = { label, count: 0, chats: 0, scene: row };
        s.points.push(b);
      }
      if (n > b.scene.count) b.scene = row;
      b.count += n;
      b.chats += d.messages;
      b.perMille = b.chats ? (b.count * 1000) / b.chats : null;
    }
  }
  return { room, type, granularity: unit, series, pending };
}
module.exports = { trend };
