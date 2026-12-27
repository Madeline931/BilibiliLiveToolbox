'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {fixture}=require('./next-fixture.cjs');
const {storage}=require('../server/storage.cjs');
const {session}=require('../server/reader.cjs');
test('192 legacy launch does not run or discard a previously confirmed switch',t=>{
 const {dir,file}=fixture(t),target=path.join(dir,'new');
 const normal=storage(dir);normal.plan({action:'move',target,confirm:true});
 const old=storage(dir,{allowSwitch:false});
 assert.equal(old.activate(),dir);
 assert.ok(fs.existsSync(file));assert.ok(!fs.existsSync(target));
 assert.equal(old.status().pending.target,target);assert.match(old.status().error,/外壳/);
 assert.throws(()=>old.plan({action:'move',target,confirm:true}),/外壳/);
 old.plan({action:'cancel'});assert.equal(storage(dir).status().pending,null);
});
test('192 native loading page queues latest status while its document parses',()=>{
 const src=fs.readFileSync(path.join(__dirname,'../src-tauri/src/storage-status.js'),'utf8');
 const events=[],para={textContent:''};
 const document={readyState:'loading',addEventListener:(key,fn)=>events.push(fn),getElementById:()=>document.readyState==='loading'?null:para};
 const show=label=>vm.runInNewContext(src.replace('__STORAGE_TEXT__',label),{document});
 show('prepare');show('copy');
 document.readyState='interactive';events.forEach(f=>f());
 assert.equal(para.textContent,'copy');show('verify');assert.equal(para.textContent,'verify');
 const rust=fs.readFileSync(path.join(__dirname,'../src-tauri/src/main.rs'),'utf8');
 assert.ok(rust.includes('include_str!("storage-status.js")'));assert.ok(rust.includes('--storage-progress'));
});
test('192 live window skips SQL scans on dictionary and other room deletes, rechecks local changes',t=>{
 const {file,a,room,p,ids,start}=fixture(t),s=session(file);
 try{
  const params=p({scene:ids[0],liveWindow:1,limit:5});
  const read=()=>s.request('chats',params.toString(),a.mutationVersion,()=>{});
  const first=read(),top=first.items[0];
  params.set('after',top.time);params.set('afterKey',top.key);params.set('windowTag',first.windowTag);
  const q=s.queries,original=q.page.bind(q);let scans=0;
  q.page=(...args)=>{scans++;return original(...args)};
  const other='6089',key=other+':dmid:1',sid=other+':'+start;
  a.push({scenes:[{room:other,id:sid,startedAt:start,endedAt:start+500,lastLiveAt:start+400}],chats:[{room:other,key,sceneId:sid,time:start+200,text:'一',user:'甲'}]});
  const drop=(room,targetKey)=>{const spec={room,scope:'chat',targetKey};a.deleteHistory(spec,a.previewDeletion(spec).counts)};
  drop(other,key);assert.deepEqual(read().items,[]);assert.equal(scans,0);
  a.push({custom_dict:[{key:'toolbox.customWords',value:'樱桃',updatedAt:Date.now()}]});
  assert.deepEqual(read().items,[]);assert.equal(scans,0);
  drop(room,top.key);assert.equal(read().replace,true);assert.ok(scans>0);
 }finally{s.close()}
});
test('192 LIVE and legacy estimate do not create a false overlap diagnosis',t=>{
 const {a,ids,start}=fixture(t);
 a.run("UPDATE scenes SET endedAt=0,payload=json_set(payload,'$.endedAt',0,'$.endEvidenceAt',0,'$.estimatedEndedAt',?,'$.inferredAt',?) WHERE id=?",start+90000000,start+100,ids[0]);
 a.run("UPDATE chats SET sceneId='unassigned',time=? WHERE sceneId=?",start+90001000,ids[0]);
 const result=require('../server/diagnostics.cjs').inspectArchive(a);
 assert.equal(result.overlappingScenes.length,0);
 assert.equal(result.unassignedSummary.postEndInteraction,0);
 assert.equal(result.unassignedSummary.needsReview,1);
});
test('192 frozen lab rejects the working filename and sidecars, retains private data only in scratch',async t=>{
 const {run}=require('../scripts/frozen-lab.cjs');
 const {snapshot}=require('../server/archive-tools.cjs');
 const {dir,file,a,room,ids,start}=fixture(t);
 a.push({chats:[{room,sceneId:ids[0],key:room+':dmid:late',uid:'19827364',user:'不可出现在报告中的昵称',time:start+500000,text:'不可出现在报告中的发言'}]});
 await assert.rejects(run(file),/冻结备份/);
 const snap=await snapshot(file,dir),f=path.join(dir,snap.file);
 fs.writeFileSync(f+'-wal','',{flag:'wx'});
 await assert.rejects(run(f),/独立/);
 fs.unlinkSync(f+'-wal');
 const before=fs.readFileSync(f);
 const result=await run(f);
 assert.deepEqual(before,fs.readFileSync(f));assert.equal(result.opens,2);
 assert.equal(result.checkedTables.length,8);
 assert.equal(result.before.eventOverruns,1);assert.equal(result.after.eventOverruns,1);
 assert.equal(result.profile.precompute.after.cacheRows,4);
 const text=JSON.stringify(result);
 for(const privateValue of ['19827364','不可出现在报告中',dir,ids[0],snap.file])assert.equal(text.includes(privateValue),false);
});
