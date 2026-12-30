'use strict';
const fs=require('node:fs'),path=require('node:path');
const {randomUUID}=require('node:crypto');
const {select,review,readable}=require('./archive-tools.cjs');
function save(file,data){
 const tmp=file+'.'+randomUUID();
 fs.writeFileSync(tmp,JSON.stringify(data),{flag:'wx',flush:true,mode:0o600});
 try{fs.renameSync(tmp,file)}catch(e){fs.rmSync(tmp,{force:true});throw e}
}
function fresh(target){
 if(typeof target!=='string'||!path.isAbsolute(target)||target.includes('\0')||fs.existsSync(target)||/^[\\/]{2}/.test(target))
   throw Error('请指定本机尚不存在的绝对目录');
 const parent=path.dirname(target);
 if(!fs.statSync(parent).isDirectory())throw Error('父目录不存在');
 return path.join(fs.realpathSync(parent),path.basename(target));
}
function storage(root,{allowSwitch=true}={}){
 const blocked='当前桌面外壳不支持迁移进度，请使用配套新版外壳或独立后端。';
 const file=path.join(root,'storage.json');
 let conf=fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):{dir:root,hours:0};
 const persist=values=>{const next={...conf,...values};save(file,next);conf=next};
 function plan(input){
   if(input.action==='cancel')persist({pending:null,error:''});
   else if(input.action==='schedule'){
     if(![0,1,6,12,24,48,168].includes(input.hours))throw Error('不支持的备份周期');
     const {keepCount=0,maxTotalGB=0}=input;
   if(![0,3,5,7,14,30].includes(keepCount)||![0,10,20,50].includes(maxTotalGB))throw Error('无效保留策略');
   persist({hours:input.hours,keepCount,maxTotalGB,since:Date.now()});
   }else{
     if(!allowSwitch)throw Error(blocked);
     if(!['move','restore'].includes(input.action)||input.confirm!==true)throw Error('请确认操作');
     if(input.action==='restore')select(path.join(conf.dir,'archive-backups'),input.file);
     persist({pending:{target:fresh(input.target),file:input.action==='restore'?input.file:null},error:''});
   }
   return conf;
 }
 // Only called before the collector opens. A failed operation leaves the old pointer intact.
 function activate(progress=()=>{}){
   const active=path.join(conf.dir,'archive.sqlite');
   if(conf.dir!==root&&!fs.existsSync(active))throw Error('归档目录不可用，已停止以避免误建空库');
   if(!conf.pending||!allowSwitch)return conf.dir;
   let stage;
   try{
     const {file:name,target}=conf.pending;
     const src=name?select(path.join(conf.dir,'archive-backups'),name):active;
     if(!fs.existsSync(src))throw Error('缺少源数据库');
     progress('prepare');
     const dest=fresh(target),parent=path.dirname(dest);
     const db=readable(src);
     let tmp;
     try{
       const space=fs.statfsSync(parent);
       const actual=fs.statSync(src).size+(fs.statSync(src+'-wal',{throwIfNoEntry:false})?.size||0);
       const logical=db.prepare('PRAGMA page_count').get().page_count*db.prepare('PRAGMA page_size').get().page_size;
       if(space.bavail*space.bsize<Math.max(actual,logical)*1.15+67108864)throw Error('空间不足（含 WAL 和安全余量）');
       if(name)review(src,false);
       stage=fs.mkdtempSync(path.join(parent,'.blt-migration-'));
       tmp=path.join(stage,'archive.sqlite');
       progress('copy');
       // The source handle remains SQLITE_OPEN_READONLY. VACUUM must write its destination.
       db.exec('PRAGMA query_only=OFF');
       db.prepare('VACUUM INTO ?').run(tmp);
     }finally{db.close()}
     progress('verify');
     const {Archive}=require('./db.cjs');
     const check=new Archive(tmp);check.close();
     review(tmp,false);
     fresh(dest);
     fs.renameSync(stage,dest);
     stage=dest;
     persist({dir:dest,previous:conf.dir,pending:null,error:'',since:Date.now()});
   }catch(e){
     let error='切换失败，保留原库。'+e.message;
     if(stage)try{
       for(const suffix of ['-wal','-shm','-journal',''])fs.rmSync(path.join(stage,'archive.sqlite'+suffix),{force:true});
       fs.rmdirSync(stage);
     }catch{error+=' 临时目录清理未完成，请检查 '+stage}
     persist({pending:null,error});
   }
   progress('done');
   return conf.dir;
 }
 let retry=0,lastAutoError='';
 function tick(jobs,now=Date.now()){
   if(!conf.hours||now<retry)return;
   try{
     const state=jobs.status();
     if(state.task.state==='running')return;
     if(now-Math.max(conf.since||0,state.backups.find(b=>b.auto)?.created||0)<conf.hours*3600000)return;
     retry=now+300000;jobs.start('backup',undefined,result=>{lastAutoError=result.state==='failed'?result.error:''},{keepCount:conf.keepCount||0,maxTotalGB:conf.maxTotalGB||0});
   }catch(e){lastAutoError=e.message;retry=now+300000}
 }
 return {activate,plan,tick,status:()=>({...conf,lastAutoError,allowSwitch,error:allowSwitch?conf.error:[conf.error,conf.pending?'已暂停待执行的目录切换。':'',blocked].filter(Boolean).join(' ')})};
}
module.exports={storage};