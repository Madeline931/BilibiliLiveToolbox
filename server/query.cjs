'use strict';

const { once } = require('node:events');
const words = require('./words.cjs');
const { STATS_CACHE_VERSION, dataOf, dictKeys, roomId, millis, rangesUnion } = require('./db.cjs');
const SE = require('./scene-evidence.cjs');

const RANK_SAMPLE_LIMIT = 300000;
const PAGE_SCAN_BUDGET = 30000;
const guardNames = ['', '总督', '提督', '舰长'];
const chatColumns = ['房间', '本机观察时间', '昵称', 'UID', '大航海', '荣耀等级', '粉丝牌', '弹幕', '表情'];
const recordColumns = ['房间', '时间', '类型', '用户', 'UID', '荣耀等级', '粉丝牌', '内容/礼物', '数量', '价值(元)', '记录备注'];
const cell = value => '"' + String(value ?? '').replace(/^([=+\-@\t\r])/, "'$1").replace(/"/g, '""') + '"';
const medal = row => row.medalName && row.medalLevel > 0 ? row.medalName + ' Lv' + row.medalLevel : '';
const level = row => row.wealthLevel ? 'Lv' + row.wealthLevel : '';
const pageSize = p => Math.min(1000, Math.max(1, Math.floor(Number(p.get('limit')) || 100)));

function maskDisplayName(raw) {
    const chars = [...String(raw || '').trim()];
    if (!chars.length) return '匿名观众';
    if (chars.length === 1) return '*';
    if (chars.length === 2) return chars[0] + '*';
    return chars[0] + '***' + chars[chars.length - 1];
}
function csvValues(row, chat, privacy = 'off', options = {}) {
    const p = privacy === 'full' || privacy === 'audience' ? privacy : 'off';
    const hideText = p === 'full' && Boolean(options.hideText);
    const roomVal = p === 'full' ? '***' : row.room;
    const userVal = p !== 'off' ? maskDisplayName(row.user) : row.user;
    const uidVal = p !== 'off' ? (row.uid ? '***' : '') : row.uid;
    const medalVal = p === 'full' && row.medalName && row.medalLevel > 0 ? '*** Lv' + row.medalLevel : medal(row);
    const textVal = hideText && (chat || row.kind === 'sc') ? '（正文已隐藏）' : row.text;
    if (chat) return [roomVal, new Date(row.time).toISOString(), userVal, uidVal,
        guardNames[row.guardLevel] || '普通', level(row), medalVal, textVal, (row.emojis || []).map(e => cleanName(e.name || e.rawName)).join(' ')];
    const recordType = row.kind === 'guard' ? '大航海·' + (row.text || guardNames[row.guardLevel] || '舰长')
        : row.kind === 'sc' ? 'SC' : row.coinType === 'silver' ? '免费礼物' : '礼物';
    return [roomVal, new Date(row.time).toISOString(), recordType, userVal, uidVal,
        level(row), medalVal, textVal, row.kind === 'sc' ? 1 : row.quantity || 1, row.price, row.possibleDuplicate ? '疑似重复' : ''];
}

const { emojiKey, cleanName, cleanId, normalize, fullEmojiName } = require('./emojis.cjs');

function scope(params, table, filters = true, ready=false) {
    let indexed=false;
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
        if(table==='chats'&&params.get('advanced')==='1'){
   if(search?.trim()){
     const engine=require('./search.cjs');
     if(params.get('literal')==='1'){
       const literal=engine.messageLiteral(search,ready);
       add(literal.sql,...literal.args);
       indexed=literal.indexed;
     }else indexed=engine.filter(search,add,ready);
   }
   if(params.get('medal'))add("json_extract(payload,'$.medalName')=?",params.get('medal').slice(0,80));
   if(+params.get('level')>0)add("CAST(json_extract(payload,'$.medalLevel') AS INTEGER)>=?",+params.get('level'));
   if(params.get('emoji')==='1')add("json_array_length(payload,'$.emojis')>0");
 }else if (search) add('(instr(lower(text),lower(?))>0 OR instr(lower(user),lower(?))>0 OR uid=?)',
            search.slice(0, 200), search.slice(0, 200), search.slice(0, 40));
        const guard = params.get('guard');
        if (guard === 'any') add('guardLevel>0');
        else if (['0', '1', '2', '3'].includes(guard)) add('guardLevel=?', Number(guard));
        if (table === 'records') {
            const kind = params.get('kind');
            if (['gift', 'guard', 'sc'].includes(kind)) add('kind=?', kind);
            if (kind === 'gifts') add("kind IN ('gift','guard')");
            const lower = params.get('min'), upper = params.get('max');
            if (params.get('free') === '1') add("(kind='gift' AND (price=0 OR price IS NULL))");
            else {
                if (lower != null && lower.trim() !== '' && Number.isFinite(Number(lower))) add('price>=?', Number(lower));
                if (upper != null && upper.trim() !== '' && Number.isFinite(Number(upper))) add(params.get('maxInclusive') === '1' ? 'price<=?' : 'price<?', Number(upper));
            }
        }
    }
    return { indexed,where: clauses.length ? ' WHERE ' + clauses.join(' AND ') : '', args };
}

