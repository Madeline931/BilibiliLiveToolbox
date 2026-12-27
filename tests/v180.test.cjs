'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {fixture}=require('./next-fixture.cjs');
test('180 exact gaps, separate offline intervals, scene events and distinct speakers',async t=>{
 const {a,r,room,p,ids,start}=fixture(t);
 a.run("UPDATE scenes SET payload=json_set(payload,'$.offlineIntervals',json(?)) WHERE id=?",JSON.stringify([[start+31000,start+35000]]),ids[0]);
 a.push({chats:[{room,sceneId:ids[0],time:start+101,uid:'701',user:'同名',key:room+':dmid:add',text:'同一人'}]});
 const d=await r.run('replay',p({scene:ids[0]}));
 assert.equal(d.bins[0].chats,2);assert.equal(d.bins[0].speakers,1);assert.equal(d.bins[0].yuan,12.34);
 assert.equal(d.bins[0].offlineMs,4000);assert.equal(d.gaps[0][1]-d.gaps[0][0],45000);
 assert.equal(d.bins.reduce((n,b)=>n+b.gapMs,0),45000);
 assert.ok(d.events.length);assert.equal(d.peaks.length,2);
 assert.equal((await r.run('replay',p({scene:ids[0],minutes:5}))).bins.length,2);
 await assert.rejects(r.run('replay',p({room:'909',scene:ids[0]})));
});
test('180 China calendar across midnight, leap year and strict month',async t=>{
 const {r,p,ids}=fixture(t);
 const {days}=await r.run('calendar',p({month:'2026-12'}));
 assert.equal(days[5].chats,1);assert.equal(days[5].yuan,12.34);
 assert.ok(days[6].ids.includes(ids[0])&&days[6].ids.includes(ids[1]));
 assert.equal((await r.run('calendar',p({month:'2024-02'}))).days.length,29);
 await assert.rejects(r.run('calendar',p({month:'2024-13'})));
});