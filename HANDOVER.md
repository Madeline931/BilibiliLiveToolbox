# v1.9.4 开发交接

基线为 Windows 工作区 v1.9.3。v1.9.2 的 scripts/frozen-entry.cjs 已移植到此版。scripts/frozen-lab.cjs 改用静态模块表绑定本版 Archive、reader、insights 和版本，保留 Node 对照路径，SEA 禁止传入外部模块目录。入口只在 IPC 子进程分派 --reader，不启动 HTTP 采集。脚本与版本元数据保持一致。

## Windows 构建

本轮使用 Node 26.14.0。普通开发机在解压后的独立项目目录用 npm ci 安装锁定依赖。此轮复用了工作区已有的依赖目录。运行 npm test、node tests/audit/extra.cjs .、node tests/audit/multi.cjs .、node tests/audit/recovery.cjs .、node tests/audit/ws.cjs .。用户脚本通过 node scripts/patch-userscript.cjs original-v1.5.3.user.js bilibili-live-toolbox.user.js 生成。

~~~powershell
npm run build:frozen
npm run build:preview
node scripts/verify-preview.cjs src-tauri/binaries/BiliPreview.exe --desktop
node scripts/verify-preview.cjs src-tauri/binaries/BiliPreview.exe
~~~

预览外壳使用 scripts/build-lab-release.ps1。需另有可用 MSVC、Windows SDK、Rust、Cargo 与锁定依赖。此命令调用 release 构建，使用独立目标目录，不混入标准后端。在 Windows 实测普通退出、WebView2 失败回退、缓存释放和托盘行为后才能分发外壳。正式安装构建已有 release 设置，本轮未执行安装。

## 桌面预览改动

src-tauri/src/preview.rs 仅在 isolated-preview 特性下参与构建。父进程创建专用 WebView 目录并等待子进程退出，随后重试删除自己创建的目录。预览关闭窗口即退出，移除预览托盘的自启菜单。窗口构造出错或等待超过 45 秒时，以 73 退出并由父进程尝试启动同目录的 BiliLabServer.exe 浏览器预览。此超时只覆盖 builder.build()，不覆盖后续迁移、页面加载或其他启动阶段。强制结束父进程或文件长时间锁定仍可能残留目录。此路径只有静态断言，尚未编译验证。

v1.9.3 外壳在受限进程中两次遇到 WebView2 转储并未启动后端。原始转储未打包，根因待 Windows 普通交互会话验证。不要关闭浏览器安全功能。v1.9.4 先交付可单独运行的模拟服务和本地验收工具。旧版实现和大样本记录见 docs/v1.9.3-HANDOVER.md、docs/v1.9.3-VALIDATION.md。
