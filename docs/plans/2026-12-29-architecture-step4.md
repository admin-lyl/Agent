# 第四批：媒体模型适配器

状态：实施及验收完成。承接第三批工作区，分支 `refactor/app-routes-and-directories`。本批未提交或发布。

## 任务

1. 建立 `modules/models/adapters` 的准备提交、远端回执、查询结果与下载类型，明确适配器没有数据库／画布／Agent 写权限。
2. 迁出 ComfyUI 图片／H3、SiliconFlow 图片／视频、OpenAI Images、自定义图片和 H3 公网协议。提交请求先准备，实际生成前由 modelMedia 再核对派发权限；图片批次的 inFlight 标记紧挨 POST 持久化。
3. modelMedia 保留 input 校验与快照、requestId 幂等、任务状态机、历史恢复、轮询期限、取消竞争、结果缓存和持久化。适配器只处理供应商请求／解析／下载，不自行重试生成。
4. 验证独立适配器契约和现有请求／媒体／公网／自定义／批次恢复测试，执行全量测试、类型检查、构建及浏览器 smoke，补充下一步。

## 记录与裁定

- 基线 73 项通过、0 失败：modelMedia／modelRequest／cloudVideoReference／imageCreation；`.cache/architecture-step4-baseline.log`。
- Ruling: 使用“准备请求 → modelMedia 记录请求信息 → 适配器在 POST 前调用宿主派发检查”的接口；不把状态机和存储回调搬进供应商模块。ComfyUI 健康检查之后仍再次核对授权。
- Ruling: H3 公网继续复用已有 h3Public 协议工具；轮询间隔、期限和输出缓存仍由 modelMedia 管理。
- 并行代理接口返回 `unsupported call`，本批实施者自审，不宣称独立评审。

## 实现边界

| 模块 | 责任 |
| --- | --- |
| `adapters/types.ts`、`index.ts` | `prepare/execute`、轮询、远端任务 ID、图片请求记录和取消能力；注册本地 H3／Checkpoint、OpenAI Images、SiliconFlow、自定义 JSON 和 H3 公网 |
| `adapters/comfyui.ts` | ComfyUI 视频／图片投递、H3 队列和历史状态查询、取消、本地输出下载及 KSampler 工作流 |
| `adapters/imageRequest.ts` | OpenAI 图片 JSON 与图像编辑 multipart、ordered references／mask；SiliconFlow 同步图片请求走同一注册入口 |
| `adapters/siliconflow.ts` | 图片／视频请求、首尾帧字节编码、逐张 Qwen 种子／参数、视频状态和脱敏诊断 |
| `adapters/customImage.ts` | JSON 字段路径映射、响应字段解析与同服务源安全下载 |
| `adapters/h3Public.ts` | 提交、远端状态映射及同源 MP4 下载；原 h3Public 请求、payload 和校验工具继续复用 |
| `adapters/outputs.ts`、`references.ts`、`downloads.ts` | 结果别名去重、内容类型识别、尺寸上限、安全 URL 与供应商图像引用编码 |
| `modelMedia.ts` | 输入准备、幂等身份、状态／时间期限、submit 关键区、恢复、缓存响应、下载／项目资产写入和取消竞争 |

所有生成 POST 由准备结果的 `execute(beforeDispatch)` 触发；modelMedia 在执行回调中重新检查停止／项目授权，并在逐张 Qwen POST 前持久化当前 inFlight 标记。参考图上传、状态查询和取消沿用供应商现有协议。适配器无 DB、画布服务和 Agent 管理器依赖。远端回执只含 task status 与远端 ID，H3 deadline／poll interval 等本地任务字段由 modelMedia 写入。旧请求丢失时原逻辑仍标 unknown，不让适配器自行重放。历史输出先缓存 remoteImageResult／remoteFiles，再做项目文件落盘，重复刷新只重试保存。

## 验收结果

