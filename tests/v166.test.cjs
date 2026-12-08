'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),http=require('node:http'),vm=require('node:vm'),{join}=require('node:path');
const {EventEmitter}=require('node:events'),{WebSocket}=require('ws');
const {Archive}=require('../server/db.cjs'),D=require('../server/deletions.cjs'),{createApp}=require('../server/main.cjs');
const {RoomManager,HEARTBEAT_INTERVAL,SILENCE_TIMEOUT,PONG_TIMEOUT,WAKE_GAP,WATCHDOG_INTERVAL,RECONNECT_DELAYS,encodePacket}=require('../server/collector.cjs');
const {Autostart,RUN_KEY,RUN_VALUE,STATUS_TTL}=require('../server/autostart.cjs');
const {IDBFactory,IDBKeyRange}=require('fake-indexeddb'),{CONFIG_SCHEMA}=require('../server/original-config.cjs');
const room='288001',other='288002',alias='8871',now=Date.now();
const makeScene=(r,startedAt,endedAt=startedAt+30000)=>({id:r+':'+startedAt,room:r,startedAt,lastLiveAt:endedAt||now-1000,endedAt,coverage:[[startedAt,endedAt||now-1000]],anchorName:'fixture',title:'scene'});
const aScene=makeScene(room,now-400000),bScene=makeScene(room,now-200000),orphan=room+':'+(now-600000);
const chat=(key,r=room,sceneId=aScene.id,time=aScene.startedAt+1000,extra={})=>({key:r+':dmid:'+key,id:key,room:r,sceneId,time,user:'viewer',uid:'321',text:'chat '+key,...extra});
const rec=(kind,id,sceneId='unassigned',time=now-2000,extra={})=>({key:room+'|'+kind+'|'+id,room,sceneId,time,kind,uid:'321',user:'viewer',text:kind,price:kind==='guard'?138:30,...extra});
const oldLocal=chat('old',room,aScene.id,aScene.startedAt+1000,{key:room+':local:old',id:'',text:'same message'});
const oldDmid={...oldLocal,key:room+':dmid:old',id:'old'};
const guardBuy=rec('guard','buy','unassigned',now-3000,{guardLevel:3,quantity:1,price:198,priceExact:false,guardCommand:'GUARD_BUY'});
const guardExact=rec('guard','order|old','unassigned',now-2000,{guardLevel:3,quantity:1,priceExact:true,guardCommand:'USER_TOAST_MSG_V2',orderId:'old'});
function fixture(){
 return {scenes:[aScene,bScene],chats:[oldLocal,oldDmid,chat('second',room,bScene.id,bScene.startedAt+1000),chat('orphan',room,orphan,now-580000)],records:[rec('gift','unassigned','unassigned',now+5000),guardBuy,guardExact,rec('sc','old')]};
}
const count=(a,table,r=room)=>a.one('SELECT COUNT(*) n FROM '+table+' WHERE room=?',r).n;
const n=(a,table)=>a.one('SELECT COUNT(*) n FROM '+table).n;
function mem(t){const a=new Archive(':memory:');t.after(()=>a.close());return a}
function noRegistry(){return new Autostart({platform:'test',executor:()=>{throw Error('real registry prohibited')}})}
async function appFixture(t,auto=noRegistry()){
 const directory=fs.mkdtempSync(join(os.tmpdir(),'toolbox166-')),app=createApp({directory,autostart:auto,bilibili:{initialize:async()=>{},status:()=>({})}});
 t.after(()=>{app.close();fs.rmSync(directory,{recursive:true,force:true})});
 const base=await app.start(0);
 const request=async(path,body,auth=true)=>{
  const r=await fetch(base+path,{method:body===undefined?'GET':'POST',headers:{'Content-Type':'application/json',...(auth?{'X-Toolbox-Token':app.token}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});
  return {status:r.status,data:await r.json()};
 };
 return {app,request,base,directory};
}
const preview=(request,spec={scope:'room',room,kind:'all'})=>request('/api/history/delete/preview',spec);
const confirm=(request,p,backup=true)=>request('/api/history/delete/confirm',{previewToken:p.previewToken,confirm:true,backup});
test('166 full room archive HTTP deletion, exact preview, atomic backup, aliases, finite cutoff, old replay and new live data',async t=>{
 const {app,request}=await appFixture(t),a=app.archive;
 a.atomic(()=>a.addAlias(alias,room));a.push(fixture());a.push({chats:[chat('other',other,'unassigned',now-1000)]});
 assert.equal(n(a,'chat_aliases'),1);assert.equal(n(a,'guard_aliases'),1);
 const p=await preview(request);assert.equal(p.status,200);assert.deepEqual(p.data.counts,{chats:3,gifts:1,guards:1,sc:1,scenes:2});assert.equal(p.data.watched,false);
 const result=await confirm(request,p.data);assert.equal(result.status,200);
 const backup=JSON.parse(fs.readFileSync(result.data.backupPath,'utf8'));
 assert.equal(backup.target.scope,'room');assert.equal(backup.scenes.length,2);assert.equal(backup.chats.length,3);assert.equal(backup.records.length,3);
 assert.deepEqual(backup.chats.map(x=>x.sceneId).sort(),[aScene.id,bScene.id,orphan].sort());
 assert.ok(backup.records.every(x=>x.sceneId==='unassigned'));
 const downloaded=await request('/api/history/backup?file='+encodeURIComponent(result.data.backupPath.split(/[\\/]/).at(-1)));assert.deepEqual(downloaded.data,backup);
 assert.equal(count(a,'scenes')+count(a,'chats')+count(a,'records'),0);assert.equal(n(a,'chat_aliases'),0);assert.equal(count(a,'chats',other),1);assert.ok(!a.rooms().includes(room));
 const tombs=(await request('/api/sync/pull?since=0')).data.deletions;
 assert.ok(tombs.every(x=>['chat','record','scene'].includes(x.scope)));assert.ok(tombs.every(x=>x.targetKeys.length<=300));
 for(const id of [aScene.id,bScene.id,orphan])assert.ok(tombs.some(x=>x.scope==='scene'&&x.sceneId===id&&x.cutoffTime===D.MAX_TIME));
 const root=tombs.find(x=>x.scope==='scene'&&x.sceneId==='unassigned');
 assert.ok(root.cutoffTime>=now+5000&&root.cutoffTime<D.MAX_TIME);assert.ok(root.roomCutoffTime>0);assert.ok(root.aliases.includes(alias));
 const keys=tombs.flatMap(x=>x.targetKeys);for(const key of [oldLocal.key,oldDmid.key,guardBuy.key,guardExact.key])assert.ok(keys.includes(key),key);
 const oldOnly=makeScene(room,now-900000);
 const oldBatch=fixture();oldBatch.scenes.push(oldOnly);oldBatch.chats.push(chat('offline-old',room,oldOnly.id,oldOnly.startedAt+10),{...oldLocal,room:alias,key:alias+':local:old',sceneId:alias+aScene.id.slice(room.length)});
 const replay=await request('/api/sync/push',{client:'scriptcat',...oldBatch});assert.deepEqual(replay.data.rejected,[]);assert.equal(count(a,'scenes')+count(a,'chats')+count(a,'records'),0);
 const freshStart=root.cutoffTime+1000,fresh=makeScene(room,freshStart,freshStart+50000);
 const batch={scenes:[fresh],chats:[chat('fresh',room,fresh.id,freshStart+10)],records:[rec('gift','fresh',fresh.id,freshStart+20),rec('sc','fresh-unassigned','unassigned',freshStart+60000)]};
 assert.deepEqual((await request('/api/sync/push',{client:'scriptcat',...batch})).data.rejected,[]);
 assert.equal(count(a,'scenes'),1);assert.equal(count(a,'chats'),1);assert.equal(count(a,'records'),2);assert.ok(a.rooms().includes(room));
});
test('166 room API active DB and worker guards, LAN/token/remote restrictions, confirm drift/backup error, watched stays',async t=>{
 const {app,request,directory}=await appFixture(t),a=app.archive;const spec={scope:'room',room,kind:'all'};
 a.push(fixture());assert.equal((await request('/api/history/delete/preview',spec,false)).status,401);
 assert.throws(()=>a.previewDeletion(spec,{remote:true}),{status:400});
 const synced=await request('/api/sync/push',{deletions:[{id:'room-delete-remote',...spec,cutoffTime:now}]});assert.equal(synced.data.rejected.length,1);
 const orig=http.Server.prototype.listen;
 const patch=t.mock.method(http.Server.prototype,'listen',function(port,host,cb){return orig.call(this,port,host==='0.0.0.0'?'127.0.0.1':host,cb)});
 const net=await request('/api/network',{enabled:true});patch.mock.restore();assert.equal(net.status,200);
 const peer=new URL(net.data.addresses[0]);
 const remote=(path,body)=>new Promise((resolve,reject)=>{const data=JSON.stringify(body),req=http.request({hostname:'127.0.0.1',port:peer.port,path,method:'POST',headers:{Host:peer.host,'X-Toolbox-Token':app.token,'Content-Type':'application/json','Content-Length':Buffer.byteLength(data)}},r=>{r.resume();r.on('end',()=>resolve(r.statusCode))});req.on('error',reject);req.end(data)});
 assert.equal(await remote('/api/history/delete/preview',spec),403);assert.equal(await remote('/api/history/delete/confirm',{}),403);
 const worker=t.mock.method(app.rooms,'statuses',()=>[{room,live:true}]);assert.equal((await preview(request)).status,409);worker.mock.restore();
 const first=await preview(request);assert.equal(first.status,200);
 // Even if the latest scene is not the active one, inspect every archived scene.
 const active=makeScene(room,now-1000000,0);a.push({scenes:[active]});
 assert.equal((await preview(request)).status,409);assert.equal((await confirm(request,first.data,false)).status,409);
 a.push({scenes:[{...active,endedAt:now-1000}]});
 a.watch({room,entered:room,uid:'4321',anchorName:'watch'},false);
 let p=await preview(request);assert.equal(p.data.watched,true);
 a.push({chats:[chat('drift',room,'unassigned',now-10)]});assert.equal((await confirm(request,p.data,false)).status,409);
 p=await preview(request);fs.writeFileSync(join(directory,'backups'),'not-dir');const before=count(a,'chats');
 assert.equal((await confirm(request,p.data,true)).status,500);assert.equal(count(a,'chats'),before);assert.equal(n(a,'deletions'),0);
 fs.unlinkSync(join(directory,'backups'));assert.equal((await confirm(request,p.data,true)).status,200);
 assert.equal(count(a,'chats')+count(a,'records')+count(a,'scenes'),0);assert.equal(a.watched()[0].room,room);assert.ok(a.rooms().includes(room));
});
test('166 room category clear preserves other types/scenes, bounded exact-key pages and alias replay',t=>{
 const a=mem(t);a.push(fixture());
 const more=Array.from({length:610},(_,i)=>chat('page-'+i,room,aScene.id,aScene.startedAt+2000+i));
 a.push({chats:more.slice(0,400)});a.push({chats:more.slice(400)});
 const spec={scope:'room',room,kind:'chat'},p=a.previewDeletion(spec);assert.deepEqual(p.counts,{chats:613,gifts:0,guards:0,sc:0,scenes:0});
 a.deleteHistory(spec,p.counts);assert.equal(count(a,'chats'),0);assert.equal(count(a,'records'),3);assert.equal(count(a,'scenes'),2);
 const tombs=a.pull(0).deletions;assert.ok(tombs.filter(t=>t.scope==='chat').length>=3);assert.ok(tombs.every(t=>t.targetKeys.length<=300));
 assert.equal(tombs.flatMap(t=>t.targetKeys).length,614);a.push({chats:[...more.slice(0,400),oldLocal,oldDmid]});assert.equal(count(a,'chats'),0);
 const g={scope:'room',room,kind:'gifts'};a.deleteHistory(g,a.previewDeletion(g).counts);assert.equal(count(a,'records'),1);assert.equal(count(a,'scenes'),2);
 const sc={scope:'room',room,kind:'sc'};a.deleteHistory(sc,a.previewDeletion(sc).counts);assert.equal(count(a,'records'),0);assert.equal(count(a,'scenes'),2);
});
function req(r){return new Promise((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)})}
function done(tx){return new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error)})}
test('166 generated ScriptCat actual bridge pulls room tombstones, erases scenes/chats/records/outbox incl offline-only, keeps future and other room',async t=>{
 const {app,base,request}=await appFixture(t),a=app.archive;
 a.push(fixture());
 const indexedDB=new IDBFactory(),values=new Map([['toolbox.desktopPairing',{port:Number(new URL(base).port),token:app.token}]]);
 const gmGet=(key,def)=>values.has(key)?values.get(key):def,gmSet=(key,val)=>values.set(key,val);
 const source=fs.readFileSync(join(__dirname,'../bilibili-live-toolbox.user.js'),'utf8');
 let part=source.slice(source.indexOf('    const LocalSyncModule = (() => {'),source.indexOf('    const ChatStatsModule = (() => {'));
 part=part.replace('return { enqueue, success, attach, card, outbox, tombstones, rememberDanmu, matchDanmu, guard, isBlocked, rememberTombstones, matchesDeletion, queueDeletion, notifyDeleted };','return { enqueue, success, attach, card, outbox, tombstones, rememberDanmu, matchDanmu, guard, isBlocked, rememberTombstones, matchesDeletion, queueDeletion, notifyDeleted, tick, migrate };');
 const ctx={indexedDB,IDBKeyRange,crypto:globalThis.crypto,CONFIG_SCHEMA,gmGet,gmSet,gmWatch(){},
  Config:{get:key=>gmGet(CONFIG_SCHEMA[key].key,CONFIG_SCHEMA[key].default),set:(key,val)=>gmSet(CONFIG_SCHEMA[key].key,val)},sanitizeConfigValue:(_k,val)=>val,
  IS_LIVE_HOST:true,isLiveRoomHostFrame:()=>true,window:{addEventListener(){}},document:{addEventListener(){}},navigator:{},
  queueMicrotask,setTimeout:()=>1,clearTimeout(){},notifyUI(){},console,LOG_PREFIX:'test',
  GM_xmlhttpRequest(opts){fetch(opts.url,{method:opts.method,headers:opts.headers,body:opts.data}).then(async r=>opts.onload({status:r.status,responseText:await r.text()})).catch(opts.onerror)}};
 vm.createContext(ctx);vm.runInContext(part+'\nthis.bridge=LocalSyncModule;this.archive=LiveArchive;',ctx);ctx.bridge.attach();
 const db=await ctx.archive.open();t.after(()=>db.close());
 const stores=['scenes','chats','records','desktopOutbox'];
 async function put(batch){const tx=db.transaction(stores,'readwrite');for(const table of ['scenes','chats','records'])for(const row of batch[table]||[]){const key=row.key||row.id;tx.objectStore(table).put(row);tx.objectStore('desktopOutbox').put({table,key,stamp:Date.now(),nonce:key,row})}await done(tx)}
 const busy=fixture(),unseen=makeScene(room,now-900000),unseenCh=chat('not-uploaded',room,unseen.id,unseen.startedAt+500),otherCh=chat('other',other,'unassigned',now-1000);
 busy.scenes.push(unseen);busy.chats.push(unseenCh,otherCh);await put(busy);
 const p=(await preview(request)).data,result=(await confirm(request,p,false)).data;
 const fresh=makeScene(room,result.cutoffTime+1000,result.cutoffTime+20000),freshCh=chat('new',room,fresh.id,fresh.startedAt+100);
 await put({scenes:[fresh],chats:[freshCh],records:[rec('gift','new',fresh.id,fresh.startedAt+200)]});
 await ctx.bridge.tick();
 const items=table=>req(db.transaction(table).objectStore(table).getAll());
 assert.deepEqual((await items('scenes')).map(x=>x.id),[fresh.id]);
 assert.deepEqual((await items('chats')).map(x=>x.key).sort(),[freshCh.key,otherCh.key].sort());
 assert.deepEqual((await items('records')).map(x=>x.key),[rec('gift','new').key]);
 assert.equal((await items('desktopOutbox')).length,0);
 assert.ok((await items('desktopDeletions')).some(x=>x.roomCutoffTime>0));
 assert.equal(count(a,'scenes'),1);assert.equal(count(a,'chats'),1);assert.equal(count(a,'records'),1);assert.equal(count(a,'chats',other),1);
 await ctx.bridge.migrate();assert.equal(count(a,'scenes'),1);assert.equal(count(a,'chats'),1);assert.equal(count(a,'records'),1);
});
const turn=()=>new Promise(resolve=>setImmediate(resolve));
function wsFixture(t,{random=0}={}){
 const a=new Archive(':memory:'),clock={now:now,intervals:[],timeouts:[],polls:0},sockets=[];
 a.watch({room,entered:room,uid:'123',anchorName:'mock',title:'live'},true);
 class Socket extends EventEmitter{
  constructor(url){super();this.url=url;this.readyState=WebSocket.OPEN;this.sent=[];this.pings=0;this.terminated=0;}
  send(bytes){this.sent.push(bytes.readUInt32BE(8))}
  ping(){this.pings++}
  terminate(){if(this.readyState===WebSocket.CLOSED)return;this.terminated++;this.readyState=WebSocket.CLOSED;this.emit('close')}
 }
 const mock={danmu:async()=>({nodes:[{host:'a.bilibili.com',wss_port:443},{host:'b.bilibili.com',wss_port:443}],uid:0,token:'mock',buvid:''}),gifts:async()=>[],emotes:async()=>({groups:[]})};
 const manager=new RoomManager(a,mock,()=>{},{
  now:()=>clock.now,random:()=>random,
  setInterval:(fn,ms)=>{const h={fn,ms,cleared:false};clock.intervals.push(h);return h},clearInterval:h=>{if(h)h.cleared=true},
  setTimeout:(fn,ms)=>{const h={fn,ms,cleared:false};clock.timeouts.push(h);return h},clearTimeout:h=>{if(h)h.cleared=true},
  createSocket:url=>{const s=new Socket(url);sockets.push(s);return s}
 });
 manager.poll=async()=>{clock.polls++};
 manager.enable(a.watched()[0]);const w=manager.workers.get(room);
 w.live=true;w.scene=makeScene(room,now-10000,0);
 t.after(()=>{manager.stop();a.close()});
 const connect=async()=>{await w.connect();const sock=sockets.at(-1);sock.emit('open');sock.emit('message',encodePacket(8,{code:0}));return sock};
 const tickAt=(ms,sock=sockets.at(-1))=>{clock.now=now+ms;w.heartbeatTick(sock)};
 return {a,clock,w,sockets,connect,tickAt};
}
test('166 20-second heartbeat + ping, pong does not extend coverage, exact 38s silence, 500ms reconnect and server rotation',async t=>{
 const f=wsFixture(t),{clock,w,sockets,a}=f,s=await f.connect();
 assert.equal(HEARTBEAT_INTERVAL,20000);assert.equal(SILENCE_TIMEOUT,38000);assert.equal(WATCHDOG_INTERVAL,1000);
 assert.equal(s.pings,1);assert.deepEqual(s.sent,[7,2]);assert.equal(clock.intervals.at(-1).ms,1000);
 clock.now=now+1000;s.emit('message',encodePacket(3,''));
 clock.now=now+15000;s.emit('pong');assert.equal(w.lastFrame,now+1000);assert.equal(w.lastPong,now+15000);
 f.tickAt(19000,s);assert.equal(s.pings,1);f.tickAt(20000,s);assert.equal(s.pings,2);
 clock.now=now+21000;s.emit('pong');f.tickAt(38000,s);assert.equal(s.terminated,0);
 f.tickAt(39000,s);assert.equal(s.terminated,1);assert.equal(clock.timeouts.at(-1).ms,500);
 const scene=a.scenes(room)[0];assert.equal(scene.coverage.at(-1)[1],now+1000);
 clock.timeouts.at(-1).fn();for(let i=0;i<6;i++)await turn();
 assert.equal(sockets.length,2);assert.match(sockets[0].url,/a\.bilibili/);assert.match(sockets[1].url,/b\.bilibili/);
});
test('166 half-open ping timeout after 20s without business/pong, business reply alone keeps transport alive',async t=>{
 const f=wsFixture(t),s=await f.connect();
 assert.equal(PONG_TIMEOUT,20000);
 f.clock.now=now+10000;s.emit('message',encodePacket(3,''));
 f.tickAt(20000,s);assert.equal(s.terminated,0);assert.equal(s.pings,2);
 f.tickAt(39000,s);assert.equal(s.terminated,0);
 f.tickAt(40000,s);assert.equal(s.terminated,1);assert.equal(f.clock.timeouts.at(-1).ms,500);
});
test('166 sleep/wake gap and backwards clock trigger poll + jitter-fast reconnect; retry table cap and true coverage',async t=>{
 const f=wsFixture(t,{random:0.5}),{clock,w,a}=f,s=await f.connect();
 assert.equal(WAKE_GAP,45000);
 clock.now=now+1000;s.emit('message',encodePacket(3,''));f.tickAt(1000,s);
 w.retries=5;f.tickAt(47000,s);assert.equal(s.terminated,1);assert.equal(clock.polls,1);assert.equal(clock.timeouts.at(-1).ms,150);assert.equal(w.retries,0);
 assert.equal(a.scenes(room)[0].coverage.at(-1)[1],now+1000);
 clock.timeouts.at(-1).fn();for(let i=0;i<6;i++)await turn();
 const second=f.sockets.at(-1);second.emit('open');second.emit('message',encodePacket(8,{code:0}));
 clock.now-=2000;w.heartbeatTick(second);assert.equal(second.terminated,1);assert.equal(clock.polls,2);assert.equal(clock.timeouts.at(-1).ms,150);
 w.retryTimer=null;w.retries=0;
 const expected=[500,1500,4000,10000,30000,60000,60000];
 assert.deepEqual(RECONNECT_DELAYS,[500,1500,4000,10000,30000,60000]);
 for(const base of expected){w.reconnect();assert.equal(clock.timeouts.at(-1).ms,base+150);w.retryTimer=null;}
});
function fakeRegistry(){
 const path='C:\\Portable Folder\\bilibili-live-toolbox.exe',env={SystemRoot:'C:\\Windows',TOOLBOX_APP_EXE:path},calls=[],clock={now};
 let value='"'+path+'" --autostart';
 const auto=new Autostart({platform:'win32',env,execPath:'C:\\Standalone\\node.exe',isFile:p=>p===env.TOOLBOX_APP_EXE,now:()=>clock.now,executor:async(file,args,options)=>{
  calls.push({file,args,options});assert.equal(file,'C:\\Windows\\System32\\reg.exe');assert.equal(args[1],RUN_KEY);assert.equal(options.windowsHide,true);
  if(args[0]==='query')return args.includes('/v')?(value==null?{status:1}:{status:0,stdout:'    '+RUN_VALUE+'    REG_SZ    '+value+'\r\n'}):{status:0};
  if(args[0]==='add'){value=args[args.indexOf('/d')+1];return {status:0}}
  if(args[0]==='delete'){value=null;return {status:0}}
  throw Error('not a registry operation');
 }});
 return {auto,calls,clock,env,set value(v){value=v},get value(){return value}};
}
test('166 autostart 60s TTL coalesces concurrent reads; fresh and writes/reconcile immediately update cache',async()=>{
 const f=fakeRegistry(),{auto,calls,clock,env}=f;
 assert.equal(STATUS_TTL,60000);
 const result=await Promise.all(Array.from({length:10},()=>auto.status()));assert.ok(result.every(x=>x.enabled));assert.equal(calls.length,1);
 clock.now+=59999;assert.equal((await auto.status()).enabled,true);assert.equal(calls.length,1);
 clock.now++;assert.equal((await auto.status()).enabled,true);assert.equal(calls.length,2);
 f.value=null;assert.equal((await auto.status()).enabled,true);const fresh=await auto.status({fresh:true});assert.equal(fresh.enabled,false);
 const before=calls.length;assert.equal((await auto.status()).enabled,false);assert.equal(calls.length,before);
 assert.equal((await auto.setEnabled(true)).enabled,true);assert.equal(f.value,'"'+env.TOOLBOX_APP_EXE+'" --autostart');
 let count=calls.length;assert.equal((await auto.status()).enabled,true);assert.equal(calls.length,count);
 env.TOOLBOX_APP_EXE='D:\\Moved\\bilibili-live-toolbox.exe';assert.equal((await auto.reconcile()).enabled,true);assert.equal(f.value,'"'+env.TOOLBOX_APP_EXE+'" --autostart');
 count=calls.length;assert.equal((await auto.status()).path,env.TOOLBOX_APP_EXE);assert.equal(calls.length,count);
});
test('166 API default cache and fresh=1 bypass cache; tray initializes after ready then every 60s',async t=>{
 const f=fakeRegistry(),{request}=await appFixture(t,f.auto);
 await request('/api/bootstrap');const initial=f.calls.length;
 await request('/api/autostart');await request('/api/autostart');assert.equal(f.calls.length,initial);
 f.value=null;assert.equal((await request('/api/autostart')).data.enabled,true);
 assert.equal((await request('/api/autostart?fresh=1')).data.enabled,false);
 assert.equal((await request('/api/autostart',{enabled:true})).data.enabled,true);
 const after=f.calls.length;assert.equal((await request('/api/autostart')).data.enabled,true);assert.equal(f.calls.length,after);
 const rust=fs.readFileSync(join(__dirname,'../src-tauri/src/main.rs'),'utf8');
 assert.match(rust,/\/api\/autostart\?fresh=1/);assert.match(rust,/let status=autostart_request_fresh\(\)/);
 assert.match(rust,/while !tray_ready\.load\(Ordering::Acquire\)/);assert.match(rust,/backend_ready\.store\(true,Ordering::Release\)/);assert.match(rust,/Duration::from_secs\(60\)/);assert.doesNotMatch(rust,/Duration::from_secs\(5\)/);
});
test('166 room deletion UI button scope, defaults, confirmation text and disappearance reset',()=>{
 const web=fs.readFileSync(join(__dirname,'../web/app.mjs'),'utf8');
 assert.match(web,/hidden=!\(state.local&&state.historyRoom\)/);
 assert.match(web,/删除该房间全部归档/);
 assert.match(web,/state\.scene\?\{scope:'scene',room:state.historyRoom,sceneId:state.scene\}:\{scope:'room',room:state.historyRoom\}/);
 assert.match(web,/\.value=whole\?'all':'chat';\$\('delete-backup'\)\.checked=bulk/);
 assert.match(web,/全部历史场次与未归入数据/);assert.match(web,/不影响该房间未来新开播/);assert.match(web,/该房间仍在左侧监测列表/);
 assert.match(web,/state\.historyRoom='';state\.scene='';/);
});

