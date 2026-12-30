'use strict';

// Only the SQLite backup API reads the live database. Every migration runs
// against an expendable second copy of a published, checked snapshot.
const fs = require('node:fs');
const path = require('node:path');
const {randomUUID, createHash} = require('node:crypto');
const {DatabaseSync, backup} = require('node:sqlite');
const {Archive} = require('./db.cjs');
const {inspectArchive} = require('./diagnostics.cjs');
const {version} = require('../package.json');
const pattern = /^archive-(?:auto-)?\d{8}-\d{6}-[a-f0-9]{12}\.sqlite$/;
const one = (db,sql) => db.prepare(sql).get();
function readable(file) {
    const db = new DatabaseSync(file,{readOnly:true,timeout:5000});
    try {
        db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF');
        for (const table of ['scenes','chats','records','metadata','deletions']) {
            if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table)) {
                throw Error('数据库缺少工具箱归档表 '+table);
            }
        }
        return db;
    } catch(e) { db.close(); throw e; }
}
function requireSpace(dir, bytes) {
    const {bavail,bsize} = fs.statfsSync(dir);
    const required = Math.ceil(bytes * 1.1) + 64*1024*1024;
    if (bavail*bsize < required) throw Error('可用空间不足，至少需要 '+Math.ceil(required/1048576)+' MiB');
}
function verify(db,full=true) {
    db.exec('PRAGMA cache_size=-98304; PRAGMA mmap_size=2147483648');
    const result=db.prepare(full?'PRAGMA integrity_check(10)':'PRAGMA quick_check(10)').all();
    if(result.length!==1 || Object.values(result[0])[0]!=='ok') throw Error('SQLite 完整性检查失败，请保留原库并检查磁盘。');
    if(one(db,'PRAGMA foreign_key_check')) throw Error('外键校验未通过');
}
function stats(db) {
    const r = one(db,`SELECT (SELECT count(*) FROM scenes) AS scenes,
        (SELECT count(*) FROM chats) AS chats,(SELECT count(*) FROM records) AS records,
        (SELECT count(*) FROM chats WHERE sceneId='unassigned') +
        (SELECT count(*) FROM records WHERE sceneId='unassigned') AS unassigned,
        (SELECT count(*) FROM deletions) AS deletions`);
    const revenue=db.prepare("SELECT kind,count(*) AS n,round(coalesce(sum(price),0),4) AS yuan FROM records GROUP BY kind ORDER BY kind").all();
    return {...r,revenue};
}
function checkDirectory(dir) {
    const info=fs.lstatSync(dir);
    if(info.isSymbolicLink() || !info.isDirectory())throw Error('备份目录必须是普通目录');
}
function available(dir) {
    if(!fs.existsSync(dir))return [];
    checkDirectory(dir);
    return fs.readdirSync(dir,{withFileTypes:true}).filter(e=>e.isFile()&&pattern.test(e.name)).map(e=>{
        const s=fs.statSync(path.join(dir,e.name));return {file:e.name,auto:e.name.startsWith('archive-auto-'),bytes:s.size,created:s.mtimeMs};
    }).sort((a,b)=>b.created-a.created);
}
function select(dir,name) {
    if(typeof name!=='string'||!pattern.test(name)) throw Error('请选择已有的归档备份');
    checkDirectory(dir);
    const file=path.join(dir,name);
    if(!fs.lstatSync(file).isFile())throw Error('备份文件不可用');
    return file;
}
function cleanup(file) {
    for(const suffix of ['','-shm','-wal','-journal']) {
        try{fs.unlinkSync(file+suffix)}catch(e){if(e.code!=='ENOENT')throw e}
    }
}
function stamp() {
    const d=new Date();
    return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,19).replace(/[-:]/g,'').replace('T','-');
}
async function snapshot(source,dir,progress=()=>{},auto=false) {
    fs.mkdirSync(dir,{recursive:true,mode:0o700});
    checkDirectory(dir);
    const name=(auto?'archive-auto-':'archive-')+stamp()+'-'+randomUUID().slice(-12)+'.sqlite';
    const final=path.join(dir,name),stage=final+'.partial';
    const db=readable(source);
    let made=false;
    try{
        try{
            db.exec('BEGIN');
            const bytes=one(db,'PRAGMA page_count').page_count*one(db,'PRAGMA page_size').page_size;
            requireSpace(dir,bytes);
            const fd=fs.openSync(stage,'wx',0o600);made=true;fs.closeSync(fd);
            let last=-1;
            await backup(db,stage,{rate:512,progress({totalPages,remainingPages}){
                const pct=Math.floor(100*(totalPages-remainingPages)/Math.max(totalPages,1));
                if(pct!==last){last=pct;progress('复制归档',pct)}
            }});
        }finally{db.close()}
        progress('快速校验备份',100);
        // Convert only the private destination to a single portable file.
        const dest=new DatabaseSync(stage);
        try{
            if(one(dest,'PRAGMA journal_mode=DELETE').journal_mode!=='delete')throw Error('无法生成独立备份文件');
            verify(dest,auto);
        }finally{dest.close()}
        const fd=fs.openSync(stage,'r+');
        try{fs.fsyncSync(fd)}finally{fs.closeSync(fd)}
        checkDirectory(dir);
        if(fs.existsSync(final))throw Error('同名备份已存在');
        fs.renameSync(stage,final);made=false;
        return {file:name,bytes:fs.statSync(final).size,quickCheck:'ok'};
    }finally{if(made)cleanup(stage)}
}
function digest(db,table) {
    const hash=createHash('sha256');
    // Iterate in stable row order without materialising the complete archive.
    // The migration only appends evidence to scene payloads; the original
    // endpoints, revision and coverage must remain identical.
    const columns=table==='scenes'?
        "id,room,startedAt,lastLiveAt,endedAt,revision,json_extract(payload,'$.coverage')":
        db.prepare('PRAGMA table_info('+table+')').all().map(c=>'"'+c.name.replaceAll('"','""')+'"').join(',');
    const q=db.prepare('SELECT json_array('+columns+') AS row FROM '+table+' ORDER BY rowid');
    for (const {row} of q.iterate()) hash.update(row).update('\n');
    return hash.digest('hex');
}
function baseline(db) {
    const hashes={};
    for(const table of ['scenes','chats','records','deletions','deletion_keys','settings','custom_dict','monitored_rooms']){
        hashes[table]=digest(db,table);
    }
    const additional={};for(const t of ['scene_metrics','scene_annotations','scene_bookmarks','scene_events'])if(db.prepare('SELECT 1 FROM sqlite_master WHERE name=?').get(t))additional[t]=digest(db,t);
 return {stats:stats(db),hashes,additional};
}
function compare(expected,actual) {
    const changed=Object.keys(expected.hashes).filter(k=>expected.hashes[k]!==actual.hashes[k]);
    for(const [key,hash] of Object.entries(expected.additional||{}))if(hash!==actual.additional?.[key])changed.push(key);
 if(changed.length||JSON.stringify(expected.stats)!==JSON.stringify(actual.stats))
        throw Error('迁移前后数据不一致，涉及 '+(changed.join('、')||'数量或金额'));
}
function summarize(report) {
    const {unassignedSummary:u}=report;
    return {
        unended:report.unendedScenes.length,overlap:report.overlappingScenes.length,
        coverageBeyondEnd:report.coverageBeyondEnd.length,liveBeyondEnd:report.liveBeyondEnd.length,
        eventsBeyondEnd:report.eventsBeyondEnd.length,orphans:report.orphanScenes.length,
        tombstoneConflicts:report.tombstoneConflicts.length,buckets:report.buckets,
        waiting:u.preStartWaiting,postEnd:u.postEndInteraction,needsReview:u.needsReview
    };
}
function review(file,migrate,progress=()=>{}) {
    const db=readable(file);
    let before,alreadyMigrated;
    try{
        progress('检查备份完整性');
        verify(db);
        alreadyMigrated=!!one(db,"SELECT 1 FROM metadata WHERE key='v167-migration'");
        if(!migrate)return {integrity:'ok',stats:stats(db),alreadyMigrated};
        progress('核对原始归档');
        before=baseline(db);
    }finally{db.close()}
    const dir=path.dirname(file);
    requireSpace(dir,fs.statSync(file).size);
    const scratch=path.join(dir,'.rehearse-'+randomUUID()+'.sqlite');
    fs.copyFileSync(file,scratch,fs.constants.COPYFILE_EXCL);
    try{
        let diagnostics;
        for(let pass=1;pass<=2;pass++){
            progress(pass===1?'在临时副本演练迁移':'重新打开副本并复核');
            const archive=new Archive(scratch);
            try{
                if(!archive.one("SELECT 1 FROM metadata WHERE key='v167-migration'"))throw Error('缺少迁移完成标记');
                compare(before,baseline(archive.db));
                if(pass===2){
                    verify(archive.db);
                    diagnostics=summarize(inspectArchive(archive));
                }
            }finally{archive.close()}
        }
        return {integrity:'ok',alreadyMigrated,stats:before.stats,matchedTables:Object.keys(before.hashes),extraTables:Object.keys(before.additional),opens:2,diagnostics};
    }finally{cleanup(scratch)}
}
async function run(job,progress=()=>{}) {
    const start=Date.now();
    const {dir,action}=job;
    let result;
    if(action==='backup'||action==='all'){
        result=await snapshot(job.source,dir,progress,!!job.policy);
   if(job.policy)result.retention=rotate(dir,result.file,job.policy);
        if(action==='all')result={...result,...review(select(dir,result.file),true,progress)};
    }else if(action==='check'||action==='rehearse'){
        result={file:job.file,...review(select(dir,job.file),action==='rehearse',progress)};
    }else throw Error('不支持的归档操作');
    return {version,action,...result,durationMs:Date.now()-start};
}
function rotate(dir,latest,{keepCount,maxTotalGB}){
 if(fs.lstatSync(dir).isSymbolicLink())throw Error('不清理链接目录');
 const identity=name=>{
   const s=fs.lstatSync(select(dir,name),{bigint:true});
   return [s.dev,s.ino,s.birthtimeNs,s.size,s.mtimeNs].join('/');
 };
 const registry=path.join(dir,'.automatic.json');
 if(fs.existsSync(registry)&&!fs.lstatSync(registry).isFile())throw Error('无效自动备份清单');
 const prior=fs.existsSync(registry)?JSON.parse(fs.readFileSync(registry,'utf8')):[];
 const items=available(dir),ids=new Map(items.map(v=>[v.file,v]));
 if(!ids.get(latest)?.auto)throw Error('未找到新自动备份');
 const owned=[{file:latest,id:identity(latest)},...prior.filter(v=>v.file!==latest&&ids.get(v.file)?.auto&&identity(v.file)===v.id)];
 let total=items.reduce((n,v)=>n+v.bytes,0),freed=0;
 const removed=[];
 while(owned.length>1&&((keepCount>0&&owned.length>keepCount)||(maxTotalGB>0&&total>maxTotalGB*1073741824))){
   const old=owned.pop();
   if(identity(latest)!==owned[0].id||identity(old.file)!==old.id||fs.lstatSync(dir).isSymbolicLink())throw Error('备份已变动，停止清理');
   fs.unlinkSync(select(dir,old.file));
   removed.push(old.file);freed+=ids.get(old.file).bytes;total-=ids.get(old.file).bytes;
 }
 const tmp=registry+'.'+randomUUID();
 fs.writeFileSync(tmp,JSON.stringify(owned),{flag:'wx',flush:true});
 fs.renameSync(tmp,registry);
 const log={at:Date.now(),latest,removed,freed,total};
 const logFile=path.join(dir,'rotation.jsonl');
 if(!fs.existsSync(logFile)||fs.lstatSync(logFile).isFile())fs.appendFileSync(logFile,JSON.stringify(log)+'\n');
 return log;
}
module.exports={verify,baseline,compare,readable,run,available,snapshot,review,select};

