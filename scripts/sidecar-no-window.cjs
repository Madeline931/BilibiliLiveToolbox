'use strict';
// Windows executable integration, with a deliberately absent UI consumer.
// This is not a test of WebView2, tray input or of the Rust timer itself.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),net=require('node:net');
const {spawn}=require('node:child_process'),{once}=require('node:events');
const assert=require('node:assert/strict');
const {setTimeout:wait}=require('node:timers/promises');
const {Archive}=require('../server/db.cjs');
const {storage}=require('../server/storage.cjs');
const {version}=require('../package.json');
async function choosePort(){
 for(let n=0;n<16;n++){
  const probe=net.createServer();
  await new Promise((ok,bad)=>probe.once('error',bad).listen(0,'127.0.0.1',ok));
  const port=probe.address().port;
  await new Promise(ok=>probe.close(ok));
  if(port>=1024&&port<65535&&port!==18765)return port;
 }
 throw Error('No test port');
}
async function run(){
 const source=path.resolve(__dirname,'../src-tauri/binaries/toolbox-server-x86_64-pc-windows-msvc.exe');
 assert.equal(process.platform,'win32');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'blt-win-test-'));
 try{
  const exe=path.join(dir,'test-service.exe'),target=path.join(dir,'moved');
  fs.copyFileSync(source,exe,fs.constants.COPYFILE_EXCL);
  new Archive(path.join(dir,'archive.sqlite')).close();
  storage(dir).plan({action:'move',target,confirm:true});
  const startedAt=Date.UTC(2026,0,1),rooms=['901001','901002'];
  async function launch(round){
   const port=await choosePort(),base='http://127.0.0.1:'+port;
   const env={...process.env,LOCALAPPDATA:dir,TOOLBOX_DATA_DIR:dir,TOOLBOX_PORT:String(port),TOOLBOX_APP_EXE:''};
   const cp=spawn(exe,['--parent-pid',String(process.pid),'--parent-stdin','--storage-progress'],{
    stdio:['pipe','pipe','pipe'],env,cwd:dir,windowsHide:true
   });
   const exit=once(cp,'exit');
   const start=performance.now();let output='';
   const deadline=setTimeout(()=>cp.kill(),90000);
   try{
    let health;
    while(performance.now()-start<15000&&cp.exitCode===null){
      try{health=await (await fetch(base+'/api/health',{signal:AbortSignal.timeout(500)})).json();break}catch{await wait(100)}
    }
    assert.equal(health?.version,version);
    assert.equal(health.ready,true);
    const token=fs.readFileSync(path.join(dir,'sync-token'),'utf8').trim();
    async function api(route,data){
      const res=await fetch(base+'/api/'+route,{method:data?'POST':'GET',headers:{'X-Toolbox-Token':token,'Content-Type':'application/json'},
       body:data?JSON.stringify(data):undefined,signal:AbortSignal.timeout(5000)});
      assert.equal(res.status,200);return res.json();
    }
    assert.equal((await api('storage')).dir,target);
    console.log('round',round,'healthy without UI in ms',Math.round(performance.now()-start));
    if(round===0){
      const scenes=rooms.map(room=>({room,id:room+':'+startedAt,startedAt,lastLiveAt:startedAt+59000,endedAt:startedAt+60000,title:'模拟直播'}));
      const initial=await api('sync/push',{scenes});
      assert.equal(initial.changedCounts.scenes,2);
      for(const at of [0,12,24,36,46]){
        await wait(Math.max(0,start+1000*at-performance.now()));
        const chats=rooms.map(room=>({room,sceneId:room+':'+startedAt,key:room+':dmid:'+at,
          time:startedAt+at*1000+100,user:'模拟观众',uid:'701',text:'验证弹幕'}));
        assert.equal((await api('sync/push',{chats})).changedCounts.chats,2);
        console.log('no UI at s',at,'two writes OK');
      }
    }
    for(const room of rooms)assert.equal((await api('aggregate?room='+room)).total,5);
    console.log('two room totals OK, attaching stdout after',Math.round(performance.now()-start),'ms');
   }finally{
    cp.stdout.on('data',s=>{output+=s});
    cp.stdin.end();
    try{assert.equal((await exit)[0],0)}finally{clearTimeout(deadline)}
   }
   const expected=round?[]:['prepare','copy','verify','done'].map(p=>'TOOLBOX_STORAGE '+p);
   assert.deepEqual(output.trim().split(/\r?\n/),[...expected,'TOOLBOX_READY']);
   console.log('handshake and clean exit OK');
  }
  await launch(0);await launch(1);
 }finally{fs.rmSync(dir,{recursive:true,force:true,maxRetries:5,retryDelay:300})}
}
run().catch(e=>{console.error(e);process.exitCode=1});
