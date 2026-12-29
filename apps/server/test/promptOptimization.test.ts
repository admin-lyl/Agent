import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { imageCreationFixture } from './fixtures/imageCreation';
import { defaultOptimizationOptions } from '@h3-video/shared/promptOptimization';
import { missingPromptConstraints } from '../src/modules/storyboard/promptOptimizationConstraints';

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
  expect(fixture.textRequests).toHaveLength(2);
  expect(fixture.textRequests.every(request => request.model === 'text-b')).toBe(true);
  const request = fixture.textRequests[1];
  expect(request.model).toBe('text-b');
  const payload = JSON.parse(request.messages[1].content);
  expect(payload).toMatchObject({ prompt, textModelId: 'text-b', mode: 'video', options: defaultOptimizationOptions() });
  expect(payload.ratio).toBeUndefined(); expect(payload.background).toBeUndefined();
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
  expect(fixture.textRequests).toHaveLength(2);
});

test('automatic mixed intent composes only relevant templates and grounds extracted constraints', async () => {
  const prompt = '动漫风格的茶饮广告，山间茶园，5秒，一个镜头，无字幕。';
  fixture.controls.analysis = { purpose: 'advertising', subjects: ['product', 'landscape'], style: 'anime',
    constraints: ['5秒', '一个镜头', '无字幕', '虚构的要求'], missingDetails: ['主体位置'], completeness: 'brief', conflicts: [] };
  const result = await api('/api/video-prompt/optimize', { prompt, textModelId: 'text-b' });
  expect(result.status).toBe(200);
  expect(result.data.optimization).toMatchObject({ source: 'auto', profile: { purpose: 'advertising', subjects: ['product', 'landscape'], style: 'anime' }, constraints: ['5秒', '一个镜头', '无字幕'] });
  const instruction = fixture.textRequests[1].messages[0].content;
  expect(instruction).toContain('[purpose.advertising]');
  expect(instruction).toContain('[subject.product]'); expect(instruction).toContain('[subject.landscape]');
  expect(instruction).toContain('[style.anime]'); expect(instruction).not.toContain('[style.realistic]');
  expect(instruction).not.toContain('[purpose.documentary]');
  expect(result.data.optimization.templates.every((item: any) => item.version === 1)).toBe(true);
});

test('fully manual classification makes one call and uses the requested intensity and image parameters', async () => {
  const options = { purpose: 'advertising', subjects: ['product', 'landscape'], style: 'anime', intensity: 'light' };
  const result = await api('/api/image-prompt/optimize', { prompt: '茶饮广告', textModelId: 'text-b', ratio: '3:4', background: 'transparent', options });
  expect(result.status).toBe(200); expect(fixture.textRequests).toHaveLength(1);
  expect(result.data.optimization.source).toBe('manual');
  const request = fixture.textRequests[0];
  expect(JSON.parse(request.messages[1].content)).toMatchObject({ options, ratio: '3:4', background: 'transparent' });
  expect(request.messages[0].content).toContain('[intensity.light]');
  expect(request.messages[0].content).toContain('本次任务是优化单张图片');
  expect(request.messages[0].content).not.toContain('你是专业的视频创作助手');
});

test('partial overrides win over automatic guesses without replacing unrelated dimensions', async () => {
  const result = await api('/api/video-prompt/optimize', { prompt: '动漫风格的茶饮广告', textModelId: 'text-b', options: { purpose: 'product', intensity: 'creative' } });
  expect(result.status).toBe(200);
  expect(result.data.optimization).toMatchObject({ source: 'mixed', profile: { purpose: 'product', subjects: ['product', 'landscape'], style: 'anime' } });
  expect(fixture.textRequests[1].messages[0].content).toContain('[intensity.creative]');
});

test('ambiguous intent keeps general purpose and an open style, invalid profiles cannot select templates', async () => {
  const input = { prompt: '想拍一个画面', textModelId: 'text-b' };
  const result = await api('/api/video-prompt/optimize', input);
  expect(result.data.optimization.profile).toEqual({ purpose: 'general', subjects: ['other'], style: 'preserve' });
  fixture.controls.analysis = { purpose: 'unknown-template', subjects: ['other'], style: 'preserve', constraints: [], missingDetails: [], completeness: 'brief', conflicts: [] };
  const before = fixture.textRequests.length;
  expect((await api('/api/video-prompt/optimize', input)).errorCode).toBe('STRUCTURED_OUTPUT_INVALID');
  expect(fixture.textRequests).toHaveLength(before + 1);
});

