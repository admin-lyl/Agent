import {createHash, randomUUID} from "node:crypto";
import {z} from "zod";
import {createH3Client, type ComfyFile} from "./h3Client";
import {
    customImageJsonAdapter,
    customImageJsonDefaults,
    modelError,
    type ModelStore,
    type ResolvedModel
} from "./modelStore";
import {connectionHeaders, modelRequest, redact} from "./modelText";
import {
    h3PublicMessage,
    h3PublicParams,
    h3PublicPayload,
    h3PublicVideoUrl,
    h3PollIntervalMs,
    h3PollTimeoutMs,
    submitH3Public
} from './h3Public';
import type {GenerationFailureDetails} from "@h3-video/shared/generationTasks";
import {imageCapability, defaultImageParams, imageParamsError, imageSize} from "@h3-video/shared/imageGeneration";
import {imageResultInfo, type ImageRequestInfo} from "@h3-video/shared/imageResults";
import {
    generationInputs,
    referenceError,
    videoInputCapability,
    type InputNode,
    type InputEdge
} from '@h3-video/shared/canvasInputs';
import {
    videoResolutionChoices,
    videoResolutionError,
    defaultVideoResolution
} from '@h3-video/shared/resolutionProfiles';
import {inspectFrame, probeMedia} from '../media/mediaMetadata';
import {readProjectAsset} from '../project/projectAssets';
import type {MediaMetadata, FirstFrameInfo} from '@h3-video/shared/videoPresentation';
import type {CanvasAssetSnapshot} from '@h3-video/shared/canvasAssets';

const imageReferenceSchema = z.object({
    url: z.string().trim().min(1).max(4096),
    name: z.string().trim().max(255).optional(),
    sourceNodeId: z.string().optional()
});

export const mediaJobInputSchema = z.object({
    clientRequestId: z.string().trim().min(8).max(128),
    taskType: z.enum(["image", "video"]),
    modelId: z.string().trim().min(1).max(128).optional(),
    projectId: z.string().trim().min(1).max(128),
    canvasId: z.string().trim().min(1).max(128),
    nodeId: z.string().trim().min(1).max(128),
    prompt: z.string().trim().max(12_000),
    params: z.record(z.string(), z.unknown()).default({}),
    firstFrame: z.object({
        url: z.string().trim().min(1).max(4096),
        name: z.string().trim().max(255).optional()
    }).optional(),
    lastFrame: imageReferenceSchema.optional(),
    images: z.array(imageReferenceSchema).max(16).optional(),
    mask: imageReferenceSchema.optional(),
    useCanvasInputs: z.boolean().optional(),
    freezeReferences: z.boolean().optional(),
    previewSignature: z.string().max(128).optional(),
    firstFrameFraming: z.object({
        fitMode: z.enum(['cover', 'contain']),
        cropX: z.number().min(0).max(1).optional(),
        cropY: z.number().min(0).max(1).optional()
    }).optional(),
}).refine(input => !!input.prompt || input.useCanvasInputs, '请填写生成提示词');
export type MediaJobInput = z.infer<typeof mediaJobInputSchema> & { assetBindingSnapshot?: CanvasAssetSnapshot };

// Process-local authority supplied by trusted callers, never parsed from HTTP input.
type SubmissionControl = { sourceJobId?: string; signal?: AbortSignal; beforeDispatch?: () => void };

type Project = { id: string; directory: string };
type StoredJob = ReturnType<ModelStore["findJob"]> & Record<string, any>;
type MediaOptions = {
    readCanvas?: (projectId: string, canvasId: string) => { nodes: InputNode[]; edges: InputEdge[] };
    resolveCanvasMedia?: (input: MediaJobInput, document: { nodes: InputNode[]; edges: InputEdge[] }) => MediaJobInput;
    store: ModelStore;
    findProject: (id: string) => Project | null;
    readReference: (projectId: string, reference: { url: string; name?: string }) => Promise<{
        content: Buffer;
        name: string
    }>;
    writeAsset: (project: Project, canvasId: string, nodeId: string, name: string, content: Buffer) => Promise<string>;
    onVideoReady?: (projectId: string, url: string) => void;
    assertCanvasReady?: (projectId: string, canvasId: string) => void;
};

const terminal = new Set(["succeeded", "failed", "cancelled", "detached", "submission_unknown"]);
const dimensions: Record<string, [number, number]> = {
    "16:9": [1024, 576], "9:16": [576, 1024], "1:1": [1024, 1024], "4:3": [1024, 768], "3:4": [768, 1024],
};

// Encode the locked project asset only for transport; persist its local reference.
function siliconFlowReference(content: Buffer, label = '云端首帧') {
    if (!content.length || content.length > 20 * 1024 * 1024) {
        throw modelError("REFERENCE_SIZE_INVALID", `${label}图片为空或超过应用的 20 MB 传输上限，请压缩图片后重试`, 413);
    }
    const mime = content.length >= 24 && content.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) ? "image/png"
        : content.length >= 4 && content[0] === 0xff && content[1] === 0xd8 && content[2] === 0xff ? "image/jpeg"
            : content.length >= 12 && content.toString("ascii", 0, 4) === "RIFF" && content.toString("ascii", 8, 12) === "WEBP" ? "image/webp" : undefined;
    if (!mime) throw modelError("REFERENCE_FORMAT_UNSUPPORTED", `${label}需要 PNG、JPEG 或 WebP 图片，请转换格式后重试`, 415);
    return {url: `data:${mime};base64,${content.toString("base64")}`, role: "first_frame"};
}

function fingerprint(input: MediaJobInput, model: ResolvedModel) {
    return createHash("sha256").update(JSON.stringify({
        ...input,
        modelId: model.model.id,
        route: model.route.id
    })).digest("hex");
}

export function prepareMediaInput(input: MediaJobInput, model: ResolvedModel): MediaJobInput {
    const references = input.taskType === 'image' ? input.images || [] : [input.firstFrame, input.lastFrame].filter(Boolean);
    if (input.taskType === 'image' && (input.firstFrame || input.lastFrame) || input.taskType === 'video' && input.images?.length) throw modelError('REFERENCE_INVALID', '图片引用类型与生成模式不匹配');
    if (input.lastFrame && !input.firstFrame) throw modelError('REFERENCE_INVALID', '请先指定首帧，再添加尾帧');
    const invalid = referenceError(model.route.adapterType, model.model.modelKey, input.taskType, references.length, model.route.params);
    if (invalid) throw modelError('REFERENCE_UNSUPPORTED', invalid);
    if (input.mask && (input.taskType !== 'image' || input.images?.length !== 1 || model.route.adapterType !== 'openai-images' || !/^gpt-image/i.test(model.model.modelKey))) throw modelError('MASK_UNSUPPORTED', '局部重绘与扩图需要一张原图和支持蒙版编辑的 GPT 图片模型');
    const params = {...input.params};
    const config = model.route.params;
    if (input.taskType === "image") {
        const capability = imageCapability({modelKey: model.model.modelKey, routes: [{...model.route, enabled: true}]});
        const selected = {...defaultImageParams(capability), ...params};
        const error = imageParamsError(capability, selected);
        if (error) throw modelError("PARAMETER_UNSUPPORTED", error);
        if (capability.sizeFromReference) {
            Object.assign(params, selected, {ratioSource: 'reference'});
            delete params.size;
            delete params.width;
            delete params.height;
        } else {
            const size = imageSize(capability, selected);
            const [width, height] = size.split("x").map(Number);
            if ((params.size !== undefined && params.size !== size) || (params.width !== undefined && params.width !== width) || (params.height !== undefined && params.height !== height)) throw modelError("PARAMETER_UNSUPPORTED", "图片尺寸与所选比例、分辨率不一致");
            Object.assign(params, selected, {size, width, height});
        }
        if (model.route.adapterType === "comfyui-checkpoint-image" && params.seed === undefined) params.seed = Number.parseInt(createHash('sha256').update(input.clientRequestId).digest('hex').slice(0, 8), 16);
    }
    if (input.taskType === "video") {
        const profile = {modelKey: model.model.modelKey, routes: [{...model.route, enabled: true}]};
        const requestedResolution = String(params.resolution || config.resolution || defaultVideoResolution(profile));
        const resolution = requestedResolution === 'model-default' && model.route.adapterType === 'siliconflow-video' ? defaultVideoResolution(profile) : requestedResolution;
        const resolutionError = videoResolutionError(profile, resolution, String(params.ratio || config.ratio || '16:9'));
        if (resolutionError) throw modelError('PARAMETER_UNSUPPORTED', resolutionError);
        const selectedResolution = videoResolutionChoices(profile, String(params.ratio || config.ratio || '16:9')).find(item => item.id === resolution)!;
        params.resolution = resolution;
        if (model.route.adapterType === 'h3-public-video') return {
            ...input, params: h3PublicParams({
                ...params,
                ...(selectedResolution.megapixels ? {megapixels: selectedResolution.megapixels} : {})
            }, config)
        };
        const requested = Number(params.duration || config.duration || 5);
        if (!Number.isFinite(requested) || requested <= 0 || requested > 120) throw modelError("PARAMETER_UNSUPPORTED", "视频时长必须在 0 至 120 秒范围内");
        const durations = (Array.isArray(config.durations) ? config.durations.map(Number) : model.route.adapterType === "comfyui-h3-video" ? [5, 10, 15] : []).filter(Number.isFinite).sort((a, b) => a - b);
        const effective = durations.length ? durations.find(value => value >= requested) : requested;
        if (!effective) throw modelError("PARAMETER_UNSUPPORTED", "所选模型不能生成足够长的视频，请缩短时长或更换模型");
        params.targetDuration = requested;
        params.duration = effective;
        if (model.route.adapterType === "comfyui-h3-video" && params.fps !== undefined && Number(params.fps) !== 24) throw modelError("PARAMETER_UNSUPPORTED", "本地 H3 只支持 24 fps");
        if (model.route.adapterType === "siliconflow-video") {
            if (!Number.isInteger(effective) || effective < 5 || effective > 15) throw modelError("PARAMETER_UNSUPPORTED", "硅基流动视频时长需为 5 至 15 秒的整数");
            if (!["480p", "768p"].includes(String(params.resolution))) throw modelError("PARAMETER_UNSUPPORTED", "硅基流动视频分辨率仅支持 480p 或 768p");
            params.ratio = String(params.ratio || config.ratio || "16:9");
            if (!input.firstFrame && !["1:1", "3:4", "4:3", "9:16", "16:9", "21:9"].includes(String(params.ratio))) throw modelError("PARAMETER_UNSUPPORTED", "硅基流动不支持当前视频比例");
            params.ratioSource = input.firstFrame ? "firstFrame" : "parameter";
        }
    }
    if (Array.isArray(config.ratios) && !config.ratios.includes(params.ratio || "16:9")) throw modelError("PARAMETER_UNSUPPORTED", "所选模型不支持当前画面比例");
    return {...input, params};
}

