# H3-Video 模型供应商与端云协同设计

状态：核心功能实施中（阶段 A、B 基本完成，阶段 C、D 已形成首个适配器闭环）
版本：1.2
修订日期：2026-12-11
适用范围：单用户、应用级配置，先完成模型功能

## 1. 目标与实施边界

用户在 Web 设置中配置供应商、API 地址、密钥和模型，在创作台选择文本模型，在画布图片/视频节点选择对应模型。所选模型必须实际参与执行，任务可以分别使用本地和云端服务。

本文所说的“端云协同”是按任务选择和组合服务，例如云端文本规划 + 本地 H3 视频，或本地文本规划 +
云端图片/视频。首版不做模型权重拆分、自动调度或自动选择供应商。

首版以单用户、应用级模型目录为前提。所有项目复用同一套供应商配置，项目和节点保存模型选择。登录、角色权限、多用户数据隔离、配额系统不属于核心功能的前置条件，后续需要时再补。

本文既作为后续实施依据，也记录当前实现状态。代码中的协议适配器已通过本地契约测试不等于用户账号已完成真实云端生成；云供应商仍须由用户配置有效
API Key、可用模型和额度后逐项验证。

### 1.1 当前实现状态（2026-12-11）

- 阶段 A 基本完成：供应商、模型、能力路由、默认模型、加密凭据、连接测试、模型目录与设置界面已经接入。
- 阶段 B 基本完成：创作台支持本地规则、OpenAI Chat Completions、Anthropic Messages和本地 Qwen；识别与规划记录实际来源，明确选择失败时不静默换模。
- 阶段 C 已接入统一媒体 Job、本地 H3 和 SiliconFlow 视频，画布节点及项目制作队列按 modelId 执行并将结果保存为项目资产。
- 阶段 D 已接入本地 ComfyUI checkpoint 图片、SiliconFlow 图片和 OpenAI Images，图片节点通过统一 Job 执行。
- SiliconFlow 视频首帧目前需要公网可访问地址。项目内私有素材尚未实现安全公网托管，因此选择该适配器并携带首帧时会明确拒绝，不会伪造可访问地址。
- 登录、权限、多用户、成本与配额仍按范围约定延期；Codex/Responses、音频模型和更多媒体供应商尚未实现。
- 当前自动化验证覆盖类型检查、文本规划、统一媒体任务、幂等提交、凭据加密和项目制作队列。真实云端连通性未使用用户密钥验证，不能标记为“已真实连接”。

### 1.2 核心交付范围

1. 设置：供应商列表 → 添加/编辑 → 模型列表 → 添加模型，支持刷新保存和服务重启后继续使用。
2. 文本：创作台选择模型，选择贯穿创作要求识别、分镜规划、重新规划和项目记录。
3. 视频：画布单节点和项目制作队列共用动态路由，支持本地 H3 与首个云视频适配器。
4. 图片：实现真实生成执行器，支持首个本地 ComfyUI 图片工作流和首个云图片适配器。
5. 任务：提交、查询、取消能力说明、恢复和结果保存；兼容已有项目。

完成阶段 A～D 即完成核心功能。阶段 E 是后续增强，不阻塞前四阶段验收。用户无需先配置登录体系或手动部署密钥管理平台。

## 2. 设计原则

1. **用户选择决定执行模型。** 前端提交稳定的内部模型 ID，后端解析该模型对应的供应商与适配器并实际调用。H3
   是可选的本地视频模型之一，用户可以更换；不得忽略选择而始终调用 H3。
2. **能力与部署位置分开。** 文本、图片、视频是能力分类；本地、自建、云端是服务位置。本地不是一种 API 协议。
3. **供应商、模型、能力路由和任务分层。** 供应商保存默认连接和凭据；模型保存实际型号；能力路由确定该型号处理某类任务时使用的适配器；任务保存本次执行的选择和状态。
4. **不自动换模型。** 明确选择失效或调用失败时显示错误并保留选择，由用户重试或换模。没有显式选择时只使用明确设置的默认值，不按列表顺序挑选模型。
5. **本地服务独立可选。** 选择云端模型时，不因本地 Qwen、H3、GPU 或 ComfyUI 未启动而阻止执行。健康检查按当前模型进行。
6. **先完成可用功能。** 首版使用简单的配置修改锁保护未完成任务，不建立完整的历史配置版本库。登录、复杂审计、成本统计和自动密钥轮换后补。
7. **基本凭据保护随功能交付。** 云 API 由后端调用，密钥不回传、不进入画布或日志；保存和重启后的可用性必须一并实现。
8. **手动添加模型是正式流程。** 模型目录接口可选，获取目录失败不影响手动添加；填写未知协议不会自动生成适配器。

## 3. 当前项目基线与改造入口

以下为当前代码核对结果，实施前仍需检查最新变动：

| 位置                                                                     | 当前行为                                                                     | 本方案需要的变化                                          |
|--------------------------------------------------------------------------|------------------------------------------------------------------------------|-----------------------------------------------------------|
| apps/web/src/pages/settings/settingsDialog.vue                           | 已有分类和列表/编辑样式；文本只读，图片占位，媒体配置 H3 地址                | 接入真实供应商、模型目录和通用编辑表单                    |
| apps/web/src/api/workspace.ts                                            | GET/PUT /api/settings/model 和 H3 测试                                       | 增加供应商、模型、默认值客户端接口                        |
| apps/web/src/pages/home/index.vue、apps/web/src/app.vue                  | 创作事件主要传名称和 prompt                                                  | 传递 textMode、textModelId、draftId                       |
| apps/web/src/pages/storyboard/index.vue、storyboardApi.ts                | analyze 和 plan 是两个请求                                                   | 两条链路携带同一模型选择，保存实际执行来源                |
| apps/server/src/serverApp.ts                                             | analyze 使用本地规则；plan 经 requestH3Storyboard 调本地服务，失败可规则回退 | 抽离文本规划服务，取消新链路的隐式换模                    |
| apps/server/src/modules/models/h3Client.ts                               | 固定 MiniMax H3 ComfyUI 工作流                                               | 封装为一个独立本地视频适配器，H3 内部工作流仍按其要求执行 |
| apps/server/src/modules/production/production.ts                         | 工厂和运行态依赖 createH3Client，使用 promptId                               | 按每个镜头的 jobId/modelId 调用通用执行器                 |
| apps/web/src/pages/canvas/nodes/imageGenerationNode.vue                  | 仅健康检查，h3-image-pro/turbo 是占位选项                                    | 真实图片生成与结果回传                                    |
| apps/web/src/pages/canvas/nodes/videoGenerationNode.vue                  | 模型 getter、健康检查、参数及状态查询依赖 H3                                 | 动态目录、模型能力、应用 jobId                            |
| apps/web/src/pages/canvas/nodeSpecs.ts、canvas/index.vue、服务端建图逻辑 | 多处写入固定模型和 5/10/15 秒、24 fps                                        | 新节点使用显式默认模型，参数在选模后解析                  |
| SQLite settings 与画布 JSON                                              | h3BaseUrl 为简单设置，节点 model 为旧字段                                    | 幂等迁移、统一数据源和 schemaVersion                      |

