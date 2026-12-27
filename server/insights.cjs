'use strict';
const {emojiKey,normalize}=require('./emojis.cjs');
const {roomId,STATS_CACHE_VERSION}=require('./db.cjs');
function audit(a){
 const pages=a.one('PRAGMA page_count').page_count, size=a.one('PRAGMA page_size').page_size;
 const plans=['SELECT time,key FROM chats WHERE room=? AND sceneId=? ORDER BY time DESC,key DESC LIMIT 1000',
 'SELECT count(*) FROM chats WHERE room=? AND instr(lower(text),lower(?))',
 'SELECT uid,user,text FROM chats WHERE room=? AND sceneId=?'].map(sql=>{
   const st=a.sql(sql);let n=0;const pair=a.one('SELECT room,sceneId FROM chats LIMIT 1');
   const args=[pair?.room||'1',sql.includes('instr')?'哈哈':pair?.sceneId||''];
   const start=performance.now();
   for(const row of st.iterate(...args))n++;
   return {sql,ms:+(performance.now()-start).toFixed(2),rows:n,plan:a.rows('EXPLAIN QUERY PLAN '+sql,...args).map(r=>r.detail)};
 });
 let objects=[],method='dbstat';
 try{objects=a.rows('SELECT name,sum(pgsize) bytes,sum(unused) unused FROM dbstat GROUP BY name ORDER BY bytes DESC')}
 catch{method='page_count';objects=a.rows("SELECT name FROM sqlite_master WHERE type='index'")}
 return {bytes:pages*size,free:a.one('PRAGMA freelist_count').freelist_count*size,method,objects,plans};
}
function identity(row){
 const id=String(row.uid||'');
 if(/^[1-9]\d*$/.test(id))return 'uid:'+id;
 return row.user&&!['匿名','***','匿名用户'].includes(row.user)?'name:'+row.room+':'+row.user:null;
}
function bump(map,k,n=1){if(k)map.set(k,(map.get(k)||0)+n)}
function rollup(q,scene){
 const a=q.archive,{id,room,revision}=scene;
 const cacheKey=JSON.stringify(['rollup-v1',room,id]),dictHash=q.dictRevision;
 const dataRev=a.sceneDataVersion(room,id);
 const hit=a.one('SELECT payload FROM scene_cache WHERE cacheKey=? AND dictHash=? AND sceneRev=? AND dataRev=? AND cacheVer=?',cacheKey,dictHash,revision,dataRev,STATS_CACHE_VERSION);
 if(hit)return {...JSON.parse(hit.payload),cached:true};
 const words=new Map(),emotes=new Map(),people=new Set();
 let messages=0;
 for(const r of a.sql('SELECT uid,user,room,payload FROM chats WHERE room=? AND sceneId=?').iterate(room,id)){
   messages++;const who=identity(r);if(who)people.add(who);
   const row=JSON.parse(r.payload);
   for(const word of q.tokens(row))bump(words,word);
   const seen=new Set();
   for(const e of row.emojis||[]){
     const k=emojiKey(e);if(!k||seen.has(k))continue;seen.add(k);
     if(!emotes.has(k))emotes.set(k,{...normalize(e),key:k,count:0});
     emotes.get(k).count++;
   }
 }
 const data={messages,words:[...words],emotes:[...emotes.values()],people:[...people]};
 if(scene.endedAt>0)a.writeSceneCacheIfCurrent({cacheKey,dictHash,room,sceneId:id,sceneRev:revision,dataRev,mutationVersion:a.mutationVersion,payload:JSON.stringify(data)});
 return data;
}
function aggregate(q,p){
 q.dictionary();
 const room=roomId(p.get('room'));if(!room)throw Error('请选择房间');
 const ids=new Set(p.getAll('id'));
 const rows=q.archive.rows('SELECT room,id,endedAt,revision FROM scenes WHERE room=? ORDER BY startedAt',room).filter(r=>!ids.size||ids.has(r.id));
 if(ids.size&&ids.size!==rows.length)throw Error('场次与房间不匹配');
 const words=new Map(),emotes=new Map(),people=new Set();
 let total=0,cached=0;
 for(const s of rows){
   const part=rollup(q,s);total+=part.messages;if(part.cached)cached++;
   for(const [w,n] of part.words)bump(words,w,n);
   for(const e of part.emotes){const prev=emotes.get(e.key);if(prev)prev.count+=e.count;else emotes.set(e.key,e)}
   for(const id of part.people)people.add(id);
 }
 const rank=list=>list.sort((a,b)=>b.count-a.count).slice(0,20);
 return {total,cached,scenes:rows.length,uniqueUsers:people.size,estimated:[...people].filter(x=>x.startsWith('name:')).length,
 wordRank:rank([...words].map(([word,count])=>({word,count}))),emojiRank:rank([...emotes.values()])};
}
module.exports={aggregate,audit,identity};