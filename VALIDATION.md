# Bilibili Live Toolbox v2.0.5 验收报告

2026-12-29 · Windows x64 · Node.js 26.14.0 · 隔离模拟数据

| 检查 | 实测 |
|---|---|
| npm test | 215/215 通过，0 跳过，原有 209 项和新增 6 项 |
| 独立审计 | extra 9、multi 13、recovery 8、ws 16，合计 46/46 |
| 截止时间与停播 | 午夜前后 1 毫秒及恰好午夜，重叠停播区间、同期进度截断均通过 |
| Edge 交互 | 24 组主题、宽度和页签，55 笔 SC 加 1 笔大航海从 50 条展开到 56 条，修改日期、返回定位、切房清空均通过 |
| 浏览器检查 | 单独启动无头 Edge 提前退出，改用 TEST_PLAYWRIGHT=1 驱动同一 Edge 后通过原检查，UI PASS 2.0.5 |
| 预览程序 | 三房 24 场与桌面迁移握手均通过 |
| 正式后端 | 隔离目录、随机端口下健康检查返回 ready=true 和 2.0.5，退出码 0。五份前端资源与 schema.sql 对应源码，表结构与 v1.9.5 一致 |
| 脚本猫 | 生成两次字节一致，语法通过 |

本次更新沿用已安装的原生外壳。以上为隔离验收结果，正式运行版本以更新后回环健康检查为准。

## 历史验收记录 · v2.0.4

2026-12-28 · Windows x64 · Node.js 26.14.0 · SQLite 3.54.1 · Rust 1.101.0 (x86_64-pc-windows-msvc)

## v2.0.4 升级与验证

基于 v2.0.3 完成 4 项分析交互升级（`docs/v2.0.3-*.md` 原样归档，`schema.sql` 与 v1.9.5 逐字节一致）：

1. **周期报告新增「日报」（`period=day`）**：支持 日报 / 周报 / 月报 / 年报 四档，日报趋势按北京时间 24 小时分桶并支持自然前一日与同期进度环比。
2. **折线图「显示数值」与「剔除未开播日/时段」双开关（均默认开启）**：
   - 折线图采用紧凑格式化 + SVG 描边防遮挡 + 峰值优先防碰撞算法，三线「营收对比」模式仅标注总营收主线，保持画面整洁。
   - 后端 `trend` 桶新增 `live` 标记（综合开播覆盖区间与归档记录），表格与折线图同步一键剔除未开播休息日/时段并提示隐藏数量。
3. **从周期报告榜单进入画像的无缝返回与时间联动**：点击发言榜 / 贡献榜观众自动带入当前报告起止时间，顶部显示「← 返回榜单」（一键切回周期报告并滚回原位置）与「切换为全部历史」。
4. **观众画像自定义时间范围与全量大航海/SC 记录**：`/api/viewer` 支持校验后的可选 `from` / `to` 毫秒参数，并取消 `guardHighlights` / `scHighlights` 的 30 条硬截断；前端默认展示前 50 条并提供「展开全部（共 N 条）」一键展开。

---

## v2.0.3 验收摘要（参考）

基于 3.06 GB 真实生产库上手体验反馈，完成 4 项修复与体验升级（`docs/v2.0.2-*.md` 原样归档，`schema.sql` 保持与 v1.9.5 逐字节一致）：

