'use strict';

const { DatabaseSync } = require('node:sqlite');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { isSea, getAsset } = require('node:sea');
const { CONFIG_SCHEMA } = require('./original-config.cjs');

const {stripUpower,cleanName,cleanId,imageKey,mergeEmojis,fullEmojiName} = require('./emojis.cjs');
const D = require('./deletions.cjs');
const G = require('./guards.cjs');
const {randomUUID}=require('node:crypto');
const {parseCustomList, sortWordsAlphaPinyin} = require('./words.cjs');
const normalizedName = s => String(s||'').normalize('NFKC').trim().toLowerCase();
const samePerson = (a,b) => a.uid && b.uid ? a.uid===b.uid : named(a.user) && named(b.user) && normalizedName(a.user)===normalizedName(b.user);
const normChatText = s => stripUpower(s).trim();
function isPureEmoteChat(row) {
    const emojis = Array.isArray(row?.emojis) ? row.emojis : [];
    if (!emojis.length) return false;
    if (row.imageOnly) return true;
    const text = normChatText(row.text);
    if (!text) return true;
    if (emojis.length === 1) {
        const e = emojis[0];
        const stripped = text.replace(/^\[|\]$/g, '').trim();
        return /^\[[^\[\]\r\n]{1,150}\]$/.test(text)
            || cleanId(stripped) === cleanId(e.id || e.rawName || e.fullName || e.name)
            || (cleanName(stripped) && cleanName(stripped).toLowerCase() === cleanName(e.name || e.rawName || e.fullName || e.id).toLowerCase());
    }
    return false;
}
function chatEmoteSignals(row) {
    const out = new Set();
    for (const e of (row?.emojis || [])) {
        const img = imageKey(e.image); if (img) out.add(img);
        const id = cleanId(e.id); if (id) out.add('id:' + id);
        const full = fullEmojiName(e).toLowerCase(); if (full) out.add('full:' + full);
        const name = cleanName(e.name || e.rawName || e.fullName || e.id).toLowerCase(); if (name) out.add('name:' + name);
    }
    return out;
}
function sameChatContent(a, b) {
    const ta = normChatText(a?.text), tb = normChatText(b?.text);
    if (ta === tb) return true;
    if (isPureEmoteChat(a) && isPureEmoteChat(b)) {
        const sa = chatEmoteSignals(a), sb = chatEmoteSignals(b);
        for (const sig of sa) if (sb.has(sig)) return true;
    }
    return false;
}
const normalizeDict = v => sortWordsAlphaPinyin(parseCustomList(v)).join('\n');
const kinds = ['gift', 'guard', 'sc'];
const dictKeys = ['toolbox.customWords', 'toolbox.ignoreWords'];
const defaultSettings = Object.fromEntries(Object.entries(CONFIG_SCHEMA).map(([key, value]) => [key, value.default]));
const roomId = value => /^[1-9]\d{0,17}$/.test(String(value ?? '')) ? String(value) : '';
const millis = value => Number.isSafeInteger(Number(value)) && Number(value) > 0 && Number(value) <= 8640000000000000 ? Number(value) : 0;
const str = (value, max = 4096) => String(value ?? '').slice(0, max);
const dataOf = value => value ? JSON.parse(value.payload) : null;
const present = value => value && value !== '0' && value !== '未知用户';
const named = value => present(value) && !/[*＊]{2,}/.test(value);

function rangesUnion(ranges) {
    const grouped = [];
    const valid = ranges.filter(range => Array.isArray(range) && millis(range[0]) && millis(range[1]) >= millis(range[0]));
    for (const [from, to] of valid.map(values => values.map(Number)).sort((a, b) => a[0] - b[0])) {
        const last = grouped.at(-1);
        if (last && from <= last[1]) last[1] = Math.max(last[1], to);
        else grouped.push([from, to]);
    }
    return grouped;
}

function validSetting(key, value) {
    if (!Object.hasOwn(CONFIG_SCHEMA, key)) return undefined;
    const meta = CONFIG_SCHEMA[key];
    if (meta.type === 'boolean') return typeof value === 'boolean' ? value : undefined;
    if (meta.type === 'number') {
        if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
        return Math.max(meta.min, Math.min(meta.max, Math.round(value)));
    }
    return meta.values.includes(value) ? value : undefined;
}

const SCENE_GAP_LIMIT = 2 * 3600 * 1000;
const ENDED_REOPEN_GRACE = 10 * 60 * 1000;

