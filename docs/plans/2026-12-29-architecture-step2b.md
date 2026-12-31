# 第二批 2B：统一画布命令与写入者

状态：主要实现已落地，最终验收通过。承接 [2A](2026-12-29-architecture-step2a.md)，保留分支 `refactor/app-routes-and-directories` 与现有工作区，不自动提交。

## 契约与执行顺序

1. 建立 canvasStore／canvasCommands／canvasService，保存 prepared／applied／aborted／unknown、输入指纹、前后文档指纹与回执。候选文件 flush 后保存 prepared，正式文档与 writeCommit 同次原子替换，最后提交回执。
2. 先写故障和版本竞争测试，再实现恢复。重启发现精确 before 状态则中止未执行命令；精确 after 标记则补回执；不能证明则 unknown 并冻结该画布。候选保留，不自动重放未派发业务。
3. HTTP 保存必须有 commandId／expectedDocumentRevision；前端失败重试保留原请求，409 保留草稿。后台变换从最新文档读取，只改业务所属字段。
4. 接入 Agent、production、任务控制、审片重做、创建和导入。检查无应用级直接覆盖入口；启动恢复先于 Agent／生产后台恢复。
5. 验证故障窗口、响应丢失、人工与后台竞争、类型检查、构建及浏览器。

## 实施裁定

- Ruling: 沿用同步调用链，画布变换和文件／SQLite 提交不包含 await，在每画布不可重入临界区内顺序执行；媒体工作在外部等待。避免为了队列把所有业务改为异步，同时提供同等顺序保证。
- Ruling: 恢复 prepared 且仍为 before 的命令记 aborted，不自动继续候选；用户以新 commandId 重新发起。无法确认原运行仍有授权时不会隐式执行。
- Ruling: 启动只核对已登记及未决画布；旧无标记文档首次接入以 revision 0 登记，保留文档内容；带未知新标记的文件不能当旧文档重新登记。
- Ruling: 并行代理接口返回 unsupported call，实施者自审不算独立评审。

## 任务记录

- 盘点：HTTP PUT；Agent sync／提案／资产绑定；production.syncCanvas；generationTaskControls.publish；videoReworks.publish；projectCreation；applicationContext.createCanvasRecord／importProjectCanvases；database legacy 首次导出。
- 实现画布提交内核、全部正式服务写入者接入、前端冲突草稿与启动恢复。旧数据库迁移与新建画布先登记初始化意图，登记事务结束后再提交画布，避免把文件替换包在外部 SQLite 事务中。
- 验收中修复桌面旧测试夹具缺少画布命令／文档版本，以及 production 单镜默认标签的兼容问题。旧全量日志包含失败，不能作为最终通过证据。
- 上一轮全量中媒体输入测试发生 30 秒超时；该文件独立复查 31 项通过。最终结果以本批下文记录的全量日志为准。

## 已实现的模块边界

| 模块 | 当前职责 |
| --- | --- |
| `modules/canvas/canvasCommands.ts` | 校验 commandId／expectedDocumentRevision，生成内部命令标识；HTTP 层强制要求客户端提供两者 |
| `modules/canvas/canvasStore.ts` | canvas_heads／canvas_commands／canvas_storage_identity，内容指纹、提交头、候选文件 fsync 与 rename、固定回执及未决恢复 |
| `modules/canvas/canvasService.ts` | 每画布不可重入同步临界区；完整保存、读取最新文档后变换、创建与恢复；拒绝异步变换回调 |
| `modules/agent/agentProject.ts` | 画布提案、投影和绑定走服务；与画布相关的 Agent 状态作为持久 effect，利用 canvasCommandReceipts 去重并走 stateStore 提交 |
| `infrastructure/applicationContext.ts`、`runtime.ts` | 装配统一服务；恢复初始化意图与画布命令后，再启动 Agent、任务中心和 production 后台恢复 |
| `infrastructure/projectStorage.ts` | 打开／导入前检查画布存储与登记身份，拒绝其他数据库或未登记提交头静默接管 |
| `api/canvas.ts`、`pages/canvas/saveQueue.ts`、画布页面、`lib/uiStorage.ts` | 稳定命令与版本、响应丢失重试、冲突保留草稿、浏览器／桌面草稿持久化和下载入口 |

