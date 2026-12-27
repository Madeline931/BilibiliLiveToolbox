'use strict';
// Node.js 24.8+，在已安装项目依赖的本机运行。只用内存库和独立临时目录。
// node BilibiliLiveToolbox-v1.6.7-recovery-checks.cjs "项目根目录"
const path = require('node:path'), fs=require('node:fs'), os=require('node:os'), vm=require('node:vm');
const root = path.resolve(process.argv[2] || process.cwd());
const loadProject = require('node:module').createRequire(path.join(root,'package.json'));
const {Archive} = loadProject('./server/db.cjs');
const {RoomManager} = loadProject('./server/collector.cjs');
const SE = loadProject('./server/scene-evidence.cjs');
const {IDBFactory,IDBKeyRange}=loadProject('fake-indexeddb');
const {CONFIG_SCHEMA}=loadProject('./server/original-config.cjs');
const room='12001', startClock=Date.now(), t=startClock-4*3600000, id=room+':'+t;
const meta={room,uid:'1',live:true,startedAt:t,title:'Test',anchorName:'A'};
const base={...meta,id,protocolVersion:2,lastLiveAt:t+600000,endedAt:0,coverage:[[t,t+600000]]};
const ended={...base,endEvidenceAt:t+600000,endedAt:t+600000,endEvidenceId:'endOne'};
let now=startClock, count=0, failed=0;
function check(name, ok, obs) {
    count++; if (!ok) failed++;
    console.log(ok?'PASS':'FAIL', name, JSON.stringify(obs));
}
function withWorker(seed, fn) {
    now=startClock;
    const dir=fs.mkdtempSync(path.join(os.tmpdir(),'blt167-audit-'));
    const db=new Archive(':memory:',{now:()=>now});
    db.watch({...meta,entered:room},true);
    db.push({scenes:[seed]});
    const mgr=new RoomManager(db,{gifts:async()=>[],emotes:async()=>({groups:[]})},()=>{},{
        now:()=>now,setInterval:()=>1,clearInterval(){},setTimeout:()=>1,clearTimeout(){},spillDir:dir
    });
    mgr.enable(db.watched()[0]);
    const w=mgr.workers.get(room);
    w.connect=async()=>{}; w.refreshCatalog=async()=>{};
    const orig=db.push.bind(db);
    try { fn(w,db,dir); }
    finally {
        db.push=orig; w.authenticated=false; mgr.stop(); db.close();
        // Only remove the synthetic spill file created by this test.
        const own=path.join(dir,'spill-'+room+'.jsonl');
        if (fs.existsSync(own)) fs.unlinkSync(own);
        try { if (!fs.readdirSync(dir).length) fs.rmdirSync(dir); } catch(e) { console.warn('Temporary folder cleanup pending:',dir,e.code); }
    }
}
async function scriptChecks(mode){
    now=startClock;
    let start=Math.floor((now-1200000)/1000),live=1;
    const source=fs.readFileSync(path.join(root,'bilibili-live-toolbox.user.js'),'utf8');
    const startAt=source.indexOf('    const LocalSyncModule = (() => {');
    const endAt=source.indexOf('    const ChatStatsModule = (() => {');
    if(startAt<0||endAt<startAt)throw Error('脚本模块边界变动，请同步更新测试夹具');
    const ctx={indexedDB:new IDBFactory(),IDBKeyRange,crypto:globalThis.crypto,AbortController,CONFIG_SCHEMA,
        Date:class extends Date{static now(){return now}},gmGet:(_k,d)=>d,gmSet(){},gmWatch(){},
        Config:{get:k=>CONFIG_SCHEMA[k]?.default,set(){}},sanitizeConfigValue:(_k,v)=>v,
        IS_LIVE_HOST:true,isLiveRoomHostFrame:()=>true,window:{addEventListener(){}},
        document:{addEventListener(){},querySelector:()=>null,title:''},navigator:{},
        queueMicrotask,setTimeout:()=>1,clearTimeout(){},notifyUI(){},console,LOG_PREFIX:'test',
        fetch:async(url)=>({json:async()=>url.includes('room_init')?
            {code:0,data:{live_status:live,live_time:start}}:
            {code:0,data:{title:'T',anchor_info:{base_info:{uname:'U'}}}}}),GM_xmlhttpRequest(){}};
    vm.createContext(ctx);
    vm.runInContext(source.slice(startAt,endAt)+'\nthis.arc=LiveArchive;',ctx);
    const arc=ctx.arc,db=await arc.open();
    async function step(sec,status){
        now+=sec*1000;live=status;await arc.check(room,true);
        return (await arc.listScenes(room)).at(-1);
    }
    try{
        arc.activate(room);
        await step(0,1);
        if (mode==='coverage') arc.markListening(room,'ws',true);
        const closed=await step(10,0);
        const end=now;
        if(mode==='coverage'){
            now+=90000;
            arc.archiveChat(room,{archiveKey:'waiting',time:now,text:'waiting'},arc.untimed);
            await arc.flushChats();
            await step(210,1);
        }else await step(300,1);
        const candidate=now;
        arc.markListening(room,'ws',true);
        // 当前脚本只有 markListening。增加独立的握手与业务帧接口后，
        // 仅为 coverage 和 interrupt 两例注入有效信号，open 负例必须始终保持零帧。
        if(mode!=='open') arc.markWsAuth(room,true,now);
        await step(20,1);
        if(mode!=='open') arc.markWsFrame(room,now);
        if(mode==='coverage'){
            arc.archiveChat(room,{archiveKey:'during',time:now,text:'during'},arc.untimed);
            await arc.flushChats();
        }
        await step(20,1);
        if(mode!=='open') arc.markWsFrame(room,now);
        if(mode==='interrupt'){
            now+=19000;
            arc.signal(room,'PREPARING');
            const reset=!arc.state(room).verifying;
            const saved=await step(1,1);
            check('Y08 PREPARING 后不能沿用之前的核实样本',reset && saved.sceneState!=='LIVE',
                {reset,stateAfter1s:saved.sceneState,assigned:arc.sceneFor(room,now)===saved.id});
        }else{
            const saved=await step(20,1);
            const proof=saved.lastRecovery || saved.recovery;
            if(mode==='open') {
                const desktop=new Archive(':memory:',{now:()=>now});
                try{
                    desktop.push({scenes:[closed]});
                    const before=desktop.scenes(room)[0]?.sceneState;
                    const res=desktop.push({scenes:[saved]});
                    const after=desktop.scenes(room)[0]?.sceneState;
                    check('Y07b 桌面端不应被仅有 open 的脚本恢复记录带回直播',before==='ENDED' && after==='ENDED',
                        {before,after,rejected:res.rejected.length});
                }finally{desktop.close()}
                check('Y07 仅 WebSocket open 不能证明鉴权成功',saved.sceneState!=='LIVE',
                {state:saved.sceneState,wsAuthenticated:proof?.wsAuthenticated,receivedFrames:0});
            }
            else{
                const rows=await new Promise((resolve,reject)=>{
                    const req=db.transaction('chats').objectStore('chats').getAll();
                    req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
                });
                const assigned=Object.fromEntries(rows.map(r=>[r.key,r.sceneId===saved.id?'scene':r.sceneId]));
                check('Y10 恢复后只补归核实窗口内的弹幕',assigned.waiting===arc.untimed && assigned.during==='scene',assigned);
                const covered=(saved.coverage||[]).reduce((s,[a,b])=>s+Math.max(0,Math.min(b,candidate)-Math.max(a,end)),0);
                check('Y09 同一连接持续打开时恢复且不把停播的 300 秒记入覆盖',saved.sceneState==='LIVE' && covered===0,
                    {coveredOfflineSeconds:covered/1000,state:saved.sceneState,coverageSeconds:saved.coverage.map(r=>r.map(n=>(n-startClock)/1000))});
            }
        }
    }finally{db.close()}
}
function desktopTest(){
    withWorker(ended,(w,db)=>{
        const start=now, sock={readyState:1,send(){},ping(){},terminate(){}};
        w.socket=sock;w.applyMeta(meta);
        for(let i=1;i<=16;i++){
            now=start+i*5000;
            if(i===1) w.frame(sock,8,Buffer.from('{"code":0}'));
            w.heartbeatTick(sock,now);
            if(i%2===0) w.frame(sock,3,Buffer.alloc(4));
            if(i%4===0) w.applyMeta(meta);
        }
        const saved=db.scenes(room)[0];
        check('R7 已鉴权且有心跳回复时恢复并继续采集',saved.sceneState==='LIVE' && saved.lastLiveAt===now && saved.coverage.some(([a,b])=>a===start+5000 && b>=now),
            {state:saved.sceneState,lastLiveSec:(saved.lastLiveAt-start)/1000,coverage:saved.coverage.map(r=>r.map(v=>(v-start)/1000))});
    });
}
function replayTest(){
    withWorker(base,(w,db,dir)=>{
        for(let i=0;i<321;i++) w._enqueue({table:'chats',row:{key:room+':dmid:replay'+i,room,sceneId:id,text:'example',time:now+i}});
        const orig=db.push.bind(db);
        db.push=()=>{throw Error('SQLITE_FULL simulated')};
        const report=w.stop();
        db.push=orig;
        function restart(){
            const m=new RoomManager(db,{gifts:async()=>[],emotes:async()=>({groups:[]})},()=>{},{
                now:()=>now,setInterval:()=>1,clearInterval(){},setTimeout:()=>1,clearTimeout(){},spillDir:dir
            });
            m.enable(db.watched()[0]);
            const worker=m.workers.get(room);
            worker.connect=async()=>{};worker.refreshCatalog=async()=>{};
            return [m,worker];
        }
        const total=()=>db.one('SELECT count(*) n FROM chats').n;
        const [m1,w1]=restart();
        const tmp=w1.spillPath+'.tmp';
        try{
            // 让临时文件创建失败。路径在本测试独占的临时目录中。
            fs.mkdirSync(tmp);
            const res=w1.flush();
            const n1=total();
            const retry=w1.flush();
            check('F3 更新备用文件失败应返回失败并退避',!res.ok && !!retry.backedOff,
                {flushOk:res.ok,backedOff:!!retry.backedOff,rows:n1,spilled:w1.spilledCount,failures:w1.writeFailures});
        }finally{
            if(fs.existsSync(tmp))fs.rmdirSync(tmp);
            m1.stop();
        }
        const [m2,w2]=restart();
        w2.flush({force:true});
        const afterFirst=total(), remainder=w2.spilledCount;
        m2.stop();
        const [m3,w3]=restart();
        try{
            w3.flush({force:true});
            const afterSecond=total();
            w3.flush({force:true});
            check('F4 分批补写、中途重启、重复回放后保持 321 条唯一弹幕',report.spilledCount===321 && afterFirst===150 && remainder===171 && afterSecond===300 && total()===321 && !w3.spilledCount && !fs.existsSync(w3.spillPath),
               {initial:report.spilledCount,afterFirst,remainder,afterSecond,final:total(),spilled:w3.spilledCount});
        }finally{m3.stop()}
    });
}
(async()=>{desktopTest();replayTest();for(const mode of ['open','interrupt','coverage'])await scriptChecks(mode);console.log({checks:count,failed});process.exitCode=failed?1:0})()
.catch(err=>{console.error(err);process.exitCode=2});