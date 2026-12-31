import {customImageJsonAdapter, type TaskType} from "./modelStore";

type Capability = { taskType: TaskType; adapterType: string; modelHint: string; modelKey?: string };
export type ConnectionPreset = {
    id: string; name: string; providerType: string; baseUrl: string;
    location: "cloud" | "local" | "self-hosted"; authType: "bearer" | "anthropic-api-key" | "none";
    capabilities: Capability[];
};
const chat = (modelHint: string): Capability => ({taskType: "text", adapterType: "openai-chat", modelHint});
export const connectionPresets: ConnectionPreset[] = [
    {
        id: "openai",
        name: "OpenAI",
        providerType: "openai",
        baseUrl: "https://api.openai.com/v1",
        location: "cloud",
        authType: "bearer",
        capabilities: [chat("填写账户可用的文本模型 ID"), {
            taskType: "image",
            adapterType: "openai-images",
            modelHint: "填写支持 Images API 的模型 ID"
        }]
    },
    {
        id: "siliconflow",
        name: "硅基流动",
        providerType: "siliconflow",
        baseUrl: "https://api.siliconflow.cn/v1",
        location: "cloud",
        authType: "bearer",
        capabilities: [chat("从目录中选择文本模型"), {
            taskType: "image",
            adapterType: "siliconflow-image",
            modelHint: "从目录中选择图片模型"
        }, {taskType: "video", adapterType: "siliconflow-video", modelHint: "填写支持视频生成的模型 ID"}]
    },
    {
        id: "deepseek",
        name: "DeepSeek",
        providerType: "deepseek",
        baseUrl: "https://api.deepseek.com/v1",
        location: "cloud",
        authType: "bearer",
        capabilities: [chat("例如 deepseek-chat")]
    },
    {
        id: "moonshot",
        name: "Kimi / Moonshot",
        providerType: "moonshot",
        baseUrl: "https://api.moonshot.cn/v1",
        location: "cloud",
        authType: "bearer",
        capabilities: [chat("填写账户可用的 Kimi 模型 ID")]
    },
    {
        id: "anthropic",
        name: "Claude / Anthropic",
        providerType: "anthropic",
        baseUrl: "https://api.anthropic.com/v1",
        location: "cloud",
        authType: "anthropic-api-key",
        capabilities: [{
            taskType: "text",
            adapterType: "anthropic-messages",
            modelHint: "填写账户可用的 Claude 模型 ID"
        }]
    },
    {
        id: "openai-compatible",
        name: "OpenAI 兼容服务",
        providerType: "custom",
        baseUrl: "",
        location: "cloud",
        authType: "bearer",
        capabilities: [chat("填写服务提供的文本模型 ID"), {
            taskType: "image",
            adapterType: "openai-images",
            modelHint: "需兼容 /images/generations 接口"
        }]
    },
    {
        id: "custom-image-json",
        name: "自定义同步 JSON 图片",
        providerType: "custom-image-json",
        baseUrl: "",
        location: "cloud",
        authType: "bearer",
        capabilities: [{
            taskType: "image",
            adapterType: customImageJsonAdapter,
            modelHint: "填写页面服务中的模型名称；默认不发送 model 字段"
        }]
    },
    {
        id: "ollama",
        name: "Ollama",
        providerType: "ollama",
        baseUrl: "http://127.0.0.1:11434/v1",
        location: "local",
        authType: "none",
        capabilities: [chat("读取已下载的文本模型，例如 qwen3:8b")]
    },
    {
        id: "lm-studio",
        name: "LM Studio",
        providerType: "lm-studio",
        baseUrl: "http://127.0.0.1:1234/v1",
        location: "local",
        authType: "none",
        capabilities: [chat("先在 LM Studio 中加载模型并启动本地服务")]
    },
    {
        id: "comfyui-h3",
        name: "本地 H3 / ComfyUI",
        providerType: "comfyui",
        baseUrl: "http://127.0.0.1:8188",
        location: "local",
        authType: "none",
        capabilities: [{
            taskType: "video",
            adapterType: "comfyui-h3-video",
            modelKey: "minimax-h3-local",
            modelHint: "MiniMax H3"
        }]
    },
    {
        id: "comfyui-image",
        name: "本地 ComfyUI 图片",
        providerType: "comfyui",
        baseUrl: "http://127.0.0.1:8188",
        location: "local",
        authType: "none",
        capabilities: [{
            taskType: "image",
            adapterType: "comfyui-checkpoint-image",
            modelHint: "读取并选择已有的 checkpoint"
        }]
    },
    {
        id: "qwen-storyboard",
        name: "本地 Qwen 分镜服务",
        providerType: "qwen",
        baseUrl: "http://127.0.0.1:8399",
        location: "local",
        authType: "none",
        capabilities: [{
            taskType: "text",
            adapterType: "local-qwen-storyboard",
            modelKey: "qwen-storyboard",
            modelHint: "Qwen 分镜服务"
        }]
    },
    {
        id: "h3-public",
        name: "H3 公网视频",
        providerType: "h3-public",
        baseUrl: "",
        location: "self-hosted",
        authType: "bearer",
        capabilities: [{
            taskType: "video",
            adapterType: "h3-public-video",
            modelKey: "h3-public-video",
            modelHint: "H3 公网视频（文字生成）"
        }]
    },
];
