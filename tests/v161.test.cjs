'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {Archive,dataOf}=require('../server/db.cjs');
const {Queries,emojiKey}=require('../server/query.cjs');
const {decodeChat,RoomWorker,RoomManager,decodePackets,encodePacket}=require('../server/collector.cjs');
const {createEventParser}=require('../server/original-events.cjs');
const {Bilibili,emoteGroups}=require('../server/bilibili.cjs');
const {mkdtempSync,rmSync}=require('node:fs');
const {tmpdir}=require('node:os');
const {join}=require('node:path');
const {Writable}=require('node:stream');
const room='10000001',uid='1000000001',now=1796259600000,start=now-600000,sceneId=room+':'+start;
const scene=(more={})=>({room,id:sceneId,startedAt:start,lastLiveAt:now-4000,endedAt:0,title:'测试',anchorName:'示例主播',coverage:[[start+90000,now-14000]],...more});
const chat=(id,more={})=>({room,key:room+':dmid:'+id,id,sceneId,time:now-10000,uid:'123',user:'真实昵称',text:'[UPOWER_1000000001_OAO] 测试词',guardLevel:3,medalName:'粉丝牌',medalLevel:29,emojis:[],...more});
const dom=(id,more={})=>chat('',{key:room+':local:'+id,id:'',time:now-8000,uid:'',user:'真实昵称',guardLevel:0,medalName:'',medalLevel:0,emojis:[{name:'[UPOWER_1000000001_OAO]',image:'https://i0.hdslb.com/bfs/emote/abc.png@100w.webp'}],...more});
const ws=(id,more={})=>chat(id,{emojis:[{id:'UPOWER_1000000001_OAO',name:'[UPOWER_1000000001_OAO]',rawName:'[UPOWER_1000000001_OAO]'}],...more});
function memory(t){const a=new Archive(':memory:');t.after(()=>a.close());return a}
const all=a=>a.rows('SELECT payload FROM chats ORDER BY key').map(dataOf);
function params(obj={}){return new URLSearchParams({room, ...obj})}
test('161 dual stream: either arrival order, replay, local-local, preserve rich data and distinct DMIDs',t=>{
 for(const order of [[dom('a'),ws('id')],[ws('id'),dom('a')]]){
  const a=memory(t);a.push({scenes:[scene()]});
  a.push({chats:order});a.push({chats:[dom('a'),dom('b'),ws('id')]});
  assert.equal(all(a).length,1);const r=all(a)[0];assert.equal(r.key,room+':dmid:id');assert.equal(r.uid,'123');assert.equal(r.medalLevel,29);assert.equal(r.emojis[0].name,'OAO');assert.ok(r.emojis[0].image);
  a.push({chats:[ws('id2')]});assert.equal(all(a).length,2);
 }
 const a=memory(t);a.push({chats:[dom('x'),dom('y',{time:now-6000}),dom('z',{time:now+1000})]});assert.equal(all(a).length,2);
});
test('161 old database migration coalesces existing rows on reopen',t=>{
 const dir=mkdtempSync(join(tmpdir(),'toolbox161-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const file=join(dir,'a.sqlite');let a=new Archive(file);
 for(const r of [dom('old'),ws('old')])a.run('INSERT INTO chats VALUES (?,?,?,?,?,?,?,?,?)',r.key,r.room,r.sceneId,r.time,r.uid,r.user,r.text,r.guardLevel,JSON.stringify(r));
 a.run("DELETE FROM metadata WHERE key='chat-dedup-161'");a.close();
 a=new Archive(file);assert.equal(all(a).length,1);assert.equal(all(a)[0].key,room+':dmid:old');assert.ok(all(a)[0].emojis[0].image);a.close();
});
test('161 image-first emoji aggregation, old names, legacy IDs and rank CSV consistency',async t=>{
 const a=memory(t);a.push({chats:[ws('a',{emojis:[{id:'x',name:'[dog]',image:'http://i0.hdslb.com/bfs/emote/a.png@50w.webp'}]}),ws('b',{emojis:[{name:'dog',image:'https://i2.hdslb.com/bfs/emote/a.png'}]}),ws('c',{emojis:[{id:'x',name:'dog'}]}),chat('d',{text:'另一个词'})]});
 const q=new Queries(a),rank=q.ranks(params()).emojiRank;
 assert.equal(rank.length,1);assert.equal(rank[0].count,3);assert.equal(rank[0].name,'dog');
 assert.equal(emojiKey({id:'x',image:'https://i2.hdslb.com/bfs/emote/a.png'}),'image:hdslb.com/bfs/emote/a.png');
 const p=params({rank:'e:'+rank[0].key});assert.equal(q.page('chats',p).items.length,3);
 let csv='';const out=new Writable({write(chunk,enc,cb){csv+=chunk.toString();cb();}});
 await q.export('chats',p,out);assert.equal(csv.trim().split('\r\n').length,4);assert.ok(!csv.includes('另一个词'));
});
test('161 custom amount bounded/one-sided/inclusive and free null/zero, CSV same',async t=>{
 const a=memory(t);a.push({records:[null,0,5,10,15,20].map((price,i)=>({room,key:room+'|gift|'+i,kind:'gift',time:now+i,uid:'1',user:'a',text:'gift'+i,price}))});
 const q=new Queries(a);
 assert.deepEqual(q.page('records',params({free:'1'})).items.map(r=>r.price),[0,null]);
 const p=params({min:'5',max:'10',maxInclusive:'1'});assert.deepEqual(q.page('records',p).items.map(r=>r.price),[10,5]);
 assert.equal(q.page('records',params({min:'15'})).items.length,2);assert.equal(q.page('records',params({max:'5',maxInclusive:'1'})).items.length,2);
 let csv='';await q.export('records',p,new Writable({write(c,e,cb){csv+=c.toString();cb();}}));assert.equal(csv.trim().split('\r\n').length,3);
});
test('161 coverage: initial gap, reconnect tolerance, active tail and historical time anchor',t=>{
 const a=memory(t);a.push({scenes:[scene({coverage:[[start+90000,start+120000],[start+140000,start+200000],[start+280000,now-14000]]})],chats:[chat('a')]});
 const q=new Queries(a),p=params({scene:sceneId,window:'5'}),active=q.stats(p,now);
 assert.deepEqual(active.coverage.initial,[start,start+90000]);assert.deepEqual(active.coverage.gaps,[[start+200000,start+280000]]);
 assert.equal(active.coverage.coverage.at(-1)[1],now);assert.equal(active.rankTo,now);
 const historical=q.stats(p,now+86400000);assert.equal(historical.rankTo,now-4000);assert.equal(historical.bins.reduce((s,b)=>s+b.count,0),1);
 const cross=q.stats(params({window:'10'}),now+86400000);assert.equal(cross.rankTo,now-10000);
});
test('161 UID resolves room and actual guard; MedalWall fallback; startup retry',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'toolbox161-auth-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const b=new Bilibili(dir);b.cookies={SESSDATA:'fixture'};
 let calls=[];b.data=async raw=>{const u=new URL(raw);calls.push(u);
 if(u.pathname.endsWith('room_id_by_uid')){assert.equal(u.searchParams.get('uid'),uid);return {room_id:Number(room)};}
 if(u.pathname.endsWith('getInfoByUser')){assert.equal(u.searchParams.get('room_id'),room);return {privilegeType:0};}
 if(u.pathname.endsWith('MedalWall'))return {list:[{medal_info:{target_id:uid,guard_level:3,level:29}}]};
 throw Error('unexpected '+u.pathname);
 };
 const guard=await b.guardInfo(uid);assert.deepEqual(guard,{privilegeType:3,medalLevel:29});
 const group=emoteGroups('粉丝团',[{url:'https://i0.hdslb.com/a.png',name:'[UP_1000000001_OAO]',live:{identity:3,level_limit:20}},{url:'https://i0.hdslb.com/b.png',name:'x',live:{identity:1,level_limit:20}}],guard);
 assert.deepEqual(group[0].items.map(x=>[x.name,x.locked]),[['OAO',false],['x',true]]);
 let tries=0;b.validate=async()=>{if(++tries===1)throw Error('offline');return {uid:'123',name:'ok'};};await b.initialize();assert.equal(b.account,null);await b.initialize();assert.equal(b.account.uid,'123');assert.equal(b.authError,'');
});
test('161 malformed message isolated in multi-packet frame; catalog backfills UP and clean name',()=>{
 const seen=[],worker={authenticated:true,event:x=>{if(x.bad)throw Error('bad');seen.push(x.good)},report:()=>{}};
 decodePackets(Buffer.concat([encodePacket(5,'{'),encodePacket(5,{bad:true}),encodePacket(5,{good:'ok'})]),(op,body)=>RoomWorker.prototype.frame.call(worker,null,op,body));
 assert.deepEqual(seen,['ok']);const parser=createEventParser(()=>true);
 const event={info:[[0,0,0,0,now,0,0,0,0,0,0,0,0,null,0,{extra:JSON.stringify({id_str:'123456'})}],'[UP_1000000001_OAO]',[123,'真实昵称'],[]]};
 const row=decodeChat(room,event,parser,new Map([['up_1000000001_oao',{image:'https://i0.hdslb.com/a.png'}]]));
 assert.equal(row.id,'123456');assert.equal(row.emojis[0].name,'OAO');assert.equal(row.emojis[0].image,'https://i0.hdslb.com/a.png');
});
test('161 persistent suggestions, dictionary dedup, setting bounds, bidirectional pages and script-only room',t=>{
 const a=memory(t);a.remember({room,uid,anchorName:'示例主播'});a.remember({room});assert.equal(a.history()[0].uid,uid);assert.equal(a.history()[0].anchorName,'示例主播');
 a.push({custom_dict:[{key:'toolbox.customWords',value:'香蕉,苹果，香蕉\n苹果'}],settings:[{key:'likeClickDelayMinRange',value:30000}]});
 assert.equal(a.dictionary()['toolbox.customWords'],'苹果\n香蕉');assert.equal(a.settings().likeClickDelayMaxRange,30000);
 const recent=Date.now();a.push({scenes:[scene({lastLiveAt:recent,coverage:[[recent-10000,recent]]})],chats:[chat('a'),chat('b',{time:now-5000}),chat('c',{time:now})]});
 const q=new Queries(a),p=params({order:'asc',limit:'1'}),first=q.page('chats',p);assert.equal(first.items[0].id,'a');p.set('after',first.next[0]);p.set('afterKey',first.next[1]);assert.equal(q.page('chats',p).items[0].id,'b');
 const manager=new RoomManager(a,{},()=>{});assert.equal(manager.statuses()[0].phase,'脚本同步');
});
