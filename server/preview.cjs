'use strict';
// Dedicated, compile-time preview. Ignore the machine's live profile and configuration.
const fs=require('fs'),path=require('path');
function seed(a,room='900001',offset=0){
 const today=Math.floor((Date.now()+28800000)/86400000)*86400000-28800000;
 for(let day=1;day<=8;day++){
   const start=today-day*86400000+72000000,id=room+':'+start,end=start+3600000;
   const chats=[],records=[];
   for(let m=0;m<60;m++){
     if(m===22||m===23)continue;
     const n=(m===day+27?56:4+(m*day+offset)%13);
     for(let i=0;i<n;i++){
       const u=i%7;
       const base={room,sceneId:id,time:start+m*60000+i*940,user:'模拟观众'+u,uid:u===6?'':String(701+u+(u>=3?offset:0))};
       chats.push({...base,key:room+':dmid:'+day+'-'+m+'-'+i,text:['今天也好听','哈哈哈哈','蓝莓派','欢迎回来','晚安','喜欢这首歌'][i%6]});
       if(i===0&&m%9===0){
         const kind=m===18?'guard':m===45?'sc':'gift';
         records.push({...base,key:room+'|'+kind+'|'+day+'-'+m,kind,price:kind==='guard'?138:kind==='sc'?30:day,quantity:1,guardLevel:kind==='guard'?3:0,text:kind==='guard'?'舰长':'演示记录'});
       }
     }
   }
   const result=a.push({scenes:[{room,id,title:'模拟直播 · 第 '+(9-day)+' 场',startedAt:start,lastLiveAt:end-1000,endedAt:end,
       coverage:[[start,start+1320000],[start+1440000,end]],offlineIntervals:[[start+1340000,start+1420000]]}],records});
   while(chats.length)result.rejected.push(...a.push({chats:chats.splice(0,400)}).rejected);
   for(let m=0;m<60;m++)a.run('INSERT INTO scene_metrics VALUES(?,?,?,?,?,?,?,?)',room,id,start+m*60000,300+14*m,100+Math.round(40*Math.sin(m/8)),22+m,200+m*m,start+m*60000);
 a.recordSceneEvent({room,sceneId:id,type:'ANCHOR_LOT_START',eventId:id+'/lot',observedAt:start+600000,details:{title:'天选开始',group:'lot',detail:'模拟奖品'}});
 a.run('INSERT INTO scene_annotations VALUES(?,?,?,?,?)',room,id,JSON.stringify([day%2?'歌回':'杂谈']),'模拟场次笔记',end);
 a.run('INSERT INTO scene_bookmarks VALUES(?,?,?,?,?,?,?,?,?)',id+'-demo',room,id,start+900000,'开场曲','歌单','模拟书签',end,end);
 if(result.rejected.length)throw Error('模拟数据生成失败');
 }
}
async function preview(createApp){
 const dir=fs.mkdtempSync(path.join(require('os').tmpdir(),'BiliPreview-'));
 const native=process.argv.includes('--parent-stdin')&&process.argv.includes('--storage-progress');
 if(native){
   // Simulate the real startup switch only on this process's freshly seeded archive.
   const a=new (require('./db.cjs').Archive)(path.join(dir,'archive.sqlite'));
   try{seed(a)}finally{a.close()}
   require('./storage.cjs').storage(dir).plan({action:'move',target:path.join(dir,'migrated'),confirm:true});
 }
 const app=createApp({directory:dir,preview:true,onStorage:phase=>console.log('TOOLBOX_STORAGE '+phase),autostart:{status:async()=>({supported:false}),reconcile:async()=>{}},bilibili:{initialize:async()=>{},status:()=>({})}});
 let closed=false;
 const stop=()=>{if(closed)return;closed=true;app.close();try{fs.rmSync(dir,{recursive:true,force:true,maxRetries:5})}catch{}};
 try{
   if(!native){
     seed(app.archive);
     if(process.argv.includes('--multi-room')){seed(app.archive,'900002',10);seed(app.archive,'900003',20)}
   }
   const url=await app.start(native?Number(process.env.TOOLBOX_PORT):0);
   if(native)console.log('TOOLBOX_READY');
   else {
   console.log('本地模拟预览 · 查看历史复盘和长期分析 · UID 701');
   console.log('PREVIEW '+url);
   console.log('按 Ctrl+C 结束预览。');
   }
   for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>{stop();process.exit(0)});
   if(native||process.argv.includes('--check-preview')){process.stdin.once('end',stop);process.stdin.resume()}
   else if(process.platform==='win32')require('child_process').spawn('explorer.exe',[url],{detached:true,stdio:'ignore'}).unref();
 }catch(e){stop();throw e}
}
module.exports={preview,seed};