function pageStatement(table,params,ready=false){
        const { where, args,indexed } = scope(params, table,true,ready);
        const asc = params.get('order') === 'asc';
        const before = millis(params.get('before')), after = millis(params.get('after'));
        const page = before || after ? (where ? ' AND ' : ' WHERE ') + (before ? '(time,key)<(?,?)' : '(time,key)>(?,?)') : '';
        if (before || after) args.push(before || after, params.get(before ? 'beforeKey' : 'afterKey') || (before ? '\uffff' : ''));
        return {searchEngine:indexed?'fts5':'scan',sql:'SELECT payload FROM ' + table + where + page + ' ORDER BY time ' + (asc ? 'ASC,key ASC' : 'DESC,key DESC') + ' LIMIT ?',args};
}
class Queries {
    constructor(archive, options = {}) {
        this.archive = archive;
        this.rankSampleLimit = Number(options.rankSampleLimit) || RANK_SAMPLE_LIMIT;
        this.pageScanBudget = Number(options.pageScanBudget) || PAGE_SCAN_BUDGET;
        this.wordCache = new Map();
        this.tokenKeys = [];
        this.tokenNext = 0;
        this.roomTotals = new Map();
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
            this.tokenKeys.length = 0;
            this.tokenNext = 0;
            this.roomTotals.clear();
            this.rankCache.clear();
            this.statsCache.clear();
        }
        return dict;
    }

    tokens(row) {
        if (row.imageOnly || !row.text) return [];
        if (this.wordCache.has(row.text)) return this.wordCache.get(row.text);
        const result = words.extractWords(row.text);
        // Bounded FIFO. Restarting a Map iterator on every miss rescans deleted slots.
        const evicted = this.tokenKeys[this.tokenNext];
        if (evicted !== undefined) this.wordCache.delete(evicted);
        this.tokenKeys[this.tokenNext] = row.text;
        this.tokenNext = (this.tokenNext + 1) % 60000;
        this.wordCache.set(row.text, result);
        return result;
    }

    matchRank(row, rank, aliases = this.emojiAliases) {
        if (!rank) return true;
        const target = rank.slice(2);
        if (rank.startsWith('w:')) return this.tokens(row).includes(target);
        if (rank.startsWith('e:')) return (row.emojis || []).some(e => emojiKey(e) === target || (e.id && 'id:' + cleanId(e.id) === target) || 'name:' + fullEmojiName(e).toLowerCase() === target || aliases?.get(emojiKey(e)) === target);
        return true;
    }

    regexPage(params){
        const source=params.get('q');
        if(source.length>80)throw Object.assign(Error('正则最长 80 字符'),{status:400});
        const p=new URLSearchParams(params);
        p.delete('regex');p.delete('q');p.set('limit','1000');
        const page=this.page('chats',p),limit=pageSize(params);
        const values=page.items.map(r=>[r.text,r.user,r.uid].map(x=>String(x||'').slice(0,1024)));
        // Constant program. The pattern and the bounded input are data only.
        let hits;
        try{
          hits=require('node:vm').runInNewContext(
           "const re=new RegExp(source,'iu');values.map(row=>row.some(x=>re.test(x)))",
           {source,values},{timeout:100,contextCodeGeneration:{strings:false,wasm:false}});
        }catch(e){throw Object.assign(Error(e.code==='ERR_SCRIPT_EXECUTION_TIMEOUT'?'正则超出 100 ms 预算':'正则表达式无效'),{status:400})}
        const items=page.items.filter((_,i)=>hits[i]);
        if(items.length<=limit)return {...page,items};
        const last=items[limit-1];
        return {...page,items:items.slice(0,limit),next:[last.time,last.key],exhausted:false};
    }

    page(table, params) {
        if(table==='chats'&&params.get('regex')==='1'&&params.get('q'))return this.regexPage(params);
        const ready=table==='chats'&&params.get('advanced')==='1'&&require('./search.cjs').status(this.archive.db).state==='ready';
        const {sql,args,searchEngine}=pageStatement(table,params,ready);
        const rank = table === 'chats' ? params.get('rank') : null;
        const limit = pageSize(params);
        const budget = this.pageScanBudget;
        const items = [];
        let visited = 0;
        let cursor = null;
        if (rank) { this.dictionary(); if (rank.startsWith('e:')) this.ranks(params); }
        const statement = this.archive.sql(sql);
        for (const raw of statement.iterate(...args, rank ? budget + 1 : limit + 1)) {
            const row = dataOf(raw);
            if (items.length === limit || ++visited > budget) {
                cursor = items.length === limit ? items.at(-1) : cursor;
                return { searchEngine,items, next: cursor ? [cursor.time, cursor.key] : null, scanned: visited - 1, exhausted: false };
            }
            cursor = row;
            if (!this.matchRank(row, rank)) continue;
            if (row.emojis) row.emojis = row.emojis.map(normalize);
            items.push(row);
        }
        return { searchEngine,items, next: null, scanned: visited, exhausted: true };
    }

    timeline(params) {
        const asc = params.get('order') === 'asc';
        const chat = this.page('chats', params);
        const rec = this.page('records', params);
        const rows = [...chat.items.map(row => ({ ...row, kind: 'chat' })), ...rec.items]
            .sort((a, b) => (asc ? 1 : -1) * (a.time - b.time || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)));
        const items = rows.slice(0, pageSize(params));
        const last = items.at(-1);
        if (last) {
            return { items, next: (rows.length > items.length || chat.next || rec.next) ? [last.time, last.key] : null };
        }
        const cursors = [chat.next, rec.next].filter(Boolean);
        if (!cursors.length) return { items: [], next: null };
        cursors.sort((a, b) => (asc ? 1 : -1) * (a[0] - b[0] || (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0)));
        return { items: [], next: cursors[0] };
    }

    rankedParams(params, end) {
        const ranked = new URLSearchParams(params);
        ranked.delete('q');
        const window = params.get('window');
        if (['5', '10', '30'].includes(window)) { ranked.set('from', Math.max(millis(params.get('from')), end - Number(window) * 60000)); ranked.set('to', end); }
        return ranked;
    }

    _sceneScopeVersion(room, sceneParam) {
        if (room && sceneParam) {
            const scRev = sceneParam === 'unassigned' ? 0 : (this.archive.one('SELECT revision FROM scenes WHERE id=?', sceneParam)?.revision || 0);
            const dataRev = this.archive.sceneDataVersion(room, sceneParam);
            return `s:${room}:${sceneParam}:${scRev}:${dataRev}:${this.archive.mutationVersion}`;
        }
        return JSON.stringify(this.archive.roomDataSnapshot(room));
    }

    stats(params, now = Date.now(), hooks = {}) {
        const summaryOnly = params.get('summary') === '1';
        const room = roomId(params.get('room'));
        const sceneParam = params.get('scene') ? params.get('scene').slice(0, 100) : '';
        const windowParam = params.get('window') || 'all';
        const hasCustomRange = Boolean(millis(params.get('from')) || millis(params.get('to')));
        const sceneRow = sceneParam && sceneParam !== 'unassigned' && !summaryOnly
            ? this.archive.one('SELECT revision,payload FROM scenes WHERE id=?', sceneParam)
            : null;
        const scene = sceneRow ? dataOf(sceneRow) : null;
        const latestScene = summaryOnly ? null : (scene || (room ? this.archive.scenes(room)[0] : null));
        const active = summaryOnly ? false : this.archive.active(latestScene, now);
        const sceneState = scene ? SE.deriveSceneState(scene) : '';
        const cacheableFinished = Boolean(
            !summaryOnly && scene && sceneState === 'ENDED' && scene.endedAt > 0 && !active
            && !hasCustomRange && ['all', '5', '10', '30'].includes(windowParam)
        );
        const dictHash = summaryOnly ? '' : (this.dictionary(), this.dictRevision);
        const mutVer = this.archive.mutationVersion;
        const dataRev = scene ? this.archive.sceneDataVersion(scene.room, scene.id) : 0;

        if (cacheableFinished) {
            const cacheKey = JSON.stringify([scene.room, scene.id, windowParam]);
            const persisted = this.archive.one(
                'SELECT payload FROM scene_cache WHERE cacheKey=? AND cacheVer=? AND dictHash=? AND sceneRev=? AND dataRev=?',
                cacheKey, STATS_CACHE_VERSION, dictHash, sceneRow.revision, dataRev
            );
            if (persisted) {
                const cached = JSON.parse(persisted.payload);
                this.emojiAliases = new Map(cached.aliases || []);
                return cached.stats;
            }
        }

        const statsKey = !summaryOnly ? JSON.stringify([room, sceneParam, windowParam, params.get('from') || '', params.get('to') || '', active ? 1 : 0]) : '';
        const scopeVer = !summaryOnly ? this._sceneScopeVersion(room, sceneParam) : '';
        if (!summaryOnly) {
            const mem = this.statsCache.get(statsKey);
            if (mem && mem.dict === dictHash && mem.mutVer === mutVer) {
                if (mem.ver === scopeVer && (!active || Date.now()-mem.at < 10000)) {
                    this.emojiAliases = mem.aliases;
                    return mem.value;
                }
                // Short-term 10s reuse is allowed ONLY for active live scenes (>=5000 chats) and reports updatedAt;
                // historical/ended scenes never reuse stale versions (C03).
                if (active && mem.value.total >= 5000 && Date.now() - mem.at < 10000) {
                    this.emojiAliases = mem.aliases;
                    return { ...mem.value, updatedAt: mem.at, cachedLive: true };
                }
            }
        }

        // Cross-scene / multi-segment consistency check (C04): retry once if snapshot changes mid-read.
        let attempts = 0;
        for (;;) {
            attempts++;
            const snapBefore = !summaryOnly ? this._sceneScopeVersion(room, sceneParam) : '';
            const { where, args } = scope(params, 'chats', false);
            const count = this.archive.one("SELECT COUNT(*) AS total, COUNT(DISTINCT " + require('./analysis-common.cjs').identitySQL + ") AS uniqueUsers,COALESCE(SUM(guardLevel>0),0) AS guards,MAX(time) AS latest FROM chats" + where, ...args);
            const rec = this.archive.one("SELECT COUNT(*) AS records,COALESCE(SUM(kind='gift'),0) AS gifts,COALESCE(SUM(kind='guard'),0) AS guards,COALESCE(SUM(kind='sc'),0) AS sc,COALESCE(SUM(CASE WHEN kind='gift' THEN price ELSE 0 END),0) AS giftYuan,COALESCE(SUM(CASE WHEN kind='guard' THEN price ELSE 0 END),0) AS guardYuan,COALESCE(SUM(CASE WHEN kind='sc' THEN price ELSE 0 END),0) AS scYuan,MAX(time) AS latest FROM records" + where, ...args);
            rec.totalYuan = rec.giftYuan + rec.guardYuan + rec.scYuan;
            const latest = Math.max(count.latest || 0, rec.latest || 0) || null;
            if (summaryOnly) return { ...count, latest, records: rec };

            const inferredEnd = scene && sceneState === 'INFERRED_ENDED' && scene.estimatedEndedAt ? scene.estimatedEndedAt : 0;
            const end = millis(params.get('to')) || (active ? now : scene?.endedAt || inferredEnd || (scene ? Math.max(scene.lastLiveAt || 0, latest || 0) : latest) || latestScene?.lastLiveAt || now);
            const bucket = Math.floor(end / 60000) * 60000;
            const since = bucket - 9 * 60000;
            const bins = Array.from({ length: 10 }, (_unused, index) => ({ at: since + index * 60000, count: 0 }));
            const add = where ? ' AND ' : ' WHERE ';
            const data = this.archive.rows('SELECT CAST((time-?)/60000 AS INTEGER) AS bin,COUNT(*) AS count FROM chats' + where + add + 'time BETWEEN ? AND ? GROUP BY bin',
                since, ...args, since, end);
            for (const { bin, count: c } of data) if (bins[bin]) bins[bin].count = c;

            const ranked = this.rankedParams(params, end);
            const rank = this.ranks(ranked, { active });
            let nextStartedAt = 0;
            if (scene) {
                nextStartedAt = this.archive.one('SELECT startedAt FROM scenes WHERE room=? AND startedAt>? ORDER BY startedAt ASC LIMIT 1', scene.room, scene.startedAt)?.startedAt || 0;
            }
            const coverage = scene ? this.coverage(scene, end, nextStartedAt) : null;
            const result = {
                ...count, latest, rate: bins.at(-1).count, bins, records: rec, ...rank, coverage,
                rankFrom: millis(ranked.get('from')), rankTo: millis(ranked.get('to')),
                updatedAt: now
            };

            if (typeof hooks.beforeCacheWrite === 'function') hooks.beforeCacheWrite();

            const snapAfter = this._sceneScopeVersion(room, sceneParam);
            if (snapAfter !== snapBefore) {
                if (attempts < 2 && typeof hooks.beforeCacheWrite !== 'function') continue;
                // Data changed during computation: never write stale result into caches (C03 / C04).
                return result;
            }

            if (this.statsCache.size >= 24) this.statsCache.delete(this.statsCache.keys().next().value);
            this.statsCache.set(statsKey, { value: result, aliases: this.emojiAliases, ver: snapBefore, mutVer, dict: dictHash, at: Date.now() });

            if (cacheableFinished) {
                const cacheKey = JSON.stringify([scene.room, scene.id, windowParam]);
                try {
                    this.archive.writeSceneCacheIfCurrent({
                        cacheKey,
                        room: scene.room,
                        sceneId: scene.id,
                        dictHash,
                        sceneRev: sceneRow.revision,
                        dataRev,
                        mutationVersion: mutVer,
                        payload: JSON.stringify({ stats: result, aliases: [...(this.emojiAliases || [])] })
                    });
                } catch {}
            }
            return result;
        }
    }

    coverage(scene, end, nextSceneStartedAt = 0) {
        const state = SE.deriveSceneState(scene);
        const endUncertain = state === 'INFERRED_ENDED' && !scene.endedAt;
        const rawStop = scene.endedAt || (state === 'INFERRED_ENDED' && scene.estimatedEndedAt ? scene.estimatedEndedAt : end);
        const stop = nextSceneStartedAt > 0 && rawStop > nextSceneStartedAt ? nextSceneStartedAt : rawStop;

        // Exact coverage intervals (never merge short gaps into covered ratio - S06).
        const exactRanges = [];
        for (const [a, b] of rangesUnion(scene.coverage || [])) {
            const from = Math.max(a, scene.startedAt), to = Math.min(b, stop);
            if (to < from) continue;
            exactRanges.push([from, to]);
        }
        const exactGaps = [];
        for (let i = 1; i < exactRanges.length; i++) {
            if (exactRanges[i][0] > exactRanges[i - 1][1]) exactGaps.push([exactRanges[i - 1][1], exactRanges[i][0]]);
        }
        if (exactRanges.length && stop > exactRanges.at(-1)[1]) exactGaps.push([exactRanges.at(-1)[1], stop]);
        const exactCovered = exactRanges.reduce((sum, [a, b]) => sum + (b - a), 0);
        const durationMs = Math.max(0, stop - scene.startedAt);
        const observedRatio = durationMs > 0 ? exactCovered / durationMs : 0;

        let uncertainTail = null;
        let minRatio = endUncertain ? null : observedRatio;
        const pendingVerify = Boolean(endUncertain && scene.inferredSource === 'desktop-shutdown');
        if (endUncertain) {
            let upper = pendingVerify ? 0 : Math.max(stop, millis(scene.inferredAt));
            if (nextSceneStartedAt > 0) {
                upper = upper > 0 ? Math.min(upper, nextSceneStartedAt) : nextSceneStartedAt;
            }
            if (upper > stop) {
                uncertainTail = [stop, upper];
                const maxDurationMs = Math.max(0, upper - scene.startedAt);
                minRatio = maxDurationMs > 0 ? exactCovered / maxDurationMs : 0;
            } else if (pendingVerify && stop > 0) {
                uncertainTail = [stop, 0];
            }
        }
        const ratio = endUncertain ? null : observedRatio;

        // Display-folded intervals (<=60s folded for compact UI chips without altering exact ratio).
        const ranges = [];
        for (const [from, to] of exactRanges) {
            const last = ranges.at(-1);
            if (last && from - last[1] <= 60000) last[1] = Math.max(last[1], to);
            else ranges.push([from, to]);
        }
        if (ranges.length && !scene.endedAt && state !== 'INFERRED_ENDED' && stop - ranges.at(-1)[1] <= 60000) ranges.at(-1)[1] = stop;
        const initial = ranges.length && ranges[0][0] > scene.startedAt ? [scene.startedAt, ranges[0][0]] : !ranges.length ? [scene.startedAt, stop] : null;
        const gaps = [];
        for (let i = 1; i < ranges.length; i++) if (ranges[i][0] - ranges[i - 1][1] > 60000) gaps.push([ranges[i - 1][1], ranges[i][0]]);
        if (ranges.length && stop - ranges.at(-1)[1] > 60000) gaps.push([ranges.at(-1)[1], stop]);

        return {
            ...scene,
            sceneState: state,
            endUncertain,
            pendingVerify,
            coverage: ranges,
            rawCoverage: exactRanges,
            exactGaps,
            initial,
            gaps,
            uncertainTail,
            coveredMs: exactCovered,
            durationMs,
            ratio,
            observedRatio,
            minRatio,
            nextSceneStartedAt: nextSceneStartedAt || 0
        };
    }

    ranks(params, options = {}) {
        this.dictionary();
        const { where, args } = scope(params, 'chats', false);
        const room = roomId(params.get('room'));
        const sceneParam = params.get('scene') ? params.get('scene').slice(0, 100) : '';
        const ver = this._sceneScopeVersion(room, sceneParam);
        const mutVer = this.archive.mutationVersion;
        const scopeKey = JSON.stringify([where, args]);
        const cached = this.rankCache.get(scopeKey);
        if (cached && cached.dict === this.dictRevision && cached.mutVer === mutVer) {
            if (cached.ver === ver || (options.active && cached.value.sample >= 5000 && Date.now() - cached.at < 10000)) {
                this.emojiAliases = cached.aliases;
                return cached.value;
            }
        }
        const aliases = new Map();
        const emojiRows = [];
        const terms = new Map();
        const limit = this.rankSampleLimit;
        let sample = 0;
        let truncated = false;
        // Probe limit + 1 to detect exact truncation within the actual time window (P02).
        const statement = this.archive.sql(
            "SELECT text, CASE WHEN instr(payload,'\"emojis\":[{')>0 OR instr(payload,'\"emojis\": [')>0 OR instr(payload,'\"imageOnly\":true')>0 OR instr(payload,'\"imageOnly\": true')>0 THEN payload ELSE NULL END AS payload FROM chats" +
            where + ' ORDER BY time DESC,key DESC LIMIT ?'
        );
        for (const raw of statement.iterate(...args, limit + 1)) {
            if (sample >= limit) {
                truncated = true;
                break;
            }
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
        const value = { sample, sampleLimit: limit, truncated, wordRank, emojiRank };
        if (this.rankCache.size >= 24) this.rankCache.delete(this.rankCache.keys().next().value);
        this.rankCache.set(scopeKey, { value, aliases, ver, mutVer, dict: this.dictRevision, at: Date.now() });
        return value;
    }

    async export(table, params, response) {
        const chat = table === 'chats';
        const rank = chat ? params.get('rank') : null;
        if (rank) { this.dictionary(); if (rank.startsWith('e:')) this.ranks(params); }
        const aliases = this.emojiAliases;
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
            const matched = rows.map(dataOf).filter(row => this.matchRank(row, rank, aliases));
            if (!matched.length) continue;
            const block = matched.map(row => csvValues(row, chat).map(cell).join(',')).join('\r\n') + '\r\n';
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

async function exportPages(reader,table,params,response){
 const chat=table==='chats',p=new URLSearchParams(params);
 const privacy=p.get('privacy')||'off';
 const hideText=p.get('hideText')==='1';
 for(const k of ['liveWindow','before','beforeKey','after','afterKey','privacy','hideText'])p.delete(k);
 p.set('order','asc');p.set('limit','1000');
 response.write('\uFEFF'+(chat?chatColumns:recordColumns).map(cell).join(',')+'\r\n');
 while(!response.destroyed){
  const {items,next}=await reader.run(table,p);
  const block=items.map(row=>csvValues(row,chat,privacy,{hideText}).map(cell).join(',')+'\r\n').join('');
  if(response.destroyed)return;
  if(block&&!response.write(block)){
    const controller=new AbortController(),options={signal:controller.signal};
    try{await Promise.race([once(response,'drain',options),once(response,'close',options)])}
    finally{controller.abort()}
  }
  if(!next)break;
  p.set('after',next[0]);p.set('afterKey',next[1]);
 }
 response.end();
}
module.exports = { exportPages,pageStatement, Queries, emojiKey, csvValues, maskDisplayName, scope, RANK_SAMPLE_LIMIT, PAGE_SCAN_BUDGET };
