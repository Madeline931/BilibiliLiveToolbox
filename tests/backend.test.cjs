'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync, readFileSync } = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { deflateSync, brotliCompressSync } = require('node:zlib');
const { createHash } = require('node:crypto');
const { once } = require('node:events');
const { WebSocket } = require('ws');
const { Archive, dataOf, defaultSettings } = require('../server/db.cjs');
const { Queries } = require('../server/query.cjs');
const { createEventParser } = require('../server/original-events.cjs');
const { encodePacket, decodePackets, decodeChat } = require('../server/collector.cjs');
const { safeJSON, signWbi, parseCookies, Vault, emoteGroups } = require('../server/bilibili.cjs');
const { createApp } = require('../server/main.cjs');

const room = '778', now = 1796259600000, start = now - 600000, scene = room + ':' + start;
const sceneOf = () => ({ id: scene, room, startedAt: start, lastLiveAt: now, endedAt: 0, title: '标题', anchorName: '主播',
    titleHistory: [{ title: '标题', at: start }], coverage: [[start, start+1000]] });
const chat = (id, props = {}) => ({ key: room + ':dmid:' + id, id, room, sceneId: scene, time: now - 10000, uid: '123', user: '观众',
    text: '哈哈哈哈 666 测试保留词', guardLevel: 3, stamp: '1', emojis: [], ...props });
const record = (kind, id, props = {}) => ({ key: room + '|' + kind + '|' + id, room, sceneId: scene, time: now - 10000,
    uid: '123', user: '观众', kind, text: '测试礼物', price: 30, coinType: 'gold', quantity: 1, ...props });
function temp(t) {
    const dir = mkdtempSync(join(tmpdir(), 'toolbox-test-'));
    t.after(() => rmSync(dir, { recursive: true, force: true,maxRetries:8,retryDelay:120}));
    return dir;
}
function memory(t) { const a = new Archive(':memory:'); t.after(() => a.close()); return a; }
const rows = (a, table) => a.rows('SELECT payload FROM '+table).map(dataOf);

test('scene merging, title history, coverage and unassigned adoption', t => {
    const a = memory(t);
    a.push({ chats: [chat('pre', { sceneId: 'unassigned' })] });
    a.push({ scenes: [sceneOf(), { ...sceneOf(), title: '改名', lastLiveAt: now+3000,
        titleHistory: [{title:'标题', at:start+1},{title:'改名',at:now+1000}], coverage: [[start+500,start+2000],[now-1000,now]] }] });
    const result = rows(a,'scenes')[0];
    assert.equal(result.title,'改名');
    assert.equal(result.titleHistory.length,2);
    assert.deepEqual(result.coverage,[[start,start+2000],[now-1000,now]]);
    assert.equal(result.lastLiveAt,now+3000);
    assert.equal(rows(a,'chats')[0].sceneId, scene);
});

test('same dmid, redacted names, enriched local key and repeat input', t => {
    const a = memory(t);
    a.push({ scenes:[sceneOf()], chats:[chat('a'),chat('a',{uid:'0',user:'某***人',guardLevel:0})] });
    let row = rows(a,'chats')[0];
    assert.equal(row.uid,'123'); assert.equal(row.user,'观众'); assert.equal(row.guardLevel,3);
    const local = chat('',{key:room+':local:local1',id:'',text:'补全'});
    a.push({ chats:[local,{...local,id:'b'}] });
    a.push({ chats:[chat('b')] });
    assert.equal(rows(a,'chats').length,2);
});

test('canonical short room remaps previous browser data', t => {
    const a = memory(t);
    a.push({ scenes:[{...sceneOf(),room:'6',id:'6:'+start}],chats:[chat('a',{room:'6',key:'6:dmid:a',sceneId:'6:'+start})] });
    a.watch({ entered:'6',room,anchorName:'主播' });
    a.push({ chats:[chat('a')] });
    assert.equal(rows(a,'scenes').length,1);
    assert.equal(rows(a,'chats').length,1);
    assert.equal(rows(a,'chats')[0].room,room);
});

