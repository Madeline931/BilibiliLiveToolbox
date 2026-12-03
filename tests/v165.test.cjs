'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),http=require('node:http'),vm=require('node:vm'),{join}=require('node:path');
const {once}=require('node:events'),{WebSocket}=require('ws');
const {Archive}=require('../server/db.cjs'),{RoomManager,RoomWorker,POLL_INTERVAL}=require('../server/collector.cjs');
const {Bilibili}=require('../server/bilibili.cjs'),{Autostart,RUN_KEY,RUN_VALUE,startupCommand,registryValues}=require('../server/autostart.cjs'),{createApp}=require('../server/main.cjs');
const NOW=1796259600000;
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function temp(t,prefix='toolbox165-'){const dir=fs.mkdtempSync(join(os.tmpdir(),prefix));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));return dir}
const meta=(room,uid,live=false,start=NOW-1000,title='主播标题')=>({room,entered:room,uid,live,startedAt:live?start:0,title,anchorName:'主播'+uid});
function setup(t,mock,rooms){
 const a=new Archive(':memory:'),clock={now:NOW,intervals:[],cleared:[]};
 for(const r of rooms)a.watch(r);
 const changed=[],manager=new RoomManager(a,mock,(type,room)=>changed.push([type,room]),{now:()=>clock.now,setInterval:(callback,ms)=>{const timer={callback,ms};clock.intervals.push(timer);return timer},clearInterval:timer=>clock.cleared.push(timer)});
 const connects=[];
 t.mock.method(RoomWorker.prototype,'refreshCatalog',async()=>{});
 t.mock.method(RoomWorker.prototype,'connect',async function(){
  connects.push(this.room);this.socket={terminate:()=>{this.socket=null;this.authenticated=false;}};this.authenticated=true;this.phase='采集中';this.lastFrame=clock.now;this.coveredFrom=clock.now;
 });
 t.after(()=>{manager.stop();a.close()});
 async function settle(){for(let i=0;i<100&&manager.polling;i++)await tick();assert.equal(manager.polling,false,'poll must settle')}
 async function step(ms=6000){clock.now+=ms;clock.intervals.at(-1).callback();await settle()}
 return {a,manager,clock,connects,settle,step,changed};
}

test('165 Bilibili POST batch request chunks 50 UID, anonymous headers, response normalization and abort',async t=>{
 const b=new Bilibili(temp(t)),calls=[];
 const mocked=t.mock.method(globalThis,'fetch',async(input,options)=>{
  calls.push({url:String(input),options});
  const ids=JSON.parse(options.body).uids;
  const data={};
  for(const uid of ids)data[uid]={uid,room_id:uid+1000,short_id:uid+100,live_status:uid===1?1:uid===2?2:0,live_time:uid===1?NOW/1000:0,uname:'主播'+uid,title:'标题'+uid};
  data['3']={uid:3,room_id:1003,live_status:1,live_time:0};
  return {ok:true,text:async()=>JSON.stringify({code:0,data})};
 });
 const controller=new AbortController();
 const uids=Array.from({length:101},(_,i)=>String(i+1)).concat(['1','invalid','9007199254740992']);
 const result=await b.statusesByUids(uids,controller.signal);
 assert.deepEqual(calls.map(c=>JSON.parse(c.options.body).uids.length),[50,50,1]);
 for(const c of calls){
  assert.equal(c.url,'https://api.live.bilibili.com/room/v1/Room/get_status_info_by_uids');
  assert.equal(c.options.method,'POST');assert.equal(c.options.headers['Content-Type'],'application/json');
  assert.equal(c.options.headers.Referer,'https://live.bilibili.com/');assert.ok(c.options.headers['User-Agent']);assert.equal(c.options.headers.Cookie,undefined);
  assert.ok(c.options.signal);
 }
 assert.equal(result['1'].startedAt,NOW);assert.equal(result['1'].live,true);assert.equal(result['1'].room,'1001');assert.equal(result['1'].shortId,'101');
 assert.equal(result['2'].live,false);assert.equal(result['2'].liveStatus,2);assert.equal(result['3'].startedAt,0);
 controller.abort();await assert.rejects(b.statusesByUids(['1'],controller.signal),{name:'AbortError'});assert.equal(calls.length,3);
 mocked.mock.restore();
 t.mock.method(b,'raw',async()=>({json:{code:-412,message:'limited'}}));
 await assert.rejects(b.statusesByUids(['1']),/412/);
});

