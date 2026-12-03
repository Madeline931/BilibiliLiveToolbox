'use strict';

const { createHash, randomUUID } = require('node:crypto');
const { brotliDecompressSync, inflateSync } = require('node:zlib');
const { WebSocket } = require('ws');
const { safeJSON, USER_AGENT } = require('./bilibili.cjs');
const { createEventParser, extractDanmuWsBadges, timestamp } = require('./original-events.cjs');

const {cleanName,cleanId}=require('./emojis.cjs');
const maxFrame = 16 * 1024 * 1024;
const liveCommands = new Set(['LIVE', 'PREPARING', 'ROOM_CHANGE']);

function encodePacket(op, value = '') {
    const payload = Buffer.from(typeof value === 'string' ? value : JSON.stringify(value));
    const header = Buffer.alloc(16);
    header.writeUInt32BE(16 + payload.length, 0);
    header.writeUInt16BE(16, 4);
    header.writeUInt16BE(1, 6);
    header.writeUInt32BE(op, 8);
    header.writeUInt32BE(1, 12);
    return Buffer.concat([header, payload]);
}

function decodePackets(frame, consume) {
    let expanded = 0;
    function read(buffer, depth) {
        if (depth > 4 || buffer.length > maxFrame) throw Error('直播数据包超出解压限制');
        let offset = 0;
        while (offset < buffer.length) {
            if (buffer.length - offset < 16) throw Error('直播数据包头不完整');
            const size = buffer.readUInt32BE(offset);
            const header = buffer.readUInt16BE(offset + 4);
            const version = buffer.readUInt16BE(offset + 6);
            const op = buffer.readUInt32BE(offset + 8);
            if (header < 16 || size < header || offset + size > buffer.length) throw Error('直播数据包长度无效');
            const body = buffer.subarray(offset + header, offset + size);
            offset += size;
            if (version === 2 || version === 3) {
                const expand = version === 2 ? inflateSync : brotliDecompressSync;
                const remaining = maxFrame - expanded;
                if (remaining < 16) throw Error('直播数据解压超限');
                const output = expand(body, { maxOutputLength: remaining });
                expanded += output.length;
                read(output, depth + 1);
            } else if (version === 0 || version === 1) {
                consume(op, body);
            }
        }
    }
    read(Buffer.isBuffer(frame) ? frame : Buffer.from(frame), 0);
}

function asObject(value) {
    if (typeof value !== 'string') return value && typeof value === 'object' ? value : {};
    try { return safeJSON(value); } catch { return {}; }
}

function decodeChat(room, event, parser, catalog = new Map()) {
    const info = event?.info;
    if (!Array.isArray(info)) return null;
    const header = Array.isArray(info[0]) ? info[0] : [];
    const meta = asObject(header[15]);
    const extra = asObject(meta.extra);
    const entry = info[2] || [];
    const own = extractDanmuWsBadges(event) || {};
    const uid = String(entry[0] || meta.user?.uid || own.uid || '').replace(/^0$/, '');
    const user = String(entry[1] || meta.user?.base?.name || own.user || '未知用户');
    const badge = parser.UserBadgeCache.resolve(uid, user, own, room, false);
    const stamp = String(header[4] || extra.timestamp || '');
    const explicit = [event.data?.id_str, event.data?.dmid_str, event.data?.dmid, event.dmid, extra.dmid_str, extra.dmid, meta.dmid_str, meta.dmid, extra.id_str, event.msg_id]
        .find(value => value != null && !['0',''].includes(String(value)));
    const id = explicit == null ? '' : String(explicit);
    const text = String(info[1] || extra.content || '').trim();
    const emojiEntries = new Map();
    const add = (raw, value = {}) => {
        const candidate = String(value.emoticon_unique || value.id || value.emoji_id || raw || '');
        const emojiId = candidate.replace(/^\[(.*)\]$/, '$1');
        const name=cleanName(value.emoticon_name||value.emoji||value.name||raw||emojiId||'表情');
        const rawName = String(raw || name);
        const image=String(value.url||value.img_url||value.emoji_url||value.image||catalog.get(cleanId(raw))?.image||catalog.get(cleanId(emojiId))?.image||'');
        const type = /^UPOWER_/i.test(emojiId) ? '充电' : /^UP_/i.test(emojiId) ? '粉丝团'
            : /^room_/i.test(emojiId) ? '房间' : '通用';
        const key = (emojiId || rawName).toLowerCase();
        const old = emojiEntries.get(key);
        if (!old || image) emojiEntries.set(key, { id: emojiId, rawName, name, image, type });
    };
    for (const [raw, value] of Object.entries(extra.emots || extra.emoticons || {})) {
        if (value && typeof value === 'object') add(raw, value);
    }
    if (header[13]?.url) add(text, header[13]);
    for(const match of text.matchAll(/\[[^\]\n]{1,100}\]/g)) if(/^\[(?:UPOWER|UP)_/i.test(match[0])||catalog.has(cleanId(match[0]))) add(match[0],catalog.get(cleanId(match[0]))||{});
    const imageOnly = Boolean(header[13]?.url || extra.emoticon_unique || Number(extra.dm_type) === 1);
    if (!text && !emojiEntries.size) return null;
    const time = timestamp(stamp);
    const salt = header[5] || extra.id_str || '';
    const key = id ? room + ':dmid:' + id : room + ':local:' + (
        stamp && salt ? createHash('sha256').update(JSON.stringify([room, stamp, salt, text])).digest('hex') : randomUUID());
    return { room, key, id, stamp, time, user, text, emojis: [...emojiEntries.values()], imageOnly, ...badge, uid };
}

