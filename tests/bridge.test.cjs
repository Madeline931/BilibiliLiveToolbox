'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync,mkdtempSync,rmSync}=require('node:fs');
const {join}=require('node:path');
const {tmpdir}=require('node:os');
const vm=require('node:vm');
const {IDBFactory,IDBKeyRange}=require('fake-indexeddb');
const {CONFIG_SCHEMA}=require('../server/original-config.cjs');
const {createApp}=require('../server/main.cjs');

function req(request){return new Promise((resolve,reject)=>{request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});}
function done(tx){return new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);});}

test('patched v2 IndexedDB upgrades without loss, offline queue survives reload, transactional push and two-way GM settings/word list',async t=>{
    const directory=mkdtempSync(join(tmpdir(),'toolbox-bridge-'));
    const app=createApp({directory,bilibili:{initialize:async()=>{},status:()=>({})}});
    const base=await app.start(0), port=Number(new URL(base).port);
    t.after(()=>{app.close();rmSync(directory,{recursive:true,force:true});});
    const indexedDB=new IDBFactory();
    const old=indexedDB.open('bili-toolbox-live-records',2);
    old.onupgradeneeded=()=>{
        const db=old.result;
        const records=db.createObjectStore('records',{keyPath:'key'});
        records.createIndex('roomTime',['room','time','key']);
        records.createIndex('roomKindTime',['room','kind','time','key']);
        records.createIndex('sceneTime',['room','sceneId','time','key']);
        records.createIndex('sceneKindTime',['room','sceneId','kind','time','key']);
        db.createObjectStore('chats',{keyPath:'key'}).createIndex('sceneTime',['room','sceneId','time','key']);
        db.createObjectStore('scenes',{keyPath:'id'}).createIndex('roomStart',['room','startedAt']);
    };
    const room='20001', time=Date.now()-1000, id=room+':'+(time-10000);
    let db=await req(old);
    const initial=db.transaction(['scenes','chats','records'],'readwrite');
    initial.objectStore('scenes').put({id,room,startedAt:time-10000,lastLiveAt:time,title:'迁移历史',coverage:[]});
    initial.objectStore('chats').put({room,key:room+':dmid:old',id:'old',sceneId:id,time,user:'历史观众',uid:'1',text:'历史弹幕',emojis:[]});
    initial.objectStore('records').put({room,key:room+'|sc|old',kind:'sc',sceneId:id,time,user:'历史观众',uid:'1',text:'历史SC',price:30});
    await done(initial);db.close();
    const values=new Map([['toolbox.desktopPairing',{port,token:app.token}]]);
    const watchers=new Map();
    function gmGet(key,def){return values.has(key)?values.get(key):def;}
    function gmSet(key,value){const old=values.get(key);values.set(key,value);for(const f of watchers.get(key)||[]) queueMicrotask(()=>f(key,old,value,false));}
    let offline=false;
    const source=readFileSync(join(__dirname,'..','bilibili-live-toolbox.user.js'),'utf8');
    let body=source.slice(source.indexOf('    const LocalSyncModule = (() => {'),source.indexOf('    const ChatStatsModule = (() => {'));
    body=body.replace('return { enqueue, success, attach, card, outbox, tombstones, rememberDanmu, matchDanmu, guard, isBlocked, rememberTombstones, matchesDeletion, queueDeletion, notifyDeleted };','return { enqueue, success, attach, card, outbox, tombstones, rememberDanmu, matchDanmu, guard, isBlocked, rememberTombstones, matchesDeletion, queueDeletion, notifyDeleted, tick, migrate };')
        .replace('return { applyDeletions, open, read, prefixRange, state, activate, check, signal, updateMeta, sceneFor, listScenes,','return { saveScene, adoptPending, applyDeletions, open, read, prefixRange, state, activate, check, signal, updateMeta, sceneFor, listScenes,');
    function harness(){
        watchers.clear();
        const ctx={indexedDB,IDBKeyRange,crypto:globalThis.crypto,CONFIG_SCHEMA,gmGet,gmSet,
            gmWatch:(key,fn)=>{if(!watchers.has(key))watchers.set(key,[]);watchers.get(key).push(fn);},
            Config:{get:key=>gmGet(CONFIG_SCHEMA[key].key,CONFIG_SCHEMA[key].default),set:(key,val)=>gmSet(CONFIG_SCHEMA[key].key,val)},
            sanitizeConfigValue:(_key,val)=>val,IS_LIVE_HOST:true,isLiveRoomHostFrame:()=>true,window:{addEventListener(){}},document:{addEventListener(){}},navigator:{},
            queueMicrotask,setTimeout:()=>1,clearTimeout(){},notifyUI(){},console,LOG_PREFIX:'test',
            GM_xmlhttpRequest(opts){
                if(offline){queueMicrotask(opts.onerror);return;}
                fetch(opts.url,{method:opts.method,headers:opts.headers,body:opts.data}).then(async response=>opts.onload({status:response.status,responseText:await response.text()})).catch(opts.onerror);
            }
        };
        vm.createContext(ctx);
        vm.runInContext(body+'\nthis.bridge=LocalSyncModule;this.archive=LiveArchive;',ctx);
        ctx.bridge.attach();
        return ctx;
    }
    let first=harness();
    db=await first.archive.open();
    assert.equal(db.version,4);
    assert.equal((await req(db.transaction('chats').objectStore('chats').getAll())).length,1);
    await first.bridge.migrate();
    assert.equal(app.archive.one('SELECT COUNT(*) AS count FROM chats').count,1);
    assert.equal(app.archive.one('SELECT COUNT(*) AS count FROM records').count,1);
    offline=true;
    first.archive.archiveChat(room,{archiveKey:room+':dmid:new',id:'new',time,user:'实时观众',uid:'2',text:'离线补传',emojis:[]},id);
    await first.archive.flushChats();
    assert.equal((await req(db.transaction('desktopOutbox').objectStore('desktopOutbox').getAll())).length,1);
    await first.bridge.tick();
    assert.equal(app.archive.one('SELECT COUNT(*) AS count FROM chats').count,1);
    db.close();
    offline=false;
    const second=harness();
    db=await second.archive.open();
    await second.bridge.tick();
    assert.equal(app.archive.one('SELECT COUNT(*) AS count FROM chats').count,2);
    assert.equal((await req(db.transaction('desktopOutbox').objectStore('desktopOutbox').getAll())).length,0);
    const timestamp=Date.now()+500;
    app.archive.push({settings:[{key:'themeMode',value:'dark',updatedAt:timestamp,author:'desktop'}],custom_dict:[{key:'toolbox.customWords',value:'桌面词',updatedAt:timestamp,author:'desktop'}]});
    await second.bridge.tick();
    assert.equal(gmGet(CONFIG_SCHEMA.themeMode.key),'dark');
    assert.equal(gmGet('toolbox.customWords'),'桌面词');
    gmSet(CONFIG_SCHEMA.themeMode.key,'light');
    gmSet('toolbox.customWords','脚本词');
    await Promise.resolve();
    await second.bridge.tick();
    assert.equal(app.archive.settings().themeMode,'light');
    assert.equal(app.archive.dictionary()['toolbox.customWords'],'脚本词');
    db.close();
});
