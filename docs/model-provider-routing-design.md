# H3-Video 模型供应商与端云协同设计

状态：技术设计稿，尚未实施
版本：1.0
日期：2026-12-10

## 1. 目标与范围

本文为后续实现定义模型供应商配置、模型目录管理、文本任务选模，以及画布图片/视频节点选模和实际调用路由。创作者可按任务选择本地或云端模型；部署位置是模型属性，不能代替文本、图片、视频等能力分类。

设置交互参考 Toonflow-app 的“供应商列表 → 编辑供应商 → 管理模型”流程和能力声明方式。参考其交互与概念，不直接复制依赖 Toonflow 私有 Store、API 或工作区包的代码。

本文是方案，不代表下列功能已经实现。本阶段不改应用代码。

## 2. 设计原则

1. **模型选择必须传到服务端执行层。** 前端选中的模型 ID 随任务请求传递；服务端根据模型记录找到供应商与适配器。不能只保存 UI 下拉值，而后端继续固定调用 H3。
2. **模型能力和部署位置分开。** 能力包括文本生成、图片生成、视频生成等；部署位置包括本地、自建远程服务、云端 API。
3. **供应商、模型、任务三者分层。** 供应商保存协议、端点和认证；模型保存模型 ID、能力与参数；任务引用模型并保存输入、状态与产物。
4. **云端密钥只由服务端使用。** 浏览器不直接调用供应商 API，服务端永不在读接口响应中返回完整密钥。
5. **逐步迁移且兼容现有项目。** 现有 ComfyUI MiniMax H3 工作流作为本地视频适配器保留；旧画布数据可继续用已有默认模型完成任务。
6. **注册目录和手动添加并存。** 供应商的模型目录接口不是必需条件；用户始终可以填写模型 ID 手动添加模型。

## 3. 当前项目基线

以下是实现设计时需要保留的当前行为边界：

- 服务端使用 SQLite 的 settings 表保存简单设置，模型配置已有 h3BaseUrl 和 GET/PUT /api/settings/model、POST /api/settings/model/test。这不是通用供应商/模型仓库。
- apps/server/src/h3Client.ts 的视频适配器生成 MiniMax H3 专用 ComfyUI 工作流，包含固定工作流节点和模型文件名；服务端视频接口及项目制作队列依赖此路径。
- 分镜规划在 requestH3Storyboard() 调用 H3_STORYBOARD_URL（缺省本地 8399）的服务，失败时存在本地规则回退；规划目前没有接收用户选中的通用文本模型。
- 图片生成节点有模型参数字段和 H3 图片模型选项，但 generate() 目前只做服务健康检查并提示“暂未实现生成执行器”。
- 视频生成节点展示 H3 本地选项，并通过项目后端的视频接口运行；它目前不是任意视频模型选择器。
- 画布节点数据以 JSON 持久化，节点已有 model 字段，可用于逐节点覆盖。
- Web 设置页已有模型设置入口/供应商列表交互基础；通用文本和图片供应商仍需实现。

实施前应再次核对代码，因为本设计针对未来执行，不将现有未接通的选项描述为已接通。

## 4. 术语与目录结构

### 4.1 术语

| 概念 | 含义 | 示例 |
| --- | --- | --- |
| 供应商 Provider | 一组服务端连接设置：协议、API 地址、认证引用、请求头和连接状态 | SiliconFlow、Anthropic、ComfyUI H3、本地 Ollama |
| 模型 Model | 供应商提供的具体模型 ID、能力和参数约束 | Pro/moonshotai/Kimi-K2.5、minimax-h3-local |
| 能力 Capability | 模型可以完成的标准任务 | text.generate、image.generate、video.generate |
| 部署位置 Location | 服务运行位置，用于呈现、策略和费用提示 | local、self-hosted、cloud |
| 任务 Model task | 一次具体的推理或媒体生成，记录实际选用的模型和执行状态 | 分镜规划、图片生成、镜头视频生成 |
| 适配器 Adapter | 把 H3-Video 统一任务转换为供应商协议与请求，再把响应归一化 | OpenAI Compatible、Anthropic Messages、ComfyUI H3 |

