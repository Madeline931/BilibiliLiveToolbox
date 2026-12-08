# Bilibili Live Toolbox v1.6.6 验收记录

升级基线：v1.6.5。全部数据库、旧归档回放、B 站连接和注册表测试使用独立临时数据或模拟执行器；未操作真实用户数据库、账号凭据和 Windows 开机自启注册表。

## 1. 自动化回归

执行 `npm test`（Node.js 26.14.0）。**81 项通过，0 失败，0 跳过**。保留原有 61 项，包含 `tests/v166.test.cjs` 20 项（新增跨天/时钟跳变防旧场次复活与数据库覆盖索引/单遍榜单/持久化 `scene_cache` 回归测试）。

| 专项 | 验收证据 |
|---|---|
| 整房删除 | 真实 HTTP 预览与确认：2 场已结束直播、3 条弹幕（含孤儿场次）、礼物/大航海/SC 各 1 条；备份包含全部 8 个物理行；房间归档清零，从房间列表消失；其他房间保持不变 |
| 权限及原子性 | 活跃数据库场次和监测状态单独触发 409；无 Token 401、LAN 403、remote room scope 400；确认间数量漂移 409；备份写入失败不删除数据和墓碑；保留监测配置 |
| 分类及分页 | 房间弹幕、礼物/大航海、SC 独立清空，其他类别及场次不受影响；613 条弹幕及 1 个别名分为最多 300 键的精确墓碑页 |
| 双端同步 | 实际生成脚本的 LocalSyncModule 经 fake-indexeddb 和真实 HTTP pull/push 测试；清除场次、弹幕、记录、outbox（含未同步旧场次）；其他房间和未来新记录仍可迁移 |
| 20 秒心跳 | 实际 RoomWorker 与模拟 socket，20s 同发 op=2 和 ping；Pong 不推进 lastFrame；38s 无业务帧主动断开；首轮重连 500ms，host_list 自动轮换 |
| 半开超时 | Ping 发送后 20s 无业务帧且无 Pong 主动断开；仅收到业务帧也算链路响应 |
| 休眠与退避 | >45s tick 间隔或时钟倒退立即断开，触发 poll 并以 0–300ms 快速重连；常规退避 500/1500/4000/10000/30000/60000ms + 0–300ms，覆盖终点为实际业务帧 |
| 自启缓存 | 模拟 reg.exe：已注册时并发 10 次默认查询只执行 1 次注册表查询；59,999ms 命中，60,000ms 后更新；fresh、setEnabled、reconcile 均直读和立即刷新缓存 |
| API/托盘 | GET 默认缓存，fresh=1 绕过；POST 后立即更新；桌面源码与编译验证后端 ready 即初始化、周期 60s、点击前 fresh=1 |
| 前端入口 | 跨场次整房按钮、默认 all 与备份、监测配置提醒、消失房间及场次联动重置 |
| 唤醒事件竞态 | 先于 watchdog 到达的业务帧或 Pong 也触发快速恢复，不能把休眠缺口计入 coverage |
| 礼物目录防护 | 后端与联动脚本注入真实 B 站同名异价 `giftConfig`（`31164: 100 gold` + 末尾 `34292: 1000 gold`），`SEND_GIFT`、`SEND_GIFT_V2`、`normalizeLegacyRecord` 及 DOM 兜底均将 `粉丝团灯牌 ×10` 精确计为 `¥1.00`，不再翻 10 倍为 `¥10`；真实 `id=34292` 按 ID 精确计价 |
| Origin: null | 本机 `/api/sync/*` 携带有效 `X-Toolbox-Token` 或 `OPTIONS` 预检放行 `Origin: null`；无 Token 或非同步接口继续返回 403 |
| 同步防死锁 | `GM_xmlhttpRequest` 8 秒 JS 硬超时与 `abort()`、重填 Token /「立即重连」`syncEpoch` 抢占中止卡死请求、本页 `gmWatch` 回声不覆盖「已连接」、`LiveArchive.open()` `onblocked`/5 秒超时拒绝 |
| 充电表情与去重 | 端到端剥离 `upower_(?=\[)` 前缀、修复 `sameChatContent` 双端纯表情弹幕合并、`chat-emote-dedup-166` 老库迁移自动清理历史重复与 `upower_` 前缀、`rowCard` 渲染兜底 |
| 界面与弹窗统一 | 全表单/搜索框补齐 `autocomplete="off"` 根治原生白底历史联想弹窗；统一玻璃态确认弹窗（替代 `window.confirm`/`window.prompt`）与暗色 `<select option>` / 启动页；左侧边栏支持真正横向拉伸（`#sidebar-resizer` 移出 `<aside>` 消除溢出竖向滚动条，`180px ~ 45vw` + `@container main` 全页自适应 + 双击重置 + `Ctrl+B` 收起）；「联动设置」重构为 3 卡自适应 Bento 网格 + 定制胶囊开关 |
| 自送礼与大航海高亮 | 解决登录账号网页送礼 DOM 抢跑于 WS 导致的双记问题（脚本端 WS 在线延迟 2.5s + IndexedDB 与后端 SQLite 双向 `dom↔ws` 10s 去重 + `gift-dom-dedup-166` 老库迁移）；脚本端个人时间轴复用 `renderDanmakuContent` 解析 `room_*` / `upower_[...]` 表情并去掉 `（补全）` 后缀；桌面端实时监控与历史复盘新增大航海弹幕整框分色高亮（舰长蓝 / 提督紫 / 总督红金）与图例 |
| 跨天场次防护与查询优化 | 后端 `RoomWorker`/`mergeScene`/`scope` 与脚本端 `LiveArchive` 统一禁止复活已结束（>10 分钟）或断档超 2 小时的旧场次与异常时钟跳变覆盖段；SQLite 新增 7 个覆盖/跨房间/全局时间索引 + 32MB 内存缓存；`ranks()` 合并为单遍扫描且对纯文本弹幕免 `JSON.parse`；已结束场次持久化 `scene_cache` 秒开；历史复盘页浏览已结束场次时停止响应无关实时事件重拉 |

