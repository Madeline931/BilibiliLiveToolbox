const $ = id => document.getElementById(id);
const token = document.querySelector('meta[name="toolbox-token"]')?.content || '';
const fmt = new Intl.NumberFormat('zh-CN');
const money = new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'CNY', maximumFractionDigits: 1 });

let rooms = [];
let selectedRoom = '';
let mode = 'orb'; // 'orb' | 'bar'
let hudTab = 'chat';
let opacityPct = 95;
let lastAvatarKey = '';
let lastOrbKey = '';
let feedAbort = null;
let pollAbort = null;
let feedSeq = 0;
let pollSeq = 0;
let feedDebounceTimer = null;
let renderedFeedRoom = '';
let renderedFeedScene = '';

function hudCmd(path) {
    try { window.open('/__hud/' + path, '_blank'); } catch {}
}

async function api(path, signal) {
    const res = await fetch(path, {
        headers: { 'X-Toolbox-Token': token },
        cache: 'no-store',
        signal
    });
    if (!res.ok) throw Error('HTTP ' + res.status);
    return res.json();
}

function applyThemeHint() {
    try {
        const skin = localStorage.getItem('toolbox.uiSkin') || 'auto';
        const known = ['bili-light', 'bili-dark', 'paper-warm', 'mint-sea', 'iris-mist', 'nord-blue', 'forest-moss', 'sunset-gold'];
        let resolved = known.includes(skin) ? skin : (window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'bili-dark' : 'bili-light');
        document.documentElement.dataset.skin = resolved;
    } catch {}
}

function applyOpacity(pct, notifyHost = false) {
    const clamped = Math.max(45, Math.min(100, Math.round(Number(pct) || 95)));
    opacityPct = clamped;
    document.documentElement.style.setProperty('--hud-alpha', (clamped / 100).toFixed(2));
    if ($('hud-opacity')) $('hud-opacity').value = String(clamped);
    try { localStorage.setItem('toolbox.hudOpacity', String(clamped)); } catch {}
    if (notifyHost) hudCmd('opacity?v=' + (clamped / 100).toFixed(2));
}

function isPanelTall() {
    return mode === 'bar' && (window.innerHeight || 0) >= 132;
}

function syncBarResponsiveLayout() {
    if (mode !== 'bar') return;
    const h = window.innerHeight || 84;
    const tall = h >= 132;
    const showTicker = !tall && h >= 70;
    $('hud-panel').hidden = !tall;
    $('hud-height-toggle').textContent = tall ? '▴' : '▾';
    const r = currentRoom();
    const latestSc = (r?.recent || [])[0];
    if (showTicker && latestSc) {
        const tag = latestSc.kind === 'sc' ? 'SC' : '大航海';
        $('hud-sc-ticker').textContent = `${tag} ${money.format(latestSc.price || 0)} · ${latestSc.user || ''}：${latestSc.text || ''}`;
        $('hud-sc-ticker').hidden = false;
    } else {
        $('hud-sc-ticker').hidden = true;
    }
}

function applyMode(nextMode, notifyHost = true) {
    mode = nextMode === 'bar' ? 'bar' : 'orb';
    $('hud-orb').hidden = mode !== 'orb';
    $('hud-shell').hidden = mode !== 'bar';
    try { localStorage.setItem('toolbox.hudMode', mode); } catch {}
    if (notifyHost) hudCmd('mode?m=' + mode);
    if (mode === 'bar') {
        setTimeout(() => {
            syncBarResponsiveLayout();
            scheduleFeedRefresh(currentRoom(), true);
        }, 40);
    } else {
        cancelFeedRequest();
    }
}

function cancelFeedRequest() {
    clearTimeout(feedDebounceTimer);
    feedDebounceTimer = null;
    if (feedAbort) {
        try { feedAbort.abort(); } catch {}
        feedAbort = null;
    }
}

function scheduleFeedRefresh(r, immediate = false) {
    clearTimeout(feedDebounceTimer);
    feedDebounceTimer = null;
    if (immediate) {
        void refreshFeed(r);
    } else {
        feedDebounceTimer = setTimeout(() => {
            feedDebounceTimer = null;
            void refreshFeed(currentRoom());
        }, 120);
    }
}

