# 应用路由与目录分类实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.
> Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 按已确认方案实现 `/app/home`、`/app/project` 等页面地址，并分类前后端、共享代码、脚本与构建产物。

**Architecture:** Vue Router 使用 HTML5 history，页面地址作为导航依据；保留常驻首页布局的创作状态与全局任务管理。Express
按业务装配路由，现有 API 与用户工程文件格式保持稳定。网页开发端口默认 5174，服务端默认 3100，桌面保留动态回环端口。

**Tech Stack:** Bun、TypeScript、Vue 3、Vue Router 4、Express 5、Electrobun。

**Spec:** 当前对话中用户确认的“统一页面路由 + 按业务分类目录 + 分阶段迁移”方案。

## Global Constraints

- 保留现有未提交的 `.idea` 配置，不提交、不覆盖。
- 用户工程、数据库、模型与素材存储位置保持不变。
- 页面用 `/app/...`，API 沿用 `/api/...`；保留原查询参数深链接转换。
- 所有页面离开入口都应执行保存；后台生成任务不绑定页面生命周期。
- 保留桌面会话认证及 `desktop=1` 退出保存标识。
- 用户已要求执行，连续完成各任务；最终交付工作区改动，不自动提交或发布。

## Review Focus

- 直接访问、刷新、浏览器前进后退均恢复正确页面。
- 画布和文本未保存或审片保存失败时阻止离开。
- 初始无效项目、画布或分镜草稿可返回正常页面，避免空白。
- 源码与构建入口均可定位资源，桌面认证重定向保留状态。
- 目录移动后业务资源的磁盘相对路径及已有验证入口仍可用。

### Task 1: 路由与前端分类

- [x] 增加 vue-router，建立路由表与旧深链接转换。
- [x] 拆出 mainLayout、创作台、项目列表和素材页，整理设置、任务与公共 API。
- [x] 将项目/画布/播放器加载与保存纳入路由导航，保留草稿与任务。
- [x] 运行前端类型检查、构建和导航验证。

### Task 2: 后端与共享代码

- [x] 按业务整理 modules、routes 与 infrastructure，保持 HTTP 注册顺序及接口协议。
- [x] 将 shared 移至 packages/shared，更新包引用、资源定位与现有验证入口。
- [x] 运行服务端类型检查、相关现有测试及构建。

### Task 3: 启动、产物与文档

- [x] 配置开发端口、代理、启动入口及桌面重定向。
- [x] 统一 build/web、build/server，更新桌面打包引用。
- [x] 整理 docs、scripts 和品牌资源，更新引用与说明。
- [x] 执行全量类型检查、相关测试、构建及独立 HTTP/浏览器验证。

## 执行记录

- 在 refactor/app-routes-and-directories 分支实施。协作代理工具返回 unsupported call，使用当前会话连续执行与独立检查。
- 2026-12-28 续作：先复核工作区，确认前后端类型检查及构建通过；修复分镜编辑持久化、画布加载失败返回、删除画布后二次保存、播放器切换及浏览器历史状态同步。
- Ruling: 沿用已有分支与未提交改动就地继续，交付工作区改动、不自动提交或发布；避免搬迁已有实施状态，代价是需要通过工作区
  diff 审核完整迁移。
- Ruling: 现有 docs/superpowers/plans 统一归入 docs/plans，与已确认的目录分类保持一致；文档及 HTML 相对链接均重新核验。
- 最终审查使用 requesting-code-review 检查项进行自审（协作代理调用不受支持）；重点检查保存阻断、无效入口恢复、删除当前画布及播放器历史导航。
- 已完成 routes-smoke 7 组、canvas-entry 5 组、project-files 5 组、video-frames 13 组、project-covers 5 组独立浏览器验证。
- 类型检查涵盖前端、后端与桌面；网页及服务端构建通过，桌面入口 bundle 验证通过；独立工作目录启动服务验证通过。
- Minor：现有前端主包约 2.06 MB，Vite 给出体积提示；独立性能拆包留待后续工作。
- 最终全量回归：`bun test apps/server/test apps/web/test apps/desktop/test`，540 pass、0 fail、3812 次断言，65 个文件，202.03
  秒；日志 `.cache/refactor-tests-final.log`。
- Final review: self-review（协作代理不可用）。发现的分镜持久化、加载失败返回、删除画布重复保存、播放器历史同步问题均已修复，并经过失败复现到通过的专项验证。35
  组浏览器场景通过；工作区 diff 检查通过。
