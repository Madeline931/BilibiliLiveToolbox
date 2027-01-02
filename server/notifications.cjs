'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');

const AUMID = 'local.bilibili.live-toolbox';
const APP_DISPLAY_NAME = 'B站直播工具箱';
const PROTOCOL_SCHEME = 'bltbox';
const REPO_SLUG = 'Madeline931/BilibiliLiveToolbox';
const RELEASES_API = `https://api.github.com/repos/${REPO_SLUG}/releases/latest`;
const RELEASES_PAGE = `https://github.com/${REPO_SLUG}/releases`;

const DEFAULT_NOTIFY_PREFS = Object.freeze({
    enabled: true,
    liveStart: true,
    liveEnd: false,
    dndEnabled: false,
    dndStart: '00:00',
    dndEnd: '08:00',
    sound: true,
    cooldownSec: 60
});

const DEFAULT_DESKTOP_PREFS = Object.freeze({
    closeAction: 'tray'
});

function writeJsonAtomic(filePath, data) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const stage = filePath + '.' + randomUUID() + '.tmp';
    fs.writeFileSync(stage, JSON.stringify(data, null, 2), { flag: 'wx', mode: 0o600 });
    try {
        fs.renameSync(stage, filePath);
    } catch (err) {
        try { fs.rmSync(stage, { force: true }); } catch {}
        throw err;
    }
}

function readJsonSafe(filePath) {
    try {
        return JSON.parse(fs.readFileSync(filePath, 'utf8'));
    } catch {
        return null;
    }
}

function validClock(value, fallback) {
    const s = String(value ?? '').trim();
    const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(s);
    return m ? s : fallback;
}

function clockMinutes(hhmm) {
    const [h, m] = String(hhmm || '00:00').split(':').map(Number);
    return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
}

function isWithinDnd(prefs, nowDate = new Date()) {
    if (!prefs?.dndEnabled) return false;
    const start = clockMinutes(prefs.dndStart);
    const end = clockMinutes(prefs.dndEnd);
    if (start === end) return false;
    const cur = nowDate.getHours() * 60 + nowDate.getMinutes();
    if (start < end) return cur >= start && cur < end;
    return cur >= start || cur < end;
}

function xmlEscape(text) {
    return String(text ?? '')
        .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;');
}

function sanitizeRoomDigits(room) {
    const s = String(room ?? '').trim();
    return /^[1-9]\d{0,17}$/.test(s) ? s : '';
}

function buildToastXml({ title, body, attribution, room, sound = true, desktopAvailable = true, webPort = 18765 }) {
    const safeRoom = sanitizeRoomDigits(room);
    const openDesktopArg = safeRoom
        ? (desktopAvailable ? `${PROTOCOL_SCHEME}://room/${safeRoom}` : `http://127.0.0.1:${webPort}/?room=${safeRoom}`)
        : (desktopAvailable ? `${PROTOCOL_SCHEME}://open` : `http://127.0.0.1:${webPort}/`);
    const openLiveArg = safeRoom ? `https://live.bilibili.com/${safeRoom}` : 'https://live.bilibili.com/';
    const actionsXml = safeRoom
        ? `<actions>` +
          `<action content="打开桌面端" activationType="protocol" arguments="${xmlEscape(openDesktopArg)}" />` +
          `<action content="进入直播间" activationType="protocol" arguments="${xmlEscape(openLiveArg)}" />` +
          `</actions>`
        : `<actions>` +
          `<action content="打开桌面端" activationType="protocol" arguments="${xmlEscape(openDesktopArg)}" />` +
          `</actions>`;
    const audioXml = sound ? '' : '<audio silent="true" />';
    const attrXml = attribution ? `<text placement="attribution">${xmlEscape(attribution)}</text>` : '';
    return (
        `<toast launch="${xmlEscape(openDesktopArg)}" activationType="protocol">` +
        `<visual><binding template="ToastGeneric">` +
        `<text>${xmlEscape(title)}</text>` +
        (body ? `<text>${xmlEscape(body)}</text>` : '') +
        attrXml +
        `</binding></visual>` +
        actionsXml +
        audioXml +
        `</toast>`
    );
}

