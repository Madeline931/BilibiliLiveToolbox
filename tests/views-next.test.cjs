'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {fixture}=require('./next-fixture.cjs');
const src=fs.readFileSync(path.join(__dirname,'../web/app.mjs'),'utf8');
const html=fs.readFileSync(path.join(__dirname,'../web/index.html'),'utf8');
function mount(ctx,first,end,expose){
 const nodes=new Map(),events={};
 const node=(tag,attrs,...kids)=>({tag,...attrs,children:kids,style:{},
   get textContent(){return this.children.map(x=>x?.textContent??x??'').join('')},
   set textContent(v){this.children=[v]},
   setAttribute(k,v){this[k]=v},removeAttribute(k){delete this[k]},replaceChildren(...c){this.children=c},addEventListener(k,f){this[k]=f},scrollIntoView(){},dispatchEvent(){}});
 const $=id=>{assert.ok(html.includes('id="'+id+'"'),id);if(!nodes.has(id))nodes.set(id,node('div',{}));return nodes.get(id)};
 const t=(id,value)=>$(id).textContent=value;
 const state={historyRoom:ctx.room,scene:ctx.ids[0],historyScenes:ctx.a.scenes(ctx.room)};
 const api=uri=>{const u=new URL(uri,'http://localhost');return ctx.r.run(u.pathname.slice(5),u.searchParams)};
 const helpers={$,node,t,state,api,image:()=>null,blank:text=>node('p',{},text),roomLabel:x=>x,selectAll:()=>ctx.ids.map(value=>({value})),money:new Intl.NumberFormat('zh-CN'),url:(u,p)=>u+'?'+new URLSearchParams(p),
   action:(id,f)=>events[id]=f,sceneLabel:s=>s.id,fail:e=>{throw e},refreshHistory:async()=>{},resetRank(){},fillAmounts(){},
   opt:(value,label)=>node('option',{value},label),beijingTime:t=>String(t)};
 if(first.includes("reportStamp"))helpers.beijing=t=>String(t);
 const shared=first.includes('reportStamp')?'':src.slice(src.indexOf('const reportStamp'),src.indexOf('function summaryView'));
 const chunk=shared+src.slice(src.indexOf(first),src.indexOf(end,src.indexOf(first)));
 return {...helpers,events,...Function(...Object.keys(helpers),chunk+';return {'+expose+'} ')(...Object.values(helpers))};
}
test('170 rendered cross-scene output and storage audit use the selected room',async t=>{
 const {$,events}=mount(fixture(t),'async function storagePanel','function resetRank','');
 await events['calculate-rollup']();assert.match($('rollup-result').textContent,/2 条弹幕/);
 await events.audit();assert.match($('audit-output').textContent,/chats_room/);
 assert.match(JSON.stringify($('rollup-result').children),/analysis-meter/);
 assert.match(JSON.stringify($('audit-output').children),/plan-line/);
});
test('180 calendar selection, buckets, focus and peak click update feed filter',async t=>{
 const ctx=fixture(t);
 const {$,loadCalendar,loadReplay}=mount(ctx,'let replayEpoch','function sceneLabel','loadCalendar,loadReplay');
 $('recap-month').value='2026-12';await loadCalendar();
 $('heatmap').children[12].onClick();assert.equal($('day-scenes').children.length,2);
 $('recap-step').value='1';await loadReplay();
 $('replay-strip').children[0].focus();assert.match($('bin-focus').textContent,/发言 1 人/);
 await $('highlights').children[1].onClick();
 assert.equal($('history-window').value,'custom');assert.equal(new Date($('history-from').value).getTime(),ctx.start);
 assert.equal(new Date($('history-to').value).getTime(),ctx.start+59999);
});
test('190 report, comparison and viewer controls render Chinese labels',async t=>{
 const ctx=fixture(t);
 const seen=[];
 const mounted=mount(ctx,'const reportStamp','function chooseTab','');
 const {$,events}=mounted;
 const origRun=ctx.r.run.bind(ctx.r);
 ctx.r.run=(kind,p)=>{if(kind==='period')seen.push({part:p.get('part'),asOf:p.get('asOf')});return origRun(kind,p)};
 $('report-room').value=ctx.room;$('report-period').value='month';$('report-date').value='2026-12-07';
 await events['report-go']();assert.match(JSON.stringify($('report-result').children),/归档营收/);
 const aud=seen.find(x=>x.part==='audience'),cnt=seen.find(x=>x.part==='content');
 assert.ok(aud?.asOf&&cnt?.asOf&&aud.asOf===cnt.asOf,'audience and content must reuse summary asOf');
 await events['compare-go']();assert.match(JSON.stringify($('compare-result').children),/发言人数/);
 $('viewer-key').value='701';$('viewer-mode').value='uid';await events['viewer-go']();
 assert.match(JSON.stringify($('viewer-result').children),/UID 701/);
 assert.match($('audience-result').textContent,/上期留存率/);
 assert.match($('content-result').textContent,/蓝莓/);
 assert.match($('viewer-result').textContent,/出勤率/);
});

test('205 repeated SC values retain distinct rows and combined view expands past 50',t=>{
 const {highlightsSection}=mount(fixture(t),'const reportStamp','function chooseTab','highlightsSection');
 const row={room:'10201',time:1000,price:30,text:'加油',kind:'sc'};
 const scHighlights=Array.from({length:55},()=>({...row}));
 const section=highlightsSection({scHighlights,guardHighlights:[{...row,kind:'guard'}],highlights:scHighlights.slice(0,30)});
 assert.match(section.textContent,/全部 \(56\)/);
 assert.match(section.textContent,/展开全部（共 56 条/);
 const body=section.children.at(-1);
 assert.equal(body.textContent.split('加油').length-1,50);
 body.children[1].children[0].onClick();
 assert.equal(body.textContent.split('加油').length-1,56);
 assert.match(highlightsSection({highlights:[row,row]}).textContent,/全部 \(2\)/);
});
test('205 viewer context follows edited dates and resets on room change',async t=>{
 const {$,events,syncViewerContext,reportRoomChanged,setOrigin}=mount(fixture(t),'const reportStamp','function chooseTab',
   'syncViewerContext,reportRoomChanged,setOrigin:()=>{viewerReturn={period:"day"};viewerExact={to:1}}');
 $('viewer-key').value='';setOrigin();$('viewer-range').value='custom';$('viewer-from').value='2026-12-06';$('viewer-to').value='2026-12-07';
 await events['viewer-to']();
 assert.match($('viewer-context-text').textContent,/自定义范围（2026-12-06 至 2026-12-07）/);
 $('viewer-to').value='2026-12-01';await events['viewer-to']();
 assert.match($('viewer-result').textContent,/结束日期不能早于开始日期/);
 $('report-room').value='';await reportRoomChanged();syncViewerContext();
 assert.equal($('viewer-context').hidden,true);
 assert.equal($('viewer-range').value,'all');
 assert.equal($('viewer-from').value,'');assert.equal($('viewer-to').value,'');
});
