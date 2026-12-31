# 架构整理第一批：职责提取

日期：2026-12-29。状态：代码已完成，验收结果见下文。范围依据：本次代码审查与用户授权的第①批。保留当前分支和已有未提交修改，不自动提交。

## 本批任务

1. 将 loop 中的系统指令原样提取到 `runtime/prompt.ts`；运行预算定义提取到 `runtime/policy.ts`，保留现有导出和限制值。
2. 将 `agentProject.ts` 末尾 HTTP 注册移到 `routes/agent.ts`，由 `serverApp.ts` 显式装配，顺序仍在 JSON 中间件之后。
3. 将 applicationContext 中的分镜 schema、规划规则与本地 Qwen 请求归入 `modules/storyboard`；全部调用方改为从业务模块导入。
4. 将画布与助手中的 Agent 请求集中到 `api/agent.ts`，保留请求路径、方法、参数和错误回退文案。
5. 跑 Prompt／Agent／分镜回归、类型检查、构建；审查差异并记录实际结果与下一步。

## 执行记录

- 基线：分支 `refactor/app-routes-and-directories`；三份 Agent／Tools 文档已有修改，applicationContext 有换行格式差异，均保留。
- 范围裁定：本批为纯提取，不是总方案 P1B 整体完成；不提前实施 tools／skills 包迁移、问答、新运行协议或存储格式。
- 验证裁定：复用现有行为测试；新增 Prompt 固定期望文本测试与 API 客户端的 URL 编码、HTTP 方法和错误回退测试，不为普通转发另建镜像测试。
- 并行代理接口返回 `unsupported call`，本批由当前执行者完成并自审，不记为独立评审。

## 已完成的模块边界

| 内容 | 当前实现 | 本批边界 |
| --- | --- | --- |
| 系统指令 | `apps/server/src/modules/agent/runtime/prompt.ts` | 纯函数，输入只有 hasActions 和技能目录；导出版本 1，不改发给模型的正文 |
| 循环预算 | `apps/server/src/modules/agent/runtime/policy.ts` | 普通／可执行工具循环的原额度；loop 继续兼容导出 agentLoopLimits |
| Agent HTTP | `apps/server/src/routes/agent.ts` | 原 28 项路由注册迁出管理器；serverApp 在原 JSON 中间件之后显式装配 |
| 分镜协议 | `apps/server/src/modules/storyboard/schema.ts` | 规划、确认 Schema 和 StoryboardShot 类型 |
| 分镜规划 | `apps/server/src/modules/storyboard/planning.ts` | 原启发式规划和连续性逻辑；函数正文保持 |
| Qwen 接入 | `apps/server/src/modules/storyboard/adapters/h3Storyboard.ts` | 原风格映射、请求、查询和错误处理；不改供应商协议 |
| 前端 Agent API | `apps/web/src/api/agent.ts` | 画布和助手改用具名方法；集中编码项目／引用／会话 ID、方法和错误回退 |

applicationContext 移出约 330 行业务实现，Agent 管理器不再导入 Express。助手中的 Agent fetch 已集中；读取项目文件内容仍走原文件接口。本批不改变 settings、工程／画布存储格式和生成恢复行为。Prompt 版本记录到 attempt／上下文清单仍随后续运行模型改造交付。

## 验收结果

| 检查 | 实际结果 | 证据 |
| --- | --- | --- |
| 修改前 Agent／分镜基线 | 79 通过，0 失败 | `.cache/architecture-step1-baseline.log` |
| 全仓现有测试与新增测试 | 543 通过，0 失败，67 文件，3821 次断言 | `bun test apps/server/test apps/web/test apps/desktop/test`；`.cache/architecture-step1-tests.log` |
| Web／Server 类型检查 | 通过 | `bun run typecheck`；`.cache/architecture-step1-typecheck.log` |
| 桌面类型检查 | 通过 | `bun run typecheck:desktop`；`.cache/architecture-step1-desktop-typecheck.log` |
| Web／Server 构建 | 通过；Vite 仍提示产物超过 500 kB | `bun run build`；`.cache/architecture-step1-build.log` |
| 路由浏览器 smoke | 7 项通过 | `bun apps/web/test/routes-smoke.ts`；`.cache/architecture-step1-routes-smoke.log` |
| 统一助手浏览器 smoke | 8 项通过，无浏览器异常 | `bun apps/web/test/unified-assistant-smoke.ts`；`.cache/architecture-step1-assistant-smoke.log` |
| 迁移等价核对 | OpenAI／Anthropic × hasActions 两分支共 4 个实际 HTTP 请求的 system 文本与迁移前一致，工具名及 Schema 一致；分镜函数正文和 Agent 注册项一致 | `.cache/architecture-step1-verify.ts` |

Prompt 测试先因新模块不存在失败，提取后通过；API 测试先因新方法缺失失败，集中封装后通过。浏览器和媒体测试使用临时项目、本地模型夹具与已有 FFmpeg 路径；未调用收费模型、未打包 EXE、未发布。