async function initPrefs() {
    try {
        selectedRoom = localStorage.getItem('toolbox.hudRoom') || '';
        hudTab = localStorage.getItem('toolbox.hudTab') === 'hv' ? 'hv' : 'chat';
        $('hud-tab-chat').classList.toggle('active', hudTab === 'chat');
        $('hud-tab-hv').classList.toggle('active', hudTab === 'hv');
        const localOp = Number(localStorage.getItem('toolbox.hudOpacity') || '95');
        applyOpacity(localOp, false);
        const localMode = localStorage.getItem('toolbox.hudMode');
        if (localMode === 'bar' || localMode === 'orb') mode = localMode;
    } catch {}
    try {
        const hostState = await api('/api/hud-state');
        if (hostState?.mode === 'bar' || hostState?.mode === 'orb') mode = hostState.mode;
        if (typeof hostState?.opacity === 'number') applyOpacity(hostState.opacity * 100, false);
    } catch {}
    applyMode(mode, false);
}

function currentRoom() {
    if (!rooms.length) return null;
    let pick = rooms.find(r => r.room === selectedRoom);
    if (!pick) pick = rooms.find(r => r.live) || rooms[0];
    if (pick && pick.room !== selectedRoom) {
        selectedRoom = pick.room;
        try { localStorage.setItem('toolbox.hudRoom', selectedRoom); } catch {}
    }
    return pick;
}

function hhmmss(ms) {
    const d = new Date(Number(ms) + 28800000);
    return d.toISOString().slice(11, 19);
}

function renderCoverNode(cover, name, imgClass, fbClass) {
    const fb = document.createElement('span');
    fb.className = fbClass;
    fb.textContent = (name || '播').slice(0, 2);
    if (!cover) return fb;
    const img = document.createElement('img');
    img.className = imgClass;
    img.src = cover;
    img.alt = name || '直播封面';
    img.referrerPolicy = 'no-referrer';
    img.draggable = false;
    img.addEventListener('error', () => img.replaceWith(fb));
    return img;
}

function renderOrb(r) {
    const liveCount = rooms.filter(x => x.live).length;
    const name = r ? (r.anchorName || r.room) : '直播';
    const cover = r?.cover || '';
    const isLive = Boolean(r?.live);
    $('hud-orb-ring').classList.toggle('is-live', isLive);
    const orbKey = cover + '|' + name;
    if (orbKey !== lastOrbKey) {
        lastOrbKey = orbKey;
        $('hud-orb-media').replaceChildren(renderCoverNode(cover, name, 'hud-orb-img', 'hud-orb-fb'));
    }
    const badge = $('hud-orb-badge');
    if (liveCount > 0) {
        badge.textContent = liveCount > 1 ? String(liveCount) : '●';
        badge.className = 'hud-orb-badge';
        badge.hidden = false;
    } else {
        badge.hidden = true;
    }
    const online = r?.metrics?.online;
    $('hud-orb').title = r
        ? `${name}${isLive ? ` · 直播中 · 在线${online == null ? '—' : fmt.format(online)} · ${r.minute || 0}条/分` : ' · 未开播'}（点击展开悬浮窗，按住拖动）`
        : '点击展开悬浮窗，按住拖动';
}

function renderBar(r) {
    const avatarBtn = $('hud-orb-btn');
    const name = r ? (r.anchorName || r.room) : '播';
    const cover = r?.cover || '';
    const isLive = Boolean(r?.live);
    avatarBtn.classList.toggle('is-live', isLive);
    const avKey = cover + '|' + name;
    if (avKey !== lastAvatarKey) {
        lastAvatarKey = avKey;
        avatarBtn.replaceChildren(renderCoverNode(cover, name, '', ''));
    }
    if (!r) {
        $('hud-dot').className = 'hud-dot';
        $('hud-room-name').textContent = '暂无监测房间';
        $('hud-online').textContent = '在线—';
        $('hud-rate').textContent = '0/分';
        $('hud-yuan').textContent = '¥0';
        $('hud-sc-ticker').hidden = true;
        return;
    }
    const liveCount = rooms.filter(x => x.live).length;
    $('hud-dot').className = 'hud-dot' + (isLive ? ' live' : '');
    $('hud-room-name').textContent = name + (liveCount > 1 ? ` (${liveCount}在播)` : '');
    $('hud-room-name').title = (r.title || name) + ' · 房间' + r.room;
    const online = r.metrics?.online;
    $('hud-online').textContent = isLive ? ('在线' + (online == null ? '—' : fmt.format(online))) : (r.phase || '未开播');
    $('hud-rate').textContent = (r.minute || 0) + '/分';
    $('hud-yuan').textContent = money.format(r.yuan || 0);
    syncBarResponsiveLayout();
}

