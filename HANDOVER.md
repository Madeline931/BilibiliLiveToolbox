# Bilibili Live Toolbox v1.9.3

Windows x64 源码快照。包含脚本猫生成文件、服务端、Web UI、Tauri 源码、测试与验证记录。保留现用版时，请使用单独的测试目录和端口。直接使用原数据目录会触发数据库迁移。

## v1.9.3 交接与复现

分支基于归档 v1.9.1 独立创建。本轮结论以 VALIDATION.md 和 validation/v193 为准。下文原有章节保留架构背景，旧验证数字仅代表旧版本。

### 本轮维护入口

- server/query.cjs 维护分词缓存队列。词典修订时同时清空 Map、队列和指针。server/insights.cjs 的全房间结果依赖场次修订、数据修订、全局变更与词典。子集查询跳过这层。若持久场次缓存已清空，重新生成，不用旧结果遮盖失效。web/app.mjs 用 rollupEpoch 丢弃已失效请求。
- server/live-window.cjs 在场次数据版本大于零且一致时跳过摘要重算。server/diagnostics.cjs 用状态选择有效结束时间。server/main.cjs 无法枚举局域网地址时仅保留本机服务，测试通过 options.networkInterfaces 注入模拟地址。
- 外壳启动参数 --storage-progress 表示支持进度协议。旧父进程缺少该能力时，server/storage.cjs 保留待处理切换并阻止新增切换，仍可在原位置加载数据库。这个保护只针对目录切换，不能防止旧版库被新版自动升级结构。严禁混用新旧二进制或指向现用目录。
- src-tauri/src/startup.rs 同时用于主程序和测试驱动。storage-status.js 在文档尚未解析时保留最新阶段。isolated-preview 仅调用 BiliLabServer.exe，使用临时 WebView 数据目录。服务器预览入口由打包常量决定，拒绝账号操作和归档变更。就绪后不再向已经关闭的桌面握手管道输出预览网址。
- 正式发布前还需 Windows 实机 WebView2 验收、冻结实库对照、可用磁盘余量和年报冷查询复测。不要根据模拟索引大小改变表结构。

### 本机只读核对入口

在独立源码目录安装依赖。只给下列工具传入已授权的本机冻结备份，输入文件需保持工具箱生成的名称。示例中的路径是假设值。禁止传入运行中的 archive.sqlite 或重命名它。原备份所在目录不进行 SQLite 打开操作。脚本用普通文件读取计算 SHA-256，将备份复制到随机临时目录，所有清缓存、迁移和查询都在工作副本上完成。拒绝文件链接、多硬链接及伴随日志。临时盘可用空间须大于输入的 3 倍加 64 MiB，约 2.94 GB 归档建议预留至少 10 GB。退出时仅清理本次新建目录。报告保存在本机，保留汇总统计，禁止上传真实备份和凭据。

~~~powershell
npm ci
node scripts/frozen-lab.cjs "D:\独立备份\archive-20261227-120000-0123456789ab.sqlite" > report.json
~~~

### 隔离模拟与开发测试

下列命令从源码根目录执行。Node.js 24.24.0 运行测试，浏览器用 Playwright 1.62.1 与 Chromium 158。可用 TEST_BROWSER 指定现有 Chromium。验证程序会把页面请求限制在本次测试的临时端口。Rust 测试不依赖 Tauri 窗口。Windows 下请给编译输出加 .exe 后缀。

~~~sh
npm ci
npm test
node scripts/token-bench.cjs .
npm install --no-save --package-lock=false playwright@1.62.1
node scripts/ui-regression.cjs
rustc --edition=2021 --test src-tauri/src/startup.rs -o startup-tests
./startup-tests
rustc --edition=2021 tests/handshake-driver.rs -o startup-driver
node scripts/handshake-test.cjs ./startup-driver --delay
~~~

以下命令只生成合成样本。独立目录必须是新建空目录。Windows PowerShell 将 ./synthetic/archive-*.sqlite 换成实际生成的文件路径。synthetic-restarts 仅接受本次大小和特征相符的合成样本，并在新的临时目录内启动 3 个本地测试进程。不能用它测试用户备份。

~~~sh
mkdir synthetic
node scripts/seed-lab.cjs . synthetic/seed.sqlite 2180000 --scale
node -e "require('./server/archive-tools.cjs').snapshot('synthetic/seed.sqlite','synthetic').then(console.log)"
node scripts/frozen-lab.cjs ./synthetic/archive-*.sqlite > synthetic/result.json
node scripts/synthetic-restarts.cjs ./synthetic/archive-*.sqlite
~~~

### Windows x64 构建边界

本轮使用 Linux 上的 Rust 1.101.0、MinGW-w64 及 Windows GNU 目标。环境变量 TOOLBOX_WIN_NODE 指向同版本 node-win-x64 包内的 bin/node.exe，TOOLBOX_TARGET 为 x86_64-pc-windows-gnu。分别运行 npm run build:sidecar 与 npm run build:preview。在 src-tauri 中用下列命令生成标准与预览构建。第二条会覆盖相同路径的外壳产物，要先保存标准构建。

~~~sh
cargo build --locked --offline --target x86_64-pc-windows-gnu
cargo rustc --locked --offline --features isolated-preview --target x86_64-pc-windows-gnu -- -C debug-assertions=no
~~~

