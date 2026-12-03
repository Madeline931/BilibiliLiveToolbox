import { getWordInitialLetter, sortWordsAlphaPinyin } from './words.mjs';

const $ = id => document.getElementById(id);
const selectAll = selector => Array.from(document.querySelectorAll(selector));
const guardLabels = ['', '总督', '提督', '舰长'];
const dictKeys = ['toolbox.customWords', 'toolbox.ignoreWords'];
const tabs = {
    live: ['实时监控', '查看当前直播的弹幕、礼物、大航海和醒目留言'],
    history: ['历史复盘', '按房间、场次或时间范围查看归档'],
    dictionary: ['专属分词表', '调整高频词榜单使用的全局词库'],
    emotes: ['表情预览', '查询主播相关表情包和账号解锁状态'],
    settings: ['联动设置', '管理脚本猫配对、显示设置和采集选项']
};
const labels = {
    autoLikeEnabled: '网页自动点赞', likeClickDelayMinRange: '点赞最短间隔（毫秒）',
    likeClickDelayMaxRange: '点赞最长间隔（毫秒）', onlyLikeFollow: '仅点赞已关注主播',
    maxLikeNumber: '每主播每日点赞上限', showLikeAnimation: '显示点赞动画',
    showLikeCountText: '显示点赞数量', liveRecordsEnabled: '记录礼物与 SC',
    ignoreFreeGifts: '忽略免费礼物', emoteEnabled: '网页表情增强',
    hideLocked: '隐藏锁定表情', emoteDebug: '表情调试日志', eventReminderEnabled: '直播活动提醒',
    eventFreeOnly: '仅提醒免费活动', eventTitleFlash: '活动提醒时闪烁标题', themeMode: '界面主题'
};

let token = document.querySelector('meta[name=toolbox-token]').content || sessionStorage.getItem('toolbox-token') || '';
const state = { tab: 'live', room: '', historyRoom: '', scene: '', kind: 'gifts', paused: false,
    rooms: [], archiveRooms: [], settings: {}, dictionary: {}, rank: '', rankBounds: [], account: null,
    liveEpoch: 0, historyEpoch: 0, archiveEpoch: 0, timelineEpoch: 0, archiveNext: null, timelineNext: null };
const formatter = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1 });
const money = new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'CNY', maximumFractionDigits: 2 });
const when = (value, opts) => value > 0 ? new Date(value).toLocaleString('zh-CN', opts) : '—';
const timeOnly = value => value > 0 ? new Date(value).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false }) : '—';

function node(tag, props = {}, ...children) {
    const result = document.createElement(tag);
    for (const [key, value] of Object.entries(props)) {
        if (value === undefined || value === null) continue;
        if (key === 'class') result.className = value;
        else if (key === 'onClick') result.addEventListener('click', value);
        else if (key === 'text') result.textContent = value;
        else result.setAttribute(key, value);
    }
    result.append(...children.filter(child => child !== undefined && child !== null));
    return result;
}
const blank = text => node('p', { class: 'empty' }, text);
const opt = (value, label) => node('option', { value }, label);
const t = (id, value) => { $(id).textContent = value; };
let noticeTimeout;
function notice(message, failed = false) {
    const alert = $('alert');
    alert.hidden = false;
    alert.textContent = message;
    alert.classList.toggle('error', failed);
    clearTimeout(noticeTimeout);
    noticeTimeout = setTimeout(() => { alert.hidden = true; }, failed ? 10000 : 4100);
}
function fail(error) { notice(error.message || String(error), true); }

