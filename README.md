# Bilibili Live Toolbox

Windows x64 B 站直播本地归档、实时监控与长期分析工具，配套 Edge / Chrome **ScriptCat（脚本猫）** 浏览器联动脚本（`bilibili-live-toolbox.user.js`）。

当前版本：**v2.1.0** ｜ 开源协议：**GPL-3.0**

---

## 核心功能

| 模块 | 主要能力 |
| --- | --- |
| **脚本猫浏览器面板** | 整合粉丝团/充电表情增强、直播自动点赞、弹幕实时统计与导出、礼物与 SC 本地历史记录、红包/抽奖活动提醒，并支持与本地桌面端双向增量同步与删除墓碑同步。 |
| **实时监控 & 监控墙** | 实时展示在线、高能、看过、点赞快照与高价值消息；多房监控墙支持按开播状态、弹幕速率（1 分钟 / 5 分钟）或营收排序，点击卡片快速切回房间详情。 |
| **历史复盘 & 全场时间轴** | 支持多指标时间轴曲线与分桶、自动识别天选/PK/禁言/标题变更事件；区分明确停播区间与采集断档，避免误算直播时长。 |
| **笔记、书签与打轴导出** | 支持场次标签、笔记与时间桶/单条弹幕打点；一键合并标题、手动书签、峰值、大事件与 SC，导出文本、Markdown 或剪辑软件可用秒级 CSV（`HH:MM:SS:00`，可选扣除停播时长）。 |
| **高级弹幕检索（FTS5）** | 支持空格与匹配、`|` / `OR` 任选、`-` 排除与 `"短语"` 检索，叠加粉丝牌/等级/大航海/表情筛选与连刷折叠；按需在后台分批构建 SQLite FTS5 Trigram 全文索引，并提供独立限时正则分页模式。 |
| **长期分析中心** | 提供日/周/月/年周期报告（自然周期环比与同期进度）、24 小时分时段趋势、多场与跨房观众重叠对比、观众画像（跨房足迹、自定义日期筛选、完整大航海/SC 展开）以及热词/表情梗史趋势。 |
| **多格式导出 & 隔离预览** | 周期报告、多场/跨房对比与观众画像支持导出 **JSON**、**Markdown** 与离线 **2× PNG** 长图；支持一键生成隔离演示数据的只读预览模式（无需登录账号）。 |
| **本地安全 & 自动备份** | 数据全部保存在本机 SQLite；账号凭据优先使用 Windows DPAPI 加密；支持按份数/容量自动备份轮转并保护手动快照；局域网端口默认只读并强制校验 Token。 |

---

## 快速开始

### 1. 环境要求

- **操作系统**：Windows x64
- **Node.js**：`>= 24.8.0`（推荐使用 **Node.js 26 x64**，内置 `node:sqlite` 与原生 SEA 构建）
- **Rust / Cargo + Tauri CLI + NSIS**（仅打包桌面客户端与安装程序时需要）

### 2. 安装依赖并本地启动

```powershell
git clone https://github.com/Madeline931/BilibiliLiveToolbox.git
cd BilibiliLiveToolbox
npm ci
npm start
```

> 服务默认监听本机回环地址并在浏览器打开控制台。如需体验只读模拟数据（不触碰真实归档），可构建隔离预览版：
> ```powershell
> npm run build:preview
> .\src-tauri\binaries\BiliPreview.exe
> ```

### 3. 安装浏览器联动脚本（ScriptCat）

1. 在 Edge 或 Chrome 中安装 **ScriptCat（脚本猫）** 扩展。
2. 导入仓库根目录的 `bilibili-live-toolbox.user.js`。
3. 打开任意 B 站直播间，在右侧/悬浮面板的「本地桌面同步」卡片中配对本地服务端口与 `sync-token`，即可实现实时联动与历史同步。

### 4. 构建桌面端与 Windows 安装包

```powershell
# 重新生成联动用户脚本（基于 original-v1.5.3.user.js 补丁链）
node scripts/patch-userscript.cjs original-v1.5.3.user.js
node --check bilibili-live-toolbox.user.js

# 单独构建 Node SEA 后端 sidecar
npm run build:sidecar

# 构建完整 Windows x64 安装包（需 Rust 工具链与 makensis.exe）
npm run build:windows
```

---

