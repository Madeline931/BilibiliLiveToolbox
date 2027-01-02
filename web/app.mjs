import { getWordInitialLetter, normalizeDict, parseCustomList } from './words.mjs';

const $ = id => document.getElementById(id);
const selectAll = selector => Array.from(document.querySelectorAll(selector));
const guardLabels = ['', '总督', '提督', '舰长'];
const dictKeys = ['toolbox.customWords', 'toolbox.ignoreWords'];
const tabs = {
    live: ['实时监控', '查看当前直播的弹幕、礼物、大航海和SC'],
    reports: ['长期分析','主播报告、大航海趋势、场次对比和观众档案'],
    history: ['历史复盘', '按房间、场次或时间范围查看归档'],
    dictionary: ['专属分词表', '调整高频词榜单使用的全局词库'],
    emotes: ['表情预览', '查询主播相关表情包和账号解锁状态'],
    settings: ['联动设置', '管理桌面端本地设置、浏览器脚本配对与采集选项']
};
const labels = {
    autoLikeEnabled: '网页自动点赞', likeClickDelayMinRange: '点赞最短间隔（毫秒）',
    likeClickDelayMaxRange: '点赞最长间隔（毫秒）', onlyLikeFollow: '仅点赞已关注主播',
    maxLikeNumber: '每主播每日点赞上限', showLikeAnimation: '显示点赞动画',
    showLikeCountText: '显示点赞数量', liveRecordsEnabled: '记录礼物与SC',
    ignoreFreeGifts: '忽略免费礼物', emoteEnabled: '网页表情增强',
    hideLocked: '隐藏锁定表情', emoteDebug: '表情调试日志', eventReminderEnabled: '直播活动提醒',
    eventFreeOnly: '仅提醒免费活动', eventTitleFlash: '活动提醒时闪烁标题', themeMode: '网页脚本面板明暗'
};

const UI_SKINS = [
    { id: 'bili-auto', name: '经典粉蓝 · 跟随系统', mode: 'auto', group: 'auto', tag: '自动', desc: '跟随系统或脚本明暗设置，自动在经典粉蓝与经典深空间切换' },
    { id: 'bili-light', name: '经典粉蓝', mode: 'light', group: 'light', tag: '浅色', desc: '原版B站樱花粉与哔哩蓝，清爽轻盈、辨识度高' },
    { id: 'paper-warm', name: '宣纸暖茶', mode: 'light', group: 'light', tag: '浅色', desc: '低蓝光温润米纸底配陶土红茶与松石青，长时间看弹幕与笔记最护眼' },
    { id: 'mint-sea', name: '薄荷海盐', mode: 'light', group: 'light', tag: '浅色', desc: '清透青白底配翡翠青与晴空蓝，视觉降噪强、表格图表清晰利落' },
    { id: 'iris-mist', name: '鸢尾雾紫', mode: 'light', group: 'light', tag: '浅色', desc: '薰衣草柔白底配鸢尾紫与柔玫红，精致柔和且层次分明' },
    { id: 'bili-dark', name: '经典深空', mode: 'dark', group: 'dark', tag: '深色', desc: '原版深蓝黑玻璃拟态配霓虹粉蓝渐变，直播氛围感强' },
    { id: 'nord-frost', name: '北欧霜蓝', mode: 'dark', group: 'dark', tag: '深色', desc: '低眩光石板蓝灰底配冰霜蓝与暖珊瑚，通宵挂机盯盘不易视疲劳' },
    { id: 'forest-pine', name: '深林苔绿', mode: 'dark', group: 'dark', tag: '深色', desc: '沉静墨绿黑底配柔翠绿与暖金琥珀，专业数据终端风、冷静耐看' },
    { id: 'amber-noir', name: '落日黑金', mode: 'dark', group: 'dark', tag: '深色', desc: '暖炭黑底配香槟金与日落珊瑚红，无冷蓝光刺激、营收质感突出' }
];
const UI_SKIN_KEY = 'toolbox.uiSkin';
function readSkinPref() {
    try {
        const v = localStorage.getItem(UI_SKIN_KEY);
        return UI_SKINS.some(s => s.id === v) ? v : 'bili-auto';
    } catch { return 'bili-auto'; }
}
function writeSkinPref(id) {
    try { localStorage.setItem(UI_SKIN_KEY, id); } catch {}
}

let token = document.querySelector('meta[name=toolbox-token]').content || sessionStorage.getItem('toolbox-token') || '';
const state = { tab: 'live', room: '', historyRoom: '', scene: '', kind: 'gifts', paused: false,
    rooms: [], archiveRooms: [], roomAliases: {}, settings: {}, dictionary: {}, rank: '', rankBounds: [], account: null,
    buildInfo: null, scriptClients: [], localUserscriptUrl: '', lastReleaseInfo: null,
    liveEpoch: 0, historyEpoch: 0, archiveEpoch: 0, timelineEpoch: 0, archiveNext: null, timelineNext: null,archiveOrder:'asc',timelineOrder:'asc',anchorHistory:[] };
const METRIC_GLOSSARY = {
    '在线峰值': '自v2.3.0起每分钟归档该分钟内观测到的最大在线人数；实时监控仍显示最新值。早期历史场次按原已保存分钟采样统计。',
    '高能峰值': '每分钟归档的高能榜最大观测人数；实时监控显示最新值。',
    '看过峰值': '每分钟归档的累计看过最大观测值；实时监控显示最新值。',
    '互动率': '统计范围内发言人数（含无UID昵称估算）除以在线峰值；缺少在线峰值时显示—。',
    '归档营收': '统计范围内已归档的礼物、大航海与SC人民币面值总和，不含未入库或免费礼物。',
    '总营收': '当前范围内已归档的礼物、大航海与SC人民币面值总和。',
    '发言人数': '优先按UID去重；缺少UID的历史弹幕按同房间同昵称估算。',
    '热词采样': '时段热词默认快速预览最多4,000条，单场战报默认采样最近20万条；均可手动触发后台完整分析。',
    '采集覆盖率': '已记录覆盖时长占本场直播时长的比例；若下播时间未确认，则显示截至停采时的观测覆盖率。',
    '采集空档': '由本场起止时间减去已记录覆盖区间与停播区间得出；反映采集缺失窗口。',
    'WS断线': '自v2.3.0起仅统计直播中WebSocket异常断开次数，自动排除主动停采、正常下播与程序退出；历史场次显示未记录。'
};
function metricTip(key) {
    const tip = METRIC_GLOSSARY[key];
    if (!tip) return null;
    return node('button', { type: 'button', class: 'metric-tip', 'data-tip': tip, 'aria-label': key + '口径说明：' + tip, onClick: e => e.stopPropagation() }, '?');
}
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
function notice(message, failed = false, duration = failed ? 10000 : 4100) {
    const alert = $('alert');
    alert.hidden = false;
    alert.textContent = message;
    alert.classList.toggle('error', failed);
    clearTimeout(noticeTimeout);
    noticeTimeout = setTimeout(() => { alert.hidden = true; }, duration);
}
function noticeWithOpenFolder(message, savedPath) {
    notice(message, false, 12000);
    if (savedPath && state.local === true && !state.preview) {
        $('alert').append(' ', node('button', {
            type: 'button',
            class: 'subtle',
            onClick: () => void api('/api/export/open-folder', { method: 'POST', body: { path: savedPath } }).catch(fail)
        }, '打开所在文件夹'));
    }
}
function fail(error) { if (error?.name === 'AbortError') return; notice(error.message || String(error), true); }

const inflightGets = new Map();
async function api(path, options = {}) {
    const { method = 'GET', body, binary = false, signal } = options;
    const dedupKey = method === 'GET' && !binary && !signal && body === undefined ? path : '';
    if (dedupKey && inflightGets.has(dedupKey)) return inflightGets.get(dedupKey);
    const run = (async () => {
        const headers = { 'X-Toolbox-Token': token };
        if (body !== undefined) headers['Content-Type'] = 'application/json';
        const response = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), cache: 'no-store', signal });
        if (!response.ok) {
            const data = await response.json().catch(() => ({}));
            if (response.status === 401 && !$('token-dialog').open) $('token-dialog').showModal();
            throw Error(data.error || '请求失败（' + response.status + '）');
        }
        return binary ? response.blob() : response.json();
    })();
    if (dedupKey) {
        inflightGets.set(dedupKey, run);
        run.finally(() => { if (inflightGets.get(dedupKey) === run) inflightGets.delete(dedupKey); });
    }
    return run;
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
    return src ? node('img', { class: outputClass, src, alt: emoji.name || '表情', title: emoji.fullName || String(emoji.rawName||emoji.name||'表情').replace(/^\[|\]$/g,''), loading: 'lazy' }) : null;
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
        ? [['0:50','¥50以下'],['50:100','¥50–99.99'],['100:500','¥100–499.99'],['500:1000','¥500–999.99'],['1000:2000','¥1000–1999.99'],['2000:','¥2000起']]
        : [['free','免费'],['0.001:10','¥10以下'],['10:50','¥10–49.99'],['50:200','¥50–199.99'],['200:1000','¥200–999.99'],['1000:','¥1000起']];
    $(target).replaceChildren(opt('', '全部金额'), ...values.map(([value, label]) => opt(value, label)),opt('custom','自定义金额'));
    const custom=$(target.replace('-amount','-custom'));if(custom)custom.hidden=true;
}
const limits = prefix => {
    const value=$(prefix+'-amount').value;
    $(prefix+'-custom').hidden=value!=='custom'||(prefix==='history'&&$('history-kind').value==='chats');
    if(value==='free')return {free:1};
    if(value==='custom'){
        let min=$(prefix+'-min').value,max=$(prefix+'-max').value;
        return {min,max,maxInclusive:1};
    }
    const [min,max]=value.split(':');return {min,max};
};

