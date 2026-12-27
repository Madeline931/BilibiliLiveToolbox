'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createHash}=require('node:crypto');
const {DatabaseSync}=require('node:sqlite');
const {Archive}=require('../server/db.cjs');
const {createApp}=require('../server/main.cjs');
const {run,select,available}=require('../server/archive-tools.cjs');
function fixture(t){
    const dir=fs.mkdtempSync(path.join(os.tmpdir(),'archive168-'));
    const source=path.join(dir,'archive.sqlite'),out=path.join(dir,'safe');
    t.after(()=>fs.rmSync(dir,{force:true,recursive:true,maxRetries:8,retryDelay:120}));
    return {dir,source,out};
}
function seed(file){
    const a=new Archive(file);
    a.db.exec("PRAGMA wal_autocheckpoint=0;PRAGMA wal_checkpoint(TRUNCATE)");
    const room='10201',startedAt=Date.now()-600000,id=room+':'+startedAt;
    const result=a.push({scenes:[{room,id,startedAt,lastLiveAt:startedAt+80000,endedAt:startedAt+85000,coverage:[[startedAt,startedAt+50000]]}],
        chats:[{key:room+':dmid:sample',room,sceneId:id,time:startedAt+10,text:'离线测试'}],
        records:[{room,sceneId:id,key:room+'|gift|fixture|1',time:startedAt+15,kind:'gift',user:'u',uid:'1',text:'gift',quantity:1,price:12.34}]});
    assert.deepEqual(result.rejected,[]);
    return a;
}
const hash=f=>createHash('sha256').update(fs.readFileSync(f)).digest('hex');
test('168 online backup includes uncheckpointed WAL commits and excludes in-flight writes',async t=>{
    const {source,out}=fixture(t);
    const a=seed(source);
    try{
        assert.ok(fs.statSync(source+'-wal').size>32);
        a.db.exec("BEGIN IMMEDIATE; UPDATE chats SET text='uncommitted'");
        const result=await run({source,dir:out,action:'backup'});
        a.db.exec('COMMIT');
        const dest=select(out,result.file),db=new DatabaseSync(dest,{readOnly:true});
        try{
            assert.equal(db.prepare('SELECT text FROM chats').get().text,'离线测试');
            assert.equal(db.prepare('PRAGMA journal_mode').get().journal_mode,'delete');
            assert.equal(a.one('SELECT text FROM chats').text,'uncommitted');
        }finally{db.close()}
        // Windows can briefly retain a delete-pending .partial-shm.tmp.
        for(let i=0;i<20 && fs.readdirSync(out).length>1;i++)await new Promise(r=>setTimeout(r,50));
        assert.deepEqual(fs.readdirSync(out),[result.file]);
    }finally{a.close()}
});
test('168 exercise legacy migration twice without changing source or frozen file',async t=>{
    const {source,out}=fixture(t);
    const a=seed(source);
    a.db.exec("DELETE FROM metadata WHERE key='v167-migration'; UPDATE scenes SET payload=json_remove(payload,'$.sceneState','$.endEvidenceAt'); DROP TABLE scene_events; DROP TABLE scene_data_versions; ALTER TABLE scene_cache DROP COLUMN cacheVer; ALTER TABLE scene_cache DROP COLUMN dataRev");
    a.close();
    const original=hash(source);
    const snap=await run({source,dir:out,action:'backup'}),file=select(out,snap.file);
    const frozen=hash(file);
    const result=await run({dir:out,action:'rehearse',file:snap.file});
    assert.equal(result.opens,2);assert.equal(result.alreadyMigrated,false);
    assert.equal(result.matchedTables.length,8);assert.equal(result.stats.chats,1);
    assert.equal(result.stats.revenue[0].yuan,12.34);
    assert.equal(result.diagnostics.orphans,0);
    assert.equal(hash(source),original);assert.equal(hash(file),frozen);
    // Windows can briefly retain a delete-pending .partial-shm.tmp.
    for(let i=0;i<20 && fs.readdirSync(out).length>1;i++)await new Promise(r=>setTimeout(r,50));
    assert.deepEqual(fs.readdirSync(out),[snap.file]);
});
test('168 failure never publishes a partial snapshot; arbitrary paths and nonarchives are rejected',async t=>{
    const {source,out}=fixture(t);
    fs.writeFileSync(source,'test file');
    await assert.rejects(run({source,dir:out,action:'backup'}));
    assert.deepEqual(available(out),[]);
    for(const name of ['..\\archive.sqlite','archive.sqlite','../archive.sqlite',source,null])
        assert.throws(()=>select(out,name));
    const file='archive-20261227-012345-001122334455.sqlite';
    fs.writeFileSync(path.join(out,file),'truncated');
    await assert.rejects(run({dir:out,action:'check',file}));
    fs.writeFileSync(path.join(out,file+'.partial'),'partial');
    assert.equal(available(out).length,1);
});
test('168 real HTTP worker, local authentication, task exclusion and read-only checks',async t=>{
    const {dir,source}=fixture(t);seed(source).close();
    const app=createApp({directory:dir,autostart:{status:async()=>({}),reconcile:async()=>{}},
        bilibili:{initialize:async()=>{},status:()=>({})}});
    try{
    const base=await app.start(0);
    const url=base+'/api/archive-maintenance';
    const call=async item=>fetch(url,{method:item?'POST':'GET',headers:{'X-Toolbox-Token':app.token,'Content-Type':'application/json'},body:item?JSON.stringify(item):undefined});
    assert.equal((await fetch(url)).status,401);
    assert.equal((await call({action:'rehearse',file:'../archive.sqlite'})).status,400);
    assert.equal((await call({action:'all'})).status,400);
    let file;
    for(const action of ['backup','check','rehearse']){
        const start=await call({action,file});assert.equal(start.status,202);
        if(action==='backup')assert.equal((await call({action})).status,409);
        let response=await start.json();
        for(let i=0;i<250&&response.task.state==='running';i++){
            await new Promise(r=>setTimeout(r,40));response=await (await call()).json();
        }
        assert.equal(response.task.state,'done',response.task.error);
        assert.equal(response.backups.length,1);
        file=response.backups[0].file;
        if(action==='check')assert.equal(response.task.result.integrity,'ok');
        if(action==='rehearse')assert.equal(response.task.result.opens,2);
    }
    }finally{app.close()}
});


