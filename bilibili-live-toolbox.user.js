// ==UserScript==
// @name         B站综合增强控制面板（表情 · 点赞 · 弹幕统计 · 礼物SC · 活动提醒）
// @namespace    bilibili.toolbox.scriptcat
// @version      2.3.0
// @updateURL    https://github.com/Madeline931/BilibiliLiveToolbox/releases/latest/download/bilibili-live-toolbox.user.js
// @downloadURL  https://github.com/Madeline931/BilibiliLiveToolbox/releases/latest/download/bilibili-live-toolbox.user.js
// @description  整合B站粉丝团/充电表情增强、直播自动点赞、弹幕实时统计导出、礼物与SC本地历史记录、红包与抽奖活动提醒的统一控制面板（粉蓝毛玻璃UI，亮暗主题，参数实时生效）。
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
// @grant        GM_xmlhttpRequest
// @connect      127.0.0.1
// @connect      localhost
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
记录设置:
    liveRecordsEnabled:
        title: 启用礼物与SC本地记录
        description: 通过直播消息流自动将礼物与 SC 持久化保存到本浏览器 IndexedDB
        type: checkbox
        default: true
    ignoreFreeGifts:
        title: 忽略免费礼物（小心心 / 辣条 / 灯牌等）
        description: 开启后仅记录付费金瓜子礼物与SC（默认关闭以记录全部送礼）
        type: checkbox
        default: false
表情增强:
    emoteEnabled:
        title: 启用粉丝团与充电表情增强
        description: 评论区注入 UP 粉丝团/充电表情，直播间注入充电表情
        type: checkbox
        default: true
    hideLocked:
        title: 评论区隐藏无权限表情
        description: 开启后在视频/动态/空间评论区不再展示未解锁的粉丝团表情
        type: checkbox
        default: false
    emoteDebug:
        title: 控制台输出调试日志
        description: 在开发者工具中打印表情权限明细与消息解析异常日志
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
    // 1. 双向同步配置中心（兼容篡改猴/脚本猫等脚本管理器存储键）
    // =========================================================================
    const CONFIG_SCHEMA = {
        autoLikeEnabled:        { key: '点赞设置.autoLikeEnabled',        type: 'boolean', default: true },
        likeClickDelayMinRange: { key: '点赞设置.likeClickDelayMinRange', type: 'number',  default: 2000, min: 500, max: 600000 },
        likeClickDelayMaxRange: { key: '点赞设置.likeClickDelayMaxRange', type: 'number',  default: 5000, min: 500, max: 600000 },
        onlyLikeFollow:         { key: '点赞设置.onlyLikeFollow',         type: 'boolean', default: true },
        maxLikeNumber:          { key: '点赞设置.maxLikeNumber',          type: 'number',  default: 330,  min: 0,   max: 1000 },
        showLikeAnimation:      { key: '样式设置.showLikeAnimation',      type: 'boolean', default: false },
        showLikeCountText:      { key: '样式设置.showLikeCountText',      type: 'boolean', default: true },
        liveRecordsEnabled:     { key: '记录设置.liveRecordsEnabled',     type: 'boolean', default: true },
        ignoreFreeGifts:        { key: '记录设置.ignoreFreeGifts',        type: 'boolean', default: false },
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
    const configListeners = new Map();
    const anyConfigListeners = new Set();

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
        if (document.querySelector('iframe[src*="/blanc/"]')) return false;
        return Boolean(getLiveRoomId());
    }

    function formatClock(ts) {
        return new Date(ts).toLocaleTimeString('zh-CN', { hour12: false });
    }

    function formatCompactDateTime(ts) {
        const d = new Date(ts);
        const now = new Date();
        const sameDay = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
        if (sameDay) return formatClock(ts);
        const pad = (n) => String(n).padStart(2, '0');
        return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
    }

    function formatYuan(value) {
        if (value == null || !Number.isFinite(value)) return '';
        const rounded = Math.round(value * 100) / 100;
        return Number.isInteger(rounded) ? `¥${rounded}` : `¥${rounded.toFixed(rounded * 10 % 1 === 0 ? 1 : 2)}`;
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

    function csvCell(value) {
        let s = String(value ?? '');
        if (/^[\s]*[=+@\-\t\r]/.test(s)) s = "'" + s;
        return '"' + s.replaceAll('"', '""') + '"';
    }

    function downloadCsv(filename, rows) {
        const blob = new Blob(['\uFEFF', rows.map(row => row.map(csvCell).join(',')).join('\r\n')], {
            type: 'text/csv;charset=utf-8'
        });
        downloadBlob(filename, blob);
    }

    function downloadBlob(filename, blob) {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 3000);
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

    // ---- 用户荣耀等级 & 粉丝牌解析、跨模块共享缓存与分色徽章 ----
    const UserBadgeCache = (() => {
        const byUid = new Map();
        const byName = new Map();
        const sessionUids = new Map();
        let identityRoom = '';
        let identityStarted = 0;

        function setIdentityRoom(room) {
            if (identityRoom === room) return;
            identityRoom = room;
            identityStarted = Date.now();
            sessionUids.clear();
        }

        function recordIdentity(record) {
            const uid = String(record.uid || '').trim();
            if (/^[1-9]\d*$/.test(uid)) return { uid, uidInferred: Boolean(record.uidInferred) };
            const observedUid = sessionUids.get(String(record.user || '').trim());
            if (observedUid && record.room === identityRoom && record.time >= identityStarted) {
                return { uid: observedUid, uidInferred: true };
            }
            return { uid: '', uidInferred: false };
        }

        function cleanBadge(raw, explicitUid = '') {
            if (!raw || typeof raw !== 'object') {
                const u = String(explicitUid || '').trim();
                return (u && u !== '0') ? { uid: u, wealthLevel: 0, medalName: '', medalLevel: 0, medalGuard: 0, guardLevel: 0, guardRoom: '' } : null;
            }
            const uid = String(raw.uid || explicitUid || '').trim();
            const cleanUid = (uid && uid !== '0') ? uid : '';
            const wealthLevel = Math.max(0, Math.round(Number(raw.wealthLevel) || 0));
            const medalName = String(raw.medalName || '').trim().slice(0, 16);
            const medalLevel = Math.max(0, Math.round(Number(raw.medalLevel) || 0));
            const medalGuard = Math.max(0, Math.round(Number(raw.medalGuard) || 0));
            const guardLevel = Math.max(0, Math.min(3, Math.round(Number(raw.guardLevel) || 0)));
            const guardRoom = guardLevel > 0 ? String(raw.guardRoom || '') : '';
            if (!cleanUid && !wealthLevel && !(medalName && medalLevel > 0) && !guardLevel) return null;
            return { uid: cleanUid, wealthLevel, medalName, medalLevel, medalGuard, guardLevel, guardRoom };
        }

        function merge(prev, next, currentRoom = '') {
            if (!prev) return next;
            if (!next) return prev;
            const roomKey = String(currentRoom || next.guardRoom || prev.guardRoom || '');
            let guardLevel = 0;
            let guardRoom = '';
            if (next.guardLevel > 0 && (!roomKey || !next.guardRoom || next.guardRoom === roomKey)) {
                guardLevel = next.guardLevel;
                guardRoom = next.guardRoom || roomKey;
            } else if (prev.guardLevel > 0 && (!roomKey || !prev.guardRoom || prev.guardRoom === roomKey)) {
                guardLevel = prev.guardLevel;
                guardRoom = prev.guardRoom || roomKey;
            }
            return {
                uid: next.uid || prev.uid || '',
                wealthLevel: next.wealthLevel || prev.wealthLevel || 0,
                medalName: (next.medalName && next.medalLevel > 0) ? next.medalName : (prev.medalName || ''),
                medalLevel: (next.medalName && next.medalLevel > 0) ? next.medalLevel : (prev.medalLevel || 0),
                medalGuard: (next.medalName && next.medalLevel > 0) ? (next.medalGuard || 0) : (prev.medalGuard || 0),
                guardLevel,
                guardRoom
            };
        }

        function remember(uid, user, badge, room = '', observeIdentity = true) {
            const observedUid = String(uid || '').trim();
            const name = String(user || '').trim();
            if (observeIdentity && room && room === getLiveRoomId() && /^[1-9]\d*$/.test(observedUid)
                && name && name !== '未知用户') {
                setIdentityRoom(room);
                if (!sessionUids.has(name)) {
                    sessionUids.set(name, observedUid);
                    if (sessionUids.size > 4000) sessionUids.delete(sessionUids.keys().next().value);
                } else if (sessionUids.get(name) !== observedUid) {
                    sessionUids.set(name, null);
                }
            }
            const roomKey = String(room || '');
            const cleaned = cleanBadge(badge && roomKey && badge.guardLevel && !badge.guardRoom
                ? { ...badge, guardRoom: roomKey } : badge, uid);
            if (!cleaned) return null;
            const uidKey = cleaned.uid || (uid ? String(uid).trim() : '');
            const nameKey = user ? String(user).trim().toLowerCase() : '';
            const merged = merge(
                (uidKey && byUid.get(uidKey)) || (nameKey && byName.get(nameKey)) || null,
                cleaned,
                roomKey
            );
            if (uidKey && uidKey !== '0') {
                byUid.set(uidKey, merged);
                if (byUid.size > 4000) byUid.delete(byUid.keys().next().value);
            }
            if (nameKey && nameKey !== '未知用户') {
                byName.set(nameKey, merged);
                if (byName.size > 4000) byName.delete(byName.keys().next().value);
            }
            return merged;
        }

        function resolve(uid, user, ownBadge, room = '', observeIdentity = true) {
            const roomKey = String(room || '');
            const own = cleanBadge(ownBadge && roomKey && ownBadge.guardLevel && !ownBadge.guardRoom
                ? { ...ownBadge, guardRoom: roomKey } : ownBadge, uid);
            const uidKey = own?.uid || (uid ? String(uid).trim() : '');
            const nameKey = user ? String(user).trim().toLowerCase() : '';
            const named = nameKey && byName.get(nameKey);
            const cached = (uidKey && byUid.get(uidKey)) || (named && (!uidKey || !named.uid || named.uid === uidKey) ? named : null);
            const merged = merge(cached, own, roomKey);
            if (own) remember(uidKey, user, merged, roomKey, observeIdentity);
            if (!merged) return { uid: '', wealthLevel: 0, medalName: '', medalLevel: 0, medalGuard: 0, guardLevel: 0 };
            const effectiveGuard = (merged.guardLevel > 0 && (!roomKey || !merged.guardRoom || merged.guardRoom === roomKey))
                ? merged.guardLevel : 0;
            return {
                uid: merged.uid || '',
                wealthLevel: merged.wealthLevel,
                medalName: merged.medalName,
                medalLevel: merged.medalLevel,
                medalGuard: merged.medalGuard,
                guardLevel: effectiveGuard
            };
        }

        return { remember, resolve, recordIdentity, setIdentityRoom };
    })();

    function parseGuardNumber(raw) {
        const n = Number(raw);
        return (n === 1 || n === 2 || n === 3) ? n : 0;
    }

    function detectGuardFromClassOrSrc(str) {
        const s = String(str || '');
        if (/(?:guard|privilege)[-_]?(?:level[-_]?)?1\b|总督/i.test(s)) return 1;
        if (/(?:guard|privilege)[-_]?(?:level[-_]?)?2\b|提督/i.test(s)) return 2;
        if (/(?:guard|privilege)[-_]?(?:level[-_]?)?3\b|舰长/i.test(s)) return 3;
        return 0;
    }

    function extractDomBadges(row) {
        if (!row || row.nodeType !== 1) return { wealthLevel: 0, medalName: '', medalLevel: 0, medalGuard: 0, guardLevel: 0 };
        let wealthLevel = Number(row.getAttribute('data-wealth-level')) || 0;
        if (!wealthLevel) {
            const wEl = row.querySelector('.wealth-medal-ctnr, .wealth-level, [class*="wealth-medal"], [class*="honor-level"]');
            if (wEl) {
                const text = [wEl.textContent, wEl.getAttribute('title'), wEl.getAttribute('aria-label'),
                    wEl.querySelector('img')?.alt, wEl.querySelector('img')?.title].filter(Boolean).join(' ');
                const m = text.match(/(\d{1,3})/);
                if (m) wealthLevel = Number(m[1]) || 0;
            }
        }
        let medalName = (row.getAttribute('data-medal-name') || '').trim();
        let medalLevel = Number(row.getAttribute('data-medal-level')) || 0;
        let medalGuard = parseGuardNumber(row.getAttribute('data-medal-guard'));
        let guardLevel = parseGuardNumber(
            row.getAttribute('data-guard') ||
            row.getAttribute('data-guard-level') ||
            row.getAttribute('data-privilege-type')
        ) || detectGuardFromClassOrSrc(row.className);

        if (!guardLevel) {
            const gEl = row.querySelector('.guard-icon, [class*="guard-level-"], img[src*="guard"], [title="总督"], [title="提督"], [title="舰长"]');
            if (gEl && !gEl.closest('.fans-medal-item, .fans-medal-item-ctnr')) {
                guardLevel = detectGuardFromClassOrSrc(
                    [gEl.className, gEl.getAttribute('src'), gEl.getAttribute('title'), gEl.getAttribute('alt')].filter(Boolean).join(' ')
                );
            }
        }

        const mWrap = row.querySelector('.fans-medal-item-ctnr, .fans-medal-item');
        if (mWrap) {
            if (!medalName) {
                medalName = (mWrap.querySelector('.fans-medal-content, .fans-medal-label')?.textContent || '').trim();
            }
            if (!medalLevel) {
                const lvText = (mWrap.querySelector('.fans-medal-level')?.textContent || '').trim();
                const m = lvText.match(/(\d{1,3})/);
                if (m) medalLevel = Number(m[1]) || 0;
            }
            if (!medalGuard) {
                const gImg = mWrap.querySelector('img[src*="guard"], .guard-icon, [class*="guard-level-"]');
                const gSrc = [gImg?.getAttribute('src'), gImg?.className, gImg?.getAttribute('title'), mWrap.className].filter(Boolean).join(' ');
                medalGuard = detectGuardFromClassOrSrc(gSrc);
            }
        }
        // 若行本身带有大航海样式但未标具体级别，可回退到勋章大航海等级
        if (!guardLevel && medalGuard && /guard-danmaku|guard-row/i.test(row.className || '')) {
            guardLevel = medalGuard;
        }
        return { wealthLevel, medalName, medalLevel, medalGuard, guardLevel };
    }

    function extractWsBadges(data) {
        if (!data || typeof data !== 'object') return { wealthLevel: 0, medalName: '', medalLevel: 0, medalGuard: 0, guardLevel: 0 };
        const uinfo = data.sender_uinfo || data.uinfo || {};
        const wealthLevel = Number(
            data.wealth_level ??
            uinfo.wealth?.level ??
            data.user_info?.wealth_level ??
            0
        ) || 0;
        const mInfo = data.medal_info || {};
        const uMedal = uinfo.medal || {};
        const medalName = String(mInfo.medal_name || uMedal.name || '').trim();
        const medalLevel = Number(mInfo.medal_level ?? uMedal.level ?? 0) || 0;
        const medalGuard = parseGuardNumber(mInfo.guard_level ?? uMedal.guard_level ?? 0);
        const guardLevel = parseGuardNumber(data.guard_level ?? uinfo.guard?.level ?? data.user_info?.guard_level ?? 0);
        return { wealthLevel, medalName, medalLevel, medalGuard: medalGuard || guardLevel, guardLevel };
    }

    function extractDanmuWsBadges(parsed) {
        const info = parsed?.info;
        if (!Array.isArray(info)) return null;
        const metaUser = info[0]?.[15]?.user || {};
        const userTuple = Array.isArray(info[2]) ? info[2] : [];
        const medalTuple = Array.isArray(info[3]) ? info[3] : [];
        const wealthTuple = Array.isArray(info[16]) ? info[16] : [];
        const uid = String(userTuple[0] ?? metaUser.uid ?? '').trim();
        const user = String(userTuple[1] ?? metaUser.base?.name ?? '').trim();
        if (!uid && !user) return null;
        const wealthLevel = Number(wealthTuple[0] ?? metaUser.wealth?.level ?? 0) || 0;
        const medalLevel = Number(medalTuple[0] ?? metaUser.medal?.level ?? 0) || 0;
        const medalName = String(medalTuple[1] ?? metaUser.medal?.name ?? '').trim();
        const medalGuard = parseGuardNumber(medalTuple[10] ?? metaUser.medal?.guard_level ?? 0);
        const guardLevel = parseGuardNumber(info[7] ?? metaUser.guard?.level ?? 0);
        return { uid, user, wealthLevel, medalName, medalLevel, medalGuard, guardLevel };
    }

    function getWealthTierClass(level) {
        const lv = Number(level) || 0;
        if (lv >= 60) return 'wl-t6';
        if (lv >= 50) return 'wl-t5';
        if (lv >= 40) return 'wl-t4';
        if (lv >= 30) return 'wl-t3';
        if (lv >= 20) return 'wl-t2';
        if (lv >= 10) return 'wl-t1';
        return 'wl-t0';
    }

    // 粉丝牌每 10 级分色（对应 B 站官方 1-9 / 10-19 / 20-29 / 30-39 / 40-49 / 50-59 / 60-69 / 70-79 / 80+ 阶梯）
    function getMedalTierClass(level) {
        const lv = Number(level) || 0;
        if (lv >= 80) return 'md-t8';
        if (lv >= 70) return 'md-t7';
        if (lv >= 60) return 'md-t6';
        if (lv >= 50) return 'md-t5';
        if (lv >= 40) return 'md-t4';
        if (lv >= 30) return 'md-t3';
        if (lv >= 20) return 'md-t2';
        if (lv >= 10) return 'md-t1';
        return 'md-t0';
    }

    function buildUserBadgeNodes(badge) {
        const nodes = [];
        if (!badge) return nodes;
        if (badge.wealthLevel > 0) {
            nodes.push(el('span', {
                className: `ub-wealth ${getWealthTierClass(badge.wealthLevel)}`,
                title: `荣耀等级 Lv.${badge.wealthLevel}`
            }, el('span', { className: 'ub-gem', 'aria-hidden': 'true' }, '✦'), String(badge.wealthLevel)));
        }
        if (badge.medalName && badge.medalLevel > 0) {
            nodes.push(el('span', {
                className: `ub-medal ${getMedalTierClass(badge.medalLevel)}`,
                title: `粉丝勋章：${badge.medalName} Lv.${badge.medalLevel}`
            },
                el('span', { className: 'ub-medal-name' }, badge.medalName),
                el('span', { className: 'ub-medal-lv' }, String(badge.medalLevel))
            ));
        }
        if (badge.guardLevel >= 1 && badge.guardLevel <= 3) nodes.push(el("span", {className: "guard-role g" + badge.guardLevel}, ["","总督","提督","舰长"][badge.guardLevel]));
        return nodes;
    }

    function formatMedalCsv(item) {
        return item?.medalName && item?.medalLevel > 0 ? `${item.medalName} Lv${item.medalLevel}` : '';
    }

    // =========================================================================
    // 3. 模块一：表情增强与直播表情目录（document-start 立即注入拦截器）
    // =========================================================================
    function liveEmojiId(value) {
        return String(value || '').trim().replace(/^upower_(?=\[)/i, '').replace(/^\[(.*)\]$/, '$1');
    }

    function liveEmojiType(value, imageUrl = '') {
        const id = liveEmojiId(value);
        if (/^room_\d+_\d+$/i.test(id)) return '房间';
        if (/^UPOWER_\d+_.+/i.test(id)) return '充电';
        if (/^UP_\d+_.+/i.test(id)) return '粉丝团';
        if (/^(?:official|emoji|sys|default|common|general)_\d+(?:_\d+)*$/i.test(id)) return '通用';
        if (imageUrl && /\/bfs\/emote\//i.test(imageUrl)) return '通用';
        return '';
    }

    function liveEmojiName(value) {
        return liveEmojiId(value).replace(/^(?:UPOWER|UP)_\d+_/i, '').toLowerCase();
    }

    function displayEmojiName(value){
        const name=liveEmojiId(value).replace(/^(?:UPOWER|UP)_\d+_/i,'').trim();
        if(/^(?:[oOtTqQxX]|[>\-^=._<])_(?:[oOtTqQxX]|[>\-^=._<])$/.test(name.replace(/\s+/g,'')))return name;
        const i=name.lastIndexOf('_'),prefix=name.slice(0,i).trim(),suffix=name.slice(i+1).trim();
        return i>=0&&suffix&&(/[\p{Script=Han}]/u.test(prefix)||prefix.length>=3&&/[a-z0-9]/i.test(prefix))?suffix:name;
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
        let ensureLiveEmojiCatalog = () => {};

        const state = {
            mode: IS_LIVE_HOST ? 'live' : 'comment',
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
                const roomData = await requestJson(`https://api.live.bilibili.com/room/v2/Room/room_id_by_uid?uid=${mid}`);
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

            function classifyLivePackage(pkg) {
                const name = String(pkg?.pkg_name || '').trim();
                const desc = String(pkg?.pkg_descript || '').trim();
                const typeNum = Number(pkg?.pkg_type);
                if (/充电/.test(name) || /充电/.test(desc)) return '充电';
                if (/房间/.test(name)) return '房间';
                if (/粉丝团|大航海|舰长/.test(name)) return '粉丝团';
                if (/^(?:官方|默认|通用|系统|基础|小黄脸|颜文字|热词|大表情|bilibili)/i.test(name) ||
                    /(?:官方|通用|系统|默认)表情/.test(desc) ||
                    typeNum === 1 || typeNum === 2 || typeNum === 3) {
                    return '通用';
                }
                return '';
            }

            function rememberLiveEmojis(packages, current) {
                if (current !== roomScope() || !Array.isArray(packages)) return;
                for (const pkg of packages) {
                    if (!Array.isArray(pkg?.emoticons)) continue;
                    const packageType = classifyLivePackage(pkg);
                    if (packageType === '通用' && pkg.emoticons.length) current.hasOfficial = true;
                    for (const item of pkg.emoticons) {
                        const id = liveEmojiId(item?.emoticon_unique);
                        const name = String(item?.emoji || item?.descript || id).trim();
                        if (!id && !name) continue;
                        const image = liveEmojiUrl(item.url);
                        const candidate = {
                            id: id || name,
                            name: name || id,
                            image,
                            type: liveEmojiType(id, image) || packageType
                        };
                        if (id) current.byId.set(id.toLowerCase(), candidate);
                        if (image) {
                            const imageKey = liveEmojiImageKey(image);
                            if (!current.byImage.has(imageKey) || current.byImage.get(imageKey)?.id === candidate.id) {
                                current.byImage.set(imageKey, candidate);
                            } else {
                                current.byImage.set(imageKey, null);
                            }
                        }

                        const nameKey = liveEmojiName(candidate.name);
                        if (nameKey) {
                            if (!current.byName.has(nameKey) || current.byName.get(nameKey)?.id === candidate.id) {
                                current.byName.set(nameKey, candidate);
                            } else {
                                current.byName.set(nameKey, null);
                            }
                        }
                    }
                }
            }

            lookupLiveEmoji = ({ id, name, image }) => {
                const current = roomScope();
                const byId = id && current.byId.get(liveEmojiId(id).toLowerCase());
                if (byId) return byId;
                const byImage = image && current.byImage.get(liveEmojiImageKey(image));
                if (byImage) return byImage;
                const byName = name && current.byName.get(liveEmojiName(name));
                if (byName && (!image || byName.type === '通用' || !id)) return byName;
                return null;
            };

            ensureLiveEmojiCatalog = (roomId) => {
                const current = roomScope();
                if (!roomId || current.hasOfficial || Date.now() < (current.nextCatalogAttempt || 0)) return;
                current.nextCatalogAttempt = Date.now() + 30000;
                const initial = pageWin.__NEPTUNE_IS_MY_WAIFU__?.roomInfoRes?.data?.room_info;
                const matchesRoom = [initial?.room_id, initial?.short_id].some(id => String(id) === roomId);
                const initialRoomId = String(initial?.room_id || '');
                const canonicalRoomId = matchesRoom && /^\d+$/.test(initialRoomId)
                    ? initialRoomId : current.canonicalRoomId || roomId;
                const fetchCatalog = async (id) => {
                    const signal = typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(5000) : undefined;
                    const data = await requestJson(`https://${LIVE_EMOTE_API_PATH}?platform=pc&room_id=${id}`, signal);
                    rememberLiveEmojis(data?.data, current);
                };
                void (async () => {
                    await fetchCatalog(canonicalRoomId);
                    if (current.hasOfficial || current !== roomScope() || canonicalRoomId !== roomId) return;
                    const signal = typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(5000) : undefined;
                    const info = await requestJson(`https://api.live.bilibili.com/room/v1/Room/room_init?id=${roomId}`, signal);
                    const resolved = String(info?.room_id || '');
                    if (/^\d+$/.test(resolved) && resolved !== roomId && current === roomScope()) {
                        current.canonicalRoomId = resolved;
                        await fetchCatalog(resolved);
                    }
                })();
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
                    current.canonicalRoomId = result.canonicalId;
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
            ensureLiveEmojiCatalog: (roomId) => ensureLiveEmojiCatalog(roomId),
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
            phase: 'idle',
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
                    state.statusText = `已达本房间今日上限(${state.roomCount}/${maxLimit})`;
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
                    state.statusText = `运行中·本房间今日已赞${state.roomCount}次`;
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
    // 5. 模块三：直播弹幕统计（30万条滑动窗口、自定义词库、表情排行与 CSV 导出）
    // =========================================================================
    const GuardMerge = (() => {
// Shared with the userscript's presentation reconciler. A command may represent
// a purchase only once, unless a platform order ID explicitly identifies it.
const GUARD_COMMANDS = ['GUARD_BUY','USER_TOAST_MSG','USER_TOAST_MSG_V2','DOM'];
const GUARD_WINDOW = 15000;
const guardUid = row => String(row.uid || '').trim().replace(/^0$/, '');
const guardName = row => {
    const name = String(row.user || '').normalize('NFKC').trim().toLowerCase();
    return name && name !== '未知用户' && !/[*＊]/.test(name) && !/^在主播|的直播间$/.test(name) ? name : '';
};
function guardOrder(row) {
    const id=String(row.orderId || '').trim();
    if(id && id!=='0')return id;
    return String(row.key||'').match(/^\d+\|guard\|order\|(.+)$/)?.[1] || '';
}
function guardCommands(row) {
    const known = new Set(Array.isArray(row.guardCommands) ? row.guardCommands : []);
    known.add(row.guardCommand);
    if (String(row.source).toLowerCase()==='dom' || String(row.key).includes('|guard|dom|')) known.add('DOM');
    // Older merged payloads sometimes retained the original protocol in key only.
    try {
        const suffix=String(row.key||'').split('|guard|')[1];
        const parsed=JSON.parse(suffix);
        if(Array.isArray(parsed))known.add(parsed.at(-1));
    } catch {}
    return GUARD_COMMANDS.filter(cmd => known.has(cmd));
}
function guardIdentity(a,b) {
    const ua=guardUid(a),ub=guardUid(b);
    if(ua&&ub)return ua===ub?2:0;
    const na=guardName(a),nb=guardName(b);
    return na&&na===nb?1:0;
}
function guardCompatible(a,b) {
    const ao=guardOrder(a),bo=guardOrder(b);
    if(String(a.room)!==String(b.room)||!Number(a.guardLevel)||Number(a.guardLevel)!==Number(b.guardLevel)
      ||Number(a.quantity||1)!==Number(b.quantity||1)||Math.abs(Number(a.time)-Number(b.time))>GUARD_WINDOW
      ||!guardIdentity(a,b)||(ao&&bo&&ao!==bo))return false;
    if(ao&&ao===bo)return true;
    const ac=guardCommands(a),bc=guardCommands(b);
    if(ac.some(cmd=>bc.includes(cmd)))return false;
    if(a.priceExact&&b.priceExact&&a.price!=null&&b.price!=null&&Number(a.price)!==Number(b.price))return false;
    // Legacy rows without a recoverable command are paired only on complementary
    // estimated/actual prices (the v1.6.2 compatibility path).
    return ac.length&&bc.length ? true : Boolean(a.priceExact)!==Boolean(b.priceExact);
}
function guardCandidate(row, candidates) {
    const matches=candidates.filter(other=>guardCompatible(row,other));
    const order=guardOrder(row);
    const ordered=order?matches.filter(other=>guardOrder(other)===order):[];
    if(ordered.length===1)return ordered[0];
    const uidMatches=matches.filter(other=>guardIdentity(row,other)===2);
    const best=uidMatches.length?uidMatches:matches;
    // A close pair of distinct purchases is ambiguous without an order ID.
    return best.length===1?best[0]:null;
}
function mergeGuard(a,b) {
    const old=a||{}, row=b||{}, order=guardOrder(row)||guardOrder(old);
    const commands=GUARD_COMMANDS.filter(cmd=>guardCommands(old).includes(cmd)||guardCommands(row).includes(cmd));
    const result={...old,...row,orderId:order,guardCommands:commands};
    result.uid=guardUid(row)||guardUid(old);
    result.user=guardName(row)?row.user:guardName(old)?old.user:row.user||old.user;
    if(old.sceneId&&old.sceneId!=='unassigned')result.sceneId=old.sceneId;
    result.time=old.time||row.time;
    // Prefer protocol timestamps over locally observed DOM timestamps.
    if(guardCommands(old).every(cmd=>cmd==='DOM')&&guardCommands(row).some(cmd=>cmd!=='DOM'))result.time=row.time||old.time;
    const priced=old.priceExact&&old.price!=null&&(!row.priceExact||row.price==null)?old:row.price!=null?row:old;
    result.price=priced.price??null;result.priceExact=Boolean(priced.priceExact&&priced.price!=null);
    if(priced.unit)result.unit=priced.unit;
    result.guardCommand=priced.guardCommand||row.guardCommand||old.guardCommand||commands[0];
    if(commands.some(cmd=>cmd!=='DOM')&&result.source==='dom')delete result.source;
    for(const k of ['medalName','medalLevel','medalGuard','wealthLevel','guardLevel','stamp'])if(!row[k]&&old[k])result[k]=old[k];
    // Preserve earliest valid (receivedAt, receivedSource) pair independently of business source.
    const aRec=Number.isSafeInteger(Number(old.receivedAt))&&Number(old.receivedAt)>0?Number(old.receivedAt):0;
    const bRec=Number.isSafeInteger(Number(row.receivedAt))&&Number(row.receivedAt)>0?Number(row.receivedAt):0;
    const aRecSrc=String(old.receivedSource||(aRec?(old.source==='dom'?'userscript-dom':old.source||'unknown'):''));
    const bRecSrc=String(row.receivedSource||(bRec?(row.source==='dom'?'userscript-dom':row.source||'unknown'):''));
    if(aRec||bRec){
        const order=['desktop-ws','userscript-ws','userscript-dom','desktop-poll','userscript-poll','legacy','unknown',''];
        const rank=s=>{const i=order.indexOf(s);return i>=0?i:order.length;};
        const pickOld=aRec&&(!bRec||aRec<bRec||(aRec===bRec&&(rank(aRecSrc)<rank(bRecSrc)||(rank(aRecSrc)===rank(bRecSrc)&&String(old.key||'')<=String(row.key||'')))));
        result.receivedAt=pickOld?aRec:bRec;
        result.receivedSource=(pickOld?aRecSrc:bRecSrc)||'unknown';
    }
    result.key=order?String(result.room)+'|guard|order|'+order:(old.key||row.key);
    return result;
}
return {GUARD_WINDOW,guardOrder,guardCommands,guardIdentity,guardCompatible,guardCandidate,mergeGuard};

    })();

    const LocalSyncModule = (() => {
        const pairingKey = 'toolbox.desktopPairing';
        const syncDiagKey = 'toolbox.desktopSyncDiag';
        const outbox = 'desktopOutbox';
        const syncMeta = 'desktopSyncMeta';
        const batchSize = 50;
        const protocolVersion = 2;
        const scriptVersion = '2.3.0';
        const scriptBuild = 'u-b510717';
        const instanceId = 'tab-' + (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
            ? crypto.randomUUID()
            : (Date.now().toString(36) + '-' + Math.random().toString(16).slice(2, 10)));
        const stores = ['scenes', 'chats', 'records'];
        const entries = [
            ...Object.entries(CONFIG_SCHEMA).map(([key, meta]) => ({
                table: 'settings', key, gm: meta.key, read: () => Config.get(key),
                write: value => Config.set(key, value)
            })),
            ...['toolbox.customWords', 'toolbox.ignoreWords'].map(key => ({
                table: 'custom_dict', key, gm: key, read: () => String(gmGet(key, '')),
                write: value => gmSet(key, value)
            }))
        ];
        const targets = new Map(entries.map(row => [row.key, row]));
        const listeners = new Set();
        const state = { text: '等待配对', sent: 0, errors: 0, pending: 0, quarantinedDeletions: 0, recoveryPending: 0, lastError: '', migrating: false };
        let timer, scheduledAt = 0, working = false, running = false, delay = 1500, retryAt = 0;
        let revision = 0, boot = '', identity = '';
        let ignoreWatcher = false;
        let syncEpoch = 0, activeAbort = null;
        const currentRoomId = () => {
            try { return typeof getLiveRoomId === 'function' ? String(getLiveRoomId() || '') : ''; }
            catch { return ''; }
        };
        function readDiag() {
            const raw = gmGet(syncDiagKey, null);
            return raw && typeof raw === 'object'
                ? { tabs: raw.tabs && typeof raw.tabs === 'object' ? { ...raw.tabs } : {}, recentErrors: Array.isArray(raw.recentErrors) ? [...raw.recentErrors] : [] }
                : { tabs: {}, recentErrors: [] };
        }
        function persistDiag(mutator) {
            try {
                const now = Date.now();
                const diag = readDiag();
                for (const [tid, info] of Object.entries(diag.tabs)) {
                    if (!info || now - (info.updatedAt || 0) > 86400000) delete diag.tabs[tid];
                }
                mutator(diag, now);
                if (diag.recentErrors.length > 20) diag.recentErrors = diag.recentErrors.slice(-20);
                gmSet(syncDiagKey, diag);
                return diag;
            } catch {
                return { tabs: {}, recentErrors: [] };
            }
        }
        function recordSyncErrors(items, fallbackTable = '') {
            if (!Array.isArray(items) || !items.length) return;
            let latestMsg = '';
            persistDiag((diag, now) => {
                for (const item of items) {
                    const table = String(item?.table || fallbackTable || 'unknown');
                    const key = String(item?.key || '').slice(0, 80);
                    const reason = String(item?.reason || 'rejected').slice(0, 120);
                    latestMsg = `${table}:${reason}`;
                    diag.recentErrors.push({ at: now, instanceId, roomId: currentRoomId(), table, key, reason });
                }
                const prevTab = diag.tabs[instanceId] || { sent: 0, rejected: 0 };
                diag.tabs[instanceId] = {
                    ...prevTab,
                    sent: state.sent,
                    rejected: (prevTab.rejected || 0) + items.length,
                    quarantinedDeletions: state.quarantinedDeletions,
                    pending: state.pending,
                    recoveryPending: state.recoveryPending,
                    updatedAt: now
                };
            });
            if (latestMsg) show({ lastError: latestMsg });
        }
        function syncTabCounters(patch = {}) {
            persistDiag((diag, now) => {
                const prevTab = diag.tabs[instanceId] || { sent: 0, rejected: 0 };
                diag.tabs[instanceId] = {
                    ...prevTab,
                    sent: patch.sent ?? state.sent,
                    rejected: patch.rejected ?? prevTab.rejected ?? state.errors,
                    quarantinedDeletions: patch.quarantinedDeletions ?? state.quarantinedDeletions,
                    pending: patch.pending ?? state.pending,
                    recoveryPending: patch.recoveryPending ?? state.recoveryPending,
                    updatedAt: now
                };
            });
        }
        function buildSyncSummary() {
            return {
                pending: state.pending || 0,
                rejected: state.errors || 0,
                quarantinedDeletions: state.quarantinedDeletions || 0,
                recoveryPending: state.recoveryPending || 0,
                lastError: String(state.lastError || '').slice(0, 120)
            };
        }
        const draftKey = entry => 'toolbox.desktopDraft.' + entry.key;
        const remoteKey = entry => 'toolbox.desktopRemote.' + entry.key;
        const pair = () => gmGet(pairingKey, null);
        const same = connection => {
            const current = pair();
            return current?.port === connection.port && current?.token === connection.token;
        };
        function show(patch) {
            Object.assign(state, patch);
            for (const listener of listeners) listener(state);
        }
        function request(connection, path, payload, epoch = syncEpoch) {
            return new Promise((resolve, reject) => {
                if (epoch !== syncEpoch) { reject(Error('本次请求已取消')); return; }
                if (typeof GM_xmlhttpRequest !== 'function') { reject(Error('脚本管理器未开启本地网络请求权限')); return; }
                let settled = false, handle = null;
                const finish = (err, val) => {
                    if (settled) return;
                    settled = true;
                    clearTimeout(hardTimer);
                    if (activeAbort === cancel) activeAbort = null;
                    if (err) reject(err);
                    else resolve(val);
                };
                const cancel = () => {
                    try { handle?.abort?.(); } catch {}
                    finish(Error('本次请求已取消'));
                };
                activeAbort = cancel;
                const hardTimer = setTimeout(() => {
                    try { handle?.abort?.(); } catch {}
                    finish(Error('桌面端连接超时（脚本管理器未返回响应），请确认桌面端已运行且已放行127.0.0.1'));
                }, 8000);
                try {
                    const summary = buildSyncSummary();
                    const reqHeaders = {
                        'X-Toolbox-Token': connection.token,
                        'Content-Type': 'application/json',
                        'X-Toolbox-Client-Id': client(),
                        'X-Toolbox-Instance-Id': instanceId,
                        'X-Toolbox-Script-Version': scriptVersion.startsWith('__BLT_') ? '2.3.0' : scriptVersion,
                        'X-Toolbox-Script-Build': scriptBuild.startsWith('__BLT_') ? 'dev' : scriptBuild,
                        'X-Toolbox-Room-Id': currentRoomId(),
                        'X-Toolbox-Sync-Summary': encodeURIComponent(JSON.stringify(summary))
                    };
                    handle = GM_xmlhttpRequest({
                        method: payload === undefined ? 'GET' : 'POST',
                        url: 'http://127.0.0.1:' + connection.port + '/api/sync/' + path,
                        headers: reqHeaders,
                        anonymous: true, timeout: 5000,
                        data: payload === undefined ? undefined : JSON.stringify({
                            ...payload,
                            client: 'scriptcat',
                            clientId: client(),
                            instanceId,
                            roomId: currentRoomId(),
                            scriptVersion: scriptVersion.startsWith('__BLT_') ? '2.3.0' : scriptVersion,
                            scriptBuild: scriptBuild.startsWith('__BLT_') ? 'dev' : scriptBuild,
                            syncSummary: summary,
                            protocolVersion
                        }),
                        onload: response => {
                            if (response.status === 401) { finish(Error('配对 Token 无效')); return; }
                            if (response.status === 403) { finish(Error('本地同步来源被拒绝（403），请升级桌面端与脚本')); return; }
                            if (response.status < 200 || response.status >= 300) { finish(Error('同步响应 ' + response.status)); return; }
                            try { finish(null, JSON.parse(response.responseText)); }
                            catch { finish(Error('同步响应无效')); }
                        },
                        onerror: () => finish(Error('桌面端离线，本地继续记录')),
                        ontimeout: () => finish(Error('桌面端连接超时，本地继续记录')),
                        onabort: () => finish(Error('本次请求已取消'))
                    });
                } catch (error) {
                    finish(Error('浏览器脚本网络请求异常：' + String(error?.message || error).slice(0, 80)));
                }
            });
        }
        const tombstones='desktopDeletions';
        const knownTombs=new Map(), txTombs=new WeakMap(), exactSets=new WeakMap();
        let deletionChannel;
        const prefixOf=value=>String(value||'').split(/[:|]/,1)[0];
        const swapRoom=(value,room)=>value==='unassigned'?value:room+String(value||'').slice(prefixOf(value).length);
        const normName=x=>String(x||'').normalize('NFKC').trim().toLowerCase();
        const goodName=x=>x&&x!=='未知用户'&&!/[*＊]{2,}/.test(x);
        function matchesDeletion(table,row,t){
            if(!row||!['scenes','chats','records'].includes(table))return false;
            const room=String(row.room||''), rooms=t.aliases||[t.room];
            if(room!==t.room&&!rooms.includes(room))return false;
            const scene=table==='scenes'?row.id:row.sceneId||'unassigned';
            const key=row.key||row.archiveKey;
            if(t.scope!=='scene'){
                if(table!==(t.scope==='chat'?'chats':'records'))return false;
                const canonical=swapRoom(key,t.room);
                let keys=exactSets.get(t);
                if(!keys){keys=new Set([t.targetKey,...(t.targetKeys||[])].map(k=>swapRoom(k,t.room)));exactSets.set(t,keys);}
                if(keys.has(canonical))return true;
                const f=t.fingerprint;
                if(t.scope==='chat'&&f&&(String(key).includes(':local:')||String(f.key).includes(':local:'))&&
                    Math.abs(row.time-f.time)<=(String(key).includes(':local:')&&String(f.key).includes(':local:')?3000:5000)&&
                    (row.uid&&f.uid?String(row.uid)===String(f.uid):goodName(row.user)&&goodName(f.user)&&normName(row.user)===normName(f.user))&&row.text===f.text)return true;
                return false;
            }
            if(t.roomCutoffTime>0&&Number(table==='scenes'?row.startedAt:row.time)<=t.roomCutoffTime){
                return table==='scenes'?t.kind==='all':t.kind==='all'||table==='chats'&&t.kind==='chat'||table==='records'&&(t.kind==='sc'&&row.kind==='sc'||t.kind==='gifts'&&['gift','guard'].includes(row.kind));
            }
            const same=swapRoom(scene,t.room)===t.sceneId;
            if(table==='scenes')return same&&t.kind==='all';
            const time=Number(row.time);
            const inferred=scene==='unassigned'&&t.rangeFrom>0&&time>=t.rangeFrom&&time<=t.rangeTo;
            if((!same&&!inferred)||time>t.cutoffTime)return false;
            return t.kind==='all'||table==='chats'&&t.kind==='chat'||table==='records'&&(t.kind==='sc'&&row.kind==='sc'||t.kind==='gifts'&&['gift','guard'].includes(row.kind));
        }
        function rememberTombstones(rows){for(const t of rows||[])knownTombs.set(t.id,t);}
        function isBlocked(table,row){for(const t of knownTombs.values())if(matchesDeletion(table,row,t))return true;return false;}
        function guard(tx,table,row,callback,onBlocked=()=>{}){
            let state=txTombs.get(tx);
            if(state?.ready){if(!state.rows.some(t=>matchesDeletion(table,row,t)))callback();else onBlocked();return;}
            if(state){state.pending.push([table,row,callback,onBlocked]);return;}
            state={ready:false,rows:[],pending:[[table,row,callback,onBlocked]]};txTombs.set(tx,state);
            const req=tx.objectStore(tombstones).getAll();
            req.onsuccess=()=>{
                state.rows=req.result;state.ready=true;rememberTombstones(state.rows);
                for(const [name,value,fn,blocked] of state.pending)if(!state.rows.some(t=>matchesDeletion(name,value,t)))fn();else blocked();
                state.pending=[];
            };
        }
        function cursorDelete(index,range,predicate){
            const req=index.openCursor(range);
            req.onsuccess=()=>{const cur=req.result;if(!cur)return;if(predicate(cur.value))cur.delete();cur.continue();};
        }
        function eraseRows(tx,t){
            const rooms=[...new Set([t.room,...(t.aliases||[])])];
            for(const room of rooms){
                const scene=swapRoom(t.sceneId,room);
                if(t.scope!=='scene'){
                    const table=t.scope==='chat'?'chats':'records', store=tx.objectStore(table);
                    for(const key of [t.targetKey,...(t.targetKeys||[])])if(key)store.delete(swapRoom(key,room));
                    if(t.scope==='chat'&&t.fingerprint){
                        const time=t.fingerprint.time;
                        cursorDelete(store.index('roomTime'),IDBKeyRange.bound([room,Math.max(0,time-5000)],[room,time+5000,[]]),r=>matchesDeletion(table,r,t));
                    }
                    continue;
                }
                if(t.roomCutoffTime>0){
                    if(t.kind==='all')cursorDelete(tx.objectStore('scenes').index('roomStart'),IDBKeyRange.bound([room,0],[room,t.roomCutoffTime,[]]),r=>matchesDeletion('scenes',r,t));
                    for(const table of ['chats','records']){
                        if(table==='chats'&&t.kind!=='all'&&t.kind!=='chat'||table==='records'&&t.kind==='chat')continue;
                        cursorDelete(tx.objectStore(table).index('roomTime'),IDBKeyRange.bound([room,0],[room,t.roomCutoffTime,[]]),r=>matchesDeletion(table,r,t));
                    }
                }
                if(t.kind==='all'&&scene!=='unassigned')tx.objectStore('scenes').delete(scene);
                const range=IDBKeyRange.bound([room,scene,0],[room,scene,t.cutoffTime,[]]);
                if(t.kind==='all'||t.kind==='chat')cursorDelete(tx.objectStore('chats').index('sceneTime'),range,r=>matchesDeletion('chats',r,t));
                if(t.kind!=='chat'){
                    const names=t.kind==='sc'?['sc']:t.kind==='gifts'?['gift','guard']:['gift','guard','sc'];
                    for(const kind of names)cursorDelete(tx.objectStore('records').index('sceneKindTime'),IDBKeyRange.bound([room,scene,kind,0],[room,scene,kind,t.cutoffTime,[]]),r=>matchesDeletion('records',r,t));
                }
                if(t.rangeFrom>0&&scene!=='unassigned')for(const table of ['chats','records']){
                    cursorDelete(tx.objectStore(table).index('sceneTime'),IDBKeyRange.bound([room,'unassigned',t.rangeFrom],[room,'unassigned',t.rangeTo,[]]),r=>matchesDeletion(table,r,t));
                }
            }
        }
        function cleanOutbox(tx,tombs){
            cursorDelete(tx.objectStore(outbox),null,item=>item.table!=='deletions'&&tombs.some(t=>matchesDeletion(item.table,item.row,t)));
        }
        function notifyDeleted(rows,broadcast=true){
            rememberTombstones(rows);
            try{if(typeof LiveArchive!=='undefined')LiveArchive.applyDeletions?.(rows);}catch{}
            try{if(typeof ChatStatsModule!=='undefined')ChatStatsModule.applyDeletions?.(rows);}catch{}
            try{if(typeof LiveRecordsModule!=='undefined')LiveRecordsModule.refreshDeleted?.();}catch{}
            if(broadcast)deletionChannel?.postMessage('deleted');
            notifyUI('archive');notifyUI('chat');notifyUI('records');
        }
        async function reloadDeletions(){
            if(!IS_LIVE_HOST)return;
            const db=await LiveArchive.open();
            const rows=await new Promise((resolve,reject)=>{const req=db.transaction(tombstones).objectStore(tombstones).getAll();req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});
            notifyDeleted(rows,false);
        }
        async function applyDeletions(rows){
            if(!IS_LIVE_HOST||!Array.isArray(rows)||!rows.length)return;
            const db=await LiveArchive.open();
            const applied=await new Promise((resolve,reject)=>{
                const tx=db.transaction([...stores,outbox,tombstones],'readwrite'),store=tx.objectStore(tombstones),changed=[];
                tx.onabort=()=>reject(tx.error);tx.oncomplete=()=>resolve(changed);
                const q=store.getAll();
                q.onsuccess=()=>{
                    const existing=new Map(q.result.map(t=>[t.id,t]));
                    for(const t of rows){
                        if((existing.get(t.id)?.revision||0)>=t.revision)continue;
                        store.put(t);eraseRows(tx,t);changed.push(t);
                    }
                    if(changed.length)cleanOutbox(tx,changed);
                };
            });
            if(applied.length)notifyDeleted(applied);
        }
        function queueDeletion(tx,room,sceneId,kind,cutoffTime=Date.now()){
            const t={id:crypto.randomUUID(),scope:'scene',room,sceneId,kind,targetKey:'',cutoffTime,deletedAt:Date.now(),author:client(),revision:0,aliases:[room]};
            tx.objectStore(tombstones).put(t);
            eraseRows(tx,t);cleanOutbox(tx,[t]);
            tx.objectStore(outbox).put({table:'deletions',key:t.id,stamp:Date.now(),nonce:crypto.randomUUID(),row:t});
            return t;
        }
        const deletionConflict = 'deletion-conflict';
        async function pendingDeletionPage(db, limit = batchSize) {
            return new Promise((resolve, reject) => {
                const picked = [];
                const tx = db.transaction(outbox);
                const req = tx.objectStore(outbox).openCursor(IDBKeyRange.bound(['deletions'], ['deletions', []]));
                req.onsuccess = () => {
                    const cursor = req.result;
                    if (!cursor) { resolve(picked); return; }
                    const item = cursor.value;
                    if (item && item.stamp !== deletionConflict && !item.quarantined) {
                        picked.push(item);
                        if (picked.length >= limit) { resolve(picked); return; }
                    }
                    cursor.continue();
                };
                req.onerror = () => reject(req.error);
            });
        }
        async function outboxStats() {
            if (!IS_LIVE_HOST) return { pending: 0, quarantinedDeletions: 0, recoveryPending: 0 };
            const db = await LiveArchive.open();
            return new Promise((resolve, reject) => {
                const tx = db.transaction(outbox);
                const idx = tx.objectStore(outbox).index('stamp');
                const pendingReq = idx.count(IDBKeyRange.upperBound(Number.MAX_SAFE_INTEGER));
                const recoveryReq = idx.count(recoveryPending);
                const delConflictReq = idx.count(deletionConflict);
                tx.oncomplete = () => resolve({
                    pending: pendingReq.result || 0,
                    recoveryPending: recoveryReq.result || 0,
                    quarantinedDeletions: delConflictReq.result || 0
                });
                tx.onabort = () => reject(tx.error);
            });
        }
        async function quarantineDeletions(rows, rejectedMap) {
            const db = await LiveArchive.open();
            return new Promise((resolve, reject) => {
                const tx = db.transaction(outbox, 'readwrite');
                const store = tx.objectStore(outbox);
                let quarantined = 0;
                tx.oncomplete = () => resolve(quarantined);
                tx.onabort = () => reject(tx.error);
                rows.forEach((item, idx) => {
                    const key = [item.table, item.key];
                    const rej = rejectedMap.get(idx);
                    const q = store.get(key);
                    q.onsuccess = () => {
                        if (!q.result || q.result.nonce !== item.nonce) return;
                        if (!rej) { store.delete(key); return; }
                        store.put({
                            ...q.result,
                            stamp: deletionConflict,
                            quarantined: true,
                            quarantinedAt: Date.now(),
                            reason: String(rej.reason || 'invalid'),
                            nonce: crypto.randomUUID()
                        });
                        quarantined++;
                    };
                });
            });
        }
        async function retryQuarantinedDeletions() {
            if (!IS_LIVE_HOST) return 0;
            const db = await LiveArchive.open();
            const restored = await new Promise((resolve, reject) => {
                const tx = db.transaction(outbox, 'readwrite');
                const store = tx.objectStore(outbox);
                let count = 0;
                tx.oncomplete = () => resolve(count);
                tx.onabort = () => reject(tx.error);
                const req = store.openCursor(IDBKeyRange.bound(['deletions'], ['deletions', []]));
                req.onsuccess = () => {
                    const cursor = req.result;
                    if (!cursor) return;
                    const item = cursor.value;
                    if (item && (item.stamp === deletionConflict || item.quarantined)) {
                        cursor.update({ ...item, stamp: Date.now(), quarantined: false, nonce: crypto.randomUUID() });
                        count++;
                    }
                    cursor.continue();
                };
            });
            const stats = await outboxStats().catch(() => ({ pending: 0, quarantinedDeletions: 0, recoveryPending: 0 }));
            show(stats);
            if (restored > 0 && pair()) kick('已重置' + restored + '条隔离删除，正在重新核验…');
            return restored;
        }
        async function sendPendingDeletions(connection, epoch = syncEpoch){
            if(!IS_LIVE_HOST)return;
            const db=await LiveArchive.open();
            for(;;){
                const rows=await pendingDeletionPage(db,batchSize);
                if(!rows.length)return;
                if(epoch!==syncEpoch||!same(connection))throw Error('配对已更新，删除同步暂停');
                const result=await request(connection,'push',{deletions:rows.map(x=>x.row)},epoch);
                if(epoch!==syncEpoch||!same(connection))return;
                const rejectedList=Array.isArray(result.rejected)?result.rejected.filter(r=>r.table==='deletions'):[];
                if(typeof result.counts?.deletions!=='number'&&!rejectedList.length){
                    throw Error('删除同步待处理，请确认桌面端已升级至最新版本');
                }
                if(rejectedList.length||result.counts?.deletions!==rows.length){
                    const rejectedMap=new Map();
                    for(const r of rejectedList){
                        if(Number.isInteger(r.index)&&r.index>=0&&r.index<rows.length)rejectedMap.set(r.index,r);
                    }
                    if(!rejectedMap.size&&result.counts?.deletions!==rows.length){
                        rows.forEach((item,idx)=>rejectedMap.set(idx,{table:'deletions',index:idx,key:item.key,reason:'deletion_rejected'}));
                    }
                    await quarantineDeletions(rows,rejectedMap);
                    const errItems=[...rejectedMap.values()];
                    show({errors:state.errors+errItems.length});
                    recordSyncErrors(errItems,'deletions');
                    if(rows.length<batchSize)return;
                    continue;
                }
                await acknowledge(rows);
            }
        }

        function enqueue(tx, table, row) {
            if (!pair()) return;
            const store = tx.objectStore(outbox);
            const item = { table, key: table === 'scenes' ? row.id : row.key, stamp: Date.now(), nonce: crypto.randomUUID(), row };
            if (table !== 'scenes') { store.put(item); return; }
            // A title or heartbeat update alone cannot repair a missing proof.
            const req = store.get([table, item.key]);
            req.onsuccess = () => {
                const old = req.result;
                if (old?.stamp === recoveryPending &&
                    JSON.stringify(old.row.recoveryHistory || old.row.lastRecovery) === JSON.stringify(row.recoveryHistory || row.lastRecovery) &&
                    old.row.endEvidenceAt === row.endEvidenceAt && old.row.inferredAt === row.inferredAt) {
                    item.stamp = recoveryPending;
                }
                store.put(item);
            };
        }
        function success() { if (pair()) schedule(1500); }
        async function queuedPage(table, index, lowerBound) {
            const db = await LiveArchive.open();
            return new Promise((resolve, reject) => {
                const store = db.transaction(table).objectStore(table);
                const range = table === outbox && index === 'stamp' ? IDBKeyRange.upperBound(Number.MAX_SAFE_INTEGER) :
                    (lowerBound ? IDBKeyRange.lowerBound(lowerBound, true) : null);
                const req = (index ? store.index(index) : store).getAll(range, batchSize);
                req.onsuccess = () => resolve(req.result);
                req.onerror = () => reject(req.error);
            });
        }
        // String index keys follow numeric timestamps. Deferred conflicts stay
        // durable but never occupy a normal upload page or trigger a busy loop.
        const recoveryPending = 'recovery-pending';
        function recoveryConflicts(result = {}) {
            const conflicts = new Set();
            for (const item of [...(result.rejected || []), ...(result.diagnostics || [])]) {
                if (item.table !== 'scenes') continue;
                const reasons = [item.reason, ...(item.diagnostics || [])];
                if (reasons.some(reason => ['recovery_target_mismatch','recovery_history_incomplete','recovery_unverified'].includes(reason))) {
                    conflicts.add(item.index);
                }
            }
            return conflicts;
        }
        async function pendingRecoveryCount() {
            const db = await LiveArchive.open();
            return new Promise((resolve,reject) => {
                const req = db.transaction(outbox).objectStore(outbox).index('stamp').count(recoveryPending);
                req.onsuccess = () => resolve(req.result);
                req.onerror = () => reject(req.error);
            });
        }

        async function acknowledge(rows, result = {}) {
            const db = await LiveArchive.open();
            const conflicts = recoveryConflicts(result);
            return new Promise((resolve, reject) => {
                const tx = db.transaction(outbox, 'readwrite');
                const store = tx.objectStore(outbox);
                let sceneIndex = 0, deferred = 0;
                tx.oncomplete = () => resolve(deferred);
                tx.onabort = () => reject(tx.error);
                for (const item of rows) {
                    const key = [item.table, item.key];
                    const hold = item.table === 'scenes' && conflicts.has(sceneIndex++);
                    const query = store.get(key);
                    query.onsuccess = () => {
                        if (!query.result || query.result.nonce !== item.nonce) return;
                        if (!hold) { store.delete(key); return; }
                        store.put({ ...query.result, stamp: recoveryPending, nonce: crypto.randomUUID() });
                        deferred++;
                    };
                }
            });
        }

        // Re-enable only an existing conflicted upload when the remote evidence
        // now accepts it. A pull alone must never create an outgoing change.
        function reconcileRecovery(tx, remote, merged) {
            if (typeof SceneEvidence === 'undefined') return;
            const store = tx.objectStore(outbox);
            const req = store.get(['scenes',remote.id]);
            req.onsuccess = () => {
                const pending = req.result;
                if (pending?.stamp !== recoveryPending) return;
                const local = SceneEvidence.validateAndMergeScene(pending.row, merged, {now:Date.now()});
                if (local.rejected || local.revivalBlocked || !local.scene) return;
                const check = SceneEvidence.validateAndMergeScene(remote, local.scene, {now:Date.now()});
                if (check.rejected || check.revivalBlocked || !check.scene) return;
                store.put({ ...pending, row:check.scene, stamp:Date.now(), nonce:crypto.randomUUID() });
            };
        }
        function client() {
            let id = gmGet('toolbox.desktopClient', '');
            if (!id) { id = 'scriptcat-' + crypto.randomUUID(); gmSet('toolbox.desktopClient', id); }
            return id;
        }
        function newer(a, b) {
            return a && (!b || a.updatedAt > b.updatedAt || (a.updatedAt === b.updatedAt && a.author > b.author));
        }
        function track(entry, next, remote) {
            if (ignoreWatcher || remote || !pair()) return;
            const value = entry.table === 'settings' ? sanitizeConfigValue(entry.key, next) : String(next ?? '');
            // Some script managers deliver GM value changes asynchronously.
            const old = gmGet(draftKey(entry), null);
            const known = gmGet(remoteKey(entry), null);
            if (known && known.value === value && !(old?.dirty && old.value !== value)) return;
            if (old?.dirty && old.value === value) return;
            const updatedAt = Math.max(Date.now(), (old?.updatedAt || 0) + 1, (gmGet(remoteKey(entry), null)?.updatedAt || 0) + 1);
            gmSet(draftKey(entry), { key: entry.key, value, updatedAt, author: client(), dirty: true });
            schedule(250);
        }
        function recordRemote(inbound) {
            const entry = targets.get(inbound.key);
            if (!entry || newer(gmGet(remoteKey(entry), null), inbound)) return;
            gmSet(remoteKey(entry), inbound);
            const draft = gmGet(draftKey(entry), null);
            if (draft?.dirty && newer(draft, inbound)) return;
            if (entry.read() !== inbound.value) {
                ignoreWatcher = true;
                try { entry.write(inbound.value); } finally { ignoreWatcher = false; }
            }
        }
        async function pull(connection, reset = false) {
            if (reset) revision = 0;
            let response;
            do {
                response = await request(connection, 'pull?since=' + revision);
                if (!same(connection)) return;
                await applyDeletions(response.deletions||[]);
                for (const item of [...response.settings, ...response.custom_dict]) recordRemote(item);
                revision = response.revision;
            } while (response.more);
        }
        async function readSceneCursor(cursorKey) {
            const db = await LiveArchive.open();
            if (!db.objectStoreNames.contains(syncMeta)) return { cursor: 0, watermark: 0, boot: '' };
            return new Promise((resolve, reject) => {
                const req = db.transaction(syncMeta).objectStore(syncMeta).get(cursorKey);
                req.onsuccess = () => resolve(req.result || { cursor: 0, watermark: 0, boot: '' });
                req.onerror = () => reject(req.error);
            });
        }
        async function applyRemoteScenePage(scenes, cursorKey, nextCursor, nextWatermark, bootId) {
            const db = await LiveArchive.open();
            const txStores = db.objectStoreNames.contains(syncMeta) ? ['scenes', tombstones, syncMeta, outbox] : ['scenes', tombstones, outbox];
            return new Promise((resolve, reject) => {
                const tx = db.transaction(txStores, 'readwrite');
                const sceneStore = tx.objectStore('scenes');
                const tombStore = tx.objectStore(tombstones);
                const metaStore = db.objectStoreNames.contains(syncMeta) ? tx.objectStore(syncMeta) : null;
                tx.onabort = () => reject(tx.error);
                tx.oncomplete = () => resolve(true);
                const tReq = tombStore.getAll();
                tReq.onsuccess = () => {
                    const tombs = tReq.result || [];
                    rememberTombstones(tombs);
                    const list = Array.isArray(scenes) ? scenes : [];
                    let pending = list.length;
                    const commitCursor = () => {
                        if (metaStore && cursorKey) metaStore.put({ key: cursorKey, cursor: nextCursor, watermark: nextWatermark, boot: bootId, updatedAt: Date.now() });
                    };
                    if (!pending) { commitCursor(); return; }
                    for (const remote of list) {
                        const doneOne = () => { if (--pending === 0) commitCursor(); };
                        if (!remote || !remote.id || tombs.some(t => matchesDeletion('scenes', remote, t))) {
                            doneOne();
                            continue;
                        }
                        const getReq = sceneStore.get(remote.id);
                        getReq.onsuccess = () => {
                            const local = getReq.result;
                            let merged = remote;
                            if (typeof SceneEvidence !== 'undefined') {
                                const res = SceneEvidence.validateAndMergeScene(local, { ...remote, protocolVersion: Math.max(remote.protocolVersion || 1, 2) }, {
                                    now: Date.now(), source: 'desktop-pull'
                                });
                                if (res.scene) merged = res.scene;
                            } else if (local) {
                                merged = { ...local, ...remote, lastLiveAt: Math.max(local.lastLiveAt || 0, remote.lastLiveAt || 0) };
                            }
                            // Remote application MUST NOT enqueue back into outbox.
                            sceneStore.put(merged);
                            reconcileRecovery(tx, remote, merged);
                            doneOne();
                        };
                    }
                };
            });
        }
        async function pullScenes(connection, epoch, status, recheck = false) {
            if (!IS_LIVE_HOST || !status?.capabilities?.sceneCursor) return;
            const cursorKey = 'sceneCursor:' + connection.port + ':' + String(connection.token || '').slice(0, 12);
            const saved = recheck ? {} : await readSceneCursor(cursorKey);
            if (epoch !== syncEpoch || !same(connection)) return;
            let cursor = saved.boot && saved.boot !== status.boot && saved.cursor > (status.revision || 0) ? 0 : (Number(saved.cursor) || 0);
            let watermark = Number(saved.watermark) || 0;
            for (;;) {
                const query = 'pull?since=' + cursor + '&tables=scenes' + (watermark > 0 ? '&watermark=' + watermark : '');
                const page = await request(connection, query, undefined, epoch);
                if (epoch !== syncEpoch || !same(connection)) return;
                if (typeof page.sceneCursor !== 'number') return;
                const nextCursor = page.sceneCursor;
                const nextWatermark = page.more ? (page.watermark || watermark || 0) : 0;
                await applyRemoteScenePage(page.scenes || [], recheck ? null : cursorKey, nextCursor, nextWatermark, status.boot || '');
                if (epoch !== syncEpoch || !same(connection)) return;
                cursor = nextCursor;
                watermark = nextWatermark;
                if (!page.more) break;
            }
        }
        async function sendValues(connection, seed) {
            const batch = { settings: [], custom_dict: [] };
            const drafts = [];
            for (const entry of entries) {
                const pending = gmGet(draftKey(entry), null);
                if (pending?.dirty) {
                    const { dirty, ...record } = pending;
                    batch[entry.table].push(record);
                    drafts.push([entry, pending]);
                } else if (seed && !gmGet(remoteKey(entry), null)) {
                    batch[entry.table].push({ key: entry.key, value: entry.read(), author: client(), updatedAt: Date.now(), seed: true });
                }
            }
            if (!batch.settings.length && !batch.custom_dict.length) return;
            const result = await request(connection, 'push', batch);
            if (!same(connection)) return;
            for (const [entry, draft] of drafts) {
                if (gmGet(draftKey(entry), null)?.updatedAt === draft.updatedAt) gmSet(draftKey(entry), { ...draft, dirty: false });
            }
            if (result.rejected.length) {
                show({ errors: state.errors + result.rejected.length });
                recordSyncErrors(result.rejected, 'settings');
            }
            await pull(connection, true);
        }
        async function advance(connection, epoch) {
            const status = await request(connection, 'status', undefined, epoch);
            if (epoch !== syncEpoch || !same(connection)) return;
            const signature = connection.port + ':' + connection.token;
            const newPair = identity !== signature;
            if (newPair) {
                for (const entry of entries) gmSet(remoteKey(entry), null);
            }
            if (newPair || boot !== status.boot || revision > status.revision) {
                boot = status.boot;
                await pull(connection, true);
                if (epoch !== syncEpoch || !same(connection)) return;
            }
            await pull(connection);
            if (epoch !== syncEpoch || !same(connection)) return;
            await pullScenes(connection, epoch, status);
            if (epoch !== syncEpoch || !same(connection)) return;
            await sendPendingDeletions(connection, epoch);
            if (epoch !== syncEpoch || !same(connection)) return;
            await sendValues(connection, newPair);
            if (epoch !== syncEpoch || !same(connection)) return;
            identity = signature;
            let remaining = false;
            if (IS_LIVE_HOST) {
                const queued = await queuedPage(outbox, 'stamp');
                if (epoch !== syncEpoch || !same(connection)) return;
                remaining = queued.length >= batchSize;
                if (queued.length) {
                    const packet = {};
                    for (const item of queued) (packet[item.table] ||= []).push(item.row);
                    const result = await request(connection, 'push', packet, epoch);
                    if (epoch !== syncEpoch || !same(connection)) return;
                    const deferred = await acknowledge(queued, result);
                    const conflicts = recoveryConflicts(result);
                    const permRejects = (result.rejected || []).filter(r => r.table !== 'scenes' || !conflicts.has(r.index));
                    const errors = permRejects.length;
                    show({ sent: state.sent + queued.length - errors - conflicts.size, errors: state.errors + errors });
                    if (permRejects.length) recordSyncErrors(permRejects);
                    if (deferred) {
                        if (epoch !== syncEpoch || !same(connection)) return;
                        await pullScenes(connection, epoch, status, true);
                        if (epoch !== syncEpoch || !same(connection)) return;
                    }
                }
            }
            await pull(connection);
            if (epoch !== syncEpoch || !same(connection)) return;
            await pullScenes(connection, epoch, status);
            const stats = IS_LIVE_HOST ? await outboxStats() : { pending: 0, quarantinedDeletions: 0, recoveryPending: 0 };
            if (epoch === syncEpoch && same(connection)) {
                syncTabCounters(stats);
                const notes = [];
                if (stats.pending) notes.push('待传 ' + stats.pending + ' 条');
                if (stats.recoveryPending) notes.push(stats.recoveryPending + ' 个场次等待核对恢复凭据');
                if (stats.quarantinedDeletions) notes.push('隔离异常删除 ' + stats.quarantinedDeletions + ' 条');
                if (state.errors) notes.push('永久拒绝 ' + state.errors + ' 条');
                show({ ...stats, text: '已连接' + (notes.length ? ' · ' + notes.join(' · ') : '') });
            }
            delay = remaining ? 120 : 8000;
        }
        const host=()=>!IS_LIVE_HOST || isLiveRoomHostFrame();
        async function tick() {
            if(running&&!host()){timer=null;scheduledAt=0;setTimeout(()=>schedule(0),1500);return;}
            timer = null;
            scheduledAt = 0;
            const connection = pair();
            if (!connection || working || state.migrating) return;
            const epoch = syncEpoch;
            working = true;
            try { await advance(connection, epoch); if (epoch === syncEpoch) retryAt = 0; }
            catch (error) {
                if (epoch === syncEpoch && same(connection)) {
                    show({ text: error.message || '桌面端离线，本地继续记录' });
                    delay = Math.min(45000, Math.max(2500, delay * 2));
                    retryAt = Date.now() + delay;
                }
            } finally {
                if (epoch === syncEpoch) {
                    working = false;
                    schedule(delay);
                }
            }
        }
        function schedule(wait) {
            if (!running || !pair() || state.migrating || working) return;
            const next = Math.max(Date.now() + wait, retryAt);
            if (timer && scheduledAt <= next) return;
            if (timer) clearTimeout(timer);
            scheduledAt = next;
            timer = setTimeout(tick, Math.max(0, next - Date.now()));
        }
        function kick(message) {
            syncEpoch++;
            const abort = activeAbort;
            activeAbort = null;
            if (abort) try { abort(); } catch {}
            working = false;
            delay = 1500;
            retryAt = 0;
            if (timer) { clearTimeout(timer); timer = null; scheduledAt = 0; }
            if (message !== undefined) show({ text: message });
            if (!running && host()) attach();
            if (pair()) schedule(10);
        }
        function attach() {
            if (running || !host()) return;
            running = true;
            if(IS_LIVE_HOST&&typeof BroadcastChannel==='function'){
                deletionChannel=new BroadcastChannel('bili-toolbox-deletions-v163');
                deletionChannel.onmessage=()=>void reloadDeletions().catch(()=>{});
            }
            for (const entry of entries) gmWatch(entry.gm, (_key, prev, next, remote) => {
                if (prev !== next) track(entry, next, remote);
            });
            gmWatch(pairingKey, (_key, prev, next, remote) => {
                const changed = prev?.port !== next?.port || prev?.token !== next?.token;
                if (!remote && !changed) return;
                const current = pair();
                if (!remote && current && identity === current.port + ':' + current.token && state.text.startsWith('已连接')) return;
                kick(current ? '正在连接…' : '等待配对');
            });
            schedule(20);
        }

        async function totals() {
            const db = await LiveArchive.open();
            return new Promise((resolve, reject) => {
                const tx = db.transaction(stores);
                const counts = stores.map(name => tx.objectStore(name).count());
                tx.oncomplete = () => resolve(counts.reduce((sum, req) => sum + req.result, 0));
                tx.onabort = () => reject(tx.error);
            });
        }
        async function migrate() {
            const connection = pair();
            if (!connection || !IS_LIVE_HOST || state.migrating) return;
            if(working){show({text:'同步进行中，请稍后迁移'});return;}
            const checkpoint = 'toolbox.desktopMigration.' + connection.port;
            const run = async () => {
                show({ migrating: true, text: '正在迁移浏览器归档…', progress: 0, total: 0 });
                try {
                    await request(connection, 'status');
                    await pull(connection,true);
                    await sendPendingDeletions(connection);
                    const total = await totals();
                    let point = gmGet(checkpoint, null);
                    if (!point || point.token !== connection.token) point = { token: connection.token, index: 0, after: '', progress: 0, errors: 0 };
                    for (let i = point.index; i < stores.length; i++) {
                        const table = stores[i];
                        const key = table === 'scenes' ? 'id' : 'key';
                        for (;;) {
                            await pull(connection);
                            await sendPendingDeletions(connection);
                            if (!same(connection)) throw Error('配对已更新，迁移暂停');
                            const rows = await queuedPage(table, null, point.after);
                            if (!rows.length) break;
                            const result = await request(connection, 'push', { [table]: rows });
                            if (table === 'scenes' && recoveryConflicts(result).size) throw Error('场次恢复凭据冲突，迁移已暂停，进度已保留');
                            if (result.rejected.length) recordSyncErrors(result.rejected, table);
                            point = { ...point, index: i, after: rows.at(-1)[key], progress: point.progress + rows.length,
                                errors: point.errors + result.rejected.length };
                            gmSet(checkpoint, point);
                            show({ progress: point.progress, total, text: '正在迁移 · ' + point.progress + ' / ' + total });
                        }
                        point = { ...point, after: '', index: i + 1 };
                        gmSet(checkpoint, point);
                    }
                    await pull(connection);
                    gmSet(checkpoint, null);
                    show({ progress: total, total, errors: state.errors + point.errors,
                        text: '迁移完成 · 已处理 ' + point.progress + ' 条' + (point.errors ? ' · 跳过 ' + point.errors + ' 条格式异常记录' : '') });
                } catch (error) {
                    show({ text: '迁移暂停 · ' + error.message + ' · 再点按钮可继续' });
                } finally { show({ migrating: false }); schedule(8000); }
            };
            if (navigator.locks?.request) {
                await navigator.locks.request('bili-toolbox-desktop-migrate', { ifAvailable: true }, lock => {
                    if (lock) return run();
                    show({ text: '另一个直播标签页正在迁移' });
                });
            } else await run();
        }
        const dmCache=[],dmNodes=new WeakMap();
        const normDmText=s=>String(s||'').replace(/upower_(?=\[)/gi,'').trim();
        const normDmToken=s=>normDmText(s).replace(/^\[(.*)\]$/,'$1').replace(/^(?:UPOWER|UP)_\d+_/i,'').trim().toLowerCase();
        function rememberDanmu(room,parsed){
            const info=parsed?.info;if(!Array.isArray(info))return;
            const parse=x=>{try{return typeof x==='string'?JSON.parse(x):x||{};}catch{return {};}};
            const meta=parse(info[0]?.[15]),extra=parse(meta.extra),data=parsed.data||{};
            const id=[data.id_str,data.dmid_str,data.dmid,parsed.dmid,extra.dmid_str,extra.dmid,meta.dmid_str,meta.dmid,extra.id_str,parsed.msg_id].find(x=>x&&String(x)!=='0');
            if(!id)return;
            const now=Date.now();
            const text=normDmText(info[1]||extra.content||'');
            const emote=normDmToken(info[0]?.[13]?.emoticon_unique||extra.emoticon_unique||text);
            dmCache.push({room:String(room),uid:String(info[2]?.[0]||''),user:String(info[2]?.[1]||''),text,emote,imageOnly:Boolean(info[0]?.[13]?.url||extra.emoticon_unique||Number(extra.dm_type)===1),id:String(id),at:now});
            while(dmCache.length>500||dmCache[0]&&now-dmCache[0].at>10000)dmCache.shift();
        }
        function matchDanmu(room,uid,user,text,row){
            const cleanText=normDmText(text), cleanToken=normDmToken(text);
            const previous=row&&dmNodes.get(row);if(previous?.text===cleanText&&previous?.room===room&&previous?.uid===uid)return previous.id;
            const now=Date.now(),norm=s=>String(s||'').normalize('NFKC').trim().toLowerCase();
            const sameText=d=>d.text===cleanText || (cleanToken && (d.imageOnly || /^\[[^\[\]\r\n]{1,150}\]$/.test(cleanText) || /^\[[^\[\]\r\n]{1,150}\]$/.test(d.text)) && (normDmToken(d.text)===cleanToken || d.emote===cleanToken));
            const i=dmCache.findIndex(d=>!d.used&&now-d.at<=5000&&d.room===String(room)&&sameText(d)&&(d.uid&&uid?d.uid===String(uid):norm(d.user)===norm(user)));
            if(i<0)return '';
            dmCache[i].used=true;if(row)dmNodes.set(row,{room,uid,text:cleanText,id:dmCache[i].id});return dmCache[i].id;
        }
        function openDesktop(deepLink) {
            const href = String(deepLink || '').trim();
            if (!href.toLowerCase().startsWith('bltbox://')) return;
            try {
                const a = document.createElement('a');
                a.href = href;
                a.style.display = 'none';
                document.body.appendChild(a);
                a.click();
                a.remove();
            } catch {}
        }
        function card() {
            const status = el('div', { className: 'card-sub', 'aria-live': 'polite' }, state.text);
            const diagSummary = el('div', { className: 'desktop-sync-stats' });
            const lastErrEl = el('div', { className: 'desktop-sync-err', hidden: true });
            const pill=el('span',{className:'status-pill'},'未配对');
            const count=el('small',{},'0 条');
            const details = el('details', { className: 'desktop-sync' });
            const progress = el('progress', { hidden: true });
            const bind = el('button', { type: 'button', className: 'btn btn-sm btn-primary', onClick: () => {
                const input = window.prompt('输入本地桌面端端口', String(pair()?.port || 18765));
                if (input === null) return;
                const port = Number(input);
                if (!Number.isInteger(port) || port < 1024 || port > 65535) { show({ text: '请输入 1024–65535 之间的端口' }); return; }
                const entered = window.prompt('粘贴桌面端「联动设置」中复制的配对 Token');
                if (entered === null) return;
                const token = entered.trim();
                if (!/^[a-f0-9]{64}$/.test(token)) { show({ text: '配对 Token 应为 64 位十六进制字符' }); return; }
                gmSet(pairingKey, { port, token });
                kick('正在连接…');
            } }, '设置端口与 Token');
            const reconnectBtn = el('button', { type: 'button', className: 'btn btn-sm', onClick: () => {
                if (!pair() || state.migrating) return;
                kick('正在连接…');
            } }, '立即重连');
            const retryDelBtn = el('button', { type: 'button', className: 'btn btn-sm', hidden: true, title: '重新核验并尝试上传已隔离的异常删除记录', onClick: () => {
                void retryQuarantinedDeletions();
            } }, '重试隔离删除');
            const openDesktopBtn = el('button', { type: 'button', className: 'btn btn-sm', title: '通过bltbox://协议在桌面端直达本直播间', onClick: () => {
                const room = typeof getLiveRoomId === 'function' ? getLiveRoomId() : '';
                if (!room) { show({ text: '当前页面未识别到直播间号' }); return; }
                openDesktop('bltbox://room/' + encodeURIComponent(room));
            } }, '桌面端打开本房');
            const upload = el('button', { type: 'button', className: 'btn btn-sm btn-blue',
                onClick: () => { void migrate(); } }, '迁移 IndexedDB 历史');
            const disconnect = el('button', { type: 'button', className: 'btn btn-sm', onClick: () => {
                gmSet(pairingKey, null);
                kick('等待配对');
            } }, '解除配对');
            details.append(el('summary', {}, '本地桌面端同步',pill,count), status, diagSummary, lastErrEl,
                el('div', { className: 'desktop-sync-actions' }, bind, reconnectBtn, retryDelBtn, openDesktopBtn, upload, disconnect), progress);
            const render = current => {
                pill.className='status-pill '+(current.text.startsWith('已连接')?'ok live-dot':pair()?'warn':'');
                pill.textContent=current.text.startsWith('已连接')?'已连接':pair()?'待连接':'未配对';
                count.textContent=current.sent+' 条';
                status.textContent = (pair()?'127.0.0.1:'+pair().port+' · ':'')+current.text + (current.sent && !current.migrating ? ' · 已补传 ' + current.sent + ' 条' : '');
                const verTxt = scriptVersion.startsWith('__BLT_') ? '2.3.0' : scriptVersion;
                const buildTxt = scriptBuild.startsWith('__BLT_') ? 'dev' : scriptBuild;
                diagSummary.textContent = `脚本v${verTxt}(${buildTxt}) · 成功${current.sent || 0} · 待传${current.pending || 0} · 永久拒绝${current.errors || 0} · 删除隔离${current.quarantinedDeletions || 0} · 恢复核验${current.recoveryPending || 0}`;
                const diag = readDiag();
                const latestReason = current.lastError || (diag.recentErrors.at(-1) ? `${diag.recentErrors.at(-1).table}:${diag.recentErrors.at(-1).reason}` : '');
                lastErrEl.hidden = !latestReason;
                if (latestReason) lastErrEl.textContent = '最近失败原因：' + latestReason + '（格式异常已停止自动重传，网络断开将自动重试）';
                reconnectBtn.disabled = !pair() || current.migrating;
                retryDelBtn.hidden = !(current.quarantinedDeletions > 0);
                retryDelBtn.disabled = !pair() || current.migrating;
                openDesktopBtn.disabled = !IS_LIVE_HOST;
                upload.disabled = !IS_LIVE_HOST || !pair() || current.migrating;
                upload.title = IS_LIVE_HOST ? '' : '在任意直播间页面迁移';
                disconnect.disabled = !pair() || current.migrating;
                progress.hidden = !current.migrating;
                progress.max = Math.max(1, current.total || 1);
                progress.value = current.progress || 0;
            };
            listeners.add(render);
            render(state);
            return details;
        }
        card.openDesktop = openDesktop;
        return { enqueue, success, attach, card, outbox, tombstones, rememberDanmu, matchDanmu, guard, isBlocked, rememberTombstones, matchesDeletion, queueDeletion, notifyDeleted };
    })();

    const SceneEvidence = (() => {
// Shared scene evidence model and event receipt pairing.
// Embedded into the generated userscript alongside server/guards.cjs.
const PROTOCOL_VERSION = 2;
const SCENE_GAP_LIMIT = 2 * 3600 * 1000;
const ENDED_REOPEN_GRACE = 10 * 60 * 1000;
const FUTURE_SKEW_LIMIT = 120 * 1000;
const RECOVERY_MIN_SPAN_MS = 60 * 1000;
const MAX_TIME_MS = 8640000000000000;
const RECEIVED_SOURCE_ORDER = ['desktop-ws', 'userscript-ws', 'userscript-dom', 'desktop-poll', 'userscript-poll', 'legacy', 'unknown', ''];

const evMillis = value => Number.isSafeInteger(Number(value)) && Number(value) > 0 && Number(value) <= MAX_TIME_MS ? Number(value) : 0;
const evStr = (value, max = 400) => String(value ?? '').slice(0, max);
const isShutdownInferredId = id => typeof id === 'string' && id.startsWith('desktop-shutdown:');

function evRangesUnion(ranges) {
    const grouped = [];
    const valid = (Array.isArray(ranges) ? ranges : [])
        .filter(range => Array.isArray(range) && evMillis(range[0]) && evMillis(range[1]) >= evMillis(range[0]));
    for (const [from, to] of valid.map(values => [Number(values[0]), Number(values[1])]).sort((a, b) => a[0] - b[0])) {
        const last = grouped.at(-1);
        if (last && from <= last[1]) last[1] = Math.max(last[1], to);
        else grouped.push([from, to]);
    }
    return grouped;
}

function receivedSourceRank(src) {
    const idx = RECEIVED_SOURCE_ORDER.indexOf(String(src || ''));
    return idx >= 0 ? idx : RECEIVED_SOURCE_ORDER.length;
}

function mergeReceivedPair(old, row) {
    const aTime = evMillis(old?.receivedAt);
    const bTime = evMillis(row?.receivedAt);
    const aSrc = evStr(old?.receivedSource || (aTime ? (old?.source === 'dom' ? 'userscript-dom' : old?.source || 'unknown') : ''), 60);
    const bSrc = evStr(row?.receivedSource || (bTime ? (row?.source === 'dom' ? 'userscript-dom' : row?.source || 'unknown') : ''), 60);
    if (!aTime && !bTime) return null;
    if (aTime && !bTime) return { receivedAt: aTime, receivedSource: aSrc || 'unknown' };
    if (!aTime && bTime) return { receivedAt: bTime, receivedSource: bSrc || 'unknown' };
    if (aTime < bTime) return { receivedAt: aTime, receivedSource: aSrc || 'unknown' };
    if (bTime < aTime) return { receivedAt: bTime, receivedSource: bSrc || 'unknown' };
    const ra = receivedSourceRank(aSrc), rb = receivedSourceRank(bSrc);
    if (ra < rb) return { receivedAt: aTime, receivedSource: aSrc || 'unknown' };
    if (rb < ra) return { receivedAt: bTime, receivedSource: bSrc || 'unknown' };
    const ka = String(old?.key || ''), kb = String(row?.key || '');
    return ka <= kb
        ? { receivedAt: aTime, receivedSource: aSrc || 'unknown' }
        : { receivedAt: bTime, receivedSource: bSrc || 'unknown' };
}

function deriveSceneState(scene) {
    if (!scene) return 'UNKNOWN';
    const live = evMillis(scene.lastLiveAt);
    const ended = evMillis(scene.endEvidenceAt);
    const inferredAt = evMillis(scene.inferredAt);
    if (ended > 0 && ended >= live) return 'ENDED';
    if (inferredAt > 0 && inferredAt >= live) return 'INFERRED_ENDED';
    if (live > 0) return 'LIVE';
    return 'UNKNOWN';
}

function sceneClosedEvidence(scene) {
    const state = deriveSceneState(scene);
    if (state === 'ENDED') {
        const at = evMillis(scene.endEvidenceAt);
        return { state, at, id: evStr(scene.endEvidenceId || (at ? 'end:' + scene.id + ':' + at : ''), 180) };
    }
    if (state === 'INFERRED_ENDED') {
        const at = evMillis(scene.inferredAt);
        return { state, at, id: evStr(scene.inferredId || (at ? 'inf:' + scene.id + ':' + at : ''), 180) };
    }
    return { state, at: 0, id: '' };
}

function normalizeLegacyScene(scene) {
    if (!scene || typeof scene !== 'object') return null;
    const startedAt = evMillis(scene.startedAt);
    const lastLiveAt = evMillis(scene.lastLiveAt);
    const legacyEnded = evMillis(scene.endedAt);
    const protocolVersion = Number(scene.protocolVersion) || 1;
    let endEvidenceAt = evMillis(scene.endEvidenceAt);
    let endEvidenceSource = evStr(scene.endEvidenceSource || '', 60);
    let endEvidenceId = evStr(scene.endEvidenceId || '', 180);
    let endOccurredAt = evMillis(scene.endOccurredAt) || null;
    let inferredAt = evMillis(scene.inferredAt);
    let inferredSource = evStr(scene.inferredSource || '', 60);
    let inferredId = evStr(scene.inferredId || '', 180);
    let estimatedEndedAt = evMillis(scene.estimatedEndedAt);

    if (!endEvidenceAt && legacyEnded > 0 && !(protocolVersion >= 2 && inferredAt > 0 && !endEvidenceAt)) {
        endEvidenceAt = legacyEnded;
        endEvidenceSource = endEvidenceSource || 'legacy-unknown';
        endEvidenceId = endEvidenceId || ('legacy:' + (scene.id || '') + ':' + legacyEnded);
    }
    return {
        ...scene,
        startedAt,
        lastLiveAt,
        endEvidenceAt,
        endEvidenceSource,
        endEvidenceId,
        endOccurredAt,
        inferredAt,
        inferredSource,
        inferredId,
        estimatedEndedAt,
        protocolVersion
    };
}

function mergeTitleHistories(items) {
    const ordered = new Map();
    for (const item of items) {
        if (!item) continue;
        const entries = Array.isArray(item.titleHistory) && item.titleHistory.length
            ? item.titleHistory
            : (item.title ? [{ title: item.title, at: evMillis(item.titleAt) || evMillis(item.lastLiveAt) || evMillis(item.startedAt) }] : []);
        for (const entry of entries) {
            const title = evStr(entry?.title, 400).trim();
            const at = evMillis(entry?.at);
            if (title && at) ordered.set(JSON.stringify([at, title]), { title, at });
        }
    }
    return [...ordered.values()]
        .sort((a, b) => a.at - b.at || a.title.localeCompare(b.title))
        .filter((entry, index, history) => index === 0 || history[index - 1].title !== entry.title);
}

function validateRecoveryProof(recovery, sceneId, closed, incomingLive, now) {
    if (!recovery || typeof recovery !== 'object') {
        return { ok: false, reason: 'recovery_unverified' };
    }
    if (recovery.sceneId && recovery.sceneId !== sceneId) {
        return { ok: false, reason: 'recovery_scene_mismatch' };
    }
    const from = evMillis(recovery.from);
    const to = evMillis(recovery.to);
    const targetEndAt = evMillis(recovery.targetEndAt);
    const targetEndId = evStr(recovery.targetEndId || '', 180);
    const samples = Number(recovery.samples) || 0;
    const wsOk = recovery.wsAuthenticated === true;
    const span = to >= from ? to - from : 0;

    if (!from || !to || span < RECOVERY_MIN_SPAN_MS || samples < 2 || !wsOk) {
        return { ok: false, reason: 'recovery_insufficient_proof' };
    }
    if (to > now + FUTURE_SKEW_LIMIT || from > now + FUTURE_SKEW_LIMIT) {
        return { ok: false, reason: 'future_clock_skew' };
    }
    // Must explicitly identify and strictly match the current closed evidence,
    // and the verification window must occur strictly after the closed evidence.
    if (closed.at > 0) {
        if (!targetEndId || (closed.id && targetEndId !== closed.id)) {
            return { ok: false, reason: 'recovery_target_mismatch' };
        }
        if (targetEndAt !== closed.at) {
            return { ok: false, reason: 'recovery_target_mismatch' };
        }
        if (from <= closed.at || to <= closed.at) {
            return { ok: false, reason: 'recovery_stale_window' };
        }
    }
    if (incomingLive > 0 && to < closed.at) {
        return { ok: false, reason: 'recovery_stale_window' };
    }
    return { ok: true, reason: '' };
}


// A snapshot can cross several offline breaks. Link each verified recovery to
// its predecessor so a receiver can walk back to its own exact closing event.
// The ID is deterministic across the browser and the desktop, including replay.
function canonicalRecovery(raw, scene, now, previousId = '') {
    if (!raw || raw.sceneId !== scene.id || typeof raw.targetEndId !== 'string' ||
        !raw.targetEndId || raw.targetEndId.length > 180) return null;
    const at = evMillis(raw.targetEndAt), from = evMillis(raw.from), to = evMillis(raw.to);
    if (at < scene.startedAt || to > scene.lastLiveAt || !Number.isSafeInteger(raw.samples)) return null;
    if (!validateRecoveryProof(raw, scene.id, {at, id:raw.targetEndId}, scene.lastLiveAt, now).ok) return null;
    const recoveryId = JSON.stringify([scene.id, at, raw.targetEndId, from, to]);
    if (raw.recoveryId != null && raw.recoveryId !== recoveryId) return null;
    const parent = raw.previousRecoveryId ?? previousId;
    if (typeof parent !== 'string' || parent.length > 1500 || parent === recoveryId) return null;
    return {
        sceneId: scene.id, targetEndAt: at, targetEndId: raw.targetEndId,
        from, to, source: evStr(raw.source || 'v2-sync', 60),
        wsAuthenticated: true, samples: raw.samples, recoveryId, previousRecoveryId: parent
    };
}

function recoveryList(scene, now) {
    if (!scene) return [];
    const list = Array.isArray(scene.recoveryHistory) ? scene.recoveryHistory : [];
    return [...list, scene.lastRecovery].map(p => canonicalRecovery(p, scene, now)).filter(Boolean);
}

function unionRecoveries(records) {
    const byId = new Map();
    for (const p of records) {
        const prior = byId.get(p.recoveryId);
        // Prefer a linked copy to the same proof sent by an earlier v2 client.
        if (!prior || Number(!!p.previousRecoveryId) > Number(!!prior.previousRecoveryId) ||
            (!!p.previousRecoveryId === !!prior.previousRecoveryId && JSON.stringify(p) < JSON.stringify(prior))) {
            byId.set(p.recoveryId, p);
        }
    }
    return [...byId.values()].sort((a,b) => a.targetEndAt - b.targetEndAt ||
        a.to - b.to || (a.recoveryId < b.recoveryId ? -1 : 1));
}

function recoveryPath(scene, closed, history, head, now) {
    const raw = scene.recovery || scene.lastRecovery;
    // Preserve the detailed legacy rejection reasons, even for malformed rows.
    const fallback = validateRecoveryProof(raw, scene.id, closed, scene.lastLiveAt, now);
    if (!head) return { reason: fallback.reason || 'recovery_invalid_proof' };
    // A proof for an earlier interruption must not skip a later known ending.
    for (const [at,id] of [[scene.endEvidenceAt,scene.endEvidenceId],[scene.inferredAt,scene.inferredId]]) {
        if (at && at < scene.lastLiveAt && (at > head.targetEndAt ||
            (at === head.targetEndAt && id && id !== head.targetEndId))) {
            return { reason: 'recovery_target_mismatch' };
        }
    }
    const byId = new Map(history.map(p => [p.recoveryId,p]));
    const path = [];
    for (let p = head; p; ) {
        path.push(p);
        if (p.targetEndAt === closed.at && p.targetEndId === closed.id) return { path: path.reverse() };
        if (p.targetEndAt <= closed.at || !p.previousRecoveryId) break;
        const prev = byId.get(p.previousRecoveryId);
        // Strict time ordering also makes cycles impossible.
        if (!prev || prev.to > p.targetEndAt) return { reason: 'recovery_history_incomplete' };
        p = prev;
    }
    return { reason: 'recovery_target_mismatch' };
}

function isInOfflineInterval(scene, time) {
    const t = evMillis(time);
    if (!t || !scene || !Array.isArray(scene.offlineIntervals) || !scene.offlineIntervals.length) return false;
    return scene.offlineIntervals.some(range => Array.isArray(range) && t > evMillis(range[0]) && t < evMillis(range[1]));
}

function maxCoverageEnd(ranges) {
    let maxEnd = 0;
    for (const r of (Array.isArray(ranges) ? ranges : [])) {
        if (Array.isArray(r) && evMillis(r[1]) > maxEnd) maxEnd = evMillis(r[1]);
    }
    return maxEnd;
}

/**
 * Validates incoming scene evidence and merges it with existing scene state.
 * Returns { scene, events, rejected, reason, diagnostics, revivalBlocked }.
 */
function validateAndMergeScene(rawOld, rawIncoming, ctx = {}) {
    const now = evMillis(ctx.now) || Date.now();
    const nextSceneStartedAt = evMillis(ctx.nextSceneStartedAt);
    const old = rawOld ? normalizeLegacyScene(rawOld) : null;
    const incoming = normalizeLegacyScene(rawIncoming);
    const events = [];
    const diagnostics = [];

    if (!incoming || !incoming.id || !incoming.room || !incoming.startedAt) {
        return { scene: old, events, rejected: true, reason: 'invalid_scene', diagnostics, revivalBlocked: false };
    }
    if (incoming.startedAt > now + FUTURE_SKEW_LIMIT) {
        return { scene: old, events, rejected: true, reason: 'future_clock_skew', diagnostics, revivalBlocked: false };
    }

    const isV2 = incoming.protocolVersion >= PROTOCOL_VERSION;
    const src = evStr(ctx.source || incoming.evidenceSource || (isV2 ? 'v2-sync' : 'legacy'), 60);
    const futureLimit = now + FUTURE_SKEW_LIMIT;

    // 1. Check future clock skew on incoming timestamps.
    let incomingLive = incoming.lastLiveAt;
    let incomingEnd = incoming.endEvidenceAt;
    let incomingInferred = incoming.inferredAt;
    let incomingEstEnd = incoming.estimatedEndedAt;
    let skewBlocked = false;

    if (incomingLive > futureLimit) {
        skewBlocked = true;
        incomingLive = 0;
        diagnostics.push('future_clock_skew:lastLiveAt');
        events.push({
            eventId: 'skew:live:' + incoming.id + ':' + incoming.lastLiveAt,
            sceneId: incoming.id, room: incoming.room, type: 'EVIDENCE_QUARANTINED',
            reason: 'future_clock_skew', source: src, observedAt: now, occurredAt: null,
            details: { field: 'lastLiveAt', value: incoming.lastLiveAt }
        });
    }
    if (incomingEnd > futureLimit) {
        skewBlocked = true;
        incomingEnd = 0;
        diagnostics.push('future_clock_skew:endEvidenceAt');
        events.push({
            eventId: 'skew:end:' + incoming.id + ':' + incoming.endEvidenceAt,
            sceneId: incoming.id, room: incoming.room, type: 'EVIDENCE_QUARANTINED',
            reason: 'future_clock_skew', source: src, observedAt: now, occurredAt: null,
            details: { field: 'endEvidenceAt', value: incoming.endEvidenceAt }
        });
    }
    if (incomingInferred > futureLimit) {
        skewBlocked = true;
        incomingInferred = 0;
        diagnostics.push('future_clock_skew:inferredAt');
        events.push({
            eventId: 'skew:inf:' + incoming.id + ':' + incoming.inferredAt,
            sceneId: incoming.id, room: incoming.room, type: 'EVIDENCE_QUARANTINED',
            reason: 'future_clock_skew', source: src, observedAt: now, occurredAt: null,
            details: { field: 'inferredAt', value: incoming.inferredAt }
        });
    }

    const oldClosed = sceneClosedEvidence(old);
    const oldState = oldClosed.state;
    const oldLive = evMillis(old?.lastLiveAt);
    const oldEnd = evMillis(old?.endEvidenceAt);
    const oldInferred = evMillis(old?.inferredAt);
    const oldEstEnd = evMillis(old?.estimatedEndedAt);
    const oldRefEnd = old ? (oldEnd || oldInferred || oldLive || old.startedAt) : 0;

    // 2. Check whether incoming attempts to revive a closed or superseded scene.
    let revivalBlocked = false;
    let blockReason = '';
    const existing = unionRecoveries(recoveryList(old, now));
    const received = isV2 ? recoveryList(incoming, now) : [];
    // A freshly verified local observation has no link yet. Never invent links
    // for a forwarded lastRecovery or use a time interval as proof.
    const parent = existing.at(-1);
    const fresh = isV2 && incoming.recovery ? canonicalRecovery(incoming.recovery, incoming, now,
        parent && parent.to <= evMillis(incoming.recovery.targetEndAt) ? parent.recoveryId : '') : null;
    if (fresh) received.push(fresh);
    const combined = unionRecoveries([...existing, ...received]);
    const head = incoming.recovery ? fresh : canonicalRecovery(incoming.lastRecovery, incoming, now);
    const incomingIsSelfClosed = (incomingEnd > 0 && incomingEnd >= incomingLive) || (incomingInferred > 0 && incomingInferred >= incomingLive);

    if (nextSceneStartedAt > 0 && incomingLive > 0 && (!old || oldClosed.at === 0 || incomingLive > oldClosed.at)) {
        // A newer scene already exists for this room: never allow reopening into LIVE,
        // and never advance lastLiveAt beyond nextSceneStartedAt.
        if (!incomingIsSelfClosed || incomingLive > nextSceneStartedAt) {
            revivalBlocked = true;
            blockReason = 'newer_scene_exists';
            diagnostics.push('newer_scene_exists');
            if (oldClosed.at > 0) incomingLive = 0;
            else incomingLive = Math.min(incomingLive, nextSceneStartedAt);
            events.push({
                eventId: 'block:newer:' + incoming.id + ':' + incoming.lastLiveAt,
                sceneId: incoming.id, room: incoming.room, type: 'REVIVAL_BLOCKED',
                reason: 'newer_scene_exists', source: src, observedAt: now, occurredAt: null,
                details: { attemptedLiveAt: incoming.lastLiveAt, nextSceneStartedAt }
            });
        }
    } else if (old && oldClosed.at > 0 && incomingLive > oldClosed.at) {
        if (isV2) {
            const check = recoveryPath(incoming, oldClosed, combined, head, now);
            if (!check.path || skewBlocked) {
                revivalBlocked = true;
                blockReason = check.reason || 'future_clock_skew';
                incomingLive = 0;
                if (incomingEnd > oldEnd) {
                    // Do not let an unverified revival fabricate a newer endEvidenceAt either.
                    incomingEnd = 0;
                }
                if (incomingInferred > oldInferred) { incomingInferred = 0; incomingEstEnd = 0; }
                diagnostics.push(blockReason);
                events.push({
                    eventId: 'block:' + blockReason + ':' + incoming.id + ':' + incoming.lastLiveAt + ':' + oldClosed.at,
                    sceneId: incoming.id, room: incoming.room, type: 'REVIVAL_BLOCKED',
                    reason: blockReason, source: src, observedAt: now, occurredAt: null,
                    details: { attemptedLiveAt: incoming.lastLiveAt, closedAt: oldClosed.at, closedId: oldClosed.id }
                });
            }
        } else {
            // Legacy v1 compatibility screen: 10m reopen grace / 2h gap limit.
            const staleLegacy = Boolean(
                (oldEnd > 0 && incomingLive - oldEnd > ENDED_REOPEN_GRACE) ||
                (oldRefEnd > 0 && incomingLive - oldRefEnd > SCENE_GAP_LIMIT)
            );
            if (staleLegacy) {
                revivalBlocked = true;
                blockReason = 'legacy_stale_revival';
                incomingLive = 0;
                if (incomingEnd > oldEnd && incomingEnd - oldEnd > SCENE_GAP_LIMIT) incomingEnd = 0;
                diagnostics.push('legacy_stale_revival');
                events.push({
                    eventId: 'block:legacy:' + incoming.id + ':' + incoming.lastLiveAt + ':' + oldClosed.at,
                    sceneId: incoming.id, room: incoming.room, type: 'REVIVAL_BLOCKED',
                    reason: 'legacy_stale_revival', source: src, observedAt: now, occurredAt: null,
                    details: { attemptedLiveAt: incoming.lastLiveAt, closedAt: oldClosed.at }
                });
            }
        }
    } else if (!isV2 && old && oldRefEnd > 0 && incomingLive > oldRefEnd + SCENE_GAP_LIMIT) {
        // Legacy >2h gap protection on an unclosed scene.
        revivalBlocked = true;
        blockReason = 'legacy_gap_limit';
        incomingLive = 0;
        diagnostics.push('legacy_gap_limit');
    }

    // 3. Merge trustworthy historical coverage, offlineIntervals, and titleHistory even when revival was blocked.
    const oldOffline = Array.isArray(old?.offlineIntervals) ? old.offlineIntervals : [];
    const incomingOffline = Array.isArray(incoming.offlineIntervals) ? incoming.offlineIntervals : [];
    const history = revivalBlocked || skewBlocked ? existing : combined;
    const priorIds = new Set(existing.map(p => p.recoveryId));
    const derivedOffline = [];
    for (const p of history) {
        if (!isShutdownInferredId(p.targetEndId)) derivedOffline.push([p.targetEndAt, p.from]);
        if (priorIds.has(p.recoveryId)) continue;
        events.push({
            eventId: 'reopen:' + incoming.id + ':' + p.targetEndAt + ':' + p.to,
            sceneId: incoming.id, room: incoming.room, type: 'REOPENED',
            reason: isShutdownInferredId(p.targetEndId) ? 'shutdown_reconciled' : 'verified_recovery',
            source: p.source, observedAt: p.to, occurredAt: null,
            details: { from: p.from, to: p.to, targetEndAt: p.targetEndAt, targetEndId: p.targetEndId, recoveryId: p.recoveryId }
        });
    }
    const mergedOfflineIntervals = evRangesUnion([
        ...oldOffline,
        ...((!revivalBlocked && !skewBlocked) ? incomingOffline : []),
        ...derivedOffline
    ].filter(r => Array.isArray(r) && evMillis(r[0]) >= incoming.startedAt && evMillis(r[1]) > evMillis(r[0]) && evMillis(r[1]) <= futureLimit));

    const oldCov = Array.isArray(old?.coverage) ? old.coverage : [];
    const maxOldCovEnd = maxCoverageEnd(oldCov) || oldRefEnd;
    const rawIncomingCov = Array.isArray(incoming.coverage) ? incoming.coverage : [];
    const filteredCov = rawIncomingCov.filter(range => {
        if (!Array.isArray(range)) return false;
        const a = evMillis(range[0]), b = evMillis(range[1]);
        if (!a || !b || b < a) return false;
        if (b > futureLimit || a > futureLimit) return false;
        if (revivalBlocked && !isV2 && old && maxOldCovEnd && a > maxOldCovEnd + SCENE_GAP_LIMIT) return false;
        if (revivalBlocked && oldClosed.at > 0 && a > oldClosed.at) return false;
        if (nextSceneStartedAt > 0 && a > nextSceneStartedAt) return false;
        return true;
    });
    const mergedCoverage = evRangesUnion([...oldCov, ...filteredCov]);

    const mergedTitleHistory = mergeTitleHistories([
        old,
        (!revivalBlocked && !skewBlocked) ? incoming : (
            // Still accept valid historical explicit titleHistory entries within bounds,
            // without synthesizing a fallback entry that mutates an existing title's timestamp.
            {
                titleHistory: (Array.isArray(incoming.titleHistory) ? incoming.titleHistory : [])
                    .filter(e => {
                        const at = evMillis(e?.at);
                        if (!at || at > futureLimit) return false;
                        if (revivalBlocked && oldClosed.at > 0 && at > oldClosed.at) return false;
                        if (nextSceneStartedAt > 0 && at > nextSceneStartedAt) return false;
                        return true;
                    })
            }
        )
    ]);

    // 4. Merge evidence timestamps monotonically (commutative/associative/idempotent on validated evidence).
    const mergedLive = Math.max(oldLive, incomingLive);

    let mergedEnd = oldEnd;
    let mergedEndSource = old?.endEvidenceSource || '';
    let mergedEndId = old?.endEvidenceId || '';
    let mergedEndOccurredAt = old?.endOccurredAt || null;
    if (incomingEnd > mergedEnd) {
        mergedEnd = incomingEnd;
        mergedEndSource = incoming.endEvidenceSource || src;
        mergedEndId = incoming.endEvidenceId || ('end:' + incoming.id + ':' + incomingEnd);
        mergedEndOccurredAt = incoming.endOccurredAt || null;
    } else if (incomingEnd > 0 && incomingEnd === mergedEnd && !mergedEndId && incoming.endEvidenceId) {
        mergedEndId = incoming.endEvidenceId;
        mergedEndSource = mergedEndSource || incoming.endEvidenceSource || src;
    }

    let mergedInferred = oldInferred;
    let mergedInferredSource = old?.inferredSource || '';
    let mergedInferredId = old?.inferredId || '';
    if (incomingInferred > mergedInferred || (
        incomingInferred > 0 && incomingInferred === mergedInferred &&
        mergedInferredSource === 'desktop-shutdown' && incoming.inferredSource && incoming.inferredSource !== 'desktop-shutdown'
    )) {
        mergedInferred = incomingInferred;
        mergedInferredSource = incoming.inferredSource || src;
        mergedInferredId = incoming.inferredId || ('inf:' + incoming.id + ':' + incomingInferred);
    }

    let mergedEstEnd = Math.max(oldEstEnd, incomingEstEnd);

    // If a newer scene already exists and this scene is neither ENDED nor INFERRED_ENDED,
    // infer it ended at observation time so it cannot stay LIVE.
    if (nextSceneStartedAt > 0 && !(mergedEnd > 0 && mergedEnd >= mergedLive) && !(mergedInferred > 0 && mergedInferred >= mergedLive)) {
        const inferAt = Math.max(now, mergedLive, nextSceneStartedAt);
        mergedInferred = Math.max(mergedInferred, inferAt);
        mergedInferredSource = mergedInferredSource || 'next-scene-constraint';
        mergedInferredId = mergedInferredId || ('inf-next:' + incoming.id + ':' + nextSceneStartedAt);
    }

    let needsReview = Boolean(old?.needsReview || skewBlocked);
    let reviewReason = evStr(old?.reviewReason || (skewBlocked ? 'future_clock_skew' : ''), 100);

    // Bound estimatedEndedAt when inferred.
    if (mergedInferred > 0) {
        const upperBound = nextSceneStartedAt > 0 ? Math.min(mergedInferred, nextSceneStartedAt) : mergedInferred;
        const lowerEvidence = Math.max(mergedEstEnd, mergedLive, maxCoverageEnd(mergedCoverage));
        if (lowerEvidence > upperBound && nextSceneStartedAt > 0) {
            needsReview = true;
            reviewReason = reviewReason || 'overlaps_next_scene';
            // Keep raw coverage untouched; estimatedEndedAt stays within upperBound if not previously conflicting.
            if (!mergedEstEnd) mergedEstEnd = upperBound;
        } else if (lowerEvidence > 0) {
            mergedEstEnd = Math.min(upperBound, Math.max(mergedEstEnd, lowerEvidence));
        }
    }

    // 5. Derive final scene state & backward-compatible endedAt.
    const candidate = {
        lastLiveAt: mergedLive,
        endEvidenceAt: mergedEnd,
        inferredAt: mergedInferred
    };
    const nextState = deriveSceneState(candidate);
    // Compatibility rule: endedAt is non-zero ONLY when state === 'ENDED'; cleared to 0 on reopen or INFERRED_ENDED!
    const compatEndedAt = nextState === 'ENDED' ? Math.max(incoming.startedAt, mergedEnd) : 0;

    // Emit audit events for meaningful state transitions.
    if (!old) {
        events.push({
            eventId: 'start:' + incoming.id,
            sceneId: incoming.id, room: incoming.room, type: 'SCENE_CREATED',
            reason: nextState, source: src, observedAt: mergedLive || mergedEnd || mergedInferred || now,
            occurredAt: incoming.startedAt, details: { state: nextState }
        });
    }
    if (mergedEnd > oldEnd) {
        events.push({
            eventId: 'end:' + incoming.id + ':' + mergedEnd,
            sceneId: incoming.id, room: incoming.room, type: 'END_OBSERVED',
            reason: mergedEndSource || 'observed', source: mergedEndSource || src,
            observedAt: mergedEnd, occurredAt: mergedEndOccurredAt,
            details: { endEvidenceId: mergedEndId, prevState: oldState }
        });
    }
    if (mergedInferred > oldInferred || (
        mergedInferred > 0 && mergedInferred === oldInferred &&
        old?.inferredSource === 'desktop-shutdown' && mergedInferredSource && mergedInferredSource !== 'desktop-shutdown'
    )) {
        events.push({
            eventId: 'inferred:' + incoming.id + ':' + mergedInferred + (mergedInferredSource !== 'desktop-shutdown' && old?.inferredSource === 'desktop-shutdown' && mergedInferred === oldInferred ? ':reconciled' : ''),
            sceneId: incoming.id, room: incoming.room, type: 'INFERRED_END',
            reason: mergedInferredSource || 'inferred', source: mergedInferredSource || src,
            observedAt: mergedInferred, occurredAt: null,
            details: { estimatedEndedAt: mergedEstEnd, inferredId: mergedInferredId, prevState: oldState }
        });
    }

    const base = { ...(old || {}) };
    delete base.recovery;
    delete base.recoveryHistory;
    delete base.lastRecovery;
    delete base.titleAt;
    delete base.evidenceSource;
    delete base.endOccurredAt;
    if (mergedEndSource !== 'manual') {
        delete base.manualEndAt;
        delete base.manualEndUpdatedAt;
    }

    const merged = {
        ...base,
        id: incoming.id,
        room: incoming.room,
        startedAt: incoming.startedAt,
        anchorName: incoming.anchorName || old?.anchorName || '',
        titleHistory: mergedTitleHistory,
        title: mergedTitleHistory.at(-1)?.title || incoming.title || old?.title || '',
        lastLiveAt: mergedLive,
        endedAt: compatEndedAt,
        endEvidenceAt: mergedEnd,
        endEvidenceSource: mergedEndSource,
        endEvidenceId: mergedEndId,
        ...(mergedEndOccurredAt ? { endOccurredAt: mergedEndOccurredAt } : {}),
        inferredAt: mergedInferred,
        inferredSource: mergedInferredSource,
        inferredId: mergedInferredId,
        estimatedEndedAt: mergedEstEnd,
        sceneState: nextState,
        coverage: mergedCoverage,
        ...(mergedOfflineIntervals.length ? { offlineIntervals: mergedOfflineIntervals } : {}),
        protocolVersion: Math.max(old?.protocolVersion || 1, incoming.protocolVersion || 1),
        ...(history.length ? { recoveryHistory: history, lastRecovery: history.at(-1) } : {}),
        ...(needsReview ? { needsReview: true, reviewReason } : {})
    };

    const oldTitles = mergeTitleHistories([old]);
    const unchanged = Boolean(rawOld && JSON.stringify(rawOld) === JSON.stringify(merged));
    const rejected = Boolean((revivalBlocked || skewBlocked) && old && (unchanged || (
        evMillis(merged.lastLiveAt) === oldLive &&
        evMillis(merged.endEvidenceAt) === oldEnd &&
        evMillis(merged.inferredAt) === oldInferred &&
        JSON.stringify(merged.coverage) === JSON.stringify(oldCov) &&
        JSON.stringify(merged.titleHistory) === JSON.stringify(oldTitles)
    )));
    return {
        scene: merged,
        events,
        rejected,
        reason: rejected ? (blockReason || 'future_clock_skew') : '',
        diagnostics,
        revivalBlocked
    };
}

return  {
    PROTOCOL_VERSION,
    SCENE_GAP_LIMIT,
    ENDED_REOPEN_GRACE,
    FUTURE_SKEW_LIMIT,
    RECOVERY_MIN_SPAN_MS,
    RECEIVED_SOURCE_ORDER,
    evMillis,
    evRangesUnion,
    mergeReceivedPair,
    deriveSceneState,
    sceneClosedEvidence,
    normalizeLegacyScene,
    validateRecoveryProof,
    validateAndMergeScene,
    isInOfflineInterval,
    isShutdownInferredId
};

    })();

    const LiveArchive = (() => {
        const POLL_MS = 20000;
        const reconnectWindow = POLL_MS * 2;
        const maxClockSkew = 60000;
        let database;
        let roomState;
        let presence;
        let chatQueue = [];
        let chatFlush = null;
        let chatError = '';
        const untimed = 'unassigned';

        function prefixRange(prefix) {
            return IDBKeyRange.bound(prefix, [...prefix, []]);
        }

        function open() {
            if (database) return database;
            database = new Promise((resolve, reject) => {
                let openSettled = false;
                const doneOpen = (fn, arg) => { if (openSettled) return; openSettled = true; clearTimeout(openGuard); fn(arg); };
                const openGuard = setTimeout(() => doneOpen(reject, Error('浏览器本地归档打开超时，请关闭或刷新其他 B 站直播标签页')), 5000);
                const request = indexedDB.open('bili-toolbox-live-records', 5);
                request.onupgradeneeded = () => {
                    const db = request.result;
                    const records = db.objectStoreNames.contains('records')
                        ? request.transaction.objectStore('records') : db.createObjectStore('records', { keyPath: 'key' });
                    if (!records.indexNames.contains('roomTime')) {
                        records.createIndex('roomTime', ['room', 'time', 'key']);
                        records.createIndex('roomKindTime', ['room', 'kind', 'time', 'key']);
                    }
                    if (!records.indexNames.contains('sceneTime')) records.createIndex('sceneTime', ['room', 'sceneId', 'time', 'key']);
                    if (!records.indexNames.contains('sceneKindTime')) records.createIndex('sceneKindTime', ['room', 'sceneId', 'kind', 'time', 'key']);
                    if (!db.objectStoreNames.contains('chats')) db.createObjectStore('chats', { keyPath: 'key' }).createIndex('sceneTime', ['room', 'sceneId', 'time', 'key']);
                    if (!db.objectStoreNames.contains('scenes')) db.createObjectStore('scenes', { keyPath: 'id' }).createIndex('roomStart', ['room', 'startedAt']);
                    if(!db.objectStoreNames.contains(LocalSyncModule.outbox))db.createObjectStore(LocalSyncModule.outbox, { keyPath: ['table', 'key'] }).createIndex('stamp', 'stamp');
                    if(!db.objectStoreNames.contains(LocalSyncModule.tombstones))db.createObjectStore(LocalSyncModule.tombstones,{keyPath:'id'});
                    if(!db.objectStoreNames.contains('desktopSyncMeta'))db.createObjectStore('desktopSyncMeta',{keyPath:'key'});
                    const chats=request.transaction.objectStore('chats');
                    if(!chats.indexNames.contains('roomTime'))chats.createIndex('roomTime',['room','time','key']);
                };
                request.onsuccess = () => {
                    const db = request.result;
                    db.onversionchange = () => { db.close(); database = null; };
                    const tombReq=db.transaction(LocalSyncModule.tombstones).objectStore(LocalSyncModule.tombstones).getAll();
                    tombReq.onsuccess=()=>{LocalSyncModule.rememberTombstones(tombReq.result);doneOpen(resolve,db);};
                    tombReq.onerror=()=>{db.close();doneOpen(reject,tombReq.error);};
                };
                request.onerror = () => doneOpen(reject, request.error);
                request.onblocked = () => {
                    chatError = '归档升级受阻，请关闭正在运行旧版脚本的直播标签页';
                    notifyUI('archive');
                    setTimeout(() => doneOpen(reject, Error('浏览器本地归档升级受阻，请关闭或刷新其他 B 站直播标签页')), 1200);
                };
            }).catch(error => { database = null; throw error; });
            return database;
        }

        async function read(storeName, indexName, range, limit = null) {
            const db = await open();
            return new Promise((resolve, reject) => {
                const tx = db.transaction(storeName, 'readonly');
                const store = tx.objectStore(storeName);
                const index = indexName ? store.index(indexName) : store;
                tx.onabort = () => reject(tx.error);
                if (limit === null) {
                    const request = index.getAll(range);
                    request.onsuccess = () => resolve(request.result);
                } else {
                    const rows = [];
                    const request = index.openCursor(range, 'prev');
                    request.onsuccess = () => {
                        const cursor = request.result;
                        if (!cursor || rows.length >= limit) { resolve(rows.reverse()); return; }
                        rows.push(cursor.value);
                        cursor.continue();
                    };
                }
            });
        }

        function listScenes(room) {
            return read('scenes', 'roomStart', prefixRange([room]));
        }

        function mergeCoverage(ranges, extra) {
            const ordered = (extra ? [...ranges, extra] : [...ranges]).sort((a, b) => a[0] - b[0]);
            const merged = [];
            for (const [from, to] of ordered) {
                const last = merged[merged.length - 1];
                if (last && from <= last[1]) last[1] = Math.max(last[1], to);
                else merged.push([from, to]);
            }
            return merged;
        }

        function mergeTitleHistory(prevHistory, nextTitle, at) {
            const list = Array.isArray(prevHistory)
                ? prevHistory
                    .filter(x => x && typeof x.title === 'string' && x.title.trim())
                    .map(x => ({ title: x.title.trim(), at: Number(x.at) || 0 }))
                : [];
            const clean = String(nextTitle || '').trim();
            if (!clean) return list;
            const last = list[list.length - 1];
            if (!last || last.title !== clean) {
                list.push({ title: clean, at: Number(at) || Date.now() });
            }
            return list;
        }

        function readDomRoomMeta() {
            let title = '';
            let anchorName = '';
            try {
                const initData = (typeof unsafeWindow !== 'undefined' ? unsafeWindow : window)?.__NEPTUNE_IS_MY_WAIFU__?.roomInfoRes?.data;
                if (initData) {
                    title = String(initData.room_info?.title || '').trim();
                    anchorName = String(initData.anchor_info?.base_info?.uname || '').trim();
                }
            } catch { /* ignore */ }
            if (!title) {
                const titleEl = document.querySelector('.live-title .text, .room-title, [class*="live-title"] .text, h1.title');
                title = String(titleEl?.textContent || '').trim();
            }
            if (!anchorName) {
                const ownerEl = document.querySelector('.room-owner-username, .anchor-name, .header-info-ctnr .room-owner-username');
                anchorName = String(ownerEl?.textContent || '').trim();
            }
            return { title, anchorName };
        }

        async function fetchRoomMeta(room, signal) {
            const fallback = readDomRoomMeta();
            try {
                const url = 'https://api.live.bilibili.com/xlive/web-room/v1/index/getInfoByRoom?room_id=' + encodeURIComponent(room);
                const resp = await fetch(url, { credentials: 'include', cache: 'no-store', signal });
                const json = await resp.json();
                if (json?.code === 0 && json.data) {
                    const apiTitle = String(json.data.room_info?.title || '').trim();
                    const apiAnchor = String(json.data.anchor_info?.base_info?.uname || '').trim();
                    return {
                        title: apiTitle || fallback.title,
                        anchorName: apiAnchor || fallback.anchorName
                    };
                }
            } catch { /* ignore */ }
            return fallback;
        }

        async function saveScene(scene, range) {
            const db = await open();
            return new Promise((resolve, reject) => {
                const tx = db.transaction(['scenes', LocalSyncModule.outbox, LocalSyncModule.tombstones], 'readwrite');
                const store = tx.objectStore('scenes');
                const request = store.get(scene.id);
                let merged;
                request.onsuccess = () => {
                    const previous = request.result;
                    const anchorName = String(scene.anchorName || previous?.anchorName || '').trim();
                    const prevHistory = Array.isArray(previous?.titleHistory) && previous.titleHistory.length
                        ? previous.titleHistory
                        : (previous?.title ? [{ title: previous.title, at: previous.startedAt || 0 }] : []);
                    const nextTitle = String(scene.title || '').trim();
                    const titleHistory = mergeTitleHistory(prevHistory, nextTitle, scene.titleAt || scene.lastLiveAt || Date.now());
                    const title = titleHistory.length ? titleHistory[titleHistory.length - 1].title : (nextTitle || previous?.title || '');
                    const { titleAt: _ignoreTitleAt, ...cleanScene } = scene;
                    const combinedCov = SceneEvidence.evRangesUnion([
                        ...(previous?.coverage || []),
                        ...(Array.isArray(cleanScene.coverage) ? cleanScene.coverage : []),
                        ...(range ? [range] : [])
                    ]);
                    const candidate = {
                        ...cleanScene,
                        anchorName,
                        title,
                        titleHistory,
                        protocolVersion: SceneEvidence.PROTOCOL_VERSION,
                        coverage: combinedCov
                    };
                    const res = SceneEvidence.validateAndMergeScene(previous, candidate, {
                        now: Date.now(),
                        nextSceneStartedAt: Number(scene.nextSceneStartedAt) || 0,
                        source: 'userscript'
                    });
                    merged = res.scene || { ...previous, ...candidate };
                    delete merged.nextSceneStartedAt;
                    LocalSyncModule.guard(tx,'scenes',merged,()=>{
                        store.put(merged);LocalSyncModule.enqueue(tx,'scenes',merged);
                    },()=>{merged=null;});
                };
                tx.onabort = () => reject(tx.error);
                tx.oncomplete = () => { LocalSyncModule.success(); resolve(merged); };
            });
        }

        function capture(scene, now, first = now) {
            if (!presence || presence.id !== scene.id || now - presence.end > reconnectWindow) {
                presence = { id: scene.id, start: presence?.id === scene.id ? now : first, end: now };
            }
            presence.end = Math.max(presence.end, now);
            return [Math.max(scene.startedAt, presence.start), Math.max(scene.startedAt, presence.end)];
        }

        function state(room) {
            return roomState?.room === room ? roomState : null;
        }

        function activate(room) {
            if (roomState?.room === room) return;
            if (roomState) finishCoverage();
            roomState = { room, scene: null, live: null, promise: null, lastCheck: 0, epoch: 0,
                dom: false, ws: null, listeningSince: 0, wsConns: new Map(), wsAuthenticated: false, wsAuthAt: 0, wsBusinessAt: 0,
                verifying: null, verifyingCoverage: [], verifyingCoveredFrom: 0, liveConfirmedSceneId: '' };
            presence = null;
            if (room) void check(room);
        }

        function finishCoverage() {
            const entry = roomState;
            if (!entry?.live || !entry.scene || !presence || presence.id !== entry.scene.id) return;
            const now = Date.now();
            if (now - presence.end > reconnectWindow) return;
            void saveScene(entry.scene, capture(entry.scene, now)).catch(reportError);
        }

        function reportError(error) {
            chatError = error?.name === 'QuotaExceededError' ? '浏览器存储空间不足，归档未完成' : '本地归档写入失败';
            console.warn(LOG_PREFIX, chatError, error);
            notifyUI('archive');
        }

        function listening(entry) {
            return entry.ws ?? entry.dom;
        }

        const WS_WAKE_GAP = 45000;
        const WS_BUSINESS_FRESHNESS = 38000;
        const DEFAULT_WS_CONN = '__default_ws__';

        function syncWsSummary(entry) {
            if (!entry) return;
            let best = null;
            for (const c of entry.wsConns.values()) {
                if (c.authenticated && (!best || (c.businessAt || c.authAt) > (best.businessAt || best.authAt))) best = c;
            }
            entry.wsAuthenticated = Boolean(best);
            entry.wsAuthAt = best ? best.authAt : 0;
            entry.wsBusinessAt = best ? best.businessAt : 0;
        }

        function activeVerifiedConn(entry, verifying, now) {
            if (!entry || !verifying) return null;
            let chosen = null;
            for (const c of entry.wsConns.values()) {
                if (!c.authenticated || !c.authAt) continue;
                if (c.businessAt < c.authAt || c.businessAt < verifying.firstAt) continue;
                if (now - c.businessAt > WS_BUSINESS_FRESHNESS) continue;
                if (!chosen || c.businessAt > chosen.businessAt) chosen = c;
            }
            return chosen;
        }

        function markWsAuth(room, ok = false, at = Date.now(), conn = DEFAULT_WS_CONN) {
            const entry = state(room);
            if (!entry) return;
            const key = conn || DEFAULT_WS_CONN;
            if (ok === true) {
                const existing = entry.wsConns.get(key) || { authenticated: false, authAt: 0, businessAt: 0, coveredFrom: 0 };
                existing.authenticated = true;
                existing.authAt = at;
                if (entry.verifying && !existing.coveredFrom) existing.coveredFrom = at;
                entry.wsConns.set(key, existing);
                entry.ws = true;
            } else {
                const existing = entry.wsConns.get(key);
                if (existing) {
                    if (entry.verifying && existing.authenticated && existing.coveredFrom > 0 && existing.businessAt >= existing.coveredFrom) {
                        entry.verifyingCoverage.push([Math.max(entry.verifying.startedAt, existing.coveredFrom), existing.businessAt]);
                    }
                    existing.authenticated = false;
                    existing.authAt = 0;
                    existing.businessAt = 0;
                    existing.coveredFrom = 0;
                }
            }
            syncWsSummary(entry);
        }

        function markWsFrame(room, at = Date.now(), conn = DEFAULT_WS_CONN) {
            const entry = state(room);
            if (!entry) return;
            const key = conn || DEFAULT_WS_CONN;
            const existing = entry.wsConns.get(key);
            if (!existing) return;
            existing.businessAt = Math.max(existing.businessAt || 0, at);
            if (entry.verifying && existing.authenticated && !existing.coveredFrom) {
                existing.coveredFrom = Math.max(entry.verifying.firstAt, existing.authAt || at);
            }
            syncWsSummary(entry);
        }

        function markListening(room, source, ready, conn = DEFAULT_WS_CONN) {
            const entry = state(room);
            if (!entry) return;
            if (source === 'ws') {
                const key = conn || DEFAULT_WS_CONN;
                if (ready) {
                    if (!entry.wsConns.has(key)) entry.wsConns.set(key, { authenticated: false, authAt: 0, businessAt: 0, coveredFrom: 0 });
                } else {
                    const existing = entry.wsConns.get(key);
                    if (existing) {
                        if (entry.verifying && existing.authenticated && existing.coveredFrom > 0 && existing.businessAt >= existing.coveredFrom) {
                            entry.verifyingCoverage.push([Math.max(entry.verifying.startedAt, existing.coveredFrom), existing.businessAt]);
                        }
                        entry.wsConns.delete(key);
                    } else if (conn === DEFAULT_WS_CONN) {
                        entry.wsConns.clear();
                    }
                }
                syncWsSummary(entry);
                const nextWs = entry.wsConns.size > 0;
                if (entry.ws === nextWs) return;
                const wasListening = listening(entry);
                entry.ws = nextWs;
                if (wasListening === listening(entry)) return;
                entry.listeningSince = listening(entry) ? Date.now() : 0;
                if (!entry.live || !entry.scene) return;
                if (!listening(entry)) {
                    finishCoverage();
                    presence = null;
                } else {
                    const range = capture(entry.scene, Date.now());
                    void saveScene(entry.scene, range).catch(reportError);
                }
                return;
            }
            if (entry[source] === ready) return;
            const wasListening = listening(entry);
            entry[source] = ready;
            if (wasListening === listening(entry)) return;
            entry.listeningSince = listening(entry) ? Date.now() : 0;
            if (!entry.live || !entry.scene) return;
            if (!listening(entry)) {
                finishCoverage();
                presence = null;
            } else {
                const range = capture(entry.scene, Date.now());
                void saveScene(entry.scene, range).catch(reportError);
            }
        }

        async function adoptPending(scene, from, to) {
            const db = await open();
            const range = IDBKeyRange.bound([scene.room, untimed, from], [scene.room, untimed, to, []]);
            return new Promise((resolve, reject) => {
                const tx = db.transaction(['chats', 'records', LocalSyncModule.outbox, LocalSyncModule.tombstones], 'readwrite');
                let adopted = 0;
                for (const name of ['chats', 'records']) {
                    const request = tx.objectStore(name).index('sceneTime').openCursor(range);
                    request.onsuccess = () => {
                        const cursor = request.result;
                        if (!cursor) return;
                        const row = { ...cursor.value, sceneId: scene.id };
                        if (SceneEvidence.isInOfflineInterval(scene, cursor.value.time)) { cursor.continue(); return; }
                        LocalSyncModule.guard(tx,name,row,()=>{
                            cursor.update(row);LocalSyncModule.enqueue(tx,name,row);adopted++;cursor.continue();
                        },()=>{cursor.delete();tx.objectStore(LocalSyncModule.outbox).delete([name,row.key]);cursor.continue();});
                    };
                }
                tx.oncomplete = () => { if (adopted) LocalSyncModule.success(); resolve(adopted); };
                tx.onabort = () => reject(tx.error);
            });
        }

        function check(room, force = false) {
            const entry = state(room);
            if (!entry) return Promise.resolve(null);
            if (entry.promise && !force) return entry.promise;
            if (!force && Date.now() - entry.lastCheck < POLL_MS) return Promise.resolve(entry);
            const epoch = ++entry.epoch;
            const checkedAt = entry.lastCheck = Date.now();
            let timedOut;
            const controller = new AbortController();
            timedOut = setTimeout(() => controller.abort(), 6000);
            const task = (async () => {
                try {
                    const url = 'https://api.live.bilibili.com/room/v1/Room/room_init?id=' + encodeURIComponent(room);
                    const response = await fetch(url, { credentials: 'include', cache: 'no-store', signal: controller.signal });
                    const result = await response.json();
                    if (entry !== roomState || epoch !== entry.epoch) return entry;
                    const status = Number(result.data?.live_status);
                    const startedAt = Number(result.data?.live_time) * 1000;
                    if (result.code !== 0 || ![0, 1, 2].includes(status) || (status === 1 && !(startedAt > 0))) {
                        throw new Error('Unknown Bilibili live status');
                    }
                    const now = Date.now();
                    const prior = entry.scene || (await listScenes(room)).at(-1);
                    if (entry !== roomState || epoch !== entry.epoch) return entry;
                    if (status === 1) {
                        const id = room + ':' + startedAt;
                        const allScenes = await listScenes(room);
                        if (entry !== roomState || epoch !== entry.epoch) return entry;
                        const matchedPrior = allScenes.find(s => s.id === id) || (prior?.id === id ? prior : null);
                        const newerScene = allScenes.some(s => s.startedAt > startedAt);
                        const matchedState = matchedPrior ? SceneEvidence.deriveSceneState(matchedPrior) : 'NONE';
                        const matchedClosed = Boolean(matchedPrior && (matchedState === 'ENDED' || matchedState === 'INFERRED_ENDED'));
                        const matchedStaleGap = Boolean(matchedPrior && matchedPrior.lastLiveAt > 0 && now - matchedPrior.lastLiveAt > SceneEvidence.SCENE_GAP_LIMIT && entry.liveConfirmedSceneId !== id);
                        const staleRevival = Boolean(newerScene);
                        if (staleRevival) {
                            entry.verifying = null;
                            entry.verifyingCoverage = [];
                            for (const c of entry.wsConns.values()) c.coveredFrom = 0;
                            entry.liveConfirmedSceneId = '';
                            entry.live = true;
                            entry.scene = null;
                            presence = null;
                            return entry;
                        }
                        let recoveryProof = null;
                        let verifiedWindowFrom = 0;
                        let verifiedCoverage = null;
                        if (matchedClosed || matchedStaleGap) {
                            const closed = SceneEvidence.sceneClosedEvidence(matchedPrior);
                            const targetEndAt = closed.at;
                            const targetEndId = closed.id;
                            const resetVerify = () => {
                                entry.verifying = { sceneId: id, startedAt, targetEndAt, targetEndId, firstAt: now, lastAt: now, samples: 1 };
                                entry.verifyingCoverage = [];
                                for (const c of entry.wsConns.values()) c.coveredFrom = c.authenticated ? now : 0;
                            };
                            if (!entry.verifying || entry.verifying.sceneId !== id || entry.verifying.targetEndAt !== targetEndAt || entry.verifying.targetEndId !== targetEndId) {
                                resetVerify();
                            } else if (now < entry.verifying.lastAt || now - entry.verifying.lastAt > WS_WAKE_GAP) {
                                // Sleep / clock jump resets verification window completely.
                                resetVerify();
                            } else {
                                if (now > entry.verifying.lastAt) entry.verifying.samples++;
                                entry.verifying.lastAt = now;
                            }
                            const span = now - entry.verifying.firstAt;
                            const verifiedConn = activeVerifiedConn(entry, entry.verifying, now);
                            const ready = Boolean(
                                verifiedConn &&
                                span >= SceneEvidence.RECOVERY_MIN_SPAN_MS &&
                                entry.verifying.samples >= 2 &&
                                (!targetEndAt || entry.verifying.firstAt > targetEndAt)
                            );
                            if (!ready) {
                                entry.live = true;
                                entry.scene = null;
                                presence = null;
                                return entry;
                            }
                            const v = entry.verifying;
                            const covRanges = [...(entry.verifyingCoverage || [])];
                            const curCovFrom = Math.max(startedAt, v.firstAt, verifiedConn.coveredFrom || verifiedConn.authAt || v.firstAt);
                            const curCovTo = Math.min(now, verifiedConn.businessAt || now);
                            if (curCovTo >= curCovFrom) covRanges.push([curCovFrom, curCovTo]);
                            verifiedCoverage = covRanges;
                            verifiedWindowFrom = v.firstAt;
                            entry.verifying = null;
                            entry.verifyingCoverage = [];
                            for (const c of entry.wsConns.values()) c.coveredFrom = 0;
                            if (v.targetEndAt > 0) {
                                recoveryProof = {
                                    sceneId: id,
                                    targetEndAt: v.targetEndAt,
                                    targetEndId: v.targetEndId,
                                    from: v.firstAt,
                                    to: now,
                                    source: 'userscript-ws',
                                    wsAuthenticated: true,
                                    samples: v.samples
                                };
                            }
                        } else {
                            entry.verifying = null;
                            entry.verifyingCoverage = [];
                        }
                        const previousScene = prior?.id === id ? null : prior;
                        if (previousScene && SceneEvidence.deriveSceneState(previousScene) === 'LIVE') {
                            const prevCovEnd = (previousScene.coverage || []).reduce((m, r) => Math.max(m, Number(r?.[1]) || 0), 0);
                            const estEnd = Math.min(now, startedAt, Math.max(previousScene.lastLiveAt || previousScene.startedAt, prevCovEnd));
                            await saveScene({
                                ...previousScene,
                                endedAt: 0,
                                inferredAt: now,
                                inferredSource: 'userscript-next-scene',
                                inferredId: 'us-next:' + previousScene.id + ':' + startedAt,
                                estimatedEndedAt: estEnd,
                                nextSceneStartedAt: startedAt,
                                protocolVersion: SceneEvidence.PROTOCOL_VERSION
                            });
                            if (entry !== roomState || epoch !== entry.epoch) return entry;
                        }
                        // 仅在本机早于服务器开播时间时放宽起点，且不越过上一场。
                        const previousEnd = previousScene?.endedAt || previousScene?.lastLiveAt || 0;
                        const firstLocalTime = Math.min(checkedAt, entry.listeningSince || checkedAt);
                        const localStart = now < startedAt
                            ? Math.min(startedAt, Math.max(startedAt - maxClockSkew, firstLocalTime, previousEnd + 1))
                            : startedAt;
                        const from = entry.scene?.id === id && entry.sceneFrom > 0 ? entry.sceneFrom : localStart;
                        const meta = await fetchRoomMeta(room, controller.signal);
                        if (entry !== roomState || epoch !== entry.epoch) return entry;
                        const scene = {
                            id, room, startedAt, lastLiveAt: now, endedAt: 0,
                            anchorName: meta.anchorName || '',
                            title: meta.title || '',
                            titleAt: now,
                            protocolVersion: SceneEvidence.PROTOCOL_VERSION,
                            ...(recoveryProof ? { recovery: recoveryProof } : {}),
                            ...(verifiedCoverage ? { coverage: verifiedCoverage } : {})
                        };
                        let range = null;
                        if (verifiedWindowFrom > 0) {
                            const lastRecRange = verifiedCoverage?.at(-1) || null;
                            presence = lastRecRange ? { id: scene.id, start: lastRecRange[0], end: lastRecRange[1] } : null;
                        } else if (listening(entry)) {
                            const covFirst = Math.max(startedAt, entry.listeningSince || now);
                            range = capture(scene, now, covFirst);
                        }
                        const saved = await saveScene(scene, range);
                        if (entry !== roomState || epoch !== entry.epoch) return entry;
                        if(!saved){entry.scene=null;entry.live=false;entry.liveConfirmedSceneId='';presence=null;return entry;}
                        const savedState = SceneEvidence.deriveSceneState(saved);
                        if (savedState !== 'LIVE') {
                            entry.scene = null;
                            entry.live = true;
                            entry.liveConfirmedSceneId = '';
                            presence = null;
                            return entry;
                        }
                        const adoptFrom = verifiedWindowFrom > 0 ? verifiedWindowFrom : from;
                        entry.scene = saved;
                        entry.sceneFrom = adoptFrom;
                        entry.live = true;
                        entry.liveConfirmedSceneId = id;
                        // 新到消息直接进入本场，归并前先等此前排队的弹幕写入。
                        await flushChats();
                        if (entry !== roomState || epoch !== entry.epoch) return entry;
                        const adopted = await adoptPending(saved, adoptFrom, Math.max(startedAt, Date.now()));
                        if (adopted && entry === roomState && entry.scene?.id === id) {
                            entry.adoption = (entry.adoption || 0) + 1;
                        }
                    } else {
                        entry.verifying = null;
                        entry.verifyingCoverage = [];
                        for (const c of entry.wsConns.values()) c.coveredFrom = 0;
                        entry.liveConfirmedSceneId = '';
                        let saved = prior;
                        const priorState = prior ? SceneEvidence.deriveSceneState(prior) : 'NONE';
                        if (prior && priorState === 'LIVE') {
                            if (entry.live === true) {
                                saved = await saveScene({
                                    ...prior,
                                    endedAt: Math.max(prior.startedAt, now),
                                    endEvidenceAt: Math.max(prior.startedAt, now),
                                    endEvidenceSource: 'userscript-poll',
                                    endEvidenceId: 'us-end:' + prior.id + ':' + now,
                                    protocolVersion: SceneEvidence.PROTOCOL_VERSION
                                });
                            } else {
                                const prevCovEnd = (prior.coverage || []).reduce((m, r) => Math.max(m, Number(r?.[1]) || 0), 0);
                                const estEnd = Math.min(now, Math.max(prior.lastLiveAt || prior.startedAt, prevCovEnd));
                                saved = await saveScene({
                                    ...prior,
                                    endedAt: 0,
                                    inferredAt: now,
                                    inferredSource: 'userscript-init-poll',
                                    inferredId: 'us-inf:' + prior.id + ':' + now,
                                    estimatedEndedAt: estEnd,
                                    protocolVersion: SceneEvidence.PROTOCOL_VERSION
                                });
                            }
                        }
                        if (entry !== roomState || epoch !== entry.epoch) return entry;
                        entry.scene = saved || null;
                        entry.live = false;
                        presence = null;
                    }
                } catch (error) {
                    if (entry === roomState && epoch === entry.epoch && Date.now() - (entry.scene?.lastLiveAt || 0) > reconnectWindow) {
                        entry.live = null;
                        if (!entry.scene) {
                            const last = await listScenes(room).then(scenes => scenes.at(-1)).catch(() => null);
                            if (entry === roomState && epoch === entry.epoch) entry.scene = last || null;
                        }
                    }
                } finally {
                    clearTimeout(timedOut);
                    if (epoch === entry.epoch) {
                        entry.promise = null;
                        notifyUI('archive');
                    }
                }
                return entry;
            })();
            entry.promise = task;
            return task;
        }

        function updateMeta(room, meta, at = Date.now()) {
            const entry = state(room);
            if (!entry?.live || !entry.scene || !meta) return;
            const title = String(meta.title || '').trim();
            const anchorName = String(meta.anchorName || '').trim();
            if (!title && !anchorName) return;
            const updated = {
                ...entry.scene,
                anchorName: anchorName || entry.scene.anchorName || '',
                title: title || entry.scene.title || '',
                titleAt: at
            };
            void saveScene(updated, null).then(saved => {
                if (entry === roomState && saved && entry.scene?.id === saved.id) {
                    entry.scene = saved;
                    notifyUI('archive');
                }
            }).catch(reportError);
        }

        function signal(room, command) {
            const entry = state(room);
            if (!entry) return;
            if (command === 'PREPARING') {
                const now = Date.now();
                const prior = entry.scene;
                if (entry.live && prior) {
                    const range = presence?.id === prior.id && now - presence.end <= reconnectWindow ? capture(prior, now) : null;
                    entry.scene = {
                        ...prior,
                        endedAt: Math.max(prior.startedAt, now),
                        endEvidenceAt: Math.max(prior.startedAt, now),
                        endEvidenceSource: 'userscript-ws-preparing',
                        endEvidenceId: 'us-prep:' + prior.id + ':' + now,
                        protocolVersion: SceneEvidence.PROTOCOL_VERSION
                    };
                    void saveScene(entry.scene, range).catch(reportError);
                }
                entry.verifying = null;
                entry.verifyingCoverage = [];
                for (const c of entry.wsConns.values()) c.coveredFrom = 0;
                entry.liveConfirmedSceneId = '';
                entry.live = false;
                presence = null;
                entry.epoch++;
                entry.promise = null;
                entry.lastCheck = now;
                notifyUI('archive');
                return;
            }
            entry.live = null;
            void check(room, true);
        }

        function sceneFor(room, time) {
            const entry = state(room);
            if (!entry || !entry.scene) return untimed;
            const sc = entry.scene;
            const scState = SceneEvidence.deriveSceneState(sc);
            if (entry.live && scState === 'LIVE' && time >= (entry.sceneFrom ?? sc.startedAt)) return sc.id;
            if (scState === 'ENDED' && sc.endedAt && time >= sc.startedAt && time <= sc.endedAt) return sc.id;
            return untimed;
        }

        function flushChatBatch() {
            if (chatFlush || !chatQueue.length) return chatFlush;
            const batch = chatQueue;
            chatQueue = [];
            chatFlush = (async () => {
                try {
                    const db = await open();
                    await new Promise((resolve, reject) => {
                        const tx = db.transaction(['chats', LocalSyncModule.outbox, LocalSyncModule.tombstones], 'readwrite');
                        const store = tx.objectStore('chats');
                        for (const item of batch) {
                            const request = store.get(item.key);
                            request.onsuccess = () => {
                                const old = request.result;
                                const tagged = item.sceneId && item.sceneId !== untimed ? item.sceneId : sceneFor(item.room, item.time);
                                const sceneId = old?.sceneId && old.sceneId !== untimed ? old.sceneId : tagged;
                                const recPair = SceneEvidence.mergeReceivedPair(old, item);
                                const row = { ...old, ...item, sceneId, time: old?.time || item.time, ...(recPair || {}) };
                                LocalSyncModule.guard(tx,'chats',row,()=>{store.put(row);LocalSyncModule.enqueue(tx,'chats',row);});
                            };
                        }
                        tx.oncomplete = () => { LocalSyncModule.success(); resolve(); };
                        tx.onabort = () => reject(tx.error);
                    });
                    chatError = '';
                } catch (error) {
                    chatQueue = batch.concat(chatQueue);
                    reportError(error);
                } finally {
                    chatFlush = null;
                    if (!chatError && chatQueue.length) queueMicrotask(flushChatBatch);
                }
            })();
            return chatFlush;
        }

        function archiveChat(room, record, sceneId) {
            const { words, retained, ...values } = record;
            chatQueue.push({ ...values, room, sceneId, key: record.archiveKey });
            queueMicrotask(flushChatBatch);
        }

        async function flushChats() {
            do {
                await flushChatBatch();
            } while ((chatFlush || chatQueue.length) && !chatError);
        }

        async function readChats(room, id, limit) {
            await flushChats();
            return read('chats', 'sceneTime', prefixRange([room, id]), limit);
        }

        async function exportChats(room, sceneId, label) {
            await flushChats();
            const db = await open();
            const header = ['房间', '本机观察时间', '昵称', 'UID', '大航海', '荣耀等级', '粉丝牌', '弹幕', '表情'];
            const chunks = ['\uFEFF', header.map(csvCell).join(','), '\r\n'];
            const lines = [];
            const count = await new Promise((resolve, reject) => {
                let count = 0;
                const tx = db.transaction('chats', 'readonly');
                const request = tx.objectStore('chats').index('sceneTime').openCursor(prefixRange([room, sceneId]));
                tx.onabort = () => reject(tx.error);
                request.onsuccess = () => {
                    const cursor = request.result;
                    if (!cursor) {
                        if (lines.length) chunks.push(lines.join(''));
                        resolve(count);
                        return;
                    }
                    const row = cursor.value;
                    lines.push([
                        room, new Date(row.time).toISOString(), row.user, row.uid || '',
                        ['', '总督', '提督', '舰长'][row.guardLevel] || '普通',
                        row.wealthLevel ? 'Lv' + row.wealthLevel : '',
                        formatMedalCsv(row), row.text, row.emojis.map(emoji => emoji.name).join(' ')
                    ].map(csvCell).join(',') + '\r\n');
                    if (lines.length === 2000) chunks.push(lines.splice(0).join(''));
                    count++;
                    cursor.continue();
                };
            });
            if (count) downloadBlob('B站弹幕-' + room + '-' + label + '.csv', new Blob(chunks, { type: 'text/csv;charset=utf-8' }));
            return count;
        }

        async function getSceneSummary(room, id) {
            await flushChats();
            const db = await open();
            return new Promise((resolve, reject) => {
                const tx = db.transaction(['chats', 'records'], 'readonly');
                const chatReq = tx.objectStore('chats').index('sceneTime').count(prefixRange([room, id]));
                const recReq = tx.objectStore('records').index('sceneTime').openCursor(prefixRange([room, id]));
                const summary = {
                    chatCount: 0,
                    giftCount: 0,
                    guardCount: 0,
                    scCount: 0,
                    giftYuan: 0,
                    scYuan: 0,
                    totalYuan: 0,
                    hasDup: false
                };
                chatReq.onsuccess = () => { summary.chatCount = Number(chatReq.result) || 0; };
                recReq.onsuccess = () => {
                    const cursor = recReq.result;
                    if (!cursor) return;
                    const row = cursor.value;
                    const p = row && row.price != null && Number.isFinite(Number(row.price)) ? Number(row.price) : 0;
                    if (row.possibleDuplicate) summary.hasDup = true;
                    if (row.kind === 'sc') {
                        summary.scCount++;
                        summary.scYuan += p;
                    } else if (row.kind === 'guard') {
                        summary.guardCount++;
                        summary.giftYuan += p;
                    } else if (row.kind === 'gift') {
                        summary.giftCount++;
                        summary.giftYuan += p;
                    }
                    cursor.continue();
                };
                tx.onabort = () => reject(tx.error);
                tx.oncomplete = () => {
                    summary.totalYuan = summary.giftYuan + summary.scYuan;
                    resolve(summary);
                };
            });
        }

        async function hasData(room, id, kind) {
            const db = await open();
            return new Promise((resolve, reject) => {
                const isChat = kind === 'chat';
                const storeName = isChat ? 'chats' : 'records';
                const tx = db.transaction(storeName, 'readonly');
                const index = tx.objectStore(storeName).index(isChat ? 'sceneTime' : 'sceneKindTime');
                const prefixes = isChat ? [[room, id]] : (kind === 'gifts' ? ['gift', 'guard'] : [kind])
                    .map(recordKind => [room, id, recordKind]);
                const requests = prefixes.map(prefix => index.count(prefixRange(prefix)));
                tx.onabort = () => reject(tx.error);
                tx.oncomplete = () => resolve(requests.some(request => request.result > 0));
            });
        }

        function coverageText(entry) {
            if (!entry?.scene) return entry?.live === false ? '当前未开播' : '正在确认直播场次…';
            const scene = entry.scene;
            const ranges = scene.coverage || [];
            const status = entry.live === false ? '·已下播' : entry.live === null ? '·直播状态待确认' : '';
            const label = '开播' + new Date(scene.startedAt).toLocaleString('zh-CN', { hour12: false }) + status;
            if (!ranges.length) return label + '\n尚无已确认的采集时段';
            const gaps = [];
            if (scene.startedAt < ranges[0][0]) gaps.push([scene.startedAt, ranges[0][0]]);
            for (let i = 1; i < ranges.length; i++) gaps.push([ranges[i - 1][1], ranges[i][0]]);
            if (scene.endedAt > ranges.at(-1)[1]) gaps.push([ranges.at(-1)[1], scene.endedAt]);
            const format = ([from, to]) => formatCompactDateTime(from) + '–' + formatCompactDateTime(to);
            return label + '\n采集' + ranges.map(format).join('、')
                + (gaps.length ? '\n未采集' + gaps.map(format).join('、') : '');
        }

        if (IS_LIVE_HOST) {
            window.addEventListener('pagehide', () => { void flushChats(); finishCoverage(); });
            document.addEventListener('visibilitychange', () => {
                if (document.hidden) { void flushChats(); finishCoverage(); }
                else if (roomState?.room) void check(roomState.room);
            });
        }

        function applyDeletions(rows) {
            chatQueue=chatQueue.filter(row=>!rows.some(t=>LocalSyncModule.matchesDeletion('chats',row,t)));
            if(roomState?.scene&&rows.some(t=>LocalSyncModule.matchesDeletion('scenes',roomState.scene,t))){
                roomState.scene=null;roomState.live=false;roomState.epoch++;roomState.promise=null;presence=null;
            }
        }
        return { applyDeletions, open, read, prefixRange, state, activate, check, signal, updateMeta, sceneFor, listScenes, markWsAuth, markWsFrame,
            markListening,
            archiveChat, flushChats, readChats, hasData, getSceneSummary, exportChats, untimed, coverageText, error: () => chatError };
    })();


    const ChatStatsModule = (() => {
        const LIST_SEL = '#chat-items, #chat-history-list, .chat-history-list';
        const ROW_SEL = '.chat-item[data-danmaku], .chat-item.danmaku-item, .chat-item.chat-emoticon, .danmaku-item[data-danmaku]';
        const LIMIT = 300000;
        const CUSTOM_WORDS_KEY = 'toolbox.customWords';
        const IGNORE_WORDS_KEY = 'toolbox.ignoreWords';
        const GUARD_LABELS = { 1: '总督', 2: '提督', 3: '舰长' };

        const normalize = (text) => String(text || '').normalize('NFKC').trim().replace(/\s+/g, ' ');
        const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

        // 拼音首字母与中英统一 A-Z 排序（基于浏览器原生 ICU zh-Hans-CN-u-co-pinyin）
        const pinyinCollator = (() => {
            try { return new Intl.Collator('zh-Hans-CN-u-co-pinyin', { sensitivity: 'base' }); }
            catch { return new Intl.Collator('zh-CN', { sensitivity: 'base' }); }
        })();
        const PINYIN_BOUNDS = [
            ['A', '阿'], ['B', '八'], ['C', '擦'], ['D', '咑'], ['E', '妸'], ['F', '发'],
            ['G', '旮'], ['H', '哈'], ['J', '丌'], ['K', '咔'], ['L', '垃'], ['M', '妈'],
            ['N', '拿'], ['O', '噢'], ['P', '妑'], ['Q', '七'], ['R', '呥'], ['S', '仨'],
            ['T', '他'], ['W', '屲'], ['X', '夕'], ['Y', '丫'], ['Z', '帀']
        ];

        function getWordInitialLetter(word) {
            const ch = String(word || '').trim()[0] || '';
            if (/^[a-zA-Z]$/.test(ch)) return ch.toUpperCase();
            if (/^[\u4e00-\u9fff]$/.test(ch)) {
                for (let i = PINYIN_BOUNDS.length - 1; i >= 0; i--) {
                    if (pinyinCollator.compare(ch, PINYIN_BOUNDS[i][1]) >= 0) return PINYIN_BOUNDS[i][0];
                }
                return 'A';
            }
            return '#';
        }

        function sortWordsAlphaPinyin(list) {
            return [...list].sort((a, b) => {
                const ia = getWordInitialLetter(a);
                const ib = getWordInitialLetter(b);
                const ba = ia === '#' ? '{' : ia;
                const bb = ib === '#' ? '{' : ib;
                if (ba !== bb) return ba.localeCompare(bb);
                return pinyinCollator.compare(a, b);
            });
        }

        const wordSegmenter = typeof Intl?.Segmenter === 'function'
            ? new Intl.Segmenter('zh-CN', { granularity: 'word' })
            : null;
        const SINGLE_CHAR_MEMES = new Set([
            '草', '牛', '绝', '赢', '寄', '典', '孝', '急', '绷', '乐', '冲', '赞',
            '润', '燃', '爽', '香', '菜', '强', '帅', '美', '萌', '稳', '爱', '哭', '笑', '懂',
            '唐', '麻', '串', '鼠', '盒', '批', '爆', '炸', '溜', '危', '惨', '泪', '顶', '滚', '爬', '爹', '假', '真'
        ]);
        // 常见直播网络梗、谐音词与固定短语（按长度降序优先整词匹配，避免被通用分词器拆散或丢弃）
        const LIVE_SLANG_PHRASES = [
            '差不多得了', '太有生活了', '太抽象了', '真绷不住', '你诗人啊', '你是人啊',
            '牛魔酬宾', '蚌埠住了', '汗流浃背', '阿米诺斯', '太幽默了', '有一说一',
            '阴阳怪气', '啊对对对', '真的假的', '难绷死了', '这是否', '活全家',
            '带节奏', '查成分', '乐子人', '小黑子', '纯路人', '典中典', '赢麻了',
            '开香槟', '好家伙', '逆大天', '太草了', '哈基米', '叮咚鸡', '大狗叫',
            '绷不住', '笑死了', '燃尽了', '何意味', '含金量', '孩子们', '想你了',
            '不是人', '诗人啊', '破大防', '真下头', '不好说', '懂完了', '老资历',
            '玉玉症', '串麻了', '唐完了', '爆金币', '打螺丝', '小仙女', '沸羊羊',
            '回旋镖', '太典了', '太乐了', '太急了', '太孝了', '太唐了', '太纯了',
            '丈育', '扎啤', '杜甫', '飞舞', '罕见', '也够', '牛魔',
            '难绷', '好似', '神人', '小丑', '乐子', '串子', '反串', '帆船',
            '结晶', '唐氏', '唐人', '逆天', '哈人', '抽象', '纯良', '铸币',
            '猪鼻', '弱智', '狗叫', '红温', '玉玉', '爆了', '炸了', '燃尽',
            '破防', '急了', '急眼', '黑子', '洗地', '孝子', '开盒', '成分',
            '节奏', '离谱', '幽默', '牢大', '曼巴', '肘击', '笑死', '绝了',
            '牛逼', '牛批', '卧槽', '我超', '草生', '生草', '好活', '整活',
            '烂活', '狠活', '锐评', '狠狠', '寄了', '麻了', '急死', '绷死',
            '纯唐', '纯度', '啥比', '傻逼', '沙壁', '煞笔', '出生', '畜生',
            '初生', '孝死', '乐死', '典死', '龟男', '舔狗', '塔了', '进厂',
            '爆米', '米线', '底线', '滑坡', '虚空', '对线', '冲塔', '起飞',
            '下头', '上头', '难评', '懂王', '资历', '小登', '老登', '中登',
            '大登', '鼠鼠', '发电', '发癫', '确实'
        ].sort((a, b) => b.length - a.length);
        const LIVE_SLANG_RE = new RegExp(
            LIVE_SLANG_PHRASES.map(escapeRegExp).join('|'),
            'g'
        );
        // 常见直播英文/拼音缩写（即使紧贴中文也能完整识别，大小写归一化为小写）
        const ASCII_SLANG_RE = /(?:^|[^a-z0-9_])(iceb|ylg|slg|wdnmd|nmsl|yygq|xswl|awsl|yyds|u1s1|gachi|ciallo|mana|emmm|woc|tql|mmr|mxz|xdz|ljt|cnm|xdm|hxd|afk|mvp|wtf|omg|lol|qaq|qwq|awa|orz|otz|bro|fw|sb|nt|zz|xs|bd|dd|ky|op|sz|lj|rn|nb|ks|gg|ez|sc|pk|v8)(?=$|[^a-z0-9_])/gi;
        const WORD_STOP = new Set([
            '这个', '那个', '什么', '怎么', '为什么', '就是', '不是', '可以', '没有', '一下',
            '一个', '已经', '还是', '或者', '因为', '所以', '但是', '不过', '如果', '这样',
            '那样', '自己', '我们', '你们', '他们', '这里', '那里', '现在', '时候', '感觉',
            '其实', '应该', '可能', '觉得', '真的', '有点', '这么', '那么', '然后', '比较',
            'the', 'and', 'for', 'are', 'you', 'this', 'that', 'with', 'is', 'am', 'it',
            'in', 'on', 'to', 'of', 'at', 'by', 'or', 'an', 'as', 'so', 'do', 'if', 'no', 'be'
        ]);

        // 全局用户自定义专属分词词库 & 忽略词（所有直播间共用，按中英统一 A-Z 拼音排序保存，按长度降序优先匹配）
        let customWordsRaw = '';
        let ignoreWordsRaw = '';
        let customWordsSorted = [];
        let ignoreWordsSorted = [];
        let customWordsList = [];
        let customWordCanonical = new Map();
        let customWordRe = null;
        let customIgnoreSet = new Set();

        function parseCustomList(raw) {
            const seen = new Map();
            for (const part of String(raw || '').split(/[\r\n,，、;；]+/)) {
                const w = normalize(part);
                if (!w || w.length > 24) continue;
                const key = w.toLowerCase();
                if (!seen.has(key)) seen.set(key, w);
            }
            return [...seen.values()];
        }

        function compileCustomDict(wordsRaw, ignoreRaw) {
            customWordsSorted = sortWordsAlphaPinyin(parseCustomList(wordsRaw));
            ignoreWordsSorted = sortWordsAlphaPinyin(parseCustomList(ignoreRaw));
            customWordsRaw = customWordsSorted.join('\n');
            ignoreWordsRaw = ignoreWordsSorted.join('\n');
            customWordsList = [...customWordsSorted].sort((a, b) => b.length - a.length);
            customWordCanonical = new Map(customWordsList.map(w => [w.toLowerCase(), w]));
            customWordRe = customWordsList.length
                ? new RegExp(customWordsList.map(escapeRegExp).join('|'), 'gi')
                : null;
            customIgnoreSet = new Set(ignoreWordsSorted.map(w => w.toLowerCase()));
        }

        compileCustomDict(gmGet(CUSTOM_WORDS_KEY, ''), gmGet(IGNORE_WORDS_KEY, ''));

        function normalizeWordToken(raw) {
            let w = String(raw || '').trim().toLowerCase();
            if (!w) return '';
            if (/^哈{2,}$/.test(w)) return w.length >= 3 ? '哈哈哈' : '哈哈';
            if (/^6{3,}$/.test(w)) return '666';
            if (/^23{2,}$/.test(w)) return '2333';
            if (/^w{3,}$/.test(w)) return 'www';
            if (/^e+m{2,}$/.test(w)) return 'emmm';
            if (/^a{3,}$/.test(w) || /^啊{3,}$/.test(w)) return '啊啊啊';
            if (/^草{2,}$/.test(w)) return '草';
            if (/^\d+$/.test(w) && w.length < 2) return '';
            if (w.length === 1) return SINGLE_CHAR_MEMES.has(w) ? w : '';
            if (w.length > 16 || WORD_STOP.has(w) || customIgnoreSet.has(w)) return '';
            return w;
        }

        function extractWords(text, imageOnly = false) {
            if (imageOnly || !text) return [];
            let cleaned = normalize(text)
                .replace(/\[(?:UPOWER|UP)_\d+_[^\]\n]{1,100}\]/gi, ' ')
                .replace(/\b(?:room|official|emoji)_\d+(?:_\d+)*\b/gi, ' ')
                .replace(/\[[^\]\s]{1,16}\]/g, ' ')
                .trim();
            if (!cleaned) return [];
            const unique = new Set();

            // 0. 最高优先级：用户全局自定义专属分词表（按长度降序整词提取，例如「小松绿」）
            if (customWordRe) {
                cleaned = cleaned.replace(customWordRe, (matched) => {
                    const canon = customWordCanonical.get(matched.toLowerCase()) || matched;
                    if (!customIgnoreSet.has(canon.toLowerCase())) unique.add(canon);
                    return ' ';
                });
            }

            // 1. 单个或多个问号识别（NFKC 已将全角「？」归一化为半角「?」）
            if (/\?{2,}/.test(cleaned)) {
                if (!customIgnoreSet.has('？？？') && !customIgnoreSet.has('???')) unique.add('？？？');
                cleaned = cleaned.replace(/\?{2,}/g, ' ');
            }
            if (/^\s*\?\s*$/.test(cleaned) || /(?:^|\s)\?(?:\s|$)/.test(cleaned)) {
                if (!customIgnoreSet.has('？') && !customIgnoreSet.has('?')) unique.add('？');
                cleaned = cleaned.replace(/(?:^|\s)\?(?=\s|$)/g, ' ');
            }

            // 2. 优先归并 B站高频连打热词，避免分词器把“哈哈哈哈哈”切碎
            const memeRules = [
                [/哈{3,}/g, '哈哈哈'],
                [/6{3,}/g, '666'],
                [/23{2,}/g, '2333'],
                [/\bw{3,}\b/gi, 'www'],
                [/\be+m{2,}\b/gi, 'emmm'],
                [/啊{3,}/g, '啊啊啊'],
                [/草{2,}/g, '草']
            ];
            for (const [re, label] of memeRules) {
                if (re.test(cleaned)) {
                    if (!customIgnoreSet.has(label.toLowerCase())) unique.add(label);
                    cleaned = cleaned.replace(re, ' ');
                }
            }

            // 3. 常见直播英文/拼音缩写优先提取（兼容“纯iceb”“这ylg”等中英混排）
            cleaned = cleaned.replace(ASCII_SLANG_RE, (full, token) => {
                const lower = token.toLowerCase();
                if (!customIgnoreSet.has(lower)) unique.add(lower);
                return full.slice(0, full.length - token.length) + ' ';
            });

            // 4. 常见直播网络梗/谐音词典整词提取（防止“丈育”“也够”“牛魔”“你诗人啊”等被拆散）
            cleaned = cleaned.replace(LIVE_SLANG_RE, (matched) => {
                if (!customIgnoreSet.has(matched.toLowerCase())) unique.add(matched);
                return ' ';
            });

            // 5. 其余文本交由分词器补充常规热词
            if (wordSegmenter) {
                for (const seg of wordSegmenter.segment(cleaned)) {
                    if (!seg.isWordLike) continue;
                    const token = normalizeWordToken(seg.segment);
                    if (token) unique.add(token);
                }
            } else {
                const matches = cleaned.match(/[a-zA-Z0-9_]{2,16}|[\u4e00-\u9fa5]{1,4}/g) || [];
                for (const m of matches) {
                    const token = normalizeWordToken(m);
                    if (token) unique.add(token);
                }
            }
            return [...unique];
        }

        function readMessage(row) {
            const kind = row.getAttribute('data-type');
            if (kind && !/^(0|1|danmaku|danmu|danmu_msg)$/i.test(kind)) return null;
            // 严格只读取弹幕正文节点，绝不回退到含昵称的 .danmaku-item-right，避免用户名串入词频统计
            const content = row.querySelector('.danmaku-item-right .danmaku-content, .danmaku-content, .danmaku-item-right .text');
            const text = (row.getAttribute('data-danmaku') || content?.textContent || '').trim();
            const imageOnly = kind === '1' || row.matches('.chat-emoticon');
            // 优先仅在表情容器/弹幕正文内采集图片，避免误抓取用户永久称号、限时活动头衔、荣耀/榜单图标
            const scopedImgs = content
                ? content.querySelectorAll('img')
                : row.querySelectorAll('.emoticon img, .emote img, img.open-menu, img[data-emoticon-unique]');
            const images = scopedImgs.length ? scopedImgs : row.querySelectorAll('img');
            const rowId = row.getAttribute('data-emoticon-unique') || (liveEmojiType(text) ? text : '');
            const emojis = [...text.matchAll(/\[(?:UPOWER|UP)_\d+_[^\]\n]{1,100}\]/gi)]
                .map(([name]) => ({ id: liveEmojiId(name), name, image: '' }));
            const unmatchedTokens = new Set(emojis);

            const NON_EMOTE_PARENT_SEL = [
                '.danmaku-item-left', '.fans-medal-item', '.fans-medal-item-ctnr',
                '.wealth-medal-ctnr', '.user-name', '.user-info',
                '.title-label', '.live-title', '.user-title', '.title-ctnr',
                '.admin-icon', '.rank-icon', '.guard-icon', '.vip-icon', '.anchor-icon',
                '[class*="title"]', '[class*="medal"]', '[class*="wealth"]',
                '[class*="honor"]', '[class*="guard"]', '[class*="rank"]',
                '[class*="badge"]', '[class*="avatar"]', '[class*="vip"]'
            ].join(',');

            for (const img of images) {
                const wrapper = img.closest('.emoticon,.emote,[data-emoticon-unique]');
                if (!wrapper && (
                    img.closest(NON_EMOTE_PARENT_SEL) ||
                    /medal|avatar|badge|guard|title|wealth|honor|rank|vip|admin|anchor|icon-item/i.test(img.className || '')
                )) continue;
                const name = (img.alt || img.title || '').trim();
                const image = liveEmojiUrl(img.getAttribute('data-src') || img.currentSrc || img.getAttribute('src'));
                // 进一步按图片路径过滤 B站活动称号 / 永久头衔 / 勋章 / 头像图标
                if (!wrapper && image &&
                    /\/(?:live-title|title|medal|wealth|honor|guard|rank|face|avatar)\b|(?:^|[/_-])(?:title|medal|wealth|honor|guard|rank)[/_-]/i.test(image) &&
                    !/\/(?:emote|emoticon|emoticons|live-emote|garb\/emote)\b/i.test(image)) {
                    continue;
                }
                if (!content && !wrapper && !/^\[.+\]$/.test(name) && !imageOnly) continue;
                if (!name && !wrapper && !imageOnly) continue;
                const id = liveEmojiId(img.getAttribute('data-emoticon-unique') ||
                    wrapper?.getAttribute('data-emoticon-unique') || (imageOnly ? rowId : '') ||
                    (liveEmojiType(name) ? name : ''));
                const token = [...unmatchedTokens].find(t => id
                    ? t.id.toLowerCase() === id.toLowerCase()
                    : name && liveEmojiName(t.name) === liveEmojiName(name));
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
            const displayText = text || emojis.map(emoji => emoji.name).join(' ');
            const user = row.getAttribute('data-uname') || '';
            const uid = row.getAttribute('data-uid') || '';
            const badge = UserBadgeCache.resolve(uid, user, extractDomBadges(row), room);
            return {
                text: displayText,
                imageOnly,
                words: extractWords(text, imageOnly),
                emojis,
                user,
                uid,
                wealthLevel: badge.wealthLevel,
                medalName: badge.medalName,
                medalLevel: badge.medalLevel,
                medalGuard: badge.medalGuard,
                guardLevel: badge.guardLevel,
                id: row.getAttribute('data-dmid') || row.getAttribute('data-msg-id') || LocalSyncModule.matchDanmu(room,uid,user,displayText,row) || '',
                stamp: row.getAttribute('data-timestamp') || ''
            };
        }

        let room = '';
        let store = null;
        let listEl = null;
        let observer = null;
        let seenNodes = new WeakMap();
        let idRecords = new Map();
        let active = false;
        let liveNotifyTimer = null;
        let dictionaryRevision = 0;
        let feedEpoch = 0;

        function scheduleLiveNotify() {
            if (liveNotifyTimer) return;
            liveNotifyTimer = setTimeout(() => {
                liveNotifyTimer = null;
                notifyUI('chat');
            }, 220);
        }

        function resetStore(sceneId = '', started = Date.now()) {
            idRecords = new Map();
            store = room ? {
                sceneId, records: [], first: 0, total: 0, started, viewEpoch: ++feedEpoch,
                guardDanmaku: 0, userCounts: new Map(), wordCounts: new Map(),
                unclassifiedGuards: new Map(), resolvedGuards: new Map()
            } : null;
        }

        function switchRoom(id) {
            observer?.disconnect();
            observer = null;
            listEl = null;
            room = id;
            UserBadgeCache.setIdentityRoom(id);
            seenNodes = new WeakMap();
            resetStore();
            LiveArchive.activate(id);
        }

        async function syncArchiveScene() {
            const state = LiveArchive.state(room);
            const scene = state?.scene;
            const adoption = state?.adoption || 0;
            if (!scene || (store?.sceneId === scene.id && store.adoption === adoption
                && (!store.retryAt || Date.now() < store.retryAt))) return;
            const targetRoom = room;
            if (store?.sceneId !== scene.id) resetStore(scene.id, scene.startedAt);
            const target = store;
            target.adoption = adoption;
            target.retryAt = 0;
            try {
                const saved = await LiveArchive.readChats(targetRoom, scene.id, LIMIT);
                if (store !== target || target.adoption !== adoption) return;
                const arrivals = target.records.slice(target.first);
                const merged = new Map();
                for (const row of saved) merged.set(row.key, {
                    ...row, archiveKey: row.key, retained: true,
                    words: extractWords(row.text, row.imageOnly)
                });
                for (const row of arrivals) merged.set(row.archiveKey, row);
                resetStore(scene.id, scene.startedAt);
                store.adoption = adoption;
                const ordered = [...merged.values()].sort((a, b) => a.time - b.time).slice(-LIMIT);
                for (const row of ordered) {
                    appendChat(row);
                    if (row.uid && row.uid !== '0') UserBadgeCache.remember(row.uid, row.user, row, targetRoom, state.live === true);
                }
                notifyUI('chat');
            } catch (error) {
                if (store === target && target.adoption === adoption) {
                    target.retryAt = Date.now() + 20000;
                    showToast('本场弹幕历史读取失败，稍后重试', 'warn');
                }
            }
        }

        function userKeyOf(r) {
            const uid = String(r.uid || '').trim();
            if (uid && uid !== '0') return `u:${uid}`;
            const name = String(r.user || '').trim().toLowerCase();
            return name ? `n:${name}` : '';
        }

        function countUser(r, delta) {
            const uk = userKeyOf(r);
            if (!uk) return;
            const next = (store.userCounts.get(uk) || 0) + delta;
            if (next <= 0) store.userCounts.delete(uk);
            else store.userCounts.set(uk, next);
        }

        function countUnclassified(uid, delta) {
            if (!uid || uid === '0') return;
            const count = (store.unclassifiedGuards.get(uid) || 0) + delta;
            if (count > 0) store.unclassifiedGuards.set(uid, count);
            else store.unclassifiedGuards.delete(uid);
        }

        function resolveGuardFromWs(eventRoom, badge) {
            const { uid, guardLevel } = badge;
            if (!store || eventRoom !== room || !uid || !guardLevel) return;
            const pending = store.unclassifiedGuards.get(uid) || 0;
            if (!pending) return;
            store.guardDanmaku += pending;
            store.unclassifiedGuards.delete(uid);
            store.resolvedGuards.set(uid, guardLevel);
            scheduleLiveNotify();
        }

        function guardLevelFor(record) {
            return record.guardLevel || store.resolvedGuards.get(record.uid) || 0;
        }

        function countWords(words, delta) {
            for (const word of words) {
                const next = (store.wordCounts.get(word) || 0) + delta;
                if (next <= 0) store.wordCounts.delete(word);
                else store.wordCounts.set(word, next);
            }
        }

        function recomputeAllWords() {
            dictionaryRevision++;
            if (!store) return;
            store.wordCounts.clear();
            for (let i = store.first; i < store.records.length; i++) {
                const record = store.records[i];
                record.words = extractWords(record.text, record.imageOnly);
                countWords(record.words, 1);
            }
        }

        function observeRow(row, baseline = false) {
            if (!store) return;
            const m = readMessage(row);
            if (!m) return;
            const key = m.id || JSON.stringify([m.user, m.stamp, m.text]);
            const old = seenNodes.get(row);
            const enriched = old?.record?.retained && !old.record.id && m.id &&
                old.record.text === m.text && old.record.user === m.user && old.record.stamp === m.stamp;

            if (!baseline && (old?.key === key || enriched)) {
                if (enriched) {
                    old.key = key;
                    old.record.id = m.id;
                    idRecords.set(m.id, old.record);
                }
                if (old.record) {
                    const archived = old.record;
                    const betterEmojis = m.emojis.length && JSON.stringify(m.emojis) !== JSON.stringify(archived.emojis);
                    if (betterEmojis) archived.emojis = m.emojis;
                    if (archived.retained && archived.sceneId === store.sceneId && m.guardLevel && !guardLevelFor(archived)) {
                        countUnclassified(old.record.uid, -1);
                        old.record.guardLevel = m.guardLevel;
                        store.guardDanmaku++;
                        scheduleLiveNotify();
                    }
                    if (betterEmojis || enriched) LiveArchive.archiveChat(room, archived, archived.sceneId);
                }
                return;
            }
            if (baseline || (m.id && idRecords.has(m.id))) {
                seenNodes.set(row, { key, record: idRecords.get(m.id) });
                return;
            }

            const state = LiveArchive.state(room);
            if (state?.live === false && !state.promise) {
                seenNodes.set(row, { key });
                return;
            }
            void syncArchiveScene();
            const now = Date.now();
            const archiveScene = state?.live ? LiveArchive.sceneFor(room, now) : LiveArchive.untimed;
            const sceneId = archiveScene === LiveArchive.untimed ? '' : archiveScene;
            const archiveKey = room + ':' + (m.id ? 'dmid:' + m.id : 'local:' + crypto.randomUUID());
            const record = { ...m, time: now, receivedAt: now, receivedSource: 'userscript-dom', sceneId, archiveKey, retained: Boolean(sceneId) };
            LiveArchive.archiveChat(room, record, sceneId);
            seenNodes.set(row, { key, record });
            if (sceneId && store.sceneId === sceneId) appendChat(record);
            scheduleLiveNotify();
        }

        function appendChat(record) {
            if(LocalSyncModule.isBlocked('chats',{...record,room,key:record.archiveKey||record.key,sceneId:record.sceneId||store.sceneId||'unassigned'}))return;
            store.records.push(record);
            store.total++;
            if (guardLevelFor(record)) store.guardDanmaku++;
            else countUnclassified(record.uid, 1);
            countUser(record, 1);
            countWords(record.words, 1);
            if (record.id) idRecords.set(record.id, record);
            if (store.records.length - store.first > LIMIT) {
                const removed = store.records[store.first];
                store.records[store.first++] = null;
                removed.retained = false;
                if (removed.id) idRecords.delete(removed.id);
                if (guardLevelFor(removed)) store.guardDanmaku--;
                else countUnclassified(removed.uid, -1);
                countUser(removed, -1);
                if (removed.uid && !store.userCounts.has(userKeyOf(removed))) store.resolvedGuards.delete(removed.uid);
                countWords(removed.words, -1);
                if (store.first === 1000) {
                    store.records = store.records.slice(store.first);
                    store.first = 0;
                }
            }
        }

        function bind() {
            if (!active) return;
            const id = isLiveRoomHostFrame() ? getLiveRoomId() : '';
            if (id !== room) switchRoom(id);
            if (!id) return;

            const next = document.querySelector('#chat-items') || document.querySelector(LIST_SEL);
            if (next === listEl) return;
            observer?.disconnect();
            listEl = next;
            LiveArchive.markListening(room, 'dom', Boolean(listEl));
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

        function getFeedState() {
            return {
                room,
                connected: Boolean(listEl?.isConnected),
                sceneId: store?.sceneId || '',
                viewEpoch: store?.viewEpoch || 0,
                total: store?.total || 0,
                retained: store ? store.records.length - store.first : 0
            };
        }

        function emojiAlias(emoji) {
            return JSON.stringify([emoji.id, emoji.name, emoji.image && liveEmojiImageKey(emoji.image)]);
        }

        function describeEmoji(emoji) {
            const catalog = EmoteModule.lookupLiveEmoji(emoji);
            const image = emoji.image || catalog?.image || '';
            const id = emoji.id || catalog?.id;
            return {
                key: image ? `image:${liveEmojiImageKey(image)}` : id ? `id:${id.toLowerCase()}` : `name:${liveEmojiId(emoji.rawName||emoji.name).toLowerCase()}`,
                fullName:liveEmojiId(emoji.rawName||emoji.name||catalog?.name||id),
                name: displayEmojiName(catalog?.name||emoji.name||id),
                type: liveEmojiType(id, '') || catalog?.type || liveEmojiType('', image)
                    || (!id && /^\[[^\]]+\]$/.test(emoji.name) && !/^\[(?:UPOWER|UP)_/i.test(emoji.name) ? '通用' : ''),
                image
            };
        }

        function getSnapshot(wordRangeMinutes = 10, mode = 'words') {
            if (!room || !store) {
                return {
                    room: '',
                    connected: false,
                    started: Date.now(),
                    total: 0,
                    retained: 0,
                    rate: 0,
                    uniqueUsers: 0,
                    guardDanmaku: 0,
                    normalDanmaku: 0,
                    bins: Array(10).fill(0),
                    rank: [],
                    wordRank: [],
                    wordSampleCount: 0,
                    rankWindow: null,
                    customWordCount: customWordsList.length,
                    ignoreWordCount: customIgnoreSet.size
                };
            }
            const now = Date.now();
            const records = store.records;
            const bins = Array(10).fill(0);
            const retained = records.length - store.first;

            for (let i = records.length - 1; i >= store.first; i--) {
                const r = records[i];
                const age = now - r.time;
                if (age >= 600000) break;
                if (age >= 0) bins[9 - Math.floor(age / 60000)]++;
            }

            const since = wordRangeMinutes > 0 ? now - wordRangeMinutes * 60000 : 0;
            const words = since ? new Map() : store.wordCounts;
            const emojis = new Map();
            const byAlias = new Map();
            let wordSampleCount = 0;

            if (mode === 'words' && !since) {
                wordSampleCount = retained;
            } else {
                for (let i = records.length - 1; i >= store.first; i--) {
                    const record = records[i];
                    if (record.time <= since) break;
                    wordSampleCount++;
                    if (mode === 'words') {
                        for (const word of record.words) words.set(word, (words.get(word) || 0) + 1);
                    } else if (record.emojis.length) {
                        const seen = new Set();
                        for (const emoji of record.emojis) {
                            const alias = emojiAlias(emoji);
                            let entry = byAlias.get(alias);
                            if (!entry) {
                                const description = describeEmoji(emoji);
                                entry = emojis.get(description.key);
                                if (!entry) {
                                    entry = { ...description, aliases: [], count: 0 };
                                    emojis.set(description.key, entry);
                                }
                                entry.aliases.push(alias);
                                entry.image ||= description.image;
                                entry.type ||= description.type;
                                byAlias.set(alias, entry);
                            }
                            if (!seen.has(entry.key)) entry.count++;
                            seen.add(entry.key);
                        }
                    }
                }
            }
            const wordRank = mode === 'words' ? [...words.entries()]
                .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
                .slice(0, 10)
                .map(([word, count]) => ({ word, count })) : [];
            const rank = [...emojis.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)).slice(0, 10);

            return {
                room,
                connected: Boolean(listEl && listEl.isConnected),
                started: store.started,
                total: store.total,
                retained,
                rate: bins[9],
                uniqueUsers: store.userCounts.size,
                guardDanmaku: store.guardDanmaku,
                normalDanmaku: Math.max(0, retained - store.guardDanmaku),
                bins,
                rank,
                wordRank,
                wordSampleCount,
                rankWindow: { room, sceneId: store.sceneId, viewEpoch: store.viewEpoch || 0, since, first: store.total - wordSampleCount + 1, last: store.total },
                customWordCount: customWordsList.length,
                ignoreWordCount: customIgnoreSet.size
            };
        }

        function feedItem(record, badge = UserBadgeCache.resolve(record.uid, record.user, record, room)) {
            return {
                time: record.time,
                user: record.user,
                uid: record.uid,
                text: record.text,
                emojis: record.emojis.map(emoji => ({ ...emoji, ...describeEmoji(emoji), rawName: emoji.rawName||emoji.name })),
                wealthLevel: badge.wealthLevel,
                medalName: badge.medalName,
                medalLevel: badge.medalLevel,
                medalGuard: badge.medalGuard,
                guardLevel: guardLevelFor(record) || badge.guardLevel || 0
            };
        }

        function getFeed({ query = '', scope = 'all', guardFilter = 'all', limit = 1000,
            after = null, rankFilter = null, offset = 0, uid = '' } = {}) {
            const state = getFeedState();
            const items = [];
            let matched = 0;
            if (!store || (rankFilter && (rankFilter.room !== room || rankFilter.sceneId !== store.sceneId
                || rankFilter.viewEpoch !== (store.viewEpoch || 0)))) return { ...state, matched, items };
            const { records, first, total } = store;
            const term = normalize(query).toLowerCase();

            if (!term && guardFilter === 'all' && !rankFilter && !uid) {
                const length = Math.min(state.retained, limit, after == null ? total : Math.max(0, total - after));
                for (let i = records.length - length; i < records.length; i++) items.push(feedItem(records[i]));
                return { ...state, matched: state.retained, items };
            }

            const firstSequence = total - records.length + 1;
            const end = rankFilter ? Math.min(records.length - 1, rankFilter.last - firstSequence) : records.length - 1;
            for (let i = end; i >= first; i--) {
                const record = records[i];
                if (rankFilter && (i + firstSequence < rankFilter.first || record.time <= rankFilter.since)) break;
                if (uid && record.uid !== uid) continue;
                if (rankFilter?.word && !record.words.includes(rankFilter.word)) continue;
                if (rankFilter?.aliases && !record.emojis.some(emoji => rankFilter.aliases.has(emojiAlias(emoji)))) continue;

                const badge = (term || guardFilter !== 'all')
                    ? UserBadgeCache.resolve(record.uid, record.user, record, room) : null;
                const guard = guardLevelFor(record) || badge?.guardLevel || 0;
                if (guardFilter === 'any' && !guard) continue;
                if (guardFilter !== 'all' && guardFilter !== 'any' && guard !== Number(guardFilter)) continue;
                if (term) {
                    const text = scope === 'text' ? record.text : scope === 'user'
                        ? `${record.user} ${record.uid || ''} ${badge.medalName || ''} ${GUARD_LABELS[guard] || ''}`
                        : `${record.user} ${record.uid || ''} ${badge.medalName || ''} ${GUARD_LABELS[guard] || ''} ${record.text}`;
                    const normalized = normalize(text).toLowerCase();
                    if (term === '???' && scope !== 'user' ? !/\?{2,}/.test(normalize(record.text)) : !normalized.includes(term)) continue;
                }
                matched++;
                if (matched > offset && items.length < limit) {
                    items.push(feedItem(record, badge || undefined));
                }
                if (uid && items.length >= limit) break;
            }

            items.reverse();
            return { ...state, matched, items };
        }

        function getCustomDict() {
            return {
                wordsRaw: customWordsRaw,
                ignoreRaw: ignoreWordsRaw,
                words: [...customWordsSorted],
                ignore: [...ignoreWordsSorted],
                wordCount: customWordsSorted.length,
                ignoreCount: ignoreWordsSorted.length
            };
        }

        function setCustomDict(wordsRaw, ignoreRaw) {
            compileCustomDict(wordsRaw, ignoreRaw);
            gmSet(CUSTOM_WORDS_KEY, customWordsRaw);
            gmSet(IGNORE_WORDS_KEY, ignoreWordsRaw);
            recomputeAllWords();
            showToast(`已按A-Z排序保存全局分词表（专属词${customWordsSorted.length}个/忽略词${ignoreWordsSorted.length}个）并重算榜单`, 'success');
            notifyUI('chat');
        }

        function addDictWords(kind, rawInput) {
            const incoming = parseCustomList(rawInput);
            if (!incoming.length) return { added: [], dupCount: 0 };
            const isIgnore = kind === 'ignore';
            const existing = isIgnore ? ignoreWordsSorted : customWordsSorted;
            const existingLower = new Set(existing.map(w => w.toLowerCase()));
            const added = [];
            let dupCount = 0;
            for (const w of incoming) {
                if (existingLower.has(w.toLowerCase())) {
                    dupCount++;
                } else {
                    existingLower.add(w.toLowerCase());
                    added.push(w);
                }
            }
            if (!added.length) {
                showToast(dupCount ? '输入的词条已存在，无需重复添加' : '请输入有效词条', 'info');
                return { added: [], dupCount };
            }
            const nextWordsRaw = isIgnore ? customWordsRaw : [...customWordsSorted, ...added].join('\n');
            const nextIgnoreRaw = isIgnore ? [...ignoreWordsSorted, ...added].join('\n') : ignoreWordsRaw;
            compileCustomDict(nextWordsRaw, nextIgnoreRaw);
            gmSet(CUSTOM_WORDS_KEY, customWordsRaw);
            gmSet(IGNORE_WORDS_KEY, ignoreWordsRaw);
            recomputeAllWords();
            showToast(`已添加${added.length}个${isIgnore ? '忽略词' : '专属词'}并按A-Z排序重算榜单`, 'success');
            notifyUI('chat');
            return { added, dupCount };
        }

        function removeDictWord(kind, targetWord) {
            const targetKey = String(targetWord || '').toLowerCase();
            const isIgnore = kind === 'ignore';
            const nextWords = isIgnore ? customWordsSorted : customWordsSorted.filter(w => w.toLowerCase() !== targetKey);
            const nextIgnore = isIgnore ? ignoreWordsSorted.filter(w => w.toLowerCase() !== targetKey) : ignoreWordsSorted;
            compileCustomDict(nextWords.join('\n'), nextIgnore.join('\n'));
            gmSet(CUSTOM_WORDS_KEY, customWordsRaw);
            gmSet(IGNORE_WORDS_KEY, ignoreWordsRaw);
            recomputeAllWords();
            showToast(`已移除「${targetWord}」并重算榜单`, 'info');
            notifyUI('chat');
        }

        function start() {
            if (active) return;
            active = true;
            bind();
            onRouteChange(bind);
            uiSubscribers.add(() => { void syncArchiveScene(); });
            gmWatch(CUSTOM_WORDS_KEY, () => {
                compileCustomDict(gmGet(CUSTOM_WORDS_KEY, ''), gmGet(IGNORE_WORDS_KEY, ''));
                recomputeAllWords();
                notifyUI('chat');
            });
            gmWatch(IGNORE_WORDS_KEY, () => {
                compileCustomDict(gmGet(CUSTOM_WORDS_KEY, ''), gmGet(IGNORE_WORDS_KEY, ''));
                recomputeAllWords();
                notifyUI('chat');
            });
            setInterval(() => {
                bind();
                if (room) void LiveArchive.check(room);
                void LiveArchive.flushChats();
                notifyUI('chat');
            }, 1500);
        }

        function applyDeletions(rows) {
            if(!store)return;
            const current=store,remaining=[];
            let changed=false;
            for(const row of current.records.slice(current.first)){
                if(rows.some(t=>LocalSyncModule.matchesDeletion('chats',{...row,room,key:row.archiveKey||row.key,sceneId:row.sceneId||current.sceneId||'unassigned'},t))){row.retained=false;changed=true;}
                else remaining.push(row);
            }
            if(!changed)return;
            resetStore(current.sceneId,current.started);store.adoption=current.adoption;
            for(const row of remaining)appendChat(row);
            notifyUI('chat');
        }
        return {
            applyDeletions,
            start,
            bind,
            getSnapshot,
            getFeedState,
            getDictionaryRevision: () => dictionaryRevision,
            resolveGuardFromWs,
            getFeed,
            getCustomDict,
            setCustomDict,
            addDictWords,
            removeDictWord,
            getWordInitialLetter
        };
    })();

    // =========================================================================
    // 6. 模块四：礼物与SC本地记录（IndexedDB + 免费过滤 + 导出/清空）
    // =========================================================================
    const LiveRecordsModule = (() => {
        const PAGE_SIZE = 50;
        const decoder = new TextDecoder();
        let database;
        let decodeBrotli;
        let revision = 0;
        let storageError = '';
        let receiveError = '';
        const connected = new Map();
        const recentWsSignatures = new Map(); // room|kind|user|text -> timestamp
        const seenComboIds = new Map(); // batch_combo_id -> timestamp
        const giftCatalogById = new Map();   // giftId -> { name, price, coinType }
        const giftCatalogByName = new Map(); // giftName -> { id, price, coinType }
        const giftCatalogLoadedRooms = new Set();
        let domObserver = null;
        let domBannerObserver = null;
        let domListEl = null;
        let domBannerEl = null;
        let domRoom = '';
        let domStarted = false;
        const domSeenNodes = new WeakSet();
        const bannerPendingTimers = new Map(); // user|gift -> { timer, qty, user, gift }
        const recentDomSignatures = new Map(); // room|kind|user|text|qty -> timestamp

        const channel = typeof BroadcastChannel === 'function' && IS_LIVE_HOST
            ? new BroadcastChannel('bili-toolbox-live-records-v1') : null;
        if (channel) {
            channel.onmessage = (event) => {
                if (!event.data || event.data === getLiveRoomId()) refresh();
            };
        }

        // 内置常见 B站金瓜子礼物 / 盲盒基础价格表（单位：金瓜子，1000 = ¥1，100 = 1电池 = ¥0.1）
        // 仅在接口与 WS 尚未提供精确价格时作为兜底估值
        const KNOWN_GOLD_GIFTS = [
            ['粉丝团灯牌', 100], ['人气票', 100], ['盛典门票', 100], ['小花花', 100],
            ['牛哇牛哇', 100], ['薯条', 100], ['大碗宽面', 100], ['粉丝团应援棒', 100],
            ['鼓鼓掌', 500], ['比心', 1000], ['棒棒糖', 1000], ['干杯', 1000],
            ['辣条', 0], ['小心心', 0],
            ['疯狂打call', 5200], ['情书', 5200], ['能量加油', 5200], ['玫瑰', 1000],
            ['心动盲盒', 15000], ['星座盲盒', 25000], ['闪耀盲盒', 50000],
            ['浪漫盲盒', 50000], ['至尊盲盒', 100000], ['挚爱盲盒', 100000],
            ['星愿水晶球', 100000], ['花式夸夸', 52000], ['B坷垃', 9900],
            ['告白气球', 520000], ['摩天大楼', 450000], ['小电视飞船', 1245000]
        ];
        for (const [name, price] of KNOWN_GOLD_GIFTS) {
            giftCatalogByName.set(name, { id: 0, name, price, coinType: price > 0 ? 'gold' : 'silver', builtin: true });
        }

        function learnGiftPrice(id, name, unitCoin, coinType) {
            const cleanName = String(name || '').trim();
            const numId = Number(id);
            if (!cleanName && !(Number.isFinite(numId) && numId > 0)) return;
            if (!Number.isFinite(unitCoin) || unitCoin <= 0) return;
            const entry = {
                id: Number.isFinite(numId) && numId > 0 ? numId : 0,
                name: cleanName,
                price: unitCoin,
                coinType: coinType === 'gold' ? 'gold' : 'silver'
            };
            if (entry.id) giftCatalogById.set(entry.id, entry);
            if (cleanName) {
                const existing = giftCatalogByName.get(cleanName);
                if (!existing) {
                    giftCatalogByName.set(cleanName, entry);
                } else if (existing.builtin) {
                    if (existing.price === entry.price && existing.coinType === entry.coinType && !existing.id && entry.id) {
                        giftCatalogByName.set(cleanName, { ...existing, id: entry.id });
                    } else if (existing.price !== entry.price && entry.coinType === 'gold') {
                        giftCatalogByName.set(cleanName, { ...existing, hasVariants: true });
                    }
                } else if (existing.price !== entry.price || existing.coinType !== entry.coinType) {
                    const chosen = existing.coinType === 'gold' && entry.coinType === 'gold'
                        ? (entry.price < existing.price ? entry : existing)
                        : (entry.coinType === 'gold' ? entry : existing);
                    giftCatalogByName.set(cleanName, { ...chosen, ambiguous: true });
                }
            }
        }

        function ingestGiftConfigData(data) {
            if (!data || typeof data !== 'object') return;
            const groups = [
                { arr: data.room_gift_list?.gold_list, fromRoomPanel: true },
                { arr: data.room_gift_list?.silver_list, fromRoomPanel: true },
                { arr: data.list, fromRoomPanel: false },
                { arr: data.global_gift?.list, fromRoomPanel: false },
                { arr: data.activity_list, fromRoomPanel: false },
                { arr: data.discount_gift_list, fromRoomPanel: false },
                { arr: data.tab_list?.flatMap?.(t => t?.list || []), fromRoomPanel: false }
            ];
            for (const { arr, fromRoomPanel } of groups) {
                if (!Array.isArray(arr)) continue;
                for (const g of arr) {
                    const id = Number(g?.id ?? g?.gift_id);
                    const name = String(g?.name || '').trim();
                    const price = Number(g?.price) || 0;
                    const coinType = String(g?.coin_type || '').toLowerCase() === 'gold' ? 'gold' : 'silver';
                    if (Number.isFinite(id) && id > 0) giftCatalogById.set(id, { id, name, price, coinType });
                    if (!name) continue;
                    const existing = giftCatalogByName.get(name);
                    if (!existing) {
                        giftCatalogByName.set(name, { id, name, price, coinType, fromRoomPanel });
                    } else if (existing.builtin) {
                        if (existing.price === price && existing.coinType === coinType && !existing.id && Number.isFinite(id) && id > 0) {
                            giftCatalogByName.set(name, { ...existing, id });
                        } else if (coinType === 'gold' && price > 0 && existing.price !== price) {
                            giftCatalogByName.set(name, { ...existing, hasVariants: true });
                        }
                    } else if (fromRoomPanel && !existing.fromRoomPanel) {
                        const diffGold = existing.coinType === 'gold' && coinType === 'gold' && existing.price > 0 && price > 0 && existing.price !== price;
                        giftCatalogByName.set(name, { id, name, price, coinType, fromRoomPanel: true, ambiguous: Boolean(existing.ambiguous || diffGold) });
                    } else if (existing.fromRoomPanel && !fromRoomPanel) {
                        if (existing.coinType === 'gold' && coinType === 'gold' && existing.price > 0 && price > 0 && existing.price !== price) {
                            giftCatalogByName.set(name, { ...existing, ambiguous: true });
                        }
                    } else if (existing.coinType === 'gold' && coinType === 'gold' && existing.price > 0 && price > 0) {
                        if (existing.price !== price) {
                            const chosen = price < existing.price ? { id, name, price, coinType, fromRoomPanel } : existing;
                            giftCatalogByName.set(name, { ...chosen, ambiguous: true });
                        }
                    } else if (coinType === 'gold' && price > 0 && (existing.coinType !== 'gold' || existing.price <= 0)) {
                        giftCatalogByName.set(name, { id, name, price, coinType, fromRoomPanel, ambiguous: Boolean(existing.ambiguous) });
                    }
                }
            }
        }

        // 加载房间礼物价格表（同时兼容 roomGiftList 与 giftConfig 两个官方端点）
        function ensureGiftCatalog(roomId) {
            if (!roomId || giftCatalogLoadedRooms.has(roomId)) return;
            giftCatalogLoadedRooms.add(roomId);
            const doFetch = (pageWin.fetch || fetch).bind(pageWin);
            const urls = [
                `https://api.live.bilibili.com/xlive/web-room/v1/giftPanel/giftConfig?platform=pc&room_id=${encodeURIComponent(roomId)}`,
                `https://api.live.bilibili.com/xlive/web-room/v1/giftPanel/roomGiftList?platform=pc&room_id=${encodeURIComponent(roomId)}`
            ];
            for (const url of urls) {
                void doFetch(url, { method: 'GET', credentials: 'include' })
                    .then(r => (r.ok ? r.json() : null))
                    .then(j => ingestGiftConfigData(j?.data))
                    .catch(() => { /* ignore */ });
            }
        }

        function lookupGiftCatalog(id, name) {
            const numId = Number(id);
            if (Number.isFinite(numId) && numId > 0 && giftCatalogById.has(numId)) return { ...giftCatalogById.get(numId), byId: true };
            const key = String(name || '').trim();
            if (!key) return null;
            if (giftCatalogByName.has(key)) return { ...giftCatalogByName.get(key), byId: false };
            // 兼容限时改名/活动副标题礼物，如「喜欢你（钟意你）」回退匹配「喜欢你」
            const stripped = key.replace(/[（(][^）)]*[）)]\s*$/, '').trim();
            if (stripped && stripped !== key && giftCatalogByName.has(stripped)) return { ...giftCatalogByName.get(stripped), byId: false };
            return null;
        }

        // 零依赖轻量化 Protobuf Wire-Format 解码器（适配 B站 2026 SEND_GIFT_V2 data.pb）
        function base64ToBytes(b64) {
            const bin = atob(String(b64 || ''));
            const out = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
            return out;
        }

        function decodeProtobufFields(bytes) {
            const fields = new Map();
            let pos = 0;
            const len = bytes.length;
            const readVarint = () => {
                let res = 0n;
                let shift = 0n;
                while (pos < len) {
                    const b = bytes[pos++];
                    res |= BigInt(b & 0x7f) << shift;
                    if ((b & 0x80) === 0) return res;
                    shift += 7n;
                    if (shift > 64n) return res;
                }
                return res;
            };
            while (pos < len) {
                const tag = Number(readVarint());
                const fieldNum = tag >>> 3;
                const wire = tag & 7;
                if (!fieldNum) break;
                let value;
                if (wire === 0) {
                    value = readVarint();
                } else if (wire === 1) {
                    if (pos + 8 > len) break;
                    value = bytes.subarray(pos, pos + 8);
                    pos += 8;
                } else if (wire === 2) {
                    const size = Number(readVarint());
                    if (size < 0 || pos + size > len) break;
                    value = bytes.subarray(pos, pos + size);
                    pos += size;
                } else if (wire === 5) {
                    if (pos + 4 > len) break;
                    value = bytes.subarray(pos, pos + 4);
                    pos += 4;
                } else {
                    break;
                }
                if (!fields.has(fieldNum)) fields.set(fieldNum, []);
                fields.get(fieldNum).push({ wire, value });
            }
            return fields;
        }

        function pbNum(fields, num, def = 0) {
            const arr = fields.get(num);
            if (!arr || !arr.length || arr[0].wire !== 0) return def;
            const n = Number(arr[0].value);
            return Number.isFinite(n) ? n : def;
        }

        function pbStr(fields, num) {
            const arr = fields.get(num);
            if (!arr || !arr.length || arr[0].wire !== 2) return '';
            try { return decoder.decode(arr[0].value); } catch { return ''; }
        }

        function extractPbSender(fields, room) {
            const subArr = fields.get(2);
            if (subArr?.length && subArr[0].wire === 2) {
                const sub = decodeProtobufFields(subArr[0].value);
                const uid = pbNum(sub, 1, 0);
                let name = '';
                const f2 = sub.get(2);
                if (f2?.length && f2[0].wire === 2) {
                    const rawStr = pbStr(sub, 2);
                    const nested = decodeProtobufFields(f2[0].value);
                    const nestedName = pbStr(nested, 1);
                    if (nestedName && /^[\S ]{1,40}$/.test(nestedName) && !/[\x00-\x1f]/.test(nestedName)) {
                        name = nestedName;
                    } else if (rawStr && !/[\x00-\x1f]/.test(rawStr)) {
                        name = rawStr;
                    }
                }
                if (!name) {
                    const f3 = pbStr(sub, 3);
                    if (f3 && !/[\x00-\x1f]/.test(f3)) name = f3;
                }
                // 尝试读取 PBUser 内的粉丝牌 (field 3) 与荣耀等级 (field 4 / 5)
                let medalName = '', medalLevel = 0, medalGuard = 0, wealthLevel = 0;
                const mArr = sub.get(3);
                if (mArr?.length && mArr[0].wire === 2) {
                    const mSub = decodeProtobufFields(mArr[0].value);
                    const mn = pbStr(mSub, 1) || pbStr(mSub, 2);
                    const ml = pbNum(mSub, 2, 0) || pbNum(mSub, 3, 0);
                    if (mn && !/[\x00-\x1f]/.test(mn) && ml > 0 && ml <= 120) {
                        medalName = mn;
                        medalLevel = ml;
                        medalGuard = pbNum(mSub, 6, 0) || pbNum(mSub, 7, 0);
                    }
                }
                for (const wf of [4, 5, 6]) {
                    const wArr = sub.get(wf);
                    if (wArr?.length && wArr[0].wire === 2) {
                        const wSub = decodeProtobufFields(wArr[0].value);
                        const wl = pbNum(wSub, 1, 0);
                        if (wl > 0 && wl <= 120) { wealthLevel = wl; break; }
                    }
                }
                if (uid || name) {
                    const uidStr = uid ? String(uid) : '';
                    const userStr = name || '未知用户';
                    const badge = UserBadgeCache.resolve(uidStr, userStr, { wealthLevel, medalName, medalLevel, medalGuard }, room);
                    return { uid: uidStr, user: userStr, ...badge };
                }
            }
            const flatUid = pbNum(fields, 1, 0) || pbNum(fields, 3, 0);
            const flatName = pbStr(fields, 2) || pbStr(fields, 4);
            const uidStr = flatUid ? String(flatUid) : '';
            const userStr = (flatName && !/[\x00-\x1f]/.test(flatName)) ? flatName : '未知用户';
            const badge = UserBadgeCache.resolve(uidStr, userStr, null, room);
            return { uid: uidStr, user: userStr, ...badge };
        }

        function extractSendGiftV2Records(room, payload) {
            const data = payload?.data;
            if (!data) return [];
            const results = [];
            const roomKey = room + '|';

            // 1. 兼容若 SEND_GIFT_V2 带有明文 JSON 字段
            if (data.giftName || data.gift_name) {
                const rec = extractRecord(room, { cmd: 'SEND_GIFT', data });
                if (rec) results.push(rec);
                return results;
            }

            // 2. 解码 Base64 Protobuf (data.pb)
            if (typeof data.pb !== 'string' || !data.pb) return [];
            try {
                const root = decodeProtobufFields(base64ToBytes(data.pb));
                const sender = extractPbSender(root, room);
                // B站 SEND_GIFT_V2 礼物项列表通常位于 field 10 (repeated EventGiftItem) 或 field 11/12
                const itemEntries = root.get(10) || root.get(11) || root.get(12) || [];
                const giftSubMsgs = itemEntries.filter(e => e.wire === 2).map(e => decodeProtobufFields(e.value));
                // 若顶层本身是平铺单个礼物
                const candidates = giftSubMsgs.length ? giftSubMsgs : [root];

                for (let idx = 0; idx < candidates.length; idx++) {
                    const gf = candidates[idx];
                    const giftId = pbNum(gf, 1, 0);
                    let giftName = pbStr(gf, 2).trim();
                    const num = Math.max(1, pbNum(gf, 3, 1));
                    const pbTotalCoin = pbNum(gf, 8, 0);
                    const pbUnitCoin = pbNum(gf, 6, 0) || pbNum(gf, 7, 0);
                    let rawCoin = pbTotalCoin || pbUnitCoin;
                    const tid = pbStr(gf, 9) || pbStr(gf, 5) || '';
                    const tsRaw = pbNum(gf, 10, 0) || pbNum(gf, 11, 0);

                    const catalog = lookupGiftCatalog(giftId, giftName);
                    if (!giftName && catalog?.name) giftName = catalog.name;
                    if (!giftName || /[\x00-\x1f]/.test(giftName)) continue;

                    let coinType = catalog?.coinType || (rawCoin > 0 ? 'gold' : 'silver');
                    const unitLooksTotal = num > 1 && pbUnitCoin > 0 && catalog && (catalog.byId || !catalog.ambiguous) && catalog.price > 0
                        && pbUnitCoin === catalog.price * num;
                    let totalCoin = pbTotalCoin > 0 && pbUnitCoin > 0
                        ? Math.max(pbTotalCoin, unitLooksTotal ? pbUnitCoin : pbUnitCoin * num)
                        : (pbTotalCoin > 0 ? pbTotalCoin : (unitLooksTotal ? pbUnitCoin : pbUnitCoin * num));
                    // 若协议只传了单价（如薯条×10传了100），仅在无单价且目录非歧义时按数量乘以单价修正总价
                    if (num > 1 && pbUnitCoin <= 0 && catalog && (catalog.byId || !catalog.ambiguous) && catalog.coinType === 'gold' && catalog.price > 0 && totalCoin === catalog.price) {
                        totalCoin = catalog.price * num;
                    }
                    if (totalCoin <= 0 && catalog && catalog.coinType === 'gold' && catalog.price > 0) {
                        totalCoin = catalog.price * num;
                    }
                    const isFree = coinType !== 'gold' || totalCoin <= 0;
                    if (isFree && Config.get('ignoreFreeGifts')) continue;
                    if (!isFree && giftName) {
                        learnGiftPrice(giftId, giftName, Math.round(totalCoin / num), 'gold');
                    }

                    const price = !isFree ? Math.round(totalCoin / 10) / 100 : 0;
                    const time = timestamp(tsRaw);
                    const eventId = tid ? `${tid}|${idx}` : JSON.stringify(['v2', time, sender.uid, sender.user, giftId, giftName, num, idx]);
                    const wsBadge = extractWsBadges(data);
                    const resolvedBadge = UserBadgeCache.resolve(sender.uid, sender.user, { ...sender, guardLevel: wsBadge.guardLevel || sender.guardLevel || 0 }, room);
                    results.push({
                        key: roomKey + 'gift|' + eventId,
                        room, kind: 'gift', time,
                        uid: sender.uid || resolvedBadge.uid || '',
                        user: sender.user,
                        wealthLevel: resolvedBadge.wealthLevel || 0,
                        medalName: resolvedBadge.medalName || '',
                        medalLevel: resolvedBadge.medalLevel || 0,
                        medalGuard: resolvedBadge.medalGuard || 0,
                        guardLevel: resolvedBadge.guardLevel || 0,
                        giftId: Number(giftId) || 0,
                        text: giftName,
                        quantity: num,
                        coinType,
                        price
                    });
                }
            } catch (error) {
                if (Config.get('emoteDebug')) console.warn(LOG_PREFIX, 'SEND_GIFT_V2 Protobuf 解码失败', error);
            }
            return results;
        }

        function markWsRecorded(record) {
            const now = Date.now();
            const sig = `${record.room}|${record.kind}|${String(record.user || '').trim().toLowerCase()}|${String(record.text || '').trim().toLowerCase()}`;
            recentWsSignatures.set(sig, now);
            if (record.kind === 'guard') {
                recentWsSignatures.set(`${record.room}|guard-lv|${record.guardLevel || 3}`, now);
            }
            if (recentWsSignatures.size > 400) {
                for (const [k, t] of recentWsSignatures) {
                    if (now - t > 25000) recentWsSignatures.delete(k);
                }
            }
        }

        function wasRecentlyRecordedByWs(room, kind, user, text, guardLevel = 0) {
            const now = Date.now();
            const sig = `${room}|${kind}|${String(user || '').trim().toLowerCase()}|${String(text || '').trim().toLowerCase()}`;
            const ts = recentWsSignatures.get(sig);
            if (ts && now - ts < 15000) return true;
            if (kind === 'guard' && guardLevel > 0) {
                const gTs = recentWsSignatures.get(`${room}|guard-lv|${guardLevel}`);
                if (gTs && now - gTs < 20000) return true;
            }
            return false;
        }

        function refresh() {
            revision++;
            notifyUI('records');
        }

        const openDatabase = LiveArchive.open;

        function timestamp(raw) {
            const time = Number(raw);
            if (!Number.isFinite(time) || time <= 0) return Date.now();
            return time < 1e12 ? time * 1000 : time;
        }

        const GUARD_NAMES = { 1: '总督', 2: '提督', 3: '舰长' };

        function extractRecord(room, payload) {
            const cmd = String(payload?.cmd || '').split(':', 1)[0];
            const data = payload?.data;
            if (!data) return null;

            const roomKey = room + '|';

            if (cmd === 'GUARD_BUY' || cmd === 'USER_TOAST_MSG' || cmd === 'USER_TOAST_MSG_V2') {
                const isV2 = cmd === 'USER_TOAST_MSG_V2';
                const guardInfo = isV2 ? (data.guard_info || {}) : data;
                const payInfo = isV2 ? (data.pay_info || {}) : data;
                const senderInfo = isV2 ? (data.sender_uinfo || {}) : data;

                const guardLevel = Number(guardInfo.guard_level ?? data.guard_level);
                if (![1, 2, 3].includes(guardLevel)) return null;
                const uid = String(senderInfo.uid ?? data.user_info?.uid ?? data.uid ?? '');
                const user = String(senderInfo.base?.name || data.user_info?.uname || data.username || data.uname || '未知用户');
                const quantity = Math.max(1, Number(payInfo.num ?? data.num) || 1);
                const unit = String(payInfo.unit || data.unit || '月');
                const roleName = String(guardInfo.role_name || data.role_name || data.gift_name || GUARD_NAMES[guardLevel] || '大航海');

                // B站包月优惠/折扣价仅在 USER_TOAST_MSG / V2 的 price 字段中准确下发，不写死原价兜底
                const rawPrice = Number(payInfo.price ?? data.price);
                const price = Number.isFinite(rawPrice) && rawPrice > 0
                    ? Math.round(rawPrice / 10) / 100
                    : null;
                const priceExact = cmd !== 'GUARD_BUY' && price !== null;

                const time = timestamp(guardInfo.start_time || data.start_time || data.ts || data.timestamp);
                const orderId = String(payInfo.order_id || data.order_id || '').trim();
                const eventId = orderId && orderId !== '0' ? `order|${orderId}` :
                    JSON.stringify([uid && uid !== '0' ? uid : user, guardLevel, quantity, time, cmd]);
                const badge = UserBadgeCache.resolve(uid, user, { ...extractWsBadges(data), guardLevel }, room);
                return {
                    key: roomKey + 'guard|' + eventId,
                    room, kind: 'guard', time, uid, user,
                    wealthLevel: badge.wealthLevel,
                    medalName: badge.medalName,
                    medalLevel: badge.medalLevel,
                    medalGuard: badge.medalGuard || guardLevel,
                    text: roleName,
                    guardLevel,
                    quantity,
                    unit,
                    price,
                    priceExact,
                    orderId: orderId === '0' ? '' : orderId,
                    guardCommand: cmd,
                    guardCommands: [cmd],
                    coinType: 'gold'
                };
            }

            if (cmd !== 'SEND_GIFT' && cmd !== 'COMBO_SEND' && cmd !== 'SUPER_CHAT_MESSAGE') return null;

            const sender = data.sender_uinfo || data.uinfo;
            const rawUid = String(data.uid ?? data.user_info?.uid ?? sender?.uid ?? '').trim();
            const user = String(data.user_info?.uname || data.uname || sender?.base?.name || '未知用户');
            const badge = UserBadgeCache.resolve(rawUid, user, extractWsBadges(data), room);
            const uid = rawUid && rawUid !== '0' ? rawUid : '';

            if (cmd === 'SUPER_CHAT_MESSAGE') {
                const time = timestamp(data.start_time || data.ts || data.timestamp);
                const text = String(data.message || '');
                const price = data.price == null ? null : Number(data.price);
                const eventId = String(data.id || data.message_id || JSON.stringify([time, uid, user, text, price]));
                return {
                    key: roomKey + 'sc|' + eventId,
                    room, kind: 'sc', time, uid, user,
                    wealthLevel: badge.wealthLevel,
                    medalName: badge.medalName,
                    medalLevel: badge.medalLevel,
                    medalGuard: badge.medalGuard,
                    guardLevel: badge.guardLevel,
                    text, price, coinType: 'gold'
                };
            }

            // COMBO_SEND 仅作为兜底：若同一 batch_combo_id 已由 SEND_GIFT 记录则跳过，避免重复统计
            const batchComboId = String(data.batch_combo_id || '');
            if (cmd === 'COMBO_SEND') {
                if (batchComboId && seenComboIds.has(batchComboId)) return null;
                const text = String(data.gift_name || data.giftName || '');
                const quantity = Number(data.combo_num ?? data.total_num ?? data.num);
                if (!text || !Number.isSafeInteger(quantity) || quantity < 1) return null;
                const catalog = lookupGiftCatalog(data.gift_id ?? data.giftId, text);
                const rawTotalCoin = Number(data.combo_total_coin ?? data.total_coin ?? 0);
                const rawUnitPrice = Number(data.price) || 0;
                const rawCoinType = String(data.coin_type ?? '').toLowerCase();
                const isExplicitSilver = rawCoinType === 'silver' || rawCoinType === '0';
                const effectiveCoin = (Number.isFinite(rawTotalCoin) && rawTotalCoin > 0)
                    ? rawTotalCoin
                    : (rawUnitPrice > 0 ? rawUnitPrice * quantity
                        : (catalog && catalog.coinType === 'gold' && catalog.price > 0 ? catalog.price * quantity : 0));
                const isBagValued = isExplicitSilver && effectiveCoin > 0 && catalog?.coinType === 'gold';
                const coinType = (rawCoinType === 'gold' || rawCoinType === '1' || isBagValued || (!isExplicitSilver && effectiveCoin > 0)) ? 'gold' : 'silver';
                const isFree = coinType !== 'gold' || effectiveCoin <= 0;
                if (isFree && Config.get('ignoreFreeGifts')) return null;
                if (!isFree && !isBagValued && effectiveCoin > 0) {
                    learnGiftPrice(data.gift_id ?? data.giftId, text, Math.round(effectiveCoin / quantity), 'gold');
                }
                const price = !isFree ? Math.round(effectiveCoin / 10) / 100 : 0;
                const time = timestamp(data.timestamp || data.current_time);
                const eventId = batchComboId || JSON.stringify(['combo', time, uid, user, text, quantity]);
                return {
                    key: roomKey + 'gift|' + eventId,
                    room, kind: 'gift', time, uid, user,
                    wealthLevel: badge.wealthLevel,
                    medalName: badge.medalName,
                    medalLevel: badge.medalLevel,
                    medalGuard: badge.medalGuard,
                    guardLevel: badge.guardLevel,
                    text, quantity,
                    giftId: Number(data.gift_id ?? data.giftId) || 0,
                    coinType, price, bagValued: isBagValued, comboId: batchComboId, isCombo: true
                };
            }

            const blind = data.blind_gift && typeof data.blind_gift === 'object' ? data.blind_gift : null;
            const rawGiftName = String(data.giftName || data.gift_name || data.gift_info?.name || data.batch_combo_send?.gift_name || '');
            const blindOrigName = String(blind?.original_gift_name || '').trim();
            const text = (blindOrigName && rawGiftName && blindOrigName !== rawGiftName)
                ? `${blindOrigName} → ${rawGiftName}`
                : (rawGiftName || blindOrigName);
            const quantity = Number(data.num ?? data.gift_num ?? data.batch_combo_send?.gift_num ?? 1);
            if (!text || !Number.isSafeInteger(quantity) || quantity < 1) return null;

            const discountCoin = Number(data.discount_price);
            const rawPriceCoin = Number(data.price);
            const blindOrigCoin = Number(blind?.original_gift_price ?? blind?.gift_tip_price);
            const unitCoin = (Number.isFinite(discountCoin) && discountCoin > 0)
                ? discountCoin
                : (Number.isFinite(rawPriceCoin) && rawPriceCoin > 0
                    ? rawPriceCoin
                    : (Number.isFinite(blindOrigCoin) && blindOrigCoin > 0 ? blindOrigCoin : 0));
            const rawTotalCoin = Number(data.total_coin);
            const catalog = lookupGiftCatalog(data.giftId ?? data.gift_id, rawGiftName)
                || (blindOrigName ? lookupGiftCatalog(blind?.original_gift_id, blindOrigName) : null);
            let totalCoin = (Number.isFinite(rawTotalCoin) && rawTotalCoin > 0)
                ? rawTotalCoin
                : (unitCoin > 0
                    ? unitCoin * quantity
                    : (catalog && catalog.coinType === 'gold' && catalog.price > 0 ? catalog.price * quantity : 0));
            // 防止 B站部分批量/连击包 total_coin 只返回单件价格（如薯条×10 返回 100 金瓜子）导致少乘数量
            if (quantity > 1) {
                if (unitCoin > 0) {
                    if (totalCoin > 0 && totalCoin < unitCoin * quantity && totalCoin === unitCoin) {
                        totalCoin = unitCoin * quantity;
                    }
                } else if (catalog && (catalog.byId || !catalog.ambiguous) && catalog.coinType === 'gold' && catalog.price > 0 && totalCoin === catalog.price) {
                    totalCoin = catalog.price * quantity;
                }
            }

            const rawCoinType = String(data.coin_type ?? '').toLowerCase();
            const isExplicitSilver = rawCoinType === 'silver' || rawCoinType === '0';
            // 若是背包送出的高价值礼物/盲盒（coin_type=silver 但实际存在标价或目录金瓜子价），按背包估值保留，不再误判为免费礼物
            const isKnownPaidGift = Boolean(blind) || /盲盒/.test(text) || catalog?.coinType === 'gold' || unitCoin > 0;
            const isBagValued = isExplicitSilver && isKnownPaidGift && totalCoin > 0;
            const coinType = (rawCoinType === 'gold' || rawCoinType === '1' || isBagValued || (!isExplicitSilver && totalCoin > 0))
                ? 'gold' : 'silver';
            const isFree = coinType !== 'gold' || totalCoin <= 0;
            if (isFree && Config.get('ignoreFreeGifts')) return null;

            if (!isFree && !isBagValued && rawGiftName && !blind) {
                learnGiftPrice(data.giftId ?? data.gift_id, rawGiftName, Math.round(totalCoin / quantity), 'gold');
            }

            if (batchComboId) {
                const now = Date.now();
                seenComboIds.set(batchComboId, now);
                if (seenComboIds.size > 300) {
                    for (const [k, t] of seenComboIds) if (now - t > 60000) seenComboIds.delete(k);
                }
            }

            const price = !isFree ? Math.round(totalCoin / 10) / 100 : 0;
            const time = timestamp(data.timestamp || data.current_time);
            const packetId = data.tid || data.rnd || data.transaction_id || '';
            const comboStep = data.batch_combo_num || data.batch_combo_send?.batch_combo_num || '';
            const eventId = packetId && String(packetId) !== '0' ? String(packetId) + '|' + comboStep
                : JSON.stringify([batchComboId, comboStep, time, uid, user, data.giftId, text, quantity]);
            return {
                key: roomKey + 'gift|' + eventId,
                room, kind: 'gift', time, uid, user,
                wealthLevel: badge.wealthLevel,
                medalName: badge.medalName,
                medalLevel: badge.medalLevel,
                medalGuard: badge.medalGuard,
                guardLevel: badge.guardLevel,
                text, quantity,
                giftId: Number(data.giftId ?? data.gift_id) || 0,
                coinType, price, bagValued: isBagValued, isBlind: Boolean(blind || /盲盒/.test(text)), comboId: batchComboId
            };
        }

        async function writeRecords(room, records) {
            if (!records.length) return;
            try {
                const tagged = records.map(record => ({ ...record, sceneId: LiveArchive.sceneFor(room, record.time) }));
                const db = await openDatabase();
                await new Promise((resolve, reject) => {
                    const tx = db.transaction(['records', LocalSyncModule.outbox, LocalSyncModule.tombstones], 'readwrite');
                    tx.oncomplete = () => { LocalSyncModule.success(); resolve(); };
                    tx.onabort = () => reject(tx.error);
                    const store = tx.objectStore('records');
                    const outboxStore = tx.objectStore(LocalSyncModule.outbox);
                    const isDomGiftRow = r => r?.kind === 'gift' && (r.source === 'dom' || /\|gift\|(?:dom|banner)\|/.test(String(r.key || '')));
                    const sameGiftRow = (a, b) => {
                        if (!a || !b || a.kind !== 'gift' || b.kind !== 'gift') return false;
                        if (String(a.text || '').trim().toLowerCase() !== String(b.text || '').trim().toLowerCase()) return false;
                        if (Math.max(1, Number(a.quantity) || 1) !== Math.max(1, Number(b.quantity) || 1)) return false;
                        const ua = String(a.uid || '').trim(), ub = String(b.uid || '').trim();
                        if (ua && ua !== '0' && ub && ub !== '0') return ua === ub;
                        const na = String(a.user || '').trim().toLowerCase(), nb = String(b.user || '').trim().toLowerCase();
                        return Boolean(na && na === nb);
                    };
                    function commit(row) { LocalSyncModule.guard(tx,'records',row,()=>{store.put(row);LocalSyncModule.enqueue(tx,'records',row);}); }
                    for (const item of tagged) {
                        const identity = item.kind === 'guard' ? null : UserBadgeCache.recordIdentity(item);
                        const withIdentity = identity?.uidInferred ? { ...item, ...identity } : item;
                        const recAt = Number(withIdentity.receivedAt) > 0 ? withIdentity.receivedAt : Date.now();
                        const recSrc = withIdentity.receivedSource || (withIdentity.source === 'dom' ? 'userscript-dom' : 'userscript-ws');
                        const record = { ...withIdentity, receivedAt: recAt, receivedSource: recSrc };
                        if (record.kind === 'guard') {
                            const req = store.get(record.key);
                            req.onsuccess = () => {
                                const existing = req.result;
                                if (existing?.sceneId && existing.sceneId !== LiveArchive.untimed) record.sceneId = existing.sceneId;
                                // 已有实付价（USER_TOAST_MSG/V2）时，不被 GUARD_BUY 原价覆盖
                                if (existing?.priceExact && !record.priceExact) {
                                    commit({...GuardMerge.mergeGuard(existing,record),key:record.key});
                                } else {
                                    commit({...GuardMerge.mergeGuard(existing,record),key:record.key});
                                }
                            };
                        } else if (record.kind === 'gift' && store.indexNames.contains('roomKindTime')) {
                            const incomingDom = isDomGiftRow(record);
                            const range = IDBKeyRange.bound([room, 'gift', record.time - 10000, ''], [room, 'gift', record.time + 10000, '\uffff']);
                            const req = store.index('roomKindTime').openCursor(range);
                            let skip = false;
                            req.onsuccess = () => {
                                const cursor = req.result;
                                if (!cursor) {
                                    if (!skip) commit(record);
                                    return;
                                }
                                const other = cursor.value;
                                if (other.key !== record.key && sameGiftRow(record, other)) {
                                    if (incomingDom && !isDomGiftRow(other)) {
                                        const pair = SceneEvidence.mergeReceivedPair(other, record);
                                        if (pair && (pair.receivedAt !== other.receivedAt || pair.receivedSource !== other.receivedSource)) {
                                            commit({ ...other, ...pair });
                                        }
                                        skip = true;
                                    } else if (!incomingDom && isDomGiftRow(other)) {
                                        const pair = SceneEvidence.mergeReceivedPair(other, record);
                                        if (pair) Object.assign(record, pair);
                                        cursor.delete();
                                        outboxStore.delete(['records', other.key]);
                                    }
                                }
                                cursor.continue();
                            };
                        } else {
                            commit(record);
                        }
                    }
                });
                storageError = '';
                refresh();
                channel?.postMessage(room);
            } catch (error) {
                storageError = error?.name === 'QuotaExceededError' ? '浏览器存储空间不足，近期记录保存失败' : '本地记录写入失败';
                console.warn(LOG_PREFIX, storageError, error);
                refresh();
            }
        }

        async function readPage(room, kind, before) {
            const db = await openDatabase();
            const prefix = kind === 'all' ? [room] : [room, kind];
            const range = IDBKeyRange.bound(prefix, before || [...prefix, []], false, Boolean(before));
            return new Promise((resolve, reject) => {
                const tx = db.transaction('records', 'readonly');
                const index = tx.objectStore('records').index(kind === 'all' ? 'roomTime' : 'roomKindTime');
                const request = index.openCursor(range, 'prev');
                const records = [];
                let next = null;
                request.onerror = () => reject(request.error);
                tx.onabort = () => reject(tx.error);
                request.onsuccess = () => {
                    const cursor = request.result;
                    if (!cursor || records.length >= PAGE_SIZE) {
                        resolve({ records, next: cursor ? next : null });
                        return;
                    }
                    records.push(cursor.value);
                    next = cursor.key;
                    cursor.continue();
                };
            });
        }

        async function readSceneRecords(room, sceneId) {
            if (!sceneId) return [];
            const rows = await LiveArchive.read('records', 'sceneTime', LiveArchive.prefixRange([room, sceneId]));
            return cleanAndDedupeRoomRecords(rows);
        }

        async function readUserRecords(room, sceneId, uid) {
            const records = await readSceneRecords(room, sceneId);
            return records.filter(record => record.uid === uid);
        }

        function exportRecordsCsv(room, records, filePrefix = 'B站记录') {
            if (!room || !Array.isArray(records) || !records.length) {
                showToast('当前筛选条件下暂无可导出的记录', 'warn');
                return;
            }
            const rows = [['房间', '时间', '类型', '用户', 'UID', '荣耀等级', '粉丝牌', '内容/礼物', '数量', '价值(元)', '记录备注']];
            for (const item of records) {
                const typeText = item.kind === 'guard'
                    ? `大航海·${item.text || GUARD_NAMES[item.guardLevel] || '舰长'}`
                    : item.kind === 'sc'
                    ? 'SC'
                    : (item.coinType === 'silver' ? '免费礼物' : '礼物');
                rows.push([
                    room,
                    new Date(item.time).toISOString(),
                    typeText,
                    item.user,
                    item.uid || '',
                    item.wealthLevel ? `Lv${item.wealthLevel}` : '',
                    formatMedalCsv(item),
                    item.text || '',
                    item.kind === 'sc' ? 1 : (item.quantity || 1),
                    item.price != null && Number.isFinite(item.price) ? item.price : '',
                    item.possibleDuplicate ? '疑似重复' : ''
                ]);
            }
            downloadCsv(`${filePrefix}-${room}-${Date.now()}.csv`, rows);
            showToast(`已导出 ${records.length} 条记录 CSV`, 'success');
        }

        function recordKindRange(room, sceneId, kind) {
            const prefix = [room, sceneId, kind];
            return IDBKeyRange.bound(prefix, [...prefix, []]);
        }

        function countRoomRecords(index, room, sceneId, kinds, done, cutoff=Date.now()) {
            let remaining = kinds.length;
            const total = { count: 0, visibleCount: 0 };
            for (const kind of kinds) {
                const range=IDBKeyRange.bound([room,sceneId,kind,0],[room,sceneId,kind,cutoff,[]]);
                const request = kind === 'guard' ? index.getAll(range) : index.count(range);
                request.onsuccess = () => {
                    if (kind === 'guard') {
                        const guards = request.result;
                        total.count += guards.length;
                        total.visibleCount += reconcileRoomRecords(guards).length;
                    } else {
                        total.count += request.result;
                        total.visibleCount += request.result;
                    }
                    if (--remaining === 0) done(total);
                };
            }
        }

        async function manageRoomRecords(room, sceneId, kinds, expected = null) {
            const db = await openDatabase();
            const result = await new Promise((resolve, reject) => {
                const tx = db.transaction(expected===null?['records']:['records','chats','scenes',LocalSyncModule.outbox,LocalSyncModule.tombstones],expected===null?'readonly':'readwrite');
                const cutoff=Date.now();let deletion=null;
                const index = tx.objectStore('records').index('sceneKindTime');
                let counts = { count: 0, visibleCount: 0 };
                let deleted = false;
                tx.onabort = () => reject(tx.error);
                tx.oncomplete = () => {if(deletion){LocalSyncModule.notifyDeleted([deletion]);LocalSyncModule.success();}resolve({ ...counts, deleted });};
                countRoomRecords(index, room, sceneId, kinds, current => {
                    counts = current;
                    if (!expected || counts.count !== expected.count || counts.visibleCount !== expected.visibleCount) return;
                    deleted = true;
                    deletion=LocalSyncModule.queueDeletion(tx,room,sceneId,kinds.length===1&&kinds[0]==='sc'?'sc':'gifts',cutoff);
                },cutoff);
            });
            if (result.deleted) {
                refresh();
                channel?.postMessage(room);
            }
            return result;
        }

        async function decompress(bytes, version) {
            if (version === 3) {
                decodeBrotli ||= createLiveBrotliDecoder();
                const result = decodeBrotli(new Int8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength));
                return new Uint8Array(result.buffer, result.byteOffset, result.byteLength);
            }
            const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'));
            return new Uint8Array(await new Response(stream).arrayBuffer());
        }

        function parseBody(room, body, records) {
            const sceneSignal = body.match(/"cmd"\s*:\s*"(LIVE|PREPARING)(?:["\:])/);
            if (sceneSignal) { LiveArchive.signal(room, sceneSignal[1]); return; }
            if (/"cmd"\s*:\s*"ROOM_CHANGE(?:["\:])/.test(body)) {
                try {
                    const parsed = JSON.parse(body);
                    const nextTitle = String(parsed?.data?.title || '').trim();
                    if (nextTitle) LiveArchive.updateMeta(room, { title: nextTitle }, Date.now());
                } catch { /* ignore */ }
                return;
            }
            if (Config.get('emoteDebug') && /"cmd"\s*:\s*"[^"]*(?:GIFT|GUARD|TOAST|SUPER_CHAT)/i.test(body)) {
                const m = body.match(/"cmd"\s*:\s*"([^"]+)"/);
                if (m) console.log(LOG_PREFIX, '收到直播事件:', m[1]);
            }
            // 从 WS DANMU_MSG 同步提取本房间大航海身份、荣耀等级与粉丝牌，补齐 DOM 缺省字段
            if (/"cmd"\s*:\s*"DANMU_MSG(?:["\:])/.test(body)) {
                try {
                    const parsed = JSON.parse(body);
                    LocalSyncModule.rememberDanmu(room,parsed);
                    const dm = extractDanmuWsBadges(parsed);
                    if (dm) {
                        UserBadgeCache.remember(dm.uid, dm.user, dm, room);
                        ChatStatsModule.resolveGuardFromWs(room, dm);
                    }
                } catch { /* ignore */ }
                return;
            }
            if (!Config.get('liveRecordsEnabled')) return;
            if (!/"cmd"\s*:\s*"(?:SEND_GIFT|SEND_GIFT_V2|COMBO_SEND|SUPER_CHAT_MESSAGE|GUARD_BUY|USER_TOAST_MSG|USER_TOAST_MSG_V2)(?:["\:])/.test(body)) return;
            try {
                const parsed = JSON.parse(body);
                const cmd = String(parsed?.cmd || '').split(':', 1)[0];
                if (cmd === 'SEND_GIFT_V2') {
                    const v2List = extractSendGiftV2Records(room, parsed);
                    for (const rec of v2List) {
                        markWsRecorded(rec);
                        records.push(rec);
                    }
                    return;
                }
                const record = extractRecord(room, parsed);
                if (record) {
                    markWsRecorded(record);
                    records.push(record);
                }
            } catch (error) {
                if (Config.get('emoteDebug')) console.warn(LOG_PREFIX, '礼物、SC或大航海消息解析失败', error);
            }
        }

        async function parsePackets(room, bytes, records, depth = 0, socket = null) {
            if (bytes.byteLength > 8 * 1024 * 1024 || depth > 2) return;
            const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
            for (let offset = 0; offset + 16 <= view.byteLength;) {
                const size = view.getUint32(offset);
                const header = view.getUint16(offset + 4);
                const version = view.getUint16(offset + 6);
                const operation = view.getUint32(offset + 8);
                if (header < 16 || size < header || offset + size > view.byteLength) return;
                const body = bytes.subarray(offset + header, offset + size);
                offset += size;
                if (operation === 8) {
                    let ok = false;
                    try {
                        const parsed = JSON.parse(decoder.decode(body));
                        ok = Boolean(parsed && parsed.code === 0);
                    } catch { ok = false; }
                    LiveArchive.markWsAuth(room, ok, Date.now(), socket);
                    continue;
                }
                if (operation === 3) {
                    LiveArchive.markWsFrame(room, Date.now(), socket);
                    continue;
                }
                if (operation !== 5) continue;
                if (version === 2 || version === 3) {
                    await parsePackets(room, await decompress(body, version), records, depth + 1, socket);
                } else if (version === 0 || version === 1) {
                    LiveArchive.markWsFrame(room, Date.now(), socket);
                    parseBody(room, decoder.decode(body), records);
                }
            }
        }

        async function receive(room, data, socket = null) {
            const records = [];
            try {
                if (typeof data === 'string') { LiveArchive.markWsFrame(room, Date.now(), socket); parseBody(room, data, records); }
                else if (data) {
                    const buffer = typeof data.arrayBuffer === 'function' ? await data.arrayBuffer() : data;
                    await parsePackets(room, new Uint8Array(buffer), records, 0, socket);
                }
            } catch (error) {
                if (!receiveError) {
                    receiveError = '部分直播消息解析失败';
                    console.warn(LOG_PREFIX, receiveError, error);
                    refresh();
                }
            }
            await writeRecords(room, records);
        }

        function parseDomGiftRow(room, row) {
            if (!row || row.nodeType !== 1) return null;
            const rawText = (row.innerText || row.textContent || '').replace(/\s+/g, ' ').trim();
            if (!rawText) return null;

            // 大航海行识别（开通/续费 舰长/提督/总督；先剥离「在主播XXX的直播间」以免错把提示语当用户名）
            const cleanedGuardText = rawText.replace(/在主播[^\s]*?的直播间/g, ' ').replace(/\s+/g, ' ').trim();
            const guardMatch = cleanedGuardText.match(/([^\s:：]+)\s*(?:开通了?|续费了?).*?(舰长|提督|总督)/);
            if (row.matches('.guard-buy, [class*="guard"]') || guardMatch) {
                if (!guardMatch) return null;
                // 若当前房间 WS 已正常连接，大航海均由 USER_TOAST_MSG / GUARD_BUY 精确捕获，跳过 DOM 提示行避免重复
                if (connected.get(room)) return null;
                const roleName = guardMatch[2];
                const guardLevel = roleName === '总督' ? 1 : roleName === '提督' ? 2 : 3;
                const user = (row.getAttribute('data-uname') || row.querySelector('.username, .user-name, .uname')?.textContent || guardMatch[1] || '').trim();
                if (!user || /^在主播|的直播间$/.test(user)) return null;
                const uid = row.getAttribute('data-uid') || '';
                const qtyMatch = rawText.match(/(\d+)\s*个?月/);
                const quantity = qtyMatch ? Math.max(1, Number(qtyMatch[1])) : 1;
                const time = Date.now();
                const bucket = Math.floor(time / 5000);
                return {
                    key: `${room}|guard|dom|${uid || user}|${guardLevel}|${quantity}|${bucket}`,
                    room, kind: 'guard', time, uid, user,
                    text: roleName, guardLevel, quantity, unit: '月',
                    price: null, priceExact: false, coinType: 'gold', source: 'dom', guardCommands:['DOM']
                };
            }

            // 礼物行识别（如：风间早点睡 投喂 盛典门票 共9个 / 祈融 投喂 粉丝团灯牌 共5个）
            const isGiftNode = row.matches('.gift-item, [class*="gift-item"], [class*="gift-msg"]') ||
                /(?:投喂了?|赠送了?)/.test(rawText);
            if (!isGiftNode || row.matches('.danmaku-item[data-danmaku]')) return null;

            const userEl = row.querySelector('.username, .user-name, .uname');
            const giftEl = row.querySelector('.gift-name, .gift-item-name');
            const countEl = row.querySelector('.gift-count, .gift-num, .count');

            let user = (row.getAttribute('data-uname') || userEl?.textContent || '').trim();
            let giftName = (giftEl?.textContent || '').trim();
            let quantity = 1;

            const qtyText = (countEl?.textContent || rawText);
            const qtyMatch = qtyText.match(/(?:共\s*(\d+)\s*个|[×xX*]\s*(\d+))/);
            if (qtyMatch) quantity = Math.max(1, Number(qtyMatch[1] || qtyMatch[2]) || 1);

            if (!user || !giftName) {
                const m = rawText.match(/(?:^|\s)([^\s:：]{1,32})\s*(?:投喂了?|赠送了?)\s*([^\s×xX*共]{1,30})(?:\s*(?:共\s*(\d+)\s*个|[×xX*]\s*(\d+)))?/);
                if (m) {
                    if (!user) user = m[1].trim();
                    if (!giftName) giftName = m[2].trim();
                    if (!qtyMatch && (m[3] || m[4])) quantity = Math.max(1, Number(m[3] || m[4]) || 1);
                }
            }
            if (!user || !giftName) return null;

            const uidAttr = row.getAttribute('data-uid') || row.querySelector('[data-uid]')?.getAttribute('data-uid') || '';
            const hrefUid = row.querySelector('a[href*="space.bilibili.com/"]')?.getAttribute('href')?.match(/space\.bilibili\.com\/(\d+)/)?.[1] || '';
            const badge = UserBadgeCache.resolve(uidAttr || hrefUid, user, extractDomBadges(row), room);
            const uid = uidAttr && uidAttr !== '0' ? uidAttr : hrefUid;
            const time = Date.now();
            const stamp = row.getAttribute('data-timestamp') || Math.floor(time / 2000);
            const catalog = lookupGiftCatalog(0, giftName);
            const coinType = catalog?.coinType || 'silver';
            const price = (catalog && catalog.coinType === 'gold' && catalog.price > 0)
                ? Math.round((catalog.price * quantity) / 10) / 100
                : 0;
            return {
                key: `${room}|gift|dom|${uid || user}|${giftName}|${quantity}|${stamp}`,
                room, kind: 'gift', time, uid, user,
                wealthLevel: badge.wealthLevel,
                medalName: badge.medalName,
                medalLevel: badge.medalLevel,
                medalGuard: badge.medalGuard,
                guardLevel: badge.guardLevel,
                text: giftName, quantity,
                coinType, price, source: 'dom'
            };
        }

        function parseTopGiftBanner(room, container) {
            if (!container || !container.isConnected) return null;
            const rawText = (container.innerText || container.textContent || '').replace(/\s+/g, ' ').trim();
            if (!rawText || rawText.length > 160) return null;
            const m = rawText.match(/([^\s:：]{1,32})\s*(?:投喂了?|赠送了?|送出了?)\s*([^\s×xX*共]{1,30})(?:\s*(?:[×xX*]\s*(\d+)|共\s*(\d+)\s*个))?/);
            if (!m) return null;
            const user = m[1].trim();
            const giftName = m[2].trim();
            const quantity = Math.max(1, Number(m[3] || m[4]) || 1);
            if (!user || !giftName) return null;
            const uidAttr = container.getAttribute('data-uid') || container.querySelector('[data-uid]')?.getAttribute('data-uid') || '';
            const badge = UserBadgeCache.resolve(uidAttr, user, extractDomBadges(container), room);
            const catalog = lookupGiftCatalog(0, giftName);
            const coinType = catalog?.coinType || 'silver';
            const price = (catalog && catalog.coinType === 'gold' && catalog.price > 0)
                ? Math.round((catalog.price * quantity) / 10) / 100
                : 0;
            return {
                room, kind: 'gift', uid: uidAttr === '0' ? '' : uidAttr, user,
                wealthLevel: badge.wealthLevel,
                medalName: badge.medalName,
                medalLevel: badge.medalLevel,
                medalGuard: badge.medalGuard,
                guardLevel: badge.guardLevel,
                text: giftName, quantity, coinType, price
            };
        }

        function commitDomGiftRecord(id, parsed) {
            if (!Config.get('liveRecordsEnabled')) return;
            const isFree = parsed.coinType !== 'gold' || !parsed.price || parsed.price <= 0;
            if (parsed.kind === 'gift' && isFree && Config.get('ignoreFreeGifts')) return;
            if (parsed.kind !== 'guard' && wasRecentlyRecordedByWs(id, parsed.kind, parsed.user, parsed.text)) return;
            const domSig = `${id}|${parsed.kind}|${parsed.uid && parsed.uid !== '0' ? parsed.uid : parsed.user}|${parsed.text}|${parsed.quantity}`;
            const now = Date.now();
            const prev = recentDomSignatures.get(domSig);
            if (prev && now - prev < 6000) return;
            recentDomSignatures.set(domSig, now);
            if (recentDomSignatures.size > 200) {
                for (const [k, t] of recentDomSignatures) if (now - t > 15000) recentDomSignatures.delete(k);
            }
            const record = parsed.key ? parsed : {
                ...parsed,
                key: `${id}|gift|banner|${parsed.user}|${parsed.text}|${parsed.quantity}|${Math.floor(now / 3000)}`,
                time: now,
                source: 'dom'
            };
            void writeRecords(id, [record]);
        }

        function observeDomFallback() {
            if (!isLiveRoomHostFrame()) return;
            const id = getLiveRoomId();
            if (id !== domRoom) {
                domObserver?.disconnect();
                domObserver = null;
                domBannerObserver?.disconnect();
                domBannerObserver = null;
                domListEl = null;
                domBannerEl = null;
                domRoom = id;
                for (const entry of bannerPendingTimers.values()) clearTimeout(entry.timer);
                bannerPendingTimers.clear();
            }
            if (!id) return;
            ensureGiftCatalog(id);

            // 1) 监听聊天列表 #chat-items 中的送礼/上舰行
            const list = document.querySelector('#chat-items, #chat-history-list, .chat-history-list');
            if (list && list !== domListEl) {
                domObserver?.disconnect();
                domListEl = list;
                list.querySelectorAll('.chat-item').forEach(node => domSeenNodes.add(node));

                const handleDomRow = (node) => {
                    if (!Config.get('liveRecordsEnabled') || !node || node.nodeType !== 1) return;
                    const row = node.matches?.('.chat-item') ? node : node.closest?.('.chat-item');
                    if (!row || domSeenNodes.has(row)) return;
                    domSeenNodes.add(row);
                    const parsed = parseDomGiftRow(id, row);
                    if (!parsed) return;
                    setTimeout(() => commitDomGiftRecord(id, parsed), connected.get(id) ? 2500 : 500);
                };

                domObserver = new MutationObserver(mutations => {
                    for (const m of mutations) {
                        for (const added of m.addedNodes) {
                            if (added.nodeType !== 1) continue;
                            handleDomRow(added);
                            added.querySelectorAll?.('.chat-item').forEach(handleDomRow);
                        }
                    }
                });
                domObserver.observe(list, { childList: true, subtree: true });
            }

            // 2) 监听聊天区上方送礼气泡/横幅（如“辉蓝木木 投喂 粉丝团灯牌 ×1”）
            const bannerRoot = document.querySelector('#brush-prompt, #chat-gift-bubble-vm, #penury-gift-msg, .gift-bubble, [class*="gift-bubble"], [class*="brush-prompt"]');
            if (bannerRoot && bannerRoot !== domBannerEl) {
                domBannerObserver?.disconnect();
                domBannerEl = bannerRoot;
                const scheduleBannerCheck = () => {
                    if (!Config.get('liveRecordsEnabled') || getLiveRoomId() !== id) return;
                    const parsed = parseTopGiftBanner(id, bannerRoot);
                    if (!parsed) return;
                    const key = `${parsed.user}|${parsed.text}`;
                    const prev = bannerPendingTimers.get(key);
                    if (prev) clearTimeout(prev.timer);
                    const timer = setTimeout(() => {
                        bannerPendingTimers.delete(key);
                        commitDomGiftRecord(id, parsed);
                    }, connected.get(id) ? 2500 : 750);
                    bannerPendingTimers.set(key, { timer, parsed });
                };
                domBannerObserver = new MutationObserver(scheduleBannerCheck);
                domBannerObserver.observe(bannerRoot, { childList: true, subtree: true, characterData: true });
            }
        }

        function startDomFallback() {
            if (domStarted) return;
            domStarted = true;
            observeDomFallback();
            setInterval(observeDomFallback, 2000);
        }

        function install() {
            if (!IS_LIVE_HOST || typeof pageWin.WebSocket !== 'function') return;
            pageWin.WebSocket = new Proxy(pageWin.WebSocket, {
                construct(Original, args, newTarget) {
                    const socket = Reflect.construct(Original, args, newTarget);
                    const room = getLiveRoomId();
                    let url;
                    try { url = new URL(socket.url); } catch { return socket; }
                    if (!room || url.protocol !== 'wss:' ||
                        !/(?:^|\.)(?:bilibili|bilivideo|biliapi)\.(?:com|net)$/i.test(url.hostname) ||
                        !/\/sub$/i.test(url.pathname.replace(/\/$/, ''))) return socket;

                    socket.addEventListener('open', () => {
                        connected.set(room, (connected.get(room) || 0) + 1);
                        if (room === getLiveRoomId() && !LiveArchive.state(room)) LiveArchive.activate(room);
                        LiveArchive.markListening(room, 'ws', true, socket);
                        ensureGiftCatalog(room);
                        refresh();
                    });
                    socket.addEventListener('close', () => {
                        connected.set(room, Math.max(0, (connected.get(room) || 0) - 1));
                        LiveArchive.markListening(room, 'ws', false, socket);
                        refresh();
                    });
                    socket.addEventListener('message', event => void receive(room, event.data, socket));
                    return socket;
                }
            });
            Config.on(['liveRecordsEnabled', 'ignoreFreeGifts'], () => refresh());
        }

        function normalizeLegacyRecord(item) {
            if (!item) return item;
            const identity = UserBadgeCache.recordIdentity(item);
            const badge = UserBadgeCache.resolve(identity.uid, item.user, item, item.room, false);
            let next = {
                ...item,
                ...identity,
                wealthLevel: badge.wealthLevel,
                medalName: badge.medalName,
                medalLevel: badge.medalLevel,
                medalGuard: badge.medalGuard,
                guardLevel: badge.guardLevel || item.guardLevel || 0
            };
            if (next.kind !== 'gift') return next;
            const currentPrice = Number(next.price);
            const qty = Math.max(1, Number(next.quantity) || 1);
            const baseName = String(next.text || '').split('→')[0].trim();
            const catalog = lookupGiftCatalog(next.giftId || 0, baseName);
            if (catalog && catalog.coinType === 'gold' && catalog.price > 0) {
                const singleYuan = Math.round(catalog.price / 10) / 100;
                const totalYuan = Math.round((catalog.price * qty) / 10) / 100;
                const canScaleLegacy = catalog.byId || (!catalog.ambiguous && (catalog.builtin || !catalog.hasVariants));
                // 修正此前无价或只算了单价（如薯条×10记成0.1元）的旧礼物记录，绝不对同名高价活动礼物误翻倍
                if (!Number.isFinite(currentPrice) || currentPrice <= 0 ||
                    (canScaleLegacy && qty > 1 && Math.abs(currentPrice - singleYuan) < 0.001 && totalYuan > currentPrice)) {
                    next = {
                        ...next,
                        coinType: 'gold',
                        price: totalYuan,
                        bagValued: next.source !== 'dom' && (!Number.isFinite(currentPrice) || currentPrice <= 0),
                        isBlind: next.isBlind || /盲盒/.test(baseName)
                    };
                }
            }
            return next;
        }

        function knownGuardName(record) {
            const user = String(record.user || '').trim();
            return user && user !== '未知用户' ? user : '';
        }

        function compareGuardIdentity(a, b) {
            const aUid = String(a.uid || '');
            const bUid = String(b.uid || '');
            if (aUid && aUid !== '0' && bUid && bUid !== '0') return aUid === bUid ? 2 : -1;
            const aName = knownGuardName(a);
            const bName = knownGuardName(b);
            return aName && bName ? (aName === bName ? 1 : -1) : 0;
        }

        function reconcileRoomRecords(rawList) {
            const usable=rawList.filter(r=>r&&!(r.kind==='guard'&&r.source==='dom'&&!r.price&&/^在主播|的直播间$/.test(String(r.user||''))));
            const output=usable.filter(r=>r.kind!=='guard');
            const guardRows=[], buckets=new Map(), orders=new Map();
            const bucketKey=(row,bucket)=>row.room+'|'+row.guardLevel+'|'+bucket;
            for(const row of usable.filter(r=>r.kind==='guard').sort((a,b)=>a.time-b.time||String(a.key).localeCompare(String(b.key)))){
                const order=GuardMerge.guardOrder(row), orderKey=order?row.room+'|'+order:'';
                const bucket=Math.floor(row.time/GuardMerge.GUARD_WINDOW);
                const nearby=[-1,0,1].flatMap(i=>buckets.get(bucketKey(row,bucket+i))||[]);
                const chosen=orderKey&&orders.get(orderKey)||GuardMerge.guardCandidate(row,nearby);
                if(chosen){
                    const oldBucket=bucketKey(chosen,Math.floor(chosen.time/GuardMerge.GUARD_WINDOW));
                    Object.assign(chosen,GuardMerge.mergeGuard(chosen,row));
                    const newBucket=bucketKey(chosen,Math.floor(chosen.time/GuardMerge.GUARD_WINDOW));
                    if(oldBucket!==newBucket){
                        buckets.set(oldBucket,(buckets.get(oldBucket)||[]).filter(r=>r!==chosen));
                        if(!buckets.has(newBucket))buckets.set(newBucket,[]);
                        buckets.get(newBucket).push(chosen);
                    }
                    if(chosen.orderId)orders.set(chosen.room+'|'+chosen.orderId,chosen);
                }else{
                    const fresh=GuardMerge.mergeGuard(null,row);
                    guardRows.push(fresh);
                    const key=bucketKey(fresh,bucket);
                    if(!buckets.has(key))buckets.set(key,[]);
                    buckets.get(key).push(fresh);
                    if(orderKey)orders.set(orderKey,fresh);
                }
            }
            return output.concat(guardRows);
        }

        function cleanAndDedupeRoomRecords(rawList) {
            return reconcileRoomRecords(rawList).map(normalizeLegacyRecord);
        }

        return {
            install,
            startDomFallback,
            readPage,
            readSceneRecords,
            exportRecordsCsv,
            manageRoomRecords,
            refreshDeleted:refresh,
            readUserRecords,
            status: room => ({
                revision,
                storageError,
                receiveError,
                enabled: Config.get('liveRecordsEnabled'),
                receiving: Boolean(connected.get(room)),
                domListening: Boolean(domListEl && domListEl.isConnected && domRoom === room)
            })
        };
    })();

    LiveRecordsModule.install();

    // =========================================================================
    // 7. 模块五：红包与抽奖活动提醒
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
    // 8. 统一 B站粉蓝毛玻璃 Shadow DOM 控制面板（v1.2.0 视觉重塑版）
    // =========================================================================
    const PANEL_CSS = `
.desktop-sync { margin: 6px 10px; padding: 8px 10px; font-size: 12px; border: 1px solid var(--border); border-radius: 12px; background: var(--card); backdrop-filter: blur(12px); }
.desktop-sync summary { display:flex; align-items:center; gap:6px; cursor:pointer; font-weight:700; list-style:none; }
.desktop-sync summary::before { content:"›"; color:var(--blue); font-size:16px; }
.desktop-sync[open] summary::before { transform:rotate(90deg); }
.desktop-sync summary .status-pill { margin-left:auto; }
.desktop-sync .status-pill::before { content:""; display:inline-block; width:6px; height:6px; border-radius:50%; background:currentColor; }
.desktop-sync .status-pill.ok::before { animation:sync-pulse 2s infinite; }
@keyframes sync-pulse { 50%{opacity:.45;box-shadow:0 0 0 3px var(--ok-soft);} }
.desktop-sync .btn-primary { color:#17142a; }
.desktop-sync .card-sub { margin-top:8px; color:var(--text-2); overflow-wrap:anywhere; }
.desktop-sync-stats { margin-top:5px; font-size:11px; color:var(--text-2); opacity:.92; }
.desktop-sync-err { margin-top:4px; padding:4px 7px; border-radius:8px; font-size:11px; color:#d97706; background:rgba(217,119,6,.12); overflow-wrap:anywhere; }
.blt-user-inline { display: inline-flex; align-items: center; gap: 4px; max-width: 100%; }
.blt-desktop-viewer-btn { padding: 0 5px; border-radius: 4px; border: 1px solid rgba(56,124,220,.35); background: rgba(56,124,220,.1); color: #387cdc; font-size: 10px; line-height: 1.5; cursor: pointer; flex-shrink: 0; }
.blt-desktop-viewer-btn:hover { background: rgba(56,124,220,.2); }
.desktop-sync-actions { display:flex; flex-wrap:wrap; gap:6px; margin:8px 0; }
.desktop-sync progress { width:100%; height:6px; border:0; border-radius:9px; overflow:hidden; background:var(--glass-strong); }
.desktop-sync progress::-webkit-progress-bar { background:var(--glass-strong); }
.desktop-sync progress::-webkit-progress-value { background:linear-gradient(90deg,var(--pink),var(--blue)); }

:host {
    all: initial;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
    font-size: 13px;
    line-height: 1.45;
    color: var(--text);
    -webkit-font-smoothing: antialiased;
}
*, *::before, *::after { box-sizing: border-box; }
[hidden] { display: none !important; }
button, input, textarea, select { font: inherit; color: inherit; }

/* ---- Light Theme ---- */
.wrap {
    --pink: #FB7299;
    --pink-hover: #FC8BAB;
    --pink-soft: rgba(251, 114, 153, 0.13);
    --blue: #00AEEC;
    --blue-hover: #23C0F7;
    --blue-soft: rgba(0, 174, 236, 0.13);
    --purple: #8B5CF6;
    --purple-soft: rgba(139, 92, 246, 0.13);
    --gold: #D97706;
    --gold-soft: rgba(245, 158, 11, 0.15);
    --grad: linear-gradient(135deg, #FB7299 0%, #00AEEC 100%);
    --grad-soft: linear-gradient(135deg, rgba(251, 114, 153, 0.11) 0%, rgba(0, 174, 236, 0.11) 100%);
    --ok: #10B981;
    --ok-soft: rgba(16, 185, 129, 0.14);
    --warn: #F59E0B;
    --warn-soft: rgba(245, 158, 11, 0.14);
    --danger: #EF4444;
    --danger-soft: rgba(239, 68, 68, 0.13);

    --glass: rgba(252, 253, 255, 0.86);
    --glass-strong: rgba(255, 255, 255, 0.96);
    --card: rgba(255, 255, 255, 0.74);
    --card-hover: rgba(255, 255, 255, 0.94);
    --input-bg: rgba(241, 244, 249, 0.85);
    --border: rgba(24, 25, 28, 0.08);
    --border-accent: rgba(251, 114, 153, 0.30);
    --specular: rgba(255, 255, 255, 0.72);
    --text: #18191C;
    --text-2: #50565E;
    --text-3: #8A9099;
    --shadow: 0 22px 54px rgba(20, 24, 38, 0.18), 0 4px 14px rgba(251, 114, 153, 0.10);
    --capsule-shadow: 0 10px 26px rgba(20, 24, 38, 0.16), 0 0 0 1px rgba(251, 114, 153, 0.24);
    --track: rgba(24, 25, 28, 0.09);
    --scroll: rgba(24, 25, 28, 0.18);
}

/* ---- Dark Theme ---- */
.wrap[data-theme="dark"] {
    --pink: #FF7DA3;
    --pink-hover: #FF94B4;
    --pink-soft: rgba(255, 125, 163, 0.17);
    --blue: #29BDF5;
    --blue-hover: #53CCF8;
    --blue-soft: rgba(41, 189, 245, 0.17);
    --purple: #A78BFA;
    --purple-soft: rgba(167, 139, 250, 0.18);
    --gold: #FBBF24;
    --gold-soft: rgba(251, 191, 36, 0.16);
    --grad: linear-gradient(135deg, #FB7299 0%, #00AEEC 100%);
    --grad-soft: linear-gradient(135deg, rgba(251, 114, 153, 0.18) 0%, rgba(0, 174, 236, 0.18) 100%);
    --ok: #34D399;
    --ok-soft: rgba(52, 211, 153, 0.17);
    --warn: #FBBF24;
    --warn-soft: rgba(251, 191, 36, 0.17);
    --danger: #F87171;
    --danger-soft: rgba(248, 113, 113, 0.17);

    --glass: rgba(20, 22, 29, 0.86);
    --glass-strong: rgba(31, 35, 45, 0.96);
    --card: rgba(35, 39, 50, 0.72);
    --card-hover: rgba(47, 52, 66, 0.90);
    --input-bg: rgba(15, 17, 23, 0.74);
    --border: rgba(255, 255, 255, 0.09);
    --border-accent: rgba(255, 125, 163, 0.34);
    --specular: rgba(255, 255, 255, 0.10);
    --text: #F2F4F7;
    --text-2: #B2B8C4;
    --text-3: #7A8190;
    --shadow: 0 26px 64px rgba(0, 0, 0, 0.60), 0 0 0 1px rgba(255, 255, 255, 0.07);
    --capsule-shadow: 0 12px 30px rgba(0, 0, 0, 0.50), 0 0 0 1px rgba(255, 125, 163, 0.30);
    --track: rgba(255, 255, 255, 0.13);
    --scroll: rgba(255, 255, 255, 0.22);
}

.tabular { font-variant-numeric: tabular-nums; }

/* ---- 悬浮胶囊 ---- */
#capsule {
    position: fixed;
    display: inline-flex;
    align-items: center;
    gap: 8px;
    height: 40px;
    padding: 0 14px 0 9px;
    border-radius: 999px;
    border: 1px solid var(--border-accent);
    background: var(--glass);
    backdrop-filter: blur(20px) saturate(190%);
    -webkit-backdrop-filter: blur(20px) saturate(190%);
    box-shadow: var(--capsule-shadow), inset 0 1px 0 var(--specular);
    color: var(--text);
    cursor: grab;
    user-select: none;
    touch-action: none;
    transition: transform 0.18s cubic-bezier(0.2, 0.8, 0.2, 1), box-shadow 0.2s ease, border-color 0.2s ease;
    z-index: 2;
}
#capsule:hover {
    transform: translateY(-2px);
    border-color: var(--pink);
    box-shadow: 0 14px 30px rgba(251, 114, 153, 0.24), 0 0 0 1px var(--pink), inset 0 1px 0 var(--specular);
}
#capsule.dragging {
    cursor: grabbing;
    transform: scale(1.04);
    transition: none;
}
#capsule[hidden] { display: none !important; }

.cap-logo {
    width: 25px;
    height: 25px;
    border-radius: 50%;
    background: var(--grad);
    color: #fff;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    box-shadow: 0 3px 10px rgba(251, 114, 153, 0.36);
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
    font-weight: 700;
    letter-spacing: 0.01em;
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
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
    width: min(436px, 95vw);
    max-height: min(660px, 86vh);
    min-width: 340px;
    min-height: 360px;
    display: flex;
    flex-direction: column;
    border-radius: 22px;
    border: 1px solid var(--border);
    background: var(--glass);
    backdrop-filter: blur(26px) saturate(195%);
    -webkit-backdrop-filter: blur(26px) saturate(195%);
    box-shadow: var(--shadow), inset 0 1px 0 var(--specular);
    color: var(--text);
    overflow: hidden;
    z-index: 3;
    animation: panel-in 0.22s cubic-bezier(0.2, 0.9, 0.2, 1);
}
#panel.resized {
    max-height: none;
}
#panel.resizing {
    user-select: none;
    transition: none;
}
#panel.resized .rank-list,
#panel.resized .records-scroll {
    max-height: none;
}
#panel.resized .feed {
    max-height: 260px;
}

/* 8 方向边缘与四角拉伸手柄 */
.rz-handle {
    position: absolute;
    z-index: 12;
    touch-action: none;
}
.rz-n { top: 0; left: 12px; right: 12px; height: 6px; cursor: ns-resize; }
.rz-s { bottom: 0; left: 12px; right: 12px; height: 6px; cursor: ns-resize; }
.rz-e { right: 0; top: 12px; bottom: 12px; width: 6px; cursor: ew-resize; }
.rz-w { left: 0; top: 12px; bottom: 12px; width: 6px; cursor: ew-resize; }
.rz-nw { top: 0; left: 0; width: 14px; height: 14px; cursor: nwse-resize; }
.rz-ne { top: 0; right: 0; width: 14px; height: 14px; cursor: nesw-resize; }
.rz-sw { bottom: 0; left: 0; width: 14px; height: 14px; cursor: nesw-resize; }
.rz-se { bottom: 0; right: 0; width: 16px; height: 16px; cursor: nwse-resize; }
.rz-se::after {
    content: "";
    position: absolute;
    right: 5px;
    bottom: 5px;
    width: 7px;
    height: 7px;
    border-right: 2px solid var(--text-3);
    border-bottom: 2px solid var(--text-3);
    border-bottom-right-radius: 2px;
    opacity: 0.45;
    transition: opacity 0.15s ease, border-color 0.15s ease;
}
.rz-se:hover::after {
    opacity: 1;
    border-color: var(--pink);
}
#panel[hidden] { display: none !important; }
@keyframes panel-in {
    from { opacity: 0; }
    to { opacity: 1; }
}

.panel-accent-bar {
    height: 3px;
    width: 100%;
    background: var(--grad);
    flex-shrink: 0;
}

/* Header with subtle ambient glow */
.panel-header {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 13px 15px 11px;
    border-bottom: 1px solid var(--border);
    background:
        radial-gradient(circle at 12% 0%, rgba(251, 114, 153, 0.16), transparent 52%),
        radial-gradient(circle at 88% 0%, rgba(0, 174, 236, 0.15), transparent 52%);
    flex-shrink: 0;
    cursor: grab;
    user-select: none;
    touch-action: none;
}
.panel-header:active { cursor: grabbing; }
#panel.dragging {
    transition: none !important;
    user-select: none;
}
#panel.dock-has-left {
    border-top-left-radius: 0;
    border-bottom-left-radius: 0;
}
#panel.dock-has-right {
    border-top-right-radius: 0;
    border-bottom-right-radius: 0;
}
.brand {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
}
.brand-icon {
    width: 32px;
    height: 32px;
    border-radius: 11px;
    background: var(--grad);
    color: #fff;
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    box-shadow: 0 5px 14px rgba(251, 114, 153, 0.34);
}
.brand-meta { min-width: 0; }
.brand-title {
    font-size: 14.5px;
    font-weight: 800;
    margin: 0;
    display: flex;
    align-items: center;
    gap: 7px;
    letter-spacing: -0.01em;
}
.room-chip {
    font-size: 11px;
    font-weight: 700;
    padding: 1px 8px;
    border-radius: 999px;
    background: var(--blue-soft);
    color: var(--blue);
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
}
.brand-sub {
    font-size: 11.5px;
    color: var(--text-3);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    margin-top: 1px;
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
    border-radius: 10px;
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
    transform: translateY(-1px);
}

/* 6-Tab Icon + Label Navigation Bar */
.tab-bar {
    display: grid;
    grid-template-columns: repeat(6, minmax(0, 1fr));
    gap: 4px;
    padding: 8px 10px;
    border-bottom: 1px solid var(--border);
    background: var(--grad-soft);
    flex-shrink: 0;
}
.tab-bar.single {
    grid-template-columns: 1fr;
}
.tab-btn {
    position: relative;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 3px;
    padding: 6px 4px 5px;
    border: 1px solid transparent;
    border-radius: 12px;
    background: transparent;
    color: var(--text-2);
    font-size: 11.5px;
    font-weight: 600;
    cursor: pointer;
    transition: all 0.18s cubic-bezier(0.2, 0.8, 0.2, 1);
    white-space: nowrap;
}
.tab-bar.single .tab-btn {
    flex-direction: row;
    gap: 6px;
    padding: 7px 10px;
    font-size: 12.5px;
}
.tab-btn:hover {
    color: var(--text);
    background: var(--card);
}
.tab-btn.active {
    background: var(--glass-strong);
    color: var(--pink);
    border-color: var(--border-accent);
    box-shadow: 0 4px 12px rgba(251, 114, 153, 0.16);
}
.tab-btn svg { opacity: 0.82; transition: transform 0.18s ease, opacity 0.18s ease; }
.tab-btn.active svg { opacity: 1; transform: scale(1.06); }

.tab-pill {
    position: absolute;
    top: 3px;
    right: 6px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 16px;
    height: 16px;
    padding: 0 4px;
    border-radius: 999px;
    background: var(--pink);
    color: #fff;
    font-size: 10px;
    font-weight: 800;
    line-height: 1;
    box-shadow: 0 2px 6px rgba(251, 114, 153, 0.45);
}
.tab-pill[hidden] { display: none !important; }

/* Toast Banner */
#toast {
    margin: 9px 12px 0;
    padding: 8px 12px;
    border-radius: 11px;
    font-size: 12px;
    font-weight: 600;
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
    border-radius: 15px;
    padding: 12px 13px;
    display: flex;
    flex-direction: column;
    gap: 9px;
    box-shadow: inset 0 1px 0 var(--specular);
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
    padding: 2px 9px;
    border-radius: 999px;
    font-size: 11px;
    font-weight: 700;
    background: var(--track);
    color: var(--text-2);
    white-space: nowrap;
}
.status-pill.ok { background: var(--ok-soft); color: var(--ok); }
.status-pill.pink { background: var(--pink-soft); color: var(--pink); }
.status-pill.blue { background: var(--blue-soft); color: var(--blue); }
.status-pill.warn { background: var(--warn-soft); color: var(--warn); }
.status-pill.live-dot::before {
    content: "";
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: currentColor;
}

/* Like Progress Hero */
.progress-wrap {
    display: flex;
    flex-direction: column;
    gap: 6px;
}
.progress-numbers {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
}
.big-num-group {
    display: flex;
    align-items: baseline;
    gap: 4px;
    font-variant-numeric: tabular-nums;
}
.big-num {
    font-size: 26px;
    font-weight: 800;
    background: var(--grad);
    -webkit-background-clip: text;
    -webkit-text-fill-color: transparent;
    line-height: 1.05;
}
.big-denom {
    font-size: 12.5px;
    color: var(--text-3);
    font-weight: 600;
}
.pct-chip {
    font-size: 11px;
    font-weight: 700;
    padding: 1px 6px;
    border-radius: 6px;
    background: var(--pink-soft);
    color: var(--pink);
    margin-left: 4px;
}
.progress-track {
    width: 100%;
    height: 8px;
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
    position: relative;
}
.progress-fill.active::after {
    content: "";
    position: absolute;
    inset: 0;
    background: linear-gradient(90deg, transparent, rgba(255,255,255,0.42), transparent);
    animation: sheen 2.2s infinite;
}
@keyframes sheen {
    0% { transform: translateX(-100%); }
    100% { transform: translateX(100%); }
}

/* Buttons */
.btn-row {
    display: flex;
    gap: 7px;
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
    opacity: 0.45;
    cursor: not-allowed;
}
.btn-primary {
    border: 0;
    background: var(--grad);
    color: #fff;
    box-shadow: 0 4px 14px rgba(251, 114, 153, 0.30);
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
.btn-danger {
    border-color: rgba(239, 68, 68, 0.28);
    background: var(--danger-soft);
    color: var(--danger);
}
.btn-danger:hover:not(:disabled) {
    background: var(--danger);
    color: #fff;
}
.btn-sm {
    height: 28px;
    padding: 0 10px;
    font-size: 11.5px;
    border-radius: 9px;
    flex: 0 0 auto;
}

/* Segmented Filter Pills (礼物/大航海 & 时间区段筛选) */
.seg-bar {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 4px;
    padding: 3px;
    border-radius: 11px;
    background: var(--input-bg);
    border: 1px solid var(--border);
}
.seg-bar.two {
    grid-template-columns: repeat(2, minmax(0, 1fr));
}
.seg-bar.five {
    grid-template-columns: repeat(5, minmax(0, 1fr));
}
.seg-btn {
    height: 27px;
    padding: 0 4px;
    border: 0;
    border-radius: 8px;
    background: transparent;
    color: var(--text-2);
    font-size: 11.5px;
    font-weight: 600;
    cursor: pointer;
    transition: all 0.16s ease;
    white-space: nowrap;
}
.seg-btn:hover { color: var(--text); }
.seg-btn.active {
    background: var(--glass-strong);
    color: var(--pink);
    box-shadow: 0 2px 7px rgba(0, 0, 0, 0.08);
}

/* Filter Toolbars & Quick Chips */
.filter-row {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 7px;
}
.chip-row {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
}
.chip-btn {
    height: 24px;
    padding: 0 8px;
    border-radius: 999px;
    border: 1px solid var(--border);
    background: var(--input-bg);
    color: var(--text-2);
    font-size: 11px;
    font-weight: 600;
    cursor: pointer;
    transition: all 0.15s ease;
    font-variant-numeric: tabular-nums;
}
.chip-btn:hover { border-color: var(--border-accent); color: var(--text); }
.chip-btn.active {
    background: var(--pink-soft);
    border-color: var(--border-accent);
    color: var(--pink);
}
.custom-range-row {
    display: flex;
    align-items: center;
    gap: 7px;
    font-size: 12px;
    color: var(--text-2);
}
.custom-range-row[hidden] { display: none !important; }
.custom-range-row .input { width: 82px; padding: 4px 8px; }
.summary-strip {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px;
    padding: 9px 12px;
    border-radius: 12px;
    background: var(--grad-soft);
    border: 1px solid var(--border);
    font-size: 12px;
    font-weight: 600;
    color: var(--text-2);
    font-variant-numeric: tabular-nums;
}
.summary-money {
    color: var(--pink);
    font-size: 16.5px;
    font-weight: 800;
    letter-spacing: -0.02em;
    line-height: 1.1;
    text-shadow: 0 0 14px rgba(251, 114, 153, 0.24);
}
.pager-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
}
.pager-info {
    font-size: 11.5px;
    font-weight: 700;
    color: var(--text-2);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
}

/* Settings Rows & Switch */
.setting-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 3px 0;
}
.setting-row[hidden] { display: none !important; }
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
    box-shadow: 0 1px 4px rgba(0, 0, 0, 0.24);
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
    border-radius: 10px;
    background: var(--input-bg);
    color: var(--text);
    padding: 6px 9px;
    font-size: 12.5px;
    outline: none;
    transition: border-color 0.16s ease, box-shadow 0.16s ease;
}
.input:focus, textarea.input:focus {
    border-color: var(--blue);
    box-shadow: 0 0 0 3px var(--blue-soft);
}
textarea.input { resize: vertical; min-height: 62px; }

/* KPI Grid */
.kpi-grid {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 7px;
}
.kpi-grid.quad {
    grid-template-columns: repeat(2, minmax(0, 1fr));
}
.kpi {
    background: var(--input-bg);
    border: 1px solid var(--border);
    border-radius: 12px;
    padding: 9px 10px;
    display: flex;
    flex-direction: column;
    gap: 2px;
}
.kpi-val {
    font-size: 18px;
    font-weight: 800;
    color: var(--text);
    line-height: 1.15;
    font-variant-numeric: tabular-nums;
}
.kpi-val.pink { color: var(--pink); }
.kpi-val.blue { color: var(--blue); }
.kpi-val.ok { color: var(--ok); }
.kpi-val.purple { color: var(--purple); }
.kpi-lbl {
    font-size: 11px;
    color: var(--text-3);
}

/* 10-Min Bar Chart */
.chart-box {
    background: var(--input-bg);
    border: 1px solid var(--border);
    border-radius: 12px;
    padding: 8px 8px 6px;
}
.bars {
    display: grid;
    grid-template-columns: repeat(10, minmax(0, 1fr));
    gap: 4px;
    background-image: linear-gradient(to bottom, var(--border) 1px, transparent 1px);
    background-size: 100% 24px;
}
.bar-col {
    position: relative;
    height: 52px;
    margin-top: 15px;
}
.bar-fill {
    position: absolute;
    bottom: 0;
    width: 100%;
    height: var(--bar-height);
    border-radius: 5px 5px 2px 2px;
    background: linear-gradient(180deg, #00AEEC 0%, #FB7299 100%);
    opacity: 0.80;
    transition: height 0.25s ease, opacity 0.15s ease;
}
.bar-col:last-child .bar-fill {
    opacity: 1;
    box-shadow: 0 0 10px rgba(251, 114, 153, 0.35);
}
.bar-col:hover .bar-fill { opacity: 1; }
.bar-value {
    position: absolute;
    bottom: calc(var(--bar-height) + 2px);
    width: 100%;
    color: var(--text-2);
    text-align: center;
    font-size: 10px;
    font-weight: 600;
    line-height: 13px;
    font-variant-numeric: tabular-nums;
}
.bar-axis {
    display: flex;
    justify-content: space-between;
    padding: 5px 1px 0;
    color: var(--text-3);
    font-size: 10.5px;
}

/* Emoji & Word Rank Lists */
.rank-list {
    display: flex;
    flex-direction: column;
    gap: 5px;
    max-height: 265px;
    overflow-y: auto;
    padding-right: 2px;
}
.rank-list::-webkit-scrollbar { width: 4px; }
.rank-list::-webkit-scrollbar-thumb { background: var(--scroll); border-radius: 999px; }
.rank-item {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 9px;
    border-radius: 10px;
    background: var(--input-bg);
    border: 1px solid var(--border);
    font-size: 12px;
    overflow: hidden;
    flex-shrink: 0;
}
.rank-item.clickable {
    cursor: pointer;
    transition: border-color 0.15s ease, transform 0.12s ease;
}
.rank-item.clickable:hover {
    border-color: var(--border-accent);
    transform: translateX(1px);
}
.rank-meter {
    position: absolute;
    left: 0;
    top: 0;
    bottom: 0;
    background: var(--grad-soft);
    pointer-events: none;
    transition: width 0.3s ease;
}
.rank-left {
    position: relative;
    display: flex;
    align-items: center;
    gap: 7px;
    min-width: 0;
}
.rank-idx {
    width: 20px;
    height: 20px;
    border-radius: 7px;
    background: var(--track);
    color: var(--text-2);
    font-size: 11px;
    font-weight: 800;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
}
.rank-idx.top1 { background: linear-gradient(135deg, #F59E0B, #FBBF24); color: #fff; }
.rank-idx.top2 { background: linear-gradient(135deg, #FB7299, #FF9BB8); color: #fff; }
.rank-idx.top3 { background: linear-gradient(135deg, #00AEEC, #4CC8F7); color: #fff; }

.rank-img-wrap {
    width: 32px;
    height: 32px;
    border-radius: 8px;
    background: var(--card);
    border: 1px solid var(--border);
    padding: 2px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
}
.rank-image {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: contain;
}
.rank-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-weight: 600;
}
.rank-tag {
    font-size: 10.5px;
    font-weight: 600;
    padding: 1px 6px;
    border-radius: 999px;
    background: var(--blue-soft);
    color: var(--blue);
    flex-shrink: 0;
}
.rank-tag[data-type="充电"] { background: var(--pink-soft); color: var(--pink); }
.rank-tag[data-type="粉丝团"] { background: var(--purple-soft); color: var(--purple); }
.rank-tag[data-type="通用"] { background: var(--track); color: var(--text-2); }
.rank-cnt {
    position: relative;
    font-weight: 700;
    color: var(--text);
    flex-shrink: 0;
    font-variant-numeric: tabular-nums;
}

/* Recent Danmaku Feed */
.feed {
    display: flex;
    flex-direction: column;
    gap: 5px;
    max-height: 160px;
    overflow-y: auto;
}
.feed::-webkit-scrollbar { width: 4px; }
.feed::-webkit-scrollbar-thumb { background: var(--scroll); border-radius: 999px; }
.feed-line {
    padding: 6px 9px;
    border-radius: 9px;
    background: var(--input-bg);
    border: 1px solid var(--border);
    border-left: 3px solid transparent;
    font-size: 12px;
    overflow-wrap: anywhere;
    transition: border-color 0.15s ease, background 0.15s ease;
}
/* B站官方大航海整框分色：舰长蓝 / 提督紫 / 总督红金 */
.feed-line.guard-3 {
    border-color: rgba(0, 174, 236, 0.34);
    border-left-color: #00AEEC;
    background: linear-gradient(135deg, rgba(0, 174, 236, 0.16), rgba(59, 158, 255, 0.06));
}
.feed-line.guard-2 {
    border-color: rgba(160, 104, 241, 0.42);
    border-left-color: #A068F1;
    background: linear-gradient(135deg, rgba(160, 104, 241, 0.20), rgba(217, 107, 224, 0.08));
}
.feed-line.guard-1 {
    border-color: rgba(245, 158, 11, 0.54);
    border-left-color: #EF4444;
    background: linear-gradient(135deg, rgba(239, 68, 68, 0.22), rgba(245, 158, 11, 0.15));
    box-shadow: 0 2px 10px rgba(239, 68, 68, 0.14);
}
[data-theme="light"] .feed-line.guard-3 {
    border-color: rgba(0, 161, 214, 0.36);
    background: linear-gradient(135deg, rgba(224, 243, 255, 0.92), rgba(238, 248, 255, 0.85));
}
[data-theme="light"] .feed-line.guard-2 {
    border-color: rgba(155, 89, 255, 0.40);
    background: linear-gradient(135deg, rgba(243, 232, 255, 0.94), rgba(250, 240, 255, 0.88));
}
[data-theme="light"] .feed-line.guard-1 {
    border-color: rgba(239, 68, 68, 0.44);
    background: linear-gradient(135deg, rgba(254, 235, 235, 0.96), rgba(254, 243, 199, 0.90));
}
.guard-role {
    display: inline-flex;
    align-items: center;
    height: 17px;
    padding: 0 5px;
    border-radius: 5px;
    font-size: 10px;
    font-weight: 800;
    line-height: 1;
    color: #fff;
    margin-right: 4px;
    vertical-align: -2px;
    flex-shrink: 0;
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.14);
}
.guard-role.g3 { background: linear-gradient(135deg, #27B6F5, #0088CC); }
.guard-role.g2 { background: linear-gradient(135deg, #A855F7, #7C3AED); }
.guard-role.g1 { background: linear-gradient(135deg, #DC2626 0%, #F59E0B 100%); }
.feed-line.guard-3 .feed-user { color: #38BDF8; }
.feed-line.guard-2 .feed-user { color: #C084FC; }
.feed-line.guard-1 .feed-user { color: #FBBF24; }
[data-theme="light"] .feed-line.guard-3 .feed-user { color: #0284C7; }
[data-theme="light"] .feed-line.guard-2 .feed-user { color: #7C3AED; }
[data-theme="light"] .feed-line.guard-1 .feed-user { color: #DC2626; }
.feed-time { color: var(--text-3); font-size: 11px; margin-right: 5px; font-variant-numeric: tabular-nums; }
.feed-user { color: var(--blue); font-weight: 600; margin-right: 4px; }
.feed-uid {
    display: inline-block;
    font-size: 10px;
    font-weight: 600;
    color: var(--text-3);
    padding: 0 4px;
    border-radius: 4px;
    background: var(--card);
    border: 1px solid var(--border);
    margin-right: 4px;
    vertical-align: 1px;
    font-variant-numeric: tabular-nums;
}

/* Independent & Dockable Sub-Windows (实时弹幕流 / 实时礼物 / 实时SC / 专属分词表) */
.dock-subwin,
#danmaku-win,
#gift-win,
#sc-win {
    position: fixed;
    width: 390px;
    height: 540px;
    min-width: 300px;
    min-height: 240px;
    max-width: calc(100vw - 16px);
    max-height: calc(100vh - 16px);
    display: flex;
    flex-direction: column;
    border-radius: 18px;
    border: 1px solid var(--border);
    background: var(--glass);
    backdrop-filter: blur(24px) saturate(185%);
    -webkit-backdrop-filter: blur(24px) saturate(185%);
    box-shadow: var(--shadow), inset 0 1px 0 var(--specular);
    color: var(--text);
    pointer-events: auto;
    overflow: hidden;
    z-index: 3;
    animation: popIn 0.18s cubic-bezier(0.2, 0.85, 0.25, 1);
}
.dock-subwin[hidden],
#danmaku-win[hidden],
#gift-win[hidden],
#sc-win[hidden] { display: none !important; }
.dock-subwin.dragging,
.dock-subwin.resizing,
#danmaku-win.dragging,
#danmaku-win.resizing {
    transition: none !important;
    user-select: none;
}
.dock-subwin.is-docked {
    animation: none !important;
    border-radius: 0 !important;
    min-width: 260px !important;
    min-height: 170px !important;
    box-shadow: var(--shadow);
}
.dock-subwin.is-docked .rz-handle { display: none; }
.dock-subwin.is-docked.dock-outer-left .rz-w { display: block; }
.dock-subwin.is-docked.dock-outer-right .rz-e { display: block; }
.dock-subwin.is-docked.dock-tl { border-top-left-radius: 22px !important; }
.dock-subwin.is-docked.dock-bl { border-bottom-left-radius: 22px !important; }
.dock-subwin.is-docked.dock-tr { border-top-right-radius: 22px !important; }
.dock-subwin.is-docked.dock-br { border-bottom-right-radius: 22px !important; }
.dock-toggle-btn.is-docked-btn {
    color: var(--blue);
    border-color: rgba(0, 174, 236, 0.42);
    background: var(--blue-soft);
}
#dock-preview {
    position: fixed;
    pointer-events: none;
    z-index: 9999;
    border-radius: 16px;
    border: 2px dashed var(--pink);
    background: linear-gradient(135deg, rgba(251, 114, 153, 0.20), rgba(0, 174, 236, 0.20));
    backdrop-filter: blur(6px);
    -webkit-backdrop-filter: blur(6px);
    box-shadow: 0 0 0 3px rgba(251, 114, 153, 0.14), inset 0 0 24px rgba(0, 174, 236, 0.16);
    display: flex;
    align-items: center;
    justify-content: center;
    transition: left 0.08s ease, top 0.08s ease, width 0.08s ease, height 0.08s ease;
}
#dock-preview[hidden] { display: none !important; }
.dock-preview-badge {
    padding: 6px 13px;
    border-radius: 999px;
    background: var(--glass);
    border: 1px solid var(--border-accent);
    color: var(--text);
    font-size: 12px;
    font-weight: 800;
    box-shadow: 0 6px 18px rgba(0, 0, 0, 0.24);
    white-space: nowrap;
}
.rec-win-filters {
    display: flex;
    flex-direction: column;
    gap: 6px;
    flex-shrink: 0;
}
.rec-win-filters-inner {
    display: flex;
    flex-direction: column;
    gap: 6px;
}
.rec-win-filters-inner[hidden] { display: none !important; }
.dock-filter-btn.active {
    color: var(--pink);
    border-color: var(--border-accent);
    background: var(--pink-soft);
}
.rec-win-feed {
    flex: 1 1 auto;
    min-height: 0;
    display: flex;
    flex-direction: column;
    gap: 7px;
    overflow-y: auto;
    padding-right: 3px;
}
.rec-win-feed::-webkit-scrollbar { width: 5px; }
.rec-win-feed::-webkit-scrollbar-thumb { background: var(--scroll); border-radius: 999px; }
.rec-overview-kpis {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
}
.rec-overview-box {
    padding: 9px 11px;
    border-radius: 12px;
    background: var(--input-bg);
    border: 1px solid var(--border);
    display: flex;
    flex-direction: column;
    gap: 2px;
}
.rec-overview-val {
    font-size: 18px;
    font-weight: 800;
    color: var(--text);
    font-variant-numeric: tabular-nums;
    line-height: 1.15;
}
.rec-overview-val.money {
    color: var(--pink);
    text-shadow: 0 0 12px rgba(251, 114, 153, 0.22);
}
.rec-overview-lbl {
    font-size: 11px;
    color: var(--text-3);
}
.dm-win-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 10px 12px;
    background: var(--grad-soft);
    border-bottom: 1px solid var(--border);
    cursor: grab;
    user-select: none;
    touch-action: none;
    flex-shrink: 0;
}
.dm-win-head:active { cursor: grabbing; }
.dm-win-title-group {
    display: flex;
    align-items: center;
    gap: 7px;
    min-width: 0;
}
.dm-win-title {
    font-size: 13.5px;
    font-weight: 800;
    color: var(--text);
    white-space: nowrap;
}
.dm-win-controls {
    display: flex;
    align-items: center;
    gap: 5px;
    flex-shrink: 0;
}
.dm-win-body {
    flex: 1 1 auto;
    min-height: 0;
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 10px 12px 12px;
}
.dm-search-row {
    display: flex;
    align-items: center;
    gap: 6px;
}
.dm-search-row .input { flex: 1 1 auto; min-width: 0; }
.dm-new-banner {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    padding: 5px 10px;
    border-radius: 9px;
    border: 1px solid var(--border-accent);
    background: var(--pink-soft);
    color: var(--pink);
    font-size: 11.5px;
    font-weight: 700;
    cursor: pointer;
    flex-shrink: 0;
}
.dm-new-banner[hidden] { display: none !important; }
.dm-win-feed {
    flex: 1 1 auto;
    min-height: 0;
    display: flex;
    flex-direction: column;
    gap: 5px;
    overflow-y: auto;
    padding-right: 3px;
}
.dm-win-feed::-webkit-scrollbar { width: 5px; }
.dm-win-feed::-webkit-scrollbar-thumb { background: var(--scroll); border-radius: 999px; }
.dm-win-foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding-top: 2px;
    flex-shrink: 0;
}
.dict-field-lbl {
    display: block;
    font-size: 11px;
    font-weight: 600;
    color: var(--text-2);
    margin: 6px 0 4px;
}
.dict-preview-row {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
}
.dict-preview-chip {
    font-size: 11px;
    font-weight: 600;
    padding: 2px 7px;
    border-radius: 7px;
    background: var(--input-bg);
    border: 1px solid var(--border);
    color: var(--text-2);
}

/* Independent & Dockable A-Z Custom Dictionary Window */
#dict-win {
    width: 460px;
    height: 540px;
    min-width: 310px;
    min-height: 240px;
}
.dict-win-body {
    flex: 1 1 auto;
    min-height: 0;
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 10px 12px 12px;
}
.dict-toolbar {
    display: flex;
    align-items: center;
    gap: 7px;
}
.dict-toolbar .seg-bar { flex: 1 1 auto; }
.dict-az-bar {
    display: flex;
    flex-wrap: wrap;
    gap: 3px;
    padding: 5px 7px;
    border-radius: 10px;
    background: var(--input-bg);
    border: 1px solid var(--border);
}
.dict-az-btn {
    min-width: 22px;
    height: 21px;
    padding: 0 5px;
    border: 0;
    border-radius: 6px;
    background: transparent;
    color: var(--text-2);
    font-size: 11px;
    font-weight: 700;
    cursor: pointer;
    transition: all 0.14s ease;
}
.dict-az-btn:hover {
    background: var(--pink-soft);
    color: var(--pink);
}
.dict-groups-scroll {
    flex: 1 1 auto;
    min-height: 120px;
    display: flex;
    flex-direction: column;
    gap: 9px;
    overflow-y: auto;
    padding-right: 3px;
}
.dict-groups-scroll::-webkit-scrollbar { width: 5px; }
.dict-groups-scroll::-webkit-scrollbar-thumb { background: var(--scroll); border-radius: 999px; }
.dict-group {
    border: 1px solid var(--border);
    border-radius: 12px;
    background: var(--input-bg);
    padding: 8px 10px;
    display: flex;
    flex-direction: column;
    gap: 7px;
}
.dict-group-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
}
.dict-letter-badge {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 24px;
    height: 22px;
    padding: 0 7px;
    border-radius: 7px;
    background: var(--grad);
    color: #fff;
    font-size: 11.5px;
    font-weight: 800;
}
.dict-group-cnt {
    font-size: 11px;
    color: var(--text-3);
    font-variant-numeric: tabular-nums;
}
.dict-tags {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
}
.dict-tag {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 4px 8px 4px 10px;
    border-radius: 999px;
    background: var(--card);
    border: 1px solid var(--border);
    color: var(--text);
    font-size: 12px;
    font-weight: 600;
    transition: border-color 0.15s ease, background 0.15s ease;
}
.dict-tag:hover {
    border-color: var(--border-accent);
}
.dict-tag.fresh {
    border-color: var(--pink);
    background: var(--pink-soft);
    color: var(--pink);
    animation: dictFlash 1.4s ease;
}
@keyframes dictFlash {
    0% { transform: scale(1.08); box-shadow: 0 0 0 3px var(--pink-soft); }
    100% { transform: scale(1); box-shadow: none; }
}
.dict-tag-del {
    width: 16px;
    height: 16px;
    border-radius: 50%;
    border: 0;
    background: var(--track);
    color: var(--text-2);
    font-size: 11px;
    line-height: 1;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    padding: 0;
}
.dict-tag-del:hover {
    background: var(--danger);
    color: #fff;
}
.dict-bulk-wrap {
    flex: 1 1 auto;
    min-height: 120px;
    display: flex;
    flex-direction: column;
    gap: 8px;
}
.dict-bulk-wrap[hidden] { display: none !important; }
.dict-bulk-wrap textarea {
    flex: 1 1 auto;
    min-height: 160px;
    resize: none;
    line-height: 1.55;
}
.dict-add-bar {
    display: flex;
    align-items: center;
    gap: 7px;
    padding-top: 8px;
    border-top: 1px solid var(--border);
    flex-shrink: 0;
}
.dict-add-bar .input { flex: 1 1 auto; min-width: 0; }

/* Color Tier Legend Strip */
.tier-legend {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 7px;
    padding: 5px 8px;
    border-radius: 9px;
    background: var(--input-bg);
    border: 1px solid var(--border);
    font-size: 10.5px;
    color: var(--text-3);
    font-variant-numeric: tabular-nums;
}
.legend-item {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    white-space: nowrap;
}
.legend-dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    flex-shrink: 0;
}

/* Dedicated Gift, Guard & Super Chat Record Cards (按赠送金额精细分色) */
.records-scroll {
    display: flex;
    flex-direction: column;
    gap: 7px;
    max-height: 315px;
    overflow-y: auto;
    padding-right: 2px;
}
.records-scroll::-webkit-scrollbar { width: 4px; }
.records-scroll::-webkit-scrollbar-thumb { background: var(--scroll); border-radius: 999px; }

.rec-card {
    padding: 9px 11px;
    border-radius: 12px;
    border: 1px solid var(--border);
    border-left: 3.5px solid var(--blue);
    background: var(--input-bg);
    display: flex;
    flex-direction: column;
    gap: 5px;
    transition: border-color 0.15s ease, transform 0.12s ease;
}
.rec-card:hover { transform: translateX(1px); }

/* 礼物 / 大航海金额色阶 (免费灰 -> 小额蓝 -> 10+粉 -> 50+紫 -> 200+琥珀金 -> 1000+至尊赤金) */
.rec-card.gift-t0 {
    border-left-color: #94A3B8;
    background: var(--input-bg);
    opacity: 0.90;
}
.rec-card.gift-t1 {
    border-left-color: #00AEEC;
    border-color: rgba(0, 174, 236, 0.24);
    background: linear-gradient(135deg, rgba(0, 174, 236, 0.12), rgba(0, 174, 236, 0.03));
}
.rec-card.gift-t2 {
    border-left-color: #FB7299;
    border-color: rgba(251, 114, 153, 0.28);
    background: linear-gradient(135deg, rgba(251, 114, 153, 0.15), rgba(251, 114, 153, 0.04));
}
.rec-card.gift-t3 {
    border-left-color: #8B5CF6;
    border-color: rgba(139, 92, 246, 0.34);
    background: linear-gradient(135deg, rgba(139, 92, 246, 0.17), rgba(236, 72, 153, 0.07));
}
.rec-card.gift-t4 {
    border-left-color: #F59E0B;
    border-color: rgba(245, 158, 11, 0.42);
    background: linear-gradient(135deg, rgba(245, 158, 11, 0.19), rgba(251, 114, 153, 0.08));
}
.rec-card.gift-t5 {
    border-left-color: #EF4444;
    border-color: rgba(245, 158, 11, 0.52);
    background: linear-gradient(135deg, rgba(239, 68, 68, 0.22), rgba(245, 158, 11, 0.16));
    box-shadow: 0 3px 14px rgba(239, 68, 68, 0.14);
}

/* 大航海卡片 B站官方分色（舰长蓝 / 提督紫 / 总督红金） */
.rec-card.gift-g3 {
    border-left-color: #00AEEC;
    border-color: rgba(0, 174, 236, 0.36);
    background: linear-gradient(135deg, rgba(0, 174, 236, 0.18), rgba(59, 158, 255, 0.06));
}
.rec-card.gift-g2 {
    border-left-color: #A068F1;
    border-color: rgba(160, 104, 241, 0.42);
    background: linear-gradient(135deg, rgba(160, 104, 241, 0.21), rgba(217, 107, 224, 0.08));
}
.rec-card.gift-g1 {
    border-left-color: #EF4444;
    border-color: rgba(245, 158, 11, 0.56);
    background: linear-gradient(135deg, rgba(239, 68, 68, 0.24), rgba(245, 158, 11, 0.18));
    box-shadow: 0 3px 14px rgba(239, 68, 68, 0.16);
}
[data-theme="light"] .rec-card.gift-g3 {
    background: linear-gradient(135deg, rgba(224, 243, 255, 0.92), rgba(238, 248, 255, 0.85));
}
[data-theme="light"] .rec-card.gift-g2 {
    background: linear-gradient(135deg, rgba(243, 232, 255, 0.94), rgba(250, 240, 255, 0.88));
}
[data-theme="light"] .rec-card.gift-g1 {
    background: linear-gradient(135deg, rgba(254, 235, 235, 0.96), rgba(254, 243, 199, 0.90));
}

/* SC SC B站官方 6 档配色 (¥30蓝 / ¥50青蓝 / ¥100金黄 / ¥500暖橙 / ¥1000绯红 / ¥2000+深赤红) */
.rec-card.sc-t1 {
    border-left-color: #2A60B2;
    border-color: rgba(42, 96, 178, 0.42);
    background: linear-gradient(135deg, rgba(42, 96, 178, 0.20), rgba(59, 130, 246, 0.06));
}
.rec-card.sc-t2 {
    border-left-color: #427D9E;
    border-color: rgba(66, 125, 158, 0.44);
    background: linear-gradient(135deg, rgba(66, 125, 158, 0.22), rgba(56, 152, 184, 0.07));
}
.rec-card.sc-t3 {
    border-left-color: #E2B52B;
    border-color: rgba(226, 181, 43, 0.46);
    background: linear-gradient(135deg, rgba(226, 181, 43, 0.20), rgba(245, 184, 46, 0.07));
}
.rec-card.sc-t4 {
    border-left-color: #E07A2E;
    border-color: rgba(224, 122, 46, 0.48);
    background: linear-gradient(135deg, rgba(224, 122, 46, 0.22), rgba(224, 148, 67, 0.08));
}
.rec-card.sc-t5 {
    border-left-color: #E54D4D;
    border-color: rgba(229, 77, 77, 0.50);
    background: linear-gradient(135deg, rgba(229, 77, 77, 0.23), rgba(229, 77, 102, 0.09));
}
.rec-card.sc-t6 {
    border-left-color: #AB1A32;
    border-color: rgba(171, 26, 50, 0.58);
    background: linear-gradient(135deg, rgba(171, 26, 50, 0.28), rgba(229, 77, 77, 0.14));
    box-shadow: 0 4px 16px rgba(171, 26, 50, 0.22);
}

.rec-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
}
.rec-badges {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
    min-width: 0;
}
.rec-right {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-shrink: 0;
}
.rec-pill {
    font-size: 10.5px;
    font-weight: 800;
    padding: 2px 8px;
    border-radius: 999px;
    background: var(--blue);
    color: #fff;
    white-space: nowrap;
}
.rec-pill.gift-t0 { background: var(--track); color: var(--text-2); }
.rec-pill.gift-t1 { background: #00AEEC; }
.rec-pill.gift-t2 { background: #FB7299; }
.rec-pill.gift-t3 { background: linear-gradient(135deg, #8B5CF6, #EC4899); }
.rec-pill.gift-t4 { background: linear-gradient(135deg, #D97706, #F59E0B); }
.rec-pill.gift-t5 { background: linear-gradient(135deg, #DC2626, #F59E0B); }
.rec-pill.gift-g3 { background: linear-gradient(135deg, #27B6F5, #0088CC); }
.rec-pill.gift-g2 { background: linear-gradient(135deg, #A855F7, #7C3AED); }
.rec-pill.gift-g1 { background: linear-gradient(135deg, #DC2626, #F59E0B); }

.rec-pill.sc-t1 { background: #2A60B2; }
.rec-pill.sc-t2 { background: #427D9E; }
.rec-pill.sc-t3 { background: #C9950C; }
.rec-pill.sc-t4 { background: #D97222; }
.rec-pill.sc-t5 { background: #E54D4D; }
.rec-pill.sc-t6 { background: #AB1A32; }

.rec-price {
    display: inline-flex;
    align-items: baseline;
    gap: 2px;
    font-size: 16.5px;
    font-weight: 800;
    line-height: 1.1;
    letter-spacing: -0.02em;
    padding: 2px 9px;
    border-radius: 9px;
    color: var(--text);
    background: rgba(255, 255, 255, 0.08);
    border: 1px solid rgba(255, 255, 255, 0.14);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
}
.rec-price-prefix {
    font-size: 10.5px;
    font-weight: 700;
    opacity: 0.85;
}
.rec-card.gift-t1 .rec-price, .rec-card.gift-g3 .rec-price {
    color: #38BDF8;
    background: rgba(0, 174, 236, 0.16);
    border-color: rgba(56, 189, 248, 0.36);
}
.rec-card.gift-t2 .rec-price {
    color: #FF7BA3;
    background: rgba(251, 114, 153, 0.18);
    border-color: rgba(251, 114, 153, 0.40);
}
.rec-card.gift-t3 .rec-price, .rec-card.gift-g2 .rec-price {
    color: #C084FC;
    background: rgba(160, 104, 241, 0.20);
    border-color: rgba(192, 132, 252, 0.42);
}
.rec-card.gift-t4 .rec-price {
    color: #FBBF24;
    background: rgba(245, 158, 11, 0.20);
    border-color: rgba(251, 191, 36, 0.45);
}
.rec-card.gift-t5 .rec-price, .rec-card.gift-g1 .rec-price {
    color: #FDE047;
    background: linear-gradient(135deg, rgba(239, 68, 68, 0.34), rgba(245, 158, 11, 0.28));
    border-color: rgba(250, 204, 21, 0.56);
    text-shadow: 0 1px 6px rgba(239, 68, 68, 0.45);
}
.rec-card.sc .rec-price {
    font-size: 18px;
    padding: 3px 10px;
    box-shadow: 0 2px 10px rgba(0, 0, 0, 0.18);
}
.rec-card.sc-t1 .rec-price {
    color: #DBEAFE;
    background: linear-gradient(135deg, #2563EB, #1D4ED8);
    border-color: rgba(147, 197, 253, 0.55);
}
.rec-card.sc-t2 .rec-price {
    color: #CFFAFE;
    background: linear-gradient(135deg, #0E7490, #155E75);
    border-color: rgba(103, 232, 249, 0.55);
}
.rec-card.sc-t3 .rec-price {
    color: #FEF9C3;
    background: linear-gradient(135deg, #CA8A04, #A16207);
    border-color: rgba(253, 224, 71, 0.62);
}
.rec-card.sc-t4 .rec-price {
    color: #FFEDD5;
    background: linear-gradient(135deg, #EA580C, #C2410C);
    border-color: rgba(253, 186, 116, 0.60);
}
.rec-card.sc-t5 .rec-price {
    color: #FFE4E6;
    background: linear-gradient(135deg, #E11D48, #BE123C);
    border-color: rgba(253, 164, 175, 0.62);
}
.rec-card.sc-t6 .rec-price {
    color: #FEF08A;
    background: linear-gradient(135deg, #991B1B, #DC2626);
    border-color: rgba(254, 240, 138, 0.70);
    text-shadow: 0 1px 6px rgba(0, 0, 0, 0.40);
}
[data-theme="light"] .rec-card.gift-t1 .rec-price,
[data-theme="light"] .rec-card.gift-g3 .rec-price { color: #0284C7; background: rgba(0, 174, 236, 0.14); }
[data-theme="light"] .rec-card.gift-t2 .rec-price { color: #DB2777; background: rgba(251, 114, 153, 0.15); }
[data-theme="light"] .rec-card.gift-t3 .rec-price,
[data-theme="light"] .rec-card.gift-g2 .rec-price { color: #7C3AED; background: rgba(139, 92, 246, 0.14); }
[data-theme="light"] .rec-card.gift-t4 .rec-price { color: #B45309; background: rgba(245, 158, 11, 0.18); }
[data-theme="light"] .rec-card.gift-t5 .rec-price,
[data-theme="light"] .rec-card.gift-g1 .rec-price { color: #B91C1C; background: rgba(254, 226, 226, 0.92); border-color: rgba(239, 68, 68, 0.45); text-shadow: none; }
.rec-time {
    font-size: 11px;
    color: var(--text-3);
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
}
/* ---- 用户荣耀等级 & 粉丝牌分色徽章 ---- */
.ub-wealth, .ub-medal {
    display: inline-flex;
    align-items: center;
    height: 17px;
    border-radius: 5px;
    font-size: 10px;
    font-weight: 700;
    line-height: 1;
    vertical-align: middle;
    flex-shrink: 0;
    font-variant-numeric: tabular-nums;
    color: #fff;
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.14);
}
.feed-line .ub-wealth, .feed-line .ub-medal {
    margin-right: 4px;
    vertical-align: -2px;
}
.ub-wealth {
    gap: 2px;
    padding: 0 5px;
}
.ub-gem { font-size: 9px; opacity: 0.92; }

/* 荣耀等级 7 档分色 (1-9 / 10-19 / 20-29 / 30-39 / 40-49 / 50-59 / 60+) */
.ub-wealth.wl-t0 { background: linear-gradient(135deg, #64748B, #475569); }
.ub-wealth.wl-t1 { background: linear-gradient(135deg, #38BDF8, #0284C7); }
.ub-wealth.wl-t2 { background: linear-gradient(135deg, #3B82F6, #1D4ED8); }
.ub-wealth.wl-t3 { background: linear-gradient(135deg, #8B5CF6, #6D28D9); }
.ub-wealth.wl-t4 { background: linear-gradient(135deg, #F43F5E, #DB2777); }
.ub-wealth.wl-t5 { background: linear-gradient(135deg, #F59E0B, #B45309); }
.ub-wealth.wl-t6 {
    background: linear-gradient(135deg, #DC2626 0%, #F59E0B 60%, #FACC15 100%);
    box-shadow: 0 0 6px rgba(245, 158, 11, 0.45);
}

/* 粉丝牌双段胶囊 [牌子名 | 等级] */
.ub-medal {
    overflow: hidden;
    padding: 0;
    border: 1px solid rgba(255, 255, 255, 0.18);
}
.ub-medal-name {
    padding: 0 5px;
    height: 100%;
    display: inline-flex;
    align-items: center;
    max-width: 78px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}
.ub-medal-lv {
    padding: 0 4.5px;
    height: 100%;
    display: inline-flex;
    align-items: center;
    background: rgba(255, 255, 255, 0.24);
    font-weight: 800;
}

/* 粉丝牌每 10 级 B站官方阶梯分色 (1-9 青灰蓝 / 10-19 樱花粉 / 20-29 天晴蓝 / 30-39 宝石靛蓝 / 40-49 幻梦紫 / 50-59 绯红玫 / 60-69 琥珀金 / 70-79 赤焰红金 / 80+ 至尊鎏金) */
.ub-medal.md-t0 { background: linear-gradient(135deg, #869EC2, #637CA3); }
.ub-medal.md-t1 { background: linear-gradient(135deg, #E27AA9, #C65B8E); }
.ub-medal.md-t2 { background: linear-gradient(135deg, #62ACEE, #3E87D6); }
.ub-medal.md-t3 { background: linear-gradient(135deg, #5086EE, #5D64E2); }
.ub-medal.md-t4 { background: linear-gradient(135deg, #A368F0, #C95CE0); }
.ub-medal.md-t5 { background: linear-gradient(135deg, #F0587E, #DB2777); }
.ub-medal.md-t6 { background: linear-gradient(135deg, #F59E0B, #D97706); }
.ub-medal.md-t7 { background: linear-gradient(135deg, #EF4444, #F59E0B); }
.ub-medal.md-t8 {
    background: linear-gradient(135deg, #B91C1C 0%, #F59E0B 52%, #FACC15 100%);
    box-shadow: 0 0 7px rgba(245, 158, 11, 0.45);
}

.rec-user-row {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 5px;
    font-size: 12px;
    min-width: 0;
}
.rec-user {
    font-weight: 700;
    color: var(--text);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}
.rec-uid {
    font-size: 10.5px;
    color: var(--text-3);
    padding: 0 5px;
    border-radius: 5px;
    background: var(--card);
    border: 1px solid var(--border);
    flex-shrink: 0;
    font-variant-numeric: tabular-nums;
}
.rec-gift-detail {
    font-size: 12.5px;
    font-weight: 600;
    color: var(--text-2);
    overflow-wrap: anywhere;
}
.rec-gift-qty {
    color: var(--pink);
    font-weight: 800;
    margin-left: 4px;
    font-variant-numeric: tabular-nums;
}
.rec-sc-bubble {
    padding: 7px 9px;
    border-radius: 9px;
    background: var(--card);
    border: 1px solid var(--border);
    font-size: 12.5px;
    font-weight: 500;
    color: var(--text);
    overflow-wrap: anywhere;
    white-space: pre-wrap;
}

/* Details Accordion */
details.fold {
    border: 1px solid var(--border);
    border-radius: 11px;
    padding: 8px 10px;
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

/* Event Cards (differentiated by kind) */
.event-list {
    display: flex;
    flex-direction: column;
    gap: 8px;
}
.event-card {
    padding: 10px 12px;
    border-radius: 13px;
    border: 1px solid var(--border-accent);
    background: var(--grad-soft);
    display: flex;
    flex-direction: column;
    gap: 7px;
}
.event-card[data-kind="直播红包"] {
    border-color: rgba(245, 158, 11, 0.38);
    background: linear-gradient(135deg, rgba(245, 158, 11, 0.14), rgba(239, 68, 68, 0.10));
}
.event-card[data-kind="直播抽奖"] {
    border-color: rgba(0, 174, 236, 0.34);
    background: linear-gradient(135deg, rgba(0, 174, 236, 0.13), rgba(139, 92, 246, 0.08));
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
    padding: 2px 9px;
    border-radius: 999px;
    background: var(--pink);
    color: #fff;
}
.event-card[data-kind="直播红包"] .event-kind { background: linear-gradient(135deg, #F59E0B, #EF4444); }
.event-card[data-kind="直播抽奖"] .event-kind { background: var(--blue); }
.event-timer {
    font-size: 11.5px;
    font-weight: 700;
    color: var(--blue);
    font-variant-numeric: tabular-nums;
}
.event-prize {
    font-size: 13px;
    font-weight: 700;
    color: var(--text);
}
.event-tags {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
}
.event-tag {
    font-size: 11px;
    font-weight: 600;
    padding: 1px 7px;
    border-radius: 6px;
    background: var(--card);
    color: var(--text-2);
    border: 1px solid var(--border);
}
.event-tag.free { background: var(--ok-soft); color: var(--ok); border-color: rgba(16, 185, 129, 0.28); }
.event-tag.paid { background: var(--warn-soft); color: var(--warn); border-color: rgba(245, 158, 11, 0.28); }

/* Emote Preview Grid */
.emote-grid {
    display: grid;
    grid-template-columns: repeat(5, 1fr);
    gap: 7px;
}
.emote-thumb {
    position: relative;
    aspect-ratio: 1;
    border-radius: 11px;
    border: 1px solid var(--border);
    background: var(--input-bg);
    padding: 5px;
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: hidden;
    transition: transform 0.16s ease, border-color 0.16s ease;
}
.emote-thumb:hover {
    transform: scale(1.07);
    border-color: var(--border-accent);
    z-index: 1;
}
.emote-thumb img {
    max-width: 100%;
    max-height: 100%;
    object-fit: contain;
}
.emote-thumb.locked img {
    filter: grayscale(1) opacity(0.5);
}
.emote-lock {
    position: absolute;
    right: 3px;
    bottom: 3px;
    font-size: 9.5px;
    line-height: 1;
    padding: 2px 4px;
    border-radius: 5px;
    background: rgba(24, 25, 28, 0.72);
    color: #fff;
}

.empty-hint {
    text-align: center;
    padding: 18px 10px;
    color: var(--text-3);
    font-size: 12px;
}
`;

    function mountControlPanel() {
        const isLiveHost = isLiveRoomHostFrame();
        if (!IS_LIVE_HOST && !IS_TOP_WINDOW) return null;
        if (IS_LIVE_HOST && !isLiveHost) return null;

        if (document.getElementById('bili-toolbox-root')) return null;

        const host = document.createElement('div');
        host.id = 'bili-toolbox-root';
        host.style.cssText = 'position:fixed!important;inset:0!important;pointer-events:none!important;z-index:2147483647!important;';
        const shadow = host.attachShadow({ mode: 'open' });

        const style = document.createElement('style');
        style.textContent = PANEL_CSS + `
.timeline-user {
    appearance: none;
    padding: 0;
    border: 0;
    background: transparent;
    font: inherit;
    font-weight: inherit;
    color: inherit;
    cursor: pointer;
}
.timeline-user:hover { text-decoration: underline; }
.timeline-user:focus-visible, .rank-item[tabindex]:focus-visible {
    outline: 2px solid #00AEEC;
    outline-offset: 2px;
}
.timeline-dialog {
    box-sizing: border-box;
    width: min(560px, calc(100vw - 28px));
    max-height: min(690px, calc(100vh - 28px));
    padding: 16px;
    border: 1px solid var(--border);
    border-radius: 16px;
    background: #fff;
    color: #172033;
    pointer-events: auto;
}
.timeline-dialog::backdrop { background: rgba(15, 23, 42, .5); }
.timeline-dialog[open] { display: flex; flex-direction: column; gap: 8px; }
.timeline-dialog h2 { margin: 0; font-size: 16px; overflow-wrap: anywhere; }
.timeline-dialog .card-sub { margin: 0; }
.timeline-list { overflow: auto; min-height: 64px; overscroll-behavior: contain; }
.timeline-item { padding: 8px 2px; border-bottom: 1px solid var(--border); }
.timeline-detail { margin-top: 5px; white-space: pre-wrap; overflow-wrap: anywhere; display: flex; flex-wrap: wrap; align-items: center; gap: 3px; }
.timeline-detail .feed-emote { height: 28px; max-width: 72px; vertical-align: middle; object-fit: contain; }
.wrap[data-theme="dark"] .timeline-dialog { background: #1b2233; color: #e2e8f0; }
.warning-pill { color: #914700; background: #fef3c7; }
.dm-win-foot { flex-wrap: wrap; }
.archive-scope {
    margin: 8px 12px 2px;
    padding: 7px 10px;
    border-radius: 12px;
    border: 1px solid var(--border);
    background: var(--card);
    box-shadow: inset 0 1px 0 var(--specular);
    display: flex;
    flex-direction: column;
    gap: 5px;
    flex-shrink: 0;
    font-size: 11px;
    color: var(--text-2);
    font-variant-numeric: tabular-nums;
}
.archive-scope[hidden] { display: none !important; }
.archive-scope-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    min-width: 0;
}
.archive-scope-title {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    font-weight: 700;
    color: var(--text);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
}
.archive-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    flex-shrink: 0;
    background: var(--text-3);
}
.archive-dot.live {
    background: var(--ok);
    box-shadow: 0 0 0 3px var(--ok-soft);
}
.archive-dot.pending {
    background: var(--warn);
    box-shadow: 0 0 0 3px rgba(245, 158, 11, 0.22);
}
.archive-badge {
    font-size: 10px;
    font-weight: 700;
    padding: 1px 6px;
    border-radius: 999px;
    background: var(--input-bg);
    color: var(--text-3);
    border: 1px solid var(--border);
    flex-shrink: 0;
}
.archive-badge.live {
    background: var(--ok-soft);
    color: var(--ok);
    border-color: rgba(16, 185, 129, 0.30);
}
.archive-badge.warn {
    background: rgba(245, 158, 11, 0.16);
    color: var(--warn);
    border-color: rgba(245, 158, 11, 0.32);
}
.archive-toggle-btn {
    padding: 1px 7px;
    border-radius: 999px;
    border: 1px solid var(--border);
    background: var(--input-bg);
    color: var(--text-2);
    font-size: 10px;
    font-weight: 700;
    cursor: pointer;
    flex-shrink: 0;
    transition: all 0.14s ease;
}
.archive-toggle-btn:hover {
    border-color: var(--border-accent);
    color: var(--pink);
}
.archive-scope-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    max-height: 92px;
    overflow-y: auto;
    padding-right: 2px;
}
.archive-scope-chips::-webkit-scrollbar { width: 4px; }
.archive-scope-chips::-webkit-scrollbar-thumb { background: var(--scroll); border-radius: 999px; }
.archive-chip {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 7px;
    border-radius: 7px;
    font-size: 10.5px;
    font-weight: 600;
    line-height: 1.3;
    max-width: 100%;
    word-break: break-all;
}
.archive-chip.ok {
    background: rgba(16, 185, 129, 0.12);
    border: 1px solid rgba(16, 185, 129, 0.24);
    color: var(--ok);
}
.archive-chip.gap {
    background: rgba(245, 158, 11, 0.11);
    border: 1px solid rgba(245, 158, 11, 0.24);
    color: var(--warn);
}
.archive-chip.muted {
    background: var(--input-bg);
    border: 1px solid var(--border);
    color: var(--text-3);
}
.archive-scope-err {
    font-size: 10.5px;
    color: var(--danger);
    font-weight: 600;
}
.rec-amount-range {
    display: flex;
    align-items: center;
    gap: 5px;
    min-width: 0;
}
.rec-amount-range .input {
    flex: 1 1 0;
    min-width: 0;
}
.rec-amount-sep {
    font-size: 11px;
    color: var(--text-3);
    flex-shrink: 0;
}
.export-meta-card {
    padding: 9px 11px;
    border-radius: 12px;
    border: 1px solid var(--border);
    background: var(--input-bg);
    display: flex;
    flex-direction: column;
    gap: 6px;
    font-size: 11.5px;
    color: var(--text-2);
    max-height: 240px;
    overflow-y: auto;
    font-variant-numeric: tabular-nums;
}
.export-meta-card::-webkit-scrollbar { width: 4px; }
.export-meta-card::-webkit-scrollbar-thumb { background: var(--scroll); border-radius: 999px; }
.export-meta-anchor {
    font-weight: 800;
    color: var(--text);
}
.export-meta-titles {
    display: flex;
    flex-direction: column;
    gap: 3px;
}
.export-title-row {
    display: flex;
    align-items: baseline;
    gap: 6px;
    line-height: 1.35;
}
.export-title-time {
    font-size: 10.5px;
    font-weight: 700;
    color: var(--blue);
    white-space: nowrap;
    flex-shrink: 0;
}
.export-title-text {
    color: var(--text);
    font-weight: 600;
    word-break: break-word;
}
.export-meta-stats {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
}
.export-stat-chip {
    padding: 2px 7px;
    border-radius: 7px;
    border: 1px solid var(--border);
    background: var(--card);
    font-size: 11px;
    font-weight: 700;
    color: var(--text);
}
.export-stat-chip.money {
    color: var(--pink);
    border-color: var(--border-accent);
    background: var(--pink-soft);
}
.export-meta-coverage {
    font-size: 11px;
    color: var(--text-3);
    white-space: pre-wrap;
    line-height: 1.45;
}
.export-scene-select { width: 100%; }
.feed-emote { width: 25px; height: 25px; object-fit: contain; vertical-align: middle; margin-left: 4px; }
`;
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
            hidden: !IS_LIVE_HOST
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
        const brandSub = el('div', { className: 'brand-sub' }, '参数实时生效 · 双向同步浏览器脚本配置');
        const resetSizeBtn = el('button', {
            className: 'icon-btn',
            type: 'button',
            title: '重置所有窗口位置、大小与停靠布局',
            onClick: () => resetPanelSize()
        }, svgIcon(['M3 12a9 9 0 1 0 3-6.7L3 8', 'M3 3v5h5'], 14));
        const themeBtn = el('button', { className: 'icon-btn', type: 'button', title: '切换主题' });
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

        // ---- Tabs (6 个精致图标标签：点赞 / 弹幕 / 礼物 / SC / 活动 / 表情) ----
        const tabEventPill = el('span', { className: 'tab-pill', hidden: true }, '0');
        const TAB_ICONS = {
            like: ['M14 9V5a3 3 0 0 0-3-3l-4 9v11h11.28a2 2 0 0 0 2-1.7l1.38-9a2 2 0 0 0-2-2.3H14z', 'M7 22H4a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2h3'],
            chat: ['M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z', 'M8 9h8', 'M8 13h5'],
            gifts: ['M20 12v10H4V12', 'M2 7h20v5H2z', 'M12 22V7', 'M12 7H7.5a2.5 2.5 0 0 1 0-5C11 2 12 7 12 7z', 'M12 7h4.5a2.5 2.5 0 0 0 0-5C13 2 12 7 12 7z'],
            sc: ['M12 2l3.09 6.26L22 9.27l-5 4.87L18.18 22L12 18.56L5.82 22L7 14.14l-5-4.87l6.91-1.01L12 2z'],
            events: ['M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9', 'M13.73 21a2 2 0 0 1-3.46 0'],
            emote: ['M12 2a10 10 0 1 0 0 20a10 10 0 0 0 0-20z', 'M8 14s1.5 2 4 2s4-2 4-2', 'M9 9h.01', 'M15 9h.01']
        };
        const tabsDef = IS_LIVE_HOST
            ? [
                { id: 'like', label: '点赞' },
                { id: 'chat', label: '弹幕' },
                { id: 'gifts', label: '礼物' },
                { id: 'sc', label: 'SC' },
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
            }, svgIcon(TAB_ICONS[t.id], 14), el('span', {}, t.label), t.pill);
            tabButtons.set(t.id, btn);
            tabBar.appendChild(btn);
        }

        // ---- 双向绑定控件工厂 ----
        const switchInputs = new Map();
        function createSwitchRow(configName, title, desc, hidden = false) {
            const input = el('input', {
                type: 'checkbox',
                onChange: () => Config.set(configName, input.checked)
            });
            input.checked = Boolean(Config.get(configName));
            switchInputs.set(configName, input);
            return el('div', { className: 'setting-row', hidden },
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
                className: 'input tabular',
                type: 'number',
                min: String(min),
                max: String(max),
                value: String(Config.get(configName)),
                onChange: () => {
                    const val = Number(input.value);
                    if (Number.isFinite(val)) {
                        Config.set(configName, val);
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
        const likeDenom = el('span', { className: 'big-denom' }, '/330');
        const likePctChip = el('span', { className: 'pct-chip' }, '0%');
        const likeTotalText = el('span', { className: 'card-sub tabular' }, '今日全站0次');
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
        }, '重置本房计数');

        const paneLike = el('div', { className: 'tab-pane', hidden: activeTab !== 'like' },
            el('div', { className: 'card' },
                el('div', { className: 'card-head' },
                    el('span', { className: 'card-title' }, '今日点赞进度'),
                    likeStatusPill
                ),
                el('div', { className: 'progress-wrap' },
                    el('div', { className: 'progress-numbers' },
                        el('div', { className: 'big-num-group' }, likeBigNum, likeDenom, likePctChip),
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
                    createNumberField('likeClickDelayMinRange', '最小间隔(ms)', 500, 600000),
                    createNumberField('likeClickDelayMaxRange', '最大间隔(ms)', 500, 600000),
                    createNumberField('maxLikeNumber', '每日上限(次)', 0, 1000)
                ),
                createSwitchRow('onlyLikeFollow', '仅点赞已关注主播', '未关注主播自动暂停'),
                createSwitchRow('showLikeAnimation', '显示点赞飘心动画', '关闭可降低页面性能消耗'),
                createSwitchRow('showLikeCountText', '显示点赞热力数值', '控制热力值滚动数字显示')
            )
        );

        // =====================================================================
        // Tab 2: 弹幕统计（4格概览 + 热门榜单 + 全局A-Z专属分词表 + 独立实时弹幕子窗口）
        // =====================================================================
        const chatScopeText = el('span', { className: 'card-sub tabular' }, '等待连接聊天列表');
        const chatKpiTotal = el('span', { className: 'kpi-val pink' }, '0');
        const chatKpiRate = el('span', { className: 'kpi-val blue' }, '0');
        const chatKpiUsers = el('span', { className: 'kpi-val ok' }, '0');
        const chatKpiGuard = el('span', { className: 'kpi-val purple' }, '0');
        const chatBars = el('div', { className: 'bars', role: 'list', 'aria-label': '近10分钟每分钟弹幕条数' });
        const chatSplitNote = el('span', { className: 'card-sub tabular' }, '普通0·大航海0');

        // 统一榜单（弹幕高频词 / 热门表情Top10）+ 共用时间区段（5分 / 10分 / 30分 / 本场 / 自定义）
        let rankBoardMode = 'words'; // 'words' | 'emoji'
        let rankRangeMode = '10'; // '5' | '10' | '30' | 'all' | 'custom'
        let rankCustomMinutes = 15;

        const rankModeBtns = new Map();
        const rankModeBar = el('div', { className: 'seg-bar two', role: 'tablist', 'aria-label': '切换高频词或热门表情榜单' });
        for (const [val, lbl] of [['words', '弹幕高频词Top10'], ['emoji', '热门表情Top10']]) {
            const b = el('button', {
                className: `seg-btn${val === rankBoardMode ? ' active' : ''}`,
                type: 'button',
                onClick: () => {
                    if (rankBoardMode === val) return;
                    rankBoardMode = val;
                    for (const [k, btn] of rankModeBtns) btn.classList.toggle('active', k === val);
                    wordRankList.hidden = val !== 'words';
                    chatRankList.hidden = val !== 'emoji';
                    renderChatPane();
                }
            }, lbl);
            rankModeBtns.set(val, b);
            rankModeBar.appendChild(b);
        }

        const rankRangeBtns = new Map();
        const rankRangeBar = el('div', { className: 'seg-bar five', role: 'tablist', 'aria-label': '选择榜单统计时间区段' });
        const rankCustomInput = el('input', {
            className: 'input tabular',
            type: 'number',
            min: '1',
            max: '1440',
            value: String(rankCustomMinutes),
            onChange: () => {
                const v = Math.max(1, Math.min(1440, Math.round(Number(rankCustomInput.value) || 15)));
                rankCustomMinutes = v;
                rankCustomInput.value = String(v);
                wordRankSignature = '';
                chatRankSignature = '';
                renderChatPane();
            }
        });
        const rankCustomRow = el('div', { className: 'custom-range-row', hidden: true },
            el('span', {}, '统计最近'),
            rankCustomInput,
            el('span', {}, '分钟(1-1440)')
        );
        for (const [val, lbl] of [['5', '5分'], ['10', '10分'], ['30', '30分'], ['all', '本场'], ['custom', '自定义']]) {
            const b = el('button', {
                className: `seg-btn${val === rankRangeMode ? ' active' : ''}`,
                type: 'button',
                onClick: () => {
                    rankRangeMode = val;
                    for (const [k, btn] of rankRangeBtns) btn.classList.toggle('active', k === val);
                    rankCustomRow.hidden = val !== 'custom';
                    wordRankSignature = '';
                    chatRankSignature = '';
                    renderChatPane();
                }
            }, lbl);
            rankRangeBtns.set(val, b);
            rankRangeBar.appendChild(b);
        }
        function getEffectiveRankRangeMinutes() {
            if (rankRangeMode === 'all') return 0;
            if (rankRangeMode === 'custom') return rankCustomMinutes;
            return Number(rankRangeMode) || 10;
        }
        const rankSampleSub = el('span', { className: 'card-sub tabular' }, '近10分钟');
        const wordRankList = el('div', { className: 'rank-list' });
        let wordRankSignature = '';

        const chatRankList = el('div', { className: 'rank-list', hidden: true });
        let chatRankSignature = '';

        // 全局专属分词词库入口卡片（点击弹出放大独立管理面板，按A-Z拼音自动排序）
        const dictCountSub = el('span', { className: 'card-sub tabular' }, '专属词0·忽略词0');
        const dictPreviewRow = el('div', { className: 'dict-preview-row' });
        const openDictWinBtn = el('button', {
            className: 'btn btn-blue',
            type: 'button',
            onClick: () => setDictWinOpen(!dictWinOpen)
        }, '展开专属分词表面板');

        const openDmWinBtn = el('button', {
            className: 'btn btn-primary',
            type: 'button',
            onClick: () => setDmWinOpen(!dmWinOpen)
        }, '打开实时弹幕窗口');
        const chatCsvBtn = el('button', {
            className: 'btn btn-blue',
            type: 'button',
            onClick: () => void openSceneExport('chat')
        }, '导出弹幕CSV');

        const paneChat = el('div', { className: 'tab-pane', hidden: activeTab !== 'chat' },
            el('div', { className: 'card' },
                el('div', { className: 'card-head' },
                    el('span', { className: 'card-title' }, '实时弹幕概览'),
                    chatScopeText
                ),
                el('div', { className: 'kpi-grid quad' },
                    el('div', { className: 'kpi' }, chatKpiTotal, el('span', { className: 'kpi-lbl' }, '累计观察')),
                    el('div', { className: 'kpi' }, chatKpiRate, el('span', { className: 'kpi-lbl' }, '近1分钟')),
                    el('div', { className: 'kpi' }, chatKpiUsers, el('span', { className: 'kpi-lbl' }, '活跃人数')),
                    el('div', { className: 'kpi' }, chatKpiGuard, el('span', { className: 'kpi-lbl' }, '大航海弹幕'))
                ),
                el('div', { className: 'card-head' },
                    el('span', { className: 'card-title' }, '近10分钟趋势'),
                    chatSplitNote
                ),
                el('div', { className: 'chart-box' },
                    chatBars,
                    el('div', { className: 'bar-axis' }, el('span', {}, '10分钟前'), el('span', {}, '5分钟前'), el('span', {}, '现在'))
                ),
                el('div', { className: 'btn-row' }, openDmWinBtn, chatCsvBtn)
            ),
            el('div', { className: 'card' },
                el('div', { className: 'card-head' },
                    el('span', { className: 'card-title' }, '热门榜单'),
                    rankSampleSub
                ),
                rankModeBar,
                rankRangeBar,
                rankCustomRow,
                wordRankList,
                chatRankList,
                el('span', { className: 'card-sub' }, '点击词语或表情，查看计入该榜单的原弹幕。')
            ),
            el('div', { className: 'card' },
                el('div', { className: 'card-head' },
                    el('span', { className: 'card-title' }, '自定义专属分词表(全局)'),
                    dictCountSub
                ),
                dictPreviewRow,
                el('div', { className: 'btn-row' }, openDictWinBtn),
                el('span', { className: 'card-sub' }, '每房间滑动保留最近300,000条弹幕；专属分词表按A-Z拼音首字母自动排序并全局生效。')
            )
        );

        // =====================================================================
        // 独立可拖动 / 8方向缩放 / 并排停靠的实时弹幕悬浮子窗口（从上到下，最多显示1000条）
        // =====================================================================
        let dmWinOpen = false;
        let dmWinPaused = false;
        let dmSearchScope = 'all'; // 'all' | 'text' | 'user'
        let dmGuardFilter = 'all'; // 'all' | 'any' | '3' | '2' | '1'
        let dmLastRenderTotal = 0;
        const DM_FEED_LIMIT = 1000;
        let dmRoom = '';
        let dmScene = '';
        let dmViewEpoch = -1;
        let dmRankFilter = null;
        let dmRankOffset = 0;
        let latestRankWindow = null;
        let dmNextQueryAt = 0;
        let dmPendingCount = 0;

        const dmWinCountPill = el('span', { className: 'status-pill ok live-dot' }, '实时');
        const dmWinPauseBtn = el('button', {
            className: 'icon-btn',
            type: 'button',
            title: '暂停/恢复实时自动刷新',
            onClick: () => {
                dmWinPaused = !dmWinPaused;
                dmWinPauseBtn.style.color = dmWinPaused ? 'var(--warn)' : '';
                if (!dmWinPaused) {
                    dmPendingCount = 0;
                    dmNewBanner.hidden = true;
                    renderDanmakuWin(true);
                } else {
                    renderDanmakuWin(false);
                }
            }
        }, svgIcon(['M10 4H6v16h4V4z', 'M18 4h-4v16h4V4z'], 13));
        const dmWinDockBtn = el('button', {
            className: 'icon-btn dock-toggle-btn',
            type: 'button',
            title: '切换停靠合并/独立窗口'
        }, svgIcon(['M4 4h16v16H4z', 'M9 4v16'], 14));
        const dmWinCloseBtn = el('button', {
            className: 'icon-btn',
            type: 'button',
            title: '关闭实时弹幕窗口',
            onClick: () => setDmWinOpen(false)
        }, svgIcon(['M18 6L6 18', 'M6 6l12 12'], 15));

        const dmSearchInput = el('input', {
            className: 'input',
            type: 'search',
            placeholder: '搜索弹幕、昵称、粉丝牌或舰长/提督/总督…',
            onInput: () => {
                dmRankFilter = null;
                renderDanmakuWin(true);
            }
        });
        const dmScopeBtns = new Map();
        const dmScopeBar = el('div', { className: 'seg-bar', role: 'tablist', 'aria-label': '搜索范围' });
        function setDmSearchScope(next) {
            dmSearchScope = next;
            for (const [k, btn] of dmScopeBtns) btn.classList.toggle('active', k === next);
            dmSearchInput.placeholder = next === 'text'
                ? '仅搜索弹幕正文关键词（不含用户名）…'
                : next === 'user'
                ? '仅搜索用户名、UID或粉丝牌…'
                : '搜索弹幕、昵称、粉丝牌或舰长/提督/总督…';
        }
        for (const [val, lbl] of [['all', '全部'], ['text', '仅弹幕'], ['user', '仅用户']]) {
            const b = el('button', {
                className: `seg-btn${val === dmSearchScope ? ' active' : ''}`,
                type: 'button',
                onClick: () => {
                    setDmSearchScope(val);
                    dmRankFilter = null;
                    renderDanmakuWin(true);
                }
            }, lbl);
            dmScopeBtns.set(val, b);
            dmScopeBar.appendChild(b);
        }

        const dmGuardBtns = new Map();
        const dmGuardChipRow = el('div', { className: 'chip-row' });
        for (const [val, lbl] of [['all', '全部用户'], ['any', '仅大航海'], ['3', '舰长'], ['2', '提督'], ['1', '总督']]) {
            const b = el('button', {
                className: `chip-btn${val === dmGuardFilter ? ' active' : ''}`,
                type: 'button',
                onClick: () => {
                    dmGuardFilter = val;
                    dmRankFilter = null;
                    for (const [k, btn] of dmGuardBtns) btn.classList.toggle('active', k === val);
                    renderDanmakuWin(true);
                }
            }, lbl);
            dmGuardBtns.set(val, b);
            dmGuardChipRow.appendChild(b);
        }

        const dmGuardLegend = el('div', { className: 'tier-legend' },
            ...[['#94A3B8', '普通'], ['#00AEEC', '舰长'], ['#A068F1', '提督'], ['#EF4444', '总督']].map(([color, text]) =>
                el('span', { className: 'legend-item' },
                    el('span', { className: 'legend-dot', style: `background:${color};` }),
                    text
                )
            )
        );
        const dmFeedEl = el('div', { className: 'dm-win-feed' });
        function isDmNearBottom() {
            return (dmFeedEl.scrollHeight - dmFeedEl.clientHeight - dmFeedEl.scrollTop) <= 28;
        }
        const dmNewBanner = el('button', {
            className: 'dm-new-banner',
            type: 'button',
            hidden: true,
            onClick: () => {
                if (dmWinPaused) {
                    dmWinPaused = false;
                    dmWinPauseBtn.style.color = '';
                }
                dmPendingCount = 0;
                dmNewBanner.hidden = true;
                renderDanmakuWin(true);
            }
        }, '↓有新弹幕，点击回到最下方');
        dmFeedEl.addEventListener('scroll', () => {
            if (!dmWinPaused && isDmNearBottom() && dmPendingCount > 0) {
                dmPendingCount = 0;
                dmNewBanner.hidden = true;
                renderDanmakuWin(true);
            }
        });
        const dmNewerBtn = el('button', {
            className: 'btn btn-sm', type: 'button', hidden: true,
            onClick: () => { dmRankOffset = Math.max(0, dmRankOffset - DM_FEED_LIMIT); renderDanmakuWin(true); }
        }, '较新');
        const dmOlderBtn = el('button', {
            className: 'btn btn-sm', type: 'button', hidden: true,
            onClick: () => { dmRankOffset += DM_FEED_LIMIT; renderDanmakuWin(true); }
        }, '较早');
        const dmBackToLive = el('button', {
            className: 'btn btn-sm', type: 'button', hidden: true,
            onClick: () => { dmRankFilter = null; renderDanmakuWin(true); }
        }, '返回实时');
        const dmFootInfo = el('span', { className: 'card-sub tabular' }, '显示最新0/0条');
        const dmFootCsvBtn = el('button', {
            className: 'btn btn-sm btn-blue',
            type: 'button',
            onClick: () => void openSceneExport('chat')
        }, '选择场次导出CSV');

        const dmWinHead = el('header', { className: 'dm-win-head', title: '拖动标题栏可移动、拖出独立窗口或吸合停靠' },
            el('div', { className: 'dm-win-title-group' },
                el('span', { className: 'dm-win-title' }, '实时弹幕流'),
                dmWinCountPill
            ),
            el('div', { className: 'dm-win-controls' }, dmWinPauseBtn, dmWinDockBtn, dmWinCloseBtn)
        );

        const danmakuWin = el('section', {
            id: 'danmaku-win',
            className: 'dock-subwin',
            hidden: true,
            style: 'pointer-events:auto;'
        },
            dmWinHead,
            el('div', { className: 'dm-win-body' },
                el('div', { className: 'dm-search-row' }, dmSearchInput),
                dmScopeBar,
                dmGuardChipRow,
                dmGuardLegend,
                dmFeedEl,
                dmNewBanner,
                el('div', { className: 'dm-win-foot' }, dmFootInfo, dmNewerBtn, dmOlderBtn, dmBackToLive, dmFootCsvBtn)
            ),
            ...['n', 's', 'e', 'w', 'nw', 'ne', 'sw', 'se'].map(dir =>
                el('div', { className: `rz-handle rz-${dir}`, dataset: { dir }, title: dir === 'se' ? '拖动边缘或边角调整窗口大小' : '' })
            )
        );

        function setDmWinOpen(open) {
            dmWinOpen = Boolean(open);
            if (dmWinOpen) {
                dmPendingCount = 0;
                dmNewBanner.hidden = true;
                DockManager.show('danmaku');
                renderDanmakuWin(true);
            } else {
                DockManager.hide('danmaku');
                dmFeedEl.replaceChildren();
                dmRoom = '';
                dmRankFilter = null;
            }
            updateDmLauncherBtn();
        }

        function openDmWinForRank(label, filter) {
            const state = ChatStatsModule.getFeedState();
            if (!latestRankWindow || latestRankWindow.room !== state.room || latestRankWindow.sceneId !== state.sceneId
                || latestRankWindow.viewEpoch !== state.viewEpoch) return;
            setDmSearchScope('text');
            dmGuardFilter = 'all';
            for (const [k, btn] of dmGuardBtns) btn.classList.toggle('active', k === 'all');
            dmSearchInput.value = '';
            dmRankFilter = { ...latestRankWindow, ...filter, label };
            dmRankOffset = 0;
            dmWinPaused = false;
            dmWinPauseBtn.style.color = '';
            if (!dmWinOpen) setDmWinOpen(true);
            else renderDanmakuWin(true);
        }

        function activateRankOnKey(event) {
            if (event.key !== 'Enter' && event.key !== ' ') return;
            event.preventDefault();
            event.currentTarget.click();
        }

        function updateDmLauncherBtn() {
            const snap = ChatStatsModule.getFeedState();
            openDmWinBtn.textContent = dmWinOpen
                ? `关闭实时弹幕窗口(${snap.retained})`
                : `打开实时弹幕窗口(${snap.retained})`;
            openDmWinBtn.className = dmWinOpen ? 'btn' : 'btn btn-primary';
        }

        // =====================================================================
        // 独立放大「自定义专属分词表」悬浮管理面板（A-Z拼音分组 + 底部添加自动排序 + 批量编辑）
        // =====================================================================
        let dictWinOpen = false;
        let dictWinTab = 'words'; // 'words' | 'ignore'
        let dictWinBulkMode = false;
        let dictFreshWords = new Set();
        let dictFreshTimer = null;

        const dictWinCountPill = el('span', { className: 'status-pill blue' }, '全局通用');
        const dictWinDockBtn = el('button', {
            className: 'icon-btn dock-toggle-btn',
            type: 'button',
            title: '切换停靠合并/独立窗口'
        }, svgIcon(['M4 4h16v16H4z', 'M9 4v16'], 14));
        const dictWinCloseBtn = el('button', {
            className: 'icon-btn',
            type: 'button',
            title: '关闭分词表面板',
            onClick: () => setDictWinOpen(false)
        }, svgIcon(['M18 6L6 18', 'M6 6l12 12'], 15));

        const dictTabBtns = new Map();
        const dictTabBar = el('div', { className: 'seg-bar two', role: 'tablist', 'aria-label': '切换专属词或忽略词' });
        for (const [val, lbl] of [['words', '专属保留词'], ['ignore', '屏蔽忽略词']]) {
            const b = el('button', {
                className: `seg-btn${val === dictWinTab ? ' active' : ''}`,
                type: 'button',
                onClick: () => {
                    if (dictWinTab === val) return;
                    dictWinTab = val;
                    for (const [k, btn] of dictTabBtns) btn.classList.toggle('active', k === val);
                    renderDictWin(true);
                }
            }, lbl);
            dictTabBtns.set(val, b);
            dictTabBar.appendChild(b);
        }
        const dictBulkToggleBtn = el('button', {
            className: 'btn btn-sm',
            type: 'button',
            onClick: () => {
                dictWinBulkMode = !dictWinBulkMode;
                dictBulkToggleBtn.textContent = dictWinBulkMode ? '字母分组视图' : '批量文本编辑';
                renderDictWin(true);
            }
        }, '批量文本编辑');

        const dictSearchInput = el('input', {
            className: 'input',
            type: 'search',
            placeholder: '筛选已有词条…',
            onInput: () => renderDictWin(false)
        });
        const dictAzBar = el('div', { className: 'dict-az-bar' });
        const dictGroupsScroll = el('div', { className: 'dict-groups-scroll' });

        const dictBulkTextarea = el('textarea', {
            className: 'input',
            placeholder: '每行一个词条（也可用逗号分隔），保存后自动去重并按A-Z拼音首字母排序'
        });
        const dictBulkSaveBtn = el('button', {
            className: 'btn btn-primary',
            type: 'button',
            onClick: () => {
                const cur = ChatStatsModule.getCustomDict();
                wordRankSignature = '';
                if (dictWinTab === 'words') {
                    ChatStatsModule.setCustomDict(dictBulkTextarea.value, cur.ignoreRaw);
                } else {
                    ChatStatsModule.setCustomDict(cur.wordsRaw, dictBulkTextarea.value);
                }
                renderDictWin(true);
            }
        }, '保存并按A-Z排序重算榜单');
        const dictBulkWrap = el('div', { className: 'dict-bulk-wrap', hidden: true },
            dictBulkTextarea,
            el('div', { className: 'btn-row' }, dictBulkSaveBtn)
        );

        const dictAddInput = el('input', {
            className: 'input',
            type: 'text',
            placeholder: '输入新词条（逗号可一次添加多个），回车自动按A-Z拼音排序…'
        });
        function submitDictAdd() {
            const raw = dictAddInput.value.trim();
            if (!raw) return;
            wordRankSignature = '';
            const res = ChatStatsModule.addDictWords(dictWinTab, raw);
            if (res.added.length) {
                dictAddInput.value = '';
                dictFreshWords = new Set(res.added.map(w => w.toLowerCase()));
                clearTimeout(dictFreshTimer);
                dictFreshTimer = setTimeout(() => {
                    dictFreshWords.clear();
                }, 2200);
                renderDictWin(true);
                const firstKey = res.added[0].toLowerCase();
                const targetTag = [...dictGroupsScroll.querySelectorAll('.dict-tag')].find(t => t.dataset.wordKey === firstKey);
                targetTag?.scrollIntoView({ behavior: 'smooth', block: 'center' });
            }
        }
        dictAddInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                submitDictAdd();
            }
        });
        const dictAddBtn = el('button', {
            className: 'btn btn-sm btn-primary',
            type: 'button',
            onClick: submitDictAdd
        }, '添加并排序');
        const dictAddBar = el('div', { className: 'dict-add-bar' }, dictAddInput, dictAddBtn);

        const dictWinHead = el('header', { className: 'dm-win-head', title: '拖动标题栏可移动、拖出独立窗口或吸合停靠' },
            el('div', { className: 'dm-win-title-group' },
                el('span', { className: 'dm-win-title' }, '专属分词表管理'),
                dictWinCountPill
            ),
            el('div', { className: 'dm-win-controls' }, dictWinDockBtn, dictWinCloseBtn)
        );

        const dictWin = el('section', {
            id: 'dict-win',
            className: 'dock-subwin',
            hidden: true,
            style: 'pointer-events:auto;'
        },
            dictWinHead,
            el('div', { className: 'dict-win-body' },
                el('div', { className: 'dict-toolbar' }, dictTabBar, dictBulkToggleBtn),
                dictSearchInput,
                dictAzBar,
                dictGroupsScroll,
                dictBulkWrap,
                dictAddBar
            ),
            ...['n', 's', 'e', 'w', 'nw', 'ne', 'sw', 'se'].map(dir =>
                el('div', { className: `rz-handle rz-${dir}`, dataset: { dir }, title: dir === 'se' ? '拖动边缘或边角调整窗口大小' : '' })
            )
        );

        function setDictWinOpen(open) {
            dictWinOpen = Boolean(open);
            if (dictWinOpen) {
                DockManager.show('dict');
                renderDictWin(true);
            } else {
                DockManager.hide('dict');
            }
            openDictWinBtn.textContent = dictWinOpen ? '收起专属分词表面板' : '展开专属分词表面板';
        }

        function renderDictWin(syncBulk = false) {
            if (!dictWinOpen) return;
            const dict = ChatStatsModule.getCustomDict();
            dictTabBtns.get('words').textContent = `专属保留词(${dict.wordCount})`;
            dictTabBtns.get('ignore').textContent = `屏蔽忽略词(${dict.ignoreCount})`;
            dictWinCountPill.textContent = `共${dict.wordCount + dict.ignoreCount}词`;

            const activeList = dictWinTab === 'words' ? dict.words : dict.ignore;
            dictSearchInput.hidden = dictWinBulkMode;
            dictAzBar.hidden = dictWinBulkMode;
            dictGroupsScroll.hidden = dictWinBulkMode;
            dictAddBar.hidden = dictWinBulkMode;
            dictBulkWrap.hidden = !dictWinBulkMode;

            if (dictWinBulkMode) {
                if (syncBulk || shadow.activeElement !== dictBulkTextarea) {
                    dictBulkTextarea.value = dictWinTab === 'words' ? dict.wordsRaw : dict.ignoreRaw;
                }
                return;
            }

            const q = dictSearchInput.value.trim().toLowerCase();
            const filtered = q ? activeList.filter(w => w.toLowerCase().includes(q)) : activeList;

            const groups = new Map();
            for (const word of filtered) {
                const letter = ChatStatsModule.getWordInitialLetter(word);
                if (!groups.has(letter)) groups.set(letter, []);
                groups.get(letter).push(word);
            }
            const orderedLetters = [...groups.keys()].sort((a, b) => (a === '#' ? '{' : a).localeCompare(b === '#' ? '{' : b));

            dictAzBar.replaceChildren();
            if (!orderedLetters.length) {
                dictAzBar.hidden = true;
            } else {
                dictAzBar.hidden = false;
                for (const letter of orderedLetters) {
                    dictAzBar.appendChild(el('button', {
                        className: 'dict-az-btn',
                        type: 'button',
                        title: `跳转到${letter}组`,
                        onClick: () => {
                            const sec = dictGroupsScroll.querySelector(`[data-letter="${letter}"]`);
                            sec?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                        }
                    }, letter));
                }
            }

            dictGroupsScroll.replaceChildren();
            if (!orderedLetters.length) {
                dictGroupsScroll.appendChild(el('div', { className: 'empty-hint' },
                    q ? '没有匹配的词条' : (dictWinTab === 'words' ? '暂无专属词条，可在最下方输入添加（自动按A-Z拼音排序）' : '暂无屏蔽忽略词')
                ));
                return;
            }

            const frag = document.createDocumentFragment();
            for (const letter of orderedLetters) {
                const words = groups.get(letter);
                frag.appendChild(
                    el('div', { className: 'dict-group', dataset: { letter } },
                        el('div', { className: 'dict-group-head' },
                            el('span', { className: 'dict-letter-badge' }, letter),
                            el('span', { className: 'dict-group-cnt' }, `${words.length}词`)
                        ),
                        el('div', { className: 'dict-tags' },
                            ...words.map(word => {
                                const wKey = word.toLowerCase();
                                return el('span', {
                                    className: `dict-tag${dictFreshWords.has(wKey) ? ' fresh' : ''}`,
                                    dataset: { wordKey: wKey }
                                },
                                    document.createTextNode(word),
                                    el('button', {
                                        className: 'dict-tag-del',
                                        type: 'button',
                                        title: `删除「${word}」`,
                                        onClick: () => {
                                            wordRankSignature = '';
                                            ChatStatsModule.removeDictWord(dictWinTab, word);
                                            renderDictWin(true);
                                        }
                                    }, '×')
                                );
                            })
                        )
                    )
                );
            }
            dictGroupsScroll.appendChild(frag);
        }

        // =====================================================================
        // Tab 3 & Tab 4: 独立「礼物/大航海」与「SC」概览页 + 可停靠/独立实时流窗口
        // =====================================================================
        const REC_STREAM_LIMIT = 200;
        let recordsRoom = '';
        let recordsScene = '';
        let recordsRevision = -1;
        let recordsRequest = 0;
        let recordsLoading = false;
        let recordsAllCache = [];

        function recordPriceValue(item) {
            return item && item.price != null && Number.isFinite(Number(item.price)) ? Number(item.price) : 0;
        }

        function getGiftColorTier(priceNum, isGuard, guardLevel, isFree) {
            if (isGuard) {
                if (guardLevel === 1) return 'gift-g1';
                if (guardLevel === 2) return 'gift-g2';
                return 'gift-g3';
            }
            if (isFree) return 'gift-t0';
            if (priceNum != null && priceNum > 0) {
                if (priceNum >= 1000) return 'gift-t5';
                if (priceNum >= 200) return 'gift-t4';
                if (priceNum >= 50) return 'gift-t3';
                if (priceNum >= 10) return 'gift-t2';
                return 'gift-t1';
            }
            return 'gift-t0';
        }

        function getScColorTier(priceNum) {
            const p = Number(priceNum) || 0;
            if (p >= 2000) return 'sc-t6';
            if (p >= 1000) return 'sc-t5';
            if (p >= 500) return 'sc-t4';
            if (p >= 100) return 'sc-t3';
            if (p >= 50) return 'sc-t2';
            return 'sc-t1';
        }

        function createRecordBoard(opts) {
            const {
                tabId,
                winId,
                winTitle,
                cardTitle,
                allowedKinds,
                subTabs,
                amountPresets,
                legendItems,
                searchPlaceholder,
                exportPrefix,
                clearLabel,
                emptyAllText,
                footerNote,
                extraSettingsCard
            } = opts;

            const isScBoard = tabId === 'sc';
            const statusPill = el('span', { className: 'status-pill' }, '等待连接');
            const overviewCountVal = el('span', { className: 'rec-overview-val' }, '0条');
            const overviewCountLbl = el('span', { className: 'rec-overview-lbl' }, isScBoard ? '本场SC' : '本场记录·大航海0');
            const overviewMoneyVal = el('span', { className: 'rec-overview-val money' }, '¥0');
            const overviewMoneyLbl = el('span', { className: 'rec-overview-lbl' }, '本场合计金额');
            const summaryStrip = el('div', { className: 'summary-strip' });
            const listEl = el('div', { className: 'rec-win-feed' });

            let subKind = subTabs ? subTabs[0][0] : 'all';
            let sortMode = 'time_asc';
            let minAmount = 0;
            let maxAmount = null;
            let pageOffset = 0;
            let filteredCache = [];
            let clearScope = null;
            let managementRequest = 0;
            let winOpen = false;
            let winPaused = false;
            let pendingCount = 0;
            let lastTotalMatched = 0;
            let lastRenderedSig = '';
            let renderedFps = [];
            let streamCoalesceTimer = null;

            function recordFingerprint(item) {
                return `${item.key}|${item.price ?? ''}|${item.priceExact ? 1 : 0}|${item.uid || ''}|${item.uidInferred ? 1 : 0}|${item.quantity || ''}|${item.unit || ''}|${item.possibleDuplicate ? 1 : 0}|${item.text || ''}|${item.guardLevel || 0}|${item.coinType || ''}`;
            }

            function isNearBottom() {
                return (listEl.scrollHeight - listEl.clientHeight - listEl.scrollTop) <= 32;
            }

            let segBar = null;
            if (subTabs) {
                const segBtns = new Map();
                segBar = el('div', { className: 'seg-bar', role: 'tablist', 'aria-label': cardTitle + '子类型筛选' });
                for (const [val, lbl] of subTabs) {
                    const b = el('button', {
                        className: `seg-btn${val === subKind ? ' active' : ''}`,
                        type: 'button',
                        onClick: () => {
                            if (subKind === val) return;
                            subKind = val;
                            pageOffset = 0;
                            for (const [k, btn] of segBtns) btn.classList.toggle('active', k === val);
                            applyAndRender(true);
                        }
                    }, lbl);
                    segBtns.set(val, b);
                    segBar.appendChild(b);
                }
            }

            const sortSelect = el('select', {
                className: 'input',
                'aria-label': '排序方式',
                onChange: () => {
                    sortMode = sortSelect.value;
                    pageOffset = 0;
                    pendingCount = 0;
                    newBanner.hidden = true;
                    applyAndRender(true);
                }
            },
                el('option', { value: 'time_asc' }, '时间正序（实时在下）'),
                el('option', { value: 'time_desc' }, '时间倒序（最新在上）'),
                el('option', { value: 'price_desc' }, '金额从高到低'),
                el('option', { value: 'price_asc' }, '金额从低到高')
            );

            const minInput = el('input', {
                className: 'input tabular',
                type: 'number',
                min: '0',
                step: 'any',
                placeholder: '最低金额¥（选填）',
                onInput: () => {
                    const raw = minInput.value.trim();
                    minAmount = raw === '' ? 0 : Math.max(0, Number(raw) || 0);
                    pageOffset = 0;
                    syncChips();
                    applyAndRender(true);
                }
            });
            const maxInput = el('input', {
                className: 'input tabular',
                type: 'number',
                min: '0',
                step: 'any',
                placeholder: '最高金额¥（选填）',
                onInput: () => {
                    const raw = maxInput.value.trim();
                    const parsed = Number(raw);
                    maxAmount = raw === '' || !Number.isFinite(parsed) ? null : Math.max(0, parsed);
                    pageOffset = 0;
                    syncChips();
                    applyAndRender(true);
                }
            });

            const chipBtns = new Map();
            const chipRow = el('div', { className: 'chip-row' });
            function syncChips() {
                for (const [val, btn] of chipBtns) {
                    btn.classList.toggle('active', maxAmount === null && Math.abs(minAmount - val) < 0.001);
                }
            }
            for (const [val, lbl] of amountPresets) {
                const chip = el('button', {
                    className: `chip-btn${val === 0 ? ' active' : ''}`,
                    type: 'button',
                    onClick: () => {
                        minAmount = val;
                        minInput.value = val === 0 ? '' : String(val);
                        if (val === 0) {
                            maxAmount = null;
                            maxInput.value = '';
                        }
                        pageOffset = 0;
                        syncChips();
                        applyAndRender(true);
                    }
                }, lbl);
                chipBtns.set(val, chip);
                chipRow.appendChild(chip);
            }

            const searchInput = el('input', {
                className: 'input',
                type: 'search',
                placeholder: searchPlaceholder,
                onInput: () => {
                    pageOffset = 0;
                    applyAndRender(true);
                }
            });

            const triggerExport = () => void openSceneExport(tabId, () => {
                const term = searchInput.value.trim().toLowerCase();
                return {
                    prefix: exportPrefix,
                    apply: rows => filterRecords(rows, { term, subKind, minAmount, maxAmount, sortMode })
                };
            });

            const refreshBtn = el('button', {
                className: 'btn btn-sm', type: 'button',
                onClick: () => {
                    pageOffset = 0;
                    void loadRoomRecords(true, tabId);
                }
            }, '刷新最新');
            const winRefreshBtn = el('button', {
                className: 'btn btn-sm', type: 'button',
                onClick: () => {
                    pageOffset = 0;
                    void loadRoomRecords(true, tabId);
                }
            }, '刷新');
            const exportBtn = el('button', {
                className: 'btn btn-sm btn-blue', type: 'button',
                onClick: triggerExport
            }, '导出筛选CSV');
            const winExportBtn = el('button', {
                className: 'btn btn-sm btn-blue', type: 'button',
                onClick: triggerExport
            }, '导出筛选CSV');

            const olderBtn = el('button', {
                className: 'btn btn-sm', type: 'button', hidden: true,
                onClick: () => {
                    pageOffset += REC_STREAM_LIMIT;
                    renderStream(true);
                }
            }, '较早');
            const newerBtn = el('button', {
                className: 'btn btn-sm', type: 'button', hidden: true,
                onClick: () => {
                    pageOffset = Math.max(0, pageOffset - REC_STREAM_LIMIT);
                    renderStream(true);
                }
            }, '较新');
            const footInfo = el('span', { className: 'card-sub tabular' }, '显示最新0/0条');

            const newBanner = el('button', {
                className: 'dm-new-banner',
                type: 'button',
                hidden: true,
                onClick: () => {
                    winPaused = false;
                    winPauseBtn.style.color = '';
                    pendingCount = 0;
                    pageOffset = 0;
                    newBanner.hidden = true;
                    renderStream(true);
                }
            }, isScBoard ? '↓有新SC，点击回到最下方' : '↓有新礼物，点击回到最下方');

            listEl.addEventListener('scroll', () => {
                if (sortMode === 'time_asc' && !winPaused && isNearBottom() && pendingCount > 0) {
                    pendingCount = 0;
                    newBanner.hidden = true;
                    renderStream(true);
                }
            });

            let filtersUserChoice = null; // null = 自动（上下分栏时默认收起筛选以腾出展示空间）
            let filtersExpanded = true;
            const filterControlsEl = el('div', { className: 'rec-win-filters-inner' },
                segBar,
                sortSelect,
                el('div', { className: 'rec-amount-range' },
                    minInput,
                    el('span', { className: 'rec-amount-sep' }, '–'),
                    maxInput
                ),
                chipRow,
                searchInput
            );
            function applyFiltersVisibility() {
                filterControlsEl.hidden = !filtersExpanded;
                winFilterBtn.classList.toggle('active', filtersExpanded);
                winFilterBtn.title = filtersExpanded ? '收起筛选与搜索栏（显示更多记录）' : '展开筛选与搜索栏';
            }
            const winFilterBtn = el('button', {
                className: 'icon-btn dock-filter-btn active',
                type: 'button',
                title: '收起筛选与搜索栏（显示更多记录）',
                onClick: () => {
                    filtersExpanded = !filtersExpanded;
                    filtersUserChoice = filtersExpanded;
                    applyFiltersVisibility();
                }
            }, svgIcon('M22 3H2l8 9.46V19l4 2v-8.54L22 3z', 13));

            const winCountPill = el('span', { className: 'status-pill ok live-dot' }, '实时·0');
            const winPauseBtn = el('button', {
                className: 'icon-btn',
                type: 'button',
                title: '暂停/恢复实时自动滚动',
                onClick: () => {
                    winPaused = !winPaused;
                    winPauseBtn.style.color = winPaused ? 'var(--warn)' : '';
                    if (!winPaused) {
                        pendingCount = 0;
                        newBanner.hidden = true;
                        renderStream(true);
                    } else {
                        updateWinPill();
                    }
                }
            }, svgIcon(['M10 4H6v16h4V4z', 'M18 4h-4v16h4V4z'], 13));
            const winDockBtn = el('button', {
                className: 'icon-btn dock-toggle-btn',
                type: 'button',
                title: '切换停靠合并/独立窗口'
            }, svgIcon(['M4 4h16v16H4z', 'M9 4v16'], 14));
            const winCloseBtn = el('button', {
                className: 'icon-btn',
                type: 'button',
                title: `关闭${winTitle}`,
                onClick: () => setWinOpen(false)
            }, svgIcon(['M18 6L6 18', 'M6 6l12 12'], 15));

            const winHead = el('header', { className: 'dm-win-head', title: '拖动标题栏可移动、拖出独立窗口或吸合停靠' },
                el('div', { className: 'dm-win-title-group' },
                    el('span', { className: 'dm-win-title' }, winTitle),
                    winCountPill
                ),
                el('div', { className: 'dm-win-controls' }, winFilterBtn, winPauseBtn, winDockBtn, winCloseBtn)
            );

            const clearStatus = el('p', { className: 'card-sub', role: 'status' });
            const clearLabelText = isScBoard ? 'SC记录' : '礼物与大航海记录';
            const cancelClearBtn = el('button', { className: 'btn btn-sm', type: 'button', hidden: true }, '取消');

            function resetClear() {
                managementRequest++;
                clearScope = null;
                clearBtn.textContent = clearLabel;
                clearBtn.disabled = false;
                clearStatus.textContent = '';
                cancelClearBtn.hidden = true;
            }

            const clearBtn = el('button', {
                className: 'btn btn-sm btn-danger', type: 'button',
                onClick: async () => {
                    const target = recordsRoom;
                    const sceneId = recordsScene;
                    if (!target || target !== getLiveRoomId() || !sceneId) return;
                    const request = ++managementRequest;
                    clearBtn.disabled = true;
                    try {
                        const result = await LiveRecordsModule.manageRoomRecords(target, sceneId, allowedKinds, clearScope);
                        if (request !== managementRequest || target !== recordsRoom || target !== getLiveRoomId() || sceneId !== recordsScene) return;
                        if (result.deleted) {
                            resetClear();
                            pageOffset = 0;
                            void loadRoomRecords(false);
                            showToast(`已清空房间${target}本场的${result.count}条本地${clearLabelText}`, 'success');
                        } else if (!result.count) {
                            resetClear();
                            clearStatus.textContent = '该房间没有此类本地记录。';
                        } else {
                            const changed = Boolean(clearScope);
                            clearScope = { count: result.count, visibleCount: result.visibleCount };
                            const count = result.count.toLocaleString('zh-CN');
                            const visible = result.visibleCount.toLocaleString('zh-CN');
                            clearBtn.textContent = `确认清空${count}条本地记录`;
                            const explanation = result.count === result.visibleCount ? ''
                                : `页面合并重复或过滤无效记录后显示${visible}条。`;
                            clearStatus.textContent = `${changed ? '记录数量已变化，请重新确认。' : ''}本次将删除房间${target}本场的全部${count}条本地${clearLabelText}，包含筛选结果以外的记录。${explanation}`;
                            cancelClearBtn.hidden = false;
                        }
                    } catch {
                        if (request !== managementRequest) return;
                        resetClear();
                        clearStatus.textContent = '无法读取或清空本地记录。';
                    } finally {
                        if (request === managementRequest) clearBtn.disabled = false;
                    }
                }
            }, clearLabel);
            cancelClearBtn.addEventListener('click', resetClear);
            const recordManagement = el('details', { className: 'fold' },
                el('summary', {}, '记录管理'),
                el('p', { className: 'card-sub' }, `管理本场直播的全部${clearLabelText}。`),
                clearStatus,
                el('div', { className: 'btn-row' }, clearBtn, cancelClearBtn)
            );
            recordManagement.addEventListener('toggle', () => {
                if (!recordManagement.open) resetClear();
            });

            const openWinBtn = el('button', {
                className: 'btn btn-primary',
                type: 'button',
                onClick: () => setWinOpen(!winOpen)
            }, `打开${winTitle}(0)`);

            const win = el('section', {
                id: winId,
                className: 'dock-subwin',
                hidden: true,
                style: 'pointer-events:auto;'
            },
                winHead,
                el('div', { className: 'dm-win-body' },
                    el('div', { className: 'rec-win-filters' },
                        filterControlsEl,
                        summaryStrip
                    ),
                    listEl,
                    newBanner,
                    el('div', { className: 'dm-win-foot' }, footInfo, newerBtn, olderBtn, winRefreshBtn, winExportBtn)
                ),
                ...['n', 's', 'e', 'w', 'nw', 'ne', 'sw', 'se'].map(dir =>
                    el('div', { className: `rz-handle rz-${dir}`, dataset: { dir }, title: dir === 'se' ? '拖动边缘或边角调整窗口大小' : '' })
                )
            );

            function filterRecords(records, { term, subKind, minAmount, maxAmount = null, sortMode }) {
                const kindSet = new Set(allowedKinds);
                const list = records.filter(item => {
                    if (!kindSet.has(item.kind)) return false;
                    if (subKind !== 'all' && item.kind !== subKind) return false;
                    const p = recordPriceValue(item);
                    if (minAmount > 0 && p < minAmount) return false;
                    if (maxAmount !== null && p > maxAmount) return false;
                    if (term) {
                        const hay = `${item.user || ''} ${item.uid || ''} ${item.medalName || ''} ${item.text || ''}`.toLowerCase();
                        if (!hay.includes(term)) return false;
                    }
                    return true;
                });

                if (sortMode === 'time_asc') {
                    list.sort((a, b) => a.time - b.time || String(a.key).localeCompare(String(b.key)));
                } else if (sortMode === 'price_desc') {
                    list.sort((a, b) => recordPriceValue(b) - recordPriceValue(a) || b.time - a.time);
                } else if (sortMode === 'price_asc') {
                    list.sort((a, b) => recordPriceValue(a) - recordPriceValue(b) || b.time - a.time);
                } else {
                    list.sort((a, b) => b.time - a.time || String(b.key).localeCompare(String(a.key)));
                }

                return list;
            }

            function updateWinPill() {
                const count = filteredCache.length;
                if (winPaused) {
                    winCountPill.textContent = `已暂停·${count}`;
                    winCountPill.className = 'status-pill warn';
                } else {
                    winCountPill.textContent = `实时·${count}`;
                    winCountPill.className = 'status-pill ok live-dot';
                }
            }

            function updateLauncherBtn(boardTotal) {
                openWinBtn.textContent = winOpen
                    ? `关闭${winTitle}(${boardTotal})`
                    : `打开${winTitle}(${boardTotal})`;
                openWinBtn.className = winOpen ? 'btn' : 'btn btn-primary';
            }

            function buildCard(item) {
                const isSc = item.kind === 'sc';
                const isGuard = item.kind === 'guard';
                const priceNum = item.price != null && Number.isFinite(Number(item.price)) ? Number(item.price) : null;
                const isFree = !isSc && !isGuard && (item.coinType === 'silver' || !priceNum || priceNum <= 0);
                const timeStr = formatCompactDateTime(item.time);

                let tierCls;
                let pillText;
                if (isSc) {
                    tierCls = getScColorTier(priceNum);
                    pillText = 'SC';
                } else if (isGuard) {
                    const lv = item.guardLevel || 3;
                    tierCls = getGiftColorTier(priceNum, true, lv, false);
                    pillText = item.text || (lv === 1 ? '总督' : lv === 2 ? '提督' : '舰长');
                } else {
                    tierCls = getGiftColorTier(priceNum, false, 0, isFree);
                    pillText = isFree
                        ? '免费礼物'
                        : item.isBlind
                        ? '盲盒礼物'
                        : item.bagValued
                        ? '背包礼物'
                        : '付费礼物';
                }

                const cardCls = `rec-card ${isSc ? 'sc' : isGuard ? 'guard' : 'gift'} ${tierCls}`;
                const pillCls = `rec-pill ${tierCls}`;

                let priceLabel = null;
                if (isSc && priceNum != null) {
                    priceLabel = el('span', { className: 'rec-price' }, formatYuan(priceNum) || '¥0');
                } else if (!isSc && priceNum > 0) {
                    const isEstimated = isGuard && item.priceExact === false;
                    priceLabel = el('span', {
                        className: 'rec-price',
                        title: isEstimated ? '来自GUARD_BUY标价；如有包月优惠以实际支付为准' : ''
                    },
                        isEstimated ? el('span', { className: 'rec-price-prefix' }, '标价') : null,
                        formatYuan(priceNum)
                    );
                }

                return el('div', { className: cardCls },
                    el('div', { className: 'rec-top' },
                        el('div', { className: 'rec-badges' },
                            el('span', { className: pillCls }, pillText),
                            item.possibleDuplicate ? el('span', { className: 'rec-pill warning-pill', title: '相近时间出现无法确认是否属于同一事件的记录' }, '疑似重复') : null
                        ),
                        el('div', { className: 'rec-right' },
                            priceLabel,
                            el('span', { className: 'rec-time', title: new Date(item.time).toLocaleString('zh-CN', { hour12: false }) }, timeStr)
                        )
                    ),
                    el('div', { className: 'rec-user-row' },
                        ...buildUserBadgeNodes(item),
                        userTimelineButton(item, 'rec-user', recordsRoom),
                        item.uid ? el('span', { className: 'rec-uid' }, `UID${item.uid}`) : null
                    ),
                    isSc
                        ? el('div', { className: 'rec-sc-bubble' }, item.text || '（无文字）')
                        : el('div', { className: 'rec-gift-detail' },
                            document.createTextNode(isGuard ? `开通/续费${item.text || '舰长'}` : item.text),
                            el('span', { className: 'rec-gift-qty' }, isGuard ? `×${item.quantity || 1}${item.unit || '月'}` : `×${item.quantity}`)
                        )
                );
            }

            function renderStream(force = false) {
                if (streamCoalesceTimer) {
                    clearTimeout(streamCoalesceTimer);
                    streamCoalesceTimer = null;
                }
                updateWinPill();
                if (!winOpen) return;

                const total = filteredCache.length;
                const isLiveOrder = sortMode === 'time_asc';
                const nearBottom = isNearBottom();
                const delta = Math.max(0, total - lastTotalMatched);
                lastTotalMatched = total;

                const userPaused = winPaused;
                const scrollPaused = isLiveOrder && (pageOffset > 0 || !nearBottom);
                if (!force && (userPaused || scrollPaused)) {
                    if (delta > 0) {
                        pendingCount += delta;
                        newBanner.textContent = isLiveOrder
                            ? (isScBoard ? `↓有${pendingCount}条新SC，点击回到最下方` : `↓有${pendingCount}条新礼物，点击回到最下方`)
                            : (isScBoard ? `有${pendingCount}条新SC，点击恢复更新` : `有${pendingCount}条新礼物，点击恢复更新`);
                        newBanner.hidden = false;
                    }
                    return;
                }

                let slice;
                if (isLiveOrder) {
                    const end = Math.max(0, total - pageOffset);
                    const start = Math.max(0, end - REC_STREAM_LIMIT);
                    slice = filteredCache.slice(start, end);
                    olderBtn.hidden = start <= 0;
                    newerBtn.hidden = pageOffset <= 0;
                    footInfo.textContent = total > REC_STREAM_LIMIT
                        ? `显示${start + 1}-${end}/${total}条`
                        : `显示最新${slice.length}/${total}条`;
                } else {
                    const start = Math.min(pageOffset, Math.max(0, total - 1));
                    const end = Math.min(total, start + REC_STREAM_LIMIT);
                    slice = filteredCache.slice(start, end);
                    newerBtn.hidden = start <= 0;
                    olderBtn.hidden = end >= total;
                    footInfo.textContent = total > REC_STREAM_LIMIT
                        ? `显示${start + 1}-${end}/${total}条`
                        : `共${total}条`;
                }

                const nextFps = slice.map(recordFingerprint);
                const sig = `${recordsRoom}|${recordsScene}|${sortMode}|${pageOffset}|${total}|${nextFps.join('\n')}`;
                if (!force && sig === lastRenderedSig) return;

                if (!slice.length) {
                    lastRenderedSig = sig;
                    renderedFps = [];
                    const hasAnyForBoard = recordsAllCache.some(x => allowedKinds.includes(x.kind));
                    const freeNotice = tabId === 'gifts' && !hasAnyForBoard && Config.get('ignoreFreeGifts')
                        ? '当前已开启「忽略免费礼物」，如需查看免费/背包礼物请在主面板关闭该选项。'
                        : emptyAllText;
                    listEl.replaceChildren(el('div', { className: 'empty-hint' },
                        hasAnyForBoard ? '当前筛选或搜索条件下暂无匹配记录。' : freeNotice
                    ));
                    return;
                }

                // 实时正序尾部增量追加：当已有卡片内容完全未变、仅末尾新增记录时，只追加新卡片并裁剪顶部溢出，避免整页重建
                let incrementalDone = false;
                if (!force && isLiveOrder && pageOffset === 0 && renderedFps.length > 0 && listEl.children.length === renderedFps.length) {
                    const firstNewFp = nextFps[0];
                    const shift = renderedFps.indexOf(firstNewFp);
                    if (shift >= 0) {
                        const overlap = renderedFps.length - shift;
                        if (overlap > 0 && overlap <= nextFps.length) {
                            let prefixMatch = true;
                            for (let i = 0; i < overlap; i++) {
                                if (renderedFps[shift + i] !== nextFps[i]) {
                                    prefixMatch = false;
                                    break;
                                }
                            }
                            if (prefixMatch) {
                                for (let i = 0; i < shift; i++) {
                                    if (listEl.firstElementChild) listEl.firstElementChild.remove();
                                }
                                if (overlap < slice.length) {
                                    const frag = document.createDocumentFragment();
                                    for (let i = overlap; i < slice.length; i++) frag.appendChild(buildCard(slice[i]));
                                    listEl.appendChild(frag);
                                }
                                incrementalDone = true;
                            }
                        }
                    }
                }

                if (!incrementalDone) {
                    listEl.replaceChildren(...slice.map(buildCard));
                }
                lastRenderedSig = sig;
                renderedFps = nextFps;

                if (isLiveOrder && pageOffset === 0) {
                    listEl.scrollTop = listEl.scrollHeight;
                    pendingCount = 0;
                    newBanner.hidden = true;
                } else if (force) {
                    listEl.scrollTop = 0;
                }
            }

            function scheduleStreamRender(force = false) {
                if (force || !winOpen) {
                    renderStream(force);
                    return;
                }
                if (streamCoalesceTimer) return;
                streamCoalesceTimer = setTimeout(() => {
                    streamCoalesceTimer = null;
                    renderStream(false);
                }, 250);
            }

            function applyAndRender(force = false) {
                const kindSet = new Set(allowedKinds);
                const boardAll = recordsAllCache.filter(x => kindSet.has(x.kind));
                let boardYuan = 0;
                let boardGuards = 0;
                for (const item of boardAll) {
                    if (item.kind === 'guard') boardGuards++;
                    boardYuan += recordPriceValue(item);
                }
                overviewCountVal.textContent = `${boardAll.length}条`;
                overviewCountLbl.textContent = isScBoard ? '本场SC' : `本场记录·大航海${boardGuards}`;
                overviewMoneyVal.textContent = formatYuan(boardYuan) || '¥0';
                overviewMoneyLbl.textContent = boardAll.some(x => x.possibleDuplicate) ? '本场合计·含疑似重复' : '本场合计金额';
                updateLauncherBtn(boardAll.length);

                const term = searchInput.value.trim().toLowerCase();
                const list = filterRecords(recordsAllCache, { term, subKind, minAmount, maxAmount, sortMode });
                filteredCache = list;

                let totalYuan = 0;
                let guardCount = 0;
                for (const item of list) {
                    if (item.kind === 'guard') guardCount++;
                    totalYuan += recordPriceValue(item);
                }
                const leftSummary = isScBoard
                    ? `匹配${list.length}条SC`
                    : `匹配${list.length}条·大航海${guardCount}`;
                summaryStrip.replaceChildren(
                    el('span', {}, leftSummary),
                    el('span', { className: 'summary-money' }, `合计${formatYuan(totalYuan) || '¥0'}${list.some(item => item.possibleDuplicate) ? '·含疑似重复' : ''}`)
                );
                exportBtn.disabled = !recordsRoom;
                winExportBtn.disabled = !recordsRoom;

                scheduleStreamRender(force);
            }

            function setWinOpen(open) {
                winOpen = Boolean(open);
                if (winOpen) {
                    pendingCount = 0;
                    newBanner.hidden = true;
                    pageOffset = 0;
                    lastRenderedSig = '';
                    renderedFps = [];
                    DockManager.show(tabId);
                    renderRecordsPane();
                    applyAndRender(true);
                } else {
                    if (streamCoalesceTimer) {
                        clearTimeout(streamCoalesceTimer);
                        streamCoalesceTimer = null;
                    }
                    DockManager.hide(tabId);
                    listEl.replaceChildren();
                    lastRenderedSig = '';
                    renderedFps = [];
                }
                const kindSet = new Set(allowedKinds);
                const boardTotal = recordsAllCache.filter(x => kindSet.has(x.kind)).length;
                updateLauncherBtn(boardTotal);
            }

            function updateStatus(st) {
                if (!st.enabled) {
                    statusPill.textContent = '已暂停记录';
                    statusPill.className = 'status-pill';
                } else if (st.storageError || st.receiveError) {
                    statusPill.textContent = st.storageError || st.receiveError;
                    statusPill.className = 'status-pill warn';
                } else if (st.receiving) {
                    statusPill.textContent = '实时记录中';
                    statusPill.className = 'status-pill ok live-dot';
                } else if (st.domListening) {
                    statusPill.textContent = '聊天区监听中';
                    statusPill.className = 'status-pill ok live-dot';
                } else {
                    statusPill.textContent = '等待直播流';
                    statusPill.className = 'status-pill blue';
                }
            }

            const legendStrip = legendItems?.length
                ? el('div', { className: 'tier-legend' },
                    ...legendItems.map(([color, text]) =>
                        el('span', { className: 'legend-item' },
                            el('span', { className: 'legend-dot', style: `background:${color}` }),
                            text
                        )
                    )
                )
                : null;

            const pane = el('div', { className: 'tab-pane', hidden: activeTab !== tabId },
                el('div', { className: 'card' },
                    el('div', { className: 'card-head' },
                        el('span', { className: 'card-title' }, cardTitle),
                        statusPill
                    ),
                    el('div', { className: 'rec-overview-kpis' },
                        el('div', { className: 'rec-overview-box' }, overviewCountVal, overviewCountLbl),
                        el('div', { className: 'rec-overview-box' }, overviewMoneyVal, overviewMoneyLbl)
                    ),
                    legendStrip,
                    openWinBtn,
                    el('div', { className: 'btn-row' }, refreshBtn, exportBtn),
                    el('span', { className: 'card-sub' }, footerNote)
                ),
                el('div', { className: 'card' }, recordManagement),
                extraSettingsCard || null
            );

            return {
                pane,
                win,
                winHead,
                winDockBtn,
                isOpen: () => winOpen,
                setOpen: setWinOpen,
                syncCompactMode: (compact) => {
                    if (filtersUserChoice !== null) return;
                    const next = !compact;
                    if (filtersExpanded !== next) {
                        filtersExpanded = next;
                        applyFiltersVisibility();
                    }
                },
                applyAndRender,
                updateStatus,
                setLoading: () => {
                    if (winOpen && !recordsAllCache.length) {
                        lastRenderedSig = '';
                        renderedFps = [];
                        listEl.replaceChildren(el('div', { className: 'empty-hint' }, '正在读取记录…'));
                    }
                },
                setError: () => {
                    if (winOpen) {
                        lastRenderedSig = '';
                        renderedFps = [];
                        listEl.replaceChildren(el('div', { className: 'empty-hint' }, '读取本地记录失败'));
                    }
                },
                resetRoom: () => {
                    if (streamCoalesceTimer) {
                        clearTimeout(streamCoalesceTimer);
                        streamCoalesceTimer = null;
                    }
                    pageOffset = 0;
                    filteredCache = [];
                    pendingCount = 0;
                    lastTotalMatched = 0;
                    lastRenderedSig = '';
                    renderedFps = [];
                    newBanner.hidden = true;
                    listEl.replaceChildren();
                    resetClear();
                    recordManagement.open = false;
                }
            };
        }

        const giftBoard = createRecordBoard({
            tabId: 'gifts',
            winId: 'gift-win',
            winTitle: '实时礼物窗口',
            cardTitle: '礼物与大航海记录',
            allowedKinds: ['gift', 'guard'],
            subTabs: [['all', '全部'], ['guard', '仅大航海'], ['gift', '普通礼物']],
            amountPresets: [[0, '不限金额'], [0.01, '仅付费'], [10, '≥¥10'], [100, '≥¥100'], [500, '≥¥500']],
            legendItems: [
                ['#94A3B8', '免费'],
                ['#00AEEC', '<¥10/舰长'],
                ['#FB7299', '¥10+'],
                ['#A068F1', '¥50+/提督'],
                ['#F59E0B', '¥200+'],
                ['#EF4444', '¥1000+/总督']
            ],
            searchPlaceholder: '搜索礼物名、舰长/提督/总督、用户名或UID…',
            exportPrefix: 'B站礼物大航海',
            clearLabel: '清空礼物',
            emptyAllText: '本场直播暂无礼物或大航海记录。',
            footerNote: '默认记录全部送礼（含免费/背包礼物）与大航海；清空礼物不影响SC。',
            extraSettingsCard: el('div', { className: 'card' },
                el('details', { className: 'fold' },
                    el('summary', {}, '记录过滤与开关设置'),
                    createSwitchRow('liveRecordsEnabled', '启用礼物/大航海/SC本地记录', '关闭后停止监听与写入直播间消息'),
                    createSwitchRow('ignoreFreeGifts', '忽略免费礼物（小心心/盛典门票等）', '开启后仅保存付费金瓜子礼物、大航海与SC')
                )
            )
        });

        const scBoard = createRecordBoard({
            tabId: 'sc',
            winId: 'sc-win',
            winTitle: '实时SC窗口',
            cardTitle: 'SC记录',
            allowedKinds: ['sc'],
            subTabs: null,
            amountPresets: [[0, '全部金额'], [30, '≥¥30'], [50, '≥¥50'], [100, '≥¥100'], [500, '≥¥500']],
            legendItems: [
                ['#2A60B2', '¥30+'],
                ['#427D9E', '¥50+'],
                ['#E2B52B', '¥100+'],
                ['#E07A2E', '¥500+'],
                ['#E54D4D', '¥1000+'],
                ['#AB1A32', '¥2000+']
            ],
            searchPlaceholder: '搜索SC内容关键词、用户名或UID…',
            exportPrefix: 'B站SC',
            clearLabel: '清空SC',
            emptyAllText: '本场直播暂无SC记录。',
            footerNote: '支持按留言正文关键词、用户昵称或UID在本场搜索；清空SC不影响礼物。',
            extraSettingsCard: null
        });

        const paneGifts = giftBoard.pane;
        const paneSc = scBoard.pane;
        const giftWin = giftBoard.win;
        const scWin = scBoard.win;

        // =====================================================================
        // Tab 4: 活动提醒
        // =====================================================================
        const eventsCountPill = el('span', { className: 'status-pill' }, '0项');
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
                createSwitchRow('eventTitleFlash', '新活动闪烁浏览器标签标题', '发现新活动时在标题提醒15秒')
            )
        );

        // =====================================================================
        // Tab 5: 表情增强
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
                // 仅在非直播页面展示评论区过滤项，避免在直播间造成误解
                createSwitchRow('hideLocked', '评论区隐藏无权限表情', '在视频/动态/空间评论区过滤未解锁表情', IS_LIVE_HOST),
                el('details', { className: 'fold' },
                    el('summary', {}, '高级调试选项'),
                    createSwitchRow('emoteDebug', '控制台输出调试日志', '在F12控制台打印表情权限与消息解析日志')
                )
            )
        );

        const body = el('div', { className: 'panel-body' },
            ...(IS_LIVE_HOST ? [paneLike, paneChat, paneGifts, paneSc, paneEvents, paneEmote] : [paneEmote])
        );

        const archiveScope = el('div', { className: 'archive-scope', hidden: !IS_LIVE_HOST });
        const panelHeader = el('header', { className: 'panel-header', title: '拖动标题栏可移动整个增强面板（含已停靠窗口）' },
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
            el('div', { className: 'header-actions' }, resetSizeBtn, themeBtn, closeBtn)
        );
        const localSyncCard = LocalSyncModule.card();
        const panel = el('section', {
            id: 'panel',
            hidden: true,
            style: 'pointer-events:auto;'
        },
            el('div', { className: 'panel-accent-bar' }),
            panelHeader,
            tabBar,
            toastEl,
            archiveScope,
            body,
            ...['n', 's', 'e', 'w', 'nw', 'ne', 'sw', 'se'].map(dir =>
                el('div', { className: `rz-handle rz-${dir}`, dataset: { dir }, title: dir === 'se' ? '拖动边缘或边角调整窗口大小' : '' })
            )
        );

        const TIMELINE_CHAT_LIMIT = 100;
        const TIMELINE_PAGE_SIZE = 30;
        let timelineRoom = '';
        let timelineRequest = 0;
        let timelinePage = 0;
        let timelineItems = [];
        const timelineTitle = el('h2', { id: 'timeline-title' }, '个人记录');
        const timelineScope = el('p', { className: 'card-sub' });
        const timelineList = el('div', { className: 'timeline-list', role: 'list' });
        const timelineCount = el('span', { className: 'card-sub tabular', role: 'status' });

        const timelinePrev = el('button', {
            className: 'btn btn-sm', type: 'button',
            onClick: () => { timelinePage--; renderTimeline(); }
        }, '上一页');
        const timelineNext = el('button', {
            className: 'btn btn-sm', type: 'button',
            onClick: () => { timelinePage++; renderTimeline(); }
        }, '下一页');
        const timelineClose = el('button', {
            className: 'btn btn-sm', type: 'button', autofocus: true,
            onClick: () => timelineDialog.close()
        }, '关闭');
        const timelineDialog = el('dialog', {
            className: 'timeline-dialog', 'aria-labelledby': 'timeline-title'
        },
            el('div', { className: 'card-head' }, timelineTitle, timelineClose),
            timelineScope,
            timelineList,
            el('div', { className: 'pager-bar' }, timelineCount, el('div', { className: 'btn-row' }, timelinePrev, timelineNext))
        );
        timelineDialog.addEventListener('close', () => {
            if (timelineDialog.open) return;
            timelineRequest++;
            timelineRoom = '';
            timelineItems = [];
            timelineList.replaceChildren();
        });

        function userTimelineButton(record, className, roomId) {
            const uid = String(record.uid || '').trim();
            if (!/^[1-9]\d*$/.test(uid)) {
                return el('span', { className, title: `${record.user} · 此记录缺少 UID` }, record.user);
            }
            const mainBtn = el('button', {
                className: `${className} timeline-user`, type: 'button',
                title: `查看 ${record.user}（UID${uid}）在本房间的记录`,
                onClick: () => void openUserTimeline(roomId, uid, record.user)
            }, record.user);
            const desktopBtn = el('button', {
                className: 'blt-desktop-viewer-btn', type: 'button',
                title: `在桌面端查看 ${record.user}（UID${uid}）的跨房观众画像`,
                onClick: event => {
                    event.stopPropagation();
                    const q = roomId ? `?scope=all&room=${encodeURIComponent(roomId)}` : '?scope=all';
                    LocalSyncModule.card.openDesktop(`bltbox://viewer/${encodeURIComponent(uid)}${q}`);
                }
            }, '画像↗');
            return el('span', { className: 'blt-user-inline' }, mainBtn, desktopBtn);
        }

        function renderTimeline() {
            const pageCount = Math.max(1, Math.ceil(timelineItems.length / TIMELINE_PAGE_SIZE));
            timelinePrev.disabled = timelinePage <= 0;
            timelineNext.disabled = timelinePage + 1 >= pageCount;
            timelineCount.textContent = timelineItems.length ? `共${timelineItems.length}条·第${timelinePage + 1}/${pageCount}页` : '';
            const start = timelinePage * TIMELINE_PAGE_SIZE;
            const items = timelineItems.slice(start, start + TIMELINE_PAGE_SIZE);
            if (!items.length) {
                timelineList.replaceChildren(el('p', { className: 'empty-hint' }, '当前房间没有匹配此 UID 的记录。'));
                return;
            }

            const labels = { gift: '礼物', guard: '大航海', sc: 'SC', chat: '弹幕' };
            const classes = { gift: 'blue', guard: 'warn', sc: 'pink', chat: '' };
            timelineList.replaceChildren(...items.map(item => {
                const quantity = item.kind === 'guard' ? ` ×${item.quantity || 1}${item.unit || '月'}`
                    : item.kind === 'gift' ? ` ×${item.quantity || 1}` : '';
                return el('article', { className: 'timeline-item', role: 'listitem' },
                    el('div', { className: 'rec-top' },
                        el('span', { className: `status-pill ${classes[item.kind]}` }, labels[item.kind]),
                        item.possibleDuplicate ? el('span', { className: 'rec-pill warning-pill' }, '疑似重复') : null,
                        el('time', { className: 'rec-time', datetime: new Date(item.time).toISOString() }, formatCompactDateTime(item.time))
                    ),
                    el('div', { className: 'timeline-detail' }, ...(item.kind === 'chat' ? renderDanmakuContent(item) : [item.text || '（无文字）', quantity])),
                    Number(item.price) > 0 ? el('div', { className: 'card-sub' },
                        (item.kind === 'guard' && item.priceExact === false ? '标价 ' : '') + formatYuan(Number(item.price))) : null
                );
            }));
            timelineList.scrollTop = 0;
        }

        async function openUserTimeline(roomId, uid, user) {
            if (!roomId || roomId !== getLiveRoomId()) return;
            const request = ++timelineRequest;
            const sceneId = LiveArchive.state(roomId)?.scene?.id;
            timelineRoom = roomId;
            timelinePage = 0;
            timelineItems = [];
            timelineTitle.textContent = user || '个人记录';
            timelineScope.textContent = `房间${roomId}·UID${uid}·本场送礼、大航海、SC与最近${TIMELINE_CHAT_LIMIT}条匹配弹幕`;
            timelineCount.textContent = '正在读取…';
            timelineList.replaceChildren();
            timelinePrev.disabled = true;
            timelineNext.disabled = true;
            if (!timelineDialog.open) timelineDialog.showModal();

            let records = [];
            let failed = false;
            try {
                records = await LiveRecordsModule.readUserRecords(roomId, sceneId, uid);
            } catch {
                failed = true;
            }
            if (request !== timelineRequest || !timelineDialog.open || roomId !== getLiveRoomId()
                || LiveArchive.state(roomId)?.scene?.id !== sceneId) return;
            const messages = ChatStatsModule.getFeedState().room === roomId
                ? ChatStatsModule.getFeed({ uid, limit: TIMELINE_CHAT_LIMIT }).items : [];
            timelineItems = [...records, ...messages.map(message => ({ ...message, kind: 'chat' }))]
                .sort((a, b) => b.time - a.time);
            renderTimeline();
            if (failed) timelineScope.textContent += '·读取礼物与SC历史失败';
        }

        let exportRoom = '';
        let exportRequest = 0;
        let exportSelectionSeq = 0;
        let selectedExports = [];
        const exportMetaCard = el('div', { className: 'export-meta-card', hidden: true });
        const exportStatus = el('p', { className: 'card-sub', role: 'status' });
        const exportSelect = el('select', { className: 'input export-scene-select', 'aria-label': '直播场次' });
        const exportTitle = el('h2', { id: 'export-scene-title' }, '选择导出场次');
        const exportAction = el('button', { className: 'btn btn-blue', type: 'button', disabled: true }, '导出CSV');
        const exportDialog = el('dialog', { className: 'timeline-dialog', 'aria-labelledby': 'export-scene-title' },
            el('div', { className: 'card-head' }, exportTitle, el('button', {
                className: 'btn btn-sm', type: 'button', onClick: () => exportDialog.close()
            }, '关闭')),
            exportSelect, exportMetaCard, exportStatus, exportAction
        );
        exportDialog.addEventListener('close', () => {
            if (!exportDialog.open) {
                exportRequest++;
                exportSelectionSeq++;
            }
        });

        function sceneFileLabel(time) {
            const date = new Date(time);
            const pad = number => String(number).padStart(2, '0');
            return [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())].join('-')
                + '_' + [pad(date.getHours()), pad(date.getMinutes()), pad(date.getSeconds())].join('-');
        }

        function formatExportOptionText(scene, currentSceneId) {
            if (!scene.startedAt) return scene.label;
            const timePart = new Date(scene.startedAt).toLocaleString('zh-CN', { hour12: false });
            const history = Array.isArray(scene.titleHistory) && scene.titleHistory.length ? scene.titleHistory : null;
            const latestTitle = history ? history[history.length - 1].title : (scene.title || '');
            const shortTitle = latestTitle.length > 24 ? latestTitle.slice(0, 24) + '…' : latestTitle;
            const parts = [timePart];
            if (scene.anchorName) parts.push(scene.anchorName);
            if (shortTitle) parts.push(shortTitle);
            return parts.join('·') + (scene.id === currentSceneId ? '（本场面板）' : '');
        }

        function renderExportMetaCard(scene, summary, summaryLoading = false) {
            exportMetaCard.replaceChildren();
            if (!scene) {
                exportMetaCard.hidden = true;
                return;
            }
            exportMetaCard.hidden = false;

            const current = LiveArchive.state(exportRoom);
            if (scene.anchorName) {
                exportMetaCard.appendChild(el('div', { className: 'export-meta-anchor' }, `主播：${scene.anchorName}`));
            }

            const history = Array.isArray(scene.titleHistory) && scene.titleHistory.length
                ? scene.titleHistory
                : (scene.title ? [{ title: scene.title, at: scene.startedAt || 0 }] : []);
            if (history.length) {
                const titleBox = el('div', { className: 'export-meta-titles' });
                if (history.length === 1) {
                    const item = history[0];
                    titleBox.appendChild(
                        el('div', { className: 'export-title-row' },
                            el('span', { className: 'export-title-time' }, item.at ? formatCompactDateTime(item.at) : '标题'),
                            el('span', { className: 'export-title-text' }, item.title)
                        )
                    );
                } else {
                    titleBox.appendChild(el('div', { className: 'card-sub' }, `直播标题记录（中途改题·共${history.length}个）：`));
                    history.forEach((item, idx) => {
                        const timeTag = item.at ? formatCompactDateTime(item.at) : `第${idx + 1}个`;
                        titleBox.appendChild(
                            el('div', { className: 'export-title-row' },
                                el('span', { className: 'export-title-time' }, `${idx === 0 ? '初始' : '改题'}${timeTag}`),
                                el('span', { className: 'export-title-text' }, item.title)
                            )
                        );
                    });
                }
                exportMetaCard.appendChild(titleBox);
            } else if (scene.startedAt) {
                exportMetaCard.appendChild(el('div', { className: 'card-sub' }, '直播标题：未记录（旧版场次或接口未返回）'));
            }

            const statsRow = el('div', { className: 'export-meta-stats' });
            if (summaryLoading) {
                statsRow.appendChild(el('span', { className: 'export-stat-chip' }, '正在统计本场概览…'));
            } else if (summary) {
                statsRow.append(
                    el('span', { className: 'export-stat-chip' }, `弹幕${summary.chatCount.toLocaleString('zh-CN')}条`),
                    el('span', { className: 'export-stat-chip' }, `礼物${summary.giftCount}条`),
                    el('span', { className: 'export-stat-chip' }, `大航海${summary.guardCount}`),
                    el('span', { className: 'export-stat-chip' }, `SC${summary.scCount}条`),
                    el('span', { className: 'export-stat-chip money' }, `合计${formatYuan(summary.totalYuan) || '¥0'}${summary.hasDup ? '·含疑似重复' : ''}`)
                );
            }
            if (statsRow.childElementCount) exportMetaCard.appendChild(statsRow);

            const covText = scene.startedAt
                ? LiveArchive.coverageText(current?.scene?.id === scene.id ? current : {
                    scene, live: scene.endedAt ? false : null
                })
                : '这些记录采集时未能确认直播场次。';
            exportMetaCard.appendChild(el('div', { className: 'export-meta-coverage' }, covText));
        }

        function updateExportSelection() {
            const seq = ++exportSelectionSeq;
            const scene = selectedExports.find(item => item.id === exportSelect.value);
            exportAction.disabled = !scene;
            if (!scene) {
                renderExportMetaCard(null, null, false);
                exportStatus.textContent = '请选择一场直播。';
                return;
            }
            exportStatus.textContent = '';
            renderExportMetaCard(scene, null, true);
            const targetRoom = exportRoom;
            void LiveArchive.getSceneSummary(targetRoom, scene.id).then(summary => {
                if (seq !== exportSelectionSeq || !exportDialog.open || exportRoom !== targetRoom) return;
                renderExportMetaCard(scene, summary, false);
            }).catch(() => {
                if (seq !== exportSelectionSeq || !exportDialog.open) return;
                renderExportMetaCard(scene, null, false);
            });
        }
        exportSelect.addEventListener('change', updateExportSelection);

        async function openSceneExport(kind, selection) {
            const room = getLiveRoomId();
            if (!room) return;
            const request = ++exportRequest;
            exportSelectionSeq++;
            exportRoom = room;
            exportTitle.textContent = '选择导出场次·' + (kind === 'chat' ? '弹幕' : kind === 'sc' ? 'SC' : '礼物与大航海');
            selectedExports = [];
            exportAction.disabled = true;
            exportSelect.disabled = true;
            exportSelect.replaceChildren();
            exportMetaCard.hidden = true;
            exportMetaCard.replaceChildren();
            exportStatus.textContent = '正在读取场次…';
            if (!exportDialog.open) exportDialog.showModal();
            let filter;
            exportAction.onclick = async () => {
                const scene = selectedExports.find(item => item.id === exportSelect.value);
                if (!scene || request !== exportRequest) return;
                exportStatus.textContent = '正在生成CSV…';
                exportAction.disabled = true;
                exportSelect.disabled = true;
                try {
                    if (kind === 'chat') {
                        const count = await LiveArchive.exportChats(room, scene.id, scene.label);
                        if (request === exportRequest) exportStatus.textContent = count ? '已导出' + count + '条弹幕。' : '这场直播没有弹幕归档。';
                    } else {
                        const records = await LiveRecordsModule.readSceneRecords(room, scene.id);
                        const rows = filter.apply(records);
                        if (request !== exportRequest) return;
                        LiveRecordsModule.exportRecordsCsv(room, rows, filter.prefix + '-' + scene.label);
                        exportStatus.textContent = rows.length ? '已导出' + rows.length + '条记录。' : '所选场次没有符合当前筛选条件的记录。';
                    }
                } catch {
                    if (request === exportRequest) exportStatus.textContent = '读取归档或导出失败。';
                } finally {
                    if (request === exportRequest) {
                        exportAction.disabled = false;
                        exportSelect.disabled = false;
                    }
                }
            };

            try {
                if (kind === 'chat') await LiveArchive.flushChats();
                const scenes = (await LiveArchive.listScenes(room)).reverse();
                const choices = scenes.map(scene => ({ ...scene, label: sceneFileLabel(scene.startedAt) }));
                if (await LiveArchive.hasData(room, LiveArchive.untimed, kind)) {
                    choices.push({ id: LiveArchive.untimed, label: '未识别场次' });
                }
                if (request !== exportRequest) return;
                selectedExports = choices;
                const currentSceneId = LiveArchive.state(room)?.scene?.id || '';
                exportSelect.replaceChildren(el('option', { value: '' }, '请选择一场直播'),
                    ...choices.map(scene => el('option', { value: scene.id }, formatExportOptionText(scene, currentSceneId))));
                exportSelect.value = '';
                exportSelect.disabled = !choices.length;
                exportStatus.textContent = choices.length ? '请选择一场直播。' : '该房间暂无归档场次。';
                if (selection) filter = selection();
            } catch {
                if (request === exportRequest) exportStatus.textContent = '读取归档场次失败。';
            }
        }

        const dockPreviewBadge = el('span', { className: 'dock-preview-badge' }, '松手合并');
        const dockPreviewEl = el('div', { id: 'dock-preview', hidden: true }, dockPreviewBadge);
        wrap.append(panel, danmakuWin, giftWin, scWin, dictWin, dockPreviewEl, capsule, timelineDialog, exportDialog);

        // =====================================================================
        // 主面板拖拽、8方向拉伸、4子窗口组合停靠（横向并排 + 列内上下分栏）与布局记忆
        // =====================================================================
        const POS_KEY = 'toolbox.capsulePos';
        const SIZE_KEY = 'toolbox.panelSize';
        const LAYOUT_KEY = 'toolbox.windowLayout.v1';
        const MIN_PANEL_W = 340;
        const MIN_PANEL_H = 360;
        const DETACH_THRESHOLD = 36;
        const SNAP_EDGE_DIST = 54;
        const DOCK_OVERLAP = 1; // 消除相邻边框双线

        let topWinZ = 10;
        let pos = { right: 24, bottom: 28 };
        const savedPos = gmGet(POS_KEY, null);
        if (savedPos && Number.isFinite(savedPos.right) && Number.isFinite(savedPos.bottom)) {
            pos = { right: savedPos.right, bottom: savedPos.bottom };
        }

        let panelSize = null; // { width, height } | null
        const savedSize = gmGet(SIZE_KEY, null);
        if (savedSize && Number.isFinite(savedSize.width) && Number.isFinite(savedSize.height)) {
            panelSize = { width: savedSize.width, height: savedSize.height };
        }

        const SUBWIN_IDS = ['danmaku', 'gifts', 'sc', 'dict'];
        const DEFAULT_WIN_DIMS = {
            danmaku: { dockW: 376, floatW: 396, floatH: 540, minW: 300, minH: 240 },
            gifts:   { dockW: 376, floatW: 396, floatH: 540, minW: 300, minH: 240 },
            sc:      { dockW: 376, floatW: 396, floatH: 540, minW: 300, minH: 240 },
            dict:    { dockW: 410, floatW: 480, floatH: 540, minW: 310, minH: 260 }
        };

        function createDefaultLayout() {
            const windows = {};
            for (const id of SUBWIN_IDS) {
                windows[id] = { mode: 'docked', floatRect: null, dockWidth: DEFAULT_WIN_DIMS[id].dockW, lastSlot: null };
            }
            windows.gifts.lastSlot = { side: 'left', col: 0, row: 0 };
            windows.sc.lastSlot = { side: 'left', col: 0, row: 1 };
            windows.danmaku.lastSlot = { side: 'right', col: 0, row: 0 };
            return {
                panelPos: null,
                leftCols: [['gifts', 'sc']],
                rightCols: [['danmaku']],
                windows
            };
        }

        function loadLayout() {
            const base = createDefaultLayout();
            const raw = gmGet(LAYOUT_KEY, null);
            if (!raw || typeof raw !== 'object') return base;
            if (raw.panelPos && Number.isFinite(raw.panelPos.left) && Number.isFinite(raw.panelPos.top)) {
                base.panelPos = { left: Math.round(raw.panelPos.left), top: Math.round(raw.panelPos.top) };
            }
            const seen = new Set();
            const cleanCols = (cols) => {
                if (!Array.isArray(cols)) return [];
                const out = [];
                for (const col of cols) {
                    if (!Array.isArray(col)) continue;
                    const valid = col.filter(id => SUBWIN_IDS.includes(id) && !seen.has(id));
                    valid.forEach(id => seen.add(id));
                    if (valid.length) out.push(valid);
                }
                return out;
            };
            base.leftCols = cleanCols(raw.leftCols);
            base.rightCols = cleanCols(raw.rightCols);
            if (raw.windows && typeof raw.windows === 'object') {
                for (const id of SUBWIN_IDS) {
                    const w = raw.windows[id];
                    if (!w || typeof w !== 'object') continue;
                    base.windows[id].mode = w.mode === 'floating' ? 'floating' : 'docked';
                    if (Number.isFinite(w.dockWidth)) {
                        base.windows[id].dockWidth = Math.max(DEFAULT_WIN_DIMS[id].minW, Math.min(640, Math.round(w.dockWidth)));
                    }
                    if (w.floatRect && Number.isFinite(w.floatRect.left) && Number.isFinite(w.floatRect.top)
                        && Number.isFinite(w.floatRect.width) && Number.isFinite(w.floatRect.height)) {
                        base.windows[id].floatRect = {
                            left: Math.round(w.floatRect.left),
                            top: Math.round(w.floatRect.top),
                            width: Math.round(w.floatRect.width),
                            height: Math.round(w.floatRect.height)
                        };
                    }
                    if (w.lastSlot && (w.lastSlot.side === 'left' || w.lastSlot.side === 'right')
                        && Number.isFinite(w.lastSlot.col) && Number.isFinite(w.lastSlot.row)) {
                        base.windows[id].lastSlot = {
                            side: w.lastSlot.side,
                            col: Math.max(0, Math.round(w.lastSlot.col)),
                            row: Math.max(0, Math.round(w.lastSlot.row))
                        };
                    }
                }
            }
            return base;
        }

        let winLayout = loadLayout();
        function saveLayout() {
            gmSet(LAYOUT_KEY, winLayout);
            updateResetBtnHighlight();
        }

        function updateResetBtnHighlight() {
            const hasCustom = Boolean(panelSize || winLayout.panelPos
                || SUBWIN_IDS.some(id => winLayout.windows[id].mode === 'floating' || winLayout.windows[id].floatRect));
            resetSizeBtn.style.color = hasCustom ? 'var(--pink)' : '';
        }

        function clampPanelSize(size) {
            if (!size) return null;
            const vw = window.innerWidth || 1280;
            const vh = window.innerHeight || 720;
            const maxW = Math.max(MIN_PANEL_W, vw - 24);
            const maxH = Math.max(MIN_PANEL_H, vh - 24);
            return {
                width: Math.round(Math.max(MIN_PANEL_W, Math.min(maxW, size.width))),
                height: Math.round(Math.max(MIN_PANEL_H, Math.min(maxH, size.height)))
            };
        }

        function applyPanelSize() {
            const clamped = clampPanelSize(panelSize);
            if (clamped) {
                panel.classList.add('resized');
                panel.style.width = `${clamped.width}px`;
                panel.style.height = `${clamped.height}px`;
            } else {
                panel.classList.remove('resized');
                panel.style.width = '';
                panel.style.height = '';
            }
            updateResetBtnHighlight();
            return clamped;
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
            const margin = 10;
            const clamped = applyPanelSize();

            const pw = clamped ? clamped.width : Math.round(Math.min(436, vw * 0.95));
            const measuredH = !panel.hidden ? Math.round(panel.getBoundingClientRect().height) : 0;
            const ph = clamped ? clamped.height : (measuredH > 100 ? measuredH : Math.round(Math.min(660, vh * 0.86)));

            let left;
            let top;
            if (winLayout.panelPos) {
                left = Math.max(margin, Math.min(vw - pw - margin, winLayout.panelPos.left));
                top = Math.max(margin, Math.min(vh - Math.min(ph, vh - margin * 2) - margin, winLayout.panelPos.top));
            } else if (capsule.hidden) {
                left = Math.max(margin, Math.round(vw - pw - 22));
                top = Math.max(margin, Math.min(vh - ph - margin, 72));
            } else {
                const cap = capsule.getBoundingClientRect();
                left = cap.left + cap.width / 2 > vw / 2 ? cap.right - pw : cap.left;
                left = Math.max(margin, Math.min(vw - pw - margin, left));
                const spaceAbove = cap.top - margin;
                const spaceBelow = vh - cap.bottom - margin;
                if (spaceAbove >= Math.min(ph, 440) || spaceAbove >= spaceBelow) {
                    top = Math.max(margin, Math.round(cap.top - ph - 10));
                } else {
                    top = Math.max(margin, Math.min(vh - ph - margin, Math.round(cap.bottom + 10)));
                }
            }
            panel.style.right = 'auto';
            panel.style.bottom = 'auto';
            panel.style.left = `${Math.round(left)}px`;
            panel.style.top = `${Math.round(top)}px`;
            DockManager.layoutAll();
        }

        const DockManager = (() => {
            const registry = new Map();
            const DOCK_MIN_W = 260;
            const DOCK_MIN_H = 180;
            let lastColRects = []; // { side, colIndex, rect, items: [{ id, rowIndex, rect }] }
            let lastMaxRows = 3;
            let lastMaxCols = 3;

            function register(id, spec) {
                registry.set(id, { id, ...DEFAULT_WIN_DIMS[id], ...spec, open: false, tempFloating: false });
                if (spec.dockBtn) {
                    spec.dockBtn.addEventListener('click', (e) => {
                        e.stopPropagation();
                        toggleMode(id);
                    });
                }
                bindWindowInteractions(id);
                updateDockBtnUI(id);
            }

            function getWinCfg(id) {
                return winLayout.windows[id];
            }

            function isEffectivelyDocked(id) {
                const item = registry.get(id);
                return Boolean(item && item.open && getWinCfg(id).mode === 'docked' && !item.tempFloating);
            }

            function removeFromCols(id) {
                for (const side of ['leftCols', 'rightCols']) {
                    const cols = winLayout[side];
                    for (let c = cols.length - 1; c >= 0; c--) {
                        const idx = cols[c].indexOf(id);
                        if (idx !== -1) {
                            cols[c].splice(idx, 1);
                            if (!cols[c].length) cols.splice(c, 1);
                        }
                    }
                }
            }

            function findInCols(id) {
                for (const side of ['left', 'right']) {
                    const cols = side === 'left' ? winLayout.leftCols : winLayout.rightCols;
                    for (let c = 0; c < cols.length; c++) {
                        const r = cols[c].indexOf(id);
                        if (r !== -1) return { side, col: c, row: r };
                    }
                }
                return null;
            }

            function getVisibleCols(side) {
                const cols = side === 'left' ? winLayout.leftCols : winLayout.rightCols;
                const visible = [];
                for (let c = 0; c < cols.length; c++) {
                    const ids = cols[c].filter(id => {
                        const item = registry.get(id);
                        return item && item.open && getWinCfg(id).mode === 'docked';
                    });
                    if (ids.length) visible.push({ colIndex: c, ids });
                }
                return visible;
            }

            function raiseDockedGroup() {
                const z = String(++topWinZ);
                panel.style.zIndex = z;
                for (const item of registry.values()) {
                    if (isEffectivelyDocked(item.id)) {
                        item.el.style.zIndex = z;
                    }
                }
            }

            function updateDockBtnUI(id) {
                const item = registry.get(id);
                if (!item?.dockBtn) return;
                const docked = isEffectivelyDocked(id);
                item.dockBtn.classList.toggle('is-docked-btn', docked);
                item.dockBtn.title = docked
                    ? '当前已合并停靠（点击拆出为独立窗口，或拖动标题栏拖出）'
                    : (getWinCfg(id).mode === 'docked' && item.tempFloating
                        ? '当前视口空间不足，已自动转为独立浮窗（拉宽页面将自动恢复停靠）'
                        : '当前为独立窗口（点击合并到增强面板，或拖近面板边缘吸合）');
                item.dockBtn.replaceChildren(
                    docked
                        ? svgIcon(['M15 3h6v6', 'M9 21H3v-6', 'M21 3l-7 7', 'M3 21l7-7'], 14)
                        : svgIcon(['M4 4h16v16H4z', 'M9 4v16'], 14)
                );
            }

            function placeIntoDefaultDockSlot(id) {
                removeFromCols(id);
                const cfg = getWinCfg(id);
                const vw = window.innerWidth || 1280;
                const vh = window.innerHeight || 720;
                const margin = 8;
                const pr = panelOpen ? panel.getBoundingClientRect() : { left: vw - 460, right: vw - 24, top: 60, width: 436, height: Math.min(660, vh * 0.86) };
                const totalH = Math.round(Math.min(pr.height || 520, vh - Math.max(margin, pr.top || 60) - margin));
                const maxRows = Math.max(1, Math.floor((totalH + DOCK_OVERLAP) / DOCK_MIN_H));

                // 优先恢复上次记忆的组合停靠槽位（且未超出当前列最大层数）
                if (cfg.lastSlot) {
                    const targetCols = cfg.lastSlot.side === 'left' ? winLayout.leftCols : winLayout.rightCols;
                    if (cfg.lastSlot.col < targetCols.length && targetCols[cfg.lastSlot.col].length < maxRows) {
                        const col = targetCols[cfg.lastSlot.col];
                        const row = Math.min(cfg.lastSlot.row, col.length);
                        col.splice(row, 0, id);
                        return;
                    }
                }

                const colW = cfg.dockWidth || DEFAULT_WIN_DIMS[id].dockW;
                const usedLeft = getVisibleCols('left').reduce((s, col) => s + colWidthFor(col.ids), 0);
                const usedRight = getVisibleCols('right').reduce((s, col) => s + colWidthFor(col.ids), 0);
                const freeLeft = pr.left - usedLeft - margin;
                const freeRight = vw - pr.right - usedRight - margin;

                const preferLeft = pr.left >= (vw - pr.right);
                const primarySide = preferLeft ? 'left' : 'right';
                const secondarySide = preferLeft ? 'right' : 'left';
                const primaryFree = preferLeft ? freeLeft : freeRight;
                const secondaryFree = preferLeft ? freeRight : freeLeft;

                if (primaryFree >= colW - 24) {
                    (primarySide === 'left' ? winLayout.leftCols : winLayout.rightCols).push([id]);
                } else if (secondaryFree >= colW - 24) {
                    (secondarySide === 'left' ? winLayout.leftCols : winLayout.rightCols).push([id]);
                } else {
                    // 优先并入尚未满层的已有停靠列，避免把过多窗口硬塞到同一列
                    const primaryCols = primarySide === 'left' ? winLayout.leftCols : winLayout.rightCols;
                    const secondaryCols = secondarySide === 'left' ? winLayout.leftCols : winLayout.rightCols;
                    const openCol = primaryCols.find(c => c.length < maxRows) || secondaryCols.find(c => c.length < maxRows);
                    if (openCol) {
                        openCol.push(id);
                    } else {
                        primaryCols.push([id]);
                    }
                }
            }

            function colWidthFor(ids) {
                let w = DOCK_MIN_W;
                for (const id of ids) {
                    const cfg = getWinCfg(id);
                    const def = DEFAULT_WIN_DIMS[id];
                    w = Math.max(w, cfg?.dockWidth || def.dockW);
                }
                return w;
            }

            function positionFloating(id, isTempFallback = false, fallbackIndex = 0) {
                const item = registry.get(id);
                if (!item || !item.open) return;
                item.tempFloating = Boolean(isTempFallback);
                const cfg = getWinCfg(id);
                const vw = window.innerWidth || 1280;
                const vh = window.innerHeight || 720;
                const margin = 10;
                const maxW = Math.max(260, vw - margin * 2);
                const maxH = Math.max(220, vh - margin * 2);

                let rect = isTempFallback ? null : cfg.floatRect;
                if (!rect) {
                    const w = Math.min(item.floatW, maxW);
                    const h = Math.min(item.floatH, maxH);
                    const pr = panelOpen ? panel.getBoundingClientRect() : null;
                    const stagger = fallbackIndex * 26;
                    let left = Math.round((vw - w) / 2) + stagger;
                    let top = Math.max(margin, Math.round((vh - h) / 2)) + stagger;
                    if (!isTempFallback && pr && pr.width > 0) {
                        top = Math.max(margin, Math.min(vh - h - margin, Math.round(pr.top)));
                        left = pr.left - w - 16 >= margin
                            ? Math.round(pr.left - w - 16)
                            : Math.min(vw - w - margin, Math.round(pr.right + 16));
                    } else if (isTempFallback) {
                        left = margin + 12 + stagger;
                        top = margin + 12 + stagger;
                    }
                    left = Math.max(margin, Math.min(vw - w - margin, left));
                    top = Math.max(margin, Math.min(vh - h - margin, top));
                    rect = { left: Math.round(left), top: Math.round(top), width: Math.round(w), height: Math.round(h) };
                    if (!isTempFallback) cfg.floatRect = rect;
                } else {
                    const w = Math.max(Math.min(item.minW, maxW), Math.min(maxW, rect.width));
                    const h = Math.max(Math.min(item.minH, maxH), Math.min(maxH, rect.height));
                    const left = Math.max(margin, Math.min(vw - w - margin, rect.left));
                    const top = Math.max(margin, Math.min(vh - h - margin, rect.top));
                    rect = { left: Math.round(left), top: Math.round(top), width: Math.round(w), height: Math.round(h) };
                    cfg.floatRect = rect;
                }

                item.el.classList.remove('is-docked', 'dock-tl', 'dock-bl', 'dock-tr', 'dock-br', 'dock-outer-left', 'dock-outer-right');
                item.el.style.left = `${rect.left}px`;
                item.el.style.top = `${rect.top}px`;
                item.el.style.width = `${rect.width}px`;
                item.el.style.height = `${rect.height}px`;
                item.el.hidden = false;
                if (isTempFallback) item.el.style.zIndex = String(++topWinZ);
                item.onCompactChange?.(rect.height < 420);
                updateDockBtnUI(id);
            }

            function getPanelBox() {
                const w = Math.round(panel.offsetWidth || panel.getBoundingClientRect().width || 0);
                const h = Math.round(panel.offsetHeight || panel.getBoundingClientRect().height || 0);
                const parsedLeft = parseFloat(panel.style.left);
                const parsedTop = parseFloat(panel.style.top);
                const rect = panel.getBoundingClientRect();
                const left = Number.isFinite(parsedLeft) ? Math.round(parsedLeft) : Math.round(rect.left);
                const top = Number.isFinite(parsedTop) ? Math.round(parsedTop) : Math.round(rect.top);
                return { left, top, right: left + w, bottom: top + h, width: w, height: h };
            }

            function layoutDocked() {
                lastColRects = [];
                if (!panelOpen) {
                    panel.classList.remove('dock-has-left', 'dock-has-right');
                    for (const item of registry.values()) {
                        item.tempFloating = false;
                        if (getWinCfg(item.id).mode === 'docked') {
                            item.el.hidden = true;
                        }
                    }
                    return;
                }

                const vw = window.innerWidth || 1280;
                const vh = window.innerHeight || 720;
                const margin = 8;
                const leftVis = getVisibleCols('left');
                const rightVis = getVisibleCols('right');

                if (!leftVis.length && !rightVis.length) {
                    panel.classList.remove('dock-has-left', 'dock-has-right');
                    return;
                }

                let pr = getPanelBox();
                if (!pr.width || !pr.height) return;

                const topBase = Math.round(pr.top);
                const totalH = Math.round(Math.min(pr.height, vh - topBase - margin));
                const maxRows = Math.max(1, Math.floor((totalH + DOCK_OVERLAP) / DOCK_MIN_H));
                const availW = Math.max(0, vw - pr.width - margin * 2);
                const maxCols = Math.floor((availW + DOCK_OVERLAP) / DOCK_MIN_W);
                lastMaxRows = maxRows;
                lastMaxCols = maxCols;

                // 依据视口实际可容纳的列数与单列层数进行规整排布，放不下的自动退化为独立浮窗，杜绝裁切与重叠
                const fittedLeft = [];
                const fittedRight = [];
                const spillIds = [];
                const overflowIds = [];
                let usedCols = 0;

                const collectSide = (visCols, targetArr) => {
                    for (const col of visCols) {
                        if (usedCols < maxCols) {
                            const kept = col.ids.slice(0, maxRows);
                            const extra = col.ids.slice(maxRows);
                            targetArr.push({ colIndex: col.colIndex, ids: kept });
                            usedCols++;
                            if (extra.length) spillIds.push(...extra);
                        } else {
                            overflowIds.push(...col.ids);
                        }
                    }
                };
                collectSide(leftVis, fittedLeft);
                collectSide(rightVis, fittedRight);

                // 把因单列超层溢出的窗口尽量重排到其它有空位的列，实在装不下再转为独立浮窗
                for (const id of spillIds) {
                    const slotCol = fittedLeft.find(c => c.ids.length < maxRows) || fittedRight.find(c => c.ids.length < maxRows);
                    if (slotCol) {
                        slotCol.ids.push(id);
                    } else if (usedCols < maxCols) {
                        const preferLeft = pr.left >= (vw - pr.right);
                        if (preferLeft) fittedLeft.push({ colIndex: winLayout.leftCols.length, ids: [id] });
                        else fittedRight.push({ colIndex: winLayout.rightCols.length, ids: [id] });
                        usedCols++;
                    } else {
                        overflowIds.push(id);
                    }
                }

                panel.classList.toggle('dock-has-left', fittedLeft.length > 0);
                panel.classList.toggle('dock-has-right', fittedRight.length > 0);

                if (fittedLeft.length || fittedRight.length) {
                    const leftWidths = fittedLeft.map(c => colWidthFor(c.ids));
                    const rightWidths = fittedRight.map(c => colWidthFor(c.ids));
                    const totalLeftRaw = leftWidths.reduce((a, b) => a + b - DOCK_OVERLAP, 0);
                    const totalRightRaw = rightWidths.reduce((a, b) => a + b - DOCK_OVERLAP, 0);
                    const sumCols = totalLeftRaw + totalRightRaw;

                    if (sumCols > availW && sumCols > 0) {
                        const ratio = availW / sumCols;
                        for (let i = 0; i < leftWidths.length; i++) leftWidths[i] = Math.max(DOCK_MIN_W, Math.floor(leftWidths[i] * ratio));
                        for (let i = 0; i < rightWidths.length; i++) rightWidths[i] = Math.max(DOCK_MIN_W, Math.floor(rightWidths[i] * ratio));
                    }

                    const totalLeft = leftWidths.reduce((a, b) => a + b - DOCK_OVERLAP, 0);
                    const totalRight = rightWidths.reduce((a, b) => a + b - DOCK_OVERLAP, 0);

                    // 保证主面板与两侧停靠列整体严丝合缝地留在视口内
                    const minPanelLeft = margin + totalLeft;
                    const maxPanelLeft = Math.max(minPanelLeft, vw - margin - totalRight - pr.width);
                    let panelLeft = Math.round(pr.left);
                    if (panelLeft < minPanelLeft || panelLeft > maxPanelLeft) {
                        panelLeft = Math.round(Math.max(minPanelLeft, Math.min(maxPanelLeft, panelLeft)));
                        panel.style.left = `${panelLeft}px`;
                        pr = getPanelBox();
                    }

                    const z = panel.style.zIndex || String(topWinZ);
                    const placeColumn = (side, visIndex, colObj, colW, colLeft, isOuter) => {
                        const ids = colObj.ids;
                        const n = ids.length;
                        const itemsMeta = [];
                        let curTop = topBase;
                        for (let r = 0; r < n; r++) {
                            const id = ids[r];
                            const item = registry.get(id);
                            item.tempFloating = false;
                            const h = r === n - 1
                                ? Math.max(DOCK_MIN_H, topBase + totalH - curTop)
                                : Math.max(DOCK_MIN_H, Math.round(totalH / n) + DOCK_OVERLAP);
                            const elNode = item.el;
                            elNode.hidden = false;
                            elNode.classList.add('is-docked');
                            elNode.classList.toggle('dock-outer-left', side === 'left' && isOuter);
                            elNode.classList.toggle('dock-outer-right', side === 'right' && isOuter);
                            elNode.classList.toggle('dock-tl', side === 'left' && isOuter && r === 0);
                            elNode.classList.toggle('dock-bl', side === 'left' && isOuter && r === n - 1);
                            elNode.classList.toggle('dock-tr', side === 'right' && isOuter && r === 0);
                            elNode.classList.toggle('dock-br', side === 'right' && isOuter && r === n - 1);
                            elNode.style.left = `${Math.round(colLeft)}px`;
                            elNode.style.top = `${Math.round(curTop)}px`;
                            elNode.style.width = `${Math.round(colW)}px`;
                            elNode.style.height = `${Math.round(h)}px`;
                            elNode.style.zIndex = z;
                            item.onCompactChange?.(n > 1 || h < 420);
                            updateDockBtnUI(id);
                            itemsMeta.push({
                                id,
                                rowIndex: r,
                                rect: { left: colLeft, top: curTop, right: colLeft + colW, bottom: curTop + h, width: colW, height: h }
                            });
                            curTop += h - DOCK_OVERLAP;
                        }
                        lastColRects.push({
                            side,
                            colIndex: colObj.colIndex,
                            visIndex,
                            rect: { left: colLeft, top: topBase, right: colLeft + colW, bottom: topBase + totalH, width: colW, height: totalH },
                            items: itemsMeta
                        });
                    };

                    let cursorLeft = Math.round(pr.left);
                    for (let i = 0; i < fittedLeft.length; i++) {
                        const w = leftWidths[i];
                        cursorLeft = cursorLeft - w + DOCK_OVERLAP;
                        placeColumn('left', i, fittedLeft[i], w, cursorLeft, i === fittedLeft.length - 1);
                    }

                    let cursorRight = Math.round(pr.right);
                    for (let i = 0; i < fittedRight.length; i++) {
                        const w = rightWidths[i];
                        const colLeft = cursorRight - DOCK_OVERLAP;
                        placeColumn('right', i, fittedRight[i], w, colLeft, i === fittedRight.length - 1);
                        cursorRight = colLeft + w;
                    }
                }

                // 将视口放不下的溢出窗口自动以独立浮窗安全摆放在视口内
                overflowIds.forEach((id, idx) => positionFloating(id, true, idx));
            }

            function layoutAll() {
                layoutDocked();
                for (const item of registry.values()) {
                    if (item.open && getWinCfg(item.id).mode === 'floating') {
                        positionFloating(item.id);
                    }
                }
            }

            function show(id) {
                const item = registry.get(id);
                if (!item) return;
                item.open = true;
                const cfg = getWinCfg(id);
                if (cfg.mode === 'docked' && panelOpen) {
                    if (!findInCols(id)) placeIntoDefaultDockSlot(id);
                    const slot = findInCols(id);
                    if (slot) cfg.lastSlot = slot;
                    layoutDocked();
                    raiseDockedGroup();
                    saveLayout();
                } else {
                    if (cfg.mode === 'docked' && !panelOpen) {
                        // 主面板未打开时临时按独立位置展示
                        cfg.mode = 'floating';
                    }
                    positionFloating(id);
                    item.el.style.zIndex = String(++topWinZ);
                    saveLayout();
                }
            }

            function hide(id) {
                const item = registry.get(id);
                if (!item) return;
                const slot = findInCols(id);
                if (slot) getWinCfg(id).lastSlot = slot;
                item.open = false;
                item.el.hidden = true;
                layoutDocked();
            }

            function toggleMode(id) {
                const item = registry.get(id);
                if (!item) return;
                const cfg = getWinCfg(id);
                if (isEffectivelyDocked(id)) {
                    const slot = findInCols(id);
                    if (slot) cfg.lastSlot = slot;
                    const curRect = item.el.getBoundingClientRect();
                    removeFromCols(id);
                    cfg.mode = 'floating';
                    item.tempFloating = false;
                    const vw = window.innerWidth || 1280;
                    const vh = window.innerHeight || 720;
                    const w = Math.max(Math.min(item.minW, vw - 24), Math.round(curRect.width || item.floatW));
                    const h = Math.max(Math.min(item.minH, vh - 24), Math.round(curRect.height || item.floatH));
                    const offset = (curRect.left > vw / 2 ? -24 : 24);
                    cfg.floatRect = {
                        left: Math.round(Math.max(12, Math.min(vw - w - 12, (curRect.left || 80) + offset))),
                        top: Math.round(Math.max(12, Math.min(vh - h - 12, (curRect.top || 80) + 18))),
                        width: w,
                        height: h
                    };
                    layoutDocked();
                    positionFloating(id);
                    item.el.style.zIndex = String(++topWinZ);
                    saveLayout();
                    showToast('已拆出为独立窗口，拖近主面板边缘可自动吸合', 'info');
                } else {
                    if (!panelOpen) setPanelOpen(true);
                    cfg.mode = 'docked';
                    item.tempFloating = false;
                    placeIntoDefaultDockSlot(id);
                    const slot = findInCols(id);
                    if (slot) cfg.lastSlot = slot;
                    layoutDocked();
                    raiseDockedGroup();
                    saveLayout();
                    if (item.tempFloating) {
                        showToast('当前视口空间不足，窗口暂时保持独立浮窗（拉宽页面后将自动吸合）', 'warn');
                    } else {
                        showToast('已合并停靠到增强面板', 'info');
                    }
                }
            }

            function computeDropTarget(x, y, draggedId) {
                if (!panelOpen) return null;
                const pr = panel.getBoundingClientRect();
                if (!pr.width || !pr.height) return null;
                const vw = window.innerWidth || 1280;
                const vh = window.innerHeight || 720;
                const margin = 8;
                const totalH = Math.round(Math.min(pr.height, vh - Math.round(pr.top) - margin));
                const maxRows = Math.max(1, Math.floor((totalH + DOCK_OVERLAP) / DOCK_MIN_H));
                const availW = Math.max(0, vw - pr.width - margin * 2);
                const maxCols = Math.floor((availW + DOCK_OVERLAP) / DOCK_MIN_W);
                const cfg = getWinCfg(draggedId);
                const previewW = Math.min(cfg?.dockWidth || DEFAULT_WIN_DIMS[draggedId].dockW, Math.max(DOCK_MIN_W, Math.round(vw * 0.34)));

                // 1) 优先检测悬停在已有停靠列内部 -> 列内上下分栏（严格遵守当前高度允许的最大层数）
                for (const col of lastColRects) {
                    const r = col.rect;
                    if (x >= r.left + 26 && x <= r.right - 26 && y >= r.top && y <= r.bottom) {
                        if (col.items.length >= maxRows) continue;
                        for (const entry of col.items) {
                            const ir = entry.rect;
                            if (y >= ir.top && y <= ir.bottom) {
                                const topHalf = (y - ir.top) < ir.height / 2;
                                const insertRow = topHalf ? entry.rowIndex : entry.rowIndex + 1;
                                const ph = Math.round(ir.height / 2);
                                return {
                                    type: 'stack',
                                    side: col.side,
                                    colIndex: col.colIndex,
                                    rowIndex: insertRow,
                                    label: topHalf ? '松手合并到上方分栏' : '松手合并到下方分栏',
                                    previewRect: {
                                        left: Math.round(r.left),
                                        top: Math.round(topHalf ? ir.top : ir.top + ph),
                                        width: Math.round(r.width),
                                        height: Math.max(100, Math.round(ir.height - ph))
                                    }
                                };
                            }
                        }
                    }
                }

                // 2) 检测吸附到主面板或停靠群的左右边缘 -> 横向并排新列（视口宽度放不下时不提示）
                if (lastColRects.length >= maxCols) return null;
                if (y < pr.top - 48 || y > pr.bottom + 48) return null;
                const leftCols = lastColRects.filter(c => c.side === 'left');
                const rightCols = lastColRects.filter(c => c.side === 'right');
                const outerLeft = leftCols.length ? leftCols[leftCols.length - 1].rect.left : pr.left;
                const outerRight = rightCols.length ? rightCols[rightCols.length - 1].rect.right : pr.right;

                const candidates = [
                    {
                        dist: Math.abs(x - outerLeft),
                        inZone: x >= outerLeft - 32 && x <= outerLeft + 26,
                        target: {
                            type: 'new-col',
                            side: 'left',
                            colIndex: winLayout.leftCols.length,
                            label: '松手合并到左侧并排',
                            previewRect: {
                                left: Math.max(6, Math.round(outerLeft - previewW)),
                                top: Math.round(pr.top),
                                width: previewW,
                                height: Math.round(pr.height)
                            }
                        }
                    },
                    {
                        dist: Math.abs(x - outerRight),
                        inZone: x >= outerRight - 26 && x <= outerRight + 32,
                        target: {
                            type: 'new-col',
                            side: 'right',
                            colIndex: winLayout.rightCols.length,
                            label: '松手合并到右侧并排',
                            previewRect: {
                                left: Math.min(vw - previewW - 6, Math.round(outerRight)),
                                top: Math.round(pr.top),
                                width: previewW,
                                height: Math.round(pr.height)
                            }
                        }
                    }
                ];

                if (leftCols.length) {
                    candidates.push({
                        dist: Math.abs(x - pr.left),
                        inZone: Math.abs(x - pr.left) <= 24,
                        target: {
                            type: 'new-col',
                            side: 'left',
                            colIndex: 0,
                            label: '松手紧贴主面板左侧',
                            previewRect: {
                                left: Math.max(6, Math.round(pr.left - previewW)),
                                top: Math.round(pr.top),
                                width: previewW,
                                height: Math.round(pr.height)
                            }
                        }
                    });
                }
                if (rightCols.length) {
                    candidates.push({
                        dist: Math.abs(x - pr.right),
                        inZone: Math.abs(x - pr.right) <= 24,
                        target: {
                            type: 'new-col',
                            side: 'right',
                            colIndex: 0,
                            label: '松手紧贴主面板右侧',
                            previewRect: {
                                left: Math.min(vw - previewW - 6, Math.round(pr.right)),
                                top: Math.round(pr.top),
                                width: previewW,
                                height: Math.round(pr.height)
                            }
                        }
                    });
                }

                const matched = candidates.filter(c => c.inZone && c.dist <= SNAP_EDGE_DIST).sort((a, b) => a.dist - b.dist);
                return matched[0] ? matched[0].target : null;
            }

            function renderPreview(target) {
                if (!target) {
                    dockPreviewEl.hidden = true;
                    return;
                }
                const r = target.previewRect;
                dockPreviewEl.style.left = `${r.left}px`;
                dockPreviewEl.style.top = `${r.top}px`;
                dockPreviewEl.style.width = `${r.width}px`;
                dockPreviewEl.style.height = `${r.height}px`;
                dockPreviewBadge.textContent = target.label;
                dockPreviewEl.hidden = false;
            }

            function applyDropTarget(id, target) {
                removeFromCols(id);
                const cfg = getWinCfg(id);
                cfg.mode = 'docked';
                const cols = target.side === 'left' ? winLayout.leftCols : winLayout.rightCols;
                if (target.type === 'stack' && cols[target.colIndex]) {
                    const col = cols[target.colIndex];
                    const idx = Math.max(0, Math.min(col.length, target.rowIndex));
                    col.splice(idx, 0, id);
                } else {
                    const idx = Math.max(0, Math.min(cols.length, target.colIndex));
                    cols.splice(idx, 0, [id]);
                }
                const slot = findInCols(id);
                if (slot) cfg.lastSlot = slot;
                layoutDocked();
                raiseDockedGroup();
                saveLayout();
            }

            function bindWindowInteractions(id) {
                const item = registry.get(id);
                const elNode = item.el;
                const head = item.head;

                elNode.addEventListener('pointerdown', () => {
                    if (isEffectivelyDocked(id)) raiseDockedGroup();
                    else elNode.style.zIndex = String(++topWinZ);
                });

                // 标题栏拖动：已停靠拖出 > 36px 自动分离为独立窗口；独立窗口拖近面板磁吸合并（支持横向+上下组合）
                let drag = null;
                head.addEventListener('pointerdown', (e) => {
                    if (e.button !== 0 || e.target?.closest?.('button')) return;
                    e.preventDefault();
                    const r = elNode.getBoundingClientRect();
                    drag = {
                        pointerId: e.pointerId,
                        startX: e.clientX,
                        startY: e.clientY,
                        startLeft: r.left,
                        startTop: r.top,
                        width: r.width,
                        height: r.height,
                        detached: !isEffectivelyDocked(id),
                        dropTarget: null
                    };
                    if (drag.detached) elNode.classList.add('dragging');
                    try { head.setPointerCapture?.(e.pointerId); } catch { /* ignore */ }
                });
                head.addEventListener('pointermove', (e) => {
                    if (!drag || e.pointerId !== drag.pointerId) return;
                    const dx = e.clientX - drag.startX;
                    const dy = e.clientY - drag.startY;
                    const vw = window.innerWidth || 1280;
                    const vh = window.innerHeight || 720;
                    const margin = 8;

                    if (!drag.detached) {
                        if (Math.hypot(dx, dy) < DETACH_THRESHOLD) return;
                        // 脱离停靠转为独立悬浮窗，标题栏平滑跟手
                        const cfg = getWinCfg(id);
                        const slot = findInCols(id);
                        if (slot) cfg.lastSlot = slot;
                        removeFromCols(id);
                        cfg.mode = 'floating';
                        const w = Math.max(item.minW, Math.min(vw - 24, cfg.floatRect?.width || Math.round(drag.width) || item.floatW));
                        const h = Math.max(item.minH, Math.min(vh - 24, cfg.floatRect?.height || Math.round(drag.height) || item.floatH));
                        drag.width = w;
                        drag.height = h;
                        drag.startX = e.clientX;
                        drag.startY = e.clientY;
                        drag.startLeft = Math.round(Math.max(margin, Math.min(vw - w - margin, e.clientX - w / 2)));
                        drag.startTop = Math.round(Math.max(margin, Math.min(vh - h - margin, e.clientY - 20)));
                        drag.detached = true;
                        elNode.classList.remove('is-docked', 'dock-tl', 'dock-bl', 'dock-tr', 'dock-br', 'dock-outer-left', 'dock-outer-right');
                        elNode.classList.add('dragging');
                        elNode.style.width = `${w}px`;
                        elNode.style.height = `${h}px`;
                        elNode.style.left = `${drag.startLeft}px`;
                        elNode.style.top = `${drag.startTop}px`;
                        elNode.style.zIndex = String(++topWinZ);
                        updateDockBtnUI(id);
                        layoutDocked();
                    }

                    const curDx = e.clientX - drag.startX;
                    const curDy = e.clientY - drag.startY;
                    const left = Math.round(Math.max(margin, Math.min(vw - drag.width - margin, drag.startLeft + curDx)));
                    const top = Math.round(Math.max(margin, Math.min(vh - drag.height - margin, drag.startTop + curDy)));
                    elNode.style.left = `${left}px`;
                    elNode.style.top = `${top}px`;
                    getWinCfg(id).floatRect = { left, top, width: Math.round(drag.width), height: Math.round(drag.height) };

                    drag.dropTarget = computeDropTarget(e.clientX, e.clientY, id);
                    renderPreview(drag.dropTarget);
                });
                const finishDrag = (e) => {
                    if (!drag || e.pointerId !== drag.pointerId) return;
                    const ended = drag;
                    drag = null;
                    elNode.classList.remove('dragging');
                    renderPreview(null);
                    try { head.releasePointerCapture?.(e.pointerId); } catch { /* ignore */ }
                    if (!ended.detached) return;
                    if (ended.dropTarget) {
                        applyDropTarget(id, ended.dropTarget);
                    } else {
                        if (item.tempFloating) {
                            item.tempFloating = false;
                            removeFromCols(id);
                            getWinCfg(id).mode = 'floating';
                            updateDockBtnUI(id);
                        }
                        saveLayout();
                    }
                };
                head.addEventListener('pointerup', finishDrag);
                head.addEventListener('pointercancel', finishDrag);

                // 缩放：独立窗口支持8方向缩放；停靠外侧窗口支持外边缘调列宽
                let rz = null;
                elNode.addEventListener('pointerdown', (e) => {
                    const handle = e.target?.closest?.('.rz-handle');
                    if (!handle || e.button !== 0) return;
                    e.preventDefault();
                    e.stopPropagation();
                    const r = elNode.getBoundingClientRect();
                    rz = {
                        pointerId: e.pointerId,
                        dir: handle.dataset.dir,
                        docked: isEffectivelyDocked(id),
                        startX: e.clientX,
                        startY: e.clientY,
                        startLeft: r.left,
                        startTop: r.top,
                        startRight: r.right,
                        startBottom: r.bottom,
                        startWidth: r.width,
                        startHeight: r.height
                    };
                    elNode.classList.add('resizing');
                    try { handle.setPointerCapture?.(e.pointerId); } catch { /* ignore */ }
                });
                elNode.addEventListener('pointermove', (e) => {
                    if (!rz || e.pointerId !== rz.pointerId) return;
                    const vw = window.innerWidth || 1280;
                    const vh = window.innerHeight || 720;
                    const margin = 10;
                    const dx = e.clientX - rz.startX;
                    const dy = e.clientY - rz.startY;
                    const d = rz.dir;

                    if (rz.docked) {
                        let newW = rz.startWidth;
                        if (d === 'w') newW = Math.max(item.minW, Math.min(620, rz.startWidth - dx));
                        else if (d === 'e') newW = Math.max(item.minW, Math.min(620, rz.startWidth + dx));
                        const slot = findInCols(id);
                        if (slot) {
                            const col = (slot.side === 'left' ? winLayout.leftCols : winLayout.rightCols)[slot.col];
                            for (const cid of col) getWinCfg(cid).dockWidth = Math.round(newW);
                        }
                        layoutDocked();
                        return;
                    }

                    let left = rz.startLeft;
                    let top = rz.startTop;
                    let width = rz.startWidth;
                    let height = rz.startHeight;
                    if (d.includes('e')) width = Math.max(item.minW, Math.min(vw - left - margin, rz.startWidth + dx));
                    if (d.includes('w')) {
                        width = Math.max(item.minW, Math.min(rz.startRight - margin, rz.startWidth - dx));
                        left = rz.startRight - width;
                    }
                    if (d.includes('s')) height = Math.max(item.minH, Math.min(vh - top - margin, rz.startHeight + dy));
                    if (d.includes('n')) {
                        height = Math.max(item.minH, Math.min(rz.startBottom - margin, rz.startHeight - dy));
                        top = rz.startBottom - height;
                    }
                    const rect = { left: Math.round(left), top: Math.round(top), width: Math.round(width), height: Math.round(height) };
                    getWinCfg(id).floatRect = rect;
                    elNode.style.left = `${rect.left}px`;
                    elNode.style.top = `${rect.top}px`;
                    elNode.style.width = `${rect.width}px`;
                    elNode.style.height = `${rect.height}px`;
                });
                const finishRz = (e) => {
                    if (!rz || e.pointerId !== rz.pointerId) return;
                    rz = null;
                    elNode.classList.remove('resizing');
                    saveLayout();
                };
                elNode.addEventListener('pointerup', finishRz);
                elNode.addEventListener('pointercancel', finishRz);
            }

            function resetAll() {
                winLayout = createDefaultLayout();
                panelSize = null;
                gmSet(SIZE_KEY, null);
                applyPanelSize();
                if (IS_LIVE_HOST && dictWinOpen) setDictWinOpen(false);
                if (panelOpen) {
                    positionPanel();
                    if (IS_LIVE_HOST) {
                        giftBoard.setOpen(true);
                        scBoard.setOpen(true);
                        setDmWinOpen(true);
                    }
                    positionPanel();
                } else {
                    layoutAll();
                }
                raiseDockedGroup();
                saveLayout();
                showToast('已重置为默认布局（左：礼物/SC · 中：控制面板 · 右：弹幕流）', 'info');
            }

            function onPanelVisibilityChanged(open) {
                if (open) {
                    layoutAll();
                    raiseDockedGroup();
                } else {
                    layoutDocked();
                }
            }

            return {
                register,
                show,
                hide,
                toggleMode,
                layoutDocked,
                layoutAll,
                raiseDockedGroup,
                resetAll,
                onPanelVisibilityChanged,
                getState: () => winLayout
            };
        })();

        DockManager.register('danmaku', { el: danmakuWin, head: dmWinHead, dockBtn: dmWinDockBtn });
        DockManager.register('gifts', { el: giftWin, head: giftBoard.winHead, dockBtn: giftBoard.winDockBtn, onCompactChange: giftBoard.syncCompactMode });
        DockManager.register('sc', { el: scWin, head: scBoard.winHead, dockBtn: scBoard.winDockBtn, onCompactChange: scBoard.syncCompactMode });
        DockManager.register('dict', { el: dictWin, head: dictWinHead, dockBtn: dictWinDockBtn });

        function resetPanelSize() {
            DockManager.resetAll();
        }

        gmWatch(SIZE_KEY, (_k, _old, next) => {
            if (next && Number.isFinite(next.width) && Number.isFinite(next.height)) {
                panelSize = { width: next.width, height: next.height };
            } else {
                panelSize = null;
            }
            applyPanelSize();
            if (panelOpen) positionPanel();
        });

        panel.addEventListener('pointerdown', () => { DockManager.raiseDockedGroup(); });

        // 主面板标题栏拖动（整体移动主面板 + 全部已停靠子窗口）
        let panelDragState = null;
        panelHeader.addEventListener('pointerdown', (e) => {
            if (e.button !== 0 || e.target?.closest?.('button')) return;
            e.preventDefault();
            const r = panel.getBoundingClientRect();
            panelDragState = {
                pointerId: e.pointerId,
                startX: e.clientX,
                startY: e.clientY,
                startLeft: r.left,
                startTop: r.top,
                width: r.width,
                height: r.height
            };
            panel.classList.add('dragging');
            DockManager.raiseDockedGroup();
            try { panelHeader.setPointerCapture?.(e.pointerId); } catch { /* ignore */ }
        });
        panelHeader.addEventListener('pointermove', (e) => {
            if (!panelDragState || e.pointerId !== panelDragState.pointerId) return;
            const vw = window.innerWidth || 1280;
            const vh = window.innerHeight || 720;
            const margin = 8;
            const left = Math.round(Math.max(margin, Math.min(vw - panelDragState.width - margin, panelDragState.startLeft + (e.clientX - panelDragState.startX))));
            const top = Math.round(Math.max(margin, Math.min(vh - panelDragState.height - margin, panelDragState.startTop + (e.clientY - panelDragState.startY))));
            panel.style.right = 'auto';
            panel.style.bottom = 'auto';
            panel.style.left = `${left}px`;
            panel.style.top = `${top}px`;
            winLayout.panelPos = { left, top };
            DockManager.layoutDocked();
        });
        const finishPanelDrag = (e) => {
            if (!panelDragState || e.pointerId !== panelDragState.pointerId) return;
            panelDragState = null;
            panel.classList.remove('dragging');
            try { panelHeader.releasePointerCapture?.(e.pointerId); } catch { /* ignore */ }
            saveLayout();
        };
        panelHeader.addEventListener('pointerup', finishPanelDrag);
        panelHeader.addEventListener('pointercancel', finishPanelDrag);

        // 主面板8方向拉伸交互（同步调整所有已停靠子窗口高度与边界）
        let resizeState = null;
        panel.addEventListener('pointerdown', (e) => {
            const handle = e.target?.closest?.('.rz-handle');
            if (!handle || e.button !== 0) return;
            e.preventDefault();
            e.stopPropagation();
            const rect = panel.getBoundingClientRect();
            resizeState = {
                pointerId: e.pointerId,
                dir: handle.dataset.dir,
                startX: e.clientX,
                startY: e.clientY,
                startLeft: rect.left,
                startTop: rect.top,
                startRight: rect.right,
                startBottom: rect.bottom,
                startWidth: rect.width,
                startHeight: rect.height
            };
            panel.classList.add('resizing', 'resized');
            panel.style.right = 'auto';
            panel.style.bottom = 'auto';
            panel.style.left = `${Math.round(rect.left)}px`;
            panel.style.top = `${Math.round(rect.top)}px`;
            panel.style.width = `${Math.round(rect.width)}px`;
            panel.style.height = `${Math.round(rect.height)}px`;
            try { handle.setPointerCapture?.(e.pointerId); } catch { /* ignore */ }
        });
        panel.addEventListener('pointermove', (e) => {
            if (!resizeState || e.pointerId !== resizeState.pointerId) return;
            const vw = window.innerWidth || 1280;
            const vh = window.innerHeight || 720;
            const margin = 10;
            const dx = e.clientX - resizeState.startX;
            const dy = e.clientY - resizeState.startY;
            const d = resizeState.dir;

            let left = resizeState.startLeft;
            let top = resizeState.startTop;
            let width = resizeState.startWidth;
            let height = resizeState.startHeight;

            if (d.includes('e')) {
                const maxW = vw - left - margin;
                width = Math.max(MIN_PANEL_W, Math.min(maxW, resizeState.startWidth + dx));
            }
            if (d.includes('w')) {
                const maxW = resizeState.startRight - margin;
                width = Math.max(MIN_PANEL_W, Math.min(maxW, resizeState.startWidth - dx));
                left = resizeState.startRight - width;
            }
            if (d.includes('s')) {
                const maxH = vh - top - margin;
                height = Math.max(MIN_PANEL_H, Math.min(maxH, resizeState.startHeight + dy));
            }
            if (d.includes('n')) {
                const maxH = resizeState.startBottom - margin;
                height = Math.max(MIN_PANEL_H, Math.min(maxH, resizeState.startHeight - dy));
                top = resizeState.startBottom - height;
            }

            width = Math.round(width);
            height = Math.round(height);
            panel.style.left = `${Math.round(left)}px`;
            panel.style.top = `${Math.round(top)}px`;
            panel.style.width = `${width}px`;
            panel.style.height = `${height}px`;
            panelSize = { width, height };
            if (winLayout.panelPos || d.includes('w') || d.includes('n')) {
                winLayout.panelPos = { left: Math.round(left), top: Math.round(top) };
            }
            DockManager.layoutDocked();
            updateResetBtnHighlight();
        });
        const finishResize = (e) => {
            if (!resizeState || e.pointerId !== resizeState.pointerId) return;
            resizeState = null;
            panel.classList.remove('resizing');
            if (panelSize) {
                gmSet(SIZE_KEY, { width: panelSize.width, height: panelSize.height });
            }
            saveLayout();
        };
        panel.addEventListener('pointerup', finishResize);
        panel.addEventListener('pointercancel', finishResize);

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
            try { capsule.setPointerCapture?.(e.pointerId); } catch { /* ignore */ }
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
            if (panelOpen && !winLayout.panelPos) positionPanel();
        });
        const finishDrag = (e) => {
            if (!dragState || e.pointerId !== dragState.pointerId) return;
            const wasMoved = dragState.moved;
            dragState = null;
            capsule.classList.remove('dragging');
            try { capsule.releasePointerCapture?.(e.pointerId); } catch { /* ignore */ }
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

        if (typeof ResizeObserver === 'function') {
            new ResizeObserver(() => {
                if (panelOpen && !panelDragState && !resizeState) {
                    DockManager.layoutDocked();
                }
            }).observe(panel);
        }

        window.addEventListener('resize', () => {
            if (!capsule.hidden) clampCapsulePos();
            if (panelOpen) positionPanel();
            else DockManager.layoutAll();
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
                paneGifts.hidden = id !== 'gifts';
                paneSc.hidden = id !== 'sc';
                paneEvents.hidden = id !== 'events';
            }
            paneEmote.hidden = id !== 'emote';
            if (id === 'events') EventReminderModule.clearTitle();
            if (id === 'chat') nextChatRenderAt = 0;
            renderAll();
        }

        function setPanelOpen(open, targetTab) {
            panelOpen = Boolean(open);
            panel.hidden = !panelOpen;
            capsule.setAttribute('aria-expanded', String(panelOpen));
            if (panelOpen) {
                if (targetTab && tabButtons.has(targetTab)) switchTab(targetTab);
                if (activeTab === 'events') EventReminderModule.clearTitle();
                renderAll();
                positionPanel();
                DockManager.onPanelVisibilityChanged(true);
                requestAnimationFrame(() => {
                    if (panelOpen) {
                        positionPanel();
                        DockManager.onPanelVisibilityChanged(true);
                    }
                });
            } else {
                DockManager.onPanelVisibilityChanged(false);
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
                roomChip.textContent = like.roomId ? `房间${like.roomId}` : '直播间';

                capDot.className = 'cap-dot' + (
                    like.phase === 'running' ? ' running'
                    : like.phase === 'limit' ? ' limit'
                    : like.phase === 'deferred' || like.phase === 'error' ? ' warn'
                    : ''
                );
                capText.textContent = Config.get('autoLikeEnabled')
                    ? `赞${like.roomCount}/${max}`
                    : '点赞暂停';

                const evCount = ev.items.length;
                capBadge.hidden = evCount === 0;
                capBadge.textContent = `🎁${evCount}`;
                tabEventPill.hidden = evCount === 0;
                tabEventPill.textContent = String(evCount);
            } else {
                const em = EmoteModule.getState();
                roomChip.textContent = em.mid ? `UP${em.mid}` : '主站';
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
            likeDenom.textContent = `/${max}`;
            likePctChip.textContent = `${pct}%`;
            likeTotalText.textContent = `${s.date}·全站${s.totalCount}次`;
            likeProgressFill.style.width = `${pct}%`;
            likeProgressFill.classList.toggle('active', s.phase === 'running');
            likeStatusDesc.textContent = s.statusText;

            const pillMap = {
                running:  { text: '运行中', cls: 'ok live-dot' },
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
            likeToggleBtn.className = enabled ? 'btn' : 'btn btn-primary';
        }

        function renderDanmakuContent(record) {
            const names = new Map();
            const pending = (record.emojis || []).filter(emoji => emoji.image);
            for (const emoji of pending) {
                for (const label of new Set([emoji.id, emoji.rawName, emoji.fullName, ...(!emoji.rawName&&!emoji.fullName?[emoji.name]:[])].filter(Boolean).map(liveEmojiName))) {
                    if (!names.has(label)) names.set(label, []);
                    names.get(label).push(emoji);
                }
            }
            const used = new Set();
            const nodes = [];
            function icon(emoji, fallback) {
                const img = el('img', {
                    className: 'feed-emote', src: emoji.image, alt: displayEmojiName(emoji.name||fallback), title: liveEmojiId(emoji.fullName||emoji.rawName||fallback), loading: 'lazy'
                });
                img.addEventListener('error', () => img.replaceWith(document.createTextNode(fallback)), { once: true });
                return img;
            }
            const text = String(record.text || '').replace(/upower_(?=\[)/gi, '');
            const bareEmoteCode = !text.includes('[') && Boolean(liveEmojiType(text));
            const imageCode = bareEmoteCode || pending.some(emoji => [emoji.id, emoji.rawName, emoji.fullName, ...(!emoji.rawName&&!emoji.fullName?[emoji.name]:[])]
                .filter(Boolean).some(label => liveEmojiName(label) === liveEmojiName(text)));
            const tokens = imageCode && !text.includes('[')
                ? [{ 0: text, index: 0 }]
                : text.matchAll(/(?:room|official|emoji|sys|default|common|general)_\d+(?:_\d+)*|\[[^\[\]\r\n]{1,150}\]/gi);
            let end = 0;
            for (const match of tokens) {
                nodes.push(document.createTextNode(text.slice(end, match.index)));
                const token = match[0];
                const tokenId = liveEmojiId(token).toLowerCase();
                const candidates = names.get(liveEmojiName(token)) || [];
                const emoji = candidates.find(candidate => [candidate.id,candidate.rawName,candidate.fullName,...(!candidate.rawName&&!candidate.fullName?[candidate.name]:[])].filter(Boolean).some(value=>liveEmojiId(value).toLowerCase()===tokenId));
                if (emoji) {
                    used.add(emoji);
                    nodes.push(icon(emoji, token));
                } else {
                    const catalog = EmoteModule.lookupLiveEmoji({ id: tokenId, name: token });
                    if (catalog?.image) nodes.push(icon(catalog, token));
                    else {
                        const fallbackImg = (record.imageOnly || bareEmoteCode) && pending.length === 1 ? pending[0] : null;
                        if (fallbackImg) {
                            used.add(fallbackImg);
                            nodes.push(icon(fallbackImg, displayEmojiName(fallbackImg.name || token) || token));
                        } else {
                            nodes.push(document.createTextNode(displayEmojiName(token) || token));
                        }
                    }
                }
                end = match.index + token.length;
            }
            nodes.push(document.createTextNode(text.slice(end)));
            for (const emoji of pending) {
                if (!used.has(emoji)) nodes.push(icon(emoji, emoji.name || emoji.rawName || '表情'));
            }
            return nodes;
        }

        function makeDanmakuRow(record) {
            const guard = record.guardLevel;
            const names = ['', '总督', '提督', '舰长'];
            return el('div', { className: guard ? `feed-line guard-${guard}` : 'feed-line' },
                el('span', { className: 'feed-time' }, formatClock(record.time)),
                ...buildUserBadgeNodes(record),
                record.user ? userTimelineButton(record, 'feed-user', dmRoom) : null,
                record.uid ? el('span', { className: 'feed-uid' }, `UID${record.uid}`) : null,
                record.user ? document.createTextNode(': ') : null,
                ...renderDanmakuContent(record)
            );
        }

        function renderDanmakuWin(force = false) {
            if (!IS_LIVE_HOST || !dmWinOpen) return;
            const state = ChatStatsModule.getFeedState();
            if (dmRoom !== state.room || dmScene !== state.sceneId || dmViewEpoch !== state.viewEpoch) {
                dmRoom = state.room;
                dmScene = state.sceneId;
                dmViewEpoch = state.viewEpoch;
                dmLastRenderTotal = 0;
                dmFeedEl.replaceChildren();
                if (dmRankFilter && (dmRankFilter.room !== dmRoom
                    || dmRankFilter.sceneId !== dmScene || dmRankFilter.viewEpoch !== dmViewEpoch)) dmRankFilter = null;
                dmPendingCount = 0;
                dmNewBanner.hidden = true;
                force = true;
            }
            const status = dmRankFilter ? '榜单回查' : dmWinPaused ? '已暂停'
                : state.connected ? `实时·${state.total}` : '等待连接';
            if (dmWinCountPill.textContent !== status) dmWinCountPill.textContent = status;
            dmWinCountPill.className = `status-pill ${dmWinPaused ? 'warn' : (state.connected ? 'ok live-dot' : 'blue')}`;
            dmWinPauseBtn.disabled = Boolean(dmRankFilter);
            dmBackToLive.hidden = !dmRankFilter;
            dmFootCsvBtn.disabled = !state.room;

            const delta = Math.max(0, state.total - dmLastRenderTotal);
            if (!force && (dmRankFilter || !delta)) return;
            if (!force && (dmWinPaused || !isDmNearBottom())) {
                dmPendingCount = delta;
                dmNewBanner.textContent = dmWinPaused
                    ? `暂停期间收到${delta}条弹幕，点击恢复`
                    : `↓有${delta}条新弹幕，点击回到最下方`;
                dmNewBanner.hidden = false;
                return;
            }

            const query = dmSearchInput.value;
            const filtered = Boolean(query.trim()) || dmGuardFilter !== 'all' || Boolean(dmRankFilter);
            const now = Date.now();
            if (!force && filtered && now < dmNextQueryAt) return;
            if (filtered) dmNextQueryAt = now + 1000;
            const append = !force && !filtered;
            let feed = ChatStatsModule.getFeed({
                query, scope: dmSearchScope, guardFilter: dmGuardFilter, limit: DM_FEED_LIMIT,
                after: append ? dmLastRenderTotal : null, rankFilter: dmRankFilter, offset: dmRankFilter ? dmRankOffset : 0
            });
            if (dmRankFilter && dmRankOffset && !feed.items.length) {
                dmRankOffset = 0;
                feed = ChatStatsModule.getFeed({ rankFilter: dmRankFilter, limit: DM_FEED_LIMIT });
            }
            dmLastRenderTotal = feed.total;
            dmPendingCount = 0;
            dmNewBanner.hidden = true;
            dmNewerBtn.hidden = !dmRankFilter || !dmRankOffset;
            dmOlderBtn.hidden = !dmRankFilter || dmRankOffset + feed.items.length >= feed.matched;

            if (dmRankFilter) {
                const remaining = feed.matched < dmRankFilter.expected ? ' · 部分记录已超出缓存或统计规则已更新' : '';
                dmFootInfo.textContent = `${dmRankFilter.label} · 匹配${feed.matched}条${remaining}`;
            } else {
                const shown = Math.min(DM_FEED_LIMIT, feed.matched);
                dmFootInfo.textContent = `显示最新${shown}/${feed.matched}条`;
            }

            if (!append || dmFeedEl.firstElementChild?.classList.contains('empty-hint')) dmFeedEl.replaceChildren();
            if (!feed.matched) {
                dmFeedEl.replaceChildren(el('div', { className: 'empty-hint' }, filtered ? '当前条件下暂无匹配弹幕' : '等待新弹幕…'));
                return;
            }
            if (feed.items.length) {
                const fragment = document.createDocumentFragment();
                for (const record of feed.items) fragment.appendChild(makeDanmakuRow(record));
                dmFeedEl.appendChild(fragment);
                while (dmFeedEl.childElementCount > DM_FEED_LIMIT) dmFeedEl.firstElementChild.remove();
                dmFeedEl.scrollTop = dmFeedEl.scrollHeight;
            }
        }

        let nextChatRenderAt = 0;
        let renderedDictionaryRevision = -1;
        let renderedViewEpoch = -1;
        function renderChatPane(force = true) {
            if (!IS_LIVE_HOST) return;
            const now = Date.now();
            const dictionaryRevision = ChatStatsModule.getDictionaryRevision();
            const { viewEpoch } = ChatStatsModule.getFeedState();
            if (!force && dictionaryRevision === renderedDictionaryRevision
                && viewEpoch === renderedViewEpoch && now < nextChatRenderAt) return;
            renderedDictionaryRevision = dictionaryRevision;
            renderedViewEpoch = viewEpoch;
            nextChatRenderAt = now + 1000;
            const rangeMins = getEffectiveRankRangeMinutes();
            const snap = ChatStatsModule.getSnapshot(rangeMins, rankBoardMode);
            latestRankWindow = snap.rankWindow;
            EmoteModule.ensureLiveEmojiCatalog(snap.room);
            chatScopeText.textContent = snap.room
                ? `${formatClock(snap.started)}起·${snap.connected ? '已连接' : '等待聊天框'}`
                : '等待进入房间';
            chatKpiTotal.textContent = String(snap.total);
            chatKpiRate.textContent = String(snap.rate);
            chatKpiUsers.textContent = String(snap.uniqueUsers);
            chatKpiGuard.textContent = String(snap.guardDanmaku);
            chatSplitNote.textContent = `普通${snap.normalDanmaku}·大航海${snap.guardDanmaku}`;
            updateDmLauncherBtn();

            const dict = ChatStatsModule.getCustomDict();
            dictCountSub.textContent = `专属词${dict.wordCount}·忽略词${dict.ignoreCount}`;
            dictPreviewRow.replaceChildren();
            if (!dict.words.length) {
                dictPreviewRow.appendChild(el('span', { className: 'card-sub' }, '尚未添加专属词条，点击下方按钮打开放大管理面板。'));
            } else {
                const preview = dict.words.slice(0, 12);
                for (const w of preview) {
                    dictPreviewRow.appendChild(el('span', { className: 'dict-preview-chip' }, w));
                }
                if (dict.words.length > preview.length) {
                    dictPreviewRow.appendChild(el('span', { className: 'dict-preview-chip' }, `+${dict.words.length - preview.length}词`));
                }
            }

            chatBars.replaceChildren();
            const maxBin = Math.max(1, ...snap.bins);
            snap.bins.forEach((count, index) => {
                const older = snap.bins.length - index;
                const interval = older === 1 ? '近1分钟' : `${older}-${older - 1}分钟前`;
                const label = `${interval}：${count}条弹幕`;
                const height = count ? `max(3px, ${(count / maxBin) * 100}%)` : '0px';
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

            // 统一榜单：弹幕高频词Top10 / 热门表情Top10（共用时间区间）
            const rangeText = rangeMins > 0 ? `近${rangeMins}分钟` : '本场至今';
            rankSampleSub.textContent = `${rangeText}·${snap.wordSampleCount}条弹幕`;

            const nextWordSig = `${rangeMins}|${JSON.stringify(snap.wordRank)}`;
            if (wordRankSignature !== nextWordSig) {
                wordRankSignature = nextWordSig;
                wordRankList.replaceChildren();
                if (!snap.wordRank.length) {
                    wordRankList.appendChild(el('div', { className: 'empty-hint' }, `${rangeText}暂未提取到高频词`));
                } else {
                    const topWordCount = Math.max(1, snap.wordRank[0].count);
                    snap.wordRank.forEach((item, i) => {
                        const pct = Math.max(12, Math.round((item.count / topWordCount) * 100));
                        const topCls = i === 0 ? ' top1' : i === 1 ? ' top2' : i === 2 ? ' top3' : '';
                        wordRankList.appendChild(
                            el('div', {
                                className: 'rank-item clickable',
                                role: 'button', tabindex: '0',
                                title: `查看计入「${item.word}」的原弹幕`,
                                onClick: () => openDmWinForRank(item.word, { word: item.word, expected: item.count }),
                                onKeydown: activateRankOnKey
                            },
                                el('div', { className: 'rank-meter', style: `width:${pct}%` }),
                                el('div', { className: 'rank-left' },
                                    el('span', { className: `rank-idx${topCls}` }, String(i + 1)),
                                    el('span', { className: 'rank-name' }, item.word)
                                ),
                                el('span', { className: 'rank-cnt' }, `${item.count}条`)
                            )
                        );
                    });
                }
            }

            const rankSignature = `${rangeMins}|${JSON.stringify(snap.rank)}`;
            if (chatRankSignature !== rankSignature) {
                chatRankSignature = rankSignature;
                chatRankList.replaceChildren();
                if (!snap.rank.length) {
                    chatRankList.appendChild(el('div', { className: 'empty-hint' }, `${rangeText}暂未统计到表情弹幕`));
                } else {
                    const topCount = Math.max(1, snap.rank[0].count);
                    snap.rank.forEach((item, i) => {
                        const nameEl = el('span', { className: 'rank-name', title: item.fullName||item.name }, item.name);
                        const mediaEl = item.image
                            ? el('span', { className: 'rank-img-wrap' },
                                el('img', {
                                    className: 'rank-image',
                                    alt: item.name,
                                    title: item.fullName||item.name,
                                    onError: (event) => event.currentTarget.parentElement.replaceWith(nameEl),
                                    src: item.image
                                })
                            )
                            : nameEl;
                        const pct = Math.max(12, Math.round((item.count / topCount) * 100));
                        const topCls = i === 0 ? ' top1' : i === 1 ? ' top2' : i === 2 ? ' top3' : '';
                        chatRankList.appendChild(
                            el('div', {
                                className: 'rank-item clickable', role: 'button', tabindex: '0',
                                title: `查看使用「${item.name}」的原弹幕`,
                                onClick: () => openDmWinForRank(item.name, { aliases: new Set(item.aliases), expected: item.count }),
                                onKeydown: activateRankOnKey
                            },
                                el('div', { className: 'rank-meter', style: `width:${pct}%` }),
                                el('div', { className: 'rank-left' },
                                    el('span', { className: `rank-idx${topCls}` }, String(i + 1)),
                                    mediaEl,
                                    item.image ? nameEl : null,
                                    item.type ? el('span', { className: 'rank-tag', dataset: { type: item.type } }, item.type) : null
                                ),
                                el('span', { className: 'rank-cnt' }, `${item.count}条`)
                            )
                        );
                    });
                }
            }

            chatCsvBtn.disabled = !snap.room;
        }

        async function loadRoomRecords(manual = false, sourceTab = '') {
            if (!recordsRoom) return;
            const request = ++recordsRequest;
            const room = recordsRoom;
            recordsRevision = recordViewRevision(room, LiveRecordsModule.status(room));
            const scene = recordsScene;
            const wasEmpty = !recordsAllCache.length;
            recordsLoading = true;
            giftBoard.setLoading();
            scBoard.setLoading();
            try {
                const all = await LiveRecordsModule.readSceneRecords(room, scene);
                if (request !== recordsRequest) return;
                recordsAllCache = all;
                giftBoard.applyAndRender(manual || wasEmpty);
                scBoard.applyAndRender(manual || wasEmpty);
                if (manual) {
                    if (sourceTab === 'gifts') {
                        const giftCount = all.filter(x => x.kind === 'gift' || x.kind === 'guard').length;
                        showToast(`已刷新，本场礼物与大航海共${giftCount}条`, 'info');
                    } else if (sourceTab === 'sc') {
                        const scCount = all.filter(x => x.kind === 'sc').length;
                        showToast(`已刷新，本场SC共${scCount}条`, 'info');
                    } else {
                        showToast(`已刷新，本场共${all.length}条记录`, 'info');
                    }
                }
            } catch (error) {
                if (request !== recordsRequest) return;
                recordsAllCache = [];
                giftBoard.setError();
                scBoard.setError();
                console.warn(LOG_PREFIX, '读取礼物与SC记录失败', error);
            } finally {
                if (request === recordsRequest) {
                    recordsLoading = false;
                    // 若加载期间有新礼物入库导致版本号推进，立即补刷一次
                    if (recordsRoom && recordViewRevision(recordsRoom, LiveRecordsModule.status(recordsRoom)) !== recordsRevision) {
                        void loadRoomRecords(false);
                    }
                }
            }
        }

        function recordViewRevision(room, status) {
            return status.revision + ':' + (LiveArchive.state(room)?.adoption || 0);
        }

        function renderRecordsPane() {
            const room = getLiveRoomId();
            const sceneId = LiveArchive.state(room)?.scene?.id || '';
            if (room !== recordsRoom || sceneId !== recordsScene) {
                recordsRequest++;
                recordsRoom = room;
                recordsScene = sceneId;
                recordsRevision = -1;
                recordsLoading = false;
                recordsAllCache = [];
                giftBoard.resetRoom();
                scBoard.resetRoom();
            }
            const st = LiveRecordsModule.status(room);
            giftBoard.updateStatus(st);
            scBoard.updateStatus(st);

            if (room && !recordsLoading && recordsRevision !== recordViewRevision(room, st)) {
                void loadRoomRecords(false);
            }
        }

        function renderEventsPane() {
            if (!IS_LIVE_HOST) return;
            const st = EventReminderModule.getState();
            eventsCountPill.textContent = st.enabled ? `${st.items.length}项` : '已关闭';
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

                const tags = [];
                if (item.terms.paid) tags.push(el('span', { className: 'event-tag paid' }, '需付费或送礼'));
                else if (item.terms.free) tags.push(el('span', { className: 'event-tag free' }, '页面标明免费'));
                else tags.push(el('span', { className: 'event-tag' }, '费用待确认'));
                if (item.terms.follow) tags.push(el('span', { className: 'event-tag' }, '需关注主播'));

                eventsListEl.appendChild(
                    el('div', { className: 'event-card', dataset: { kind: item.kind } },
                        el('div', { className: 'event-top' },
                            el('span', { className: 'event-kind' }, item.kind),
                            el('span', { className: 'event-timer' }, item.stamp ? `倒计时 ${item.stamp}` : '时间待确认')
                        ),
                        item.prize ? el('div', { className: 'event-prize' }, `奖品：${item.prize}`) : null,
                        el('div', { className: 'event-tags' }, ...tags),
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
                    : st.liveCount > 0 ? `${st.liveCount}个` : '无数据';
                emoteStatusPill.className = `status-pill ${!enabled ? '' : st.liveCount > 0 ? 'ok' : 'blue'}`;
                emoteStatusText.textContent = enabled ? st.liveStatus : '表情增强已关闭（当前显示B站原生表情）';
                emoteIdentityLine.textContent = st.anchorUid
                    ? `主播UID${st.anchorUid}·充电权益：${st.liveLocked ? '未充电（预览）' : '已充电（可用）'}`
                    : (st.roomId ? `房间${st.roomId}` : '');

                emotePreviewGrid.replaceChildren();
                if (st.livePreviews.length && enabled) {
                    emotePreviewGrid.hidden = false;
                    for (const em of st.livePreviews) {
                        emotePreviewGrid.appendChild(
                            el('div', { className: `emote-thumb${em.unlocked ? '' : ' locked'}`, title: em.name },
                                el('img', { src: em.url, alt: em.name, loading: 'lazy' }),
                                !em.unlocked ? el('span', { className: 'emote-lock' }, '锁') : null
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
                                el('img', { src: em.url, alt: em.name, loading: 'lazy' }),
                                !em.unlocked ? el('span', { className: 'emote-lock' }, '锁') : null
                            )
                        );
                    }
                } else {
                    emotePreviewGrid.hidden = true;
                }
            }
        }

        let archiveRenderedScene;
        let archiveRenderedLive;
        let archiveRenderedError;
        let archiveExpanded = false;
        let archiveRenderedExpanded = false;

        function renderArchiveScopeCard(entry, error) {
            archiveScope.replaceChildren();
            const fmtPair = ([from, to]) => `${formatCompactDateTime(from)}–${formatCompactDateTime(to)}`;
            if (!entry?.scene) {
                const isOff = entry?.live === false;
                archiveScope.appendChild(
                    el('div', { className: 'archive-scope-head' },
                        el('div', { className: 'archive-scope-title' },
                            el('span', { className: `archive-dot${isOff ? '' : ' pending'}` }),
                            el('span', {}, isOff ? '当前未开播' : '正在确认直播场次…')
                        ),
                        el('span', { className: `archive-badge${isOff ? '' : ' warn'}` }, isOff ? '未开播' : '同步中')
                    )
                );
                if (error) archiveScope.appendChild(el('div', { className: 'archive-scope-err' }, error));
                return;
            }

            const scene = entry.scene;
            const ranges = scene.coverage || [];
            const gaps = [];
            if (ranges.length) {
                if (scene.startedAt < ranges[0][0]) gaps.push([scene.startedAt, ranges[0][0]]);
                for (let i = 1; i < ranges.length; i++) gaps.push([ranges[i - 1][1], ranges[i][0]]);
                if (scene.endedAt > ranges.at(-1)[1]) gaps.push([ranges.at(-1)[1], scene.endedAt]);
            }

            const dotCls = entry.live === true ? ' live' : entry.live === null ? ' pending' : '';
            const badgeCls = entry.live === true ? ' live' : entry.live === null ? ' warn' : '';
            const badgeText = entry.live === true ? '直播中' : entry.live === false ? '已下播' : '待确认';
            const startText = '开播' + new Date(scene.startedAt).toLocaleString('zh-CN', { hour12: false });
            const titleTooltip = [scene.anchorName ? `主播：${scene.anchorName}` : '', scene.title ? `标题：${scene.title}` : '', startText]
                .filter(Boolean).join(' · ');

            const totalSegs = ranges.length + gaps.length;
            const canToggle = totalSegs > 2;
            const toggleBtn = canToggle ? el('button', {
                className: 'archive-toggle-btn',
                type: 'button',
                onClick: () => {
                    archiveExpanded = !archiveExpanded;
                    renderArchiveScopeCard(entry, error);
                    if (panelOpen) DockManager.layoutDocked();
                }
            }, archiveExpanded ? '收起时段' : `全部${totalSegs}段`) : null;

            archiveScope.appendChild(
                el('div', { className: 'archive-scope-head' },
                    el('div', { className: 'archive-scope-title', title: titleTooltip },
                        el('span', { className: `archive-dot${dotCls}` }),
                        el('span', {}, startText)
                    ),
                    el('div', { style: 'display:flex;align-items:center;gap:5px;flex-shrink:0;' },
                        toggleBtn,
                        el('span', { className: `archive-badge${badgeCls}` }, badgeText)
                    )
                )
            );

            const chipsWrap = el('div', { className: 'archive-scope-chips' });
            if (!ranges.length) {
                chipsWrap.appendChild(el('span', { className: 'archive-chip muted' }, '尚无已确认的采集时段'));
            } else if (!canToggle || archiveExpanded) {
                for (const r of ranges) chipsWrap.appendChild(el('span', { className: 'archive-chip ok' }, `采集${fmtPair(r)}`));
                for (const g of gaps) chipsWrap.appendChild(el('span', { className: 'archive-chip gap' }, `未采集${fmtPair(g)}`));
            } else {
                const latestRange = ranges[ranges.length - 1];
                chipsWrap.appendChild(el('span', { className: 'archive-chip ok' }, `采集${fmtPair(latestRange)}${ranges.length > 1 ? `等${ranges.length}段` : ''}`));
                if (gaps.length) {
                    const latestGap = gaps[gaps.length - 1];
                    chipsWrap.appendChild(el('span', { className: 'archive-chip gap' }, `未采集${fmtPair(latestGap)}${gaps.length > 1 ? `等${gaps.length}段` : ''}`));
                }
            }
            archiveScope.appendChild(chipsWrap);
            if (error) archiveScope.appendChild(el('div', { className: 'archive-scope-err' }, error));
        }

        function renderAll() {
            syncFormControls();
            if (IS_LIVE_HOST) {
                const entry = LiveArchive.state(getLiveRoomId());
                const error = LiveArchive.error();
                if (!archiveScope.childElementCount || entry?.scene !== archiveRenderedScene
                    || entry?.live !== archiveRenderedLive || error !== archiveRenderedError
                    || archiveExpanded !== archiveRenderedExpanded) {
                    archiveRenderedScene = entry?.scene;
                    archiveRenderedLive = entry?.live;
                    archiveRenderedError = error;
                    archiveRenderedExpanded = archiveExpanded;
                    renderArchiveScopeCard(entry, error);
                }
            }
            renderCapsuleAndHeader();
            if (dmWinOpen) renderDanmakuWin(false);
            if (dictWinOpen) renderDictWin(false);
            const recWinOpen = IS_LIVE_HOST && (giftBoard.isOpen() || scBoard.isOpen());
            if (recWinOpen) renderRecordsPane();
            if (!panelOpen) return;
            if (activeTab === 'like') renderLikePane();
            else if (activeTab === 'chat') renderChatPane(false);
            else if ((activeTab === 'gifts' || activeTab === 'sc') && !recWinOpen) renderRecordsPane();
            else if (activeTab === 'events') renderEventsPane();
            else if (activeTab === 'emote') renderEmotePane();
        }

        panel.insertBefore(localSyncCard, panel.children[2] || null);

        function mountHost() {
            const target = document.fullscreenElement || document.documentElement;
            if (target && host.parentElement !== target) target.appendChild(host);
            if (IS_LIVE_HOST) {
                if (timelineDialog.open && timelineRoom !== getLiveRoomId()) timelineDialog.close();
                if (exportDialog.open && exportRoom !== getLiveRoomId()) exportDialog.close();
                const inRoom = isLiveRoomHostFrame();
                capsule.hidden = !inRoom;
                if (!inRoom && panelOpen) setPanelOpen(false);
                if (!inRoom && dmWinOpen) setDmWinOpen(false);
                if (!inRoom && giftBoard.isOpen()) giftBoard.setOpen(false);
                if (!inRoom && scBoard.isOpen()) scBoard.setOpen(false);
                if (!inRoom && dictWinOpen) setDictWinOpen(false);
                if (inRoom) clampCapsulePos();
            }
        }

        document.addEventListener('fullscreenchange', () => {
            mountHost();
            if (panelOpen) positionPanel();
            else DockManager.layoutAll();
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
    // 9. 浏览器脚本扩展菜单管理与启动入口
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
                LocalSyncModule.attach();
                AutoLikeModule.start();
                ChatStatsModule.start();
                LiveRecordsModule.startDomFallback();
                EventReminderModule.start();
                if (!panelApi) panelApi = mountControlPanel();
                else panelApi.mountHost();
                rebuildMenuCommands();
            };
            tryStartLive();
            onRouteChange(tryStartLive);
            setTimeout(tryStartLive, 1200);
            setTimeout(tryStartLive, 3500);
        } else if (IS_TOP_WINDOW) {
            LocalSyncModule.attach();
            panelApi = mountControlPanel();
            rebuildMenuCommands();
        }

        Config.on('autoLikeEnabled', rebuildMenuCommands);
    }

    // Brotli fallback (Google Brotli v1.2.0, MIT). Only initialized on the first Brotli frame.
    /*
    Copyright (c) 2009, 2010, 2013-2016 by the Brotli Authors.
    
    Permission is hereby granted, free of charge, to any person obtaining a copy
    of this software and associated documentation files (the "Software"), to deal
    in the Software without restriction, including without limitation the rights
    to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
    copies of the Software, and to permit persons to whom the Software is
    furnished to do so, subject to the following conditions:
    
    The above copyright notice and this permission notice shall be included in
    all copies or substantial portions of the Software.
    
    THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
    IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
    FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT.  IN NO EVENT SHALL THE
    AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
    LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
    OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
    THE SOFTWARE.
    */
    function createLiveBrotliDecoder() {
        const BrotliDecode=(()=>{const f=Int32Array.from([256,402,436,468,500,534,566,598,630,662,694,726,758,790,822,854,886,920,952,984,1016,1048,1080]),w=Int32Array.from([1,2,3,4,0,5,17,6,16,7,8,9,10,11,12,13,14,15]),b=Int32Array.from([0,3,2,1,0,0,0,0,0,0,3,3,3,3,3,3]),j=Int32Array.from([0,0,0,0,-1,1,-2,2,-3,3,-1,1,-2,2,-3,3]),l=Int32Array.from([131072,131076,131075,196610,131072,131076,131075,262145,131072,131076,131075,196610,131072,131076,131075,262149]),m=Int32Array.from([1,5,9,13,17,25,33,41,49,65,81,97,113,145,177,209,241,305,369,497,753,1265,2289,4337,8433,16625]),p=Int32Array.from([2,2,2,2,3,3,3,3,4,4,4,4,5,5,5,5,6,6,7,8,9,10,11,12,13,24]),q=Int16Array.from([0,0,0,0,0,0,1,1,2,2,3,3,4,4,5,5,6,7,8,9,10,12,14,24]),o=Int16Array.from([0,0,0,0,0,0,0,0,1,1,2,2,3,3,4,4,5,5,6,7,8,9,10,24]),n=new Int16Array(2816);function g(f){let w=-1,b=16,j=f;for(;b>0;){let f=j>>b;0!==f&&(w+=b,j=f),b>>=1}return w+j}function k(f,w,b){return 16+w+2*(b<<f)}function s(f,w,b,j){if(w<j+(2<<b))return lf(f,-23);const l=4+(w-j>>b),m=g(l)-1;return((m-1<<1|l>>m&1)-1<<b)+(1<<b)+j+16}function t(f){if(0!==f.j)return lf(f,-26);f.l=new Int32Array(3091),f.l[0]=7,f.m=3;let w=s(f,2147483644,3,120);if(w<0)return w;const b=w;return f.p=new Int8Array(b),f.q=new Int32Array(b),w=function(f){return f.o=new Int8Array(4160),f.k=0,f.t=new Int16Array(2080),f.v=32,f.H=2048,f.u=0,E(f)}(f),w<0?w:(f.j=1,0)}function v(f){if(f.v>=16&&(f.k=f.t[f.H++]<<16|f.k>>>16,f.v-=16),0!==X(f,1)){const w=X(f,3);return 0===w?1:X(f,w)+(1<<w)}return 0}function e(f,w,b){let j=f[w];const l=b.k>>>b.v;j+=255&l;const m=f[j]>>16,p=65535&f[j];if(m<=8)return b.v+=m,p;j+=p;return j+=(l&(1<<m)-1)>>>8,b.v+=8+(f[j]>>16),65535&f[j]}function d(f,w,b){b.v>=16&&(b.k=b.t[b.H++]<<16|b.k>>>16,b.v-=16);const j=e(f,w,b),l=p[j];return b.v>=16&&(b.k=b.t[b.H++]<<16|b.k>>>16,b.v-=16),m[j]+(l<=16?X(b,l):M(b,l))}function H(f,w){let b=w;const j=f[b];for(;b>0;)f[b]=f[b-1],b--;f[0]=j}function a(f,w,b,j,l){const m=new Int32Array(w),p=new Int32Array(4),q=1+g(f-1),o=X(l,2)+1;for(let f=0;f<o;++f){l.v>=16&&(l.k=l.t[l.H++]<<16|l.k>>>16,l.v-=16);const b=X(l,q);if(b>=w)return lf(l,-15);p[f]=b}const n=function(f,w,b){for(let j=0;j<b-1;++j)for(let l=j+1;l<b;++l)if(w[j]===w[l])return lf(f,-7);return 0}(l,p,o);if(n<0)return n;let k=o;switch(4===o&&(k+=X(l,1)),k){case 1:m[p[0]]=1;break;case 2:m[p[0]]=1,m[p[1]]=1;break;case 3:m[p[0]]=1,m[p[1]]=2,m[p[2]]=2;break;case 4:m[p[0]]=2,m[p[1]]=2,m[p[2]]=2,m[p[3]]=2;break;case 5:m[p[0]]=1,m[p[1]]=2,m[p[2]]=3,m[p[3]]=3}return C(b,j,8,m,w)}function u(f,b,j,m,p){const q=new Int32Array(f),o=new Int32Array(18);let n=32,g=0;for(let f=b;f<18;++f){const b=w[f];p.v>=16&&(p.k=p.t[p.H++]<<16|p.k>>>16,p.v-=16);const j=p.k>>>p.v&15;p.v+=l[j]>>16;const m=65535&l[j];if(o[b]=m,0!==m&&(n-=32>>m,g++,n<=0))break}if(0!==n&&1!==g)return lf(p,-4);const k=function(f,w,b,j){let l=0,m=8,p=0,q=0,o=32768;const n=new Int32Array(33);for(C(n,n.length-1,5,f,18);l<w&&o>0;){if(j.H>2030){const f=J(j);if(f<0)return f}j.v>=16&&(j.k=j.t[j.H++]<<16|j.k>>>16,j.v-=16);const f=j.k>>>j.v&31;j.v+=n[f]>>16;const g=65535&n[f];if(g<16)p=0,b[l++]=g,0!==g&&(m=g,o-=32768>>g);else{const f=g-14;let n=0;16===g&&(n=m),q!==n&&(p=0,q=n);const k=p;p>0&&(p-=2,p<<=f),j.v>=16&&(j.k=j.t[j.H++]<<16|j.k>>>16,j.v-=16),p+=X(j,f)+3;const s=p-k;if(l+s>w)return lf(j,-2);for(let f=0;f<s;++f)b[l++]=q;0!==q&&(o-=s<<15-q)}}return 0!==o?lf(j,-18):(b.fill(0,l,w),0)}(o,f,q,p);return k<0?k:C(j,m,8,q,f)}function z(f,w,b,j,l){if(l.H>2030){const f=J(l);if(f<0)return f}l.v>=16&&(l.k=l.t[l.H++]<<16|l.k>>>16,l.v-=16);const m=X(l,2);return 1===m?a(f,w,b,j,l):u(w,m,b,j,l)}function h(w,b,j){let l;if(j.H>2030&&(l=J(j),l<0))return l;const m=v(j)+1;if(1===m)return b.fill(0,0,w),m;j.v>=16&&(j.k=j.t[j.H++]<<16|j.k>>>16,j.v-=16);let p=0;0!==X(j,1)&&(p=X(j,4)+1);const q=m+p,o=f[q+31>>5],n=new Int32Array(o+1),g=n.length-1;if(l=z(q,q,n,g,j),l<0)return l;let k=0;for(;k<w;){if(j.H>2030&&(l=J(j),l<0))return l;j.v>=16&&(j.k=j.t[j.H++]<<16|j.k>>>16,j.v-=16);const f=e(n,g,j);if(0===f)b[k]=0,k++;else if(f<=p){j.v>=16&&(j.k=j.t[j.H++]<<16|j.k>>>16,j.v-=16);let l=(1<<f)+X(j,f);for(;0!==l;){if(k>=w)return lf(j,-3);b[k]=0,k++,l--}}else b[k]=f-p,k++}return j.v>=16&&(j.k=j.t[j.H++]<<16|j.k>>>16,j.v-=16),1===X(j,1)&&function(f,w){const b=new Int32Array(256);for(let f=0;f<256;++f)b[f]=f;for(let j=0;j<w;++j){const w=255&f[j];f[j]=b[w],0!==w&&H(b,w)}}(b,w),m}function i(f,w,b){const j=f.h,l=4+2*w;f.v>=16&&(f.k=f.t[f.H++]<<16|f.k>>>16,f.v-=16);let m=e(f.l,2*w,f);const p=d(f.l,2*w+1,f);return 1===m?m=j[l+1]+1:0===m?m=j[l]:m-=2,m>=b&&(m-=b),j[l]=j[l+1],j[l+1]=m,p}function r(f){f.i=i(f,0,f.I);const w=f.h[5];f.R=w<<6,f.K=255&f.T[f.R];const b=f.W[w];f.B=b<<9,f.Y=f.B+256}function I(f){f.A=i(f,1,f.V),f.D=f.h[7]}function R(f){f.F=i(f,2,f.S),f.P=f.h[9]<<2}function K(f){if(0!==f.U)return f.C=10,f.j=12,0;let w;if(f.J=new Int32Array(0),f._=new Int32Array(0),f.X=new Int32Array(0),f.H>2030&&(w=J(f),w<0))return w;if(w=function(f){if(f.v>=16&&(f.k=f.t[f.H++]<<16|f.k>>>16,f.v-=16),f.U=X(f,1),f.M=0,f.G=0,f.O=0,0!==f.U&&0!==X(f,1))return 0;const w=X(f,2)+4;if(7===w){if(f.O=1,0!==X(f,1))return lf(f,-6);const w=X(f,2);if(0===w)return 0;for(let b=0;b<w;++b){f.v>=16&&(f.k=f.t[f.H++]<<16|f.k>>>16,f.v-=16);const j=X(f,8);if(0===j&&b+1===w&&w>1)return lf(f,-8);f.M+=j<<8*b}}else for(let b=0;b<w;++b){f.v>=16&&(f.k=f.t[f.H++]<<16|f.k>>>16,f.v-=16);const j=X(f,4);if(0===j&&b+1===w&&w>4)return lf(f,-8);f.M+=j<<4*b}return f.M++,0===f.U&&(f.G=X(f,1)),0}(f),w<0)return w;if(0===f.M&&0===f.O)return 0;if(0!==f.G||0!==f.O){if(w=O(f),w<0)return w;0===f.O?f.j=6:f.j=5}else f.j=3;return 0!==f.O||(f.Z+=f.M,f.Z>1<<30&&(f.Z=1<<30),f.L<f.N&&function(f){let w=f.N;if(w>f.Z){const b=f.Z;for(;w>>1>b;)w>>=1;0===f.U&&w<16384&&f.N>=16384&&(w=16384)}if(w<=f.L)return;const b=new Int8Array(w+37),j=f.$;0!==j.length&&b.set(j.subarray(0,f.L),0),f.$=b,f.L=w}(f)),0}function T(f,w,b){let j=f.l[2*w];if(b<=1)return f.l[2*w+1]=j,f.l[2*w+2]=j,1<<28;const l=b+2;let m=z(l,l,f.l,2*w,f);if(m<0)return m;j+=m,f.l[2*w+1]=j;return m=z(26,26,f.l,2*w+1,f),m<0?m:(j+=m,f.l[2*w+2]=j,d(f.l,2*w+1,f))}function c(f){f.I=v(f)+1;let w=T(f,0,f.I);if(w<0)return w;if(f.i=w,f.V=v(f)+1,w=T(f,1,f.V),w<0)return w;if(f.A=w,f.S=v(f)+1,w=T(f,2,f.S),w<0)return w;if(f.F=w,f.H>2030&&(w=J(f),w<0))return w;f.v>=16&&(f.k=f.t[f.H++]<<16|f.k>>>16,f.v-=16),f.ff=X(f,2),f.wf=X(f,4)<<f.ff,f.W=new Int8Array(f.I);let b=0;for(;b<f.I;){const j=Math.min(b+96,f.I);for(;b<j;)f.v>=16&&(f.k=f.t[f.H++]<<16|f.k>>>16,f.v-=16),f.W[b]=X(f,2),b++;if(f.H>2030&&(w=J(f),w<0))return w}const j=f.I<<6;if(f.T=new Int8Array(j),w=h(j,f.T,f),w<0)return w;const l=w;f.bf=1;for(let w=0;w<j;++w)if(f.T[w]!==w>>6){f.bf=0;break}if(f.jf=new Int8Array(f.S<<2),w=h(f.S<<2,f.jf,f),w<0)return w;const m=w;if(f.J=new Int32Array(B(256,l)),w=Y(256,256,l,f,f.J),w<0)return w;if(f._=new Int32Array(B(704,f.V)),w=Y(704,704,f.V,f,f._),w<0)return w;let p=k(f.ff,f.wf,24),q=p;if(1===f.lf){if(p=k(f.ff,f.wf,62),w=s(f,2147483644,f.ff,f.wf),w<0)return w;q=w}return f.X=new Int32Array(B(q,m)),w=Y(p,q,m,f,f.X),w<0?w:(function(f,w){const b=f.p,j=f.q,l=f.ff,m=f.wf,p=1<<l;let q=1,o=0,n=16;for(let f=0;f<m;++f)b[n]=0,j[n]=f+1,++n;for(;n<w;){const f=m+((2+o<<q)-4<<l)+1;for(let w=0;w<p;++w)b[n]=q,j[n]=f+w,++n;q+=o,o^=1}}(f,q),f.R=0,f.P=0,f.B=512*f.W[0],f.Y=f.B+256,f.K=0,f.D=0,f.h[4]=1,f.h[5]=0,f.h[6]=1,f.h[7]=0,f.h[8]=1,f.h[9]=0,0)}function y(f){const w=f.$;let b;if(f.M<=0)return b=G(f),b<0?b:(f.j=2,0);const j=Math.min(f.L-f.mf,f.M);return b=function(f,w,b,j){let l=b,m=j;if(7&f.v)return lf(f,-30);for(;32!==f.v&&0!==m;)w[l++]=f.k>>>f.v,f.v+=8,m--;if(0===m)return 0;const p=Math.min(Z(f),m>>1);if(p>0){const b=f.H<<1,j=p<<1;w.set(f.o.subarray(b,b+j),l),l+=j,m-=j,f.H+=p}if(0===m)return 0;if(Z(f)>0){for(f.v>=16&&(f.k=f.t[f.H++]<<16|f.k>>>16,f.v-=16);0!==m;)w[l++]=f.k>>>f.v,f.v+=8,m--;return _(f,0)}for(;m>0;){const b=bf(f,w,l,m);if(b<-1)return b;if(b<=0)return lf(f,-16);l+=b,m-=b}return 0}(f,w,f.mf,j),b<0?b:(f.M-=j,f.mf+=j,f.mf===f.L?(f.C=6,f.j=12,0):(b=G(f),b<0?b:(f.j=2,0)))}function W(f){const w=Math.min(f.pf-f.qf,f.nf-f.gf);return 0!==w&&(f.kf.set(f.$.subarray(f.gf,f.gf+w),f.sf+f.qf),f.qf+=w,f.gf+=w),f.qf<f.pf?0:2}function B(w,b){return b+b*f[w+31>>5]}function Y(f,w,b,j,l){let m=b;for(let p=0;p<b;++p){l[p]=m;const b=z(f,w,l,p,j);if(b<0)return b;m+=b}return 0}function A(f){let w=f.L;return 0!==f.tf&&(w=Math.min(w,f.gf+f.pf-f.qf)),w}function V(f,w){if(f.vf>2147483644)return lf(f,-9);const b=f.vf-f.maxDistance-1-f.ef;if(b<0){const w=function(f,w,b){-1===f.df&&function(f){f.Hf=new Int8Array(256);let w=8;for(;f.ef-1>>w;)w++;w-=8,f.df=w;let b=0,j=0;for(;b<f.ef;){for(;f.af[j+1]<b;)j++;f.Hf[b>>w]=j,b+=1<<w}}(f);let j=f.Hf[w>>f.df];for(;w>=f.af[j+1];)j++;if(f.ef>w+b)return lf(f,-9);return f.m=f.m+1&3,f.h[f.m]=f.vf,f.M-=b,f.uf=j,f.zf=w-f.af[j],f.hf=b,f.if=0,0}(f,-b-1,f.rf);if(w<0)return w;f.j=14}else{const j=N,l=f.rf;if(l>31)return lf(f,-9);const m=ff[l];if(0===m)return lf(f,-9);let p=$[l];const q=b>>m;p+=(b&(1<<m)-1)*l;const o=Q;if(q>=o.If)return lf(f,-9);const n=function(f,w,b,j,l,m,p){let q=w;const o=m.Rf,n=m.Kf,g=m.Tf,k=3*p,s=o[k],t=o[k+1],v=o[k+2];let e=g[s];const d=g[s+1];let H=g[v];const a=g[v+1];let u=t-11,z=t;(u<1||u>9)&&(u=0);(z<1||z>9)&&(z=0);for(;e!==d;)f[q++]=n[e++];let h=l;u>h&&(u=h);let i=j+u;h-=u,h-=z;let r=h;for(;r>0;)f[q++]=b[i++],r--;if(10===t||11===t){let w=q-h;for(10===t&&(h=1);h>0;){const b=255&f[w];b<192?(b>=97&&b<=122&&(f[w]=32^f[w]),w+=1,h-=1):b<224?(f[w+1]=32^f[w+1],w+=2,h-=2):(f[w+2]=5^f[w+2],w+=3,h-=3)}}else if(21===t||22===t){let w=q-h;const b=m.cf[p];let j=16777216-(32768&b)+(32767&b);for(;h>0;){let b=1;const l=255&f[w];if(l<128)j+=l,f[w]=127&j;else if(l<192);else if(l<224)if(h>=2){const m=f[w+1];j+=63&m|(31&l)<<6,f[w]=192|j>>6&31,f[w+1]=192&m|63&j,b=2}else b=h;else if(l<240)if(h>=3){const m=f[w+1],p=f[w+2];j+=63&p|(63&m)<<6|(15&l)<<12,f[w]=224|j>>12&15,f[w+1]=192&m|j>>6&63,f[w+2]=192&p|63&j,b=3}else b=h;else if(l<248)if(h>=4){const m=f[w+1],p=f[w+2],q=f[w+3];j+=63&q|(63&p)<<6|(63&m)<<12|(7&l)<<18,f[w]=240|j>>18&7,f[w+1]=192&m|j>>12&63,f[w+2]=192&p|j>>6&63,f[w+3]=192&q|63&j,b=4}else b=h;w+=b,h-=b,21===t&&(h=0)}}for(;H!==a;)f[q++]=n[H++];return q-w}(f.$,f.mf,j,p,l,o,q);if(f.mf+=n,f.M-=n,f.mf>=w)return f.C=4,f.j=12,0;f.j=4}return 0}function D(f,w){let b=f.mf;const j=b;for(;f.hf!==f.if;){const j=w-b,l=f.af[f.uf+1]-f.af[f.uf]-f.zf;let m=f.hf-f.if;if(m>l&&(m=l),m>j&&(m=j),f.$.set(f.yf[f.uf].subarray(f.zf,f.zf+m),b),b+=m,f.zf+=m,f.if+=m,m===l&&(f.uf++,f.zf=0),b>=w)break}return b-j}function F(f){let w;if(0===f.j)return lf(f,-25);if(f.j<0)return lf(f,-28);if(11===f.j)return lf(f,-22);if(1===f.j){const w=function(f){const w=f.lf;if(f.lf=0,f.v>=16&&(f.k=f.t[f.H++]<<16|f.k>>>16,f.v-=16),0===X(f,1))return 16;let b=X(f,3);return 0!==b?17+b:(b=X(f,3),0!==b?1===b?0===w?-1:(f.lf=1,1===X(f,1)?-1:(b=X(f,6),b<10||b>30?-1:b)):8+b:17)}(f);if(-1===w)return lf(f,-11);f.N=1<<w,f.Wf=f.N-16,f.j=2}let l=A(f),m=f.L-1,p=f.$;for(;10!==f.j;)switch(f.j){case 2:if(f.M<0)return lf(f,-10);if(w=K(f),w<0)return w;l=A(f),m=f.L-1,p=f.$;continue;case 3:if(w=c(f),w<0)return w;f.j=4;continue;case 4:if(f.M<=0){f.j=2;continue}if(f.H>2030&&(w=J(f),w<0))return w;0===f.A&&I(f),f.A--,f.v>=16&&(f.k=f.t[f.H++]<<16|f.k>>>16,f.v-=16);const q=e(f._,f.D,f)<<2,o=n[q],g=n[q+1],k=n[q+2];f.Bf=n[q+3],f.v>=16&&(f.k=f.t[f.H++]<<16|f.k>>>16,f.v-=16);const s=255&o;f.Yf=g+(s<=16?X(f,s):M(f,s)),f.v>=16&&(f.k=f.t[f.H++]<<16|f.k>>>16,f.v-=16);const t=o>>8;f.rf=k+(t<=16?X(f,t):M(f,t)),f.Af=0,f.j=7;continue;case 7:if(0!==f.bf)for(;f.Af<f.Yf;){if(f.H>2030&&(w=J(f),w<0))return w;if(0===f.i&&r(f),f.i--,f.v>=16&&(f.k=f.t[f.H++]<<16|f.k>>>16,f.v-=16),p[f.mf]=e(f.J,f.K,f),f.mf++,f.Af++,f.mf>=l){f.C=7,f.j=12;break}}else{let b=255&p[f.mf-1&m],j=255&p[f.mf-2&m];for(;f.Af<f.Yf;){if(f.H>2030&&(w=J(f),w<0))return w;0===f.i&&r(f);const m=x[f.B+b]|x[f.Y+j],q=255&f.T[f.R+m];if(f.i--,j=b,f.v>=16&&(f.k=f.t[f.H++]<<16|f.k>>>16,f.v-=16),b=e(f.J,q,f),p[f.mf]=b,f.mf++,f.Af++,f.mf>=l){f.C=7,f.j=12;break}}}if(7!==f.j)continue;if(f.M-=f.Yf,f.M<=0){f.j=4;continue}let v=f.Bf;if(v<0)f.vf=f.h[f.m];else{if(f.H>2030&&(w=J(f),w<0))return w;0===f.F&&R(f),f.F--,f.v>=16&&(f.k=f.t[f.H++]<<16|f.k>>>16,f.v-=16);const l=255&f.jf[f.P+v];if(v=e(f.X,l,f),v<16){const w=f.m+b[v]&3;if(f.vf=f.h[w]+j[v],f.vf<0)return lf(f,-12)}else{const w=f.p[v];let b;f.v+w<=32?b=X(f,w):(f.v>=16&&(f.k=f.t[f.H++]<<16|f.k>>>16,f.v-=16),b=w<=16?X(f,w):M(f,w)),f.vf=f.q[v]+(b<<f.ff)}}if(f.maxDistance!==f.Wf&&f.mf<f.Wf?f.maxDistance=f.mf:f.maxDistance=f.Wf,f.vf>f.maxDistance){f.j=9;continue}if(v>0&&(f.m=f.m+1&3,f.h[f.m]=f.vf),f.rf>f.M)return lf(f,-9);f.Af=0,f.j=8;continue;case 8:let d=f.mf-f.vf&m,H=f.mf;const a=f.rf-f.Af,u=d+a,z=H+a;if(u<m&&z<m){if(a<12||u>H&&z>d){const f=a+3>>2;for(let w=0;w<f;++w)p[H++]=p[d++],p[H++]=p[d++],p[H++]=p[d++],p[H++]=p[d++]}else p.copyWithin(H,d,u);f.Af+=a,f.M-=a,f.mf+=a}else for(;f.Af<f.rf;)if(p[f.mf]=p[f.mf-f.vf&m],f.M--,f.mf++,f.Af++,f.mf>=l){f.C=8,f.j=12;break}8===f.j&&(f.j=4);continue;case 9:if(w=V(f,l),w<0)return w;continue;case 14:if(f.mf+=D(f,l),f.mf>=l)return f.C=14,f.j=12,2;f.j=4;continue;case 5:for(;f.M>0;){if(f.H>2030&&(w=J(f),w<0))return w;f.v>=16&&(f.k=f.t[f.H++]<<16|f.k>>>16,f.v-=16),X(f,8),f.M--}f.j=2;continue;case 6:if(w=y(f),w<0)return w;continue;case 12:f.nf=Math.min(f.mf,f.L),f.j=13;continue;case 13:if(w=W(f),0!==w)return w;f.mf>=f.Wf&&(f.maxDistance=f.Wf),f.mf>=f.L&&(f.mf>f.L&&p.copyWithin(0,f.L,f.mf),f.mf=f.mf&m,f.gf=0),f.j=f.C;continue;default:return lf(f,-28)}return 10!==f.j?lf(f,-29):f.M<0?lf(f,-10):(w=O(f),0!==w?w:(w=_(f,1),0!==w?w:1))}!function(f){const w=new Int32Array(24),b=new Int32Array(24);b[0]=2;for(let f=0;f<23;++f)w[f+1]=w[f]+(1<<q[f]),b[f+1]=b[f]+(1<<o[f]);for(let j=0;j<704;++j){let l=j>>6,m=-4;l>=2&&(l-=2,m=0);const p=(170064>>2*l&3)<<3|j>>3&7,n=(156228>>2*l&3)<<3|7&j,g=b[n],k=m+Math.min(g,5)-2,s=4*j;f[s]=q[p]|o[n]<<8,f[s+1]=w[p],f[s+2]=b[n],f[s+3]=k}}(n);const Q=new function(f,w,b){this.If=0,this.Rf=new Int32Array(0),this.Kf=new Int8Array(0),this.Tf=new Int32Array(0),this.cf=new Int16Array(0),this.If=f,this.Rf=new Int32Array(3*f),this.cf=new Int16Array(f),this.Kf=new Int8Array(w),this.Tf=new Int32Array(b+1)}(121,167,50);function S(f,w){let b=1<<w-1;for(;f&b;)b>>=1;return(f&b-1)+b}function P(f,w,b,j,l){let m=j;for(;m>0;)m-=b,f[w+m]=l}function U(f,w,b){let j=w,l=1<<j-b;for(;j<15&&(l-=f[j],!(l<=0));)j++,l<<=1;return j-b}function C(f,w,b,j,l){const m=f[w],p=new Int32Array(l),q=new Int32Array(16),o=new Int32Array(16);for(let f=0;f<l;++f)q[j[f]]++;o[1]=0;for(let f=1;f<15;++f)o[f+1]=o[f]+q[f];for(let f=0;f<l;++f)0!==j[f]&&(p[o[j[f]]++]=f);let n=b,g=1<<n,k=g;if(1===o[15]){for(let w=0;w<k;++w)f[m+w]=p[0];return k}let s=0,t=0,v=1;for(let w=1;w<=b;++w)for(v<<=1;q[w]>0;)P(f,m+s,v,g,w<<16|p[t++]),s=S(s,w),q[w]--;const e=k-1;let d=-1,H=m;v=1;for(let w=b+1;w<=15;++w)for(v<<=1;q[w]>0;)(s&e)!==d&&(H+=g,n=U(q,w,b),g=1<<n,k+=g,d=s&e,f[m+d]=n+b<<16|H-m-d),P(f,H+(s>>b),v,g,w-b<<16|p[t++]),s=S(s,w),q[w]--;return k}function J(f){if(0!==f.u)return Z(f)>=-2?0:lf(f,-16);const w=f.H<<1;let b=4096-w;for(f.o.copyWithin(0,w,4096),f.H=0;b<4096;){const w=4096-b,j=bf(f,f.o,b,w);if(j<-1)return j;if(j<=0){f.u=1,f.Vf=b,b+=1;break}b+=j}return function(f,w){const b=f.o,j=w>>1,l=f.t;for(let f=0;f<j;++f)l[f]=255&b[2*f]|(255&b[2*f+1])<<8}(f,b),0}function _(f,w){if(0===f.u)return 0;const b=(f.H<<1)+(f.v+7>>3)-4;return b>f.Vf?lf(f,-13):0!==w&&b!==f.Vf?lf(f,-17):0}function X(f,w){const b=f.k>>>f.v&(1<<w)-1;return f.v+=w,b}function M(f,w){const b=X(f,16);return f.k=f.t[f.H++]<<16|f.k>>>16,f.v-=16,b|X(f,w-16)<<16}function E(f){if(f.H>2030){const w=J(f);if(0!==w)return w}let w=_(f,0);return 0!==w?w:(f.k=f.t[f.H++]<<16|f.k>>>16,f.v-=16,f.k=f.t[f.H++]<<16|f.k>>>16,f.v-=16,0)}function G(f){return 32===f.v?E(f):0}function O(f){const w=32-f.v&7;if(0!==w){if(0!==X(f,w))return lf(f,-5)}return 0}function Z(f){let w=2048;return 0!==f.u&&(w=f.Vf+1>>1),w-f.H}!function(f,w,b,j,l){const m=jf(j),p=m.length;let q=1,o=0;for(let b=0;b<p;++b){const j=m[b];35===j?w[q++]=o:f[o++]=j}for(let f=0;f<363;++f)b[f]=l.charCodeAt(f)-32}(Q.Kf,Q.Tf,Q.Rf,'# #s #, #e #.# the #.com/#\xc2\xa0# of # and # in # to #"#">#\n#]# for # a # that #. # with #\'# from # by #. The # on # as # is #ing #\n\t#:#ed #(# at #ly #="# of the #. This #,# not #er #al #=\'#ful #ive #less #est #ize #ous #',"     !! ! ,  *!  &!  \" !  ) *   * -  ! # !  #!*!  +  ,$ !  -  %  .  / #   0  1 .  \"   2  3!*   4%  ! # /   5  6  7  8 0  1 &   $   9 +   :  ;  < '  !=  >  ?! 4  @ 4  2  &   A *# (   B  C& ) %  ) !*# *-% A +! *.  D! %'  & E *6  F  G% ! *A *%  H! D  I!+!  J!+   K +- *4! A  L!*4  M  N +6  O!*% +.! K *G  P +%(  ! G *D +D  Q +# *K!*G!+D!+# +G +A +4!+% +K!+4!*D!+K!*K");const x=new Int32Array(2048);function L(){this.$=new Int8Array(0),this.W=new Int8Array(0),this.T=new Int8Array(0),this.jf=new Int8Array(0),this.p=new Int8Array(0),this.kf=new Int8Array(0),this.o=new Int8Array(0),this.t=new Int16Array(0),this.Df=new Int32Array(0),this.h=new Int32Array(0),this.l=new Int32Array(0),this.J=new Int32Array(0),this._=new Int32Array(0),this.X=new Int32Array(0),this.q=new Int32Array(0),this.Ff=0,this.j=0,this.C=0,this.k=0,this.v=0,this.H=0,this.Vf=0,this.u=0,this.M=0,this.U=0,this.G=0,this.O=0,this.i=0,this.I=0,this.A=0,this.V=0,this.F=0,this.S=0,this.mf=0,this.maxDistance=0,this.m=0,this.bf=0,this.K=0,this.D=0,this.Af=0,this.Yf=0,this.R=0,this.P=0,this.B=0,this.Y=0,this.Bf=0,this.wf=0,this.ff=0,this.vf=0,this.rf=0,this.Wf=0,this.N=0,this.L=0,this.Z=0,this.sf=0,this.pf=0,this.qf=0,this.gf=0,this.nf=0,this.tf=0,this.lf=0,this.Qf=0,this.ef=0,this.uf=0,this.zf=0,this.hf=0,this.if=0,this.yf=new Array(0),this.af=new Int32Array(0),this.df=0,this.Hf=new Int8Array(0),this.input=new wf(new Int8Array(0)),this.$=new Int8Array(0),this.h=new Int32Array(10),this.h[0]=16,this.h[1]=15,this.h[2]=11,this.h[3]=4}!function(f,w,b){for(let w=0;w<256;++w)f[w]=63&w,f[512+w]=w>>2,f[1792+w]=2+(w>>6);for(let b=0;b<128;++b)f[1024+b]=4*(w.charCodeAt(b)-32);for(let w=0;w<64;++w)f[1152+w]=1&w,f[1216+w]=2+(1&w);let j=1280;for(let w=0;w<19;++w){const l=3&w,m=b.charCodeAt(w)-32;for(let w=0;w<m;++w)f[j++]=l}for(let w=0;w<16;++w)f[1792+w]=1,f[2032+w]=6;f[1792]=0,f[2047]=7;for(let w=0;w<256;++w)f[1536+w]=f[1792+w]<<3}(x,"         !!  !                  \"#$##%#$&'##(#)#++++++++++((&*'##,---,---,-----,-----,-----&#'###.///.///./////./////./////&#'# ","A/*  ':  & : $  \x81 @");let N=new Int8Array(0);const $=new Int32Array(32),ff=new Int32Array(32);{const f=new Int8Array(122784),w=new Int32Array(25);!function(f,w,b,j,l,m){const p=function(f){const w=f.length,b=new Int8Array(w);for(let j=0;j<w;++j)b[j]=f.charCodeAt(j);return b}(w+b),q=jf(j);let o=0;const n=q.length>>1;for(let f=0;f<n;++f){const w=q[2*f]-36,b=q[2*f+1]-36;for(let f=0;f<w;++f)p[o]=3^p[o],o++;for(let f=0;f<b;++f)p[o]=236^p[o],o++}for(let f=0;f<m.length;++f)l[f]=m.charCodeAt(f)-65;f.set(p)}(f,'wjnfgltmojefofewab`h`lgfgbwbpkltlmozpjwf`jwzlsfmivpwojhfeqfftlqhwf{wzfbqlufqalgzolufelqnallhsobzojufojmfkfosklnfpjgfnlqftlqgolmdwkfnujftejmgsbdfgbzpevookfbgwfqnfb`kbqfbeqlnwqvfnbqhbaofvslmkjdkgbwfobmgmftpfufmmf{w`bpfalwkslpwvpfgnbgfkbmgkfqftkbwmbnfOjmhaoldpjyfabpfkfognbhfnbjmvpfq$*#(klogfmgptjwkMftpqfbgtfqfpjdmwbhfkbufdbnfpffm`boosbwktfoosovpnfmvejonsbqwiljmwkjpojpwdllgmffgtbzptfpwilapnjmgboploldlqj`kvpfpobpwwfbnbqnzellghjmdtjoofbpwtbqgafpwejqfSbdfhmltbtbz-smdnlufwkbmolbgdjufpfoemlwfnv`keffgnbmzql`hj`lmlm`follhkjgfgjfgKlnfqvofklpwbib{jmel`ovaobtpofppkboeplnfpv`kylmf233&lmfp`bqfWjnfqb`faovfelvqtffheb`fklsfdbufkbqgolpwtkfmsbqhhfswsbpppkjsqllnKWNOsobmWzsfglmfpbufhffseobdojmhplogejufwllhqbwfwltmivnswkvpgbqh`bqgejofefbqpwbzhjoowkbweboobvwlfufq-`lnwbohpklsulwfgffsnlgfqfpwwvqmalqmabmgefooqlpfvqo+phjmqlof`lnfb`wpbdfpnffwdlog-isdjwfnubqzefowwkfmpfmggqlsUjft`lsz2-3!?,b=pwlsfopfojfpwlvqsb`h-djesbpw`pp<dqbznfbm%dw8qjgfpklwobwfpbjgqlbgubq#effoilkmqj`hslqwebpw$VB.gfbg?,a=sllqajoowzsfV-P-tllgnvpw1s{8JmelqbmhtjgftbmwtbooofbgX3^8sbvotbufpvqf\'+$ tbjwnbppbqnpdlfpdbjmobmdsbjg"..#ol`hvmjwqllwtbohejqntjef{no!plmdwfpw13s{hjmgqltpwlloelmwnbjopbefpwbqnbsp`lqfqbjmeoltabazpsbmpbzp7s{85s{8bqwpellwqfbotjhjkfbwpwfswqjslqd,obhftfbhwlogElqn`bpwebmpabmhufqzqvmpivozwbph2s{8dlbodqftpoltfgdfjg>!pfwp6s{8-ip<73s{je#+pllmpfbwmlmfwvafyfqlpfmwqffgeb`wjmwldjewkbqn2;s{`bnfkjooalogyllnuljgfbpzqjmdejoosfbhjmjw`lpw0s{8ib`hwbdpajwpqloofgjwhmftmfbq?"..dqltIPLMgvwzMbnfpbofzlv#olwpsbjmibyy`logfzfpejpkttt-qjphwbapsqfu23s{qjpf16s{Aovfgjmd033/abooelqgfbqmtjogal{-ebjqob`hufqpsbjqivmfwf`kje+"sj`hfujo\'+! tbqnolqgglfpsvoo/333jgfbgqbtkvdfpslwevmgavqmkqfe`foohfzpwj`hklvqolppevfo21s{pvjwgfboQPP!bdfgdqfzDFW!fbpfbjnpdjqobjgp;s{8mbuzdqjgwjsp :::tbqpobgz`bqp*8#~sks<kfoowbootklnyk9\t),\x0e\t#233kboo-\t\tB4s{8svpk`kbw3s{8`qft),?,kbpk46s{eobwqbqf#%%#wfoo`bnslmwlobjgnjppphjswfmwejmfnbofdfwpsolw733/\x0e\t\x0e\t`lloeffw-sks?aq=fqj`nlpwdvjgafoogfp`kbjqnbwkbwln,jnd% ;1ov`h`fmw3338wjmzdlmfkwnopfoogqvdEQFFmlgfmj`h<jg>olpfmvooubpwtjmgQPP#tfbqqfozaffmpbnfgvhfmbpb`bsftjpkdvoeW109kjwppolwdbwfhj`haovqwkfz26s{$$*8*8!=npjftjmpajqgplqwafwbpffhW2;9lqgpwqffnboo53s{ebqn\x0elupalzpX3^-$*8!SLPWafbqhjgp*8~~nbqzwfmg+VH*rvbgyk9\n.pjy....sqls$*8\x0eojewW2:9uj`fbmgzgfaw=QPPsllomf`haoltW259gllqfuboW249ofwpebjolqbosloomlub`lopdfmf#\x0elxplewqlnfwjooqlpp?k0=slvqebgfsjmh?wq=njmj*\x7f"+njmfyk9\x04abqpkfbq33*8njoh#..=jqlmeqfggjphtfmwpljosvwp,ip,klozW119JPAMW139bgbnpffp?k1=iplm$/#$`lmwW129#QPPollsbpjbnllm?,s=plvoOJMFelqw`bqwW279?k2=;3s{"..?:s{8W379njhf975Ymj`fjm`kZlqhqj`fyk9\b$**8svqfnbdfsbqbwlmfalmg904Y\\le\\$^*8333/yk9\vwbmhzbqgaltoavpk965YIbub03s{\t\x7f~\t&@0&907YifeeF[SJ`bpkujpbdloepmltyk9\x05rvfq-`pppj`hnfbwnjm-ajmggfookjqfsj`pqfmw905YKWWS.132elwltloeFMG#{al{967YALGZgj`h8\t~\tf{jw906Yubqpafbw$~*8gjfw:::8bmmf~~?,Xj^-Obmdhn.^tjqfwlzpbggppfbobof{8\t\n~f`klmjmf-lqd336*wlmziftppbmgofdpqlle333*#133tjmfdfbqgldpallwdbqz`vwpwzofwfnswjlm-{no`l`hdbmd\'+$-63s{Sk-Gnjp`bobmolbmgfphnjofqzbmvmj{gjp`*8~\tgvpw`ojs*-\t\t43s{.133GUGp4^=?wbsfgfnlj((*tbdffvqlskjolswpklofEBRpbpjm.15WobapsfwpVQO#avoh`llh8~\x0e\tKFBGX3^*baaqivbm+2:;ofpkwtjm?,j=plmzdvzpev`hsjsf\x7f.\t"331*mgltX2^8X^8\tOld#pbow\x0e\t\n\nabmdwqjnabwk*x\x0e\t33s{\t~*8hl9\0effpbg=\x0ep9,,#X^8wloosovd+*x\tx\x0e\t#-ip$133sgvboalbw-ISD*8\t~rvlw*8\t\t$*8\t\x0e\t~\x0e1327132613251324132;132:13131312131113101317131613151314131;131:130313021301130013071306130513041320132113221323133:133;133413351336133713301331133213332:::2::;2::42::52::62::72::02::12::22::32:;:2:;;2:;42:;52:;62:;72:;02:;12:;22:;32:4:2:4;2:442:452:462:472:402:412:422:432:5:2:5;2:542:552:562:572:502:512:522:532:6:2:6;2:642:652:662:672:602:612:622:632333231720:73333::::`lnln/Mpfpwffpwbsfqlwlglkb`f`bgbb/]lajfmg/Abbp/Aujgb`bpllwqlelqlplollwqb`vbogjilpjgldqbmwjslwfnbgfafbodlrv/Efpwlmbgbwqfpsl`l`bpbabilwlgbpjmlbdvbsvfpvmlpbmwfgj`fovjpfoobnbzlylmbbnlqsjpllaqb`oj`foolgjlpklqb`bpj<[<\\<Q<\\<R<P=l<\\=l=o=n<\\<Q<Y<S<R<R=n<T<[<Q<R<X<R=n<R<Z<Y<R<Q<T=i<q<\\<Y<Y<]=g<P=g<~=g=m<R<^=g<^<R<q<R<R<]<s<R<W<T<Q<T<L<H<q<Y<p=g=n=g<r<Q<T<P<X<\\<{<\\<x<\\<q=o<r<]=n<Y<t<[<Y<U<Q=o<P<P<N=g=o<Z5m5f4O5j5i4K5i4U5o5h4O5d4]4C5f4K5m5e5k5d5h5i5h5o4K5d5h5k4D4_4K5h4I5j5k5f4O5f5n4C5k5h4G5i4D5k5h5d5h5f4D5h4K5f4D5o4X5f4K5i4O5i5j4F4D5f5h5j4A4D5k5i5i4X5d4Xejqpwujgflojdkwtlqognfgjbtkjwf`olpfaob`hqjdkwpnbooallhpsob`fnvpj`ejfoglqgfqsljmwubovfofufowbaofalbqgklvpfdqlvstlqhpzfbqppwbwfwlgbztbwfqpwbqwpwzofgfbwksltfqsklmfmjdkwfqqlqjmsvwbalvwwfqnpwjwofwllopfufmwol`bowjnfpobqdftlqgpdbnfppklqwpsb`fel`vp`ofbqnlgfoaol`hdvjgfqbgjlpkbqftlnfmbdbjmnlmfzjnbdfmbnfpzlvmdojmfpobwfq`lolqdqffmeqlmw%bns8tbw`kelq`fsqj`fqvofpafdjmbewfqujpjwjppvfbqfbpafoltjmgf{wlwboklvqpobafosqjmwsqfppavjowojmhppsffgpwvgzwqbgfelvmgpfmpfvmgfqpkltmelqnpqbmdfbggfgpwjoonlufgwbhfmbalufeobpkej{fglewfmlwkfqujftp`kf`hofdboqjufqjwfnprvj`hpkbsfkvnbmf{jpwdljmdnlujfwkjqgabpj`sfb`fpwbdftjgwkoldjmjgfbptqlwfsbdfpvpfqpgqjufpwlqfaqfbhplvwkulj`fpjwfpnlmwktkfqfavjogtkj`kfbqwkelqvnwkqffpslqwsbqwz@oj`holtfqojufp`obppobzfqfmwqzpwlqzvpbdfplvmg`lvqwzlvq#ajqwkslsvswzsfpbssozJnbdfafjmdvssfqmlwfpfufqzpkltpnfbmpf{wqbnbw`kwqb`hhmltmfbqozafdbmpvsfqsbsfqmlqwkofbqmdjufmmbnfgfmgfgWfqnpsbqwpDqlvsaqbmgvpjmdtlnbmebopfqfbgzbvgjlwbhfptkjof-`ln,ojufg`bpfpgbjoz`kjogdqfbwivgdfwklpfvmjwpmfufqaqlbg`lbpw`lufqbssofejofp`z`ofp`fmfsobmp`oj`htqjwfrvffmsjf`ffnbjoeqbnflogfqsklwlojnjw`b`kf`jujop`boffmwfqwkfnfwkfqfwlv`kalvmgqlzbobphfgtklofpjm`fpwl`h#mbnfebjwkkfbqwfnswzleefqp`lsfltmfgnjdkwboavnwkjmhaollgbqqbznbilqwqvpw`bmlmvmjlm`lvmwubojgpwlmfPwzofOldjmkbsszl``vqofew9eqfpkrvjwfejonpdqbgfmffgpvqabmejdkwabpjpklufqbvwl8qlvwf-kwnonj{fgejmboZlvq#pojgfwlsj`aqltmbolmfgqbtmpsojwqfb`kQjdkwgbwfpnbq`krvlwfdllgpOjmhpglvawbpzm`wkvnaboolt`kjfezlvwkmlufo23s{8pfqufvmwjokbmgp@kf`hPsb`frvfqzibnfpfrvbowtj`f3/333Pwbqwsbmfoplmdpqlvmgfjdkwpkjewtlqwkslpwpofbgptffhpbuljgwkfpfnjofpsobmfpnbqwboskbsobmwnbqhpqbwfpsobzp`objnpbofpwf{wppwbqptqlmd?,k0=wkjmd-lqd,nvowjkfbqgSltfqpwbmgwlhfmplojg+wkjpaqjmdpkjsppwbeewqjfg`boopevoozeb`wpbdfmwWkjp#,,..=bgnjmfdzswFufmw26s{8Fnbjowqvf!`qlpppsfmwaoldpal{!=mlwfgofbuf`kjmbpjyfpdvfpw?,k7=qlalwkfbuzwqvf/pfufmdqbmg`qjnfpjdmpbtbqfgbm`fskbpf=?"..fm\\VP% 0:8133s{\\mbnfobwjmfmilzbib{-bwjlmpnjwkV-P-#klogpsfwfqjmgjbmbu!=`kbjmp`lqf`lnfpgljmdsqjlqPkbqf2::3pqlnbmojpwpibsbmeboopwqjboltmfqbdqff?,k1=bavpfbofqwlsfqb!.,,T`bqgpkjoopwfbnpSklwlwqvwk`ofbm-sks<pbjmwnfwboolvjpnfbmwsqlleaqjfeqlt!=dfmqfwqv`hollhpUbovfEqbnf-mfw,..=\t?wqz#x\tubq#nbhfp`lpwpsobjmbgvowrvfpwwqbjmobalqkfosp`bvpfnbdj`nlwlqwkfjq163s{ofbpwpwfsp@lvmw`lvogdobpppjgfpevmgpklwfobtbqgnlvwknlufpsbqjpdjufpgvw`kwf{bpeqvjwmvoo/\x7f\x7fX^8wls!=\t?"..SLPW!l`fbm?aq,=eollqpsfbhgfswk#pjyfabmhp`bw`k`kbqw13s{8bojdmgfboptlvog63s{8vqo>!sbqhpnlvpfNlpw#---?,bnlmdaqbjmalgz#mlmf8abpfg`bqqzgqbewqfefqsbdf\\klnf-nfwfqgfobzgqfbnsqlufiljmw?,wq=gqvdp?"..#bsqjojgfboboofmf{b`welqwk`lgfpoldj`Ujft#pffnpaobmhslqwp#+133pbufg\\ojmhdlbopdqbmwdqffhklnfpqjmdpqbwfg03s{8tklpfsbqpf+*8!#Aol`hojmv{ilmfpsj{fo$*8!=*8je+.ofewgbujgklqpfEl`vpqbjpfal{fpWqb`hfnfmw?,fn=abq!=-pq`>wltfqbow>!`baofkfmqz17s{8pfwvsjwbozpkbqsnjmlqwbpwftbmwpwkjp-qfpfwtkffodjqop,`pp,233&8`ovappwveeajaofulwfp#2333hlqfb~*8\x0e\tabmgprvfvf>#x~8;3s{8`hjmdx\x0e\t\n\nbkfbg`ol`hjqjpkojhf#qbwjlpwbwpElqn!zbkll*X3^8Balvwejmgp?,k2=gfavdwbphpVQO#>`foop~*+*821s{8sqjnfwfoopwvqmp3{533-isd!psbjmafb`kwb{fpnj`qlbmdfo..=?,djewppwfuf.ojmhalgz-~*8\t\nnlvmw#+2::EBR?,qldfqeqbmh@obpp1;s{8effgp?k2=?p`lwwwfpwp11s{8gqjmh*#\x7f\x7f#oftjppkboo 30:8#elq#olufgtbpwf33s{8ib9\x0fnpjnlm?elmwqfsoznffwpvmwfq`kfbswjdkwAqbmg*#">#gqfpp`ojspqllnplmhfznlajonbjm-Mbnf#sobwfevmmzwqffp`ln,!2-isdtnlgfsbqbnPWBQWofew#jggfm/#132*8\t~\telqn-ujqvp`kbjqwqbmptlqpwSbdfpjwjlmsbw`k?"..\tl.`b`ejqnpwlvqp/333#bpjbmj((*xbglaf$*X3^jg>23alwk8nfmv#-1-nj-smd!hfujm`lb`k@kjogaqv`f1-isdVQO*(-isd\x7fpvjwfpoj`fkbqqz213!#ptffwwq=\x0e\tmbnf>gjfdlsbdf#ptjpp..=\t\t eee8!=Old-`ln!wqfbwpkffw*#%%#27s{8poffsmwfmwejofgib9\x0fojg>!`Mbnf!tlqpfpklwp.al{.gfowb\t%ow8afbqp97;Y?gbwb.qvqbo?,b=#psfmgabhfqpklsp>#!!8sks!=`wjlm20s{8aqjbmkfoolpjyf>l>&1E#iljmnbzaf?jnd#jnd!=/#eipjnd!#!*X3^NWlsAWzsf!mftozGbmph`yf`kwqbjohmltp?,k6=ebr!=yk.`m23*8\t.2!*8wzsf>aovfpwqvozgbujp-ip$8=\x0e\t?"pwffo#zlv#k1=\x0e\telqn#ifpvp233&#nfmv-\x0e\t\n\x0e\ttbofpqjphpvnfmwggjmda.ojhwfb`kdje!#ufdbpgbmphffpwjpkrjspvlnjplaqfgfpgffmwqfwlglpsvfgfb/]lpfpw/Mwjfmfkbpwblwqlpsbqwfglmgfmvfulkb`fqelqnbnjpnlnfilqnvmglbrv/Ag/Abpp/_olbzvgbef`kbwlgbpwbmwlnfmlpgbwlplwqbppjwjlnv`klbklqbovdbqnbzlqfpwlpklqbpwfmfqbmwfpelwlpfpwbpsb/Apmvfubpbovgelqlpnfgjlrvjfmnfpfpslgfq`kjofpfq/Muf`fpgf`jqilp/Efpwbqufmwbdqvslkf`klfoolpwfmdlbnjdl`lpbpmjufodfmwfnjpnbbjqfpivojlwfnbpkb`jbebulqivmjlojaqfsvmwlavfmlbvwlqbaqjoavfmbwf{wlnbqylpbafqojpwbovfdl`/_nlfmfqlivfdlsfq/Vkbafqfpwlzmvm`bnvifqubolqevfqbojaqldvpwbjdvboulwlp`bplpdv/Absvfglplnlpbujplvpwfggfafmml`kfavp`bebowbfvqlppfqjfgj`kl`vqpl`obuf`bpbpof/_msobylobqdllaqbpujpwbbslzlivmwlwqbwbujpwl`qfbq`bnslkfnlp`jm`l`bqdlsjplplqgfmkb`fm/Mqfbgjp`lsfgql`fq`bsvfgbsbsfonfmlq/Vwjo`obqlilqdf`boofslmfqwbqgfmbgjfnbq`bpjdvffoobppjdol`l`kfnlwlpnbgqf`obpfqfpwlmj/]lrvfgbsbpbqabm`lkjilpujbifsbaol/Epwfujfmfqfjmlgfibqelmgl`bmbomlqwfofwqb`bvpbwlnbqnbmlpovmfpbvwlpujoobufmglsfpbqwjslpwfmdbnbq`loofubsbgqfvmjglubnlpylmbpbnalpabmgbnbqjbbavplnv`kbpvajqqjlibujujqdqbgl`kj`bboo/Ailufmgj`kbfpwbmwbofppbojqpvfolsfplpejmfpoobnbavp`l/Epwboofdbmfdqlsobybkvnlqsbdbqivmwbglaofjpobpalopbab/]lkbaobov`kb/mqfbgj`fmivdbqmlwbpuboofboo/M`bqdbglolqbabilfpw/Edvpwlnfmwfnbqjlejqnb`lpwlej`kbsobwbkldbqbqwfpofzfpbrvfonvpflabpfpsl`lpnjwbg`jfol`kj`lnjfgldbmbqpbmwlfwbsbgfafpsobzbqfgfppjfwf`lqwf`lqfbgvgbpgfpflujfilgfpfbbdvbp%rvlw8glnbjm`lnnlmpwbwvpfufmwpnbpwfqpzpwfnb`wjlmabmmfqqfnlufp`qloovsgbwfdolabonfgjvnejowfqmvnafq`kbmdfqfpvowsvaoj`p`qffm`kllpfmlqnbowqbufojppvfpplvq`fwbqdfwpsqjmdnlgvofnlajofptjw`ksklwlpalqgfqqfdjlmjwpfoepl`jbob`wjuf`lovnmqf`lqgelooltwjwof=fjwkfqofmdwkebnjozeqjfmgobzlvwbvwklq`qfbwfqfujftpvnnfqpfqufqsobzfgsobzfqf{sbmgsloj`zelqnbwglvaofsljmwppfqjfpsfqplmojujmdgfpjdmnlmwkpelq`fpvmjrvftfjdkwsflsoffmfqdzmbwvqfpfbq`kejdvqfkbujmd`vpwlnleepfwofwwfqtjmgltpvanjwqfmgfqdqlvspvsolbgkfbowknfwklgujgflpp`klloevwvqfpkbgltgfabwfubovfpLaif`wlwkfqpqjdkwpofbdvf`kqlnfpjnsofmlwj`fpkbqfgfmgjmdpfbplmqfslqwlmojmfprvbqfavwwlmjnbdfpfmbaofnlujmdobwfpwtjmwfqEqbm`fsfqjlgpwqlmdqfsfbwOlmglmgfwbjoelqnfggfnbmgpf`vqfsbppfgwlddofsob`fpgfuj`fpwbwj``jwjfppwqfbnzfooltbwwb`hpwqffweojdkwkjggfmjmel!=lsfmfgvpfevouboofz`bvpfpofbgfqpf`qfwpf`lmggbnbdfpslqwpf{`fswqbwjmdpjdmfgwkjmdpfeef`wejfogppwbwfpleej`fujpvbofgjwlqulovnfQfslqwnvpfvnnlujfpsbqfmwb``fppnlpwoznlwkfq!#jg>!nbqhfwdqlvmg`kbm`fpvqufzafelqfpznalonlnfmwpsff`knlwjlmjmpjgfnbwwfq@fmwfqlaif`wf{jpwpnjggofFvqlsfdqltwkofdb`znbmmfqfmlvdk`bqffqbmptfqlqjdjmslqwbo`ojfmwpfof`wqbmgln`olpfgwlsj`p`lnjmdebwkfqlswjlmpjnsozqbjpfgfp`bsf`klpfm`kvq`kgfejmfqfbplm`lqmfqlvwsvwnfnlqzjeqbnfsloj`fnlgfopMvnafqgvqjmdleefqppwzofphjoofgojpwfg`boofgpjoufqnbqdjmgfofwfafwwfqaqltpfojnjwpDolabopjmdoftjgdfw`fmwfqavgdfwmltqbs`qfgjw`objnpfmdjmfpbefwz`klj`fpsjqjw.pwzofpsqfbgnbhjmdmffgfgqvppjbsofbpff{wfmwP`qjswaqlhfmbooltp`kbqdfgjujgfeb`wlqnfnafq.abpfgwkflqz`lmejdbqlvmgtlqhfgkfosfg@kvq`kjnsb`wpklvogbotbzpoldl!#alwwlnojpw!=*xubq#sqfej{lqbmdfKfbgfq-svpk+`lvsofdbqgfmaqjgdfobvm`kQfujftwbhjmdujpjlmojwwofgbwjmdAvwwlmafbvwzwkfnfpelqdlwPfbq`kbm`klqbonlpwolbgfg@kbmdfqfwvqmpwqjmdqfolbgNlajofjm`lnfpvssozPlvq`flqgfqpujftfg%maps8`lvqpfBalvw#jpobmg?kwno#`llhjfmbnf>!bnbylmnlgfqmbguj`fjm?,b=9#Wkf#gjboldklvpfpAFDJM#Nf{j`lpwbqwp`fmwqfkfjdkwbggjmdJpobmgbppfwpFnsjqfP`kllofeelqwgjqf`wmfbqoznbmvboPfof`w-\t\tLmfiljmfgnfmv!=SkjojsbtbqgpkbmgofjnslqwLeej`fqfdbqgphjoopmbwjlmPslqwpgfdqfftffhoz#+f-d-afkjmggl`wlqolddfgvmjwfg?,a=?,afdjmpsobmwpbppjpwbqwjpwjppvfg033s{\x7f`bmbgbbdfm`zp`kfnfqfnbjmAqbyjopbnsofoldl!=afzlmg.p`bofb``fswpfqufgnbqjmfEllwfq`bnfqb?,k2=\t\\elqn!ofbufppwqfpp!#,=\x0e\t-dje!#lmolbgolbgfqL{elqgpjpwfqpvqujuojpwfmefnbofGfpjdmpjyf>!bssfbowf{w!=ofufopwkbmhpkjdkfqelq`fgbmjnbobmzlmfBeqj`bbdqffgqf`fmwSflsof?aq#,=tlmgfqsqj`fpwvqmfg\x7f\x7f#x~8nbjm!=jmojmfpvmgbztqbs!=ebjofg`fmpvpnjmvwfafb`lmrvlwfp263s{\x7ffpwbwfqfnlwffnbjo!ojmhfgqjdkw8pjdmboelqnbo2-kwnopjdmvssqjm`feolbw9-smd!#elqvn-B``fppsbsfqpplvmgpf{wfmgKfjdkwpojgfqVWE.;!%bns8#Afelqf-#TjwkpwvgjlltmfqpnbmbdfsqlejwiRvfqzbmmvbosbqbnpalvdkwebnlvpdlldofolmdfqj((*#xjpqbfopbzjmdgf`jgfklnf!=kfbgfqfmpvqfaqbm`ksjf`fpaol`h8pwbwfgwls!=?qb`jmdqfpjyf..%dw8sb`jwzpf{vboavqfbv-isd!#23/333lawbjmwjwofpbnlvmw/#Jm`-`lnfgznfmv!#ozqj`pwlgbz-jmgffg`lvmwz\\oldl-EbnjozollhfgNbqhfwopf#jeSobzfqwvqhfz*8ubq#elqfpwdjujmdfqqlqpGlnbjm~fopfxjmpfqwAold?,ellwfqoldjm-ebpwfqbdfmwp?algz#23s{#3sqbdnbeqjgbzivmjlqgloobqsob`fg`lufqpsovdjm6/333#sbdf!=alpwlm-wfpw+bubwbqwfpwfg\\`lvmwelqvnpp`kfnbjmgf{/ejoofgpkbqfpqfbgfqbofqw+bssfbqPvanjwojmf!=algz!=\t)#WkfWklvdkpffjmdifqpfzMftp?,ufqjezf{sfqwjmivqztjgwk>@llhjfPWBQW#b`qlpp\\jnbdfwkqfbgmbwjufsl`hfwal{!=\tPzpwfn#Gbujg`bm`fqwbaofpsqlufgBsqjo#qfboozgqjufqjwfn!=nlqf!=albqgp`lolqp`bnsvpejqpw#\x7f\x7f#X^8nfgjb-dvjwbqejmjpktjgwk9pkltfgLwkfq#-sks!#bppvnfobzfqptjoplmpwlqfpqfojfeptfgfm@vpwlnfbpjoz#zlvq#Pwqjmd\t\tTkjowbzolq`ofbq9qfplqweqfm`kwklvdk!*#(#!?algz=avzjmdaqbmgpNfnafqmbnf!=lssjmdpf`wlq6s{8!=upsb`fslpwfqnbilq#`leeffnbqwjmnbwvqfkbssfm?,mbu=hbmpbpojmh!=Jnbdfp>ebopftkjof#kpsb`f3%bns8#\t\tJm##sltfqSlophj.`lolqilqgbmAlwwlnPwbqw#.`lvmw1-kwnomftp!=32-isdLmojmf.qjdkwnjoofqpfmjlqJPAM#33/333#dvjgfpubovf*f`wjlmqfsbjq-{no!##qjdkwp-kwno.aol`hqfdF{s9klufqtjwkjmujqdjmsklmfp?,wq=\x0evpjmd#\t\nubq#=$*8\t\n?,wg=\t?,wq=\tabkbpbaqbpjodbofdlnbdzbqslophjpqsphj4]4C5d\bTA\nzk\vBl\bQ\x7f\vUm\x05Gx\bSM\nmC\bTA\twQ\nd}\bW@\bTl\bTF\ti@\tcT\vBM\v|j\x04BV\tqw\tcC\bWI\npa\tfM\n{Z\x05{X\bTF\bVV\bVK\t\x7fm\x04kF\t[]\bPm\bTv\nsI\vpg\t[I\bQp\x04mx\v_W\n^M\npe\vQ}\vGu\nel\npe\x04Ch\x04BV\bTA\tSo\nzk\vGL\vxD\nd[\x05Jz\x05MY\bQp\x04li\nfl\npC\x05{B\x05Nt\vwT\ti_\bTg\x04QQ\n|p\vXN\bQS\vxD\x04QC\bWZ\tpD\vVS\bTW\x05Nt\x04Yh\nzu\x04Kj\x05N}\twr\tHa\n_D\tj`\vQ}\vWp\nxZ\x04{c\tji\tBU\nbD\x04a|\tTn\tpV\nZd\nmC\vEV\x05{X\tc}\tTo\bWl\bUd\tIQ\tcg\vxs\nXW\twR\vek\tc}\t]y\tJn\nrp\neg\npV\nz\\\x05{W\npl\nz\\\nzU\tPc\t`{\bV@\nc|\bRw\ti_\bVb\nwX\tHv\x04Su\bTF\v_W\vWs\vsI\x05m\x7f\nTT\ndc\tUS\t}f\tiZ\bWz\tc}\x04MD\tBe\tiD\v@@\bTl\bPv\t}t\x04Sw\x04M`\vnU\tkW\ved\nqo\vxY\tA|\bTz\vy`\x04BR\x04BM\tia\x04XU\nyu\x04n^\tfL\tiI\nXW\tfD\bWz\bW@\tyj\t\x7fm\tav\tBN\vb\\\tpD\bTf\nY[\tJn\bQy\t[^\vWc\vyu\x04Dl\x04CJ\vWj\vHR\t`V\vuW\tQy\np@\vGu\x05pl\x04Jm\bW[\nLP\nxC\n`m\twQ\x05ui\x05\x7fR\nbI\twQ\tBZ\tWV\x04BR\npg\tcg\x05ti\x04CW\n_y\tRg\bQa\vQB\vWc\nYb\x05le\ngE\x04Su\nL[\tQ\x7f\tea\tdj\v]W\nb~\x04M`\twL\bTV\bVH\nt\x7f\npl\t|b\x05s_\bU|\bTa\x04oQ\x05lv\x04Sk\x04M`\bTv\vK}\nfl\tcC\x04oQ\x04BR\tHk\t|d\bQp\tHK\tBZ\vHR\bPv\vLx\vEZ\bT\x7f\bTv\tiD\x05oD\x05MU\vwB\x04Su\x05k`\x04St\ntC\tPl\tKg\noi\tjY\vxY\x04h}\nzk\bWZ\t\x7fm\ve`\tTB\tfE\nzk\t`z\x04Yh\nV|\tHK\tAJ\tAJ\bUL\tp\\\tql\nYc\x04Kd\nfy\x04Yh\t[I\vDg\x04Jm\n]n\nlb\bUd\n{Z\tlu\tfs\x04oQ\bTW\x04Jm\vwB\tea\x04Yh\x04BC\tsb\tTn\nzU\n_y\vxY\tQ]\ngw\x04mt\tO\\\ntb\bWW\bQy\tmI\tV[\ny\\\naB\vRb\twQ\n]Q\x04QJ\bWg\vWa\bQj\ntC\bVH\nYm\vxs\bVK\nel\bWI\vxY\x04Cq\ntR\vHV\bTl\bVw\tay\bQa\bVV\t}t\tdj\nr|\tp\\\twR\n{i\nTT\t[I\ti[\tAJ\vxs\v_W\td{\vQ}\tcg\tTz\tA|\tCj\vLm\x05N}\x05m\x7f\nbK\tdZ\tp\\\t`V\tsV\np@\tiD\twQ\vQ}\bTf\x05ka\x04Jm\v@@\bV`\tzp\n@N\x04Sw\tiI\tcg\noi\x04Su\bVw\x04lo\x04Cy\tc}\vb\\\tsU\x04BA\bWI\bTf\nxS\tVp\nd|\bTV\vbC\tNo\x05Ju\nTC\t|`\n{Z\tD]\bU|\tc}\x05lm\bTl\tBv\tPl\tc}\bQp\t\x7fm\nLk\tkj\n@N\x04Sb\x04KO\tj_\tp\\\nzU\bTl\bTg\bWI\tcf\x04XO\bWW\ndz\x04li\tBN\nd[\bWO\x04MD\vKC\tdj\tI_\bVV\ny\\\vLm\x05xl\txB\tkV\vb\\\vJW\vVS\tVx\vxD\td{\x04MD\bTa\t|`\vPz\x04R}\vWs\x04BM\nsI\x04CN\bTa\x04Jm\npe\ti_\npV\nrh\tRd\tHv\n~A\nxR\vWh\vWk\nxS\vAz\vwX\nbI\x04oQ\tfw\nqI\nV|\nun\x05z\x7f\vpg\td\\\voA\x05{D\ti_\x05xB\bT\x7f\t`V\x05qr\tTT\x04g]\x04CA\vuR\tVJ\tT`\npw\vRb\tI_\nCx\x04Ro\vsI\x04Cj\x04Kh\tBv\tWV\x04BB\x05oD\x05{D\nhc\x04Km\v^R\tQE\n{I\np@\nc|\x05Gt\tc}\x04Dl\nzU\x05qN\tsV\x05k}\tHh\v|j\nqo\x05u|\tQ]\vek\x05\x7fZ\x04M`\x04St\npe\tdj\bVG\veE\t\x7fm\vWc\x04|I\n[W\tfL\bT\x7f\tBZ\x04Su\vKa\x04Cq\x05Nt\x04Y[\nqI\bTv\tfM\ti@\t}f\x04B\\\tQy\vBl\bWg\x04XD\x05kc\vx[\bVV\tQ]\t\x7fa\tPy\vxD\nfI\t}f\x05oD\tdj\tSG\x05ls\t~D\x04CN\n{Z\t\\v\n_D\nhc\vx_\x04C[\tAJ\nLM\tVx\x04CI\tbj\tc^\tcF\ntC\x04Sx\twr\x04XA\bU\\\t|a\vK\\\bTV\bVj\nd|\tfs\x04CX\ntb\bRw\tVx\tAE\tA|\bT\x7f\x05Nt\vDg\tVc\bTl\x04d@\npo\t\x7fM\tcF\npe\tiZ\tBo\bSq\nfH\x04l`\bTx\bWf\tHE\vF{\tcO\tfD\nlm\vfZ\nlm\veU\tdG\x04BH\bTV\tSi\x05MW\nwX\nz\\\t\\c\x04CX\nd}\tl}\bQp\bTV\tF~\bQ\x7f\t`i\ng@\x05nO\bUd\bTl\nL[\twQ\tji\ntC\t|J\nLU\naB\vxY\x04Kj\tAJ\x05uN\ti[\npe\x04Sk\vDg\vx]\bVb\bVV\nea\tkV\nqI\bTa\x04Sk\nAO\tpD\ntb\nts\nyi\bVg\ti_\v_W\nLk\x05Nt\tyj\tfM\x04R\x7f\tiI\bTl\vwX\tsV\vMl\nyu\tAJ\bVj\x04KO\tWV\vA}\vW\x7f\nrp\tiD\v|o\x05lv\vsI\x04BM\td~\tCU\bVb\x04eV\npC\vwT\tj`\tc}\vxs\vps\vvh\tWV\vGg\vAe\vVK\v]W\trg\vWc\x05F`\tBr\vb\\\tdZ\bQp\nqI\x04kF\nLk\vAR\bWI\bTg\tbs\tdw\n{L\n_y\tiZ\bTA\tlg\bVV\bTl\tdk\n`k\ta{\ti_\x05{A\x05wj\twN\v@@\bTe\ti_\n_D\twL\nAH\viK\vek\n[]\tp_\tyj\bTv\tUS\t[r\n{I\nps\x05Gt\vVK\npl\x04S}\vWP\t|d\x04MD\vHV\bT\x7f\x04R}\x04M`\bTV\bVH\x05lv\x04Ch\bW[\x04Ke\tR{\v^R\tab\tBZ\tVA\tB`\nd|\nhs\x04Ke\tBe\x04Oi\tR{\td\\\x05nB\bWZ\tdZ\tVJ\x05Os\t\x7fm\x04uQ\vhZ\x04Q@\x04QQ\nfI\bW[\x04B\\\x04li\nzU\nMd\x04M`\nxS\bVV\n\\}\vxD\t\x7fm\bTp\x04IS\nc|\tkV\x05i~\tV{\vhZ\t|b\bWt\n@R\voA\vnU\bWI\tea\tB`\tiD\tc}\tTz\x04BR\vQB\x05Nj\tCP\t[I\bTv\t`W\x05uN\vpg\vpg\vWc\tiT\tbs\twL\tU_\tc\\\t|h\vKa\tNr\tfL\nq|\nzu\nz\\\tNr\bUg\t|b\x04m`\bTv\nyd\nrp\bWf\tUX\x04BV\nzk\nd}\twQ\t}f\x04Ce\ved\bTW\bSB\nxU\tcn\bTb\ne\x7f\ta\\\tSG\bU|\npV\nN\\\x04Kn\vnU\tAt\tpD\v^R\vIr\x04b[\tR{\tdE\vxD\vWK\vWA\bQL\bW@\x04Su\bUd\nDM\tPc\x04CA\x04Dl\x04oQ\tHs\x05wi\x04ub\n\x7fa\bQp\x05Ob\nLP\bTl\x04Y[\vK}\tAJ\bQ\x7f\x04n^\vsA\bSM\nqM\bWZ\n^W\vz{\x04S|\tfD\bVK\bTv\bPv\x04BB\tCP\x04dF\tid\vxs\x04mx\vws\tcC\ntC\tyc\x05M`\vW\x7f\nrh\bQp\vxD\x04\\o\nsI\x04_k\nzu\x04kF\tfD\x04Xs\x04XO\tjp\bTv\x04BS\x05{B\tBr\nzQ\nbI\tc{\x04BD\x04BV\x05nO\bTF\tca\x05Jd\tfL\tPV\tI_\nlK\x04`o\twX\npa\tgu\bP}\x05{^\bWf\n{I\tBN\npa\x04Kl\vpg\tcn\tfL\vvh\x04Cq\bTl\vnU\bSq\x04Cm\twR\bUJ\npe\nyd\nYg\x04Cy\vKW\tfD\nea\x04oQ\tj_\tBv\x04nM\vID\bTa\nzA\x05pl\n]n\bTa\tR{\tfr\n_y\bUg\x05{X\x05kk\vxD\x04|I\x05xl\nfy\x04Ce\vwB\nLk\vd]\noi\n}h\tQ]\npe\bVw\x04Hk\x04OQ\nzk\tAJ\npV\bPv\ny\\\tA{\x04Oi\bSB\x04XA\veE\tjp\nq}\tiD\x05qN\v^R\t\x7fm\tiZ\tBr\bVg\noi\n\\X\tU_\nc|\vHV\bTf\tTn\x04\\N\x04\\N\nuB\x05lv\nyu\tTd\bTf\bPL\v]W\tdG\nA`\nw^\ngI\npe\tdw\nz\\\x05ia\bWZ\tcF\x04Jm\n{Z\bWO\x04_k\x04Df\x04RR\td\\\bVV\vxs\x04BN\x05ti\x04lm\tTd\t]y\vHV\tSo\v|j\x04XX\tA|\vZ^\vGu\bTW\x05M`\x04kF\vhZ\vVK\tdG\vBl\tay\nxU\x05qE\x05nO\bVw\nqI\x04CX\ne\x7f\tPl\bWO\vLm\tdL\x05uH\x04Cm\tdT\x04fn\vwB\x05ka\vnU\n@M\nyT\tHv\t\\}\x04Kh\td~\x04Yh\x05k}\neR\td\\\bWI\t|b\tHK\tiD\bTW\x05MY\npl\bQ_\twr\vAx\tHE\bTg\bSq\x05vp\vb\\\bWO\nOl\nsI\nfy\vID\t\\c\n{Z\n^~\npe\nAO\tTT\vxv\x04k_\bWO\v|j\vwB\tQy\ti@\tPl\tHa\tdZ\x05k}\x04ra\tUT\vJc\ved\np@\tQN\nd|\tkj\tHk\x04M`\noi\twr\td\\\nlq\no_\nlb\nL[\tac\x04BB\x04BH\x04Cm\npl\tIQ\bVK\vxs\n`e\viK\npa\x04Oi\tUS\bTp\tfD\nPG\x05kk\x04XA\nz\\\neg\vWh\twR\x05qN\nqS\tcn\x04lo\nxS\n^W\tBU\nt\x7f\tHE\tp\\\tfF\tfw\bVV\bW@\tak\vVK\x05ls\tVJ\bVV\veE\x04\\o\nyX\nYm\x04M`\x05lL\nd|\nzk\tA{\x05sE\twQ\x04XT\nt\x7f\tPl\t]y\vwT\x05{p\x04MD\vb\\\tQ]\x04Kj\tJn\nAH\vRb\tBU\tHK\t\\c\nfI\x05m\x7f\nqM\n@R\tSo\noi\x04BT\tHv\n_y\x04Kh\tBZ\t]i\bUJ\tV{\x04Sr\nbI\vGg\ta_\bTR\nfI\nfl\t[K\tII\x04S|\vuW\tiI\bWI\nqI\v|j\x04BV\bVg\bWZ\x04kF\vx]\bTA\tab\tfr\ti@\tJd\tJd\vps\nAO\bTa\x05xu\tiD\nzk\t|d\t|`\bW[\tlP\tdG\bVV\vw}\vqO\ti[\bQ\x7f\bTz\vVF\twN\x05ts\tdw\bTv\neS\ngi\tNr\x05yS\npe\bVV\bSq\n`m\tyj\tBZ\vWX\bSB\tc\\\nUR\t[J\tc_\x04nM\bWQ\vAx\nMd\tBr\x05ui\vxY\bSM\vWc\v|j\vxs\t}Q\tBO\bPL\bWW\tfM\nAO\tPc\veU\x04e^\bTg\nqI\tac\bPv\tcF\x04oQ\tQ\x7f\vhZ\x05ka\nz\\\tiK\tBU\n`k\tCP\x04S|\x04M`\n{I\tS{\x04_O\tBZ\x04Zi\x04Sk\tps\tp\\\nYu\n]s\nxC\bWt\nbD\tkV\vGu\x05yS\nqA\t[r\neK\x04M`\tdZ\x05lL\bUg\bTl\nbD\tUS\vb\\\tpV\ncc\x04S\\\tct\t`z\bPL\vWs\nA`\neg\bSq\x05uE\x04CR\vDg\t`W\vz{\vWc\x04Sk\x04Sk\tbW\bUg\tea\nxZ\tiI\tUX\tVJ\nqn\tS{\vRb\bTQ\npl\x05Gt\vuW\x05uj\npF\nqI\tfL\t[I\tia\x04XO\nyu\vDg\ved\tq{\x04VG\bQ\x7f\x05ka\tVj\tkV\txB\nd|\np@\tQN\tPc\tps\x04]j\tkV\toU\bTp\nzU\x05nB\vB]\ta{\bV@\n]n\x04m`\tcz\tR{\x04m`\bQa\vwT\bSM\x05MY\x05qN\tdj\x05~s\vQ}\x05MY\vMB\tBv\twR\bRg\vQ}\tql\vKC\nrm\x05xu\x04CC\vwB\vvh\tBq\x04Xq\npV\ti_\x05Ob\x05uE\nbd\nqo\v{i\nC~\tBL\veE\x05uH\bVj\x04Ey\x04Gz\vzR\v{i\tcf\n{Z\n]n\x04XA\vGu\vnU\thS\vGI\nCc\tHE\bTA\tHB\x04BH\x04Cj\nCc\bTF\tHE\nXI\tA{\bQ\x7f\tc\\\vmO\vWX\nfH\np@\x05MY\bTF\nlK\tBt\nzU\tTT\x04Km\vwT\npV\ndt\vyI\tVx\tQ\x7f\tRg\tTd\nzU\bRS\nLM\twA\x04nM\tTn\ndS\t]g\nLc\vwB\t}t\t[I\tCP\x04kX\vFm\vhZ\x05m\x7f\ti[\np@\vQ}\vW\x7f\t|d\nMO\nMd\tf_\tfD\tcJ\tHz\vRb\tio\tPy\x04Y[\nxU\tct\v@@\tww\bPv\x04BM\x04FF\ntb\x05v|\vKm\tBq\tBq\x04Kh\x04`o\nZd\x04XU\ti]\t|`\tSt\x04B\\\bQ\x7f\v_W\tTJ\nqI\t|a\tA{\vuP\x04MD\tPl\nxR\tfL\vws\tc{\td\\\bV`\neg\tHK\x05kc\nd|\bVV\ny\\\x05kc\ti]\bVG\t`V\tss\tI_\tAE\tbs\tdu\nel\tpD\vW\x7f\nqs\x05lv\bSM\x04Zi\vVK\x05ia\vQB\tQ\x7f\n{Z\bPt\vKl\nlK\nhs\ndS\bVK\x05mf\nd^\tkV\tcO\nc|\bVH\t\\]\bTv\bSq\tmI\vDg\tVJ\tcn\ny\\\bVg\bTv\nyX\bTF\t]]\bTp\noi\nhs\veU\nBf\tdj\x05Mr\n|p\t\\g\t]r\bVb\x05{D\nd[\x04XN\tfM\tO\\\x05s_\tcf\tiZ\x04XN\vWc\tqv\n`m\tU^\x05oD\nd|\vGg\tdE\vwf\x04lo\x04u}\nd|\x05oQ\t`i\x04Oi\vxD\ndZ\nCx\x04Yw\nzk\ntb\ngw\tyj\tB`\nyX\vps\ntC\vpP\vqw\bPu\bPX\tDm\npw\x05Nj\tss\taG\vxs\bPt\noL\x04Gz\tOk\ti@\ti]\x04eC\tIQ\tii\tdj\v@J\t|d\x05uh\bWZ\veU\vnU\bTa\tcC\x04g]\nzk\x04Yh\bVK\nLU\np@\ntb\ntR\tCj\vNP\ti@\bP{\n\\}\n{c\nwX\tfL\bVG\tc{\t|`\tAJ\t|C\tfD\x05ln\t|d\tbs\nqI\x05{B\vAx\np@\nzk\vRb\x05Os\vWS\x04e^\vD_\tBv\vWd\bVb\vxs\veE\bRw\n]n\n|p\vg|\tfw\x05kc\bTI\x05ka\n\\T\x04Sp\tju\vps\npe\x05u|\vGr\bVe\tCU\x04]M\x04XU\vxD\bTa\tIQ\vWq\tCU\tam\tdj\bSo\x04Sw\vnU\x04Ch\tQ]\x05s_\bPt\tfS\bTa\t\\}\n@O\x04Yc\tUZ\bTx\npe\vnU\nzU\t|}\tiD\nz\\\bSM\vxD\x04BR\nzQ\tQN\x04]M\x04Yh\nLP\vFm\vLX\x05vc\vql\x05ka\tHK\bVb\ntC\nCy\bTv\nuV\x04oQ\t`z\t[I\tB`\vRb\tyj\tsb\vWs\bTl\tkV\ved\ne\x7f\x05lL\vxN\t\x7fm\nJn\tjY\vxD\bVb\bSq\vyu\twL\vXL\bTA\tpg\tAt\tnD\x04XX\twR\npl\nhw\x05yS\nps\tcO\bW[\v|j\x04XN\tsV\tp\\\tBe\nb~\nAJ\n]e\x05k`\x05qN\tdw\tWV\tHE\vEV\x05Jz\tid\tB`\tzh\x05E]\tfD\bTg\x05qN\bTa\tja\x04Cv\bSM\nhc\bUe\x05t_\tie\x04g]\twQ\nPn\bVB\tjw\bVg\vbE\tBZ\vRH\bP{\tjp\n\\}\ta_\tcC\t|a\vD]\tBZ\ti[\tfD\vxW\no_\td\\\n_D\ntb\t\\c\tAJ\nlK\x04oQ\x04lo\vLx\vM@\bWZ\x04Kn\vpg\nTi\nIv\n|r\v@}\x05Jz\x05Lm\x05Wh\x05k}\x05ln\vxD\n]s\x04gc\vps\tBr\bTW\vBM\x05tZ\nBY\x04DW\tjf\vSW\x04C}\nqo\tdE\tmv\tIQ\bPP\bUb\x05lv\x04BC\nzQ\t[I\vgl\nig\bUs\x04BT\vbC\bSq\tsU\tiW\nJn\tSY\tHK\trg\npV\vID\v|j\x04KO\t`S\t|a`vbmglfmujbqnbgqjgavp`bqjmj`jlwjfnslslqrvf`vfmwbfpwbglsvfgfmivfdlp`lmwqbfpw/Mmmlnaqfwjfmfmsfqejonbmfqbbnjdlp`jvgbg`fmwqlbvmrvfsvfgfpgfmwqlsqjnfqsqf`jlpfd/Vmavfmlpuloufqsvmwlppfnbmbkba/Abbdlpwlmvfulpvmjglp`bqolpfrvjslmj/]lpnv`klpbodvmb`lqqfljnbdfmsbqwjqbqqjabnbq/Abklnaqffnsoflufqgbg`bnajlnv`kbpevfqlmsbpbglo/Amfbsbqf`fmvfubp`vqplpfpwbabrvjfqlojaqlp`vbmwlb``fplnjdvfoubqjlp`vbwqlwjfmfpdqvslppfq/Mmfvqlsbnfgjlpeqfmwfb`fq`bgfn/Mplefqwb`l`kfpnlgfoljwbojbofwqbpbod/Vm`lnsqb`vbofpf{jpwf`vfqslpjfmglsqfmpboofdbqujbifpgjmfqlnvq`jbslgq/Msvfpwlgjbqjlsvfaolrvjfqfnbmvfosqlsjl`qjpjp`jfqwlpfdvqlnvfqwfevfmwf`fqqbqdqbmgffef`wlsbqwfpnfgjgbsqlsjbleqf`fwjfqqbf.nbjoubqjbpelqnbpevwvqllaifwlpfdvjqqjfpdlmlqnbpnjpnlp/Vmj`l`bnjmlpjwjlpqby/_mgfajglsqvfabwlofglwfm/Abifp/Vpfpsfql`l`jmblqjdfmwjfmgb`jfmwl`/Mgjykbaobqpfq/Abobwjmbevfqybfpwjoldvfqqbfmwqbq/E{jwlo/_sfybdfmgbu/Agflfujwbqsbdjmbnfwqlpibujfqsbgqfpe/M`jo`bafyb/Mqfbppbojgbfmu/Alibs/_mbavplpajfmfpwf{wlpoofubqsvfgbmevfqwf`ln/Vm`obpfpkvnbmlwfmjglajoablvmjgbgfpw/Mpfgjwbq`qfbgl<X<W=c=k=n<R<V<\\<V<T<W<T=a=n<R<^=m<Y<Y<_<R<S=l<T=n<\\<V<Y=e<Y=o<Z<Y<v<\\<V<]<Y<[<]=g<W<R<Q<T<~=m<Y<S<R<X<A=n<R=n<R<P=k<Y<P<Q<Y=n<W<Y=n=l<\\<[<R<Q<\\<_<X<Y<P<Q<Y<x<W=c<s=l<T<Q<\\=m<Q<T=i=n<Y<P<V=n<R<_<R<X<^<R=n=n<\\<P<M<D<|<P<\\=c<K=n<R<^<\\=m<^<\\<P<Y<P=o<N<\\<V<X<^<\\<Q<\\<P=a=n<T=a=n=o<~<\\<P=n<Y=i<S=l<R=n=o=n<Q<\\<X<X<Q=c<~<R=n=n=l<T<Q<Y<U<~<\\=m<Q<T<P=m<\\<P=n<R=n=l=o<]<r<Q<T<P<T=l<Q<Y<Y<r<r<r<W<T=j=a=n<\\<r<Q<\\<Q<Y<P<X<R<P<P<R<U<X<^<Y<R<Q<R=m=o<X\fHy\fIk\fHU\fId\fHy\fIl\fHT\fIk\fHy\fHR\fHy\fIg\fHx\fH\\\fHF\fH\\\fHD\fIk\fHc\fHy\fHy\fHS\fHA\fIl\fHk\fHT\fHy\fH\\\fHH\fIg\fHU\fIg\fHj\fHF\fHU\fIl\fHC\fHU\fHC\fHR\fHH\fHy\fHI\fHRibdqbm\fHj\fHp\fHp\fIg\fHi\fH@\fHJ\fIg\fH{\fHd\fHp\fHR\fH{\fHc\fHU\fHB\fHk\fHD\fHY\fHU\fHC\fIk\fHI\fIk\fHI\fIl\fHt\fH\\\fHp\fH@\fHJ\fIl\fHy\fHd\fHp\fIl\fHY\fIk\fHD\fHd\fHD\fHc\fHU\fH\\\fHe\fHT\fHB\fIk\fHy\fHB\fHY\fIg\fH^\fIk\fHT\fH@\fHB\fHd\fHJ\fIk\fH\x7f\fH\\\fHj\fHB\fH@\fHT\fHA\fH\\\fH@\fHD\fHv\fH^\fHB\fHD\fHj\fH{\fHT\fIl\fH^\fIl4U5h5e4I5h5e5k4\\4K4N4B4]4U4C4C4K5h5e5k4\\5k4Y5d4]4V5f4]5o4K5j5d5h4K4D5f5j4U4]4Z4\\5h5o5k5j4K5f5d5i5n4K5h4U5h5f4K5j4K5h5o5j4A4F5e5n4D5h5d4A4E4K4B4]5m5n4[4U4D4C4]5o5j4I4\\4K5o5i4K4K4A4C4I5h4K5m5f5k4D4U4Z5o5f5m4D4A4G5d5i5j5d5k5d4O5j4K4@4C4K5h5k4K4_5h5i4U5j4C5h5f4_4U4D4]4Y5h5e5i5j4\\4D5k4K4O5j5k5i4G5h5o5j4F4K5h4K4A5f4G5i4Y4]4X4]4A4A5d5h5d5m5f4K4\\4K5h5o5h5i4]4E4K5j4F4K5h5m4O4D5d4B4K4Y4O5j4F4K5j5k4K5h5f4U4Z5d5d5n4C4K4D5j4B5f4]4D5j4F5h5o5i4X4K4M5d5k5f4K4D5d5n4Y4Y5d5i4K4]5n5i4O4A4C5j4A5j4U4C5i4]4O5f4K4A4E5o4F4D4C5d5j5f4@4D5i5j5k4F4A4F4@5k4E4_5j4E5f4F5i5o4]4E4V4^4E5j5m4_4D5f4F5h5h5k5h5j4K4F5h5o5n5h4D5h5i4K4U5j5k4O5d5h4X5f4M5j5d4]4O5i4K5m5f5o4D5o5h4\\4K4F4]4F4D4D4O5j5k5i4_4K5j5o4D5f4U5m5n4C4A4_5j5h5k5i4X4U4]4O5k5h4X5k4]5n4[4]4[5h4Dsqlejofpfquj`fgfebvowkjnpfoegfwbjop`lmwfmwpvsslqwpwbqwfgnfppbdfpv``fppebpkjlm?wjwof=`lvmwqzb``lvmw`qfbwfgpwlqjfpqfpvowpqvmmjmdsql`fpptqjwjmdlaif`wpujpjaoftfo`lnfbqwj`ofvmhmltmmfwtlqh`lnsbmzgzmbnj`aqltpfqsqjub`zsqlaofnPfquj`fqfpsf`wgjpsobzqfrvfpwqfpfquftfapjwfkjpwlqzeqjfmgplswjlmptlqhjmdufqpjlmnjoojlm`kbmmfotjmglt-bggqfppujpjwfgtfbwkfq`lqqf`wsqlgv`wfgjqf`welqtbqgzlv#`bmqfnlufgpvaif`w`lmwqlobq`kjuf`vqqfmwqfbgjmdojaqbqzojnjwfgnbmbdfqevqwkfqpvnnbqznb`kjmfnjmvwfpsqjubwf`lmwf{wsqldqbnpl`jfwzmvnafqptqjwwfmfmbaofgwqjddfqplvq`fpolbgjmdfofnfmwsbqwmfqejmboozsfqef`wnfbmjmdpzpwfnphffsjmd`vowvqf%rvlw8/ilvqmbosqlif`wpvqeb`fp%rvlw8f{sjqfpqfujftpabobm`fFmdojpk@lmwfmwwkqlvdkSofbpf#lsjmjlm`lmwb`wbufqbdfsqjnbqzujoobdfPsbmjpkdboofqzgf`ojmfnffwjmdnjppjlmslsvobqrvbojwznfbpvqfdfmfqbopsf`jfppfppjlmpf`wjlmtqjwfqp`lvmwfqjmjwjboqfslqwpejdvqfpnfnafqpklogjmdgjpsvwffbqojfqf{sqfppgjdjwbosj`wvqfBmlwkfqnbqqjfgwqbeej`ofbgjmd`kbmdfg`fmwqbouj`wlqzjnbdfp,qfbplmppwvgjfpefbwvqfojpwjmdnvpw#afp`kllopUfqpjlmvpvboozfsjplgfsobzjmddqltjmdlaujlvplufqobzsqfpfmwb`wjlmp?,vo=\x0e\ttqbssfqboqfbgz`fqwbjmqfbojwzpwlqbdfbmlwkfqgfphwlsleefqfgsbwwfqmvmvpvboGjdjwbo`bsjwboTfapjwfebjovqf`lmmf`wqfgv`fgBmgqljggf`bgfpqfdvobq#%bns8#bmjnbopqfofbpfBvwlnbwdfwwjmdnfwklgpmlwkjmdSlsvobq`bswjlmofwwfqp`bswvqfp`jfm`foj`fmpf`kbmdfpFmdobmg>2%bns8Kjpwlqz#>#mft#@fmwqbovsgbwfgPsf`jboMfwtlqhqfrvjqf`lnnfmwtbqmjmd@loofdfwlloabqqfnbjmpaf`bvpffof`wfgGfvwp`kejmbm`ftlqhfqprvj`hozafwtffmf{b`wozpfwwjmdgjpfbpfPl`jfwztfbslmpf{kjajw%ow8"..@lmwqlo`obppfp`lufqfglvwojmfbwwb`hpgfuj`fp+tjmgltsvqslpfwjwof>!Nlajof#hjoojmdpkltjmdJwbojbmgqlssfgkfbujozfeef`wp.2$^*8\t`lmejqn@vqqfmwbgubm`fpkbqjmdlsfmjmdgqbtjmdajoojlmlqgfqfgDfqnbmzqfobwfg?,elqn=jm`ovgftkfwkfqgfejmfgP`jfm`f`bwboldBqwj`ofavwwlmpobqdfpwvmjelqnilvqmfzpjgfabq@kj`bdlklojgbzDfmfqbosbppbdf/%rvlw8bmjnbwfeffojmdbqqjufgsbppjmdmbwvqboqlvdkoz-\t\tWkf#avw#mlwgfmpjwzAqjwbjm@kjmfpfob`h#lewqjavwfJqfobmg!#gbwb.eb`wlqpqf`fjufwkbw#jpOjaqbqzkvpabmgjm#eb`wbeebjqp@kbqofpqbgj`boaqlvdkwejmgjmdobmgjmd9obmd>!qfwvqm#ofbgfqpsobmmfgsqfnjvnsb`hbdfBnfqj`bFgjwjlm^%rvlw8Nfppbdfmffg#wlubovf>!`lnsof{ollhjmdpwbwjlmafojfufpnboofq.nlajofqf`lqgptbmw#wlhjmg#leEjqfel{zlv#bqfpjnjobqpwvgjfgnb{jnvnkfbgjmdqbsjgoz`ojnbwfhjmdglnfnfqdfgbnlvmwpelvmgfgsjlmffqelqnvobgzmbpwzklt#wl#Pvsslqwqfufmvff`lmlnzQfpvowpaqlwkfqplogjfqobqdfoz`boojmd-%rvlw8B``lvmwFgtbqg#pfdnfmwQlafqw#feelqwpSb`jej`ofbqmfgvs#tjwkkfjdkw9tf#kbufBmdfofpmbwjlmp\\pfbq`kbssojfgb`rvjqfnbppjufdqbmwfg9#ebopfwqfbwfgajddfpwafmfejwgqjujmdPwvgjfpnjmjnvnsfqkbspnlqmjmdpfoojmdjp#vpfgqfufqpfubqjbmw#qlof>!njppjmdb`kjfufsqlnlwfpwvgfmwplnflmff{wqfnfqfpwlqfalwwln9fuloufgboo#wkfpjwfnbsfmdojpktbz#wl##Bvdvpwpznalop@lnsbmznbwwfqpnvpj`bobdbjmpwpfqujmd~*+*8\x0e\tsbznfmwwqlvaof`lm`fsw`lnsbqfsbqfmwpsobzfqpqfdjlmpnlmjwlq#$$Wkf#tjmmjmdf{solqfbgbswfgDboofqzsqlgv`fbajojwzfmkbm`f`bqffqp*-#Wkf#`loof`wPfbq`k#bm`jfmwf{jpwfgellwfq#kbmgofqsqjmwfg`lmplofFbpwfqmf{slqwptjmgltp@kbmmfojoofdbomfvwqbopvddfpw\\kfbgfqpjdmjmd-kwno!=pfwwofgtfpwfqm`bvpjmd.tfahjw`objnfgIvpwj`f`kbswfquj`wjnpWklnbp#nlyjoobsqlnjpfsbqwjfpfgjwjlmlvwpjgf9ebopf/kvmgqfgLoznsj`\\avwwlmbvwklqpqfb`kfg`kqlmj`gfnbmgppf`lmgpsqlwf`wbglswfgsqfsbqfmfjwkfqdqfbwozdqfbwfqlufqboojnsqluf`lnnbmgpsf`jbopfbq`k-tlqpkjsevmgjmdwklvdkwkjdkfpwjmpwfbgvwjojwzrvbqwfq@vowvqfwfpwjmd`ofbqozf{slpfgAqltpfqojafqbo~#`bw`kSqlif`wf{bnsofkjgf+*8EolqjgbbmptfqpbooltfgFnsfqlqgfefmpfpfqjlvpeqffglnPfufqbo.avwwlmEvqwkfqlvw#le#">#mvoowqbjmfgGfmnbqhuljg+3*,boo-ipsqfufmwQfrvfpwPwfskfm\t\tTkfm#lapfquf?,k1=\x0e\tNlgfqm#sqlujgf!#bow>!alqgfqp-\t\tElq#\t\tNbmz#bqwjpwpsltfqfgsfqelqnej`wjlmwzsf#lenfgj`bowj`hfwplsslpfg@lvm`jotjwmfppivpwj`fDflqdf#Afodjvn---?,b=wtjwwfqmlwbaoztbjwjmdtbqebqf#Lwkfq#qbmhjmdskqbpfpnfmwjlmpvqujufp`klobq?,s=\x0e\t#@lvmwqzjdmlqfgolpp#leivpw#bpDflqdjbpwqbmdf?kfbg=?pwlssfg2$^*8\x0e\tjpobmgpmlwbaofalqgfq9ojpw#le`bqqjfg233/333?,k0=\t#pfufqboaf`lnfppfof`w#tfggjmd33-kwnonlmbq`klee#wkfwfb`kfqkjdkoz#ajloldzojef#lelq#fufmqjpf#le%qbrvl8sovplmfkvmwjmd+wklvdkGlvdobpiljmjmd`jq`ofpElq#wkfBm`jfmwUjfwmbnufkj`ofpv`k#bp`qzpwboubovf#>Tjmgltpfmilzfgb#pnboobppvnfg?b#jg>!elqfjdm#Boo#qjklt#wkfGjpsobzqfwjqfgkltfufqkjggfm8abwwofppffhjmd`bajmfwtbp#mlwollh#bw`lmgv`wdfw#wkfIbmvbqzkbssfmpwvqmjmdb9klufqLmojmf#Eqfm`k#ob`hjmdwzsj`bof{wqb`wfmfnjfpfufm#jedfmfqbwgf`jgfgbqf#mlw,pfbq`kafojfep.jnbdf9ol`bwfgpwbwj`-oldjm!=`lmufqwujlofmwfmwfqfgejqpw!=`jq`vjwEjmobmg`kfnjpwpkf#tbp23s{8!=bp#pv`kgjujgfg?,psbm=tjoo#afojmf#leb#dqfbwnzpwfqz,jmgf{-eboojmdgvf#wl#qbjotbz`loofdfnlmpwfqgfp`fmwjw#tjwkmv`ofbqIftjpk#sqlwfpwAqjwjpkeoltfqpsqfgj`wqfelqnpavwwlm#tkl#tbpof`wvqfjmpwbmwpvj`jgfdfmfqj`sfqjlgpnbqhfwpPl`jbo#ejpkjmd`lnajmfdqbskj`tjmmfqp?aq#,=?az#wkf#MbwvqboSqjub`z`llhjfplvw`lnfqfploufPtfgjpkaqjfeozSfqpjbmpl#nv`k@fmwvqzgfsj`wp`lovnmpklvpjmdp`qjswpmf{w#wlafbqjmdnbssjmdqfujpfgiRvfqz+.tjgwk9wjwof!=wllowjsPf`wjlmgfpjdmpWvqhjpkzlvmdfq-nbw`k+~*+*8\t\tavqmjmdlsfqbwfgfdqffpplvq`f>Qj`kbqg`olpfozsobpwj`fmwqjfp?,wq=\x0e\t`lolq9 vo#jg>!slppfppqloojmdskzpj`pebjojmdf{f`vwf`lmwfpwojmh#wlGfebvow?aq#,=\t9#wqvf/`kbqwfqwlvqjpn`obppj`sql`ffgf{sobjm?,k2=\x0e\tlmojmf-<{no#ufkfosjmdgjbnlmgvpf#wkfbjqojmffmg#..=*-bwwq+qfbgfqpklpwjmd eeeeeeqfbojyfUjm`fmwpjdmbop#pq`>!,Sqlgv`wgfpsjwfgjufqpfwfoojmdSvaoj`#kfog#jmIlpfsk#wkfbwqfbeef`wp?pwzof=b#obqdfglfpm$wobwfq/#Fofnfmwebuj`lm`qfbwlqKvmdbqzBjqslqwpff#wkfpl#wkbwNj`kbfoPzpwfnpSqldqbnp/#bmg##tjgwk>f%rvlw8wqbgjmdofew!=\tsfqplmpDlogfm#Beebjqpdqbnnbqelqnjmdgfpwqlzjgfb#le`bpf#lelogfpw#wkjp#jp-pq`#>#`bqwllmqfdjpwq@lnnlmpNvpojnpTkbw#jpjm#nbmznbqhjmdqfufbopJmgffg/frvbooz,pklt\\blvwgllqfp`bsf+Bvpwqjbdfmfwj`pzpwfn/Jm#wkf#pjwwjmdKf#boplJpobmgpB`bgfnz\t\n\n?"..Gbmjfo#ajmgjmdaol`h!=jnslpfgvwjojyfBaqbkbn+f{`fswxtjgwk9svwwjmd*-kwno+\x7f\x7f#X^8\tGBWBX#)hjw`kfmnlvmwfgb`wvbo#gjbof`wnbjmoz#\\aobmh$jmpwboof{sfqwpje+wzsfJw#bopl%`lsz8#!=Wfqnpalqm#jmLswjlmpfbpwfqmwbohjmd`lm`fqmdbjmfg#lmdljmdivpwjez`qjwj`peb`wlqzjwp#ltmbppbvowjmujwfgobpwjmdkjp#ltmkqfe>!,!#qfo>!gfufols`lm`fqwgjbdqbngloobqp`ovpwfqsks<jg>bo`lklo*8~*+*8vpjmd#b=?psbm=ufppfopqfujuboBggqfppbnbwfvqbmgqljgboofdfgjoomfpptbohjmd`fmwfqprvbojeznbw`kfpvmjejfgf{wjm`wGfefmpfgjfg#jm\t\n?"..#`vpwlnpojmhjmdOjwwof#Allh#lefufmjmdnjm-ip<bqf#wkfhlmwbhwwlgbz$p-kwno!#wbqdfw>tfbqjmdBoo#Qjd8\t~*+*8qbjpjmd#Bopl/#`qv`jbobalvw!=gf`obqf..=\t?p`ejqfel{bp#nv`kbssojfpjmgf{/#p/#avw#wzsf#>#\t\x0e\t?"..wltbqgpQf`lqgpSqjubwfElqfjdmSqfnjfq`klj`fpUjqwvboqfwvqmp@lnnfmwSltfqfgjmojmf8slufqwz`kbnafqOjujmd#ulovnfpBmwklmzoldjm!#QfobwfgF`lmlnzqfb`kfp`vwwjmddqbujwzojef#jm@kbswfq.pkbgltMlwbaof?,wg=\x0e\t#qfwvqmpwbgjvntjgdfwpubqzjmdwqbufopkfog#aztkl#bqftlqh#jmeb`vowzbmdvobqtkl#kbgbjqslqwwltm#le\t\tPlnf#$`oj`h$`kbqdfphfztlqgjw#tjoo`jwz#le+wkjp*8Bmgqft#vmjrvf#`kf`hfglq#nlqf033s{8#qfwvqm8qpjlm>!sovdjmptjwkjm#kfqpfoePwbwjlmEfgfqboufmwvqfsvaojpkpfmw#wlwfmpjlmb`wqfpp`lnf#wlejmdfqpGvhf#lesflsof/f{soljwtkbw#jpkbqnlmzb#nbilq!9!kwwsjm#kjp#nfmv!=\tnlmwkozleej`fq`lvm`jodbjmjmdfufm#jmPvnnbqzgbwf#leolzbowzejwmfppbmg#tbpfnsfqlqpvsqfnfPf`lmg#kfbqjmdQvppjbmolmdfpwBoafqwbobwfqbopfw#le#pnboo!=-bssfmggl#tjwkefgfqboabmh#leafmfbwkGfpsjwf@bsjwbodqlvmgp*/#bmg#sfq`fmwjw#eqln`olpjmd`lmwbjmJmpwfbgejewffmbp#tfoo-zbkll-qfpslmgejdkwfqlap`vqfqfeof`wlqdbmj`>#Nbwk-fgjwjmdlmojmf#sbggjmdb#tkloflmfqqlqzfbq#lefmg#le#abqqjfqtkfm#jwkfbgfq#klnf#leqfpvnfgqfmbnfgpwqlmd=kfbwjmdqfwbjmp`olvgeqtbz#le#Nbq`k#2hmltjmdjm#sbqwAfwtffmofpplmp`olpfpwujqwvboojmhp!=`qlppfgFMG#..=ebnlvp#btbqgfgOj`fmpfKfbowk#ebjqoz#tfbowkznjmjnboBeqj`bm`lnsfwfobafo!=pjmdjmdebqnfqpAqbpjo*gjp`vppqfsob`fDqfdlqzelmw#`lsvqpvfgbssfbqpnbhf#vsqlvmgfgalwk#leaol`hfgpbt#wkfleej`fp`lolvqpje+gl`vtkfm#kffmelq`fsvpk+evBvdvpw#VWE.;!=Ebmwbpzjm#nlpwjmivqfgVpvboozebqnjmd`olpvqflaif`w#gfefm`fvpf#le#Nfgj`bo?algz=\tfujgfmwaf#vpfghfz@lgfpj{wffmJpobnj` 333333fmwjqf#tjgfoz#b`wjuf#+wzsflelmf#`bm`lolq#>psfbhfqf{wfmgpSkzpj`pwfqqbjm?walgz=evmfqboujftjmdnjggof#`qj`hfwsqlskfwpkjewfggl`wlqpQvppfoo#wbqdfw`lnsb`wbodfaqbpl`jbo.avoh#lenbm#bmg?,wg=\t#kf#ofew*-ubo+*ebopf*8oldj`boabmhjmdklnf#wlmbnjmd#Bqjylmb`qfgjwp*8\t~*8\telvmgfqjm#wvqm@loojmpafelqf#Avw#wkf`kbqdfgWjwof!=@bswbjmpsfoofgdlggfppWbd#..=Bggjmd9avw#tbpQf`fmw#sbwjfmwab`h#jm>ebopf%Ojm`lomtf#hmlt@lvmwfqIvgbjpnp`qjsw#bowfqfg$^*8\t##kbp#wkfvm`ofbqFufmw$/alwk#jmmlw#boo\t\t?"..#sob`jmdkbqg#wl#`fmwfqplqw#le`ojfmwppwqffwpAfqmbqgbppfqwpwfmg#wlebmwbpzgltm#jmkbqalvqEqffglniftfoqz,balvw--pfbq`kofdfmgpjp#nbgfnlgfqm#lmoz#lmlmoz#wljnbdf!#ojmfbq#sbjmwfqbmg#mlwqbqfoz#b`qlmzngfojufqpklqwfq33%bns8bp#nbmztjgwk>!,)#?"X@wjwof#>le#wkf#oltfpw#sj`hfg#fp`bsfgvpfp#lesflsofp#Svaoj`Nbwwkftwb`wj`pgbnbdfgtbz#elqobtp#lefbpz#wl#tjmgltpwqlmd##pjnsof~`bw`k+pfufmwkjmelal{tfmw#wlsbjmwfg`jwjyfmJ#glm$wqfwqfbw-#Plnf#tt-!*8\talnajmdnbjowl9nbgf#jm-#Nbmz#`bqqjfp\x7f\x7fx~8tjtlqh#lepzmlmzngfefbwpebulqfglswj`bosbdfWqbvmofpp#pfmgjmdofew!=?`lnP`lqBoo#wkfiRvfqz-wlvqjpw@obppj`ebopf!#Tjokfonpvavqapdfmvjmfajpklsp-psojw+dolabo#elooltpalgz#lemlnjmbo@lmwb`wpf`vobqofew#wl`kjfeoz.kjggfm.abmmfq?,oj=\t\t-#Tkfm#jm#alwkgjpnjppF{solqfbotbzp#ujb#wkfpsb/]lotfoebqfqvojmd#bqqbmdf`bswbjmkjp#plmqvof#lekf#wllhjwpfoe/>3%bns8+`boofgpbnsofpwl#nbhf`ln,sbdNbqwjm#Hfmmfgzb``fswpevoo#lekbmgofgAfpjgfp,,..=?,baof#wlwbqdfwpfppfm`fkjn#wl#jwp#az#`lnnlm-njmfqbowl#wbhftbzp#wlp-lqd,obgujpfgsfmbowzpjnsof9je#wkfzOfwwfqpb#pklqwKfqafqwpwqjhfp#dqlvsp-ofmdwkeojdkwplufqobspoltoz#ofppfq#pl`jbo#?,s=\t\n\njw#jmwlqbmhfg#qbwf#levo=\x0e\t##bwwfnswsbjq#lenbhf#jwHlmwbhwBmwlmjlkbujmd#qbwjmdp#b`wjufpwqfbnpwqbssfg!*-`pp+klpwjofofbg#wlojwwof#dqlvsp/Sj`wvqf..=\x0e\t\x0e\t#qltp>!#laif`wjmufqpf?ellwfq@vpwlnU=?_,p`qploujmd@kbnafqpobufqztlvmgfgtkfqfbp">#$vmgelq#boosbqwoz#.qjdkw9Bqbajbmab`hfg#`fmwvqzvmjw#lenlajof.Fvqlsf/jp#klnfqjph#legfpjqfg@ojmwlm`lpw#lebdf#le#af`lnf#mlmf#les%rvlw8Njggof#fbg$*X3@qjwj`ppwvgjlp=%`lsz8dqlvs!=bppfnaonbhjmd#sqfppfgtjgdfw-sp9!#<#qfavjowaz#plnfElqnfq#fgjwlqpgfobzfg@bmlmj`kbg#wkfsvpkjmd`obpp>!avw#bqfsbqwjboAbazolmalwwln#`bqqjfq@lnnbmgjwp#vpfBp#tjwk`lvqpfpb#wkjqggfmlwfpbopl#jmKlvpwlm13s{8!=b``vpfgglvaof#dlbo#leEbnlvp#*-ajmg+sqjfpwp#Lmojmfjm#Ivozpw#(#!d`lmpvowgf`jnbokfosevoqfujufgjp#ufqzq$($jswolpjmd#efnbofpjp#boplpwqjmdpgbzp#lebqqjuboevwvqf#?laif`welq`jmdPwqjmd+!#,=\t\n\nkfqf#jpfm`lgfg-##Wkf#aboollmglmf#az,`lnnlmad`lolqobt#le#Jmgjbmbbuljgfgavw#wkf1s{#0s{irvfqz-bewfq#bsloj`z-nfm#bmgellwfq.>#wqvf8elq#vpfp`qffm-Jmgjbm#jnbdf#>ebnjoz/kwws9,,#%maps8gqjufqpfwfqmbopbnf#bpmlwj`fgujftfqp~*+*8\t#jp#nlqfpfbplmpelqnfq#wkf#mftjp#ivpw`lmpfmw#Pfbq`ktbp#wkftkz#wkfpkjssfgaq=?aq=tjgwk9#kfjdkw>nbgf#le`vjpjmfjp#wkbwb#ufqz#Bgnjqbo#ej{fg8mlqnbo#NjppjlmSqfpp/#lmwbqjl`kbqpfwwqz#wl#jmubgfg>!wqvf!psb`jmdjp#nlpwb#nlqf#wlwboozeboo#le~*8\x0e\t##jnnfmpfwjnf#jmpfw#lvwpbwjpezwl#ejmggltm#wlolw#le#Sobzfqpjm#Ivmfrvbmwvnmlw#wkfwjnf#wlgjpwbmwEjmmjpkpq`#>#+pjmdof#kfos#leDfqnbm#obt#bmgobafofgelqfpwp`llhjmdpsb`f!=kfbgfq.tfoo#bpPwbmofzaqjgdfp,dolabo@qlbwjb#Balvw#X3^8\t##jw/#bmgdqlvsfgafjmd#b*xwkqltkf#nbgfojdkwfqfwkj`boEEEEEE!alwwln!ojhf#b#fnsolzpojuf#jmbp#pffmsqjmwfqnlpw#leva.ojmhqfif`wpbmg#vpfjnbdf!=pv``ffgeffgjmdMv`ofbqjmelqnbwl#kfosTlnfm$pMfjwkfqNf{j`bmsqlwfjm?wbaof#az#nbmzkfbowkzobtpvjwgfujpfg-svpk+xpfoofqppjnsoz#Wkqlvdk-`llhjf#Jnbdf+logfq!=vp-ip!=#Pjm`f#vmjufqpobqdfq#lsfm#wl"..#fmgojfp#jm$^*8\x0e\t##nbqhfwtkl#jp#+!GLN@lnbmbdfglmf#elqwzsfle#Hjmdglnsqlejwpsqlslpfwl#pklt`fmwfq8nbgf#jwgqfppfgtfqf#jmnj{wvqfsqf`jpfbqjpjmdpq`#>#$nbhf#b#pf`vqfgAbswjpwulwjmd#\t\n\nubq#Nbq`k#1dqft#vs@ojnbwf-qfnlufphjoofgtbz#wkf?,kfbg=eb`f#leb`wjmd#qjdkw!=wl#tlqhqfgv`fpkbp#kbgfqf`wfgpklt+*8b`wjlm>allh#lebm#bqfb>>#!kww?kfbgfq\t?kwno=`lmelqneb`jmd#`llhjf-qfoz#lmklpwfg#-`vpwlnkf#tfmwavw#elqpsqfbg#Ebnjoz#b#nfbmplvw#wkfelqvnp-ellwbdf!=Nlajo@ofnfmwp!#jg>!bp#kjdkjmwfmpf..=?"..efnbof#jp#pffmjnsojfgpfw#wkfb#pwbwfbmg#kjpebpwfpwafpjgfpavwwlm\\alvmgfg!=?jnd#Jmelal{fufmwp/b#zlvmdbmg#bqfMbwjuf#`kfbsfqWjnflvwbmg#kbpfmdjmfptlm#wkf+nlpwozqjdkw9#ejmg#b#.alwwlnSqjm`f#bqfb#lenlqf#lepfbq`k\\mbwvqf/ofdboozsfqjlg/obmg#lelq#tjwkjmgv`fgsqlujmdnjppjofol`boozBdbjmpwwkf#tbzh%rvlw8s{8!=\x0e\tsvpkfg#babmglmmvnfqbo@fqwbjmJm#wkjpnlqf#jmlq#plnfmbnf#jpbmg/#jm`qltmfgJPAM#3.`qfbwfpL`wlafqnbz#mlw`fmwfq#obwf#jmGfefm`ffmb`wfgtjpk#wlaqlbgoz`llojmdlmolbg>jw-#Wkfqf`lufqNfnafqpkfjdkw#bppvnfp?kwno=\tsflsof-jm#lmf#>tjmgltellwfq\\b#dllg#qfhobnblwkfqp/wl#wkjp\\`llhjfsbmfo!=Olmglm/gfejmfp`qvpkfgabswjpn`lbpwbopwbwvp#wjwof!#nluf#wlolpw#jmafwwfq#jnsojfpqjuboqzpfqufqp#PzpwfnSfqkbspfp#bmg#`lmwfmgeoltjmdobpwfg#qjpf#jmDfmfpjpujft#leqjpjmd#pffn#wlavw#jm#ab`hjmdkf#tjoodjufm#bdjujmd#`jwjfp-eolt#le#Obwfq#boo#avwKjdktbzlmoz#azpjdm#lekf#glfpgjeefqpabwwfqz%bns8obpjmdofpwkqfbwpjmwfdfqwbhf#lmqfevpfg`boofg#>VP%bnsPff#wkfmbwjufpaz#wkjppzpwfn-kfbg#le9klufq/ofpajbmpvqmbnfbmg#boo`lnnlm,kfbgfq\\\\sbqbnpKbqubqg,sj{fo-qfnlubopl#olmdqlof#leiljmwozphzp`qbVmj`lgfaq#,=\x0e\tBwobmwbmv`ofvp@lvmwz/svqfoz#`lvmw!=fbpjoz#avjog#blm`oj`hb#djufmsljmwfqk%rvlw8fufmwp#fopf#x\tgjwjlmpmlt#wkf/#tjwk#nbm#tkllqd,Tfalmf#bmg`buboqzKf#gjfgpfbwwof33/333#xtjmgltkbuf#wlje+tjmgbmg#jwpplofoz#n%rvlw8qfmftfgGfwqljwbnlmdpwfjwkfq#wkfn#jmPfmbwlqVp?,b=?Hjmd#leEqbm`jp.sqlgv`kf#vpfgbqw#bmgkjn#bmgvpfg#azp`lqjmdbw#klnfwl#kbufqfobwfpjajojwzeb`wjlmAveebolojmh!=?tkbw#kfeqff#wl@jwz#le`lnf#jmpf`wlqp`lvmwfglmf#gbzmfqulvpprvbqf#~8je+dljm#tkbwjnd!#bojp#lmozpfbq`k,wvfpgbzollpfozPlolnlmpf{vbo#.#?b#kqnfgjvn!GL#MLW#Eqbm`f/tjwk#b#tbq#bmgpf`lmg#wbhf#b#=\x0e\t\x0e\t\x0e\tnbqhfw-kjdktbzglmf#jm`wjujwz!obpw!=laojdfgqjpf#wl!vmgfejnbgf#wl#Fbqoz#sqbjpfgjm#jwp#elq#kjpbwkofwfIvsjwfqZbkll"#wfqnfg#pl#nbmzqfbooz#p-#Wkf#b#tlnbm<ubovf>gjqf`w#qjdkw!#aj`z`ofb`jmd>!gbz#bmgpwbwjmdQbwkfq/kjdkfq#Leej`f#bqf#mltwjnfp/#tkfm#b#sbz#elqlm#wkjp.ojmh!=8alqgfqbqlvmg#bmmvbo#wkf#Mftsvw#wkf-`ln!#wbhjm#wlb#aqjfe+jm#wkfdqlvsp-8#tjgwkfmyznfppjnsof#jm#obwfxqfwvqmwkfqbszb#sljmwabmmjmdjmhp!=\t+*8!#qfb#sob`f_v330@bbalvw#bwq=\x0e\t\n\n``lvmw#djufp#b?P@QJSWQbjotbzwkfnfp,wlloal{AzJg+!{kvnbmp/tbw`kfpjm#plnf#je#+tj`lnjmd#elqnbwp#Vmgfq#avw#kbpkbmgfg#nbgf#azwkbm#jmefbq#legfmlwfg,jeqbnfofew#jmulowbdfjm#fb`kb%rvlw8abpf#leJm#nbmzvmgfqdlqfdjnfpb`wjlm#?,s=\x0e\t?vpwlnUb8%dw8?,jnslqwplq#wkbwnlpwoz#%bns8qf#pjyf>!?,b=?,kb#`obppsbppjufKlpw#>#TkfwkfqefqwjofUbqjlvp>X^8+ev`bnfqbp,=?,wg=b`wp#bpJm#plnf=\x0e\t\x0e\t?"lqdbmjp#?aq#,=Afjijmd`bwbo/Lgfvwp`kfvqlsfvfvphbqbdbfjodfpufmphbfpsb/]bnfmpbifvpvbqjlwqbabiln/E{j`ls/Mdjmbpjfnsqfpjpwfnbl`wvaqfgvqbmwfb/]bgjqfnsqfpbnlnfmwlmvfpwqlsqjnfqbwqbu/Epdqb`jbpmvfpwqbsql`fplfpwbglp`bojgbgsfqplmbm/Vnfqlb`vfqgln/Vpj`bnjfnaqllefqwbpbodvmlpsb/Apfpfifnsolgfqf`klbgfn/Mpsqjubglbdqfdbqfmob`fpslpjaofklwfofppfujoobsqjnfql/Vowjnlfufmwlpbq`kjul`vowvqbnvifqfpfmwqbgbbmvm`jlfnabqdlnfq`bgldqbmgfpfpwvgjlnfilqfpefaqfqlgjpf/]lwvqjpnl`/_gjdlslqwbgbfpsb`jlebnjojbbmwlmjlsfqnjwfdvbqgbqbodvmbpsqf`jlpbodvjfmpfmwjglujpjwbpw/Awvol`lml`fqpfdvmgl`lmpfileqbm`jbnjmvwlppfdvmgbwfmfnlpfef`wlpn/Mobdbpfpj/_mqfujpwbdqbmbgb`lnsqbqjmdqfpldbq`/Abb``j/_mf`vbglqrvjfmfpjm`ovplgfafq/Mnbwfqjbklnaqfpnvfpwqbslgq/Abnb/]bmb/Vowjnbfpwbnlplej`jbowbnajfmmjmd/Vmpbovglpslgfnlpnfilqbqslpjwjlmavpjmfppklnfsbdfpf`vqjwzobmdvbdfpwbmgbqg`bnsbjdmefbwvqfp`bwfdlqzf{wfqmbo`kjogqfmqfpfqufgqfpfbq`kf{`kbmdfebulqjwfwfnsobwfnjojwbqzjmgvpwqzpfquj`fpnbwfqjbosqlgv`wpy.jmgf{9`lnnfmwpplewtbqf`lnsofwf`bofmgbqsobwelqnbqwj`ofpqfrvjqfgnlufnfmwrvfpwjlmavjogjmdslojwj`pslppjaofqfojdjlmskzpj`boeffgab`hqfdjpwfqsj`wvqfpgjpbaofgsqlwl`lobvgjfm`fpfwwjmdpb`wjujwzfofnfmwpofbqmjmdbmzwkjmdbapwqb`wsqldqfpplufqujftnbdbyjmff`lmlnj`wqbjmjmdsqfppvqfubqjlvp#?pwqlmd=sqlsfqwzpklssjmdwldfwkfqbgubm`fgafkbujlqgltmolbgefbwvqfgellwaboopfof`wfgObmdvbdfgjpwbm`fqfnfnafqwqb`hjmdsbpptlqgnlgjejfgpwvgfmwpgjqf`wozejdkwjmdmlqwkfqmgbwbabpfefpwjuboaqfbhjmdol`bwjlmjmwfqmfwgqlsgltmsqb`wj`ffujgfm`fevm`wjlmnbqqjbdfqfpslmpfsqlaofnpmfdbwjufsqldqbnpbmbozpjpqfofbpfgabmmfq!=svq`kbpfsloj`jfpqfdjlmbo`qfbwjufbqdvnfmwallhnbqhqfefqqfq`kfnj`bogjujpjlm`booab`hpfsbqbwfsqlif`wp`lmeoj`wkbqgtbqfjmwfqfpwgfojufqznlvmwbjmlawbjmfg>#ebopf8elq+ubq#b``fswfg`bsb`jwz`lnsvwfqjgfmwjwzbjq`qbewfnsolzfgsqlslpfgglnfpwj`jm`ovgfpsqlujgfgklpsjwboufqwj`bo`loobspfbssqlb`ksbqwmfqpoldl!=?bgbvdkwfqbvwklq!#`vowvqboebnjojfp,jnbdfp,bppfnaozsltfqevowfb`kjmdejmjpkfggjpwqj`w`qjwj`bo`dj.ajm,svqslpfpqfrvjqfpfof`wjlmaf`lnjmdsqlujgfpb`bgfnj`f{fq`jpfb`wvbooznfgj`jmf`lmpwbmwb``jgfmwNbdbyjmfgl`vnfmwpwbqwjmdalwwln!=lapfqufg9#%rvlw8f{wfmgfgsqfujlvpPlewtbqf`vpwlnfqgf`jpjlmpwqfmdwkgfwbjofgpojdkwozsobmmjmdwf{wbqfb`vqqfm`zfufqzlmfpwqbjdkwwqbmpefqslpjwjufsqlgv`fgkfqjwbdfpkjssjmdbaplovwfqf`fjufgqfofubmwavwwlm!#ujlofm`fbmztkfqfafmfejwpobvm`kfgqf`fmwozboojbm`felooltfgnvowjsofavoofwjmjm`ovgfgl``vqqfgjmwfqmbo\'+wkjp*-qfsvaoj`=?wq=?wg`lmdqfppqf`lqgfgvowjnbwfplovwjlm?vo#jg>!gjp`lufqKlnf?,b=tfapjwfpmfwtlqhpbowklvdkfmwjqfoznfnlqjbonfppbdfp`lmwjmvfb`wjuf!=plnftkbwuj`wlqjbTfpwfqm##wjwof>!Ol`bwjlm`lmwqb`wujpjwlqpGltmolbgtjwklvw#qjdkw!=\tnfbpvqfptjgwk#>#ubqjbaofjmuloufgujqdjmjbmlqnboozkbssfmfgb``lvmwppwbmgjmdmbwjlmboQfdjpwfqsqfsbqfg`lmwqlopb``vqbwfajqwkgbzpwqbwfdzleej`jbodqbskj`p`qjnjmboslppjaoz`lmpvnfqSfqplmbopsfbhjmdubojgbwfb`kjfufg-isd!#,=nb`kjmfp?,k1=\t##hfztlqgpeqjfmgozaqlwkfqp`lnajmfglqjdjmbo`lnslpfgf{sf`wfgbgfrvbwfsbhjpwbmeloolt!#ubovbaof?,obafo=qfobwjufaqjmdjmdjm`qfbpfdlufqmlqsovdjmp,Ojpw#le#Kfbgfq!=!#mbnf>!#+%rvlw8dqbgvbwf?,kfbg=\t`lnnfq`fnbobzpjbgjqf`wlqnbjmwbjm8kfjdkw9p`kfgvof`kbmdjmdab`h#wl#`bwkloj`sbwwfqmp`lolq9# dqfbwfpwpvssojfpqfojbaof?,vo=\t\n\n?pfof`w#`jwjyfmp`olwkjmdtbw`kjmd?oj#jg>!psf`jej``bqqzjmdpfmwfm`f?`fmwfq=`lmwqbpwwkjmhjmd`bw`k+f*plvwkfqmNj`kbfo#nfq`kbmw`bqlvpfosbggjmd9jmwfqjlq-psojw+!ojybwjlmL`wlafq#*xqfwvqmjnsqlufg..%dw8\t\t`lufqbdf`kbjqnbm-smd!#,=pvaif`wpQj`kbqg#tkbwfufqsqlabaozqf`lufqzabpfabooivgdnfmw`lmmf`w--`pp!#,=#tfapjwfqfslqwfggfebvow!,=?,b=\x0e\tfof`wqj`p`lwobmg`qfbwjlmrvbmwjwz-#JPAM#3gjg#mlw#jmpwbm`f.pfbq`k.!#obmd>!psfbhfqp@lnsvwfq`lmwbjmpbq`kjufpnjmjpwfqqfb`wjlmgjp`lvmwJwbojbml`qjwfqjbpwqlmdoz9#$kwws9$p`qjsw$`lufqjmdleefqjmdbssfbqfgAqjwjpk#jgfmwjezEb`fallhmvnfqlvpufkj`ofp`lm`fqmpBnfqj`bmkbmgojmdgju#jg>!Tjoojbn#sqlujgfq\\`lmwfmwb``vqb`zpf`wjlm#bmgfqplmeof{jaof@bwfdlqzobtqfm`f?p`qjsw=obzlvw>!bssqlufg#nb{jnvnkfbgfq!=?,wbaof=Pfquj`fpkbnjowlm`vqqfmw#`bmbgjbm`kbmmfop,wkfnfp,,bqwj`oflswjlmboslqwvdboubovf>!!jmwfqubotjqfofppfmwjwofgbdfm`jfpPfbq`k!#nfbpvqfgwklvpbmgpsfmgjmd%kfoojs8mft#Gbwf!#pjyf>!sbdfMbnfnjggof!#!#,=?,b=kjggfm!=pfrvfm`fsfqplmbolufqeoltlsjmjlmpjoojmljpojmhp!=\t\n?wjwof=ufqpjlmppbwvqgbzwfqnjmbojwfnsqlsfmdjmffqpf`wjlmpgfpjdmfqsqlslpbo>!ebopf!Fpsb/]loqfofbpfppvanjw!#fq%rvlw8bggjwjlmpznswlnplqjfmwfgqfplvq`fqjdkw!=?sofbpvqfpwbwjlmpkjpwlqz-ofbujmd##alqgfq>`lmwfmwp`fmwfq!=-\t\tPlnf#gjqf`wfgpvjwbaofavodbqjb-pklt+*8gfpjdmfgDfmfqbo#`lm`fswpF{bnsofptjoojbnpLqjdjmbo!=?psbm=pfbq`k!=lsfqbwlqqfrvfpwpb#%rvlw8booltjmdGl`vnfmwqfujpjlm-#\t\tWkf#zlvqpfoe@lmwb`w#nj`kjdbmFmdojpk#`lovnajbsqjlqjwzsqjmwjmdgqjmhjmdeb`jojwzqfwvqmfg@lmwfmw#leej`fqpQvppjbm#dfmfqbwf.;;6:.2!jmgj`bwfebnjojbq#rvbojwznbqdjm93#`lmwfmwujftslqw`lmwb`wp.wjwof!=slqwbaof-ofmdwk#fojdjaofjmuloufpbwobmwj`lmolbg>!gfebvow-pvssojfgsbznfmwpdolppbqz\t\tBewfq#dvjgbm`f?,wg=?wgfm`lgjmdnjggof!=`bnf#wl#gjpsobzpp`lwwjpkilmbwkbmnbilqjwztjgdfwp-`ojmj`bowkbjobmgwfb`kfqp?kfbg=\t\nbeef`wfgpvsslqwpsljmwfq8wlPwqjmd?,pnboo=lhobklnbtjoo#af#jmufpwlq3!#bow>!klojgbzpQfplvq`foj`fmpfg#+tkj`k#-#Bewfq#`lmpjgfqujpjwjmdf{solqfqsqjnbqz#pfbq`k!#bmgqljg!rvj`hoz#nffwjmdpfpwjnbwf8qfwvqm#8`lolq9 #kfjdkw>bssqlubo/#%rvlw8#`kf`hfg-njm-ip!nbdmfwj`=?,b=?,kelqf`bpw-#Tkjof#wkvqpgbzgufqwjpf%fb`vwf8kbp@obppfubovbwflqgfqjmdf{jpwjmdsbwjfmwp#Lmojmf#`lolqbglLswjlmp!`bnsafoo?"..#fmg?,psbm=??aq#,=\x0e\t\\slsvsp\x7fp`jfm`fp/%rvlw8#rvbojwz#Tjmgltp#bppjdmfgkfjdkw9#?a#`obppof%rvlw8#ubovf>!#@lnsbmzf{bnsofp?jeqbnf#afojfufpsqfpfmwpnbqpkboosbqw#le#sqlsfqoz*-\t\tWkf#wb{lmlnznv`k#le#?,psbm=\t!#gbwb.pqwvdv/Fpp`qlooWl#sqlif`w?kfbg=\x0e\tbwwlqmfzfnskbpjppslmplqpebm`zal{tlqog$p#tjogojef`kf`hfg>pfppjlmpsqldqbnns{8elmw.#Sqlif`wilvqmbopafojfufgub`bwjlmwklnsplmojdkwjmdbmg#wkf#psf`jbo#alqgfq>3`kf`hjmd?,walgz=?avwwlm#@lnsofwf`ofbqej{\t?kfbg=\tbqwj`of#?pf`wjlmejmgjmdpqlof#jm#slsvobq##L`wlafqtfapjwf#f{slpvqfvpfg#wl##`kbmdfplsfqbwfg`oj`hjmdfmwfqjmd`lnnbmgpjmelqnfg#mvnafqp##?,gju=`qfbwjmdlmPvanjwnbqzobmg`loofdfpbmbozwj`ojpwjmdp`lmwb`w-olddfgJmbgujplqzpjaojmdp`lmwfmw!p%rvlw8*p-#Wkjp#sb`hbdfp`kf`hal{pvddfpwpsqfdmbmwwlnlqqltpsb`jmd>j`lm-smdibsbmfpf`lgfabpfavwwlm!=dbnaojmdpv`k#bp#/#tkjof#?,psbm=#njpplvqjpslqwjmdwls92s{#-?,psbm=wfmpjlmptjgwk>!1obyzolbgmlufnafqvpfg#jm#kfjdkw>!`qjsw!=\t%maps8?,?wq=?wg#kfjdkw91,sqlgv`w`lvmwqz#jm`ovgf#ellwfq!#%ow8"..#wjwof!=?,irvfqz-?,elqn=\t+\vBl\bQ\x7f*+\vUm\x05Gx*kqubwphjjwbojbmlqln/Nm(ow/Pqh/Kf4K4]4C5dwbnaj/Emmlwj`jbpnfmpbifpsfqplmbpgfqf`klpmb`jlmbopfquj`jl`lmwb`wlvpvbqjlpsqldqbnbdlajfqmlfnsqfpbpbmvm`jlpubofm`jb`lolnajbgfpsv/Epgfslqwfpsqlzf`wlsqlgv`wls/Vaoj`lmlplwqlpkjpwlqjbsqfpfmwfnjoolmfpnfgjbmwfsqfdvmwbbmwfqjlqqf`vqplpsqlaofnbpbmwjbdlmvfpwqlplsjmj/_mjnsqjnjqnjfmwqbpbn/Eqj`bufmgfglqpl`jfgbgqfpsf`wlqfbojybqqfdjpwqlsbobaqbpjmwfq/Epfmwlm`fpfpsf`jbonjfnaqlpqfbojgbg`/_qglabybqbdlybs/Mdjmbppl`jbofpaolrvfbqdfpwj/_mborvjofqpjpwfnbp`jfm`jbp`lnsofwlufqpj/_m`lnsofwbfpwvgjlps/Vaoj`blaifwjulboj`bmwfavp`bglq`bmwjgbgfmwqbgbpb``jlmfpbq`kjulppvsfqjlqnbzlq/Abbofnbmjbevm`j/_m/Vowjnlpkb`jfmglbrvfoolpfgj`j/_mefqmbmglbnajfmwfeb`fallhmvfpwqbp`ojfmwfpsql`fplpabpwbmwfsqfpfmwbqfslqwbq`lmdqfplsvaoj`bq`lnfq`jl`lmwqbwli/_ufmfpgjpwqjwlw/E`mj`b`lmivmwlfmfqd/Abwqbabibqbpwvqjbpqf`jfmwfvwjojybqalofw/Ampboubglq`lqqf`wbwqbabilpsqjnfqlpmfdl`jlpojafqwbggfwboofpsbmwboobsq/_{jnlbonfq/Abbmjnbofprvj/Emfp`lqby/_mpf``j/_mavp`bmglls`jlmfpf{wfqjlq`lm`fswlwlgbu/Abdbofq/Abfp`qjajqnfgj`jmboj`fm`jb`lmpvowbbpsf`wlp`q/Awj`bg/_obqfpivpwj`jbgfafq/Mmsfq/Alglmf`fpjwbnbmwfmfqsfrvf/]lqf`jajgbwqjavmbowfmfqjef`bm`j/_m`bmbqjbpgfp`bqdbgjufqplpnboolq`bqfrvjfqfw/E`mj`lgfafq/Abujujfmgbejmbmybpbgfobmwfevm`jlmb`lmpfilpgje/A`jo`jvgbgfpbmwjdvbpbubmybgbw/Eqnjmlvmjgbgfpp/Mm`kfy`bnsb/]bplewlmj`qfujpwbp`lmwjfmfpf`wlqfpnlnfmwlpeb`vowbg`q/Egjwlgjufqpbppvsvfpwleb`wlqfppfdvmglpsfrvf/]b<_<R<X<\\<Y=m<W<T<Y=m=n=`<]=g<W<R<]=g=n=`=a=n<R<P<y=m<W<T=n<R<_<R<P<Y<Q=c<^=m<Y=i=a=n<R<U<X<\\<Z<Y<]=g<W<T<_<R<X=o<X<Y<Q=`=a=n<R=n<]=g<W<\\=m<Y<]=c<R<X<T<Q=m<Y<]<Y<Q<\\<X<R=m<\\<U=n=h<R=n<R<Q<Y<_<R=m<^<R<T=m<^<R<U<T<_=l=g=n<R<Z<Y<^=m<Y<P=m<^<R=b<W<T=d=`=a=n<T=i<S<R<V<\\<X<Q<Y<U<X<R<P<\\<P<T=l<\\<W<T<]<R=n<Y<P=o=i<R=n=c<X<^=o=i=m<Y=n<T<W=b<X<T<X<Y<W<R<P<T=l<Y=n<Y<]=c=m<^<R<Y<^<T<X<Y=k<Y<_<R=a=n<T<P=m=k<Y=n=n<Y<P=g=j<Y<Q=g=m=n<\\<W<^<Y<X=`=n<Y<P<Y<^<R<X=g=n<Y<]<Y<^=g=d<Y<Q<\\<P<T=n<T<S<\\=n<R<P=o<S=l<\\<^<W<T=j<\\<R<X<Q<\\<_<R<X=g<[<Q<\\=b<P<R<_=o<X=l=o<_<^=m<Y<U<T<X<Y=n<V<T<Q<R<R<X<Q<R<X<Y<W<\\<X<Y<W<Y=m=l<R<V<T=b<Q=c<^<Y=m=`<y=m=n=`=l<\\<[<\\<Q<\\=d<T4K5h5h5k4K5h4F5f4@5i5f4U4B4K4Y4E4K5h4\\5f4U5h5f5k4@4C5f4C4K5h4N5j4K5h4]4C4F4A5o5i4Y5m4A4E5o4K5j4F4K5h5h5f5f5o5d5j4X4D5o4E5m5f5k4K4D5j4K4F4A5d4K4M4O5o4G4]4B5h4K5h4K5h4A4D4C5h5f5h4C4]5d4_4K4Z4V4[4F5o5d5j5k5j4K5o4_4K4A4E5j4K4C5f4K5h4[4D4U5h5f5o4X5o4]4K5f5i5o5j5i5j5k4K4X4]5o4E4]4J5f4_5j4X5f4[5i4K4\\4K4K5h5m5j4X4D4K4D4F4U4D4]4]4A5i4E5o4K5m4E5f5n5d5h5i4]5o4^5o5h5i4E4O4A5i4C5n5h4D5f5f4U5j5f4Y5d4]4E4[4]5f5n4X4K4]5o4@5d4K5h4O4B4]5e5i4U5j4K4K4D4A4G4U4]5d4Z4D4X5o5h5i4_4@5h4D5j4K5j4B4K5h4C5o4F4K4D5o5h5f4E4D4C5d5j4O5f4Z4K5f5d4@4C5m4]5f5n5o4F4D4F4O5m4Z5h5i4[4D4B4K5o4G4]4D4K4]5o4K5m4Z5h4K4A5h5e5j5m4_5k4O5f4K5i4]4C5d4C4O5j5k4K4C5f5j4K4K5h4K5j5i4U4]4Z4F4U5h5i4C4K4B5h5i5i5o5j\x03\x03\x03\x03\x03\x03\x03\x03\x02\x03\x02\x03\x02\x03\x02\x03\x01\x03\x01\x03\x01\x03\x01\x03\x07\x03\x07\x03\x07\x03\x07\x03\x03\x02\x01\0\x07\x06\x05\x04\x04\x05\x06\x07\0\x01\x02\x03\v\n\t\b\x0f\x0e\r\f\f\r\x0e\x0f\b\t\n\v\x13\x12\x11\x10\x17\x16\x15\x14\x14\x15\x16\x17\x10\x11\x12\x13\x1b\x1a\x19\x18\x1f\x1e\x1d\x1c\x1c\x1d\x1e\x1f\x18\x19\x1a\x1b\x13\x13\x13\x13\x03\x03\x03\x03\x03\x03\x03\x03\x13\x13\x13\x13\x02\x03\x03\x03\x01\x03\x03\x03\x01\x03\x03\x03\x02\x03\x03\x03\x02\x03\x03\x03\0\x03\x03\x03\x13\x13\x03\x02\x03\x03\x03\x02\x03\x03\x13\x13\x03\x02\x03\x03\x03\v\x03\v\x03\v\x03\v\x03\x03\x03\x02\x03\x01\x03\0\x03\x07\x03\x06\x03\x05\x03\x04qfplvq`fp`lvmwqjfprvfpwjlmpfrvjsnfmw`lnnvmjwzbubjobaofkjdkojdkwGWG,{kwnonbqhfwjmdhmltofgdfplnfwkjmd`lmwbjmfqgjqf`wjlmpvap`qjafbgufqwjpf`kbqb`wfq!#ubovf>!?,pfof`w=Bvpwqbojb!#`obpp>!pjwvbwjlmbvwklqjwzelooltjmdsqjnbqjozlsfqbwjlm`kboofmdfgfufolsfgbmlmznlvpevm`wjlm#evm`wjlmp`lnsbmjfppwqv`wvqfbdqffnfmw!#wjwof>!slwfmwjbofgv`bwjlmbqdvnfmwppf`lmgbqz`lszqjdkwobmdvbdfpf{`ovpjuf`lmgjwjlm?,elqn=\x0e\tpwbwfnfmwbwwfmwjlmAjldqbskz~#fopf#x\tplovwjlmptkfm#wkf#Bmbozwj`pwfnsobwfpgbmdfqlvppbwfoojwfgl`vnfmwpsvaojpkfqjnslqwbmwsqlwlwzsfjmeovfm`f%qbrvl8?,feef`wjufdfmfqboozwqbmpelqnafbvwjevowqbmpslqwlqdbmjyfgsvaojpkfgsqlnjmfmwvmwjo#wkfwkvnambjoMbwjlmbo#-el`vp+*8lufq#wkf#njdqbwjlmbmmlvm`fgellwfq!=\tf{`fswjlmofpp#wkbmf{sfmpjufelqnbwjlmeqbnftlqhwfqqjwlqzmgj`bwjlm`vqqfmwoz`obppMbnf`qjwj`jpnwqbgjwjlmfopftkfqfBof{bmgfqbssljmwfgnbwfqjbopaqlbg`bpwnfmwjlmfgbeejojbwf?,lswjlm=wqfbwnfmwgjeefqfmw,gfebvow-Sqfpjgfmwlm`oj`h>!ajldqbskzlwkfqtjpfsfqnbmfmwEqbm/KbjpKlooztllgf{sbmpjlmpwbmgbqgp?,pwzof=\tqfgv`wjlmGf`fnafq#sqfefqqfg@bnaqjgdflsslmfmwpAvpjmfpp#`lmevpjlm=\t?wjwof=sqfpfmwfgf{sobjmfgglfp#mlw#tlqogtjgfjmwfqeb`fslpjwjlmpmftpsbsfq?,wbaof=\tnlvmwbjmpojhf#wkf#fppfmwjboejmbm`jbopfof`wjlmb`wjlm>!,babmglmfgFgv`bwjlmsbqpfJmw+pwbajojwzvmbaof#wl?,wjwof=\tqfobwjlmpMlwf#wkbwfeej`jfmwsfqelqnfgwtl#zfbqpPjm`f#wkfwkfqfelqftqbssfq!=bowfqmbwfjm`qfbpfgAbwwof#lesfq`fjufgwqzjmd#wlmf`fppbqzslqwqbzfgfof`wjlmpFojybafwk?,jeqbnf=gjp`lufqzjmpvqbm`fp-ofmdwk8ofdfmgbqzDfldqbskz`bmgjgbwf`lqslqbwfplnfwjnfppfquj`fp-jmkfqjwfg?,pwqlmd=@lnnvmjwzqfojdjlvpol`bwjlmp@lnnjwwffavjogjmdpwkf#tlqogml#olmdfqafdjmmjmdqfefqfm`f`bmmlw#afeqfrvfm`zwzsj`boozjmwl#wkf#qfobwjuf8qf`lqgjmdsqfpjgfmwjmjwjboozwf`kmjrvfwkf#lwkfqjw#`bm#aff{jpwfm`fvmgfqojmfwkjp#wjnfwfofsklmfjwfnp`lsfsqb`wj`fpbgubmwbdf*8qfwvqm#Elq#lwkfqsqlujgjmdgfnl`qb`zalwk#wkf#f{wfmpjufpveefqjmdpvsslqwfg`lnsvwfqp#evm`wjlmsqb`wj`bopbjg#wkbwjw#nbz#afFmdojpk?,eqln#wkf#p`kfgvofggltmolbgp?,obafo=\tpvpsf`wfgnbqdjm9#3psjqjwvbo?,kfbg=\t\tnj`qlplewdqbgvboozgjp`vppfgkf#af`bnff{f`vwjufirvfqz-ipklvpfklog`lmejqnfgsvq`kbpfgojwfqboozgfpwqlzfgvs#wl#wkfubqjbwjlmqfnbjmjmdjw#jp#mlw`fmwvqjfpIbsbmfpf#bnlmd#wkf`lnsofwfgbodlqjwknjmwfqfpwpqfafoojlmvmgfejmfgfm`lvqbdfqfpjybaofjmuloujmdpfmpjwjufvmjufqpbosqlujpjlm+bowklvdkefbwvqjmd`lmgv`wfg*/#tkj`k#`lmwjmvfg.kfbgfq!=Efaqvbqz#mvnfqlvp#lufqeolt9`lnslmfmweqbdnfmwpf{`foofmw`lopsbm>!wf`kmj`bomfbq#wkf#Bgubm`fg#plvq`f#lef{sqfppfgKlmd#Hlmd#Eb`fallhnvowjsof#nf`kbmjpnfofubwjlmleefmpjuf?,elqn=\t\npslmplqfggl`vnfmw-lq#%rvlw8wkfqf#bqfwklpf#tklnlufnfmwpsql`fppfpgjeej`vowpvanjwwfgqf`lnnfmg`lmujm`fgsqlnlwjmd!#tjgwk>!-qfsob`f+`obppj`bo`lbojwjlmkjp#ejqpwgf`jpjlmpbppjpwbmwjmgj`bwfgfulovwjlm.tqbssfq!fmlvdk#wlbolmd#wkfgfojufqfg..=\x0e\t?"..Bnfqj`bm#sqlwf`wfgMlufnafq#?,pwzof=?evqmjwvqfJmwfqmfw##lmaovq>!pvpsfmgfgqf`jsjfmwabpfg#lm#Nlqflufq/balojpkfg`loof`wfgtfqf#nbgffnlwjlmbofnfqdfm`zmbqqbwjufbgul`bwfps{8alqgfq`lnnjwwfggjq>!owq!fnsolzffpqfpfbq`k-#pfof`wfgpv``fpplq`vpwlnfqpgjpsobzfgPfswfnafqbgg@obpp+Eb`fallh#pvddfpwfgbmg#obwfqlsfqbwjmdfobalqbwfPlnfwjnfpJmpwjwvwf`fqwbjmozjmpwboofgelooltfqpIfqvpbofnwkfz#kbuf`lnsvwjmddfmfqbwfgsqlujm`fpdvbqbmwffbqajwqbqzqf`ldmjyftbmwfg#wls{8tjgwk9wkflqz#leafkbujlvqTkjof#wkffpwjnbwfgafdbm#wl#jw#af`bnfnbdmjwvgfnvpw#kbufnlqf#wkbmGjqf`wlqzf{wfmpjlmpf`qfwbqzmbwvqboozl``vqqjmdubqjbaofpdjufm#wkfsobwelqn-?,obafo=?ebjofg#wl`lnslvmgphjmgp#le#pl`jfwjfpbolmdpjgf#..%dw8\t\tplvwktfpwwkf#qjdkwqbgjbwjlmnbz#kbuf#vmfp`bsf+pslhfm#jm!#kqfe>!,sqldqbnnflmoz#wkf#`lnf#eqlngjqf`wlqzavqjfg#jmb#pjnjobqwkfz#tfqf?,elmw=?,Mlqtfdjbmpsf`jejfgsqlgv`jmdsbppfmdfq+mft#Gbwfwfnslqbqzej`wjlmboBewfq#wkffrvbwjlmpgltmolbg-qfdvobqozgfufolsfqbaluf#wkfojmhfg#wlskfmlnfmbsfqjlg#lewllowjs!=pvapwbm`fbvwlnbwj`bpsf`w#leBnlmd#wkf`lmmf`wfgfpwjnbwfpBjq#Elq`fpzpwfn#lelaif`wjufjnnfgjbwfnbhjmd#jwsbjmwjmdp`lmrvfqfgbqf#pwjoosql`fgvqfdqltwk#lekfbgfg#azFvqlsfbm#gjujpjlmpnlof`vofpeqbm`kjpfjmwfmwjlmbwwqb`wfg`kjogkllgbopl#vpfggfgj`bwfgpjmdbslqfgfdqff#leebwkfq#le`lmeoj`wp?,b=?,s=\t`bnf#eqlntfqf#vpfgmlwf#wkbwqf`fjujmdF{f`vwjuffufm#nlqfb``fpp#wl`lnnbmgfqSlojwj`bonvpj`jbmpgfoj`jlvpsqjplmfqpbgufmw#leVWE.;!#,=?"X@GBWBX!=@lmwb`wPlvwkfqm#ad`lolq>!pfqjfp#le-#Jw#tbp#jm#Fvqlsfsfqnjwwfgubojgbwf-bssfbqjmdleej`jboppfqjlvpoz.obmdvbdfjmjwjbwfgf{wfmgjmdolmd.wfqnjmeobwjlmpv`k#wkbwdfw@llhjfnbqhfg#az?,avwwlm=jnsofnfmwavw#jw#jpjm`qfbpfpgltm#wkf#qfrvjqjmdgfsfmgfmw..=\t?"..#jmwfqujftTjwk#wkf#`lsjfp#le`lmpfmpvptbp#avjowUfmfyvfob+elqnfqozwkf#pwbwfsfqplmmfopwqbwfdj`ebulvq#lejmufmwjlmTjhjsfgjb`lmwjmfmwujqwvbooztkj`k#tbpsqjm`jsof@lnsofwf#jgfmwj`bopklt#wkbwsqjnjwjufbtbz#eqlnnlof`vobqsqf`jpfozgjpploufgVmgfq#wkfufqpjlm>!=%maps8?,Jw#jp#wkf#Wkjp#jp#tjoo#kbuflqdbmjpnpplnf#wjnfEqjfgqj`ktbp#ejqpwwkf#lmoz#eb`w#wkbwelqn#jg>!sqf`fgjmdWf`kmj`boskzpj`jpwl``vqp#jmmbujdbwlqpf`wjlm!=psbm#jg>!plvdkw#wlafolt#wkfpvqujujmd~?,pwzof=kjp#gfbwkbp#jm#wkf`bvpfg#azsbqwjboozf{jpwjmd#vpjmd#wkftbp#djufmb#ojpw#leofufop#lemlwjlm#leLeej`jbo#gjpnjppfgp`jfmwjpwqfpfnaofpgvsoj`bwff{solpjufqf`lufqfgboo#lwkfqdboofqjfpxsbggjmd9sflsof#leqfdjlm#lebggqfppfpbppl`jbwfjnd#bow>!jm#nlgfqmpklvog#afnfwklg#leqfslqwjmdwjnfpwbnsmffgfg#wlwkf#Dqfbwqfdbqgjmdpffnfg#wlujftfg#bpjnsb`w#lmjgfb#wkbwwkf#Tlqogkfjdkw#lef{sbmgjmdWkfpf#bqf`vqqfmw!=`bqfevooznbjmwbjmp`kbqdf#le@obppj`bobggqfppfgsqfgj`wfgltmfqpkjs?gju#jg>!qjdkw!=\x0e\tqfpjgfm`fofbuf#wkf`lmwfmw!=bqf#lewfm##~*+*8\x0e\tsqlabaoz#Sqlefpplq.avwwlm!#qfpslmgfgpbzp#wkbwkbg#wl#afsob`fg#jmKvmdbqjbmpwbwvp#lepfqufp#bpVmjufqpbof{f`vwjlmbddqfdbwfelq#tkj`kjmef`wjlmbdqffg#wlkltfufq/#slsvobq!=sob`fg#lm`lmpwqv`wfof`wlqbopznalo#lejm`ovgjmdqfwvqm#wlbq`kjwf`w@kqjpwjbmsqfujlvp#ojujmd#jmfbpjfq#wlsqlefpplq\t%ow8"..#feef`w#lebmbozwj`ptbp#wbhfmtkfqf#wkfwllh#lufqafojfe#jmBeqjhbbmpbp#ebq#bpsqfufmwfgtlqh#tjwkb#psf`jbo?ejfogpfw@kqjpwnbpQfwqjfufg\t\tJm#wkf#ab`h#jmwlmlqwkfbpwnbdbyjmfp=?pwqlmd=`lnnjwwffdlufqmjmddqlvsp#lepwlqfg#jmfpwbaojpkb#dfmfqbojwp#ejqpwwkfjq#ltmslsvobwfgbm#laif`w@bqjaafbmboolt#wkfgjpwqj`wptjp`lmpjmol`bwjlm-8#tjgwk9#jmkbajwfgPl`jbojpwIbmvbqz#2?,ellwfq=pjnjobqoz`klj`f#lewkf#pbnf#psf`jej`#avpjmfpp#Wkf#ejqpw-ofmdwk8#gfpjqf#wlgfbo#tjwkpjm`f#wkfvpfqBdfmw`lm`fjufgjmgf{-sksbp#%rvlw8fmdbdf#jmqf`fmwoz/eft#zfbqptfqf#bopl\t?kfbg=\t?fgjwfg#azbqf#hmltm`jwjfp#jmb``fpphfz`lmgfnmfgbopl#kbufpfquj`fp/ebnjoz#leP`kllo#le`lmufqwfgmbwvqf#le#obmdvbdfnjmjpwfqp?,laif`w=wkfqf#jp#b#slsvobqpfrvfm`fpbgul`bwfgWkfz#tfqfbmz#lwkfqol`bwjlm>fmwfq#wkfnv`k#nlqfqfeof`wfgtbp#mbnfglqjdjmbo#b#wzsj`botkfm#wkfzfmdjmffqp`lvog#mlwqfpjgfmwptfgmfpgbzwkf#wkjqg#sqlgv`wpIbmvbqz#1tkbw#wkfzb#`fqwbjmqfb`wjlmpsql`fpplqbewfq#kjpwkf#obpw#`lmwbjmfg!=?,gju=\t?,b=?,wg=gfsfmg#lmpfbq`k!=\tsjf`fp#le`lnsfwjmdQfefqfm`fwfmmfppfftkj`k#kbp#ufqpjlm>?,psbm=#??,kfbgfq=djufp#wkfkjpwlqjbmubovf>!!=sbggjmd93ujft#wkbwwldfwkfq/wkf#nlpw#tbp#elvmgpvapfw#lebwwb`h#lm`kjogqfm/sljmwp#lesfqplmbo#slpjwjlm9boofdfgoz@ofufobmgtbp#obwfqbmg#bewfqbqf#djufmtbp#pwjoop`qloojmdgfpjdm#lenbhfp#wkfnv`k#ofppBnfqj`bmp-\t\tBewfq#/#avw#wkfNvpfvn#leolvjpjbmb+eqln#wkfnjmmfplwbsbqwj`ofpb#sql`fppGlnjmj`bmulovnf#leqfwvqmjmdgfefmpjuf33s{\x7fqjdknbgf#eqlnnlvpflufq!#pwzof>!pwbwfp#le+tkj`k#jp`lmwjmvfpEqbm`jp`lavjogjmd#tjwklvw#btjwk#plnftkl#tlvogb#elqn#leb#sbqw#leafelqf#jwhmltm#bp##Pfquj`fpol`bwjlm#bmg#lewfmnfbpvqjmdbmg#jw#jpsbsfqab`hubovfp#le\x0e\t?wjwof=>#tjmglt-gfwfqnjmffq%rvlw8#sobzfg#azbmg#fbqoz?,`fmwfq=eqln#wkjpwkf#wkqffsltfq#bmgle#%rvlw8jmmfqKWNO?b#kqfe>!z9jmojmf8@kvq`k#lewkf#fufmwufqz#kjdkleej`jbo#.kfjdkw9#`lmwfmw>!,`dj.ajm,wl#`qfbwfbeqjhbbmpfpsfqbmwleqbm/Kbjpobwujf)Mvojfwvuj)_(`f)Mwjmb(af)Mwjmb\fUh\fT{\fTN\n{I\np@\x04Fr\vBl\bQ\x7f\tA{\vUm\x05Gx\tA{\x01yp\x06YA\0zX\bTV\bWl\bUd\x04BM\vB{\npV\v@x\x04B\\\np@\x04Db\x04Gz\tal\npa\tfM\tuD\bV~\x04mx\vQ}\ndS\tp\\\bVK\bS]\bU|\x05oD\tkV\ved\vHR\nb~\x04M`\nJp\x05oD\x04|Q\nLP\x04Sw\bTl\nAI\nxC\bWt\tBq\x05F`\x04Cm\vLm\tKx\t}t\bPv\ny\\\naB\tV\x7f\nZd\x04XU\x04li\tfr\ti@\tBH\x04BD\x04BV\t`V\n[]\tp_\tTn\n~A\nxR\tuD\t`{\bV@\tTn\tHK\tAJ\vxs\x04Zf\nqI\x04Zf\vBM\v|j\t}t\bSM\nmC\vQ}pfquj`jlpbqw/A`volbqdfmwjmbabq`folmb`vborvjfqsvaoj`bglsqlgv`wlpslo/Awj`bqfpsvfpwbtjhjsfgjbpjdvjfmwfa/Vprvfgb`lnvmjgbgpfdvqjgbgsqjm`jsbosqfdvmwbp`lmwfmjglqfpslmgfqufmfyvfobsqlaofnbpgj`jfnaqfqfob`j/_mmlujfnaqfpjnjobqfpsqlzf`wlpsqldqbnbpjmpwjwvwlb`wjujgbgfm`vfmwqbf`lmln/Abjn/Mdfmfp`lmwb`wbqgfp`bqdbqmf`fpbqjlbwfm`j/_mwfo/Eelml`lnjpj/_m`bm`jlmfp`bsb`jgbgfm`lmwqbqbm/Mojpjpebulqjwlpw/Eqnjmlpsqlujm`jbfwjrvfwbpfofnfmwlpevm`jlmfpqfpvowbgl`bq/M`wfqsqlsjfgbgsqjm`jsjlmf`fpjgbgnvmj`jsbo`qfb`j/_mgfp`bqdbpsqfpfm`jb`lnfq`jbolsjmjlmfpfifq`j`jlfgjwlqjbopbobnbm`bdlmy/Mofygl`vnfmwlsfo/A`vobqf`jfmwfpdfmfqbofpwbqqbdlmbsq/M`wj`bmlufgbgfpsqlsvfpwbsb`jfmwfpw/E`mj`bplaifwjulp`lmwb`wlp\fHB\fIk\fHn\fH^\fHS\fHc\fHU\fId\fHn\fH{\fHC\fHR\fHT\fHR\fHI\fHc\fHY\fHn\fH\\\fHU\fIk\fHy\fIg\fHd\fHy\fIm\fHw\fH\\\fHU\fHR\fH@\fHR\fHJ\fHy\fHU\fHR\fHT\fHA\fIl\fHU\fIm\fHc\fH\\\fHU\fIl\fHB\fId\fHn\fHJ\fHS\fHD\fH@\fHR\fHHgjsolgl`p\fHT\fHB\fHC\fH\\\fIn\fHF\fHD\fHR\fHB\fHF\fHH\fHR\fHG\fHS\fH\\\fHx\fHT\fHH\fHH\fH\\\fHU\fH^\fIg\fH{\fHU\fIm\fHj\fH@\fHR\fH\\\fHJ\fIk\fHZ\fHU\fIm\fHd\fHz\fIk\fH^\fHC\fHJ\fHS\fHy\fHR\fHB\fHY\fIk\fH@\fHH\fIl\fHD\fH@\fIl\fHv\fHB\fI`\fHH\fHT\fHR\fH^\fH^\fIk\fHz\fHp\fIe\fH@\fHB\fHJ\fHJ\fHH\fHI\fHR\fHD\fHU\fIl\fHZ\fHU\fH\\\fHi\fH^\fH{\fHy\fHA\fIl\fHD\fH{\fH\\\fHF\fHR\fHT\fH\\\fHR\fHH\fHy\fHS\fHc\fHe\fHT\fIk\fH{\fHC\fIl\fHU\fIn\fHm\fHj\fH{\fIk\fHs\fIl\fHB\fHz\fIg\fHp\fHy\fHR\fH\\\fHi\fHA\fIl\fH{\fHC\fIk\fHH\fIm\fHB\fHY\fIg\fHs\fHJ\fIk\fHn\fHi\fH{\fH\\\fH|\fHT\fIk\fHB\fIk\fH^\fH^\fH{\fHR\fHU\fHR\fH^\fHf\fHF\fH\\\fHv\fHR\fH\\\fH|\fHT\fHR\fHJ\fIk\fH\\\fHp\fHS\fHT\fHJ\fHS\fH^\fH@\fHn\fHJ\fH@\fHD\fHR\fHU\fIn\fHn\fH^\fHR\fHz\fHp\fIl\fHH\fH@\fHs\fHD\fHB\fHS\fH^\fHk\fHT\fIk\fHj\fHD\fIk\fHD\fHC\fHR\fHy\fIm\fH^\fH^\fIe\fH{\fHA\fHR\fH{\fH\\\fIk\fH^\fHp\fH{\fHU\fH\\\fHR\fHB\fH^\fH{\fIk\fHF\fIk\fHp\fHU\fHR\fHI\fHk\fHT\fIl\fHT\fHU\fIl\fHy\fH^\fHR\fHL\fIl\fHy\fHU\fHR\fHm\fHJ\fIn\fH\\\fHH\fHU\fHH\fHT\fHR\fHH\fHC\fHR\fHJ\fHj\fHC\fHR\fHF\fHR\fHy\fHy\fI`\fHD\fHZ\fHR\fHB\fHJ\fIk\fHz\fHC\fHU\fIl\fH\\\fHR\fHC\fHz\fIm\fHJ\fH^\fH{\fIl`bwfdlqjfpf{sfqjfm`f?,wjwof=\x0e\t@lszqjdkw#ibubp`qjsw`lmgjwjlmpfufqzwkjmd?s#`obpp>!wf`kmloldzab`hdqlvmg?b#`obpp>!nbmbdfnfmw%`lsz8#132ibubP`qjsw`kbqb`wfqpaqfbg`qvnawkfnpfoufpklqjylmwbodlufqmnfmw@bojelqmjbb`wjujwjfpgjp`lufqfgMbujdbwjlmwqbmpjwjlm`lmmf`wjlmmbujdbwjlmbssfbqbm`f?,wjwof=?n`kf`hal{!#wf`kmjrvfpsqlwf`wjlmbssbqfmwozbp#tfoo#bpvmw$/#$VB.qfplovwjlmlsfqbwjlmpwfofujpjlmwqbmpobwfgTbpkjmdwlmmbujdbwlq-#>#tjmglt-jnsqfppjlm%ow8aq%dw8ojwfqbwvqfslsvobwjlmad`lolq>! fpsf`jbooz#`lmwfmw>!sqlgv`wjlmmftpofwwfqsqlsfqwjfpgfejmjwjlmofbgfqpkjsWf`kmloldzSbqojbnfmw`lnsbqjplmvo#`obpp>!-jmgf{Le+!`lm`ovpjlmgjp`vppjlm`lnslmfmwpajloldj`boQfulovwjlm\\`lmwbjmfqvmgfqpwllgmlp`qjsw=?sfqnjppjlmfb`k#lwkfqbwnlpskfqf#lmel`vp>!?elqn#jg>!sql`fppjmdwkjp-ubovfdfmfqbwjlm@lmefqfm`fpvapfrvfmwtfoo.hmltmubqjbwjlmpqfsvwbwjlmskfmlnfmlmgjp`jsojmfoldl-smd!#+gl`vnfmw/alvmgbqjfpf{sqfppjlmpfwwofnfmwAb`hdqlvmglvw#le#wkffmwfqsqjpf+!kwwsp9!#vmfp`bsf+!sbpptlqg!#gfnl`qbwj`?b#kqfe>!,tqbssfq!=\tnfnafqpkjsojmdvjpwj`s{8sbggjmdskjolplskzbppjpwbm`fvmjufqpjwzeb`jojwjfpqf`ldmjyfgsqfefqfm`fje#+wzsflenbjmwbjmfgul`bavobqzkzslwkfpjp-pvanjw+*8%bns8maps8bmmlwbwjlmafkjmg#wkfElvmgbwjlmsvaojpkfq!bppvnswjlmjmwqlgv`fg`lqqvswjlmp`jfmwjpwpf{soj`jwozjmpwfbg#legjnfmpjlmp#lm@oj`h>!`lmpjgfqfggfsbqwnfmwl``vsbwjlmpllm#bewfqjmufpwnfmwsqlmlvm`fgjgfmwjejfgf{sfqjnfmwNbmbdfnfmwdfldqbskj`!#kfjdkw>!ojmh#qfo>!-qfsob`f+,gfsqfppjlm`lmefqfm`fsvmjpknfmwfojnjmbwfgqfpjpwbm`fbgbswbwjlmlsslpjwjlmtfoo#hmltmpvssofnfmwgfwfqnjmfgk2#`obpp>!3s{8nbqdjmnf`kbmj`bopwbwjpwj`p`fofaqbwfgDlufqmnfmw\t\tGvqjmd#wgfufolsfqpbqwjej`jbofrvjubofmwlqjdjmbwfg@lnnjppjlmbwwb`knfmw?psbm#jg>!wkfqf#tfqfMfgfqobmgpafzlmg#wkfqfdjpwfqfgilvqmbojpweqfrvfmwozboo#le#wkfobmd>!fm!#?,pwzof=\x0e\tbaplovwf8#pvsslqwjmdf{wqfnfoz#nbjmpwqfbn?,pwqlmd=#slsvobqjwzfnsolznfmw?,wbaof=\x0e\t#`lopsbm>!?,elqn=\t##`lmufqpjlmbalvw#wkf#?,s=?,gju=jmwfdqbwfg!#obmd>!fmSlqwvdvfpfpvapwjwvwfjmgjujgvbojnslppjaofnvowjnfgjbbonlpw#boos{#plojg# bsbqw#eqlnpvaif`w#wljm#Fmdojpk`qjwj`jyfgf{`fsw#elqdvjgfojmfplqjdjmboozqfnbqhbaofwkf#pf`lmgk1#`obpp>!?b#wjwof>!+jm`ovgjmdsbqbnfwfqpsqlkjajwfg>#!kwws9,,gj`wjlmbqzsfq`fswjlmqfulovwjlmelvmgbwjlms{8kfjdkw9pv``fppevopvsslqwfqpnjoofmmjvnkjp#ebwkfqwkf#%rvlw8ml.qfsfbw8`lnnfq`jbojmgvpwqjbofm`lvqbdfgbnlvmw#le#vmleej`jbofeej`jfm`zQfefqfm`fp`llqgjmbwfgjp`objnfqf{sfgjwjlmgfufolsjmd`bo`vobwfgpjnsojejfgofdjwjnbwfpvapwqjmd+3!#`obpp>!`lnsofwfozjoovpwqbwfejuf#zfbqpjmpwqvnfmwSvaojpkjmd2!#`obpp>!spz`kloldz`lmejgfm`fmvnafq#le#bapfm`f#leel`vpfg#lmiljmfg#wkfpwqv`wvqfpsqfujlvpoz=?,jeqbnf=lm`f#bdbjmavw#qbwkfqjnnjdqbmwple#`lvqpf/b#dqlvs#leOjwfqbwvqfVmojhf#wkf?,b=%maps8\tevm`wjlm#jw#tbp#wkf@lmufmwjlmbvwlnlajofSqlwfpwbmwbddqfppjufbewfq#wkf#Pjnjobqoz/!#,=?,gju=`loof`wjlm\x0e\tevm`wjlmujpjajojwzwkf#vpf#leulovmwffqpbwwqb`wjlmvmgfq#wkf#wkqfbwfmfg)?"X@GBWBXjnslqwbm`fjm#dfmfqbowkf#obwwfq?,elqn=\t?,-jmgf{Le+$j#>#38#j#?gjeefqfm`fgfulwfg#wlwqbgjwjlmppfbq`k#elqvowjnbwfozwlvqmbnfmwbwwqjavwfppl.`boofg#~\t?,pwzof=fubovbwjlmfnskbpjyfgb``fppjaof?,pf`wjlm=pv``fppjlmbolmd#tjwkNfbmtkjof/jmgvpwqjfp?,b=?aq#,=kbp#af`lnfbpsf`wp#leWfofujpjlmpveej`jfmwabphfwabooalwk#pjgfp`lmwjmvjmdbm#bqwj`of?jnd#bow>!bgufmwvqfpkjp#nlwkfqnbm`kfpwfqsqjm`jsofpsbqwj`vobq`lnnfmwbqzfeef`wp#legf`jgfg#wl!=?pwqlmd=svaojpkfqpIlvqmbo#legjeej`vowzeb`jojwbwfb``fswbaofpwzof-`pp!\nevm`wjlm#jmmlubwjlm=@lszqjdkwpjwvbwjlmptlvog#kbufavpjmfppfpGj`wjlmbqzpwbwfnfmwplewfm#vpfgsfqpjpwfmwjm#Ibmvbqz`lnsqjpjmd?,wjwof=\t\ngjsolnbwj``lmwbjmjmdsfqelqnjmdf{wfmpjlmpnbz#mlw#af`lm`fsw#le#lm`oj`h>!Jw#jp#boplejmbm`jbo#nbhjmd#wkfOv{fnalvqdbggjwjlmbobqf#`boofgfmdbdfg#jm!p`qjsw!*8avw#jw#tbpfof`wqlmj`lmpvanjw>!\t?"..#Fmg#fof`wqj`boleej`jboozpvddfpwjlmwls#le#wkfvmojhf#wkfBvpwqbojbmLqjdjmboozqfefqfm`fp\t?,kfbg=\x0e\tqf`ldmjpfgjmjwjbojyfojnjwfg#wlBof{bmgqjbqfwjqfnfmwBgufmwvqfpelvq#zfbqp\t\t%ow8"..#jm`qfbpjmdgf`lqbwjlmk0#`obpp>!lqjdjmp#lelaojdbwjlmqfdvobwjlm`obppjejfg+evm`wjlm+bgubmwbdfpafjmd#wkf#kjpwlqjbmp?abpf#kqfeqfsfbwfgoztjoojmd#wl`lnsbqbaofgfpjdmbwfgmlnjmbwjlmevm`wjlmbojmpjgf#wkfqfufobwjlmfmg#le#wkfp#elq#wkf#bvwklqjyfgqfevpfg#wlwbhf#sob`fbvwlmlnlvp`lnsqlnjpfslojwj`bo#qfpwbvqbmwwtl#le#wkfEfaqvbqz#1rvbojwz#leptelaif`w-vmgfqpwbmgmfbqoz#bootqjwwfm#azjmwfqujftp!#tjgwk>!2tjwkgqbtboeolbw9ofewjp#vpvbooz`bmgjgbwfpmftpsbsfqpnzpwfqjlvpGfsbqwnfmwafpw#hmltmsbqojbnfmwpvssqfppfg`lmufmjfmwqfnfnafqfggjeefqfmw#pzpwfnbwj`kbp#ofg#wlsqlsbdbmgb`lmwqloofgjmeovfm`fp`fqfnlmjbosql`objnfgSqlwf`wjlmoj#`obpp>!P`jfmwjej``obpp>!ml.wqbgfnbqhpnlqf#wkbm#tjgfpsqfbgOjafqbwjlmwllh#sob`fgbz#le#wkfbp#olmd#bpjnsqjplmfgBggjwjlmbo\t?kfbg=\t?nObalqbwlqzMlufnafq#1f{`fswjlmpJmgvpwqjboubqjfwz#leeolbw9#ofeGvqjmd#wkfbppfppnfmwkbuf#affm#gfbop#tjwkPwbwjpwj`pl``vqqfm`f,vo=?,gju=`ofbqej{!=wkf#svaoj`nbmz#zfbqptkj`k#tfqflufq#wjnf/pzmlmznlvp`lmwfmw!=\tsqfpvnbaozkjp#ebnjozvpfqBdfmw-vmf{sf`wfgjm`ovgjmd#`kboofmdfgb#njmlqjwzvmgfejmfg!afolmdp#wlwbhfm#eqlnjm#L`wlafqslpjwjlm9#pbjg#wl#afqfojdjlvp#Efgfqbwjlm#qltpsbm>!lmoz#b#eftnfbmw#wkbwofg#wl#wkf..=\x0e\t?gju#?ejfogpfw=Bq`kajpkls#`obpp>!mlafjmd#vpfgbssqlb`kfpsqjujofdfpmlp`qjsw=\tqfpvowp#jmnbz#af#wkfFbpwfq#fddnf`kbmjpnpqfbplmbaofSlsvobwjlm@loof`wjlmpfof`wfg!=mlp`qjsw=\x0e,jmgf{-sksbqqjubo#le.ippgh$**8nbmbdfg#wljm`lnsofwf`bpvbowjfp`lnsofwjlm@kqjpwjbmpPfswfnafq#bqjwknfwj`sql`fgvqfpnjdkw#kbufSqlgv`wjlmjw#bssfbqpSkjolplskzeqjfmgpkjsofbgjmd#wldjujmd#wkfwltbqg#wkfdvbqbmwffggl`vnfmwfg`lolq9 333ujgfl#dbnf`lnnjppjlmqfeof`wjmd`kbmdf#wkfbppl`jbwfgpbmp.pfqjelmhfzsqfpp8#sbggjmd9Kf#tbp#wkfvmgfqozjmdwzsj`booz#/#bmg#wkf#pq`Fofnfmwpv``fppjufpjm`f#wkf#pklvog#af#mfwtlqhjmdb``lvmwjmdvpf#le#wkfoltfq#wkbmpkltp#wkbw?,psbm=\t\n\n`lnsobjmwp`lmwjmvlvprvbmwjwjfpbpwqlmlnfqkf#gjg#mlwgvf#wl#jwpbssojfg#wlbm#bufqbdffeelqwp#wlwkf#evwvqfbwwfnsw#wlWkfqfelqf/`bsbajojwzQfsvaoj`bmtbp#elqnfgFof`wqlmj`hjolnfwfqp`kboofmdfpsvaojpkjmdwkf#elqnfqjmgjdfmlvpgjqf`wjlmppvapjgjbqz`lmpsjqb`zgfwbjop#lebmg#jm#wkfbeelqgbaofpvapwbm`fpqfbplm#elq`lmufmwjlmjwfnwzsf>!baplovwfozpvsslpfgozqfnbjmfg#bbwwqb`wjufwqbufoojmdpfsbqbwfozel`vpfp#lmfofnfmwbqzbssoj`baofelvmg#wkbwpwzofpkffwnbmvp`qjswpwbmgp#elq#ml.qfsfbw+plnfwjnfp@lnnfq`jbojm#Bnfqj`bvmgfqwbhfmrvbqwfq#lebm#f{bnsofsfqplmboozjmgf{-sks<?,avwwlm=\tsfq`fmwbdfafpw.hmltm`qfbwjmd#b!#gjq>!owqOjfvwfmbmw\t?gju#jg>!wkfz#tlvogbajojwz#lenbgf#vs#lemlwfg#wkbw`ofbq#wkbwbqdvf#wkbwwl#bmlwkfq`kjogqfm$psvqslpf#leelqnvobwfgabpfg#vslmwkf#qfdjlmpvaif`w#lesbppfmdfqpslppfppjlm-\t\tJm#wkf#Afelqf#wkfbewfqtbqgp`vqqfmwoz#b`qlpp#wkfp`jfmwjej``lnnvmjwz-`bsjwbojpnjm#Dfqnbmzqjdkw.tjmdwkf#pzpwfnPl`jfwz#leslojwj`jbmgjqf`wjlm9tfmw#lm#wlqfnlubo#le#Mft#Zlqh#bsbqwnfmwpjmgj`bwjlmgvqjmd#wkfvmofpp#wkfkjpwlqj`bokbg#affm#bgfejmjwjufjmdqfgjfmwbwwfmgbm`f@fmwfq#elqsqlnjmfm`fqfbgzPwbwfpwqbwfdjfpavw#jm#wkfbp#sbqw#le`lmpwjwvwf`objn#wkbwobalqbwlqz`lnsbwjaofebjovqf#le/#pv`k#bp#afdbm#tjwkvpjmd#wkf#wl#sqlujgfefbwvqf#leeqln#tkj`k,!#`obpp>!dfloldj`bopfufqbo#legfojafqbwfjnslqwbmw#klogp#wkbwjmd%rvlw8#ubojdm>wlswkf#Dfqnbmlvwpjgf#lemfdlwjbwfgkjp#`bqffqpfsbqbwjlmjg>!pfbq`ktbp#`boofgwkf#elvqwkqf`qfbwjlmlwkfq#wkbmsqfufmwjlmtkjof#wkf#fgv`bwjlm/`lmmf`wjmdb``vqbwfoztfqf#avjowtbp#hjoofgbdqffnfmwpnv`k#nlqf#Gvf#wl#wkftjgwk9#233plnf#lwkfqHjmdgln#lewkf#fmwjqfebnlvp#elqwl#`lmmf`wlaif`wjufpwkf#Eqfm`ksflsof#bmgefbwvqfg!=jp#pbjg#wlpwqv`wvqboqfefqfmgvnnlpw#lewfmb#pfsbqbwf.=\t?gju#jg#Leej`jbo#tlqogtjgf-bqjb.obafowkf#sobmfwbmg#jw#tbpg!#ubovf>!ollhjmd#bwafmfej`jbobqf#jm#wkfnlmjwlqjmdqfslqwfgozwkf#nlgfqmtlqhjmd#lmbooltfg#wltkfqf#wkf#jmmlubwjuf?,b=?,gju=plvmgwqb`hpfbq`kElqnwfmg#wl#afjmsvw#jg>!lsfmjmd#leqfpwqj`wfgbglswfg#azbggqfppjmdwkfloldjbmnfwklgp#leubqjbmw#le@kqjpwjbm#ufqz#obqdfbvwlnlwjufaz#ebq#wkfqbmdf#eqlnsvqpvjw#leeloolt#wkfaqlvdkw#wljm#Fmdobmgbdqff#wkbwb``vpfg#le`lnfp#eqlnsqfufmwjmdgju#pwzof>kjp#lq#kfqwqfnfmglvpeqffgln#le`lm`fqmjmd3#2fn#2fn8Abphfwaboo,pwzof-`ppbm#fbqojfqfufm#bewfq,!#wjwof>!-`ln,jmgf{wbhjmd#wkfsjwwpavqdk`lmwfmw!=\x0e?p`qjsw=+ewvqmfg#lvwkbujmd#wkf?,psbm=\x0e\t#l``bpjlmboaf`bvpf#jwpwbqwfg#wlskzpj`booz=?,gju=\t##`qfbwfg#az@vqqfmwoz/#ad`lolq>!wbajmgf{>!gjpbpwqlvpBmbozwj`p#bopl#kbp#b=?gju#jg>!?,pwzof=\t?`boofg#elqpjmdfq#bmg-pq`#>#!,,ujlobwjlmpwkjp#sljmw`lmpwbmwozjp#ol`bwfgqf`lqgjmdpg#eqln#wkfmfgfqobmgpslqwvdv/Fp;N;};D;u;F5m4K4]4_7`gfpbqqlool`lnfmwbqjlfgv`b`j/_mpfswjfnaqfqfdjpwqbglgjqf``j/_mvaj`b`j/_msvaoj`jgbgqfpsvfpwbpqfpvowbglpjnslqwbmwfqfpfqubglpbqw/A`volpgjefqfmwfppjdvjfmwfpqfs/Vaoj`bpjwvb`j/_mnjmjpwfqjlsqjub`jgbggjqf`wlqjlelqnb`j/_mslaob`j/_msqfpjgfmwf`lmw','fmjglpb``fplqjlpwf`kmlqbwjsfqplmbofp`bwfdlq/Abfpsf`jbofpgjpslmjaofb`wvbojgbgqfefqfm`jbuboobglojgajaojlwf`bqfob`jlmfp`bofmgbqjlslo/Awj`bpbmwfqjlqfpgl`vnfmwlpmbwvqbofybnbwfqjbofpgjefqfm`jbf`lm/_nj`bwqbmpslqwfqlgq/Advfysbqwj`jsbqfm`vfmwqbmgjp`vpj/_mfpwqv`wvqbevmgb`j/_meqf`vfmwfpsfqnbmfmwfwlwbonfmwf<P<R<Z<Q<R<]=o<X<Y=n<P<R<Z<Y=n<^=l<Y<P=c=n<\\<V<Z<Y=k=n<R<]=g<]<R<W<Y<Y<R=k<Y<Q=`=a=n<R<_<R<V<R<_<X<\\<S<R=m<W<Y<^=m<Y<_<R=m<\\<U=n<Y=k<Y=l<Y<[<P<R<_=o=n=m<\\<U=n<\\<Z<T<[<Q<T<P<Y<Z<X=o<]=o<X=o=n<s<R<T=m<V<[<X<Y=m=`<^<T<X<Y<R=m<^=c<[<T<Q=o<Z<Q<R=m<^<R<Y<U<W=b<X<Y<U<S<R=l<Q<R<P<Q<R<_<R<X<Y=n<Y<U=m<^<R<T=i<S=l<\\<^<\\=n<\\<V<R<U<P<Y=m=n<R<T<P<Y<Y=n<Z<T<[<Q=`<R<X<Q<R<U<W=o=k=d<Y<S<Y=l<Y<X=k<\\=m=n<T=k<\\=m=n=`=l<\\<]<R=n<Q<R<^=g=i<S=l<\\<^<R=m<R<]<R<U<S<R=n<R<P<P<Y<Q<Y<Y=k<T=m<W<Y<Q<R<^=g<Y=o=m<W=o<_<R<V<R<W<R<Q<\\<[<\\<X=n<\\<V<R<Y=n<R<_<X<\\<S<R=k=n<T<s<R=m<W<Y=n<\\<V<T<Y<Q<R<^=g<U=m=n<R<T=n=n<\\<V<T=i=m=l<\\<[=o<M<\\<Q<V=n=h<R=l=o<P<v<R<_<X<\\<V<Q<T<_<T=m<W<R<^<\\<Q<\\=d<Y<U<Q<\\<U=n<T=m<^<R<T<P=m<^=c<[=`<W=b<]<R<U=k<\\=m=n<R=m=l<Y<X<T<v=l<R<P<Y<H<R=l=o<P=l=g<Q<V<Y=m=n<\\<W<T<S<R<T=m<V=n=g=m=c=k<P<Y=m=c=j=j<Y<Q=n=l=n=l=o<X<\\=m<\\<P=g=i=l=g<Q<V<\\<q<R<^=g<U=k<\\=m<R<^<P<Y=m=n<\\=h<T<W=`<P<P<\\=l=n<\\=m=n=l<\\<Q<P<Y=m=n<Y=n<Y<V=m=n<Q<\\=d<T=i<P<T<Q=o=n<T<P<Y<Q<T<T<P<Y=b=n<Q<R<P<Y=l<_<R=l<R<X=m<\\<P<R<P=a=n<R<P=o<V<R<Q=j<Y=m<^<R<Y<P<V<\\<V<R<U<|=l=i<T<^5i5j4F4C5e4I4]4_4K5h4]4_4K5h4E4K5h4U4K5i5o4F4D5k4K4D4]4K5i4@4K5h5f5d5i4K5h4Y5d4]4@4C5f4C4E4K5h4U4Z5d4I4Z4K5m4E4K5h5n4_5i4K5h4U4K4D4F4A5i5f5h5i5h5m4K4F5i5h4F5n5e4F4U4C5f5h4K5h4X4U4]4O4B4D4K4]4F4[5d5f4]4U5h5f5o5i4I4]5m4K5n4[5h4D4K4F4K5h5h4V4E4F4]4F5f4D4K5h5j4K4_4K5h4X5f4B5i5j4F4C5f4K5h4U4]4D4K5h5n4Y4Y4K5m5h4K5i4U5h5f5k4K4F4A4C5f4G4K5h5h5k5i4K5h4U5i5h5i5o4F4D4E5f5i5o5j5o4K5h4[5m5h5m5f4C5f5d4I4C4K4]4E4F4K4]5f4B4K5h4Y4A4E4F4_4@5f5h4K5h5d5n4F4U5j4C5i4K5i4C5f5j4E4F4Y5i5f5i4O4]4X5f5m4K5h4\\5f5j4U4]4D5f4E4D5d4K4D4E4O5h4U4K4D4K5h4_5m4]5i4X4K5o5h4F4U4K5h5e4K5h4O5d5h4K5h4_5j4E4@4K5i4U4E4K5h4Y4A5m4K5h4C5f5j5o5h5i4K4F4K5h4B4K4Y4K5h5i5h5m4O4U4Z4K4M5o4F4K4D4E4K5h4B5f4]4]4_4K4J5h4K5h5n5h4D4K5h4O4C4D5i5n4K4[4U5i4]4K4_5h5i5j4[5n4E4K5h5o4F4D4K5h4]4@5h4K4X4F4]5o4K5h5n4C5i5f4U4[5f5opAzWbdMbnf+-isd!#bow>!2s{#plojg# -dje!#bow>!wqbmpsbqfmwjmelqnbwjlmbssoj`bwjlm!#lm`oj`h>!fpwbaojpkfgbgufqwjpjmd-smd!#bow>!fmujqlmnfmwsfqelqnbm`fbssqlsqjbwf%bns8ngbpk8jnnfgjbwfoz?,pwqlmd=?,qbwkfq#wkbmwfnsfqbwvqfgfufolsnfmw`lnsfwjwjlmsob`fklogfqujpjajojwz9`lszqjdkw!=3!#kfjdkw>!fufm#wklvdkqfsob`fnfmwgfpwjmbwjlm@lqslqbwjlm?vo#`obpp>!Bppl`jbwjlmjmgjujgvbopsfqpsf`wjufpfwWjnflvw+vqo+kwws9,,nbwkfnbwj`pnbqdjm.wls9fufmwvbooz#gfp`qjswjlm*#ml.qfsfbw`loof`wjlmp-ISD\x7fwkvna\x7fsbqwj`jsbwf,kfbg=?algzeolbw9ofew8?oj#`obpp>!kvmgqfgp#le\t\tKltfufq/#`lnslpjwjlm`ofbq9alwk8`llsfqbwjlmtjwkjm#wkf#obafo#elq>!alqgfq.wls9Mft#Yfbobmgqf`lnnfmgfgsklwldqbskzjmwfqfpwjmd%ow8pvs%dw8`lmwqlufqpzMfwkfqobmgpbowfqmbwjufnb{ofmdwk>!ptjwyfqobmgGfufolsnfmwfppfmwjbooz\t\tBowklvdk#?,wf{wbqfb=wkvmgfqajqgqfsqfpfmwfg%bns8mgbpk8psf`vobwjlm`lnnvmjwjfpofdjpobwjlmfof`wqlmj`p\t\n?gju#jg>!joovpwqbwfgfmdjmffqjmdwfqqjwlqjfpbvwklqjwjfpgjpwqjavwfg5!#kfjdkw>!pbmp.pfqje8`bsbaof#le#gjpbssfbqfgjmwfqb`wjufollhjmd#elqjw#tlvog#afBedkbmjpwbmtbp#`qfbwfgNbwk-eollq+pvqqlvmgjmd`bm#bopl#aflapfqubwjlmnbjmwfmbm`ffm`lvmwfqfg?k1#`obpp>!nlqf#qf`fmwjw#kbp#affmjmubpjlm#le*-dfwWjnf+*evmgbnfmwboGfpsjwf#wkf!=?gju#jg>!jmpsjqbwjlmf{bnjmbwjlmsqfsbqbwjlmf{sobmbwjlm?jmsvw#jg>!?,b=?,psbm=ufqpjlmp#lejmpwqvnfmwpafelqf#wkf##>#$kwws9,,Gfp`qjswjlmqfobwjufoz#-pvapwqjmd+fb`k#le#wkff{sfqjnfmwpjmeovfmwjbojmwfdqbwjlmnbmz#sflsofgvf#wl#wkf#`lnajmbwjlmgl#mlw#kbufNjggof#Fbpw?mlp`qjsw=?`lszqjdkw!#sfqkbsp#wkfjmpwjwvwjlmjm#Gf`fnafqbqqbmdfnfmwnlpw#ebnlvpsfqplmbojwz`qfbwjlm#leojnjwbwjlmpf{`ovpjufozplufqfjdmwz.`lmwfmw!=\t?wg#`obpp>!vmgfqdqlvmgsbqboofo#wlgl`wqjmf#lel``vsjfg#azwfqnjmloldzQfmbjppbm`fb#mvnafq#lepvsslqw#elqf{solqbwjlmqf`ldmjwjlmsqfgf`fpplq?jnd#pq`>!,?k2#`obpp>!svaoj`bwjlmnbz#bopl#afpsf`jbojyfg?,ejfogpfw=sqldqfppjufnjoojlmp#lepwbwfp#wkbwfmelq`fnfmwbqlvmg#wkf#lmf#bmlwkfq-sbqfmwMlgfbdqj`vowvqfBowfqmbwjufqfpfbq`kfqpwltbqgp#wkfNlpw#le#wkfnbmz#lwkfq#+fpsf`jbooz?wg#tjgwk>!8tjgwk9233&jmgfsfmgfmw?k0#`obpp>!#lm`kbmdf>!*-bgg@obpp+jmwfqb`wjlmLmf#le#wkf#gbvdkwfq#leb``fpplqjfpaqbm`kfp#le\x0e\t?gju#jg>!wkf#obqdfpwgf`obqbwjlmqfdvobwjlmpJmelqnbwjlmwqbmpobwjlmgl`vnfmwbqzjm#lqgfq#wl!=\t?kfbg=\t?!#kfjdkw>!2b`qlpp#wkf#lqjfmwbwjlm*8?,p`qjsw=jnsofnfmwfg`bm#af#pffmwkfqf#tbp#bgfnlmpwqbwf`lmwbjmfq!=`lmmf`wjlmpwkf#Aqjwjpktbp#tqjwwfm"jnslqwbmw8s{8#nbqdjm.elooltfg#azbajojwz#wl#`lnsoj`bwfggvqjmd#wkf#jnnjdqbwjlmbopl#`boofg?k7#`obpp>!gjpwjm`wjlmqfsob`fg#azdlufqmnfmwpol`bwjlm#lejm#Mlufnafqtkfwkfq#wkf?,s=\t?,gju=b`rvjpjwjlm`boofg#wkf#sfqpf`vwjlmgfpjdmbwjlmxelmw.pjyf9bssfbqfg#jmjmufpwjdbwff{sfqjfm`fgnlpw#ojhfoztjgfoz#vpfggjp`vppjlmpsqfpfm`f#le#+gl`vnfmw-f{wfmpjufozJw#kbp#affmjw#glfp#mlw`lmwqbqz#wljmkbajwbmwpjnsqlufnfmwp`klobqpkjs`lmpvnswjlmjmpwqv`wjlmelq#f{bnsoflmf#lq#nlqfs{8#sbggjmdwkf#`vqqfmwb#pfqjfp#lebqf#vpvboozqlof#jm#wkfsqfujlvpoz#gfqjubwjufpfujgfm`f#lef{sfqjfm`fp`lolqp`kfnfpwbwfg#wkbw`fqwjej`bwf?,b=?,gju=\t#pfof`wfg>!kjdk#p`klloqfpslmpf#wl`lnelqwbaofbglswjlm#lewkqff#zfbqpwkf#`lvmwqzjm#Efaqvbqzpl#wkbw#wkfsflsof#tkl#sqlujgfg#az?sbqbn#mbnfbeef`wfg#azjm#wfqnp#lebssljmwnfmwJPL.;;6:.2!tbp#alqm#jmkjpwlqj`bo#qfdbqgfg#bpnfbpvqfnfmwjp#abpfg#lm#bmg#lwkfq#9#evm`wjlm+pjdmjej`bmw`fofaqbwjlmwqbmpnjwwfg,ip,irvfqz-jp#hmltm#bpwkflqfwj`bo#wbajmgf{>!jw#`lvog#af?mlp`qjsw=\tkbujmd#affm\x0e\t?kfbg=\x0e\t?#%rvlw8Wkf#`lnsjobwjlmkf#kbg#affmsqlgv`fg#azskjolplskfq`lmpwqv`wfgjmwfmgfg#wlbnlmd#lwkfq`lnsbqfg#wlwl#pbz#wkbwFmdjmffqjmdb#gjeefqfmwqfefqqfg#wlgjeefqfm`fpafojfe#wkbwsklwldqbskpjgfmwjezjmdKjpwlqz#le#Qfsvaoj`#lemf`fppbqjozsqlabajojwzwf`kmj`boozofbujmd#wkfpsf`wb`vobqeqb`wjlm#lefof`wqj`jwzkfbg#le#wkfqfpwbvqbmwpsbqwmfqpkjsfnskbpjp#lmnlpw#qf`fmwpkbqf#tjwk#pbzjmd#wkbwejoofg#tjwkgfpjdmfg#wljw#jp#lewfm!=?,jeqbnf=bp#elooltp9nfqdfg#tjwkwkqlvdk#wkf`lnnfq`jbo#sljmwfg#lvwlsslqwvmjwzujft#le#wkfqfrvjqfnfmwgjujpjlm#lesqldqbnnjmdkf#qf`fjufgpfwJmwfqubo!=?,psbm=?,jm#Mft#Zlqhbggjwjlmbo#`lnsqfppjlm\t\t?gju#jg>!jm`lqslqbwf8?,p`qjsw=?bwwb`kFufmwaf`bnf#wkf#!#wbqdfw>!\\`bqqjfg#lvwPlnf#le#wkfp`jfm`f#bmgwkf#wjnf#le@lmwbjmfq!=nbjmwbjmjmd@kqjpwlskfqNv`k#le#wkftqjwjmdp#le!#kfjdkw>!1pjyf#le#wkfufqpjlm#le#nj{wvqf#le#afwtffm#wkfF{bnsofp#lefgv`bwjlmbo`lnsfwjwjuf#lmpvanjw>!gjqf`wlq#legjpwjm`wjuf,GWG#[KWNO#qfobwjmd#wlwfmgfm`z#wlsqlujm`f#letkj`k#tlvoggfpsjwf#wkfp`jfmwjej`#ofdjpobwvqf-jmmfqKWNO#boofdbwjlmpBdqj`vowvqftbp#vpfg#jmbssqlb`k#wljmwfoojdfmwzfbqp#obwfq/pbmp.pfqjegfwfqnjmjmdSfqelqnbm`fbssfbqbm`fp/#tkj`k#jp#elvmgbwjlmpbaaqfujbwfgkjdkfq#wkbmp#eqln#wkf#jmgjujgvbo#`lnslpfg#lepvsslpfg#wl`objnp#wkbwbwwqjavwjlmelmw.pjyf92fofnfmwp#leKjpwlqj`bo#kjp#aqlwkfqbw#wkf#wjnfbmmjufqpbqzdlufqmfg#azqfobwfg#wl#vowjnbwfoz#jmmlubwjlmpjw#jp#pwjoo`bm#lmoz#afgfejmjwjlmpwlDNWPwqjmdB#mvnafq#lejnd#`obpp>!Fufmwvbooz/tbp#`kbmdfgl``vqqfg#jmmfjdkalqjmdgjpwjmdvjpktkfm#kf#tbpjmwqlgv`jmdwfqqfpwqjboNbmz#le#wkfbqdvfp#wkbwbm#Bnfqj`bm`lmrvfpw#letjgfpsqfbg#tfqf#hjoofgp`qffm#bmg#Jm#lqgfq#wlf{sf`wfg#wlgfp`fmgbmwpbqf#ol`bwfgofdjpobwjufdfmfqbwjlmp#ab`hdqlvmgnlpw#sflsofzfbqp#bewfqwkfqf#jp#mlwkf#kjdkfpweqfrvfmwoz#wkfz#gl#mlwbqdvfg#wkbwpkltfg#wkbwsqfglnjmbmwwkfloldj`boaz#wkf#wjnf`lmpjgfqjmdpklqw.ojufg?,psbm=?,b=`bm#af#vpfgufqz#ojwwoflmf#le#wkf#kbg#boqfbgzjmwfqsqfwfg`lnnvmj`bwfefbwvqfp#ledlufqmnfmw/?,mlp`qjsw=fmwfqfg#wkf!#kfjdkw>!0Jmgfsfmgfmwslsvobwjlmpobqdf.p`bof-#Bowklvdk#vpfg#jm#wkfgfpwqv`wjlmslppjajojwzpwbqwjmd#jmwtl#lq#nlqff{sqfppjlmppvalqgjmbwfobqdfq#wkbmkjpwlqz#bmg?,lswjlm=\x0e\t@lmwjmfmwbofojnjmbwjmdtjoo#mlw#afsqb`wj`f#lejm#eqlmw#lepjwf#le#wkffmpvqf#wkbwwl#`qfbwf#bnjppjppjssjslwfmwjboozlvwpwbmgjmdafwwfq#wkbmtkbw#jp#mltpjwvbwfg#jmnfwb#mbnf>!WqbgjwjlmbopvddfpwjlmpWqbmpobwjlmwkf#elqn#lebwnlpskfqj`jgfloldj`bofmwfqsqjpfp`bo`vobwjmdfbpw#le#wkfqfnmbmwp#lesovdjmpsbdf,jmgf{-sks<qfnbjmfg#jmwqbmpelqnfgKf#tbp#bopltbp#boqfbgzpwbwjpwj`bojm#ebulq#leNjmjpwqz#lenlufnfmw#leelqnvobwjlmjp#qfrvjqfg?ojmh#qfo>!Wkjp#jp#wkf#?b#kqfe>!,slsvobqjyfgjmuloufg#jmbqf#vpfg#wlbmg#pfufqbonbgf#az#wkfpffnp#wl#afojhfoz#wkbwSbofpwjmjbmmbnfg#bewfqjw#kbg#affmnlpw#`lnnlmwl#qfefq#wlavw#wkjp#jp`lmpf`vwjufwfnslqbqjozJm#dfmfqbo/`lmufmwjlmpwbhfp#sob`fpvagjujpjlmwfqqjwlqjbolsfqbwjlmbosfqnbmfmwoztbp#obqdfozlvwaqfbh#lejm#wkf#sbpwelooltjmd#b#{nomp9ld>!=?b#`obpp>!`obpp>!wf{w@lmufqpjlm#nbz#af#vpfgnbmveb`wvqfbewfq#afjmd`ofbqej{!=\trvfpwjlm#letbp#fof`wfgwl#af`lnf#baf`bvpf#le#plnf#sflsofjmpsjqfg#azpv``fppevo#b#wjnf#tkfmnlqf#`lnnlmbnlmdpw#wkfbm#leej`jbotjgwk9233&8wf`kmloldz/tbp#bglswfgwl#hffs#wkfpfwwofnfmwpojuf#ajqwkpjmgf{-kwno!@lmmf`wj`vwbppjdmfg#wl%bns8wjnfp8b``lvmw#elqbojdm>qjdkwwkf#`lnsbmzbotbzp#affmqfwvqmfg#wljmuloufnfmwAf`bvpf#wkfwkjp#sfqjlg!#mbnf>!r!#`lmejmfg#wlb#qfpvow#leubovf>!!#,=jp#b`wvboozFmujqlmnfmw\x0e\t?,kfbg=\x0e\t@lmufqpfoz/=\t?gju#jg>!3!#tjgwk>!2jp#sqlabaozkbuf#af`lnf`lmwqloojmdwkf#sqlaofn`jwjyfmp#leslojwj`jbmpqfb`kfg#wkfbp#fbqoz#bp9mlmf8#lufq?wbaof#`fooubojgjwz#legjqf`woz#wllmnlvpfgltmtkfqf#jw#jptkfm#jw#tbpnfnafqp#le#qfobwjlm#wlb``lnnlgbwfbolmd#tjwk#Jm#wkf#obwfwkf#Fmdojpkgfoj`jlvp!=wkjp#jp#mlwwkf#sqfpfmwje#wkfz#bqfbmg#ejmboozb#nbwwfq#le\x0e\t\n?,gju=\x0e\t\x0e\t?,p`qjsw=ebpwfq#wkbmnbilqjwz#lebewfq#tkj`k`lnsbqbwjufwl#nbjmwbjmjnsqluf#wkfbtbqgfg#wkffq!#`obpp>!eqbnfalqgfqqfpwlqbwjlmjm#wkf#pbnfbmbozpjp#lewkfjq#ejqpwGvqjmd#wkf#`lmwjmfmwbopfrvfm`f#leevm`wjlm+*xelmw.pjyf9#tlqh#lm#wkf?,p`qjsw=\t?afdjmp#tjwkibubp`qjsw9`lmpwjwvfmwtbp#elvmgfgfrvjojaqjvnbppvnf#wkbwjp#djufm#azmffgp#wl#af`llqgjmbwfpwkf#ubqjlvpbqf#sbqw#lelmoz#jm#wkfpf`wjlmp#lejp#b#`lnnlmwkflqjfp#legjp`lufqjfpbppl`jbwjlmfgdf#le#wkfpwqfmdwk#leslpjwjlm#jmsqfpfmw.gbzvmjufqpboozwl#elqn#wkfavw#jmpwfbg`lqslqbwjlmbwwb`kfg#wljp#`lnnlmozqfbplmp#elq#%rvlw8wkf#`bm#af#nbgftbp#baof#wltkj`k#nfbmpavw#gjg#mlwlmNlvpfLufqbp#slppjaoflsfqbwfg#az`lnjmd#eqlnwkf#sqjnbqzbggjwjlm#leelq#pfufqbowqbmpefqqfgb#sfqjlg#lebqf#baof#wlkltfufq/#jwpklvog#kbufnv`k#obqdfq\t\n?,p`qjsw=bglswfg#wkfsqlsfqwz#legjqf`wfg#azfeef`wjufoztbp#aqlvdkw`kjogqfm#leSqldqbnnjmdolmdfq#wkbmnbmvp`qjswptbq#bdbjmpwaz#nfbmp#lebmg#nlpw#lepjnjobq#wl#sqlsqjfwbqzlqjdjmbwjmdsqfpwjdjlvpdqbnnbwj`bof{sfqjfm`f-wl#nbhf#wkfJw#tbp#bopljp#elvmg#jm`lnsfwjwlqpjm#wkf#V-P-qfsob`f#wkfaqlvdkw#wkf`bo`vobwjlmeboo#le#wkfwkf#dfmfqbosqb`wj`boozjm#klmlq#leqfofbpfg#jmqfpjgfmwjbobmg#plnf#lehjmd#le#wkfqfb`wjlm#wl2pw#Fbqo#le`vowvqf#bmgsqjm`jsbooz?,wjwof=\t##wkfz#`bm#afab`h#wl#wkfplnf#le#kjpf{slpvqf#wlbqf#pjnjobqelqn#le#wkfbggEbulqjwf`jwjyfmpkjssbqw#jm#wkfsflsof#tjwkjm#sqb`wj`fwl#`lmwjmvf%bns8njmvp8bssqlufg#az#wkf#ejqpw#booltfg#wkfbmg#elq#wkfevm`wjlmjmdsobzjmd#wkfplovwjlm#wlkfjdkw>!3!#jm#kjp#allhnlqf#wkbm#belooltp#wkf`qfbwfg#wkfsqfpfm`f#jm%maps8?,wg=mbwjlmbojpwwkf#jgfb#leb#`kbqb`wfqtfqf#elq`fg#`obpp>!awmgbzp#le#wkfefbwvqfg#jmpkltjmd#wkfjmwfqfpw#jmjm#sob`f#lewvqm#le#wkfwkf#kfbg#leOlqg#le#wkfslojwj`boozkbp#jwp#ltmFgv`bwjlmbobssqlubo#leplnf#le#wkffb`k#lwkfq/afkbujlq#lebmg#af`bvpfbmg#bmlwkfqbssfbqfg#lmqf`lqgfg#jmaob`h%rvlw8nbz#jm`ovgfwkf#tlqog$p`bm#ofbg#wlqfefqp#wl#balqgfq>!3!#dlufqmnfmw#tjmmjmd#wkfqfpvowfg#jm#tkjof#wkf#Tbpkjmdwlm/wkf#pvaif`w`jwz#jm#wkf=?,gju=\x0e\t\n\nqfeof`w#wkfwl#`lnsofwfaf`bnf#nlqfqbgjlb`wjufqfif`wfg#aztjwklvw#bmzkjp#ebwkfq/tkj`k#`lvog`lsz#le#wkfwl#jmgj`bwfb#slojwj`bob``lvmwp#le`lmpwjwvwfptlqhfg#tjwkfq?,b=?,oj=le#kjp#ojefb``lnsbmjfg`ojfmwTjgwksqfufmw#wkfOfdjpobwjufgjeefqfmwozwldfwkfq#jmkbp#pfufqboelq#bmlwkfqwf{w#le#wkfelvmgfg#wkff#tjwk#wkf#jp#vpfg#elq`kbmdfg#wkfvpvbooz#wkfsob`f#tkfqftkfqfbp#wkf=#?b#kqfe>!!=?b#kqfe>!wkfnpfoufp/bowklvdk#kfwkbw#`bm#afwqbgjwjlmboqlof#le#wkfbp#b#qfpvowqfnluf@kjoggfpjdmfg#aztfpw#le#wkfPlnf#sflsofsqlgv`wjlm/pjgf#le#wkfmftpofwwfqpvpfg#az#wkfgltm#wl#wkfb``fswfg#azojuf#jm#wkfbwwfnswp#wllvwpjgf#wkfeqfrvfm`jfpKltfufq/#jmsqldqbnnfqpbw#ofbpw#jmbssql{jnbwfbowklvdk#jwtbp#sbqw#lebmg#ubqjlvpDlufqmlq#lewkf#bqwj`ofwvqmfg#jmwl=?b#kqfe>!,wkf#f`lmlnzjp#wkf#nlpwnlpw#tjgfoztlvog#obwfqbmg#sfqkbspqjpf#wl#wkfl``vqp#tkfmvmgfq#tkj`k`lmgjwjlmp-wkf#tfpwfqmwkflqz#wkbwjp#sqlgv`fgwkf#`jwz#lejm#tkj`k#kfpffm#jm#wkfwkf#`fmwqboavjogjmd#lenbmz#le#kjpbqfb#le#wkfjp#wkf#lmoznlpw#le#wkfnbmz#le#wkfwkf#TfpwfqmWkfqf#jp#mlf{wfmgfg#wlPwbwjpwj`bo`lopsbm>1#\x7fpklqw#pwlqzslppjaof#wlwlsloldj`bo`qjwj`bo#leqfslqwfg#wlb#@kqjpwjbmgf`jpjlm#wljp#frvbo#wlsqlaofnp#leWkjp#`bm#afnfq`kbmgjpfelq#nlpw#leml#fujgfm`ffgjwjlmp#lefofnfmwp#jm%rvlw8-#Wkf`ln,jnbdfp,tkj`k#nbhfpwkf#sql`fppqfnbjmp#wkfojwfqbwvqf/jp#b#nfnafqwkf#slsvobqwkf#bm`jfmwsqlaofnp#jmwjnf#le#wkfgfefbwfg#azalgz#le#wkfb#eft#zfbqpnv`k#le#wkfwkf#tlqh#le@bojelqmjb/pfqufg#bp#bdlufqmnfmw-`lm`fswp#lenlufnfmw#jm\n\n?gju#jg>!jw!#ubovf>!obmdvbdf#lebp#wkfz#bqfsqlgv`fg#jmjp#wkbw#wkff{sobjm#wkfgju=?,gju=\tKltfufq#wkfofbg#wl#wkf\n?b#kqfe>!,tbp#dqbmwfgsflsof#kbuf`lmwjmvbooztbp#pffm#bpbmg#qfobwfgwkf#qlof#lesqlslpfg#azle#wkf#afpwfb`k#lwkfq-@lmpwbmwjmfsflsof#eqlngjbof`wp#lewl#qfujpjlmtbp#qfmbnfgb#plvq`f#lewkf#jmjwjboobvm`kfg#jmsqlujgf#wkfwl#wkf#tfpwtkfqf#wkfqfbmg#pjnjobqafwtffm#wtljp#bopl#wkfFmdojpk#bmg`lmgjwjlmp/wkbw#jw#tbpfmwjwofg#wlwkfnpfoufp-rvbmwjwz#leqbmpsbqfm`zwkf#pbnf#bpwl#iljm#wkf`lvmwqz#bmgwkjp#jp#wkfWkjp#ofg#wlb#pwbwfnfmw`lmwqbpw#wlobpwJmgf{Lewkqlvdk#kjpjp#gfpjdmfgwkf#wfqn#jpjp#sqlujgfgsqlwf`w#wkfmd?,b=?,oj=Wkf#`vqqfmwwkf#pjwf#lepvapwbmwjbof{sfqjfm`f/jm#wkf#Tfpwwkfz#pklvogpolufm(ajmb`lnfmwbqjlpvmjufqpjgbg`lmgj`jlmfpb`wjujgbgfpf{sfqjfm`jbwf`mlold/Absqlgv``j/_msvmwvb`j/_mbsoj`b`j/_m`lmwqbpf/]b`bwfdlq/Abpqfdjpwqbqpfsqlefpjlmbowqbwbnjfmwlqfd/Apwqbwfpf`qfwbq/Absqjm`jsbofpsqlwf``j/_mjnslqwbmwfpjnslqwbm`jbslpjajojgbgjmwfqfpbmwf`qf`jnjfmwlmf`fpjgbgfppvp`qjajqpfbpl`jb`j/_mgjpslmjaofpfubovb`j/_mfpwvgjbmwfpqfpslmpbaofqfplov`j/_mdvbgbobibqbqfdjpwqbglplslqwvmjgbg`lnfq`jbofpelwldqbe/Abbvwlqjgbgfpjmdfmjfq/Abwfofujpj/_m`lnsfwfm`jblsfqb`jlmfpfpwbaof`jglpjnsofnfmwfb`wvbonfmwfmbufdb`j/_m`lmelqnjgbgojmf.kfjdkw9elmw.ebnjoz9!#9#!kwws9,,bssoj`bwjlmpojmh!#kqfe>!psf`jej`booz,,?"X@GBWBX\tLqdbmjybwjlmgjpwqjavwjlm3s{8#kfjdkw9qfobwjlmpkjsgfuj`f.tjgwk?gju#`obpp>!?obafo#elq>!qfdjpwqbwjlm?,mlp`qjsw=\t,jmgf{-kwno!tjmglt-lsfm+#"jnslqwbmw8bssoj`bwjlm,jmgfsfmgfm`f,,ttt-dlldoflqdbmjybwjlmbvwl`lnsofwfqfrvjqfnfmwp`lmpfqubwjuf?elqn#mbnf>!jmwfoof`wvbonbqdjm.ofew92;wk#`fmwvqzbm#jnslqwbmwjmpwjwvwjlmpbaaqfujbwjlm?jnd#`obpp>!lqdbmjpbwjlm`jujojybwjlm2:wk#`fmwvqzbq`kjwf`wvqfjm`lqslqbwfg13wk#`fmwvqz.`lmwbjmfq!=nlpw#mlwbaoz,=?,b=?,gju=mlwjej`bwjlm$vmgfejmfg$*Evqwkfqnlqf/afojfuf#wkbwjmmfqKWNO#>#sqjlq#wl#wkfgqbnbwj`boozqfefqqjmd#wlmfdlwjbwjlmpkfbgrvbqwfqpPlvwk#Beqj`bvmpv``fppevoSfmmpzoubmjbBp#b#qfpvow/?kwno#obmd>!%ow8,pvs%dw8gfbojmd#tjwkskjobgfoskjbkjpwlqj`booz*8?,p`qjsw=\tsbggjmd.wls9f{sfqjnfmwbodfwBwwqjavwfjmpwqv`wjlmpwf`kmloldjfpsbqw#le#wkf#>evm`wjlm+*xpvap`qjswjlmo-gwg!=\x0e\t?kwdfldqbskj`bo@lmpwjwvwjlm$/#evm`wjlm+pvsslqwfg#azbdqj`vowvqbo`lmpwqv`wjlmsvaoj`bwjlmpelmw.pjyf9#2b#ubqjfwz#le?gju#pwzof>!Fm`z`olsfgjbjeqbnf#pq`>!gfnlmpwqbwfgb``lnsojpkfgvmjufqpjwjfpGfnldqbskj`p*8?,p`qjsw=?gfgj`bwfg#wlhmltofgdf#lepbwjpeb`wjlmsbqwj`vobqoz?,gju=?,gju=Fmdojpk#+VP*bssfmg@kjog+wqbmpnjppjlmp-#Kltfufq/#jmwfoojdfm`f!#wbajmgf{>!eolbw9qjdkw8@lnnlmtfbowkqbmdjmd#eqlnjm#tkj`k#wkfbw#ofbpw#lmfqfsqlgv`wjlmfm`z`olsfgjb8elmw.pjyf92ivqjpgj`wjlmbw#wkbw#wjnf!=?b#`obpp>!Jm#bggjwjlm/gfp`qjswjlm(`lmufqpbwjlm`lmwb`w#tjwkjp#dfmfqboozq!#`lmwfmw>!qfsqfpfmwjmd%ow8nbwk%dw8sqfpfmwbwjlml``bpjlmbooz?jnd#tjgwk>!mbujdbwjlm!=`lnsfmpbwjlm`kbnsjlmpkjsnfgjb>!boo!#ujlobwjlm#leqfefqfm`f#wlqfwvqm#wqvf8Pwqj`w,,FM!#wqbmpb`wjlmpjmwfqufmwjlmufqjej`bwjlmJmelqnbwjlm#gjeej`vowjfp@kbnsjlmpkjs`bsbajojwjfp?"Xfmgje^..=~\t?,p`qjsw=\t@kqjpwjbmjwzelq#f{bnsof/Sqlefppjlmboqfpwqj`wjlmppvddfpw#wkbwtbp#qfofbpfg+pv`k#bp#wkfqfnluf@obpp+vmfnsolznfmwwkf#Bnfqj`bmpwqv`wvqf#le,jmgf{-kwno#svaojpkfg#jmpsbm#`obpp>!!=?b#kqfe>!,jmwqlgv`wjlmafolmdjmd#wl`objnfg#wkbw`lmpfrvfm`fp?nfwb#mbnf>!Dvjgf#wl#wkflufqtkfonjmdbdbjmpw#wkf#`lm`fmwqbwfg/\t-mlmwlv`k#lapfqubwjlmp?,b=\t?,gju=\te#+gl`vnfmw-alqgfq9#2s{#xelmw.pjyf92wqfbwnfmw#le3!#kfjdkw>!2nlgjej`bwjlmJmgfsfmgfm`fgjujgfg#jmwldqfbwfq#wkbmb`kjfufnfmwpfpwbaojpkjmdIbubP`qjsw!#mfufqwkfofpppjdmjej`bm`fAqlbg`bpwjmd=%maps8?,wg=`lmwbjmfq!=\tpv`k#bp#wkf#jmeovfm`f#leb#sbqwj`vobqpq`>$kwws9,,mbujdbwjlm!#kboe#le#wkf#pvapwbmwjbo#%maps8?,gju=bgubmwbdf#legjp`lufqz#leevmgbnfmwbo#nfwqlslojwbmwkf#lsslpjwf!#{no9obmd>!gfojafqbwfozbojdm>`fmwfqfulovwjlm#lesqfpfqubwjlmjnsqlufnfmwpafdjmmjmd#jmIfpvp#@kqjpwSvaoj`bwjlmpgjpbdqffnfmwwf{w.bojdm9q/#evm`wjlm+*pjnjobqjwjfpalgz=?,kwno=jp#`vqqfmwozboskbafwj`bojp#plnfwjnfpwzsf>!jnbdf,nbmz#le#wkf#eolt9kjggfm8bubjobaof#jmgfp`qjaf#wkff{jpwfm`f#leboo#lufq#wkfwkf#Jmwfqmfw\n?vo#`obpp>!jmpwboobwjlmmfjdkalqkllgbqnfg#elq`fpqfgv`jmd#wkf`lmwjmvfp#wlMlmfwkfofpp/wfnsfqbwvqfp\t\n\n?b#kqfe>!`olpf#wl#wkff{bnsofp#le#jp#balvw#wkf+pff#afolt*-!#jg>!pfbq`ksqlefppjlmbojp#bubjobaofwkf#leej`jbo\n\n?,p`qjsw=\t\t\n\n?gju#jg>!b``fofqbwjlmwkqlvdk#wkf#Kboo#le#Ebnfgfp`qjswjlmpwqbmpobwjlmpjmwfqefqfm`f#wzsf>$wf{w,qf`fmw#zfbqpjm#wkf#tlqogufqz#slsvobqxab`hdqlvmg9wqbgjwjlmbo#plnf#le#wkf#`lmmf`wfg#wlf{soljwbwjlmfnfqdfm`f#le`lmpwjwvwjlmB#Kjpwlqz#lepjdmjej`bmw#nbmveb`wvqfgf{sf`wbwjlmp=?mlp`qjsw=?`bm#af#elvmgaf`bvpf#wkf#kbp#mlw#affmmfjdkalvqjmdtjwklvw#wkf#bggfg#wl#wkf\n?oj#`obpp>!jmpwqvnfmwboPlujfw#Vmjlmb`hmltofgdfgtkj`k#`bm#afmbnf#elq#wkfbwwfmwjlm#wlbwwfnswp#wl#gfufolsnfmwpJm#eb`w/#wkf?oj#`obpp>!bjnsoj`bwjlmppvjwbaof#elqnv`k#le#wkf#`lolmjybwjlmsqfpjgfmwjbo`bm`foAvaaof#Jmelqnbwjlmnlpw#le#wkf#jp#gfp`qjafgqfpw#le#wkf#nlqf#lq#ofppjm#PfswfnafqJmwfoojdfm`fpq`>!kwws9,,s{8#kfjdkw9#bubjobaof#wlnbmveb`wvqfqkvnbm#qjdkwpojmh#kqfe>!,bubjobajojwzsqlslqwjlmbolvwpjgf#wkf#bpwqlmlnj`bokvnbm#afjmdpmbnf#le#wkf#bqf#elvmg#jmbqf#abpfg#lmpnboofq#wkbmb#sfqplm#tklf{sbmpjlm#lebqdvjmd#wkbwmlt#hmltm#bpJm#wkf#fbqozjmwfqnfgjbwfgfqjufg#eqlnP`bmgjmbujbm?,b=?,gju=\x0e\t`lmpjgfq#wkfbm#fpwjnbwfgwkf#Mbwjlmbo?gju#jg>!sbdqfpvowjmd#jm`lnnjppjlmfgbmboldlvp#wlbqf#qfrvjqfg,vo=\t?,gju=\ttbp#abpfg#lmbmg#af`bnf#b%maps8%maps8w!#ubovf>!!#tbp#`bswvqfgml#nlqf#wkbmqfpsf`wjufoz`lmwjmvf#wl#=\x0e\t?kfbg=\x0e\t?tfqf#`qfbwfgnlqf#dfmfqbojmelqnbwjlm#vpfg#elq#wkfjmgfsfmgfmw#wkf#Jnsfqjbo`lnslmfmw#lewl#wkf#mlqwkjm`ovgf#wkf#@lmpwqv`wjlmpjgf#le#wkf#tlvog#mlw#afelq#jmpwbm`fjmufmwjlm#lenlqf#`lnsof{`loof`wjufozab`hdqlvmg9#wf{w.bojdm9#jwp#lqjdjmbojmwl#b``lvmwwkjp#sql`fppbm#f{wfmpjufkltfufq/#wkfwkfz#bqf#mlwqfif`wfg#wkf`qjwj`jpn#legvqjmd#tkj`ksqlabaoz#wkfwkjp#bqwj`of+evm`wjlm+*xJw#pklvog#afbm#bdqffnfmwb``jgfmwboozgjeefqp#eqlnBq`kjwf`wvqfafwwfq#hmltmbqqbmdfnfmwpjmeovfm`f#lmbwwfmgfg#wkfjgfmwj`bo#wlplvwk#le#wkfsbpp#wkqlvdk{no!#wjwof>!tfjdkw9alog8`qfbwjmd#wkfgjpsobz9mlmfqfsob`fg#wkf?jnd#pq`>!,jkwwsp9,,ttt-Tlqog#Tbq#JJwfpwjnlmjbopelvmg#jm#wkfqfrvjqfg#wl#bmg#wkbw#wkfafwtffm#wkf#tbp#gfpjdmfg`lmpjpwp#le#`lmpjgfqbaozsvaojpkfg#azwkf#obmdvbdf@lmpfqubwjlm`lmpjpwfg#leqfefq#wl#wkfab`h#wl#wkf#`pp!#nfgjb>!Sflsof#eqln#bubjobaof#lmsqlufg#wl#afpvddfpwjlmp!tbp#hmltm#bpubqjfwjfp#leojhfoz#wl#af`lnsqjpfg#lepvsslqw#wkf#kbmgp#le#wkf`lvsofg#tjwk`lmmf`w#bmg#alqgfq9mlmf8sfqelqnbm`fpafelqf#afjmdobwfq#af`bnf`bo`vobwjlmplewfm#`boofgqfpjgfmwp#lenfbmjmd#wkbw=?oj#`obpp>!fujgfm`f#elqf{sobmbwjlmpfmujqlmnfmwp!=?,b=?,gju=tkj`k#booltpJmwqlgv`wjlmgfufolsfg#azb#tjgf#qbmdflm#afkboe#leubojdm>!wls!sqjm`jsof#lebw#wkf#wjnf/?,mlp`qjsw=\x0epbjg#wl#kbufjm#wkf#ejqpwtkjof#lwkfqpkzslwkfwj`boskjolplskfqpsltfq#le#wkf`lmwbjmfg#jmsfqelqnfg#azjmbajojwz#wltfqf#tqjwwfmpsbm#pwzof>!jmsvw#mbnf>!wkf#rvfpwjlmjmwfmgfg#elqqfif`wjlm#lejnsojfp#wkbwjmufmwfg#wkfwkf#pwbmgbqgtbp#sqlabaozojmh#afwtffmsqlefpplq#lejmwfqb`wjlmp`kbmdjmd#wkfJmgjbm#L`fbm#`obpp>!obpwtlqhjmd#tjwk$kwws9,,ttt-zfbqp#afelqfWkjp#tbp#wkfqf`qfbwjlmbofmwfqjmd#wkfnfbpvqfnfmwpbm#f{wqfnfozubovf#le#wkfpwbqw#le#wkf\t?,p`qjsw=\t\tbm#feelqw#wljm`qfbpf#wkfwl#wkf#plvwkpsb`jmd>!3!=pveej`jfmwozwkf#Fvqlsfbm`lmufqwfg#wl`ofbqWjnflvwgjg#mlw#kbuf`lmpfrvfmwozelq#wkf#mf{wf{wfmpjlm#lef`lmlnj`#bmgbowklvdk#wkfbqf#sqlgv`fgbmg#tjwk#wkfjmpveej`jfmwdjufm#az#wkfpwbwjmd#wkbwf{sfmgjwvqfp?,psbm=?,b=\twklvdkw#wkbwlm#wkf#abpjp`foosbggjmd>jnbdf#le#wkfqfwvqmjmd#wljmelqnbwjlm/pfsbqbwfg#azbppbppjmbwfgp!#`lmwfmw>!bvwklqjwz#lemlqwktfpwfqm?,gju=\t?gju#!=?,gju=\x0e\t##`lmpvowbwjlm`lnnvmjwz#lewkf#mbwjlmbojw#pklvog#afsbqwj`jsbmwp#bojdm>!ofewwkf#dqfbwfpwpfof`wjlm#lepvsfqmbwvqbogfsfmgfmw#lmjp#nfmwjlmfgbooltjmd#wkftbp#jmufmwfgb``lnsbmzjmdkjp#sfqplmbobubjobaof#bwpwvgz#le#wkflm#wkf#lwkfqf{f`vwjlm#leKvnbm#Qjdkwpwfqnp#le#wkfbppl`jbwjlmpqfpfbq`k#bmgpv``ffgfg#azgfefbwfg#wkfbmg#eqln#wkfavw#wkfz#bqf`lnnbmgfq#lepwbwf#le#wkfzfbqp#le#bdfwkf#pwvgz#le?vo#`obpp>!psob`f#jm#wkftkfqf#kf#tbp?oj#`obpp>!ewkfqf#bqf#mltkj`k#af`bnfkf#svaojpkfgf{sqfppfg#jmwl#tkj`k#wkf`lnnjppjlmfqelmw.tfjdkw9wfqqjwlqz#lef{wfmpjlmp!=Qlnbm#Fnsjqffrvbo#wl#wkfJm#`lmwqbpw/kltfufq/#bmgjp#wzsj`boozbmg#kjp#tjef+bopl#`boofg=?vo#`obpp>!feef`wjufoz#fuloufg#jmwlpffn#wl#kbuftkj`k#jp#wkfwkfqf#tbp#mlbm#f{`foofmwboo#le#wkfpfgfp`qjafg#azJm#sqb`wj`f/aqlbg`bpwjmd`kbqdfg#tjwkqfeof`wfg#jmpvaif`wfg#wlnjojwbqz#bmgwl#wkf#sljmwf`lmlnj`boozpfwWbqdfwjmdbqf#b`wvboozuj`wlqz#lufq+*8?,p`qjsw=`lmwjmvlvpozqfrvjqfg#elqfulovwjlmbqzbm#feef`wjufmlqwk#le#wkf/#tkj`k#tbp#eqlmw#le#wkflq#lwkfqtjpfplnf#elqn#lekbg#mlw#affmdfmfqbwfg#azjmelqnbwjlm-sfqnjwwfg#wljm`ovgfp#wkfgfufolsnfmw/fmwfqfg#jmwlwkf#sqfujlvp`lmpjpwfmwozbqf#hmltm#bpwkf#ejfog#lewkjp#wzsf#ledjufm#wl#wkfwkf#wjwof#le`lmwbjmp#wkfjmpwbm`fp#lejm#wkf#mlqwkgvf#wl#wkfjqbqf#gfpjdmfg`lqslqbwjlmptbp#wkbw#wkflmf#le#wkfpfnlqf#slsvobqpv``ffgfg#jmpvsslqw#eqlnjm#gjeefqfmwglnjmbwfg#azgfpjdmfg#elqltmfqpkjs#lebmg#slppjaozpwbmgbqgjyfgqfpslmpfWf{wtbp#jmwfmgfgqf`fjufg#wkfbppvnfg#wkbwbqfbp#le#wkfsqjnbqjoz#jmwkf#abpjp#lejm#wkf#pfmpfb``lvmwp#elqgfpwqlzfg#azbw#ofbpw#wtltbp#gf`obqfg`lvog#mlw#afPf`qfwbqz#lebssfbq#wl#afnbqdjm.wls92,]_p(\x7f_p(\',df*xwkqlt#f~8wkf#pwbqw#lewtl#pfsbqbwfobmdvbdf#bmgtkl#kbg#affmlsfqbwjlm#legfbwk#le#wkfqfbo#mvnafqp\n?ojmh#qfo>!sqlujgfg#wkfwkf#pwlqz#le`lnsfwjwjlmpfmdojpk#+VH*fmdojpk#+VP*<p<R<Q<_<R<W<M=l<S=m<V<T=m=l<S=m<V<T=m=l<S=m<V<R5h4U4]4D5f4E\nAO\x05Gx\bTA\nzk\vBl\bQ\x7f\bTA\nzk\vUm\bQ\x7f\bTA\nzk\npe\x05u|\ti@\tcT\bVV\n\\}\nxS\tVp\x05tS\x05k`\t[X\t[X\vHR\bPv\bTW\bUe\n\x7fa\bQp\v_W\vWs\nxS\vAz\n_y\x04Khjmelqnb`j/_mkfqqbnjfmwbpfof`wq/_mj`lgfp`qjs`j/_m`obpjej`bglp`lml`jnjfmwlsvaoj`b`j/_mqfob`jlmbgbpjmelqn/Mwj`bqfob`jlmbglpgfsbqwbnfmwlwqbabibglqfpgjqf`wbnfmwfbzvmwbnjfmwlnfq`bglOjaqf`lmw/M`wfmlpkbajwb`jlmfp`vnsojnjfmwlqfpwbvqbmwfpgjpslpj`j/_m`lmpf`vfm`jbfof`wq/_mj`bbsoj`b`jlmfpgfp`lmf`wbgljmpwbob`j/_mqfbojyb`j/_mvwjojyb`j/_mfm`j`olsfgjbfmefqnfgbgfpjmpwqvnfmwlpf{sfqjfm`jbpjmpwjwv`j/_msbqwj`vobqfppva`bwfdlqjb=n<R<W=`<V<R<L<R=m=m<T<T=l<\\<]<R=n=g<]<R<W=`=d<Y<S=l<R=m=n<R<P<R<Z<Y=n<Y<X=l=o<_<T=i=m<W=o=k<\\<Y=m<Y<U=k<\\=m<^=m<Y<_<X<\\<L<R=m=m<T=c<p<R=m<V<^<Y<X=l=o<_<T<Y<_<R=l<R<X<\\<^<R<S=l<R=m<X<\\<Q<Q=g=i<X<R<W<Z<Q=g<T<P<Y<Q<Q<R<p<R=m<V<^=g=l=o<]<W<Y<U<p<R=m<V<^<\\=m=n=l<\\<Q=g<Q<T=k<Y<_<R=l<\\<]<R=n<Y<X<R<W<Z<Y<Q=o=m<W=o<_<T=n<Y<S<Y=l=`<r<X<Q<\\<V<R<S<R=n<R<P=o=l<\\<]<R=n=o<\\<S=l<Y<W=c<^<R<R<]=e<Y<R<X<Q<R<_<R=m<^<R<Y<_<R=m=n<\\=n=`<T<X=l=o<_<R<U=h<R=l=o<P<Y=i<R=l<R=d<R<S=l<R=n<T<^=m=m=g<W<V<\\<V<\\<Z<X=g<U<^<W<\\=m=n<T<_=l=o<S<S=g<^<P<Y=m=n<Y=l<\\<]<R=n<\\=m<V<\\<[<\\<W<S<Y=l<^=g<U<X<Y<W<\\=n=`<X<Y<Q=`<_<T<S<Y=l<T<R<X<]<T<[<Q<Y=m<R=m<Q<R<^<Y<P<R<P<Y<Q=n<V=o<S<T=n=`<X<R<W<Z<Q<\\=l<\\<P<V<\\=i<Q<\\=k<\\<W<R<L<\\<]<R=n<\\<N<R<W=`<V<R=m<R<^=m<Y<P<^=n<R=l<R<U<Q<\\=k<\\<W<\\=m<S<T=m<R<V=m<W=o<Z<]=g=m<T=m=n<Y<P<S<Y=k<\\=n<T<Q<R<^<R<_<R<S<R<P<R=e<T=m<\\<U=n<R<^<S<R=k<Y<P=o<S<R<P<R=e=`<X<R<W<Z<Q<R=m=m=g<W<V<T<]=g=m=n=l<R<X<\\<Q<Q=g<Y<P<Q<R<_<T<Y<S=l<R<Y<V=n<M<Y<U=k<\\=m<P<R<X<Y<W<T=n<\\<V<R<_<R<R<Q<W<\\<U<Q<_<R=l<R<X<Y<^<Y=l=m<T=c=m=n=l<\\<Q<Y=h<T<W=`<P=g=o=l<R<^<Q=c=l<\\<[<Q=g=i<T=m<V<\\=n=`<Q<Y<X<Y<W=b=c<Q<^<\\=l=c<P<Y<Q=`=d<Y<P<Q<R<_<T=i<X<\\<Q<Q<R<U<[<Q<\\=k<T=n<Q<Y<W=`<[=c=h<R=l=o<P<\\<N<Y<S<Y=l=`<P<Y=m=c=j<\\<[<\\=e<T=n=g<w=o=k=d<T<Y\fHD\fHU\fIl\fHn\fHy\fH\\\fHD\fIk\fHi\fHF\fHD\fIk\fHy\fHS\fHC\fHR\fHy\fH\\\fIk\fHn\fHi\fHD\fIa\fHC\fHy\fIa\fHC\fHR\fH{\fHR\fHk\fHM\fH@\fHR\fH\\\fIk\fHy\fHS\fHT\fIl\fHJ\fHS\fHC\fHR\fHF\fHU\fH^\fIk\fHT\fHS\fHn\fHU\fHA\fHR\fH\\\fHH\fHi\fHF\fHD\fIl\fHY\fHR\fH^\fIk\fHT\fIk\fHY\fHR\fHy\fH\\\fHH\fIk\fHB\fIk\fH\\\fIk\fHU\fIg\fHD\fIk\fHT\fHy\fHH\fIk\fH@\fHU\fIm\fHH\fHT\fHR\fHk\fHs\fHU\fIg\fH{\fHR\fHp\fHR\fHD\fIk\fHB\fHS\fHD\fHs\fHy\fH\\\fHH\fHR\fHy\fH\\\fHD\fHR\fHe\fHD\fHy\fIk\fHC\fHU\fHR\fHm\fHT\fH@\fHT\fIk\fHA\fHR\fH[\fHR\fHj\fHF\fHy\fIk\fH^\fHS\fHC\fIk\fHZ\fIm\fH\\\fIn\fHk\fHT\fHy\fIk\fHt\fHn\fHs\fIk\fHB\fIk\fH\\\fIl\fHT\fHy\fHH\fHR\fHB\fIk\fH\\\fHR\fH^\fIk\fHy\fH\\\fHi\fHK\fHS\fHy\fHi\fHF\fHD\fHR\fHT\fHB\fHR\fHp\fHB\fIm\fHq\fIk\fHy\fHR\fH\\\fHO\fHU\fIg\fHH\fHR\fHy\fHM\fHP\fIl\fHC\fHU\fHR\fHn\fHU\fIg\fHs\fH^\fHZ\fH@\fIa\fHJ\fH^\fHS\fHC\fHR\fHp\fIl\fHY\fHD\fHp\fHR\fHH\fHR\fHy\fId\fHT\fIk\fHj\fHF\fHy\fHR\fHY\fHR\fH^\fIl\fHJ\fIk\fHD\fIk\fHF\fIn\fH\\\fIl\fHF\fHR\fHD\fIl\fHe\fHT\fHy\fIk\fHU\fIg\fH{\fIl\fH@\fId\fHL\fHy\fHj\fHF\fHy\fIl\fHY\fH\\\fIa\fH[\fH{\fHR\fHn\fHY\fHj\fHF\fHy\fIg\fHp\fHS\fH^\fHR\fHp\fHR\fHD\fHR\fHT\fHU\fHB\fHH\fHU\fHB\fIk\fHn\fHe\fHD\fHy\fIl\fHC\fHR\fHU\fIn\fHJ\fH\\\fIa\fHp\fHT\fIn\fHv\fIl\fHF\fHT\fHn\fHJ\fHT\fHY\fHR\fH^\fHU\fIg\fHD\fHR\fHU\fIg\fHH\fIl\fHp\fId\fHT\fIk\fHY\fHR\fHF\fHT\fHp\fHD\fHH\fHR\fHD\fIk\fHH\fHR\fHp\fHR\fH\\\fIl\fHt\fHR\fHC\fH^\fHp\fHS\fH^\fIk\fHD\fIl\fHv\fIk\fHp\fHR\fHn\fHv\fHF\fHH\fIa\fH\\\fH{\fIn\fH{\fH^\fHp\fHR\fHH\fIk\fH@\fHR\fHU\fH\\\fHj\fHF\fHD\fIk\fHY\fHR\fHU\fHD\fHk\fHT\fHy\fHR\fHT\fIm\fH@\fHU\fH\\\fHU\fHD\fIk\fHk\fHT\fHT\fIk\fHT\fHU\fHS\fHH\fH@\fHM\fHP\fIk\fHt\fHs\fHD\fHR\fHH\fH^\fHR\fHZ\fHF\fHR\fHn\fHv\fHZ\fIa\fH\\\fIl\fH@\fHM\fHP\fIl\fHU\fIg\fHH\fIk\fHT\fHR\fHd\fHs\fHZ\fHR\fHC\fHJ\fHT\fHy\fHH\fIl\fHp\fHR\fHH\fIl\fHY\fHR\fH^\fHR\fHU\fHp\fHR\fH\\\fHF\fHs\fHD\fHR\fH\\\fHz\fHD\fIk\fHT\fHM\fHP\fHy\fHB\fHS\fH^\fHR\fHe\fHT\fHy\fIl\fHy\fIk\fHY\fH^\fH^\fH{\fHH\fHR\fHz\fHR\fHD\fHR\fHi\fH\\\fIa\fHI\fHp\fHU\fHR\fHn\fHJ\fIk\fHz\fHR\fHF\fHU\fH^\fIl\fHD\fHS\fHC\fHB\fH@\fHS\fHD\fHR\fH@\fId\fHn\fHy\fHy\fHU\fIl\fHn\fHy\fHU\fHD\fHR\fHJ\fIk\fHH\fHR\fHU\fHB\fH^\fIk\fHy\fHR\fHG\fIl\fHp\fH@\fHy\fHS\fHH\fIm\fH\\\fHH\fHB\fHR\fHn\fH{\fHY\fHU\fIl\fHn\fH\\\fIg\fHp\fHP\fHB\fHS\fH^\fIl\fHj\fH\\\fIg\fHF\fHT\fIk\fHD\fHR\fHC\fHR\fHJ\fHY\fH^\fIk\fHD\fIk\fHz\fHR\fHH\fHR\fHy\fH\\\fIl\fH@\fHe\fHD\fHy\fHR\fHp\fHY\fHR\fH@\fHF\fIn\fH\\\fHR\fH@\fHM\fHP\fHR\fHT\fI`\fHJ\fHR\fHZ\fIk\fHC\fH\\\fHy\fHS\fHC\fIk\fHy\fHU\fHR\fHn\fHi\fHy\fHT\fH\\\fH@\fHD\fHR\fHc\fHY\fHU\fHR\fHn\fHT\fIa\fHI\fH^\fHB\fHS\fH^\fIk\fH^\fIk\fHz\fHy\fHY\fHS\fH[\fHC\fHy\fIa\fH\\\fHn\fHT\fHB\fIn\fHU\fHI\fHR\fHD\fHR4F4_4F4[5f4U5i4X4K4]5o4E4D5d4K4_4[4E4K5h4Y5m4A4E5i5d4K4Z5f4U4K5h4B4K4Y4E4K5h5i4^5f4C4K5h4U4K5i4E4K5h5o4K4F4D4K5h4]4C5d4C4D4]5j4K5i4@4K5h4C5d5h4E4K5h4U4K5h5i4K5h5i5d5n4U4K5h4U4]4D5f4K5h4_4]5f4U4K5h4@5d4K5h4K5h4\\5k4K4D4K5h4A5f4K4E4K5h4A5n5d5n4K5h5o4]5f5i4K5h4U4]4K5n5i4A5m5d4T4E4K5h4G4K5j5f5i4X4K5k4C4E4K5h5i4]4O4E4K5h5n4]4N5j4K5h4X4D4K4D4K5h4A5d4K4]4K5h4@4C5f4C4K5h4O4_4]4E4K5h4U5h5d5i5i4@5i5d4U4E4K5h4]4A5i5j4K5h5j5n4K4[5m5h4_4[5f5j4K5h5o5d5f4F4K5h4C5j5f4K4D4]5o4K4F5k4K5h4]5f4K4Z4F4A5f4K4F5f4D4F5d5n5f4F4K5h4O5d5h5e4K5h4D4]5f4C4K5h5o5h4K5i4K5h4]4K4D4[4K5h4X4B4Y5f4_5f4K4]4K4F4K5h4G4K5h4G4K5h4Y5h4K4E4K5h4A4C5f4G4K5h4^5d4K4]4K5h4B5h5f4@4K5h4@5i5f4U4K5h4U4K5i5k4K5h4@5i4K5h4K5h4_4K4U4E5i4X4K5k4C5k4K5h4]4J5f4_4K5h4C4B5d5h4K5h5m5j5f4E4K5h5o4F4K4D4K5h4C5d4]5f4K5h4C4]5d4_4K4_4F4V4]5n4F4Y4K5i5f5i4K5h4D5j4K4F4K5h4U4T5f5ifmwfqwbjmnfmwvmgfqpwbmgjmd#>#evm`wjlm+*-isd!#tjgwk>!`lmejdvqbwjlm-smd!#tjgwk>!?algz#`obpp>!Nbwk-qbmgln+*`lmwfnslqbqz#Vmjwfg#Pwbwfp`jq`vnpwbm`fp-bssfmg@kjog+lqdbmjybwjlmp?psbm#`obpp>!!=?jnd#pq`>!,gjpwjmdvjpkfgwklvpbmgp#le#`lnnvmj`bwjlm`ofbq!=?,gju=jmufpwjdbwjlmebuj`lm-j`l!#nbqdjm.qjdkw9abpfg#lm#wkf#Nbppb`kvpfwwpwbaof#alqgfq>jmwfqmbwjlmbobopl#hmltm#bpsqlmvm`jbwjlmab`hdqlvmg9 esbggjmd.ofew9Elq#f{bnsof/#njp`foobmflvp%ow8,nbwk%dw8spz`kloldj`bojm#sbqwj`vobqfbq`k!#wzsf>!elqn#nfwklg>!bp#lsslpfg#wlPvsqfnf#@lvqwl``bpjlmbooz#Bggjwjlmbooz/Mlqwk#Bnfqj`bs{8ab`hdqlvmglsslqwvmjwjfpFmwfqwbjmnfmw-wlOltfq@bpf+nbmveb`wvqjmdsqlefppjlmbo#`lnajmfg#tjwkElq#jmpwbm`f/`lmpjpwjmd#le!#nb{ofmdwk>!qfwvqm#ebopf8`lmp`jlvpmfppNfgjwfqqbmfbmf{wqblqgjmbqzbppbppjmbwjlmpvapfrvfmwoz#avwwlm#wzsf>!wkf#mvnafq#lewkf#lqjdjmbo#`lnsqfkfmpjufqfefqp#wl#wkf?,vo=\t?,gju=\tskjolplskj`bool`bwjlm-kqfetbp#svaojpkfgPbm#Eqbm`jp`l+evm`wjlm+*x\t?gju#jg>!nbjmplskjpwj`bwfgnbwkfnbwj`bo#,kfbg=\x0e\t?algzpvddfpwp#wkbwgl`vnfmwbwjlm`lm`fmwqbwjlmqfobwjlmpkjspnbz#kbuf#affm+elq#f{bnsof/Wkjp#bqwj`of#jm#plnf#`bpfpsbqwp#le#wkf#gfejmjwjlm#leDqfbw#Aqjwbjm#`foosbggjmd>frvjubofmw#wlsob`fklogfq>!8#elmw.pjyf9#ivpwjej`bwjlmafojfufg#wkbwpveefqfg#eqlnbwwfnswfg#wl#ofbgfq#le#wkf`qjsw!#pq`>!,+evm`wjlm+*#xbqf#bubjobaof\t\n?ojmh#qfo>!#pq`>$kwws9,,jmwfqfpwfg#jm`lmufmwjlmbo#!#bow>!!#,=?,bqf#dfmfqboozkbp#bopl#affmnlpw#slsvobq#`lqqfpslmgjmd`qfgjwfg#tjwkwzof>!alqgfq9?,b=?,psbm=?,-dje!#tjgwk>!?jeqbnf#pq`>!wbaof#`obpp>!jmojmf.aol`h8b``lqgjmd#wl#wldfwkfq#tjwkbssql{jnbwfozsbqojbnfmwbqznlqf#bmg#nlqfgjpsobz9mlmf8wqbgjwjlmboozsqfglnjmbmwoz%maps8\x7f%maps8%maps8?,psbm=#`foopsb`jmd>?jmsvw#mbnf>!lq!#`lmwfmw>!`lmwqlufqpjbosqlsfqwz>!ld9,{.pkl`htbuf.gfnlmpwqbwjlmpvqqlvmgfg#azMfufqwkfofpp/tbp#wkf#ejqpw`lmpjgfqbaof#Bowklvdk#wkf#`loobalqbwjlmpklvog#mlw#afsqlslqwjlm#le?psbm#pwzof>!hmltm#bp#wkf#pklqwoz#bewfqelq#jmpwbm`f/gfp`qjafg#bp#,kfbg=\t?algz#pwbqwjmd#tjwkjm`qfbpjmdoz#wkf#eb`w#wkbwgjp`vppjlm#lenjggof#le#wkfbm#jmgjujgvbogjeej`vow#wl#sljmw#le#ujftklnlpf{vbojwzb``fswbm`f#le?,psbm=?,gju=nbmveb`wvqfqplqjdjm#le#wkf`lnnlmoz#vpfgjnslqwbm`f#legfmlnjmbwjlmpab`hdqlvmg9# ofmdwk#le#wkfgfwfqnjmbwjlmb#pjdmjej`bmw!#alqgfq>!3!=qfulovwjlmbqzsqjm`jsofp#lejp#`lmpjgfqfgtbp#gfufolsfgJmgl.Fvqlsfbmuvomfqbaof#wlsqlslmfmwp#lebqf#plnfwjnfp`olpfq#wl#wkfMft#Zlqh#@jwz#mbnf>!pfbq`kbwwqjavwfg#wl`lvqpf#le#wkfnbwkfnbwj`jbmaz#wkf#fmg#lebw#wkf#fmg#le!#alqgfq>!3!#wf`kmloldj`bo-qfnluf@obpp+aqbm`k#le#wkffujgfm`f#wkbw"Xfmgje^..=\x0e\tJmpwjwvwf#le#jmwl#b#pjmdofqfpsf`wjufoz-bmg#wkfqfelqfsqlsfqwjfp#lejp#ol`bwfg#jmplnf#le#tkj`kWkfqf#jp#bopl`lmwjmvfg#wl#bssfbqbm`f#le#%bns8mgbpk8#gfp`qjafp#wkf`lmpjgfqbwjlmbvwklq#le#wkfjmgfsfmgfmwozfrvjssfg#tjwkglfp#mlw#kbuf?,b=?b#kqfe>!`lmevpfg#tjwk?ojmh#kqfe>!,bw#wkf#bdf#lebssfbq#jm#wkfWkfpf#jm`ovgfqfdbqgofpp#le`lvog#af#vpfg#pwzof>%rvlw8pfufqbo#wjnfpqfsqfpfmw#wkfalgz=\t?,kwno=wklvdkw#wl#afslsvobwjlm#leslppjajojwjfpsfq`fmwbdf#leb``fpp#wl#wkfbm#bwwfnsw#wlsqlgv`wjlm#leirvfqz,irvfqzwtl#gjeefqfmwafolmd#wl#wkffpwbaojpknfmwqfsob`jmd#wkfgfp`qjswjlm!#gfwfqnjmf#wkfbubjobaof#elqB``lqgjmd#wl#tjgf#qbmdf#le\n?gju#`obpp>!nlqf#`lnnlmozlqdbmjpbwjlmpevm`wjlmbojwztbp#`lnsofwfg#%bns8ngbpk8#sbqwj`jsbwjlmwkf#`kbqb`wfqbm#bggjwjlmbobssfbqp#wl#afeb`w#wkbw#wkfbm#f{bnsof#lepjdmjej`bmwozlmnlvpflufq>!af`bvpf#wkfz#bpzm`#>#wqvf8sqlaofnp#tjwkpffnp#wl#kbufwkf#qfpvow#le#pq`>!kwws9,,ebnjojbq#tjwkslppfppjlm#leevm`wjlm#+*#xwllh#sob`f#jmbmg#plnfwjnfppvapwbmwjbooz?psbm=?,psbm=jp#lewfm#vpfgjm#bm#bwwfnswdqfbw#gfbo#leFmujqlmnfmwbopv``fppevooz#ujqwvbooz#boo13wk#`fmwvqz/sqlefppjlmbopmf`fppbqz#wl#gfwfqnjmfg#az`lnsbwjajojwzaf`bvpf#jw#jpGj`wjlmbqz#lenlgjej`bwjlmpWkf#elooltjmdnbz#qfefq#wl9@lmpfrvfmwoz/Jmwfqmbwjlmbobowklvdk#plnfwkbw#tlvog#aftlqog$p#ejqpw`obppjejfg#bpalwwln#le#wkf+sbqwj`vobqozbojdm>!ofew!#nlpw#`lnnlmozabpjp#elq#wkfelvmgbwjlm#le`lmwqjavwjlmpslsvobqjwz#le`fmwfq#le#wkfwl#qfgv`f#wkfivqjpgj`wjlmpbssql{jnbwjlm#lmnlvpflvw>!Mft#Wfpwbnfmw`loof`wjlm#le?,psbm=?,b=?,jm#wkf#Vmjwfgejon#gjqf`wlq.pwqj`w-gwg!=kbp#affm#vpfgqfwvqm#wl#wkfbowklvdk#wkjp`kbmdf#jm#wkfpfufqbo#lwkfqavw#wkfqf#bqfvmsqf`fgfmwfgjp#pjnjobq#wlfpsf`jbooz#jmtfjdkw9#alog8jp#`boofg#wkf`lnsvwbwjlmbojmgj`bwf#wkbwqfpwqj`wfg#wl\n?nfwb#mbnf>!bqf#wzsj`booz`lmeoj`w#tjwkKltfufq/#wkf#Bm#f{bnsof#le`lnsbqfg#tjwkrvbmwjwjfp#leqbwkfq#wkbm#b`lmpwfoobwjlmmf`fppbqz#elqqfslqwfg#wkbwpsf`jej`bwjlmslojwj`bo#bmg%maps8%maps8?qfefqfm`fp#wlwkf#pbnf#zfbqDlufqmnfmw#ledfmfqbwjlm#lekbuf#mlw#affmpfufqbo#zfbqp`lnnjwnfmw#wl\n\n?vo#`obpp>!ujpvbojybwjlm2:wk#`fmwvqz/sqb`wjwjlmfqpwkbw#kf#tlvogbmg#`lmwjmvfgl``vsbwjlm#lejp#gfejmfg#bp`fmwqf#le#wkfwkf#bnlvmw#le=?gju#pwzof>!frvjubofmw#legjeefqfmwjbwfaqlvdkw#balvwnbqdjm.ofew9#bvwlnbwj`boozwklvdkw#le#bpPlnf#le#wkfpf\t?gju#`obpp>!jmsvw#`obpp>!qfsob`fg#tjwkjp#lmf#le#wkffgv`bwjlm#bmgjmeovfm`fg#azqfsvwbwjlm#bp\t?nfwb#mbnf>!b``lnnlgbwjlm?,gju=\t?,gju=obqdf#sbqw#leJmpwjwvwf#elqwkf#pl.`boofg#bdbjmpw#wkf#Jm#wkjp#`bpf/tbp#bssljmwfg`objnfg#wl#afKltfufq/#wkjpGfsbqwnfmw#lewkf#qfnbjmjmdfeef`w#lm#wkfsbqwj`vobqoz#gfbo#tjwk#wkf\t?gju#pwzof>!bonlpw#botbzpbqf#`vqqfmwozf{sqfppjlm#leskjolplskz#leelq#nlqf#wkbm`jujojybwjlmplm#wkf#jpobmgpfof`wfgJmgf{`bm#qfpvow#jm!#ubovf>!!#,=wkf#pwqv`wvqf#,=?,b=?,gju=Nbmz#le#wkfpf`bvpfg#az#wkfle#wkf#Vmjwfgpsbm#`obpp>!n`bm#af#wqb`fgjp#qfobwfg#wlaf`bnf#lmf#lejp#eqfrvfmwozojujmd#jm#wkfwkflqfwj`boozElooltjmd#wkfQfulovwjlmbqzdlufqmnfmw#jmjp#gfwfqnjmfgwkf#slojwj`bojmwqlgv`fg#jmpveej`jfmw#wlgfp`qjswjlm!=pklqw#pwlqjfppfsbqbwjlm#lebp#wl#tkfwkfqhmltm#elq#jwptbp#jmjwjboozgjpsobz9aol`hjp#bm#f{bnsofwkf#sqjm`jsbo`lmpjpwp#le#bqf`ldmjyfg#bp,algz=?,kwno=b#pvapwbmwjboqf`lmpwqv`wfgkfbg#le#pwbwfqfpjpwbm`f#wlvmgfqdqbgvbwfWkfqf#bqf#wtldqbujwbwjlmbobqf#gfp`qjafgjmwfmwjlmboozpfqufg#bp#wkf`obpp>!kfbgfqlsslpjwjlm#wlevmgbnfmwboozglnjmbwfg#wkfbmg#wkf#lwkfqboojbm`f#tjwktbp#elq`fg#wlqfpsf`wjufoz/bmg#slojwj`bojm#pvsslqw#lesflsof#jm#wkf13wk#`fmwvqz-bmg#svaojpkfgolbg@kbqwafbwwl#vmgfqpwbmgnfnafq#pwbwfpfmujqlmnfmwboejqpw#kboe#le`lvmwqjfp#bmgbq`kjwf`wvqboaf#`lmpjgfqfg`kbqb`wfqjyfg`ofbqJmwfqubobvwklqjwbwjufEfgfqbwjlm#letbp#pv``ffgfgbmg#wkfqf#bqfb#`lmpfrvfm`fwkf#Sqfpjgfmwbopl#jm`ovgfgeqff#plewtbqfpv``fppjlm#legfufolsfg#wkftbp#gfpwqlzfgbtbz#eqln#wkf8\t?,p`qjsw=\t?bowklvdk#wkfzelooltfg#az#bnlqf#sltfqevoqfpvowfg#jm#bVmjufqpjwz#leKltfufq/#nbmzwkf#sqfpjgfmwKltfufq/#plnfjp#wklvdkw#wlvmwjo#wkf#fmgtbp#bmmlvm`fgbqf#jnslqwbmwbopl#jm`ovgfp=?jmsvw#wzsf>wkf#`fmwfq#le#GL#MLW#BOWFQvpfg#wl#qfefqwkfnfp,<plqw>wkbw#kbg#affmwkf#abpjp#elqkbp#gfufolsfgjm#wkf#pvnnfq`lnsbqbwjufozgfp`qjafg#wkfpv`k#bp#wklpfwkf#qfpvowjmdjp#jnslppjaofubqjlvp#lwkfqPlvwk#Beqj`bmkbuf#wkf#pbnffeef`wjufmfppjm#tkj`k#`bpf8#wf{w.bojdm9pwqv`wvqf#bmg8#ab`hdqlvmg9qfdbqgjmd#wkfpvsslqwfg#wkfjp#bopl#hmltmpwzof>!nbqdjmjm`ovgjmd#wkfabkbpb#Nfobzvmlqph#alhn/Iomlqph#mzmlqphpolufm)M(ajmbjmwfqmb`jlmbo`bojej`b`j/_m`lnvmj`b`j/_m`lmpwqv``j/_m!=?gju#`obpp>!gjpbnajdvbwjlmGlnbjmMbnf$/#$bgnjmjpwqbwjlmpjnvowbmflvpozwqbmpslqwbwjlmJmwfqmbwjlmbo#nbqdjm.alwwln9qfpslmpjajojwz?"Xfmgje^..=\t?,=?nfwb#mbnf>!jnsofnfmwbwjlmjmeqbpwqv`wvqfqfsqfpfmwbwjlmalqgfq.alwwln9?,kfbg=\t?algz=>kwws&0B&1E&1E?elqn#nfwklg>!nfwklg>!slpw!#,ebuj`lm-j`l!#~*8\t?,p`qjsw=\t-pfwBwwqjavwf+Bgnjmjpwqbwjlm>#mft#Bqqbz+*8?"Xfmgje^..=\x0e\tgjpsobz9aol`h8Vmelqwvmbwfoz/!=%maps8?,gju=,ebuj`lm-j`l!=>$pwzofpkffw$#jgfmwjej`bwjlm/#elq#f{bnsof/?oj=?b#kqfe>!,bm#bowfqmbwjufbp#b#qfpvow#lesw!=?,p`qjsw=\twzsf>!pvanjw!#\t+evm`wjlm+*#xqf`lnnfmgbwjlmelqn#b`wjlm>!,wqbmpelqnbwjlmqf`lmpwqv`wjlm-pwzof-gjpsobz#B``lqgjmd#wl#kjggfm!#mbnf>!bolmd#tjwk#wkfgl`vnfmw-algz-bssql{jnbwfoz#@lnnvmj`bwjlmpslpw!#b`wjlm>!nfbmjmd#%rvlw8..?"Xfmgje^..=Sqjnf#Njmjpwfq`kbqb`wfqjpwj`?,b=#?b#`obpp>wkf#kjpwlqz#le#lmnlvpflufq>!wkf#dlufqmnfmwkqfe>!kwwsp9,,tbp#lqjdjmbooztbp#jmwqlgv`fg`obppjej`bwjlmqfsqfpfmwbwjufbqf#`lmpjgfqfg?"Xfmgje^..=\t\tgfsfmgp#lm#wkfVmjufqpjwz#le#jm#`lmwqbpw#wl#sob`fklogfq>!jm#wkf#`bpf#lejmwfqmbwjlmbo#`lmpwjwvwjlmbopwzof>!alqgfq.9#evm`wjlm+*#xAf`bvpf#le#wkf.pwqj`w-gwg!=\t?wbaof#`obpp>!b``lnsbmjfg#azb``lvmw#le#wkf?p`qjsw#pq`>!,mbwvqf#le#wkf#wkf#sflsof#jm#jm#bggjwjlm#wlp*8#ip-jg#>#jg!#tjgwk>!233&!qfdbqgjmd#wkf#Qlnbm#@bwkloj`bm#jmgfsfmgfmwelooltjmd#wkf#-dje!#tjgwk>!2wkf#elooltjmd#gjp`qjnjmbwjlmbq`kbfloldj`bosqjnf#njmjpwfq-ip!=?,p`qjsw=`lnajmbwjlm#le#nbqdjmtjgwk>!`qfbwfFofnfmw+t-bwwb`kFufmw+?,b=?,wg=?,wq=pq`>!kwwsp9,,bJm#sbqwj`vobq/#bojdm>!ofew!#@yf`k#Qfsvaoj`Vmjwfg#Hjmdgln`lqqfpslmgfm`f`lm`ovgfg#wkbw-kwno!#wjwof>!+evm`wjlm#+*#x`lnfp#eqln#wkfbssoj`bwjlm#le?psbm#`obpp>!pafojfufg#wl#affnfmw+$p`qjsw$?,b=\t?,oj=\t?ojufqz#gjeefqfmw=?psbm#`obpp>!lswjlm#ubovf>!+bopl#hmltm#bp\n?oj=?b#kqfe>!=?jmsvw#mbnf>!pfsbqbwfg#eqlnqfefqqfg#wl#bp#ubojdm>!wls!=elvmgfq#le#wkfbwwfnswjmd#wl#`bqalm#gjl{jgf\t\t?gju#`obpp>!`obpp>!pfbq`k.,algz=\t?,kwno=lsslqwvmjwz#wl`lnnvmj`bwjlmp?,kfbg=\x0e\t?algz#pwzof>!tjgwk9Wj\rVSmd#Uj\rWkw`kbmdfp#jm#wkfalqgfq.`lolq9 3!#alqgfq>!3!#?,psbm=?,gju=?tbp#gjp`lufqfg!#wzsf>!wf{w!#*8\t?,p`qjsw=\t\tGfsbqwnfmw#le#f``ofpjbpwj`bowkfqf#kbp#affmqfpvowjmd#eqln?,algz=?,kwno=kbp#mfufq#affmwkf#ejqpw#wjnfjm#qfpslmpf#wlbvwlnbwj`booz#?,gju=\t\t?gju#jtbp#`lmpjgfqfgsfq`fmw#le#wkf!#,=?,b=?,gju=`loof`wjlm#le#gfp`fmgfg#eqlnpf`wjlm#le#wkfb``fsw.`kbqpfwwl#af#`lmevpfgnfnafq#le#wkf#sbggjmd.qjdkw9wqbmpobwjlm#lejmwfqsqfwbwjlm#kqfe>$kwws9,,tkfwkfq#lq#mlwWkfqf#bqf#boplwkfqf#bqf#nbmzb#pnboo#mvnafqlwkfq#sbqwp#lejnslppjaof#wl##`obpp>!avwwlmol`bwfg#jm#wkf-#Kltfufq/#wkfbmg#fufmwvboozBw#wkf#fmg#le#af`bvpf#le#jwpqfsqfpfmwp#wkf?elqn#b`wjlm>!#nfwklg>!slpw!jw#jp#slppjaofnlqf#ojhfoz#wlbm#jm`qfbpf#jmkbuf#bopl#affm`lqqfpslmgp#wlbmmlvm`fg#wkbwbojdm>!qjdkw!=nbmz#`lvmwqjfpelq#nbmz#zfbqpfbqojfpw#hmltmaf`bvpf#jw#tbpsw!=?,p`qjsw=\x0e#ubojdm>!wls!#jmkbajwbmwp#leelooltjmd#zfbq\x0e\t?gju#`obpp>!njoojlm#sflsof`lmwqlufqpjbo#`lm`fqmjmd#wkfbqdvf#wkbw#wkfdlufqmnfmw#bmgb#qfefqfm`f#wlwqbmpefqqfg#wlgfp`qjajmd#wkf#pwzof>!`lolq9bowklvdk#wkfqfafpw#hmltm#elqpvanjw!#mbnf>!nvowjsoj`bwjlmnlqf#wkbm#lmf#qf`ldmjwjlm#le@lvm`jo#le#wkffgjwjlm#le#wkf##?nfwb#mbnf>!Fmwfqwbjmnfmw#btbz#eqln#wkf#8nbqdjm.qjdkw9bw#wkf#wjnf#lejmufpwjdbwjlmp`lmmf`wfg#tjwkbmg#nbmz#lwkfqbowklvdk#jw#jpafdjmmjmd#tjwk#?psbm#`obpp>!gfp`fmgbmwp#le?psbm#`obpp>!j#bojdm>!qjdkw!?,kfbg=\t?algz#bpsf`wp#le#wkfkbp#pjm`f#affmFvqlsfbm#Vmjlmqfnjmjp`fmw#lenlqf#gjeej`vowUj`f#Sqfpjgfmw`lnslpjwjlm#lesbppfg#wkqlvdknlqf#jnslqwbmwelmw.pjyf922s{f{sobmbwjlm#lewkf#`lm`fsw#letqjwwfm#jm#wkf\n?psbm#`obpp>!jp#lmf#le#wkf#qfpfnaobm`f#wllm#wkf#dqlvmgptkj`k#`lmwbjmpjm`ovgjmd#wkf#gfejmfg#az#wkfsvaoj`bwjlm#lenfbmp#wkbw#wkflvwpjgf#le#wkfpvsslqw#le#wkf?jmsvw#`obpp>!?psbm#`obpp>!w+Nbwk-qbmgln+*nlpw#sqlnjmfmwgfp`qjswjlm#le@lmpwbmwjmlsoftfqf#svaojpkfg?gju#`obpp>!pfbssfbqp#jm#wkf2!#kfjdkw>!2!#nlpw#jnslqwbmwtkj`k#jm`ovgfptkj`k#kbg#affmgfpwqv`wjlm#lewkf#slsvobwjlm\t\n?gju#`obpp>!slppjajojwz#leplnfwjnfp#vpfgbssfbq#wl#kbufpv``fpp#le#wkfjmwfmgfg#wl#afsqfpfmw#jm#wkfpwzof>!`ofbq9a\x0e\t?,p`qjsw=\x0e\t?tbp#elvmgfg#jmjmwfqujft#tjwk\\jg!#`lmwfmw>!`bsjwbo#le#wkf\x0e\t?ojmh#qfo>!pqfofbpf#le#wkfsljmw#lvw#wkbw{NOKwwsQfrvfpwbmg#pvapfrvfmwpf`lmg#obqdfpwufqz#jnslqwbmwpsf`jej`bwjlmppvqeb`f#le#wkfbssojfg#wl#wkfelqfjdm#sloj`z\\pfwGlnbjmMbnffpwbaojpkfg#jmjp#afojfufg#wlJm#bggjwjlm#wlnfbmjmd#le#wkfjp#mbnfg#bewfqwl#sqlwf`w#wkfjp#qfsqfpfmwfgGf`obqbwjlm#lenlqf#feej`jfmw@obppjej`bwjlmlwkfq#elqnp#lekf#qfwvqmfg#wl?psbm#`obpp>!`sfqelqnbm`f#le+evm`wjlm+*#x\x0eje#bmg#lmoz#jeqfdjlmp#le#wkfofbgjmd#wl#wkfqfobwjlmp#tjwkVmjwfg#Mbwjlmppwzof>!kfjdkw9lwkfq#wkbm#wkfzsf!#`lmwfmw>!Bppl`jbwjlm#le\t?,kfbg=\t?algzol`bwfg#lm#wkfjp#qfefqqfg#wl+jm`ovgjmd#wkf`lm`fmwqbwjlmpwkf#jmgjujgvbobnlmd#wkf#nlpwwkbm#bmz#lwkfq,=\t?ojmh#qfo>!#qfwvqm#ebopf8wkf#svqslpf#lewkf#bajojwz#wl8`lolq9 eee~\t-\t?psbm#`obpp>!wkf#pvaif`w#legfejmjwjlmp#le=\x0e\t?ojmh#qfo>!`objn#wkbw#wkfkbuf#gfufolsfg?wbaof#tjgwk>!`fofaqbwjlm#leElooltjmd#wkf#wl#gjpwjmdvjpk?psbm#`obpp>!awbhfp#sob`f#jmvmgfq#wkf#mbnfmlwfg#wkbw#wkf=?"Xfmgje^..=\tpwzof>!nbqdjm.jmpwfbg#le#wkfjmwqlgv`fg#wkfwkf#sql`fpp#lejm`qfbpjmd#wkfgjeefqfm`fp#jmfpwjnbwfg#wkbwfpsf`jbooz#wkf,gju=?gju#jg>!tbp#fufmwvboozwkqlvdklvw#kjpwkf#gjeefqfm`fplnfwkjmd#wkbwpsbm=?,psbm=?,pjdmjej`bmwoz#=?,p`qjsw=\x0e\t\x0e\tfmujqlmnfmwbo#wl#sqfufmw#wkfkbuf#affm#vpfgfpsf`jbooz#elqvmgfqpwbmg#wkfjp#fppfmwjbooztfqf#wkf#ejqpwjp#wkf#obqdfpwkbuf#affm#nbgf!#pq`>!kwws9,,jmwfqsqfwfg#bppf`lmg#kboe#le`qloojmd>!ml!#jp#`lnslpfg#leJJ/#Kloz#Qlnbmjp#f{sf`wfg#wlkbuf#wkfjq#ltmgfejmfg#bp#wkfwqbgjwjlmbooz#kbuf#gjeefqfmwbqf#lewfm#vpfgwl#fmpvqf#wkbwbdqffnfmw#tjwk`lmwbjmjmd#wkfbqf#eqfrvfmwozjmelqnbwjlm#lmf{bnsof#jp#wkfqfpvowjmd#jm#b?,b=?,oj=?,vo=#`obpp>!ellwfqbmg#fpsf`jboozwzsf>!avwwlm!#?,psbm=?,psbm=tkj`k#jm`ovgfg=\t?nfwb#mbnf>!`lmpjgfqfg#wkf`bqqjfg#lvw#azKltfufq/#jw#jpaf`bnf#sbqw#lejm#qfobwjlm#wlslsvobq#jm#wkfwkf#`bsjwbo#letbp#leej`jbooztkj`k#kbp#affmwkf#Kjpwlqz#lebowfqmbwjuf#wlgjeefqfmw#eqlnwl#pvsslqw#wkfpvddfpwfg#wkbwjm#wkf#sql`fpp##?gju#`obpp>!wkf#elvmgbwjlmaf`bvpf#le#kjp`lm`fqmfg#tjwkwkf#vmjufqpjwzlsslpfg#wl#wkfwkf#`lmwf{w#le?psbm#`obpp>!swf{w!#mbnf>!r!\n\n?gju#`obpp>!wkf#p`jfmwjej`qfsqfpfmwfg#aznbwkfnbwj`jbmpfof`wfg#az#wkfwkbw#kbuf#affm=?gju#`obpp>!`gju#jg>!kfbgfqjm#sbqwj`vobq/`lmufqwfg#jmwl*8\t?,p`qjsw=\t?skjolplskj`bo#pqsphlkqubwphjwj\rVSmd#Uj\rWkw<L=o=m=m<V<T<U=l=o=m=m<V<T<Ujmufpwjdb`j/_msbqwj`jsb`j/_m<V<R=n<R=l=g<Y<R<]<W<\\=m=n<T<V<R=n<R=l=g<U=k<Y<W<R<^<Y<V=m<T=m=n<Y<P=g<q<R<^<R=m=n<T<V<R=n<R=l=g=i<R<]<W<\\=m=n=`<^=l<Y<P<Y<Q<T<V<R=n<R=l<\\=c=m<Y<_<R<X<Q=c=m<V<\\=k<\\=n=`<Q<R<^<R=m=n<T<O<V=l<\\<T<Q=g<^<R<S=l<R=m=g<V<R=n<R=l<R<U=m<X<Y<W<\\=n=`<S<R<P<R=e=`=b=m=l<Y<X=m=n<^<R<]=l<\\<[<R<P=m=n<R=l<R<Q=g=o=k<\\=m=n<T<Y=n<Y=k<Y<Q<T<Y<\x7f<W<\\<^<Q<\\=c<T=m=n<R=l<T<T=m<T=m=n<Y<P<\\=l<Y=d<Y<Q<T=c<M<V<\\=k<\\=n=`<S<R=a=n<R<P=o=m<W<Y<X=o<Y=n=m<V<\\<[<\\=n=`=n<R<^<\\=l<R<^<V<R<Q<Y=k<Q<R=l<Y=d<Y<Q<T<Y<V<R=n<R=l<R<Y<R=l<_<\\<Q<R<^<V<R=n<R=l<R<P<L<Y<V<W<\\<P<\\4K5h5i5j4F4C5e5i5j4F4C5f4K4F4K5h5i5d4Z5d4U4K5h4D4]4K5i4@4K5h5i5d4K5n4U4K5h4]4_4K4J5h5i4X4K4]5o4K4F4K5h4O4U4Z4K4M4K5h4]5f4K4Z4E4K5h4F4Y5i5f5i4K5h4K4U4Z4K4M4K5h5j4F4K4J4@4K5h4O5h4U4K4D4K5h4F4_4@5f5h4K5h4O5n4_4K5i4K5h4Z4V4[4K4F4K5h5m5f4C5f5d4K5h4F4]4A5f4D4K5h4@4C5f4C4E4K5h4F4U5h5f5i4K5h4O4B4D4K4]4K5h4K5m5h4K5i4K5h4O5m5h4K5i4K5h4F4K4]5f4B4K5h4F5n5j5f4E4K5h4K5h4U4K4D4K5h4B5d4K4[4]4K5h5i4@4F5i4U4K5h4C5f5o5d4]4K5h4_5f4K4A4E4U4D4C4K5h5h5k4K5h4F4]4D5f4E4K5h4]5d4K4D4[4K5h4O4C4D5f4E4K5h4K4B4D4K4]4K5h5i4F4A4C4E4K5h4K4V4K5j5f`vqplq9sljmwfq8?,wjwof=\t?nfwb#!#kqfe>!kwws9,,!=?psbm#`obpp>!nfnafqp#le#wkf#tjmglt-ol`bwjlmufqwj`bo.bojdm9,b=#\x7f#?b#kqfe>!?"gl`wzsf#kwno=nfgjb>!p`qffm!#?lswjlm#ubovf>!ebuj`lm-j`l!#,=\t\n\n?gju#`obpp>!`kbqb`wfqjpwj`p!#nfwklg>!dfw!#,algz=\t?,kwno=\tpklqw`vw#j`lm!#gl`vnfmw-tqjwf+sbggjmd.alwwln9qfsqfpfmwbwjufppvanjw!#ubovf>!bojdm>!`fmwfq!#wkqlvdklvw#wkf#p`jfm`f#ej`wjlm\t##?gju#`obpp>!pvanjw!#`obpp>!lmf#le#wkf#nlpw#ubojdm>!wls!=?tbp#fpwbaojpkfg*8\x0e\t?,p`qjsw=\x0e\tqfwvqm#ebopf8!=*-pwzof-gjpsobzaf`bvpf#le#wkf#gl`vnfmw-`llhjf?elqn#b`wjlm>!,~algzxnbqdjm938Fm`z`olsfgjb#leufqpjlm#le#wkf#-`qfbwfFofnfmw+mbnf!#`lmwfmw>!?,gju=\t?,gju=\t\tbgnjmjpwqbwjuf#?,algz=\t?,kwno=kjpwlqz#le#wkf#!=?jmsvw#wzsf>!slqwjlm#le#wkf#bp#sbqw#le#wkf#%maps8?b#kqfe>!lwkfq#`lvmwqjfp!=\t?gju#`obpp>!?,psbm=?,psbm=?Jm#lwkfq#tlqgp/gjpsobz9#aol`h8`lmwqlo#le#wkf#jmwqlgv`wjlm#le,=\t?nfwb#mbnf>!bp#tfoo#bp#wkf#jm#qf`fmw#zfbqp\x0e\t\n?gju#`obpp>!?,gju=\t\n?,gju=\tjmpsjqfg#az#wkfwkf#fmg#le#wkf#`lnsbwjaof#tjwkaf`bnf#hmltm#bp#pwzof>!nbqdjm9-ip!=?,p`qjsw=?#Jmwfqmbwjlmbo#wkfqf#kbuf#affmDfqnbm#obmdvbdf#pwzof>!`lolq9 @lnnvmjpw#Sbqwz`lmpjpwfmw#tjwkalqgfq>!3!#`foo#nbqdjmkfjdkw>!wkf#nbilqjwz#le!#bojdm>!`fmwfqqfobwfg#wl#wkf#nbmz#gjeefqfmw#Lqwklgl{#@kvq`kpjnjobq#wl#wkf#,=\t?ojmh#qfo>!ptbp#lmf#le#wkf#vmwjo#kjp#gfbwk~*+*8\t?,p`qjsw=lwkfq#obmdvbdfp`lnsbqfg#wl#wkfslqwjlmp#le#wkfwkf#Mfwkfqobmgpwkf#nlpw#`lnnlmab`hdqlvmg9vqo+bqdvfg#wkbw#wkfp`qloojmd>!ml!#jm`ovgfg#jm#wkfMlqwk#Bnfqj`bm#wkf#mbnf#le#wkfjmwfqsqfwbwjlmpwkf#wqbgjwjlmbogfufolsnfmw#le#eqfrvfmwoz#vpfgb#`loof`wjlm#leufqz#pjnjobq#wlpvqqlvmgjmd#wkff{bnsof#le#wkjpbojdm>!`fmwfq!=tlvog#kbuf#affmjnbdf\\`bswjlm#>bwwb`kfg#wl#wkfpvddfpwjmd#wkbwjm#wkf#elqn#le#jmuloufg#jm#wkfjp#gfqjufg#eqlnmbnfg#bewfq#wkfJmwqlgv`wjlm#wlqfpwqj`wjlmp#lm#pwzof>!tjgwk9#`bm#af#vpfg#wl#wkf#`qfbwjlm#lenlpw#jnslqwbmw#jmelqnbwjlm#bmgqfpvowfg#jm#wkf`loobspf#le#wkfWkjp#nfbmp#wkbwfofnfmwp#le#wkftbp#qfsob`fg#azbmbozpjp#le#wkfjmpsjqbwjlm#elqqfdbqgfg#bp#wkfnlpw#pv``fppevohmltm#bp#%rvlw8b#`lnsqfkfmpjufKjpwlqz#le#wkf#tfqf#`lmpjgfqfgqfwvqmfg#wl#wkfbqf#qfefqqfg#wlVmplvq`fg#jnbdf=\t\n?gju#`obpp>!`lmpjpwp#le#wkfpwlsSqlsbdbwjlmjmwfqfpw#jm#wkfbubjobajojwz#lebssfbqp#wl#kbuffof`wqlnbdmfwj`fmbaofPfquj`fp+evm`wjlm#le#wkfJw#jp#jnslqwbmw?,p`qjsw=?,gju=evm`wjlm+*xubq#qfobwjuf#wl#wkfbp#b#qfpvow#le#wkf#slpjwjlm#leElq#f{bnsof/#jm#nfwklg>!slpw!#tbp#elooltfg#az%bns8ngbpk8#wkfwkf#bssoj`bwjlmip!=?,p`qjsw=\x0e\tvo=?,gju=?,gju=bewfq#wkf#gfbwktjwk#qfpsf`w#wlpwzof>!sbggjmd9jp#sbqwj`vobqozgjpsobz9jmojmf8#wzsf>!pvanjw!#jp#gjujgfg#jmwl\bTA\nzk#+\vBl\bQ\x7f*qfpslmpbajojgbgbgnjmjpwqb`j/_mjmwfqmb`jlmbofp`lqqfpslmgjfmwf\fHe\fHF\fHC\fIg\fH{\fHF\fIn\fH\\\fIa\fHY\fHU\fHB\fHR\fH\\\fIk\fH^\fIg\fH{\fIg\fHn\fHv\fIm\fHD\fHR\fHY\fH^\fIk\fHy\fHS\fHD\fHT\fH\\\fHy\fHR\fH\\\fHF\fIm\fH^\fHS\fHT\fHz\fIg\fHp\fIk\fHn\fHv\fHR\fHU\fHS\fHc\fHA\fIk\fHp\fIk\fHn\fHZ\fHR\fHB\fHS\fH^\fHU\fHB\fHR\fH\\\fIl\fHp\fHR\fH{\fH\\\fHO\fH@\fHD\fHR\fHD\fIk\fHy\fIm\fHB\fHR\fH\\\fH@\fIa\fH^\fIe\fH{\fHB\fHR\fH^\fHS\fHy\fHB\fHU\fHS\fH^\fHR\fHF\fIo\fH[\fIa\fHL\fH@\fHN\fHP\fHH\fIk\fHA\fHR\fHp\fHF\fHR\fHy\fIa\fH^\fHS\fHy\fHs\fIa\fH\\\fIk\fHD\fHz\fHS\fH^\fHR\fHG\fHJ\fI`\fH\\\fHR\fHD\fHB\fHR\fHB\fH^\fIk\fHB\fHH\fHJ\fHR\fHD\fH@\fHR\fHp\fHR\fH\\\fHY\fHS\fHy\fHR\fHT\fHy\fIa\fHC\fIg\fHn\fHv\fHR\fHU\fHH\fIk\fHF\fHU\fIm\fHm\fHv\fH@\fHH\fHR\fHC\fHR\fHT\fHn\fHY\fHR\fHJ\fHJ\fIk\fHz\fHD\fIk\fHF\fHS\fHw\fH^\fIk\fHY\fHS\fHZ\fIk\fH[\fH\\\fHR\fHp\fIa\fHC\fHe\fHH\fIa\fHH\fH\\\fHB\fIm\fHn\fH@\fHd\fHJ\fIg\fHD\fIg\fHn\fHe\fHF\fHy\fH\\\fHO\fHF\fHN\fHP\fIk\fHn\fHT\fIa\fHI\fHS\fHH\fHG\fHS\fH^\fIa\fHB\fHB\fIm\fHz\fIa\fHC\fHi\fHv\fIa\fHw\fHR\fHw\fIn\fHs\fHH\fIl\fHT\fHn\fH{\fIl\fHH\fHp\fHR\fHc\fH{\fHR\fHY\fHS\fHA\fHR\fH{\fHt\fHO\fIa\fHs\fIk\fHJ\fIn\fHT\fH\\\fIk\fHJ\fHS\fHD\fIg\fHn\fHU\fHH\fIa\fHC\fHR\fHT\fIk\fHy\fIa\fHT\fH{\fHR\fHn\fHK\fIl\fHY\fHS\fHZ\fIa\fHY\fH\\\fHR\fHH\fIk\fHn\fHJ\fId\fHs\fIa\fHT\fHD\fHy\fIa\fHZ\fHR\fHT\fHR\fHB\fHD\fIk\fHi\fHJ\fHR\fH^\fHH\fH@\fHS\fHp\fH^\fIl\fHF\fIm\fH\\\fIn\fH[\fHU\fHS\fHn\fHJ\fIl\fHB\fHS\fHH\fIa\fH\\\fHy\fHY\fHS\fHH\fHR\fH\\\fIm\fHF\fHC\fIk\fHT\fIa\fHI\fHR\fHD\fHy\fH\\\fIg\fHM\fHP\fHB\fIm\fHy\fIa\fHH\fHC\fIg\fHp\fHD\fHR\fHy\fIo\fHF\fHC\fHR\fHF\fIg\fHT\fIa\fHs\fHt\fH\\\fIk\fH^\fIn\fHy\fHR\fH\\\fIa\fHC\fHY\fHS\fHv\fHR\fH\\\fHT\fIn\fHv\fHD\fHR\fHB\fIn\fH^\fIa\fHC\fHJ\fIk\fHz\fIk\fHn\fHU\fHB\fIk\fHZ\fHR\fHT\fIa\fHy\fIn\fH^\fHB\fId\fHn\fHD\fIk\fHH\fId\fHC\fHR\fH\\\fHp\fHS\fHT\fHy\fIkqpp({no!#wjwof>!.wzsf!#`lmwfmw>!wjwof!#`lmwfmw>!bw#wkf#pbnf#wjnf-ip!=?,p`qjsw=\t?!#nfwklg>!slpw!#?,psbm=?,b=?,oj=ufqwj`bo.bojdm9w,irvfqz-njm-ip!=-`oj`h+evm`wjlm+#pwzof>!sbggjmd.~*+*8\t?,p`qjsw=\t?,psbm=?b#kqfe>!?b#kqfe>!kwws9,,*8#qfwvqm#ebopf8wf{w.gf`lqbwjlm9#p`qloojmd>!ml!#alqgfq.`loobspf9bppl`jbwfg#tjwk#Abkbpb#JmglmfpjbFmdojpk#obmdvbdf?wf{w#{no9psb`f>-dje!#alqgfq>!3!?,algz=\t?,kwno=\tlufqeolt9kjggfm8jnd#pq`>!kwws9,,bggFufmwOjpwfmfqqfpslmpjaof#elq#p-ip!=?,p`qjsw=\t,ebuj`lm-j`l!#,=lsfqbwjmd#pzpwfn!#pwzof>!tjgwk92wbqdfw>!\\aobmh!=Pwbwf#Vmjufqpjwzwf{w.bojdm9ofew8\tgl`vnfmw-tqjwf+/#jm`ovgjmd#wkf#bqlvmg#wkf#tlqog*8\x0e\t?,p`qjsw=\x0e\t?!#pwzof>!kfjdkw98lufqeolt9kjggfmnlqf#jmelqnbwjlmbm#jmwfqmbwjlmbob#nfnafq#le#wkf#lmf#le#wkf#ejqpw`bm#af#elvmg#jm#?,gju=\t\n\n?,gju=\tgjpsobz9#mlmf8!=!#,=\t?ojmh#qfo>!\t##+evm`wjlm+*#xwkf#26wk#`fmwvqz-sqfufmwGfebvow+obqdf#mvnafq#le#Azybmwjmf#Fnsjqf-isd\x7fwkvna\x7fofew\x7fubpw#nbilqjwz#lenbilqjwz#le#wkf##bojdm>!`fmwfq!=Vmjufqpjwz#Sqfppglnjmbwfg#az#wkfPf`lmg#Tlqog#Tbqgjpwqjavwjlm#le#pwzof>!slpjwjlm9wkf#qfpw#le#wkf#`kbqb`wfqjyfg#az#qfo>!mleloolt!=gfqjufp#eqln#wkfqbwkfq#wkbm#wkf#b#`lnajmbwjlm#lepwzof>!tjgwk9233Fmdojpk.psfbhjmd`lnsvwfq#p`jfm`falqgfq>!3!#bow>!wkf#f{jpwfm`f#leGfnl`qbwj`#Sbqwz!#pwzof>!nbqdjm.Elq#wkjp#qfbplm/-ip!=?,p`qjsw=\t\npAzWbdMbnf+p*X3^ip!=?,p`qjsw=\x0e\t?-ip!=?,p`qjsw=\x0e\tojmh#qfo>!j`lm!#$#bow>$$#`obpp>$elqnbwjlm#le#wkfufqpjlmp#le#wkf#?,b=?,gju=?,gju=,sbdf=\t##?sbdf=\t?gju#`obpp>!`lmwaf`bnf#wkf#ejqpwabkbpb#Jmglmfpjbfmdojpk#+pjnsof*"y"W"W"["Q"U"V"@=i=l<^<\\=n=m<V<T<V<R<P<S<\\<Q<T<T=c<^<W=c<Y=n=m=c<x<R<]<\\<^<T=n=`=k<Y<W<R<^<Y<V<\\=l<\\<[<^<T=n<T=c<t<Q=n<Y=l<Q<Y=n<r=n<^<Y=n<T=n=`<Q<\\<S=l<T<P<Y=l<T<Q=n<Y=l<Q<Y=n<V<R=n<R=l<R<_<R=m=n=l<\\<Q<T=j=g<V<\\=k<Y=m=n<^<Y=o=m<W<R<^<T=c=i<S=l<R<]<W<Y<P=g<S<R<W=o=k<T=n=`=c<^<W=c=b=n=m=c<Q<\\<T<]<R<W<Y<Y<V<R<P<S<\\<Q<T=c<^<Q<T<P<\\<Q<T<Y=m=l<Y<X=m=n<^<\\4K5h5i5d4K4Z5f4U4K5h4]4J5f4_5f4E4K5h4K5j4F5n4K5h5i4X4K4]5o4K4F5o4K5h4_5f4K4]4K4F4K5h5i5o4F5d4D4E4K5h4_4U5d4C5f4E4K4A4Y4K4J5f4K4F4K5h4U4K5h5i5f4E4K5h4Y5d4F5f4K4F4K5h4K5j4F4]5j4F4K5h4F4Y4K5i5f5i4K5h4I4_5h4K5i5f4K5h5i4X4K4]5o4E4K5h5i4]4J5f4K4Fqlalwp!#`lmwfmw>!?gju#jg>!ellwfq!=wkf#Vmjwfg#Pwbwfp?jnd#pq`>!kwws9,,-isd\x7fqjdkw\x7fwkvna\x7f-ip!=?,p`qjsw=\x0e\t?ol`bwjlm-sqlwl`loeqbnfalqgfq>!3!#p!#,=\t?nfwb#mbnf>!?,b=?,gju=?,gju=?elmw.tfjdkw9alog8%rvlw8#bmg#%rvlw8gfsfmgjmd#lm#wkf#nbqdjm938sbggjmd9!#qfo>!mleloolt!#Sqfpjgfmw#le#wkf#wtfmwjfwk#`fmwvqzfujpjlm=\t##?,sbdfJmwfqmfw#F{solqfqb-bpzm`#>#wqvf8\x0e\tjmelqnbwjlm#balvw?gju#jg>!kfbgfq!=!#b`wjlm>!kwws9,,?b#kqfe>!kwwsp9,,?gju#jg>!`lmwfmw!?,gju=\x0e\t?,gju=\x0e\t?gfqjufg#eqln#wkf#?jnd#pq`>$kwws9,,b``lqgjmd#wl#wkf#\t?,algz=\t?,kwno=\tpwzof>!elmw.pjyf9p`qjsw#obmdvbdf>!Bqjbo/#Kfoufwj`b/?,b=?psbm#`obpp>!?,p`qjsw=?p`qjsw#slojwj`bo#sbqwjfpwg=?,wq=?,wbaof=?kqfe>!kwws9,,ttt-jmwfqsqfwbwjlm#leqfo>!pwzofpkffw!#gl`vnfmw-tqjwf+$?`kbqpfw>!vwe.;!=\tafdjmmjmd#le#wkf#qfufbofg#wkbw#wkfwfofujpjlm#pfqjfp!#qfo>!mleloolt!=#wbqdfw>!\\aobmh!=`objnjmd#wkbw#wkfkwws&0B&1E&1Ettt-nbmjefpwbwjlmp#leSqjnf#Njmjpwfq#lejmeovfm`fg#az#wkf`obpp>!`ofbqej{!=,gju=\x0e\t?,gju=\x0e\t\x0e\twkqff.gjnfmpjlmbo@kvq`k#le#Fmdobmgle#Mlqwk#@bqlojmbprvbqf#hjolnfwqfp-bggFufmwOjpwfmfqgjpwjm`w#eqln#wkf`lnnlmoz#hmltm#bpSklmfwj`#Boskbafwgf`obqfg#wkbw#wkf`lmwqloofg#az#wkfAfmibnjm#Eqbmhojmqlof.sobzjmd#dbnfwkf#Vmjufqpjwz#lejm#Tfpwfqm#Fvqlsfsfqplmbo#`lnsvwfqSqlif`w#Dvwfmafqdqfdbqgofpp#le#wkfkbp#affm#sqlslpfgwldfwkfq#tjwk#wkf=?,oj=?oj#`obpp>!jm#plnf#`lvmwqjfpnjm-ip!=?,p`qjsw=le#wkf#slsvobwjlmleej`jbo#obmdvbdf?jnd#pq`>!jnbdfp,jgfmwjejfg#az#wkfmbwvqbo#qfplvq`fp`obppjej`bwjlm#le`bm#af#`lmpjgfqfgrvbmwvn#nf`kbmj`pMfufqwkfofpp/#wkfnjoojlm#zfbqp#bdl?,algz=\x0e\t?,kwno=\x0e"y"W"W"["Q"U"V"@\twbhf#bgubmwbdf#lebmg/#b``lqgjmd#wlbwwqjavwfg#wl#wkfNj`qlplew#Tjmgltpwkf#ejqpw#`fmwvqzvmgfq#wkf#`lmwqlogju#`obpp>!kfbgfqpklqwoz#bewfq#wkfmlwbaof#f{`fswjlmwfmp#le#wklvpbmgppfufqbo#gjeefqfmwbqlvmg#wkf#tlqog-qfb`kjmd#njojwbqzjplobwfg#eqln#wkflsslpjwjlm#wl#wkfwkf#Log#WfpwbnfmwBeqj`bm#Bnfqj`bmpjmpfqwfg#jmwl#wkfpfsbqbwf#eqln#wkfnfwqlslojwbm#bqfbnbhfp#jw#slppjaofb`hmltofgdfg#wkbwbqdvbaoz#wkf#nlpwwzsf>!wf{w,`pp!=\twkf#JmwfqmbwjlmboB``lqgjmd#wl#wkf#sf>!wf{w,`pp!#,=\t`ljm`jgf#tjwk#wkfwtl.wkjqgp#le#wkfGvqjmd#wkjp#wjnf/gvqjmd#wkf#sfqjlgbmmlvm`fg#wkbw#kfwkf#jmwfqmbwjlmbobmg#nlqf#qf`fmwozafojfufg#wkbw#wkf`lmp`jlvpmfpp#bmgelqnfqoz#hmltm#bppvqqlvmgfg#az#wkfejqpw#bssfbqfg#jml``bpjlmbooz#vpfgslpjwjlm9baplovwf8!#wbqdfw>!\\aobmh!#slpjwjlm9qfobwjuf8wf{w.bojdm9`fmwfq8ib{,ojap,irvfqz,2-ab`hdqlvmg.`lolq9 wzsf>!bssoj`bwjlm,bmdvbdf!#`lmwfmw>!?nfwb#kwws.frvju>!Sqjub`z#Sloj`z?,b=f+!&0@p`qjsw#pq`>$!#wbqdfw>!\\aobmh!=Lm#wkf#lwkfq#kbmg/-isd\x7fwkvna\x7fqjdkw\x7f1?,gju=?gju#`obpp>!?gju#pwzof>!eolbw9mjmfwffmwk#`fmwvqz?,algz=\x0e\t?,kwno=\x0e\t?jnd#pq`>!kwws9,,p8wf{w.bojdm9`fmwfqelmw.tfjdkw9#alog8#B``lqgjmd#wl#wkf#gjeefqfm`f#afwtffm!#eqbnfalqgfq>!3!#!#pwzof>!slpjwjlm9ojmh#kqfe>!kwws9,,kwno7,ollpf-gwg!=\tgvqjmd#wkjp#sfqjlg?,wg=?,wq=?,wbaof=`olpfoz#qfobwfg#wlelq#wkf#ejqpw#wjnf8elmw.tfjdkw9alog8jmsvw#wzsf>!wf{w!#?psbm#pwzof>!elmw.lmqfbgzpwbwf`kbmdf\n?gju#`obpp>!`ofbqgl`vnfmw-ol`bwjlm-#Elq#f{bnsof/#wkf#b#tjgf#ubqjfwz#le#?"GL@WZSF#kwno=\x0e\t?%maps8%maps8%maps8!=?b#kqfe>!kwws9,,pwzof>!eolbw9ofew8`lm`fqmfg#tjwk#wkf>kwws&0B&1E&1Ettt-jm#slsvobq#`vowvqfwzsf>!wf{w,`pp!#,=jw#jp#slppjaof#wl#Kbqubqg#Vmjufqpjwzwzofpkffw!#kqfe>!,wkf#nbjm#`kbqb`wfqL{elqg#Vmjufqpjwz##mbnf>!hfztlqgp!#`pwzof>!wf{w.bojdm9wkf#Vmjwfg#Hjmdglnefgfqbo#dlufqmnfmw?gju#pwzof>!nbqdjm#gfsfmgjmd#lm#wkf#gfp`qjswjlm#le#wkf?gju#`obpp>!kfbgfq-njm-ip!=?,p`qjsw=gfpwqv`wjlm#le#wkfpojdkwoz#gjeefqfmwjm#b``lqgbm`f#tjwkwfof`lnnvmj`bwjlmpjmgj`bwfp#wkbw#wkfpklqwoz#wkfqfbewfqfpsf`jbooz#jm#wkf#Fvqlsfbm#`lvmwqjfpKltfufq/#wkfqf#bqfpq`>!kwws9,,pwbwj`pvddfpwfg#wkbw#wkf!#pq`>!kwws9,,ttt-b#obqdf#mvnafq#le#Wfof`lnnvmj`bwjlmp!#qfo>!mleloolt!#wKloz#Qlnbm#Fnsfqlqbonlpw#f{`ovpjufoz!#alqgfq>!3!#bow>!Pf`qfwbqz#le#Pwbwf`vonjmbwjmd#jm#wkf@JB#Tlqog#Eb`wallhwkf#nlpw#jnslqwbmwbmmjufqpbqz#le#wkfpwzof>!ab`hdqlvmg.?oj=?fn=?b#kqfe>!,wkf#Bwobmwj`#L`fbmpwqj`woz#psfbhjmd/pklqwoz#afelqf#wkfgjeefqfmw#wzsfp#lewkf#Lwwlnbm#Fnsjqf=?jnd#pq`>!kwws9,,Bm#Jmwqlgv`wjlm#wl`lmpfrvfm`f#le#wkfgfsbqwvqf#eqln#wkf@lmefgfqbwf#Pwbwfpjmgjdfmlvp#sflsofpSql`ffgjmdp#le#wkfjmelqnbwjlm#lm#wkfwkflqjfp#kbuf#affmjmuloufnfmw#jm#wkfgjujgfg#jmwl#wkqffbgib`fmw#`lvmwqjfpjp#qfpslmpjaof#elqgjpplovwjlm#le#wkf`loobalqbwjlm#tjwktjgfoz#qfdbqgfg#bpkjp#`lmwfnslqbqjfpelvmgjmd#nfnafq#leGlnjmj`bm#Qfsvaoj`dfmfqbooz#b``fswfgwkf#slppjajojwz#lebqf#bopl#bubjobaofvmgfq#`lmpwqv`wjlmqfpwlqbwjlm#le#wkfwkf#dfmfqbo#svaoj`jp#bonlpw#fmwjqfozsbppfp#wkqlvdk#wkfkbp#affm#pvddfpwfg`lnsvwfq#bmg#ujgflDfqnbmj`#obmdvbdfp#b``lqgjmd#wl#wkf#gjeefqfmw#eqln#wkfpklqwoz#bewfqtbqgpkqfe>!kwwsp9,,ttt-qf`fmw#gfufolsnfmwAlbqg#le#Gjqf`wlqp?gju#`obpp>!pfbq`k\x7f#?b#kqfe>!kwws9,,Jm#sbqwj`vobq/#wkfNvowjsof#ellwmlwfplq#lwkfq#pvapwbm`fwklvpbmgp#le#zfbqpwqbmpobwjlm#le#wkf?,gju=\x0e\t?,gju=\x0e\t\x0e\t?b#kqfe>!jmgf{-skstbp#fpwbaojpkfg#jmnjm-ip!=?,p`qjsw=\tsbqwj`jsbwf#jm#wkfb#pwqlmd#jmeovfm`fpwzof>!nbqdjm.wls9qfsqfpfmwfg#az#wkfdqbgvbwfg#eqln#wkfWqbgjwjlmbooz/#wkfFofnfmw+!p`qjsw!*8Kltfufq/#pjm`f#wkf,gju=\t?,gju=\t?gju#ofew8#nbqdjm.ofew9sqlwf`wjlm#bdbjmpw38#ufqwj`bo.bojdm9Vmelqwvmbwfoz/#wkfwzsf>!jnbdf,{.j`lm,gju=\t?gju#`obpp>!#`obpp>!`ofbqej{!=?gju#`obpp>!ellwfq\n\n?,gju=\t\n\n?,gju=\twkf#nlwjlm#sj`wvqf<}=f<W<_<\\=l=m<V<T<]=f<W<_<\\=l=m<V<T<H<Y<X<Y=l<\\=j<T<T<Q<Y=m<V<R<W=`<V<R=m<R<R<]=e<Y<Q<T<Y=m<R<R<]=e<Y<Q<T=c<S=l<R<_=l<\\<P<P=g<r=n<S=l<\\<^<T=n=`<]<Y=m<S<W<\\=n<Q<R<P<\\=n<Y=l<T<\\<W=g<S<R<[<^<R<W=c<Y=n<S<R=m<W<Y<X<Q<T<Y=l<\\<[<W<T=k<Q=g=i<S=l<R<X=o<V=j<T<T<S=l<R<_=l<\\<P<P<\\<S<R<W<Q<R=m=n=`=b<Q<\\=i<R<X<T=n=m=c<T<[<]=l<\\<Q<Q<R<Y<Q<\\=m<Y<W<Y<Q<T=c<T<[<P<Y<Q<Y<Q<T=c<V<\\=n<Y<_<R=l<T<T<|<W<Y<V=m<\\<Q<X=l\fHJ\fIa\fHY\fHR\fH\\\fHR\fHB\fId\fHD\fIm\fHi\fH^\fHF\fIa\fH\\\fHJ\fHR\fHD\fHA\fHR\fH\\\fHH\fIl\fHC\fHi\fHD\fIm\fHJ\fIk\fHZ\fHU\fHS\fHD\fIa\fHJ\fIl\fHk\fHn\fHM\fHS\fHC\fHR\fHJ\fHS\fH^\fIa\fH^\fIl\fHi\fHK\fHS\fHy\fHR\fH\\\fHY\fIl\fHM\fHS\fHC\fIg\fHv\fHS\fHs\fIa\fHL\fIk\fHT\fHB\fHR\fHv\fHR\fH\\\fHp\fHn\fHy\fIa\fHZ\fHD\fHJ\fIm\fHD\fHS\fHC\fHR\fHF\fIa\fH\\\fHC\fIg\fH{\fHi\fHD\fIm\fHT\fHR\fH\\\fH}\fHD\fH^\fHR\fHk\fHD\fHF\fHR\fH\\\fIa\fHs\fIl\fHZ\fH\\\fIa\fHH\fIg\fHn\fH^\fIg\fHy\fHT\fHA\fHR\fHG\fHP\fIa\fH^\fId\fHZ\fHZ\fH\\\fIa\fHH\fIk\fHn\fHF\fIa\fH\\\fHJ\fIk\fHZ\fHF\fIa\fH^\fIk\fHC\fH\\\fHy\fIk\fHn\fHJ\fIa\fH\\\fHT\fIa\fHI\fHS\fHH\fHS\fHe\fHH\fIa\fHF\fHR\fHJ\fHe\fHD\fIa\fHU\fIk\fHn\fHv\fHS\fHs\fIa\fHL\fHR\fHC\fHR\fHH\fIa\fH\\\fHR\fHp\fIa\fHC\fHR\fHJ\fHR\fHF\fIm\fH\\\fHR\fHD\fIk\fHp\fIg\fHM\fHP\fIk\fHn\fHi\fHD\fIm\fHY\fHR\fHJ\fHZ\fIa\fH\\\fIk\fHO\fIl\fHZ\fHS\fHy\fIa\fH[\fHR\fHT\fH\\\fHy\fHR\fH\\\fIl\fHT\fHn\fH{\fIa\fH\\\fHU\fHF\fH\\\fHS\fHO\fHR\fHB\fH@\fIa\fH\\\fHR\fHn\fHM\fH@\fHv\fIa\fHv\fIg\fHn\fHe\fHF\fH^\fH@\fIa\fHK\fHB\fHn\fHH\fIa\fH\\\fIl\fHT\fHn\fHF\fH\\\fIa\fHy\fHe\fHB\fIa\fHB\fIl\fHJ\fHB\fHR\fHK\fIa\fHC\fHB\fHT\fHU\fHR\fHC\fHH\fHR\fHZ\fH@\fIa\fHJ\fIg\fHn\fHB\fIl\fHM\fHS\fHC\fHR\fHj\fHd\fHF\fIl\fHc\fH^\fHB\fIg\fH@\fHR\fHk\fH^\fHT\fHn\fHz\fIa\fHC\fHR\fHj\fHF\fH\\\fIk\fHZ\fHD\fHi\fHD\fIm\fH@\fHn\fHK\fH@\fHR\fHp\fHP\fHR\fH\\\fHD\fHY\fIl\fHD\fHH\fHB\fHF\fIa\fH\\\fHB\fIm\fHz\fHF\fIa\fH\\\fHZ\fIa\fHD\fHF\fH\\\fHS\fHY\fHR\fH\\\fHD\fIm\fHy\fHT\fHR\fHD\fHT\fHB\fH\\\fIa\fHI\fHD\fHj\fHC\fIg\fHp\fHS\fHH\fHT\fIg\fHB\fHY\fHR\fH\\4K5h5i4X4K4]5o4K4F4K5h5i5j4F4C5f4K4F4K5h5o5i4D5f5d4F4]4K5h5i4X4K5k4C4K4F4U4C4C4K5h4^5d4K4]4U4C4C4K5h4]4C5d4C4K5h4I4_5h4K5i5f4E4K5h5m5d4F5d4X5d4D4K5h5i4_4K4D5n4K4F4K5h5i4U5h5d5i4K4F4K5h5i4_5h4_5h4K4F4K5h4@4]4K5m5f5o4_4K5h4K4_5h4K5i5f4E4K5h4K4F4Y4K5h4K4Fhfztlqgp!#`lmwfmw>!t0-lqd,2:::,{kwno!=?b#wbqdfw>!\\aobmh!#wf{w,kwno8#`kbqpfw>!#wbqdfw>!\\aobmh!=?wbaof#`foosbggjmd>!bvwl`lnsofwf>!lee!#wf{w.bojdm9#`fmwfq8wl#obpw#ufqpjlm#az#ab`hdqlvmg.`lolq9# !#kqfe>!kwws9,,ttt-,gju=?,gju=?gju#jg>?b#kqfe>! !#`obpp>!!=?jnd#pq`>!kwws9,,`qjsw!#pq`>!kwws9,,\t?p`qjsw#obmdvbdf>!,,FM!#!kwws9,,ttt-tfm`lgfVQJ@lnslmfmw+!#kqfe>!ibubp`qjsw9?gju#`obpp>!`lmwfmwgl`vnfmw-tqjwf+$?p`slpjwjlm9#baplovwf8p`qjsw#pq`>!kwws9,,#pwzof>!nbqdjm.wls9-njm-ip!=?,p`qjsw=\t?,gju=\t?gju#`obpp>!t0-lqd,2:::,{kwno!#\t\x0e\t?,algz=\x0e\t?,kwno=gjpwjm`wjlm#afwtffm,!#wbqdfw>!\\aobmh!=?ojmh#kqfe>!kwws9,,fm`lgjmd>!vwe.;!<=\tt-bggFufmwOjpwfmfq<b`wjlm>!kwws9,,ttt-j`lm!#kqfe>!kwws9,,#pwzof>!ab`hdqlvmg9wzsf>!wf{w,`pp!#,=\tnfwb#sqlsfqwz>!ld9w?jmsvw#wzsf>!wf{w!##pwzof>!wf{w.bojdm9wkf#gfufolsnfmw#le#wzofpkffw!#wzsf>!wfkwno8#`kbqpfw>vwe.;jp#`lmpjgfqfg#wl#afwbaof#tjgwk>!233&!#Jm#bggjwjlm#wl#wkf#`lmwqjavwfg#wl#wkf#gjeefqfm`fp#afwtffmgfufolsnfmw#le#wkf#Jw#jp#jnslqwbmw#wl#?,p`qjsw=\t\t?p`qjsw##pwzof>!elmw.pjyf92=?,psbm=?psbm#jg>daOjaqbqz#le#@lmdqfpp?jnd#pq`>!kwws9,,jnFmdojpk#wqbmpobwjlmB`bgfnz#le#P`jfm`fpgju#pwzof>!gjpsobz9`lmpwqv`wjlm#le#wkf-dfwFofnfmwAzJg+jg*jm#`lmivm`wjlm#tjwkFofnfmw+$p`qjsw$*8#?nfwb#sqlsfqwz>!ld9<}=f<W<_<\\=l=m<V<T\t#wzsf>!wf{w!#mbnf>!=Sqjub`z#Sloj`z?,b=bgnjmjpwfqfg#az#wkffmbaofPjmdofQfrvfpwpwzof>%rvlw8nbqdjm9?,gju=?,gju=?,gju=?=?jnd#pq`>!kwws9,,j#pwzof>%rvlw8eolbw9qfefqqfg#wl#bp#wkf#wlwbo#slsvobwjlm#lejm#Tbpkjmdwlm/#G-@-#pwzof>!ab`hdqlvmg.bnlmd#lwkfq#wkjmdp/lqdbmjybwjlm#le#wkfsbqwj`jsbwfg#jm#wkfwkf#jmwqlgv`wjlm#lejgfmwjejfg#tjwk#wkfej`wjlmbo#`kbqb`wfq#L{elqg#Vmjufqpjwz#njpvmgfqpwbmgjmd#leWkfqf#bqf/#kltfufq/pwzofpkffw!#kqfe>!,@lovnajb#Vmjufqpjwzf{sbmgfg#wl#jm`ovgfvpvbooz#qfefqqfg#wljmgj`bwjmd#wkbw#wkfkbuf#pvddfpwfg#wkbwbeejojbwfg#tjwk#wkf`lqqfobwjlm#afwtffmmvnafq#le#gjeefqfmw=?,wg=?,wq=?,wbaof=Qfsvaoj`#le#Jqfobmg\t?,p`qjsw=\t?p`qjsw#vmgfq#wkf#jmeovfm`f`lmwqjavwjlm#wl#wkfLeej`jbo#tfapjwf#lekfbgrvbqwfqp#le#wkf`fmwfqfg#bqlvmg#wkfjnsoj`bwjlmp#le#wkfkbuf#affm#gfufolsfgEfgfqbo#Qfsvaoj`#leaf`bnf#jm`qfbpjmdoz`lmwjmvbwjlm#le#wkfMlwf/#kltfufq/#wkbwpjnjobq#wl#wkbw#le#`bsbajojwjfp#le#wkfb``lqgbm`f#tjwk#wkfsbqwj`jsbmwp#jm#wkfevqwkfq#gfufolsnfmwvmgfq#wkf#gjqf`wjlmjp#lewfm#`lmpjgfqfgkjp#zlvmdfq#aqlwkfq?,wg=?,wq=?,wbaof=?b#kwws.frvju>![.VB.skzpj`bo#sqlsfqwjfple#Aqjwjpk#@lovnajbkbp#affm#`qjwj`jyfg+tjwk#wkf#f{`fswjlmrvfpwjlmp#balvw#wkfsbppjmd#wkqlvdk#wkf3!#`foosbggjmd>!3!#wklvpbmgp#le#sflsofqfgjqf`wp#kfqf-#Elqkbuf#`kjogqfm#vmgfq&0F&0@,p`qjsw&0F!**8?b#kqfe>!kwws9,,ttt-?oj=?b#kqfe>!kwws9,,pjwf\\mbnf!#`lmwfmw>!wf{w.gf`lqbwjlm9mlmfpwzof>!gjpsobz9#mlmf?nfwb#kwws.frvju>![.mft#Gbwf+*-dfwWjnf+*#wzsf>!jnbdf,{.j`lm!?,psbm=?psbm#`obpp>!obmdvbdf>!ibubp`qjswtjmglt-ol`bwjlm-kqfe?b#kqfe>!ibubp`qjsw9..=\x0e\t?p`qjsw#wzsf>!w?b#kqfe>$kwws9,,ttt-klqw`vw#j`lm!#kqfe>!?,gju=\x0e\t?gju#`obpp>!?p`qjsw#pq`>!kwws9,,!#qfo>!pwzofpkffw!#w?,gju=\t?p`qjsw#wzsf>,b=#?b#kqfe>!kwws9,,#booltWqbmpsbqfm`z>![.VB.@lnsbwjaof!#`lmqfobwjlmpkjs#afwtffm\t?,p`qjsw=\x0e\t?p`qjsw#?,b=?,oj=?,vo=?,gju=bppl`jbwfg#tjwk#wkf#sqldqbnnjmd#obmdvbdf?,b=?b#kqfe>!kwws9,,?,b=?,oj=?oj#`obpp>!elqn#b`wjlm>!kwws9,,?gju#pwzof>!gjpsobz9wzsf>!wf{w!#mbnf>!r!?wbaof#tjgwk>!233&!#ab`hdqlvmg.slpjwjlm9!#alqgfq>!3!#tjgwk>!qfo>!pklqw`vw#j`lm!#k5=?vo=?oj=?b#kqfe>!##?nfwb#kwws.frvju>!`pp!#nfgjb>!p`qffm!#qfpslmpjaof#elq#wkf#!#wzsf>!bssoj`bwjlm,!#pwzof>!ab`hdqlvmg.kwno8#`kbqpfw>vwe.;!#booltwqbmpsbqfm`z>!pwzofpkffw!#wzsf>!wf\x0e\t?nfwb#kwws.frvju>!=?,psbm=?psbm#`obpp>!3!#`foopsb`jmd>!3!=8\t?,p`qjsw=\t?p`qjsw#plnfwjnfp#`boofg#wkfglfp#mlw#mf`fppbqjozElq#nlqf#jmelqnbwjlmbw#wkf#afdjmmjmd#le#?"GL@WZSF#kwno=?kwnosbqwj`vobqoz#jm#wkf#wzsf>!kjggfm!#mbnf>!ibubp`qjsw9uljg+3*8!feef`wjufmfpp#le#wkf#bvwl`lnsofwf>!lee!#dfmfqbooz#`lmpjgfqfg=?jmsvw#wzsf>!wf{w!#!=?,p`qjsw=\x0e\t?p`qjswwkqlvdklvw#wkf#tlqog`lnnlm#njp`lm`fswjlmbppl`jbwjlm#tjwk#wkf?,gju=\t?,gju=\t?gju#`gvqjmd#kjp#ojefwjnf/`lqqfpslmgjmd#wl#wkfwzsf>!jnbdf,{.j`lm!#bm#jm`qfbpjmd#mvnafqgjsolnbwj`#qfobwjlmpbqf#lewfm#`lmpjgfqfgnfwb#`kbqpfw>!vwe.;!#?jmsvw#wzsf>!wf{w!#f{bnsofp#jm`ovgf#wkf!=?jnd#pq`>!kwws9,,jsbqwj`jsbwjlm#jm#wkfwkf#fpwbaojpknfmw#le\t?,gju=\t?gju#`obpp>!%bns8maps8%bns8maps8wl#gfwfqnjmf#tkfwkfqrvjwf#gjeefqfmw#eqlnnbqhfg#wkf#afdjmmjmdgjpwbm`f#afwtffm#wkf`lmwqjavwjlmp#wl#wkf`lmeoj`w#afwtffm#wkftjgfoz#`lmpjgfqfg#wltbp#lmf#le#wkf#ejqpwtjwk#ubqzjmd#gfdqffpkbuf#psf`vobwfg#wkbw+gl`vnfmw-dfwFofnfmwsbqwj`jsbwjmd#jm#wkflqjdjmbooz#gfufolsfgfwb#`kbqpfw>!vwe.;!=#wzsf>!wf{w,`pp!#,=\tjmwfq`kbmdfbaoz#tjwknlqf#`olpfoz#qfobwfgpl`jbo#bmg#slojwj`bowkbw#tlvog#lwkfqtjpfsfqsfmgj`vobq#wl#wkfpwzof#wzsf>!wf{w,`ppwzsf>!pvanjw!#mbnf>!ebnjojfp#qfpjgjmd#jmgfufolsjmd#`lvmwqjfp`lnsvwfq#sqldqbnnjmdf`lmlnj`#gfufolsnfmwgfwfqnjmbwjlm#le#wkfelq#nlqf#jmelqnbwjlmlm#pfufqbo#l``bpjlmpslqwvdv/Fp#+Fvqlsfv*<O<V=l<\\={<Q=m=`<V<\\=o<V=l<\\={<Q=m=`<V<\\<L<R=m=m<T<U=m<V<R<U<P<\\=n<Y=l<T<\\<W<R<^<T<Q=h<R=l<P<\\=j<T<T=o<S=l<\\<^<W<Y<Q<T=c<Q<Y<R<]=i<R<X<T<P<R<T<Q=h<R=l<P<\\=j<T=c<t<Q=h<R=l<P<\\=j<T=c<L<Y=m<S=o<]<W<T<V<T<V<R<W<T=k<Y=m=n<^<R<T<Q=h<R=l<P<\\=j<T=b=n<Y=l=l<T=n<R=l<T<T<X<R=m=n<\\=n<R=k<Q<R4K5h5i4F5d4K4@4C5d5j4K5h4K4X4F4]4K5o4K4F4K5h4K5n4F4]4K4A4K4Fkwno8#`kbqpfw>VWE.;!#pfwWjnflvw+evm`wjlm+*gjpsobz9jmojmf.aol`h8?jmsvw#wzsf>!pvanjw!#wzsf#>#$wf{w,ibubp`qj?jnd#pq`>!kwws9,,ttt-!#!kwws9,,ttt-t0-lqd,pklqw`vw#j`lm!#kqfe>!!#bvwl`lnsofwf>!lee!#?,b=?,gju=?gju#`obpp>?,b=?,oj=\t?oj#`obpp>!`pp!#wzsf>!wf{w,`pp!#?elqn#b`wjlm>!kwws9,,{w,`pp!#kqfe>!kwws9,,ojmh#qfo>!bowfqmbwf!#\x0e\t?p`qjsw#wzsf>!wf{w,#lm`oj`h>!ibubp`qjsw9+mft#Gbwf*-dfwWjnf+*~kfjdkw>!2!#tjgwk>!2!#Sflsof$p#Qfsvaoj`#le##?b#kqfe>!kwws9,,ttt-wf{w.gf`lqbwjlm9vmgfqwkf#afdjmmjmd#le#wkf#?,gju=\t?,gju=\t?,gju=\tfpwbaojpknfmw#le#wkf#?,gju=?,gju=?,gju=?,g ujftslqwxnjm.kfjdkw9\t?p`qjsw#pq`>!kwws9,,lswjlm=?lswjlm#ubovf>lewfm#qfefqqfg#wl#bp#,lswjlm=\t?lswjlm#ubov?"GL@WZSF#kwno=\t?"..XJmwfqmbwjlmbo#Bjqslqw=\t?b#kqfe>!kwws9,,ttt?,b=?b#kqfe>!kwws9,,t\fTL\fT^\fTE\fT^\fUh\fT{\fTN\roI\ro|\roL\ro{\roO\rov\rot\nAO\x05Gx\bTA\nzk#+\vUm\x05Gx*\fHD\fHS\fH\\\fIa\fHJ\fIk\fHZ\fHM\fHR\fHe\fHD\fH^\fIg\fHM\fHy\fIa\fH[\fIk\fHH\fIa\fH\\\fHp\fHR\fHD\fHy\fHR\fH\\\fIl\fHT\fHn\fH@\fHn\fHK\fHS\fHH\fHT\fIa\fHI\fHR\fHF\fHD\fHR\fHT\fIa\fHY\fIl\fHy\fHR\fH\\\fHT\fHn\fHT\fIa\fHy\fH\\\fHO\fHT\fHR\fHB\fH{\fIa\fH\\\fIl\fHv\fHS\fHs\fIa\fHL\fIg\fHn\fHY\fHS\fHp\fIa\fHr\fHR\fHD\fHi\fHB\fIk\fH\\\fHS\fHy\fHR\fHY\fHS\fHA\fHS\fHD\fIa\fHD\fH{\fHR\fHM\fHS\fHC\fHR\fHm\fHy\fIa\fHC\fIg\fHn\fHy\fHS\fHT\fIm\fH\\\fHy\fIa\fH[\fHR\fHF\fHU\fIm\fHm\fHv\fHH\fIl\fHF\fIa\fH\\\fH@\fHn\fHK\fHD\fHs\fHS\fHF\fIa\fHF\fHO\fIl\fHy\fIa\fH\\\fHS\fHy\fIk\fHs\fHF\fIa\fH\\\fHR\fH\\\fHn\fHA\fHF\fIa\fH\\\fHR\fHF\fIa\fHH\fHB\fHR\fH^\fHS\fHy\fIg\fHn\fH\\\fHG\fHP\fIa\fHH\fHR\fH\\\fHD\fHS\fH\\\fIa\fHB\fHR\fHO\fH^\fHS\fHB\fHS\fHs\fIk\fHMgfp`qjswjlm!#`lmwfmw>!gl`vnfmw-ol`bwjlm-sqlw-dfwFofnfmwpAzWbdMbnf+?"GL@WZSF#kwno=\t?kwno#?nfwb#`kbqpfw>!vwe.;!=9vqo!#`lmwfmw>!kwws9,,-`pp!#qfo>!pwzofpkffw!pwzof#wzsf>!wf{w,`pp!=wzsf>!wf{w,`pp!#kqfe>!t0-lqd,2:::,{kwno!#{nowzsf>!wf{w,ibubp`qjsw!#nfwklg>!dfw!#b`wjlm>!ojmh#qfo>!pwzofpkffw!##>#gl`vnfmw-dfwFofnfmwwzsf>!jnbdf,{.j`lm!#,=`foosbggjmd>!3!#`foops-`pp!#wzsf>!wf{w,`pp!#?,b=?,oj=?oj=?b#kqfe>!!#tjgwk>!2!#kfjdkw>!2!!=?b#kqfe>!kwws9,,ttt-pwzof>!gjpsobz9mlmf8!=bowfqmbwf!#wzsf>!bssoj.,,T0@,,GWG#[KWNO#2-3#foopsb`jmd>!3!#`foosbg#wzsf>!kjggfm!#ubovf>!,b=%maps8?psbm#qlof>!p\t?jmsvw#wzsf>!kjggfm!#obmdvbdf>!IbubP`qjsw!##gl`vnfmw-dfwFofnfmwpAd>!3!#`foopsb`jmd>!3!#zsf>!wf{w,`pp!#nfgjb>!wzsf>$wf{w,ibubp`qjsw$tjwk#wkf#f{`fswjlm#le#zsf>!wf{w,`pp!#qfo>!pw#kfjdkw>!2!#tjgwk>!2!#>$(fm`lgfVQJ@lnslmfmw+?ojmh#qfo>!bowfqmbwf!#\talgz/#wq/#jmsvw/#wf{wnfwb#mbnf>!qlalwp!#`lmnfwklg>!slpw!#b`wjlm>!=\t?b#kqfe>!kwws9,,ttt-`pp!#qfo>!pwzofpkffw!#?,gju=?,gju=?gju#`obppobmdvbdf>!ibubp`qjsw!=bqjb.kjggfm>!wqvf!=.[?qjsw!#wzsf>!wf{w,ibubpo>38~*+*8\t+evm`wjlm+*xab`hdqlvmg.jnbdf9#vqo+,b=?,oj=?oj=?b#kqfe>!k\n\n?oj=?b#kqfe>!kwws9,,bwlq!#bqjb.kjggfm>!wqv=#?b#kqfe>!kwws9,,ttt-obmdvbdf>!ibubp`qjsw!#,lswjlm=\t?lswjlm#ubovf,gju=?,gju=?gju#`obpp>qbwlq!#bqjb.kjggfm>!wqf>+mft#Gbwf*-dfwWjnf+*slqwvdv/Fp#+gl#Aqbpjo*<R=l<_<\\<Q<T<[<\\=j<T<T<^<R<[<P<R<Z<Q<R=m=n=`<R<]=l<\\<[<R<^<\\<Q<T=c=l<Y<_<T=m=n=l<\\=j<T<T<^<R<[<P<R<Z<Q<R=m=n<T<R<]=c<[<\\=n<Y<W=`<Q<\\?"GL@WZSF#kwno#SVAOJ@#!mw.Wzsf!#`lmwfmw>!wf{w,?nfwb#kwws.frvju>!@lmwfqbmpjwjlmbo,,FM!#!kwws9?kwno#{nomp>!kwws9,,ttt.,,T0@,,GWG#[KWNO#2-3#WGWG,{kwno2.wqbmpjwjlmbo,,ttt-t0-lqd,WQ,{kwno2,sf#>#$wf{w,ibubp`qjsw$8?nfwb#mbnf>!gfp`qjswjlmsbqfmwMlgf-jmpfqwAfelqf?jmsvw#wzsf>!kjggfm!#mbip!#wzsf>!wf{w,ibubp`qj+gl`vnfmw*-qfbgz+evm`wjp`qjsw#wzsf>!wf{w,ibubpjnbdf!#`lmwfmw>!kwws9,,VB.@lnsbwjaof!#`lmwfmw>wno8#`kbqpfw>vwe.;!#,=\tojmh#qfo>!pklqw`vw#j`lm?ojmh#qfo>!pwzofpkffw!#?,p`qjsw=\t?p`qjsw#wzsf>>#gl`vnfmw-`qfbwfFofnfm?b#wbqdfw>!\\aobmh!#kqfe>#gl`vnfmw-dfwFofnfmwpAjmsvw#wzsf>!wf{w!#mbnf>b-wzsf#>#$wf{w,ibubp`qjmsvw#wzsf>!kjggfm!#mbnfkwno8#`kbqpfw>vwe.;!#,=gwg!=\t?kwno#{nomp>!kwws.,,T0@,,GWG#KWNO#7-32#WfmwpAzWbdMbnf+$p`qjsw$*jmsvw#wzsf>!kjggfm!#mbn?p`qjsw#wzsf>!wf{w,ibubp!#pwzof>!gjpsobz9mlmf8!=gl`vnfmw-dfwFofnfmwAzJg+>gl`vnfmw-`qfbwfFofnfmw+$#wzsf>$wf{w,ibubp`qjsw$jmsvw#wzsf>!wf{w!#mbnf>!g-dfwFofnfmwpAzWbdMbnf+pmj`bo!#kqfe>!kwws9,,ttt-@,,GWG#KWNO#7-32#Wqbmpjw?pwzof#wzsf>!wf{w,`pp!=\t\t?pwzof#wzsf>!wf{w,`pp!=jlmbo-gwg!=\t?kwno#{nomp>kwws.frvju>!@lmwfmw.Wzsfgjmd>!3!#`foopsb`jmd>!3!kwno8#`kbqpfw>vwe.;!#,=\t#pwzof>!gjpsobz9mlmf8!=??oj=?b#kqfe>!kwws9,,ttt-#wzsf>$wf{w,ibubp`qjsw$=<X<Y=c=n<Y<W=`<Q<R=m=n<T=m<R<R=n<^<Y=n=m=n<^<T<T<S=l<R<T<[<^<R<X=m=n<^<\\<]<Y<[<R<S<\\=m<Q<R=m=n<T\fHF\fIm\fHT\fIa\fHH\fHS\fHy\fHR\fHy\fHR\fHn\fH{\fIa\fH\\\fIk\fHT\fHe\fHD\fIa\fHU\fIg\fHn\fHD\fIk\fHY\fHS\fHK\fHR\fHD\fHT\fHA\fHR\fHG\fHS\fHy\fIa\fHT\fHS\fHn\fH{\fHT\fIm\fH\\\fHy\fIa\fH[\fHS\fHH\fHy\fIe\fHF\fIl\fH\\\fHR\fHk\fHs\fHY\fHS\fHp\fIa\fHr\fHR\fHF\fHD\fHy\fHR\fH\\\fIa\fH\\\fHY\fHR\fHd\fHT\fHy\fIa\fH\\\fHS\fHC\fHH\fHR',"\u06f7%\u018c'T%\x85'W%\xd7%O%g%\xa6&\u0193%\u01e5&>&*&'&^&\x88\u0178\u0c3e&\u01ad&\u0192&)&^&%&'&\x82&P&1&\xb1&3&]&m&u&E&t&C&\xcf&V&V&/&>&6&\u0f76\u177co&p&@&E&M&P&x&@&F&e&\xcc&7&:&(&D&0&C&)&.&F&-&1&(&L&F&1\u025e*\u03ea\u21f3&\u1372&K&;&)&E&H&P&0&?&9&V&\x81&-&v&a&,&E&)&?&=&'&'&B&\u0d2e&\u0503&\u0316*&*8&%&%&&&%,)&\x9a&>&\x86&7&]&F&2&>&J&6&n&2&%&?&\x8e&2&6&J&g&-&0&,&*&J&*&O&)&6&(&<&B&N&.&P&@&2&.&W&M&%\u053c\x84(,(<&,&\u03da&\u18c7&-&,(%&(&%&(\u013b0&X&D&\x81&j&'&J&(&.&B&3&Z&R&h&3&E&E&<\xc6-\u0360\u1ef3&%8?&@&,&Z&@&0&J&,&^&x&_&6&C&6&C\u072c\u2a25&f&-&-&-&-&,&J&2&8&z&8&C&Y&8&-&d&\u1e78\xcc-&7&1&F&7&t&W&7&I&.&.&^&=\u0f9c\u19d3&8(>&/&/&\u077b')'\u1065')'%@/&0&%\u043e\u09c0*&*@&C\u053d\u05d4\u0274\u05eb4\u0dd7\u071a\u04d16\u0d84&/\u0178\u0303Z&*%\u0246\u03ff&\u0134&1\xa8\u04b4\u0174",w,"AAAAKKLLKKKKKJJIHHIHHGGFF"),function(f,w){const b=$,j=ff;for(let f=0;f<w.length;++f)j[f]=w[f];let l=0;for(let f=0;f<w.length;++f){b[f]=l;const w=j[f];0!==w&&(l+=f<<(31&w))}for(let f=w.length;f<32;++f)b[f]=l;N=f}(f,w)}function wf(f){this.data=new Int8Array(0),this.offset=0,this.data=f}function bf(f,w,b,j){if(null===f.input)return-1;const l=f.input,m=Math.min(l.offset+j,l.data.length),p=m-l.offset;return w.set(l.data.subarray(l.offset,m),b),l.offset+=p,p}function jf(f){const w=f.length,b=new Int32Array(w);for(let j=0;j<w;++j)b[j]=f.charCodeAt(j);return b}function lf(f,w){if(w>=0)return w;throw f.j>=0&&(f.j=w),new Error("Brotli error code: "+w)}return function(f,w){let b=new L;if(b.input=new wf(f),t(b),w){let f=w.customDictionary;f&&function(f,w){1!==f.j?lf(f,-24):(0===f.Qf&&(f.yf=new Array(16),f.af=new Int32Array(16),f.df=-1),15===f.Qf?lf(f,-27):(f.yf[f.Qf]=w,f.Qf++,f.ef+=w.length,f.af[f.Qf]=f.ef))}(b,f)}let j=0,l=[];for(;;){let f=new Int8Array(16384);if(l.push(f),b.kf=f,b.sf=0,b.pf=16384,b.qf=0,F(b),j+=b.qf,b.qf<16384)break}!function(f){0===f.j?lf(f,-25):f.j>0&&(f.j=11)}(b),function(f){f.input=new wf(new Int8Array(0))}(b);let m=new Int8Array(j),p=0;for(let f=0;f<l.length;++f){let w=l[f],b=Math.min(j,p+16384)-p;b<16384?m.set(w.subarray(0,b),p):m.set(w,p),p+=b}return m}})();
        return BrotliDecode;
    }

    onDomReady(bootDomFeatures);
})();
