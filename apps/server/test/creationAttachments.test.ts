import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { attachmentFixture } from './fixtures/creationAttachments';
import { fixturePng } from './fixtures/imageCreation';
import { startServer } from '../src/runtime';
import { attachmentLimits, textModelSupportsImages } from '../../../shared/creationAttachments';

let directory: string;
let fixture: Awaited<ReturnType<typeof attachmentFixture>>;
let runtimeClosed = false;
beforeEach(async () => { runtimeClosed = false; directory = mkdtempSync(join(tmpdir(), 'h3-attachments-')); fixture = await attachmentFixture(directory); });
afterEach(async () => {
  if (runtimeClosed) fixture.mock.stop(true);
  else await fixture.close();
  if (dirname(directory) !== resolve(tmpdir())) throw Error('Unexpected test directory');
  rmSync(directory, { recursive: true, force: true });
});
async function api(path: string, body?: unknown, method = body ? 'POST' : 'GET') {
  const response = await fetch(fixture.runtime.url + path, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  return { status: response.status, ...await response.json() };
}
async function upload(name: string, body: Buffer | string) {
  const response = await fetch(fixture.runtime.url + '/api/creation-attachments?name=' + encodeURIComponent(name), { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body });
  return { status: response.status, ...await response.json() };
}
const prompt = '根据参考素材创作';
const params = { ratio: '1:1', resolution: 'standard', count: 1, background: 'auto' };
const content = (request: any) => request.messages.at(-1).content;
const sentInput = (request: any) => JSON.parse(typeof content(request) === 'string' ? content(request) : content(request).find((part: any) => part.type === 'text').text);
async function references() {
  return [(await upload('外观.png', fixturePng(1))).data, (await upload('创作要求.md', '# 产品要求\n主体为蓝色玻璃茶杯，背景纯白。')).data];
}
async function waitImages(count: number) {
  for (let i = 0; i < 100 && fixture.imageRequests.length < count; i++) await Bun.sleep(30);
  expect(fixture.imageRequests).toHaveLength(count);
}

test('uploads before choosing workspace, validates formats/size/encoding, deduplicates retries and prevents traversal', async () => {
  expect((await api('/api/workspace')).data.root).toBe('');
  const image = await upload('../外观.PNG', fixturePng(0));
  expect(image.status).toBe(201); expect(image.data.name).toBe('外观.PNG');
  expect((await upload('外观.PNG', fixturePng(0))).data.id).toBe(image.data.id);
  const response = await fetch(fixture.runtime.url + '/api/creation-attachments/' + image.data.id + '/content');
  expect(response.headers.get('content-type')).toContain('image/png');
  expect(Buffer.from(await response.arrayBuffer())).toEqual(fixturePng(0));
  expect((await upload('script.exe', 'bad')).status).toBe(400);
  expect((await upload('fake.png', 'not an image')).status).toBe(400);
  expect((await upload('empty.txt', '')).status).toBe(400);
  expect((await upload('binary.txt', Buffer.from([0xff, 0x00]))).status).toBe(400);
  expect((await upload('big.md', 'x'.repeat(attachmentLimits.textBytes + 1))).status).toBe(400);
  expect((await upload('big.png', Buffer.alloc(attachmentLimits.imageBytes + 1))).status).toBeGreaterThanOrEqual(400);
  const utf16 = (await upload('中文.txt', Buffer.concat([Buffer.from([255,254]), Buffer.from('中文要求', 'utf16le')]))).data;
  expect(await (await fetch(fixture.runtime.url + '/api/creation-attachments/' + utf16.id + '/content')).text()).toBe('中文要求');
  expect((await api('/api/creation-attachments/not-an-id')).status).toBe(400);
  expect((await api('/api/creation-attachments/' + 'a'.repeat(64))).status).toBe(404);
  expect((await api('/api/projects')).data).toHaveLength(0);
});

test('OpenAI and Anthropic optimization receive image bytes and decoded text; nonvision models reject before sending', async () => {
  const files = await references(); const attachmentIds = files.map(file => file.id);
  for (const endpoint of ['image', 'video']) for (const textModelId of ['vision', 'claude-vision']) {
    const before = fixture.textRequests.length;
    const result = await api(`/api/${endpoint}-prompt/optimize`, { prompt, textModelId, attachmentIds });
    expect(result.status).toBe(200);
    const calls = fixture.textRequests.slice(before); expect(calls).toHaveLength(2);
    for (const call of calls) {
      expect(sentInput(call).prompt).toContain('蓝色玻璃茶杯');
      const image = content(call)[1];
      if (textModelId === 'vision') expect(image.image_url.url).toBe('data:image/png;base64,' + fixturePng(1).toString('base64'));
      else expect(image.source).toEqual({ type: 'base64', media_type: 'image/png', data: fixturePng(1).toString('base64') });
    }
  }
  const before = fixture.textRequests.length;
  expect((await api('/api/video-prompt/optimize', { prompt, textModelId: 'text-a', attachmentIds })).errorCode).toBe('VISION_UNSUPPORTED');
  expect(fixture.textRequests).toHaveLength(before);
  expect((await api('/api/video-prompt/optimize', { prompt, textModelId: 'text-a', attachmentIds, useAttachmentImages: false })).status).toBe(200);
  expect(typeof content(fixture.textRequests.at(-1))).toBe('string');
  expect(sentInput(fixture.textRequests.at(-1)).prompt).toContain('蓝色玻璃茶杯');
});

test('JSON attachments preserve text in previews, model context and project assets with text size limits', async () => {
  const source = '{\n  "角色": "红衣女孩",\n  "镜头": [{ "描述": "雨夜车站", "时长": 5 }]\n}\n';
  const uploaded = await upload('分镜.JSON', source);
  expect(uploaded.status).toBe(201);
  expect(uploaded.data).toMatchObject({ name: '分镜.JSON', kind: 'text', mimeType: 'application/json' });
  const preview = await fetch(fixture.runtime.url + '/api/creation-attachments/' + uploaded.data.id + '/content');
  expect(preview.headers.get('content-type')).toContain('application/json');
  expect(await preview.text()).toBe(source);
  const utf16 = await upload('角色.json', Buffer.concat([Buffer.from([255,254]), Buffer.from(source, 'utf16le')]));
  expect(utf16.status).toBe(201);
  expect(await (await fetch(fixture.runtime.url + '/api/creation-attachments/' + utf16.data.id + '/content')).text()).toBe(source);
  expect((await upload('过大.json', JSON.stringify({ text: 'x'.repeat(attachmentLimits.textBytes) }))).status).toBe(400);
  expect((await upload('二进制.json', Buffer.from([0xff,0x00]))).status).toBe(400);
  const optimized = await api('/api/video-prompt/optimize', { prompt, textModelId: 'text-a', attachmentIds: [uploaded.data.id] });
  expect(optimized.status).toBe(200);
  expect(typeof content(fixture.textRequests.at(-1))).toBe('string');
  expect(sentInput(fixture.textRequests.at(-1)).prompt).toContain(source);
  const created = await api('/api/projects', { name: 'JSON 创作', directory, originalPrompt: prompt, attachmentIds: [uploaded.data.id] });
  expect(created.status).toBe(201);
  const canvas = (await api('/api/canvases/' + created.data.firstCanvas.id)).data;
  expect(canvas.nodes).toHaveLength(1);
  expect(canvas.nodes[0]).toMatchObject({ type: 'text', data: { text: source, attachmentId: uploaded.data.id } });
  const url = new URL(canvas.nodes[0].data.attachmentUrl, fixture.runtime.url);
  expect(url.searchParams.get('path')).toEndWith('.json');
  expect(await (await fetch(url)).text()).toBe(source);
});

test('storyboard analysis and planning receive references; project preserves assets without assigning a first frame', async () => {
  const files = await references(), attachmentIds = files.map(file => file.id);
  const input = { prompt, attachmentIds, textMode: 'model', textModelId: 'vision', duration: 5, shots: 1 };
  const analysis = await api('/api/storyboard/analyze', input); expect(analysis.status).toBe(200);
  const plan = await api('/api/storyboard/plan', { ...input, confirmedBrief: analysis.data }); expect(plan.status).toBe(200);
  expect(fixture.textRequests).toHaveLength(2);
  for (const call of fixture.textRequests) {
    expect(sentInput(call).prompt).toContain('蓝色玻璃茶杯');
    expect(content(call)[1].image_url.url).toBe('data:image/png;base64,' + fixturePng(1).toString('base64'));
  }
  const created = await api('/api/projects', { name: '附件视频', directory, originalPrompt: prompt, storyboard: { ...plan.data, id: crypto.randomUUID() }, attachmentIds });
  expect(created.status, JSON.stringify(created)).toBe(201);
  const canvas = (await api('/api/canvases/' + created.data.firstCanvas.id)).data;
  expect(canvas.nodes.filter((node: any) => node.data.attachmentId)).toHaveLength(2);
  expect(canvas.edges.some((edge: any) => edge.source.startsWith('attachment-'))).toBe(false);
  expect(fixture.videoRequests).toHaveLength(0);
  const image = canvas.nodes.find((node: any) => node.type === 'image');
  expect(Buffer.from(await (await fetch(fixture.runtime.url + image.data.url)).arrayBuffer())).toEqual(fixturePng(1));
  expect((await api('/api/storyboard/analyze', { ...input, textMode: 'rules' })).errorCode).toBe('VISION_UNSUPPORTED');
  expect((await api('/api/storyboard/plan', { ...input, textMode: 'rules', useAttachmentImages: false })).status).toBe(200);
});

test('image creation sends multipart image bytes and text once, creates reusable linked nodes and deduplicates creation', async () => {
  const files = await references(), attachmentIds = files.map(file => file.id);
  const input = { requestId: crypto.randomUUID(), prompt, modelId: 'gpt-image', directory, params, attachmentIds };
  const created = await api('/api/image-projects', input); expect(created.status).toBe(201);
  expect((await api('/api/image-projects', input)).data.id).toBe(created.data.id);
  await waitImages(1);
  const sent = fixture.imageRequests[0]; expect(sent.references).toEqual([fixturePng(1).toString('base64')]);
  expect(sent.prompt.match(/蓝色玻璃茶杯/g)).toHaveLength(1);
  const canvas = (await api('/api/canvases/' + created.data.firstCanvas.id)).data;
  expect(canvas.nodes).toHaveLength(3); expect(canvas.edges).toHaveLength(2);
  expect(canvas.nodes.find((node: any) => node.type === 'imageGeneration').data.prompt).toBe(prompt);
  expect(canvas.edges.map((edge: any) => edge.targetHandle).sort()).toEqual(['prompt', 'reference']);
  const image = canvas.nodes.find((node: any) => node.type === 'image');
  // Project assets remain independent of the staged draft copy.
  writeFileSync(join(directory, 'creation-attachments', attachmentIds[0]), 'corrupt staged copy');
  expect(Buffer.from(await (await fetch(fixture.runtime.url + image.data.url)).arrayBuffer())).toEqual(fixturePng(1));
  expect((await api('/api/creation-attachments/' + attachmentIds[0] + '/content')).errorCode).toBe('ATTACHMENT_CHANGED');
  expect((await upload('外观.png', fixturePng(1))).data.id).toBe(attachmentIds[0]);
  expect(Buffer.from(await (await fetch(fixture.runtime.url + '/api/creation-attachments/' + attachmentIds[0] + '/content')).arrayBuffer())).toEqual(fixturePng(1));
  expect((await api('/api/projects')).data).toHaveLength(1);
});

test('unsupported image routes reject before project creation; opt-out retains assets while sending only text', async () => {
  const files = await references(), attachmentIds = files.map(file => file.id);
  const input = { requestId: crypto.randomUUID(), prompt, modelId: 'dall-e-3', directory, params, attachmentIds };
  expect((await api('/api/image-projects', input)).status).toBe(400);
  expect((await api('/api/projects')).data).toHaveLength(0); expect(fixture.imageRequests).toHaveLength(0);
  const created = await api('/api/image-projects', { ...input, useAttachmentImages: false }); expect(created.status).toBe(201);
  await waitImages(1); expect(fixture.imageRequests[0].references).toBeUndefined();
  expect(fixture.imageRequests[0].prompt).toContain('蓝色玻璃茶杯');
  const canvas = (await api('/api/canvases/' + created.data.firstCanvas.id)).data;
  expect(canvas.nodes.some((node: any) => node.type === 'image')).toBe(true);
  expect(canvas.edges.map((edge: any) => edge.targetHandle)).toEqual(['prompt']);
});

test('invalid or excessive references and overlong context fail without a model call', async () => {
  const file = (await upload('long.txt', 'x'.repeat(12000))).data;
  const input = { prompt, textModelId: 'vision', attachmentIds: [file.id] };
  expect((await api('/api/image-prompt/optimize', input)).errorCode).toBe('ATTACHMENT_CONTEXT_TOO_LONG');
  expect((await api('/api/image-prompt/optimize', { ...input, attachmentIds: [file.id, file.id] })).status).toBe(400);
  expect((await api('/api/image-prompt/optimize', { ...input, attachmentIds: Array.from({ length: 11 }, (_, i) => i.toString(16).padStart(64, '0')) })).status).toBe(400);
  expect((await api('/api/image-prompt/optimize', { ...input, attachmentIds: ['..\\secret'] })).status).toBe(400);
  expect((await api('/api/image-prompt/optimize', { ...input, attachmentIds: ['f'.repeat(64)] })).errorCode).toBe('ATTACHMENT_MISSING');
  expect(fixture.textRequests).toHaveLength(0);
});

test('desktop drafts and attachment contents survive backend restart on a new port', async () => {
  const attachments = await references();
  const jsonText = '{"人物":"红衣女孩"}';
  attachments.push((await upload('角色.json', jsonText)).data);
  const draft = { version: 1, draftId: 'draft', prompt, textMode: 'model', textModelId: 'vision', saveDirectory: '', attachments, useAttachmentImages: false };
  expect((await api('/api/ui-state/h3-creation-draft-v1', { value: draft }, 'PUT')).status).toBe(200);
  const studio = { version: 1, draftId: 'studio', prompt, generationType: 'video', textChoice: 'vision', imageModelId: 'gpt-image', params, originalPrompt: '', suggestion: null, creation: null, attachments, useAttachmentImages: false };
  expect((await api('/api/ui-state/h3-studio-draft-v1', { value: studio }, 'PUT')).status).toBe(200);
  await fixture.runtime.close(); runtimeClosed = true;
  const restarted = await startServer({ dataDirectory: directory });
  try {
    const state = (await (await fetch(restarted.url + '/api/ui-state')).json()).data;
    expect(state['h3-creation-draft-v1']).toEqual(draft); expect(state['h3-studio-draft-v1']).toEqual(studio);
    const response = await fetch(restarted.url + '/api/creation-attachments/' + attachments[0].id + '/content');
    expect(Buffer.from(await response.arrayBuffer())).toEqual(fixturePng(1));
    expect(readFileSync(join(directory, 'creation-attachments', attachments[0].id))).toEqual(fixturePng(1));
    expect(await (await fetch(restarted.url + '/api/creation-attachments/' + attachments[2].id + '/content')).text()).toBe(jsonText);
  } finally { await restarted.close(); }
});

test('vision capability honors explicit opt-out and custom vision configuration', () => {
  const model = (modelKey: string, params = {}) => ({ modelKey, routes: [{ taskType: 'text', enabled: true, adapterType: 'openai-chat', params }] });
  expect(textModelSupportsImages(model('unknown-text'))).toBe(false);
  expect(textModelSupportsImages(model('gpt-4o'))).toBe(true);
  expect(textModelSupportsImages(model('gpt-4o', { vision: false }))).toBe(false);
  expect(textModelSupportsImages(model('private-vlm', { vision: true }))).toBe(true);
});
