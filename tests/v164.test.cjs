'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),http=require('node:http'),vm=require('node:vm'),{join}=require('node:path');
const {Archive,dataOf}=require('../server/db.cjs'),{Queries}=require('../server/query.cjs'),{createApp}=require('../server/main.cjs'),{createEventParser}=require('../server/original-events.cjs');
const room='10000001',alias='12345',now=1796259600000,start=now-60000,sceneId=room+':'+start;
const scene={id:sceneId,room,title:'fixture',startedAt:start,lastLiveAt:now,endedAt:now+10000,coverage:[[start,now]]};
const commands=['GUARD_BUY','USER_TOAST_MSG','USER_TOAST_MSG_V2'];
const guard=(cmd,time,extras={})=>({key:room+'|guard|'+JSON.stringify(['321',3,1,time,cmd]),room,sceneId,time,uid:'321',user:'观众',kind:'guard',text:'舰长',guardLevel:3,quantity:1,unit:'月',price:cmd==='GUARD_BUY'?198:138,priceExact:cmd!=='GUARD_BUY',guardCommand:cmd,...extras});
const order=(row,id)=>({...row,orderId:id,key:row.room+'|guard|order|'+id});
const dom=(time,extra={})=>({key:room+'|guard|dom|观众|3|1|'+Math.floor(time/5000),room,sceneId,time,uid:'',user:'观众',kind:'guard',text:'舰长',guardLevel:3,quantity:1,unit:'月',price:null,priceExact:false,source:'dom',...extra});
const rows=a=>a.rows("SELECT payload FROM records WHERE kind='guard' ORDER BY key").map(dataOf);
const count=(a,table)=>a.one('SELECT COUNT(*) n FROM '+table).n;
const stats=a=>new Queries(a).stats(new URLSearchParams({room,summary:'1'})).records;
const perms=items=>items.length<2?[items]:items.flatMap((x,i)=>perms(items.filter((_,j)=>i!==j)).map(p=>[x,...p]));
function memory(t){const a=new Archive(':memory:');t.after(()=>a.close());return a;}
function rawInsert(a,row){a.run('INSERT INTO records VALUES (?,?,?,?,?,?,?,?,?,?,?)',row.key,row.room,row.sceneId,row.time,row.uid,row.user,row.text,row.kind,row.price,row.guardLevel,JSON.stringify(row));}
test('164 actual WS parser: three commands, all permutations, no order or any one order, 10s time difference, all guard levels',()=>{
 const parser=createEventParser(()=>false);
 for(const level of [1,2,3])for(const orderIndex of [-1,0,1,2]){
  const packets=commands.map((cmd,i)=>{
   const time=now+i*5000,id=orderIndex===i?'order164':'';
   const legacy={uid:'321',username:'观众',guard_level:level,price:i===0?198000:138000,num:1,start_time:time/1000,order_id:id};
   const data=cmd==='USER_TOAST_MSG_V2'?{sender_uinfo:{uid:'321',base:{name:'观众'},wealth:{level:25},medal:{name:'粉丝牌',level:18}},guard_info:{guard_level:level,start_time:time/1000},pay_info:{price:138000,num:1,order_id:id}}:legacy;
   return parser.extractRecord(room,{cmd,data});
  });
  for(const sequence of perms(packets)){
   const a=new Archive(':memory:');
   try{
    for(const r of sequence)assert.deepEqual(a.push({records:[r]}).rejected,[]);
    // Retry every source in reverse, including keys which were promoted.
    for(const r of sequence.slice().reverse())a.push({records:[r]});
    assert.equal(rows(a).length,1,JSON.stringify(sequence.map(r=>r.guardCommand)));
    const [r]=rows(a);
    assert.deepEqual(r.guardCommands,commands);assert.equal(r.price,138);assert.equal(r.priceExact,true);assert.equal(r.guardLevel,level);
    assert.equal(r.orderId,orderIndex<0?'':'order164');
    if(orderIndex>=0)assert.equal(r.key,room+'|guard|order|order164');
    assert.equal(stats(a).guardYuan,138);assert.equal(stats(a).guards,1);
    assert.equal(r.wealthLevel,25);assert.equal(r.medalName,'粉丝牌');
   }finally{a.close();}
  }
 }
});
test('164 DOM and missing UID normalized names in all arrival orders; aliases replay idempotently',()=>{
 const events=[dom(now,{user:'  Ａlice  '}),guard('GUARD_BUY',now+1000,{user:'Alice'}),guard('USER_TOAST_MSG',now+6000,{user:'ALICE'}),order(guard('USER_TOAST_MSG_V2',now+10000,{user:'Alice'}),'dom-order')];
 for(const sequence of perms(events)){
  const a=new Archive(':memory:');
  try{for(const r of sequence)a.push({records:[r]});
   a.push({records:events});assert.equal(rows(a).length,1);
   const [r]=rows(a);assert.equal(r.uid,'321');assert.equal(r.orderId,'dom-order');assert.equal(r.price,138);assert.deepEqual(r.guardCommands,[...commands,'DOM']);
   assert.equal(count(a,'guard_aliases'),3);
  }finally{a.close();}
 }
});
test('164 distinct order IDs, same command, exact-price mismatch, masked names, quantity and 15s boundary remain independent',()=>{
 const pairs=[
  [order(guard(commands[2],now),'A'),order(guard(commands[2],now+1000),'B')],
  [guard(commands[2],now),guard(commands[2],now+1000)],
  [guard(commands[1],now),guard(commands[2],now+1000,{price:168})],
  [guard(commands[1],now,{uid:'',user:'A**e'}),guard(commands[2],now+1000,{uid:'',user:'A**e'})],
  [guard(commands[1],now),guard(commands[2],now+1000,{uid:'999'})],
  [guard(commands[1],now),guard(commands[2],now+1000,{quantity:2})],
  [guard(commands[1],now),guard(commands[2],now+15001)]
 ];
 for(const pair of pairs)for(const sequence of perms(pair)){
  const a=new Archive(':memory:');try{a.push({records:sequence});assert.equal(rows(a).length,2,JSON.stringify(pair));}finally{a.close();}
 }
 const a=new Archive(':memory:');
 try{
  a.push({records:[guard(commands[1],now),guard(commands[2],now+15000)]});assert.equal(rows(a).length,1);
  // A third packet is ambiguous between two real orders. Preserve all until identity is certain.
  a.push({records:[order(guard(commands[2],now+60000),'1'),order(guard(commands[2],now+61000),'2'),guard(commands[0],now+60500)]});
  assert.equal(rows(a).length,4);
 }finally{a.close();}
});
test('164 one-time historical migration, accurate revenue, no user tombstones and old alias replay after reopen',async t=>{
 const dir=fs.mkdtempSync(join(os.tmpdir(),'toolbox164-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const file=join(dir,'archive.sqlite'),legacy=[guard(commands[0],now-10000),guard(commands[1],now-5000),order(guard(commands[2],now),'migrated')];
 let a=new Archive(file);
 try{
  a.push({scenes:[scene]});
  a.run("DELETE FROM metadata WHERE key='guard-dedup-164'");
  for(const r of legacy)rawInsert(a,r);
  rawInsert(a,order(guard(commands[2],now+1000),'distinct'));
  assert.equal(rows(a).length,4);assert.equal(stats(a).guardYuan,612);
 }finally{a.close();}
 a=new Archive(file);
 try{
  assert.equal(rows(a).length,2);assert.equal(stats(a).guardYuan,276);
  assert.equal(a.one("SELECT value FROM metadata WHERE key='guard-dedup-164'").value,'1');
  assert.equal(count(a,'deletions'),0);assert.equal(count(a,'guard_aliases'),2);
 }finally{a.close();}
 a=new Archive(file);
 try{
  assert.deepEqual(a.push({records:legacy}).rejected,[]);assert.equal(rows(a).length,2);assert.equal(stats(a).guardYuan,276);
  assert.equal(count(a,'guard_aliases'),2);assert.equal(count(a,'deletions'),0);
 }finally{a.close();}
 const app=createApp({directory:dir,bilibili:{initialize:async()=>{},status:()=>({})}});
 try{
  const base=await app.start(0);
  const result=await fetch(base+'/api/sync/push',{method:'POST',headers:{'X-Toolbox-Token':app.token,'Content-Type':'application/json'},body:JSON.stringify({client:'scriptcat',records:legacy})});
  assert.equal(result.status,200);assert.deepEqual((await result.json()).rejected,[]);
  assert.equal(rows(app.archive).length,2);assert.equal(stats(app.archive).guardYuan,276);
 }finally{app.close();}
});
test('164 user deletion resolves guard alias, exports all source keys and blocks all known replays',t=>{
 const a=memory(t),events=[guard(commands[0],now),guard(commands[1],now+1000),order(guard(commands[2],now+2000),'delete-me')];
 a.push({records:events});
 const spec={scope:'record',room,targetKey:events[0].key},p=a.previewDeletion(spec);
 assert.equal(p.targetKey,events[2].key);assert.equal(p.counts.guards,1);
 a.deleteHistory(spec,p.counts);assert.equal(rows(a).length,0);
 const keys=a.pull(0).deletions[0].targetKeys;
 for(const r of events)assert.ok(keys.includes(r.key));
 assert.deepEqual(a.push({records:events}).rejected,[]);assert.equal(rows(a).length,0);
});
test('164 short/long room mapping retains old guard aliases after canonicalization',t=>{
 const a=memory(t),from=r=>({...r,room:alias,key:alias+r.key.slice(room.length),sceneId:'unassigned'});
 const original=[guard(commands[0],now),guard(commands[1],now+1000),order(guard(commands[2],now+2000),'short')].map(from);
 a.push({records:original});assert.equal(rows(a).length,1);
 a.watch({entered:alias,room,uid:'666',anchorName:'主播'});
 assert.equal(rows(a).length,1);assert.equal(rows(a)[0].room,room);
 a.push({records:original});
 assert.equal(rows(a).length,1);assert.equal(rows(a)[0].price,138);
});
test('164 anchor history DELETE: room, UID, all, invalid input, token and LAN permissions, archive isolation',async t=>{
 const directory=fs.mkdtempSync(join(os.tmpdir(),'toolbox164-api-'));
 const app=createApp({directory,bilibili:{initialize:async()=>{},status:()=>({})}});
 t.after(()=>{app.close();fs.rmSync(directory,{recursive:true,force:true});});
 const base=await app.start(0),a=app.archive;
 a.watch({entered:alias,room,uid:'888',anchorName:'主播'},false);
 a.remember({room:'777',uid:'999',anchorName:'另一主播'});a.remember({uid:'111',anchorName:'无房间'});
 a.push({scenes:[scene],chats:[{key:room+':dmid:a',id:'a',room,sceneId,time:now,user:'观众',uid:'321',text:'hi'}],records:[guard(commands[1],now)]});
 const before=a.watched();
 const request=async(path,method,body,auth=true)=>{
  const r=await fetch(base+path,{method,headers:{'Content-Type':'application/json',...(auth?{'X-Toolbox-Token':app.token}:{})},...(body?{body:JSON.stringify(body)}:{})});
  return {status:r.status,data:await r.json()};
 };
 const del=(body,auth=true)=>request('/api/anchor-history','DELETE',body,auth);
 assert.equal((await del({mode:'all'},false)).status,401);
 assert.equal((await del({mode:'wrong'})).status,400);
 assert.equal((await del({mode:'room',value:'invalid'})).status,400);
 const listen=http.Server.prototype.listen;
 const patch=t.mock.method(http.Server.prototype,'listen',function(port,host,cb){return listen.call(this,port,host==='0.0.0.0'?'127.0.0.1':host,cb)});
 const net=await request('/api/network','POST',{enabled:true});patch.mock.restore();assert.equal(net.status,200);
 const address=new URL(net.data.addresses[0]);
 const remote=await new Promise((resolve,reject)=>{const req=http.request({hostname:'127.0.0.1',port:address.port,path:'/api/anchor-history',method:'DELETE',headers:{Host:address.host,'X-Toolbox-Token':app.token,'Content-Type':'application/json','Content-Length':Buffer.byteLength(JSON.stringify({mode:'all'}))}},r=>{r.resume();r.on('end',()=>resolve(r.statusCode))});req.on('error',reject);req.end(JSON.stringify({mode:'all'}));});
 assert.equal(remote,403);assert.equal(a.history().length,3);
 let result=await del({mode:'room',value:alias});assert.equal(result.status,200);assert.ok(!result.data.anchorHistory.some(r=>r.room===room));assert.equal(result.data.anchorHistory.length,2);
 result=await del({mode:'uid',value:'999'});assert.equal(result.status,200);assert.equal(result.data.anchorHistory.find(r=>r.room==='777').uid,'');
 result=await del({mode:'uid',value:'111'});assert.equal(result.status,200);assert.equal(result.data.anchorHistory.length,1);
 a.remember({uid:'222',anchorName:'other'});
 result=await del({mode:'all'});assert.equal(result.status,200);assert.deepEqual(result.data.anchorHistory,[]);
 assert.deepEqual(a.watched(),before);assert.equal(count(a,'scenes'),1);assert.equal(count(a,'chats'),1);assert.equal(count(a,'records'),1);
 assert.deepEqual((await request('/api/bootstrap','GET')).data.anchorHistory,[]);
});
test('164 generated browser uses same exact-price/source/order grouping logic',()=>{
 const script=fs.readFileSync(join(__dirname,'../bilibili-live-toolbox.user.js'),'utf8');
 const helper=script.slice(script.indexOf('    const GuardMerge = (() => {'),script.indexOf('    const LocalSyncModule = (() => {'));
 const reconcile=script.slice(script.indexOf('        function reconcileRoomRecords(rawList)'),script.indexOf('        function cleanAndDedupeRoomRecords(rawList)'));
 const ctx={};vm.createContext(ctx);vm.runInContext(helper+'\n'+reconcile+'\nthis.reconcile=reconcileRoomRecords;',ctx);
 const events=[dom(now),guard(commands[0],now+1000),guard(commands[1],now+4000),order(guard(commands[2],now+9000),'browser')];
 const result=ctx.reconcile(events);assert.equal(result.length,1);assert.equal(result[0].price,138);assert.equal(result[0].orderId,'browser');
 assert.equal(ctx.reconcile([guard(commands[2],now),guard(commands[2],now+1000)]).length,2);
 assert.equal(ctx.reconcile([order(guard(commands[2],now),'A'),order(guard(commands[2],now+1000),'B')]).length,2);
});
test('164 history dropdown row delete keeps open, does not submit, clear-all confirmation and LAN read-only',async()=>{
 const source=fs.readFileSync(join(__dirname,'../web/app.mjs'),'utf8');
 const fn=source.slice(source.indexOf('function suggestions('),source.indexOf("suggestions($('room-form')"));
 class Elem{
  constructor(tag,props={},children=[]){this.tag=tag;this.props=props;this.children=children.filter(Boolean);this.handlers={};this.hidden=!!props.hidden;this.value='';this.style={};}
  addEventListener(name,fn){this.handlers[name]=fn;}
  before(node){this.wrapper=node;}
  append(...children){this.children.push(...children);}
  replaceChildren(...children){this.children=children;}
  contains(n){return n===this||this.children.some(c=>c instanceof Elem&&c.contains(n));}
  querySelector(){return null;}
  querySelectorAll(){return this.children.flatMap(c=>c instanceof Elem?[...(c.props.class==='history-remove'||c.props.class==='history-clear'?[c]:[]),...c.querySelectorAll()]:[]);}
 }
 const mk=()=>[{room:'123',uid:'456',anchorName:'A'},{room:'789',uid:'567',anchorName:'B'}];
 const input=new Elem('input'),form=new Elem('form');let submit=0,confirmed=false;form.requestSubmit=()=>submit++;
 const body=new Elem('body'),calls=[],state={local:true,anchorHistory:mk()};
 const ctx={state,node:(tag,props,...children)=>new Elem(tag,props,children),positionSuggestions(){},document:{body,activeElement:input,addEventListener(){}},window:{addEventListener(){}},setTimeout,confirm:()=>confirmed,fail:e=>{throw e},api:async(path,opts)=>{calls.push([path,opts]);return {anchorHistory:opts.body.mode==='all'?[]:state.anchorHistory.filter(x=>x[opts.body.mode]!==opts.body.value)};}};
 vm.createContext(ctx);vm.runInContext(fn+'\nthis.suggestions=suggestions;',ctx);
 ctx.suggestions(form,input,()=> 'room');const menu=body.children[0];input.handlers.focus();
 assert.equal(menu.children.length,3);assert.equal(menu.hidden,false);
 const x=menu.children[0].children[1];assert.equal(x.props['aria-label'],'删除此条记录');assert.equal(x.props.title,'从输入历史中移除');
 let stopped=0,prevented=0;const event={stopPropagation(){stopped++},preventDefault(){prevented++}};
 x.handlers.pointerdown(event);x.props.onClick(event);await new Promise(r=>setImmediate(r));
 assert.equal(stopped,2);assert.equal(prevented,2);assert.equal(submit,0);assert.equal(menu.hidden,false);
 assert.equal(calls[0][0],'/api/anchor-history');assert.equal(calls[0][1].method,'DELETE');assert.equal(calls[0][1].body.mode,'room');assert.equal(calls[0][1].body.value,'123');
 assert.equal(menu.children[0].children[0].children[0],'789（B）');
 menu.children.at(-1).props.onClick(event);await new Promise(r=>setImmediate(r));assert.equal(calls.length,1);
 confirmed=true;menu.children.at(-1).props.onClick(event);await new Promise(r=>setImmediate(r));assert.equal(calls.length,2);assert.equal(menu.hidden,true);
 state.anchorHistory=mk();state.local=false;input.handlers.focus();assert.equal(menu.children.length,2);assert.equal(menu.children[0].children.length,1);
});