test('166 business frame or pong arriving before post-wake watchdog cannot bridge the sleep coverage gap',async t=>{
 for(const event of ['business','pong']){
  const f=wsFixture(t),s=await f.connect();
  f.clock.now=now+1000;s.emit('message',encodePacket(3,''));f.tickAt(1000,s);
  f.clock.now=now+47000;
  if(event==='business')s.emit('message',encodePacket(3,''));else s.emit('pong');
  assert.equal(s.terminated,1);assert.equal(f.clock.polls,1);assert.equal(f.clock.timeouts.at(-1).ms,0);
  assert.equal(f.w.lastFrame,now+1000);assert.equal(f.a.scenes(room)[0].coverage.at(-1)[1],now+1000);
 }
});

test('166 gift catalog ambiguity protection: server SEND_GIFT, COMBO_SEND and SEND_GIFT_V2 do not 10x price 粉丝团灯牌 ×10',()=>{
 const {createEventParser}=require('../server/original-events.cjs');
 const parser=createEventParser(()=>false);
 // Real Bilibili giftConfig list shape for room 1713546334 where id=34292 (1000 gold) sits at the end.
 parser.ingestGiftConfigData({list:[
  {id:32276,name:'粉丝团灯牌',price:1,coin_type:'silver'},
  {id:34001,name:'粉丝团灯牌',price:100,coin_type:'gold'},
  {id:31164,name:'粉丝团灯牌',price:100,coin_type:'gold'},
  {id:34018,name:'粉丝团灯牌',price:1000,coin_type:'gold'},
  {id:34292,name:'粉丝团灯牌',price:1000,coin_type:'gold'},
  {id:99001,name:'同名活动礼',price:100,coin_type:'gold'},
  {id:99002,name:'同名活动礼',price:1000,coin_type:'gold'}
 ]});
 // 1. Regular 粉丝团灯牌 ×10 with giftId=31164 -> ¥1.00
 const g1=parser.extractRecord(room,{cmd:'SEND_GIFT',data:{uid:35911202,uname:'explosionof',giftId:31164,giftName:'粉丝团灯牌',num:10,price:100,total_coin:1000,coin_type:'gold',timestamp:now/1000}});
 assert.equal(g1.price,1);assert.equal(g1.giftId,31164);
 // 2. Regular 粉丝团灯牌 ×10 without giftId (unitCoin=100, total_coin=1000) -> ¥1.00, NOT ¥10
 const g2=parser.extractRecord(room,{cmd:'SEND_GIFT',data:{uid:35911202,uname:'explosionof',giftName:'粉丝团灯牌',num:10,price:100,total_coin:1000,coin_type:'gold',timestamp:now/1000}});
 assert.equal(g2.price,1);
 // 3. Real expensive activity 粉丝团灯牌 id=34292 ×1 -> ¥1.00, ×10 -> ¥10
 const g3=parser.extractRecord(room,{cmd:'SEND_GIFT',data:{uid:1,uname:'u',giftId:34292,giftName:'粉丝团灯牌',num:1,price:1000,total_coin:1000,coin_type:'gold',timestamp:now/1000}});
 assert.equal(g3.price,1);assert.equal(g3.giftId,34292);
 const g4=parser.extractRecord(room,{cmd:'SEND_GIFT',data:{uid:1,uname:'u',giftId:34292,giftName:'粉丝团灯牌',num:10,price:1000,total_coin:10000,coin_type:'gold',timestamp:now/1000}});
 assert.equal(g4.price,10);
 // 4. Non-builtin ambiguous name ×10 without unitCoin & total_coin=1000 -> must NOT blindly 10x into ¥10
 const g5=parser.extractRecord(room,{cmd:'SEND_GIFT',data:{uid:1,uname:'u',giftName:'同名活动礼',num:10,total_coin:1000,coin_type:'gold',timestamp:now/1000}});
 assert.equal(g5.price,1);
 // 5. SEND_GIFT_V2 protobuf where pbUnitCoin carries total_coin=1000 for 粉丝团灯牌 ×10 -> ¥1.00, NOT ¥10
 const varint=n=>{const out=[];let v=BigInt(n);do{let b=Number(v&0x7fn);v>>=7n;if(v>0n)b|=0x80;out.push(b);}while(v>0n);return Buffer.from(out);};
 const fVar=(num,val)=>Buffer.concat([varint((num<<3)|0),varint(val)]);
 const fStr=(num,str)=>{const buf=Buffer.from(str,'utf8');return Buffer.concat([varint((num<<3)|2),varint(buf.length),buf]);};
 const senderBuf=Buffer.concat([fVar(1,35911202),fStr(2,'explosionof')]);
 const itemBuf=Buffer.concat([fVar(1,31164),fStr(2,'粉丝团灯牌'),fVar(3,10),fVar(6,1000),fVar(10,Math.floor(now/1000))]);
 const rootBuf=Buffer.concat([Buffer.concat([varint((2<<3)|2),varint(senderBuf.length),senderBuf]),Buffer.concat([varint((10<<3)|2),varint(itemBuf.length),itemBuf])]);
 const v2=parser.extractSendGiftV2Records(room,{cmd:'SEND_GIFT_V2',data:{pb:rootBuf.toString('base64')}});
 assert.equal(v2.length,1);assert.equal(v2[0].price,1);assert.equal(v2[0].giftId,31164);
});

