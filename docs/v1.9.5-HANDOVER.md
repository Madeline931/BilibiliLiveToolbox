# v1.9.5 交接

Windows 本机源码以 v1.9.4 为基线，保留旧版目录。服务端归档、前端分析及脚本猫同步业务逻辑保持原有口径。功能调整集中在 src-tauri/src。

## 启动顺序

1. main.rs 正式模式在托盘初始化结束后、尝试创建 WebView2 之前派发 spawn_backend。工作线程完成健康检查、启动后端、握手和子进程登记。退出与启动用同一把锁保护登记过程，等进度时不持锁。仅对本进程启动的子进程按既有退出协议关管道。
2. 启动进度和最终结果通过 Notice 队列交给窗口层。窗口尚未创建时后端照常处理进度和 READY，阻塞的窗口调用不会占用握手线程。窗口完成后接收已排队的消息。窗口层可恢复时仍可打开原生界面。
3. launch.rs 使用同一把状态锁处理后端已就绪、窗口成功、失败、超时、退出。前台启动时若窗口创建失败或等待满 45 秒，且服务就绪并通过健康检查，尝试打开本机浏览器一次。静默启动且托盘可用时不自动弹页。超时并不杀死正式采集或中断归档工作。主线程卡死时托盘事件仍可能无响应，此次没有证明托盘可用。
4. 隔离预览仍先建窗口，成功后才启动预览服务，避免父进程回退后同时启动两份演示服务。预览绑定回环端口若超出 1024–65534，最多尝试 16 次。未能取得端口时退出码为 73，交给预览父进程处理。释放探测套接字至服务实际绑定之间仍可能有端口竞争。
5. startup.rs 拒绝阶段乱序、倒退和越级，重复的同一阶段不扩展期限。没有切换时可直接 READY。迁移中按 prepare、copy、verify、done 前进。准备或复制失败后，允许恢复旧目录再报告 done。窗口的 45 秒与服务启动的 30 秒、迁移阶段的 3600 秒分别计时。

## 复现

在源码独立目录使用 Windows x64 Node 26 与 npm ci。此轮用已有依赖副本。运行 npm test，以及 node tests/audit/extra.cjs . 和同目录 multi、recovery、ws 脚本。执行以下命令只在新建临时目录中测试。不要从正式工具箱目录操作。

~~~powershell
node scripts/build-sidecar.cjs
node scripts/sidecar-no-window.cjs
node scripts/build-sidecar.cjs --preview
node scripts/verify-preview.cjs src-tauri/binaries/BiliPreview.exe --desktop
node scripts/verify-preview.cjs src-tauri/binaries/BiliPreview.exe
node scripts/build-sidecar.cjs --frozen
~~~

独立后端测试把本轮生成的后端复制到新的临时目录，使用随机回环端口。它不带桌面程序路径、真实授权令牌或用户账号，不启用监测。父测试进程 46 秒不消费标准输出，通过本机 sync/push 写入两房间的模拟弹幕，核对就绪、总数、首次切换和重启。测试完成后只清理本次临时目录。

## Rust 验收入口

在具备 Windows MSVC、Rust 和预取依赖的离线工作站，从源码根目录运行 scripts/check-shell.ps1，分别测试 launch.rs 和 startup.rs、延迟 31 秒的进度握手，再对正式版和预览版执行 cargo check。scripts/build-lab-release.ps1 用于独立构建预览外壳。执行过语法解析不代表运行过 Rust 命令。

后续需在 Windows 受控环境复测 WebView2 正常、挂起、恢复、创建失败和提前关闭，确认浏览器回退次数、静默行为、托盘可用性、子进程寿命及临时目录清理。正式单实例锁与正式托盘不可在现用程序上试验。实库验证仅在已授权冻结备份的工作副本进行。
