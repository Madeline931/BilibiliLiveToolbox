'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {inspectSource}=require('../scripts/frozen-lab.cjs');
const root=path.resolve(__dirname,'..');
const read=f=>fs.readFileSync(path.join(root,f),'utf8');
test('194 offline tool refuses UNC paths before any lookup',()=>{
 for(const prefix of ['\\\\example.invalid\\backup\\','//example.invalid/backup/'])
   assert.throws(()=>inspectSource(prefix+'archive-20261227-190000-aabbccddeeff.sqlite'),/本机/);
});
test('194 hardlinks and leftover journals cannot be accepted as frozen snapshots',t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'blt-input-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const src=path.join(dir,'archive-20261227-190000-aabbccddeeff.sqlite');
 fs.writeFileSync(src,'fixture');
 for(const suffix of ['-journal','-shm','-wal']){
   fs.writeFileSync(src+suffix,'');
   assert.throws(()=>inspectSource(src),/日志/);
   fs.unlinkSync(src+suffix);
 }
 fs.linkSync(src,src+'.hardlink');
 assert.throws(()=>inspectSource(src),/链接/);
});
test('194 static contract: preview supervisor, creation deadline and close behavior stay preview-only',()=>{
 const rust=read('src-tauri/src/main.rs'),host=read('src-tauri/src/preview.rs');
 assert.match(rust,/#\[cfg\(feature="isolated-preview"\)\]\s*mod preview;/);
 assert.ok(rust.indexOf('timer.send(())')<rust.indexOf('command.spawn()?'));
 assert.match(rust,/CloseRequested[\s\S]*?cfg!\(feature="isolated-preview"\)[\s\S]*?exit\(0\)[\s\S]*?prevent_close\(\)/);
 assert.match(host,/fs::create_dir\(&dir\)\?;[\s\S]+child\.wait\(\)[\s\S]+cleanup\(&dir\)/);
 assert.doesNotMatch(host,/read_dir|toolbox-server\.exe/);
 assert.match(host,/recv_timeout\(Duration::from_secs\(45\)\)/);
});
test('194 standalone archive checker has no UI entry, and checks the same compiled reader',()=>{
 const entry=read('scripts/frozen-entry.cjs');
 assert.doesNotMatch(entry,/createApp|server\/main|autostart\.cjs/);
 assert.match(entry,/process\.send/);
 assert.match(entry,/flag:'wx'/);
 assert.match(read('scripts/build-sidecar.cjs'),/frozen\?\[\]:\['index.html'/);
 assert.match(read('scripts/frozen-lab.cjs'),/reader:require\('\.\.\/server\/reader\.cjs'\)/);
});
