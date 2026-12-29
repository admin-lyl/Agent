# H3-Video Tools 与 Skills 可执行方案

版本：1.3。状态：Prompt
纯提取已完成，工具／技能包与提问器待实施。需求依据：[需求文档](../architecture/toolsSkillsRequirements.md)。

2026-12-29 评审修订：[Agent 整体架构改造方案](../architecture/agent-runtime-redesign.md) 0.2 将首期拆成 P1A／P1B／P1C。本文
T0 属于 P0；T1 对应 P1B，T2～T4 对应 P1C；全部以 P1A 的写入归属、统一提交、可恢复画布命令和控制目标通过验收为前置。本文不实施
P1A，也不能先用旧 persist 做提问器后再补基础。旧路径树仅作任务对照：运行时现位于 `apps/server/src/modules/agent/runtime`
，问题协调器目标为 `apps/server/src/modules/agent/questions.ts`，前端请求位于 `apps/web/src/api/agent.ts`
；最终文件清单随各阶段实施计划固定。

执行目标：先完成 H3 自有源码包及提问器，再按批次扩展工具。每个任务列出文件、动作、依赖和验收条件，供后续开发直接承接；除下文明确记录的
Prompt 纯提取外，其余新增模块和接口均待实现。

Prompt 补充按总方案 0.3 第 4.2 节执行：T1／P1B 将现有 loop 内联 system 文本无行为变更地提取为
`apps/server/src/modules/agent/runtime/prompt.ts`；T2～T4／P1C 才增加提问规则。两者分别验收，不在代码搬迁时同步重写创作策略。

实现进度补充：Prompt 纯提取已在 [第一批职责整理](2026-12-29-architecture-step1.md) 完成并验证，后续 T1 不重复搬迁。T1
其余工具／技能包工作及 T2～T4 未实施；本批不能替代 P0／P1A 验收。

## 1. 已确定的技术选择

| 事项       | 本方案选择                                                                                            | 原因                                                                 |
|------------|-------------------------------------------------------------------------------------------------------|----------------------------------------------------------------------|
| 源码组织   | `packages/tools`、`packages/skills` 两个同级内部包                                                    | 满足统一归档，减少逐工具建包的配置成本                               |
| 工具集成   | 静态导入 H3 工具工厂，宿主注入必要方法                                                                | 复用现有 Agent，不建立插件加载平台                                   |
| 工具标识   | 内部 `interaction.askUser`，模型侧 `interaction_askUser`                                              | 兼容当前名称校验及点号转下划线映射                                   |
| 工具组件   | Vue＋现有 Element Plus，静态引入                                                                      | 七种字段足够直接实现，不新增 Axios 或 form-create                    |
| 技能资源   | 显式导入 Markdown，随 Bun 构建内嵌                                                                    | 沿用现有服务器和桌面发布方式                                         |
| 状态分发   | 现有 Agent GET 接口与轮询                                                                             | 提问器无需先增加实时传输系统                                         |
| 等待方式   | 活跃任务内 Promise 等待，问题与答案持久化                                                             | 同进程可继续原工具循环，刷新可恢复展示                               |
| 进程重启   | 旧等待失效，任务暂停，用户继续后新建模型尝试                                                          | 当前模型适配器没有持久化完整供应商对话                               |
| 工具注册器 | 仍由 `apps/server/src/modules/agent/runtime/tools.ts` 管理                                            | 保留绑定、事件和错误映射，避免两个注册入口                           |
| 存储与控制 | 复用总方案 P1A 的 stateStore、归属令牌及带目标身份的 stop/resume/confirm                              | 不直接调用旧 persist，不把恢复当阶段确认                             |
| Prompt     | `runtime/prompt.ts` 导出 `buildAgentSystemPrompt(input: PromptInput): string` 与 `agentPromptVersion` | 纯函数组装系统指令；项目资料由 context 提供，Schema 由 registry 提供 |

## 2. 目标目录及依赖方向

以下是首期 A＋B 的目标结构。标注“已有”的文件继续存在；不要求为未来工具提前创建空目录。

