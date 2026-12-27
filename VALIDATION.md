# Bilibili Live Toolbox v1.9.0

Windows x64 源码快照。包含脚本猫生成文件、服务端、Web UI、Tauri 源码、测试与验证记录。保留现用版时，请使用单独的测试目录和端口。直接使用原数据目录会触发数据库迁移。

## 2026-12-27 验收记录

- Windows x64，Node v26.14.0。npm test 通过 134 项，失败和跳过均为 0。额外 4 组检查通过 9、13、8、16 项，与主测试存在重叠。测试目录清理增加短暂重试，处理 Windows 延迟释放的临时文件。详见 validation/tests.txt。

- 使用 v1.6.6 建表和模拟数据复核 v1.6.8，88 场、352000 条弹幕、35200 条消费记录、176 条未归场，营收合计 70576 元。备份完整性通过，迁移后两次核对 8 张表的指定字段。新版另在副本启动和二次打开，复核消费笔数和金额。真实数据库没有参加本次验证。

- dbstat 与查询计划见 validation/benchmark.json。房间文本筛选计划使用 chats_room_text_time 覆盖索引，保留现有索引。同一房间 39990 条归场弹幕的跨场合计，首次 165.6 ms，再次 68.9 ms。单次样本供复测参考。

- 独立合成单场 300001 条相同文本和表情。词频与表情各 300001，发言身份 101。首次 778.9 ms，再次 12.3 ms，详见 validation/large-scene.json。

- 验证了子进程只读、预计算、迟到记录、删除、字典变更、缓存条件写入、同毫秒游标、定时判定、目录冲突回退和恢复副本。定时测试通过模拟时钟触发。Windows SEA 已构建并使用临时目录和随机端口验收。脚本重复生成哈希一致。

- 界面交互通过模拟 DOM 与查询子进程联动测试。无界面 Edge 进程加载首页后退出，未完成真实浏览器视觉验收。未安装桌面端，未验证 Tauri 安装程序、真实直播或千万级负载。独立预览构建已验证 8 场模拟数据、观众档案、时间轴及维护写入拦截。

## 复测

在项目根目录完成 npm ci 后运行以下命令。大型测试会创建临时数据库。复核基线时需要独立的 v1.6.6 项目源码及空白输出路径。

~~~powershell
npm test
Get-ChildItem tests/audit/*.cjs | ForEach-Object { node $_.FullName (Get-Location).Path }
node scripts/large-scene.cjs
node scripts/seed-lab.cjs ..\BilibiliLiveToolbox-v1.6.6 ..\synthetic.sqlite 352000
node scripts/archive-check.cjs all ..\synthetic.sqlite ..\lab-backups
node scripts/lab-next.cjs (Get-ChildItem ..\lab-backups\*.sqlite | Select-Object -First 1).FullName
~~~
