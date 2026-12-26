# v1.6.8 归档维护交接

- 入口为 `Archive-Check.cmd` 和 `scripts/archive-check.cjs`。独立脚本无需启动新版服务。使用说明见 README。
- `server/archive-tools.cjs` 管理快照、只读校验、迁移演练与核对。仅在临时副本上构造 Archive。场次比对覆盖主键、房间、起止时间、最后直播时间、修订号和覆盖区间，允许场次 payload 新增证据。另 7 张表逐行核对所有列。
- `server/archive-jobs.cjs` 与 `server/main.cjs` 提供本机鉴权接口 GET / POST `/api/archive-maintenance`。POST 使用 backup、check 或 rehearse，后两者需要 file 文件名。服务同一时间接受一个任务，子进程基于 IPC 汇报进度，打包后使用同一程序的 --archive-task 入口。独立命令行不共享服务的任务锁，请勿同时发起多份大库演练。
- 备份目录为数据目录下的 archive-backups。脚本默认读取 Windows 用户配置目录，使用自定义目录时显式传入源库路径。Web 界面仅显示本机服务目录中的备份。
- 在 Windows Node 26.14 上运行 npm ci、npm test、npm run build:sidecar。此版本为 Node 26 加入原生 SEA 构建路径。测试服务时先设置 TOOLBOX_DATA_DIR 指向隔离目录并选用空闲端口。实际使用的 v1.6.6 保持不变。
- db.cjs、schema.sql、scene-evidence.cjs 和 diagnostics.cjs 与工作区 v1.6.7 完全相同。旧版记录如下，当前交付范围和验证结论以本节及 VALIDATION.md 首节为准。

---

# Bilibili Live Toolbox v1.6.7 项目交接文档（HANDOVER）

> **生成时间**：2026-12-27  
> **当前版本**：`v1.6.7`（基于 v1.6.6 与定稿设计文档完成按证据合并场次模型、双端协议 v2、事务级缓存失效、真实覆盖率、写入韧性、双向稀疏分页与 18 组专项回归验收）  
> **自动化测试状态**　npm test 通过 117 项，失败和跳过均为 0。四组独立检查分别通过 9、8、16、13 项。
> **用途**：供新对话或开发者快速接手，继续 v1.7.0 研发、打包交付或运维排查。

## 2026-12-27 多次恢复与离线同步

- server/scene-evidence.cjs 在场次 JSON 中存储 recoveryHistory，保留 lastRecovery 兼容字段。每次核实产生稳定的 recoveryId 和前序 previousRecoveryId。接收方从最近凭据回溯到本机记录的结束 ID 和时间，逐项核对场次、窗口、样本和鉴权。断链或目标不符时保持原状态。空库导入也保留有效凭据，可继续向浏览器转发。
- scripts/local-sync-userscript.js 按回执中的场次索引和 nonce 处理冲突。待核对的场次保留在 desktopOutbox 中，stamp 为 recovery-pending，常规上传仅查询数字时间戳。冲突触发一次场次复核，不重置通用同步游标。新证据可使待核对记录重新进入上传队列。单纯的标题更新和心跳不会触发反复重试。
- 手动迁移遇到恢复冲突时保留当前批次之前的进度。没有新增 SQLite 表或 IndexedDB 版本。更新补丁源后需要重新生成脚本。不要用停播区间伪造缺失的凭据。
- tests/recovery-history.test.cjs 覆盖连续三次恢复、重复及乱序快照、无效中间凭据、单凭据兼容、反向转发、冲突隔离与过期回执。

---

## 1. 关键路径与环境边界（接手必读）

