# H3-Video 画布轻节点与锚定合成器实施方案

状态：方案已部分实施并完成当前回归验收；独立详情抽屉和旧图片创建 smoke 的迁移仍未完成
基线：当前工作区源码，包含正在进行的普通画布素材绑定和创作助手改动
目标参考：[节点锚定合成器 Demo](canvas-node-composer-demo.html)、[V2 视觉方案](canvas-node-composer-redesign-plan.md)

## 1. 交付效果

打开画布后，图片、视频、生成结果与成片节点主要显示真实媒体。选中一个节点，在它的屏幕位置下方显示合成器，拖动或缩放时跟随；来源缩略图在上、输入在中、模型/规格/发送在下。版本、抽帧审片、最终提示词、素材关系与时间线从按需打开的详情抽屉进入。节点之间已有业务连线仍在，节点和合成器之间没有连线。

文本与分镜继续是可读的摘要卡；创作助手管理的镜头、分镜图、视频和资产也逐步采用相同外观，但编辑与生成仍走创作助手的正式数据和命令。页面保留现有“画布 / 项目文件”切换、底部画布工具栏、素材库、创作助手以及撤销/保存功能。Demo 的模拟按钮、固定示例数据和假生成计时只用于说明交互，不进入实际实现。

### 产品规格

| 元素 | 默认可见 | 选中后 | 详情抽屉 |
| --- | --- | --- | --- |
| 图片 / 视频素材 | 媒体全出血；空态上传占位；错误边框 | 名称、替换、素材库、分支操作 | 文件来源、媒体信息、引用情况 |
| 图片生成 | 当前输出全出血；候选缩略条；真实任务状态 | 参考缩略图、描述、模型、比例/分辨率/数量、发送 | 批次、补齐、采用/转视频/下载、任务详情 |
| 视频生成 | 当前选片全出血；播放入口；真实任务状态 | 首尾帧、基础提示词、模型、比例/分辨率/时长、发送 | 版本与选片、审片重做、完整提示词、构图与任务信息 |
| 文本 / 分镜 | 标题、两至四行摘要、一行镜头信息 | 全文编辑、脚本同步或创建下游节点 | 剧情状态、旁白/字幕、引用与连续性 |
| 成片输出 | 成片媒体或制作占位、当前制作状态 | 镜头摘要、输出规格、开始/继续/重新制作 | 时间线、裁剪、声音与字幕方案、导出信息 |

媒体卡片没有常驻表单和标题栏。左上角时间徽标在生成中常显，完成后在悬停或键盘聚焦时显示；失败与失效至少有持续可见的边框/状态点，完整原因在合成器。节点名称在选中合成器头部和键盘可读名称中呈现，重命名从节点菜单进入。图片候选缩略条和视频播放入口是媒体操作层，不承载长文字。低缩放时简化叠层，不移除端口及可访问状态。真实图片在卡面可裁切铺满，点击可按原比例查看；视频保持静音、禁止自动播放声音。

## 2. 源码核对后的关键修正

现有 V2 文档是视觉目标，不能直接按其控件搬迁表逐行施工。下面这些差异决定实施方式。

