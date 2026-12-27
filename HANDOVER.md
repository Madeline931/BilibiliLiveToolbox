# Bilibili Live Toolbox v1.9.2

Windows x64 源码快照。包含脚本猫生成文件、服务端、Web UI、Tauri 源码、测试与验证记录。保留现用版时，请使用单独的测试目录和端口。直接使用原数据目录会触发数据库迁移。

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

## v1.9.2 增量说明

1. 新桌面外壳传入 --storage-progress。带 --parent-pid 或 TOOLBOX_APP_EXE 且未声明支持进度的启动方式保留原目录和待处理计划，禁止新增 move / restore，允许取消。独立后端保留原有能力。旧外壳不应混用新后端。
2. src-tauri/src/storage-status.js 由 Rust include_str! 引入。只替换固定文案，页面解析中只注册一次 DOMContentLoaded 回调，取最新阶段更新已有状态段落。首屏及错误处理仍需真实 WebView2 验收。
3. 普通实时页按房间和场次数据修订号校验，词典和跨房删除不再触发窗口哈希。缺少修订计数的旧场次仍逐次核查。统计查询继续使用完整失效规则。诊断中已复播场次不使用过期的推断结束时间来判定重叠或播后互动。
4. scripts/frozen-lab.cjs 只复制单文件备份。进程只在临时数据库上做 SQLite 操作，不连接 B 站或正式服务。独立入口 scripts/frozen-entry.cjs 支持只读查询子进程。用 npm run build:frozen 构建。报告字段见 FROZEN-CHECK.md。
5. 现有 validation/benchmark.json、large-scene.json 与 migration.json 属于 v1.9.1。v1.9.2 的数据应以本次测试日志和 scale-192.json 为准。此前规模测试用的是另一份合成分布，不可直接计算提速倍数。
