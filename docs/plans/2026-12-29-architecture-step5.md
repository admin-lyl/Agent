# 第五批：画布前端 composable 边界

状态：职责提取和计划内验收完成；另行重做 smoke 的后台结果竞争仍保留为下一批问题。基线提交 `259b390`，分支 `refactor/app-routes-and-directories`；沿用当前 API 和 2B 画布命令／文档修订协议，保留工作区，不自动提交或发布。

## 范围与任务

1. 新建 `useCanvasPersistence.ts`，将命令去重、版本、草稿、原命令重试、定时保存和退出 flush 组合成显式依赖接口；每次写继续携带 commandId、expectedDocumentRevision，脱敏诊断放在 smoke harness；现有 Save Queue 不能改变同 ID 同快照重试语义。
2. 新建 `useAgentCanvasSync.ts`，封装助手初始化、轮询读取、请求并发合并、刷新代次、卸载废弃和仅在画布干净时替换文档；用户编辑／拖动时不由轮询覆盖画布。Agent 业务操作仍调用既有 API。
3. 新建 `useProductionCanvasSync.ts`，封装生产／重做／节点控制轮询，应用时间水位、事件监听和卸载清理；继续使用既有 merge helpers。
4. 提取第一步普通资产浏览器 smoke 的页面请求／服务回执诊断，不记录文档正文、Prompt 或资产图片。连续复现时用 canvasId／commandId／预期修订／当前收到修订／HTTP 状态／错误码／快照指纹定位；若不再出现则记录复查结果，不宣称已修复。
5. 单元契约 RED→GREEN，复用 canvasSave、agentActivity、canvasProduction、routes smoke、unified assistant smoke、ordinary canvas assets smoke；执行全量测试、Web／Server 与 Desktop 类型检查及构建。

## 预检和裁定

- 基线：canvasSave、agentActivity、canvasProduction 共 14 项通过，0 失败；`.cache/architecture-step5-baseline.log`。
- 画布保存使用单个受队列保护的 expected revision。适配器提取后最初的 smoke 曾在“压缩节点→撤销／重做→刷新”期间收到一次 409，第二次重跑通过；隔离基线只能定位到最后 reload 的 404，前一次冲突未能在基线重现，不能归因于上一步共享输入服务。
- Ruling: composable 以读写函数、Ref 和 API client 注入，不让 composable 拥有全局 project/canvas 单例。这样便于多个 canvas instance 的测试；代价是根组件保留少量依赖组装代码。
- Ruling: diagnostics 仅记录请求身份、修订、状态／错误码和快照 hash，不记录画布内容或用户 Prompt。若 hash 额外成本或版本信息影响日常日志则将可见输出限定为冲突和失败事件，保留使用者可操作性。
- 并行代理接口返回 `unsupported call`，自审不当作独立代理评审。

## 实际边界与行为

- `useCanvasPersistence` 拥有 revision、immutable command、保存状态、1200ms debounce、草稿与显式载入最新；继续复用 `createSaveQueue`。响应丢失时先使用原 commandId／snapshot／expectedDocumentRevision 重试，成功后才排后续编辑；没有强制覆盖或自动抬高版本。
- `useAgentCanvasSync` 拥有 Agent 状态、初始化、刷新代次与 pending 串行、1500ms 轮询及卸载清理。画布页仅组装 canApply、快照 token 和应用文档回调；选择、布局、history 与 VueFlow 留在页面。
- `useProductionCanvasSync` 拥有 production／rework／controlled 三来源读取、3000ms 轮询、视频重做事件、watermark、action 后刷新和卸载废弃；复用既有 merge helpers，单个来源失败不阻断其余成功来源。
- `index.vue` 减少 162 行；API 与 2B 文档／命令协议不变。
- 两项有测试证明的 Agent 竞态保护：先读 Agent 再读 canvas，避免 Agent GET 发布投影前就取到旧修订；请求起点与结束点的 revision＋snapshot token 必须相同才应用文档，防止请求期间已完成的人工保存被旧响应回滚。恢复旧 Promise.all 并移除 token 的验证运行出现 2 项预期失败，恢复后通过。
- 卸载后初始化的请求、载入最新后再次读取草稿造成的新编辑 baseline 丢失，分别通过 RED→GREEN 修正。后者复用刚成功写入的草稿，不在恢复页面交互后等待第二次 storage.get。
- Ruling: 日常保存协议与产品日志不增字段；请求身份、修订、错误码、指纹及 DB 回执只在隔离浏览器 smoke 采集。代价是日常用户环境仍需显式开启类似诊断才能追查偶发冲突。

## 验收结果

