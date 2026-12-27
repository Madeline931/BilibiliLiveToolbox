'use strict';
// Run only on an authorized standalone snapshot. SQLite opens only a disposable copy.
// The JSON output intentionally omits local paths, room numbers, message content and viewers.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createHash}=require('node:crypto');
const {readable,verify,baseline,compare}=require('../server/archive-tools.cjs');
const {Archive}=require('../server/db.cjs'),{reader}=require('../server/reader.cjs');
const {identity,audit}=require('../server/insights.cjs');
const {dateKey}=require('../server/replay.cjs');
const {inspectArchive}=require('../server/diagnostics.cjs');
const ms=start=>Math.round((performance.now()-start)*100)/100;
function check(ok,why){if(!ok)throw Error(why)}
function frozen(file){
 check(typeof file==='string'&&/^archive-\d{8}-\d{6}-[a-f0-9]{12}\.sqlite$/.test(path.basename(file)),'仅接受工具箱命名的冻结备份');
 const st=fs.lstatSync(file);
 check(st.isFile()&&st.nlink===1&&!['-wal','-shm','-journal'].some(k=>fs.existsSync(file+k)),'请选择独立且未打开的备份');
 return st;
}
async function hash(file){
 const h=createHash('sha256');
 for await(const chunk of fs.createReadStream(file))h.update(chunk);
 return h.digest('hex');
}
function edges(db){
 const rows=db.prepare("SELECT id,room,endedAt FROM scenes ORDER BY id").all();
 const queries=['chats','records'].map(table=>db.prepare('SELECT count(*) n,max(time) last FROM '+table+' WHERE room=? AND sceneId=? AND time>?'));
 const missing=[],over=[];
 for(const {id,room,endedAt} of rows){
   if(!endedAt){missing.push(id);continue}
   const events=queries.map(stmt=>stmt.get(room,id,endedAt));
   if(events.some(e=>e.n))over.push([id,...events]);
 }
 return {missing,over};
}
function footprint(a){
 const {busy}=a.one('PRAGMA wal_checkpoint(TRUNCATE)');
 check(!busy,'未能完成隔离库检查点');
 const bytes=a.one('PRAGMA page_count').page_count*a.one('PRAGMA page_size').page_size;
 const count=a.one('SELECT count(*) n,coalesce(sum(length(cast(payload AS BLOB))),0) payloadBytes FROM scene_cache');
 return {bytes,cacheRows:count.n,payloadBytes:count.payloadBytes};
}
async function profile(a,file){
 const max=a.one("SELECT room,count(*) n,max(time) latest FROM chats WHERE sceneId!='unassigned' GROUP BY room ORDER BY n DESC,room LIMIT 1");
 const info=audit(a,max?.room),idx=info.objects.find(o=>o.name==='chats_room_text_time');
 const result={method:info.method,plans:info.plans,indexBytes:idx?.bytes??null,indexPercent:idx?.bytes?+(100*idx.bytes/info.bytes).toFixed(3):null};
 if(!max)return result;
 const room=max.room;
 const p=obj=>new URLSearchParams({room,...obj});
 const r=reader(a,file,{autoWarm:false});
 try{
   // Measure the incremental footprint from empty caches in this isolated copy.
   a.run('DELETE FROM scene_cache');
   const before=footprint(a);
   result.largestRoomChats=max.n;
   result.orphanChats=a.one("SELECT count(*) n FROM chats c WHERE c.room=? AND sceneId!='unassigned' AND NOT EXISTS(SELECT 1 FROM scenes s WHERE s.room=c.room AND s.id=c.sceneId)",room).n;
   const expected=max.n-result.orphanChats;
   for(const name of ['cold','warm']){
     const t=performance.now(),val=await r.run('aggregate',p());
     result[name]={ms:ms(t),total:val.total,hits:val.cached,people:val.uniqueUsers};
     check(val.total===expected,'跨场弹幕数量不同');
   }
   const date=dateKey(max.latest);
   const start=performance.now(),year=await r.run('period',p({date,period:'year'}));
   result.year={year:date.slice(0,4),ms:ms(start),chats:year.chats};
   check(year.chats===a.one("SELECT count(*) n FROM chats WHERE room=? AND sceneId!='unassigned' AND time>=? AND time<?",room,year.from,year.to).n,'年报计数不同');
   result.byName=null;
   for(const row of a.sql("SELECT user FROM chats WHERE room=? AND sceneId!='unassigned' ORDER BY time DESC,key DESC").iterate(room)){
     if(!identity({user:row.user,room})||row.user.trim()!==row.user||row.user.length>200)continue;
     const at=performance.now(),out=await r.run('viewer',p({name:row.user}));
     result.byName={ms:ms(at),matchedGroups:out.people.length};
     check(out.people.length>0,'昵称查询缺失');
     break;
   }
   const t=performance.now();
   const ended=a.rows('SELECT room,id FROM scenes WHERE endedAt>0 ORDER BY endedAt DESC');
   for(const sc of ended){
     const args=new URLSearchParams({room:sc.room,id:sc.id});
     await r.run('aggregate',args);
     await r.run('stats',new URLSearchParams({room:sc.room,scene:sc.id}));
   }
   const after=footprint(a);
   result.precompute={scenes:ended.length,ms:ms(t),before,after,fileGrowth:after.bytes-before.bytes,payloadGrowth:after.payloadBytes-before.payloadBytes};
 }finally{r.close()}
 return result;
}
async function run(source){
 const fileInfo=frozen(source);
 const space=fs.statfsSync(os.tmpdir());
 check(space.bsize*space.bavail>fileInfo.size*3+67108864,'临时空间不足');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'blt-frozen-')),file=path.join(dir,'copy.sqlite');
 const out={version:require('../package.json').version,bytes:fileInfo.size,opens:0};
 try{
   fs.copyFileSync(source,file,fs.constants.COPYFILE_EXCL);
   const signature=await hash(file);
   check(signature===await hash(source),'备份在复制时变化');
   const pre=readable(file);
   let expected,bounds;
   try{
     verify(pre);
     expected=baseline(pre);bounds=edges(pre);
     out.before={...expected.stats,unended:bounds.missing.length,eventOverruns:bounds.over.length};
   }finally{pre.close()}
   for(const pass of [1,2]){
     const a=new Archive(file);
     try{
       if(pass===1)out.profile=await profile(a,file);
       verify(a.db);
       const actual=baseline(a.db);
       compare(expected,actual);
       check(JSON.stringify(edges(a.db))===JSON.stringify(bounds),'场次结束或越界事件变化');
       check(a.one("SELECT value FROM metadata WHERE key='v167-migration'"),'缺少迁移标记');
       const d=inspectArchive(a);
       out.after={...actual.stats,unended:d.unendedScenes.length,eventOverruns:d.eventsBeyondEnd.length,coverageOverruns:d.coverageBeyondEnd.length,liveOverruns:d.liveBeyondEnd.length};
       out.opens++;
     }finally{a.close()}
   }
   frozen(source);check(signature===await hash(source),'输入备份在演练期间变化');
   return {...out,unchanged:true,checkedTables:Object.keys(expected.hashes),integrity:'ok'};
 }finally{fs.rmSync(dir,{recursive:true,force:true,maxRetries:8})}
}
if(require.main===module){
 run(process.argv[2]).then(out=>console.log(JSON.stringify(out,null,2))).catch(e=>{
   console.error('隔离验收未通过。',e.code||(/^[\u4e00-\u9fff]/.test(e.message)?e.message:'请检查备份和临时空间'));process.exitCode=1;
 });
}
module.exports={run};