1. **直播采集中报告不丢失榜单、刷新提示去重**（`web/app.mjs`、`web/style.css`）：直播期间 `audience` / `content` 分块返回更新的 `version` 时继续渲染最新数据，并在报告顶部最多展示一条去重后的非阻断刷新条，消除底部双重复刷新按钮和榜单被清空的问题。
2. **「互动与营收趋势」补齐 SC 与「表格 / 折线图」切换**（`server/analysis-common.cjs`、`web/app.mjs`、`web/style.css`）：趋势数据新增 `scOrders`，表格补齐「SC 笔数」「SC 金额」两列；新增严格 CSP 兼容的零依赖交互式 SVG 折线图，支持「弹幕 / 总营收 / 大航海 / SC / 营收对比（总营收+大航海+SC 叠加）」5 种维度切换与悬停/点击明细读数。
3. **观众画像「常送礼物」合并同名重复项**（`server/viewer.cjs`）：按规范化礼物名称聚合，彻底合并桌面端 WS（含 `giftId`）、脚本猫 DOM（无 `giftId`）及同名称活动礼物的拆分条目（如「喜欢你」「粉丝团灯牌」「小花花」等）。
4. **观众画像「最近大航海与 SC」不再被大量 SC 挤掉大航海**（`server/viewer.cjs`、`web/app.mjs`）：后端独立保留 `guardHighlights`（最新 30 条）与 `scHighlights`（最新 30 条）并记录弹幕观测到的 `observedGuardLevel`；前端新增「全部 / 大航海 / SC」分类筛选，且当用户在归档外开通大航海但近期弹幕携带大航海标识时给出清晰提示。

---

## v2.0.2 验收摘要（参考）

基于已通过独立复验的 v2.0.1，本轮修复「同期进度（`comparison=elapsed`）」在活跃周期内本期未按 `asOf` 截断导致虚增环比的问题，并重新完成全量测试、原生 MSVC 编译、真实 WebView2 窗口实测与全套产物同步封装（历史 `docs/v2.0.1-*.md`、`docs/v2.0.0-*.md` 与 `docs/v1.9.5-*.md` 均原样归档；`schema.sql` 与 v1.9.5 逐字节一致；未触碰 E 盘运行中的 v1.9.5、真实 3.06 GB 数据库、凭据与自启注册表）：

1. **同期进度双期严格对齐修复**（`server/reports.cjs`、`server/reader.cjs`）：
   - `period()` 在活跃周期且 `comparison=elapsed` 时计算统一有效截止时间 `effectiveTo = now`（即 `asOf`），并将 `effectiveTo` 同步应用于本期 `stream()` / `windowData()`（汇总、趋势、效率、观众留存）、`content()`（热词/表情榜及 `contentKey`）以及后台预计算 `period-fill`（`reader.cjs` 显式透传 `result.asOf`）。
   - `windowData` 缓存键包含 `(room, from, to, cutoff, annual)`，确保不同截止时间及自然模式/同期模式互不串用缓存。
   - 新增 2 项回归测试：完全相同的双月发言（`23:57:25` 与 `23:58:20`）在 `23:58:00` 截断下验证本期=1、上期=1、环比 **0%**、内容榜 `coveredChats=1` 且不同截断时间 `contentKey` 独立；以及 `comparison=elapsed` 下后台 `period-fill` 严格排除截断时刻后的弹幕。
2. **自动化测试、审计与浏览器验收**：
   - `npm test`：**205 / 205** 通过（0 失败 / 0 跳过）。
   - 历史独立审计：**46 / 46** 通过（`extra 9` / `multi 13` / `recovery 8` / `ws 16`）。
   - 前端交互与布局：`browser-check.cjs` 通过（`UI PASS 2.0.2`）；Edge CDP 深浅主题 × 4 宽度（1440/940/680/420）× 3 子页签 **24 / 24** 零溢出且 **0 条 CSP/控制台错误**。
   - 脚本猫连续生成两次 SHA-256 完全一致，`node --check` 通过；全项目版本号统一为 `2.0.2`（NSIS `2.0.2.0`）。
3. **本机原生 MSVC Release 编译与真实 WebView2 窗口实测**：
   - Rust `cargo test --locked`：**10 / 10** 通过。
   - 正式后端 `toolbox-server.exe` 独立端口验证 `/api/health` 返回 `version: "2.0.2"`，精修前端与 `asOf`/`effectiveTo` 逻辑全部内嵌；预览后端 `BiliPreview.exe` 通过 `verify-preview.cjs` 普通及 `--desktop` 迁移握手模式。
   - 隔离原生 WebView2 窗口实测（`BiliLab.exe` + `BiliLabServer.exe` + `x64 WebView2Loader.dll`）：窗口正常启动并显示标题 `直播工具箱 · 隔离预览`，`SRV_ALIVE=True`、`CRASH_DUMPS=0`、`CLOSED_CLEAN=True`、`REMAINING_PROFILES=0`。

