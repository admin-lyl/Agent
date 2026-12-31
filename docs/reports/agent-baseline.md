# Toonflow 风格 Agent 改造前基线

记录日期：2026-12-21。源码基线时间：2026-12-21 01:56:38 UTC。

本轮完成工作区盘点、可恢复源码快照、现有检查与测试、结果归档。未实现 Agent 升级，未修改应用源码、现有测试或依赖，未提交、暂存或重置已有改动。

结论：在普通临时目录下，相关类型检查、构建、62 项测试及三组浏览器验证全部通过，可以作为后续改造的比较基线。本次另确认了一个现有的路径兼容限制：项目位于
`.cache` 等点号目录内时，成片文件接口可能返回 404。该限制已记录，未在本轮修复。

## 1. 源码与恢复依据

| 项目             | 基线                                                               |
|------------------|--------------------------------------------------------------------|
| 工作区           | `D:\Project\H3-Video`                                              |
| 分支             | `master`                                                           |
| HEAD             | `3bf25f772e26bcef0f80027017292008a14dafe6`                         |
| 原有未提交修改   | 21 个已跟踪文件                                                    |
| 原有新增文件     | 12 个，按文件展开统计，包含 Agent 源码、界面、测试、文档与共享类型 |
| 源码快照         | 283 个 Git 可见文件，共 4,910,522 字节                             |
| 完成时校验       | 原有 283 个文件与快照 SHA-256 均符合初始清单；原有 Git 状态保留    |
| 本轮新增可见文件 | 本报告 `docs/agent-baseline.md`                                    |

完整基线目录：

`D:\Project\H3-Video\.cache\preAgentBaseline\20261221T015638Z`

- [source 快照](../../.cache/preAgentBaseline/20261221T015638Z/source)：包含工作区当时的修改和新增文件，是恢复本次基线的主要依据。
- [manifest.json](../../.cache/preAgentBaseline/20261221T015638Z/manifest.json)：逐文件字节数与 SHA-256。
- [原始 Git 状态](../../.cache/preAgentBaseline/20261221T015638Z/status.txt)、`trackedChanges.patch`、
  `stagedChanges.patch`：保存当时的差异，暂存补丁为空。
- `headSource.zip`：HEAD 源码归档；不包含未提交修改，不能单独代表本次工作区基线。
- [校验结果](../../.cache/preAgentBaseline/20261221T015638Z/results/sourceIntegrity.json)：工作区、快照与状态比较。
- `logs/`、`results/`、`validation/`：本轮日志、退出状态与按次归档的浏览器产物。
- `priorValidation/`：检查前已有的验证产物，保留作历史资料。

恢复时，先另外保存恢复当时的工作区，再把 `source/` 复制到单独的恢复目录，与清单核对后逐项恢复。不要只回到
HEAD，也不要把补丁重复应用到已包含改动的快照上。快照只覆盖 Git 可见源码，不是运行数据、数据库、密钥、依赖或 Git 历史的完整备份。

基线位于被 Git 忽略的 `.cache` 中；后续清理缓存时须保留此目录，或先复制到独立备份位置。本轮没有执行恢复操作。

## 2. 验证环境与结果

环境：Windows / PowerShell；Bun 1.4.5、Node v26.14.0、Git 2.56.1.windows.2。已安装依赖：Vue 3.5.47、Vite 6.4.6、vue-tsc
2.2.12、TypeScript 5.9.3、Electrobun 2.0.7。使用项目缓存中的 FFmpeg / FFprobe 9.1，没有安装依赖或下载运行环境。

| 检查                        | 最终结果                    | 证据 / 范围                                  |
|-----------------------------|-----------------------------|----------------------------------------------|
| `bun run typecheck`         | 通过                        | Web 与 Server 类型检查                       |
| `bun run typecheck:desktop` | 通过                        | 桌面类型检查；脚本准备的文件位于忽略目录     |
| `bun run build`             | 通过，有体积警告            | Web 与 Server 构建                           |
| 6 个相关测试文件            | 62 通过，0 失败，452 次断言 | `logs/relatedTestsPlainTemp.log`             |
| 画布入口浏览器验证          | 5 项通过，无浏览器错误      | `validation/canvasEntrySmoke/result.json`    |
| 附件浏览器验证              | 11 项通过，无浏览器错误     | `validation/attachmentsSmoke/result.json`    |
| Agent 浏览器与合成验证      | 5 项通过，无浏览器错误      | `validation/agentSmokePlainTemp/report.json` |

相关测试命令：

```powershell
bun test apps/server/test/agentProject.test.ts apps/server/test/creationAttachments.test.ts apps/server/test/modelRequest.test.ts apps/server/test/storyboardApi.test.ts apps/server/test/production.test.ts apps/web/test/uiStorage.test.ts
```

浏览器验证命令：

```powershell
bun apps/web/test/canvas-entry-smoke.ts
bun apps/web/test/creation-attachments-smoke.ts
bun apps/web/test/agent-project-smoke.ts 'C:\Users\cyr05\Desktop\广告03_通勤背包_产品与装包展示'
```

实际执行通过基线目录中的 `runCheck.mjs` 包装，使用真实 Bun 可执行文件、隔离数据与本地模型模拟服务。每次的完整命令、临时目录、开始/结束时间和退出码见
`results/*.json`。测试回退服务地址设为本机关闭端口，防止意外访问真实模型；测试夹具使用自己的本地服务。

