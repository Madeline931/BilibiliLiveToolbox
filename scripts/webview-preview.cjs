'use strict';
// For an isolated-preview build only. Use a unique, empty WebView profile.
const {chromium}=require('playwright');
const {spawn}=require('node:child_process');
const {once}=require('node:events');
const path=require('node:path'),fs=require('node:fs'),os=require('node:os'),assert=require('node:assert/strict');
const {setTimeout:wait}=require('node:timers/promises');
async function run(){
 const out=fs.realpathSync(process.argv[2]),tmp=fs.realpathSync(os.tmpdir());
 if(!out.startsWith(tmp+path.sep))throw Error('Only temporary isolated preview builds');
 const profile=fs.mkdtempSync(path.join(tmp,'webview-lab-'));
 const exe=path.join(profile,'BiliLab.exe');
 fs.copyFileSync(path.join(out,'bilibili-live-toolbox.exe'),exe);
 fs.copyFileSync(path.join(out,'WebView2Loader.dll'),path.join(profile,'WebView2Loader.dll'));
 fs.copyFileSync(path.resolve('src-tauri/binaries/BiliPreview.exe'),path.join(profile,'BiliLabServer.exe'));
 const cp=spawn(exe,['--lab-window','--minimized'],{cwd:profile,windowsHide:true,stdio:'inherit',env:{...process.env,LOCALAPPDATA:profile,TOOLBOX_DATA_DIR:profile,BLT_PREVIEW_PROFILE:profile,WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:'--remote-debugging-port=0 --remote-debugging-address=127.0.0.1 --disable-background-networking'}});
 const exit=once(cp,'exit');
 let browser;
 try{
  const find=()=>fs.readdirSync(profile,{recursive:true}).find(x=>path.basename(x)==='DevToolsActivePort');
  for(let n=0;n<300&&!find()&&cp.exitCode===null;n++)await wait(100);
  if(!find())console.log('WebView status',fs.readdirSync(profile),fs.readdirSync(path.join(profile,'WebView'),{throwIfNoEntry:false})?.slice(0,10));
  if(!find())throw Error('No WebView test endpoint, exit='+cp.exitCode);
  const [port,ws]=fs.readFileSync(path.join(profile,find()),'utf8').trim().split(/\r?\n/);
  assert.match(ws,/^\/devtools\/browser\/[0-9a-f-]+$/);
  browser=await chromium.connectOverCDP('ws://127.0.0.1:'+Number(port)+ws,{timeout:12000});
  const ctx=browser.contexts()[0],page=ctx.pages()[0]||await ctx.waitForEvent('page',{timeout:12000});
  page.setDefaultTimeout(15000);
  await page.waitForURL(/^http:\/\/127\.0\.0\.1:\d+\//);
  await page.locator('#replay-strip button').first().waitFor();
  assert.equal(await page.locator('#bookmark-add').isVisible(),false);
  await page.locator('#pulse-axis').selectOption('online');
  await page.locator('#pulse-line svg').waitFor();
  await page.locator('[data-tab="reports"]').click();
  await page.locator('#report-result').filter({hasText:'在线峰值'}).waitFor();
  await page.locator('#tab-viewer').click();
  await page.locator('#viewer-key').fill('701');
  await page.locator('#viewer-go').click();
  await page.locator('#viewer-result').filter({hasText:'UID 701'}).waitFor();
  console.log('Tauri WebView2 PASS | read-only, replay, online curve, period, viewer');
 }finally{
  if(browser)await browser.close().catch(()=>{});
  if(cp.exitCode===null)cp.kill();
  await exit;
  fs.rmSync(profile,{recursive:true,force:true,maxRetries:15,retryDelay:200});
 }
}
run().catch(e=>{console.error(e);process.exitCode=1});
