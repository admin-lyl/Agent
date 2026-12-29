import {z} from "zod";
import {createH3Client} from "./h3Client";
import {modelRequest} from "./modelText";
import {probeH3Public} from './h3Public';
import {
    adapters,
    customImageJsonAdapter,
    modelError,
    normalizeBaseUrl,
    providerSchema,
    restoreMaskedHeaders,
    type ModelStore,
    type ResolvedModel,
    type TaskType
} from "./modelStore";

export function draftConnection(store: ModelStore, body: Record<string, any>): ResolvedModel {
    const old = body.providerId ? store.provider(z.string().parse(body.providerId)) : undefined;
    const config = providerSchema.parse({...old, ...body.draft, ...body});
    const adapterType = z.string().parse(body.adapterType);
    const descriptor = adapters.find(adapter => adapter.id === adapterType && adapter.implemented);
    if (!descriptor) throw modelError("ADAPTER_UNSUPPORTED", "接口尚未支持");
    const saved = old ? store.connection(old.id) : undefined;
    const modelKey = z.string().max(200).optional().parse(body.modelKey) || "";
    const params = z.record(z.string(), z.unknown()).default({}).parse(body.params || {});
    return {
        provider: {
            ...config,
            id: old?.id || "draft",
            models: [],
            credentialConfigured: !!config.credential,
            credentialMasked: ""
        },
        model: {
            id: "draft",
            providerId: old?.id || "draft",
            displayName: modelKey || "检测",
            modelKey,
            enabled: true,
            routes: []
        },
        route: {id: "draft", taskType: descriptor.taskType as TaskType, adapterType, params, enabled: true},
        baseUrl: normalizeBaseUrl(config.baseUrl),
        credential: config.credentialAction === "replace" ? config.credential || "" : config.credentialAction === "clear" ? "" : saved?.credential || "",
        headers: restoreMaskedHeaders(config.headers, saved?.headers || {}),
    };
}

export type ConnectionCheck = {
    endpoint: "passed" | "failed";
    authentication: "passed" | "not-applicable" | "unknown";
    model: "passed" | "unknown" | "failed";
    ready?: boolean;
    message: string;
    checkedAt: number;
};

export async function probeConnection(model: ResolvedModel, timeoutMs = 10_000): Promise<ConnectionCheck> {
    const common = {checkedAt: Date.now()};
    const signal = AbortSignal.timeout(timeoutMs);
    if (model.route.adapterType === 'h3-public-video') return probeH3Public(model, signal);
    if (model.route.adapterType === "comfyui-h3-video") {
        const health = await createH3Client({baseUrl: model.baseUrl}).health(signal);
        return {
            ...health, ...common,
            endpoint: health.reachable ? "passed" : "failed",
            authentication: "not-applicable",
            model: health.ready ? "passed" : "failed",
            message: health.error || "H3 服务、工作流节点和模型已就绪"
        };
    }
    if (model.route.adapterType === "comfyui-checkpoint-image") {
        const stats = await modelRequest(model, "system_stats", undefined, {signal});
        if (!stats.system) throw modelError("SERVICE_MISMATCH", "此地址没有返回 ComfyUI 服务信息");
        const nodes = await modelRequest(model, "object_info", undefined, {signal});
        const required = ["CheckpointLoaderSimple", "CLIPTextEncode", "EmptyLatentImage", "KSampler", "VAEDecode", "SaveImage"];
        const missing = required.filter(name => !nodes[name]);
        const checkpoints = nodes.CheckpointLoaderSimple?.input?.required?.ckpt_name?.[0];
        const found = Array.isArray(checkpoints) && checkpoints.includes(model.model.modelKey);
        const ready = !missing.length && found;
        return {
            ...common, endpoint: "passed", authentication: "not-applicable", model: ready ? "passed" : "unknown", ready,
            message: missing.length ? `缺少图片工作流节点：${missing.join("、")}` : ready ? "ComfyUI 和所选 checkpoint 已就绪" : "ComfyUI 已连接，请从服务读取并选择已有的 checkpoint"
        };
    }
    if (model.route.adapterType === "local-qwen-storyboard") {
        // A login page (or any HTML fallback with status 200) is not a working API.
        // Some versions expose model configuration; H3 LongVideo Plus exposes
        // health and education info instead, and serves HTML for unknown paths.
        let config: Record<string, any> = {};
        const keyQuery = model.credential ? `?key=${encodeURIComponent(model.credential)}` : "";
        try {
            config = await modelRequest(model, "api/config" + keyQuery, undefined, {signal});
        } catch (error) {
            if ((error as { status?: number }).status !== 404) throw error;
        }
        const settings = config.data || config.config || config;
        if (!(settings.models || settings.model || settings.text_model || settings.llm || settings.providers || settings.defaults)) {
            let health: Record<string, any> = {};
            try {
                health = await modelRequest(model, "health", undefined, {signal});
            } catch (error) {
                if ((error as { status?: number }).status !== 404) throw error;
            }
            if (health.ok === true && health.service === "H3 LongVideo Plus") {
                const info = await modelRequest(model, "api/education/info" + keyQuery, undefined, {signal});
                if (typeof info.text_model_ready !== "boolean") {
                    throw modelError("SERVICE_MISMATCH", "分镜服务未返回有效的本地文字模型状态");
                }
                return {
                    ...common, endpoint: "passed", authentication: model.credential ? "passed" : "not-applicable",
                    model: info.text_model_ready ? "passed" : "failed", ready: info.text_model_ready,
                    message: info.text_model_ready ? "分镜服务已连接，本地 Qwen 权重已就绪；模型将在生成时按需加载" : "分镜服务已连接，但缺少本地 Qwen 模型权重，请先在分镜服务中安装模型"
                };
            }
            const schema = await modelRequest(model, "openapi.json" + keyQuery, undefined, {signal});
            if (!schema.paths?.["/api/storyboard"]?.post || !Object.entries(schema.paths || {}).some(([path, value]) => path.startsWith("/api/storyboard/{") && (value as {
                get?: unknown
            }).get)) {
                throw modelError("SERVICE_MISMATCH", "未识别为受支持的 Qwen 分镜服务；通用 Qwen / Ollama 服务请使用 OpenAI 兼容接口");
            }
        }
        return {
            ...common,
            endpoint: "passed",
            authentication: model.provider.authType === "none" ? "not-applicable" : "passed",
            model: "unknown",
            message: "分镜服务已连接；实际模型能力将在首次分析或规划时验证"
        };
    }
    if (model.route.adapterType === customImageJsonAdapter) {
        const path = String(model.route.params.probePath ?? "health").replace(/^\/+/, "");
        await modelRequest(model, path, undefined, {signal});
        return {
            ...common,
            endpoint: "passed",
            authentication: model.provider.authType === "none" ? "not-applicable" : "passed",
            model: "unknown",
            message: "自定义 JSON 图片服务已连接（检测 " + path + "）；保存和连接检测不会发起生成"
        };
    }
    const data = await modelRequest(model, "models", undefined, {signal});
    if (!Array.isArray(data.data)) throw modelError("SERVICE_MISMATCH", "服务未返回有效的模型目录，请检查接口类型和 API 地址（通常需包含 /v1）");
    return {
        ...common,
        endpoint: "passed",
        authentication: model.provider.authType === "none" ? "not-applicable" : "passed",
        model: "unknown",
        message: "连接与认证成功。模型目录不代表生成能力，保存后可在项目中主动发起生成。"
    };
}
