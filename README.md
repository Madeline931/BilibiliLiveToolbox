# B 站直播工具箱 v1.6.0

Windows x64 桌面版与 Edge 脚本猫联动版。基于原 v1.5.3 脚本的字段、分词、礼物解析及配色实现。

## 安装与使用

1. 双击 `BilibiliLiveToolbox-1.6.0-win-x64-setup.exe` 安装到当前用户目录。需要 Windows 10/11 x64 与 Microsoft Edge WebView2 Runtime。
2. 从开始菜单打开“直播工具箱”。网页端也可访问 [http://127.0.0.1:18765/](http://127.0.0.1:18765/)。
3. 在左栏添加房间号。可同时开启多个房间。通过“B 站账号”生成登录二维码或手动粘贴自己的 B 站登录 Cookie。登录成功后监控房间自动重连。
4. 在“联动设置”复制配对 Token。使用脚本猫导入安装目录中的 `bilibili-live-toolbox.user.js`（也可使用单独提供的 JS 文件）。
5. 确认脚本猫只启用一个同名脚本，在任意直播间打开原控制面板，展开“本地桌面端同步”，点击“设置端口与 Token”，端口填写 18765，再粘贴 Token。
6. 点击“迁移 IndexedDB 历史”导入已有的全部浏览器归档。迁移期间可以继续接收直播记录。刷新后可继续未完成的迁移。
7. 关闭桌面窗口进入托盘。右键托盘图标可以显示窗口、打开网页端或退出程序。

如果本机 WebView2 无法初始化，桌面壳会尝试在默认浏览器打开同一页面。开始菜单的“网页模式”也可直接启动内置后端并打开网页。网页模式中关闭浏览器标签页不停止服务，结束后可在后端控制台按 Ctrl+C。升级前先退出桌面工具及网页模式后端。

## 三端职责

| 功能 | 桌面/本地网页 | 脚本猫 |
|---|---|---|
| 多房间后台监测 | 原生 WS 采集 | 当前网页直播间 |
| 弹幕、礼物、大航海、SC | SQLite 长期归档及筛选 | IndexedDB 原始记录与批量同步 |
| 场次、标题历史、覆盖率 | 归档、跨场次分析 | 当前场次记录与上传 |
| 高频词及表情榜 | 5/10/30 分钟、当前范围、自定义 | 原脚本功能 |
| 个人时间轴及 CSV | 按 UID/昵称跨场次查询 | 原脚本功能 |
| 16 项配置、自定义分词表 | 修改后自动同步 | 修改后自动同步 |
| 表情 | 粉丝团/充电/直播间表情查询 | 原网页增强注入 |
| 自动点赞、活动提醒 | 配置联动 | 原网页执行 |

同步使用 GM_xmlhttpRequest 连接环回地址。浏览器数据库 v2 原位升级为 v3，保留 scenes/chats/records，新增持久的 desktopOutbox。离线时仍保留原脚本本地记录，配对后网络恢复自动重试。未配对期间的旧数据可通过迁移补齐。

## 数据与安全

- 默认服务地址 127.0.0.1:18765，网页与桌面共用 SQLite（WAL）、REST 与 WebSocket。启用局域网时额外开放 18766 端口，需要手动输入配对 Token，应在可信局域网使用。账号管理仍限制在本机。
- 默认归档目录为 `%LOCALAPPDATA%\BilibiliLiveToolbox`。其中 archive.sqlite 是数据文件，sync-token 为随机配对密钥，account.enc 为加密登录状态。优先 Windows DPAPI，若无法调用 DPAPI，则以独立本地密钥进行 AES-256-GCM 加密。
- 同一场次覆盖区间合并，标题历史合并，同一 dmid/eventId/orderId 的数据幂等更新。原价上舰记录不能覆盖已保存的实付价。连击汇总在详细礼物记录到达后撤销，避免重复金额。
- 无平台唯一 ID 的旧记录使用原有备用主键；无法唯一对应时保留记录，金额可能需要通过真实事件核对。没有历史数据的情况下，各榜单为零或空。
- 卸载保留归档与账号设置。备份数据库请先退出程序并复制整个数据目录。

## 本地编译

从源码压缩包解压后，在项目根目录运行（PowerShell）：

```powershell
npm ci
npm test
npm run start
```

npm run start 可使用 Node.js 24.8+ 直接打开浏览器模式，默认不必配置 Rust。编译桌面需要 Node.js 24.x、Rust stable、Microsoft C++ Build Tools（Desktop development with C++、Windows SDK）以及 WebView2。以下命令会将服务和资源打入 Node SEA 可执行文件，再用 Tauri v2 打包 NSIS 安装程序：

```powershell
npm ci
npm test
npm run build:windows
```

默认目标为 x86_64-pc-windows-msvc（ARM64 Node 对应 aarch64-pc-windows-msvc）。如需指定其他本机目标，请同时设置 `TOOLBOX_TARGET` 与 Tauri 的 `--target`，Node 架构须一致。安装包一般出现在 `src-tauri/target/release/bundle/nsis` 或相应 target 目录。桌面窗口、内置后端与 WebView2Loader.dll 需要位于同一运行目录（GNU 目标）。

当前交付的 x64 安装包使用 Rust GNU 目标与 Tauri v2.13.0，Node 24.22.3 SEA，通过 NSIS 3.11 生成当前用户安装程序。用户使用时无需安装 Node/Rust 开发环境。自定义安装脚本位于 `scripts/installer.nsi`，使用已生成的运行目录构建：

```powershell
makensis /DAPP_DIR="C:\path\to\release" /DSOURCE_DIR="C:\path\to\source" /DOUT_FILE="C:\path\to\setup.exe" scripts\installer.nsi
```

复建脚本同步补丁（如需重新从原始 v1.5.3 应用）：

```powershell
node scripts/reuse-original.cjs original-v1.5.3.user.js
node scripts/patch-userscript.cjs original-v1.5.3.user.js
node --check bilibili-live-toolbox.user.js
```

## 联调验收

- 开启桌面端与任意直播间脚本，确认“已连接”状态。
- 在网页端切换主题，观察脚本同步；在脚本端添加专属词，确认网页端词库更新。
- 停止桌面后端，在脚本端继续记录弹幕。重新开启后端，查看归档是否补齐。
- 同时开启同一房间的两路采集，检查稳定事件 ID 是否仅对应一条记录。
- 在历史复盘中选择房间与场次，点击词/表情排行、用户昵称，导出 CSV，检查中文。
- 查看 `tests/` 中的自动化测试。真实账号扫码登录、弹幕脱敏状态、真实同时采集还需要在实际账户环境验证。

## 目录

```
server/                      SQLite、采集协议、认证、查询和本地服务
web/                         桌面与浏览器共有前端
src-tauri/                   桌面壳与托盘、Tauri v2 配置
scripts/                     原脚本提取、补丁及打包
tests/                       自动化回归测试
bilibili-live-toolbox.user.js 可直接导入脚本猫的联动版
original-v1.5.3.user.js       原始脚本，用于复建补丁
```

原脚本及其修改遵循 GPL-3.0。依赖许可见 LICENSE、NODE-LICENSE.txt、THIRD-PARTY-LICENSES.txt。
