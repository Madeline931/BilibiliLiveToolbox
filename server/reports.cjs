'use strict';
const {badInput,roomFor,endpoint,identity,rounded,ratio,totals,finish,record,efficiency,addViewer,top}=require('./analysis-common.cjs');

const {dateKey,day,zone,monthBounds}=require('./replay.cjs');

function bounds(p){
 const date=p.get('date')||dateKey(Date.now()),period=p.get('period')||'month';
 if(!/^(19|20)\d\d-\d\d-\d\d$/.test(date))throw badInput('请选择日期');
 let from=Date.parse(date+'T00:00:00Z')-zone;
 if(!Number.isFinite(from)||dateKey(from)!==date)throw badInput('无效日期');
 if(period==='day')return [from,from+day];
 if(period==='week'){from-=((new Date(from+zone).getUTCDay()+6)%7)*day;return [from,from+7*day]}
 if(period==='month')return monthBounds(date.slice(0,7));
 if(period==='year'){const y=Number(date.slice(0,4));return [Date.UTC(y,0,1)-zone,Date.UTC(y+1,0,1)-zone]}
 throw badInput('周期无效');
}

const {roomId,rangesUnion,STATS_CACHE_VERSION}=require('./db.cjs');
const {snapshot,memo}=require('./analysis-cache.cjs');
const {directory}=require('./viewer.cjs');
const {rollup,collect}=require('./insights.cjs');
const hour=3600000;
const weekday=t=>(Math.floor((t+zone)/day)+3)%7;
const clock=t=>Math.floor((t+zone)/hour)%24;
function span(sc,next=Infinity,from=0,to=Infinity){
 const {end,estimated}=endpoint(sc);
 const left=Math.max(sc.startedAt,from),right=Math.min(next,to,end||sc.lastLiveAt||0);
 // Use the same half-open on-air intervals for duration and trend buckets.
 // Missing coverage alone is not evidence of downtime.
 const intervals=[];
 let cursor=left;
 for(const [l,r] of rangesUnion(sc.offlineIntervals||[])){
   if(l>=right)break;
   if(cursor<l)intervals.push([cursor,l]);
   cursor=Math.max(cursor,r);
 }
 if(cursor<right)intervals.push([cursor,right]);
 return {ms:intervals.reduce((sum,[l,r])=>sum+r-l,0),intervals,estimated,open:!end,end};
}
function timeStats(a,room,from,to){
 const scenes=a.rows('SELECT startedAt,payload FROM scenes WHERE room=? ORDER BY startedAt',room);
 const weekdays=Array(7).fill(0),hours=Array(24).fill(0),intervals=[];
 let duration=0,starts=0,measured=0,estimatedScenes=0,openScenes=0;
 for(const [i,row] of scenes.entries()){
   const t=row.startedAt;
   if(t>=to)break;
   const sc=JSON.parse(row.payload),next=scenes[i+1]?.startedAt;
   if(t>=from){starts++;weekdays[weekday(t)]++;hours[clock(t)]++}
   const s=span(sc,next,from,to);
   if(s.ms){duration+=s.ms;measured++;if(s.estimated)estimatedScenes++}
   if(s.open&&(s.ms||t>=from))openScenes++;
   for(const interval of s.intervals)intervals.push(interval);
   if(s.open&&!sc.lastLiveAt&&t>=from)intervals.push([t,t+1]);
 }
 return {duration,starts,avgDuration:ratio(duration,measured),measured,estimatedScenes,openScenes,weekdays,hours,intervals};
}
function stream(a,room,from,to,kind,cutoff=to){
 const daily=kind==='day',annual=kind==='year';
 const people=new Map(),payers=new Map(),guards=new Set(),seen=new Set(),out=totals();
 const {intervals,...timing}=timeStats(a,room,from,cutoff);
 const buckets=values=>values.map(starts=>({starts,chats:0,yuan:0}));
 const weekdays=buckets(timing.weekdays),hours=buckets(timing.hours);
 const trend=[],slots=[],ranges=[];
 if(daily){
   for(let i=0;i<24;i++){
     const t=from+i*hour;
     const b={label:String(i).padStart(2,'0')+':00',live:false,...totals()};
     trend.push(b);slots.push(b);ranges.push([t,t+hour]);
   }
 }else{
   for(let t=from;t<to;t+=day){
     const label=dateKey(t).slice(0,annual?7:10);
     if(trend.at(-1)?.label!==label){
       trend.push({label,live:false,...totals()});
       ranges.push([t,t+day]);
     }else ranges.at(-1)[1]=t+day;
     slots.push(trend.at(-1));
   }
 }
 for(let i=0;i<trend.length;i++){
   const [l,r]=ranges[i];
   if(intervals.some(([a0,b0])=>a0<r&&b0>l))trend[i].live=true;
 }
 const step=daily?hour:day;
 const where=" WHERE room=? AND time>=? AND time<? AND sceneId!='unassigned'";
 let anonymousChats=0;
 // Narrow ranges use the time index. For wide periods, scan only the covering
 // index once per room, avoiding random reads of the full chat payload.
 const firstChat=a.one("SELECT time FROM chats WHERE room=? ORDER BY time LIMIT 1",room)?.time;
 const lastChat=a.one("SELECT time FROM chats WHERE room=? ORDER BY time DESC LIMIT 1",room)?.time;
 const wide=firstChat>=from&&lastChat<cutoff;
 const stmt=a.db.prepare('SELECT time,sceneId,uid,user FROM chats'+(wide?' INDEXED BY chats_stats_idx':'')+where);
 stmt.setReturnArrays(true);
 for(const [time,sceneId,uid,user] of stmt.iterate(room,from,cutoff)){
   if(!addViewer(people,{room,uid,user,time}))anonymousChats++;
   seen.add(sceneId);out.chats++;
   const slot=slots[Math.floor((time-from)/step)];if(slot)slot.chats++;
   weekdays[weekday(time)].chats++;hours[clock(time)].chats++;
 }
 for(const row of a.sql('SELECT room,time,sceneId,uid,user,kind,price,guardLevel FROM records'+where).iterate(room,from,cutoff)){
   seen.add(row.sceneId);record(row,out);
   const slot=slots[Math.floor((row.time-from)/step)];if(slot)record(row,slot);
   weekdays[weekday(row.time)].yuan+=row.price||0;hours[clock(row.time)].yuan+=row.price||0;
   if(row.price>0)addViewer(payers,row,row.price);
   if(row.kind==='guard'&&identity(row)?.startsWith('uid:'))guards.add(row.uid);
 }
 for(const [id,p] of payers){
   const sp=people.get(id);
   if(sp?.user&&sp.last>=p.last){p.user=sp.user;p.last=sp.last;}
 }
 for(const b of [...hours,...weekdays])b.yuan=rounded(b.yuan);
 const uids=[...people.values()].filter(x=>x.uid).map(x=>x.uid);
 const summary=efficiency({...out,...timing,room,from,to,hours,weekdays,activeScenes:seen.size,anonymousChats,
   speakers:people.size,estimated:people.size-uids.length,guardUids:guards.size,payers:payers.size,
   estimatedPayers:[...payers.values()].filter(x=>!x.uid).length,trend:trend.map(finish)},timing.duration);
 return {summary,uids,speakerRank:top(people.values()),payerRank:top(payers.values()).map(x=>({...x,yuan:rounded(x.count)}))};
}
function windowData(q,room,from,to,kind,version,cutoff=to){
 return memo(q,['window',room,from,to,cutoff,kind],version,()=>stream(q.archive,room,from,to,kind,cutoff));
}
function previousBounds(from,to,period,mode,now){
 const d=new Date(from+zone);
 if(period==='year')d.setUTCFullYear(d.getUTCFullYear()-1);
 else if(period==='week')d.setUTCDate(d.getUTCDate()-7);
 else if(period==='day')d.setUTCDate(d.getUTCDate()-1);
 else d.setUTCMonth(d.getUTCMonth()-1);
 const prev=d.getTime()-zone;
 if(mode==='elapsed'&&now>=from&&now<to){
   const current=new Date(now+zone);
   if(period==='year'){
     const m=current.getUTCMonth(),y=d.getUTCFullYear();
     const last=new Date(Date.UTC(y,m+1,0)).getUTCDate();
     current.setUTCFullYear(y,m,Math.min(current.getUTCDate(),last));
     return [prev,current.getTime()-zone];
   }
   return [prev,Math.min(from,prev+now-from)];
 }
 return [prev,from];
}
function period(q,p,hydrate=false){
 const room=roomFor(q.archive,p),kind=p.get('period')||'month';
 const part=p.get('part')??'full',mode=p.get('comparison')??'natural';
 if(!['summary','audience','content','full'].includes(part)||!['natural','elapsed'].includes(mode))throw badInput('报告选项无效');
 const [from,to]=bounds(p),version=snapshot(q,[room]);
 const realNow=Date.now();
 let now=realNow;
 if(p.has('asOf')){
   const raw=p.get('asOf')||'';
   if(!/^\d{1,16}$/.test(raw))throw badInput('统计截止时间无效');
   now=Number(raw);
   if(!Number.isSafeInteger(now)||now>realNow+86400000)throw badInput('统计截止时间无效');
 }else if(mode==='elapsed'){
   now=Math.floor(now/60000)*60000;
 }
 const current=now>=from&&now<to;
 const effectiveTo=mode==='elapsed'&&current?now:to;
 const result={room,period:kind,from,to,effectiveTo,version,part,current,asOf:now,comparison:mode};
 if(part!=='content'){
   const [prev,stop]=previousBounds(from,to,kind,mode,now);
   const cur=windowData(q,room,from,to,kind,version,effectiveTo);
   const old=windowData(q,room,prev,stop,kind,version);
   if(part!=='audience'){
     const peaks=require('./telemetry.cjs').peaks;
     Object.assign(result,cur.summary,peaks(q.archive,room,cur.summary.speakers,null,from,effectiveTo),{previous:{...old.summary,...peaks(q.archive,room,old.summary.speakers,null,prev,stop)},changes:{}});
     for(const k of ['chats','speakers','yuan','orders','duration']){
       const delta=rounded(cur.summary[k]-old.summary[k]);
       result.changes[k]={delta,rate:ratio(delta,old.summary[k])??(delta?null:0)};
     }
   }
   if(part!=='summary'){
     const active=new Set(cur.uids),returning=old.uids.filter(uid=>active.has(uid)).length;
     const fresh=active.size?directory(q,room,version).filter(x=>active.has(x.uid)&&x.firstSeen>=from).length:0;
     result.retention={newViewers:fresh,oldViewers:active.size-fresh,known:active.size,estimated:cur.summary.estimated,
       previousKnown:old.uids.length,returning,rate:ratio(returning,old.uids.length)};
     result.speakerRank=cur.speakerRank;result.payerRank=cur.payerRank;
   }
 }
 if(part==='content'||part==='full')Object.assign(result,content(q,room,from,effectiveTo,version,hydrate));
 return result;
}

