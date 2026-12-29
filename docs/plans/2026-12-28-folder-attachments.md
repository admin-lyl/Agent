# 文件夹附件导入实施计划

> **For agentic workers:** Use superpowers:executing-plans. Steps use checkbox syntax for tracking.

**Goal:** 上传附件时可选择或拖入文件夹，递归添加其中支持的图片和文本。

**Architecture:** 前端共享目录遍历与过滤函数，复用现有逐文件上传、去重、预览、重试和草稿持久化。附件按钮打开文件/文件夹两项菜单，目录选择使用浏览器目录选择器；拖放在事件内同步取得目录句柄后异步遍历。

**Tech Stack:** Vue、TypeScript、File System Entries API、Bun、现有 Edge 浏览器回归。

**Spec:** 用户要求“上传的是文件夹，自动解析到文件中可以上传的文件”。默认递归子目录；支持格式沿用
JPG/JPEG/PNG/WebP/TXT/MD/JSON；不改变服务端存储结构或上传格式。

## Constraints

- 在当前用户指定工作区完成；已暂存的两项 `.idea` 配置完全不动，不创建提交。
- 文件夹按批次汇总不支持格式、空文件及读取失败，不逐个弹窗。
- 扫描期间视为附件忙碌，退出保存等待扫描和上传；卸载后不继续添加。
- 相同文件名来自不同子目录时不按名称/大小/时间误去重；沿用服务端名称+内容去重。
- 无目录遍历 API 时保留普通文件拖放和显式文件夹选择。

## Review Focus

- 目录读取分多批返回时不能丢失第 100 项以后的文件。
- 一个目录或文件读取失败仍处理其他可读文件，并提示失败数。
- 拖放句柄必须在事件结束前同步取得，普通文件回退不可丢失。
- 扫描期间不可发送创作；关闭页面的保存流程等待扫描完成。
- 文件夹导入与普通选择/粘贴、去重、重试、刷新恢复兼容。

### Task 1: 目录枚举与过滤

Files: 新增 `apps/web/src/pages/home/attachmentFiles.ts`、`apps/web/test/attachmentFiles.test.ts`。

- [x] 编写并观察失败测试：嵌套目录、分批枚举、混合拖放、读取失败、空文件/不支持格式、同名不同目录、无目录 API。
- [x] 实现 `collectAttachmentFiles(files)` 与 `collectDroppedAttachments(transfer)`，返回文件及相对路径、跳过项、读取失败项和目录标识。
- [x] 定向测试通过。

### Task 2: 附件界面与回归

Files: `creationAttachments.vue`、首页 `index.vue`、`canvas/agent/creationAssistant.vue`、附件浏览器 smoke、
`docs/creation-attachments.md`。

- [x] 为选择菜单/文件夹选择器和目录拖放增加浏览器回归，观察旧界面失败。
- [x] 接入选择入口、递归拖放、汇总提示、扫描忙碌和退出等待；保留上传和重试。
- [x] 类型检查、构建、目录/服务端附件测试及附件浏览器回归通过。
- [x] 差异复核并记录结果；子代理工具返回 unsupported 时执行独立一轮自审。

## Execution ledger

- 起点：`02878f1`；此前同一源码全量 513 测试、类型检查、构建通过。
- 子代理调用返回 unsupported，本轮内联执行并自审。
- 目录解析测试先因缺少实现失败，再通过 6 项；与服务端附件回归合计 15 项通过。
- 浏览器旧界面先因没有选择菜单失败。目录拖放夹具需覆写 DataTransfer.items（原生索引对象不稳定），调整后通过目录读取验证。
- 自审追加 Esc 关闭菜单及助手拖放不影响底层画布检查：两项均先复现失败，分别补充键盘关闭及阻止 drop 冒泡。
- 验证：`bun test apps/web/test apps/server/test/creationAttachments.test.ts` 75 通过、0 失败，384 次断言；
  `bun run typecheck` 和 `bun run build` 退出 0，保留既有主包超过 500 KB 的提示。
- 浏览器：`creation-attachments-smoke.ts` 最终 14
  场景通过，无浏览器异常；覆盖真实文件夹选择、精确正文、子目录同名文件、拖放分批读取、扫描忙碌、首页/助手入口、桌面退出保存等待扫描及原有上传恢复流程。菜单在
  1440/1024/768/390 宽度均通过边界与 44px 行高检查，对应截图与报告在 `.cache/creation-attachments-validation/`
  。截图工具未提供可检查的渲染显示，视觉结论限于浏览器布局断言。
- Final review: self-review（子代理工具不可用），复核事件内句柄捕获、完整批次枚举、失败隔离、服务器内容校验、异名同内容/同名异内容处理、扫描卸载与退出保存；未发现阻断问题。
- 目录仅用于选择来源，上传仍按单文件保存，刷新后不持久化来源目录；保留已有名称+内容去重。当前任务未提交，用户原先暂存的
  `.idea` 两项不变。