test('166 generated userscript gift pricing: polluted giftConfig does not 10x normalizeLegacyRecord, SEND_GIFT, or DOM fallback',()=>{
 const script=fs.readFileSync(join(__dirname,'../bilibili-live-toolbox.user.js'),'utf8');
 const startIdx=script.indexOf('    const LiveRecordsModule = (() => {');
 const endIdx=script.indexOf('    LiveRecordsModule.install();',startIdx);
 assert.ok(startIdx>0&&endIdx>startIdx);
 let slice=script.slice(startIdx,endIdx);
 slice=slice.replace('            readUserRecords,','            readUserRecords, ingestGiftConfigData, extractRecord, parseDomGiftRow, normalizeLegacyRecord,');
 const ctx={
  Config:{get:()=>false,on(){}},TextDecoder,atob,Date,Math,Number,String,Array,Object,Map,Set,WeakMap,WeakSet,BigInt,JSON,RegExp,Error,Boolean,
  LOG_PREFIX:'test',pageWin:{fetch:async()=>({ok:false})},window:{},document:{},
  UserBadgeCache:{resolve:(_u,_n,b)=>({wealthLevel:0,medalName:'',medalLevel:0,medalGuard:0,guardLevel:0,...(b||{})}),recordIdentity:()=>({}),remember(){}},
  extractWsBadges:()=>({wealthLevel:0,medalName:'',medalLevel:0,medalGuard:0,guardLevel:0}),extractDanmuWsBadges:()=>null,
  LiveArchive:{state:()=>null,activate(){},markListening(){},sceneFor:()=>'unassigned',open:async()=>null,read:async()=>[],prefixRange:()=>null},
  LocalSyncModule:{outbox:'o',tombstones:'t',guard:(_t,_n,_r,cb)=>cb(),enqueue(){},success(){},rememberDanmu(){}},
  GuardMerge:{guardOrder:()=>'',guardCandidate:()=>null,mergeGuard:(_a,b)=>b,GUARD_WINDOW:15000},
  ChatStatsModule:{resolveGuardFromWs(){}},BroadcastChannel:undefined,console,
  getLiveRoomId:()=>room,isLiveRoomHostFrame:()=>true,notifyUI(){},showToast(){},downloadCsv(){},formatMedalCsv:()=>'',extractDomBadges:()=>({})
 };
 vm.createContext(ctx);
 vm.runInContext(slice+'\nthis.LR=LiveRecordsModule;',ctx);
 ctx.LR.ingestGiftConfigData({list:[
  {id:31164,name:'粉丝团灯牌',price:100,coin_type:'gold'},
  {id:34292,name:'粉丝团灯牌',price:1000,coin_type:'gold'}
 ]});
 // 1. WS SEND_GIFT ×10 -> ¥1.00
 const wsRec=ctx.LR.extractRecord(room,{cmd:'SEND_GIFT',data:{uid:35911202,uname:'explosionof',giftId:31164,giftName:'粉丝团灯牌',num:10,price:100,total_coin:1000,coin_type:'gold',timestamp:now/1000}});
 assert.equal(wsRec.price,1);
 // 2. normalizeLegacyRecord on both legacy (no giftId) and new (with giftId) ¥1.00 ×10 must stay ¥1.00!
 assert.equal(ctx.LR.normalizeLegacyRecord({...wsRec,giftId:0}).price,1);
 assert.equal(ctx.LR.normalizeLegacyRecord(wsRec).price,1);
 // 3. Genuine legacy single-unit bug (¥0.10 for ×10) is STILL fixed to ¥1.00
 assert.equal(ctx.LR.normalizeLegacyRecord({...wsRec,giftId:0,price:0.1}).price,1);
 // 4. DOM fallback row -> ¥1.00, NOT ¥10
 const fakeRow={nodeType:1,innerText:'explosionof 投喂 粉丝团灯牌 共10个',matches:sel=>sel.includes('gift-item'),getAttribute:k=>k==='data-uname'?'explosionof':k==='data-uid'?'35911202':'',querySelector:()=>null};
 const domRec=ctx.LR.parseDomGiftRow(room,fakeRow);
 assert.equal(domRec.price,1);
});