```text
packages/
  tools/
    package.json                         @h3-video/tools
    tsconfig.json                        覆盖 TS 与 Vue，使用现有编译工具
    src/
      core/
        types.ts                         工具描述及执行上下文的最小类型
        defineTool.ts                    输入校验与定义构造，不负责应用状态
      skillOperator/
        index.ts                         skills.list / skills.read 工厂
      askUser/
        protocol.ts                      问题、回答的共享类型与 Zod 校验
        index.ts                         interaction.askUser 工具定义
        questionCard.vue                 纯 props / emits 表单组件
  skills/
    package.json                         @h3-video/skills
    tsconfig.json
    src/
      index.ts                           显式导出内置技能资源
      markdown.d.ts                      本包 Markdown 文本导入声明
    workflow/
      SKILL.md
      references/
        planning.md
        continuity.md
        media.md
apps/server/src/agent/
  tools.ts                               已有：注册、调用、事件与错误映射
  skills.ts                              已有：技能目录及路径校验
  builtinSkills.ts                        已有：接收包资源并构造技能目录
  runtime.ts                             已有：绑定项目并装配工具
  questions.ts                           新增：问题持久化协调、等待和提交
  loop.ts                                已有：新增交互状态兼容
  prompt.ts                              新增：P1B 提取 system 文本，P1C 加入提问指令；实际位于 modules/agent/runtime
  model.ts                               已有：保留模型协议映射
apps/server/src/modules/agent/agentProject.ts           已有：管理器与回答路由接入
apps/web/src/pages/canvas/agent/
  creationAssistant.vue                  已有：挂载问题卡片
  agentApi.ts                            已有：增加专用回答请求
  agentContext.ts                        已有：增加回答回调
  agentActivity.ts                       已有：等待状态展示
packages/shared/src/agentProject.ts                   已有：增加可选问题记录与关联字段
docs/
  toolsSkillsRequirements.md             本次交付
  toolsSkillsImplementationPlan.md       本次交付
```

后续模块按 `webFetch/`、`webSearch/`、`workspace/`、`assetOperator/`、`canvas/`、`ffmpeg/` 归档到工具包的 `src/`。

依赖方向：

```mermaid
flowchart TD
    S[Server Agent 宿主] --> T[tools 服务端公开入口]
    S --> K[skills 内置资源入口]
    S --> B[H3 工程与媒体服务]
    W[Web 统一创作助手] --> V[tools 提问卡片与共享协议]
    W -->|读取状态与提交回答| S
```

工具包不反向依赖应用。`skillOperator` 接收宿主的 `list/read` 方法，不直接绕过 `runtime.ts`
中的已读资料记录和上下文上限。技能包只导出资源，不调用模型或工具。

工具包建议公开 `./core`、`./skillOperator`、`./askUser`、`./askUser/protocol`、`./askUser/questionCard` 等子路径；不要通过一个聚合入口把
Vue 和服务端代码共同导出。

## 3. 首期任务拆分

| 任务 | 前置依赖                | 交付                                 | 完成判据                                     |
|------|-------------------------|--------------------------------------|----------------------------------------------|
| T0   | 无                      | 当前工作区基线与调用点清单           | 识别已有未提交工作，保存相关文件的迁移前状态 |
| T1   | T0、总方案 P1A 验收完成 | 工作区包、技能迁移、通用工具定义边界 | 现有技能和工具行为不变，构建及相关回归通过   |
| T2   | T1                      | 问题协议、后端等待与提交、工具注册   | 模型可调用、答案可回传、取消和幂等闭环       |
| T3   | T2                      | 聊天表单、轮询状态、历史和错误交互   | 浏览器内完成真实表单提交并使 Agent 继续      |
| T4   | T2、T3                  | 重启恢复、执行模式回归、发布入口检查 | R01～R12 有实际证据，记录未覆盖限制          |

实际顺序为 T0（P0）→ 总方案 P1A 独立交付 → T1（P1B）独立交付 → T2／T3／T4（P1C）。各批次有独立变更集、验收记录和回退点；不能把存储升级、无行为迁移与提问器混入一个不可分割交付。

### T0：建立实施基线

1. 阅读当时适用的仓库规则及这两份文档，重新核对当前源码；本方案不假定工作区在文档完成后保持不变。
2. 记录 `git status --short`，保存将修改文件的现有版本；现有大量未提交 Agent 改造必须纳入基线。
3. 记录 `workflow` 四份 Markdown 的版本与内容哈希，以及现有工具列表和模型侧名称。
4. 搜索根 `skills/` 的实际代码、测试和构建引用，区分历史文档与活动入口。
5. 执行第 8 节的现有相关检查，登记原有失败和未运行项，不把历史报告当作本轮结果。

完成 T0 后先核对总方案 P1A 的验收记录，尤其是不同数据目录打开同项目、命令三种崩溃窗口、过期停止／恢复与阶段确认；前置未完成时不进入
T1～T4。不能以重置整个仓库恢复旧基线。

### T1：建立两个包、迁移内置技能并提取 Prompt

