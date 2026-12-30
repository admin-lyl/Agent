# 第六批：后台结果与人工画布编辑竞争

状态：已完成；最终全量复核 611 pass、0 fail。实施时承接第五批未提交工作区，分支 `refactor/app-routes-and-directories`，基线 HEAD `259b390`，后由用户提交为 `cd674bb`。保留 `.idea/H3-Video.iml` 等用户改动；本批未自动提交、推送或发布。

## Task 1：确定性复现和合并边界

真实 canvasStore／canvasService 测试复现 read 后后台 publish、再人工保存的 409。以服务端可信 baseline、当前文档与原人工快照三方核对；仅后台结果字段变化可自动合并。原始普通资产 compact／undo／redo 冲突仍单独跟踪，不与重做竞态等同。

Expected: 测试先因现有直接拒绝而失败，再通过；同字段、人工选片、结构、输入、布局冲突仍 409。

## Task 2：协议、历史和回执

在 canvasStore 记录命令来源和有限历史快照；只有连续已应用且受信后台来源的中间提交可参与合并。先 replay 原 commandId，未知／中止／其他页面保存仍沿 2B 拒绝。服务端以当前 revision CAS 提交合并结果，但指纹始终绑定原 commandId／输入快照／预期修订。回执包含实际保存文档供前端对齐，丢响应仍重试原请求。

Expected: 跨页面写、快照缺失／过期／超限、prepared／unknown、重启、晚回执和内容复用回归通过。

## Task 3：前端对齐

队列只把服务端实际确认的文档作为 baseline；将后台结果应用到最新本地快照时保留请求期间的人工编辑。结果回执不能把新编辑标成已保存，不能因旧响应回滚人工编辑。原 API 路径和必需请求字段保持兼容；保存草稿和显式冲突继续可用。

Expected: 延迟响应、连续编辑、原命令重试、后台历史／selection 与最新本地修改契约通过。

## Task 4：集成验证与记录

扩展真实重做、controlled task、Agent／production 投影回归；重做 smoke 固定一个后台发布与人工保存的交错窗口。普通资产 smoke 保留 compact／undo／redo／reload。运行全量测试、Web／Server 与 Desktop 类型检查、构建和路由／助手／任务控制 smoke。写清原始 409 是否复现、已解决范围、剩余边界和下一步。

## 记录与裁定

- 基线：22 项通过，87 断言，`.cache/architecture-step6-baseline.log`。
- 首个服务端 RED：旧版本直接抛 `CANVAS_REVISION_CONFLICT`；`.cache/architecture-step6-server-merge-red.log`。
- Ruling: 在后端核对来源、可信 baseline 与原回执，不在前端改原命令内容／抬预期版本。代价是要持久有限的历史快照，历史缺失时保守冲突。
- 临时前端试验已撤回，最终实现不使用该方案；不把试验测试记为验收证据。
- 协作代理接口 `unsupported call`；完成时执行实施者自审，不能宣称独立评审。

## 实现边界

- `canvasStore` 为每个画布保留最近 32 个修订、单份不超过 2 MiB 的可信 baseline；命令新增 source。来源缺失／unknown、快照超限／过期／缺失、中间链不连续时继续严格冲突。旧记录 source 默认 unknown，不倒推来源。
- `canvasMerge.ts` 只在连续中间提交都来自 production／rework／controlled／Agent／canvas projection 且每一步仅改结果字段时三方合并；字段白名单在业务模块内，来源名本身不授予覆盖输入权限。中间改过输入再改回也拒绝。
- Prompt、引用、model/params、顺序、布局和结构的后台变更阻断自动合并；同一字段双方不同改动、选片字段组不一致、删除节点与后台更新竞争、重复 ID 仍返回 409。本地独立 Prompt／布局／顺序修改可与后台结果更新共存。
- 原 commandId／请求快照／预期修订的 fingerprint 不变。先 replay，再核对 baseline；用服务端当前修订 CAS 提交一次合并结果。丢响应或重启重试返回原结果；prepared／unknown／aborted 行为不放宽。
- 支持回执对齐的客户端通过 `X-Canvas-Reconcile: 1` 显式启用。旧客户端仍收到原 409，避免忽略合并结果后写回旧结果。普通回执保持原格式；只有受控合并或保存预处理更改文档时才持久并返回该次确认文档，以支持永久原命令重放。
- 前端队列以实际确认文档为 baseline；`canvasAcknowledgement.ts` 将服务器增量应用到当前文档，保留请求期间的人工输入、选择、拖动、删除和更新过的历史项。既有 VueFlow 节点对象不重建，保存预处理新增节点／连线同步到页面；后续本地改动作为下一条命令排队。
- GET 原先执行 task／rework／Agent projection 后返回投影前的 writeCommit。新 contentHash 测试确定性失败后，将 GET 投影经 `canvasService.mutate('canvas.projection')` 提交，返回正文、修订和 hash 一致；没有变化时 skipUnchanged，不产生新修订。这项修正同时避免可信 baseline 与页面实际所见不一致。

