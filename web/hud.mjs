const $ = id => document.getElementById(id);
const token = document.querySelector('meta[name="toolbox-token"]')?.content || '';
const fmt = new Intl.NumberFormat('zh-CN');
const money = new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'CNY', maximumFractionDigits: 1 });

let rooms = [];
let selectedRoom = '';
let expanded = false;
let hudTab = 'chat';
let opacityPct = 95;
let lastFeedRoom = '';

function hudCmd(path) {
    try { window.open('/__hud/' + path, '_blank'); } catch {}
}

async function api(path) {
    const res = await fetch(path, {
        headers: { 'X-Toolbox-Token': token },
        cache: 'no-store'
    });
    if (!res.ok) throw Error('HTTP ' + res.status);
    return res.json();
}

function applyThemeHint() {
    try {
        const skin = localStorage.getItem('toolbox.uiSkin') || 'auto';
        const lightSkins = ['bili-light', 'paper-warm', 'mint-salt', 'iris-mist'];
        const isLight = lightSkins.includes(skin) || (skin === 'auto' && !window.matchMedia?.('(prefers-color-scheme: dark)').matches);
        document.documentElement.dataset.light = isLight ? '1' : '0';
    } catch {}
}

function loadPrefs() {
    try {
        expanded = localStorage.getItem('toolbox.hudExpanded') === '1';
        selectedRoom = localStorage.getItem('toolbox.hudRoom') || '';
        const op = Number(localStorage.getItem('toolbox.hudOpacity') || '95');
        if (Number.isFinite(op) && op >= 45 && op <= 100) opacityPct = op;
    } catch {}
    $('hud-opacity').value = String(opacityPct);
    applyExpanded(false);
    hudCmd('opacity?v=' + (opacityPct / 100).toFixed(2));
}

function applyExpanded(notifyHost = true) {
    $('hud-panel').hidden = !expanded;
    $('hud-expand').textContent = expanded ? '▴' : '▾';
    try { localStorage.setItem('toolbox.hudExpanded', expanded ? '1' : '0'); } catch {}
    if (notifyHost) hudCmd('expand?v=' + (expanded ? '1' : '0'));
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

function renderBar(r) {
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
    $('hud-dot').className = 'hud-dot' + (r.live ? ' live' : '');
    $('hud-room-name').textContent = (r.anchorName || r.room) + (liveCount > 1 ? ` (${liveCount}在播)` : '');
    $('hud-room-name').title = (r.title || r.anchorName || r.room) + ' · 房间' + r.room;
    const online = r.metrics?.online;
    $('hud-online').textContent = r.live ? ('在线' + (online == null ? '—' : fmt.format(online))) : (r.phase || '未开播');
    $('hud-rate').textContent = (r.minute || 0) + '/分';
    $('hud-yuan').textContent = money.format(r.yuan || 0);
    const latestSc = (r.recent || [])[0];
    if (latestSc && !expanded) {
        const tag = latestSc.kind === 'sc' ? 'SC' : '大航海';
        $('hud-sc-ticker').textContent = `${tag} ${money.format(latestSc.price || 0)} · ${latestSc.user || ''}：${latestSc.text || ''}`;
        $('hud-sc-ticker').hidden = false;
    } else {
        $('hud-sc-ticker').hidden = true;
    }
}

async function refreshFeed(r) {
    if (!expanded) return;
    const box = $('hud-feed');
    if (!r || !r.live) {
        box.replaceChildren();
        const empty = document.createElement('div');
        empty.className = 'hud-empty';
        empty.textContent = r ? '当前房间未开播，开播后自动刷新实时流' : '请在主窗口添加监测房间';
        box.append(empty);
        return;
    }
    try {
        const isChat = hudTab === 'chat';
        const endpoint = isChat
            ? `/api/chats?room=${encodeURIComponent(r.room)}&limit=12&order=desc`
            : `/api/records?room=${encodeURIComponent(r.room)}&limit=12&order=desc&min=10`;
        const data = await api(endpoint);
        const items = (data.items || []).slice(0, 8).reverse();
        if (!items.length) {
            box.replaceChildren();
            const empty = document.createElement('div');
            empty.className = 'hud-empty';
            empty.textContent = isChat ? '本场暂无弹幕' : '本场暂无≥¥10的高价值礼物或SC';
            box.append(empty);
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
        lastFeedRoom = r.room;
    } catch {}
}

async function poll() {
    applyThemeHint();
    try {
        const data = await api('/api/live-wall');
        rooms = (data.rooms || []).sort((a, b) => Number(!!b.live) - Number(!!a.live) || Number(!!b.pinned) - Number(!!a.pinned));
        const r = currentRoom();
        renderBar(r);
        await refreshFeed(r);
    } catch {
        $('hud-room-name').textContent = '等待本地服务…';
    }
}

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
    renderBar(r);
    void refreshFeed(r);
});
$('hud-next').addEventListener('click', () => {
    if (!rooms.length) return;
    const idx = Math.max(0, rooms.findIndex(r => r.room === selectedRoom));
    selectedRoom = rooms[(idx + 1) % rooms.length].room;
    try { localStorage.setItem('toolbox.hudRoom', selectedRoom); } catch {}
    const r = currentRoom();
    renderBar(r);
    void refreshFeed(r);
});
$('hud-expand').addEventListener('click', () => {
    expanded = !expanded;
    applyExpanded(true);
    const r = currentRoom();
    renderBar(r);
    void refreshFeed(r);
});
$('hud-main').addEventListener('click', () => {
    const r = currentRoom();
    hudCmd('focus' + (r ? '?room=' + encodeURIComponent(r.room) : ''));
});
$('hud-close').addEventListener('click', () => hudCmd('close'));
$('hud-tab-chat').addEventListener('click', () => {
    hudTab = 'chat';
    $('hud-tab-chat').classList.add('active');
    $('hud-tab-hv').classList.remove('active');
    void refreshFeed(currentRoom());
});
$('hud-tab-hv').addEventListener('click', () => {
    hudTab = 'hv';
    $('hud-tab-hv').classList.add('active');
    $('hud-tab-chat').classList.remove('active');
    void refreshFeed(currentRoom());
});
$('hud-opacity').addEventListener('input', e => {
    const v = Math.max(45, Math.min(100, Number(e.target.value) || 95));
    opacityPct = v;
    try { localStorage.setItem('toolbox.hudOpacity', String(v)); } catch {}
    hudCmd('opacity?v=' + (v / 100).toFixed(2));
});

applyThemeHint();
loadPrefs();
void poll();
setInterval(() => void poll(), 3000);