1. 根 `package.json` 的 `workspaces` 扩展为 `apps/*` 与 `packages/*`。
2. 创建两个私有 ESM 包，按实际消费关系增加 `workspace:*` 依赖：Server 使用两个包，Web 使用工具包。桌面直接消费的入口如有新增导入，再补充对应依赖。
3. 工具包使用项目现有 Zod 主版本、Vue 和 Element Plus；浏览器库使用 peer dependency，编译依赖与现有项目一致。初期无需新增第三方运行库。
4. 将 `skills/workflow/` 迁移到 `packages/skills/workflow/`，显式导出资源；修改 `builtinSkills.ts` 从技能包获取资源。
5. 保留 `apps/server/src/modules/agent/runtime/skills.ts` 的目录校验实现及现有错误码。技能包不导入 `modelStore.ts` 或宿主状态。
6. 提取工具描述类型、Schema 转换与定义构造到 `tools/core`；现有注册器保留审计和执行职责。现有 `defineAgentTool`
   可暂时作为明确的兼容导出，避免同步改动无关业务。
7. 将 `skills.list/read` 的工具定义放入 `skillOperator`。`runtime.ts` 传入当前已有的读取闭包，确保每次读取仍更新 `loaded`、
   `run.skillReads` 并执行 128 KiB 限制。
8. 现有工程、画布提案、媒体生成和交付工具继续由原宿主装配；不同时重写它们的业务实现。
9. 显式执行依赖安装以更新工作区链接及锁文件；把包类型检查加入既有检查入口，保证 `.vue` 和 Markdown 导入声明被覆盖。
10. 检查迁移后的根 `skills/`：仅迁移已知 `workflow`，如果有并发新增资料则保留，不递归清空整个目录。
11. 将 `apps/server/src/modules/agent/runtime/loop.ts` 中的 system 模板完整提取到同目录 `prompt.ts`，导出 `PromptInput`、
    `buildAgentSystemPrompt(input: PromptInput): string` 和 `agentPromptVersion`。P1B 只传入已有模板实际使用的 hasActions
    与 skillCatalog；模板内容、换行、分支与目录顺序均保持原样。loop 只调用 builder，model 仍处理协议包装，不在 Prompt
    中增加数据库读取、用户模板或工程资料。

T1 验收：迁移前后技能内容哈希一致；三个技能参考路径不变；所有既有工具名称、Schema 和作用类型一致；从非源码目录执行构建产物仍可读取内置技能。通过现有
agentRuntime／agentLoop 测试入口比较迁移前固定完整文本：hasActions 两分支、技能目录序列化、OpenAI 与 Anthropic 实际 system
请求不变；沿用执行模式与单镜回归验证行为，不从新 builder 生成期望文本，也不新增镜像测试程序。

### T2：后端提问闭环

1. 在 `askUser/protocol.ts` 定义问题及答案规则，覆盖需求文档全部字段、长度、重复键和互斥条件。供工具与服务端共同使用，避免前端自行决定服务端协议。
2. 增加 `interaction` 作用类型。`askUser/index.ts` 只执行：校验参数 → 调用注入的 `ask` → 返回
   `{ answer, values?, skipped? }`。
3. 在 `questions.ts` 中实现以项目为范围的问题协调器，注入现有读状态和持久化函数。进程内等待表属于 Agent
   管理器生命周期，不另建持久化数据库；按第 4.4 节处理现有双存储的部分提交。
4. 在工具执行上下文中提供本地调用 ID，并沿用已有 `modelCallId`、`attemptId`；问题记录关联三者。项目、画布、会话及任务身份均取自宿主。
5. 装配 `interaction.askUser`，保留已有点号名称映射。静态 JSON 结果直接交回 H3 循环，不使用 Toonflow 的 Pi
   `content/details` 包装协议。
6. 在 `installAgentProjects` 中注册专用回答路由，沿用应用错误处理和 `{ code, data, message }` 响应格式；具体协议见第 5 节。
7. 等待时设置 `run.waitingQuestionId`，不把运行任务标为制作阶段的 `paused`。当前 `planning/running`
   状态继续占用本项目执行槽，避免另一条消息接管任务。
8. 回答或取消后清除等待标识。工具完成后由现有循环调用 `session.returnTools()` 并继续，不从回答接口另外启动第二个规划任务。
9. 调整循环中“非 read 即清空重复计数”的判断：只有现有实际业务作用 `write/media/delivery` 清空；`interaction`
   不清空，防止跳过后无限重复提问。相同模型调用 ID 仍复用原调用结果。
