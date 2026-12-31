# XiaoF Video

本地优先的 AI 视频创作工作台：选择一个**保存位置**，后续新建项目都会沿用；已登记项目可以分布在不同文件夹中。

**[⬇ 下载安装 Windows 版](https://github.com/admin-lyl/Agent/releases/download/v0.2.0/XiaoFVideo-0.2.0-Setup-x64.exe)** · v0.2.0 · Windows x64

项目以独立文件夹保存，画布存储为项目内的 JSON 文件；支持跨目录登记、批量导入和多画布管理。画布提供端口拖出节点菜单、双击空白搜索节点、框选工具栏、打组/解组、整理画布、撤销重做等功能。全局素材库支持目录管理、上传、右键菜单和拖入画布，基于 H3-Video 的轻量节点体系与 Bun + Express 后端实现。

![画布](docs/screenshots/canvas.png)

## 功能

### 创作附件

创作台输入框左下角的回形针可多选添加图片和文本，也支持拖入文件、粘贴图片。附件可预览、移除、失败重试，已添加的文件随草稿保存；进入项目后复制为独立画布素材，可单独或多选后一键用于图片/视频生成，自动带入引用。文本参与优化和分镜，图片会传给支持识图或参考图生成的模型；规划视频时不会自动设为首帧，在画布点击「转视频」才使用该图作为首帧。格式、容量、模型限制与测试方式见 [创作附件说明](docs/features/creation-attachments.md)。

### 项目目录与项目

- **工作目录**：首次启动保持未选择，创作台的目录按钮和生成按钮均显示“选择工作目录”。主动选择后恢复“规划视频 / 生成图片”，重启继续使用该目录；目录按钮右侧的 × 可清空选择，清空后重启也保持未选择，不删除文件夹或已有项目。新建项目窗口同样需要先选择目录。
- **目录选择**：Windows 本机网页版和 EXE 版点击保存位置或“打开已有项目”会直接打开系统文件夹选择器，选定后立即使用。远程访问、不支持的系统或选择器打开失败时使用应用内目录浏览器，支持盘符 / 上一级 / 输入绝对路径 / 新建文件夹。
- **新建项目**：填写项目名，实时预览当前保存位置下的项目文件夹；服务端创建文件夹、写入 `project.json`，并预置一张画布。
- **打开已有项目**：在项目页选择项目文件夹。有效 H3 项目会登记并导入已有画布；普通文件夹会先展示完整路径，用户确认后才初始化。
- **项目列表**：仅显示已创建、打开或显式导入的项目，按最近打开时间排序；支持跨文件夹项目、路径显示、重命名、从列表移除和目录缺失提示。从列表移除不会删除磁盘文件。
- **批量导入**：显式扫描所选目录的直接子文件夹，先预览候选，再确认登记；不会在项目列表读取时自动扫描。
- **按项目组织画布**：一个项目可以有多张画布，新建 / 打开 / 删除，全部落在项目文件夹里。

| 保存位置 | 新建项目 / 打开已有项目 |
| --- | --- |
| ![保存位置](docs/screenshots/workspace-picker.png) | ![新建项目](docs/screenshots/new-project-dialog.png) |

打开已有项目：

![打开项目](docs/screenshots/open-project-picker.png)

项目内的画布列表：

![项目页](docs/screenshots/project-page.png)

### 画布

- **节点菜单**：双击空白处打开可搜索的节点面板；从任意端口拖到空白处，只列出与该端口类型兼容的节点，选中后自动创建并连线。
- **框选与批量操作**：`Shift` + 拖拽框选（或切到框选工具），浮动工具栏提供水平/垂直/宫格排列、创建副本、打组、解组、删除。
- **打组**：把选中节点收进一个可命名、可拖拽缩放的分组，拖动分组时子节点一起移动。
- **整理画布**：按连线方向用 dagre 自动排版。
- **连线**：类型校验（text / image / video），点击连线出现「断开连接」按钮，选中节点时相连的连线高亮。
- **撤销 / 重做**：基于规范化快照的历史栈（100 步）。
- **剪贴板**：复制、粘贴、创建副本，`Ctrl+D` 快速副本。
- **画布工具**：缩放菜单、适应视图、网格吸附、隐藏连线、小地图、移动/抓手/框选工具、节点搜索（`Ctrl+F`）。
- **节点**：文本、图片、视频、图片生成、视频生成；图片/视频支持点击或拖入上传，生成节点带模型与画幅参数。
- **视频首帧参考**：把图片节点连接到视频生成节点左侧“首帧图”，图片会实际提交给 MiniMax H3。支持本地 ComfyUI 上传和硅基流动 Base64 首帧传输，无需公网图床；云端带首帧时比例跟随图片，可选 480p / 768p。应用对云端首帧设置 20 MB 传输上限，接受 PNG、JPEG、WebP。只使用文字连续性时，外观仍可能变化。
- **自动保存**：改动后 1.2s 防抖保存成项目 JSON 文件，顶栏显示「已保存 / 未保存 / 保存中」。

### 素材库

左边导航「素材库」是与项目解耦的全局素材库（默认在 `data/assets`），支持整页浏览：

- **目录栏**：全部素材 / 文件夹（各带素材数）。点文件夹进入该目录，行尾「⋯」可重命名或删除文件夹。
- **面包屑**：`素材库 / 子文件夹 / …` 可逐级返回；进入文件夹后，子文件夹会作为卡片出现在网格里。
- **全部素材**：根目录是跨文件夹的平铺列表，卡片上标注素材所在文件夹；类型标签（全部 / 图片 / 视频 / 音频 / 其他）带计数，搜索按文件名与路径过滤。
- **卡片**：图片显示缩略图，其余显示类型图标与类型标签；卡片「⋯」提供预览 / 下载 / 重命名 / 移动到… / 删除（删除前确认）。
- **上传与新建**：右上「本地上传」传到当前文件夹（重名自动追加 `(2)`），「新建文件夹」在标题下方内联输入，创建后自动进入。
- **预览**：图片走灯箱，视频 / 音频走播放器对话框，文本按纯文本预览。

画布里打开的是同一份素材库的浮动面板（顶栏「素材库」）：

- **目录树**：文件夹可展开收起，行内显示缩略图与大小；搜索按文件名过滤并保留上级目录。
- **多选插入**：单击选中、`Ctrl` / `⌘` / `Shift` 追加，底部条「插入画布」一次放入多个素材（按阶梯错开）。单行仍可拖到画布落点、右键「插入到画布」放到视口中央。
- **替换节点素材**：节点右键或图片/视频节点上的「素材库」按钮打开选择模式，选中后替换该节点的素材。
- **存进素材库**：节点右键或选区右键「添加到素材库…」打开保存对话框，可改素材名、选目标文件夹；多选时按节点名批量保存并自动避让重名。
- **复制而不是引用**：插入画布 / 替换节点时，素材会复制到 `<项目>/assets/<画布>/<节点>/`，节点引用项目内地址，所以之后在素材库里删除文件不会影响已有画布；删除画布时它的节点素材一并清理。早期直接引用 `/api/assets/read?path=…` 的画布仍然可用。

| 素材库（侧边栏） | 画布里的素材面板（多选） |
| --- | --- |
| ![素材库](docs/screenshots/asset-library-page.png) | ![画布素材面板](docs/screenshots/asset-library.png) |

保存节点产物时会弹出「保存到素材库」对话框，可改名与选目标文件夹：

![保存到素材库](docs/screenshots/asset-save.png)

### 其它

- **创作方式**：创作台上方可切换「对话创作 / 画布创作」。画布创作显示点阵背景的新建卡片，点击后按当前工作目录自动创建项目并直接打开空白画布，不要求配置模型。切换保留对话草稿，记住上次模式；创建响应丢失或首次打开失败后可重试同一画布。详见[方案二与验收记录](docs/plans/studio-canvas-entry-plan.md)。
- **创作台**：支持视频／图片生成切换，两种模式都可用下方选中的文本大模型「优化描述」，先查看建议，再采用编辑或保留原文，也可还原优化前描述。视频优化侧重动作、运镜和时序连贯性，之后仍需确认分镜；图片优化侧重构图、光线和材质，在参数面板选择图片模型、比例、尺寸、背景与数量后，点击「生成图片」进入画布。
- **图片参数**：按具体模型展示可用比例、分辨率、背景与数量。只有一个尺寸档位或仅支持单张时显示文字说明，不提供灰色选项；仅支持自动背景时隐藏背景设置。硅基流动 Qwen-Image 使用官方推荐尺寸（例如 16:9 对应 1664×928），支持一次生成 1、2、4 张；本地模型保留现有分辨率档位。切换模型时恢复已有设置，并调整不再支持的参数。
- **多图生成**：Qwen-Image 按所选数量逐张请求并汇总到同一批次，选 4 张会逐步显示 4 张。每张保存后记录进度，刷新不会重新生成已完成的图片；失败或旧批次缺图时，可点击「补齐剩余 N 张」。详见[图片数量问题检查与修复](docs/reports/image-generation-count-fix.md)。
- **图片候选与批次**：生成节点支持多图预览、下载、历史批次和「采用」为独立图片节点；「转视频」建立首帧引用，设置视频模型后再生成。刷新、应用重启和创建响应丢失后可恢复已有记录，不自动重复生成。参数按模型支持情况开放。
- **页面地址**：创作台 `/app/home`、项目 `/app/project`、素材库 `/app/assets`；画布 `/app/project/<项目ID>/canvas/<画布ID>`、成片 `/app/project/<项目ID>/player`、分镜 `/app/storyboard`。支持刷新、前进后退及离开前保存，旧查询参数链接自动转换。详见[路由与目录规范](docs/architecture/app-routes-and-directories.md)。
- **创作助手**：普通画布、空白项目和 Agent 工程使用同一助手，支持连续对话、附件引用、单镜提案、模型选择和制作进度。默认先出方案，确认应用后修改画布；草稿与面板状态可以恢复。用法见[创作助手说明](docs/features/agent-project.md)，A 轮实现及 B／C 轮范围见[统一创作助手改造方案](docs/plans/unified-creation-assistant-plan.md)。

后续 Agent 运行时、工具与技能、提问器、事件及长任务的整体设计见 [Agent 整体架构改造方案](docs/architecture/agent-runtime-redesign.md)（待评审，尚未实施）。

## 截图

| 创作台 | 节点菜单 |
| --- | --- |
| ![创作台](docs/screenshots/home.png) | ![节点菜单](docs/screenshots/node-menu.png) |

| 框选工具栏 | 打组 |
| --- | --- |
| ![框选](docs/screenshots/selection.png) | ![打组](docs/screenshots/group.png) |

## 下载并安装

### 下载 Windows 安装包

**[⬇ 下载并安装 XiaoF Video v0.2.0（Windows x64，约 496 MiB）](https://github.com/admin-lyl/Agent/releases/download/v0.2.0/XiaoFVideo-0.2.0-Setup-x64.exe)**

点击上方按钮直接下载安装包 `XiaoFVideo-0.2.0-Setup-x64.exe`，下载完成后打开文件，按安装向导操作即可。安装包托管在 GitHub 发布附件中，无需下载项目源码或访问本地 `build` 目录。

### 系统要求

- **操作系统**：Windows 10 2004（内部版本 19041）及以上，或 Windows 11；使用 x64（64 位）安装包。
- **运行环境**：桌面安装包已包含所需运行环境和媒体处理工具，无需预先安装 Bun、Node.js、Python 或 WSL。
- **模型配置**：模型权重单独下载。使用远程 API 可直接配置供应商；选择本地 H3 时，先在应用中检查显卡、内存和磁盘空间，具体要求见下方 [Windows 桌面端](#windows-桌面端) 说明。

### 安装步骤

1. 双击 `XiaoFVideo-0.2.0-Setup-x64.exe`，打开安装向导。
2. 按向导选择安装位置，可按需勾选创建桌面快捷方式，然后点击安装。默认按当前 Windows 用户安装，无需管理员权限。
3. 安装完成后启动 **XiaoF Video**；之后可从开始菜单或已创建的桌面快捷方式打开。
4. 首次打开无需登录，按下表选择模型配置方式，也可以先进入项目。

| 首次配置选项 | 适用情况与操作 |
| --- | --- |
| **配置 API** | 使用远程模型服务：选择用途和供应商，填写服务地址、自己的 API Key 和模型 ID，检测连接后保存。 |
| **连接本地模型** | 已有运行中的 H3 / ComfyUI 或 Qwen 分镜服务：检测或填写服务地址，验证后接入。 |
| **安装本地模型** | 希望由应用安装 H3：先检查电脑条件，再选择存储位置并确认下载；完成后点击“启动并接入”。 |
| **稍后配置，进入项目** | 先体验项目、画布和素材管理；需要生成时，再从设置或节点进入对应的模型设置。 |

进入创作台后，选择项目的**保存位置**，新建项目即可开始编辑。默认应用数据保存在 `%LOCALAPPDATA%\H3 Video Studio`，项目文件保存在所选项目目录中。

## 快速开始

从源码开发需要 [Bun](https://bun.sh) 1.4+；直接使用桌面版请参见 [下载并安装](#下载并安装)。

### Windows 桌面端

桌面版复用现有 Vue 界面和 Bun/Express 服务，通过 Electrobun 创建原生窗口。开发模式默认使用仓库的 `data`，安装版数据默认保存在 `%LOCALAPPDATA%\\H3 Video Studio`；两者都支持通过 `H3_DATA_DIR` 指定数据目录。

```powershell
bun run typecheck:desktop   # 准备 Electrobun SDK 并检查桌面代码
bun run dev:desktop         # 构建前端后启动桌面开发版
bun run build:desktop       # 生成 Windows x64 分发产物
bun run package:desktop     # 生成包含运行依赖的 Windows x64 单文件安装 EXE
bun run repair:desktop      # 修复已有 Windows 构建产物的低完整性标签
```

向用户分发 `build/desktop/artifacts/XiaoFVideo-0.2.0-Setup-x64.exe` 即可，无需附带 `.installer` 文件夹。安装程序支持 Windows 10 2004 及以上的 x64 系统，默认按当前用户安装，不需要安装 Bun、Node.js、Python 或 WSL。包中包含 Bun、独立 WebView2、Windows 原生 FFmpeg 和 ffprobe；没有模型权重、项目数据或开发者密钥。桌面端内置 API 仅监听 `127.0.0.1` 的动态端口，并通过临时会话 Cookie 保护接口。

桌面窗口、菜单、快捷方式与安装程序统一显示为 **XiaoF Video**，Windows 图标在构建时由 `apps/web/public/brand.png` 生成，和界面使用同一份 Logo。升级沿用现有应用标识和 `%LOCALAPPDATA%\H3 Video Studio` 数据目录，保留已有项目与设置。

首次构建会下载并校验固定版本的 WebView2、FFmpeg；`package:desktop` 还会在项目的 `.cache/desktop` 准备 Inno Setup 编译器（也可通过 `H3_ISCC_PATH` 指定已有的 `ISCC.exe`）。后续构建复用缓存。依赖版本、官方来源和 SHA256 固定在 `apps/desktop/scripts/prepare-runtime.ps1`，第三方说明随应用分发。独立 WebView2 随应用安装包更新。Electrobun 自身生成的归档仍用于构建和测试，最终分发使用上面的单文件 EXE。

Windows 构建会检查并修复生成目录和 EXE 的低完整性标签，避免程序无法写入正常用户目录。如果旧产物启动时报 `attempt to write a readonly database`，或安装器提示文件被锁定，可在普通 PowerShell 窗口运行 `bun run repair:desktop` 后重试。修复仅作用于 `build/desktop` 生成根目录及其中的 `app`、`artifacts`，不修改数据库内容或数据目录权限。

首次打开无需登录，可以选择以下方式：

- **配置 API**：选择文本、图片或视频用途，选择已支持的供应商/协议，填写自己的地址、API Key 和模型 ID。可读取模型目录或手动填写，单独检测连接，再保存为默认模型。目录和连接检查不会提交生成任务；视频支持 SiliconFlow 视频协议及 [H3 公网视频 API](docs/features/h3-public-api.md)。H3 公网接口保留服务地址中的 `/h3` 前缀，无需手填模型 ID，支持文字生成、异步查询和带认证的视频下载；其它视频协议需对应适配器。
- **连接本地模型**：检测常用的 H3 / ComfyUI、ComfyUI checkpoint 和 Qwen 分镜服务，也可填写其他端口。H3 检查工作流节点、权重和资源；图片检查所选 checkpoint；Qwen 服务受访问密钥保护时需要填写用户自己的密钥。通用 Ollama / Qwen 可使用“配置 API → OpenAI 兼容服务”，填写 `/v1` 地址并按实际情况选择无需密钥。
- **安装本地模型**：进入第二版模型管理页，检测系统、NVIDIA 显卡、驱动、内存和磁盘空间，再确认存储位置、下载体积和模型条款。也可从“设置 → 本地模型管理”进入。
- **稍后配置**：直接进入项目，创建、编辑、保存画布和素材；文本分镜可用本地规则模式。需要生成时可从节点或设置打开对应的模型设置。首次选择页只在初次启动时显示。

文本、图片、视频默认模型独立保存，可以混用远程 API 和本地服务。新安装不预置不可用的本地模型；升级已有数据保留明确保存的模型选择。API Key 加密保存在应用数据目录，界面只返回脱敏值。

第二版首先提供一套固定方案：**Windows NVIDIA + ComfyUI 0.49.0 + H3 HiFi FL2VA**。安装检查要求约 32 GB 系统内存、单张约 16 GB 显存的 NVIDIA RTX 30/40/50 系列或兼容 GPU、580.88 或更新驱动；多张显卡的显存不会相加。完整下载约 **62.3 GiB**，另预留约 15 GiB 用于解压、缓存与临时文件。选择较充裕的本机磁盘；模型资源与 EXE 分开发行，安装页面只检测环境，不会自动下载或生成。

下载按固定 URL、版本、长度及 SHA256 校验，支持暂停、断点续传和失败重试。Python、PyTorch、Triton、ComfyUI 和 H3 节点安装到选择位置下的独立目录，包含 Triton 所需的 Python 开发文件和私有编译器，无需另装 Visual Studio 或 CUDA Toolkit。安装结束前会实际编译并运行小型 GPU 内核；准备失败会显示原因和日志，不会标记为安装完成。支持中文和空格目录，并采用较保守的内存设置。“校验并修复”重新核对文件后修复本应用的环境。源码清单位于 `apps/server/src/modules/localModels/catalog.ts`。

完成安装后点击“启动并接入”，软件会分配回环端口并检查进程身份、H3 节点和权重，再登记视频模型。已有默认视频模型会保留；用户可另行点击“设为默认视频模型”。停止服务保留模型文件，同时停用对应连接；再次启动会更新连接地址。退出应用会暂停安装、停止应用启动的空闲服务；存在生成任务时需先结束或取消。已有外部 H3 / ComfyUI / Qwen 服务继续通过连接入口接入，其进程不由软件启停。

硬件检测是安装条件检查，不能代替实际生成验收。32 GB 内存机器建议关闭高内存应用、保留 Windows 系统管理的分页文件；生成耗时与分辨率、时长、驱动和空闲资源有关。账号、计费和云端模型平台仍属于后续安排。

单文件安装后的隔离验收（不使用真实供应商额度或 GPU 生成）可运行：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File apps/desktop/test/first-run.ps1 -Installer build/desktop/artifacts/XiaoFVideo-0.2.0-Setup-x64.exe
```

该测试安装到 `build/desktop/first-run-*`，使用独立数据目录和精简 PATH，验证内置 WebView2、首次引导、本地模型管理与硬件检测、API/本地服务混用、重启持久化，以及原生 FFmpeg 的裁剪、合并、尾帧、封面和媒体信息读取。测试目录保留供查看结果，不覆盖日常使用的数据。

真实 H3 环境验收脚本为 `apps/desktop/test/local-model-smoke.ts`。必须显式提供已校验的安装归档目录、含 `diffusion_models/`、`text_encoders/`、`vae/` 的权重目录；脚本在 `build/desktop/local-model-smoke-*` 新建隔离数据库，使用同卷硬链接复用测试文件并执行正常 SHA256 校验，不下载缺失的模型权重。加 `--generate` 会主动提交一条真实 GPU 视频任务并执行 FFmpeg 导出；不加则验证安装、启动、健康检查和停止。报告写入该测试目录的 `result.json`。可用 `--reuse <此前的隔离测试目录>` 重新校验安装并保留上次报告，避免重复解压到新目录；仅接受本仓库 `build/desktop/local-model-smoke-*` 下已有验收记录的目录。此脚本不代表已在纯净 Windows 虚拟机或其他物理电脑验证。

```powershell
bun apps/desktop/test/local-model-smoke.ts <安装归档目录> <H3权重目录> --generate
```

桌面草稿和当前保存位置存入应用数据目录的 SQLite 数据库，重启后更换端口仍可恢复。首次使用会迁移当前页面能读取到的旧浏览器记录；已经清除的草稿不会再次导入。

返回、切换画布和退出都会等待画布保存完成。退出还会检查整项目制作、单节点图片/视频生成、文本请求和文件保存；任务未结束时可继续等待，或在画布中暂停制作、停止跟踪节点任务。生成请求断线后会保留“提交结果不确定”的任务记录，请核对远端结果后再决定是否停止跟踪。

### Windows 一键启动

双击项目根目录的 [`一键启动.cmd`](一键启动.cmd) 即可。启动器使用已安装的 Bun 运行项目；若检测到尚无 `node_modules`，会先自动安装依赖。默认情况下，它还会尝试启动 WSL 中的本地 MiniMax H3 服务，然后启动前端与 API，并在就绪后自动打开浏览器。再次双击时如果项目已运行，会直接打开现有页面。首次使用前请安装 Bun 1.4+；需要本地视频生成时还需配置好 WSL H3 环境。

如果只需要创作界面、不需要启动本地模型服务，可在 PowerShell 中运行：

```powershell
.\一键启动.cmd -SkipModelService
```

关闭启动窗口或在窗口中按 `Ctrl+C` 即可停止前端与 API。

### 手动启动

```bash
bun install
bun run setup:ffmpeg # 下载并校验 Windows FFmpeg 9.1 到仓库根 ffmpeg/9.1/bin（首次需要联网）
bun run dev          # 前端 http://localhost:5174/app/home，API http://localhost:3100/api
```

源码开发时，服务端按 `FFMPEG_PATH` / `FFPROBE_PATH` 环境变量、仓库根 `ffmpeg/<版本>/bin/` 的顺序查找 FFmpeg，都找不到时在 Windows 上回退到 WSL 内的 `ffmpeg`。仓库不收录 FFmpeg 二进制（单个可执行文件超过 100 MB，且与安装包内置的版本分开管理），换电脑或新克隆后请运行一次 `bun run setup:ffmpeg`；也可以把已有电脑的 `ffmpeg/` 目录直接复制过来，或自行安装 FFmpeg 并设置上述环境变量。缺少 FFmpeg 时，抽帧、逐帧拉片、媒体信息读取、裁剪合并、封面/尾帧与制作导出会失败，其余功能不受影响。桌面安装包始终自带 FFmpeg，不依赖这一步。

生产模式（构建后由 API 直接托管前端）：

```bash
bun run build
bun run start        # http://localhost:3100/app/home
bun run typecheck    # tsc + vue-tsc
```

环境变量：

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `H3_WEB_PORT` | `5174` | 开发前端端口；一键启动使用同一配置 |
| `PORT` | `3100` | API 端口；开发代理自动跟随 |
| `H3_DATA_DIR` | `data` | 数据库、上传文件与初始保存位置的父目录 |
| `H3_BASE_URL` | `http://127.0.0.1:8188` | 本地 ComfyUI 地址；项目通过 `/prompt`、`/history` 与 `/view` 调用 MiniMax H3 |
| `H3_TIMEOUT_MS` | `1800000` | 服务端等待辅助方法的超时（毫秒）；画布每轮状态查询最长持续 30 分钟，可手动继续查询 |

本地 MiniMax H3：先启动带有 MiniMax H3 FL2VA、Qwen3VL 文本编码器、音频/视频 VAE 及配套 H3 节点的 ComfyUI（默认 `http://127.0.0.1:8188`），再在设置的「连接本地模型」中检测、保存并选择为视频模型。打开画布添加「视频生成」节点，可提交 5/10/15 秒、24 fps 文生音视频任务；结果会自动回到节点中。连接检测会检查 ComfyUI、工作流节点、模型清单和系统内存。此 HiFi 工作流建议 32 GB 系统内存；默认低于 27 GB 时生成接口会拒绝派发任务，以免因内存耗尽退出。服务在线不代表生成资源已就绪。

32 GB Windows 主机可参考 [`docs/wslconfig.h3.ini`](docs/features/wslconfig.h3.ini)，为 WSL 分配 28 GB 内存上限和 32 GB 的 D 盘交换空间。复制到 `%UserProfile%\.wslconfig` 后需要运行 `wsl --shutdown` 才会生效；这是偏向推理性能的配置，生成期间应关闭其他高内存应用。默认生成前检查需要约 27 GB WSL RAM；较大的 swap 可以缓解内存提交失败，但速度会慢很多，也不保证这套 HiFi 工作流一定能完成。`H3_MIN_RAM_BYTES` 可用于调整检查下限。

## 目录结构

```
H3-Video/
├─ apps/
│  ├─ web/src/
│  │  ├─ router/             # HTML5 history 路由与旧链接转换
│  │  ├─ layouts/            # 常驻侧栏布局
│  │  ├─ pages/              # 创作台、项目、素材、分镜、画布、成片
│  │  ├─ components/         # 设置、工作目录、任务、媒体等公共组件
│  │  ├─ api/                # 按业务分类的接口
│  │  ├─ stores/             # 跨页面创作状态
│  │  └─ styles/             # 全局与布局样式
│  ├─ server/src/
│  │  ├─ modules/            # 按业务分类的模块
│  │  ├─ routes/             # HTTP 路由装配
│  │  ├─ infrastructure/     # 数据库、活动追踪、路径、UI 状态
│  │  ├─ runtime.ts          # 网页及桌面共用服务
│  │  └─ index.ts            # 网页 CLI 启动入口
│  └─ desktop/               # 桌面宿主、构建脚本及验证
├─ packages/shared/src/      # 共享类型与纯逻辑
├─ scripts/
│  ├─ dev/                   # 开发启动与 WSL 桥接
│  └─ deploy/                # 部署及网络脚本
├─ docs/                     # architecture、features、plans、reports、screenshots
├─ build/                    # web、server、desktop 构建产物
├─ data/                     # 本地运行数据
└─ .cache/                   # 工具缓存与验证截图
```

## 数据存储

初始保存位置为 `data/workspace`，可在创作台或新建项目窗口中改成任意已存在的绝对路径。选择后会作为之后新建项目的保存位置。项目也可通过打开或导入登记在其他目录：

```
<保存位置>/
└─ 雨夜短片/
   ├─ project.json          # { id, name, createdAt }
   ├─ canvases/
   │  ├─ <canvas-id>.json   # 画布文档（nodes / edges / viewport）
   │  └─ ...
   └─ assets/               # 画布节点素材（从素材库 / 本地上传复制进来）
      └─ <canvas-id>/
         └─ <node-id>/
            └─ <uuid>.png
```

删除画布时会一并删除 `assets/<canvas-id>/`；从项目列表移除项目只删除索引，不会删除项目文件夹。撤销/删除单个节点不会物理删除素材，避免撤销后节点指向空文件。

素材库默认在 `data/assets`（可以在 `data` 下自行建层级，界面里的路径都是相对素材库根目录的）：

```
data/
├─ assets/                  # 全局素材库，跨项目共用
│  ├─ 角色/
│  │  └─ 主角.png
│  └─ 参考视频.mp4
├─ uploads/                 # 画布上传的临时文件（/uploads/...）
└─ h3-video.sqlite
```

SQLite（`data/h3-video.sqlite`）只做索引与设置：
- `settings(key, value)`：保存位置等。
- `projects(id, name, directory, createdAt, updatedAt, source, lastOpenedAt)`：跨目录项目索引、登记来源与最近打开时间；重命名只改显示名和项目元数据，不移动文件夹。
- `canvases(id, projectId, name, file, createdAt, updatedAt)`：画布索引，`file` 指向项目内 JSON。

读取项目列表不会扫描目录或写入数据。批量导入由用户显式选择目录并确认。旧版本把画布 JSON 存在 `canvases.canvas` 列里，升级时会：

1. 把旧表整表改名保留为 `canvases_legacy_<时间戳>`；
2. 每份画布另存到 `data/migration-backup/<id>.json`；
3. 写入默认项目 `我的项目` 的 `canvases/` 目录，再重建索引表。

## API

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/api/workspace` | 当前保存位置 |
| `PUT` | `/api/workspace` | 更新并记住保存位置（已有绝对路径） |
| `GET` | `/api/workspace/list?path=` | 浏览目录；空路径返回盘符 |
| `POST` | `/api/workspace/mkdir` | 新建文件夹 |
| `GET` | `/api/projects` | 项目列表（含画布数与目录是否存在） |
| `POST` | `/api/projects` | 新建项目，返回首个画布 |
| `POST` | `/api/projects/open` | 登记并打开指定文件夹；普通文件夹需显式确认后初始化 |
| `POST` | `/api/projects/import-directory` | 预览并显式确认批量导入直接子目录中的项目 |
| `GET` | `/api/projects/:id` | 只读项目详情与画布列表 |
| `POST` | `/api/projects/:id/open` | 打开已登记项目并更新最近打开时间、导入外部画布 |
| `PATCH` | `/api/projects/:id` | 重命名项目显示名，不移动文件夹 |
| `DELETE` | `/api/projects/:id` | 从项目列表移除索引，不删除磁盘文件；`?files=true` 被拒绝 |
| `GET` | `/api/projects/:id/canvases` | 项目画布列表 |
| `POST` | `/api/projects/:id/canvases` | 新建画布 |
| `GET` | `/api/canvases/:id` | 读取画布 JSON |
| `PUT` | `/api/canvases/:id` | 保存画布 JSON |
| `PATCH` | `/api/canvases/:id` | 重命名画布 |
| `DELETE` | `/api/canvases/:id` | 删除画布文件、索引与它的节点素材 |
| `POST` | `/api/uploads?name=` | 上传图片/视频，返回 `/uploads/...` |
| `GET` | `/api/assets/list` | 素材库目录树与根路径 |
| `GET` | `/api/assets/read?path=` | 读取素材文件（支持 `Range`，`download=true` 触发下载） |
| `PUT` | `/api/assets/save?path=&revision=` | 写入素材（默认不覆盖；带 `revision` 时按乐观锁覆盖） |
| `POST` | `/api/assets/mkdir` | 在素材库新建文件夹（上级目录需存在） |
| `POST` | `/api/assets/rename` | 重命名或移动素材（目标已存在时拒绝） |
| `DELETE` | `/api/assets/remove` | 删除素材或文件夹（递归） |
| `GET` | `/api/projects/:id/assets?path=` | 读取项目内节点素材（支持 `Range`、`download=true`） |
| `PUT` | `/api/projects/:id/assets?canvas=&node=&name=` | 把素材复制到 `<项目>/assets/<画布>/<节点>/`，返回地址 |
| `POST` | `/api/projects/:id/agent/initialize` | 幂等初始化项目默认会话，保留普通画布内容 |
| `GET` | `/api/projects/:id/agent?canvasId=…` | 统一助手消息、提案、模型及指定画布的制作状态 |
| `POST` | `/api/projects/:id/agent/messages` | 按明确的画布、镜头范围和执行方式发送消息 |
| `POST` | `/api/projects/:id/agent/proposals` | 应用／放弃提案，或应用并开始制作；校验内容修订和请求去重 |
| `POST` | `/api/agent/chat` | 已退役，返回 `410 ASSISTANT_UNIFIED`；单镜修改使用统一助手 |
| `GET` | `/api/model/health` | H3 服务、节点、模型清单与资源健康检查 |
| `POST` | `/api/model/video` | 提交本地 MiniMax H3 视频任务，立即返回 HTTP 202 和 promptId |
| `GET` | `/api/model/video/status/:promptId` | 查询排队、运行、完成或失败状态，完成时返回视频地址 |
| `POST` | `/api/model/video/recover` | 按提示词、画幅和时长找回旧任务；优先查队列，再查最近 50 条历史 |
| `GET` | `/api/model/output?filename=&subfolder=&type=` | 代理读取生成视频（支持 `Range`） |

## 快捷键

| 操作 | 快捷键 |
| --- | --- |
| 撤销 / 重做 | `Ctrl+Z` / `Ctrl+Shift+Z`、`Ctrl+Y` |
| 复制 / 粘贴 / 创建副本 | `Ctrl+C` / `Ctrl+V` / `Ctrl+D` |
| 全选 | `Ctrl+A` |
| 删除选中 | `Delete` / `Backspace` |
| 节点搜索 | `Ctrl+F` |
| 保存 | `Ctrl+S` |
| 关闭菜单 / 取消选择 | `Esc` |
| 框选 | `Shift` + 拖拽（或切到框选工具） |