离线构建前须已缓存依赖。仅将第二条生成的外壳改名 BiliLab.exe，配套复制 WebView2Loader.dll 及改名为 BiliLabServer.exe 的 BiliPreview.exe。严禁把标准后端改名混入。预览目录不应有 toolbox-server.exe。源码根目录运行 node scripts/verify-embedded.cjs 跟预览后端路径，可字节核对本次交叉构建。运行 node scripts/verify-preview.cjs 跟预览后端路径及 --desktop 可在 Windows 验证进度、数据和写入限制，省略 --desktop 则验证独立预览入口。

## 代码和数据流

- server/storage.cjs 管理归档库路径指针与周期。配置 storage.json 位于启动数据目录。迁移或恢复仅影响 archive.sqlite 和之后新生成备份的位置。请避免同时运行两个指向同一启动目录的服务。大库切换时启动会等待校验结束。

- server/reader.cjs 通过 IPC 分配实时窗口与摘要、历史交互、后台预热三类查询。每类按需启动一个进程，内部串行。子进程采用 SQLite 只读连接与查询快照，主进程负责采集和按版本校验缓存写入。重查询间可能排队，大范围查询可能延长 WAL 保留时间。原有 CSV 导出和诊断仍走原路径。

- server/insights.cjs 每场保留词频、表情键计数和身份集合。每 15 秒空闲时补算一场已结束且缺少缓存的场次。仅在场次修订、数据版本、词典与变更代数匹配时写入。高基数场次的身份集合与词表会增加内存和缓存占用。索引变更须再次实测。

- server/replay.cjs 提供 /api/replay 和 /api/calendar。时间轴从开播时刻分桶，最长约 3000 格。开播前事件单独计数。旧场次若缺少停播证据，只显示可核实的采集空档。

- server/reports.cjs 提供 /api/period、/api/viewer、/api/compare，按房间隔离。server/preview.cjs 仅由预览构建入口调用。

- 生成联动脚本可执行 node scripts/patch-userscript.cjs original-v1.5.3.user.js bilibili-live-toolbox.user.js。保留旧协议兼容逻辑。发布前仍需离线副本和实际 Windows 窗口复核。

## 历史资料

[使用与版本记录](docs/v1.6.8-README.md) · [历史架构、安全边界及排障](docs/v1.6.8-HANDOVER.md) · [历次回归记录](docs/v1.6.8-VALIDATION.md)。这些文档保存了 v1.6.8 及以前的说明。v1.7.0 至 v1.9.0 的功能与使用路径见本版 README 第 1 至 5 项。

## v1.9.1 交接要点

### 启动与存储

storage.activate 在启动采集前独占切换流程。父目录必须存在，目标必须尚未创建。空间预算使用主文件加 WAL 与 SQLite 逻辑页容量两者较大值，另留 15% 和 64 MiB。恢复时先验备份，再以只读句柄 VACUUM INTO 同一父目录的随机临时子目录。副本试开迁移后完整校验一次，再重命名目录，最后原子更新 storage.json。普通失败会清理本次创建的数据库和临时目录。不会递归清理用户目录。断电、进程被强制终止或文件被锁时可能留下临时文件，避免盲删。

服务端按顺序发出 TOOLBOX_STORAGE prepare、copy、verify、done。Tauri 收到前三个阶段时各等待最多 3600 秒，done 后恢复普通启动的 30 秒等待。只有服务开始监听后才输出 TOOLBOX_READY。维护任务返回结果后才更新 lastAutoError。服务关闭会终止维护子进程，强制中断可能留下未发布的临时文件。

### 查询与缓存

- 查询进程复用 Archive 和 Queries。每个请求独立 BEGIN / ROLLBACK，避免跨请求持有 WAL 读快照。单个只读连接使用约 32 MiB 页缓存目标，temp_store=MEMORY。三个进程的页缓存、词表和排序缓冲可能同时占内存。后台预热尝试降低进程优先级。长查询仍可能占用共享磁盘带宽。
- 分析公共逻辑在 server/analysis-common.cjs。INFERRED_ENDED 才能使用 estimatedEndedAt。统计缓存版本升级为 3，旧行不再命中。修改身份规则时同步维护 JS 与 SQL 去重规则并复测。短号由归档别名表解析。校验错误跨 IPC 传递 400，内部查询异常给出通用错误信息。
- server/live-window.cjs 校验实时窗口的游标、范围和摘要。数据版本未变直接返回空增量，有变化时检查当前窗口的内容摘要并按升序取新增。旧记录发生变更、窗口溢出、进程重启或摘要失配时返回最新窗口。占用上限为每个查询实例 16 个窗口，每个最多 1000 项摘要。稀疏筛选仍可能需要扫描大量行。
- 存储审计与分页、档案查询共用 SQL。实际房间搜索按时间索引定位。按昵称筛选仍可能扫描整房索引，实库独立副本需进一步评估查询频次、写入成本和新增索引的空间占用。

### 后续验收

使用授权的冻结备份做全量演练，核对 8 张业务表、未归场分布、收入、WAL 与空间余量。在具备 Rust 工具链的 Windows 环境验证 Tauri 慢启动、失败提示与进度交互。确认后再评估发布，预览版只用于模拟查看。
