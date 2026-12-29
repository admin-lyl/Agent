import {randomUUID} from 'node:crypto';
import {createH3Client, type ComfyFile} from '../h3Client';
import {modelError, type ResolvedModel} from '../modelStore';
import {modelRequest} from '../modelText';
import type {MediaJobInput} from '../modelMedia';
import type {MediaAdapterContext, PreparedRemoteSubmission, MediaPollResult} from './types';

const dimensions: Record<string, [number, number]> = {
    "16:9": [1024, 576], "9:16": [576, 1024], "1:1": [1024, 1024], "4:3": [1024, 768], "3:4": [768, 1024],
};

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


export async function prepareComfyVideo(context: MediaAdapterContext): Promise<PreparedRemoteSubmission> {
    const {model, input, effectiveInput, readReference, inspectedFirstFrame, inspectedLastFrame} = context;
    return {kind: 'remote', async execute(beforeDispatch) {
        const client = createH3Client({baseUrl: model.baseUrl});
        let firstFrame: ComfyFile | undefined;
        if (input.firstFrame) {
            beforeDispatch();
            const source = inspectedFirstFrame ? {
                content: inspectedFirstFrame,
                name: input.firstFrame.name || 'prepared-first-frame.png'
            } : await readReference(input.firstFrame);
            firstFrame = await client.uploadImage(source.content, source.name);
        }
        let lastFrame: ComfyFile | undefined;
        if (input.lastFrame) {
            beforeDispatch();
            const source = inspectedLastFrame ? {
                content: inspectedLastFrame,
                name: input.lastFrame.name || 'prepared-last-frame.png'
            } : await readReference(input.lastFrame);
            lastFrame = await client.uploadImage(source.content, source.name);
        }
        beforeDispatch();
        const submitted = await client.submitVideo({
            prompt: input.prompt,
            ratio: String(effectiveInput.params.ratio || "16:9"),
            resolution: String(effectiveInput.params.resolution || 'model-default'),
            duration: Number(effectiveInput.params.duration || 5),
            fps: 24,
            seed: Number(input.params.seed),
            firstFrame,
            lastFrame
        }, undefined, undefined, () => beforeDispatch());
        return {status: 'queued', remoteJobId: submitted.promptId};
    }};
}

export async function prepareComfyImage(context: MediaAdapterContext): Promise<PreparedRemoteSubmission> {
    const {model, input, effectiveInput, readReference} = context;
    const source = input.images?.[0] ? await readReference(input.images[0]) : undefined;
    const reference = source ? await createH3Client({baseUrl: model.baseUrl}).uploadImage(source.content, source.name) : undefined;
    return {kind: 'remote', async execute(beforeDispatch) {
        beforeDispatch();
        const result = await modelRequest(model, 'prompt', {prompt: imageWorkflow(effectiveInput, model, reference), client_id: randomUUID()});
        if (typeof result.prompt_id !== 'string') throw modelError('SUBMISSION_INVALID', 'ComfyUI 未返回任务 ID', 502);
        return {status: 'running', remoteJobId: result.prompt_id};
    }};
}

export async function pollComfyVideo(model: ResolvedModel, remoteJobId: string): Promise<MediaPollResult> {
    const state = await createH3Client({baseUrl: model.baseUrl}).videoStatus(remoteJobId);
    if (state.status === 'failed') return {status: 'failed', errorCode: 'PROVIDER_FAILED', error: state.error || '视频生成失败'};
    if (state.status === 'done' && state.file) return {status: 'complete', files: [state.file]};
    return {status: state.status === 'checking' || state.status === 'unknown' ? 'checking' : state.status === 'pending' ? 'queued' : 'running', error: state.error,
        ...(state.status === 'done' ? {remoteComplete: true} : {})};
}

export async function pollComfyImage(model: ResolvedModel, remoteJobId: string): Promise<MediaPollResult> {
    const history = await modelRequest(model, 'history/' + encodeURIComponent(remoteJobId));
    const remote = history[remoteJobId] as Record<string, any> | undefined;
    if (remote?.status?.status_str === 'error') return {status: 'failed', errorCode: 'PROVIDER_FAILED', error: 'ComfyUI 图片生成失败，请查看服务日志'};
    if (!remote?.status?.completed) return {status: 'running'};
    const files = findFiles(remote.outputs?.['7'], /\.(png|jpe?g|webp)$/i);
    if (!files.length) throw modelError('OUTPUT_MISSING', 'ComfyUI 未返回 SaveImage 输出', 502);
    return {status: 'complete', files};
}

export const cancelComfyVideo = (model: ResolvedModel, remoteJobId: string) => createH3Client({baseUrl: model.baseUrl}).cancelVideo(remoteJobId);

export function downloadComfyOutput(model: ResolvedModel, file: ComfyFile) {
    const url = new URL('view', model.baseUrl + '/');
    url.searchParams.set('filename', file.filename);
    url.searchParams.set('subfolder', file.subfolder || '');
    url.searchParams.set('type', file.type || 'output');
    return fetch(url, {headers: model.headers, redirect: 'error', signal: AbortSignal.timeout(model.provider.timeoutMs)});
}