async function api(path, options = {}) {
    const { method = 'GET', body, binary = false } = options;
    const headers = { 'X-Toolbox-Token': token };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const response = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), cache: 'no-store' });
    if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        if (response.status === 401 && !$('token-dialog').open) $('token-dialog').showModal();
        throw Error(data.error || '请求失败（' + response.status + '）');
    }
    return binary ? response.blob() : response.json();
}
function url(path, params) {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) if (value !== '' && value != null) query.set(key, String(value));
    return path + '?' + query;
}
function safeImage(value) {
    if (!value) return '';
    try {
        const image = new URL(value, 'https://live.bilibili.com/');
        if (!/^(https?:)$/.test(image.protocol) || !/(^|\.)(hdslb\.com|biliimg\.com|bilibili\.com)$/i.test(image.hostname)) return '';
        image.protocol = 'https:';
        return image.href;
    } catch { return ''; }
}
function image(emoji, outputClass = 'emoji') {
    const src = safeImage(emoji.image);
    return src ? node('img', { class: outputClass, src, alt: emoji.name || '表情', title: emoji.name || '表情', loading: 'lazy' }) : null;
}
function guardTier(n) { return 'gift-g' + (guardLabels[n] ? n : 3); }
function amountTier(row) {
    const price = Number(row.price) || 0;
    if (row.kind === 'guard') return guardTier(row.guardLevel);
    if (row.kind === 'sc') return 'sc-t' + (price >= 2000 ? 6 : price >= 1000 ? 5 : price >= 500 ? 4 : price >= 100 ? 3 : price >= 50 ? 2 : 1);
    return 'gift-t' + (price >= 1000 ? 5 : price >= 200 ? 4 : price >= 50 ? 3 : price >= 10 ? 2 : price > 0 ? 1 : 0);
}
function fillAmounts(target, kind) {
    const values = kind === 'sc'
        ? [['0:50','¥50 以下'],['50:100','¥50–99.99'],['100:500','¥100–499.99'],['500:1000','¥500–999.99'],['1000:2000','¥1000–1999.99'],['2000:','¥2000 起']]
        : [['0:0.001','免费'],['0.001:10','¥10 以下'],['10:50','¥10–49.99'],['50:200','¥50–199.99'],['200:1000','¥200–999.99'],['1000:','¥1000 起']];
    $(target).replaceChildren(opt('', '全部金额'), ...values.map(([value, label]) => opt(value, label)));
}
const limits = value => {
    const [min, max] = value.split(':');
    return { min, max };
};

function rowCard(row) {
    const chat = !row.kind || row.kind === 'chat';
    const tier = chat ? '' : amountTier(row);
    const header = node('div', { class: 'row-head' });
    if (!chat) header.append(node('span', { class: 'rec-pill ' + tier },
        row.kind === 'sc' ? '醒目留言' : row.kind === 'guard' ? guardLabels[row.guardLevel] || '大航海' : '礼物'));
    header.append(node('button', { class: 'user', onClick: () => void openTimeline(row).catch(fail) }, row.user || '未知用户'));
    if (row.wealthLevel > 0) header.append(node('span', { class: 'ub-wealth wl-t' + Math.min(6, Math.floor(row.wealthLevel / 10)) }, '✦ ' + row.wealthLevel));
    if (row.medalName && row.medalLevel > 0) header.append(node('span', { class: 'ub-medal md-t' + Math.min(8, Math.floor(row.medalLevel / 10)) },
        (['','总·','提·','舰·'][row.medalGuard] || '') + row.medalName + ' ' + row.medalLevel));
    if (chat && guardLabels[row.guardLevel]) header.append(node('span', { class: 'rec-pill ' + guardTier(row.guardLevel) }, guardLabels[row.guardLevel]));
    if (!chat && row.price != null) header.append(node('strong', { class: 'price' }, money.format(row.price)));
    header.append(node('time', { title: when(row.time) }, timeOnly(row.time)));
    const text = node('div');
    if (!chat) {
        text.append(row.text || '—', row.kind !== 'sc' && row.quantity ? ' ×' + row.quantity + (row.unit || '') : '');
        if (row.bagValued || row.possibleDuplicate) text.append(node('small', {}, '　' + [row.bagValued && '背包估值', row.possibleDuplicate && '疑似重复'].filter(Boolean).join(' · ')));
    } else {
        let content = row.imageOnly ? '' : row.text || '';
        const emojis = row.emojis || [];
        for (const emoji of emojis) {
            const name = emoji.rawName || emoji.name;
            const match = name && content.indexOf(name);
            if (name && match >= 0 && safeImage(emoji.image)) {
                text.append(content.slice(0, match), image(emoji));
                content = content.slice(match + name.length);
            }
        }
        text.append(content);
        for (const emoji of emojis) {
            if (row.imageOnly || !(row.text || '').includes(emoji.rawName || emoji.name)) text.append(image(emoji) || node('span', { class: 'pill' }, emoji.name || '表情'));
        }
    }
    return node('article', { class: 'row ' + (chat ? 'comment' : 'rec-card ' + tier) }, header, text);
}
function feed(target, rows, message, append = false) {
    const element = $(target);
    if (!append) element.replaceChildren();
    if (!rows.length && !append) element.append(blank(message));
    const fragment = document.createDocumentFragment();
    for (const row of rows) fragment.append(rowCard(row));
    element.append(fragment);
}