function formatDurationShort(ms) {
    const totalSec = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
    const h = Math.floor(totalSec / 3600);
    const m = Math.floor((totalSec % 3600) / 60);
    if (h > 0) return `${h}小时${m}分钟`;
    return `${Math.max(1, m)}分钟`;
}

function runWindowsToastScript({ aumid, xml, appExe, displayName, protocolScheme }) {
    return new Promise((resolve, reject) => {
        const ps = [
            '$ErrorActionPreference = "Stop"',
            '$aumid = $env:BLT_TOAST_AUMID',
            '$display = $env:BLT_TOAST_DISPLAY',
            '$scheme = $env:BLT_TOAST_SCHEME',
            '$appExe = $env:BLT_TOAST_APP_EXE',
            '$regAumid = "HKCU:\\Software\\Classes\\AppUserModelId\\$aumid"',
            'if (-not (Test-Path $regAumid)) { New-Item -Path $regAumid -Force | Out-Null }',
            'Set-ItemProperty -Path $regAumid -Name "DisplayName" -Value $display -Force',
            'if ($appExe -and (Test-Path -LiteralPath $appExe)) {',
            '  $regProto = "HKCU:\\Software\\Classes\\$scheme"',
            '  if (-not (Test-Path $regProto)) { New-Item -Path $regProto -Force | Out-Null }',
            '  Set-ItemProperty -Path $regProto -Name "(default)" -Value "URL:Bilibili Live Toolbox Protocol" -Force',
            '  Set-ItemProperty -Path $regProto -Name "URL Protocol" -Value "" -Force',
            '  $regCmd = "$regProto\\shell\\open\\command"',
            '  if (-not (Test-Path $regCmd)) { New-Item -Path $regCmd -Force | Out-Null }',
            '  Set-ItemProperty -Path $regCmd -Name "(default)" -Value ("`"$appExe`" --activate-room `"%1`"") -Force',
            '}',
            '[void][Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime]',
            '[void][Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime]',
            '$xmlStr = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($env:BLT_TOAST_XML_B64))',
            '$doc = New-Object Windows.Data.Xml.Dom.XmlDocument',
            '$doc.LoadXml($xmlStr)',
            '$toast = [Windows.UI.Notifications.ToastNotification]::new($doc)',
            '$notifier = [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($aumid)',
            '$notifier.Show($toast)'
        ].join('\n');

        const child = spawn('powershell.exe', [
            '-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', ps
        ], {
            windowsHide: true,
            stdio: ['ignore', 'pipe', 'pipe'],
            env: {
                ...process.env,
                BLT_TOAST_AUMID: aumid,
                BLT_TOAST_DISPLAY: displayName,
                BLT_TOAST_SCHEME: protocolScheme,
                BLT_TOAST_APP_EXE: appExe || '',
                BLT_TOAST_XML_B64: Buffer.from(xml, 'utf8').toString('base64')
            }
        });
        let stderr = '';
        child.stderr.on('data', chunk => { stderr += chunk.toString('utf8'); });
        const timer = setTimeout(() => {
            try { child.kill(); } catch {}
            reject(Error('系统通知发送超时'));
        }, 12000);
        timer.unref?.();
        child.on('error', err => {
            clearTimeout(timer);
            reject(err);
        });
        child.on('close', code => {
            clearTimeout(timer);
            if (code === 0) resolve({ ok: true });
            else reject(Error(stderr.trim().slice(0, 200) || `系统通知发送失败（退出码${code}）`));
        });
    });
}