test('165 old monitored_rooms schema migration, anchor-history backfill, watch and metadata UID persistence',t=>{
 const dir=temp(t),file=join(dir,'archive.sqlite');let a=new Archive(file);
 try{
  a.watch(meta('100','200'),true);a.watch(meta('101','201'),false);
  a.watch(meta('102',''),true);
  a.db.exec('ALTER TABLE monitored_rooms DROP COLUMN uid');
  assert.ok(!a.rows('PRAGMA table_info(monitored_rooms)').some(x=>x.name==='uid'));
 }finally{a.close()}
 a=new Archive(file);
 try{
  assert.deepEqual(a.watched().map(x=>[x.room,x.uid,x.enabled]),[['100','200',1],['101','201',0],['102','',1]]);
  a.watch(meta('100',''),true);assert.equal(a.watched().find(x=>x.room==='100').uid,'200');
  a.updateWatchedMeta('102',meta('102','303',false,0,'new'));assert.equal(a.watched().find(x=>x.room==='102').uid,'303');
  a.forgetHistory('all');assert.equal(a.watched().find(x=>x.room==='100').uid,'200');
 }finally{a.close()}
 a=new Archive(file);try{assert.equal(a.watched().find(x=>x.room==='102').uid,'303')}finally{a.close()}
});

test('165 3 enabled rooms one batch per 6000ms, instant scene/connect, title history and end, no duplicate socket or paused polling',async t=>{
 let live=false,title='开播标题',status=0,startedAt=NOW+1000;
 const calls=[],singles=[];
 const mock={statusesByUids:async(ids,signal)=>{calls.push([...ids]);assert.equal(signal.aborted,false);return Object.fromEntries(ids.map(uid=>[uid,{...meta(String(Number(uid)+100),uid,live,startedAt,title),liveStatus:status}]))},room:async room=>{singles.push(room);throw Error('unexpected single')}};
 const s=setup(t,mock,[meta('101','1'),meta('102','2'),meta('103','3'),meta('104','4')]);
 s.a.run("UPDATE monitored_rooms SET enabled=0 WHERE room='104'");
 s.manager.start();await s.settle();
 assert.equal(POLL_INTERVAL,6000);assert.equal(s.clock.intervals.length,1);assert.equal(s.clock.intervals[0].ms,6000);assert.deepEqual(calls,[['1','2','3']]);assert.equal(singles.length,0);
 live=true;status=1;await s.step();
 assert.deepEqual(s.connects,['101','102','103']);assert.equal(s.a.scenes('101')[0].startedAt,startedAt);assert.equal(s.a.scenes('101')[0].lastLiveAt,s.clock.now);
 title='新标题';await s.step();assert.equal(s.connects.length,3);
 const scene=s.a.scenes('101')[0];assert.deepEqual(scene.titleHistory.map(x=>x.title),['开播标题','新标题']);
 assert.equal(scene.lastLiveAt,s.clock.now);assert.equal(s.a.watched().find(x=>x.room==='101').title,'新标题');
 live=false;status=2;await s.step();assert.equal(s.a.scenes('101')[0].endedAt,s.clock.now);
 for(const room of ['101','102','103']){const worker=s.manager.workers.get(room);assert.equal(worker.live,false);assert.equal(worker.socket,null);assert.equal(worker.phase,'未开播')}
 assert.equal(calls.length,4);assert.equal(singles.length,0);
 s.manager.stop();assert.equal(s.clock.cleared.length,1);
});

