'use strict';
// Check a cross-built, non-minified x64 preview and exercise the matching JS with host Node.
const path=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const root=path.resolve(__dirname,'..');
const pe=fs.readFileSync(process.argv[2]);
const bundle=require('esbuild').buildSync({absWorkingDir:root,entryPoints:['server/main.cjs'],bundle:true,write:false,
 define:{BLT_PREVIEW:'true'},platform:'node',target:'node24',format:'cjs',external:['bufferutil','utf-8-validate']}).outputFiles[0].contents;
function at(name,b){
 const offset=pe.indexOf(b);
 assert.ok(offset>=0,'missing '+name);
 console.log('MATCH',name,b.length,'bytes, PE offset',offset);
 return offset;
}
const offset=at('preview JS',bundle);
for(const file of ['server/schema.sql','web/index.html','web/app.mjs','web/export.mjs','web/style.css','web/words.mjs','web/original-tiers.css'])at(file,fs.readFileSync(path.join(root,file)));
const temp=path.join(root,'server','preview-check-'+require('node:crypto').randomUUID()+'.cjs');
// Run only after exact byte equality with a fresh build. The OS loader and SEA container stay untested.
fs.writeFileSync(temp,pe.subarray(offset,offset+bundle.length),{flag:'wx'});
try{
 for(const flags of [['--desktop'],[]])execFileSync(process.execPath,[path.join(root,'scripts/verify-preview.cjs'),temp,...flags],{stdio:'inherit',timeout:45000});
}finally{fs.unlinkSync(temp)}
