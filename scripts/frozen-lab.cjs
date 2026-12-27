'use strict';
// Local use only. SQLite is never connected to the original path.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createHash}=require('node:crypto');
const {readable,verify,baseline,compare}=require('../server/archive-tools.cjs');
const {identity}=require('../server/analysis-common.cjs');
const {dateKey}=require('../server/replay.cjs');
function check(ok,why){if(!ok)throw Error(why)}
const elapsed=t=>Math.round((performance.now()-t)*100)/100;
function inspectSource(file){
 check(typeof file==='string'&&/^archive-\d{8}-\d{6}-[a-f0-9]{12}\.sqlite$/.test(path.basename(file)),'仅接受未改名的独立工具箱备份');
 check(!/^(?:\\\\|\/\/)/.test(file),'仅支持本机冻结副本');
 const s=fs.lstatSync(file);
 check(s.isFile()&&s.nlink===1&&!['-wal','-shm','-journal'].some(k=>fs.existsSync(file+k)),'拒绝链接和含日志的备份');
 return s;
}
async function hash(file){
 const h=createHash('sha256');
 for await(const chunk of fs.createReadStream(file))h.update(chunk);
 return h.digest('hex');
}
function scan(db){
 const t=performance.now();verify(db);
 const base=baseline(db),missing=[],over=[];
 const st=['chats','records'].map(table=>db.prepare('SELECT count(*) n,max(time) last FROM '+table+' WHERE room=? AND sceneId=? AND time>?'));
 for(const {id,room,endedAt} of db.prepare('SELECT id,room,endedAt FROM scenes ORDER BY id').all()){
   if(!endedAt){missing.push(id);continue}
   const events=st.map(q=>q.get(room,id,endedAt));
   if(events.some(e=>e.n))over.push([id,...events]);
 }
 return {base,edges:JSON.stringify([missing,over]),summary:{...base.stats,unended:missing.length,eventOverruns:over.length,overrunRows:over.reduce((n,x)=>n+x[1].n+x[2].n,0),integrity_check:'ok',foreign_key_check:0,scanMs:elapsed(t)}};
}
function footprint(a){
 check(!a.one('PRAGMA wal_checkpoint(TRUNCATE)').busy,'隔离库检查点未完成');
 return {bytes:a.one('PRAGMA page_count').page_count*a.one('PRAGMA page_size').page_size,...a.one('SELECT count(*) cacheRows,coalesce(sum(length(cast(payload AS BLOB))),0) payloadBytes FROM scene_cache')};
}
async function profile(a,file,load){
 const max=a.one("SELECT room,count(*) n,max(time) latest FROM chats WHERE sceneId!='unassigned' GROUP BY room ORDER BY n DESC,room LIMIT 1");
 const info=load('insights').audit(a,max?.room),idx=info.objects.find(o=>o.name==='chats_room_text_time');
 const out={method:info.method,plans:info.plans,indexBytes:idx?.bytes??null,indexPercent:idx?.bytes?+(100*idx.bytes/info.bytes).toFixed(3):null,objects:info.objects.filter(o=>/^(chats|records|scene_cache)(_|$)/.test(o.name))};
 if(!max)return out;
 const room=max.room,p=obj=>new URLSearchParams({room,...obj});
 const r=load('reader').reader(a,file,{autoWarm:false});
 try{
   a.run('DELETE FROM scene_cache');
   const before=footprint(a);
   out.largestRoomChats=max.n;
   const orphan=a.one("SELECT count(*) n FROM chats c WHERE c.room=? AND sceneId!='unassigned' AND NOT EXISTS(SELECT 1 FROM scenes s WHERE s.room=c.room AND s.id=c.sceneId)",room).n;
   let digest;
   for(const name of ['cold','warm','repeat']){
     const t=performance.now(),val=await r.run('aggregate',p());
     out[name]={ms:elapsed(t),total:val.total,hits:val.cached,people:val.uniqueUsers};
     const sig=JSON.stringify({...val,cached:0});
     check(!digest||digest===sig,'跨场排名或计数不一致');digest=sig;
     check(val.total===max.n-orphan,'跨场条数不一致');
   }
   const date=dateKey(max.latest);
   const t=performance.now(),year=await r.run('period',p({date,period:'year'}));
   out.year={year:date.slice(0,4),ms:elapsed(t),chats:year.chats};
   check(year.chats===a.one("SELECT count(*) n FROM chats WHERE room=? AND sceneId!='unassigned' AND time>=? AND time<?",room,year.from,year.to).n,'年报计数不一致');
   for(const row of a.sql("SELECT user FROM chats WHERE room=? AND sceneId!='unassigned' ORDER BY time DESC,key DESC").iterate(room)){
     if(!identity({user:row.user,room})||row.user.trim()!==row.user||row.user.length>200)continue;
     const at=performance.now(),view=await r.run('viewer',p({name:row.user}));
     out.byName={ms:elapsed(at),matchedGroups:view.people.length};check(view.people.length,'昵称检索失败');break;
   }
   const start=performance.now();
   const ended=a.rows('SELECT room,id FROM scenes WHERE endedAt>0 ORDER BY endedAt DESC');
   for(const sc of ended){
     await r.run('aggregate',new URLSearchParams({room:sc.room,id:sc.id}));
     await r.run('stats',new URLSearchParams({room:sc.room,scene:sc.id}));
   }
   const after=footprint(a);
   out.precompute={scenes:ended.length,ms:elapsed(start),before,after,fileGrowth:after.bytes-before.bytes,payloadGrowth:after.payloadBytes-before.payloadBytes};
   return out;
 }finally{r.close()}
}
// SEA has no project directory. Statically include the offline reader and schema.
const bundled={
 db:require('../server/db.cjs'),
 reader:require('../server/reader.cjs'),
 insights:require('../server/insights.cjs')
};
async function run(source,baseDir){
 const input=inspectSource(source),space=fs.statfsSync(os.tmpdir());
 check(space.bsize*space.bavail>input.size*3+67108864,'临时空间不足');
 if(require('node:sea').isSea() && baseDir)throw Error('离线版不支持外部模块路径');
 const load=name=>baseDir?require(path.join(baseDir,'server',name+'.cjs')):bundled[name];
 const {Archive}=load('db');
 const result={version:baseDir?require(path.join(baseDir,'package.json')).version:require('../package.json').version,node:process.version,bytes:input.size,passes:[]};
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'blt-frozen-')),file=path.join(dir,'copy.sqlite');
 try{
   fs.copyFileSync(source,file,fs.constants.COPYFILE_EXCL);
   const signature=await hash(file);
   check(signature===await hash(source),'输入在复制期间变化');
   let expected;
   const db=readable(file);
   try{expected=scan(db);result.before=expected.summary}finally{db.close()}
   result.checkedTables=Object.keys(expected.base.hashes);
   for(const phase of ['migration','restart-1','restart-2']){
     const at=performance.now(),a=new Archive(file);
     try{
       const openMs=elapsed(at);
       if(phase==='migration')result.profile=await profile(a,file,load);
       const current=scan(a.db);compare(expected.base,current.base);
       check(current.edges===expected.edges,'未结束或越界记录有变动');
       check(a.one("SELECT value FROM metadata WHERE key='v167-migration'"),'迁移标记缺失');
       result.passes.push({phase,openMs,...current.summary});
     }finally{a.close()}
   }
   inspectSource(source);check(signature===await hash(source),'输入备份变化');
   return {...result,unchanged:true};
 }finally{fs.rmSync(dir,{recursive:true,force:true,maxRetries:8})}
}
if(!require('node:sea').isSea()&&require.main===module)run(process.argv[2],process.argv[3]?path.resolve(process.argv[3]):undefined).then(v=>console.log(JSON.stringify(v,null,2))).catch(e=>{console.error('验收失败',e.code||(/^[\u4e00-\u9fff]/.test(e.message)?e.message:'请检查独立备份、工具版本与可用空间'));process.exitCode=1});
module.exports={run,scan,inspectSource,hash};