该包装器现默认在系统临时目录下创建独立目录。复跑示例（检查名称必须换成未使用的名称，避免覆盖日志）：

```powershell
node .cache/preAgentBaseline/20261221T015638Z/runCheck.mjs agentRecheck test apps/server/test/agentProject.test.ts
```

本次覆盖的行为包括：请求幂等、刷新/重启恢复、暂停与续作、局部修改与锁定、引用传递、历史版本复用、文本超时与 DNS
处理、已提交媒体请求不自动重发、普通分镜接口、附件持久化与图片/视频引用，以及空白画布入口。

Agent 案例使用桌面已有的 7 份附件，只读原始案例文件。流程生成 7 项资产定义、12 个镜头，提交 17 次模拟图片任务和 12
次模拟视频任务，保持一张制作画布。真实 FFmpeg 输出尺寸为 768×1366、24fps，FFprobe 测得时长 60.021333
秒，字幕检查通过；随后普通视频入口仍进入原分镜规划页面。

## 3. 首次失败与确认结果

首次将测试临时目录设在本项目 `.cache/preAgentBaseline/.../temp/` 中时：

1. 相关测试为 61 通过、1 失败。`agentProject.test.ts` 的自动合成用例中，制作状态已为 `done`，读取 `film.outputUrl` 得到 404。
2. Agent 浏览器检查在下载成片后报 `moov atom not found`。下载文件仅 46 字节，内容是
   `{"code":404,"data":null,"message":"Not Found"}`，不是 MP4。

代码位置：[成片文件接口](../../apps/server/src/serverApp.ts#L1121) 调用 `res.sendFile(absolutePath)`
，没有显式配置点号目录读取。最小只读服务探针验证了同一内容在不同路径下的响应：

| 文件路径 / 探针选项                           | HTTP 状态 |
|-----------------------------------------------|-----------|
| `.cache` 内，默认 `sendFile`                  | 404       |
| 普通系统临时目录，默认 `sendFile`             | 200       |
| `.cache` 内，探针显式设置 `dotfiles: 'allow'` | 200       |

证据见 [pathProbe.json](../../.cache/preAgentBaseline/20261221T015638Z/results/pathProbe.json)
。随后只调整验证包装器的临时路径，未修改应用或测试源码，原 6 个测试文件全部通过，Agent 浏览器检查也全部通过。

因此，本次失败由验证时选择的点号目录触发，不能据此判断合成逻辑已损坏；同时它揭示了现有文件接口的路径兼容限制。普通目录下的成功不能代表该限制已修复。若产品要求支持把工程放在点号目录内，应另行处理文件接口并验证其边界；当前可按普通目录完成改造阶段验证。

首次失败的日志与产物也已保留。验证脚本不会清除历史成功/失败文件，本轮归档依据各次执行时间筛选产物，并在
`artifact-index.json` 中列出排除的旧文件，避免把旧报告当成本轮结果。

## 4. 其他现有事项与验证边界

- 构建提示前端 JS 块超过 500 kB：当前为 1,816.41 kB，gzip 587.67 kB；CSS 为 534.08 kB。这是体积警告，构建退出码为 0，本轮不做打包优化。
- 模型响应与运动视频素材由测试夹具提供。浏览器、附件读取、项目持久化、媒体处理真实执行，但不代表真实供应商可用性、人物一致性、装包动作、配音或广告成片质量已验收。
- 没有运行全仓所有测试、桌面安装包打包/安装、GPU 验证或真实付费模型调用。桌面类型检查通过不等同于安装包验收。

## 5. 对后续 Agent 方案的约束

本次结果支持继续原有改造方向，不需要推翻普通图片/视频流程。当前实现与目标能力仍须明确区分：

| 当前实现                                                                                     | 后续实施要处理的事项                                                                                     |
|----------------------------------------------------------------------------------------------|----------------------------------------------------------------------------------------------------------|
| `agentProject.ts` 的 `plan()` 返回整份结构化规划，`pipeline()` 固定执行资产→分镜图→视频→合成 | 增加 Skill 加载、受控工具注册/执行、Agent 循环和阶段记录；不能只复制提示词就认为已经完成 Toonflow 式流程 |
| 首页支持只有附件的 Agent 创建，后续对话前后端都要求非空文字                                  | 明确统一“一句话或附件”的后续对话行为                                                                     |
| 选择的参考资料写入消息，但规划上下文未单独表达本轮选中项；视觉输入取前 10 张原始图片         | 明确本轮引用选择、上下文与视觉输入的对应关系                                                             |
| Agent 状态投影到画布，`mergeCanvas()` 会重建受管节点                                         | 将删除语义、状态持久化与画布同步一起设计，不能只改界面删除                                               |
| 图片、视频和成片使用现有共享服务                                                             | 新 Agent 经适配层复用这些服务，继续验证普通图片/视频与分镜路径                                           |

实施边界保持不变：只升级 Agent 模式；MCP 和插件暂不接入；白模/TrumanMap 放在后续阶段，通过预留工具与产物接口接入。本轮没有复制
Toonflow 代码，也没有开始上述改造。

下一阶段可以在这份源码基线之上按原方案推进。验收时应与这里记录的结果比较，把新出现的回归、已知路径限制和尚未实现的目标能力分别记录。
