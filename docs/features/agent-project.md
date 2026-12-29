# 统一创作助手

普通项目、空白画布和已有 Agent 项目共用右侧「创作助手」，使用同一文字模型、工具循环和提案入口。统一改造 A 轮已实现；分轮范围、数据兼容和验收记录见[统一创作助手改造方案](../plans/unified-creation-assistant-plan.md)。B 轮的多会话、项目文件引用和完整媒体结果卡尚未开放。

打开画布即可使用助手，无需选中节点。空对话提供脚本分镜、图片素材、图片转视频三类建议，点击后仅填入草稿。每个项目先使用一个持久的默认对话，单轮可绑定当前画布或一个选中镜头；切换画布不会改变已经提交的目标。助手记住项目草稿、宽度和收起状态。

在创作台的「创作模式」选择「Agent 模式」，输入需求或上传附件，再点击「开始创作」，可以创建项目与画布并发送首条消息，随后进入同一个创作助手。普通「视频生成」仍先分析需求、展示可编辑分镜；图片生成和空白画布保留原有入口。

Agent 通过 OpenAI 兼容或 Anthropic 原生工具协议进行多轮交互：读取内置 Skill 与当前工程，调用工程写入、媒体生成、成片合成和阶段交付工具。每次尝试最多24轮模型请求、64次工具调用，文本等待时长累计计算且不包含媒体执行时间。Agent 文本模型需要支持原生工具调用。媒体执行继续复用现有服务。当前实现与验证见 [制作工具第三步](../reports/agent-actions-step3.md)，协议基础见 [工具循环第二步](../reports/agent-loop-step2.md)，Skill 文件组织见 [基础层第一步](../reports/agent-runtime-step1.md)。

[第四步：对话与画布联动](../reports/agent-interactions-step4.md) 已补齐仅附件／仅引用续聊、本轮重点资料、可见执行记录及工程节点的持久化移除。

项目内置技能包位于根目录 [`skills/`](../../skills)，当前使用 [`workflow`](../../skills/workflow/SKILL.md)。制作规则在技能包中维护，执行器保留在 `apps/server/src/agent/`。[`builtinSkills.ts`](../../apps/server/src/modules/agent/runtime/builtinSkills.ts) 显式登记并内嵌这些文档，服务端与桌面安装版使用同一份内容。修改后重启开发服务或重新构建生效；新增技能还需登记并接入相应的调用流程。

独立 AI 短剧页面、导航和旧接口已删除。已有 `.drama/state.json` 或旧数据库工程首次打开时导入 `.agent/state.json`，保留原始文件和版本记录；旧地址中的 `drama` 项目参数兼容跳转到画布。

## 从需求到草稿

1. JPG、PNG、WebP 及 TXT、MD、JSON 附件复制进项目并出现在对话中。先出方案期间只保存资料与会话，采用创作方案后才投影到画布。JSON 按原文参与理解，附件不会作为工具指令执行。
2. 助手规划角色、造型、场景、商品和道具，以及分组镜头、时长、运镜、字幕、输出规格。默认先展示修改对比；「应用到画布」只采用方案，「应用并分阶段制作」才启动制作。已有商品图和场景图可以直接采用，派生造型可以引用主角色。
3. 依次生成资产、分镜图和逐镜视频。各阶段按任务类型选择已配置且具备所需能力的模型，可在设置中手动指定。
4. 视频使用已采用的分镜图作为首帧。每个任务记录实际模型、参数、参考图片和结果。图片模型不支持目标比例时选择最接近的支持比例；视频请求按模型支持时长生成，最终按镜头时长裁剪。
5. 复用现有成片引擎，统一尺寸、帧率和音轨，添加字幕，再合成 `production/final.mp4`。片段过短会报错，不用静帧补足。

新对话默认「先出方案」，服务端阻止模型直接写正式节点或提交媒体任务；待采用提案不等于已完成生成。「分阶段制作」先等待方案采用，再分阶段暂停，通过「确认并继续」或「继续处理」推进；「自动制作」按提交时选定的目标、范围和参数连续执行。目标 `plan / images / video / film` 与执行方式分别保存，旧任务继续沿用原模式。

阶段必须具有真实且有效的结果，不能通过模型文字伪造完成。默认每轮最多48个媒体任务，可调整上限。暂停保留成功结果和持久化操作记录；刷新不会重复首条消息或媒体提交，重启后需要主动继续。提交结果未知时保留请求标识并要求核对任务中心，不自动重复计费请求。

## 编辑和引用