| V2 / Demo 中的假设 | H3 当前实际情况 | 实施决策 |
| --- | --- | --- |
| 合成器可直接作为全局组件调用节点操作 | 图片、视频的生成、轮询、恢复、参数、锁帧和选片方法都定义在各节点组件内部 | 编辑内容仍由原节点组件持有，通过 Vue Teleport 显示在唯一可见的锚定容器；先迁 UI，不在第一阶段抽离生成状态机 |
| 完成计时可直接改为 0.1 秒步进 | packages/shared/src/generationTiming.ts 的现有格式化器按整秒输出，nodeSkeleton 与 generationTime 每秒刷新 | 仅新增展示格式化器，复用真实 runStartedAt / elapsedMs；没有可靠起点时显示“正在提交/排队”，不能假装从 0.0 秒开始 |
| 视频节点都有封面图 | videoMedia.vue 当前直接渲染 video controls 和媒体信息；节点数据不稳定保存当前视频海报 | 做媒体表层：优先当前选片的真实抽帧 poster；抽帧暂不可用时使用视频原生预览/占位。审片、媒体事实和比例警告移到详情，保留原逻辑 |
| 成片缺镜时发送一律禁用 | videoMergeNode.vue 的按钮可调用 production.merge() 启动整片制作，缺镜时可能正需要此入口 | 主按钮按现有 production 状态显示“开始制作 / 继续 / 重试 / 重新输出”；只有时间线错误、任务运行等现有阻断条件才禁用 |
| “＋添加图片”直接写缩略图数组 | 当前引用由边、referenceOrder、referenceMode、锁定快照及尾帧候选组成；输入顺序决定首尾帧 | 缩略图行仅是现有 inputReferences / frameReferences 的视图与入口，添加/删除必须调用原连线、锁帧和素材选择路径 |
| 缩小 nodeSpecs 宽度会让旧项目都变紧凑 | createNode 把宽度写入节点 style；可调整节点还会保存 data.width，高度影响 Vue Flow 测量和布局 | 新节点改默认尺寸；旧节点内外宽度统一按已保存的 data.width / style.width 读取；提供可撤销的紧凑化操作，再按需“整理画布”，不在打开时静默改图 |
| 创作助手节点可按普通节点处理 | nodeTypes.ts 通过 agentKind 分派到 agentCard.vue；其数据以 AgentState / ctx.command 为准，并有独立自动布局 | 先迁普通节点，再做 agentCard 的视觉与合成器适配；不能通过普通 H3NodeData setter 改助手资产或镜头 |
| 右侧抽屉可占浏览器右侧 | index.vue 默认打开创作助手，画布宽度会缩去约 448px；还有素材库和多个弹窗 | 抽屉与助手互斥或占用画布右缘；打开时为合成器重新计算可见区域，不遮盖助手操作 |