function showAccount() {
    const account = state.account?.account;
    $('account-open').textContent = account ? account.name : 'B 站账号';
    $('account-logout').hidden = !state.account?.saved;
    const status = $('account-status');
    status.replaceChildren();
    if (account) {
        const avatar = image({ name: account.name, image: account.face });
        if (avatar) status.append(avatar, ' ');
        status.append(account.name + ' · UID ' + account.uid);
    } else status.append(state.account?.authError || '当前以访客身份运行');
}
function applyTheme() {
    const mode = state.settings.themeMode;
    document.documentElement.dataset.theme = mode && mode !== 'auto' ? mode : matchMedia('(prefers-color-scheme:dark)').matches ? 'dark' : 'light';
}
matchMedia('(prefers-color-scheme:dark)').addEventListener('change', applyTheme);

async function bootstrap() {
    if (!token) { $('token-dialog').showModal(); return; }
    const data = await api('/api/bootstrap');
    Object.assign(state, data);
    if ($('token-dialog').open) $('token-dialog').close();
    $('account-open').hidden = $('account-settings').hidden = $('lan-toggle').disabled = !data.local;
    $('browser-open').hidden = !data.local;
    t('pair-address', 'http://127.0.0.1:' + data.network.port);
    applyTheme();
    showAccount();
    renderRooms();
    renderSettings();
    renderDictionary();
    renderNetwork(data.network);
    scheduleRefresh(0);
    if (!socket || socket.readyState >= 2) void connectEvents();
}

function roomLabel(room) {
    const item = state.rooms.find(entry => entry.room === room);
    return item ? (item.anchorName || item.title || '房间 ' + room) + ' · ' + room : '房间 ' + room;
}
function renderRooms() {
    const list = $('room-list');
    t('room-count', state.rooms.length ? String(state.rooms.length) : '');
    if (state.room && !state.rooms.some(item => item.room === state.room)) state.room = '';
    if (!state.room && state.rooms.length) state.room = state.rooms[0].room;
    const cards = state.rooms.map(item => {
        const phase = item.phase || '连接中';
        const cls = phase === '采集中' ? ' ok' : phase === '未开播' || !item.enabled ? '' : ' wait';
        const title = node('button', { class: 'room-title', title: roomLabel(item.room), onClick: () => {
            state.room = item.room;
            state.paused = false;
            t('pause', '暂停刷新');
            renderRooms();
            if (state.tab === 'live') void refreshLive().catch(fail);
            else if (state.tab === 'history') {
                state.historyRoom = item.room;
                $('history-room').value = item.room;
                void loadScenes().catch(fail);
            } else chooseTab('live');
        } }, node('span', { class: 'dot' + cls }), item.anchorName || item.room);
        const edit = node('div', { class: 'room-controls' },
            node('button', { 'aria-label': item.enabled ? '暂停房间' : '恢复房间', title: item.enabled ? '暂停房间' : '恢复房间', onClick: () =>
                void api('/api/rooms/' + item.room, { method: 'PATCH', body: { enabled: !item.enabled } }).then(refreshRooms).catch(fail) }, item.enabled ? 'Ⅱ' : '▶'),
            node('button', { 'aria-label': '移出监测列表', title: '移出监测列表，保留历史', onClick: () =>
                void api('/api/rooms/' + item.room, { method: 'DELETE' }).then(refreshRooms).catch(fail) }, '×'));
        return node('div', { class: 'room' + (state.room === item.room ? ' selected' : '') },
            title, edit, node('small', { class: 'room-caption', title: item.error || item.title }, item.room + ' · ' + phase));
    });
    list.replaceChildren(...(cards.length ? cards : [blank('添加要监测的直播间。')]));
    const known = [...new Set([...state.rooms.map(item => item.room), ...state.archiveRooms])];
    if (!known.includes(state.historyRoom)) state.historyRoom = '';
    $('history-room').replaceChildren(opt('', '全部房间'), ...known.map(room => opt(room, roomLabel(room))));
    $('history-room').value = state.historyRoom;
}
async function refreshRooms() {
    Object.assign(state, await api('/api/rooms'));
    renderRooms();
    scheduleRefresh(250);
}
function liveScope() {
    const room = state.rooms.find(item => item.room === state.room);
    $('live-scope').replaceChildren(node('h2', {}, room ? room.title || roomLabel(room.room) : '未选择监测房间'),
        node('small', {}, room ? [roomLabel(room.room), room.phase, room.error].filter(Boolean).join(' · ') : '直播数据将在开始监测后显示'));
    return room;
}
async function refreshLive(force = false) {
    const room = liveScope();
    if (state.paused && !force) return;
    const epoch = ++state.liveEpoch;
    if (!room?.sceneId || !room.live) {
        feed('live-chats', [], room?.enabled ? '等待直播采集。' : '当前没有正在采集的弹幕。');
        feed('live-records', [], '本场记录将在直播期间显示。');
        return;
    }
    const q = $('live-q').value.trim();
    const common = { room: room.room, scene: room.sceneId, q };
    const [chat, records] = await Promise.all([
        api(url('/api/chats', { ...common, guard: $('live-guard').value, limit: 1000 })),
        api(url('/api/records', { ...common, kind: state.kind, ...limits($('live-amount').value), limit: 100 }))
    ]);
    if (epoch !== state.liveEpoch || state.tab !== 'live' || state.paused && !force) return;
    feed('live-chats', chat.items, q ? '没有匹配的弹幕。' : '本场尚未收到弹幕。');
    feed('live-records', records.items, '当前筛选条件下暂无记录。');
}

