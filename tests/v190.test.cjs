'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {fixture}=require('./next-fixture.cjs');
test('190 weekly boundary at Monday 00:00 China, annual and monthly consistency',async t=>{
 const {p,r}=fixture(t);
 for(const [period,length,n] of [['week',7,1],['month',31,2],['year',12,2]]){
   const data=await r.run('period',p({date:'2026-12-06',period}));
   assert.equal(data.trend.length,length);assert.equal(data.starts,n);assert.equal(data.speakers,1);
   assert.equal(data.guardUids,1);assert.equal(data.guard,n*12.34);assert.equal(data.yuan,data.guard);
   assert.equal(data.trend.reduce((v,x)=>v+x.orders,0),n);
 }
 await assert.rejects(r.run('period',p({date:'2026-02-29'})));
});
test('190 viewers: same name in two rooms, masked UID, renamed UID and exact matching',async t=>{
 const {p,r,a,room,ids,start}=fixture(t);
 for(const [i,sceneId] of ids.entries()){
    a.push({chats:[{room,sceneId,key:room+':dmid:m'+i,user:'同名',text:'你好',time:start+i*86400000+250}]});
 }
 a.push({chats:[{room,sceneId:ids[0],key:room+':dmid:new',uid:'701',user:'改名',text:'改名',time:start+270},
    {room,sceneId:ids[0],key:room+':dmid:b',uid:'702',user:'同名',text:'你好',time:start+260}]});
 a.run("INSERT INTO chats SELECT 'other','909','other:1',time,uid,user,text,guardLevel,payload FROM chats LIMIT 1");
 const byName=await r.run('viewer',p({name:'同名'}));
 assert.equal(byName.people.length,4);
 assert.equal(byName.people.filter(x=>x.confidence==='scene-name'&&x.scenes.length===1).length,2);
 const byUid=(await r.run('viewer',p({uid:'701'}))).people[0];
 assert.equal(byUid.chats,3);assert.equal(byUid.yuan,24.68);
 assert.deepEqual(new Set(byUid.names),new Set(['改名','同名']));
 await assert.rejects(r.run('viewer',new URLSearchParams({name:'同名'})));
 await assert.rejects(r.run('viewer',p({uid:'0'})));
});
test('190 multi-scene comparison: reject duplicates and foreign scene IDs',async t=>{
 const {p,r,ids}=fixture(t);
 const query=p();query.append('id',ids[0]);query.append('id',ids[0]);await assert.rejects(r.run('compare',query));
 query.append('id',ids[1]);
 const {rows}=await r.run('compare',query);assert.equal(rows.length,2);assert.equal(rows[0].orders,1);
 assert.equal(rows[1].duration,300000);assert.equal(rows[1].yuan,12.34);
 query.append('id','999:0');await assert.rejects(r.run('compare',query));
});