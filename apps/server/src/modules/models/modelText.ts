import {z} from "zod";
import {setTimeout as delay} from 'node:timers/promises';
import {modelError, normalizeBaseUrl, type ResolvedModel} from "./modelStore";
import {textModelSupportsImages} from '@h3-video/shared/creationAttachments';
import type {TextImage} from '../assets/creationAttachments';

export function redact(message: string, values: string[]) {
    let result = message;
    for (const value of values.filter(Boolean)) result = result.replaceAll(value, "••••••");
    return result.replace(/data:image\/[a-z0-9.+-]+;base64,[a-z0-9+/=]+/gi, "[图片数据已隐藏]").replace(/Bearer\s+\S+/gi, "Bearer ••••••").replace(/([?&](?:key|token|api_key)=)[^&\s]+/gi, "$1••••••").slice(0, 2000);
}

export function connectionHeaders(model: ResolvedModel) {
    const headers: Record<string, string> = {...model.headers, "Content-Type": "application/json"};
    if (model.provider.authType === "bearer" && model.credential) headers.Authorization = "Bearer " + model.credential;
    if (model.provider.authType === "anthropic-api-key" && model.credential) {
        headers["x-api-key"] = model.credential;
        headers["anthropic-version"] = "2023-06-01";
    }
    return headers;
}

export async function modelRequest(model: ResolvedModel, path: string, body?: unknown, options: {
    method?: string;
    signal?: AbortSignal;
    timeoutMs?: number;
    operation?: 'text' | 'media'
} = {}) {
    const base = normalizeBaseUrl(model.baseUrl);
    const url = base + "/" + path.replace(/^\/+/, "");
    const timeoutMs = options.timeoutMs ?? model.provider.timeoutMs;
    const controller = AbortSignal.timeout(timeoutMs);
    const method = (options.method || (body === undefined ? "GET" : "POST")).toUpperCase();
    const safeToRetry = method === "GET" || method === "HEAD";
    const headers = connectionHeaders(model);
    if (body instanceof FormData) for (const key of Object.keys(headers)) if (key.toLowerCase() === 'content-type') delete headers[key];
    // Bun's default five-minute socket idle timeout can interrupt non-streaming
    // text replies before their configured deadline. The signal still enforces
    // that deadline and user cancellation, including while reading the body.
    const init: RequestInit = {
        method,
        headers,
        body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body),
        signal: options.signal ? AbortSignal.any([options.signal, controller]) : controller,
        redirect: "error",
        ...(options.operation === 'text' || options.operation === 'media' ? {timeout: false} : {})
    };
    const connectionFailure = (error: unknown) => {
        if (options.operation === 'text') {
            if (options.signal?.aborted) return modelError('TEXT_CANCELLED', '已停止等待本次文本回复', 499);
            const name = model.model.displayName || model.model.modelKey;
            const dnsFailure = isDnsFailure(error);
            const timedOut = controller.aborted || /TimeoutError|timed out|ETIMEDOUT|UND_ERR_CONNECT_TIMEOUT/i.test(connectionErrorDetails(error));
            const reason = controller.aborted ? `等待超过 ${timeoutMs / 1000} 秒，未收到完整回复` : timedOut ? '连接超时，未收到完整回复' : connectionErrorMessage(error);
            const guidance = dnsFailure
                ? '请检查运行应用的电脑的网络、DNS 或代理，并在「管理模型连接」中检测连接；增加文本等待时长无法解决域名解析失败。'
                : timedOut ? '请先检测模型连接；连接正常时可减少输入、关闭模型思考模式，或更换文本模型。确需长回复时可调整文本等待时长。'
                    : '请在「管理模型连接」中检测连接，检查服务地址、网络或代理后重新发送。';
            return Object.assign(modelError(dnsFailure ? 'TEXT_DNS_FAILED' : timedOut ? 'TEXT_TIMEOUT' : 'TEXT_CONNECTION_FAILED', redact(
                `文本模型「${name}」${reason}。${guidance}`,
                [model.credential, ...Object.values(model.headers)],
            ), timedOut ? 504 : 502), timedOut ? {timeoutSource: controller.aborted ? 'request_deadline' : 'connection'} : {});
        }
        return Object.assign(
            modelError(safeToRetry ? "CONNECTION_FAILED" : "SUBMISSION_UNKNOWN", redact(
                connectionErrorMessage(error) + (safeToRetry ? "" : "；提交结果不确定，请先核对远端任务，避免重复生成"),
                [model.credential, ...Object.values(model.headers)],
            ), 502),
            {submissionUncertain: !safeToRetry},
        );
    };
    let response: Response | undefined;
    // A lost response does not prove that a generation request was rejected.
    for (let attempt = 0; attempt < 2; attempt++) {
        try {
            response = await fetch(url, init);
            break;
        } catch (error) {
            // DNS failure happens before submission. Other POST failures may have lost
            // an accepted response, so never replay them (or a failed response body).
            const retryable = attempt === 0 && !options.signal?.aborted && !controller.aborted
                && ((safeToRetry && (isConnectionReset(error) || isDnsFailure(error))) || (options.operation === 'text' && isDnsFailure(error)));
            if (retryable) {
                try {
                    await delay(300, undefined, {signal: init.signal!});
                } catch (abort) {
                    throw connectionFailure(abort);
                }
                continue;
            }
            throw connectionFailure(error);
        }
    }
    if (!response) throw modelError("CONNECTION_FAILED", "模型服务连接失败", 502);
    let text: string;
    try {
        text = await response.text();
    } catch (error) {
        throw connectionFailure(error);
    }
    if (text.length > 64 * 1024 * 1024) throw modelError("RESPONSE_TOO_LARGE", "模型响应过大", 502);
    let result: Record<string, any>;
    try {
        result = JSON.parse(text);
    } catch {
        result = {message: text};
    }
    if (!response.ok) {
        const code = response.status === 401 || response.status === 403 ? "AUTH_FAILED" : response.status === 429 ? "RATE_LIMITED" : response.status === 402 ? "INSUFFICIENT_BALANCE" : "PROVIDER_ERROR";
        const htmlErrorPage = /text\/html/i.test(response.headers.get("content-type") || "") || /^\s*(?:<!doctype html|<html)\b/i.test(text);
        const detail = htmlErrorPage
            ? /502\s+Bad Gateway/i.test(text)
                ? "网关无法连接上游服务，请检查公网隧道及后端服务是否在线"
                : "供应商返回了 HTML 错误页而非 API 响应，请检查服务网关"
            : String(result.error?.message || result.message || text.slice(0, 500));
        throw modelError(code, redact("模型服务 HTTP " + response.status + "：" + detail, [model.credential, ...Object.values(model.headers)]), response.status >= 500 ? 502 : response.status);
    }
    return result;
}