// A complete scene is safe to reuse only if actual message bounds fit the
// period, including late messages outside the nominal broadcast interval.
function content(q,room,from,to,version,hydrate){
 const a=q.archive,words=new Map(),emotes=new Map();
 let budget=hydrate?Infinity:2000,pendingScenes=0,coveredChats=0;
 const scenes=a.rows('SELECT room,id,revision,endedAt FROM scenes WHERE room=?',room);
 const start=performance.now();
 for(const s of scenes){
   const sql='SELECT time FROM chats WHERE room=? AND sceneId=? ORDER BY time ';
   const first=a.one(sql+'ASC LIMIT 1',room,s.id)?.time;
   if(first==null||first>=to)continue;
   const last=a.one(sql+'DESC LIMIT 1',room,s.id).time;
   if(last<from)continue;
   const complete=first>=from&&last<to&&s.endedAt>0;
   const hit=complete&&a.one('SELECT 1 FROM scene_cache WHERE cacheKey=? AND cacheVer=? AND dictHash=? AND sceneRev=? AND dataRev=?',
     JSON.stringify(['rollup-v1',room,s.id]),STATS_CACHE_VERSION,q.dictRevision,s.revision,a.sceneDataVersion(room,s.id));
   if(!hydrate&&performance.now()-start>120){pendingScenes++;continue}
   if(!hit&&!hydrate){
     const n=a.one('SELECT count(*) n FROM (SELECT 1 FROM chats WHERE room=? AND sceneId=? AND time>=? AND time<? LIMIT ?)',room,s.id,from,to,budget+1).n;
     if(n>budget){pendingScenes++;continue}
     budget-=n;
   }
   const data=complete?rollup(q,s):collect(q,a.sql('SELECT room,uid,user,payload FROM chats WHERE room=? AND sceneId=? AND time>=? AND time<?').iterate(room,s.id,from,to));
   coveredChats+=data.messages;
   for(const [w,n] of data.words)words.set(w,(words.get(w)||0)+n);
   for(const e of data.emotes){
     const prev=emotes.get(e.key);
     if(prev)prev.count+=e.count;else emotes.set(e.key,{...e});
   }
 }
 return {contentKey:version+'-'+from+'-'+to,coveredChats,pendingScenes,partial:pendingScenes>0,
   wordRank:top([...words].map(([word,count])=>({word,count}))),emojiRank:top(emotes.values())};
}

