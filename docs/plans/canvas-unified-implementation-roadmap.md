# H3-Video 画布统一实施路线图

日期：2026-12-30。状态：P0～P6 已实施并验收；P7 待版本决策门，P8 待实施。

本文合并 `docs` 中与画布相关的分批方案，作为后续画布改造的唯一排序依据。各阶段的交互细节、数据字段和验收场景仍以被合并的原文档为准；本文只负责确定阶段顺序、取舍决策、文档之间的冲突处理和阶段间依赖，不替代原文档。

## 1. 目标与边界

目标：在不破坏 H3 现有项目目录、v2 画布文件、生成任务与恢复协议、分镜/资产/成片业务的前提下，把画布层逐步对齐到 Toonflow 的交互质量和工程结构：统一的节点契约与外壳、稳定的提示词引用、一致的生成生命周期、完整的关系编辑与媒体能力。

非目标：

- 不引入 Toonflow 的插件市场、独立节点 npm 包运行时、实时协作、多租户、计费和 i18n。
- 不把生成状态机整体搬到 `index.vue` 或某个全局服务；各节点继续持有本节点的生成、轮询、恢复和选片逻辑。
- 不改动既有分镜、资产绑定、制作队列、审片重做、成片时间线的业务语义；只调整它们读写画布的方式。
- 暂不决定是否引入不兼容的 `version: 3` 画布（见阶段 7 的决策门）。

## 2. 统一决策

1. **画布格式先保持 `version: 2`。** 新契约字段以可选、可往返兼容的方式加入；旧 `data.url` / `data.text` 由统一适配函数读写，不在本路线图内做断代。是否升级为不兼容版本只在阶段 7 单独决策，不在画布改造中途混入。
2. **合成器保持 Teleport 锚定架构。** 沿用 `canvas-node-composer-h3-implementation-plan.md` 的决定：编辑内容仍由节点组件持有，通过 Teleport 挂入唯一的锚定浮层。只修定位、层级、焦点、窄屏和遗留双模式问题，不把节点内联进骨架。
3. **节点静态注册。** 延续 `nodeSpecs.ts` 的静态定义方式，不拆分为独立节点包；但节点定义增加端口、输出和能力的契约描述。
4. **测试沿用现有体系。** 现有 `apps/server/test`、`apps/web/test`、`apps/desktop/test` 和浏览器 smoke 继续维护。纯格式迁移不新增镜像测试；共享写入、引用解析、连接校验、历史边界必须有回归测试。`h3CanvasRefactorPlan.md` 中“不新增测试”的表述只适用于纯搬迁，不适用于本路线图第 3 条以外的行为改动。
5. **写入协议不变。** 所有画布写入继续经过 `modules/canvas/canvasService.ts`、`canvasCommands.ts`、`canvasStore.ts` 和 `modules/agent/stateStore.ts` 的修订校验、回执与恢复协议；新节点工具和文件操作不得绕过 `commandId` 直接覆盖文档。
6. **中文单语。** 新增界面与源文案保持中文；不抽取翻译。

## 3. 阶段总览

| 阶段 | 内容 | 依据文档 | 依赖 |
| --- | --- | --- | --- |
| P0 | 合成器收尾与遗留模式清理 | `superpowers/plans/2026-12-29-canvas-node-composer-redesign.md`、`plans/canvas-node-composer-h3-implementation-plan.md`、`plans/canvas-node-composer-redesign-plan.md`、`plans/canvas-node-simplification-execution-plan.md` | 无 |
| P1 | 画布契约与输入解析收敛 | `plans/h3CanvasRefactorPlan.md` §1、§3 | P0（可并行） |
| P2 | 提示词与引用体系 | `plans/h3CanvasRefactorPlan.md` §4 | P1 |
| P3 | 生成生命周期与模型能力参数统一 | 本文新增；参考 `features/canvas-reference-workflow.md`、`plans/model-provider-routing-design.md` | P1、P2 |
| P4 | 画布交互、布局与素材闭环 | `plans/h3CanvasRefactorPlan.md` §9、`plans/agent-asset-canvas-arrangement-plan.md` | P1、P2 |
| P5 | 派生来源线与结果节点统一提交 | `plans/h3CanvasRefactorPlan.md` §5、§6 | P1、P3 |
| P6 | 媒体工具与新媒体节点 | `plans/h3CanvasRefactorPlan.md` §7 | P5 |
| P7 | 业务读写方切换与版本决策 | `plans/h3CanvasRefactorPlan.md` §8、§10 | P1～P6 |
| P8 | 性能与稳定性收尾 | 本文新增；参考 `plans/2026-12-29-architecture-step7.md` 的历史边界做法 | P2～P6 |