function rowCard(row, canDelete=false, opts=null) {
    const chat = !row.kind || row.kind === 'chat';
    const tier = chat ? '' : amountTier(row);
    const header = node('div', { class: 'row-head' });
    if (opts?.originLabel) {
        header.append(node('button', {
            type: 'button',
            class: 'row-origin-btn',
            title: opts.originTitle || '跳转至该房对应场次复盘',
            onClick: event => { event.stopPropagation(); opts.onJumpOrigin?.(row); }
        }, opts.originLabel));
    }
    if (!chat) header.append(node('span', { class: 'rec-pill ' + tier },
        row.kind === 'sc' ? 'SC' : row.kind === 'guard' ? '大航海' : '礼物'));
    header.append(node('button', { class: 'user', title: opts?.onMenu ? '点击打开观众快捷操作' : undefined, onClick: event => {
        if (opts?.onMenu) { event.stopPropagation(); opts.onMenu(row, event.currentTarget, event); }
        else void openTimeline(row).catch(fail);
    } }, row.user || '未知用户'));
    if (row.wealthLevel > 0) header.append(node('span', { class: 'ub-wealth wl-t' + Math.min(6, Math.floor(row.wealthLevel / 10)) }, '✦ ' + row.wealthLevel));
    if (row.medalName && row.medalLevel > 0) header.append(node('span', { class: 'ub-medal md-t' + Math.min(8, Math.floor(row.medalLevel / 10)) },
        row.medalName + ' ' + row.medalLevel));
    if (guardLabels[row.guardLevel]) header.append(node('span', { class: 'rec-pill ' + guardTier(row.guardLevel) }, guardLabels[row.guardLevel]));
    if (!chat && row.price != null) header.append(node('strong', { class: 'price' }, money.format(row.price)));
    header.append(node('time', { title: when(row.time) }, timeOnly(row.time)));
    if (opts?.onMenu) header.append(node('button', {
        type: 'button',
        class: 'row-more-btn',
        'aria-label': '观众快捷操作',
        title: '快捷操作（画像、只看TA、复制、空间）',
        onClick: event => { event.stopPropagation(); opts.onMenu(row, event.currentTarget, event); }
    }, '⋯'));
    if(canDelete&&state.scene&&row.sceneId===state.scene&&state.scene!=='unassigned')header.append(node('button',{onClick:()=>editMark({at:row.time,label:row.text?.slice(0,200)})},'书签'));
    if(canDelete)header.append(node('button',{type:'button',class:'delete-row','aria-label':'删除此条记录',title:'删除此条记录',onClick:event=>{
        event.stopPropagation();void openDeletion({scope:chat?'chat':'record',room:row.room,targetKey:row.key}).catch(fail);
    }},'×'));
    const text = node('div');
    if (!chat) {
        text.append(row.text || '—', row.kind !== 'sc' && row.quantity ? ' ×' + row.quantity + (row.unit || '') : '');
        if (row.bagValued || row.possibleDuplicate) text.append(node('small', {}, '　' + [row.bagValued && '背包估值', row.possibleDuplicate && '疑似重复'].filter(Boolean).join(' · ')));
    } else {
        const emojis=row.emojis||[];
        const content=String(row.text||'').replace(/upower_(?=\[)/gi,'');
        const clean=v=>String(v||'').replace(/^upower_(?=\[)/i,'').replace(/^\[|\]$/g,'').trim().toLowerCase();
        const map=new Map();
        for(const emoji of emojis)for(const key of [emoji.rawName,emoji.fullName,emoji.id,...(!emoji.rawName&&!emoji.fullName?[emoji.name]:[])])if(key)map.set(clean(key),emoji);
        let position=0;
        const used=new Set();
        for(const match of content.matchAll(/(?:upower_)?\[[^\[\]\r\n]{1,150}\]/gi)){
            text.append(content.slice(position,match.index));
            const emoji=map.get(clean(match[0]));
            const img=emoji&&image(emoji);
            text.append(img||match[0]);if(img)used.add(emoji);
            position=match.index+match[0].length;
        }
        if(!row.imageOnly||position)text.append(content.slice(position));
        for(const emoji of emojis)if(!used.has(emoji)&&(row.imageOnly||!content.includes(emoji.rawName||emoji.name)))text.append(image(emoji)||node('span',{class:'pill'},emoji.name||'表情'));

    }
    const chatGuard = chat && row.guardLevel >= 1 && row.guardLevel <= 3 ? ' guard-' + row.guardLevel : '';
    const card = node('article', { class: 'row ' + (chat ? 'comment' + chatGuard : 'rec-card ' + tier) }, header, text);
    if (opts?.onMenu && typeof card.addEventListener === 'function') {
        card.addEventListener('contextmenu', event => {
            if (window.getSelection?.()?.toString()) return;
            event.preventDefault();
            opts.onMenu(row, null, event);
        });
    }
    return card;
}
const feedStates=new Map();
function feed(target, rows, message, mode='replace', scope='') {
    const el=$(target), live=target.startsWith('live-');
    let old=feedStates.get(target)||{rows:[],nodes:new Map(),scope:'',unseen:0};
    if(old.scope!==scope){old={rows:[],nodes:new Map(),scope,unseen:0};el.replaceChildren();}
    const near=el.scrollHeight-el.scrollTop-el.clientHeight<70;
    const scroll=el.scrollTop;
    const visible=[...el.children].find(x=>x.getBoundingClientRect().bottom>el.getBoundingClientRect().top);
    const topKey=visible?.dataset.key,offset=visible?visible.getBoundingClientRect().top:0;
    let merged=mode==='replace'?rows:[...old.rows,...rows];
    merged=[...new Map(merged.map(r=>[r.key,r])).values()];
    const asc=live||target==='archive-feed'&&state.archiveOrder==='asc'||target==='timeline-items'&&state.timelineOrder==='asc';
    merged.sort((a,b)=>(asc?1:-1)*(a.time-b.time||a.key.localeCompare(b.key)));
    const keys=new Set(merged.map(r=>r.key));
    const added=merged.filter(r=>!old.nodes.has(r.key)).length;
    for(const [key,v] of old.nodes)if(!keys.has(key)){v.el.remove();old.nodes.delete(key);}
    el.querySelector('.empty')?.remove();
    let cursor=el.firstElementChild;
    for(const row of merged){
        const crossOrigin = (target==='archive-feed' && !state.historyRoom) || (target==='timeline-items' && $('timeline-all')?.checked);
        const fingerprint=JSON.stringify([row, crossOrigin ? 1 : 0]);
        let entry=old.nodes.get(row.key);
        if(!entry||entry.fingerprint!==fingerprint){
            const rowOpts = {
                originLabel: crossOrigin && row.room ? roomLabel(row.room) : '',
                originTitle: crossOrigin && row.room ? ('点击跳转至' + roomLabel(row.room) + (row.sceneId && row.sceneId !== 'unassigned' ? '该场复盘对应时间点' : '归档')) : '',
                onJumpOrigin: r => {
                    if ($('timeline-dialog')?.open) $('timeline-dialog').close();
                    void locateSceneAt(r.room, r.sceneId || '', r.time).catch(fail);
                },
                onMenu: (r, anchor, ev) => openRowMenu(r, anchor, ev, target)
            };
            const card=rowCard(row,!live&&state.local===true&&!state.preview,rowOpts);card.dataset.key=row.key;
            if(entry){if(cursor===entry.el)cursor=card;entry.el.replaceWith(card);}
            entry={el:card,fingerprint};old.nodes.set(row.key,entry);
        }
        if(entry.el===cursor)cursor=cursor.nextElementSibling;
        else el.insertBefore(entry.el,cursor);
    }
    if(target==='archive-feed'){
 let prev,count=0;
 for(const row of merged){
  const card=old.nodes.get(row.key).el;
  card.querySelector('.repeat')?.remove();
  const same=$('collapse-repeat').checked&&!row.kind&&row.text&&prev?.text===row.text&&prev.sceneId===row.sceneId&&prev.room===row.room;
  card.hidden=!!same;
  if(!same){prev=row;count=1;continue}
  const first=old.nodes.get(prev.key).el;
  first.querySelector('.repeat')?.remove();first.append(node('strong',{class:'repeat'},' ×'+(++count)));
 }
}
 if(!merged.length)el.append(blank(message));
    old.rows=merged;feedStates.set(target,old);
    if(live&&(near||!topKey)){if(added&&topKey)el.scrollTo({top:el.scrollHeight,behavior:'smooth'});else el.scrollTop=el.scrollHeight;old.unseen=0;}
    else if(topKey&&old.nodes.has(topKey)){const anchor=old.nodes.get(topKey).el;el.scrollTop+=anchor.getBoundingClientRect().top-offset;}
    else el.scrollTop=scroll;
    if(live&&!near&&topKey)old.unseen+=added;
    const jump=$(target+'-jump');
    if(jump){jump.hidden=!old.unseen;jump.textContent='↓ 有'+old.unseen+'条新消息 / 回到底部';}
}
for(const target of ['live-chats','live-records']){
    const el=$(target),jump=$(target+'-jump');
    const reset=()=>{const s=feedStates.get(target);if(s)s.unseen=0;jump.hidden=true;};
    jump.addEventListener('click',()=>{el.scrollTo({top:el.scrollHeight,behavior:'smooth'});reset();});
    el.addEventListener('scroll',()=>{if(el.scrollHeight-el.scrollTop-el.clientHeight<70)reset();});
}

function showAccount() {
    const account = state.account?.account;
    $('account-open').textContent = account ? account.name : 'B站账号';
    $('account-logout').hidden = !state.account?.saved;
    const status = $('account-status');
    status.replaceChildren();
    if (account) {
        const avatar = image({ name: account.name, image: account.face });
        if (avatar) status.append(avatar, ' ');
        status.append(account.name + ' · UID ' + account.uid);
    } else status.append(state.account?.authError || '当前以访客身份运行');
}
const UI_SKIN_CHROME = {
    'bili-light': { dark: false, bg: '#f4f6fb', text: '#171a24', border: '#d8e0ee' },
    'paper-warm': { dark: false, bg: '#f6f1e7', text: '#2a241e', border: '#dfd4c2' },
    'mint-sea': { dark: false, bg: '#eff7f5', text: '#132624', border: '#cde2dd' },
    'iris-mist': { dark: false, bg: '#f4f2fa', text: '#1f1b2e', border: '#dcd5ee' },
    'bili-dark': { dark: true, bg: '#0b0e16', text: '#f1f4fa', border: '#1e2638' },
    'nord-frost': { dark: true, bg: '#1c212b', text: '#eceff4', border: '#2f3848' },
    'forest-pine': { dark: true, bg: '#0e1715', text: '#eaf3ef', border: '#20352e' },
    'amber-noir': { dark: true, bg: '#141210', text: '#f5efe6', border: '#2f2922' }
};
let lastSyncedChrome = '';
function syncNativeTitlebar(resolvedSkin) {
    if (!token || state.local !== true || state.preview) return;
    const chrome = UI_SKIN_CHROME[resolvedSkin];
    if (!chrome) return;
    const sig = resolvedSkin + ':' + chrome.bg;
    if (sig === lastSyncedChrome) return;
    lastSyncedChrome = sig;
    void api('/api/ui-theme', { method: 'POST', body: chrome }).catch(() => { lastSyncedChrome = ''; });
}
function applyTheme() {
    const skinId = readSkinPref();
    const chosen = UI_SKINS.find(s => s.id === skinId) || UI_SKINS[0];
    let polarity, resolvedSkin;
    if (chosen.mode === 'auto') {
        const mode = state.settings.themeMode;
        polarity = mode && mode !== 'auto' ? mode : (typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme:dark)').matches ? 'dark' : 'light');
        resolvedSkin = polarity === 'dark' ? 'bili-dark' : 'bili-light';
    } else {
        polarity = chosen.mode;
        resolvedSkin = chosen.id;
    }
    document.documentElement.dataset.theme = polarity;
    document.documentElement.dataset.skin = resolvedSkin;
    syncNativeTitlebar(resolvedSkin);
    const nameEl = $('skin-current-name');
    if (nameEl) nameEl.textContent = chosen.name + (chosen.mode === 'auto' ? '（当前：' + (polarity === 'dark' ? '深空' : '粉蓝') + '）' : ' · ' + chosen.tag);
    const descEl = $('skin-current-desc');
    if (descEl) descEl.textContent = chosen.desc;
    const body = $('skin-picker-body');
    if (body) {
        for (const card of body.querySelectorAll('.skin-card')) {
            card.setAttribute('aria-pressed', String(card.dataset.skinId === chosen.id));
        }
    }
}
function renderSkinPicker() {
    const host = $('skin-picker-body');
    if (!host) return;
    const current = readSkinPref();
    const groups = [
        ['自动适配', 'auto', true],
        ['浅色系（日间清晰 · 护眼阅读）', 'light', false],
        ['深色系（夜间挂机 · 低眩光）', 'dark', false]
    ];
    host.replaceChildren(...groups.map(([title, key, single]) => {
        const items = UI_SKINS.filter(s => s.group === key);
        return node('section', { class: 'skin-group' },
            node('div', { class: 'skin-group-title' }, title),
            node('div', { class: 'skin-grid' + (single ? ' single-col' : '') }, ...items.map(s => {
                const card = node('button', {
                    type: 'button',
                    class: 'skin-card',
                    'aria-pressed': String(s.id === current),
                    onClick: () => {
                        writeSkinPref(s.id);
                        applyTheme();
                        notice('已切换至「' + s.name + '」皮肤');
                    }
                },
                node('div', { class: 'skin-mini-preview', 'data-preview-skin': s.id, 'aria-hidden': 'true' },
                    node('div', { class: 'skin-mini-side' }, node('i'), node('i'), node('i')),
                    node('div', { class: 'skin-mini-main' },
                        node('div', { class: 'skin-mini-cards' }, node('span'), node('span')),
                        node('div', { class: 'skin-mini-line' }, node('i'), node('i'))
                    )
                ),
                node('div', { class: 'skin-card-meta' },
                    node('strong', {}, s.name),
                    node('span', { class: 'skin-mode-tag' }, s.tag)
                ),
                node('span', { class: 'skin-card-desc' }, s.desc));
                card.dataset.skinId = s.id;
                return card;
            }))
        );
    }));
}
matchMedia('(prefers-color-scheme:dark)').addEventListener('change', applyTheme);
applyTheme();

function renderSplashSettings() {
    const row = $('splash-settings');
    if (!row) return;
    const show = state.local === true && !state.preview;
    row.hidden = !show;
    if (!show) return;
    const sp = state.splash || { custom: false, name: '', bytes: 0, supported: false };
    const statusEl = $('splash-status');
    if (statusEl) {
        statusEl.textContent = sp.custom
            ? '已自定义：' + sp.name + '（' + (sp.bytes / 1048576).toFixed(2) + 'MiB，下次启动生效）'
            : '当前使用默认宣传图（支持PNG/JPG/WebP，建议16:9）';
    }
    $('splash-pick').disabled = !sp.supported;
    $('splash-reset').hidden = !sp.custom;
}

function renderExportSettings() {
    const card = $('export-settings');
    if (!card) return;
    const show = state.local === true && !state.preview;
    card.hidden = !show;
    if (!show) return;
    const prefs = state.exportPrefs || { mode: 'ask', defaultDir: '', resolvedDefaultDir: '', supported: false };
    $('export-mode').value = prefs.mode === 'fixed' ? 'fixed' : 'ask';
    const dirBox = $('export-dir-display');
    if (prefs.defaultDir) {
        dirBox.textContent = prefs.defaultDir;
        dirBox.classList.add('has-dir');
    } else {
        dirBox.textContent = prefs.resolvedDefaultDir
            ? '未固定目录（当前默认打开：' + prefs.resolvedDefaultDir + '）'
            : '未设置默认导出目录（导出时弹出保存窗口）';
        dirBox.classList.remove('has-dir');
    }
    $('export-pick-dir').disabled = !prefs.supported;
    $('export-open-dir').disabled = !prefs.supported || !(prefs.defaultDir || prefs.lastDir || prefs.resolvedDefaultDir);
    $('export-clear-dir').hidden = !prefs.defaultDir;
}

function renderNotifySettings() {
    const card = $('notify-settings');
    if (!card) return;
    const show = state.local === true && !state.preview;
    card.hidden = !show;
    if (!show) return;
    const n = state.notifications || { enabled: true, liveStart: true, liveEnd: false, dndEnabled: false, dndStart: '00:00', dndEnd: '08:00', sound: true, cooldownSec: 60, supported: false };
    $('notify-enabled').checked = Boolean(n.enabled);
    $('notify-live-start').checked = Boolean(n.liveStart);
    $('notify-live-end').checked = Boolean(n.liveEnd);
    $('notify-sound').checked = Boolean(n.sound);
    $('notify-dnd-enabled').checked = Boolean(n.dndEnabled);
    $('notify-dnd-start').value = n.dndStart || '00:00';
    $('notify-dnd-end').value = n.dndEnd || '08:00';
    const cd = String(n.cooldownSec || 60);
    if ([...$('notify-cooldown').options].some(o => o.value === cd)) $('notify-cooldown').value = cd;
    const off = !n.enabled;
    for (const id of ['notify-live-start', 'notify-live-end', 'notify-sound', 'notify-dnd-enabled', 'notify-cooldown']) $(id).disabled = off;
    $('notify-dnd-start').disabled = off || !n.dndEnabled;
    $('notify-dnd-end').disabled = off || !n.dndEnabled;
    $('notify-test').disabled = !n.supported;
    const hint = $('notify-hint');
    if (hint) {
        hint.textContent = n.lastError
            ? '最近发送异常：' + n.lastError
            : n.inDnd
                ? '当前处于免打扰时段（' + n.dndStart + '–' + n.dndEnd + '），已自动静音开播/下播弹窗。'
                : '可在左侧监测房间点击「⋯」单独关闭某个房间的开播提醒；同一场次自动去重不会重复刷屏。';
    }
}

function renderDesktopPrefs() {
    const sel = $('desktop-close-action');
    if (sel) sel.value = state.desktopPrefs?.closeAction === 'exit' ? 'exit' : 'tray';
    const verEl = $('app-version-tag');
    if (verEl && state.version) verEl.textContent = 'v' + state.version;
    const buildEl = $('app-build-tag');
    if (buildEl) {
        const commit = state.buildInfo?.desktopCommit || state.buildInfo?.serverCommit || '';
        buildEl.textContent = commit ? '(' + commit + ')' : '';
    }
    renderVersionConsistency();
}

function renderVersionConsistency() {
    const host = $('version-consistency-body');
    if (!host) return;
    const bi = state.buildInfo || { version: state.version || '2.3.0', serverCommit: 'dev', desktopCommit: 'dev', protocolVersion: 2 };
    const clients = Array.isArray(state.scriptClients) ? state.scriptClients : [];
    const rel = state.lastReleaseInfo;
    const curVer = bi.version || state.version || '2.3.0';
    const anyOld = clients.some(c => !c.scriptVersion || c.scriptVersion !== curVer);
    const scriptBadge = !clients.length
        ? ['muted', '未检测到活跃脚本']
        : anyOld
            ? ['warn', '存在旧版或未知脚本']
            : ['ok', '已一致（' + clients.length + '个标签页）'];
    const relBadge = !rel
        ? ['muted', '点击上方检查更新']
        : rel.noReleaseYet
            ? ['muted', '暂未发布']
            : rel.hasUpdate
                ? ['warn', '有新版本v' + rel.latestVersion]
                : ['ok', '已是最新v' + rel.latestVersion];
    const rows = [
        ['桌面客户端', 'v' + curVer + ' · 构建 ' + (bi.desktopCommit || 'dev'), ['ok', state.desktopShell ? '桌面壳运行中' : '网页模式']],
        ['本地服务端', 'v' + curVer + ' · 构建 ' + (bi.serverCommit || 'dev') + (bi.buildTime ? ' · ' + bi.buildTime.slice(0, 10) : ''), ['ok', '运行正常']],
        ['浏览器脚本', clients.length ? clients.length + '个活跃实例' : '打开B站直播间并配对后自动上报', scriptBadge],
        ['同步协议', 'v' + (bi.protocolVersion || 2), ['ok', '兼容']],
        ['GitHub正式版', rel ? (rel.noReleaseYet ? '暂未发布' : 'v' + rel.latestVersion) : '未检查', relBadge]
    ];
    const table = node('div', { class: 'version-table' }, ...rows.map(([name, meta, [cls, badge]]) =>
        node('div', { class: 'version-row' },
            node('span', { class: 'v-name' }, name),
            node('span', { class: 'v-meta' }, meta),
            node('span', { class: 'version-badge ' + cls }, badge)
        )
    ));
    const listNodes = [table];
    if (clients.length) {
        const now = Date.now();
        listNodes.push(node('div', { class: 'sync-client-list' }, ...clients.map(c => {
            const verText = c.scriptVersion ? ('v' + c.scriptVersion + (c.scriptBuild ? ' (' + c.scriptBuild + ')' : '')) : '版本未知（旧脚本）';
            const mismatch = !c.scriptVersion || c.scriptVersion !== curVer;
            const ageSec = Math.max(0, Math.round((now - (c.lastSeen || now)) / 1000));
            const roomTxt = c.roomId ? '房间' + c.roomId : '非直播间页';
            const tabTxt = c.instanceId && c.instanceId !== 'legacy' ? '标签' + c.instanceId.slice(-6) : '旧版单实例';
            const anom = [];
            if (c.syncSummary?.quarantinedDeletions) anom.push('删除隔离' + c.syncSummary.quarantinedDeletions);
            if (c.syncSummary?.rejected) anom.push('拒绝' + c.syncSummary.rejected);
            if (c.syncSummary?.recoveryPending) anom.push('待核验' + c.syncSummary.recoveryPending);
            return node('div', { class: 'sync-client-row' },
                node('span', {}, tabTxt + ' · ' + roomTxt + ' · ' + verText + (anom.length ? ' · ' + anom.join('/') : '')),
                node('span', { class: 'version-badge ' + (mismatch ? 'warn' : 'ok') }, (mismatch ? '建议更新 · ' : '') + ageSec + '秒前心跳')
            );
        })));
    }
    host.replaceChildren(...listNodes);
}

async function refreshVersionStatus() {
    if (!state.local || state.preview) return;
    const data = await api('/api/version-status');
    state.buildInfo = {
        version: data.version,
        serverCommit: data.serverCommit,
        desktopCommit: data.desktopCommit,
        buildTime: data.buildTime,
        protocolVersion: data.protocolVersion,
        userscriptUpdateUrl: data.userscriptUpdateUrl
    };
    state.scriptClients = data.scriptClients || [];
    state.localUserscriptUrl = data.localInstallUrl || state.localUserscriptUrl;
    renderDesktopPrefs();
}

async function bootstrap() {
    if (!token) { $('token-dialog').showModal(); return; }
    const data = await api('/api/bootstrap');
    Object.assign(state, data);
    if ($('token-dialog').open) $('token-dialog').close();
    $('account-open').hidden = $('account-settings').hidden = $('lan-toggle').disabled = !data.local;
    $('browser-open').hidden = !data.local;
    if($('hud-toggle'))$('hud-toggle').hidden=!data.local||Boolean(data.preview);
    if($('live-summary-wrap'))$('live-summary-wrap').hidden=Boolean(data.preview);
    $('archive-tools').hidden=$('room-form').hidden=!data.local||data.preview;
    if(state.tab==='settings'&&data.local)void archivePanel();
    t('pair-address', 'http://127.0.0.1:' + data.network.port);
    $('browser-open').href='http://127.0.0.1:'+data.network.port+'/';
    applyTheme();
    showAccount();
    renderRooms();
    if(data.preview){
        state.historyRoom='900001';$('history-room').value='900001';
        for(const b of selectAll('.nav'))b.hidden=!['reports','history'].includes(b.dataset.tab);
        document.querySelector('.brand small').textContent='模拟数据 · 预览';
        $('room-form').hidden=$('account-open').hidden=$('browser-open').hidden=true;state.local=false;
        state.previewFirst=true;
        chooseTab('history');
    }
    renderSettings();
    renderExportSettings();
    renderSplashSettings();
    renderNotifySettings();
    renderDesktopPrefs();
    renderAutostart();
    renderDictionary();
    renderNetwork(data.network);
    if(!state.local)for(const e of selectAll('#dictionary input,#dictionary textarea,#dictionary button'))e.disabled=true;
    scheduleRefresh(0);
    if (!socket || socket.readyState >= 2) void connectEvents();
    if (!data.preview) void checkInitialRoomFocus();
}

function roomGroupsList() {
    const seen = new Set();
    const groups = [];
    for (const r of state.rooms || []) {
        const g = String(r.groupName || '').trim();
        if (g && !seen.has(g)) { seen.add(g); groups.push(g); }
    }
    return groups;
}
function loadCollapsedGroups() {
    try { return new Set(JSON.parse((typeof window !== 'undefined' && window.localStorage?.getItem('toolbox.collapsedGroups')) || '[]')); }
    catch { return new Set(); }
}
function saveCollapsedGroups(set) {
    try { if (typeof window !== 'undefined' && window.localStorage) window.localStorage.setItem('toolbox.collapsedGroups', JSON.stringify([...set])); } catch {}
}
let activeRoomGroupFilter = '__all__';
let draggedRoomId = '';

function resolveCanonicalRoom(room) {
    const target = String(room || '').trim();
    if (!target) return '';
    if (state.roomAliases && state.roomAliases[target]) return String(state.roomAliases[target]);
    const matched = (state.rooms || []).find(r => r.room === target || r.entered === target);
    if (matched) return matched.room;
    return target;
}

async function resolveCanonicalRoomAsync(room) {
    const local = resolveCanonicalRoom(room);
    const raw = String(room || '').trim();
    if (!raw) return '';
    if (local !== raw || (state.rooms || []).some(r => r.room === local) || (state.archiveRooms || []).includes(local)) {
        return local;
    }
    if (!/^[1-9]\d{0,17}$/.test(raw)) return local;
    try {
        const res = await api(url('/api/resolve-room', { room: raw }));
        if (res?.canonical) {
            if (res.aliased) state.roomAliases = { ...(state.roomAliases || {}), [raw]: res.canonical };
            return res.canonical;
        }
    } catch {}
    return local;
}

function focusMonitoredRoom(room) {
    const target = resolveCanonicalRoom(room);
    if (!target) return false;
    const found = (state.rooms || []).find(r => r.room === target || r.entered === String(room || '').trim());
    if (!found) return false;
    state.room = found.room;
    state.paused = false;
    t('pause', '暂停刷新');
    if ($('wall-mode') && $('wall-mode').value === 'wall') {
        $('wall-mode').value = 'detail';
        void refreshWall();
    }
    renderRooms();
    if (state.tab !== 'live') chooseTab('live');
    else void refreshLive(true).catch(fail);
    return true;
}
function toggleHudWindow(){
    if(state.desktopShell){
        try{window.open('/__hud/toggle','_blank');}catch{}
        return;
    }
    try{window.open('/hud.html','bltbox-hud','width=430,height=286,resizable=yes');}catch{}
}
action('hud-toggle',toggleHudWindow);
function renderLiveSummary(){
    const wrap=$('live-summary-wrap'),btn=$('live-summary-btn');
    if(!wrap||!btn||state.preview)return;
    const liveList=(state.rooms||[]).filter(r=>r.live===true);
    const total=(state.rooms||[]).length;
    btn.classList.toggle('is-live',liveList.length>0);
    btn.textContent=liveList.length>0?`● ${liveList.length}房开播中`:(total?`○ 暂无开播（${total}房）`:'○ 暂无监测房间');
}
async function openLiveSummaryPopover(){
    const pop=$('live-summary-pop'),btn=$('live-summary-btn');
    if(!pop||!btn)return;
    const opening=pop.hidden;
    if(!opening){pop.hidden=true;btn.setAttribute('aria-expanded','false');return;}
    pop.hidden=false;btn.setAttribute('aria-expanded','true');
    pop.replaceChildren(node('div',{class:'live-pop-empty muted'},'正在读取在播房间数据…'));
    let rows=[];
    try{
        const d=await api('/api/live-wall');
        rows=(d.rooms||[]).filter(r=>r.live===true).sort((a,b)=>(b.minute||0)-(a.minute||0));
    }catch{
        rows=(state.rooms||[]).filter(r=>r.live===true);
    }
    if(pop.hidden)return;
    if(!rows.length){
        pop.replaceChildren(
            node('div',{class:'live-pop-empty muted'},'当前暂无监测中的开播房间'),
            node('div',{class:'live-pop-foot'},
                node('button',{type:'button',class:'subtle',onClick:()=>{pop.hidden=true;btn.setAttribute('aria-expanded','false');chooseTab('live');if($('wall-mode')){$('wall-mode').value='wall';void refreshWall();}}},'打开多房监控墙')
            )
        );
        return;
    }
    const items=rows.map(r=>{
        const m=r.metrics||{};
        const name=r.anchorName||r.room;
        const coverBox=node('div',{class:'live-pop-cover'});
        const fallback=node('span',{class:'live-pop-cover-fb'},name.slice(0,4));
        if(r.cover){
            const img=node('img',{src:r.cover,alt:name+'直播间封面',loading:'lazy',referrerPolicy:'no-referrer'});
            img.addEventListener('error',()=>img.replaceWith(fallback));
            coverBox.append(img);
        }else coverBox.append(fallback);
        coverBox.append(node('span',{class:'live-pop-live-dot',title:'直播中'}));
        const sub=[
            r.startedAt?'已播'+durationLabel(Date.now()-r.startedAt):'',
            m.online!=null?'在线'+formatter.format(m.online):'',
            r.minute!=null?formatter.format(r.minute)+'条/分':''
        ].filter(Boolean).join(' · ');
        return node('div',{class:'live-pop-row'},
            node('button',{type:'button',class:'live-pop-main',onClick:()=>{
                pop.hidden=true;btn.setAttribute('aria-expanded','false');
                focusMonitoredRoom(r.room);
            }},
                coverBox,
                node('div',{class:'live-pop-info'},
                    node('div',{class:'live-pop-head'},r.pinned?node('span',{class:'room-pin-mark',title:'已置顶'},'⭐'):null,node('strong',{},name),node('span',{class:'live-pop-room-id'},r.room)),
                    node('div',{class:'live-pop-title'},r.title||'暂无标题'),
                    sub?node('div',{class:'live-pop-meta muted'},sub):null
                )
            ),
            node('a',{class:'live-pop-ext',href:'https://live.bilibili.com/'+encodeURIComponent(r.room),target:'_blank',rel:'noopener',title:'在浏览器打开B站直播间'},'↗')
        );
    });
    pop.replaceChildren(
        node('div',{class:'live-pop-list'},...items),
        node('div',{class:'live-pop-foot'},
            node('button',{type:'button',class:'subtle',onClick:()=>{pop.hidden=true;btn.setAttribute('aria-expanded','false');chooseTab('live');if($('wall-mode')){$('wall-mode').value='wall';void refreshWall();}}},'查看完整监控墙'),
            state.local&&!state.preview?node('button',{type:'button',class:'subtle',onClick:()=>{pop.hidden=true;btn.setAttribute('aria-expanded','false');toggleHudWindow();}},'打开悬浮窗'):null
        )
    );
}
action('live-summary-btn',openLiveSummaryPopover);
if(typeof document!=='undefined'){
    document.addEventListener('pointerdown',e=>{
        const wrap=$('live-summary-wrap'),pop=$('live-summary-pop'),btn=$('live-summary-btn');
        if(wrap&&pop&&!pop.hidden&&!wrap.contains(e.target)){pop.hidden=true;btn?.setAttribute('aria-expanded','false');}
    });
    document.addEventListener('keydown',e=>{
        if(e.key==='Escape'){const pop=$('live-summary-pop');if(pop&&!pop.hidden){pop.hidden=true;$('live-summary-btn')?.setAttribute('aria-expanded','false');}}
    });
}
function emptyGuide(title,desc,actions=[]){
    return node('div',{class:'empty-guide'},
        node('strong',{class:'empty-guide-title'},title),
        desc?node('p',{class:'muted empty-guide-desc'},desc):null,
        actions.length?node('div',{class:'empty-guide-actions'},...actions.map(a=>node('button',{type:'button',class:a.primary?'primary':'subtle',onClick:a.run},a.label))):null
    );
}
function handleDeepLink(payload){
    if(!payload||typeof payload!=='object')return false;
    const kind=String(payload.kind||'room').toLowerCase();
    const rawRoom=String(payload.room||'').trim();
    const canonical=rawRoom?resolveCanonicalRoom(rawRoom):'';
    if(kind==='room'){
        if(focusMonitoredRoom(canonical))return true;
        if(canonical&&(state.archiveRooms||[]).includes(canonical)){
            locateScene(canonical,'');
            return true;
        }
        if(rawRoom&&/^[1-9]\d{0,17}$/.test(rawRoom)){
            void resolveCanonicalRoomAsync(rawRoom).then(resolved=>{
                if(resolved&&resolved!==canonical){
                    if(focusMonitoredRoom(resolved))return;
                    if((state.archiveRooms||[]).includes(resolved)){locateScene(resolved,'');return;}
                }
                notice('未在监测列表或历史归档中找到房间'+rawRoom+'，可先在左侧添加监测');
            });
            return true;
        }
        if(rawRoom)notice('未在监测列表中找到房间'+rawRoom+'，可先在左侧添加监测');
        return false;
    }
    if(kind==='viewer'&&payload.uid){
        void (rawRoom?resolveCanonicalRoomAsync(rawRoom):Promise.resolve('')).then(r=>
            openViewerProfile({uid:String(payload.uid),room:r||canonical,scope:payload.scope==='room'?'room':'all'})
        ).catch(fail);
        return true;
    }
    if(kind==='scene'&&rawRoom&&payload.sceneId){
        void resolveCanonicalRoomAsync(rawRoom).then(r=>{
            const targetRoom=r||canonical;
            const rawSid=String(payload.sceneId);
            const targetSid=rawSid.startsWith(rawRoom+':')?targetRoom+rawSid.slice(rawRoom.length):rawSid;
            return locateSceneAt(targetRoom,targetSid,Number(payload.at)||0);
        }).catch(fail);
        return true;
    }
    if(kind==='search'&&payload.q){
        void (rawRoom?resolveCanonicalRoomAsync(rawRoom):Promise.resolve('')).then(r=>{
            resetRank();resetRollup();
            const targetRoom=r||canonical;
            state.historyRoom=targetRoom;state.scene='';
            if($('history-room'))$('history-room').value=targetRoom;
            if($('history-q'))$('history-q').value=String(payload.q);
            if($('history-kind'))$('history-kind').value='chats';
            if($('history-window'))$('history-window').value='all';
            if($('history-dates'))$('history-dates').hidden=true;
            chooseTab('history',{crossRoom:!targetRoom});
        }).catch(fail);
        return true;
    }
    return false;
}
if (typeof window !== 'undefined') {
    window.__bltFocusRoom = room => handleDeepLink({ kind: 'room', room });
    window.__bltDeepLink = handleDeepLink;
}

async function checkInitialRoomFocus() {
    try {
        const params = new URLSearchParams(window.location?.search || '');
        const fromUrl = params.get('room');
        if (fromUrl) {
            const resolved = await resolveCanonicalRoomAsync(fromUrl);
            if (handleDeepLink({ kind: 'room', room: resolved || fromUrl })) {
                params.delete('room');
                const next = window.location.pathname + (params.toString() ? '?' + params.toString() : '');
                window.history?.replaceState?.(null, '', next);
                return;
            }
        }
        if (state.local) {
            const res = await api('/api/ui-focus');
            if (res?.focus) handleDeepLink(res.focus);
        }
    } catch {}
}

function openRoomOrgDialog(item) {
    const dialog = $('room-org-dialog');
    if (!dialog) return;
    dialog.dataset.room = item.room;
    t('room-org-sub', (item.anchorName || '房间' + item.room) + ' · ' + item.room);
    $('room-org-group').value = item.groupName || '';
    $('room-org-pinned').checked = Boolean(item.pinned);
    $('room-org-muted').checked = Boolean(item.notifyMuted);
    const chips = $('room-org-group-chips');
    if (chips) {
        const gs = roomGroupsList();
        chips.replaceChildren(...gs.map(g => node('button', {
            type: 'button',
            class: 'room-group-chip' + ((item.groupName || '') === g ? ' active' : ''),
            onClick: () => { $('room-org-group').value = g; }
        }, g)));
        chips.hidden = !gs.length;
    }
    if (!dialog.open) dialog.showModal();
    $('room-org-group')?.focus();
}

function openRoomGroupDialog() {
    const dialog = $('room-group-dialog');
    const host = $('room-group-manager-list');
    if (!dialog || !host) return;
    const groups = roomGroupsList();
    if (!groups.length) {
        host.replaceChildren(blank('当前还没有自定义分组。点击任意监测房间右侧的「⋯」即可为房间设置分组。'));
    } else {
        host.replaceChildren(...groups.map(g => {
            const count = state.rooms.filter(r => (r.groupName || '') === g).length;
            const input = node('input', { type: 'text', value: g, maxlength: '24', autocomplete: 'off', 'aria-label': '重命名分组' + g });
            return node('div', { class: 'room-group-mgr-row' },
                input,
                node('span', { class: 'muted' }, count + '房'),
                node('button', { type: 'button', class: 'subtle', onClick: () => {
                    const next = input.value.trim();
                    if (!next || next === g) return;
                    void api('/api/rooms/group-rename', { method: 'POST', body: { from: g, to: next } }).then(async () => {
                        if (activeRoomGroupFilter === g) activeRoomGroupFilter = next;
                        await refreshRooms();
                        openRoomGroupDialog();
                        notice('已将分组「' + g + '」重命名为「' + next + '」');
                    }).catch(fail);
                } }, '改名'),
                node('button', { type: 'button', class: 'danger-outline', onClick: () => {
                    void api('/api/rooms/group-rename', { method: 'POST', body: { from: g, to: '' } }).then(async () => {
                        if (activeRoomGroupFilter === g) activeRoomGroupFilter = '__all__';
                        await refreshRooms();
                        openRoomGroupDialog();
                        notice('已解散分组「' + g + '」，房间已移至未分组');
                    }).catch(fail);
                } }, '解散')
            );
        }));
    }
    if (!dialog.open) dialog.showModal();
}

async function applyRoomDragDrop(sourceRoom, targetRoom, targetGroup, placeAfter = false) {
    const watched = state.rooms.filter(r => r.watched !== false);
    const moving = watched.find(r => r.room === sourceRoom);
    if (!moving) return;
    const rest = watched.filter(r => r.room !== sourceRoom);
    const nextGroup = targetGroup !== undefined ? String(targetGroup || '') : (moving.groupName || '');
    const updatedMoving = { ...moving, groupName: nextGroup };
    if (targetRoom) {
        const idx = rest.findIndex(r => r.room === targetRoom);
        if (idx >= 0) {
            updatedMoving.groupName = rest[idx].groupName || '';
            updatedMoving.pinned = Boolean(rest[idx].pinned);
            rest.splice(placeAfter ? idx + 1 : idx, 0, updatedMoving);
        } else rest.push(updatedMoving);
    } else {
        rest.push(updatedMoving);
    }
    const items = rest.map((r, i) => ({ room: r.room, sortOrder: i, groupName: r.groupName || '', pinned: Boolean(r.pinned) }));
    await api('/api/rooms/reorder', { method: 'POST', body: { items } });
    await refreshRooms();
}

function roomLabel(room) {
    const item = state.rooms.find(entry => entry.room === room);
    return item ? (item.anchorName || item.title || '房间' + room) + ' · ' + room : '房间' + room;
}
function renderRooms() {
    const list = $('room-list');
    t('room-count', state.rooms.length ? String(state.rooms.length) : '');
    if (state.room && !state.rooms.some(item => item.room === state.room)) state.room = '';
    if (!state.room && state.rooms.length) state.room = state.rooms[0].room;
    const canEdit = state.local === true && !state.preview;
    const groups = roomGroupsList();
    const manageBtn = $('room-group-manage');
    if (manageBtn) manageBtn.hidden = !canEdit || !state.rooms.length;
    if (activeRoomGroupFilter !== '__all__' && activeRoomGroupFilter !== '__ungrouped__' && !groups.includes(activeRoomGroupFilter)) {
        activeRoomGroupFilter = '__all__';
    }
    const groupBar = $('room-group-bar');
    if (groupBar) {
        if (groups.length) {
            const hasUngrouped = state.rooms.some(r => !(r.groupName || '').trim());
            const chips = [['__all__', '全部'], ...groups.map(g => [g, g]), ...(hasUngrouped ? [['__ungrouped__', '未分组']] : [])];
            groupBar.replaceChildren(...chips.map(([val, label]) => node('button', {
                type: 'button',
                class: 'room-group-chip' + (activeRoomGroupFilter === val ? ' active' : ''),
                onClick: () => { activeRoomGroupFilter = val; renderRooms(); }
            }, label)));
            groupBar.hidden = false;
        } else {
            groupBar.replaceChildren();
            groupBar.hidden = true;
        }
    }
    const wallGroupWrap = $('wall-group-wrap');
    const wallGroupSel = $('wall-group');
    if (wallGroupWrap && wallGroupSel) {
        const prev = wallGroupSel.value;
        const hasUngrouped = state.rooms.some(r => !(r.groupName || '').trim());
        wallGroupSel.replaceChildren(
            opt('', '全部分组'),
            ...groups.map(g => opt(g, g)),
            ...(hasUngrouped && groups.length ? [opt('__ungrouped__', '未分组')] : [])
        );
        wallGroupSel.value = [...wallGroupSel.options].some(o => o.value === prev) ? prev : '';
        wallGroupWrap.hidden = !groups.length;
    }

    const filtered = state.rooms.filter(item => {
        const g = String(item.groupName || '').trim();
        if (activeRoomGroupFilter === '__all__') return true;
        if (activeRoomGroupFilter === '__ungrouped__') return !g;
        return g === activeRoomGroupFilter;
    });

    const buildCard = item => {
        const phase = item.phase || '连接中';
        const cls = phase === '采集中' ? ' ok' : phase === '未开播' || !item.enabled ? '' : ' wait';
        const title = node('button', { class: 'room-title', title: roomLabel(item.room), onClick: () => {
            state.room = item.room;
            state.paused = false;
            t('pause', '暂停刷新');
            renderRooms();
            if (state.tab === 'live') void refreshLive().catch(fail);
            else if (state.tab === 'history') {
                resetRollup();
                resetRank();
                state.historyRoom = item.room;
                state.scene = '';
                $('history-room').value = item.room;
                void loadScenes(true).catch(fail);
            } else chooseTab('live');
        } },
            node('span', { class: 'dot' + cls }),
            item.pinned ? node('span', { class: 'room-pin-mark', title: '已置顶' }, '⭐') : null,
            item.anchorName || item.room,
            item.notifyMuted ? node('span', { class: 'room-mute-mark', title: '已静音开播提醒' }, '🔕') : null
        );
        const edit = !canEdit ? null : node('div', { class: 'room-controls' },
            node('button', { 'aria-label': '分组与提醒', title: '置顶、分组与开播提醒设置', onClick: event => {
                event.stopPropagation();
                openRoomOrgDialog(item);
            } }, '⋯'),
            node('button', { 'aria-label': item.enabled ? '暂停房间' : '恢复房间', title: item.enabled ? '暂停房间' : '恢复房间', onClick: () =>
                void api('/api/rooms/' + item.room, { method: 'PATCH', body: { enabled: !item.enabled } }).then(refreshRooms).catch(fail) }, item.enabled ? 'Ⅱ' : '▶'),
            node('button', { 'aria-label': '移出监测列表', title: '移出监测列表，保留历史', onClick: () =>
                void api('/api/rooms/' + item.room, { method: 'DELETE' }).then(refreshRooms).catch(fail) }, '×'));
        const card = node('div', { class: 'room' + (state.room === item.room ? ' selected' : ''), 'data-room': item.room },
            title,
            !canEdit ? null : item.watched === false ? node('button', { class: 'subtle', onClick: () => void api('/api/rooms', { method: 'POST', body: { room: item.room } }).then(refreshRooms).catch(fail) }, '监测') : edit,
            node('small', { class: 'room-caption', title: item.error || item.title }, item.room + ' · ' + phase)
        );
        if (canEdit && item.watched !== false) {
            card.draggable = true;
            card.addEventListener('dragstart', e => {
                draggedRoomId = item.room;
                card.classList.add('is-dragging');
                try { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', item.room); } catch {}
            });
            card.addEventListener('dragend', () => {
                draggedRoomId = '';
                card.classList.remove('is-dragging');
                for (const el of selectAll('.room.drop-before,.room.drop-after,.room-group-head.drop-over')) el.classList.remove('drop-before', 'drop-after', 'drop-over');
            });
            card.addEventListener('dragover', e => {
                if (!draggedRoomId || draggedRoomId === item.room) return;
                e.preventDefault();
                const rect = card.getBoundingClientRect();
                const after = e.clientY > rect.top + rect.height / 2;
                card.classList.toggle('drop-before', !after);
                card.classList.toggle('drop-after', after);
            });
            card.addEventListener('dragleave', () => card.classList.remove('drop-before', 'drop-after'));
            card.addEventListener('drop', e => {
                if (!draggedRoomId || draggedRoomId === item.room) return;
                e.preventDefault();
                const rect = card.getBoundingClientRect();
                const after = e.clientY > rect.top + rect.height / 2;
                const src = draggedRoomId;
                draggedRoomId = '';
                card.classList.remove('drop-before', 'drop-after');
                void applyRoomDragDrop(src, item.room, undefined, after).catch(fail);
            });
        }
        return card;
    };

    const output = [];
    if (groups.length && activeRoomGroupFilter === '__all__') {
        const collapsed = loadCollapsedGroups();
        const buckets = new Map();
        for (const item of filtered) {
            const g = String(item.groupName || '').trim();
            if (!buckets.has(g)) buckets.set(g, []);
            buckets.get(g).push(item);
        }
        const orderedKeys = [...groups.filter(g => buckets.has(g)), ...(buckets.has('') ? [''] : [])];
        for (const g of orderedKeys) {
            const items = buckets.get(g);
            const isCol = collapsed.has(g || '__ungrouped__');
            const head = node('button', {
                type: 'button',
                class: 'room-group-head',
                'aria-expanded': String(!isCol),
                onClick: () => {
                    const next = loadCollapsedGroups();
                    const key = g || '__ungrouped__';
                    if (next.has(key)) next.delete(key); else next.add(key);
                    saveCollapsedGroups(next);
                    renderRooms();
                }
            }, node('span', {}, (isCol ? '▸ ' : '▾ ') + (g || '未分组')), node('span', { class: 'room-group-head-count' }, String(items.length)));
            if (canEdit) {
                head.addEventListener('dragover', e => { if (!draggedRoomId) return; e.preventDefault(); head.classList.add('drop-over'); });
                head.addEventListener('dragleave', () => head.classList.remove('drop-over'));
                head.addEventListener('drop', e => {
                    if (!draggedRoomId) return;
                    e.preventDefault();
                    const src = draggedRoomId;
                    draggedRoomId = '';
                    head.classList.remove('drop-over');
                    void applyRoomDragDrop(src, '', g, false).catch(fail);
                });
            }
            output.push(head);
            if (!isCol) output.push(...items.map(buildCard));
        }
    } else {
        output.push(...filtered.map(buildCard));
    }

    list.replaceChildren(...(output.length ? output : [blank(state.rooms.length ? '当前分组暂无房间。' : '添加要监测的直播间。')]));
    const known = [...new Set([...state.rooms.map(item => item.room), ...state.archiveRooms])];
    if(state.historyRoom&&!known.includes(state.historyRoom)){resetRollup();state.historyRoom='';state.scene='';}
    $('history-room').replaceChildren(opt('', '全部房间（跨房检索）'), ...known.map(room => opt(room, roomLabel(room))));
    $('history-room').value = state.historyRoom;
    renderLiveSummary();
}
async function refreshRooms() {
    Object.assign(state, await api('/api/rooms'));
    renderRooms();
    scheduleRefresh(250);
}
function liveScope() {
    const room = state.rooms.find(item => item.room === state.room);
    const notes = [];
    if (room) {
        notes.push(roomLabel(room.room), room.phase);
        if(room.live&&room.metrics)notes.push('在线'+(room.metrics.online??'—')+' · 高能'+(room.metrics.onlineRank??'—')+' · 看过'+(room.metrics.watched??'—')+' · 赞'+(room.metrics.likeCount??'—'));
        if (room.verifying?.pendingEvents > 0) notes.push('待归属' + room.verifying.pendingEvents + '条');
        if (room.writeHealth?.persistenceFailed) notes.push('写入与备用落盘均失败，可能已丢失' + (room.writeHealth.dropped || 0) + '条');
        else if (room.writeHealth?.failures > 0 && (room.writeHealth.pending + room.writeHealth.spilled) > 0) notes.push('待落盘' + (room.writeHealth.pending + room.writeHealth.spilled) + '条');
        if (room.error) notes.push(room.error);
    }
    $('live-scope').replaceChildren(node('h2', {}, room ? room.title || roomLabel(room.room) : '未选择监测房间'),
        node('small', {}, room ? notes.filter(Boolean).join(' · ') : '直播数据将在开始监测后显示'));
    return room;
}
setInterval(()=>{if(state.tab==='live'&&!state.paused&&!document.hidden&&livePages.size)void refreshLive(true).catch(fail)},30000);
const livePages=new Map();
let liveController=null;
function cancelLive(){liveController?.abort();liveController=null;}
async function deltaPage(table,params,reset,epoch,signal){
    const scope=JSON.stringify(params),old=livePages.get(table);
    const top=!reset&&old?.scope===scope&&Date.now()-old.synced<30000&&old.items[0];
    const data=await api(url('/api/'+table,top?{...params,liveWindow:1,after:top.time,afterKey:top.key,order:'asc',windowTag:old.tag}:{...params,liveWindow:1}),{signal});
    const append=top&&!data.replace;
    const items=append?[...new Map([...data.items.slice().reverse(),...old.items].map(v=>[v.key,v])).values()].slice(0,params.limit):data.items;
    if(epoch===state.liveEpoch)livePages.set(table,{scope,items,tag:data.windowTag,synced:append?old.synced:Date.now()});
    return {items,overflow:data.overflow};
}
async function refreshLive(force = false) {
    if($('wall-mode').value==='wall')return;
    const room = liveScope();
    if (state.paused && !force) return;
    cancelLive();
    const epoch = ++state.liveEpoch;
    if (!room?.sceneId || !room.live) {
        renderRevenue('live-kpis',null);
        if (!state.rooms.length && state.local && !state.preview) {
            const actions = [
                { label: '添加首个监测房间', primary: true, run: () => { $('room-form')?.elements?.room?.focus(); } },
                ...(!state.account?.account ? [{ label: '扫码登录B站账号', run: () => void openAccount().catch(fail) }] : []),
                { label: '配对浏览器脚本', run: () => chooseTab('settings') }
            ];
            feed('live-chats', [], '');
            $('live-chats').replaceChildren(emptyGuide('欢迎使用B站直播工具箱', '在左侧输入直播间号即可开始后台采集与本地归档；登录B站账号后可获取完整昵称、粉丝牌与大航海信息。', actions));
            feed('live-records', [], '开始监测并开播后，礼物、大航海与SC会实时出现在这里。');
            return;
        }
        feed('live-chats', [], room?.enabled ? '主播暂未开播，开播后自动开始采集。' : '当前房间已暂停监测或未选择房间。');
        feed('live-records', [], '本场礼物、大航海与SC将在直播期间显示。');
        return;
    }
    const controller = liveController = new AbortController();
    const signal = controller.signal;
    const q = $('live-q').value.trim();
    const common = { room: room.room, scene: room.sceneId, q };
    let chat, records, summary;
    try {
        [chat, records, summary] = await Promise.all([
            deltaPage('chats',{ ...common, guard: $('live-guard').value, limit: 1000 },force,epoch,signal),
            deltaPage('records',{ ...common, kind: state.kind, ...limits('live'), limit: 100 },force,epoch,signal),
            state.paused&&!force?Promise.resolve(null):api(url('/api/stats',{room:room.room,scene:room.sceneId,summary:1}),{signal})
        ]);
    } catch (e) {
        if (signal.aborted || e?.name === 'AbortError') return;
        throw e;
    } finally {
        if (liveController === controller) liveController = null;
    }
    if (signal.aborted || epoch !== state.liveEpoch || state.tab !== 'live' || state.paused && !force) return;
    if(chat.overflow||records.overflow)notice('新增消息超过实时显示上限，已跳到最新记录。完整内容可在历史页查看。');
    if(summary&&(!state.paused||force))renderRevenue('live-kpis',summary);
    feed('live-chats',chat.items,q?'没有匹配的弹幕。':'本场尚未收到弹幕。','replace',JSON.stringify([common,$('live-guard').value]));
    feed('live-records',records.items,'当前筛选条件下暂无记录。','replace',JSON.stringify([common,state.kind,limits('live')]));
}

let replayEpoch=0,monthEpoch=0;
const replayStorageGet=(k,fb)=>{try{return typeof window!=='undefined'&&window.localStorage?window.localStorage.getItem(k)??fb:fb;}catch{return fb;}};
const replayStorageSet=(k,v)=>{try{if(typeof window!=='undefined'&&window.localStorage)window.localStorage.setItem(k,v);}catch{}};
let replayViewMode=replayStorageGet('toolbox.replayViewMode','fit')==='scroll'?'scroll':'fit';
let replayChartType=replayStorageGet('toolbox.replayChartType','bar')==='line'?'line':'bar';
const REPLAY_DEFAULT_SERIES={chats:true,yuan:true,online:false,onlineRank:false,watched:false,likes:false,gaps:true,offline:true,marks:true};
let replaySeries=(()=>{
    try{
        const raw=replayStorageGet('toolbox.replaySeries','');
        if(raw){
            const parsed=JSON.parse(raw);
            if(parsed&&typeof parsed==='object'){
                const next={...REPLAY_DEFAULT_SERIES};
                for(const k of Object.keys(next))if(typeof parsed[k]==='boolean')next[k]=parsed[k];
                return next;
            }
        }
    }catch{}
    return {...REPLAY_DEFAULT_SERIES};
})();
const REPLAY_METRICS=[
    {key:'chats',label:'弹幕',unit:'条',colorVar:'--s-chats',isMoney:false},
    {key:'yuan',label:'营收',unit:'元',colorVar:'--s-yuan',isMoney:true},
    {key:'online',label:'在线',unit:'人',colorVar:'--s-online',isMoney:false},
    {key:'onlineRank',label:'高能榜',unit:'人',colorVar:'--s-rank',isMoney:false},
    {key:'watched',label:'看过',unit:'人',colorVar:'--s-watched',isMoney:false},
    {key:'likes',label:'点赞增量',unit:'次',colorVar:'--s-likes',isMoney:false}
];
const REPLAY_MARKERS=[
    {key:'gaps',label:'采集空档'},
    {key:'offline',label:'停播区间'},
    {key:'marks',label:'书签与事件'}
];
const beijing=t=>new Date(t).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false});
function localInput(ms){
    const d=new Date(ms);
    return new Date(ms-d.getTimezoneOffset()*60000).toISOString().slice(0,23);
}
async function jumpBin(b,kind){
    $('history-window').value='custom';$('history-dates').hidden=false;
    $('history-from').value=localInput(b.at);$('history-to').value=localInput(b.to);
    resetRank();$('history-q').value='';$('history-kind').value=kind;
    fillAmounts('history-amount',kind);$('history-amount').hidden=kind==='chats';
    await refreshHistory();
    $('archive-feed').scrollIntoView({block:'nearest'});
}
async function loadCalendar(){
    const room=state.historyRoom,month=$('recap-month').value,epoch=++monthEpoch;
    $('heatmap').replaceChildren();$('day-scenes').replaceChildren();
    if(!room||!month){cancelHistory('calendar');return;}
    const signal=beginHistory('calendar');
    historyProgress.set('calendar','正在加载月度开播热力图…',null,'',epoch);
    let days;
    try{({days}=await api(url('/api/calendar',{room,month}),{signal}));}
    catch(e){if(signal.aborted||e?.name==='AbortError')return;throw e;}
    finally{historyProgress.clear('calendar',epoch);}
    if(signal.aborted||epoch!==monthEpoch||room!==state.historyRoom)return;
    const max=Math.max(1,...days.map(x=>x.chats));
    let selectedTile=null;
    const tiles=days.map((d,i)=>{
        const desc=d.day+' · '+d.chats+'条 · '+money.format(d.yuan);
        const button=node('button',{class:d.chats||d.ids.length?'has-data':'',title:desc,'aria-label':desc,onClick:()=>{
            selectedTile?.classList?.remove('is-selected');
            selectedTile=button;
            button.classList?.add('is-selected');
            const options=d.ids.map(id=>state.historyScenes.find(s=>s.id===id)).filter(Boolean);
            $('day-scenes').replaceChildren(node('span',{class:'day-scenes-summary'},desc),...options.map(s=>node('button',{class:'subtle',onClick:()=>{
                $('history-scene').value=s.id;
                $('history-scene').dispatchEvent(new Event('change'));
            }},sceneLabel(s))));
        }},String(i+1),node('small',{},d.chats?d.chats.toLocaleString():d.ids.length?'开播':'·'));
        if(!i)button.style.gridColumnStart=String((new Date(month+'-01T00:00:00Z').getUTCDay()+6)%7+1);
        button.disabled=!d.ids.length&&!d.chats&&!d.yuan;
        button.style.backgroundColor='color-mix(in srgb,var(--blue) '+Math.round(52*Math.sqrt(d.chats/max))+'%,var(--card))';
        return button;
    });
    $('heatmap').replaceChildren(...Array.from('一二三四五六日',x=>node('small',{},x)),...tiles);
}
function syncReplayModeButtons(){
    $('replay-mode-fit')?.classList?.toggle('active',replayViewMode==='fit');
    $('replay-mode-scroll')?.classList?.toggle('active',replayViewMode==='scroll');
    $('replay-type-bar')?.classList?.toggle('active',replayChartType==='bar');
    $('replay-type-line')?.classList?.toggle('active',replayChartType==='line');
    const col=$('replay-scroll-col');
    col?.classList?.toggle('mode-fit',replayViewMode==='fit');
    col?.classList?.toggle('mode-scroll',replayViewMode==='scroll');
    const resetBtn=$('replay-zoom-reset');
    if(resetBtn){
        resetBtn.hidden=!replayZoom;
        if(replayZoom){
            const hhmm=ms=>beijing(ms).split(' ').at(-1).slice(0,5);
            resetBtn.textContent='重置缩放 · '+hhmm(replayZoom.from)+'–'+hhmm(replayZoom.to);
        }
    }
}
let replayZoom=null,replayOverlayTerms=[],replayOverlayData=null,replayOverlayEpoch=0;
let binContextTimer=null,binContextEpoch=0,binContextFullController=null,binContextProgressTimer=null,binContextActiveBin=null,binContextFullLoading=false,binContextProgressText='';
const binContextCache=new Map();
const REPLAY_TERM_COLORS=['var(--chart-1, #ee5982)','var(--chart-3, #08a68a)','var(--chart-4, #a376de)'];
function cancelBinContextFull(){
    clearInterval(binContextProgressTimer);binContextProgressTimer=null;
    if(binContextFullController){try{binContextFullController.abort();}catch{}binContextFullController=null;}
    binContextFullLoading=false;binContextProgressText='';
}
function renderBinContext(ctx,binRef=binContextActiveBin){
    const box=$('bin-context');
    if(!box)return;
    if(!ctx&&!binContextFullLoading){
        box.hidden=true;box.replaceChildren();return;
    }
    if(ctx&&!ctx.words?.length&&!ctx.emotes?.length&&!ctx.scs?.length&&!ctx.events?.length&&!ctx.truncated&&!binContextFullLoading){
        box.hidden=true;box.replaceChildren();return;
    }
    const rows=[];
    const topLine=[];
    if(ctx?.words?.length){
        topLine.push(node('div',{class:'bin-ctx-group is-words'},
            node('span',{class:'bin-ctx-label'},'热词',typeof metricTip==='function'?metricTip('热词采样'):null),
            ...ctx.words.slice(0,4).map(w=>node('span',{class:'bin-ctx-pill is-word'},node('span',{},w.word),node('b',{},formatter.format(w.count))))
        ));
    }
    if(ctx?.emotes?.length){
        topLine.push(node('div',{class:'bin-ctx-group is-emotes'},
            node('span',{class:'bin-ctx-label'},'表情'),
            ...ctx.emotes.slice(0,3).map(e=>node('span',{class:'bin-ctx-pill is-emote'},e.image?image(e,'bin-ctx-emoji'):null,node('span',{},e.name||'表情'),node('b',{},formatter.format(e.count))))
        ));
    }
    if(ctx?.events?.length){
        const ev=ctx.events[0];
        topLine.push(node('div',{class:'bin-ctx-group is-events'},
            node('span',{class:'bin-ctx-label'},'事件'),
            node('span',{class:'bin-ctx-pill is-event'},ev.title+(ev.detail?' · '+String(ev.detail).slice(0,22):''))
        ));
    }
    if(topLine.length)rows.push(node('div',{class:'bin-ctx-row'},...topLine));
    if(ctx?.scs?.length){
        rows.push(node('div',{class:'bin-ctx-events'},...ctx.scs.slice(0,2).map(sc=>{
            const isSc=sc.kind==='sc';
            const tag=isSc?'SC':'大航海';
            const desc=(sc.user||'匿名')+(sc.text?'：'+String(sc.text).slice(0,44):'');
            return node('div',{class:'bin-ctx-event '+(isSc?'is-sc':'is-guard'),title:desc+'（'+money.format(sc.price)+'）'},
                node('span',{class:'bin-ctx-event-tag'},tag),
                node('span',{class:'bin-ctx-event-text'},desc),
                node('b',{class:'bin-ctx-event-price'},money.format(sc.price))
            );
        })));
    }
    if(ctx&&(ctx.totalChats>0||binContextFullLoading)){
        const total=Number(ctx.totalChats??ctx.scanned)||0;
        const scanned=Number(ctx.scanned)||0;
        const statusText=binContextFullLoading
            ?(binContextProgressText||'正在后台完整分析本时段全部弹幕…')
            :ctx.truncated
                ?`快速预览：已分析${formatter.format(scanned)}/${formatter.format(total)}条弹幕（上限4,000条）`
                :ctx.mode==='full'
                    ?`完整分析：已扫描全部${formatter.format(total)}条弹幕`
                    :`已分析本时段全部${formatter.format(total)}条弹幕`;
        const actions=[];
        if(binContextFullLoading){
            actions.push(node('button',{type:'button',class:'danger-outline',onClick:()=>{cancelBinContextFull();renderBinContext(ctx,binRef);notice('已取消后台完整分析');}},'取消'));
        }else if(ctx.truncated&&binRef){
            actions.push(node('button',{type:'button',class:'subtle',onClick:()=>void runBinContextFull(binRef,ctx).catch(fail)},'完整分析本时段'));
        }
        rows.push(node('div',{class:'bin-ctx-meta'},
            node('span',{},statusText,typeof metricTip==='function'?metricTip('热词采样'):null),
            actions.length?node('div',{class:'bin-ctx-actions'},...actions):null
        ));
    }
    box.replaceChildren(...rows);
    box.hidden=false;
}
async function runBinContextFull(b,previewCtx){
    if(!b||!state.historyRoom||!state.scene||state.scene==='unassigned')return;
    const room=state.historyRoom,scene=state.scene,fullKey=`${room}:${scene}:${b.at}:${b.to}:full`;
    if(binContextCache.has(fullKey)){renderBinContext(binContextCache.get(fullKey),b);return;}
    cancelBinContextFull();
    const jobId='bin-'+Date.now()+'-'+Math.random().toString(16).slice(2,8);
    const controller=binContextFullController=new AbortController();
    binContextFullLoading=true;
    binContextProgressText='正在后台完整分析（0/'+formatter.format(previewCtx?.totalChats||0)+'）…';
    renderBinContext(previewCtx,b);
    binContextProgressTimer=setInterval(async()=>{
        if(!binContextFullLoading||binContextFullController!==controller)return;
        try{
            const p=await api(url('/api/analysis-progress',{jobId}));
            if(binContextFullLoading&&binContextFullController===controller&&p&&(p.scanned>0||p.total>0)){
                binContextProgressText=`正在后台完整分析：已扫描${formatter.format(p.scanned)}/${formatter.format(p.total||previewCtx?.totalChats||0)}条…`;
                renderBinContext(previewCtx,b);
            }
        }catch{}
    },450);
    try{
        const fullCtx=await api(url('/api/replay-bin-context',{room,scene,from:b.at,to:b.to,full:'1',jobId}),{signal:controller.signal});
        if(controller.signal.aborted)return;
        if(binContextCache.size>=80)binContextCache.delete(binContextCache.keys().next().value);
        binContextCache.set(fullKey,fullCtx);
        binContextFullLoading=false;binContextProgressText='';
        if(state.focusAt===b.at&&state.scene===scene)renderBinContext(fullCtx,b);
    }catch(err){
        if(controller.signal.aborted||err?.name==='AbortError')return;
        throw err;
    }finally{
        if(binContextFullController===controller){
            clearInterval(binContextProgressTimer);binContextProgressTimer=null;
            binContextFullController=null;binContextFullLoading=false;binContextProgressText='';
        }
    }
}
function requestBinContext(b,immediate=false){
    clearTimeout(binContextTimer);
    cancelBinContextFull();
    binContextActiveBin=b||null;
    const box=$('bin-context');
    if(!box||!b||!state.historyRoom||!state.scene||state.scene==='unassigned'){if(box){box.hidden=true;box.replaceChildren();}return;}
    const room=state.historyRoom,scene=state.scene,fullKey=`${room}:${scene}:${b.at}:${b.to}:full`,key=`${room}:${scene}:${b.at}:${b.to}:preview`;
    if(binContextCache.has(fullKey)){renderBinContext(binContextCache.get(fullKey),b);return;}
    if(binContextCache.has(key)){renderBinContext(binContextCache.get(key),b);return;}
    if(!b.chats&&!b.records){box.hidden=true;box.replaceChildren();return;}
    const run=async()=>{
        const epoch=++binContextEpoch;
        try{
            const ctx=await api(url('/api/replay-bin-context',{room,scene,from:b.at,to:b.to}));
            if(binContextCache.size>=80)binContextCache.delete(binContextCache.keys().next().value);
            binContextCache.set(key,ctx);
            if(epoch===binContextEpoch&&state.focusAt===b.at&&state.scene===scene)renderBinContext(ctx,b);
        }catch{}
    };
    if(immediate)void run();
    else binContextTimer=setTimeout(()=>void run(),160);
}
function renderReplayTermChips(){
    const host=$('replay-term-chips');
    if(!host)return;
    host.replaceChildren(...replayOverlayTerms.map((item,idx)=>{
        const ser=replayOverlayData?.series?.find(s=>s.term===item.term);
        const dot=node('i',{class:'term-dot term-c-'+idx});
        const del=node('span',{class:'preset-del',role:'button',tabindex:'0',title:'移除叠加词',onClick:e=>{
            e.stopPropagation();
            replayOverlayTerms=replayOverlayTerms.filter(x=>x.term!==item.term);
            void loadReplayTerms().catch(fail);
        }},'×');
        return node('span',{class:'replay-term-chip'},dot,item.label,ser?node('small',{},' '+formatter.format(ser.total)+'次'):null,del);
    }));
}
async function loadReplayTerms(){
    renderReplayTermChips();
    const epoch=++replayOverlayEpoch;
    if(!replayOverlayTerms.length||!state.historyRoom||!state.scene||state.scene==='unassigned'||!state.replay){
        replayOverlayData=null;
        if(state.replay)renderReplayChart(state.replay);
        return;
    }
    const mins=String(Math.round((state.replay.step||60000)/60000));
    const p=new URLSearchParams({room:state.historyRoom,scene:state.scene,minutes:mins});
    for(const item of replayOverlayTerms)p.append('q',item.term);
    const data=await api('/api/replay-terms?'+p.toString());
    if(epoch!==replayOverlayEpoch||!state.replay)return;
    replayOverlayData=data;
    renderReplayTermChips();
    renderReplayChart(state.replay);
}
function addReplayOverlayTerm(rawTerm,label=''){
    const clean=String(rawTerm||'').trim();
    if(!clean)return;
    if(!state.historyRoom||!state.scene||state.scene==='unassigned'){notice('请先选择具体单场后再叠加时间轴词频',true);return;}
    const disp=label||clean.replace(/^[we]:/,'').replace(/^(?:name|id|url):/i,'');
    if(replayOverlayTerms.some(x=>x.term===clean)){
        $('replay-panel')?.scrollIntoView?.({behavior:'smooth',block:'nearest'});
        return;
    }
    if(replayOverlayTerms.length>=3)replayOverlayTerms.shift();
    replayOverlayTerms.push({term:clean,label:disp});
    void loadReplayTerms().catch(fail);
    $('replay-panel')?.scrollIntoView?.({behavior:'smooth',block:'nearest'});
}
async function applyReplayZoom(fromMs,toMs){
    if(!state.replay||toMs<=fromMs)return;
    const prevStep=replayZoom?.prevStep||$('recap-step').value;
    replayZoom={from:fromMs,to:toMs,prevStep};
    $('history-window').value='custom';
    $('history-dates').hidden=false;
    $('history-from').value=localInput(fromMs);
    $('history-to').value=localInput(toMs);
    resetRank();
    const span=toMs-fromMs;
    if(span<=30*60000&&state.replay.step>60000&&$('recap-step').value!=='1'){
        $('recap-step').value='1';
        await loadReplay(true);
    }else{
        renderReplayChart(state.replay);
    }
    await loadArchive();
}
async function resetReplayZoom(){
    if(!replayZoom)return;
    const prevStep=replayZoom.prevStep;
    replayZoom=null;
    $('history-window').value='all';
    $('history-dates').hidden=true;
    if(prevStep&&$('recap-step').value!==prevStep){
        $('recap-step').value=prevStep;
        await loadReplay(false);
    }else if(state.replay){
        renderReplayChart(state.replay);
    }
    await loadArchive();
}
let suppressReplayClickUntil=0;
function bindReplayBrush(container,viewIndices,allBins){
    if(!container||typeof container.addEventListener!=='function')return;
    const brush=$('replay-brush');
    let dragging=false,moved=false,startX=0,boxRect=null;
    const onMove=ev=>{
        if(!dragging||!boxRect||!boxRect.width)return;
        const dx=ev.clientX-startX;
        if(Math.abs(dx)>=8)moved=true;
        if(!moved||!brush)return;
        const x1=Math.max(0,Math.min(boxRect.width,startX-boxRect.left));
        const x2=Math.max(0,Math.min(boxRect.width,ev.clientX-boxRect.left));
        const left=Math.min(x1,x2),width=Math.max(2,Math.abs(x2-x1));
        brush.hidden=false;
        brush.style.left=left+'px';
        brush.style.width=width+'px';
    };
    const onUp=ev=>{
        if(!dragging)return;
        dragging=false;
        window.removeEventListener('pointermove',onMove);
        window.removeEventListener('pointerup',onUp);
        window.removeEventListener('pointercancel',onUp);
        if(brush)brush.hidden=true;
        if(!moved||!boxRect||!boxRect.width||viewIndices.length<2)return;
        suppressReplayClickUntil=Date.now()+120;
        const f1=Math.max(0,Math.min(1,(startX-boxRect.left)/boxRect.width));
        const f2=Math.max(0,Math.min(1,(ev.clientX-boxRect.left)/boxRect.width));
        const i1=Math.min(viewIndices.length-1,Math.floor(Math.min(f1,f2)*viewIndices.length));
        const i2=Math.min(viewIndices.length-1,Math.floor(Math.max(f1,f2)*viewIndices.length));
        const b1=allBins[viewIndices[i1]],b2=allBins[viewIndices[Math.max(i1,i2)]];
        if(b1&&b2&&b2.to>b1.at)void applyReplayZoom(b1.at,b2.to).catch(fail);
    };
    container.addEventListener('pointerdown',ev=>{
        if(ev.button!==0||viewIndices.length<2)return;
        boxRect=container.getBoundingClientRect();
        if(!boxRect.width)return;
        dragging=true;moved=false;startX=ev.clientX;
        window.addEventListener('pointermove',onMove);
        window.addEventListener('pointerup',onUp);
        window.addEventListener('pointercancel',onUp);
    });
}
function renderReplayChart(d){
    if(!d||!d.bins?.length)return;
    const viewIndices=[];
    for(let i=0;i<d.bins.length;i++){
        const b=d.bins[i];
        if(!replayZoom||(b.to>=replayZoom.from&&b.at<=replayZoom.to))viewIndices.push(i);
    }
    const indices=viewIndices.length?viewIndices:d.bins.map((_,i)=>i);
    const viewBins=indices.map(i=>d.bins[i]);
    const termSeries=(replayOverlayData&&replayOverlayData.binCount===d.bins.length)?(replayOverlayData.series||[]):[];
    const termMax=termSeries.map(s=>Math.max(1,...indices.map(i=>s.counts[i]||0)));
    const types={SCENE_CREATED:'新场次',REOPENED:'恢复',END_OBSERVED:'观测下播',INFERRED_END:'推断结束',MANUAL_END:'补录下播',MANUAL_END_CLEARED:'撤销补录下播',REVIVAL_BLOCKED:'未通过恢复验证',EVIDENCE_QUARANTINED:'证据待核实'};
    const compactAxis=(v,isMoney)=>isMoney?(v>=10000?'¥'+(v/10000).toFixed(1)+'万':v>=1000?'¥'+Math.round(v):'¥'+Math.round(v*10)/10):(v>=10000?(v/10000).toFixed(1)+'万':String(Math.round(v)));
    const hhmm=ms=>beijing(ms).split(' ').at(-1).slice(0,5);
    const stepMin=d.step/60000;
    const metricStats=new Map();
    for(const m of REPLAY_METRICS){
        const hasData=viewBins.some(b=>b[m.key]!=null);
        const rawPeak=hasData?Math.max(0,...viewBins.map(b=>Number(b[m.key])||0)):0;
        metricStats.set(m.key,{hasData,rawPeak,scale:rawPeak>0?rawPeak:(m.isMoney?0.0001:1)});
    }
    const activeMetrics=REPLAY_METRICS.filter(m=>replaySeries[m.key]);
    const pins=new Map();
    for(const e of [...d.events,...d.bookmarks.map(m=>({...m,title:m.label,group:'mark'}))]){
        const origIdx=Math.floor((e.at-d.from)/d.step);
        const localIdx=indices.indexOf(origIdx);
        if(localIdx<0)continue;
        if(!pins.has(localIdx))pins.set(localIdx,[]);
        pins.get(localIdx).push(e);
    }

    // 1. Interactive Legend Bar
    const toggleKey=key=>{
        replaySeries={...replaySeries,[key]:!replaySeries[key]};
        replayStorageSet('toolbox.replaySeries',JSON.stringify(replaySeries));
        renderReplayChart(d);
    };
    const legendNodes=[
        node('span',{class:'legend-chip c-info'},'每格'+stepMin+'分钟 · 共'+viewBins.length+'格'+(replayZoom?'（已缩放）':''))
    ];
    if(d.early>0)legendNodes.push(node('span',{class:'legend-chip'},'另有'+d.early+'条开播前弹幕未计入'));
    for(const m of REPLAY_METRICS){
        const st=metricStats.get(m.key),on=Boolean(replaySeries[m.key]);
        const tip=st.hasData?(on?'点击隐藏'+m.label:'点击显示'+m.label):'本场暂无'+m.label+'快照数据';
        legendNodes.push(node('button',{
            type:'button',
            class:'series-chip s-'+m.key+(st.hasData?'':' is-empty'),
            'aria-pressed':String(on),
            title:tip,
            onClick:()=>toggleKey(m.key)
        },node('i'),m.label,!st.hasData?node('small',{},'无快照'):null));
    }
    legendNodes.push(node('span',{class:'legend-sep','aria-hidden':'true'}));
    for(const mk of REPLAY_MARKERS){
        const on=Boolean(replaySeries[mk.key]);
        legendNodes.push(node('button',{
            type:'button',
            class:'series-chip is-marker s-'+mk.key,
            'aria-pressed':String(on),
            title:on?'点击隐藏'+mk.label:'点击显示'+mk.label,
            onClick:()=>toggleKey(mk.key)
        },mk.key==='marks'?node('span',{'aria-hidden':'true'},'★'):node('i'),mk.label));
    }
    $('recap-meta').replaceChildren(...legendNodes);

    // 2. Smart Y-Axes (1 metric -> left real; 2 metrics -> left + right real; >=3 -> relative peak %)
    const yAxis=$('replay-yaxis'),yAxisRight=$('replay-yaxis-right'),xAxis=$('replay-xaxis'),chartBox=$('replay-chart-box'),track=$('replay-scroll-track');
    const setAxis=(el,label,ticks,colorVar)=>{
        if(!el)return;
        el.style?.setProperty?.('--axis-color',colorVar?`var(${colorVar})`:'var(--muted)');
        el.replaceChildren(
            node('span',{class:'axis-unit-top'},label),
            node('div',{class:'axis-ticks'},...ticks.map(v=>node('span',{},v)))
        );
    };
    const dual=activeMetrics.length===2;
    if(activeMetrics.length===0&&!termSeries.length){
        setAxis(yAxis,'未选指标',['—','—','—'],null);
    }else if(activeMetrics.length===0&&termSeries.length){
        const topT=Math.max(1,...termMax);
        setAxis(yAxis,'词频（次）',[compactAxis(topT,false),compactAxis(topT/2,false),'0'],null);
    }else if(activeMetrics.length<=2){
        const m0=activeMetrics[0],st0=metricStats.get(m0.key);
        setAxis(yAxis,m0.label+'（'+m0.unit+'）',[compactAxis(st0.rawPeak,m0.isMoney),compactAxis(st0.rawPeak/2,m0.isMoney),m0.isMoney?'¥0':'0'],m0.colorVar);
        if(dual){
            const m1=activeMetrics[1],st1=metricStats.get(m1.key);
            setAxis(yAxisRight,m1.label+'（'+m1.unit+'）',[compactAxis(st1.rawPeak,m1.isMoney),compactAxis(st1.rawPeak/2,m1.isMoney),m1.isMoney?'¥0':'0'],m1.colorVar);
        }
    }else{
        setAxis(yAxis,'相对峰值',['100%','50%','0%'],null);
    }
    if(yAxisRight)yAxisRight.hidden=!dual;
    chartBox?.classList?.toggle('has-right-axis',dual);
    syncReplayModeButtons();

    // 3. Synchronized Scroll Track & X-Axis
    const binW=Math.max(14,Math.min(36,Math.max(1,activeMetrics.length)*6+4));
    const scrollPx=Math.max(560,viewBins.length*(binW+2));
    track?.style?.setProperty?.('--track-w',scrollPx+'px');
    track?.style?.setProperty?.('--bin-w',binW+'px');
    const n=viewBins.length;
    if(xAxis&&n){
        const targetTicks=replayViewMode==='scroll'?Math.min(n,Math.max(7,Math.round(scrollPx/110))):Math.min(7,n);
        const idxs=new Set([0,n-1]);
        for(let k=1;k<targetTicks-1;k++)idxs.add(Math.round(k*(n-1)/(targetTicks-1)));
        const sorted=[...idxs].sort((a,b)=>a-b);
        const tickNodes=sorted.map(idx=>{
            const pct=n===1?50:(idx/(n-1))*100;
            const cls='replay-xtick'+(idx===0?' is-first':idx===n-1?' is-last':'');
            const sp=node('span',{class:cls},hhmm(viewBins[idx].at));
            sp.style?.setProperty?.('--x-pos',pct.toFixed(2)+'%');
            return sp;
        });
        xAxis.replaceChildren(node('div',{class:'replay-xticks'},...tickNodes),node('span',{class:'axis-unit-right',title:'在图表上按住鼠标左键横拖可框选放大区间'},'北京时间（点击查看明细）'));
    }

    // 4. Shared Structured Focus Bar + Bin Context Summary
    const descOf=b=>beijing(b.at)+' — '+beijing(b.to)+' · '+b.chats+'条弹幕 · 发言'+b.speakers+'人（含昵称估算） · '+money.format(b.yuan)+(b.gapMs?' · 采集空档'+(b.gapMs/1000)+'秒':'');
    const renderFocus=(b,marks=[],origIdx=-1)=>{
        if(!b){$('bin-focus').replaceChildren();renderBinContext(null);return;}
        const items=[node('span',{class:'focus-time-pill'},beijing(b.at)+' — '+beijing(b.to).split(' ').at(-1))];
        const shown=activeMetrics.length?activeMetrics:REPLAY_METRICS.slice(0,2);
        for(const m of shown){
            const val=b[m.key];
            if(val==null){
                items.push(node('span',{class:'focus-stat is-muted'},m.label+'暂无快照'));
            }else if(m.key==='chats'){
                items.push(node('span',{class:'focus-stat is-chats'},metric(val)+'条弹幕'));
            }else if(m.key==='yuan'){
                items.push(node('span',{class:'focus-stat is-yuan'},money.format(val)));
            }else{
                items.push(node('span',{class:'focus-stat is-'+m.key},m.label+metric(val)+m.unit));
            }
        }
        if(origIdx>=0&&termSeries.length){
            termSeries.forEach((s,ti)=>{
                items.push(node('span',{class:'focus-stat is-term term-text-'+ti},s.label+' '+(s.counts[origIdx]||0)+'次'));
            });
        }
        items.push(node('span',{class:'focus-stat'},'发言'+b.speakers+'人（含昵称估算）'));
        if(b.offlineMs>0)items.push(node('span',{class:'focus-stat is-danger'},'停播'+(b.offlineMs/1000).toFixed(1)+'秒'));
        else if(b.gapMs>0)items.push(node('span',{class:'focus-stat is-warn'},'采集空档'+(b.gapMs/1000).toFixed(1)+'秒'));
        if(replaySeries.marks){
            for(const mk of marks.slice(0,3))items.push(node('span',{class:'focus-stat is-muted'},(mk.group==='mark'?'★ ':'◆ ')+(mk.title||types[mk.type]||mk.type)));
        }
        $('bin-focus').replaceChildren(...items);
        requestBinContext(b);
    };
    const jumpKind=b=>(activeMetrics.length===1&&activeMetrics[0].key==='yuan')?'records':(b.chats?'chats':'records');
    const initialIdx=Math.max(0,Math.min(n-1,viewBins.findIndex(b=>b.at===state.focusAt)));
    const focusIdx=initialIdx>=0?initialIdx:0;

    // 5. Render Bar Mode OR Unified Curve Mode
    const stripEl=$('replay-strip'),curveEl=$('pulse-line'),termLayer=$('replay-term-layer');
    const isLine=replayChartType==='line';
    stripEl.hidden=isLine;
    curveEl.hidden=!isLine;
    if(termLayer){termLayer.hidden=true;termLayer.replaceChildren();}

    if(!activeMetrics.length&&!termSeries.length){
        const emptyNode=node('div',{class:'replay-empty-hint'},'已隐藏全部指标，点击上方图例芯片即可重新显示。');
        if(isLine){curveEl.replaceChildren(emptyNode);stripEl.replaceChildren();}
        else{stripEl.replaceChildren(emptyNode);curveEl.replaceChildren();}
        renderFocus(viewBins[focusIdx],pins.get(focusIdx)||[],indices[focusIdx]);
        return;
    }

    if(!isLine){
        curveEl.replaceChildren();
        const dense=replayViewMode==='fit'&&(n>90||n*Math.max(1,activeMetrics.length)>140);
        stripEl.classList?.toggle('is-dense',dense);
        let activeBinBtn=null;
        const bins=viewBins.map((b,i)=>{
            const origIdx=indices[i],marks=pins.get(i)||[];
            const segs=activeMetrics.map(m=>{
                const st=metricStats.get(m.key),v=b[m.key];
                const el=node('i',{class:'seg-'+m.key});
                const ratio=v==null?0:(Number(v)||0)/st.scale;
                el.style.height=(ratio>0?Math.max(2,ratio*100):0)+'%';
                return el;
            });
            const showOff=replaySeries.offline&&b.offlineMs>0;
            const showGap=!showOff&&replaySeries.gaps&&b.gapMs>0;
            const title=descOf(b)+marks.map(e=>' · '+(e.title||types[e.type]||e.type)).join('');
            const btn=node('button',{
                class:'bin'+(showOff?' off':showGap?' gap':''),
                title,'aria-label':title,
                onClick:()=>{
                    if(Date.now()<suppressReplayClickUntil)return;
                    state.focusAt=b.at;return jumpBin(b,jumpKind(b)).catch(fail);
                }
            },...segs);
            if(replaySeries.marks&&marks.length){
                btn.setAttribute('data-pin',marks.some(e=>e.group==='mark')?'mark':marks.find(e=>e.group)?.group||'state');
            }
            for(const event of ['mouseenter','focus'])btn.addEventListener(event,()=>{
                activeBinBtn?.classList?.remove('is-active');
                activeBinBtn=btn;
                btn.classList?.add('is-active');
                state.focusAt=b.at;
                renderFocus(b,marks,origIdx);
            });
            return btn;
        });
        stripEl.replaceChildren(...bins);
        bindReplayBrush(stripEl,indices,d.bins);
        if(termLayer&&termSeries.length){
            const colEl=$('replay-scroll-col');
            const W=replayViewMode==='scroll'?scrollPx:Math.max(600,Math.round(colEl?.clientWidth||960));
            const H=168,padT=14,padB=6,ph=H-padT-padB;
            const xAt=i=>n<=1?W/2:(W*(i+0.5))/n;
            const overlaySvg=svgEl('svg',{class:'replay-term-svg',viewBox:`0 0 ${W} ${H}`,preserveAspectRatio:'none','aria-hidden':'true'});
            termSeries.forEach((s,ti)=>{
                const maxV=termMax[ti]||1;
                const dPath=indices.map((origIdx,i)=>(i?'L':'M')+xAt(i).toFixed(1)+','+(padT+ph-(ph*(s.counts[origIdx]||0))/maxV).toFixed(1)).join('');
                if(dPath)overlaySvg.append(svgEl('path',{class:'curve-term-line term-c-'+ti,d:dPath}));
            });
            termLayer.replaceChildren(overlaySvg);
            termLayer.hidden=false;
        }
        activeBinBtn=bins[focusIdx];
        bins[focusIdx]?.classList?.add('is-active');
        renderFocus(viewBins[focusIdx],pins.get(focusIdx)||[],indices[focusIdx]);
        return;
    }

    // Unified Interactive SVG Curve Chart
    stripEl.replaceChildren();
    const colEl=$('replay-scroll-col');
    const W=replayViewMode==='scroll'?scrollPx:Math.max(600,Math.round(colEl?.clientWidth||960));
    const H=168,padT=18,padB=6,ph=H-padT-padB;
    const xAt=i=>n<=1?W/2:(W*(i+0.5))/n;
    const yAt=(m,v)=>{
        const st=metricStats.get(m.key);
        return padT+ph-(ph*Math.max(0,Number(v)||0))/st.scale;
    };
    const svg=svgEl('svg',{class:'replay-curve-svg',viewBox:`0 0 ${W} ${H}`,tabindex:'0',role:'img','aria-label':'全场时间轴曲线图'});

    // Gridlines
    for(let s=0;s<=3;s++){
        const y=padT+ph*(s/4);
        svg.append(svgEl('line',{class:'curve-grid',x1:0,x2:W,y1:y.toFixed(1),y2:y.toFixed(1)}));
    }
    // Gap & Offline translucent bands
    const bandW=Math.max(1.5,W/Math.max(1,n));
    for(let i=0;i<n;i++){
        const b=viewBins[i];
        if(replaySeries.offline&&b.offlineMs>0){
            svg.append(svgEl('rect',{class:'curve-off-band',x:((W*i)/n).toFixed(1),y:0,width:bandW.toFixed(1),height:H}));
        }else if(replaySeries.gaps&&b.gapMs>0){
            svg.append(svgEl('rect',{class:'curve-gap-band',x:((W*i)/n).toFixed(1),y:0,width:bandW.toFixed(1),height:H}));
        }
    }
    // Series lines (and area fill when single series)
    const singleSeries=activeMetrics.length===1&&!termSeries.length;
    const maxBridge=5;
    for(const m of activeMetrics){
        let lineD='',areaD='',segPts=[];
        let nullStreak=0;
        const flush=()=>{
            if(segPts.length===1){
                const [sx,sy]=segPts[0];
                svg.append(svgEl('circle',{class:'curve-dot c-s-'+m.key,cx:sx.toFixed(1),cy:sy.toFixed(1),r:'2.8'}));
            }else if(segPts.length>1){
                const pathPart=segPts.map(([px,py],idx)=>(idx?'L':'M')+px.toFixed(1)+','+py.toFixed(1)).join('');
                lineD+=pathPart;
                if(singleSeries){
                    const firstX=segPts[0][0],lastX=segPts.at(-1)[0];
                    areaD+=pathPart+` L${lastX.toFixed(1)},${(padT+ph).toFixed(1)} L${firstX.toFixed(1)},${(padT+ph).toFixed(1)} Z`;
                }
            }
            segPts=[];
        };
        for(let i=0;i<n;i++){
            const b=viewBins[i],v=b[m.key];
            if(b.offlineMs>0){flush();nullStreak=0;continue;}
            if(v==null){
                nullStreak++;
                if(nullStreak>maxBridge)flush();
                continue;
            }
            nullStreak=0;
            segPts.push([xAt(i),yAt(m,v)]);
        }
        flush();
        if(singleSeries&&areaD)svg.append(svgEl('path',{class:'curve-area c-s-'+m.key,d:areaD}));
        if(lineD)svg.append(svgEl('path',{class:'curve-line c-s-'+m.key,d:lineD}));
    }
    // Overlaid term curves (dashed)
    const activeTermDots=[];
    termSeries.forEach((s,ti)=>{
        const maxV=termMax[ti]||1;
        const dPath=indices.map((origIdx,i)=>(i?'L':'M')+xAt(i).toFixed(1)+','+(padT+ph-(ph*(s.counts[origIdx]||0))/maxV).toFixed(1)).join('');
        if(dPath)svg.append(svgEl('path',{class:'curve-term-line term-c-'+ti,d:dPath}));
        const dot=svgEl('circle',{class:'curve-dot term-dot-c-'+ti,cx:'0',cy:'0',r:'3.6'});
        svg.append(dot);
        activeTermDots.push([s,maxV,dot]);
    });
    // Top event/bookmark pins (spaced to avoid overlap)
    if(replaySeries.marks){
        let lastPinX=-999;
        for(let i=0;i<n;i++){
            const list=pins.get(i);
            if(!list?.length)continue;
            const px=xAt(i);
            if(px-lastPinX<12)continue;
            lastPinX=px;
            const hasMark=list.some(e=>e.group==='mark');
            const kind=hasMark?'mark':(list.find(e=>e.group)?.group||'state');
            svg.append(svgEl('text',{class:'curve-pin pin-'+kind,x:px.toFixed(1),y:'11'},hasMark?'★':'◆'));
        }
    }
    // Interactive Crosshair & Active Dots
    const cursorLine=svgEl('line',{class:'curve-cursor',x1:'0',x2:'0',y1:'0',y2:String(H)});
    svg.append(cursorLine);
    const activeDots=activeMetrics.map(m=>{
        const dot=svgEl('circle',{class:'curve-dot c-s-'+m.key,cx:'0',cy:'0',r:'4.2'});
        svg.append(dot);
        return [m,dot];
    });
    let currentIdx=focusIdx;
    const setCurveIdx=idx=>{
        currentIdx=Math.max(0,Math.min(n-1,idx));
        const b=viewBins[currentIdx],origIdx=indices[currentIdx],cx=xAt(currentIdx);
        cursorLine.setAttribute('x1',cx.toFixed(1));
        cursorLine.setAttribute('x2',cx.toFixed(1));
        for(const [m,dot] of activeDots){
            const v=b[m.key];
            if(v==null){dot.setAttribute('opacity','0');}
            else{
                dot.setAttribute('opacity','1');
                dot.setAttribute('cx',cx.toFixed(1));
                dot.setAttribute('cy',yAt(m,v).toFixed(1));
            }
        }
        for(const [s,maxV,dot] of activeTermDots){
            const v=s.counts[origIdx]||0;
            dot.setAttribute('cx',cx.toFixed(1));
            dot.setAttribute('cy',(padT+ph-(ph*v)/maxV).toFixed(1));
        }
        state.focusAt=b.at;
        renderFocus(b,pins.get(currentIdx)||[],origIdx);
    };
    const indexFromEvent=ev=>{
        const rect=svg.getBoundingClientRect?.();
        if(!rect||!rect.width)return currentIdx;
        const frac=Math.max(0,Math.min(1,(ev.clientX-rect.left)/rect.width));
        return Math.min(n-1,Math.floor(frac*n));
    };
    svg.addEventListener('pointermove',ev=>setCurveIdx(indexFromEvent(ev)));
    svg.addEventListener('click',ev=>{
        if(Date.now()<suppressReplayClickUntil)return;
        const idx=indexFromEvent(ev);
        setCurveIdx(idx);
        const b=viewBins[idx];
        if(b)void jumpBin(b,jumpKind(b)).catch(fail);
    });
    svg.addEventListener('keydown',ev=>{
        if(ev.key==='ArrowLeft'){ev.preventDefault();setCurveIdx(currentIdx-1);}
        else if(ev.key==='ArrowRight'){ev.preventDefault();setCurveIdx(currentIdx+1);}
        else if(ev.key==='Enter'){ev.preventDefault();const b=viewBins[currentIdx];if(b)void jumpBin(b,jumpKind(b)).catch(fail);}
    });
    curveEl.replaceChildren(svg);
    bindReplayBrush(svg,indices,d.bins);
    setCurveIdx(focusIdx);
}
function renderIntegrityCard(d){
    const host=$('integrity-card');
    if(!host)return;
    const ig=d?.integrity;
    if(!ig){host.hidden=true;host.replaceChildren();return;}
    const covVal=ig.endUncertain
        ?('未知'+(ig.observedCoverageRatio!=null?'（停采前'+percent(ig.observedCoverageRatio)+'）':''))
        :(ig.coverageRatio!=null?percent(ig.coverageRatio):'—');
    const covCls=ig.endUncertain?'is-warn':(ig.coverageRatio!=null&&ig.coverageRatio>=0.98?'is-ok':(ig.coverageRatio!=null&&ig.coverageRatio<0.9?'is-warn':''));
    const wsDiscVal=ig.wsTelemetryRecorded?(ig.wsDisconnectCount+'次'):'未记录（历史场次）';
    const wsReconnVal=ig.wsTelemetryRecorded
        ?(ig.wsReconnectCount>0?(ig.wsReconnectCount+'次 · 均值'+Math.max(1,Math.round((ig.wsReconnectAvgMs||0)/1000))+'秒'):'0次')
        :'未记录（历史场次）';
    const matchingClients=(state.scriptClients||[]).filter(c=>!c.roomId||c.roomId===state.historyRoom);
    const totalSyncAnom=matchingClients.reduce((sum,c)=>sum+(c.syncSummary?.rejected||0)+(c.syncSummary?.quarantinedDeletions||0)+(c.syncSummary?.recoveryPending||0),0);
    const syncText=!matchingClients.length
        ?'未上报'
        :(totalSyncAnom>0?('异常'+totalSyncAnom+'项'):'正常（'+matchingClients.length+'个标签页）');
    const cells=[
        ['直播时长',durationLabel(ig.durationMs)+(ig.endUncertain?'（未确认下播）':''),ig.endUncertain?'is-warn':'',''],
        ['有效采集时长',durationLabel(ig.coveredMs),ig.gapMs>0?'is-warn':'is-ok',''],
        ['采集覆盖率',covVal,covCls,'采集覆盖率'],
        ['采集空档',ig.gapCount+'次 · '+durationLabel(ig.gapMs),ig.gapCount>0?'is-warn':'is-ok','采集空档'],
        ['WS真实断线',wsDiscVal,ig.wsDisconnectCount>0?'is-warn':(ig.wsTelemetryRecorded?'is-ok':''),'WS断线'],
        ['WS重连恢复',wsReconnVal,'',''],
        ['脚本同步状态',syncText,totalSyncAnom>0?'is-warn':(matchingClients.length?'is-ok':''),'']
    ];
    const items=[
        node('div',{class:'integrity-head'},
            node('strong',{},'数据采集完整性诊断',typeof metricTip==='function'?metricTip('采集覆盖率'):null),
            node('small',{class:'muted'},ig.offlineCount>0?('含确认停播'+ig.offlineCount+'次 · '+durationLabel(ig.offlineMs)):'本场无停播中断记录')
        ),
        node('div',{class:'integrity-grid'},...cells.map(([label,val,cls,tipKey])=>
            node('div',{class:'integrity-cell'+(cls?' '+cls:'')},
                node('small',{},label,tipKey&&typeof metricTip==='function'?metricTip(tipKey):null),
                node('b',{},val)
            )
        ))
    ];
    if(ig.endUncertain){
        const reasons={'desktop-shutdown':'停采时程序退出推测下播，尚未确认真实下播时间','desktop-init-poll':'开机校验时已下播，真实下播时间未知','desktop-next-scene':'检测到已开下一场，上一场结束时间未知'};
        items.push(node('div',{class:'integrity-banner'},'未确认下播时间：'+(reasons[ig.unconfirmedEndReason]||'可在顶部点击「补录下播时间」完善本场覆盖率。')));
    }
    host.replaceChildren(...items);
    host.hidden=false;
}
async function loadReplay(keepZoom=false){
    const room=state.historyRoom,scene=state.scene,epoch=++replayEpoch;
    const enabled=room&&scene&&scene!=='unassigned';
    cancelBinContextFull();
    if(!keepZoom||state.focusScene!==scene){
        if(state.focusScene!==scene){
            replayZoom=null;
            replayOverlayTerms=[];
            replayOverlayData=null;
            binContextCache.clear();
            renderReplayTermChips();
        }else if(!keepZoom){
            replayZoom=null;
        }
    }
    $('replay-panel').hidden=!enabled;
    for(const id of ['bin-focus','highlights','recap-events','replay-strip','recap-meta','pulse-line'])$(id).replaceChildren();
    renderBinContext(null);
    renderIntegrityCard(null);
    $('bookmark-add').disabled=$('cue-open').disabled=true;
    if($('scene-export-btn'))$('scene-export-btn').disabled=true;
    if(!enabled){cancelHistory('replay');return;}
    const signal=beginHistory('replay');
    historyProgress.set('replay','正在加载全场时间轴与场次事件…',null,'',epoch);
    let d;
    try{d=await api(url('/api/replay',{room,scene,minutes:$('recap-step').value}),{signal});}
    catch(e){if(signal.aborted||e?.name==='AbortError')return;throw e;}
    finally{historyProgress.clear('replay',epoch);}
    if(signal.aborted||epoch!==replayEpoch||state.scene!==scene||room!==state.historyRoom)return;
    const desc=b=>beijing(b.at)+' — '+beijing(b.to)+' · '+b.chats+'条弹幕 · 发言'+b.speakers+'人（含昵称估算） · '+money.format(b.yuan)+(b.gapMs?' · 采集空档'+(b.gapMs/1000)+'秒':'');
    state.replay=d;
    renderIntegrityCard(d);
    $('bookmark-add').disabled=$('cue-open').disabled=false;
    if($('scene-export-btn'))$('scene-export-btn').disabled=false;
    if(state.focusScene!==scene){state.focusScene=scene;state.focusAt=d.from}
    if(typeof notebook==='function')void notebook(room,scene,d).catch(fail);
    renderReplayChart(d);
    if(replayOverlayTerms.length)void loadReplayTerms().catch(fail);
    $('highlights').replaceChildren(node('strong',{class:'peaks-label'},'局部峰值'),...d.peaks.map(({i,metric:kind})=>{
        const b=d.bins[i],chat=kind==='chats';
        const btn=node('button',{type:'button',class:'peak-pill '+(chat?'is-chat':'is-yuan'),title:desc(b),onClick:()=>jumpBin(b,chat?'chats':'records').catch(fail)},
          node('span',{class:'peak-tag'},chat?'弹幕':'营收'),
          node('span',{class:'peak-time'},beijing(b.at).split(' ').at(-1)),
          node('span',{class:'peak-val'},chat?metric(b.chats)+'条':money.format(b.yuan))
        );
        for(const ev of ['mouseenter','focus'])btn.addEventListener(ev,()=>{state.focusAt=b.at;requestBinContext(b,true);});
        return btn;
    }));
    const types={SCENE_CREATED:'新场次',REOPENED:'恢复',END_OBSERVED:'观测下播',INFERRED_END:'推断结束',MANUAL_END:'补录下播',MANUAL_END_CLEARED:'撤销补录下播',REVIVAL_BLOCKED:'未通过恢复验证',EVIDENCE_QUARANTINED:'证据待核实',WS_CONNECT:'建立连接',WS_DISCONNECT:'采集断线',WS_RECONNECT:'重连成功'};
    const stateReasons={'desktop-shutdown':'停采推测下播（待开机校验）','desktop-init-poll':'开机校验已下播（下播时间未知）','desktop-next-scene':'校验发现已开下一场','shutdown_reconciled':'开机校验仍在播，已撤销停采推测','manual':'手动补录真实下播时间','manual-cleared':'已恢复为下播未知'};
    const intervals=(name,list)=>analysisCard(name+' · '+list.length,
        ...(list.length?list.map(([a,b])=>analysisLine(beijing(a)+' — '+beijing(b),durationLabel(b-a), (b-a)/(d.stop-d.from))):[blank('无记录')]));
    const filteredEvents=d.events.filter(e=>!$('moment-filter').value||$('moment-filter').value===(e.group||'state'));
    const renderEventCard=e=>{
      const grp=e.group||'state';
      const label=e.title||types[e.type]||e.type;
      const clock=beijing(e.at).split(' ').at(-1);
      const rawDetail=String(e.detail||'').trim()||(grp==='state'?(stateReasons[e.reason]||''):'');
      let mainText=rawDetail,winners=[];
      if(e.type==='ANCHOR_LOT_AWARD'&&rawDetail.includes(' · ')){
        const parts=rawDetail.split(' · ').map(x=>x.trim()).filter(Boolean);
        if(parts.length>=2&&/^\d+$/.test(parts[1])){
          mainText=parts[0]+' · 共'+parts[1]+'份';
          winners=parts.slice(2);
        }else if(parts.length>=3&&/^\d+$/.test(parts[2])){
          mainText=parts[0]+'（'+parts[1]+'） · 共'+parts[2]+'份';
          winners=parts.slice(3);
        }
      }else if(e.type==='ANCHOR_LOT_START'&&rawDetail.includes(' · ')){
        const parts=rawDetail.split(' · ').map(x=>x.trim()).filter(Boolean);
        if(parts.length>=2&&/^\d+$/.test(parts.at(-1)))mainText=parts.slice(0,-1).join(' · ')+' · 共'+parts.at(-1)+'份';
      }
      const targetBin=d.bins[Math.max(0,Math.min(d.bins.length-1,Math.floor((e.at-d.from)/d.step)))];
      return node('button',{type:'button',class:'event-card ev-'+grp,title:beijing(e.at)+(e.observed?'（观察时间）':'')+' · 点击定位该时段弹幕',onClick:()=>{if(targetBin)void jumpBin(targetBin,'chats').catch(fail)}},
        node('div',{class:'event-time'},node('span',{class:'event-dot'}),node('time',{},clock),e.observed?node('small',{class:'event-obs'},'观察'):null),
        node('div',{class:'event-body'},
          node('div',{class:'event-head'},node('span',{class:'event-badge'},label),mainText?node('span',{class:'event-main'},mainText):null),
          winners.length?node('div',{class:'winner-chips'},...winners.map(w=>node('span',{class:'winner-chip'},w))):null
        )
      );
    };
    $('recap-events').replaceChildren(analysisGrid(intervals('采集空档',d.gaps),intervals('停播',d.offline)),
        analysisCard('场次事件 · '+filteredEvents.length,
          filteredEvents.length?node('div',{class:'event-timeline'},...filteredEvents.map(renderEventCard)):blank('当前筛选条件下暂无场次事件。')));
}
action('recap-month',loadCalendar,'change');
action('moment-filter',()=>loadReplay(true),'change');
action('recap-step',()=>loadReplay(true),'change');
action('replay-zoom-reset',resetReplayZoom);
$('replay-term-form')?.addEventListener('submit',e=>{
    e.preventDefault();
    const raw=($('replay-term-input')?.value||'').trim();
    if(!raw)return;
    for(const part of raw.split(/[,，]/).map(x=>x.trim()).filter(Boolean))addReplayOverlayTerm(part,part);
    $('replay-term-input').value='';
});
let sceneExportController=null,sceneExportProgressTimer=null;
action('scene-export-cancel',()=>{
    clearInterval(sceneExportProgressTimer);sceneExportProgressTimer=null;
    if(sceneExportController){try{sceneExportController.abort();}catch{}sceneExportController=null;}
    if($('scene-export-cancel'))$('scene-export-cancel').hidden=true;
    notice('已取消单场战报后台分析');
});
action('scene-export-btn',async()=>{
    if(!state.historyRoom||!state.scene||state.scene==='unassigned')throw Error('请先选择具体单场');
    const btn=$('scene-export-btn'),cancelBtn=$('scene-export-cancel');
    const full=Boolean($('scene-export-full')?.checked);
    btn.disabled=true;
    const jobId=full?('sr-'+Date.now()+'-'+Math.random().toString(16).slice(2,8)):'';
    const controller=sceneExportController=new AbortController();
    if(full&&cancelBtn)cancelBtn.hidden=false;
    if(full){
        historyProgress.set('scene-report','正在后台完整分析本场全部弹幕与热词…',null,'',jobId);
        sceneExportProgressTimer=setInterval(async()=>{
            if(sceneExportController!==controller)return;
            try{
                const p=await api(url('/api/analysis-progress',{jobId}));
                if(p&&(p.scanned>0||p.total>0)){
                    const pct=p.total>0?Math.min(99,Math.round((p.scanned/p.total)*100)):null;
                    historyProgress.set('scene-report','正在后台完整分析本场战报…',pct,`已扫描${formatter.format(p.scanned)}/${formatter.format(p.total||0)}条`,jobId);
                }
            }catch{}
        },450);
    }
    try{
        const mins=$('recap-step')?.value||'5';
        const reportData=await api(url('/api/scene-report',{room:state.historyRoom,scene:state.scene,minutes:mins,...(full?{full:'1',jobId}:{})}),{signal:controller.signal});
        if(controller.signal.aborted)return;
        const fmt=$('scene-export-format')?.value||'png';
        const privacy=getExportPrivacy();
        const hideFreeText=getExportHideText();
        const {model,png,markdown}=await import('./export.mjs');
        const m=model('scene',state.historyRoom,reportData,{privacy,hideFreeText});
        const tag=privacy==='full'?'脱敏':state.historyRoom;
        const fname='B站-单场战报-'+tag+'-'+reportStamp(reportData.startedAt)+'.'+fmt;
        await saveBlob(()=>fmt==='png'?png(m):new Blob([fmt==='md'?markdown(m):JSON.stringify(m,null,2)],{type:fmt==='md'?'text/markdown;charset=utf-8':'application/json'}),fname,fmt);
        if(reportData.wordSampled)notice(`战报已导出（热词采样最近${formatter.format(reportData.chatSampleSize)}/${formatter.format(reportData.chatTotal)}条，勾选「全量热词」可完整分析）`);
    }catch(err){
        if(controller.signal.aborted||err?.name==='AbortError')return;
        throw err;
    }finally{
        clearInterval(sceneExportProgressTimer);sceneExportProgressTimer=null;
        if(sceneExportController===controller)sceneExportController=null;
        if(full)historyProgress.clear('scene-report',jobId);
        if(cancelBtn)cancelBtn.hidden=true;
        btn.disabled=!(state.historyRoom&&state.scene&&state.scene!=='unassigned');
    }
});
action('replay-type-bar',()=>{replayChartType='bar';replayStorageSet('toolbox.replayChartType','bar');if(state.replay)renderReplayChart(state.replay);});
action('replay-type-line',()=>{replayChartType='line';replayStorageSet('toolbox.replayChartType','line');if(state.replay)renderReplayChart(state.replay);});
action('replay-mode-fit',()=>{replayViewMode='fit';replayStorageSet('toolbox.replayViewMode','fit');if(state.replay)renderReplayChart(state.replay);});
action('replay-mode-scroll',()=>{replayViewMode='scroll';replayStorageSet('toolbox.replayViewMode','scroll');if(state.replay)renderReplayChart(state.replay);});
if(typeof window!=='undefined'){
    let replayResizeTimer;
    window.addEventListener('resize',()=>{
        if(replayChartType!=='line'||replayViewMode!=='fit'||!state.replay||$('replay-panel')?.hidden)return;
        clearTimeout(replayResizeTimer);
        replayResizeTimer=setTimeout(()=>{if(state.replay&&replayChartType==='line'&&replayViewMode==='fit')renderReplayChart(state.replay);},140);
    });
}
function sceneLabel(scene){
    const fmt=(v,date=true)=>{const d=new Date(v);const pad=n=>String(n).padStart(2,'0');return (date?d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate())+' ':'')+timeOnly(v);};
    const sameDay=v=>new Date(scene.startedAt).toDateString()===new Date(v).toDateString();
    const st=scene.sceneState||(scene.endedAt>0?'ENDED':scene.inferredAt>0?'INFERRED_ENDED':scene.lastLiveAt>0?'LIVE':'UNKNOWN');
    const active=st==='LIVE'&&(state.rooms.some(r=>r.sceneId===scene.id&&r.live)||(!scene.endedAt&&Date.now()-(scene.coverage?.at(-1)?.[1]||0)<=60000));
    const end=st==='ENDED'&&scene.endedAt?fmt(scene.endedAt,!sameDay(scene.endedAt))+(scene.endEvidenceSource==='manual'?'(补录)':'')
        :st==='INFERRED_ENDED'?(scene.inferredSource==='desktop-shutdown'
            ?(scene.estimatedEndedAt?'停采'+fmt(scene.estimatedEndedAt,!sameDay(scene.estimatedEndedAt))+'(待校验)':'停采(待校验)')
            :(scene.estimatedEndedAt?'停采'+fmt(scene.estimatedEndedAt,!sameDay(scene.estimatedEndedAt))+'(下播未知)':'下播未知'))
        :st==='UNKNOWN'?'状态待核实'
        :active?'直播中':'结束时间未记录（待核实）';
    return fmt(scene.startedAt)+' ~ '+end+' · '+(scene.title||'直播场次');
}
let scenesEpoch=0;
async function loadScenes(autoLatest = false) {
    const expectedRoom = state.historyRoom;
    const menu = $('history-scene');
    const epoch = ++scenesEpoch;
    const signal = beginHistory('scenes');
    let scenes = [];
    if (expectedRoom) {
        historyProgress.set('scenes', '正在读取房间场次列表…', 20, '', epoch);
        try { scenes = (await api(url('/api/scenes', { room: expectedRoom }), { signal })).scenes; }
        catch (e) { if (signal.aborted || e?.name === 'AbortError') return; throw e; }
        finally { historyProgress.clear('scenes', epoch); }
    } else historyProgress.clear('scenes');
    if (signal.aborted || expectedRoom !== state.historyRoom || epoch !== scenesEpoch) return;
    state.historyScenes = scenes;
    if(!expectedRoom||state.scene&&state.scene!=='unassigned'&&!scenes.some(scene=>scene.id===state.scene))state.scene='';
    menu.replaceChildren(opt('', '跨场次'), ...scenes.map(scene => opt(scene.id,
        sceneLabel(scene))),
        ...(expectedRoom ? [opt('unassigned', '未归入场次')] : []));
    if((state.previewFirst||autoLatest)&&!state.scene&&scenes.length){state.scene=scenes[0].id;state.previewFirst=false}
    else if(state.previewFirst&&scenes.length){state.scene=scenes[0].id;state.previewFirst=false}
    menu.value = state.scene;
    if($('history-scene-wrap'))$('history-scene-wrap').hidden=!expectedRoom;
    $('recap').hidden=!expectedRoom;
    $('recap-month').value=new Date((scenes[0]?.startedAt||Date.now())+28800000).toISOString().slice(0,7);
    void loadCalendar().catch(fail);
    updateDeleteAvailability();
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
function renderRevenue(target,data,history=false){
    const r=data?.records||{},n=v=>formatter.format(v||0),yuan=v=>money.format(v||0);
    const cards=[
        ['弹幕数量',n(data?.total),history?'发言'+n(data?.uniqueUsers)+' · 大航海弹幕'+n(data?.guards)+' · 末分钟'+n(data?.rate):'大航海弹幕'+n(data?.guards)],
        ['礼物营收',yuan(r.giftYuan),n(r.gifts)+'条礼物'],
        ['大航海营收',yuan(r.guardYuan),n(r.guards)+'开通人次'],
        ['SC营收',yuan(r.scYuan),n(r.sc)+'条SC'],
        ['总营收',yuan(r.totalYuan),n((r.gifts||0)+(r.guards||0)+(r.sc||0))+'条营收记录']
    ];
    $(target).replaceChildren(...cards.map(([label,value,sub],i)=>node('article',{class:'glass kpi'+(i===4?' total-kpi':'')},node('small',{},label,typeof metricTip==='function'?metricTip(label):null),node('b',{},value),node('small',{class:'kpi-sub'},sub))));
}
function renderStats(data, scopeKey) {
    renderRevenue('kpis',data,true);
    const chips=[
        node('span',{class:'meta-chip'},'礼物'+formatter.format(data.records.gifts||0)),
        node('span',{class:'meta-chip'},'大航海'+formatter.format(data.records.guards||0)),
        node('span',{class:'meta-chip'},'SC'+formatter.format(data.records.sc||0)),
        node('span',{class:'meta-chip accent'},'总营收'+money.format(data.records.totalYuan||0))
    ];
    if(data.truncated)chips.push(node('span',{class:'meta-chip warn',title:'榜单仅统计最新'+formatter.format(data.sampleLimit||300000)+'条弹幕（已达样本上限，全场总数未截断）'},'榜单上限'+formatter.format(data.sampleLimit||300000)+'条'));
    else if(data.cachedLive&&data.updatedAt)chips.push(node('span',{class:'meta-chip'},'更新于'+timeOnly(data.updatedAt)));
    $('chart-meta').replaceChildren(...chips);
    const peak = Math.max(1, ...data.bins.map(bin => bin.count));
    const trendY=$('trend-yaxis');
    if(trendY)trendY.replaceChildren(
      node('span',{class:'axis-unit-top'},'弹幕（条）'),
      node('div',{class:'axis-ticks'},node('span',{},formatter.format(peak)),node('span',{},formatter.format(Math.round(peak/2))),node('span',{},'0'))
    );
    $('trend').replaceChildren(...data.bins.map(bin => {
        const when = timeOnly(bin.at);
        const fill = node('div', { class: 'bar-fill' }, node('span', { class: 'bar-count' }, String(bin.count)));
        fill.style.setProperty('--height', Math.max(3, (bin.count / peak) * 80) + '%');
        return node('div', { class: 'bar', title: when + ' · ' + bin.count + '条' }, node('div', { class: 'bar-track' }, fill), when);
    }));
    $('trend').setAttribute('aria-label', data.bins.map(bin => timeOnly(bin.at) + ' ' + bin.count + '条').join('，'));
    const rankList = (items, isEmoji) => {
        if (!items.length) return [blank('当前范围内暂无数据。')];
        const max = Math.max(1, items[0]?.count || 1);
        const canOverlay = Boolean(state.historyRoom && state.scene && state.scene !== 'unassigned');
        return items.map((item, index) => {
            const topCls = index < 3 ? ' top-' + (index + 1) : '';
            const meter = analysisMeter(item.count / max);
            meter.classList?.add('rank-row-meter');
            const termKey = isEmoji ? 'e:' + item.key : 'w:' + item.word;
            const termDisp = item.name || item.word || '表情';
            const overlayBtn = canOverlay ? node('span', {
                class: 'rank-overlay-btn',
                role: 'button',
                tabindex: '0',
                title: '叠加「' + termDisp + '」词频曲线到全场时间轴',
                onClick: ev => { ev.stopPropagation(); addReplayOverlayTerm(termKey, termDisp); },
                onKeyDown: ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); ev.stopPropagation(); addReplayOverlayTerm(termKey, termDisp); } }
            }, '📈') : null;
            return node('button',
                { class: 'rank-row' + topCls, title: isEmoji ? (item.fullName || item.rawName || item.name) : undefined, onClick: () => lookupRank(termKey, data, scopeKey) },
                node('span', { class: 'rank-number' }, String(index + 1)),
                node('div', { class: 'rank-row-body' },
                    node('div', { class: 'rank-row-top' },
                        isEmoji ? image(item) : null,
                        node('span', { class: 'rank-row-label' }, termDisp),
                        node('b', { class: 'count' }, formatter.format(item.count)),
                        overlayBtn),
                    meter));
        });
    };
    $('word-rank').replaceChildren(...rankList(data.wordRank, false));
    $('emoji-rank').replaceChildren(...rankList(data.emojiRank, true));
    const scene = data.coverage;
    state.currentSceneCoverage = scene || null;
    updateSceneEndButton();
    $('scene-details').hidden = !scene;
    if (scene) {
        if (scene.endUncertain) {
            const stopAt = scene.estimatedEndedAt || scene.lastLiveAt;
            const obsPct = (Number(scene.observedRatio || 0) * 100).toFixed(1) + '%';
            if (scene.pendingVerify) {
                t('coverage', '开播' + when(scene.startedAt) + ' · 下播时间待下次启动校验（截至停采' + when(stopAt) + '覆盖' + obsPct + '，停采后漏采未知）');
            } else if (scene.minRatio != null) {
                t('coverage', '开播' + when(scene.startedAt) + ' · 下播时间未知（截至停采' + when(stopAt) + '覆盖' + obsPct + '，按校验区间下限' + (scene.minRatio * 100).toFixed(1) + '%）');
            } else {
                t('coverage', '开播' + when(scene.startedAt) + ' · 下播时间未知（截至停采' + when(stopAt) + '覆盖' + obsPct + '，停采后漏采未知）');
            }
        } else {
            const manualTag = scene.endEvidenceSource === 'manual' && scene.endedAt ? ' · 补录下播' + when(scene.endedAt) : '';
            t('coverage', '开播' + when(scene.startedAt) + manualTag + ' · 采集覆盖' + (Number(scene.ratio || 0) * 100).toFixed(1) + '%');
        }
        $('title-history').replaceChildren(...(scene.titleHistory||[]).map((item,i)=>node('li',{},
            node('span',{class:'title-history-badge'},i?'标题变更':'初始标题'),
            node('span',{class:'title-history-time'},when(item.at)),
            node('span',{},item.title))));
        const period=([a,b])=>when(a)+'–'+when(b);
        const tailChips = [];
        if (scene.endUncertain && Array.isArray(scene.uncertainTail)) {
            if (scene.uncertainTail[1] > scene.uncertainTail[0]) {
                tailChips.push(node('li', { class: 'coverage-chip uncertain' }, '停采后未观测（' + period(scene.uncertainTail) + '，下播时间未知）'));
            } else if (scene.uncertainTail[0] > 0) {
                tailChips.push(node('li', { class: 'coverage-chip uncertain' }, '停采于' + when(scene.uncertainTail[0]) + '（下播时间待下次启动校验）'));
            }
        }
        $('coverage-gaps').replaceChildren(...(scene.initial?[node('li',{class:'coverage-chip gap'},'开播后尚未开始采集（'+period(scene.initial)+'）')]:[]),
            ...(scene.coverage||[]).map(r=>node('li',{class:'coverage-chip ok'},'已采集时段'+period(r))),
            ...scene.gaps.map(r=>node('li',{class:'coverage-chip gap'},'中途采集断开/缺失'+period(r))),
            ...tailChips);
    } else t('coverage', state.historyRoom ? '选择单场直播可查看采集覆盖率与标题历史。' : '当前处于跨房间全局检索模式 · 支持FTS5全文语法、全类型筛选与CSV导出，点击结果行上的房间标签可直达对应场次时间轴。');
}
async function refreshHistory(updateFeed=true) {
    updateDeleteAvailability();
    if(updateFeed)void loadReplay().catch(fail);
    const epoch = ++state.historyEpoch;
    const params = historyParams();
    const signal = beginHistory('stats');
    if(updateFeed)historyProgress.set('stats', '正在统计弹幕、营收与榜单…', null, '', epoch);
    let data;
    try { data = await api(url('/api/stats', params), { signal }); }
    catch (e) { if (signal.aborted || e?.name === 'AbortError') return; throw e; }
    finally { if(updateFeed)historyProgress.clear('stats', epoch); }
    if (signal.aborted || state.tab !== 'history' || epoch !== state.historyEpoch) return;
    renderStats(data, JSON.stringify(params));
    if(updateFeed)await loadArchive();
}
function archiveFilters(forcedKind = null) {
    const params = historyParams();
    const kind = forcedKind || $('history-kind').value;
    const q = $('history-q').value.trim();
    const literal = kind === 'chats' && q && q === state.trendText && !$('regex').checked;
    let { from, to } = params;
    if (state.rank && JSON.stringify(params) === state.rankBounds[2]) {
        from = state.rankBounds[0] || from;
        to = state.rankBounds[1] || to;
    }
    return { ...params, from, to, ...(kind==='chats'?{advanced:1,regex:$('regex').checked?1:'',medal:$('medal').value.trim(),level:$('level').value,guard:$('history-guard').value,emoji:$('emoji-only').checked?1:0}:{}), q, kind, ...(literal ? {literal:1} : {}),
        ...limits('history'), rank: state.rank };
}
async function pagedFeed(prefix,target,path,args,epoch,mode,message,signal=null){
    const old=feedStates.get(target);
    const ascending=state[prefix+'Order']==='asc';
    const sorted=old?.rows||[];
    const earlier=mode==='earlier', later=mode==='later';
    if(!mode){state[prefix+'Earlier']=null;state[prefix+'Later']=null;}
    const edge=earlier?(ascending?sorted[0]:sorted.at(-1)):(ascending?sorted.at(-1):sorted[0]);
    const params={...args,limit:80,order:later?'asc':'desc'};
    if(earlier){const cursor=state[prefix+'Earlier']||(edge?[edge.time,edge.key]:null);if(cursor){params.before=cursor[0];params.beforeKey=cursor[1];}}
    if(later){const cursor=state[prefix+'Later']||(edge?[edge.time,edge.key]:null);if(cursor){params.after=cursor[0];params.afterKey=cursor[1];}}
    const data=await api(url(path,params),signal?{signal}:{});
    if(signal?.aborted||epoch!==state[prefix+'Epoch'])return;
    if(prefix==='archive'&&data.searchEngine){
        const badge=$('engine');
        badge.className='engine-badge'+(args.regex?' regex':data.searchEngine==='fts5'?' fts':'');
        badge.title=args.regex?'每页至多1000条候选，单字段前1024字，限时100 ms':data.searchEngine==='fts5'?'已命中SQLite FTS5全文索引':'按索引范围顺序扫描';
        badge.textContent=args.regex?'正则模式(限时100 ms)':(args.literal?'原文匹配 · ':'')+(data.searchEngine==='fts5'?'FTS5全文索引':'普通扫描');
    }
 const scope=JSON.stringify([args,state[prefix+'Order']]);
    const emptyMsg=!data.items.length&&data.next?(later?'当前扫描窗口内暂无匹配，点击「加载更晚」继续搜索。':'当前扫描窗口内暂无匹配，点击「加载更早」继续搜索。'):message;
    feed(target,data.items,emptyMsg,mode?'merge':'replace',scope);
    if(target==='archive-feed'&&!data.items.length&&!data.next&&typeof emptyGuide==='function'&&$('archive-feed')?.replaceChildren){
        const hasFilter=Boolean($('history-q')?.value?.trim()||$('medal')?.value?.trim()||$('level')?.value||$('history-guard')?.value||$('emoji-only')?.checked||$('history-amount')?.value||state.rank);
        const guideActions=[];
        if(hasFilter)guideActions.push({label:'清空筛选条件',primary:true,run:()=>applyHistoryPreset(BUILTIN_HISTORY_PRESETS[0].filter)});
        if(args.q&&data.searchEngine!=='fts5'&&state.local&&!state.preview)guideActions.push({label:'前往构建FTS5全文索引',run:()=>chooseTab('settings')});
        if(guideActions.length){
            $('archive-feed').replaceChildren(emptyGuide('当前筛选条件下暂无归档记录',hasFilter?'试试放宽筛选条件，或切到「全部房间（跨房检索）」扩大范围。':'等待更多归档数据写入后即可查询。',guideActions));
        }
    }
    if(!mode||earlier){state[prefix+'Earlier']=data.next;$(prefix+'-more').hidden=!data.next;}
    if(later){state[prefix+'Later']=data.next;}
    $(prefix+'-newer').hidden=!((earlier&&data.items.length)||(later&&data.next));
    state[prefix+'Next']=data.next;
}
async function loadArchive(mode='') {
    const epoch=++state.archiveEpoch,args=archiveFilters(),chats=args.kind==='chats';
    if(state.tab!=='history')return;
    const signal=beginHistory('archive');
    const label=mode==='earlier'?'正在加载更早的归档记录…':mode==='later'?'正在加载更晚的归档记录…':'正在检索归档记录…';
    historyProgress.set('archive',label,null,'',epoch);
    try{
        return await pagedFeed('archive','archive-feed',chats?'/api/chats':'/api/records',{...args,kind:['chats','records'].includes(args.kind)?'':args.kind},epoch,mode,'当前筛选条件下暂无归档。',signal);
    }catch(e){if(signal.aborted||e?.name==='AbortError')return;throw e;}
    finally{historyProgress.clear('archive',epoch);}
}
function getExportPrivacy(){
    try{const v=localStorage.getItem('toolbox.exportPrivacy');return v==='audience'||v==='full'?v:'off';}
    catch{return 'off';}
}
function getExportHideText(){
    try{return localStorage.getItem('toolbox.exportHideText')==='1';}
    catch{return false;}
}
function setExportHideText(flag){
    const on=Boolean(flag);
    try{localStorage.setItem('toolbox.exportHideText',on?'1':'0');}catch{}
    const cb=$('export-privacy-hide-text');if(cb)cb.checked=on;
    if($('cue-dialog')?.open)cues();
}
function setExportPrivacy(mode){
    const v=mode==='audience'||mode==='full'?mode:'off';
    try{localStorage.setItem('toolbox.exportPrivacy',v);}catch{}
    for(const id of ['privacy-mode-history','privacy-mode-reports','export-privacy-default']){
        const el=$(id);if(el)el.value=v;
    }
    const cb=$('export-privacy-hide-text');if(cb)cb.checked=getExportHideText();
    if($('cue-dialog')?.open)cues();
}
function maskClientName(raw){
    const chars=[...String(raw||'').trim()];
    if(!chars.length)return '匿名观众';
    if(chars.length===1)return '*';
    if(chars.length===2)return chars[0]+'*';
    return chars[0]+'***'+chars[chars.length-1];
}
function maskClientEventDetail(ev,privacy){
    const p=privacy==='full'||privacy==='audience'?privacy:'off';
    if(!ev||p==='off')return String(ev?.detail||'');
    const grp=String(ev.group||'').toLowerCase(),type=String(ev.type||'').toUpperCase();
    const s=ev.structured&&typeof ev.structured==='object'?ev.structured:null;
    if(grp==='block'||type==='ROOM_BLOCK_MSG'){
        const cnt=Number(s?.count);
        return Number.isInteger(cnt)&&cnt>0?`禁言${cnt}人`:'禁言事件已脱敏';
    }
    if(grp==='lot'||type.startsWith('ANCHOR_LOT_')){
        const isAward=type==='ANCHOR_LOT_AWARD'||String(ev.title||'').includes('开奖');
        const cnt=Number(s?.winnerCount||s?.awardNum);
        if(isAward)return s&&Number.isInteger(cnt)&&cnt>0?`天选开奖${cnt}人`:'天选开奖事件已脱敏';
        return p==='full'?'天选事件已脱敏':(s?.giftName?`${s.giftName}${cnt>0?` · 共${cnt}份`:''}`:'天选开始事件已脱敏');
    }
    if(grp==='pk'||type.startsWith('PK_')){
        if(p==='full'){
            const suffix=s?[s.outcome,s.scoreDiff!=null?`分差${s.scoreDiff}`:''].filter(Boolean).join(' · '):'';
            return suffix?`PK对手已脱敏 · ${suffix}`:'PK对手已脱敏';
        }
        return String(ev.detail||'');
    }
    if(p==='full'&&(grp==='title'||type==='TITLE'))return '标题已脱敏';
    return String(ev.detail||'');
}
for(const id of ['privacy-mode-history','privacy-mode-reports','export-privacy-default']){
    $(id)?.addEventListener('change',e=>setExportPrivacy(e.target.value));
}
$('export-privacy-hide-text')?.addEventListener('change',e=>setExportHideText(e.target.checked));
async function download(type) {
    const params = archiveFilters(type === 'chats' ? 'chats' : null);
    const privacy = getExportPrivacy();
    if (privacy !== 'off') params.privacy = privacy;
    if (privacy === 'full' && getExportHideText()) params.hideText = '1';
    if (type === 'chats') { delete params.min; delete params.max; }
    if (params.kind === 'chats' || params.kind === 'records') delete params.kind;
    const roomTag = privacy === 'full' ? '脱敏' : (params.room || '全部房间');
    const suggestedName = 'B站-' + (type === 'chats' ? '弹幕' : '礼物与SC') + '-' + roomTag + (privacy !== 'off' ? '-脱敏' : '') + '.csv';
    if (state.local === true && !state.preview && state.exportPrefs?.supported) {
        const res = await api('/api/export/save-csv', { method: 'POST', body: { params, type, suggestedName } });
        if (res.cancelled) return;
        noticeWithOpenFolder('CSV已导出至：' + res.path, res.path);
        return;
    }
    const blob = await api(url('/api/export', { ...params, type }), { binary: true });
    const saved = await saveBlob(blob, suggestedName, 'csv');
    if (!saved?.cancelled) notice('CSV已生成');
}
function updateDeleteAvailability(){
    $('manage-scene').hidden=!(state.local&&state.historyRoom);
    if(state.preview)$('manage-scene').hidden=true;
    t('manage-scene',state.scene?'管理/删除本场数据':'删除该房间全部归档');
    updateSceneEndButton();
}
function selectedHistoryScene(){
    if(!state.historyRoom||!state.scene||state.scene==='unassigned')return null;
    if(state.currentSceneCoverage&&state.currentSceneCoverage.id===state.scene)return state.currentSceneCoverage;
    return (state.historyScenes||[]).find(s=>s.id===state.scene)||null;
}
function updateSceneEndButton(){
    const btn=$('edit-scene-end');
    if(!btn)return;
    const sc=selectedHistoryScene();
    const liveNow=Boolean(sc&&state.rooms.some(r=>r.room===state.historyRoom&&r.live===true&&r.sceneId===sc.id));
    const st=sc?(sc.sceneState||(sc.endedAt>0?'ENDED':sc.inferredAt>0?'INFERRED_ENDED':sc.lastLiveAt>0?'LIVE':'UNKNOWN')):'';
    const editable=Boolean(state.local&&!state.preview&&sc&&!liveNow&&(st==='INFERRED_ENDED'||st==='UNKNOWN'||st==='LIVE'||sc.endEvidenceSource==='manual'));
    btn.hidden=!editable;
    if(editable)t('edit-scene-end',sc.endEvidenceSource==='manual'?'修改补录下播':'补录下播时间');
}
let sceneEndBusy=false;
function openSceneEndDialog(){
    const sc=selectedHistoryScene();
    if(!sc||!state.local||state.preview||sceneEndBusy)return;
    const maxCov=(sc.rawCoverage||sc.coverage||[]).reduce((m,r)=>Math.max(m,Number(r?.[1])||0),0);
    const minEnd=Math.max(Number(sc.startedAt)||0,maxCov,Number(sc.lastLiveAt)||0);
    const nextCap=Number(sc.nextSceneStartedAt)||0;
    const refUpper=sc.inferredSource!=='desktop-shutdown'&&sc.inferredAt>minEnd?(nextCap?Math.min(sc.inferredAt,nextCap):sc.inferredAt):0;
    const initialMs=sc.endEvidenceSource==='manual'&&sc.endedAt?sc.endedAt:Math.max(minEnd,Number(sc.estimatedEndedAt)||0);
    const ceiled=Math.ceil(initialMs/1000)*1000;
    $('scene-end-at').value=localInput(ceiled).slice(0,19);
    t('scene-end-meta','开播'+when(sc.startedAt)+' · 最后采集/在线'+when(minEnd)+(sc.endEvidenceSource==='manual'&&sc.endedAt?' · 当前补录'+when(sc.endedAt):''));
    if(refUpper>minEnd){
        t('scene-end-hint','校验参考区间：'+when(minEnd)+'–'+when(refUpper)+(nextCap?'（不可晚于下场开播'+when(nextCap)+'）':''));
    }else if(nextCap){
        t('scene-end-hint','允许范围：'+when(minEnd)+'–'+when(nextCap)+'（不可晚于下场开播）');
    }else{
        t('scene-end-hint','允许范围：不早于'+when(minEnd)+'且不晚于当前时间');
    }
    $('scene-end-clear').hidden=sc.endEvidenceSource!=='manual';
    if(!$('scene-end-dialog').open)$('scene-end-dialog').showModal();
    $('scene-end-at').focus();
}
async function submitSceneEnd(clear=false){
    const sc=selectedHistoryScene();
    if(!sc||!state.local||state.preview||sceneEndBusy)return;
    const body=clear?{clear:true}:{endedAt:new Date($('scene-end-at').value).getTime()};
    if(!clear&&!Number.isFinite(body.endedAt))throw Error('请填写有效的下播时间');
    sceneEndBusy=true;
    for(const id of ['scene-end-save','scene-end-clear','scene-end-cancel','scene-end-close'])$(id).disabled=true;
    try{
        await api(url('/api/scene-end',{room:state.historyRoom,scene:sc.id}),{method:'PUT',body});
        $('scene-end-dialog').close();
        notice(clear?'已恢复为下播未知并重算覆盖率':'已补录下播时间并重算采集覆盖率');
        await loadScenes();
    }finally{
        sceneEndBusy=false;
        for(const id of ['scene-end-save','scene-end-clear','scene-end-cancel','scene-end-close'])$(id).disabled=false;
    }
}
let deleteSpec=null,deletePreview=null,deleteEpoch=0,deleteBusy=false;
const numberOfDeleted=counts=>Object.values(counts||{}).reduce((sum,value)=>sum+Number(value||0),0);
function deleteCounts(counts){return '弹幕'+formatter.format(counts.chats||0)+'条 · 礼物'+formatter.format(counts.gifts||0)+'条 · 大航海'+formatter.format(counts.guards||0)+'条 · SC '+formatter.format(counts.sc||0)+'条'+(counts.scenes?' · 场次'+counts.scenes+'条':'');}
async function previewDeletion(){
    const epoch=++deleteEpoch;
    deletePreview=null;$('delete-confirm').disabled=true;
    const spec={...deleteSpec};if(['scene','room'].includes(spec.scope))spec.kind=$('delete-kind').value;
    t('delete-counts','正在核对待删除数据…');
    try{
        const p=await api('/api/history/delete/preview',{method:'POST',body:spec});
        if(epoch!==deleteEpoch||!$('delete-dialog').open)return;
        deletePreview=p;
        const target=[p.anchorName,p.room].filter(Boolean).join(' · ');
        const scene=p.scope==='room'?'全部历史场次与未归入数据':p.scene?when(p.scene.startedAt)+' — '+(p.scene.endedAt?when(p.scene.endedAt):'未记录结束')+' · '+(p.scene.title||'直播场次'):p.sceneId==='unassigned'?'未归入场次':'场次'+p.sceneId;
        const item=p.row?(' · '+(p.row.user||'未知用户')+' · '+when(p.row.time)+' · '+String(p.row.text||'').slice(0,220)):'';
        t('delete-target',target+' · '+scene+item);
        const roomNote=p.scope==='room'?' 不影响该房间未来新开播的正常采集。'+(p.kind!=='all'?' 整房分类清理会屏蔽已有场次该类别的后续数据，直播中请改用单场分类清空。':'')+(p.watched?' 该房间仍在左侧监测列表中，如需彻底移出下拉框请同时从监测列表移除。':''):'';
        t('delete-counts','将永久删除'+deleteCounts(p.counts)+'，并同步移除已配对的浏览器脚本归档。'+roomNote);
        $('delete-confirm').disabled=!numberOfDeleted(p.counts);
    }catch(error){if(epoch===deleteEpoch){t('delete-counts',error.message);$('delete-confirm').disabled=true;}}
}
async function openDeletion(spec){
    if(!state.local||deleteBusy)return;
    deleteSpec=spec;deletePreview=null;
    const bulk=['scene','room'].includes(spec.scope),whole=spec.scope==='room';
    $('delete-scope-options').hidden=!bulk;
    $('delete-kind').replaceChildren(opt('chat',whole?'仅清空该房间全部弹幕':'仅清空本场弹幕'),opt('gifts',whole?'仅清空该房间全部礼物与大航海':'仅清空本场礼物与大航海'),opt('sc',whole?'仅清空该房间全部SC':'仅清空本场SC'),opt('all',whole?'删除全部归档（场次 + 弹幕 + 礼物/大航海 + SC）':'删除整场全部数据'));
    $('delete-kind').value=whole?'all':'chat';$('delete-backup').checked=bulk;
    t('delete-target',roomLabel(spec.room));t('delete-counts','正在核对…');
    if(!$('delete-dialog').open)$('delete-dialog').showModal();
    $('delete-cancel').focus();
    await previewDeletion();
}
async function refreshDeletionViews(){
    const priorRoom=state.historyRoom;
    await refreshRooms();
    if(priorRoom&&!state.rooms.some(r=>r.room===priorRoom)&&!state.archiveRooms.includes(priorRoom)){
        resetRollup();state.historyRoom='';state.scene='';$('history-room').value='';
    }
    if(state.tab==='history'){resetRank();await loadScenes();}
    else if(state.tab==='live')await refreshLive(true);
    if($('timeline-dialog').open&&state.timeline)await loadTimeline();
}
async function downloadBackup(name){
    if(state.local===true&&!state.preview&&state.exportPrefs?.supported){
        const res=await api('/api/export/save-history-backup',{method:'POST',body:{file:name}});
        if(res.cancelled)return;
        noticeWithOpenFolder('删除备份已保存至：'+res.path,res.path);
        return;
    }
    const blob=await api(url('/api/history/backup',{file:name}),{binary:true});
    await saveBlob(blob,name,'json');
}
async function confirmDeletion(){
    if(!state.local||deleteBusy||!deletePreview)return;
    deleteBusy=true;$('delete-confirm').disabled=true;$('delete-kind').disabled=true;$('delete-backup').disabled=true;$('delete-cancel').disabled=true;$('delete-dismiss').disabled=true;
    try{
        const result=await api('/api/history/delete/confirm',{method:'POST',body:{previewToken:deletePreview.previewToken,confirm:true,backup:$('delete-backup').checked}});
        $('delete-dialog').close();
        notice('已删除'+deleteCounts(result.counts)+(result.backupPath?' · 备份：'+result.backupPath:''),false,18000);
        if(result.backupPath){
            const name=result.backupPath.split(/[\\/]/).at(-1);
            $('alert').append(' ',node('button',{type:'button',class:'subtle',onClick:()=>void downloadBackup(name).catch(fail)},'下载JSON备份'));
        }
        await refreshDeletionViews();
    }catch(error){t('delete-counts',error.message+'。可取消后重新预览。');deletePreview=null;$('delete-confirm').disabled=true;}
    finally{deleteBusy=false;$('delete-kind').disabled=false;$('delete-backup').disabled=false;$('delete-cancel').disabled=false;$('delete-dismiss').disabled=false;}
}
async function openTimeline(row) {
    const identity = row.uid ? { uid: row.uid } : { name: row.user };
    state.timeline = { identity, room: row.room, scene: state.tab === 'live' ? row.sceneId : state.scene };
    t('timeline-title', (row.user || row.uid || '未知用户') + ' · 个人时间轴');
    $('timeline-all').checked = false;
    if (!$('timeline-dialog').open) $('timeline-dialog').showModal();
    await loadTimeline();
}
async function loadTimeline(mode='') {
    const epoch=++state.timelineEpoch;
    const {identity,...scope}=state.timeline;
    return pagedFeed('timeline','timeline-items','/api/timeline',{...identity,...($('timeline-all').checked?{}:scope)},epoch,mode,'这个范围内没有记录。');
}

