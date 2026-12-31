import {textModelSupportsImages} from '@h3-video/shared/creationAttachments';
import {modelError, type ModelStore, type ResolvedModel, type TaskType} from '../models/modelStore';
import {prepareMediaInput, type MediaJobInput} from '../models/modelMedia';
import {createHash} from 'node:crypto';
import {imageCapability, supportedImageResolution} from '@h3-video/shared/imageGeneration';
import {supportedVideoResolution} from '@h3-video/shared/resolutionProfiles';

export function agentModelSignature(model: ResolvedModel) {
    return createHash('sha256').update(JSON.stringify({
        provider: model.provider.id,
        url: model.baseUrl,
        key: model.model.modelKey,
        route: model.route
    })).digest('hex');
}

/** Routing is deterministic and only uses installed adapters; the LLM never invents model IDs. */
export function selectAgentModel(store: ModelStore, task: TaskType, options: {
    projectId?: string; override?: string; vision?: boolean; input?: MediaJobInput;
} = {}): { model: ResolvedModel; input?: MediaJobInput } {
    let preferredProviderId: string | undefined;

    function compatible(id?: string) {
        const model = store.resolve(id, task, options.projectId);
        if (!id) preferredProviderId = model.provider.id;
        if (model.provider.authType !== 'none' && !model.credential) throw modelError('CREDENTIAL_REQUIRED', '此模型尚未配置 API Key');
        if (task === 'text') {
            if (!['openai-chat', 'anthropic-messages'].includes(model.route.adapterType)) throw modelError('ADAPTER_UNSUPPORTED', '项目助手需要通用文本模型，专用分镜服务不能用于对话');
            if (options.vision && !textModelSupportsImages({
                ...model.model,
                routes: [model.route]
            })) throw modelError('VISION_UNSUPPORTED', '此文本模型尚未启用识图能力');
        }
        let input: MediaJobInput | undefined = options.input ? {
            ...options.input,
            modelId: model.model.id,
            params: {...options.input.params}
        } : undefined;
        if (input?.taskType === 'image') {
            const capability = imageCapability({...model.model, routes: [model.route]});
            const ratios = Object.keys(capability.resolutions[0]?.sizes || {});
            const requested = String(input.params.ratio || '1:1');
            const value = (ratio: string) => {
                const [w, h] = ratio.split(':').map(Number);
                return w! / h!;
            };
            if (capability.sizeFromReference) input.params.ratio = 'source';
            else if (ratios.length && !ratios.includes(requested)) input.params.ratio = ratios.reduce((best, ratio) => Math.abs(value(ratio) - value(requested)) < Math.abs(value(best) - value(requested)) ? ratio : best);
            if (typeof input.params.resolution === 'string') input.params.resolution = supportedImageResolution({
                ...model.model,
                routes: [model.route]
            }, input.params.resolution, String(input.params.ratio || '1:1'));
        }
        if (input?.taskType === 'video') {
            const profile = {modelKey: model.model.modelKey, routes: [{...model.route, enabled: true}]};
            input.params.resolution = supportedVideoResolution(profile, String(input.params.resolution || 'model-default'), String(input.params.ratio || '16:9'));
        }
        const targetDuration = Number(input?.params.targetDuration || input?.params.duration);
        if (input?.taskType === 'video' && model.route.adapterType === 'siliconflow-video') input.params.duration = Math.max(5, Math.ceil(targetDuration));
        if (input) {
            input = prepareMediaInput(input, model);
            if (input.taskType === 'video') input.params.targetDuration = targetDuration;
        }
        return {model, input};
    }

    if (options.override) return compatible(options.override);
    // Honor project/global defaults first, but a default for the wrong capability cannot block routing.
    try {
        return compatible();
    } catch { /* inspect other configured models */
    }
    const failures: string[] = [];
    // A text-to-image default may need its provider's editing model for references.
    const candidates = store.models(task).sort((a, b) => Number(b.providerId === preferredProviderId) - Number(a.providerId === preferredProviderId));
    for (const model of candidates) {
        if (!model.enabled || !model.providerEnabled) continue;
        if (task === 'text' && !model.routes.some(route => route.taskType === 'text' && route.enabled && ['openai-chat', 'anthropic-messages'].includes(route.adapterType))) continue;
        try {
            return compatible(model.id);
        } catch (error) {
            failures.push(`${model.displayName}：${(error as Error).message}`);
        }
    }
    if (task === 'text' && !failures.length) throw modelError('NO_COMPATIBLE_MODEL', '项目助手需要支持对话的文本模型，请在模型设置中添加并启用。专用 Qwen 分镜服务仅用于分镜规划。');
    throw modelError('NO_COMPATIBLE_MODEL', `没有可用的${{
        text: '文本',
        image: '图片',
        video: '视频'
    }[task]}模型。${failures.slice(0, 3).join('；') || '请先在模型设置中添加并启用对应模型。'}`);
}

/** Images used as generation references do not always require visual analysis during planning. */
export function selectAgentChatModel(store: ModelStore, options: {
    projectId: string; override?: string; imageCount: number; mode?: 'auto' | 'required' | 'off';
}) {
    const base = {projectId: options.projectId, override: options.override};
    if (!options.imageCount || options.mode === 'off') {
        return {
            model: selectAgentModel(store, 'text', base).model, useVision: false,
            inputNote: options.imageCount ? `本次仅根据文字和文本附件创作，未读取 ${options.imageCount} 张图片的内容；图片仍可作为生成参考。` : undefined
        };
    }
    try {
        return {
            model: selectAgentModel(store, 'text', {...base, vision: true}).model,
            useVision: true,
            inputNote: undefined
        };
    } catch (error) {
        // This fallback only selects locally configured capabilities, never retries a provider request.
        // Resolve text first so credential/configuration errors are not mislabeled as vision errors.
        const model = selectAgentModel(store, 'text', base).model;
        if (options.mode === 'required' || options.override) {
            throw modelError('AGENT_VISION_REQUIRED', '本次需要理解图片，但所选文本模型尚未启用识图能力。请配置识图模型，或将创作设置中的“图片理解”改为“仅用文字”；图片仍可用于后续生成。');
        }
        return {
            model, useVision: false,
            inputNote: `未找到可用的识图模型，本次根据文字和文本附件继续。${options.imageCount} 张图片已保留为生成参考，尚未读取图片内容。`
        };
    }
}