阶段顺序约束：P0 与 P1 可并行；P2、P3、P4 在 P1 之后，可按优先级交错；P5 依赖 P3 的结果节点结构；P6 依赖 P5；P7 是唯一允许切换正式画布入口或讨论版本断代的阶段。

## 4. 各阶段说明

### P0 合成器收尾与遗留模式清理

现状：顶部工具栏、精简提示词合成器、`@` 引用、文本补充、详情弹窗已实施并通过 620 项回归。剩余问题集中在历史兼容路径和边缘体验。

工作项：

- 清理 `nodeSkeleton.vue` 中残留的旧底部面板兼容分支和 `bottomPanelMode='manual'` / `panel-open` 组合，确认仅 `unknown` 或过渡节点仍需要旧容器。
- 核对 `nodeComposer.vue` 的位置计算：节点拖动、框选移动、视口平移缩放、助手侧栏/素材库打开、窄屏翻转；保证不会覆盖输入焦点、不会误触画布快捷键、不出现滚动条跳动。
- 低缩放降级（chip、摘要、状态边框）与媒体卡 hover 行为统一到一套规格；`canvas-node-simplification-execution-plan.md` 中未被 V2 方案取代的呈现合同作为验收依据。
- 保留现有详情弹窗和历史/审片/时间线入口，不新增右侧常驻抽屉。

验收：五种媒体节点、文本、分镜、成片和 Agent 管理节点在选中/取消/缩放/切换画布时表现一致；现有合成器与提示词引用回归全部通过；不改变任何持久化字段。

### P1 画布契约与输入解析收敛

依据：`h3CanvasRefactorPlan.md` 第 1、3 阶段原文执行。

补充要求：

- 契约类型（端口、输出、输入值、连线关系）放在 `packages/shared`，前后端共用；`nodeSpecs.ts` 的旧 `PortSpec` 作为过渡映射，不立即删除。
- 按节点类型收敛 `H3NodeData` 为公共字段 + 各类型字段的判别联合，先加新类型与适配函数，再逐节点迁移读取；`agentManaged`、`agentKind`、`productionManaged` 等运行时标记仍保留在公共字段中。
- `connectedInputs.ts`、`frameReferences.ts`、`promptEditor.vue` 中的独立解析逻辑全部改为调用 `shared/canvasInputs.ts` 的统一实现；`usePromptReferenceSync.ts` 只保留同步时机，不保留第二套解析。
- 新增连接规则（自连、重复输入、端口存在性、模型数量/格式限制）先在界面校验，提交前服务端再校验一次；任一侧缺失即阻止提交并说明原因。
- 旧字段映射函数必须可逆往返：加载旧文档 → 保存 → 再加载，内容一致。

验收：同一组节点和边在浏览器、单次生成、生产任务、创作助手中解析出相同输入；派生关系不进入生成请求；旧画布与现有测试全部兼容。

### P2 提示词与引用体系

依据：`h3CanvasRefactorPlan.md` 第 4 阶段原文执行。关键点：

- `useNodeReferences.ts` 负责已连接引用、未连接可引用素材、排序、移除、定位与素材库选择；引用身份是源节点 ID + 源端口 ID。
- `promptInput.vue` 提供 `@` 菜单、引用芯片/缩略图、展开编辑（查找/替换/字号）；`referenceItem.vue` 负责节点上方引用条。
- `promptModel` 只保存文本与引用结构；`shared/promptText.ts` 作为前后端唯一解析入口；编辑器 HTML 只用于展示。
- 删除引用卡片、断线、删除正文中的引用标签，按第 4 阶段规定的同步规则处理：断线同步删除标签与排序；仅删除标签保留连接；从 @ 选择未连素材先校验并建立连接；从全局素材库选择时复制到项目再建节点。
- 若引入 `x-sender`，只引入所需依赖，不搬入 Toonflow 宿主依赖。

验收：改名、排序、断线、重开、复制后引用不串位；中文输入、换行、粘贴、撤销可用；预览和服务端提交使用同一份解析结果。

