'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const {readFileSync}=require('node:fs'),{join}=require('node:path');
const root=join(__dirname,'..');
test('161 frontend repeats inline emoji in token order and shows independent guard on all rows',()=>{
 const source=readFileSync(join(root,'web/app.mjs'),'utf8');
 const rowCard=source.slice(source.indexOf('function rowCard('),source.indexOf('const feedStates='));
 function node(tag,props={},...children){return {tag,props,children,append(...more){this.children.push(...more)}}}
 const context={node,amountTier:()=> 'gift-t1',guardTier:n=>'gift-g'+n,guardLabels:['','总督','提督','舰长'],money:{format:n=>String(n)},when:()=>'',timeOnly:()=>'',image:e=>e.image?node('img',{src:e.image}):null,openTimeline:()=>{}};
 vm.createContext(context);vm.runInContext(rowCard+'\nthis.build=rowCard;',context);
 const base={user:'用户',guardLevel:3,medalName:'牌子',medalLevel:29,medalGuard:3,text:'[b][a][a]',emojis:[{name:'a',rawName:'[a]',image:'a.png'},{name:'b',rawName:'[b]',image:'b.png'}]};
 const tree=context.build(base),text=tree.children[1];
 assert.deepEqual(Array.from(text.children.filter(x=>x?.tag==='img').map(x=>x.props.src)),['b.png','a.png','a.png']);
 for(const kind of ['chat','gift','guard','sc']){
  const row=context.build({...base,kind,price:30});
  const badges=row.children[0].children;assert.ok(badges.some(x=>x.children?.includes('舰长')));assert.ok(badges.some(x=>x.children?.includes('牌子 29')));assert.ok(!JSON.stringify(badges).includes('舰·'));
 }
});
test('161 ScriptCat DOM dmid lookup is per-message and declines top activity frame',()=>{
 const source=readFileSync(join(root,'scripts/local-sync-userscript.js'),'utf8');let watches=0;
 const context={CONFIG_SCHEMA:{},IS_LIVE_HOST:true,isLiveRoomHostFrame:()=>false,gmGet:()=>null,gmSet:()=>{},gmWatch:()=>{watches++},Config:{},setTimeout:()=>1,clearTimeout(){}};
 vm.createContext(context);vm.runInContext(source+'\nthis.bridge=LocalSyncModule;',context);
 context.bridge.attach();assert.equal(watches,0);
 const make=id=>({info:[[0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,{extra:JSON.stringify({id_str:id})}],'[a]',[1,'user']]});
 context.bridge.rememberDanmu('123',make('d1'));context.bridge.rememberDanmu('123',make('d2'));
 const row={};assert.equal(context.bridge.matchDanmu('123','1','user','[a]',row),'d1');assert.equal(context.bridge.matchDanmu('123','1','user','[a]',row),'d1');assert.equal(context.bridge.matchDanmu('123','1','user','[a]',{}),'d2');
 assert.equal(context.bridge.matchDanmu('123','1','user','[a]',{}),'');
});
