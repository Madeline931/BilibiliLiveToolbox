'use strict';

const { readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const source = process.argv[2];
if (!source) throw Error('Pass the v1.5.3 userscript path');
let js = readFileSync(source, 'utf8').replace(/\r\n/g, '\n');
const bridge = readFileSync(join(__dirname, 'local-sync-userscript.js'), 'utf8').trimEnd();
function replace(before, after) {
    const index = js.indexOf(before);
    if (index === -1 || js.indexOf(before, index + 1) !== -1) throw Error('Userscript anchor not unique: ' + before.slice(0, 100));
    js = js.slice(0, index) + after + js.slice(index + before.length);
}
replace('// @version      1.5.3', '// @version      ' + require('../package.json').version);
replace('// @grant        GM_addStyle', '// @grant        GM_addStyle\n// @grant        GM_xmlhttpRequest\n// @connect      127.0.0.1\n// @connect      localhost');

replace('    const LiveArchive = (() => {', bridge + '\n\n    const LiveArchive = (() => {');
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
'                                    commit({ ...record, price: existing.price, priceExact: true, unit: existing.unit || record.unit });\n                                } else {\n                                    commit(record);\n                                }\n                            };\n                        } else {\n                            commit(record);');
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
writeFileSync(process.argv[3] || join(__dirname, '..', 'bilibili-live-toolbox.user.js'), js);
