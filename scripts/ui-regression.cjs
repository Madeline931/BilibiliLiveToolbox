'use strict';
const fs=require('node:fs');
const {chromium}=require('playwright');
const {fixture}=require('../tests/next-fixture.cjs');
const {createApp}=require('../server/main.cjs');
const assert=require('node:assert/strict'),path=require('node:path');
async function test(){
 let release,app,b;
 try{
 const {dir,a,start,ids}=fixture({after:f=>release=f});
 const room='90202',id=room+':'+start;
 const scene={id,room,startedAt:start,lastLiveAt:start+100000,endedAt:start+120000};
 const pushed=a.push({scenes:[scene],chats:['701','999'].map((uid,i)=>({
   uid,room,sceneId:id,time:start+1500+i,key:room+':dmid:'+uid,user:'跨房观众'+i,text:'蓝莓派'
 }))});
 assert.deepEqual(pushed.rejected,[]);
 // Two independent purchases share all display fields including timestamp.
 const scs=Array.from({length:55},(_,i)=>({room:'10201',sceneId:ids[0],
   key:'10201|sc|distinct'+i,uid:'701',user:'同名',kind:'sc',price:30,
   time:start+500+Math.min(53,i),text:'测试'+Math.min(53,i)}));
 assert.deepEqual(a.push({records:scs}).rejected,[]);
 app=createApp({directory:dir,autostart:{status:async()=>({}),reconcile:async()=>{}},bilibili:{initialize:async()=>{},status:()=>({})}});
 const addr=await app.start(0);
 b=await chromium.launch({executablePath:process.env.TEST_BROWSER||undefined,headless:true,args:['--disable-gpu','--disable-dev-shm-usage']});
 console.log('Chromium',b.version());
 const page=await b.newPage({viewport:{width:1440,height:1000}}),errors=[];
 page.setDefaultTimeout(5800);
 page.on('console',m=>{if(m.type()==='error'&&/Content Security Policy|Refused to (apply|execute)/i.test(m.text()))errors.push(m.text())});
 page.on('pageerror',e=>{console.error(e.message);errors.push(e.message)});
 await page.route('**/*',r=>new URL(r.request().url()).origin===new URL(addr).origin?r.continue():r.abort());
 const status=fs.readFileSync(path.join(__dirname,'../src-tauri/src/storage-status.js'),'utf8');
 const loading=fs.readFileSync(path.join(__dirname,'../web/loading.html'),'utf8');
 await page.setContent(loading.replace('<main>','<script>'+status.replace('__STORAGE_TEXT__','正在检查归档')+status.replace('__STORAGE_TEXT__','正在复制归档')+'</script><main>'));
 await page.locator('#storage-status').filter({hasText:'正在复制归档'}).waitFor();
 await page.addScriptTag({content:status.replace('__STORAGE_TEXT__','正在校验归档')});
 assert.equal(await page.locator('#storage-status').textContent(),'正在校验归档');
 console.log('PASS loading page DOMContentLoaded latest stage');
 await page.goto(addr);
 const el=id=>page.locator('#'+id),tab=name=>page.locator('[data-tab="'+name+'"]').click();
 const wait=async(id,str)=>{await el(id).filter({hasText:str}).waitFor({state:'visible'});console.log('PASS',id,str)};
 await tab('settings');
 await page.locator('#storage-options summary').click();
 await el('audit').click();await wait('audit-output','chats_room');
 await tab('history');await el('history-room').selectOption('10201');
 await page.locator('#rollup summary').click();
 await el('calculate-rollup').click();await wait('rollup-result','2 条弹幕');
 await el('history-scene').selectOption({index:1});
 await page.locator('#replay-strip > *').first().click();
 await page.waitForFunction(()=>document.querySelector('#history-window').value==='custom');console.log('PASS replay time filter');
 // Hold the result until the user has cleared the room.
 let resume,seen;
 const gate=new Promise(r=>resume=r),started=new Promise(r=>seen=r);
 await page.route('**/api/aggregate?*',async route=>{const response=await route.fetch();seen();await gate;await route.fulfill({response})},{times:1});
 await el('calculate-rollup').click();await started;
 await el('history-room').selectOption('');
 const returned=page.waitForResponse(r=>r.url().includes('/api/aggregate?'));
 resume();await returned;await page.waitForTimeout(160);
 assert.equal(await el('rollup-result').innerText(),'','Previous room overwrote cleared selection');
 console.log('PASS late response discarded');
 await el('history-room').selectOption('10201');
 await tab('reports');await wait('report-result','归档营收');
 assert.equal(await el('report-period').inputValue(),'month');
 await el('report-date').fill('2026-12-06');
 for(const period of ['week','month','year']){
   await el('report-period').selectOption(period);
   await Promise.all([page.waitForResponse(r=>r.url().includes('/api/period?')&&r.status()===200),el('report-go').click()]);
   await wait('report-result','归档营收');
 }
 await el('tab-compare').click();
 const boxes=page.locator('#compare-list input');await boxes.nth(0).check();await boxes.nth(1).check();
 await el('compare-go').click();await wait('compare-result','发言人数');
 await el('tab-viewer').click();
 await el('viewer-key').fill('701');await el('viewer-go').click();await wait('viewer-result','UID 701');
 await el('viewer-mode').selectOption('name');await el('viewer-key').fill('同名');
 await Promise.all([page.waitForResponse(r=>r.url().includes('/api/viewer?')&&r.url().includes('name=')&&r.ok()),el('viewer-go').click()]);
 await wait('viewer-result','同名');
 await el('viewer-mode').selectOption('uid');
 await el('viewer-key').fill('70');
 await wait('viewer-suggestions','UID 701');
 await el('viewer-key').press('ArrowDown');await el('viewer-key').press('Enter');
 await wait('viewer-result','UID 701');
 await el('viewer-scope').selectOption('all');await wait('viewer-result','跨房间足迹');
 await wait('viewer-result','90202');
 await el('tab-compare').click();
 await el('pick-none').click();assert.equal(await el('compare-go').isDisabled(),true);
 await el('pick-recent').click();assert.equal(await page.locator('#compare-list input:checked').count(),2);
 await el('scene-filter').fill('2026-12-06');assert.equal(await page.locator('#compare-list label:visible').count(),1);
 await el('compare-go').click();await wait('compare-result','发言人数');
 await el('compare-metric').selectOption('interaction');await wait('compare-result','分钟峰值');
 await page.locator('#compare-result button.sort-column').first().click();
 await el('compare-mode').selectOption('rooms');
 await page.locator('#compare-rooms input[value="90202"]').check();
 await el('compare-go').click();await wait('compare-result','全部交集 1 人');
 await wait('compare-result','50.0%');await wait('compare-result','100.0%');
 await el('tab-period').click();await wait('audience-result','发言榜');
 await page.locator('#audience-result button.user').first().click();await wait('viewer-result','UID 701');
 await el('tab-period').click();
 await el('report-comparison').selectOption('elapsed');await wait('report-result','归档营收');
 await el('sidebar-collapse').click();await el('sidebar-expand').click();
 for(const colorScheme of ['dark','light']){
   await page.emulateMedia({colorScheme});
   await page.waitForFunction(s=>document.documentElement.dataset.theme===s,colorScheme);
   for(const width of [1440,940,680,420]){
     await page.setViewportSize({width,height:940});
     for(const part of ['period','viewer','compare']){
       await el('tab-'+part).click();
       const dims=await page.evaluate(()=>[document.documentElement.scrollWidth,window.innerWidth]);
       assert.ok(dims[0]<=dims[1]+1,JSON.stringify({part,colorScheme,width,dims}));
       if(part==='viewer'){
         const overlaps=await page.evaluate(()=>{
           const a=document.getElementById('viewer-key').getBoundingClientRect(),b=document.getElementById('viewer-scope').getBoundingClientRect();
           return a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top;
         });
         assert.equal(overlaps,false,'Viewer input must not cover scope');
       }
       if(process.env.UI_CAPTURE&&((width===1440&&colorScheme==='dark')||(width===420&&colorScheme==='light'))){
         await page.screenshot({path:path.join(process.env.UI_CAPTURE,part+'-'+width+'.png')});
       }
     }
   }
 }
 await el('tab-period').click();
 await el('report-period').selectOption('day');await wait('audience-result','贡献榜');
 const rank=page.locator('#audience-result button.user').first();
 await rank.scrollIntoViewIfNeeded();
 const y=await page.evaluate(()=>window.scrollY);
 await rank.click();await wait('viewer-result','UID 701');
 await wait('viewer-result','全部 (56)');
 const highlightRows=page.locator('.highlights-table tbody tr');
 assert.equal(await highlightRows.count(),50);
 await page.locator('.highlight-more button').click();
 assert.equal(await highlightRows.count(),56);
 await el('viewer-to').fill('2026-12-07');
 await wait('viewer-result','统计范围 2026-12-06 至 2026-12-07');
 assert.match(await el('viewer-context-text').innerText(),/自定义范围（2026-12-06 至 2026-12-07）/);
 await el('viewer-back').click();
 await page.waitForFunction(old=>Math.abs(window.scrollY-old)<2,y);
 await page.locator('#audience-result button.user').last().click();
 await wait('viewer-result','UID 701');
 await el('report-room').selectOption('90202');
 assert.equal(await el('viewer-context').isVisible(),false);
 assert.equal(await el('viewer-range').inputValue(),'all');
 assert.equal(await el('viewer-key').inputValue(),'');
 console.log('PASS 205 day ranking, 50/56 records, date edit, return scroll and room reset');
 console.log('PASS search, scope, shortcuts, filter, sort, matrix, rank navigation, sidebar, 24 theme/width/tab layouts');
 assert.deepEqual(errors,[]);
 }finally{await b?.close();app?.close();release?.()}
}
test().catch(e=>{console.error(e);process.exitCode=1});