相关现状已在以下文件核实：apps/web/src/pages/canvas/index.vue、nodeSkeleton.vue、nodeTypes.ts、nodeSpecs.ts、nodes/*、components/inputReferences.vue、components/selectionToolbar.vue、agent/agentCard.vue、arrange.ts、canvasModel.ts、packages/shared/src/generationTiming.ts。当前工作区有大量未提交改动，实施时以最新内容为准，不把文档中的历史行号当作定位依据。

## 3. 交互与状态合同

### 3.1 选中、锚定、关闭

1. 单选普通节点时显示该节点合成器；多选时保留现有 selectionToolbar 的打组、排列、复制、删除能力，不弹出多个合成器。agentKind 节点只有在其专用适配完成后才进入新合成器。
2. 合成器是视口固定浮层，锚定选中节点实际 DOM 边界下方 12px；下方放不下时翻至上方。左右边界以当前 Vue Flow 可视区为准，同时扣除打开的创作助手、抽屉和页面边距。详情抽屉打开时贴在创作助手左侧的画布区域；画布可用宽度不足 760px 时，抽屉改为覆盖画布的全屏详情层，并暂时隐藏合成器但保留输入状态。空间不足时限制最大高度并在内部滚动，保证标题与发送按钮可触及。
3. Vue Flow 节点拖动、框选移动、视口平移/缩放、浏览器尺寸变化、节点尺寸变化和画布滚动时更新位置。使用节点 DOM 的 getBoundingClientRect 读取最终屏幕坐标，requestAnimationFrame 合并更新；节点删除、隐藏、切换到项目文件时关闭。拖动中也要跟随，不等拖动结束。
4. 点击空白画布、按 Esc 或点“完成”收起。点击合成器、下拉框、抽屉、确认弹窗不会误清除节点选中。收起只改变界面状态，不取消正在运行的任务或丢失输入草稿。
5. 对节点到节点的现有连线不做数据改动。分镜关联仍由 shotId 和 storyboardAssociation 表达，普通输入仍通过 text/image/video 端口校验；节点到合成器不画线。现有 selectionHandle 拖出连线和底部“添加节点”入口保留。

### 3.2 合成器结构

普通生成节点固定三层：来源缩略图 → 提示词 → 模型、比例/分辨率、数量或时长、圆形发送。视频首帧、尾帧各显示来源、锁定/跟随/待确认/失效状态；没有图片时允许纯文本生成的模型不应伪造必需图片。适配器不支持的字段禁用并说明原因。参数选择必须写回现有 modelId、params 等字段。

脚本待同步时，合成器顶部显示“按脚本同步 / 保留当前提示词”；保持 videoPrompt 与系统连续性约束分离。assetNeedsUpdate、绑定问题、快照不可读、任务提交未知等阻断状态显示明确原因和恢复入口。点击发送继续走已有的生成前校验、保存、canvasGenerationPreview 确认、幂等请求、轮询与恢复。运行中发送禁用，但保留“查询结果 / 停止跟踪”等既有任务操作入口。

文本与分镜使用同一浮层外壳，但无图片来源时不展示空缩略图排。文本编辑保持原 setter；分镜编辑继续调用 storyboardShotNode.vue 的脚本联动与连续性更新，不能仅修改 data.script。Enter 规则只用于图片/视频生成输入，Shift+Enter 换行；中文输入法组合期间、参数弹层打开时不发送，重复按键不会创建第二个任务。文本/脚本节点 Enter 正常换行。

### 3.3 真实状态与预览

- 排队/运行：计时取持久化的 jobTiming 或当前任务计时，100ms 刷新只改变显示；没有时间数据时显示状态文字。任务恢复后继续累计，终止后停止。长时间页面不可见时可以降低刷新频率，恢复可见时按当前时间重算。
- 完成：时间徽标从 selectedImageAssetId 所属的 image batch 或 selectedVideoVersionId 对应的 video version 读取，不从最新批次或正在执行的重做任务借用。历史版本缺时长时显示“用时未记录”。
- 已有结果上重新生成：继续显示旧选片，并在其上覆盖“生成新版本中”状态；完成后沿用当前代码的选片规则。审片重做另有 reviewReworkRunning / reworkTiming，不能把失败重做显示成旧结果失败。
- 失败、submission_unknown、停止跟踪：用真实 jobStatus / message 呈现；旧媒体可以继续预览。未知提交先核对远端任务，禁止直接重复提交。
- 视频封面：复用现有 video-frames 接口返回的 posterUrl，按 projectId 与当前视频 URL 做 UI 缓存；服务不可用时退回可播放视频，不把首帧参考图冒充生成结果。卡面以真实结果为准，详情可显示原片实测尺寸、时长和请求/交付比例差异。
- 成片：videoMerge 节点目前没有输入端口，镜头顺序来自 shotOrder，合成来自 productionContext。抽屉继续提供时间线裁剪、范围、构图和实际输出能力说明；“转场说明”不能误写成已渲染效果。

## 4. 推荐组件边界与数据流

采用“共享浮层外壳 + 节点自身编辑内容”的结构，避免一次性把 847 行视频生成逻辑搬入 index.vue。

| 模块 | 职责 | 不承担 |
| --- | --- | --- |
| nodeSkeleton.vue | 轻节点容器、标题/菜单/端口、选中样式、媒体表层插槽、兼容旧底部面板 | 不执行生成或改动 shotId |
| components/nodeComposer.vue | 浮层外壳、位置、关闭、通用状态和编辑内容容器 | 不复制节点内的 generate / poll / resume |
| 各普通 nodes/*.vue | 通过 Teleport 把本节点的合成器表单挂入当前浮层；原有方法、computed、注入保持在节点组件 | 不在节点卡内继续渲染完整表单 |
| components/nodeDetailDrawer.vue | 按需详情容器与节点专属内容；版本、审片、完整提示词、时间线 | 不成为新的持久化数据源 |
| agent/agentCard.vue | agentKind 节点的媒体卡、只读/可编辑内容和 ctx.command 入口 | 不复用普通节点的 props.data setter 写正式工程 |
| index.vue | Vue Flow 选中态、浮层挂载、视口/助手区域信息、现有快捷入口和菜单协调 | 不管理每种模型的生成细节 |

浮层仅在“恰好选中一个可编辑节点”时挂载。对应节点把编辑模板 Teleport 到浮层内容槽，Vue 组件仍持有原本的注入、ref 和任务生命周期。需要先验证目标 DOM 挂载顺序、切换节点时输入焦点和弹窗关闭，再批量迁移。避免在 index.vue 通过字符串节点类型分发并重写所有节点业务逻辑。

位置与抽屉可共享一个轻量 UI context，保存 selectedNodeId、当前抽屉分区与浮层可用矩形。这些是临时界面状态，不写入 H3NodeData、画布文档、撤销历史或服务端。合成器宽度目标约 620–700px，但以画布可视宽度为上限；窄屏转为贴近节点的全宽浮层，抽屉改全屏。所有浮层控件需有 nodrag / nopan / nowheel 处理，且键盘可达。

## 5. 按文件落地清单

| 文件 / 模块 | 具体改动 |
| --- | --- |
| nodeSkeleton.vue | 新增轻卡片/媒体模式与 Teleport 编辑槽；保留端口、右键菜单、重命名与旧面板兼容；徽标改用真实任务计时。对 agentKind 和 unknown 在迁移期保持旧容器。 |
| nodeSpecs.ts、canvasModel.ts | 新节点默认宽度与视觉规格；核查旧 style.width、data.width、可调整节点高度的读取优先级；不改变 NodeType、端口或文档 version。 |
| index.vue | 挂载合成器与抽屉，处理单选、多选、pane click、Esc、画布/项目文件切换及与助手/素材库的可用区域；使用 Vue Flow 已提供的 onNodeDrag、onMove 等事件驱动定位。 |
| selectionToolbar.vue、selectionHandle.vue、canvasControls.vue | 单选时消除与合成器的重复操作；多选工具和拖线创建继续可用；现有底部添加入口充当快速创建，不另做一条重复快捷栏。 |
| videoGenerationNode.vue | 卡面只显示当前结果、播放/任务层；原 prompt、model、ratio、resolution、duration、fps、引用、锁帧、生成、轮询、重试、同步方法保持在组件内并迁入合成器/抽屉模板。videoFramePreview 弹窗入口保留。 |
| imageGenerationNode.vue | 当前采用图为主图；批次和候选选择移入抽屉，卡面留候选缩略条；补齐、拖出候选、采用、转视频、下载均保留。imageSettings 的真实能力与错误反馈保留。 |
| textNode.vue、storyboardShotNode.vue | 卡片展示摘要，编辑器使用现有 computed setter；分镜时长、镜头状态、素材绑定与旁白等移入合成器/抽屉。 |
| imageNode.vue、videoNode.vue | 真媒体铺满、空态上传；文件名、更换、素材库与分支操作移到合成器；保留拖放上传、来源清理与现有上传调用。 |
| videoMergeNode.vue | 成片表层；复用现有 production.merge 与时间线计算。抽屉承载 durationReview、videoFraming、镜头顺序和裁剪设置。 |
| inputReferences.vue、canvasAssetBinding.vue | 做紧凑来源行与展开弹层的视图适配，保留边排序、锁定/跟随、素材祖先关系和 canvas-bindings 命令。 |
| agent/agentCard.vue、nodeTypes.ts | agentKind 专用适配：镜头、图片、视频、成片与资产显示轻卡；合成器操作继续调用 ctx.command / 生产确认流程，自动布局仍按 agentLayout 计算。 |
| packages/shared/src/generationTiming.ts 或展示层工具 | 增加十分之一秒显示格式；保留现有整秒 API 与测试，勿改变服务端计时累计语义。 |
| arrange.ts、画布创建路径 | 新节点尺寸进入排版；审核 branchInputs、prepareShotImage、createAtCenter 等硬编码位移；旧画布紧凑化命令单独实现。 |

## 6. 旧项目与创作助手兼容

画布文件仍为现有 version 2。节点 id、shotId、storyboardId、shotOrder、continuityFrom、边的 sourceHandle/targetHandle 与 storyboardAssociation 不变。现有 imageBatches、selectedImageAssetId、videoVersions、selectedVideoVersionId、referenceImageUrl、referenceMode、referenceOrder、尾帧候选、assetIds、assetBindingSignature、jobId、clientRequestId 和 pending input 原样保存。新界面只读取和更新已有字段。

新建节点直接使用新尺寸；旧画布默认按现有 style.width / data.width 打开，节点内层优先读取保存尺寸，避免外层仍为旧宽度而内层误缩小。提供“整理为紧凑节点”操作：先提交撤销历史快照，仅处理普通节点，同时更新 style.width / data.width 并让 Vue Flow 重新测量及刷新端口；用户可选择只缩卡或随后运行 layoutCanvas。不能改 agentKind 节点的 layoutSize / layoutVersion，也不能让打开旧画布自动触发新的 storyboardCanvasLayoutVersion 或重复整理。切换回来可通过撤销恢复。对非常宽的用户手调卡片，操作前预览数量与尺寸变化。

agentKind 是 nodeTypes.ts 的实际分派条件；agentManaged、productionManaged 还分别影响布局和制作。agentCard 的正式内容取 AgentState，更新通过 ctx.command。先保持其现有能力正常，再增加专用合成器适配，覆盖资产设定、造型/视图绑定、逐镜生成确认、审查与重做、草稿/确认版成片。创作助手侧栏和其执行进度继续能定位画布节点。现有普通节点上的 canvasAssetBinding 也不能因移动编辑入口而消失。

## 7. 阶段计划与完成门槛

| 阶段 | 工作与改动范围 | 可验收交付 |
| --- | --- | --- |
| 0 基线 | 保存当前三类样本：自由画布、普通分镜、agentKind 工程；记录旧画布节点尺寸、任务状态、选片与素材绑定；确认当前未提交修改 | 截图和可重复打开的样本；迁移影响表；在当前修改上安全施工，不要求用户先清空工作区 |
| 1 浮层骨架 | nodeSkeleton + nodeComposer + nodeDetailDrawer；单选/多选、拖动/缩放跟随、翻转、关闭、焦点与创作助手避让；旧表单暂保留 | 在真实 Vue Flow 画布中拖动和缩放，浮层实时跟随，页面保存与撤销正常；无节点到合成器的连线 |
| 2 视频试点 | 仅迁普通 videoGeneration 的卡面、合成器和抽屉；保留现有生成与确认链路 | 普通视频完成“编辑 → 核对提交计划 → 生成/恢复 → 选片 → 审片/重做 → 尾帧锁定”；旧结果与任务状态可重开 |
| 3 其余普通节点 | imageGeneration、text、image、video、storyboardShot、videoMerge；素材绑定与时间线入口；候选缩略条和真媒体海报 | 图片候选/补齐/采用、素材上传与分支、脚本待同步、成片制作与导出均可用 |
| 4 工程适配 | agentCard 按 agentKind 做轻卡与合成器分区；沿用 AgentState/ctx.command；处理自动布局和助手侧栏 | agent 镜头、分镜图、资产、视频、成片操作不回退；助手仍能更新和定位节点 |
| 5 兼容与整理 | 旧画布紧凑化、低缩放、窄屏、未知节点、视觉与性能收尾 | 旧文件无损打开/保存；可撤销整理；端到端回归通过 |

实现现状（2026-12-28）：阶段 1 的单选浮层、拖动/缩放定位、多选互斥与普通素材节点已落地；阶段 2-3 的普通图片/视频/文本/分镜/成片节点已有合成器适配与更多操作区；阶段 4 的 Agent 节点通过专用 agentCard 与 AgentState/ctx.command 保持原业务编辑面；阶段 5 的常见视口、紧凑化、撤销和保存有回归覆盖。下面的验收结果按已观测行为划分，不将此阶段映射误作目标方案全部完成。

## 8. 必测场景

1. 画布：单选、空白取消、多选、节点拖动、框选移动、缩放到 45% 与 100%、边上拖出新节点、项目文件切回、创作助手展开/收起。合成器位置正确且不挡发送按钮；Escape 不误关闭确认弹窗。
2. 图片：文本输入与参考图连线、图片生成、批次数量不符时补齐、切换当前输出、拖出候选、采用成素材、转视频、下载。刷新后选中结果不丢；下游需要更新的提示仍出现。
3. 视频：纯文本与首尾帧两种输入；先连接再配置；模型能力不足、快照失效、脚本待同步、素材绑定失效均给准确禁用原因。提交前预览、保存失败、未知提交、任务恢复、停止跟踪和重试不重复创建任务。
4. 版本与连续性：选择旧视频版本后当前媒体、用时、尾帧候选与成片选片同步；锁定首帧不被来源改变覆盖；脚本同步和保留提示词各走原有路径。
5. 成片：从未制作到开始制作、暂停后继续、失败重试、完成后重合并；时间线顺序、保留时长、构图与导出限制按现有逻辑运行。缺镜可通过“开始制作”补齐，不被 Demo 的禁用规则阻断。
6. 工程：agentKind 资产、镜头、分镜图、视频和成片卡的编辑均经 ctx.command；锁定资产/镜头不可误改；助手自动排版与选中浮层互不抢位置。
7. 兼容：旧画布 style.width / data.width 保留，未知节点可见；紧凑化可撤销；保存后重开，边、版本、候选、任务、素材及分镜关系不丢。

### 当前测试验收记录（2026-12-28）

通过：`bun run typecheck`、`bun run build`（存在既有的大 chunk 提示）、`bun test`（497 项）；浏览器 smoke：`canvas-entry-smoke.ts`、`canvas-input-smoke.ts`（11 项）、`image-batch-gallery-smoke.ts`、`ordinary-canvas-assets-smoke.ts`、`agent-asset-grid-smoke.ts`、`generation-tasks-smoke.ts`、`generation-task-controls-smoke.ts`、`video-reworks-smoke.ts`、`project-files-smoke.ts`、`agent-project-smoke.ts`。`image-creation-smoke.ts` 仍包含旧 `.promptSummary`、`.nodeBottomPanel`、卡内底栏等假设，当前不能作为轻节点验收结果；其图片批次、采用、转视频、输入引用与模型失败恢复场景由其它测试部分覆盖，尚未迁移的场景仍应另开后续工作。

`agent-project-smoke.ts` 使用桌面工作区前缀 `?desktop=1`，验证真实浏览器中的工程创建、7 份实际附件保留、12 镜头与单一画布、镜头选中后的合成器、分阶段确认、续聊草稿恢复和移除后的重载持久化；隔离模型夹具触发 17 项图片任务、12 项视频任务，实际 FFmpeg 输出约 60 秒、768×1366、24fps 的 MP4。此前 UI 状态 schema 拒绝 `videoResolution` 的问题已修复，截图超时与资料节点未选中造成的 smoke 假失败也已修正；本轮工程浏览器 E2E 通过。视频画面来自合成测试素材，不代表真实模型生成质量。

已验证交互包括：素材 image/video 单选打开锚定合成器，素材不再重复显示单选工具条，添加到素材库入口保留；空白画布创建后可编辑并保存；窄视口画布入口；合成器在 45% 缩放及拖动中跟随节点，距节点 12px 且端口存在；多选保留选择工具；图片批次候选与历史；视频继续任务、审片重做及旧选片保留；合成器位于桌面助手边界内并适配 390px；旧画布紧凑化可撤销/重做和保存重载。

剩余差距：当前节点编辑浮层是锚定合成器；“详情”位于合成器“更多操作”折叠区，视频结果审片、完整提示词、版本选择与时间线等仍通过该区和现有弹窗提供，**没有目标规格中的独立右侧 `nodeDetailDrawer.vue`**。Agent 节点仍由其专用编辑内容适配到共享浮层，不应描述为普通节点表单已统一。真实模型输出质量、真实浏览器解码兼容仍需目标环境验收；本次隔离 fixtures 不代表供应商真实调用。

## 9. 本轮边界

本文件记录目标方案与当前实现的边界。验收测试使用隔离项目及合成模型响应，没有把 Demo 模拟任务或示例数据接入产品。
