'use strict';
const {Archive,STATS_CACHE_VERSION}=require('./db.cjs');
const {Queries}=require('./query.cjs');
const insights=require('./insights.cjs');
const {spawn}=require('node:child_process');
const {isSea}=require('node:sea');
const {join}=require('node:path');
function session(filename){
 const a=new Archive(filename,{readOnly:true}),q=new Queries(a);
 function request(kind,query,mutationVersion,send){
   a.db.exec('BEGIN');
   try{
   a.mutationVersion=mutationVersion;
   a.writeSceneCacheIfCurrent=entry=>{send?.(entry);return true};
   const p=new URLSearchParams(query);
   switch(kind){
    case 'stats':return q.stats(p);
    case 'timeline':return q.timeline(p);
    case 'records':case 'chats':return !p.has('regex')&&p.get('liveWindow')==='1'&&p.get('room')&&p.get('scene')&&!p.has('rank')?require('./live-window.cjs').liveWindow(q,kind,p):q.page(kind,p);
    case 'aggregate':return insights.aggregate(q,p);
    case 'replay':case 'calendar':return require('./replay.cjs')[kind](a,p);
    case 'replay-bin-context':return require('./replay.cjs').replayBinContext(q,p);
    case 'replay-terms':return require('./replay.cjs').replayTerms(q,p);
    case 'scene-report':return require('./replay.cjs').sceneReport(q,p);
    case 'period':case 'period-fill':return require('./reports.cjs').period(q,p,kind==='period-fill');
    case 'compare':return require('./reports.cjs').compare(q,p);
    case 'compare-rooms':return require('./reports.cjs').compareRooms(q,p);
    case 'viewer':return require('./viewer.cjs').viewer(q,p);
    case 'viewer-suggest':return require('./viewer.cjs').suggest(q,p);
    case 'scene-tags':case 'scene-meta':case 'bookmarks':return require('./annotations.cjs').handle(a,kind,'GET',p);
    case 'wall':return require('./live-window.cjs').wall(a,p);
    case 'diagnostics':return require('./diagnostics.cjs').inspectArchive(a);
    case 'term-suggest':return insights.suggest(q,p);
    case 'term-trend':case 'trend-fill':return require('./trend.cjs').trend(q,p,kind==='trend-fill');
    case 'audit':return insights.audit(a);
    default:throw Error('未知查询');
   }
   }finally{
     a.db.exec('ROLLBACK');
     if(a.statements.size>192)a.statements.clear();
   }
 }
 return {request,close:()=>a.close(),queries:q};
}
function execute(filename,...args){
 const reader=session(filename);
 try{return reader.request(...args)}finally{reader.close()}
}
function worker(){
 if(!process.send)throw Error('需要本机 IPC');
 let connection;
 process.once('disconnect',()=>{connection?.close();process.exit(0)});
 process.on('message',job=>{
   try{
     connection??=session(job.file);
     const result=connection.request(job.kind,job.args,job.version,cache=>process.send({cache}));
     process.send({result});
   }catch(err){
     const status=err.status===400?400:500;
     process.send({error:status===400?err.message:'归档查询失败',status});
   }
 });
}
function priority(kind,p){
 if(kind==='viewer'||kind==='viewer-suggest'||kind==='period'&&p.get('part')==='summary')return 0;
 if(kind==='period'&&p.get('part')==='content')return 2;
 return 1;
}
function abortErr(){return Object.assign(Error('查询已取消'),{status:499,code:'ABORT_ERR'})}
function lane(a,file,lowPriority=false,abortable=false){
 let proc,active,closed=false;
 const queue=[];
 function detach(job){
    if(job?.signal&&job.onAbort){job.signal.removeEventListener('abort',job.onAbort);job.onAbort=null;}
 }
 function finish(error,value){
    if(!active)return;
    clearTimeout(active.timer);
    const job=active;active=null;
    detach(job);
    if(error)job.reject(error);else job.resolve(value);
    pump();
 }
 function lost(child,err){
    if(proc!==child)return;
    proc=null;try{child.kill()}catch{}finish(err);
 }
 function pump(){
   if(active||closed)return;
   while(queue.length){
     const next=queue.shift();
     if(next.signal?.aborted){detach(next);next.reject(abortErr());continue;}
     active=next;
     break;
   }
   if(!active)return;
   if(!proc){
     const c=proc=spawn(process.execPath,isSea()?['--reader']:[join(__dirname,'main.cjs'),'--reader'],{windowsHide:true,stdio:['ignore','ignore','ignore','ipc']});
     if(lowPriority)c.once('spawn',()=>{
       const os=require('node:os');
       try{os.setPriority(c.pid,os.constants.priority.PRIORITY_BELOW_NORMAL)}catch(e){console.warn('无法调低后台预热优先级',e.code)}
     });
     c.on('error',e=>lost(c,e));
     c.on('exit',()=>lost(c,Error('查询进程已退出')));
     c.on('message',msg=>{
       if(c!==proc||!active)return;
       if(msg.cache){
         try{a.writeSceneCacheIfCurrent(msg.cache)}catch(e){console.warn('预计算写入失败',e.message)}
       }else finish(msg.error?Object.assign(Error(msg.error),{status:msg.status||502}):null,msg.result);
     });
   }
   const child=proc;
   active.timer=setTimeout(()=>lost(child,Error('查询超时')),300000);
   try{
     child.send({file,version:a.mutationVersion,kind:active.kind,args:active.args},e=>{if(e&&proc===child)lost(child,e)});
   }catch(e){if(proc===child)lost(child,e)}
 }
 function run(kind,p,signal=null){
   if(signal?.aborted)return Promise.reject(abortErr());
   if(closed||queue.length>48)return Promise.reject(Object.assign(Error('查询队列繁忙'),{status:503}));
   return new Promise((resolve,reject)=>{
     const rank=priority(kind,p);
     const job={kind,rank,args:p.toString(),resolve,reject,signal,onAbort:null};
     if(signal){
       job.onAbort=()=>{
         const pos=queue.indexOf(job);
         if(pos>=0){queue.splice(pos,1);detach(job);reject(abortErr());return;}
         if(abortable&&active===job&&proc)lost(proc,abortErr());
       };
       signal.addEventListener('abort',job.onAbort,{once:true});
     }
     const index=queue.findIndex(x=>x.rank>rank);
     queue.splice(index<0?queue.length:index,0,job);
     pump();
   });
 }
 return {run,busy:()=>!!active||!!queue.length,close(){
   closed=true;
   for(const job of queue.splice(0)){detach(job);job.reject(Error('服务关闭'))}
   if(proc)lost(proc,Error('服务关闭'));
 }};
}
function reader(a,file,{autoWarm=true}={}){
 // Retain only final Top 10 results. A foreground snapshot validates the key
 // on every poll. Background work never occupies the live or interactive lane.
 const ready=new Map(),pending=new Set();
 const live=lane(a,file),interactive=lane(a,file,false,true),background=lane(a,file,true);
 let closed=false;
 function run(kind,p,signal=null){
   const fast=kind==='wall'||(kind==='stats'&&p.get('summary')==='1')||
     (['chats','records'].includes(kind)&&!p.has('regex')&&!p.has('advanced')&&p.get('liveWindow')==='1');
   const job=(fast?live:interactive).run(kind,p,signal);
   if(kind==='term-trend')return job.then(result=>{
 const key='trend:'+result.room;
 if(result.pending&&!closed&&!pending.has(key)&&pending.size<8){
  pending.add(key);background.run('trend-fill',p).catch(e=>{if(!closed)console.warn(e.message)}).finally(()=>pending.delete(key));
 }
 return result;
});
 if(kind!=='period')return job;
   return job.then(result=>{
     const key=result.contentKey;
     if(!result.partial)return result;
     if(ready.has(key))return {...result,...ready.get(key)};
     if(!closed&&!pending.has(key)&&pending.size<8){
       pending.add(key);
       const args=new URLSearchParams(p);args.set('part','content');
       if(result.asOf!=null)args.set('asOf',String(result.asOf));
       background.run('period-fill',args).then(data=>{
         if(ready.size>=16)ready.delete(ready.keys().next().value);
         const {coveredChats,pendingScenes,partial,wordRank,emojiRank}=data;
         ready.set(data.contentKey,{coveredChats,pendingScenes,partial,wordRank,emojiRank});
       }).catch(e=>{if(!closed)console.warn('内容预计算失败',e.message)}).finally(()=>pending.delete(key));
     }
     return result;
   });
 }
 let warming=false;
 async function warm(){
   if(warming||closed||interactive.busy()||live.busy())return;
   warming=true;
   try{
     const row=a.one("SELECT s.room,s.id FROM scenes s LEFT JOIN scene_data_versions v ON v.room=s.room AND v.sceneId=s.id WHERE s.endedAt>0 AND NOT EXISTS(SELECT 1 FROM scene_cache c WHERE c.cacheKey=json_array('rollup-v1',s.room,s.id) AND c.cacheVer=? AND c.dictHash=? AND c.sceneRev=s.revision AND c.dataRev=coalesce(v.dataRev,0)) ORDER BY s.endedAt DESC LIMIT 1",STATS_CACHE_VERSION,JSON.stringify(a.dictionary()));
     if(row){
       await background.run('aggregate',new URLSearchParams({room:row.room,id:row.id}));
       if(!closed)await background.run('stats',new URLSearchParams({room:row.room,scene:row.id}));
     }
   }finally{warming=false}
 }
 const timer=autoWarm?setInterval(()=>warm().catch(e=>{if(!closed)console.warn(e.message)}),15000):null;timer?.unref();
 return {run,warm,close(){
    closed=true;clearInterval(timer);
    for(const channel of [background,live,interactive])channel.close();
 }};
}
module.exports={reader,worker,execute,session,priority};