所有 LAN 测试仅将测试监听地址 0.0.0.0 映射至 loopback，仍运行实际 LAN 权限处理逻辑，没有开放宿主机真实 LAN 服务。

## 2. 兼容性与删除边界

- 未改动 SQLite deletions 的 CHECK 约束，也未改变现有 scope 值。整房请求在执行时展开为 scene 标记及 chat/record 精确页，所有同步记录都是合法旧 scope。每个已有非 unassigned 场次使用 MAX_TIME；unassigned 使用删除时间与现有最大时间戳的有限最大值。
- 为彻底清理浏览器离线未上传的旧场次，在 unassigned 标准标记上添加向后兼容的可选 roomCutoffTime。升级后的脚本识别该有限截止，旧脚本仍可解析既有标准墓碑，服务端也拦截旧数据重放。建议两端同时升级。新开播时间戳晚于删除截止的数据正常保留。
- 整房分类按用户指定的 MAX_TIME 规则覆盖已存在场次，该场次的后续同类数据也被拦截；正在直播时使用单场分类清空，避免影响本场后续采集。全房 all 在活跃场次存在时拒绝。
- 自启缓存未改动同步 settings 表。未注册时旧有缺项验证可能额外查询父键，缓存期内不会反复启动子进程。

## 3. Windows 构建与真实二进制验收

- Node SEA 24.22.3、Rust 1.100.1、Tauri 2.13.0、Windows x64 GNU release、NSIS 3.11；使用 Rust 自带链接器及 link-self-contained。
- 使用最终新版 toolbox-server.exe 在无同目录桌面 EXE 的隔离目录启动，/api/health 返回 1.6.6。通过 HTTP 完整备份并删除 2 场、3 弹幕、3 记录；重放旧数据后房间不复活；新版场次/弹幕/礼物正常入库，兼容的墓碑及前端入口正确。无真实注册表访问。
- 桌面程序和安装包的版本信息为 1.6.6；后端 PE 内建文件版本为 Node 运行时，API 应用版本为 1.6.6。
- 安装包：25727647 字节，NSIS CRC 0x7C4260AF。未执行安装或卸载向导。
- 源码 ZIP 包含完整业务代码、原脚本、生成的联动版、依赖锁文件、全部测试及文档，不含实际数据库、Token、Cookie、node_modules 和临时构建文件；完整性及文件一致性检查通过。

## 4. 实测范围

本次 WS 20/38 秒及重连验证采用真实 RoomWorker 方法、mock socket 与可控时钟；实际 B 站节点网络、电脑真实休眠/恢复和 Windows 托盘交互未进行现场联调。用户真实数据与注册表未变更，无法保证网络条件下实际采集延迟完全等于定时器阈值。