| 检查 | 结果 | 证据 |
| --- | --- | --- |
| 四模块基线 | 73 通过、0 失败 | `.cache/architecture-step4-baseline.log` |
| 适配器准备／授权契约 | 2 通过、0 失败、28 断言；所有七类注册适配器在宿主拒绝时供应商 POST 数为零；multipart 两图保持顺序 | `.cache/architecture-step4-contract.log` |
| 现有适配器／媒体／控制／生产边界 | 130 通过、0 失败 | `.cache/architecture-step4-boundaries.log` |
| 边界最终回归 | **131 通过、0 失败，10 文件，866 断言** | `.cache/architecture-step4-final-boundaries.log` |
| 全量测试 | **571 通过、0 失败，75 文件，3980 断言** | `bun test apps/server/test apps/web/test apps/desktop/test --timeout 30000`；`.cache/architecture-step4-full-tests.log` |
| Web／Server 类型检查 | 通过 | `.cache/architecture-step4-final-typecheck.log` |
| Desktop 类型检查 | 通过 | `.cache/architecture-step4-desktop-typecheck.log` |
| Web／Server 构建 | 通过；仍有 Vite 大包提示 | `.cache/architecture-step4-build.log` |
| 提取等价核对 | 13 个原 transport／workflow／response／安全 URL helper，经类型擦除后正文一致 | `.cache/verify-step4-equivalence.ts`；`.cache/architecture-step4-equivalence.log` |
| 图片创建浏览器 smoke | 12 项通过 | `.cache/architecture-step4-image-smoke-final.log` |
| 图片批次画廊 smoke | 通过 | `.cache/architecture-step4-gallery-smoke.log` |
| 统一助手浏览器 smoke | 8 项通过，无异常 | `.cache/architecture-step4-assistant-smoke.log` |

图片创建 smoke 原先因检查按钮文本时未 trim 尾随空格而失败；只规范化测试断言，不改产品 UI，修复后 12 项通过。

## 自审与下一步

- 自审审过各 adapter 的 DB／画布依赖、供应商 POST 调用点、`execute(beforeDispatch)` 授权门、remote ID、cache-before-write、status mapping、取消、续跑与 unknown 行为；无供应商 POST 重试入口，未发现阻断问题。协作代理接口不可用，不能声称独立审查。
- H3 公网和文件下载适配器可从 helper import 供应商请求工具，但所有现有调用点由 mediaAdapter 分派；公共 responseBytes 仍由 adapter helper 导出，由 modelMedia 对缓存／项目持久化负责。此为小型分层折中；扩展适配器不应直接写 job 状态。
- modelMedia 仍包含部分 H3 poll deadline、任务状态转换和通用结果 materialization，这是宿主生命周期责任；重构没有把数据库或暂停／取消 authority 交给 adapter。
- 保留第三批未提交工作和所有工作区改动。本批未调用收费模型、未打包 EXE、未提交、未推送或发布。

下一步先拆前端画布 composable：保存／草稿队列、Agent 刷新与状态、production 同步分别立边界，沿用当前 API 和 2B 画布命令。将普通画布资产 smoke 首轮的偶发保存冲突另用日志复现；这一批图片 smoke 后续运行成功，尚无证据证明或排除两者相同。

## 后续进度：第五批已实施

上述 composable 边界已在 [第五批记录](2026-12-29-architecture-step5.md) 完成。全量 580 项、类型检查和构建通过；普通资产 smoke 三轮各 10 项通过，原始 409 未复现。额外重做 smoke 观测到后台发布／人工选片竞争，最终重跑通过，仍需独立确定性复现和受控合并设计；不与原始普通资产或图片 smoke 合并归因。下一步优先处理该竞争，再继续 P1B Tools／Skills／引擎包装。

第六批已完成上述竞争的小批修复，范围和剩余边界见 [第六批](2026-12-29-architecture-step6.md)。确定性后台重做／人工保存交错通过；普通资产旧 409 与新观测的尺寸撤销波动分开保留。
