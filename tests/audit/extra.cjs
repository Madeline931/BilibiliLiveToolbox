'use strict';
// Node.js 24.8+，在已安装项目依赖的本机运行。只用内存库和独立临时目录。
// node BilibiliLiveToolbox-v1.6.7-extra-checks.cjs "项目根目录"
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
        if (!fs.readdirSync(dir).length) fs.rmdirSync(dir);
    }
}
function recoveryChecks() {
    withWorker(base,(w,db)=>{
        // Leave the constructor-loaded scene intact, just as in a cold restart.
        w.applyMeta(meta);
        const scene=db.scenes(room)[0];
        check('R1 离线 3.5 小时的未结束场次需先核实',
              w.status().runtimeState==='VERIFYING' && scene.lastLiveAt===base.lastLiveAt,
              {runtime:w.status().runtimeState,lastLiveAdvanced:scene.lastLiveAt>base.lastLiveAt});
    });
    withWorker(ended,(w,db)=>{
        const begin=now;
        w.applyMeta(meta);
        for(let i=1;i<=9;i++){now+=6000;w.applyMeta(meta)}
        now+=5000;
        const auth=now;
        w.frame({send(){},ping(){}},8,Buffer.from('{"code":0}'));
        now+=1000;w.applyMeta(meta);
        const scene=db.scenes(room)[0];
        check('R2 只有鉴权帧时不能确认恢复',scene.sceneState!=='LIVE',scene.sceneState);
        const invented=scene.coverage.some(([a,b])=>a<auth && b>begin);
        check('R3 首次鉴权之前的 59 秒不能算作覆盖',!invented,
            {authSec:59, intervals:scene.coverage.filter(x=>x[1]>=begin).map(r=>r.map(v=>(v-begin)/1000))});
    });
    now=startClock;
    for (const [label,params] of [
        ['R4 目标结束标识缺失',{targetEndAt:ended.endedAt}],
        ['R5 目标时间比实际晚 1 ms 且结束标识错误',{targetEndAt:ended.endedAt+1,targetEndId:'wrong'}],
        ['R6 验证窗口整体落在下播之前或截至下播瞬间',{targetEndAt:ended.endedAt,targetEndId:'endOne',from:t+10000,to:ended.endedAt}]
    ]){
        const recovery={sceneId:id,from:now-70000,to:now,samples:2,wsAuthenticated:true,...params};
        const res=SE.validateAndMergeScene(ended,{...base,lastLiveAt:now,recovery},{now});
        check(label,res.scene?.sceneState!=='LIVE',{state:res.scene?.sceneState,reason:res.reason});
    }
    withWorker(base,(w,db,dir)=>{
        w.authenticated=true;
        w._enqueue({table:'chats',row:{key:room+':dmid:extra1',room,sceneId:id,text:'example',time:now}});
        db.push=()=>{throw Error('SQLITE_FULL simulated')};
        let error='',report;
        try {report=w.stop()} catch(e){error=e.message}
        const saved=fs.readdirSync(dir).some(n=>fs.readFileSync(path.join(dir,n),'utf8').includes('dmid:extra1'));
        check('F2 场次保存失败时仍须完成退出兜底',!error && saved,{error,queued:w.queue.length,saved,report});
    });
}
async function scriptChecks(){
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
        arc.activate(room); await step(0,1); await step(10,0);
        const stored=await step(300,1), ui=arc.state(room);
        check('Y05 未核实恢复时不得给旧 ENDED 场次分配新事件',
            !ui.scene || stored.sceneState!=='ENDED'||arc.sceneFor(room,now)!==stored.id,
            {live:ui.live,stored:stored.sceneState,assignedToClosed:arc.sceneFor(room,now)===stored.id});
        start=Math.floor((now-2000)/1000);await step(1,1);arc.activate('9999999');arc.activate(room);
        const first=await step(10,0),second=await step(20,0);
        check('Y06 同一停播持续轮询不应刷新已确定的推断证据',
              first.inferredAt>0 && first.inferredAt===second.inferredAt,{delta:second.inferredAt-first.inferredAt});
    }finally{db.close()}
}
(async()=>{recoveryChecks();await scriptChecks();console.log({checks:count,failed});process.exitCode=failed?1:0})()
.catch(err=>{console.error(err);process.exitCode=2});
