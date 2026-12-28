# v2.0.5 开发交接

- `web/app.mjs` 的全部记录由大航海和 SC 两个分类合并排序。旧版 highlights 只作回退，保留字段相同的独立交易。
- `server/viewer.cjs` 判断已结束场次与日期区间是否相交时排除结束于起点的场次。仍在直播的场次保留起点上的在线证据。
- `server/reports.cjs` 统一用扣除合并后停播区间的时间段计算时长和趋势。采集空档和明确停播分开处理。桶内有实际消费或发言记录时，前端仍展示该桶。
- 榜单画像保留精确截止时间。用户手动改日期时更新提示并取消旧查询，切房时重置起止日期、全部历史选项和返回上下文。
- 检查入口为 npm test、tests/audit、scripts/ui-regression.cjs 和 scripts/browser-check.cjs。后者可设置 TEST_PLAYWRIGHT=1，使用已安装的 Playwright 驱动 TEST_BROWSER 指定的 Edge。

## 代码入口

| 文件 | 职责 |
|---|---|
| server/main.cjs | 沿用 Token、Origin、LAN、Preview 检查，注册 GET 路由 |
| server/reader.cjs | live、interactive、background 三条通道，每个请求在 SQLite 只读事务中读取 |
| server/analysis-common.cjs | UID 和昵称估算、指标、分级大航海、金额舍入 |
| server/analysis-cache.cjs | 以房间数据版本、场次修订、词典、别名和缓存版本构造快照，按估算容量限制 LRU |
| server/reports.cjs | 周期边界、环比、双向重叠、内容分批和场次对比 |
| server/viewer.cjs | 观众汇总、联想、个人档案、标签和个人内容采样 |
| server/insights.cjs | 场次聚合、表情规范化、完整词频、存储审计 |
| web/app.mjs | 长期分析控制器、请求取消、通用 KPI、分布、排名、表格和画像组件 |
| web/style.css | 双主题、容器断点、复选卡片、胶囊进度条以及分析组件 |

## API 与兼容

以下接口均为已鉴权的只读 GET。请求参数错误返回 HTTP 400。时间以毫秒表示，比率为原始小数，分母为零时返回 null。表结构与同步协议不变。

- `/api/period?room=10201&period=month&date=2026-12-07&part=summary&comparison=natural&asOf=...`。周期支持 week、month、year。comparison 可取 natural、elapsed。默认 part=full，也可分别请求 summary、audience、content。`comparison=elapsed` 在活跃周期内同时将本期汇总、观众留存、内容榜及后台 `period-fill` 的有效截止时间对齐至 `effectiveTo = asOf`（`contentKey` 包含有效截止时间），消除跨分钟错位与同期虚增环比；前端由首次 `summary` 锁定 `asOf` 并回传校验。旧字段保留，新增 effectiveTo、previous、changes、retention、weekdays、hours、guardBreakdown 和四类榜单。
- `/api/compare?room=10201&id=…&id=…`。按场次 ID 去重，限制 2～12 场。真实采集覆盖率使用精确区间，未确认结束的场次时长保留 null。分钟峰值从开播时刻开始分桶。
- `/api/compare-rooms?rooms=10201,10202&period=month&date=2026-12-07`。房间规范化后须唯一。pairs 包含 count、jaccard、shareA、shareB。intersection 为全部选中房间的共同发言 UID 数。
- `/api/viewer-suggest?room=10201&q=70`。返回 items，最多 15 条，昵称可匹配曾用名。输入联想防抖 250 ms。
- `/api/viewer?room=10201&uid=701&scope=all`。scope 默认为 room。name 与 uid 互斥，精确昵称仅可查当前房间。people 逐项给出 contentSampled 和 contentSampleSize。个人内容按 time、key 倒序取最近 20,000 条。高光按时间倒序保留 30 条。基础指标、勋章、最高荣耀等级与足迹不受内容采样限制。

## 查询与缓存

1. live 保留给实时窗口和轻量统计。interactive 优先调度 viewer、viewer-suggest 和 period(summary)，同优先级先到先服务。已执行的同步 SQL 不抢占。
2. foreground 内容冷算最多 2,000 条，按场次检查约 120 ms 时间预算。超限返回 partial、coveredChats、pendingScenes。background 使用独立查询进程补算，按内容键去重。单个正在处理的场次可能超过时间预算。
3. 仅当已结束且所有实际弹幕时间均落在本期内，才复用完整 rollup-v1。边界场次按事件时间筛选。条件回写核对词典、缓存版本、场次和数据修订。前端在收到部分结果时轮询，切房或新查询取消旧结果。
4. 观众目录按整房失效。删除、补录、别名、词典、场次或数据修订发生变化后，下一次请求重建。内存 LRU 的 64 MiB 为估算权重，独立于 SQLite 页缓存和进程堆。
5. 标签阈值在 viewer.cjs 的 labels() 中。全勤至少 5 场，稳定至少 10 场且出勤 80%，深夜或表情标签至少 30 条、占比分别达到 50% 或 40%，高频互动至少 5 场且场均 30 条。大航海与 SC 以实际记录为准，跨房活跃要求 3 个发言房间。

## 复验顺序

使用独立工作副本，PowerShell 每步检查退出码。所有数据库均由测试生成。不要从正式安装目录执行。

1. 执行 `node scripts/patch-userscript.cjs original-v1.5.3.user.js` 和 `node --check bilibili-live-toolbox.user.js`。生成两次比对 SHA-256。版本取自 package.json。
2. 执行 `npm test`，再逐个执行 `node tests/audit/extra.cjs .`、`node tests/audit/multi.cjs .`、`node tests/audit/recovery.cjs .`、`node tests/audit/ws.cjs .`。
3. 在独立测试依赖目录安装 Playwright。将 NODE_PATH 指向其 node_modules，TEST_BROWSER 指向本地 Edge 或 Chromium，执行 `node scripts/ui-regression.cjs`。
4. 在新的临时目录中指定文件 synthetic-200.sqlite，先以该路径为参数运行 scripts/seed-v200.cjs，再以同一路径运行 scripts/benchmark-v200.cjs。仅在模拟库使用 --cold 清空目标房间的场次缓存。生成器在全新模拟库装载期间暂缓索引构建，结束时恢复原 DDL。
5. 使用 `node scripts/build-sidecar.cjs --preview`，分别带和不带 --desktop 执行 `node scripts/verify-preview.cjs src-tauri/binaries/BiliPreview.exe`。正式构建与隔离预览不能混用。

前端精修需保留历史 DOM ID、.history-suggestions 的单行契约、输入框 autocomplete、严格 CSP 和真实复选框键盘操作。保留 tests/views-next.test.cjs 的源码切片入口及已有行为断言。历史文档原样归档在 docs/v2.0.1-*.md、docs/v2.0.0-*.md 与 docs/v1.9.5-*.md。
