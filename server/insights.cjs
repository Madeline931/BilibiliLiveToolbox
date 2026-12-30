'use strict';
const {badInput,roomFor,identity,viewerSQL}=require('./analysis-common.cjs');
const {emojiKey,normalize}=require('./emojis.cjs');
const {STATS_CACHE_VERSION}=require('./db.cjs');
function audit(a,sampleRoom){
 const pages=a.one('PRAGMA page_count').page_count, size=a.one('PRAGMA page_size').page_size;
 const {pageStatement}=require('./query.cjs');
 const pair=sampleRoom?a.one("SELECT room,sceneId,user FROM chats WHERE room=? AND sceneId!='unassigned' LIMIT 1",sampleRoom):a.one('SELECT room,sceneId,user FROM chats LIMIT 1');
 const room=pair?.room||'1',scene=pair?.sceneId||'';
 const probes=[{room,scene},{room,q:'哈哈'},{room,scene,q:'哈哈'}].map(input=>{
    const {sql,args}=pageStatement('chats',new URLSearchParams(input));
    return {sql,args:[...args,1000]};
 });
 for(const table of ['chats','records'])probes.push({sql:viewerSQL(table,false),args:[room,pair?.user||'']});
 const plans=probes.map(({sql,args})=>{
   const st=a.sql(sql);let n=0;
   const start=performance.now();
   for(const row of st.iterate(...args))n++;
   return {sql,ms:+(performance.now()-start).toFixed(2),rows:n,plan:a.rows('EXPLAIN QUERY PLAN '+sql,...args).map(r=>r.detail)};
 });
 let objects=[],method='dbstat';
 try{objects=a.rows('SELECT name,sum(pgsize) bytes,sum(unused) unused FROM dbstat GROUP BY name ORDER BY bytes DESC')}
 catch{method='page_count';objects=a.rows("SELECT name FROM sqlite_master WHERE type='index'")}
 return {bytes:pages*size,free:a.one('PRAGMA freelist_count').freelist_count*size,method,objects,plans};
}

function bump(map,k,n=1){if(k)map.set(k,(map.get(k)||0)+n)}
function collect(q,rows,times=false){
 const first=new Map();
 function remember(k,t){if(times&&t&&(!first.has(k)||first.get(k)>t))first.set(k,t)}
 const words=new Map(),emotes=new Map(),people=new Set();
 let messages=0;
 for(const r of rows){
   messages++;const who=identity(r);if(who)people.add(who);
   const row=JSON.parse(r.payload);
   for(const word of q.tokens(row)){bump(words,word);remember('w:'+word,row.time)}
   const seen=new Set();
   for(const e of row.emojis||[]){
     const k=emojiKey(e);if(!k||seen.has(k))continue;seen.add(k);
     if(!emotes.has(k))emotes.set(k,{...normalize(e),key:k,count:0});
     emotes.get(k).count++;remember('e:'+k,row.time);
   }
 }
 return {...(times?{first:[...first]}:{}),messages,words:[...words],emotes:[...emotes.values()],people:[...people]};
}
function rollup(q,scene,mode=''){ 
 const a=q.archive,{id,room,revision}=scene;
 const cacheKey=JSON.stringify(['rollup-v1',room,id]),dictHash=q.dictRevision;
 const dataRev=a.sceneDataVersion(room,id);
 const hit=a.one('SELECT payload FROM scene_cache WHERE cacheKey=? AND dictHash=? AND sceneRev=? AND dataRev=? AND cacheVer=?',cacheKey,dictHash,revision,dataRev,STATS_CACHE_VERSION);
 if(hit){const data=JSON.parse(hit.payload);if(!mode||mode==='suggest'||data.first)return {...data,cached:true}}
 if(mode==='suggest'||mode==='peek'&&scene.endedAt>0)return null;
 const data=collect(q,a.sql('SELECT uid,user,room,payload FROM chats WHERE room=? AND sceneId=?').iterate(room,id),true);
 if(scene.endedAt>0)a.writeSceneCacheIfCurrent({cacheKey,dictHash,room,sceneId:id,sceneRev:revision,dataRev,mutationVersion:a.mutationVersion,payload:JSON.stringify(data)});
 return data;
}
function aggregate(q,p){
 q.dictionary();
 const a=q.archive;
 const room=roomFor(a,p);
 const ids=new Set(p.getAll('id'));
 const rows=q.archive.rows('SELECT room,id,endedAt,revision FROM scenes WHERE room=? ORDER BY startedAt',room).filter(r=>!ids.size||ids.has(r.id));
 if(ids.size&&ids.size!==rows.length)throw badInput('场次与房间不匹配');
 // Cache only complete-room top lists, never entire per-viewer sets. The reader
 // holds one SQLite snapshot throughout this request, including revision checks.
 const version=!ids.size?JSON.stringify([STATS_CACHE_VERSION,q.dictRevision,a.roomDataSnapshot(room)]):null;
 const prev=version&&q.roomTotals.get(room);
 if(prev&&prev.version===version){
   const finished=rows.filter(s=>s.endedAt>0);
   // A manual cache purge must still lead to a rebuild.
   if(finished.every(s=>a.one('SELECT 1 FROM scene_cache WHERE cacheKey=? AND cacheVer=? AND dictHash=? AND sceneRev=? AND dataRev=?',
      JSON.stringify(['rollup-v1',room,s.id]),STATS_CACHE_VERSION,q.dictRevision,s.revision,a.sceneDataVersion(room,s.id))))
     return {...prev.result,cached:finished.length};
 }
 const words=new Map(),emotes=new Map(),people=new Set();
 let total=0,cached=0;
 for(const s of rows){
   const part=rollup(q,s);total+=part.messages;if(part.cached)cached++;
   for(const [w,n] of part.words)bump(words,w,n);
   for(const e of part.emotes){const prev=emotes.get(e.key);if(prev)prev.count+=e.count;else emotes.set(e.key,e)}
   for(const id of part.people)people.add(id);
 }
 const rank=list=>list.sort((a,b)=>b.count-a.count).slice(0,20);
 const result={total,cached,scenes:rows.length,uniqueUsers:people.size,estimated:[...people].filter(x=>x.startsWith('name:')).length,
 wordRank:rank([...words].map(([word,count])=>({word,count}))),emojiRank:rank([...emotes.values()])};
 if(version){
    if(q.roomTotals.size>=12&&!q.roomTotals.has(room))q.roomTotals.delete(q.roomTotals.keys().next().value);
    q.roomTotals.set(room,{version,result});
 }
 return result;
}
function suggest(q,p){
 q.dictionary();
 const room=roomFor(q.archive,p),counts=new Map(),emoji=new Map();
 const scenes=q.archive.rows('SELECT room,id,revision,endedAt FROM scenes WHERE room=? ORDER BY startedAt DESC LIMIT 30',room);
 for(const s of scenes){
   const hit=rollup(q,s,'suggest');
   if(!hit)continue;
   for(const [w,n] of hit.words)bump(counts,w,n);
   for(const e of hit.emotes)bump(emoji,e.name,e.count);
 }
 const rank=(m,k)=>[...m].sort((a,b)=>b[1]-a[1]).slice(0,50).map(([x,count])=>({[k]:x,count}));
 return {wordRank:rank(counts,'word'),emojiRank:rank(emoji,'name')};
}
module.exports={suggest,aggregate,audit,identity,collect,rollup};