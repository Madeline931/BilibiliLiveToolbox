'use strict';
// Exercise the packaged read-only SEA, never the installed desktop service.
const {chromium}=require('playwright');
const {spawn}=require('node:child_process');
const {once}=require('node:events');
const path=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict');
async function run(){
 const cp=spawn(path.resolve('src-tauri/binaries/BiliPreview.exe'),['--check-preview','--multi-room'],{windowsHide:true,stdio:['pipe','pipe','inherit']});
 const exit=once(cp,'exit');
 let b;
 try{
  const addr=await new Promise((resolve,reject)=>{
   const timer=setTimeout(()=>reject(Error('Preview timeout')),30000);
   let out='';
   cp.stdout.on('data',chunk=>{out+=chunk;const url=out.match(/PREVIEW (http:\/\/127\.0\.0\.1:\d+)/);if(url){clearTimeout(timer);resolve(url[1])}});
   cp.once('exit',()=>{clearTimeout(timer);reject(Error('Preview exited'))});
  });
  b=await chromium.launch({executablePath:process.env.TEST_BROWSER,headless:true,args:['--disable-gpu']});
  const page=await b.newPage(),errors=[];
  page.setDefaultTimeout(12000);
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',r=>new URL(r.request().url()).origin===addr?r.continue():r.abort());
  await page.goto(addr);
  const el=id=>page.locator('#'+id);
  await page.locator('#notebook summary').click();
  await el('marks').filter({hasText:'模拟书签'}).waitFor();
  assert.equal(await el('bookmark-add').isVisible(),false);
  assert.equal(await el('scene-note').isEditable(),false);
  await el('pulse-axis').selectOption('watched');
  await page.locator('#pulse-line svg').waitFor();
  await page.locator('[data-tab="reports"]').click();
  const date=new Date(Date.now()+28800000-86400000).toISOString().slice(0,10);
  await el('report-date').fill(date);await el('report-go').click();
  await el('content-result').filter({hasText:'本期内容统计'}).waitFor();
  await page.locator('#content-result button.user').first().waitFor();
  await page.locator('#audience-result button.user').first().waitFor();
  await el('export-format').selectOption('png');
  const [dl]=await Promise.all([page.waitForEvent('download'),el('export-report').click()]);
  const buf=fs.readFileSync(await dl.path());
  assert.equal(buf.readUInt32BE(16),1560);
  if(process.env.PREVIEW_SAMPLE)fs.writeFileSync(process.env.PREVIEW_SAMPLE,buf);
  await page.locator('#content-result button.user').first().click();
  await el('terms-result').filter({hasText:'峰值'}).waitFor();
  assert.deepEqual(errors,[]);
  console.log('SEA Preview Edge PASS | read-only, annotations, watched curve, rank to trend, PNG',buf.readUInt32BE(16),buf.readUInt32BE(20));
 }finally{
  if(b)await b.close();
  cp.stdin.end();
  const timer=setTimeout(()=>cp.kill(),10000);
  try{await exit}finally{clearTimeout(timer)}
 }
}
run().catch(e=>{console.error(e);process.exitCode=1});
