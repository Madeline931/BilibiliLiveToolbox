'use strict';
const {spawn}=require('node:child_process');
const {join}=require('node:path');
const {isSea}=require('node:sea');
const {run,available,select}=require('./archive-tools.cjs');

// Use the same executable in SEA builds. IPC is inherited from the local
// parent only. This branch never opens the server, account or collector.
function workerMain(){
    if(!process.send)throw Error('Missing archive worker IPC');
    const send=msg=>{if(process.connected)process.send(msg,()=>{})};
    process.once('message',async job=>{
        try{
            const result=job.action==='index'?await require('./search.cjs').build(job.source,(stage,percent)=>send({stage,percent}),job.restart):await run(job,(stage,percent)=>send({stage,percent}));
            send({result});
        }catch(err){send({error:err.message});process.exitCode=1}
        finally{if(process.connected)process.disconnect()}
    });
}
function maintenance(dataDir){
    const source=join(dataDir,'archive.sqlite'),dir=join(dataDir,'archive-backups');
    let task={state:'idle'},child,closed=false;
    function status(){return {task,dir,backups:available(dir)}}
    function start(action,file,onFinish,policy){
        if(closed)throw Error('归档服务已关闭');
        if(child)throw Object.assign(Error('归档任务正在进行'),{status:409});
        if(!['backup','check','rehearse','index'].includes(action))throw Object.assign(Error('无效的操作'),{status:400});
        if(action!=='backup'&&action!=='index'){
            try{select(dir,file)}catch{throw Object.assign(Error('请选择已有备份'),{status:400})}
        }
        const args=isSea()?['--archive-task']:[join(__dirname,'main.cjs'),'--archive-task'];
        const proc=spawn(process.execPath,args,{windowsHide:true,stdio:['ignore','ignore','ignore','ipc']});
        child=proc;
        task={state:'running',action,stage:'准备中',startedAt:Date.now(),file:action==='backup'?undefined:file};
        let answer;
        proc.on('message',message=>{
            if(child!==proc)return;
            if(message.result||message.error)answer=message;
            else if(message.stage){task.stage=message.stage;task.percent=message.percent}
        });
        proc.on('error',e=>{answer={error:e.message}});
        proc.once('close',code=>{
            if(child!==proc)return;
            const ok=code===0&&answer?.result;
            task={state:ok?'done':'failed',action,startedAt:task.startedAt,finishedAt:Date.now(),
                ...(ok?{result:answer.result}:{error:answer?.error||'归档任务中断，请检查备份目录和磁盘空间'})};
            child=null;
            onFinish?.(task);
        });
        proc.send({source,dir,action,policy,restart:action==='index'&&file===true,file:task.file},err=>{if(err)answer={error:err.message}});
        return status();
    }
    return {status,start,current:()=>task,close(){
        closed=true;
        if(child){
            const proc=child;child=null;
            task={...task,state:'failed',error:'服务已关闭',finishedAt:Date.now()};
            proc.kill();
        }
    }};
}
module.exports={maintenance,workerMain};

