# Bilibili Live Toolbox v1.6.2 验收记录

日期：2026-12-03。基线：v1.6.1（其原生窗口亮/暗主题、托盘单实例唤醒、后端复用已完成实机验收）。本次为定向收尾，不覆盖旧版本交付物和真实账号数据。

## 自动化回归

实际执行 npm test：30 项通过、0 失败（原有 23 项 + v1.6.2 新增 7 项），Node 24.22.3。

| 用户反馈 | 验收内容 | 结果 |
|---|---|---|
| 1. UID 接口 | room_id_by_uid?uid=、Master/info?uid=、getInfoByUser 及 MedalWall；昵称兜底、无房间时仍查询表情、旧库补表及重启记忆、UID 与后续房间归并 | PASS |
| 2. guardLevel | 原始协议结构的 SEND_GIFT、COMBO_SEND、SUPER_CHAT_MESSAGE、SEND_GIFT_V2 JSON/PB；真实解析函数→SQLite→实际前端 rowCard；生成的脚本猫解析器和 DOM 礼物行/横幅路径 | PASS |
| 3. SC 文案 | 最终生成 JS 无 SC(SC) 或 B站SCSC | PASS |
| 4. 加载更晚 | 初次、空列表、已到最新均隐藏；向前加载历史后的可用状态与继续分页 | PASS |
| 5. 词库 | 前后端及原生分词 matcher 规则一致；英文短语保留、大小写去重、24 字符限制、拼音排序、数据库持久化 | PASS |
| 6. 微瑕 | /api/health 与 /api/sync/status 版本等于 package.json；标题准确；未闭合括号不吞表情；老 sidecar-build-cQJiYx 目录已清理 | PASS |

新增 tests/v162.test.cjs，原有 tests/backend.test.cjs、tests/bridge.test.cjs、tests/v161.test.cjs、tests/ui161.test.cjs 全部保留。WS 测试输入采用真实协议字段结构和 Protobuf wire format 的测试夹具；guardLevel 由原始消息解析得到，不在数据库记录或 UI 组件中手填。

## 构建

- Node SEA（toolbox-server.exe）、Tauri 2.13.0 Windows x64 GNU release（bilibili-live-toolbox.exe）及 NSIS 3.11 安装包。
- 生成脚本版本与 package.json 一致，源包含完整构建及回归测试源码。
- 构建临时目录在完成/异常路径清理，原 v1.6.1 交付物保持不变。
- 最终安装包的 PE FileVersion 为 1.6.2；实际启动最后构建的 SEA 使用独立数据目录及 18864 端口，/api/health 返回 ready=true、version=1.6.2，/api/sync/status 返回 online=true、version=1.6.2。内嵌 HTML 的场次详情标题也已核对。
- 最终构建后重跑 npm test：30/30 通过，脚本和前端语法检查通过。

## 复验范围

本轮针对六项缺陷执行独立数据及协议响应夹具的回归，不在真实登录账号、已安装旧版或真实直播归档上执行覆盖安装。UID 接口地址和响应路径依据用户真实账号联调结果；登录态下的服务端实际解锁结果仍以 B 站接口返回为准。v1.6.1 既有 UI 和 Windows 功能的回归测试均继续通过。