test('165 zero live_time immediate precise fallback; unknown/missing UID discovery and 20s throttles; batch backoff',async t=>{
 let stage=0;const batches=[],singles=[];
 const mock={statusesByUids:async ids=>{
  batches.push([...ids]);
  if(stage===3)throw Error('batch unavailable');
  if(stage>=4)return Object.fromEntries(ids.map(uid=>[uid,meta(String(Number(uid)+100),uid,false)]));
  return {'1':{...meta('101','1',true),startedAt:0}}; // UID 2 is absent
 },room:async room=>{singles.push([room,s.clock.now]);return meta(room,String(Number(room)-100),room==='101',NOW-5000,'精确标题')}};
 const s=setup(t,mock,[meta('101','1'),meta('102','2'),meta('103','')]);
 s.manager.start();await s.settle();
 assert.deepEqual(batches,[['1','2']]);assert.deepEqual(singles.map(x=>x[0]),['101','102','103']);
 assert.equal(s.a.scenes('101')[0].startedAt,NOW-5000);assert.equal(s.a.watched().find(x=>x.room==='103').uid,'3');assert.deepEqual(s.connects,['101']);
 stage=1;await s.step();assert.deepEqual(batches.at(-1),['1','2','3']);assert.equal(singles.length,3);
 stage=2;await s.step();assert.equal(singles.length,3);assert.equal(s.connects.length,1);
 stage=3;await s.step();assert.equal(batches.length,4);assert.equal(singles.length,3);
 await s.step();assert.equal(batches.length,4,'backoff skips batch');assert.equal(singles.length,6,'single fallback after 24 seconds');
 stage=4;await s.step(6000);assert.equal(batches.length,5);assert.equal(s.manager.batchFailures,0);
 assert.equal(s.a.scenes('101')[0].endedAt,s.clock.now);
});

test('165 poll lock, WS PREPARING defeats stale batch, stop abort and restart generation safety',async t=>{
 const calls=[];let resolvePending;
 const mock={statusesByUids:async(ids,signal)=>{
  calls.push({ids,signal});
  if(calls.length===1)return {'1':meta('101','1',true,NOW-1000)};
  return new Promise(resolve=>{resolvePending=resolve});
 },room:async()=>meta('101','1',true,NOW-1000)};
 const s=setup(t,mock,[meta('101','1')]);s.manager.start();await s.settle();
 const old=s.manager.workers.get('101');assert.equal(old.live,true);
 s.clock.now+=6000;const round=s.manager.poll();assert.equal(s.manager.polling,true);
 await s.manager.poll();assert.equal(calls.length,2);
 old.event({cmd:'PREPARING'});assert.equal(old.live,false);
 resolvePending({'1':meta('101','1',true,NOW-1000)});await round;
 assert.equal(old.live,false);assert.ok(s.a.scenes('101')[0].endedAt>0);assert.equal(s.connects.length,1);
 const pending=s.manager.poll(),aborted=calls.at(-1).signal,resolveOld=resolvePending;
 s.manager.stop();assert.equal(aborted.aborted,true);assert.equal(old.controller.signal.aborted,true);
 s.manager.start();const newer=s.manager.workers.get('101'),resolveNew=resolvePending;
 assert.notEqual(newer,old);assert.equal(s.manager.polling,true);
 resolveOld({'1':meta('101','1',true,NOW+10000)});await pending;
 assert.equal(s.manager.polling,true,'old completion cannot release a newer generation lock');
 resolveNew({'1':meta('101','1',false)});await s.settle();
 assert.equal(newer.live,false);assert.equal(s.a.scenes('101').length,1);
});

