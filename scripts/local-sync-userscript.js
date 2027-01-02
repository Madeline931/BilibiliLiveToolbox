    const LocalSyncModule = (() => {
        const pairingKey = 'toolbox.desktopPairing';
        const syncDiagKey = 'toolbox.desktopSyncDiag';
        const outbox = 'desktopOutbox';
        const syncMeta = 'desktopSyncMeta';
        const batchSize = 50;
        const protocolVersion = 2;
        const scriptVersion = '__BLT_SCRIPT_VERSION__';
        const scriptBuild = '__BLT_SCRIPT_BUILD__';
        const instanceId = 'tab-' + (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
            ? crypto.randomUUID()
            : (Date.now().toString(36) + '-' + Math.random().toString(16).slice(2, 10)));
        const stores = ['scenes', 'chats', 'records'];
        const entries = [
            ...Object.entries(CONFIG_SCHEMA).map(([key, meta]) => ({
                table: 'settings', key, gm: meta.key, read: () => Config.get(key),
                write: value => Config.set(key, value)
            })),
            ...['toolbox.customWords', 'toolbox.ignoreWords'].map(key => ({
                table: 'custom_dict', key, gm: key, read: () => String(gmGet(key, '')),
                write: value => gmSet(key, value)
            }))
        ];
        const targets = new Map(entries.map(row => [row.key, row]));
        const listeners = new Set();
        const state = { text: '等待配对', sent: 0, errors: 0, pending: 0, quarantinedDeletions: 0, recoveryPending: 0, lastError: '', migrating: false };
        let timer, scheduledAt = 0, working = false, running = false, delay = 1500, retryAt = 0;
        let revision = 0, boot = '', identity = '';
        let ignoreWatcher = false;
        let syncEpoch = 0, activeAbort = null;
        const currentRoomId = () => {
            try { return typeof getLiveRoomId === 'function' ? String(getLiveRoomId() || '') : ''; }
            catch { return ''; }
        };
        function readDiag() {
            const raw = gmGet(syncDiagKey, null);
            return raw && typeof raw === 'object'
                ? { tabs: raw.tabs && typeof raw.tabs === 'object' ? { ...raw.tabs } : {}, recentErrors: Array.isArray(raw.recentErrors) ? [...raw.recentErrors] : [] }
                : { tabs: {}, recentErrors: [] };
        }
        function persistDiag(mutator) {
            try {
                const now = Date.now();
                const diag = readDiag();
                for (const [tid, info] of Object.entries(diag.tabs)) {
                    if (!info || now - (info.updatedAt || 0) > 86400000) delete diag.tabs[tid];
                }
                mutator(diag, now);
                if (diag.recentErrors.length > 20) diag.recentErrors = diag.recentErrors.slice(-20);
                gmSet(syncDiagKey, diag);
                return diag;
            } catch {
                return { tabs: {}, recentErrors: [] };
            }
        }
        function recordSyncErrors(items, fallbackTable = '') {
            if (!Array.isArray(items) || !items.length) return;
            let latestMsg = '';
            persistDiag((diag, now) => {
                for (const item of items) {
                    const table = String(item?.table || fallbackTable || 'unknown');
                    const key = String(item?.key || '').slice(0, 80);
                    const reason = String(item?.reason || 'rejected').slice(0, 120);
                    latestMsg = `${table}:${reason}`;
                    diag.recentErrors.push({ at: now, instanceId, roomId: currentRoomId(), table, key, reason });
                }
                const prevTab = diag.tabs[instanceId] || { sent: 0, rejected: 0 };
                diag.tabs[instanceId] = {
                    ...prevTab,
                    sent: state.sent,
                    rejected: (prevTab.rejected || 0) + items.length,
                    quarantinedDeletions: state.quarantinedDeletions,
                    pending: state.pending,
                    recoveryPending: state.recoveryPending,
                    updatedAt: now
                };
            });
            if (latestMsg) show({ lastError: latestMsg });
        }
        function syncTabCounters(patch = {}) {
            persistDiag((diag, now) => {
                const prevTab = diag.tabs[instanceId] || { sent: 0, rejected: 0 };
                diag.tabs[instanceId] = {
                    ...prevTab,
                    sent: patch.sent ?? state.sent,
                    rejected: patch.rejected ?? prevTab.rejected ?? state.errors,
                    quarantinedDeletions: patch.quarantinedDeletions ?? state.quarantinedDeletions,
                    pending: patch.pending ?? state.pending,
                    recoveryPending: patch.recoveryPending ?? state.recoveryPending,
                    updatedAt: now
                };
            });
        }
        function buildSyncSummary() {
            return {
                pending: state.pending || 0,
                rejected: state.errors || 0,
                quarantinedDeletions: state.quarantinedDeletions || 0,
                recoveryPending: state.recoveryPending || 0,
                lastError: String(state.lastError || '').slice(0, 120)
            };
        }
        const draftKey = entry => 'toolbox.desktopDraft.' + entry.key;
        const remoteKey = entry => 'toolbox.desktopRemote.' + entry.key;
        const pair = () => gmGet(pairingKey, null);
        const same = connection => {
            const current = pair();
            return current?.port === connection.port && current?.token === connection.token;
        };
        function show(patch) {
            Object.assign(state, patch);
            for (const listener of listeners) listener(state);
        }
        function request(connection, path, payload, epoch = syncEpoch) {
            return new Promise((resolve, reject) => {
                if (epoch !== syncEpoch) { reject(Error('本次请求已取消')); return; }
                if (typeof GM_xmlhttpRequest !== 'function') { reject(Error('脚本管理器未开启本地网络请求权限')); return; }
                let settled = false, handle = null;
                const finish = (err, val) => {
                    if (settled) return;
                    settled = true;
                    clearTimeout(hardTimer);
                    if (activeAbort === cancel) activeAbort = null;
                    if (err) reject(err);
                    else resolve(val);
                };
                const cancel = () => {
                    try { handle?.abort?.(); } catch {}
                    finish(Error('本次请求已取消'));
                };
                activeAbort = cancel;
                const hardTimer = setTimeout(() => {
                    try { handle?.abort?.(); } catch {}
                    finish(Error('桌面端连接超时（脚本管理器未返回响应），请确认桌面端已运行且已放行127.0.0.1'));
                }, 8000);
                try {
                    const summary = buildSyncSummary();
                    const reqHeaders = {
                        'X-Toolbox-Token': connection.token,
                        'Content-Type': 'application/json',
                        'X-Toolbox-Client-Id': client(),
                        'X-Toolbox-Instance-Id': instanceId,
                        'X-Toolbox-Script-Version': scriptVersion.startsWith('__BLT_') ? '2.3.0' : scriptVersion,
                        'X-Toolbox-Script-Build': scriptBuild.startsWith('__BLT_') ? 'dev' : scriptBuild,
                        'X-Toolbox-Room-Id': currentRoomId(),
                        'X-Toolbox-Sync-Summary': encodeURIComponent(JSON.stringify(summary))
                    };
                    handle = GM_xmlhttpRequest({
                        method: payload === undefined ? 'GET' : 'POST',
                        url: 'http://127.0.0.1:' + connection.port + '/api/sync/' + path,
                        headers: reqHeaders,
                        anonymous: true, timeout: 5000,
                        data: payload === undefined ? undefined : JSON.stringify({
                            ...payload,
                            client: 'scriptcat',
                            clientId: client(),
                            instanceId,
                            roomId: currentRoomId(),
                            scriptVersion: scriptVersion.startsWith('__BLT_') ? '2.3.0' : scriptVersion,
                            scriptBuild: scriptBuild.startsWith('__BLT_') ? 'dev' : scriptBuild,
                            syncSummary: summary,
                            protocolVersion
                        }),
                        onload: response => {
                            if (response.status === 401) { finish(Error('配对 Token 无效')); return; }
                            if (response.status === 403) { finish(Error('本地同步来源被拒绝（403），请升级桌面端与脚本')); return; }
                            if (response.status < 200 || response.status >= 300) { finish(Error('同步响应 ' + response.status)); return; }
                            try { finish(null, JSON.parse(response.responseText)); }
                            catch { finish(Error('同步响应无效')); }
                        },
                        onerror: () => finish(Error('桌面端离线，本地继续记录')),
                        ontimeout: () => finish(Error('桌面端连接超时，本地继续记录')),
                        onabort: () => finish(Error('本次请求已取消'))
                    });
                } catch (error) {
                    finish(Error('浏览器脚本网络请求异常：' + String(error?.message || error).slice(0, 80)));
                }
            });
        }
        const tombstones='desktopDeletions';
        const knownTombs=new Map(), txTombs=new WeakMap(), exactSets=new WeakMap();
        let deletionChannel;
        const prefixOf=value=>String(value||'').split(/[:|]/,1)[0];
        const swapRoom=(value,room)=>value==='unassigned'?value:room+String(value||'').slice(prefixOf(value).length);
        const normName=x=>String(x||'').normalize('NFKC').trim().toLowerCase();
        const goodName=x=>x&&x!=='未知用户'&&!/[*＊]{2,}/.test(x);
        function matchesDeletion(table,row,t){
            if(!row||!['scenes','chats','records'].includes(table))return false;
            const room=String(row.room||''), rooms=t.aliases||[t.room];
            if(room!==t.room&&!rooms.includes(room))return false;
            const scene=table==='scenes'?row.id:row.sceneId||'unassigned';
            const key=row.key||row.archiveKey;
            if(t.scope!=='scene'){
                if(table!==(t.scope==='chat'?'chats':'records'))return false;
                const canonical=swapRoom(key,t.room);
                let keys=exactSets.get(t);
                if(!keys){keys=new Set([t.targetKey,...(t.targetKeys||[])].map(k=>swapRoom(k,t.room)));exactSets.set(t,keys);}
                if(keys.has(canonical))return true;
                const f=t.fingerprint;
                if(t.scope==='chat'&&f&&(String(key).includes(':local:')||String(f.key).includes(':local:'))&&
                    Math.abs(row.time-f.time)<=(String(key).includes(':local:')&&String(f.key).includes(':local:')?3000:5000)&&
                    (row.uid&&f.uid?String(row.uid)===String(f.uid):goodName(row.user)&&goodName(f.user)&&normName(row.user)===normName(f.user))&&row.text===f.text)return true;
                return false;
            }
            if(t.roomCutoffTime>0&&Number(table==='scenes'?row.startedAt:row.time)<=t.roomCutoffTime){
                return table==='scenes'?t.kind==='all':t.kind==='all'||table==='chats'&&t.kind==='chat'||table==='records'&&(t.kind==='sc'&&row.kind==='sc'||t.kind==='gifts'&&['gift','guard'].includes(row.kind));
            }
            const same=swapRoom(scene,t.room)===t.sceneId;
            if(table==='scenes')return same&&t.kind==='all';
            const time=Number(row.time);
            const inferred=scene==='unassigned'&&t.rangeFrom>0&&time>=t.rangeFrom&&time<=t.rangeTo;
            if((!same&&!inferred)||time>t.cutoffTime)return false;
            return t.kind==='all'||table==='chats'&&t.kind==='chat'||table==='records'&&(t.kind==='sc'&&row.kind==='sc'||t.kind==='gifts'&&['gift','guard'].includes(row.kind));
        }
        function rememberTombstones(rows){for(const t of rows||[])knownTombs.set(t.id,t);}
        function isBlocked(table,row){for(const t of knownTombs.values())if(matchesDeletion(table,row,t))return true;return false;}
        function guard(tx,table,row,callback,onBlocked=()=>{}){
            let state=txTombs.get(tx);
            if(state?.ready){if(!state.rows.some(t=>matchesDeletion(table,row,t)))callback();else onBlocked();return;}
            if(state){state.pending.push([table,row,callback,onBlocked]);return;}
            state={ready:false,rows:[],pending:[[table,row,callback,onBlocked]]};txTombs.set(tx,state);
            const req=tx.objectStore(tombstones).getAll();
            req.onsuccess=()=>{
                state.rows=req.result;state.ready=true;rememberTombstones(state.rows);
                for(const [name,value,fn,blocked] of state.pending)if(!state.rows.some(t=>matchesDeletion(name,value,t)))fn();else blocked();
                state.pending=[];
            };
        }
        function cursorDelete(index,range,predicate){
            const req=index.openCursor(range);
            req.onsuccess=()=>{const cur=req.result;if(!cur)return;if(predicate(cur.value))cur.delete();cur.continue();};
        }
        function eraseRows(tx,t){
            const rooms=[...new Set([t.room,...(t.aliases||[])])];
            for(const room of rooms){
                const scene=swapRoom(t.sceneId,room);
                if(t.scope!=='scene'){
                    const table=t.scope==='chat'?'chats':'records', store=tx.objectStore(table);
                    for(const key of [t.targetKey,...(t.targetKeys||[])])if(key)store.delete(swapRoom(key,room));
                    if(t.scope==='chat'&&t.fingerprint){
                        const time=t.fingerprint.time;
                        cursorDelete(store.index('roomTime'),IDBKeyRange.bound([room,Math.max(0,time-5000)],[room,time+5000,[]]),r=>matchesDeletion(table,r,t));
                    }
                    continue;
                }
                if(t.roomCutoffTime>0){
                    if(t.kind==='all')cursorDelete(tx.objectStore('scenes').index('roomStart'),IDBKeyRange.bound([room,0],[room,t.roomCutoffTime,[]]),r=>matchesDeletion('scenes',r,t));
                    for(const table of ['chats','records']){
                        if(table==='chats'&&t.kind!=='all'&&t.kind!=='chat'||table==='records'&&t.kind==='chat')continue;
                        cursorDelete(tx.objectStore(table).index('roomTime'),IDBKeyRange.bound([room,0],[room,t.roomCutoffTime,[]]),r=>matchesDeletion(table,r,t));
                    }
                }
                if(t.kind==='all'&&scene!=='unassigned')tx.objectStore('scenes').delete(scene);
                const range=IDBKeyRange.bound([room,scene,0],[room,scene,t.cutoffTime,[]]);
                if(t.kind==='all'||t.kind==='chat')cursorDelete(tx.objectStore('chats').index('sceneTime'),range,r=>matchesDeletion('chats',r,t));
                if(t.kind!=='chat'){
                    const names=t.kind==='sc'?['sc']:t.kind==='gifts'?['gift','guard']:['gift','guard','sc'];
                    for(const kind of names)cursorDelete(tx.objectStore('records').index('sceneKindTime'),IDBKeyRange.bound([room,scene,kind,0],[room,scene,kind,t.cutoffTime,[]]),r=>matchesDeletion('records',r,t));
                }
                if(t.rangeFrom>0&&scene!=='unassigned')for(const table of ['chats','records']){
                    cursorDelete(tx.objectStore(table).index('sceneTime'),IDBKeyRange.bound([room,'unassigned',t.rangeFrom],[room,'unassigned',t.rangeTo,[]]),r=>matchesDeletion(table,r,t));
                }
            }
        }
        function cleanOutbox(tx,tombs){
            cursorDelete(tx.objectStore(outbox),null,item=>item.table!=='deletions'&&tombs.some(t=>matchesDeletion(item.table,item.row,t)));
        }
        function notifyDeleted(rows,broadcast=true){
            rememberTombstones(rows);
            try{if(typeof LiveArchive!=='undefined')LiveArchive.applyDeletions?.(rows);}catch{}
            try{if(typeof ChatStatsModule!=='undefined')ChatStatsModule.applyDeletions?.(rows);}catch{}
            try{if(typeof LiveRecordsModule!=='undefined')LiveRecordsModule.refreshDeleted?.();}catch{}
            if(broadcast)deletionChannel?.postMessage('deleted');
            notifyUI('archive');notifyUI('chat');notifyUI('records');
        }
        async function reloadDeletions(){
            if(!IS_LIVE_HOST)return;
            const db=await LiveArchive.open();
            const rows=await new Promise((resolve,reject)=>{const req=db.transaction(tombstones).objectStore(tombstones).getAll();req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});
            notifyDeleted(rows,false);
        }
        async function applyDeletions(rows){
            if(!IS_LIVE_HOST||!Array.isArray(rows)||!rows.length)return;
            const db=await LiveArchive.open();
            const applied=await new Promise((resolve,reject)=>{
                const tx=db.transaction([...stores,outbox,tombstones],'readwrite'),store=tx.objectStore(tombstones),changed=[];
                tx.onabort=()=>reject(tx.error);tx.oncomplete=()=>resolve(changed);
                const q=store.getAll();
                q.onsuccess=()=>{
                    const existing=new Map(q.result.map(t=>[t.id,t]));
                    for(const t of rows){
                        if((existing.get(t.id)?.revision||0)>=t.revision)continue;
                        store.put(t);eraseRows(tx,t);changed.push(t);
                    }
                    if(changed.length)cleanOutbox(tx,changed);
                };
            });
            if(applied.length)notifyDeleted(applied);
        }
        function queueDeletion(tx,room,sceneId,kind,cutoffTime=Date.now()){
            const t={id:crypto.randomUUID(),scope:'scene',room,sceneId,kind,targetKey:'',cutoffTime,deletedAt:Date.now(),author:client(),revision:0,aliases:[room]};
            tx.objectStore(tombstones).put(t);
            eraseRows(tx,t);cleanOutbox(tx,[t]);
            tx.objectStore(outbox).put({table:'deletions',key:t.id,stamp:Date.now(),nonce:crypto.randomUUID(),row:t});
            return t;
        }
        const deletionConflict = 'deletion-conflict';
        async function pendingDeletionPage(db, limit = batchSize) {
            return new Promise((resolve, reject) => {
                const picked = [];
                const tx = db.transaction(outbox);
                const req = tx.objectStore(outbox).openCursor(IDBKeyRange.bound(['deletions'], ['deletions', []]));
                req.onsuccess = () => {
                    const cursor = req.result;
                    if (!cursor) { resolve(picked); return; }
                    const item = cursor.value;
                    if (item && item.stamp !== deletionConflict && !item.quarantined) {
                        picked.push(item);
                        if (picked.length >= limit) { resolve(picked); return; }
                    }
                    cursor.continue();
                };
                req.onerror = () => reject(req.error);
            });
        }
        async function outboxStats() {
            if (!IS_LIVE_HOST) return { pending: 0, quarantinedDeletions: 0, recoveryPending: 0 };
            const db = await LiveArchive.open();
            return new Promise((resolve, reject) => {
                const tx = db.transaction(outbox);
                const idx = tx.objectStore(outbox).index('stamp');
                const pendingReq = idx.count(IDBKeyRange.upperBound(Number.MAX_SAFE_INTEGER));
                const recoveryReq = idx.count(recoveryPending);
                const delConflictReq = idx.count(deletionConflict);
                tx.oncomplete = () => resolve({
                    pending: pendingReq.result || 0,
                    recoveryPending: recoveryReq.result || 0,
                    quarantinedDeletions: delConflictReq.result || 0
                });
                tx.onabort = () => reject(tx.error);
            });
        }
        async function quarantineDeletions(rows, rejectedMap) {
            const db = await LiveArchive.open();
            return new Promise((resolve, reject) => {
                const tx = db.transaction(outbox, 'readwrite');
                const store = tx.objectStore(outbox);
                let quarantined = 0;
                tx.oncomplete = () => resolve(quarantined);
                tx.onabort = () => reject(tx.error);
                rows.forEach((item, idx) => {
                    const key = [item.table, item.key];
                    const rej = rejectedMap.get(idx);
                    const q = store.get(key);
                    q.onsuccess = () => {
                        if (!q.result || q.result.nonce !== item.nonce) return;
                        if (!rej) { store.delete(key); return; }
                        store.put({
                            ...q.result,
                            stamp: deletionConflict,
                            quarantined: true,
                            quarantinedAt: Date.now(),
                            reason: String(rej.reason || 'invalid'),
                            nonce: crypto.randomUUID()
                        });
                        quarantined++;
                    };
                });
            });
        }
        async function retryQuarantinedDeletions() {
            if (!IS_LIVE_HOST) return 0;
            const db = await LiveArchive.open();
            const restored = await new Promise((resolve, reject) => {
                const tx = db.transaction(outbox, 'readwrite');
                const store = tx.objectStore(outbox);
                let count = 0;
                tx.oncomplete = () => resolve(count);
                tx.onabort = () => reject(tx.error);
                const req = store.openCursor(IDBKeyRange.bound(['deletions'], ['deletions', []]));
                req.onsuccess = () => {
                    const cursor = req.result;
                    if (!cursor) return;
                    const item = cursor.value;
                    if (item && (item.stamp === deletionConflict || item.quarantined)) {
                        cursor.update({ ...item, stamp: Date.now(), quarantined: false, nonce: crypto.randomUUID() });
                        count++;
                    }
                    cursor.continue();
                };
            });
            const stats = await outboxStats().catch(() => ({ pending: 0, quarantinedDeletions: 0, recoveryPending: 0 }));
            show(stats);
            if (restored > 0 && pair()) kick('已重置' + restored + '条隔离删除，正在重新核验…');
            return restored;
        }
        async function sendPendingDeletions(connection, epoch = syncEpoch){
            if(!IS_LIVE_HOST)return;
            const db=await LiveArchive.open();
            for(;;){
                const rows=await pendingDeletionPage(db,batchSize);
                if(!rows.length)return;
                if(epoch!==syncEpoch||!same(connection))throw Error('配对已更新，删除同步暂停');
                const result=await request(connection,'push',{deletions:rows.map(x=>x.row)},epoch);
                if(epoch!==syncEpoch||!same(connection))return;
                const rejectedList=Array.isArray(result.rejected)?result.rejected.filter(r=>r.table==='deletions'):[];
                if(typeof result.counts?.deletions!=='number'&&!rejectedList.length){
                    throw Error('删除同步待处理，请确认桌面端已升级至最新版本');
                }
                if(rejectedList.length||result.counts?.deletions!==rows.length){
                    const rejectedMap=new Map();
                    for(const r of rejectedList){
                        if(Number.isInteger(r.index)&&r.index>=0&&r.index<rows.length)rejectedMap.set(r.index,r);
                    }
                    if(!rejectedMap.size&&result.counts?.deletions!==rows.length){
                        rows.forEach((item,idx)=>rejectedMap.set(idx,{table:'deletions',index:idx,key:item.key,reason:'deletion_rejected'}));
                    }
                    await quarantineDeletions(rows,rejectedMap);
                    const errItems=[...rejectedMap.values()];
                    show({errors:state.errors+errItems.length});
                    recordSyncErrors(errItems,'deletions');
                    if(rows.length<batchSize)return;
                    continue;
                }
                await acknowledge(rows);
            }
        }

        function enqueue(tx, table, row) {
            if (!pair()) return;
            const store = tx.objectStore(outbox);
            const item = { table, key: table === 'scenes' ? row.id : row.key, stamp: Date.now(), nonce: crypto.randomUUID(), row };
            if (table !== 'scenes') { store.put(item); return; }
            // A title or heartbeat update alone cannot repair a missing proof.
            const req = store.get([table, item.key]);
            req.onsuccess = () => {
                const old = req.result;
                if (old?.stamp === recoveryPending &&
                    JSON.stringify(old.row.recoveryHistory || old.row.lastRecovery) === JSON.stringify(row.recoveryHistory || row.lastRecovery) &&
                    old.row.endEvidenceAt === row.endEvidenceAt && old.row.inferredAt === row.inferredAt) {
                    item.stamp = recoveryPending;
                }
                store.put(item);
            };
        }
        function success() { if (pair()) schedule(1500); }
        async function queuedPage(table, index, lowerBound) {
            const db = await LiveArchive.open();
            return new Promise((resolve, reject) => {
                const store = db.transaction(table).objectStore(table);
                const range = table === outbox && index === 'stamp' ? IDBKeyRange.upperBound(Number.MAX_SAFE_INTEGER) :
                    (lowerBound ? IDBKeyRange.lowerBound(lowerBound, true) : null);
                const req = (index ? store.index(index) : store).getAll(range, batchSize);
                req.onsuccess = () => resolve(req.result);
                req.onerror = () => reject(req.error);
            });
        }
        // String index keys follow numeric timestamps. Deferred conflicts stay
        // durable but never occupy a normal upload page or trigger a busy loop.
        const recoveryPending = 'recovery-pending';
        function recoveryConflicts(result = {}) {
            const conflicts = new Set();
            for (const item of [...(result.rejected || []), ...(result.diagnostics || [])]) {
                if (item.table !== 'scenes') continue;
                const reasons = [item.reason, ...(item.diagnostics || [])];
                if (reasons.some(reason => ['recovery_target_mismatch','recovery_history_incomplete','recovery_unverified'].includes(reason))) {
                    conflicts.add(item.index);
                }
            }
            return conflicts;
        }
        async function pendingRecoveryCount() {
            const db = await LiveArchive.open();
            return new Promise((resolve,reject) => {
                const req = db.transaction(outbox).objectStore(outbox).index('stamp').count(recoveryPending);
                req.onsuccess = () => resolve(req.result);
                req.onerror = () => reject(req.error);
            });
        }

        async function acknowledge(rows, result = {}) {
            const db = await LiveArchive.open();
            const conflicts = recoveryConflicts(result);
            return new Promise((resolve, reject) => {
                const tx = db.transaction(outbox, 'readwrite');
                const store = tx.objectStore(outbox);
                let sceneIndex = 0, deferred = 0;
                tx.oncomplete = () => resolve(deferred);
                tx.onabort = () => reject(tx.error);
                for (const item of rows) {
                    const key = [item.table, item.key];
                    const hold = item.table === 'scenes' && conflicts.has(sceneIndex++);
                    const query = store.get(key);
                    query.onsuccess = () => {
                        if (!query.result || query.result.nonce !== item.nonce) return;
                        if (!hold) { store.delete(key); return; }
                        store.put({ ...query.result, stamp: recoveryPending, nonce: crypto.randomUUID() });
                        deferred++;
                    };
                }
            });
        }

        // Re-enable only an existing conflicted upload when the remote evidence
        // now accepts it. A pull alone must never create an outgoing change.
        function reconcileRecovery(tx, remote, merged) {
            if (typeof SceneEvidence === 'undefined') return;
            const store = tx.objectStore(outbox);
            const req = store.get(['scenes',remote.id]);
            req.onsuccess = () => {
                const pending = req.result;
                if (pending?.stamp !== recoveryPending) return;
                const local = SceneEvidence.validateAndMergeScene(pending.row, merged, {now:Date.now()});
                if (local.rejected || local.revivalBlocked || !local.scene) return;
                const check = SceneEvidence.validateAndMergeScene(remote, local.scene, {now:Date.now()});
                if (check.rejected || check.revivalBlocked || !check.scene) return;
                store.put({ ...pending, row:check.scene, stamp:Date.now(), nonce:crypto.randomUUID() });
            };
        }
        function client() {
            let id = gmGet('toolbox.desktopClient', '');
            if (!id) { id = 'scriptcat-' + crypto.randomUUID(); gmSet('toolbox.desktopClient', id); }
            return id;
        }
        function newer(a, b) {
            return a && (!b || a.updatedAt > b.updatedAt || (a.updatedAt === b.updatedAt && a.author > b.author));
        }
        function track(entry, next, remote) {
            if (ignoreWatcher || remote || !pair()) return;
            const value = entry.table === 'settings' ? sanitizeConfigValue(entry.key, next) : String(next ?? '');
            // Some script managers deliver GM value changes asynchronously.
            const old = gmGet(draftKey(entry), null);
            const known = gmGet(remoteKey(entry), null);
            if (known && known.value === value && !(old?.dirty && old.value !== value)) return;
            if (old?.dirty && old.value === value) return;
            const updatedAt = Math.max(Date.now(), (old?.updatedAt || 0) + 1, (gmGet(remoteKey(entry), null)?.updatedAt || 0) + 1);
            gmSet(draftKey(entry), { key: entry.key, value, updatedAt, author: client(), dirty: true });
            schedule(250);
        }
        function recordRemote(inbound) {
            const entry = targets.get(inbound.key);
            if (!entry || newer(gmGet(remoteKey(entry), null), inbound)) return;
            gmSet(remoteKey(entry), inbound);
            const draft = gmGet(draftKey(entry), null);
            if (draft?.dirty && newer(draft, inbound)) return;
            if (entry.read() !== inbound.value) {
                ignoreWatcher = true;
                try { entry.write(inbound.value); } finally { ignoreWatcher = false; }
            }
        }
        async function pull(connection, reset = false) {
            if (reset) revision = 0;
            let response;
            do {
                response = await request(connection, 'pull?since=' + revision);
                if (!same(connection)) return;
                await applyDeletions(response.deletions||[]);
                for (const item of [...response.settings, ...response.custom_dict]) recordRemote(item);
                revision = response.revision;
            } while (response.more);
        }
        async function readSceneCursor(cursorKey) {
            const db = await LiveArchive.open();
            if (!db.objectStoreNames.contains(syncMeta)) return { cursor: 0, watermark: 0, boot: '' };
            return new Promise((resolve, reject) => {
                const req = db.transaction(syncMeta).objectStore(syncMeta).get(cursorKey);
                req.onsuccess = () => resolve(req.result || { cursor: 0, watermark: 0, boot: '' });
                req.onerror = () => reject(req.error);
            });
        }
        async function applyRemoteScenePage(scenes, cursorKey, nextCursor, nextWatermark, bootId) {
            const db = await LiveArchive.open();
            const txStores = db.objectStoreNames.contains(syncMeta) ? ['scenes', tombstones, syncMeta, outbox] : ['scenes', tombstones, outbox];
            return new Promise((resolve, reject) => {
                const tx = db.transaction(txStores, 'readwrite');
                const sceneStore = tx.objectStore('scenes');
                const tombStore = tx.objectStore(tombstones);
                const metaStore = db.objectStoreNames.contains(syncMeta) ? tx.objectStore(syncMeta) : null;
                tx.onabort = () => reject(tx.error);
                tx.oncomplete = () => resolve(true);
                const tReq = tombStore.getAll();
                tReq.onsuccess = () => {
                    const tombs = tReq.result || [];
                    rememberTombstones(tombs);
                    const list = Array.isArray(scenes) ? scenes : [];
                    let pending = list.length;
                    const commitCursor = () => {
                        if (metaStore && cursorKey) metaStore.put({ key: cursorKey, cursor: nextCursor, watermark: nextWatermark, boot: bootId, updatedAt: Date.now() });
                    };
                    if (!pending) { commitCursor(); return; }
                    for (const remote of list) {
                        const doneOne = () => { if (--pending === 0) commitCursor(); };
                        if (!remote || !remote.id || tombs.some(t => matchesDeletion('scenes', remote, t))) {
                            doneOne();
                            continue;
                        }
                        const getReq = sceneStore.get(remote.id);
                        getReq.onsuccess = () => {
                            const local = getReq.result;
                            let merged = remote;
                            if (typeof SceneEvidence !== 'undefined') {
                                const res = SceneEvidence.validateAndMergeScene(local, { ...remote, protocolVersion: Math.max(remote.protocolVersion || 1, 2) }, {
                                    now: Date.now(), source: 'desktop-pull'
                                });
                                if (res.scene) merged = res.scene;
                            } else if (local) {
                                merged = { ...local, ...remote, lastLiveAt: Math.max(local.lastLiveAt || 0, remote.lastLiveAt || 0) };
                            }
                            // Remote application MUST NOT enqueue back into outbox.
                            sceneStore.put(merged);
                            reconcileRecovery(tx, remote, merged);
                            doneOne();
                        };
                    }
                };
            });
        }
        async function pullScenes(connection, epoch, status, recheck = false) {
            if (!IS_LIVE_HOST || !status?.capabilities?.sceneCursor) return;
            const cursorKey = 'sceneCursor:' + connection.port + ':' + String(connection.token || '').slice(0, 12);
            const saved = recheck ? {} : await readSceneCursor(cursorKey);
            if (epoch !== syncEpoch || !same(connection)) return;
            let cursor = saved.boot && saved.boot !== status.boot && saved.cursor > (status.revision || 0) ? 0 : (Number(saved.cursor) || 0);
            let watermark = Number(saved.watermark) || 0;
            for (;;) {
                const query = 'pull?since=' + cursor + '&tables=scenes' + (watermark > 0 ? '&watermark=' + watermark : '');
                const page = await request(connection, query, undefined, epoch);
                if (epoch !== syncEpoch || !same(connection)) return;
                if (typeof page.sceneCursor !== 'number') return;
                const nextCursor = page.sceneCursor;
                const nextWatermark = page.more ? (page.watermark || watermark || 0) : 0;
                await applyRemoteScenePage(page.scenes || [], recheck ? null : cursorKey, nextCursor, nextWatermark, status.boot || '');
                if (epoch !== syncEpoch || !same(connection)) return;
                cursor = nextCursor;
                watermark = nextWatermark;
                if (!page.more) break;
            }
        }
        async function sendValues(connection, seed) {
            const batch = { settings: [], custom_dict: [] };
            const drafts = [];
            for (const entry of entries) {
                const pending = gmGet(draftKey(entry), null);
                if (pending?.dirty) {
                    const { dirty, ...record } = pending;
                    batch[entry.table].push(record);
                    drafts.push([entry, pending]);
                } else if (seed && !gmGet(remoteKey(entry), null)) {
                    batch[entry.table].push({ key: entry.key, value: entry.read(), author: client(), updatedAt: Date.now(), seed: true });
                }
            }
            if (!batch.settings.length && !batch.custom_dict.length) return;
            const result = await request(connection, 'push', batch);
            if (!same(connection)) return;
            for (const [entry, draft] of drafts) {
                if (gmGet(draftKey(entry), null)?.updatedAt === draft.updatedAt) gmSet(draftKey(entry), { ...draft, dirty: false });
            }
            if (result.rejected.length) {
                show({ errors: state.errors + result.rejected.length });
                recordSyncErrors(result.rejected, 'settings');
            }
            await pull(connection, true);
        }
        async function advance(connection, epoch) {
            const status = await request(connection, 'status', undefined, epoch);
            if (epoch !== syncEpoch || !same(connection)) return;
            const signature = connection.port + ':' + connection.token;
            const newPair = identity !== signature;
            if (newPair) {
                for (const entry of entries) gmSet(remoteKey(entry), null);
            }
            if (newPair || boot !== status.boot || revision > status.revision) {
                boot = status.boot;
                await pull(connection, true);
                if (epoch !== syncEpoch || !same(connection)) return;
            }
            await pull(connection);
            if (epoch !== syncEpoch || !same(connection)) return;
            await pullScenes(connection, epoch, status);
            if (epoch !== syncEpoch || !same(connection)) return;
            await sendPendingDeletions(connection, epoch);
            if (epoch !== syncEpoch || !same(connection)) return;
            await sendValues(connection, newPair);
            if (epoch !== syncEpoch || !same(connection)) return;
            identity = signature;
            let remaining = false;
            if (IS_LIVE_HOST) {
                const queued = await queuedPage(outbox, 'stamp');
                if (epoch !== syncEpoch || !same(connection)) return;
                remaining = queued.length >= batchSize;
                if (queued.length) {
                    const packet = {};
                    for (const item of queued) (packet[item.table] ||= []).push(item.row);
                    const result = await request(connection, 'push', packet, epoch);
                    if (epoch !== syncEpoch || !same(connection)) return;
                    const deferred = await acknowledge(queued, result);
                    const conflicts = recoveryConflicts(result);
                    const permRejects = (result.rejected || []).filter(r => r.table !== 'scenes' || !conflicts.has(r.index));
                    const errors = permRejects.length;
                    show({ sent: state.sent + queued.length - errors - conflicts.size, errors: state.errors + errors });
                    if (permRejects.length) recordSyncErrors(permRejects);
                    if (deferred) {
                        if (epoch !== syncEpoch || !same(connection)) return;
                        await pullScenes(connection, epoch, status, true);
                        if (epoch !== syncEpoch || !same(connection)) return;
                    }
                }
            }
            await pull(connection);
            if (epoch !== syncEpoch || !same(connection)) return;
            await pullScenes(connection, epoch, status);
            const stats = IS_LIVE_HOST ? await outboxStats() : { pending: 0, quarantinedDeletions: 0, recoveryPending: 0 };
            if (epoch === syncEpoch && same(connection)) {
                syncTabCounters(stats);
                const notes = [];
                if (stats.pending) notes.push('待传 ' + stats.pending + ' 条');
                if (stats.recoveryPending) notes.push(stats.recoveryPending + ' 个场次等待核对恢复凭据');
                if (stats.quarantinedDeletions) notes.push('隔离异常删除 ' + stats.quarantinedDeletions + ' 条');
                if (state.errors) notes.push('永久拒绝 ' + state.errors + ' 条');
                show({ ...stats, text: '已连接' + (notes.length ? ' · ' + notes.join(' · ') : '') });
            }
            delay = remaining ? 120 : 8000;
        }
        const host=()=>!IS_LIVE_HOST || isLiveRoomHostFrame();
        async function tick() {
            if(running&&!host()){timer=null;scheduledAt=0;setTimeout(()=>schedule(0),1500);return;}
            timer = null;
            scheduledAt = 0;
            const connection = pair();
            if (!connection || working || state.migrating) return;
            const epoch = syncEpoch;
            working = true;
            try { await advance(connection, epoch); if (epoch === syncEpoch) retryAt = 0; }
            catch (error) {
                if (epoch === syncEpoch && same(connection)) {
                    show({ text: error.message || '桌面端离线，本地继续记录' });
                    delay = Math.min(45000, Math.max(2500, delay * 2));
                    retryAt = Date.now() + delay;
                }
            } finally {
                if (epoch === syncEpoch) {
                    working = false;
                    schedule(delay);
                }
            }
        }
        function schedule(wait) {
            if (!running || !pair() || state.migrating || working) return;
            const next = Math.max(Date.now() + wait, retryAt);
            if (timer && scheduledAt <= next) return;
            if (timer) clearTimeout(timer);
            scheduledAt = next;
            timer = setTimeout(tick, Math.max(0, next - Date.now()));
        }
        function kick(message) {
            syncEpoch++;
            const abort = activeAbort;
            activeAbort = null;
            if (abort) try { abort(); } catch {}
            working = false;
            delay = 1500;
            retryAt = 0;
            if (timer) { clearTimeout(timer); timer = null; scheduledAt = 0; }
            if (message !== undefined) show({ text: message });
            if (!running && host()) attach();
            if (pair()) schedule(10);
        }
        function attach() {
            if (running || !host()) return;
            running = true;
            if(IS_LIVE_HOST&&typeof BroadcastChannel==='function'){
                deletionChannel=new BroadcastChannel('bili-toolbox-deletions-v163');
                deletionChannel.onmessage=()=>void reloadDeletions().catch(()=>{});
            }
            for (const entry of entries) gmWatch(entry.gm, (_key, prev, next, remote) => {
                if (prev !== next) track(entry, next, remote);
            });
            gmWatch(pairingKey, (_key, prev, next, remote) => {
                const changed = prev?.port !== next?.port || prev?.token !== next?.token;
                if (!remote && !changed) return;
                const current = pair();
                if (!remote && current && identity === current.port + ':' + current.token && state.text.startsWith('已连接')) return;
                kick(current ? '正在连接…' : '等待配对');
            });
            schedule(20);
        }

        async function totals() {
            const db = await LiveArchive.open();
            return new Promise((resolve, reject) => {
                const tx = db.transaction(stores);
                const counts = stores.map(name => tx.objectStore(name).count());
                tx.oncomplete = () => resolve(counts.reduce((sum, req) => sum + req.result, 0));
                tx.onabort = () => reject(tx.error);
            });
        }
        async function migrate() {
            const connection = pair();
            if (!connection || !IS_LIVE_HOST || state.migrating) return;
            if(working){show({text:'同步进行中，请稍后迁移'});return;}
            const checkpoint = 'toolbox.desktopMigration.' + connection.port;
            const run = async () => {
                show({ migrating: true, text: '正在迁移浏览器归档…', progress: 0, total: 0 });
                try {
                    await request(connection, 'status');
                    await pull(connection,true);
                    await sendPendingDeletions(connection);
                    const total = await totals();
                    let point = gmGet(checkpoint, null);
                    if (!point || point.token !== connection.token) point = { token: connection.token, index: 0, after: '', progress: 0, errors: 0 };
                    for (let i = point.index; i < stores.length; i++) {
                        const table = stores[i];
                        const key = table === 'scenes' ? 'id' : 'key';
                        for (;;) {
                            await pull(connection);
                            await sendPendingDeletions(connection);
                            if (!same(connection)) throw Error('配对已更新，迁移暂停');
                            const rows = await queuedPage(table, null, point.after);
                            if (!rows.length) break;
                            const result = await request(connection, 'push', { [table]: rows });
                            if (table === 'scenes' && recoveryConflicts(result).size) throw Error('场次恢复凭据冲突，迁移已暂停，进度已保留');
                            if (result.rejected.length) recordSyncErrors(result.rejected, table);
                            point = { ...point, index: i, after: rows.at(-1)[key], progress: point.progress + rows.length,
                                errors: point.errors + result.rejected.length };
                            gmSet(checkpoint, point);
                            show({ progress: point.progress, total, text: '正在迁移 · ' + point.progress + ' / ' + total });
                        }
                        point = { ...point, after: '', index: i + 1 };
                        gmSet(checkpoint, point);
                    }
                    await pull(connection);
                    gmSet(checkpoint, null);
                    show({ progress: total, total, errors: state.errors + point.errors,
                        text: '迁移完成 · 已处理 ' + point.progress + ' 条' + (point.errors ? ' · 跳过 ' + point.errors + ' 条格式异常记录' : '') });
                } catch (error) {
                    show({ text: '迁移暂停 · ' + error.message + ' · 再点按钮可继续' });
                } finally { show({ migrating: false }); schedule(8000); }
            };
            if (navigator.locks?.request) {
                await navigator.locks.request('bili-toolbox-desktop-migrate', { ifAvailable: true }, lock => {
                    if (lock) return run();
                    show({ text: '另一个直播标签页正在迁移' });
                });
            } else await run();
        }
        const dmCache=[],dmNodes=new WeakMap();
        const normDmText=s=>String(s||'').replace(/upower_(?=\[)/gi,'').trim();
        const normDmToken=s=>normDmText(s).replace(/^\[(.*)\]$/,'$1').replace(/^(?:UPOWER|UP)_\d+_/i,'').trim().toLowerCase();
        function rememberDanmu(room,parsed){
            const info=parsed?.info;if(!Array.isArray(info))return;
            const parse=x=>{try{return typeof x==='string'?JSON.parse(x):x||{};}catch{return {};}};
            const meta=parse(info[0]?.[15]),extra=parse(meta.extra),data=parsed.data||{};
            const id=[data.id_str,data.dmid_str,data.dmid,parsed.dmid,extra.dmid_str,extra.dmid,meta.dmid_str,meta.dmid,extra.id_str,parsed.msg_id].find(x=>x&&String(x)!=='0');
            if(!id)return;
            const now=Date.now();
            const text=normDmText(info[1]||extra.content||'');
            const emote=normDmToken(info[0]?.[13]?.emoticon_unique||extra.emoticon_unique||text);
            dmCache.push({room:String(room),uid:String(info[2]?.[0]||''),user:String(info[2]?.[1]||''),text,emote,imageOnly:Boolean(info[0]?.[13]?.url||extra.emoticon_unique||Number(extra.dm_type)===1),id:String(id),at:now});
            while(dmCache.length>500||dmCache[0]&&now-dmCache[0].at>10000)dmCache.shift();
        }
        function matchDanmu(room,uid,user,text,row){
            const cleanText=normDmText(text), cleanToken=normDmToken(text);
            const previous=row&&dmNodes.get(row);if(previous?.text===cleanText&&previous?.room===room&&previous?.uid===uid)return previous.id;
            const now=Date.now(),norm=s=>String(s||'').normalize('NFKC').trim().toLowerCase();
            const sameText=d=>d.text===cleanText || (cleanToken && (d.imageOnly || /^\[[^\[\]\r\n]{1,150}\]$/.test(cleanText) || /^\[[^\[\]\r\n]{1,150}\]$/.test(d.text)) && (normDmToken(d.text)===cleanToken || d.emote===cleanToken));
            const i=dmCache.findIndex(d=>!d.used&&now-d.at<=5000&&d.room===String(room)&&sameText(d)&&(d.uid&&uid?d.uid===String(uid):norm(d.user)===norm(user)));
            if(i<0)return '';
            dmCache[i].used=true;if(row)dmNodes.set(row,{room,uid,text:cleanText,id:dmCache[i].id});return dmCache[i].id;
        }
        function openDesktop(deepLink) {
            const href = String(deepLink || '').trim();
            if (!href.toLowerCase().startsWith('bltbox://')) return;
            try {
                const a = document.createElement('a');
                a.href = href;
                a.style.display = 'none';
                document.body.appendChild(a);
                a.click();
                a.remove();
            } catch {}
        }
        function card() {
            const status = el('div', { className: 'card-sub', 'aria-live': 'polite' }, state.text);
            const diagSummary = el('div', { className: 'desktop-sync-stats' });
            const lastErrEl = el('div', { className: 'desktop-sync-err', hidden: true });
            const pill=el('span',{className:'status-pill'},'未配对');
            const count=el('small',{},'0 条');
            const details = el('details', { className: 'desktop-sync' });
            const progress = el('progress', { hidden: true });
            const bind = el('button', { type: 'button', className: 'btn btn-sm btn-primary', onClick: () => {
                const input = window.prompt('输入本地桌面端端口', String(pair()?.port || 18765));
                if (input === null) return;
                const port = Number(input);
                if (!Number.isInteger(port) || port < 1024 || port > 65535) { show({ text: '请输入 1024–65535 之间的端口' }); return; }
                const entered = window.prompt('粘贴桌面端「联动设置」中复制的配对 Token');
                if (entered === null) return;
                const token = entered.trim();
                if (!/^[a-f0-9]{64}$/.test(token)) { show({ text: '配对 Token 应为 64 位十六进制字符' }); return; }
                gmSet(pairingKey, { port, token });
                kick('正在连接…');
            } }, '设置端口与 Token');
            const reconnectBtn = el('button', { type: 'button', className: 'btn btn-sm', onClick: () => {
                if (!pair() || state.migrating) return;
                kick('正在连接…');
            } }, '立即重连');
            const retryDelBtn = el('button', { type: 'button', className: 'btn btn-sm', hidden: true, title: '重新核验并尝试上传已隔离的异常删除记录', onClick: () => {
                void retryQuarantinedDeletions();
            } }, '重试隔离删除');
            const openDesktopBtn = el('button', { type: 'button', className: 'btn btn-sm', title: '通过bltbox://协议在桌面端直达本直播间', onClick: () => {
                const room = typeof getLiveRoomId === 'function' ? getLiveRoomId() : '';
                if (!room) { show({ text: '当前页面未识别到直播间号' }); return; }
                openDesktop('bltbox://room/' + encodeURIComponent(room));
            } }, '桌面端打开本房');
            const upload = el('button', { type: 'button', className: 'btn btn-sm btn-blue',
                onClick: () => { void migrate(); } }, '迁移 IndexedDB 历史');
            const disconnect = el('button', { type: 'button', className: 'btn btn-sm', onClick: () => {
                gmSet(pairingKey, null);
                kick('等待配对');
            } }, '解除配对');
            details.append(el('summary', {}, '本地桌面端同步',pill,count), status, diagSummary, lastErrEl,
                el('div', { className: 'desktop-sync-actions' }, bind, reconnectBtn, retryDelBtn, openDesktopBtn, upload, disconnect), progress);
            const render = current => {
                pill.className='status-pill '+(current.text.startsWith('已连接')?'ok live-dot':pair()?'warn':'');
                pill.textContent=current.text.startsWith('已连接')?'已连接':pair()?'待连接':'未配对';
                count.textContent=current.sent+' 条';
                status.textContent = (pair()?'127.0.0.1:'+pair().port+' · ':'')+current.text + (current.sent && !current.migrating ? ' · 已补传 ' + current.sent + ' 条' : '');
                const verTxt = scriptVersion.startsWith('__BLT_') ? '2.3.0' : scriptVersion;
                const buildTxt = scriptBuild.startsWith('__BLT_') ? 'dev' : scriptBuild;
                diagSummary.textContent = `脚本v${verTxt}(${buildTxt}) · 成功${current.sent || 0} · 待传${current.pending || 0} · 永久拒绝${current.errors || 0} · 删除隔离${current.quarantinedDeletions || 0} · 恢复核验${current.recoveryPending || 0}`;
                const diag = readDiag();
                const latestReason = current.lastError || (diag.recentErrors.at(-1) ? `${diag.recentErrors.at(-1).table}:${diag.recentErrors.at(-1).reason}` : '');
                lastErrEl.hidden = !latestReason;
                if (latestReason) lastErrEl.textContent = '最近失败原因：' + latestReason + '（格式异常已停止自动重传，网络断开将自动重试）';
                reconnectBtn.disabled = !pair() || current.migrating;
                retryDelBtn.hidden = !(current.quarantinedDeletions > 0);
                retryDelBtn.disabled = !pair() || current.migrating;
                openDesktopBtn.disabled = !IS_LIVE_HOST;
                upload.disabled = !IS_LIVE_HOST || !pair() || current.migrating;
                upload.title = IS_LIVE_HOST ? '' : '在任意直播间页面迁移';
                disconnect.disabled = !pair() || current.migrating;
                progress.hidden = !current.migrating;
                progress.max = Math.max(1, current.total || 1);
                progress.value = current.progress || 0;
            };
            listeners.add(render);
            render(state);
            return details;
        }
        card.openDesktop = openDesktop;
        return { enqueue, success, attach, card, outbox, tombstones, rememberDanmu, matchDanmu, guard, isBlocked, rememberTombstones, matchesDeletion, queueDeletion, notifyDeleted };
    })();
