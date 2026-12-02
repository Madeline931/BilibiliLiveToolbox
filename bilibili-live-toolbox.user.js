// ==UserScript==
// @name         B站综合增强控制面板（表情 · 点赞 · 弹幕统计 · 活动提醒）
// @namespace    bilibili.toolbox.scriptcat
// @version      1.0.1
// @description  整合B站粉丝团/充电表情增强、直播自动点赞、弹幕实时统计导出、红包与抽奖活动提醒的统一控制面板（B站粉蓝毛玻璃UI，支持亮/暗主题与参数实时生效）。
// @author       Merged & Redesigned (大D老师 / Yiero / emote-lab)
// @match        https://www.bilibili.com/*
// @match        https://space.bilibili.com/*
// @match        https://live.bilibili.com/*
// @match        https://t.bilibili.com/*
// @icon         https://www.bilibili.com/favicon.ico
// @run-at       document-start
// @early-start
// @grant        unsafeWindow
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_deleteValue
// @grant        GM_addValueChangeListener
// @grant        GM_removeValueChangeListener
// @grant        GM_registerMenuCommand
// @grant        GM_unregisterMenuCommand
// @grant        GM_addStyle
// @license      GPL-3.0
// ==/UserScript==
/* ==UserConfig==
点赞设置:
    autoLikeEnabled:
        title: 启用直播自动点赞
        description: 进入直播间后自动模拟点击点赞按钮
        type: checkbox
        default: true
    likeClickDelayMinRange:
        title: 点赞随机时间延迟 (ms) · 最小值（不低于 500ms）
        description: 每次点赞之间的最小随机间隔
        type: number
        default: 2000
        min: 500
    likeClickDelayMaxRange:
        title: 点赞随机时间延迟 (ms) · 最大值
        description: 每次点赞之间的最大随机间隔
        type: number
        default: 5000
        min: 500
    onlyLikeFollow:
        title: 仅点赞已关注主播
        description: 未关注的主播直播间将自动暂停点赞
        type: checkbox
        default: true
    maxLikeNumber:
        title: 每个主播每天点赞最大数量
        description: 达到上限后次日 0 点自动重置
        type: number
        min: 0
        max: 1000
        default: 330
样式设置:
    showLikeAnimation:
        title: 显示点赞动画
        description: 关闭可隐藏点赞飘心动画以减轻性能占用
        type: checkbox
        default: false
    showLikeCountText:
        title: 显示点赞数量文本
        description: 关闭可隐藏热力值/点赞数滚动文本
        type: checkbox
        default: true
表情增强:
    emoteEnabled:
        title: 启用粉丝团与充电表情增强
        description: 评论区注入 UP 粉丝团/充电表情，直播间注入充电表情
        type: checkbox
        default: true
    hideLocked:
        title: 评论区隐藏无权限表情
        description: 开启后评论区不再展示未解锁的粉丝团表情
        type: checkbox
        default: false
    emoteDebug:
        title: 控制台输出表情调试日志
        description: 在开发者工具中打印表情权限明细与加载日志
        type: checkbox
        default: false
活动提醒:
    eventReminderEnabled:
        title: 启用红包与抽奖提醒
        description: 自动扫描直播间可见的红包、天选和抽奖活动
        type: checkbox
        default: true
    eventFreeOnly:
        title: 仅提醒页面明确标为免费的活动
        description: 过滤掉未标明免费或需付费送礼的活动
        type: checkbox
        default: false
    eventTitleFlash:
        title: 发现新活动时闪烁网页标题
        description: 在标签页标题前缀显示【活动 · 房间号】提醒 15 秒
        type: checkbox
        default: true
面板外观:
    themeMode:
        title: 控制面板主题模式
        description: auto 跟随系统，light 浅色毛玻璃，dark 深色毛玻璃
        type: select
        default: auto
        values: [auto, light, dark]
==/UserConfig== */

