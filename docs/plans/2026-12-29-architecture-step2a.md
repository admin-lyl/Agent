# 第二批 2A：项目归属与 Agent 状态提交

状态：2A 已完成并通过本机验收。接续 [第一批](2026-12-29-architecture-step1.md)，不自动提交，保留现有工作区修改。

## 执行顺序与契约

1. 本机原生文件独占锁：数据目录在数据库打开前加锁，已有项目在迁移和恢复前加锁，新建／打开项目在写入前加锁。Windows 使用
   CreateFileW 内核共享模式，Unix 使用 flock；进程退出自动释放，不通过 PID／过期时间接管。规范化 realpath 和 Windows
   大小写，不支持网络盘。
2. 统一 stateStore：保留 AgentState 数据结构，增加提交修订、存储身份、提交标识及副本同步状态。准备唯一候选文件 → SQLite
   事务提交状态和元数据 → 替换副本。副本失败保留已提交结果，暂停副作用，重试只同步副本。旧快照 CAS 冲突拒绝覆盖。
3. 明确控制命令：stop／resume／confirm 指定运行、会话、画布、attempt 与 controlRevision；requestId 回执先于过期判定。同一回执不重复派发；resume
   不隐式确认。
4. 集成前端、任务控制与恢复；验证故障窗口和竞争；更新实际结果与 2B 下一步。

## 盘点与裁定

- 写入者：database 初始化／legacy 迁移；applicationContext 创建、打开和导入；画布 routes／Agent
  投影；projectAssets／projectFileStorage；production；modelMedia；videoReworks；generationTaskControls；videoFrames；Agent
  启动恢复。锁跨整个服务生命周期持有，异步媒体等待不释放。
- 数据目录锁不能代替项目锁。startServer 是网页／桌面的公共运行入口；createApp 是同步组装接口，测试直接使用时由调用方负责生命周期。
- 失败策略：已有项目被占用时拒绝启动该服务并释放已获锁；本批不新建第二套只读服务／UI。代价是该服务的其他项目也暂不启动，但不会运行隐式恢复写入。
- 跨数据库项目交接发现副本来自其他存储时拒绝静默覆盖；显式导入交接另列后续工作，不用 revision 大小猜来源。
- 本批不宣称 2B 的画布命令幂等和原子回执已实现。
- 自动协作接口仍不可用，实施者自审不算独立评审。

## 验证记录

| 检查 | 结果与证据 |
| --- | --- |
| 边界回归 | 60 项通过，覆盖控制回执、状态故障、媒体暂停、制作暂停、项目目录与进程锁；`.cache/architecture-step2a-boundaries.log` |
| 最终全量测试 | 553 项通过，0 失败，70 文件，3885 次断言；`bun test apps/server/test apps/web/test apps/desktop/test`；`.cache/architecture-step2a-verified-tests.log` |
| Web／Server 类型检查 | 通过；`.cache/architecture-step2a-typecheck-verified.log` |
| Desktop 类型检查 | 通过；`.cache/architecture-step2a-desktop-check-final.log` |
| 构建 | 通过，Vite 仍有超过 500 kB 产物提示；`.cache/architecture-step2a-build-verified.log` |
| 路由浏览器 smoke | 7 项通过；`.cache/architecture-step2a-routes-smoke-final.log` |
| 统一助手浏览器 smoke | 8 项通过；`.cache/architecture-step2a-assistant-smoke-final.log` |

新增暂停、提交身份和制作派发测试均先观察到失败，再验证修复。全量回归发现的旧测试夹具问题已修正：创建会话后先读取最新提交身份，控制请求显式绑定目标；生产代码不补齐缺失目标。浏览器 smoke 没有单独覆盖暂停／确认／修复按钮的全部流程，这些契约以 API 与故障注入测试为证据。未调用收费模型，未打包 EXE，未提交或发布。第一批与本批之外的工作区改动保留，不将全部差异计作 2A 实现。

