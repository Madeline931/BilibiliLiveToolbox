'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {join} = require('node:path');
const {IDBFactory, IDBKeyRange} = require('fake-indexeddb');
const {Archive} = require('../server/db.cjs');
const {validateAndMergeScene: merge} = require('../server/scene-evidence.cjs');
const {CONFIG_SCHEMA} = require('../server/original-config.cjs');
const room = '12345', now = Date.now(), startedAt = now - 2000000, id = room + ':' + startedAt;
const at = s => startedAt + s * 1000;
const base = {id, room, startedAt, protocolVersion:2, title:'fixture', lastLiveAt:at(5)};
const close = (old, s) => merge(old, {...old, endedAt:at(s), endEvidenceAt:at(s), endEvidenceId:'e'+s}, {now}).scene;
function recover(old, s) {
    const recovery = {sceneId:id, targetEndAt:old.endEvidenceAt, targetEndId:old.endEvidenceId,
        from:at(s),to:at(s+60),samples:4,source:'userscript-ws',wsAuthenticated:true};
    const result = merge(old, {...old,lastLiveAt:recovery.to,endedAt:0,recovery}, {now});
    assert.equal(result.rejected,false);
    return result.scene;
}
function fixture() {
    const first = close(base,10), one = recover(first,310);
    const second = close(one,400), two = recover(second,700);
    const third = close(two,800), three = recover(third,1000);
    return {first,one,second,two,third,three,final:close(three,1200)};
}
function archive(t) {
    const a = new Archive(':memory:',{now:()=>now});
    t.after(()=>a.close());
    return a;
}

test('history: three interruptions converge for complete, collapsed and repeated final snapshots', t=>{
    const {first,one,second,two,third,three,final}=fixture();
    for (const steps of [[first,one,second,two,third,three,final],[first,final],[second,final],[third,final],[final]]) {
        const a=archive(t);
        for(const row of steps) assert.deepEqual(a.push({scenes:[row]}).rejected,[]);
        const saved=a.scenes(room)[0];
        assert.equal(saved.endedAt,at(1200));
        assert.deepEqual(saved.offlineIntervals,[[at(10),at(310)],[at(400),at(700)],[at(800),at(1000)]]);
        assert.equal(saved.recoveryHistory.length,3);
        assert.equal(saved.lastRecovery.targetEndId,'e800');
        const rev=a.maxSceneRevision();
        for(let i=0;i<3;i++) a.push({scenes:[final]});
        assert.equal(a.maxSceneRevision(),rev);
        assert.equal(a.sceneEvents(room,id).filter(e=>e.type==='REOPENED').length,3);
    }
});
test('history: order and duplicate copies cannot change a valid chain',()=>{
    const {first,three}=fixture();
    const results=merge(first,{...three,recoveryHistory:[...three.recoveryHistory, ...three.recoveryHistory].reverse()},{now});
    assert.equal(results.scene.sceneState,'LIVE');
    assert.deepEqual(results.scene.recoveryHistory,three.recoveryHistory);
});
test('history: invalid middle proof or missing link cannot advance a final snapshot',()=>{
    for(const corrupt of [p=>{p.sceneId='other'},p=>{p.targetEndId='wrong'},p=>{p.wsAuthenticated=false},
        p=>{p.to=at(701)},p=>{p.to=now+999999},p=>{p.samples=1},p=>{p.previousRecoveryId='not-present'}]){
        const {first,final}=fixture();
        corrupt(final.recoveryHistory[1]);
        const result=merge(first,final,{now});
        assert.equal(result.revivalBlocked,true);
        assert.equal(result.scene.endedAt,first.endedAt);
        assert.equal(result.scene.recoveryHistory,undefined);
        assert.equal(result.scene.offlineIntervals,undefined);
    }
});
test('history: same timestamp with different target, and later endings, block stale proofs',()=>{
    const {first,three,final}=fixture();
    for(const known of [{...first,endEvidenceId:'different'},close(first,500),final]){
        const result=merge(known,{...three,lastLiveAt:at(1300)},{now});
        assert.equal(result.revivalBlocked,true);
        assert.equal(result.scene.endedAt,known.endedAt);
    }
    assert.equal(merge(first,three,{now,nextSceneStartedAt:at(990)}).revivalBlocked,true);
});
test('history: earlier v2 single proof survives initial import and forwarding',t=>{
    const {first,one}=fixture();
    delete one.recoveryHistory;
    delete one.lastRecovery.recoveryId;
    delete one.lastRecovery.previousRecoveryId;
    const a=archive(t);
    a.push({scenes:[one]});
    const relay=a.pull(0,{tables:'scenes'}).scenes[0];
    assert.equal(relay.lastRecovery.targetEndId,first.endEvidenceId);
    assert.equal(merge(first,relay,{now}).scene.sceneState,'LIVE');
    const invalid=merge(null,{...one,lastRecovery:{...one.lastRecovery,wsAuthenticated:false},offlineIntervals:[]},{now}).scene;
    assert.equal(invalid.lastRecovery,undefined);
    assert.equal(invalid.offlineIntervals,undefined);
});

