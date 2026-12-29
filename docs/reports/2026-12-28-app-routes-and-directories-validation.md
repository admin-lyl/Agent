# 路由与目录迁移验收

2026-12-28，分支 `refactor/app-routes-and-directories`
。实施方案见[实施计划](../plans/2026-12-28-app-routes-and-directories.md)
，地址、运行方式与目录职责见[架构规范](../architecture/app-routes-and-directories.md)。本轮交付工作区改动。

| 检查                                                        | 结果                                                                  |
|-------------------------------------------------------------|-----------------------------------------------------------------------|
| `bun run typecheck`                                         | 前后端通过                                                            |
| `bun run typecheck:desktop`                                 | 桌面通过                                                              |
| `bun run build`                                             | `build/web`、`build/server` 均构建成功                                |
| `bun test apps/server/test apps/web/test apps/desktop/test` | 540 通过，0 失败，65 个测试文件，3812 次断言                          |
| 桌面 main.ts bundle                                         | 336 个模块打包成功，保留 electrobun/main 为宿主依赖                   |
| 构建后 HTTP                                                 | 从独立临时工作目录启动 bundle，页面 history 回退、API 及 API 404 正常 |
| `routes-smoke.ts`                                           | 7 组通过，无浏览器异常                                                |
| `canvas-entry-smoke.ts`                                     | 5 组通过                                                              |
| `project-files-smoke.ts`                                    | 5 组通过，无浏览器异常                                                |
| `video-frames-smoke.ts`                                     | 13 组通过                                                             |
| `project-covers-smoke.ts`                                   | 5 组通过，无浏览器异常                                                |
| 文档与 HTML 资源相对链接                                    | 0 个失效链接                                                          |
| 启动与部署脚本                                              | PowerShell 解析及 Node 语法检查通过                                   |

路由专项覆盖创作台、项目、素材库的独立地址及草稿保留，画布直达和旧链接转换，浏览器前进后退，页面刷新，桌面标识，保存失败阻止离开，画布加载失败后返回，无效项目与无草稿恢复，404
与末尾斜杠规范化，分镜编辑刷新恢复，播放器切换与历史同步，以及删除当前画布后的正常跳转。

分镜草稿补充了编辑状态保存，桌面持久化测试验证重启后恢复。播放器由当前路由加载结果决定显示项目，避免地址与实际播放内容错位。画布加载失败时不写回空文档；删除成功后不再保存已经删除的画布。

浏览器检查均使用隔离项目与测试数据。路由截图覆盖 1440、1024、768、390 像素宽度；截图与详细 JSON 结果在根目录 `.cache` 下的
`routes-validation`、`canvas-entry-validation`、`project-files-validation`、`video-frames-validation`、
`project-covers-validation`。

桌面入口本轮完成类型、bundle、会话认证和持久化回归；未重新生成安装包或执行安装器。前端主包仍有 Vite
体积提示，运行与构建均成功。本轮未调用真实模型进行生成。

最终全量测试耗时 202.03 秒，日志为 `.cache/refactor-tests-final.log`。路由、画布入口、项目文件、审片与封面专项合计 35
组场景通过。协作代理工具不可用，因此最终代码审查由当前会话按计划中的 Review Focus 自审完成。
