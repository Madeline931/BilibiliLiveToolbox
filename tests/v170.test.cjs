'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {fixture}=require('./next-fixture.cjs');
const {Archive}=require('../server/db.cjs');
const {storage}=require('../server/storage.cjs');
const {snapshot}=require('../server/archive-tools.cjs');
test('170 read-only worker, preheat, full aggregates, UID dedup and cache changes',async t=>{
 const {a,r,room,start,ids,p,file}=fixture(t);
 const ro=new Archive(file,{readOnly:true});
 try{assert.throws(()=>ro.run('DELETE FROM chats'),/readonly/)}finally{ro.close()}
 await r.warm();
 const run=()=>r.run('aggregate',p());
 const one=await run();
 assert.equal(one.total,2);assert.equal(one.uniqueUsers,1);assert.equal(one.cached,1);
 assert.equal(one.emojiRank[0].count,2);
 assert.equal((await run()).cached,2);
 const key=room+':dmid:late';
 const pending=[];
 const {execute}=require('../server/reader.cjs');
 a.invalidateSceneCache(room);
 execute(file,'aggregate',p().toString(),a.mutationVersion,entry=>pending.push(entry));
 a.push({chats:[{room,key,sceneId:ids[0],time:start+200,user:'同名',uid:'702',text:'蓝莓派'}]});
 assert.equal(a.writeSceneCacheIfCurrent(pending.find(x=>x.sceneId===ids[0])),false);
 assert.equal((await run()).uniqueUsers,2);
 a.push({custom_dict:[{key:'toolbox.customWords',value:'蓝莓派',updatedAt:Date.now()}]});
 const changed=await run();assert.equal(changed.cached,0);assert.equal(changed.wordRank.find(x=>x.word==='蓝莓派').count,3);
 const spec={scope:'chat',room,targetKey:key};
 a.deleteHistory(spec,a.previewDeletion(spec).counts);
 assert.equal((await run()).total,2);
 assert.equal((await r.run('stats',p({scene:ids[0]}))).records.totalYuan,12.34);
 assert.ok((await r.run('audit',p())).plans[0].plan.length);
});
test('170 automatic schedule disabled by default, retries bounded, persistent',t=>{
 const {dir}=fixture(t),s=storage(dir);
 let n=0;const jobs={status:()=>({task:{},backups:[]}),start:()=>n++};
 const now=Date.now()+7200000;s.tick(jobs,now);assert.equal(n,0);
 s.plan({action:'schedule',hours:1});s.tick(jobs,now);s.tick(jobs,now+1);
 assert.equal(n,1);assert.equal(storage(dir).status().hours,1);
});
test('170 validated migration and restore to fresh directory, stale destination rollback',async t=>{
 const {dir,file}=fixture(t),s=storage(dir),target=path.join(dir,'new'),dest=path.join(dir,'restored');
 const backup=await snapshot(file,path.join(dir,'archive-backups'));
 const plan={action:'restore',file:backup.file,target:dest,confirm:true};
 assert.throws(()=>s.plan({...plan,target:dir}));
 s.plan(plan);assert.equal(storage(dir).activate(),dest);
 const restored=new Archive(path.join(dest,'archive.sqlite'));
 try{assert.equal(restored.one('SELECT SUM(price) n FROM records').n,24.68)}finally{restored.close()}
 const x=storage(dir);
 x.plan({action:'move',target,confirm:true});assert.equal(x.activate(),target);
 const y=storage(dir),blocked=path.join(dir,'collision');
 y.plan({action:'move',target:blocked,confirm:true});fs.mkdirSync(blocked);
 assert.equal(y.activate(),target);assert.ok(y.status().error);assert.ok(fs.existsSync(file));
});
test('170 delta handles matching timestamp, changed filters and bounded window',async()=>{
 const js=fs.readFileSync(path.join(__dirname,'../web/app.mjs'),'utf8');
 const responses=[[{key:'a',time:2}],[{key:'b',time:2}],[{key:'c',time:4}]],calls=[];
 const delta=Function('api','url','state',js.slice(js.indexOf('const livePages='),js.indexOf('async function refreshLive'))+';return deltaPage')(params=>{calls.push(params);return {items:responses.shift()}},(_,p)=>p,{liveEpoch:1});
 await delta('chats',{limit:2},false,1);
 assert.deepEqual((await delta('chats',{limit:2},false,1)).items.map(x=>x.key),['b','a']);
 assert.equal(calls[1].afterKey,'a');
 await delta('chats',{limit:2,q:'x'},false,1);assert.equal(calls[2].after,undefined);
});