“DeepSeek”“Kimi”“Claude”“Xiaomi”“硅基流动”是供应商/服务目录预设；模型 ID 则是具体可调用型号。比如 Kimi 可由 Moonshot 官方端点提供，也可通过 SiliconFlow 端点提供。两条连接应是不同供应商记录，模型能力与价格也由各端点决定。

### 4.2 建议的供应商预设

- **OpenAI Compatible**：DeepSeek、SiliconFlow、Moonshot/Kimi、Xiaomi MiMo、Ollama、vLLM、LM Studio 以及其他兼容服务。预设只填写服务商默认 API 地址和协议提示，用户可修改。是否真正兼容仍须按具体 API 验证。
- **Anthropic Messages**：Claude 官方 API 或实现该协议的兼容网关。
- **ComfyUI H3 Local**：当前本地 MiniMax H3 视频工作流专用连接。
- **Custom**：允许自定义显示名、地址、协议与模型 ID。未知协议不能因用户填写了 URL 就自动推断出兼容性。
- **Codex**：单列为“需要专用接入方式”的预设。Codex 产品、CLI 登录授权和通用 OpenAI API Key 不是同一种 API 契约；只有存在可支持且获准使用的正式接口/认证方式时才显示可用状态。不能承诺任意 Codex 账号凭 OpenAI 兼容地址即可调用。
- **本地**：部署位置为 local 的供应商分组，不是一种协议。用户可以添加本地 OpenAI-compatible 文本服务、ComfyUI H3 等不同类型。

预设不自带共享密钥。用户必须填写自己的 API Key、端点和模型 ID，或选用无需密钥的本地服务。

## 5. 设置产品交互

### 5.1 模型设置入口

沿用应用的“更多 → 设置”导航方式。设置首页显示“通用设置”标题，其下的“文本模型”“图片模型”“媒体模型”是可进入的分类项。媒体模型分类管理视频、音频等媒体生成能力；如果产品首期只支持图片和视频，应在界面上按实际能力展示，不预先显示无执行器的能力。

每个分类沿用以下模式：

1. 进入分类后先显示供应商卡片列表，不立即打开编辑表单。
2. 卡片显示供应商名称、位置标签（本地/云端）、关联模型数、连接状态，以及编辑、启用/停用、删除操作。
3. 点击“添加供应商”打开供应商类型选择，可选预设和自定义类型。
4. 点卡片“编辑”进入独立编辑页，维护连接信息和模型目录。
5. 删除有任务记录引用的供应商前，提示其影响；存在引用时应优先停用，不能悄悄把已有画布节点指向别的模型。

### 5.2 供应商编辑页

连接区字段：

- 显示名称；供应商类型/协议（OpenAI Compatible、Anthropic Messages、ComfyUI H3 等）；部署位置。
- API Base URL（本地预设可以是 http://127.0.0.1:...）；协议版本/路径策略由适配器管理，避免用户重复填写 /chat/completions。
- API Key 输入框：新建时输入；已保存时显示“已配置”与尾部遮罩，默认不回填明文。更换密钥才提交新值，清除密钥需明确操作。
- 可选自定义请求头。认证头由系统生成，禁止自定义头覆盖安全关键头（如 Host、Content-Length、Authorization）。
- 超时、启用状态和备注可作为高级设置。
- “测试连接”显示连接可达、认证成功和模型能力验证的不同结果，不把 HTTP 200 等同于模型可用。

模型区字段：模型显示名、模型 ID、能力标签、上下文/媒体参数等可选元数据、启用状态。提供“从服务读取模型”和“添加模型”两条入口。手动模型 ID 原样保存，不能把 Pro/moonshotai/Kimi-K2.5 的斜杠截断或当作 URL 路径；提交时按协议正确编码。

连接示例（密钥只在用户自己的设置页提交，不写入文档、源码或日志）：

~~~text
名称：SiliconFlow Kimi
类型/协议：OpenAI Compatible
部署位置：云端
Base URL：https://api.siliconflow.cn/v1
API Key：用户自行填写并由服务端加密保存
模型 ID：Pro/moonshotai/Kimi-K2.5
能力：text.generate（由所选端点和模型支持情况确认）
~~~

