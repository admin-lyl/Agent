# 硅基流动视频首帧传输修复

日期：2026-12-16。

画布视频节点选择硅基流动并锁定项目图片时，旧实现直接返回“首帧需要公网可访问地址”。当前实现从当前项目读取锁定的图片，在服务端构造
Base64 Data URL，并通过 `images: [{ url, role: "first_frame" }]` 提交到 `/video/submit`。无需把应用或图片目录暴露到公网。

依据：[视频提交接口](https://docs.siliconflow.cn/docs/api/video-submit-post)的 `images[].url` 说明同时接受图片 URL 与
Base64 图片数据；[视频生成指南](https://docs.siliconflow.cn/docs/userguide/capabilities/video)说明 `MiniMaxAI/MiniMax-H3`
支持首帧、尾帧和首尾帧。本次只接通画布现有的单首帧，不新增尾帧输入。

- 保留锁定图片内容、项目归属检查和请求 ID 去重；刷新和恢复查询不会重新上传或生成。
- 通过图片内容识别 PNG、JPEG、WebP，不根据用户给图片起的名字判断 MIME 类型。应用限制原图不超过 20
  MB；超过时提示压缩后重新锁定。这是应用传输上限，不是供应商能力声明。
- 图片编码仅存在于发送请求中，不写入任务快照；供应商错误中的内联图片数据会隐藏。
- 无首帧时保持文生视频；有首帧时不发送独立 `ratio` 参数，并在画布提示比例跟随首帧。
- 云端参数提供 480p / 768p，后端校验有效时长为 5–15 秒整数；保留已有路由时长映射及成片目标时长。
- 图片无法读取、格式不支持或超出上限时不向供应商提交生成请求。

验证命令：

```powershell
bun test apps/server/test apps/web/test
bun run typecheck
bun run build
bun apps/web/test/image-creation-smoke.ts
```

测试覆盖项目图片真实字节传输、跨项目拒绝、缺失和过大图片、重复提交、任务恢复及视频落盘、带首帧与纯文字两条路径。测试使用隔离服务和测试素材，不消耗供应商额度。真实配置另外通过只读模型目录请求检查认证及模型可用性；这不等同于真实付费生成验收。

本次结果：175 项自动化测试通过（891 个断言），类型检查和构建通过，图片至云端视频的浏览器回归 7 组通过。当前硅基流动视频连接的模型目录请求返回
HTTP 200，目录包含 `MiniMaxAI/MiniMax-H3`。浏览器结果保存在 `.cache/image-creation-validation/result.json`。
