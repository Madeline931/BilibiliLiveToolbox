'use strict';
const {badInput,roomFor,identity,totals,finish,record,top,ratio,rounded}=require('./analysis-common.cjs');
const {memo,snapshot}=require('./analysis-cache.cjs');
const {collect}=require('./insights.cjs');
const {zone,day}=require('./replay.cjs');
const SAMPLE=20000;
const known=id=>/^[1-9]\d{0,23}$/.test(id||'');
const hour=t=>Math.floor((t+zone)/3600000)%24;

// A change to any room revision invalidates the whole directory, including firstSeen.
function directory(q,room,ver){
 return memo(q,['directory',room],ver,()=>{
   const people=new Map();
   for(const table of ['chats','records']){
     // Reduce to one row per UID/nickname pair in SQLite. Keep all historical
     // names, but count only chats toward firstSeen and the suggestion total.
     const chats=table==='chats';
     const stmt=q.archive.db.prepare('SELECT uid,user,min(time),max(time),count(*) FROM '+table+
       (chats?' INDEXED BY chats_stats_idx':'')+" WHERE room=? AND sceneId!='unassigned' GROUP BY uid,user");
     stmt.setReturnArrays(true);
     for(const [uid,user,first,last,count] of stmt.iterate(room)){
       const valid=known(uid),key=valid?uid:identity({room,uid,user});
       if(!key)continue;
       let x=people.get(key);
       if(!x){
         x={uid:valid?uid:'',count:0,user:user.trim(),last,aliases:new Set()};
         people.set(key,x);
       }
       if(chats){
         x.count+=count;
         if(x.firstSeen===undefined||first<x.firstSeen)x.firstSeen=first;
       }
       if(last>=x.last){x.last=last;x.user=user.trim()}
       x.aliases.add(user.trim().toLowerCase());
     }
   }
   return Array.from(people.values(),x=>({uid:x.uid,user:x.user,last:x.last,chats:x.count,firstSeen:x.firstSeen,aliases:[...x.aliases]}));
 });
}
function globalDirectory(q,ver){
 return memo(q,['directory-all'],ver,()=>{
   const byUid=new Map(),unnamed=[];
   for(const room of q.archive.rooms()){
     const roomVer=snapshot(q,[room]);
     for(const x of directory(q,room,roomVer)){
       if(x.uid){
         let g=byUid.get(x.uid);
         if(!g){
           g={uid:x.uid,user:x.user,last:x.last,chats:0,firstSeen:x.firstSeen,aliases:new Set(),rooms:new Map()};
           byUid.set(x.uid,g);
         }
         g.chats+=x.chats;
         if(x.firstSeen!==undefined&&(g.firstSeen===undefined||x.firstSeen<g.firstSeen))g.firstSeen=x.firstSeen;
         if(x.last>=g.last){g.last=x.last;g.user=x.user}
         for(const al of x.aliases)g.aliases.add(al);
         const prev=g.rooms.get(room);
         g.rooms.set(room,{room,chats:(prev?.chats||0)+x.chats,last:Math.max(prev?.last||0,x.last)});
       }else{
         unnamed.push({uid:'',user:x.user,last:x.last,chats:x.chats,firstSeen:x.firstSeen,aliases:x.aliases,room,roomCount:1,rooms:[room]});
       }
     }
   }
   const merged=Array.from(byUid.values(),g=>{
     const roomList=[...g.rooms.values()].sort((a,b)=>b.chats-a.chats||b.last-a.last);
     return {uid:g.uid,user:g.user,last:g.last,chats:g.chats,firstSeen:g.firstSeen,aliases:[...g.aliases],
       room:roomList[0]?.room||'',roomCount:roomList.length,rooms:roomList.slice(0,8).map(r=>r.room)};
   });
   return [...merged,...unnamed];
 });
}
function suggest(q,p){
 const scope=p.get('scope')||'room';
 if(!['room','all'].includes(scope))throw badInput('无效查询范围');
 const term=(p.get('q')||'').trim().toLowerCase();
 if(!term||term.length>200)throw badInput('请输入昵称或 UID 前缀');
 const rawLimit=Number(p.get('limit')||15);
 const limit=Number.isFinite(rawLimit)?Math.min(50,Math.max(1,Math.floor(rawLimit))):15;
 if(scope==='all'){
   const ver=snapshot(q,null);
   const items=[];
   for(const x of globalDirectory(q,ver)){
     const score=x.uid===term?0:x.aliases.includes(term)?1:x.uid.startsWith(term)||x.aliases.some(s=>s.startsWith(term))?2:x.aliases.some(s=>s.includes(term))?3:4;
     if(score<4)items.push({score,uid:x.uid,user:x.user,chats:x.chats,last:x.last,confidence:x.uid?'uid':'scene-name',room:x.room,roomCount:x.roomCount,rooms:x.rooms});
   }
   items.sort((a,b)=>a.score-b.score||b.chats-a.chats||b.last-a.last||a.uid.localeCompare(b.uid));
   return {room:'',scope:'all',version:ver,items:items.slice(0,limit).map(({score,...x})=>x)};
 }
 const room=roomFor(q.archive,p);
 const ver=snapshot(q,[room]);
 const items=[];
 for(const x of directory(q,room,ver)){
   const score=x.uid===term?0:x.aliases.includes(term)?1:x.uid.startsWith(term)||x.aliases.some(s=>s.startsWith(term))?2:x.aliases.some(s=>s.includes(term))?3:4;
   if(score<4)items.push({score,uid:x.uid,user:x.user,chats:x.chats,last:x.last,confidence:x.uid?'uid':'scene-name',room,roomCount:1,rooms:[room]});
 }
 items.sort((a,b)=>a.score-b.score||b.chats-a.chats||b.last-a.last||a.uid.localeCompare(b.uid));
 return {room,scope:'room',version:ver,items:items.slice(0,limit).map(({score,...x})=>x)};
}
function labels(x,emotes){
 const tags=[];
 const add=(label,reason)=>tags.push({label,reason});
 const n=x.participated,late=x.hours.slice(0,6).reduce((a,b)=>a+b,0);
 if(x.totalScenes>=5&&x.attendanceRate===1)add('全勤常客','同期 '+n+' 场全部参与');
 else if(x.totalScenes>=10&&x.attendanceRate>=0.8)add('稳定常客','同期 '+x.totalScenes+' 场参与 '+n+' 场');
 if(x.chats>=30&&late/x.chats>=.5)add('深夜常客',late+' / '+x.chats+' 条发在 0–6 时');
 if(x.contentSampleSize>=30&&emotes/x.contentSampleSize>=.4)add('表情达人','最近 '+x.contentSampleSize+' 条中 '+emotes+' 条含表情');
 if(n>=5&&x.chatsPerScene>=30)add('高频互动',n+' 场，场均 '+x.chatsPerScene.toFixed(1)+' 条');
 if(x.orders)add('大航海守护',x.orders+' 笔大航海');
 if(x.scOrders)add('SC 支持者',x.scOrders+' 条 SC');
 const rooms=x.footprints.filter(r=>r.chats).length;
 if(rooms>=3)add('跨房活跃',rooms+' 个房间发过言');
 return tags;
}
function profile(q,room,uid,name,all,from=null,to=null){
 const a=q.archive,groups=new Map();
 const rangeSQL=from!=null?' AND time>=? AND time<?':'';
 const where=(all?'':'room=? AND ')+(uid?'uid':'user')+"=? AND sceneId!='unassigned'"+rangeSQL;
 const args=[...(all?[uid]:[room,uid||name]),...(from!=null?[from,to]:[])];
 // Newest chats first across the entire scope, with a stable tie-breaker. Only
 // content analysis is capped. The remaining rows still contribute all metrics.
 for(const table of ['chats','records']){
   const sql='SELECT room,uid,user,time,sceneId,guardLevel,payload'+(table==='records'?',kind,price,text':'')+
     ' FROM '+table+' WHERE '+where+' ORDER BY time DESC,key DESC';
   for(const row of a.sql(sql).iterate(...args)){
     const valid=known(row.uid);
     if(!valid&&!identity(row))continue;
     const id=valid?'uid:'+row.uid:'scene:'+row.sceneId;
     if(!groups.has(id))groups.set(id,{...totals(),uid:valid?row.uid:'',confidence:valid?'uid':'scene-name',
       first:row.time,last:row.time,names:new Map(),scenes:new Set(),rooms:new Map(),hours:Array(24).fill(0),
       medal:null,wealthLevel:0,observedGuardLevel:0,highlights:[],guardHighlights:[],scHighlights:[],gifts:new Map(),sample:[],emotes:0});
     const x=groups.get(id),data=JSON.parse(row.payload);
     x.first=Math.min(x.first,row.time);x.last=Math.max(x.last,row.time);
     if(!x.rooms.has(row.room))x.rooms.set(row.room,{room:row.room,chats:0,yuan:0,orders:0});
     const foot=x.rooms.get(row.room);
     const nick=row.user.trim();
     if(nick){
       const old=x.names.get(nick);
       x.names.set(nick,{name:nick,first:Math.min(row.time,old?.first??Infinity),last:Math.max(row.time,old?.last||0)});
     }
     x.scenes.add(row.sceneId);
     x.wealthLevel=Math.max(x.wealthLevel,Number(data.wealthLevel)||0);
     const gl=Number(row.guardLevel||data.guardLevel)||0;
     if(gl>0&&gl<=3&&(!x.observedGuardLevel||gl<x.observedGuardLevel))x.observedGuardLevel=gl;
     if(data.medalName&&data.medalLevel>0&&row.time>(x.medal?.at||0))x.medal={name:data.medalName,level:data.medalLevel,at:row.time,room:row.room};
     if(table==='chats'){
       x.chats++;foot.chats++;x.hours[hour(row.time)]++;
       if(x.sample.length<SAMPLE){x.sample.push(row);if(data.emojis?.length)x.emotes++}
     }else{
       record(row,x);foot.yuan+=row.price||0;
       if(row.kind==='guard')foot.orders++;
       if(row.kind==='gift'){
         const name=String(row.text||data.giftName||data.giftId||'').trim();
         const key=name?name.toLowerCase():String(data.giftId||'');
         const g=x.gifts.get(key)||{key,name:name||'礼物',count:0,orders:0,yuan:0};
         g.count+=Math.max(1,Number(data.quantity)||1);g.orders++;g.yuan+=row.price||0;x.gifts.set(key,g);
       }else if(row.kind==='guard'||row.kind==='sc'){
         const item={room:row.room,sceneId:row.sceneId,time:row.time,kind:row.kind,text:row.text,price:row.price,guardLevel:row.guardLevel};
         if(x.highlights.length<30)x.highlights.push(item);
         if(row.kind==='guard')x.guardHighlights.push(item);
         if(row.kind==='sc')x.scHighlights.push(item);
       }
     }
   }
 }
 const scenes=all?a.rows('SELECT id,startedAt,endedAt,lastLiveAt FROM scenes'):a.rows('SELECT id,startedAt,endedAt,lastLiveAt FROM scenes WHERE room=?',room);
 const rangeScenes=from!=null?scenes.filter(s=>s.startedAt<to&&
   (s.endedAt?s.endedAt>from:(s.lastLiveAt||s.startedAt)>=from)):null;
 const people=[];
 for(const x of groups.values()){
   const {sample,names,rooms,gifts,emotes,...out}=x;
   const ranks=collect(q,sample);
   out.contentSampleSize=sample.length;out.contentSampled=x.chats>sample.length;
   out.wordRank=top(ranks.words.map(([word,count])=>({word,count})));
   out.emojiRank=top(ranks.emotes);
   out.giftRank=top([...gifts.values()].map(g=>({...g,yuan:rounded(g.yuan)})),'count',5);
   out.nameHistory=[...names.values()].sort((a,b)=>a.first-b.first);
   out.names=out.nameHistory.map(v=>v.name);
   out.user=[...names.values()].sort((a,b)=>b.last-a.last)[0]?.name||'';
   out.scenes=[...x.scenes];out.participated=x.scenes.size;
   if(rangeScenes){
     out.totalScenes=out.participated+rangeScenes.filter(s=>!x.scenes.has(s.id)).length;
   }else{
     const start=Math.min(x.first,...scenes.filter(s=>x.scenes.has(s.id)).map(s=>s.startedAt));
     out.totalScenes=out.participated+scenes.filter(s=>s.startedAt>=start&&!x.scenes.has(s.id)).length;
   }
   out.attendanceRate=ratio(out.participated,out.totalScenes);out.chatsPerScene=ratio(x.chats,out.participated);
   out.days=Math.floor((x.last+zone)/day)-Math.floor((x.first+zone)/day)+1;
   out.footprints=all?[...rooms.values()].map(v=>({...v,yuan:rounded(v.yuan),share:ratio(v.chats,x.chats)})).sort((a,b)=>b.chats-a.chats):[];
   out.tags=labels(out,emotes);
   people.push(finish(out));
 }
 return people.sort((a,b)=>b.last-a.last);
}
function viewer(q,p){
 const uid=p.get('uid'),name=(p.get('name')||'').trim(),scope=p.get('scope')??'room';
 if(!['all','room'].includes(scope)||(!uid&&!name)||uid&&(!known(uid)||name)||name.length>200||scope==='all'&&!uid)throw badInput('跨房间查询需要有效 UID，房间内请指定 UID 或完整昵称');
 const room=scope==='all'&&!p.get('room')?'':roomFor(q.archive,p);
 let from=null,to=null;
 if(p.has('from')||p.has('to')){
   const rf=p.get('from')||'',rt=p.get('to')||'';
   if(!/^\d{1,16}$/.test(rf)||!/^\d{1,16}$/.test(rt))throw badInput('时间范围无效');
   from=Number(rf);to=Number(rt);
   if(!Number.isSafeInteger(from)||!Number.isSafeInteger(to)||from>=to)throw badInput('时间范围无效');
 }
 const all=scope==='all',version=snapshot(q,all?null:[room]);
 const people=memo(q,['viewer',room,uid,name,scope,from,to],version,()=>profile(q,room,uid,name,all,from,to));
 return {room,scope,from,to,version,matchedOnly:!uid,people};
}
module.exports={viewer,suggest,directory,globalDirectory};
