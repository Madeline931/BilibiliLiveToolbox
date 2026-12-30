'use strict';
const assert=require('node:assert/strict'),path=require('path');
const native=process.argv.includes('--desktop');
const binary=process.argv[2]||path.resolve('src-tauri/binaries/BiliPreview.exe');
const js=binary.endsWith('.cjs');
const multi=process.argv.includes('--multi-room');
const args=native?['--parent-stdin','--storage-progress','--parent-pid',String(process.pid)]:['--check-preview',...(multi?['--multi-room']:[])];
(async()=>{
 const probe=require('node:net').createServer();
 await new Promise((resolve,reject)=>probe.once('error',reject).listen(0,'127.0.0.1',resolve));
 const port=probe.address().port;
 await new Promise(resolve=>probe.close(resolve));
 const child=require('child_process').spawn(js?process.execPath:binary,js?[binary,...args]:args,
   {windowsHide:true,stdio:['pipe','pipe','inherit'],env:{...process.env,TOOLBOX_PORT:String(port)}});
 try{
   const url=await new Promise((resolve,reject)=>{
     let text='';
     const timeout=setTimeout(()=>{child.kill();reject(Error('preview timeout'))},30000);
     child.on('exit',code=>{clearTimeout(timeout);reject(Error('preview exited '+code))});
     child.stdout.on('data',d=>{text+=d;const m=text.match(/PREVIEW (http:\/\/127\.0\.0\.1:\d+)\s/);if(native&&text.includes('TOOLBOX_READY')){
       clearTimeout(timeout);
       const lines=text.trim().split(/\r?\n/);
       if(lines.join(',')!=='TOOLBOX_STORAGE prepare,TOOLBOX_STORAGE copy,TOOLBOX_STORAGE verify,TOOLBOX_STORAGE done,TOOLBOX_READY')return reject(Error('unexpected handshake'));
       console.log(lines.join(' -> '));
       child.stdout.destroy();
       resolve('http://127.0.0.1:'+port);
     }else if(!native&&m){clearTimeout(timeout);resolve(m[1])}});
   });
   const html=await (await fetch(url)).text();
   const token=html.match(/name="toolbox-token" content="([^"]+)"/)[1];
   const get=async (route,method='GET')=>fetch(url+'/api/'+route,{method,headers:{'X-Toolbox-Token':token}});
   const boot=await (await get('bootstrap')).json();
   assert.equal(boot.preview,true);
   if(multi){
     assert.deepEqual(boot.archiveRooms,['900001','900002','900003']);
     const date=new Date(Date.now()+28800000-86400000).toISOString().slice(0,10);
     const d=await (await get('compare-rooms?rooms=900001,900002,900003&period=month&date='+date)).json();
     assert.equal(d.intersection,3);assert.equal(d.pairs.length,3);
     const profile=await (await get('viewer?room=900001&scope=all&uid=701')).json();
     assert.equal(profile.people[0].footprints.length,3);
     assert.equal(profile.people[0].participated,24);
     console.log('PASS three-room intersection and 24-scene profile');
   }else assert.deepEqual(boot.archiveRooms,['900001']);
   const scenes=(await (await get('scenes?room=900001')).json()).scenes;
   assert.equal(scenes.length,8);
   assert.equal((await get('storage','POST')).status,403);
   const d=await (await get('replay?room=900001&scene='+scenes[0].id)).json();
   assert.equal((await get('scene-tags?room=900001')).status,200);
   for(const route of ['scene-meta','bookmarks','search-index'])assert.equal((await get(route,'POST')).status,403);
   assert.equal((await fetch(url+'/export.mjs')).status,200);
   assert.ok(d.bins.some(b=>b.online>0));assert.ok(d.events.some(e=>e.group==='lot'));assert.equal(d.bookmarks.length,1);
   assert.equal(d.gaps.length,1);assert.equal(d.offline.length,1);
   const v=await (await get('viewer?room=900001&uid=701')).json();
   assert.equal(v.people[0].scenes.length,8);
   console.log('preview PASS',d.bins.length,d.peaks.length,v.people[0].chats);
 }finally{child.stdin.end()}
})().catch(e=>{console.error(e.message);process.exitCode=1})