如果服务商 /models 返回目录，应允许用户刷新目录并将一个或多个条目加入本项目目录。目录读取失败、服务不支持目录或返回不完整时，用户仍可手动添加模型。目录中已有模型不应因一次刷新失败被自动删除。

### 5.3 密钥展示和请求约定

- GET 供应商接口只返回 credentialConfigured: boolean 和掩码展示，不返回密文或明文。
- 更新其它供应商字段时若密钥字段缺省，保留已保存的密钥；只有显式 replaceCredential 才更换，clearCredential: true 才删除。
- 前端只在用户提交或发起受控测试时将密钥发送给本应用后端；第三方模型请求始终由后端发出。
- 服务端日志对 Authorization、API Key、自定义敏感头、完整请求/响应中的密钥做脱敏。错误回显不得包含请求头。

## 6. 创作台与画布选模

### 6.1 创作台文本模型选择

在创作台“开始创作”按钮左侧增加文本模型选择器，显示“位置 + 供应商 + 模型名”，例如“云端 · SiliconFlow · Kimi-K2.5”或“本地 · Qwen”。选择器只列出已启用且具有 text.generate 能力的模型，并可从其菜单跳转到设置。未配置云端模型时，继续提供现有本地 Qwen/规则路径。

选择值应随创作/规划 API 请求传给服务端（建议字段 textModelId，也可统一为 modelSelection.text）。请求意图识别、简报结构化、分镜生成需要共享同一明确的任务选择策略；如果多阶段使用不同模型，界面必须能说明这一点，首期建议统一使用所选文本模型。后端对返回内容仍执行现有 Zod/schema 校验、规范化和连续性处理；模型输出无效时应展示可理解错误或显式触发本地回退，不能静默地把云端选模伪装成本地已成功调用。规划响应应明确记录实际模型或回退来源。

API Key 不从后端发送回浏览器；模型选择器只取模型公开元数据。文本提示词可能包含用户创意、人物与场景信息，选择云端模型前应在界面明确当前内容会发送到该供应商，并允许切回本地模型。

### 6.2 画布图片节点

图片生成节点展开面板中的模型选择框只列 image.generate（可选支持 image.edit）模型，名称显示位置与供应商。保留比例、数量、参考图等参数，并由模型能力元数据声明可用范围。用户选择模型后，生成请求提交节点选择的 modelId、提示词、参数、参考素材引用；服务端适配器执行并将统一结果写回节点。

当前图片节点只是参数和占位交互。图片供应商接入必须连同实际执行器、上传参考素材、生成状态和结果回传一起交付，不能只把列表从硬编码值换成远程模型目录。

### 6.3 画布视频节点与项目批量制作

视频生成节点的模型选择框只列 video.generate 模型。逐节点生成和项目后台批量制作必须使用同一套模型解析与适配器，不能一个支持选模而队列仍固定走本地 H3。模型能力元数据应限制可选比例、时长、帧率、首帧/图生视频等参数。

本地 MiniMax H3 初始默认项保留。切换到云端视频模型时，UI 说明其首帧能力、时长限制和费用/计费方式（已知时），不支持的 H3 专有参数不发送或明确提示。视频供应商可能以异步任务 ID 响应，统一任务层需负责轮询、取消、崩溃恢复和结果下载。

### 6.4 选择优先级与保存行为

模型默认值按以下顺序解析：

1. 节点级选择（适用于画布生成节点，最高优先级）。
2. 项目级任务默认（项目可选择文本、图片和视频默认模型）。
3. 工作区/应用级任务默认。
4. 该任务类别的首个可用默认模型；文本任务可回退到既有本地 Qwen/规则处理，媒体任务不得无提示地换模型。

创作台当前选择作为此次规划请求的明确选项，并保存到项目创作记录/分镜元数据中以便追溯。新建节点采用项目/应用默认值；之后改变默认值只影响新任务/新节点，不覆盖已经存在节点上的显式选择。节点数据持久化 modelId，不将 API Key 或 Base URL 冗余写进画布文件。