(function () {
    'use strict';

    const pageWin = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
    if (pageWin.__BILI_TOOLBOX_BOOTED__) return;
    pageWin.__BILI_TOOLBOX_BOOTED__ = true;

    const HOSTNAME = location.hostname;
    const IS_LIVE_HOST = HOSTNAME === 'live.bilibili.com';
    const IS_TOP_WINDOW = window.self === window.top;
    const LOG_PREFIX = '[B站综合增强面板]';

    // =========================================================================
    // 1. 双向同步配置中心（与脚本猫 ==UserConfig== 共享存储键）
    // =========================================================================
    const CONFIG_SCHEMA = {
        autoLikeEnabled:        { key: '点赞设置.autoLikeEnabled',        type: 'boolean', default: true },
        likeClickDelayMinRange: { key: '点赞设置.likeClickDelayMinRange', type: 'number',  default: 2000, min: 500, max: 600000 },
        likeClickDelayMaxRange: { key: '点赞设置.likeClickDelayMaxRange', type: 'number',  default: 5000, min: 500, max: 600000 },
        onlyLikeFollow:         { key: '点赞设置.onlyLikeFollow',         type: 'boolean', default: true },
        maxLikeNumber:          { key: '点赞设置.maxLikeNumber',          type: 'number',  default: 330,  min: 0,   max: 1000 },
        showLikeAnimation:      { key: '样式设置.showLikeAnimation',      type: 'boolean', default: false },
        showLikeCountText:      { key: '样式设置.showLikeCountText',      type: 'boolean', default: true },
        emoteEnabled:           { key: '表情增强.emoteEnabled',           type: 'boolean', default: true },
        hideLocked:             { key: '表情增强.hideLocked',             type: 'boolean', default: false },
        emoteDebug:             { key: '表情增强.emoteDebug',             type: 'boolean', default: false },
        eventReminderEnabled:   { key: '活动提醒.eventReminderEnabled',   type: 'boolean', default: true },
        eventFreeOnly:          { key: '活动提醒.eventFreeOnly',          type: 'boolean', default: false },
        eventTitleFlash:        { key: '活动提醒.eventTitleFlash',        type: 'boolean', default: true },
        themeMode:              { key: '面板外观.themeMode',              type: 'select',  default: 'auto', values: ['auto', 'light', 'dark'] }
    };

    const gmGet = (key, def) => {
        try { return typeof GM_getValue === 'function' ? GM_getValue(key, def) : def; }
        catch { return def; }
    };
    const gmSet = (key, val) => {
        try { if (typeof GM_setValue === 'function') GM_setValue(key, val); }
        catch { /* ignore */ }
    };
    const gmWatch = (key, cb) => {
        try {
            if (typeof GM_addValueChangeListener === 'function') {
                return GM_addValueChangeListener(key, cb);
            }
        } catch { /* ignore */ }
        return null;
    };

    function sanitizeConfigValue(name, raw) {
        const meta = CONFIG_SCHEMA[name];
        if (!meta) return raw;
        if (meta.type === 'boolean') return Boolean(raw);
        if (meta.type === 'number') {
            let n = Number(raw);
            if (!Number.isFinite(n)) n = meta.default;
            n = Math.round(n);
            if (meta.min !== undefined) n = Math.max(meta.min, n);
            if (meta.max !== undefined) n = Math.min(meta.max, n);
            return n;
        }
        if (meta.type === 'select') {
            return meta.values.includes(raw) ? raw : meta.default;
        }
        return raw;
    }

    const configState = {};
    const configListeners = new Map(); // name -> Set<fn>
    const anyConfigListeners = new Set();

    // 首次迁移旧脚本活动提醒的 localStorage 偏好
    try {
        if (gmGet(CONFIG_SCHEMA.eventFreeOnly.key, undefined) === undefined) {
            const legacyFree = localStorage.getItem('emote-lab:event-free-only');
            if (legacyFree === '1' || legacyFree === '0') {
                gmSet(CONFIG_SCHEMA.eventFreeOnly.key, legacyFree === '1');
            }
        }
    } catch { /* ignore */ }

    for (const [name, meta] of Object.entries(CONFIG_SCHEMA)) {
        configState[name] = sanitizeConfigValue(name, gmGet(meta.key, meta.default));
        gmWatch(meta.key, (_key, _oldVal, newVal) => {
            const next = sanitizeConfigValue(name, newVal === undefined ? meta.default : newVal);
            if (configState[name] === next) return;
            const prev = configState[name];
            configState[name] = next;
            emitConfigChange(name, next, prev);
        });
    }

    function emitConfigChange(name, next, prev) {
        const set = configListeners.get(name);
        if (set) for (const fn of set) { try { fn(next, prev, name); } catch (e) { console.error(LOG_PREFIX, e); } }
        for (const fn of anyConfigListeners) { try { fn(name, next, prev); } catch (e) { console.error(LOG_PREFIX, e); } }
    }

    const Config = {
        get(name) { return configState[name]; },
        set(name, value) {
            const meta = CONFIG_SCHEMA[name];
            if (!meta) return;
            const next = sanitizeConfigValue(name, value);
            const prev = configState[name];
            configState[name] = next;
            gmSet(meta.key, next);
            if (next !== prev) emitConfigChange(name, next, prev);
        },
        on(names, fn) {
            if (names === '*') {
                anyConfigListeners.add(fn);
                return () => anyConfigListeners.delete(fn);
            }
            const list = Array.isArray(names) ? names : [names];
            for (const n of list) {
                if (!configListeners.has(n)) configListeners.set(n, new Set());
                configListeners.get(n).add(fn);
            }
            return () => {
                for (const n of list) configListeners.get(n)?.delete(fn);
            };
        }
    };

    // =========================================================================
    // 2. 通用工具与 SPA 路由监听
    // =========================================================================
    const routeCallbacks = new Set();
    let routeHooked = false;

    function hookRouteChanges() {
        if (routeHooked) return;
        routeHooked = true;
        const notify = () => {
            setTimeout(() => {
                for (const cb of routeCallbacks) {
                    try { cb(); } catch (e) { console.error(LOG_PREFIX, e); }
                }
            }, 150);
        };
        try {
            const hist = pageWin.history;
            const origPush = hist.pushState;
            const origReplace = hist.replaceState;
            hist.pushState = function (...args) {
                const res = origPush.apply(this, args);
                notify();
                return res;
            };
            hist.replaceState = function (...args) {
                const res = origReplace.apply(this, args);
                notify();
                return res;
            };
        } catch { /* ignore */ }
        pageWin.addEventListener('popstate', notify);
    }

    function onRouteChange(cb) {
        hookRouteChanges();
        routeCallbacks.add(cb);
        return () => routeCallbacks.delete(cb);
    }

    function onDomReady(cb) {
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', cb, { once: true });
        } else {
            cb();
        }
    }

    function getLiveRoomId() {
        const m = location.pathname.match(/^\/(?:blanc\/)?(\d+)\/?$/);
        return m ? m[1] : '';
    }

    function isLiveRoomHostFrame() {
        if (!IS_LIVE_HOST) return false;
        if (!IS_TOP_WINDOW) {
            return /^\/blanc\/\d+\/?$/.test(location.pathname);
        }
        // 活动主题直播间外层壳会嵌套 /blanc/ iframe，把控制面板和直播模块让给实际承载聊天区的 iframe
        if (document.querySelector('iframe[src*="/blanc/"]')) return false;
        return Boolean(getLiveRoomId());
    }

    function formatClock(ts) {
        return new Date(ts).toLocaleTimeString('zh-CN', { hour12: false });
    }

    function getTodayDateString(date = new Date()) {
        const pad = (n) => String(n).padStart(2, '0');
        return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
    }

    function randInt(min, max) {
        const lo = Math.min(min, max);
        const hi = Math.max(min, max);
        return Math.floor(Math.random() * (hi - lo + 1) + lo);
    }

    function el(tag, attrs = {}, ...children) {
        const node = document.createElement(tag);
        for (const [k, v] of Object.entries(attrs)) {
            if (v === undefined || v === null || v === false) continue;
            if (k === 'className') node.className = v;
            else if (k === 'dataset' && typeof v === 'object') {
                for (const [dk, dv] of Object.entries(v)) node.dataset[dk] = String(dv);
            } else if (k === 'style' && typeof v === 'string') {
                node.style.cssText = v;
            } else if (k.startsWith('on') && typeof v === 'function') {
                node.addEventListener(k.slice(2).toLowerCase(), v);
            } else if (v === true) {
                node.setAttribute(k, '');
            } else {
                node.setAttribute(k, String(v));
            }
        }
        for (const child of children) {
            if (child === undefined || child === null || child === false) continue;
            node.append(child);
        }
        return node;
    }

    function svgIcon(pathD, size = 16, viewBox = '0 0 24 24') {
        const ns = 'http://www.w3.org/2000/svg';
        const svg = document.createElementNS(ns, 'svg');
        svg.setAttribute('width', String(size));
        svg.setAttribute('height', String(size));
        svg.setAttribute('viewBox', viewBox);
        svg.setAttribute('fill', 'none');
        svg.setAttribute('stroke', 'currentColor');
        svg.setAttribute('stroke-width', '2');
        svg.setAttribute('stroke-linecap', 'round');
        svg.setAttribute('stroke-linejoin', 'round');
        svg.setAttribute('aria-hidden', 'true');
        const paths = Array.isArray(pathD) ? pathD : [pathD];
        for (const d of paths) {
            const p = document.createElementNS(ns, 'path');
            p.setAttribute('d', d);
            svg.appendChild(p);
        }
        return svg;
    }

    const uiSubscribers = new Set();
    let uiRenderQueued = false;
    function notifyUI(reason = 'update') {
        if (uiRenderQueued) return;
        uiRenderQueued = true;
        queueMicrotask(() => {
            uiRenderQueued = false;
            for (const fn of uiSubscribers) {
                try { fn(reason); } catch (e) { console.error(LOG_PREFIX, e); }
            }
        });
    }

    let toastHandler = null;
    function showToast(message, tone = 'info') {
        if (toastHandler) toastHandler(message, tone);
    }

    // =========================================================================
    // 3. 模块一：表情增强（document-start 立即注入拦截器）
    // =========================================================================
    function liveEmojiId(value) {
        return String(value || '').trim().replace(/^upower_(?=\[UPOWER_)/i, '').replace(/^\[(.*)\]$/, '$1');
    }

    function liveEmojiType(value) {
        const id = liveEmojiId(value);
        if (/^room_\d+_\d+$/i.test(id)) return '房间';
        if (/^UPOWER_\d+_.+/i.test(id)) return '充电';
        if (/^UP_\d+_.+/i.test(id)) return '粉丝团';
        if (/^official_\d+(?:_\d+)*$/i.test(id)) return '通用';
        return '';
    }

    function liveEmojiName(value) {
        return liveEmojiId(value).replace(/^(?:UPOWER|UP)_\d+_/i, '').toLowerCase();
    }

    function liveEmojiUrl(value) {
        if (!value) return '';
        try {
            const url = new URL(value, location.href);
            if (['https:', 'http:', 'blob:'].includes(url.protocol)) return url.href;
            if (/^data:image\/(?:png|jpeg|gif|webp);/i.test(url.href)) return url.href;
        } catch {
            return '';
        }
        return '';
    }

    function liveEmojiImageKey(image) {
        if (!/^https?:/.test(image)) return image;
        const url = new URL(image);
        if (/(?:^|\.)hdslb\.com$/i.test(url.hostname)) {
            return 'hdslb.com' + url.pathname.replace(/@[^/]+$/, '');
        }
        return image;
    }

    const EmoteModule = (() => {
        const EMOTE_API_PATH = 'api.bilibili.com/x/emote/user/panel/web';
        const UP_EMOTE_API = 'https://api.bilibili.com/x/emote/live/user/list';
        const UPOWER_API = 'https://api.bilibili.com/x/upowerv2/gw/rights/guide';
        const LIVE_EMOTE_API_PATH = 'api.live.bilibili.com/xlive/web-ucenter/v2/emoticon/GetEmoticons';
        const TIER_NAMES = { 1: '总督', 2: '提督', 3: '舰长', 4: '粉丝勋章' };

        const originalFetch = pageWin.fetch.bind(pageWin);
        const PageHeaders = pageWin.Headers || Headers;
        const PageResponse = pageWin.Response || Response;
        const PageRequest = pageWin.Request || Request;
        const PageDOMException = pageWin.DOMException || DOMException;

        let cachedPackages = [];
        let commentLoad = null;
        let loadSeq = 0;
        let currentCommentMid = null;
        let liveTriggerReload = null;
        let lookupLiveEmoji = () => null;

        const state = {
            mode: IS_LIVE_HOST ? 'live' : 'comment',
            // 评论区状态
            mid: '',
            guard: { privilegeType: 0, medalLevel: 0, source: 'none' },
            upPkgName: '',
            upTotal: 0,
            upUnlocked: 0,
            upowerTotal: 0,
            upowerLocked: true,
            commentStatus: '等待识别 UP 主',
            commentLoading: false,
            commentPreviews: [],
            // 直播间状态
            roomId: '',
            anchorUid: '',
            liveStatus: '等待进入直播间',
            liveLoading: false,
            liveCount: 0,
            liveLocked: true,
            livePreviews: []
        };

        const isDebug = () => Config.get('emoteDebug');
        const isEnabled = () => Config.get('emoteEnabled');
        const isHideLocked = () => Config.get('hideLocked');

        function requestUrl(input) {
            try {
                const raw = (input instanceof PageRequest || input instanceof Request) ? input.url : input;
                return new URL(raw, location.href);
            } catch {
                return null;
            }
        }

        function isEndpoint(input, endpoint) {
            const url = requestUrl(input);
            return !!url && (url.hostname + url.pathname === endpoint);
        }

        const getCsrf = () => document.cookie.match(/bili_jct=([^;]+)/)?.[1] || '';

        async function requestJson(url, signal) {
            try {
                const resp = await originalFetch(url, { method: 'GET', credentials: 'include', signal });
                if (!resp.ok) return null;
                const j = await resp.json();
                return j?.code === 0 ? j.data : null;
            } catch {
                return null;
            }
        }

        async function queryGuardInfo(mid) {
            try {
                const roomData = await requestJson(`https://api.live.bilibili.com/room/v1/Room/get_room_info?uid=${mid}`);
                const roomId = roomData?.room_id;
                if (roomId) {
                    const info = await requestJson(`https://api.live.bilibili.com/xlive/web-room/v1/index/getInfoByUser?room_id=${roomId}`);
                    if (info) {
                        const priv = info.privilegeType ?? 0;
                        const medalLevel = info.fans_medal?.level ?? info.fansMedal?.level ?? 0;
                        if (priv > 0 || medalLevel > 0) {
                            return { privilegeType: priv, medalLevel, source: 'getInfoByUser' };
                        }
                    }
                }
            } catch { /* fallback */ }
            try {
                const wall = await requestJson(`https://api.live.bilibili.com/xlive/web-ucenter/user/MedalWall?up_mid=${mid}&type=0`);
                const entry = (wall?.list || []).find(m => String(m?.medal_info?.target_id) === String(mid));
                if (entry) {
                    return {
                        privilegeType: entry.medal_info.guard_level ?? 0,
                        medalLevel: entry.medal_info.level ?? 0,
                        source: 'MedalWall'
                    };
                }
            } catch { /* ignore */ }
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
            } catch { out = null; }
            bakeCache.set(key, out);
            return out;
        }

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
                    } catch { /* fallback */ }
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

            const totalCount = emote.length;
            const unlockedCount = emote.filter(item => item.flags.unlocked).length;
            if (isHideLocked()) emote = emote.filter(item => item.flags.unlocked === true);

            if (isDebug() && rows.length) {
                console.log(`[B站表情增强] ${data.panel_desc || 'UP表情'} | 你的身份: ${userTierName}(${guard.privilegeType}) 勋章Lv${guard.medalLevel} | 来源:${guard.source}`);
                console.table(rows);
            }

            state.upPkgName = data.panel_desc || 'UP主表情';
            state.upTotal = totalCount;
            state.upUnlocked = unlockedCount;

            if (!emote.length) return null;

            return {
                attr: 2, flags: { added: true, preview: true }, id: data.id || 1, label: null,
                meta: { size: 1, item_id: 0 }, mtime: timestamp,
                package_sub_title: `你的身份: ${userTierName}${guard.medalLevel ? ` · 勋章Lv${guard.medalLevel}` : ''}`,
                ref_mid: 0, resource_type: 0, text: data.panel_desc || 'UP主表情', type: 1,
                url: data.url || (emote[0] ? emote[0].url : ''),
                emote
            };
        }

        async function buildUpowerPackage(rawEmojis, mid, isLocked) {
            if (!Array.isArray(rawEmojis) || rawEmojis.length === 0) return null;
            const timestamp = Math.floor(Date.now() / 1000);

            const emote = await Promise.all(rawEmojis.map(async (item) => {
                let url = item.icon;
                if (isLocked) {
                    try {
                        const baked = await bakeMark(item.icon, { locked: true, label: '充电' });
                        if (baked) url = baked;
                    } catch { /* fallback */ }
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

            if (isDebug()) {
                console.log(`[B站表情增强] 充电表情 | ${isLocked ? '未充电(锁定)' : '已充电(可用)'} | ${rawEmojis.length} 个`);
            }

            state.upowerTotal = rawEmojis.length;
            state.upowerLocked = isLocked;

            return {
                attr: 2, flags: { added: true, preview: true }, id: 2, label: null,
                meta: { size: 1, item_id: 0 }, mtime: timestamp, package_sub_title: '',
                ref_mid: 0, resource_type: 0, text: '充电表情', type: 1, url: rawEmojis[0].icon,
                emote
            };
        }

        function parseUpower(data) {
            if (!data?.rights) return null;
            let isLocked = true, rawEmojis = [];
            for (const right of data.rights) {
                for (const item of (right.right_list || [])) {
                    if (item.right_type === 'medal') { if (isLocked) isLocked = !!item.locked; }
                    else if (item.right_type === 'emote') rawEmojis = item.list || [];
                }
            }
            return { rawEmojis, isLocked };
        }

        function buildLiveUpowerPackage(rawEmojis, mid, isLocked) {
            if (!Array.isArray(rawEmojis) || rawEmojis.length === 0) return null;
            return {
                current_cover: rawEmojis[0].icon,
                pkg_descript: '充电表情',
                pkg_name: '充电表情',
                pkg_perm: 1,
                pkg_type: 5,
                pkg_id: 2_000_000_000,
                unlock_identity: 0,
                unlock_need_gift: 0,
                top_show: { top_left: { image: '', text: '' }, top_right: { image: '', text: '' } },
                emoticons: rawEmojis.map(item => ({
                    bulge_display: 1,
                    descript: item.name,
                    emoji: item.name,
                    emoticon_unique: `upower_[UPOWER_${mid}_${item.name}]`,
                    emoticon_value_type: 1,
                    identity: 99,
                    in_player_area: 1,
                    perm: isLocked ? 0 : 1,
                    url: item.icon,
                    is_dynamic: 0,
                    width: 162, height: 162,
                    unlock_need_gift: 0,
                    unlock_need_level: 0,
                    unlock_show_color: '',
                    unlock_show_image: '',
                    unlock_show_text: '',
                    emoticon_id: item.id
                })),
                recently_used_emoticons: []
            };
        }

        async function loadCommentPackages(mid) {
            if (!mid) return;
            const seq = ++loadSeq;
            currentCommentMid = mid;
            cachedPackages = [];
            state.mid = mid;
            state.commentLoading = true;
            state.commentStatus = '正在加载 UP 表情与权限…';
            state.upPkgName = '';
            state.upTotal = 0;
            state.upUnlocked = 0;
            state.upowerTotal = 0;
            state.upowerLocked = true;
            state.commentPreviews = [];
            notifyUI('emote');

            try {
                const csrf = getCsrf();
                const [upData, guard, upowerData] = await Promise.all([
                    requestJson(`${UP_EMOTE_API}?business=reply&up_mid=${mid}&build=6501000&mobi_app=android`),
                    queryGuardInfo(mid),
                    csrf ? requestJson(`${UPOWER_API}?csrf=${csrf}&up_mid=${mid}`) : Promise.resolve(null)
                ]);

                if (seq !== loadSeq) return;
                state.guard = guard;

                const upPkg = await buildUpPackage(upData, mid, guard);

                let upowerPkg = null;
                if (upowerData) {
                    const parsed = parseUpower(upowerData);
                    if (parsed) upowerPkg = await buildUpowerPackage(parsed.rawEmojis, mid, parsed.isLocked);
                }

                if (seq !== loadSeq) return;

                cachedPackages = [upPkg, upowerPkg].filter(Boolean);
                const previews = [];
                for (const pkg of cachedPackages) {
                    for (const em of (pkg.emote || []).slice(0, 6)) {
                        if (previews.length < 10) {
                            previews.push({ name: em.meta?.alias || em.text, url: em.url, unlocked: !!em.flags?.unlocked });
                        }
                    }
                }
                state.commentPreviews = previews;
                state.commentStatus = cachedPackages.length
                    ? `已准备 ${cachedPackages.map(p => p.text).join(' + ')}`
                    : '当前 UP 暂无可注入的粉丝团/充电表情';
                if (isDebug()) console.log('[B站表情增强] 评论区包:', cachedPackages.map(p => p.text));
            } catch (e) {
                if (seq === loadSeq) state.commentStatus = '加载失败，请重试';
                if (isDebug()) console.warn('[B站表情增强] 评论区加载失败:', e);
            } finally {
                if (seq === loadSeq) {
                    state.commentLoading = false;
                    notifyUI('emote');
                }
            }
        }

        async function loadLivePackage(roomId, csrf) {
            const signal = typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(4500) : undefined;
            const initialRoom = pageWin.__NEPTUNE_IS_MY_WAIFU__?.roomInfoRes?.data?.room_info;
            const matchesRoom = [initialRoom?.room_id, initialRoom?.short_id].some(id => String(id) === roomId);
            const room = matchesRoom && initialRoom.uid
                ? initialRoom
                : await requestJson(`https://api.live.bilibili.com/room/v1/Room/room_init?id=${roomId}`, signal);

            if (!room?.uid) {
                if (isDebug()) console.warn('[B站表情增强] 直播间：未取得主播 UID', roomId);
                return null;
            }

            state.anchorUid = String(room.uid);
            const data = await requestJson(`${UPOWER_API}?csrf=${encodeURIComponent(csrf)}&up_mid=${room.uid}`, signal);
            if (!data) {
                if (isDebug()) console.warn('[B站表情增强] 直播间：充电权益接口获取失败', roomId);
                return null;
            }

            const parsed = parseUpower(data);
            const pkg = parsed && buildLiveUpowerPackage(parsed.rawEmojis, room.uid, parsed.isLocked);
            if (isDebug()) {
                console.log('[B站表情增强] 直播间充电表情:', pkg ? `已加载 ${pkg.emoticons.length} 个` : '权益接口未返回充电表情');
            }
            return {
                canonicalId: String(room.room_id || roomId),
                uid: String(room.uid),
                isLocked: parsed ? parsed.isLocked : true,
                pkg
            };
        }

        function setupCommentInterceptor() {
            pageWin.fetch = async function (...args) {
                const response = await originalFetch(...args);
                if (!isEnabled() || !isEndpoint(args[0], EMOTE_API_PATH)) return response;

                const contentType = response.headers.get('content-type') || '';
                if (!response.ok || !contentType.includes('application/json')) return response;

                const seq = loadSeq;
                const pending = commentLoad;
                if (pending) {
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
                    const headers = new PageHeaders(response.headers);
                    headers.delete('content-length');
                    return new PageResponse(JSON.stringify(json), {
                        status: response.status,
                        statusText: response.statusText,
                        headers
                    });
                } catch {
                    return response;
                }
            };
        }

        function setupLiveInterceptor() {
            const panelWaitMs = 2000;
            let scope;

            function roomScope() {
                const { pathname } = location;
                if (scope?.pathname !== pathname) {
                    scope = { pathname, rooms: new Map(), byId: new Map(), byImage: new Map(), byName: new Map() };
                }
                return scope;
            }

            const nativeTypes = new Map([
                ['官方表情', '通用'], ['默认表情', '通用'], ['通用表情', '通用'],
                ['房间表情', '房间'], ['粉丝团表情', '粉丝团'], ['充电表情', '充电']
            ]);

            function rememberLiveEmojis(packages, current) {
                if (current !== roomScope() || !Array.isArray(packages)) return;
                for (const pkg of packages) {
                    if (!Array.isArray(pkg?.emoticons)) continue;
                    const packageType = nativeTypes.get(String(pkg.pkg_name || '').trim()) || '';
                    for (const item of pkg.emoticons) {
                        const id = liveEmojiId(item?.emoticon_unique);
                        const name = String(item?.emoji || item?.descript || id).trim();
                        if (!id || !name) continue;
                        const image = liveEmojiUrl(item.url);
                        const candidate = { id, name, image, type: liveEmojiType(id) || packageType };
                        current.byId.set(id.toLowerCase(), candidate);
                        if (image) {
                            const imageKey = liveEmojiImageKey(image);
                            if (!current.byImage.has(imageKey) || current.byImage.get(imageKey)?.id === id) {
                                current.byImage.set(imageKey, candidate);
                            } else {
                                current.byImage.set(imageKey, null);
                            }
                        }

                        const nameKey = liveEmojiName(name);
                        if (!current.byName.has(nameKey) || current.byName.get(nameKey)?.id === id) {
                            current.byName.set(nameKey, candidate);
                        } else {
                            current.byName.set(nameKey, null);
                        }
                    }
                }
            }

            lookupLiveEmoji = ({ id, name, image }) => {
                const current = roomScope();
                if (id) return current.byId.get(liveEmojiId(id).toLowerCase());
                if (image) return current.byImage.get(liveEmojiImageKey(image));
                return current.byName.get(liveEmojiName(name));
            };

            function startLoad(url, force = false) {
                const current = roomScope();
                const roomId = url?.searchParams.get('room_id') || current.panelRoomId || getLiveRoomId();
                if (!/^\d+$/.test(roomId || '')) return null;
                state.roomId = roomId;
                if (url) current.panelRoomId = roomId;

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
                if (!entry) {
                    state.liveStatus = '未检测到登录 Cookie (bili_jct)，请先登录';
                    state.liveLoading = false;
                    notifyUI('emote');
                    return null;
                }

                current.rooms.set(roomId, entry);
                state.liveLoading = true;
                state.liveStatus = '正在获取主播充电表情…';
                notifyUI('emote');

                entry.pending = loadLivePackage(roomId, csrf).then(result => {
                    if (!result || entry.superseded || current !== roomScope()) return;
                    entry.received = true;
                    entry.pkg = result.pkg;
                    entry.isLocked = result.isLocked;
                    if (!current.rooms.has(result.canonicalId)) current.rooms.set(result.canonicalId, entry);
                    if (result.pkg) {
                        rememberLiveEmojis([result.pkg], current);
                        state.liveCount = result.pkg.emoticons.length;
                        state.liveLocked = result.isLocked;
                        state.livePreviews = result.pkg.emoticons.slice(0, 10).map(e => ({
                            name: e.emoji,
                            url: e.url,
                            unlocked: e.perm === 1
                        }));
                        state.liveStatus = `已注入 ${result.pkg.emoticons.length} 个充电表情（${result.isLocked ? '未充电·预览' : '已充电·可用'}）`;
                    } else {
                        state.liveCount = 0;
                        state.livePreviews = [];
                        state.liveStatus = '该主播未配置充电表情或接口未返回';
                    }
                }).catch(error => {
                    if (!entry.superseded && current === roomScope()) {
                        state.liveStatus = '充电表情请求失败，可点击重载';
                    }
                    if (isDebug()) console.warn('[B站表情增强] 直播间表情加载失败', error);
                }).finally(() => {
                    entry.pending = null;
                    entry.retryAt = Date.now() + 5000;
                    if (!entry.superseded && current === roomScope()) {
                        state.liveLoading = false;
                        if (!entry.received && !entry.pkg) {
                            state.liveStatus = '本次未获取到充电表情，可尝试重载';
                        }
                        notifyUI('emote');
                    }
                });
                return entry;
            }

            function activePackage(entry) {
                return isEnabled() && entry && !entry.superseded && entry.scope === roomScope() ? entry.pkg : null;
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

            pageWin.fetch = async function (...args) {
                if (!isEndpoint(args[0], LIVE_EMOTE_API_PATH)) return originalFetch(...args);

                const current = roomScope();
                const entry = isEnabled() ? startLoad(requestUrl(args[0])) : null;
                const response = await originalFetch(...args);
                if (!response.ok) return response;

                await waitForPackage(entry);
                try {
                    const json = await response.clone().json();
                    rememberLiveEmojis(json?.data?.data, current);
                    const pkg = activePackage(entry);
                    if (!pkg || !addPackage(json, pkg)) return response;
                    const headers = new PageHeaders(response.headers);
                    headers.delete('content-length');
                    return new PageResponse(JSON.stringify(json), {
                        status: response.status,
                        statusText: response.statusText,
                        headers
                    });
                } catch (error) {
                    if (isDebug()) console.warn('[B站表情增强] 直播间 fetch 响应解析失败', error);
                    return response;
                }
            };

            const PageXHR = pageWin.XMLHttpRequest;
            if (typeof PageXHR === 'function') {
                const proto = PageXHR.prototype;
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
                        requests.set(this, {
                            url: requestUrl(url),
                            scope: roomScope(),
                            async: async === undefined || Boolean(async)
                        });
                    }
                    return result;
                };

                proto.send = function (...args) {
                    const request = requests.get(this);
                    if (!request || !isEnabled() || this.readyState !== 1) return nativeSend.apply(this, args);
                    if (request.waiting) throw new PageDOMException('The request has already been sent.', 'InvalidStateError');
                    if (request.sent) return nativeSend.apply(this, args);

                    request.entry = startLoad(request.url);
                    request.sent = true;
                    if (!request.async || !request.entry?.pending) return nativeSend.apply(this, args);

                    request.waiting = true;
                    void waitForPackage(request.entry).then(() => {
                        if (requests.get(this) !== request || this.readyState !== 1) return;
                        request.waiting = false;
                        nativeSend.apply(this, args);
                    }).catch(error => {
                        if (isDebug()) console.warn('[B站表情增强] 直播间 XHR 请求失败', error);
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
                            const request = requests.get(this);
                            if (!request || this.readyState !== 4 || !isEndpoint(this.responseURL, LIVE_EMOTE_API_PATH)) {
                                return original;
                            }
                            const pkg = activePackage(request.entry);

                            try {
                                if (this.responseType === 'json' && key === 'response') {
                                    if (!request.indexed) {
                                        rememberLiveEmojis(original?.data?.data, request.scope);
                                        request.indexed = true;
                                    }
                                    if (pkg) addPackage(original, pkg);
                                } else if (typeof original === 'string') {
                                    const cached = textCache.get(this);
                                    if (cached?.original === original && cached.pkg === pkg) return cached.text;

                                    const json = JSON.parse(original);
                                    if (!request.indexed) {
                                        rememberLiveEmojis(json?.data?.data, request.scope);
                                        request.indexed = true;
                                    }
                                    const text = pkg && addPackage(json, pkg) ? JSON.stringify(json) : original;
                                    textCache.set(this, { original, pkg, text });
                                    return text;
                                }
                            } catch (error) {
                                if (isDebug()) console.warn('[B站表情增强] 直播间 XHR 响应解析失败', error);
                            }
                            return original;
                        }
                    });
                }
            }

            liveTriggerReload = async () => {
                const current = roomScope();
                const entry = startLoad(null, true);
                if (!entry) {
                    showToast('未取得房间或登录信息，请确认已登录并进入直播间', 'warn');
                    return;
                }
                try {
                    await entry.pending;
                    if (current !== roomScope() || entry.superseded) return;
                    if (entry.pkg) {
                        showToast(`已加载 ${entry.pkg.emoticons.length} 个充电表情，关闭并重开表情面板生效`, 'success');
                    } else {
                        showToast(entry.received ? '未解析到充电表情，该主播可能未配置' : '请求未成功，请稍后再试', 'warn');
                    }
                } catch {
                    showToast('充电表情重载失败', 'error');
                }
            };

            const syncRoom = () => {
                const id = getLiveRoomId();
                if (id !== state.roomId) {
                    state.roomId = id;
                    state.anchorUid = '';
                    state.liveCount = 0;
                    state.livePreviews = [];
                    state.liveStatus = id ? '准备加载充电表情…' : '等待进入数字直播间';
                    notifyUI('emote');
                }
                if (id && isEnabled()) startLoad();
            };

            syncRoom();
            onDomReady(syncRoom);
            onRouteChange(syncRoom);
        }

        function detectMid() {
            const mid1 = pageWin.__INITIAL_STATE__?.upData?.mid;
            if (mid1) return String(mid1);
            if (HOSTNAME === 'space.bilibili.com') {
                const seg = location.pathname.split('/')[1];
                if (/^\d+$/.test(seg)) return seg;
            }
            const mid2 = pageWin.__INITIAL_STATE__?.detail?.basic?.uid;
            if (mid2) return String(mid2);
            return null;
        }

        function waitForMid(load, maxChecks) {
            const initial = detectMid();
            if (initial) { load(initial); return; }
            let checks = 0;
            const timer = setInterval(() => {
                const mid = detectMid();
                if (mid || ++checks >= maxChecks) clearInterval(timer);
                if (mid) load(mid);
            }, 100);
        }

        async function detectMidFromDynamic() {
            const path = location.pathname;
            const match = HOSTNAME === 't.bilibili.com'
                ? path.match(/^\/(\d+)\/?$/)
                : HOSTNAME === 'www.bilibili.com' ? path.match(/^\/opus\/(\d+)\/?$/) : null;
            if (!match) return null;
            try {
                const data = await requestJson(`https://api.bilibili.com/x/polymer/web-dynamic/v1/detail?id=${match[1]}`);
                const mid = data?.item?.modules?.module_author?.mid;
                return mid ? String(mid) : null;
            } catch {
                return null;
            }
        }

        let triggerCommentRefresh = null;

        function boot() {
            if (IS_LIVE_HOST) {
                setupLiveInterceptor();
                Config.on('emoteEnabled', (enabled) => {
                    if (enabled && liveTriggerReload) void liveTriggerReload();
                    else notifyUI('emote');
                });
                return;
            }

            if (!IS_TOP_WINDOW) return;

            setupCommentInterceptor();
            let lastMid = null;
            const load = (mid, force = false) => {
                if (!mid || (!force && mid === lastMid)) return;
                lastMid = mid;
                if (!isEnabled()) {
                    state.mid = mid;
                    state.commentStatus = '表情增强已暂停';
                    notifyUI('emote');
                    return;
                }
                const pending = loadCommentPackages(mid);
                commentLoad = pending;
                void pending.finally(() => {
                    if (commentLoad === pending) commentLoad = null;
                });
            };

            let routeCheck = 0;
            const refresh = (force = false) => {
                const check = ++routeCheck;
                const dynamic = HOSTNAME === 't.bilibili.com' ||
                    (HOSTNAME === 'www.bilibili.com' && /^\/opus\/\d+\/?$/.test(location.pathname));
                if (dynamic) {
                    detectMidFromDynamic().then(mid => {
                        if (check === routeCheck) load(mid, force);
                    });
                } else {
                    load(detectMid(), force);
                }
            };

            triggerCommentRefresh = () => {
                refresh(true);
                showToast('正在重新加载当前页面 UP 表情，请重开评论区表情面板', 'info');
            };

            if (HOSTNAME === 'www.bilibili.com' && location.pathname.startsWith('/video/')) {
                waitForMid(mid => load(mid), 150);
            } else {
                refresh();
            }
            onRouteChange(() => refresh(false));

            Config.on(['hideLocked', 'emoteEnabled'], () => {
                if (currentCommentMid) {
                    load(currentCommentMid, true);
                } else {
                    notifyUI('emote');
                }
            });
        }

        boot();

        return {
            getState: () => ({ ...state, tierName: TIER_NAMES[state.guard.privilegeType] || '无' }),
            lookupLiveEmoji: (emoji) => lookupLiveEmoji(emoji),
            reload: async () => {
                if (IS_LIVE_HOST) {
                    if (liveTriggerReload) await liveTriggerReload();
                } else if (triggerCommentRefresh) {
                    triggerCommentRefresh();
                }
            }
        };
    })();

    // =========================================================================
    // 4. 模块二：直播自动点赞（支持实时参数生效与暂停/继续）
    // =========================================================================
    const AutoLikeModule = (() => {
        const COUNTER_KEY = 'maxLikeCounter';
        const PROP_SELECTORS = [
            '.danmakuPreference',
            '.effectBlock',
            '.blockSetting',
            '.emoticons',
            '.superChat.common-popup-wrap',
            '.chat-input-focus',
            '.medal',
            '.medalAb',
            '.gift-panel-box[style=""]'
        ];

        let styleEl = null;
        let session = null;
        let active = false;
        let syncTimer = null;

        const state = {
            roomId: '',
            phase: 'idle', // idle | waiting | paused | running | deferred | limit | error
            statusText: '等待进入直播间',
            roomCount: 0,
            totalCount: 0,
            date: getTodayDateString()
        };

        function readCounter(now = new Date()) {
            const date = getTodayDateString(now);
            const stored = gmGet(COUNTER_KEY, { date: '', total: 0, room: {} });
            if (stored && stored.date === date && stored.room && typeof stored.room === 'object') {
                return { date, total: Number(stored.total) || 0, room: { ...stored.room } };
            }
            return { date, total: 0, room: {} };
        }

        function saveCounter(counter) {
            gmSet(COUNTER_KEY, counter);
        }

        function syncCounterSnapshot(roomId = state.roomId) {
            const counter = readCounter();
            state.date = counter.date;
            state.totalCount = counter.total;
            state.roomCount = roomId ? (counter.room[String(roomId)] || 0) : 0;
        }

        function applyLikeStyles() {
            const cssParts = [];
            if (!Config.get('showLikeAnimation')) {
                cssParts.push('[id^="like-animation"] { display: none !important; }');
            }
            if (!Config.get('showLikeCountText')) {
                cssParts.push('.heat-index-scroll-wrapper { display: none !important; }');
            }
            const css = cssParts.join('\n');
            if (!styleEl || !styleEl.isConnected) {
                styleEl = document.getElementById('bili-toolbox-like-style');
                if (!styleEl) {
                    styleEl = document.createElement('style');
                    styleEl.id = 'bili-toolbox-like-style';
                    (document.head || document.documentElement).appendChild(styleEl);
                }
            }
            styleEl.textContent = css;
        }

        function simulateClick(target) {
            const eventInit = {
                bubbles: true,
                cancelable: true,
                clientX: 0,
                clientY: 0,
                button: 0,
                shiftKey: false,
                ctrlKey: false,
                altKey: false,
                metaKey: false,
                detail: 1
            };
            const focusable = ['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON', 'A'];
            if (focusable.includes(target.tagName) || target.getAttribute('tabindex') !== null) {
                target.focus();
            }
            target.dispatchEvent(new MouseEvent('mousedown', eventInit));
            target.dispatchEvent(new MouseEvent('click', eventInit));
            target.dispatchEvent(new MouseEvent('mouseup', eventInit));
        }

        const withCounterLock = (action) => {
            if (typeof navigator.locks?.request === 'function') {
                try {
                    return navigator.locks.request('bilibili-live-auto-like:daily-counter', action)
                        .catch((err) => {
                            if (err?.name === 'SecurityError' || err?.name === 'NotSupportedError') {
                                return Promise.resolve().then(action);
                            }
                            throw err;
                        });
                } catch {
                    return Promise.resolve().then(action);
                }
            }
            return Promise.resolve().then(action);
        };

        function createSession(likeButton, roomId, container) {
            const roomKey = String(roomId);
            let timer = null;
            let generation = 0;
            let stopped = false;

            const getDelay = () => {
                const min = Math.max(500, Config.get('likeClickDelayMinRange'));
                const max = Math.max(min, Config.get('likeClickDelayMaxRange'));
                return randInt(min, max);
            };

            const schedule = (delay) => {
                clearTimeout(timer);
                if (stopped) return;
                const activeGen = generation;
                timer = setTimeout(() => runTick(activeGen), delay);
            };

            const likeNext = (activeGen) => {
                if (stopped || activeGen !== generation || getLiveRoomId() !== roomKey || !likeButton.isConnected) return;

                const now = new Date();
                const counter = readCounter(now);
                state.date = counter.date;
                state.totalCount = counter.total;
                state.roomCount = counter.room[roomKey] || 0;

                if (!Config.get('autoLikeEnabled')) {
                    state.phase = 'paused';
                    state.statusText = '自动点赞已手动暂停';
                    notifyUI('like');
                    return;
                }

                const maxLimit = Config.get('maxLikeNumber');
                if (state.roomCount >= maxLimit) {
                    state.phase = 'limit';
                    state.statusText = `已达本房间今日上限（${state.roomCount} / ${maxLimit}）`;
                    notifyUI('like');
                    const nextMidnight = new Date(now);
                    nextMidnight.setHours(24, 0, 0, 0);
                    schedule(Math.max(1000, nextMidnight.getTime() - Date.now()));
                    return;
                }

                const visiblePanel = PROP_SELECTORS.some((selector) => {
                    const panel = container.querySelector(selector);
                    return panel && panel.getClientRects().length > 0 && getComputedStyle(panel).visibility === 'visible';
                });

                if (!visiblePanel) {
                    simulateClick(likeButton);
                    counter.room[roomKey] = state.roomCount + 1;
                    counter.total += 1;
                    saveCounter(counter);
                    state.roomCount = counter.room[roomKey];
                    state.totalCount = counter.total;
                    state.phase = 'running';
                    state.statusText = `运行中 · 本房间今日已赞 ${state.roomCount} 次`;
                } else {
                    state.phase = 'deferred';
                    state.statusText = '聊天区有交互弹窗，暂缓点赞';
                }
                notifyUI('like');
                schedule(getDelay());
            };

            const runTick = (activeGen) => withCounterLock(() => likeNext(activeGen)).catch((error) => {
                if (stopped || activeGen !== generation) return;
                state.phase = 'error';
                state.statusText = `执行异常：${String(error?.message || error)}`;
                console.error(LOG_PREFIX, state.statusText);
                notifyUI('like');
                schedule(Math.max(Config.get('likeClickDelayMaxRange'), 5000));
            });

            const kick = () => {
                if (stopped) return;
                generation++;
                clearTimeout(timer);
                void runTick(generation);
            };

            const resetToday = async () => {
                if (stopped || getLiveRoomId() !== roomKey) return false;
                await withCounterLock(() => {
                    if (stopped || getLiveRoomId() !== roomKey) return;
                    const counter = readCounter(new Date());
                    const oldCount = counter.room[roomKey] || 0;
                    counter.total = Math.max(0, counter.total - oldCount);
                    counter.room[roomKey] = 0;
                    saveCounter(counter);
                    state.date = counter.date;
                    state.roomCount = 0;
                    state.totalCount = counter.total;
                    generation++;
                    clearTimeout(timer);
                    if (Config.get('autoLikeEnabled')) {
                        state.phase = 'running';
                        state.statusText = '已重置本房计数，准备继续点赞';
                        schedule(getDelay());
                    } else {
                        state.phase = 'paused';
                        state.statusText = '已重置本房计数（当前已暂停）';
                    }
                    notifyUI('like');
                });
                return true;
            };

            kick();

            return {
                roomId: roomKey,
                likeBtn: likeButton,
                container,
                kick,
                resetToday,
                stop() {
                    stopped = true;
                    generation++;
                    clearTimeout(timer);
                }
            };
        }

        function syncRoom() {
            if (!active || !isLiveRoomHostFrame()) {
                if (session) { session.stop(); session = null; }
                return;
            }
            const roomId = getLiveRoomId();
            state.roomId = roomId;
            syncCounterSnapshot(roomId);
            applyLikeStyles();

            const likeBtn = document.querySelector('.like-btn');
            const container = document.querySelector('#chat-control-panel-vm');
            const enabled = Config.get('autoLikeEnabled');
            const onlyFollow = Config.get('onlyLikeFollow');

            let waiting = '';
            let waitPhase = 'waiting';
            if (!roomId) {
                waiting = '等待进入数字直播间';
            } else if (!enabled) {
                waiting = '自动点赞已手动暂停';
                waitPhase = 'paused';
            } else if (!likeBtn) {
                waiting = '等待页面加载点赞按钮…';
            } else if (!container) {
                waiting = '等待页面加载聊天控制栏…';
            } else if (onlyFollow && document.querySelector('.not-yet-follow')) {
                waiting = '仅点赞已关注主播，当前未关注已暂停';
                waitPhase = 'paused';
            }

            if (session && !waiting && session.roomId === roomId &&
                session.likeBtn === likeBtn && session.container === container) {
                return;
            }

            if (session) {
                session.stop();
                session = null;
            }

            if (waiting) {
                state.phase = waitPhase;
                state.statusText = waiting;
                notifyUI('like');
                return;
            }

            session = createSession(likeBtn, roomId, container);
        }

        function start() {
            if (active) return;
            active = true;
            applyLikeStyles();
            syncRoom();
            syncTimer = setInterval(syncRoom, 1500);

            Config.on(['showLikeAnimation', 'showLikeCountText'], applyLikeStyles);
            Config.on(['autoLikeEnabled', 'onlyLikeFollow'], () => {
                syncRoom();
                if (session) session.kick();
            });
            Config.on(['likeClickDelayMinRange', 'likeClickDelayMaxRange', 'maxLikeNumber'], () => {
                if (session) session.kick();
                else syncRoom();
            });
            gmWatch(COUNTER_KEY, () => {
                syncCounterSnapshot();
                notifyUI('like');
            });
        }

        async function resetCurrentRoom() {
            if (session) {
                const ok = await session.resetToday();
                if (ok) showToast('已重置本房间今日点赞计数', 'success');
                return;
            }
            const roomId = getLiveRoomId();
            if (!roomId) {
                showToast('当前不在有效直播间内', 'warn');
                return;
            }
            await withCounterLock(() => {
                const counter = readCounter(new Date());
                const oldCount = counter.room[roomId] || 0;
                counter.total = Math.max(0, counter.total - oldCount);
                counter.room[roomId] = 0;
                saveCounter(counter);
                syncCounterSnapshot(roomId);
                notifyUI('like');
            });
            showToast('已重置本房间今日点赞计数', 'success');
        }

        return {
            start,
            syncRoom,
            resetCurrentRoom,
            getState: () => ({ ...state })
        };
    })();

    // =========================================================================
    // 5. 模块三：直播弹幕统计（含口令分类、表情排行、搜索、CSV导出）
    // =========================================================================
    const ChatStatsModule = (() => {
        const LIST_SEL = '#chat-items, #chat-history-list, .chat-history-list';
        const ROW_SEL = '.chat-item[data-danmaku], .chat-item.danmaku-item, .chat-item.chat-emoticon, .danmaku-item[data-danmaku]';
        const LIMIT = 20000;

        const normalize = (text) => String(text || '').normalize('NFKC').trim().replace(/\s+/g, ' ');
        const parseRules = (t) => new Set(String(t || '').split(/\r?\n/).map(normalize).filter(Boolean));

        function readMessage(row) {
            const kind = row.getAttribute('data-type');
            if (kind && !/^(0|1|danmaku|danmu|danmu_msg)$/i.test(kind)) return null;
            const content = row.querySelector('.danmaku-item-right .danmaku-content, .danmaku-content, .danmaku-item-right .text, .danmaku-item-right');
            const text = (row.getAttribute('data-danmaku') || content?.textContent || '').trim();
            const images = (content || row).querySelectorAll('img');
            const imageOnly = kind === '1' || row.matches('.chat-emoticon');
            const rowId = row.getAttribute('data-emoticon-unique') || (liveEmojiType(text) ? text : '');
            const emojis = [...text.matchAll(/\[(?:UPOWER|UP)_\d+_[^\]\n]{1,100}\]/gi)]
                .map(([name]) => ({ id: liveEmojiId(name), name, image: '' }));
            const unmatchedTokens = new Set(emojis);

            for (const img of images) {
                if (img.closest('.fans-medal-item, .user-name, .user-info') || /medal|avatar|badge|guard-icon/i.test(img.className)) continue;
                const wrapper = img.closest('.emoticon,.emote,[data-emoticon-unique]');
                const name = (img.alt || img.title || '').trim();
                if (!content && !wrapper && !/^\[.+\]$/.test(name) && !imageOnly) continue;
                if (!name && !wrapper && !imageOnly) continue;
                const id = liveEmojiId(img.getAttribute('data-emoticon-unique') ||
                    wrapper?.getAttribute('data-emoticon-unique') || (imageOnly ? rowId : '') ||
                    (liveEmojiType(name) ? name : ''));
                const image = liveEmojiUrl(img.getAttribute('data-src') || img.currentSrc || img.getAttribute('src'));
                const token = [...unmatchedTokens].find(token => id
                    ? token.id.toLowerCase() === id.toLowerCase()
                    : name && liveEmojiName(token.name) === liveEmojiName(name));
                if (token) {
                    token.image = image;
                    unmatchedTokens.delete(token);
                } else {
                    emojis.push({ id, name: name || (imageOnly ? text : '') || id || '无名称表情', image });
                }
            }

            if (!emojis.length && (imageOnly || rowId)) {
                emojis.push({ id: liveEmojiId(rowId), name: text || rowId || '无名称表情', image: '' });
            }
            if (!text && !emojis.length) return null;
            return {
                text: text || emojis.map(emoji => emoji.name).join(' '),
                emojis,
                user: row.getAttribute('data-uname') || '',
                id: row.getAttribute('data-dmid') || row.getAttribute('data-msg-id') || '',
                stamp: row.getAttribute('data-timestamp') || ''
            };
        }

        let room = '';
        let store = null;
        let listEl = null;
        let observer = null;
        let seenNodes = new WeakMap();
        let idRecords = new Map();
        let ruleset = new Set();
        let active = false;
        const sessions = new Map();

        function loadRulesForRoom(id) {
            const gmKey = `chatRules.${id}`;
            const saved = gmGet(gmKey, null);
            if (typeof saved === 'string') return saved;
            try {
                const legacy = localStorage.getItem('emote-lab:chat-rules:' + id);
                if (typeof legacy === 'string') return legacy;
            } catch { /* ignore */ }
            return '';
        }

        function saveRulesForRoom(id, text) {
            gmSet(`chatRules.${id}`, text);
            try { localStorage.setItem('emote-lab:chat-rules:' + id, text); } catch { /* ignore */ }
        }

        function switchRoom(id) {
            observer?.disconnect();
            observer = null;
            listEl = null;
            room = id;
            seenNodes = new WeakMap();
            if (!id) {
                store = null;
                idRecords = new Map();
                ruleset = new Set();
                return;
            }
            if (!sessions.has(id)) {
                sessions.set(id, { records: [], total: 0, started: Date.now(), rules: '' });
            }
            store = sessions.get(id);
            store.rules = loadRulesForRoom(id) || store.rules;
            ruleset = parseRules(store.rules);
            idRecords = new Map(store.records.filter(r => r.id).map(r => [r.id, r]));
        }

        function observeRow(row, baseline = false) {
            if (!store) return;
            const m = readMessage(row);
            if (!m) return;
            const key = m.id || JSON.stringify([m.user, m.stamp, m.text]);
            const old = seenNodes.get(row);
            const enriched = old?.record && !old.record.id && m.id &&
                old.record.text === m.text && old.record.user === m.user && old.record.stamp === m.stamp;

            if (!baseline && (old?.key === key || enriched)) {
                if (enriched) {
                    old.key = key;
                    old.record.id = m.id;
                    idRecords.set(m.id, old.record);
                }
                if (old.record && m.emojis.length) old.record.emojis = m.emojis;
                return;
            }
            if (baseline || (m.id && idRecords.has(m.id))) {
                seenNodes.set(row, { key, record: idRecords.get(m.id) });
                return;
            }

            const record = { ...m, time: Date.now() };
            store.records.push(record);
            store.total++;
            if (m.id) idRecords.set(m.id, record);
            seenNodes.set(row, { key, record });
            if (store.records.length > LIMIT) {
                const removed = store.records.splice(0, 1000);
                for (const r of removed) if (r.id) idRecords.delete(r.id);
            }
        }

        function bind() {
            if (!active || !isLiveRoomHostFrame()) return;
            const id = getLiveRoomId();
            if (id !== room || !store) switchRoom(id);
            if (!id) return;

            const next = document.querySelector('#chat-items') || document.querySelector(LIST_SEL);
            if (next === listEl) return;
            observer?.disconnect();
            listEl = next;
            if (!listEl) return;

            listEl.querySelectorAll(ROW_SEL).forEach(row => observeRow(row, true));
            observer = new MutationObserver(changes => {
                if (getLiveRoomId() !== room) return;
                const rows = new Set();
                const collect = (node) => {
                    const elem = node.nodeType === 1 ? node : node.parentElement;
                    if (!elem) return;
                    const own = elem.closest(ROW_SEL);
                    if (own) rows.add(own);
                    else if (node.nodeType === 1) elem.querySelectorAll(ROW_SEL).forEach(r => rows.add(r));
                };
                for (const c of changes) {
                    if (c.type === 'childList') {
                        const parent = c.target.closest?.(ROW_SEL);
                        if (parent) rows.add(parent);
                        c.addedNodes.forEach(collect);
                    } else {
                        collect(c.target);
                    }
                }
                for (const row of rows) {
                    if (row.closest(LIST_SEL)) observeRow(row);
                }
            });
            observer.observe(listEl, {
                childList: true,
                subtree: true,
                characterData: true,
                attributes: true,
                attributeFilter: ['data-danmaku', 'data-dmid', 'data-msg-id', 'data-emoticon-unique', 'data-type', 'alt', 'title', 'src', 'srcset', 'data-src']
            });
        }

        function getSnapshot(searchQuery = '') {
            if (!room || !store) {
                return {
                    room: '',
                    connected: false,
                    started: Date.now(),
                    total: 0,
                    retained: 0,
                    rate: 0,
                    chants: 0,
                    normal: 0,
                    bins: Array(10).fill(0),
                    rank: [],
                    recent: [],
                    rules: ''
                };
            }
            const now = Date.now();
            const records = store.records;
            const bins = Array(10).fill(0);
            const freq = new Map();
            let chants = 0;
            let rate = 0;

            for (const r of records) {
                if (ruleset.has(normalize(r.text))) chants++;
                const age = now - r.time;
                if (age >= 0 && age < 600000) {
                    bins[9 - Math.floor(age / 60000)]++;
                    if (age < 60000) rate++;
                }
                for (const emoji of r.emojis) {
                    const catalog = EmoteModule.lookupLiveEmoji(emoji);
                    const image = emoji.image || catalog?.image || '';
                    const id = emoji.id || catalog?.id;
                    const key = id ? `id:${id.toLowerCase()}` : image ? `image:${liveEmojiImageKey(image)}` : `name:${emoji.name}`;
                    const previous = freq.get(key);
                    if (previous) {
                        previous.count++;
                        if (!previous.image) previous.image = image;
                    } else {
                        freq.set(key, {
                            name: catalog?.name || emoji.name,
                            type: liveEmojiType(id) || catalog?.type || '',
                            image,
                            count: 1
                        });
                    }
                }
            }

            const rank = [...freq.values()]
                .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
                .slice(0, 6);

            const term = normalize(searchQuery).toLowerCase();
            const recent = [];
            for (let i = records.length - 1; i >= 0 && recent.length < 10; i--) {
                const r = records[i];
                if (term && !normalize(r.user + ' ' + r.text).toLowerCase().includes(term)) continue;
                recent.push({
                    time: r.time,
                    user: r.user,
                    text: r.text,
                    isChant: ruleset.has(normalize(r.text))
                });
            }

            return {
                room,
                connected: Boolean(listEl && listEl.isConnected),
                started: store.started,
                total: store.total,
                retained: records.length,
                rate,
                chants,
                normal: Math.max(0, records.length - chants),
                bins,
                rank,
                recent,
                rules: store.rules
            };
        }

        function setRules(text) {
            if (!room || !store) return;
            store.rules = String(text || '');
            ruleset = parseRules(store.rules);
            saveRulesForRoom(room, store.rules);
            showToast('本房间抽奖口令已保存，记录已重新分类', 'success');
            notifyUI('chat');
        }

        function csvCell(value) {
            let s = String(value);
            if (/^[\s]*[=+@\-\t\r]/.test(s)) s = "'" + s;
            return '"' + s.replaceAll('"', '""') + '"';
        }

        function exportCsv() {
            if (!room || !store || !store.records.length) {
                showToast('暂无可导出的弹幕记录', 'warn');
                return;
            }
            const cells = [['房间', '本机观察时间', '昵称', '弹幕', '分类', '表情']];
            for (const r of store.records) {
                cells.push([
                    room,
                    new Date(r.time).toISOString(),
                    r.user,
                    r.text,
                    ruleset.has(normalize(r.text)) ? '口令' : '普通',
                    r.emojis.map(emoji => emoji.name).join(' ')
                ]);
            }
            const blob = new Blob(['\uFEFF', cells.map(row => row.map(csvCell).join(',')).join('\r\n')], {
                type: 'text/csv;charset=utf-8'
            });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `B站弹幕-${room}-${Date.now()}.csv`;
            a.click();
            setTimeout(() => URL.revokeObjectURL(url), 3000);
            showToast(`已导出 ${store.records.length} 条弹幕 CSV`, 'success');
        }

        function start() {
            if (active) return;
            active = true;
            bind();
            setInterval(() => {
                bind();
                notifyUI('chat');
            }, 1500);
        }

        return {
            start,
            bind,
            getSnapshot,
            setRules,
            exportCsv
        };
    })();

    // =========================================================================
    // 6. 模块四：红包与抽奖活动提醒
    // =========================================================================
    const EventReminderModule = (() => {
        const KNOWN_SEL = '.anchor-lottery-entry,.popularity-red-envelope-entry';
        const NOTICE_SEL = '[role="alert"],[role="status"],.convention-msg';
        const CONTROLS_SEL = 'button,a[href],[role="button"]';
        const IGNORE_SEL = '#chat-items,#chat-history-list,.chat-history-list,.chat-item,.danmaku-item,.web-player-danmaku,[contenteditable="true"],#bili-toolbox-root';
        const CANDIDATES_SEL = `${KNOWN_SEL},${NOTICE_SEL},${CONTROLS_SEL},[role="dialog"]`;

        const POSITIVE_RE = /天选时刻|天选福袋|直播红包|礼物红包|人气红包|抢红包|领取红包|参与抽奖|立即抽奖/;
        const EXPIRED_RE = /已结束|已过期|已抢完|已领完|获奖记录|中奖记录|抽奖记录|红包记录|发红包|发起抽奖|发起天选|创建抽奖/;

        let room = '';
        let seen = new Map();
        let items = [];
        let labelled = '';
        let titleTimer = null;
        let active = false;

        function getTitleDoc() {
            try { return window.top.document; } catch { return document; }
        }

        function labelOf(node) {
            return [node.getAttribute('aria-label'), node.title, node.innerText]
                .filter(Boolean).join(' ').replace(/\s+/g, ' ').trim().slice(0, 360);
        }

        function isVisible(node) {
            if (!node?.isConnected || !node.getClientRects().length || node.closest('[hidden],[aria-hidden="true"]')) {
                return false;
            }
            const css = getComputedStyle(node);
            return css.visibility !== 'hidden' && css.display !== 'none' && css.opacity !== '0';
        }

        function termsOf(text) {
            const paid = /(?:付费|消耗|赠送|需送|需赠|送出|投喂|支付).{0,12}(?:电池|礼物|金瓜子)|需(?:要)?付费|需(?:要)?送礼/.test(text);
            const free = /免费(?:参与|抽奖|领取|加入)|无需(?:付费|消费|送礼)|参与条件[：: ]*免费/.test(text);
            const follow = /需(?:要)?关注|关注(?:主播)?后(?:即可)?参与|参与条件[：: ]*关注/.test(text);
            return {
                free: free && !paid,
                paid,
                follow,
                label: [paid ? '需付费或送礼' : free ? '页面标明免费' : '费用待确认', follow ? '需关注' : '']
                    .filter(Boolean).join(' · ')
            };
        }

        function remainingOf(text) {
            const t = text.match(/(?:倒计时|剩余|距开奖|开奖倒计时)\s*[：:]?\s*(\d{1,3}[:：]\d{2}(?:[:：]\d{2})?|\d+\s*分(?:钟)?(?:\s*\d+\s*秒)?|\d+\s*秒)/) ||
                text.match(/(\d{1,3}[:：]\d{2}(?:[:：]\d{2})?|\d+\s*秒)\s*后开奖/);
            return t ? t[1] : '';
        }

        function checkNode(node) {
            const isKnown = node.matches(KNOWN_SEL);
            const isNotice = node.matches(NOTICE_SEL) && !node.matches('.danmaku-item');
            if (node.closest(IGNORE_SEL) && !isNotice) return null;
            if (!isVisible(node)) return null;
            const own = labelOf(node);
            if (EXPIRED_RE.test(own)) return null;
            if (!isKnown && !POSITIVE_RE.test(own)) return null;

            const container = node.closest(`${KNOWN_SEL},[role="dialog"]`) || node;
            const text = labelOf(container);
            if (EXPIRED_RE.test(text)) return null;

            const kind = node.matches('.popularity-red-envelope-entry') || /红包/.test(text) ? '直播红包'
                : node.matches('.anchor-lottery-entry') || /天选/.test(text) ? '天选活动'
                : '直播抽奖';

            let entry = null;
            if (!isNotice) {
                if (isKnown || node.matches(CONTROLS_SEL)) entry = node;
                else entry = [...node.querySelectorAll(CONTROLS_SEL)].find(n => isVisible(n) && /参与|领取|抢红包|抽奖/.test(labelOf(n))) || null;
            }
            if (entry?.matches(':disabled,[aria-disabled="true"]')) entry = null;

            const match = text.match(/(?:奖品|奖励)[：:]\s*([^，。；|]{1,40})/);
            const prize = match ? match[1].split(/倒计时|剩余|参与条件|距开奖|立即参与/)[0].trim() : '';
            const stamp = remainingOf(text);
            return { kind, terms: termsOf(text), stamp, entry, prize, text };
        }

        function clearTitle() {
            clearTimeout(titleTimer);
            const doc = getTitleDoc();
            if (labelled && doc.title.startsWith(labelled)) {
                doc.title = doc.title.slice(labelled.length);
            }
            labelled = '';
        }

        function alertTitleOnce(item) {
            if (!Config.get('eventTitleFlash')) return;
            clearTitle();
            const doc = getTitleDoc();
            labelled = `【${item.kind} · ${room}】`;
            doc.title = labelled + doc.title;
            titleTimer = setTimeout(clearTitle, 15000);
        }

        function scan() {
            if (!active || !isLiveRoomHostFrame()) return;
            const id = getLiveRoomId();
            if (id !== room) {
                clearTitle();
                seen.clear();
                room = id;
                items = [];
            }
            if (!id || !Config.get('eventReminderEnabled')) {
                if (!Config.get('eventReminderEnabled')) {
                    clearTitle();
                    items = [];
                }
                notifyUI('events');
                return;
            }

            const found = new Map();
            const now = Date.now();
            const freeOnly = Config.get('eventFreeOnly');

            for (const node of document.querySelectorAll(CANDIDATES_SEL)) {
                const item = checkNode(node);
                if (!item) continue;
                const eventKey = item.kind + '|' + item.prize;
                const old = found.get(eventKey);
                if (!old) found.set(eventKey, item);
                else {
                    if (!old.entry && item.entry) old.entry = item.entry;
                    if (item.text.length > old.text.length) { old.terms = item.terms; old.text = item.text; }
                    if (!old.stamp) old.stamp = item.stamp;
                }
            }

            items = [...found.values()];
            for (const [k, item] of found) {
                let last = seen.get(k);
                if (!last || now - last.time > 90000) last = { notified: false, time: now };
                if (!last.notified && (!freeOnly || item.terms.free)) {
                    alertTitleOnce(item);
                    last.notified = true;
                }
                last.time = now;
                seen.set(k, last);
            }
            for (const [k, v] of seen) {
                if (now - v.time > 90000) seen.delete(k);
            }
            notifyUI('events');
        }

        function locate(item) {
            const target = item?.entry;
            if (!target || room !== getLiveRoomId() || !isVisible(target)) {
                showToast('活动入口已变化或不可见，已重新扫描', 'warn');
                scan();
                return;
            }
            target.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'smooth' });
            target.animate?.(
                [
                    { outline: '4px solid #FB7299', outlineOffset: '3px' },
                    { outline: '4px solid transparent', outlineOffset: '8px' },
                    { outline: '4px solid #00AEEC', outlineOffset: '3px' },
                    { outline: '4px solid transparent', outlineOffset: '8px' }
                ],
                { duration: 1800, iterations: 2 }
            );
            showToast(`已定位到「${item.kind}」页面入口`, 'success');
        }

        function getFilteredItems() {
            const freeOnly = Config.get('eventFreeOnly');
            return items.filter(x => !freeOnly || x.terms.free);
        }

        function start() {
            if (active) return;
            active = true;
            scan();
            setInterval(scan, 3000);
            Config.on(['eventReminderEnabled', 'eventFreeOnly', 'eventTitleFlash'], () => {
                if (!Config.get('eventTitleFlash')) clearTitle();
                scan();
            });
        }

        return {
            start,
            scan,
            clearTitle,
            locate,
            getState: () => ({
                room,
                enabled: Config.get('eventReminderEnabled'),
                freeOnly: Config.get('eventFreeOnly'),
                allCount: items.length,
                items: getFilteredItems()
            })
        };
    })();

    // =========================================================================
    // 7. 统一 B站粉蓝毛玻璃 Shadow DOM 控制面板 + 可拖动悬浮胶囊
    // =========================================================================
    const PANEL_CSS = `
:host {
    all: initial;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
    font-size: 13px;
    line-height: 1.45;
    color: var(--text);
    -webkit-font-smoothing: antialiased;
}
*, *::before, *::after { box-sizing: border-box; }
button, input, textarea, select { font: inherit; color: inherit; }

/* ---- Light Theme (默认) ---- */
.wrap {
    --pink: #FB7299;
    --pink-hover: #FC8BAB;
    --pink-soft: rgba(251, 114, 153, 0.14);
    --blue: #00AEEC;
    --blue-hover: #23C0F7;
    --blue-soft: rgba(0, 174, 236, 0.13);
    --grad: linear-gradient(135deg, #FB7299 0%, #00AEEC 100%);
    --grad-soft: linear-gradient(135deg, rgba(251, 114, 153, 0.14) 0%, rgba(0, 174, 236, 0.14) 100%);
    --ok: #10B981;
    --ok-soft: rgba(16, 185, 129, 0.14);
    --warn: #F59E0B;
    --warn-soft: rgba(245, 158, 11, 0.14);
    --danger: #EF4444;
    --danger-soft: rgba(239, 68, 68, 0.12);

    --glass: rgba(255, 255, 255, 0.84);
    --glass-strong: rgba(255, 255, 255, 0.92);
    --card: rgba(255, 255, 255, 0.70);
    --card-hover: rgba(255, 255, 255, 0.90);
    --input-bg: rgba(244, 246, 250, 0.86);
    --border: rgba(24, 25, 28, 0.09);
    --border-accent: rgba(251, 114, 153, 0.28);
    --text: #18191C;
    --text-2: #50565E;
    --text-3: #8A9099;
    --shadow: 0 18px 46px rgba(24, 25, 28, 0.16), 0 2px 10px rgba(251, 114, 153, 0.10);
    --capsule-shadow: 0 8px 24px rgba(24, 25, 28, 0.15), 0 0 0 1px rgba(251, 114, 153, 0.22);
    --track: rgba(24, 25, 28, 0.10);
    --scroll: rgba(24, 25, 28, 0.18);
}

/* ---- Dark Theme ---- */
.wrap[data-theme="dark"] {
    --pink: #FF7DA3;
    --pink-hover: #FF94B4;
    --pink-soft: rgba(255, 125, 163, 0.18);
    --blue: #23B8F2;
    --blue-hover: #4CC8F7;
    --blue-soft: rgba(35, 184, 242, 0.18);
    --grad: linear-gradient(135deg, #FB7299 0%, #00AEEC 100%);
    --grad-soft: linear-gradient(135deg, rgba(251, 114, 153, 0.22) 0%, rgba(0, 174, 236, 0.22) 100%);
    --ok: #34D399;
    --ok-soft: rgba(52, 211, 153, 0.18);
    --warn: #FBBF24;
    --warn-soft: rgba(251, 191, 36, 0.18);
    --danger: #F87171;
    --danger-soft: rgba(248, 113, 113, 0.18);

    --glass: rgba(22, 24, 30, 0.84);
    --glass-strong: rgba(28, 31, 39, 0.92);
    --card: rgba(38, 41, 51, 0.72);
    --card-hover: rgba(48, 52, 64, 0.86);
    --input-bg: rgba(18, 20, 26, 0.76);
    --border: rgba(255, 255, 255, 0.10);
    --border-accent: rgba(255, 125, 163, 0.34);
    --text: #F1F2F4;
    --text-2: #B0B5BE;
    --text-3: #7A808D;
    --shadow: 0 22px 54px rgba(0, 0, 0, 0.56), 0 0 0 1px rgba(255, 255, 255, 0.08);
    --capsule-shadow: 0 10px 28px rgba(0, 0, 0, 0.45), 0 0 0 1px rgba(255, 125, 163, 0.28);
    --track: rgba(255, 255, 255, 0.14);
    --scroll: rgba(255, 255, 255, 0.22);
}

/* ---- 悬浮胶囊 ---- */
#capsule {
    position: fixed;
    display: inline-flex;
    align-items: center;
    gap: 8px;
    height: 40px;
    padding: 0 14px 0 10px;
    border-radius: 999px;
    border: 1px solid var(--border-accent);
    background: var(--glass);
    backdrop-filter: blur(18px) saturate(180%);
    -webkit-backdrop-filter: blur(18px) saturate(180%);
    box-shadow: var(--capsule-shadow);
    color: var(--text);
    cursor: grab;
    user-select: none;
    touch-action: none;
    transition: transform 0.18s cubic-bezier(0.2, 0.8, 0.2, 1), box-shadow 0.2s ease, border-color 0.2s ease;
    z-index: 2;
}
#capsule:hover {
    transform: translateY(-1px);
    border-color: var(--pink);
}
#capsule.dragging {
    cursor: grabbing;
    transform: scale(1.03);
    transition: none;
}
#capsule[hidden] { display: none !important; }

.cap-logo {
    width: 24px;
    height: 24px;
    border-radius: 50%;
    background: var(--grad);
    color: #fff;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    box-shadow: 0 2px 8px rgba(251, 114, 153, 0.35);
}
.cap-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--text-3);
    flex-shrink: 0;
    transition: background 0.2s ease;
}
.cap-dot.running {
    background: var(--ok);
    box-shadow: 0 0 0 3px var(--ok-soft);
    animation: pulse-dot 2s infinite;
}
.cap-dot.limit { background: var(--blue); }
.cap-dot.warn { background: var(--warn); }
.cap-text {
    font-size: 12.5px;
    font-weight: 600;
    letter-spacing: 0.01em;
    white-space: nowrap;
}
.cap-badge {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    padding: 1px 7px;
    border-radius: 999px;
    background: var(--pink);
    color: #fff;
    font-size: 11px;
    font-weight: 700;
    box-shadow: 0 2px 8px rgba(251, 114, 153, 0.45);
    animation: bounce-badge 2.2s infinite;
}
.cap-badge[hidden] { display: none !important; }

@keyframes pulse-dot {
    0%, 100% { box-shadow: 0 0 0 2px var(--ok-soft); }
    50% { box-shadow: 0 0 0 5px rgba(16, 185, 129, 0.04); }
}
@keyframes bounce-badge {
    0%, 100% { transform: scale(1); }
    50% { transform: scale(1.07); }
}

/* ---- 主控制面板 ---- */
#panel {
    position: fixed;
    width: min(396px, 94vw);
    max-height: min(630px, 84vh);
    display: flex;
    flex-direction: column;
    border-radius: 20px;
    border: 1px solid var(--border);
    background: var(--glass);
    backdrop-filter: blur(24px) saturate(185%);
    -webkit-backdrop-filter: blur(24px) saturate(185%);
    box-shadow: var(--shadow);
    color: var(--text);
    overflow: hidden;
    z-index: 3;
    animation: panel-in 0.2s cubic-bezier(0.2, 0.9, 0.2, 1);
}
#panel[hidden] { display: none !important; }
@keyframes panel-in {
    from { opacity: 0; transform: translateY(8px) scale(0.97); }
    to { opacity: 1; transform: translateY(0) scale(1); }
}

/* 顶部渐变细条 */
.panel-accent-bar {
    height: 3px;
    width: 100%;
    background: var(--grad);
    flex-shrink: 0;
}

/* Header */
.panel-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 12px 14px 10px;
    border-bottom: 1px solid var(--border);
    flex-shrink: 0;
}
.brand {
    display: flex;
    align-items: center;
    gap: 9px;
    min-width: 0;
}
.brand-icon {
    width: 30px;
    height: 30px;
    border-radius: 10px;
    background: var(--grad);
    color: #fff;
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    box-shadow: 0 4px 12px rgba(251, 114, 153, 0.30);
}
.brand-meta { min-width: 0; }
.brand-title {
    font-size: 14.5px;
    font-weight: 700;
    margin: 0;
    display: flex;
    align-items: center;
    gap: 6px;
}
.room-chip {
    font-size: 11px;
    font-weight: 600;
    padding: 1px 7px;
    border-radius: 999px;
    background: var(--blue-soft);
    color: var(--blue);
    white-space: nowrap;
}
.brand-sub {
    font-size: 11.5px;
    color: var(--text-3);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}
.header-actions {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
}
.icon-btn {
    width: 30px;
    height: 30px;
    border-radius: 9px;
    border: 1px solid var(--border);
    background: var(--card);
    color: var(--text-2);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    transition: all 0.16s ease;
    padding: 0;
}
.icon-btn:hover {
    background: var(--card-hover);
    color: var(--pink);
    border-color: var(--border-accent);
}

/* Segmented Tabs */
.tab-bar {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 5px;
    padding: 8px 12px;
    border-bottom: 1px solid var(--border);
    background: var(--grad-soft);
    flex-shrink: 0;
}
.tab-bar.single {
    grid-template-columns: 1fr;
}
.tab-btn {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 4px;
    height: 32px;
    padding: 0 6px;
    border: 1px solid transparent;
    border-radius: 10px;
    background: transparent;
    color: var(--text-2);
    font-size: 12.5px;
    font-weight: 600;
    cursor: pointer;
    transition: all 0.18s ease;
    white-space: nowrap;
}
.tab-btn:hover {
    color: var(--text);
    background: var(--card);
}
.tab-btn.active {
    background: var(--glass-strong);
    color: var(--pink);
    border-color: var(--border-accent);
    box-shadow: 0 3px 10px rgba(251, 114, 153, 0.14);
}
.tab-pill {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 17px;
    height: 17px;
    padding: 0 5px;
    border-radius: 999px;
    background: var(--pink);
    color: #fff;
    font-size: 10.5px;
    font-weight: 700;
}
.tab-pill[hidden] { display: none !important; }

/* Toast Banner */
#toast {
    margin: 8px 12px 0;
    padding: 8px 11px;
    border-radius: 10px;
    font-size: 12px;
    font-weight: 500;
    border: 1px solid var(--border);
    background: var(--blue-soft);
    color: var(--text);
    flex-shrink: 0;
    animation: fade-in 0.18s ease;
}
#toast[data-tone="success"] { background: var(--ok-soft); border-color: rgba(16, 185, 129, 0.35); }
#toast[data-tone="warn"] { background: var(--warn-soft); border-color: rgba(245, 158, 11, 0.35); }
#toast[data-tone="error"] { background: var(--danger-soft); border-color: rgba(239, 68, 68, 0.35); }
#toast[hidden] { display: none !important; }
@keyframes fade-in { from { opacity: 0; transform: translateY(-4px); } to { opacity: 1; transform: translateY(0); } }

/* Scrollable Body */
.panel-body {
    padding: 12px;
    overflow-y: auto;
    flex: 1 1 auto;
    display: flex;
    flex-direction: column;
    gap: 10px;
}
.panel-body::-webkit-scrollbar { width: 5px; }
.panel-body::-webkit-scrollbar-thumb { background: var(--scroll); border-radius: 999px; }
.panel-body::-webkit-scrollbar-track { background: transparent; }

.tab-pane { display: flex; flex-direction: column; gap: 10px; }
.tab-pane[hidden] { display: none !important; }

/* Cards */
.card {
    background: var(--card);
    border: 1px solid var(--border);
    border-radius: 14px;
    padding: 11px 12px;
    display: flex;
    flex-direction: column;
    gap: 9px;
}
.card-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
}
.card-title {
    font-size: 12.5px;
    font-weight: 700;
    color: var(--text);
    display: flex;
    align-items: center;
    gap: 6px;
}
.card-sub {
    font-size: 11.5px;
    color: var(--text-3);
}

/* Status Pill */
.status-pill {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 2px 8px;
    border-radius: 999px;
    font-size: 11px;
    font-weight: 600;
    background: var(--track);
    color: var(--text-2);
}
.status-pill.ok { background: var(--ok-soft); color: var(--ok); }
.status-pill.pink { background: var(--pink-soft); color: var(--pink); }
.status-pill.blue { background: var(--blue-soft); color: var(--blue); }
.status-pill.warn { background: var(--warn-soft); color: var(--warn); }

/* Progress Bar */
.progress-wrap {
    display: flex;
    flex-direction: column;
    gap: 5px;
}
.progress-numbers {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
}
.big-num {
    font-size: 22px;
    font-weight: 800;
    background: var(--grad);
    -webkit-background-clip: text;
    -webkit-text-fill-color: transparent;
    line-height: 1.1;
}
.big-denom {
    font-size: 12px;
    color: var(--text-3);
    font-weight: 600;
    margin-left: 3px;
}
.progress-track {
    width: 100%;
    height: 7px;
    border-radius: 999px;
    background: var(--track);
    overflow: hidden;
}
.progress-fill {
    height: 100%;
    width: 0%;
    border-radius: 999px;
    background: var(--grad);
    transition: width 0.35s cubic-bezier(0.2, 0.8, 0.2, 1);
}

/* Buttons */
.btn-row {
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
}
.btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 5px;
    height: 32px;
    padding: 0 12px;
    border-radius: 10px;
    border: 1px solid var(--border);
    background: var(--card-hover);
    color: var(--text);
    font-size: 12.5px;
    font-weight: 600;
    cursor: pointer;
    transition: all 0.16s ease;
    flex: 1 1 auto;
}
.btn:hover:not(:disabled) {
    border-color: var(--border-accent);
    color: var(--pink);
    transform: translateY(-0.5px);
}
.btn:disabled {
    opacity: 0.48;
    cursor: not-allowed;
}
.btn-primary {
    border: 0;
    background: var(--grad);
    color: #fff;
    box-shadow: 0 4px 12px rgba(251, 114, 153, 0.28);
}
.btn-primary:hover:not(:disabled) {
    color: #fff;
    filter: brightness(1.06);
}
.btn-blue {
    border-color: rgba(0, 174, 236, 0.32);
    background: var(--blue-soft);
    color: var(--blue);
}
.btn-blue:hover:not(:disabled) {
    background: var(--blue);
    color: #fff;
}
.btn-sm {
    height: 27px;
    padding: 0 9px;
    font-size: 11.5px;
    border-radius: 8px;
    flex: 0 0 auto;
}

/* Settings Rows & iOS-style Switch */
.setting-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 3px 0;
}
.setting-label {
    display: flex;
    flex-direction: column;
    gap: 1px;
    min-width: 0;
}
.setting-name {
    font-size: 12.5px;
    font-weight: 600;
    color: var(--text);
}
.setting-desc {
    font-size: 11px;
    color: var(--text-3);
}

.switch {
    position: relative;
    display: inline-flex;
    align-items: center;
    width: 38px;
    height: 22px;
    flex-shrink: 0;
    cursor: pointer;
}
.switch input {
    opacity: 0;
    width: 0;
    height: 0;
    position: absolute;
}
.switch-slider {
    position: absolute;
    inset: 0;
    border-radius: 999px;
    background: var(--track);
    transition: background 0.2s ease;
}
.switch-slider::after {
    content: "";
    position: absolute;
    width: 16px;
    height: 16px;
    left: 3px;
    top: 3px;
    border-radius: 50%;
    background: #fff;
    box-shadow: 0 1px 4px rgba(0, 0, 0, 0.22);
    transition: transform 0.2s cubic-bezier(0.2, 0.8, 0.2, 1);
}
.switch input:checked + .switch-slider {
    background: var(--grad);
}
.switch input:checked + .switch-slider::after {
    transform: translateX(16px);
}
.switch input:focus-visible + .switch-slider {
    outline: 2px solid var(--blue);
    outline-offset: 2px;
}

/* Inputs */
.num-grid {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 7px;
}
.field {
    display: flex;
    flex-direction: column;
    gap: 4px;
}
.field label {
    font-size: 11px;
    font-weight: 600;
    color: var(--text-2);
}
.input, textarea.input {
    width: 100%;
    border: 1px solid var(--border);
    border-radius: 9px;
    background: var(--input-bg);
    color: var(--text);
    padding: 6px 8px;
    font-size: 12.5px;
    outline: none;
    transition: border-color 0.16s ease, box-shadow 0.16s ease;
}
.input:focus, textarea.input:focus {
    border-color: var(--blue);
    box-shadow: 0 0 0 3px var(--blue-soft);
}
textarea.input { resize: vertical; min-height: 62px; }

/* KPI Grid (弹幕统计) */
.kpi-grid {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 7px;
}
.kpi {
    background: var(--input-bg);
    border: 1px solid var(--border);
    border-radius: 11px;
    padding: 8px 9px;
    display: flex;
    flex-direction: column;
    gap: 2px;
}
.kpi-val {
    font-size: 17px;
    font-weight: 800;
    color: var(--text);
    line-height: 1.15;
}
.kpi-val.pink { color: var(--pink); }
.kpi-val.blue { color: var(--blue); }
.kpi-lbl {
    font-size: 11px;
    color: var(--text-3);
}

/* 10-Min Bar Chart */
.bars {
    display: grid;
    grid-template-columns: repeat(10, minmax(0, 1fr));
    gap: 3px;
    padding: 0 2px;
}
.bar-col {
    position: relative;
    height: 48px;
    margin-top: 16px;
}
.bar-fill {
    position: absolute;
    bottom: 0;
    width: 100%;
    height: var(--bar-height);
    border-radius: 4px 4px 2px 2px;
    background: var(--grad);
    opacity: 0.85;
}
.bar-value {
    position: absolute;
    bottom: calc(var(--bar-height) + 2px);
    width: 100%;
    color: var(--text);
    text-align: center;
    font-size: 10px;
    line-height: 14px;
    font-variant-numeric: tabular-nums;
}
.bar-axis {
    display: flex;
    justify-content: space-between;
    padding: 4px 2px 0;
    color: var(--text-3);
    font-size: 10px;
}

/* Emoji Rank List */
.rank-list {
    display: flex;
    flex-direction: column;
    gap: 5px;
}
.rank-item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 5px 8px;
    border-radius: 8px;
    background: var(--input-bg);
    font-size: 12px;
}
.rank-left {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
}
.rank-idx {
    width: 18px;
    height: 18px;
    border-radius: 6px;
    background: var(--pink-soft);
    color: var(--pink);
    font-size: 11px;
    font-weight: 700;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
}
.rank-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-weight: 600;
}
.rank-image {
    display: block;
    width: 30px;
    height: 30px;
    object-fit: contain;
    flex-shrink: 0;
}
.rank-tag {
    font-size: 10.5px;
    padding: 1px 6px;
    border-radius: 999px;
    background: var(--blue-soft);
    color: var(--blue);
    flex-shrink: 0;
}
.rank-cnt {
    font-weight: 700;
    color: var(--text-2);
    flex-shrink: 0;
}

/* Recent Danmaku Feed */
.feed {
    display: flex;
    flex-direction: column;
    gap: 5px;
    max-height: 155px;
    overflow-y: auto;
}
.feed-line {
    padding: 5px 8px;
    border-radius: 8px;
    background: var(--input-bg);
    font-size: 12px;
    overflow-wrap: anywhere;
    border-left: 2px solid transparent;
}
.feed-line.chant { border-left-color: var(--pink); }
.feed-time { color: var(--text-3); font-size: 11px; margin-right: 5px; }
.feed-user { color: var(--blue); font-weight: 600; margin-right: 4px; }

/* Details Accordion */
details.fold {
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 7px 9px;
    background: var(--input-bg);
}
details.fold summary {
    cursor: pointer;
    font-size: 12px;
    font-weight: 600;
    color: var(--text-2);
    user-select: none;
}
details.fold[open] summary { margin-bottom: 8px; color: var(--pink); }

/* Event Cards */
.event-list {
    display: flex;
    flex-direction: column;
    gap: 8px;
}
.event-card {
    padding: 10px 11px;
    border-radius: 12px;
    border: 1px solid var(--border-accent);
    background: var(--grad-soft);
    display: flex;
    flex-direction: column;
    gap: 6px;
}
.event-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
}
.event-kind {
    font-size: 11px;
    font-weight: 700;
    padding: 2px 8px;
    border-radius: 999px;
    background: var(--pink);
    color: #fff;
}
.event-timer {
    font-size: 11.5px;
    font-weight: 700;
    color: var(--blue);
}
.event-prize {
    font-size: 13px;
    font-weight: 700;
    color: var(--text);
}
.event-meta {
    font-size: 11.5px;
    color: var(--text-2);
}

/* Emote Preview Strip */
.emote-grid {
    display: grid;
    grid-template-columns: repeat(5, 1fr);
    gap: 6px;
}
.emote-thumb {
    position: relative;
    aspect-ratio: 1;
    border-radius: 10px;
    border: 1px solid var(--border);
    background: var(--input-bg);
    padding: 4px;
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: hidden;
}
.emote-thumb img {
    max-width: 100%;
    max-height: 100%;
    object-fit: contain;
}
.emote-thumb.locked img {
    filter: grayscale(1) opacity(0.55);
}

.empty-hint {
    text-align: center;
    padding: 14px 8px;
    color: var(--text-3);
    font-size: 12px;
}
`;

    function mountControlPanel() {
        const isLiveHost = isLiveRoomHostFrame();
        // 非直播页只允许在顶层窗口通过脚本猫菜单打开面板，默认不显示悬浮胶囊
        if (!IS_LIVE_HOST && !IS_TOP_WINDOW) return null;
        if (IS_LIVE_HOST && !isLiveHost) return null;

        if (document.getElementById('bili-toolbox-root')) return null;

        const host = document.createElement('div');
        host.id = 'bili-toolbox-root';
        host.style.cssText = 'position:fixed!important;inset:0!important;pointer-events:none!important;z-index:2147483647!important;';
        const shadow = host.attachShadow({ mode: 'open' });

        const style = document.createElement('style');
        style.textContent = PANEL_CSS;
        shadow.appendChild(style);

        const wrap = el('div', { className: 'wrap' });
        shadow.appendChild(wrap);

        const mediaDark = window.matchMedia('(prefers-color-scheme: dark)');
        function applyTheme() {
            const mode = Config.get('themeMode');
            const effective = mode === 'auto' ? (mediaDark.matches ? 'dark' : 'light') : mode;
            wrap.dataset.theme = effective;
            updateThemeBtnIcon();
        }
        mediaDark.addEventListener?.('change', applyTheme);

        // ---- 悬浮胶囊 ----
        const capDot = el('span', { className: 'cap-dot' });
        const capText = el('span', { className: 'cap-text' }, IS_LIVE_HOST ? 'B站助手' : '表情增强');
        const capBadge = el('span', { className: 'cap-badge', hidden: true }, '0');
        const capsule = el('div', {
            id: 'capsule',
            role: 'button',
            tabindex: '0',
            'aria-expanded': 'false',
            title: '点击展开控制面板 · 拖动可调整位置',
            style: 'pointer-events:auto;',
            hidden: !IS_LIVE_HOST // 非直播页默认静默隐藏胶囊（仅菜单呼出）
        },
            el('span', { className: 'cap-logo' }, svgIcon([
                'M7 4l3 3', 'M17 4l-3 3',
                'M4 9a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V9z',
                'M9 13v2', 'M15 13v2'
            ], 14)),
            capDot,
            capText,
            capBadge
        );

        // ---- 主面板容器 ----
        let activeTab = IS_LIVE_HOST ? 'like' : 'emote';
        let panelOpen = false;

        const roomChip = el('span', { className: 'room-chip' }, IS_LIVE_HOST ? '直播间' : '主站');
        const brandSub = el('div', { className: 'brand-sub' }, '参数实时生效 · 同步脚本猫配置');
        const themeBtn = el('button', { className: 'icon-btn', type: 'button', title: '切换主题（跟随系统 / 浅色 / 深色）' });
        const closeBtn = el('button', {
            className: 'icon-btn',
            type: 'button',
            title: '收起控制面板',
            onClick: () => setPanelOpen(false)
        }, svgIcon(['M18 6L6 18', 'M6 6l12 12'], 15));

        function updateThemeBtnIcon() {
            const mode = Config.get('themeMode');
            themeBtn.replaceChildren();
            if (mode === 'light') {
                themeBtn.append(svgIcon([
                    'M12 3v2', 'M12 19v2', 'M4.93 4.93l1.41 1.41', 'M17.66 17.66l1.41 1.41',
                    'M3 12h2', 'M19 12h2', 'M4.93 19.07l1.41-1.41', 'M17.66 6.34l1.41-1.41',
                    'M12 8a4 4 0 1 0 0 8a4 4 0 0 0 0-8z'
                ], 15));
                themeBtn.title = '当前：浅色模式（点击切换深色）';
            } else if (mode === 'dark') {
                themeBtn.append(svgIcon('M21 12.79A9 9 0 1 1 11.21 3a7 7 0 0 0 9.79 9.79z', 15));
                themeBtn.title = '当前：深色模式（点击跟随系统）';
            } else {
                themeBtn.append(svgIcon([
                    'M3 5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5z',
                    'M8 21h8', 'M12 17v4'
                ], 15));
                themeBtn.title = '当前：跟随系统（点击切换浅色）';
            }
        }

        themeBtn.addEventListener('click', () => {
            const order = ['auto', 'light', 'dark'];
            const cur = Config.get('themeMode');
            const next = order[(order.indexOf(cur) + 1) % order.length];
            Config.set('themeMode', next);
            const names = { auto: '跟随系统', light: '浅色毛玻璃', dark: '深色毛玻璃' };
            showToast(`已切换主题：${names[next]}`, 'info');
        });

        // ---- Toast ----
        const toastEl = el('div', { id: 'toast', hidden: true });
        let toastTimer = null;
        toastHandler = (msg, tone = 'info') => {
            clearTimeout(toastTimer);
            toastEl.textContent = msg;
            toastEl.dataset.tone = tone;
            toastEl.hidden = false;
            toastTimer = setTimeout(() => { toastEl.hidden = true; }, 4200);
        };

        // ---- Tabs ----
        const tabEventPill = el('span', { className: 'tab-pill', hidden: true }, '0');
        const tabsDef = IS_LIVE_HOST
            ? [
                { id: 'like', label: '点赞' },
                { id: 'chat', label: '弹幕' },
                { id: 'events', label: '活动', pill: tabEventPill },
                { id: 'emote', label: '表情' }
            ]
            : [{ id: 'emote', label: '表情增强（当前页）' }];

        const tabButtons = new Map();
        const tabBar = el('div', { className: `tab-bar${tabsDef.length === 1 ? ' single' : ''}` });
        for (const t of tabsDef) {
            const btn = el('button', {
                className: `tab-btn${t.id === activeTab ? ' active' : ''}`,
                type: 'button',
                onClick: () => switchTab(t.id)
            }, t.label, t.pill);
            tabButtons.set(t.id, btn);
            tabBar.appendChild(btn);
        }

        // ---- 辅助：创建双向绑定开关 ----
        const switchInputs = new Map();
        function createSwitchRow(configName, title, desc) {
            const input = el('input', {
                type: 'checkbox',
                onChange: () => Config.set(configName, input.checked)
            });
            input.checked = Boolean(Config.get(configName));
            switchInputs.set(configName, input);
            return el('div', { className: 'setting-row' },
                el('div', { className: 'setting-label' },
                    el('span', { className: 'setting-name' }, title),
                    desc ? el('span', { className: 'setting-desc' }, desc) : null
                ),
                el('label', { className: 'switch' }, input, el('span', { className: 'switch-slider' }))
            );
        }

        const numberInputs = new Map();
        function createNumberField(configName, labelText, min, max) {
            const input = el('input', {
                className: 'input',
                type: 'number',
                min: String(min),
                max: String(max),
                value: String(Config.get(configName)),
                onChange: () => {
                    const val = Number(input.value);
                    if (Number.isFinite(val)) {
                        Config.set(configName, val);
                        // 确保最小延迟 <= 最大延迟
                        if (configName === 'likeClickDelayMinRange' && Config.get('likeClickDelayMinRange') > Config.get('likeClickDelayMaxRange')) {
                            Config.set('likeClickDelayMaxRange', Config.get('likeClickDelayMinRange'));
                        }
                        if (configName === 'likeClickDelayMaxRange' && Config.get('likeClickDelayMaxRange') < Config.get('likeClickDelayMinRange')) {
                            Config.set('likeClickDelayMinRange', Config.get('likeClickDelayMaxRange'));
                        }
                    }
                    input.value = String(Config.get(configName));
                }
            });
            numberInputs.set(configName, input);
            return el('div', { className: 'field' }, el('label', {}, labelText), input);
        }

        // =====================================================================
        // Tab 1: 点赞
        // =====================================================================
        const likeStatusPill = el('span', { className: 'status-pill' }, '等待中');
        const likeBigNum = el('span', { className: 'big-num' }, '0');
        const likeDenom = el('span', { className: 'big-denom' }, '/ 330');
        const likeTotalText = el('span', { className: 'card-sub' }, '今日全站 0 次');
        const likeProgressFill = el('div', { className: 'progress-fill' });
        const likeStatusDesc = el('div', { className: 'card-sub' }, '等待进入直播间');
        const likeToggleBtn = el('button', {
            className: 'btn btn-primary',
            type: 'button',
            onClick: () => {
                const next = !Config.get('autoLikeEnabled');
                Config.set('autoLikeEnabled', next);
                showToast(next ? '已恢复自动点赞' : '已暂停自动点赞', 'info');
            }
        }, '暂停自动点赞');
        const likeResetBtn = el('button', {
            className: 'btn',
            type: 'button',
            onClick: () => void AutoLikeModule.resetCurrentRoom()
        }, '重置本房今日计数');

        const paneLike = el('div', { className: 'tab-pane', hidden: activeTab !== 'like' },
            el('div', { className: 'card' },
                el('div', { className: 'card-head' },
                    el('span', { className: 'card-title' }, '今日点赞进度'),
                    likeStatusPill
                ),
                el('div', { className: 'progress-wrap' },
                    el('div', { className: 'progress-numbers' },
                        el('div', {}, likeBigNum, likeDenom),
                        likeTotalText
                    ),
                    el('div', { className: 'progress-track' }, likeProgressFill)
                ),
                likeStatusDesc,
                el('div', { className: 'btn-row' }, likeToggleBtn, likeResetBtn)
            ),
            el('div', { className: 'card' },
                el('div', { className: 'card-head' },
                    el('span', { className: 'card-title' }, '点赞参数（实时生效）')
                ),
                el('div', { className: 'num-grid' },
                    createNumberField('likeClickDelayMinRange', '最小间隔 ms', 500, 600000),
                    createNumberField('likeClickDelayMaxRange', '最大间隔 ms', 500, 600000),
                    createNumberField('maxLikeNumber', '每日上限', 0, 1000)
                ),
                createSwitchRow('onlyLikeFollow', '仅点赞已关注主播', '未关注主播自动暂停'),
                createSwitchRow('showLikeAnimation', '显示点赞飘心动画', '关闭可降低页面性能消耗'),
                createSwitchRow('showLikeCountText', '显示点赞热力数值', '控制热力值滚动数字显示')
            )
        );

        // =====================================================================
        // Tab 2: 弹幕统计
        // =====================================================================
        const chatScopeText = el('span', { className: 'card-sub' }, '等待连接聊天列表');
        const chatKpiTotal = el('span', { className: 'kpi-val pink' }, '0');
        const chatKpiRate = el('span', { className: 'kpi-val blue' }, '0');
        const chatKpiChant = el('span', { className: 'kpi-val' }, '0');
        const chatBars = el('div', { className: 'bars', role: 'list', 'aria-label': '近10分钟每分钟弹幕条数' });
        const chatSplitNote = el('span', { className: 'card-sub' }, '普通 0 · 口令 0');
        const chatRankList = el('div', { className: 'rank-list' });
        let chatRankSignature = '';
        const chatRulesInput = el('textarea', {
            className: 'input',
            rows: '3',
            placeholder: '每行输入一个抽奖口令，按整条弹幕精确匹配'
        });
        let chatRulesRoomSynced = '';
        const chatSearchInput = el('input', {
            className: 'input',
            type: 'search',
            placeholder: '搜索弹幕内容或发送者昵称…',
            onInput: () => renderChatPane()
        });
        const chatFeed = el('div', { className: 'feed' });
        const chatCsvBtn = el('button', {
            className: 'btn btn-blue',
            type: 'button',
            onClick: () => ChatStatsModule.exportCsv()
        }, '导出本次记录 CSV');

        const paneChat = el('div', { className: 'tab-pane', hidden: activeTab !== 'chat' },
            el('div', { className: 'card' },
                el('div', { className: 'card-head' },
                    el('span', { className: 'card-title' }, '实时弹幕概览'),
                    chatScopeText
                ),
                el('div', { className: 'kpi-grid' },
                    el('div', { className: 'kpi' }, chatKpiTotal, el('span', { className: 'kpi-lbl' }, '累计观察')),
                    el('div', { className: 'kpi' }, chatKpiRate, el('span', { className: 'kpi-lbl' }, '近 1 分钟')),
                    el('div', { className: 'kpi' }, chatKpiChant, el('span', { className: 'kpi-lbl' }, '命中口令'))
                ),
                el('div', { className: 'card-head' },
                    el('span', { className: 'card-title' }, '近 10 分钟趋势'),
                    chatSplitNote
                ),
                chatBars,
                el('div', { className: 'bar-axis' }, el('span', {}, '10 分钟前'), el('span', {}, '现在'))
            ),
            el('div', { className: 'card' },
                el('div', { className: 'card-head' },
                    el('span', { className: 'card-title' }, '热门表情排行 Top 6')
                ),
                chatRankList
            ),
            el('div', { className: 'card' },
                el('details', { className: 'fold' },
                    el('summary', {}, '自定义本房间抽奖口令'),
                    chatRulesInput,
                    el('div', { className: 'btn-row', style: 'margin-top:7px;' },
                        el('button', {
                            className: 'btn btn-sm btn-primary',
                            type: 'button',
                            onClick: () => ChatStatsModule.setRules(chatRulesInput.value)
                        }, '保存口令并重新分类')
                    )
                ),
                chatSearchInput,
                chatFeed,
                el('div', { className: 'btn-row' }, chatCsvBtn),
                el('span', { className: 'card-sub' }, '最多保留最近 20,000 条记录，刷新页面前请及时导出。')
            )
        );

        // =====================================================================
        // Tab 3: 活动提醒
        // =====================================================================
        const eventsCountPill = el('span', { className: 'status-pill' }, '0 项');
        const eventsListEl = el('div', { className: 'event-list' });
        const paneEvents = el('div', { className: 'tab-pane', hidden: activeTab !== 'events' },
            el('div', { className: 'card' },
                el('div', { className: 'card-head' },
                    el('span', { className: 'card-title' }, '本房间可见活动'),
                    eventsCountPill
                ),
                eventsListEl,
                el('div', { className: 'btn-row' },
                    el('button', {
                        className: 'btn btn-sm',
                        type: 'button',
                        onClick: () => {
                            EventReminderModule.scan();
                            showToast('已重新扫描本房间红包与抽奖入口', 'info');
                        }
                    }, '立即重新扫描')
                )
            ),
            el('div', { className: 'card' },
                el('div', { className: 'card-head' },
                    el('span', { className: 'card-title' }, '提醒规则')
                ),
                createSwitchRow('eventReminderEnabled', '启用红包与抽奖扫描', '自动识别天选、红包与直播抽奖'),
                createSwitchRow('eventFreeOnly', '仅提醒明确标为免费的活动', '过滤付费或费用待确认活动'),
                createSwitchRow('eventTitleFlash', '新活动闪烁浏览器标签标题', '发现新活动时在标题提醒 15 秒')
            )
        );

        // =====================================================================
        // Tab 4: 表情增强
        // =====================================================================
        const emoteStatusPill = el('span', { className: 'status-pill blue' }, '就绪');
        const emoteStatusText = el('div', { className: 'card-sub' }, '正在初始化…');
        const emoteIdentityLine = el('div', { className: 'card-sub' }, '');
        const emotePreviewGrid = el('div', { className: 'emote-grid', hidden: true });
        const emoteReloadBtn = el('button', {
            className: 'btn btn-primary',
            type: 'button',
            onClick: async () => {
                emoteReloadBtn.disabled = true;
                try { await EmoteModule.reload(); }
                finally { emoteReloadBtn.disabled = false; }
            }
        }, IS_LIVE_HOST ? '重载本房间充电表情' : '重新检测并加载本页表情');

        const paneEmote = el('div', { className: 'tab-pane', hidden: activeTab !== 'emote' },
            el('div', { className: 'card' },
                el('div', { className: 'card-head' },
                    el('span', { className: 'card-title' }, IS_LIVE_HOST ? '直播间充电表情' : '当前页表情注入'),
                    emoteStatusPill
                ),
                emoteStatusText,
                emoteIdentityLine,
                emotePreviewGrid,
                el('div', { className: 'btn-row' }, emoteReloadBtn)
            ),
            el('div', { className: 'card' },
                el('div', { className: 'card-head' },
                    el('span', { className: 'card-title' }, '表情增强设置')
                ),
                createSwitchRow('emoteEnabled', '启用粉丝团与充电表情增强', '关闭后恢复B站原生表情面板'),
                createSwitchRow('hideLocked', '评论区隐藏无权限表情', '在视频/动态/空间评论区过滤未解锁表情'),
                createSwitchRow('emoteDebug', '控制台输出调试日志', '在 F12 控制台打印权限明细')
            )
        );

        const body = el('div', { className: 'panel-body' },
            ...(IS_LIVE_HOST ? [paneLike, paneChat, paneEvents, paneEmote] : [paneEmote])
        );

        const panel = el('section', {
            id: 'panel',
            hidden: true,
            style: 'pointer-events:auto;'
        },
            el('div', { className: 'panel-accent-bar' }),
            el('header', { className: 'panel-header' },
                el('div', { className: 'brand' },
                    el('div', { className: 'brand-icon' }, svgIcon([
                        'M7 4l3 3', 'M17 4l-3 3',
                        'M4 9a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V9z',
                        'M9 13v2', 'M15 13v2'
                    ], 16)),
                    el('div', { className: 'brand-meta' },
                        el('h2', { className: 'brand-title' }, 'B站增强面板', roomChip),
                        brandSub
                    )
                ),
                el('div', { className: 'header-actions' }, themeBtn, closeBtn)
            ),
            tabBar,
            toastEl,
            body
        );

        wrap.append(panel, capsule);

        // =====================================================================
        // 拖拽与位置记忆（按距右下边缘偏移存储，窗口缩放不丢位）
        // =====================================================================
        const POS_KEY = 'toolbox.capsulePos';
        let pos = { right: 24, bottom: 28 };
        const savedPos = gmGet(POS_KEY, null);
        if (savedPos && Number.isFinite(savedPos.right) && Number.isFinite(savedPos.bottom)) {
            pos = { right: savedPos.right, bottom: savedPos.bottom };
        }

        function clampCapsulePos() {
            const vw = window.innerWidth || 1280;
            const vh = window.innerHeight || 720;
            const rect = capsule.getBoundingClientRect();
            const w = rect.width || 130;
            const h = rect.height || 40;
            pos.right = Math.max(10, Math.min(vw - w - 10, pos.right));
            pos.bottom = Math.max(10, Math.min(vh - h - 10, pos.bottom));
            capsule.style.right = `${Math.round(pos.right)}px`;
            capsule.style.bottom = `${Math.round(pos.bottom)}px`;
        }

        function positionPanel() {
            const vw = window.innerWidth || 1280;
            const vh = window.innerHeight || 720;
            const margin = 12;

            if (capsule.hidden) {
                // 非直播页静默模式从菜单呼出：默认定位到右上角舒适区
                panel.style.right = '22px';
                panel.style.top = '72px';
                panel.style.left = 'auto';
                panel.style.bottom = 'auto';
                return;
            }

            const cap = capsule.getBoundingClientRect();
            const pw = Math.min(396, vw * 0.94);
            const ph = Math.min(630, vh * 0.84);

            // 水平对齐：胶囊靠右则面板右对齐，靠左则左对齐
            let left = cap.left + cap.width / 2 > vw / 2 ? cap.right - pw : cap.left;
            left = Math.max(margin, Math.min(vw - pw - margin, left));

            // 垂直弹出：优先上方，空间不足则下方
            const spaceAbove = cap.top - margin;
            const spaceBelow = vh - cap.bottom - margin;
            let top;
            if (spaceAbove >= Math.min(ph, 420) || spaceAbove >= spaceBelow) {
                panel.style.top = 'auto';
                panel.style.bottom = `${Math.max(margin, Math.round(vh - cap.top + 10))}px`;
            } else {
                top = Math.max(margin, Math.round(cap.bottom + 10));
                panel.style.bottom = 'auto';
                panel.style.top = `${top}px`;
            }
            panel.style.right = 'auto';
            panel.style.left = `${Math.round(left)}px`;
        }

        let dragState = null;
        capsule.addEventListener('pointerdown', (e) => {
            if (e.button !== 0) return;
            dragState = {
                pointerId: e.pointerId,
                startX: e.clientX,
                startY: e.clientY,
                startRight: pos.right,
                startBottom: pos.bottom,
                moved: false
            };
            capsule.setPointerCapture?.(e.pointerId);
        });
        capsule.addEventListener('pointermove', (e) => {
            if (!dragState || e.pointerId !== dragState.pointerId) return;
            const dx = e.clientX - dragState.startX;
            const dy = e.clientY - dragState.startY;
            if (!dragState.moved && Math.hypot(dx, dy) > 5) {
                dragState.moved = true;
                capsule.classList.add('dragging');
            }
            if (!dragState.moved) return;
            pos.right = dragState.startRight - dx;
            pos.bottom = dragState.startBottom - dy;
            clampCapsulePos();
            if (panelOpen) positionPanel();
        });
        const finishDrag = (e) => {
            if (!dragState || e.pointerId !== dragState.pointerId) return;
            const wasMoved = dragState.moved;
            dragState = null;
            capsule.classList.remove('dragging');
            capsule.releasePointerCapture?.(e.pointerId);
            if (wasMoved) {
                clampCapsulePos();
                gmSet(POS_KEY, { right: Math.round(pos.right), bottom: Math.round(pos.bottom) });
            } else {
                setPanelOpen(!panelOpen);
            }
        };
        capsule.addEventListener('pointerup', finishDrag);
        capsule.addEventListener('pointercancel', finishDrag);
        capsule.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                setPanelOpen(!panelOpen);
            }
        });

        window.addEventListener('resize', () => {
            if (!capsule.hidden) clampCapsulePos();
            if (panelOpen) positionPanel();
        });

        // =====================================================================
        // Tab 切换与面板开关
        // =====================================================================
        function switchTab(id) {
            if (!tabButtons.has(id)) return;
            activeTab = id;
            for (const [tid, btn] of tabButtons) {
                btn.classList.toggle('active', tid === id);
            }
            if (IS_LIVE_HOST) {
                paneLike.hidden = id !== 'like';
                paneChat.hidden = id !== 'chat';
                paneEvents.hidden = id !== 'events';
            }
            paneEmote.hidden = id !== 'emote';
            if (id === 'events') EventReminderModule.clearTitle();
            renderAll();
        }

        function setPanelOpen(open, targetTab) {
            panelOpen = Boolean(open);
            panel.hidden = !panelOpen;
            capsule.setAttribute('aria-expanded', String(panelOpen));
            if (panelOpen) {
                if (targetTab && tabButtons.has(targetTab)) switchTab(targetTab);
                if (activeTab === 'events') EventReminderModule.clearTitle();
                positionPanel();
                renderAll();
            }
        }

        // =====================================================================
        // 渲染各模块状态到 UI
        // =====================================================================
        function syncFormControls() {
            for (const [name, input] of switchInputs) {
                const v = Boolean(Config.get(name));
                if (input.checked !== v) input.checked = v;
            }
            for (const [name, input] of numberInputs) {
                if (shadow.activeElement === input) continue;
                const v = String(Config.get(name));
                if (input.value !== v) input.value = v;
            }
        }

        function renderCapsuleAndHeader() {
            if (IS_LIVE_HOST) {
                const like = AutoLikeModule.getState();
                const ev = EventReminderModule.getState();
                const max = Config.get('maxLikeNumber');
                roomChip.textContent = like.roomId ? `房间 ${like.roomId}` : '直播间';

                capDot.className = 'cap-dot' + (
                    like.phase === 'running' ? ' running'
                    : like.phase === 'limit' ? ' limit'
                    : like.phase === 'deferred' || like.phase === 'error' ? ' warn'
                    : ''
                );
                capText.textContent = Config.get('autoLikeEnabled')
                    ? `赞 ${like.roomCount}/${max}`
                    : '点赞暂停';

                const evCount = ev.items.length;
                capBadge.hidden = evCount === 0;
                capBadge.textContent = `🎁 ${evCount}`;
                tabEventPill.hidden = evCount === 0;
                tabEventPill.textContent = String(evCount);
            } else {
                const em = EmoteModule.getState();
                roomChip.textContent = em.mid ? `UP ${em.mid}` : '主站';
                capDot.className = 'cap-dot' + (Config.get('emoteEnabled') ? ' running' : '');
                capText.textContent = '表情增强';
            }
        }

        function renderLikePane() {
            if (!IS_LIVE_HOST) return;
            const s = AutoLikeModule.getState();
            const max = Config.get('maxLikeNumber');
            const pct = max > 0 ? Math.min(100, Math.round((s.roomCount / max) * 100)) : 100;

            likeBigNum.textContent = String(s.roomCount);
            likeDenom.textContent = `/ ${max}`;
            likeTotalText.textContent = `${s.date} 全站累计 ${s.totalCount} 次`;
            likeProgressFill.style.width = `${pct}%`;
            likeStatusDesc.textContent = s.statusText;

            const pillMap = {
                running:  { text: '运行中', cls: 'ok' },
                limit:    { text: '今日已满', cls: 'blue' },
                deferred: { text: '弹窗暂缓', cls: 'warn' },
                paused:   { text: '已暂停', cls: '' },
                waiting:  { text: '等待就绪', cls: '' },
                error:    { text: '异常', cls: 'pink' }
            };
            const p = pillMap[s.phase] || { text: '就绪', cls: '' };
            likeStatusPill.textContent = p.text;
            likeStatusPill.className = `status-pill ${p.cls}`;

            const enabled = Config.get('autoLikeEnabled');
            likeToggleBtn.textContent = enabled ? '暂停自动点赞' : '继续自动点赞';
        }

        function renderChatPane() {
            if (!IS_LIVE_HOST) return;
            const snap = ChatStatsModule.getSnapshot(chatSearchInput.value);
            chatScopeText.textContent = snap.room
                ? `${formatClock(snap.started)} 起 · ${snap.connected ? '已连接' : '等待聊天框'}`
                : '等待进入房间';
            chatKpiTotal.textContent = String(snap.total);
            chatKpiRate.textContent = String(snap.rate);
            chatKpiChant.textContent = String(snap.chants);
            chatSplitNote.textContent = `普通 ${snap.normal} · 口令 ${snap.chants}`;

            if (snap.room && chatRulesRoomSynced !== snap.room) {
                chatRulesRoomSynced = snap.room;
                chatRulesInput.value = snap.rules;
            }

            // 柱状图
            chatBars.replaceChildren();
            const maxBin = Math.max(1, ...snap.bins);
            snap.bins.forEach((count, index) => {
                const older = snap.bins.length - index;
                const interval = older === 1 ? '近 1 分钟' : `${older}–${older - 1} 分钟前`;
                const label = `${interval}：${count} 条弹幕`;
                const height = count ? `max(2px, ${(count / maxBin) * 100}%)` : '0px';
                chatBars.appendChild(el('div', {
                    className: 'bar-col',
                    role: 'listitem',
                    'aria-label': label,
                    title: label,
                    style: `--bar-height:${height}`
                },
                    el('div', { className: 'bar-fill', 'aria-hidden': 'true' }),
                    el('span', { className: 'bar-value' }, String(count))
                ));
            });

            // 表情排行
            const rankSignature = JSON.stringify(snap.rank);
            if (chatRankSignature !== rankSignature) {
                chatRankSignature = rankSignature;
                chatRankList.replaceChildren();
                if (!snap.rank.length) {
                    chatRankList.appendChild(el('div', { className: 'empty-hint' }, '暂未统计到表情弹幕'));
                } else {
                    snap.rank.forEach((item, i) => {
                        const name = el('span', { className: 'rank-name', title: item.name }, item.name);
                        const emoji = item.image ? el('img', {
                            className: 'rank-image',
                            alt: item.name,
                            title: item.name,
                            onError: (event) => event.currentTarget.replaceWith(name),
                            src: item.image
                        }) : name;
                        chatRankList.appendChild(
                            el('div', { className: 'rank-item' },
                                el('div', { className: 'rank-left' },
                                    el('span', { className: 'rank-idx' }, String(i + 1)),
                                    emoji,
                                    item.type ? el('span', { className: 'rank-tag' }, item.type) : null
                                ),
                                el('span', { className: 'rank-cnt' }, `${item.count} 次`)
                            )
                        );
                    });
                }
            }

            // 最近弹幕
            chatFeed.replaceChildren();
            if (!snap.recent.length) {
                chatFeed.appendChild(el('div', { className: 'empty-hint' },
                    chatSearchInput.value.trim() ? '没有匹配的弹幕记录' : '等待新弹幕…'
                ));
            } else {
                for (const r of snap.recent) {
                    chatFeed.appendChild(
                        el('div', { className: `feed-line${r.isChant ? ' chant' : ''}` },
                            el('span', { className: 'feed-time' }, formatClock(r.time)),
                            r.user ? el('span', { className: 'feed-user' }, `${r.user}:`) : null,
                            document.createTextNode(r.text)
                        )
                    );
                }
            }
            chatCsvBtn.disabled = !snap.retained;
        }

        function renderEventsPane() {
            if (!IS_LIVE_HOST) return;
            const st = EventReminderModule.getState();
            eventsCountPill.textContent = st.enabled ? `${st.items.length} 项` : '已关闭';
            eventsCountPill.className = `status-pill ${st.items.length ? 'pink' : ''}`;

            eventsListEl.replaceChildren();
            if (!st.enabled) {
                eventsListEl.appendChild(el('div', { className: 'empty-hint' }, '活动扫描提醒已关闭，可在下方重新开启。'));
                return;
            }
            if (!st.items.length) {
                eventsListEl.appendChild(el('div', { className: 'empty-hint' },
                    st.freeOnly ? '尚未发现明确标为免费的活动。' : '当前房间暂未检测到可见的红包或抽奖入口。'
                ));
                return;
            }
            for (const item of st.items) {
                const goBtn = el('button', {
                    className: 'btn btn-sm btn-primary',
                    type: 'button',
                    disabled: !item.entry,
                    onClick: () => EventReminderModule.locate(item)
                }, item.entry ? '定位网页入口' : '仅发现活动提示');

                eventsListEl.appendChild(
                    el('div', { className: 'event-card' },
                        el('div', { className: 'event-top' },
                            el('span', { className: 'event-kind' }, item.kind),
                            el('span', { className: 'event-timer' }, item.stamp ? `倒计时 ${item.stamp}` : '时间待确认')
                        ),
                        item.prize ? el('div', { className: 'event-prize' }, `奖品：${item.prize}`) : null,
                        el('div', { className: 'event-meta' }, item.terms.label),
                        el('div', { className: 'btn-row' }, goBtn)
                    )
                );
            }
        }

        function renderEmotePane() {
            const st = EmoteModule.getState();
            const enabled = Config.get('emoteEnabled');

            if (IS_LIVE_HOST) {
                emoteStatusPill.textContent = !enabled ? '已关闭'
                    : st.liveLoading ? '加载中'
                    : st.liveCount > 0 ? `${st.liveCount} 个` : '无数据';
                emoteStatusPill.className = `status-pill ${!enabled ? '' : st.liveCount > 0 ? 'ok' : 'blue'}`;
                emoteStatusText.textContent = enabled ? st.liveStatus : '表情增强已关闭（当前显示B站原生表情）';
                emoteIdentityLine.textContent = st.anchorUid
                    ? `主播 UID ${st.anchorUid} · 充电权益：${st.liveLocked ? '未充电（预览）' : '已充电（可用）'}`
                    : (st.roomId ? `房间 ${st.roomId}` : '');

                emotePreviewGrid.replaceChildren();
                if (st.livePreviews.length && enabled) {
                    emotePreviewGrid.hidden = false;
                    for (const em of st.livePreviews) {
                        emotePreviewGrid.appendChild(
                            el('div', { className: `emote-thumb${em.unlocked ? '' : ' locked'}`, title: em.name },
                                el('img', { src: em.url, alt: em.name, loading: 'lazy' })
                            )
                        );
                    }
                } else {
                    emotePreviewGrid.hidden = true;
                }
            } else {
                emoteStatusPill.textContent = !enabled ? '已关闭'
                    : st.commentLoading ? '加载中'
                    : (st.upTotal + st.upowerTotal) > 0 ? '已就绪' : '无数据';
                emoteStatusPill.className = `status-pill ${!enabled ? '' : (st.upTotal + st.upowerTotal) > 0 ? 'ok' : 'blue'}`;
                emoteStatusText.textContent = enabled ? st.commentStatus : '表情增强已关闭';
                emoteIdentityLine.textContent = st.mid
                    ? `身份：${st.tierName}${st.guard.medalLevel ? ` · 勋章 Lv${st.guard.medalLevel}` : ''} · 粉丝团 ${st.upUnlocked}/${st.upTotal} · 充电 ${st.upowerTotal} (${st.upowerLocked ? '锁定' : '可用'})`
                    : '请在视频页、动态详情页或 UP 主空间打开以检测身份';

                emotePreviewGrid.replaceChildren();
                if (st.commentPreviews.length && enabled) {
                    emotePreviewGrid.hidden = false;
                    for (const em of st.commentPreviews) {
                        emotePreviewGrid.appendChild(
                            el('div', { className: `emote-thumb${em.unlocked ? '' : ' locked'}`, title: em.name },
                                el('img', { src: em.url, alt: em.name, loading: 'lazy' })
                            )
                        );
                    }
                } else {
                    emotePreviewGrid.hidden = true;
                }
            }
        }

        function renderAll() {
            syncFormControls();
            renderCapsuleAndHeader();
            if (!panelOpen) return;
            if (activeTab === 'like') renderLikePane();
            else if (activeTab === 'chat') renderChatPane();
            else if (activeTab === 'events') renderEventsPane();
            else if (activeTab === 'emote') renderEmotePane();
        }

        // ---- 挂载与全屏适配 ----
        function mountHost() {
            const target = document.fullscreenElement || document.documentElement;
            if (target && host.parentElement !== target) target.appendChild(host);
            if (IS_LIVE_HOST) {
                const inRoom = isLiveRoomHostFrame();
                capsule.hidden = !inRoom;
                if (!inRoom && panelOpen) setPanelOpen(false);
                if (inRoom) clampCapsulePos();
            }
        }

        document.addEventListener('fullscreenchange', () => {
            mountHost();
            if (panelOpen) positionPanel();
        });

        applyTheme();
        mountHost();
        renderAll();

        Config.on('*', (name) => {
            if (name === 'themeMode') applyTheme();
            renderAll();
        });
        uiSubscribers.add(() => renderAll());
        onRouteChange(() => {
            mountHost();
            renderAll();
        });

        return {
            toggle: (tab) => setPanelOpen(!panelOpen, tab),
            open: (tab) => setPanelOpen(true, tab),
            close: () => setPanelOpen(false),
            mountHost
        };
    }

    // =========================================================================
    // 8. 脚本猫扩展菜单管理与启动入口
    // =========================================================================
    let menuIds = [];
    let panelApi = null;

    function rebuildMenuCommands() {
        if (typeof GM_registerMenuCommand !== 'function') return;
        for (const id of menuIds) {
            try { if (typeof GM_unregisterMenuCommand === 'function') GM_unregisterMenuCommand(id); } catch { /* ignore */ }
        }
        menuIds = [];

        const register = (title, fn) => {
            try {
                const id = GM_registerMenuCommand(title, fn);
                if (id !== undefined) menuIds.push(id);
            } catch { /* ignore */ }
        };

        register('🎛️ 打开 / 收起B站增强控制面板', () => {
            if (!panelApi) panelApi = mountControlPanel();
            panelApi?.toggle();
        });

        if (IS_LIVE_HOST && isLiveRoomHostFrame()) {
            const likeOn = Config.get('autoLikeEnabled');
            register(likeOn ? '⏸️ 暂停直播自动点赞' : '▶️ 恢复直播自动点赞', () => {
                Config.set('autoLikeEnabled', !likeOn);
                showToast(!likeOn ? '已恢复自动点赞' : '已暂停自动点赞', 'info');
            });
            register('🔄 重载本房间充电表情', () => {
                void EmoteModule.reload();
            });
        }
    }

    function bootDomFeatures() {
        if (IS_LIVE_HOST) {
            const tryStartLive = () => {
                if (!isLiveRoomHostFrame()) {
                    panelApi?.mountHost();
                    AutoLikeModule.syncRoom();
                    return;
                }
                AutoLikeModule.start();
                ChatStatsModule.start();
                EventReminderModule.start();
                if (!panelApi) panelApi = mountControlPanel();
                else panelApi.mountHost();
                rebuildMenuCommands();
            };
            tryStartLive();
            onRouteChange(tryStartLive);
            // 兼容活动直播间外层延迟插入 /blanc/ iframe 的场景
            setTimeout(tryStartLive, 1200);
            setTimeout(tryStartLive, 3500);
        } else if (IS_TOP_WINDOW) {
            panelApi = mountControlPanel();
            rebuildMenuCommands();
        }

        Config.on('autoLikeEnabled', rebuildMenuCommands);
    }

    onDomReady(bootDomFeatures);
})();
