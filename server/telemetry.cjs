'use strict';
const { createHash } = require('node:crypto');
const fields = {
  WATCHED_CHANGE: { num: 'watched' },
  ONLINE_RANK_COUNT: { count: 'onlineRank', online_count: 'online' },
  LIKE_INFO_V3_UPDATE: { click_count: 'likeCount' },
};
const titles = {
  ANCHOR_LOT_START: '天选开始',
  ANCHOR_LOT_AWARD: '天选开奖',
  PK_BATTLE_START_NEW: 'PK 开始',
  PK_BATTLE_START: 'PK 开始',
  PK_BATTLE_END: 'PK 结束',
  PK_BATTLE_SETTLE_USER: 'PK 结算',
  ROOM_BLOCK_MSG: '禁言',
};
const clean = (x) => String(x ?? '').slice(0, 90);
const maxMetric = (a, b) => (a == null ? (b ?? null) : b == null ? a : Math.max(a, b));
function capture(w, cmd, p, now) {
  if (!Object.hasOwn(fields, cmd) && !Object.hasOwn(titles, cmd)) return false;
  const s = w.scene;
  if (!s || s.endedAt || w.verifying || now < s.startedAt) return true;
  const d = p.data || {},
    room = w.room,
    sceneId = s.id;
  if (w.pulse?.sceneId !== sceneId) w.pulse = { sceneId, values: {} };
  const x = w.pulse,
    bucketAt = s.startedAt + Math.floor((now - s.startedAt) / 60000) * 60000;
  w.samples ??= new Map();
  if (Object.hasOwn(fields, cmd)) {
    if (now < x.lastTick) return true;
    const incoming = {};
    let valid = false;
    for (const [k, v] of Object.entries(fields[cmd])) {
      const n = d[k];
      if (
        (typeof n === 'number' || typeof n === 'string') &&
        /^\d+$/.test(String(n)) &&
        Number.isSafeInteger(+n)
      ) {
        x.values[v] = +n;
        incoming[v] = +n;
        valid = true;
      }
    }
    if (!valid) return true;
    x.lastTick = now;
    if (!x.notified || now - x.notified >= 5000) {
      w.owner.change?.('rooms', room);
      x.notified = now;
    }
    const key = sceneId + '|' + bucketAt;
    const prev = w.samples.get(key);
    if (w.samples.size < 256 || prev) {
      const next = prev
        ? {
            room,
            sceneId,
            bucketAt,
            watched: maxMetric(prev.watched, incoming.watched ?? x.values.watched),
            online: maxMetric(prev.online, incoming.online ?? x.values.online),
            onlineRank: maxMetric(prev.onlineRank, incoming.onlineRank ?? x.values.onlineRank),
            likeCount: incoming.likeCount != null ? incoming.likeCount : (prev.likeCount ?? x.values.likeCount ?? null),
            updatedAt: Math.max(prev.updatedAt || 0, now),
          }
        : {
            room,
            sceneId,
            bucketAt,
            watched: x.values.watched ?? null,
            online: x.values.online ?? null,
            onlineRank: x.values.onlineRank ?? null,
            likeCount: x.values.likeCount ?? null,
            updatedAt: now,
          };
      w.samples.set(key, next);
    } else w.droppedCount++;
    return true;
  }
  const block = cmd === 'ROOM_BLOCK_MSG',
    pk = cmd.startsWith('PK_');
  if (x.bucket !== bucketAt) {
    x.bucket = bucketAt;
    x.blocks = 0;
  }
  if (block && ++x.blocks > 20) return true;
  const winners = Array.isArray(d.award_users) ? d.award_users : [];
  const a = d.init_info || {},
    b = d.match_info || {},
    other = String(a.room_id) === room ? b : a.room_id ? a : b;
  const votes = [a.votes, b.votes];
  const scored = votes.every((v) => v != null && /^\d+$/.test(String(v)) && Number.isSafeInteger(+v));
  const home = [a, b].findIndex((side) => String(side.room_id) === room);
  let outcome = d.result_type ?? other.result_type ?? d.result;
  if (cmd === 'PK_BATTLE_END' && scored && home >= 0) {
    const delta = votes[home] - votes[1 - home];
    outcome = delta === 0 ? '票数持平' : delta > 0 ? '本房票数胜出' : '本房票数落败';
  }
  const awardNumRaw = d.award_num ?? d.award_users_num ?? (winners.length || '');
  const awardNum = /^\d+$/.test(String(awardNumRaw)) ? Number(awardNumRaw) : 0;
  const winnerNames = winners.slice(0, 5).map((u) => clean(u?.uname)).filter(Boolean);
  const scoreDiff = scored ? Math.abs(a.votes - b.votes) : null;
  const detail = (
    block
      ? [d.uname || p.uname, d.uid || p.uid]
      : pk
        ? [other.uname, other.room_id, outcome, scored ? '分差 ' + scoreDiff : '']
        : [
            d.gift_name || d.award_name,
            d.danmu || d.danmu_content,
            awardNumRaw,
            ...winnerNames,
          ]
  )
    .map(clean)
    .filter(Boolean)
    .join(' · ');
  const structured = block
    ? { count: 1, uname: clean(d.uname || p.uname), uid: clean(d.uid || p.uid) }
    : pk
      ? { opponentName: clean(other.uname), opponentRoom: clean(other.room_id), outcome: clean(outcome), scoreDiff }
      : {
          giftName: clean(d.gift_name || d.award_name),
          danmu: clean(d.danmu || d.danmu_content),
          awardNum,
          winnerCount: winners.length || awardNum,
          winners: winnerNames,
        };
  const sourceId = block
    ? (d.uid || p.uid || detail) + '/' + bucketAt
    : d.pk_id || p.pk_id || d.id || d.lot_id || detail + '/' + bucketAt;
  const eventId = createHash('sha256')
    .update(JSON.stringify([room, sceneId, titles[cmd], sourceId]))
    .digest('hex');
  w.moments ??= new Map();
  if (w.moments.size < 256)
    w.moments.set(eventId, {
      eventId,
      room,
      sceneId,
      type: cmd,
      source: 'desktop-ws',
      observedAt: now,
      details: { title: titles[cmd], detail, group: block ? 'block' : pk ? 'pk' : 'lot', structured },
    });
  else w.droppedCount++;
  return true;
}
function flush(w, now, force) {
  if (!w.samples?.size && !w.moments?.size) return;
  const rows = [...w.samples].filter(
    ([, m]) => force || m.sceneId !== w.scene?.id || now >= m.bucketAt + 60000,
  );
  if (!rows.length && !w.moments?.size) return;
  const a = w.owner.archive;
  a.atomic(() => {
    const valid = (r) => a.one('SELECT 1 FROM scenes WHERE room=? AND id=?', r.room, r.sceneId);
    for (const [, m] of rows)
      if (valid(m))
        a.run(
          'INSERT INTO scene_metrics VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(room,sceneId,bucketAt) DO UPDATE SET ' +
            'watched=CASE WHEN watched IS NULL THEN excluded.watched WHEN excluded.watched IS NULL THEN watched ELSE max(watched,excluded.watched) END,' +
            'online=CASE WHEN online IS NULL THEN excluded.online WHEN excluded.online IS NULL THEN online ELSE max(online,excluded.online) END,' +
            'onlineRank=CASE WHEN onlineRank IS NULL THEN excluded.onlineRank WHEN excluded.onlineRank IS NULL THEN onlineRank ELSE max(onlineRank,excluded.onlineRank) END,' +
            'likeCount=CASE WHEN excluded.updatedAt>=updatedAt THEN coalesce(excluded.likeCount,likeCount) ELSE coalesce(likeCount,excluded.likeCount) END,' +
            'updatedAt=max(updatedAt,excluded.updatedAt)',
          m.room,
          m.sceneId,
          m.bucketAt,
          m.watched ?? null,
          m.online ?? null,
          m.onlineRank ?? null,
          m.likeCount ?? null,
          m.updatedAt,
        );
    for (const e of w.moments?.values() || []) if (valid(e)) a.recordSceneEvent(e);
  });
  for (const [key] of rows) w.samples.delete(key);
  w.moments?.clear();
  return true;
}
function peaks(a, room, speakers, id, from, to) {
  const p = a.one(
    'SELECT max(online) peakOnline,max(onlineRank) peakRank,max(watched) peakWatched FROM scene_metrics WHERE room=? AND ' +
      (id ? 'sceneId=?' : 'bucketAt>=? AND bucketAt<?'),
    room,
    ...(id ? [id] : [from, to]),
  );
  return { ...p, interactionRate: p.peakOnline ? speakers / p.peakOnline : null };
}
module.exports = { capture, flush, peaks };
