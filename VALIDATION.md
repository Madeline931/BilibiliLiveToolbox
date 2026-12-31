# Bilibili Live Toolbox v2.1.0 验收记录

## 监控墙和趋势跳转修复 · 2026-12-31

基于 main 的 3fb67bd。Windows x64、Node 26.14.0。隔离合成数据下，npm test 通过 248/248，四组审计合计 46/46。Edge 中 scripts/ui-v210.cjs 和 scripts/ui-regression.cjs 均通过，覆盖 12 次下载和 24 组布局。重新构建的 Windows 后端通过约 46 秒无界面运行、双房写入、退出和重启检查。

- 监控墙只有高能 22 时显示「在线—」「高能22」，两项已知且相等时保留去重。
- 词频趋势的任意文本跳转、弹幕历史分页与 CSV 使用相同的原文子串匹配。编辑搜索框后重新启用正常查询语法。tests/text-trend.test.cjs 覆盖昵称、UID、空格、引号、OR、分页、扫描和 FTS5。
- 合成库共 2,294,148 条弹幕，目标房间 19 场共 1,324,653 条。查询「测试弹幕29999 蓝莓派」的趋势耗时扫描约 504 ms、FTS5 约 300 ms，索引构建 37.8 秒。每场点击对应的查询均与趋势计数一致，两种引擎合计均命中相同的 38 个键。单次计时仅供参考。
- 本次未重跑 Rust 编译或真实直播间连线。以下为历史验收记录。

## 历史验收环境

2026-12-30，北京时间。Windows x64，Node v26.14.0，SQLite 3.54.1。实测 PowerShell 7.7，复跑示例使用兼容 5.1 的命令形式。仅在独立工作副本、临时合成库和回环地址验证。未接触安装程序目录或真实归档、账号和密钥，未部署。原始摘要和示例见 [validation/v210](validation/v210)。

## 发布前独立复检 · 2026-12-30

**最终结果为 245/245 Node，46/46 审计，10/10 Rust。** 这次在 v2.1.0 工作副本复检，修复后重建了两个 SEA 文件并刷新隔离桌面包。上次 230 项的报告保留在下方。新证据集中在 [validation/review](validation/review)。未使用正式安装、账号或生产库，未部署。

### 需求、实现和实测证据

下表中的日志相对 validation/review。公共入口为 server/main.cjs、server/reader.cjs、web/index.html 和 web/app.mjs。新增独立用例见 [tests/review.test.cjs](tests/review.test.cjs)，配合原 tests/v210*.test.cjs。真实 Edge 操作脚本为 scripts/ui-v210.cjs、edge-preview.cjs 和 ui-regression.cjs。

| 功能 | 实现和用户入口 | 检查与结论 |
| --- | --- | --- |
| 1 分钟指标 | collector、telemetry、replay、reports，/api/rooms、/api/replay、/api/period，分时曲线 | matrix-restore.log、node-final.log、webview.log。在线 123 和高能 22 分离，缺失分母为 null，50→53 计 3 赞，缺字段不补造桶。断连状态、PREPARING 后 flush、旧时间及短号冲突均有测试。 |
| 2 大事件 | telemetry → scene_events → replay，时间轴图钉和事件筛选 | matrix-restore.log、node-final.log、ws.log。PK 新旧开始包去重，重复结束包留一条，30 对 28 显示票数胜出和分差 2。天选、禁言每分钟 20 条上限、场次状态机通过。 |
| 3 监控墙 | /api/live-wall，live-window.wall 走 live 通道，wall-mode、wall-sort、wall-only | ui210.log、node-final.log。四个模拟房间排除停用和离线，开播时间与营收排序、卡片返回选中房间通过。60/300 秒速率为 1 和 0.2，金额 12.34。 |
| 4 三格式导出 | /api/period、compare、compare-rooms、viewer，web/export.mjs 和 export-report | ui210.log、edge.log。周期、多场、跨房、画像共 12 次下载。核对 JSON 范围、趋势、榜单与数值，Markdown 口径、金额或 UID，PNG 宽 1560。深色 [日报](validation/review/period.png) 目检 1 条、1 人、12.34 元，缺失为破折号。另存 compare.png、rooms.png、viewer.png、preview.png。 |
| 5 笔记与打轴 | annotations、deletions、replay，/api/scene-meta、scene-tags、bookmarks，notebook 和 cue-open | matrix-restore.log、ui210.log、node-final.log。跨连接持久化、增改删、越界、跨场拦截、合并停播段偏移、标签与关键字联筛、CSV 公式防护、字面文本显示、整场整房清理通过。 |
| 6 全文检索 | search、query、archive-jobs，/api/search-index、/api/chats，interactive 通道和独立构建进程 | large-final.log、http-load.log、matrix-restore.log、node-final.log。20 组固定真值分别在扫描、首次构建、重建后验证，含短词、布尔、排除、短语、UID、英文大小写、特殊字符、表情、牌子和空串。另测 5 组无效输入、正则超时后恢复、触发器增删改、部分索引以及备份恢复。旧查询使用 instr 实现字面子串，百分号和下划线无通配含义。 |
| 7 梗史 | trend、insights，/api/term-trend，interactive 读取与 background 补缓存，tab-trend | matrix-restore.log、ui210.log、edge.log。热缓存测试拦截原始 chats 查询。跨日两场各 1 次，千分比 1000，首现时间、4 种粒度、无结果、超过 5 项、Top 跳转与峰值回场验证通过。 |
| 8 备份与诊断 | storage、archive-tools、archive-jobs、diagnostics，/api/storage、/api/diagnostics/scenes，health、diagnose、index-info | matrix-restore.log、node-final.log、ui210.log。份数边界、容量超限、最新备份、手动与未注册文件、同名替换、路径越界、目录链接、发布前中断、演练和恢复中断通过。设置页显示告警、未归场和可用索引。 |

