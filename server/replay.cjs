'use strict';
const {badInput,roomFor,endpoint,identity}=require('./analysis-common.cjs');
const {rangesUnion}=require('./db.cjs');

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
function replay(a,p){
 const room=roomFor(a,p),id=p.get('scene');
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
 const step=Math.max(([1,5,15,30].includes(+p.get('minutes'))?+p.get('minutes'):1),Math.ceil((end-from+1)/minute/3000))*minute;
 const bins=Array.from({length:Math.floor((end-from)/step)+1},(_,i)=>({at:from+i*step,to:Math.min(end,from+(i+1)*step-1),chats:0,speakers:0,yuan:0,records:0}));
 let likes=null;
 for(const m of samples){
   const b=bins[Math.floor((m.bucketAt-from)/step)];if(!b)continue;
   for(const k of ['online','onlineRank','watched'])if(m[k]!=null)b[k]=Math.max(b[k]||0,m[k]);
   if(m.likeCount!=null){
     if(likes!=null)b.likes=(b.likes||0)+Math.max(0,m.likeCount-likes);
     likes=m.likeCount;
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
 return {bookmarks,scs,from,stop,end,early,step,bins,gaps,offline,peaks,events};
}
module.exports={replay,calendar,dateKey,monthBounds,zone,day};