'use strict';
const {badInput,roomFor,endpoint,identity,totals,record,top,ratio,rounded}=require('./analysis-common.cjs');
const {rangesUnion,dataOf}=require('./db.cjs');
const {emojiKey,normalize,fullEmojiName}=require('./emojis.cjs');
const SE=require('./scene-evidence.cjs');

const minute=60000,day=86400000,zone=8*3600000;
function dateKey(time){return new Date(time+zone).toISOString().slice(0,10)}
function monthBounds(month){
 if(!/^(19|20)\d\d-(0[1-9]|1[012])$/.test(month))throw badInput('月份无效');
 const d=new Date(month+'-01T00:00:00Z');
 const from=d.getTime()-zone;d.setUTCMonth(d.getUTCMonth()+1);
 return [from,d.getTime()-zone];
}
function calendar(a,p){
 const room=roomFor(a,p),month=p.get('month');
 if(!room)throw badInput('请选择房间');
 const [from,to]=monthBounds(month);
 const days=[];
 for(let t=from;t<to;t+=day)days.push({day:dateKey(t),ids:[],chats:0,yuan:0});
 const at=t=>days[Math.floor((t-from)/day)];
 for(const s of a.rows('SELECT id,startedAt FROM scenes WHERE room=? AND startedAt>=? AND startedAt<? ORDER BY startedAt',room,from,to))at(s.startedAt).ids.push(s.id);
 for(const [table,col,expr] of [['chats','chats','count(*)'],['records','yuan','round(sum(price),4)']]){
   for(const r of a.rows('SELECT CAST((time-?)/86400000 AS INTEGER) i,'+expr+' n FROM '+table+" WHERE room=? AND time>=? AND time<? AND sceneId!='unassigned' GROUP BY i",from,room,from,to))days[r.i][col]=r.n;
 }
 // Overnight broadcasts can have activity on a day with no start.
 for(const s of a.rows('SELECT id,startedAt,max(endedAt,lastLiveAt) stop FROM scenes WHERE room=? AND startedAt<? AND max(endedAt,lastLiveAt)>=?',room,to,from)){
   for(let t=Math.max(from,Math.floor((s.startedAt+zone)/day)*day-zone)+ (s.startedAt<from?0:day);t<to&&t<=s.stop;t+=day)at(t).ids.push(s.id);
 }
 return {month,days};
}
function sceneBounds(a,room,id,minutesParam){
 const raw=room&&a.one('SELECT payload FROM scenes WHERE room=? AND id=?',room,id);
 if(!raw)throw badInput('未找到本房间场次');
 const sc=JSON.parse(raw.payload),from=sc.startedAt;
 const last=table=>a.one('SELECT max(time) t FROM '+table+' WHERE room=? AND sceneId=?',room,id).t||0;
 const events=a.sceneEvents(room,id).map(e=>({...JSON.parse(e.details||'{}'),type:e.type,reason:e.reason||'',at:e.occurredAt||e.observedAt,observed:!e.occurredAt}));
 for(const {title,at} of sc.titleHistory||[])events.push({type:'TITLE',group:'title',title:'标题变更',detail:title,at});
 events.sort((x,y)=>x.at-y.at);
 const samples=a.rows('SELECT * FROM scene_metrics WHERE room=? AND sceneId=? ORDER BY bucketAt',room,id);
 const coverage=rangesUnion(sc.coverage||[]);
 const stop=Math.max(from,endpoint(sc).end||Math.max(sc.lastLiveAt||0,coverage.at(-1)?.[1]||0));
 const end=Math.max(stop,samples.at(-1)?.updatedAt||0,events.reduce((n,e)=>Math.max(n,Math.min(e.at,stop+60000)),0),last('chats'),last('records'));
 const reqMin=+minutesParam;
 const step=Math.max(([1,5,15,30].includes(reqMin)?reqMin:1),Math.ceil((end-from+1)/minute/3000))*minute;
 const binCount=Math.floor((end-from)/step)+1;
 return {sc,from,stop,end,step,binCount,events,samples,coverage};
}
function replay(a,p){
 const room=roomFor(a,p),id=p.get('scene');
 const {sc,from,stop,end,step,binCount,events,samples,coverage}=sceneBounds(a,room,id,p.get('minutes'));
 const bins=Array.from({length:binCount},(_,i)=>({at:from+i*step,to:Math.min(end,from+(i+1)*step-1),chats:0,speakers:0,yuan:0,records:0}));
 let likes=null,dipLast=null;
 for(const m of samples){
   const b=bins[Math.floor((m.bucketAt-from)/step)];if(!b)continue;
   for(const k of ['online','onlineRank','watched'])if(m[k]!=null)b[k]=Math.max(b[k]||0,m[k]);
   if(m.likeCount!=null){
     if(likes==null){
       likes=m.likeCount;
       dipLast=null;
     }else if(m.likeCount>=likes){
       b.likes=(b.likes||0)+(m.likeCount-likes);
       likes=m.likeCount;
       dipLast=null;
     }else if(dipLast!=null&&m.likeCount>dipLast){
       // Confirmed counter reset followed by genuine upward ticks.
       b.likes=(b.likes||0)+(m.likeCount-dipLast);
       likes=m.likeCount;
       dipLast=null;
     }else{
       // Single drop or stale/out-of-order sample: hold high-water mark to prevent double-counting on bounce-back.
       dipLast=m.likeCount;
     }
   }
 }
 const gaps=[];let cursor=from;
 for(const [x,y] of coverage){
   const l=Math.max(from,x),r=Math.min(stop,y);
   if(r<=l)continue;
   if(l>cursor)gaps.push([cursor,l]);cursor=Math.max(cursor,r);
 }
 if(cursor<stop)gaps.push([cursor,stop]);
 const offline=rangesUnion(sc.offlineIntervals||[]);
 const overlap=(list,b)=>list.reduce((v,[l,r])=>v+Math.max(0,Math.min(r,b.to+1)-Math.max(l,b.at)),0);
 const users=new Set();let prior=-1,early=0;
 for(const row of a.sql('SELECT time,room,uid,user FROM chats WHERE room=? AND sceneId=? ORDER BY time,key').iterate(room,id)){
   if(row.time<from){early++;continue}
   const i=Math.floor((row.time-from)/step),b=bins[i];
   if(i!==prior){prior=i;users.clear()}
   b.chats++;const who=identity(row);if(who)users.add(who);b.speakers=users.size;
 }
 for(const row of a.sql('SELECT time,price FROM records WHERE room=? AND sceneId=?').iterate(room,id)){
   if(row.time<from){early++;continue}
   const b=bins[Math.floor((row.time-from)/step)];b.records++;b.yuan+=row.price;
 }
 for(const b of bins){
   b.yuan=+b.yuan.toFixed(4);b.gapMs=overlap(gaps,b);b.offlineMs=overlap(offline,b);
 }
 const peaks=[];
 for(const metric of ['chats','yuan']){
   const chosen=[];
   for(const [i,b] of bins.entries()){
     if(b[metric]>0&&b[metric]>(bins[i-1]?.[metric]||0)&&b[metric]>=(bins[i+1]?.[metric]||0))chosen.push(i);
   }
   for(const i of chosen.sort((i,j)=>bins[j][metric]-bins[i][metric]).slice(0,5))peaks.push({metric,i});
 }
 const bookmarks=a.rows('SELECT * FROM scene_bookmarks WHERE room=? AND sceneId=? ORDER BY at',room,id);
 const scs=a.rows("SELECT time at,user,text,price FROM records WHERE room=? AND sceneId=? AND kind='sc' ORDER BY time",room,id);
 const st=SE.deriveSceneState(sc);
 const nextStart=a.one('SELECT startedAt FROM scenes WHERE room=? AND startedAt>? ORDER BY startedAt ASC LIMIT 1',room,sc.startedAt)?.startedAt||0;
 const durationMs=Math.max(0,stop-from);
 const offlineMs=offline.reduce((sum,[l,r])=>sum+Math.max(0,r-l),0);
 const effectiveDurationMs=Math.max(0,durationMs-offlineMs);
 const gapMs=gaps.reduce((sum,[l,r])=>sum+Math.max(0,r-l),0);
 const coveredMs=Math.max(0,durationMs-gapMs);
 const connEvents=events.filter(e=>e.group==='conn'||['WS_CONNECT','WS_DISCONNECT','WS_RECONNECT'].includes(e.type));
 const wsDisconnects=connEvents.filter(e=>e.type==='WS_DISCONNECT');
 const wsReconnects=connEvents.filter(e=>e.type==='WS_RECONNECT');
 const wsReconnectTotalMs=wsReconnects.reduce((sum,e)=>sum+Math.max(0,Number(e.durationMs)||0),0);
 const endUncertain=st==='INFERRED_ENDED'||(!sc.endedAt&&st!=='LIVE');
 const observedRatio=durationMs>0?coveredMs/durationMs:null;
 const integrity={
   sceneState:st,
   startedAt:from,
   stopAt:stop,
   endedAt:sc.endedAt||0,
   endUncertain,
   unconfirmedEndReason:endUncertain?(sc.inferredSource||''):'',
   nextSceneStartedAt:nextStart||0,
   durationMs,
   effectiveDurationMs,
   coveredMs,
   coverageRatio:endUncertain?null:observedRatio,
   observedCoverageRatio:observedRatio,
   gapCount:gaps.length,
   gapMs,
   offlineCount:offline.length,
   offlineMs,
   wsTelemetryRecorded:connEvents.length>0,
   wsDisconnectCount:connEvents.length>0?wsDisconnects.length:null,
   wsReconnectCount:connEvents.length>0?wsReconnects.length:null,
   wsReconnectTotalMs:connEvents.length>0?wsReconnectTotalMs:null,
   wsReconnectAvgMs:wsReconnects.length>0?Math.round(wsReconnectTotalMs/wsReconnects.length):null,
 };
 return {bookmarks,scs,from,stop,end,early,step,bins,gaps,offline,peaks,events,integrity};
}
function replayBinContext(q,p,hooks={}){
 const a=q.archive,room=roomFor(a,p),id=p.get('scene');
 const from=Number(p.get('from')),to=Number(p.get('to'));
 if(!room||!id||!Number.isSafeInteger(from)||!Number.isSafeInteger(to)||from>to||to-from>7200000)throw badInput('时间桶参数无效');
 const full=p.get('full')==='1'||p.get('mode')==='full';
 const PREVIEW_LIMIT=4000;
 q.dictionary();
 const totalChats=a.one('SELECT count(*) n FROM chats WHERE room=? AND sceneId=? AND time>=? AND time<=?',room,id,from,to)?.n||0;
 const wordMap=new Map(),emoteMap=new Map();
 let scanned=0;
 const sql='SELECT payload FROM chats WHERE room=? AND sceneId=? AND time>=? AND time<=? ORDER BY time ASC'+(full?'':' LIMIT '+PREVIEW_LIMIT);
 for(const raw of a.sql(sql).iterate(room,id,from,to)){
   const row=dataOf(raw);
   scanned++;
   if(full&&(scanned&2047)===0){
     if(hooks.isCancelled?.())throw Object.assign(Error('查询已取消'),{status:499,code:'ABORT_ERR'});
     hooks.onProgress?.({scanned,total:totalChats,stage:'bin-context'});
   }
   for(const w of q.tokens(row))wordMap.set(w,(wordMap.get(w)||0)+1);
   if(Array.isArray(row.emojis)&&row.emojis.length){
     const seen=new Set();
     for(const e of row.emojis){
       const k=emojiKey(e);
       if(seen.has(k))continue;
       seen.add(k);
       const cur=emoteMap.get(k)||{...normalize(e),key:k,count:0};
       cur.count++;
       if(!cur.image&&e.image)cur.image=e.image;
       emoteMap.set(k,cur);
     }
   }
 }
 if(full)hooks.onProgress?.({scanned,total:totalChats,stage:'bin-context'});
 const words=[...wordMap].map(([word,count])=>({word,count})).sort((x,y)=>y.count-x.count||x.word.localeCompare(y.word)).slice(0,5);
 const emotes=[...emoteMap.values()].sort((x,y)=>y.count-x.count||String(x.name).localeCompare(String(y.name))).slice(0,3);
 const scs=a.rows("SELECT time,kind,user,uid,text,price FROM records WHERE room=? AND sceneId=? AND time>=? AND time<=? AND kind IN ('sc','guard') ORDER BY price DESC,time ASC LIMIT 3",room,id,from,to);
 const events=a.sceneEvents(room,id)
   .map(e=>({...JSON.parse(e.details||'{}'),type:e.type,at:e.occurredAt||e.observedAt}))
   .filter(e=>e.at>=from&&e.at<=to&&e.group!=='conn')
   .slice(0,3)
   .map(e=>({type:e.type,group:e.group||'',title:e.title||e.type,detail:e.detail||'',structured:e.structured||null,at:e.at}));
 const truncated=!full&&totalChats>scanned;
 return {room,scene:id,from,to,scanned,totalChats,truncated,mode:full?'full':'preview',sampleLimit:full?null:PREVIEW_LIMIT,words,emotes,scs,events};
}
function replayTerms(q,p){
 const a=q.archive,room=roomFor(a,p),id=p.get('scene');
 const rawTerms=[...new Set(p.getAll('q').flatMap(x=>x.split(/[,，]/)).map(x=>x.trim()).filter(Boolean))].slice(0,3);
 if(!rawTerms.length)throw badInput('请提供1至3个叠加词或表情');
 if(rawTerms.some(x=>x.length>120||x.includes('\0')))throw badInput('叠加词长度超出限制');
 const {from,end,step,binCount}=sceneBounds(a,room,id,p.get('minutes'));
 const specs=rawTerms.map(raw=>{
   if(raw.startsWith('w:')){
     const word=raw.slice(2).trim();
     return {raw,mode:'word',label:word,needle:word,counts:Array(binCount).fill(0),total:0};
   }
   if(raw.startsWith('e:')){
     const key=raw.slice(2).trim(),label=key.replace(/^(?:name|id|url):/i,'');
     return {raw,mode:'emoji',label,needle:key.toLowerCase(),counts:Array(binCount).fill(0),total:0};
   }
   return {raw,mode:'text',label:raw,needle:raw.toLowerCase(),counts:Array(binCount).fill(0),total:0};
 });
 const needDict=specs.some(s=>s.mode==='word');
 if(needDict)q.dictionary();
 for(const raw of a.sql('SELECT time,text,payload FROM chats WHERE room=? AND sceneId=? AND time>=? ORDER BY time,key').iterate(room,id,from)){
   const idx=Math.floor((raw.time-from)/step);
   if(idx<0||idx>=binCount)continue;
   const lowerText=String(raw.text||'').toLowerCase();
   let parsed=null,toks=null;
   const getRow=()=>parsed||(parsed=dataOf(raw));
   const getToks=()=>toks||(toks=q.tokens(getRow()));
   for(const s of specs){
     let hit=false;
     if(s.mode==='word'){
       hit=getToks().includes(s.needle);
     }else if(s.mode==='emoji'){
       const row=getRow();
       hit=(row.emojis||[]).some(e=>emojiKey(e).toLowerCase()===s.needle||String(e.name||'').toLowerCase()===s.needle||String(e.rawName||'').toLowerCase()===s.needle||fullEmojiName(e).toLowerCase()===s.needle);
     }else{
       hit=lowerText.includes(s.needle);
       if(!hit&&raw.payload&&raw.payload.includes('"emojis"')){
         const row=getRow();
         hit=(row.emojis||[]).some(e=>String(e.name||'').toLowerCase().includes(s.needle)||String(e.rawName||'').toLowerCase().includes(s.needle));
       }
     }
     if(hit){s.counts[idx]++;s.total++;}
   }
 }
 return {room,scene:id,from,end,step,binCount,series:specs.map(({raw,mode,label,total,counts})=>({term:raw,mode,label,total,counts}))};
}
function sceneReport(q,p,hooks={}){
 const a=q.archive,room=roomFor(a,p),id=p.get('scene');
 const full=p.get('full')==='1'||p.get('mode')==='full';
 const rp=replay(a,new URLSearchParams({room,scene:id,minutes:p.get('minutes')||'5'}));
 const raw=a.one('SELECT payload FROM scenes WHERE room=? AND id=?',room,id);
 const sc=JSON.parse(raw.payload);
 const st=SE.deriveSceneState(sc);
 const nextStart=a.one('SELECT startedAt FROM scenes WHERE room=? AND startedAt>? ORDER BY startedAt ASC LIMIT 1',room,sc.startedAt)?.startedAt||0;
 const cov=q.coverage(sc,rp.stop,nextStart);
 const base=totals();
 const speakers=new Map(),payers=new Map(),gifts=new Map();
 const latestNickByWho=new Map();
 const trackNick=(who,nick,at)=>{
   const cleanNick=String(nick||'').trim();
   if(!who||!cleanNick)return;
   const prev=latestNickByWho.get(who);
   if(!prev||at>prev.at||(at===prev.at&&!prev.user))latestNickByWho.set(who,{user:cleanNick,at});
 };
 const scHighlights=[];
 q.dictionary();
 const wordMap=new Map(),emoteMap=new Map();
 let chatSample=0;
 const SAMPLE_LIMIT=200000;
 const totalChatHint=full?(a.one('SELECT count(*) n FROM chats WHERE room=? AND sceneId=?',room,id)?.n||0):0;
 for(const rawRow of a.sql('SELECT uid,user,time,guardLevel,text,payload FROM chats WHERE room=? AND sceneId=? ORDER BY time DESC,key DESC').iterate(room,id)){
   base.chats++;
   if(full&&(base.chats&4095)===0){
     if(hooks.isCancelled?.())throw Object.assign(Error('查询已取消'),{status:499,code:'ABORT_ERR'});
     hooks.onProgress?.({scanned:base.chats,total:totalChatHint,stage:'scene-report'});
   }
   const who=identity({room,uid:rawRow.uid,user:rawRow.user});
   if(who){
     const nick=String(rawRow.user||'').trim();
     trackNick(who,nick,rawRow.time);
     const s=speakers.get(who)||{key:who,uid:rawRow.uid||'',user:nick,lastAt:rawRow.time,count:0};
     s.count++;
     if(nick&&(rawRow.time>s.lastAt||(rawRow.time===s.lastAt&&!s.user))){s.user=nick;s.lastAt=rawRow.time;}
     speakers.set(who,s);
   }
   if(full||chatSample<SAMPLE_LIMIT){
     chatSample++;
     const row=dataOf(rawRow);
     for(const w of q.tokens(row))wordMap.set(w,(wordMap.get(w)||0)+1);
     if(Array.isArray(row.emojis)&&row.emojis.length){
       const seen=new Set();
       for(const e of row.emojis){
         const k=emojiKey(e);
         if(seen.has(k))continue;
         seen.add(k);
         const cur=emoteMap.get(k)||{...normalize(e),key:k,count:0};
         cur.count++;
         if(!cur.image&&e.image)cur.image=e.image;
         emoteMap.set(k,cur);
       }
     }
   }
 }
 if(full)hooks.onProgress?.({scanned:base.chats,total:totalChatHint||base.chats,stage:'scene-report'});
 for(const rawRow of a.sql('SELECT uid,user,time,kind,price,guardLevel,text,payload FROM records WHERE room=? AND sceneId=? ORDER BY time ASC,key ASC').iterate(room,id)){
   const row=dataOf(rawRow);
   record(rawRow,base);
   const who=identity({room,uid:rawRow.uid,user:rawRow.user});
   if(who){
     const nick=String(rawRow.user||'').trim();
     trackNick(who,nick,rawRow.time);
     if((rawRow.price||0)>0){
       const pay=payers.get(who)||{key:who,uid:rawRow.uid||'',user:nick,lastAt:rawRow.time,yuan:0,orders:0};
       pay.yuan+=rawRow.price||0;pay.orders++;
       if(nick&&(rawRow.time>pay.lastAt||(rawRow.time===pay.lastAt&&!pay.user))){pay.user=nick;pay.lastAt=rawRow.time;}
       payers.set(who,pay);
     }
   }
   if(rawRow.kind==='gift'){
     const gName=String(rawRow.text||row.giftName||row.giftId||'礼物').trim()||'礼物';
     const gk=gName.toLowerCase();
     const g=gifts.get(gk)||{key:gk,name:gName,count:0,orders:0,yuan:0};
     g.count+=Math.max(1,Number(row.quantity)||1);g.orders++;g.yuan+=rawRow.price||0;
     gifts.set(gk,g);
   }else if(rawRow.kind==='sc'){
     scHighlights.push({time:rawRow.time,user:rawRow.user||'',uid:rawRow.uid||'',text:rawRow.text||'',price:rawRow.price||0});
   }
 }
 // Align scene ranks to each viewer's latest valid nickname within this scene; keep event-time nickname on scHighlights.
 for(const [who,s] of speakers){
   const latest=latestNickByWho.get(who);
   if(latest?.user)s.user=latest.user;
   delete s.lastAt;
 }
 for(const [who,pay] of payers){
   const latest=latestNickByWho.get(who);
   if(latest?.user)pay.user=latest.user;
   delete pay.lastAt;
 }
 scHighlights.sort((x,y)=>y.price-x.price||x.time-y.time);
 let peakOnline=null,peakRank=null,peakWatched=null,totalLikes=0;
 for(const b of rp.bins){
   if(b.online!=null)peakOnline=Math.max(peakOnline??0,b.online);
   if(b.onlineRank!=null)peakRank=Math.max(peakRank??0,b.onlineRank);
   if(b.watched!=null)peakWatched=Math.max(peakWatched??0,b.watched);
   if(b.likes!=null)totalLikes+=b.likes;
 }
 const offlineMs=rp.offline.reduce((sum,[l,r])=>sum+Math.max(0,r-l),0);
 const durationMs=Math.max(0,rp.stop-rp.from);
 const effectiveDurationMs=Math.max(0,durationMs-offlineMs);
 const speakerCount=speakers.size;
 const noteRow=a.one('SELECT tags,note FROM scene_annotations WHERE room=? AND sceneId=?',room,id);
 let tags=[],note='';
 if(noteRow){
   try{tags=JSON.parse(noteRow.tags||'[]');}catch{}
   note=String(noteRow.note||'');
 }
 const anchorRow=a.one('SELECT anchorName FROM monitored_rooms WHERE room=?',room)
   ||a.one('SELECT anchorName FROM anchor_history WHERE room=?',room);
 const hhmm=ms=>new Date(ms+zone).toISOString().slice(11,16);
 const trend=rp.bins.map(b=>({label:hhmm(b.at),at:b.at,chats:b.chats,yuan:b.yuan}));
 const peakList=rp.peaks.map(({i,metric})=>{
   const b=rp.bins[i];
   return {metric,at:b.at,label:hhmm(b.at),chats:b.chats,yuan:b.yuan,speakers:b.speakers};
 });
 return {
   room,
   anchorName:anchorRow?.anchorName||'',
   id,
   title:sc.title||'直播场次',
   titleHistory:sc.titleHistory||[],
   from:rp.from,
   to:rp.stop,
   startedAt:rp.from,
   endedAt:sc.endedAt||0,
   sceneState:st,
   durationMs,
   effectiveDurationMs,
   offlineMs,
   coverageRatio:cov.ratio,
   coverageUncertain:Boolean(cov.endUncertain),
   observedCoverageRatio:cov.observedRatio,
   integrity:rp.integrity,
   analysisMode:full?'full':'preview',
   chatSampleSize:chatSample,
   chatTotal:base.chats,
   wordSampled:!full&&base.chats>SAMPLE_LIMIT,
   sampleLimit:full?null:SAMPLE_LIMIT,
   chats:base.chats,
   speakers:speakerCount,
   yuan:rounded(base.yuan),
   gift:rounded(base.gift),
   sc:rounded(base.sc),
   guard:rounded(base.guard),
   orders:base.orders,
   scOrders:base.scOrders,
   guardBreakdown:base.guardBreakdown,
   peakOnline,
   peakRank,
   peakWatched,
   totalLikes:totalLikes||null,
   interactionRate:peakOnline>0?ratio(speakerCount,peakOnline):null,
   trend,
   peaks:peakList,
   bookmarks:rp.bookmarks.map(m=>({at:m.at,label:m.label,category:m.category,note:m.note})),
   events:rp.events.filter(e=>e.group&&e.group!=='state'&&e.group!=='conn').slice(0,25).map(e=>({at:e.at,type:e.type,group:e.group,title:e.title||e.type,detail:e.detail||'',structured:e.structured||null})),
   wordRank:top([...wordMap].map(([word,count])=>({word,count}))),
   emojiRank:top([...emoteMap.values()]),
   speakerRank:top([...speakers.values()],'count',10),
   payerRank:top([...payers.values()].map(x=>({...x,yuan:rounded(x.yuan)})),'yuan',10),
   giftRank:top([...gifts.values()].map(g=>({...g,yuan:rounded(g.yuan)})),'count',5),
   scHighlights:scHighlights.slice(0,12),
   tags,
   note
 };
}
module.exports={replay,replayBinContext,replayTerms,sceneReport,calendar,dateKey,monthBounds,zone,day};