let bulkDirty = false;
function dictionaryWords(key) {
    return normalizeDict(state.dictionary[key]).split('\n').filter(Boolean);
}
function renderDictionary(highlight) {
    const groups = new Map();
    const [keep, ignore] = dictKeys.map(dictionaryWords);
    if (!bulkDirty) {
        $('keep-words').value = keep.join('\n');
        $('ignore-words').value = ignore.join('\n');
    }
    t('dict-size', '保留' + keep.length + ' · 忽略' + ignore.length);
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
            (kind ? '− ' : '') + word,node('button',{class:'chip-delete','aria-label':'删除'+word,onClick:()=>void saveDictionary([edited(dictKeys[kind],dictionaryWords(dictKeys[kind]).filter(w=>w!==word).join('\n'))]).catch(fail)},'×')));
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
    entries=entries.map(e=>({...e,value:normalizeDict(e.value)}));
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
                ...(typeof value === 'number' ? { autocomplete: 'off', min: key === 'maxLikeNumber' ? 0 : 500, max: key === 'maxLikeNumber' ? 1000 : 600000, step: 1 } : {}) });
        if (input.type === 'checkbox') input.checked = value;
        else input.value = value;
        input.disabled=!state.local;
        input.addEventListener('change', async () => {
            const value = input.type === 'checkbox' ? input.checked : input.type === 'number' ? input.valueAsNumber : input.value;
            try {
                const entries=[edited(key,value)], min='likeClickDelayMinRange',max='likeClickDelayMaxRange';
                if(key===min&&value>state.settings[max])entries.push(edited(max,value));
                if(key===max&&value<state.settings[min])entries.push(edited(min,value));
                const result=await pushValues({settings:entries});
                for(const e of entries)state.settings[e.key]=e.value;
                if(entries.length>1)renderSettings();
                if (result.rejected.length) throw Error('请填写有效设置');
                state.settings[key] = value;
                applyTheme();
            } catch (error) { renderSettings(); fail(error); }
        });
        return node('label', { class: 'switch-row' }, node('span', {}, labels[key] || key), input);
    });
    $('settings-fields').replaceChildren(...fields);
}
let autostartBusy=false,autostartEpoch=0;
function renderAutostart(){
    $('desktop-behavior').hidden=state.local!==true;
    const value=state.autostart||{};
    $('autostart-toggle').checked=value.enabled===true;
    $('autostart-toggle').disabled=autostartBusy||value.supported!==true;
    t('autostart-note',value.supported===true?'登录Windows时自动在系统托盘后台启动并监测已启用房间，不弹出主窗口。':value.message||'未检测到桌面版EXE，请使用桌面版开启。');
}
async function refreshAutostart(){
    if(!state.local||autostartBusy)return;
    const epoch=++autostartEpoch;
    const value=await api('/api/autostart');
    if(epoch===autostartEpoch&&!autostartBusy){state.autostart=value;renderAutostart();}
}
$('autostart-toggle').addEventListener('change',async()=>{
    if(!state.local||autostartBusy||state.autostart?.supported!==true){renderAutostart();return;}
    const enabled=$('autostart-toggle').checked,previous=state.autostart;
    autostartBusy=true;autostartEpoch++;$('autostart-toggle').disabled=true;
    try{
        const result=await api('/api/autostart',{method:'POST',body:{enabled}});
        state.autostart=result;
        if(!result.supported)notice(result.message||'当前环境不支持开机自启',true);
    }catch(error){state.autostart=previous;fail(error);}
    finally{autostartBusy=false;renderAutostart();void refreshAutostart().catch(fail);}
});
function renderNetwork(network) {
    $('lan-toggle').checked = network.lan;
    t('lan-addresses', network.lan
        ? ((network.addresses.join(' · ') || '当前未检测到IPv4地址') + '。请在受信任的局域网使用。')
        : '默认仅在本机开放面板。');
}