function normalizeNotifyPrefs(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const cooldown = Number(src.cooldownSec);
    return {
        enabled: typeof src.enabled === 'boolean' ? src.enabled : DEFAULT_NOTIFY_PREFS.enabled,
        liveStart: typeof src.liveStart === 'boolean' ? src.liveStart : DEFAULT_NOTIFY_PREFS.liveStart,
        liveEnd: typeof src.liveEnd === 'boolean' ? src.liveEnd : DEFAULT_NOTIFY_PREFS.liveEnd,
        dndEnabled: typeof src.dndEnabled === 'boolean' ? src.dndEnabled : DEFAULT_NOTIFY_PREFS.dndEnabled,
        dndStart: validClock(src.dndStart, DEFAULT_NOTIFY_PREFS.dndStart),
        dndEnd: validClock(src.dndEnd, DEFAULT_NOTIFY_PREFS.dndEnd),
        sound: typeof src.sound === 'boolean' ? src.sound : DEFAULT_NOTIFY_PREFS.sound,
        cooldownSec: Number.isFinite(cooldown) ? Math.max(10, Math.min(600, Math.round(cooldown))) : DEFAULT_NOTIFY_PREFS.cooldownSec
    };
}

function createNotificationManager(dataDir, options = {}) {
    const prefsFile = path.join(dataDir, 'notifications.json');
    const now = options.now || Date.now;
    const platform = options.platform || process.platform;
    const appExe = options.appExe ?? process.env.TOOLBOX_APP_EXE ?? '';
    const getPort = options.getPort || (() => 18765);
    const underNodeTest = process.execArgv.includes('--test') || process.argv.some(a => /\.test\.c?js$/i.test(String(a)));
    const disabled = Boolean(options.preview || options.disableOs || (underNodeTest && !options.forceOs));
    const sender = options.sender || (platform === 'win32' && !disabled ? runWindowsToastScript : null);

    let prefs = normalizeNotifyPrefs(readJsonSafe(prefsFile));
    const recentRoomEvents = new Map();
    const notifiedScenes = new Set();
    let lastError = '';
    let lastSentAt = 0;

    function status() {
        return {
            ...prefs,
            supported: platform === 'win32' && !options.preview,
            inDnd: isWithinDnd(prefs, new Date(now())),
            lastSentAt,
            lastError
        };
    }

    function update(patch) {
        if (!patch || typeof patch !== 'object') throw Error('无效的通知设置');
        const next = normalizeNotifyPrefs({ ...prefs, ...patch });
        writeJsonAtomic(prefsFile, next);
        prefs = next;
        return status();
    }

    function canDispatch(kind, { room, sceneId, muted } = {}) {
        if (options.preview) return { ok: false, reason: 'preview' };
        if (!prefs.enabled) return { ok: false, reason: 'disabled' };
        if (kind === 'liveStart' && !prefs.liveStart) return { ok: false, reason: 'kind-disabled' };
        if (kind === 'liveEnd' && !prefs.liveEnd) return { ok: false, reason: 'kind-disabled' };
        if (muted) return { ok: false, reason: 'room-muted' };
        if (isWithinDnd(prefs, new Date(now()))) return { ok: false, reason: 'dnd' };
        const t = now();
        const sceneKey = sceneId ? `${kind}:${sceneId}` : '';
        if (sceneKey && notifiedScenes.has(sceneKey)) return { ok: false, reason: 'scene-dedup' };
        const roomKey = `${kind}:${room || ''}`;
        const prevAt = recentRoomEvents.get(roomKey) || 0;
        if (t - prevAt < prefs.cooldownSec * 1000) return { ok: false, reason: 'cooldown' };
        return { ok: true, sceneKey, roomKey, t };
    }

    async function dispatch(kind, payload = {}) {
        const isTest = kind === 'test';
        let gate = null;
        if (!isTest) {
            gate = canDispatch(kind, payload);
            if (!gate.ok) return { sent: false, reason: gate.reason };
            recentRoomEvents.set(gate.roomKey, gate.t);
            if (gate.sceneKey) {
                notifiedScenes.add(gate.sceneKey);
                if (notifiedScenes.size > 400) {
                    const first = notifiedScenes.values().next().value;
                    if (first) notifiedScenes.delete(first);
                }
            }
        }
        const safeRoom = sanitizeRoomDigits(payload.room);
        const anchor = String(payload.anchorName || '').trim() || (safeRoom ? `房间${safeRoom}` : '直播间');
        const roomTitle = String(payload.title || '').trim();
        let title = '';
        let body = '';
        let attribution = safeRoom ? `${APP_DISPLAY_NAME} · 房间${safeRoom}` : APP_DISPLAY_NAME;
        if (kind === 'liveStart') {
            title = `${anchor}开播了`;
            body = roomTitle || '点击打开桌面端监控或直接进入直播间';
        } else if (kind === 'liveEnd') {
            const dur = payload.startedAt && payload.endedAt && payload.endedAt > payload.startedAt
                ? `本次直播约${formatDurationShort(payload.endedAt - payload.startedAt)}`
                : '直播已结束，归档已自动保存';
            title = `${anchor}已下播`;
            body = roomTitle ? `${roomTitle} · ${dur}` : dur;
        } else {
            title = '开播提醒测试成功';
            body = safeRoom
                ? `已模拟房间${safeRoom}（${anchor}）开播提醒，可点击下方按钮体验直达跳转。`
                : 'Windows原生系统通知已就绪，主播开播时将自动弹出提醒。';
        }

        const xml = buildToastXml({
            title,
            body,
            attribution,
            room: safeRoom,
            sound: prefs.sound,
            desktopAvailable: Boolean(appExe),
            webPort: getPort()
        });

        if (!sender) {
            lastSentAt = now();
            return { sent: false, reason: 'unsupported', xml };
        }
        try {
            await sender({
                aumid: AUMID,
                xml,
                appExe,
                displayName: APP_DISPLAY_NAME,
                protocolScheme: PROTOCOL_SCHEME,
                kind,
                room: safeRoom,
                title,
                body
            });
            lastSentAt = now();
            lastError = '';
            return { sent: true };
        } catch (err) {
            lastError = String(err?.message || err).slice(0, 160);
            if (isTest) throw err;
            return { sent: false, reason: 'error', error: lastError };
        }
    }

    return {
        status,
        update,
        notifyLiveStart: payload => dispatch('liveStart', payload),
        notifyLiveEnd: payload => dispatch('liveEnd', payload),
        sendTest: payload => dispatch('test', payload)
    };
}

