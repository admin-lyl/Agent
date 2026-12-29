import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { imageCreationFixture, fixturePng } from './fixtures/imageCreation';
import { createModelMedia } from '../src/modules/models/modelMedia';
import { imageCapability, defaultImageParams, normalizeImageParams, imageParamsError, imageSize } from '@h3-video/shared/imageGeneration';
let directory: string;
let fixture: Awaited<ReturnType<typeof imageCreationFixture>>;
beforeEach(async () => { directory = mkdtempSync(join(tmpdir(), 'h3-image-creation-')); fixture = await imageCreationFixture(directory); });
afterEach(async () => { await fixture.close(); rmSync(directory, { recursive: true, force: true }); });
async function api(path: string, body?: unknown, method = 'POST') {
  const response = await fetch(fixture.runtime.url + path, body === undefined ? undefined : { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { status: response.status, ...await response.json() };
}
const parameters = { ratio: '1:1', resolution: 'standard', count: 1, background: 'auto' };
const input = () => ({ requestId: crypto.randomUUID(), prompt: '白猫', modelId: 'image-model', directory, params: { ...parameters } });
function canvasFor(project: any) {
  const row = fixture.runtime.database.query('SELECT file FROM canvases WHERE id=?').get(project.firstCanvas.id) as { file: string };
  return JSON.parse(readFileSync(row.file, 'utf8'));
}
async function waitJob(id: string) {
  for (let i = 0; i < 150; i++) { const result = await api('/api/model/jobs/' + id); if (['succeeded','failed','submission_unknown'].includes(result.data.status)) return result.data; await Bun.sleep(20); }
  throw new Error('fixture job did not complete');
}
test('optimization uses the selected text model, never the default, and creates no project or image task', async () => {
  const result = await api('/api/image-prompt/optimize', { prompt: '白猫', textModelId: 'text-b', ratio: '3:4', background: 'auto' });
  expect(result.status).toBe(200); expect(result.data.modelId).toBe('text-b'); expect(result.data.modelName).toBe('文本模型 B');
  expect(fixture.textRequests[0].model).toBe('text-b'); expect(fixture.imageRequests).toHaveLength(0);
  expect((await api('/api/projects')).data).toHaveLength(0);
  expect(JSON.parse(fixture.textRequests[0].messages[1].content).ratio).toBe('3:4');
});
test('unsupported text adapters and invalid structured output preserve the no-generation boundary', async () => {
  expect((await api('/api/image-prompt/optimize', { prompt: 'cat', textModelId: 'storyboard-only' })).errorCode).toBe('PROMPT_OPTIMIZATION_UNSUPPORTED');
  expect(fixture.textRequests).toHaveLength(0);
  fixture.controls.badText = true;
  expect((await api('/api/image-prompt/optimize', { prompt: 'cat', textModelId: 'text-a' })).errorCode).toBe('STRUCTURED_OUTPUT_INVALID');
  expect(fixture.imageRequests).toHaveLength(0);
});
test('image creation returns before a synchronous provider finishes and duplicate creation/polling never submits twice', async () => {
  fixture.controls.imageDelay = 300;
  const request = input();
  const [first, duplicate] = await Promise.all([api('/api/image-projects', request), api('/api/image-projects', request)]);
  expect(first.status).toBe(201); expect(duplicate.data.id).toBe(first.data.id);
  expect((await api('/api/projects')).data).toHaveLength(1);
  const canvas = canvasFor(first.data); expect(canvas.nodes[0].data.prompt).toBe('白猫');
  const historyPath = `/api/model/image-history?projectId=${first.data.id}&canvasId=${first.data.firstCanvas.id}&nodeId=${canvas.nodes[0].id}`;
  const history = (await api(historyPath)).data;
  expect(history).toHaveLength(1); expect(history[0].status).toBe('submitting');
  expect((await api('/api/model/jobs/' + history[0].jobId)).data.status).toBe('submitting');
  const done = await waitJob(history[0].jobId); expect(done.assets).toHaveLength(1);
  expect(fixture.imageRequests).toHaveLength(1); expect(fixture.imageRequests[0]).toMatchObject({ n: 1, size: '1024x1024' });
  expect((await fetch(fixture.runtime.url + done.assets[0].url)).status).toBe(200);
  expect((await api('/api/image-projects', { ...request, prompt: 'changed' })).errorCode).toBe('IDEMPOTENCY_CONFLICT');
});
test('invalid parameters fail before any project is created and ComfyUI receives exact dimensions and batch size', async () => {
  expect((await api('/api/image-projects', { ...input(), params: { ...parameters, background: 'transparent' } })).errorCode).toBe('PARAMETER_UNSUPPORTED');
  expect((await api('/api/projects')).data).toHaveLength(0);
  const result = await api('/api/image-projects', { ...input(), modelId: 'checkpoint', params: { ratio: '16:9', resolution: '2k', count: 4, background: 'auto' } });
  expect(result.status).toBe(201);
  const canvas = canvasFor(result.data);
  const history = (await api(`/api/model/image-history?projectId=${result.data.id}&canvasId=${result.data.firstCanvas.id}&nodeId=${canvas.nodes[0].id}`)).data;
  const done = await waitJob(history[0].jobId);
  expect(done.assets).toHaveLength(4);
  expect(fixture.imageRequests[0].prompt['4'].inputs).toEqual({ width: 2048, height: 1152, batch_size: 4 });
  expect(Number.isInteger(done.effectiveParams.seed)).toBe(true);
});
test('new canvas batches remain asynchronous, recoverable by request ID and retain old results', async () => {
  const project = (await api('/api/image-projects', input())).data;
  const node = canvasFor(project).nodes[0];
  const path = `/api/model/image-history?projectId=${project.id}&canvasId=${project.firstCanvas.id}&nodeId=${node.id}`;
  await waitJob((await api(path)).data[0].jobId);
  fixture.controls.imageDelay = 200;
  const request = { clientRequestId: crypto.randomUUID(), taskType: 'image', modelId: 'image-model', projectId: project.id, canvasId: project.firstCanvas.id, nodeId: node.id, prompt: 'second batch', params: parameters };
  const first = await api('/api/model/image-jobs', request); expect(first.data.status).toBe('submitting');
  expect((await api('/api/model/image-jobs', request)).data.jobId).toBe(first.data.jobId);
  expect((await api('/api/model/image-jobs', { ...request, prompt: 'conflict' })).errorCode).toBe('IDEMPOTENCY_CONFLICT');
  await waitJob(first.data.jobId);
  expect((await api(path)).data).toHaveLength(2); expect(fixture.imageRequests).toHaveLength(2);
});
test('GPT image parameters use its real dimensions and transparent output contract', async () => {
  const project = (await api('/api/image-projects', { ...input(), modelId: 'gpt-image', params: { ratio: '3:2', resolution: 'standard', count: 1, background: 'transparent' } })).data;
  const node = canvasFor(project).nodes[0];
  const jobs = (await api(`/api/model/image-history?projectId=${project.id}&canvasId=${project.firstCanvas.id}&nodeId=${node.id}`)).data;
  await waitJob(jobs[0].jobId);
  expect(fixture.imageRequests[0]).toMatchObject({ size: '1536x1024', background: 'transparent', output_format: 'png' });
  expect(fixture.imageRequests[0].response_format).toBeUndefined();
});

test.each([2, 4])('Qwen submits a batch of %i at its recommended size and retains every result', async count => {
  fixture.controls.imageReturnLimit = 1; fixture.controls.imageResponseShape = 'mirrored';
  const request = { ...input(), modelId: 'qwen-image', params: { ...parameters, ratio: '16:9', count } };
  const result = await api('/api/image-projects', request);
  expect(result.status).toBe(201);
  const project = result.data, node = canvasFor(project).nodes[0];
  const path = `/api/model/image-history?projectId=${project.id}&canvasId=${project.firstCanvas.id}&nodeId=${node.id}`;
  const done = await waitJob((await api(path)).data[0].jobId);
  expect(done.status).toBe('succeeded'); expect(done.assets).toHaveLength(count);
  expect(new Set(done.assets.map((asset: any) => asset.url)).size).toBe(count);
  expect(fixture.imageRequests).toHaveLength(count);
  for (const sent of fixture.imageRequests) expect(sent).toMatchObject({ model: 'Qwen/Qwen-Image', image_size: '1664x928', batch_size: 1, n: 1 });
  expect(new Set(fixture.imageRequests.map(r => r.seed)).size).toBe(count);
  expect(fixture.imageRequests[0].background).toBeUndefined();
  expect(done.imageRequest).toMatchObject({ adapterType: 'siliconflow-image', endpoint: 'images/generations', parameters: { model: 'Qwen/Qwen-Image', batch_size: 1, n: 1, image_size: '1664x928' } });
  expect(done.imageRequests).toHaveLength(count);
  const { prompt: omittedPrompt, ...sentParameters } = fixture.imageRequests.at(-1);
  expect(done.imageRequest.parameters).toEqual(sentParameters);
  expect(done.imageResult).toEqual({ requestedCount: count, returnedCount: count, savedCount: count, complete: true });
  expect(done.effectiveParams).toMatchObject({ width: 1664, height: 928, count });
  for (const asset of done.assets) expect((await fetch(fixture.runtime.url + asset.url)).status).toBe(200);
  expect((await api('/api/image-projects', request)).data.id).toBe(project.id);
  expect(fixture.imageRequests).toHaveLength(count);
  if (count === 4) {
    await fixture.close(); fixture = await imageCreationFixture(directory);
    expect((await api(path)).data[0].assets).toEqual(done.assets);
    for (const asset of done.assets) expect((await fetch(fixture.runtime.url + asset.url)).status).toBe(200);
    expect((await api('/api/image-projects', request)).data.id).toBe(project.id);
    expect(fixture.imageRequests).toHaveLength(0);
  }
});

test.each([
  ['Qwen/Qwen-Image-Edit', 'source', 2],
  ['Qwen/Qwen-Image-Edit-2509', 'source', 4],
  ['Kwai-Kolors/Kolors', '1:1', 2],
] as const)('%s image editing saves %i requested outputs from one reference', async (modelKey, ratio, count) => {
  const modelId = 'edit-model';
  fixture.store.addModel('fixture-provider', { displayName: '图片编辑', modelKey, enabled: true,
    routes: [{ taskType: 'image', adapterType: 'siliconflow-image', enabled: true, params: {} }] }, modelId);
  const project = (await api('/api/canvas-projects', { requestId: crypto.randomUUID(), name: '图生图多张验证', directory })).data;
  const nodeId = crypto.randomUUID();
  const source = await fetch(fixture.runtime.url + '/api/uploads?name=source.png', {
    method: 'POST', headers: { 'content-type': 'image/png' }, body: fixturePng(0),
  }).then(response => response.json());
  expect(source.code).toBe(201);
  const before = fixture.imageRequests.length;
  const request = { clientRequestId: crypto.randomUUID(), taskType: 'image', modelId, projectId: project.id,
    canvasId: project.firstCanvas.id, nodeId, prompt: '保持服装，改变姿势',
    params: { ...parameters, ratio, count }, images: [{ url: source.data.url, name: 'source.png' }], freezeReferences: true };
  const submitted = await api('/api/model/image-jobs', request);
  expect(submitted.data.jobId).toBeTruthy();
  const done = await waitJob(submitted.data.jobId);
  expect(done.status).toBe('succeeded');
  expect(done.assets).toHaveLength(count);
  expect(done.imageResult).toMatchObject({ requestedCount: count, savedCount: count, complete: true });
  const requests = fixture.imageRequests.slice(before);
  expect(requests).toHaveLength(count);
  expect(requests.every(body => body.model === modelKey && body.n === 1 && body.batch_size === 1
    && body.images?.length === 1 && body.images[0].url.startsWith('data:image/png;base64,'))).toBe(true);
  expect((await api('/api/model/image-jobs', request)).data.jobId).toBe(done.jobId);
  expect(fixture.imageRequests).toHaveLength(before + count);
});

test('Qwen counts also reach services that use the OpenAI n field', async () => {
  fixture.controls.imageCountField = 'n';
  const request = { ...input(), modelId: 'qwen-image', params: { ...parameters, count: 2 } };
  const project = (await api('/api/image-projects', request)).data, node = canvasFor(project).nodes[0];
  const path = `/api/model/image-history?projectId=${project.id}&canvasId=${project.firstCanvas.id}&nodeId=${node.id}`;
  const done = await waitJob((await api(path)).data[0].jobId);
  expect(done.assets).toHaveLength(2); expect(done.imageResult.complete).toBe(true);
  expect(fixture.imageRequests).toHaveLength(2);
});

test.each(['mirrored', 'empty-data', 'truncated-data'] as const)('image response aliases (%s) preserve all unique results', async shape => {
  fixture.controls.imageResponseShape = shape;
  const request = { ...input(), modelId: 'qwen-image', params: { ...parameters, count: 2 } };
  const project = (await api('/api/image-projects', request)).data, node = canvasFor(project).nodes[0];
  const path = `/api/model/image-history?projectId=${project.id}&canvasId=${project.firstCanvas.id}&nodeId=${node.id}`;
  const done = await waitJob((await api(path)).data[0].jobId);
  expect(done.assets).toHaveLength(2);
  expect(done.imageResult).toEqual({ requestedCount: 2, returnedCount: 2, savedCount: 2, complete: true });
  expect(fixture.imageRequests).toHaveLength(2);
});

test('short image responses retain usable results and a durable warning without automatic resubmission', async () => {
  fixture.controls.imageReturnLimit = 1; fixture.controls.imageResponseShape = 'mirrored';
  const request = { ...input(), modelId: 'gpt-image', params: { ...parameters, count: 2 } };
  const project = (await api('/api/image-projects', request)).data, node = canvasFor(project).nodes[0];
  const path = `/api/model/image-history?projectId=${project.id}&canvasId=${project.firstCanvas.id}&nodeId=${node.id}`;
  const done = await waitJob((await api(path)).data[0].jobId);
  expect(done.status).toBe('succeeded'); expect(done.assets).toHaveLength(1);
  expect(done.imageResult).toMatchObject({ requestedCount: 2, returnedCount: 1, savedCount: 1, complete: false });
  expect(done.imageResult.message).toContain('请求 2 张，实际返回 1 张');
  expect((await api(path)).data[0].imageResult).toEqual(done.imageResult);
  expect((await api('/api/model/jobs/' + done.jobId)).data.imageResult).toEqual(done.imageResult);
  expect((await fetch(fixture.runtime.url + done.assets[0].url)).status).toBe(200);
  expect((await api('/api/image-projects', request)).data.id).toBe(project.id);
  expect(fixture.imageRequests).toHaveLength(1);
  await fixture.close(); fixture = await imageCreationFixture(directory);
  expect((await api(path)).data[0].imageResult).toEqual(done.imageResult);
  expect((await api(path)).data[0].imageRequest).toEqual(done.imageRequest);
  expect((await api('/api/model/jobs/' + done.jobId)).data.assets).toEqual(done.assets);
  expect(fixture.imageRequests).toHaveLength(0);
  // Older saved batches have no count diagnostics; reading them still exposes the discrepancy.
  fixture.runtime.database.query("UPDATE model_jobs SET data=json_remove(data,'$.imageResult','$.imageRequest') WHERE id=?").run(done.jobId);
  expect((await api(path)).data[0].imageResult).toEqual(done.imageResult);
  expect((await api(path)).data[0].imageRequest).toBeUndefined();
  expect(fixture.imageRequests).toHaveLength(0);
});

test('invalid image rows fail once instead of repeatedly attempting to save empty outputs', async () => {
  fixture.controls.imageResponseShape = 'invalid';
  const project = (await api('/api/image-projects', { ...input(), modelId: 'qwen-image', params: { ...parameters, count: 2 } })).data;
  const node = canvasFor(project).nodes[0];
  const done = await waitJob((await api(`/api/model/image-history?projectId=${project.id}&canvasId=${project.firstCanvas.id}&nodeId=${node.id}`)).data[0].jobId);
  expect(done.status).toBe('failed'); expect(done.errorCode).toBe('OUTPUT_MISSING');
  expect(done.imageRequest.parameters).toMatchObject({ n: 1, batch_size: 1 });
  expect(done.assets).toHaveLength(0);
  await api('/api/model/jobs/' + done.jobId);
  expect(fixture.imageRequests).toHaveLength(1);
});

test('Qwen capabilities do not leak to other models and unsupported parameters never submit', async () => {
  for (const [modelId, params] of [
    ['qwen-image', { ...parameters, count: 5 }],
    ['qwen-image', { ...parameters, background: 'transparent' }],
    ['dall-e-3', { ...parameters, count: 2 }],
    ['image-model', { ...parameters, count: 4 }],
  ] as const) {
    expect((await api('/api/image-projects', { ...input(), modelId, params })).errorCode).toBe('PARAMETER_UNSUPPORTED');
  }
  expect(fixture.imageRequests).toHaveLength(0); expect((await api('/api/projects')).data).toHaveLength(0);
  const route = { taskType: 'image', adapterType: 'siliconflow-image', enabled: true, params: {} };
  const qwen = imageCapability({ modelKey: 'Qwen/Qwen-Image', routes: [route] });
  const settings = { ...parameters, ratio: '3:2', count: 4, background: 'transparent' };
  const repaired = normalizeImageParams(qwen, settings);
  expect(repaired).toEqual({ ...settings, background: 'auto' });
  expect(imageSize(qwen, repaired)).toBe('1584x1056');
  expect(qwen.resolutions[0].sizes).toEqual({ '1:1': '1328x1328', '16:9': '1664x928', '9:16': '928x1664', '4:3': '1472x1140', '3:4': '1140x1472', '3:2': '1584x1056', '2:3': '1056x1584' });
  expect(imageCapability({ modelKey: 'other-model', routes: [route] }).counts).toEqual([1]);
  expect(imageCapability({ modelKey: 'gpt-image-1', routes: [route] }).backgrounds).toEqual(['auto']);
  const restricted = imageCapability({ modelKey: 'Qwen/Qwen-Image', routes: [{ ...route, params: { ratios: ['9:16'] } }] });
  expect(normalizeImageParams(restricted, repaired)).toEqual({ ...repaired, ratio: '9:16' });
});

test('failed single requests preserve progress and concurrent completion clicks generate only the missing images', async () => {
  fixture.controls.failImageAt = 2;
  const request = { ...input(), modelId: 'qwen-image', params: { ...parameters, count: 4 } };
  const project = (await api('/api/image-projects', request)).data, node = canvasFor(project).nodes[0];
  const path = `/api/model/image-history?projectId=${project.id}&canvasId=${project.firstCanvas.id}&nodeId=${node.id}`;
  const failed = await waitJob((await api(path)).data[0].jobId);
  expect(failed.status).toBe('failed'); expect(failed.assets).toHaveLength(1); expect(failed.canCompleteImages).toBe(true);
  expect(fixture.imageRequests).toHaveLength(2);
  await api('/api/model/jobs/' + failed.jobId); expect(fixture.imageRequests).toHaveLength(2);
  const [first, duplicate] = await Promise.all([api(`/api/model/jobs/${failed.jobId}/complete-images`, {}), api(`/api/model/jobs/${failed.jobId}/complete-images`, {})]);
  expect(first.status).toBe(202); expect(duplicate.data.jobId).toBe(first.data.jobId);
  const done = await waitJob(failed.jobId);
  expect(done.assets).toHaveLength(4); expect(done.assets[0]).toEqual(failed.assets[0]);
  expect(done.imageResult.complete).toBe(true); expect(done.canCompleteImages).toBe(false);
  expect(fixture.imageRequests).toHaveLength(5);
  expect((await api(path)).data).toHaveLength(1);
  await api(`/api/model/jobs/${failed.jobId}/complete-images`, {});
  expect(fixture.imageRequests).toHaveLength(5);
});

test('legacy incomplete batches can be completed without replacing their original image', async () => {
  const project = (await api('/api/image-projects', { ...input(), modelId: 'qwen-image' })).data, node = canvasFor(project).nodes[0];
  const path = `/api/model/image-history?projectId=${project.id}&canvasId=${project.firstCanvas.id}&nodeId=${node.id}`;
  const first = await waitJob((await api(path)).data[0].jobId);
  const stored = fixture.store.findJob(first.jobId)!;
  fixture.store.updateJob(first.jobId, 'succeeded', { sequentialImages: undefined, imageRequests: undefined, imageResult: undefined,
    effectiveParams: { ...stored.effectiveParams, count: 4 }, inputSnapshot: { ...stored.inputSnapshot, params: { ...stored.inputSnapshot.params, count: 4 } } });
  expect((await api(path)).data[0].canCompleteImages).toBe(true);
  await api(`/api/model/jobs/${first.jobId}/complete-images`, {});
  const done = await waitJob(first.jobId);
  expect(done.assets).toHaveLength(4); expect(done.assets[0]).toEqual(first.assets[0]);
  expect(fixture.imageRequests).toHaveLength(4); expect(done.imageRequests).toHaveLength(3);
});

test('stopping an active batch prevents subsequent image requests and preserves finished images', async () => {
  fixture.controls.imageDelay = 120;
  const project = (await api('/api/image-projects', { ...input(), modelId: 'qwen-image', params: { ...parameters, count: 4 } })).data;
  const node = canvasFor(project).nodes[0];
  const jobId = (await api(`/api/model/image-history?projectId=${project.id}&canvasId=${project.firstCanvas.id}&nodeId=${node.id}`)).data[0].jobId;
  for (let i = 0; i < 100 && fixture.imageRequests.length < 2; i++) await Bun.sleep(10);
  const stopped = (await api(`/api/model/jobs/${jobId}/cancel`, {})).data;
  expect(stopped.status).toBe('detached'); expect(stopped.assets).toHaveLength(1);
  await Bun.sleep(180);
  expect(fixture.imageRequests).toHaveLength(2);
  expect((await api('/api/model/jobs/' + jobId)).data.assets).toHaveLength(1);
});

test('an interrupted in-flight image request is never automatically posted again', async () => {
  const project = (await api('/api/image-projects', { ...input(), modelId: 'qwen-image' })).data, node = canvasFor(project).nodes[0];
  const path = `/api/model/image-history?projectId=${project.id}&canvasId=${project.firstCanvas.id}&nodeId=${node.id}`;
  const first = await waitJob((await api(path)).data[0].jobId);
  fixture.store.updateJob(first.jobId, 'submitting', { imageInFlight: 1, effectiveParams: { ...first.effectiveParams, count: 4 }, imageResult: undefined });
  createModelMedia({ store: fixture.store, findProject: () => null, readReference: async () => { throw Error('unused'); }, writeAsset: async () => { throw Error('unused'); } });
  const unknown = (await api('/api/model/jobs/' + first.jobId)).data;
  expect(unknown.status).toBe('submission_unknown'); expect(unknown.assets).toHaveLength(1);
  expect((await api(`/api/model/jobs/${first.jobId}/complete-images`, {})).status).toBe(409);
  expect(fixture.imageRequests).toHaveLength(1);
  await api(`/api/model/jobs/${first.jobId}/cancel`, {});
});
test('studio state survives the desktop storage API with separate text and image models', async () => {
  const draft = { version: 1, draftId: 'draft', prompt: '白猫', generationType: 'image', textChoice: 'text-b', imageModelId: 'checkpoint', params: parameters, originalPrompt: '', suggestion: null, creation: input() };
  expect((await api('/api/ui-state/h3-studio-draft-v1', { value: draft }, 'PUT')).status).toBe(200);
  expect((await api('/api/ui-state')).data['h3-studio-draft-v1']).toEqual(draft);
});
test('capability validation keeps unsupported background, ratio and count choices out of requests', () => {
  const capability = imageCapability({ modelKey: 'dall-e-3', routes: [{ taskType: 'image', adapterType: 'openai-images', enabled: true, params: {} }] });
  const defaults = defaultImageParams(capability);
  expect(imageSize(capability, defaults)).toBe('1024x1024');
  expect(imageParamsError(capability, { ...defaults, count: 4 })).toContain('数量');
  expect(imageParamsError(capability, { ...defaults, ratio: '16:9' })).toContain('比例');
  expect(imageParamsError(capability, { ...defaults, background: 'transparent' })).toContain('背景');
});
test('a confirmed provider failure retains its project and a new batch can retry successfully', async () => {
  fixture.controls.failImage = true;
  const request = input();
  const project = (await api('/api/image-projects', request)).data;
  const node = canvasFor(project).nodes[0];
  const path = `/api/model/image-history?projectId=${project.id}&canvasId=${project.firstCanvas.id}&nodeId=${node.id}`;
  const failed = await waitJob((await api(path)).data[0].jobId);
  expect(failed.status).toBe('failed');
  expect((await api('/api/image-projects', request)).data.id).toBe(project.id);
  expect(fixture.imageRequests).toHaveLength(1);
  fixture.controls.failImage = false;
  const retry = await api('/api/model/image-jobs', { clientRequestId: crypto.randomUUID(), taskType: 'image', projectId: project.id, canvasId: project.firstCanvas.id, nodeId: node.id, modelId: request.modelId, prompt: request.prompt, params: request.params });
  expect((await waitJob(retry.data.jobId)).status).toBe('succeeded');
  expect((await api(path)).data).toHaveLength(2);
});
test('application restart retains creation idempotency, saved images and batch provenance', async () => {
  const request = input(); const project = (await api('/api/image-projects', request)).data;
  const node = canvasFor(project).nodes[0];
  const path = `/api/model/image-history?projectId=${project.id}&canvasId=${project.firstCanvas.id}&nodeId=${node.id}`;
  const done = await waitJob((await api(path)).data[0].jobId);
  await fixture.close(); fixture = await imageCreationFixture(directory);
  expect((await api('/api/image-projects', request)).data.id).toBe(project.id);
  expect((await api(path)).data[0]).toMatchObject({ jobId: done.jobId, prompt: request.prompt, modelId: request.modelId });
  expect((await fetch(fixture.runtime.url + done.assets[0].url)).status).toBe(200);
  expect(fixture.imageRequests).toHaveLength(0);
});