function fakeRegistry({value=null,path='C:\\Program Files\\直播工具箱\\bilibili-live-toolbox.exe',supported=true}={}){
 const calls=[],env={SystemRoot:'C:\\Windows',TOOLBOX_APP_EXE:path};let runValue=value;
 const auto=new Autostart({platform:'win32',env,execPath:'C:\\Standalone\\node.exe',isFile:p=>supported&&p===env.TOOLBOX_APP_EXE,executor:async(file,args,options)=>{
  calls.push({file,args,options});
  assert.equal(file,'C:\\Windows\\System32\\reg.exe');assert.equal(options.windowsHide,true);assert.equal(options.shell,false);
  assert.equal(args[1],RUN_KEY);
  if(args[0]==='query')return args.includes('/v')?(runValue===null?{status:1,stdout:''}:{status:0,stdout:'\r\nHKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Run\r\n    '+RUN_VALUE+'    REG_SZ    '+runValue+'\r\n'}):{status:0,stdout:'key'};
  if(args[0]==='add'){assert.equal(args.at(-1),'/f');runValue=args[args.indexOf('/d')+1];return {status:0}}
  if(args[0]==='delete'){assert.equal(args.at(-1),'/f');runValue=null;return {status:0}}
  throw Error('unexpected registry command');
 }});
 return {auto,calls,env,get value(){return runValue}};
}
test('165 mock-only autostart quote-safe enable/disable, read, old path self-heal and no forced enable',async()=>{
 const f=fakeRegistry();
 assert.equal((await f.auto.reconcile()).enabled,false);assert.equal(f.calls.filter(x=>x.args[0]==='add').length,0);
 const result=await f.auto.setEnabled(true);
 assert.deepEqual(result,{supported:true,enabled:true,path:f.env.TOOLBOX_APP_EXE});
 assert.equal(f.value,'"'+f.env.TOOLBOX_APP_EXE+'" --autostart');assert.equal(startupCommand(f.env.TOOLBOX_APP_EXE),f.value);
 assert.equal((await f.auto.status()).enabled,true);
 f.env.TOOLBOX_APP_EXE='D:\\Portable Folder\\bilibili-live-toolbox.exe';
 assert.equal((await f.auto.reconcile()).enabled,true);assert.equal(f.value,'"'+f.env.TOOLBOX_APP_EXE+'" --autostart');
 const writes=f.calls.filter(x=>x.args[0]==='add').length;await f.auto.reconcile();assert.equal(f.calls.filter(x=>x.args[0]==='add').length,writes);
 assert.equal((await f.auto.setEnabled(false)).enabled,false);assert.equal(f.value,null);
 assert.throws(()=>startupCommand('C:\\bad"quote\\bilibili-live-toolbox.exe'),/路径/);
 assert.deepEqual(registryValues(Buffer.from('    '+RUN_VALUE+'    REG_SZ    "C:\\Tool Box\\bilibili-live-toolbox.exe" --autostart\r\n','utf16le')),['"C:\\Tool Box\\bilibili-live-toolbox.exe" --autostart']);
 const unavailable=fakeRegistry({supported:false});
 assert.deepEqual(await unavailable.auto.status(),{supported:false,enabled:false,path:'',message:'未检测到桌面版 EXE，请使用 Bilibili Live Toolbox 桌面版开启开机自启。'});
 assert.equal((await unavailable.auto.setEnabled(true)).supported,false);assert.equal(unavailable.calls.length,0);
 const sibling=new Autostart({platform:'win32',env:{},execPath:'C:\\Installed\\toolbox-server.exe',isFile:p=>p==='C:\\Installed\\bilibili-live-toolbox.exe',executor:()=>{throw Error('registry executor not needed for path resolution')}});
 assert.equal(sibling.resolveExe(),'C:\\Installed\\bilibili-live-toolbox.exe');
});

