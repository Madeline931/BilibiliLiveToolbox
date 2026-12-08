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
        guardNames[row.guardLevel] || '普通', level(row), medal(row), row.text, (row.emojis || []).map(e => cleanName(e.name||e.rawName)).join(' ')];
    const recordType = row.kind === 'guard' ? '大航海·' + (row.text || guardNames[row.guardLevel] || '舰长')
        : row.kind === 'sc' ? 'SC' : row.coinType === 'silver' ? '免费礼物' : '礼物';
    return [row.room, new Date(row.time).toISOString(), recordType, row.user, row.uid,
        level(row), medal(row), row.text, row.kind === 'sc' ? 1 : row.quantity || 1, row.price, row.possibleDuplicate ? '疑似重复' : ''];
}

const {emojiKey,cleanName,cleanId,normalize,fullEmojiName} = require('./emojis.cjs');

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
            if (params.get('free')==='1') add("(kind='gift' AND (price=0 OR price IS NULL))");
            else {
                if (lower != null && lower.trim() !== '' && Number.isFinite(Number(lower))) add('price>=?', Number(lower));
                if (upper != null && upper.trim() !== '' && Number.isFinite(Number(upper))) add(params.get('maxInclusive')==='1'?'price<=?':'price<?', Number(upper));
            }
        }
    }
    return { where: clauses.length ? ' WHERE ' + clauses.join(' AND ') : '', args };
}

