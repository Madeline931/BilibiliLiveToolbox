'use strict';
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {snapshot}=require('../server/archive-tools.cjs');
const {run}=require('./frozen-lab.cjs');
async function main(){
 const base=path.resolve(process.argv[2]);
 const disk=fs.statfsSync(os.tmpdir());
 if(disk.bsize*disk.bavail<12*1024**3)throw Error('模拟测试需 12 GiB 临时空间');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'blt-synthetic-192-'));
 try{
   const file=path.join(dir,'seed.sqlite');
   execFileSync(process.execPath,[path.join(__dirname,'seed-lab.cjs'),base,file,'2180000','--skewed'],{windowsHide:true,stdio:'inherit'});
   console.log('snapshot');
   const copy=await snapshot(file,dir);
   console.log('check',copy.bytes);
   const result=await run(path.join(dir,copy.file));
   for(const row of [result.before,result.after]){
     assert.deepEqual([row.scenes,row.chats,row.unended,row.eventOverruns,row.unassigned],[88,2180000,7,9,176]);
     assert.equal(row.revenue.reduce((total,r)=>total+Math.round(r.yuan*100),0),7057600);
   }
   assert.equal(result.profile.largestRoomChats,1270000);
   assert.equal(result.profile.year.chats,1270000);
   fs.writeFileSync(path.resolve(__dirname,'../validation/scale-192.json'),JSON.stringify({synthetic:true,...result},null,2));
   console.log('PASS',result.profile.cold,result.profile.warm,result.profile.precompute);
 }finally{fs.rmSync(dir,{recursive:true,force:true,maxRetries:8})}
}
main().catch(error=>{console.error(error);process.exitCode=1});
