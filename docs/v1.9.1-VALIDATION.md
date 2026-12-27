# Bilibili Live Toolbox v1.9.1 验收记录

2026-12-27，Windows x64，Node.js v26.14.0。使用隔离目录、临时端口与模拟数据。未访问正式归档、安装部署或改变账号与自启设置。

## 审查处置

| 组 | 处理和证据 |
|---|---|
| 1 启动迁移 | 准备、复制、校验与完成分阶段报告，服务就绪后再通知桌面端。模拟空间不足、发布指针失败、目标冲突、重试及二次启动。Windows SEA 检查了消息顺序，Rust 接收部分只做源码检查。 |
| 2 查询开销 | 复用只读连接与查询缓存，实时和预热分进程，事务按请求释放。通过迟到、词典、删除与预热并发检查。 |
| 3 复播时长 | 保留历史推断证据。恢复 LIVE 后复盘使用新的直播和覆盖边界，对比不再显示旧的推断时长。 |
| 4 实时页 | 验证乱序补录、同毫秒突发、过期游标、删除后前后端窗口一致。超出显示上限会提示用户去历史页查看。 |
| 5 参数错误 | 6 条无效请求均返回 HTTP 400，随后有效请求返回 200。 |
| 6 索引 | 用实际生产语句替代简化计数，见下文。 |
| 7 身份和维护 | 排除无 UID 的未知、匿名、连续星号打码昵称。测试定时任务异步失败、成功清错和退出时终止维护进程。 |
| 8 界面与短号 | 使用统一确认框，4 个输入关闭自动补全，分析模块直接调用也可解析已登记的短号。 |
| 9 文档 | docs 保留 v1.6.8 及更早版本的使用、架构、维护和验证资料，已去除个人路径和实库示例。 |

## 结果与性能

- 初次对照 v1.9.0 复现五组失败，修复后增加 11 项专项用例。npm test 合计 145 项通过，0 失败、0 跳过，见 validation/tests.txt。独立脚本 extra、multi、recovery、ws 分别通过 9、13、8、16 项，覆盖范围与主套件重叠。
- v1.6.6 模拟库共 88 场、352000 条弹幕、35200 条消费记录，归档营收 70576 元，未归场弹幕与消费各 88 条。迁移耗时 2560 ms。原副本复核和两次打开新库后的上述指标一致，见 validation/migration.json。validation/baseline.json 和 simulated-166-to-168.json 是此前的模拟基线。
- validation/benchmark.json 保存实际 SQL 与查询计划。全房间和单场文本查询分别走 chats_room_time 与 chats_room_scene_time。按昵称查弹幕使用 chats_stats_idx 的房间前缀。原先的简化 count(*) 审计不能证明 chats_room_text_time 对实际搜索有用。该索引在模拟库占 17735680 字节，本次保留，暂未评估实库删除收益。
- 单房间 39990 条已归场弹幕跨场统计首次 184.72 ms，再次 32.66 ms。另一个单场 300001 条重复文本与表情，词频和表情计数各 300001，101 个身份。首次 886.55 ms，缓存命中 4.67 ms。后台重算用时 1615.25 ms，已启动的实时进程在此期间取最新 1000 条用时 6.82 ms，早于后台完成。单次模拟测量，见 validation/large-scene.json。
- Windows SEA 服务通过临时库启动迁移、阶段消息、实时窗口、统计、报表、错误码、备份、完整性和两次演练打开。独立预览版通过模拟数据、只读限制和分析接口检查。脚本猫重复生成一致，SHA256 为 9D4EF4C0AEB8BE23D7AC3C3844AF4CC83D0E10043A4E1EA526BD588907E061A2。

## 限制

界面验证包含模拟 DOM、窗口增量与查询进程联动测试。独立 Edge 无头进程请求首页后退出，退出码 2147483651。未完成真实浏览器交互或视觉验收。缺少 Rust 工具链，未编译 Tauri 桌面外壳或安装器。未验收真实冻结库、真实直播、千万级负载或强制断电恢复。

## 复测

按 README 设置独立数据目录。在项目根目录执行 npm test、npm run build:sidecar、node scripts/smoke-next.cjs、npm run build:preview、node scripts/verify-preview.cjs。四个独立脚本分别执行 node tests/audit/文件名.cjs . 。合成大场次复测执行 node scripts/large-scene.cjs。

如有 v1.6.6 源码，可在 PowerShell 用下列命令重建模拟库。仅在测试目录使用，脚本将更新 validation 结果。

~~~powershell
$lab = Join-Path $env:TEMP ([guid]::NewGuid().ToString())
New-Item -ItemType Directory $lab
node scripts/seed-lab.cjs "<v1.6.6 源码目录>" "$lab\mock.sqlite" 352000
node scripts/lab-next.cjs "$lab\mock.sqlite"
node scripts/migration-lab.cjs "$lab\mock.sqlite"
~~~