- 同一个助手处理画布讨论、镜头修改和制作；底部显示操作范围、实际文字模型和执行方式，提供附件、已有资料引用及发送／暂停。
- 后续对话可以只添加附件、只选择项目资料或输入文字。草稿和请求标识持久化，响应丢失后重试同一消息会复用已接受的请求。
- 「引用项目资料」明确标记本轮重点资料，新增与选中图片优先进入视觉输入。每轮最多10张；重点图片本身超过上限时要求减少选择，其他未传入的图片会明确说明。
- 顶部「执行进度」展示实际工具执行、完成／失败／中断和阶段交付，不展示模型内部推理。
- 单镜精修使用底部同一个输入器。普通镜头可在范围选择器中指定；托管镜头卡片提供「在创作助手中精修」。应用前展示对比，服务端拒绝越界、锁定冲突和过期方案；修改结束状态影响后镜时，需要改用画布范围。
- 普通节点提案只更新明确列出的文本字段，并同步同一镜头的脚本与视频节点；保留时长、布局、连线、现有媒体与候选版本。需要生成时使用对应节点或提交新的制作需求。托管镜头仍可手动编辑时长、字幕、引用、顺序和锁定状态。
- 资产与镜头共享同一份工程，生成结果保留历史候选，可切换采用版本或单独重做。
- 可以把项目参考图片、资产连接到图片生成节点，连线修改会更新真实引用。删除引用会从后续生成请求中移除该素材。固定的分镜→视频→成片关系由工程维护。
- 修改设定或引用后标记受影响的分镜/视频，继续制作时只补做变化的任务。锁定项不会被 Agent 改写；手动解锁后才能更新。
- 镜头、资产、资料卡片提供「移除」。镜头会连同分镜图与视频节点移出工程；资料和资产的引用同步解除，锁定项或仍有待核对任务时拒绝修改。媒体文件、任务与历史保留，刷新／重启不会重建已移除内容。需求与成片节点是固定入口。
- 初始化普通项目不重建画布。采用新增规划时保留已有节点与布局；同一画布内的手动时间线和助手时间线分别维护，助手合成只使用指定镜头及成片节点。对话、资产列表和分镜列表提供定位入口。
- 原始文本资料在后续对话中持续提供；图片是否经过视觉理解会明确显示。没有识图模型时可使用文字继续，也可以设置必须识图。

## 文本连接与等待

`ENOTFOUND` / `EAI_AGAIN` 表示运行应用的电脑未能解析模型服务域名。文本请求仅在尚未提交的 DNS 失败时短暂重试一次，随后提示检查服务地址、网络、DNS 或代理，并通过「管理模型连接」检测；增加文本等待时长不能解决域名解析失败。连接中断、已收到响应后读失败和生成超时不会自动重发请求。

硅基流动的 Qwen3 系列非 Thinking 模型默认发送 `enable_thinking: false`，减少等待隐藏推理完成的时间。模型参数 JSON 可用 `enableThinking: true` 主动开启思考，并以 `thinkingBudget` 限定思考 token 数；`enable_thinking` / `thinking_budget` 写法也受支持。这些扩展只用于硅基流动的 Chat Completions 接口，其他供应商和专用 Thinking 模型保留默认行为。参数依据：[硅基流动 Chat Completions 文档](https://docs.siliconflow.cn/cn/api-reference/chat-completions/chat-completions)。

## 当前范围

每个项目当前只有一个默认对话，同一时间执行一个助手任务；每轮固定一张画布，A 轮支持单镜范围。多会话、文件树「加入助手引用」、完整媒体结果卡及批量精修分别在 B／C 轮完善。普通画布上的文本和已有图片可作为项目背景读取；仅打开项目文件不会自动将文件正文加入模型输入。

托管制作最多40个资产、24个镜头，新规划镜头不超过15秒。原始文本上下文过大时明确报错，不静默截断。没有实现多集管理、独立音轨时间线、自动 TTS/音乐生成、动作视频附件解析或剪映导出。声音使用视频模型原生音频，缺少音轨的片段补静音；文字旁白只作为生成提示，不能保证供应商合成语音。资产历史和引用保存在当前工程，尚无跨项目语义资产检索。

旧工程首次接入时将原状态备份到 `.agent/migration-backups/before-unified-assistant.json`，原消息归入默认对话；已有制作的模式、模型及任务保留。应用提案前在 `.agent/proposal-backups/` 保存画布。旧 `/api/agent/chat` 返回 `410 ASSISTANT_UNIFIED`，不再调用另一套本地规划服务。

## 验证

```powershell
bun run typecheck
bun run typecheck:desktop
bun run build
bun test apps/server/test/unifiedAssistant.test.ts apps/server/test/agentActions.test.ts apps/server/test/agentLoop.test.ts apps/server/test/agentRuntime.test.ts apps/server/test/agentProject.test.ts apps/server/test/storyboardApi.test.ts apps/server/test/production.test.ts apps/web/test/canvasProduction.test.ts apps/web/test/uiStorage.test.ts apps/web/test/agentActivity.test.ts --timeout 30000
bun test apps/web/test/agentActivity.test.ts apps/web/test/canvasConnectedInputs.test.ts apps/web/test/canvasReferences.test.ts apps/web/test/canvasSave.test.ts
bun apps/web/test/agent-project-smoke.ts '<通勤背包案例目录>'
bun apps/web/test/unified-assistant-smoke.ts
bun apps/web/test/creation-attachments-smoke.ts
bun apps/web/test/canvas-entry-smoke.ts
```

统一助手浏览器测试覆盖欢迎态、实际模型名、中文输入、提案应用、草稿／布局恢复、响应丢失重试、混合画布及窄屏，截图与报告位于 `.cache/unified-assistant-a/validation`。

背包案例测试从原文件目录上传7份资料，用隔离的模型响应验证编排、实际引用、12镜头、版本与输出；脚本已改用统一面板，明确选择自动制作。浏览器、工程存储及 FFmpeg 真实执行；模型返回合成测试素材，未调用付费服务。`.cache/agent-validation` 保存界面截图、工程快照、报告及测试视频。这个视频用于验收流程与规格，不能作为背包人物一致性、装包动作或广告质量的验收结果。