---

## v2.0.1 验收摘要（参考）

基于已通过独立审核的 v2.0.0 精修基线，本轮完成全部 3 项收尾修复并统一封装至 `v2.0.1`（历史 `docs/v2.0.0-*.md` 与 `docs/v1.9.5-*.md` 均原样归档；`schema.sql` 与 v1.9.5 逐字节一致；未触碰 E 盘运行中的 v1.9.5、真实 3.06 GB 数据库、凭据与自启注册表）：

1. **同期进度跨分钟统计快照一致性修复**（`server/reports.cjs`、`web/app.mjs`）：
   - `/api/period` 支持严格校验的可选 `asOf` 参数（拒绝空值、非整数、负数与明显未来时间戳，返回 HTTP 400）；未传 `asOf` 且 `comparison=elapsed` 时按分钟对齐并返回统一 `asOf`。
   - 前端 `generateReport()` 由首次 `summary` 确定统一 `asOf` 并透传给后续 `audience` 与 `content` 请求，同时校验 `version` 与 `asOf` 一致，彻底消除 `23:58:59.998` → `23:59:00.001` 跨分钟边界的统计口径错位。
2. **自动化回归与独立审计**：
   - `npm test`：**203 / 203** 通过（新增跨分钟 `asOf` 一致性回归测试、4 项非法 `asOf` 400 校验、以及前端 `generateReport` 透传 `asOf` 断言）。
   - 历史独立审计：**46 / 46** 通过（`extra 9` / `multi 13` / `recovery 8` / `ws 16`）。
   - 前端交互与布局：`browser-check.cjs` 通过（`UI PASS 2.0.1`）；Edge CDP 深浅主题 × 4 宽度（1440/940/680/420）× 3 子页签 **24 / 24** 零溢出且 **0 条 CSP/控制台错误**。
   - 脚本猫连续生成两次 SHA-256 完全一致（`B5F0BD48B7934BF07C83E9583009C32F722CF2588FADD7282BB410E6271CFDCD`），`node --check` 通过。
   - 全项目版本号（`package.json`、`package-lock.json`、`Cargo.toml`、`Cargo.lock`、`tauri.conf.json`、`installer.nsi`、`bilibili-live-toolbox.user.js`）统一为 `2.0.1`（NSIS `2.0.1.0`）。
3. **本机原生 MSVC Release 编译与真实 WebView2 窗口实测**：
   - Rust `cargo test --locked`：**10 / 10** 通过。
   - 正式后端 `toolbox-server.exe`（100,783,944 B）独立端口实测：`/api/health` 返回 `version: "2.0.1"`，精修 CSS 与 `asOf` 前端逻辑均已逐字节内嵌。
   - 预览后端 `BiliPreview.exe`（100,786,504 B）通过 `verify-preview.cjs` 普通模式及 `--desktop` 迁移握手模式（`prepare -> copy -> verify -> done -> TOOLBOX_READY`）。
   - **真实原生 WebView2 窗口实测**（`BiliLab.exe` + `BiliLabServer.exe` + `x64 WebView2Loader.dll` [160,880 B]，使用隔离预览模式避开运行中 E 盘 v1.9.5 的单实例锁）：窗口成功启动并显示标题 `直播工具箱 · 隔离预览`，后端存活，稳定运行期间 **`CRASH_DUMPS=0`**，关闭窗口正常退出（`CLOSED_CLEAN=True`），临时 WebView2 目录自动彻底清理（`REMAINING_PROFILES=0`）。
   - 正式桌面端 `bilibili-live-toolbox.exe` 的单实例切换 / 托盘驻留 / 托盘恢复路径已在 v1.9.5 同源壳上验证，待正式替换前退出 E 盘运行中的 v1.9.5 后即可一并完成切换验收。

---

## v2.0.0 基线验收摘要（参考）

