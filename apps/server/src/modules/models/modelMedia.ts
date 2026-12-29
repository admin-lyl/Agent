import {createHash, randomUUID} from "node:crypto";
import {z} from "zod";
import type {ComfyFile} from "./h3Client";
import {
    customImageJsonAdapter,
    modelError,
    type ModelStore,
    type ResolvedModel
} from "./modelStore";
import {redact} from './modelText';
import {mediaAdapter, prepareMediaSubmission} from './adapters';
import {prepareSiliconImage, isSequentialSiliconImage as sequentialSiliconImage} from './adapters/siliconflow';
import {downloadComfyOutput} from './adapters/comfyui';
import {downloadH3Public} from './adapters/h3Public';
import {downloadImageOutput, downloadVideoOutput} from './adapters/downloads';
import {imageResultRows, responseBytes, imageContentType, looksLikeVideo} from './adapters/outputs';
import {h3PublicParams, h3PollIntervalMs, h3PollTimeoutMs} from './h3Public';
import {imageCapability, defaultImageParams, imageParamsError, imageSize} from "@h3-video/shared/imageGeneration";
import {imageResultInfo} from "@h3-video/shared/imageResults";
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
import type {CanvasGenerationInputs} from '../canvas/generationInputs';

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
    canvasInputs?: Pick<CanvasGenerationInputs, 'resolveCanvasMedia'>;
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

function requestedImageCount(job: StoredJob) {
    const count = Number(job.effectiveParams?.count ?? job.inputSnapshot?.params?.count ?? 1);
    return Number.isInteger(count) && count > 0 ? count : 1;
}

function isSequentialSiliconImage(job: StoredJob) {
    return sequentialSiliconImage(job.taskType, job.routeSnapshot?.adapterType || job.imageAdapter, job.routeSnapshot?.modelKey || job.imageModelKey || '');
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

    async function materializeComfy(job: StoredJob, model: ResolvedModel, files: ComfyFile[]) {
        const assets = [];
        for (let index = 0; index < files.length; index++) {
            const file = files[index]!;
            const response = await downloadComfyOutput(model, file);
            const result = await responseBytes(response);
            assets.push(await persistBytes(job, result.bytes, result.contentType, index));
        }
        return assets;
    }

    async function materializeH3Public(job: StoredJob, model: ResolvedModel) {
        const response = await downloadH3Public(model, job.h3VideoUrl);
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
                const response = await downloadImageOutput(row.url, model);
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
                const prepared = await prepareSiliconImage({model, input: job.inputSnapshot, effectiveInput: {...job.inputSnapshot, params}, jobId: id,
                    readReference: reference => options.readReference(job.projectId, reference)}, Number(seedBase), assets.length);
                const imageRequest = prepared.imageRequest;
                const result = await prepared.execute(() => {
                    assertDispatch(job);
                    // Persist only after async preparation, immediately before POST.
                    job = update(id, 'submitting', {
                        imageInFlight: assets.length, imageSeedBase: seedBase, imageRequest,
                        imageRequests: [...(job.imageRequests || []), imageRequest], imageResult: undefined
                    });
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
        return document && options.canvasInputs ? options.canvasInputs.resolveCanvasMedia(input, document) : input;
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
            if (isSequentialSiliconImage(job)) {
                job = update(job.id, 'running', {sequentialImages: true});
                job = await runImageBatch(job.id, model);
            } else {
                const prepared = await prepareMediaSubmission({model, input, effectiveInput, jobId: job.id,
                    readReference: reference => options.readReference(project.id, reference),
                    inspectedFirstFrame, inspectedLastFrame});
                if (prepared.kind === 'image') {
                    job = update(job.id, 'submitting', {imageRequest: prepared.imageRequest});
                    const result = await prepared.execute(() => assertDispatch(job));
                    // Cache accepted outputs before any project writes. A failed save never regenerates.
                    job = update(job.id, 'materializing', {remoteImageResult: result});
                    const assets = await materializeImageResult(job, result);
                    job = finishImage(job, assets, prepared.countFromSavedAssets ? assets.length : imageResultRows(result).length);
                } else {
                    const result = await prepared.execute(() => assertDispatch(job));
                    job = update(job.id, result.status, {
                        remoteJobId: result.remoteJobId,
                        ...(model.route.adapterType === 'h3-public-video' ? {
                            h3DeadlineAt: Date.now() + h3PollTimeoutMs,
                            h3NextPollAt: Date.now() + h3PollIntervalMs
                        } : {})
                    });
                }
            }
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
                    const observed = await mediaAdapter(model).poll!(model, job.remoteJobId);
                    if (observed.status === 'failed') job = update(id, 'failed', {errorCode: observed.errorCode, error: observed.error});
                    else if (observed.status === 'complete') {
                        job = update(id, 'materializing', {h3VideoUrl: observed.videoUrl, error: undefined, errorCode: undefined});
                        job = update(id, 'succeeded', {assets: await materializeH3Public(job, model)});
                    } else job = update(id, observed.status, {error: undefined, errorCode: undefined});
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
                if (model.route.adapterType === 'comfyui-h3-video' && job.status === 'checking' && Date.now() - Number(job.createdAt) > 2 * 60 * 60 * 1000) {
                    job = update(id, 'submission_unknown', {errorCode: 'LOCAL_STATUS_TIMEOUT',
                        error: '本地 H3 任务超过两小时仍无法确认状态，已停止自动查询；请凭远端任务编号人工核对，避免重复提交'});
                    return;
                }
                const adapter = mediaAdapter(model);
                if (adapter.poll) {
                    const observed = await adapter.poll(model, job.remoteJobId);
                    if (observed.status === 'failed') job = update(id, 'failed', {
                        errorCode: observed.errorCode, error: observed.error,
                        ...(observed.failureDetails ? {failureDetails: observed.failureDetails} : {})
                    });
                    else if (observed.status === 'complete' && observed.files) {
                        job = update(id, 'materializing', {remoteFiles: observed.files});
                        const assets = await materializeComfy(job, model, observed.files);
                        job = job.taskType === 'image' ? finishImage(job, assets, observed.files.length) : update(id, 'succeeded', {assets});
                    } else if (observed.status === 'complete' && observed.videoUrl) {
                        job = update(id, 'materializing');
                        const videoUrl = observed.videoUrl;
                        const response = await downloadVideoOutput(videoUrl);
                        const output = await responseBytes(response);
                        if (!looksLikeVideo(output.contentType, output.bytes)) throw modelError('OUTPUT_TYPE_INVALID', `供应商结果不是视频（HTTP ${response.status}，content-type：${output.contentType || "无"}，URL：${videoUrl.slice(0, 140)}）`, 502);
                        const asset = await persistBytes(job, output.bytes, output.contentType.startsWith('video/') ? output.contentType : 'video/mp4');
                        job = update(id, 'succeeded', {assets: [asset]});
                    } else if (observed.status !== 'complete') {
                        job = model.route.adapterType === 'comfyui-checkpoint-image'
                            ? update(id, observed.status) : update(id, observed.status, {error: observed.error});
                    }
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
        if (mediaAdapter(model).cancel && job.remoteJobId) {
            const result = await mediaAdapter(model).cancel!(model, job.remoteJobId);
            // Polling may have completed while the cancellation request was in flight.
            const latest = readJob(id);
            if (terminal.has(latest.status) && latest.status !== "submission_unknown") return publicJob(latest);
            const observed = await mediaAdapter(model).poll!(model, job.remoteJobId).catch(() => undefined);
            if (observed?.status === "complete" || observed?.remoteComplete) {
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