async function loadScenes() {
    const expectedRoom = state.historyRoom;
    const menu = $('history-scene');
    const scenes = expectedRoom ? (await api(url('/api/scenes', { room: expectedRoom }))).scenes : [];
    if (expectedRoom !== state.historyRoom) return;
    if (state.scene && state.scene !== 'unassigned' && !scenes.some(scene => scene.id === state.scene)) state.scene = '';
    menu.replaceChildren(opt('', '跨场次'), ...scenes.map(scene => opt(scene.id,
        (scene.title || '直播场次') + ' · ' + when(scene.startedAt, { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }))),
        ...(expectedRoom ? [opt('unassigned', '未归入场次')] : []));
    menu.value = state.scene;
    await refreshHistory();
}
function historyParams() {
    const window = $('history-window').value;
    const toMs = id => new Date($(id).value).getTime() || '';
    const custom = window === 'custom';
    return { room: state.historyRoom, scene: state.scene, window,
        from: custom ? toMs('history-from') : '', to: custom ? toMs('history-to') : '' };
}
function lookupRank(rank, stats, scopeKey) {
    state.rank = rank;
    state.rankBounds = [stats.rankFrom, stats.rankTo, scopeKey];
    $('history-kind').value = 'chats';
    $('history-amount').hidden = true;
    $('history-q').value = '';
    $('clear-rank').hidden = false;
    void loadArchive().catch(fail);
    $('archive-feed').scrollIntoView({ block: 'nearest' });
}
function renderStats(data, scopeKey) {
    const cards = [['弹幕数',data.total],['发言观众',data.uniqueUsers],['大航海弹幕',data.guards],['末分钟弹幕',data.rate]];
    $('kpis').replaceChildren(...cards.map(([label, count]) => node('article', { class: 'glass kpi' }, node('small', {}, label), node('b', {}, formatter.format(count)))));
    t('chart-meta', '礼物 ' + data.records.gifts + ' · 大航海 ' + data.records.guards + ' · SC ' + data.records.sc + ' · 记录价值 ' + money.format(data.records.totalYuan));
    const peak = Math.max(1, ...data.bins.map(bin => bin.count));
    $('trend').replaceChildren(...data.bins.map(bin => {
        const when = timeOnly(bin.at);
        const fill = node('div', { class: 'bar-fill' }, node('span', { class: 'bar-count' }, String(bin.count)));
        fill.style.setProperty('--height', Math.max(3, (bin.count / peak) * 80) + '%');
        return node('div', { class: 'bar', title: when + ' · ' + bin.count + ' 条' }, node('div', { class: 'bar-track' }, fill), when);
    }));
    $('trend').setAttribute('aria-label', data.bins.map(bin => timeOnly(bin.at) + ' ' + bin.count + ' 条').join('，'));
    const rankList = (items, isEmoji) => items.length ? items.map((item, index) => node('button',
        { class: 'rank-row', onClick: () => lookupRank(isEmoji ? 'e:' + item.key : 'w:' + item.word, data, scopeKey) },
        node('span', { class: 'rank-number' }, String(index + 1)), isEmoji ? image(item) : null,
        item.name || item.word || '表情', node('b', { class: 'count' }, formatter.format(item.count)))) : [blank('当前范围内暂无数据。')];
    $('word-rank').replaceChildren(...rankList(data.wordRank, false));
    $('emoji-rank').replaceChildren(...rankList(data.emojiRank, true));
    const scene = data.coverage;
    $('scene-details').hidden = !scene;
    if (scene) {
        t('coverage', '开播 ' + when(scene.startedAt) + ' · 采集覆盖 ' + (scene.ratio * 100).toFixed(1) + '%');
        $('title-history').replaceChildren(...(scene.titleHistory || []).map(item => node('li', {}, when(item.at) + '　' + item.title)));
        $('coverage-gaps').replaceChildren(...(scene.gaps.length ? scene.gaps.map(([from, to]) => node('li', {}, '缺失 ' + when(from) + ' 至 ' + when(to))) : [node('li', {}, '已覆盖此场全部时间。')]));
    } else t('coverage', '选择单场直播可查看采集覆盖率与标题历史。');
}
async function refreshHistory() {
    const epoch = ++state.historyEpoch;
    const params = historyParams();
    const data = await api(url('/api/stats', params));
    if (state.tab !== 'history' || epoch !== state.historyEpoch) return;
    renderStats(data, JSON.stringify(params));
    await loadArchive();
}
function archiveFilters() {
    const params = historyParams();
    const kind = $('history-kind').value;
    let { from, to } = params;
    if (state.rank && JSON.stringify(params) === state.rankBounds[2]) {
        from = state.rankBounds[0] || from;
        to = state.rankBounds[1] || to;
    }
    return { ...params, from, to, q: $('history-q').value.trim(), kind,
        ...limits($('history-amount').value), rank: state.rank };
}
async function loadArchive(more = false) {
    const epoch = ++state.archiveEpoch;
    const args = archiveFilters();
    const chats = args.kind === 'chats';
    const before = more ? state.archiveNext : null;
    const data = await api(url(chats ? '/api/chats' : '/api/records',
        { ...args, kind: ['chats','records'].includes(args.kind) ? '' : args.kind, before: before?.[0], beforeKey: before?.[1], limit: 80 }));
    if (state.tab !== 'history' || epoch !== state.archiveEpoch) return;
    state.archiveNext = data.next;
    feed('archive-feed', data.items, '当前筛选条件下暂无归档。', more);
    $('archive-more').hidden = !data.next;
}
async function download(type) {
    const params = archiveFilters();
    if (type === 'chats') { delete params.min; delete params.max; }
    if (params.kind === 'chats' || params.kind === 'records') delete params.kind;
    const blob = await api(url('/api/export', { ...params, type }), { binary: true });
    const path = URL.createObjectURL(blob);
    const anchor = node('a', { href: path, download: 'B站-' + (type === 'chats' ? '弹幕' : '礼物与SC') + '-' + (params.room || '全部房间') + '.csv' });
    document.body.append(anchor); anchor.click(); anchor.remove();
    setTimeout(() => URL.revokeObjectURL(path), 1500);
    notice('CSV 已生成');
}
async function openTimeline(row) {
    const identity = row.uid ? { uid: row.uid } : { name: row.user };
    state.timeline = { identity, room: row.room, scene: state.tab === 'live' ? row.sceneId : state.scene };
    t('timeline-title', (row.user || row.uid || '未知用户') + ' · 个人时间轴');
    $('timeline-all').checked = false;
    if (!$('timeline-dialog').open) $('timeline-dialog').showModal();
    await loadTimeline();
}
async function loadTimeline(more = false) {
    const epoch = ++state.timelineEpoch;
    const { identity, ...scope } = state.timeline;
    const before = more ? state.timelineNext : null;
    const data = await api(url('/api/timeline', {
        ...identity, ...($('timeline-all').checked ? {} : scope), before: before?.[0], beforeKey: before?.[1], limit: 80 }));
    if (epoch !== state.timelineEpoch) return;
    state.timelineNext = data.next;
    feed('timeline-items', data.items, '这个范围内没有记录。', more);
    $('timeline-more').hidden = !data.next;
}