## 验证记录

| 检查 | 结果 | 证据 |
|------|------|------|
| 合并／回执／恢复契约 | 24 项通过，40 断言 | `.cache/architecture-step6-review-green.log` |
| 实际 HTTP、重做与任务续跑 | 24 项通过；GET 正文与 hash 匹配，旧修订人工 Prompt 保留 | `.cache/architecture-step6-projection-green.log` |
| 前端晚回执与结构对齐 | 5 项通过；合并／队列定向总计 39 项通过 | `.cache/architecture-step6-structure-ack-green.log` |
| Web／Server 类型检查 | 通过 | `.cache/architecture-step6-typecheck-final.log` |
| Desktop 类型检查 | 通过 | `.cache/architecture-step6-desktop-final.log` |
| Web／Server 构建 | 通过；既有 Vite 大包提示保留 | `.cache/architecture-step6-build-final.log` |
| 重做 smoke | 冻结最终代码 6 场景通过，无异常、无 409 | `.cache/architecture-step6-reworks-final2.log` 与 `.cache/architecture-step6-reworks-final2-diagnostics.json` |
| 普通资产 smoke | 最终 10 项通过；另两轮尺寸诊断／复查也各 10 项通过 | `.cache/architecture-step6-assets-final2.log`、`.cache/architecture-step6-assets-size.log`、`.cache/architecture-step6-assets-recheck.log` |
| 路由／统一助手／任务控制 smoke | 最终结构对齐代码上 7／8／6 场景通过 | `.cache/architecture-step6-routes-final3.log`、`.cache/architecture-step6-assistant-final3.log`、`.cache/architecture-step6-task-controls-final3.log` |
| 全量 Server／Web／Desktop 测试 | 611 pass、0 fail、4084 assertions、78 files | `.cache/architecture-step6-full-final3.log` |
| Desktop 类型检查 | 通过 | `.cache/architecture-step6-desktop-final2.log` |

冻结最终结构对齐代码的全量结果：611 pass、0 fail、4084 assertions、78 files，见 `.cache/architecture-step6-full-final3.log`。更早一次全量与兼容测试补充重叠，曾报告 600 pass／1 fail；之后有 609 pass／0 fail；最终数字以 final3 为准。

## 冲突调查结论与剩余事项

重做 smoke 新增确定性步骤：拦住一次真实页面 PUT 的传输，等待后台重做把 V3 持久到画布，再发送原命令；断言 commandId 与请求 expected revision 保持原值、实际提交 before revision 已更新、回执包含人工 videoPrompt 与全部历史版本。此场景已通过，最终轮共有 10 次页面保存，其中两次受控合并分别为 expected=3／before=4／after=5 和 expected=11／before=12／after=13，0 个失败请求，证明修复覆盖该后台结果／独立人工编辑窗口。

普通资产旧“压缩节点→撤销／重做→刷新”409 仍未复现，不宣称其根因与重做相同。本批冻结代码的一轮在 undo restored legacy widths 等待超时：28 次页面保存全部 200，0 次 409；随后带尺寸诊断一轮 32 次保存和再次复查一轮 31 次保存均 10 项通过，最后节点身份对齐小修后也再次 10 项通过（25 次页面保存，0 失败请求）。该尺寸撤销波动尚未定位，与原始 409 分开保留证据。日志仅记录节点 ID／宽度、请求身份、修订、hash 与状态，不记录 Prompt、正文或媒体字节。

有限快照每画布最多约 64 MiB（32 × 2 MiB），不代表无限离线编辑都能自动合并；缺 baseline 时仍需显式草稿核对。受控合并的原命令结果文档会随回执长期保留，保证丢回执后可重放；不将它作为新的无限修订历史。整体项目数据清理与历史压缩仍需按既有 2B 生命周期另行设计。

协作代理调用仍返回 unsupported call，完成了实施者自审，不能记作独立评审。未触碰用户的 .idea 修改；未调用收费模型、未打包安装、未提交、推送或发布。

## 下一步

下一批优先固化普通资产 smoke 的撤销／重做尺寸波动：在 history commit、undo/redo 应用、保存回执和 Agent 刷新四个边界记录编辑序号与几何快照，构造延迟回执后的确定性用例；运行结果字段与纯编辑历史分开核对，避免轮询／回执产生多余撤销项。仍沿用本批 2B 命令与受控合并边界，不为通过 smoke 隐藏冲突或延长等待掩盖问题。

后续实施见 [第七批记录](2026-12-29-architecture-step7.md)：已用结果字段和对象键序构造确定性失败路径，修复并保留原始 409 的独立调查边界。

完成该可重复场景后回到 P1B：Tools／Skills 目录与引擎接口包装，保持两种模型协议与完整 system prompt 等价；提问器单独放在 P1C。
