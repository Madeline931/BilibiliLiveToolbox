'use strict';

const { createHash, createCipheriv, createDecipheriv, randomBytes, randomUUID } = require('node:crypto');
const { existsSync, readFileSync, writeFileSync, renameSync, rmSync } = require('node:fs');
const { join } = require('node:path');
const { spawnSync } = require('node:child_process');
const QRCode = require('qrcode');
const {cleanName}=require('./emojis.cjs');
const { roomId, millis } = require('./db.cjs');

const WEB = 'https://api.bilibili.com';
const LIVE = 'https://api.live.bilibili.com';
const PASS = 'https://passport.bilibili.com/x/passport-login/web/qrcode';
const NAV = WEB + '/x/web-interface/nav';
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/144.0.0.0 Safari/537.36';
const loginNames = ['SESSDATA', 'bili_jct', 'DedeUserID', 'DedeUserID__ckMd5', 'buvid3', 'buvid4', 'sid'];
const mixin = [46,47,18,2,53,8,23,32,15,50,10,31,58,3,45,35,27,43,5,49,33,9,42,19,29,28,14,39,12,38,41,13,37,48,7,16,24,55,40,61,26,17,0,1,60,51,30,4,22,25,54,21,56,59,6,63,57,62,11,36,20,34,44,52];

function query(base, params) {
    const url = new URL(base);
    for (const [key, val] of Object.entries(params)) if (val !== undefined && val !== null) url.searchParams.set(key, String(val));
    return url;
}

