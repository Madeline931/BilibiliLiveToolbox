'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {fixture}=require('./next-fixture.cjs');
const {priority,session}=require('../server/reader.cjs');
const {previousBounds,bounds}=require('../server/reports.cjs');
const {AnalysisCache}=require('../server/analysis-cache.cjs');
const {createApp}=require('../server/main.cjs');
const when={date:'2026-12-07',period:'month'};
function setup(t){
 let release;const ctx=fixture({after:fn=>release=fn}),{a,file,p,room,start,ids}=ctx;
 const s=session(file);t.after(()=>{s.close();release()});
 function run(k,x={}){return s.request(k,(x instanceof URLSearchParams?x:p(x)).toString(),a.mutationVersion,e=>a.writeSceneCacheIfCurrent(e))}
 const period=(x={})=>run('period',{...when,...x});
 const view=(uid='701',scope='room')=>run('viewer',{uid,scope}).people[0];
 function add(opts={}){
   const row={room,sceneId:ids[0],key:room+':dmid:sample',uid:'703',user:'明月',time:start+1500,text:'蓝莓派',...opts};
   const table=row.kind?'records':'chats';
   const res=a.push({[table]:[row]});assert.deepEqual(res.rejected,[]);return row;
 }
 function extra(){
   const other='99001',id=other+':'+start;
   const sc={room:other,id,startedAt:start,lastLiveAt:start+10000,endedAt:start+20000};
   a.push({scenes:[sc]});
   for(const uid of ['701','888','889'])add({uid,room:other,sceneId:id,key:other+':dmid:'+uid,user:'另一房间'+uid});
   return other;
 }
 return {...ctx,run,period,view,add,extra};
}
const check=(name,fn)=>test('200 '+name,t=>fn(setup(t)));
check('summary preserves legacy fields and totals',({period})=>{
 const d=period({part:'summary'});assert.equal(d.orders,2);assert.equal(d.guard,24.68);
 assert.equal(d.starts,2);assert.equal(d.trend.length,31);assert.equal(d.wordRank,undefined);
 assert.equal(d.previous.chats,0);assert.equal(d.changes.chats.rate,null);assert.equal(d.changes.orders.delta,2);
});
check('natural weekly previous, active and returning',({period})=>{
 const d=period({period:'week'});assert.equal(d.previous.chats,1);assert.equal(d.retention.returning,1);
 assert.equal(d.retention.rate,1);assert.equal(d.retention.oldViewers,1);assert.equal(d.retention.newViewers,0);
 assert.equal(d.changes.yuan.rate,0);assert.equal(d.changes.duration.delta,480000-120000);
});
check('duration and exact interval efficiency',({period})=>{
 const d=period();assert.equal(d.duration,600000);assert.equal(d.avgDuration,300000);
 assert.equal(d.chatsPerMin,.2);assert.equal(d.chatsPerSpeaker,2);assert.equal(d.payRate,1);
 assert.equal(d.yuanPerHour,148.08);assert.equal(d.guardBreakdown.unknown.orders,2);
});
check('true downtime only, gaps do not reduce airtime',({a,ids,start,period})=>{
 a.run("UPDATE scenes SET payload=json_set(payload,'$.offlineIntervals',json(?)) WHERE id=?",JSON.stringify([[start+30000,start+75000]]),ids[0]);
 assert.equal(period().duration,555000);
});
check('no double counting across a Monday boundary',({period})=>{
 assert.equal(period({period:'week'}).duration,480000);
 assert.equal(period({period:'week',date:'2026-12-06'}).duration,120000);
});
check('distribution sums match all events',({period})=>{
 const d=period();assert.equal(d.weekdays.length,7);assert.equal(d.hours.length,24);
 for(const b of [d.weekdays,d.hours])for(const k of ['starts','chats','yuan'])assert.equal(b.reduce((n,v)=>n+v[k],0),d[k]);
});
check('known payers, free gift, no second multiplication by quantity',({period,add,room})=>{
 add({key:room+'|gift|free',kind:'gift',price:0,quantity:3});
 add({key:room+'|guard|gift',kind:'guard',price:10,quantity:3,guardLevel:1,uid:'755'});
 const d=period();assert.equal(d.guardBreakdown['1'].orders,1);assert.equal(d.guardBreakdown['1'].yuan,10);
 assert.equal(d.payers,2);assert.equal(d.payRate,2);assert.equal(d.yuan,34.68);
});
check('anonymous and estimated identities are separate',({period,add,room})=>{
 add({uid:''});add({uid:'',user:'a***b',key:room+':dmid:hidden'});
 const d=period();assert.equal(d.retention.newViewers,1);assert.equal(d.retention.estimated,1);
 assert.equal(d.anonymousChats,1);assert.equal(d.speakers,2);
});
check('empty period, zero denominators',({period})=>{
 const d=period({date:'2020-01-02'});assert.equal(d.changes.chats.rate,0);
 assert.equal(d.payRate,null);assert.equal(d.retention.rate,null);assert.equal(d.chatsPerMin,null);
});
check('content includes canonical image and same-row dedup',({period,add})=>{
 const e={name:'[蓝莓甜心]',id:'bb',image:'https://i0.hdslb.com/test.png'};
 add({emojis:[e,e]});const x=period({part:'content'}).emojiRank.find(v=>v.image);
 assert.equal(x.image,e.image);assert.equal(x.count,1);assert.equal(x.key,'image:hdslb.com/test.png');
});
check('boundary rollup uses actual chat timestamps',({period,add,start})=>{
 add({time:start+130000});period();
 const d=period({period:'week'});assert.equal(d.chats,2);assert.equal(d.coveredChats,2);
});
check('new viewer cache rebuilt after earlier message and deletion',({period,add,a,room,ids,start})=>{
 const get=()=>period({period:'week'});
 add({uid:'991',sceneId:ids[1],time:start+86400000+10});assert.equal(get().retention.newViewers,1);
 const row=add({uid:'991',key:room+':dmid:old'});assert.equal(get().retention.newViewers,0);
 const spec={scope:'chat',room,targetKey:row.key};a.deleteHistory(spec,a.previewDeletion(spec).counts);
 assert.equal(get().retention.newViewers,1);
});
check('dictionary and alias changes invalidate the directory',({period,a,room})=>{
 const d=period();a.push({custom_dict:[{key:'toolbox.customWords',value:'蓝莓派',updatedAt:Date.now()}]});
 const b=period();assert.notEqual(d.version,b.version);assert.equal(b.wordRank[0].word,'蓝莓派');
 a.run("INSERT INTO room_aliases VALUES('199',?)",room);assert.notEqual(period().version,b.version);
});
check('different parts share a data snapshot',({period})=>{
 const d=period({part:'summary'});assert.equal(d.version,period({part:'content'}).version);
 assert.equal(d.version,period({part:'audience'}).version);
});
check('compare uses actual coverage and minute peak',({p,run,ids,add})=>{
 add();const req=p();ids.forEach(id=>req.append('id',id));
 const d=run('compare',req).rows[0];assert.equal(d.coverageRatio,.85);
 assert.equal(d.peakMinChats,2);assert.equal(d.payers,1);assert.equal(d.payRate,.5);
});
check('cross-room directional shares, union and intersection',({run,extra,room,add})=>{
 const other=extra();add();const d=run('compare-rooms',{...when,rooms:room+','+other});
 assert.equal(d.intersection,1);assert.equal(d.pairs[0].jaccard,.25);
 assert.equal(d.pairs[0].shareA,.5);assert.equal(d.pairs[0].shareB,1/3);
 assert.equal(d.rows[1].chatsPerScene,3);
});
check('cross-room comparison validates aliases and duplicate canonical rooms',({run,room,a})=>{
 a.run("INSERT INTO room_aliases VALUES('199',?)",room);
 assert.throws(()=>run('compare-rooms',{rooms:'199,'+room}),{status:400});
});
check('empty room overlap rates use null',({run,room})=>{
 const x=run('compare-rooms',{...when,rooms:room+',555'});assert.equal(x.pairs[0].shareB,null);
 assert.equal(x.rows[1].chats,0);assert.equal(x.intersection,0);
});
check('suggestion matches renamed viewers and exact UID',({run,add,start,ids})=>{
 add({uid:'701',user:'云朵',time:start+86400000+440,sceneId:ids[1]});
 const x=run('viewer-suggest',{q:'同名'}).items[0];
 assert.equal(x.uid,'701');assert.equal(x.user,'云朵');assert.equal(x.chats,3);
 assert.equal(run('viewer-suggest',{q:'70'}).items[0].uid,'701');
});
check('suggestion caps results, excludes placeholders',({add,room,run})=>{
 for(let i=0;i<22;i++)add({uid:String(400+i),user:'月亮'+i,key:room+':dmid:suggest'+i});
 add({uid:'',user:'月亮***'});assert.equal(run('viewer-suggest',{q:'月亮'}).items.length,15);
 assert.equal(run('viewer-suggest',{q:'***'}).items.length,0);
});
check('viewer full attendance, tags, chronological names and badges',({add,view})=>{
 add({uid:'701',user:'蓝莓',medalName:'粉丝',medalLevel:9,wealthLevel:88});
 const d=view();assert.deepEqual(d.names,['同名','蓝莓']);assert.equal(d.medal.level,9);
 assert.equal(d.wealthLevel,88);assert.equal(d.attendanceRate,1);assert.equal(d.chatsPerScene,1.5);
 assert.equal(d.contentSampleSize,3);assert.equal(d.contentSampled,false);
 assert.ok(d.tags.some(x=>x.label==='大航海守护'&&x.reason));
});
check('all-scope profile and independent room profile',({extra,view})=>{
 extra();const x=view('701','all');assert.equal(x.chats,3);assert.equal(x.footprints.length,2);
 assert.equal(x.footprints[0].share,2/3);assert.equal(view().chats,2);
});
check('gift quantities and top 5',({view,add,room})=>{
 for(let i=0;i<6;i++)add({uid:'701',key:room+'|gift|'+i,kind:'gift',price:2,text:'礼物'+i,quantity:i+1});
 const d=view();assert.equal(d.giftRank.length,5);assert.equal(d.giftRank[0].count,6);assert.equal(d.yuan,36.68);
});
check('latest 30 highlights preserve full spending',({view,add,room,start})=>{
 for(let i=0;i<34;i++)add({uid:'701',key:room+'|sc|'+i,kind:'sc',price:3,text:'留言'+i,time:start+i+500});
 const d=view();assert.equal(d.highlights.length,30);assert.equal(d.scOrders,34);assert.equal(d.sc,102);
 assert.ok(d.highlights[0].time>d.highlights[1].time);
});
check('50000 chats keep all base metrics and only sample the last 20000 contents',({a,room,ids,start,view})=>{
 a.run(`WITH RECURSIVE seq(i) AS (SELECT 0 UNION ALL SELECT i+1 FROM seq WHERE i<49999)
 INSERT INTO chats SELECT 'many'||i,?,?,?+i,'887','活跃用户','弹幕',0,
 json_object('wealthLevel',CASE WHEN i=0 THEN 90 ELSE 2 END,'text',CASE WHEN i<30000 THEN '历史词' ELSE '蓝莓派' END,
 'emojis',json(CASE WHEN i<30000 THEN '[{"id":"old"}]' ELSE '[{"id":"new"}]' END)) FROM seq`,room,ids[0],start);
 const x=view('887');assert.equal(x.chats,50000);assert.equal(x.first,start);assert.equal(x.wealthLevel,90);
 assert.equal(x.hours.reduce((n,v)=>n+v,0),50000);assert.equal(x.attendanceRate,.5);
 assert.equal(x.contentSampled,true);assert.equal(x.contentSampleSize,20000);
 assert.equal(x.emojiRank.length,1);assert.equal(x.emojiRank[0].id,'new');assert.equal(x.emojiRank[0].count,20000);
});
check('bounded cold content completes through background',async({a,room,ids,start,r,p})=>{
 a.run(`WITH RECURSIVE seq(i) AS (SELECT 0 UNION ALL SELECT i+1 FROM seq WHERE i<3000)
 INSERT INTO chats SELECT 'cold'||i,?,?,?+i,'887','用户','弹幕',0,'{"text":"弹幕"}' FROM seq`,room,ids[0],start);
 const get=()=>r.run('period',p({...when,part:'content'}));
 let d=await get();assert.ok(d.partial);assert.equal(d.pendingScenes,1);
 for(let i=0;i<80&&d.partial;i++){await new Promise(resolve=>setTimeout(resolve,80));d=await get()}
 assert.equal(d.partial,false);assert.equal(d.coveredChats,3003);
});
test('200 priority order and bounded cache',()=>{
 const low=priority('period',new URLSearchParams({part:'content'}));
 for(const kind of ['viewer','viewer-suggest','period'])assert.ok(priority(kind,new URLSearchParams({part:'summary'}))<low);
 const cache=new AnalysisCache(650);cache.read('a','1',()=>1);cache.read('b','1',()=>2);
 assert.equal(cache.entries.size,1);assert.equal(cache.read('b','2',()=>3),3);
});
test('200 elapsed month and leap-year progress clamp',()=>{
 const p=new URLSearchParams({date:'2024-03-31',period:'month'}),[from,to]=bounds(p);
 assert.equal(previousBounds(from,to,'month','elapsed',from+30*86400000)[1],from);
 const y=bounds(new URLSearchParams({date:'2024-02-29',period:'year'}));
 assert.equal(previousBounds(...y,'year','elapsed',Date.parse('2024-02-29T01:00Z'))[1],Date.parse('2023-02-28T01:00Z'));
});
for(const [kind,arg] of [['period',{part:'x'}],['period',{comparison:'x'}],['viewer',{uid:'701',scope:'x'}],
 ['viewer',{scope:'all',name:'同名'}],['viewer-suggest',{q:' '}],['compare-rooms',{rooms:'1'}],
 ['compare-rooms',{rooms:'1,2,3,4,5,6,7,8,9'}],['compare-rooms',{rooms:'abc,2'}]]){
 check('reject invalid '+kind+' '+JSON.stringify(arg),({run})=>assert.throws(()=>run(kind,arg),{status:400}));
}
test('200 HTTP preview authenticates and validates new routes',async t=>{
 let release;const {dir,room}=fixture({after:fn=>release=fn});
 const app=createApp({directory:dir,preview:true,autostart:{status:async()=>({}),reconcile:async()=>{}},bilibili:{initialize:async()=>{},status:()=>({})}});
 t.after(()=>{app.close();release()});const base=await app.start(0);
 const send=(route,method='GET',token=app.token)=>fetch(base+'/api/'+route,{method,headers:{'X-Toolbox-Token':token}});
 for(const route of ['viewer-suggest?room='+room+'&q=70','compare-rooms?rooms='+room+',3']){
   assert.equal((await send(route)).status,200);
   assert.equal((await send(route,'GET','')).status,401);
   assert.equal((await send(route,'POST')).status,403);
 }
 assert.equal((await send('compare-rooms?rooms=1')).status,400);
 assert.equal((await send('viewer-suggest?room='+room)).status,400);
});
test('200 semantic controls and strict CSP contract',()=>{
 const html=fs.readFileSync(path.resolve(__dirname,'../web/index.html'),'utf8');
 const js=fs.readFileSync(path.resolve(__dirname,'../web/app.mjs'),'utf8');
 assert.doesNotMatch(html,/<progress\b|\sstyle=|<script(?![^>]*\bsrc=)/i);
 assert.doesNotMatch(js,/node\(['"]progress['"]/);
 for(const id of ['report-room','viewer-key','report-go','compare-list','archive-progress','rollup-result','recap-events','audit-output'])assert.ok(html.includes('id="'+id+'"'));
 assert.equal((html.match(/role="tab"/g)||[]).length,3);
});
check('201 elapsed snapshot stays consistent across a minute boundary when reusing asOf',({a,room,period})=>{
 const curDate='2026-12-10';
 const [from]=bounds(new URLSearchParams({date:curDate,period:'week'}));
 const prev=from-7*86400000;
 const tBefore=prev+2*86400000+23*3600000+58*60000+50000; // prev week 23:58:50
 const tAfter=prev+2*86400000+23*3600000+59*60000;        // prev week 23:59:00
 const prevStart=tBefore-60000, prevScene=room+':'+prevStart, curScene=room+':'+(from+10000);
 const res=a.push({
   scenes:[
     {room,id:prevScene,startedAt:prevStart,lastLiveAt:tAfter+60000,endedAt:tAfter+60000},
     {room,id:curScene,startedAt:from+10000,lastLiveAt:from+120000,endedAt:from+120000}
   ],
   chats:[
     {room,sceneId:prevScene,key:room+':dmid:p1',uid:'811',user:'观众甲',time:tBefore,text:'hi'},
     {room,sceneId:prevScene,key:room+':dmid:p2',uid:'812',user:'观众乙',time:tAfter,text:'hi'},
     {room,sceneId:curScene,key:room+':dmid:c1',uid:'811',user:'观众甲',time:from+20000,text:'hi'},
     {room,sceneId:curScene,key:room+':dmid:c2',uid:'812',user:'观众乙',time:from+25000,text:'hi'}
   ]
 });
 assert.deepEqual(res.rejected,[]);
 const cut1=from+(tAfter-prev)-2; // 23:58:59.998
 const cut2=from+(tAfter-prev)+1; // 23:59:00.001
 const sum1=period({date:curDate,period:'week',comparison:'elapsed',part:'summary',asOf:String(cut1)});
 const aud1=period({date:curDate,period:'week',comparison:'elapsed',part:'audience',asOf:String(sum1.asOf)});
 assert.equal(sum1.asOf,cut1);
 assert.equal(aud1.asOf,sum1.asOf);
 assert.equal(sum1.previous.speakers,1);
 assert.equal(aud1.retention.previousKnown,1);
 assert.equal(aud1.retention.returning,1);
 const sum2=period({date:curDate,period:'week',comparison:'elapsed',part:'summary',asOf:String(cut2)});
 const aud2=period({date:curDate,period:'week',comparison:'elapsed',part:'audience',asOf:String(sum2.asOf)});
 assert.equal(sum2.previous.speakers,2);
 assert.equal(aud2.retention.previousKnown,2);
 assert.equal(aud2.retention.returning,2);
});
for(const bad of ['','abc','-1','9999999999999999']){
 check('201 reject invalid period asOf '+JSON.stringify(bad),({run})=>assert.throws(()=>run('period',{...when,comparison:'elapsed',asOf:bad}),{status:400}));
}
check('202 elapsed mode aligns current summary, audience, and content to asOf so identical months show 0% change',({a,room,period})=>{
 const room2='10209';
 const nov1=Date.parse('2026-11-27T23:57:25+08:00'), nov2=Date.parse('2026-11-27T23:58:20+08:00');
 const dec1=Date.parse('2026-12-27T23:57:25+08:00'), dec2=Date.parse('2026-12-27T23:58:20+08:00');
 const novStart=nov1-60000, decStart=dec1-60000;
 const novId=room2+':'+novStart, decId=room2+':'+decStart;
 const res=a.push({
   scenes:[
     {room:room2,id:novId,startedAt:novStart,lastLiveAt:nov2+30000,endedAt:nov2+30000},
     {room:room2,id:decId,startedAt:decStart,lastLiveAt:dec2+30000,endedAt:dec2+30000}
   ],
   chats:[
     {room:room2,sceneId:novId,key:room2+':dmid:n1',uid:'901',user:'甲',time:nov1,text:'蓝莓派'},
     {room:room2,sceneId:novId,key:room2+':dmid:n2',uid:'902',user:'乙',time:nov2,text:'草莓派'},
     {room:room2,sceneId:decId,key:room2+':dmid:d1',uid:'901',user:'甲',time:dec1,text:'蓝莓派'},
     {room:room2,sceneId:decId,key:room2+':dmid:d2',uid:'902',user:'乙',time:dec2,text:'草莓派'}
   ]
 });
 assert.deepEqual(res.rejected,[]);
 const cut2358=Date.parse('2026-12-27T23:58:00+08:00');
 const cut2359=Date.parse('2026-12-27T23:59:00+08:00');
 const full=period({room:room2,date:'2026-12-27',period:'month',comparison:'elapsed',part:'full',asOf:String(cut2358)});
 assert.equal(full.effectiveTo,cut2358);
 assert.equal(full.chats,1);
 assert.equal(full.previous.chats,1);
 assert.equal(full.changes.chats.delta,0);
 assert.equal(full.changes.chats.rate,0);
 assert.equal(full.speakers,1);
 assert.equal(full.previous.speakers,1);
 assert.equal(full.retention.known,1);
 assert.equal(full.retention.previousKnown,1);
 assert.equal(full.retention.returning,1);
 assert.equal(full.coveredChats,1);
 assert.equal(full.wordRank.length,1);
 assert.equal(full.wordRank[0].count,1);
 const later=period({room:room2,date:'2026-12-27',period:'month',comparison:'elapsed',part:'full',asOf:String(cut2359)});
 assert.equal(later.chats,2);
 assert.equal(later.previous.chats,2);
 assert.equal(later.changes.chats.delta,0);
 assert.equal(later.changes.chats.rate,0);
 assert.equal(later.coveredChats,2);
 assert.notEqual(full.contentKey,later.contentKey);
});
check('202 elapsed mode background period-fill preserves effective cutoff',async({a,room,ids,start,r,p})=>{
 const cut=start+1500;
 a.run(`WITH RECURSIVE seq(i) AS (SELECT 0 UNION ALL SELECT i+1 FROM seq WHERE i<2600)
 INSERT INTO chats SELECT 'elap'||i,?,?,?+(CASE WHEN i<2100 THEN 100 ELSE 5000 END),'887','用户','弹幕',0,'{"text":"蓝莓"}' FROM seq`,room,ids[0],start);
 const get=()=>r.run('period',p({...when,comparison:'elapsed',part:'content',asOf:String(cut)}));
 let d=await get();assert.ok(d.partial);assert.equal(d.effectiveTo,cut);
 for(let i=0;i<80&&d.partial;i++){await new Promise(resolve=>setTimeout(resolve,80));d=await get()}
 assert.equal(d.partial,false);
 assert.equal(d.coveredChats,2101);
});
check('203 merges duplicate gift names across giftId and DOM records',({view,add,room})=>{
 add({uid:'701',key:room+'|gift|ws1',kind:'gift',price:2,text:'喜欢你',giftId:34315,quantity:20});
 add({uid:'701',key:room+'|gift|dom1',kind:'gift',price:0.9,text:'喜欢你',source:'dom',quantity:9});
 add({uid:'701',key:room+'|gift|ws2',kind:'gift',price:0.1,text:'粉丝团灯牌',giftId:31164,quantity:15});
 const d=view();
 const likes=d.giftRank.filter(g=>g.name==='喜欢你');
 assert.equal(likes.length,1);
 assert.equal(likes[0].count,29);
 assert.equal(likes[0].yuan,2.9);
});
check('203 guardHighlights never crowded out by 35 newer SCs and trend tracks scOrders',({view,period,add,room,start})=>{
 add({uid:'701',key:room+'|guard|early',kind:'guard',price:138,text:'舰长',guardLevel:3,time:start+100});
 for(let i=0;i<35;i++)add({uid:'701',key:room+'|sc|many'+i,kind:'sc',price:30,text:'留言'+i,time:start+200+i});
 const d=view();
 assert.equal(d.highlights.length,30);
 assert.equal(d.guardHighlights.length,3);
 assert.equal(d.scHighlights.length,35);
 assert.ok(d.guardHighlights.some(h=>h.kind==='guard'&&h.price===138));
 const rep=period({part:'summary'});
 const scDay=rep.trend.find(b=>b.scOrders>0);
 assert.equal(scDay.scOrders,35);
 assert.equal(scDay.sc,1050);
});
check('204 daily period returns 24 hourly buckets, marks live slots, and compares previous day',({period})=>{
 const d=period({period:'day',date:'2026-12-07',part:'summary'});
 assert.equal(d.period,'day');
 assert.equal(d.trend.length,24);
 assert.equal(d.chats,1);
 assert.equal(d.previous.chats,1);
 assert.equal(d.changes.chats.delta,0);
 assert.ok(d.trend.some(b=>b.live));
 assert.ok(d.trend.some(b=>!b.live&&b.chats===0));
});
check('204 viewer supports custom from/to time range and returns full guard/sc highlights without 30 cap',({run,add,room,start})=>{
 for(let i=0;i<40;i++)add({uid:'701',key:room+'|sc|full'+i,kind:'sc',price:30,text:'长列表'+i,time:start+200+i});
 const day1=run('viewer',{uid:'701',scope:'room',from:String(start-60000),to:String(start+600000)}).people[0];
 assert.equal(day1.chats,1);
 assert.equal(day1.participated,1);
 assert.equal(day1.totalScenes,1);
 assert.equal(day1.scHighlights.length,40);
 assert.equal(day1.guardHighlights.length,1);
 assert.equal(day1.highlights.length,30);
 const day2=run('viewer',{uid:'701',scope:'room',from:String(start+86400000-60000),to:String(start+86400000+600000)}).people[0];
 assert.equal(day2.chats,1);
 assert.equal(day2.scHighlights.length,0);
 assert.equal(day2.guardHighlights.length,1);
 assert.throws(()=>run('viewer',{uid:'701',from:'200',to:'100'}),{status:400});
 assert.throws(()=>run('viewer',{uid:'701',from:'abc',to:'200'}),{status:400});
});

for(const offset of [-1,0,1]){
 check('205 midnight attendance end offset '+offset,({run,a})=>{
   const room='61828',from=Date.parse('2026-12-07T00:00:00+08:00'),h=3600000;
   const scene=(x,y)=>({room,id:room+':'+x,startedAt:x,lastLiveAt:y-100,endedAt:y});
   const day=scene(from+h,from+4*h);
   const ack=a.push({scenes:[scene(from-h,from+offset),day,scene(from+24*h,from+25*h)],
     chats:[{room,sceneId:day.id,key:room+':dmid:gap',uid:'701',user:'甲',time:from+h+5000,text:'模拟'}]});
   assert.deepEqual(ack.rejected,[]);
   const v=run('viewer',{room,uid:'701',from,to:from+24*h}).people[0];
   assert.equal(v.totalScenes,offset>0?2:1);
   assert.equal(v.attendanceRate,offset>0?0.5:1);
 });
}
check('205 merged offline hours excluded while coverage gaps remain live',({period,a})=>{
 const room='61828',from=Date.parse('2026-12-07T00:00:00+08:00'),h=3600000;
 const sc={room,id:room+':'+(from+h),startedAt:from+h,lastLiveAt:from+4*h-100,endedAt:from+4*h,
    offlineIntervals:[[from+2*h,from+2.5*h],[from+2.2*h,from+3*h]],coverage:[[from+h,from+h+5000]]};
 assert.deepEqual(a.push({scenes:[sc]}).rejected,[]);
 const d=period({room,period:'day',date:'2026-12-07'});
 assert.equal(d.duration,2*h);
 assert.deepEqual(d.trend.filter(b=>b.live).map(b=>b.label),['01:00','03:00']);
 const part=period({room,period:'day',date:'2026-12-07',comparison:'elapsed',asOf:from+2.5*h});
 assert.equal(part.duration,h);
 assert.deepEqual(part.trend.filter(b=>b.live).map(b=>b.label),['01:00']);
});