function connectionErrorDetails(error: unknown): string {
    const messages: string[] = [], seen = new Set<unknown>();
    for (let current = error; current && !seen.has(current) && seen.size < 5;) {
        seen.add(current);
        if (typeof current !== 'object') {
            messages.push(String(current));
            break;
        }
        const item = current as { name?: unknown; message?: unknown; code?: unknown; cause?: unknown };
        messages.push([item.name, item.code, item.message].filter(Boolean).join(' '));
        current = item.cause;
    }
    return messages.join(': ');
}

function isDnsFailure(error: unknown) {
    return /\bENOTFOUND\b|\bEAI_AGAIN\b|getaddrinfo.*(?:failed|not found)/i.test(connectionErrorDetails(error));
}

function isConnectionReset(error: unknown) {
    const message = connectionErrorDetails(error);
    return /ECONNRESET|ECONNREFUSED|EPIPE|socket connection was closed|connection closed|other side closed/i.test(message);
}

function connectionErrorMessage(error: unknown) {
    const message = connectionErrorDetails(error);
    if (isDnsFailure(error)) return "模型服务域名解析失败（DNS），请检查服务地址、网络、DNS 或代理：" + message;
    if (/ECONNRESET|socket connection was closed|connection closed|other side closed/i.test(message)) return "模型服务连接被重置";
    if (/ECONNREFUSED/i.test(message)) return "模型服务拒绝连接，请检查服务地址与端口";
    return "模型服务连接失败：" + message;
}

export function executionSource(model: ResolvedModel, stage: string) {
    return {
        textMode: "model",
        providerId: model.provider.id,
        providerName: model.provider.name,
        modelId: model.model.id,
        modelKey: model.model.modelKey,
        adapterType: model.route.adapterType,
        stage
    };
}