function signWbi(parameters, keys, now = Date.now()) {
    const secret = mixin.map(index => (keys.img + keys.sub)[index]).join('').slice(0, 32);
    if (secret.length !== 32) throw Error('B 站签名密钥不可用');
    const data = { ...parameters, wts: Math.floor(now / 1000) };
    const encoded = Object.keys(data).sort().map(key =>
        encodeURIComponent(key) + '=' + encodeURIComponent(String(data[key]).replace(/[!'()*]/g, ''))).join('&');
    return encoded + '&w_rid=' + createHash('md5').update(encoded + secret).digest('hex');
}

function parseCookies(value) {
    const cookie = {};
    for (const raw of String(value || '').split(';')) {
        const equalAt = raw.indexOf('=');
        if (equalAt <= 0) continue;
        const name = raw.slice(0, equalAt).trim();
        const entry = raw.slice(equalAt + 1).trim();
        if (loginNames.includes(name) && entry.length <= 4096 && /^[\x21-\x7e]+$/.test(entry)) cookie[name] = entry;
    }
    return cookie;
}

function safeJSON(source) {
    return JSON.parse(source, (_key, value, information) =>
        typeof value === 'number' && !Number.isSafeInteger(value) && /^-?\d+$/.test(information?.source || '')
            ? information.source : value);
}

function dpapi(mode, bytes) {
    const action = mode === 'encrypt' ? 'Protect' : 'Unprotect';
    const script = '[void][Reflection.Assembly]::LoadWithPartialName("System.Security");' +
        '$b=[Convert]::FromBase64String([Console]::In.ReadToEnd());' +
        '[Console]::Write([Convert]::ToBase64String([Security.Cryptography.ProtectedData]::' + action +
        '($b,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)))';
    const powershell = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const result = spawnSync(powershell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
        { input: Buffer.from(bytes).toString('base64'), encoding: 'utf8', timeout: 12000, windowsHide: true });
    if (result.status !== 0 || !result.stdout?.trim()) throw Error('Windows DPAPI 无法访问当前用户的凭据存储');
    return Buffer.from(result.stdout.trim(), 'base64');
}

class Vault {
    constructor(directory) {
        this.path = join(directory, 'account.enc');
        this.keyPath = join(directory, 'account.key');
    }
    key() {
        if (!existsSync(this.keyPath)) writeFileSync(this.keyPath, randomBytes(32), { mode: 0o600, flag: 'wx' });
        return readFileSync(this.keyPath);
    }
    write(value) {
        const data = Buffer.from(JSON.stringify(value));
        let encoded;
        if (process.platform === 'win32') {
            try { encoded = Buffer.concat([Buffer.from('TBDP1'), dpapi('encrypt', data)]); }
            catch { /* use the per-user encrypted vault when DPAPI is unavailable */ }
        }
        if (!encoded) {
            const iv = randomBytes(12);
            const cipher = createCipheriv('aes-256-gcm', this.key(), iv);
            const ciphertext = Buffer.concat([cipher.update(data), cipher.final()]);
            encoded = Buffer.concat([Buffer.from('TBAE1'), iv, cipher.getAuthTag(), ciphertext]);
        }
        writeFileSync(this.path + '.tmp', encoded, { mode: 0o600 });
        renameSync(this.path + '.tmp', this.path);
    }
    read() {
        if (!existsSync(this.path)) return {};
        let bytes = readFileSync(this.path);
        const format = bytes.subarray(0, 5).toString();
        if (format === 'TBDP1') return JSON.parse(dpapi('decrypt', bytes.subarray(5)).toString());
        if (format === 'TBAE1') bytes = bytes.subarray(5);
        else if (process.platform === 'win32') return JSON.parse(dpapi('decrypt', bytes).toString());
        const cipher = createDecipheriv('aes-256-gcm', this.key(), bytes.subarray(0, 12));
        cipher.setAuthTag(bytes.subarray(12, 28));
        return JSON.parse(Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString());
    }
    clear() { rmSync(this.path, { force: true }); }
}

class Bilibili {
    constructor(directory) {
        this.vault = new Vault(directory);
        this.cookies = {};
        this.account = null;
        this.qrSessions = new Map();
        this.keys = null;
        this.anonymousId = '';
        this.authError = '';
        try { this.cookies = this.vault.read(); } catch (error) { this.authError = error.message; }
    }
    cookieHeader(cookies = this.cookies) {
        return Object.entries(cookies).map(([key, value]) => key + '=' + value).join('; ');
    }
    async raw(input, { cookies = this.cookies, signal, method = "GET", body } = {}) {
        const url = new URL(input);
        const response = await fetch(url, { redirect: 'error', method, ...(body === undefined ? {} : { body }), signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(8500)]) : AbortSignal.timeout(8500),
            headers: { 'User-Agent': USER_AGENT, Referer: url.hostname === 'api.live.bilibili.com' ? 'https://live.bilibili.com/' : 'https://www.bilibili.com/',
                Accept: 'application/json', ...(body === undefined ? {} : {'Content-Type':'application/json'}), ...(this.cookieHeader(cookies) ? { Cookie: this.cookieHeader(cookies) } : {}) } });
        if (!response.ok) throw Error('B 站接口 HTTP ' + response.status);
        return { response, json: safeJSON(await response.text()) };
    }
    async data(url, options) {
        const { json } = await this.raw(url, options);
        if (json.code !== 0) throw Error('B 站接口 ' + json.code + ' · ' + String(json.message || json.msg || '').slice(0, 120));
        return json.data;
    }
    async initialize() {
        if (!this.cookies.SESSDATA || this.account) return;
        if(this.initializing) return this.initializing;
        const cookies=this.cookies;
        this.initializing=(async()=>{
            try {const account=await this.validate(cookies);if(this.cookies===cookies){this.account=account;this.authError='';}}
            catch(error){if(this.cookies===cookies)this.authError=error.message;}
            finally{this.initializing=null;}
        })();
        return this.initializing;
    }
    async validate(cookies) {
        if (!cookies.SESSDATA) throw Error('Cookie 缺少 SESSDATA');
        const data = await this.data(NAV, { cookies });
        if (!data?.isLogin || !data.mid) throw Error('B 站登录已失效');
        this.cacheWbi(data.wbi_img);
        return { uid: String(data.mid), name: data.uname, face: data.face };
    }
    status() { return { account: this.account, authError: this.authError, saved: Boolean(this.cookies.SESSDATA) }; }
    async saveCookies(cookies) {
        const account = await this.validate(cookies);
        const buvid = await this.buvid(cookies).catch(() => '');
        if (buvid && !cookies.buvid3) cookies.buvid3 = buvid;
        this.vault.write(cookies);
        this.cookies = cookies;
        this.account = account;
        this.authError = '';
        return this.status();
    }
    async fromCookie(value) { return this.saveCookies(parseCookies(value)); }
    logout() {
        this.vault.clear();
        this.cookies = {};
        this.account = null;
        this.qrSessions.clear();
        this.authError = '';
        return this.status();
    }
    async qr() {
        for (const [id, row] of this.qrSessions) if (row.until < Date.now()) this.qrSessions.delete(id);
        if (this.qrSessions.size >= 8) throw Error('已有多个二维码，请等待过期');
        const data = await this.data(PASS + '/generate', { cookies: {} });
        if (!data?.qrcode_key || !/^https:\/\/[^/]*\.bilibili\.com\//.test(data.url || '')) throw Error('二维码接口返回异常');
        const id = randomUUID();
        const until = Date.now() + 180000;
        this.qrSessions.set(id, { key: data.qrcode_key, until });
        return { id, until, image: await QRCode.toDataURL(data.url, { margin: 2, width: 240 }) };
    }
    async poll(id) {
        const entry = this.qrSessions.get(id);
        if (!entry || entry.until < Date.now()) return { state: 'expired' };
        const { json, response } = await this.raw(query(PASS + '/poll', { qrcode_key: entry.key }), { cookies: {} });
        if (json.code !== 0) throw Error('二维码状态查询失败');
        const data = json.data;
        if (data.code === 86038) return { state: 'expired' };
        if (data.code === 86090) return { state: 'scanned' };
        if (data.code !== 0) return { state: 'waiting' };
        const cookies = parseCookies(response.headers.getSetCookie().map(value => value.split(';')[0]).join('; '));
        if (data.url) {
            const url = new URL(data.url);
            if (url.protocol === 'https:' && /(?:^|\.)bilibili\.com$/.test(url.hostname)) {
                for (const key of loginNames) if (!cookies[key] && url.searchParams.has(key)) {
                    const value = url.searchParams.get(key);
                    if (/^[\x21-\x3a\x3c-\x7e]+$/.test(value)) cookies[key] = value;
                }
            }
        }
        const status = await this.saveCookies(cookies);
        this.qrSessions.delete(id);
        return { state: 'logged-in', ...status };
    }
    cacheWbi(links) {
        const keyFrom = link => String(link || '').split('/').at(-1).split('.')[0];
        const img = keyFrom(links?.img_url), sub = keyFrom(links?.sub_url);
        if (img.length === 32 && sub.length === 32) this.keys = { img, sub, at: Date.now() };
    }
    async wbi() {
        if (this.keys && Date.now() - this.keys.at < 3600000) return this.keys;
        const { json } = await this.raw(NAV);
        this.cacheWbi(json.data?.wbi_img);
        if (!this.keys) throw Error('无法获取 B 站 WBI 签名密钥');
        return this.keys;
    }
    async buvid(cookies = this.cookies) {
        if (cookies.buvid3) return cookies.buvid3;
        if (this.anonymousId) return this.anonymousId;
        const data = await this.data(WEB + '/x/frontend/finger/spi', { cookies: {} });
        this.anonymousId = /^[a-z0-9-]+$/i.test(data?.b_3 || '') ? data.b_3 : '';
        return this.anonymousId;
    }
    async room(entered, signal) {
        if (!roomId(entered)) throw Error('请输入有效的数字房间号');
        const start = await this.data(query(LIVE + '/room/v1/Room/room_init', { id: entered }), { signal });
        const room = roomId(start?.room_id);
        if (!room) throw Error('B 站未返回有效房间');
        const info = await this.data(query(LIVE + '/xlive/web-room/v1/index/getInfoByRoom', { room_id: room }), { signal }).catch(error => {
            if (signal?.aborted) throw error;
            return null;
        });
        const status = Number(start.live_status);
        const liveTime = Number(start.live_time);
        const startedAt = liveTime >= 1e12 ? liveTime : liveTime * 1000;
        if (![0, 1, 2].includes(status) || (status === 1 && !(startedAt > 0))) throw Error('B 站房间状态暂不可确认');
        const rawCover = String(info?.room_info?.user_cover || info?.room_info?.cover || info?.anchor_info?.base_info?.face || '').trim().replace(/^http:\/\//i, 'https://');
        const cover = /^https:\/\/[^/]*(?:^|\.)(?:hdslb\.com|biliimg\.com|bilibili\.com)\//i.test(rawCover) ? rawCover : '';
        return { room, entered: String(entered), uid: String(start.uid || ''),
            title: String(info?.room_info?.title || ''), anchorName: String(info?.anchor_info?.base_info?.uname || ''),
            cover, live: status === 1, startedAt: status === 1 ? startedAt : 0 };
    }
    async statusesByUids(uids, signal) {
        const ids=[...new Set(uids.map(String).filter(id=>roomId(id)&&Number.isSafeInteger(Number(id))))];
        const result=Object.create(null);
        for(let i=0;i<ids.length;i+=50){
            signal?.throwIfAborted();
            const chunk=ids.slice(i,i+50);
            const data=await this.data(LIVE+'/room/v1/Room/get_status_info_by_uids',{
                cookies:{},signal,method:'POST',body:JSON.stringify({uids:chunk.map(Number)})
            });
            if(!data||typeof data!=='object'||Array.isArray(data))throw Error('B 站批量房间状态响应无效');
            for(const uid of chunk){
                const entry=data[uid], room=roomId(entry?.room_id), status=Number(entry?.live_status);
                if(!entry||!room||!['0','1','2'].includes(String(entry.live_status))||![0,1,2].includes(status)||entry.uid!=null&&String(entry.uid)!==uid)continue;
                const raw=Number(entry.live_time);
                const startedAt=status===1&&Number.isFinite(raw)&&raw>0?millis(Math.round(raw>=1e12?raw:raw*1000)):0;
                const rawCover = String(entry.cover_from_user || entry.cover || entry.face || '').trim().replace(/^http:\/\//i, 'https://');
                const cover = /^https:\/\/[^/]*(?:^|\.)(?:hdslb\.com|biliimg\.com|bilibili\.com)\//i.test(rawCover) ? rawCover : '';
                result[uid]={uid,room,shortId:roomId(entry.short_id),liveStatus:status,live:status===1,startedAt,
                    anchorName:String(entry.uname||''),title:String(entry.title||''),cover};
            }
        }
        return result;
    }
    async danmu(room, signal) {
        const [keys, buvid] = await Promise.all([this.wbi(), this.buvid()]);
        const cookies = { ...this.cookies, ...(buvid ? { buvid3: buvid } : {}) };
        const signed = signWbi({ id: room, type: 0, web_location: 444.8 }, keys);
        const data = await this.data(LIVE + '/xlive/web-room/v1/index/getDanmuInfo?' + signed, { cookies, signal });
        const nodes = (data.host_list || []).filter(node => /(?:^|\.)(?:bilibili\.com|bilivideo\.com)$/.test(node.host || '')
            && [443, 2245, 2243].includes(Number(node.wss_port)));
        if (!data.token || !nodes.length) throw Error('B 站未返回可用的弹幕节点');
        return { token: data.token, nodes, uid: Number(this.account?.uid || this.cookies.DedeUserID) || 0, buvid, cookie: this.cookieHeader(cookies) };
    }
    async gifts(room, signal) {
        const base = LIVE + '/xlive/web-room/v1/giftPanel/';
        const requests = ['giftConfig', 'roomGiftList'].map(path =>
            this.data(query(base + path, { platform: 'pc', room_id: room }), { signal }));
        return (await Promise.allSettled(requests)).filter(result => result.status === 'fulfilled').map(result => result.value);
    }
    async roomByUid(uid) {
        const data = await this.data(query(LIVE + '/room/v2/Room/room_id_by_uid', { uid }));
        return roomId(data?.room_id);
    }
    async anchor(uid) {
        const [room, master] = await Promise.all([
            this.roomByUid(uid).catch(() => ''),
            this.data(query(LIVE + '/live_user/v1/Master/info', { uid })).catch(() => null)
        ]);
        // A valid UID can have no live room; retain the identity and nickname independently.
        const meta = room ? await this.room(room).catch(() => null) : null;
        return { ...meta, room: meta?.room || room, uid: String(uid),
            anchorName: meta?.anchorName || master?.info?.uname || '' };
    }
    async guardInfo(uid, room) {
        if (!this.cookies.SESSDATA) return { privilegeType: 0, medalLevel: 0 };
        uid=String(uid);
        if(room===undefined)room=await this.roomByUid(uid).catch(()=>'');
        const number=(...values)=>values.map(Number).find(n=>Number.isFinite(n)&&n>0)||0;
        let roomGuard=null;
        if(room){
            const info=await this.data(query(LIVE+'/xlive/web-room/v1/index/getInfoByUser',{room_id:room})).catch(()=>null);
            if(info){
                const worn=info.medal?.curr_weared;
                const validWorn=worn&&typeof worn==='object'&&(!worn.target_id||String(worn.target_id)===uid)?worn:null;
                const medal=info.fans_medal||info.fansMedal||info.info?.fans_medal||{};
                const validMedal=!medal.target_id||String(medal.target_id)===uid?medal:{};
                const privilegeType=number(info.privilegeType,info.info?.guard_level,info.guard_level,validMedal.guard_level,validWorn?.guard_level);
                const medalLevel=number(validMedal.level,validMedal.medal_level,validWorn?.level,validWorn?.medal_level,info.info?.medal_level);
                if(info.privilegeType!=null||info.info?.guard_level!=null||info.guard_level!=null||info.fans_medal||info.fansMedal||info.medal)roomGuard={privilegeType,medalLevel};
                if(privilegeType&&medalLevel)return roomGuard;
            }
        }
        // MedalWall describes the viewer's own medals, not the anchor's wall.
        const viewer=String(this.account?.uid||this.cookies.DedeUserID||'');
        const wall=await this.data(query(LIVE+'/xlive/web-ucenter/user/MedalWall',{target_id:viewer,type:0})).catch(()=>null);
        if(!wall)return roomGuard;
        const item=(wall.list||wall.medal_list||[]).map(entry=>entry?.medal_info||entry).find(entry=>String(entry?.target_id)===uid);
        if(!item)return roomGuard||{privilegeType:0,medalLevel:0};
        return {privilegeType:number(roomGuard?.privilegeType,item.guard_level),medalLevel:number(roomGuard?.medalLevel,item.level,item.medal_level)};
    }
    async emotes({ room, uid }) {
        const meta=room?await this.room(room):roomId(uid)?await this.anchor(uid).catch(()=>null):null;
        uid = meta?.uid || uid;
        if (!roomId(uid)) throw Error('请输入房间号或主播 UID');
        const tasks = {
            粉丝团: this.data(query(WEB + '/x/emote/live/user/list', { business: 'reply', up_mid: uid, build: 6501000, mobi_app: 'android' })),
            充电: this.data(query(WEB + '/x/upowerv2/gw/rights/guide', { up_mid: uid, csrf: this.cookies.bili_jct || '' }))
        };
        if (meta?.room) tasks.直播间 = this.data(query(LIVE + '/xlive/web-ucenter/v2/emoticon/GetEmoticons', { platform: 'pc', room_id: meta.room }));
        const entries = Object.entries(tasks);
        const [settled, guard] = await Promise.all([
            Promise.allSettled(entries.map(([, task]) => task)), this.guardInfo(uid, meta?.room || '')
        ]);
        const groups = [];
        const errors = [];
        for (let i = 0; i < entries.length; i++) {
            const [label] = entries[i];
            const result = settled[i];
            if (result.status === 'rejected') errors.push({ label, message: result.reason.message });
            else groups.push(...emoteGroups(label, result.value, guard));
        }
        return { uid, room: meta?.room, anchorName:meta?.anchorName||'', groups, errors };
    }
}

function emoteGroups(label, payload, guard = null) {
    if (label === '充电' && Array.isArray(payload?.rights)) {
        const rights = payload.rights.flatMap(item => item.right_list || []);
        const medals = rights.filter(item => item.right_type === 'medal');
        const locked = medals.length ? !medals.some(item => item.locked === false || item.locked === 0) : null;
        const items = rights.filter(item => item.right_type === 'emote').flatMap(item => item.list || [])
            .filter(item => typeof item.icon === 'string')
            .map(item => ({ name:cleanName(item.name), rawName:item.name,id:item.emoticon_unique||item.id||'',image:item.icon,locked }));
        return items.length ? [{ label, name: '充电表情', items }] : [];
    }
    const out = [];
    function visit(value, name, lock, depth) {
        if (!value || depth > 8) return;
        if (Array.isArray(value)) {
            const items = value.flatMap(row => {
                if (Array.isArray(row?.emoticons) || Array.isArray(row?.emote) || Array.isArray(row?.right_list)) return [];
                const image = row?.url || row?.gif_url || row?.emoji_url || row?.webp_url || row?.image || row?.icon;
                if (typeof image !== 'string') return [];
                const title = row.meta?.alias || row.text || row.emoji || row.emoticon_name || row.emoji_name || row.name || row.emoticon_unique || '';
                let itemLock = row.locked ?? (row.perm == null ? lock : Number(row.perm) === 0);
                if (row.flags?.unlocked === true) itemLock = false;
                else if (label === '粉丝团' && guard) {
                    const identity = Number(row.live?.identity ?? 4), level = Number(row.live?.level_limit ?? 0);
                    const matched = (guard.privilegeType >= 1 && guard.privilegeType <= identity || identity >= 4 && guard.medalLevel > 0)
                        && guard.medalLevel >= level;
                    itemLock = !matched;
                }
                return [{ name:cleanName(title),rawName:row.text||row.emoji||row.emoticon_unique||title,id:row.emoticon_unique||row.emoji_id||row.id||'', image, locked:itemLock }];
            });
            if (items.length) out.push({ label, name: name || label, items: items.slice(0, 400) });
            else for (const row of value) visit(row, name, lock, depth + 1);
            return;
        }
        if (typeof value !== 'object') return;
        const groupName = value.pkg_name || value.package_name || value.panel_desc || value.name || name;
        const locked = value.locked ?? (typeof value.flags?.unlocked === 'boolean' ? !value.flags.unlocked : lock);
        for (const next of Object.values(value)) if (typeof next === 'object') visit(next, groupName, locked, depth + 1);
    }
    visit(payload, label, null, 0);
    return out;
}

module.exports = { Bilibili, Vault, USER_AGENT, safeJSON, signWbi, parseCookies, emoteGroups };
