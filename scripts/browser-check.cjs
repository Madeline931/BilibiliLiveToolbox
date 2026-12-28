'use strict';
// Serve a test-only copy of the UI, with a synthetic room and no real account.
const fs=require('fs'),path=require('path'),os=require('os'),{spawn}=require('child_process');
const {fixture}=require('../tests/next-fixture.cjs');
async function exercise(){
 const el=id=>document.getElementById(id),tab=id=>document.querySelector('[data-tab="'+id+'"]').click();
 const choose=(id,v)=>{el(id).value=v;el(id).dispatchEvent(new Event('change'))};
 const wait=async (fn,label)=>{for(let i=0;i<180;i++){if(fn())return;await new Promise(resolve=>setTimeout(resolve,70))}throw Error(label)};
 try{
   await wait(()=>el('history-room').options.length>=2,'bootstrap');
   tab('settings');
   el('storage-options').open=true;el('audit').click();
   await wait(()=>el('audit-output').textContent.includes('chats_room'),'audit');
   tab('history');choose('history-room','10201');
   await wait(()=>el('history-scene').options.length>=3,'scenes');
   el('rollup').open=true;el('calculate-rollup').click();
   await wait(()=>el('rollup-result').textContent.includes('2 条弹幕'),'aggregate');
   choose('history-scene',el('history-scene').options[1].value);
   await wait(()=>el('replay-strip').children.length>0,'strip');
   el('replay-strip').children[0].click();
   await wait(()=>el('history-window').value==='custom','bucket filter');
   tab('reports');choose('report-date','2026-12-01');el('report-go').click();
   await wait(()=>el('report-result').textContent.includes('归档营收'),'period');
   el('tab-viewer').click();el('viewer-key').value='701';el('viewer-go').click();
   await wait(()=>el('viewer-result').textContent.includes('UID 701'),'viewer');
   await fetch('/__verdict?ok');
 }catch(e){await fetch('/__verdict?'+encodeURIComponent(e.message))}
}
async function main(){
 // Some managed Windows sessions close a standalone headless Edge at launch.
 const driver=process.env.TEST_PLAYWRIGHT==='1'?require('playwright').chromium:null;
 const box=fs.mkdtempSync(path.join(os.tmpdir(),'blt-ui-'));
 let release,app,edge,timer;
 try{
   const {dir}=fixture({after:f=>release=f});
   for(const folder of ['web','server'])fs.cpSync(path.resolve(folder),path.join(box,folder),{recursive:true});
   fs.copyFileSync('package.json',path.join(box,'package.json'));
   fs.appendFileSync(path.join(box,'web','app.mjs'),'\n;('+exercise.toString()+')();');
   process.env.NODE_PATH=path.resolve('node_modules');require('node:module').Module._initPaths();
   app=require(path.join(box,'server','main.cjs')).createApp({directory:dir,autostart:{status:async()=>({}),reconcile:async()=>{}},bilibili:{initialize:async()=>{},status:()=>({})}});
   const addr=await app.start(0);console.log('fixture started');
   const verdict=new Promise((resolve,reject)=>{
     timer=setTimeout(()=>reject(Error('UI timeout')),25000);
     app.server.prependListener('request',req=>{
       console.log(req.url.split('?')[0]);if(req.url.startsWith('/__verdict?'))req.url==='/__verdict?ok'?resolve():reject(Error(decodeURIComponent(req.url.slice(11))));
     });
   });
   if(driver){
     edge=await driver.launch({executablePath:process.env.TEST_BROWSER,headless:true,args:['--disable-gpu']});
     const page=await edge.newPage();
     await page.goto(addr+'/');
   }else{
   edge=spawn(process.env.TEST_BROWSER||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    ['--headless=new','--no-first-run','--disable-extensions','--disable-background-networking','--disable-sync','--disable-gpu','--user-data-dir='+path.join(box,'profile'),addr+'/'],
    {windowsHide:true,stdio:'ignore'});
   edge.once('exit',code=>console.log('test browser exit',code));
   }
   await verdict;console.log('UI PASS',require('../package.json').version);
 }finally{
   clearTimeout(timer);if(edge){if(driver)await edge.close();else edge.kill()}if(app)app.close();if(release)release();
   try{fs.rmSync(box,{recursive:true,force:true,maxRetries:4,retryDelay:200})}catch{console.warn('Test profile cleanup pending')}
 }
}
main().catch(e=>{console.error(e.message);process.exitCode=1});