test('168 standalone backup uses only the selected test profile and writes a summary',t=>{
    const {dir}=fixture(t);
    const appDir=path.join(dir,'BilibiliLiveToolbox');
    fs.mkdirSync(appDir);
    const file=path.join(appDir,'archive.sqlite');
    seed(file).close();
    const hash=()=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
    const before=hash();
    const win=process.platform==='win32';
    const child=require('node:child_process').spawnSync(win?'cmd.exe':process.execPath,
        win?['/d','/c','Archive-Check.cmd']:['scripts/archive-check.cjs','all'],
        {cwd:path.resolve(__dirname,'..'),windowsHide:true,input:'x\r\n',encoding:'utf8',
         timeout:30000,env:{...process.env,LOCALAPPDATA:dir,NODE_PATH:''}});
    assert.equal(child.status,0,child.stdout+child.stderr);
    assert.equal(hash(),before);
    const backupDir=path.join(appDir,'archive-backups');
    const reports=fs.readdirSync(backupDir).filter(name=>name.endsWith('.json'));
    assert.equal(reports.length,1);
    const result=JSON.parse(fs.readFileSync(path.join(backupDir,reports[0]),'utf8'));
    assert.equal(result.integrity,'ok');
    assert.equal(result.opens,2);
    assert.equal(result.matchedTables.length,8);
    assert.equal(available(backupDir)[0].file,result.file);
});