function modelTextValue(value: unknown, depth = 0): string {
    if (value == null) return "";
    if (typeof value === "string") return value.trim();
    if (typeof value === "number" || typeof value === "boolean") return String(value);
    if (depth >= 4) return "";
    if (Array.isArray(value)) return value.map(item => modelTextValue(item, depth + 1)).filter(Boolean).join("；");
    if (typeof value === "object") return Object.entries(value)
        .map(([key, item]) => {
            const text = modelTextValue(item, depth + 1);
            return text ? key + "：" + text : "";
        })
        .filter(Boolean)
        .join("；");
    return "";
}

const modelString = z.preprocess(value => modelTextValue(value), z.string());
const modelStringArray = z.preprocess(value => {
    const items = Array.isArray(value) ? value : [value];
    return items.map(item => modelTextValue(item)).filter(Boolean);
}, z.array(z.string()));

export function structuredOutputError(stage: string, issues: z.ZodError["issues"]) {
    const fields = [...new Set(issues.map(issue => issue.path.map(String).join(".") || "根对象"))].slice(0, 5);
    return modelError("STRUCTURED_OUTPUT_INVALID", "模型返回的" + stage + "数据无法识别，请重试。请检查返回字段：" + fields.join("、"), 502);
}

export const generatedAnalysisSchema = z.object({
    detected: z.object({
        title: modelString.optional(),
        targetDuration: z.preprocess(value => typeof value === "string" ? Number.parseFloat(value) : value, z.number().positive().max(120)).optional(),
        shotCount: z.coerce.number().int().min(1).max(24).optional(),
        ratio: modelString.optional(),
        style: modelString.optional(),
        pace: modelString.optional(),
        characters: modelString.optional(),
        bgm: modelString.optional(),
        ambience: modelString.optional(),
        voice: modelString.optional(),
        subtitleStyle: modelString.optional(),
        paceDetail: modelString.optional(),
        visualInstructions: modelStringArray.optional(),
    }),
    storyBible: z.object({
        premise: modelString,
        characters: modelString,
        setting: modelString,
        visualRules: modelString,
    }).optional(),
});

export async function generateStructuredText(model: ResolvedModel, instruction: string, input: unknown, options: {
    role?: string;
    images?: TextImage[];
    signal?: AbortSignal;
    timeoutMs?: number
} = {}) {
    const images = options.images || [];
    if (images.length && !textModelSupportsImages({
        ...model.model,
        routes: [model.route]
    })) throw modelError('VISION_UNSUPPORTED', '当前文字模型不支持识图，请更换支持识图的模型，或关闭「使用图片参考」');
    const settings = model.route.params;
    const requestOptions = {operation: 'text' as const, signal: options.signal, timeoutMs: options.timeoutMs};
    const system = (options.role ?? "你是专业的视频创作助手。") + "只输出一个完整 JSON 对象，不输出 Markdown、解释或推理。用户明确写出的分镜、时长、画面文字和字幕必须保留。" + instruction;
    let text = "";
    if (model.route.adapterType === "anthropic-messages") {
        const content = images.length ? [{
            type: 'text',
            text: JSON.stringify(input)
        }, ...images.map(image => ({
            type: 'image',
            source: {type: 'base64', media_type: image.mimeType, data: image.data}
        }))] : JSON.stringify(input);
        const result = await modelRequest(model, "messages", {
            model: model.model.modelKey,
            max_tokens: Number(settings.maxTokens) || 4096,
            system,
            messages: [{
                role: "user",
                content
            }], ...(settings.temperature !== undefined ? {temperature: settings.temperature} : {})
        }, requestOptions);
        text = (result.content || []).filter((block: any) => block.type === "text").map((block: any) => block.text).join("");
    } else if (model.route.adapterType === "openai-chat") {
        const content = images.length ? [{
            type: 'text',
            text: JSON.stringify(input)
        }, ...images.map(image => ({
            type: 'image_url',
            image_url: {url: `data:${image.mimeType};base64,${image.data}`}
        }))] : JSON.stringify(input);
        const result = await modelRequest(model, "chat/completions", {
            model: model.model.modelKey,
            stream: false,
            messages: [{role: "system", content: system}, {
                role: "user",
                content
            }], ...siliconFlowThinkingParams(model), ...(settings.temperature !== undefined ? {temperature: settings.temperature} : {}), ...(settings.maxTokens ? {max_tokens: settings.maxTokens} : {}), ...(settings.jsonMode ? {response_format: {type: "json_object"}} : {})
        }, requestOptions);
        const responseContent = result.choices?.[0]?.message?.content;
        text = typeof responseContent === "string" ? responseContent : Array.isArray(responseContent) ? responseContent.map((part: any) => part.text || "").join("") : "";
    } else throw modelError("ADAPTER_UNSUPPORTED", "当前模型不能通过通用文本接口调用");
    try {
        const data = JSON.parse(text.trim().replace(/^~~~(?:json)?\s*|~~~$/g, "").replace(/^```(?:json)?\s*|```$/g, ""));
        if (!data || Array.isArray(data) || typeof data !== "object") throw Error();
        return data as Record<string, any>;
    } catch {
        throw modelError("STRUCTURED_OUTPUT_INVALID", "模型未返回有效 JSON，请重试或手动更换模型", 502);
    }
}

