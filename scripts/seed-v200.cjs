'use strict';
// Generate a fresh synthetic database only. No default archive path.
const {Archive}=require('../server/db.cjs');
const fs=require('node:fs'),path=require('node:path');
const file=process.argv[2];
if(!file||path.basename(file)!=='synthetic-200.sqlite'||fs.existsSync(file))throw Error('Provide a fresh synthetic-200.sqlite path');
const a=new Archive(file);
const split=(n,i,total)=>Math.floor(n/total)+(i<n%total?1:0);
try{
 // Bulk load only in the brand new synthetic fixture. Restore exact original index DDL.
 const indexes=a.rows("SELECT name,sql FROM sqlite_master WHERE type='index' AND tbl_name='chats' AND sql IS NOT NULL");
 a.db.exec('PRAGMA cache_size=-196608; PRAGMA temp_store=FILE;');
 for(const row of indexes)a.db.exec('DROP INDEX '+row.name);
 const scene=a.db.prepare('INSERT INTO scenes VALUES(?,?,?,?,?,?,?)');
 const chats=a.db.prepare(`WITH RECURSIVE seq(i) AS (SELECT 0 UNION ALL SELECT i+1 FROM seq WHERE i+1<?)
 INSERT INTO chats SELECT k,r,s,t,u,n,txt,0,json_object('user',n,'uid',u,'text',txt,'time',t,'sceneId',s,'key',k,'room',r,'emojis',json(CASE WHEN i%50=0 THEN '[{"id":"1","name":"蓝莓"}]' ELSE '[]' END)) FROM
 (SELECT i,?||i k,? r,? s,?+i*70 t,cast(cast(100000+(i+?)%12955 as integer) as text) u,'模拟观众'||cast((i+?)%12955 as integer) n,'测试弹幕'||(i%30000)||' 蓝莓派' txt FROM seq)`);
 const rec=a.db.prepare('INSERT INTO records VALUES(?,?,?,?,?,?,?,?,?,?,?)');
 for(let i=0;i<93;i++){
   const big=i%5===0,idx=big?Math.floor(i/5):i-Math.ceil(i/5);
   const room=String(big?200000:200001+idx%8),start=Date.UTC(2026,8,1)+i*86400000,id=room+':'+start,end=start+7200000;
   const s={id,room,title:'模拟直播'+i,startedAt:start,endedAt:end,lastLiveAt:end-500,coverage:[[start,end-45000]]};
   a.db.exec('BEGIN');
   scene.run(id,room,start,end-500,end,i+1,JSON.stringify(s));
   chats.run(big?split(1324653,idx,19):split(969495,idx,74),id+'-',room,id,start,i,i);
   for(let j=0;j<split(44048,i,93);j++){
     const kind=['gift','sc','guard'][j%3],k=id+'|'+j,t=start+j*9000,u=String(100000+j),n='模拟观众'+j;
     const r={key:k,room,sceneId:id,time:t,uid:u,user:n,text:'模拟记录',kind,price:2,guardLevel:3,quantity:1};
     rec.run(k,room,id,t,u,n,r.text,kind,2,3,JSON.stringify(r));
   }
   a.db.exec('COMMIT');
   if(i%10===0)console.log('scenes',i+1);
 }
 for(const row of indexes){a.db.exec(row.sql);console.log(row.name)}
 a.run("UPDATE metadata SET value='93' WHERE key='revision'");
}finally{a.close()}
console.log('bytes',fs.statSync(file).size);