不能只修改下拉框。建项目、重新生成画布、批量制作、刷新恢复和输出下载都要检查是否仍绕过模型选择。

## 4. 模型目录与首版接入范围

### 4.1 术语和标识

| 概念        | 定义                                                         | 示例                                        |
|-------------|--------------------------------------------------------------|---------------------------------------------|
| Provider    | 用户配置的一条供应商连接，可为同一平台添加多条不同账号连接   | SiliconFlow、Claude、本地 ComfyUI           |
| Model       | 内部稳定 ID + 供应商实际 modelKey                            | 内部 mdl_xxx，实际 Pro/moonshotai/Kimi-K2.5 |
| Model route | 某个模型执行某类任务时使用的 adapterType、端点覆盖和能力约束 | text / image / video 路由                   |
| Location    | local / self-hosted / cloud，按服务端实际可访问位置填写      | 本机 ComfyUI、局域网 vLLM、云 API           |
| Job         | 应用的一次媒体生成任务，拥有独立 jobId                       | 本地或云端镜头任务                          |
| Remote job  | 供应商侧的任务标识，不直接当作应用主键                       | ComfyUI promptId、云端 requestId            |

本地地址由 H3-Video 后端访问。浏览器所在电脑的 localhost 不一定是后端所在机器；设置页应提示“本地地址相对于服务端运行环境”，兼顾
Windows、WSL 和远程部署。

### 4.2 首版适配目标

下表是本次设计确定的实现范围。云端媒体优先选用户已提出的
SiliconFlow；表中路径为待实施核验的协议目标，没有使用用户密钥进行真实生成测试。具体云图片/视频型号从用户账号目录或手动输入取得，不承诺型号长期在线。

| 类型 | 适配器标识               | 首版服务/协议目标                                                                              | 输入与响应                                     | 实施阶段 |
|------|--------------------------|------------------------------------------------------------------------------------------------|------------------------------------------------|----------|
| 文本 | openai-chat              | DeepSeek、SiliconFlow、Moonshot/Kimi、Xiaomi 及兼容网关；本地 Ollama/vLLM/LM Studio 的兼容端点 | Chat Completions，首版非流式文本结果           | B        |
| 文本 | anthropic-messages       | Claude 官方或兼容 Messages 服务                                                                | Messages 请求与文本块归一化                    | B        |
| 文本 | local-qwen-storyboard    | 现有 H3_STORYBOARD_URL 的专用分镜服务                                                          | 提交规划、轮询、标准化分镜/识别结果            | B        |
| 视频 | comfyui-h3-video         | 现有 MiniMax H3 本地服务                                                                       | 文生/首帧图生视频，ComfyUI 异步 prompt         | C        |
| 视频 | siliconflow-video        | SiliconFlow 视频任务接口，目标 POST video/submit、POST video/status                            | 文本/供应商实际支持的首帧格式，异步任务        | C        |
| 图片 | comfyui-checkpoint-image | 本地 ComfyUI 标准 checkpoint 文生图工作流                                                      | 首版文生图、异步 prompt、SaveImage 输出        | D        |
| 图片 | siliconflow-image        | SiliconFlow 图片生成接口，目标 POST images/generations                                         | 首版文生图，URL/Base64 结果按官方契约解析      | D        |
| 图片 | openai-images            | 明确实现 Images Generations 协议的云端或自建服务                                               | 文生图、URL/Base64；不假定所有文本兼容网关支持 | D        |

实际生成能力是“应用适配器支持 ∩ 所选模型能力”。同名平台的兼容网关也需要独立验证。每个适配器交付时应记录官方接口地址、核验日期、已验证模型、认证方式、样例响应和限制；模拟测试通过与真实账号验证分别标记。

本地图片工作流首版明确采用 CheckpointLoaderSimple → CLIPTextEncode → EmptyLatentImage → KSampler → VAEDecode →
SaveImage。checkpoint 名称从用户当前 ComfyUI 目录选择并在模型路由配置中保存，首版以可用的 SD1.5 checkpoint
工作流验收。支持其他结构的模型时增加相应模板，不将任意 safetensors 文件自动视为兼容。

本地图片执行器属于阶段 D 必做内容；模型权重由用户已有环境提供。没有 checkpoint 时显示缺失项，不以自动下载大型模型作为供应商设置的隐含操作。

### 4.3 供应商预设与扩展边界

添加供应商时提供 DeepSeek、Kimi/Moonshot、Claude、OpenAI API、SiliconFlow、Xiaomi、本地、自定义等预设。预设填写名称、地址提示和推荐适配器，不附带共享密钥。Kimi
经 Moonshot 官方连接与经 SiliconFlow 连接是两条独立供应商记录。

Codex 保留为待接入项，直到确认具体 API、模型和认证契约后启用。OpenAI API 模型经所支持的 API 协议接入，不能把 Codex/CLI
的登录凭据当作普通 API Key。OpenAI Responses 是独立后续适配器，本版不显示为已经支持。