10. 将已验证的答案纳入后续尝试上下文与对话历史；完整记录不依赖最近 12 条文本消息，详见第 6 节。
11. P1C 在 prompt.ts 增加 interaction.askUser 的适用时机、等待／跳过语义及回答不等于授权的规则，按真实注册目录展示能力，并更新
    agentPromptVersion。与问答用例共同验证 plan 不派发媒体、跳过不确认阶段、纯问答无需 stage.deliver；不把服务端执行限制仅改成提示词约束。

T2 验收：两种模型协议下，模型调用提问 → 状态可读 → API 提交 → 原工具回传 → 后续模型响应。无效回答保持等待，重复提交不重复继续，停止信号能结束等待。

### T3：聊天界面接入

1. 实现 `questionCard.vue`：接收问题记录与提交状态，通过事件发送回答／跳过数据。组件不自行构造项目 URL，不导入服务端或请求配置。
2. 使用 Element Plus 实现七种字段；处理 `false`、`0`、空数组、可选空值和选择项。表单初始值与字段校验在一个地方定义。
3. 在 `creationAssistant.vue` 依据 `message.questionId` 挂载卡片，保持原文字消息与提案组件路径。缺失记录的历史消息仍显示保存的文字摘要。
4. 在 `agentApi.ts` 增加专用 `answerQuestion` 请求，在 `agentContext.ts` 暴露回调并由画布宿主实现。
5. 不调用现有通用 `agentCommand()` 提交答案：它会 `flushSave()`，补入当前画布和工程修订号，不适合回答原任务的表单。
6. 回答回调始终使用问题原绑定；只刷新 Agent 状态，不要求保存或刷新画布 JSON。响应返回回执后，状态重新读取失败也不能让已经提交的答案变成可编辑。
7. 提交前固定本次 payload 与 `requestId`。网络结果不确定时先刷新回执状态或原样重试；若要修改 payload，必须先确认上次未接受，再生成新请求
   ID。
8. 更新进度展示：根据 `waitingQuestionId` 显示“等待你补充信息”；停止按钮可用，原“确认并继续”仍只处理制作阶段。
9. 沿用状态轮询；切换查看画布不重绑问题，显示返回所属画布的入口。任务和问题关联不能依赖当前组件的 `canvasId`。
10. 修改迁移后的 `workflow/SKILL.md`：必要信息使用提问器，合理可推断内容避免反复询问；跳过不代表授权。此时更新技能版本，不混入
    T1 的无行为迁移。

T3 验收：完成简单题、多字段、跳过、非法回答、网络重试、刷新和跨画布查看；表单回车不发送新聊天，表单快捷键不操作画布。

### T4：恢复及集成收尾

1. 扩展现有启动恢复逻辑：所有 `waiting` 问题转为 `interrupted`，清理运行等待标识，任务仍按现有规则暂停；保留已回答／已跳过记录。
2. 按总方案第 6.5 节先校验原 Run／attempt／controlRevision，设置停止派发闸门并中止等待，串行提交问题终态，再等待 worker
   结束。停止写入失败仍维持进程内闸门；不能留下永久 Promise，也不能让迟到的停止请求影响新任务。
3. 验证保存答案后、交回模型前退出进程的情况：重启可读答案，用户继续时答案进入新尝试上下文，已完成业务操作不重放。
4. 检查提问没有写入 `run.operations`，不会触发现有“已执行工程操作则必须 stage.deliver”的最终回复门槛。
5. 保留现有制作阶段检查：回答“同意”、布尔 true、跳过都不能直接调用 `confirmAgentStage`、修改 `executionMode` 或扩大镜头范围。
6. 核对旧状态缺少新增字段时的默认值、跨画布状态投影及已有提案展示。
7. 验证等待期间的模型连接配置锁：首期沿用当前尝试的锁，提示用户停止任务后再改配置。确认它只是防止配置更改，不新增占用模型计算的轮询请求。
8. 更新活动使用文档、公开导出与复制来源记录，执行第 8 节必要检查。按实际需要验证桌面产物，区分类型检查、构建和安装运行结果。

## 4. 状态设计与服务端执行顺序

### 4.1 持久字段

以下为设计字段，实际类型应复用现有项目身份和工具定义类型。

