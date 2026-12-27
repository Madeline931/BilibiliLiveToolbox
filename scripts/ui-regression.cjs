'use strict';
const fs=require('node:fs');
const {chromium}=require('playwright');
const {fixture}=require('../tests/next-fixture.cjs');
const {createApp}=require('../server/main.cjs');
const assert=require('node:assert/strict'),path=require('node:path');
async function test(){
 let release,app,b;
 try{
 const {dir}=fixture({after:f=>release=f});
 app=createApp({directory:dir,autostart:{status:async()=>({}),reconcile:async()=>{}},bilibili:{initialize:async()=>{},status:()=>({})}});
 const addr=await app.start(0);
 b=await chromium.launch({executablePath:process.env.TEST_BROWSER||undefined,headless:true,args:['--disable-gpu','--disable-dev-shm-usage']});
 console.log('Chromium',b.version());
 const page=await b.newPage({viewport:{width:1440,height:1000}}),errors=[];
 page.setDefaultTimeout(5800);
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
 await tab('reports');await el('report-date').fill('2026-12-06');
 for(const period of ['week','month','year']){
   await el('report-period').selectOption(period);
   await Promise.all([page.waitForResponse(r=>r.url().includes('/api/period?')&&r.status()===200),el('report-go').click()]);
   await wait('report-result','归档营收');
 }
 const boxes=page.locator('#compare-list input');await boxes.nth(0).check();await boxes.nth(1).check();
 await el('compare-go').click();await wait('compare-result','发言人数');
 await el('viewer-key').fill('701');await el('viewer-go').click();await wait('viewer-result','UID 701');
 await el('viewer-mode').selectOption('name');await el('viewer-key').fill('同名');
 await Promise.all([page.waitForResponse(r=>r.url().includes('/api/viewer?')&&r.url().includes('name=')&&r.ok()),el('viewer-go').click()]);
 await wait('viewer-result','同名');
 assert.deepEqual(errors,[]);
 }finally{await b?.close();app?.close();release?.()}
}
test().catch(e=>{console.error(e);process.exitCode=1});