test('guard actual payment is preserved; distinct simultaneous orders remain distinct', t => {
    const a = memory(t);
    const order = record('guard','order|O1',{guardLevel:3,orderId:'O1',price:138,priceExact:true,guardCommand:'USER_TOAST_MSG'});
    a.push({records:[order,{...order,price:198,priceExact:false,guardCommand:'GUARD_BUY'},
        record('guard','order|O2',{guardLevel:3,orderId:'O2',price:138,priceExact:true,uid:'99'})]});
    assert.equal(rows(a,'records').length,2);
    assert.equal(rows(a,'records').find(r=>r.orderId==='O1').price,138);
    a.push({records:[record('guard','fallback',{guardLevel:3,uid:'100',price:198,priceExact:false}),
        record('guard','order|O3',{guardLevel:3,uid:'100',price:138,priceExact:true,orderId:'O3'})]});
    assert.equal(rows(a,'records').length,3);
    assert.equal(rows(a,'records').find(r=>r.uid==='100').price,138);
});

test('gift combo aggregate replaced by details in both ingestion orders', t => {
    const a = memory(t);
    const agg = record('gift','combo1',{comboId:'combo1',isCombo:true,price:60,quantity:2});
    const d1 = record('gift','d1',{comboId:'combo1',price:30});
    const d2 = record('gift','d2',{comboId:'combo1',price:30});
    a.push({records:[agg,d1,d2,agg,d1]});
    assert.equal(rows(a,'records').length,2);
    assert.equal(rows(a,'records').reduce((sum,r)=>sum+r.price,0),60);
});

test('16 defaults, timestamp conflict, paginated revisions', t => {
    const a = memory(t);
    assert.equal(Object.keys(defaultSettings).length,16);
    a.push({settings:[{key:'themeMode',value:'dark',updatedAt:now,author:'a'},{key:'themeMode',value:'light',updatedAt:now-1,author:'b'}]});
    assert.equal(a.settings().themeMode,'dark');
    a.push({settings:[{key:'themeMode',value:'auto',updatedAt:now+1,seed:true}]});
    assert.equal(a.settings().themeMode,'dark');
    const many = Array.from({length:260},(_,i)=>({...sceneOf(),id:room+':'+(start+i),startedAt:start+i}));
    a.push({scenes:many});
    const first = a.pull(0), second = a.pull(first.revision);
    assert.equal(first.more,true); assert.equal(second.more,false);
    assert.equal(first.scenes.length+second.scenes.length,260);
    assert.equal(first.settings.length+second.settings.length,1);
});

test('packet protocol 0–3 and malformed packet', () => {
    const inner = encodePacket(5,{cmd:'DANMU_MSG'});
    const normal = Buffer.from(inner); normal.writeUInt16BE(0,6);
    function compressed(version, data) {
        const payload = version===2 ? deflateSync(data) : brotliCompressSync(data);
        const header=Buffer.from(encodePacket(5).subarray(0,16));
        header.writeUInt32BE(16+payload.length); header.writeUInt16BE(version,6);
        return Buffer.concat([header,payload]);
    }
    const events=[];
    decodePackets(Buffer.concat([normal,inner,compressed(2,inner),compressed(3,compressed(2,inner))]),(op,b)=>events.push([op,JSON.parse(b)]));
    assert.equal(events.length,4); assert.ok(events.every(([op,v])=>op===5&&v.cmd==='DANMU_MSG'));
    assert.throws(()=>decodePackets(Buffer.alloc(16),()=>{}));
});

test('real DANMU_MSG shape and exact 64-bit identifiers', () => {
    const p = createEventParser(()=>false);
    const header=[]; header[4]=now; header[15]={extra:JSON.stringify({id_str:'official-id',emots:{'[测试]':{emoticon_unique:'emoji_278',url:'http://i0.hdslb.com/a.png'}}})};
    const event={info:[header,'[测试]', ['18446744073709551615','观众'], [],[],[],[],3]};
    const d=decodeChat(room,event,p);
    assert.equal(d.uid,'18446744073709551615'); assert.equal(d.key,room+':dmid:official-id');
    assert.equal(d.emojis[0].id,'emoji_278');
    assert.equal(safeJSON('{"uid":18446744073709551615}').uid,'18446744073709551615');
});