function compare(q,p){
 const a=q.archive,room=roomFor(a,p),ids=[...new Set(p.getAll('id'))];
 if(ids.length<2||ids.length>12)throw badInput('请选择同一房间的 2 至 12 场');
 const version=snapshot(q,[room]);
 const rows=ids.map(id=>memo(q,['scene',room,id],version,()=>{
   const s=a.one('SELECT startedAt,payload FROM scenes WHERE room=? AND id=?',room,id);
   if(!s)throw badInput('场次不属于当前房间');
   const sc=JSON.parse(s.payload),out=totals(),users=new Set(),payers=new Set(),bins=new Map();
   const next=a.one('SELECT startedAt FROM scenes WHERE room=? AND startedAt>? ORDER BY startedAt LIMIT 1',room,s.startedAt)?.startedAt;
   const spanInfo=span(sc,next),duration=spanInfo.end&&spanInfo.ms?spanInfo.ms:null;
   const coverage=q.coverage(sc,spanInfo.end||sc.lastLiveAt||s.startedAt,next);
   let peakMinChats=0;
   for(const row of a.sql('SELECT uid,user,room,time FROM chats WHERE room=? AND sceneId=?').iterate(room,id)){
     const who=identity(row);if(who)users.add(who);out.chats++;
     if(row.time<s.startedAt)continue;
     const i=Math.floor((row.time-s.startedAt)/60000),n=(bins.get(i)||0)+1;
     bins.set(i,n);peakMinChats=Math.max(peakMinChats,n);
   }
   for(const row of a.sql('SELECT room,uid,user,price,kind,guardLevel FROM records WHERE room=? AND sceneId=?').iterate(room,id)){
     record(row,out);const who=identity(row);if(who&&row.price>0)payers.add(who);
   }
   return efficiency({...out,id,title:sc.title,startedAt:s.startedAt,estimatedEnd:spanInfo.estimated,duration,
     speakers:users.size,payers:payers.size,peakMinChats,
     coverageRatio:coverage.endUncertain?null:(coverage.durationMs?coverage.ratio:null),
     observedCoverageRatio:coverage.durationMs?coverage.observedRatio:null,
     minCoverageRatio:coverage.minRatio,
     coverageUncertain:Boolean(coverage.endUncertain)},duration);
 }));
 return {rows:rows.map(r=>({...r,...require('./telemetry.cjs').peaks(a,room,r.speakers,r.id)})),version};
}
function compareRooms(q,p){
 const a=q.archive,raw=p.getAll('rooms').flatMap(s=>s.split(','));
 if(raw.length<2||raw.length>8||raw.some(x=>!roomId(x)))throw badInput('请选择 2 至 8 个房间');
 const rooms=raw.map(x=>a.canonical(x));
 if(new Set(rooms).size!==rooms.length)throw badInput('不能重复选择同一房间');
 const [from,to]=bounds(p),kind=p.get('period')||'month',sets=[],rows=[];
 for(const room of rooms){
   const {summary:s,uids}=windowData(q,room,from,to,kind,snapshot(q,[room]));
   const {trend,weekdays,hours,...metrics}=s;
   rows.push({...metrics,...require('./telemetry.cjs').peaks(a,room,s.speakers,null,from,to),known:uids.length,chatsPerScene:ratio(s.chats,s.starts),chatsPerHour:ratio(s.chats*hour,s.duration)});
   sets.push(new Set(uids));
 }
 const pairs=[];
 for(let i=0;i<rooms.length;i++)for(let j=i+1;j<rooms.length;j++){
   const n=[...sets[i]].filter(x=>sets[j].has(x)).length;
   pairs.push({a:rooms[i],b:rooms[j],count:n,jaccard:ratio(n,sets[i].size+sets[j].size-n),shareA:ratio(n,sets[i].size),shareB:ratio(n,sets[j].size)});
 }
 return {from,to,period:kind,rows,pairs,intersection:[...sets[0]].filter(uid=>sets.every(s=>s.has(uid))).length};
}
module.exports={period,compare,compareRooms,bounds,previousBounds};