| 位置            | 字段                                                           | 用途                                                |
|-----------------|----------------------------------------------------------------|-----------------------------------------------------|
| `AgentState`    | `questions?: AgentQuestion[]`                                  | 项目级问答记录，不随激活画布搬动；每条自带原绑定    |
| `AgentMessage`  | `questionId?: string`                                          | 问题卡片在时间线中的锚点；`text` 保留标题／说明回退 |
| `AgentRun`      | `waitingQuestionId?: string`                                   | 当前尝试正在等待的问题                              |
| `AgentQuestion` | `id, projectId, conversationId, canvasId, runId, attemptId`    | 对象及作用域                                        |
| `AgentQuestion` | `callId, modelCallId`                                          | 本地事件和供应商工具调用关联                        |
| `AgentQuestion` | `request, status, createdAt, finishedAt?`                      | 不可变表单快照及状态                                |
| `AgentQuestion` | `submission?: { requestId, fingerprint, result, submittedAt }` | 成功回答或跳过的幂等回执                            |
| `AgentQuestion` | `endReason?: string`                                           | 取消／中断原因，限稳定短文本或错误码                |

`status` 为 `waiting / answered / skipped / cancelled / interrupted`。最终状态不可重新打开；后续再问必须创建新问题 ID。

创建和提交只更新会话状态，调用 P1A 的统一 stateStore，不直接调用旧 `persist` 或会重建画布的 `save(state, true)`，不增加工程内容
`revision`。读取接口继续返回当前项目范围内的记录；前端按消息和原绑定显示，不能把问题归入另一张画布的任务。

### 4.2 状态机

```mermaid
stateDiagram-v2
  [*] --> waiting: 工具调用且问题持久化成功
  waiting --> answered: 答案通过校验并保存
  waiting --> skipped: 用户明确跳过并保存
  waiting --> cancelled: 用户停止任务
  waiting --> interrupted: 进程重启或任务上下文丢失
  answered --> [*]
  skipped --> [*]
  cancelled --> [*]
  interrupted --> [*]
```

同一项目首期至多一个待回答问题，沿用串行工具执行和单个项目
worker。模型一次请求多项工具时按原顺序执行，遇到提问停在该调用处；用户回答后继续后面的工具，不擅自把整批调用当成用户已同意。

### 4.3 创建与提交

创建顺序：

1. 核对任务／尝试仍有效、取消信号未触发。
2. 以 `(runId, attemptId, modelCallId)` 检查重复创建，参数改变时报冲突。
3. 建立内存等待条目，保存问题快照、聊天锚点及等待标识。
4. 保存失败则撤销内存条目并让工具报错，不能展示无从提交的问题。
5. 通过现有状态读取让前端获得卡片；再次检查取消信号，确保注册监听期间的停止不被遗漏。

提交顺序：

1. 核对项目和问题归属，规范化提交体，检查已有幂等回执。
2. 若不是成功请求重试，核对原任务、画布、会话、尝试和内存等待是否一致，且问题仍为 `waiting`。
3. 按已保存的 request 校验答案；生成可读 `answer` 与结构化 `values`，计算规范化提交摘要。
4. 在同一问题的串行临界区重新读取最新状态，保存唯一终态、回执及可读用户回答消息，清除等待标识。
5. 确认保存成功后移除内存等待、取消监听并 resolve；工具循环自行回传结果。确认未提交的失败保持等待；部分提交按第 4.4
   节核对，不能仅凭一次异常认定答案未保存。

停止、回答、重复提交共用上述状态转移入口。若停止已中止 signal，即使回答抢先保存，也不能继续请求模型；已保存答案仍可在下次显式恢复时读取。

### 4.4 统一存储提交与回答核对

当前源码的 `persist` 是先写 JSON、再写数据库，属于需要由总方案 P1A 替换的基线；以下为目标行为，不允许在提问器内部复制旧顺序。

- stateStore 在项目队列内准备候选副本，并在单一 SQLite 事务内提交回答、状态、幂等回执、事件和项目索引；该事务为提交点。
- 候选准备或事务失败：确认数据库无回执后保留原等待，相同请求可重试；孤立候选不能当成已提交答案。
- 数据库已提交、副本替换失败：返回已接受回执及同步状态，不新增回答、不 resolve 等待；只修复副本，确认同步且未停止时才唤醒一次。
- 提交结果无法核实时：冻结该项目新写入与派发，保留原数据；使用相同 requestId 核对，不接收另一份答案。
- 重启先取得项目归属并核对副本，再按原绑定标记问题中断；已提交答案在下次显式恢复中读取，不重放媒体或旧模型调用。

P1C 只消费统一提交接口，不再重写存储基础。Q17 覆盖候选准备失败、事务失败、数据库已提交后副本替换失败，以及修复与停止竞争；只有完成对应故障核对才可记为通过。

## 5. 回答 API 约定

```http
POST /api/projects/:projectId/agent/questions/:questionId/answer
Content-Type: application/json
```

回答请求：