let bulkDirty = false;
function dictionaryWords(key) {
    return sortWordsAlphaPinyin(String(state.dictionary[key] || '').split(/[\n\r,，;；]+/).map(word => word.trim()).filter(Boolean));
}
function renderDictionary(highlight) {
    const groups = new Map();
    const [keep, ignore] = dictKeys.map(dictionaryWords);
    if (!bulkDirty) {
        $('keep-words').value = keep.join('\n');
        $('ignore-words').value = ignore.join('\n');
    }
    t('dict-size', '保留 ' + keep.length + ' · 忽略 ' + ignore.length);
    [keep, ignore].forEach((words, kind) => words.forEach(word => {
        const initial = getWordInitialLetter(word);
        if (!groups.has(initial)) groups.set(initial, []);
        groups.get(initial).push({ word, kind });
    }));
    const alphabet = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ', '#'];
    $('dict-index').replaceChildren(...alphabet.filter(letter => groups.has(letter))
        .map(letter => node('a', { href: '#dict-' + encodeURIComponent(letter), onClick: event => {
            event.preventDefault(); $('dict-' + letter)?.scrollIntoView({ block: 'center' });
        } }, letter)));
    const panels = alphabet.filter(letter => groups.has(letter)).map(letter => {
        const chips = groups.get(letter).map(({ word, kind }) => node('span',
            { class: 'chip' + (highlight === word ? ' highlight' : ''), title: kind ? '忽略词' : '保留词' },
            (kind ? '− ' : '') + word));
        return node('section', { id: 'dict-' + letter, class: 'dict-group' },
            node('h3', {}, letter), node('div', { class: 'chips' }, ...chips));
    });
    $('dict-groups').replaceChildren(...(panels.length ? panels : [blank('词库为空。')]));
    if (highlight) $('dict-groups').querySelector('.highlight')?.scrollIntoView({ block: 'nearest' });
}
let lastEdit = 0;
function edited(key, value) {
    lastEdit = Math.max(Date.now(), lastEdit + 1);
    return { key, value, updatedAt: lastEdit, author: 'desktop' };
}
function pushValues(batch) { return api('/api/sync/push', { method: 'POST', body: batch }); }
async function saveDictionary(entries, highlight) {
    const result = await pushValues({ custom_dict: entries });
    if (result.rejected.length) throw Error('词库内容超出允许长度');
    for (const item of entries) state.dictionary[item.key] = item.value;
    bulkDirty = false;
    renderDictionary(highlight);
    notice('词库已保存，榜单会使用新词条。');
}
function renderSettings() {
    const fields = Object.entries(state.settings).map(([key, value]) => {
        const input = key === 'themeMode' ? node('select', {}, opt('auto','跟随系统'), opt('light','亮色'), opt('dark','暗色'))
            : node('input', { type: typeof value === 'boolean' ? 'checkbox' : 'number',
                ...(typeof value === 'number' ? { min: key === 'maxLikeNumber' ? 0 : 500, max: key === 'maxLikeNumber' ? 1000 : 600000, step: 1 } : {}) });
        if (input.type === 'checkbox') input.checked = value;
        else input.value = value;
        input.addEventListener('change', async () => {
            const value = input.type === 'checkbox' ? input.checked : input.type === 'number' ? input.valueAsNumber : input.value;
            try {
                const result = await pushValues({ settings: [edited(key, value)] });
                if (result.rejected.length) throw Error('请填写有效设置');
                state.settings[key] = value;
                applyTheme();
            } catch (error) { renderSettings(); fail(error); }
        });
        return node('label', { class: 'switch-row' }, node('span', {}, labels[key] || key), input);
    });
    $('settings-fields').replaceChildren(...fields);
}
function renderNetwork(network) {
    $('lan-toggle').checked = network.lan;
    t('lan-addresses', network.lan
        ? ((network.addresses.join(' · ') || '当前未检测到 IPv4 地址') + '。请在受信任的局域网使用。')
        : '默认仅在本机开放面板。');
}