## 已实现的边界

- `infrastructure/projectOwnership.ts`：数据目录锁和项目目录锁；Windows 内核句柄独占、realpath／大小写归一、junction 别名、进程退出释放。Windows 拒绝 UNC 和映射网络盘。已有项目冲突在迁移／恢复前拒绝，新项目在写入前取得归属。
- `infrastructure/projectStorage.ts`：核对登记项目、数据库提交行／元数据和文件副本身份。已完成提交的副本缺失或身份被移除时拒绝写入；待同步只接受精确上一副本或匹配候选文件，不能按修订大小猜测来源。
- `modules/agent/stateStore.ts`：原 read／upgrade／persist 的单一入口，候选文件 fsync、SQLite immediate 事务提交、原子替换副本及同步水位。旧 stateRevision 或提交身份不能覆盖新状态；副本失败保留 committed 结果，阻止后续 Agent 派发，并阻止正常退出直到同步完成。
- `packages/shared/src/agentControl.ts` 与 Agent routes：stop／resume／confirm 携带完整目标及 requestId，原回执先于过期检查。resume 遇阶段确认会拒绝；confirm 核对 checkpoint 标识和内容签名。
- 前端助手：按用户所见快照构造目标，失败重试复用 requestId；待确认与普通继续分开；副本待同步显示重试同步。
- 恢复：当前运行、停放画布、历史运行和归档任务一起核对；活跃运行转暂停，未知提交不重发。startServer 成功监听后再进行 Agent 恢复和后台任务启动。
- 媒体边界：异步读取／上传参考图、ComfyUI 就绪检查之后及每次批量图片 POST 前重新检查派发权限。暂停保留已接单结果，停止下一次生成；刷新、重启及手动补齐不能绕过原流程权限。

## 仍保留的限制

1. Windows 本机磁盘已实测；Unix flock 分支尚未在 Unix 环境验证。内核锁只协调遵守新协议的服务，旧版程序不识别该锁，不能共享原项目目录运行。
2. 跨数据库的 Agent 项目当前明确拒绝接管；受控导出／导入和身份重映射尚未实现。状态格式含新增提交字段，不能把旧二进制回退等同于数据无损回退。
3. stateStore 仍保存完整 AgentState，并未完成 run／message／event 拆表和流式正文追加；首期仍为每项目单 worker。
4. 画布多写入者尚未统一，这属于下一批 2B。项目锁解决进程间归属，不能替代同进程画布文档修订和冲突合并。
5. `createApp` 是低层同步组装接口，直接调用者负责锁与生命周期；网页及桌面正式入口均使用 `startServer`。故障恢复测试使用临时项目，未对用户原项目执行迁移。
6. 协作代理接口不可用，本批为实施者自审；构建现有大包提示仍待后续性能工作处理。

## 下一步：2B 统一画布写入服务

1. 盘点并固定所有画布写入者：HTTP 保存、Agent 提案／投影、production、任务结果、审片重做，以及首次创建和导入。
2. 新建 `modules/canvas/canvasStore.ts`、`canvasCommands.ts`、`canvasService.ts`，定义每画布队列、documentRevision、commandId、输入指纹和持久回执。
3. 落实 prepared → 文档与 writeCommit 同次原子替换 → applied；重启先核对未决命令，不能证明提交结果时标 unknown 并冻结该画布写入。
4. 全部写入者接入服务；前端携带 expectedDocumentRevision 和稳定 commandId。409 保留人工草稿，后台仅合并所属节点的业务字段。
5. 验证人工拖动／改标题与生成结果竞争、响应丢失重试、三种崩溃窗口和重启恢复；确保同一命令仅产生一次业务效果。

2B 通过后才继续提取资产绑定／输入解析，消除媒体与 production 对 Agent 管理器的反向回调，再拆模型适配器与前端 composable。参考 Toonflow 的服务与运行时边界，保留 H3 当前媒体和桌面能力。
