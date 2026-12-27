'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {fixture}=require('./next-fixture.cjs');
const {storage}=require('../server/storage.cjs');
const {session}=require('../server/reader.cjs');
test('193 room cache uses current revisions and respects subsets, late data, manual purge and dictionary',t=>{
 const {a,file,room,p,ids,start}=fixture(t);
 const s=session(file);
 try{
   const run=(args={})=>s.request('aggregate',p(args).toString(),a.mutationVersion,e=>a.writeSceneCacheIfCurrent(e));
   const one=run();assert.equal(one.total,2);assert.equal(run().cached,2);
   const old=s.queries.roomTotals.get(room);
   assert.ok(old);
   assert.equal(run({id:ids[0]}).total,1);assert.equal(run().total,2);
   assert.equal(s.queries.roomTotals.get(room),old);
   a.invalidateSceneCache(room);assert.equal(run().cached,0);
   const key=room+':dmid:late1';
   a.push({chats:[{key,room,sceneId:ids[0],user:'甲',uid:'44',text:'蓝莓派',time:start+50}]});
   assert.equal(run().total,3);assert.equal(run().uniqueUsers,2);
   a.push({custom_dict:[{key:'toolbox.customWords',value:'蓝莓派',updatedAt:Date.now()}]});
   assert.equal(run().wordRank.find(x=>x.word==='蓝莓派').count,3);
   const spec={room,scope:'chat',targetKey:key};
   a.deleteHistory(spec,a.previewDeletion(spec).counts);assert.equal(run().total,2);
 }finally{s.close()}
});
test('193 FIFO wraps, hits existing entries, dictionary clears all keys',t=>{
 const {a}=fixture(t),q=new(require('../server/query.cjs').Queries)(a);q.dictionary();
 for(let i=0;i<60001;i++)q.tokens({text:'哈哈'+i});
 assert.equal(q.wordCache.size,60000);assert.ok(!q.wordCache.has('哈哈0'));
 const val=q.tokens({text:'哈哈1'});assert.equal(q.tokens({text:'哈哈1'}),val);
 q.tokens({text:'额外'});assert.ok(!q.wordCache.has('哈哈1'));
 a.push({custom_dict:[{key:'toolbox.customWords',value:'蓝莓派',updatedAt:Date.now()}]});
 q.dictionary();assert.equal(q.tokenKeys.length,0);assert.equal(q.tokenNext,0);assert.equal(q.wordCache.size,0);
});
test('193 unrelated dictionary and room deletes do not rescan the live feed',t=>{
 const {a,file,p,ids,start,room}=fixture(t),s=session(file);
 try{
   const args=p({scene:ids[0],liveWindow:1,limit:2});
   const page=()=>s.request('chats',args.toString(),a.mutationVersion,()=>{});
   const first=page(),top=first.items[0];
   args.set('after',top.time);args.set('afterKey',top.key);args.set('windowTag',first.windowTag);
   let calls=0;const q=s.queries,orig=q.page.bind(q);q.page=(...v)=>{calls++;return orig(...v)};
   const other='21300',id=other+':'+start,key=other+':dmid:old';
   a.push({scenes:[{room:other,id,startedAt:start,lastLiveAt:start+200,endedAt:start+350}],chats:[{key,room:other,sceneId:id,text:'旧',user:'甲',time:start+100}]});
   const drop=(room,targetKey)=>{const spec={room,scope:'chat',targetKey};a.deleteHistory(spec,a.previewDeletion(spec).counts)};
   drop(other,key);page();assert.equal(calls,0);
   a.push({custom_dict:[{key:'toolbox.customWords',value:'红茶',updatedAt:Date.now()}]});page();assert.equal(calls,0);
   drop(room,top.key);assert.equal(page().replace,true);assert.ok(calls);
 }finally{s.close()}
});
test('193 legacy shell defers a switch without consuming the pending target',t=>{
 const {dir}=fixture(t),target=path.join(dir,'target');
 storage(dir).plan({action:'move',confirm:true,target});
 const old=storage(dir,{allowSwitch:false});
 assert.equal(old.activate(),dir);assert.equal(fs.existsSync(target),false);
 assert.throws(()=>old.plan({action:'move',target,confirm:true}),/外壳/);
 assert.equal(storage(dir).activate(),target);
});
test('193 LIVE stale estimate is ignored in overlap and post-end flags',t=>{
 const {a,ids,start}=fixture(t);
 a.run("UPDATE scenes SET endedAt=0,payload=json_set(payload,'$.endedAt',0,'$.endEvidenceAt',0,'$.estimatedEndedAt',?,'$.inferredAt',?) WHERE id=?",start+90000000,start+100,ids[0]);
 a.run("UPDATE chats SET sceneId='unassigned',time=? WHERE sceneId=?",start+90001000,ids[0]);
 const d=require('../server/diagnostics.cjs').inspectArchive(a);
 assert.equal(d.overlappingScenes.length,0);assert.equal(d.unassignedSummary.postEndInteraction,0);assert.equal(d.unassignedSummary.needsReview,1);
});
test('193 frozen lab rejects active name and sidecars, reopens twice, uses no identifiers in the JSON',async t=>{
 const {run}=require('../scripts/frozen-lab.cjs'),{snapshot}=require('../server/archive-tools.cjs');
 const {dir,file,a,room,ids,start}=fixture(t);
 a.push({chats:[{room,sceneId:ids[0],key:room+':dmid:late',uid:'19827364',user:'不可输出的昵称',time:start+500000,text:'不可输出的弹幕'}]});
 await assert.rejects(run(file),/独立工具箱备份/);
 const f=path.join(dir,(await snapshot(file,dir)).file);
 fs.writeFileSync(f+'-wal','',{flag:'wx'});await assert.rejects(run(f),/含日志/);fs.unlinkSync(f+'-wal');
 const before=fs.readFileSync(f),out=await run(f);
 assert.deepEqual(fs.readFileSync(f),before);assert.equal(out.passes.length,3);
 assert.equal(out.checkedTables.length,8);assert.ok(out.passes.every(x=>x.eventOverruns===1));
 for(const token of ['不可输出的','19827364',dir,ids[0],path.basename(f)])assert.ok(!JSON.stringify(out).includes(token));
});
test('193 network enumeration refused: no LAN activation and local health stays available',async t=>{
 const {dir}=fixture(t);
 const app=require('../server/main.cjs').createApp({directory:dir,networkInterfaces:()=>{throw Error('unsupported')},bilibili:{initialize:async()=>{},status:()=>({})},autostart:{status:async()=>({}),reconcile:async()=>{}}});
 try{
   const base=await app.start(0);
   const res=await fetch(base+'/api/network',{method:'POST',headers:{'X-Toolbox-Token':app.token,'Content-Type':'application/json'},body:JSON.stringify({enabled:true})});
   assert.equal(res.status,503);assert.notEqual(app.archive.one("SELECT value FROM metadata WHERE key='lan'")?.value,'1');
   assert.equal((await fetch(base+'/api/health')).status,200);
 }finally{app.close()}
});