test('gift, guard, SC, COMBO_SEND and V2 protobuf event fixtures', () => {
    const p = createEventParser(()=>false);
    const gift=(cmd,data)=>p.extractRecord(room,{cmd,data});
    const data={uid:1,uname:'观众',giftName:'辣条',num:2,coin_type:'silver',price:0,timestamp:now,tid:'g1'};
    assert.equal(gift('SEND_GIFT',data).key,room+'|gift|g1|');
    assert.equal(gift('COMBO_SEND',{...data,gift_name:'辣条',combo_num:2,batch_combo_id:'c1'}).comboId,'c1');
    assert.equal(gift('GUARD_BUY',{uid:1,username:'观众',guard_level:3,price:198000,num:1,order_id:'O',start_time:now}).priceExact,false);
    assert.equal(gift('USER_TOAST_MSG',{uid:1,username:'观众',guard_level:3,price:138000,num:1,order_id:'O',start_time:now}).price,138);
    assert.equal(gift('USER_TOAST_MSG_V2',{sender_uinfo:{uid:1,base:{name:'观众'}},guard_info:{guard_level:3,start_time:now},pay_info:{order_id:'O',price:138000}}).priceExact,true);
    assert.equal(gift('SUPER_CHAT_MESSAGE',{uid:1,user_info:{uname:'观众'},id:123,price:30,message:'SC',start_time:now}).key,room+'|sc|123');
    assert.equal(p.extractSendGiftV2Records(room,{data}).length,1);
    const vint = n => { let x=BigInt(n); const out=[]; while(x>127n){out.push(Number(x&127n)|128);x>>=7n;}out.push(Number(x));return Buffer.from(out); };
    const scalar=(field,val)=>Buffer.concat([vint(field<<3),vint(val)]);
    const bytes=(field,val)=>{const body=Buffer.from(val);return Buffer.concat([vint((field<<3)|2),vint(body.length),body]);};
    const payload=Buffer.concat([scalar(1,1),bytes(2,'观众'),bytes(10,Buffer.concat([
        scalar(1,103),bytes(2,'测试付费礼物'),scalar(3,2),scalar(6,1000),scalar(8,2000),bytes(9,'tx'),scalar(10,now)]))]);
    const pb = p.extractSendGiftV2Records(room,{data:{pb:payload.toString('base64')}});
    assert.equal(pb.length,1); assert.equal(pb[0].quantity,2); assert.equal(pb[0].price,2);
});

test('rank, minutes, distinct emoji per message, timeline and historical search', t => {
    const a=memory(t), q=new Queries(a);
    const emoji={id:'emoji_1',name:'测试表情',image:'https://i0.hdslb.com/a.png'};
    a.push({scenes:[sceneOf()], chats:[chat('a',{emojis:[emoji,emoji]}),chat('b',{emojis:[emoji],time:now-120000}),chat('c',{uid:'456',user:'另一个',text:'忽略词'})],
        records:[record('sc','1')],custom_dict:[{key:'toolbox.customWords',value:'测试保留词',updatedAt:now},{key:'toolbox.ignoreWords',value:'忽略词',updatedAt:now}]});
    const params=new URLSearchParams({room,scene,window:'10',to:String(now)});
    const s=q.stats(params,now);
    assert.equal(s.total,3); assert.equal(s.uniqueUsers,2);assert.equal(s.bins.length,10);assert.equal(s.bins.reduce((a,b)=>a+b.count,0),3);
    assert.equal(s.emojiRank[0].count,2); assert.ok(s.wordRank.some(r=>r.word==='测试保留词')); assert.ok(!s.wordRank.some(r=>r.word==='忽略词'));
    const rank=q.page('chats',new URLSearchParams({room,rank:'e:id:emoji_1'}));
    assert.equal(rank.items.length,2);
    assert.equal(q.timeline(new URLSearchParams({room,uid:'123'})).items.length,3);
});

