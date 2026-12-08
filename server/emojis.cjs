'use strict';
const stripUpower = value => String(value || '').replace(/upower_(?=\[)/gi, '');
const fullName = value=>stripUpower(value).trim().replace(/^\[|\]$/g,'').trim();
function cleanName(v) {
 const name=fullName(v).replace(/^(?:UPOWER|UP)_\d+_/i,'').trim();
 const face=name.replace(/\s+/g,'');
 if(/^(?:[oOtTqQxX]|[>\-^=._<])_(?:[oOtTqQxX]|[>\-^=._<])$/.test(face))return name;
 const i=name.lastIndexOf('_');
 if(i<0)return name;
 const prefix=name.slice(0,i).trim(),suffix=name.slice(i+1).trim();
 return suffix&&(/[\p{Script=Han}]/u.test(prefix)||prefix.length>=3&&/[a-z0-9]/i.test(prefix))?suffix:name;
}
const cleanId = v => fullName(v).toLowerCase();
function imageKey(v) {
 if (!v) return '';
 try { const u=new URL(v,'https://live.bilibili.com/'); return /(^|\.)hdslb\.com$/i.test(u.hostname) ? 'image:hdslb.com'+u.pathname.replace(/@.*$/,'') : 'image:'+u.href; } catch {return '';}
}
const fullEmojiName=e=>fullName(e.fullName||e.rawName||e.name||e.id);
const emojiKey = e => imageKey(e.image) || (e.id ? 'id:'+cleanId(e.id) : 'name:'+fullEmojiName(e).toLowerCase());
function normalize(e) {
 const id=e.id?fullName(e.id):'';
 const rawName=stripUpower(e.rawName||e.fullName||e.name||id||'');
 return {...e,id,rawName,fullName:fullEmojiName({...e,id,rawName}),name:cleanName(e.name||rawName||e.fullName||id)};
}
function mergeEmojis(...lists) {
 const out=[];
 for(const e of lists.flat()) {
  if(!e || typeof e!=='object') continue;
  const x=normalize(e), k=emojiKey(x);
  const i=out.findIndex(y=>emojiKey(y)===k || ((!x.image||!y.image)&&((x.id&&y.id&&cleanId(x.id)===cleanId(y.id))||(fullEmojiName(x)&&fullEmojiName(x)===fullEmojiName(y)))));
  if(i<0)out.push(x);else {
    const y=out[i],rawName=(String(x.rawName).startsWith('[')?x.rawName:String(y.rawName).startsWith('[')?y.rawName:x.rawName||y.rawName);
    out[i]=normalize({...y,...x,id:x.id||y.id,image:x.image||y.image,rawName,fullName:fullName(rawName)||x.fullName||y.fullName,name:x.name||y.name});
  }
 }
 return out;
}
module.exports={stripUpower,cleanName,cleanId,imageKey,emojiKey,normalize,mergeEmojis,fullEmojiName,fullName};
