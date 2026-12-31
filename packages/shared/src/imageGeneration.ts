import {siliconFlowImageProfile} from './siliconflowImages';
import {resolutionTargets, targetDimensions} from './resolutionProfiles';

/** Shared by the parameter picker and server request validation. */
export type ImageParams = { ratio: string; resolution: string; count: number; background: string };
export type ImageCapability = {
    resolutions: Array<{
        id: string;
        label: string;
        sizes: Record<string, string>;
        supported?: boolean;
        detail?: string
    }>;
    counts: number[]; backgrounds: string[]; sizeFromReference?: boolean;
};
export type ImageModel = {
    modelKey: string;
    routes: Array<{ taskType: string; adapterType: string; enabled: boolean; params: Record<string, unknown> }>
};
const standard: Record<string, string> = {
    '1:1': '1024x1024',
    '16:9': '1024x576',
    '9:16': '576x1024',
    '4:3': '1024x768',
    '3:4': '768x1024',
    '3:2': '1152x768',
    '2:3': '768x1152',
    '21:9': '1344x576'
};
const qwenSizes: Record<string, string> = {
    '1:1': '1328x1328',
    '16:9': '1664x928',
    '9:16': '928x1664',
    '4:3': '1472x1140',
    '3:4': '1140x1472',
    '3:2': '1584x1056',
    '2:3': '1056x1584'
};
const ratioIds = ['1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3', '21:9'];

export function imageCapability(model?: ImageModel): ImageCapability {
    const route = model?.routes.find(r => r.taskType === 'image' && r.enabled);
    if (!route) return {
        resolutions: resolutionTargets.map(target => ({
            id: target.id,
            label: target.label,
            sizes: Object.fromEntries(ratioIds.map(ratio => {
                const dimensions = targetDimensions(target.id, ratio)!;
                return [ratio, `${dimensions.width}x${dimensions.height}`];
            })),
            detail: '接入模型后确认可用档位'
        })), counts: [1], backgrounds: ['auto']
    };
    let resolutions: ImageCapability['resolutions'];
    let counts = [1];
    let backgrounds = ['auto'];
    if (route.adapterType === 'siliconflow-image' && siliconFlowImageProfile(model!.modelKey).sizeFromReference) {
        return {
            resolutions: [{
                id: 'standard',
                label: '跟随参考图',
                sizes: {source: ''}
            }, ...resolutionTargets.map(item => ({
                id: item.id,
                label: item.label,
                sizes: Object.fromEntries(ratioIds.map(ratio => {
                    const size = targetDimensions(item.id, ratio)!;
                    return [ratio, `${size.width}x${size.height}`];
                })),
                supported: false,
                detail: '当前模型按参考图确定尺寸'
            }))], counts: [1, 2, 4], backgrounds, sizeFromReference: true
        };
    }
    if (route.adapterType === 'comfyui-checkpoint-image') {
        counts = [1, 2, 4];
        resolutions = [{id: 'standard', label: '标准', sizes: standard}, ...[1.5, 2].map(scale => ({
            id: `${scale}k`, label: `${scale}K（旧档位）`,
            sizes: Object.fromEntries(ratioIds.map(ratio => {
                const [w, h] = ratio.split(':').map(Number);
                const step = Math.max(8, Math.round(1024 * scale / Math.max(w!, h!) / 8) * 8);
                return [ratio, `${w! * step}x${h! * step}`];
            })),
        }))];
    } else if (route.adapterType === 'siliconflow-image' && /^Qwen\/Qwen-Image$/i.test(model!.modelKey)) {
        resolutions = [{id: 'standard', label: '模型推荐', sizes: qwenSizes}];
        counts = [1, 2, 4];
    } else if (route.adapterType === 'siliconflow-image' && /^Kwai-Kolors\/Kolors$/i.test(model!.modelKey)) {
        resolutions = [{
            id: 'standard',
            label: '模型推荐',
            sizes: {'1:1': '1024x1024', '3:4': '960x1280', '1:2': '720x1440', '9:16': '720x1280'}
        }];
        counts = [1, 2, 4];
    } else if (route.adapterType === 'openai-images' && /^gpt-image/i.test(model!.modelKey)) {
        resolutions = [{
            id: 'standard',
            label: '模型推荐',
            sizes: {'1:1': '1024x1024', '3:2': '1536x1024', '2:3': '1024x1536'}
        }];
        counts = [1, 2, 4];
        backgrounds = ['auto', 'transparent'];
    } else if (route.adapterType === 'openai-images' && /^dall-e-3$/i.test(model!.modelKey)) {
        resolutions = [{
            id: 'standard',
            label: '模型推荐',
            sizes: {'1:1': '1024x1024', '7:4': '1792x1024', '4:7': '1024x1792'}
        }];
    } else {
        // Keep the existing conservative request size for unknown models, while exposing disabled targets.
        resolutions = [{id: 'standard', label: '模型默认尺寸', sizes: {'1:1': '1024x1024'}}];
    }
    if (route.adapterType === 'comfyui-checkpoint-image') {
        resolutions.push(...resolutionTargets.map(target => {
            const sizes = Object.fromEntries(ratioIds.map(ratio => {
                const dimensions = targetDimensions(target.id, ratio);
                return [ratio, `${dimensions!.width}x${dimensions!.height}`];
            }));
            const configured = route.params.resolutions;
            const supported = Array.isArray(configured) ? configured.includes(target.id) : ['240p', '480p', '720p', '1080p'].includes(target.id);
            return {
                id: target.id,
                label: target.label,
                sizes,
                supported,
                detail: supported ? '本地输出尺寸' : '高分辨率需在模型路由中明确启用'
            };
        }));
    } else {
        const configured = route.params.resolutions;
        const configuredIds = Array.isArray(configured) ? configured.filter((value): value is string => typeof value === 'string') : [];
        const configuredSizes = route.params.resolutionSizes && typeof route.params.resolutionSizes === 'object' ? route.params.resolutionSizes as Record<string, unknown> : {};
        for (const target of resolutionTargets) {
            if (resolutions.some(item => item.id === target.id)) continue;
            const explicitSize = configuredSizes[target.id];
            const sizes = explicitSize && typeof explicitSize === 'object' && !Array.isArray(explicitSize)
                ? Object.fromEntries(Object.entries(explicitSize).filter(([ratio, size]) => /^\d{2,5}x\d{2,5}$/.test(String(size)) && ratioIds.includes(ratio)))
                : Object.fromEntries(ratioIds.map(ratio => {
                    const dimensions = targetDimensions(target.id, ratio)!;
                    return [ratio, `${dimensions.width}x${dimensions.height}`];
                }));
            const supported = route.adapterType === 'custom-image-json' && configuredIds.includes(target.id) && Object.keys(sizes).length > 0;
            resolutions.push({
                id: target.id,
                label: target.label,
                sizes,
                supported,
                detail: supported ? '模型路由显式声明支持' : '当前模型能力未确认'
            });
        }
    }
    const ratios = route.params.ratios;
    if (Array.isArray(ratios)) resolutions = resolutions.map(r => ({
        ...r,
        sizes: Object.fromEntries(Object.entries(r.sizes).filter(([ratio]) => ratios.includes(ratio)))
    })).filter(r => Object.keys(r.sizes).length || r.supported === false);
    return {resolutions, counts, backgrounds};
}

