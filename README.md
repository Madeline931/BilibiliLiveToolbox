# B 站直播工具箱 v1.6.2

Windows x64 桌面版与 Edge 脚本猫联动版。基于原 v1.5.3 脚本的字段、分词、礼物解析及配色实现。

## 安装与使用

1. 双击 `BilibiliLiveToolbox-1.6.2-win-x64-setup.exe` 安装到当前用户目录。需要 Windows 10/11 x64 与 Microsoft Edge WebView2 Runtime。
2. 从开始菜单打开“直播工具箱”。网页端也可访问 [http://127.0.0.1:18765/](http://127.0.0.1:18765/)。
3. 在左栏添加房间号。可同时开启多个房间。通过“B 站账号”生成登录二维码或手动粘贴自己的 B 站登录 Cookie。登录成功后监控房间自动重连。
4. 在“联动设置”复制配对 Token。使用脚本猫导入安装目录中的 `bilibili-live-toolbox.user.js`（也可使用单独提供的 JS 文件）。
5. 确认脚本猫只启用一个同名脚本，在任意直播间打开原控制面板，展开“本地桌面端同步”，点击“设置端口与 Token”，端口填写 18765（或 TOOLBOX_PORT 设置的端口），再粘贴 Token。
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

- 默认服务地址 127.0.0.1:18765，可在启动前设置 TOOLBOX_PORT（1024–65534），网页与桌面共用 SQLite（WAL）、REST 与 WebSocket。启用局域网时额外开放 18766 端口，需要手动输入配对 Token，应在可信局域网使用。账号管理仍限制在本机。
- 默认归档目录为 `%LOCALAPPDATA%\BilibiliLiveToolbox`。其中 archive.sqlite 是数据文件，sync-token 为随机配对密钥，account.enc 为加密登录状态。优先 Windows DPAPI，若无法调用 DPAPI，则以独立本地密钥进行 AES-256-GCM 加密。
- 同一场次覆盖区间合并，标题历史合并，同一 dmid/eventId/orderId 的数据幂等更新。原价上舰记录不能覆盖已保存的实付价。连击汇总在详细礼物记录到达后撤销，避免重复金额。
- 双路弹幕按房间、身份、文本和短时间窗口合并：平台 ID 与本地记录 5 秒、本地记录之间 3 秒；不同平台 ID 不合并。旧库打开时一次性清理相同条件的历史重复项。短时间内同身份发送完全相同内容且无平台 ID 仍存在误合并可能。没有历史数据的情况下，各榜单为零或空。
- 卸载保留归档与账号设置。备份数据库请先退出程序并复制整个数据目录。

## 本地编译

从源码压缩包解压后，在项目根目录运行（PowerShell）：

```powershell
npm ci
npm test
npm run start
```

npm run start 可使用 Node.js 24.8+ 直接打开浏览器模式。编译桌面需要 Node.js 24.x、Rust stable、Microsoft C++ Build Tools（Windows MSVC 目标）、WebView2 和 NSIS 3.11（makensis.exe 加入 PATH，或设置 NSIS_EXE 为其完整路径）。统一命令：

```powershell
npm ci
npm test
npm run build:windows
```

该命令执行 scripts/package-windows.ps1，重新生成联动脚本、Node SEA、Tauri release 二进制，并调用本项目 scripts/installer.nsi 生成 dist/BilibiliLiveToolbox-1.6.2-win-x64-setup.exe。GNU/MSVC 目标通过 TOOLBOX_TARGET 指定，Node 架构须与目标一致。自定义输出目录可直接运行：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/package-windows.ps1 -OutputDirectory .\dist
```

当前交付的 x64 安装包使用 GNU 目标、Tauri v2.13.0、Node 24.22.3 SEA 和 NSIS 3.11。安装后无需 Node/Rust。桌面窗口、后端和 WebView2Loader.dll 位于同一目录。退出托盘后端及网页模式再升级；安装/卸载检测 toolbox-server.exe。单实例桌面壳重复启动唤起原窗口；已有本应用本地网页服务时复用，同时避免误接其他占用端口的服务。

复建脚本同步补丁（如需重新从原始 v1.5.3 应用）：

```powershell
node scripts/patch-userscript.cjs original-v1.5.3.user.js
node --check bilibili-live-toolbox.user.js
```

## v1.6.2 使用体验

- 房间及主播 UID 的输入历史保留数字与主播名称，对应查询模式分别展示。
- 实时流旧上新下、差分更新、智能吸底；向上浏览时显示新消息回底按钮。脚本猫单路同步也显示实时场次。
- 历史归档及个人时间轴可切换正序/倒序、加载更早或更晚；场次显示开始、结束或直播中。
- 表情按图片地址归一，名称清除 UP/UPOWER 包装，重复 token 全部渲染。榜单筛选适用于 CSV。
- 金额范围支持单边或包含端点的双边筛选；免费包括零和未知价格的礼物。粉丝牌与大航海徽章分离。
- 标题历史区分初始标题与变更；首次未采集与中途缺失分离，60 秒以内轮询间隔合并。
- 专属词支持逗号批量、删除、去重、拼音排序；联动点赞上下限联动校验。

## v1.6.2 收尾修复（基于已实测的 v1.6.1）

- UID 表情查询使用 room/v2/Room/room_id_by_uid，主播昵称由 live_user/v1/Master/info 补充。无直播间的主播也可记录 UID 历史；获得房间号后自动合并，不丢弃已有房间映射。
- 礼物、连击、V2 礼物与 SC 的 WS 解析和脚本猫 DOM 兜底保留本房间 guardLevel；粉丝牌等级与大航海身份分开显示。
- 消除脚本猫重复 SC 文案；复盘/个人时间轴初次加载及更晚数据耗尽时隐藏「加载更晚」。
- 词库按换行、逗号、顿号和分号拆分，保留英文短语；忽略大小写去重、保留首种写法、单条不超过 24 字符，中英文统一 A–Z 排序。
- 同步状态和健康接口版本取自 package.json；未闭合表情左括号不会吞掉后续正常表情。

升级不重置 v1.6.1 数据库和配对信息。首次启动会补建 UID 历史表及索引。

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
