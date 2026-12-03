'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),{join}=require('node:path'),os=require('node:os'),http=require('node:http'),vm=require('node:vm');
const {Writable}=require('node:stream');
const {Archive}=require('../server/db.cjs'),{Queries}=require('../server/query.cjs'),{createApp}=require('../server/main.cjs'),{Bilibili}=require('../server/bilibili.cjs');
const {cleanName,normalize,emojiKey}=require('../server/emojis.cjs');
const room='10000001',alias='12345',now=Date.now(),start=now-100000,sceneId=room+':'+start;
const scene=(endedAt=now-1000)=>({id:sceneId,room,title:'test scene',anchorName:'test anchor',startedAt:start,lastLiveAt:now-2000,endedAt,coverage:[[start,now-2000]]});
const chat=(id,extra={})=>({key:room+':dmid:'+id,id,room,sceneId,time:now-5000,uid:'123',user:'viewer',text:'chat '+id,...extra});
const record=(kind,id,price,extra={})=>({key:room+'|'+kind+'|'+id,room,sceneId,time:now-4000,kind,price,uid:'123',user:'viewer',text:kind+'-'+id,...extra});
const p=values=>new URLSearchParams(values);
const n=(a,table)=>a.one('SELECT count(*) n FROM '+table).n;
function temp(){return fs.mkdtempSync(join(os.tmpdir(),'toolbox163-'))}
function memory(t){const a=new Archive(':memory:');t.after(()=>a.close());return a}
function removeFixture(t,a,spec,backup=null){const plan=a.previewDeletion(spec);return a.deleteHistory({...spec,cutoffTime:plan.cutoffTime},plan.counts,backup)}
async function appFixture(t){
 const directory=temp(),app=createApp({directory,bilibili:{initialize:async()=>{},status:()=>({})}});
 t.after(()=>{app.close();fs.rmSync(directory,{recursive:true,force:true})});
 const base=await app.start(0);
 const request=async(path,body,header=true)=>{
  const res=await fetch(base+path,{method:body===undefined?'GET':'POST',headers:{'Content-Type':'application/json',...(header?{'X-Toolbox-Token':app.token}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});
  return {status:res.status,data:await res.json()};
 };
 return {directory,app,base,request};
}
const preview=(request,spec)=>request('/api/history/delete/preview',spec);
const confirm=(request,plan,backup)=>request('/api/history/delete/confirm',{previewToken:plan.previewToken,confirm:true,backup});
test('163 deletion API exact counts, authorization including LAN, backup and physical delete',async t=>{
 const {app,request,base}=await appFixture(t),a=app.archive;
 a.push({scenes:[scene()],chats:[chat('a'),chat('b')],records:[record('gift','g',10),record('guard','u',198),record('sc','s',30)]});
 const spec={room,scope:'scene',sceneId,kind:'all'};
 assert.equal((await request('/api/history/delete/preview',spec,false)).status,401);
 assert.equal((await request('/api/history/delete/confirm',{confirm:true,backup:false})).status,409);
 // The restricted build host disallows wildcard listening. Keep the real
 // LAN request handler/authorization but bind its test socket to loopback.
 const listen=http.Server.prototype.listen;
 const patch=t.mock.method(http.Server.prototype,'listen',function(port,host,cb){return listen.call(this,port,host==='0.0.0.0'?'127.0.0.1':host,cb)});
 const net=await request('/api/network',{enabled:true});patch.mock.restore();assert.equal(net.status,200);
 // Use actual LAN listener with its valid Host header, even where outbound adapter access is restricted.
 const address=net.data.addresses[0];
 assert.ok(address,'LAN adapter available');
 const peer=new URL(address);
 const remote=(path,body)=>new Promise((resolve,reject)=>{
  const req=http.request({hostname:'127.0.0.1',port:peer.port,path,method:'POST',headers:{Host:peer.host,'X-Toolbox-Token':app.token,'Content-Type':'application/json'}},res=>{res.resume();res.on('end',()=>resolve(res.statusCode))});req.on('error',reject);req.end(JSON.stringify(body));
 });
 assert.equal(await remote('/api/history/delete/preview',spec),403);
 assert.equal(await remote('/api/history/delete/confirm',{}),403);
 assert.equal(await remote('/api/sync/push',{deletions:[{id:'remote-test',...spec}]}),403);
 const pp=await preview(request,spec);assert.equal(pp.status,200);assert.deepEqual(pp.data.counts,{chats:2,gifts:1,guards:1,sc:1,scenes:1});
 const result=await confirm(request,pp.data,true);assert.equal(result.status,200);
 const b=JSON.parse(fs.readFileSync(result.data.backupPath,'utf8'));assert.equal(b.scenes.length,1);assert.equal(b.chats.length,2);assert.equal(b.records.length,3);
 const downloaded=await request('/api/history/backup?file='+encodeURIComponent(result.data.backupPath.split(/[\\/]/).at(-1)));
 assert.equal(downloaded.status,200);assert.deepEqual(downloaded.data,b);
 assert.equal((await request('/api/history/backup?file=../sync-token')).status,400);
 assert.equal(n(a,'chats')+n(a,'records')+n(a,'scenes'),0);
 assert.equal((await confirm(request,pp.data,false)).status,409);
 const replay=await request('/api/sync/push',{scenes:[scene()],chats:[chat('a')],records:[record('gift','g',10)]});
 assert.deepEqual(replay.data.rejected,[]);assert.equal(n(a,'chats')+n(a,'records')+n(a,'scenes'),0);
 const mine=await request('/api/sync/pull?since=0');assert.ok(mine.data.deletions.some(d=>d.scope==='scene'&&d.kind==='all'));assert.ok(mine.data.deletions.some(d=>d.targetKeys.includes(chat('a').key)));
});
test('163 backup failure and stale preview leave archive, aliases, revision intact',async t=>{
 const {app,request,directory}=await appFixture(t),a=app.archive;
 a.push({scenes:[scene()],chats:[chat('a')]});
 const spec={scope:'chat',room,targetKey:chat('a').key};
 const pp=(await preview(request,spec)).data, rev=a.change, dv=a.dataVersion;
 fs.writeFileSync(join(directory,'backups'),'not a directory');
 assert.equal((await confirm(request,pp,true)).status,500);
 assert.equal(n(a,'chats'),1);assert.equal(n(a,'deletions'),0);assert.equal(a.change,rev);assert.equal(a.dataVersion,dv);
 fs.unlinkSync(join(directory,'backups'));
 assert.equal((await confirm(request,pp,true)).status,200);assert.equal(n(a,'chats'),0);
 a.push({chats:[chat('b')]});
 const bulk=(await preview(request,{scope:'scene',room,sceneId,kind:'chat'})).data;
 a.push({chats:[chat('c')]}); // ended scene uses an all-time cutoff
 assert.equal((await confirm(request,bulk,false)).status,409);assert.equal(n(a,'chats'),2);
});
test('163 single local/dmid alias, unknown DOM fallback, late room alias and durable reopen',async t=>{
 const directory=temp();t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
 const file=join(directory,'archive.sqlite');let a=new Archive(file);
 const d=chat('original'),l={...d,key:room+':local:original',id:'',time:d.time+100};
 try{
  a.push({chats:[l,d]});assert.equal(n(a,'chats'),1);assert.equal(n(a,'chat_aliases'),1);
  const preview=a.previewDeletion({scope:'chat',room,targetKey:l.key});
  assert.equal(preview.targetKey,d.key);assert.equal(preview.counts.chats,1);
  a.deleteHistory({scope:'chat',room,targetKey:l.key},preview.counts);
  assert.equal(n(a,'chat_aliases'),0);assert.equal(n(a,'chats'),0);
  a.atomic(()=>a.addAlias(alias,room));
  const wire=a.pull(0).deletions.find(t=>t.scope==='chat');
  assert.ok(wire.aliases.includes(alias));assert.ok(wire.targetKeys.includes(l.key));
 }finally{a.close();}
 a=new Archive(file);
 try{
  const res=a.push({chats:[d,l,{...l,key:alias+':local:original',room:alias,sceneId:alias+':'+start},{...l,key:room+':local:unknown',time:d.time+2500}]});
  assert.deepEqual(res.rejected,[]);assert.equal(n(a,'chats'),0);
  a.push({chats:[chat('genuinely-different',{text:d.text,time:d.time})]});assert.equal(n(a,'chats'),1);
 }finally{a.close()}
});
test('163 active typed cutoff, all categories, unassigned and full live deletion guard',async t=>{
 const a=memory(t);a.push({scenes:[scene(0)],chats:[chat('old')],records:[record('gift','g',10),record('guard','u',198),record('sc','s',30)]});
 assert.throws(()=>a.previewDeletion({scope:'scene',room,sceneId,kind:'all'}),{status:409});
 const spec=kind=>({scope:'scene',room,sceneId,kind});
 const cut=removeFixture(t,a,spec('chat')).cutoffTime;
 const old=chat('old2',{time:cut}),fresh=chat('new',{time:cut+1});
 assert.deepEqual(a.push({chats:[chat('old'),old,fresh]}).rejected,[]);
 assert.equal(n(a,'chats'),1);assert.equal(n(a,'records'),3);assert.equal(n(a,'scenes'),1);
 const giftClear=removeFixture(t,a,spec('gifts'));assert.equal(giftClear.counts.gifts,1);assert.equal(giftClear.counts.guards,1);
 assert.equal(n(a,'records'),1);
 assert.equal(removeFixture(t,a,spec('sc')).counts.sc,1);assert.equal(n(a,'records'),0);
 assert.equal(n(a,'scenes'),1);assert.equal(n(a,'chats'),1);
 const ur='67890';a.push({chats:[{...chat('pending'),room:ur,key:ur+':dmid:pending',sceneId:'unassigned',time:Date.now()+30000}]});
 const u=removeFixture(t,a,{room:ur,scope:'scene',sceneId:'unassigned',kind:'all'});assert.equal(u.counts.chats,1);
 assert.equal(n(a,'chats'),1);
});
test('163 independent revenues and gift/guard amount filters export; latest uses both tables',async t=>{
 const a=memory(t),q=new Queries(a);
 a.push({scenes:[scene()],records:[record('gift','ten',10),record('gift','twenty',20),record('gift','free',null),record('guard','captain',198),record('guard','admiral',1998),record('sc','message',30)]});
 const s=q.stats(p({room,scene:sceneId}));
 assert.equal(s.total,0);assert.equal(s.latest,now-4000);
 const r=s.records;
 assert.deepEqual([r.gifts,r.guards,r.sc,r.giftYuan,r.guardYuan,r.scYuan,r.totalYuan],[3,2,1,30,2196,30,2256]);
 for(const [kind,min,label] of [['gift',15,'gift-twenty'],['guard',1000,'guard-admiral']]){
  const params=p({room,scene:sceneId,kind,min});assert.deepEqual(q.page('records',params).items.map(x=>x.text),[label]);
  let csv='';await q.export('records',params,new Writable({write(c,e,cb){csv+=c.toString();cb()}}));assert.ok(csv.includes(label));assert.equal(csv.trim().split('\r\n').length,2);
 }
 a.push({chats:[chat('guard',{guardLevel:3,time:now+1})]});assert.equal(q.stats(p({room,summary:1})).latest,now+1);
});
test('163 collection display normalization preserves identity and historical data',async t=>{
 for(const [raw,name] of [['示例收藏集表情包_盯','盯'],['[2233娘_大笑]','大笑'],['[UPOWER_1000000001_OAO]','OAO'],...['o_o','T_T','>_<','O_O','Q_Q','-_-','^_^','x_x','=_=','._.'].map(x=>[x,x])])assert.equal(cleanName(raw),name);
 const a=memory(t),q=new Queries(a);const es=[{name:'示例收藏集表情包_盯',image:'https://i0.hdslb.com/a.png@100w'},{name:'示例收藏集B_盯',image:'http://i1.hdslb.com/b.png'}];
 a.push({chats:es.map((e,i)=>chat(String(i),{emojis:[e],text:'['+e.name+']'}))});
 const rank=q.ranks(p({room})).emojiRank;assert.equal(rank.length,2);assert.deepEqual(rank.map(x=>x.name),['盯','盯']);
 assert.notEqual(rank[0].key,rank[1].key);assert.deepEqual(new Set(rank.map(x=>x.fullName)),new Set(es.map(e=>e.name)));
 assert.equal(q.page('chats',p({room})).items[0].emojis[0].name,'盯');
 let csv='';await q.export('chats',p({rank:'e:'+emojiKey(es[0])}),new Writable({write(c,e,cb){csv+=c.toString();cb()}}));assert.equal(csv.trim().split('\r\n').length,2);assert.ok(csv.includes('"盯"'));
});
test('163 guard response variants and MedalWall viewer identity',async t=>{
 const d=temp();t.after(()=>fs.rmSync(d,{recursive:true,force:true}));
 const b=new Bilibili(d);b.cookies={SESSDATA:'mock',DedeUserID:'555'};b.account={uid:'999'};
 b.data=async raw=>{const u=new URL(raw);
  if(u.pathname.endsWith('getInfoByUser'))return {info:{guard_level:2},medal:{curr_weared:{target_id:'888',level:30}}};
  assert.equal(u.searchParams.get('target_id'),'999');
  return {list:[{medal_info:{target_id:'888',level:40,guard_level:1}},{medal_info:{target_id:'777',level:19,guard_level:2}}]};
 };
 assert.deepEqual(await b.guardInfo('777',room),{privilegeType:2,medalLevel:19});
});
test('163 history suggestions portal clamps to viewport and avoids glass stacking/overflow',()=>{
 const root=join(__dirname,'..'),web=fs.readFileSync(join(root,'web/app.mjs'),'utf8'),css=fs.readFileSync(join(root,'web/style.css'),'utf8');
 assert.match(web,/document\.body\.append\(menu\)/);assert.match(css,/\.history-suggestions\{position:fixed;z-index:200;max-height:280px;overflow:auto/);
 const start=web.indexOf('function positionSuggestions('),end=web.indexOf('function suggestions(',start);
 const ctx={window:{innerWidth:1000,innerHeight:800}};vm.createContext(ctx);vm.runInContext(web.slice(start,end)+'\nthis.position=positionSuggestions',ctx);
 const menu={hidden:false,style:{},scrollHeight:600};
 ctx.position({getBoundingClientRect:()=>({left:50,right:250,top:100,bottom:130,width:200})},menu);
 assert.equal(menu.style.top,'134px');assert.equal(menu.style.width,'220px');assert.equal(menu.style.maxHeight,'280px');
 ctx.position({getBoundingClientRect:()=>({left:900,right:1000,top:740,bottom:770,width:100})},menu);
 assert.equal(menu.style.top,'456px');assert.equal(menu.style.left,'772px');
 ctx.position({getBoundingClientRect:()=>({left:10,right:50,top:-120,bottom:-90,width:40})},menu);assert.equal(menu.hidden,true);
});

const {readFileSync,mkdtempSync,rmSync}=fs;
const {tmpdir}=os;
const {IDBFactory,IDBKeyRange}=require('fake-indexeddb');
const {CONFIG_SCHEMA}=require('../server/original-config.cjs');
function req(request){return new Promise((resolve,reject)=>{request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});}
function done(tx){return new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);});}

