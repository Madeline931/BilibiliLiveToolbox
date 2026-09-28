// ==UserScript==
// @name         B站 粉丝团表情(UP_系列） + 充电表情（UPOWER_系列)增强
// @version      2.4.0
// @description  动态~详情页~使用粉丝团表情和充电表情，直播间使用充电表情。哦对了,关注犬绒mofu你会一直顺
// @author       大D老师
// @match        https://www.bilibili.com/*
// @match        https://space.bilibili.com/*
// @match        https://live.bilibili.com/*
// @match        https://t.bilibili.com/*
// @run-at       document-start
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

    const originalFetch = window.fetch;
    let cachedPackages = [];      // 评论区注入包
    let livePreloadPkg = null;    // 直播间注入包
    let loadSeq = 0;              // 加载序号，防 SPA 快速切换时的竞态

    const getUrlString = (r) => typeof r === 'string' ? r : (r instanceof Request ? r.url : (r instanceof URL ? r.href : String(r)));
    const getCsrf = () => document.cookie.match(/bili_jct=([^;]+)/)?.[1] || "";

    async function requestJson(url) {
        try {
            const resp = await originalFetch(url, { method: "GET", credentials: "include" });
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
            pkg_id: 1,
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

    async function loadLivePackage(mid) {
        if (!mid) return;
        try {
            const csrf = getCsrf();
            if (!csrf) { if (CONFIG.debug) console.log('[B站表情增强] 直播间：未登录，跳过充电表情'); return; }
            const upowerData = await requestJson(`${UPOWER_API}?csrf=${csrf}&up_mid=${mid}`);
            const parsed = parseUpower(upowerData);
            livePreloadPkg = parsed ? buildLiveUpowerPackage(parsed.rawEmojis, mid, parsed.isLocked) : null;
            if (CONFIG.debug) console.log('[B站表情增强] 直播间充电表情:', livePreloadPkg ? `已加载 ${livePreloadPkg.emoticons.length} 个${parsed.isLocked ? '(未充电,灰化锁定)' : ''}` : '无(该UP可能未开启充电表情)');
        } catch (e) {
            if (CONFIG.debug) console.warn('[B站表情增强] 直播间加载失败:', e);
        }
    }

    // ================= 拦截器1：评论区 panel/web (fetch) =================
    function setupCommentInterceptor() {
        window.fetch = async function (...args) {
            const url = getUrlString(args[0]);
            if (!url.includes(EMOTE_API_PATH)) return originalFetch.apply(this, args);
            try {
                const response = await originalFetch.apply(this, args);
                if (cachedPackages.length === 0) return response;

                const ct = response.headers.get("content-type") || "";
                if (!response.ok || !ct.includes("application/json")) return response;

                const cloned = response.clone();
                let json;
                try { json = await cloned.json(); } catch { return response; }

                if (json?.data?.packages) {
                    // 去掉已存在的（避免重复注入），一次性插到最前面，保持 UP 在前、UPOWER 在后
                    const toInject = cachedPackages.filter(pkg => !json.data.packages.some(p => p.text === pkg.text));
                    if (toInject.length) json.data.packages.unshift(...toInject);
                }

                const modifiedText = JSON.stringify(json);
                const headers = new Headers(response.headers);
                headers.delete("content-length");
                return new Response(modifiedText, { status: response.status, statusText: response.statusText, headers });
            } catch (e) {
                return originalFetch.apply(this, args);
            }
        };
    }

    // ================= 拦截器2：直播间 GetEmoticons (XHR) =================
    function setupLiveInterceptor() {
        if (typeof XMLHttpRequest !== 'function') return;
        const origOpen = XMLHttpRequest.prototype.open;
        const origSend = XMLHttpRequest.prototype.send;

        XMLHttpRequest.prototype.open = function (method, url) {
            this.__emoteUrl = typeof url === 'string' ? url : String(url);
            return origOpen.apply(this, arguments);
        };

        XMLHttpRequest.prototype.send = function (...args) {
            const xhr = this;
            const url = xhr.__emoteUrl;
            if (!url || !url.includes(LIVE_EMOTE_API_PATH)) {
                return origSend.apply(this, args);
            }

            const origOnRSC = xhr.onreadystatechange;
            xhr.onreadystatechange = function () {
                if (xhr.readyState === 4) {
                    try {
                        if (!livePreloadPkg) return;
                        const json = JSON.parse(xhr.responseText);
                        if (!json?.data?.data) return;
                        const hasAlready = json.data.data.some(p => p.pkg_name === livePreloadPkg.pkg_name);
                        if (!hasAlready) {
                            const idx = Math.min(3, json.data.data.length);
                            json.data.data.splice(idx, 0, livePreloadPkg);
                        }
                        const modifiedText = JSON.stringify(json);
                        Object.defineProperty(xhr, 'responseText', { get: () => modifiedText });
                        try { Object.defineProperty(xhr, 'response', { get: () => modifiedText }); } catch (e) { /* response 可能只读 */ }
                    } catch (e) {
                        if (CONFIG.debug) console.warn('[B站表情增强] 直播间响应解析失败', e);
                    }
                }
                if (typeof origOnRSC === 'function') {
                    return origOnRSC.apply(xhr, arguments);
                }
            };

            return origSend.apply(this, args);
        };
    }

    // ================= mid 探测 =================
    function detectMid() {
        const midLive = window.__NEPTUNE_IS_MY_WAIFU__?.roomInfoRes?.data?.room_info?.uid;
        if (midLive) return String(midLive);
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

    function waitLiveMid(cb) {
        let tries = 0;
        const timer = setInterval(() => {
            const m = window.__NEPTUNE_IS_MY_WAIFU__?.roomInfoRes?.data?.room_info?.uid;
            if (m) { clearInterval(timer); cb(String(m)); }
            else if (++tries > 40) clearInterval(timer);
        }, 500);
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

    // 动态首页：每个编辑框独立保存来源，避免不同动态串包。
    function setupFeedEditors() {
        const sources = new WeakMap();
        const packages = new Map();
        let active = null, range = null, revision = 0;
        const host = document.createElement('div');
        host.style.cssText = 'position:fixed;right:24px;bottom:32px;z-index:2147483646';
        const root = host.attachShadow({ mode: 'open' });
        root.innerHTML = `<style>
            :host{font:14px/1.5 sans-serif;color:#222}button,input,select{font:inherit}
            button{cursor:pointer;border:1px solid #ddd;background:white;border-radius:7px;padding:6px 10px}
            #toggle{background:#fb7299;color:white;border:0;box-shadow:0 2px 10px #0002}
            #panel{width:340px;max-width:85vw;background:white;border:1px solid #ddd;border-radius:12px;padding:14px;box-shadow:0 8px 30px #0003;margin-bottom:8px}
            [hidden]{display:none!important}header{display:flex;justify-content:space-between;align-items:center;font-weight:bold}
            input,select{box-sizing:border-box;max-width:100%;border:1px solid #ccc;border-radius:5px;padding:6px}input{width:235px}
            select{width:100%;margin:8px 0}.row{display:flex;gap:5px;margin:8px 0}
            #status,#target{font-size:12px;color:#666;margin:8px 0;overflow-wrap:anywhere}
            #grid{max-height:280px;overflow:auto;display:grid;grid-template-columns:repeat(5,1fr);gap:5px}
            #grid button{padding:3px;font-size:10px;overflow:hidden}img{width:44px;height:44px;object-fit:contain;display:block;margin:auto}
            button:disabled{opacity:.45;cursor:not-allowed}#copy{width:100%;margin-top:8px}
        </style><section id="panel" hidden><header>UP / 充电表情<button id="close" type="button">关闭</button></header>
        <div id="target">先点击评论框或发布动态的输入区域</div>
        <select id="authors" aria-label="当前页面的 UP 主"><option value="">选择页面中的 UP 主</option></select>
        <div class="row"><input id="uid" placeholder="UP 主 UID 或空间网址" aria-label="UP 主 UID 或空间网址"><button id="load" type="button">加载</button></div>
        <div id="status">评论框会尝试识别作者；发布动态时请选择表情来源。</div><div id="grid"></div>
        <input id="copy" readonly hidden aria-label="手动复制表情代码"></section><button id="toggle" type="button">UP/充电表情</button>`;
        document.body.append(host);
        const $ = id => root.getElementById(id);
        const status = message => { $('status').textContent = message; };
        const parseUid = value => {
            const text = String(value || '').trim();
            if (/^\d+$/.test(text)) return text;
            try { const u = new URL(text.startsWith('//') ? 'https:' + text : text);
                return u.hostname === 'space.bilibili.com' ? u.pathname.match(/^\/(\d+)(?:\/|$)/)?.[1] || null : null;
            } catch { return null; }
        };
        function editorIn(path) {
            for (const el of path) {
                if (!(el instanceof Element)) continue;
                if (el instanceof HTMLTextAreaElement && !el.disabled && !el.readOnly) return el;
                if (el.matches('[contenteditable="true"],[contenteditable="plaintext-only"]')) return el;
            }
            return null;
        }
        function cardIn(path) {
            // composedPath 支持新版评论组件的开放 Shadow DOM。
            return path.find(el => el instanceof Element && el.matches('.bili-dyn-list__item,.bili-dyn-item,[data-dynamic-id]'));
        }
        function inferAuthor(card) {
            if (!card) return null;
            const header = card.querySelector('.bili-dyn-title,.bili-dyn-item__header,.bili-dyn-item__avatar');
            const links = (header || card).querySelectorAll('a[href]');
            for (const link of links) {
                if (link.closest('.bili-dyn-item__orig,.bili-dyn-content__orig,.bili-dyn-item__comment')) continue;
                const uid = parseUid(link.href);
                if (uid) return uid;
            }
            return null;
        }
        function listAuthors() {
            const selected = $('authors').value;
            $('authors').replaceChildren(new Option('选择页面中的 UP 主', ''));
            const seen = new Set();
            for (const link of document.querySelectorAll('a[href*="space.bilibili.com/"]')) {
                const uid = parseUid(link.href);
                if (!uid || seen.has(uid)) continue;
                seen.add(uid);
                $('authors').add(new Option((link.textContent.trim() || link.title || 'UP 主') + ' · ' + uid, uid));
            }
            $('authors').value = selected;
        }
        async function getPackages(mid) {
            const existing = packages.get(mid);
            if (existing && Date.now() - existing.time < 60000) return existing.promise;
            const promise = (async () => {
                const csrf = getCsrf();
                const [up, guard, power] = await Promise.all([
                    requestJson(`${UP_EMOTE_API}?business=reply&up_mid=${mid}&build=6501000&mobi_app=android`),
                    queryGuardInfo(mid),
                    csrf ? requestJson(`${UPOWER_API}?csrf=${encodeURIComponent(csrf)}&up_mid=${mid}`) : null
                ]);
                const result = [];
                const upPackage = await buildUpPackage(up, mid, guard);
                if (upPackage) result.push(upPackage);
                const parsed = parseUpower(power);
                if (parsed) {
                    const powerPackage = await buildUpowerPackage(parsed.rawEmojis, mid, parsed.isLocked);
                    if (powerPackage) result.push(powerPackage);
                }
                if (!result.length) packages.delete(mid);
                return result;
            })();
            packages.set(mid, { time: Date.now(), promise });
            try { return await promise; } catch (err) { packages.delete(mid); throw err; }
        }
        function saveRange() {
            if (!active || active instanceof HTMLTextAreaElement) return;
            const sel = active.getRootNode().getSelection?.() || window.getSelection();
            if (sel?.rangeCount && active.contains(sel.getRangeAt(0).commonAncestorContainer)) range = sel.getRangeAt(0).cloneRange();
        }
        function insertEmote(emote) {
            if (!active?.isConnected) { status('原输入框已关闭，请重新点击要使用的输入框。'); return; }
            active.focus();
            if (active instanceof HTMLTextAreaElement) {
                const start = active.selectionStart, end = active.selectionEnd;
                const value = active.value.slice(0, start) + emote.text + active.value.slice(end);
                Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(active, value);
                active.setSelectionRange(start + emote.text.length, start + emote.text.length);
                active.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data: emote.text }));
                status('已插入表情代码，请在输入框中检查后手动发送。');
            } else {
                const sel = active.getRootNode().getSelection?.() || window.getSelection();
                const position = range && active.contains(range.commonAncestorContainer) ? range : document.createRange();
                if (position !== range) { position.selectNodeContents(active); position.collapse(false); }
                sel.removeAllRanges(); sel.addRange(position);
                // 使用编辑命令保留富文本编辑器的 input 事件和撤销记录。
                const ok = document.execCommand('insertText', false, emote.text);
                saveRange();
                if (!ok) {
                    $('copy').hidden = false; $('copy').value = emote.text; $('copy').focus(); $('copy').select();
                    status('此编辑器不接受自动插入，请复制下方代码，粘贴到输入框。');
                } else status('已插入表情代码，请在输入框中检查后手动发送。');
            }
        }
        async function showPackages(mid) {
            const ticket = ++revision;
            $('grid').replaceChildren(); $('copy').hidden = true;
            if (!mid) { status('请选择 UP 主或输入 UID，然后点击加载。'); return; }
            status('正在加载 UID ' + mid + ' 的表情…');
            try {
                const all = await getPackages(mid);
                if (ticket !== revision) return;
                let total = 0, unlocked = 0;
                for (const pkg of all) for (const emote of pkg.emote || []) {
                    total++; if (emote.flags?.unlocked) unlocked++;
                    const button = document.createElement('button'); button.type = 'button';
                    button.disabled = !emote.flags?.unlocked;
                    const label = emote.meta?.alias || emote.text;
                    button.title = pkg.text + '：' + label + (button.disabled ? '（未解锁）' : '');
                    const img = document.createElement('img'); img.src = emote.url; img.alt = label; img.loading = 'lazy';
                    button.append(img, document.createTextNode(label));
                    button.addEventListener('mousedown', e => e.preventDefault());
                    button.addEventListener('click', () => insertEmote(emote));
                    $('grid').append(button);
                }
                status(total ? `${total} 个表情，${unlocked} 个可用。点击插入；发送结果以 B 站权限为准。` : '未获取到表情。请检查登录、UID，或该 UP 是否提供表情；可再次点击加载重试。');
            } catch { if (ticket === revision) status('加载失败，请稍后重试。'); }
        }
        function selectSource(mid) {
            if (!active?.isConnected) { status('请先点击要填写的评论框或发布动态输入框。'); return; }
            sources.set(active, mid); $('uid').value = mid;
            showPackages(mid);
        }
        document.addEventListener('focusin', event => {
            const path = event.composedPath();
            if (path.includes(host)) return;
            const editor = editorIn(path);
            if (!editor || editor === active) return;
            active = editor; range = null; ++revision;
            const card = cardIn(path);
            const mid = sources.get(editor) || inferAuthor(card);
            if (mid) sources.set(editor, mid);
            $('uid').value = mid || '';
            $('target').textContent = card ? '目标：当前动态的评论框（请核对表情来源 UID）' : '目标：当前编辑框；发布动态时请选择表情来源';
            $('grid').replaceChildren(); $('copy').hidden = true;
            status(mid ? '已识别来源 UID ' + mid + '，打开面板即可加载。' : '未自动确定来源，请选择 UP 主或输入其 UID。');
            if (!$('panel').hidden) showPackages(mid);
        }, true);
        document.addEventListener('selectionchange', saveRange, true);
        document.addEventListener('keyup', saveRange, true);
        document.addEventListener('mouseup', saveRange, true);
        $('toggle').addEventListener('mousedown', event => { saveRange(); event.preventDefault(); });
        $('toggle').onclick = () => {
            $('panel').hidden = !$('panel').hidden;
            if (!$('panel').hidden) { listAuthors(); showPackages(active && sources.get(active)); }
        };
        $('close').onclick = () => { $('panel').hidden = true; };
        $('load').onclick = () => {
            const mid = parseUid($('uid').value);
            if (mid) selectSource(mid); else status('请输入纯数字 UID 或 https://space.bilibili.com/UID。');
        };
        $('authors').onchange = () => { if ($('authors').value) selectSource($('authors').value); };
        $('uid').onkeydown = event => { if (event.key === 'Enter') { event.preventDefault(); $('load').click(); } };
        // 独立面板负责首页插入，不复用详情页的全局包或修改发送请求。
    }


    function boot() {
        const host = window.location.hostname;

        if (host === 't.bilibili.com' && !/^\/\d+\/?$/.test(window.location.pathname)) {
            setupFeedEditors();
            return;
        }
        if (host === 'live.bilibili.com') {
            setupLiveInterceptor();
            let lastMid = null;
            const load = (mid) => { if (mid && mid !== lastMid) { lastMid = mid; loadLivePackage(mid); } };
            waitLiveMid(load);
            onRouteChange(() => load(detectMid()));
            return;
        }

        // 动态详情页（含 /opus/{id}）：异步探测作者 mid
        if (host === 't.bilibili.com' || (host === 'www.bilibili.com' && /^\/opus\/\d+\/?$/.test(window.location.pathname))) {
            setupCommentInterceptor();
            let lastMid = null;
            const load = (mid) => { if (mid && mid !== lastMid) { lastMid = mid; loadCommentPackages(mid); } };
            detectMidFromDynamic().then(load);
            onRouteChange(() => detectMidFromDynamic().then(load));
            return;
        }

        setupCommentInterceptor();
        let lastMid = null;
        const load = (mid) => { if (mid && mid !== lastMid) { lastMid = mid; loadCommentPackages(mid); } };

        const mid = detectMid();
        if (mid) {
            load(mid);
        } else if (host === 'www.bilibili.com' && window.location.pathname.startsWith('/video/')) {
            let tries = 0;
            const timer = setInterval(() => {
                const m = detectMid();
                if (m) { clearInterval(timer); load(m); }
                else if (++tries > 30) clearInterval(timer);
            }, 500);
        }

        onRouteChange(() => load(detectMid()));
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', boot);
    } else {
        boot();
    }
})();
