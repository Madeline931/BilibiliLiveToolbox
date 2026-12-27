# Bilibili Live Toolbox v1.9.0

Windows x64 源码快照。包含脚本猫生成文件、服务端、Web UI、Tauri 源码、测试与验证记录。保留现用版时，请使用单独的测试目录和端口。直接使用原数据目录会触发数据库迁移。

## 代码和数据流

- server/storage.cjs 管理归档库路径指针与周期。配置 storage.json 位于启动数据目录。迁移或恢复仅影响 archive.sqlite 和之后新生成备份的位置。请避免同时运行两个指向同一启动目录的服务。大库切换时启动会等待校验结束。

- server/reader.cjs 通过 IPC 串行执行统计、分页、用户时间线、审计与分析。子进程采用 SQLite 只读连接与查询快照，主进程负责采集和按版本校验缓存写入。重查询间可能排队，大范围查询可能延长 WAL 保留时间。原有 CSV 导出和诊断仍走原路径。

- server/insights.cjs 每场保留词频、表情键计数和身份集合。每 15 秒空闲时补算一场已结束且缺少缓存的场次。仅在场次修订、数据版本、词典与变更代数匹配时写入。高基数场次的身份集合与词表会增加内存和缓存占用。索引变更须再次实测。

- server/replay.cjs 提供 /api/replay 和 /api/calendar。时间轴从开播时刻分桶，最长约 3000 格。开播前事件单独计数。旧场次若缺少停播证据，只显示可核实的采集空档。

- server/reports.cjs 提供 /api/period、/api/viewer、/api/compare，按房间隔离。server/preview.cjs 仅由预览构建入口调用。

- 生成联动脚本可执行 node scripts/patch-userscript.cjs original-v1.5.3.user.js bilibili-live-toolbox.user.js。保留旧协议兼容逻辑。发布前仍需离线副本和实际 Windows 窗口复核。