class RoomWorker {
    constructor(manager, entry, startingMeta) {
        this.owner = manager;
        this.entry = entry;
        this.room = entry.room;
        this.live = null;
        this.phase = '连接中';
        this.lastError = '';
        this.parser = createEventParser(key => manager.config[key]);
        this.socket = null;
        this.authenticated = false;
        this.retries = 0;
        this.nodeIndex = 0;
        this.coveredFrom = 0;
        this.lastFrame = 0;
        this.queue = [];
        this.catalog=new Map();
        this.catalogAt=0;
        this.controller = new AbortController();
        this.scene = manager.archive.scenes(this.room)[0];
        this.loop = setInterval(() => void this.refresh(), 20000);
        this.writer = setInterval(() => this.flush(), 1000);
        void this.refresh(startingMeta);
    }
    status() {
        return { room: this.room, enabled: true, live: this.live, phase: this.phase, title: this.entry.title,
            anchorName: this.entry.anchorName, sceneId: this.scene?.id || '', error: this.lastError };
    }
    async refresh(known) {
        if (this.controller.signal.aborted || this.refreshing) return;
        this.refreshing = true;
        try {
            const meta = known || await this.owner.bilibili.room(this.room, this.controller.signal);
            if (this.controller.signal.aborted) return;
            meta.title ||= this.entry.title || '';
            meta.anchorName ||= this.entry.anchorName || '';
            this.entry = { ...this.entry, ...meta };
            if(meta.live) void this.refreshCatalog();
            this.owner.archive.run('UPDATE monitored_rooms SET title=?,anchorName=? WHERE room=?', meta.title, meta.anchorName, this.room);
            if (!meta.live) {
                this.endScene(this.live ? Date.now() : this.scene?.lastLiveAt);
                this.live = false;
                this.phase = '未开播';
                this.lastError = '';
                this.socket?.terminate();
                clearTimeout(this.retryTimer);
                this.retryTimer = null;
            } else {
                const now = Date.now();
                const id = this.room + ':' + meta.startedAt;
                if (this.scene && this.scene.id !== id) {
                    this.endScene(this.scene.lastLiveAt);
                    this.scene = null;
                    this.coveredFrom = this.authenticated ? now : 0;
                }
                const previous = this.scene?.titleHistory || [];
                const titleHistory = meta.title && previous.at(-1)?.title !== meta.title ? [...previous, { at: now, title: meta.title }] : previous;
                this.live = true;
                this.scene = { ...(this.scene || {}), id, room: this.room, startedAt: meta.startedAt,
                    lastLiveAt: now, endedAt: 0, anchorName: meta.anchorName,
                    title: meta.title, titleHistory };
                this.saveScene(this.authenticated ? Math.min(now, this.lastFrame) : 0);
                if (!this.socket && !this.retryTimer && !this.connecting) void this.connect();
            }
        } catch (error) {
            if (!this.controller.signal.aborted) this.report(error);
        } finally {
            this.refreshing = false;
            this.owner.change('rooms', this.room);
        }
    }
    saveScene(to) {
        if (!this.scene) return;
        const from = Math.max(this.coveredFrom, this.scene.startedAt);
        const coverage = this.coveredFrom && to >= from ? [[from, to]] : [];
        this.owner.archive.push({ scenes: [{ ...this.scene, coverage }] });
    }
    endScene(at) {
        if (!this.scene || this.scene.endedAt || !at) return;
        this.scene.endedAt = Math.max(this.scene.startedAt, at);
        this.saveScene(Math.min(at, this.lastFrame));
        this.coveredFrom = 0;
    }
    report(error) {
        this.lastError = String(error?.message || error).slice(0, 170);
        this.phase = this.authenticated ? '采集中' : '等待重连';
        this.owner.change('rooms', this.room);
    }
    async refreshCatalog() {
        if(this.catalogLoading||Date.now()-this.catalogAt<300000)return;
        this.catalogLoading=true;
        try {const result=await this.owner.bilibili.emotes({room:this.room});
            for(const group of result.groups) for(const emoji of group.items) {
                for(const name of [emoji.id,emoji.rawName,emoji.name]) if(name)this.catalog.set(cleanId(name),emoji);
                const prefix=group.label==='充电'?'UPOWER':group.label==='粉丝团'?'UP':'';
                if(prefix&&result.uid&&emoji.name)this.catalog.set(cleanId(prefix+'_'+result.uid+'_'+emoji.name),emoji);
            }
            if(result.groups.length)this.catalogAt=Date.now();
        } catch {} finally {this.catalogLoading=false;}
    }
    async connect() {
        if (this.connecting || this.socket || !this.live || this.controller.signal.aborted) return;
        this.connecting = true;
        this.phase = '正在认证';
        const signal = this.controller.signal;
        try {
            void this.refreshCatalog();
            const auth = await this.owner.bilibili.danmu(this.room, signal);
            if (signal.aborted || !this.live) return;
            const node = auth.nodes[this.nodeIndex++ % auth.nodes.length];
            const url = 'wss://' + node.host + ':' + node.wss_port + '/sub';
            const socket = new WebSocket(url, { maxPayload: maxFrame, perMessageDeflate: false, handshakeTimeout: 10000,
                headers: { Origin: 'https://live.bilibili.com', 'User-Agent': USER_AGENT,
                    ...(auth.cookie && /(?:^|\.)bilibili\.com$/.test(node.host) ? { Cookie: auth.cookie } : {}) } });
            this.socket = socket;
            socket.on('open', () => {
                socket.send(encodePacket(7, { uid: auth.uid, roomid: Number(this.room), protover: 3,
                    platform: 'web', type: 2, key: auth.token, buvid: auth.buvid }));
                this.authTimer = setTimeout(() => { this.report(Error('B 站弹幕认证超时')); socket.terminate(); }, 10000);
            });
            socket.on('message', data => {
                try { decodePackets(data, (op, body) => this.frame(socket, op, body)); }
                catch (error) { this.report(error); }
            });
            socket.on('error', error => this.report(error));
            socket.on('close', () => {
                if (this.socket !== socket) return;
                clearTimeout(this.authTimer);
                clearInterval(this.heartbeat);
                if (this.authenticated) this.saveScene(this.lastFrame);
                this.authenticated = false;
                this.coveredFrom = 0;
                this.socket = null;
                this.flush();
                this.reconnect();
            });
            void this.owner.bilibili.gifts(this.room, signal).then(groups =>
                groups.forEach(group => this.parser.ingestGiftConfigData(group))).catch(() => {});
        } catch (error) {
            if (!signal.aborted) {
                this.report(error);
                this.reconnect();
            }
        } finally {
            this.connecting = false;
            this.owner.change('rooms', this.room);
        }
    }
    frame(socket, op, body) {
        const now = Date.now();
        if (op === 8) {
            const response = safeJSON(body.toString());
            clearTimeout(this.authTimer);
            if (response.code !== 0) {
                this.report(Error('B 站弹幕节点认证返回 ' + response.code));
                socket.terminate();
                return;
            }
            this.authenticated = true;
            this.phase = '采集中';
            this.lastError = '';
            this.retries = 0;
            this.coveredFrom = now;
            this.lastFrame = now;
            this.saveScene(now);
            this.owner.change('rooms', this.room);
            socket.send(encodePacket(2, '[object Object]'));
            clearInterval(this.heartbeat);
            this.heartbeat = setInterval(() => {
                if (Date.now() - this.lastFrame > 70000) socket.terminate();
                else if (socket.readyState === WebSocket.OPEN) socket.send(encodePacket(2, '[object Object]'));
            }, 30000);
        } else if (this.authenticated && (op === 3 || op === 5)) {
            this.lastFrame = now;
            if(op===5)try{this.event(safeJSON(body.toString()));}catch(error){this.report(error);}
        }
    }
    event(payload) {
        const command = String(payload?.cmd || '').split(':', 1)[0];
        if (liveCommands.has(command)) {
            if (command === 'PREPARING') {
                this.endScene(Date.now());
                this.live = false;
                this.phase = '未开播';
                this.socket?.terminate();
            } else {
                const title = String(payload.data?.title || '').trim();
                if (this.scene && !this.scene.endedAt && title && title !== this.scene.title) {
                    this.scene.title = title;
                    this.scene.titleHistory.push({ title, at: Date.now() });
                    this.saveScene(this.lastFrame);
                }
                void this.refresh();
            }
            this.owner.change('rooms', this.room);
            return;
        }
        if (!this.live) return;
        const sceneId = this.scene?.id || 'unassigned';
        if (command === 'DANMU_MSG') {
            const chat = decodeChat(this.room,payload,this.parser,this.catalog);
            if (chat) this.queue.push({ table: 'chats', row: { ...chat, sceneId } });
        } else if (this.owner.config.liveRecordsEnabled) {
            const rows = command === 'SEND_GIFT_V2' ? this.parser.extractSendGiftV2Records(this.room, payload)
                : [this.parser.extractRecord(this.room, payload)].filter(Boolean);
            for (const record of rows) this.queue.push({ table: 'records', row: { ...record, sceneId } });
        }
        if (this.queue.length >= 150) this.flush();
    }
    flush() {
        if (!this.queue.length) return;
        const queued = this.queue.splice(0, 150);
        const batch = { chats: [], records: [] };
        for (const { table, row } of queued) batch[table].push(row);
        try {
            this.owner.archive.push(batch);
            this.owner.change('events', this.room);
        } catch (error) {
            this.queue.unshift(...queued);
            this.report(error);
        }
    }
    reconnect() {
        if (!this.live || this.controller.signal.aborted || this.retryTimer) return;
        this.phase = '等待重连';
        const delay = Math.min(60000, 1500 * 2 ** Math.min(this.retries++, 6)) + Math.floor(Math.random() * 450);
        this.retryTimer = setTimeout(() => { this.retryTimer = null; void this.connect(); }, delay);
        this.owner.change('rooms', this.room);
    }
    stop() {
        this.controller.abort();
        clearInterval(this.loop);
        clearInterval(this.writer);
        clearInterval(this.heartbeat);
        clearTimeout(this.authTimer);
        clearTimeout(this.retryTimer);
        const socket = this.socket;
        this.socket = null;
        socket?.terminate();
        if (this.authenticated) this.saveScene(this.lastFrame);
        while (this.queue.length) {
            const before = this.queue.length;
            this.flush();
            if (this.queue.length >= before) break;
        }
    }
}

