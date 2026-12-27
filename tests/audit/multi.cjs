'use strict';
// Node.js 24.8+，在已安装项目依赖的本机运行。只用内存库和独立临时目录。
// node BilibiliLiveToolbox-v1.6.7-multi-checks.cjs "项目根目录"
const path = require('node:path'), fs=require('node:fs'), os=require('node:os'), vm=require('node:vm');
const root = path.resolve(process.argv[2] || process.cwd());
const loadProject = require('node:module').createRequire(path.join(root,'package.json'));
const {Archive} = loadProject('./server/db.cjs');
const {IDBFactory,IDBKeyRange}=loadProject('fake-indexeddb');
const {CONFIG_SCHEMA}=loadProject('./server/original-config.cjs');
const room='12001', startClock=Date.now();
let now=startClock, count=0, failed=0;
function check(name, ok, obs) {
    count++; if (!ok) failed++;
    console.log(ok?'PASS':'FAIL', name, JSON.stringify(obs));
}
async function scriptChecks(){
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
    vm.runInContext(source.slice(startAt,endAt).replace('return { enqueue, success, attach, card,','return { applyRemoteScenePage, enqueue, success, attach, card,')+'\nthis.arc=LiveArchive;this.applyPage=LocalSyncModule.applyRemoteScenePage;',ctx);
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
        const sec=t=>Math.round((t-startClock)/1000);
        const gaps=sc=>(sc.offlineIntervals||[]).map(p=>p.map(sec));
        const timesOK=sc=>JSON.stringify(gaps(sc))==='[[10,310],[400,700]]';
        const enqueue=async (text,key)=>{
            arc.archiveChat(room,{archiveKey:room+':dmid:'+key,time:now,text},arc.untimed);
            await arc.flushChats();
        };
        const outbox=async()=>{
            const queue=await new Promise((resolve,reject)=>{
                const q=db.transaction('desktopOutbox').objectStore('desktopOutbox').index('stamp').getAll();
                q.onsuccess=()=>resolve(q.result);q.onerror=()=>reject(q.error);
            });
            const b={};
            for(const item of queue)(b[item.table] ||= []).push(item.row);
            return b;
        };
        arc.activate(room);await step(0,1);
        const socket=await open();await auth(socket);await heartbeat(socket);
        async function cycle(n){
            const end=await step(10,0);
            now+=90000;await enqueue('wait'+n,n*10+1);
            await step(210,1);
            await step(20,1);await heartbeat(socket);
            await enqueue('active'+n,n*10+2);
            await step(20,1);await heartbeat(socket);
            await step(20,1);await heartbeat(socket);
            const sc=await step(20,1);
            const batch=await outbox();
            if(!batch.scenes.length || batch.chats.length!==2*n)throw Error('unexpected outbox size');
            return {end,sc,batch};
        }
        const a=await cycle(1),b=await cycle(2);
        const observed=await rows(), expected=m=>m.wait1==='unassigned'&&m.wait2==='unassigned'&&m.active1==='scene'&&m.active2==='scene';
        check('M1 模拟两次连续断流和核实',timesOK(b.sc)&&expected(observed)&&b.sc.sceneState==='LIVE',
            {state:b.sc.sceneState,gaps:gaps(b.sc),observed,queuedScenes:b.batch.scenes.length});
        const dbRows=archive=>Object.fromEntries(archive.rows("SELECT text,sceneId FROM chats").map(r=>[r.text,r.sceneId==='unassigned'?'unassigned':'scene']));
        function simulate(label,steps){
            const desk=new Archive(':memory:',{now:()=>now});
            try{
                const results=steps.map(s=>desk.push(s));
                const sc=desk.scenes(room)[0];
                const dest=dbRows(desk);
                check(label,sc.sceneState==='LIVE'&&timesOK(sc)&&expected(dest),
                    {state:sc.sceneState,gaps:gaps(sc),dest,issues:results.flatMap(r=>r.diagnostics||[]).map(d=>d.diagnostics),rejected:results.map(r=>r.rejected.length)});
            }finally{desk.close()}
        }
        const down1={scenes:[a.end]},down2={scenes:[b.end]};
        simulate('M2 逐次同步',[down1,a.batch,down2,b.batch]);
        simulate('M3 空库只收到最后的快照',[b.batch]);
        simulate('M4 桌面保留第一次下播，脚本猫离线经历两次恢复',[down1,b.batch]);
        simulate('M5 桌面保留第一次下播，重放最后快照三次',[down1,b.batch,b.batch,b.batch]);
        simulate('M6 桌面错过第一次复播，只收到第二次下播及其后恢复',[down1,down2,b.batch]);
        simulate('M7 先收到最新快照再重放旧快照',[b.batch,a.batch,down1]);
        simulate('M8 桌面保留第二次下播，收到对应恢复',[down2,b.batch]);
        const final=await step(20,0), finalBatch=await outbox();
        for(const [label,steps] of [
            ['M9 桌面留在第一次下播，仅收到最终下播快照',[down1,finalBatch]],
            ['M10 完整顺序传输到最终下播',[down1,a.batch,down2,b.batch,finalBatch]],
            ['M11 桌面留在第一次下播，接收最近一次复播后又接收最终下播',[down1,b.batch,finalBatch]]
        ]){
            const dest=new Archive(':memory:',{now:()=>now});
            try{
                const results=steps.map(batch=>dest.push(batch));
                const actual=dest.scenes(room)[0];
                check(label,actual.sceneState==='ENDED'&&actual.endedAt===final.endedAt&&timesOK(actual),
                    {expectedEnd:sec(final.endedAt),actualEnd:sec(actual.endedAt),gaps:gaps(actual),state:actual.sceneState,
                     lastLive:sec(actual.lastLiveAt),rejected:results.map(r=>r.rejected.length),issues:results.flatMap(r=>r.diagnostics||[]).map(d=>d.diagnostics)});
            }finally{dest.close()}
        }
        // Explore conflict policy separately. Explicit IDs may reflect genuine events from a second collector.
        const desk=new Archive(':memory:',{now:()=>now});
        try {
            desk.push(b.batch);
            const sid=b.sc.id;
            const t=startClock+100000;
            const r=desk.push({chats:[{room,key:room+':dmid:99',time:t,text:'oldTag',sceneId:sid}]});
            const dest=dbRows(desk);
            console.log('INFO 旧客户端显式携带与停播区间冲突的场次标记',JSON.stringify({result:dest.oldTag,diagnostics:r.diagnostics}));
        }finally{desk.close()}
        // 只在内存 VM 中导出原 applyRemoteScenePage，测试实际 pull 与 IndexedDB 合并。
        for (const preload of [true,false]){
            const relay=new Archive(':memory:',{now:()=>now});
            try{
                if(preload)relay.push(down1);
                relay.push(a.batch);
                const page=relay.pull(0,{tables:'scenes'});
                await new Promise((resolve,reject)=>{
                    const tx=db.transaction('scenes','readwrite');
                    tx.objectStore('scenes').put(a.end);
                    tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);
                });
                await ctx.applyPage(page.scenes,'check',page.revision||1,0,'test-only');
                const received=(await arc.listScenes(room)).at(-1);
                check(preload?'M12 已知首次下播的桌面转发第一次恢复':'M13 空桌面接收第一次恢复再转发给停留在首次下播的浏览器',
                    received.sceneState==='LIVE'&&received.lastLiveAt===a.sc.lastLiveAt,
                    {inProof:!!a.batch.scenes[0].lastRecovery,outProof:!!page.scenes[0].lastRecovery,
                        desktop:page.scenes[0].sceneState,browser:received.sceneState});
            }finally{relay.close()}
        }
    }finally{db.close()}
}
scriptChecks().then(()=>{console.log({checks:count,failed});process.exitCode=failed?1:0}).catch(e=>{console.error(e);process.exitCode=2});