test('WBI known signed vector, cookie allowlist, encrypted credential roundtrip', t => {
    const sign=signWbi({foo:114,bar:514,zab:1919810},{img:'7cd084941338484aae1ad9425b84077c',sub:'4932caff0ff746eab6f01bf08b70ac45'},1702204169000);
    const input='bar=514&foo=114&wts=1702204169&zab=1919810';
    assert.equal(sign,input+'&w_rid='+createHash('md5').update(input+'ea1db124af3c7062474693fa704f4ff8').digest('hex'));
    const cookies=parseCookies('SESSDATA=synthetic; bili_jct=abc; unknown=bad; buvid3=xyz');
    assert.deepEqual(cookies,{SESSDATA:'synthetic',bili_jct:'abc',buvid3:'xyz'});
    const vault=new Vault(temp(t));
    vault.write(cookies);
    assert.equal(readFileSync(vault.path).includes('synthetic'),false);
    assert.deepEqual(vault.read(),cookies);
    vault.clear(); assert.deepEqual(vault.read(),{});
    const groups=emoteGroups('直播间',{packages:[{package_name:'房间',emoticons:[{url:'https://i0.hdslb.com/a.png',emoticon_name:'测试',perm:0}]}]});
    assert.equal(groups[0].items[0].locked,true);
});

test('real HTTP, static assets, API auth/CORS, WebSocket ticket, exports, restart and WAL', async t => {
    const directory=mkdtempSync(join(tmpdir(),'toolbox-http-'));
    const mock={initialize:async()=>{},status:()=>({saved:false,account:null}),room:async id=>({room:id,entered:id,live:false,title:'测试直播间',anchorName:'测试主播'})};
    let app=createApp({directory,bilibili:mock});
    const base=await app.start(0);
    const headers={'X-Toolbox-Token':app.token,'Content-Type':'application/json'};
    const api=(path,opts={})=>fetch(base+path,{headers,...opts});
    t.after(()=>{app?.close();rmSync(directory,{recursive:true,force:true,maxRetries:8,retryDelay:120});});
    assert.equal((await fetch(base+'/api/bootstrap')).status,401);
    assert.equal((await fetch(base+'/api/bootstrap',{headers:{...headers,Origin:'https://example.com'}})).status,403);
    assert.equal((await fetch(base+'/api/sync/status',{headers:{...headers,Origin:'https://live.bilibili.com'}})).headers.get('Access-Control-Allow-Origin'),'https://live.bilibili.com');
    const rejectedHost=await new Promise((resolve,reject)=>{
        require('node:http').get(base+'/',{headers:{Host:'attacker.example'}},res=>{res.resume();resolve(res.statusCode);}).on('error',reject);
    });
    assert.equal(rejectedHost,403);
    assert.ok((await (await fetch(base+'/')).text()).includes(app.token));
    for(const path of ['/style.css','/app.mjs','/words.mjs','/original-tiers.css']) assert.equal((await fetch(base+path)).status,200);
    const wsTicket=await (await api('/api/ws-ticket',{method:'POST'})).json();
    const socket=new WebSocket(base.replace('http','ws')+'/api/ws?ticket='+wsTicket.ticket,{origin:base});
    t.after(()=>socket.terminate());
    const first=once(socket,'message');
    assert.equal(JSON.parse((await first)[0]).type,'ready');
    const changed=once(socket,'message');
    const batch={scenes:[sceneOf()],chats:[chat('http')],records:[record('sc','1')],client:'scriptcat'};
    assert.equal((await api('/api/sync/push',{method:'POST',body:JSON.stringify(batch)})).status,200);
    assert.equal(JSON.parse((await changed)[0]).type,'archive');
    assert.equal((await (await api('/api/chats?room='+room)).json()).items.length,1);
    const exportBytes=Buffer.from(await (await api('/api/export?type=chats&room='+room)).arrayBuffer());
    assert.deepEqual([...exportBytes.subarray(0,3)],[239,187,191]);
    assert.ok(exportBytes.toString().includes('测试保留词'));
    assert.equal((await api('/api/rooms',{method:'POST',body:JSON.stringify({room})})).status,200);
    assert.equal((await api('/api/rooms/'+room,{method:'PATCH',body:JSON.stringify({enabled:false})})).status,200);
    assert.equal(app.archive.one('PRAGMA journal_mode').journal_mode,'wal');
    socket.terminate();
    app.close();app=null;
    app=createApp({directory,bilibili:mock});
    assert.equal(app.archive.one('SELECT COUNT(*) AS count FROM chats').count,1);
    assert.equal(app.archive.watched()[0].enabled,0);
});
