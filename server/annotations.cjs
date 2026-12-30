'use strict';
const { badInput, roomFor } = require('./analysis-common.cjs');
const { randomUUID } = require('node:crypto');
function field(v, max, required = false) {
  if (typeof v !== 'string' || v.length > max || (required && !v.trim())) throw badInput('字段值或长度无效');
  return v.trim();
}
function handle(a, path, method, p, data = {}) {
  const room = roomFor(a, p),
    scene = p.get('scene'),
    now = Date.now();
  if (path === 'scene-tags' && method === 'GET') {
    const items = a
      .rows('SELECT sceneId,tags FROM scene_annotations WHERE room=? ORDER BY updatedAt DESC', room)
      .map((x) => ({ ...x, tags: JSON.parse(x.tags) }));
    return { items, tags: [...new Set(items.flatMap((x) => x.tags))] };
  }
  const s = a.one('SELECT startedAt,endedAt FROM scenes WHERE room=? AND id=?', room, scene);
  if (!s) throw badInput('场次与房间不匹配');
  if (path === 'scene-meta') {
    if (method === 'PUT') {
      if (!Array.isArray(data.tags) || data.tags.length > 32) throw badInput('最多 32 个标签');
      const tags = [...new Set(data.tags.map((x) => field(x, 40, true)))];
      a.run(
        'INSERT OR REPLACE INTO scene_annotations VALUES(?,?,?,?,?)',
        room,
        scene,
        JSON.stringify(tags),
        field(data.note ?? '', 50000),
        now,
      );
    } else if (method !== 'GET') throw badInput('无效方法');
    const m = a.one(
      'SELECT tags,note,updatedAt FROM scene_annotations WHERE room=? AND sceneId=?',
      room,
      scene,
    );
    return m ? { ...m, tags: JSON.parse(m.tags) } : { tags: [], note: '' };
  }
  if (path !== 'bookmarks') throw badInput('无效路径');
  if (method === 'GET')
    return {
      items: a.rows('SELECT * FROM scene_bookmarks WHERE room=? AND sceneId=? ORDER BY at,id', room, scene),
    };
  const id = method === 'POST' ? randomUUID() : field(data.id || p.get('id'), 60, true);
  if (method === 'DELETE') {
    if (!a.run('DELETE FROM scene_bookmarks WHERE id=? AND room=? AND sceneId=?', id, room, scene).changes)
      throw badInput('书签不存在');
    return { id };
  }
  const { at, category = '其他' } = data,
    label = field(data.label, 200, true),
    note = field(data.note ?? '', 5000);
  const upper = s.endedAt
    ? Math.max(
        s.endedAt,
        a.one('SELECT max(time) t FROM chats WHERE room=? AND sceneId=?', room, scene)?.t || 0,
        a.one('SELECT max(time) t FROM records WHERE room=? AND sceneId=?', room, scene)?.t || 0,
      )
    : now;
  if (
    !Number.isSafeInteger(at) ||
    at < s.startedAt ||
    at > upper ||
    !['高能', '歌单', '名场面', '金句', '其他'].includes(category)
  )
    throw badInput('书签时间或分类无效');
  if (method === 'POST')
    a.run(
      'INSERT INTO scene_bookmarks VALUES(?,?,?,?,?,?,?,?,?)',
      id,
      room,
      scene,
      at,
      label,
      category,
      note,
      now,
      now,
    );
  else if (
    method !== 'PUT' ||
    !a.run(
      'UPDATE scene_bookmarks SET at=?,label=?,category=?,note=?,updatedAt=? WHERE id=? AND room=? AND sceneId=?',
      at,
      label,
      category,
      note,
      now,
      id,
      room,
      scene,
    ).changes
  )
    throw badInput('书签不存在');
  return { id };
}
module.exports = { handle };