async function browser(t){
    const text=fs.readFileSync(join(__dirname,'../bilibili-live-toolbox.user.js'),'utf8');
    const code=text.slice(text.indexOf('    const LocalSyncModule = (() => {'),text.indexOf('    const ChatStatsModule = (() => {'))
        .replace('return { enqueue, success, attach, card,','return { acknowledge, queuedPage, applyRemoteScenePage, pendingRecoveryCount, enqueue, success, attach, card,');
    const ctx={indexedDB:new IDBFactory(),IDBKeyRange,crypto:globalThis.crypto,AbortController,CONFIG_SCHEMA,
        gmGet:(k,d)=>k==='toolbox.desktopPairing'?{port:0,token:'fixture'}:d,gmSet(){},gmWatch(){},
        Config:{get:k=>CONFIG_SCHEMA[k]?.default,set(){}},sanitizeConfigValue:(_k,v)=>v,
        IS_LIVE_HOST:true,isLiveRoomHostFrame:()=>true,window:{addEventListener(){}},
        document:{addEventListener(){},querySelector:()=>null,title:''},navigator:{},
        queueMicrotask,setTimeout:()=>1,clearTimeout(){},notifyUI(){},console,LOG_PREFIX:'test'};
    vm.createContext(ctx);
    vm.runInContext(code+'\nthis.arc=LiveArchive;this.bridge=LocalSyncModule;',ctx);
    const db=await ctx.arc.open(), api=ctx.bridge;
    t.after(()=>db.close());
    const enqueue=(table,row)=>new Promise((resolve,reject)=>{
        const tx=db.transaction(['scenes',api.outbox],'readwrite');
        if(table==='scenes')tx.objectStore('scenes').put(row);
        api.enqueue(tx,table,row);
        tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);
    });
    return {api,enqueue,arc:ctx.arc,page:()=>api.queuedPage(api.outbox,'stamp')};
}

test('history: fresh relay forwards all proofs to browser still at first close',async t=>{
    const {first,three}=fixture();
    const {api,enqueue,arc}=await browser(t);
    const a=archive(t);a.push({scenes:[three]});
    await enqueue('scenes',first);
    await api.applyRemoteScenePage(a.pull(0,{tables:'scenes'}).scenes,'cursor',1,0,'boot');
    const saved=(await arc.listScenes(room))[0];
    assert.equal(saved.sceneState,'LIVE');
    assert.deepEqual(saved.recoveryHistory,three.recoveryHistory);
});
test('outbox: pending recovery survives acknowledgments, leaves other uploads unblocked and reconciles',async t=>{
    const {first,second,two}=fixture();
    const {api,enqueue,page}=await browser(t);
    const incomplete={...two,recoveryHistory:[two.lastRecovery]};
    await enqueue('chats',{key:'chat',room});
    await enqueue('scenes',incomplete);
    const queued=await page();
    assert.equal(queued.length,2);
    const response=merge(first,incomplete,{now});
    assert.equal(response.revivalBlocked,true);
    const ack={rejected:[{table:'scenes',index:0,reason:response.reason}]};
    assert.equal(await api.acknowledge(queued,ack),1);
    assert.equal(await api.pendingRecoveryCount(),1);
    assert.equal((await page()).length,0);
    await enqueue('scenes',{...incomplete,title:'only a title change'});
    await enqueue('chats',{key:'another',room});
    assert.equal((await page()).length,1);
    await api.applyRemoteScenePage([first],null,1,0,'boot');
    assert.equal(await api.pendingRecoveryCount(),1);
    await api.applyRemoteScenePage([second],'cursor',2,0,'boot');
    assert.equal(await api.pendingRecoveryCount(),0);
    const ready=await page();
    const row=ready.find(q=>q.table==='scenes').row;
    assert.equal(row.recoveryHistory.length,2);
    assert.equal(merge(first,row,{now}).scene.sceneState,'LIVE');
    await api.acknowledge(queued,ack);
    assert.equal((await page()).length,2);
    await api.acknowledge(ready,{rejected:[]});
    assert.equal((await page()).length,0);
});
test('outbox: partial merge diagnostics preserve pending copy and obsolete nonce cannot park a newer one',async t=>{
    const {one,two}=fixture();
    const {api,enqueue,page}=await browser(t);
    await enqueue('scenes',one);
    const old=await page();
    const result={diagnostics:[{table:'scenes',index:0,diagnostics:['recovery_target_mismatch']}]};
    await enqueue('scenes',two);
    assert.equal(await api.acknowledge(old,result),0);
    assert.equal(await api.acknowledge(await page(),result),1);
    assert.equal(await api.pendingRecoveryCount(),1);
    assert.equal((await page()).length,0);
});