后台制作开始时，将每个镜头最终解析出的 providerId、modelId、模型配置版本、参数与提示词快照写入任务记录，队列执行期间不能因用户后来改供应商配置而悄悄切换模型。停用/删除被引用模型后，已有任务可通过快照恢复；新任务需提示模型不可用并要求用户显式选择替代项。

## 7. 建议的数据模型

目前 SQLite settings key/value 可继续保存轻量的默认 ID 与既有 h3BaseUrl，不建议把多个供应商、模型目录、凭据和任务状态压成一个大型 JSON 设置值。新增版本化迁移及关系表。以下为逻辑字段建议，正式 schema 应遵循项目当前的 SQLite 命名风格。

### 7.1 provider

~~~sql
providers(
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  provider_type TEXT NOT NULL,   -- siliconflow / deepseek / custom / comfyui_h3 ...
  protocol TEXT NOT NULL,        -- openai-chat / openai-responses / anthropic-messages / comfyui-h3
  location TEXT NOT NULL,        -- local / self-hosted / cloud
  base_url TEXT NOT NULL,
  headers_json TEXT NOT NULL DEFAULT '{}',
  credential_ciphertext TEXT,
  credential_nonce TEXT,
  credential_tag TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
)
~~~

headers_json 不应包含未加密的敏感头；认证材料应以加密结构单独存储或拒绝保存。credential_* 字段表示 AES-256-GCM 等认证加密存储所需数据。若应用密钥不可用，不得降级为明文保存云端 API Key；应明确报错并保留当前输入供用户重新配置。

### 7.2 model

~~~sql
models(
  id TEXT PRIMARY KEY,           -- 应用内部稳定 ID，不等于供应商 model ID
  provider_id TEXT NOT NULL REFERENCES providers(id),
  model_key TEXT NOT NULL,       -- 服务端实际传给 provider 的模型 ID
  display_name TEXT NOT NULL,
  capabilities_json TEXT NOT NULL,
  params_schema_json TEXT NOT NULL DEFAULT '{}',
  metadata_json TEXT NOT NULL DEFAULT '{}',
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE(provider_id, model_key)
)
~~~

capabilities_json 示例：["text.generate"]；图片/视频模型分别声明相应能力及可选参数。模型 ID 应用内部稳定，避免同一厂商 model_key 重命名时破坏画布引用。

### 7.3 默认配置、任务记录和引用快照

- 应用级默认值可先用 settings 保存 defaultModel.text、defaultModel.image、defaultModel.video 对应的内部模型 ID。项目级默认值建议独立 project_model_defaults(project_id, task_type, model_id) 表。
- 统一的 generation job 记录 id、project_id、canvas_id、node_id/shot_id、task_type、provider_id、model_id、model_key_snapshot、provider_config_version、params_json、input_snapshot_json、remote_job_id、status、progress、error_code、脱敏 error_message、result_json 和时间戳。
- 文本规划无需立刻引入完整媒体 Job 表，但要记录实际模型 ID、任务阶段和回退来源，便于排错与复现。
- 不能在项目文件或 job 记录中复制凭据。任务快照包含非敏感路由/参数信息；供应商密钥仍通过受控 provider ID 在运行时取用。

## 8. 服务端架构与适配器

建议依次拆分为四层：

1. **目录与配置仓库**：provider/model CRUD、加密密钥、默认值、能力校验。
2. **模型解析器**：校验 model ID 已启用，能力匹配当前 task type，解析出协议适配器和安全配置。
3. **能力适配器**：TextAdapter、ImageAdapter、VideoAdapter 接收标准任务并调用供应商；适配器不读取前端秘密字段。
4. **任务/结果管理**：为异步媒体任务保存状态、取消和重试信息，安全持久化产物并提供项目内媒体 URL。

逻辑接口草案：

~~~ts
interface ModelAdapter {
  testConnection(provider: ProviderConfig, signal?: AbortSignal): Promise<ConnectionCheck>;
}
interface TextAdapter extends ModelAdapter {
  generate(input: TextGenerationInput, model: ResolvedModel, signal?: AbortSignal): Promise<TextGenerationResult>;
}
interface ImageAdapter extends ModelAdapter {
  generate(input: ImageGenerationInput, model: ResolvedModel, signal?: AbortSignal): Promise<MediaJob>;
}
interface VideoAdapter extends ModelAdapter {
  submit(input: VideoGenerationInput, model: ResolvedModel, signal?: AbortSignal): Promise<MediaJob>;
  status(job: MediaJob, signal?: AbortSignal): Promise<MediaJobStatus>;
  cancel(job: MediaJob, signal?: AbortSignal): Promise<void>;
}
~~~

