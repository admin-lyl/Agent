import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { imageCreationFixture } from './fixtures/imageCreation';

let directory: string;
let fixture: Awaited<ReturnType<typeof imageCreationFixture>>;
beforeEach(async () => { directory = mkdtempSync(join(tmpdir(), 'h3-prompt-optimization-')); fixture = await imageCreationFixture(directory); });
afterEach(async () => {
  await fixture.close();
  if (dirname(directory) !== resolve(tmpdir())) throw Error('Unexpected test directory');
  rmSync(directory, { recursive: true, force: true });
});
async function api(path: string, body?: unknown, method = body ? 'POST' : 'GET') {
  const response = await fetch(fixture.runtime.url + path, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  return { status: response.status, ...await response.json() };
}

test('video optimization uses the selected text model and video instructions without creating projects or media tasks', async () => {
  const prompt = '5秒白猫走过雨夜街角，两个镜头，字幕保留“晚安”，不要旁白。';
  const result = await api('/api/video-prompt/optimize', { prompt, textModelId: 'text-b', ratio: '1:1', background: 'transparent' });
  expect(result.status).toBe(200);
  expect(result.data).toMatchObject({ modelId: 'text-b', modelName: '文本模型 B' });
  expect(result.data.prompt).toContain('平稳跟随');
  const request = fixture.textRequests[0];
  expect(request.model).toBe('text-b');
  expect(JSON.parse(request.messages[1].content)).toEqual({ prompt, textModelId: 'text-b' });
  expect(request.messages[0].content).toContain('本次任务是优化视频创作描述');
  expect(request.messages[0].content).toContain('保留用户已经写好的分镜顺序和每镜时长');
  expect((await api('/api/workspace')).data.root).toBe('');
  expect((await api('/api/projects')).data).toEqual([]);
  expect(fixture.imageRequests).toHaveLength(0);
  expect(fixture.videoRequests).toHaveLength(0);
});

test('video optimization rejects unsupported adapters and invalid model output, and allows retry', async () => {
  const input = { prompt: '白猫走过街角', textModelId: 'storyboard-only' };
  expect((await api('/api/video-prompt/optimize', input)).errorCode).toBe('PROMPT_OPTIMIZATION_UNSUPPORTED');
  expect(fixture.textRequests).toHaveLength(0);
  fixture.controls.badText = true;
  const failed = await api('/api/video-prompt/optimize', { ...input, textModelId: 'text-b' });
  expect(failed.status).toBe(502);
  expect(failed.errorCode).toBe('STRUCTURED_OUTPUT_INVALID');
  fixture.controls.badText = false;
  expect((await api('/api/video-prompt/optimize', { ...input, textModelId: 'text-b' })).status).toBe(200);
  expect((await api('/api/projects')).data).toEqual([]);
  expect(fixture.videoRequests).toHaveLength(0);
});

test('long video originals and pending suggestions survive desktop draft persistence', async () => {
  const prompt = '雨夜街角，人物缓缓向前走。'.repeat(4000);
  const result = await api('/api/video-prompt/optimize', { prompt, textModelId: 'text-b' });
  expect(result.status).toBe(200);
  expect(JSON.parse(fixture.textRequests[0].messages[1].content).prompt).toBe(prompt);
  const draft = { version: 1, draftId: 'video-optimization', generationType: 'video', prompt, originalPrompt: '',
    textChoice: 'text-b', imageModelId: '', params: { ratio: '1:1', resolution: 'standard', count: 1, background: 'auto' },
    suggestion: { ...result.data, context: JSON.stringify({ prompt, model: 'text-b', type: 'video' }) }, creation: null };
  expect((await api('/api/ui-state/h3-studio-draft-v1', { value: draft }, 'PUT')).status).toBe(200);
  expect((await api('/api/ui-state')).data['h3-studio-draft-v1']).toEqual(draft);
  const adopted = { ...draft, prompt: result.data.prompt, originalPrompt: prompt, suggestion: null };
  expect((await api('/api/ui-state/h3-studio-draft-v1', { value: adopted }, 'PUT')).status).toBe(200);
  expect((await api('/api/ui-state')).data['h3-studio-draft-v1']).toEqual(adopted);
  expect((await api('/api/video-prompt/optimize', { prompt: 'x'.repeat(100_001), textModelId: 'text-b' })).status).toBe(400);
  expect(fixture.textRequests).toHaveLength(1);
});
