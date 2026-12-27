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
    liveEpoch: 0, historyEpoch: 0, archiveEpoch: 0, timelineEpoch: 0, archiveNext: null, timelineNext: null,archiveOrder:'asc',timelineOrder:'asc',anchorHistory:[] };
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
        ? [['0:50','¥50 以下'],['50:100','¥50–99.99'],['100:500','¥100–499.99'],['500:1000','¥500–999.99'],['1000:2000','¥1000–1999.99'],['2000:','¥2000 起']]
        : [['free','免费'],['0.001:10','¥10 以下'],['10:50','¥10–49.99'],['50:200','¥50–199.99'],['200:1000','¥200–999.99'],['1000:','¥1000 起']];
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

function rowCard(row, canDelete=false) {
    const chat = !row.kind || row.kind === 'chat';
    const tier = chat ? '' : amountTier(row);
    const header = node('div', { class: 'row-head' });
    if (!chat) header.append(node('span', { class: 'rec-pill ' + tier },
        row.kind === 'sc' ? 'SC' : row.kind === 'guard' ? '大航海' : '礼物'));
    header.append(node('button', { class: 'user', onClick: () => void openTimeline(row).catch(fail) }, row.user || '未知用户'));
    if (row.wealthLevel > 0) header.append(node('span', { class: 'ub-wealth wl-t' + Math.min(6, Math.floor(row.wealthLevel / 10)) }, '✦ ' + row.wealthLevel));
    if (row.medalName && row.medalLevel > 0) header.append(node('span', { class: 'ub-medal md-t' + Math.min(8, Math.floor(row.medalLevel / 10)) },
        row.medalName + ' ' + row.medalLevel));
    if (guardLabels[row.guardLevel]) header.append(node('span', { class: 'rec-pill ' + guardTier(row.guardLevel) }, guardLabels[row.guardLevel]));
    if (!chat && row.price != null) header.append(node('strong', { class: 'price' }, money.format(row.price)));
    header.append(node('time', { title: when(row.time) }, timeOnly(row.time)));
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
    return node('article', { class: 'row ' + (chat ? 'comment' + chatGuard : 'rec-card ' + tier) }, header, text);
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
        const fingerprint=JSON.stringify(row);
        let entry=old.nodes.get(row.key);
        if(!entry||entry.fingerprint!==fingerprint){
            const card=rowCard(row,!live&&state.local===true);card.dataset.key=row.key;
            if(entry){if(cursor===entry.el)cursor=card;entry.el.replaceWith(card);}
            entry={el:card,fingerprint};old.nodes.set(row.key,entry);
        }
        if(entry.el===cursor)cursor=cursor.nextElementSibling;
        else el.insertBefore(entry.el,cursor);
    }
    if(!merged.length)el.append(blank(message));
    old.rows=merged;feedStates.set(target,old);
    if(live&&(near||!topKey)){if(added&&topKey)el.scrollTo({top:el.scrollHeight,behavior:'smooth'});else el.scrollTop=el.scrollHeight;old.unseen=0;}
    else if(topKey&&old.nodes.has(topKey)){const anchor=old.nodes.get(topKey).el;el.scrollTop+=anchor.getBoundingClientRect().top-offset;}
    else el.scrollTop=scroll;
    if(live&&!near&&topKey)old.unseen+=added;
    const jump=$(target+'-jump');
    if(jump){jump.hidden=!old.unseen;jump.textContent='↓ 有 '+old.unseen+' 条新消息 / 回到底部';}
}
for(const target of ['live-chats','live-records']){
    const el=$(target),jump=$(target+'-jump');
    const reset=()=>{const s=feedStates.get(target);if(s)s.unseen=0;jump.hidden=true;};
    jump.addEventListener('click',()=>{el.scrollTo({top:el.scrollHeight,behavior:'smooth'});reset();});
    el.addEventListener('scroll',()=>{if(el.scrollHeight-el.scrollTop-el.clientHeight<70)reset();});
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
    $('archive-tools').hidden=!data.local;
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
    renderAutostart();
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
                resetRollup();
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
            title, item.watched===false?node('button',{class:'subtle',onClick:()=>void api('/api/rooms',{method:'POST',body:{room:item.room}}).then(refreshRooms).catch(fail)},'监测'):edit, node('small', { class: 'room-caption', title: item.error || item.title }, item.room + ' · ' + phase));
    });
    list.replaceChildren(...(cards.length ? cards : [blank('添加要监测的直播间。')]));
    const known = [...new Set([...state.rooms.map(item => item.room), ...state.archiveRooms])];
    if(state.historyRoom&&!known.includes(state.historyRoom)){resetRollup();state.historyRoom='';state.scene='';}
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
    const notes = [];
    if (room) {
        notes.push(roomLabel(room.room), room.phase);
        if (room.verifying?.pendingEvents > 0) notes.push('待归属 ' + room.verifying.pendingEvents + ' 条');
        if (room.writeHealth?.persistenceFailed) notes.push('写入与备用落盘均失败，可能已丢失 ' + (room.writeHealth.dropped || 0) + ' 条');
        else if (room.writeHealth?.failures > 0 && (room.writeHealth.pending + room.writeHealth.spilled) > 0) notes.push('待落盘 ' + (room.writeHealth.pending + room.writeHealth.spilled) + ' 条');
        if (room.error) notes.push(room.error);
    }
    $('live-scope').replaceChildren(node('h2', {}, room ? room.title || roomLabel(room.room) : '未选择监测房间'),
        node('small', {}, room ? notes.filter(Boolean).join(' · ') : '直播数据将在开始监测后显示'));
    return room;
}
setInterval(()=>{if(state.tab==='live'&&!state.paused&&!document.hidden&&livePages.size)void refreshLive(true).catch(fail)},30000);
const livePages=new Map();
async function deltaPage(table,params,reset,epoch){
    const scope=JSON.stringify(params),old=livePages.get(table);
    const top=!reset&&old?.scope===scope&&Date.now()-old.synced<30000&&old.items[0];
    const data=await api(url('/api/'+table,top?{...params,liveWindow:1,after:top.time,afterKey:top.key,order:'asc',windowTag:old.tag}:{...params,liveWindow:1}));
    const append=top&&!data.replace;
    const items=append?[...new Map([...data.items.slice().reverse(),...old.items].map(v=>[v.key,v])).values()].slice(0,params.limit):data.items;
    if(epoch===state.liveEpoch)livePages.set(table,{scope,items,tag:data.windowTag,synced:append?old.synced:Date.now()});
    return {items,overflow:data.overflow};
}
async function refreshLive(force = false) {
    const room = liveScope();
    if (state.paused && !force) return;
    const epoch = ++state.liveEpoch;
    if (!room?.sceneId || !room.live) {
        renderRevenue('live-kpis',null);
        feed('live-chats', [], room?.enabled ? '等待直播采集。' : '当前没有正在采集的弹幕。');
        feed('live-records', [], '本场记录将在直播期间显示。');
        return;
    }
    const q = $('live-q').value.trim();
    const common = { room: room.room, scene: room.sceneId, q };
    const [chat, records, summary] = await Promise.all([
        deltaPage('chats',{ ...common, guard: $('live-guard').value, limit: 1000 },force,epoch),
        deltaPage('records',{ ...common, kind: state.kind, ...limits('live'), limit: 100 },force,epoch),
        state.paused&&!force?Promise.resolve(null):api(url('/api/stats',{room:room.room,scene:room.sceneId,summary:1}))
    ]);
    if (epoch !== state.liveEpoch || state.tab !== 'live' || state.paused && !force) return;
    if(chat.overflow||records.overflow)notice('新增消息超过实时显示上限，已跳到最新记录。完整内容可在历史页查看。');
    if(summary&&(!state.paused||force))renderRevenue('live-kpis',summary);
    feed('live-chats',chat.items,q?'没有匹配的弹幕。':'本场尚未收到弹幕。','replace',JSON.stringify([common,$('live-guard').value]));
    feed('live-records',records.items,'当前筛选条件下暂无记录。','replace',JSON.stringify([common,state.kind,limits('live')]));
}