class Queries {
    constructor(archive) {
        this.archive = archive;
        this.wordCache = new Map();
        this.rankCache = new Map();
        this.statsCache = new Map();
        this.dictRevision = '';
    }
    dictionary() {
        const dict = this.archive.dictionary();
        const revision = JSON.stringify(dict);
        if (revision !== this.dictRevision) {
            this.dictRevision = revision;
            words.compileCustomDict(...dictKeys.map(key => dict[key]));
            this.wordCache.clear();
            this.rankCache.clear();
            this.statsCache.clear();
        }
        return dict;
    }
    tokens(row) {
        if (row.imageOnly || !row.text) return [];
        if (this.wordCache.has(row.text)) return this.wordCache.get(row.text);
        const result = words.extractWords(row.text);
        if (this.wordCache.size >= 60000) this.wordCache.delete(this.wordCache.keys().next().value);
        this.wordCache.set(row.text, result);
        return result;
    }
    matchRank(row, rank, aliases=this.emojiAliases) {
        if (!rank) return true;
        const target=rank.slice(2);
        if(rank.startsWith('w:')) return this.tokens(row).includes(target);
        if(rank.startsWith('e:')) return (row.emojis||[]).some(e=>emojiKey(e)===target || (e.id && 'id:'+cleanId(e.id)===target) || 'name:'+fullEmojiName(e).toLowerCase()===target || aliases?.get(emojiKey(e))===target);
        return true;
    }
    page(table, params) {
        const { where, args } = scope(params, table);
        const asc=params.get('order')==='asc';
        const before = millis(params.get('before')), after=millis(params.get('after'));
        const page = before || after ? (where ? ' AND ' : ' WHERE ') + (before?'(time,key)<(?,?)':'(time,key)>(?,?)') : '';
        if (before || after) args.push(before||after, params.get(before?'beforeKey':'afterKey') || (before?'\uffff':''));
        const rank = table === 'chats' ? params.get('rank') : null;
        const limit = pageSize(params);
        const items = [];
        let visited = 0;
        let cursor = null;
        if (rank) {this.dictionary(); if(rank.startsWith('e:')) this.ranks(params);}
        const statement = this.archive.sql('SELECT payload FROM ' + table + where + page + ' ORDER BY time '+(asc?'ASC,key ASC':'DESC,key DESC')+' LIMIT ?');
        for (const raw of statement.iterate(...args, rank ? 30001 : limit + 1)) {
            const row = dataOf(raw);
            if (items.length === limit || ++visited > 30000) {
                cursor = items.length === limit ? items.at(-1) : cursor;
                return { items, next: cursor ? [cursor.time, cursor.key] : null };
            }
            cursor = row;
            if(!this.matchRank(row,rank)) continue;
            if(row.emojis) row.emojis=row.emojis.map(normalize);
            items.push(row);
        }
        return { items, next: null };
    }
    timeline(params) {
        const chat = this.page('chats', params);
        const rec = this.page('records', params);
        const rows = [...chat.items.map(row => ({ ...row, kind: 'chat' })), ...rec.items]
            .sort((a,b)=>(params.get('order')==='asc'?1:-1)*(a.time-b.time||(a.key<b.key?-1:a.key>b.key?1:0)));
        const items = rows.slice(0, pageSize(params));
        const last = items.at(-1);
        return { items, next: last && (rows.length > items.length || chat.next || rec.next) ? [last.time, last.key] : null };
    }
    rankedParams(params, end) {
        const ranked = new URLSearchParams(params);
        ranked.delete('q');
        const window = params.get('window');
        if (['5','10','30'].includes(window)) {ranked.set('from', Math.max(millis(params.get('from')), end - Number(window) * 60000));ranked.set('to',end);}
        return ranked;
    }
    stats(params, now = Date.now()) {
        const summaryOnly = params.get('summary') === '1';
        const room = roomId(params.get('room'));
        const sceneParam = params.get('scene') ? params.get('scene').slice(0, 100) : '';
        const windowParam = params.get('window') || 'all';
        const hasCustomRange = Boolean(millis(params.get('from')) || millis(params.get('to')));
        const sceneRow = sceneParam && !summaryOnly ? this.archive.one('SELECT revision,payload FROM scenes WHERE id=?', sceneParam) : null;
        const scene = sceneRow ? dataOf(sceneRow) : null;
        const latestScene = summaryOnly ? null : (scene || (room ? this.archive.scenes(room)[0] : null));
        const active = summaryOnly ? false : this.archive.active(latestScene, now);
        const cacheableFinished = Boolean(!summaryOnly && scene && scene.endedAt > 0 && !active && !hasCustomRange && ['all', '5', '10', '30'].includes(windowParam));
        const dictHash = summaryOnly ? '' : (this.dictionary(), this.dictRevision);
        if (cacheableFinished) {
            const cacheKey = JSON.stringify([scene.room, scene.id, windowParam]);
            const persisted = this.archive.one('SELECT payload FROM scene_cache WHERE cacheKey=? AND dictHash=? AND sceneRev=?', cacheKey, dictHash, sceneRow.revision);
            if (persisted) {
                const cached = JSON.parse(persisted.payload);
                this.emojiAliases = new Map(cached.aliases || []);
                return cached.stats;
            }
        }
        const statsKey = !summaryOnly ? JSON.stringify([room, sceneParam, windowParam, params.get('from') || '', params.get('to') || '', active ? 1 : 0]) : '';
        const roomVer = this.archive.roomVersion(room);
        const mutVer = this.archive.mutationVersion;
        if (!summaryOnly) {
            const mem = this.statsCache.get(statsKey);
            if (mem && mem.dict === dictHash && mem.mutVer === mutVer && (!active || mem.value.total >= 5000)) {
                if (mem.ver === roomVer || (mem.value.total >= 5000 && Date.now() - mem.at < 10000)) {
                    this.emojiAliases = mem.aliases;
                    return mem.value;
                }
            }
        }
        const { where, args } = scope(params, 'chats', false);
        const count = this.archive.one("SELECT COUNT(*) AS total, COUNT(DISTINCT CASE WHEN uid!='' THEN 'uid:'||uid WHEN user!='' THEN 'name:'||user END) AS uniqueUsers,COALESCE(SUM(guardLevel>0),0) AS guards,MAX(time) AS latest FROM chats" + where, ...args);
        const rec = this.archive.one("SELECT COUNT(*) AS records,COALESCE(SUM(kind='gift'),0) AS gifts,COALESCE(SUM(kind='guard'),0) AS guards,COALESCE(SUM(kind='sc'),0) AS sc,COALESCE(SUM(CASE WHEN kind='gift' THEN price ELSE 0 END),0) AS giftYuan,COALESCE(SUM(CASE WHEN kind='guard' THEN price ELSE 0 END),0) AS guardYuan,COALESCE(SUM(CASE WHEN kind='sc' THEN price ELSE 0 END),0) AS scYuan,MAX(time) AS latest FROM records" + where, ...args);
        rec.totalYuan=rec.giftYuan+rec.guardYuan+rec.scYuan;
        const latest=Math.max(count.latest||0,rec.latest||0)||null;
        if(summaryOnly)return {...count,latest,records:rec};
        const end = millis(params.get('to')) || (active?now:scene?.endedAt || (scene?Math.max(scene.lastLiveAt||0,latest||0):latest) || latestScene?.lastLiveAt || now);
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
        const result = { ...count, latest, rate: bins.at(-1).count, bins, records: rec, ...rank, coverage,
            rankFrom: millis(ranked.get('from')), rankTo: millis(ranked.get('to')) };
        if (this.statsCache.size >= 24) this.statsCache.delete(this.statsCache.keys().next().value);
        this.statsCache.set(statsKey, { value: result, aliases: this.emojiAliases, ver: roomVer, mutVer, dict: dictHash, at: Date.now() });
        if (cacheableFinished) {
            const cacheKey = JSON.stringify([scene.room, scene.id, windowParam]);
            try {
                this.archive.run(
                    'INSERT INTO scene_cache(cacheKey,room,sceneId,dictHash,sceneRev,payload) VALUES (?,?,?,?,?,?) ON CONFLICT(cacheKey) DO UPDATE SET dictHash=excluded.dictHash,sceneRev=excluded.sceneRev,payload=excluded.payload',
                    cacheKey, scene.room, scene.id, dictHash, sceneRow.revision,
                    JSON.stringify({ stats: result, aliases: [...(this.emojiAliases || [])] })
                );
            } catch {}
        }
        return result;
    }
    coverage(scene, end) {
        const stop=scene.endedAt||end;
        const ranges=[];
        for(const [a,b] of rangesUnion(scene.coverage||[])) {
            const from=Math.max(a,scene.startedAt),to=Math.min(b,stop);
            if(to<from) continue;
            const last=ranges.at(-1);
            if(last && from-last[1]<=60000) last[1]=Math.max(last[1],to);
            else ranges.push([from,to]);
        }
        if(ranges.length && !scene.endedAt && stop-ranges.at(-1)[1]<=60000) ranges.at(-1)[1]=stop;
        const initial=ranges.length && ranges[0][0]>scene.startedAt?[scene.startedAt,ranges[0][0]]:!ranges.length?[scene.startedAt,stop]:null;
        const gaps=[];
        for(let i=1;i<ranges.length;i++) if(ranges[i][0]-ranges[i-1][1]>60000) gaps.push([ranges[i-1][1],ranges[i][0]]);
        if(ranges.length && stop-ranges.at(-1)[1]>60000) gaps.push([ranges.at(-1)[1],stop]);
        const covered=ranges.reduce((sum,[a,b])=>sum+b-a,0);
        return {...scene,coverage:ranges,initial,gaps,ratio:stop>scene.startedAt?covered/(stop-scene.startedAt):0};
    }
    ranks(params) {
        this.dictionary();
        const { where, args } = scope(params, 'chats', false);
        const room = roomId(params.get('room'));
        const ver = this.archive.roomVersion(room);
        const mutVer = this.archive.mutationVersion;
        const scopeKey = JSON.stringify([where, args]);
        const cached = this.rankCache.get(scopeKey);
        if (cached && cached.dict === this.dictRevision && cached.mutVer === mutVer) {
            if (cached.ver === ver || (cached.value.sample >= 5000 && Date.now() - cached.at < 10000)) {
                this.emojiAliases = cached.aliases;
                return cached.value;
            }
        }
        const aliases = new Map();
        const emojiRows = [];
        const terms = new Map();
        let sample = 0;
        // Single-pass scan: filter payload to NULL in SQLite for emoji-free rows (~80%) to avoid V8 string allocation & JSON.parse.
        const statement = this.archive.sql(
            "SELECT text, CASE WHEN instr(payload,'\"emojis\":[{')>0 OR instr(payload,'\"emojis\": [')>0 OR instr(payload,'\"imageOnly\":true')>0 OR instr(payload,'\"imageOnly\": true')>0 THEN payload ELSE NULL END AS payload FROM chats" +
            where + ' ORDER BY time DESC,key DESC LIMIT 300000'
        );
        for (const raw of statement.iterate(...args)) {
            sample++;
            const payload = raw.payload;
            if (payload === null) {
                if (raw.text) {
                    for (const word of this.tokens({ text: raw.text, imageOnly: false })) terms.set(word, (terms.get(word) || 0) + 1);
                }
                continue;
            }
            const row = JSON.parse(payload);
            for (const word of this.tokens(row)) terms.set(word, (terms.get(word) || 0) + 1);
            const emojis = row.emojis;
            if (Array.isArray(emojis) && emojis.length) {
                emojiRows.push(emojis);
                for (const e of emojis) {
                    if (e.image) {
                        const k = emojiKey(e);
                        for (const a of [e.id ? 'id:' + cleanId(e.id) : null, 'name:' + fullEmojiName(e).toLowerCase()]) {
                            if (a) {
                                if (!aliases.has(a)) aliases.set(a, k);
                                else if (aliases.get(a) !== k) aliases.set(a, null);
                            }
                        }
                    }
                }
            }
        }
        this.emojiAliases = aliases;
        const entries = new Map();
        for (const emojis of emojiRows) {
            const seen = new Set();
            for (const emoji of emojis) {
                const rawKey = emojiKey(emoji);
                const key = aliases.get(rawKey) || rawKey;
                if (!entries.has(key)) entries.set(key, { ...normalize(emoji), key, count: 0 });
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
        if (this.rankCache.size >= 24) this.rankCache.delete(this.rankCache.keys().next().value);
        this.rankCache.set(scopeKey, { value, aliases, ver, mutVer, dict: this.dictRevision, at: Date.now() });
        return value;
    }
    async export(table, params, response) {
        const chat = table === 'chats';
        const rank=chat?params.get('rank'):null;
        if(rank){this.dictionary();if(rank.startsWith('e:'))this.ranks(params);}
        const aliases=this.emojiAliases;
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
            const matched=rows.map(dataOf).filter(row=>this.matchRank(row,rank,aliases));
            if(!matched.length) continue;
            const block=matched.map(row=>csvValues(row,chat).map(cell).join(',')).join('\r\n')+'\r\n';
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