test('163 real generated bridge: desktop deletion, offline outbox, replay/migrate, reverse gift and SC deletion',async t=>{
    const directory=mkdtempSync(join(tmpdir(),'toolbox-bridge-'));
    const app=createApp({directory,bilibili:{initialize:async()=>{},status:()=>({})}});
    const base=await app.start(0), port=Number(new URL(base).port);
    t.after(()=>{app.close();rmSync(directory,{recursive:true,force:true});});
    const indexedDB=new IDBFactory();
    const old=indexedDB.open('bili-toolbox-live-records',2);
    old.onupgradeneeded=()=>{
        const db=old.result;
        const records=db.createObjectStore('records',{keyPath:'key'});
        records.createIndex('roomTime',['room','time','key']);
        records.createIndex('roomKindTime',['room','kind','time','key']);
        records.createIndex('sceneTime',['room','sceneId','time','key']);
        records.createIndex('sceneKindTime',['room','sceneId','kind','time','key']);
        db.createObjectStore('chats',{keyPath:'key'}).createIndex('sceneTime',['room','sceneId','time','key']);
        db.createObjectStore('scenes',{keyPath:'id'}).createIndex('roomStart',['room','startedAt']);
    };
    const room='20001', time=Date.now()-2000, id=room+':'+(time-10000);
    const ch={room,key:room+':local:old',id:'',sceneId:id,time,user:'viewer',uid:'1',text:'old',emojis:[]};
    const dmid={...ch,key:room+':dmid:old',id:'old'};
    const gifts=[{room,key:room+'|gift|g',kind:'gift',sceneId:id,time,user:'viewer',uid:'1',text:'gift',price:10},{room,key:room+'|guard|u',kind:'guard',sceneId:id,time,user:'viewer',uid:'1',text:'guard',price:198}];
    const sc={room,key:room+'|sc|old',kind:'sc',sceneId:id,time,user:'viewer',uid:'1',text:'SC',price:30};
    let db=await req(old);
    const initial=db.transaction(['scenes','chats','records'],'readwrite');
    initial.objectStore('scenes').put({id,room,startedAt:time-10000,lastLiveAt:time,title:'archive',coverage:[[time-10000,time]]});
    initial.objectStore('chats').put(ch);
    for(const r of [...gifts,sc])initial.objectStore('records').put(r);
    await done(initial);db.close();
    const values=new Map([['toolbox.desktopPairing',{port,token:app.token}]]);
    const watchers=new Map();
    function gmGet(key,def){return values.has(key)?values.get(key):def;}
    function gmSet(key,value){const old=values.get(key);values.set(key,value);for(const f of watchers.get(key)||[]) queueMicrotask(()=>f(key,old,value,false));}
    let offline=false;
    const source=readFileSync(join(__dirname,'..','bilibili-live-toolbox.user.js'),'utf8');
    let body=source.slice(source.indexOf('    const LocalSyncModule = (() => {'),source.indexOf('    const ChatStatsModule = (() => {'));
    body=body.replace('return { enqueue, success, attach, card, outbox, tombstones, rememberDanmu, matchDanmu, guard, isBlocked, rememberTombstones, matchesDeletion, queueDeletion, notifyDeleted };','return { enqueue, success, attach, card, outbox, tombstones, rememberDanmu, matchDanmu, guard, isBlocked, rememberTombstones, matchesDeletion, queueDeletion, notifyDeleted, tick, migrate };')
        .replace('return { applyDeletions, open, read, prefixRange, state, activate, check, signal, updateMeta, sceneFor, listScenes,','return { saveScene, adoptPending, applyDeletions, open, read, prefixRange, state, activate, check, signal, updateMeta, sceneFor, listScenes,');
    function harness(){
        watchers.clear();
        const ctx={indexedDB,IDBKeyRange,crypto:globalThis.crypto,CONFIG_SCHEMA,gmGet,gmSet,
            gmWatch:(key,fn)=>{if(!watchers.has(key))watchers.set(key,[]);watchers.get(key).push(fn);},
            Config:{get:key=>gmGet(CONFIG_SCHEMA[key].key,CONFIG_SCHEMA[key].default),set:(key,val)=>gmSet(CONFIG_SCHEMA[key].key,val)},
            sanitizeConfigValue:(_key,val)=>val,IS_LIVE_HOST:true,isLiveRoomHostFrame:()=>true,window:{addEventListener(){}},document:{addEventListener(){}},navigator:{},
            queueMicrotask,setTimeout:()=>1,clearTimeout(){},notifyUI(){},console,LOG_PREFIX:'test',
            GM_xmlhttpRequest(opts){
                if(offline){queueMicrotask(opts.onerror);return;}
                fetch(opts.url,{method:opts.method,headers:opts.headers,body:opts.data}).then(async response=>opts.onload({status:response.status,responseText:await response.text()})).catch(opts.onerror);
            }
        };
        vm.createContext(ctx);
        vm.runInContext(body+'\nthis.bridge=LocalSyncModule;this.archive=LiveArchive;',ctx);
        const recordPart=source.slice(source.indexOf('        function recordKindRange('),source.indexOf('        async function decompress(',source.indexOf('        function recordKindRange(')));
        vm.runInContext('const openDatabase=()=>LiveArchive.open(), reconcileRoomRecords=x=>x, refresh=()=>{},channel=null;'+recordPart+'\nthis.manage=manageRoomRecords;',ctx);
        ctx.bridge.attach();
        return ctx;
    }
    let first=harness();
    db=await first.archive.open();assert.equal(db.version,4);
    const items=table=>req(db.transaction(table).objectStore(table).getAll());
    await first.bridge.migrate();assert.equal(n(app.archive,'chats'),1);assert.equal(n(app.archive,'records'),3);
    app.archive.push({chats:[dmid]});assert.equal(n(app.archive,'chat_aliases'),1);
    offline=true;
    const queue=db.transaction('desktopOutbox','readwrite');queue.objectStore('desktopOutbox').put({table:'chats',key:ch.key,stamp:Date.now(),nonce:'old',row:ch});await done(queue);
    const spec={scope:'chat',room,targetKey:dmid.key};
    app.archive.deleteHistory(spec,app.archive.previewDeletion(spec).counts);
    assert.equal(n(app.archive,'chats'),0);assert.equal((await items('chats')).length,1);
    await first.bridge.tick();assert.equal((await items('desktopOutbox')).length,1);
    db.close();offline=false;
    const second=harness();db=await second.archive.open();await second.bridge.tick();
    assert.equal((await items('chats')).length,0);assert.equal((await items('desktopOutbox')).length,0);
    assert.ok((await items('desktopDeletions')).length);
    second.archive.archiveChat(room,{archiveKey:ch.key,id:'',time,user:'viewer',uid:'1',text:'old',emojis:[]},id);
    await second.archive.flushChats();assert.equal((await items('chats')).length,0);
    await second.bridge.migrate();assert.equal(n(app.archive,'chats'),0);
    // Actual ScriptCat clear path while offline, including durable outbox.
    offline=true;
    const gp=await second.manage(room,id,['gift','guard']);assert.equal(gp.count,2);
    assert.equal((await second.manage(room,id,['gift','guard'],gp)).deleted,true);
    assert.equal((await items('records')).length,1);
    const sp=await second.manage(room,id,['sc']);assert.equal(sp.count,1);
    assert.equal((await second.manage(room,id,['sc'],sp)).deleted,true);
    assert.equal((await items('records')).length,0);assert.equal(n(app.archive,'records'),3);
    assert.equal((await items('desktopOutbox')).filter(x=>x.table==='deletions').length,2);
    db.close();offline=false;
    const third=harness();db=await third.archive.open();
    await third.bridge.tick();assert.equal(n(app.archive,'records'),0);
    assert.equal((await items('desktopOutbox')).length,0);
    await third.bridge.migrate();assert.equal(n(app.archive,'records'),0);
    const replay=app.archive.push({records:[...gifts,sc]});assert.deepEqual(replay.rejected,[]);assert.equal(n(app.archive,'records'),0);
    db.close();
});
test('163 tombstone pagination and record single-delete cannot be replayed',t=>{
 const a=memory(t);
 const many=Array.from({length:255},(_,i)=>record('sc','page-'+i,i));
 a.push({scenes:[scene()],records:many});
 for(const row of many)removeFixture(t,a,{scope:'record',room,targetKey:row.key});
 a.push({settings:[{key:'themeMode',value:'dark',author:'desktop',updatedAt:Date.now()}]});
 let cursor=0,more=true,all=[];
 while(more){
  const reply=a.pull(cursor);
  assert.ok(reply.revision>cursor);
  const batch=[...reply.deletions,...reply.settings,...reply.scenes,...reply.custom_dict].map(x=>x.revision).filter(x=>x!==undefined);
  assert.ok(batch.length<=250);
  all.push(...reply.deletions);cursor=reply.revision;more=reply.more;
 }
 assert.equal(all.length,255);assert.equal(new Set(all.map(x=>x.id)).size,255);
 assert.ok(all.every((x,i)=>i===0||x.revision>all[i-1].revision));
 assert.deepEqual(a.push({records:many}).rejected,[]);assert.equal(n(a,'records'),0);
});
test('163 desktop and generated ScriptCat inline emoji use complete tooltip and precise repeated token matching',()=>{
 const root=join(__dirname,'..'),web=fs.readFileSync(join(root,'web/app.mjs'),'utf8'),script=fs.readFileSync(join(root,'bilibili-live-toolbox.user.js'),'utf8');
 const node=(tag,props,...children)=>({tag,props,children,append(...more){this.children.push(...more)}});
 const w={node,safeImage:x=>x,amountTier:()=>'',guardTier:()=>'',guardLabels:[],money:{format:String},when:()=>'',timeOnly:()=>'',openTimeline:()=>{}};
 vm.createContext(w);vm.runInContext(web.slice(web.indexOf('function image('),web.indexOf('function guardTier('))+web.slice(web.indexOf('function rowCard('),web.indexOf('const feedStates='))+'\nthis.row=rowCard;',w);
 const a=normalize({name:'示例收藏集表情包_盯',image:'https://i0.hdslb.com/a.png'}),b=normalize({name:'示例收藏集B_盯',image:'https://i0.hdslb.com/b.png'});
 const text='[示例收藏集表情包_盯][示例收藏集B_盯][示例收藏集表情包_盯]';
 const rendered=w.row({text,emojis:[b,a]}).children[1].children.filter(x=>x?.tag==='img');
 assert.deepEqual(Array.from(rendered,x=>[x.props.src,x.props.title,x.props.alt]),[[a.image,a.fullName,'盯'],[b.image,b.fullName,'盯'],[a.image,a.fullName,'盯']]);
 const s={el:(tag,props)=>({tag,props,addEventListener(){}}),document:{createTextNode:x=>x},liveEmojiId:x=>String(x||'').replace(/^\[|\]$/g,''),liveEmojiName:x=>String(x||'').replace(/^\[|\]$/g,''),displayEmojiName:cleanName,EmoteModule:{lookupLiveEmoji:()=>null}};
 vm.createContext(s);const begin=script.indexOf('    function renderDanmakuContent('),end=script.indexOf('\n        }',script.indexOf('return nodes;',begin))+10;
 vm.runInContext(script.slice(begin,end)+'\nthis.render=renderDanmakuContent;',s);
 const sr=s.render({text,emojis:[b,a]}).filter(x=>x?.tag==='img');
 assert.deepEqual(Array.from(sr,x=>[x.props.src,x.props.title,x.props.alt]),[[a.image,a.fullName,'盯'],[b.image,b.fullName,'盯'],[a.image,a.fullName,'盯']]);
 assert.match(script,/title: item\.fullName\|\|item\.name/);
});