class RoomManager {
    constructor(archive, bilibili, change) {
        Object.assign(this, { archive, bilibili, change });
        this.workers = new Map();
        this.refreshConfig();
    }
    refreshConfig() { this.config = this.archive.settings(); }
    start() {
        for (const row of this.archive.watched()) if (row.enabled) this.enable(row);
    }
    enable(row, meta) {
        if (!this.workers.has(row.room)) this.workers.set(row.room, new RoomWorker(this, row, meta));
    }
    async add(entered) {
        const meta = await this.bilibili.room(entered);
        this.archive.watch(meta);
        this.enable(this.archive.one('SELECT * FROM monitored_rooms WHERE room=?', meta.room), meta);
        this.change('rooms', meta.room);
        return meta;
    }
    set(room, enabled) {
        const row = this.archive.one('SELECT * FROM monitored_rooms WHERE room=?', room);
        if (!row) throw Object.assign(Error('房间不在监测列表'), { status: 404 });
        if (enabled) {
            this.archive.run('UPDATE monitored_rooms SET enabled=1 WHERE room=?', room);
            this.enable({ ...row, enabled: 1 });
        } else {
            this.archive.run('UPDATE monitored_rooms SET enabled=0 WHERE room=?', room);
            this.workers.get(room)?.stop();
            this.workers.delete(room);
        }
        this.change('rooms', room);
    }
    delete(room) {
        this.set(room, false);
        this.archive.run('DELETE FROM monitored_rooms WHERE room=?', room);
        this.change('rooms', room);
    }
    statuses() {
        const watched=new Map(this.archive.watched().map(row=>[row.room,row]));
        return this.archive.rooms().flatMap(room=>{
            const row=watched.get(room),worker=this.workers.get(room),scene=this.archive.scenes(room)[0];
            if(worker && worker.authenticated)return [worker.status()];
            if(this.archive.active(scene))return [{...row,room,watched:!!row,enabled:!!row?.enabled,live:true,phase:'脚本同步',anchorName:scene.anchorName||row?.anchorName||'',title:scene.title,sceneId:scene.id,error:''}];
            if(worker)return [worker.status()];
            return row?[{...row,enabled:!!row.enabled,live:null,phase:'已暂停',error:''}]:[];
        });
    }
    restart() {
        this.stop();
        this.start();
    }
    stop() {
        for (const worker of this.workers.values()) worker.stop();
        this.workers.clear();
    }
}

module.exports = { RoomManager, RoomWorker, encodePacket, decodePackets, decodeChat };