### 缺陷闭环

| 等级 | 修复前证据 | 修改文件和修复结果 |
| --- | --- | --- |
| 高 | red.log 中索引缺触发器、缺表和损坏 JSON | server/search.cjs、db.cjs 在可写启动时检查结构和进度。异常时事务解除同步，扫描保底，随后可重建。启动不扫描聊天全表。 |
| 高 | red.log 中链接目录写入成功 | server/archive-tools.cjs 在列举、选择、创建备份及发布时检查目录，拒绝将快照写入目录链接。原有自动备份身份复核继续生效。 |
| 高 | additional-red.log 中短号并入后指标为 10、2、空、空 | server/db.cjs 对同分钟字段按更新时间合并并保留非空值。复验为 30、2、17、40。 |
| 中 | red.log 中时间倒序覆盖及缺值产生快照，additional-red.log 中 PK 只给分差 | server/telemetry.cjs 跳过无效包和本地观测时间回退，双方票数有效且能识别本房时给出相对票数结果。 |
| 中 | ui-before.log、ui-cross.log、ui-tag-2026.log | web/app.mjs、server/reports.cjs 将完整周期标为 full，补回跨房 period，合并标签及文本过滤。修复后见 ui210.log。 |
| 低 | red.log 中全空格报错 | server/query.cjs 将空白高级关键词视为无关键词，结构化条件仍生效。 |

初次新测中 LAN DELETE 客户端未声明请求体长度，HTTP 解析器先返回 400。修正测试报文后，6 种写操作均验证缺失或错误 Token 为 401，外部及 null 来源、模拟 LAN 和只读 Preview 为 403。应用的来源、令牌和只读规则均未放宽。原始报文问题见 matrix.log。首次标签测试用了显示占位词，改用两场共有年份 2026 复现筛选覆盖并保留用户可见占位词匹配。无已知未解决的高严重性复现项。

### 真实测量和限制

