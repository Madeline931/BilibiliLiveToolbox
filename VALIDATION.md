# Bilibili Live Toolbox v1.6.5 验收记录

升级基线：v1.6.4。全部测试采用临时数据库、模拟 B 站响应或模拟注册表执行器；真实用户数据库、账号凭据及 Windows 开机自启注册表未改动。

## 1. 自动化回归

执行 `npm test`（Node.js 24.22.3）。**61 项通过，0 失败，0 跳过**；保留原有 50 项，新增 `tests/v165.test.cjs` 11 项。

| 专项 | 结果与证据 |
|---|---|
| B 站批量 POST | 101 个 UID 分为 50 / 50 / 1，去除重复及不可安全转换的 UID，匿名请求头、秒转毫秒、状态 2、起始时间缺失、错误状态与 abort 均验证通过 |
| 老库兼容 | 旧 monitored_rooms 无 uid 列时自动迁移；anchor_history 回填、暂停状态保留、查询后持久化及再次重启验证通过 |
| 6 秒轮询 | 3 个已启用房间每轮 1 次批量调用；暂停房间不参与；开播建场次/发起连接，持续更新标题与 lastLiveAt，下播结束场次并清除连接 |
| 单房兜底 | 无 UID、响应缺项、live_time 为 0、批量失败后自动单房查询；20 秒节流、缺起始时间首次立即查询、指数退避；新增 UID 自动加入下轮批量 |
| 调度生命周期 | 防重入、stop abort；旧轮次完成不释放新一代锁；WS PREPARING 优先于过期的批量响应 |
| 注册表模块 | **模拟执行器**：当前用户固定键、reg.exe 参数与引号、读/开/关、自启旧路径修复、缺 EXE 不支持、非强制启用；UTF-16 查询结果解析 |
| API 与隔离 | 本机 GET/POST、无 Token 401、LAN listener 403、无效布尔值 400、bootstrap 仅本机返回自启、WS autostart 事件；脚本同步设置及 revision 不变 |
| 输入历史 | 当前模式无 UID 或筛选无匹配时，下拉完全关闭；正常匹配仍可清空 |
| 桌面源码契约 | --autostart / --minimized、隐藏窗口条件、命名唤醒事件、FindWindowW 与 SW_SHOW/SW_RESTORE、TOOLBOX_APP_EXE 传递、托盘切换及卸载清理 |
| WS 即时响应 | LIVE/ROOM_CHANGE 强制查询，标题顺序稳定（含同一毫秒变更），退避中不重复建连，PREPARING 清除重试 |
| 设置页 | 执行真实前端函数：局域网隐藏、缺 EXE 禁用、写入失败回滚、服务端状态变化后刷新 |

LAN 测试仅把测试监听从 0.0.0.0 映射至 loopback，仍执行真实 LAN 权限分支；未开放真实局域网端口。

## 2. Windows 构建与实际二进制验收

- Node SEA 24.22.3、Rust 1.100.1、Tauri 2.13.0，Windows x64 GNU release，NSIS 3.11；Rust 使用自带链接器与 link-self-contained。
- Rust 桌面程序实际编译成功，PE 文件版本及产品版本均为 1.6.5；后端运行时 /api/health 为 1.6.5。
- 实际启动隔离副本 toolbox-server.exe：旧监测表迁移后 UID 回填成功，原暂停房间保持暂停；无桌面 EXE 的独立服务显示自启不支持、未访问注册表、无 Token 401；嵌入网页含新版设置控件和下拉规则。
- 单独编译并运行 `tests/native-win165.c`：在进程专属、屏外的隐藏 Win32 顶层窗口上验证 FindWindowW 可查找隐藏窗口、命名事件唤醒、SW_SHOW/SW_RESTORE 与 IsWindowVisible 均成功。该测试不启动实际工具箱，不操作注册表或真实账号。
- 最终 NSIS 安装包成功压缩并输出 CRC 0x9A5E53FB，大小 25,718,689 字节。未执行安装/卸载向导。
- 生成联动脚本、源码 ZIP、README 与本验收报告；源码 ZIP 包含全部测试和 native Win32 隔离验证代码，不含账号、Token、数据库、node_modules 或构建临时文件。

## 3. 使用边界

6 秒为正常网络下批量状态查询的调度周期，不等同于 WS 完成鉴权所需时间。慢请求不叠加；异常时使用单房兜底与批量退避。无法安全转为 JavaScript Number 的超大 UID 走单房查询，避免 UID 精度损失。

本版本未实际登录 B 站、请求真实房间状态、向真实注册表写入或修改用户的开机启动状态。Windows 登录后完整托盘/WebView2 交互及真实直播间网络联调需在用户自愿安装新版后使用实际环境验证；隔离测试不声称完成系统登录重启实测。