## 本地数据目录与隐私安全

- 默认用户数据目录为 `%LOCALAPPDATA%\BilibiliLiveToolbox`：
  - `archive.sqlite`：本地归档数据库（弹幕、礼物、SC、大航海、场次、快照、事件、笔记与书签）
  - `account.enc`：加密保存的登录状态（优先 Windows DPAPI）
  - `sync-token`：本机与脚本猫/局域网面板通信的随机配对密钥
  - `backups/`：手动与自动备份快照目录
- **全部数据仅保存在本机**，不会上传至任何第三方服务器。
- 导出 JSON / Markdown / PNG 报告可能包含所选范围内的观众昵称与 UID，对外分享前请自行检查。
- 切勿将测试或实验脚本直接指向正式归档目录；自动化测试请始终使用临时目录、空账号与随机回环端口。

---

## 统计口径说明

- **时间与周期**：统一使用北京时间，周一为每周起点；开播场次按开播时间计入，弹幕与消费按事件时间计入，跨日直播按周期分摊时长。明确停播区间会从有效时长中扣除，采集断档单独记录；推断结束时间会标为「估算」。
- **环比与同期进度**：自然周期环比对比完整上期；同期进度将当前未结束周期与上期相同进度对齐（月底与闰日按上期可用日期截断）；上期为零且本期增长时显示「新增」。
- **营收与付费**：归档营收按本地记录的人民币面值统计，实际结算以平台为准；付费人数按正金额去重（可能包含未发言的付费用户，因此付费/发言人数比值可超过 100%）。
- **观众身份与留存**：新观众指首次在本房间归档中发言的已知 UID；上期留存率为两期共同发言 UID 数除以上期发言 UID 数；匿名或掩码占位不计入身份统计。
- **采样与缓存**：个人热词与表情最多分析最近 20,000 条弹幕，基础统计覆盖全部匹配事件；大库历史场次内容榜与 FTS5 索引均在后台渐进补齐，不阻塞启动。

---

## 开发与测试

```powershell
# 运行主测试套件（Node 内置 test runner）
npm test

# 运行专项审计脚本
node tests/audit/extra.cjs .
node tests/audit/multi.cjs .
node tests/audit/recovery.cjs .
node tests/audit/ws.cjs .
```

- 架构设计、模块入口、API 契约与缓存策略详见 [HANDOVER.md](HANDOVER.md)。
- 实测与验收记录详见 [VALIDATION.md](VALIDATION.md)，早期历史版本文档归档于 [docs/](docs/)。

---

## 版本演进概览

本仓库完整保留了项目从早期单功能脚本到桌面归档分析系统的演进标签：

- `v0.1.0` – `v0.4.0`：早期独立油猴/脚本猫套件（表情增强、自动点赞、弹幕统计、活动提醒）
- `v1.0.1` – `v1.5.3`：四合一统一控制面板单文件脚本，逐步加入礼物/SC 本地历史与导出
- `v1.6.0` – `v1.6.8`：引入 Tauri + Node.js 本地 SQLite 归档桌面端、脚本猫双端同步协议、事务级墓碑删除、大库优化与无损迁移演练
- `v1.7.0` – `v1.9.5`：三通道只读查询架构、隔离预览模式（`BiliPreview`）、冻结备份核验（`BiliFrozenCheck`）与原生启动握手重构
- `v2.0.0` – `v2.0.5`：长期分析中心正式上线（日/周/月/年周期报告、多场/跨房对比、观众画像、图表防碰撞与边界修复）
- `v2.1.0`：新增实时快照、多房监控墙、场次事件、笔记与书签打轴、FTS5 全文检索、热词/表情梗史、多格式报告导出、自动备份轮转与全面 UI 精修

---

## 开源协议与致谢

- 本项目以 **GNU General Public License v3.0（GPL-3.0）** 开源，完整条款见 [LICENSE](LICENSE)。
- 第三方依赖与运行时许可证分别归档于 [THIRD-PARTY-LICENSES.txt](THIRD-PARTY-LICENSES.txt) 与 [NODE-LICENSE.txt](NODE-LICENSE.txt)。
- 浏览器脚本部分基于并整合了早期开源/社区脚本思路与实现（`@author Merged & Redesigned (大D老师 / Yiero / emote-lab)`），特此致谢原作者。