- Windows 10.0.26200 x64，i5-12500H，Node 26.14.0，SQLite 3.54.1。此前的合成数据库已清理，本轮用复制到 TEMP 的 v2.0.5 生成器新建两份，修复前见 large.log，修复后见 [large-final.log](validation/review/large-final.log)。93 场、2,294,148 条弹幕、44,048 条营收记录。初始 1,786,839,040 字节。首次打开 6.58 ms，重开 1.50 ms，缓存已由前置摘要读取预热。核对 8 表既定逻辑摘要、场次事件、行数和金额，场次校验范围为端点、修订与覆盖等指定列。
- 5 万条时终止独立建索引子进程，两次重启后仍为 building。首段 0.89 秒，续建 38.19 秒，按原行数和两段耗时折合约 58,711 条/秒。184 批额外提交 1,840 条，失败 0，批写 P50/P95/最大值 23.16/75.35/103.36 ms。完成覆盖 2,295,988 条，FTS integrity-check 通过。数据库逻辑大小 2,148,823,040 字节，增量 361,984,000 字节含追加数据及新表，不含 WAL。
- 相同条件查询 38 个键且顺序相同。reader 扫描 4 次 P50/P95 为 824/984 ms，边建边扫 3 次为 845/850 ms，索引 20 次为 105/121 ms。脚本按排序数组下标 floor(n×p) 取值，小样本 P95 为最大值。仅适用于这条查询和本机合成数据。
- [HTTP 复验](validation/review/http-load.log) 在上述库临时副本使用随机回环端口。3 对查询扫描 831–974 ms，FTS 120–180 ms。3.12 秒内 RoomWorker.event 接收 270 条模拟 DANMU_MSG，主表和索引计数均为 270，队列、spill、拒收、丢弃、失败和退避均为 0。27 次健康请求 P50/P95/最大值 4.30/12.62/15.48 ms，事件循环延迟 P95/最大值 29.79/89.26 ms。未证明持续高负载下的尾延迟。
- [npm 最终日志](validation/review/node-final.log) 245/245，0 跳过，21.23 秒。extra、multi、recovery、ws 分别 9、13、8、16 项通过。Rust launch 4、startup 6 和 31 秒延迟握手通过，两个 offline cargo check 分别保留 1、25 条警告。旧 UI 回归通过 24 组布局，另测 420px 梗史。Preview 单房、三房和桌面握手验证，Edge 打开三房预览，Tauri WebView2 实窗验收。无窗口 sidecar 等待 46 秒后仍能握手和重启，健康响应 284/247 ms。
- [基线差异](validation/review/baseline.diff) 和 [清单](validation/review/manifest.json) 覆盖选定源码、配置、脚本与测试。复检前新增行见 before.json。27 个基线测试和辅助文件中 26 个字节一致，唯一差异为先前版本同步的 v167 中 11 个固定值。还原版本字符串后逐字一致。本轮未编辑旧测试。脚本猫重新生成两次，与运行前哈希一致，语法及版本断言通过。桌面包旧、新哈希分别在 preview-before.txt、preview-sha256.txt。
- 未实测真实账号、B 站线上载荷、脚本猫扩展、实体 LAN、物理断电、缺失 trigram 的第二套 SQLite、剪辑软件导入或签名安装升级。WSS 验收采用模拟帧，应用按接收时间记桶，不具备推断服务端全部乱序的能力。断电场景用子进程中断或故障注入近似。索引启动检查只覆盖结构和进度，不替代全库逐行审计。桌面包是未签名隔离调试预览。

### 新增复跑入口

按下文“隔离复跑”设置一个全新 TEMP、空数据目录及 NODE_PATH 后运行下列命令。大库路径须全新，旧版文件只复制到实验目录。运行 scripts/review-http.cjs 前先完成 review-large.cjs。日志只在 validation/review 留存，复跑请另选输出文件。

```powershell
node --test tests/review.test.cjs
Assert-LabExit
$source = '..\BilibiliLiveToolbox-v2.0.5'
$base = Join-Path $lab 'v205'
New-Item -ItemType Directory -Path "$base\scripts" -Force | Out-Null
Copy-Item "$source\server" "$base\server" -Recurse
Copy-Item "$source\package.json" "$base\package.json"
Copy-Item "$source\scripts\seed-v200.cjs" "$base\scripts\seed-v200.cjs"
$env:NODE_PATH = "$lab\node_modules;$pwd\node_modules"
$db = Join-Path $lab 'synthetic-200.sqlite'
node "$base\scripts\seed-v200.cjs" $db
Assert-LabExit
node scripts/review-large.cjs $db
Assert-LabExit
node scripts/review-http.cjs $db
Assert-LabExit
```

## 阶段结果