| 用途 | 绝对路径 | 说明 |
|---|---|---|
| **v1.6.7 主开发工作目录（唯一可写代码库）** | `%USERPROFILE%\.gemini\antigravity\scratch\BilibiliLiveToolbox-v1.6.7` | 所有 v1.6.7 代码改动、测试与构建都在此目录完成 |
| **v1.6.6 冻结基线目录（只读对照）** | `%USERPROFILE%\.gemini\antigravity\scratch\BilibiliLiveToolbox-v1.6.6` | 保留未修改的 v1.6.6 源码与产物作为对照基线 |
| **v1.6.7 定稿设计文档** | `%USERPROFILE%\Documents\Codex\2026-12-26\new-chat-10\BilibiliLiveToolbox-v1.6.7-Design-Review.md` | 7 章节设计基线与 18 组验收清单 |
| **用户当前实际安装运行目录** | `<INSTALL_DIR>\BilibiliLiveToolbox` | 运行中的 v1.6.6 程序（本轮未替换） |
| **用户真实数据目录（独立于程序目录）** | `%LOCALAPPDATA%\BilibiliLiveToolbox` | 含真实 `archive.sqlite`（~2.91 GB，218 万+弹幕）、`account.enc`、`sync-token`、`backups\`（严禁未授权直接修改） |
| **旧版历史参考目录（严禁修改）** | `%USERPROFILE%\Documents\ChatGPT\乱七八槽小玩意\BilibiliLiveToolbox-v1.6.x` | 只读参考，绝不要往里面写任何文件 |

### 安全操作红线
1. **绝不直接修改** `%LOCALAPPDATA%\BilibiliLiveToolbox` 下的真实数据库、登录凭据或 Windows 开机自启注册表（除非用户明确要求修复真实数据，且操作前必须在 `backups\` 目录先写完整可回滚备份）。
2. 所有实机二进制冒烟测试与压测必须使用 `%TEMP%` 隔离临时目录 + 非默认 `TOOLBOX_PORT`（如 `18880~18889`），测试结束在 `finally` 中杀进程并清理临时目录。
3. **宿主机 Shell 为 Windows PowerShell 5.1**：不要使用 `&&` / `||` 连接命令（改用 `;` 并检查 `$LASTEXITCODE`）。

### 本机工具链现状
- **已安装**：`Node.js v26.14.0`、`npm 11.21.3`（`C:\Program Files\nodejs\`）。可直接运行 `npm test`、生成脚本猫脚本、以及 `npm run build:sidecar` 编译 Node SEA 单文件后端 `toolbox-server.exe`（~100.5 MB）。
- **未安装**：`cargo`、`rustc`、`makensis`（NSIS）。因此如无 Rust 托盘/窗口外壳改动，直接复用 `outputs\v1.6.6-runtime\` 中已编译好的 v1.6.6 `bilibili-live-toolbox.exe` 与 `WebView2Loader.dll`，只需重编并替换 `toolbox-server.exe` 与 `.user.js`。

---

## 2. 系统架构与双端数据流

本项目是一个 **Windows 桌面端 + 浏览器脚本猫（ScriptCat）双向联动** 的 B 站直播多房间弹幕/礼物/大航海/SC 实时采集、统计与复盘工具。

```text
┌──────────────────────────────────┐       HTTP + WS (127.0.0.1:18765)       ┌───────────────────────────────┐
│  Edge 浏览器 + ScriptCat 油猴脚本  │ ◀────────────────────────────────────▶ │  桌面端 Tauri 外壳 (Rust)       │
│  bilibili-live-toolbox.user.js   │   /api/sync/* (X-Toolbox-Token)        │  bilibili-live-toolbox.exe    │
│  - IndexedDB (v3: scenes/chats/  │                                        │  - 系统托盘 / 开机静默自启      │
│    records/outbox/tombstones)    │                                        │  - 拉起并守护本地后端进程       │
│  - LocalSyncModule 双向增量同步   │                                        └──────────────┬────────────────┘
│  - 自动点赞/表情增强/页内浮窗     │                                                       │ spawns
└──────────────────────────────────┘                                                       ▼
                                                                            ┌───────────────────────────────┐
                                                                            │  Node SEA 本地服务             │
                                                                            │  toolbox-server.exe           │
                                                                            │  - Web UI (内嵌 web/* 静态资源)│
                                                                            │  - RoomManager 多房间后台采集  │
                                                                            │  - SQLite WAL (archive.sqlite)│
                                                                            │  - 可选局域网只读面板 (port+1) │
                                                                            └───────────────────────────────┘
```

### 核心数据链路
1. **桌面端后台采集（`server/collector.cjs`）**：
   - `RoomManager` 每 6 秒调用 B 站批量接口 `get_status_info_by_uids`（按 50 UID 分片）检测已启用房间开播状态；必要时单房间兜底 `room_init`。
   - 开播后 `RoomWorker` 直连 B 站弹幕 WSS（`protover=3` Brotli/Deflate 解包），内置 20 秒业务心跳 + WS Ping、38 秒业务静默断连、休眠唤醒/时钟跳变检测、500ms 起步指数退避与节点轮换。
   - 每秒批量落盘至 SQLite（单次最多 150 条），并经 `/api/ws` 通知前端刷新。
2. **脚本猫双向联动（`scripts/local-sync-userscript.js`）**：
   - 浏览器页内通过 WebSocket Proxy + DOM 监听采集弹幕/礼物/大航海/SC，写入 IndexedDB 事务的同时进入 `outbox`；通过 `GM_xmlhttpRequest` 与 `127.0.0.1:18765/api/sync/{status,push,pull}` 双向同步场次、弹幕、礼物记录、配置项、专属分词表与删除墓碑。
   - 桌面端与脚本端数据在 `server/db.cjs` 统一去重合并（包括 `dmid`↔`local` 弹幕合并、双端表情弹幕合并、大航海三协议合并、礼物 `dom`↔`ws` 与 `COMBO_SEND` 去重）。
3. **严格安全与权限隔离（`server/main.cjs`）**：
   - 静态资源采用严格 CSP（`default-src 'none'; script-src 'self'; style-src 'self'`），**禁止在 `web/index.html` 写内联 `<script>` 或内联 `style="..."`**。
   - 本机（loopback）自动注入 `sync-token` 拥有完整读写/删除/账号/自启权限；局域网端口（`port + 1`）为只读面板，强制校验 Token 且拒绝删除/账号/自启/网络修改。
   - 仅本机 `/api/sync/*` 在携带有效 `X-Toolbox-Token`（或 `OPTIONS` 预检）时放行 `Origin: null`（兼容 ScriptCat 沙箱）。

---

## 3. 目录与模块职责地图

### 3.1 服务端 `server/`
| 文件 | 职责 |
|---|---|
| `server/main.cjs` | HTTP/WebSocket 服务器入口、静态资源路由（支持 SEA 内嵌读取）、Token/CORS/LAN 权限校验、带房间/场次范围的 WS 广播、`/api/sync/*` v2 协议与 `/api/diagnostics/scenes` 只读诊断接口 |
| `server/scene-evidence.cjs` | 桌面端与脚本猫共用的场次证据模型与事件接收时间配对模块：`deriveSceneState`、`validateRecoveryProof`、`validateAndMergeScene`、`mergeReceivedPair` |
| `server/diagnostics.cjs` | 只读归档异常诊断模块 `inspectArchive` 与四档越界分级 `overshootBucket`（不修改任何数据） |
| `server/db.cjs` | SQLite (`node:sqlite` `DatabaseSync`) 封装 `Archive`：表初始化、幂等 `v167-migration`、三态 `upsert`（`changed/same/rejected`）与全量受影响场次追踪、`scene_data_versions` 与 `scene_events`、`writeSceneCacheIfCurrent` 条件回写、带稳定水位的 `pull(since, { tables: 'scenes', watermark })` |
| `server/schema.sql` | 全部表结构、索引、WAL 与 32 MB 内存页缓存配置（v1.6.7 新增 `scene_events`、`scene_data_versions`、`scene_cache.cacheVer/dataRev`） |
| `server/query.cjs` | `Queries` 查询引擎：双向空页游标分页 `page()`/`timeline()`、真实覆盖率 `coverage()`、精确 `300,001` 截断探测 `ranks()`、跨场次快照校验与条件缓存回写 `stats()`、流式 CSV 导出 `export()` |
| `server/collector.cjs` | `RoomManager` 批量轮询 + `RoomWorker` WSS 弹幕采集、20s/38s 心跳保活、休眠唤醒检测、`VERIFYING`/`INTERRUPTED` 运行时状态、60 秒 + WS 多样本恢复验证、指数退避与 JSONL 备用落盘/恢复重放 |
| `server/bilibili.cjs` | B 站 API 客户端：WBI 签名、DPAPI/AES-GCM 加密 Cookie 凭据库 `Vault`、扫码登录、房间/批量状态/弹幕节点/礼物配置/表情/大航海查询 |
| `server/guards.cjs` | 双端共用的大航海去重合并逻辑（v1.6.7 增加 `(receivedAt, receivedSource)` 成对保留） |
| `server/deletions.cjs` | 删除计划、原子 JSON 备份与墓碑同步（v1.6.7 整场/整房删除级联清理 `scene_events`，推断结束时间不扩大删除范围） |
| `server/original-events.cjs` | 礼物、大航海、SC、`COMBO_SEND`、`SEND_GIFT_V2`（内置零依赖 Protobuf 解码器）事件解析与礼物目录同名异价防护 |
| `server/guards.cjs` | 大航海三事件（`GUARD_BUY` / `USER_TOAST_MSG` / `USER_TOAST_MSG_V2`）与 DOM 兜底的跨命令合并算法（同时被打包注入脚本猫） |
| `server/deletions.cjs` | 单条/单场/整房/分类删除的预览计划 `plan`、JSON 备份 `backup`、原子物理删除与墓碑生成 `apply`、重放拦截 `deleted` |
| `server/emojis.cjs` | 表情 ID/名称归一化、`upower_` 前缀清理、`image:` 优先键提取与规范化 |
| `server/words.cjs` | 中文 `Intl.Segmenter` 分词、直播梗词库、全局自定义保留词/忽略词匹配、拼音 A-Z 分组排序 |
| `server/autostart.cjs` | Windows `HKCU\...\Run` 开机自启读写、60 秒 TTL 并发合并缓存、路径自愈 |
| `server/original-config.cjs` | 脚本猫 16 项同步配置的 Schema 定义（类型、上下界、默认值） |

### 3.2 前端 Web UI `web/`
| 文件 | 职责 |
|---|---|
| `web/index.html` | 单页应用骨架（5 个主视图：实时监控、历史复盘、专属分词表、表情预览、联动设置；含 `#sidebar-resizer`、大航海图例、全部玻璃态 `<dialog>`） |
| `web/style.css` | 全局深/浅双主题玻璃拟态样式、定制胶囊开关、暗色 `<select>`、大航海弹幕分色高亮（`.row.comment.guard-1/2/3`）、可横向拉伸侧边栏与 `@container main` 容器自适应 |
| `web/original-tiers.css` | 礼物分档、大航海卡片、SC 6 档、荣耀等级、粉丝勋章官方配色体系 |
| `web/app.mjs` | 前端全部状态管理、API/WS 通信、虚拟增量 Feed 渲染、`rowCard()`、侧边栏横向拖拽与折叠（`initSidebar`）、玻璃确认弹窗（`confirmDialog`）、历史复盘防打断节流（`historyViewingEnded`） |
| `web/words.mjs` | 前端词库编辑器使用的词条归一化与首字母拼音分组 |
| `web/loading.html` | 桌面端启动过渡页（支持深/浅色系统自适应） |

### 3.3 脚本猫与构建脚本 `scripts/`
| 文件 | 职责 |
|---|---|
| `original-v1.5.3.user.js` | 油猴脚本上游基线源码（**只读输入**） |
| `scripts/local-sync-userscript.js` | 注入脚本猫的 `LocalSyncModule`（IndexedDB v3 升级、outbox、tombstones、8s 硬超时+`abort()`、`syncEpoch` 抢占、立即重连、弹幕 `rememberDanmu/matchDanmu`） |
| `scripts/patch-userscript.cjs` | **唯一脚本生成入口**：把 `original-v1.5.3.user.js` + `local-sync-userscript.js` + `guards.cjs` + 全部 v1.6.x 补丁合成为 `bilibili-live-toolbox.user.js` |
| `bilibili-live-toolbox.user.js` | 生成产物（**禁止直接手改！必须改完 `scripts/` 后重新生成**） |
| `scripts/build-sidecar.cjs` | 用 esbuild 打包服务端 + 注入 `web/*` 与 `schema.sql` 为 Node SEA blob + `postject` 写入 `src-tauri\binaries\toolbox-server-x86_64-pc-windows-msvc.exe` |
| `scripts/installer.nsi` | NSIS 安装/卸载脚本（卸载时清理注册表自启项） |

### 3.4 桌面端外壳 `src-tauri/` 与测试 `tests/`
- `src-tauri/src/main.rs`：Tauri 2.13 Rust 托盘/单实例唤醒/静默自启/子进程守护（本机无 Rust 工具链，未改动）。
- `tests/`：共 10 个测试文件（`backend`, `bridge`, `ui161`, `v161` ~ `v166`），覆盖 **81 项**自动化测试。

---

## 4. SQLite 数据库核心表与索引设计

数据库文件位于 `%LOCALAPPDATA%\BilibiliLiveToolbox\archive.sqlite`（`WAL` 模式，`synchronous=NORMAL`，`busy_timeout=5000`，`cache_size=-32768`（32 MB），`temp_store=MEMORY`）。

### 核心业务表
- **`scenes`**：直播场次（PK `id = "{room}:{startedAt}"`，含 `startedAt`、`lastLiveAt`、`endedAt`、`revision`、`payload` JSON（含 `titleHistory`、`coverage` 时段数组））
- **`chats`**：弹幕（PK `key = "{room}:dmid:{id}"` 或 `"{room}:local:{uuid}"`，含 `room, sceneId, time, uid, user, text, guardLevel, payload`）
- **`records`**：营收记录（PK `key = "{room}|{kind}|{eventId}"`，`kind ∈ {gift, guard, sc}`，含 `price, guardLevel, payload`）
- **`scene_cache`**：已结束场次的持久化统计与榜单快照表（PK `cacheKey = JSON([room, sceneId, window])`，校验 `dictHash` 与 `sceneRev`，任何写入/删除自动按 `(room, sceneId)` 精准失效）
- **`deletions` & `deletion_keys`**：删除墓碑与精确键分页（最多 300 键/页），支持双端同步彻底擦除并阻断旧数据重放
- **`chat_aliases` & `guard_aliases`**：本地键→正式键、大航海多包合并映射表
- **`monitored_rooms`、`room_aliases`、`anchor_history`、`anchor_uid_history`、`settings`、`custom_dict`、`metadata`**

### 性能关键索引（v1.6.6 新增优化）
- `chats_stats_idx(room, sceneId, guardLevel, uid, user, time)` —— 单房间/单场 KPI 覆盖索引
- `chats_uid_time(uid, time, key)` & `records_uid_time(uid, time, key)` —— 跨房间个人时间轴毫秒级索引
- `chats_time_key(time, key)` & `records_time_key(time, key)` —— 全局时间分页与 10 分钟趋势索引
- `records_stats_idx(room, sceneId, kind, price, time)` —— 营收统计覆盖索引

### 已内置的幂等启动迁移（`metadata` 标记）
- `chat-dedup-161`：历史 `:local:` 与 `:dmid:` 弹幕合并
- `guard-dedup-164`：历史大航海三事件合并重放
- `chat-emote-dedup-166`：历史 `upower_` 前缀清理与双端纯表情弹幕去重
- `gift-dom-dedup-166`：历史自送礼 `source='dom'` 兜底重复礼物清理

---

## 5. HTTP & WebSocket API 一览

所有 `/api/*`（除 `/api/health`）均需校验请求头 `X-Toolbox-Token`：

- **基础与实时推送**：`GET /api/health`、`POST /api/ws-ticket`、`WS /api/ws?ticket=...`、`GET /api/bootstrap`
- **房间与监测**：`GET /api/rooms`、`POST /api/rooms`（添加/启用/停用/移除监测房间）、`DELETE /api/anchor-history`
- **查询与导出**：`GET /api/scenes`、`GET /api/stats`（支持 `summary=1` 轻量模式）、`GET /api/chats`、`GET /api/records`、`GET /api/timeline`、`GET /api/export`（流式 CSV）、`GET /api/emotes`
- **脚本猫同步**：`GET /api/sync/status`（返回 `protocolVersion: 2`、`sceneRevision`、`capabilities`）、`GET /api/sync/pull?since=N`（支持 `tables=scenes&watermark=W` 稳定水位场次分页）、`POST /api/sync/push`（返回兼容 `counts` + `changedCounts` / `sameCounts` / `rejected` / `diagnostics`）
- **只读异常诊断**：`GET /api/diagnostics/scenes`（返回未结束、重叠、覆盖/直播/事件越界四档分桶、未归场分类与孤儿场次清单，不修改库）
- **历史删除与备份（仅本机）**：`POST /api/history/delete/preview`、`POST /api/history/delete/confirm`、`GET /api/history/backup?file=...`
- **账号/网络/自启（仅本机修改）**：`GET/POST/DELETE /api/account*`（扫码/Cookie/退出）、`GET/POST /api/network`（局域网开关）、`GET/POST /api/autostart`（支持 `fresh=1`）

---

## 6. v1.6.7 已完成改动总览（数据可靠性与双端一致性）

1. **按证据合并的场次模型（`server/scene-evidence.cjs` + 双端嵌入）**：
   - 持久状态 `LIVE / ENDED / INFERRED_ENDED / UNKNOWN` 由 `endEvidenceAt >= lastLiveAt`、`inferredAt >= lastLiveAt` 严格推导；`endedAt` 仅在 `ENDED` 时非零，恢复后清零，解决断流 >10 分钟 `endedAt` 锁死及离线旧心跳误复活 `INFERRED_ENDED` 的反例。
   - 桌面端 `RoomWorker` 与脚本猫统一实现 `VERIFYING`（同房间、同开播时间、无更新场次、跨 ≥60 秒 + 同条活跃连接真实 `op=8` `code === 0` 鉴权与 `≤38s` 有效业务帧、遇休眠/跳时 `>45s` 或 `PREPARING` 自动重置核实）；数据库层在同事务无状态核验恢复凭据（精确匹配 `targetEndAt`/`targetEndId` 且验证窗严格晚于下播时间）、未来时钟偏移（120 秒容差）、更新场次约束与删除墓碑。
   - 场次持久记录单调合并的 `offlineIntervals`（支持单场多次断流恢复），脚本猫后续轮询与桌面端 `scope()` / 新建场次补归统一排除停播区间，防止等候弹幕在恢复后后续轮询或任意同步顺序下被误归回原场。
   - 脚本猫与桌面端严格区分直接观测下播（`PREPARING` / 在播切停播）与推断下播（重开页/断网重置/新场补关），`finishCoverage` 不伪造直播心跳或下播证据；同段停播轮询不重复刷新 `inferredAt`。
2. **双端同步协议 v2 与事件时间语义**：
   - IndexedDB 升级至 v5 新增 `desktopSyncMeta`；`LocalSyncModule.pullScenes` 在单事务内应用远程场次页、校验墓碑并提交页游标，不回传 `outbox`；保留旧脚本 `counts` 与旧桌面降级兼容。
   - 双端为新事件成对记录 `(receivedAt, receivedSource)`，去重/替换（含 DOM↔WS 礼物、连击替换、大航海订单晋升）保留最早有效对且不污染业务 `source`；新增桌面只增审计表 `scene_events` 并接入删除级联。
3. **精准缓存失效、真实覆盖率、写入韧性与分页/刷新**：
   - `upsert` 返回 `changed / same / rejected` 及全量受影响 `sceneIds` 集合（含迁移源/目标场次、未归场桶、别名与连击替换删除行）；`scene_data_versions` 每批每场最多递增 1 次；`scene_cache` 增加 `cacheVer=2` 与 `dataRev` 并支持事务内条件回写（`writeSceneCacheIfCurrent`），历史场次取消 10 秒旧缓存复用。
   - 覆盖率 `ratio` 改按真实未合并区间计算（10 分钟断档 45 秒精确 `92.5%`），界面折叠短间隙不改数值。
   - `RoomWorker` 写入/读回/替换异常均向上触发指数退避加抖动（防重试风暴）、内存队列上限与 JSONL 原子备用落盘/恢复重放（启动时备用文件暂时不可读仍保持积压待补写）、退出时隔离单房间及 `saveScene` 故障、备用失败显式告警、拒收独立隔离不重排。
   - 修复双向空页游标（`pagedFeed` 独立维护 `Earlier`/`Later` 游标与空页继续提示）；`ranks()` 探测第 `300,001` 条精准标注样本截断；前端 WS 按房间/场次范围过滤刷新并支持已结束历史页响应本场迟到数据。

## 6.1 v1.6.6 强化版已完成改动总览

1. **核心 Bug 修复**：
   - **礼物目录同名异价 10× 错价修复**：防止 B 站活动高价同名礼物（如 `id=34292` `1000` 金瓜子）覆盖常用 `粉丝团灯牌`（`id=31164` `100` 金瓜子），双端持久化 `giftId` 并保护 `giftCatalogByName`。
   - **脚本猫同步死锁与 `Origin: null` CORS 修复**：`GM_xmlhttpRequest` 增加 8s JS 硬超时 + `abort()`、`LiveArchive.open()` 增加 `onblocked` 与 5s 超时拒绝、重填 Token/「立即重连」`syncEpoch` 抢占、本地 `gmWatch` 回声防护、本机 `/api/sync/*` 放行 `Origin: null`。
   - **充电表情 `upower_` 泄漏与双端表情弹幕重复**：端到端剥离 `upower_(?=\[)`、`sameChatContent` 纯表情去重、`chat-emote-dedup-166` 老库迁移；脚本端个人时间轴弹窗改用 `renderDanmakuContent` 渲染 `room_*` / `upower_[...]` 表情图，并移除礼物面板 `UIDxxxx（补全）` 后缀。
   - **登录账号自送礼双记修复**：解决网页自送礼 DOM 抢先于 WS 1~2 秒触发导致的重复入库（脚本端 WS 在线延迟 2.5s + IndexedDB/SQLite 双向 10s `dom↔ws` 去重 + `gift-dom-dedup-166` 迁移）。
   - **跨天场次与时钟跳变污染修复**：双端禁止复活已结束（>10 分钟）或断档超 2 小时/存在更新场次的旧场次；修复 `scope()` 防止旧场次抢占新场次播后记录；并已备份并手动修复用户真实库中 2 场 12/5 异常场次（`1713546334` 覆盖率恢复 99.5%，`23336970` 恢复 96.9%）。
2. **UI 视觉统一与交互升级**：
   - 全表单/搜索框补齐 `autocomplete="off"`，消除 Chromium 白底自动补全气泡；用玻璃态 `#confirm-dialog` 替代全部原生 `confirm()`/`prompt()`；暗色 `<select option>` 与深色启动页 `loading.html`。
   - **左侧面板真正横向拉伸 + 折叠**：`#sidebar-resizer` 独立置于 `</aside>` 外消除溢出竖条，支持 `180px ~ 45vw`（最高 640px）自由左右拖动、双击重置 `256px`、`Ctrl+B` / 按钮一键收起并持久化，配合右侧 `@container main` 容器自适应。
   - **「联动设置」Bento 重构与大航海弹幕高亮**：顶部 3 卡自适应网格 + 全站粉蓝渐变胶囊开关；实时监控/历史复盘/个人时间轴统一支持大航海弹幕整框分色（舰长蓝/提督紫/总督红金）与图例。
3. **678 MB 实库性能大幅优化**（628,217 条弹幕隔离副本实测）：
   - 单场 9.5 万条弹幕二次打开（含重启）：`~1,385 ms` → **`0.53 ms`**（~2,600×）
   - 全部房间 62.8 万条热缓存切换：`~4,500+ ms`（每 900ms 重复卡顿）→ **`0.24 ms`**
   - 跨房间个人时间轴：`百毫秒~数秒` → **`1.43 ms`**
   - 房间列表刷新：`50.5 ms` → **`0.001 ms`**

---

## 7. 开发踩坑指南（防踩雷必看）

1. **脚本修改必须改源码补丁，不要手改生成文件**：
   - 改 `scripts/patch-userscript.cjs` 或 `scripts/local-sync-userscript.js` → 运行 `node scripts/patch-userscript.cjs original-v1.5.3.user.js` → 再拷贝到 `outputs\bilibili-live-toolbox-v1.6.6.user.js`。
2. **保留老测试文件的字符串正则契约**：
   - `tests/v163.test.cjs` 断言 `web/style.css` 存在单行格式 `.history-suggestions{position:fixed;z-index:200;max-height:280px;overflow:auto`；
   - `tests/v165.test.cjs` 断言 `web/index.html` 精确包含 `id="desktop-behavior" class="glass" hidden`；
   - `tests/bridge.test.cjs`、`v163.test.cjs`、`v166.test.cjs` 通过字符串替换 `LocalSyncModule` 返回值尾部 `notifyDeleted };` 注入测试钩子，**勿改动该 return 语句末尾锚点**；
   - `tests/v161.test.cjs` 会用同一 `Queries` 实例先查 `active=true` 再查 `active=false`，所以 `statsCache` 的 key 必须包含 `active` 状态且仅对大数据量（`>= 5000`）启用实时 TTL 节流。
3. **CSS 布局注意**：
   - `#sidebar-resizer` 必须放在 `</aside>` 外部，否则 `.sidebar` 的 `backdrop-filter` 会创建 `fixed` 包含块导致 3px 竖向溢出滚动条。
   - 严禁在 `web/index.html` 中写内联事件或内联样式（会被严格 CSP 拦截）。

---

## 8. 常用开发、测试与构建命令（PowerShell 5.1）

```powershell
# 1. 进入项目目录
Set-Location '%USERPROFILE%\.gemini\antigravity\scratch\BilibiliLiveToolbox-v1.6.7'

# 2. 修改脚本补丁后重新生成并语法检查脚本猫脚本
node scripts/patch-userscript.cjs original-v1.5.3.user.js
if ($LASTEXITCODE -ne 0) { throw 'patch failed' }
node --check bilibili-live-toolbox.user.js

# 3. 运行全套 117 项测试（81 项基线、28 项场次及边界测试、8 项恢复历史和队列测试）
npm test

# 4. 重新编译 Node SEA 后端（内嵌最新 server/* 和 web/*）
npm run build:sidecar
```

---

## 9. 后续版本规划（v1.7.0+ Backlog）

1. **v1.7.0 —— 千万级归档与存储/查询架构**：
   - 原库 `dbstat` 存储审计与冗余索引精简（如核验 `chats_room_text_time`）；
   - 独立只读查询子进程分离（避免大范围扫描阻塞采集事件循环）；
   - 自定义数据库目录与迁移（如迁至 E 盘）、在线 `VACUUM INTO` 自动备份/恢复/完整性校验；
   - 下播自动预计算与跨场次完整预聚合（保留完整词频/表情计数与用户身份集合）；实时流 `after` 游标增量拉取。
2. **v1.8.0 —— 可视化直播复盘**：
   - 基于 `scene_events` + 弹幕/营收分桶的全场时间轴、高能时刻定位、直播日历热力图。
3. **v1.9.0 —— 长期数据分析**：
   - 主播周/月/年报、观众档案（带 UID 可信度标注）、大航海趋势与多场对比。