| 检查 | 结果 | 证据 |
|------|------|------|
| 新 composable 契约 | 9 项通过，36 断言 | `apps/web/test/canvasSyncComposables.test.ts` |
| 保存／Agent／production 定向回归 | 23 项通过，100 断言 | `.cache/architecture-step5-contract-final.log` |
| 全量回归 | 580 项通过，0 失败，4016 断言，76 文件 | `.cache/architecture-step5-full.log` |
| Web／Server 类型检查 | 通过 | `.cache/architecture-step5-typecheck-final.log` |
| Desktop 类型检查 | 通过 | `.cache/architecture-step5-desktop.log` |
| Web／Server 构建 | 通过；仍有既有 Vite 大包提示 | `.cache/architecture-step5-build-final.log` |
| 路由 smoke | 7 项通过 | `.cache/architecture-step5-routes.log` |
| 统一助手 smoke | 8 项通过，无浏览器异常 | `.cache/architecture-step5-assistant.log` |
| 普通资产 smoke | 连续 3 轮各 10 项通过，无浏览器异常 | `.cache/architecture-step5-assets-{1,2,3}.log` 与各自 diagnostics JSON |
| 任务控制 smoke | 6 场景通过，含续跑结果同步到当前画布 | `.cache/architecture-step5-task-controls.log` |
| 重做 smoke（额外调查） | 初次及诊断运行出现 409；最终构建重跑 5 场景通过 | `.cache/architecture-step5-reworks-diagnostic.log`、`.cache/architecture-step5-reworks-current-final.log` |

## 保存冲突调查结论

普通资产 smoke 提取前带诊断运行 10 项通过，32 次页面 PUT 无 409；提取后 3 轮分别 26／28／29 次页面 PUT 均成功，修订按回执推进。期间存在后台命令，所以相邻页面 PUT 的 expected revision 可以有间隔。保留所有轮次请求指纹与数据库命令，记录不含 Prompt、文档正文或媒体字节。未重现第三批首次“压缩节点→撤销／重做→刷新”冲突，不能宣称已修复，也没有证据把它和第四批图片 smoke 等同。

额外重做 smoke 在后台结果发布后、人工切换新版本／准备重做时复现 `CANVAS_REVISION_CONFLICT`：页面提交 expectedRevision=3，DB 已由另一条命令推进到 4；同一个 commandId／snapshotHash／预期修订被原样重试，草稿保留。HEAD 对照以 Vite load hook 直接加载 `git show HEAD:apps/web/src/pages/canvas/index.vue`，也出现 expectedRevision=2、DB 已到 3 的冲突。证据是 `.cache/architecture-step5-reworks-head-load-diagnostics.json`。早先 resolve hook 对照在 UI 选择检查失败，不能作为冲突结论依据。最终构建重跑重做 smoke 5 项通过且没有 409，只说明该轮成功，不证明这个竞态已消除；最初几轮使用的构建早于 latest-load storage 修正，而该修正不涉及后台版本合并。

两种冲突场景仍分开记录：已经有重做竞争的具体证据，普通资产首轮冲突仍未定位。为了保留人工选片与 2B 的幂等／CAS 约束，本批不做盲目换 commandId、抬 expected revision 或自动覆盖。

## 自审与下一步

协作代理仍返回 `unsupported call`，执行了独立于实现步骤的实施者自审，不能视作第二位评审。已核对组合根初始化、请求代次、dirty／saving／dragging guard、丢响应的原命令重试、卸载 timer／listener 清理及既有 merge helper 调用。未发现本次职责提取的额外阻断项；重做竞争按下述专批跟进。保留单键 draft 格式、项目文件 flush、选择／布局与 history 行为。未提交、推送、发布或调用收费模型。

下一步先做“后台结果与人工编辑竞争”的独立小批，随后回到 P1B Tools／Skills／引擎包装：

1. 从重做诊断固化确定性用例：后台发布发生于 canvas read 与本地 save 之间；覆盖重做、controlled task 与 Agent 投影，并分别保留普通资产 compact／undo／redo 路径。
2. 明确共同 baseline、服务端 revision 与本地可编辑字段的边界；仅对可证明无冲突的结果字段做受控合并，人工选片、Prompt、引用、顺序和布局冲突必须可见并保留草稿。
3. 在确定新命令前先核对原 commandId 是否 applied／unknown；禁止通过盲目加版本或换 ID 绕过 2B。验证断网、丢回执、晚响应和多页面写竞争。
4. 原始失败用例、上述浏览器入口、全量与类型／构建检查形成同批证据后，再继续拆 UI 或实施 P1B；不把这次重复运行成功当作该专批的完成依据。

## 后续进度：第六批已实施

上述后台结果／人工编辑竞争已在 [第六批记录](2026-12-29-architecture-step6.md) 固化确定性交错用例，并实施受限来源、逐修订结果字段检查的三方合并、原命令回执重放和前端晚回执对齐。另修复 GET 投影正文与文档修订不一致；同字段、输入／结构、跨页面、历史缺失仍保留 409 与草稿。普通资产原始 409 仍未复现；一轮 smoke 发生尺寸撤销断言超时且保存全为 200，复查通过，单独作为下一项确定性复现任务。
