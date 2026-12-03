# Bilibili Live Toolbox v1.6.3 验收记录

日期：2026-12-03。升级基线：v1.6.2。所有删除与同步回归均使用独立临时 SQLite / fake-indexeddb 测试数据，未清理真实账号归档。

## 1. 自动化回归

执行：`npm test`（Node.js 24.22.3，npm CLI）。**41 项通过、0 失败、0 跳过**。包含原有 30 项与 `tests/v163.test.cjs` 11 项。

| 专项 | 验收内容 | 结果 |
|---|---|---|
| 删除 API | 精确区分弹幕、礼物、大航海、SC、场次；本机 Token；只读 LAN 请求处理器返回 403；确认凭证；整场物理删除 | PASS |
| 备份 | UTF-8 JSON 解析、内容数量、受保护下载、路径穿越拒绝；模拟 backups 为普通文件导致写入失败，原数据与 revision/dataVersion 不变 | PASS |
| 单条墓碑 | local/dmid 合并别名、未知 DOM 近时匹配、晚获知房间别名、数据库重启后重放、不同 dmid 保留 | PASS |
| 分类墓碑 | 正在直播的旧记录拦截 / 截止后新消息放行；全删活跃场次拒绝；礼物及大航海、SC 单独清空；未归入场次处理 | PASS |
| 分页与幂等 | 255 个单记录墓碑混合设置/场次 revision 分页；删除后的全部记录重放不复活 | PASS |
| 双端同步 | 实际生成的 LocalSyncModule 与 LiveArchive + fake-indexeddb：桌面删除 → 浏览器 archive 与 outbox 清理；重新入库及 migrate 受拦截；脚本猫真实清空逻辑在离线场景生成墓碑，重连推送礼物/大航海及 SC 删除 | PASS |
| 营收 | giftYuan、guardYuan、scYuan、totalYuan 和类型数量；纯礼物/SC 场次 latest；礼物及大航海的金额筛选与 CSV 对齐 | PASS |
| 表情 | 收藏集清洗、UP/UPOWER、颜文字、不同图同名不合并、历史库实时清洗、CSV 与榜单筛选 | PASS |
| 两端渲染 | 执行实际 Web rowCard 与生成脚本 renderDanmakuContent，验证重复 token、不同套组图片、简洁 alt 与完整 title | PASS |
| 粉丝团权限 | getInfoByUser 嵌套字段、异主播佩戴勋章排除、MedalWall viewer UID 与目标主播 UID 匹配 | PASS |
| 历史浮层 | 实际定位函数 viewport 上/下方及水平夹紧、滚动隐藏；body 挂载、fixed / z-index:200、280px 内滚动样式 | PASS |

LAN 权限测试在构建环境中只将测试监听地址由 0.0.0.0 映射到 loopback，真实 LAN listener 的请求处理和权限分支保持不变。未开放真实局域网端口。

## 2. 构建与二进制检查

- Node.js SEA 24.22.3，Tauri 2.13.0、Windows x64 GNU release，NSIS 3.11。
- 通过生成器重新生成 v1.6.3 userscript；语法检查通过。package.json、Cargo、Tauri、NSIS 版本均更新。
- 从实际生成的 toolbox-server.exe 启动隔离服务：/api/health 返回 1.6.3；插入测试弹幕 → 精确预览 1 条 → 确认备份删除 → 通过受保护接口下载 JSON 1 条 → 重放原弹幕后统计为 0；嵌入页面含实时 KPI 和删除 dialog，均通过。
- Windows 桌面壳及安装包已构建，保留旧版交付物，不在当前账号安装或卸载。
- Source ZIP 包含完整源码、回归用例、原始脚本、生成联动脚本、依赖锁文件和文档；不包含 node_modules、测试数据库、账号 Cookie、配对 Token 或临时构建文件。

## 3. UI 与真实设备验收边界

- 已做实际前端和 userscript 渲染函数测试、浮层几何及层级结构检查。
- 尝试使用独立 Edge headless 进程交互验证及截图，当前执行环境拒绝启动新浏览器进程（spawn EPERM）。因此未生成真实亮暗主题截图，也未声称完成真实 WebView2 窗口点击、安装向导和真实账号联调。
- B 站权限使用真实响应字段结构模拟验证，未请求或修改用户账号。上线后可重点验收：两个升级后的配对端离线清空后重连、UID 粉丝团权限、历史下拉覆盖已有表情结果、正序归档行尾删除及营收看板。

## 4. 升级约束

桌面与全部配对脚本均升级到 v1.6.3 后，双向同步删除才能闭环。整场删除活跃直播时明确拒绝，分类清空继续收集新消息。备份文件和用于防复活的 SQLite/IndexedDB 墓碑不会随着归档删除自动清理。单条弹幕的来源关联需依赖平台 ID、已知别名或近时身份/文本匹配；没有可靠关联信息的新标识不能被无条件视作旧弹幕。
