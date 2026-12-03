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
        function request(connection, path, payload) {
            return new Promise((resolve, reject) => {
                if (typeof GM_xmlhttpRequest !== 'function') { reject(Error('脚本猫未开启本地网络请求权限')); return; }
                GM_xmlhttpRequest({
                    method: payload === undefined ? 'GET' : 'POST',
                    url: 'http://127.0.0.1:' + connection.port + '/api/sync/' + path,
                    headers: { 'X-Toolbox-Token': connection.token, 'Content-Type': 'application/json' },
                    anonymous: true, timeout: 5000,
                    data: payload === undefined ? undefined : JSON.stringify({ ...payload, client: 'scriptcat' }),
                    onload: response => {
                        if (response.status === 401) { reject(Error('配对 Token 无效')); return; }
                        if (response.status < 200 || response.status >= 300) { reject(Error('同步响应 ' + response.status)); return; }
                        try { resolve(JSON.parse(response.responseText)); }
                        catch { reject(Error('同步响应无效')); }
                    },
                    onerror: () => reject(Error('桌面端离线，本地继续记录')),
                    ontimeout: () => reject(Error('桌面端连接超时，本地继续记录')),
                    onabort: () => reject(Error('本次请求已取消'))
                });
            });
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
        async function advance(connection) {
            const status = await request(connection, 'status');
            if (!same(connection)) return;
            const signature = connection.port + ':' + connection.token;
            const newPair = identity !== signature;
            if (newPair) {
                for (const entry of entries) gmSet(remoteKey(entry), null);
            }
            if (newPair || boot !== status.boot || revision > status.revision) {
                boot = status.boot;
                await pull(connection, true);
            }
            await sendValues(connection, newPair);
            identity = signature;
            let remaining = false;
            if (IS_LIVE_HOST) {
                const queued = await queuedPage(outbox, 'stamp');
                remaining = queued.length >= batchSize;
                if (queued.length) {
                    const packet = {};
                    for (const item of queued) (packet[item.table] ||= []).push(item.row);
                    const result = await request(connection, 'push', packet);
                    if (!same(connection)) return;
                    await acknowledge(queued);
                    show({ sent: state.sent + queued.length - result.rejected.length, errors: state.errors + result.rejected.length });
                }
            }
            await pull(connection);
            if (same(connection)) show({ text: state.errors ? '已连接 · 跳过 ' + state.errors + ' 条格式异常记录' : '已连接' });
            delay = remaining ? 120 : 8000;
        }
        const host=()=>!IS_LIVE_HOST || isLiveRoomHostFrame();
        async function tick() {
            if(running&&!host()){timer=null;scheduledAt=0;setTimeout(()=>schedule(0),1500);return;}
            timer = null;
            scheduledAt = 0;
            const connection = pair();
            if (!connection || working || state.migrating) return;
            working = true;
            try { await advance(connection); retryAt = 0; }
            catch (error) {
                if (same(connection)) show({ text: error.message || '桌面端离线，本地继续记录' });
                delay = Math.min(45000, Math.max(2500, delay * 2));
                retryAt = Date.now() + delay;
            } finally { working = false; schedule(delay); }
        }
        function schedule(wait) {
            if (!running || !pair() || state.migrating || working) return;
            const next = Math.max(Date.now() + wait, retryAt);
            if (timer && scheduledAt <= next) return;
            if (timer) clearTimeout(timer);
            scheduledAt = next;
            timer = setTimeout(tick, Math.max(0, next - Date.now()));
        }
        function attach() {
            if (running || !host()) return;
            running = true;
            for (const entry of entries) gmWatch(entry.gm, (_key, prev, next, remote) => {
                if (prev !== next) track(entry, next, remote);
            });
            gmWatch(pairingKey, () => {
                retryAt = 0;
                show({ text: pair() ? '正在连接…' : '等待配对' });
                schedule(20);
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
            const checkpoint = 'toolbox.desktopMigration.' + connection.port;
            const run = async () => {
                show({ migrating: true, text: '正在迁移浏览器归档…', progress: 0, total: 0 });
                try {
                    await request(connection, 'status');
                    const total = await totals();
                    let point = gmGet(checkpoint, null);
                    if (!point || point.token !== connection.token) point = { token: connection.token, index: 0, after: '', progress: 0, errors: 0 };
                    for (let i = point.index; i < stores.length; i++) {
                        const table = stores[i];
                        const key = table === 'scenes' ? 'id' : 'key';
                        for (;;) {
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
        function rememberDanmu(room,parsed){
            const info=parsed?.info;if(!Array.isArray(info))return;
            const parse=x=>{try{return typeof x==='string'?JSON.parse(x):x||{};}catch{return {};}};
            const meta=parse(info[0]?.[15]),extra=parse(meta.extra),data=parsed.data||{};
            const id=[data.id_str,data.dmid_str,data.dmid,parsed.dmid,extra.dmid_str,extra.dmid,meta.dmid_str,meta.dmid,extra.id_str,parsed.msg_id].find(x=>x&&String(x)!=='0');
            if(!id)return;
            const now=Date.now();
            dmCache.push({room:String(room),uid:String(info[2]?.[0]||''),user:String(info[2]?.[1]||''),text:String(info[1]||extra.content||'').trim(),id:String(id),at:now});
            while(dmCache.length>500||dmCache[0]&&now-dmCache[0].at>10000)dmCache.shift();
        }
        function matchDanmu(room,uid,user,text,row){
            const previous=row&&dmNodes.get(row);if(previous?.text===text&&previous?.room===room&&previous?.uid===uid)return previous.id;
            const now=Date.now(),norm=s=>String(s||'').normalize('NFKC').trim().toLowerCase();
            const i=dmCache.findIndex(d=>!d.used&&now-d.at<=5000&&d.room===String(room)&&d.text===String(text).trim()&&(d.uid&&uid?d.uid===String(uid):norm(d.user)===norm(user)));
            if(i<0)return '';
            dmCache[i].used=true;if(row)dmNodes.set(row,{room,uid,text,id:dmCache[i].id});return dmCache[i].id;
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
                retryAt = 0;
                show({ text: '正在连接…' });
                schedule(10);
            } }, '设置端口与 Token');
            const upload = el('button', { type: 'button', className: 'btn btn-sm btn-blue',
                onClick: () => { void migrate(); } }, '迁移 IndexedDB 历史');
            const disconnect = el('button', { type: 'button', className: 'btn btn-sm', onClick: () => {
                gmSet(pairingKey, null);
                show({ text: '等待配对' });
            } }, '解除配对');
            details.append(el('summary', {}, '本地桌面端同步',pill,count), status,
                el('div', { className: 'desktop-sync-actions' }, bind, upload, disconnect), progress);
            const render = current => {
                pill.className='status-pill '+(current.text.startsWith('已连接')?'ok live-dot':pair()?'warn':'');
                pill.textContent=current.text.startsWith('已连接')?'已连接':pair()?'待连接':'未配对';
                count.textContent=current.sent+' 条';
                status.textContent = (pair()?'127.0.0.1:'+pair().port+' · ':'')+current.text + (current.sent && !current.migrating ? ' · 已补传 ' + current.sent + ' 条' : '');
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
        return { enqueue, success, attach, card, outbox, rememberDanmu, matchDanmu };
    })();
