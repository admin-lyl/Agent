/** User-facing targets. Actual output is always determined by the selected adapter. */
export const resolutionTargets = [
  { id: '240p', label: '240p', height: 240 },
  { id: '480p', label: '480p', height: 480 },
  { id: '720p', label: '720p', height: 720 },
  { id: '1080p', label: '1080p', height: 1080 },
  { id: '1440p', label: '2K', height: 1440 },
  { id: '2160p', label: '4K', height: 2160 },
] as const;
export type ResolutionTarget = typeof resolutionTargets[number]['id'];

export function targetDimensions(resolution: string, ratio: string): { width: number; height: number } | undefined {
  const preset = resolutionTargets.find(item => item.id === resolution);
  const parts = ratio.split(':').map(Number);
  if (!preset || parts.length !== 2 || !parts.every(value => Number.isFinite(value) && value > 0)) return;
  const [x, y] = parts;
  const width = x! >= y! ? Math.round(preset.height * x! / y! / 8) * 8 : preset.height;
  const height = x! >= y! ? preset.height : Math.round(preset.height * y! / x! / 8) * 8;
  return { width, height };
}

export type VideoResolutionModel = { modelKey: string; routes: Array<{ taskType: string; adapterType: string; enabled: boolean; params: Record<string, unknown> }> };
export type ResolutionChoice = { id: string; label: string; supported: boolean; detail: string; width?: number; height?: number; megapixels?: number };

// The installed H3 node accepts dimensions in steps of 32. Its reference canvas
// is 1344×768, so keep selectable generation targets within that pixel budget.
const h3CanvasStep = 32;
const h3CanvasPixels = 1344 * 768;
export function h3ResolutionDimensions(resolution: string, ratio: string): { width: number; height: number } | undefined {
  const target = targetDimensions(resolution, ratio);
  if (!target) return;
  const width = Math.max(h3CanvasStep, Math.round(target.width / h3CanvasStep) * h3CanvasStep);
  const height = Math.max(h3CanvasStep, Math.round(target.height / h3CanvasStep) * h3CanvasStep);
  return width * height <= h3CanvasPixels ? { width, height } : undefined;
}

export function videoResolutionChoices(model?: VideoResolutionModel, ratio = '16:9'): ResolutionChoice[] {
  const route = model?.routes.find(item => item.taskType === 'video' && item.enabled);
  const adapter = route?.adapterType;
  const configured = route?.params.resolutions;
  const configuredIds = Array.isArray(configured) ? configured.filter((value): value is string => typeof value === 'string') : undefined;
  const choices: ResolutionChoice[] = resolutionTargets.map(target => {
    const dimensions = targetDimensions(target.id, ratio);
    const localDimensions = adapter === 'comfyui-h3-video' ? h3ResolutionDimensions(target.id, ratio) : undefined;
    const allowedByAdapter = adapter === 'siliconflow-video' ? ['480p'].includes(target.id)
      : adapter === 'comfyui-h3-video' ? !!localDimensions
      : adapter === 'h3-public-video' ? ['240p', '480p', '720p', '1080p'].includes(target.id) && !!dimensions && dimensions.width * dimensions.height / 1_000_000 >= 0.1 && dimensions.width * dimensions.height / 1_000_000 <= 2.1
      : false;
    const allowedByConfiguration = !configuredIds || configuredIds.includes(target.id);
    const supported = !!adapter && allowedByAdapter && allowedByConfiguration;
    return { id: target.id, label: target.label, supported,
      detail: !adapter ? '接入模型后确认可用档位' : supported ? adapter === 'h3-public-video' ? `约 ${dimensions!.width}×${dimensions!.height}，服务按目标像素量生成` : adapter === 'comfyui-h3-video' ? `工作流请求 ${localDimensions!.width}×${localDimensions!.height}；实际效果与显存占用取决于本地模型` : '模型原生档位' : adapter === 'comfyui-h3-video' && !allowedByConfiguration ? '当前模型配置未开放此档位' : adapter === 'comfyui-h3-video' ? '超出本地 H3 当前工作流的推荐像素预算，暂不可选' : '所选模型暂不支持',
      ...(supported && adapter === 'h3-public-video' && dimensions ? { ...dimensions, megapixels: Math.round(dimensions.width * dimensions.height / 100_000) / 10 } : {}),
      ...(supported && adapter === 'comfyui-h3-video' && localDimensions ? localDimensions : {}),
    };
  });
  const localDefault = adapter === 'comfyui-h3-video' ? h3WorkflowDimensions(ratio) : undefined;
  choices.splice(0, 0, { id: 'model-default', label: '模型默认', supported: !!adapter,
    detail: localDefault ? `使用当前工作流尺寸 ${localDefault.width}×${localDefault.height}` : adapter ? '使用模型默认输出尺寸' : '接入模型后确认可用档位' });
  if (adapter === 'siliconflow-video' && (!configuredIds || configuredIds.includes('768p'))) choices.splice(4, 0, { id: '768p', label: '768p · 模型原生', supported: true, detail: '硅基流动模型原生档位' });
  return choices;
}

export function defaultVideoResolution(model?: VideoResolutionModel): string {
  const route = model?.routes.find(item => item.taskType === 'video' && item.enabled);
  const adapter = route?.adapterType;
  if (typeof route?.params.resolution === 'string') {
    const configured = route.params.resolution;
    if (videoResolutionChoices(model, '16:9').some(item => item.id === configured && item.supported)) return configured;
  }
  return adapter === 'siliconflow-video' ? videoResolutionChoices(model).find(item => item.id === '768p' && item.supported)?.id
    || videoResolutionChoices(model).find(item => item.id !== 'model-default' && item.supported)?.id || 'model-default' : 'model-default';
}

/** Resolve a pending target once a video model is known. Keep its target when supported. */
export function supportedVideoResolution(model: VideoResolutionModel, requested: string, ratio = '16:9'): string {
  const choices = videoResolutionChoices(model, ratio);
  if (choices.some(item => item.id === requested && item.supported)) return requested;
  const requestedHeight = resolutionTargets.find(item => item.id === requested)?.height;
  const available = choices.filter(item => item.supported && item.id !== 'model-default');
  const height = (id: string) => resolutionTargets.find(item => item.id === id)?.height ?? Number(id.match(/^(\d+)p$/)?.[1]);
  const nearest = requestedHeight && available.filter(item => Number.isFinite(height(item.id)))
    .sort((a, b) => Math.abs(height(a.id) - requestedHeight) - Math.abs(height(b.id) - requestedHeight))[0];
  return nearest?.id || (choices.some(item => item.id === defaultVideoResolution(model) && item.supported)
    ? defaultVideoResolution(model) : available[0]?.id || 'model-default');
}

export function h3WorkflowDimensions(ratio: string) {
  const dimensions: Record<string, { width: number; height: number }> = {
    '16:9': { width: 832, height: 480 }, '9:16': { width: 480, height: 832 }, '1:1': { width: 640, height: 640 },
    '4:3': { width: 768, height: 576 }, '3:4': { width: 576, height: 768 },
  };
  return dimensions[ratio] || dimensions['16:9']!;
}

export function videoResolutionError(model: VideoResolutionModel | undefined, resolution: string, ratio = '16:9'): string {
  const selected = videoResolutionChoices(model, ratio).find(item => item.id === resolution);
  return selected?.supported ? '' : `所选视频模型不支持 ${selected?.label || resolution} 分辨率，请选择可用档位`;
}