let archiveTimer, archiveEpoch=0;
function archiveSummary(result){
    const s=result.stats, lines=[];
    if(result.file)lines.push(result.file);
 if(result.retention)lines.push('轮转移除'+result.retention.removed.length+'份，释放'+(result.retention.freed/1048576).toFixed(1)+' MiB');
 if(result.covered!=null)lines.push('已覆盖'+result.covered+'条');
    if(s){
        lines.push('场次'+s.scenes+' · 弹幕'+s.chats.toLocaleString('zh-CN')+' · 收费及礼物记录'+s.records.toLocaleString('zh-CN')+' · 未归场'+s.unassigned);
        if(s.revenue.length)lines.push(s.revenue.map(r=>({gift:'礼物',guard:'大航海',sc:'SC'}[r.kind]||r.kind)+' '+money.format(r.yuan)).join(' · '));
    }
    if(result.diagnostics){
        const d=result.diagnostics;
        lines.push((result.alreadyMigrated?'备份已迁移，本次复核重复启动':'已在临时副本完成升级')+'，两次打开均通过'+result.matchedTables.length+'张表的比对。');
        lines.push('待关注 · 未结束'+d.unended+'场，场次重叠'+d.overlap+'组，事件越界'+d.eventsBeyondEnd+'场，孤立场次引用'+d.orphans+'组。');
    }
    return lines.join('\n');
}
function archiveBusy(busy){
    const disabled=busy||!$('archive-file').value;
    $('archive-backup').disabled=busy;
    if($('archive-export'))$('archive-export').disabled=busy;
    for(const id of ['archive-file','archive-check','archive-rehearse']) $(id).disabled=disabled;
}
async function archivePanel(action){
    if(!state.local)return;
    const epoch=++archiveEpoch, select=$('archive-file');
    clearTimeout(archiveTimer);
    if(action){archiveBusy(true);t('archive-status','正在提交…');t('archive-result','')}
    try{
        const data=await api('/api/archive-maintenance',action?{method:'POST',body:{action,file:select.value}}:{});
        if(epoch!==archiveEpoch)return;
        const {task,dir,backups}=data, busy=task.state==='running';
        state.backupSize=backups[0]?.bytes;estimateSpace();
 const wanted=select.value;
        select.replaceChildren(...backups.map(f=>opt(f.file,(f.auto?'自动 · ':'手动或旧版 · ')+when(f.created)+' · '+(f.bytes/1048576).toFixed(1)+' MiB · '+f.file.slice(-19,-7))));
        if(!backups.length)select.append(opt('','尚无备份'));
        if(backups.some(f=>f.file===wanted)&&!(task.action==='backup'&&task.state==='done'))select.value=wanted;
        t('archive-location','保存目录  '+dir);
        const bar=$('archive-progress');bar.hidden=!busy;
        const known=typeof task.percent==='number'&&task.percent<100;
        bar.classList.toggle('indeterminate',!known);
        bar.firstElementChild.style.width=(known?task.percent:35)+'%';
        if(known)bar.setAttribute('aria-valuenow',task.percent);else bar.removeAttribute('aria-valuenow');
        const label={index:'索引已生成',backup:'备份已保存，快速校验通过',check:'完整性检查通过',rehearse:'迁移演练通过'}[task.action];
        t('archive-status',busy?task.stage+(typeof task.percent==='number'&&task.percent<100?' '+task.percent+'%':''):
            task.state==='failed'?'任务失败 · '+task.error:task.state==='done'?label+' · '+(task.result.durationMs/1000).toFixed(1)+'秒':
            backups.length?'请选择要检查的备份':'可立即创建第一份备份');
        t('archive-result',task.result?archiveSummary(task.result):'');
        archiveBusy(busy);
        if(busy&&state.tab==='settings')archiveTimer=setTimeout(()=>void archivePanel(),1000);
    }catch(e){
        if(epoch!==archiveEpoch)return;
        archiveBusy(false);$('archive-progress').hidden=true;t('archive-status','暂时无法更新任务状态 · '+e.message);
        if(state.tab==='settings')archiveTimer=setTimeout(()=>void archivePanel(),4000);
    }
}
for(const action of ['backup','check','rehearse']){
    $('archive-'+action).addEventListener('click',()=>void archivePanel(action));
}