function chooseTab(tab) {
    state.tab = tab;
    for (const name of Object.keys(tabs)) $(name).hidden = name !== tab;
    for (const button of selectAll('.nav')) {
        const active = button.dataset.tab === tab;
        button.classList.toggle('active', active);
        if (active) button.setAttribute('aria-current', 'page');
        else button.removeAttribute('aria-current');
    }
    t('page-title', tabs[tab][0]); t('page-info', tabs[tab][1]);
    if (tab === 'history') void loadScenes().catch(fail);
    else scheduleRefresh(0);
}
let timer;
function scheduleRefresh(delay = 900) {
    if (timer) return;
    timer = setTimeout(() => {
        timer = null;
        if (state.tab === 'live') void refreshLive().catch(fail);
        else if (state.tab === 'history' && !state.archiveNext) void refreshHistory().catch(fail);
    }, delay);
}
let socket, retry = 800;
async function connectEvents() {
    try {
        const { ticket } = await api('/api/ws-ticket', { method: 'POST' });
        socket = new WebSocket('ws://' + location.host + '/api/ws?ticket=' + ticket);
        socket.onopen = () => {
            retry = 800;
            $('sync-dot').className = 'dot ok';
            t('sync-state', state.lastSync ? '本地服务 · 脚本猫近期已同步' : '本地服务已连接');
        };
        socket.onmessage = event => {
            const message = JSON.parse(event.data);
            if (message.type === 'rooms' || message.type === 'archive') void refreshRooms().catch(fail);
            if (message.type === 'archive') {
                t('sync-state', '本地服务 · 归档已更新');
                if (state.tab === 'history' && !state.archiveNext) void loadScenes().catch(fail);
            }
            if (message.type === 'events') scheduleRefresh();
            if (message.type === 'config') {
                void api('/api/bootstrap').then(({ settings, dictionary }) => {
                    const settingsChanged = JSON.stringify(state.settings) !== JSON.stringify(settings);
                    Object.assign(state, { settings, dictionary });
                    if (settingsChanged) { applyTheme(); renderSettings(); }
                    renderDictionary();
                    if (state.tab === 'history') void refreshHistory().catch(fail);
                }).catch(fail);
            }
        };
        socket.onclose = reconnect;
    } catch (error) { reconnect(); }
}
function reconnect() {
    $('sync-dot').className = 'dot wait';
    t('sync-state', '正在重连本地服务');
    if ($('token-dialog').open) return;
    setTimeout(() => void connectEvents(), retry);
    retry = Math.min(15000, retry * 2);
}