音频、OCR、视觉理解、图像编辑和任意 ComfyUI 工作流不包含在首版必做能力中。这里的“文字识别”指对用户输入的创作文字进行理解和结构化；如后续需要读取上传图片中的文字，应增加视觉输入/OCR
能力，不混入普通文本模型接入。

## 5. 设置交互与模型管理

### 5.1 列表 → 编辑

入口沿用左下角“更多 → 设置”。“通用设置”是标题，下方“文本模型”“图片模型”“媒体模型”是分类按钮；媒体模型首版管理视频，音频后补。

进入分类先展示供应商卡片，再点“编辑”进入编辑页。卡片显示名称、位置、当前分类模型数、连接状态、编辑、启用/停用和删除操作。添加时选供应商预设或自定义。

同一供应商跨分类复用同一 providerId 和密钥；编辑页的模型列表按当前分类过滤，并提供查看全部模型入口。空分类中的“添加供应商”支持“新建连接”或“复用已有连接并添加该类模型”，避免相同密钥被无意复制多次。

新增目录初始为空时，卡片仍应可在创建入口显示以便添加首个模型。模型停用/删除不会将其余分类的模型一起删除。

### 5.2 供应商字段

- 显示名称、预设类型、位置标签、默认 Base URL、启用状态。
- 认证方式首版为 none、bearer、anthropic-api-key；适配器明确允许的认证方式，并生成对应请求头。
- API Key：已保存时仅显示已配置和掩码；输入为空默认保留，明确操作才能清除。
- 可选自定义请求头：过滤控制头，敏感值按密钥规则加密和脱敏。
- 高级设置：请求超时和备注。路径由适配器拼接，不要求用户填写完整生成 URL。

一个 provider 只有一组默认凭据。需要不同账号或不同凭据时添加另一条连接；首版不设计逐模型独立密钥。

Base URL 去尾部斜杠并按路径前缀拼接。例如 https://api.siliconflow.cn/v1 加 chat/completions 得到
/v1/chat/completions，不能使用丢弃 /v1 的根路径拼接。modelKey 放入 JSON 字段，不对其斜杠做路径编码或截断。

### 5.3 添加模型与能力路由

模型字段为显示名、实际 modelKey、启用状态，以及至少一条路由。每条路由指定 taskType（text/image/video）、adapterType、可选 Base
URL 覆盖和模型参数。一个模型可有多条能力路由，避免将整个供应商固定为一种协议。

例：同一 SiliconFlow provider 下，文本模型路由选择 openai-chat，图片模型路由选择 siliconflow-image，视频模型路由选择
siliconflow-video，均复用默认连接和凭据。

路由参数包括可用比例、时长、尺寸、是否支持参考图/首帧、默认值等。设置页提供常用表单和受校验的高级参数
JSON；不要求普通用户编写供应商代码。自定义供应商也必须选择已有适配器，首版不执行网页输入的脚本。

“读取模型目录”与“手动添加”并存。获取目录只返回候选项，用户确认后才保存；未提供能力元数据时由用户选择类型并经适配器校验。刷新失败保留已有模型，出现于目录不代表已验证可生成。

### 5.4 用户给出的配置示例

~~~json
{
  "name": "SiliconFlow Kimi",
  "providerType": "siliconflow",
  "location": "cloud",
  "baseUrl": "https://api.siliconflow.cn/v1",
  "authType": "bearer",
  "credentialAction": "replace",
  "credential": "<由用户在网页输入，不写入日志>",
  "models": [{
    "displayName": "Kimi K2.5",
    "modelKey": "Pro/moonshotai/Kimi-K2.5",
    "routes": [{ "taskType": "text", "adapterType": "openai-chat" }]
  }]
}
~~~

示例保留模型 ID 原文，仅表达配置格式。账号是否有权限、该型号是否在线，以模型测试和实际调用为准。

## 6. 选模规则与文本创作链路

### 6.1 默认值与失败行为

明确选择优先级：本次请求/节点显式选择 > 项目默认 > 应用默认。三者均不存在时返回 MODEL_SELECTION_REQUIRED 并提示配置；已有默认失效时返回
MODEL_UNAVAILABLE，不继续查找其他模型掩盖失效。

新建节点把当时解析出的默认模型写入 modelId，后续改变全局默认不覆盖已有节点。选择器明确显示供应商、模型名和位置；选择一个模型不自动改全局默认，“设为应用默认”“设为项目默认”是独立操作。

首次迁移将本地 Qwen 和 H3 注册为初始默认记录，只有初次初始化设置，不覆盖用户后续选择。它们是可更换默认项，未启动时显示未就绪。未配置本地图片模型时图片默认留空。用户选择云端模型后不依赖本地服务健康检查。

首版 fallbackPolicy 固定为 none：鉴权、超时、格式错误等均保留原模型并报错。用户手动改选后视为新的执行请求。自动回退和自动重选不在本版范围内。

保留“本地规则（不调用模型）”作为单独的 textMode: rules 选项；它不是伪造的模型记录。模型模式使用 textMode: model +
textModelId。规则模式不传 textModelId，也不在模型失败后自动进入。

### 6.2 创作台、分镜页和项目保存

固定使用 textModelId 字段，不再保留多个候选字段名。流程如下：

~~~text
创作台：文本模型选择 + prompt
    → create 事件传 textMode、textModelId
    → app 保存创作草稿 draftId
    → 分镜确认页携带同一选择
        → /api/storyboard/analyze：识别与结构化
        → /api/storyboard/plan：规划或重新规划
    → 确认分镜、创建项目
    → 保存选择、实际执行来源和分镜
~~~

草稿存在创建项目前，可将 draftId、prompt、用户确认参数和模型 ID
存入版本化浏览器草稿；不得写入密钥。进入页面先恢复草稿，再发起分析。生成结束后重新规划仍携带当前选择，不能丢失后重新使用本地默认。

