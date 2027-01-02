'use strict';

const { randomUUID } = require('node:crypto');
const { mkdirSync, openSync, writeSync, fsyncSync, closeSync, renameSync, rmSync } = require('node:fs');
const { join } = require('node:path');
const MAX_TIME = 8640000000000000;
const fail = (message, status=400) => Object.assign(Error(message), {status});
const validId = value => /^[1-9]\d{0,17}$/.test(String(value||''));
const validTime = value => Number.isSafeInteger(Number(value)) && Number(value)>0 && Number(value)<=MAX_TIME;
const clean = value => String(value||'').normalize('NFKC').trim().toLowerCase();
const cleanChatText = value => String(value||'').replace(/upower_(?=\[)/gi,'').trim();
const validName = value => value && value!=='未知用户' && !/[*＊]{2,}/.test(value);
const localKey = key => String(key).includes(':local:');
const samePerson = (a,b) => a.uid && b.uid ? String(a.uid)===String(b.uid) : validName(a.user)&&validName(b.user)&&clean(a.user)===clean(b.user);
const keyRoom = key => String(key||'').split(/[:|]/,1)[0];
const swapRoom = (value, room) => value==='unassigned' ? value : (keyRoom(value)===room?value:room+String(value).slice(keyRoom(value).length));
const payload = raw=>raw?JSON.parse(raw.payload):null;
const details = raw=>{try{return JSON.parse(raw.details||'{}')}catch{return {}}};
const kindCovers = (kind,table,row) => kind==='all' || table==='chats'&&kind==='chat' || table==='records'&&(kind==='gifts'&&['gift','guard'].includes(row.kind)||kind==='sc'&&row.kind==='sc');

function aliases(a,room) { return [...new Set([room,...a.rows('SELECT alias FROM room_aliases WHERE room=?',room).map(r=>r.alias)])]; }
function normalizedKey(a,key) {const r=keyRoom(key);return validId(r)?swapRoom(key,a.canonical(r)):key;}
function exactDeleted(a,scope,key) {
    return !!key && !!a.one('SELECT 1 AS hit FROM deletion_keys WHERE scope=? AND targetKey=?',scope,key);
}
function deleted(a,table,row,keys=[]) {
    const room=row.room, scope=table==='chats'?'chat':table==='records'?'record':'scene';
    if (scope!=='scene') {
        if ([row.key,...keys].some(k=>exactDeleted(a,scope,normalizedKey(a,k))))return true;
        // Unknown DOM fallback keys may arrive after the known dmid was deleted.
        if(scope==='chat') {
            for (const t of a.rows("SELECT targetKey,cutoffTime,details FROM deletions WHERE room=? AND scope='chat' AND cutoffTime BETWEEN ? AND ?",room,row.time-5000,row.time+5000)) {
                const prior=details(t).row;
                if(prior && (localKey(row.key)||localKey(t.targetKey)) &&
                    (localKey(row.key)&&localKey(t.targetKey)?Math.abs(row.time-prior.time)<=3000:true) &&
                    cleanChatText(row.text)===cleanChatText(prior.text) && samePerson(row,prior))return true;
            }
        }
    }
    const sceneId=scope==='scene'?row.id:row.sceneId;
    const time=scope==='scene'?row.startedAt:row.time;
    // Optional finite room cutoff on the standard unassigned scene marker
    // catches older offline-only browser scenes in the same indexed lookup.
    const relevant = a.rows("SELECT * FROM deletions WHERE room=? AND scope='scene' AND (sceneId=? OR (?='unassigned' AND rangeFrom>0 AND rangeFrom<=? AND rangeTo>=?) OR (sceneId='unassigned' AND json_extract(details,'$.roomCutoffTime')>=?))",room,sceneId||'unassigned',sceneId||'unassigned',time,time,time);
    return relevant.some(t=>{
        if(t.sceneId==='unassigned'&&Number(details(t).roomCutoffTime||0)>=time)return scope==='scene'?t.kind==='all':kindCovers(t.kind,table,row);
        // The extra room-cutoff candidate must not escape its time boundary.
        if(t.sceneId!==sceneId&&!(sceneId==='unassigned'&&t.rangeFrom>0&&time>=t.rangeFrom&&time<=t.rangeTo))return false;
        return scope==='scene'?t.kind==='all'&&t.sceneId===sceneId:t.cutoffTime>=time&&kindCovers(t.kind,table,row);
    });
}

function plan(a,spec,{remote=false,allowActive=false}={}) {
    if(!spec || !validId(spec.room)) throw fail('请选择有效房间');
    const room=a.canonical(String(spec.room)), scope=spec.scope, kind=spec.kind??(scope==='room'?'all':undefined);
    const now=Date.now();
    const selected={};
    let sceneId='',targetKey='',cutoffTime=now, scene=null,row=null,rangeFrom=0,rangeTo=0;
    if(scope==='room'){
        if(remote)throw fail('浏览器脚本不支持整房删除');
        if(!['all','chat','gifts','sc'].includes(kind))throw fail('无效删除类型');
        if(kind==='all'&&!allowActive&&a.scenes(room).some(scene=>a.active(scene,now)))throw fail('该房间有正在直播或近期同步中的场次，请先暂停双端采集并等待下播，或改用单场分类清空',409);
        if(kind==='all')selected.scenes={where:'room=?',args:[room]};
        if(kind==='all'||kind==='chat')selected.chats={where:'room=?',args:[room]};
        if(kind!=='chat')selected.records={where:'room=?'+(kind==='gifts'?" AND kind IN ('gift','guard')":kind==='sc'?" AND kind='sc'":''),args:[room]};
    }else if(scope==='scene'){
        if(!['all','chat','gifts','sc'].includes(kind))throw fail('无效删除类型');
        const input=String(spec.sceneId||'');
        if(input==='unassigned')sceneId=input;
        else{
            if(!validId(keyRoom(input))||a.canonical(keyRoom(input))!==room||!validTime(input.slice(keyRoom(input).length+1)))throw fail('请选择有效场次');
            sceneId=swapRoom(input,room);
        }
        scene=sceneId==='unassigned'?null:payload(a.one('SELECT payload FROM scenes WHERE room=? AND id=?',room,sceneId));
        if(sceneId!=='unassigned'&&!scene&&!remote)throw fail('该场次已不存在，请重新选择',409);
        if(kind==='all'&&sceneId!=='unassigned'&&scene&&!scene.endedAt&&!allowActive&&a.active(scene))throw fail('该场次仍在直播或近期正在采集。请先暂停桌面端和浏览器脚本采集，等待场次结束，或选择按分类清空。',409);
        cutoffTime=spec.cutoffTime!=null?Number(spec.cutoffTime):sceneId!=='unassigned'&&kind==='all'?MAX_TIME:scene?.endedAt?MAX_TIME:now;
        if(spec.cutoffTime==null&&sceneId==='unassigned'){
            const latest=a.one("SELECT MAX(time) AS time FROM (SELECT MAX(time) AS time FROM chats WHERE room=? AND sceneId='unassigned' UNION ALL SELECT MAX(time) AS time FROM records WHERE room=? AND sceneId='unassigned')",room,room)?.time;
            cutoffTime=Math.max(cutoffTime,latest||0);
        }
        if(!validTime(cutoffTime))throw fail('无效删除时间');
        if(remote&&(scope!=='scene'||!['gifts','sc'].includes(kind)||cutoffTime>now+120000))throw fail('无效浏览器脚本删除命令');
        if(kind==='all'&&sceneId!=='unassigned'){
            cutoffTime=MAX_TIME;
            rangeFrom=scene?.startedAt||Number(sceneId.slice(room.length+1));
            // Inferred estimatedEndedAt must never expand deletion ranges; use confirmed endedAt only.
            rangeTo=(scene?.sceneState==='ENDED'&&scene?.endedAt)||scene?.endedAt||Math.max(scene?.lastLiveAt||rangeFrom,rangeFrom)+60000;
            selected.scenes={where:'room=? AND id=?',args:[room,sceneId]};
        }
        const args=[room,sceneId,cutoffTime];
        const where='room=? AND sceneId=? AND time<=?';
        if(kind==='chat'||kind==='all')selected.chats={where,args};
        if(kind!=='chat')selected.records={where:where+(kind==='gifts'?" AND kind IN ('gift','guard')":kind==='sc'?" AND kind='sc'":''),args};
    }else if(scope==='chat'||scope==='record'){
        if(remote)throw fail('浏览器脚本仅支持按场分类删除');
        const table=scope==='chat'?'chats':'records';
        const given=String(spec.targetKey||'');
        if(!given||given.length>2048||!validId(keyRoom(given))||a.canonical(keyRoom(given))!==room)throw fail('无效记录标识');
        targetKey=normalizedKey(a,given);
        if(scope==='chat')targetKey=a.one('SELECT canonical FROM chat_aliases WHERE alias=?',targetKey)?.canonical||targetKey;
        else targetKey=a.one('SELECT canonical FROM guard_aliases WHERE alias=?',targetKey)?.canonical||targetKey;
        row=payload(a.one('SELECT payload FROM '+table+' WHERE room=? AND key=?',room,targetKey));
        if(!row)throw fail('该记录已不存在，请刷新',409);
        sceneId=row.sceneId||'unassigned';cutoffTime=row.time;
        scene=payload(a.one('SELECT payload FROM scenes WHERE room=? AND id=?',room,sceneId));
        selected[table]={where:'room=? AND key=?',args:[room,targetKey]};
    }else throw fail('无效删除范围');
    const count=(table,extra='')=>selected[table]?a.one('SELECT COUNT(*) AS n FROM '+table+' WHERE '+selected[table].where+extra,...selected[table].args).n:0;
    const counts={chats:count('chats'),gifts:count('records'," AND kind='gift'"),guards:count('records'," AND kind='guard'"),sc:count('records'," AND kind='sc'"),scenes:count('scenes')};
    const watched=a.one('SELECT anchorName FROM monitored_rooms WHERE room=?',room);
    const name=scene?.anchorName||a.one('SELECT anchorName FROM anchor_history WHERE room=?',room)?.anchorName||watched?.anchorName||a.scenes(room)[0]?.anchorName||'';
    return {scope,room,sceneId,kind:scope==='chat'?'chat':scope==='record'?(row.kind==='sc'?'sc':'gifts'):kind,targetKey,cutoffTime,rangeFrom,rangeTo,selected,counts,scene,row,anchorName:name,...(scope==='room'?{watched:!!watched}:{})};
}

function backup(a,p,directory) {
    if(!directory)throw fail('未配置备份目录',500);
    const filename='delete-backup-'+p.room+'-'+new Date().toISOString().replace(/[:.]/g,'-')+'-'+randomUUID().slice(0,8)+'.json';
    const path=join(directory,filename),tmp=path+'.tmp';let fd;
    try{
        mkdirSync(directory,{recursive:true,mode:0o700});
        fd=openSync(tmp,'wx',0o600);
        const write=value=>writeSync(fd,value,null,'utf8');
        write('{"format":"bilibili-live-toolbox-delete-v1","createdAt":'+Date.now()+',"target":'+JSON.stringify({room:p.room,scope:p.scope,sceneId:p.sceneId,kind:p.kind,targetKey:p.targetKey,counts:p.counts}));
        for(const table of ['scenes','chats','records']){
            write(',"'+table+'":[');
            let first=true;
            if(p.selected[table]){
                const {where,args}=p.selected[table];
                for(const raw of a.sql('SELECT payload FROM '+table+' WHERE '+where).iterate(...args)){
                    write((first?'':',')+raw.payload);first=false;
                }
            }
            write(']');
        }
        if(p.kind==='all'&&['scene','room'].includes(p.scope)){
   for(const table of ['scene_annotations','scene_bookmarks','scene_metrics','scene_events']){
    write(',"'+table+'":[');
    let sep='';
    const full=p.scope==='room';
    for(const row of a.sql('SELECT * FROM '+table+' WHERE room=?'+(full?'':' AND sceneId=?')).iterate(p.room,...(full?[]:[p.sceneId]))){
     write(sep+JSON.stringify(row));sep=',';
    }
    write(']');
   }
  }
  write('}');fsyncSync(fd);closeSync(fd);fd=undefined;renameSync(tmp,path);return path;
    }catch(error){
        if(fd!==undefined)try{closeSync(fd)}catch{}
        try{rmSync(tmp,{force:true})}catch{}
        throw fail('备份失败，删除已取消：'+String(error.message).slice(0,300),500);
    }
}

// Must run inside Archive.atomic. Exact keys supplement scene cutoff rules when a replay was reclassified or retimestamped.
function apply(a,p,id,author) {
    const at=Date.now();let effectiveCutoff=p.cutoffTime;
    const marker=(markerId,scope,sceneId,kind,cutoff,from=0,to=0,target='',detail={})=>a.run(
        'INSERT INTO deletions (id,scope,room,sceneId,kind,targetKey,cutoffTime,deletedAt,author,revision,rangeFrom,rangeTo,details) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',
        markerId,scope,p.room,sceneId,kind,target,cutoff,at,author,++a.change,from,to,JSON.stringify(detail));
    if(p.scope==='room'){
        // Expand to the existing scene protocol; never store a room scope in
        // the CHECK-constrained table. Include orphan scene IDs and unassigned.
        const sceneMap=new Map(a.scenes(p.room).map(scene=>[scene.id,scene]));
        const times=a.rows("SELECT sceneId,MIN(time) AS first,MAX(time) AS last FROM (SELECT sceneId,time FROM chats WHERE room=? UNION ALL SELECT sceneId,time FROM records WHERE room=?) GROUP BY sceneId",p.room,p.room);
        const timeMap=new Map(times.map(row=>[row.sceneId||'unassigned',row]));
        const ids=new Set([...sceneMap.keys(),...timeMap.keys()]);
        ids.delete('unassigned');ids.delete('');
        for(const sceneId of ids){
            const scene=sceneMap.get(sceneId),bounds=timeMap.get(sceneId);
            const parsed=Number(String(sceneId).slice(String(sceneId).indexOf(':')+1));
            const from=scene?.startedAt||(validTime(parsed)?parsed:bounds?.first)||0;
            const to=scene?(scene.endedAt||Math.min(MAX_TIME,Math.max(scene.lastLiveAt||from,from)+60000)):(bounds?.last||from);
            marker(randomUUID(),'scene',sceneId,p.kind,MAX_TIME,from,Math.max(from,to));
        }
        // The root marker also owns all exact deleted keys. A finite cutoff
        // deliberately permits later unassigned data and future broadcasts.
        const cutoff=Math.max(at,timeMap.get('unassigned')?.last||0);
        effectiveCutoff=cutoff;
        marker(id,'scene','unassigned',p.kind,cutoff,0,0,'',{roomCutoffTime:at});
    }else{
        marker(id,p.scope,p.sceneId,p.kind,p.cutoffTime,p.rangeFrom,p.rangeTo,p.targetKey,p.scope==='chat'?{row:p.row}:{});
    }
    if(p.selected.chats){
        const {where,args}=p.selected.chats;
        a.run("INSERT OR IGNORE INTO deletion_keys SELECT 'chat',key,? FROM chats WHERE "+where,id,...args);
        a.run("INSERT OR IGNORE INTO deletion_keys SELECT 'chat',alias,? FROM chat_aliases WHERE canonical IN (SELECT key FROM chats WHERE "+where+')',id,...args);
        a.run('DELETE FROM chat_aliases WHERE canonical IN (SELECT key FROM chats WHERE '+where+') OR alias IN (SELECT key FROM chats WHERE '+where+')',...args,...args);
    }
    if(p.selected.records){
        const {where,args}=p.selected.records;
        a.run("INSERT OR IGNORE INTO deletion_keys SELECT 'record',key,? FROM records WHERE "+where,id,...args);
        a.run("INSERT OR IGNORE INTO deletion_keys SELECT 'record',alias,? FROM guard_aliases WHERE canonical IN (SELECT key FROM records WHERE "+where+')',id,...args);
    }
    // Send bounded exact-key pages as well as the scope marker: a browser copy
    // can have a different scene assignment or timestamp, especially for DOM aliases.
    if(p.scope==='scene'||p.scope==='room'){
        let scope='',keys=[];
        const flush=()=>{
            if(!keys.length)return;
            a.run('INSERT INTO deletions (id,scope,room,sceneId,kind,targetKey,cutoffTime,deletedAt,author,revision,rangeFrom,rangeTo,details) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',
                randomUUID(),scope,p.room,p.sceneId,p.kind,keys[0],p.cutoffTime,at,author,++a.change,0,0,JSON.stringify({targetKeys:keys}));
            keys=[];
        };
        for(const key of a.sql('SELECT scope,targetKey FROM deletion_keys WHERE deletionId=? ORDER BY scope,targetKey').iterate(id)){
            if(scope!==key.scope||keys.length>=300){flush();scope=key.scope;}
            keys.push(key.targetKey);
        }
        flush();
    }
    for(const [table,{where,args}] of Object.entries(p.selected))a.run('DELETE FROM '+table+' WHERE '+where,...args);
    if(p.kind==='all')for(const table of ['scene_metrics','scene_annotations','scene_bookmarks']){
 if(p.scope==='room')a.run('DELETE FROM '+table+' WHERE room=?',p.room);
 else if(p.scope==='scene')a.run('DELETE FROM '+table+' WHERE room=? AND sceneId=?',p.room,p.sceneId);
}
 // Clean up desktop scene_events only on full scene/room deletion; preserve on category deletion.
    if(p.kind==='all'){
        if(p.scope==='room')a.run('DELETE FROM scene_events WHERE room=?',p.room);
        else if(p.scope==='scene'&&p.sceneId&&p.sceneId!=='unassigned')a.run('DELETE FROM scene_events WHERE room=? AND sceneId=?',p.room,p.sceneId);
    }
    return {id,counts:p.counts,cutoffTime:effectiveCutoff};
}
function publicPlan(p) {
    const {selected,...safe}=p;return safe;
}
function wire(a,t){
    const d=details(t);
    return {...t,details:undefined,...(validTime(d.roomCutoffTime)?{roomCutoffTime:d.roomCutoffTime}:{}),fingerprint:d.row?{key:d.row.key,time:d.row.time,uid:d.row.uid,user:d.row.user,text:d.row.text}:null,
        aliases:aliases(a,t.room),targetKeys:t.scope!=='scene'?(d.targetKeys||a.rows('SELECT targetKey FROM deletion_keys WHERE deletionId=?',t.id).map(x=>x.targetKey)):[]};
}
function rehome(a,alias,room) {
    // A short room ID may only become known after an offline deletion.
    const existing=a.rows('SELECT * FROM deletions WHERE room=? OR room=?',alias,room);
    for(const d of existing){
        const moved=d.room===alias;
        if(moved){
            const keys=a.rows('SELECT scope,targetKey FROM deletion_keys WHERE deletionId=?',d.id);
            for(const k of keys){
                const to=swapRoom(k.targetKey,room);
                a.run('INSERT OR IGNORE INTO deletion_keys VALUES (?,?,?)',k.scope,to,d.id);
            }
        }
        a.run('UPDATE deletions SET room=?,sceneId=?,targetKey=?,revision=? WHERE id=?',room,d.sceneId?swapRoom(d.sceneId,room):'',d.targetKey?swapRoom(d.targetKey,room):'',++a.change,d.id);
    }
}
module.exports={MAX_TIME,plan,backup,apply,publicPlan,wire,deleted,rehome,normalizedKey,fail};
