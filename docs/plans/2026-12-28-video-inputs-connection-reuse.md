# C-03 / R-02 收尾实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 如实展示视频帧输入边界，并让旧连接提示与快速接入复用保持安全。

**Architecture:** 共享视频输入能力与地址比较规则；前后端复用相同规则。仅收紧现有接口的能力声明，不增加未验证的视频多参考协议。旧连接保持 ID、模型与项目引用。

**Tech Stack:** TypeScript、Vue、Bun、SQLite。

**Spec:** `docs/asset-driven-video-workflow-requirements.md` 第 4、5 节、`docs/canvas-reference-workflow.md`、技术说明 C-03 / R-02，以及用户“继续处理剩余这两项”的授权。

## Constraints and decisions

- 在当前分支继续上一轮未提交的实现；不创建丢失未提交依赖的新工作树，不提交混合改动。
- C-03 是接口能力边界：角色三视图经分镜图间接参与，不把它们伪装成首尾帧发送。
- 共享能力返回首帧、尾帧、直接人物多参考支持情况；路线参数只允许缩减适配器已有能力。
- R-02 仅提示同址连接；不同路径大小写代表不同地址。密钥、请求头、协议与部署位置不兼容时不自动复用。
- 不调用真实模型、付费生成或 GPU。

## Review Focus

- 公网 H3 或未知接口不能通过参数声明获得帧输入能力。
- 禁用首帧应同时禁用尾帧；预览和提交必须一致拦截。
- URL 主机大小写可归一，路径大小写必须保留。
- 幂等重试时新增请求头、修改部署位置或供应商协议必须拒绝。
- 同址旧连接保留引用；正常重开仍复用配置而不覆盖参数或默认选择。

### Task 1: 视频能力与提交计划

Files: `packages/shared/src/canvasInputs.ts`、`apps/server/src/modules/models/modelMedia.ts`、`apps/server/src/modules/agent/agentProject.ts`、视频节点与生成预览、对应测试。

- [x] 增加能力禁用与能力展示的失败测试，确认 RED。
- [x] 实现 `videoInputCapability(adapter, params?)`；为 `referenceLimit` / `referenceError` 增加可选路线参数。
- [x] 普通画布及 Agent 提交预览展示实际能力和三视图间接作用；节点校验读取路线参数。
- [x] 运行媒体、画布、Agent 定向回归。

### Task 2: 连接提示与安全复用

Files: `packages/shared/src/modelProviderIdentity.ts`、`apps/web/src/pages/settings/settingsDialog.vue`、`apps/server/src/modules/models/modelSetup.ts`、对应测试。

- [x] 增加 URL 大小写、同址候选、部署位置与幂等配置变更失败测试，确认 RED。
- [x] 实现仅比较规范 URL 的同址候选；设置页提供明确的已有连接入口，保留人工选择。
- [x] 复用与重试统一校验供应商协议、部署位置、认证及额外请求头。
- [x] 运行设置复用与浏览器设置 smoke。

### Completion

- [x] 全量单元/API 测试、类型检查、构建、差异检查。
- [x] 按审查清单完成第二遍自审（代理工具调用返回 unsupported，未取得外部独立评审），更新需求与验证记录。

## Execution ledger

- Baseline: 41 pass, 0 fail (`modelMedia`, `modelSetupReuse`, `canvasReferences`).
- Workflow: 用户已授权继续两项；按既有需求直接完成，保持未提交改动，不重复请求常规实现许可。
- Implementation: C-03 能力描述与限制、R-02 同址提示与安全复用均已落实；当前协议仍不支持直接人物多视图视频输入，不声称人物大动作保真已解决。
- Verification: 全量 513 pass、0 fail；画布浏览器 11 场景、设置浏览器 17 场景通过；末次能力说明调整后 82 项定向测试通过，类型检查与构建退出码为 0。
- Review: 前后端路线参数一致、首帧禁用联动尾帧、未知适配器不扩权、URL 路径大小写、幂等认证/请求头/部署位置/协议及旧 ID/默认值保护均已复核，未发现阻断问题。
- Evidence: 见 `docs/video-inputs-connection-reuse-validation.md`。`git diff --check` 通过；保留原有未提交改动，不提交混合变更。
- Integration: 用户随后明确要求“编写提交消息并提交当前项目”，授权将此前积累的源码、测试与文档一并进行本地提交；本机 IDE 配置和根目录 `NUL` 文件保留在工作区。