更换文本模型保留用户编辑的分镜，但标记分析结果与新选择不一致，由用户点击重新识别/规划；不自动覆盖已编辑脚本。确认页展示识别模型和规划模型；两者不同则分别显示，不声称全部由最后选中的模型生成。

创建项目时将当前选择、分阶段 executionSource、用户参数和分镜写入项目元数据。重新打开项目能恢复选择，即便供应商已停用也保留显示并提示重新选择，不擦除历史结果。

### 6.3 两个文本接口的职责

当前 analyze 是本地规则解析。新模型模式下必须改造 analyze 与 plan 两个接口：

- analyze：所选文本模型理解创作意图，生成结构化简报；本地规则解析辅助保留用户明确时间表、字幕和约束。
- plan：所选模型基于原文、已确认简报和用户参数生成标准分镜；服务端完成 schema 校验、连续性规范化和明确约束检查。
- 用户明确填写的时长、镜头内容、文字和参数优先于模型建议；规则辅助不算模型回退。
- local-qwen-storyboard 通过既有专用分镜服务生成结果，再映射为分析/分镜结构；其 analyze 可以使用一次专用规划结果提取简报。用户确认参数后
  plan 可重新调用，因此本地路径可能有两次推理，应展示阶段进度而不承诺一次完成。
- rules 模式沿用规则识别与规则分镜，不发出模型请求。

OpenAI/Anthropic 使用各自标准文本适配器，任务提示词明确要求 JSON。仅在模型声明支持时启用原生结构化输出；其他情况下解析完整文本、处理单层代码围栏并做
schema 校验。无效结果报 STRUCTURED_OUTPUT_INVALID；首版不以另一个模型自动修复，不无限重试。

analyze 和 plan 响应均包含 executionSource：textMode、providerId、modelId、modelKey、adapterType、stage 和 warnings。现有
model/source 展示字段可保留，但不再硬编码为 Qwen。刷新和项目创建经过的 schema 均要保留新增字段。

## 7. 图片/视频节点与参数行为

### 7.1 节点字段与筛选

画布 schemaVersion 升级后，生成节点保存 modelId、params、jobId、resultAssets、当前结果 ID 和 status；图片/视频分别只显示相应
taskType 且已实现适配器的模型。旧 model 字段只参与迁移，不作为新请求的权威路由值。

模型支持信息区分“应用已支持的路由”“连接尚未验证”“运行环境未就绪”。从未测试的已支持模型可尝试执行；没有适配器的条目不能作为可执行选项。临时不可达不能导致配置或历史结果消失。阶段
A 可保存已登记但尚未实现的路由定义，注册表用 implemented 标记执行状态；只有 implemented=true 的路由才进入创作台/画布的可执行选项。

切换模型时保留原提示词和历史产物，清晰列出不再支持的参数。显式输入的无效参数由用户调整后再执行，不能无提示丢弃；尚未编辑的默认参数可以换成新模型默认值并在页面呈现。存在未完成
job 的节点不能通过改选覆盖该任务，先停止跟踪或等任务结束再提交新任务。

### 7.2 H3 约束只属于 H3 适配器

分镜层保存 targetDuration（期望成片长度），不把所有模型统一限制为 5/10/15 秒或 24 fps。选模后，服务端 prepare 根据该 route
的能力计算 requestedGenerationDuration、effectiveParams 和后处理计划，前端预览同一份结果。

例如目标 7 秒：H3 可选择其支持的 10 秒生成并在后处理保留 7 秒；支持 8 秒的云模型则可生成 8
秒后裁剪。生成时长不足以覆盖目标且不支持延长时，应提示改时长或换模型。适配器不得假装修改了供应商不支持的帧率。

需要移出通用层的硬编码包括 modelDuration 类型联合、modelDurationFor、分镜确认页提示、项目/画布建图默认值、videoInputSchema、节点
getter 和后台制作输入构造。H3 专用工作流内部保留模型文件名、帧网格和 24 fps 等要求，这不影响用户选择其他适配器。

模型参数能力由路由元数据描述，后端最终校验。带首帧选择了不支持图生视频的模型时阻止提交并提示移除首帧或换模，不能静默改为文生视频。首版本地/云图片至少支持文生图；参考图编辑在对应路由实现后才启用。

### 7.3 项目批量制作与合并

每镜头按节点已保存模型独立创建 job，不能为整个项目只创建一个 H3 client。节点单次生成与后台队列复用
prepare、submit、status、cancel、materialize 逻辑，并禁止同一节点被二者重复提交。

项目开始/恢复前检查所有待执行镜头模型和参数，错误定位到对应镜头。暂停调度不等于取消远端任务；仍需轮询已有任务并保存结果。尚未创建
job 的镜头继续使用已保存的节点选择，已创建 job 使用任务快照。

多模型生成可能产生不同尺寸、帧率、编码或缺失音轨。合并前沿用/扩展现有媒体处理，将片段转换为统一成片规格，按 targetDuration
裁剪；无音轨片段可按现有合并策略补静音，不改写已保存的模型执行参数。首帧锁定、尾帧候选和分镜关联字段继续保留。

## 8. 素材输入与统一结果

### 8.1 输入转换

前端提交应用资产 ID，不向生成接口提交本机文件绝对路径、provider URL 或认证材料。现有首帧快照 URL
通过兼容解析映射为应用资产引用，保持内容和来源追踪不变。

后端确认资产属于对应项目/允许的素材范围，再读取字节。适配器声明 inputTransport：binary、base64、provider-file-id、public-url 或
none。

- ComfyUI：上传图片到当前所选服务，保存本任务的 ComfyFile 引用；不同服务不能复用彼此的上传路径。
- 支持字节/Base64 的云接口：由后端转成该接口格式，禁止将 localhost URL 当作公网地址。
- 需要供应商文件 ID 的接口：先上传，持久化非敏感文件 ID 供查询/恢复。
- 仅接受公网 URL 的服务：首版未提供自动公网素材托管，参考图能力禁用并说明原因；若供应商允许无首帧文生视频，仍可使用该能力。若首版选定云视频接口必须使用公网
  URL 才能完成预期能力，应在阶段 C 明确追加托管实现，不能通过虚假本地 URL 验收。