let replayEpoch=0,monthEpoch=0;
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
    if(!room||!month)return;
    const {days}=await api(url('/api/calendar',{room,month}));
    if(epoch!==monthEpoch||room!==state.historyRoom)return;
    const max=Math.max(1,...days.map(x=>x.chats));
    const tiles=days.map((d,i)=>{
        const desc=d.day+' · '+d.chats+' 条 · '+money.format(d.yuan);
        const button=node('button',{title:desc,'aria-label':desc,onClick:()=>{
            const options=d.ids.map(id=>state.historyScenes.find(s=>s.id===id)).filter(Boolean);
            $('day-scenes').replaceChildren(node('span',{},desc),...options.map(s=>node('button',{onClick:()=>{
                $('history-scene').value=s.id;
                $('history-scene').dispatchEvent(new Event('change'));
            }},sceneLabel(s))));
        }},String(i+1),node('small',{},d.chats?d.chats.toLocaleString():d.ids.length?'开播':'·'));
        if(!i)button.style.gridColumnStart=String((new Date(month+'-01T00:00:00Z').getUTCDay()+6)%7+1);
        button.disabled=!d.ids.length&&!d.chats&&!d.yuan;
        button.style.backgroundColor='color-mix(in srgb,var(--blue) '+Math.round(55*Math.sqrt(d.chats/max))+'%,var(--card))';
        return button;
    });
    $('heatmap').replaceChildren(...Array.from('一二三四五六日',x=>node('small',{},x)),...tiles);
}
async function loadReplay(){
    const room=state.historyRoom,scene=state.scene,epoch=++replayEpoch;
    const enabled=room&&scene&&scene!=='unassigned';
    $('replay-panel').hidden=!enabled;
    for(const id of ['bin-focus','highlights','recap-events','replay-strip','recap-meta'])$(id).replaceChildren();
    if(!enabled)return;
    const d=await api(url('/api/replay',{room,scene,minutes:$('recap-step').value}));
    if(epoch!==replayEpoch||state.scene!==scene||room!==state.historyRoom)return;
    const maxC=Math.max(1,...d.bins.map(x=>x.chats)),maxY=Math.max(.0001,...d.bins.map(x=>x.yuan));
    const desc=b=>beijing(b.at)+' — '+beijing(b.to)+' · '+b.chats+' 条弹幕 · 发言 '+b.speakers+' 人（缺 UID 按昵称估计） · '+money.format(b.yuan)+' · 采集空档 '+(b.gapMs/1000)+' 秒';
    const bar=value=>{const n=node('i');n.style.height=value*100+'%';return n};
    t('recap-meta',d.step/60000+' 分钟一格 · 粉色弹幕、蓝色营收分别按峰值缩放 · 黄线空档、红线停播 · 点柱查看明细。开播前 '+d.early+' 条未绘入。');
    const bins=d.bins.map(b=>{
        const title=desc(b),btn=node('button',{class:'bin'+(b.offlineMs?' off':b.gapMs?' gap':''),title,'aria-label':title,onClick:()=>jumpBin(b,b.chats?'chats':'records').catch(fail)},bar(b.chats/maxC),bar(b.yuan/maxY));
        for(const event of ['mouseenter','focus'])btn.addEventListener(event,()=>t('bin-focus',title));
        return btn;
    });
    $('replay-strip').replaceChildren(...bins);
    t('bin-focus',desc(d.bins[0]));
    $('highlights').replaceChildren(node('strong',{},'局部峰值'),...d.peaks.map(({i,metric})=>{
        const b=d.bins[i],chat=metric==='chats';
        return node('button',{title:desc(b),onClick:()=>jumpBin(b,chat?'chats':'records').catch(fail)},beijing(b.at).split(' ').at(-1)+' · '+(chat?b.chats+' 条':money.format(b.yuan)));
    }));
    const types={SCENE_CREATED:'新场次',REOPENED:'恢复',END_OBSERVED:'观测下播',INFERRED_END:'推断结束',REVIVAL_BLOCKED:'未通过恢复验证',EVIDENCE_QUARANTINED:'证据待核实'};
    const spans=(label,list)=>list.map(([a,b])=>label+'  '+beijing(a)+' — '+beijing(b));
    t('recap-events',[...spans('采集空档',d.gaps),...spans('停播',d.offline),...d.events.map(e=>beijing(e.at)+(e.observed?'（观察时间）':' ')+(types[e.type]||e.type))].join('\n')||'无已记录事件');
}
action('recap-month',loadCalendar,'change');
action('recap-step',loadReplay,'change');
function sceneLabel(scene){
    const fmt=(v,date=true)=>{const d=new Date(v);const pad=n=>String(n).padStart(2,'0');return (date?d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate())+' ':'')+timeOnly(v);};
    const sameDay=v=>new Date(scene.startedAt).toDateString()===new Date(v).toDateString();
    const st=scene.sceneState||(scene.endedAt>0?'ENDED':scene.inferredAt>0?'INFERRED_ENDED':scene.lastLiveAt>0?'LIVE':'UNKNOWN');
    const active=st==='LIVE'&&(state.rooms.some(r=>r.sceneId===scene.id&&r.live)||(!scene.endedAt&&Date.now()-(scene.coverage?.at(-1)?.[1]||0)<=60000));
    const end=st==='ENDED'&&scene.endedAt?fmt(scene.endedAt,!sameDay(scene.endedAt))
        :st==='INFERRED_ENDED'?(scene.estimatedEndedAt?'推断结束 '+fmt(scene.estimatedEndedAt,!sameDay(scene.estimatedEndedAt)):'推断结束')
        :st==='UNKNOWN'?'状态待核实'
        :active?'直播中':'结束时间未记录（待核实）';
    return fmt(scene.startedAt)+' ~ '+end+' · '+(scene.title||'直播场次');
}
async function loadScenes() {
    const expectedRoom = state.historyRoom;
    const menu = $('history-scene');
    const scenes = expectedRoom ? (await api(url('/api/scenes', { room: expectedRoom }))).scenes : [];
    if (expectedRoom !== state.historyRoom) return;
    state.historyScenes = scenes;
    if(!expectedRoom||state.scene&&state.scene!=='unassigned'&&!scenes.some(scene=>scene.id===state.scene))state.scene='';
    menu.replaceChildren(opt('', '跨场次'), ...scenes.map(scene => opt(scene.id,
        sceneLabel(scene))),
        ...(expectedRoom ? [opt('unassigned', '未归入场次')] : []));
    if(state.previewFirst&&scenes.length){state.scene=scenes[0].id;state.previewFirst=false}
    menu.value = state.scene;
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
        ['弹幕数量',n(data?.total),history?'发言 '+n(data?.uniqueUsers)+' · 大航海弹幕 '+n(data?.guards)+' · 末分钟 '+n(data?.rate):'大航海弹幕 '+n(data?.guards)],
        ['礼物营收',yuan(r.giftYuan),n(r.gifts)+' 条礼物'],
        ['大航海营收',yuan(r.guardYuan),n(r.guards)+' 开通人次'],
        ['SC 营收',yuan(r.scYuan),n(r.sc)+' 条 SC'],
        ['总营收',yuan(r.totalYuan),n((r.gifts||0)+(r.guards||0)+(r.sc||0))+' 条营收记录']
    ];
    $(target).replaceChildren(...cards.map(([label,value,sub],i)=>node('article',{class:'glass kpi'+(i===4?' total-kpi':'')},node('small',{},label),node('b',{},value),node('small',{class:'kpi-sub'},sub))));
}
function renderStats(data, scopeKey) {
    renderRevenue('kpis',data,true);
    const rankNote=data.truncated?' · 榜单仅统计最新 '+formatter.format(data.sampleLimit||300000)+' 条弹幕（已达样本上限，全场总数未截断）'
        :(data.cachedLive&&data.updatedAt?' · 更新于 '+timeOnly(data.updatedAt):'');
    t('chart-meta','礼物 '+data.records.gifts+' · 大航海 '+data.records.guards+' · SC '+data.records.sc+' · 总营收 '+money.format(data.records.totalYuan)+rankNote);
    const peak = Math.max(1, ...data.bins.map(bin => bin.count));
    $('trend').replaceChildren(...data.bins.map(bin => {
        const when = timeOnly(bin.at);
        const fill = node('div', { class: 'bar-fill' }, node('span', { class: 'bar-count' }, String(bin.count)));
        fill.style.setProperty('--height', Math.max(3, (bin.count / peak) * 80) + '%');
        return node('div', { class: 'bar', title: when + ' · ' + bin.count + ' 条' }, node('div', { class: 'bar-track' }, fill), when);
    }));
    $('trend').setAttribute('aria-label', data.bins.map(bin => timeOnly(bin.at) + ' ' + bin.count + ' 条').join('，'));
    const rankList = (items, isEmoji) => items.length ? items.map((item, index) => node('button',
        { class: 'rank-row', title:isEmoji?(item.fullName||item.rawName||item.name):undefined, onClick: () => lookupRank(isEmoji ? 'e:' + item.key : 'w:' + item.word, data, scopeKey) },
        node('span', { class: 'rank-number' }, String(index + 1)), isEmoji ? image(item) : null,
        item.name || item.word || '表情', node('b', { class: 'count' }, formatter.format(item.count)))) : [blank('当前范围内暂无数据。')];
    $('word-rank').replaceChildren(...rankList(data.wordRank, false));
    $('emoji-rank').replaceChildren(...rankList(data.emojiRank, true));
    const scene = data.coverage;
    $('scene-details').hidden = !scene;
    if (scene) {
        t('coverage', '开播 ' + when(scene.startedAt) + ' · 采集覆盖 ' + (scene.ratio * 100).toFixed(1) + '%');
        $('title-history').replaceChildren(...(scene.titleHistory||[]).map((item,i)=>node('li',{},(i?'标题变更':'初始记录标题')+'（'+when(item.at)+'） '+item.title)));
        const period=([a,b])=>when(a)+'–'+when(b);
        $('coverage-gaps').replaceChildren(...(scene.initial?[node('li',{class:'coverage-chip gap'},'开播后尚未开始采集（'+period(scene.initial)+'）')]:[]),
            ...(scene.coverage||[]).map(r=>node('li',{class:'coverage-chip ok'},'已采集时段 '+period(r))),
            ...scene.gaps.map(r=>node('li',{class:'coverage-chip gap'},'中途采集断开/缺失 '+period(r))));
    } else t('coverage', '选择单场直播可查看采集覆盖率与标题历史。');
}
async function refreshHistory(updateFeed=true) {
    updateDeleteAvailability();
    if(updateFeed)void loadReplay().catch(fail);
    const epoch = ++state.historyEpoch;
    const params = historyParams();
    const data = await api(url('/api/stats', params));
    if (state.tab !== 'history' || epoch !== state.historyEpoch) return;
    renderStats(data, JSON.stringify(params));
    if(updateFeed)await loadArchive();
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
        ...limits('history'), rank: state.rank };
}
async function pagedFeed(prefix,target,path,args,epoch,mode,message){
    const old=feedStates.get(target);
    const ascending=state[prefix+'Order']==='asc';
    const sorted=old?.rows||[];
    const earlier=mode==='earlier', later=mode==='later';
    if(!mode){state[prefix+'Earlier']=null;state[prefix+'Later']=null;}
    const edge=earlier?(ascending?sorted[0]:sorted.at(-1)):(ascending?sorted.at(-1):sorted[0]);
    const params={...args,limit:80,order:later?'asc':'desc'};
    if(earlier){const cursor=state[prefix+'Earlier']||(edge?[edge.time,edge.key]:null);if(cursor){params.before=cursor[0];params.beforeKey=cursor[1];}}
    if(later){const cursor=state[prefix+'Later']||(edge?[edge.time,edge.key]:null);if(cursor){params.after=cursor[0];params.afterKey=cursor[1];}}
    const data=await api(url(path,params));
    if(epoch!==state[prefix+'Epoch'])return;
    const scope=JSON.stringify([args,state[prefix+'Order']]);
    const emptyMsg=!data.items.length&&data.next?(later?'当前扫描窗口内暂无匹配，点击「加载更晚」继续搜索。':'当前扫描窗口内暂无匹配，点击「加载更早」继续搜索。'):message;
    feed(target,data.items,emptyMsg,mode?'merge':'replace',scope);
    if(!mode||earlier){state[prefix+'Earlier']=data.next;$(prefix+'-more').hidden=!data.next;}
    if(later){state[prefix+'Later']=data.next;}
    $(prefix+'-newer').hidden=!((earlier&&data.items.length)||(later&&data.next));
    state[prefix+'Next']=data.next;
}
async function loadArchive(mode='') {
    const epoch=++state.archiveEpoch,args=archiveFilters(),chats=args.kind==='chats';
    if(state.tab!=='history')return;
    return pagedFeed('archive','archive-feed',chats?'/api/chats':'/api/records',{...args,kind:['chats','records'].includes(args.kind)?'':args.kind},epoch,mode,'当前筛选条件下暂无归档。');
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
function updateDeleteAvailability(){
    $('manage-scene').hidden=!(state.local&&state.historyRoom);
    t('manage-scene',state.scene?'管理/删除本场数据':'删除该房间全部归档');
}
let deleteSpec=null,deletePreview=null,deleteEpoch=0,deleteBusy=false;
const numberOfDeleted=counts=>Object.values(counts||{}).reduce((sum,value)=>sum+Number(value||0),0);
function deleteCounts(counts){return '弹幕 '+formatter.format(counts.chats||0)+' 条 · 礼物 '+formatter.format(counts.gifts||0)+' 条 · 大航海 '+formatter.format(counts.guards||0)+' 条 · SC '+formatter.format(counts.sc||0)+' 条'+(counts.scenes?' · 场次 '+counts.scenes+' 条':'');}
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
        const scene=p.scope==='room'?'全部历史场次与未归入数据':p.scene?when(p.scene.startedAt)+' — '+(p.scene.endedAt?when(p.scene.endedAt):'未记录结束')+' · '+(p.scene.title||'直播场次'):p.sceneId==='unassigned'?'未归入场次':'场次 '+p.sceneId;
        const item=p.row?(' · '+(p.row.user||'未知用户')+' · '+when(p.row.time)+' · '+String(p.row.text||'').slice(0,220)):'';
        t('delete-target',target+' · '+scene+item);
        const roomNote=p.scope==='room'?' 不影响该房间未来新开播的正常采集。'+(p.kind!=='all'?' 整房分类清理会屏蔽已有场次该类别的后续数据，直播中请改用单场分类清空。':'')+(p.watched?' 该房间仍在左侧监测列表中，如需彻底移出下拉框请同时从监测列表移除。':''):'';
        t('delete-counts','将永久删除 '+deleteCounts(p.counts)+'，并同步移除已配对的脚本猫归档。'+roomNote);
        $('delete-confirm').disabled=!numberOfDeleted(p.counts);
    }catch(error){if(epoch===deleteEpoch){t('delete-counts',error.message);$('delete-confirm').disabled=true;}}
}
async function openDeletion(spec){
    if(!state.local||deleteBusy)return;
    deleteSpec=spec;deletePreview=null;
    const bulk=['scene','room'].includes(spec.scope),whole=spec.scope==='room';
    $('delete-scope-options').hidden=!bulk;
    $('delete-kind').replaceChildren(opt('chat',whole?'仅清空该房间全部弹幕':'仅清空本场弹幕'),opt('gifts',whole?'仅清空该房间全部礼物与大航海':'仅清空本场礼物与大航海'),opt('sc',whole?'仅清空该房间全部 SC':'仅清空本场 SC'),opt('all',whole?'删除全部归档（场次 + 弹幕 + 礼物/大航海 + SC）':'删除整场全部数据'));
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
    const blob=await api(url('/api/history/backup',{file:name}),{binary:true});
    const path=URL.createObjectURL(blob),a=node('a',{href:path,download:name});
    document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(path),1500);
}
async function confirmDeletion(){
    if(!state.local||deleteBusy||!deletePreview)return;
    deleteBusy=true;$('delete-confirm').disabled=true;$('delete-kind').disabled=true;$('delete-backup').disabled=true;$('delete-cancel').disabled=true;$('delete-dismiss').disabled=true;
    try{
        const result=await api('/api/history/delete/confirm',{method:'POST',body:{previewToken:deletePreview.previewToken,confirm:true,backup:$('delete-backup').checked}});
        $('delete-dialog').close();
        notice('已删除 '+deleteCounts(result.counts)+(result.backupPath?' · 备份：'+result.backupPath:''),false,18000);
        if(result.backupPath){
            const name=result.backupPath.split(/[\\/]/).at(-1);
            $('alert').append(' ',node('button',{type:'button',class:'subtle',onClick:()=>void downloadBackup(name).catch(fail)},'下载 JSON 备份'));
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
            (kind ? '− ' : '') + word,node('button',{class:'chip-delete','aria-label':'删除 '+word,onClick:()=>void saveDictionary([edited(dictKeys[kind],dictionaryWords(dictKeys[kind]).filter(w=>w!==word).join('\n'))]).catch(fail)},'×')));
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
    t('autostart-note',value.supported===true?'登录 Windows 时自动在系统托盘后台启动并监测已启用房间，不弹出主窗口。':value.message||'未检测到桌面版 EXE，请使用桌面版开启。');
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
        ? ((network.addresses.join(' · ') || '当前未检测到 IPv4 地址') + '。请在受信任的局域网使用。')
        : '默认仅在本机开放面板。');
}