const reportStamp=t=>new Date(t+28800000).toISOString().slice(0,10);
const percent=x=>x==null||!Number.isFinite(x)?'—':(x*100).toFixed(1)+'%';
const metric=x=>x==null?'—':x.toLocaleString('zh-CN',{maximumFractionDigits:2});
const durationLabel=ms=>{
    if(ms==null)return '待确定';
    const sec=Math.floor(ms/1000);
    return (sec>=3600?Math.floor(sec/3600)+'小时':'')+(sec>=60?Math.floor(sec%3600/60)+'分':'')+(sec<60||sec%60?sec%60+'秒':'');
};
function analysisMeter(fraction){
    const fill=node('i');
    fill.style.width=Math.max(0,Math.min(1,fraction||0))*100+'%';
    return node('span',{class:'analysis-meter','aria-hidden':'true'},fill);
}
function progressBarNode(pct=null){
    const known=typeof pct==='number'&&Number.isFinite(pct);
    const fill=node('i');
    fill.style.width=(known?Math.max(4,Math.min(100,pct)):36)+'%';
    return node('span',{class:'analysis-meter'+(known?'':' indeterminate'),'aria-hidden':'true'},fill);
}
function progressCard(text,pct=null,meta=''){
    const known=typeof pct==='number'&&Number.isFinite(pct);
    const right=meta||(known?Math.round(pct)+'%':'读取中…');
    return node('div',{class:'analysis-loading',role:'status','aria-live':'polite'},
        node('div',{class:'analysis-loading-head'},
            node('span',{class:'analysis-loading-title'},node('span',{class:'progress-pulse','aria-hidden':'true'}),text),
            node('span',{class:'view-progress-meta'},right)),
        progressBarNode(pct));
}
function createViewProgress(hostId){
    const tasks=new Map();
    const render=()=>{
        const host=$(hostId);
        if(!host)return;
        if(!tasks.size){host.hidden=true;host.replaceChildren();return;}
        const list=[...tasks.values()];
        const current=list.at(-1);
        const pct=list.length===1?current.pct:null;
        const known=typeof pct==='number'&&Number.isFinite(pct);
        const meta=current.meta||(list.length>1?`${list.length}项任务并行中`:(known?Math.round(pct)+'%':'读取中…'));
        host.hidden=false;
        host.replaceChildren(
            node('div',{class:'view-progress-head'},
                node('span',{class:'view-progress-label'},node('span',{class:'progress-pulse','aria-hidden':'true'}),current.label),
                node('span',{class:'view-progress-meta'},meta)),
            progressBarNode(pct));
    };
    return {
        set(key,label,pct=null,meta='',runId=null){tasks.set(key,{label,pct,meta,runId});render();},
        clear(key,runId=null){
            if(key==null){tasks.clear();render();return;}
            const cur=tasks.get(key);
            if(cur&&(runId==null||cur.runId===runId)){tasks.delete(key);render();}
        }
    };
}
const historyProgress=createViewProgress('history-progress');
const reportsProgress=createViewProgress('reports-progress');
const historyRequests=new Map();
function cancelHistory(id){
    historyRequests.get(id)?.abort();
    historyRequests.delete(id);
    historyProgress.clear(id);
}
function beginHistory(id){
    cancelHistory(id);
    const controller=new AbortController();
    historyRequests.set(id,controller);
    return controller.signal;
}
function stopHistory(){
    for(const id of [...historyRequests.keys()])cancelHistory(id);
    historyProgress.clear();
}
function analysisLine(label,value,fraction=null){
    return node('div',{class:'analysis-line'},node('span',{},label),node('strong',{},value),
        fraction==null?null:analysisMeter(fraction));
}
function analysisGrid(...cards){return node('div',{class:'analysis-grid'},...cards)}
function analysisCard(title,...items){
    return node('section',{class:'glass analysis-card'},node('h3',{},title),...items.filter(Boolean));
}
function analysisKpis(rows,accent=-1){
    return node('div',{class:'kpis analysis-kpis'},...rows.map(([label,value,sub],i)=>node('article',
        {class:'glass kpi'+(i===accent?' total-kpi':'')},node('small',{class:'kpi-label'},label,typeof metricTip==='function'?metricTip(label):null),node('b',{},value),
        sub?node('small',{class:'kpi-sub'},sub):null)));
}
function deltaBadge(prevText,delta,rate,format=metric){
    const cls=rate==null?'new':delta===0?'flat':delta>0?'up':'down';
    const tag=rate==null?'新增':delta===0?'持平':(delta>0?'↑ ':'↓ ')+percent(Math.abs(rate));
    const diff=delta?'（'+(delta>0?'+':'−')+format(Math.abs(delta))+'）':'';
    return node('span',{class:'delta-wrap'},node('span',{class:'delta-prev'},'上期'+prevText),node('span',{class:'delta-pill '+cls},tag+diff));
}
function rankCard(title,rows,kind='word',origin=null){
    const max=rows[0]?.count||1;
    return analysisCard(title,rows.length?node('ol',{class:'rank-list'},...rows.map((r,i)=>{
        const speaker=kind==='speaker'||kind==='payer';
        let label=r.word||r.name||r.user||r.uid||'未命名';
        if(!speaker&&/热词|表情/.test(title))label=node('button',{class:'user',onClick:()=>termJump(kind,r)},label);
        if(speaker)label=node('button',{class:'user',onClick:()=>showViewer(r,origin)},label+(r.uid?'':' · 昵称估计'));
        const img=kind==='emoji'?image(r,'rank-thumbnail'):null;
        if(img)img.addEventListener('error',()=>img.hidden=true);
        return node('li',{},node('small',{class:'rank-medal'},i+1),img,
            analysisLine(label,kind==='payer'?money.format(r.yuan):metric(r.count),r.count/max));
    })):blank('暂无记录'));
}
function guardCard(d){
    return analysisCard('大航海履历',...['1','2','3','unknown'].map((k,i)=>{
        const x=d.guardBreakdown[k];
        if(i===3&&!x.orders)return null;
        return analysisLine(['总督','提督','舰长','未分级'][i],x.orders+'笔 · '+money.format(x.yuan),x.orders/(d.orders||1));
    }));
}
function distribution(title,rows,labels){
    const peak=Math.max(1,...rows.map(x=>x.chats));
    return analysisCard(title,node('div',{class:'activity-bars'},...rows.map((v,i)=>{
        const desc=labels[i]+' · '+v.chats+'条弹幕'+(v.starts==null?'':' · 开播'+v.starts+'场 · '+money.format(v.yuan));
        const fill=node('i');fill.style.height=v.chats/peak*100+'%';
        return node('span',{tabindex:'0',title:desc,'aria-label':desc},node('span',{class:'activity-track'},fill),node('small',{},labels[i]));
    })),node('details',{},node('summary',{},'逐项数据'),...rows.map((v,i)=>analysisLine(labels[i],v.chats+'条'+(v.starts==null?'':' · '+v.starts+'场 · '+money.format(v.yuan))))));
}
const hourLabels=Array.from({length:24},(_,i)=>String(i).padStart(2,'0'));
function reportTable(headers,rows,cls=''){
    return node('div',{class:'report-scroll'},node('table',{class:'data-report'+(cls?' '+cls:'')},
        node('thead',{},node('tr',{},...headers.map(x=>node('th',{scope:'col'},x)))),
        node('tbody',{},...rows.map(row=>node('tr',{},...row.map(x=>node('td',{},x)))))));
}
let trendMode='table',trendMetric='chats',trendShowValues=true,trendHideEmpty=true;
function svgEl(tag,attrs={},...kids){
    if(typeof document==='undefined'||!document.createElementNS)return node(tag,attrs,...kids);
    const el=document.createElementNS('http://www.w3.org/2000/svg',tag);
    for(const [k,v] of Object.entries(attrs))if(v!=null)el.setAttribute(k,String(v));
    for(const k of kids)if(k!=null)el.append(k);
    return el;
}
function trendChart(rows,selected,showValues=true){
    if(!rows.length)return blank('暂无趋势数据');
    const seriesMap={
        chats:[{key:'chats',label:'弹幕',cls:'s-pink',fmt:metric}],
        yuan:[{key:'yuan',label:'总营收',cls:'s-blue',fmt:v=>money.format(v)}],
        guard:[{key:'guard',label:'大航海金额',cls:'s-purple',fmt:v=>money.format(v)}],
        sc:[{key:'sc',label:'SC金额',cls:'s-coral',fmt:v=>money.format(v)}],
        rev:[
            {key:'yuan',label:'总营收',cls:'s-blue',fmt:v=>money.format(v)},
            {key:'guard',label:'大航海',cls:'s-purple',fmt:v=>money.format(v)},
            {key:'sc',label:'SC',cls:'s-coral',fmt:v=>money.format(v)}
        ]
    };
    const list=seriesMap[selected]||seriesMap.chats;
    const isMoney=selected!=='chats';
    const W=840,H=268,padL=64,padR=22,padT=32,padB=40,pw=W-padL-padR,ph=H-padT-padB;
    const rawMax=Math.max(0,...rows.flatMap(r=>list.map(s=>Number(r[s.key])||0)));
    const maxV=rawMax>0?rawMax:1;
    const xAt=i=>rows.length<=1?padL+pw/2:padL+i/(rows.length-1)*pw;
    const yAt=v=>padT+ph-(Math.max(0,Number(v)||0)/maxV)*ph;
    const shortY=v=>isMoney?(v>=10000?'¥'+(v/10000).toFixed(1)+'万':'¥'+Math.round(v)):(v>=10000?(v/10000).toFixed(1)+'万':String(Math.round(v)));
    const shortVal=v=>isMoney?(v>=10000?'¥'+(v/10000).toFixed(1)+'万':v>=1000?'¥'+(v/1000).toFixed(1)+'k':'¥'+Math.round(v))
        :(v>=10000?(v/10000).toFixed(1)+'万':String(Math.round(v)));
    const shortX=lbl=>lbl.length===10?lbl.slice(5):lbl;
    const xUnit=rows[0]?.label?.includes(':')?'时段（小时）':rows[0]?.label?.length===7?'月份':'日期';
    const svg=svgEl('svg',{class:'trend-svg',viewBox:`0 0 ${W} ${H}`,role:'img','aria-label':'互动与营收折线图'});
    svg.append(svgEl('text',{class:'chart-unit',x:padL,y:15},isMoney?'纵轴：营收（元）':'纵轴：弹幕（条）'));
    svg.append(svgEl('text',{class:'chart-unit',x:W-padR,y:H-6,'text-anchor':'end'},'横轴：'+xUnit));
    for(let i=0;i<=4;i++){
        const y=padT+ph*(i/4),val=maxV*(1-i/4);
        svg.append(svgEl('line',{class:'chart-grid',x1:padL,y1:y.toFixed(1),x2:W-padR,y2:y.toFixed(1)}));
        svg.append(svgEl('text',{class:'chart-axis',x:padL-8,y:(y+4).toFixed(1),'text-anchor':'end'},shortY(val)));
    }
    svg.append(svgEl('line',{class:'chart-axis-line',x1:padL,y1:padT,x2:padL,y2:padT+ph}));
    svg.append(svgEl('line',{class:'chart-axis-line',x1:padL,y1:padT+ph,x2:W-padR,y2:padT+ph}));
    const step=Math.max(1,Math.ceil(rows.length/10)),lastXPos=xAt(rows.length-1);
    rows.forEach((r,i)=>{
        const isLast=i===rows.length-1;
        if(!isLast&&(i%step!==0||lastXPos-xAt(i)<52))return;
        svg.append(svgEl('text',{class:'chart-axis',x:xAt(i).toFixed(1),y:(padT+ph+16).toFixed(1),'text-anchor':i===0?'start':isLast?'end':'middle'},shortX(r.label)));
    });
    const detail=node('div',{class:'trend-readout'},'悬停或点击数据点查看完整明细');
    const describe=r=>`${r.label} · 弹幕${metric(r.chats)} · 大航海${r.orders}笔 / ${money.format(r.guard)} · SC${r.scOrders||0}笔 / ${money.format(r.sc)} · 总营收${money.format(r.yuan)}`;
    const activeIndex=rows.reduce((best,r,i)=>(Number(r[list[0].key])||0)>=(Number(rows[best][list[0].key])||0)?i:best,0);
    detail.textContent=describe(rows[activeIndex]);
    let primaryPts=null;
    for(const [si,s] of list.entries()){
        const pts=rows.map((r,i)=>[xAt(i),yAt(r[s.key]),Number(r[s.key])||0]);
        if(si===0)primaryPts=pts;
        const lineD=pts.map(([x,y],i)=>(i?'L':'M')+x.toFixed(1)+','+y.toFixed(1)).join(' ');
        if(list.length===1){
            const areaD=lineD+` L${pts.at(-1)[0].toFixed(1)},${(padT+ph).toFixed(1)} L${pts[0][0].toFixed(1)},${(padT+ph).toFixed(1)} Z`;
            svg.append(svgEl('path',{class:'chart-area '+s.cls,d:areaD}));
        }
        svg.append(svgEl('path',{class:'chart-line '+s.cls,d:lineD}));
        pts.forEach(([x,y],i)=>{
            const r=rows[i],info=describe(r);
            const dot=svgEl('circle',{class:'chart-dot '+s.cls,cx:x.toFixed(1),cy:y.toFixed(1),r:rows.length>20?'3.4':'4.3',tabindex:'0','aria-label':info},svgEl('title',{},info));
            dot.addEventListener?.('mouseenter',()=>{detail.textContent=info});
            dot.addEventListener?.('focus',()=>{detail.textContent=info});
            dot.addEventListener?.('click',()=>{detail.textContent=info});
            svg.append(dot);
        });
    }
    if(showValues&&primaryPts){
        const s=list[0],placed=[];
        const cands=primaryPts.map(([x,y,val],i)=>{
            const prev=i>0?primaryPts[i-1][2]:-1,next=i<primaryPts.length-1?primaryPts[i+1][2]:-1;
            const prio=val===rawMax&&val>0?4:(val>prev&&val>=next&&val>0)?3:(i===0||i===primaryPts.length-1)?2:1;
            return {i,x,y,val,prio};
        }).filter(c=>c.val>0||rawMax===0).sort((a,b)=>b.prio-a.prio||b.val-a.val||a.i-b.i);
        for(const c of cands){
            const txt=shortVal(c.val),w=txt.length*6.6+10;
            const lx=Math.max(padL+w/2,Math.min(W-padR-w/2,c.x));
            const ly=Math.max(14,c.y-9);
            const box=[lx-w/2,lx+w/2,ly-11,ly+3];
            if(placed.some(([x1,x2,y1,y2])=>box[0]<x2&&box[1]>x1&&box[2]<y2&&box[3]>y1))continue;
            placed.push(box);
            svg.append(svgEl('text',{class:'chart-val '+s.cls,x:lx.toFixed(1),y:ly.toFixed(1),'text-anchor':'middle'},txt));
        }
    }
    const legend=node('div',{class:'chart-legend'},...list.map(s=>node('span',{class:'legend-item '+s.cls},node('i',{}),s.label)));
    return node('div',{class:'trend-chart-wrap'},svg,node('div',{class:'trend-chart-foot'},legend,detail));
}
function trendSection(d){
    const unit=d.period==='day'?'时段':d.period==='year'?'月':'日';
    const activeRows=d.trend.filter(v=>v.live||v.chats>0||v.records>0);
    const hiddenCount=d.trend.length-activeRows.length;
    const bar=(text,f)=>node('div',{class:'trend-value'},text,analysisMeter(f));
    const body=node('div',{class:'trend-body'});
    const metricsBar=node('div',{class:'trend-metrics'});
    const headRight=node('div',{class:'trend-head-actions'});
    const headBadge=node('small',{class:'muted trend-hidden-note'});
    const metricDefs=[['chats','弹幕'],['yuan','总营收'],['guard','大航海'],['sc','SC'],['rev','营收对比']];
    const modeBtns=[['table','表格'],['chart','折线图']];
    const draw=()=>{
        const rows=(trendHideEmpty&&activeRows.length)?activeRows:d.trend;
        headBadge.textContent=trendHideEmpty&&hiddenCount>0&&activeRows.length?`已隐藏${hiddenCount}个未开播${unit}`:'';
        const hideBtn=node('button',{type:'button',class:'metric-pill'+(trendHideEmpty?' active':''),'aria-pressed':String(trendHideEmpty),onClick:()=>{trendHideEmpty=!trendHideEmpty;draw()}},'剔除未开播'+unit);
        const valBtn=trendMode==='chart'?node('button',{type:'button',class:'metric-pill'+(trendShowValues?' active':''),'aria-pressed':String(trendShowValues),onClick:()=>{trendShowValues=!trendShowValues;draw()}},'显示数值'):null;
        const modeBar=node('div',{class:'segmented-mini',role:'group','aria-label':'趋势展示方式'},...modeBtns.map(([m,lbl])=>node('button',{type:'button',class:trendMode===m?'active':'',onClick:()=>{trendMode=m;draw()}},lbl)));
        headRight.replaceChildren(...[hideBtn,valBtn,modeBar].filter(Boolean));
        metricsBar.hidden=trendMode!=='chart';
        if(trendMode==='chart'){
            metricsBar.replaceChildren(...metricDefs.map(([k,lbl])=>node('button',{type:'button',class:'metric-pill'+(trendMetric===k?' active':''),onClick:()=>{trendMetric=k;draw()}},lbl)));
            body.replaceChildren(trendChart(rows,trendMetric,trendShowValues));
        }else{
            const peak=Math.max(1,...rows.map(b=>b.chats)),high=Math.max(.01,...rows.map(b=>b.yuan)),
                orders=Math.max(1,...rows.map(b=>b.orders)),scOrders=Math.max(1,...rows.map(b=>b.scOrders||0)),
                scPeak=Math.max(.01,...rows.map(b=>b.sc||0));
            body.replaceChildren(reportTable(['北京时间','弹幕','大航海笔数','大航海金额','SC笔数','SC金额','总营收'],rows.map(v=>[
                v.label,bar(v.chats,v.chats/peak),bar(v.orders,v.orders/orders),money.format(v.guard),
                bar(v.scOrders||0,(v.scOrders||0)/scOrders),bar(money.format(v.sc||0),(v.sc||0)/scPeak),bar(money.format(v.yuan),v.yuan/high)])));
        }
    };
    draw();
    return node('section',{class:'glass analysis-card'},
        node('div',{class:'card-head-inline'},node('div',{class:'trend-title-wrap'},node('h3',{},'互动与营收趋势'),headBadge),headRight),
        metricsBar,body);
}
function highlightsSection(x){
    const guards=Array.isArray(x.guardHighlights)?x.guardHighlights:(x.highlights||[]).filter(r=>r.kind==='guard');
    const scs=Array.isArray(x.scHighlights)?x.scHighlights:(x.highlights||[]).filter(r=>r.kind==='sc');
    // The two categories are disjoint. The legacy highlights list is only
    // a fallback above, not a third source of purchases.
    const all=[...guards,...scs].sort((a,b)=>b.time-a.time);
    let filter='all',expanded=false;
    const PAGE=50;
    const bar=node('div',{class:'segmented-mini',role:'group','aria-label':'记录筛选'});
    const body=node('div',{});
    const note=x.orders===0&&x.observedGuardLevel>0
        ?node('p',{class:'muted highlight-note'},'近期弹幕显示当前为'+['','总督','提督','舰长'][x.observedGuardLevel]+'，开通记录不在当前统计范围内。'):null;
    const draw=()=>{
        const tabs=[['all','全部 ('+all.length+')'],['guard','大航海 ('+guards.length+')'],['sc','SC ('+scs.length+')']];
        bar.replaceChildren(...tabs.map(([k,lbl])=>node('button',{type:'button',class:filter===k?'active':'',onClick:()=>{filter=k;expanded=false;draw()}},lbl)));
        const list=filter==='guard'?guards:filter==='sc'?scs:all;
        const shown=expanded?list:list.slice(0,PAGE);
        const table=shown.length?reportTable(['北京时间','房间','类型','内容','金额'],shown.map(r=>[
            beijing(r.time),r.room,node('span',{class:'kind-pill '+(r.kind==='sc'?'kind-sc':'kind-guard')},r.kind==='sc'?'SC':'大航海'),
            node('span',{class:'highlight-message'},r.text),r.price==null?'—':money.format(r.price)]),'highlights-table'):blank('暂无记录');
        const more=list.length>PAGE?node('div',{class:'highlight-more'},node('button',{type:'button',class:'subtle',onClick:()=>{expanded=!expanded;draw()}},
            expanded?'收起至前'+PAGE+'条':'展开全部（共'+list.length+'条，当前显示前'+PAGE+'条）')):null;
        body.replaceChildren(...[table,more].filter(Boolean));
    };
    draw();
    return node('section',{class:'glass analysis-card'},
        node('div',{class:'card-head-inline'},node('h3',{},'大航海与SC记录'),bar),
        note,body);
}
function summaryView(d){
    const change=(key,format=metric)=>{
        const {delta,rate}=d.changes[key];
        return deltaBadge(format(d.previous[key]),delta,rate,format);
    };
    return [
        node('div',{class:'analysis-meta-bar'},
            node('span',{class:'meta-range'},reportStamp(d.from)+'至'+reportStamp(d.to-1)+' · 北京时间'+(d.current?'，截至'+beijing(d.asOf):'')),
            node('span',{class:'meta-pill'},'开播'+d.starts+'场'),
            node('span',{class:'muted'},'对比'+reportStamp(d.previous.from)+'至'+beijing(d.previous.to-1))),
        analysisKpis([['弹幕总数',metric(d.chats),change('chats')],['发言人数',metric(d.speakers),change('speakers')],
            ['归档营收',money.format(d.yuan),change('yuan',money.format)],['大航海笔数',d.orders,change('orders')],['直播时长',durationLabel(d.duration),change('duration',durationLabel)]],2),
        analysisKpis([['在线峰值',d.peakOnline??'—'],['高能峰值',d.peakRank??'—'],['看过峰值',d.peakWatched??'—'],['互动率',percent(d.interactionRate)]]),
   analysisGrid(analysisCard('经营效率',analysisLine('场均时长',durationLabel(d.avgDuration)),analysisLine('每分钟弹幕',metric(d.chatsPerMin)),
            analysisLine('每小时营收',d.yuanPerHour==null?'—':money.format(d.yuanPerHour)),analysisLine('人均发言',metric(d.chatsPerSpeaker)),
            analysisLine('付费人数',d.payers+'（昵称估计'+d.estimatedPayers+'）'),analysisLine('付费人数 / 发言人数',percent(d.payRate)),
            node('small',{class:'muted'},'含未发言的付费观众。时长含'+d.estimatedScenes+'场估算，'+d.openScenes+'场未确定结束。')),
            analysisCard('归档营收构成',...['gift','sc','guard'].map((k,i)=>analysisLine(['礼物','SC','大航海'][i],money.format(d[k]),d[k]/(d.yuan||1))),
                analysisLine('大航海已知UID',d.guardUids),guardCard(d))),
        trendSection(d),
        analysisGrid(distribution('星期分布 · 弹幕',d.weekdays,[...'一二三四五六日'].map(x=>'周'+x)),distribution('时段分布 · 弹幕',d.hours,hourLabels))
    ];
}
function audienceView(d){
    const x=d.retention;
    const origin={period:d.period||'month',from:d.from,to:d.to,effectiveTo:d.effectiveTo||d.to,comparison:d.comparison||'natural'};
    return [analysisCard('观众留存 · 已知UID',analysisKpis([['首次发言',x.newViewers],['历史观众',x.oldViewers],
        ['上期回访',x.returning,'上期'+x.previousKnown+'人'],['上期留存率',percent(x.rate)],['昵称估计',x.estimated,'不计入留存']],3)),
        analysisGrid(rankCard('发言榜 · Top 10',d.speakerRank,'speaker',origin),rankCard('贡献榜 · Top 10',d.payerRank,'payer',origin))];
}
function contentView(d){
    return [node('div',{class:'analysis-meta-bar'},node('span',{class:'muted'},d.partial?'已统计'+metric(d.coveredChats)+'条弹幕，另有'+d.pendingScenes+'场在后台计算，榜单将自动更新。':'本期内容统计 · '+metric(d.coveredChats)+'条弹幕')),
        analysisGrid(rankCard('热词 · Top 10',d.wordRank),rankCard('表情 · Top 10',d.emojiRank,'emoji'))];
}
function viewerCard(x,matched,range=null){
    const id=x.uid?'UID '+x.uid:'仅同场昵称 · 低可信';
    const more=matched&&x.uid?node('button',{class:'subtle',onClick:()=>showViewer(x)},'查看完整UID画像'):null;
    const names=x.nameHistory.map(n=>analysisLine(n.name,reportStamp(n.first)+'至'+reportStamp(n.last)));
    const note=x.contentSampled?'词频与表情仅统计最近'+metric(x.contentSampleSize)+'条弹幕，其余指标为全量。':'内容统计覆盖'+metric(x.contentSampleSize)+'条弹幕。';
    const rangeTag=range?.from!=null?node('span',{class:'meta-pill'},'统计范围'+reportStamp(range.from)+'至'+reportStamp(range.to-1)):null;
    const hero=node('section',{class:'glass analysis-card viewer-hero'},
        node('div',{class:'viewer-hero-head'},
            node('div',{class:'viewer-hero-title'},
                node('h3',{},(x.user||'未记录昵称')+' · '+id,rangeTag),
                node('small',{class:'muted'},beijing(x.first)+'至'+beijing(x.last)+' · 陪伴跨度'+x.days+'天')),
            more),
        x.tags.length?node('div',{class:'viewer-tags'},...x.tags.map(tag=>node('span',{class:'viewer-tag',title:tag.reason},
            node('strong',{},tag.label),node('small',{},' · '+tag.reason)))):null);
    return node('article',{class:'viewer-profile'},
        hero,
        analysisKpis([['弹幕',metric(x.chats)],['参与场次',x.participated+' / '+x.totalScenes,range?.from!=null?'所选范围场次':'从首次参与起'],['出勤率',percent(x.attendanceRate)],
            ['场均发言',metric(x.chatsPerScene)],['消费总额',money.format(x.yuan),x.orders+'笔大航海']],4),
        analysisGrid(
            analysisCard('消费构成',...['gift','sc','guard'].map((k,i)=>analysisLine(['礼物','SC','大航海'][i],money.format(x[k]),x[k]/(x.yuan||1)))),
            guardCard(x)),
        analysisCard('身份与荣誉',
            analysisGrid(
                analysisLine('最近粉丝勋章',x.medal?x.medal.name+' Lv.'+x.medal.level:'未记录'),
                analysisLine('最高荣耀等级',x.wealthLevel?'Lv.'+x.wealthLevel:'未记录')),
            node('details',{},node('summary',{},'昵称记录 · '+names.length),...names)),
        x.footprints.length?(()=>{
            const host=node('div',{class:'footprints-table-host'});
            let fpSort='chats',fpAsc=false;
            const cols=[['弹幕','chats',metric],['消费','yuan',money.format],['大航海笔数','orders',metric],['弹幕占比','share',percent]];
            const drawFootprints=()=>{
                const rows=[...x.footprints].sort((a,b)=>(fpAsc?1:-1)*((Number(a[fpSort])||0)-(Number(b[fpSort])||0)));
                const headers=cols.map(([label,k])=>node('button',{type:'button',class:'sort-column',onClick:()=>{
                    fpAsc=k===fpSort?!fpAsc:false;fpSort=k;drawFootprints();
                }},label+(k===fpSort?(fpAsc?' ↑':' ↓'):'')));
                const table=reportTable(['房间',...headers],rows.map(r=>{
                    const meta=state.rooms.find(rm=>rm.room===r.room);
                    const anchor=meta?.anchorName||state.anchorHistory?.find(h=>h.room===r.room)?.anchorName||'';
                    const roomBtn=node('button',{type:'button',class:'footprint-room-btn',title:'点击查看该房间单房画像',onClick:()=>{
                        if($('report-room')&&[...$('report-room').options].some(o=>o.value===r.room))$('report-room').value=r.room;
                        $('viewer-scope').value='room';
                        if(x.uid){$('viewer-mode').value='uid';$('viewer-key').value=x.uid;}
                        void queryViewer().catch(fail);
                    }},
                        meta?.pinned?node('span',{class:'room-pin-mark',title:'已置顶'},'⭐'):null,
                        node('span',{class:'footprint-room-name'},anchor||('房间'+r.room)),
                        anchor?node('span',{class:'footprint-room-id'},r.room):null
                    );
                    return [roomBtn,...cols.map(([,k,fmt])=>{
                        const max=Math.max(0,...rows.map(v=>Number(v[k])||0));
                        const v=Number(r[k])||0;
                        const isBest=max>0&&v===max;
                        return node('span',{class:'compare-value'+(isBest?' column-best':'')},fmt(r[k]),analysisMeter(max?v/max:0));
                    })];
                }));
                host.replaceChildren(table,node('small',{class:'muted footprint-hint'},'点击列标题可排序，点击房间名切换该房单房画像，高光框标注各项最高值。'));
            };
            drawFootprints();
            return analysisCard('跨房间足迹 · 共'+x.footprints.length+'个房间',host);
        })():null,
        analysisGrid(distribution('发言时段 · 北京时间',x.hours.map(chats=>({chats})),hourLabels),rankCard('常送礼物 · Top 5',x.giftRank)),
        node('div',{class:'analysis-meta-bar'},node('small',{class:'muted'},note)),
        analysisGrid(rankCard('个人热词 · Top 10',x.wordRank),rankCard('常用表情 · Top 10',x.emojiRank,'emoji')),
        highlightsSection(x));
}