路由的首帧/参考图能力同时受模型和输入传输支持限制。在设置和节点中显示实际有效能力。

### 8.2 结果规范与落盘

统一结果使用 assets 数组，每项包含 assetId、kind、应用内 url、mimeType、width/height、duration/fps（适用时）、size 和可选
seed。图片多结果全部保存，节点保存当前选中结果；视频首版通常一个主输出，其余输出作为附件记录。

供应商 URL、Base64、ComfyFile 均由 materialize 阶段转换为项目素材并保存到现有项目资源目录。原供应商临时地址只用于执行，不作为永久画布
URL。生成成功与结果保存成功分别处理：结果保存失败可重试下载/解码，不重复提交生成。

远端下载设置协议、重定向目标、文件大小、超时和文件类型校验；不把供应商 Authorization 头附到任意结果域名。Base64
同样限制解码后大小并检查文件头。落盘使用临时文件后原子提交，目录严格限定项目素材范围。此处是素材读写的基本正确性要求，不依赖用户登录系统。

## 9. 持久化结构与凭据初始化

首版采用 SQLite 表加画布/项目 JSON，命名沿用现有项目风格。下列是逻辑字段契约，实施时提供真实 CREATE TABLE、索引、外键策略和
migration 测试；不新增用户/角色表。

### 9.1 核心表

| 表                     | 关键字段与约束                                                                                                                                                                                                                                                          |
|------------------------|-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| providers              | id、name、providerType、location、baseUrl、authType、加密凭据/敏感请求头、普通 headersJson、timeoutMs、enabled、createdAt/updatedAt                                                                                                                                     |
| models                 | id、providerId、modelKey、displayName、enabled、createdAt/updatedAt；UNIQUE(providerId, modelKey)                                                                                                                                                                       |
| model_routes           | id、modelId、taskType、adapterType、baseUrlOverride、paramsSchemaJson、defaultsJson、configJson、enabled；UNIQUE(modelId, taskType)                                                                                                                                     |
| generation_jobs        | id、clientRequestId、scope（project/test）、projectId/canvasId/nodeId/shotId、taskType、providerId/modelId/routeId、routeSnapshotJson、inputSnapshotJson、effectiveParamsJson、remoteJobId、remoteDataJson、status、failureStage、resultJson、errorCode/message、时间戳 |
| project_model_defaults | projectId、taskType、modelId；UNIQUE(projectId, taskType)                                                                                                                                                                                                               |
| model_aliases          | alias、modelId，用于旧 minimax-h3-local 等内部兼容                                                                                                                                                                                                                      |
| schema_migrations      | version、appliedAt，控制幂等升级                                                                                                                                                                                                                                        |

应用默认在 settings 保存 defaultModel.text/image/video，文本模式另存 defaultTextMode。项目模型默认值在项目元数据内镜像，SQLite
作为运行索引；重新导入项目时按模型内部 ID 检查，缺失则提示重选，不复制密钥。

model_routes 的配置仅包含公开参数、checkpoint/workflow 模板 ID
等，不含凭据或任意可执行脚本。密钥变更只通过供应商接口。模型路由适配器必须是服务端已注册的标识，不能凭前端声明任意能力。

generation_jobs 对同一应用范围内 clientRequestId 建唯一约束；相同 ID 与相同输入返回原 job，输入不同返回 409。scope=project
时 projectId/canvasId/nodeId 必填并验证归属，scope=test 时使用服务端专用测试目录、项目关联可空，仍应用相同的凭据锁和去重逻辑。为
providerId/status、nodeId/status 建索引用于运行锁和恢复。敏感签名 URL/上传令牌不作为普通 JSON
或错误日志长期保存，必要恢复数据须受控存储并限制生命周期。

### 9.2 API Key 保存与重启

Web 用户只填写供应商密钥，不承担应用加密主密钥的初始化操作。首版启动策略：

1. 如果部署者提供 H3_MODEL_ENCRYPTION_KEY，校验其为有效 32 字节密钥并使用；这是可选部署配置。
2. 未提供环境主密钥时，服务端在数据目录的 secrets/model-master.key 以独占创建方式生成随机 32 字节主密钥，后续重启读取同一个文件。Linux
   使用仅当前用户可读写权限，Windows 使用数据目录的当前用户访问控制策略。
3. 凭据采用 AES-256-GCM，每次加密生成随机 nonce，保存 ciphertext、nonce、tag、keyId。主密钥文件和数据库均不进入
   Git、公开静态目录或画布导出。
4. 数据库已有密文但主密钥缺失/不匹配时，不自动生成替代密钥覆盖旧配置；提示恢复主密钥，或明确清除无法恢复的凭据后重新输入。无需密钥的本地模型可继续运行。
5. 备份恢复说明包含数据库、项目素材和主密钥；切换主密钥来源需重新加密或重新配置，不支持直接修改环境值后自动解密旧密文。

供应商 API Key 的首版权威来源是 Web 管理记录。仅对迁移的本地 Qwen 兼容读取既有服务端配置，记录
credentialSource；用户首次在网页明确替换后以网页值为准，环境配置不在每次启动时反向覆盖。广泛的云端环境变量映射和自动轮换后补。

## 10. 适配器与执行服务

### 10.1 分层和接口

四层为配置仓库、模型解析/参数准备、供应商适配器、任务与产物管理。通用层不直接构建 H3 工作流或供应商私有 JSON。

