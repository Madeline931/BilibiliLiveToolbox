'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {Archive}=require('../server/db.cjs');
const {reader}=require('../server/reader.cjs');
function fixture(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'blt-lab-')),file=path.join(dir,'archive.sqlite');
 const a=new Archive(file),room='10201',start=Date.UTC(2026,11,6,15,58);
 const r=reader(a,file);
 t.after(()=>{r.close();a.close();fs.rmSync(dir,{recursive:true,force:true,maxRetries:5})});
 const ids=[];
 for(let i=0;i<2;i++){
   const startedAt=start+i*86400000,id=room+':'+startedAt;ids.push(id);
   const raw={room,sceneId:id,user:'同名',uid:'701',time:startedAt+100};
   const result=a.push({scenes:[{room,id,startedAt,lastLiveAt:startedAt+299000,endedAt:startedAt+300000,coverage:[[startedAt,startedAt+30000],[startedAt+75000,startedAt+300000]]}],
    chats:[{...raw,key:room+':dmid:s'+i,text:'蓝莓派',emojis:[{name:'[蓝莓]',id:'123'}]}],
    records:[{...raw,kind:'guard',text:'舰长',key:room+'|guard|'+i,price:12.34,quantity:1}]});
   if(result.rejected.length)throw Error(JSON.stringify(result.rejected));
 }
 return {a,r,room,file,dir,start,ids,p:(obj={})=>new URLSearchParams({room,...obj})};
}
module.exports={fixture};