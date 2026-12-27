'use strict';
const {Archive,STATS_CACHE_VERSION}=require('./db.cjs');
const {Queries}=require('./query.cjs');
const insights=require('./insights.cjs');
const {spawn}=require('node:child_process');
const {isSea}=require('node:sea');
const {join}=require('node:path');
function execute(filename,kind,query,mutationVersion,send){
 const a=new Archive(filename,{readOnly:true});
 try{
   a.db.exec('BEGIN');
   a.mutationVersion=mutationVersion;
   a.writeSceneCacheIfCurrent=entry=>{send(entry);return true};
   const p=new URLSearchParams(query),q=new Queries(a);
   switch(kind){
    case 'stats':return q.stats(p);
    case 'timeline':return q.timeline(p);
    case 'records':case 'chats':return q.page(kind,p);
    case 'aggregate':return insights.aggregate(q,p);
    case 'replay':case 'calendar':return require('./replay.cjs')[kind](a,p);
    case 'period':case 'viewer':case 'compare':return require('./reports.cjs')[kind](a,p);
    case 'audit':return insights.audit(a);
    default:throw Error('未知查询');
   }
 }finally{a.close()}
}
function worker(){
 if(!process.send)throw Error('需要本机 IPC');
 process.on('message',job=>{
   try{
     const result=execute(job.file,job.kind,job.args,job.version,cache=>process.send({cache}));
     process.send({result});
   }catch(err){process.send({error:err.message})}
 });
}
function reader(a,file){
 let proc,active,closed=false;
 const queue=[];
 function finish(error,value){
    if(!active)return;
    clearTimeout(active.timer);
    const job=active;active=null;
    if(error)job.reject(error);else job.resolve(value);
    pump();
 }
 function lost(child,err){
    if(proc!==child)return;
    proc=null;child.kill();finish(err);
 }
 function pump(){
   if(active||closed||!queue.length)return;
   active=queue.shift();
   if(!proc){
     const c=proc=spawn(process.execPath,isSea()?['--reader']:[join(__dirname,'main.cjs'),'--reader'],{windowsHide:true,stdio:['ignore','ignore','ignore','ipc']});
     c.on('error',e=>lost(c,e));
     c.on('exit',()=>lost(c,Error('查询进程已退出')));
     c.on('message',msg=>{
       if(c!==proc||!active)return;
       if(msg.cache){
         try{a.writeSceneCacheIfCurrent(msg.cache)}catch(e){console.warn('预计算写入失败',e.message)}
       }else finish(msg.error?Error(msg.error):null,msg.result);
     });
   }
   const child=proc;
   active.timer=setTimeout(()=>lost(child,Error('查询超时')),300000);
   child.send({file,version:a.mutationVersion,kind:active.kind,args:active.args},e=>{if(e)lost(child,e)});
 }
 function run(kind,p){
   if(closed||queue.length>48)return Promise.reject(Error('查询队列繁忙'));
   return new Promise((resolve,reject)=>{queue.push({kind,args:p.toString(),resolve,reject});pump()});
 }
 let warming=false;
 async function warm(){
   if(warming||active||closed)return;
   warming=true;
   try{
     const row=a.one("SELECT s.room,s.id FROM scenes s LEFT JOIN scene_data_versions v ON v.room=s.room AND v.sceneId=s.id WHERE s.endedAt>0 AND NOT EXISTS(SELECT 1 FROM scene_cache c WHERE c.cacheKey=json_array('rollup-v1',s.room,s.id) AND c.cacheVer=? AND c.dictHash=? AND c.sceneRev=s.revision AND c.dataRev=coalesce(v.dataRev,0)) ORDER BY s.endedAt DESC LIMIT 1",STATS_CACHE_VERSION,JSON.stringify(a.dictionary()));
     if(row){
       await run('aggregate',new URLSearchParams({room:row.room,id:row.id}));
       if(!closed)await run('stats',new URLSearchParams({room:row.room,scene:row.id}));
     }
   }finally{warming=false}
 }
 const timer=setInterval(()=>warm().catch(e=>{if(!closed)console.warn(e.message)}),15000);timer.unref();
 return {run,warm,close(){
   closed=true;clearInterval(timer);
   for(const job of queue.splice(0))job.reject(Error('服务关闭'));
   if(proc)lost(proc,Error('服务关闭'));
 }};
}
module.exports={reader,worker,execute};