### P3 生成生命周期与模型能力参数统一

依据：本文新增，是现有文档中未单列的缺口。参考 Toonflow 的 `nodeShared/useNodeGeneration.ts` 与 `components/modelForm.vue`、`imageGenerationSettings.vue`、`modelSelect.vue`，但复用 H3 现有 `modules/models/modelMedia.ts`、`modules/generation/*`、`stateStore` 的幂等、恢复和结果保存协议。

工作项：

- 新增前端共享 composable（如 `pages/canvas/useNodeGeneration.ts`）：统一状态 `idle/preparing/running/succeeded/failed`、`cancelling`、`pendingRecovery`、`pendingApply`，统一取消、进度计时、失败信息和复查；任务引用沿用现有 `jobId`、`clientRequestId`、`jobTiming`、`pendingVideoVersion` 等字段，不新造第二套任务记录。
- 将图片生成与视频生成节点中重复的模型下拉、参数面板、提交/停止按钮、错误提示、批次/版本历史抽成共享组件；节点组件继续持有节点特有逻辑（首尾帧锁定、审片重做、脚本同步、素材绑定、补帧/补齐）。
- 参数 UI 改为能力驱动：只渲染当前模型声明的比例、分辨率、时长、数量、背景、帧输入等；切换模型恢复该模型上次设置并剔除不支持项；没有能力声明时只显示通用字段，不伪造选项。
- 共用一套“结果历史”展示接口，兼容图片批次（`imageBatches`）和视频版本（`videoVersions`），并与现有选片/采用/转视频/审片重做入口对接。
- 新增模型适配器时只增加能力声明和后端适配，不修改节点组件。

验收：图片/视频生成节点共享同一生命周期与错误/恢复逻辑；刷新、重开、取消、超时、未知提交的处理与改造前一致；现有生成、审片、制作队列回归通过。

### P4 画布交互、布局与素材闭环

依据：`h3CanvasRefactorPlan.md` 第 9 阶段 + `agent-asset-canvas-arrangement-plan.md`。

工作项：

- 交互补全：对齐辅助线与吸附（区别于网格吸附）、多级右键/选区菜单（选区操作、整理、添加节点、上传、撤销/重做、粘贴）、选中工具栏补齐“添加到素材库、复制节点/复制素材”、节点搜索与定位、拖线空白处只显示兼容节点。
- 布局：普通画布连线布局（`arrange.ts`）与托管资产分类网格（`agentLayout.ts`）按 `agent-asset-canvas-arrangement-plan.md` 分别计算后再避让；全局整理与分组内整理作用范围清晰；每次整理可作为一次历史操作撤销。
- 撤销/重做：保留现有整文档规范化快照协议；增加操作合并窗口（拖拽结束/连续输入合并为一项）；确认后台结果与助手投影不产生历史项（沿用第七批修复与测试）。
- 素材库：画布内选择/替换节点媒体、拖入画布、多选插入、从节点/选区保存到素材库；插入/替换按现有规则复制到项目资产目录。
- 剪贴板与复制：统一重映射节点 ID、分组父 ID、输入边、派生边、引用排序与提示词引用；任务 ID、文件路径、业务镜头 ID 不改写；选区外部引用转为纯文字。

验收：第 9 阶段交付条件 + 资产网格测试（4/12/16 个资产、混合类型、手动位置、重复整理）；交互 smoke 覆盖拖动、整理、撤销、素材保存。

### P5 派生来源线与结果节点统一提交

依据：`h3CanvasRefactorPlan.md` 第 5、6 阶段原文执行。

补充要求：

- 派生边与输入边在视觉、动画、隐藏状态下区分；选中节点高亮其直接来源与派生来源；派生边记录操作标识、操作类型与来源版本/快照。
- `resultNodes.ts` 统一一次操作产生的节点和边的提交；处理中临时节点不进入持久化文档，成功后一次提交；异步完成时重新核对项目/画布/来源，防止旧结果写入用户后来打开的画布。
- 采用图片、转视频、图片编辑结果先迁移，媒体工具后续复用。

验收：第 5、6 阶段交付条件；取消、失败、切换画布、重复完成通知不产生半个结果或重复节点。

### P6 媒体工具与新媒体节点

依据：`h3CanvasRefactorPlan.md` 第 7 阶段原文执行（移植表逐项落地）。

