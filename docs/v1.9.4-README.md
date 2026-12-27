# Bilibili Live Toolbox v1.9.4

Windows 本机验证版。保留现用目录。交付两个独立的命令行程序，不含安装器、正式服务或 Tauri 外壳。

- 双击 BiliPreview.exe，在默认浏览器查看 8 场临时生成的模拟直播。进入历史复盘或长期分析，房间 900001，示例 UID 701。按 Ctrl+C 结束服务。此模式不需要 WebView2。
- 将独立冻结备份拖到 BiliFrozenCheck.exe，或从 PowerShell 调用，细节见 FROZEN-CHECK.md。只运行核验工具无需安装 Node、登录或启动正式工具箱。
- 本机验证见 VALIDATION.md。开发交接见 HANDOVER.md。旧版使用说明保存在 docs/v1.9.3-README.md，旧版桌面预览的启动方式不适用于本包。

正式换版仍需用真实冻结副本验收及重新编译桌面外壳。不要混用旧版外壳与新版后端。