~~~ts
type TaskType = "text" | "image" | "video";
interface TextAdapter {
  analyze(input: AnalysisInput, model: ResolvedModel, signal: AbortSignal): Promise<AnalysisResult>;
  plan(input: PlanningInput, model: ResolvedModel, signal: AbortSignal): Promise<StoryboardPlan>;
}
interface MediaAdapter {
  prepare(input: MediaInput, model: ResolvedModel): Promise<PreparedInput>;
  submit(input: PreparedInput, context: JobContext, signal: AbortSignal): Promise<RemoteSubmission>;
  status(job: PersistedJob, signal: AbortSignal): Promise<RemoteStatus>;
  // 只有供应商确实支持时才注册取消方法。
  cancel?: (job: PersistedJob, signal: AbortSignal) => Promise<CancelResult>;
}
interface AdapterDescriptor {
  id: string;
  taskTypes: TaskType[];
  implemented: boolean;
  supportsCatalog: boolean;
  supportsConnectionProbe: boolean;
  supportsIdempotency: boolean;
  supportsRemoteLookup: boolean;
}
~~~

具体类型需与实施代码共同补齐，此段仅约束职责。同步图片接口也纳入应用 job：submit 成功即可返回输出描述，无远端
ID，之后进入结果保存；异步图片接口必须实现查询和恢复，不能只有 generate 方法。

### 10.2 供应商请求约束

- 首版文本非流式，解析主文本；reasoning、usage 等非主输出单独保存或忽略，不能当作最终 JSON。
- 各适配器显式构造白名单参数和认证头，必要的模型参数如 temperature/maxTokens、图片 size、视频 duration 按所选服务映射。
- 目录、连接探测、生成和轮询使用相同连接解析；超时、429、余额不足、认证失败、模型不存在和输出不合规分别返回可理解错误。
- 本地 Qwen 的专用 API 仍可保持异步轮询，不能当作通用 /chat/completions 服务。
- 供应商模型 ID 只在对应适配器请求体内发送，不替代应用 modelId。

## 11. 任务状态、配置修改和恢复

### 11.1 状态与提交去重

媒体任务先持久化再调用外部服务，正常流程为：

~~~text
queued → submitting → running → materializing → succeeded
                  ├→ submission_unknown
                  └→ failed
running → checking → running / materializing / failed
running → cancel_requested → cancelled / running
materializing → output_pending → materializing / succeeded
非终态 → detached（用户明确停止跟踪，远端可能继续）
~~~

同步结果可从 submitting 直接进入 materializing。checking 表示查询暂时失败，不表示生成失败；submission_unknown
表示提交响应丢失，不证明远端未接受；output_pending 表示远端生成已成功但本地产物保存待重试，保持配置占用，不显示为需要重新生成。终态为
succeeded、failed、cancelled、detached。

提交之前生成应用 clientRequestId；前端重复点击/刷新重传复用同一个 ID，先返回已保存 job。节点和项目队列还需原子检查同一节点是否已有非终态
job。SQLite 事务内做检查和状态写入，不能依赖前端按钮防重。

只有适配器确认支持供应商幂等或原任务查询，才自动核对并重试不确定提交。否则停在
submission_unknown，提示用户核对供应商状态；用户明确停止跟踪或重新提交前说明可能存在原远端任务。失败后的人工重试生成新
job，保留旧记录。同步返回 Base64/字节的结果在接收后尽快写入私有暂存区并记录恢复描述；响应尚未可靠保存就进程崩溃且供应商无查询能力时，也按
submission_unknown 处理，不声称可以凭空恢复输出。

### 11.2 简单配置锁

首版不用配置版本库，采用以下一致规则：

- 创建 job 的事务内保存 modelKey、adapterType、最终 Base URL、有效参数和素材快照引用，并锁定相关 provider/model/route 的关键配置。
- 只要存在非终态任务，就禁止修改其供应商地址、认证、敏感头、模型 ID、适配器或执行参数定义；返回 CONFIG_IN_USE
  并显示关联任务。名称、备注可改，新增其他连接不受限。
- 停用仅禁止创建新任务，已经创建并排队的任务仍按原配置执行和查询；文本运行期间同样取得短期配置占用，进程退出即结束此文本调用。
- 查询、下载和恢复按 job 绑定路由执行，不重新解析当前默认模型；凭据仍从锁定的 provider 读取，不复制进画布或 job。
- 配置锁由数据库非终态 job 推导，服务重启不会误放行；创建任务与修改配置共用事务检查，避免竞争。
- 任务终态后解锁；配置存在项目/模型/任务引用时先停用并保留记录。首版不提供强制删除引用或历史凭据版本管理。

用户可以取消任务；供应商不支持远端取消时允许显式“停止跟踪”，标记 detached 并告知远端可能仍执行/计费。detached
释放配置锁，但不承诺后续仍能恢复；客户端断开或请求超时本身不会自动执行 detached。

### 11.3 恢复、结果重试与项目队列

服务启动扫描非终态 job：queued 继续调度；有 remoteJobId 的任务继续查询；submitting 无明确接受结果则转
submission_unknown，不直接重提。materializing 恢复结果保存；output_pending 恢复有限次数的下载/解码重试，超过次数后等待用户点击
retry-output 或 detach，不自动再次生成。用户停止跟踪时若产物仍未保存，明确提示这一影响。

结果落盘完成后更新任务，再根据 job 仍绑定的节点/镜头回写，不让旧任务覆盖节点的新选择或新任务产物。画布文件更新复用项目现有保存/锁策略，与用户编辑合并；不能只把整份提交时画布覆盖回去。

后台制作状态可继续用现有项目文件记录进度，但每镜引用统一 jobId，远端任务身份和生成状态以 generation_jobs 为准。旧 H3
promptId 仅作为该 job 的 remoteJobId。合并失败只重试后处理，不重新生成已完成镜头。

## 12. API 契约

保持现有 code/data/message 响应风格，错误增加稳定 errorCode 和必要 details。taskType 固定使用
text/image/video；公开能力标识需要时映射为 text.generate 等，不混用筛选值。

### 12.1 设置和未保存配置测试

~~~http
GET    /api/settings/adapters
GET    /api/settings/providers?taskType=text
POST   /api/settings/providers
GET    /api/settings/providers/:providerId
PUT    /api/settings/providers/:providerId
DELETE /api/settings/providers/:providerId
GET    /api/settings/models?taskType=video&enabled=true
POST   /api/settings/providers/:providerId/models
PUT    /api/settings/models/:modelId
DELETE /api/settings/models/:modelId
GET    /api/settings/model-defaults
PUT    /api/settings/model-defaults
GET    /api/projects/:projectId/model-defaults
PUT    /api/projects/:projectId/model-defaults
POST   /api/settings/providers/probe
POST   /api/settings/providers/catalog
POST   /api/settings/models/:modelId/test-generation
~~~

