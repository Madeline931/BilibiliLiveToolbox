'use strict';
const cleanName = v => String(v||'').trim().replace(/^\[|\]$/g,'').replace(/^(?:UPOWER|UP)_\d+_/i,'');
const cleanId = v => String(v||'').trim().replace(/^\[|\]$/g,'').toLowerCase();
function imageKey(v) {
 if (!v) return '';
 try { const u=new URL(v,'https://live.bilibili.com/'); return /(^|\.)hdslb\.com$/i.test(u.hostname) ? 'image:hdslb.com'+u.pathname.replace(/@.*$/,'') : 'image:'+u.href; } catch {return '';}
}
const emojiKey = e => imageKey(e.image) || (e.id ? 'id:'+cleanId(e.id) : 'name:'+cleanName(e.name||e.rawName).toLowerCase());
function normalize(e) { return {...e,rawName:e.rawName||e.name||e.id||'',name:cleanName(e.name||e.rawName||e.id)}; }
function mergeEmojis(...lists) {
 const out=[];
 for(const e of lists.flat()) {
  if(!e || typeof e!=='object') continue;
  const x=normalize(e), k=emojiKey(x);
  const i=out.findIndex(y=>emojiKey(y)===k || (x.id && y.id && cleanId(x.id)===cleanId(y.id)) || (x.rawName && x.rawName===y.rawName && (!x.image||!y.image)));
  if(i<0) out.push(x); else {const y=out[i];out[i]={...y,...x,id:x.id||y.id,image:x.image||y.image,rawName:(String(x.rawName).startsWith('[')?x.rawName:String(y.rawName).startsWith('[')?y.rawName:x.rawName||y.rawName),name:x.name||y.name};}
 }
 return out;
}
module.exports={cleanName,cleanId,imageKey,emojiKey,normalize,mergeEmojis};