各适配器至少归一化：远端 ID、排队/运行/完成/失败状态、进度（若可得）、错误类别、结果文件信息和可重试性。远端模型私有响应结构不得扩散到前端节点。

首期文本协议可支持：

- OpenAI Chat Completions（优先覆盖 SiliconFlow、DeepSeek、Moonshot/Kimi、Xiaomi 兼容服务和本地兼容服务）。
- OpenAI Responses 作为独立协议选项；只有验证后实现，不要因共享 /v1 前缀就认为与 Chat Completions 等价。
- Anthropic Messages（Claude）。

供应商预设可提供默认协议，但协议可修改。适配器必须明确支持 JSON/结构化输出的程度；若供应商不支持，文本规划层需做受控解析、schema 校验和可见的失败处理。

## 9. API 草案

路径为建议，实施时可遵守现有 /api 风格。所有接口仅由 H3-Video 后端访问外部模型服务。

### 9.1 供应商和模型设置

~~~http
GET    /api/settings/providers?capability=text.generate
POST   /api/settings/providers
GET    /api/settings/providers/:providerId
PUT    /api/settings/providers/:providerId
DELETE /api/settings/providers/:providerId   # 被引用时应阻止删除或转为停用
POST   /api/settings/providers/:providerId/test
GET    /api/settings/providers/:providerId/models/remote
GET    /api/settings/models?capability=video.generate&enabled=true
POST   /api/settings/providers/:providerId/models
PUT    /api/settings/models/:modelId
DELETE /api/settings/models/:modelId          # 有引用时阻止硬删除
GET/PUT /api/settings/model-defaults
~~~

添加供应商请求示例（省略实际密钥值）：

~~~json
{
  "name": "SiliconFlow Kimi",
  "providerType": "siliconflow",
  "protocol": "openai-chat",
  "location": "cloud",
  "baseUrl": "https://api.siliconflow.cn/v1",
  "credential": "用户输入的 API Key",
  "models": [{
    "displayName": "Kimi K2.5",
    "modelKey": "Pro/moonshotai/Kimi-K2.5",
    "capabilities": ["text.generate"]
  }]
}
~~~

响应只返回 credentialConfigured，不返回 credential。通过服务目录导入时服务端需限制响应大小、数量和字段长度，并由用户确认后写入本地目录。

### 9.2 规划和生成任务

- 分镜规划请求增加 textModelId（或稳定的 modelSelection.text），后端校验其为文本能力模型，再经 TextAdapter 生成。响应明确包含 modelId、providerName、source 或回退信息，供确认页展示。
- 节点图片/视频生成请求都包含 modelId、params、提示词和资产引用。由服务端验证节点所属项目/画布，不能从前端接受 provider URL、API Key 或任意模型私有请求头。
- 媒体生成建议统一任务接口：提交返回应用 jobId；查询状态、取消和获取结果都基于该内部 ID。当前 /api/model/video、status、recover 可先作为兼容 facade，内部切换为 VideoAdapter。
- 项目批量制作服务应创建同一种 job 或使用相同适配器执行器，确保恢复、取消、重试语义一致。

示例：

~~~json
{
  "projectId": "project-id",
  "canvasId": "canvas-id",
  "nodeId": "node-id",
  "modelId": "app-model-id",
  "prompt": "...",
  "params": { "ratio": "16:9", "duration": 5 },
  "inputs": { "firstFrameAssetId": "asset-id" }
}
~~~

## 10. 模型连接测试与目录读取

连接测试返回分层结果：

- endpointReachable：DNS/TLS/HTTP 端点可达。
- authenticationValid：认证有效（服务有明确反馈时才判定；不能把超时误判为 Key 错误）。
- modelAvailable：指定 model_key 可以完成最小请求。
- capabilitiesVerified：已验证的能力和限制；未验证时标记 unknown，不能仅因列表出现就声称可生成。
- message 和 checkedAt。

