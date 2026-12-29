import {modelError, type ResolvedModel} from '../modelStore';
import {modelRequest, redact} from '../modelText';
import {siliconFlowReference} from './references';
import type {MediaAdapterContext, PreparedRemoteSubmission, PreparedImageSubmission, MediaPollResult} from './types';

export function isSequentialSiliconImage(taskType: string, adapterType: string, modelKey: string) {
    return taskType === 'image' && adapterType === 'siliconflow-image'
        && /^(?:Qwen[/]Qwen-Image(?:-Edit(?:-2509)?)?|Kwai-Kolors[/]Kolors)$/i.test(modelKey);
}

export async function prepareSiliconImage(context: MediaAdapterContext, seedBase: number, index: number): Promise<PreparedImageSubmission> {
    const {model, input, effectiveInput, readReference} = context;
    const params = effectiveInput.params as Record<string, any>;
    const parameters = {
        model: model.model.modelKey, ...(params.size ? {image_size: params.size} : {}),
        batch_size: 1, n: 1,
        num_inference_steps: Number(params.steps || model.route.params.steps || 20),
        guidance_scale: Number(params.guidanceScale || model.route.params.guidanceScale || 7.5),
        seed: (Number(seedBase) + index) % 10_000_000_000
    };
    const imageRequest = {adapterType: model.route.adapterType, endpoint: 'images/generations', submittedAt: Date.now(), parameters};
    const images = input.images?.length ? await Promise.all(input.images.map(async reference => {
        const file = await readReference(reference);
        return {url: siliconFlowReference(file.content, '云端参考图').url};
    })) : undefined;
    return {kind: 'image', imageRequest, async execute(beforeDispatch) {
        beforeDispatch();
        return modelRequest(model, imageRequest.endpoint, {...parameters, prompt: input.prompt, ...(images ? {images} : {})});
    }};
}

export async function prepareSiliconVideo(context: MediaAdapterContext): Promise<PreparedRemoteSubmission> {
    const {model, input, effectiveInput, readReference, inspectedFirstFrame, inspectedLastFrame} = context;
    const images = input.firstFrame ? [siliconFlowReference(inspectedFirstFrame || (await readReference(input.firstFrame)).content),
        ...(input.lastFrame ? [{...siliconFlowReference(inspectedLastFrame || (await readReference(input.lastFrame)).content), role: 'last_frame'}] : [])] : undefined;
    return {kind: 'remote', async execute(beforeDispatch) {
        beforeDispatch();
        const result = await modelRequest(model, 'video/submit', {
            model: model.model.modelKey, prompt: input.prompt, duration: Number(effectiveInput.params.duration),
            resolution: effectiveInput.params.resolution, ...(images ? {images} : {ratio: effectiveInput.params.ratio}),
            ...(input.params.seed !== undefined ? {seed: Number(input.params.seed)} : {})
        });
        if (typeof result.requestId !== 'string') throw modelError('SUBMISSION_INVALID', 'SiliconFlow 未返回 requestId', 502);
        return {status: 'running', remoteJobId: result.requestId};
    }};
}

export async function pollSiliconVideo(model: ResolvedModel, remoteJobId: string): Promise<MediaPollResult> {
    const result = await modelRequest(model, 'video/status', {requestId: remoteJobId});
    const status = String(result.status || '').toLowerCase();
    if (['failed', 'failure', 'error'].includes(status)) {
        const safeText = (value: unknown) => typeof value === 'string' || typeof value === 'number'
            ? redact(String(value), [model.credential, ...Object.values(model.headers)]) : undefined;
        const failureDetails = {
            providerStatus: safeText(result.status) || status,
            providerCode: safeText(result.error?.code ?? result.code),
            reason: safeText(result.reason || result.error?.message || result.message),
            remoteJobId, reportedAt: Date.now()
        };
        return {status: 'failed', errorCode: 'PROVIDER_FAILED', error: failureDetails.reason || 'SiliconFlow 视频生成失败', failureDetails};
    }
    if (['succeed', 'succeeded', 'success'].includes(status)) {
        const urls = Array.isArray(result.results?.videos) ? result.results.videos : Array.isArray(result.videos) ? result.videos : [];
        if (!urls.length || typeof urls[0]?.url !== 'string') throw modelError('OUTPUT_MISSING', 'SiliconFlow 未返回视频结果', 502);
        return {status: 'complete', videoUrl: urls[0].url};
    }
    return {status: 'running', error: result.reason ? String(result.reason) : undefined};
}
