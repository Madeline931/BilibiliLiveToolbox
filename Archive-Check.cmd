@echo off
setlocal
chcp 65001 >nul
pushd "%~dp0" || exit /b 1
echo 当前采集可继续运行。请在备份盘预留约两份数据库的可用空间。
echo 依次执行在线备份、完整性检查和副本迁移演练。不会启动新版工具箱。
where node.exe >nul 2>&1
if errorlevel 1 (
    echo 请先安装 Node.js 24.8 或更高版本。
    popd
    pause
    exit /b 1
)
node.exe "%~dp0scripts\archive-check.cjs" all
set "rc=%errorlevel%"
popd
if "%rc%"=="0" (
    echo 已完成。请留存备份和上方列出的 JSON 汇总报告。
) else (
    echo 未完成。请查看上方错误信息，保留现用版本和已有备份。
)
pause
exit /b %rc%
