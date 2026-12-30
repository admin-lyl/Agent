# 第三批：画布资产绑定与生成输入服务

状态：实现和验收完成。基线提交 `0196b02`，沿用分支 `refactor/app-routes-and-directories`。承接 2B 的下一步，本批未提交或发布。

## 任务与边界

1. 提取 `modules/canvas/assetBindings.ts`：绑定校验、同镜头归一、引用版本和资产快照；绑定写操作仍由 Agent 应用层校验运行权限并通过 canvasService／effect 提交。
2. 提取 `modules/canvas/generationInputs.ts`：共享任务输入／签名纯计算、画布媒体解析、首尾帧与已采用输出校验、普通节点过期投影。媒体字节冻结留在 modelMedia。
3. 在 applicationContext 直接装配共享 stateStore 和画布输入服务。stateStore 提供画布资产的窄读取接口；modelMedia／production 直接依赖新服务，移除 agentProjects 反向回调。Agent 复用同一服务与纯计算规则。
4. 复用现有资产、媒体、production、Agent、统一助手与保存回归；增加服务脱离 Agent 管理器的契约测试。完成类型检查、构建、全量回归与浏览器 smoke，记录实际证据及下一步。

## 执行记录

- 基线：canvasAssets／modelMedia／production 共 57 项通过，0 失败；`.cache/architecture-step3-baseline.log`。
- Ruling: 绑定快照依赖 taskCurrent，后者依赖 taskInput／taskMatches。将这一组纯计算一起提取，避免共享服务继续回调 Agent 管理器；保留原签名算法、属性顺序、Prompt 和参考图去重行为。
- Ruling: stateStore 在组合根创建并注入管理器，设置 Schema 提取为独立模块并保留原导出，避免为读取资产创建另一套状态存储或通过管理器取得状态。
- 并行代理接口返回 `unsupported call`；本批实施者自审，不计作独立评审。

## 已完成的职责与依赖

| 模块 | 职责 |
| --- | --- |
| `modules/canvas/assetBindings.ts` | 绑定 Schema、同镜头绑定应用／归一、资产存在性校验、引用去重／版本与绑定快照 |
| `modules/canvas/generationInputs.ts` | createCanvasGenerationInputs；图片输入组合、首尾帧来源及采纳版本校验、普通节点和成片的过期投影 |
| `modules/canvas/taskInputs.ts` | selectedTask、assetReference、taskInput、taskMatches、taskCurrent；复用原任务签名、参考顺序、审查和时长复用规则，避免为绑定校验复制一套算法 |
| `modules/agent/stateStore.ts` | 新增 readCanvasAssets，只返回 project／canvas、settings、references、artifacts、tasks 和 selections；选择停放画布不激活它，不创建助手状态，现有 legacy 读取升级语义保留 |
| `modules/agent/settings.ts` | 设置 Schema 与旧状态默认值规范化，原 agentProject 导出保留；组合根和 UI 存储不再为此导入管理器 |
| `modules/models/modelStore.ts` | canvasJobIds 查询，替代管理器中直接查询 model_jobs；保留项目／画布／节点筛选及 rowid 倒序，匹配后停止继续读取 |
| `infrastructure/applicationContext.ts` | 在媒体／production／Agent 之前创建同一个 stateStore 和输入服务，向各消费者显式注入 |

当前依赖为 `modelMedia／production → canvasInputs → stateStore 的窄读取接口／modelStore 查询`。Agent 依赖同一 canvasInputs 和 taskInputs，管理器已移除 resolveCanvasMedia／validateCanvasVideo 的实现与导出；正式装配不再通过 agentProjects 回调解析输入。新画布模块不导入服务端 Agent 管理器、运行时或投影器，只复用 shared 中既有领域类型与规则。

bindCanvasAssets 的应用流程仍在管理器中：核对 Agent revision、运行／worker、目标画布，调用绑定函数变换文档，再经 canvasService 和 Agent effect 提交。媒体参考文件冻结、历史任务继续与收费派发规则仍由 modelMedia 负责；本批没有改变 HTTP API、持久格式、Prompt 或供应商请求协议。

## 验收证据

