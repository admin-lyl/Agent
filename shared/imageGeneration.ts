import { siliconFlowImageProfile } from './siliconflowImages';

/** Shared by the parameter picker and server request validation. */
export type ImageParams = { ratio: string; resolution: string; count: number; background: string };
export type ImageCapability = {
  resolutions: Array<{ id: string; label: string; sizes: Record<string, string> }>;
  counts: number[];
  backgrounds: string[];
  sizeFromReference?: boolean;
};
export type ImageModel = { modelKey: string; routes: Array<{ taskType: string; adapterType: string; enabled: boolean; params: Record<string, unknown> }> };
const standard: Record<string, string> = { "1:1": "1024x1024", "16:9": "1024x576", "9:16": "576x1024", "4:3": "1024x768", "3:4": "768x1024", "3:2": "1152x768", "2:3": "768x1152", "21:9": "1344x576" };
// SiliconFlow's Qwen-Image recommendations; these are model-specific ratio presets.
// https://docs.siliconflow.com/cn/api-reference/images/images-generations
const qwenSizes: Record<string, string> = { "1:1": "1328x1328", "16:9": "1664x928", "9:16": "928x1664", "4:3": "1472x1140", "3:4": "1140x1472", "3:2": "1584x1056", "2:3": "1056x1584" };

export function imageCapability(model?: ImageModel): ImageCapability {
  const route = model?.routes.find(r => r.taskType === "image" && r.enabled);
  if (!route) return { resolutions: [], counts: [], backgrounds: [] };
  let resolutions: ImageCapability["resolutions"];
  let counts = [1];
  let backgrounds = ["auto"];
  if (route.adapterType === 'siliconflow-image' && siliconFlowImageProfile(model!.modelKey).sizeFromReference) {
    return { resolutions: [{ id: 'standard', label: '跟随参考图', sizes: { source: '' } }], counts, backgrounds, sizeFromReference: true };
  }
  if (route.adapterType === "comfyui-checkpoint-image") {
    counts = [1, 2, 4];
    resolutions = [{ id: "standard", label: "标准", sizes: standard }, ...[1.5, 2].map(scale => ({
      id: `${scale}k`, label: `${scale}K`, sizes: Object.fromEntries(Object.keys(standard).map(ratio => {
        const [w, h] = ratio.split(':').map(Number);
        const step = Math.max(8, Math.round(1024 * scale / Math.max(w, h) / 8) * 8);
        return [ratio, `${w * step}x${h * step}`];
      })),
    }))];
  } else if (route.adapterType === "siliconflow-image" && /^Qwen\/Qwen-Image$/i.test(model!.modelKey)) {
    resolutions = [{ id: "standard", label: "模型推荐", sizes: qwenSizes }];
    counts = [1, 2, 4];
  } else if (route.adapterType === 'siliconflow-image' && /^Kwai-Kolors\/Kolors$/i.test(model!.modelKey)) {
    resolutions = [{ id: 'standard', label: '模型推荐', sizes: { '1:1': '1024x1024', '3:4': '960x1280', '1:2': '720x1440', '9:16': '720x1280' } }];
  } else if (route.adapterType === "openai-images" && /^gpt-image/i.test(model!.modelKey)) {
    resolutions = [{ id: "standard", label: "模型推荐", sizes: { "1:1": "1024x1024", "3:2": "1536x1024", "2:3": "1024x1536" } }];
    counts = [1, 2, 4];
    backgrounds = ["auto", "transparent"];
  } else if (route.adapterType === "openai-images" && /^dall-e-3$/i.test(model!.modelKey)) {
    resolutions = [{ id: "standard", label: "模型推荐", sizes: { "1:1": "1024x1024", "7:4": "1792x1024", "4:7": "1024x1792" } }];
  } else {
    // Unknown models use a single-image default, without assuming provider-wide capabilities.
    resolutions = [{ id: "standard", label: "默认尺寸", sizes: { "1:1": "1024x1024" } }];
  }
  const ratios = route.params.ratios;
  if (Array.isArray(ratios)) resolutions = resolutions.map(r => ({ ...r, sizes: Object.fromEntries(Object.entries(r.sizes).filter(([ratio]) => ratios.includes(ratio))) })).filter(r => Object.keys(r.sizes).length);
  return { resolutions, counts, backgrounds };
}
export function defaultImageParams(capability: ImageCapability): ImageParams {
  return { ratio: Object.keys(capability.resolutions[0]?.sizes || {})[0] || "1:1", resolution: capability.resolutions[0]?.id || "standard", count: 1, background: "auto" };
}
/** Repair saved or switched-model settings while retaining each supported choice. */
export function normalizeImageParams(capability: ImageCapability, params: ImageParams): ImageParams {
  const defaults = defaultImageParams(capability);
  const resolution = capability.resolutions.find(r => r.id === params.resolution) || capability.resolutions[0];
  return {
    resolution: resolution?.id || defaults.resolution,
    ratio: resolution && Object.hasOwn(resolution.sizes, params.ratio) ? params.ratio : Object.keys(resolution?.sizes || {})[0] || defaults.ratio,
    count: capability.counts.includes(params.count) ? params.count : defaults.count,
    background: capability.backgrounds.includes(params.background) ? params.background : defaults.background,
  };
}
export function imageParamsError(capability: ImageCapability, params: ImageParams): string {
  const resolution = capability.resolutions.find(r => r.id === params.resolution);
  if (!resolution) return "所选模型不支持当前分辨率，请重新选择";
  if (!Object.hasOwn(resolution.sizes, params.ratio)) return "所选模型不支持当前比例与分辨率组合";
  if (!capability.counts.includes(params.count)) return "所选模型不支持当前生成数量";
  if (!capability.backgrounds.includes(params.background)) return "所选模型不支持当前背景设置";
  return "";
}
export function imageSize(capability: ImageCapability, params: ImageParams) {
  return capability.resolutions.find(r => r.id === params.resolution)?.sizes[params.ratio] || "";
}