async function refreshFeed(r) {
    if (!isPanelTall()) return;
    const box = $('hud-feed');
    cancelFeedRequest();
    const seq = ++feedSeq;
    const targetRoom = r?.room || '';
    const targetScene = r?.sceneId || '';
    if (renderedFeedRoom !== targetRoom || renderedFeedScene !== targetScene) {
        box.replaceChildren();
        renderedFeedRoom = targetRoom;
        renderedFeedScene = targetScene;
    }
    if (!r || !r.live) {
        const empty = document.createElement('div');
        empty.className = 'hud-empty';
        empty.textContent = r ? '当前房间未开播，开播后自动刷新实时流' : '请在主窗口添加监测房间';
        box.replaceChildren(empty);
        return;
    }
    if (!targetScene) {
        const empty = document.createElement('div');
        empty.className = 'hud-empty';
        empty.textContent = '本场正在建档，稍候自动刷新实时流';
        box.replaceChildren(empty);
        return;
    }
    const controller = feedAbort = new AbortController();
    const isChat = hudTab === 'chat';
    try {
        const endpoint = isChat
            ? `/api/chats?room=${encodeURIComponent(targetRoom)}&scene=${encodeURIComponent(targetScene)}&liveWindow=1&limit=18&order=desc`
            : `/api/records?room=${encodeURIComponent(targetRoom)}&scene=${encodeURIComponent(targetScene)}&liveWindow=1&limit=18&order=desc&min=10`;
        const data = await api(endpoint, controller.signal);
        if (controller.signal.aborted || seq !== feedSeq || selectedRoom !== targetRoom || hudTab !== (isChat ? 'chat' : 'hv')) return;
        const latestRoomObj = rooms.find(x => x.room === targetRoom);
        if (!latestRoomObj || !latestRoomObj.live || (latestRoomObj.sceneId || '') !== targetScene) return;
        const items = (data.items || []).slice(0, 14).reverse();
        if (!items.length) {
            const empty = document.createElement('div');
            empty.className = 'hud-empty';
            empty.textContent = isChat ? '本场暂无弹幕' : '本场暂无≥¥10的高价值礼物或SC';
            box.replaceChildren(empty);
            return;
        }
        const nodes = items.map(it => {
            const row = document.createElement('div');
            row.className = 'hud-row' + (!isChat ? ' is-hv' : '');
            const time = document.createElement('span');
            time.className = 'hud-row-time';
            time.textContent = hhmmss(it.time);
            const user = document.createElement('span');
            user.className = 'hud-row-user';
            user.textContent = it.user || '未知用户';
            row.append(time, user);
            if (!isChat && it.price != null) {
                const price = document.createElement('span');
                price.className = 'hud-row-price';
                price.textContent = money.format(it.price);
                row.append(price);
            }
            row.append(document.createTextNode(String(it.text || '')));
            return row;
        });
        box.replaceChildren(...nodes);
        box.scrollTop = box.scrollHeight;
    } catch (err) {
        if (err?.name === 'AbortError' || controller.signal.aborted) return;
    } finally {
        if (feedAbort === controller) feedAbort = null;
    }
}

async function poll() {
    applyThemeHint();
    if (pollAbort) {
        try { pollAbort.abort(); } catch {}
    }
    const controller = pollAbort = new AbortController();
    const seq = ++pollSeq;
    try {
        const data = await api('/api/live-wall', controller.signal);
        if (controller.signal.aborted || seq !== pollSeq) return;
        rooms = (data.rooms || []).sort((a, b) => Number(!!b.live) - Number(!!a.live) || Number(!!b.pinned) - Number(!!a.pinned));
        const r = currentRoom();
        renderOrb(r);
        renderBar(r);
        await refreshFeed(r);
    } catch (err) {
        if (err?.name === 'AbortError' || controller.signal.aborted) return;
        $('hud-room-name').textContent = '等待本地服务…';
    } finally {
        if (pollAbort === controller) pollAbort = null;
    }
}

