'use strict';

const http = require('node:http');
const { once } = require('node:events');
const { existsSync, mkdirSync, readFileSync, writeFileSync, createReadStream, createWriteStream, lstatSync, renameSync, rmSync, statSync } = require('node:fs');
const { homedir, networkInterfaces } = require('node:os');
const { join, dirname } = require('node:path');
const { randomBytes, randomUUID, timingSafeEqual } = require('node:crypto');
const { isSea, getAsset } = require('node:sea');
const { spawn } = require('node:child_process');
const { WebSocketServer, WebSocket } = require('ws');
const { maintenance, workerMain } = require('./archive-jobs.cjs');
const { Archive, roomId, millis } = require('./db.cjs');
const { createExportManager, createSplashManager } = require('./export-prefs.cjs');
const { createNotificationManager, createDesktopPrefsManager, consumePendingFocus, checkLatestRelease } = require('./notifications.cjs');

const SE = require('./scene-evidence.cjs');
const { Bilibili } = require('./bilibili.cjs');
const { RoomManager } = require('./collector.cjs');
const {Autostart}=require('./autostart.cjs');
const { Queries } = require('./query.cjs');
const { version: VERSION } = require('../package.json');
const USERSCRIPT_RELEASE_URL = 'https://github.com/Madeline931/BilibiliLiveToolbox/releases/latest/download/bilibili-live-toolbox.user.js';

function resolveServerCommit() {
    if (typeof BLT_GIT_COMMIT !== 'undefined' && BLT_GIT_COMMIT) return String(BLT_GIT_COMMIT).slice(0, 16);
    if (process.env.TOOLBOX_GIT_COMMIT) return String(process.env.TOOLBOX_GIT_COMMIT).trim().slice(0, 16);
    try {
        const gitDir = join(__dirname, '..', '.git');
        const head = readFileSync(join(gitDir, 'HEAD'), 'utf8').trim();
        if (head.startsWith('ref:')) {
            const refPath = join(gitDir, head.slice(4).trim());
            if (existsSync(refPath)) return readFileSync(refPath, 'utf8').trim().slice(0, 7);
        } else if (/^[a-f0-9]{7,40}$/i.test(head)) {
            return head.slice(0, 7);
        }
    } catch {}
    return 'dev';
}
const SERVER_COMMIT = resolveServerCommit();
const BUILD_TIME = typeof BLT_BUILD_TIME !== 'undefined' && BLT_BUILD_TIME ? String(BLT_BUILD_TIME) : '';

function readBundledUserscript() {
    if (isSea()) {
        try { return getAsset('bilibili-live-toolbox.user.js', 'utf8'); } catch {}
    }
    const candidates = [
        process.env.TOOLBOX_APP_EXE ? join(dirname(process.env.TOOLBOX_APP_EXE), 'bilibili-live-toolbox.user.js') : '',
        join(dirname(process.execPath), 'bilibili-live-toolbox.user.js'),
        join(__dirname, '..', 'bilibili-live-toolbox.user.js')
    ].filter(Boolean);
    for (const file of candidates) {
        try {
            if (existsSync(file) && lstatSync(file).isFile()) return readFileSync(file, 'utf8');
        } catch {}
    }
    return '';
}

const assets = Object.freeze({
    '/': ['index.html', 'text/html; charset=utf-8'],
    '/app.mjs': ['app.mjs', 'application/javascript; charset=utf-8'],
    '/export.mjs':['export.mjs','application/javascript; charset=utf-8'],
    '/words.mjs': ['words.mjs', 'application/javascript; charset=utf-8'],
    '/style.css': ['style.css', 'text/css; charset=utf-8'],
    '/original-tiers.css': ['original-tiers.css', 'text/css; charset=utf-8'],
    '/hud.html': ['hud.html', 'text/html; charset=utf-8'],
    '/hud.mjs': ['hud.mjs', 'application/javascript; charset=utf-8'],
    '/hud.css': ['hud.css', 'text/css; charset=utf-8']
});
const isLoopback = ip => ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
const externalOrigin = origin => /^https:\/\/(?:www|live|space|t)\.bilibili\.com$/.test(origin) || /^chrome-extension:\/\/[a-p]{32}$/.test(origin);
const contentPolicy = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: https://hdslb.com https://*.hdslb.com https://*.biliimg.com https://*.bilibili.com; connect-src 'self' ws:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";
const errorOf = (message, status = 400) => Object.assign(Error(message), { status });

function reply(response, value, status = 200) {
    response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
    response.end(JSON.stringify(value));
}

async function body(request) {
    const limit = 4 * 1024 * 1024;
    if (!/^application\/json(?:;|$)/i.test(request.headers['content-type'] || '')) throw errorOf('请求需要 JSON', 415);
    if (Number(request.headers['content-length']) > limit) throw errorOf('单批请求过大', 413);
    const pieces = [];
    let size = 0;
    for await (const chunk of request) {
        size += chunk.length;
        if (size > limit) throw errorOf('单批请求过大', 413);
        pieces.push(chunk);
    }
    let result;
    try { result = JSON.parse(Buffer.concat(pieces).toString()); } catch { throw errorOf('JSON 格式无效'); }
    if (!result || Array.isArray(result) || typeof result !== 'object') throw errorOf('请求需要 JSON 对象');
    return result;
}

