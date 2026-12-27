'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {fixture}=require('./next-fixture.cjs');
const src=fs.readFileSync(path.join(__dirname,'../web/app.mjs'),'utf8');
const html=fs.readFileSync(path.join(__dirname,'../web/index.html'),'utf8');
function mount(ctx,first,end,expose){
 const nodes=new Map(),events={};
 const node=(tag,attrs,...kids)=>({tag,...attrs,children:kids,style:{},replaceChildren(...c){this.children=c},addEventListener(k,f){this[k]=f},scrollIntoView(){},dispatchEvent(){}});
 const $=id=>{assert.ok(html.includes('id="'+id+'"'),id);if(!nodes.has(id))nodes.set(id,node('div',{}));return nodes.get(id)};
 const t=(id,value)=>$(id).textContent=value;
 const state={historyRoom:ctx.room,scene:ctx.ids[0],historyScenes:ctx.a.scenes(ctx.room)};
 const api=uri=>{const u=new URL(uri,'http://localhost');return ctx.r.run(u.pathname.slice(5),u.searchParams)};
 const helpers={$,node,t,state,api,money:new Intl.NumberFormat('zh-CN'),url:(u,p)=>u+'?'+new URLSearchParams(p),
   action:(id,f)=>events[id]=f,sceneLabel:s=>s.id,fail:e=>{throw e},refreshHistory:async()=>{},resetRank(){},fillAmounts(){},
   opt:(value,label)=>node('option',{value},label),beijingTime:t=>String(t)};
 const chunk=src.slice(src.indexOf(first),src.indexOf(end,src.indexOf(first)));
 return {...helpers,events,...Function(...Object.keys(helpers),chunk+';return {'+expose+'} ')(...Object.values(helpers))};
}
test('170 rendered cross-scene output and storage audit use the selected room',async t=>{
 const {$,events}=mount(fixture(t),'async function storagePanel','function resetRank','');
 await events['calculate-rollup']();assert.match($('rollup-result').textContent,/2 条弹幕/);
 await events.audit();assert.match($('audit-output').textContent,/chats_room/);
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