export function siliconFlowThinkingParams(model: ResolvedModel) {
    // Keep vendor extensions away from other OpenAI-compatible providers.
    const hostname = new URL(model.baseUrl).hostname;
    if (model.provider.providerType !== 'siliconflow' && !['api.siliconflow.cn', 'api.siliconflow.com'].includes(hostname)) return {};
    const settings = model.route.params;
    const configured = settings.enableThinking ?? settings.enable_thinking;
    // Hybrid Qwen models can spend the entire request deadline on hidden reasoning.
    // Dedicated Thinking models keep their provider defaults unless configured.
    const hybridQwen = /^(?:Pro\/)?Qwen\/Qwen3(?:[.-]|$)/i.test(model.model.modelKey) && !/thinking/i.test(model.model.modelKey);
    const enabled = typeof configured === 'boolean' ? configured : hybridQwen ? false : undefined;
    const budget = settings.thinkingBudget ?? settings.thinking_budget;
    return {
        ...(enabled !== undefined ? {enable_thinking: enabled} : {}),
        ...(enabled === true && typeof budget === 'number' && Number.isInteger(budget) && budget >= 128 && budget <= 32768 ? {thinking_budget: budget} : {})
    };
}

export const generatedShotSchema = z.object({
    title: modelString.default("镜头"),
    script: modelString.optional(),
    prompt: modelString.optional(),
    videoPrompt: modelString.optional(),
    duration: z.coerce.number().positive().max(120).optional(),
    camera: modelString.default("中景"),
    narration: modelString.default(""),
    startState: modelString.optional(),
    endState: modelString.optional(),
    action: modelString.optional(),
    narrationRole: modelString.optional(),
    subtitle: modelString.optional(),
    overlayText: modelString.optional(),
    audioCue: modelString.optional(),
    transition: modelString.optional(),
    screenText: modelString.optional(),
    location: modelString.optional(),
    storyBeat: modelString.optional(),
    continuityFrom: modelString.optional(),
    continuityNotes: modelString.optional(),
}).passthrough().refine(shot => !!(shot.script || shot.videoPrompt || shot.prompt), "镜头必须包含脚本或提示词");
const modelShots = z.preprocess(value => {
    if (Array.isArray(value)) return value;
    if (value && typeof value === "object") {
        const record = value as Record<string, unknown>;
        const looksLikeShot = ["script", "prompt", "videoPrompt", "title"].some(key => key in record);
        return looksLikeShot ? [record] : Object.values(record);
    }
    return value;
}, z.array(generatedShotSchema).min(1).max(24));
export const generatedPlanSchema = z.object({
    title: modelString.default("分镜规划"),
    shots: modelShots,
    storyBible: z.object({
        premise: modelString,
        characters: modelString,
        setting: modelString,
        visualRules: modelString
    }).optional()
}).passthrough();
export const planningInstruction = '用户输入可以是任意自然语言、列表或表格，不得因其写法而拒绝。输出一个 JSON 对象：{title,storyBible:{premise,characters,setting,visualRules},shots:[{title,script,videoPrompt,duration,camera,narration,startState,action,endState}]}。文本语义字段可以使用字符串或字符串数组；script 为可读脚本，videoPrompt 为生成视频的画面描述。按要求的镜头数量返回；duration 为成片秒数。';
export const analysisInstruction = '理解任意形式的用户创作文字、列表或表格，不得因其写法而拒绝。输出一个 JSON 对象：{detected:{title,targetDuration,shotCount,ratio,style,pace,characters,bgm,ambience,voice,subtitleStyle,visualInstructions},storyBible:{premise,characters,setting,visualRules}}。文本语义字段可以使用字符串或字符串数组；targetDuration 是总秒数，shotCount 为1到24的整数，ratio 为16:9/9:16/1:1/4:3/3:4，pace 为快节奏/标准/舒缓。';