function createDesktopPrefsManager(dataDir) {
    const file = path.join(dataDir, 'desktop-prefs.json');
    const normalize = raw => ({
        closeAction: raw?.closeAction === 'exit' ? 'exit' : DEFAULT_DESKTOP_PREFS.closeAction
    });
    let current = normalize(readJsonSafe(file));
    return {
        status: () => ({ ...current }),
        update(patch) {
            if (!patch || typeof patch !== 'object') throw Error('无效的桌面行为配置');
            if (patch.closeAction !== undefined && !['tray', 'exit'].includes(patch.closeAction)) {
                throw Error('关闭行为仅支持tray或exit');
            }
            const next = normalize({ ...current, ...patch });
            writeJsonAtomic(file, next);
            current = next;
            return { ...current };
        }
    };
}

function sanitizeSceneId(raw) {
    const s = String(raw || '').trim();
    if (!s || s.length > 100 || !/^[A-Za-z0-9:_-]+$/.test(s)) return '';
    return s;
}

function parseDeepLinkPayload(data) {
    if (!data || typeof data !== 'object') return null;
    const ts = Number(data.ts) || 0;
    const kind = String(data.kind || 'room').trim().toLowerCase();
    if (kind === 'room') {
        const room = sanitizeRoomDigits(data.room);
        return room ? { kind: 'room', room, ts } : null;
    }
    if (kind === 'viewer') {
        const uid = sanitizeRoomDigits(data.uid);
        if (!uid) return null;
        const room = sanitizeRoomDigits(data.room);
        const scope = data.scope === 'room' ? 'room' : 'all';
        return { kind: 'viewer', uid, scope, room, ts };
    }
    if (kind === 'scene') {
        const room = sanitizeRoomDigits(data.room);
        const sceneId = sanitizeSceneId(data.sceneId);
        if (!room || !sceneId) return null;
        const at = Number(data.at);
        return { kind: 'scene', room, sceneId, at: Number.isSafeInteger(at) && at > 0 ? at : 0, ts };
    }
    if (kind === 'search') {
        const q = String(data.q || '').trim().slice(0, 200);
        if (!q) return null;
        const room = sanitizeRoomDigits(data.room);
        return { kind: 'search', q, room, ts };
    }
    return null;
}

