'use strict';
// Only accepts an independent fixture. Never open the source for writes.
const fs=require('fs'),path=require('path'),os=require('os'),assert=require('node:assert/strict');
const {Archive}=require('../server/db.cjs'),{reader}=require('../server/reader.cjs');
async function main(){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'blt-review-'));
 try{
 const file=path.join(dir,'archive.sqlite');
 fs.copyFileSync(process.argv[2],file,fs.constants.COPYFILE_EXCL);
 const a=new Archive(file),r=reader(a,file),p=new URLSearchParams({room:'200000'});
 const report={version:require('../package.json').version,fixture:'synthetic v1.6.6',node:process.version};
 try{
 report.audit=await r.run('audit',p);
 const expected=a.one("SELECT count(*) n,count(distinct uid) people FROM chats WHERE room=? AND sceneId!='unassigned'",p.get('room'));
 for(const phase of ['cold','warm']){
   const start=performance.now(),result=await r.run('aggregate',p);
   report[phase]={ms:+(performance.now()-start).toFixed(2),messages:result.total,people:result.uniqueUsers,hits:result.cached};
   assert.equal(result.total,expected.n);assert.equal(result.uniqueUsers,expected.people);
 }
 const scene=a.one("SELECT id FROM scenes WHERE room='200000' ORDER BY startedAt LIMIT 1").id;
 const startReplay=performance.now(),replay=await r.run('replay',new URLSearchParams({room:'200000',scene}));
 report.replay={ms:performance.now()-startReplay,bins:replay.bins.length,chats:replay.bins.reduce((n,b)=>n+b.chats,0)};
 assert.equal(report.replay.chats,3999);
 const from=a.one("SELECT min(startedAt) n FROM scenes").n;
 const startYear=performance.now();
 const year=await r.run('period',new URLSearchParams({room:'200000',date:require('../server/replay.cjs').dateKey(from),period:'year'}));
 report.annual={ms:performance.now()-startYear,chats:year.chats,speakers:year.speakers,orders:year.orders};
 assert.equal(year.chats,a.one("SELECT count(*) n FROM chats WHERE room='200000' AND sceneId!='unassigned' AND time>=? AND time<?",year.from,year.to).n);
 // Extra version-specific checks
 report.before=a.one('SELECT count(*) n,round(sum(price),2) revenue FROM records');
 }finally{r.close();a.close()}
 const b=new Archive(file);
 try{assert.deepEqual(b.one('SELECT count(*) n,round(sum(price),2) revenue FROM records'),report.before);report.reopen=true}finally{b.close()}
 fs.writeFileSync('validation/benchmark.json',JSON.stringify(report,null,2));
 console.log(report.cold,report.warm,report.before);
 }finally{fs.rmSync(dir,{recursive:true,force:true,maxRetries:5})}
}
main().catch(e=>{console.error(e);process.exitCode=1});