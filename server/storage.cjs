'use strict';
const fs=require('node:fs'),path=require('node:path');
const {randomUUID}=require('node:crypto');
const {DatabaseSync}=require('node:sqlite');
const {select,review}=require('./archive-tools.cjs');
function save(file,data){
 const tmp=file+'.'+randomUUID();
 fs.writeFileSync(tmp,JSON.stringify(data),{flag:'wx',flush:true,mode:0o600});
 fs.renameSync(tmp,file);
}
function fresh(target){
 if(typeof target!=='string'||!path.isAbsolute(target)||target.includes('\0')||fs.existsSync(target)||/^[\\/]{2}/.test(target))
   throw Error('请指定本机尚不存在的绝对目录');
 const parent=path.dirname(target);
 if(!fs.statSync(parent).isDirectory())throw Error('父目录不存在');
 return path.join(fs.realpathSync(parent),path.basename(target));
}
function storage(root){
 const file=path.join(root,'storage.json');
 let conf=fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):{dir:root,hours:0};
 const persist=values=>{const next={...conf,...values};save(file,next);conf=next};
 function plan(input){
   if(input.action==='cancel')persist({pending:null,error:''});
   else if(input.action==='schedule'){
     if(![0,1,6,12,24,48,168].includes(input.hours))throw Error('不支持的备份周期');
     persist({hours:input.hours,since:Date.now()});
   }else{
     if(!['move','restore'].includes(input.action)||input.confirm!==true)throw Error('请确认操作');
     if(input.action==='restore')select(path.join(conf.dir,'archive-backups'),input.file);
     persist({pending:{target:fresh(input.target),file:input.action==='restore'?input.file:null},error:''});
   }
   return conf;
 }
 // Only called before the collector opens. A failed operation leaves the old pointer intact.
 function activate(){
   const active=path.join(conf.dir,'archive.sqlite');
   if(conf.dir!==root&&!fs.existsSync(active))throw Error('归档目录不可用，已停止以避免误建空库');
   if(!conf.pending)return conf.dir;
   try{
     const {file:name,target}=conf.pending;
     const src=name?select(path.join(conf.dir,'archive-backups'),name):active;
     if(!fs.existsSync(src))throw Error('缺少源数据库');
     if(name)review(src,false);
     const dest=fresh(target);fs.mkdirSync(dest,{mode:0o700});
     const tmp=path.join(dest,'archive.partial');
     const db=new DatabaseSync(src,{readOnly:true,timeout:3000});
     try{
       const space=fs.statfsSync(dest);
       if(space.bavail*space.bsize<fs.statSync(src).size*1.15+67108864)throw Error('空间不足');
       db.prepare('VACUUM INTO ?').run(tmp);
     }finally{db.close()}
     review(tmp,false);
     const {Archive}=require('./db.cjs');
     const check=new Archive(tmp);check.close();review(tmp,false);
     fs.renameSync(tmp,path.join(dest,'archive.sqlite'));
     persist({dir:dest,previous:conf.dir,pending:null,error:'',since:Date.now()});
   }catch(e){persist({pending:null,error:'切换失败，保留原库。'+e.message})}
   return conf.dir;
 }
 let retry=0,lastAutoError='';
 function tick(jobs,now=Date.now()){
   if(!conf.hours||now<retry)return;
   try{
     const state=jobs.status();
     if(state.task.state==='running')return;
     if(now-Math.max(conf.since||0,state.backups[0]?.created||0)<conf.hours*3600000)return;
     retry=now+300000;jobs.start('backup');lastAutoError='';
   }catch(e){lastAutoError=e.message;retry=now+300000}
 }
 return {activate,plan,tick,status:()=>({...conf,lastAutoError})};
}
module.exports={storage};