test('166 Origin: null CORS allowed only on local /api/sync/* with valid token or preflight',async t=>{
 const {base,app}=await appFixture(t);
 // Preflight OPTIONS with Origin: null on /api/sync/status -> 204
 const opt=await fetch(base+'/api/sync/status',{method:'OPTIONS',headers:{Origin:'null','Access-Control-Request-Method':'GET'}});
 assert.equal(opt.status,204);assert.equal(opt.headers.get('access-control-allow-origin'),'null');
 // GET /api/sync/status with Origin: null + valid token -> 200
 const ok=await fetch(base+'/api/sync/status',{headers:{Origin:'null','X-Toolbox-Token':app.token}});
 assert.equal(ok.status,200);assert.equal(ok.headers.get('access-control-allow-origin'),'null');
 // GET /api/sync/status with Origin: null WITHOUT token -> 403
 const noTok=await fetch(base+'/api/sync/status',{headers:{Origin:'null'}});
 assert.equal(noTok.status,403);
 // GET /api/bootstrap with Origin: null EVEN WITH token -> 403 (sync-only!)
 const nonSync=await fetch(base+'/api/bootstrap',{headers:{Origin:'null','X-Toolbox-Token':app.token}});
 assert.equal(nonSync.status,403);
});

test('166 generated ScriptCat sync deadlock prevention: hard timeout, kick preemption, local gmWatch echo and IDB onblocked',async t=>{
 const {base,app}=await appFixture(t);
 const port=Number(new URL(base).port);
 const script=fs.readFileSync(join(__dirname,'../bilibili-live-toolbox.user.js'),'utf8');
 let body=script.slice(script.indexOf('    const LocalSyncModule = (() => {'),script.indexOf('    const ChatStatsModule = (() => {'));
 body=body.replace('return { enqueue, success, attach, card, outbox, tombstones, rememberDanmu, matchDanmu, guard, isBlocked, rememberTombstones, matchesDeletion, queueDeletion, notifyDeleted };',
  'return { enqueue, success, attach, card, outbox, tombstones, rememberDanmu, matchDanmu, guard, isBlocked, rememberTombstones, matchesDeletion, queueDeletion, notifyDeleted, tick, kick, state };');
 const values=new Map([['toolbox.desktopPairing',{port,token:app.token}]]);
 const watchers=new Map();
 const gmGet=(k,d)=>values.has(k)?values.get(k):d;
 const gmSet=(k,v)=>{const old=values.get(k);values.set(k,v);for(const f of watchers.get(k)||[])f(k,old,v,false);};
 const timers=[];let nextId=1;
 let hangNext=true,abortedCount=0;
 const ctx={
  indexedDB:new IDBFactory(),IDBKeyRange,crypto:globalThis.crypto,CONFIG_SCHEMA,gmGet,gmSet,
  gmWatch:(k,fn)=>{if(!watchers.has(k))watchers.set(k,[]);watchers.get(k).push(fn);},
  Config:{get:k=>gmGet(CONFIG_SCHEMA[k].key,CONFIG_SCHEMA[k].default),set:(k,v)=>gmSet(CONFIG_SCHEMA[k].key,v)},
  sanitizeConfigValue:(_k,v)=>v,IS_LIVE_HOST:true,isLiveRoomHostFrame:()=>true,
  window:{addEventListener(){}},document:{addEventListener(){}},navigator:{},
  queueMicrotask,notifyUI(){},console,LOG_PREFIX:'test',
  setTimeout:(fn,ms)=>{const id=nextId++;timers.push({id,fn,ms,active:true});return id;},
  clearTimeout:id=>{const item=timers.find(x=>x.id===id);if(item)item.active=false;},
  GM_xmlhttpRequest(opts){
   if(hangNext){
    return {abort(){abortedCount++;}};
   }
   fetch(opts.url,{method:opts.method,headers:opts.headers,body:opts.data}).then(async r=>opts.onload({status:r.status,responseText:await r.text()})).catch(opts.onerror);
   return {abort(){abortedCount++;}};
  }
 };
 vm.createContext(ctx);
 vm.runInContext(body+'\nthis.bridge=LocalSyncModule;this.archive=LiveArchive;',ctx);
 ctx.bridge.attach();
 // 1. Start a hung GM_xmlhttpRequest; firing the 8000ms hard guard timer aborts & surfaces timeout error instead of deadlocking!
 const p1=ctx.bridge.tick();
 const guard=timers.find(x=>x.active&&x.ms===8000);
 assert.ok(guard,'expected 8000ms JS hard timeout guard');
 guard.fn();
 await p1;
 assert.equal(abortedCount,1);
 assert.match(ctx.bridge.state.text,/桌面端连接超时/);
 // 2. Start another hung request, then invoke kick('正在连接…') (as on re-pairing / 立即重连) -> aborts hung request & connects cleanly!
 const p2=ctx.bridge.tick();
 hangNext=false;
 ctx.bridge.kick('正在连接…');
 assert.equal(abortedCount,2);
 await p2;
 await ctx.bridge.tick();
 assert.equal(ctx.bridge.state.text,'已连接');
 // 3. Local gmWatch echo with same port/token must NOT overwrite '已连接' back to '正在连接…'
 gmSet('toolbox.desktopPairing',{port,token:app.token});
 assert.equal(ctx.bridge.state.text,'已连接');
 // 4. Verify LiveArchive.open() has onblocked rejection & 5000ms timeout guard in generated script
 assert.match(script,/浏览器本地归档打开超时/);
 assert.match(script,/浏览器本地归档升级受阻/);
 assert.match(script,/立即重连/);
});