function mergeScene(old, row) {
    const oldEnd = old ? (old.endedAt || old.lastLiveAt || old.startedAt) : 0;
    const staleRevival = Boolean(old && (
        (old.endedAt > 0 && row.lastLiveAt - old.endedAt > ENDED_REOPEN_GRACE) ||
        (oldEnd > 0 && row.lastLiveAt - oldEnd > SCENE_GAP_LIMIT)
    ));
    const ordered = new Map();
    for (const item of [old, staleRevival ? null : row]) {
        if (!item) continue;
        const entries = Array.isArray(item.titleHistory) && item.titleHistory.length
            ? item.titleHistory : [{ title: item.title, at: item.lastLiveAt || item.startedAt }];
        for (const entry of entries) {
            const title = str(entry?.title, 400).trim();
            const at = millis(entry?.at);
            if (title && at) ordered.set(JSON.stringify([at, title]), { title, at });
        }
    }
    const titleHistory = [...ordered.values()].sort((a, b) => a.at - b.at || a.title.localeCompare(b.title))
        .filter((entry, index, history) => index === 0 || history[index - 1].title !== entry.title);
    const oldCov = Array.isArray(old?.coverage) ? old.coverage : [];
    const maxOldCovEnd = oldCov.length ? Math.max(...oldCov.map(r => r[1])) : oldEnd;
    const incomingCov = (Array.isArray(row.coverage) ? row.coverage : []).filter(([a]) =>
        !old || !maxOldCovEnd || a <= maxOldCovEnd + SCENE_GAP_LIMIT
    );
    const mergedLast = staleRevival ? old.lastLiveAt : Math.max(old?.lastLiveAt || 0, row.lastLiveAt);
    const mergedEnded = staleRevival
        ? (old.endedAt || old.lastLiveAt)
        : (old?.endedAt && row.endedAt && row.endedAt - old.endedAt > SCENE_GAP_LIMIT ? old.endedAt : Math.max(old?.endedAt || 0, row.endedAt));
    return {
        ...old, ...(staleRevival ? {} : row), titleHistory, title: titleHistory.at(-1)?.title || '',
        anchorName: row.anchorName || old?.anchorName || '',
        lastLiveAt: mergedLast,
        endedAt: mergedEnded,
        coverage: rangesUnion([...oldCov, ...incomingCov])
    };
}

function mergeEvent(old, row) {
    if (!old) return row;
    const result = { ...old, ...row, time: old.time || row.time };
    if (row.sceneId === 'unassigned' && old.sceneId) result.sceneId = old.sceneId;
    if (present(old.uid) && !present(row.uid)) result.uid = old.uid;
    if (named(old.user) && !named(row.user)) result.user = old.user;
    for (const key of ['medalName', 'medalLevel', 'medalGuard', 'wealthLevel', 'guardLevel', 'orderId', 'stamp']) {
        if (!row[key] && old[key]) result[key] = old[key];
    }
    if (row.emojis || old.emojis) {
        result.emojis = mergeEmojis(old.emojis || [], row.emojis || []);
        result.text = normChatText(result.text);
        if ((old.imageOnly || row.imageOnly) && isPureEmoteChat(old) && isPureEmoteChat(row)) result.imageOnly = true;
    }
    if (old.priceExact && !row.priceExact) {
        Object.assign(result, { price: old.price, priceExact: true, unit: old.unit, guardCommand: old.guardCommand });
    } else if (row.price == null && old.price != null) {
        result.price = old.price;
    }
    return result;
}
function isDomGift(row) {
    return row?.kind === 'gift' && (row.source === 'dom' || /\|gift\|(?:dom|banner)\|/.test(String(row.key || '')));
}
function sameGiftEvent(a, b) {
    if (!a || !b || a.kind !== 'gift' || b.kind !== 'gift') return false;
    const ta = String(a.text || '').trim().toLowerCase(), tb = String(b.text || '').trim().toLowerCase();
    if (!ta || ta !== tb) return false;
    if (Math.max(1, Number(a.quantity) || 1) !== Math.max(1, Number(b.quantity) || 1)) return false;
    return samePerson(a, b);
}
function giftTidOf(key) {
    const m = String(key || '').match(/^\d+\|gift\|([^|[\]]+)\|/);
    return m && m[1] !== 'dom' && m[1] !== 'banner' ? m[1] : '';
}