本轮在独立 v2.0.0 副本、临时数据目录及模拟账号环境完成。原有 160 项与新增 38 项测试全数通过，另有 46 项独立审计通过。未读取正式归档、登录凭据或生产备份，未替换正式安装，未修改 Windows 自启。预览程序未签名，桌面外壳验收覆盖 Rust 模块与编译检查，未在正式 WebView2 窗口或真实直播环境下验收。

| 项目 | 最终结果 | 记录文件，位于 validation/v200 |
|---|---|---|
| npm test | 198/198，失败 0、取消 0、跳过 0，18.64 秒 | full.log |
| 独立审计 | extra 9、multi 13、recovery 8、ws 16，失败 0 | audit-*.log |
| 浏览器 | 原有复盘与报告流程、响应乱序、键盘联想、跨房足迹、榜单跳转、矩阵、排序、侧栏测试通过 | ui-extended.log |
| 布局 | 深浅主题 × 1440、940、680、420 像素 × 三个子页签，共 24 组，检查页面溢出和画像输入控件碰撞 | ui-extended.log |
| 版本与归档 | 项目版本统一 2.0.0。NSIS 文件版本 2.0.0.0。三份历史文档和 schema.sql 与 v1.9.5 字节一致 | version.json |
| Rust | launch 4 项、startup 6 项通过。31 秒进度延迟握手通过，标准和 isolated-preview 两种 cargo check 均完成，有未使用代码等警告 | rust.log |
| Windows SEA | 标准后端、隔离预览、冻结核验工具构建完成。标准单房预览与桌面模拟握手均通过。额外三房预览的共同 UID 为 3，UID 701 参与 24 场 | build-*.log、preview*.log |
| 无窗口后端 | 首次健康响应 274 ms，46.205 秒未读取标准输出期间，两房间各完成 5 次模拟写入。重启健康响应 263 ms，计数保持一致，握手和退出均通过 | no-window.log |

原有测试目录逐文件比对，只有 v167.test.cjs 的版本常量及 views-next.test.cjs 的模拟 DOM、共享组件和追加断言有变化。原视图断言逐条保留。四个审计脚本与基线逐字节相同。新增 tests/v200.test.cjs 检查了 50,000 条单人弹幕的全量统计、最近 20,000 条采样、延迟补录、删除、词典、别名失效、跨周分摊、跨房交集与后台冷算等场景。

脚本猫由 scripts/patch-userscript.cjs 基于 original-v1.5.3.user.js 重新生成。连续两次生成的 SHA-256 均为 `98b7acb55b50b743dfc3e5b144c7d4dd5fe0be6d2ef0d252382f0bacc93c8007`，node --check 通过。

## 模拟规模与执行计划

模拟库生成后 1,786,839,040 字节，共 93 场、2,294,148 条弹幕和 44,048 笔消费。最大房间有 1,324,653 条弹幕、12,955 个已知 UID，分布在 19 场。测试匹配目标记录规模，模拟消息体大小及文本重复率与真实库不同。

- 月报范围查询使用 chats_room_time。覆盖整个房间时使用 chats_stats_idx 避免读取大字段。
- 观众目录按 UID 和昵称分组，通过 chats_stats_idx 覆盖索引和临时 B 树汇总。按房间整体重建。最终测得 673.06 ms，首次实现 5,203.41 ms。两次为独立单轮观察。
- 房间内 UID 查询使用 chats_room_uid_time，跨房消费使用 records_uid_time。内容冷算探测使用 chats_room_scene_time 覆盖索引。
- 完整执行计划与测试数据见 benchmark.json、seed.log。未增加持久索引或更改 schema.sql。

## 最终单轮耗时

| 操作 | 毫秒 |
|---|---:|
| 月报核心指标，含首次子进程启动 | 1,764.90 |
| 年报核心指标 | 1,206.03 |
| 同年报再次查询 | 0.68 |
| 首次观众汇总与留存 | 673.06 |
| 内容榜首次返回，19 场待处理 | 52.86 |
| 后台补算期间的昵称联想，目录已建 | 3.17 |
| 后台补算期间的跨房 UID 画像 | 32.95 |
| 实时摘要，含 live 通道启动 | 177.84 |
| 后台补算期间的月报再次查询 | 0.79 |
| 五场对比 | 383.37 |
| 八房同周期对比 | 1,244.85 |
| 从首次部分结果到轮询确认完成，含并行查询和核对 | 6,524.65 |
| 内容榜完成后再次查询 | 125.99 |