| 阶段 | Node 测试 | 额外检查 |
| --- | ---: | --- |
| A 采集、事件、备份和诊断 | 217/217 | 4 组审计、Edge、Preview、模拟压测通过。首次压测缺失输出目录，创建后复跑成功。 |
| B 墙、笔记和书签 | 218/218 | 4 组审计、Edge、Preview、模拟压测通过。冻结检查要求原八表摘要，扩展表改为单独核对。 |
| C 检索与梗史 | 220/220 | 4 组审计、Edge、Preview、模拟压测通过。修复分页切片依赖与定时器，第四个标签运行时登记 tab 角色。重跑时曾出现邻接端口 409 和 Windows 删除等待临时文件，独立复跑通过。 |
| D 报告、版本和预览 | 225/225 | 4 组审计、Edge、Preview、模拟压测通过。 |
| 二次复审后 | **230/230** | 0 失败、0 跳过，18.60 秒。extra 9、multi 13、recovery 8、ws 16，共 46 项全部通过。 |

保留旧版测试项目和断言。原 tests/v167.test.cjs 发行一致性断言的固定版本从 2.0.5 同步到 2.1.0。新增 tests/v210.test.cjs、v210-api.test.cjs、v210-recovery.test.cjs。覆盖计数区分、禁言限流、去重、尾桶、书签作用域、停播偏移、全场及整房级联、备份份数和容量保护、失败不轮转、旧库双开、迁移后索引、停建恢复与并发修改、短词和扫描降级、粉丝牌与表情、正则超时后的可用性、趋势缓存、速率、缺失分母、Markdown 和真实 HTTP 的 Token、模拟 LAN、Preview 限写。

复审修复了仅有快照待提交的关机路径、房号别名迁移、删除前备份附属表、索引覆盖数更新、CSV 搜索分页占用主线程、打轴 CSV 公式转义、时间桶点击后书签时间丢失，以及报告内容后台合并期间提前下载的问题。完整复测后再次检查了脚本、预览包和当前版本。

## 大库数据

由 scripts/seed-v200.cjs 生成 9 个房间、93 场、2,294,148 条弹幕和 44,048 条记录。大房间包含 1,324,653 条弹幕、12,955 名用户。运行间的系统负载不同，以下是实测样本，不能外推到真实历史库。

| 指标 | 实测 |
| --- | ---: |
| 月报 / 年报 / 热年报 | 1239.65 / 1197.38 / 0.56 ms |
| 观众汇总 / 五场对比 / 八房对比 | 616.94 / 328.33 / 978.34 ms |
| 内容首包 / 后台补齐至复核 / 热内容 | 17.19 / 6193.06 / 126.99 ms |
| 补齐期间联想 / 画像 / 实时请求 | 2.62 / 11.41 / 178.53 ms |
| 复审后索引覆盖 | 2,294,148 行，100% |
| 索引构建，独立阶段 D / 并行构建 Rust 时 | 36.34 / 54.12 秒 |
| 同一查询，阶段 D 扫描 / FTS5 | 974.34 / 124.50 ms |
| 同一查询，最终扫描 / FTS5 | 3332.74 / 129.51 ms |
| 进度回调间隔采样的元数据写事务最大耗时，D / 最终 | 3.93 / 10.32 ms |

检索词为“测试弹幕29999”，扫描和 FTS5 的 38 个主键与顺序完全一致。打开 Archive 并初始化 reader 的最终样本为 42.68 ms，不含 UI 和首次查询。最终建索引前主文件 1,809,911,808 字节，建后逻辑页大小总计 2,163,486,720 字节，口径不含独立 WAL 峰值。写事务耗时是采样代理值，未测真实 WSS 端到端延迟。详见 [基准](validation/v210/benchmark.json)、[索引 D](validation/v210/index-D.log)、[最终索引](validation/v210/index.log)。

## Windows 入口与产物