function projectAssetUrl(projectId: string, path: string) {
    return `/api/projects/${encodeURIComponent(projectId)}/assets?path=${encodeURIComponent(path)}`;
}

function imageWorkflow(input: MediaJobInput, model: ResolvedModel, reference?: ComfyFile) {
    const params = model.route.params;
    const [width, height] = dimensions[String(input.params.ratio || params.ratio || "1:1")] || dimensions["1:1"]!;
    const checkpoint = String(params.checkpoint || model.model.modelKey);
    const seed = Number.isInteger(input.params.seed) ? Number(input.params.seed) : Math.floor(Math.random() * 0xffffffff);
    const node = (class_type: string, inputs: Record<string, unknown>) => ({class_type, inputs});
    const graph: Record<string, { class_type: string; inputs: Record<string, unknown> }> = {
        "1": node("CheckpointLoaderSimple", {ckpt_name: checkpoint}),
        "2": node("CLIPTextEncode", {text: input.prompt, clip: ["1", 1]}),
        "3": node("CLIPTextEncode", {
            text: String(input.params.negativePrompt || params.negativePrompt || ""),
            clip: ["1", 1]
        }),
        "4": node("EmptyLatentImage", {
            width: Number(input.params.width || width),
            height: Number(input.params.height || height),
            batch_size: Math.min(4, Math.max(1, Number(input.params.count || 1)))
        }),
        "5": node("KSampler", {
            model: ["1", 0],
            positive: ["2", 0],
            negative: ["3", 0],
            latent_image: ["4", 0],
            seed,
            steps: Number(input.params.steps || params.steps || 24),
            cfg: Number(input.params.cfg || params.cfg || 7),
            sampler_name: String(params.sampler || "euler"),
            scheduler: String(params.scheduler || "normal"),
            denoise: 1
        }),
        "6": node("VAEDecode", {samples: ["5", 0], vae: ["1", 2]}),
        "7": node("SaveImage", {images: ["6", 0], filename_prefix: `H3-Video/image-${Date.now()}`}),
    };
    if (reference) {
        graph['8'] = node('LoadImage', {image: [reference.subfolder, reference.filename].filter(Boolean).join('/')});
        graph['9'] = node('ImageScale', {
            image: ['8', 0],
            upscale_method: 'lanczos',
            width: Number(input.params.width || width),
            height: Number(input.params.height || height),
            crop: 'center'
        });
        graph['10'] = node('VAEEncode', {pixels: ['9', 0], vae: ['1', 2]});
        graph['11'] = node('RepeatLatentBatch', {samples: ['10', 0], amount: Number(input.params.count || 1)});
        graph['5']!.inputs.latent_image = ['11', 0];
        graph['5']!.inputs.denoise = Math.min(0.95, Math.max(0.05, Number(input.params.denoise ?? 0.65)));
    }
    return graph;
}

function findFiles(value: unknown, extensions: RegExp): ComfyFile[] {
    if (!value || typeof value !== "object") return [];
    const record = value as Record<string, unknown>;
    const own: ComfyFile[] = typeof record.filename === "string" && extensions.test(record.filename)
        ? [{
            filename: record.filename,
            subfolder: typeof record.subfolder === "string" ? record.subfolder : "",
            type: typeof record.type === "string" ? record.type : "output"
        }]
        : [];
    return [...own, ...Object.values(record).flatMap(child => Array.isArray(child) ? child.flatMap(item => findFiles(item, extensions)) : findFiles(child, extensions))];
}

// Some compatible services return the same outputs under both keys. Merge valid
// entries so an empty/truncated alias never hides results, without counting a
// mirrored URL or payload as another generated image.
function imageResultRows(result: Record<string, any>) {
    const rows: Array<{ url?: string; b64_json?: string; mimeType?: string }> = [];
    const seen = new Set<string>();
    for (const row of [...(Array.isArray(result.images) ? result.images : []), ...(Array.isArray(result.data) ? result.data : [])]) {
        if (!row || typeof row !== "object") continue;
        const key = typeof row.b64_json === "string" && row.b64_json.trim() ? `base64:${row.b64_json}`
            : typeof row.url === "string" && row.url.trim() ? `url:${row.url}` : undefined;
        if (!key || seen.has(key)) continue;
        seen.add(key);
        rows.push(row);
    }
    return rows;
}

function requestedImageCount(job: StoredJob) {
    const count = Number(job.effectiveParams?.count ?? job.inputSnapshot?.params?.count ?? 1);
    return Number.isInteger(count) && count > 0 ? count : 1;
}

function isSequentialSiliconImage(job: StoredJob) {
    return job.taskType === "image" && (job.routeSnapshot?.adapterType || job.imageAdapter) === "siliconflow-image"
        && /^(?:Qwen\/Qwen-Image(?:-Edit(?:-2509)?)?|Kwai-Kolors\/Kolors)$/i.test(job.routeSnapshot?.modelKey || job.imageModelKey || "");
}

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

function publicJob(job: StoredJob) {
    if (!job) throw modelError("JOB_NOT_FOUND", "任务不存在", 404);
    const imageResult = job.taskType === "image" && job.status === "succeeded"
        ? job.imageResult || imageResultInfo(requestedImageCount(job), job.remoteImageResult ? imageResultRows(job.remoteImageResult).length : (job.assets || []).length, (job.assets || []).length)
        : undefined;
    return {
        jobId: job.id,
        clientRequestId: job.clientRequestId,
        taskType: job.taskType,
        modelId: job.modelId,
        status: job.status,
        remoteJobId: job.remoteJobId,
        assets: job.assets || [],
        effectiveParams: job.effectiveParams,
        errorCode: job.errorCode,
        error: job.error,
        createdAt: job.createdAt,
        updatedAt: job.updatedAt,
        runStartedAt: job.runStartedAt,
        elapsedMs: job.elapsedMs,
        finishedAt: job.finishedAt,
        prompt: job.inputSnapshot?.prompt,
        params: job.inputSnapshot?.params,
        taskControlled: job.taskControlled === true,
        inputReferences: {
            images: job.inputSnapshot?.images || [],
            firstFrame: job.inputSnapshot?.firstFrame,
            lastFrame: job.inputSnapshot?.lastFrame
        },
        assetBindingSnapshot: job.inputSnapshot?.assetBindingSnapshot as CanvasAssetSnapshot | undefined,
        firstFrameInfo: job.firstFrameInfo as FirstFrameInfo | undefined,
        ...(job.imageRequest ? {imageRequest: job.imageRequest} : {}),
        ...(imageResult ? {imageResult} : {}),
        ...(job.sequentialImages ? {
            imageProgress: {
                completed: (job.assets || []).length,
                total: requestedImageCount(job)
            }, imageRequests: job.imageRequests || []
        } : {}),
        canCompleteImages: !job.dispatchGuarded && isSequentialSiliconImage(job) && ["succeeded", "failed"].includes(job.status) && job.imageInFlight === undefined && (job.assets || []).length < requestedImageCount(job),
    };
}

