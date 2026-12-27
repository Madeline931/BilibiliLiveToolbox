'use strict';
const assert=require('node:assert/strict'),path=require('path');
const child=require('child_process').spawn(process.argv[2]||path.resolve('src-tauri/binaries/BiliPreview.exe'),['--check-preview'],{windowsHide:true,stdio:['pipe','pipe','inherit']});
(async()=>{
 try{
   const url=await new Promise((resolve,reject)=>{
     let text='';
     const timeout=setTimeout(()=>{child.kill();reject(Error('preview timeout'))},30000);
     child.on('exit',code=>{clearTimeout(timeout);reject(Error('preview exited '+code))});
     child.stdout.on('data',d=>{text+=d;const m=text.match(/PREVIEW (http:\/\/127\.0\.0\.1:\d+)\s/);if(m){clearTimeout(timeout);resolve(m[1])}});
   });
   const html=await (await fetch(url)).text();
   const token=html.match(/name="toolbox-token" content="([^"]+)"/)[1];
   const get=async (route,method='GET')=>fetch(url+'/api/'+route,{method,headers:{'X-Toolbox-Token':token}});
   const boot=await (await get('bootstrap')).json();
   assert.equal(boot.preview,true);
   assert.deepEqual(boot.archiveRooms,['900001']);
   const scenes=(await (await get('scenes?room=900001')).json()).scenes;
   assert.equal(scenes.length,8);
   assert.equal((await get('storage','POST')).status,403);
   const d=await (await get('replay?room=900001&scene='+scenes[0].id)).json();
   assert.equal(d.gaps.length,1);assert.equal(d.offline.length,1);
   const v=await (await get('viewer?room=900001&uid=701')).json();
   assert.equal(v.people[0].scenes.length,8);
   console.log('preview PASS',d.bins.length,d.peaks.length,v.people[0].chats);
 }finally{child.stdin.end()}
})().catch(e=>{console.error(e.message);process.exitCode=1})