本轮通过 --cold 在独立模拟库清空目标房间场次缓存，没有清空操作系统页缓存。计时使用 reader.run，含 IPC，不含页面绘制。首次部分返回后后台完成全部 1,324,653 条统计，核对了总数、表情榜首计数和热查询词榜一致性。上述数据为单次测量，不代表冷磁盘、P95 或真实数据库耗时。

## 交付范围

源码包保留服务器、Web、Tauri 源码、脚本猫生成链、测试、文档和本轮验收记录。省略 node_modules、编译缓存、模拟数据库和生成的二进制。隔离预览包内的 BiliPreview.exe 默认生成单房 8 场，MultiRoom.cmd 以 --multi-room 参数生成三房 24 场。两种模式均使用系统临时目录。

## 独立审核、UI 精修与本机原生桌面构建（Antigravity）

在 GPT 交付的 v2.0.0 基线上完成了独立代码审计、前端视觉精修与本机 MSVC Release 编译：

- **后端缓存修复**（`server/reports.cjs`）：「同期进度（`comparison=elapsed`）」处于当前活跃周期时将对比终点对齐至分钟粒度，消除 `part=summary` 与 `part=audience` 连续请求间的毫秒级缓存未命中与 LRU 抖动。
- **前端 UI 视觉精修**（`web/app.mjs`、`web/style.css`）：
  - 长期分析顶部子页签改为分段毛玻璃胶囊栏；周期元数据栏升级为带左强调线的玻璃信息条与场次胶囊。
  - 修复 `analysisKpis` 硬编码高亮第 3 张卡的问题，改为按语义高亮（周期报告高亮归档营收、留存高亮上期留存率、观众画像高亮消费总额、跨场合计高亮弹幕总计、存储审计高亮空间利用率）；环比变化升级为语义涨跌/新增胶囊，优化长时长字号避免折行。
  - 榜单 Top 1–3 升级为粉金/蓝靛/紫粉渐变徽章；24 小时活跃柱状图适配桌面端全列展示（`00`–`23` 完整无裁切）。
  - 跨房间共同观众矩阵支持按重叠占比动态着色的粉蓝热力单元格与对角线本房人数胶囊；对比表列最高值改为柔和高亮避免并列时边框过重。
  - 观众画像升级为渐变描边 Hero 卡、双色胶囊标签、并排「消费构成（含占比条）+ 大航海履历」、SC/大航海分类徽章及对齐的高光记录表。
  - 联动设置「存储审计」对象清单增加 `360px` 限高滚动容器，避免 60+ 项对象拉长整页。
- **复验与本机原生构建**：
  - `npm test` **198/198**、独立审计 **46/46**（`extra 9` / `multi 13` / `recovery 8` / `ws 16`）、`browser-check.cjs` 通过、Edge CDP 深浅双主题 × 4 宽度 × 3 页签 **24/24** 零溢出且 **0 条 CSP/控制台错误**。
  - 脚本猫连续生成两次 SHA-256 一致（`98b7acb55b50b743dfc3e5b144c7d4dd5fe0be6d2ef0d252382f0bacc93c8007`），`schema.sql` 与 v1.9.5 逐字节一致。
  - 本机 Rust `cargo test --locked` **10/10** 通过，`cargo build --release --locked --features tauri/custom-protocol` 编译成功（`bilibili-live-toolbox.exe` 9,756,672 B + `toolbox-server.exe` 100,783,432 B + `x64 WebView2Loader.dll` 160,880 B），独立端口验证 `version: 2.0.0` 与精修 CSS 全部内嵌，`BiliPreview.exe` 同步重编通过 `verify-preview.cjs`。
  - 正式运行中的 E 盘 v1.9.5 程序与真实 3.06 GB 数据库均未触碰。