const reportRequests=new Map();
let reportTab='period',compareData=null,sceneChoices=[],sortKey='',ascending=false;
let suggestionTimer,suggestionIndex=-1,viewerMatches=[],pollContent;
const roomComparison=()=>$('compare-mode').value==='rooms';
function reportScope(){
    const room=$('report-room').value;
    if(!room)throw Error('请先选择房间');
    return room;
}
function cancelPanel(id){
    reportRequests.get(id)?.abort();
    reportRequests.delete(id);
    reportsProgress.clear(id);
}
function beginPanel(id){
    cancelPanel(id);
    const controller=new AbortController();
    reportRequests.set(id,controller);
    return controller.signal;
}
function stopReports(){
    clearTimeout(pollContent);clearTimeout(suggestionTimer);
    for(const id of reportRequests.keys())cancelPanel(id);
    reportsProgress.clear();
}
function loading(id,text='正在查询…',pct=null,meta=''){
    $(id).replaceChildren(progressCard(text,pct,meta));
}
async function panelRequest(id,route,draw,label='正在查询分析数据…',onSuccess=null){
    const signal=beginPanel(id);loading(id,label);
    reportsProgress.set(id,label,null,'',signal);
    try{
        const result=await api(route,{signal});
        if(!signal.aborted){
            $(id).replaceChildren(...draw(result));
            onSuccess?.(result);
        }
    }catch(e){if(!signal.aborted)t(id,e.message)}
    finally{reportsProgress.clear(id,signal);}
}
function syncExport(){
 const button=$('export-report');
 const wait=reportTab==='period'&&(!state.periodExport?.retention||!state.periodExport?.wordRank||state.periodExport?.partial);
 button.disabled=!!wait;
 button.textContent=wait?'等待完整报告':'导出';
}
function periodParams(){
    return {period:$('report-period').value,date:$('report-date').value};
}
async function generateReport(){
    const room=reportScope(),params={room,...periodParams(),comparison:$('report-comparison').value||'natural'};
    state.periodExport=null;syncExport();
    const signal=beginPanel('report-result');
    clearTimeout(pollContent);
    for(const id of ['report-result','audience-result','content-result'])$(id).replaceChildren();
    loading('report-result','正在汇总本期和上期…',20,'步骤1/3');
    reportsProgress.set('report-result','正在汇总本期与上期核心指标…',20,'步骤1/3',signal);
    const fetchPart=(part,asOf)=>api(url('/api/period',{...params,part,...(asOf==null?{}:{asOf:String(asOf)})}),{signal});
    let d;
    try{
        d=await fetchPart('summary');
        if(signal.aborted)return;
        $('report-result').replaceChildren(...summaryView(d));state.periodExport={...d};
    }catch(e){reportsProgress.clear('report-result',signal);if(!signal.aborted)t('report-result',e.message);return}
    let staleShown=false,audDone=false,cntDone=false,cntPartial=0;
    const syncProgress=()=>{
        if(signal.aborted)return;
        if(!audDone&&!cntDone)reportsProgress.set('report-result','正在统计新老观众与合并内容榜单…',55,'步骤2/3',signal);
        else if(!audDone)reportsProgress.set('report-result','正在统计新老观众留存与榜单…',82,'步骤3/3',signal);
        else if(!cntDone)reportsProgress.set('report-result','正在合并热词与表情榜单…',82,'步骤3/3',signal);
        else if(cntPartial>0)reportsProgress.set('report-result','后台补算内容榜单中，结果将自动更新…',88,'剩余'+cntPartial+'场',signal);
        else reportsProgress.clear('report-result',signal);
    };
    const notifyStale=()=>{
        if(staleShown)return;
        staleShown=true;
        const bar=node('div',{class:'analysis-refresh-bar'},
            node('span',{class:'muted'},'直播采集中，归档已有新消息 · 当前展示最新分块数据'),
            node('button',{type:'button',class:'subtle',onClick:()=>generateReport().catch(fail)},'刷新本期报告'));
        $('report-result').prepend?.(bar);
    };
    const load=async(part,draw)=>{
        const id=part+'-result';
        try{
            const r=await fetchPart(part,d.asOf);
            if(signal.aborted)return;
            if(r.asOf!=null&&d.asOf!==r.asOf){
                if(part==='audience')audDone=true;else{cntDone=true;cntPartial=0;}
                syncProgress();
                notifyStale();
                return;
            }
            if(d.version!==r.version){notifyStale();state.periodExport=null}
            else if(state.periodExport){
             const data=Object.assign(state.periodExport,r);
             if(data.retention&&data.wordRank&&!data.partial)data.part='full';
         }
            syncExport();
            $(id).replaceChildren(...draw(r));
            if(part==='audience')audDone=true;
            else{cntDone=true;cntPartial=r.partial?(r.pendingScenes||1):0;}
            syncProgress();
            if(r.partial)pollContent=setTimeout(()=>load('content',contentView),2200);
        }catch(e){
            if(part==='audience')audDone=true;else{cntDone=true;cntPartial=0;}
            syncProgress();
            if(!signal.aborted)t(id,e.message);
        }
    };
    loading('audience-result','正在统计新老观众…',55,'步骤2/3');loading('content-result','正在合并内容榜单…',65,'步骤3/3');
    syncProgress();
    await Promise.all([load('audience',audienceView),load('content',contentView)]);
}
function controls(){
    const period=reportTab==='period';
    $('period-controls').hidden=!period&&!(reportTab==='compare'&&roomComparison());
    $('comparison-control').hidden=$('report-go').hidden=!period;
}
const reportTabs=['period','compare','viewer','trend'];
function selectReportTab(tab){
    reportTab=tab;$('export-bar').hidden=tab==='trend';syncExport();
    for(const key of reportTabs){
        const btn=$('tab-'+key);btn.setAttribute('aria-selected',String(tab===key));btn.tabIndex=tab===key?0:-1;
        $(key+'-panel').hidden=tab!==key;
    }
    controls();closeSuggestions();
    if(tab==='period'&&!$('report-result').children.length&&$('report-room').value)void generateReport().catch(fail);
    if(tab==='viewer'&&!$('viewer-result').children.length&&!$('viewer-key').value.trim()){
        $('viewer-result').replaceChildren(emptyGuide('输入昵称或UID查找观众画像','支持单房精确查找，也支持「全部房间」跨房模糊联想与曾用名检索，查看发言时段、消费构成与跨房足迹。',[
            {label:'切换为全库跨房查找',primary:true,run:()=>{$('viewer-scope').value='all';$('viewer-key')?.focus();}},
            {label:'聚焦搜索框',run:()=>$('viewer-key')?.focus()}
        ]));
    }
}
for(const [i,key] of reportTabs.entries()){
    $('tab-'+key).setAttribute('role','tab');
    action('tab-'+key,()=>selectReportTab(key));
    $('tab-'+key).addEventListener('keydown',e=>{
        if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;
        e.preventDefault();
        const index=e.key==='Home'?0:e.key==='End'?3:(i+(e.key==='ArrowLeft'?3:1))%4;
        selectReportTab(reportTabs[index]);$('tab-'+reportTabs[index]).focus();
    });
}
function knownRooms(){return [...new Set([...state.rooms.map(r=>r.room),...state.archiveRooms])]}
function openReports(origin,initialTab='period',preferredRoom=''){
    const known=knownRooms();
    const room=[preferredRoom,origin==='live'?state.room:state.historyRoom,state.room,state.historyRoom,$('report-room').value,...known].find(x=>known.includes(x))||'';
    $('report-room').replaceChildren(...known.map(r=>opt(r,roomLabel(r))));
    $('report-room').value=room;
    $('report-date').value=reportStamp(Date.now());$('report-period').value='month';
    reportTab=initialTab;
    const ready=reportRoomChanged(initialTab==='viewer');
    selectReportTab(initialTab);
    return ready;
}
function choice(value,title,caption,checked=false){
    const input=node('input',{type:'checkbox',autocomplete:'off',value});
    input.checked=checked;input.addEventListener('change',()=>{clearComparison();updateCount()});
    return node('label',{class:'analysis-choice'},input,node('span',{},node('strong',{},title),node('small',{},caption)));
}
function clearComparison(){
    cancelPanel('compare-result');compareData=null;sortKey='';$('compare-result').replaceChildren();
}
async function reportRoomChanged(keepViewer=false){
    stopReports();clearComparison();closeSuggestions();sceneChoices=[];
    cancelPanel('terms-result');$('terms-result').replaceChildren();
    if(!keepViewer){
        viewerReturn=null;viewerExact=null;
        $('viewer-range').value='all';$('viewer-dates').hidden=true;
        $('viewer-from').value='';$('viewer-to').value='';
        syncViewerContext();
        $('viewer-result').replaceChildren();
        $('viewer-key').value='';
    }
    for(const id of ['report-result','audience-result','content-result','compare-list'])$(id).replaceChildren();
    $('scene-filter').value='';
    const room=$('report-room').value;
    if(!room){if(reportTab==='period')t('report-result','当前没有可分析的房间。');return}
    $('compare-rooms').replaceChildren(...knownRooms().map(r=>choice(r,roomLabel(r),'房间'+r,r===room)));
    if(reportTab==='period')void generateReport().catch(fail);
    const signal=beginPanel('scenes');
    reportsProgress.set('scenes','正在读取房间场次列表…',null,'',signal);
    try{
        const d=await api(url('/api/scenes',{room}),{signal});
        if(signal.aborted)return;
        sceneChoices=d.scenes;
        if(typeof tagChoices==='function')void tagChoices(room,signal).catch(fail);
        $('compare-list').replaceChildren(...sceneChoices.map(s=>choice(s.id,s.title||'未记录标题',beijing(s.startedAt)+' · '+(s.endedAt?durationLabel(s.endedAt-s.startedAt):'结束待确定'))));
        filterScenes();updateCount();
    }catch(e){if(!signal.aborted)t('compare-list',e.message)}
    finally{reportsProgress.clear('scenes',signal);}
}
action('report-room',reportRoomChanged,'change');
action('report-go',generateReport);
for(const id of ['report-period','report-date','report-comparison'])action(id,()=>{
    clearComparison();cancelPanel('report-result');clearTimeout(pollContent);
    for(const key of ['report-result','audience-result','content-result'])$(key).replaceChildren();
    if(reportTab==='period')void generateReport().catch(fail);
},'change');
function filterScenes(){
    const needle=$('scene-filter').value.trim().toLowerCase();
    const tag=$('tag-filter').value;
    const ids=new Set((state.tagRows||[]).filter(x=>x.tags.includes(tag)).map(x=>x.sceneId));
    selectAll('#compare-list label').forEach((label,i)=>{
        const s=sceneChoices[i];
        label.hidden=!!tag&&!ids.has(s.id)||![s.id,s.title||'未记录标题',reportStamp(s.startedAt)].join(' ').toLowerCase().includes(needle);
    });
}
function selectedBoxes(){return selectAll((roomComparison()?'#compare-rooms':'#compare-list')+' input:checked')}
function updateCount(){
    const n=selectedBoxes().length,cap=roomComparison()?8:12;
    t('pick-count','已选'+n+' / '+cap+(roomComparison()?' 个房间':' 场')+(n<2?' · 至少选择2项':n>cap?' · 超出上限':''));
    $('compare-go').disabled=n<2||n>cap;
}
function pickScenes(mode){
    let eligible=sceneChoices;
    if(mode==='month')eligible=eligible.filter(s=>reportStamp(s.startedAt).slice(0,7)===reportStamp(Date.now()).slice(0,7));
    const ids=new Set(eligible.slice(0,mode==='recent'?5:mode==='month'?12:0).map(s=>s.id));
    selectAll('#compare-list input').forEach(box=>box.checked=ids.has(box.value));
    clearComparison();updateCount();
    if(mode==='month'&&eligible.length>12)t('pick-count','本月共'+eligible.length+'场，已选最近12场');
}
action('scene-filter',filterScenes,'input');
for(const mode of ['recent','month','none'])action('pick-'+mode,()=>pickScenes(mode));
action('compare-mode',()=>{
    $('scene-picker').hidden=roomComparison();$('room-picker').hidden=!roomComparison();
    controls();clearComparison();updateCount();
},'change');
function overlapMatrix(d){
    const rooms=d.rows.map(r=>r.room);
    const grid=rooms.map((room,i)=>[roomLabel(room),...rooms.map((other,j)=>{
        if(i===j)return node('span',{class:'overlap-diag'},d.rows[i].known+'人');
        const pair=d.pairs.find(p=>p.a===room&&p.b===other||p.a===other&&p.b===room);
        const share=pair.a===room?pair.shareA:pair.shareB;
        const cell=node('div',{class:'overlap-cell'},node('strong',{},pair.count+'人 · '+percent(share)),
            analysisMeter(share),node('small',{},'交并比'+percent(pair.jaccard)));
        if(share>0)cell.style.setProperty('--heat',Math.min(1,Math.max(0.12,share)).toFixed(3));
        return cell;
    })]);
    return analysisCard('共同活跃观众 · 全部交集'+d.intersection+'人',node('p',{class:'muted'},'仅按已知UID统计。百分比以行内房间的发言人数为分母，对角线为该房间人数。'),
        reportTable(['房间',...rooms.map(roomLabel)],grid));
}
function compareView(d){
    compareData=d;
    const cross=!!d.pairs,mode=$('compare-metric').value;
    const columns=mode==='interaction'?
        [['在线峰值','peakOnline'],['高能峰值','peakRank'],['看过峰值','peakWatched'],['互动率','interactionRate',percent],['发言人数','speakers'],['人均弹幕','chatsPerSpeaker'],['付费人数','payers'],['付费转化率','payRate',percent],
         ...(cross?[['场均弹幕','chatsPerScene'],['小时弹幕','chatsPerHour']]:[['每分钟弹幕','chatsPerMin'],['分钟峰值','peakMinChats'],['采集覆盖率','coverageRatio',percent]])]:
        mode==='revenue'?[['归档营收','yuan',money.format],['小时营收','yuanPerHour',money.format],['礼物','gift',money.format],['SC','sc',money.format],
        ['大航海','guard',money.format],['总督','tier1'],['提督','tier2'],['舰长','tier3']]:
        [...(cross?[['开播场次','starts']]:[]),['直播时长','duration',durationLabel],['弹幕','chats'],['发言人数','speakers'],
        ['归档营收','yuan',money.format],...(cross?[['小时弹幕','chatsPerHour']]:[['采集覆盖率','coverageRatio',percent]])];
    const rows=d.rows.map(r=>({...r,...Object.fromEntries([1,2,3].map(i=>['tier'+i,r.guardBreakdown[i].orders]))}));
    if(sortKey)rows.sort((a,b)=>a[sortKey]==null?1:b[sortKey]==null?-1:(ascending?1:-1)*(a[sortKey]-b[sortKey]));
    const headers=columns.map(([label,k])=>node('button',{class:'sort-column',onClick:()=>{
        ascending=k===sortKey?!ascending:false;sortKey=k;$('compare-result').replaceChildren(...compareView(d));
    }},label+(k===sortKey?(ascending?' ↑':' ↓'):'')));
    const table=reportTable([cross?'房间':'开播时间 · 标题',...headers],rows.map(r=>[
        cross?roomLabel(r.room):beijing(r.startedAt)+' · '+(r.title||'未记录标题'),
        ...columns.map(([,k,fmt=metric])=>{
            const max=Math.max(0,...rows.map(v=>v[k]||0)),v=r[k];
            const uncertainCov=k==='coverageRatio'&&r.coverageUncertain;
            const text=uncertainCov?(r.observedCoverageRatio!=null?'未知(≤'+percent(r.observedCoverageRatio)+')':'未知'):v==null?'—':(k==='duration'&&r.estimatedEnd?'约':'')+fmt(v);
            const tip=uncertainCov?('未观测到真实下播，无法确定整场采集覆盖率'+(r.observedCoverageRatio!=null?'（截至停采覆盖'+percent(r.observedCoverageRatio)+(r.minCoverageRatio!=null?'，按校验区间下限'+percent(r.minCoverageRatio):'')+'）':'')):undefined;
            return node('span',{class:'compare-value'+(max>0&&v!=null&&v===max?' column-best':''),title:tip},text,analysisMeter(max&&v!=null?v/max:0));
        })]));
    return [analysisCard(cross?'房间对比':'场次对比',table,node('small',{class:'muted'},'点击列标题排序。发言人数含昵称估计，未确定时长的速率显示为—，下播未知场次的整场覆盖率不参与最高值标注。')),cross?overlapMatrix(d):null].filter(Boolean);
}
action('compare-metric',()=>{sortKey='';if(compareData)$('compare-result').replaceChildren(...compareView(compareData))},'change');
action('compare-go',()=>{
    const ids=selectedBoxes().map(x=>x.value);
    const p=new URLSearchParams({room:reportScope()});ids.forEach(id=>p.append('id',id));
    const label=roomComparison()?'正在对比所选房间的互动、营收与重叠观众…':'正在汇总所选场次的互动与营收对比…';
    return panelRequest('compare-result',roomComparison()?url('/api/compare-rooms',{rooms:ids.join(','),...periodParams()}):'/api/compare?'+p,compareView,label);
});

