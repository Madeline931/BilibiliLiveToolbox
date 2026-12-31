'use strict';
const { DatabaseSync } = require('node:sqlite');
const { badInput } = require('./analysis-common.cjs');
const { setTimeout: delay } = require('node:timers/promises');
const supported = (() => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec('CREATE VIRTUAL TABLE probe USING fts5(body,tokenize=trigram)');
    return true;
  } catch {
    return false;
  } finally {
    db.close();
  }
})();
function status(db) {
  if (!supported) return { state: 'unsupported' };
  const row = db.prepare("SELECT value FROM metadata WHERE key='search-v1'").get();
  if (!row) return { state: 'idle' };
  let s;
  try {
    s = JSON.parse(row.value);
  } catch {
    return { state: 'invalid' };
  }
  if (
    !s ||
    !['building', 'ready'].includes(s.state) ||
    ![s.watermark, s.total, s.covered].every((n) => Number.isSafeInteger(n) && n >= 0) ||
    (s.state === 'ready' && s.total !== s.covered)
  )
    return { state: 'invalid' };
  return s;
}
// Never scan chats at startup. A partial restore can leave detached triggers or stale metadata.
function reconcile(db) {
  const s = status(db);
  const { n } = db
    .prepare(
      "SELECT count(*) n FROM sqlite_master WHERE type='trigger' AND tbl_name='chats' AND name IN ('chat_add','chat_edit','chat_remove','chat_increment')",
    )
    .get();
  if (s.state === 'idle' && !n) return;
  if (n === 4 && ['building', 'ready'].includes(s.state)) {
    try {
      db.prepare('SELECT rowid,text,user,uid FROM chat_fts WHERE chat_fts MATCH ? LIMIT 0').all('probe');
      return;
    } catch (e) {
      if (e.errcode !== 1) throw e;
    }
  }
  if (n || db.prepare("SELECT 1 FROM metadata WHERE key='search-v1'").get()) atomic(db, () => detach(db));
}
function detach(db) {
  db.exec(
    "DROP TRIGGER IF EXISTS chat_increment; DROP TRIGGER IF EXISTS chat_add; DROP TRIGGER IF EXISTS chat_edit; DROP TRIGGER IF EXISTS chat_remove; DELETE FROM metadata WHERE key='search-v1'",
  );
}
function atomic(db, f) {
  db.exec('BEGIN IMMEDIATE');
  try {
    f();
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
async function build(file, progress = () => {}, restart = false) {
  if (!supported) throw Error('SQLite 缺少 FTS5 trigram');
  const started = performance.now(),
    db = new DatabaseSync(file, { timeout: 5000 });
  try {
    db.exec('PRAGMA synchronous=NORMAL; PRAGMA cache_size=-32768');
    let s = status(db);
    const save = () =>
      db.prepare("INSERT OR REPLACE INTO metadata VALUES('search-v1',?)").run(JSON.stringify(s));
    if (restart || s.state !== 'building') {
      atomic(db, () => {
        detach(db);
        db.exec(`DROP TABLE IF EXISTS chat_fts;
      CREATE VIRTUAL TABLE chat_fts USING fts5(text,user,uid,tokenize=trigram);
      CREATE TRIGGER chat_add AFTER INSERT ON chats BEGIN
       INSERT OR REPLACE INTO chat_fts(rowid,text,user,uid) VALUES(new.rowid,new.text,new.user,new.uid);
      END;
      CREATE TRIGGER chat_increment AFTER INSERT ON chats BEGIN
       UPDATE metadata SET value=json_set(value,'$.covered',json_extract(value,'$.covered')+1,'$.total',json_extract(value,'$.total')+1)
       WHERE key='search-v1' AND (json_extract(value,'$.state')='ready' OR new.rowid<=json_extract(value,'$.watermark'));
      END;
      CREATE TRIGGER chat_edit AFTER UPDATE OF text,user,uid,key,rowid ON chats BEGIN
       DELETE FROM chat_fts WHERE rowid=old.rowid;
       INSERT INTO chat_fts(rowid,text,user,uid) VALUES(new.rowid,new.text,new.user,new.uid);
      END;
      CREATE TRIGGER chat_remove AFTER DELETE ON chats BEGIN
       UPDATE metadata SET value=json_set(value,'$.covered',max(0,json_extract(value,'$.covered')-1),'$.total',max(0,json_extract(value,'$.total')-1))
       WHERE key='search-v1' AND (json_extract(value,'$.state')='ready' OR old.rowid<=json_extract(value,'$.watermark'));
       DELETE FROM chat_fts WHERE rowid=old.rowid;
      END;`);
        const total = db.prepare('SELECT count(*) n FROM chats').get().n;
        s = { state: 'building', watermark: 0, covered: 0, total, percent: 0 };
        save();
      });
    }
    if (!s.total) s.total = db.prepare('SELECT count(*) n FROM chats').get().n;
    const end = db.prepare(
      'SELECT max(rowid) top,count(*) n FROM (SELECT rowid FROM chats WHERE rowid>? ORDER BY rowid LIMIT 5000)',
    );
    const batch = db.prepare(
      'INSERT OR REPLACE INTO chat_fts(rowid,text,user,uid) SELECT rowid,text,user,uid FROM chats WHERE rowid>? AND rowid<=?',
    );
    for (;;) {
      atomic(db, () => {
        const cur = status(db);
        s.covered = cur.covered;
        if (cur.total > 0) s.total = cur.total;
        const { top, n } = end.get(s.watermark);
        if (!n) {
          s.state = 'ready';
          s.percent = 100;
          s.total = s.covered;
        } else {
          batch.run(s.watermark, top);
          s.watermark = top;
          s.covered += n;
          s.total = Math.max(s.total, s.covered);
          s.percent = Math.min(99, Math.floor((100 * s.covered) / Math.max(1, s.total)));
        }
        save();
      });
      progress('索引已处理 ' + s.covered + ' 条', s.percent);
      if (s.state === 'ready') return { ...s, durationMs: performance.now() - started };
      await delay(30);
    }
  } finally {
    db.close();
  }
}
function parse(q) {
  if (q.length > 200 || q.includes('\0')) throw badInput('请缩短检索表达式');
  const groups = [[]],
    re = /\s+|\||-?"[^"]*"|[^\s|"]+/gy;
  let pos = 0;
  while (pos < q.length) {
    const match = re.exec(q);
    if (!match) throw badInput('引号未闭合');
    pos = re.lastIndex;
    let t = match[0];
    if (!t.trim()) continue;
    if (t === '|' || /^or$/i.test(t)) {
      groups.push([]);
      continue;
    }
    const neg = t.startsWith('-');
    if (neg) t = t.slice(1);
    if (t.startsWith('"')) t = t.slice(1, -1);
    if (!t) throw badInput('空关键词');
    groups.at(-1).push({ neg, t });
  }
  if (groups.some((g) => !g.length) || groups.flat().length > 20) throw badInput('表达式不完整或超过 20 词');
  return groups;
}
// A trend counts messages containing a contiguous substring. Never match a nickname or UID.
function messageLiteral(term, ready) {
  if (term.length > 200 || term.includes('\0')) throw badInput('原文检索最多 200 字且不能包含空字符');
  const indexed = ready && [...term].length >= 3;
  const match = 'rowid IN (SELECT rowid FROM chat_fts WHERE chat_fts MATCH ?) AND ';
  return {
    indexed,
    sql: (indexed ? match : '') + 'instr(lower(text),lower(?))>0',
    args: indexed ? ['"' + term.replaceAll('"', '""') + '"', term] : [term],
  };
}

// The index only narrows candidates. Identical literal checks decide all results.
function filter(q, add, ready) {
  const groups = parse(q);
  const terms = groups.map((g) => g.filter((x) => !x.neg && [...x.t].length >= 3));
  const indexed = ready && terms.every((g) => g.length);
  if (indexed)
    add(
      'rowid IN (SELECT rowid FROM chat_fts WHERE chat_fts MATCH ?)',
      terms
        .map((g) => '(' + g.map((x) => '"' + x.t.replaceAll('"', '""') + '"').join(' AND ') + ')')
        .join(' OR '),
    );
  const values = [];
  const sql = groups
    .map(
      (g) =>
        '(' +
        g
          .map(({ neg, t }) => {
            values.push(t, t, t);
            return (
              (neg ? 'NOT ' : '') +
              '(instr(lower(text),lower(?))>0 OR instr(lower(user),lower(?))>0 OR uid=?)'
            );
          })
          .join(' AND ') +
        ')',
    )
    .join(' OR ');
  add('(' + sql + ')', ...values);
  return !!indexed;
}
module.exports = { supported, status, reconcile, build, detach, filter, parse, messageLiteral };
