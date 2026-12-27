'use strict';
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const {Archive}=require('../server/db.cjs'),{reader}=require('../server/reader.cjs');
async function main(){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'blt-scale-')),file=path.join(dir,'sample.sqlite');
 const a=new Archive(file),r=reader(a,file);
 try{
 const room='33001',startedAt=Date.now()-36000000,id=room+':'+startedAt,endedAt=startedAt+32000000;
 a.push({scenes:[{room,id,startedAt,lastLiveAt:endedAt-1000,endedAt,coverage:[[startedAt,endedAt]]}],
 custom_dict:[{key:'toolbox.customWords',value:'蓝莓派',updatedAt:Date.now()}]});
 a.db.prepare("WITH RECURSIVE nums(i) AS (SELECT 0 UNION ALL SELECT i+1 FROM nums WHERE i<300000) INSERT INTO chats SELECT k,?, ?,tm,u,'模拟','蓝莓派',0,json_object('key',k,'uid',u,'user','模拟','time',tm,'text','蓝莓派','emojis',json('[{\"name\":\"[蓝莓]\",\"id\":\"123\"}]')) FROM (SELECT i,'k'||i k,?+i*100 tm,CAST(i%101+1 AS TEXT) u FROM nums)").run(room,id,startedAt);
 const p=new URLSearchParams({room});
 let ticks=0;const timer=setInterval(()=>ticks++,20);
 let data;const at=performance.now();
 try{data=await r.run('aggregate',p)}finally{clearInterval(timer)}
 const elapsed=performance.now()-at;
 assert.equal(data.total,300001);assert.equal(data.uniqueUsers,101);
 assert.equal(data.wordRank.find(x=>x.word==='蓝莓派').count,300001);
 assert.equal(data.emojiRank[0].count,300001);
 const t=performance.now();assert.equal((await r.run('aggregate',p)).cached,1);
 const report={messages:data.total,words:300001,emotes:300001,users:data.uniqueUsers,coldMs:elapsed,warmMs:performance.now()-t,mainLoopTicks:ticks};
 // Pre-open the live lane so this measures queue isolation independently of process startup.
 const live=new URLSearchParams({room,scene:id,liveWindow:1,limit:1000});
 const peek=()=>r.run('chats',live);
 await peek();
 a.invalidateSceneCache(room);
 const started=performance.now();
 let finished=false;
 const warming=r.warm().then(()=>{finished=true;report.precomputeMs=performance.now()-started});
 await new Promise(resolve=>setTimeout(resolve,75));
 const queryStart=performance.now();
 const page=await peek();
 report.liveDuringPrecomputeMs=performance.now()-queryStart;
 report.liveReturnedBeforeWarm=!finished;
 assert.equal(page.items.length,1000);
 await warming;
 assert.equal((await r.run('aggregate',p)).cached,1);
 fs.writeFileSync('validation/large-scene.json',JSON.stringify(report,null,2));console.log(report);
 }finally{r.close();a.close();fs.rmSync(dir,{recursive:true,force:true,maxRetries:8})}
}
main().catch(e=>{console.error(e);process.exitCode=1});