- Edge 原回归覆盖两种主题、四档宽度、三个原标签的 24 种布局。browser-check、ui-v210 通过，实际下载周期、对比、画像各三种文件并验证版本、口径文本、PNG 尺寸。实测 420px 趋势跳转、CSP、监控墙模拟卡片、诊断、建索引、标签、打轴与书签。
- BiliPreview.exe 经单房、三房 24 场与 --desktop 模式验证。首次 Edge 预览尝试在内容分块未补齐时点击，修复为等待完整报告再导出。复验只读状态、看过曲线、榜单跳转及 [1560 × 3176 演示长图](validation/v210/preview.png)。
- Rust launch 4、startup 6 通过。慢握手注入 31 秒通过。正式与 isolated-preview 的离线 cargo check 通过，分别有 1 和 25 条未使用代码相关警告。隔离调试构建在实际 Tauri WebView2 窗口通过只读、回放、在线曲线、周期、UID 701 画像测试。dist/BiliPreview-v2.1.0 为对应调试包，未签名。
- 正式 SEA 后端仅通过临时副本执行。无界面约 46 秒、两个房间五次写入、迁移握手、退出、再次启动并复核通过。首次和重启健康响应分别约 313 和 247 ms。
- 脚本猫脚本按 package.json 生成两次，SHA-256 一致且 node --check 通过。C3A8837EF895BB4162534A00144C4F9841255DA31BEF6A25B9DB99517394F604。
- 未在真实 B 站直播间、登录账号、实体局域网设备或脚本猫浏览器扩展中联调。未导入实际剪辑软件、未安装升级正式桌面壳、未修改系统自启、未签名。SQLite 不支持 trigram 的分支通过能力探测与停用回退逻辑覆盖，本机没有第二种缺少该模块的引擎。

## 隔离复跑

从工作副本根目录打开新的 PowerShell。预先准备 Node 26、Edge、Playwright 和 Rust 离线依赖。前端与侧车运行前保证没有指向已有资料的环境变量。以下目录必须全新，保留默认关闭的真实账号和自启。

```powershell
$ErrorActionPreference = 'Stop'
$lab = Join-Path $env:TEMP ('blt210-' + [guid]::NewGuid())
New-Item -ItemType Directory $lab | Out-Null
$env:TEMP = $env:TMP = $lab
$env:LOCALAPPDATA = $env:APPDATA = $lab
$env:TOOLBOX_DATA_DIR = Join-Path $lab 'empty'
$env:TOOLBOX_APP_EXE = ''
$env:TOOLBOX_PORT = '0'
$env:TEST_BROWSER = 'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'
$env:TEST_PLAYWRIGHT = '1'
$env:CARGO_TARGET_DIR = Join-Path $lab 'cargo-target'
function Assert-LabExit { if ($LASTEXITCODE -ne 0) { throw "失败，退出码 $LASTEXITCODE" } }
npm.cmd install --prefix $lab --ignore-scripts --no-audit --no-fund playwright
Assert-LabExit
$env:NODE_PATH = Join-Path $lab 'node_modules'
node scripts/patch-userscript.cjs original-v1.5.3.user.js
Assert-LabExit
node --check bilibili-live-toolbox.user.js
Assert-LabExit
npm.cmd test
Assert-LabExit
foreach ($n in 'extra','multi','recovery','ws') {
  node "tests/audit/$n.cjs" .
  Assert-LabExit
}
foreach ($n in 'ui-regression','browser-check','ui-v210') {
  node "scripts/$n.cjs"
  Assert-LabExit
}
New-Item -Type Directory -Force validation/v200 | Out-Null
$db = Join-Path $lab 'synthetic-200.sqlite'
node scripts/seed-v200.cjs $db
Assert-LabExit
node scripts/benchmark-v200.cjs $db --cold
Assert-LabExit
node scripts/bench-search.cjs $db
Assert-LabExit
node scripts/build-sidecar.cjs --preview
Assert-LabExit
$preview = 'src-tauri/binaries/BiliPreview.exe'
node scripts/verify-preview.cjs $preview
Assert-LabExit
node scripts/verify-preview.cjs $preview --multi-room
Assert-LabExit
node scripts/verify-preview.cjs $preview --desktop
Assert-LabExit
node scripts/edge-preview.cjs
Assert-LabExit
node scripts/build-sidecar.cjs
Assert-LabExit
node scripts/sidecar-no-window.cjs
Assert-LabExit
& .\scripts\check-shell.ps1
Assert-LabExit
cargo.exe build --manifest-path src-tauri/Cargo.toml --locked --offline --target x86_64-pc-windows-msvc --features isolated-preview,tauri/custom-protocol
Assert-LabExit
$out = Join-Path $env:CARGO_TARGET_DIR 'x86_64-pc-windows-msvc\debug'
if (!(Test-Path "$out\WebView2Loader.dll")) {
  Copy-Item "$out\build\webview2-com-sys\*\out\x64\WebView2Loader.dll" "$out\WebView2Loader.dll"
}
node scripts/webview-preview.cjs $out
Assert-LabExit
```
