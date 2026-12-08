'use strict';

const { readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const source = process.argv[2];
if (!source) throw Error('Pass the v1.5.3 userscript path');
let js = readFileSync(source, 'utf8').replace(/\r\n/g, '\n');
const bridge = readFileSync(join(__dirname, 'local-sync-userscript.js'), 'utf8').trimEnd();
const guardSource=readFileSync(join(__dirname,'../server/guards.cjs'),'utf8').replace(/^'use strict';\s*/, '').replace('module.exports=', 'return ');
const guardBridge='    const GuardMerge = (() => {\n'+guardSource+'\n    })();';
function replace(before, after) {
    const index = js.indexOf(before);
    if (index === -1 || js.indexOf(before, index + 1) !== -1) throw Error('Userscript anchor not unique: ' + before.slice(0, 100));
    js = js.slice(0, index) + after + js.slice(index + before.length);
}
replace('// @version      1.5.3', '// @version      ' + require('../package.json').version);
replace('// @grant        GM_addStyle', '// @grant        GM_addStyle\n// @grant        GM_xmlhttpRequest\n// @connect      127.0.0.1\n// @connect      localhost');

replace('    const LiveArchive = (() => {', guardBridge + '\n\n' + bridge + '\n\n    const LiveArchive = (() => {');
replace("indexedDB.open('bili-toolbox-live-records', 2)", "indexedDB.open('bili-toolbox-live-records', 3)");
replace("                    records.createIndex('sceneTime', ['room', 'sceneId', 'time', 'key']);\n                    records.createIndex('sceneKindTime', ['room', 'sceneId', 'kind', 'time', 'key']);\n                    const chats = db.createObjectStore('chats', { keyPath: 'key' });\n                    chats.createIndex('sceneTime', ['room', 'sceneId', 'time', 'key']);\n                    db.createObjectStore('scenes', { keyPath: 'id' }).createIndex('roomStart', ['room', 'startedAt']);",
"                    if (!records.indexNames.contains('sceneTime')) records.createIndex('sceneTime', ['room', 'sceneId', 'time', 'key']);\n                    if (!records.indexNames.contains('sceneKindTime')) records.createIndex('sceneKindTime', ['room', 'sceneId', 'kind', 'time', 'key']);\n                    if (!db.objectStoreNames.contains('chats')) db.createObjectStore('chats', { keyPath: 'key' }).createIndex('sceneTime', ['room', 'sceneId', 'time', 'key']);\n                    if (!db.objectStoreNames.contains('scenes')) db.createObjectStore('scenes', { keyPath: 'id' }).createIndex('roomStart', ['room', 'startedAt']);\n                    db.createObjectStore(LocalSyncModule.outbox, { keyPath: ['table', 'key'] }).createIndex('stamp', 'stamp');");
replace("const tx = db.transaction('scenes', 'readwrite');", "const tx = db.transaction(['scenes', LocalSyncModule.outbox], 'readwrite');");
replace('                    store.put(merged);\n                };\n                tx.onabort = () => reject(tx.error);\n                tx.oncomplete = () => resolve(merged);',
'                    store.put(merged);\n                    LocalSyncModule.enqueue(tx, "scenes", merged);\n                };\n                tx.onabort = () => reject(tx.error);\n                tx.oncomplete = () => { LocalSyncModule.success(); resolve(merged); };');
replace("const tx = db.transaction(['chats', 'records'], 'readwrite');", "const tx = db.transaction(['chats', 'records', LocalSyncModule.outbox], 'readwrite');");
replace('                        cursor.update({ ...cursor.value, sceneId: scene.id });',
'                        const row = { ...cursor.value, sceneId: scene.id };\n                        cursor.update(row);\n                        LocalSyncModule.enqueue(tx, name, row);');
replace('tx.oncomplete = () => resolve(adopted);', 'tx.oncomplete = () => { if (adopted) LocalSyncModule.success(); resolve(adopted); };');
replace("const tx = db.transaction('chats', 'readwrite');\n                        const store = tx.objectStore('chats');",
"const tx = db.transaction(['chats', LocalSyncModule.outbox], 'readwrite');\n                        const store = tx.objectStore('chats');");
replace('                                store.put({ ...old, ...item, sceneId, time: old?.time || item.time });',
'                                const row = { ...old, ...item, sceneId, time: old?.time || item.time };\n                                store.put(row);\n                                LocalSyncModule.enqueue(tx, "chats", row);');
replace("                        tx.oncomplete = resolve;\n                        tx.onabort = () => reject(tx.error);\n                    });\n                    chatError = '';",
"                        tx.oncomplete = () => { LocalSyncModule.success(); resolve(); };\n                        tx.onabort = () => reject(tx.error);\n                    });\n                    chatError = '';");
replace("const tx = db.transaction('records', 'readwrite');\n                    tx.oncomplete = resolve;\n                    tx.onabort = () => reject(tx.error);\n                    const store = tx.objectStore('records');\n                    for (const item of tagged)",
"const tx = db.transaction(['records', LocalSyncModule.outbox], 'readwrite');\n                    tx.oncomplete = () => { LocalSyncModule.success(); resolve(); };\n                    tx.onabort = () => reject(tx.error);\n                    const store = tx.objectStore('records');\n                    function commit(row) { store.put(row); LocalSyncModule.enqueue(tx, 'records', row); }\n                    for (const item of tagged)");
replace('                                    store.put({ ...record, price: existing.price, priceExact: true, unit: existing.unit || record.unit });\n                                } else {\n                                    store.put(record);\n                                }\n                            };\n                        } else {\n                            store.put(record);',
'                                    commit({...GuardMerge.mergeGuard(existing,record),key:record.key});\n                                } else {\n                                    commit({...GuardMerge.mergeGuard(existing,record),key:record.key});\n                                }\n                            };\n                        } else {\n                            commit(record);');
replace('coinType, price, bagValued: isBagValued\n', 'coinType, price, bagValued: isBagValued, comboId: batchComboId, isCombo: true\n');
replace('bagValued: isBagValued, isBlind: Boolean(blind || /盲盒/.test(text))', 'bagValued: isBagValued, isBlind: Boolean(blind || /盲盒/.test(text)), comboId: batchComboId');
replace('                AutoLikeModule.start();','                LocalSyncModule.attach();\n                AutoLikeModule.start();');
replace('        } else if (IS_TOP_WINDOW) {\n            panelApi = mountControlPanel();','        } else if (IS_TOP_WINDOW) {\n            LocalSyncModule.attach();\n            panelApi = mountControlPanel();');
replace("            const gPrefix = badge.medalGuard === 1 ? '总·' : badge.medalGuard === 2 ? '提·' : badge.medalGuard === 3 ? '舰·' : '';\n",'');
replace('gPrefix + badge.medalName','badge.medalName');
replace('        return nodes;\n    }\n\n    function formatMedalCsv','        if (badge.guardLevel >= 1 && badge.guardLevel <= 3) nodes.push(el("span", {className: "guard-role g" + badge.guardLevel}, ["","总督","提督","舰长"][badge.guardLevel]));\n        return nodes;\n    }\n\n    function formatMedalCsv');
replace("                guard ? el('span', { className: \`guard-role g\${guard}\` }, names[guard]) : null,\n",'');
replace("id: row.getAttribute('data-dmid') || row.getAttribute('data-msg-id') || '',","id: row.getAttribute('data-dmid') || row.getAttribute('data-msg-id') || LocalSyncModule.matchDanmu(room,uid,user,displayText,row) || '',");
replace('const dm = extractDanmuWsBadges(JSON.parse(body));','const parsed = JSON.parse(body);\n                    LocalSyncModule.rememberDanmu(room,parsed);\n                    const dm = extractDanmuWsBadges(parsed);');
js = js.replace(/醒目留言\s*[（(]?\s*SC\s*[）)]?/g, 'SC');
js = js.replace(/醒目留言/g, 'SC');
replace('room/v1/Room/get_room_info?uid=', 'room/v2/Room/room_id_by_uid?uid=');
replace('split(/[\\r\\n,，;；]+/)', 'split(/[\\r\\n,，、;；]+/)');
replace('function extractPbSender(fields)', 'function extractPbSender(fields, room)');
replace('UserBadgeCache.resolve(uidStr, userStr, { wealthLevel, medalName, medalLevel, medalGuard });', 'UserBadgeCache.resolve(uidStr, userStr, { wealthLevel, medalName, medalLevel, medalGuard }, room);');
replace('UserBadgeCache.resolve(uidStr, userStr, null);', 'UserBadgeCache.resolve(uidStr, userStr, null, room);');
replace('const sender = extractPbSender(root);', 'const sender = extractPbSender(root, room);');
replace('const resolvedBadge = UserBadgeCache.resolve(sender.uid, sender.user, sender, room);', 'const wsBadge = extractWsBadges(data);\n                    const resolvedBadge = UserBadgeCache.resolve(sender.uid, sender.user, { ...sender, guardLevel: wsBadge.guardLevel || sender.guardLevel || 0 }, room);');
replace('medalGuard: resolvedBadge.medalGuard || 0,', 'medalGuard: resolvedBadge.medalGuard || 0,\n                        guardLevel: resolvedBadge.guardLevel || 0,');
let guardFixCount = 0;
js = js.replace(/^(\s*)medalGuard: badge\.medalGuard,\n(\s*)text/gm, (_m, indent, textIndent) => {
    guardFixCount++;
    return indent + 'medalGuard: badge.medalGuard,\n' + indent + 'guardLevel: badge.guardLevel,\n' + textIndent + 'text';
});
if (guardFixCount !== 5) throw Error('Expected five WS/DOM gift/SC guard propagation anchors, got ' + guardFixCount);
replace('medalGuard: badge.medalGuard\n            };\n            if (next.kind', 'medalGuard: badge.medalGuard,\n                guardLevel: badge.guardLevel || item.guardLevel || 0\n            };\n            if (next.kind');
js=js.replace(/!used.has\(candidate\) && \[candidate.id, candidate.rawName\]/g,'[candidate.id, candidate.rawName]');
replace("        const panel = el('section', {", "        const localSyncCard = LocalSyncModule.card();\n        const panel = el('section', {");
replace('        function mountHost() {', '        panel.insertBefore(localSyncCard, panel.children[2] || null);\n\n        function mountHost() {');
// v1.6.3 transactional browser tombstones
replace("indexedDB.open('bili-toolbox-live-records', 3)","indexedDB.open('bili-toolbox-live-records', 4)");
replace("                    db.createObjectStore(LocalSyncModule.outbox, { keyPath: ['table', 'key'] }).createIndex('stamp', 'stamp');","                    if(!db.objectStoreNames.contains(LocalSyncModule.outbox))db.createObjectStore(LocalSyncModule.outbox, { keyPath: ['table', 'key'] }).createIndex('stamp', 'stamp');\n                    if(!db.objectStoreNames.contains(LocalSyncModule.tombstones))db.createObjectStore(LocalSyncModule.tombstones,{keyPath:'id'});\n                    const chats=request.transaction.objectStore('chats');\n                    if(!chats.indexNames.contains('roomTime'))chats.createIndex('roomTime',['room','time','key']);");
replace("                    resolve(db);\n                };\n                request.onerror","                    const tombReq=db.transaction(LocalSyncModule.tombstones).objectStore(LocalSyncModule.tombstones).getAll();\n                    tombReq.onsuccess=()=>{LocalSyncModule.rememberTombstones(tombReq.result);resolve(db);};\n                    tombReq.onerror=()=>{db.close();reject(tombReq.error);};\n                };\n                request.onerror");
replace("['scenes', LocalSyncModule.outbox], 'readwrite'","['scenes', LocalSyncModule.outbox, LocalSyncModule.tombstones], 'readwrite'");
replace("['chats', 'records', LocalSyncModule.outbox], 'readwrite'","['chats', 'records', LocalSyncModule.outbox, LocalSyncModule.tombstones], 'readwrite'");
replace("['chats', LocalSyncModule.outbox], 'readwrite'","['chats', LocalSyncModule.outbox, LocalSyncModule.tombstones], 'readwrite'");
replace("['records', LocalSyncModule.outbox], 'readwrite'","['records', LocalSyncModule.outbox, LocalSyncModule.tombstones], 'readwrite'");
replace("                    store.put(merged);\n                    LocalSyncModule.enqueue(tx, \"scenes\", merged);","                    LocalSyncModule.guard(tx,'scenes',merged,()=>{\n                        store.put(merged);LocalSyncModule.enqueue(tx,'scenes',merged);\n                    },()=>{merged=null;});");
replace("                        cursor.update(row);\n                        LocalSyncModule.enqueue(tx, name, row);\n                        adopted++;\n                        cursor.continue();","                        LocalSyncModule.guard(tx,name,row,()=>{\n                            cursor.update(row);LocalSyncModule.enqueue(tx,name,row);adopted++;cursor.continue();\n                        },()=>{cursor.delete();tx.objectStore(LocalSyncModule.outbox).delete([name,row.key]);cursor.continue();});");
replace("                                store.put(row);\n                                LocalSyncModule.enqueue(tx, \"chats\", row);","                                LocalSyncModule.guard(tx,'chats',row,()=>{store.put(row);LocalSyncModule.enqueue(tx,'chats',row);});");
replace("function commit(row) { store.put(row); LocalSyncModule.enqueue(tx, 'records', row); }","function commit(row) { LocalSyncModule.guard(tx,'records',row,()=>{store.put(row);LocalSyncModule.enqueue(tx,'records',row);}); }");
replace("                        entry.scene = saved;\n                        entry.sceneFrom = from;","                        if(!saved){entry.scene=null;entry.live=false;presence=null;return entry;}\n                        entry.scene = saved;\n                        entry.sceneFrom = from;");
replace("entry.scene?.id === saved.id","saved && entry.scene?.id === saved.id");
replace("        return { open, read, prefixRange, state, activate, check, signal, updateMeta, sceneFor, listScenes,","        function applyDeletions(rows) {\n            chatQueue=chatQueue.filter(row=>!rows.some(t=>LocalSyncModule.matchesDeletion('chats',row,t)));\n            if(roomState?.scene&&rows.some(t=>LocalSyncModule.matchesDeletion('scenes',roomState.scene,t))){\n                roomState.scene=null;roomState.live=false;roomState.epoch++;roomState.promise=null;presence=null;\n            }\n        }\n        return { applyDeletions, open, read, prefixRange, state, activate, check, signal, updateMeta, sceneFor, listScenes,");
replace("        function appendChat(record) {\n            store.records.push(record);","        function appendChat(record) {\n            if(LocalSyncModule.isBlocked('chats',{...record,room,key:record.archiveKey||record.key,sceneId:record.sceneId||store.sceneId||'unassigned'}))return;\n            store.records.push(record);");
replace("        return {\n            start,\n            bind,\n            getSnapshot,","        function applyDeletions(rows) {\n            if(!store)return;\n            const current=store,remaining=[];\n            let changed=false;\n            for(const row of current.records.slice(current.first)){\n                if(rows.some(t=>LocalSyncModule.matchesDeletion('chats',{...row,room,key:row.archiveKey||row.key,sceneId:row.sceneId||current.sceneId||'unassigned'},t))){row.retained=false;changed=true;}\n                else remaining.push(row);\n            }\n            if(!changed)return;\n            resetStore(current.sceneId,current.started);store.adoption=current.adoption;\n            for(const row of remaining)appendChat(row);\n            notifyUI('chat');\n        }\n        return {\n            applyDeletions,\n            start,\n            bind,\n            getSnapshot,");
replace("function countRoomRecords(index, room, sceneId, kinds, done) {","function countRoomRecords(index, room, sceneId, kinds, done, cutoff=Date.now()) {");
replace("const range = recordKindRange(room, sceneId, kind);\n                const request = kind === 'guard'","const range=IDBKeyRange.bound([room,sceneId,kind,0],[room,sceneId,kind,cutoff,[]]);\n                const request = kind === 'guard'");
replace("const tx = db.transaction('records', expected === null ? 'readonly' : 'readwrite');","const tx = db.transaction(expected===null?['records']:['records','chats','scenes',LocalSyncModule.outbox,LocalSyncModule.tombstones],expected===null?'readonly':'readwrite');\n                const cutoff=Date.now();let deletion=null;");
replace("tx.oncomplete = () => resolve({ ...counts, deleted });","tx.oncomplete = () => {if(deletion){LocalSyncModule.notifyDeleted([deletion]);LocalSyncModule.success();}resolve({ ...counts, deleted });};");
replace("                    deleted = true;\n                    for (const kind of kinds) {\n                        const request = index.openCursor(recordKindRange(room, sceneId, kind));\n                        request.onsuccess = () => {\n                            const cursor = request.result;\n                            if (!cursor) return;\n                            cursor.delete();\n                            cursor.continue();\n                        };\n                    }\n                });","                    deleted = true;\n                    deletion=LocalSyncModule.queueDeletion(tx,room,sceneId,kinds.length===1&&kinds[0]==='sc'?'sc':'gifts',cutoff);\n                },cutoff);");
replace("            manageRoomRecords,","            manageRoomRecords,\n            refreshDeleted:refresh,");
// v1.6.3 emoji names preserve identity
replace("    function liveEmojiUrl(value) {","    function displayEmojiName(value){\n        const name=liveEmojiId(value).replace(/^(?:UPOWER|UP)_\\d+_/i,'').trim();\n        if(/^(?:[oOtTqQxX]|[>\\-^=._<])_(?:[oOtTqQxX]|[>\\-^=._<])$/.test(name.replace(/\\s+/g,'')))return name;\n        const i=name.lastIndexOf('_'),prefix=name.slice(0,i).trim(),suffix=name.slice(i+1).trim();\n        return i>=0&&suffix&&(/[\\p{Script=Han}]/u.test(prefix)||prefix.length>=3&&/[a-z0-9]/i.test(prefix))?suffix:name;\n    }\n    function liveEmojiUrl(value) {");
replace("key: id ? `id:${id.toLowerCase()}` : image ? `image:${liveEmojiImageKey(image)}` : `name:${emoji.name}`,\n                name: catalog?.name || emoji.name,","key: image ? `image:${liveEmojiImageKey(image)}` : id ? `id:${id.toLowerCase()}` : `name:${liveEmojiId(emoji.rawName||emoji.name).toLowerCase()}`,\n                fullName:liveEmojiId(emoji.rawName||emoji.name||catalog?.name||id),\n                name: displayEmojiName(catalog?.name||emoji.name||id),");
replace("rawName: emoji.name })),","rawName: emoji.rawName||emoji.name })),");
replace("className: 'feed-emote', src: emoji.image, alt: fallback, title: fallback, loading: 'lazy'","className: 'feed-emote', src: emoji.image, alt: displayEmojiName(emoji.name||fallback), title: liveEmojiId(emoji.fullName||emoji.rawName||fallback), loading: 'lazy'");
replace("const nameEl = el('span', { className: 'rank-name', title: item.name }, item.name);","const nameEl = el('span', { className: 'rank-name', title: item.fullName||item.name }, item.name);");
replace("alt: item.name,\n                                    title: item.name,","alt: item.name,\n                                    title: item.fullName||item.name,");
js=js.replaceAll('[emoji.id, emoji.name, emoji.rawName]', '[emoji.id, emoji.rawName, emoji.fullName, ...(!emoji.rawName&&!emoji.fullName?[emoji.name]:[])]');
replace("const emoji = candidates.find(candidate => !used.has(candidate)\n                    && [candidate.id, candidate.rawName].filter(Boolean).some(value => liveEmojiId(value).toLowerCase() === tokenId))\n                    || candidates.find(candidate => !used.has(candidate) && !/^(?:upower|up)_\\d+_/i.test(tokenId));","const emoji = candidates.find(candidate => [candidate.id,candidate.rawName,candidate.fullName,...(!candidate.rawName&&!candidate.fullName?[candidate.name]:[])].filter(Boolean).some(value=>liveEmojiId(value).toLowerCase()===tokenId));");
const quote = String.fromCharCode(96);
const style = [
    '.desktop-sync { margin: 6px 10px; padding: 8px 10px; font-size: 12px; border: 1px solid var(--border); border-radius: 12px; background: var(--card); backdrop-filter: blur(12px); }',
    '.desktop-sync summary { display:flex; align-items:center; gap:6px; cursor:pointer; font-weight:700; list-style:none; }',
    '.desktop-sync summary::before { content:"›"; color:var(--blue); font-size:16px; }',
    '.desktop-sync[open] summary::before { transform:rotate(90deg); }',
    '.desktop-sync summary .status-pill { margin-left:auto; }',
    '.desktop-sync .status-pill::before { content:""; display:inline-block; width:6px; height:6px; border-radius:50%; background:currentColor; }',
    '.desktop-sync .status-pill.ok::before { animation:sync-pulse 2s infinite; }',
    '@keyframes sync-pulse { 50%{opacity:.45;box-shadow:0 0 0 3px var(--ok-soft);} }',
    '.desktop-sync .btn-primary { color:#17142a; }',
    '.desktop-sync .card-sub { margin-top:8px; color:var(--text-2); overflow-wrap:anywhere; }',
    '.desktop-sync-actions { display:flex; flex-wrap:wrap; gap:6px; margin:8px 0; }',
    '.desktop-sync progress { width:100%; height:6px; border:0; border-radius:9px; overflow:hidden; background:var(--glass-strong); }',
    '.desktop-sync progress::-webkit-progress-bar { background:var(--glass-strong); }',
    '.desktop-sync progress::-webkit-progress-value { background:linear-gradient(90deg,var(--pink),var(--blue)); }'
].join('\n');
replace('    const PANEL_CSS = ' + quote, '    const PANEL_CSS = ' + quote + '\n' + style + '\n');
// v1.6.4 cross-command guard deduplication. Browser raw keys remain
// in IndexedDB/outbox for safe server aliasing and synchronized deletion.
replace('guardCommand: cmd,','guardCommand: cmd,\n                    guardCommands: [cmd],');
replace("price: null, priceExact: false, coinType: 'gold', source: 'dom'","price: null, priceExact: false, coinType: 'gold', source: 'dom', guardCommands:['DOM']");
const guardStart=js.indexOf('        function reconcileRoomRecords(rawList) {');
const guardEnd=js.indexOf('        function cleanAndDedupeRoomRecords(rawList)',guardStart);
if(guardStart<0||guardEnd<0)throw Error('Guard presentation anchors missing');
js=js.slice(0,guardStart)+`        function reconcileRoomRecords(rawList) {
            const usable=rawList.filter(r=>r&&!(r.kind==='guard'&&r.source==='dom'&&!r.price&&/^在主播|的直播间$/.test(String(r.user||''))));
            const output=usable.filter(r=>r.kind!=='guard');
            const guardRows=[], buckets=new Map(), orders=new Map();
            const bucketKey=(row,bucket)=>row.room+'|'+row.guardLevel+'|'+bucket;
            for(const row of usable.filter(r=>r.kind==='guard').sort((a,b)=>a.time-b.time||String(a.key).localeCompare(String(b.key)))){
                const order=GuardMerge.guardOrder(row), orderKey=order?row.room+'|'+order:'';
                const bucket=Math.floor(row.time/GuardMerge.GUARD_WINDOW);
                const nearby=[-1,0,1].flatMap(i=>buckets.get(bucketKey(row,bucket+i))||[]);
                const chosen=orderKey&&orders.get(orderKey)||GuardMerge.guardCandidate(row,nearby);
                if(chosen){
                    const oldBucket=bucketKey(chosen,Math.floor(chosen.time/GuardMerge.GUARD_WINDOW));
                    Object.assign(chosen,GuardMerge.mergeGuard(chosen,row));
                    const newBucket=bucketKey(chosen,Math.floor(chosen.time/GuardMerge.GUARD_WINDOW));
                    if(oldBucket!==newBucket){
                        buckets.set(oldBucket,(buckets.get(oldBucket)||[]).filter(r=>r!==chosen));
                        if(!buckets.has(newBucket))buckets.set(newBucket,[]);
                        buckets.get(newBucket).push(chosen);
                    }
                    if(chosen.orderId)orders.set(chosen.room+'|'+chosen.orderId,chosen);
                }else{
                    const fresh=GuardMerge.mergeGuard(null,row);
                    guardRows.push(fresh);
                    const key=bucketKey(fresh,bucket);
                    if(!buckets.has(key))buckets.set(key,[]);
                    buckets.get(key).push(fresh);
                    if(orderKey)orders.set(orderKey,fresh);
                }
            }
            return output.concat(guardRows);
        }

`+js.slice(guardEnd);
// v1.6.6 IndexedDB open timeout / onblocked rejection (prevents LocalSyncModule deadlock)
replace(
`                const request = indexedDB.open('bili-toolbox-live-records', 4);`,
`                let openSettled = false;
                const doneOpen = (fn, arg) => { if (openSettled) return; openSettled = true; clearTimeout(openGuard); fn(arg); };
                const openGuard = setTimeout(() => doneOpen(reject, Error('浏览器本地归档打开超时，请关闭或刷新其他 B 站直播标签页')), 5000);
                const request = indexedDB.open('bili-toolbox-live-records', 4);`
);
replace(
`                    const tombReq=db.transaction(LocalSyncModule.tombstones).objectStore(LocalSyncModule.tombstones).getAll();
                    tombReq.onsuccess=()=>{LocalSyncModule.rememberTombstones(tombReq.result);resolve(db);};
                    tombReq.onerror=()=>{db.close();reject(tombReq.error);};
                };
                request.onerror = () => reject(request.error);
                request.onblocked = () => {
                    chatError = '归档升级受阻，请关闭正在运行旧版脚本的直播标签页';
                    notifyUI('archive');
                };`,
`                    const tombReq=db.transaction(LocalSyncModule.tombstones).objectStore(LocalSyncModule.tombstones).getAll();
                    tombReq.onsuccess=()=>{LocalSyncModule.rememberTombstones(tombReq.result);doneOpen(resolve,db);};
                    tombReq.onerror=()=>{db.close();doneOpen(reject,tombReq.error);};
                };
                request.onerror = () => doneOpen(reject, request.error);
                request.onblocked = () => {
                    chatError = '归档升级受阻，请关闭正在运行旧版脚本的直播标签页';
                    notifyUI('archive');
                    setTimeout(() => doneOpen(reject, Error('浏览器本地归档升级受阻，请关闭或刷新其他 B 站直播标签页')), 1200);
                };`
);
// v1.6.6 gift catalog ambiguity protection & 10x pricing bug fix
replace(
`        function learnGiftPrice(id, name, unitCoin, coinType) {
            const cleanName = String(name || '').trim();
            const numId = Number(id);
            if (!cleanName && !(Number.isFinite(numId) && numId > 0)) return;
            if (!Number.isFinite(unitCoin) || unitCoin <= 0) return;
            const entry = {
                id: Number.isFinite(numId) && numId > 0 ? numId : 0,
                name: cleanName,
                price: unitCoin,
                coinType: coinType === 'gold' ? 'gold' : 'silver'
            };
            if (cleanName) giftCatalogByName.set(cleanName, entry);
            if (entry.id) giftCatalogById.set(entry.id, entry);
        }

        function ingestGiftConfigData(data) {
            if (!data || typeof data !== 'object') return;
            const lists = [
                data.list,
                data.global_gift?.list,
                data.room_gift_list?.gold_list,
                data.room_gift_list?.silver_list,
                data.activity_list,
                data.discount_gift_list,
                data.tab_list?.flatMap?.(t => t?.list || [])
            ];
            for (const arr of lists) {
                if (!Array.isArray(arr)) continue;
                for (const g of arr) {
                    const id = Number(g?.id ?? g?.gift_id);
                    const name = String(g?.name || '').trim();
                    const price = Number(g?.price) || 0;
                    const coinType = String(g?.coin_type || '').toLowerCase() === 'gold' ? 'gold' : 'silver';
                    if (name) giftCatalogByName.set(name, { id, name, price, coinType });
                    if (Number.isFinite(id) && id > 0) giftCatalogById.set(id, { id, name, price, coinType });
                }
            }
        }`,
`        function learnGiftPrice(id, name, unitCoin, coinType) {
            const cleanName = String(name || '').trim();
            const numId = Number(id);
            if (!cleanName && !(Number.isFinite(numId) && numId > 0)) return;
            if (!Number.isFinite(unitCoin) || unitCoin <= 0) return;
            const entry = {
                id: Number.isFinite(numId) && numId > 0 ? numId : 0,
                name: cleanName,
                price: unitCoin,
                coinType: coinType === 'gold' ? 'gold' : 'silver'
            };
            if (entry.id) giftCatalogById.set(entry.id, entry);
            if (cleanName) {
                const existing = giftCatalogByName.get(cleanName);
                if (!existing) {
                    giftCatalogByName.set(cleanName, entry);
                } else if (existing.builtin) {
                    if (existing.price === entry.price && existing.coinType === entry.coinType && !existing.id && entry.id) {
                        giftCatalogByName.set(cleanName, { ...existing, id: entry.id });
                    } else if (existing.price !== entry.price && entry.coinType === 'gold') {
                        giftCatalogByName.set(cleanName, { ...existing, hasVariants: true });
                    }
                } else if (existing.price !== entry.price || existing.coinType !== entry.coinType) {
                    const chosen = existing.coinType === 'gold' && entry.coinType === 'gold'
                        ? (entry.price < existing.price ? entry : existing)
                        : (entry.coinType === 'gold' ? entry : existing);
                    giftCatalogByName.set(cleanName, { ...chosen, ambiguous: true });
                }
            }
        }

        function ingestGiftConfigData(data) {
            if (!data || typeof data !== 'object') return;
            const groups = [
                { arr: data.room_gift_list?.gold_list, fromRoomPanel: true },
                { arr: data.room_gift_list?.silver_list, fromRoomPanel: true },
                { arr: data.list, fromRoomPanel: false },
                { arr: data.global_gift?.list, fromRoomPanel: false },
                { arr: data.activity_list, fromRoomPanel: false },
                { arr: data.discount_gift_list, fromRoomPanel: false },
                { arr: data.tab_list?.flatMap?.(t => t?.list || []), fromRoomPanel: false }
            ];
            for (const { arr, fromRoomPanel } of groups) {
                if (!Array.isArray(arr)) continue;
                for (const g of arr) {
                    const id = Number(g?.id ?? g?.gift_id);
                    const name = String(g?.name || '').trim();
                    const price = Number(g?.price) || 0;
                    const coinType = String(g?.coin_type || '').toLowerCase() === 'gold' ? 'gold' : 'silver';
                    if (Number.isFinite(id) && id > 0) giftCatalogById.set(id, { id, name, price, coinType });
                    if (!name) continue;
                    const existing = giftCatalogByName.get(name);
                    if (!existing) {
                        giftCatalogByName.set(name, { id, name, price, coinType, fromRoomPanel });
                    } else if (existing.builtin) {
                        if (existing.price === price && existing.coinType === coinType && !existing.id && Number.isFinite(id) && id > 0) {
                            giftCatalogByName.set(name, { ...existing, id });
                        } else if (coinType === 'gold' && price > 0 && existing.price !== price) {
                            giftCatalogByName.set(name, { ...existing, hasVariants: true });
                        }
                    } else if (fromRoomPanel && !existing.fromRoomPanel) {
                        const diffGold = existing.coinType === 'gold' && coinType === 'gold' && existing.price > 0 && price > 0 && existing.price !== price;
                        giftCatalogByName.set(name, { id, name, price, coinType, fromRoomPanel: true, ambiguous: Boolean(existing.ambiguous || diffGold) });
                    } else if (existing.fromRoomPanel && !fromRoomPanel) {
                        if (existing.coinType === 'gold' && coinType === 'gold' && existing.price > 0 && price > 0 && existing.price !== price) {
                            giftCatalogByName.set(name, { ...existing, ambiguous: true });
                        }
                    } else if (existing.coinType === 'gold' && coinType === 'gold' && existing.price > 0 && price > 0) {
                        if (existing.price !== price) {
                            const chosen = price < existing.price ? { id, name, price, coinType, fromRoomPanel } : existing;
                            giftCatalogByName.set(name, { ...chosen, ambiguous: true });
                        }
                    } else if (coinType === 'gold' && price > 0 && (existing.coinType !== 'gold' || existing.price <= 0)) {
                        giftCatalogByName.set(name, { id, name, price, coinType, fromRoomPanel, ambiguous: Boolean(existing.ambiguous) });
                    }
                }
            }
        }`
);
replace(
`        function lookupGiftCatalog(id, name) {
            const numId = Number(id);
            if (Number.isFinite(numId) && numId > 0 && giftCatalogById.has(numId)) return giftCatalogById.get(numId);
            const key = String(name || '').trim();
            if (!key) return null;
            if (giftCatalogByName.has(key)) return giftCatalogByName.get(key);
            // 兼容限时改名/活动副标题礼物，如「喜欢你（钟意你）」回退匹配「喜欢你」
            const stripped = key.replace(/[（(][^）)]*[）)]\\s*$/, '').trim();
            if (stripped && stripped !== key && giftCatalogByName.has(stripped)) return giftCatalogByName.get(stripped);
            return null;
        }`,
`        function lookupGiftCatalog(id, name) {
            const numId = Number(id);
            if (Number.isFinite(numId) && numId > 0 && giftCatalogById.has(numId)) return { ...giftCatalogById.get(numId), byId: true };
            const key = String(name || '').trim();
            if (!key) return null;
            if (giftCatalogByName.has(key)) return { ...giftCatalogByName.get(key), byId: false };
            // 兼容限时改名/活动副标题礼物，如「喜欢你（钟意你）」回退匹配「喜欢你」
            const stripped = key.replace(/[（(][^）)]*[）)]\\s*$/, '').trim();
            if (stripped && stripped !== key && giftCatalogByName.has(stripped)) return { ...giftCatalogByName.get(stripped), byId: false };
            return null;
        }`
);
replace(
`                    let totalCoin = pbTotalCoin > 0 && pbUnitCoin > 0
                        ? Math.max(pbTotalCoin, pbUnitCoin * num)
                        : (pbTotalCoin > 0 ? pbTotalCoin : pbUnitCoin * num);
                    // 若协议只传了单价（如薯条×10传了100），按数量乘以单价修正总价
                    if (num > 1 && catalog?.coinType === 'gold' && catalog.price > 0 && totalCoin === catalog.price) {
                        totalCoin = catalog.price * num;
                    }`,
`                    const unitLooksTotal = num > 1 && pbUnitCoin > 0 && catalog && (catalog.byId || !catalog.ambiguous) && catalog.price > 0
                        && pbUnitCoin === catalog.price * num;
                    let totalCoin = pbTotalCoin > 0 && pbUnitCoin > 0
                        ? Math.max(pbTotalCoin, unitLooksTotal ? pbUnitCoin : pbUnitCoin * num)
                        : (pbTotalCoin > 0 ? pbTotalCoin : (unitLooksTotal ? pbUnitCoin : pbUnitCoin * num));
                    // 若协议只传了单价（如薯条×10传了100），仅在无单价且目录非歧义时按数量乘以单价修正总价
                    if (num > 1 && pbUnitCoin <= 0 && catalog && (catalog.byId || !catalog.ambiguous) && catalog.coinType === 'gold' && catalog.price > 0 && totalCoin === catalog.price) {
                        totalCoin = catalog.price * num;
                    }`
);
replace(
`                        guardLevel: resolvedBadge.guardLevel || 0,
                        text: giftName,`,
`                        guardLevel: resolvedBadge.guardLevel || 0,
                        giftId: Number(giftId) || 0,
                        text: giftName,`
);
replace(
`                    coinType, price, bagValued: isBagValued, comboId: batchComboId, isCombo: true`,
`                    giftId: Number(data.gift_id ?? data.giftId) || 0,
                    coinType, price, bagValued: isBagValued, comboId: batchComboId, isCombo: true`
);
replace(
`            if (quantity > 1) {
                if (unitCoin > 0 && totalCoin > 0 && totalCoin < unitCoin * quantity && totalCoin === unitCoin) {
                    totalCoin = unitCoin * quantity;
                } else if (catalog && catalog.coinType === 'gold' && catalog.price > 0 && totalCoin === catalog.price) {
                    totalCoin = catalog.price * quantity;
                }
            }`,
`            if (quantity > 1) {
                if (unitCoin > 0) {
                    if (totalCoin > 0 && totalCoin < unitCoin * quantity && totalCoin === unitCoin) {
                        totalCoin = unitCoin * quantity;
                    }
                } else if (catalog && (catalog.byId || !catalog.ambiguous) && catalog.coinType === 'gold' && catalog.price > 0 && totalCoin === catalog.price) {
                    totalCoin = catalog.price * quantity;
                }
            }`
);
replace(
`                coinType, price, bagValued: isBagValued, isBlind: Boolean(blind || /盲盒/.test(text)), comboId: batchComboId`,
`                giftId: Number(data.giftId ?? data.gift_id) || 0,
                coinType, price, bagValued: isBagValued, isBlind: Boolean(blind || /盲盒/.test(text)), comboId: batchComboId`
);
replace(
`            const catalog = lookupGiftCatalog(0, baseName);
            if (catalog && catalog.coinType === 'gold' && catalog.price > 0) {
                const singleYuan = Math.round(catalog.price / 10) / 100;
                const totalYuan = Math.round((catalog.price * qty) / 10) / 100;
                // 修正此前无价或只算了单价（如薯条×10记成0.1元）的旧礼物记录
                if (!Number.isFinite(currentPrice) || currentPrice <= 0 ||
                    (qty > 1 && Math.abs(currentPrice - singleYuan) < 0.001 && totalYuan > currentPrice)) {`,
`            const catalog = lookupGiftCatalog(next.giftId || 0, baseName);
            if (catalog && catalog.coinType === 'gold' && catalog.price > 0) {
                const singleYuan = Math.round(catalog.price / 10) / 100;
                const totalYuan = Math.round((catalog.price * qty) / 10) / 100;
                const canScaleLegacy = catalog.byId || (!catalog.ambiguous && (catalog.builtin || !catalog.hasVariants));
                // 修正此前无价或只算了单价（如薯条×10记成0.1元）的旧礼物记录，绝不对同名高价活动礼物误翻倍
                if (!Number.isFinite(currentPrice) || currentPrice <= 0 ||
                    (canScaleLegacy && qty > 1 && Math.abs(currentPrice - singleYuan) < 0.001 && totalYuan > currentPrice)) {`
);
// v1.6.6: self-gift DOM+WS dedupe, userscript emote rendering in timeline/feed, and clean UID display (no "（补全）")
replace(
`    function liveEmojiId(value) {
        return String(value || '').trim().replace(/^upower_(?=\\[UPOWER_)/i, '').replace(/^\\[(.*)\\]$/, '$1');
    }`,
`    function liveEmojiId(value) {
        return String(value || '').trim().replace(/^upower_(?=\\[)/i, '').replace(/^\\[(.*)\\]$/, '$1');
    }`
);
replace(
`                    const store = tx.objectStore('records');
                    function commit(row) { LocalSyncModule.guard(tx,'records',row,()=>{store.put(row);LocalSyncModule.enqueue(tx,'records',row);}); }
                    for (const item of tagged) {
                        const identity = item.kind === 'guard' ? null : UserBadgeCache.recordIdentity(item);
                        const record = identity?.uidInferred ? { ...item, ...identity } : item;
                        if (record.kind === 'guard') {
                            const req = store.get(record.key);
                            req.onsuccess = () => {
                                const existing = req.result;
                                if (existing?.sceneId && existing.sceneId !== LiveArchive.untimed) record.sceneId = existing.sceneId;
                                // 已有实付价（USER_TOAST_MSG/V2）时，不被 GUARD_BUY 原价覆盖
                                if (existing?.priceExact && !record.priceExact) {
                                    commit({...GuardMerge.mergeGuard(existing,record),key:record.key});
                                } else {
                                    commit({...GuardMerge.mergeGuard(existing,record),key:record.key});
                                }
                            };
                        } else {
                            commit(record);
                        }
                    }`,
`                    const store = tx.objectStore('records');
                    const outboxStore = tx.objectStore(LocalSyncModule.outbox);
                    const isDomGiftRow = r => r?.kind === 'gift' && (r.source === 'dom' || /\\|gift\\|(?:dom|banner)\\|/.test(String(r.key || '')));
                    const sameGiftRow = (a, b) => {
                        if (!a || !b || a.kind !== 'gift' || b.kind !== 'gift') return false;
                        if (String(a.text || '').trim().toLowerCase() !== String(b.text || '').trim().toLowerCase()) return false;
                        if (Math.max(1, Number(a.quantity) || 1) !== Math.max(1, Number(b.quantity) || 1)) return false;
                        const ua = String(a.uid || '').trim(), ub = String(b.uid || '').trim();
                        if (ua && ua !== '0' && ub && ub !== '0') return ua === ub;
                        const na = String(a.user || '').trim().toLowerCase(), nb = String(b.user || '').trim().toLowerCase();
                        return Boolean(na && na === nb);
                    };
                    function commit(row) { LocalSyncModule.guard(tx,'records',row,()=>{store.put(row);LocalSyncModule.enqueue(tx,'records',row);}); }
                    for (const item of tagged) {
                        const identity = item.kind === 'guard' ? null : UserBadgeCache.recordIdentity(item);
                        const record = identity?.uidInferred ? { ...item, ...identity } : item;
                        if (record.kind === 'guard') {
                            const req = store.get(record.key);
                            req.onsuccess = () => {
                                const existing = req.result;
                                if (existing?.sceneId && existing.sceneId !== LiveArchive.untimed) record.sceneId = existing.sceneId;
                                // 已有实付价（USER_TOAST_MSG/V2）时，不被 GUARD_BUY 原价覆盖
                                if (existing?.priceExact && !record.priceExact) {
                                    commit({...GuardMerge.mergeGuard(existing,record),key:record.key});
                                } else {
                                    commit({...GuardMerge.mergeGuard(existing,record),key:record.key});
                                }
                            };
                        } else if (record.kind === 'gift' && store.indexNames.contains('roomKindTime')) {
                            const incomingDom = isDomGiftRow(record);
                            const range = IDBKeyRange.bound([room, 'gift', record.time - 10000, ''], [room, 'gift', record.time + 10000, '\\uffff']);
                            const req = store.index('roomKindTime').openCursor(range);
                            let skip = false;
                            req.onsuccess = () => {
                                const cursor = req.result;
                                if (!cursor) {
                                    if (!skip) commit(record);
                                    return;
                                }
                                const other = cursor.value;
                                if (other.key !== record.key && sameGiftRow(record, other)) {
                                    if (incomingDom && !isDomGiftRow(other)) {
                                        skip = true;
                                    } else if (!incomingDom && isDomGiftRow(other)) {
                                        cursor.delete();
                                        outboxStore.delete(['records', other.key]);
                                    }
                                }
                                cursor.continue();
                            };
                        } else {
                            commit(record);
                        }
                    }`
);
replace(
`                    setTimeout(() => commitDomGiftRecord(id, parsed), 500);`,
`                    setTimeout(() => commitDomGiftRecord(id, parsed), connected.get(id) ? 2500 : 500);`
);
replace(
`                        commitDomGiftRecord(id, parsed);
                    }, 750);`,
`                        commitDomGiftRecord(id, parsed);
                    }, connected.get(id) ? 2500 : 750);`
);
replace(
`                        item.uid ? el('span', { className: 'rec-uid',
                            title: item.uidInferred ? '根据同房间本次会话的昵称或配对记录补全' : undefined
                        }, \`UID\${item.uid}\${item.uidInferred ? '（补全）' : ''}\`) : null`,
`                        item.uid ? el('span', { className: 'rec-uid' }, \`UID\${item.uid}\`) : null`
);
replace(
`.timeline-detail { margin-top: 5px; white-space: pre-wrap; overflow-wrap: anywhere; }`,
`.timeline-detail { margin-top: 5px; white-space: pre-wrap; overflow-wrap: anywhere; display: flex; flex-wrap: wrap; align-items: center; gap: 3px; }\n.timeline-detail .feed-emote { height: 28px; max-width: 72px; vertical-align: middle; object-fit: contain; }`
);
replace(
`                    el('div', { className: 'timeline-detail' }, item.text || '（无文字）', quantity),`,
`                    el('div', { className: 'timeline-detail' }, ...(item.kind === 'chat' ? renderDanmakuContent(item) : [item.text || '（无文字）', quantity])),`
);
replace(
`            const text = String(record.text || '');
            const imageCode = pending.some(emoji => [emoji.id, emoji.rawName, emoji.fullName, ...(!emoji.rawName&&!emoji.fullName?[emoji.name]:[])]
                .filter(Boolean).some(label => liveEmojiName(label) === liveEmojiName(text)));
            const tokens = imageCode && !text.includes('[') ? [{ 0: text, index: 0 }] : text.matchAll(/\\[[^\\[\\]\\r\\n]{1,150}\\]/g);`,
`            const text = String(record.text || '').replace(/upower_(?=\\[)/gi, '');
            const bareEmoteCode = !text.includes('[') && Boolean(liveEmojiType(text));
            const imageCode = bareEmoteCode || pending.some(emoji => [emoji.id, emoji.rawName, emoji.fullName, ...(!emoji.rawName&&!emoji.fullName?[emoji.name]:[])]
                .filter(Boolean).some(label => liveEmojiName(label) === liveEmojiName(text)));
            const tokens = imageCode && !text.includes('[')
                ? [{ 0: text, index: 0 }]
                : text.matchAll(/(?:room|official|emoji|sys|default|common|general)_\\d+(?:_\\d+)*|\\[[^\\[\\]\\r\\n]{1,150}\\]/gi);`
);
replace(
`                    const catalog = EmoteModule.lookupLiveEmoji({ id: tokenId, name: token });
                    if (catalog?.image) nodes.push(icon(catalog, token));
                    else nodes.push(document.createTextNode(token));`,
`                    const catalog = EmoteModule.lookupLiveEmoji({ id: tokenId, name: token });
                    if (catalog?.image) nodes.push(icon(catalog, token));
                    else {
                        const fallbackImg = (record.imageOnly || bareEmoteCode) && pending.length === 1 ? pending[0] : null;
                        if (fallbackImg) {
                            used.add(fallbackImg);
                            nodes.push(icon(fallbackImg, displayEmojiName(fallbackImg.name || token) || token));
                        } else {
                            nodes.push(document.createTextNode(displayEmojiName(token) || token));
                        }
                    }`
);
// v1.6.6: prevent stale live_time / >2h gap from reviving an already-ended or prior scene in browser LiveArchive
replace(
`                    if (status === 1) {
                        const id = room + ':' + startedAt;
                        const previousScene = prior?.id === id ? null : prior;`,
`                    if (status === 1) {
                        const id = room + ':' + startedAt;
                        const allScenes = await listScenes(room);
                        if (entry !== roomState || epoch !== entry.epoch) return entry;
                        const matchedPrior = allScenes.find(s => s.id === id) || (prior?.id === id ? prior : null);
                        const newerScene = allScenes.some(s => s.startedAt > startedAt);
                        const staleRevival = Boolean(newerScene || (matchedPrior && (
                            (matchedPrior.endedAt > 0 && now - matchedPrior.endedAt > 600000) ||
                            (matchedPrior.lastLiveAt > 0 && now - matchedPrior.lastLiveAt > 7200000)
                        )));
                        if (staleRevival) {
                            entry.live = true;
                            entry.scene = null;
                            presence = null;
                            return entry;
                        }
                        const previousScene = prior?.id === id ? null : prior;`
);
writeFileSync(process.argv[3] || join(__dirname, '..', 'bilibili-live-toolbox.user.js'), js);