function consumePendingFocus(dataDir, maxAgeMs = 60000) {
    const file = path.join(dataDir, 'pending-focus.json');
    const data = readJsonSafe(file);
    try { fs.rmSync(file, { force: true }); } catch {}
    const parsed = parseDeepLinkPayload(data);
    if (!parsed) return null;
    if (parsed.ts > 0 && Date.now() - parsed.ts > maxAgeMs) return null;
    return parsed;
}

function parseSemver(v) {
    const m = /^v?(\d+)\.(\d+)\.(\d+)/i.exec(String(v || '').trim());
    return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

function compareSemver(a, b) {
    const pa = parseSemver(a), pb = parseSemver(b);
    if (!pa || !pb) return 0;
    for (let i = 0; i < 3; i++) {
        if (pa[i] !== pb[i]) return pa[i] > pb[i] ? 1 : -1;
    }
    return 0;
}

async function checkLatestRelease(currentVersion, options = {}) {
    const fetchImpl = options.fetch || globalThis.fetch;
    if (typeof fetchImpl !== 'function') throw Error('当前运行环境不支持网络请求');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Number(options.timeoutMs) || 8000);
    timer.unref?.();
    try {
        const res = await fetchImpl(options.apiUrl || RELEASES_API, {
            method: 'GET',
            headers: {
                'Accept': 'application/vnd.github+json',
                'User-Agent': `BilibiliLiveToolbox/${currentVersion}`
            },
            signal: controller.signal
        });
        if (res.status === 404) {
            return {
                currentVersion,
                latestVersion: currentVersion,
                hasUpdate: false,
                noReleaseYet: true,
                releaseUrl: RELEASES_PAGE,
                publishedAt: '',
                summary: 'GitHub暂未发布正式Release安装包'
            };
        }
        if (!res.ok) throw Error(`GitHub返回状态码${res.status}`);
        const data = await res.json();
        const tag = String(data.tag_name || '').trim();
        const latestVersion = tag.replace(/^v/i, '') || currentVersion;
        const hasUpdate = compareSemver(latestVersion, currentVersion) > 0;
        const rawUrl = String(data.html_url || '');
        const safeUrl = /^https:\/\/github\.com\/Madeline931\/BilibiliLiveToolbox(\/|$)/i.test(rawUrl)
            ? rawUrl
            : RELEASES_PAGE;
        const summary = String(data.body || '')
            .replace(/\r/g, '')
            .split('\n')
            .map(l => l.trim())
            .filter(Boolean)
            .slice(0, 4)
            .join(' ')
            .slice(0, 220);
        return {
            currentVersion,
            latestVersion,
            tagName: tag || `v${latestVersion}`,
            hasUpdate,
            noReleaseYet: false,
            releaseUrl: safeUrl,
            publishedAt: String(data.published_at || ''),
            summary
        };
    } catch (err) {
        if (err?.name === 'AbortError') throw Error('连接GitHub超时，请检查网络或代理设置后重试');
        throw Error('检查更新失败：' + String(err?.message || err).slice(0, 120));
    } finally {
        clearTimeout(timer);
    }
}

module.exports = {
    AUMID,
    PROTOCOL_SCHEME,
    DEFAULT_NOTIFY_PREFS,
    DEFAULT_DESKTOP_PREFS,
    isWithinDnd,
    xmlEscape,
    buildToastXml,
    parseSemver,
    compareSemver,
    parseDeepLinkPayload,
    createNotificationManager,
    createDesktopPrefsManager,
    consumePendingFocus,
    checkLatestRelease
};
