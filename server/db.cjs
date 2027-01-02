'use strict';

const { DatabaseSync } = require('node:sqlite');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { isSea, getAsset } = require('node:sea');
const { CONFIG_SCHEMA } = require('./original-config.cjs');

const { stripUpower, cleanName, cleanId, imageKey, mergeEmojis, fullEmojiName } = require('./emojis.cjs');
const D = require('./deletions.cjs');
const G = require('./guards.cjs');
const SE = require('./scene-evidence.cjs');
const { randomUUID } = require('node:crypto');
const { parseCustomList, sortWordsAlphaPinyin } = require('./words.cjs');

const STATS_CACHE_VERSION = 3;
const normalizedName = s => String(s || '').normalize('NFKC').trim().toLowerCase();
const samePerson = (a, b) => a.uid && b.uid ? a.uid === b.uid : named(a.user) && named(b.user) && normalizedName(a.user) === normalizedName(b.user);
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
    return SE.evRangesUnion(ranges);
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

function applyReceivedPair(target, old, row) {
    const pair = SE.mergeReceivedPair(old, row);
    if (pair) {
        target.receivedAt = pair.receivedAt;
        target.receivedSource = pair.receivedSource;
    }
    return target;
}

function mergeEvent(old, row) {
    if (!old) {
        const fresh = { ...row };
        applyReceivedPair(fresh, null, row);
        return fresh;
    }
    const result = { ...old, ...row, time: old.time || row.time };
    if (row.sceneId === 'unassigned' && old.sceneId) result.sceneId = old.sceneId;
    if (present(old.uid) && !present(row.uid)) result.uid = old.uid;
    if (named(old.user) && !named(row.user)) result.user = old.user;
    for (const key of ['medalName', 'medalLevel', 'medalGuard', 'wealthLevel', 'guardLevel', 'orderId', 'stamp']) {
        if (!row[key] && old[key]) result[key] = old[key];
    }
    // Never let a DOM fallback overwrite a non-DOM business source, and preserve earliest receivedAt/receivedSource pair.
    if (old.source && old.source !== 'dom' && row.source === 'dom') result.source = old.source;
    applyReceivedPair(result, old, row);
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
    constructor(filename, options = {}) {
        this.db = new DatabaseSync(filename,{readOnly:!!options.readOnly,timeout:5000});
        this.now = options.now || Date.now;
        const schema = isSea() ? getAsset('schema.sql', 'utf8') : readFileSync(join(__dirname, 'schema.sql'), 'utf8');
        if(options.readOnly)this.db.exec('PRAGMA cache_size=-32768; PRAGMA temp_store=MEMORY; PRAGMA query_only=ON');else this.db.exec(schema);
        this.statements = new Map();
        this.change = Number(this.one("SELECT value FROM metadata WHERE key='revision'").value);
        this.dataVersion = 0;
        this.mutationVersion = 0;
        this.roomVersions = new Map();
        this.roomsCache = null;
        if(options.readOnly)return;
        const search=require('./search.cjs');
        search.reconcile(this.db);

        const watchedCols = new Set(this.rows('PRAGMA table_info(monitored_rooms)').map(column => column.name));
        if (!watchedCols.has('uid')) {
            this.atomic(() => {
                this.run("ALTER TABLE monitored_rooms ADD COLUMN uid TEXT NOT NULL DEFAULT ''");
                for (const row of this.rows('SELECT room,uid FROM anchor_history')) {
                    const uid = roomId(row.uid);
                    if (uid) this.run("UPDATE monitored_rooms SET uid=? WHERE room=? AND uid=''", uid, this.canonical(row.room));
                }
            });
        }
        if (!watchedCols.has('groupName') || !watchedCols.has('sortOrder') || !watchedCols.has('pinned') || !watchedCols.has('notifyMuted')) {
            this.atomic(() => {
                if (!watchedCols.has('groupName')) this.run("ALTER TABLE monitored_rooms ADD COLUMN groupName TEXT NOT NULL DEFAULT ''");
                if (!watchedCols.has('sortOrder')) {
                    this.run("ALTER TABLE monitored_rooms ADD COLUMN sortOrder INTEGER NOT NULL DEFAULT 0");
                    const existing = this.rows('SELECT room FROM monitored_rooms ORDER BY addedAt, room');
                    existing.forEach((row, idx) => this.run('UPDATE monitored_rooms SET sortOrder=? WHERE room=?', idx, row.room));
                }
                if (!watchedCols.has('pinned')) this.run("ALTER TABLE monitored_rooms ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0 CHECK(pinned IN (0,1))");
                if (!watchedCols.has('notifyMuted')) this.run("ALTER TABLE monitored_rooms ADD COLUMN notifyMuted INTEGER NOT NULL DEFAULT 0 CHECK(notifyMuted IN (0,1))");
            });
        }
        if (!this.one("SELECT value FROM metadata WHERE key='chat-dedup-161'")) this.atomic(() => {
            let after = '';
            for (;;) {
                const rows = this.rows("SELECT key,payload FROM chats WHERE key>? AND key LIKE '%:local:%' ORDER BY key LIMIT 400", after);
                if (!rows.length) break;
                for (const raw of rows) if (this.one('SELECT key FROM chats WHERE key=?', raw.key)) this.upsert('chats', dataOf(raw));
                after = rows.at(-1).key;
            }
            this.run("INSERT INTO metadata VALUES ('chat-dedup-161','1')");
        });
        if (!this.one("SELECT value FROM metadata WHERE key='guard-dedup-164'")) this.atomic(() => {
            this.db.exec("CREATE TEMP TABLE guard_migration AS SELECT key,time,payload FROM records WHERE kind='guard'; CREATE INDEX guard_migration_order ON guard_migration(time,key)");
            this.run("DELETE FROM records WHERE kind='guard'");
            let afterTime = 0, afterKey = '';
            for (;;) {
                const rows = this.rows("SELECT key,time,payload FROM guard_migration WHERE (time,key)>(?,?) ORDER BY time,key LIMIT 400", afterTime, afterKey);
                if (!rows.length) break;
                for (const r of rows) {
                    const res = this.upsert('records', dataOf(r));
                    if (res.status === 'rejected') throw Error('Invalid guard migration row: ' + r.key);
                }
                afterTime = rows.at(-1).time; afterKey = rows.at(-1).key;
            }
            this.db.exec('DROP TABLE guard_migration');
            this.run("INSERT INTO metadata VALUES ('guard-dedup-164','1')");
            this.dataVersion++;
        });
        if (!this.one("SELECT value FROM metadata WHERE key='chat-emote-dedup-166'")) this.atomic(() => {
            let after = '';
            for (;;) {
                const rows = this.rows("SELECT key,payload FROM chats WHERE key>? AND (text LIKE '%upower_[%' OR key LIKE '%:local:%') ORDER BY key LIMIT 400", after);
                if (!rows.length) break;
                for (const raw of rows) if (this.one('SELECT key FROM chats WHERE key=?', raw.key)) this.upsert('chats', dataOf(raw));
                after = rows.at(-1).key;
            }
            this.run("INSERT INTO metadata VALUES ('chat-emote-dedup-166','1')");
            this.dataVersion++;
        });
        if (!this.one("SELECT value FROM metadata WHERE key='gift-dom-dedup-166'")) this.atomic(() => {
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
        if (!this.one("SELECT value FROM metadata WHERE key='v167-migration'")) this.atomic(() => {
            const cacheCols = this.rows('PRAGMA table_info(scene_cache)').map(c => c.name);
            if (!cacheCols.includes('cacheVer')) this.run('ALTER TABLE scene_cache ADD COLUMN cacheVer INTEGER NOT NULL DEFAULT 1');
            if (!cacheCols.includes('dataRev')) this.run('ALTER TABLE scene_cache ADD COLUMN dataRev INTEGER NOT NULL DEFAULT 0');
            // Invalidate pre-v1.6.7 cached stats (coverage & version format upgraded).
            this.run('DELETE FROM scene_cache WHERE cacheVer < ?', STATS_CACHE_VERSION);

            // Preserve original endedAt, coverage, and assignments on legacy scenes;
            // mark legacy end evidence source as unknown rather than fabricating exact platform times.
            const legacyScenes = this.rows('SELECT id,room,startedAt,lastLiveAt,endedAt,revision,payload FROM scenes');
            for (const raw of legacyScenes) {
                const sc = dataOf(raw);
                if (sc.sceneState && (sc.endEvidenceAt !== undefined || sc.inferredAt !== undefined)) continue;
                const ended = millis(sc.endedAt);
                const lastLive = millis(sc.lastLiveAt);
                const migrated = {
                    ...sc,
                    endEvidenceAt: ended > 0 ? ended : 0,
                    endEvidenceSource: ended > 0 ? (sc.endEvidenceSource || 'legacy-unknown') : '',
                    endEvidenceId: ended > 0 ? (sc.endEvidenceId || ('legacy:' + sc.id + ':' + ended)) : '',
                    inferredAt: millis(sc.inferredAt),
                    inferredSource: sc.inferredSource || '',
                    inferredId: sc.inferredId || '',
                    estimatedEndedAt: millis(sc.estimatedEndedAt),
                    protocolVersion: Number(sc.protocolVersion) || 1
                };
                migrated.sceneState = SE.deriveSceneState(migrated);
                this.run('UPDATE scenes SET payload=? WHERE id=?', JSON.stringify(migrated), raw.id);
            }
            this.run("INSERT INTO metadata VALUES ('v167-migration','1')");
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

    roomAliases() {
        const map = {};
        for (const row of this.rows('SELECT alias,room FROM room_aliases')) {
            if (row.alias && row.room) map[row.alias] = row.room;
        }
        for (const row of this.rows("SELECT entered,room FROM monitored_rooms WHERE entered!='' AND entered!=room")) {
            if (row.entered && row.room && !map[row.entered]) map[row.entered] = row.room;
        }
        return map;
    }

    resolveRoom(raw) {
        const entered = roomId(raw);
        if (!entered) return { entered: '', canonical: '', aliased: false, monitored: false, archived: false };
        let canonical = this.canonical(entered);
        if (canonical === entered) {
            const byEntered = this.one('SELECT room FROM monitored_rooms WHERE entered=?', entered);
            if (byEntered?.room) canonical = byEntered.room;
        }
        const monitored = Boolean(this.one('SELECT 1 FROM monitored_rooms WHERE room=?', canonical));
        const archived = Boolean(
            this.one('SELECT 1 FROM scenes WHERE room=? LIMIT 1', canonical)
            || this.one('SELECT 1 FROM chats WHERE room=? LIMIT 1', canonical)
            || this.one('SELECT 1 FROM records WHERE room=? LIMIT 1', canonical)
        );
        return { entered, canonical, aliased: canonical !== entered, monitored, archived };
    }

    remember(meta) {
        const room = roomId(meta?.room);
        const uid = roomId(meta?.uid);
        const name = str(meta?.anchorName, 200);
        const now = this.now();
        if (room) {
            const prior = uid ? this.one('SELECT anchorName FROM anchor_uid_history WHERE uid=?', uid) : null;
            this.run("INSERT INTO anchor_history VALUES (?,?,?,?) ON CONFLICT(room) DO UPDATE SET uid=CASE WHEN excluded.uid!='' THEN excluded.uid ELSE uid END,anchorName=CASE WHEN excluded.anchorName!='' THEN excluded.anchorName ELSE anchorName END,lastUsedAt=excluded.lastUsedAt",
                this.canonical(room), uid, name || prior?.anchorName || '', now);
            if (uid) this.run('DELETE FROM anchor_uid_history WHERE uid=?', uid);
        } else if (uid) {
            const updated = this.run("UPDATE anchor_history SET anchorName=CASE WHEN ?!='' THEN ? ELSE anchorName END,lastUsedAt=? WHERE uid=?", name, name, now, uid);
            if (!updated.changes) this.run("INSERT INTO anchor_uid_history VALUES (?,?,?) ON CONFLICT(uid) DO UPDATE SET anchorName=CASE WHEN excluded.anchorName!='' THEN excluded.anchorName ELSE anchorName END,lastUsedAt=excluded.lastUsedAt", uid, name, now);
        }
    }

    history() {
        return this.rows("SELECT room,uid,anchorName,lastUsedAt FROM anchor_history UNION ALL SELECT '',uid,anchorName,lastUsedAt FROM anchor_uid_history AS u WHERE NOT EXISTS (SELECT 1 FROM anchor_history AS r WHERE r.uid=u.uid) ORDER BY lastUsedAt DESC LIMIT 200");
    }

    forgetHistory(mode, value) {
        if (!['room', 'uid', 'all'].includes(mode) || (mode !== 'all' && !roomId(value))) throw D.fail('无效输入历史删除参数');
        return this.atomic(() => {
            if (mode === 'all') {
                this.run('DELETE FROM anchor_history'); this.run('DELETE FROM anchor_uid_history');
            } else if (mode === 'room') {
                this.run('DELETE FROM anchor_history WHERE room=?', this.canonical(String(value)));
            } else {
                this.run('DELETE FROM anchor_uid_history WHERE uid=?', String(value));
                this.run("UPDATE anchor_history SET uid='' WHERE uid=?", String(value));
            }
            return this.history();
        });
    }

    active(scene, now = this.now()) {
        if (!scene) return false;
        const state = SE.deriveSceneState(scene);
        if (state === 'ENDED' || state === 'UNKNOWN') return false;
        return !scene.endedAt && now - (scene.coverage?.at(-1)?.[1] || 0) <= 60000;
    }

    watched() { return this.rows('SELECT * FROM monitored_rooms ORDER BY pinned DESC, sortOrder ASC, addedAt ASC, room ASC'); }

    watch(meta, enabled = true) {
        this.atomic(() => {
            if (meta.entered !== meta.room) this.addAlias(meta.entered, meta.room);
            this.remember(meta);
            const nextOrder = (this.one('SELECT COALESCE(MAX(sortOrder), -1) AS m FROM monitored_rooms')?.m ?? -1) + 1;
            this.run("INSERT INTO monitored_rooms(room,entered,enabled,anchorName,title,addedAt,uid,groupName,sortOrder,pinned,notifyMuted) VALUES (?,?,?,?,?,?,?,?,?,0,0) ON CONFLICT(room) DO UPDATE SET enabled=excluded.enabled, anchorName=CASE WHEN excluded.anchorName!='' THEN excluded.anchorName ELSE monitored_rooms.anchorName END, title=CASE WHEN excluded.title!='' THEN excluded.title ELSE monitored_rooms.title END, uid=CASE WHEN excluded.uid!='' THEN excluded.uid ELSE monitored_rooms.uid END",
                meta.room, meta.entered, Number(enabled), meta.anchorName || '', meta.title || '', this.now(), roomId(meta.uid), '', nextOrder);
            if (meta.cover) this.setCover(meta.room, meta.cover);
        });
        this.roomsCache = null;
    }

    updateRoomPrefs(room, patch = {}) {
        const target = this.canonical(String(room || ''));
        const row = this.one('SELECT * FROM monitored_rooms WHERE room=?', target);
        if (!row) throw Object.assign(Error('房间不在监测列表'), { status: 404 });
        const groupName = patch.groupName !== undefined ? str(String(patch.groupName ?? '').trim(), 24) : (row.groupName || '');
        const pinned = patch.pinned !== undefined ? (patch.pinned ? 1 : 0) : Number(row.pinned || 0);
        const notifyMuted = patch.notifyMuted !== undefined ? (patch.notifyMuted ? 1 : 0) : Number(row.notifyMuted || 0);
        const sortOrder = patch.sortOrder !== undefined && Number.isInteger(Number(patch.sortOrder))
            ? Math.max(0, Math.min(100000, Number(patch.sortOrder)))
            : Number(row.sortOrder || 0);
        this.run('UPDATE monitored_rooms SET groupName=?, pinned=?, notifyMuted=?, sortOrder=? WHERE room=?',
            groupName, pinned, notifyMuted, sortOrder, target);
        return this.one('SELECT * FROM monitored_rooms WHERE room=?', target);
    }

    reorderRooms(items) {
        if (!Array.isArray(items) || !items.length || items.length > 500) {
            throw Object.assign(Error('无效的房间排序列表'), { status: 400 });
        }
        this.atomic(() => {
            items.forEach((entry, idx) => {
                const r = roomId(entry?.room);
                if (!r) return;
                const target = this.canonical(r);
                const row = this.one('SELECT * FROM monitored_rooms WHERE room=?', target);
                if (!row) return;
                const order = Number.isInteger(Number(entry.sortOrder)) ? Math.max(0, Math.min(100000, Number(entry.sortOrder))) : idx;
                const groupName = entry.groupName !== undefined ? str(String(entry.groupName ?? '').trim(), 24) : (row.groupName || '');
                const pinned = entry.pinned !== undefined ? (entry.pinned ? 1 : 0) : Number(row.pinned || 0);
                this.run('UPDATE monitored_rooms SET sortOrder=?, groupName=?, pinned=? WHERE room=?', order, groupName, pinned, target);
            });
        });
        return this.watched();
    }

    renameRoomGroup(fromGroup, toGroup) {
        const src = str(String(fromGroup ?? '').trim(), 24);
        const dst = str(String(toGroup ?? '').trim(), 24);
        if (!src) throw Object.assign(Error('请指定要修改的分组名'), { status: 400 });
        const result = this.run('UPDATE monitored_rooms SET groupName=? WHERE groupName=?', dst, src);
        return { changed: result.changes, from: src, to: dst };
    }

    setCover(room, cover) {
        const safe = String(cover || '').trim();
        if (!room || !safe) return;
        this.run('INSERT INTO room_covers(room,cover,updatedAt) VALUES (?,?,?) ON CONFLICT(room) DO UPDATE SET cover=excluded.cover,updatedAt=excluded.updatedAt', room, safe, this.now());
    }

    coverOf(room) {
        return this.one('SELECT cover FROM room_covers WHERE room=?', room)?.cover || '';
    }

    covers() {
        return new Map(this.rows('SELECT room,cover FROM room_covers').map(r => [r.room, r.cover]));
    }

    updateWatchedMeta(room, meta) {
        this.run("UPDATE monitored_rooms SET title=?,anchorName=?,uid=CASE WHEN ?!='' THEN ? ELSE uid END WHERE room=?",
            meta.title || '', meta.anchorName || '', roomId(meta.uid), roomId(meta.uid), room);
        if (meta.cover) this.setCover(room, meta.cover);
    }

    recordSceneEvent(ev) {
        if (!ev || !ev.eventId || !ev.sceneId || !ev.room || !ev.type) return false;
        const r = this.run(
            'INSERT OR IGNORE INTO scene_events (eventId,sceneId,room,type,reason,source,observedAt,occurredAt,details) VALUES (?,?,?,?,?,?,?,?,?)',
            str(ev.eventId, 240), str(ev.sceneId, 120), str(ev.room, 40), str(ev.type, 60),
            str(ev.reason || '', 120), str(ev.source || '', 80),
            millis(ev.observedAt) || this.now(),
            ev.occurredAt != null && millis(ev.occurredAt) ? millis(ev.occurredAt) : null,
            JSON.stringify(ev.details || {})
        );
        return r.changes > 0;
    }

    sceneEvents(room, sceneId = '') {
        if (sceneId) return this.rows('SELECT * FROM scene_events WHERE room=? AND sceneId=? ORDER BY observedAt, eventId', room, sceneId);
        return this.rows('SELECT * FROM scene_events WHERE room=? ORDER BY observedAt, eventId', room);
    }

    sceneDataVersion(room, sceneId) {
        if (!room) return this.dataVersion;
        const sid = sceneId || 'unassigned';
        return this.one('SELECT dataRev FROM scene_data_versions WHERE room=? AND sceneId=?', room, sid)?.dataRev || 0;
    }

    roomDataSnapshot(room) {
        const list = room
            ? this.rows('SELECT room,sceneId,dataRev FROM scene_data_versions WHERE room=? ORDER BY sceneId', room)
            : this.rows('SELECT room,sceneId,dataRev FROM scene_data_versions ORDER BY room,sceneId');
        const sceneRevs = room
            ? this.rows('SELECT id,revision FROM scenes WHERE room=? ORDER BY id', room)
            : this.rows('SELECT id,revision FROM scenes ORDER BY id');
        return {
            mutationVersion: this.mutationVersion,
            dataRevs: list.map(x => [x.room, x.sceneId, x.dataRev]),
            sceneRevs: sceneRevs.map(x => [x.id, x.revision])
        };
    }

    bumpSceneDataVersion(room, sceneId) {
        if (!room) return;
        const sid = sceneId || 'unassigned';
        this.run(
            'INSERT INTO scene_data_versions(room,sceneId,dataRev) VALUES (?,?,1) ON CONFLICT(room,sceneId) DO UPDATE SET dataRev=dataRev+1',
            room, sid
        );
    }

    bumpRoomDataVersions(room) {
        if (!room) return;
        const sids = new Set(['unassigned']);
        for (const s of this.rows('SELECT id FROM scenes WHERE room=?', room)) sids.add(s.id);
        for (const s of this.rows('SELECT sceneId FROM scene_data_versions WHERE room=?', room)) sids.add(s.sceneId);
        for (const sid of sids) this.bumpSceneDataVersion(room, sid);
    }

    addAlias(alias, room) {
        if (alias === room || this.canonical(alias) === room) return;
        this.run('INSERT INTO room_aliases VALUES (?,?) ON CONFLICT(alias) DO UPDATE SET room=excluded.room', alias, room);
        D.rehome(this, alias, room);
        const swap = v => !v || v === 'unassigned' ? v : (v.startsWith(alias + ':') ? room + v.slice(alias.length) : v);
        // Keep local metadata when a short room number resolves to its canonical room.
        for(const table of ['scene_annotations','scene_bookmarks','scene_metrics']){
          for(const {sceneId} of this.rows('SELECT DISTINCT sceneId FROM '+table+' WHERE room=?',alias)){
            const target=swap(sceneId);
            if(table==='scene_metrics'){
                    // Preserve minute peaks (MAX with NULL safety) for online/onlineRank/watched; latest valid for likeCount.
                    const peakUpdates=['watched','online','onlineRank'].map(k=>k+'=CASE WHEN '+k+' IS NULL THEN excluded.'+k+' WHEN excluded.'+k+' IS NULL THEN '+k+' ELSE max('+k+',excluded.'+k+') END');
                    const likeUpdate='likeCount=CASE WHEN excluded.updatedAt>=updatedAt THEN coalesce(excluded.likeCount,likeCount) ELSE coalesce(likeCount,excluded.likeCount) END';
                    this.run('INSERT INTO scene_metrics SELECT ?,?,bucketAt,watched,online,onlineRank,likeCount,updatedAt FROM scene_metrics WHERE room=? AND sceneId=? '+
                        'ON CONFLICT(room,sceneId,bucketAt) DO UPDATE SET '+[...peakUpdates,likeUpdate].join(',')+',updatedAt=max(updatedAt,excluded.updatedAt)',room,target,alias,sceneId);
                    this.run('DELETE FROM scene_metrics WHERE room=? AND sceneId=?',alias,sceneId);
                    continue;
                }
                if(table==='scene_annotations'){
              const existing=this.one('SELECT * FROM scene_annotations WHERE room=? AND sceneId=?',room,target);
              if(existing){
                const moved=this.one('SELECT * FROM scene_annotations WHERE room=? AND sceneId=?',alias,sceneId);
                const tags=JSON.stringify([...new Set([...JSON.parse(existing.tags),...JSON.parse(moved.tags)])]);
                this.run('UPDATE scene_annotations SET tags=?,note=?,updatedAt=? WHERE room=? AND sceneId=?',tags,[existing.note,moved.note].filter(Boolean).join('\n'),Math.max(existing.updatedAt,moved.updatedAt),room,target);
              }
            }
            this.run('UPDATE OR IGNORE '+table+' SET room=?,sceneId=? WHERE room=? AND sceneId=?',room,target,alias,sceneId);
            this.run('DELETE FROM '+table+' WHERE room=? AND sceneId=?',alias,sceneId);
          }
        }
        // Rehome scene_events for the short alias room.
        const evRows = this.rows('SELECT * FROM scene_events WHERE room=?', alias);
        for (const ev of evRows) {
            this.run('UPDATE scene_events SET room=?,sceneId=? WHERE eventId=? AND room=?', room,swap(ev.sceneId),ev.eventId,alias);
        }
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
        for (const mapping of this.rows("SELECT alias,canonical FROM guard_aliases WHERE alias LIKE ? OR canonical LIKE ?", alias + '|%', alias + '|%')) {
            const normalize = k => k.startsWith(alias + '|') ? room + k.slice(alias.length) : k;
            const from = normalize(mapping.alias), to = normalize(mapping.canonical);
            const target = this.one('SELECT canonical FROM guard_aliases WHERE alias=?', to)?.canonical || to;
            if (from !== target) this.run('INSERT INTO guard_aliases VALUES (?,?) ON CONFLICT(alias) DO UPDATE SET canonical=excluded.canonical', from, target);
        }
        this.bumpRoomDataVersions(alias);
        this.bumpRoomDataVersions(room);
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
        const latest = this.one('SELECT id,endedAt,lastLiveAt,payload FROM scenes WHERE room=? AND startedAt<=? ORDER BY startedAt DESC LIMIT 1', room, row.time);
        if (!latest) return 'unassigned';
        const sc = dataOf(latest);
        if (SE.isInOfflineInterval(sc, row.time)) return 'unassigned';
        const state = SE.deriveSceneState(sc);
        if (state === 'ENDED') return latest.endedAt >= row.time ? latest.id : 'unassigned';
        if (state === 'INFERRED_ENDED') return latest.lastLiveAt + 60000 >= row.time ? latest.id : 'unassigned';
        if (state === 'LIVE') return latest.lastLiveAt + 60000 >= row.time ? latest.id : 'unassigned';
        return 'unassigned';
    }

    _recomputePriorSceneConstraint(room, newerStartedAt, now, markAffected) {
        const prior = this.one('SELECT id,startedAt,lastLiveAt,endedAt,payload FROM scenes WHERE room=? AND startedAt<? ORDER BY startedAt DESC LIMIT 1', room, newerStartedAt);
        if (!prior) return;
        const old = dataOf(prior);
        const state = SE.deriveSceneState(old);
        const maxCov = (old.coverage || []).reduce((m, r) => Math.max(m, millis(r?.[1])), 0);
        const needsOverlapCheck = state === 'LIVE' || (state === 'INFERRED_ENDED' && (millis(old.estimatedEndedAt) > newerStartedAt || maxCov > newerStartedAt));
        if (!needsOverlapCheck) return;
        const res = SE.validateAndMergeScene(old, { ...old, protocolVersion: Math.max(old.protocolVersion || 1, SE.PROTOCOL_VERSION) }, {
            now, nextSceneStartedAt: newerStartedAt, source: 'next-scene-constraint'
        });
        if (!res.scene) return;
        const payload = JSON.stringify(res.scene);
        if (payload !== prior.payload) {
            this.run(
                'UPDATE scenes SET lastLiveAt=?,endedAt=?,revision=?,payload=? WHERE id=?',
                res.scene.lastLiveAt, res.scene.endedAt, ++this.change, payload, prior.id
            );
            for (const ev of res.events) this.recordSceneEvent(ev);
            if (markAffected) markAffected(room, prior.id);
        }
    }

    /**
     * Three-state upsert returning { status: 'changed'|'same'|'rejected', reason?, sceneIds?, room?, diagnostics?, aliasOnly? }
     */
    upsert(table, input, opts = {}) {
        const now = opts.now || this.now();
        const supplied = roomId(input?.room);
        if (!supplied) return { status: 'rejected', reason: 'invalid_room' };
        const room = this.canonical(supplied);
        const touched = new Set();

        if (table === 'scenes') {
            const startedAt = millis(input.startedAt);
            if (!startedAt || input.id !== supplied + ':' + startedAt) {
                return { status: 'rejected', reason: 'invalid_scene_id' };
            }
            const id = room + ':' + startedAt;
            const rawLastLive = millis(input.lastLiveAt);
            const rawEndEv = millis(input.endEvidenceAt);
            const rawInf = millis(input.inferredAt);
            const rawEnded = millis(input.endedAt);
            const isV2 = Number(input.protocolVersion) >= SE.PROTOCOL_VERSION;

            // Preserve empty-evidence rows (lastLiveAt=0, endEvidenceAt=0, inferredAt=0) in v2 without fabricating live heartbeat.
            const normalizedLastLive = rawLastLive ? Math.max(rawLastLive, startedAt) : (isV2 ? 0 : startedAt);
            const row = {
                ...input,
                room,
                id,
                startedAt,
                coverage: Array.isArray(input.coverage) ? input.coverage : [],
                lastLiveAt: normalizedLastLive,
                endedAt: rawEnded ? Math.max(rawEnded, startedAt) : 0,
                ...(rawEndEv ? { endEvidenceAt: Math.max(rawEndEv, startedAt) } : {}),
                ...(rawInf ? { inferredAt: rawInf } : {})
            };

            // Deleted scene tombstone takes precedence: never resurrect & never emit scene_events.
            if (D.deleted(this, 'scenes', row)) return { status: 'same', reason: 'tombstoned', room };

            const oldRow = this.one('SELECT payload FROM scenes WHERE id=?', id);
            const old = dataOf(oldRow);
            const nextScene = this.one('SELECT startedAt FROM scenes WHERE room=? AND startedAt>? ORDER BY startedAt ASC LIMIT 1', room, startedAt);
            const merged = SE.validateAndMergeScene(old, row, {
                now,
                nextSceneStartedAt: nextScene?.startedAt || 0,
                source: opts.source || input.evidenceSource || (isV2 ? 'v2-sync' : 'legacy')
            });

            if (merged.rejected) {
                for (const ev of merged.events) this.recordSceneEvent(ev);
                return { status: 'rejected', reason: merged.reason || 'invalid_evidence', room, diagnostics: merged.diagnostics };
            }
            const built = merged.scene;
            const payload = JSON.stringify(built);
            const samePayload = Boolean(oldRow && oldRow.payload === payload);

            // Emit new audit events even if only a blocked revival diagnostic occurred, deduplicated by eventId.
            for (const ev of merged.events) this.recordSceneEvent(ev);

            let adoptedAny = false;
            if (!samePayload) {
                this.run(
                    'INSERT INTO scenes VALUES (?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET lastLiveAt=excluded.lastLiveAt,endedAt=excluded.endedAt,revision=excluded.revision,payload=excluded.payload',
                    id, room, startedAt, built.lastLiveAt, built.endedAt, ++this.change, payload
                );
                touched.add(id);
            }

            if (!oldRow && !samePayload) {
                const adoptEnd = built.endedAt || (built.lastLiveAt ? built.lastLiveAt + 60000 : startedAt);
                if (adoptEnd >= startedAt) {
                    const hasOfflineGaps = Array.isArray(built.offlineIntervals) && built.offlineIntervals.length > 0;
                    for (const t of ['chats', 'records']) {
                        const bounds = [room, startedAt, adoptEnd];
                        const hasSceneDel = Boolean(this.one("SELECT 1 AS yes FROM deletions WHERE room=? AND sceneId=? AND scope='scene' LIMIT 1", room, id));
                        if (hasOfflineGaps || hasSceneDel) {
                            const rows = this.rows("SELECT key,time,payload FROM " + t + " WHERE room=? AND sceneId='unassigned' AND time BETWEEN ? AND ?", ...bounds);
                            for (const r of rows) {
                                if (SE.isInOfflineInterval(built, r.time)) continue;
                                if (hasSceneDel && D.deleted(this, t, { ...dataOf(r), sceneId: id })) {
                                    const del = this.run('DELETE FROM ' + t + ' WHERE key=?', r.key);
                                    if (del.changes > 0) adoptedAny = true;
                                    continue;
                                }
                                const upd = this.run("UPDATE " + t + " SET sceneId=?,payload=json_set(payload,'$.sceneId',?) WHERE key=?", id, id, r.key);
                                if (upd.changes > 0) adoptedAny = true;
                            }
                        } else {
                            const upd = this.run("UPDATE " + t + " SET sceneId=?,payload=json_set(payload,'$.sceneId',?) WHERE room=? AND sceneId='unassigned' AND time BETWEEN ? AND ?", id, id, ...bounds);
                            if (upd.changes > 0) adoptedAny = true;
                        }
                    }
                    if (adoptedAny) {
                        touched.add('unassigned');
                        touched.add(id);
                    }
                }
                // Recompute constraint on immediately preceding scene in case scenes arrived out of order.
                this._recomputePriorSceneConstraint(room, startedAt, now, (_r, sid) => touched.add(sid));
            }

            if (samePayload && !adoptedAny) {
                return { status: 'same', reason: merged.revivalBlocked ? 'revival_blocked' : 'unchanged', room, sceneIds: [], diagnostics: merged.diagnostics };
            }
            return { status: 'changed', room, sceneIds: [...touched], diagnostics: merged.diagnostics };
        }

        // Chats & Records
        const separator = table === 'chats' ? ':' : '|';
        const prefix = supplied + separator;
        if (typeof input.key !== 'string' || !input.key.startsWith(prefix) || input.key.length > 2048) {
            return { status: 'rejected', reason: 'invalid_key' };
        }
        let key = room + separator + input.key.slice(prefix.length);
        const time = millis(input.time);
        if (!time) return { status: 'rejected', reason: 'invalid_time' };

        const row = {
            ...input,
            key,
            room,
            time,
            uid: present(input.uid) ? str(input.uid, 40) : '',
            user: str(input.user || '未知用户', 200),
            text: str(input.text),
            guardLevel: [1, 2, 3].includes(Number(input.guardLevel)) ? Number(input.guardLevel) : 0
        };
        if (supplied !== room && String(row.sceneId || '').startsWith(supplied + ':')) {
            row.sceneId = room + row.sceneId.slice(supplied.length);
        }
        const priorScope = row.sceneId;
        row.sceneId = this.scope(row, room);
        if (D.deleted(this, table, row, [input.key]) || (priorScope === 'unassigned' && row.sceneId !== 'unassigned' && D.deleted(this, table, { ...row, sceneId: 'unassigned' }, [input.key]))) {
            return { status: 'same', reason: 'tombstoned', room };
        }

        let priorDeleted = false;
        let aliasMutated = false;

        if (table === 'chats') {
            if (!key.startsWith(room + ':dmid:') && !key.startsWith(room + ':local:')) {
                return { status: 'rejected', reason: 'invalid_chat_key' };
            }
            row.text = normChatText(row.text);
            row.emojis = mergeEmojis(Array.isArray(input.emojis) ? input.emojis.slice(0, 100) : []);
            const local = k => k.startsWith(room + ':local:');
            const original = key;
            if (present(row.id) && String(row.id).length <= 150) key = room + ':dmid:' + row.id;
            else key = this.one('SELECT canonical FROM chat_aliases WHERE alias=?', key)?.canonical || key;
            if (D.deleted(this, table, { ...row, key }, [original])) return { status: 'same', reason: 'tombstoned', room };

            const own = this.one('SELECT payload FROM chats WHERE key=?', key);
            const candidates = this.rows('SELECT key,payload FROM chats WHERE room=? AND time BETWEEN ? AND ? AND key!=? ORDER BY ABS(time-?),key', room, time - 5000, time + 5000, key, time)
                .filter(x => {
                    if (!(local(key) || local(x.key))) return false;
                    const other = dataOf(x);
                    if (local(key) && local(x.key) && Math.abs(other.time - time) > 3000) return false;
                    return samePerson(row, other) && sameChatContent(row, other);
                });
            const matches = local(key) ? candidates.filter(x => !local(x.key)) : candidates.filter(x => local(x.key));
            const selected = matches[0] || (local(key) ? candidates.find(x => local(x.key)) : null);
            const merged = [];
            if (original !== key && local(original)) {
                const previous = this.one('SELECT payload FROM chats WHERE key=?', original);
                if (previous) {
                    const prevObj = dataOf(previous);
                    merged.push(prevObj);
                    if (prevObj.sceneId) touched.add(prevObj.sceneId);
                }
            }
            if (selected) {
                const selObj = dataOf(selected);
                if (selObj?.sceneId) touched.add(selObj.sceneId);
                if (local(key) && !local(selected.key)) {
                    if (own) { const o = dataOf(own); merged.push(o); if (o.sceneId) touched.add(o.sceneId); }
                    key = selected.key;
                } else if (local(key) && local(selected.key)) {
                    if (own) { const o = dataOf(own); merged.push(o); if (o.sceneId) touched.add(o.sceneId); }
                    key = selected.key;
                } else {
                    merged.push(selObj);
                }
            }
            const canonicalRow = this.one('SELECT payload FROM chats WHERE key=?', key);
            const canonicalObj = dataOf(canonicalRow);
            if (canonicalObj?.sceneId) touched.add(canonicalObj.sceneId);

            let combined = merged.reduce((old, x) => mergeEvent(old, x), null);
            combined = mergeEvent(combined, row);
            if (canonicalObj) combined = mergeEvent(canonicalObj, combined);
            Object.assign(row, combined, { key, id: local(key) ? '' : key.slice((room + ':dmid:').length) });
            if (!local(key)) row.time = canonicalObj ? canonicalObj.time : local(original) ? row.time : time;
            if (D.deleted(this, table, row, [original, key, ...merged.map(x => x.key)])) return { status: 'same', reason: 'tombstoned', room };

            for (const alias of new Set([original, ...merged.map(x => x.key), ...(selected ? [selected.key] : [])])) {
                if (alias === key || !local(alias)) continue;
                const prevAlias = this.one('SELECT canonical FROM chat_aliases WHERE alias=?', alias);
                if (!prevAlias || prevAlias.canonical !== key) aliasMutated = true;
                this.run('UPDATE chat_aliases SET canonical=? WHERE canonical=?', key, alias);
                this.run('INSERT INTO chat_aliases VALUES (?,?) ON CONFLICT(alias) DO UPDATE SET canonical=excluded.canonical', alias, key);
                const del = this.run('DELETE FROM chats WHERE key=?', alias);
                if (del.changes > 0) priorDeleted = true;
            }
        } else {
            if (!kinds.includes(row.kind) || !key.startsWith(room + '|' + row.kind + '|')) {
                return { status: 'rejected', reason: 'invalid_record_kind' };
            }
            row.price = input.price != null && Number.isFinite(Number(input.price)) && Number(input.price) >= 0 ? Number(input.price) : null;
            if (row.kind === 'gift') {
                if (row.comboId) {
                    const combo = str(row.comboId, 200);
                    row.comboId = combo;
                    if (row.isCombo === true) {
                        const detail = this.one("SELECT key FROM records WHERE room=? AND kind='gift' AND json_extract(payload,'$.comboId')=? AND COALESCE(json_extract(payload,'$.isCombo'),0)=0 LIMIT 1", room, combo);
                        if (detail) return { status: 'same', reason: 'combo_superseded', room };
                    } else {
                        const oldCombos = this.rows("SELECT key,sceneId,payload FROM records WHERE room=? AND kind='gift' AND json_extract(payload,'$.comboId')=? AND json_extract(payload,'$.isCombo')=1", room, combo);
                        for (const c of oldCombos) {
                            const cObj = dataOf(c);
                            if (c.sceneId) touched.add(c.sceneId);
                            applyReceivedPair(row, cObj, row);
                            const del = this.run('DELETE FROM records WHERE key=?', c.key);
                            if (del.changes > 0) priorDeleted = true;
                        }
                    }
                }
                const nearby = this.rows("SELECT key,payload FROM records WHERE room=? AND kind='gift' AND time BETWEEN ? AND ? AND key!=?", room, time - 10000, time + 10000, key).map(dataOf);
                if (isDomGift(row)) {
                    const wsMatch = nearby.find(other => !isDomGift(other) && sameGiftEvent(row, other));
                    if (wsMatch) {
                        // Preserve earlier (receivedAt, receivedSource) pair on the canonical WS gift if DOM arrived first!
                        const beforePayload = JSON.stringify(wsMatch);
                        const enriched = { ...wsMatch };
                        applyReceivedPair(enriched, wsMatch, row);
                        const afterPayload = JSON.stringify(enriched);
                        if (afterPayload !== beforePayload) {
                            this.run('UPDATE records SET payload=? WHERE key=?', afterPayload, wsMatch.key);
                            touched.add(wsMatch.sceneId || 'unassigned');
                            return { status: 'changed', room, sceneIds: [...touched] };
                        }
                        return { status: 'same', reason: 'dom_gift_deduped', room };
                    }
                } else {
                    const tid = giftTidOf(key);
                    if (tid) {
                        const dupTid = nearby.find(other => !isDomGift(other) && giftTidOf(other.key) === tid && sameGiftEvent(row, other));
                        if (dupTid) {
                            const beforePayload = JSON.stringify(dupTid);
                            const merged = mergeEvent(dupTid, { ...row, key: dupTid.key });
                            const afterPayload = JSON.stringify(merged);
                            if (beforePayload === afterPayload && !priorDeleted) return { status: 'same', reason: 'unchanged', room };
                            if (dupTid.sceneId) touched.add(dupTid.sceneId);
                            if (merged.sceneId) touched.add(merged.sceneId);
                            this.run('UPDATE records SET sceneId=?,time=?,uid=?,user=?,text=?,price=?,guardLevel=?,payload=? WHERE key=?',
                                merged.sceneId, merged.time, merged.uid, merged.user, merged.text, merged.price, merged.guardLevel, afterPayload, dupTid.key);
                            return { status: 'changed', room, sceneIds: [...touched] };
                        }
                    }
                    if (row.isCombo === true && !row.comboId && nearby.some(other => !isDomGift(other) && other.isCombo !== true && sameGiftEvent(row, other))) {
                        return { status: 'same', reason: 'combo_deduped', room };
                    }
                    for (const other of nearby) {
                        if (isDomGift(other) && sameGiftEvent(row, other)) {
                            if (other.sceneId) touched.add(other.sceneId);
                            const del = this.run('DELETE FROM records WHERE key=?', other.key);
                            if (del.changes > 0) priorDeleted = true;
                            for (const f of ['medalName', 'medalLevel', 'medalGuard', 'wealthLevel', 'guardLevel']) {
                                if (!row[f] && other[f]) row[f] = other[f];
                            }
                            if (!present(row.uid) && present(other.uid)) row.uid = other.uid;
                            applyReceivedPair(row, other, row);
                        }
                    }
                }
            }
        }

        if (table === 'records' && row.kind === 'guard') return this.upsertGuard(row);

        const oldRow = this.one('SELECT payload FROM ' + table + ' WHERE key=?', key);
        const oldObj = dataOf(oldRow);
        if (oldObj?.sceneId) touched.add(oldObj.sceneId);
        const built = table === 'chats' ? mergeEvent(null, row) : mergeEvent(oldObj, row);
        const payload = JSON.stringify(built);
        if (oldRow?.payload === payload && !priorDeleted) {
            return { status: 'same', reason: aliasMutated ? 'alias_only' : 'unchanged', room, aliasOnly: aliasMutated };
        }
        touched.add(built.sceneId || 'unassigned');
        const columns = [key, room, built.sceneId, built.time, built.uid, built.user, built.text];
        if (table === 'chats') {
            this.run('INSERT INTO chats VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(key) DO UPDATE SET sceneId=excluded.sceneId,time=excluded.time,uid=excluded.uid,user=excluded.user,text=excluded.text,guardLevel=excluded.guardLevel,payload=excluded.payload', ...columns, built.guardLevel, payload);
        } else {
            this.run('INSERT INTO records VALUES (?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(key) DO UPDATE SET sceneId=excluded.sceneId,time=excluded.time,uid=excluded.uid,user=excluded.user,text=excluded.text,price=excluded.price,guardLevel=excluded.guardLevel,payload=excluded.payload', ...columns, built.kind, built.price, built.guardLevel, payload);
        }
        return { status: 'changed', room, sceneIds: [...touched] };
    }

    upsertGuard(row) {
        const room = row.room;
        const original = row.key;
        const touched = new Set();
        row.orderId = G.guardOrder(row); row.guardCommands = G.guardCommands(row);
        const existingAlias = this.one('SELECT canonical FROM guard_aliases WHERE alias=?', original)?.canonical;
        const orderKey = row.orderId ? row.room + '|guard|order|' + row.orderId : '';
        let key = existingAlias || orderKey || original;
        if (D.deleted(this, 'records', { ...row, key }, [original, orderKey])) return { status: 'same', reason: 'tombstoned', room };
        let old = dataOf(this.one('SELECT payload FROM records WHERE key=?', key));
        if (existingAlias && !old) {
            if (D.deleted(this, 'records', { ...row, key }, [original])) return { status: 'same', reason: 'tombstoned', room };
            key = orderKey || original;
            old = dataOf(this.one('SELECT payload FROM records WHERE key=?', key));
        }
        if (!old && key !== original) old = dataOf(this.one('SELECT payload FROM records WHERE key=?', original));
        if (!old && row.guardLevel) {
            const candidates = this.rows("SELECT payload FROM records WHERE room=? AND kind='guard' AND guardLevel=? AND time BETWEEN ? AND ? ORDER BY time,key", row.room, row.guardLevel, row.time - G.GUARD_WINDOW, row.time + G.GUARD_WINDOW).map(dataOf);
            old = G.guardCandidate(row, candidates);
        }
        if (old && G.guardOrder(old) && row.orderId && G.guardOrder(old) !== row.orderId) old = null;
        if (old?.sceneId) touched.add(old.sceneId);

        const built = G.mergeGuard(old, row);
        key = built.key;
        if (D.deleted(this, 'records', built, [original, old?.key, orderKey])) return { status: 'same', reason: 'tombstoned', room };

        const aliasKeys = new Set([original, old?.key, existingAlias].filter(k => k && k !== key));
        let priorDeleted = false;
        let aliasMutated = false;
        for (const alias of aliasKeys) {
            const prevAlias = this.one('SELECT canonical FROM guard_aliases WHERE alias=?', alias);
            if (!prevAlias || prevAlias.canonical !== key) aliasMutated = true;
            const aliasRow = this.one("SELECT sceneId FROM records WHERE key=? AND kind='guard'", alias);
            if (aliasRow?.sceneId) touched.add(aliasRow.sceneId);
            this.run('UPDATE guard_aliases SET canonical=? WHERE canonical=?', key, alias);
            this.run('INSERT INTO guard_aliases VALUES (?,?) ON CONFLICT(alias) DO UPDATE SET canonical=excluded.canonical', alias, key);
            const del = this.run("DELETE FROM records WHERE key=? AND kind='guard'", alias);
            if (del.changes > 0) priorDeleted = true;
        }
        this.run('DELETE FROM guard_aliases WHERE alias=?', key);

        const currentRow = this.one('SELECT payload FROM records WHERE key=?', key);
        const currentObj = dataOf(currentRow);
        if (currentObj?.sceneId) touched.add(currentObj.sceneId);
        const payload = JSON.stringify(built);
        if (currentRow?.payload === payload && !priorDeleted) {
            return { status: 'same', reason: aliasMutated ? 'alias_only' : 'unchanged', room, aliasOnly: aliasMutated };
        }
        touched.add(built.sceneId || 'unassigned');
        this.run("INSERT INTO records VALUES (?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(key) DO UPDATE SET sceneId=excluded.sceneId,time=excluded.time,uid=excluded.uid,user=excluded.user,text=excluded.text,price=excluded.price,guardLevel=excluded.guardLevel,payload=excluded.payload",
            key, built.room, built.sceneId, built.time, built.uid || '', built.user || '未知用户', built.text || '', built.kind, built.price, built.guardLevel, payload);
        return { status: 'changed', room, sceneIds: [...touched] };
    }

    push(batch) {
        const counts = { deletions: 0, scenes: 0, chats: 0, records: 0, settings: 0, custom_dict: 0 };
        const changedCounts = { deletions: 0, scenes: 0, chats: 0, records: 0, settings: 0, custom_dict: 0 };
        const sameCounts = { deletions: 0, scenes: 0, chats: 0, records: 0, settings: 0, custom_dict: 0 };
        const rejected = [];
        const diagnostics = [];
        const affectedScenes = new Map(); // room -> Set<sceneId | '*'>
        const markAffected = (room, sceneIds) => {
            if (!room) return;
            if (!affectedScenes.has(room)) affectedScenes.set(room, new Set());
            const set = affectedScenes.get(room);
            if (!sceneIds || !sceneIds.length) { set.add('*'); return; }
            for (const sid of sceneIds) set.add(sid || 'unassigned');
        };

        const now = this.now();
        this.atomic(() => {
            const total = Object.keys(counts).reduce((sum, table) => sum + (Array.isArray(batch[table]) ? batch[table].length : 0), 0);
            if (total > 500) throw Object.assign(new Error('单批最多 500 条'), { status: 400 });

            // Process deletions first, then scenes (sorted chronologically by startedAt so newer-scene constraints evaluate cleanly), then events & config.
            const order = ['deletions', 'scenes', 'chats', 'records', 'settings', 'custom_dict'];
            for (const table of order) {
                if (!Array.isArray(batch[table])) continue;
                let items = batch[table].map((row, index) => ({ row, index }));
                if (table === 'scenes') {
                    items.sort((a, b) => (millis(a.row?.startedAt) - millis(b.row?.startedAt)) || (a.index - b.index));
                }
                for (const { row, index } of items) {
                    let res;
                    if (table === 'deletions') {
                        res = this.syncDeletion(row);
                    } else if (table === 'settings' || table === 'custom_dict') {
                        res = this.setValue(table, row);
                    } else {
                        res = this.upsert(table, row, { now, source: batch.client || '' });
                    }
                    if (res.diagnostics?.length) {
                        diagnostics.push({ table, index, key: str(row?.key ?? row?.id, 180), diagnostics: res.diagnostics });
                    }
                    if (res.status === 'changed') {
                        counts[table]++;
                        changedCounts[table]++;
                        if (table === 'scenes' || table === 'chats' || table === 'records') {
                            if (res.room) markAffected(res.room, res.sceneIds);
                        } else if (table === 'deletions') {
                            if (res.room) markAffected(res.room, res.sceneIds);
                        }
                    } else if (res.status === 'same') {
                        // Legacy compat: `counts` counts all accepted items (changed + same) so old scripts acknowledge cleanly.
                        counts[table]++;
                        sameCounts[table]++;
                    } else {
                        rejected.push({ table, index, key: str(row?.key ?? row?.id, 180), reason: res.reason || 'invalid' });
                    }
                }
            }

            const delayKeys = ['likeClickDelayMinRange', 'likeClickDelayMaxRange'];
            const values = this.settings();
            if (values[delayKeys[0]] > values[delayKeys[1]]) {
                const last = (batch.settings || []).filter(x => delayKeys.includes(x.key)).at(-1);
                if (last) {
                    const other = delayKeys[1 - delayKeys.indexOf(last.key)];
                    this.run("INSERT INTO settings VALUES (?,?,?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updatedAt=excluded.updatedAt,author=excluded.author,revision=excluded.revision",
                        other, JSON.stringify(values[last.key]), now, 'desktop', ++this.change);
                }
            }

            // Transactionally bump per-scene data revisions (at most once per affected scene) and invalidate exact caches.
            for (const [r, scenes] of affectedScenes) {
                if (scenes.has('*')) {
                    this.bumpRoomDataVersions(r);
                    this.invalidateSceneCache(r);
                } else {
                    for (const sid of scenes) {
                        this.bumpSceneDataVersion(r, sid);
                        this.invalidateSceneCache(r, sid);
                    }
                }
            }
        });

        const anyChanged = Object.values(changedCounts).some(Boolean);
        if (anyChanged) {
            this.dataVersion++;
            if (changedCounts.deletions || changedCounts.custom_dict) this.mutationVersion++;
            for (const r of affectedScenes.keys()) {
                this.bumpRoom(r);
                if (this.roomsCache && !this.roomsCache.includes(r)) this.roomsCache = null;
            }
            if (changedCounts.deletions) this.roomsCache = null;
        }
        const affectedRooms = [...affectedScenes.keys()];
        const affectedScenesObj = Object.fromEntries([...affectedScenes].map(([r, s]) => [r, [...s]]));
        return {
            counts,
            changedCounts,
            sameCounts,
            rejected,
            diagnostics,
            affectedRooms,
            affectedScenes: affectedScenesObj,
            revision: this.change
        };
    }

    previewDeletion(spec, options) { return D.publicPlan(D.plan(this, spec, options)); }

    deleteHistory(spec, expected, backupDirectory = null) {
        const result = this.atomic(() => {
            const p = D.plan(this, spec);
            if (expected && JSON.stringify(p.counts) !== JSON.stringify(expected)) throw D.fail('待删除数量已变化，请重新预览确认', 409);
            if (!Object.values(p.counts).some(Boolean)) throw D.fail('没有可删除的记录', 409);
            const backupPath = backupDirectory ? D.backup(this, p, backupDirectory) : null;
            const out = { ...D.apply(this, p, randomUUID(), 'desktop'), backupPath, room: p.room, sceneId: p.sceneId, kind: p.kind };
            if (p.scope === 'room') {
                this.bumpRoomDataVersions(p.room);
                this.invalidateSceneCache(p.room);
            } else {
                const sid = p.sceneId || 'unassigned';
                this.bumpSceneDataVersion(p.room, sid);
                this.invalidateSceneCache(p.room, sid);
            }
            return out;
        });
        this.dataVersion++;
        this.mutationVersion++;
        this.bumpRoom(result.room);
        this.roomsCache = null;
        return result;
    }

    syncDeletion(row) {
        const id = String(row?.id || '');
        if (!/^[a-zA-Z0-9_-]{8,120}$/.test(id) || row.scope !== 'scene' || !['gifts', 'sc'].includes(row.kind) || !millis(row.cutoffTime)) {
            return { status: 'rejected', reason: 'invalid_deletion' };
        }
        if (this.one('SELECT id FROM deletions WHERE id=?', id)) {
            return { status: 'same', reason: 'duplicate_deletion' };
        }
        let p;
        try { p = D.plan(this, row, { remote: true }); }
        catch (error) {
            if (error.status === 400 || error.status === 409) return { status: 'rejected', reason: 'deletion_conflict' };
            throw error;
        }
        D.apply(this, p, id, str(row.author || 'scriptcat', 80));
        return { status: 'changed', room: p.room, sceneIds: p.sceneId ? [p.sceneId] : ['*'] };
    }

    setValue(table, row) {
        const key = row?.key;
        const old = typeof key === 'string' ? this.one('SELECT * FROM ' + table + ' WHERE key=?', key) : null;
        const value = table === 'settings' ? validSetting(key, row?.value)
            : dictKeys.includes(key) && typeof row?.value === 'string' && row.value.length <= 65536 ? normalizeDict(row.value) : undefined;
        const author = str(row?.author || 'desktop', 80);
        const updatedAt = Math.min(millis(row?.updatedAt) || this.now(), this.now() + 120000);
        if (value === undefined) return { status: 'rejected', reason: 'invalid_value' };
        if (old && (row.seed || old.updatedAt > updatedAt || (old.updatedAt === updatedAt && old.author >= author))) {
            return { status: 'same', reason: 'stale_value' };
        }
        const serialized = JSON.stringify(value);
        if (old && old.value === serialized && old.updatedAt === updatedAt && old.author === author) {
            return { status: 'same', reason: 'unchanged' };
        }
        this.run('INSERT INTO ' + table + ' VALUES (?,?,?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updatedAt=excluded.updatedAt,author=excluded.author,revision=excluded.revision',
            key, serialized, updatedAt, author, ++this.change);
        return { status: 'changed' };
    }

    settings() {
        return { ...defaultSettings, ...Object.fromEntries(this.rows('SELECT key,value FROM settings').map(row => [row.key, JSON.parse(row.value)])) };
    }

    dictionary() {
        return {
            ...Object.fromEntries(dictKeys.map(key => [key, ''])),
            ...Object.fromEntries(this.rows('SELECT key,value FROM custom_dict').map(row => [row.key, normalizeDict(JSON.parse(row.value))]))
        };
    }

    maxSceneRevision() {
        return this.one('SELECT COALESCE(MAX(revision),0) AS r FROM scenes')?.r || 0;
    }

    pull(since, options = {}) {
        if (options.tables === 'scenes') {
            const watermark = millis(options.watermark) || Number(options.watermark) || this.change;
            const limit = Math.min(250, Math.max(1, Number(options.limit) || 250));
            const rows = this.rows(
                'SELECT * FROM scenes WHERE revision>? AND revision<=? ORDER BY revision LIMIT ?',
                since, watermark, limit + 1
            );
            const more = rows.length > limit;
            const selected = rows.slice(0, limit);
            const sceneCursor = more ? selected.at(-1).revision : watermark;
            return {
                scenes: selected.map(dataOf),
                settings: [],
                custom_dict: [],
                deletions: [],
                more,
                watermark,
                sceneCursor,
                revision: this.change,
                protocolVersion: SE.PROTOCOL_VERSION
            };
        }
        const queries = ['scenes', 'settings', 'custom_dict', 'deletions'].map(table =>
            this.rows('SELECT * FROM ' + table + ' WHERE revision>? ORDER BY revision LIMIT 251', since)
                .map(row => ({ table, row }))
        );
        const changes = queries.flat().sort((a, b) => a.row.revision - b.row.revision);
        const selected = changes.slice(0, 250);
        const result = {
            scenes: [], settings: [], custom_dict: [], deletions: [], more: changes.length > 250,
            revision: changes.length > 250 ? selected.at(-1).row.revision : this.change,
            protocolVersion: SE.PROTOCOL_VERSION
        };
        for (const { table, row } of selected) {
            if (table === 'scenes') result.scenes.push(dataOf(row));
            else if (table === 'deletions') result.deletions.push(D.wire(this, row));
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

    /**
     * Conditionally writes scene_cache inside a transaction only if sceneRev, dataRev,
     * dictHash and mutationVersion still match the snapshot taken before computation (C03).
     */
    writeSceneCacheIfCurrent({ cacheKey, room, sceneId, dictHash, sceneRev, dataRev, mutationVersion, payload }) {
        return this.atomic(() => {
            if (this.mutationVersion !== mutationVersion) return false;
            const currentScene = this.one('SELECT revision FROM scenes WHERE id=?', sceneId);
            if (!currentScene || currentScene.revision !== sceneRev) return false;
            const currentDataRev = this.sceneDataVersion(room, sceneId);
            if (currentDataRev !== dataRev) return false;
            const currentDict = JSON.stringify(this.dictionary());
            if (currentDict !== dictHash) return false;
            this.run(
                'INSERT INTO scene_cache(cacheKey,room,sceneId,dictHash,sceneRev,cacheVer,dataRev,payload) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(cacheKey) DO UPDATE SET dictHash=excluded.dictHash,sceneRev=excluded.sceneRev,cacheVer=excluded.cacheVer,dataRev=excluded.dataRev,payload=excluded.payload',
                cacheKey, room, sceneId, dictHash, sceneRev, STATS_CACHE_VERSION, dataRev, payload
            );
            return true;
        });
    }

    rooms() {
        if (this.roomsCache) return [...this.roomsCache];
        const list = this.rows('SELECT room FROM monitored_rooms UNION SELECT DISTINCT room FROM scenes UNION SELECT DISTINCT room FROM chats UNION SELECT DISTINCT room FROM records ORDER BY room').map(row => row.room);
        this.roomsCache = list;
        return [...list];
    }

    setManualSceneEnd(roomInput, sceneId, opts = {}) {
        const supplied = roomId(roomInput);
        if (!supplied) throw Object.assign(Error('请选择房间'), { status: 400 });
        const room = this.canonical(supplied);
        const sid = String(sceneId || '').slice(0, 100);
        if (!sid || sid === 'unassigned') throw Object.assign(Error('请选择单场直播'), { status: 400 });
        const row = this.one('SELECT id,startedAt,lastLiveAt,endedAt,payload FROM scenes WHERE room=? AND id=?', room, sid);
        if (!row) throw Object.assign(Error('未找到本房间对应场次'), { status: 404 });
        const scene = SE.normalizeLegacyScene(dataOf(row));
        if (!scene) throw Object.assign(Error('场次数据无效'), { status: 400 });
        const now = this.now();
        if (this.active(scene, now)) throw Object.assign(Error('本场仍在直播或正在同步，请等待下播后再补录'), { status: 409 });

        const prevState = SE.deriveSceneState(scene);
        const maxCov = (scene.coverage || []).reduce((m, r) => Math.max(m, millis(r?.[1])), 0);
        const minEnd = Math.max(scene.startedAt, maxCov, millis(scene.lastLiveAt));

        if (opts && opts.clear === true) {
            if (scene.endEvidenceSource !== 'manual') throw Object.assign(Error('仅手动补录的下播时间支持恢复为下播未知'), { status: 400 });
            const hasInferred = millis(scene.inferredAt) >= millis(scene.lastLiveAt) && millis(scene.inferredAt) > 0;
            const restoredInferredAt = hasInferred ? millis(scene.inferredAt) : Math.max(now, minEnd);
            const restoredSource = hasInferred ? (scene.inferredSource || 'desktop-init-poll') : 'manual-cleared';
            const restoredId = hasInferred && scene.inferredId ? scene.inferredId : ('desktop-inf:' + sid + ':' + restoredInferredAt);
            const restoredEst = Math.min(restoredInferredAt, Math.max(millis(scene.estimatedEndedAt), minEnd));
            const next = {
                ...scene,
                endedAt: 0,
                endEvidenceAt: 0,
                endEvidenceSource: '',
                endEvidenceId: '',
                inferredAt: restoredInferredAt,
                inferredSource: restoredSource,
                inferredId: restoredId,
                estimatedEndedAt: restoredEst,
                sceneState: 'INFERRED_ENDED',
                protocolVersion: Math.max(scene.protocolVersion || 1, SE.PROTOCOL_VERSION)
            };
            delete next.manualEndAt;
            delete next.manualEndUpdatedAt;
            delete next.endOccurredAt;
            return this.atomic(() => {
                this.run(
                    'UPDATE scenes SET endedAt=?,revision=?,payload=? WHERE id=?',
                    0, ++this.change, JSON.stringify(next), sid
                );
                this.recordSceneEvent({
                    eventId: 'manual-end-clear:' + sid + ':' + now + ':' + this.change,
                    sceneId: sid,
                    room,
                    type: 'MANUAL_END_CLEARED',
                    reason: 'manual-cleared',
                    source: 'manual',
                    observedAt: now,
                    occurredAt: null,
                    details: { prevEndedAt: scene.endedAt || 0, estimatedEndedAt: restoredEst }
                });
                this.bumpSceneDataVersion(room, sid);
                this.dataVersion++;
                this.mutationVersion++;
                this.bumpRoom(room);
                this.invalidateSceneCache(room, sid);
                return next;
            });
        }

        let targetEnd = millis(opts?.endedAt);
        if (!targetEnd) throw Object.assign(Error('请填写有效的下播时间'), { status: 400 });
        if (targetEnd > now + 60000) throw Object.assign(Error('下播时间不能晚于当前时间'), { status: 400 });
        if (targetEnd < minEnd && minEnd - targetEnd < 1000) targetEnd = minEnd;
        if (targetEnd < minEnd) throw Object.assign(Error('下播时间不能早于最后采集或在线时间'), { status: 400 });
        const nextScene = this.one('SELECT startedAt FROM scenes WHERE room=? AND startedAt>? ORDER BY startedAt ASC LIMIT 1', room, scene.startedAt);
        if (nextScene && targetEnd > nextScene.startedAt) throw Object.assign(Error('下播时间不能晚于下一场开播时间'), { status: 400 });

        const endId = 'manual-end:' + sid + ':' + targetEnd;
        const next = {
            ...scene,
            endedAt: targetEnd,
            endEvidenceAt: targetEnd,
            endEvidenceSource: 'manual',
            endEvidenceId: endId,
            sceneState: 'ENDED',
            manualEndAt: targetEnd,
            manualEndUpdatedAt: now,
            protocolVersion: Math.max(scene.protocolVersion || 1, SE.PROTOCOL_VERSION)
        };
        delete next.endOccurredAt;
        return this.atomic(() => {
            this.run(
                'UPDATE scenes SET endedAt=?,revision=?,payload=? WHERE id=?',
                targetEnd, ++this.change, JSON.stringify(next), sid
            );
            this.recordSceneEvent({
                eventId: 'manual-end:' + sid + ':' + targetEnd + ':' + this.change,
                sceneId: sid,
                room,
                type: 'MANUAL_END',
                reason: 'manual',
                source: 'manual',
                observedAt: now,
                occurredAt: targetEnd,
                details: { prevState, prevEndedAt: scene.endedAt || 0, endedAt: targetEnd, endEvidenceId: endId }
            });
            this.bumpSceneDataVersion(room, sid);
            this.dataVersion++;
            this.mutationVersion++;
            this.bumpRoom(room);
            this.invalidateSceneCache(room, sid);
            return next;
        });
    }

    scenes(room) {
        return this.rows('SELECT payload FROM scenes WHERE room=? ORDER BY startedAt DESC', room).map(dataOf);
    }

    close() { this.db.close(); }
}

module.exports = {
    STATS_CACHE_VERSION,
    normalizeDict,
    Archive,
    roomId,
    millis,
    defaultSettings,
    dictKeys,
    rangesUnion,
    dataOf,
    mergeEvent
};
