'use strict';
const {Archive}=require('../server/db.cjs');
const {reader}=require('../server/reader.cjs');
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const file=path.resolve(process.argv[2]);
if(path.basename(file)!=='synthetic-200.sqlite'||!fs.existsSync(file))throw Error('Use seed-v200.cjs first');
const a=new Archive(file),r=reader(a,file,{autoWarm:false}),room='200000';
const base={room,date:'2026-10-10',period:'year'};
const results={node:process.version,sqlite:process.versions.sqlite,ms:{},plans:[]};
async function time(key,kind,params){
 const t=performance.now(),d=await r.run(kind,params instanceof URLSearchParams?params:new URLSearchParams(params));
 results.ms[key]=+(performance.now()-t).toFixed(2);
 console.log(key,results.ms[key]);return d;
}
async function run(){
 const size=a.one("SELECT count(*) n,count(distinct uid) users FROM chats WHERE room=?",room);
 assert.equal(size.n,1324653);assert.equal(size.users,12955);
 results.fixture={...size,chats:a.one('SELECT count(*) n FROM chats').n,records:a.one('SELECT count(*) n FROM records').n,scenes:a.one('SELECT count(*) n FROM scenes').n};
 assert.deepEqual([results.fixture.chats,results.fixture.records,results.fixture.scenes],[2294148,44048,93]);
 for(const sql of ["SELECT time,sceneId,uid,user FROM chats WHERE room=? AND time>=? AND time<? AND sceneId!='unassigned'",
 "SELECT uid,user,min(time),max(time),count(*) FROM chats INDEXED BY chats_stats_idx WHERE room=? AND sceneId!='unassigned' GROUP BY uid,user",
 "SELECT payload FROM chats WHERE room=? AND uid=? ORDER BY time DESC,key DESC",
 "SELECT payload FROM records WHERE uid=? ORDER BY time DESC,key DESC",
 "SELECT time FROM chats WHERE room=? AND sceneId=? AND time>=? AND time<? LIMIT 2001"]){
   results.plans.push({sql,plan:a.rows('EXPLAIN QUERY PLAN '+sql,...Array(sql.split('?').length-1).fill('1')).map(x=>x.detail)});
 }
 if(process.argv.includes('--cold'))a.invalidateSceneCache(room);
 const m={...base,part:'summary',period:'month'},y={...base,part:'summary'};
 const month=await time('month','period',m);
 assert.equal(month.chats,a.one('SELECT count(*) n FROM chats WHERE room=? AND time>=? AND time<?',room,month.from,month.to).n);
 const year=await time('year','period',y);assert.equal(year.chats,size.n);assert.equal(year.speakers,size.users);
 assert.equal(year.yuan,a.one('SELECT sum(price) n FROM records WHERE room=?',room).n);
 await time('yearWarm','period',y);
 const aud=await time('audience','period',{...base,part:'audience'});
 assert.equal(aud.retention.newViewers,12955);
 const cp={...base,part:'content'};
 let part=await time('contentFirst','period',cp);
 results.pendingAtStart=part.pendingScenes;
 const t=performance.now();
 const suggest=await time('suggestDuringFill','viewer-suggest',{room,q:'模拟观众10'});
 assert.equal(suggest.items.length,15);
 const x=await time('viewerDuringFill','viewer',{room,uid:'100001',scope:'all'});
 assert.equal(x.people[0].chats,a.one('SELECT count(*) n FROM chats WHERE uid=?','100001').n);
 const ids=a.rows('SELECT id FROM scenes WHERE room=? ORDER BY startedAt DESC LIMIT 5',room);
 const p=new URLSearchParams({room});ids.forEach(x=>p.append('id',x.id));
 await time('liveDuringFill','stats',{room,scene:ids[0].id,summary:1});
 await time('monthDuringFill','period',m);
 await time('fiveScenes','compare',p);
 const cr=await time('eightRooms','compare-rooms',{...base,rooms:Array.from({length:8},(_,i)=>String(200000+i)).join(',')});
 assert.equal(cr.pairs.length,28);
 let n=0;
 while(part.partial&&performance.now()-t<300000){
   await new Promise(resolve=>setTimeout(resolve,1600));
   part=await r.run('period',new URLSearchParams(cp));n++;
 }
 assert.equal(part.pendingScenes,0);assert.equal(part.coveredChats,1324653);
 assert.equal(part.emojiRank[0].count,a.one("SELECT count(*) n FROM chats WHERE room=? AND json_array_length(payload,'$.emojis')>0",room).n);
 results.ms.untilVerified=+(performance.now()-t).toFixed(2);results.polls=n;
 const hot=await time('contentWarm','period',cp);assert.deepEqual(hot.wordRank,part.wordRank);
 results.coveredChats=hot.coveredChats;
 fs.writeFileSync('validation/v200/benchmark.json',JSON.stringify(results,null,2));
 console.log('verified',results.fixture);
}
run().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{r.close();a.close()});