画布候选文件和正式目标位于同一目录。内容和 `meta.writeCommit` 一次替换；提交头携带 storageId／projectId／canvasId／commandId／commitId／documentRevision／contentHash。恢复核对完整提交头与内容指纹，不只比较内容或修订数字。候选已准备但未替换时中止命令；替换后回执未写入时补登记；证据不匹配时保留 unknown 并拒绝继续写入。

关联 Agent 状态先在画布命令中保存 effect，文档替换后交给 stateStore。状态提交或副本同步失败时，画布命令保持未决，暂停后续写入；恢复先修复副本，再按命令回执判定 effect 是否已生效，不重复应用。

## 正式服务写入者接入

| 写入者 | 接入与边界 |
| --- | --- |
| `routes/canvases.ts` | PUT 使用 canvasService.save；同 commandId 原样重试返回原回执，改内容或版本冲突；旧缺字段写请求返回 409 |
| Agent 提案／投影／资产绑定 | 提案和绑定关联状态 effect；投影从最新磁盘文档变换，统一维护画布修订 |
| `production.syncCanvas` | 从最新文档合并结果、进度和版本，保留人工节点位置、提示词及自定义标签；默认单镜标签保持兼容 |
| `generationTaskControls`、`videoReworks` | publish 使用最新画布变换，按各自职责合并结果与版本 |
| `projectCreation`、空白／图片项目和新画布 | 正式创建及初始内容提交使用 canvasService；初始化意图可在重启继续核对 |
| `importProjectCanvases`、旧数据库迁移 | 旧无标记文档登记 revision 0；旧数据库导出走统一创建协议，保留旧表与备份；不重建未知身份文档 |

GET 保留旧客户端响应形状，只有 `X-Canvas-Commands: 1` 才返回提交元数据。新的前端保存队列在响应丢失时先重试原快照、原 commandId 和原预期版本，再提交后续编辑；409 时保留当前草稿，提供“重试保存”“下载草稿”“保留草稿并载入最新版本”。载入最新版本前先持久化草稿，刷新后仍可下载核对；不自动把冲突草稿覆盖到新版本。

## 验收结果

| 检查 | 实际结果 | 证据 |
| --- | --- | --- |
| 画布内核与 API、写入竞争、伪造提交头、关联 Agent effect | 全部通过，计入下方全量结果 | `.cache/architecture-step2b-acceptance-tests.log`；canvasStore／canvasCommandsApi／canvasWriters 测试 |
| 创建、资产、任务控制、审片重做、旧数据库迁移与项目锁 | 全部通过，计入下方全量结果 | `.cache/architecture-step2b-acceptance-tests.log`；对应服务集成及 projectOwnership 测试 |
| 保存队列、UI 草稿、桌面 persistence | 全部通过，计入下方全量结果 | `.cache/architecture-step2b-acceptance-tests.log`；canvasSave／uiStorage／persistence 测试 |
| Web／Server 类型检查 | 通过 | `.cache/architecture-step2b-final-typecheck.log` |
| Desktop 类型检查 | 通过 | `.cache/architecture-step2b-final-desktop-typecheck.log` |
| Web／Server 构建 | 通过；Vite 仍提示产物超过 500 kB | `.cache/architecture-step2b-final-build.log` |
| 路由浏览器 smoke | 7 项通过 | `.cache/architecture-step2b-final-routes-smoke.log` |
| 统一助手浏览器 smoke | 8 项通过，无浏览器异常 | `.cache/architecture-step2b-final-assistant-smoke.log` |
| 最终全量测试 | **568 通过，0 失败，73 文件，3944 次断言** | `bun test apps/server/test apps/web/test apps/desktop/test --timeout 30000`；`.cache/architecture-step2b-acceptance-tests.log` |