probe/catalog 接收 providerId（可选）、编辑草稿、adapterType、modelKey（可选）。新建时使用本次输入密钥；编辑时 credentialAction 为
keep 则服务端读取已保存密钥，为 replace 使用新值，为 clear 不使用密钥。仅 keep 允许复用保存值；未保存草稿测试不写数据库、不更改运行任务配置、不返回密钥。POST
providers/probe、providers/catalog 等固定路径在框架中先于动态路径注册，避免后续 :providerId 路由误捕获。

credentialAction 在更新时固定为 keep/replace/clear，字段省略等价 keep；replace 必须带非空 credential，clear 需明确操作。provider
与初始 models/routes 在一个事务中保存，防止供应商创建成功但模型缺失的半保存状态。

跨分类复用已有 provider 时只添加模型，不重新提交密钥。删除被引用配置返回 CONFIG_REFERENCED 和关联概要，界面提供停用操作，不把
DELETE 静默解释成停用。

### 12.2 文本接口

~~~http
POST /api/storyboard/analyze
POST /api/storyboard/plan
~~~

两者统一携带 draftId、textMode、textModelId（model 模式必填）、prompt，以及当前操作需要的简报/用户参数。model 模式中 ID
缺省仅用于兼容旧客户端并解析明确默认值，显式无效 ID 不回退。rules 模式响应明确 source=rules。

阶段 B 修改服务端 Zod schema、前端类型、页面 props/事件、草稿和项目创建
schema，防止只在请求里添加字段而被校验器剥离。文本超时可以取消等待并提示重新操作，不承诺首版文本长任务跨进程恢复；媒体任务必须可恢复。

### 12.3 媒体任务与输出

~~~http
POST /api/model/jobs/prepare
POST /api/model/jobs
GET  /api/model/jobs/:jobId
POST /api/model/jobs/:jobId/cancel
POST /api/model/jobs/:jobId/reconcile
POST /api/model/jobs/:jobId/retry-output
POST /api/model/jobs/:jobId/detach
~~~

prepare 返回参数校验和实际生成/裁剪计划，不提交收费任务。提交示例：

~~~json
{
  "clientRequestId": "request-uuid",
  "projectId": "project-id",
  "canvasId": "canvas-id",
  "nodeId": "node-id",
  "taskType": "video",
  "modelId": "internal-model-id",
  "prompt": "镜头提示词",
  "params": { "ratio": "16:9", "targetDuration": 7 },
  "inputs": { "firstFrameAssetId": "asset-id" }
}
~~~

POST jobs 返回 202 和 jobId/status。GET job 返回 executionSource、实际参数、错误、可执行操作及已保存
assets，不回传认证信息。初始结果由现有素材访问接口提供；资产 ID 解析复用当前项目素材能力，新入口仅在现有模块不能覆盖时补充。

旧 /api/model/video、status、recover 保留为 H3 兼容层；旧请求的 promptId 按迁移绑定到 provider，不把它直接用于任意云模型查询。新
Web 与队列统一使用 jobId，兼容层不另建独立任务真相。

主要错误码：MODEL_SELECTION_REQUIRED、MODEL_UNAVAILABLE、ADAPTER_UNSUPPORTED、MODEL_NOT_READY、PARAMETER_UNSUPPORTED、AUTH_FAILED、RATE_LIMITED、INSUFFICIENT_BALANCE、STRUCTURED_OUTPUT_INVALID、SUBMISSION_UNKNOWN、CONFIG_IN_USE、CONFIG_REFERENCED、OUTPUT_SAVE_FAILED。

## 13. 连接测试与模型验证

测试随适配器实现一并交付，不能在目录基础阶段宣称所有协议已能验证。三个操作分开：

1. **测试连接**：协议适配器使用健康/认证接口探测，不自动调用媒体生成接口。
2. **读取模型**：只取候选目录，服务不支持则说明“支持手动添加”，不当作连接失败。
3. **测试生成**：用户对保存的具体模型主动发起最小生成，显示可能计费。媒体测试走统一 job 管理，产物保存到专用测试资源目录并可清理，不混入项目镜头。

没有免费认证探测接口时返回“认证未验证”，提示进行测试生成；不为了显示绿色状态偷偷发送生成请求。一次生成测试只证明该请求和能力成功，不声称验证了所有参数组合。

结果字段使用 endpoint/authentication/model 三项的 passed/failed/unknown/not-applicable，以及
checkedCapabilities、checkedAt、message；无需认证的本地连接为 not-applicable。结果按连接和模型配置摘要缓存，修改相关字段后测试状态失效，不能沿用旧成功标签。

## 14. 兼容迁移与保留行为

### 14.1 单一数据源与幂等升级

迁移先备份 SQLite 和受影响项目元数据/画布，使用 schema_migrations 及稳定别名在事务内导入：

- h3BaseUrl 优先取当前已保存值，其次 H3_BASE_URL，再次原默认地址，建立本地 H3 provider/model/route。
- 本地 Qwen 使用现有 H3_STORYBOARD_URL 及兼容认证来源建立记录，迁移不将密钥写回浏览器。
- 仅初始化未设置的应用默认值，不覆盖已有新配置。
- 迁移完成后 provider 表成为连接权威数据源。旧 GET/PUT /api/settings/model 转为读写对应 H3 provider，受同一配置锁约束；旧
  key 只作迁移备份，不继续双向维护或每次启动覆盖。
- 空 modelId 仅对明确旧 H3 视频节点按别名补齐；h3-image-pro/turbo 保留为 legacyModel 标记待选择，不注册虚构执行器。未知模型保留原名并提示，不自动换
  H3。

