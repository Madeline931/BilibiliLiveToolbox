'use strict';

const { once } = require('node:events');
const words = require('./words.cjs');
const { dataOf, dictKeys, roomId, millis, rangesUnion } = require('./db.cjs');

const guardNames = ['', '总督', '提督', '舰长'];
const chatColumns = ['房间', '本机观察时间', '昵称', 'UID', '大航海', '荣耀等级', '粉丝牌', '弹幕', '表情'];
const recordColumns = ['房间', '时间', '类型', '用户', 'UID', '荣耀等级', '粉丝牌', '内容/礼物', '数量', '价值(元)', '记录备注'];
const cell = value => '"' + String(value ?? '').replace(/^([=+\-@\t\r])/, "'$1").replace(/"/g, '""') + '"';
const medal = row => row.medalName && row.medalLevel > 0 ? row.medalName + ' Lv' + row.medalLevel : '';
const level = row => row.wealthLevel ? 'Lv' + row.wealthLevel : '';
const pageSize = p => Math.min(1000, Math.max(1, Math.floor(Number(p.get('limit')) || 100)));

function csvValues(row, chat) {
    if (chat) return [row.room, new Date(row.time).toISOString(), row.user, row.uid,
        guardNames[row.guardLevel] || '普通', level(row), medal(row), row.text, (row.emojis || []).map(e => e.name).join(' ')];
    const recordType = row.kind === 'guard' ? '大航海·' + (row.text || guardNames[row.guardLevel] || '舰长')
        : row.kind === 'sc' ? '醒目留言' : row.coinType === 'silver' ? '免费礼物' : '礼物';
    return [row.room, new Date(row.time).toISOString(), recordType, row.user, row.uid,
        level(row), medal(row), row.text, row.kind === 'sc' ? 1 : row.quantity || 1, row.price, row.possibleDuplicate ? '疑似重复' : ''];
}

function emojiKey(emoji) {
    if (emoji.id) return 'id:' + String(emoji.id).replace(/^\[|\]$/g, '').toLowerCase();
    if (emoji.image) {
        try {
            const url = new URL(emoji.image, 'https://live.bilibili.com/');
            if (/(^|\.)hdslb\.com$/i.test(url.hostname)) return 'image:hdslb.com' + url.pathname.replace(/@[^/]+$/, '');
            return 'image:' + url.href;
        } catch { /* use name */ }
    }
    return 'name:' + (emoji.name || '表情');
}

function scope(params, table, filters = true) {
    const clauses = [];
    const args = [];
    const add = (statement, ...values) => { clauses.push(statement); args.push(...values); };
    const room = roomId(params.get('room'));
    if (room) add('room=?', room);
    if (params.get('scene')) add('sceneId=?', params.get('scene').slice(0, 100));
    const from = millis(params.get('from')), to = millis(params.get('to'));
    if (from) add('time>=?', from);
    if (to) add('time<=?', to);
    if (filters) {
        const uid = params.get('uid'), name = params.get('name'), search = params.get('q');
        if (uid) add('uid=?', uid.slice(0, 40));
        else if (name) add('user=?', name.slice(0, 200));
        if (search) add('(instr(lower(text),lower(?))>0 OR instr(lower(user),lower(?))>0 OR uid=?)',
            search.slice(0, 200), search.slice(0, 200), search.slice(0, 40));
        const guard = params.get('guard');
        if (guard === 'any') add('guardLevel>0');
        else if (['0','1','2','3'].includes(guard)) add('guardLevel=?', Number(guard));
        if (table === 'records') {
            const kind = params.get('kind');
            if (['gift','guard','sc'].includes(kind)) add('kind=?', kind);
            if (kind === 'gifts') add("kind IN ('gift','guard')");
            const lower = params.get('min'), upper = params.get('max');
            if (lower != null && Number.isFinite(Number(lower))) add('price>=?', Number(lower));
            if (upper != null && Number.isFinite(Number(upper))) add('price<?', Number(upper));
        }
    }
    return { where: clauses.length ? ' WHERE ' + clauses.join(' AND ') : '', args };
}

class Queries {
    constructor(archive) {
        this.archive = archive;
        this.wordCache = new Map();
        this.rankCache = new Map();
        this.dictRevision = '';
    }
    dictionary() {
        const dict = this.archive.dictionary();
        const revision = JSON.stringify(dict);
        if (revision !== this.dictRevision) {
            this.dictRevision = revision;
            words.compileCustomDict(...dictKeys.map(key => dict[key]));
            this.wordCache.clear();
        }
        return dict;
    }
    tokens(row) {
        if (row.imageOnly || !row.text) return [];
        if (this.wordCache.has(row.text)) return this.wordCache.get(row.text);
        const result = words.extractWords(row.text);
        if (this.wordCache.size >= 20000) this.wordCache.delete(this.wordCache.keys().next().value);
        this.wordCache.set(row.text, result);
        return result;
    }
    page(table, params) {
        const { where, args } = scope(params, table);
        const before = millis(params.get('before'));
        const page = before ? (where ? ' AND ' : ' WHERE ') + '(time,key)<(?,?)' : '';
        if (before) args.push(before, params.get('beforeKey') || '\uffff');
        const rank = table === 'chats' ? params.get('rank') : null;
        const limit = pageSize(params);
        const items = [];
        let visited = 0;
        let cursor = null;
        if (rank) this.dictionary();
        const statement = this.archive.sql('SELECT payload FROM ' + table + where + page + ' ORDER BY time DESC,key DESC LIMIT ?');
        for (const raw of statement.iterate(...args, rank ? 30001 : limit + 1)) {
            const row = dataOf(raw);
            if (items.length === limit || ++visited > 30000) {
                cursor = items.length === limit ? items.at(-1) : cursor;
                return { items, next: cursor ? [cursor.time, cursor.key] : null };
            }
            cursor = row;
            if (rank) {
                const target = rank.slice(2);
                if (rank.startsWith('w:') && !this.tokens(row).includes(target)) continue;
                if (rank.startsWith('e:') && !row.emojis.some(emoji => emojiKey(emoji) === target)) continue;
            }
            items.push(row);
        }
        return { items, next: null };
    }
    timeline(params) {
        const chat = this.page('chats', params);
        const rec = this.page('records', params);
        const rows = [...chat.items.map(row => ({ ...row, kind: 'chat' })), ...rec.items]
            .sort((a, b) => b.time - a.time || (a.key < b.key ? 1 : a.key > b.key ? -1 : 0));
        const items = rows.slice(0, pageSize(params));
        const last = items.at(-1);
        return { items, next: last && (rows.length > items.length || chat.next || rec.next) ? [last.time, last.key] : null };
    }
    rankedParams(params, end) {
        const ranked = new URLSearchParams(params);
        ranked.delete('q');
        const window = params.get('window');
        if (['5','10','30'].includes(window)) ranked.set('from', Math.max(millis(params.get('from')), end - Number(window) * 60000));
        return ranked;
    }
    stats(params, now = Date.now()) {
        const { where, args } = scope(params, 'chats', false);
        const count = this.archive.one("SELECT COUNT(*) AS total, COUNT(DISTINCT CASE WHEN uid!='' THEN 'uid:'||uid WHEN user!='' THEN 'name:'||user END) AS uniqueUsers,COALESCE(SUM(guardLevel>0),0) AS guards,MAX(time) AS latest FROM chats" + where, ...args);
        const rec = this.archive.one("SELECT COUNT(*) AS records,COALESCE(SUM(kind='gift'),0) AS gifts,COALESCE(SUM(kind='guard'),0) AS guards,COALESCE(SUM(kind='sc'),0) AS sc,COALESCE(SUM(price),0) AS totalYuan FROM records" + where, ...args);
        const scene = params.get('scene') ? dataOf(this.archive.one('SELECT payload FROM scenes WHERE id=?', params.get('scene'))) : null;
        const end = millis(params.get('to')) || scene?.endedAt || now;
        const bucket = Math.floor(end / 60000) * 60000;
        const since = bucket - 9 * 60000;
        const bins = Array.from({ length: 10 }, (_unused, index) => ({ at: since + index * 60000, count: 0 }));
        const add = where ? ' AND ' : ' WHERE ';
        const data = this.archive.rows('SELECT CAST((time-?)/60000 AS INTEGER) AS bin,COUNT(*) AS count FROM chats' + where + add + 'time BETWEEN ? AND ? GROUP BY bin',
            since, ...args, since, end);
        for (const { bin, count } of data) if (bins[bin]) bins[bin].count = count;
        const ranked = this.rankedParams(params, end);
        const rank = this.ranks(ranked);
        const coverage = scene ? this.coverage(scene, end) : null;
        return { ...count, rate: bins.at(-1).count, bins, records: rec, ...rank, coverage,
            rankFrom: millis(ranked.get('from')), rankTo: millis(ranked.get('to')) };
    }
    coverage(scene, end) {
        const stop = scene.endedAt || end;
        let cursor = scene.startedAt;
        let covered = 0;
        const gaps = [];
        const intervals = rangesUnion(scene.coverage || []);
        for (const [rawFrom, rawTo] of intervals) {
            const from = Math.max(rawFrom, scene.startedAt), to = Math.min(rawTo, stop);
            if (to <= from) continue;
            if (from > cursor) gaps.push([cursor, from]);
            covered += to - from;
            cursor = to;
        }
        if (stop > cursor) gaps.push([cursor, stop]);
        return { ...scene, gaps, ratio: stop > scene.startedAt ? covered / (stop - scene.startedAt) : 0 };
    }
    ranks(params) {
        this.dictionary();
        const { where, args } = scope(params, 'chats', false);
        const key = JSON.stringify([this.archive.dataVersion, where, args]);
        if (this.rankCache.has(key)) return this.rankCache.get(key);
        const entries = new Map();
        const terms = new Map();
        let sample = 0;
        for (const raw of this.archive.sql('SELECT payload FROM chats' + where + ' ORDER BY time DESC,key DESC LIMIT 300000').iterate(...args)) {
            const row = dataOf(raw);
            sample++;
            for (const word of this.tokens(row)) terms.set(word, (terms.get(word) || 0) + 1);
            const seen = new Set();
            for (const emoji of row.emojis || []) {
                const key = emojiKey(emoji);
                if (!entries.has(key)) entries.set(key, { ...emoji, key, count: 0 });
                const current = entries.get(key);
                if (!seen.has(key)) current.count++;
                if (!current.image && emoji.image) current.image = emoji.image;
                seen.add(key);
            }
        }
        const wordRank = [...terms].map(([word, count]) => ({ word, count }))
            .sort((a, b) => b.count - a.count || a.word.localeCompare(b.word)).slice(0, 10);
        const emojiRank = [...entries.values()].sort((a, b) => b.count - a.count || String(a.name).localeCompare(String(b.name))).slice(0, 10);
        const value = { sample, wordRank, emojiRank };
        if (this.rankCache.size >= 16) this.rankCache.delete(this.rankCache.keys().next().value);
        this.rankCache.set(key, value);
        return value;
    }
    async export(table, params, response) {
        const chat = table === 'chats';
        const { where, args } = scope(params, table);
        response.write('\uFEFF' + (chat ? chatColumns : recordColumns).map(cell).join(',') + '\r\n');
        let position = null;
        while (!response.destroyed) {
            const page = position ? (where ? ' AND ' : ' WHERE ') + '(time,key)>(?,?)' : '';
            const rows = this.archive.rows('SELECT payload,time,key FROM ' + table + where + page + ' ORDER BY time,key LIMIT 1000',
                ...args, ...(position || []));
            if (!rows.length) break;
            const last = rows.at(-1);
            position = [last.time, last.key];
            const block = rows.map(raw => csvValues(dataOf(raw), chat).map(cell).join(',')).join('\r\n') + '\r\n';
            if (!response.write(block)) {
                const abort = new AbortController();
                try {
                    await Promise.race([once(response, 'drain', { signal: abort.signal }), once(response, 'close', { signal: abort.signal })]);
                } finally { abort.abort(); }
            }
        }
        response.end();
    }
}

module.exports = { Queries, emojiKey, csvValues, scope };