```json
{
  "requestId": "提交用UUID",
  "runId": "问题原任务ID",
  "attemptId": "问题原尝试ID",
  "conversationId": "default",
  "canvasId": "问题原画布ID",
  "values": {
    "projectType": "广告片",
    "mainContent": "介绍通勤背包的收纳功能"
  }
}
```

简单题使用 `answer` 替代 `values`。跳过使用 `skipped: true`，同时不传 `answer/values`。不传工程 `revision`，不接受浏览器提交的新字段定义。

成功响应示例：

```json
{
  "code": 200,
  "data": {
    "questionId": "问题ID",
    "status": "answered",
    "result": {
      "answer": "作品类型：广告片\n核心内容：介绍通勤背包的收纳功能",
      "values": {
        "projectType": "广告片",
        "mainContent": "介绍通勤背包的收纳功能"
      }
    }
  },
  "message": "成功"
}
```

拟定错误语义：

| HTTP / 错误码                        | 情况                                   | 前端行为                           |
|--------------------------------------|----------------------------------------|------------------------------------|
| 400 `AGENT_ANSWER_INVALID`           | 类型、必填、选项、长度或互斥条件无效   | 展示字段提示，保留输入和等待       |
| 404 `AGENT_QUESTION_NOT_FOUND`       | 问题不存在或不属于目标项目             | 刷新状态，停止向该 ID 提交         |
| 409 `AGENT_QUESTION_CLOSED`          | 已回答、跳过、取消或中断后收到新提交   | 展示真实终态，不能覆盖             |
| 409 `AGENT_QUESTION_CONTEXT_CHANGED` | 任务／尝试／画布绑定失效或 waiter 缺失 | 刷新并提示任务已变化               |
| 409 `IDEMPOTENCY_CONFLICT`           | 同一提交 ID 对应不同规范化内容         | 不自动换 ID 覆盖旧结果             |
| 500／既有存储错误码                  | 持久化失败                             | 保留输入，可重试；不得让工具先继续 |

同一成功提交重试时，即使任务已经进入下一阶段或完成，也返回保存的回执。该重试不能再次写用户消息、resolve 等待或启动 worker。

问题创建与提交均沿用宿主的项目访问入口、HTTP 请求体限制和错误格式；不要新增可传任意工具名执行的通用 HTTP 接口。

## 6. 历史、上下文与恢复

### 同进程

工具调用的 Promise resolve 后，现有模型会话得到真实工具结果，无需把用户答案伪装成第二次 `messages` 请求。等待时间不计入模型请求耗时；保留
`loop.ts` 当前按 `session.complete()` 累计耗时的方式。

对话中保存一次问题锚点和一次回答／跳过消息，回答消息带原画布与会话身份；卡片通过问题记录展示完整结果。旧客户端只读文字时仍能理解问答。

### 跨进程

启动恢复只更新已存在的 Agent 状态，不自动重新派发模型或媒体请求。`waiting` 变成 `interrupted`；已接受的回执保留，仍支持相同成功请求的查询式重试。

用户继续后，将本任务已回答／已跳过问题形成明确的 `questionHistory` 上下文，带问题 ID、问题文本及结果。不要仅依靠最近 12 条
`messages`；也不要按表单文本相似度自动把旧答案填进新工具调用。

当前任务的问答上下文设置 128 KiB 总预算，并继续受现有输入上下文检查约束。超限时返回明确限制、保留完整历史，不静默丢弃答案后声称全部已读取。其他任务问答仍通过现有会话历史提供，不把所有项目历史无限注入。

制作操作继续使用原 `operationId` 和任务记录，恢复不得重发已完成或提交结果不确定的媒体任务。新尝试应先读取当前工程和原阶段记录。

## 7. 后续工具批次的执行包

以下批次在首期完成后按产品需求承接。每批都先接入实际可用工具，再更新技能说明；不提前向模型注册空实现。

