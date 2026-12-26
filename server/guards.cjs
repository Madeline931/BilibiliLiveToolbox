'use strict';

// Shared with the userscript's presentation reconciler. A command may represent
// a purchase only once, unless a platform order ID explicitly identifies it.
const GUARD_COMMANDS = ['GUARD_BUY','USER_TOAST_MSG','USER_TOAST_MSG_V2','DOM'];
const GUARD_WINDOW = 15000;
const guardUid = row => String(row.uid || '').trim().replace(/^0$/, '');
const guardName = row => {
    const name = String(row.user || '').normalize('NFKC').trim().toLowerCase();
    return name && name !== '未知用户' && !/[*＊]/.test(name) && !/^在主播|的直播间$/.test(name) ? name : '';
};
function guardOrder(row) {
    const id=String(row.orderId || '').trim();
    if(id && id!=='0')return id;
    return String(row.key||'').match(/^\d+\|guard\|order\|(.+)$/)?.[1] || '';
}
function guardCommands(row) {
    const known = new Set(Array.isArray(row.guardCommands) ? row.guardCommands : []);
    known.add(row.guardCommand);
    if (String(row.source).toLowerCase()==='dom' || String(row.key).includes('|guard|dom|')) known.add('DOM');
    // Older merged payloads sometimes retained the original protocol in key only.
    try {
        const suffix=String(row.key||'').split('|guard|')[1];
        const parsed=JSON.parse(suffix);
        if(Array.isArray(parsed))known.add(parsed.at(-1));
    } catch {}
    return GUARD_COMMANDS.filter(cmd => known.has(cmd));
}
function guardIdentity(a,b) {
    const ua=guardUid(a),ub=guardUid(b);
    if(ua&&ub)return ua===ub?2:0;
    const na=guardName(a),nb=guardName(b);
    return na&&na===nb?1:0;
}
function guardCompatible(a,b) {
    const ao=guardOrder(a),bo=guardOrder(b);
    if(String(a.room)!==String(b.room)||!Number(a.guardLevel)||Number(a.guardLevel)!==Number(b.guardLevel)
      ||Number(a.quantity||1)!==Number(b.quantity||1)||Math.abs(Number(a.time)-Number(b.time))>GUARD_WINDOW
      ||!guardIdentity(a,b)||(ao&&bo&&ao!==bo))return false;
    if(ao&&ao===bo)return true;
    const ac=guardCommands(a),bc=guardCommands(b);
    if(ac.some(cmd=>bc.includes(cmd)))return false;
    if(a.priceExact&&b.priceExact&&a.price!=null&&b.price!=null&&Number(a.price)!==Number(b.price))return false;
    // Legacy rows without a recoverable command are paired only on complementary
    // estimated/actual prices (the v1.6.2 compatibility path).
    return ac.length&&bc.length ? true : Boolean(a.priceExact)!==Boolean(b.priceExact);
}
function guardCandidate(row, candidates) {
    const matches=candidates.filter(other=>guardCompatible(row,other));
    const order=guardOrder(row);
    const ordered=order?matches.filter(other=>guardOrder(other)===order):[];
    if(ordered.length===1)return ordered[0];
    const uidMatches=matches.filter(other=>guardIdentity(row,other)===2);
    const best=uidMatches.length?uidMatches:matches;
    // A close pair of distinct purchases is ambiguous without an order ID.
    return best.length===1?best[0]:null;
}
function mergeGuard(a,b) {
    const old=a||{}, row=b||{}, order=guardOrder(row)||guardOrder(old);
    const commands=GUARD_COMMANDS.filter(cmd=>guardCommands(old).includes(cmd)||guardCommands(row).includes(cmd));
    const result={...old,...row,orderId:order,guardCommands:commands};
    result.uid=guardUid(row)||guardUid(old);
    result.user=guardName(row)?row.user:guardName(old)?old.user:row.user||old.user;
    if(old.sceneId&&old.sceneId!=='unassigned')result.sceneId=old.sceneId;
    result.time=old.time||row.time;
    // Prefer protocol timestamps over locally observed DOM timestamps.
    if(guardCommands(old).every(cmd=>cmd==='DOM')&&guardCommands(row).some(cmd=>cmd!=='DOM'))result.time=row.time||old.time;
    const priced=old.priceExact&&old.price!=null&&(!row.priceExact||row.price==null)?old:row.price!=null?row:old;
    result.price=priced.price??null;result.priceExact=Boolean(priced.priceExact&&priced.price!=null);
    if(priced.unit)result.unit=priced.unit;
    result.guardCommand=priced.guardCommand||row.guardCommand||old.guardCommand||commands[0];
    if(commands.some(cmd=>cmd!=='DOM')&&result.source==='dom')delete result.source;
    for(const k of ['medalName','medalLevel','medalGuard','wealthLevel','guardLevel','stamp'])if(!row[k]&&old[k])result[k]=old[k];
    // Preserve earliest valid (receivedAt, receivedSource) pair independently of business source.
    const aRec=Number.isSafeInteger(Number(old.receivedAt))&&Number(old.receivedAt)>0?Number(old.receivedAt):0;
    const bRec=Number.isSafeInteger(Number(row.receivedAt))&&Number(row.receivedAt)>0?Number(row.receivedAt):0;
    const aRecSrc=String(old.receivedSource||(aRec?(old.source==='dom'?'userscript-dom':old.source||'unknown'):''));
    const bRecSrc=String(row.receivedSource||(bRec?(row.source==='dom'?'userscript-dom':row.source||'unknown'):''));
    if(aRec||bRec){
        const order=['desktop-ws','userscript-ws','userscript-dom','desktop-poll','userscript-poll','legacy','unknown',''];
        const rank=s=>{const i=order.indexOf(s);return i>=0?i:order.length;};
        const pickOld=aRec&&(!bRec||aRec<bRec||(aRec===bRec&&(rank(aRecSrc)<rank(bRecSrc)||(rank(aRecSrc)===rank(bRecSrc)&&String(old.key||'')<=String(row.key||'')))));
        result.receivedAt=pickOld?aRec:bRec;
        result.receivedSource=(pickOld?aRecSrc:bRecSrc)||'unknown';
    }
    result.key=order?String(result.room)+'|guard|order|'+order:(old.key||row.key);
    return result;
}
module.exports={GUARD_WINDOW,guardOrder,guardCommands,guardIdentity,guardCompatible,guardCandidate,mergeGuard};
