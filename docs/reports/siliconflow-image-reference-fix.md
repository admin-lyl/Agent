# SiliconFlow 图片参考输入修复

此前 `siliconflow-image` 的参考图上限固定为 0，Agent 和画布会在请求供应商之前返回 `REFERENCE_UNSUPPORTED`，连 Qwen 图片编辑模型也无法使用参考图。

现在按具体型号检查能力，并通过 SiliconFlow 自己的 JSON 协议传输图片：

| 模型 | 图片输入 | 尺寸 |
| --- | --- | --- |
| `Qwen/Qwen-Image` | 无，负责纯文字生成 | 使用 Qwen 推荐尺寸 |
| `Qwen/Qwen-Image-Edit` | 1 张必需参考图 | 跟随参考图，不发送 `image_size` |
| `Qwen/Qwen-Image-Edit-2509` | 1–3 张必需参考图 | 跟随参考图，不发送 `image_size` |
| `Kwai-Kolors/Kolors` | 0–1 张参考图 | 使用 Kolors 推荐尺寸 |

SiliconFlow 统一调用 `POST /images/generations`，参考图按顺序放入 `images: [{ url: "data:image/png;base64,..." }]`。这里不使用 OpenAI 的 multipart `image[]` 或 `/images/edits`。图片真实字节仅用于传输，任务继续保存项目内引用；数量超限、缺失编辑原图和蒙版不兼容会在提交前拒绝。

Agent 图片模型选“自动”时，先尝试项目默认模型，再优先检查同一供应商连接下的其他已配置模型。因此默认 Qwen-Image 可负责无参考图资产，有参考图时切换到同一连接下的 Qwen-Image-Edit-2509。显式指定模型仍会遵守指定值，不会偷偷替换。

推荐设置：视觉理解使用可用的 `Qwen/Qwen3-VL-32B-Instruct`，图片自动选择 Qwen 文生图/编辑模型，视频使用 `MiniMaxAI/MiniMax-H3`。图片编辑的输出尺寸由模型和参考图决定，不能将界面中的固定比例当成远端实际输出尺寸。

对于已经上传的产品或场景图，可采用“直接复用资产”，让镜头重复引用同一原图时按实际 URL 去重。Qwen-Image-Edit-2509 最多 3 张图，程序不会静默丢弃超出的参考图。

## 验证

- 参考图字节及顺序、JSON 端点、编辑尺寸字段缺省、参考图数量校验、任务幂等和本地引用持久化测试。
- Agent 混合生成无参考资产、带参考分镜，再提交视频首帧并合成的完整隔离测试。
- 自动路由优先使用默认连接中的编辑模型，同时保留显式模型选择的测试。
- 81 项相关回归测试、前后端类型检查和生产构建通过。
- 真实视觉调用成功识别上传的商品图；Qwen-Image-Edit-2509 使用两张参考图生成图片并落盘；该图片作为 MiniMax H3 首帧生成视频并落盘。ffprobe 确认视频为 H.264、640×640、24 fps，容器时长 5.167 秒。
- 真实接口验证结果保存在本地 `data/verification/result.json` 和 `data/verification/vision-result.json`，不包含 API Key；模型目录检查不能代替实际生成验收。

官方协议依据：[图片生成接口](https://docs.siliconflow.cn/docs/api/images-generations-post)、[视频提交接口](https://docs.siliconflow.cn/docs/api/video-submit-post)、[多模态输入](https://docs.siliconflow.cn/docs/userguide/capabilities/multimodal-vision)。
