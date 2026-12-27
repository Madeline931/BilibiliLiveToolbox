'use strict';
// Exclusively for the fixture created by seed-lab.cjs --scale. Never start a service on a user backup.
const {scan,hash,inspectSource}=require('./frozen-lab.cjs');
const {compare,readable}=require('../server/archive-tools.cjs');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
function inspect(file){
 const db=readable(file);
 try{
   assert.equal(db.prepare("SELECT count(*) n FROM scenes WHERE title LIKE '模拟直播%'".replace('title',"json_extract(payload,'$.title')")).get().n,88);
   assert.equal(db.prepare("SELECT count(*) n FROM monitored_rooms").get().n,0);
   assert.equal(db.prepare("SELECT count(*) n FROM metadata WHERE key='lan' AND value='1'").get().n,0);
   return scan(db);
 }finally{db.close()}
}
async function child(dir){
 assert.ok(path.basename(dir).startsWith('blt-sim-')&&fs.existsSync(path.join(dir,'.fixture')));
 const stages=[],start=performance.now();
 const app=require('../server/main.cjs').createApp({directory:dir,onStorage:s=>stages.push(s),
  autostart:{status:async()=>({supported:false}),reconcile:async()=>{}},bilibili:{initialize:async()=>{},status:()=>({})}});
 try{
   const url=await app.start(0),health=await (await fetch(url+'/api/health')).json();
   assert.ok(health.ready);
   const r=await fetch(url+'/api/storage',{headers:{'X-Toolbox-Token':app.token}});
   assert.equal((await r.json()).dir,path.join(dir,'new'));
   console.log(JSON.stringify({stages,version:health.version,healthy:true,ms:+(performance.now()-start).toFixed(2)}));
 }finally{app.close()}
}
async function parent(source){
 const stat=inspectSource(source);
 assert.equal(stat.size,1685602304,'only the test fixture is supported');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'blt-sim-'));
 try{
  const file=path.join(dir,'archive.sqlite'),target=path.join(dir,'new');
  fs.copyFileSync(source,file,fs.constants.COPYFILE_EXCL);
  const h=await hash(source);assert.equal(await hash(file),h);
  const expected=inspect(file);console.log('baseline',JSON.stringify(expected.summary));
  fs.writeFileSync(path.join(dir,'.fixture'),'synthetic');
  require('../server/storage.cjs').storage(dir).plan({action:'move',target,confirm:true});
  for(let i=0;i<3;i++){
    const detail=JSON.parse(execFileSync(process.execPath,[__filename,'--child',dir],{encoding:'utf8',timeout:180000}));
    assert.deepEqual(detail.stages,i?[]:['prepare','copy','verify','done']);
    const actual=inspect(path.join(target,'archive.sqlite'));
    compare(expected.base,actual.base);assert.equal(expected.edges,actual.edges);
    console.log(i?'restart-'+i:'switch',JSON.stringify({...detail,...actual.summary}));
  }
  assert.equal(await hash(source),h);console.log('PASS 3 processes, 8 table digests, unchanged frozen input');
 }finally{fs.rmSync(dir,{recursive:true,force:true,maxRetries:6})}
}
(process.argv[2]==='--child'?child(process.argv[3]):parent(process.argv[2])).catch(e=>{console.error(e.message);process.exitCode=1});
