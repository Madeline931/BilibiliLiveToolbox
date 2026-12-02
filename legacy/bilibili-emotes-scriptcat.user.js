// ==UserScript==
// @name         B站 粉丝团表情(UP_系列） + 充电表情（UPOWER_系列)增强
// @version      2.3.4
// @description  动态~详情页~使用粉丝团表情和充电表情，直播间使用充电表情。哦对了,关注犬绒mofu你会一直顺
// @author       大D老师
// @match        https://www.bilibili.com/*
// @match        https://space.bilibili.com/*
// @match        https://live.bilibili.com/*
// @match        https://t.bilibili.com/*
// @run-at       document-start
// @early-start
// @inject-into  page
// @grant        none
// ==/UserScript==

(function () {
    'use strict';

    const CONFIG = {
        hideLocked: false,  // 评论区：true = 直接隐藏无权限表情
        debug: true         // 控制台输出权限明细
    };

    const EMOTE_API_PATH = "api.bilibili.com/x/emote/user/panel/web";
    const UP_EMOTE_API = "https://api.bilibili.com/x/emote/live/user/list";
    const UPOWER_API = "https://api.bilibili.com/x/upowerv2/gw/rights/guide";
    const LIVE_EMOTE_API_PATH = "api.live.bilibili.com/xlive/web-ucenter/v2/emoticon/GetEmoticons";

    // 1=总督 2=提督 3=舰长 4=粉丝勋章
    const TIER_NAMES = { 1: '总督', 2: '提督', 3: '舰长', 4: '粉丝勋章' };

    const originalFetch = window.fetch.bind(window);
    let cachedPackages = [];      // 评论区注入包
    let commentLoad = null;
    let loadSeq = 0;              // 加载序号，防 SPA 快速切换时的竞态

    function requestUrl(input) {
        try {
            return new URL(input instanceof Request ? input.url : input, window.location.href);
        } catch {
            return null;
        }
    }

    function isEndpoint(input, endpoint) {
        const url = requestUrl(input);
        return !!url && url.hostname + url.pathname === endpoint;
    }

    const getCsrf = () => document.cookie.match(/bili_jct=([^;]+)/)?.[1] || "";

    async function requestJson(url, signal) {
        try {
            const resp = await originalFetch(url, { method: "GET", credentials: "include", signal });
            if (!resp.ok) return null;
            const j = await resp.json();
            return j?.code === 0 ? j.data : null;
        } catch (e) { return null; }
    }

    // ================= 粉丝身份查询 =================
    async function queryGuardInfo(mid) {
        try {
            const roomData = await requestJson(`https://api.live.bilibili.com/room/v1/Room/get_room_info?uid=${mid}`);
            const roomId = roomData?.room_id;
            if (roomId) {
                const info = await requestJson(`https://api.live.bilibili.com/xlive/web-room/v1/index/getInfoByUser?room_id=${roomId}`);
                if (info) {
                    const priv = info.privilegeType ?? 0;
                    const medalLevel = info.fans_medal?.level ?? info.fansMedal?.level ?? 0;
                    if (priv > 0 || medalLevel > 0) return { privilegeType: priv, medalLevel, source: 'getInfoByUser' };
                }
            }
        } catch (e) { /* 兜底 */ }
        try {
            const wall = await requestJson(`https://api.live.bilibili.com/xlive/web-ucenter/user/MedalWall?up_mid=${mid}&type=0`);
            const entry = (wall?.list || []).find(m => String(m?.medal_info?.target_id) === String(mid));
            if (entry) {
                return { privilegeType: entry.medal_info.guard_level ?? 0, medalLevel: entry.medal_info.level ?? 0, source: 'MedalWall' };
            }
        } catch (e) { /* ignore */ }
        return { privilegeType: 0, medalLevel: 0, source: 'none' };
    }

    function computeAccess(emote, guard) {
        const identity = emote.live?.identity ?? 4;
        const levelLimit = emote.live?.level_limit ?? 0;
        const tierName = TIER_NAMES[identity] || '';
        if (emote.flags?.unlocked === true) return { ok: true, tierName, marked: false, levelLimit };
        if (guard.privilegeType >= 1 && guard.privilegeType <= identity && guard.medalLevel >= levelLimit) {
            return { ok: true, tierName, marked: true, levelLimit };
        }
        if (identity >= 4 && guard.medalLevel > 0 && guard.medalLevel >= levelLimit) {
            return { ok: true, tierName, marked: true, levelLimit };
        }
        return { ok: false, tierName, marked: false, levelLimit };
    }

    function badgeText(access) {
        if (access.tierName && access.tierName !== '粉丝勋章') return access.tierName;
        if (access.levelLimit > 1) return `Lv${access.levelLimit}`;
        return access.tierName || '';
    }

    // ================= Canvas 烘焙（UP/UPOWER 通用） =================
    function loadImage(url, withCors) {
        return new Promise((resolve, reject) => {
            const img = new Image();
            const timer = setTimeout(() => { img.onload = img.onerror = null; reject(new Error('img timeout')); }, 5000);
            if (withCors) img.crossOrigin = 'anonymous';
            img.onload = () => { clearTimeout(timer); resolve(img); };
            img.onerror = () => { clearTimeout(timer); reject(new Error('img load fail')); };
            img.src = url;
        });
    }

    function roundRectPath(ctx, x, y, w, h, r) {
        ctx.beginPath();
        ctx.moveTo(x + r, y);
        ctx.arcTo(x + w, y, x + w, y + h, r);
        ctx.arcTo(x + w, y + h, x, y + h, r);
        ctx.arcTo(x, y + h, x, y, r);
        ctx.arcTo(x, y, x + w, y, r);
        ctx.closePath();
    }

    const bakeCache = new Map();
    async function bakeMark(url, info) {
        const key = url + '|' + info.label + '|' + info.locked;
        if (bakeCache.has(key)) return bakeCache.get(key);
        let out = null;
        try {
            let img;
            try { img = await loadImage(url, true); }
            catch { img = await loadImage(url, false); }
            const w = img.naturalWidth, h = img.naturalHeight;
            const cv = document.createElement('canvas');
            cv.width = w; cv.height = h;
            const ctx = cv.getContext('2d');
            if (info.locked) ctx.filter = 'grayscale(1) opacity(0.5)';
            ctx.drawImage(img, 0, 0);
            ctx.filter = 'none';
            if (info.label) {
                const fs = Math.max(12, Math.round(Math.min(w, h) * 0.2));
                ctx.font = `bold ${fs}px sans-serif`;
                const tw = ctx.measureText(info.label).width;
                const pad = Math.round(fs * 0.35);
                const bw = tw + pad * 2, bh = fs + pad;
                const x = w - bw - 2, y = h - bh - 2;
                ctx.fillStyle = info.locked ? 'rgba(97,102,109,0.92)' : 'rgba(251,114,153,0.95)';
                roundRectPath(ctx, x, y, bw, bh, Math.round(fs * 0.25));
                ctx.fill();
                ctx.fillStyle = '#fff';
                ctx.textBaseline = 'middle';
                ctx.fillText(info.label, x + pad, y + bh / 2 + 1);
            }
            out = cv.toDataURL('image/png');
        } catch (e) { out = null; }
        bakeCache.set(key, out);
        return out;
    }

    // ================= 评论区：UP 自传表情包（含 Canvas 标注） =================
    async function buildUpPackage(data, mid, guard) {
        if (!data || !Array.isArray(data.emote) || data.emote.length === 0) return null;
        const timestamp = Math.floor(Date.now() / 1000);
        const userTierName = TIER_NAMES[guard.privilegeType] || '无';

        const rows = [];
        let emote = await Promise.all(data.emote.map(async (e) => {
            const access = computeAccess(e, guard);
            const rawAlias = e.meta?.alias || e.text?.match(/\[UP_\d+_(.+)\]/)?.[1] || '';
            const bText = badgeText(access);

            let alias = rawAlias;
            if (!access.ok) alias = bText ? `${rawAlias}(${bText})` : `${rawAlias}(未解锁)`;

            const needMark = !access.ok || access.marked;
            let url = e.url;
            if (needMark) {
                try {
                    const baked = await bakeMark(e.url, { locked: !access.ok, label: bText });
                    if (baked) url = baked;
                } catch (err) { /* 失败保留原图 */ }
            }

            rows.push({ 表情: rawAlias, 所需: bText || '-', 可用: access.ok ? '✅' : '❌' });

            return {
                activity: e.activity ?? (!access.ok ? { title: bText ? `${bText}专属` : '未解锁' } : null),
                attr: e.attr ?? 0,
                flags: { unlocked: access.ok },
                id: e.id,
                meta: { size: e.meta?.size ?? 2, alias },
                mtime: timestamp,
                package_id: e.package_id || 0,
                text: e.text,
                type: 3,
                url
            };
        }));

        if (CONFIG.hideLocked) emote = emote.filter(item => item.flags.unlocked === true);

        if (CONFIG.debug && rows.length) {
            console.log(`[B站表情增强] ${data.panel_desc || 'UP表情'} | 你的身份: ${userTierName}(${guard.privilegeType}) 勋章Lv${guard.medalLevel} | 来源:${guard.source}`);
            console.table(rows);
        }

        return {
            attr: 2, flags: { added: true, preview: true }, id: data.id || 1, label: null,
            meta: { size: 1, item_id: 0 }, mtime: timestamp,
            package_sub_title: `你的身份: ${userTierName}${guard.medalLevel ? ` · 勋章Lv${guard.medalLevel}` : ''}`,
            ref_mid: 0, resource_type: 0, text: data.panel_desc || "UP主表情", type: 1,
            url: data.url || (emote[0] ? emote[0].url : ''),
            emote
        };
    }

    // ================= 评论区：充电表情包（含 Canvas 标注） =================
    async function buildUpowerPackage(rawEmojis, mid, isLocked) {
        if (!Array.isArray(rawEmojis) || rawEmojis.length === 0) return null;
        const timestamp = Math.floor(Date.now() / 1000);

        const emote = await Promise.all(rawEmojis.map(async (item) => {
            let url = item.icon;
            if (isLocked) {
                try {
                    const baked = await bakeMark(item.icon, { locked: true, label: '充电' });
                    if (baked) url = baked;
                } catch (err) { /* 失败保留原图 */ }
            }
            return {
                activity: null,
                attr: 0,
                flags: { unlocked: !isLocked },
                id: item.id,
                meta: { size: 2, alias: item.name },
                mtime: timestamp,
                package_id: 0,
                text: `[UPOWER_${mid}_${item.name}]`,
                type: 3,
                url
            };
        }));

        if (CONFIG.debug) {
            console.log(`[B站表情增强] 充电表情 | ${isLocked ? '未充电(锁定)' : '已充电(可用)'} | ${rawEmojis.length} 个`);
        }

        return {
            attr: 2, flags: { added: true, preview: true }, id: 2, label: null,
            meta: { size: 1, item_id: 0 }, mtime: timestamp, package_sub_title: "",
            ref_mid: 0, resource_type: 0, text: "充电表情", type: 1, url: rawEmojis[0].icon,
            emote
        };
    }

    function parseUpower(data) {
        if (!data?.rights) return null;
        let isLocked = true, rawEmojis = [];
        for (const right of data.rights) {
            for (const item of (right.right_list || [])) {
                if (item.right_type === "medal") { if (isLocked) isLocked = !!item.locked; }
                else if (item.right_type === "emote") rawEmojis = item.list || [];
            }
        }
        return { rawEmojis, isLocked };
    }

    // ================= 直播间：UPOWER 充电表情包（原插件格式） =================
    function buildLiveUpowerPackage(rawEmojis, mid, isLocked) {
        if (!Array.isArray(rawEmojis) || rawEmojis.length === 0) return null;
        return {
            current_cover: rawEmojis[0].icon,
            pkg_descript: "充电表情",
            pkg_name: "充电表情",
            pkg_perm: 1,
            pkg_type: 5,
            pkg_id: 2_000_000_000,
            unlock_identity: 0,
            unlock_need_gift: 0,
            top_show: { top_left: { image: "", text: "" }, top_right: { image: "", text: "" } },
            emoticons: rawEmojis.map(item => ({
                bulge_display: 1,
                descript: item.name,
                emoji: item.name,
                emoticon_unique: `upower_[UPOWER_${mid}_${item.name}]`,
                emoticon_value_type: 1,
                identity: 99,
                in_player_area: 1,
                perm: isLocked ? 0 : 1,           // 直播间原生perm 渲染灰化+挂锁
                url: item.icon,
                is_dynamic: 0,
                width: 162, height: 162,
                unlock_need_gift: 0,
                unlock_need_level: 0,
                unlock_show_color: "",
                unlock_show_image: "",
                unlock_show_text: "",
                emoticon_id: item.id
            })),
            recently_used_emoticons: []
        };
    }

    // ================= 加载 =================
    async function loadCommentPackages(mid) {
        if (!mid) return;
        const seq = ++loadSeq;
        cachedPackages = [];
        try {
            const csrf = getCsrf();
            const [upData, guard, upowerData] = await Promise.all([
                requestJson(`${UP_EMOTE_API}?business=reply&up_mid=${mid}&build=6501000&mobi_app=android`),
                queryGuardInfo(mid),
                csrf ? requestJson(`${UPOWER_API}?csrf=${csrf}&up_mid=${mid}`) : Promise.resolve(null)
            ]);

            if (seq !== loadSeq) return; // 已有更新的加载，丢弃本次结果

            const upPkg = await buildUpPackage(upData, mid, guard);

            let upowerPkg = null;
            if (upowerData) {
                const parsed = parseUpower(upowerData);
                if (parsed) upowerPkg = await buildUpowerPackage(parsed.rawEmojis, mid, parsed.isLocked);
            }

            if (seq !== loadSeq) return;

            cachedPackages = [upPkg, upowerPkg].filter(Boolean);
            if (CONFIG.debug) console.log('[B站表情增强] 评论区包:', cachedPackages.map(p => p.text));
        } catch (e) {
            if (CONFIG.debug) console.warn('[B站表情增强] 评论区加载失败:', e);
        }
    }

    async function loadLivePackage(roomId, csrf) {
        const signal = AbortSignal.timeout(4500);
        const initialRoom = window.__NEPTUNE_IS_MY_WAIFU__?.roomInfoRes?.data?.room_info;
        const matchesRoom = [initialRoom?.room_id, initialRoom?.short_id].some(id => String(id) === roomId);
        const room = matchesRoom && initialRoom.uid
            ? initialRoom
            : await requestJson(`https://api.live.bilibili.com/room/v1/Room/room_init?id=${roomId}`, signal);

        if (!room?.uid) {
            if (CONFIG.debug) console.warn('[B站表情增强] 直播间：未取得主播 UID', roomId);
            return null;
        }

        const data = await requestJson(`${UPOWER_API}?csrf=${encodeURIComponent(csrf)}&up_mid=${room.uid}`, signal);
        if (!data) {
            if (CONFIG.debug) console.warn('[B站表情增强] 直播间：充电权益接口获取失败', roomId);
            return null;
        }

        const parsed = parseUpower(data);
        const pkg = parsed && buildLiveUpowerPackage(parsed.rawEmojis, room.uid, parsed.isLocked);
        if (CONFIG.debug) {
            console.log('[B站表情增强] 直播间充电表情:', pkg ? `已加载 ${pkg.emoticons.length} 个` : '权益接口未返回充电表情');
        }
        return { canonicalId: String(room.room_id || roomId), pkg };
    }

    // ================= 评论区表情面板（fetch） =================
    function setupCommentInterceptor() {
        window.fetch = async function (...args) {
            const response = await originalFetch(...args);
            if (!isEndpoint(args[0], EMOTE_API_PATH)) return response;

            const contentType = response.headers.get('content-type') || '';
            if (!response.ok || !contentType.includes('application/json')) return response;

            const seq = loadSeq;
            const pending = commentLoad;
            if (pending) {
                // 首次打开表情面板时给预加载留一点时间，超时照常显示原面板。
                let timer;
                try {
                    await Promise.race([pending, new Promise(resolve => { timer = setTimeout(resolve, 1500); })]);
                } finally {
                    clearTimeout(timer);
                }
            }
            if (seq !== loadSeq || cachedPackages.length === 0) return response;

            try {
                const json = await response.clone().json();
                if (seq !== loadSeq || !Array.isArray(json?.data?.packages)) return response;

                const packages = json.data.packages;
                const toInject = cachedPackages.filter(pkg => !packages.some(p => p.text === pkg.text));
                if (!toInject.length) return response;

                packages.unshift(...toInject);
                const headers = new Headers(response.headers);
                headers.delete('content-length');
                return new Response(JSON.stringify(json), {
                    status: response.status,
                    statusText: response.statusText,
                    headers
                });
            } catch {
                return response;
            }
        };
    }

    // ================= 直播间表情面板（fetch / XHR） =================
    function setupLiveInterceptor() {
        const panelWaitMs = 2000;
        let scope = { pathname: null };

        function roomScope() {
            const { pathname } = window.location;
            if (scope.pathname !== pathname) scope = { pathname, rooms: new Map() };
            return scope;
        }

        function routeRoomId() {
            return window.location.pathname.match(/^\/(?:blanc\/)?(\d+)\/?$/)?.[1];
        }

        function startLoad(url, force = false) {
            const current = roomScope();
            const roomId = url?.searchParams.get('room_id') || current.panelRoomId || routeRoomId();
            if (!/^\d+$/.test(roomId || '')) return null;
            if (url) {
                current.panelRoomId = roomId;
                if (document.body && !reloadButton.isConnected) document.body.append(reloadButton, feedback);
            }

            const known = current.rooms.get(roomId);
            if (!force && known && (known.pending || known.pkg || known.retryAt > Date.now())) return known;

            const csrf = getCsrf();
            const entry = csrf ? { scope: current, pkg: null } : null;
            if (known) {
                known.superseded = true;
                for (const [alias, previous] of current.rooms) {
                    if (previous !== known) continue;
                    if (entry) current.rooms.set(alias, entry);
                    else current.rooms.delete(alias);
                }
            }
            if (!entry) return null;
            current.rooms.set(roomId, entry);
            entry.pending = loadLivePackage(roomId, csrf).then(result => {
                if (!result || entry.superseded || current !== roomScope()) return;
                entry.received = true;
                entry.pkg = result.pkg;
                if (!current.rooms.has(result.canonicalId)) current.rooms.set(result.canonicalId, entry);
            }).catch(error => {
                if (CONFIG.debug) console.warn('[B站表情增强] 直播间表情加载失败', error);
            }).finally(() => {
                entry.pending = null;
                entry.retryAt = Date.now() + 5000;
            });
            return entry;
        }

        function activePackage(entry) {
            return entry && !entry.superseded && entry.scope === roomScope() ? entry.pkg : null;
        }

        async function waitForPackage(entry) {
            if (!entry?.pending) return;
            let timer;
            try {
                await Promise.race([entry.pending, new Promise(resolve => {
                    timer = setTimeout(resolve, panelWaitMs);
                })]);
            } finally {
                clearTimeout(timer);
            }
        }

        function addPackage(json, pkg) {
            const packages = json?.data?.data;
            if (!Array.isArray(packages)) return false;
            const firstEmote = pkg.emoticons[0].emoticon_unique;
            if (packages.some(item => item?.pkg_name === pkg.pkg_name ||
                item?.emoticons?.some(emote => emote?.emoticon_unique === firstEmote))) return false;

            const ids = new Set(packages.map(item => Number(item?.pkg_id)));
            let pkgId = pkg.pkg_id;
            while (ids.has(pkgId)) pkgId--;
            packages.splice(Math.min(3, packages.length), 0, { ...pkg, pkg_id: pkgId });
            return true;
        }

        window.fetch = async function (...args) {
            if (!isEndpoint(args[0], LIVE_EMOTE_API_PATH)) return originalFetch(...args);

            const entry = startLoad(requestUrl(args[0]));
            const response = await originalFetch(...args);
            if (!entry || !response.ok) return response;

            await waitForPackage(entry);
            const pkg = activePackage(entry);
            if (!pkg) return response;

            try {
                const json = await response.clone().json();
                if (!activePackage(entry) || !addPackage(json, pkg)) return response;
                const headers = new Headers(response.headers);
                headers.delete('content-length');
                return new Response(JSON.stringify(json), {
                    status: response.status,
                    statusText: response.statusText,
                    headers
                });
            } catch (error) {
                if (CONFIG.debug) console.warn('[B站表情增强] 直播间 fetch 响应解析失败', error);
                return response;
            }
        };

        if (typeof XMLHttpRequest === 'function') {
            const proto = XMLHttpRequest.prototype;
            const nativeOpen = proto.open;
            const nativeSend = proto.send;
            const nativeAbort = proto.abort;
            const requests = new WeakMap();
            const textCache = new WeakMap();

            proto.open = function (method, url, async) {
                requests.delete(this);
                textCache.delete(this);
                const result = nativeOpen.apply(this, arguments);
                if (String(method).toUpperCase() === 'GET' && isEndpoint(url, LIVE_EMOTE_API_PATH)) {
                    requests.set(this, { url: requestUrl(url), async: async === undefined || Boolean(async) });
                }
                return result;
            };

            proto.send = function (...args) {
                const request = requests.get(this);
                if (!request || this.readyState !== 1) return nativeSend.apply(this, args);
                if (request.waiting) throw new DOMException('The request has already been sent.', 'InvalidStateError');
                if (request.sent) return nativeSend.apply(this, args);

                request.entry = startLoad(request.url);
                request.sent = true;
                if (!request.async || !request.entry?.pending) return nativeSend.apply(this, args);

                // XHR 的响应 getter 是同步的，在发出这条面板请求前给权益加载留出窗口。
                request.waiting = true;
                void waitForPackage(request.entry).then(() => {
                    if (requests.get(this) !== request || this.readyState !== 1) return;
                    request.waiting = false;
                    nativeSend.apply(this, args);
                }).catch(error => {
                    if (CONFIG.debug) console.warn('[B站表情增强] 直播间 XHR 请求失败', error);
                });
            };

            proto.abort = function () {
                requests.delete(this);
                textCache.delete(this);
                return nativeAbort.apply(this, arguments);
            };

            for (const key of ['responseText', 'response']) {
                const descriptor = Object.getOwnPropertyDescriptor(proto, key);
                if (!descriptor?.get || !descriptor.configurable) continue;

                Object.defineProperty(proto, key, {
                    ...descriptor,
                    get() {
                        const original = descriptor.get.call(this);
                        const pkg = activePackage(requests.get(this)?.entry);
                        if (!pkg || this.readyState !== 4 || !isEndpoint(this.responseURL, LIVE_EMOTE_API_PATH)) {
                            return original;
                        }

                        try {
                            if (this.responseType === 'json' && key === 'response') {
                                addPackage(original, pkg);
                            } else if (typeof original === 'string') {
                                const cached = textCache.get(this);
                                if (cached?.original === original && cached.pkg === pkg) return cached.text;

                                const json = JSON.parse(original);
                                const text = addPackage(json, pkg) ? JSON.stringify(json) : original;
                                textCache.set(this, { original, pkg, text });
                                return text;
                            }
                        } catch (error) {
                            if (CONFIG.debug) console.warn('[B站表情增强] 直播间 XHR 响应解析失败', error);
                        }
                        return original;
                    }
                });
            }
        }

        const reloadButton = document.createElement('button');
        reloadButton.type = 'button';
        reloadButton.textContent = '重载本房间充电表情';
        reloadButton.style.cssText = 'position:fixed;right:16px;bottom:78px;z-index:9999;padding:6px 12px;border:1px solid #ccd7de;border-radius:16px;background:#fff;color:#344a55;font:13px/1.5 sans-serif;cursor:pointer';
        const feedback = document.createElement('span');
        feedback.setAttribute('role', 'status');
        feedback.style.cssText = 'position:fixed;right:16px;bottom:114px;z-index:9999;max-width:min(300px,85vw);padding:7px 12px;border-radius:6px;background:#263942;color:white;font:13px/1.5 sans-serif;pointer-events:none';
        feedback.hidden = true;
        let feedbackTimer;
        function notify(message) {
            clearTimeout(feedbackTimer);
            feedback.textContent = message;
            feedback.hidden = false;
            feedbackTimer = setTimeout(() => { feedback.hidden = true; }, 6500);
        }
        reloadButton.addEventListener('click', async () => {
            const current = roomScope();
            if (reloadButton.disabled) return;
            const entry = startLoad(null, true);
            if (!entry) return notify('未取得房间或登录信息，请确认已登录并进入直播间。');
            reloadButton.disabled = true;
            reloadButton.textContent = '正在加载充电表情…';
            try {
                await entry.pending;
                if (current !== roomScope() || entry.superseded) return;
                if (entry.pkg) notify('已加载 ' + entry.pkg.emoticons.length + ' 个充电表情。请关闭并重新打开表情面板。');
                else notify(entry.received ? '本次未解析到充电表情，可以再次重载。' : '本次请求未成功，可以再次重载。');
            } finally {
                if (current === roomScope()) {
                    reloadButton.disabled = false;
                    reloadButton.textContent = '重载本房间充电表情';
                }
            }
        });
        let displayedScope;
        function updateRoom() {
            const current = roomScope();
            if (displayedScope !== current) {
                displayedScope = current;
                reloadButton.disabled = false;
                reloadButton.textContent = '重载本房间充电表情';
                feedback.hidden = true;
            }
            if (document.body && (routeRoomId() || current.panelRoomId)) {
                if (!reloadButton.isConnected) document.body.append(reloadButton, feedback);
            } else {
                reloadButton.remove();
                feedback.remove();
            }
            startLoad();
        }
        updateRoom();
        if (!document.body) document.addEventListener('DOMContentLoaded', updateRoom, { once: true });
        onRouteChange(updateRoom);
    }

    // ================= mid 探测 =================
    function detectMid() {
        const mid1 = window.__INITIAL_STATE__?.upData?.mid;
        if (mid1) return String(mid1);
        if (window.location.hostname === 'space.bilibili.com') {
            const seg = window.location.pathname.split('/')[1];
            if (/^\d+$/.test(seg)) return seg;
        }
        const mid2 = window.__INITIAL_STATE__?.detail?.basic?.uid;
        if (mid2) return String(mid2);
        return null;
    }

    function waitForMid(load, maxChecks) {
        const initial = detectMid();
        if (initial) {
            load(initial);
            return;
        }

        let checks = 0;
        const timer = setInterval(() => {
            const mid = detectMid();
            if (mid || ++checks >= maxChecks) clearInterval(timer);
            if (mid) load(mid);
        }, 100);
    }

    // 从 t.bilibili.com/{动态id} 或 www.bilibili.com/opus/{动态id} 提取作者 mid（异步，需请求 detail 接口）
    async function detectMidFromDynamic() {
        const host = window.location.hostname;
        const path = window.location.pathname;
        const match = host === 't.bilibili.com'
            ? path.match(/^\/(\d+)\/?$/)
            : host === 'www.bilibili.com' ? path.match(/^\/opus\/(\d+)\/?$/) : null;
        if (!match) return null;
        const dynamicId = match[1];
        try {
            const data = await requestJson(`https://api.bilibili.com/x/polymer/web-dynamic/v1/detail?id=${dynamicId}`);
            const mid = data?.item?.modules?.module_author?.mid;
            return mid ? String(mid) : null;
        } catch (e) {
            return null;
        }
    }

    // SPA 路由变化监听：B站视频页/直播间切换时页面不刷新，需重新加载对应UP的表情
    function onRouteChange(cb) {
        const schedule = () => setTimeout(cb, 150);
        const origPush = history.pushState;
        const origReplace = history.replaceState;
        history.pushState = function (...a) { const r = origPush.apply(this, a); schedule(); return r; };
        history.replaceState = function (...a) { const r = origReplace.apply(this, a); schedule(); return r; };
        window.addEventListener('popstate', schedule);
    }

    function boot() {
        const { hostname, pathname } = window.location;
        let lastMid = null;

        if (hostname === 'live.bilibili.com') {
            setupLiveInterceptor();
            return;
        }

        setupCommentInterceptor();
        const load = (mid) => {
            if (!mid || mid === lastMid) return;
            lastMid = mid;
            const pending = loadCommentPackages(mid);
            commentLoad = pending;
            void pending.finally(() => {
                if (commentLoad === pending) commentLoad = null;
            });
        };

        let routeCheck = 0;
        const refresh = () => {
            const check = ++routeCheck;
            const dynamic = hostname === 't.bilibili.com' ||
                (hostname === 'www.bilibili.com' && /^\/opus\/\d+\/?$/.test(window.location.pathname));
            if (dynamic) {
                detectMidFromDynamic().then(mid => {
                    if (check === routeCheck) load(mid);
                });
            } else {
                load(detectMid());
            }
        };

        if (hostname === 'www.bilibili.com' && pathname.startsWith('/video/')) {
            waitForMid(load, 150);
        } else {
            refresh();
        }
        onRouteChange(refresh);
    }

    // 在 document-start 安装拦截器，作者信息稍后就绪时再加载对应表情包。
    boot();
})();
