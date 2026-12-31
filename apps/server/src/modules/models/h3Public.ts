import {modelError, normalizeBaseUrl, type ResolvedModel} from './modelStore';
import {modelRequest, redact} from './modelText';

export const h3PublicModelKey = 'h3-public-video';
export const h3PollIntervalMs = 5_000;
export const h3PollTimeoutMs = 2 * 60 * 60 * 1000;
export const h3PublicRatios = ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'];

export function h3PublicParams(input: Record<string, unknown>, config: Record<string, unknown>) {
    const values = {...config, ...input};
    const number = (name: string, fallback: number, min: number, max: number, integer = false) => {
        const value = Number(values[name] ?? fallback);
        if (!Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value))) {
            throw modelError('PARAMETER_UNSUPPORTED', `H3 公网视频 ${name} 需为 ${min}～${max}${integer ? ' 的整数' : ''}`);
        }
        return value;
    };
    const ratio = String(values.ratio ?? '16:9');
    if (!h3PublicRatios.includes(ratio)) throw modelError('PARAMETER_UNSUPPORTED', 'H3 公网视频不支持当前画面比例');
    const quantization = String(values.quantization ?? 'fp8');
    if (!['fp8', '8bit'].includes(quantization)) throw modelError('PARAMETER_UNSUPPORTED', 'H3 公网视频量化仅支持 fp8 或 8bit');
    const disableAudio = values.disableAudio ?? true;
    if (typeof disableAudio !== 'boolean') throw modelError('PARAMETER_UNSUPPORTED', 'disableAudio 必须为 true 或 false');
    const duration = number('duration', 5, 3, 15, true);
    return {
        ...input, duration, targetDuration: duration, ratio, quantization,
        steps: number('steps', 8, 1, 20, true), megapixels: number('megapixels', 0.4, 0.1, 2.1),
        fps: number('fps', 24, 12, 24, true), disableAudio,
        continuityMode: 'cut', clipToRequestedSeconds: true,
        ...(values.seed !== undefined ? {seed: number('seed', 0, 0, Number.MAX_SAFE_INTEGER, true)} : {}),
    };
}

export function h3PublicPayload(prompt: string, params: Record<string, unknown>, jobId: string) {
    return {
        manualMode: true, globalPrompt: '', shots: [{prompt, seconds: params.duration}],
        settings: {
            quantization: params.quantization, steps: params.steps, segmentSeconds: params.duration,
            megapixels: params.megapixels, aspectRatio: params.ratio, fps: params.fps,
            continuityMode: 'cut', clipToRequestedSeconds: true, disableAudio: params.disableAudio,
            filenamePrefix: `xiaof_${jobId}`, ...(params.seed !== undefined ? {seed: params.seed} : {}),
        },
    };
}

export function h3PublicMessage(model: ResolvedModel, result: Record<string, any>, fallback: string) {
    const value = result.error?.message || result.error || result.message;
    return redact(typeof value === 'string' ? value : fallback, [model.credential, ...Object.values(model.headers)]);
}

export async function submitH3Public(model: ResolvedModel, payload: ReturnType<typeof h3PublicPayload>) {
    let result: Record<string, any>;
    try {
        result = await modelRequest(model, 'api/generate', payload);
    } catch (error) {
        // A gateway error can arrive after the service accepted the GPU job. Never replay it.
        if (Number((error as {
            status?: number
        }).status) >= 500) Object.assign(error as object, {submissionUncertain: true});
        throw error;
    }
    if (result?.ok === false) throw modelError('PROVIDER_REJECTED', h3PublicMessage(model, result, 'H3 公网服务拒绝了生成请求'), 400);
    if (result?.ok !== true || typeof result.job_id !== 'string' || !result.job_id.trim()) {
        throw Object.assign(modelError('SUBMISSION_UNKNOWN', 'H3 公网服务未返回有效的 job_id；请核对远端任务，避免重复生成', 502), {submissionUncertain: true});
    }
    return result.job_id;
}

// Downloads carry credentials: allow only the configured origin, including HTTP self-hosted services.
// /h3/api/... is origin-relative; /api/... is relative to the configured service prefix.
export function h3PublicVideoUrl(baseUrl: string, value: unknown) {
    if (typeof value !== 'string' || !value.trim()) throw modelError('OUTPUT_MISSING', 'H3 公网服务未返回视频下载地址', 502);
    const base = new URL(normalizeBaseUrl(baseUrl) + '/');
    let url: URL;
    try {
        const path = value.trim();
        url = new URL(path.startsWith('/api/') ? path.slice(1) : path, base);
    } catch {
        throw modelError('UNSAFE_OUTPUT_URL', 'H3 公网服务返回的视频地址无效', 502);
    }
    if (url.origin !== base.origin || url.username || url.password || !['http:', 'https:'].includes(url.protocol)) {
        throw modelError('UNSAFE_OUTPUT_URL', 'H3 视频下载地址必须与配置的服务同源，请检查服务的公网地址配置', 502);
    }
    return url;
}

export async function probeH3Public(model: ResolvedModel, signal: AbortSignal) {
    const health = await modelRequest(model, 'health', undefined, {signal});
    if (health?.ok !== true) throw modelError('SERVICE_MISMATCH', '此地址未返回有效的 H3 服务健康信息');
    // /health is public. Check a protected endpoint as well to validate the access key.
    const result = await modelRequest(model, 'api/defaults', undefined, {signal});
    if (!result || result.ok === false) throw modelError('SERVICE_MISMATCH', h3PublicMessage(model, result || {}, 'H3 默认配置不可用'));
    const defaults = result.settings || result.defaults?.settings || result.defaults || result;
    if (!defaults || !['fp8', '8bit'].includes(defaults.quantization)) {
        throw modelError('SERVICE_MISMATCH', '服务未返回 H3 视频默认配置，请检查 API 地址（保留 /h3，不加 /v1）');
    }
    return {
        endpoint: 'passed' as const,
        authentication: model.provider.authType === 'none' ? 'not-applicable' as const : 'passed' as const,
        model: 'unknown' as const,
        message: 'H3 公网服务与认证已连接；模型推理能力需通过生成验证。当前支持文字生成视频。',
        checkedAt: Date.now()
    };
}