模型列表读取失败时保留用户已有目录，并提供手动添加/稍后重试。某些云 API 只有生成接口而无 /models 时，模型 ID 手动输入是正式支持流程。

## 11. 安全、隐私和可靠性要求

### 11.1 凭据与数据

- 云端密钥由服务端使用独立应用加密密钥进行认证加密，密钥通过部署环境的秘密配置注入，不提交到仓库。轮换加密密钥需提供迁移/重新配置指引。
- 本地 API Key 也按相同规则保护。数据库、备份、日志、崩溃报告和画布文件都不得出现明文 Key。
- 开发者可使用环境变量引入既有密钥；环境变量和 Web 管理的密钥应有清晰优先级，页面不能误报环境变量配置为空或让用户覆盖它。建议连接详情显示来源“环境配置/网页配置”。
- 云端文本任务会发送创作简报、人物、场景或提示词。界面需告知数据将发送给所选服务，并由用户主动选云模型。

### 11.2 网络边界

供应商 URL 由用户配置但由服务端请求，存在 SSRF 风险。实现时应：

- 限制 http/https 协议，拒绝 URL 用户信息、危险端口和不必要的重定向；响应体限制大小和超时。
- 云端供应商默认要求 HTTPS；HTTP 仅允许明确标为本地/自建的服务。
- 本地模型允许 loopback/配置过的局域网地址，但需有本地连接策略；不得无差别放行云配置访问云元数据地址、任意内网主机或危险本地服务。
- DNS 解析和重定向后也执行目标地址策略；后台队列复用同一校验。
- 自定义请求头过滤换行、CRLF、Host 等控制字段并脱敏。

### 11.3 任务可靠性

- 对超时、429、5xx 和网络中断分别处理；重试使用退避与最大次数，避免重复提交媒体任务造成重复计费。提交响应丢失时，只有适配器提供幂等键/查询能力才自动恢复。
- 用户取消时尝试取消远端任务；远端不支持取消时显示“停止等待/仍在供应商执行”的真实状态。
- 远端媒体文件需下载或转存到应用素材目录，再通过受控媒体 API 提供给画布；不依赖短期签名 URL 永久可用。
- job 状态迁移、项目停止、服务重启恢复应与当前项目制作队列一致，错误文本需脱敏。

## 12. 兼容与迁移策略

1. 保留现有 h3BaseUrl 设置和 /api/settings/model 兼容接口；首次迁移时把它转换成一个启用的 ComfyUI H3 Local provider，以及 minimax-h3-local 视频模型。若未显式配置，仍使用当前默认 URL。
2. 为已有节点的 model: "minimax-h3-local" 建立兼容别名，不要求用户手动打开旧画布改数据。
3. 已有 h3-image-pro、h3-image-turbo 仅视为旧 UI 元数据，不注册成可执行模型，除非实际实现了对应图片适配器。
4. 旧视频接口内部可适配到 H3 adapter；稳定后再考虑废弃，不在同一版本删除恢复/取消路径。
5. 既有 H3_STORYBOARD_URL 本地 Qwen 作为专用 local-qwen-storyboard 适配器接入文本模型目录；规则生成保留为独立 fallback source，不伪装成模型。
6. 创建或启动任务时解析一次模型和配置版本并写快照。旧任务恢复时使用原远端任务 ID 与快照，不能按当前默认值重新提交。
7. 未配置云端提供商时应用继续可用，默认体验仍由本地服务承接。

## 13. 分阶段实施建议

### 阶段 A：目录和安全基础

- 增加 SQLite schema migration、provider/model repository、密钥加密/脱敏、默认值 API。
- 增加供应商列表、添加/编辑页、模型手动添加、模型能力筛选和分层连接测试。
- 导入当前 H3 设置为本地供应商；验证旧画布和队列仍可用。

### 阶段 B：文本模型端云切换