function closeSuggestions(){
    clearTimeout(suggestionTimer);cancelPanel('suggest');
    suggestionIndex=-1;viewerMatches=[];
    $('viewer-suggestions').hidden=true;
    $('viewer-key').setAttribute('aria-expanded','false');$('viewer-key').removeAttribute('aria-activedescendant');
}
let viewerReturn=null,viewerExact=null;
function syncViewerContext(){
    const box=$('viewer-context');
    if(!viewerReturn){box.hidden=true;return}
    box.hidden=false;
    const custom=$('viewer-range').value==='custom';
    const names={day:'日报',week:'周报',month:'月报',year:'年报'};
    const source=names[viewerReturn.period]||'周期';
    const fd=$('viewer-from').value,td=$('viewer-to').value;
    let message='已切换为全部历史（来自'+source+'榜单）';
    if(custom){
        if(!fd||!td)message='请选择完整的起止日期';
        else if(fd>td)message='结束日期不能早于开始日期';
        else if(viewerExact){
            const end=viewerExact.to<viewerReturn.to?beijing(viewerExact.to-1):td;
            message='已按'+source+'范围（'+fd+'至'+end+'）筛选';
        }else message='自定义范围（'+fd+'至'+td+'）';
    }
    t('viewer-context-text',message);
    $('viewer-all-time').hidden=!custom;
}
function showViewer(person,origin=null,preferredScope=null){
    if(origin){
        viewerReturn={...origin,scrollY:typeof window!=='undefined'?window.scrollY:0};
        const fd=reportStamp(origin.from),td=reportStamp(origin.to-1);
        $('viewer-range').value='custom';
        $('viewer-dates').hidden=false;
        $('viewer-from').value=fd;$('viewer-to').value=td;
        viewerExact={from:origin.from,to:origin.effectiveTo||origin.to,fromDate:fd,toDate:td};
    }
    selectReportTab('viewer');
    syncViewerContext();
    const wantScope=preferredScope||(origin?'room':($('viewer-scope').value||'room'));
    if(!person.uid&&person.room&&$('report-room')&&[...$('report-room').options].some(o=>o.value===person.room)){
        $('report-room').value=person.room;
    }
    $('viewer-mode').value=person.uid?'uid':'name';
    $('viewer-key').value=person.uid||person.user;
    $('viewer-scope').value=person.uid?wantScope:'room';
    void queryViewer().catch(fail);
}
async function openViewerProfile({uid='',user='',room='',scope='room'}={}){
    if(state.tab!=='reports')chooseTab('reports',{reportTab:'viewer',room});
    else {
        const known=knownRooms();
        if(room&&known.includes(room)&&$('report-room')&&[...$('report-room').options].some(o=>o.value===room))$('report-room').value=room;
        selectReportTab('viewer');
    }
    viewerReturn=null;viewerExact=null;
    $('viewer-range').value='all';$('viewer-dates').hidden=true;
    syncViewerContext();
    const useUid=Boolean(uid&&/^[1-9]\d{0,23}$/.test(String(uid)));
    $('viewer-mode').value=useUid?'uid':'name';
    $('viewer-key').value=useUid?String(uid):String(user||'');
    $('viewer-scope').value=scope==='all'?'all':'room';
    if($('viewer-key').value.trim())await queryViewer();
}
function viewerRangeParams(){
    if($('viewer-range').value!=='custom')return {};
    const fd=$('viewer-from').value,td=$('viewer-to').value;
    if(!fd||!td)throw Error('请选择完整的起止日期');
    if(viewerExact&&viewerExact.fromDate===fd&&viewerExact.toDate===td)return {from:String(viewerExact.from),to:String(viewerExact.to)};
    const from=Date.parse(fd+'T00:00:00Z')-28800000,to=Date.parse(td+'T00:00:00Z')-28800000+86400000;
    if(!Number.isFinite(from)||!Number.isFinite(to)||from>=to)throw Error('结束日期不能早于开始日期');
    return {from:String(from),to:String(to)};
}
function renderViewerCandidates(items,query,bounds){
    if(!items.length)return [blank('全库未找到与「'+query+'」匹配的观众记录。')];
    return [analysisCard('跨房间匹配候选 · 共'+items.length+'位',
        node('p',{class:'muted'},'按UID自动合并跨房足迹；无UID的早期记录按单房独立列出，不会误合并不同观众。点击任意候选项查看完整画像。'),
        node('div',{class:'viewer-candidates'},...items.map(item=>{
            const roomTags=(item.rooms||[]).slice(0,4).map(r=>node('span',{class:'meta-chip'},roomLabel(r)));
            if((item.roomCount||0)>4)roomTags.push(node('span',{class:'meta-chip'},'+'+(item.roomCount-4)+'房'));
            return node('button',{type:'button',class:'viewer-cand-card',onClick:()=>{
                if(item.uid){
                    $('viewer-mode').value='uid';
                    $('viewer-key').value=item.uid;
                    $('viewer-scope').value='all';
                    void queryViewer().catch(fail);
                }else{
                    if(item.room&&$('report-room')&&[...$('report-room').options].some(o=>o.value===item.room))$('report-room').value=item.room;
                    $('viewer-mode').value='name';
                    $('viewer-key').value=item.user;
                    $('viewer-scope').value='room';
                    void queryViewer().catch(fail);
                }
            }},
                node('div',{class:'viewer-cand-head'},
                    node('strong',{},item.user||'未知用户'),
                    node('span',{class:'viewer-cand-id'},item.uid?'UID '+item.uid:'仅单房昵称 · '+roomLabel(item.room||'')),
                    node('span',{class:'viewer-cand-chats'},formatter.format(item.chats||0)+'条弹幕')
                ),
                node('div',{class:'viewer-cand-meta'},
                    ...roomTags,
                    item.last?node('small',{class:'muted'},'最近活跃 '+beijing(item.last)):null
                )
            );
        }))
    )];
}
function queryViewer(){
    closeSuggestions();
    state.viewerExport=null;
    const key=$('viewer-key').value.trim();
    if(!key)throw Error('请输入UID或完整昵称');
    const mode=$('viewer-mode').value,scope=$('viewer-scope').value||'room';
    const range=viewerRangeParams();
    cancelPanel('viewer-result');$('viewer-result').replaceChildren();
    const isNumericUid=/^[1-9]\d{0,23}$/.test(key);
    if(scope==='all'&&(mode==='name'||!isNumericUid)){
        return panelRequest('viewer-result',url('/api/viewer-suggest',{scope:'all',q:key,limit:'30'}),d=>{
            const items=d.items||[];
            const uidMatches=items.filter(x=>x.uid);
            const exactUid=items.length===1?items[0]:(uidMatches.length===1&&items.length===1?uidMatches[0]:null);
            if(exactUid){
                setTimeout(()=>{
                    if(exactUid.uid){
                        $('viewer-mode').value='uid';$('viewer-key').value=exactUid.uid;$('viewer-scope').value='all';
                    }else{
                        if(exactUid.room&&$('report-room')&&[...$('report-room').options].some(o=>o.value===exactUid.room))$('report-room').value=exactUid.room;
                        $('viewer-mode').value='name';$('viewer-key').value=exactUid.user;$('viewer-scope').value='room';
                    }
                    void queryViewer().catch(fail);
                },0);
                return [progressCard('已定位唯一匹配观众，正在载入画像…')];
            }
            return renderViewerCandidates(items,key,range.from?{from:Number(range.from),to:Number(range.to)}:null);
        },'正在全库跨房间检索匹配观众…');
    }
    const targetRoom=scope==='all'?($('report-room').value||''):reportScope();
    return panelRequest('viewer-result',url('/api/viewer',{room:targetRoom,scope,[mode]:key,...range}),d=>{
        const bounds=d.from!=null?{from:d.from,to:d.to}:null;
        if(!d.people.length)return [blank(bounds?'所选时间范围内未找到已归场记录。':'未找到已归场记录。')];
        if(d.matchedOnly&&d.people.length>1)return [analysisCard('同名匹配 · 分开显示',...d.people.map(x=>{
            const item=node('details',{},node('summary',{},x.user+' · '+(x.uid?'UID '+x.uid:'同场昵称 · '+beijing(x.first))+' · '+x.chats+'条'));
            item.addEventListener('toggle',()=>{if(item.open&&item.childElementCount===1)item.append(viewerCard(x,true,bounds))});
            return item;
        }))];
        return d.people.map(x=>viewerCard(x,d.matchedOnly,bounds));
    },scope==='all'?'正在检索跨房间观众画像与足迹…':'正在检索观众画像、发言时段与消费记录…',d=>{if(Array.isArray(d?.people))state.viewerExport=d;});
}
action('viewer-go',queryViewer);
action('viewer-scope',()=>{
    closeSuggestions();
    if($('viewer-key').value.trim())return queryViewer();
},'change');
action('viewer-mode',()=>{
    closeSuggestions();cancelPanel('viewer-result');$('viewer-result').replaceChildren();
},'change');
action('viewer-range',()=>{
    const custom=$('viewer-range').value==='custom';
    $('viewer-dates').hidden=!custom;
    if(!custom)viewerExact=null;
    else if(!$('viewer-from').value||!$('viewer-to').value){
        const today=reportStamp(Date.now());
        $('viewer-from').value=today.slice(0,8)+'01';$('viewer-to').value=today;
    }
    syncViewerContext();
    if($('viewer-key').value.trim())return queryViewer();
},'change');
for(const id of ['viewer-from','viewer-to'])action(id,()=>{
    viewerExact=null;
    syncViewerContext();
    if($('viewer-range').value!=='custom')return;
    cancelPanel('viewer-result');$('viewer-result').replaceChildren();
    const fd=$('viewer-from').value,td=$('viewer-to').value;
    if(!fd||!td||fd>td){
        t('viewer-result',!fd||!td?'请选择完整的起止日期':'结束日期不能早于开始日期');
        return;
    }
    if($('viewer-key').value.trim())return queryViewer();
},'change');
action('viewer-back',()=>{
    const y=viewerReturn?.scrollY||0;
    viewerReturn=null;syncViewerContext();
    selectReportTab('period');
    if(typeof window!=='undefined'&&typeof requestAnimationFrame==='function')requestAnimationFrame(()=>window.scrollTo({top:y,behavior:'smooth'}));
});
action('viewer-all-time',()=>{
    $('viewer-range').value='all';$('viewer-dates').hidden=true;viewerExact=null;
    syncViewerContext();
    if($('viewer-key').value.trim())return queryViewer();
});
function searchViewer(e){
    cancelPanel('viewer-result');$('viewer-result').replaceChildren();
    closeSuggestions();
    const q=$('viewer-key').value.trim(),scope=$('viewer-scope').value||'room',room=$('report-room').value;
    if(!q||(scope==='room'&&!room)||e?.isComposing)return;
    suggestionTimer=setTimeout(async()=>{
        const signal=beginPanel('suggest');
        try{
            const d=await api(url('/api/viewer-suggest',{scope,...(scope==='room'?{room}:{}),q}),{signal});
            if(signal.aborted||!d.items.length)return;
            viewerMatches=d.items;
            $('viewer-suggestions').replaceChildren(...viewerMatches.map((x,i)=>{
                const roomNote=scope==='all'?(x.uid?(x.roomCount>1?x.roomCount+'房 · ':'1房 · '):'单房('+roomLabel(x.room||'')+') · '):'';
                return node('button',{id:'suggest-'+i,role:'option',
                    tabindex:'-1','aria-selected':'false',onClick:()=>showViewer(x,null,scope)},
                    x.user+' · '+(x.uid?'UID '+x.uid:'仅昵称')+' · '+roomNote+x.chats+'条');
            }));
            $('viewer-suggestions').hidden=false;$('viewer-key').setAttribute('aria-expanded','true');
        }catch(err){if(!signal.aborted)fail(err)}
    },250);
}
$('viewer-key').addEventListener('input',searchViewer);
$('viewer-key').addEventListener('compositionend',()=>searchViewer());
$('viewer-suggestions').addEventListener('mousedown',e=>e.preventDefault());
$('viewer-key').addEventListener('blur',closeSuggestions);
$('viewer-key').addEventListener('keydown',e=>{
    if(e.isComposing)return;
    if(e.key==='Escape')closeSuggestions();
    if(e.key==='Enter'){
        e.preventDefault();
        if(suggestionIndex>=0)showViewer(viewerMatches[suggestionIndex]);else void queryViewer().catch(fail);
    }
    if(!viewerMatches.length||!['ArrowUp','ArrowDown'].includes(e.key))return;
    e.preventDefault();
    suggestionIndex=(suggestionIndex+(e.key==='ArrowUp'?(suggestionIndex<0?0:-1):1)+viewerMatches.length)%viewerMatches.length;
    [...$('viewer-suggestions').children].forEach((btn,i)=>btn.setAttribute('aria-selected',String(i===suggestionIndex)));
    const btn=$('viewer-suggestions').children[suggestionIndex];
    btn.scrollIntoView({block:'nearest'});$('viewer-key').setAttribute('aria-activedescendant',btn.id);
});
let termTimer,termSuggestItems=[];
function setupGlassCombo(inputId,menuId,getItems,onPick,{multi=false}={}){
 const input=$(inputId),menu=$(menuId);
 if(!input||!menu)return {refresh(){},close(){}};
 let active=-1,visible=[];
 const close=()=>{menu.hidden=true;active=-1;input.setAttribute('aria-expanded','false')};
 const currentTerm=()=>{
  const v=input.value;
  if(!multi)return v.trim().toLowerCase();
  const parts=v.split(/[,，]/);
  return (parts.at(-1)||'').trim().toLowerCase();
 };
 const applyPick=value=>{
  if(multi){
   const parts=input.value.split(/[,，]/);
   parts[parts.length-1]=value;
   input.value=parts.map(x=>x.trim()).filter(Boolean).join('，');
  }else onPick(value);
  close();
 };
 const render=()=>{
  const q=currentTerm(),all=getItems()||[];
  visible=all.filter(x=>!q||String(x.label).toLowerCase().includes(q)).slice(0,25);
  active=-1;
  if(!visible.length){close();return}
  menu.replaceChildren(...visible.map((item,i)=>node('button',{type:'button',role:'option','aria-selected':'false',
   onPointerDown:e=>{e.preventDefault();applyPick(item.value)},
   onClick:()=>applyPick(item.value)},
   node('span',{},item.label),item.count!=null?node('small',{},formatter.format(item.count)+'次'):null)));
  menu.hidden=false;input.setAttribute('aria-expanded','true');
 };
 input.addEventListener('focus',render);
 input.addEventListener('input',render);
 input.addEventListener('keydown',e=>{
  if(e.key==='Escape'){close();return}
  if(menu.hidden||!visible.length)return;
  if(e.key==='ArrowDown'||e.key==='ArrowUp'){
   e.preventDefault();
   active=(active+(e.key==='ArrowUp'?(active<=0?visible.length-1:-1):1))%visible.length;
   [...menu.children].forEach((b,i)=>b.setAttribute('aria-selected',String(i===active)));
   menu.children[active]?.scrollIntoView({block:'nearest'});
  }else if(e.key==='Enter'&&active>=0&&visible[active]){
   e.preventDefault();applyPick(visible[active].value);
  }
 });
 input.addEventListener('blur',()=>setTimeout(()=>{if(typeof document==='undefined'||!menu.contains(document.activeElement))close()},120));
 if(typeof document!=='undefined')document.addEventListener('pointerdown',e=>{if(!input.contains(e.target)&&!menu.contains(e.target))close()});
 return {refresh:()=>{if(typeof document!=='undefined'&&document.activeElement===input)render()},close};
}
const termCombo=setupGlassCombo('terms','term-options',()=>termSuggestItems,()=>{},{multi:true});
let tagSuggestItems=[];
const tagCombo=setupGlassCombo('tag-pick','tag-options',()=>tagSuggestItems,val=>{
 $('tags').value+=($('tags').value?'，':'')+val;$('tag-pick').value='';
});
function termJump(kind,r){
 const emoji=kind==='emoji';
 $('terms-type').value=emoji?'emoji':'word';
 $('terms').value=emoji?r.name||r.key:r.word;
 if(state.tab!=='reports')chooseTab('reports');
 selectReportTab('trend');void showTrend().catch(fail);
}
async function suggestTerms(){
 const room=$('report-room').value,type=$('terms-type').value;
 if(!room)return;
 const d=await api(url('/api/term-suggest',{room}));
 if(room!==$('report-room').value||type!==$('terms-type').value)return;
 const list=type==='emoji'?d.emojiRank:d.wordRank;
 termSuggestItems=list.map(x=>({value:x.word||x.name,label:x.word||x.name,count:x.count}));
 termCombo.refresh();
}
async function showTrend(){
 clearTimeout(termTimer);termCombo.close();
 const room=reportScope(),signal=beginPanel('terms-result'),box=$('terms-result');
 const kind=$('terms-type').value;
 const typeLabel=kind==='text'?'正在按弹幕原文检索词频趋势…':kind==='emoji'?'正在统计表情历史趋势…':'正在统计热词历史趋势…';
 loading('terms-result',typeLabel);
 reportsProgress.set('terms-result',typeLabel,null,'',signal);
 const range={};
 if($('terms-from').value)range.from=Date.parse($('terms-from').value+'T00:00:00+08:00');
 if($('terms-to').value)range.to=Date.parse($('terms-to').value+'T00:00:00+08:00')+86400000;
 const params={...range,room,type:kind,q:$('terms').value,granularity:$('terms-unit').value};
 let d;
 try{d=await api(url('/api/term-trend',params),{signal})}catch(e){reportsProgress.clear('terms-result',signal);if(!signal.aborted)t('terms-result',e.message);return}
 if(signal.aborted||room!==$('report-room').value){reportsProgress.clear('terms-result',signal);return}
 const mode=$('terms-mode').value;
 const fallbackColors=['#ee5982','#387cdc','#08a68a','#a376de','#dc8419'];
 const styles=typeof getComputedStyle==='function'&&typeof document!=='undefined'?getComputedStyle(document.documentElement):null;
 const colors=fallbackColors.map((fb,i)=>styles?.getPropertyValue('--chart-'+(i+1))?.trim()||fb);
 const W=840,H=282,padL=64,padR=24,padT=32,padB=44,pw=W-padL-padR,ph=H-padT-padB;
 const unitNames={scene:'场次日期',day:'日期',week:'周起始日',month:'月份'};
 const svg=svgEl('svg',{class:'trend-svg',viewBox:`0 0 ${W} ${H}`,'aria-label':'词频趋势'});
 const peak=d.series.reduce((max,s)=>s.points.reduce((m,b)=>Math.max(m,b[mode]||0),max),1);
 const detail=node('p',{class:'muted'},'点击曲线节点查看场次 · 按场次开始时间归组'+(d.type==='text'?' · 原文匹配('+(d.searchEngine==='fts5'?'FTS5索引':'顺序扫描')+')':''));
 const go=x=>{
  if(x.q){locateScene(room,x.id,x.q);return}
  locateScene(room,x.id);state.rank=x.rank;state.rankBounds=[];$('clear-rank').hidden=false;
 };
 svg.append(svgEl('text',{class:'chart-unit',x:padL,y:15},mode==='perMille'?'纵轴：弹幕占比（‰）':'纵轴：出现次数（次）'));
 svg.append(svgEl('text',{class:'chart-unit',x:W-padR,y:H-6,'text-anchor':'end'},'横轴：'+(unitNames[params.granularity]||'时间')));
 for(let i=0;i<=4;i++){
  const y=padT+ph*(1-i/4);
  svg.append(svgEl('line',{class:'chart-grid',x1:padL,x2:W-padR,y1:y.toFixed(1),y2:y.toFixed(1)}),svgEl('text',{class:'chart-axis',x:padL-8,y:(y+4).toFixed(1),'text-anchor':'end'},metric(peak*i/4)));
 }
 svg.append(svgEl('line',{class:'chart-axis-line',x1:padL,y1:padT,x2:padL,y2:padT+ph}));
 svg.append(svgEl('line',{class:'chart-axis-line',x1:padL,y1:padT+ph,x2:W-padR,y2:padT+ph}));
 const cards=d.series.map((s,i)=>{
  const seriesColor=colors[i%colors.length];
  const xy=s.points.map((b,j)=>[padL+j*pw/Math.max(1,s.points.length-1),padT+ph-(b[mode]||0)/peak*ph]);
  svg.append(svgEl('polyline',{fill:'none',stroke:seriesColor,'stroke-width':2.6,'stroke-linecap':'round','stroke-linejoin':'round',points:xy.map(a=>a.join(',')).join(' ')}));
  s.points.forEach((b,j)=>{
   const [cx,cy]=xy[j],label=params.granularity==='scene'?reportStamp(b.scene.at):b.label;
   const isLast=j===s.points.length-1,lastCx=xy.at(-1)[0];
   if(!i&&(isLast||(j%Math.ceil(s.points.length/7)===0&&lastCx-cx>=64)))svg.append(svgEl('text',{class:'chart-axis',x:cx.toFixed(1),y:(padT+ph+16).toFixed(1),'text-anchor':j===0?'start':isLast?'end':'middle'},label));
   const dot=svgEl('circle',{cx:cx.toFixed(1),cy:cy.toFixed(1),r:4,fill:seriesColor,stroke:'var(--surface-solid)','stroke-width':1.6,tabindex:0,role:'button','aria-label':label+' '+s.term+' '+b.count});
   const show=()=>detail.textContent=label+' · '+s.term+' · '+b.count+'次 · '+metric(b.perMille)+'‰';
   dot.addEventListener('mouseenter',show);dot.addEventListener('focus',show);
   dot.addEventListener('click',()=>go(b.scene));dot.addEventListener('keydown',e=>{if(e.key==='Enter')go(b.scene)});
   svg.append(dot);
  });
  const fallback=params.type==='word'&&!s.total?node('button',{type:'button',class:'subtle trend-fallback-btn',onClick:()=>{$('terms-type').value='text';void showTrend().catch(fail)}},'未收录为独立分词 · 按弹幕原文重新检索'):null;
  const card=node('section',{class:'glass analysis-card term-summary-card'},
    node('div',{class:'term-summary-head'},
      node('span',{class:'term-summary-title'},node('span',{class:'term-color-dot'}),s.term),
      node('span',{class:'term-total-pill'},'共'+metric(s.total)+'次')
    ),
    s.first||s.peak?node('div',{class:'term-summary-actions'},
      s.first?node('button',{type:'button',class:'subtle term-jump-btn',onClick:()=>go(s.first)},'首次 · '+beijing(s.first.at)):null,
      s.peak?node('button',{type:'button',class:'subtle term-jump-btn',onClick:()=>go(s.peak)},'峰值'+metric(s.peak.count)+'次 · '+beijing(s.peak.at)):null
    ):blank('没有记录'),
    fallback
  );
  card.style?.setProperty?.('--series-color',seriesColor);
  return card;
 });
 box.replaceChildren(svg,detail,analysisGrid(...cards));
 if(d.pending){
  reportsProgress.set('terms-result','后台补算词频趋势中，曲线将自动刷新…',null,'剩余'+d.pending+'场',signal);
  box.prepend?.(progressCard('后台补算词频趋势中，曲线将自动刷新…',null,'剩余'+d.pending+'场'));
  termTimer=setTimeout(()=>{if(state.tab==='reports'&&reportTab==='trend')void showTrend().catch(fail)},1800);
 }else reportsProgress.clear('terms-result',signal);
}
action('terms-go',showTrend);action('terms-mode',showTrend,'change');action('terms-unit',showTrend,'change');
action('terms',suggestTerms,'focus');action('terms-type',()=>{void suggestTerms().catch(fail);if($('terms').value.trim())void showTrend().catch(fail)},'change');
for(const id of ['medal','level','history-guard','regex','emoji-only','collapse-repeat'])action(id,()=>loadArchive(),'change');
async function indexStatus(){
 if(!state.local||state.tab!=='settings'||document.hidden)return;
 const d=await api('/api/search-index');
 const label={idle:'未构建',unsupported:'环境不支持trigram',building:d.running?'构建中':'等待续建',ready:'可用',invalid:'状态异常，需重建'}[d.state]||'未知';
 const tone=d.state==='ready'?'ok':(d.state==='invalid'||d.state==='unsupported'||d.error)?'warn':'info';
 $('index-info').replaceChildren(...[
  node('span',{class:'status-pill '+tone},'FTS5 · '+label),
  node('span',{class:'meta-chip'},'已覆盖'+formatter.format(d.covered||0)+'条'),
  node('span',{class:'meta-chip'},(d.percent||0)+'%'),
  d.error?node('span',{class:'meta-chip warn'},d.error):null
 ].filter(Boolean));
 $('index-start').disabled=d.running||d.state==='unsupported';t('index-start',d.state==='building'?'继续构建':(d.state==='ready'||d.state==='invalid')?'重建索引':'构建全文索引');
}
action('index-start',async()=>{await api('/api/search-index',{method:'POST',body:{}});await indexStatus()});
function chooseTab(tab, opts = {}) {
    const origin=state.tab;state.tab = tab;
    if(tab==='reports')void openReports(origin,opts.reportTab||'period',opts.room||'').catch(fail);else stopReports();
    if(tab!=='history')stopHistory();
    if(tab!=='live'){cancelLive();wallController?.abort();wallController=null;}
    clearTimeout(archiveTimer);
    if(tab==='settings'&&state.local){
        void indexStatus().catch(fail);void health().catch(fail);void archivePanel();void storagePanel().catch(fail);
        if(!state.preview){
            void refreshVersionStatus().catch(fail);
            void api('/api/export-prefs').then(p=>{state.exportPrefs=p;renderExportSettings();}).catch(fail);
            void api('/api/splash').then(s=>{state.splash=s;renderSplashSettings();}).catch(fail);
            void api('/api/notifications').then(n=>{state.notifications=n;renderNotifySettings();}).catch(fail);
            void api('/api/desktop-prefs').then(d=>{state.desktopPrefs=d;renderDesktopPrefs();}).catch(fail);
        }
    }
    for (const name of Object.keys(tabs)) $(name).hidden = name !== tab;
    for (const button of selectAll('.nav')) {
        const active = button.dataset.tab === tab;
        button.classList.toggle('active', active);
        if (active) button.setAttribute('aria-current', 'page');
        else button.removeAttribute('aria-current');
    }
    t('page-title', tabs[tab][0]); t('page-info', tabs[tab][1]);
    if (tab === 'history') {
        if (!state.historyRoom && !opts.crossRoom) {
            const pick = [state.room, state.rooms.find(r => r.live)?.room, state.rooms[0]?.room, state.archiveRooms[0]].find(Boolean) || '';
            if (pick) { state.historyRoom = pick; $('history-room').value = pick; }
        }
        void loadScenes(true).catch(fail);
    } else scheduleRefresh(0);
}
let timer;
function historyViewingEnded() {
    if (!state.scene || state.scene === 'unassigned') return false;
    const sc = (state.historyScenes || []).find(s => s.id === state.scene);
    return Boolean(sc && sc.endedAt > 0);
}
function messageMatchesScope(message, targetRoom, targetScene = '') {
    const rooms = Array.isArray(message?.rooms) ? message.rooms : [];
    const scenes = Array.isArray(message?.scenes) ? message.scenes : [];
    if (rooms.length && targetRoom && !rooms.includes(targetRoom)) return false;
    if (scenes.length && targetScene && !scenes.includes('*') && !scenes.includes(targetScene)) return false;
    return true;
}
function scheduleRefresh(delay = 900, forceEnded = false) {
    if (state.tab === 'history') {
        if (historyViewingEnded() && !forceEnded) return;
        delay = Math.max(delay, forceEnded ? 1200 : 5000);
    }
    if (timer) return;
    timer = setTimeout(() => {
        timer = null;
        if (state.tab === 'live') void refreshLive().catch(fail);
        else if (state.tab === 'history' && (forceEnded || !historyViewingEnded())) void refreshHistory(false).catch(fail);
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
            t('sync-state', state.lastSync ? '本地服务 · 浏览器脚本近期已同步' : '本地服务已连接');
        };
        socket.onmessage = event => {
            const message = JSON.parse(event.data);
            if (message.type === 'rooms' || message.type === 'archive') void refreshRooms().catch(fail);
            if (message.type === 'archive') {
                t('sync-state', '本地服务 · 归档已更新');
                if (messageMatchesScope(message, state.historyRoom, state.scene)) {
                    binContextCache.clear();
                }
                if (state.tab === 'history' && messageMatchesScope(message, state.historyRoom, state.scene)) {
                    const directEndedHit = historyViewingEnded() && Array.isArray(message.scenes) && message.scenes.includes(state.scene);
                    scheduleRefresh(directEndedHit ? 1200 : 5000, directEndedHit);
                }
            }
            if(message.type==='deletions'){livePages.clear();binContextCache.clear();void refreshDeletionViews().catch(fail);}
            if(message.type==='autostart'&&state.local)void refreshAutostart().catch(fail);
            if(message.type==='account'&&state.local)void api('/api/account').then(value=>{state.account=value;showAccount();}).catch(fail);
            if (message.type === 'events') {
                if (state.tab === 'live' && messageMatchesScope(message, state.room)) scheduleRefresh();
                else if (state.tab === 'history' && messageMatchesScope(message, state.historyRoom, state.scene)) {
                    binContextCache.clear();
                    const directEndedHit = historyViewingEnded() && Array.isArray(message.scenes) && message.scenes.includes(state.scene);
                    scheduleRefresh(directEndedHit ? 1200 : 5000, directEndedHit);
                }
            }
            if (message.type === 'config') {
                binContextCache.clear();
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
setInterval(()=>indexStatus().catch(fail),3000);
action('export-report',async()=>{
 const data=reportTab==='period'?state.periodExport:reportTab==='viewer'?state.viewerExport:compareData;
 const scopeOk=reportTab==='viewer'&&data?.scope==='all'?true:(!data?.room||data.room===reportScope());
 if(!data||!scopeOk||!$(reportTab==='period'?'report-result':reportTab+'-result').children.length||reportTab==='period'&&(!data.retention||!data.wordRank||data.partial))throw Error('请先完成查询，数据发生变化时请重新生成');
 if(reportTab==='viewer'&&!Array.isArray(data.people))throw Error('当前为搜索候选列表，请先选择具体观众后再导出画像');
 const kind=reportTab,room=data.scope==='all'?'跨房':reportScope(),fmt=$('export-format').value,privacy=getExportPrivacy(),hideFreeText=getExportHideText();
 const {model,png,markdown}=await import('./export.mjs'),m=model(kind,room,data,{privacy,hideFreeText});
 const tag=privacy==='full'?'脱敏':room;
 await saveBlob(()=>fmt==='png'?png(m):new Blob([fmt==='md'?markdown(m):JSON.stringify(m,null,2)],{type:fmt==='md'?'text/markdown;charset=utf-8':'application/json'}),'B站-'+kind+'-'+tag+(privacy!=='off'?'-脱敏':'')+'.'+fmt,fmt);
});
let wallBusy=false,wallController=null;
async function refreshWall(){
 const show=$('wall-mode').value==='wall';
 $('wall-host').hidden=!show;
 for(let e=$('live-scope');e;e=e.nextElementSibling)e.classList.toggle('wall-away',show);
 if(!show){wallController?.abort();wallController=null;return;}
 if(wallBusy||state.tab!=='live'||document.hidden)return;
 wallBusy=true;
 const controller=wallController=new AbortController();
 try{
  const {rooms}=await api('/api/live-wall',{signal:controller.signal}),key=$('wall-sort').value,groupFilter=$('wall-group')?.value||'';
  if(controller.signal.aborted||state.tab!=='live'||$('wall-mode').value!=='wall')return;
  const cards=rooms.filter(r=>{
    if($('wall-only').checked&&!r.live)return false;
    if(!groupFilter)return true;
    const g=String(r.groupName||'').trim();
    return groupFilter==='__ungrouped__'?!g:g===groupFilter;
  }).sort((a,b)=>Number(!!b.live)-Number(!!a.live)||Number(!!b.pinned)-Number(!!a.pinned)||(b[key]||0)-(a[key]||0)).map(r=>{
    const m=r.metrics||{};
    const fmtNum=v=>v==null?'—':formatter.format(v);
    const name=r.anchorName||r.room;
    const coverBox=node('div',{class:'wall-cover'});
    const fallback=node('span',{class:'wall-cover-fallback'},name.slice(0,8));
    if(r.cover){
     const img=node('img',{src:r.cover,alt:name+'直播间封面',loading:'lazy',referrerPolicy:'no-referrer'});
     img.addEventListener('error',()=>img.replaceWith(fallback));
     coverBox.append(img);
    }else coverBox.append(fallback);
    coverBox.append(node('span',{class:'wall-status-pill'+(r.live?' live':'')},r.live?'● 直播中':'○ '+(r.phase||'未开播')));
    const showRank=m.onlineRank!=null&&m.onlineRank!==m.online;
    const body=node('div',{class:'wall-body'},
     node('div',{class:'wall-head'},r.pinned?node('span',{class:'room-pin-mark',title:'已置顶'},'⭐'):null,node('strong',{class:'wall-anchor'},name),r.groupName?node('span',{class:'wall-group-tag'},r.groupName):null,node('span',{class:'wall-room-id'},r.room)),
     node('div',{class:'wall-title'},r.title||'暂无直播标题'),
     r.live?node('div',{class:'wall-chips'},
      node('span',{class:'wall-chip'},'已播'+durationLabel(Date.now()-r.startedAt)),
      node('span',{class:'wall-chip',title:m.online==null?'未收到实时在线人数':m.online===m.onlineRank?'实时在线人数与高能人数相同':'实时在线人数'},'在线'+fmtNum(m.online)),
      showRank?node('span',{class:'wall-chip',title:'B站高能用户榜人数'},'高能'+fmtNum(m.onlineRank)):null,
      node('span',{class:'wall-chip muted'},'看过'+fmtNum(m.watched)),
      node('span',{class:'wall-chip muted'},'赞'+fmtNum(m.likeCount))
     ):null
    );
    const side=r.live?node('div',{class:'wall-side'},
     node('div',{class:'wall-kpis'},
      node('div',{class:'wall-kpi'},
       node('small',{},'弹幕速率'),
       node('strong',{class:'wall-kpi-blue'},fmtNum(r.minute||0),node('em',{},'条/分')),
       node('span',{class:'wall-kpi-sub'},'5分均'+metric(r.five||0))
      ),
      node('div',{class:'wall-kpi'},
       node('small',{},'本场弹幕'),
       node('strong',{},fmtNum(r.chats||0),node('em',{},'条'))
      ),
      node('div',{class:'wall-kpi'},
       node('small',{},'本场营收'),
       node('strong',{class:'wall-kpi-pink'},money.format(r.yuan||0))
      )
     ),
     (r.recent||[]).length?node('div',{class:'wall-events'},
      ...(r.recent||[]).map(x=>{
       const isSc=x.kind==='sc';
       const tag=isSc?'SC':(x.text||'大航海');
       const desc=isSc?(x.user+'：'+(x.text||'')):(x.user+'开通'+(x.text||'大航海'));
       return node('div',{class:'wall-event '+(isSc?'is-sc':'is-guard'),title:desc+'（'+money.format(x.price)+'）'},
        node('span',{class:'wall-event-tag'},tag),
        node('span',{class:'wall-event-text'},desc),
        node('b',{class:'wall-event-price'},money.format(x.price))
       );
      })
     ):null
    ):node('div',{class:'wall-side offline'},node('span',{class:'wall-chip muted'},r.phase||'未开播'));
    return node('button',{type:'button',class:'glass wall-card'+(r.live?' is-live':''),onClick:()=>{
     state.room=r.room;state.paused=false;$('wall-mode').value='detail';t('pause','暂停刷新');renderRooms();void refreshWall();void refreshLive(true).catch(fail);
    }},coverBox,body,side);
  });
  $('wall-grid').replaceChildren(...(cards.length?cards:[emptyGuide(
   rooms.length?'当前筛选下暂无符合条件的房间':'还没有添加监测房间',
   rooms.length?'可取消「仅看开播中」或切回「全部分组」查看所有监测房间。':'在左侧输入B站直播间号，即可同时监控多个房间的开播状态、弹幕速率与营收。',
   rooms.length
    ?[{label:'显示全部监测房间',primary:true,run:()=>{$('wall-only').checked=false;if($('wall-group'))$('wall-group').value='';void refreshWall();}}]
    :[{label:'添加首个监测房间',primary:true,run:()=>$('room-form')?.elements?.room?.focus()}]
  )]));
 }catch(e){if(!controller.signal.aborted&&e?.name!=='AbortError')throw e;}
 finally{if(wallController===controller)wallController=null;wallBusy=false}
}
for(const id of ['wall-sort','wall-only','wall-mode'])action(id,async()=>{await refreshWall();if(id==='wall-mode')await refreshLive(true)},'change');
setInterval(()=>{if(state.tab==='live'&&$('wall-mode').value==='wall')void refreshWall().catch(fail)},5000);
const metaPath=(name,room=state.historyRoom,scene=state.scene)=>url('/api/'+name,{room,scene});
let noteKey='',editing;
async function notebook(room,scene,d){
 const key=metaPath('scene-meta',room,scene);
 const editable=state.local&&!state.preview;
 $('bookmark-add').hidden=$('meta-save').hidden=$('tag-pick').hidden=!editable;
 $('scene-note').readOnly=$('tags').readOnly=!editable;
 $('marks').replaceChildren(...d.bookmarks.map(m=>node('div',{class:'mark-card'},
  node('div',{class:'mark-card-main'},
   node('button',{type:'button',class:'mark-jump',onClick:()=>jumpBin({at:m.at,to:m.at+59999},'chats').catch(fail)},beijing(m.at).split(' ').at(-1)),
   node('span',{class:'mark-cat'},m.category||'其他'),
   node('span',{class:'mark-label'},m.label||'未命名书签'),
   m.note?node('span',{class:'mark-note-text'},m.note):null
  ),
  editable?node('div',{class:'mark-card-actions'},
   node('button',{type:'button',class:'subtle',onClick:()=>editMark(m)},'编辑'),
   node('button',{type:'button',class:'danger-outline',onClick:async()=>{
    if(await confirmDialog('删除这条书签？'))await api(metaPath('bookmarks',room,scene),{method:'DELETE',body:{id:m.id}}).then(loadReplay).catch(fail);
   }},'删除')
  ):null
 )));
 if(noteKey===key)return;
 noteKey='';$('scene-note').value=$('tags').value='';$('meta-save').disabled=true;
 const [v,list]=await Promise.all([api(key),api(url('/api/scene-tags',{room}))]);
 if(key!==metaPath('scene-meta'))return;
 $('tags').value=v.tags.join('，');$('scene-note').value=v.note;noteKey=key;$('meta-save').disabled=false;
 tagSuggestItems=list.tags.map(x=>({value:x,label:x}));tagCombo.refresh();
}
action('meta-save',async()=>{
 if(noteKey!==metaPath('scene-meta'))throw Error('请等待场次加载');
 const room=state.historyRoom;
 await api(noteKey,{method:'PUT',body:{note:$('scene-note').value,tags:$('tags').value.split(/[,，]/).map(x=>x.trim()).filter(Boolean)}});notice('场次笔记已保存');
 if(room){
  const list=await api(url('/api/scene-tags',{room}));
  if(room===state.historyRoom){
   tagSuggestItems=list.tags.map(x=>({value:x,label:x}));tagCombo.refresh();
   if(room===$('report-room').value){state.tagRows=list.items;$('tag-filter').replaceChildren(opt('','按标签勾选'),...list.tags.map(x=>opt(x,x)));}
  }
 }
});
async function tagChoices(room,signal){
 const d=await api(url('/api/scene-tags',{room}));
 if(signal.aborted)return;
 state.tagRows=d.items;$('tag-filter').replaceChildren(opt('','按标签勾选'),...d.tags.map(x=>opt(x,x)));
}
action('tag-filter',()=>{
 const ids=new Set((state.tagRows||[]).filter(x=>x.tags.includes($('tag-filter').value)).map(x=>x.sceneId));
 for(const box of selectAll('#compare-list input'))box.checked=ids.has(box.value);
 filterScenes();
 clearComparison();updateCount();
},'change');
function editMark(m){
 editing={path:metaPath('bookmarks'),id:m.id};
 $('mark-at').value=localInput(m.at);$('mark-label').value=m.label||'';$('mark-note').value=m.note||'';$('mark-category').value=m.category||'其他';
 $('mark-editor').showModal();
}
action('bookmark-add',()=>editMark({at:state.focusAt}));
action('mark-close',()=>$('mark-editor').close());
action('mark-save',async()=>{
 if(editing.path!==metaPath('bookmarks'))throw Error('场次已切换');
 await api(editing.path,{method:editing.id?'PUT':'POST',body:{id:editing.id,at:new Date($('mark-at').value).getTime(),label:$('mark-label').value,note:$('mark-note').value,category:$('mark-category').value}});
 $('mark-editor').close();await loadReplay();
});
async function saveBlob(blobOrFn,name,extHint=''){
 const ext=(extHint||name.split('.').pop()||'').toLowerCase();
 if(state.local===true&&!state.preview&&state.exportPrefs?.supported){
  const prep=await api('/api/export/prepare',{method:'POST',body:{suggestedName:name,ext}});
  if(prep.cancelled)return {cancelled:true};
  const blob=typeof blobOrFn==='function'?await blobOrFn():blobOrFn;
  const res=await fetch('/api/export/write?token='+encodeURIComponent(prep.token),{
   method:'POST',
   headers:{'X-Toolbox-Token':token,'Content-Type':'application/octet-stream'},
   body:blob,
   cache:'no-store'
  });
  if(!res.ok){
   const err=await res.json().catch(()=>({}));
   throw Error(err.error||'文件写入失败（'+res.status+'）');
  }
  const saved=await res.json();
  noticeWithOpenFolder('已导出至：'+saved.path,saved.path);
  return saved;
 }
 const blob=typeof blobOrFn==='function'?await blobOrFn():blobOrFn;
 if(typeof window!=='undefined'&&typeof window.showSaveFilePicker==='function'){
  const mimeMap={png:'image/png',md:'text/markdown',json:'application/json',csv:'text/csv',txt:'text/plain'};
  try{
   const handle=await window.showSaveFilePicker({
    suggestedName:name,
    ...(ext&&mimeMap[ext]?{types:[{description:ext.toUpperCase()+'文件',accept:{[mimeMap[ext]]:['.'+ext]}}]}:{})
   });
   const writable=await handle.createWritable();
   await writable.write(blob);
   await writable.close();
   notice('已保存：'+handle.name);
   return {ok:true,fileName:handle.name};
  }catch(e){
   if(e?.name==='AbortError')return {cancelled:true};
  }
 }
 const href=URL.createObjectURL(blob),a=node('a',{href,download:name});document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(href),2000);
 return {ok:true,fileName:name};
}
function cueTime(d,at,skip){
 let ms=at-d.from;
 if(skip)for(const [x,y] of d.offline)ms-=Math.max(0,Math.min(at,y)-Math.max(d.from,x));
 const n=Math.max(0,Math.floor(ms/1000));
 return [Math.floor(n/3600),Math.floor(n/60)%60,n%60].map(x=>String(x).padStart(2,'0')).join(':');
}
function cues(){
 const d=state.replay,on=i=>$('cue-'+i).checked,fmt=$('cue-format').value,privacy=getExportPrivacy(),hideText=privacy==='full'&&getExportHideText();
 const rows=[...d.events.filter(x=>x.group==='title'?on(0):(x.group&&x.group!=='conn'&&x.group!=='state'&&on(3))).map(x=>[x.at,x.title+' '+maskClientEventDetail(x,privacy)]),
 ...(on(1)&&privacy!=='full'?d.bookmarks.map(x=>[x.at,x.label+' '+x.note]):[]),
 ...(on(2)?d.peaks.map(x=>[d.bins[x.i].at,x.metric==='yuan'?'营收峰值':'弹幕峰值']):[]),
 ...(on(4)?d.scs.filter(x=>x.price>=+$('cue-price').value).map(x=>[x.at,'SC ¥'+x.price+' '+(privacy!=='off'?maskClientName(x.user):x.user)+' '+(hideText?'（正文已隐藏）':x.text)]):[])];
 $('cue-text').value=(fmt==='csv'?'Timecode,Name\r\n':fmt==='md'?'# 场次纪要\n\n':'')+rows.sort((a,b)=>a[0]-b[0]).map(([at,label])=>{
 const ts=cueTime(d,at,on(5)),s=label.replace(/\s+/g,' ').trim();
 return fmt==='csv'?ts+':00,"'+s.replace(/^[=+@-]/,c=>"'"+c).replaceAll('"','""')+'"':(fmt==='md'?'- ':'')+ts+' '+s;
 }).join('\r\n');
}
action('cue-open',()=>{cues();$('cue-dialog').showModal()});
action('cue-dialog',cues,'input');action('cue-close',()=>$('cue-dialog').close());
action('cue-copy',async()=>{
 const text=$('cue-text').value;
 try{await navigator.clipboard.writeText(text);notice('已复制');}
 catch{
  const area=node('textarea',{readonly:'readonly',class:'sr-only'},text);
  document.body.append(area);area.select();
  const copied=document.execCommand?.('copy');
  area.remove();
  if(copied)notice('已复制');else throw Error('无法自动复制，请手动全选文本框复制');
 }
});
action('cue-save',async()=>{
 const fmt=$('cue-format').value;
 await saveBlob(new Blob(['\ufeff',$('cue-text').value],{type:'text/plain;charset=utf-8'}),'空降目录.'+fmt,fmt);
});
action('skin-open',()=>{
 renderSkinPicker();
 if(!$('skin-dialog').open)$('skin-dialog').showModal();
});
action('splash-pick',async()=>{
 const btn=$('splash-pick');
 btn.disabled=true;
 try{
  const res=await api('/api/splash/pick',{method:'POST',body:{}});
  if(res.cancelled)return;
  state.splash=res;
  renderSplashSettings();
  notice('已设置自定义启动大图：'+res.name+'（重启桌面端后生效）');
 }finally{btn.disabled=!state.splash?.supported;}
});
action('splash-reset',async()=>{
 state.splash=await api('/api/splash',{method:'DELETE'});
 renderSplashSettings();
 notice('已恢复默认启动宣传图（重启桌面端后生效）');
});
action('export-mode',async()=>{
 const mode=$('export-mode').value;
 if(mode==='fixed'&&!state.exportPrefs?.defaultDir){
  const picked=await api('/api/export/pick-dir',{method:'POST',body:{title:'选择默认导出文件夹',save:false}});
  if(picked.cancelled){renderExportSettings();return;}
  state.exportPrefs=await api('/api/export-prefs',{method:'POST',body:{mode:'fixed',defaultDir:picked.dir}});
  renderExportSettings();
  notice('已设置默认导出目录：'+picked.dir);
  return;
 }
 state.exportPrefs=await api('/api/export-prefs',{method:'POST',body:{mode}});
 renderExportSettings();
 notice(mode==='fixed'?'导出将直接保存到默认目录':'导出时将弹出“另存为”窗口选择路径');
},'change');
action('export-pick-dir',async()=>{
 const res=await api('/api/export/pick-dir',{method:'POST',body:{title:'选择默认导出文件夹',save:true}});
 if(res.cancelled)return;
 state.exportPrefs=res.prefs||await api('/api/export-prefs');
 renderExportSettings();
 notice('已更新默认导出目录：'+res.dir);
});
action('export-open-dir',async()=>{
 const dir=state.exportPrefs?.defaultDir||state.exportPrefs?.lastDir||state.exportPrefs?.resolvedDefaultDir;
 if(!dir)throw Error('暂无可打开的导出目录');
 await api('/api/export/open-folder',{method:'POST',body:{path:dir}});
});
action('export-clear-dir',async()=>{
 state.exportPrefs=await api('/api/export-prefs',{method:'POST',body:{mode:'ask',defaultDir:''}});
 renderExportSettings();
 notice('已恢复为每次导出询问保存位置');
});
action('wall-group',()=>void refreshWall(),'change');
action('room-group-manage',openRoomGroupDialog);
$('room-org-form')?.addEventListener('submit',event=>{
 event.preventDefault();
 const dialog=$('room-org-dialog');
 const room=dialog?.dataset.room;
 if(!room)return;
 const body={
  groupName:$('room-org-group').value.trim(),
  pinned:$('room-org-pinned').checked,
  notifyMuted:$('room-org-muted').checked
 };
 void api('/api/rooms/'+room,{method:'PATCH',body}).then(async()=>{
  dialog.close();
  await refreshRooms();
  notice('已更新房间分组与提醒设置');
 }).catch(fail);
});

async function saveNotifyPatch(patch, toastText=''){
 state.notifications=await api('/api/notifications',{method:'POST',body:patch});
 renderNotifySettings();
 if(toastText)notice(toastText);
}
action('notify-enabled',()=>saveNotifyPatch({enabled:$('notify-enabled').checked},$('notify-enabled').checked?'已开启Windows系统通知':'已暂停全部Windows系统通知'),'change');
action('notify-live-start',()=>saveNotifyPatch({liveStart:$('notify-live-start').checked}),'change');
action('notify-live-end',()=>saveNotifyPatch({liveEnd:$('notify-live-end').checked}),'change');
action('notify-sound',()=>saveNotifyPatch({sound:$('notify-sound').checked}),'change');
action('notify-dnd-enabled',()=>saveNotifyPatch({dndEnabled:$('notify-dnd-enabled').checked}),'change');
action('notify-dnd-start',()=>saveNotifyPatch({dndStart:$('notify-dnd-start').value}),'change');
action('notify-dnd-end',()=>saveNotifyPatch({dndEnd:$('notify-dnd-end').value}),'change');
action('notify-cooldown',()=>saveNotifyPatch({cooldownSec:Number($('notify-cooldown').value)}),'change');
action('notify-test',async()=>{
 const btn=$('notify-test');
 btn.disabled=true;
 try{
  const sample=state.rooms.find(r=>r.room===state.room)||state.rooms[0]||null;
  const res=await api('/api/notifications/test',{method:'POST',body:{room:sample?.room||'',anchorName:sample?.anchorName||''}});
  if(res.sent)notice('测试通知已发送，请留意屏幕右下角Windows通知中心');
  else notice('当前环境不支持Windows系统通知');
 }finally{btn.disabled=!state.notifications?.supported;}
});
action('desktop-close-action',async()=>{
 const closeAction=$('desktop-close-action').value==='exit'?'exit':'tray';
 state.desktopPrefs=await api('/api/desktop-prefs',{method:'POST',body:{closeAction}});
 renderDesktopPrefs();
 notice(closeAction==='exit'?'点击关闭按钮时将直接退出程序':'点击关闭按钮时将最小化到系统托盘');
},'change');
action('check-update-btn',async()=>{
 const btn=$('check-update-btn'),statusEl=$('update-status'),link=$('update-download-link');
 btn.disabled=true;
 if(statusEl)statusEl.textContent='正在检查GitHub最新版本…';
 if(link)link.hidden=true;
 try{
  const res=await api('/api/check-update');
  state.lastReleaseInfo=res;
  renderVersionConsistency();
  if(res.hasUpdate){
   if(statusEl)statusEl.textContent='发现新版本v'+res.latestVersion+'（当前v'+res.currentVersion+'）'+(res.summary?' · '+res.summary.slice(0,60):'');
   if(link){link.href=res.releaseUrl;link.hidden=false;}
   notice('发现新版本v'+res.latestVersion);
  }else if(res.noReleaseYet){
   if(statusEl)statusEl.textContent='当前版本v'+res.currentVersion+'（GitHub暂未发布正式Release）';
  }else{
   if(statusEl)statusEl.textContent='当前已是最新版本（v'+res.currentVersion+'）';
   notice('当前已是最新版本v'+res.currentVersion);
  }
 }catch(err){
  if(statusEl)statusEl.textContent=err.message||'检查更新失败';
  fail(err);
 }finally{btn.disabled=false;}
});
if($('version-refresh-btn'))action('version-refresh-btn',async()=>{await refreshVersionStatus();notice('已刷新组件与浏览器脚本版本状态');});
if($('script-local-open-btn'))action('script-local-open-btn',async()=>{
 await refreshVersionStatus();
 const href=state.localUserscriptUrl||('http://127.0.0.1:'+(state.network?.port||18765)+'/local/bilibili-live-toolbox.user.js?token='+token);
 window.open(href,'_blank','noopener');
 notice('已打开本地配套脚本链接，脚本管理器将弹出安装/更新提示');
});
if($('script-local-download-btn'))action('script-local-download-btn',async()=>{
 const blob=await api('/api/userscript',{binary:true});
 const saved=await saveBlob(blob,'bilibili-live-toolbox-v'+(state.version||'2.3.0')+'.user.js','js');
 if(!saved?.cancelled)notice('本地配套脚本已保存，拖入脚本管理器即可安装或更新');
});
if($('script-copy-url-btn'))action('script-copy-url-btn',async()=>{
 const u=state.buildInfo?.userscriptUpdateUrl||'https://github.com/Madeline931/BilibiliLiveToolbox/releases/latest/download/bilibili-live-toolbox.user.js';
 try{await navigator.clipboard.writeText(u);notice('已复制GitHub脚本更新地址');}
 catch{notice('更新地址：'+u);}
});

/* Global Command Palette (Ctrl+K) */
let cmdItems=[],cmdIndex=0;
function buildCommandItems(query){
 const q=String(query||'').trim().toLowerCase();
 const match=(...parts)=>!q||parts.some(p=>String(p||'').toLowerCase().includes(q));
 const items=[];
 const roomsMatched=(state.rooms||[]).filter(r=>match(r.anchorName,r.room,r.title,r.groupName));
 for(const r of roomsMatched.slice(0,8)){
  const status=r.live?'直播中':(r.phase||'未开播');
  const g=r.groupName?' · '+r.groupName:'';
  items.push({
   section:'监测房间 · 实时监控',
   title:(r.pinned?'★ ':'')+(r.anchorName||('房间'+r.room)),
   sub:r.room+' · '+status+g+(r.title?' · '+r.title:''),
   tag:'实时',
   run:()=>focusMonitoredRoom(r.room)
  });
 }
 if(q){
  for(const r of roomsMatched.slice(0,4)){
   items.push({
    section:'历史复盘直达',
    title:'复盘：'+(r.anchorName||('房间'+r.room)),
    sub:'打开房间'+r.room+'的历次直播复盘时间轴',
    tag:'复盘',
    run:()=>{
     state.historyRoom=r.room;state.scene='';
     if($('history-room'))$('history-room').value=r.room;
     chooseTab('history');
    }
   });
  }
 }
 if(/^[1-9]\d{3,17}$/.test(q)&&!state.preview){
  items.push({
   section:'观众档案',
   title:'查询观众画像（UID'+q+'）',
   sub:'跳转至长期分析查看该UID的跨房发言与消费足迹',
   tag:'画像',
   run:()=>void openViewerProfile({uid:q,scope:'all'}).catch(fail)
  });
 }
 if(q){
  items.push({
   section:'跨房检索',
   title:'全库跨房检索归档：「'+q+'」',
   sub:'在全部房间历史归档中搜索该关键词或表达式',
   tag:'跨房搜',
   run:()=>{
    resetRank();resetRollup();
    state.historyRoom='';state.scene='';
    if($('history-room'))$('history-room').value='';
    if($('history-q'))$('history-q').value=q;
    if($('history-kind'))$('history-kind').value='chats';
    if($('history-window'))$('history-window').value='all';
    if($('history-dates'))$('history-dates').hidden=true;
    chooseTab('history',{crossRoom:true});
   }
  });
  if(!/^[1-9]\d{3,17}$/.test(q)){
   items.push({
    section:'观众档案',
    title:'全库跨房查找观众：「'+q+'」',
    sub:'跨全部房间按昵称或曾用名查找该观众画像',
    tag:'跨房查人',
    run:()=>void openViewerProfile({user:q,scope:'all'}).catch(fail)
   });
  }
 }
 const navEntries=[
  ['live','实时监控','查看当前监测房间弹幕、礼物与SC',()=>chooseTab('live')],
  ['wall','多房监控墙','一屏查看所有监测房间的开播状态与弹幕速率',()=>{chooseTab('live');if($('wall-mode')){$('wall-mode').value='wall';void refreshWall();}}],
  ['history','历史复盘','按日历、场次与多指标时间轴复盘归档',()=>chooseTab('history')],
  ['reports','长期分析','日/周/月/年周期报告、跨房对比与观众画像',()=>chooseTab('reports')],
  ['dictionary','专属分词表','管理热词统计自定义词库与忽略词',()=>chooseTab('dictionary')],
  ['emotes','表情预览','查询主播粉丝团与充电表情包',()=>chooseTab('emotes')],
  ['settings','联动设置','桌面端皮肤、启动图、导出路径、开播提醒与浏览器脚本同步',()=>chooseTab('settings')]
 ];
 for(const [id,title,sub,run] of navEntries){
  if(state.preview&&!['history','reports'].includes(id))continue;
  if(match(title,sub,id))items.push({section:'功能页面',title,sub,tag:'页面',run});
 }
 if(state.local&&!state.preview){
  const quickActions=[
   ['打开 / 关闭迷你悬浮窗（HUD）','置顶双态挂机条，随时查看在播速率与最新SC','悬浮窗',toggleHudWindow],
   [state.notifications?.enabled?'暂停全部Windows开播提醒':'恢复Windows开播提醒','一键切换系统通知总开关','提醒',()=>void saveNotifyPatch({enabled:!state.notifications?.enabled},state.notifications?.enabled?'已暂停Windows系统通知':'已恢复Windows系统通知').catch(fail)],
   ['检查GitHub新版本','手动查询最新Release安装包','更新',()=>{chooseTab('settings');setTimeout(()=>$('check-update-btn')?.click(),80);}]
  ];
  for(const [title,sub,tag,run] of quickActions){
   if(match(title,sub,tag))items.push({section:'快捷操作',title,sub,tag,run});
  }
 }
 return items.slice(0,24);
}
function renderCommandPalette(){
 const host=$('cmd-list');
 if(!host)return;
 cmdItems=buildCommandItems($('cmd-input')?.value||'');
 if(cmdIndex>=cmdItems.length)cmdIndex=0;
 if(cmdIndex<0)cmdIndex=Math.max(0,cmdItems.length-1);
 if(!cmdItems.length){
  host.replaceChildren(node('div',{class:'cmd-empty'},'没有匹配的房间、页面或快捷命令'));
  return;
 }
 const nodes=[];
 let lastSec='';
 cmdItems.forEach((item,idx)=>{
  if(item.section!==lastSec){
   lastSec=item.section;
   nodes.push(node('div',{class:'cmd-section'},lastSec));
  }
  const btn=node('button',{
   type:'button',
   role:'option',
   class:'cmd-item'+(idx===cmdIndex?' active':''),
   'aria-selected':String(idx===cmdIndex),
   onClick:()=>{
    $('cmd-dialog')?.close();
    item.run();
   }
  },
   node('span',{class:'cmd-item-main'},
    node('span',{class:'cmd-item-title'},item.title),
    node('span',{class:'cmd-item-sub'},item.sub)
   ),
   node('span',{class:'cmd-item-tag'},item.tag)
  );
  btn.addEventListener('mouseenter',()=>{
   if(cmdIndex===idx)return;
   cmdIndex=idx;
   for(const el of host.querySelectorAll('.cmd-item'))el.classList.remove('active');
   btn.classList.add('active');
  });
  nodes.push(btn);
 });
 host.replaceChildren(...nodes);
 host.querySelector('.cmd-item.active')?.scrollIntoView({block:'nearest'});
}
function openCommandPalette(){
 const dialog=$('cmd-dialog');
 if(!dialog)return;
 cmdIndex=0;
 if($('cmd-input'))$('cmd-input').value='';
 renderCommandPalette();
 if(!dialog.open)dialog.showModal();
 $('cmd-input')?.focus();
}
action('cmd-open',openCommandPalette);
$('cmd-form')?.addEventListener('submit',e=>{
 e.preventDefault();
 if(cmdItems[cmdIndex]){$('cmd-dialog')?.close();cmdItems[cmdIndex].run();}
});
$('cmd-input')?.addEventListener('input',()=>{cmdIndex=0;renderCommandPalette();});
$('cmd-dialog')?.addEventListener('keydown',e=>{
 if(e.key==='ArrowDown'){e.preventDefault();if(cmdItems.length){cmdIndex=(cmdIndex+1)%cmdItems.length;renderCommandPalette();}}
 else if(e.key==='ArrowUp'){e.preventDefault();if(cmdItems.length){cmdIndex=(cmdIndex-1+cmdItems.length)%cmdItems.length;renderCommandPalette();}}
});
$('cmd-dialog')?.addEventListener('click',e=>{if(e.target===$('cmd-dialog'))$('cmd-dialog').close();});
document.addEventListener('keydown',event=>{
 if((event.ctrlKey||event.metaKey)&&!event.shiftKey&&!event.altKey&&event.key.toLowerCase()==='k'){
  event.preventDefault();
  if($('cmd-dialog')?.open)$('cmd-dialog').close();
  else openCommandPalette();
 }
});
action('archive-export',async()=>{
 const btn=$('archive-export');
 btn.disabled=true;
 const selected=$('archive-file').value||'';
 try{
  const res=await api('/api/export/save-archive-backup',{method:'POST',body:{file:selected}});
  if(res.cancelled)return;
  noticeWithOpenFolder((res.mode==='snapshot'?'已创建并另存归档备份至：':'已另存备份副本至：')+res.path,res.path);
 }finally{btn.disabled=false;}
});
function estimateSpace(){
 const n=+$('keep').value;
 t('space-estimate',state.backupSize?'按最近大小估算'+(n||1)+'份约'+(state.backupSize*(n||1)/1073741824).toFixed(2)+' GiB。':'首次备份后估算空间。');
}
action('keep',estimateSpace,'change');
async function health(){
 if(!state.local||state.tab!=='settings'||document.hidden)return;
 const {rooms}=await api('/api/rooms');
 const list=rooms.filter(r=>r.writeHealth),bad=list.filter(({writeHealth:h})=>h.persistenceFailed||h.spilled||h.dropped||h.rejected||h.failures||h.backoffUntil>Date.now());
 const rows=list.map(r=>{
  const h=r.writeHealth,warn=Boolean(h.persistenceFailed||h.spilled||h.dropped||h.rejected||h.failures||h.backoffUntil>Date.now());
  const anchor=r.anchorName||state.rooms.find(x=>x.room===r.room)?.anchorName||'';
  const summary='排队'+h.pending+' · 溢写'+h.spilled+' · 拒收'+h.rejected+' · 丢弃'+h.dropped+' · 连败'+h.failures+' · 退避'+(h.backoffUntil>Date.now()?when(h.backoffUntil):'无')+' · 最近成功'+(h.lastWriteOkAt?when(h.lastWriteOkAt):'—');
  const chips=warn?[
   node('span',{class:'status-pill warn'},'告警'),
   h.pending?node('span',{class:'meta-chip warn'},'排队'+h.pending):null,
   h.spilled?node('span',{class:'meta-chip warn'},'溢写'+h.spilled):null,
   h.rejected?node('span',{class:'meta-chip warn'},'拒收'+h.rejected):null,
   h.dropped?node('span',{class:'meta-chip warn'},'丢弃'+h.dropped):null,
   h.failures?node('span',{class:'meta-chip warn'},'连败'+h.failures):null,
   h.backoffUntil>Date.now()?node('span',{class:'meta-chip warn'},'退避至'+when(h.backoffUntil)):null,
   node('span',{class:'meta-chip'},'最近写入'+(h.lastWriteOkAt?when(h.lastWriteOkAt):'—'))
  ]:[
   node('span',{class:'status-pill ok'},'正常'),
   h.pending?node('span',{class:'meta-chip'},'排队'+h.pending):null,
   node('span',{class:'meta-chip'},'最近写入'+(h.lastWriteOkAt?when(h.lastWriteOkAt):'—'))
  ];
  return node('div',{class:'health-row'+(warn?' is-warn':''),title:summary},
   node('div',{class:'health-anchor'},node('strong',{},anchor||r.room),anchor?node('span',{class:'wall-room-id'},r.room):null),
   node('div',{class:'health-metrics'},...chips)
  );
 });
 $('health').replaceChildren(analysisCard('写入健康 · '+(bad.length?bad.length+'个房间告警':list.length?'全部正常':'暂无监测'),
  rows.length?node('div',{class:'health-list'},...rows):blank('暂无正在监测的房间。')));
}
setInterval(()=>health().catch(fail),5000);
function locateScene(room,id,q=''){
 resetRank();resetRollup();
 state.trendText=q;
 $('medal').value=$('level').value=$('history-guard').value='';$('regex').checked=$('emoji-only').checked=false;
 state.historyRoom=room;state.scene=id;$('history-room').value=room;
 $('history-q').value=q;$('history-kind').value='chats';$('history-window').value='all';$('history-dates').hidden=true;
 chooseTab('history');
}
async function locateSceneAt(room,sceneId,atMs=0,q=''){
 resetRank();resetRollup();
 state.trendText='';
 $('medal').value=$('level').value=$('history-guard').value='';
 $('regex').checked=$('emoji-only').checked=false;
 state.historyRoom=room||'';
 state.scene=sceneId||'';
 if($('history-room'))$('history-room').value=state.historyRoom;
 $('history-q').value=q||'';
 $('history-kind').value='chats';
 fillAmounts('history-amount','chats');
 $('history-amount').hidden=true;
 if(atMs>0&&sceneId&&sceneId!=='unassigned'){
  const startMs=Math.max(0,atMs-30000),endMs=atMs+30000;
  $('history-window').value='custom';
  $('history-dates').hidden=false;
  $('history-from').value=localInput(startMs);
  $('history-to').value=localInput(endMs);
  state.focusScene=sceneId;
  state.focusAt=atMs;
 }else{
  $('history-window').value='all';
  $('history-dates').hidden=true;
 }
 chooseTab('history');
}
async function copyText(text,okMsg='已复制到剪贴板'){
 try{await navigator.clipboard.writeText(text);notice(okMsg);return true;}
 catch{
  const area=node('textarea',{readonly:'readonly',class:'sr-only'},text);
  document.body.append(area);area.select();
  const ok=document.execCommand?.('copy');
  area.remove();
  if(ok){notice(okMsg);return true;}
  notice('无法自动复制，请手动复制',true);return false;
 }
}
function closeRowMenu(){
 const menu=$('row-menu');
 if(menu){menu.hidden=true;menu.replaceChildren();}
}
function openRowMenu(row,anchorEl,event,feedTarget){
 const menu=$('row-menu');
 if(!menu)return;
 const chat=!row.kind||row.kind==='chat';
 const isLive=feedTarget&&feedTarget.startsWith('live-');
 const canBookmark=!isLive&&state.local===true&&!state.preview&&state.scene&&row.sceneId===state.scene&&state.scene!=='unassigned';
 const canJumpScene=Boolean(row.room&&row.sceneId&&row.sceneId!=='unassigned'&&((feedTarget==='archive-feed'&&!state.historyRoom)||feedTarget==='timeline-items'));
 const hasUid=Boolean(row.uid&&/^[1-9]\d{0,23}$/.test(String(row.uid)));
 const items=[];
 items.push({label:'查看个人时间轴',sub:'按时间线查看TA的弹幕与消费',run:()=>void openTimeline(row).catch(fail)});
 if(row.room||hasUid){
  items.push({label:'查看观众画像（当前房）',sub:roomLabel(row.room||state.room||state.historyRoom||''),run:()=>{
   if($('timeline-dialog')?.open)$('timeline-dialog').close();
   void openViewerProfile({uid:hasUid?row.uid:'',user:row.user,room:row.room||state.room||state.historyRoom||'',scope:'room'}).catch(fail);
  }});
 }
 if(hasUid){
  items.push({label:'查看观众画像（全库跨房）',sub:'UID '+row.uid+' · 跨房间足迹',run:()=>{
   if($('timeline-dialog')?.open)$('timeline-dialog').close();
   void openViewerProfile({uid:row.uid,user:row.user,room:row.room||'',scope:'all'}).catch(fail);
  }});
 }
 if(isLive||feedTarget==='archive-feed'){
  const filterKey=hasUid?String(row.uid):String(row.user||'').trim();
  if(filterKey){
   items.push({label:'本页只看 TA',sub:'按'+(hasUid?'UID ':'昵称 ')+filterKey+'筛选',run:()=>{
    if(isLive){$('live-q').value=filterKey;void refreshLive(true).catch(fail);}
    else{$('history-q').value=filterKey;void loadArchive().catch(fail);}
    renderFilterPresets();
   }});
  }
 }
 if(canJumpScene){
  items.push({label:'跳转至该场复盘',sub:roomLabel(row.room)+' · '+timeOnly(row.time),run:()=>{
   if($('timeline-dialog')?.open)$('timeline-dialog').close();
   void locateSceneAt(row.room,row.sceneId,row.time).catch(fail);
  }});
 }
 if(canBookmark){
  items.push({label:'在此时间点打书签',sub:timeOnly(row.time),run:()=>editMark({at:row.time,label:(row.text||'').slice(0,200)})});
 }
 if(hasUid){
  items.push({label:'复制 UID',sub:String(row.uid),run:()=>void copyText(String(row.uid),'已复制 UID：'+row.uid)});
 }
 const copyBody='['+when(row.time)+'] '+(row.user||'未知用户')+(chat?'：'+(row.text||''):' ['+(row.kind==='sc'?'SC':row.kind==='guard'?'大航海':'礼物')+'] '+(row.text||'')+(row.price!=null?' ¥'+row.price:''));
 items.push({label:'复制记录内容',sub:(row.text||'').slice(0,26)||'含时间戳',run:()=>void copyText(copyBody,'已复制记录内容')});
 if(hasUid){
  items.push({label:'打开 B站个人空间 ↗',sub:'space.bilibili.com/'+row.uid,run:()=>{
   const a=node('a',{href:'https://space.bilibili.com/'+encodeURIComponent(row.uid),target:'_blank',rel:'noopener'});
   document.body.append(a);a.click();a.remove();
  }});
 }
 const header=node('div',{class:'row-menu-head'},
  node('strong',{},row.user||'未知用户'),
  node('small',{},hasUid?'UID '+row.uid:'无UID记录')
 );
 menu.replaceChildren(header,...items.map(it=>node('button',{type:'button',role:'menuitem',class:'row-menu-item',onClick:()=>{closeRowMenu();it.run();}},
  node('span',{class:'row-menu-label'},it.label),
  it.sub?node('small',{class:'row-menu-sub'},it.sub):null
 )));
 menu.hidden=false;
 const vw=window.innerWidth||1280,vh=window.innerHeight||800,margin=8;
 const rect=anchorEl?.getBoundingClientRect?.();
 const rawX=rect?rect.left:(event?.clientX??100);
 const rawY=rect?rect.bottom+4:(event?.clientY??100);
 const mw=menu.offsetWidth||236,mh=menu.offsetHeight||280;
 const left=Math.max(margin,Math.min(rawX,vw-mw-margin));
 const top=rawY+mh+margin>vh?Math.max(margin,(rect?rect.top:rawY)-mh-4):Math.max(margin,rawY);
 menu.style.left=left+'px';
 menu.style.top=top+'px';
}
if(typeof document!=='undefined'){
 document.addEventListener('pointerdown',e=>{const m=$('row-menu');if(m&&!m.hidden&&!m.contains(e.target))closeRowMenu();});
 document.addEventListener('keydown',e=>{if(e.key==='Escape')closeRowMenu();});
 window.addEventListener('scroll',closeRowMenu,true);
 window.addEventListener('resize',closeRowMenu);
}

const BUILTIN_LIVE_PRESETS=[
 {id:'b-live-all',builtin:true,name:'全部',filter:{q:'',guard:'',kind:'gifts',amount:'',min:'',max:''}},
 {id:'b-live-guard',builtin:true,name:'大航海弹幕',filter:{q:'',guard:'any',kind:'gifts',amount:'',min:'',max:''}},
 {id:'b-live-sc30',builtin:true,name:'SC≥30',filter:{q:'',guard:'',kind:'sc',amount:'custom',min:'30',max:''}},
 {id:'b-live-gift50',builtin:true,name:'高额礼物≥50',filter:{q:'',guard:'',kind:'gifts',amount:'custom',min:'50',max:''}}
];
const BUILTIN_HISTORY_PRESETS=[
 {id:'b-hist-reset',builtin:true,name:'重置筛选',filter:{q:'',kind:'chats',amount:'',min:'',max:'',medal:'',level:'',guard:'',regex:false,emoji:false,collapse:false}},
 {id:'b-hist-guard',builtin:true,name:'大航海弹幕',filter:{q:'',kind:'chats',amount:'',min:'',max:'',medal:'',level:'',guard:'any',regex:false,emoji:false,collapse:false}},
 {id:'b-hist-emoji',builtin:true,name:'仅含表情',filter:{q:'',kind:'chats',amount:'',min:'',max:'',medal:'',level:'',guard:'',regex:false,emoji:true,collapse:false}},
 {id:'b-hist-collapse',builtin:true,name:'折叠复读',filter:{q:'',kind:'chats',amount:'',min:'',max:'',medal:'',level:'',guard:'',regex:false,emoji:false,collapse:true}},
 {id:'b-hist-sc30',builtin:true,name:'SC≥30',filter:{q:'',kind:'sc',amount:'custom',min:'30',max:'',medal:'',level:'',guard:'',regex:false,emoji:false,collapse:false}},
 {id:'b-hist-gift50',builtin:true,name:'高额礼物≥50',filter:{q:'',kind:'gifts',amount:'custom',min:'50',max:'',medal:'',level:'',guard:'',regex:false,emoji:false,collapse:false}}
];
function readCustomPresets(scope){
 try{
  const raw=JSON.parse(localStorage.getItem('toolbox.presets.'+scope)||'[]');
  return Array.isArray(raw)?raw.filter(x=>x&&typeof x.name==='string'&&x.filter):[];
 }catch{return [];}
}
function writeCustomPresets(scope,list){
 try{localStorage.setItem('toolbox.presets.'+scope,JSON.stringify(list.slice(0,20)));}catch{}
}
function currentLiveFilter(){
 return {q:$('live-q')?.value||'',guard:$('live-guard')?.value||'',kind:state.kind||'gifts',amount:$('live-amount')?.value||'',min:$('live-min')?.value||'',max:$('live-max')?.value||''};
}
function currentHistoryFilter(){
 return {q:$('history-q')?.value||'',kind:$('history-kind')?.value||'chats',amount:$('history-amount')?.value||'',min:$('history-min')?.value||'',max:$('history-max')?.value||'',
  medal:$('medal')?.value||'',level:$('level')?.value||'',guard:$('history-guard')?.value||'',regex:Boolean($('regex')?.checked),emoji:Boolean($('emoji-only')?.checked),collapse:Boolean($('collapse-repeat')?.checked)};
}
function samePreset(a,b){
 return Object.keys(b).every(k=>String(a[k]??'')===String(b[k]??''));
}
function applyLivePreset(f){
 $('live-q').value=f.q||'';
 $('live-guard').value=f.guard||'';
 state.kind=f.kind??'gifts';
 for(const btn of selectAll('#live-kind button')){
  const match=btn.dataset.kind===state.kind;
  btn.classList.toggle('selected',match);
  if(match)t('record-title',btn.textContent);
 }
 fillAmounts('live-amount',state.kind);
 $('live-amount').value=f.amount||'';
 $('live-min').value=f.min||'';
 $('live-max').value=f.max||'';
 limits('live');
 renderFilterPresets();
 void refreshLive(true).catch(fail);
}
function applyHistoryPreset(f){
 resetRank();
 $('history-q').value=f.q||'';
 $('history-kind').value=f.kind||'chats';
 fillAmounts('history-amount',$('history-kind').value);
 $('history-amount').hidden=$('history-kind').value==='chats';
 $('history-amount').value=f.amount||'';
 $('history-min').value=f.min||'';
 $('history-max').value=f.max||'';
 $('medal').value=f.medal||'';
 $('level').value=f.level||'';
 $('history-guard').value=f.guard||'';
 $('regex').checked=Boolean(f.regex);
 $('emoji-only').checked=Boolean(f.emoji);
 $('collapse-repeat').checked=Boolean(f.collapse);
 limits('history');
 renderFilterPresets();
 void loadArchive().catch(fail);
}
let presetModalScope='live';
function openPresetDialog(scope){
 presetModalScope=scope;
 const dlg=$('preset-dialog');
 if(!dlg)return;
 t('preset-dialog-desc',scope==='live'?'保存当前实时监控的关键词、大航海与金额筛选条件为快捷预设。':'保存当前历史复盘的检索词、类型、金额及高级筛选条件为快捷预设。');
 $('preset-name').value='';
 if(!dlg.open)dlg.showModal();
 $('preset-name').focus();
}
function renderFilterPresets(){
 for(const [scope,hostId,builtins,currentFn,applyFn] of [
  ['live','live-presets',BUILTIN_LIVE_PRESETS,currentLiveFilter,applyLivePreset],
  ['history','history-presets',BUILTIN_HISTORY_PRESETS,currentHistoryFilter,applyHistoryPreset]
 ]){
  const host=$(hostId);
  if(!host)continue;
  const cur=currentFn(),customs=readCustomPresets(scope);
  const all=[...builtins,...customs];
  const nodes=[node('span',{class:'preset-label'},'筛选预设')];
  for(const p of all){
   const active=samePreset(cur,p.filter);
   const btn=node('button',{type:'button',class:'preset-chip'+(active?' active':'')+(p.builtin?'':' custom'),onClick:()=>applyFn(p.filter)},p.name);
   if(!p.builtin){
    const del=node('span',{class:'preset-del',role:'button',tabindex:'0',title:'删除预设「'+p.name+'」',onClick:e=>{
     e.stopPropagation();
     writeCustomPresets(scope,readCustomPresets(scope).filter(x=>x.id!==p.id));
     renderFilterPresets();
    }},'×');
    btn.append(del);
   }
   nodes.push(btn);
  }
  nodes.push(node('button',{type:'button',class:'preset-chip add',onClick:()=>openPresetDialog(scope)},'＋ 保存当前'));
  host.replaceChildren(...nodes);
 }
}
$('preset-form')?.addEventListener('submit',e=>{
 e.preventDefault();
 const name=$('preset-name').value.trim();
 if(!name)return;
 const filter=presetModalScope==='live'?currentLiveFilter():currentHistoryFilter();
 const list=readCustomPresets(presetModalScope);
 list.push({id:'u-'+Date.now().toString(36),builtin:false,name,filter});
 writeCustomPresets(presetModalScope,list);
 $('preset-dialog')?.close();
 renderFilterPresets();
 notice('已保存筛选预设：'+name);
});
action('diagnose',async()=>{
 const d=await api('/api/diagnostics/scenes');
 const names={unendedScenes:'未结束',overlappingScenes:'重叠',coverageBeyondEnd:'覆盖越界',liveBeyondEnd:'直播越界',eventsBeyondEnd:'事件越界',orphanScenes:'孤儿',tombstoneConflicts:'删除冲突'};
 $('issues').replaceChildren(analysisCard('越界分档 · 30秒以内 / 5分钟内 / 30分钟内 / 更长',...Object.entries(d.buckets).map(([k,n],i)=>analysisLine(['≤30秒','30秒至5分钟','5至30分钟','超过30分钟'][i],String(n)))),
 analysisCard('未归场',...['total','preStartWaiting','postEndInteraction','needsReview'].map((k,i)=>analysisLine(['总计','开播前等待','下播后互动','待核查'][i],String(d.unassignedSummary[k]))),...d.unassignedSummary.samples.map(x=>node('button',{onClick:()=>locateScene(x.room,'unassigned')},x.room+' · '+({preStartWaiting:'开播前等待',postEndInteraction:'下播后互动',needsReview:'待核查'}[x.category]||x.category)+' · '+beijing(x.time)))),
 ...Object.entries(names).map(([k,title])=>analysisCard(title+' · '+d[k].length,...d[k].map(x=>node('button',{onClick:()=>locateScene(x.room,x.sceneId||x.firstSceneId||x.id)},x.room+' · '+(x.sceneId||x.firstSceneId||x.id)+' '+(x.bucket||''))))));
});
async function storagePanel(body){
    const data=await api('/api/storage',body?{body,method:'POST'}:{});
    $('period').value=String(data.hours);
 $('keep').value=String(data.keepCount||0);$('capacity').value=String(data.maxTotalGB||0);estimateSpace();
    for(const id of ['move-db','restore-db'])$(id).disabled=data.allowSwitch===false;
    $('db-state').replaceChildren(analysisCard('归档目录',analysisLine('当前目录',data.dir),
        data.previous&&analysisLine('上次目录',data.previous),data.error&&analysisLine('异常',data.error),
        data.pending&&analysisLine(data.pending.file?'待恢复':'待迁移',data.pending.target),
        data.lastAutoError&&analysisLine('自动备份异常',data.lastAutoError)));
}
action('save-period',()=>storagePanel({action:'schedule',hours:Number($('period').value),keepCount:+$('keep').value,maxTotalGB:+$('capacity').value}));
action('cancel-db',()=>storagePanel({action:'cancel'}));
for(const mode of ['move','restore'])action(mode+'-db',async()=>{
    const target=$('new-dir').value.trim(),file=$('archive-file').value;
    if(!target||mode==='restore'&&!file)throw Error('请填写新目录，恢复时需选择备份');
    if(await confirmDialog('下次启动时'+(mode==='restore'?'从'+file+'恢复，较新的记录只保留在原库':'迁移当前归档')+'。切换到'+target+'？',mode==='restore'?'恢复归档':'迁移归档'))
        return storagePanel({action:mode,target,file,confirm:true});
});
action('audit',async()=>{
    t('audit-output','正在核对索引和查询计划…');
    const d=await api('/api/audit');
    const size=x=>x==null?'未知':(x/1048576).toFixed(2)+' MiB';
    const objects=d.objects.slice().sort((a,b)=>(b.bytes||0)-(a.bytes||0));
    $('audit-output').replaceChildren(analysisKpis([
        ['数据库大小',size(d.bytes),d.method],['空闲空间',size(d.free)],['空间利用率',percent(d.bytes?1-d.free/d.bytes:null)]],2),
        analysisCard('表与索引空间 · '+objects.length+'项',node('div',{class:'audit-list'},...objects.map(x=>analysisLine(x.name,size(x.bytes),x.bytes==null?null:x.bytes/d.bytes)))),
        analysisCard('查询计划',...d.plans.map((x,i)=>node('details',{},node('summary',{},'查询'+(i+1)+' · '+x.ms+' ms · '+x.rows+'行'),
            ...x.plan.map(line=>node('code',{class:'plan-line'},line)),node('code',{class:'plan-line'},x.sql)))));
});
let rollupEpoch=0;
function resetRollup(){
    rollupEpoch++;
    cancelHistory('rollup');
    t('rollup-result','');
    $('calculate-rollup').disabled=false;
}
action('calculate-rollup',async()=>{
    const room=state.historyRoom;
    if(!room)throw Error('请先选择房间');
    const epoch=++rollupEpoch;
    const signal=beginHistory('rollup');
    $('rollup-result').replaceChildren(progressCard('正在合并全部场次并统计全量热词与表情…'));
    historyProgress.set('rollup','正在合并该房间全部场次统计…',null,'',epoch);
    $('calculate-rollup').disabled=true;
    let r;
    try{r=await api(url('/api/aggregate',{room}),{signal})}
    catch(e){
        if(!signal.aborted&&e?.name!=='AbortError'&&epoch===rollupEpoch&&room===state.historyRoom)t('rollup-result',e.message);
        return;
    }finally{historyProgress.clear('rollup',epoch);if(epoch===rollupEpoch)$('calculate-rollup').disabled=false}
    if(signal.aborted||epoch!==rollupEpoch||room!==state.historyRoom)return;
    $('rollup-result').replaceChildren(analysisKpis([['场次',r.scenes,'房间'+room],['弹幕总计',r.total+'条弹幕'],
      ['发言身份',r.uniqueUsers],['昵称估计',r.estimated]],1),analysisGrid(rankCard('全量热词 · Top 20',r.wordRank),rankCard('全量表情 · Top 20',r.emojiRank,'emoji')));
});
function resetRank() {
    state.rank = '';
    state.trendText = '';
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
    const additions = parseCustomList(word);
    if (!additions.length) { notice('请输入1–24字符的有效词条', true); return; }
    const key = dictKeys[Number(kind)];
    const merged = normalizeDict([...dictionaryWords(key), ...additions].join('\n'));
    await saveDictionary([edited(key, merged)], additions[0]);
    form.elements.word.value = '';
});
for (const id of ['keep-words','ignore-words']) $(id).addEventListener('input', () => { bulkDirty = true; });
bindForm('dict-bulk', () => saveDictionary([edited(dictKeys[0], $('keep-words').value), edited(dictKeys[1], $('ignore-words').value)]));
let emoteEpoch=0;
bindForm('emote-search', async ({ by, value }) => {
    const epoch=++emoteEpoch;$('emote-clear').hidden=false;
    const view = $('emote-results');
    view.replaceChildren(blank('正在查询B站表情目录…'));
    try {
        const result = await api(url('/api/emotes', { [by]: value.trim() }));
        state.anchorHistory=result.anchorHistory||state.anchorHistory;
        if(epoch!==emoteEpoch)return;
        const cards = result.groups.map(group => node('article', { class: 'glass' }, node('h2', {}, group.label + ' · ' + group.name),
            node('div', { class: 'emote-grid' }, ...group.items.map(item => node('div', { class: 'emote-tile' },
                image(item), item.name || '表情', node('small', {}, item.locked == null ? '状态未知' : item.locked ? '未解锁' : '已解锁'))))));
        const errors = result.errors.map(error => blank(error.label + ' · ' + error.message));
        view.replaceChildren(...(cards.length ? cards : [blank('没有返回可预览的表情。')]), ...errors);
    } catch (error) { if(epoch===emoteEpoch)view.replaceChildren(blank(error.message)); }
});
const openAccount = async () => {
    if (!state.local) return;
    if (!$('account-dialog').open) $('account-dialog').showModal();
    state.account=await api('/api/account');showAccount();
};
action('account-open', openAccount);
action('account-settings', openAccount);
bindForm('cookie-form', async ({ cookie }, form) => {
    try {
        state.account = await api('/api/account/cookie', { method: 'POST', body: { cookie } });
        showAccount();
        notice('B站账号已保存');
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
    const info = node('p', { class: 'muted' }, '请用B站App扫码并确认');
    $('qr-content').replaceChildren(node('img', { src: entry.image, alt: 'B站官方登录二维码', width: 180, height: 180 }), info);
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
    try { await navigator.clipboard.writeText(token); notice('配对Token已复制'); }
    catch {
        const area = node('textarea', { readonly: 'readonly', class: 'sr-only' }, token);
        document.body.append(area); area.select();
        const copied = document.execCommand?.('copy');
        area.remove();
        if (copied) notice('配对Token已复制');
        else notice('无法自动复制，请手动选择以下Token：' + token, false, 15000);
    }
});
action('pause', () => {
    state.paused = !state.paused;
    t('pause', state.paused ? '继续刷新' : '暂停刷新');
    if (!state.paused) return refreshLive();
});
for (const id of ['live-q','live-guard','live-amount']) action(id, () => {limits('live');renderFilterPresets();return refreshLive(true);}, id === 'live-q' ? 'input' : 'change');
for (const button of selectAll('#live-kind button')) button.addEventListener('click', () => {
    state.kind = button.dataset.kind;
    for (const item of selectAll('#live-kind button')) item.classList.toggle('selected', button === item);
    t('record-title', button.textContent);
    fillAmounts('live-amount', state.kind);
    renderFilterPresets();
    void refreshLive(true).catch(fail);
});
action('history-room', () => {
    state.historyRoom = $('history-room').value;
    resetRollup();
    state.scene = '';
    $('history-window').value = 'all';
    $('history-dates').hidden = true;
    resetRank();
    return loadScenes(Boolean(state.historyRoom));
}, 'change');
action('history-scene', () => {
    state.scene = $('history-scene').value;
    $('history-window').value='all';$('history-dates').hidden=true;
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
    renderFilterPresets();
    return loadArchive();
}, 'change');
action('history-amount', () => { renderFilterPresets(); return loadArchive(); }, 'change');
let historySearch;
$('regex').addEventListener('change', () => { state.trendText = ''; renderFilterPresets(); });
for (const id of ['medal','level','history-guard','emoji-only','collapse-repeat']) {
    $(id)?.addEventListener(id === 'medal' || id === 'level' ? 'input' : 'change', renderFilterPresets);
}
$('history-q').addEventListener('input', () => {
    state.trendText = '';
    renderFilterPresets();
    clearTimeout(historySearch);
    historySearch = setTimeout(() => void loadArchive().catch(fail), 160);
});
action('clear-rank', () => { resetRank(); return loadArchive(); });
action('archive-more',()=>loadArchive('earlier'));
action('archive-newer',()=>loadArchive('later'));
action('timeline-more',()=>loadTimeline('earlier'));
action('timeline-newer',()=>loadTimeline('later'));
for(const prefix of ['archive','timeline'])action(prefix+'-order',()=>{
    state[prefix+'Order']=state[prefix+'Order']==='asc'?'desc':'asc';
    t(prefix+'-order',state[prefix+'Order']==='asc'?'正序 ↓':'倒序 ↑');
    return prefix==='archive'?loadArchive():loadTimeline();
});
for(const prefix of ['live','history']){
    let timer;
    for(const side of ['min','max'])$(prefix+'-'+side).addEventListener('input',()=>{clearTimeout(timer);timer=setTimeout(()=>void (prefix==='live'?refreshLive(true):loadArchive()).catch(fail),180);});
}
function positionSuggestions(input,menu){
    if(menu.hidden)return;
    const rect=input.getBoundingClientRect(),vw=window.innerWidth,vh=window.innerHeight,margin=8,gap=4;
    if(rect.width<=0||rect.bottom<0||rect.top>vh||rect.right<0||rect.left>vw){menu.hidden=true;return;}
    const width=Math.min(vw-margin*2,Math.max(rect.width,220));
    const left=Math.max(margin,Math.min(rect.left,vw-width-margin));
    const below=vh-rect.bottom-gap-margin,above=rect.top-gap-margin;
    const useAbove=below<120&&above>below;
    const height=Math.max(40,Math.min(280,useAbove?above:below));
    menu.style.left=left+'px';menu.style.width=width+'px';menu.style.maxHeight=height+'px';
    const actual=Math.min(menu.scrollHeight,height);
    menu.style.top=(useAbove?Math.max(margin,rect.top-gap-actual):Math.min(vh-margin-actual,rect.bottom+gap))+'px';
}
function suggestions(form,input,mode){
    const wrap=node('div',{class:'history-input'});input.before(wrap);wrap.append(input);
    const menu=node('div',{class:'history-suggestions',hidden:'hidden'});document.body.append(menu);
    const hide=()=>{menu.hidden=true;};
    const place=()=>positionSuggestions(input,menu);
    let deleting=false;
    async function removeHistory(event,key,value){
        event.stopPropagation();event.preventDefault();
        if(!state.local||deleting)return;
        if(key==='all'&&!(typeof confirmDialog==='function'?await confirmDialog('清空全部房间号和主播UID输入历史？监测房间及直播归档不受影响。','清空输入历史'):confirm('清空全部房间号和主播UID输入历史？监测房间及直播归档不受影响。')))return;
        deleting=true;
        const controls=menu.querySelectorAll('.history-remove,.history-clear');
        controls.forEach(button=>button.disabled=true);
        try{
            const result=await api('/api/anchor-history',{method:'DELETE',body:{mode:key,...(value?{value}: {})}});
            state.anchorHistory=result.anchorHistory;
            // Keep the active suggestion menu open for successive removals.
            if(!menu.hidden||document.activeElement===input)show();
        }catch(error){fail(error);}
        finally{deleting=false;controls.forEach(button=>button.disabled=false);}
    }
    const keepFocus=button=>{button.addEventListener('pointerdown',event=>{event.stopPropagation();event.preventDefault();});return button;};
    const show=()=>{
        const key=mode(),v=input.value.trim(),seen=new Set();
        const matches=(state.anchorHistory||[]).filter(r=>r[key]&&(!v||String(r[key]).includes(v)||String(r.anchorName).includes(v)))
            .filter(r=>!seen.has(String(r[key]))&&seen.add(String(r[key]))).slice(0,30);
        const entries=matches.map(r=>{
            const pick=node('button',{type:'button',class:'history-pick',onClick:()=>{input.value=r[key];hide();form.requestSubmit();}},r[key]+'（'+(r.anchorName||'主播名称待确认')+'）');
            const remove=state.local===true?keepFocus(node('button',{type:'button',class:'history-remove','aria-label':'删除此条记录',title:'从输入历史中移除',onClick:event=>void removeHistory(event,key,r[key])},'×')):null;
            return node('div',{class:'history-suggestion-row'},pick,remove);
        });
        if(state.local===true&&matches.length>0)entries.push(keepFocus(node('button',{type:'button',class:'history-clear',onClick:event=>void removeHistory(event,'all')},'清空全部输入历史')));
        menu.replaceChildren(...entries);
        menu.hidden=!entries.length;place();
    };
    input.addEventListener('focus',show);input.addEventListener('input',show);
    input.addEventListener('keydown',event=>{if(event.key==='Escape')hide();});
    form.addEventListener('focusout',()=>setTimeout(()=>{if(document.activeElement!==input&&!menu.contains(document.activeElement))hide();},100));
    menu.addEventListener('focusout',()=>setTimeout(()=>{if(document.activeElement!==input&&!menu.contains(document.activeElement))hide();},100));
    document.addEventListener('pointerdown',event=>{if(!wrap.contains(event.target)&&!menu.contains(event.target))hide();});
    window.addEventListener('scroll',place,true);window.addEventListener('resize',place);window.visualViewport?.addEventListener('resize',place);
    form.querySelector('select')?.addEventListener('change',()=>{input.value='';input.focus();show();});
}
suggestions($('room-form'),$('room-form').elements.room,()=> 'room');
suggestions($('emote-search'),$('emote-search').elements.value,()=> $('emote-search').elements.by.value);
action('manage-scene',()=>openDeletion(state.scene?{scope:'scene',room:state.historyRoom,sceneId:state.scene}:{scope:'room',room:state.historyRoom}));
action('edit-scene-end',openSceneEndDialog);
action('scene-end-save',()=>submitSceneEnd(false));
action('scene-end-clear',()=>submitSceneEnd(true));
for(const id of ['scene-end-cancel','scene-end-close'])action(id,()=>{if(!sceneEndBusy)$('scene-end-dialog').close();});
$('scene-end-dialog').addEventListener('cancel',event=>{if(sceneEndBusy)event.preventDefault();});
action('delete-kind',previewDeletion,'change');
action('delete-confirm',confirmDeletion);
for(const id of ['delete-cancel','delete-dismiss'])action(id,()=>{if(!deleteBusy)$('delete-dialog').close();});
$('delete-dialog').addEventListener('cancel',event=>{if(deleteBusy)event.preventDefault();});
$('delete-dialog').addEventListener('close',()=>{deleteEpoch++;deletePreview=null;});
$('delete-dialog').addEventListener('keydown',event=>{if(event.key==='Enter'&&event.target.id!=='delete-confirm')event.preventDefault();});
action('emote-clear',()=>{emoteEpoch++;$('emote-results').replaceChildren();$('emote-clear').hidden=true;});
action('timeline-all', () => loadTimeline(), 'change');
action('export-chats', () => download('chats'));
action('export-records', () => download('records'));
for (const button of selectAll('.nav')) button.addEventListener('click', () => chooseTab(button.dataset.tab));
for (const button of selectAll('[data-close]')) button.addEventListener('click', () => $(button.dataset.close).close());
$('settings-form').addEventListener('submit', event => event.preventDefault());
let confirmResolver=null;
function confirmDialog(message,title='确认操作'){
    const dialog=$('confirm-dialog');
    if(!dialog?.showModal)return Promise.resolve(window.confirm(message));
    if(confirmResolver){confirmResolver(false);confirmResolver=null;}
    t('confirm-title',title);t('confirm-message',message);
    return new Promise(resolve=>{
        confirmResolver=resolve;
        if(!dialog.open)dialog.showModal();
        $('confirm-cancel')?.focus();
    });
}
function closeConfirm(value){
    const dialog=$('confirm-dialog'),resolve=confirmResolver;
    confirmResolver=null;
    if(dialog?.open)dialog.close();
    if(resolve)resolve(value);
}
$('confirm-ok')?.addEventListener('click',()=>closeConfirm(true));
for(const id of ['confirm-cancel','confirm-dismiss'])$(id)?.addEventListener('click',()=>closeConfirm(false));
$('confirm-dialog')?.addEventListener('cancel',event=>{event.preventDefault();closeConfirm(false);});

function initSidebar(){
    const minW=180,defW=256;
    const maxW=()=>Math.max(360,Math.min(640,Math.floor((window.innerWidth||1280)*0.45)));
    const clampW=w=>Math.max(minW,Math.min(maxW(),Math.round(Number(w)||defW)));
    const read=(k,d)=>{try{return localStorage.getItem(k)??d;}catch{return d;}};
    const write=(k,v)=>{try{localStorage.setItem(k,String(v));}catch{}};
    let width=clampW(read('toolbox.sidebarWidth',defW));
    let collapsed=read('toolbox.sidebarCollapsed','0')==='1';
    const apply=()=>{
        width=clampW(width);
        document.body.style.setProperty('--sidebar-w',width+'px');
        document.body.classList.toggle('sidebar-collapsed',collapsed);
        const expand=$('sidebar-expand');
        if(expand)expand.hidden=!collapsed;
        window.dispatchEvent(new Event('resize'));
    };
    const setCollapsed=next=>{collapsed=Boolean(next);write('toolbox.sidebarCollapsed',collapsed?'1':'0');apply();};
    $('sidebar-collapse')?.addEventListener('click',()=>setCollapsed(true));
    $('sidebar-expand')?.addEventListener('click',()=>setCollapsed(false));
    const resizer=$('sidebar-resizer');
    if(resizer){
        resizer.addEventListener('dblclick',()=>{width=defW;write('toolbox.sidebarWidth',width);apply();});
        resizer.addEventListener('pointerdown',event=>{
            if(event.button!==0||collapsed)return;
            event.preventDefault();
            resizer.setPointerCapture?.(event.pointerId);
            document.body.classList.add('sidebar-resizing');
            const startX=event.clientX,startW=width;
            const onMove=e=>{
                width=clampW(startW+(e.clientX-startX));
                document.body.style.setProperty('--sidebar-w',width+'px');
            };
            const onUp=()=>{
                document.body.classList.remove('sidebar-resizing');
                resizer.removeEventListener('pointermove',onMove);
                resizer.removeEventListener('pointerup',onUp);
                resizer.removeEventListener('pointercancel',onUp);
                write('toolbox.sidebarWidth',width);
                window.dispatchEvent(new Event('resize'));
            };
            resizer.addEventListener('pointermove',onMove);
            resizer.addEventListener('pointerup',onUp);
            resizer.addEventListener('pointercancel',onUp);
        });
    }
    window.addEventListener('resize',()=>{
        if(collapsed)return;
        const clamped=clampW(width);
        if(clamped!==width){
            width=clamped;
            document.body.style.setProperty('--sidebar-w',width+'px');
        }
    });
    document.addEventListener('keydown',event=>{
        if((event.ctrlKey||event.metaKey)&&!event.shiftKey&&!event.altKey&&event.key.toLowerCase()==='b'){
            const tag=document.activeElement?.tagName;
            if(tag==='INPUT'||tag==='TEXTAREA'||tag==='SELECT')return;
            event.preventDefault();
            setCollapsed(!collapsed);
        }
    });
    apply();
}
initSidebar();
setExportPrivacy(getExportPrivacy());
fillAmounts('live-amount', state.kind);
fillAmounts('history-amount', 'gifts');
$('history-amount').hidden = true;
renderFilterPresets();
void bootstrap().catch(fail);
