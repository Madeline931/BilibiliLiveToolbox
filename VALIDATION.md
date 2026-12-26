# v1.6.8 归档维护验收记录

2026-12-27，Windows x64，Node 26.14。以下数据来自隔离测试。当前环境无法打开现用 v1.6.6 的数据库，尚无该库的备份和验收结论。

- 项目测试 122 项，含 5 项新测试。覆盖 WAL 中已提交和未提交事务、源库与备份内容不变、两次打开、错误输入、权限与并发、独立命令行及 Windows 双击入口。
- 独立脚本分别通过 9、8、16、13 项检查。这 46 项与项目用例存在重叠。恢复检查仅在 coverage 和 interrupt 分支模拟鉴权与业务帧，open 负例保留零帧。
- 通过 v1.6.6 建表并生成 88 场、220 万条弹幕、35,200 条消费记录。写入过程中独立备份通过快速校验。写入完成后对 1,695,748,096 字节模拟库执行 all，用时 117.69 秒。快照完整性正常，两次打开均通过 8 张表的指定字段核对。诊断保留预设的 7 场未结束和 176 条未归场记录。详见 validation/simulated-166-to-168.json。实际库大小和数据分布不同。
- npm run build:sidecar 编译后，在隔离目录与临时端口启动后端，通过三个维护操作的 HTTP 测试。未构建或安装 Tauri 桌面安装包，未在真实直播中验收新版界面。脚本猫重复生成哈希一致。

---

# Bilibili Live Toolbox v1.6.7 验收记录

升级基线：v1.6.6（2026-12-08 修订版）。设计依据：`BilibiliLiveToolbox-v1.6.7-Design-Review.md`。全部数据库、双端同步、采集恢复、写入异常和老库迁移测试均在内存数据库、隔离 `fake-indexeddb` 与临时目录中完成；未修改正在运行的 v1.6.6 程序、真实用户数据库、账号凭据或 Windows 开机自启注册表。

## 1. 自动化回归总览

2026-12-27 在隔离副本中使用 Node.js v26.14.0 执行 npm test 和脚本语法检查。

- **117 项通过，0 失败，0 跳过**。新增 tests/recovery-history.test.cjs 的 8 项测试。
- 多次恢复独立检查 multi-checks 共 13 项通过。模拟两次停播后仅发送最终快照，结束时间从第 10 秒正确更新到第 800 秒，保留第 10 至 310 秒和第 400 至 700 秒两段停播。空库转发保留凭据，接收浏览器能恢复为 LIVE。
- 完整保留原有 81 项基线测试（`backend` / `bridge` / `ui161` / `v161`–`v166`，其中 `bridge.test.cjs` 与 `v163.test.cjs` 同步适配 IndexedDB v5 版本号）。
- `tests/v167.test.cjs` 共 **28 项专项与多轮边界验收**（18 组基础验收 `S01–S06`、`Y01–Y04`、`C01–C04`、`P01–P02`、`F01`、`M01` + 二轮补测 `R1–R6`、`F2`、`Y05`、`Y06`、版本号一致性 + 三轮补测 `R7`、`F3`、`F4`、`Y07`、`Y07b`、`Y08`、`Y09`、`Y10` + 四轮补测 `F5–F7`、`W1–W10`、`D1–D3` 与单场多次断流 `offlineIntervals`）。
- 独立复核脚本：`extra-checks` **9 / 9 PASS**；`recovery-checks`（注入新 `markWsAuth`/`markWsFrame` 信号于 `coverage`/`interrupt`，`open` 负例保持零帧）**8 / 8 PASS**；`ws-checks` **16 / 16 PASS**；`patch-userscript.cjs` 重新生成产物的 SHA256 哈希完全一致。

## 2. v1.6.7 18 组专项验收结果