故障注入覆盖 candidate／prepared／replaced／receipt 窗口、伪造提交头、关联 effect 失败和幂等回执；竞争测试覆盖人工位置／标签／提示词与 production 结果合并、过期人工快照拒绝。全量测试的旧日志曾记录媒体输入测试超时；该文件单独复查为 31 项通过，随后重新执行的最终全量为 568 项通过、0 失败，因此旧日志不再作为最终证据。

## 当前限制

1. Windows 本机磁盘锁与原子替换已有验证；Unix flock 分支尚未在 Unix 环境实测。不承诺网络盘或跨机器共同写入。
2. 跨数据库项目仍拒绝接管；受控导出／导入、项目身份重映射尚未实现。历史客户端不识别新锁与提交协议，继续遵守总方案的隔离副本和独立预览边界。
3. `writeCanvasDocument` 仍保留在底层 workspace 工具及未注入 canvasService 的兼容分支中。正式服务装配已为 Agent、production、任务控制和审片重做注入服务；不能把兼容构造接口当作另一套正式写入口。
4. `createApp` 仍是低层同步组装接口，调用方负责归属锁与生命周期；网页及桌面正式入口使用 `startServer`。启动核对发现无法恢复的画布时会阻止该服务启动后台任务，不提供独立的只读恢复 UI。
5. 保留候选文件与命令回执；清理策略尚未实现。fsync 候选文件和 rename 不等于完成了断电耐久性验收，本批故障证据针对进程崩溃窗口与请求中断；未做断电或物理磁盘故障试验。
6. 草稿当前通过一个带项目／画布身份的 UI 存储槽保留，提供下载核对，尚未实现多画布冲突草稿库或自动三方合并。通用浏览器 smoke 不等于新增冲突按钮全部交互已单独验收。
7. Vite 超过 500 kB 的构建提示仍在。协作代理接口返回 `unsupported call`，本批为实施者自审，不能记作独立代理评审。未调用收费模型、未打包 EXE、未提交或发布。

## 后续进度：资产绑定与生成输入规则已提取

以下后续事项已在 [第三批](2026-12-29-architecture-step3.md) 实施并验收，最终全量 569 项通过。[第四批](2026-12-29-architecture-step4.md) 随后完成媒体适配器边界，当前全量 571 项通过；下一步拆前端 composable。第三批记录保留具体接口、兼容限制及一次资产浏览器 smoke 保存冲突的复查结果。

本批之后按以下顺序推进，参考 Toonflow 的业务服务与运行时分层，继续保留 H3 现有媒体服务及桌面入口：

1. 新建 `modules/canvas/assetBindings.ts`：迁出 Agent 管理器中的绑定解析、绑定版本与引用快照规则。通过窄读取接口取得当前资产，不让新模块依赖 Agent 管理器；绑定写操作继续使用 canvasService 与关联 effect。
2. 新建 `modules/canvas/generationInputs.ts`：迁出 resolveCanvasMedia／validateCanvasVideo 及首尾帧、采纳版本和过期引用校验。统一图片、视频、production 的预检与实际输入解析，冻结输入仍由现有 modelMedia 完成。
3. 改写 applicationContext 装配，使 modelMedia／production 直接依赖画布输入服务，移除它们通过回调访问 agentProjects 的反向依赖；Agent 也复用相同服务。
4. 复用 canvasAssets、modelMedia、production、统一助手及保存竞争回归，核对参考图顺序、输入快照、过期绑定拒绝、原媒体保留与已有结果复用；不改变 API、Prompt 或供应商协议。
5. 这一批通过后，再拆模型适配器与前端画布 composable；完整 Tools／Skills 包、提问器与流式事件依旧按总方案分期推进。