test('automatic subjects preserve an explicit pair of people when the model guesses other', async () => {
  const prompt = '生成两个人在海边散步的场景';
  fixture.controls.analysis = { purpose: 'general', subjects: ['other'], style: 'preserve',
    constraints: ['两个人'], missingDetails: [], completeness: 'brief', conflicts: ['options.subjects 手动设置为 [\'other\']，与原文明确要求的“两个人”不一致'] };
  const result = await api('/api/video-prompt/optimize', { prompt, textModelId: 'text-b' });
  expect(result.status).toBe(200);
  expect(result.data.optimization.profile.subjects).toEqual(['person']);
  expect(result.data.optimization.source).toBe('auto');
  expect(fixture.textRequests).toHaveLength(2);
  const rewrite = JSON.parse(fixture.textRequests[1].messages[1].content);
  expect(rewrite.options.subjects).toEqual([]);
  expect(rewrite.profile.subjects).toEqual(['person']);
  expect(fixture.textRequests[1].messages[0].content).toContain('自动分类只是改写参考');
});

test('automatic rewrite conflict is retried as a model error, without blaming user settings', async () => {
  const prompt = '生成两个人在海边散步的场景';
  let attempts = 0;
  fixture.controls.optimizationRewrite = () => ++attempts === 1
    ? { prompt: '', summary: [], conflicts: ['options.subjects 手动设置为 [\'other\']，与原文明确要求的“两个人”不一致'] }
    : { prompt: '两个人在海边散步，海浪轻拍岸边。', summary: ['补充海浪动作'], conflicts: [] };
  const result = await api('/api/video-prompt/optimize', { prompt, textModelId: 'text-b' });
  expect(result.status).toBe(200);
  expect(result.data.prompt).toContain('两个人');
  expect(attempts).toBe(2);
  expect(fixture.textRequests).toHaveLength(3);
  expect(fixture.textRequests[2].messages[0].content).toContain('上一次回复把自动识别分类当成手动设置');
});

test('repeated automatic conflict reports a model error instead of asking the user to change the original', async () => {
  fixture.controls.optimizationRewrite = () => ({ prompt: '', summary: [], conflicts: ['options.subjects 手动设置为 other'] });
  const result = await api('/api/video-prompt/optimize', { prompt: '生成两个人在海边散步的场景', textModelId: 'text-b' });
  expect(result.status).toBe(502);
  expect(result.errorCode).toBe('STRUCTURED_OUTPUT_INVALID');
  expect(fixture.textRequests).toHaveLength(3);
});

test('mixed settings still report a conflict with a manual style choice', async () => {
  fixture.controls.optimizationRewrite = () => ({ prompt: '', summary: [], conflicts: ['原文要求写实摄影，手动选择了动漫'] });
  const result = await api('/api/image-prompt/optimize', { prompt: '必须写实摄影的茶饮', textModelId: 'text-b', options: { style: 'anime' } });
  expect(result.status).toBe(409);
  expect(result.errorCode).toBe('PROMPT_OPTIMIZATION_CONFLICT');
  expect(fixture.textRequests).toHaveLength(2);
});

test('classification and manual rewrite conflicts return actionable errors without adopting a suggestion', async () => {
  const input = { prompt: '必须写实摄影的茶饮', textModelId: 'text-b', options: { style: 'anime' } };
  fixture.controls.analysis = { purpose: 'general', subjects: ['product'], style: 'realistic', constraints: ['必须写实摄影'], missingDetails: [], completeness: 'brief', conflicts: ['原文要求写实摄影，手动选择了动漫'] };
  const detected = await api('/api/image-prompt/optimize', input);
  expect(detected.status).toBe(409); expect(detected.errorCode).toBe('PROMPT_OPTIMIZATION_CONFLICT');
  expect(fixture.textRequests).toHaveLength(1);
  fixture.controls.rewrite = { prompt: '', summary: [], conflicts: ['原文要求写实摄影，手动选择了动漫'] };
  const manual = await api('/api/image-prompt/optimize', { ...input, options: { purpose: 'product', subjects: ['product'], style: 'anime' } });
  expect(manual.errorCode).toBe('PROMPT_OPTIMIZATION_CONFLICT');
  expect(fixture.textRequests).toHaveLength(2);
  expect((await api('/api/projects')).data).toEqual([]);
});