补充要求：

- 先开放后端已经具备且经过验证的能力；未验证的能力不在 UI 出现假入口。
- 视频预览统一走播放器组件（弹窗关闭卸载、隐藏暂停）。
- “逐帧拉片”按真实帧时间戳检测切点，不用固定采样替代；仅用户选择 AI 分析后调用语言模型，模型不支持图片理解时明确提示。
- 不新增音频生成供应商；`audioNode`、`fileNode`、`frameAnalysisNode` 只承载已有媒体与处理结果。

验收：第 7 阶段交付条件；各入口结果节点可独立使用、带正确来源关系、重开后仍可播放/读取。

### P7 业务读写方切换与版本决策

依据：`h3CanvasRefactorPlan.md` 第 8、10 阶段，但加入决策门。

工作项：

- 第 8 阶段：`agentCanvas.ts`、`agentProject.ts`、`agent/canvasContext.ts`、`modelMedia.ts`、`production.ts`、`generationTaskControls.ts`、`videoReworks.ts`、`serverApp.ts` 与前端 `productionSync.ts`、`videoReworkSync.ts` 等全部改用统一端口/输出/关系；分镜关联不再生成可能混入生成输入解析的装饰线。
- 决策门（在切换正式入口前必须明确）：
  - 是否继续保留 `version: 2` 作为正式格式（本路线图默认），还是升级为不兼容新版本。
  - 若升级：是否采用独立应用标识/数据目录/项目根目录的预览版策略；是否需要引入 `@toonflow/file` 统一文件读写；旧版本入口如何说明。
  - 未做决策前，只允许在现有 v2 上完成字段兼容，不允许启动第二个画布版本或双份文档。
- 切换前用隔离数据目录做软测（第 10 阶段软测矩阵），不连接真实用户数据。

验收：普通画布、创作台、助手和生产任务全部使用新契约；后台刷新和保存不会把文档写回旧结构或覆盖用户刚修改的关系；第 10 阶段软测矩阵通过。

### P8 性能与稳定性收尾

工作项：

- 大画布延迟渲染视口外节点、缩略图懒加载、合并节点内部测量更新、避免整文档深层 watch 引起全图重算（参考 Toonflow `useDeferredNodes.ts`、`useNode.ts` 的调度做法）。
- 历史快照在节点数据结构收敛后评估增量或压缩存储；不改变撤销语义。
- 保留并扩充 `canvasDiagnostics.ts` 诊断开关；补充保存、撤销、后台结果竞争回归。
- 处理现有 Vite 大包提示中与画布相关的拆分（按需加载节点工具、编辑器依赖）。

验收：大规模画布（含多素材、多镜头、多历史版本）操作无明显卡顿；全量测试、类型检查、构建通过。

## 5. 文档冲突处理记录

| 冲突点 | 涉及文档 | 本路线图的处理 |
| --- | --- | --- |
| v3 不兼容 + 独立应用 vs 保持 v2 | `h3CanvasRefactorPlan.md` §1、§10；合成器方案 §6 | 默认保持 v2；v3 仅作为 P7 决策门 |
| 合成器 Teleport vs 搬入节点骨架 | Toonflow 参考实现；`canvas-node-composer-h3-implementation-plan.md` §2、§4 | 保留 Teleport，节点持有生成状态 |
| 不新增测试 vs 大量新增测试 | `h3CanvasRefactorPlan.md` 约束；superpowers 计划与架构 1～7 批 | 纯格式搬迁不新增镜像测试；行为改动必须有回归测试 |
| 统一底部面板 vs 现有选中交互 | `canvas-node-simplification-execution-plan.md` §1；V2 方案 | 以后者为准，前者只保留呈现合同 |
| 节点瘦身与合成器 V2 | `canvas-node-simplification-execution-plan.md`；`canvas-node-composer-redesign-plan.md` | V2 方案取代其结构与编辑面决策（原文档已注明） |

## 6. 每阶段的通用完成门槛

- 对应原文档的交付条件全部满足；
- `bun run typecheck`、Web/Server 与 Desktop 类型检查、`bun run build` 通过（桌面改动时补 `bun run typecheck:desktop`）；
- 受影响的全量测试与浏览器 smoke 通过；新增行为有对应测试；
- 更新相关文档状态；未验证的能力不写成已完成；
- 不提交、不推送，除非用户明确要求。
