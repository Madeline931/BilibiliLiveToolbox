'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path');
const {fixture}=require('./next-fixture.cjs');
const {Archive}=require('../server/db.cjs');
const {storage}=require('../server/storage.cjs'),{identity}=require('../server/insights.cjs');
const {createApp}=require('../server/main.cjs');
test('191 restored LIVE ignores historical estimate, short room numbers resolve',async t=>{
 const {a,r,room,ids,p,start}=fixture(t);
 a.run("UPDATE scenes SET endedAt=0,lastLiveAt=?,payload=json_set(payload,'$.lastLiveAt',?,'$.endedAt',0,'$.endEvidenceAt',0,'$.estimatedEndedAt',?,'$.inferredAt',?) WHERE id=?",start+10000000,start+10000000,start+1000000,start+1100000,ids[0]);
 const d=await r.run('replay',p({scene:ids[0]}));assert.equal(d.stop,start+10000000);
 const q=p();ids.forEach(id=>q.append('id',id));
 const row=(await r.run('compare',q)).rows[0];assert.equal(row.estimatedEnd,false);assert.equal(row.duration,null);
 a.run("INSERT INTO room_aliases(alias,room) VALUES('99',?)",room);
 assert.equal((await r.run('aggregate',p({room:'99'}))).total,2);
 assert.equal((await r.run('viewer',p({room:'99',uid:'701'}))).people.length,1);
 assert.equal((await r.run('replay',p({room:'99',scene:ids[0]}))).stop,d.stop);
});
test('191 exclude placeholder identities consistently, UID wins',async t=>{
 const {a,r,p,room,ids,start}=fixture(t);
 const list=['未知用户','小***白','匿名','A＊＊B','0','  ','匿名用户'];
 a.push({chats:list.map((user,i)=>({room,user,sceneId:ids[0],time:start+500+i,key:room+':dmid:m'+i,text:'测试'}))});
 for(const user of list)assert.equal(identity({room,user}),null);
 assert.equal(identity({room,user:'未知用户',uid:'32'}),'uid:32');
 assert.equal((await r.run('stats',p({scene:ids[0]}))).uniqueUsers,1);
 assert.equal((await r.run('aggregate',p())).uniqueUsers,1);
});
test('191 service returns HTTP 400 for invalid input and keeps worker usable',async t=>{
 const {dir,room}=fixture(t);
 const app=createApp({directory:dir,autostart:{status:async()=>({}),reconcile:async()=>{}},bilibili:{initialize:async()=>{},status:()=>({})}});
 try{
   const base=await app.start(0);
   const get=route=>fetch(base+'/api/'+route+'&room='+room,{headers:{'X-Toolbox-Token':app.token}});
   for(const route of ['calendar?month=2026-13','period?date=2026-02-29','viewer?uid=0','compare?id=100:1','replay?scene=foreign','aggregate?id=x'])assert.equal((await get(route)).status,400,route);
   assert.equal((await get('period?period=week')).status,200);
 }finally{app.close()}
});
test('191 failed restore leaves target reusable and active DB intact',t=>{
 const {dir,file}=fixture(t),target=path.join(dir,'retry'),s=storage(dir);
 s.plan({action:'move',target,confirm:true});
 const old=fs.statfsSync;
 try{fs.statfsSync=()=>({bavail:0,bsize:4096});assert.equal(s.activate(),dir)}finally{fs.statfsSync=old}
 assert.ok(s.status().error);assert.ok(fs.existsSync(file));assert.ok(!fs.existsSync(target));
 s.plan({action:'move',target,confirm:true});assert.equal(s.activate(),target);
});
test('191 read-only connection gets cache pragmas and production search audit',async t=>{
 const {file,r,p}=fixture(t),a=new Archive(file,{readOnly:true});
 try{assert.equal(a.one('PRAGMA cache_size').cache_size,-32768);assert.equal(a.one('PRAGMA temp_store').temp_store,2)}finally{a.close()}
 const {plans}=await r.run('audit',p());
 assert.ok(plans.some(x=>x.sql.includes('SELECT payload')&&x.sql.includes('instr(lower(user)')&&x.sql.includes('uid=?')));
 assert.ok(plans.some(x=>x.sql.includes('user=?')));
});test('191 persistent snapshots reuse results but ingest late data, dictionaries and deletion versions',t=>{
 const {file,a,p,room,ids,start}=fixture(t);
 const sess=require('../server/reader.cjs').session(file);
 try{
 const stats=()=>sess.request('stats',p().toString(),a.mutationVersion,()=>{});
 const first=stats();assert.equal(first.total,2);assert.equal(stats(),first);
 a.push({chats:[{room,sceneId:ids[0],user:'甲',uid:'9',time:start+50,key:room+':dmid:later',text:'蓝莓'}]});
 assert.equal(stats().total,3);
 const prior=stats();
 a.push({custom_dict:[{key:'toolbox.customWords',value:'蓝莓派',updatedAt:Date.now()}]});
 assert.notEqual(stats(),prior);
 const spec={scope:'chat',room,targetKey:room+':dmid:later'};
 a.deleteHistory(spec,a.previewDeletion(spec).counts);
 assert.equal(stats().total,2);
 }finally{sess.close()}
});
test('191 live window corrects late updates, cursors, same-time bursts and stale clients',async t=>{
 const {a,r,p,room,ids,start}=fixture(t);
 const push=(...values)=>a.push({chats:values.map(([id,n])=>({room,sceneId:ids[0],user:'甲',uid:'90',time:start+n,key:room+':dmid:'+id,text:id}))});
 const page=(last,top=last?.items[0])=>r.run('chats',p({scene:ids[0],limit:2,liveWindow:1,...(last?{after:top.time,afterKey:top.key,windowTag:last.windowTag,order:'asc'}:{})}));
 const initial=await page();
 assert.equal((await page(initial)).items.length,0);
 push(['late',50]);
 const fixed=await page(initial);
 assert.equal(fixed.replace,true);assert.equal(fixed.items[1].text,'late');
 push(['n',250]);
 const delta=await page(fixed);
 assert.equal(delta.replace,false);assert.deepEqual(delta.items.map(x=>x.text),['n']);
 push(['a',400],['b',400],['c',400]);
 const burst=await page(delta);
 assert.equal(burst.overflow,true);assert.equal(burst.replace,true);
 assert.deepEqual(burst.items.map(x=>x.text),['c','b']);
 const stale=await page(initial);assert.equal(stale.replace,true);
 assert.deepEqual(stale.items,burst.items);
});
test('191 migration rollback after publish failure, retry, phase notifications and restart',t=>{
 const {dir,file}=fixture(t),target=path.join(dir,'switch'),s=storage(dir);
 const plan=()=>s.plan({action:'move',target,confirm:true});
 plan();
 const rename=fs.renameSync;
 let fail=true;
 try{
   fs.renameSync=(src,dst)=>{if(fail&&dst===path.join(dir,'storage.json')){fail=false;throw Error('mock persist')}return rename(src,dst)};
   assert.equal(s.activate(),dir);
 }finally{fs.renameSync=rename}
 assert.match(s.status().error,/mock persist/);
 assert.equal(fs.existsSync(target),false);assert.ok(fs.existsSync(file));
 assert.ok(!fs.readdirSync(dir).some(n=>n.startsWith('.blt-migration-')));
 plan();
 const stages=[];assert.equal(s.activate(stage=>stages.push(stage)),target);
 assert.deepEqual(stages,['prepare','copy','verify','done']);
 assert.equal(storage(dir).activate(),target);
 const db=new Archive(path.join(target,'archive.sqlite'),{readOnly:true});
 try{assert.equal(db.one('SELECT sum(price) total FROM records').total,24.68)}finally{db.close()}
});
test('191 async automatic backup failures are visible until successful completion',t=>{
 const {dir}=fixture(t),s=storage(dir);
 s.plan({action:'schedule',hours:1});
 let finish;
 const jobs={status:()=>({task:{},backups:[]}),start:(action,file,callback)=>{finish=callback}};
 const now=Date.now()+3600100;s.tick(jobs,now);
 finish({state:'failed',error:'磁盘写满'});assert.equal(s.status().lastAutoError,'磁盘写满');
 s.tick(jobs,now+300001);assert.equal(s.status().lastAutoError,'磁盘写满');
 finish({state:'done'});assert.equal(s.status().lastAutoError,'');
 const job=require('../server/archive-jobs.cjs').maintenance(dir);
 job.start('backup');job.close();job.close();
 assert.equal(job.status().task.state,'failed');assert.throws(()=>job.start('backup'),/关闭/);
});
test('191 migration confirmation, autocomplete, and desktop readiness handshake',()=>{
 const src=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8');
 assert.match(src('web/app.mjs'),/await confirmDialog\('下次启动时/);
 for(const key of ['new-dir','recap-month','report-date','viewer-key'])assert.ok(src('web/index.html').includes('id="'+key+'" autocomplete="off"'));
 const rust=src('src-tauri/src/main.rs')+src('src-tauri/src/startup.rs');
 for(const phase of ['prepare','copy','verify','done'])assert.ok(rust.includes('TOOLBOX_STORAGE '+phase));
 assert.ok(rust.includes('startup::handshake')&&rust.includes('"TOOLBOX_READY" if stage == 0 || stage == 4')&&rust.includes('Ok(()) => { ready();'));
});
test('191 UI plus live lane reconcile deletes and saturated windows without a 30s delay',async t=>{
 const {a,r,room,ids,start}=fixture(t);
 const js=fs.readFileSync(path.join(__dirname,'../web/app.mjs'),'utf8');
 const query=Function('api','url','state',js.slice(js.indexOf('const livePages='),js.indexOf('async function refreshLive'))+';return deltaPage')(
   params=>r.run('chats',new URLSearchParams(params)),(_,p)=>p,{liveEpoch:1});
 const load=()=>query('chats',{room,scene:ids[0],limit:3},false,1);
 const first=(await load()).items[0];
 const add=(...times)=>a.push({chats:times.map(n=>({room,sceneId:ids[0],user:'甲',time:start+n,key:room+':dmid:t'+n,text:String(n)}))});
 add(101,102);
 assert.deepEqual((await load()).items.map(v=>v.time-start),[102,101,100]);
 const spec={scope:'chat',room,targetKey:first.key};
 a.deleteHistory(spec,a.previewDeletion(spec).counts);
 assert.deepEqual((await load()).items.map(v=>v.time-start),[102,101]);
 add(103,104,105,106);
 const last=await load();assert.equal(last.overflow,true);
 assert.deepEqual(last.items.map(v=>v.time-start),[106,105,104]);
});