| 批次        | 文件落点与实现动作                                                                                     | 首轮范围／完成条件                                                                                  |
|-------------|--------------------------------------------------------------------------------------------------------|-----------------------------------------------------------------------------------------------------|
| C1 网页读取 | `tools/src/webFetch/`：迁入静态正文提取、重定向、大小及超时处理，包装为 `web.fetch`；配置由宿主提供    | 成功、非文本、超限、重定向和取消有明确结果；保留 URL，不执行页面脚本                                |
| C2 搜索     | `tools/src/webSearch/`：按需要选择搜索提供方，注册 `web.search`，配置接入现有服务端设置存储和相应 UI   | 首版以一个提供方闭环；密钥不进入聊天状态，无配置时明确不可用                                        |
| D1 文件读取 | `tools/src/workspace/`：提供 read/list/grep/find；注入 `projectFileStorage.ts` 及现有文件边界所需封装  | 项目相对路径、分页／截断、文本限额、取消；不通过 SDK 另开任意磁盘读取                               |
| D2 文件写入 | 同一模块增加 write/edit；复用文件版本和受保护目录检查                                                  | plan 模式先以不可用／拒绝明确写入为首版策略；若产品需要预览写入，单独实现文件提案后开放；冲突不覆盖 |
| D3 全局素材 | `tools/src/assetOperator/`：适配 `assets.ts` 的读取、创建、更新、移动及后续明确管理能力                | 先读后写；复用 revision，区分素材库对象与项目副本；不绕开制作模式                                   |
| E1 画布查询 | `tools/src/canvas/` 定义协议，宿主提供当前画布查询                                                     | 先实现 get/findNodes/getNodes/getEdges；服务器快照读取标注版本，未保存前端状态不能冒充已保存状态    |
| E2 画布修改 | 复用 `canvas/index.vue`、保存队列、撤销和已有提案入口，按操作补充前后端命令通道                        | 第一批新增节点／连线；plan 模式产生提案。未实现相应提案语义的变更暂不注册，不通过直接改 JSON 绕过   |
| E3 节点函数 | 为 H3 节点显式登记可用函数，提供 getNodeTools/callNodeTool                                             | 参数来自真实注册表；生成接回现有模型与任务管理；确认、取消、幂等有效                                |
| F 媒体处理  | `tools/src/ffmpeg/` 定义 probe/process；注入现有执行和路径服务，按操作复用 `ffmpegFrames.ts`、制作服务 | 先 probe，再明确的截帧／拼接等处理；记录输入输出与任务结果，支持取消                                |

E2 开始前必须补齐该批的画布命令协议：绑定 `projectId/canvasId/runId/commandId`
，说明谁执行、谁保存、谁回执、重复命令如何去重、前端离线和超时如何结束。可沿用状态轮询承载命令，不直接复制 Toonflow
的流通道。涉及数据的变更复用 H3 的事务／提案策略；视口和选择状态属于前端交互操作。

未来若开放浏览器，需要同时规划浏览器运行时及会话；沙盒需要文件导入导出和执行资源；三维需要 Kiln 与模型产物接入。这些任务不以创建同名工具目录视为完成。

可编辑 Skill 另设用户数据目录及内容版本，不修改 `packages/skills` 的安装内嵌资源；其写入与注册规则在对应批次另行确定。

## 8. 验证步骤和验收用例

### 8.1 本次文档交付检查

只检查文档存在、交叉链接、源文件引用及工作区变更范围。本次不安装依赖、不启动服务、不运行测试或构建，也不更新旧阶段的验证结论。

### 8.2 后续实施使用的现有命令

以下从仓库根目录执行，每条单独运行、检查退出结果。T1 增加包后需使根类型检查覆盖新包，不能仅因原命令成功就宣称包内文件均已校验。

```powershell
bun run typecheck
bun test apps/server/test/agentRuntime.test.ts apps/server/test/agentLoop.test.ts apps/server/test/agentActions.test.ts
bun test apps/server/test/agentProject.test.ts apps/server/test/unifiedAssistant.test.ts
bun test apps/web/test/agentActivity.test.ts
bun run build
bun run typecheck:desktop
```

T1 重点复用现有 `agentRuntime.test.ts` 的“构建产物在其他目录读取内置技能”用例。T2～T4
在现有相关测试文件中增加有行为意义的问答、竞态和恢复用例；不为单纯文件移动新增镜像式测试。

浏览器验证优先扩展并复用已有统一助手验证入口：

```powershell
bun apps/web/test/unified-assistant-smoke.ts
```

执行前阅读该脚本的环境与数据约定，使用独立临时工程和本地模型夹具；不默认连接真实付费模型或改写真实项目。桌面安装验证如未实际完成，在报告中单独标为未验证。

### 8.3 提问器行为用例

