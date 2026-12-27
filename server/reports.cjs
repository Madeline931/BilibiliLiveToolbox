'use strict';
const {roomId}=require('./db.cjs');
const {dateKey,day,zone,monthBounds}=require('./replay.cjs');
const {identity}=require('./insights.cjs');
function bounds(p){
 const date=p.get('date')||dateKey(Date.now()),period=p.get('period')||'month';
 if(!/^(19|20)\d\d-\d\d-\d\d$/.test(date))throw Error('请选择日期');
 let from=Date.parse(date+'T00:00:00Z')-zone;
 if(!Number.isFinite(from)||dateKey(from)!==date)throw Error('无效日期');
 if(period==='week'){from-=((new Date(from+zone).getUTCDay()+6)%7)*day;return [from,from+7*day]}
 if(period==='month')return monthBounds(date.slice(0,7));
 if(period==='year'){const y=Number(date.slice(0,4));return [Date.UTC(y,0,1)-zone,Date.UTC(y+1,0,1)-zone]}
 throw Error('周期无效');
}
const rounded=n=>+Number(n||0).toFixed(4);
function totals(){return {chats:0,records:0,guard:0,gift:0,sc:0,yuan:0,orders:0}}
function record(row,part){
 const price=Number(row.price)||0;
 part.records++;part.yuan+=price;
 if(['guard','gift','sc'].includes(row.kind))part[row.kind]+=price;
 if(row.kind==='guard')part.orders++;
}
function finish(part){
 for(const k of ['guard','gift','sc','yuan'])part[k]=rounded(part[k]);
 return part;
}
function period(a,p){
 const room=roomId(p.get('room'));if(!room)throw Error('请先选择房间');
 const [from,to]=bounds(p),annual=p.get('period')==='year';
 const key=t=>dateKey(t).slice(0,annual?7:10);
 const groups=new Map();
 for(let t=from;t<to;t+=day)groups.set(key(t),{label:key(t),...totals()});
 const out=totals(),people=new Set(),seen=new Set(),guards=new Set();
 const where=" WHERE room=? AND time>=? AND time<? AND sceneId!='unassigned'";
 for(const row of a.sql('SELECT room,time,sceneId,uid,user FROM chats'+where).iterate(room,from,to)){
   const who=identity(row);if(who)people.add(who);
   seen.add(row.sceneId);out.chats++;groups.get(key(row.time)).chats++;
 }
 for(const row of a.sql('SELECT room,time,sceneId,uid,user,kind,price FROM records'+where).iterate(room,from,to)){
   seen.add(row.sceneId);
   record(row,out);record(row,groups.get(key(row.time)));
   if(row.kind==='guard'&&identity(row)?.startsWith('uid:'))guards.add(row.uid);
 }
 const starts=a.one('SELECT count(*) n FROM scenes WHERE room=? AND startedAt>=? AND startedAt<?',room,from,to).n;
 return {...finish(out),from,to,starts,activeScenes:seen.size,speakers:people.size,estimated:[...people].filter(x=>x.startsWith('name:')).length,guardUids:guards.size,trend:[...groups.values()].map(finish)};
}
function viewer(a,p){
 const room=roomId(p.get('room')),uid=p.get('uid'),name=(p.get('name')||'').trim();
 if(!room||(!uid&&!name)||uid&&(!/^[1-9]\d{0,23}$/.test(uid)||name)||name.length>200)throw Error('请指定房间及有效 UID 或完整昵称');
 const groups=new Map();
 for(const table of ['chats','records']){
   const sql='SELECT uid,user,sceneId,time'+(table==='records'?',price,kind':'')+' FROM '+table+' WHERE room=? AND '+(uid?'uid':'user')+"=? AND sceneId!='unassigned'";
   for(const row of a.sql(sql).iterate(room,uid||name)){
     const known=/^[1-9]\d*$/.test(row.uid||'');
     // Missing UID is only a local group of messages in one scene.
     const id=known?'uid:'+row.uid:'scene:'+row.sceneId;
     if(!groups.has(id))groups.set(id,{...totals(),uid:known?row.uid:'',confidence:known?'uid':'scene-name',names:new Set(),scenes:new Set(),first:row.time,last:row.time});
     const x=groups.get(id);x.names.add(row.user);x.scenes.add(row.sceneId);
     x.first=Math.min(x.first,row.time);x.last=Math.max(x.last,row.time);
     if(table==='chats')x.chats++;else record(row,x);
   }
 }
 return {room,matchedOnly:!uid,people:[...groups.values()].map(x=>({...finish(x),names:[...x.names],scenes:[...x.scenes]})).sort((a,b)=>b.last-a.last)};
}
function compare(a,p){
 const room=roomId(p.get('room')),ids=[...new Set(p.getAll('id'))];
 if(!room||ids.length<2||ids.length>12)throw Error('请选择同一房间的 2 至 12 场');
 const rows=ids.map(id=>{
    const s=a.one('SELECT startedAt,endedAt,payload FROM scenes WHERE room=? AND id=?',room,id);
    if(!s)throw Error('场次不属于当前房间');
    const sc=JSON.parse(s.payload),out=totals(),users=new Set();
    for(const row of a.sql('SELECT uid,user,room FROM chats WHERE room=? AND sceneId=?').iterate(room,id)){
      const who=identity(row);if(who)users.add(who);out.chats++;
    }
    for(const row of a.sql('SELECT price,kind FROM records WHERE room=? AND sceneId=?').iterate(room,id))record(row,out);
    const end=s.endedAt||sc.estimatedEndedAt||0;
    return {...finish(out),id,title:sc.title,startedAt:s.startedAt,estimatedEnd:!s.endedAt&&!!end,duration:end>s.startedAt?end-s.startedAt:null,speakers:users.size};
 });
 return {rows};
}
module.exports={period,viewer,compare,bounds};