test('165 local API token, LAN 403, bootstrap and WS autostart event; no script settings/revision changes or real registry',async t=>{
 const f=fakeRegistry(),directory=fs.mkdtempSync(join(os.tmpdir(),'toolbox165-api-'));
 const app=createApp({directory,bilibili:{initialize:async()=>{},status:()=>({})},autostart:f.auto});
 t.after(()=>{app.close();fs.rmSync(directory,{recursive:true,force:true});});const base=await app.start(0);
 const request=async(path,method='GET',body,auth=true)=>{
  const r=await fetch(base+path,{method,headers:{'Content-Type':'application/json',...(auth?{'X-Toolbox-Token':app.token}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});return {status:r.status,data:await r.json()};
 };
 const start=await request('/api/bootstrap');assert.equal(start.data.autostart.enabled,false);const revision=app.archive.change,settings=app.archive.settings();
 assert.equal((await request('/api/autostart','GET',undefined,false)).status,401);
 assert.equal((await request('/api/autostart','POST',{enabled:true},false)).status,401);
 assert.equal((await request('/api/autostart','POST',{enabled:'true'})).status,400);
 const ticket=(await request('/api/ws-ticket','POST',{})).data.ticket;
 const socket=new WebSocket(base.replace('http','ws')+'/api/ws?ticket='+ticket,{origin:base});t.after(()=>socket.terminate());
 await once(socket,'message');
 const event=new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('autostart event missing')),3000);socket.on('message',raw=>{const parsed=JSON.parse(raw);if(parsed.type==='autostart'){clearTimeout(timer);resolve(parsed)}})});
 assert.equal((await request('/api/autostart','POST',{enabled:true})).data.enabled,true);
 assert.equal((await event).type,'autostart');assert.equal((await request('/api/autostart')).data.enabled,true);
 assert.deepEqual(app.archive.settings(),settings);assert.equal(app.archive.change,revision);
 const original=http.Server.prototype.listen;
 const listen=t.mock.method(http.Server.prototype,'listen',function(port,host,cb){return original.call(this,port,host==='0.0.0.0'?'127.0.0.1':host,cb)});
 const net=await request('/api/network','POST',{enabled:true});listen.mock.restore();assert.equal(net.status,200);
 const address=new URL(net.data.addresses[0]);
 const remote=(path,method='GET',body)=>new Promise((resolve,reject)=>{
  const data=body===undefined?'':JSON.stringify(body);
  const req=http.request({hostname:'127.0.0.1',port:address.port,path,method,headers:{Host:address.host,'X-Toolbox-Token':app.token,'Content-Type':'application/json','Content-Length':Buffer.byteLength(data)}},r=>{let text='';r.on('data',chunk=>text+=chunk);r.on('end',()=>resolve({status:r.statusCode,data:JSON.parse(text)}));});req.on('error',reject);req.end(data);
 });
 assert.equal((await remote('/api/autostart')).status,403);assert.equal((await remote('/api/autostart','POST',{enabled:false})).status,403);
 assert.equal((await remote('/api/bootstrap')).data.autostart,undefined);assert.equal(f.value,'"'+f.env.TOOLBOX_APP_EXE+'" --autostart');
 assert.equal((await request('/api/autostart','POST',{enabled:false})).data.enabled,false);
});
test('165 history suggestions: empty UID or no matching room never show a lone clear button',()=>{
 const web=fs.readFileSync(join(__dirname,'../web/app.mjs'),'utf8');
 const fn=web.slice(web.indexOf('function suggestions('),web.indexOf("suggestions($('room-form')"));
 class Elem{
  constructor(tag,props={},children=[]){this.tag=tag;this.props=props;this.children=children.filter(Boolean);this.handlers={};this.hidden=!!props.hidden;this.value=''}
  addEventListener(name,fn){this.handlers[name]=fn}before(node){this.wrapper=node}append(...children){this.children.push(...children)}
  replaceChildren(...children){this.children=children}contains(n){return n===this||this.children.includes(n)}
  querySelector(){return null}querySelectorAll(){return []}
 }
 const input=new Elem('input'),form=new Elem('form'),body=new Elem('body'),state={local:true,anchorHistory:[{room:'123',uid:'',anchorName:'A'}]};
 let mode='uid';
 const ctx={state,node:(tag,props,...children)=>new Elem(tag,props,children),positionSuggestions(){},document:{body,activeElement:input,addEventListener(){}},window:{addEventListener(){}},setTimeout,confirm:()=>false,fail:e=>{throw e},api:async()=>({anchorHistory:[]})};
 vm.createContext(ctx);vm.runInContext(fn+'\nthis.suggestions=suggestions;',ctx);ctx.suggestions(form,input,()=>mode);
 const menu=body.children[0];input.handlers.focus();assert.equal(menu.hidden,true);assert.equal(menu.children.length,0);
 mode='room';input.handlers.focus();assert.equal(menu.hidden,false);assert.equal(menu.children.length,2);assert.equal(menu.children.at(-1).props.class,'history-clear');
 input.value='999';input.handlers.input();assert.equal(menu.hidden,true);assert.equal(menu.children.length,0);
});
test('165 native activation and installer policy: both silent args, named wake event, hidden-window show/restore and uninstall-only registry removal',()=>{
 const rust=fs.readFileSync(join(__dirname,'../src-tauri/src/main.rs'),'utf8'),nsi=fs.readFileSync(join(__dirname,'../scripts/installer.nsi'),'utf8'),html=fs.readFileSync(join(__dirname,'../web/index.html'),'utf8');
 assert.match(rust,/arg=="--autostart"\|\|arg=="--minimized"/);assert.match(rust,/\.visible\(!silent_effective\)/);
 assert.match(rust,/CreateEventW/);assert.match(rust,/OpenEventW/);assert.match(rust,/SetEvent\(event\)/);assert.match(rust,/FindWindowW/);assert.match(rust,/ShowWindowAsync\(h,SW_SHOW\)/);assert.match(rust,/ShowWindowAsync\(h,SW_RESTORE\)/);assert.match(rust,/IsWindowVisible/);
 assert.match(rust,/\.env\("TOOLBOX_APP_EXE",std::env::current_exe\(\)\?\)/);assert.match(rust,/autostart_request\(Some\(desired\)\)/);
 const un=nsi.indexOf('Section "Uninstall"');assert.ok(un>0);assert.doesNotMatch(nsi.slice(0,un),/CurrentVersion\\Run/);
 assert.match(nsi.slice(un),/DeleteRegValue HKCU "Software\\Microsoft\\Windows\\CurrentVersion\\Run" "BilibiliLiveToolbox"/);
 assert.match(html,/id="desktop-behavior" class="glass" hidden/);
});