function createApp(options = {}) {
    const dataDir = options.directory || join(process.env.LOCALAPPDATA || homedir(), 'BilibiliLiveToolbox');
    mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    const tokenPath = join(dataDir, 'sync-token');
    if (!existsSync(tokenPath)) {
        try { writeFileSync(tokenPath, randomBytes(32).toString('hex'), { mode: 0o600, flag: 'wx' }); }
        catch (error) { if (error.code !== 'EEXIST') throw error; }
    }
    const token = readFileSync(tokenPath, 'utf8').trim();
    if (!/^[a-f0-9]{64}$/.test(token)) throw Error('本地配对密钥文件格式错误');
    const store=require('./storage.cjs').storage(dataDir,{allowSwitch:options.allowSwitch});
    const dbDir=store.activate(options.onStorage);
    const filename=join(dbDir,'archive.sqlite');
    const archive=new Archive(filename);
    const reader=require('./reader.cjs').reader(archive,filename);
    const jobs = maintenance(dbDir);
    const schedule=setInterval(()=>store.tick(jobs),60000);
    schedule.unref();store.tick(jobs);
    const bilibili = options.bilibili || new Bilibili(dataDir);
    const queries = new Queries(archive);
    const websocket = new WebSocketServer({ noServer: true, maxPayload: 1024, perMessageDeflate: false });
    const tickets = new Map();
    const deletionPreviews = new Map();
    let lan = archive.one("SELECT value FROM metadata WHERE key='lan'")?.value === '1';
    let lanServer = null;
    let lanSockets = new Set();
    let port;
    let stopped = false;
    const revision = archive.change;
    const bootRevision = randomBytes(12).toString('hex');
    let lastSync = 0;
    const SCRIPT_TTL_MS = 120000;
    const scriptInstances = new Map();
    const cleanMeta = (v, max = 64) => String(v ?? '').replace(/[\r\n\0]/g, '').trim().slice(0, max);
    const pruneScriptInstances = (now = Date.now()) => {
        for (const [k, v] of scriptInstances) {
            if (now - v.lastSeen > SCRIPT_TTL_MS) scriptInstances.delete(k);
        }
    };
    const recordScriptInstance = (req, queryOrBody = {}, fallbackClient = '') => {
        const now = Date.now();
        pruneScriptInstances(now);
        const h = req?.headers || {};
        const q = queryOrBody instanceof URLSearchParams
            ? key => queryOrBody.get(key)
            : key => queryOrBody?.[key];
        const clientId = cleanMeta(h['x-toolbox-client-id'] || q('clientId') || fallbackClient || 'legacy', 80);
        const instanceId = cleanMeta(h['x-toolbox-instance-id'] || q('instanceId') || 'legacy', 80);
        const rawRoom = cleanMeta(h['x-toolbox-room-id'] || q('roomId') || '', 24);
        const roomIdVal = roomId(rawRoom) ? archive.canonical(roomId(rawRoom)) : '';
        const scriptVersion = cleanMeta(h['x-toolbox-script-version'] || q('scriptVersion') || '', 32);
        const scriptBuild = cleanMeta(h['x-toolbox-script-build'] || q('scriptBuild') || '', 32);
        const protoRaw = Number(q('protocolVersion'));
        const protocolVersion = Number.isInteger(protoRaw) && protoRaw > 0 ? protoRaw : (scriptVersion ? SE.PROTOCOL_VERSION : 1);
        const key = clientId + ':' + instanceId;
        const prev = scriptInstances.get(key);
        let syncSummary = prev?.syncSummary || null;
        if (queryOrBody && typeof queryOrBody === 'object' && !(queryOrBody instanceof URLSearchParams) && queryOrBody.syncSummary && typeof queryOrBody.syncSummary === 'object') {
            const s = queryOrBody.syncSummary;
            syncSummary = {
                pending: Math.max(0, Number(s.pending) || 0),
                rejected: Math.max(0, Number(s.rejected) || 0),
                quarantinedDeletions: Math.max(0, Number(s.quarantinedDeletions) || 0),
                recoveryPending: Math.max(0, Number(s.recoveryPending) || 0),
                lastError: cleanMeta(s.lastError || '', 160),
                updatedAt: now
            };
        } else if (h['x-toolbox-sync-summary']) {
            try {
                const s = JSON.parse(decodeURIComponent(String(h['x-toolbox-sync-summary'])));
                if (s && typeof s === 'object') {
                    syncSummary = {
                        pending: Math.max(0, Number(s.pending) || 0),
                        rejected: Math.max(0, Number(s.rejected) || 0),
                        quarantinedDeletions: Math.max(0, Number(s.quarantinedDeletions) || 0),
                        recoveryPending: Math.max(0, Number(s.recoveryPending) || 0),
                        lastError: cleanMeta(s.lastError || '', 160),
                        updatedAt: now
                    };
                }
            } catch {}
        } else if (queryOrBody instanceof URLSearchParams && (q('syncRejected') != null || q('syncQuarantined') != null || q('syncPending') != null)) {
            syncSummary = {
                pending: Math.max(0, Number(q('syncPending')) || 0),
                rejected: Math.max(0, Number(q('syncRejected')) || 0),
                quarantinedDeletions: Math.max(0, Number(q('syncQuarantined')) || 0),
                recoveryPending: Math.max(0, Number(q('syncRecovery')) || 0),
                lastError: cleanMeta(q('syncLastError') || '', 160),
                updatedAt: now
            };
        }
        if (scriptInstances.size >= 64 && !scriptInstances.has(key)) {
            const oldestKey = [...scriptInstances.entries()].sort((a, b) => a[1].lastSeen - b[1].lastSeen)[0]?.[0];
            if (oldestKey) scriptInstances.delete(oldestKey);
        }
        scriptInstances.set(key, {
            clientId,
            instanceId,
            roomId: roomIdVal || prev?.roomId || '',
            scriptVersion: scriptVersion || prev?.scriptVersion || '',
            scriptBuild: scriptBuild || prev?.scriptBuild || '',
            protocolVersion,
            lastSeen: now,
            syncSummary
        });
    };
    const listScriptInstances = (now = Date.now()) => {
        pruneScriptInstances(now);
        return [...scriptInstances.values()].sort((a, b) => b.lastSeen - a.lastSeen);
    };
    const buildInfo = () => ({
        version: VERSION,
        serverCommit: SERVER_COMMIT,
        desktopCommit: cleanMeta(process.env.TOOLBOX_DESKTOP_COMMIT || '', 16) || SERVER_COMMIT,
        buildTime: BUILD_TIME,
        protocolVersion: SE.PROTOCOL_VERSION,
        userscriptUpdateUrl: USERSCRIPT_RELEASE_URL
    });
    const dirty = new Map();
    const change = (type, room = '', scenes = []) => {
        if (!dirty.has(type)) dirty.set(type, { rooms: new Set(), scenes: new Set() });
        const entry = dirty.get(type);
        if (room) entry.rooms.add(room);
        for (const sid of (Array.isArray(scenes) ? scenes : (scenes ? [scenes] : []))) {
            if (sid) entry.scenes.add(sid);
        }
    };
    const notifications = createNotificationManager(dataDir, {
        preview: !!options.preview,
        disableOs: options.disableNotifications,
        forceOs: options.forceOsNotifications,
        sender: options.notifySender,
        now: options.now,
        getPort: () => port || 18765
    });
    const desktopPrefs = createDesktopPrefsManager(dataDir);
    const rooms = new RoomManager(archive, bilibili, change, {
        spillDir: join(dataDir, 'spill'),
        onLiveTransition(ev) {
            if (!ev) return;
            if (ev.kind === 'liveStart') void notifications.notifyLiveStart(ev);
            else if (ev.kind === 'liveEnd') void notifications.notifyLiveEnd(ev);
        }
    });
    const exporter = createExportManager(dataDir, { dialogs: options.dialogs });
    const splasher = createSplashManager(dataDir, { dialogs: options.dialogs });
    const autostart=options.autostart||new Autostart();
    const autostartStatus=async()=>{
        try{return await autostart.status();}
        catch(error){return {supported:false,enabled:false,path:'',message:String(error.message||error)};}
    };
    let authRetry,lastAccount=null;
    async function refreshAccount() {
        const before=bilibili.status().account?.uid;
        await bilibili.initialize();
        const after=bilibili.status().account?.uid;
        if(!stopped && after && after!==before && after!==lastAccount){lastAccount=after;rooms.restart();change('rooms');change('account');}
        return bilibili.status();
    }
    const broadcasts = setInterval(() => {
        for (const [type, affected] of dirty) {
            const payload = JSON.stringify({
                type,
                rooms: [...affected.rooms],
                scenes: [...affected.scenes],
                revision: archive.change
            });
            for (const client of websocket.clients) {
                if (client.readyState === WebSocket.OPEN && client.bufferedAmount < 65536) client.send(payload);
            }
        }
        dirty.clear();
    }, 600);
    broadcasts.unref();
    const ping = setInterval(() => {
        for (const client of websocket.clients) {
            if (client.alive === false) client.terminate();
            else { client.alive = false; client.ping(); }
        }
    }, 30000);
    ping.unref();
    websocket.on('connection', ws => {
        ws.alive = true;
        ws.on('pong', () => { ws.alive = true; });
        ws.on('error', () => {});
        ws.send(JSON.stringify({ type: 'ready', revision: archive.change }));
    });

    const matchToken = input => typeof input === 'string' && /^[a-f0-9]{64}$/.test(input)
        && timingSafeEqual(Buffer.from(input), Buffer.from(token));
    const lanHosts = () => {
        try {
            const list=(options.networkInterfaces || networkInterfaces)();
            return Object.values(list).flat().filter(item => item && item.family === 'IPv4' && !item.internal).map(item => item.address);
        } catch {return [];}
    };
    function allowedHost(request, localListener) {
        if (localListener) return ['127.0.0.1:' + port, 'localhost:' + port].includes(request.headers.host);
        return lan && lanHosts().some(host => host + ':' + (port + 1) === request.headers.host);
    }
    function createServer(localListener) {
        const server = http.createServer((request, response) => {
            response.setHeader('Cache-Control', 'no-store');
            response.setHeader('Content-Security-Policy', contentPolicy);
            response.setHeader('Referrer-Policy', 'no-referrer');
            response.setHeader('X-Content-Type-Options', 'nosniff');
            Promise.resolve(handle(request, response, localListener)).catch(error => {
                if (response.destroyed || error?.code === 'ABORT_ERR' || error?.status === 499) return;
                if (response.headersSent) { response.destroy(); return; }
                if (!error.status && (error.code?.startsWith('SQLITE') || error instanceof TypeError)) {
                    console.error('Local request failed:', error.message);
                    reply(response, { error: '本地请求处理失败' }, 500);
                } else reply(response, { error: error.message || '请求失败' }, error.status || 502);
            });
        });
        server.requestTimeout = 20000;
        server.headersTimeout = 8000;
        server.on('upgrade', (req, socket, head) => {
            let url;
            if (!allowedHost(req, localListener) || req.headers.origin !== 'http://' + req.headers.host) {
                socket.destroy();
                return;
            }
            try { url = new URL(req.url, 'http://' + req.headers.host); }
            catch { socket.destroy(); return; }
            const pass = url.searchParams.get('ticket');
            const ticket = tickets.get(pass);
            if (url.pathname !== '/api/ws' || !ticket || ticket.expiry < Date.now() || ticket.origin !== req.headers.origin) {
                socket.destroy();
                return;
            }
            tickets.delete(pass);
            websocket.handleUpgrade(req, socket, head, ws => websocket.emit('connection', ws, req));
        });
        return server;
    }
    const server = createServer(true);
    async function setLan(enabled) {
        if (enabled && !lanServer) {
            if (!lanHosts().length) throw errorOf('无法读取可用局域网地址，已保留本机访问模式',503);
            const peer = createServer(false);
            const sockets = new Set();
            peer.on('connection', socket => {
                sockets.add(socket);
                socket.on('close', () => sockets.delete(socket));
            });
            await listen(peer, port + 1, '0.0.0.0').catch(() => { throw errorOf('无法开放局域网端口 ' + (port + 1), 409); });
            lanServer = peer;
            lanSockets = sockets;
        } else if (!enabled && lanServer) {
            lanServer.close();
            for (const socket of lanSockets) socket.destroy();
            lanSockets.clear();
            lanServer = null;
        }
        lan = enabled;
        archive.run("INSERT INTO metadata(key,value) VALUES ('lan',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", enabled ? '1' : '0');
        return network();
    }
    const network = () => ({ lan, port, addresses: lan ? lanHosts().map(host => 'http://' + host + ':' + (port + 1)) : [] });

    async function handle(req, res, localListener) {
        if (!allowedHost(req, localListener)) throw errorOf('请求地址无效', 403);
        const url = new URL(req.url, 'http://' + req.headers.host);
        const path = url.pathname;
        const method = req.method;
        const origin = req.headers.origin;
        const self = 'http://' + req.headers.host;
        const sync = path.startsWith('/api/sync/');
        const local = localListener && isLoopback(req.socket.remoteAddress);
        if (origin && origin !== self) {
            const allowNull = origin === 'null' && local && sync && (method === 'OPTIONS' || matchToken(req.headers['x-toolbox-token']));
            if (!allowNull && (!local || !sync || !externalOrigin(origin))) throw errorOf('来源未获授权', 403);
            res.setHeader('Access-Control-Allow-Origin', allowNull ? 'null' : origin);
            res.setHeader('Vary', 'Origin');
            res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Toolbox-Token, X-Toolbox-Client-Id, X-Toolbox-Instance-Id, X-Toolbox-Script-Version, X-Toolbox-Script-Build, X-Toolbox-Room-Id, X-Toolbox-Sync-Summary');
            res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
            if (method === 'OPTIONS') { res.writeHead(204).end(); return; }
        }
        if (method === 'GET' && path === '/api/health') return reply(res, { ready: true, app: 'bilibili-live-toolbox', version: VERSION, commit: SERVER_COMMIT });
        if (method === 'GET' && path === '/local/bilibili-live-toolbox.user.js') {
            if (!local) throw errorOf('仅限本机访问', 403);
            if (!matchToken(req.headers['x-toolbox-token']) && !matchToken(url.searchParams.get('token'))) throw errorOf('请输入有效的本地配对 Token', 401);
            const js = readBundledUserscript();
            if (!js) throw errorOf('未找到本地配套脚本文件', 404);
            const headers = { 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'no-store' };
            if (url.searchParams.get('download') === '1') headers['Content-Disposition'] = 'attachment; filename="bilibili-live-toolbox.user.js"';
            res.writeHead(200, headers);
            res.end(js);
            return;
        }
        if (method === 'GET' && Object.hasOwn(assets, path)) {
            const [file, type] = assets[path];
            let contents = isSea() ? getAsset(file, 'utf8') : readFileSync(join(__dirname, '..', 'web', file), 'utf8');
            if (path === '/' || path === '/hud.html') contents = contents.replace('%%LOCAL_TOKEN%%', local ? token : '');
            res.writeHead(200, { 'Content-Type': type });
            res.end(contents);
            return;
        }
        if (!local && path==='/api/autostart')throw errorOf('开机自启仅限本机',403);
        if (!local && (path.startsWith('/api/history/delete') || path.startsWith('/api/history/backup') || path === '/api/export-prefs' || path.startsWith('/api/export/') || path === '/api/ui-theme' || path === '/api/splash' || path.startsWith('/api/splash/') || path === '/api/notifications' || path.startsWith('/api/notifications/') || path === '/api/desktop-prefs' || path === '/api/ui-focus' || path === '/api/hud-state' || path === '/api/check-update' || path === '/api/tray-summary' || path === '/api/userscript' || path === '/api/version-status' || (method==='DELETE'&&path==='/api/anchor-history'))) throw errorOf('仅限本机访问',403);
        if (!matchToken(req.headers['x-toolbox-token'])) throw errorOf('请输入有效的本地配对 Token', 401);
        if (!local && (path.startsWith('/api/account') || path === '/api/network' && method !== 'GET')) {
            throw errorOf('请在这台电脑的本地窗口管理账号或网络设置', 403);
        }

        if(!local&&method!=='GET'&&path!=='/api/ws-ticket')throw errorOf('局域网仅支持查看和分析',403);
        if(options.preview&&((method!=='GET'&&path!=='/api/ws-ticket')||path.startsWith('/api/account')))throw errorOf('模拟预览仅支持查看和分析',403);
        if(path==='/api/search-index'){
 if(!local)throw errorOf('仅限本机',403);
 const search=require('./search.cjs');
 if(method==='POST'){
   if(!search.supported)throw errorOf('当前环境不支持 FTS5 trigram');
   return reply(res,jobs.start('index',false),202);
 }
 const s=search.status(archive.db),task=jobs.current();
 return reply(res,{...s,running:task.action==='index'&&task.state==='running',error:task.action==='index'?task.error:null});
}
if(path==='/api/storage'){
            if(!local)throw errorOf('仅限本机',403);
            if(method==='POST'){
                try { store.plan(await body(req)) } catch(e){throw errorOf(e.message,400)}
            }
            return reply(res,store.status());
        }
        const reqAbort = new AbortController();
        res.once('close', () => { if (!res.writableEnded) reqAbort.abort(); });
        const runRead = (kind, q) => reader.run(kind, q, reqAbort.signal);
        if(path==='/api/audit'&&method==='GET'){
            if(!local)throw errorOf('仅限本机',403);
            return reply(res,await runRead('audit',url.searchParams));
        }
        if (path === '/api/archive-maintenance') {
            if (!local) throw errorOf('归档维护仅限本机',403);
            if (method === 'GET') return reply(res,jobs.status());
            if (method === 'POST') {
                const item = await body(req);
                if(item.action==='index')throw errorOf('请使用全文索引接口');
            return reply(res,jobs.start(item.action,item.file),202);
            }
        }
        if (method === 'POST' && path === '/api/ws-ticket') {
            for (const [key, value] of tickets) if (value.expiry < Date.now()) tickets.delete(key);
            if (tickets.size > 100) throw errorOf('WebSocket 连接数过多', 429);
            const ticket = randomBytes(24).toString('hex');
            tickets.set(ticket, { origin: self, expiry: Date.now() + 15000 });
            return reply(res, { ticket });
        }
        function checkSceneDelete(p) {
            if(p.scope==='room'&&p.kind==='all'){
                if(rooms.statuses().some(r=>r.room===p.room&&r.live===true)||archive.scenes(p.room).some(scene=>archive.active(scene)))throw errorOf('该房间有正在直播或近期同步中的场次，请先暂停双端采集并等待下播，或改用单场分类清空',409);
            }
            if(p.scope==='scene' &&p.kind==='all'&&p.sceneId!=='unassigned'){
                const active=rooms.statuses().find(r=>r.room===p.room&&r.live===true&&r.sceneId===p.sceneId);
                if(active)throw errorOf('本场仍在直播或正在同步，请先暂停双端采集并等待场次结束，或按分类清空',409);
            }
        }
        function publishDeletion(room='') {
            queries.rankCache.clear();
            change('archive',room);change('rooms',room);change('deletions',room);
        }
        if(method==='GET'&&path==='/api/history/backup'){
            const name=url.searchParams.get('file')||'';
            if(!/^delete-backup-[1-9]\d{0,17}-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z-[a-f0-9]{8}\.json$/.test(name))throw errorOf('无效备份文件名');
            const filename=join(dataDir,'backups',name);
            let info;try{info=lstatSync(filename);}catch{throw errorOf('备份不存在',404);}
            if(!info.isFile()||info.isSymbolicLink())throw errorOf('备份不存在',404);
            res.writeHead(200,{'Content-Type':'application/json; charset=utf-8','Content-Length':info.size,'Content-Disposition':'attachment; filename="'+name+'"'});
            const stream=createReadStream(filename);
            stream.on('error',()=>res.destroy());res.on('close',()=>stream.destroy());stream.pipe(res);return;
        }
        if(method==='POST'&&path==='/api/history/delete/preview'){
            const spec=await body(req);delete spec.cutoffTime;const p=archive.previewDeletion(spec);
            checkSceneDelete(p);
            for(const [key,value] of deletionPreviews)if(value.until<Date.now())deletionPreviews.delete(key);
            if(deletionPreviews.size>=50)throw errorOf('待确认操作过多，请稍后重试',429);
            const previewToken=randomBytes(24).toString('hex');
            const safeSpec={scope:p.scope,room:p.room,sceneId:p.sceneId,kind:p.kind,targetKey:p.targetKey,cutoffTime:p.cutoffTime};
            deletionPreviews.set(previewToken,{spec:safeSpec,counts:p.counts,until:Date.now()+300000});
            return reply(res,{...p,previewToken});
        }
        if(method==='POST'&&path==='/api/history/delete/confirm'){
            const input=await body(req),entry=deletionPreviews.get(input.previewToken);
            if(!entry||entry.until<Date.now()||input.confirm!==true||typeof input.backup!=='boolean')throw errorOf('请先预览并明确确认删除',409);
            const p=archive.previewDeletion(entry.spec);
            checkSceneDelete(p);
            const result=archive.deleteHistory(entry.spec,entry.counts,input.backup?join(dataDir,'backups'):null);
            deletionPreviews.delete(input.previewToken);
            publishDeletion(result.room);
            return reply(res,result);
        }
        if (method === 'GET' && path === '/api/sync/status') {
            if (sync && (req.headers['x-toolbox-client-id'] || req.headers['x-toolbox-script-version'] || url.searchParams.has('clientId') || url.searchParams.has('scriptVersion') || req.headers.origin)) {
                recordScriptInstance(req, url.searchParams);
            }
            return reply(res, {
                online: true, lastSync, revision: archive.change, initialRevision: revision,
                sceneRevision: archive.maxSceneRevision(),
                boot: bootRevision, version: VERSION,
                commit: SERVER_COMMIT,
                buildTime: BUILD_TIME,
                protocolVersion: SE.PROTOCOL_VERSION,
                capabilities: { sceneCursor: true, evidenceModel: true, batchDiagnostics: true }
            });
        }
        if (method === 'GET' && path === '/api/sync/pull') {
            const since = Math.max(0, Number(url.searchParams.get('since')) || 0);
            const tables = url.searchParams.get('tables') || '';
            const watermark = Number(url.searchParams.get('watermark')) || 0;
            const limit = Number(url.searchParams.get('limit')) || 250;
            return reply(res, archive.pull(since, { tables, watermark, limit }));
        }
        if (method === 'POST' && path === '/api/sync/push') {
            const item = await body(req);
            if (sync) recordScriptInstance(req, item, item.client || '');
            if (!local && Array.isArray(item.deletions) && item.deletions.length) throw errorOf('同步删除仅限本机配对脚本', 403);
            const result = archive.push(item);
            if (result.changedCounts.deletions) {
                for (const r of result.affectedRooms) publishDeletion(r);
                if (!result.affectedRooms.length) publishDeletion();
            }
            lastSync = sync && item.client === 'scriptcat' ? Date.now() : lastSync;
            if (result.changedCounts.settings) rooms.refreshConfig();
            if (result.changedCounts.settings || result.changedCounts.custom_dict) change('config');
            if (result.changedCounts.scenes || result.changedCounts.chats || result.changedCounts.records) {
                for (const r of result.affectedRooms) {
                    change('archive', r, result.affectedScenes?.[r] || []);
                }
            }
            return reply(res, result);
        }
        if (method === 'GET' && path === '/api/diagnostics/scenes') return reply(res, await runRead('diagnostics',url.searchParams));
        if(path==='/api/autostart'){
            if(method==='GET')return reply(res,await autostart.status({fresh:url.searchParams.get('fresh')==='1'}));
            if(method==='POST'){
                const item=await body(req);
                if(typeof item.enabled!=='boolean')throw errorOf('enabled 必须是布尔值');
                const result=await autostart.setEnabled(item.enabled);
                change('autostart');return reply(res,result);
            }
        }
        if (path === '/api/splash') {
            if (!local) throw errorOf('仅限本机', 403);
            if (method === 'GET') return reply(res, splasher.status());
            if (method === 'DELETE') return reply(res, splasher.reset());
            throw errorOf('方法不支持', 405);
        }
        if (path === '/api/splash/pick' && method === 'POST') {
            if (!local) throw errorOf('仅限本机', 403);
            req.setTimeout(0); res.setTimeout(0);
            try { return reply(res, await splasher.pickAndSave()); }
            catch (e) { throw errorOf(e.message, 400); }
        }
        if (path === '/api/ui-theme' && method === 'POST') {
            if (!local) throw errorOf('仅限本机', 403);
            const input = await body(req);
            const hex = v => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v.trim()) ? v.trim().toLowerCase() : '';
            const bg = hex(input.bg), text = hex(input.text), border = hex(input.border);
            if (!bg || !text) throw errorOf('无效的主题色参数');
            const themePath = join(dataDir, 'ui-theme.json');
            const stage = themePath + '.' + randomUUID();
            writeFileSync(stage, JSON.stringify({ dark: Boolean(input.dark), bg, text, ...(border ? { border } : {}) }), { flag: 'wx', mode: 0o600 });
            try { renameSync(stage, themePath); } catch (e) { try { rmSync(stage, { force: true }); } catch {} throw e; }
            return reply(res, { ok: true });
        }
        if (path === '/api/export-prefs') {
            if (!local) throw errorOf('仅限本机', 403);
            if (method === 'GET') return reply(res, exporter.status());
            if (method === 'POST') {
                try { return reply(res, exporter.update(await body(req))); }
                catch (e) { throw errorOf(e.message, 400); }
            }
            throw errorOf('方法不支持', 405);
        }
        if (path === '/api/export/pick-dir' && method === 'POST') {
            if (!local) throw errorOf('仅限本机', 403);
            req.setTimeout(0); res.setTimeout(0);
            const input = await body(req);
            try {
                const picked = await exporter.pickDirectory(typeof input.title === 'string' ? input.title : undefined);
                if (!picked.cancelled && input.save === true) {
                    return reply(res, { ...picked, prefs: exporter.update({ defaultDir: picked.dir }) });
                }
                return reply(res, picked);
            } catch (e) { throw errorOf(e.message, 400); }
        }
        if (path === '/api/export/open-folder' && method === 'POST') {
            if (!local) throw errorOf('仅限本机', 403);
            const input = await body(req);
            try { return reply(res, exporter.openFolder(input.path, [join(dbDir, 'archive-backups'), join(dataDir, 'backups')])); }
            catch (e) { throw errorOf(e.message, 400); }
        }
        if (path === '/api/export/prepare' && method === 'POST') {
            if (!local) throw errorOf('仅限本机', 403);
            req.setTimeout(0); res.setTimeout(0);
            const input = await body(req);
            try {
                return reply(res, await exporter.prepareWrite({
                    suggestedName: input.suggestedName,
                    ext: input.ext,
                    title: input.title,
                    forceAsk: Boolean(input.forceAsk)
                }));
            } catch (e) { throw errorOf(e.message, 400); }
        }
        if (path === '/api/export/write' && method === 'POST') {
            if (!local) throw errorOf('仅限本机', 403);
            req.setTimeout(0); res.setTimeout(0);
            const writeToken = url.searchParams.get('token') || '';
            const targetPath = exporter.consumeWrite(writeToken);
            if (!targetPath) throw errorOf('导出会话已过期或无效，请重新导出', 409);
            const maxBytes = 64 * 1024 * 1024;
            const declared = Number(req.headers['content-length']);
            if (Number.isFinite(declared) && declared > maxBytes) throw errorOf('导出文件超出64MiB上限', 413);
            const parent = dirname(targetPath);
            if (Number.isFinite(declared) && declared > 0) exporter.checkFreeSpace(parent, declared);
            const stage = join(parent, '.blt-export-' + randomUUID() + '.part');
            const out = createWriteStream(stage, { flags: 'wx', mode: 0o600 });
            let total = 0;
            try {
                for await (const chunk of req) {
                    total += chunk.length;
                    if (total > maxBytes) throw errorOf('导出文件超出64MiB上限', 413);
                    if (!out.write(chunk)) await once(out, 'drain');
                }
                out.end();
                await once(out, 'close');
                renameSync(stage, targetPath);
                const saved = exporter.markSaved(targetPath);
                return reply(res, { ...saved, bytes: total });
            } catch (e) {
                out.destroy();
                try { rmSync(stage, { force: true }); } catch {}
                throw e;
            }
        }
        if (path === '/api/export/save-history-backup' && method === 'POST') {
            if (!local) throw errorOf('仅限本机', 403);
            req.setTimeout(0); res.setTimeout(0);
            const input = await body(req);
            const name = String(input.file || '');
            if (!/^delete-backup-[1-9]\d{0,17}-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z-[a-f0-9]{8}\.json$/.test(name)) throw errorOf('无效备份文件名');
            const src = join(dataDir, 'backups', name);
            let info; try { info = lstatSync(src); } catch { throw errorOf('备份不存在', 404); }
            if (!info.isFile() || info.isSymbolicLink()) throw errorOf('备份不存在', 404);
            const resolved = await exporter.resolveTarget({ suggestedName: name, ext: 'json', title: '选择删除备份保存位置', forceAsk: Boolean(input.forceAsk) });
            if (resolved.cancelled) return reply(res, { cancelled: true });
            const bytes = exporter.copyFileAtomic(src, resolved.path);
            return reply(res, { ...exporter.markSaved(resolved.path), bytes });
        }
        if (path === '/api/export/save-archive-backup' && method === 'POST') {
            if (!local) throw errorOf('仅限本机', 403);
            req.setTimeout(0); res.setTimeout(0);
            const input = await body(req);
            const archiveTools = require('./archive-tools.cjs');
            const backupDir = join(dbDir, 'archive-backups');
            const selectedName = typeof input.file === 'string' && input.file.trim() && !input.fresh ? input.file.trim() : '';
            if (selectedName) {
                let src;
                try { src = archiveTools.select(backupDir, selectedName); }
                catch (e) { throw errorOf(e.message, 400); }
                const resolved = await exporter.resolveTarget({ suggestedName: selectedName, ext: 'sqlite', title: '另存归档备份副本', forceAsk: Boolean(input.forceAsk) });
                if (resolved.cancelled) return reply(res, { cancelled: true });
                const bytes = exporter.copyFileAtomic(src, resolved.path);
                return reply(res, { ...exporter.markSaved(resolved.path), bytes, mode: 'copy' });
            }
            const now = new Date();
            const stamp = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-');
            const suggested = 'archive-backup-' + stamp + '.sqlite';
            const resolved = await exporter.resolveTarget({ suggestedName: suggested, ext: 'sqlite', title: '创建并另存归档备份', forceAsk: Boolean(input.forceAsk) });
            if (resolved.cancelled) return reply(res, { cancelled: true });
            const targetDir = dirname(resolved.path);
            const snap = await archiveTools.snapshot(filename, targetDir, () => {}, false);
            const generated = join(targetDir, snap.file);
            try {
                if (generated !== resolved.path) renameSync(generated, resolved.path);
            } catch (e) {
                try { rmSync(generated, { force: true }); } catch {}
                throw e;
            }
            return reply(res, { ...exporter.markSaved(resolved.path), bytes: statSync(resolved.path).size, mode: 'snapshot' });
        }
        if (path === '/api/notifications') {
            if (!local) throw errorOf('仅限本机', 403);
            if (method === 'GET') return reply(res, notifications.status());
            if (method === 'POST') {
                try { return reply(res, notifications.update(await body(req))); }
                catch (e) { throw errorOf(e.message, 400); }
            }
            throw errorOf('方法不支持', 405);
        }
        if (path === '/api/notifications/test' && method === 'POST') {
            if (!local) throw errorOf('仅限本机', 403);
            const input = await body(req);
            try { return reply(res, await notifications.sendTest(input)); }
            catch (e) { throw errorOf(e.message, 502); }
        }
        if (path === '/api/desktop-prefs') {
            if (!local) throw errorOf('仅限本机', 403);
            if (method === 'GET') return reply(res, desktopPrefs.status());
            if (method === 'POST') {
                try { return reply(res, desktopPrefs.update(await body(req))); }
                catch (e) { throw errorOf(e.message, 400); }
            }
            throw errorOf('方法不支持', 405);
        }
        if (path === '/api/ui-focus' && method === 'GET') {
            if (!local) throw errorOf('仅限本机', 403);
            return reply(res, { focus: consumePendingFocus(dataDir) });
        }
        if (path === '/api/hud-state' && method === 'GET') {
            if (!local) throw errorOf('仅限本机', 403);
            let saved = {};
            try {
                const raw = readFileSync(join(dataDir, 'hud-state.json'), 'utf8');
                const parsed = JSON.parse(raw);
                if (parsed && typeof parsed === 'object') saved = parsed;
            } catch {}
            return reply(res, {
                mode: saved.mode === 'bar' ? 'bar' : 'orb',
                barWidth: Number(saved.barWidth) || 440,
                barHeight: Number(saved.barHeight) || 84,
                opacity: typeof saved.opacity === 'number' ? Math.max(0.45, Math.min(1, saved.opacity)) : 0.95
            });
        }
        if (path === '/api/check-update' && method === 'GET') {
            if (!local) throw errorOf('仅限本机', 403);
            try { return reply(res, await checkLatestRelease(VERSION, { fetch: options.updateFetch })); }
            catch (e) { throw errorOf(e.message, 502); }
        }
        if (path === '/api/version-status' && method === 'GET') {
            if (!local) throw errorOf('仅限本机', 403);
            return reply(res, {
                ...buildInfo(),
                lastSync,
                scriptClients: listScriptInstances(),
                localInstallUrl: `http://127.0.0.1:${port || 18765}/local/bilibili-live-toolbox.user.js?token=${token}`,
                localDownloadUrl: `http://127.0.0.1:${port || 18765}/local/bilibili-live-toolbox.user.js?download=1&token=${token}`
            });
        }
        if (path === '/api/userscript' && method === 'GET') {
            if (!local) throw errorOf('仅限本机', 403);
            const js = readBundledUserscript();
            if (!js) throw errorOf('未找到本地配套脚本文件', 404);
            res.writeHead(200, {
                'Content-Type': 'application/javascript; charset=utf-8',
                'Content-Disposition': 'attachment; filename="bilibili-live-toolbox.user.js"',
                'Cache-Control': 'no-store'
            });
            res.end(js);
            return;
        }
        if (path === '/api/resolve-room' && method === 'GET') {
            const raw = url.searchParams.get('room') || '';
            const info = archive.resolveRoom(raw);
            if (!info.entered) throw errorOf('房间号无效', 400);
            return reply(res, info);
        }
        if (path === '/api/analysis-progress' && method === 'GET') {
            const jobId = url.searchParams.get('jobId') || '';
            return reply(res, reader.getProgress(jobId) || { scanned: 0, total: 0, done: false });
        }
        if (path === '/api/tray-summary' && method === 'GET') {
            if (!local) throw errorOf('仅限本机', 403);
            const list = rooms.statuses(true);
            return reply(res, {
                liveCount: list.filter(x => x.live === true).length,
                totalCount: list.length,
                notificationsEnabled: notifications.status().enabled,
                closeAction: desktopPrefs.status().closeAction
            });
        }
        if (method === 'GET' && path === '/api/bootstrap') return reply(res, {
            rooms: rooms.statuses(), archiveRooms: archive.rooms(), roomAliases: archive.roomAliases(), anchorHistory:archive.history(), settings: archive.settings(), dictionary: queries.dictionary(),
            lastSync, local, preview:!!options.preview, configRevision: archive.change, network: network(), account: local ? bilibili.status() : null,
            exportPrefs: local ? exporter.status() : null,
            splash: local ? splasher.status() : null,
            notifications: local ? notifications.status() : null,
            desktopPrefs: local ? desktopPrefs.status() : null,
            desktopShell: Boolean(local && (process.env.TOOLBOX_APP_EXE || process.argv.includes('--parent-pid'))),
            version: VERSION,
            buildInfo: buildInfo(),
            scriptClients: local ? listScriptInstances() : [],
            localUserscriptUrl: local ? `http://127.0.0.1:${port || 18765}/local/bilibili-live-toolbox.user.js?token=${token}` : '',
            ...(local?{autostart:await autostartStatus()}: {})
        });
        if (method === 'GET' && path === '/api/network') return reply(res, network());
        if (method === 'POST' && path === '/api/network') {
            const item = await body(req);
            if (typeof item.enabled !== 'boolean') throw errorOf('无效的网络开关');
            return reply(res, await setLan(item.enabled));
        }
        if (method === 'DELETE' && path === '/api/anchor-history') {
            const input=await body(req);
            const anchorHistory=archive.forgetHistory(input?.mode,input?.value);
            change('rooms');
            return reply(res,{anchorHistory});
        }
        if (method === 'GET' && path === '/api/rooms') return reply(res, { rooms: rooms.statuses(), archiveRooms: archive.rooms(), roomAliases: archive.roomAliases(), anchorHistory:archive.history() });
        if (method === 'POST' && path === '/api/rooms') {
            const item = await body(req);
            if (!roomId(item.room)) throw errorOf('请输入有效的数字房间号');
            return reply(res, await rooms.add(String(item.room)));
        }
        if (path === '/api/rooms/reorder' && method === 'POST') {
            const item = await body(req);
            rooms.reorder(item.items);
            return reply(res, { ok: true, rooms: rooms.statuses() });
        }
        if (path === '/api/rooms/group-rename' && method === 'POST') {
            const item = await body(req);
            const result = rooms.renameGroup(item.from, item.to);
            return reply(res, { ok: true, ...result, rooms: rooms.statuses() });
        }
        const roomRoute = path.match(/^\/api\/rooms\/([1-9]\d{0,17})$/);
        if (roomRoute && method === 'PATCH') {
            const item = await body(req);
            const hasEnabled = item.enabled !== undefined;
            const hasPrefs = item.groupName !== undefined || item.pinned !== undefined || item.notifyMuted !== undefined || item.sortOrder !== undefined;
            if (!hasEnabled && !hasPrefs) throw errorOf('无效的监测开关');
            if (hasEnabled && typeof item.enabled !== 'boolean') throw errorOf('无效的监测开关');
            if (item.pinned !== undefined && typeof item.pinned !== 'boolean') throw errorOf('无效的置顶开关');
            if (item.notifyMuted !== undefined && typeof item.notifyMuted !== 'boolean') throw errorOf('无效的静音开关');
            if (item.groupName !== undefined && typeof item.groupName !== 'string') throw errorOf('无效的分组名称');
            if (hasEnabled) rooms.set(roomRoute[1], item.enabled);
            if (hasPrefs) rooms.updatePrefs(roomRoute[1], item);
            return reply(res, { ok: true });
        }
        if (roomRoute && method === 'DELETE') {
            rooms.delete(roomRoute[1]);
            return reply(res, { ok: true });
        }
        const params = url.searchParams;
        const room = roomId(params.get('room'));
        if (room) params.set('room', archive.canonical(room));
        if(['/api/scene-tags','/api/scene-meta','/api/bookmarks'].includes(path)){
 if(method==='GET')return reply(res,await runRead(path.slice(5),params));
 if(!local||options.preview)throw errorOf('仅限本机写入',403);
 const data=method==='DELETE'&&params.has('id')?{}:await body(req);
 return reply(res,require('./annotations.cjs').handle(archive,path.slice(5),method,params,data));
}
if(path==='/api/scene-end'){
 if(method!=='PUT')throw errorOf('方法不支持',405);
 if(!local||options.preview)throw errorOf('仅限本机写入',403);
 const targetRoom=room?archive.canonical(room):'';
 const sceneId=String(params.get('scene')||'').slice(0,100);
 if(!targetRoom||!sceneId)throw errorOf('请选择要补录的场次');
 if(rooms.statuses().some(r=>r.room===targetRoom&&r.live===true&&r.sceneId===sceneId)){
   throw errorOf('本场仍在直播或正在同步，请等待下播后再补录',409);
 }
 const data=await body(req);
 const updated=archive.setManualSceneEnd(targetRoom,sceneId,data);
 rooms.syncScene(targetRoom,updated);
 queries.statsCache.clear();
 queries.rankCache.clear();
 change('archive',targetRoom,[sceneId]);
 return reply(res,{ok:true,scene:updated});
}
if(method==='GET'&&path==='/api/live-wall'){
 const list=rooms.statuses(true).filter(x=>x.enabled);
 const args=new URLSearchParams();
 for(const x of list)if(x.live&&x.sceneId)args.append(x.room,x.sceneId);
 const totals=args.size?await runRead('wall',args):{};
 return reply(res,{rooms:list.map(({room,entered,live,sceneId,title,anchorName,cover,startedAt,metrics,phase,groupName,pinned,sortOrder,notifyMuted})=>({room,entered:entered||room,live,sceneId:sceneId||'',title,anchorName,cover:cover||'',startedAt,metrics,phase,groupName:groupName||'',pinned:Boolean(pinned),sortOrder:Number(sortOrder||0),notifyMuted:Boolean(notifyMuted),...totals[room]}))});
}
if (method === 'GET' && path === '/api/scenes') return reply(res, { scenes: room ? archive.scenes(archive.canonical(room)) : [] });
        if(method==='GET'&&['/api/term-suggest','/api/term-trend','/api/replay','/api/replay-bin-context','/api/replay-terms','/api/scene-report','/api/calendar','/api/period','/api/viewer','/api/compare','/api/compare-rooms','/api/viewer-suggest'].includes(path))return reply(res,await runRead(path.slice(5),params));
        if(method==='GET'&&path==='/api/aggregate')return reply(res,await runRead('aggregate',params));
        if(method==='GET'&&path==='/api/stats')return reply(res,await runRead('stats',params));
        if (method === 'GET' && path === '/api/chats'){
 if(!params.has('advanced')&&!params.has('liveWindow'))params.set('advanced','1');
 return reply(res,await runRead('chats',params));
}
        if (method === 'GET' && path === '/api/records') return reply(res, await runRead('records',params));
        if (method === 'GET' && path === '/api/timeline') {
            if (!params.get('uid') && !params.get('name')) throw errorOf('请选择要查询的观众');
            return reply(res, await runRead('timeline',params));
        }
        if (method === 'POST' && path === '/api/export/save-csv') {
            if (!local) throw errorOf('仅限本机', 403);
            req.setTimeout(0); res.setTimeout(0);
            const input = await body(req);
            const csvParams = new URLSearchParams();
            for (const [k, v] of Object.entries(input.params || {})) {
                if (v !== '' && v != null) csvParams.set(k, String(v));
            }
            const rId = roomId(csvParams.get('room'));
            if (rId) csvParams.set('room', archive.canonical(rId));
            const table = input.type === 'chats' ? 'chats' : 'records';
            if (csvParams.get('regex') === '1') throw errorOf('正则模式仅支持分页查看，请关闭后导出');
            if (csvParams.get('advanced') === '1' && csvParams.get('q')?.trim()) {
                const search = require('./search.cjs'), q = csvParams.get('q');
                if (table === 'chats' && csvParams.get('literal') === '1') search.messageLiteral(q, false);
                else search.parse(q);
            }
            const fallbackName = 'B站-' + (table === 'chats' ? '弹幕' : '礼物与SC') + '-' + (csvParams.get('room') || '全部房间') + '.csv';
            const resolved = await exporter.resolveTarget({
                suggestedName: input.suggestedName || fallbackName,
                ext: 'csv',
                title: '选择CSV导出保存位置',
                forceAsk: Boolean(input.forceAsk)
            });
            if (resolved.cancelled) return reply(res, { cancelled: true });
            const parent = dirname(resolved.path);
            const stage = join(parent, '.blt-export-' + randomUUID() + '.part');
            const out = createWriteStream(stage, { flags: 'wx', mode: 0o600 });
            const closed = once(out, 'close');
            const errored = new Promise((_, reject) => out.once('error', reject));
            try {
                await Promise.race([require('./query.cjs').exportPages(reader, table, csvParams, out), errored]);
                await Promise.race([closed, errored]);
                renameSync(stage, resolved.path);
                const bytes = statSync(resolved.path).size;
                return reply(res, { ...exporter.markSaved(resolved.path), bytes });
            } catch (e) {
                out.destroy();
                try { rmSync(stage, { force: true }); } catch {}
                throw e;
            }
        }
        if (method === 'GET' && path === '/api/export') {
            const table = params.get('type') === 'chats' ? 'chats' : 'records';
            if(params.get('regex')==='1')throw errorOf('正则模式仅支持分页查看，请关闭后导出');
            if(params.get('advanced')==='1'&&params.get('q')?.trim()){
                const search=require('./search.cjs'), q=params.get('q');
                if(table==='chats'&&params.get('literal')==='1')search.messageLiteral(q,false);
                else search.parse(q);
            }
            res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8',
                'Content-Disposition': 'attachment; filename="bilibili-' + table + '.csv"' });
            await require('./query.cjs').exportPages(reader,table,params,res);
            return;
        }
        if (method === 'GET' && path === '/api/emotes') {
            const result=await bilibili.emotes({room:roomId(params.get('room')),uid:roomId(params.get('uid'))});
            if(local&&!options.preview)archive.remember(result);return reply(res,{...result,anchorHistory:archive.history()});
        }
        if (method === 'GET' && path === '/api/account') return reply(res, await refreshAccount());
        if (method === 'POST' && path === '/api/account/qr') return reply(res, await bilibili.qr());
        if (method === 'POST' && path === '/api/account/qr/status') {
            const item = await body(req);
            const status = await bilibili.poll(item.id);
            if (status.state === 'logged-in') rooms.restart();
            return reply(res, status);
        }
        if (method === 'POST' && path === '/api/account/cookie') {
            const item = await body(req);
            const status = await bilibili.fromCookie(item.cookie);
            rooms.restart();
            return reply(res, status);
        }
        if (method === 'DELETE' && path === '/api/account') {
            const status = bilibili.logout();
            rooms.restart();
            return reply(res, status);
        }
        throw errorOf('接口不存在', 404);
    }
    return {
        archive, rooms, token, server, queries,
        async start(bindPort = 18765) {
            await listen(server, bindPort, '127.0.0.1');
            port = server.address().port;
            if (lan && port < 65535) {
                try { await setLan(true); }
                catch { lan = false; }
            }
            rooms.start();
            void autostart.reconcile().catch(()=>{});
            void refreshAccount().catch(()=>{});
            authRetry=setInterval(()=>void refreshAccount().catch(()=>{}),30000);authRetry.unref();
            return 'http://127.0.0.1:' + port;
        },
        close() {
            if (stopped) return;
            stopped = true;
            const stopReport = rooms.stop({ markShutdown: true });
            if (stopReport?.unsavedCount > 0) {
                console.error(`[BilibiliLiveToolbox] 退出时仍有 ${stopReport.unsavedCount} 条待落盘记录（已备用落盘 ${stopReport.spilledCount || 0}，可能丢失 ${stopReport.droppedCount || 0}）`);
            }
            clearInterval(broadcasts);
            clearInterval(ping);
            clearInterval(authRetry);
            for (const ws of websocket.clients) ws.terminate();
            websocket.close();
            lanServer?.close();
            for (const socket of lanSockets) socket.destroy();
            server.close();
            server.closeAllConnections();
            clearInterval(schedule);jobs.close();reader.close();archive.close();
            return stopReport;
        }
    };
}