| 检查 | 结果 | 日志 |
| --- | --- | --- |
| 新共享服务契约 RED→GREEN | 模块未提取时失败；完成后通过。覆盖无管理器解析、未初始化不建状态、停放画布读取、缺失引用拒绝及读取不修改当前画布 | `.cache/architecture-step3-red.log`、`.cache/architecture-step3-contract.log` |
| 跨模块定向回归 | 125 通过、0 失败，8 文件、1116 次断言 | `.cache/architecture-step3-integration.log` |
| 最终资产／媒体／production／新服务定向 | 58 通过、0 失败 | `.cache/architecture-step3-final-targeted.log` |
| 全量测试 | **569 通过、0 失败，74 文件、3952 次断言**；`bun test apps/server/test apps/web/test apps/desktop/test --timeout 30000` | `.cache/architecture-step3-full-tests.log` |
| Web／Server 类型检查 | 通过；`bun run typecheck` | `.cache/architecture-step3-final-typecheck.log` |
| Desktop 类型检查 | 通过；`bun run typecheck:desktop` | `.cache/architecture-step3-final-desktop-typecheck.log` |
| Web／Server 构建 | 通过；仍有 Vite 大包提示 | `.cache/architecture-step3-final-build.log` |
| 提取等价核对 | 任务输入／匹配／过期、selectedTask、资产快照／归一、首尾帧校验／投影和设置 Schema 共 10 项，去类型及 hash 别名后函数正文一致 | `.cache/verify-step3-equivalence.ts`、`.cache/architecture-step3-final-equivalence.log` |
| 路由浏览器 smoke | 7 项通过 | `.cache/architecture-step3-routes-smoke.log` |
| 统一助手浏览器 smoke | 8 项通过，无浏览器异常 | `.cache/architecture-step3-assistant-smoke.log` |
| 普通画布资产浏览器 smoke | 重跑 10 项通过，无浏览器异常 | `.cache/architecture-step3-assets-smoke-recheck.log` |

普通画布资产 smoke 首次在最后的节点尺寸保存出现 409；同代码重跑 10 项通过。隔离基线对照运行在最后刷新遇构建目录路径 404，没有形成相同失败证据，因此不能据此宣称首轮冲突已定位或修复。本批未调整前端保存逻辑；保存版本冲突、草稿与竞争回归仍通过，保留首轮日志 `.cache/architecture-step3-assets-smoke.log` 供后续排查偶发保存冲突。

## 自审与剩余边界

- 自审检查了组合根初始化顺序、单一 stateStore、停放画布与共享引用、旧设置默认值、历史 job 查询顺序、任务签名及锁定／过期判断，未发现本批提取的阻断问题。协作代理接口不可用，本记录不算独立评审。
- 新模块仍复用 shared 的 Agent 领域类型，CanvasGraph 沿用原节点 data 的宽松类型；本批不引入全新的资产事实存储或节点协议。
- 底层 modelMedia／production 构造器的输入服务仍可选，供无画布的测试／独立调用使用；正式 applicationContext 始终注入。同样保留 2B 中 canvasService 的低层兼容分支。
- stateStore 的旧状态读取可能执行原有迁移；窄读取不会激活画布或新建助手，不意味着历史状态永不升级。
- 跨存储受控导入、Unix 锁实测、预览版发布、Vite 分包和独立恢复 UI 仍按 2B 限制处理。未调用收费模型，未打包 EXE，未提交或发布。

## 后续进度：模型适配器已提取

以下事项已在 [第四批](2026-12-29-architecture-step4.md) 完成。当前全量 571 项通过；下一步拆前端画布 composable，继续保留保存版本冲突、历史任务与媒体恢复边界。

1. 盘点 modelMedia 中 ComfyUI、SiliconFlow、OpenAI Images 和自定义图片协议的请求／查询／取消／响应解析，区分供应商逻辑与公共任务生命周期。
2. 先抽共享适配器类型，再逐个迁出供应商实现；modelMedia 继续拥有 requestId 幂等、输入快照、冻结文件、派发权限、未知提交和结果持久化，适配器不直接写画布或 Agent 状态。
3. 复用 modelRequest、modelMedia、cloudVideoReference、任务控制和图片批次恢复测试，核对请求方法与正文、重试边界、错误脱敏和历史任务不重发；保持当前 API 与供应商协议。
4. 模型边界稳定后再拆前端画布 composable（保存／草稿、助手刷新、production 同步），单独调查上述浏览器 smoke 的偶发保存冲突，避免把前后端多项行为改动混在同批。

第五批已提取上述前端 composable，记录见 [第五批](2026-12-29-architecture-step5.md)。普通资产连续三轮未重现首轮 409；额外重做后台竞争单独记录并作为下一批，不以成功重跑宣称已修复。