test('165 WS LIVE and ROOM_CHANGE force fresh metadata despite fallback throttle; paused/retry state stays stable',async t=>{
 let current=meta('101','1',false),singles=0;
 const mock={statusesByUids:async()=>({'1':current}),room:async()=>{singles++;return current}};
 const s=setup(t,mock,[meta('101','1')]);s.manager.start();await s.settle();
 const w=s.manager.workers.get('101');assert.equal(w.live,false);
 w.lastRefreshAt=s.clock.now; // ordinary fallback would be throttled
 current=meta('101','1',true,NOW-1000,'开播');
 w.event({cmd:'LIVE'});for(let i=0;i<10&&w.refreshing;i++)await tick();
 assert.equal(singles,1);assert.equal(w.live,true);assert.equal(s.connects.length,1);
 current=meta('101','1',true,NOW-1000,'改标题');
 w.event({cmd:'ROOM_CHANGE',data:{title:'改标题'}});for(let i=0;i<10&&w.refreshing;i++)await tick();
 assert.equal(singles,2);assert.equal(s.a.watched()[0].title,'改标题');
 assert.deepEqual(s.a.scenes('101')[0].titleHistory.map(x=>x.title),['开播','改标题']);
 // Simulate scheduled reconnect: a healthy batch status must not duplicate it.
 w.socket=null;w.authenticated=false;w.retryTimer=setTimeout(()=>{},50000);
 await s.step();assert.equal(s.connects.length,1);
 w.event({cmd:'PREPARING'});assert.equal(w.retryTimer,null);assert.equal(w.live,false);
});
test('165 desktop behavior frontend: LAN hidden, unsupported disabled, failure rollback and shared authority refresh',async()=>{
 const web=fs.readFileSync(join(__dirname,'../web/app.mjs'),'utf8');
 const source=web.slice(web.indexOf('let autostartBusy='),web.indexOf('function renderNetwork('));
 const nodes={'desktop-behavior':{},'autostart-toggle':{addEventListener(name,handler){this.handler=handler}},'autostart-note':{}};
 const state={local:true,autostart:{supported:true,enabled:false,path:'mock'}};
 let status={...state.autostart},rejected=false;const calls=[],errors=[];
 const ctx={state,$:id=>nodes[id],t:(id,val)=>nodes[id].text=val,fail:e=>errors.push(e.message),notice:()=>{},
 api:async(path,opts={})=>{calls.push([path,opts]);if(opts.method==='POST'){if(rejected)throw Error('write blocked');status={...status,enabled:opts.body.enabled}}return status}};
 vm.createContext(ctx);vm.runInContext(source+'\nthis.render=renderAutostart;this.refresh=refreshAutostart;',ctx);
 const toggle=nodes['autostart-toggle'];
 ctx.render();assert.equal(toggle.disabled,false);assert.equal(toggle.checked,false);assert.equal(nodes['desktop-behavior'].hidden,false);
 rejected=true;toggle.checked=true;await toggle.handler();await tick();assert.equal(toggle.checked,false);assert.deepEqual(errors,['write blocked']);
 rejected=false;toggle.checked=true;await toggle.handler();await tick();assert.equal(toggle.checked,true);
 status={...status,enabled:false};await ctx.refresh();assert.equal(toggle.checked,false);
 state.autostart={supported:false,enabled:false,message:'缺桌面 EXE'};ctx.render();assert.equal(toggle.disabled,true);assert.equal(nodes['autostart-note'].text,'缺桌面 EXE');
 state.local=false;ctx.render();assert.equal(nodes['desktop-behavior'].hidden,true);
});