function listen(server, port, host) {
    return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, host, () => {
            server.removeListener('error', reject);
            resolve();
        });
    });
}

async function main() {
    const desktop=process.argv.includes('--parent-pid')||Boolean(process.env.TOOLBOX_APP_EXE);
    const allowSwitch=!desktop||process.argv.includes('--storage-progress');
    const app = createApp({ allowSwitch, directory: process.env.TOOLBOX_DATA_DIR, onStorage:stage=>console.log('TOOLBOX_STORAGE '+stage) });
    try {
        const port=Number(process.env.TOOLBOX_PORT||18765);
        if(!Number.isInteger(port)||port<1024||port>65534)throw Error('TOOLBOX_PORT must be 1024–65534');
        const url = await app.start(port);
        console.log('TOOLBOX_READY');
        if (process.argv.includes('--open') && process.platform === 'win32') {
            const browser = spawn('explorer.exe', [url], { detached: true, stdio: 'ignore' });
            browser.on('error', () => console.log(url));
            browser.unref();
        }
        const parentIndex = process.argv.indexOf('--parent-pid');
        if (parentIndex !== -1) {
            const parentPid = Number(process.argv[parentIndex + 1]);
            if (parentPid > 0) setInterval(() => {
                try { process.kill(parentPid, 0); } catch { app.close(); process.exit(0); }
            }, 2500).unref();
        }
        const shutdown = () => { app.close(); process.exit(0); };
        for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, shutdown);
        if (process.argv.includes('--parent-stdin')) {
            process.stdin.once('end', shutdown);
            process.stdin.resume();
        }
    } catch (error) {
        app.close();
        console.error(error.code==='EADDRINUSE'?'TOOLBOX_PORT occupied: '+(process.env.TOOLBOX_PORT||18765):error.message);
        process.exitCode = 1;
    }
}

if (require.main === module || isSea()) {
    if(process.argv.includes('--reader'))require('./reader.cjs').worker();
    else if (process.argv.includes('--archive-task')) workerMain();
    else if(typeof BLT_PREVIEW!=='undefined'&&BLT_PREVIEW)void require('./preview.cjs').preview(createApp);
    else void main();
}
module.exports = { createApp };
