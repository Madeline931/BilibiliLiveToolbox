'use strict';
const {spawn}=require('node:child_process'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),net=require('node:net'),os=require('node:os');
const {once}=require('node:events');
const {Archive}=require('../server/db.cjs'),{storage}=require('../server/storage.cjs');
const wait=n=>new Promise(resolve=>setTimeout(resolve,n));
const driver=process.argv[2];
async function test(){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'handshake-')),target=path.join(dir,'new');
 try{
 new Archive(path.join(dir,'archive.sqlite')).close();
 storage(dir).plan({action:'move',target,confirm:true});
 for(const supports of [false,true]){
   const socket=net.createServer();socket.listen(0,'127.0.0.1');await once(socket,'listening');
   const {port}=socket.address();await new Promise(r=>socket.close(r));
   const cp=spawn(process.execPath,['server/main.cjs','--parent-pid',String(process.pid),'--parent-stdin',...(supports?['--storage-progress']:[])],{
    env:{...process.env,TOOLBOX_APP_EXE:'',TOOLBOX_PORT:String(port),TOOLBOX_DATA_DIR:dir},stdio:['pipe','pipe','inherit']});
   const rust=spawn(driver,[],{stdio:['pipe','pipe','inherit']});
   const exit=once(rust,'exit');
   const timer=setTimeout(()=>{cp.kill();rust.kill()},60000);
   let log='',labels='';
   rust.stdout.on('data',d=>labels+=d);
   try{
    for await(const d of cp.stdout){
      const text=d.toString();log+=text;
      for(const line of text.trim().split(/\r?\n/)){
       if(!line)continue;
       rust.stdin.write(line+'\n');
       if(line==='TOOLBOX_STORAGE copy'&&process.argv.includes('--delay')){
         console.log('Injecting 31 s delay on the stdout link');await wait(31000);
         assert.equal(rust.exitCode,null);
       }
      }
      if(log.includes('TOOLBOX_READY'))break;
    }
    rust.stdin.end();
    assert.equal((await exit)[0],0);
    assert.equal(labels.trim().split('\n').length,supports?5:1);
    assert.equal(labels.trim().split('\n').at(-1),'READY');
    const base='http://127.0.0.1:'+port;
    const res=await fetch(base+'/api/storage',{headers:{'X-Toolbox-Token':fs.readFileSync(path.join(dir,'sync-token'),'utf8').trim()}});
    const data=await res.json();
    assert.equal(data.allowSwitch,supports);assert.equal(data.dir,supports?target:dir);
    assert.equal(!!data.pending,!supports);
    console.log({supports,log,labels,ok:true});
   }finally{
    cp.stdin.end();if(cp.exitCode===null)await once(cp,'exit');
    if(rust.exitCode===null)rust.kill();clearTimeout(timer);
   }
 }
 }finally{fs.rmSync(dir,{recursive:true,force:true,maxRetries:5})}
}
test().catch(e=>{console.error(e);process.exitCode=1});