// Smart orb gesture: move >=5px => native OS drag; click => expand to resizable bar
(() => {
    const orb = $('hud-orb');
    let tracking = false, dragged = false, sx = 0, sy = 0;
    const onMove = e => {
        if (!tracking || dragged) return;
        if (Math.hypot(e.clientX - sx, e.clientY - sy) >= 5) {
            dragged = true;
            tracking = false;
            window.removeEventListener('pointermove', onMove);
            window.removeEventListener('pointerup', onUp);
            hudCmd('drag');
        }
    };
    const onUp = () => {
        if (!tracking) return;
        tracking = false;
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        if (!dragged) applyMode('bar', true);
    };
    orb.addEventListener('pointerdown', e => {
        if (e.button !== 0) return;
        tracking = true;
        dragged = false;
        sx = e.clientX;
        sy = e.clientY;
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
    });
    orb.addEventListener('keydown', e => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); applyMode('bar', true); }
    });
})();

$('hud-orb-btn').addEventListener('click', () => applyMode('orb', true));
$('hud-to-orb').addEventListener('click', () => applyMode('orb', true));

$('hud-drag').addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    hudCmd('drag');
});
$('hud-drag').addEventListener('dblclick', () => {
    const r = currentRoom();
    hudCmd('focus' + (r ? '?room=' + encodeURIComponent(r.room) : ''));
});
$('hud-prev').addEventListener('click', () => {
    if (!rooms.length) return;
    const idx = Math.max(0, rooms.findIndex(r => r.room === selectedRoom));
    selectedRoom = rooms[(idx - 1 + rooms.length) % rooms.length].room;
    try { localStorage.setItem('toolbox.hudRoom', selectedRoom); } catch {}
    const r = currentRoom();
    renderOrb(r);
    renderBar(r);
    scheduleFeedRefresh(r, true);
});
$('hud-next').addEventListener('click', () => {
    if (!rooms.length) return;
    const idx = Math.max(0, rooms.findIndex(r => r.room === selectedRoom));
    selectedRoom = rooms[(idx + 1) % rooms.length].room;
    try { localStorage.setItem('toolbox.hudRoom', selectedRoom); } catch {}
    const r = currentRoom();
    renderOrb(r);
    renderBar(r);
    scheduleFeedRefresh(r, true);
});
$('hud-height-toggle').addEventListener('click', () => {
    const nextH = isPanelTall() ? 84 : 284;
    hudCmd('height?h=' + nextH);
    setTimeout(() => { syncBarResponsiveLayout(); scheduleFeedRefresh(currentRoom(), true); }, 60);
});
$('hud-main').addEventListener('click', () => {
    const r = currentRoom();
    hudCmd('focus' + (r ? '?room=' + encodeURIComponent(r.room) : ''));
});
$('hud-close').addEventListener('click', () => hudCmd('close'));
$('hud-tab-chat').addEventListener('click', () => {
    hudTab = 'chat';
    try { localStorage.setItem('toolbox.hudTab', hudTab); } catch {}
    $('hud-tab-chat').classList.add('active');
    $('hud-tab-hv').classList.remove('active');
    scheduleFeedRefresh(currentRoom(), true);
});
$('hud-tab-hv').addEventListener('click', () => {
    hudTab = 'hv';
    try { localStorage.setItem('toolbox.hudTab', hudTab); } catch {}
    $('hud-tab-hv').classList.add('active');
    $('hud-tab-chat').classList.remove('active');
    scheduleFeedRefresh(currentRoom(), true);
});
$('hud-opacity').addEventListener('input', e => applyOpacity(e.target.value, true));

window.addEventListener('resize', () => {
    syncBarResponsiveLayout();
    if (isPanelTall()) scheduleFeedRefresh(currentRoom(), false);
    else cancelFeedRequest();
});

applyThemeHint();
void initPrefs().then(() => poll());
setInterval(() => void poll(), 3000);