let archiveTimer, archiveEpoch=0;
function archiveSummary(result){
    const s=result.stats, lines=[];
    if(result.file)lines.push(result.file);
    if(s){
        lines.push('场次 '+s.scenes+' · 弹幕 '+s.chats.toLocaleString('zh-CN')+' · 收费及礼物记录 '+s.records.toLocaleString('zh-CN')+' · 未归场 '+s.unassigned);
        if(s.revenue.length)lines.push(s.revenue.map(r=>({gift:'礼物',guard:'大航海',sc:'SC'}[r.kind]||r.kind)+' '+money.format(r.yuan)).join(' · '));
    }
    if(result.diagnostics){
        const d=result.diagnostics;
        lines.push((result.alreadyMigrated?'备份已迁移，本次复核重复启动':'已在临时副本完成升级')+'，两次打开均通过 '+result.matchedTables.length+' 张表的比对。');
        lines.push('待关注 · 未结束 '+d.unended+' 场，场次重叠 '+d.overlap+' 组，事件越界 '+d.eventsBeyondEnd+' 场，孤立场次引用 '+d.orphans+' 组。');
    }
    return lines.join('\n');
}
function archiveBusy(busy){
    const disabled=busy||!$('archive-file').value;
    $('archive-backup').disabled=busy;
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
        const wanted=select.value;
        select.replaceChildren(...backups.map(f=>opt(f.file,when(f.created)+' · '+(f.bytes/1048576).toFixed(1)+' MiB · '+f.file.slice(-19,-7))));
        if(!backups.length)select.append(opt('','尚无备份'));
        if(backups.some(f=>f.file===wanted)&&!(task.action==='backup'&&task.state==='done'))select.value=wanted;
        t('archive-location','保存目录  '+dir);
        const bar=$('archive-progress');bar.hidden=!busy;
        if(typeof task.percent==='number'&&task.percent<100)bar.value=task.percent;else bar.removeAttribute('value');
        const label={backup:'备份已保存，快速校验通过',check:'完整性检查通过',rehearse:'迁移演练通过'}[task.action];
        t('archive-status',busy?task.stage+(typeof task.percent==='number'&&task.percent<100?' '+task.percent+'%':''):
            task.state==='failed'?'任务失败 · '+task.error:task.state==='done'?label+' · '+(task.result.durationMs/1000).toFixed(1)+' 秒':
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
const reportRequests=new Map();
function reportTable(headers,rows){
    return node('div',{class:'report-scroll'},node('table',{class:'data-report'},
        node('thead',{},node('tr',{},...headers.map(x=>node('th',{scope:'col'},x)))),
        node('tbody',{},...rows.map(row=>node('tr',{},...row.map(x=>node('td',{},x)))))));
}
function reportScope(){
    const room=$('report-room').value;
    if(!room)throw Error('请先选择房间');
    return room;
}
async function panelRequest(id,route,draw){
    const marker=Symbol();reportRequests.set(id,marker);
    t(id,'查询中…');
    try{
        const result=await api(route);
        if(reportRequests.get(id)===marker)$(id).replaceChildren(...draw(result));
    }catch(e){if(reportRequests.get(id)===marker)t(id,e.message)}
}
function openReports(){
    const known=[...new Set([...state.rooms.map(r=>r.room),...state.archiveRooms])];
    const prior=$('report-room').value;
    $('report-room').replaceChildren(...known.map(room=>opt(room,roomLabel(room))));
    $('report-room').value=[prior,state.historyRoom,state.room,...known].find(x=>known.includes(x))||'';
    if(!$('report-date').value)$('report-date').value=reportStamp(Date.now());
    return reportRoomChanged();
}
async function reportRoomChanged(){
    reportRequests.clear();
    for(const id of ['viewer-result','compare-result','report-result','compare-list'])$(id).replaceChildren();
    const room=$('report-room').value;
    if(!room){t('report-result','当前没有可分析的房间。');return}
    const d=await api(url('/api/scenes',{room}));
    if(room!==$('report-room').value)return;
    $('compare-list').replaceChildren(...d.scenes.map(s=>node('label',{},node('input',{type:'checkbox',value:s.id}),sceneLabel(s))));
}
action('report-room',reportRoomChanged,'change');
action('report-go',()=>panelRequest('report-result',url('/api/period',{room:reportScope(),period:$('report-period').value,date:$('report-date').value}),d=>{
    const max=Math.max(1,...d.trend.map(x=>x.orders));
    const bar=x=>{const meter=node('progress',{max,value:x.orders,'aria-label':x.label+' 大航海 '+x.orders+' 笔'});return node('span',{},meter,' '+x.orders+' 笔')};
    return [
        node('h2',{},reportStamp(d.from)+' 至 '+reportStamp(d.to-1)+' · 开播 '+d.starts+' 场'),
        node('p',{},d.chats+' 条弹幕 · 发言 '+d.speakers+' 人（昵称估计 '+d.estimated+'） · 归档营收 '+money.format(d.yuan)),
        node('p',{},'礼物 '+money.format(d.gift)+' · SC '+money.format(d.sc)+' · 大航海 '+money.format(d.guard)+'（'+d.orders+' 笔，已知 UID '+d.guardUids+' 个）'),
        reportTable(['北京时间','弹幕','大航海笔数','大航海金额','总营收'],d.trend.map(x=>[x.label,x.chats,bar(x),money.format(x.guard),money.format(x.yuan)]))
    ];
}));
action('compare-go',()=>{
    const p=new URLSearchParams({room:reportScope()});
    for(const box of selectAll('#compare-list input:checked'))p.append('id',box.value);
    return panelRequest('compare-result','/api/compare?'+p,d=>[
        reportTable(['开播（北京）','时长','弹幕','发言人数¹','礼物','SC','大航海','总营收'],d.rows.map(r=>[
          beijing(r.startedAt),r.duration?(r.estimatedEnd?'约 ':'')+(r.duration/60000).toFixed(1)+' 分':'未确定',r.chats,r.speakers,money.format(r.gift),money.format(r.sc),money.format(r.guard),money.format(r.yuan)])),
        node('small',{},'¹ 无 UID 的发言按场内昵称估计。')]);
});
action('viewer-go',()=>{
    const key=$('viewer-key').value.trim();
    if(!key)throw Error('请输入 UID 或完整昵称');
    return panelRequest('viewer-result',url('/api/viewer',{room:reportScope(),[$('viewer-mode').value]:key}),d=>d.people.length?[
        reportTable(['身份依据','出现过的昵称','场次','弹幕','大航海','消费总额','首次至最近（北京）'],d.people.map(x=>[
            x.uid?'UID '+x.uid:'仅同场昵称 · 低可信',x.names.join('、'),x.scenes.length,x.chats,x.orders+' 笔',money.format(x.yuan),beijing(x.first)+' — '+beijing(x.last)]))
    ]:[blank('未找到已归场记录。')]);
});
function chooseTab(tab) {
    state.tab = tab;
    if(tab==='reports')void openReports().catch(fail);
    clearTimeout(archiveTimer);
    if(tab==='settings'&&state.local){void archivePanel();void storagePanel().catch(fail)}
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
            t('sync-state', state.lastSync ? '本地服务 · 脚本猫近期已同步' : '本地服务已连接');
        };
        socket.onmessage = event => {
            const message = JSON.parse(event.data);
            if (message.type === 'rooms' || message.type === 'archive') void refreshRooms().catch(fail);
            if (message.type === 'archive') {
                t('sync-state', '本地服务 · 归档已更新');
                if (state.tab === 'history' && messageMatchesScope(message, state.historyRoom, state.scene)) {
                    const directEndedHit = historyViewingEnded() && Array.isArray(message.scenes) && message.scenes.includes(state.scene);
                    scheduleRefresh(directEndedHit ? 1200 : 5000, directEndedHit);
                }
            }
            if(message.type==='deletions'){livePages.clear();void refreshDeletionViews().catch(fail);}
            if(message.type==='autostart'&&state.local)void refreshAutostart().catch(fail);
            if(message.type==='account'&&state.local)void api('/api/account').then(value=>{state.account=value;showAccount();}).catch(fail);
            if (message.type === 'events') {
                if (state.tab === 'live' && messageMatchesScope(message, state.room)) scheduleRefresh();
                else if (state.tab === 'history' && messageMatchesScope(message, state.historyRoom, state.scene)) {
                    const directEndedHit = historyViewingEnded() && Array.isArray(message.scenes) && message.scenes.includes(state.scene);
                    scheduleRefresh(directEndedHit ? 1200 : 5000, directEndedHit);
                }
            }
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
async function storagePanel(body){
    const data=await api('/api/storage',body?{body,method:'POST'}:{});
    $('period').value=String(data.hours);
    for(const id of ['move-db','restore-db'])$(id).disabled=data.allowSwitch===false;
    t('db-state',['当前归档目录  '+data.dir,data.previous&&'上次目录  '+data.previous,data.error,data.lastAutoError,
      data.pending&&(data.pending.file?'待恢复 '+data.pending.file:'待迁移')+' → '+data.pending.target].filter(Boolean).join('\n'));
}
action('save-period',()=>storagePanel({action:'schedule',hours:Number($('period').value)}));
action('cancel-db',()=>storagePanel({action:'cancel'}));
for(const mode of ['move','restore'])action(mode+'-db',async()=>{
    const target=$('new-dir').value.trim(),file=$('archive-file').value;
    if(!target||mode==='restore'&&!file)throw Error('请填写新目录，恢复时需选择备份');
    if(await confirmDialog('下次启动时'+(mode==='restore'?'从 '+file+' 恢复，较新的记录只保留在原库':'迁移当前归档')+'。切换到 '+target+'？',mode==='restore'?'恢复归档':'迁移归档'))
        return storagePanel({action:mode,target,file,confirm:true});
});
action('audit',async()=>{
    t('audit-output','正在核对索引和查询计划…');
    const d=await api('/api/audit');
    const size=x=>x==null?'未知':(x/1048576).toFixed(2)+' MiB';
    t('audit-output',['总计 '+size(d.bytes)+' · 空闲 '+size(d.free)+' · '+d.method,
      ...d.objects.map(x=>x.name+'   '+size(x.bytes)),...d.plans.map(x=>x.ms+' ms  '+x.plan.join(' / '))].join('\n'));
});
let rollupEpoch=0;
function resetRollup(){
    rollupEpoch++;
    t('rollup-result','');
    $('calculate-rollup').disabled=false;
}
action('calculate-rollup',async()=>{
    const room=state.historyRoom;
    if(!room)throw Error('请先选择房间');
    t('rollup-result','正在合并全部场次…');
    const epoch=++rollupEpoch;
    $('calculate-rollup').disabled=true;
    let r;
    try{r=await api(url('/api/aggregate',{room}))}
    catch(e){
        if(epoch===rollupEpoch&&room===state.historyRoom)t('rollup-result',e.message);
        return;
    }finally{if(epoch===rollupEpoch)$('calculate-rollup').disabled=false}
    if(epoch!==rollupEpoch||room!==state.historyRoom)return;
    t('rollup-result',['房间 '+room+' · '+r.scenes+' 场 · '+r.total+' 条弹幕 · 发言身份 '+r.uniqueUsers+'（其中昵称估计 '+r.estimated+'）',
      '全量词频前 20  '+r.wordRank.map(x=>x.word+' ×'+x.count).join('  '),
      '全量表情前 20  '+r.emojiRank.map(x=>x.name+' ×'+x.count).join('  ')].join('\n'));
});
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
    const additions = parseCustomList(word);
    if (!additions.length) { notice('请输入 1–24 字符的有效词条', true); return; }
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
    view.replaceChildren(blank('正在查询 B 站表情目录…'));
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
    catch {
        const area = node('textarea', { readonly: 'readonly', class: 'sr-only' }, token);
        document.body.append(area); area.select();
        const copied = document.execCommand?.('copy');
        area.remove();
        if (copied) notice('配对 Token 已复制');
        else notice('无法自动复制，请手动选择以下 Token：' + token, false, 15000);
    }
});
action('pause', () => {
    state.paused = !state.paused;
    t('pause', state.paused ? '继续刷新' : '暂停刷新');
    if (!state.paused) return refreshLive();
});
for (const id of ['live-q','live-guard','live-amount']) action(id, () => {limits('live');return refreshLive(true);}, id === 'live-q' ? 'input' : 'change');
for (const button of selectAll('#live-kind button')) button.addEventListener('click', () => {
    state.kind = button.dataset.kind;
    for (const item of selectAll('#live-kind button')) item.classList.toggle('selected', button === item);
    t('record-title', button.textContent);
    fillAmounts('live-amount', state.kind);
    void refreshLive(true).catch(fail);
});
action('history-room', () => {
    state.historyRoom = $('history-room').value;
    resetRollup();
    state.scene = '';
    resetRank();
    return loadScenes();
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
    return loadArchive();
}, 'change');
action('history-amount', () => loadArchive(), 'change');
let historySearch;
$('history-q').addEventListener('input', () => {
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
        if(key==='all'&&!(typeof confirmDialog==='function'?await confirmDialog('清空全部房间号和主播 UID 输入历史？监测房间及直播归档不受影响。','清空输入历史'):confirm('清空全部房间号和主播 UID 输入历史？监测房间及直播归档不受影响。')))return;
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
fillAmounts('live-amount', state.kind);
fillAmounts('history-amount', 'gifts');
$('history-amount').hidden = true;
void bootstrap().catch(fail);