- 实现 OpenAI Chat Completions adapter、Anthropic Messages adapter 和现有本地 Qwen adapter。
- 创作台增加文本模型选择器并将 textModelId 传到分镜规划；先用现有输出 schema 校验与回退策略约束风险。
- 覆盖 Kimi/SiliconFlow 示例、DeepSeek、本地 OpenAI-compatible 服务和 Claude 协议配置。Codex 仅在确认正式接入方式后单独实现。

### 阶段 C：视频任务统一路由

- 将 MiniMax H3 固定执行封装为 VideoAdapter，画布节点选择器由 capability API 动态提供模型。
- 让单节点和项目制作队列共用路由、job 状态、取消、恢复和文件转存逻辑。
- 接入一个云视频供应商作为参考适配器后，再扩展其他供应商。

### 阶段 D：图片生成执行器

- 实现统一图片任务、参考图上传、模型参数 capability schema、状态与结果落盘。
- 为本地和云供应商分别接入实际执行适配器；只有完成生成路径后才在 UI 中显示为可用模型。

### 阶段 E：成本与运维

- 增加按任务/供应商的用量和成本展示（供应商可提供时）。
- 完善费用提示、速率限制、模型停用处理、密钥轮换、远端任务长时间挂起处理。

## 14. 验收标准

### 设置与供应商

- 设置分类可进入供应商卡片列表；添加、编辑、停用和安全删除行为清晰。
- 至少可通过手动配置添加一个 OpenAI-compatible 供应商、一个 Anthropic 供应商和本地 H3；无模型列表 API 时仍可手动添加模型。
- 模型 ID Pro/moonshotai/Kimi-K2.5 保存、读取、发送后完整不变。
- 保存后重新打开不显示完整密钥；接口、浏览器日志和服务端日志均无明文密钥。
- 测试结果能区分可达、认证、模型可用和能力未知/已验证。

### 创作台文本任务

- 选择器仅列启用的文本模型，且展示本地/云端与供应商。
- 选择模型后，服务端实际请求该模型；规划响应记录实际模型或明确记录回退。
- 无效模型、鉴权失败、结构化输出不合规时有明确反馈；用户能改回本地模型。

### 画布与后台任务

- 图片节点只提供图片能力模型，视频节点只提供视频能力模型。
- 节点生成接口将所选内部 modelId 路由至对应适配器；不能在 UI 显示云端模型却仍调用固定 H3。
- 单节点生成和项目批量制作使用相同的模型选择规则；任务保存执行时模型快照，并能显示任务供应商/模型。
- 本地 H3 仍能处理既有和新视频节点，既有运行任务的状态恢复、取消及结果回写不回归。
- 没有真实执行器的图片/云视频模型不得标记为可生成。

### 网络和隐私

- 浏览器不直连第三方模型 API，密钥和认证头只存在于服务端请求路径。
- 本地/云端 URL 策略、重定向、超时、响应大小和敏感日志脱敏均有实现与验证。
- 选择云端文本模型前明确提示创作内容会发送到对应供应商。

## 15. 开发前需要固化的产品决策

下列项可在编码前用默认建议直接定案；若产品要求不同，应先更新本设计：

- **模型设置入口：** 沿用左下角“更多 → 设置”，设置首页按文本/图片/媒体分类进入。
- **首期文本能力：** 支持本地 Qwen、OpenAI Chat Completions 兼容服务与 Anthropic Messages；Responses API 与 Codex 使用独立后续适配。
- **默认选模：** 新用户默认本地；用户手动选云模型后按应用/项目偏好保存。项目/节点显式选择优先于全局默认。
- **模型删除：** 被项目、节点或未完成任务引用时只允许停用，不物理删除。
- **费用确认：** 云端媒体模型在首次使用或价格未知时给出供应商/费用提示，不未经用户明确动作自动切换云服务。

## 16. 与参考项目的复用边界

Toonflow-app 值得复用的设计经验：供应商卡片列表、列表到编辑页的交互、供应商和模型分层、能力标签、模型配置参数以及敏感信息遮罩。

H3-Video 应自行实现与现有 SQLite、项目画布 JSON、制作队列和 ComfyUI 工作流相匹配的 provider/model repository、适配器和 job 生命周期。Toonflow 的私有 API、Store、工作区包以及对特定生成平台的隐含假设不能直接视为 H3-Video 的后端契约。