画布升级逐项目原子写入 schemaVersion，新/旧节点字段兼容读取，迁移后新写入只使用 modelId。项目导入仍需在本应用目录中解析模型；不打包第三方密钥。

### 14.2 旧任务恢复

升级时先停止接收新的旧式提交，等已有运行调用完成或可靠落盘，再绑定已知旧 promptId 与原 H3 地址创建统一
job。导入已完成结果不触发生成。遇到无法确定原端点的任务，保留原数据并显示待核对，不按当前默认地址或提示词盲目重提。

原 project production 文件、首帧快照、尾帧候选、shotId 关联与合成结果保留。后续恢复按 job 执行；仍需旧行为的兼容入口复用同一
job 记录。

### 14.3 参考项目边界

Toonflow-app 参考位置：

- apps/web/src/components/settings/index.vue：设置容器。
- apps/web/src/components/settings/panels/languageModel/index.vue：文本供应商列表。
- apps/web/src/components/settings/panels/mediaModel/index.vue：媒体供应商列表。
- packages/providerWeb/providerEditor.vue：供应商与模型编辑交互。
- apps/web/src/components/settings/providerList.scss：卡片样式。
- apps/server/src/utils/media/provider.ts：媒体任务能力与结果归一化的参考。

这些路径相对于 D:/Project/Toonflow-app。复用交互和分层设计，后端持久化、适配器与任务生命周期按 H3-Video
实现。首版不复制供应商代码沙箱、动态脚本导入、AI 生成适配器或多租户包。

## 15. 分阶段执行与验收

总计仍为五个阶段：A～D 为核心，E 为后续增强。每阶段完成对应的真实闭环，不等待所有平台都接入后才可用。

| 阶段                  | 工作与先后依赖                                                                                                  | 阶段验收条件                                                                                                                                   |
|-----------------------|-----------------------------------------------------------------------------------------------------------------|------------------------------------------------------------------------------------------------------------------------------------------------|
| A：设置与目录基础     | migration → 凭据初始化 → provider/model/route/default API → 列表与编辑 → H3 旧配置迁移及其已有健康检查          | 可保存、添加模型、刷新重启恢复；跨分类复用连接；旧 H3 仍工作；尚未实现协议显示未支持验证，不显示虚假已连接                                     |
| B：文本端云选择       | openai-chat、anthropic-messages、local-qwen-storyboard → 各自 probe/catalog → 创作台/草稿/分镜两接口 → 项目记录 | 本地和云端可选，分析与规划明确来源；选择失效会报错而不换模；至少一个兼容云服务及现有本地服务完成真实验证，其他协议有契约测试并说明账号验证状态 |
| C：视频与通用媒体 job | job 仓库/去重/恢复/锁 → H3 适配器 → SiliconFlow 视频适配器 → 参数去 H3 化 → 节点/队列共用 → 文件与合并          | 本地、云端视频均能执行；本地未启动时云端可执行；刷新/重启不重复提交；参数、首帧、结果与混合模型成片可验证                                      |
| D：图片真实执行       | 复用 C 的 job/产物层 → ComfyUI checkpoint 图片工作流 → SiliconFlow/openai-images → 节点目录与多结果             | 本地和云端图片均有真实生成结果；多图落盘和选中项可恢复；没有工作流/权重时提示缺失，不声称可用                                                  |
| E：后续增强           | 按后续需求实施，不作为 A～D 前置                                                                                | 登录权限、多用户、成本统计、配额、并发调优、密钥轮换/版本库、更多模型/音频/视觉能力等                                                          |

阶段 A 的交付是可维护的模型配置与已有 H3 兼容，不要求提前验证尚未编写的云协议。阶段 B～D
各自包含适配器与测试。公共连接安全、请求超时和凭据脱敏随基础功能实现；完整权限体系不纳入本版。

真实调用需要用户可用账号额度或已有本地模型环境。凭据/硬件缺失时继续完成代码和模拟验证，但交付报告必须注明哪些真实验证未完成，不以模拟成功代替端云真实生成验收，也不借此强行接入另一个服务商。

## 16. 验证清单与功能边界

验证按各阶段执行，重点覆盖实际选择到请求的对应关系：

- 配置：增删改、模型 ID 中的斜杠保真、默认值优先级、跨分类复用、keep/replace/clear、主密钥初始化与重启、GET/错误/日志不回传密钥。
- 协议：记录 URL、认证、modelKey、参数和响应映射的契约测试；验证 Base URL 的 /v1 前缀不会丢失。供应商 ID 对不同模型路由的分派分别测试。
- 文本：创作台 → 草稿 → analyze → plan → 项目保存 → 重开，核对 textModelId 和实际请求；规则辅助保留用户明确内容，调用失败不换模。
- 媒体：本地/云端各自的健康检查、模型参数、首帧输入传输、URL/Base64/ComfyFile 结果、多图落盘、统一成片、选中结果恢复。
- 任务：重复点击、响应丢失、远端查询暂时失败、取消不支持、停止跟踪、配置锁竞争、服务重启、结果保存重试、旧任务不覆盖新节点。
- 迁移：重复运行幂等、旧 key/新表单一来源、旧画布和运行 job 恢复、未知占位模型提示，备份可用于人工恢复。

基础连接/素材操作仍校验 http/https、目标与重定向、超时、体积和项目路径。当前文档不要求增加登录、管理员角色或企业网络管理页面，也不以这些后续项阻塞核心功能。

## 17. 本次修订结论与已定决策

本版已确定：单用户应用级配置；供应商跨模型分类复用；模型按能力路由选择适配器；文本统一使用 textMode/textModelId；媒体统一使用
modelId/jobId；失败不自动换模；有非终态任务时锁关键配置；新配置表是连接唯一数据源；本地图片和云图片/视频均有明确首版实现目标。

相对 1.0，删除“列表首个可用模型”隐式选择和配置版本快照恢复的过度承诺；补齐文本双接口、H3
参数迁移、输入素材传输、统一结果、未保存配置测试、任务去重/恢复、凭据自动初始化及分阶段验收。H3 保留为可替换选项，不是后端固定模型。