| 编号 | 验收场景 | 验证结果与证据 |
|---|---|---|
| **S01** | 断流 5 分钟恢复后在第 600、606、900、7500 秒结束 | ✅ 终值准确更新为最终结束时刻，断档区间保留，恢复后弹幕与覆盖区间均不截断 |
| **S02** | 直播 100 → 推断观察 1000（估值 100）→ 离线补传 105 → 有效恢复 1200 | ✅ 105 离线心跳保持 `INFERRED_ENDED`（`endedAt=0`）；1200 有效恢复进入 `LIVE` 且 `endedAt` 清零 |
| **S03** | 空证据、同毫秒冲突、旧恢复凭据重放、裸布尔标记、未来时钟跳变 | ✅ 空证据为 `UNKNOWN` 且 `active=false`；同毫秒 `ENDED > INFERRED_ENDED > LIVE`；裸布尔与旧凭据重放被拒；>120 秒未来时间隔离并记入 `scene_events` |
| **S04** | 同场离线 3 小时多样本恢复、短暂残留、已存在更新场次 | ✅ 连续 6 秒轮询不满足 60 秒跨度；≥60 秒 + WS 鉴权业务帧通过恢复并仅归并核实窗口未归场记录；存在更新场次时阻止复活但保留合法历史 `coverage` |
| **S05** | 生成脚本各证据采集路径 | ✅ 持续在播轮询停播生成确认 `endEvidenceAt`；关页重开 `entry.live=null` 与下一场补关生成 `INFERRED_ENDED` 且 `estimatedEndedAt` 受下一场开播时刻约束 |
| **S06** | 10 分钟直播中断 45 秒 | ✅ `Queries.coverage` 精确计算覆盖率 **92.5%**（`555/600`），`exactGaps` 保留 45 秒缺口，界面折叠短间隙不改变 `ratio` |
| **Y01** | 双端证据反序、乱序、重复回放 | ✅ 最终状态、`endedAt`、`coverage`、`titleHistory` 完全收敛一致；重复写入不新增 `scene_events` |
| **Y02** | 首次全量场次拉取中断恢复、同键新上传、远端不回传 | ✅ 拉取失败游标不推进，重试后落盘 `desktopSyncMeta` 游标且 `desktopOutbox` 为 0；旧回执 `nonce` 不删同键新版本 |
| **Y03** | 新桌面配旧脚本、新脚本降级旧桌面、删除后离线回放 | ✅ 旧脚本 `counts` 含 `same`；旧桌面无 `sceneCursor` 能力时自动降级不写游标；整场删除清理 `scene_events`，离线回放不复活场次也不再生审计事件 |
| **Y04** | 礼物 DOM↔WS 双向顺序、大航海订单键晋升 | ✅ 最早有效 `(receivedAt, receivedSource)` 成对保留；业务 `source`、定价、去重与别名无退化 |
| **C01** | 重复场次/弹幕、墓碑拦截、连击汇总被明细替换 | ✅ 幂等与墓碑拦截返回 `same`，不递增 `roomVersion` / `scene_data_versions` / `revision`；连击汇总被删后源/目标场次均递增版本 |
| **C02** | 显式 `unassigned`、缺省 `sceneId` 自动归属、同键弹幕 A→B 迁移 | ✅ `unassigned` 不清无关场缓存；自动归属失效目标场；A→B 迁移同时失效 A、B（重建 `Queries` 后仍为 0/2），未受影响 C 保持缓存命中 |
| **C03** | 已结束场次 5000 条后迟到 1 条 + 异步旧结果回填竞态 | ✅ 取消历史场 10 秒旧缓存复用，立即显示 5001 并持久化跨重启；`writeSceneCacheIfCurrent` 拒绝过时 5000 回填 |
| **C04** | 删除、词典变化、短号合并、场次迁移与跨场次统计交错 | ✅ 短号迁移后独立发言人数去重准确，词典与删除即时生效，跨场次快照校验防漏算与重算 |
| **P01** | 稀疏榜单跨扫描预算分页 + 双向空页非空 `next` + 前端 `pagedFeed` | ✅ 倒序/正序空页均保留服务器 `next` 游标并完整翻出稀疏匹配；前端空 `later` 页保持「加载更晚」可见并使用独立 `Later` 游标 |
| **P02** | `limit-1`、`limit`、`limit+1` 截断边界与自定义时间窗 | ✅ 仅严格超过样本上限时返回 `truncated: true`，且 `total` 保持完整全场计数；自定义窄时间窗不误报截断 |
| **F01** | 写锁退避、内存封顶、JSONL 备用落盘、备用失败告警、单条拒绝、恢复重放 | ✅ 退避期无逐条重试风暴；超限落盘 JSONL 恢复后幂等重放且金额无重复；备用失败显式告警；单条拒收不回队 |
| **M01** | v1.6.6 老库升级、重复重开幂等、只读诊断 | ✅ 升级保留原 `endedAt`/覆盖/金额，标记 `legacy-unknown`，清理旧版 `cacheVer=1` 缓存且不为历史弹幕伪造 `receivedAt`；重复打开 `revision` 零变更；`inspectArchive` 正确输出四档越界与未归场分类 |
| **R1–R3** | 冷启动 3.5 小时未结束场次、仅 `op=8` 鉴权帧不通过、鉴权前 59 秒不虚增覆盖 | ✅ 引入 `liveConfirmedSceneId` 修正冷启动绕过；分离 `authenticatedAt`、`lastBusinessFrameAt`、`coveredFrom` 与 `verifyingCoverage`，仅记录真实鉴权后业务覆盖区间 |
| **R4–R6** | 缺失 `targetEndId`、`targetEndAt+1ms` 错 ID、验证窗早于/截至下播瞬间 | ✅ `validateRecoveryProof` 严格校验 `targetEndId === closed.id`、`targetEndAt === closed.at` 及 `from > closed.at && to > closed.at`，全部返回 `rejected: true` 与稳定原因码 |
| **F2** | `SQLITE_FULL` 下 `stop()` 退出兜底、多房间异常隔离、原子 JSONL 重放 | ✅ `saveScene` 失败不阻断队列备用落盘；单房间失败不阻断其余房间；JSONL 重放通过 `.tmp` + `fsync` + `rename` 原子替换；`app.close()` 记录并输出 `unsavedCount` |
| **Y05–Y06** | 脚本猫独立恢复闭环、`sceneFor` 防护、连续停播不刷 `inferredAt` | ✅ 未完成核实时 `sceneFor` 返回 `unassigned` 不分配给旧 `ENDED` 场次；WS 在线 + ≥60s 跨度可完成超 10 分钟同场恢复；已 `INFERRED_ENDED` 场次连续停播轮询不重复刷新 `inferredAt` |
| **版本统一** | 全仓元数据与安装器版本号 | ✅ `package.json`、`package-lock.json`、`src-tauri/Cargo.toml`、`src-tauri/Cargo.lock`、`src-tauri/tauri.conf.json`、`scripts/installer.nsi`、`bilibili-live-toolbox.user.js` 全部统一为 `1.6.7` |
| **R7 / F3–F4** | 桌面端已鉴权+心跳恢复延续采集、备用文件 `.tmp` 更新失败向上退避与 321 条分批重启补写 | ✅ 桌面端验证后延续真实覆盖区间；`_replaySpill()` 不吞 `.tmp` 替换异常，`flush()` 返回 `{ ok: false }` 并进入退避；解除故障后 150+150+21 分批补写 321 条唯一弹幕并清理备用文件 |
| **Y07–Y10** | 脚本猫真实 `op=8` 鉴权 + `op=3/5` 业务帧校验、`PREPARING` 重置核实、恢复覆盖与补归边界 | ✅ 仅 WS `open` 零帧无法恢复且不能带回桌面端；`PREPARING` 立即清空 `entry.verifying` 与 `liveConfirmedSceneId`；恢复后覆盖率不再吞入 300s 停播段，`adoptPending` 严格仅补归核实窗口内弹幕 |
| **W1–W10 / D1–D3** | 双端 `offlineIntervals` 持久停播区间、严格 `code === 0` 与按连接鉴权、休眠跳时重置核实 | ✅ 二进制 `op=8` 仅显式 `code === 0` 确认鉴权（非 JSON / `{}` 均拒绝）；按 WS 实例追踪鉴权与业务帧（关闭已鉴权连接立即失效）；核实间隔 `>45s` 或业务帧陈旧 `>38s` 重置核实；`offlineIntervals` 持久化并单调合并（支持多次断流），脚本后续轮询及桌面三种同步顺序（已有结束场/空库首次/先弹幕后场次）均保留停播等候弹幕为 `unassigned` |
| **F5–F7** | 备用文件读失败退避与启动读取失败自动补写 | ✅ `_replaySpill()` 与 `_countSpillLines()` 不再吞读异常，读取失败返回 `{ ok: false }` 触发退避且不推进 `lastWriteOkAt`；启动时若备用文件暂不可读保留积压标记，恢复可读后自动完整补写并清理备用文件 |

## 3. 交付边界与后续步骤

- 本轮已完成 v1.6.7 全部代码与五轮边界修复、生成版联动脚本同步（`bilibili-live-toolbox.user.js` 语法检查通过、SHA256 确定性一致且 `@version 1.6.7`）、文档更新与 117 项自动化回归 + 9/9 + 8/8 + 16/16 + 13/13 独立边界检查全部通过。
- 遵循设计稿第 7 章发布门槛：**未替换 `<INSTALL_DIR>\BilibiliLiveToolbox` 运行中版本，也未对真实数据库执行任何历史修复操作**。
- 后续部署前可在停播窗口建立真实数据库只读冻结副本，通过 `GET /api/diagnostics/scenes` 核对基线差异表并执行 `npm run build:sidecar` 生成新版 `toolbox-server.exe`。