class Archive {
    constructor(filename) {
        this.db = new DatabaseSync(filename);
        const schema = isSea() ? getAsset('schema.sql', 'utf8') : readFileSync(join(__dirname, 'schema.sql'), 'utf8');
        this.db.exec(schema);
        this.statements = new Map();
        this.change = Number(this.one("SELECT value FROM metadata WHERE key='revision'").value);
        this.dataVersion = 0;
        this.mutationVersion = 0;
        this.roomVersions = new Map();
        this.roomsCache = null;
        if(!this.rows('PRAGMA table_info(monitored_rooms)').some(column=>column.name==='uid')){
            this.atomic(()=>{
                this.run("ALTER TABLE monitored_rooms ADD COLUMN uid TEXT NOT NULL DEFAULT ''");
                for(const row of this.rows('SELECT room,uid FROM anchor_history')){
                    const uid=roomId(row.uid);
                    if(uid)this.run("UPDATE monitored_rooms SET uid=? WHERE room=? AND uid=''",uid,this.canonical(row.room));
                }
            });
        }
        if (!this.one("SELECT value FROM metadata WHERE key='chat-dedup-161'")) this.atomic(() => {
            let after='';
            for (;;) {
                const rows=this.rows("SELECT key,payload FROM chats WHERE key>? AND key LIKE '%:local:%' ORDER BY key LIMIT 400",after);
                if (!rows.length) break;
                for (const raw of rows) if(this.one('SELECT key FROM chats WHERE key=?',raw.key)) this.upsert('chats',dataOf(raw));
                after=rows.at(-1).key;
            }
            this.run("INSERT INTO metadata VALUES ('chat-dedup-161','1')");
        });
        if (!this.one("SELECT value FROM metadata WHERE key='guard-dedup-164'")) this.atomic(() => {
            // Replay only guard rows from a private SQLite snapshot. No data is
            // deleted outside this transaction, and no user tombstones are made.
            this.db.exec("CREATE TEMP TABLE guard_migration AS SELECT key,time,payload FROM records WHERE kind='guard'; CREATE INDEX guard_migration_order ON guard_migration(time,key)");
            this.run("DELETE FROM records WHERE kind='guard'");
            let afterTime=0,afterKey='';
            for (;;) {
                const rows=this.rows("SELECT key,time,payload FROM guard_migration WHERE (time,key)>(?,?) ORDER BY time,key LIMIT 400",afterTime,afterKey);
                if(!rows.length)break;
                for(const r of rows)if(!this.upsert('records',dataOf(r)))throw Error('Invalid guard migration row: '+r.key);
                afterTime=rows.at(-1).time;afterKey=rows.at(-1).key;
            }
            this.db.exec('DROP TABLE guard_migration');
            this.run("INSERT INTO metadata VALUES ('guard-dedup-164','1')");
            this.dataVersion++;
        });
        if (!this.one("SELECT value FROM metadata WHERE key='chat-emote-dedup-166'")) this.atomic(() => {
            // Strip leaked upower_ protocol prefixes and coalesce dual-source emote duplicates.
            let after='';
            for (;;) {
                const rows=this.rows("SELECT key,payload FROM chats WHERE key>? AND (text LIKE '%upower_[%' OR key LIKE '%:local:%') ORDER BY key LIMIT 400",after);
                if (!rows.length) break;
                for (const raw of rows) if(this.one('SELECT key FROM chats WHERE key=?',raw.key)) this.upsert('chats',dataOf(raw));
                after=rows.at(-1).key;
            }
            this.run("INSERT INTO metadata VALUES ('chat-emote-dedup-166','1')");
            this.dataVersion++;
        });
        if (!this.one("SELECT value FROM metadata WHERE key='gift-dom-dedup-166'")) this.atomic(() => {
            // Remove legacy DOM fallback gift rows that duplicate a canonical WS gift within 10s (e.g., logged-in self-gifts).
            const domRows = this.rows("SELECT key,room,time,payload FROM records WHERE kind='gift' AND (key LIKE '%|gift|dom|%' OR key LIKE '%|gift|banner|%' OR json_extract(payload,'$.source')='dom') ORDER BY time,key");
            for (const raw of domRows) {
                const dom = dataOf(raw);
                const nearby = this.rows("SELECT key,payload FROM records WHERE room=? AND kind='gift' AND time BETWEEN ? AND ? AND key!=?", dom.room, dom.time - 10000, dom.time + 10000, dom.key).map(dataOf);
                if (nearby.some(other => !isDomGift(other) && sameGiftEvent(dom, other))) {
                    this.run('DELETE FROM records WHERE key=?', dom.key);
                }
            }
            this.run("INSERT INTO metadata VALUES ('gift-dom-dedup-166','1')");
            this.dataVersion++;
        });
    }
    sql(query) {
        if (!this.statements.has(query)) this.statements.set(query, this.db.prepare(query));
        return this.statements.get(query);
    }
    one(query, ...args) { return this.sql(query).get(...args); }
    rows(query, ...args) { return this.sql(query).all(...args); }
    run(query, ...args) { return this.sql(query).run(...args); }
    atomic(fn) {
        const previous = this.change;
        this.db.exec('BEGIN IMMEDIATE');
        try {
            const result = fn();
            if (this.change !== previous) this.run("UPDATE metadata SET value=? WHERE key='revision'", String(this.change));
            this.db.exec('COMMIT');
            return result;
        } catch (error) {
            this.db.exec('ROLLBACK');
            this.change = previous;
            throw error;
        }
    }
    canonical(room) {
        return this.one('SELECT room FROM room_aliases WHERE alias=?', room)?.room || room;
    }
    remember(meta) {
        const room = roomId(meta?.room);
        const uid = roomId(meta?.uid);
        const name = str(meta?.anchorName, 200);
        const now = Date.now();
        if (room) {
            const prior = uid ? this.one('SELECT anchorName FROM anchor_uid_history WHERE uid=?', uid) : null;
            this.run("INSERT INTO anchor_history VALUES (?,?,?,?) ON CONFLICT(room) DO UPDATE SET uid=CASE WHEN excluded.uid!='' THEN excluded.uid ELSE uid END,anchorName=CASE WHEN excluded.anchorName!='' THEN excluded.anchorName ELSE anchorName END,lastUsedAt=excluded.lastUsedAt",
                this.canonical(room), uid, name || prior?.anchorName || '', now);
            if (uid) this.run('DELETE FROM anchor_uid_history WHERE uid=?', uid);
        } else if (uid) {
            // A transient room lookup failure must not discard a previously known room mapping.
            const updated = this.run("UPDATE anchor_history SET anchorName=CASE WHEN ?!='' THEN ? ELSE anchorName END,lastUsedAt=? WHERE uid=?", name, name, now, uid);
            if (!updated.changes) this.run("INSERT INTO anchor_uid_history VALUES (?,?,?) ON CONFLICT(uid) DO UPDATE SET anchorName=CASE WHEN excluded.anchorName!='' THEN excluded.anchorName ELSE anchorName END,lastUsedAt=excluded.lastUsedAt", uid, name, now);
        }
    }
    history() {
        return this.rows("SELECT room,uid,anchorName,lastUsedAt FROM anchor_history UNION ALL SELECT '',uid,anchorName,lastUsedAt FROM anchor_uid_history AS u WHERE NOT EXISTS (SELECT 1 FROM anchor_history AS r WHERE r.uid=u.uid) ORDER BY lastUsedAt DESC LIMIT 200");
    }
    forgetHistory(mode,value) {
        if(!['room','uid','all'].includes(mode)||(mode!=='all'&&!roomId(value)))throw D.fail('无效输入历史删除参数');
        return this.atomic(()=>{
            if(mode==='all'){
                this.run('DELETE FROM anchor_history');this.run('DELETE FROM anchor_uid_history');
            }else if(mode==='room'){
                this.run('DELETE FROM anchor_history WHERE room=?',this.canonical(String(value)));
            }else{
                this.run('DELETE FROM anchor_uid_history WHERE uid=?',String(value));
                this.run("UPDATE anchor_history SET uid='' WHERE uid=?",String(value));
            }
            return this.history();
        });
    }
    active(scene, now=Date.now()) { return !!scene && !scene.endedAt && now-(scene.coverage?.at(-1)?.[1]||0)<=60000; }
    watched() { return this.rows('SELECT * FROM monitored_rooms ORDER BY addedAt, room'); }
    watch(meta, enabled = true) {
        this.atomic(() => {
            if (meta.entered !== meta.room) this.addAlias(meta.entered, meta.room);
            this.remember(meta);
            this.run("INSERT INTO monitored_rooms(room,entered,enabled,anchorName,title,addedAt,uid) VALUES (?,?,?,?,?,?,?) ON CONFLICT(room) DO UPDATE SET enabled=excluded.enabled, anchorName=CASE WHEN excluded.anchorName!='' THEN excluded.anchorName ELSE monitored_rooms.anchorName END, title=CASE WHEN excluded.title!='' THEN excluded.title ELSE monitored_rooms.title END, uid=CASE WHEN excluded.uid!='' THEN excluded.uid ELSE monitored_rooms.uid END",
                meta.room, meta.entered, Number(enabled), meta.anchorName || '', meta.title || '', Date.now(), roomId(meta.uid));
        });
        this.roomsCache = null;
    }
    updateWatchedMeta(room,meta) {
        this.run("UPDATE monitored_rooms SET title=?,anchorName=?,uid=CASE WHEN ?!='' THEN ? ELSE uid END WHERE room=?",
            meta.title||'',meta.anchorName||'',roomId(meta.uid),roomId(meta.uid),room);
    }
    addAlias(alias, room) {
        if(alias===room||this.canonical(alias)===room)return;
        this.run('INSERT INTO room_aliases VALUES (?,?) ON CONFLICT(alias) DO UPDATE SET room=excluded.room', alias, room);
        D.rehome(this,alias,room);
        for (const table of ['scenes', 'chats', 'records']) {
            const pk = table === 'scenes' ? 'id' : 'key';
            let after = '';
            for (;;) {
                const rows = this.rows('SELECT ' + pk + ' AS id,payload FROM ' + table + ' WHERE room=? AND ' + pk + '>? ORDER BY ' + pk + ' LIMIT 300', alias, after);
                if (!rows.length) break;
                for (const row of rows) {
                    this.upsert(table, dataOf(row));
                    this.run('DELETE FROM ' + table + ' WHERE ' + pk + '=?', row.id);
                }
                after = rows.at(-1).id;
            }
        }
        for(const mapping of this.rows("SELECT alias,canonical FROM guard_aliases WHERE alias LIKE ? OR canonical LIKE ?",alias+'|%',alias+'|%')){
            const normalize=k=>k.startsWith(alias+'|')?room+k.slice(alias.length):k;
            const from=normalize(mapping.alias),to=normalize(mapping.canonical);
            const target=this.one('SELECT canonical FROM guard_aliases WHERE alias=?',to)?.canonical||to;
            if(from!==target)this.run('INSERT INTO guard_aliases VALUES (?,?) ON CONFLICT(alias) DO UPDATE SET canonical=excluded.canonical',from,target);
        }
        this.dataVersion++;
        this.mutationVersion++;
        this.bumpRoom(alias);
        this.bumpRoom(room);
        this.invalidateSceneCache(alias);
        this.invalidateSceneCache(room);
        this.roomsCache = null;
    }
    scope(row, room) {
        if (typeof row.sceneId === 'string' && row.sceneId.startsWith(room + ':') && millis(row.sceneId.slice(room.length + 1))) return row.sceneId;
        if (row.sceneId && row.sceneId !== 'unassigned') return 'unassigned';
        const latest = this.one('SELECT id,endedAt,lastLiveAt FROM scenes WHERE room=? AND startedAt<=? ORDER BY startedAt DESC LIMIT 1', room, row.time);
        if (!latest) return 'unassigned';
        if (latest.endedAt ? latest.endedAt >= row.time : latest.lastLiveAt + 60000 >= row.time) return latest.id;
        return 'unassigned';
    }
    upsert(table, input) {
        const supplied = roomId(input?.room);
        if (!supplied) return false;
        const room = this.canonical(supplied);
        if (table === 'scenes') {
            const startedAt = millis(input.startedAt);
            if (!startedAt || input.id !== supplied + ':' + startedAt) return false;
            const id = room + ':' + startedAt;
            const row = { ...input, room, id, startedAt, coverage: Array.isArray(input.coverage) ? input.coverage : [],
                lastLiveAt: Math.max(millis(input.lastLiveAt), startedAt),
                endedAt: millis(input.endedAt) ? Math.max(millis(input.endedAt), startedAt) : 0 };
            if(D.deleted(this,'scenes',row))return true;
            const old = this.one('SELECT payload FROM scenes WHERE id=?', id);
            const built = mergeScene(dataOf(old), row);
            const payload = JSON.stringify(built);
            if (old?.payload === payload) return true;
            this.run('INSERT INTO scenes VALUES (?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET lastLiveAt=excluded.lastLiveAt,endedAt=excluded.endedAt,revision=excluded.revision,payload=excluded.payload',
                id, room, startedAt, built.lastLiveAt, built.endedAt, ++this.change, payload);
            if (!old) {
                for (const t of ['chats', 'records']) {
                    const bounds=[room,startedAt,built.endedAt||built.lastLiveAt+60000];
                    if(this.one("SELECT 1 AS yes FROM deletions WHERE room=? AND sceneId=? AND scope='scene' LIMIT 1",room,id)){
                        const rows=this.rows("SELECT key,payload FROM "+t+" WHERE room=? AND sceneId='unassigned' AND time BETWEEN ? AND ?",...bounds);
                        for(const r of rows) if(D.deleted(this,t,{...dataOf(r),sceneId:id}))this.run('DELETE FROM '+t+' WHERE key=?',r.key);
                    }
                    this.run("UPDATE " + t + " SET sceneId=?,payload=json_set(payload,'$.sceneId',?) WHERE room=? AND sceneId='unassigned' AND time BETWEEN ? AND ?",id,id,...bounds);
                }
            }
            return true;
        }

        const separator = table === 'chats' ? ':' : '|';
        const prefix = supplied + separator;
        if (typeof input.key !== 'string' || !input.key.startsWith(prefix) || input.key.length > 2048) return false;
        let key = room + separator + input.key.slice(prefix.length);
        const time = millis(input.time);
        if (!time) return false;
        const row = { ...input, key, room, time, uid: present(input.uid) ? str(input.uid, 40) : '',
            user: str(input.user || '未知用户', 200), text: str(input.text),
            guardLevel: [1, 2, 3].includes(Number(input.guardLevel)) ? Number(input.guardLevel) : 0 };
        if (supplied !== room && String(row.sceneId || '').startsWith(supplied + ':')) {
            row.sceneId = room + row.sceneId.slice(supplied.length);
        }
        const priorScope=row.sceneId;
        row.sceneId = this.scope(row, room);
        if(D.deleted(this,table,row,[input.key]) || (priorScope==='unassigned'&&row.sceneId!=='unassigned'&&D.deleted(this,table,{...row,sceneId:'unassigned'},[input.key])))return true;

        if (table === 'chats') {
            if (!key.startsWith(room + ':dmid:') && !key.startsWith(room + ':local:')) return false;
            row.text = normChatText(row.text);
            row.emojis = mergeEmojis(Array.isArray(input.emojis) ? input.emojis.slice(0,100) : []);
            const local = k => k.startsWith(room+':local:');
            const original = key;
            if (present(row.id) && String(row.id).length <= 150) key = room+':dmid:'+row.id;
            else key = this.one('SELECT canonical FROM chat_aliases WHERE alias=?',key)?.canonical || key;
            if(D.deleted(this,table,{...row,key},[original]))return true;
            const own = this.one('SELECT payload FROM chats WHERE key=?',key);
            const candidates = this.rows('SELECT key,payload FROM chats WHERE room=? AND time BETWEEN ? AND ? AND key!=? ORDER BY ABS(time-?),key',room,time-5000,time+5000,key,time)
                .filter(x=> {
                    if (!(local(key)||local(x.key))) return false;
                    const other = dataOf(x);
                    if (local(key)&&local(x.key)&&Math.abs(other.time-time)>3000) return false;
                    return samePerson(row,other) && sameChatContent(row,other);
                });
            // Never merge two different platform message IDs. Choose nearest candidate and resolve retries through aliases.
            const matches = local(key) ? candidates.filter(x=>!local(x.key)) : candidates.filter(x=>local(x.key));
            const selected = matches[0] || (local(key)?candidates.find(x=>local(x.key)):null);
            const merged = [];
            if (original!==key && local(original)) {
                const previous=this.one('SELECT payload FROM chats WHERE key=?',original);
                if(previous) merged.push(dataOf(previous));
            }
            if (selected) {
                if (local(key) && !local(selected.key)) {
                    if (own) merged.push(dataOf(own));
                    key=selected.key;
                } else if(local(key)&&local(selected.key)) {
                    if(own) merged.push(dataOf(own));
                    key=selected.key;
                } else merged.push(dataOf(selected));
            }
            const canonicalRow=this.one('SELECT payload FROM chats WHERE key=?',key);
            let combined=merged.reduce((old,x)=>mergeEvent(old,x),null);
            combined=mergeEvent(combined,row);
            if(canonicalRow) combined=mergeEvent(dataOf(canonicalRow),combined);
            Object.assign(row,combined,{key,id:local(key)?'':key.slice((room+':dmid:').length)});
            if(!local(key)) row.time=canonicalRow?dataOf(canonicalRow).time:local(original)?row.time:time;
            if(D.deleted(this,table,row,[original,key,...merged.map(x=>x.key)]))return true;
            for(const alias of new Set([original,...merged.map(x=>x.key),...(selected?[selected.key]:[])])) {
                if(alias===key || !local(alias)) continue;
                this.run('UPDATE chat_aliases SET canonical=? WHERE canonical=?',key,alias);
                this.run('INSERT INTO chat_aliases VALUES (?,?) ON CONFLICT(alias) DO UPDATE SET canonical=excluded.canonical',alias,key);
                this.run('DELETE FROM chats WHERE key=?',alias);
            }
        } else {
            if (!kinds.includes(row.kind) || !key.startsWith(room + '|' + row.kind + '|')) return false;
            row.price = input.price != null && Number.isFinite(Number(input.price)) && Number(input.price) >= 0 ? Number(input.price) : null;
            if (row.kind === 'gift') {
                if (row.comboId) {
                    const combo = str(row.comboId, 200);
                    row.comboId = combo;
                    if (row.isCombo === true) {
                        const detail = this.one("SELECT key FROM records WHERE room=? AND kind='gift' AND json_extract(payload,'$.comboId')=? AND COALESCE(json_extract(payload,'$.isCombo'),0)=0 LIMIT 1", room, combo);
                        if (detail) return true;
                    } else {
                        // Detailed gifts replace the aggregate fallback regardless of arrival order.
                        this.run("DELETE FROM records WHERE room=? AND kind='gift' AND json_extract(payload,'$.comboId')=? AND json_extract(payload,'$.isCombo')=1", room, combo);
                    }
                }
                const nearby = this.rows("SELECT key,payload FROM records WHERE room=? AND kind='gift' AND time BETWEEN ? AND ? AND key!=?", room, time - 10000, time + 10000, key).map(dataOf);
                if (isDomGift(row)) {
                    // Never let an optimistic DOM fallback (common for the logged-in user's own gifts) duplicate a WS gift.
                    if (nearby.some(other => !isDomGift(other) && sameGiftEvent(row, other))) return true;
                } else {
                    const tid = giftTidOf(key);
                    if (tid) {
                        const dupTid = nearby.find(other => !isDomGift(other) && giftTidOf(other.key) === tid && sameGiftEvent(row, other));
                        if (dupTid) {
                            const merged = mergeEvent(dupTid, { ...row, key: dupTid.key });
                            this.run('UPDATE records SET sceneId=?,time=?,uid=?,user=?,text=?,price=?,guardLevel=?,payload=? WHERE key=?',
                                merged.sceneId, merged.time, merged.uid, merged.user, merged.text, merged.price, merged.guardLevel, JSON.stringify(merged), dupTid.key);
                            return true;
                        }
                    }
                    if (row.isCombo === true && !row.comboId && nearby.some(other => !isDomGift(other) && other.isCombo !== true && sameGiftEvent(row, other))) {
                        return true;
                    }
                    // When the canonical WS gift arrives (typically 1-2s after local DOM self-gift), replace any matching DOM fallback row.
                    for (const other of nearby) {
                        if (isDomGift(other) && sameGiftEvent(row, other)) {
                            this.run('DELETE FROM records WHERE key=?', other.key);
                            for (const f of ['medalName', 'medalLevel', 'medalGuard', 'wealthLevel', 'guardLevel']) {
                                if (!row[f] && other[f]) row[f] = other[f];
                            }
                            if (!present(row.uid) && present(other.uid)) row.uid = other.uid;
                        }
                    }
                }
            }
        }

        if(table==='records'&&row.kind==='guard')return this.upsertGuard(row);
        const old = this.one('SELECT payload FROM ' + table + ' WHERE key=?', key);
        const built = table === 'chats' ? row : mergeEvent(dataOf(old), row);
        const payload = JSON.stringify(built);
        if (old?.payload === payload) return true;
        const columns = [key, room, built.sceneId, built.time, built.uid, built.user, built.text];
        if (table === 'chats') {
            this.run('INSERT INTO chats VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(key) DO UPDATE SET sceneId=excluded.sceneId,time=excluded.time,uid=excluded.uid,user=excluded.user,text=excluded.text,guardLevel=excluded.guardLevel,payload=excluded.payload', ...columns, built.guardLevel, payload);
        } else {
            this.run('INSERT INTO records VALUES (?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(key) DO UPDATE SET sceneId=excluded.sceneId,time=excluded.time,uid=excluded.uid,user=excluded.user,text=excluded.text,price=excluded.price,guardLevel=excluded.guardLevel,payload=excluded.payload', ...columns, built.kind, built.price, built.guardLevel, payload);
        }
        return true;
    }
    upsertGuard(row) {
        const original=row.key;
        row.orderId=G.guardOrder(row);row.guardCommands=G.guardCommands(row);
        const existingAlias=this.one('SELECT canonical FROM guard_aliases WHERE alias=?',original)?.canonical;
        const orderKey=row.orderId?row.room+'|guard|order|'+row.orderId:'';
        // Resolve retries before looking for complementary commands.
        let key=existingAlias||orderKey||original;
        if(D.deleted(this,'records',{...row,key},[original,orderKey]))return true;
        let old=dataOf(this.one('SELECT payload FROM records WHERE key=?',key));
        if(existingAlias&&!old) {
            // Map entries survive user deletion; never resurrect an old key.
            if(D.deleted(this,'records',{...row,key},[original]))return true;
            // Room rehoming or an interrupted pre-164 build may leave a stale map.
            key=orderKey||original;
            old=dataOf(this.one('SELECT payload FROM records WHERE key=?',key));
        }
        if(!old&&key!==original)old=dataOf(this.one('SELECT payload FROM records WHERE key=?',original));
        if(!old&&row.guardLevel){
            const candidates=this.rows("SELECT payload FROM records WHERE room=? AND kind='guard' AND guardLevel=? AND time BETWEEN ? AND ? ORDER BY time,key",row.room,row.guardLevel,row.time-G.GUARD_WINDOW,row.time+G.GUARD_WINDOW).map(dataOf);
            old=G.guardCandidate(row,candidates);
        }
        // Never allow a stale alias or non-order key to overwrite a different order.
        if(old&&G.guardOrder(old)&&row.orderId&&G.guardOrder(old)!==row.orderId)old=null;
        const built=G.mergeGuard(old,row);key=built.key;
        if(D.deleted(this,'records',built,[original,old?.key,orderKey]))return true;
        const aliasKeys=new Set([original,old?.key,existingAlias].filter(k=>k&&k!==key));
        // If a real order ID promotes the key, flatten all prior mappings first.
        for(const alias of aliasKeys){
            this.run('UPDATE guard_aliases SET canonical=? WHERE canonical=?',key,alias);
            this.run('INSERT INTO guard_aliases VALUES (?,?) ON CONFLICT(alias) DO UPDATE SET canonical=excluded.canonical',alias,key);
            this.run("DELETE FROM records WHERE key=? AND kind='guard'",alias);
        }
        this.run('DELETE FROM guard_aliases WHERE alias=?',key);
        this.run("INSERT INTO records VALUES (?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(key) DO UPDATE SET sceneId=excluded.sceneId,time=excluded.time,uid=excluded.uid,user=excluded.user,text=excluded.text,price=excluded.price,guardLevel=excluded.guardLevel,payload=excluded.payload",
            key,built.room,built.sceneId,built.time,built.uid||'',built.user||'未知用户',built.text||'',built.kind,built.price,built.guardLevel,JSON.stringify(built));
        return true;
    }
    push(batch) {
        const counts = { deletions: 0, scenes: 0, chats: 0, records: 0, settings: 0, custom_dict: 0 };
        const rejected = [];
        const touchedRooms = new Set();
        const touchedScenes = new Map();
        const markTouched = (room, sceneId) => {
            if (!room) return;
            touchedRooms.add(room);
            if (!touchedScenes.has(room)) touchedScenes.set(room, new Set());
            if (sceneId) touchedScenes.get(room).add(sceneId);
        };
        this.atomic(() => {
            const total = Object.keys(counts).reduce((sum, table) => sum + (Array.isArray(batch[table]) ? batch[table].length : 0), 0);
            if (total > 500) throw Object.assign(new Error('单批最多 500 条'), { status: 400 });
            for (const table of Object.keys(counts)) {
                if (!Array.isArray(batch[table])) continue;
                batch[table].forEach((row, index) => {
                    const valid = table==='deletions'?this.syncDeletion(row):table === 'settings' || table === 'custom_dict' ? this.setValue(table, row) : this.upsert(table, row);
                    if (valid) {
                        counts[table]++;
                        if (table === 'scenes' || table === 'chats' || table === 'records') {
                            const r = roomId(row?.room);
                            if (r) markTouched(this.canonical(r), table === 'scenes' ? row?.id : row?.sceneId);
                        } else if (table === 'deletions') {
                            const r = roomId(row?.room);
                            if (r) markTouched(this.canonical(r), '');
                        }
                    } else rejected.push({ table, index, key: str(row?.key ?? row?.id, 180) });
                });
            }
            const delayKeys=['likeClickDelayMinRange','likeClickDelayMaxRange'];
            const values=this.settings();
            if(values[delayKeys[0]]>values[delayKeys[1]]) {
                const last=(batch.settings||[]).filter(x=>delayKeys.includes(x.key)).at(-1);
                if(last) {const other=delayKeys[1-delayKeys.indexOf(last.key)];
                    this.run("INSERT INTO settings VALUES (?,?,?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updatedAt=excluded.updatedAt,author=excluded.author,revision=excluded.revision",other,JSON.stringify(values[last.key]),Date.now(),'desktop',++this.change);}
            }
            for (const [r, scenes] of touchedScenes) {
                if (counts.deletions || scenes.has('') || scenes.has('unassigned')) this.invalidateSceneCache(r);
                else for (const sid of scenes) this.invalidateSceneCache(r, sid);
            }
        });
        if (Object.values(counts).some(Boolean)) {
            this.dataVersion++;
            if (counts.deletions || counts.custom_dict) this.mutationVersion++;
            for (const r of touchedRooms) {
                this.bumpRoom(r);
                if (this.roomsCache && !this.roomsCache.includes(r)) this.roomsCache = null;
            }
            if (counts.deletions) this.roomsCache = null;
        }
        return { counts, rejected, revision: this.change };
    }
    previewDeletion(spec,options) {return D.publicPlan(D.plan(this,spec,options));}
    deleteHistory(spec,expected,backupDirectory=null) {
        const result=this.atomic(()=>{
            const p=D.plan(this,spec);
            if(expected && JSON.stringify(p.counts)!==JSON.stringify(expected))throw D.fail('待删除数量已变化，请重新预览确认',409);
            if(!Object.values(p.counts).some(Boolean))throw D.fail('没有可删除的记录',409);
            const backupPath=backupDirectory?D.backup(this,p,backupDirectory):null;
            const out = {...D.apply(this,p,randomUUID(),'desktop'),backupPath,room:p.room,sceneId:p.sceneId,kind:p.kind};
            this.invalidateSceneCache(p.room, p.scope === 'room' ? '' : p.sceneId);
            return out;
        });
        this.dataVersion++;
        this.mutationVersion++;
        this.bumpRoom(result.room);
        this.roomsCache = null;
        return result;
    }
    syncDeletion(row) {
        const id=String(row?.id||'');
        if(!/^[a-zA-Z0-9_-]{8,120}$/.test(id)||row.scope!=='scene'||!['gifts','sc'].includes(row.kind)||!millis(row.cutoffTime))return false;
        if(this.one('SELECT id FROM deletions WHERE id=?',id))return true;
        let p;
        try{p=D.plan(this,row,{remote:true});}catch(error){if(error.status===400||error.status===409)return false;throw error;}
        D.apply(this,p,id,str(row.author||'scriptcat',80));
        return true;
    }
    setValue(table, row) {
        const key = row?.key;
        const old = typeof key === 'string' ? this.one('SELECT * FROM ' + table + ' WHERE key=?', key) : null;
        const value = table === 'settings' ? validSetting(key, row?.value)
            : dictKeys.includes(key) && typeof row?.value === 'string' && row.value.length <= 65536 ? normalizeDict(row.value) : undefined;
        const author = str(row?.author || 'desktop', 80);
        const updatedAt = Math.min(millis(row?.updatedAt) || Date.now(), Date.now() + 120000);
        if (value === undefined) return false;
        if (old && (row.seed || old.updatedAt > updatedAt || (old.updatedAt === updatedAt && old.author >= author))) return true;
        this.run('INSERT INTO ' + table + ' VALUES (?,?,?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updatedAt=excluded.updatedAt,author=excluded.author,revision=excluded.revision',
            key, JSON.stringify(value), updatedAt, author, ++this.change);
        return true;
    }
    settings() {
        return { ...defaultSettings, ...Object.fromEntries(this.rows('SELECT key,value FROM settings').map(row => [row.key, JSON.parse(row.value)])) };
    }
    dictionary() {
        return { ...Object.fromEntries(dictKeys.map(key => [key, ''])),
            ...Object.fromEntries(this.rows('SELECT key,value FROM custom_dict').map(row => [row.key, normalizeDict(JSON.parse(row.value))])) };
    }
    pull(since) {
        const queries = ['scenes', 'settings', 'custom_dict','deletions'].map(table => this.rows('SELECT * FROM ' + table + ' WHERE revision>? ORDER BY revision LIMIT 251', since)
            .map(row => ({ table, row })));
        const changes = queries.flat().sort((a, b) => a.row.revision - b.row.revision);
        const selected = changes.slice(0, 250);
        const result = { scenes: [], settings: [], custom_dict: [], deletions:[], more: changes.length > 250,
            revision: changes.length > 250 ? selected.at(-1).row.revision : this.change };
        for (const { table, row } of selected) {
            if (table === 'scenes') result.scenes.push(dataOf(row));
            else if(table==='deletions')result.deletions.push(D.wire(this,row));
            else result[table].push({ ...row, value: JSON.parse(row.value) });
        }
        return result;
    }
    bumpRoom(room) {
        if (!room) return;
        this.roomVersions.set(room, (this.roomVersions.get(room) || 0) + 1);
    }
    roomVersion(room) {
        return room ? (this.roomVersions.get(room) || 0) + ':' + this.mutationVersion : this.dataVersion + ':' + this.mutationVersion;
    }
    invalidateSceneCache(room, sceneId = '') {
        if (!room) this.run('DELETE FROM scene_cache');
        else if (sceneId) this.run('DELETE FROM scene_cache WHERE room=? AND sceneId=?', room, sceneId);
        else this.run('DELETE FROM scene_cache WHERE room=?', room);
    }
    rooms() {
        if (this.roomsCache) return [...this.roomsCache];
        const list = this.rows('SELECT room FROM monitored_rooms UNION SELECT DISTINCT room FROM scenes UNION SELECT DISTINCT room FROM chats UNION SELECT DISTINCT room FROM records ORDER BY room').map(row => row.room);
        this.roomsCache = list;
        return [...list];
    }
    scenes(room) {
        return this.rows('SELECT payload FROM scenes WHERE room=? ORDER BY startedAt DESC', room).map(dataOf);
    }
    close() { this.db.close(); }
}

module.exports = { normalizeDict, Archive, roomId, millis, defaultSettings, dictKeys, rangesUnion, dataOf };
