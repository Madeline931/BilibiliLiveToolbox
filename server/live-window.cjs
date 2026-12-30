'use strict';
const {createHash}=require('node:crypto');
const {pageStatement}=require('./query.cjs');
// Keep only fingerprints. On a correction, replace the bounded window in a single
// response. A stale browser cursor or a restarted worker uses the same fallback.
function liveWindow(q,table,p){
 const limit=Math.max(1,Math.min(1000,Math.floor(+p.get('limit'))||100));
 const base=new URLSearchParams(p);
 for(const key of ['after','afterKey','before','beforeKey','order','windowTag'])base.delete(key);
 const scope=table+'?'+base;
 const cache=q.windows??=new Map();
 const prior=cache.get(scope);
 const valid=prior&&prior.tag===p.get('windowTag')&&prior.key===p.get('afterKey')&&prior.time===Number(p.get('after'));
 const a=q.archive;
 // Raw event pages only depend on data revisions. Always recheck legacy rows without a counter.
 const room=require('./db.cjs').roomId(p.get('room'));
 const rev=room?a.sceneDataVersion(room,p.get('scene').slice(0,100)):0;
 if(valid&&rev>0&&prior.rev===rev)return {items:[],windowTag:prior.tag};
 const changed=valid?q.page(table,new URLSearchParams([...base,['after',String(prior.time)],['afterKey',prior.key],['order','asc']])):null;
 const {sql,args}=pageStatement(table,base);
 const hashes=[];
 for(const row of a.sql(sql).iterate(...args,limit))hashes.push(createHash('sha256').update(row.payload).digest('base64'));
 const tag=createHash('sha256').update(scope).update(hashes.join('')).digest('hex');
 const added=changed?.items.length||0;
 const incremental=valid&&!changed.next&&hashes.length===Math.min(limit,added+prior.hashes.length)&&
     hashes.slice(added).every((hash,i)=>hash===prior.hashes[i]);
 const items=incremental?changed.items:q.page(table,base).items;
 const top=incremental?items.at(-1)||prior:items[0];
 if(cache.size>=16)cache.delete(cache.keys().next().value);
 cache.set(scope,{hashes,rev,tag,time:top?.time,key:top?.key});
 return {items,windowTag:tag,replace:!incremental,overflow:!!changed?.next};
}
function wall(a,p){
 const now=Date.now(),out={};
 const cache=a.wallCache??=new Map();
 for(const key of cache.keys())if(!p.has(key))cache.delete(key);
 for(const [room,id] of p){
   const count=from=>a.one('SELECT count(*) n FROM chats WHERE room=? AND sceneId=? AND time>=? AND time<=?',room,id,from,now).n;
   const rev=a.sceneDataVersion(room,id),prior=cache.get(room);
   const totals=rev&&prior?.id===id&&prior.rev===rev?prior.totals:{
    chats:a.one('SELECT count(*) n FROM chats WHERE room=? AND sceneId=?',room,id).n,
    yuan:a.one('SELECT sum(price) n FROM records WHERE room=? AND sceneId=?',room,id).n||0,
    recent:a.rows("SELECT user,text,price,kind FROM records WHERE room=? AND sceneId=? AND kind IN ('guard','sc') ORDER BY time DESC LIMIT 2",room,id)};
   cache.set(room,{id,rev,totals});out[room]={minute:count(now-60000),five:count(now-300000)/5,...totals};
 }
 return out;
}
module.exports={liveWindow,wall};