export function defaultImageParams(capability: ImageCapability): ImageParams {
    const first = capability.resolutions.find(item => item.supported !== false && Object.keys(item.sizes).length) || capability.resolutions[0];
    return {
        ratio: Object.keys(first?.sizes || {})[0] || '1:1',
        resolution: first?.id || 'standard',
        count: 1,
        background: 'auto'
    };
}

/** Resolve a future target against the actual image model at submit time. */
export function supportedImageResolution(model: ImageModel, requested: string, ratio = '1:1'): string {
    const capability = imageCapability(model);
    const available = capability.resolutions.filter(item => item.supported !== false && Object.hasOwn(item.sizes, ratio));
    if (available.some(item => item.id === requested)) return requested;
    const targetHeight = resolutionTargets.find(item => item.id === requested)?.height;
    const height = (id: string) => resolutionTargets.find(item => item.id === id)?.height ?? Number(id.match(/^(\d+)p$/)?.[1]);
    const nearest = targetHeight && available.filter(item => Number.isFinite(height(item.id)))
        .sort((a, b) => Math.abs(height(a.id) - targetHeight) - Math.abs(height(b.id) - targetHeight))[0];
    return nearest?.id || available[0]?.id || defaultImageParams(capability).resolution;
}

export function normalizeImageParams(capability: ImageCapability, params: ImageParams): ImageParams {
    const defaults = defaultImageParams(capability);
    const resolution = capability.resolutions.find(r => r.id === params.resolution && r.supported !== false && Object.hasOwn(r.sizes, params.ratio))
        || capability.resolutions.find(r => r.id === params.resolution && r.supported !== false)
        || capability.resolutions.find(r => r.supported !== false && Object.keys(r.sizes).length) || capability.resolutions[0];
    return {
        resolution: resolution?.id || defaults.resolution,
        ratio: resolution && Object.hasOwn(resolution.sizes, params.ratio) ? params.ratio : Object.keys(resolution?.sizes || {})[0] || defaults.ratio,
        count: capability.counts.includes(params.count) ? params.count : defaults.count,
        background: capability.backgrounds.includes(params.background) ? params.background : defaults.background
    };
}

export function imageParamsError(capability: ImageCapability, params: ImageParams): string {
    const resolution = capability.resolutions.find(r => r.id === params.resolution);
    if (!resolution || resolution.supported === false) return '所选模型不支持当前分辨率，请重新选择';
    if (!Object.hasOwn(resolution.sizes, params.ratio)) return '所选模型不支持当前比例与分辨率组合';
    if (!capability.counts.includes(params.count)) return '所选模型不支持当前生成数量';
    if (!capability.backgrounds.includes(params.background)) return '所选模型不支持当前背景设置';
    return '';
}

export function imageSize(capability: ImageCapability, params: ImageParams) {
    return capability.resolutions.find(r => r.id === params.resolution)?.sizes[params.ratio] || '';
}
