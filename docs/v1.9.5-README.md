# Bilibili Live Toolbox v1.9.5

本版调整桌面端启动顺序，包含 Windows 本机测试记录。发布包提供两款隔离工具。正式桌面外壳仍需 Windows Rust 编译及原生验收，不要覆盖现用版或搭配旧外壳运行。

- 运行 BiliPreview.exe，浏览器可查看临时生成的 8 场模拟数据。选择历史复盘、时间轴或长期分析，可试房间 900001 和 UID 701。按 Ctrl+C 退出。
- 将已授权、独立生成的工具箱冻结备份拖到 BiliFrozenCheck.exe，或用命令行核验。程序先复制再操作，原始文件只作普通文件读取。只在本机保存汇总报告，说明见 FROZEN-CHECK.md。请勿重命名现用数据库或人为构造备份文件名。
- 中文验收结论见 VALIDATION.md。复测和后续版本入口见 HANDOVER.md。validation/v195 保存本轮日志，其余版本目录为历史记录。

两个 EXE 都可以单独运行，无需安装或登录。程序包未签名。
