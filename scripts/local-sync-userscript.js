    const LocalSyncModule = (() => {
        const pairingKey = 'toolbox.desktopPairing';
        const outbox = 'desktopOutbox';
        const batchSize = 50;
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
        const state = { text: '等待配对', sent: 0, errors: 0, migrating: false };
        let timer, scheduledAt = 0, working = false, running = false, delay = 1500, retryAt = 0;
        let revision = 0, boot = '', identity = '';
        let ignoreWatcher = false;
        let syncEpoch = 0, activeAbort = null;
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
                if (typeof GM_xmlhttpRequest !== 'function') { reject(Error('脚本猫未开启本地网络请求权限')); return; }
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
                    finish(Error('桌面端连接超时（脚本猫未返回响应），请确认桌面端已运行且已放行 127.0.0.1'));
                }, 8000);
                try {
                    handle = GM_xmlhttpRequest({
                        method: payload === undefined ? 'GET' : 'POST',
                        url: 'http://127.0.0.1:' + connection.port + '/api/sync/' + path,
                        headers: { 'X-Toolbox-Token': connection.token, 'Content-Type': 'application/json' },
                        anonymous: true, timeout: 5000,
                        data: payload === undefined ? undefined : JSON.stringify({ ...payload, client: 'scriptcat' }),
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
                    finish(Error('脚本猫网络请求异常：' + String(error?.message || error).slice(0, 80)));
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
        async function sendPendingDeletions(connection){
            if(!IS_LIVE_HOST)return;
            const db=await LiveArchive.open();
            for(;;){
                const rows=await new Promise((resolve,reject)=>{
                    const req=db.transaction(outbox).objectStore(outbox).getAll(IDBKeyRange.bound(['deletions'],['deletions',[]]),batchSize);
                    req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
                });
                if(!rows.length)return;
                if(!same(connection))throw Error('配对已更新，删除同步暂停');
                const result=await request(connection,'push',{deletions:rows.map(x=>x.row)});
                if(!same(connection))return;
                if(result.counts?.deletions!==rows.length||result.rejected.length)throw Error('删除同步待处理，请确认桌面端已升级至 v1.6.3');
                await acknowledge(rows);
            }
        }

        function enqueue(tx, table, row) {
            if (!pair()) return;
            tx.objectStore(outbox).put({ table, key: table === 'scenes' ? row.id : row.key,
                stamp: Date.now(), nonce: crypto.randomUUID(), row });
        }
        function success() { if (pair()) schedule(1500); }
        async function queuedPage(table, index, lowerBound) {
            const db = await LiveArchive.open();
            return new Promise((resolve, reject) => {
                const store = db.transaction(table).objectStore(table);
                const range = lowerBound ? IDBKeyRange.lowerBound(lowerBound, true) : null;
                const req = (index ? store.index(index) : store).getAll(range, batchSize);
                req.onsuccess = () => resolve(req.result);
                req.onerror = () => reject(req.error);
            });
        }
        async function acknowledge(rows) {
            const db = await LiveArchive.open();
            return new Promise((resolve, reject) => {
                const tx = db.transaction(outbox, 'readwrite');
                const store = tx.objectStore(outbox);
                tx.oncomplete = resolve;
                tx.onabort = () => reject(tx.error);
                for (const item of rows) {
                    const key = [item.table, item.key];
                    const query = store.get(key);
                    query.onsuccess = () => { if (query.result?.nonce === item.nonce) store.delete(key); };
                }
            });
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
            if (result.rejected.length) show({ errors: state.errors + result.rejected.length });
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
            await sendPendingDeletions(connection);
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
                    await acknowledge(queued);
                    show({ sent: state.sent + queued.length - result.rejected.length, errors: state.errors + result.rejected.length });
                }
            }
            await pull(connection);
            if (epoch === syncEpoch && same(connection)) show({ text: state.errors ? '已连接 · 跳过 ' + state.errors + ' 条格式异常记录' : '已连接' });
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
        function card() {
            const status = el('div', { className: 'card-sub', 'aria-live': 'polite' }, state.text);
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
            const upload = el('button', { type: 'button', className: 'btn btn-sm btn-blue',
                onClick: () => { void migrate(); } }, '迁移 IndexedDB 历史');
            const disconnect = el('button', { type: 'button', className: 'btn btn-sm', onClick: () => {
                gmSet(pairingKey, null);
                kick('等待配对');
            } }, '解除配对');
            details.append(el('summary', {}, '本地桌面端同步',pill,count), status,
                el('div', { className: 'desktop-sync-actions' }, bind, reconnectBtn, upload, disconnect), progress);
            const render = current => {
                pill.className='status-pill '+(current.text.startsWith('已连接')?'ok live-dot':pair()?'warn':'');
                pill.textContent=current.text.startsWith('已连接')?'已连接':pair()?'待连接':'未配对';
                count.textContent=current.sent+' 条';
                status.textContent = (pair()?'127.0.0.1:'+pair().port+' · ':'')+current.text + (current.sent && !current.migrating ? ' · 已补传 ' + current.sent + ' 条' : '');
                reconnectBtn.disabled = !pair() || current.migrating;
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
        return { enqueue, success, attach, card, outbox, tombstones, rememberDanmu, matchDanmu, guard, isBlocked, rememberTombstones, matchesDeletion, queueDeletion, notifyDeleted };
    })();