## 后续进度：P0／P1A 的运行与写入基础

后续以 [Agent 总方案](../architecture/agent-runtime-redesign.md) 第 6、7、14 节为边界，拆为 2A／2B 两个变更集。2A 验收记录见 [第二批计划](2026-12-29-architecture-step2a.md)，2B 统一画布命令的实现、限制和最终验收见 [2B 计划与记录](2026-12-29-architecture-step2b.md)。两批共同构成当前写入基础；这不代表 P1A／P1B 或完整 Agent 改造全部交付。

### 2A：项目写入归属与 Agent 统一状态提交（已实施）

1. 盘点所有启动恢复、HTTP、Agent、生产、任务回写、项目文件与抽帧写入口，固定数据目录锁／项目锁、控制目标和恢复判定的契约及夹具（P0）。
2. 在 `infrastructure/projectOwnership.ts` 建立数据目录／实际项目路径的独占写入归属。取得归属后才初始化迁移和恢复，覆盖不同数据库打开同项目及 Windows 路径别名；不以锁文件存在、PID 或时间戳代替互斥。
3. 新建 `modules/agent/stateStore.ts`，迁入当前 read／persist／upgrade 的存储职责。业务读写统一经过项目提交入口；禁止异步等待后用旧完整快照覆盖新状态。首期保持每项目单 worker。
4. 按总方案准备候选副本，在 SQLite 事务中保存状态、提交修订、回执和索引时间，再替换项目副本；数据库为在线提交点，副本失败展示待同步并暂停后续副作用。
5. 停止／恢复／阶段确认接入明确 project／conversation／canvas／run／attempt 及版本目标；不从“当前最新任务”补齐过期命令，不把恢复当确认。
6. 在隔离数据中注入候选准备失败、事务失败、数据库提交后副本替换失败、停止与异步返回竞争，验证无重复生成、无旧状态覆盖。

2A 验收：双实例竞争只有一个可写；失败后能明确判定是否提交；相同请求可核对原回执；未知媒体提交不重发；旧停止请求无法影响新任务。所有路径和锁实现的 Windows 行为有真实双进程证据。

### 2B：统一画布命令与全部写入者接入（已实施；最终验收记录见 2B 计划）

1. 新建 `modules/canvas/canvasStore.ts`、`canvasCommands.ts`、`canvasService.ts`：画布队列、文档修订、commandId、输入指纹、原子替换与持久回执。
2. 实现总方案的 prepared → 文档与 writeCommit 同次替换 → applied 协议；重启在接收新写入前核对未决命令，无法证明时标 unknown 并冻结该画布写入。
3. 将 routes/canvases、Agent 提案／投影、production.syncCanvas、generationTaskControls、videoReworks 和后台结果全部接入；首次新建画布和导入路径也纳入盘点，不能遗留现有文档的直接覆盖入口。
4. 前端 `api/canvas.ts`、`saveQueue.ts` 与画布保存携带 expectedDocumentRevision 和稳定 commandId。409 保留人工草稿；后台只合并所属节点的业务字段。
5. 验证人工保存与结果到达竞争、响应丢失重试、准备／替换／回执三个窗口崩溃、重启恢复及未知文档状态。

2B 验收：人工最新位置／标题不被后台旧快照覆盖；生成结果可正确合并或明确待处理；同一命令只产生一次业务效果；原子替换和命令回执分别有故障证据。项目协议或画布版本变更继续遵守总方案的独立预览／项目副本策略。

2B 最终验证：全量 568 通过、0 失败，73 文件、3944 次断言；Web／Server 与 Desktop 类型检查、构建均通过；路由浏览器 smoke 7 项、统一助手 smoke 8 项通过。具体命令、日志、兼容边界与平台限制见 [2B 验收结果](2026-12-29-architecture-step2b.md#验收结果)。

### 后续顺序

资产绑定快照与首尾帧校验已在第三批提取到 `modules/canvas/assetBindings.ts`、`generationInputs.ts`，任务输入／签名规则由 `taskInputs.ts` 共享，stateStore 提供窄读取接口；媒体／production 不再通过 agentProjects 回调解析输入。第三批证据见 [第三批记录](2026-12-29-architecture-step3.md)。第四批已提取媒体供应商适配器，任务幂等、派发权限、状态与结果持久化仍归 modelMedia，当前全量 571 项通过，见 [第四批记录](2026-12-29-architecture-step4.md)。下一步拆前端 composable，最后继续 Tools／Skills／提问器等完整 P1B／P1C。

未解决项：Agent 管理器其余职责、全局状态与默认值重复及前端状态归属仍待后续批次。画布正式写入者已在 2B 统一，输入解析的反向依赖已在第三批移除；底层兼容回退、跨存储受控导入及 Unix 锁实测等限制见 2B 记录。Vite 大包警告列为后续前端性能任务，不在本批混入分包调整。
