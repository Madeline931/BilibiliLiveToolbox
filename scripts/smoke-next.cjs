'use strict';
const fs=require('node:fs'), path=require('node:path'),assert=require('node:assert/strict'),net=require('node:net'),{spawn}=require('node:child_process');
const wait=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
 const data=fs.mkdtempSync(path.join(require('os').tmpdir(),'blt-smoke-'));
 const version=require('../package.json').version;
 const {Archive}=require('../server/db.cjs');
 const a=new Archive(path.join(data,'archive.sqlite'));
 const room='30001',startedAt=Date.UTC(2026,10,1),id=room+':'+startedAt;
 a.push({scenes:[{room,id,startedAt,lastLiveAt:startedAt+40000,endedAt:startedAt+50000,coverage:[[startedAt,startedAt+30000]]}],chats:[{room,sceneId:id,time:startedAt+100,user:'测试',uid:'123',text:'演示',key:room+':dmid:1'}]});a.close();
 const migrated=path.join(data,'migrated');
 require('../server/storage.cjs').storage(data).plan({action:'move',target:migrated,confirm:true});
 const port=await new Promise(resolve=>{const server=net.createServer();server.listen(0,'127.0.0.1',()=>{const p=server.address().port;server.close(()=>resolve(p))})});
 const launch=(extra=[])=>spawn(path.resolve('src-tauri/binaries/toolbox-server-x86_64-pc-windows-msvc.exe'),['--parent-stdin','--parent-pid',String(process.pid),...extra],{windowsHide:true,env:{...process.env,TOOLBOX_APP_EXE:'',TOOLBOX_PORT:String(port),TOOLBOX_DATA_DIR:data},stdio:['pipe','pipe','pipe']});
 const old=launch();
 try{
   let text='';old.stdout.on('data',chunk=>text+=chunk);
   for(let i=0;i<100&&!text.includes('TOOLBOX_READY')&&old.exitCode===null;i++)await wait(100);
   assert.ok(text.includes('TOOLBOX_READY'));assert.ok(!text.includes('TOOLBOX_STORAGE'));
   assert.equal(fs.existsSync(migrated),false);
   const token=fs.readFileSync(path.join(data,'sync-token'),'utf8').trim();
   const status=await (await fetch('http://127.0.0.1:'+port+'/api/storage',{headers:{'X-Toolbox-Token':token}})).json();
   assert.equal(status.allowSwitch,false);assert.equal(status.pending.target,migrated);
   console.log('legacy launch defers pending switch OK');
 }finally{
   old.stdin.end();
   for(let i=0;i<50&&old.exitCode===null;i++)await wait(100);
   if(old.exitCode===null)old.kill();
 }
 const cp=launch(['--storage-progress']);
 try{
 let ready=false,output='';cp.stdout.on('data',d=>{output+=d;ready=output.includes('TOOLBOX_READY')});cp.stderr.on('data',d=>console.error(d.toString().slice(0,350)));
 for(let i=0;i<300&&!ready&&cp.exitCode===null;i++)await wait(100);
 assert.ok(ready);
 assert.deepEqual(output.split(/\r?\n/).filter(x=>x.startsWith('TOOLBOX_')),['TOOLBOX_STORAGE prepare','TOOLBOX_STORAGE copy','TOOLBOX_STORAGE verify','TOOLBOX_STORAGE done','TOOLBOX_READY']);
 assert.ok(fs.existsSync(path.join(migrated,'archive.sqlite')));
 const base='http://127.0.0.1:'+port;
 console.log(await (await fetch(base+'/api/health')).json());
 const token=fs.readFileSync(path.join(data,'sync-token'),'utf8').trim();
 const call=async(body)=>{const r=await fetch(base+'/api/archive-maintenance',{method:body?'POST':'GET',headers:{'Content-Type':'application/json','X-Toolbox-Token':token},body:body?JSON.stringify(body):undefined});if(!r.ok)throw Error(await r.text());return r.json()};
 const get=async route=>{const res=await fetch(base+'/api/'+route,{headers:{'X-Toolbox-Token':token}});if(!res.ok)throw Error(await res.text());return res.json()};
 assert.equal((await get('health')).version,version);
 assert.equal((await get('aggregate?room='+room)).total,1);
 assert.equal((await get('stats?room='+room+'&scene='+id)).total,1);
 assert.equal((await get('chats?room='+room)).items.length,1);
 assert.ok((await get('chats?liveWindow=1&room='+room+'&scene='+id)).windowTag);
 assert.equal((await fetch(base+'/api/calendar?room='+room+'&month=2026-13',{headers:{'X-Toolbox-Token':token}})).status,400);
 assert.ok((await get('audit')).objects.length);
 assert.equal((await get('storage')).hours,0);
 console.log('reader and storage OK');
 assert.equal((await get('replay?room='+room+'&scene='+id)).bins[0].chats,1);
 assert.equal((await get('calendar?room='+room+'&month=2026-11')).days[0].chats,1);
 console.log('replay and calendar OK');
 assert.equal((await get('period?room='+room+'&date=2026-11-01&period=week')).chats,1);
 assert.equal((await get('viewer?room='+room+'&uid=123')).people[0].chats,1);
 console.log('reports and viewer OK');
 let file;
 for(const action of ['backup','check','rehearse']){
   let status=await call({action,file});
   for(let j=0;j<150&&status.task.state==='running';j++){await wait(100);status=await call()}
   console.log(action,status.task.state,status.task.error||'',status.task.result?.integrity,status.task.result?.opens);
   assert.equal(status.task.state,'done');file=status.backups[0].file;
 }
 }finally{cp.stdin.end();await wait(600);if(cp.exitCode===null)cp.kill();else fs.rmSync(data,{recursive:true,force:true,maxRetries:5})}
})().catch(e=>{console.error(e);process.exitCode=1})