| 用例 | 操作                                         | 预期                                           | 对应需求 |
|------|----------------------------------------------|------------------------------------------------|----------|
| Q01  | OpenAI 协议模型提出简单题，回答后继续        | 正确 tool_call_id 对应一次工具结果             | R04      |
| Q02  | Anthropic 协议执行相同流程                   | 正确 tool_use_id 对应一次 tool_result          | R04      |
| Q03  | 七种字段组合，提交 0、false、多选            | 类型保留、可读摘要正确                         | R05      |
| Q04  | 缺顶层说明、重复 field、非法选项、额外答案键 | 工具参数可修正；无效答案不结束等待             | R05      |
| Q05  | 必填项未填直接跳过                           | 返回 skipped，工程和阶段确认不改变             | R06      |
| Q06  | 提交成功但丢失响应，原请求重发               | 同一回执，无重复消息和模型继续                 | R08      |
| Q07  | 两个页面用不同 ID 同时提交                   | 一次成功，另一请求冲突                         | R08      |
| Q08  | 回答与停止竞争                               | 终态唯一，停止后不再请求模型／媒体             | R09      |
| Q09  | 等待时刷新、收起、查看另一画布               | 问题仍在原绑定，回原画布可回答                 | R07      |
| Q10  | 等待时间长于短文本超时                       | 未自动结束；回答后只按模型耗时扣预算           | R10      |
| Q11  | 等待时重启服务，提交旧卡片                   | 显示中断、旧提交拒绝，任务未自动运行           | R09      |
| Q12  | 保存回答后重启，再点击继续                   | 新尝试读取答案，既有媒体操作不重复             | R09      |
| Q13  | 仅问答后模型正常结束对话                     | 不因 interaction 要求 stage.deliver            | R11      |
| Q14  | plan 模式回答“同意生成”                      | 不自行切 auto，不自动提交媒体                  | R06、R12 |
| Q15  | 无新字段的旧工程和普通单镜精修               | 正常打开、提案范围与修订校验仍有效             | R11、R12 |
| Q16  | 反复相同提问／跳过、问答上下文超限           | 预算生效，明确停止，历史保留                   | R10      |
| Q17  | 文件、数据库或提交后附带更新失败，再重试     | 区分未提交与已提交回执，状态可核对，只继续一次 | R08、R09 |

## 9. 关键文件改动清单

| 文件／范围                                               | 首期预计变更                                                |
|----------------------------------------------------------|-------------------------------------------------------------|
| 根及应用 `package.json`、`bun.lock`                      | 工作区和显式依赖，检查入口                                  |
| `packages/tools/**`                                      | 工具公共定义、技能读取工厂、提问协议和卡片                  |
| `packages/skills/**`、原 `skills/workflow/**`            | 迁移既有资源及显式包导出                                    |
| `apps/server/src/modules/agent/runtime/tools.ts`         | 消费公共定义，补充本地调用身份，保留注册和执行              |
| `apps/server/src/modules/agent/runtime/builtinSkills.ts` | 改为消费技能包资源                                          |
| `apps/server/src/modules/agent/runtime/runtime.ts`       | 装配技能工具与提问器，保持读取跟踪和业务策略                |
| `apps/server/src/modules/agent/runtime/prompt.ts`        | P1B 纯函数提取既有 system 文本；P1C 添加提问规则及版本记录  |
| `apps/server/src/agent/questions.ts`                     | 问题协调器及幂等、取消、持久化顺序                          |
| `apps/server/src/modules/agent/runtime/loop.ts`          | 调用 Prompt builder；interaction 重复计数规则与等待状态兼容 |
| `apps/server/src/modules/agent/agentProject.ts`          | 注入协调器、回答路由、问答上下文与启动恢复                  |
| `packages/shared/src/agentProject.ts`                    | 可选 questions、questionId、waitingQuestionId               |
| `apps/web/src/pages/canvas/agent/*` 相关文件             | 表单挂载、专用回答方法、状态和历史                          |
| `apps/web/src/pages/canvas/index.vue`                    | 提供回答回调，区别于会保存画布的通用命令                    |
| 现有 Agent 测试与统一助手验证入口                        | 行为回归与新增问答用例                                      |

首期不要求修改图片／视频供应商协议、媒体队列、现有资产存储或整个画布节点体系。模型 `model.ts`
原名称映射预期可直接复用；若实施发现需要调整，需通过两种协议用例证明。

## 10. 完成记录与恢复方案

每个任务交付记录：实际修改范围、行为变化、运行过的命令和结果、已知限制。首期以需求文档 R01～R12 和本方案 Q01～Q17
对照验收；没有执行的项目明确写“未验证”。

若需要撤回某批实现，按 T0 保存的文件版本逐项恢复该批差异，不重置用户已有改动。问答新增字段是可选字段，回退前单独保留包含问答历史的
Agent 状态副本；旧版本可能在后续写入中丢弃未知字段，不能把代码可回退等同于新数据必然保留。

本文仍未实施。下一步先完成总方案 P0／P1A 的独立计划和验收，再进入 T1；已有 `packages/shared`，不再把整个 packages 目录列为未创建。新增
tools／skills 包及提问器均为待开发。