test('lost timing, shot count, exclusions and screen text reject otherwise valid output', async () => {
  fixture.controls.rewrite = { prompt: '茶饮在茶园中，光线柔和。', summary: ['补充光线'], conflicts: [] };
  const result = await api('/api/video-prompt/optimize', { prompt: '5秒，两个镜头，无旁白，字幕保留“晚安”。', textModelId: 'text-b' });
  expect(result.status).toBe(502); expect(result.errorCode).toBe('PROMPT_CONSTRAINT_LOST');
  expect(result.message).toContain('5秒'); expect(result.message).toContain('晚安');
  expect(missingPromptConstraints('5秒，两个镜头，不要旁白，字幕“晚安”', '五秒，2个镜头，无旁白，字幕“晚安”')).toEqual([]);
  expect(missingPromptConstraints('单镜头，无字幕', '镜头切换，有字幕')).toEqual(['单镜头', '无字幕']);
});

test('second-stage invalid output and retry do not create media or leave the provider locked', async () => {
  fixture.controls.badRewrite = true;
  const input = { prompt: '茶园', textModelId: 'text-b' };
  expect((await api('/api/image-prompt/optimize', input)).errorCode).toBe('STRUCTURED_OUTPUT_INVALID');
  expect(fixture.textRequests).toHaveLength(2);
  fixture.controls.badRewrite = false;
  expect((await api('/api/image-prompt/optimize', input)).status).toBe(200);
  expect(fixture.imageRequests).toHaveLength(0); expect(fixture.videoRequests).toHaveLength(0);
  expect(() => fixture.store.deleteModel('text-b')).not.toThrow();
});

test('optimization options and metadata persist while legacy drafts remain accepted', async () => {
  const options = { purpose: 'advertising', subjects: ['product'], style: 'anime', intensity: 'balanced' };
  const result = await api('/api/image-prompt/optimize', { prompt: '茶饮广告', textModelId: 'text-b', options });
  const draft = { version: 1, draftId: 'optimization-settings', generationType: 'image', prompt: '茶饮广告', originalPrompt: '', textChoice: 'text-b', imageModelId: '',
    params: { ratio: '1:1', resolution: 'standard', count: 1, background: 'auto' }, optimizationOptions: options, suggestion: { ...result.data, context: 'snapshot' }, creation: null };
  expect((await api('/api/ui-state/h3-studio-draft-v1', { value: draft }, 'PUT')).status).toBe(200);
  expect((await api('/api/ui-state')).data['h3-studio-draft-v1']).toEqual(draft);
  const { optimizationOptions, ...legacy } = draft;
  expect((await api('/api/ui-state/h3-studio-draft-v1', { value: { ...legacy, suggestion: null } }, 'PUT')).status).toBe(200);
});

test('invalid options fail before contacting the model', async () => {
  for (const options of [{ style: 'unknown' }, { subjects: ['person', 'person'] }, { intensity: 'extreme' }]) {
    expect((await api('/api/image-prompt/optimize', { prompt: '茶饮', textModelId: 'text-b', options })).status).toBe(400);
  }
  expect(fixture.textRequests).toHaveLength(0);
});

test('Anthropic uses the same two stages and keeps its system role separate', async () => {
  fixture.store.addModel('fixture-provider', { displayName: 'Claude fixture', modelKey: 'claude-fixture', enabled: true, routes: [{ taskType: 'text', adapterType: 'anthropic-messages', enabled: true, params: {} }] }, 'claude-fixture');
  const result = await api('/api/image-prompt/optimize', { prompt: '动漫茶饮广告', textModelId: 'claude-fixture' });
  expect(result.status).toBe(200); expect(fixture.textRequests).toHaveLength(2);
  expect(fixture.textRequests.every(request => request.model === 'claude-fixture' && request.system.startsWith('你是帮助用户表达创作意图的视觉创作编辑'))).toBe(true);
});
