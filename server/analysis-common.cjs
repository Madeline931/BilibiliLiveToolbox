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