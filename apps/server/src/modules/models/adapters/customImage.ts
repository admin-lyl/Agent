import {customImageJsonDefaults, customImageJsonAdapter, modelError, type ResolvedModel} from '../modelStore';
import {connectionHeaders, modelRequest} from '../modelText';
import type {MediaJobInput} from '../modelMedia';
import type {MediaAdapterContext, PreparedImageSubmission} from './types';

function pathParts(path: unknown) {
    if (typeof path !== "string" || !path.trim()) return [];
    return path.trim().replace(/\[(\d+)\]/g, ".$1").split(".").map(part => part.trim()).filter(Boolean);
}

function readPath(value: unknown, path: unknown): unknown {
    const parts = pathParts(path);
    let current = value;
    for (const part of parts) {
        if (current === null || current === undefined || (typeof current !== "object" && !Array.isArray(current))) return undefined;
        current = (current as Record<string, unknown>)[part];
    }
    return current;
}

function setPath(target: Record<string, unknown>, path: unknown, value: unknown) {
    const parts = pathParts(path);
    if (!parts.length || value === undefined) return;
    if (parts.some(part => ["__proto__", "constructor", "prototype"].includes(part))) throw modelError("INVALID_MAPPING", "自定义图片请求字段映射无效");
    let current = target;
    for (const part of parts.slice(0, -1)) {
        const next = current[part];
        if (!next || typeof next !== "object" || Array.isArray(next)) current[part] = {};
        current = current[part] as Record<string, unknown>;
    }
    current[parts[parts.length - 1]!] = value;
}

function customImageBody(model: ResolvedModel, input: MediaJobInput) {
    const config = model.route.params as Record<string, any>;
    const fields = {...customImageJsonDefaults.requestFields, ...(config.requestFields && typeof config.requestFields === "object" ? config.requestFields : {})} as Record<string, unknown>;
    const fixed = {...customImageJsonDefaults.fixedParams, ...(config.fixedParams && typeof config.fixedParams === "object" ? config.fixedParams : {})} as Record<string, unknown>;
    const parameterDefaults = {...customImageJsonDefaults.parameterDefaults, ...(config.parameterDefaults && typeof config.parameterDefaults === "object" ? config.parameterDefaults : {})} as Record<string, unknown>;
    const params = input.params || {};
    const body: Record<string, unknown> = Object.fromEntries(Object.entries(fixed).filter(([key]) => !["__proto__", "constructor", "prototype"].includes(key)));
    const values: Record<string, unknown> = {
        prompt: input.prompt,
        negativePrompt: params.negativePrompt ?? config.negativePrompt ?? "",
        width: params.width,
        height: params.height,
        steps: params.steps ?? parameterDefaults.steps ?? config.steps ?? fixed.steps ?? 40,
        guidanceScale: params.guidanceScale ?? parameterDefaults.guidanceScale ?? config.guidanceScale ?? fixed.guidanceScale ?? 4,
        seed: params.seed ?? parameterDefaults.seed ?? config.seed ?? fixed.seed ?? -1,
        model: model.model.modelKey,
    };
    for (const [name, path] of Object.entries(fields)) setPath(body, path, values[name]);
    return body;
}

function normalizeCustomImageResult(model: ResolvedModel, result: Record<string, any>) {
    const config = model.route.params as Record<string, any>;
    const base64Path = Object.hasOwn(config, "responseBase64Path") ? config.responseBase64Path : "image_base64";
    const urlPath = Object.hasOwn(config, "responseUrlPath") ? config.responseUrlPath : "url";
    const base64 = base64Path ? readPath(result, base64Path) : undefined;
    const url = urlPath ? readPath(result, urlPath) : undefined;
    if (typeof base64 === "string" && base64.trim()) {
        const value = base64.trim().replace(/^data:image\/[^;]+;base64,/i, "");
        return {data: [{b64_json: value, mimeType: String(config.responseMimeType || "image/png")}]};
    }
    if (typeof url === "string" && url.trim()) return {
        data: [{
            url: url.trim(),
            mimeType: String(config.responseMimeType || "image/png")
        }]
    };
    throw modelError("OUTPUT_MISSING", "自定义图片接口未返回有效的 Base64 或图片 URL", 502);
}


export async function prepareCustomImage(context: MediaAdapterContext): Promise<PreparedImageSubmission> {
    const {model, effectiveInput} = context;
    const endpoint = String(model.route.params.endpoint || 'api/generate').replace(/^\/+/, '');
    const body = customImageBody(model, effectiveInput);
    const parameters = Object.fromEntries(Object.entries(body).filter((entry): entry is [string, string | number] =>
        entry[0] !== 'prompt' && (typeof entry[1] === 'string' || typeof entry[1] === 'number')));
    return {kind: 'image', countFromSavedAssets: true,
        imageRequest: {adapterType: customImageJsonAdapter, endpoint, submittedAt: Date.now(), parameters},
        async execute(beforeDispatch) {
            beforeDispatch();
            const result = await modelRequest(model, endpoint, body, {operation: 'media'});
            return normalizeCustomImageResult(model, result);
        }
    };
}

export function customImageDownload(model: ResolvedModel, value: string) {
    const base = new URL(model.baseUrl + '/');
    const candidate = /^https?:\/\//i.test(value) ? new URL(value) : new URL(base.href + value.replace(/^\/+/, ''));
    const inBasePath = base.pathname === '/' || candidate.pathname === base.pathname || candidate.pathname.startsWith(base.pathname.endsWith('/') ? base.pathname : base.pathname + '/');
    if (candidate.origin !== base.origin || !inBasePath || !['http:', 'https:'].includes(candidate.protocol))
        throw modelError('UNSAFE_OUTPUT_URL', '图片下载地址不在当前模型服务范围内', 502);
    return {url: candidate, headers: connectionHeaders(model)};
}
