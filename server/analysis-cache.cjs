'use strict';
const {createHash}=require('node:crypto');
const {STATS_CACHE_VERSION}=require('./db.cjs');

// Reader-local only. Cache weights use serialized bytes plus an allowance for JS objects.
class AnalysisCache {
 constructor(limit=64*1024*1024){this.limit=limit;this.used=0;this.entries=new Map()}
 remove(key){
   const old=this.entries.get(key);
   if(old){this.used-=old.size;this.entries.delete(key)}
 }
 read(key,version,build){
   const item=this.entries.get(key);
   this.remove(key);
   if(item?.version===version){
     this.entries.set(key,item);this.used+=item.size;return item.data;
   }
   const data=build(),size=512+key.length*2+Buffer.byteLength(JSON.stringify(data))*3;
   if(size>this.limit)return data;
   while(this.used+size>this.limit)this.remove(this.entries.keys().next().value);
   this.entries.set(key,{data,size,version});this.used+=size;
   return data;
 }
}
function snapshot(q,rooms){
 const a=q.archive;
 q.dictionary();
 const revisions=rooms?rooms.map(room=>[room,a.roomDataSnapshot(room)]):a.roomDataSnapshot();
 const aliases=a.rows('SELECT alias,room FROM room_aliases ORDER BY alias');
 return createHash('sha256').update(JSON.stringify([STATS_CACHE_VERSION,revisions,aliases,q.dictRevision])).digest('hex');
}
function memo(q,key,version,build){
 q.analysisCache??=new AnalysisCache();
 return q.analysisCache.read(JSON.stringify(key),version,build);
}
module.exports={AnalysisCache,snapshot,memo};