function safeRemoteUrl(value: string) {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    if (url.protocol !== "https:" || host === "localhost" || host === "::1" || /^127\./.test(host) || /^10\./.test(host)
        || /^192\.168\./.test(host) || /^169\.254\./.test(host) || /^172\.(1[6-9]|2\d|3[01])\./.test(host)) {
        throw modelError("UNSAFE_OUTPUT_URL", "供应商返回了不允许下载的结果地址", 502);
    }
    return url;
}

export function createModelMedia(options: MediaOptions) {
    options.store.db.exec('CREATE INDEX IF NOT EXISTS model_jobs_node ON model_jobs(nodeId)');
    const active = new Map<string, Promise<unknown>>();
    const submitting = new Set<string>();
    // A restarted process cannot know whether an interrupted POST reached its provider.
    for (const row of options.store.db.query("SELECT id FROM model_jobs WHERE status='submitting'").all() as {
        id: string
    }[]) {
        options.store.updateJob(row.id, "submission_unknown", {
            errorCode: "SUBMISSION_UNKNOWN",
            error: "应用在提交期间退出，结果尚未确认；请先核对远端任务或停止跟踪"
        });
    }
    let pendingOperations = 0;

    async function track<T>(work: () => Promise<T>) {
        pendingOperations++;
        try {
            return await work();
        } finally {
            pendingOperations--;
        }
    }

    const readJob = (id: string) => options.store.findJob(id) as StoredJob;
    const update = (id: string, status: string, data: Record<string, unknown> = {}) => {
        const current = readJob(id);
        // A late polling/materialization result must not restart a detached task.
        if (current && ["cancelled", "detached"].includes(current.status)) return current;
        if (current?.status === "failed" && current.errorCode === "LOCAL_SERVICE_STOPPED") return current;
        const updated = options.store.updateJob(id, status, status === 'succeeded' ? {
            ...data,
            error: undefined,
            errorCode: undefined
        } : data) as StoredJob;
        if (updated.status === "succeeded" && updated.taskType === "video") {
            for (const asset of updated.assets || []) {
                try {
                    if (asset.url) options.onVideoReady?.(updated.projectId, asset.url);
                } catch (error) {
                    console.warn("视频已保存，抽帧入队失败：", error);
                }
            }
        }
        return updated;
    };
    const resolveForJob = (job: StoredJob) => {
        const model = options.store.resolve(job.modelId, job.taskType, job.projectId, true);
        const snapshot = job.routeSnapshot;
        if (snapshot) {
            model.baseUrl = snapshot.baseUrl;
            model.model = {...model.model, modelKey: snapshot.modelKey};
            model.route = {
                ...model.route,
                id: snapshot.routeId || model.route.id,
                adapterType: snapshot.adapterType,
                params: snapshot.params
            };
        }
        return model;
    };

    function finishImage(job: StoredJob, assets: Awaited<ReturnType<typeof materializeImageResult>>, returnedCount: number) {
        return update(job.id, "succeeded", {
            assets,
            imageResult: imageResultInfo(requestedImageCount(job), returnedCount, assets.length),
            remoteImageResult: undefined,
        });
    }

    async function persistBytes(job: StoredJob, bytes: Buffer, contentType = "application/octet-stream", index = 0) {
        if (bytes.byteLength > 100 * 1024 * 1024) throw modelError("OUTPUT_TOO_LARGE", "生成结果超过 100MB，无法保存", 502);
        const project = options.findProject(job.projectId);
        if (!project) throw modelError("PROJECT_NOT_FOUND", "任务所属项目不存在", 404);
        const extension = contentType.includes("png") ? ".png" : contentType.includes("jpeg") ? ".jpg" : contentType.includes("webp") ? ".webp" : contentType.includes("mp4") ? ".mp4" : job.taskType === "video" ? ".mp4" : ".png";
        const path = await options.writeAsset(project, job.canvasId, job.nodeId, `generated-${index}${extension}`, bytes);
        let metadata: MediaMetadata | undefined;
        if (job.taskType === 'video') {
            try {
                metadata = await probeMedia((await readProjectAsset(project.directory, path)).absolute);
            } catch {
                metadata = {status: 'failed', error: '视频已保存，实际尺寸和时长暂未读取，可在预览中重试'};
            }
        }
        return {
            assetId: randomUUID(),
            kind: job.taskType,
            url: projectAssetUrl(project.id, path),
            mimeType: contentType,
            size: bytes.byteLength, ...(metadata ? {metadata} : {})
        };
    }

    async function responseBytes(response: Response) {
        const length = Number(response.headers.get("content-length") || 0);
        if (!response.ok || !response.body) throw modelError("OUTPUT_DOWNLOAD_FAILED", `读取生成结果失败：HTTP ${response.status}`, 502);
        if (length > 100 * 1024 * 1024) throw modelError("OUTPUT_TOO_LARGE", "生成结果超过 100MB，无法保存", 502);
        const bytes = Buffer.from(await response.arrayBuffer());
        if (bytes.byteLength > 100 * 1024 * 1024) throw modelError("OUTPUT_TOO_LARGE", "生成结果超过 100MB，无法保存", 502);
        return {bytes, contentType: response.headers.get("content-type")?.split(";")[0] || "application/octet-stream"};
    }

    function imageContentType(contentType: string, bytes: Buffer) {
        if (contentType.startsWith("image/")) return contentType;
        if (contentType && !/octet-stream|binary/i.test(contentType)) return undefined;
        if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return "image/png";
        if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
        if (bytes.length >= 12 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP") return "image/webp";
        if (bytes.length >= 6 && (bytes.toString("ascii", 0, 6) === "GIF87a" || bytes.toString("ascii", 0, 6) === "GIF89a")) return "image/gif";
        return undefined;
    }

    async function materializeComfy(job: StoredJob, model: ResolvedModel, files: ComfyFile[]) {
        const assets = [];
        for (let index = 0; index < files.length; index++) {
            const file = files[index]!;
            const url = new URL("view", model.baseUrl + "/");
            url.searchParams.set("filename", file.filename);
            url.searchParams.set("subfolder", file.subfolder || "");
            url.searchParams.set("type", file.type || "output");
            const response = await fetch(url, {
                headers: model.headers,
                redirect: "error",
                signal: AbortSignal.timeout(model.provider.timeoutMs)
            });
            const result = await responseBytes(response);
            assets.push(await persistBytes(job, result.bytes, result.contentType, index));
        }
        return assets;
    }

    // 部分对象存储/CDN 会用 application/octet-stream 返回 mp4，这里用 ISO BMFF 的 ftyp box 兜底判断，
    // 避免把真实视频当成"供应商结果不是视频"丢掉。
    function looksLikeVideo(contentType: string, bytes: Buffer) {
        if (contentType.startsWith("video/")) return true;
        if (contentType && !/octet-stream|binary/i.test(contentType)) return false;
        return bytes.length > 12 && bytes.subarray(4, 8).toString("latin1") === "ftyp";
    }

    async function materializeH3Public(job: StoredJob, model: ResolvedModel) {
        const url = h3PublicVideoUrl(model.baseUrl, job.h3VideoUrl);
        const response = await fetch(url, {
            headers: connectionHeaders(model),
            redirect: 'error',
            signal: AbortSignal.timeout(300_000)
        });
        const output = await responseBytes(response);
        if (!looksLikeVideo(output.contentType, output.bytes)) throw modelError('OUTPUT_TYPE_INVALID', 'H3 公网服务的下载结果不是视频', 502);
        return [await persistBytes(job, output.bytes, output.contentType.startsWith('video/') ? output.contentType : 'video/mp4')];
    }

    async function materializeImageResult(job: StoredJob, result: Record<string, any>, offset = 0) {
        const rows = imageResultRows(result);
        if (!rows.length) throw modelError("OUTPUT_MISSING", "图片服务未返回生成结果", 502);
        const assets = [];
        for (let index = 0; index < rows.length; index++) {
            const row = rows[index] || {};
            if (typeof row.b64_json === "string" && row.b64_json.trim()) {
                const bytes = Buffer.from(row.b64_json, "base64");
                const contentType = imageContentType(String(row.mimeType || "application/octet-stream"), bytes);
                if (!contentType) throw modelError("OUTPUT_TYPE_INVALID", "接口返回的 Base64 不是可识别的图片", 502);
                assets.push(await persistBytes(job, bytes, contentType, index + offset));
            } else if (typeof row.url === "string") {
                const custom = job.routeSnapshot?.adapterType === customImageJsonAdapter;
                const model = custom ? resolveForJob(job) : undefined;
                let url: URL;
                let headers: HeadersInit | undefined;
                if (custom && model) {
                    const base = new URL(model.baseUrl + "/");
                    const candidate = /^https?:\/\//i.test(row.url)
                        ? new URL(row.url)
                        : new URL(base.href + row.url.replace(/^\/+/, ""));
                    const inBasePath = base.pathname === "/" || candidate.pathname === base.pathname || candidate.pathname.startsWith(base.pathname.endsWith("/") ? base.pathname : base.pathname + "/");
                    if (candidate.origin !== base.origin || !inBasePath || !["http:", "https:"].includes(candidate.protocol)) {
                        throw modelError("UNSAFE_OUTPUT_URL", "图片下载地址不在当前模型服务范围内", 502);
                    }
                    url = candidate;
                    headers = connectionHeaders(model);
                } else url = safeRemoteUrl(row.url);
                const response = await fetch(url, {headers, redirect: "error", signal: AbortSignal.timeout(120_000)});
                const output = await responseBytes(response);
                const contentType = imageContentType(output.contentType, output.bytes);
                if (!contentType) throw modelError("OUTPUT_TYPE_INVALID", `供应商结果不是可识别的图片（content-type：${output.contentType || "无"}）`, 502);
                assets.push(await persistBytes(job, output.bytes, contentType, index + offset));
            }
        }
        if (!assets.length) throw modelError("OUTPUT_MISSING", "图片服务未返回可保存的图片", 502);
        return assets;
    }

    const submissionControls = new Map<string, SubmissionControl>();
    function assertDispatch(job: StoredJob) {
        options.assertCanvasReady?.(job.projectId, job.canvasId);
        const control = submissionControls.get(job.id);
        if ((job.dispatchGuarded && !control) || control?.signal?.aborted) throw modelError('MEDIA_DISPATCH_STOPPED', '此运行已停止派发；已接单结果保留，请从助手重新执行后续任务', 409);
        control?.beforeDispatch?.();
    }

    // Qwen returns one image per request; each subsequent POST needs fresh authority.
    async function runImageBatch(id: string, model: ResolvedModel): Promise<StoredJob> {
        let job = readJob(id);
        try {
            while (true) {
                job = readJob(id);
                if (["cancelled", "detached", "submission_unknown", "failed"].includes(job.status)) return job;
                const assets = job.assets || [], total = requestedImageCount(job);
                if (assets.length >= total) return finishImage(job, assets, assets.length);
                if (!options.findProject(job.projectId)) throw modelError("PROJECT_NOT_FOUND", "项目不存在，已保留生成进度", 404);
                if (job.remoteImageResult) {
                    const saved = await materializeImageResult(job, job.remoteImageResult, assets.length);
                    job = update(id, "running", {
                        assets: [...assets, ...saved],
                        remoteImageResult: undefined,
                        imageInFlight: undefined,
                        error: undefined,
                        errorCode: undefined
                    });
                    continue;
                }
                if (job.imageInFlight !== undefined) return update(id, "submission_unknown", {
                    errorCode: "SUBMISSION_UNKNOWN",
                    error: "上一次图片请求的结果尚未确认，已保留完成的图片，请核对远端任务"
                });
                const params = job.effectiveParams;
                const seedBase = job.imageSeedBase ?? (Number.isInteger(params.seed) ? params.seed : Math.floor(Math.random() * 1_000_000_000));
                const parameters = {
                    model: model.model.modelKey, ...(params.size ? {image_size: params.size} : {}),
                    batch_size: 1,
                    n: 1,
                    num_inference_steps: Number(params.steps || model.route.params.steps || 20),
                    guidance_scale: Number(params.guidanceScale || model.route.params.guidanceScale || 7.5),
                    seed: (Number(seedBase) + assets.length) % 10_000_000_000
                };
                const imageRequest: ImageRequestInfo = {
                    adapterType: model.route.adapterType,
                    endpoint: "images/generations",
                    submittedAt: Date.now(),
                    parameters
                };
                const images = job.inputSnapshot.images?.length ? await Promise.all(job.inputSnapshot.images.map(async (reference: {
                    url: string;
                    name?: string
                }) => {
                    const file = await options.readReference(job.projectId, reference);
                    return {url: siliconFlowReference(file.content, '云端参考图').url};
                })) : undefined;
                assertDispatch(job);
                // Persist only after async preparation, immediately before POST.
                job = update(id, "submitting", {
                    imageInFlight: assets.length, imageSeedBase: seedBase, imageRequest,
                    imageRequests: [...(job.imageRequests || []), imageRequest], imageResult: undefined
                });
                const result = await modelRequest(model, imageRequest.endpoint, {
                    ...parameters,
                    prompt: job.inputSnapshot.prompt, ...(images ? {images} : {})
                });
                if (["cancelled", "detached"].includes(readJob(id).status)) return readJob(id);
                const rows = imageResultRows(result);
                if (!rows.length) throw modelError("OUTPUT_MISSING", "本张图片未返回有效结果，已保留之前生成的图片，可补齐剩余图片", 502);
                // Cache the response before disk writes. Retrying a save never generates again.
                job = update(id, "materializing", {remoteImageResult: {images: [rows[0]]}, imageInFlight: undefined});
            }
        } catch (error) {
            job = readJob(id);
            const uncertain = (error as { submissionUncertain?: boolean }).submissionUncertain === true;
            return update(id, job.remoteImageResult ? "output_pending" : uncertain ? "submission_unknown" : "failed", {
                errorCode: (error as any)?.errorCode || "IMAGE_BATCH_FAILED",
                error: error instanceof Error ? error.message : String(error),
                ...(!uncertain ? {imageInFlight: undefined} : {}),
            });
        }
    }

    function launchImageBatch(job: StoredJob, model: ResolvedModel) {
        if (submitting.has(job.id)) return;
        submitting.add(job.id);
        void track(() => runImageBatch(job.id, model)).finally(() => submitting.delete(job.id));
    }

    function completeImages(id: string) {
        let job = readJob(id);
        if (!job) throw modelError("JOB_NOT_FOUND", "任务不存在", 404);
        if (!isSequentialSiliconImage(job)) throw modelError("ADAPTER_UNSUPPORTED", "当前模型不支持逐张补齐");
        if (job.dispatchGuarded) throw modelError('MEDIA_DISPATCH_STOPPED', '此任务由助手或制作流程控制，请从原流程继续', 409);
        if ((job.assets || []).length >= requestedImageCount(job)) return publicJob(job);
        if (submitting.has(id)) return publicJob(job);
        if (!["succeeded", "failed"].includes(job.status) || job.imageInFlight !== undefined) throw modelError("JOB_BUSY", "当前任务尚未结束或提交结果不确定，请先确认状态", 409);
        if (!options.findProject(job.projectId)) throw modelError("PROJECT_NOT_FOUND", "项目不存在", 404);
        const occupied = options.store.db.query("SELECT id FROM model_jobs WHERE nodeId=? AND id<>? AND status NOT IN ('succeeded','failed','cancelled','detached')").get(job.nodeId, id);
        if (occupied) throw modelError("NODE_BUSY", "此节点已有未完成任务", 409);
        const model = resolveForJob(job);
        job = update(id, "running", {
            sequentialImages: true,
            remoteImageResult: undefined,
            imageResult: undefined,
            error: undefined,
            errorCode: undefined
        });
        launchImageBatch(job, model);
        return publicJob(readJob(id));
    }

    function resolveInput(input: MediaJobInput): MediaJobInput {
        const document = options.readCanvas?.(input.projectId, input.canvasId);
        if (input.useCanvasInputs) {
            if (!document) throw modelError('CANVAS_UNAVAILABLE', '无法读取当前画布');
            const node = document.nodes.find(node => node.id === input.nodeId);
            if (!node || node.type !== (input.taskType === 'image' ? 'imageGeneration' : 'videoGeneration')) throw modelError('NODE_NOT_FOUND', '生成节点不存在，请重新打开画布');
            let resolved;
            try {
                resolved = generationInputs(document.nodes, document.edges, input.nodeId, input.prompt);
            } catch (error) {
                throw modelError('REFERENCE_NOT_READY', (error as Error).message);
            }
            input = {
                ...input, prompt: resolved.prompt, ...(input.taskType === 'image' ? {
                    images: resolved.images,
                    mask: resolved.mask
                } : {firstFrame: resolved.images[0], lastFrame: resolved.images[1]})
            };
            if (!input.prompt) throw modelError('PROMPT_REQUIRED', '请填写生成提示词或连接文本节点');
            if (input.taskType === 'video' && resolved.images.length > 2) throw modelError('REFERENCE_UNSUPPORTED', '视频首尾帧最多使用两张图片，请调整引用');
        }
        return document && options.resolveCanvasMedia ? options.resolveCanvasMedia(input, document) : input;
    }

    const previewSignature = (input: MediaJobInput, model: ResolvedModel) => createHash('sha256').update(JSON.stringify({
        input: {
            ...input,
            clientRequestId: 'preview',
            previewSignature: undefined
        }, modelId: model.model.id, modelKey: model.model.modelKey, route: model.route
    })).digest('hex');

    function preview(inputValue: unknown) {
        const input = resolveInput(mediaJobInputSchema.parse(inputValue));
        if (!options.findProject(input.projectId)) throw modelError('PROJECT_NOT_FOUND', '项目不存在', 404);
        const model = options.store.resolve(input.modelId, input.taskType, input.projectId),
            effective = prepareMediaInput(input, model);
        const references = (input.taskType === 'image' ? input.images || [] : [input.firstFrame, input.lastFrame].filter((ref): ref is NonNullable<typeof ref> => !!ref)).map((ref, index) => ({
            ...ref,
            role: input.taskType === 'video' ? (index === 0 ? '视频首帧' : '视频尾帧') : input.assetBindingSnapshot?.references.find(item => item.url === ref.url)?.role || '画布图片参考'
        }));
        const hasCharacter = input.assetBindingSnapshot?.references.some(reference => reference.role.includes('人物身份')) || false;
        return {
            signature: previewSignature(input, model),
            taskType: input.taskType,
            modelId: model.model.id,
            modelName: model.model.displayName,
            prompt: input.prompt,
            params: effective.params,
            references,
            assetBindingSnapshot: input.assetBindingSnapshot,
            videoInputCapability: input.taskType === 'video' ? videoInputCapability(model.route.adapterType, model.route.params) : undefined,
            videoReferenceNote: input.taskType === 'video' ? videoInputCapability(model.route.adapterType, model.route.params).description : undefined,
            characterReferenceNote: hasCharacter ? undefined : '当前生成没有绑定人物身份资产。若镜头需要固定人物形象，请先绑定人物与造型，再确认生成。'
        };
    }

    async function submit(inputValue: unknown, origin?: SubmissionControl) {
        const requestInput = mediaJobInputSchema.parse(inputValue);
        let input = requestInput;
        const project = options.findProject(input.projectId);
        if (!project) throw modelError("PROJECT_NOT_FOUND", "项目不存在", 404);
        const prior = options.store.db.query("SELECT id FROM model_jobs WHERE clientRequestId=?").get(input.clientRequestId) as {
            id: string
        } | null;
        if (prior) {
            const existing = readJob(prior.id);
            const priorModel = resolveForJob(existing);
            if (existing.requestFingerprint !== fingerprint(input, priorModel)) throw modelError("IDEMPOTENCY_CONFLICT", "同一请求标识不能提交不同的生成参数", 409);
            return publicJob(existing);
        }
        const model = options.store.resolve(input.modelId, input.taskType, input.projectId);
        if (origin?.sourceJobId) {
            // Only internal history/review actions may reuse a job's frozen inputs.
            // HTTP requests cannot supply this second argument.
            const source = readJob(origin.sourceJobId), snapshot = source?.inputSnapshot;
            if (!source || source.projectId !== input.projectId || source.canvasId !== input.canvasId || source.nodeId !== input.nodeId || source.taskType !== input.taskType || input.useCanvasInputs
                || snapshot?.firstFrame?.url !== input.firstFrame?.url || snapshot?.lastFrame?.url !== input.lastFrame?.url)
                throw modelError('HISTORY_INPUT_CHANGED', '历史任务引用不匹配，请重新准备重做', 409);
            input = {...input, freezeReferences: true};
            (input as MediaJobInput).assetBindingSnapshot = snapshot?.assetBindingSnapshot;
        } else input = resolveInput(input);
        if (input.previewSignature && input.previewSignature !== previewSignature(input, model)) throw modelError('PREVIEW_STALE', '生成输入或资产版本已变化，请重新检查提交计划', 409);
        const effectiveInput = prepareMediaInput(input, model);
        if (model.route.adapterType === 'h3-public-video') {
            const busy = options.store.db.query(`SELECT count(*) AS count
                                                 FROM model_jobs
                                                 WHERE status NOT IN ('succeeded'
                                                     , 'failed'
                                                     , 'cancelled'
                                                     , 'detached')
                                                   AND json_extract(data
                                                     , '$.routeSnapshot.adapterType')='h3-public-video'
                                                   AND json_extract(data
                                                     , '$.routeSnapshot.baseUrl')=?`).get(model.baseUrl) as {
                count: number
            };
            if (busy.count >= 3) throw modelError('RATE_LIMITED', '此 H3 公网服务已有 3 个未结束任务，请等待完成或核对远端任务后停止跟踪', 429);
        }
        const occupied = options.store.db.query("SELECT id,data FROM model_jobs WHERE nodeId=? AND status NOT IN ('succeeded','failed','cancelled','detached')").all(input.nodeId) as {
            id: string;
            data: string
        }[];
        if (occupied.some(row => {
            const data = JSON.parse(row.data);
            return data.projectId === input.projectId && data.canvasId === input.canvasId;
        })) throw modelError("NODE_BUSY", "此节点已有未完成任务，请先查询或停止跟踪原任务", 409);
        const requestFingerprint = fingerprint(requestInput, model);
        let job = options.store.createJob({
            clientRequestId: input.clientRequestId,
            providerId: model.provider.id,
            modelId: model.model.id,
            nodeId: input.nodeId,
            data: {
                taskType: input.taskType,
                projectId: input.projectId,
                canvasId: input.canvasId,
                nodeId: input.nodeId,
                inputSnapshot: input,
                effectiveParams: effectiveInput.params,
                requestFingerprint,
                dispatchGuarded: !!(origin?.signal || origin?.beforeDispatch),
                routeSnapshot: {
                    routeId: model.route.id,
                    adapterType: model.route.adapterType,
                    modelKey: model.model.modelKey,
                    baseUrl: model.baseUrl,
                    params: model.route.params
                }
            }
        }) as StoredJob;
        if (job.reused) return publicJob(readJob(job.id));
        if (origin?.signal || origin?.beforeDispatch) submissionControls.set(job.id, origin);
        submitting.add(job.id);
        try {
            let frozenFirstFrame: Buffer | undefined;
            let inspectedFirstFrame: Buffer | undefined, inspectedLastFrame: Buffer | undefined;
            // New canvas tasks own their input files. Later edits and source deletion cannot change a submitted take.
            if (input.useCanvasInputs || input.freezeReferences) {
                const snapshot = async (reference: { url: string; name?: string }, first = false) => {
                    const file = await options.readReference(project.id, reference);
                    if (first) frozenFirstFrame = file.content;
                    const path = await options.writeAsset(project, input.canvasId, input.nodeId, file.name, file.content);
                    return {...reference, url: projectAssetUrl(project.id, path)};
                };
                input = {
                    ...input,
                    useCanvasInputs: false,
                    freezeReferences: false, ...(input.firstFrame ? {firstFrame: await snapshot(input.firstFrame, true)} : {}), ...(input.lastFrame ? {lastFrame: await snapshot(input.lastFrame)} : {}),
                    ...(input.images ? {images: await Promise.all(input.images.map(reference => snapshot(reference)))} : {}), ...(input.mask ? {mask: await snapshot(input.mask)} : {})
                };
                job = update(job.id, 'submitting', {inputSnapshot: input});
            }
            if (input.taskType === 'video' && input.firstFrame) {
                const sourceUrl = input.firstFrame.url;
                try {
                    const content = frozenFirstFrame || (await options.readReference(project.id, input.firstFrame)).content;
                    inspectedFirstFrame = content;
                    const result = await inspectFrame(content, String(effectiveInput.params.ratio || '16:9'), input.firstFrameFraming);
                    if (result.bytes) {
                        inspectedFirstFrame = result.bytes;
                        const path = await options.writeAsset(project, input.canvasId, input.nodeId, 'prepared-first-frame.png', result.bytes);
                        input = {
                            ...input,
                            firstFrame: {
                                ...input.firstFrame,
                                url: projectAssetUrl(project.id, path),
                                name: 'prepared-first-frame.png'
                            }
                        };
                    }
                    // The same policy also normalizes a tail frame; both provider inputs must agree.
                    if (input.lastFrame && input.firstFrameFraming) {
                        const tail = await options.readReference(project.id, input.lastFrame);
                        inspectedLastFrame = tail.content;
                        const prepared = await inspectFrame(tail.content, String(effectiveInput.params.ratio || '16:9'), input.firstFrameFraming);
                        if (prepared.bytes) {
                            inspectedLastFrame = prepared.bytes;
                            const path = await options.writeAsset(project, input.canvasId, input.nodeId, 'prepared-last-frame.png', prepared.bytes);
                            input = {
                                ...input,
                                lastFrame: {
                                    ...input.lastFrame,
                                    url: projectAssetUrl(project.id, path),
                                    name: 'prepared-last-frame.png'
                                }
                            };
                        }
                    }
                    job = update(job.id, 'submitting', {
                        inputSnapshot: input, firstFrameInfo: {
                            sourceUrl, original: result.original,
                            ...(result.prepared ? {
                                prepared: result.prepared,
                                preparedUrl: input.firstFrame!.url,
                                framing: input.firstFrameFraming
                            } : {})
                        } satisfies FirstFrameInfo
                    });
                } catch (error) {
                    if (input.firstFrameFraming) throw modelError('FRAME_PREPARATION_FAILED', '首尾帧比例处理失败，尚未提交供应商；请检查图片或重新制作首帧');
                    job = update(job.id, 'submitting', {
                        firstFrameInfo: {
                            sourceUrl,
                            original: {status: 'failed', error: '首帧尺寸暂未读取'}
                        } satisfies FirstFrameInfo
                    });
                }
            }
            if (model.route.adapterType === 'h3-public-video') {
                assertDispatch(job);
                const remoteJobId = await submitH3Public(model, h3PublicPayload(input.prompt, effectiveInput.params, job.id));
                job = update(job.id, 'queued', {
                    remoteJobId,
                    h3DeadlineAt: Date.now() + h3PollTimeoutMs,
                    h3NextPollAt: Date.now() + h3PollIntervalMs
                });
            } else if (model.route.adapterType === "comfyui-h3-video") {
                const client = createH3Client({baseUrl: model.baseUrl});
                let firstFrame: ComfyFile | undefined;
                if (input.firstFrame) {
                    assertDispatch(job);
                    const source = inspectedFirstFrame ? {
                        content: inspectedFirstFrame,
                        name: input.firstFrame.name || 'prepared-first-frame.png'
                    } : await options.readReference(project.id, input.firstFrame);
                    firstFrame = await client.uploadImage(source.content, source.name);
                }
                let lastFrame: ComfyFile | undefined;
                if (input.lastFrame) {
                    assertDispatch(job);
                    const source = inspectedLastFrame ? {
                        content: inspectedLastFrame,
                        name: input.lastFrame.name || 'prepared-last-frame.png'
                    } : await options.readReference(project.id, input.lastFrame);
                    lastFrame = await client.uploadImage(source.content, source.name);
                }
                assertDispatch(job);
                const submitted = await client.submitVideo({
                    prompt: input.prompt,
                    ratio: String(effectiveInput.params.ratio || "16:9"),
                    resolution: String(effectiveInput.params.resolution || 'model-default'),
                    duration: Number(effectiveInput.params.duration || 5),
                    fps: 24,
                    seed: Number(input.params.seed),
                    firstFrame,
                    lastFrame
                }, undefined, undefined, () => assertDispatch(job));
                job = update(job.id, "queued", {remoteJobId: submitted.promptId});
            } else if (model.route.adapterType === "comfyui-checkpoint-image") {
                const source = input.images?.[0] ? await options.readReference(project.id, input.images[0]) : undefined;
                const reference = source ? await createH3Client({baseUrl: model.baseUrl}).uploadImage(source.content, source.name) : undefined;
                assertDispatch(job);
                const result = await modelRequest(model, "prompt", {
                    prompt: imageWorkflow(effectiveInput, model, reference),
                    client_id: randomUUID()
                });
                if (typeof result.prompt_id !== "string") throw modelError("SUBMISSION_INVALID", "ComfyUI 未返回任务 ID", 502);
                job = update(job.id, "running", {remoteJobId: result.prompt_id});
            } else if (isSequentialSiliconImage(job)) {
                job = update(job.id, "running", {sequentialImages: true});
                job = await runImageBatch(job.id, model);
            } else if (model.route.adapterType === customImageJsonAdapter) {
                const endpoint = String(model.route.params.endpoint || "api/generate").replace(/^\/+/, "");
                const body = customImageBody(model, effectiveInput);
                const parameters = Object.fromEntries(Object.entries(body).filter((entry): entry is [string, string | number] =>
                    entry[0] !== "prompt" && (typeof entry[1] === "string" || typeof entry[1] === "number")));
                const imageRequest: ImageRequestInfo = {
                    adapterType: customImageJsonAdapter,
                    endpoint,
                    submittedAt: Date.now(),
                    parameters
                };
                job = update(job.id, "submitting", {imageRequest});
                assertDispatch(job);
                const result = await modelRequest(model, endpoint, body, {operation: "media"});
                const normalized = normalizeCustomImageResult(model, result);
                // Cache the normalized output before project writes; restoring it never submits again.
                job = update(job.id, "materializing", {remoteImageResult: normalized});
                const assets = await materializeImageResult(job, normalized);
                job = finishImage(job, assets, assets.length);
            } else if (model.route.adapterType === "openai-images" || model.route.adapterType === "siliconflow-image") {
                const params = effectiveInput.params;
                let body: any = model.route.adapterType === "siliconflow-image"
                    ? {
                        model: model.model.modelKey,
                        prompt: input.prompt, ...(params.size ? {image_size: params.size} : {}),
                        num_inference_steps: Number(params.steps || model.route.params.steps || 20), ...(params.seed !== undefined ? {seed: Number(params.seed)} : {})
                    }
                    : {
                        model: model.model.modelKey,
                        prompt: input.prompt,
                        n: params.count,
                        size: params.size, ...(/^gpt-image/i.test(model.model.modelKey) ? {
                            background: params.background,
                            output_format: "png"
                        } : {response_format: "b64_json"})
                    };
                if (model.route.adapterType === 'siliconflow-image' && input.images?.length) {
                    body.images = await Promise.all(input.images.map(async reference => {
                        const file = await options.readReference(project.id, reference);
                        return {url: siliconFlowReference(file.content, '云端参考图').url};
                    }));
                }
                const parameterKeys = new Set(["model", "n", "batch_size", "size", "image_size", "num_inference_steps", "guidance_scale", "seed", "background", "output_format", "response_format"]);
                const imageRequest: ImageRequestInfo = {
                    adapterType: model.route.adapterType,
                    endpoint: model.route.adapterType === 'openai-images' && input.images?.length ? 'images/edits' : "images/generations",
                    submittedAt: Date.now(),
                    parameters: Object.fromEntries(Object.entries(body).filter((entry): entry is [string, string | number] => parameterKeys.has(entry[0]) && (typeof entry[1] === "string" || typeof entry[1] === "number"))),
                };
                if (model.route.adapterType === 'openai-images' && input.images?.length) {
                    const form = new FormData();
                    for (const [key, value] of Object.entries(body)) form.append(key, String(value));
                    for (const reference of input.images) {
                        const file = await options.readReference(project.id, reference);
                        const encoded = siliconFlowReference(file.content);
                        form.append('image[]', new Blob([new Uint8Array(file.content)], {type: encoded.url.slice(5, encoded.url.indexOf(';'))}), file.name);
                    }
                    if (input.mask) {
                        const mask = await options.readReference(project.id, input.mask);
                        if (!mask.content.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) throw modelError('MASK_INVALID', '编辑蒙版必须为带透明区域的 PNG 图片');
                        form.append('mask', new Blob([new Uint8Array(mask.content)], {type: 'image/png'}), 'mask.png');
                    }
                    body = form;
                }
                job = update(job.id, "submitting", {imageRequest});
                assertDispatch(job);
                const result = await modelRequest(model, imageRequest.endpoint, body);
                if (!imageResultRows(result).length) throw modelError("OUTPUT_MISSING", "图片服务未返回可保存的图片", 502);
                job = update(job.id, "materializing", {remoteImageResult: result});
                const assets = await materializeImageResult(job, result);
                job = finishImage(job, assets, imageResultRows(result).length);
            } else if (model.route.adapterType === "siliconflow-video") {
                const images = input.firstFrame ? [siliconFlowReference(inspectedFirstFrame || (await options.readReference(project.id, input.firstFrame)).content),
                    ...(input.lastFrame ? [{
                        ...siliconFlowReference(inspectedLastFrame || (await options.readReference(project.id, input.lastFrame)).content),
                        role: 'last_frame'
                    }] : [])] : undefined;
                assertDispatch(job);
                const result = await modelRequest(model, "video/submit", {
                    model: model.model.modelKey,
                    prompt: input.prompt,
                    duration: Number(effectiveInput.params.duration),
                    resolution: effectiveInput.params.resolution,
                    ...(images ? {images} : {ratio: effectiveInput.params.ratio}),
                    ...(input.params.seed !== undefined ? {seed: Number(input.params.seed)} : {}),
                });
                if (typeof result.requestId !== "string") throw modelError("SUBMISSION_INVALID", "SiliconFlow 未返回 requestId", 502);
                job = update(job.id, "running", {remoteJobId: result.requestId});
            } else throw modelError("ADAPTER_NOT_IMPLEMENTED", "所选媒体适配器尚未实现", 409);
            return publicJob(job);
        } catch (error) {
            const uncertain = (error as { submissionUncertain?: boolean }).submissionUncertain === true;
            if (job.status === "materializing") return publicJob(update(job.id, "output_pending", {
                errorCode: (error as any)?.errorCode || "OUTPUT_SAVE_FAILED",
                error: error instanceof Error ? error.message : String(error)
            }));
            const failed = update(job.id, uncertain ? "submission_unknown" : "failed", {
                errorCode: (error as any)?.errorCode || "MEDIA_SUBMIT_FAILED",
                error: error instanceof Error ? error.message : String(error)
            });
            // Return the persisted ID so callers can inspect or explicitly detach an uncertain job.
            if (uncertain) return publicJob(failed);
            throw error;
        } finally {
            submitting.delete(job.id);
            if (terminal.has(readJob(job.id).status)) submissionControls.delete(job.id);
        }
    }

    async function refresh(id: string) {
        let job = readJob(id);
        if (!job) throw modelError("JOB_NOT_FOUND", "任务不存在", 404);
        if (terminal.has(job.status)) return publicJob(job);
        // The POST may still be awaiting a synchronous image provider. Polling must not
        // attempt a second submission or materialize the same response concurrently.
        if (submitting.has(id)) return publicJob(job);
        if (active.has(id)) {
            await active.get(id);
            return publicJob(readJob(id));
        }
        // Preserve the last provider status and cached output for project recovery.
        // A removed project cannot receive assets; repeated downloads cannot fix it.
        if (!options.findProject(job.projectId)) return publicJob(job);
        if (job.taskType === 'video' && job.routeSnapshot?.adapterType === 'comfyui-h3-video' && job.remoteJobId
            && job.status === 'checking' && Date.now() - Number(job.createdAt) > 2 * 60 * 60 * 1000) {
            return publicJob(update(id, 'submission_unknown', {
                errorCode: 'LOCAL_STATUS_TIMEOUT',
                error: '本地 H3 任务超过两小时仍无法确认状态，已停止自动查询；请凭远端任务编号人工核对，避免重复提交'
            }));
        }
        if (job.sequentialImages) {
            launchImageBatch(job, resolveForJob(job));
            return publicJob(readJob(id));
        }
        const task = (async () => {
            const model = resolveForJob(job);
            try {
                if (model.route.adapterType === 'h3-public-video') {
                    if (job.h3VideoUrl) {
                        if (Number(job.h3NextPollAt || 0) > Date.now()) return;
                        job = update(id, 'materializing', {h3NextPollAt: Date.now() + h3PollIntervalMs});
                        job = update(id, 'succeeded', {assets: await materializeH3Public(job, model)});
                        return;
                    }
                    if (Date.now() >= Number(job.h3DeadlineAt || job.createdAt + h3PollTimeoutMs)) {
                        job = update(id, 'failed', {
                            errorCode: 'H3_POLL_TIMEOUT',
                            error: 'H3 任务查询已超过两小时，已停止轮询；远端可能仍在生成，请凭任务编号查询，避免重复提交'
                        });
                        return;
                    }
                    if (Number(job.h3NextPollAt || 0) > Date.now()) return;
                    job = update(id, job.status, {h3NextPollAt: Date.now() + h3PollIntervalMs});
                    const result = await modelRequest(model, `api/jobs/${encodeURIComponent(job.remoteJobId)}`);
                    const status = String(result?.status || '').toLowerCase();
                    if (['error', 'missing'].includes(status) || result?.ok === false) {
                        job = update(id, 'failed', {
                            errorCode: status === 'missing' ? 'REMOTE_JOB_MISSING' : 'PROVIDER_FAILED',
                            error: h3PublicMessage(model, result, status === 'missing' ? 'H3 远端任务不存在' : 'H3 视频生成失败')
                        });
                    } else if (status === 'complete') {
                        const video = Array.isArray(result.videos) ? result.videos[0] : undefined;
                        const url = h3PublicVideoUrl(model.baseUrl, video?.download_url || video?.url);
                        job = update(id, 'materializing', {
                            h3VideoUrl: url.href,
                            error: undefined,
                            errorCode: undefined
                        });
                        job = update(id, 'succeeded', {assets: await materializeH3Public(job, model)});
                    } else if (['created', 'queued', 'running'].includes(status)) {
                        job = update(id, status === 'running' ? 'running' : 'queued', {
                            error: undefined,
                            errorCode: undefined
                        });
                    } else throw modelError('STATUS_INVALID', 'H3 公网服务返回了无法识别的任务状态', 502);
                    return;
                }
                if (job.remoteImageResult) {
                    const assets = await materializeImageResult(job, job.remoteImageResult);
                    job = finishImage(job, assets, imageResultRows(job.remoteImageResult).length);
                    return;
                }
                if (job.remoteFiles?.length) {
                    const assets = await materializeComfy(job, model, job.remoteFiles);
                    job = job.taskType === "image" ? finishImage(job, assets, job.remoteFiles.length) : update(id, "succeeded", {assets});
                    return;
                }
                if (model.route.adapterType === "comfyui-h3-video") {
                    if (job.status === 'checking' && Date.now() - Number(job.createdAt) > 2 * 60 * 60 * 1000) {
                        job = update(id, 'submission_unknown', {
                            errorCode: 'LOCAL_STATUS_TIMEOUT',
                            error: '本地 H3 任务超过两小时仍无法确认状态，已停止自动查询；请凭远端任务编号人工核对，避免重复提交'
                        });
                        return;
                    }
                    const state = await createH3Client({baseUrl: model.baseUrl}).videoStatus(job.remoteJobId);
                    if (state.status === "failed") job = update(id, "failed", {
                        errorCode: "PROVIDER_FAILED",
                        error: state.error || "视频生成失败"
                    });
                    else if (state.status === "done" && state.file) {
                        job = update(id, "materializing", {remoteFiles: [state.file]});
                        const assets = await materializeComfy(job, model, [state.file]);
                        job = update(id, "succeeded", {assets});
                    } else job = update(id, state.status === "checking" || state.status === "unknown" ? "checking" : state.status === "pending" ? "queued" : "running", {error: state.error});
                } else if (model.route.adapterType === "comfyui-checkpoint-image") {
                    const history = await modelRequest(model, `history/${encodeURIComponent(job.remoteJobId)}`);
                    const remote = history[job.remoteJobId] as Record<string, unknown> | undefined;
                    const remoteStatus = remote?.status as {
                        status_str?: string;
                        completed?: boolean;
                        messages?: unknown[]
                    } | undefined;
                    if (remoteStatus?.status_str === "error") job = update(id, "failed", {
                        errorCode: "PROVIDER_FAILED",
                        error: "ComfyUI 图片生成失败，请查看服务日志"
                    });
                    else if (remoteStatus?.completed) {
                        const files = findFiles((remote?.outputs as Record<string, unknown>)?.["7"], /\.(png|jpe?g|webp)$/i);
                        if (!files.length) throw modelError("OUTPUT_MISSING", "ComfyUI 未返回 SaveImage 输出", 502);
                        job = update(id, "materializing", {remoteFiles: files});
                        const assets = await materializeComfy(job, model, files);
                        job = finishImage(job, assets, files.length);
                    } else job = update(id, "running");
                } else if (model.route.adapterType === "siliconflow-video") {
                    const result = await modelRequest(model, "video/status", {requestId: job.remoteJobId});
                    const status = String(result.status || "").toLowerCase();
                    if (["failed", "failure", "error"].includes(status)) {
                        // Keep only diagnostic fields, never the full provider response or credentials.
                        const safeText = (value: unknown) => typeof value === "string" || typeof value === "number"
                            ? redact(String(value), [model.credential, ...Object.values(model.headers)]) : undefined;
                        const failureDetails: GenerationFailureDetails = {
                            providerStatus: safeText(result.status) || status,
                            providerCode: safeText(result.error?.code ?? result.code),
                            reason: safeText(result.reason || result.error?.message || result.message),
                            remoteJobId: job.remoteJobId, reportedAt: Date.now(),
                        };
                        job = update(id, "failed", {
                            errorCode: "PROVIDER_FAILED",
                            error: failureDetails.reason || "SiliconFlow 视频生成失败",
                            failureDetails
                        });
                    } else if (["succeed", "succeeded", "success"].includes(status)) {
                        const urls = Array.isArray(result.results?.videos) ? result.results.videos : Array.isArray(result.videos) ? result.videos : [];
                        if (!urls.length || typeof urls[0]?.url !== "string") throw modelError("OUTPUT_MISSING", "SiliconFlow 未返回视频结果", 502);
                        job = update(id, "materializing");
                        const videoUrl = urls[0].url as string;
                        const response = await fetch(safeRemoteUrl(videoUrl), {
                            redirect: "error",
                            signal: AbortSignal.timeout(120_000)
                        });
                        const output = await responseBytes(response);
                        if (!looksLikeVideo(output.contentType, output.bytes)) throw modelError("OUTPUT_TYPE_INVALID", `供应商结果不是视频（HTTP ${response.status}，content-type：${output.contentType || "无"}，URL：${videoUrl.slice(0, 140)}）`, 502);
                        const asset = await persistBytes(job, output.bytes, output.contentType.startsWith("video/") ? output.contentType : "video/mp4");
                        job = update(id, "succeeded", {assets: [asset]});
                    } else job = update(id, "running", {error: result.reason ? String(result.reason) : undefined});
                }
            } catch (error) {
                const h3Failed = model.route.adapterType === 'h3-public-video' && !job.h3VideoUrl
                    && ((error as any)?.status === 404 || ['OUTPUT_MISSING', 'UNSAFE_OUTPUT_URL', 'STATUS_INVALID', 'AUTH_FAILED'].includes((error as any)?.errorCode));
                job = update(id, h3Failed ? 'failed' : job.status === "materializing" || job.remoteFiles?.length || job.h3VideoUrl ? "output_pending" : "checking", {
                    errorCode: (error as any)?.errorCode || "STATUS_CHECK_FAILED",
                    error: redact(error instanceof Error ? error.message : String(error), [model.credential, ...Object.values(model.headers)])
                });
            }
        })().finally(() => active.delete(id));
        active.set(id, task);
        await task;
        return publicJob(readJob(id));
    }

    async function cancel(id: string, control: { allowDetach?: boolean; detach?: boolean } = {}) {
        // Explicit detachment must also work when a status lookup is failing/hung.
        // update() prevents any late lookup from reviving the detached job.
        if (!control.detach && active.has(id)) await active.get(id)?.catch(() => undefined);
        const job = readJob(id);
        if (!job) throw modelError("JOB_NOT_FOUND", "任务不存在", 404);
        if (terminal.has(job.status) && job.status !== "submission_unknown") return publicJob(job);
        if (job.sequentialImages && (control.allowDetach !== false || control.detach)) return publicJob(update(id, "detached", {error: "已停止剩余图片生成；当前已发出的单张请求可能仍会执行"}));
        if (job.status === "submitting" && submitting.has(id)) throw modelError("SUBMISSION_IN_PROGRESS", "任务正在提交，请等待提交结果后再停止跟踪", 409);
        if (control.detach) return publicJob(update(id, "detached", {error: "已明确停止跟踪；远端任务可能仍会执行或计费"}));
        if (control.allowDetach === false && (job.status === "submission_unknown" || job.status === "submitting")) throw modelError("CANCEL_UNCONFIRMED", "提交结果尚未确认，无法保证取消；可明确选择停止跟踪", 409);
        if (job.status === "submission_unknown" || job.status === "submitting") return publicJob(update(id, "detached", {error: "提交结果尚未确认，已停止跟踪；远端任务可能仍会执行或计费"}));
        if (!options.findProject(job.projectId) && (job.remoteFiles?.length || job.remoteImageResult || job.h3VideoUrl)) {
            throw modelError("OUTPUT_PROJECT_MISSING", "服务已生成结果，但原项目已移除，无法保存；请重新打开原项目，或明确停止跟踪并关闭", 409);
        }
        const model = resolveForJob(job);
        if (model.route.adapterType === "comfyui-h3-video" && job.remoteJobId) {
            const result = await createH3Client({baseUrl: model.baseUrl}).cancelVideo(job.remoteJobId);
            // Polling may have completed while the cancellation request was in flight.
            const latest = readJob(id);
            if (terminal.has(latest.status) && latest.status !== "submission_unknown") return publicJob(latest);
            const observed = await createH3Client({baseUrl: model.baseUrl}).videoStatus(job.remoteJobId).catch(() => undefined);
            if (observed?.status === "done") {
                if (!options.findProject(job.projectId)) throw modelError("OUTPUT_PROJECT_MISSING", "服务已生成结果，但原项目已移除，无法保存；请重新打开原项目，或明确停止跟踪并关闭", 409);
                return refresh(id);
            }
            if (result.cancelled) return publicJob(update(id, "cancelled"));
        }
        if (control.allowDetach === false) throw modelError("CANCEL_UNCONFIRMED", "服务未确认取消，任务仍保留；可重试停止，或明确选择停止跟踪", 409);
        return publicJob(update(id, "detached", {error: "供应商不支持可靠取消，应用已停止跟踪；远端任务可能仍会执行或计费"}));
    }

    return {
        preview,
        submit: (input: unknown, origin?: SubmissionControl) => track(() => submit(input, origin)),
        refresh: (id: string) => track(() => refresh(id)),
        cancel: (id: string, control?: { allowDetach?: boolean; detach?: boolean }) => track(() => cancel(id, control)),
        completeImages,
        hasPendingWork: () => pendingOperations > 0,
        get: (id: string) => publicJob(readJob(id)),
        findByRequestId: (clientRequestId: string) => {
            const row = options.store.db.query("SELECT id FROM model_jobs WHERE clientRequestId=?").get(clientRequestId) as {
                id: string
            } | null;
            return row ? publicJob(readJob(row.id)) : undefined;
        },
        // Strip cached base64 output before loading history into JavaScript memory.
        history: (projectId: string, canvasId: string, nodeId: string) => (options.store.db.query(`SELECT id,
                                                                                                          clientRequestId,
                                                                                                          modelId,
                                                                                                          status,
                                                                                                          json_extract(data, '$.routeSnapshot.adapterType')           AS imageAdapter,
                                                                                                          json_extract(data, '$.routeSnapshot.modelKey')              AS imageModelKey,
                                                                                                          json_remove(data, '$.remoteImageResult', '$.routeSnapshot') AS data
                                                                                                   FROM model_jobs
                                                                                                   WHERE nodeId = ?
                                                                                                     AND json_extract(data, '$.taskType') = 'image'
                                                                                                     AND json_extract(data, '$.projectId') = ?
                                                                                                     AND json_extract(data, '$.canvasId') = ?
                                                                                                   ORDER BY rowid
                                                                                                       DESC LIMIT 100`).all(nodeId, projectId, canvasId) as {
            id: string;
            data: string
        }[])
            .map(row => publicJob({...row, ...JSON.parse(row.data)})),
    };
}
