# 第七批：画布尺寸撤销／重做稳定性

状态：已完成。全量 615 pass、0 fail。基于 `cd674bb`，保留用户 `.idea/H3-Video.iml` 修改；本批不自动提交或推送。

## 范围与步骤

1. 核对历史 commit、undo/redo、保存回执和 Agent 刷新四个边界，加入显式开启的有界诊断，只记录 ID、几何、字段名与摘要。原始 409 与尺寸断言失败分开追踪。
2. 根据时间线建立一个确定性失败用例，再修复已证实的原因；保留输入编辑撤销和后台结果保留的语义，不改 2B 命令／CAS／恢复协议。
3. 定向测试、普通资产受控延迟 smoke 和重复运行；最终运行全量测试、类型检查与构建，复核相关助手和重做 smoke。不能增加等待或削弱断言掩盖问题。
4. 更新架构记录、实际验证结果及下一步。

## 初始证据

- 第六批一轮普通资产 smoke 在 `undo restored legacy widths` 超时，28 次 PUT 均 200；不构成原始 409 的复现。其余三轮尺寸验证通过。
- 本批基线：23 pass、0 fail、87 assertions（history／acknowledgement／save／sync）。
- 协作代理调用返回 `unsupported call`，采用实施者自审，不能宣称独立评审。

## 根因与实现

历史 watcher 在节点变化 420ms 后调用 commit；紧凑操作本身也显式 commit。存在两个可确定性复现的多余历史项来源：

- 回执／Agent 投影更新 `needsUpdate` 时，该派生状态原先未从历史剥离。尺寸已紧凑后的状态更新被记成一个新编辑，一次撤销只回退状态，尺寸不恢复。真实诊断同时看到 production 的 `mediaMetadata`、`firstFrameInfo`、`deliveryOutput` 也缺少这条边界；补充同类回归和结果保留。
- 快照直接比较 JSON 字符串。服务端往返后仅对象键顺序变化（包括嵌套 params／绑定对象）也会创建历史项。Agent 整文档应用后，选择节点触发 watcher 即可暴露；数组顺序则是真实编辑，必须继续保留。

`historyDocument.ts` 现在对对象键递归稳定排序、保持数组顺序；`needsUpdate` 在所有节点均归入派生状态，三个 production 输出字段沿既有生成节点结果通道保留。撤销恢复编辑字段，同时叠加最新结果；上传图片替换仍可撤销。保存格式、原命令身份、预期修订、CAS 与恢复协议均未改变。

`canvasDiagnostics.ts` 只在页面显式设置 `window.__H3_CANVAS_DIAGNOSTICS__=[]` 时采集，最多 300 条、每条最多 200 个节点。记录递增序号、节点 ID、几何、字段名和摘要；不保存 Prompt、文档正文、媒体字节，也不上传。关闭时不执行快照回调。四个边界覆盖 history、undo/redo、ack 和 Agent 应用。

## RED → GREEN 证据

- `.cache/architecture-step7-history-red.log`：迟到结果回执、键顺序两项都因宽度仍为 280 而失败。
- `.cache/architecture-step7-metadata-red.log`：production 元数据也能吃掉一次尺寸撤销；补齐输出字段后通过。
- `.cache/architecture-step7-assets-race-red.log` 和对应 diagnostics：真实页面延迟 Agent GET、只重排对象键；在 `undo restored legacy widths` 超时，17 次 PUT 全 200。时间线在 compact 后明确出现 `needsUpdate` 和键序两个额外 commit；undo 目标仍为 240。
- 最终受控 smoke `.cache/architecture-step7-assets-race-final.log`：10 场景通过，18 次 PUT 全 200；compact 后回执及 Agent watcher 均为 `history.unchanged`，undo=480、redo=240/280/300，reload 保持紧凑。

这证明上述两条缺陷路径以及修复范围。第六批那次偶发失败未采到历史时间线，不能回溯判定具体由哪一条触发；原始第三批 HTTP 409 本批也未复现，仍单独保留，不能据此宣布其根因已解决。

## 验证记录

| 检查 | 结果 | 证据 |
|------|------|------|
| history／ack／queue／sync | 27 pass、0 fail、98 assertions | `.cache/architecture-step7-targeted-final.log` |
| 普通资产 smoke | 两轮各 10 pass，分别 28 PUT、0 失败 | `.cache/architecture-step7-assets-final.log`、`architecture-step7-assets-repeat-final.log` 及 diagnostics |
| 受控延迟 Agent smoke | 两轮各 10 pass；最终 18 PUT、0 失败 | `.cache/architecture-step7-assets-race-green.log`、`architecture-step7-assets-race-final.log` |
| 视频重做 smoke | 6 场景通过，含后台结果跨人工保存 | `.cache/architecture-step7-reworks-smoke.log` |
| 统一助手 smoke | 8 场景通过 | `.cache/architecture-step7-assistant-smoke.log` |
| Web／Server 类型检查与构建 | 通过；保留既有 Vite 大包提示 | `.cache/architecture-step7-typecheck-final2.log`、`architecture-step7-build-final2.log` |
| Desktop 类型检查 | 通过 | `.cache/architecture-step7-desktop-final.log` |
| 全量 Server／Web／Desktop | 615 pass、0 fail、4095 assertions、78 files | `.cache/architecture-step7-full-final.log` |

实施者自审核对：无数组排序；后台结果不会清空 redo；真实编辑仍创建历史项；对象字段稳定化仅用于内存历史，不更改 2B 指纹；诊断默认关闭且只保留摘要。未调用收费模型、未打包安装、未提交或推送。

## 下一步：P1B 工具／技能目录和引擎包装

1. 核对当前 runtime/tools.ts、skills.ts、builtinSkills.ts、loop.ts 和 Toonflow 的目录／加载边界，列明实际调用依赖。
2. 冻结工具名称、完整 Schema、技能名称／正文／顺序／摘要及 OpenAI／Anthropic 两协议最终 system prompt 的基线。
3. 将工具定义与适配接口、技能资源及目录加载分别迁入 `packages/tools`、`packages/skills`；运行时仍负责权限、目标身份与提交副作用，packages 不反向依赖 Agent 管理器。
4. 增加薄的引擎接口包装，保持当前模型调用、工具循环、2B 写入、停止／恢复等价；提问器仍留 P1C，不在目录迁移时扩权限。
5. 验证构建产物与 Desktop 在非源码工作目录读取技能资源，运行协议／完整 Prompt 等价测试和既有 Agent smoke，再更新下一批记录。
