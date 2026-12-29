import { expect, test } from 'bun:test';
import { imageCapability, imageParamsError, imageSize, supportedImageResolution } from '@h3-video/shared/imageGeneration';
import { defaultVideoResolution, h3ResolutionDimensions, supportedVideoResolution, targetDimensions, videoResolutionChoices, videoResolutionError } from '@h3-video/shared/resolutionProfiles';

test('shared targets keep standard dimensions for landscape and portrait ratios', () => {
  expect(targetDimensions('720p', '16:9')).toEqual({ width: 1280, height: 720 });
  expect(targetDimensions('720p', '9:16')).toEqual({ width: 720, height: 1280 });
  expect(targetDimensions('1440p', '16:9')).toEqual({ width: 2560, height: 1440 });
  expect(targetDimensions('2160p', '1:1')).toEqual({ width: 2160, height: 2160 });
});

test('image picker exposes six targets without a model and leaves model-only choices gated', () => {
  const pending = imageCapability();
  expect(pending.resolutions.map(item => item.label)).toEqual(['240p', '480p', '720p', '1080p', '2K', '4K']);
  expect(imageSize(pending, { ratio: '16:9', resolution: '720p', count: 1, background: 'auto' })).toBe('1280x720');
  const conservative = imageCapability({ modelKey: 'unknown', routes: [{ taskType: 'image', adapterType: 'openai-images', enabled: true, params: {} }] });
  expect(imageParamsError(conservative, { ratio: '1:1', resolution: '4k', count: 1, background: 'auto' })).toContain('不支持');
  expect(imageCapability({ modelKey: 'custom', routes: [{ taskType: 'image', adapterType: 'custom-image-json', enabled: true, params: { resolutions: ['1080p'], resolutionSizes: { '1080p': { '16:9': '1920x1080' } } } }] }).resolutions.find(item => item.id === '1080p')).toMatchObject({ supported: true, sizes: { '16:9': '1920x1080' } });
  const checkpoint = { modelKey: 'fixture.safetensors', routes: [{ taskType: 'image', adapterType: 'comfyui-checkpoint-image', enabled: true, params: {} }] };
  expect(supportedImageResolution(checkpoint, '2160p', '16:9')).toBe('1080p');
  const qwen = { modelKey: 'Qwen/Qwen-Image', routes: [{ taskType: 'image', adapterType: 'siliconflow-image', enabled: true, params: {} }] };
  expect(supportedImageResolution(qwen, '2160p', '16:9')).toBe('standard');
});

test('video picker keeps model targets visible and maps only verified route capabilities', () => {
  const none = videoResolutionChoices();
  expect(none.filter(item => ['240p', '480p', '720p', '1080p', '1440p', '2160p'].includes(item.id)).every(item => !item.supported)).toBe(true);
  const cloud = { modelKey: 'h3-public-video', routes: [{ taskType: 'video', adapterType: 'h3-public-video', enabled: true, params: {} }] };
  expect(defaultVideoResolution(cloud)).toBe('model-default');
  expect(videoResolutionChoices(cloud, '16:9').find(item => item.id === '1080p')).toMatchObject({ supported: true, width: 1920, height: 1080, megapixels: 2.1 });
  expect(videoResolutionError(cloud, '4k', '16:9')).toContain('不支持');
  const siliconFlow = { modelKey: 'video', routes: [{ taskType: 'video', adapterType: 'siliconflow-video', enabled: true, params: {} }] };
  expect(videoResolutionChoices(siliconFlow).filter(item => item.supported).map(item => item.id)).toEqual(['model-default', '480p', '768p']);
  expect(supportedVideoResolution(siliconFlow, '720p')).toBe('768p');
  expect(supportedVideoResolution(siliconFlow, '240p')).toBe('480p');
  expect(supportedVideoResolution(siliconFlow, 'model-default')).toBe('model-default');
  expect(supportedVideoResolution(cloud, '2160p')).toBe('1080p');
  expect(supportedVideoResolution(cloud, '720p')).toBe('720p');
});

test('local H3 offers dimensions within its current workflow canvas budget', () => {
  const model = { modelKey: 'minimax-h3-local', routes: [{ taskType: 'video', adapterType: 'comfyui-h3-video', enabled: true, params: {} }] };
  expect(videoResolutionChoices(model, '16:9').filter(item => item.supported).map(item => item.id)).toEqual(['model-default', '240p', '480p', '720p']);
  expect(h3ResolutionDimensions('480p', '16:9')).toEqual({ width: 864, height: 480 });
  expect(h3ResolutionDimensions('720p', '16:9')).toEqual({ width: 1280, height: 736 });
  expect(h3ResolutionDimensions('1080p', '16:9')).toBeUndefined();
  expect(videoResolutionChoices(model, '1:1').find(item => item.id === '720p')).toMatchObject({ supported: true, width: 736, height: 736 });
  expect(supportedVideoResolution(model, '2160p', '16:9')).toBe('720p');
  expect(defaultVideoResolution(model)).toBe('model-default');
  const restricted = { ...model, routes: [{ ...model.routes[0]!, params: { resolutions: ['480p'] } }] };
  expect(videoResolutionChoices(restricted).find(item => item.id === '240p')).toMatchObject({ supported: false, detail: '当前模型配置未开放此档位' });
});
