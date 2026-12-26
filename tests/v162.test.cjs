'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const {readFileSync,mkdtempSync,rmSync} = require('node:fs');
const {tmpdir} = require('node:os');
const {join} = require('node:path');
const {Archive,normalizeDict,dataOf}=require('../server/db.cjs');
const {Bilibili}=require('../server/bilibili.cjs');
const {createEventParser}=require('../server/original-events.cjs');
const {createApp}=require('../server/main.cjs');
const {parseCustomList,sortWordsAlphaPinyin}=require('../server/words.cjs');
const {version}=require('../package.json');
const root=join(__dirname,'..'), room='10000001',uid='1000000001',now=Date.now();
const web=readFileSync(join(root,'web/app.mjs'),'utf8'), script=readFileSync(join(root,'bilibili-live-toolbox.user.js'),'utf8');
function temp(t){const directory=mkdtempSync(join(tmpdir(),'toolbox162-'));t.after(()=>rmSync(directory,{recursive:true,force:true,maxRetries:5,retryDelay:100}));return directory}
function slice(source,start,end){const a=source.indexOf(start),b=source.indexOf(end,a+start.length);assert.ok(a>=0&&b>a,start);return source.slice(a,b)}
function rowBuilder(){
    const rowCard=slice(web,'function rowCard(','const feedStates=');
    const node=(tag,props={},...children)=>({tag,props,children,append(...more){this.children.push(...more)}});
    const ctx={node,amountTier:()=> 'gift-t1',guardTier:n=>'gift-g'+n,guardLabels:['','总督','提督','舰长'],money:{format:n=>String(n)},when:()=>'',timeOnly:()=>'',image:e=>e.image?node('img',{src:e.image}):null,openTimeline:()=>{}};
    vm.createContext(ctx);vm.runInContext(rowCard+'\nthis.build=rowCard;',ctx);return ctx.build;
}
test('162 UID preview uses room_id_by_uid(uid), Master nickname fallback and real guard response shape',async t=>{
    const b=new Bilibili(temp(t));b.cookies={SESSDATA:'mock'};
    const seen=[];
    b.room=async id=>{assert.equal(id,room);return {room,uid,anchorName:'',title:'测试'};};
    b.data=async raw=>{
        const u=new URL(raw);seen.push(u.pathname);
        if(u.pathname.endsWith('/room_id_by_uid')){assert.equal(u.searchParams.get('uid'),uid);assert.equal(u.searchParams.get('mid'),null);return {room_id:Number(room)};}
        if(u.pathname.endsWith('/Master/info')){assert.equal(u.searchParams.get('uid'),uid);return {info:{uname:'示例主播A'}};}
        if(u.pathname.endsWith('/getInfoByUser')){assert.equal(u.searchParams.get('room_id'),room);return {privilegeType:3,fans_medal:{level:29}};}
        if(u.pathname.endsWith('/user/list'))return {emote:[{text:'[UP_1000000001_OAO]',url:'https://i0.hdslb.com/a.png',live:{identity:3,level_limit:20}},{text:'[UP_1000000001_HIGH]',url:'https://i0.hdslb.com/b.png',live:{identity:1,level_limit:20}}]};
        if(u.pathname.endsWith('/guide')||u.pathname.endsWith('/GetEmoticons'))return {};
        throw Error('unexpected endpoint '+u.pathname);
    };
    const result=await b.emotes({uid});
    assert.equal(result.room,room);assert.equal(result.anchorName,'示例主播A');
    assert.deepEqual(result.groups.flatMap(g=>g.items).map(e=>[e.name,e.locked]),[['OAO',false],['HIGH',true]]);
    assert.equal(seen.filter(s=>s.endsWith('/room_id_by_uid')).length,1);assert.ok(!seen.some(s=>s.includes('get_room_info_old')));
});
test('162 roomless UID history persists, preserves known room and merges when lookup later succeeds',async t=>{
    const directory=temp(t),file=join(directory,'archive.sqlite'),b=new Bilibili(directory);
    b.cookies={SESSDATA:'mock'};
    b.data=async raw=>{const u=new URL(raw);if(u.pathname.endsWith('/room_id_by_uid'))return {room_id:0};
        if(u.pathname.endsWith('/Master/info'))return {info:{uname:'未开播主播'}};
        if(u.pathname.endsWith('/MedalWall'))return {list:[]};
        if(u.pathname.endsWith('/user/list')||u.pathname.endsWith('/guide'))return {};
        throw Error('unexpected roomless request '+u.pathname);};
    const result=await b.emotes({uid});
    assert.equal(result.room,'');assert.equal(result.uid,uid);assert.equal(result.anchorName,'未开播主播');assert.deepEqual(result.errors,[]);
    let a=new Archive(file);
    // Simulate v1.6.1 before the additive UID history migration.
    a.remember({room:'555',uid:'111',anchorName:'原有主播'});a.db.exec('DROP TABLE anchor_uid_history');a.close();
    a=new Archive(file);a.remember(result);a.remember({uid:'222',anchorName:'另一主播'});a.close();
    a=new Archive(file);
    try {
        assert.deepEqual(a.history().map(r=>[r.room,r.uid,r.anchorName]).sort(),[['',uid,'未开播主播'],['','222','另一主播'],['555','111','原有主播']].sort());
        a.remember({room,uid});assert.equal(a.history().filter(r=>r.uid===uid).length,1);
        assert.equal(a.history().find(r=>r.uid===uid).anchorName,'未开播主播');
        a.remember({uid,anchorName:'新昵称'});const known=a.history().find(r=>r.uid===uid);
        assert.equal(known.room,room);assert.equal(known.anchorName,'新昵称');
    } finally {a.close();}
});
const rawGift={uid:19512,uname:'观众A',giftName:'小花花',giftId:5,num:2,coin_type:'gold',price:100,total_coin:200,tid:'gift-162',timestamp:now, sender_uinfo:{uid:19512,base:{name:'观众A'},guard:{level:3},medal:{name:'獭獭栞',level:29,guard_level:3}}};
const rawCombo={uid:19513,uname:'观众B',gift_name:'小花花',gift_id:5,combo_num:3,combo_total_coin:300,coin_type:'gold',batch_combo_id:'combo-162',timestamp:now,uinfo:{guard:{level:2},medal:{name:'牌子B',level:26,guard_level:2}}};
const rawSC={uid:19514,user_info:{uname:'观众C',guard_level:1},id:909,price:50,message:'测试 SC',start_time:now,medal_info:{medal_name:'牌子C',medal_level:31,guard_level:1}};
function pbGift(){
    const vint=n=>{let x=BigInt(n),out=[];while(x>127n){out.push(Number(x&127n)|128);x>>=7n;}out.push(Number(x));return Buffer.from(out)};
    const scalar=(field,val)=>Buffer.concat([vint(field<<3),vint(val)]);
    const bytes=(field,val)=>{const body=Buffer.from(val);return Buffer.concat([vint((field<<3)|2),vint(body.length),body])};
    return Buffer.concat([scalar(1,19512),bytes(4,'观众A'),bytes(10,Buffer.concat([scalar(1,103),bytes(2,'测试付费礼物'),scalar(3,2),scalar(6,1000),scalar(8,2000),bytes(9,'tx162'),scalar(10,now)]))]).toString('base64');
}
test('162 raw WS SEND_GIFT, COMBO_SEND, V2 JSON/PB and SC propagate guardLevel to database and actual row renderer',t=>{
    const p=createEventParser(()=>false),a=new Archive(':memory:');t.after(()=>a.close());
    const gift=p.extractRecord(room,{cmd:'SEND_GIFT',data:rawGift});
    const combo=p.extractRecord(room,{cmd:'COMBO_SEND',data:rawCombo});
    const sc=p.extractRecord(room,{cmd:'SUPER_CHAT_MESSAGE',data:rawSC});
    const v2=p.extractSendGiftV2Records(room,{cmd:'SEND_GIFT_V2',data:{...rawGift,tid:'gift-v2-json'}})[0];
    const pb=p.extractSendGiftV2Records(room,{cmd:'SEND_GIFT_V2',data:{pb:pbGift()}})[0];
    const pbDirect=createEventParser(()=>false).extractSendGiftV2Records(room,{cmd:'SEND_GIFT_V2',data:{pb:pbGift(),sender_uinfo:rawGift.sender_uinfo}})[0];
    assert.deepEqual([gift,combo,sc,v2,pb,pbDirect].map(r=>r.guardLevel),[3,2,1,3,3,3]);
    a.push({records:[gift,combo,sc,v2,pb]});
    const rows=a.rows('SELECT payload FROM records').map(dataOf),build=rowBuilder(),labels=['','总督','提督','舰长'];
    assert.equal(rows.length,5);
    for(const row of rows){const badge=build(row).children[0].children.find(x=>x.children?.includes(labels[row.guardLevel]));assert.ok(badge);assert.ok(badge.props.class.includes('gift-g'+row.guardLevel));}
    // A medal affiliation alone is not a current-room guard.
    const other=p.extractRecord('123456',{cmd:'SEND_GIFT',data:{...rawGift,sender_uinfo:{...rawGift.sender_uinfo,guard:undefined},tid:'other'}});
    assert.equal(other.guardLevel,0);
});
test('162 generated ScriptCat parser executes equivalent raw WS and two DOM fallback paths',()=>{
    const p=createEventParser(()=>false);
    const ctx={TextDecoder,decoder:new TextDecoder(),atob,Config:{get:()=>false},UserBadgeCache:p.UserBadgeCache,lookupGiftCatalog:()=>null,learnGiftPrice:()=>{},seenComboIds:new Map(),console,LOG_PREFIX:'test'};
    vm.createContext(ctx);
    vm.runInContext(slice(script,'    function parseGuardNumber(','    function extractDanmuWsBadges(')+
        slice(script,'        function base64ToBytes(','        function markWsRecorded(')+
        slice(script,'        function timestamp(','        async function writeRecords(')+
        slice(script,'        function parseDomGiftRow(','        function commitDomGiftRecord(')+
        '\nthis.parse=extractRecord;this.v2=extractSendGiftV2Records;this.dom=parseDomGiftRow;this.banner=parseTopGiftBanner;',ctx);
    assert.equal(ctx.parse(room,{cmd:'SEND_GIFT',data:rawGift}).guardLevel,3);
    assert.equal(ctx.parse(room,{cmd:'COMBO_SEND',data:rawCombo}).guardLevel,2);
    assert.equal(ctx.parse(room,{cmd:'SUPER_CHAT_MESSAGE',data:rawSC}).guardLevel,1);
    assert.equal(ctx.v2(room,{data:{...rawGift,tid:'v2'}})[0].guardLevel,3);
    assert.equal(ctx.v2(room,{data:{pb:pbGift()}})[0].guardLevel,3);
    const attrs={'data-uid':'19512','data-uname':'观众A','data-guard-level':'3','data-medal-name':'獭獭栞','data-medal-level':'29'};
    const dom={nodeType:1,isConnected:true,className:'gift-item',innerText:'观众A 投喂了 小花花 共2个',getAttribute:k=>attrs[k]||null,querySelector:()=>null,matches:s=>s.startsWith('.gift-item')};
    assert.equal(ctx.banner(room,dom).guardLevel,3);assert.equal(ctx.dom(room,dom).guardLevel,3);
    assert.doesNotMatch(script,/SC\s*[（(]\s*SC|B站SCSC/);
    assert.match(script,/room\/v2\/Room\/room_id_by_uid\?uid=/);assert.doesNotMatch(script,/get_room_info_old/);
});
test('162 frontend pagination hides newer on initial/empty/exhausted and reveals after earlier page',async()=>{
    const code=slice(web,'async function pagedFeed(','async function loadArchive(');
    const nodes={'archive-more':{},'archive-newer':{}},state={archiveOrder:'asc',archiveEpoch:1},feedStates=new Map();
    let response,ctx={state,feedStates,$:id=>nodes[id],url:(_p,args)=>args,api:async()=>response,feed:(_target,rows)=>feedStates.set('archive-feed',{rows})};
    vm.createContext(ctx);vm.runInContext(code+'\nthis.page=pagedFeed;',ctx);
    const run=async(mode,items,next)=>{response={items,next};await ctx.page('archive','archive-feed','/api/chats',{},1,mode,'');return nodes['archive-newer'].hidden};
    const row={time:100,key:'x'};
    assert.equal(await run('',[row],[100,'x']),true);
    assert.equal(await run('earlier',[row],null),false);
    assert.equal(await run('later',[row],[100,'x']),false);
    assert.equal(await run('later',[row],null),true);
    assert.equal(await run('earlier',[],null),true);
    assert.equal(await run('',[],null),true);
});
test('162 server, web and original dictionary matcher preserve English phrases and normalize case/length/sort identically',async()=>{
    const browser=await import('../web/words.mjs');
    const raw='hello world,Hello World，香蕉、苹果；Mixed CASE\n mixed case \r\n  GPU   Storage ; 1234567890123456789012345';
    const n=normalizeDict(raw),expected=sortWordsAlphaPinyin(parseCustomList(raw)).join('\n');
    assert.equal(n,expected);assert.equal(browser.normalizeDict(raw),n);
    assert.ok(n.includes('hello world'));assert.ok(n.includes('GPU Storage'));assert.ok(n.includes('Mixed CASE'));
    assert.equal(n.split('\n').length,5);assert.ok(!n.includes('Hello World'));assert.ok(!n.includes('1234567890123456789012345'));
    const a=new Archive(':memory:');try{a.push({custom_dict:[{key:'toolbox.customWords',value:raw,updatedAt:now}]});assert.equal(a.dictionary()['toolbox.customWords'],n);}finally{a.close();}
});
test('162 malformed open bracket does not consume later emoji, scene title fixed, runtime API versions synchronized',async t=>{
    const build=rowBuilder(),row=build({text:'破损[前缀[a][b][a]',emojis:[{name:'a',rawName:'[a]',image:'a.png'},{name:'b',rawName:'[b]',image:'b.png'}]});
    assert.deepEqual(Array.from(row.children[1].children.filter(x=>x?.tag==='img').map(x=>x.props.src)),['a.png','b.png','a.png']);
    assert.ok(row.children[1].children.includes('破损[前缀'));
    assert.match(readFileSync(join(root,'web/index.html'),'utf8'),/标题记录与采集时段/);
    const app=createApp({directory:temp(t),bilibili:{initialize:async()=>{},status:()=>({})}});
    try{const base=await app.start(0);const health=await fetch(base+'/api/health').then(r=>r.json());
        const status=await fetch(base+'/api/sync/status',{headers:{'X-Toolbox-Token':app.token}}).then(r=>r.json());
        assert.equal(health.version,version);assert.equal(status.version,version);
        assert.match(script,new RegExp('@version\\s+'+version.replaceAll('.','\\.')));
    }finally{app.close();}
});
