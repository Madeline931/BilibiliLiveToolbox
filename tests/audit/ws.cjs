'use strict';
// Node.js 24.8+，在已安装项目依赖的本机运行。只用内存库和独立临时目录。
// node BilibiliLiveToolbox-v1.6.7-ws-checks.cjs "项目根目录"
const path = require('node:path'), fs=require('node:fs'), os=require('node:os'), vm=require('node:vm');
const root = path.resolve(process.argv[2] || process.cwd());
const loadProject = require('node:module').createRequire(path.join(root,'package.json'));
const {Archive} = loadProject('./server/db.cjs');
// 仅在加载采集器时提供可控的临时文件读取故障。其他文件照常读取。
let failReadPath=null;
const originalRead=fs.readFileSync;
let RoomManager;
try {
    fs.readFileSync=function(file,...args){
        if(failReadPath && file===failReadPath) throw Object.assign(Error('simulated busy spill file'),{code:'EBUSY'});
        return originalRead.call(this,file,...args);
    };
    ({RoomManager}=loadProject('./server/collector.cjs'));
} finally { fs.readFileSync=originalRead; }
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
    const source=fs.readFileSync(path.join(root,'bilibili-live-toolbox.user.js'),'utf8').replace(/\r\n/g,'\n');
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
    ctx.gmGet=(key,d)=>key==='toolbox.desktopPairing'?{port:0,token:'test-only'}:d;
    function slice(a,b){
        const i=source.indexOf(a),j=source.indexOf(b,i+1);
        if(i<0||j<i) throw Error('更新测试模块边界 '+a);
        return source.slice(i,j);
    }
    class FakeSocket{
        constructor(url){this.url=url;this.events={}}
        addEventListener(name,fn){this.events[name]=fn}
        async emit(name,data){
            this.events[name]({data});
            await new Promise(r=>setImmediate(r));
        }
    }
    Object.assign(ctx,{URL,TextDecoder,Blob,Response,DecompressionStream,pageWin:{WebSocket:FakeSocket},
        getLiveRoomId:()=>room,ensureGiftCatalog(){},refresh(){},writeRecords:async()=>{},connected:new Map()});
    ctx.Config.on=()=>{};
    vm.runInContext("const decoder=new TextDecoder();let receiveError='';\n"+
        slice('        async function decompress(bytes, version)', '        function parseDomGiftRow(')+
        slice('        function install() {\n            if (!IS_LIVE_HOST || typeof pageWin.WebSocket','        function normalizeLegacyRecord(')+'\ninstall();',ctx);
    function packet(op,text){
        const body=Buffer.from(text), bytes=Buffer.alloc(16+body.length);
        bytes.writeUInt32BE(bytes.length,0);bytes.writeUInt16BE(16,4);bytes.writeUInt16BE(1,6);
        bytes.writeUInt32BE(op,8);bytes.writeUInt32BE(1,12);body.copy(bytes,16);
        return bytes;
    }
    async function open(){
        const s=new ctx.pageWin.WebSocket('wss://test.bilibili.com/sub');
        await s.emit('open');return s;
    }
    const auth=(s,body='{"code":0}')=>s.emit('message',packet(8,body));
    const heartbeat=s=>s.emit('message',packet(3,Buffer.from([0,0,0,1])));
    const rows=()=>new Promise((resolve,reject)=>{
        const q=db.transaction('chats').objectStore('chats').getAll();
        q.onsuccess=()=>resolve(Object.fromEntries(q.result.map(r=>[r.text,r.sceneId===arc.untimed?'unassigned':'scene'])));
        q.onerror=()=>reject(q.error);
    });
    try{
        arc.activate(room);await step(0,1);
        let socket=await open();await auth(socket);await heartbeat(socket);
        const closed=await step(10,0);
        now+=90000;arc.archiveChat(room,{archiveKey:room+':dmid:101',time:now,text:'waiting'},arc.untimed);await arc.flushChats();
        if(mode!=='steady')await socket.emit('close');
        await step(210,1);
        if(mode!=='steady')socket=await open();
        if(mode==='overlap'){
            await auth(socket);now+=5000;await heartbeat(socket);
            const other=await open();await socket.emit('close');socket=other;
        }else if(mode!=='steady'){
            const variants={bad:'not json',missing:'{}',denied:'{"code":-101}'};
            await auth(socket,variants[mode]);
        }
        const authAtStart=arc.state(room).wsAuthenticated;
        await step(20,1);
        if(mode!=='overlap')await heartbeat(socket);
        arc.archiveChat(room,{archiveKey:room+':dmid:102',time:now,text:'during'},arc.untimed);await arc.flushChats();
        if(mode==='reconnect'){
            await socket.emit('close');
            now+=10000;socket=await open();await auth(socket);await step(10,1);
        }else if(mode==='sleep'){
            const sc=await step(3600,1);
            check('W8 休眠一小时后需重新核实',sc.sceneState!=='LIVE',{state:sc.sceneState,age:3600});
            return;
        }else await step(20,1);
        if(mode!=='overlap')await heartbeat(socket);
        if(mode==='preparing'){
            now+=19000;await socket.emit('message',packet(5,'{"cmd":"PREPARING"}'));
            const reset=!arc.state(room).verifying;
            const sc=await step(1,1);
            check('W2 二进制 PREPARING 应中断核实',reset&&sc.sceneState!=='LIVE',{reset,state:sc.sceneState});return;
        }
        const sc=await step(20,1);
        const ranges=s=>s.coverage.map(p=>p.map(n=>(n-startClock)/1000));
        if(['bad','missing','denied','overlap'].includes(mode)){
            const labels={bad:'W5 无法解析鉴权响应',missing:'W6 鉴权响应缺少 code',denied:'W4 明确鉴权失败',overlap:'W7 旧连接退出，仅剩未鉴权连接'};
            check(labels[mode],!authAtStart&&sc.sceneState!=='LIVE',{authenticated:authAtStart,state:sc.sceneState});return;
        }
        if(mode==='reconnect'){
            const rangesAtRecovery=ranges(sc);
            check('W3 断线重连保留两个采集区间',sc.sceneState==='LIVE'&&rangesAtRecovery.some(([a,b])=>a===310&&b===330)&&rangesAtRecovery.some(([a,b])=>a===340&&b===350),{state:sc.sceneState,rangesAtRecovery});return;
        }
        const initial=await rows();
        check('W1 二进制握手及心跳后正常恢复',sc.sceneState==='LIVE'&&initial.waiting==='unassigned'&&initial.during==='scene',{initial,state:sc.sceneState,ranges:ranges(sc)});
        // Replay the actual pending IndexedDB rows against an in-memory archive before the next poll.
        const queue=await new Promise((resolve,reject)=>{
            const q=db.transaction('desktopOutbox').objectStore('desktopOutbox').index('stamp').getAll();
            q.onsuccess=()=>resolve(q.result);q.onerror=()=>reject(q.error);
        });
        const batch={scenes:[],chats:[],records:[]};
        for(const item of queue)if(batch[item.table])batch[item.table].push(item.row);
        if(batch.chats.length!==2||batch.scenes.length!==1)throw Error('outbox fixture missing');
        for(const known of ['closed','empty','chatsFirst']){
            const archive=new Archive(':memory:',{now:()=>now});
            try{
                if(known==='closed')archive.push({scenes:[closed]});
                if(known==='chatsFirst'){
                    const first=archive.push({chats:batch.chats});
                    if(first.rejected.length||archive.one("SELECT sceneId FROM chats WHERE text='waiting'")?.sceneId!=='unassigned')throw Error('preload error');
                }
                const result=archive.push(known==='chatsFirst'?{scenes:batch.scenes}:batch);
                const dest=Object.fromEntries(archive.rows("SELECT text,sceneId FROM chats").map(r=>[r.text,r.sceneId==='unassigned'?'unassigned':'scene']));
                check(({closed:'D1 桌面已有已结束场次时接收恢复批次',empty:'D2 空桌面首次接收恢复批次',chatsFirst:'D3 先传弹幕再补场次'})[known],
                    !result.rejected.length&&dest.waiting==='unassigned'&&dest.during==='scene',
                    {before:initial,after:dest,rejected:result.rejected.length});
            }finally{archive.close()}
        }
        now+=10000;await heartbeat(socket);
        const p1=await step(10,1),one=await rows();
        now+=10000;await heartbeat(socket);
        const p2=await step(10,1),two=await rows();
        check('W9 两次后续轮询应继续保留等候弹幕归属',one.waiting==='unassigned'&&two.waiting==='unassigned'&&two.during==='scene',{initial,one,two});
        check('W10 后续轮询仍保留停播断档',[p1,p2].every(s=>s.sceneState==='LIVE'&&!ranges(s).some(([a,b])=>b>10&&a<310)),{poll1:ranges(p1),poll2:ranges(p2)});
    }finally{db.close()}
}
function readFault(){
    withWorker(base,(w,db)=>{
        const key=room+':dmid:201';
        if(!w._spillItems([{table:'chats',row:{key,room,sceneId:id,time:now,text:'fault-test'}}]))throw Error('spill setup failed');
        failReadPath=w.spillPath;
        const prior=w.lastWriteOkAt;
        try{
            const res=w.flush(),retry=w.flush();
            check('F5 备用文件读失败时不得报告写成功，应退避',!res.ok&&!!retry.backedOff&&w.lastWriteOkAt===prior,
                {ok:res.ok,backedOff:!!retry.backedOff,spilled:w.spilledCount,failures:w.writeFailures,advanced:w.lastWriteOkAt!==prior});
        }finally{failReadPath=null}
        // 同一备用文件在新 worker 构造时暂时不可读，恢复读取后只走正常定时 flush。
        const restart=new RoomManager(db,{gifts:async()=>[],emotes:async()=>({groups:[]})},()=>{},{
            now:()=>now,setInterval:()=>1,clearInterval(){},setTimeout:()=>1,clearTimeout(){},spillDir:path.dirname(w.spillPath)
        });
        failReadPath=w.spillPath;
        try{restart.enable(db.watched()[0])}finally{failReadPath=null}
        const fresh=restart.workers.get(room);
        try{
            const startupSpilled=fresh.spilledCount;
            now+=120000;
            fresh.flush();
            const restored=db.one('SELECT COUNT(*) n FROM chats WHERE key=?',key).n;
            check('F7 启动时读取失败后，恢复读取应能自动补写',restored===1,{startupSpilled,restored,fileExists:fs.existsSync(w.spillPath)});
        }finally{restart.stop()}
        if(!fs.existsSync(w.spillPath)){
            // F7 若已成功则独立重放相同键来复核幂等性。
            w._spillItems([{table:'chats',row:{key,room,sceneId:id,time:now-120000,text:'fault-test'}}]);
        }
        w.flush({force:true});
        check('F6 读取恢复后仍可写回',w.spilledCount===0&&db.one('SELECT COUNT(*) n FROM chats WHERE key=?',key).n===1,{spilled:w.spilledCount});
    });
}
(async()=>{
    readFault();
    for(const mode of ['steady','preparing','reconnect','denied','bad','missing','overlap','sleep'])await scriptChecks(mode);
    console.log({checks:count,failed});process.exitCode=failed?1:0;
})().catch(e=>{console.error(e);process.exitCode=2});
