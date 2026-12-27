'use strict';
const {Archive}=require(require('path').resolve(process.argv[2],'server/db.cjs'));
if(require('fs').existsSync(process.argv[3]))throw Error('Use a fresh synthetic path');
const file=process.argv[3],size=Number(process.argv[4]||352000),a=new Archive(file);
const skew=process.argv[5]==='--scale';
const t=skew?Date.UTC(2026,8,1):Date.now()-30*86400000;
function sceneSize(i){
 if(!skew)return Math.floor(size/88)+(i<size%88?1:0);
 if(i%9===0)return 127001;
 const rest=2180000-1270010;
 return Math.floor(rest/78)+(i-Math.floor(i/9)-1<rest%78?1:0);
}
try {
  const ins=a.db.prepare("INSERT INTO scenes VALUES (?,?,?,?,?,?,?)");
  const chat=a.db.prepare(`WITH RECURSIVE nums(i) AS(SELECT 0 UNION ALL SELECT i+1 FROM nums WHERE i+1<?)
    INSERT INTO chats SELECT k,room,sid,tm,u,n,body,0,json_object('key',k,'room',room,'sceneId',sid,'time',tm,'uid',u,'user',n,'text',body,'guardLevel',0,'source','ws','id',i) FROM
    (SELECT i,?||i k,? room,CASE WHEN i=0 THEN 'unassigned' ELSE ? END sid,?+i*100 tm,CAST(100000+i%12345 AS TEXT) u,'模拟观众'||(i%12345) n,'测试弹幕'||i||' 哈哈' body FROM nums)`);
  const rec=a.db.prepare('INSERT INTO records VALUES(?,?,?,?,?,?,?,?,?,?,?)');
  for(let i=0;i<88;i++){
    const room=''+(200000+i%9),startedAt=t+18000000*i,id=room+':'+startedAt, lastLiveAt=startedAt+15000000;
    const endedAt=i>=81?0:lastLiveAt;
    const sc={room,id,startedAt,lastLiveAt,endedAt,coverage:[[startedAt,startedAt+4000000],[startedAt+4045000,lastLiveAt]],title:'模拟直播'+i};
    a.db.exec('BEGIN IMMEDIATE');
    ins.run(id,room,startedAt,lastLiveAt,endedAt,i+1,JSON.stringify(sc));
    chat.run(sceneSize(i),room+':dmid:'+i+'-',room,id,startedAt);
    for(let j=0;j<400;j++){
      const kind=['gift','guard','sc'][j%3],key=room+'|'+kind+'|'+i+'-'+j,sceneId=j===0?'unassigned':id,time=skew&&i<9&&j===399?endedAt+(i===8?148000:15000):startedAt+j*6000,price=(j%1000+1)/100;
      const row={room,key,sceneId,time,user:'模拟',uid:'1001',text:'礼物',kind,price,guardLevel:0};
      rec.run(key,room,sceneId,time,row.uid,row.user,row.text,kind,price,0,JSON.stringify(row));
    }
    a.db.exec("COMMIT");
    if(i%10===0)console.log(i);
  }
  a.db.exec("UPDATE metadata SET value='88' WHERE key='revision'");
  if(skew)a.db.exec("DELETE FROM metadata WHERE key='v167-migration'; DROP TABLE IF EXISTS scene_events; DROP TABLE IF EXISTS scene_data_versions; ALTER TABLE scene_cache DROP COLUMN cacheVer; ALTER TABLE scene_cache DROP COLUMN dataRev");
}finally{a.close()}
console.log('done',require('fs').statSync(file).size);

