# Windows 本机冻结备份核验

1. 将工具解压至本机新的独立目录。程序会把汇总报告写在 EXE 旁边，工具目录应与原库、备份目录分开。
2. 仅选择工具箱通过 SQLite 备份生成的独立快照。名称应为 archive-YYYYMMDD-HHMMSS-12位小写十六进制.sqlite。原归档 archive.sqlite、硬链接、文件链接及旁边带有 WAL、SHM 或 journal 的快照均会被拒绝。不要改名伪装。不要使用共享盘。
3. 临时盘可用空间需超过备份大小的三倍再加 64 MiB，2.94 GB 备份建议预留至少 10 GB。程序先在临时目录建工作副本，只在工作副本上用 SQLite 写入、迁移和清缓存。在副本上执行完整性、外键、八表摘要、边界检查、查询计时及两次重新打开数据库。后两次重开在同一核验进程内。
4. 在工具目录打开 PowerShell，将例子中的路径换成独立备份实际路径。

~~~powershell
.\BiliFrozenCheck.exe 'D:\独立备份\archive-20261227-190000-aabbccddeeff.sqlite'
$LASTEXITCODE
~~~

退出码 0 时可在 EXE 旁查看新生成的 frozen-check-时间戳.json。检查 unchanged 为 true、passes 三阶段全部存在、integrity_check 均为 ok 且 foreign_key_check 均为 0。若弹幕没有有效昵称，报告可能没有 byName。失败时保留原备份，检查可用空间、文件权限和输入格式。工具不会从现用库创建快照。报告包含归档总量及金额，仅供本机使用，无需上传。
