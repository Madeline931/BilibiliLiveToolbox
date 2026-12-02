// ==UserScript==
// @name         B站直播 · 弹幕统计助手
// @namespace    emote-lab.bilibili
// @version      1.0.1
// @description  统计本页观察到的弹幕、口令及表情，支持搜索和导出 CSV。
// @match        https://live.bilibili.com/*
// @run-at       document-end
// @inject-into  content
// @noframes
// @grant        GM_registerMenuCommand
// ==/UserScript==
(() => {
  'use strict';
  if (document.getElementById('emote-lab-chat-stats')) return;
  const LIST = '#chat-items, #chat-history-list, .chat-history-list';
  const ROW = '.chat-item[data-danmaku], .chat-item.danmaku-item, .chat-item.chat-emoticon, .danmaku-item[data-danmaku]';
  const LIMIT = 20000;
  const roomNumber = () => location.pathname.match(/^\/(?:blanc\/)?(\d+)\/?$/)?.[1] || '';
  const clock = t => new Date(t).toLocaleTimeString('zh-CN', {hour12:false});
  const normalize = text => text.normalize('NFKC').trim().replace(/\s+/g, ' ');
  function emojiType(token) {
    if (/^room_\d+_\d+$/i.test(token)) return '房间';
    if (/^\[?UPOWER_\d+_/i.test(token)) return '充电';
    if (/^\[?UP_\d+_/i.test(token)) return '粉丝团';
    return '未分类';
  }
  function readMessage(row) {
    const kind = row.getAttribute('data-type');
    if (kind && !/^(0|1|danmaku|danmu|danmu_msg)$/i.test(kind)) return null;
    const content = row.querySelector('.danmaku-item-right .danmaku-content, .danmaku-content, .danmaku-item-right .text, .danmaku-item-right');
    const text = (row.getAttribute('data-danmaku') || content?.textContent || '').trim();
    const images = (content || row).querySelectorAll('img');
    const emojis = [];
    const tokens = text.match(/\[(?:UPOWER|UP)_\d+_[^\]\n]{1,100}\]/gi) || [];
    const identified = new Map();
    for (const token of tokens) {
      emojis.push(token);
      identified.set(token,(identified.get(token)||0)+1);
    }
    for (const img of images) {
      if (img.closest('.fans-medal-item, .user-name, .user-info') || /medal|avatar|badge|guard-icon/i.test(img.className)) continue;
      const name = (img.alt || img.title || '').trim();
      if (!content && !img.closest('.emoticon,.emote') && !/^\[.+\]$/.test(name) && !row.matches('.chat-emoticon')) continue;
      if (!name && !row.matches('.chat-emoticon') && !img.closest('.emoticon,.emote')) continue;
      const label = name || '无名称表情';
      if (identified.get(label)>0) identified.set(label,identified.get(label)-1);
      else emojis.push(label);
    }
    if (kind==='1' || row.matches('.chat-emoticon')) {
      const nativeId=row.getAttribute('data-emoticon-unique') || text;
      if (/^room_\d+_\d+$/i.test(nativeId)) emojis.splice(0,emojis.length,nativeId);
      else if (!emojis.length) emojis.push(text || '无名称表情');
    }
    if (!text && !emojis.length) return null;
    return {text:text || emojis.join(' '), emojis,
      user:row.getAttribute('data-uname') || '',
      id:row.getAttribute('data-dmid') || row.getAttribute('data-msg-id') || '',
      stamp:row.getAttribute('data-timestamp') || ''};
  }
  const host=document.createElement('div');
  host.id='emote-lab-chat-stats';
  host.style.cssText='position:fixed!important;left:64px!important;bottom:24px!important;z-index:2147483647!important;visibility:visible!important;opacity:1!important;pointer-events:auto!important';
  const ui=host.attachShadow({mode:'open'});
  function element(tag, attributes, ...children) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
    node.append(...children);
    return node;
  }
  ui.append(element('style', {}, ':host{font:14px/1.5 system-ui,"Microsoft YaHei",sans-serif;color:#193b44}*{box-sizing:border-box}button,input,textarea,select{font:inherit}button{cursor:pointer;background:white;color:#175c57;border:1px solid #bfd6d2;border-radius:7px;padding:4px 9px}button:focus-visible,input:focus-visible,textarea:focus-visible{outline:2px solid #14766c}#toggle{background:#185f58;color:white;border:0;border-radius:18px;padding:7px 14px}section{width:min(350px,92vw);max-height:68vh;overflow:auto;background:white;border:1px solid #b7cfca;box-shadow:0 6px 26px #14333335;border-radius:12px;padding:14px;margin-bottom:7px}h2{font-size:17px;margin:0}h3{font-size:14px;margin:10px 0 2px}small{color:#536c72;display:block}input,textarea{width:100%;border:1px solid #c1d2ce;border-radius:5px;padding:5px}#summary{font-size:15px;font-weight:650;margin:7px 0}#bars{height:32px;display:flex;align-items:end;gap:4px}#bars i{flex:1;background:#48aa97;min-height:1px}.line{padding:4px 0;border-bottom:1px solid #edf1f1;overflow-wrap:anywhere}ol{padding-left:22px;margin:3px 0}label{display:block;margin-top:7px}.actions{margin-top:8px}summary{cursor:pointer}section[hidden]{display:none!important}'));
  ui.append(
    element('section', {hidden:''},
      element('h2', {}, '直播弹幕统计'), element('small', {id:'scope'}),
      element('div', {id:'summary'}), element('h3', {}, '近十分钟'),
      element('div', {id:'bars'}), element('small', {id:'trend'}),
      element('h3', {}, '表情排行'), element('ol', {id:'rank'}),
      element('details', {}, element('summary', {}, '设置抽奖口令'),
        element('label', {}, '每行一个，按整条弹幕匹配', element('textarea', {id:'rules', rows:'3'})),
        element('button', {id:'apply', type:'button'}, '保存本房间口令')),
      element('label', {}, '弹幕搜索', element('input', {id:'search', placeholder:'输入文字或昵称'})),
      element('div', {id:'recent'}), element('div', {class:'actions'},
        element('button', {id:'csv', type:'button'}, '导出本次记录 CSV')),
      element('small', {id:'note'})),
    element('button', {id:'toggle', type:'button', 'aria-expanded':'false'}, '弹幕统计'));
  function mount() {
    const parent = document.fullscreenElement || document.documentElement;
    if (parent && host.parentElement !== parent) parent.append(host);
    host.style.setProperty('display', roomNumber() ? 'block' : 'none', 'important');
  }
  document.addEventListener('fullscreenchange', mount);
  const $=s=>ui.querySelector(s);
  const panel=$('section'), rules=$('#rules'), query=$('#search');
  let room='', store, list, observer, seenNodes, idRecords, ruleset=new Set();
  const sessions=new Map();
  function switchRoom(id) {
    observer?.disconnect(); list=null;room=id;host.hidden=!id;
    seenNodes=new WeakMap();
    if (!id) return;
    if (!sessions.has(id)) sessions.set(id,{records:[],total:0,started:Date.now(),rules:''});
    store=sessions.get(id);
    try {store.rules=localStorage.getItem('emote-lab:chat-rules:'+id) ?? store.rules;} catch {}
    rules.value=store.rules; ruleset=parseRules(rules.value);query.value='';
    idRecords=new Map(store.records.filter(r=>r.id).map(r=>[r.id,r]));
    $('#note').textContent='刷新前可导出，最多保留最近 20,000 条。';
  }
  function parseRules(t){return new Set(t.split(/\r?\n/).map(normalize).filter(Boolean));}
  function observeRow(row,baseline=false){
    const m=readMessage(row);if(!m)return;
    const key=m.id||JSON.stringify([m.user,m.stamp,m.text]);
    const old=seenNodes.get(row);
    const enriched=old?.record && !old.record.id && m.id && old.record.text===m.text &&
      old.record.user===m.user && old.record.stamp===m.stamp;
    if(!baseline && (old?.key===key || enriched)){
      if(enriched){old.key=key;old.record.id=m.id;idRecords.set(m.id,old.record);}
      if(old.record && m.emojis.length)old.record.emojis=m.emojis;
      return;
    }
    if(baseline || (m.id && idRecords.has(m.id))){seenNodes.set(row,{key,record:idRecords.get(m.id)});return;}
    const record={...m,time:Date.now()};
    store.records.push(record);store.total++;
    if(m.id)idRecords.set(m.id,record);
    seenNodes.set(row,{key,record});
    if(store.records.length>LIMIT){
      const removed=store.records.splice(0,1000);
      for(const r of removed)if(r.id)idRecords.delete(r.id);
    }
  }
  function bind(){
    const id=roomNumber();if(id!==room || !store)switchRoom(id);
    mount();
    if(!id)return;
    const next=document.querySelector('#chat-items') || document.querySelector(LIST);
    if(next===list)return;
    observer?.disconnect();list=next;if(!list)return;
    list.querySelectorAll(ROW).forEach(row=>observeRow(row,true));
    observer=new MutationObserver(changes=>{
      if(roomNumber()!==room)return;
      const rows=new Set();
      function collect(node){
        const el=node.nodeType===1?node:node.parentElement;
        if(!el)return;
        const own=el.closest(ROW);
        if(own)rows.add(own);
        else if(node.nodeType===1)el.querySelectorAll(ROW).forEach(row=>rows.add(row));
      }
      for(const c of changes){
        if(c.type==='childList'){
          const parent=c.target.closest?.(ROW);if(parent)rows.add(parent);
          c.addedNodes.forEach(collect);
        }else collect(c.target);
      }
      for(const row of rows)if(row.closest(LIST))observeRow(row);
    });
    observer.observe(list,{childList:true,subtree:true,characterData:true,attributes:true,
      attributeFilter:['data-danmaku','data-dmid','data-msg-id','alt','title']});
  }
  function summary(records,t,rules){
    const bins=Array(10).fill(0),freq=new Map();let chants=0,rate=0;
    for(const r of records){
      if(rules.has(normalize(r.text)))chants++;
      const age=t-r.time;
      if(age>=0 && age<600000){bins[9-Math.floor(age/60000)]++;if(age<60000)rate++}
      for(const emoji of r.emojis)freq.set(emoji,(freq.get(emoji)||0)+1);
    }
    return {bins,chants,rate,rank:[...freq].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0])).slice(0,6)};
  }
  function render(){
    if(!room || panel.hidden)return;
    const records=store.records,s=summary(records,Date.now(),ruleset);
    $('#scope').textContent='房间 '+room+' · '+clock(store.started)+' 开始 · '+(list?'已连接聊天列表':'正在等待聊天列表');
    $('#summary').textContent='累计 '+store.total+' 条 · 近一分钟 '+s.rate+' 条';
    $('#trend').textContent='保留记录中：普通 '+(records.length-s.chants)+' 条 · 口令 '+s.chants+' 条';
    const bar=$('#bars');bar.replaceChildren();const max=Math.max(1,...s.bins);
    s.bins.forEach((n,i)=>{const b=document.createElement('i');b.style.height=(30*n/max)+'px';b.title=(10-i)+' 分钟区间：'+n+' 条';bar.append(b)});
    const rank=$('#rank');rank.replaceChildren();
    for(const [name,count] of s.rank){const li=document.createElement('li');li.textContent=name+' · '+emojiType(name)+' · '+count+' 次';rank.append(li)}
    if(!s.rank.length)rank.textContent='尚未识别到表情';
    const recent=$('#recent'), term=normalize(query.value).toLowerCase();recent.replaceChildren();
    let shown=0;
    for(let i=records.length-1;i>=0 && shown<6;i--){
      const r=records[i];if(term&&!normalize(r.user+' '+r.text).toLowerCase().includes(term))continue;
      const line=document.createElement('div');line.className='line';line.textContent=clock(r.time)+' '+(r.user?r.user+' · ':'')+r.text;recent.append(line);shown++;
    }
    if(!shown)recent.textContent=term?'没有匹配记录':'等待新弹幕';
    $('#csv').disabled=!records.length;
  }
  function csvCell(value){
    let s=String(value);if(/^[\s]*[=+@\-\t\r]/.test(s))s="'"+s;
    return '"'+s.replaceAll('"','""')+'"';
  }
  $('#csv').onclick=()=>{
    const cells=[['房间','本机观察时间','昵称','弹幕','分类','表情']];
    for(const r of store.records)cells.push([room,new Date(r.time).toISOString(),r.user,r.text,ruleset.has(normalize(r.text))?'口令':'普通',r.emojis.join(' ')]);
    const blob=new Blob(['\uFEFF',cells.map(row=>row.map(csvCell).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'});
    const url=URL.createObjectURL(blob), a=document.createElement('a');a.href=url;a.download='B站弹幕-'+room+'-'+Date.now()+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),3000);
  };
  $('#apply').onclick=()=>{store.rules=rules.value;ruleset=parseRules(store.rules);
    try{localStorage.setItem('emote-lab:chat-rules:'+room,store.rules);$('#note').textContent='口令已保存，保留记录已重新分类。'}
    catch{$('#note').textContent='口令已在本页生效。'}render();};
  $('#toggle').onclick=()=>{panel.hidden=!panel.hidden;$('#toggle').setAttribute('aria-expanded',String(!panel.hidden));render();};
  query.oninput=render;
  $('#csv').title='导出本标签页此房间保留的最近最多 20,000 条记录；刷新前请导出。';
  $('#note').textContent='刷新前可导出，最多保留最近 20,000 条。';
  if (typeof GM_registerMenuCommand === 'function') {
    GM_registerMenuCommand('打开弹幕统计面板', () => {
      if (!roomNumber()) return;
      mount();
      panel.hidden = false;
      $('#toggle').setAttribute('aria-expanded', 'true');
      bind();render();
    });
  }
  bind();setInterval(()=>{bind();render();},1500);
})();
