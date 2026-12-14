# H3 Video Studio

本地优先的 AI 视频创作工作台：选择一个**保存位置**，后续新建项目都会沿用；已登记项目可以分布在不同文件夹中。

画布与项目管理参考 [Toonflow](https://github.com/HBAI-Ltd/Toonflow-app)：项目是独立文件夹，画布是项目里的 JSON 文件；H3 允许项目分布在不同目录，并提供显式登记与批量导入。画布交互保留了 Toonflow 的核心手感——端口拖出节点菜单、双击空白搜索节点、框选工具栏、打组/解组、整理画布、撤销重做等。素材库同样按 Toonflow「全局素材库」的目录树 + 上传 + 右键菜单 + 拖进画布重做，实现换成 H3-Video 自己的轻量节点体系与后端（Bun + Express），不依赖 Toonflow 的插件与 Agent 运行时。

![画布](docs/screenshots/canvas.png)

## 功能

### 项目目录与项目

- **保存位置**：在创作台或新建项目窗口中选择；选定位置会记住并用于之后创建的项目。
- **目录浏览器**：盘符 / 上一级 / 手动输入绝对路径 / 新建文件夹；选择的保存位置写入数据库。
- **新建项目**：填写项目名，实时预览当前保存位置下的项目文件夹；服务端创建文件夹、写入 `project.json`，并预置一张画布。
- **打开已有项目**：在项目页选择项目文件夹。有效 H3 / Toonflow 项目会登记并导入已有画布；普通文件夹会先展示完整路径，用户确认后才初始化。
- **项目列表**：仅显示已创建、打开或显式导入的项目，按最近打开时间排序；支持跨文件夹项目、路径显示、重命名、从列表移除和目录缺失提示。从列表移除不会删除磁盘文件。
- **批量导入**：显式扫描所选目录的直接子文件夹，先预览候选，再确认登记；不会在项目列表读取时自动扫描。
- **按项目组织画布**：一个项目可以有多张画布，新建 / 打开 / 删除，全部落在项目文件夹里。

| 保存位置 | 新建项目 / 打开已有项目 |
| --- | --- |
| ![保存位置](docs/screenshots/workspace-picker.png) | ![新建项目](docs/screenshots/new-project-dialog.png) |

| 打开已有项目 | 导入的 Toonflow 画布 |
| --- | --- |
| ![打开项目](docs/screenshots/open-project-picker.png) | ![导入画布](docs/screenshots/imported-canvas.png) |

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
- **视频首帧参考**：把图片节点连接到视频生成节点左侧“首帧图”，图片会实际提交给 MiniMax H3，帮助稳定人物外观与场景；只使用文字连续性时，外观仍可能变化。
- **自动保存**：改动后 1.2s 防抖保存成项目 JSON 文件，顶栏显示「已保存 / 未保存 / 保存中」。

### 素材库

左边导航「素材库」是与项目解耦的全局素材库（默认在 `data/assets`），按整页浏览，逻辑对齐 Toonflow 的素材库：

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
- **复制而不是引用**：插入画布 / 替换节点时，素材会复制到 `<项目>/assets/<画布>/<节点>/`，节点引用项目内地址，所以之后在素材库里删除文件不会影响已有画布；删除画布时它的节点素材一并清理（与 Toonflow 一致）。早期直接引用 `/api/assets/read?path=…` 的画布仍然可用。

| 素材库（侧边栏） | 画布里的素材面板（多选） |
| --- | --- |
| ![素材库](docs/screenshots/asset-library-page.png) | ![画布素材面板](docs/screenshots/asset-library.png) |

保存节点产物时会弹出「保存到素材库」对话框，可改名与选目标文件夹：

![保存到素材库](docs/screenshots/asset-save.png)

### 其它

- **创作台**：一句话创建项目（描述作为项目名，并写进第一个文本节点）、最近项目、项目列表。
- **深链接**：`/?project=<id>&canvas=<id>` 可直接打开项目或画布，刷新不丢状态。
- **创作助手**：右侧浮动面板，走 `/api/agent/chat` 的 SSE 通道（当前是占位实现，未接规划模型）。

## 截图

| 创作台 | 节点菜单 |
| --- | --- |
| ![创作台](docs/screenshots/home.png) | ![节点菜单](docs/screenshots/node-menu.png) |

| 框选工具栏 | 打组 |
| --- | --- |
| ![框选](docs/screenshots/selection.png) | ![打组](docs/screenshots/group.png) |

## 快速开始

需要 [Bun](https://bun.sh) 1.4+。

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
bun run dev          # 前端 http://localhost:5174，API http://localhost:3100
```

生产模式（构建后由 API 直接托管前端）：

```bash
bun run build
bun run start        # http://localhost:3100
bun run typecheck    # tsc + vue-tsc
```

环境变量：

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `3100` | API 端口 |
| `H3_DATA_DIR` | `data` | 数据库、上传文件与初始保存位置的父目录 |
| `H3_BASE_URL` | `http://127.0.0.1:8188` | 本地 ComfyUI 地址；项目通过 `/prompt`、`/history` 与 `/view` 调用 MiniMax H3 |
| `H3_TIMEOUT_MS` | `1800000` | 服务端等待辅助方法的超时（毫秒）；画布每轮状态查询最长持续 30 分钟，可手动继续查询 |

本地 MiniMax H3：先启动带有 MiniMax H3 FL2VA、Qwen3VL 文本编码器、音频/视频 VAE 及配套 H3 节点的 ComfyUI（默认 `http://127.0.0.1:8188`），再启动本项目。打开画布添加「视频生成」节点，可提交 5/10/15 秒、24 fps 文生音视频任务；结果会自动回到节点中。`GET /api/model/health` 会检查 ComfyUI、工作流节点、模型清单和系统内存。此 HiFi 工作流建议 32 GB 系统内存；默认低于 27 GB 时生成接口会拒绝派发任务，以免 WSL 因内存耗尽退出。服务在线不代表生成资源已就绪。

32 GB Windows 主机可参考 [`docs/wslconfig.h3.ini`](docs/wslconfig.h3.ini)，为 WSL 分配 28 GB 内存上限和 32 GB 的 D 盘交换空间。复制到 `%UserProfile%\.wslconfig` 后需要运行 `wsl --shutdown` 才会生效；这是偏向推理性能的配置，生成期间应关闭其他高内存应用。默认生成前检查需要约 27 GB WSL RAM；较大的 swap 可以缓解内存提交失败，但速度会慢很多，也不保证这套 HiFi 工作流一定能完成。`H3_MIN_RAM_BYTES` 可用于调整检查下限。

## 目录结构

```
H3-Video/
├─ apps/server/
│  └─ src/
│     ├─ index.ts          # 建表、旧画布迁移、启动
│     ├─ serverApp.ts      # 项目目录 / 项目 / 画布 / 上传 / 素材库 / 静态托管
│     ├─ workspace.ts      # 目录浏览、项目元数据、画布文件读写
│     ├─ assets.ts         # 素材库：路径校验、目录树、读写/新建/改名/删除
│     └─ h3Client.ts       # ComfyUI H3 工作流、健康检查与视频输出
├─ apps/web/
│  └─ src/
│     ├─ pages/home/       # 创作台与项目列表（含左侧导航）
│     ├─ pages/assets/     # 素材库整页：目录栏 + 类型筛选 + 素材网格
│     ├─ pages/project/    # 项目内的画布列表
│     ├─ pages/workspace/  # 目录选择器、新建项目对话框、API
│     ├─ pages/canvas/
│     │  ├─ index.vue      # 画布：Vue Flow、菜单、保存、历史
│     │  ├─ nodeSpecs.ts   # 节点类型、端口、类型兼容
│     │  ├─ nodeSkeleton.vue
│     │  ├─ nodes/         # 文本/图片/视频/生成/分组节点
│     │  ├─ components/    # 工具栏、节点菜单、右键菜单、搜索、助手、素材面板
│     │  ├─ canvasModel.ts # 序列化
│     │  ├─ arrange.ts     # dagre 整理与选区排列
│     │  └─ useCanvasHistory.ts
│     ├─ lib/assetApi.ts   # 素材库客户端 API 与媒体类型判断（素材库页与画布共用）
│     └─ app.vue           # 首页 / 项目 / 画布切换与深链接
└─ docs/screenshots/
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

删除画布时会一并删除 `assets/<canvas-id>/`；从项目列表移除项目只删除索引，不会删除项目文件夹。撤销/删除单个节点不会物理删除素材，避免撤销后节点指向空文件（与 Toonflow 的保留策略一致）。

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

打开已有项目时会做一次导入：`canvases/*.json` 与项目根目录下的 `*.json`（Toonflow 的 `画布1.json`）只要带 `toonflowCanvas: true` 就会被登记为画布，文件名作为画布名；保存时写回原来的文件位置。外部节点的类型（如 `remote-videoGenerationNode`）会显示成只读的「外部节点」卡片，保存时仍保留原类型，方便之后回到 Toonflow 打开。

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
| `POST` | `/api/agent/chat` | SSE 对话（占位） |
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

## 与 Toonflow 的关系

对齐的部分：

- **项目目录 / 项目**：默认目录只决定新建项目的初始位置；项目 = 独立文件夹，可跨路径登记，显式导入后出现在最近项目列表；重命名不移动目录，从列表移除不删除文件。
- **新建或打开**：新建项目对话框同时提供「打开已有项目」，选中任意文件夹即可登记；项目里的画布以 JSON 文件保存，多画布并存。
- **节点外观**：标题栏 + 悬浮操作按钮 + 卡片主体 + 端口图标（悬浮/连接时显示）+ 右下缩放手柄。
- **交互模型**：双击打开节点菜单、端口拖出过滤菜单并自动连线、选区浮动工具栏、打组、整理画布、右键菜单、连线断开按钮。
- **素材库**：与 Toonflow 一致分成两处入口 —— 左侧导航里的整页素材库（目录栏 + 面包屑 + 类型筛选 + 网格 + 内联新建 + 上传），以及画布里的浮动素材面板（目录树 + 拖拽 / 多选插入 + 「保存到素材库」对话框）。服务端也按 Toonflow 的做法校验路径（符号链接、Windows 非法字符与保留名、`..` 穿越）、原子写入、目录锁、`sha256 revision` 乐观锁；插入画布会把素材复制到 `<项目>/assets/<画布>/<节点>/`，删除画布时清理。
- **视觉语言**：Element Plus 暗色变量、16px 网格、`simplebezier` 连线、选中态高亮。

未包含（后续可做）：

- 插件市场、`dockview` 多面板工作区、文档节点。
- 素材库剩余差距：Agent 侧 `assetOperator` 工具与 MCP 素材操作、多选「引用」（H3 只有单引用节点，已实现为多选插入）、按角色隐藏素材库、i18n 文案、音频/视频转码预览与封面提取、`@提及素材` 的分页搜索。
- Toonflow 的 `nodeScaffold` 节点运行时与远程插件节点。
- Agent 规划仍为占位；本地 MiniMax H3 视频生成通过 ComfyUI 执行。