test('166 upower_ emote parsing, dual-source emote chat dedupe, legacy migration and rowCard rendering',t=>{
 const {decodeChat}=require('../server/collector.cjs');
 const {createEventParser}=require('../server/original-events.cjs');
 const {dataOf}=require('../server/db.cjs');
 const parser=createEventParser(()=>false);
 const imgUrl='https://i0.hdslb.com/bfs/emote/upower_grass.png';
 const wsEvent={info:[
  [0,1,25,16777215,now,12345,0,'',0,0,0,'',0,{emoticon_unique:'upower_[UPOWER_3546590293592727_草]',url:imgUrl},'{}',{extra:JSON.stringify({id_str:'dm-upower-1',dm_type:1,content:'upower_[UPOWER_3546590293592727_草]'})}],
  'upower_[UPOWER_3546590293592727_草]',
  [88888,'我单推蛮多的'],
  [31,'绿冻',0,0,0,0,0,0,0,0,0],
  [],[],[],[],[],[],[],[],[],[],[],[],[22]
 ]};
 const decoded=decodeChat(room,wsEvent,parser);
 assert.equal(decoded.text,'[UPOWER_3546590293592727_草]');
 assert.equal(decoded.key,room+':dmid:dm-upower-1');
 assert.equal(decoded.emojis[0].id,'UPOWER_3546590293592727_草');
 assert.equal(decoded.emojis[0].type,'充电');
 assert.equal(decoded.emojis[0].name,'草');
 // 1. Dual-source dedupe in BOTH arrival orders (WS dmid + DOM local with different text form)
 const domLocal={room,key:room+':local:dom-1',id:'',time:now+400,uid:'88888',user:'我单推蛮多的',text:'草',imageOnly:true,emojis:[{id:'',name:'草',image:imgUrl}],medalName:'绿冻',medalLevel:31,wealthLevel:0};
 const wsOtherEmote={room,key:room+':dmid:dm-other-1',id:'dm-other-1',time:now+500,uid:'88888',user:'我单推蛮多的',text:'打call',imageOnly:true,emojis:[{id:'UP_1_打call',name:'打call',image:'https://i0.hdslb.com/bfs/emote/call.png'}],wealthLevel:22};
 for(const seq of [[decoded,domLocal,wsOtherEmote],[domLocal,decoded,wsOtherEmote]]){
  const a=new Archive(':memory:');
  try{
   for(const r of seq)a.push({chats:[r]});
   const chats=a.rows('SELECT payload FROM chats ORDER BY time,key').map(dataOf);
   assert.equal(chats.length,2,'duplicate upower emote merged while distinct emote preserved');
   const up=chats.find(c=>c.id==='dm-upower-1');
   assert.ok(up);assert.equal(up.wealthLevel,22);assert.ok(!up.text.includes('upower_'));
  }finally{a.close();}
 }
 // 2. Legacy DB migration cleans upower_ prefix and merges existing duplicate :local: + :dmid: rows
 const dir=fs.mkdtempSync(join(os.tmpdir(),'toolbox166-emote-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const dbPath=join(dir,'archive.sqlite');
 let a=new Archive(dbPath);
 try{
  a.run("DELETE FROM metadata WHERE key='chat-emote-dedup-166'");
  const legacyWs={...decoded,text:'upower_[UPOWER_3546590293592727_草]',emojis:[{id:'upower_[UPOWER_3546590293592727_草]',rawName:'upower_[UPOWER_3546590293592727_草]',name:'upower_[UPOWER_3546590293592727_草]',image:imgUrl}]};
  const legacyDom={...domLocal,text:'[UPOWER_3546590293592727_草]'};
  for(const r of [legacyWs,legacyDom])a.run('INSERT INTO chats VALUES (?,?,?,?,?,?,?,?,?)',r.key,r.room,'unassigned',r.time,r.uid,r.user,r.text,0,JSON.stringify(r));
  assert.equal(a.one('SELECT COUNT(*) n FROM chats').n,2);
 }finally{a.close();}
 a=new Archive(dbPath);
 try{
  const chats=a.rows('SELECT payload FROM chats').map(dataOf);
  assert.equal(chats.length,1);
  assert.equal(chats[0].text,'[UPOWER_3546590293592727_草]');
  assert.equal(chats[0].emojis[0].name,'草');
 }finally{a.close();}
 // 3. Frontend rowCard strips upower_ prefix even on unmigrated text
 const web=fs.readFileSync(join(__dirname,'../web/app.mjs'),'utf8');
 assert.match(web,/replace\(\/upower_\(\?=\\\[\)\/gi,''\)/);
 // 4. Generated userscript matchDanmu matches WS upower_[UPOWER_...] with DOM [UPOWER_...] or 草
 const script=fs.readFileSync(join(__dirname,'../bilibili-live-toolbox.user.js'),'utf8');
 const syncSlice=script.slice(script.indexOf('    const LocalSyncModule = (() => {'),script.indexOf('    const LiveArchive = (() => {'));
 const ctx={CONFIG_SCHEMA,gmGet:()=>null,gmSet(){},gmWatch(){},Config:{get:()=>false,set(){}},sanitizeConfigValue:(_k,v)=>v,IS_LIVE_HOST:true,isLiveRoomHostFrame:()=>true,window:{},document:{},navigator:{},crypto:globalThis.crypto,Date,Map,Set,WeakMap,Array,Object,String,Number,Boolean,JSON,RegExp,Error,Math,console,setTimeout:()=>1,clearTimeout(){}};
 vm.createContext(ctx);vm.runInContext(syncSlice+'\nthis.S=LocalSyncModule;',ctx);
 ctx.S.rememberDanmu(room,wsEvent);
 assert.equal(ctx.S.matchDanmu(room,'88888','我单推蛮多的','[UPOWER_3546590293592727_草]',{}),'dm-upower-1');
 ctx.S.rememberDanmu(room,wsEvent);
 assert.equal(ctx.S.matchDanmu(room,'88888','我单推蛮多的','草',{}),'dm-upower-1');
});

test('166 UI aesthetic unification, autocomplete suppression, resizable/collapsible sidebar and settings bento layout',()=>{
 const root=join(__dirname,'..');
 const html=fs.readFileSync(join(root,'web/index.html'),'utf8');
 const css=fs.readFileSync(join(root,'web/style.css'),'utf8');
 const js=fs.readFileSync(join(root,'web/app.mjs'),'utf8');
 const loading=fs.readFileSync(join(root,'web/loading.html'),'utf8');
 // 1. Autofill suppression across all forms and search inputs (no native white autofill popup)
 for(const id of ['live-q','history-q'])assert.match(html,new RegExp(`id="${id}"[^>]*autocomplete="off"`));
 for(const id of ['room-form','dict-add','dict-bulk','emote-search','settings-form'])assert.match(html,new RegExp(`id="${id}"[^>]*autocomplete="off"`));
 // 2. Unified glass confirm/token dialogs (no raw browser prompt() or unstyled confirm() in UI actions)
 assert.match(html,/id="confirm-dialog"/);
 assert.match(js,/function confirmDialog\(/);
 assert.doesNotMatch(js,/\bwindow\.prompt\b|\bprompt\(/);
 // 3. Resizable & collapsible left sidebar with persistence & Ctrl+B shortcut
 for(const id of ['sidebar-collapse','sidebar-expand','sidebar-resizer'])assert.match(html,new RegExp(`id="${id}"`));
 assert.match(js,/function initSidebar\(/);
 assert.match(js,/toolbox\.sidebarWidth/);
 assert.match(js,/toolbox\.sidebarCollapsed/);
 assert.match(css,/--sidebar-w:256px/);
 assert.match(css,/body\.sidebar-collapsed\{grid-template-columns:0px minmax\(0,1fr\)\}/);
 // 4. Custom pill toggle switches, dark <select option>, bento settings grid, and dark-aware loading splash
 assert.match(css,/input\[type=checkbox\]\{[\s\S]*appearance:none/);
 assert.match(css,/select option\{background:var\(--surface-solid\);color:var\(--text\)\}/);
 assert.match(css,/\.settings-top-grid\{/);
 assert.match(css,/\.toggle-tile\{/);
 assert.match(loading,/prefers-color-scheme:dark/);
});

test('166 self-gift DOM/WS dedupe, userscript emote timeline & clean UID, desktop guard chat highlight and horizontal sidebar resizer',t=>{
 const root=join(__dirname,'..');
 const {dataOf}=require('../server/db.cjs');
 // 1. Desktop Archive: DOM self-gift (T=0) + WS SEND_GIFT (T+2s) deduplicate in BOTH arrival orders
 const domGift={room,key:`${room}|gift|dom|325346014|粉丝团灯牌|1|1000`,kind:'gift',time:now,uid:'325346014',user:'我单推蛮多的',text:'粉丝团灯牌',quantity:1,price:0.1,coinType:'gold',source:'dom'};
 const wsGift1={room,key:`${room}|gift|tid-self-1|1`,kind:'gift',time:now+2000,uid:'325346014',user:'我单推蛮多的',text:'粉丝团灯牌',quantity:1,price:0.1,coinType:'gold',medalName:'绿冻',medalLevel:31,wealthLevel:22};
 const wsGift2={room,key:`${room}|gift|tid-self-2|1`,kind:'gift',time:now+4000,uid:'325346014',user:'我单推蛮多的',text:'粉丝团灯牌',quantity:1,price:0.1,coinType:'gold'};
 for(const seq of [[domGift,wsGift1,wsGift2],[wsGift1,domGift,wsGift2]]){
  const a=new Archive(':memory:');
  try{
   for(const r of seq)a.push({records:[r]});
   const recs=a.rows("SELECT payload FROM records WHERE kind='gift' ORDER BY time,key").map(dataOf);
   assert.equal(recs.length,2,'DOM self-gift merged with WS while distinct second WS gift preserved');
   assert.ok(recs.every(r=>r.source!=='dom'));
  }finally{a.close();}
 }
 // 2. Legacy gift-dom-dedup-166 migration cleans existing duplicate DOM gift rows on reopen
 const dir=fs.mkdtempSync(join(os.tmpdir(),'toolbox166-giftdom-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const dbPath=join(dir,'archive.sqlite');
 let a=new Archive(dbPath);
 try{
  a.run("DELETE FROM metadata WHERE key='gift-dom-dedup-166'");
  for(const r of [domGift,wsGift1])a.run('INSERT INTO records VALUES (?,?,?,?,?,?,?,?,?,?,?)',r.key,r.room,'unassigned',r.time,r.uid,r.user,r.text,r.kind,r.price,0,JSON.stringify(r));
  assert.equal(a.one("SELECT COUNT(*) n FROM records WHERE kind='gift'").n,2);
 }finally{a.close();}
 a=new Archive(dbPath);
 try{
  const recs=a.rows("SELECT payload FROM records WHERE kind='gift'").map(dataOf);
  assert.equal(recs.length,1);
  assert.equal(recs[0].key,wsGift1.key);
 }finally{a.close();}
 // 3. Userscript checks: no "（补全）" suffix, timeline renders chat emotes, room_/upower_ parsed, DOM gift delay & dedupe
 const script=fs.readFileSync(join(root,'bilibili-live-toolbox.user.js'),'utf8');
 assert.doesNotMatch(script,/（补全）/);
 assert.match(script,/item\.kind === 'chat' \? renderDanmakuContent\(item\)/);
 assert.match(script,/const text = String\(record\.text \|\| ''\)\.replace\(\/upower_\(\?=\\\[\)\/gi, ''\)/);
 assert.match(script,/connected\.get\(id\) \? 2500 : 500/);
 assert.match(script,/const isDomGiftRow = r =>/);
 // 4. Desktop UI checks: guard danmu highlights + legend, sidebar-resizer placed OUTSIDE </aside> for true horizontal resize
 const html=fs.readFileSync(join(root,'web/index.html'),'utf8');
 const css=fs.readFileSync(join(root,'web/style.css'),'utf8');
 const js=fs.readFileSync(join(root,'web/app.mjs'),'utf8');
 assert.match(html,/<\/aside>\s*<div id="sidebar-resizer"/);
 assert.match(html,/class="guard-legend"/);
 assert.match(js,/' guard-' \+ row\.guardLevel/);
 assert.match(css,/\.row\.comment\.guard-3\{/);
 assert.match(css,/\.row\.comment\.guard-2\{/);
 assert.match(css,/\.row\.comment\.guard-1\{/);
 assert.match(css,/cursor:ew-resize/);
 assert.match(css,/@container main \(max-width:740px\)/);
});

test('166 stale live_time and >2h clock-jump guard prevents scene resurrection across server, db and userscript',t=>{
 const {RoomManager}=require('../server/collector.cjs');
 const a=new Archive(':memory:');t.after(()=>a.close());
 const day1=Date.parse('2026-12-05T19:02:43+08:00');
 const end1=Date.parse('2026-12-06T01:20:15+08:00');
 const day4=Date.parse('2026-12-08T21:23:30+08:00');
 const sid=room+':'+day1;
 // 1. Initial finished scene on Dec 5
 a.push({scenes:[{id:sid,room,startedAt:day1,lastLiveAt:end1,endedAt:end1,anchorName:'A',title:'T1',coverage:[[day1+9000,end1]]}]});
 // 2. DB mergeScene rejects >2h future revival & clock-jump coverage
 a.push({scenes:[{id:sid,room,startedAt:day1,lastLiveAt:day4,endedAt:0,anchorName:'A',title:'T1',coverage:[[day4,day4+105000]]}]});
 const sc=a.scenes(room)[0];
 assert.equal(sc.endedAt,end1);
 assert.equal(sc.lastLiveAt,end1);
 assert.equal(sc.coverage.length,1);
 // 3. scope() never lets an older scene steal events after a newer scene started
 const day2=Date.parse('2026-12-06T19:32:35+08:00'),end2=Date.parse('2026-12-07T02:24:25+08:00');
 a.push({scenes:[{id:room+':'+day2,room,startedAt:day2,lastLiveAt:end2,endedAt:end2,anchorName:'A',title:'T2',coverage:[[day2,end2]]}]});
 assert.equal(a.scope({time:end2+6000,sceneId:'unassigned'},room),'unassigned');
 // 4. RoomWorker.applyMeta refuses to revive ended/stale scene and holds events in unassigned until fresh startedAt arrives
 let clock=day4,refreshed=0;
 const mockBili={room:async()=>{refreshed++;return {room,uid:'1',live:true,startedAt:day1,title:'T1',anchorName:'A'};},danmu:async()=>{throw Error('skip');},gifts:async()=>[],emotes:async()=>({groups:[]})};
 const mgr=new RoomManager(a,mockBili,()=>{},{now:()=>clock,setInterval:()=>1,clearInterval(){},setTimeout:()=>1,clearTimeout(){},random:()=>0});
 a.watch({room,entered:room,uid:'1',anchorName:'A',title:'T1'},true);
 mgr.enable(a.watched()[0]);
 const w=mgr.workers.get(room);
 w.applyMeta({room,uid:'1',live:true,startedAt:day1,title:'T1',anchorName:'A'});
 assert.equal(w.scene,null);
 assert.equal(a.scenes(room).find(x=>x.id===sid).endedAt,end1);
 assert.equal(refreshed,1);
 w.stop();
 // 5. Userscript LiveArchive also contains staleRevival guard
 const script=fs.readFileSync(join(__dirname,'../bilibili-live-toolbox.user.js'),'utf8');
 assert.match(script,/const staleRevival = Boolean\(newerScene/);
});

test('166 query optimization: covering indexes, single-pass ranks, persistent scene_cache hit & invalidation, room-scoped versions',t=>{
 const {Queries}=require('../server/query.cjs');
 const a=new Archive(':memory:');t.after(()=>a.close());
 const q=new Queries(a);
 const t0=now-3600000,end=now-1800000,sid=room+':'+t0;
 a.push({
  scenes:[{id:sid,room,startedAt:t0,lastLiveAt:end,endedAt:end,anchorName:'A',title:'Perf',coverage:[[t0,end]]}],
  chats:[
   {room,key:room+':dmid:p1',id:'p1',sceneId:sid,time:t0+1000,uid:'11',user:'u1',text:'草 哈哈哈',emojis:[],imageOnly:false,guardLevel:3},
   {room,key:room+':dmid:p2',id:'p2',sceneId:sid,time:t0+2000,uid:'12',user:'u2',text:'[UP_1_打call]',emojis:[{id:'UP_1_打call',rawName:'[UP_1_打call]',name:'打call',image:'https://i0.hdslb.com/bfs/emote/c.png'}],imageOnly:true,guardLevel:0},
   {room,key:room+':dmid:p3',id:'p3',sceneId:sid,time:t0+3000,uid:'13',user:'u3',text:'[UP_1_打call]',emojis:[{id:'UP_1_打call',rawName:'[UP_1_打call]',name:'打call',image:''}],imageOnly:true,guardLevel:0}
  ],
  records:[{room,key:room+'|gift|g1|1',kind:'gift',sceneId:sid,time:t0+1500,uid:'11',user:'u1',text:'灯牌',quantity:1,price:0.1,coinType:'gold'}]
 });
 // 1. First stats() populates persistent scene_cache and resolves emoji alias in single pass
 const p=new URLSearchParams({room,scene:sid,window:'all'});
 const first=q.stats(p,now);
 assert.equal(first.total,3);
 assert.equal(first.emojiRank[0].count,2);
 assert.equal(a.one('SELECT COUNT(*) n FROM scene_cache WHERE room=? AND sceneId=?',room,sid).n,1);
 // 2. Re-creating Queries (simulating restart) hits persisted scene_cache cleanly
 const q2=new Queries(a);
 const second=q2.stats(p,now);
 assert.deepEqual(second.wordRank,first.wordRank);
 assert.deepEqual(second.emojiRank,first.emojiRank);
 // 3. Pushing to ANOTHER room does not bump roomVersion(room) or invalidate scene_cache for room
 const rvBefore=a.roomVersion(room);
 a.push({chats:[{room:'999999',key:'999999:dmid:x1',id:'x1',sceneId:'unassigned',time:now,uid:'1',user:'other',text:'hi',emojis:[]}]});
 assert.equal(a.roomVersion(room),rvBefore);
 assert.equal(a.one('SELECT COUNT(*) n FROM scene_cache WHERE room=? AND sceneId=?',room,sid).n,1);
 // 4. Deleting a chat in room invalidates scene_cache for sid
 const plan=a.previewDeletion({scope:'chat',room,targetKey:room+':dmid:p1'});
 a.deleteHistory({scope:'chat',room,targetKey:room+':dmid:p1'},plan.counts);
 assert.equal(a.one('SELECT COUNT(*) n FROM scene_cache WHERE room=? AND sceneId=?',room,sid).n,0);
 assert.equal(q2.stats(p,now).total,2);
 // 5. Covering & cross-room indexes exist + frontend skips refresh on ended scenes
 const idxs=a.rows("SELECT name FROM sqlite_master WHERE type='index'").map(x=>x.name);
 for(const name of ['chats_stats_idx','chats_uid_time','chats_time_key','records_stats_idx','records_uid_time','records_time_key']){
  assert.ok(idxs.includes(name),'missing index '+name);
 }
 const web=fs.readFileSync(join(__dirname,'../web/app.mjs'),'utf8');
 assert.match(web,/function historyViewingEnded\(/);
});
