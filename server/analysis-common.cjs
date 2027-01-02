'use strict';
const {roomId}=require('./db.cjs');
const {deriveSceneState}=require('./scene-evidence.cjs');
const badInput=message=>Object.assign(new Error(message),{status:400});
function roomFor(a,p){
 const room=roomId(p.get('room'));
 if(!room)throw badInput('请选择房间');
 return a.canonical(room);
}
function endpoint(sc){
 const state=deriveSceneState(sc);
 const estimated=state==='INFERRED_ENDED'&&!sc.endedAt&&sc.estimatedEndedAt>0;
 return {end:sc.endedAt||(estimated?sc.estimatedEndedAt:0),estimated};
}
function identity(row){
 const id=String(row.uid||'');
 if(/^[1-9]\d*$/.test(id))return 'uid:'+id;
 const user=String(row.user||'').trim();
 if(!user||['0','未知用户','匿名','匿名用户','*','＊'].includes(user)||/[*＊]{2,}/.test(user))return null;
 return 'name:'+row.room+':'+user;
}
// SQL counterpart for streaming COUNT(DISTINCT ...) without a JS callback per chat.
const user="trim(user,char(9,10,11,12,13,32,160,12288))";
const identitySQL="CASE WHEN uid GLOB '[1-9]*' AND uid NOT GLOB '*[^0-9]*' THEN 'uid:'||uid WHEN "+user+
 " NOT IN ('','0','未知用户','匿名','匿名用户','*','＊') AND user NOT GLOB '*[*＊][*＊]*' THEN 'name:'||room||':'||"+user+" END";
function viewerSQL(table,byUID){
 return 'SELECT uid,user,sceneId,time'+(table==='records'?',price,kind':'')+' FROM '+table+' WHERE room=? AND '+(byUID?'uid':'user')+"=? AND sceneId!='unassigned'";
}
module.exports={badInput,roomFor,endpoint,identity,identitySQL,viewerSQL};
const rounded=n=>+Number(n||0).toFixed(4);
const ratio=(n,d)=>d>0?n/d:null;
function totals(){
 const guardBreakdown={};
 for(const tier of ['1','2','3','unknown'])guardBreakdown[tier]={orders:0,yuan:0};
 return {chats:0,records:0,guard:0,gift:0,sc:0,yuan:0,orders:0,scOrders:0,guardBreakdown};
}
function record(row,part){
 const price=Number(row.price)||0;
 part.records++;part.yuan+=price;
 if(['guard','gift','sc'].includes(row.kind))part[row.kind]+=price;
 if(row.kind==='sc')part.scOrders++;
 if(row.kind==='guard'){
   part.orders++;
   const tier=part.guardBreakdown[[1,2,3].includes(row.guardLevel)?row.guardLevel:'unknown'];
   tier.orders++;tier.yuan+=price;
 }
}
function finish(part){
 for(const k of ['guard','gift','sc','yuan'])part[k]=rounded(part[k]);
 for(const tier of Object.values(part.guardBreakdown))tier.yuan=rounded(tier.yuan);
 return part;
}
function efficiency(out,ms){
 return {...finish(out),chatsPerMin:ratio(out.chats*60000,ms),yuanPerHour:ratio(out.yuan*3600000,ms),
   chatsPerSpeaker:ratio(out.chats,out.speakers),payRate:ratio(out.payers,out.speakers)};
}
function addViewer(map,row,n=1){
 const id=identity(row);
 if(!id)return;
 const nick=String(row.user||'').trim();
 let person=map.get(id);
 if(!person){
   person={uid:id.startsWith('uid:')?row.uid:'',user:nick,last:nick?row.time:-Infinity,count:0};
   map.set(id,person);
 }
 person.count+=n;
 if(nick&&row.time>=person.last){
   person.last=row.time;
   person.user=nick;
 }
 return person;
}
function top(list,key='count',limit=10){
 return [...list].sort((a,b)=>b[key]-a[key]||String(a.uid||a.word||a.key||'').localeCompare(String(b.uid||b.word||b.key||''))).slice(0,limit);
}
Object.assign(module.exports,{rounded,ratio,totals,record,finish,efficiency,addViewer,top});
