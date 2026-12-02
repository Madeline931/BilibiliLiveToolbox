// ==UserScript==
// @name         B站直播 · 红包与抽奖提醒
// @namespace    emote-lab.bilibili
// @version      1.0.1
// @description  提醒当前直播间可见的红包、天选和抽奖活动，可定位网页入口。
// @match        https://live.bilibili.com/*
// @run-at       document-end
// @inject-into  content
// @noframes
// @grant        GM_registerMenuCommand
// ==/UserScript==
(() => {
  'use strict';
  if (document.getElementById('emote-lab-events')) return;
  const known='.anchor-lottery-entry,.popularity-red-envelope-entry';
  const notice='[role="alert"],[role="status"],.convention-msg';
  const controls='button,a[href],[role="button"]';
  const ignore='#chat-items,#chat-history-list,.chat-history-list,.chat-item,.danmaku-item,.web-player-danmaku,[contenteditable="true"]';
  const candidates=known+','+notice+','+controls+',[role="dialog"]';
  const positive=/天选时刻|天选福袋|直播红包|礼物红包|人气红包|抢红包|领取红包|参与抽奖|立即抽奖/;
  const expired=/已结束|已过期|已抢完|已领完|获奖记录|中奖记录|抽奖记录|红包记录|发红包|发起抽奖|发起天选|创建抽奖/;
  const key='emote-lab:event-free-only';
  const roomNumber=()=>location.pathname.match(/^\/(?:blanc\/)?(\d+)\/?$/)?.[1]||'';
  function label(node){return [node.getAttribute('aria-label'),node.title,node.innerText].filter(Boolean).join(' ').replace(/\s+/g,' ').trim().slice(0,360)}
  function visible(node){if(!node?.isConnected || !node.getClientRects().length || node.closest('[hidden],[aria-hidden="true"]'))return false;
    const css=getComputedStyle(node);return css.visibility!=='hidden'&&css.display!=='none'&&css.opacity!=='0';}
  function termsOf(text){
    const paid=/(?:付费|消耗|赠送|需送|需赠|送出|投喂|支付).{0,12}(?:电池|礼物|金瓜子)|需(?:要)?付费|需(?:要)?送礼/.test(text);
    const free=/免费(?:参与|抽奖|领取|加入)|无需(?:付费|消费|送礼)|参与条件[：: ]*免费/.test(text);
    const follow=/需(?:要)?关注|关注(?:主播)?后(?:即可)?参与|参与条件[：: ]*关注/.test(text);
    return {free:free&&!paid,label:[paid?'需付费或送礼':free?'页面标明免费':'费用待确认',follow?'需关注':''].filter(Boolean).join(' · ')};
  }
  function remaining(text){
    const t=text.match(/(?:倒计时|剩余|距开奖|开奖倒计时)\s*[：:]?\s*(\d{1,3}[:：]\d{2}(?:[:：]\d{2})?|\d+\s*分(?:钟)?(?:\s*\d+\s*秒)?|\d+\s*秒)/) ||
      text.match(/(\d{1,3}[:：]\d{2}(?:[:：]\d{2})?|\d+\s*秒)\s*后开奖/);
    return t?t[1]:'';
  }
  function check(node){
    const isKnown=node.matches(known);
    const isNotice=node.matches(notice) && !node.matches('.danmaku-item');
    if(node.closest(ignore) && !isNotice)return null;
    if(!visible(node))return null;
    const own=label(node);
    if(expired.test(own))return null;
    if(!isKnown&&!positive.test(own))return null;
    const container=node.closest(known+',[role="dialog"]') || node;
    const text=label(container);
    if(expired.test(text))return null;
    const kind=node.matches('.popularity-red-envelope-entry')||/红包/.test(text)?'直播红包':
      node.matches('.anchor-lottery-entry')||/天选/.test(text)?'天选活动':'直播抽奖';
    let entry=null;
    if(!isNotice){
      if(isKnown||node.matches(controls))entry=node;
      else entry=[...node.querySelectorAll(controls)].find(n=>visible(n)&&/参与|领取|抢红包|抽奖/.test(label(n)))||null;
    }
    if(entry?.matches(':disabled,[aria-disabled="true"]'))entry=null;
    const match=text.match(/(?:奖品|奖励)[：:]\s*([^，。；|]{1,40})/);
    const prize=match?match[1].split(/倒计时|剩余|参与条件|距开奖|立即参与/)[0].trim():'';
    const stamp=remaining(text);
    return {kind,terms:termsOf(text),stamp,entry,prize,text};
  }
  const host=document.createElement('div');host.id='emote-lab-events';
  host.style.cssText='position:fixed!important;left:160px!important;bottom:24px!important;z-index:2147483647!important;visibility:visible!important;opacity:1!important;pointer-events:auto!important';
  const ui=host.attachShadow({mode:'open'});
  function element(tag, attributes, ...children) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
    node.append(...children);
    return node;
  }
  ui.append(element('style', {}, ':host{font:14px/1.5 system-ui,"Microsoft YaHei",sans-serif;color:#443342}*{box-sizing:border-box}button,input{font:inherit}button{border:1px solid #dcbfcb;border-radius:7px;padding:4px 10px;background:#fff;color:#84415d;cursor:pointer}button:disabled{color:#817880;cursor:default}#toggle{background:#84415d;color:white;border:0;border-radius:18px;padding:7px 14px}section{position:absolute;bottom:40px;left:-146px;width:min(330px,92vw);max-height:64vh;overflow:auto;background:white;border-radius:12px;border:1px solid #dbc8d2;box-shadow:0 6px 26px #44223430;padding:14px}h2{font-size:17px;margin:0 0 6px}.item{padding:8px 0;border-top:1px solid #ecdfe6}small{display:block;color:#756570}label{display:block;margin:7px 0}section[hidden]{display:none!important}'));
  ui.append(
    element('section', {hidden:''}, element('h2', {}, '本房间活动提醒'),
      element('small', {id:'source'}), element('label', {},
        element('input', {id:'free', type:'checkbox'}), ' 只提醒页面明确标为免费的活动'),
      element('div', {id:'list'})),
    element('button', {id:'toggle', type:'button', 'aria-expanded':'false'}, '活动提醒'));
  function mount() {
    const parent = document.fullscreenElement || document.documentElement;
    if (parent && host.parentElement !== parent) parent.append(host);
    host.style.setProperty('display', roomNumber() ? 'block' : 'none', 'important');
  }
  document.addEventListener('fullscreenchange', mount);
  const $=s=>ui.querySelector(s),panel=$('section'),free=$('#free'),toggle=$('#toggle');
  try{free.checked=localStorage.getItem(key)==='1'}catch{}
  let room='',seen=new Map(),items=[],labelled='',titleTimer;
  function clearTitle(){
    clearTimeout(titleTimer);
    if(labelled && document.title.startsWith(labelled))document.title=document.title.slice(labelled.length);
    labelled='';
  }
  function alertOnce(item){
    clearTitle();labelled='【'+item.kind+' · '+room+'】';document.title=labelled+document.title;
    titleTimer=setTimeout(clearTitle,15000);
  }
  function draw(){
    const filtered=items.filter(x=>!free.checked||x.terms.free);
    toggle.textContent=filtered.length?'活动提醒 · '+filtered.length:'活动提醒';
    if(panel.hidden)return;
    $('#source').textContent='房间 '+room+' · 识别当前网页可见入口与活动提示';
    const list=$('#list');list.replaceChildren();
    if(!filtered.length){list.textContent=free.checked?'尚未发现明确标为免费的活动。':'尚未识别到网页活动。';return;}
    for(const item of filtered){
      const box=document.createElement('div');box.className='item';
      const heading=document.createElement('strong');heading.textContent=item.kind+(item.prize?' · '+item.prize:'');
      const detail=document.createElement('small');detail.textContent=item.terms.label+' · '+(item.stamp?'页面倒计时 '+item.stamp:'开奖时间待确认');
      const go=document.createElement('button');go.type='button';go.disabled=!item.entry;go.textContent=item.entry?'定位网页入口':'仅发现活动提示';
      go.onclick=()=>{
        const el=item.entry;
        if(room!==roomNumber()||!visible(el)){scan();return;}
        el.scrollIntoView({block:'center',inline:'nearest',behavior:'smooth'});
        el.animate?.([{outline:'4px solid #ef557b'},{outline:'4px solid transparent'},{outline:'4px solid #ef557b'}],{duration:1700,iterations:2});
      };
      box.append(heading,detail,go);list.append(box);
    }
  }
  function scan(){
    const id=roomNumber();
    if(id!==room){clearTitle();seen.clear();room=id;items=[];}
    host.hidden=!id;mount();if(!id)return;
    const found=new Map(), now=Date.now();
    for(const node of document.querySelectorAll(candidates)){
      const item=check(node);if(!item)continue;
      const eventKey=item.kind+'|'+item.prize;
      const old=found.get(eventKey);
      if(!old)found.set(eventKey,item);
      else{
        if(!old.entry && item.entry)old.entry=item.entry;
        if(item.text.length>old.text.length){old.terms=item.terms;old.text=item.text;}
        if(!old.stamp)old.stamp=item.stamp;
      }
    }
    items=[...found.values()];
    for(const [k,item] of found){
      let last=seen.get(k);
      if(!last||now-last.time>90000)last={notified:false};
      if(!last.notified&&(!free.checked||item.terms.free)){alertOnce(item);last.notified=true;}
      last.time=now;seen.set(k,last);
    }
    for(const [k,v] of seen)if(now-v.time>90000)seen.delete(k);
    draw();
  }
  free.onchange=()=>{try{localStorage.setItem(key,free.checked?'1':'0')}catch{}scan();};
  toggle.onclick=()=>{panel.hidden=!panel.hidden;toggle.setAttribute('aria-expanded',String(!panel.hidden));if(!panel.hidden)clearTitle();scan();};
  if (typeof GM_registerMenuCommand === 'function') {
    GM_registerMenuCommand('打开活动提醒面板', () => {
      if (!roomNumber()) return;
      mount();
      panel.hidden = false;
      $('#toggle').setAttribute('aria-expanded', 'true');
      clearTitle();scan();
    });
  }
  scan();setInterval(scan,3000);
})();
