'use strict';

const { DatabaseSync } = require('node:sqlite');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { isSea, getAsset } = require('node:sea');
const { CONFIG_SCHEMA } = require('./original-config.cjs');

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

function mergeScene(old, row) {
    const ordered = new Map();
    for (const item of [old, row]) {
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
    return {
        ...old, ...row, titleHistory, title: titleHistory.at(-1)?.title || '',
        anchorName: row.anchorName || old?.anchorName || '',
        lastLiveAt: Math.max(old?.lastLiveAt || 0, row.lastLiveAt),
        endedAt: Math.max(old?.endedAt || 0, row.endedAt),
        coverage: rangesUnion([...(old?.coverage || []), ...(row.coverage || [])])
    };
}

function mergeEvent(old, row) {
    if (!old) return row;
    const result = { ...old, ...row, time: old.time || row.time };
    if (row.sceneId === 'unassigned') result.sceneId = old.sceneId;
    if (present(old.uid) && !present(row.uid)) result.uid = old.uid;
    if (named(old.user) && !named(row.user)) result.user = old.user;
    for (const key of ['medalName', 'medalLevel', 'medalGuard', 'wealthLevel', 'guardLevel', 'orderId', 'stamp']) {
        if (!row[key] && old[key]) result[key] = old[key];
    }
    if (!row.emojis?.length && old.emojis?.length) result.emojis = old.emojis;
    if (old.priceExact && !row.priceExact) {
        Object.assign(result, { price: old.price, priceExact: true, unit: old.unit, guardCommand: old.guardCommand });
    } else if (row.price == null && old.price != null) {
        result.price = old.price;
    }
    return result;
}

class Archive {
    constructor(filename) {
        this.db = new DatabaseSync(filename);
        const schema = isSea() ? getAsset('schema.sql', 'utf8') : readFileSync(join(__dirname, 'schema.sql'), 'utf8');
        this.db.exec(schema);
        this.statements = new Map();
        this.change = Number(this.one("SELECT value FROM metadata WHERE key='revision'").value);
        this.dataVersion = 0;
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
    watched() { return this.rows('SELECT * FROM monitored_rooms ORDER BY addedAt, room'); }
    watch(meta, enabled = true) {
        this.atomic(() => {
            if (meta.entered !== meta.room) this.addAlias(meta.entered, meta.room);
            this.run('INSERT INTO monitored_rooms VALUES (?,?,?,?,?,?) ON CONFLICT(room) DO UPDATE SET enabled=excluded.enabled, anchorName=excluded.anchorName, title=excluded.title',
                meta.room, meta.entered, Number(enabled), meta.anchorName || '', meta.title || '', Date.now());
        });
    }
    addAlias(alias, room) {
        this.run('INSERT INTO room_aliases VALUES (?,?) ON CONFLICT(alias) DO UPDATE SET room=excluded.room', alias, room);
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
        this.dataVersion++;
    }
    scope(row, room) {
        if (typeof row.sceneId === 'string' && row.sceneId.startsWith(room + ':') && millis(row.sceneId.slice(room.length + 1))) return row.sceneId;
        if (row.sceneId && row.sceneId !== 'unassigned') return 'unassigned';
        return this.one('SELECT id FROM scenes WHERE room=? AND startedAt<=? AND (endedAt>=? OR (endedAt=0 AND lastLiveAt+60000>=?)) ORDER BY startedAt DESC LIMIT 1',
            room, row.time, row.time, row.time)?.id || 'unassigned';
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
            const old = this.one('SELECT payload FROM scenes WHERE id=?', id);
            const built = mergeScene(dataOf(old), row);
            const payload = JSON.stringify(built);
            if (old?.payload === payload) return true;
            this.run('INSERT INTO scenes VALUES (?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET lastLiveAt=excluded.lastLiveAt,endedAt=excluded.endedAt,revision=excluded.revision,payload=excluded.payload',
                id, room, startedAt, built.lastLiveAt, built.endedAt, ++this.change, payload);
            if (!old) {
                for (const t of ['chats', 'records']) this.run("UPDATE " + t + " SET sceneId=?,payload=json_set(payload,'$.sceneId',?) WHERE room=? AND sceneId='unassigned' AND time BETWEEN ? AND ?",
                    id, id, room, startedAt, built.endedAt || built.lastLiveAt + 60000);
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
        row.sceneId = this.scope(row, room);

        if (table === 'chats') {
            if (!key.startsWith(room + ':dmid:') && !key.startsWith(room + ':local:')) return false;
            row.emojis = Array.isArray(input.emojis) ? input.emojis.filter(emoji => emoji && typeof emoji === 'object').slice(0, 100) : [];
            if (present(row.id) && String(row.id).length <= 150) {
                const canonical = room + ':dmid:' + row.id;
                if (key.startsWith(room + ':local:')) {
                    this.run('DELETE FROM chats WHERE key=?', key);
                    row.sourceKey = key;
                }
                key = canonical;
                row.key = key;
            }
        } else {
            if (!kinds.includes(row.kind) || !key.startsWith(room + '|' + row.kind + '|')) return false;
            row.price = input.price != null && Number.isFinite(Number(input.price)) && Number(input.price) >= 0 ? Number(input.price) : null;
            if (row.kind === 'gift' && row.comboId) {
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
        }

        let old = this.one('SELECT payload FROM ' + table + ' WHERE key=?', key);
        if (table === 'records' && row.kind === 'guard' && row.uid && row.guardLevel && !old) {
            const matches = this.rows("SELECT key,payload FROM records WHERE room=? AND uid=? AND kind='guard' AND guardLevel=? AND time BETWEEN ? AND ? LIMIT 20",
                room, row.uid, row.guardLevel, row.time - 3000, row.time + 3000).filter(item => {
                const candidate = dataOf(item);
                return Boolean(row.priceExact) !== Boolean(candidate.priceExact) && (!row.orderId || !candidate.orderId)
                    && (row.quantity || 1) === (candidate.quantity || 1);
            });
            if (matches.length === 1) {
                old = matches[0];
                if (row.orderId && old.key !== key) this.run('DELETE FROM records WHERE key=?', old.key);
                else row.key = key = old.key;
            }
        }
        const built = mergeEvent(dataOf(old), row);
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
    push(batch) {
        const counts = { scenes: 0, chats: 0, records: 0, settings: 0, custom_dict: 0 };
        const rejected = [];
        this.atomic(() => {
            const total = Object.keys(counts).reduce((sum, table) => sum + (Array.isArray(batch[table]) ? batch[table].length : 0), 0);
            if (total > 500) throw Object.assign(new Error('单批最多 500 条'), { status: 400 });
            for (const table of Object.keys(counts)) {
                if (!Array.isArray(batch[table])) continue;
                batch[table].forEach((row, index) => {
                    const valid = table === 'settings' || table === 'custom_dict' ? this.setValue(table, row) : this.upsert(table, row);
                    if (valid) counts[table]++;
                    else rejected.push({ table, index, key: str(row?.key ?? row?.id, 180) });
                });
            }
        });
        if (Object.values(counts).some(Boolean)) this.dataVersion++;
        return { counts, rejected, revision: this.change };
    }
    setValue(table, row) {
        const key = row?.key;
        const old = typeof key === 'string' ? this.one('SELECT * FROM ' + table + ' WHERE key=?', key) : null;
        const value = table === 'settings' ? validSetting(key, row?.value)
            : dictKeys.includes(key) && typeof row?.value === 'string' && row.value.length <= 65536 ? row.value : undefined;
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
            ...Object.fromEntries(this.rows('SELECT key,value FROM custom_dict').map(row => [row.key, JSON.parse(row.value)])) };
    }
    pull(since) {
        const queries = ['scenes', 'settings', 'custom_dict'].map(table => this.rows('SELECT * FROM ' + table + ' WHERE revision>? ORDER BY revision LIMIT 251', since)
            .map(row => ({ table, row })));
        const changes = queries.flat().sort((a, b) => a.row.revision - b.row.revision);
        const selected = changes.slice(0, 250);
        const result = { scenes: [], settings: [], custom_dict: [], more: changes.length > 250,
            revision: changes.length > 250 ? selected.at(-1).row.revision : this.change };
        for (const { table, row } of selected) {
            if (table === 'scenes') result.scenes.push(dataOf(row));
            else result[table].push({ ...row, value: JSON.parse(row.value) });
        }
        return result;
    }
    rooms() {
        return this.rows('SELECT room FROM monitored_rooms UNION SELECT DISTINCT room FROM scenes UNION SELECT DISTINCT room FROM chats UNION SELECT DISTINCT room FROM records ORDER BY room').map(row => row.room);
    }
    scenes(room) {
        return this.rows('SELECT payload FROM scenes WHERE room=? ORDER BY startedAt DESC', room).map(dataOf);
    }
    close() { this.db.close(); }
}

module.exports = { Archive, roomId, millis, defaultSettings, dictKeys, rangesUnion, dataOf };
