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
replace('// @version      1.5.3', '// @version      1.6.0');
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
replace('    function bootDomFeatures() {\n        if (IS_LIVE_HOST)', '    function bootDomFeatures() {\n        if (IS_TOP_WINDOW || isLiveRoomHostFrame()) LocalSyncModule.attach();\n        if (IS_LIVE_HOST)');
replace("        const panel = el('section', {", "        const localSyncCard = LocalSyncModule.card();\n        const panel = el('section', {");
replace('        function mountHost() {', '        panel.insertBefore(localSyncCard, panel.children[2] || null);\n\n        function mountHost() {');
const quote = String.fromCharCode(96);
const style = [
    '.desktop-sync { padding: 7px 12px; font-size: 12px; border-bottom: 1px solid var(--border); background: var(--input-bg); }',
    '.desktop-sync summary { font-weight: 700; cursor: pointer; }',
    '.desktop-sync .card-sub { margin-top: 4px; }',
    '.desktop-sync-actions { display: flex; flex-wrap: wrap; gap: 6px; margin: 6px 0; }',
    '.desktop-sync progress { width: 100%; }'
].join('\n');
replace('    const PANEL_CSS = ' + quote, '    const PANEL_CSS = ' + quote + '\n' + style + '\n');
writeFileSync(process.argv[3] || join(__dirname, '..', 'bilibili-live-toolbox.user.js'), js);
