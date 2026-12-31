# 页面地址与目录规范

应用使用 Vue Router 的 HTML5 history；页面入口统一在 `/app`，接口保留 `/api`。页面切换先保存画布、项目文本、分镜草稿与审片意见，保存失败时保留当前页面。创作台与全局任务管理常驻，切换页面不会取消后台制作。

| 页面 | 地址 |
| --- | --- |
| 创作台 | `/app/home` |
| 项目列表 | `/app/project` |
| 全局素材库 | `/app/assets` |
| 分镜确认 | `/app/storyboard` |
| 项目入口 | `/app/project/:projectId`，选择项目画布后规范为画布地址 |
| 项目画布 | `/app/project/:projectId/canvas/:canvasId` |
| 成片播放器 | `/app/project/:projectId/player` |

`/` 与 `/app` 默认进入创作台。旧 `/?project=…&canvas=…`、`?drama=…` 和 `?view=player` 链接自动转换；`?section=projects`、`?section=assets` 分别进入对应页面。末尾斜杠自动移除。无效地址提供返回入口，无效项目或没有草稿的分镜地址返回创作台。桌面环境在导航与重定向后保留 `desktop=1`，会话认证仍由桌面宿主处理。

开发运行 `bun run dev`，前端默认 `http://localhost:5174/app/home`，API 默认 `http://localhost:3100/api`。设置 `H3_WEB_PORT` 可调整开发前端端口，设置 `PORT` 可调整 API 端口；Vite 开发代理与 `scripts/dev/start.ps1` 使用这两个环境变量。Windows 一键入口仍为根目录的 `一键启动.cmd`。

生产运行 `bun run build`、`bun run start`，由同一服务提供 `build/web` 和 `/api`，默认访问 `http://localhost:3100/app/home`。后端 bundle 在 `build/server/index.js`，资源与默认数据目录按应用根目录定位，与启动时的工作目录无关。单独部署前端时，反向代理须将页面请求回退到 `index.html`；API 与媒体路径应正常返回接口响应和 HTTP 错误。桌面端继续使用动态回环端口和安装包中的 `views/mainview`。

- `apps/web/src`：`router` 管理路由，`layouts` 管理布局，`pages` 按页面分类，`components` 按公共用途分类，`api` 放接口客户端，`stores` 放跨页面状态，`styles` 放全局及布局样式。
- `apps/server/src`：`modules` 放业务实现，`routes` 按顺序装配 HTTP 接口，`infrastructure` 管理数据库、运行路径、请求活动和 UI 状态。`runtime.ts` 供网页和桌面共用，`index.ts` 是网页 CLI。
- Agent HTTP 独立在 `routes/agent.ts`，由 `serverApp.ts` 在 UI／附件与 JSON 中间件之后装配。系统指令／循环预算分别归 `modules/agent/runtime/prompt.ts`、`policy.ts`；分镜 Schema、规划与本地 Qwen 接入归 `modules/storyboard`，不再从 applicationContext 导入分镜业务。画布／助手通过 `api/agent.ts` 的具名方法访问 Agent。
- `packages/shared/src`：共享类型与纯逻辑，经 `@h3-video/shared/...` 引用。
- `scripts/dev`、`scripts/deploy`：开发辅助和部署辅助；桌面专属脚本留在 `apps/desktop/scripts`。
- `docs/architecture`、`docs/features`、`docs/plans`、`docs/reports`：架构规范、功能说明、方案、汇报与验收。截图和测试素材保持各自独立目录。
- `apps/web/public/brand`：品牌源文件；现有网页与桌面仍共用 `apps/web/public/brand.png`。
- `data`、`build`、`.cache`：用户运行数据、构建产物、工具缓存。用户工程、模型与素材目录沿用已有位置。

验证入口：`bun run typecheck`、`bun run typecheck:desktop`、`bun test apps/server/test apps/web/test apps/desktop/test`；构建后运行 `bun apps/web/test/routes-smoke.ts` 检查实际页面导航与保存。