function bindForm(id, handler) {
    $(id).addEventListener('submit', async event => {
        event.preventDefault();
        const form = event.currentTarget;
        const button = form.querySelector('button:not([type]),button[type=submit]');
        if (button?.disabled) return;
        if (button) button.disabled = true;
        try { await handler(Object.fromEntries(new FormData(form)), form); }
        catch (error) { fail(error); }
        finally { if (button) button.disabled = false; }
    });
}
function action(id, handler, type = 'click') {
    $(id).addEventListener(type, () => Promise.resolve().then(handler).catch(fail));
}
function resetRank() {
    state.rank = '';
    $('clear-rank').hidden = true;
}
bindForm('token-form', async ({ token: value }, form) => {
    token = value.trim();
    await bootstrap();
    sessionStorage.setItem('toolbox-token', token);
    form.reset();
});
$('token-dialog').addEventListener('cancel', event => event.preventDefault());
bindForm('room-form', async ({ room }, form) => {
    const data = await api('/api/rooms', { method: 'POST', body: { room: room.trim() } });
    state.room = data.room; form.reset(); await refreshRooms(); chooseTab('live');
});
bindForm('dict-add', async ({ kind, word }, form) => {
    const cleaned = word.normalize('NFKC').trim();
    if (!cleaned) return;
    const key = dictKeys[Number(kind)];
    const list = dictionaryWords(key);
    if (!list.some(item => item.toLowerCase() === cleaned.toLowerCase())) list.push(cleaned);
    await saveDictionary([edited(key, sortWordsAlphaPinyin(list).join('\n'))], cleaned);
    form.elements.word.value = '';
});
for (const id of ['keep-words','ignore-words']) $(id).addEventListener('input', () => { bulkDirty = true; });
bindForm('dict-bulk', () => saveDictionary([edited(dictKeys[0], $('keep-words').value), edited(dictKeys[1], $('ignore-words').value)]));
bindForm('emote-search', async ({ by, value }) => {
    const view = $('emote-results');
    view.replaceChildren(blank('正在查询 B 站表情目录…'));
    try {
        const result = await api(url('/api/emotes', { [by]: value.trim() }));
        const cards = result.groups.map(group => node('article', { class: 'glass' }, node('h2', {}, group.label + ' · ' + group.name),
            node('div', { class: 'emote-grid' }, ...group.items.map(item => node('div', { class: 'emote-tile' },
                image(item), item.name || '表情', node('small', {}, item.locked == null ? '状态未知' : item.locked ? '未解锁' : '已解锁'))))));
        const errors = result.errors.map(error => blank(error.label + ' · ' + error.message));
        view.replaceChildren(...(cards.length ? cards : [blank('没有返回可预览的表情。')]), ...errors);
    } catch (error) { view.replaceChildren(blank(error.message)); }
});
const openAccount = () => {
    if (!state.local) return;
    if (!$('account-dialog').open) $('account-dialog').showModal();
};
action('account-open', openAccount);
action('account-settings', openAccount);
bindForm('cookie-form', async ({ cookie }, form) => {
    try {
        state.account = await api('/api/account/cookie', { method: 'POST', body: { cookie } });
        showAccount();
        notice('B 站账号已保存');
    } finally { form.reset(); }
});
action('account-logout', async () => {
    state.account = await api('/api/account', { method: 'DELETE' });
    showAccount();
    $('qr-content').replaceChildren();
});
let qrGeneration = 0;
$('account-dialog').addEventListener('close', () => { qrGeneration++; $('qr-content').replaceChildren(); });
action('qr-start', async () => {
    const generation = ++qrGeneration;
    const entry = await api('/api/account/qr', { method: 'POST' });
    if (generation !== qrGeneration) return;
    const info = node('p', { class: 'muted' }, '请用 B 站 App 扫码并确认');
    $('qr-content').replaceChildren(node('img', { src: entry.image, alt: 'B 站官方登录二维码', width: 180, height: 180 }), info);
    const poll = async () => {
        if (generation !== qrGeneration || !$('account-dialog').open) return;
        try {
            const status = await api('/api/account/qr/status', { method: 'POST', body: { id: entry.id } });
            if (generation !== qrGeneration) return;
            if (status.state === 'logged-in') {
                state.account = status; showAccount(); $('qr-content').replaceChildren(); return;
            }
            if (status.state === 'expired' || Date.now() > entry.until) { info.textContent = '二维码已过期，请重新生成。'; return; }
            if (status.state === 'scanned') info.textContent = '已扫码，请在手机上确认。';
            setTimeout(() => void poll(), 2200);
        } catch (error) { info.textContent = error.message; }
    };
    void poll();
});
action('lan-toggle', async () => {
    try { renderNetwork(await api('/api/network', { method: 'POST', body: { enabled: $('lan-toggle').checked } })); }
    catch (error) { $('lan-toggle').checked = !$('lan-toggle').checked; throw error; }
}, 'change');
action('pair-copy', async () => {
    try { await navigator.clipboard.writeText(token); notice('配对 Token 已复制'); }
    catch { window.prompt('复制配对 Token', token); }
});
action('pause', () => {
    state.paused = !state.paused;
    t('pause', state.paused ? '继续刷新' : '暂停刷新');
    if (!state.paused) return refreshLive();
});
for (const id of ['live-q','live-guard','live-amount']) action(id, () => refreshLive(true), id === 'live-q' ? 'input' : 'change');
for (const button of selectAll('#live-kind button')) button.addEventListener('click', () => {
    state.kind = button.dataset.kind;
    for (const item of selectAll('#live-kind button')) item.classList.toggle('selected', button === item);
    t('record-title', button.textContent);
    fillAmounts('live-amount', state.kind);
    void refreshLive(true).catch(fail);
});
action('history-room', () => {
    state.historyRoom = $('history-room').value;
    state.scene = '';
    resetRank();
    return loadScenes();
}, 'change');
action('history-scene', () => {
    state.scene = $('history-scene').value;
    resetRank();
    return refreshHistory();
}, 'change');
for (const id of ['history-window','history-from','history-to']) action(id, () => {
    $('history-dates').hidden = $('history-window').value !== 'custom';
    resetRank();
    return refreshHistory();
}, 'change');
action('history-kind', () => {
    resetRank();
    fillAmounts('history-amount', $('history-kind').value);
    $('history-amount').hidden = $('history-kind').value === 'chats';
    return loadArchive();
}, 'change');
action('history-amount', () => loadArchive(), 'change');
let historySearch;
$('history-q').addEventListener('input', () => {
    clearTimeout(historySearch);
    historySearch = setTimeout(() => void loadArchive().catch(fail), 160);
});
action('clear-rank', () => { resetRank(); return loadArchive(); });
action('archive-more', () => loadArchive(true));
action('timeline-more', () => loadTimeline(true));
action('timeline-all', () => loadTimeline(), 'change');
action('export-chats', () => download('chats'));
action('export-records', () => download('records'));
for (const button of selectAll('.nav')) button.addEventListener('click', () => chooseTab(button.dataset.tab));
for (const button of selectAll('[data-close]')) button.addEventListener('click', () => $(button.dataset.close).close());
$('settings-form').addEventListener('submit', event => event.preventDefault());
fillAmounts('live-amount', state.kind);
fillAmounts('history-amount', 'gifts');
$('history-amount').hidden = true;
void bootstrap().catch(fail);
