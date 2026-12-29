import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { createModelMedia, prepareMediaInput } from "../src/modules/models/modelMedia";
import { createModelStore } from "../src/modules/models/modelStore";
import { writeProjectAsset } from "../src/modules/project/projectAssets";

let db: Database;
let directory = "";
let remote: ReturnType<typeof Bun.serve>;
let store: ReturnType<typeof createModelStore>;
let submitted = 0;
let videoPolled = 0;
let lastVideoBody: Record<string, unknown> | undefined;
let lastImageBody: Record<string, any> | undefined;
let lastWorkflow: Record<string, any> | undefined;
let editImages: Uint8Array[] = [];
let editMask: Buffer | undefined;
let videoStatusResult: Record<string, unknown> | undefined;
let videoStatusHttp = 200;
const firstFramePng = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a6X8AAAAASUVORK5CYII=", "base64");

test('stopping during reference preparation prevents dispatch and refresh cannot restart it', async () => {
  let release!: () => void, entered!: () => void;
  const ready = new Promise<void>(resolve => { entered = resolve; });
  const blocked = new Promise<void>(resolve => { release = resolve; });
  const controller = new AbortController();
  const media = createModelMedia({ store, findProject: () => ({ id: 'project', directory }),
    readReference: async () => { entered(); await blocked; return { content: firstFramePng, name: 'ref.png' }; },
    writeAsset: async () => 'unused' });
  store.addModel('test-image-provider', { displayName: 'Qwen', modelKey: 'Qwen/Qwen-Image-Edit', enabled: true,
    routes: [{ taskType: 'image', adapterType: 'siliconflow-image', params: {}, enabled: true }] }, 'guarded-qwen');
  const input = { clientRequestId: 'stopped-before-dispatch', taskType: 'image', modelId: 'guarded-qwen',
    projectId: 'project', canvasId: 'canvas', nodeId: 'guarded', prompt: 'a bridge', params: { count: 2 }, images: [{ url: '/ref.png' }] };
  const pending = media.submit(input, { signal: controller.signal });
  await ready; controller.abort(); release();
  await pending.catch(() => undefined);
  const job = media.findByRequestId(input.clientRequestId)!;
  expect(job.status).toBe('failed');
  expect(job.errorCode).toBe('MEDIA_DISPATCH_STOPPED');
  expect(submitted).toBe(0);
  await media.refresh(job.jobId);
  expect(() => media.completeImages(job.jobId)).toThrow('原流程');
  for (let i = 0; i < 10 && media.hasPendingWork(); i++) await Bun.sleep(5);
  expect(submitted).toBe(0);
});

test('a stopped image batch saves the accepted result and does not dispatch its next image', async () => {
  const controller = new AbortController();
  store.addModel('test-image-provider', { displayName: 'Qwen', modelKey: 'Qwen/Qwen-Image', enabled: true,
    routes: [{ taskType: 'image', adapterType: 'siliconflow-image', params: {}, enabled: true }] }, 'guarded-qwen');
  const media = createModelMedia({ store, findProject: () => ({ id: 'project', directory }),
    readReference: async () => { throw Error('unused'); }, writeAsset: async () => { controller.abort(); return 'saved.png'; } });
  const job = await media.submit({ clientRequestId: 'stop-between-images', taskType: 'image', modelId: 'guarded-qwen',
    projectId: 'project', canvasId: 'canvas', nodeId: 'guarded', prompt: 'a bridge', params: { count: 2 } }, { signal: controller.signal });
  expect(job.status).toBe('failed');
  expect(job.assets).toHaveLength(1);
  expect(submitted).toBe(1);
  await media.refresh(job.jobId);
  expect(submitted).toBe(1);
});

beforeEach(() => {
  submitted = 0;
  videoPolled = 0;
  lastVideoBody = undefined;
  lastImageBody = undefined;
  lastWorkflow = undefined; editImages = []; editMask = undefined;
  videoStatusResult = undefined;
  videoStatusHttp = 200;
  directory = mkdtempSync(join(tmpdir(), "h3-model-media-"));
  db = new Database(":memory:");
  db.exec("CREATE TABLE settings (key TEXT PRIMARY KEY,value TEXT NOT NULL); CREATE TABLE projects (id TEXT PRIMARY KEY,name TEXT,directory TEXT,createdAt INTEGER,updatedAt INTEGER); CREATE TABLE canvases (id TEXT PRIMARY KEY,projectId TEXT,name TEXT,file TEXT,createdAt INTEGER,updatedAt INTEGER);");
  remote = Bun.serve({ port: 0, async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === '/system_stats') return Response.json({ system: { ram_total: 34_359_738_368 } });
    if (url.pathname === '/object_info') return Response.json({
      ...Object.fromEntries(['MiniMaxH3MemoryEfficientSolAttentionPatch', 'MiniMaxH3FusedModulation', 'MiniMaxH3ChunkFeedForward', 'EasyCache', 'RandomNoise', 'BasicGuider', 'KSamplerSelect', 'BasicScheduler', 'SamplerCustomAdvanced', 'VAEDecode', 'VAEDecodeAudio', 'CreateVideo', 'SaveVideo', 'LoadImage'].map(name => [name, {}])),
      UNETLoader: { input: { required: { unet_name: [['minimax_h3_fl2va_dit_16g.safetensors']] } } },
      CLIPLoader: { input: { required: { clip_name: [['qwen3vl_text_encoder.safetensors']] } } },
      VAELoader: { input: { required: { vae_name: [['minimax_h3_video_vae_fp16.safetensors', 'minimax_h3_audio_vae_fp32.safetensors']] } } },
      MiniMaxH3ImageToVideo: { input: { optional: { first_frame: ['IMAGE', {}], last_frame: ['IMAGE', {}] } } },
    });
    if (request.method === "POST" && url.pathname === "/prompt") { submitted++; lastWorkflow = (await request.json() as any).prompt; return Response.json({ prompt_id: "remote-image-1" }); }
    if (url.pathname === '/upload/image') { const form = await request.formData(); return Response.json({ name: (form.get('image') as File).name }); }
    if (url.pathname === '/images/edits') {
      submitted++; const form = await request.formData();
      editImages = await Promise.all(form.getAll('image[]').map(async file => new Uint8Array(await (file as File).arrayBuffer())));
      editMask = form.get('mask') ? Buffer.from(await (form.get('mask') as File).arrayBuffer()) : undefined;
      return Response.json({ data: [{ b64_json: firstFramePng.toString('base64') }] });
    }
    if (request.method === "POST" && url.pathname === "/video/submit") {
      submitted++; lastVideoBody = await request.json() as Record<string, unknown>;
      if (lastVideoBody.prompt === "reject reference") return Response.json({ message: JSON.stringify(lastVideoBody) }, { status: 400 });
      return Response.json({ requestId: "video-request-1" });
    }
    if (request.method === "POST" && url.pathname === "/images/generations") {
      submitted++;
      const body = await request.json() as { prompt?: string };
      lastImageBody = body;
      if (body.prompt === "octet-stream png") return Response.json({ data: [{ url: "https://images.example/generated.png" }] });
      return Response.json({ data: [{ b64_json: Buffer.from([137,80,78,71,13,10,26,10,1,2,3]).toString("base64") }] });
    }
    if (request.method === "POST" && url.pathname === "/video/status") { videoPolled++; return Response.json(videoStatusResult || { status: "Succeed", results: { videos: [{ url: `https://127.0.0.1:${remote.port}/generated.mp4` }] } }, { status: videoStatusHttp }); }
    if (url.pathname === "/history/remote-image-1") return Response.json({
      "remote-image-1": { status: { completed: true, status_str: "success" }, outputs: { "7": { images: [{ filename: "result.png", subfolder: "", type: "output" }] } } },
    });
    if (url.pathname === "/view") return new Response(Buffer.from([137,80,78,71,13,10,26,10,1,2,3]), { headers: { "Content-Type": "image/png" } });
    return new Response("missing", { status: 404 });
  } });
  store = createModelStore(db, directory);
  const baseUrl = `http://127.0.0.1:${remote.port}`;
  store.saveProvider({ name: "Test ComfyUI", providerType: "comfyui", location: "local", baseUrl, authType: "none", credentialAction: "keep", headers: {}, timeoutMs: 10_000, enabled: true }, "test-image-provider");
  store.addModel("test-image-provider", { displayName: "SD Test", modelKey: "test.safetensors", enabled: true, routes: [{ taskType: "image", adapterType: "comfyui-checkpoint-image", params: { checkpoint: "test.safetensors" }, enabled: true }] }, "test-image-model");
  store.addModel("test-image-provider", { displayName: "Cloud Image Test", modelKey: "image-test", enabled: true, routes: [{ taskType: "image", adapterType: "openai-images", params: {}, enabled: true }] }, "test-cloud-image-model");
  store.addModel("test-image-provider", { displayName: "Video Test", modelKey: "MiniMaxAI/MiniMax-H3", enabled: true, routes: [{ taskType: "video", adapterType: "siliconflow-video", params: { durations: [5, 10] }, enabled: true }] }, "test-video-model");
});

afterEach(() => {
  remote.stop(true); db.close(); rmSync(directory, { recursive: true, force: true });
});

test('video previews disclose frame-only capability even without asset bindings', () => {
  const media = createModelMedia({ store, findProject: () => ({ id: 'project', directory }),
    readReference: async () => { throw Error('preview must not read files'); }, writeAsset: async () => 'unused' });
  const plan = media.preview({ clientRequestId: crypto.randomUUID(), taskType: 'video', modelId: 'test-video-model',
    projectId: 'project', canvasId: 'canvas', nodeId: 'video', prompt: '转身', params: {}, firstFrame: { url: '/first.png' } });
  expect(plan.videoInputCapability).toMatchObject({ firstFrame: true, lastFrame: true, referenceImages: false });
  expect(plan.videoReferenceNote).toContain('间接');
  expect(plan.references.map(ref => ref.role)).toEqual(['视频首帧']);
});

test('route frame restrictions reject preview and submit before reading images or creating jobs', async () => {
  const model = store.models().find(model => model.id === 'test-video-model')!;
  store.addModel(model.providerId, { ...model, routes: model.routes.map(route => ({ ...route, params: { ...route.params, lastFrame: false } })) }, model.id);
  const media = createModelMedia({ store, findProject: () => ({ id: 'project', directory }),
    readReference: async () => { throw Error('must reject before reading'); }, writeAsset: async () => 'unused' });
  const input = { clientRequestId: crypto.randomUUID(), taskType: 'video', modelId: model.id, projectId: 'project', canvasId: 'canvas',
    nodeId: 'video', prompt: '转身', params: {}, firstFrame: { url: '/first.png' }, lastFrame: { url: '/last.png' } };
  expect(() => media.preview(input)).toThrow('最多支持 1');
  await expect(media.submit(input)).rejects.toThrow('最多支持 1');
  expect(db.query('SELECT count(*) AS count FROM model_jobs').get()).toEqual({ count: 0 });
});

describe("unified media jobs", () => {
  test('local H3 uploads two ordered input files and connects both to its video workflow', async () => {
    store.addModel('test-image-provider', { displayName: 'H3', modelKey: 'minimax-h3-local', enabled: true, routes: [{ taskType: 'video', adapterType: 'comfyui-h3-video', params: {}, enabled: true }] }, 'local-frames');
    const document = { nodes: [{ id: 'a', type: 'image', data: { url: '/a.png' } }, { id: 'b', type: 'image', data: { url: '/b.png' } }, { id: 'v', type: 'videoGeneration', data: { referenceMode: 'live' } }], edges: ['a', 'b'].map(source => ({ source, sourceHandle: 'image', target: 'v', targetHandle: 'image' })) };
    const copied = new Map<string, Buffer>();
    const media = createModelMedia({ store, findProject: () => ({ id: 'project', directory }), readCanvas: () => document,
      readReference: async (_project, reference) => ({ name: 'image.png', content: copied.get(reference.url) || (reference.url === '/b.png' ? Buffer.concat([firstFramePng, Buffer.from('last')]) : firstFramePng) }),
      writeAsset: async (_project, _canvas, _node, _name, content) => { const path = `input-${copied.size}.png`; copied.set('/api/projects/project/assets?path=' + path, Buffer.from(content)); return path; } });
    const job = await media.submit({ clientRequestId: 'local-two-frame-inputs', taskType: 'video', modelId: 'local-frames', projectId: 'project', canvasId: 'canvas', nodeId: 'v', prompt: 'transition', params: {}, useCanvasInputs: true });
    expect(job.status).toBe('queued'); expect(copied.size).toBe(2);
    expect(lastWorkflow!['9'].inputs).toMatchObject({ first_frame: ['19', 0], last_frame: ['20', 0] });
    expect(lastWorkflow!['19'].inputs.image).not.toBe(lastWorkflow!['20'].inputs.image);
    expect(job.inputReferences.firstFrame.url).not.toBe(job.inputReferences.lastFrame.url);
  });
  test('local H3 forwards the selected resolution through the media job', async () => {
    store.addModel('test-image-provider', { displayName: 'H3', modelKey: 'minimax-h3-local', enabled: true,
      routes: [{ taskType: 'video', adapterType: 'comfyui-h3-video', params: {}, enabled: true }] }, 'local-resolution');
    const media = createModelMedia({ store, findProject: () => ({ id: 'project', directory }),
      readReference: async () => ({ name: 'image.png', content: firstFramePng }), writeAsset: async () => 'unused' });
    const input = { clientRequestId: 'local-resolution-720p', taskType: 'video', modelId: 'local-resolution',
      projectId: 'project', canvasId: 'canvas', nodeId: 'video', prompt: 'test', params: { ratio: '16:9', resolution: '720p', duration: 5 } };
    const job = await media.submit(input);
    expect(job.status).toBe('queued');
    expect(job.effectiveParams.resolution).toBe('720p');
    expect(lastWorkflow!['9'].inputs).toMatchObject({ width: 1280, height: 736 });
    await expect(media.submit({ ...input, clientRequestId: 'local-resolution-1080p', params: { ...input.params, resolution: '1080p' } })).rejects.toThrow('不支持');
    expect(submitted).toBe(1);
  });
  test('keeps a frozen mask with its original image and rejects stale mask inputs before generation', async () => {
    store.addModel('test-image-provider', { displayName: 'GPT', modelKey: 'gpt-image-1', enabled: true, routes: [{ taskType: 'image', adapterType: 'openai-images', params: {}, enabled: true }] }, 'gpt-mask');
    const document: any = { nodes: [{ id: 'image', type: 'image', data: { url: '/original.png' } }, { id: 'edit', type: 'imageGeneration', data: { referenceMode: 'live', imageEdit: { sourceUrl: '/original.png', maskUrl: '/mask.png', mode: 'inpaint' } } }], edges: [{ source: 'image', target: 'edit', targetHandle: 'reference', sourceHandle: 'image' }] };
    const media = createModelMedia({ store, findProject: () => ({ id: 'project', directory }), readCanvas: () => document, readReference: async () => ({ content: firstFramePng, name: 'image.png' }), writeAsset: (project, canvas, node, name, content) => writeProjectAsset(project.directory, canvas, node, name, content) });
    const input = { clientRequestId: 'masked-canvas-edit', taskType: 'image', modelId: 'gpt-mask', projectId: 'project', canvasId: 'canvas', nodeId: 'edit', prompt: 'red flower', params: {}, useCanvasInputs: true };
    const job = await media.submit(input); expect(job.status).toBe('succeeded'); expect(editMask).toEqual(firstFramePng);
    expect(store.findJob(job.jobId)?.inputSnapshot.mask.url).toContain('/api/projects/project/assets?path=');
    document.nodes[0].data.url = '/replacement.png';
    await expect(media.submit({ ...input, clientRequestId: 'changed-masked-input' })).rejects.toThrow('原图已变化');
    expect(submitted).toBe(1);
    await expect(media.submit({ ...input, clientRequestId: 'unsupported-mask-adapter', useCanvasInputs: false, modelId: 'test-image-model', images: [{ url: '/original.png' }], mask: { url: '/mask.png' } })).rejects.toThrow('GPT');
  });
  test('resolves live canvas references, freezes input files and deduplicates after the graph changes', async () => {
    const document = { nodes: [{ id: 'image', type: 'image', data: { url: '', label: '人物' } }, { id: 'video', type: 'videoGeneration', data: { referenceMode: 'live' } }],
      edges: [{ source: 'image', sourceHandle: 'image', target: 'video', targetHandle: 'image' }] };
    const copies = new Map<string, Buffer>();
    const media = createModelMedia({ store, findProject: () => ({ id: 'project', directory }), readCanvas: () => document,
      readReference: async (_project, reference) => ({ name: 'image.png', content: copies.get(reference.url) || firstFramePng }),
      writeAsset: async (_project, _canvas, _node, _name, content) => { const path = `assets/input-${copies.size}.png`; copies.set(`/api/projects/project/assets?path=${encodeURIComponent(path)}`, Buffer.from(content)); return path; } });
    const input = { clientRequestId: 'live-canvas-video-001', taskType: 'video', modelId: 'test-video-model', projectId: 'project', canvasId: 'canvas', nodeId: 'video', prompt: '人物转身', params: {}, useCanvasInputs: true };
    await expect(media.submit(input)).rejects.toThrow('暂无内容'); expect(submitted).toBe(0);
    document.nodes[0]!.data.url = '/uploaded.png';
    const job = await media.submit(input);
    expect(lastVideoBody?.images).toEqual([{ role: 'first_frame', url: `data:image/png;base64,${firstFramePng.toString('base64')}` }]);
    const saved = store.findJob(job.jobId)! as any;
    expect(saved.inputSnapshot.firstFrame.url).toContain('/api/projects/project/assets?path=');
    expect(saved.inputSnapshot.useCanvasInputs).toBe(false);
    document.nodes[0]!.data.url = '/replacement.png';
    expect((await media.submit(input)).jobId).toBe(job.jobId); expect(submitted).toBe(1);
    expect(copies.size).toBe(1);
  });

  test('submits ordered first and last frames and rejects unsupported references before submission', async () => {
    const media = createModelMedia({ store, findProject: () => ({ id: 'project', directory }), readReference: async () => ({ name: 'image.png', content: firstFramePng }), writeAsset: async () => 'unused' });
    const input = { clientRequestId: 'ordered-frame-inputs', taskType: 'video', modelId: 'test-video-model', projectId: 'project', canvasId: 'canvas', nodeId: 'video', prompt: '移动', params: {}, firstFrame: { url: '/a.png' }, lastFrame: { url: '/b.png' } };
    await media.submit(input);
    expect((lastVideoBody?.images as any[]).map(image => image.role)).toEqual(['first_frame', 'last_frame']);
    await expect(media.submit({ ...input, clientRequestId: 'unsupported-image-ref', taskType: 'image', modelId: 'test-cloud-image-model', firstFrame: undefined, lastFrame: undefined, images: [{ url: '/a.png' }] })).rejects.toThrow('仅支持文字');
    expect(submitted).toBe(1);
  });

  test('transports every GPT image edit reference as multipart image bytes', async () => {
    store.addModel('test-image-provider', { displayName: 'GPT', modelKey: 'gpt-image-1', enabled: true, routes: [{ taskType: 'image', adapterType: 'openai-images', params: {}, enabled: true }] }, 'gpt-edit');
    const media = createModelMedia({ store, findProject: () => ({ id: 'project', directory }), readReference: async () => ({ name: 'reference.png', content: firstFramePng }), writeAsset: (project, canvas, node, name, content) => writeProjectAsset(project.directory, canvas, node, name, content) });
    const job = await media.submit({ clientRequestId: 'gpt-multi-image-edit', taskType: 'image', modelId: 'gpt-edit', projectId: 'project', canvasId: 'canvas', nodeId: 'edit', prompt: '将人物放入场景', params: {}, images: [{ url: '/a.png' }, { url: '/b.png' }] });
    expect(job.status).toBe('succeeded'); expect(editImages).toHaveLength(2);
    expect(Buffer.from(editImages[0]!)).toEqual(firstFramePng);
    expect(job.imageRequest.endpoint).toBe('images/edits');
  });

  test('feeds a checkpoint reference into VAE encoding and image-to-image sampling', async () => {
    const media = createModelMedia({ store, findProject: () => ({ id: 'project', directory }), readReference: async () => ({ name: 'reference.png', content: firstFramePng }), writeAsset: async () => 'unused' });
    await media.submit({ clientRequestId: 'checkpoint-reference', taskType: 'image', modelId: 'test-image-model', projectId: 'project', canvasId: 'canvas', nodeId: 'image', prompt: '保留人物，改变光线', params: { count: 2 }, images: [{ url: '/a.png' }] });
    expect(lastWorkflow?.['8'].class_type).toBe('LoadImage');
    expect(lastWorkflow?.['10'].inputs.pixels).toEqual(['9', 0]);
    expect(lastWorkflow?.['5'].inputs.latent_image).toEqual(['11', 0]);
    expect(lastWorkflow?.['5'].inputs.denoise).toBe(0.65);
    expect(lastWorkflow?.['11'].inputs.amount).toBe(2);
  });
  test.each(['Qwen/Qwen-Image-Edit', 'Qwen/Qwen-Image-Edit-2509', 'Kwai-Kolors/Kolors'])('transports %s references as ordered JSON images without OpenAI edit fields', async modelKey => {
    store.addModel('test-image-provider', { displayName: modelKey, modelKey, enabled: true, routes: [{ taskType: 'image', adapterType: 'siliconflow-image', params: {}, enabled: true }] }, 'silicon-edit');
    const contents = modelKey.endsWith('2509') ? [firstFramePng, Buffer.concat([firstFramePng, Buffer.from('second')]), Buffer.concat([firstFramePng, Buffer.from('third')])] : [firstFramePng];
    const images = contents.map((_, i) => ({ url: `/reference-${i}.png` }));
    const media = createModelMedia({ store, findProject: () => ({ id: 'project', directory }), readReference: async (_project, reference) => ({ name: 'reference.jpg', content: contents[images.findIndex(image => image.url === reference.url)]! }), writeAsset: (project, canvas, node, name, content) => writeProjectAsset(project.directory, canvas, node, name, content) });
    const input = { clientRequestId: 'silicon-image-edit', taskType: 'image', modelId: 'silicon-edit', projectId: 'project', canvasId: 'canvas', nodeId: 'edit', prompt: '保留商品细节', params: {}, images };
    const job = await media.submit(input);
    expect(job.status).toBe('succeeded'); expect(job.imageRequest.endpoint).toBe('images/generations');
    expect(lastImageBody?.images).toEqual(contents.map(content => ({ url: `data:image/png;base64,${content.toString('base64')}` })));
    expect(lastImageBody?.image_size).toBe(modelKey.includes('Edit') ? undefined : '1024x1024');
    expect(lastImageBody?.['image[]']).toBeUndefined(); expect(editImages).toHaveLength(0);
    const saved = store.findJob(job.jobId)!;
    expect(saved.inputSnapshot.images).toEqual(images);
    expect(JSON.stringify(saved)).not.toContain('data:image/png;base64,');
    expect((await media.submit(input)).jobId).toBe(job.jobId); expect(submitted).toBe(1);
  });
  test('SiliconFlow rejects missing or excessive edit references before spending', async () => {
    store.addModel('test-image-provider', { displayName: 'Edit', modelKey: 'Qwen/Qwen-Image-Edit-2509', enabled: true, routes: [{ taskType: 'image', adapterType: 'siliconflow-image', params: {}, enabled: true }] }, 'silicon-edit');
    const media = createModelMedia({ store, findProject: () => ({ id: 'project', directory }), readReference: async () => { throw Error('must not read'); }, writeAsset: async () => 'unused' });
    const input = { clientRequestId: 'invalid-silicon-edit', taskType: 'image', modelId: 'silicon-edit', projectId: 'project', canvasId: 'canvas', nodeId: 'edit', prompt: '测试', params: {} };
    await expect(media.submit(input)).rejects.toThrow('至少 1 张');
    await expect(media.submit({ ...input, images: Array.from({ length: 4 }, (_, i) => ({ url: `/${i}.png` })) })).rejects.toThrow('最多支持 3');
    expect(submitted).toBe(0);
  });
  test("records a cloud failure with bounded redacted diagnostics and never resubmits it while polling", async () => {
    store.saveProvider({ ...store.provider("test-image-provider"), models: undefined, credentialAction: "replace", credential: "private-provider-key", headers: { "x-secret": "private-header-value" } }, "test-image-provider");
    videoStatusResult = { status: "Failed", code: 50001, reason: "Request failed: Unknown error. private-provider-key private-header-value Bearer other-token data:image/png;base64,AAAA", debug: { token: "must-not-be-stored" } };
    const media = createModelMedia({ store, findProject: () => ({ id: "project", directory }), readReference: async () => { throw Error("unused"); }, writeAsset: async () => { throw Error("unused"); } });
    const job = await media.submit({ clientRequestId: "cloud-failure-test", taskType: "video", modelId: "test-video-model", projectId: "project", canvasId: "canvas", nodeId: "node", prompt: "mock" });
    const failure = await media.refresh(job.jobId);
    expect(failure).toMatchObject({ status: "failed", errorCode: "PROVIDER_FAILED", remoteJobId: "video-request-1" });
    const stored = store.findJob(job.jobId)!;
    expect(stored.failureDetails).toMatchObject({ providerStatus: "Failed", providerCode: "50001", remoteJobId: "video-request-1", reason: failure.error });
    expect(stored.failureDetails.reportedAt).toBeGreaterThanOrEqual(job.createdAt);
    for (const secret of ["private-provider-key", "private-header-value", "other-token", "data:image", "must-not-be-stored"]) expect(JSON.stringify(stored)).not.toContain(secret);
    expect(await media.refresh(job.jobId)).toEqual(failure);
    expect(submitted).toBe(1); expect(videoPolled).toBe(1);
  });

  test("keeps an unavailable cloud status uncertain and queries the same task after recovery", async () => {
    videoStatusHttp = 503; videoStatusResult = { message: "temporarily unavailable" };
    const media = createModelMedia({ store, findProject: () => ({ id: "project", directory }), readReference: async () => { throw Error("unused"); }, writeAsset: async () => { throw Error("unused"); } });
    const job = await media.submit({ clientRequestId: "cloud-query-recovery", taskType: "video", modelId: "test-video-model", projectId: "project", canvasId: "canvas", nodeId: "node", prompt: "mock" });
    expect(await media.refresh(job.jobId)).toMatchObject({ status: "checking", remoteJobId: job.remoteJobId });
    expect(store.findJob(job.jobId)?.failureDetails).toBeUndefined();
    videoStatusHttp = 200; videoStatusResult = { status: "Failed" };
    expect(await media.refresh(job.jobId)).toMatchObject({ status: "failed", errorCode: "PROVIDER_FAILED" });
    expect(store.findJob(job.jobId)?.failureDetails.providerStatus).toBe("Failed");
    expect(store.findJob(job.jobId)?.failureDetails.reason).toBeUndefined();
    expect(submitted).toBe(1); expect(videoPolled).toBe(2);
  });

  test("keeps an uncertain submission addressable, deduplicated and explicitly detachable", async () => {
    let accepted = 0;
    const resetServer = createServer((req) => {
      req.resume();
      req.on("end", () => { accepted++; req.socket.destroy(); });
    });
    await new Promise<void>(resolve => resetServer.listen(0, "127.0.0.1", resolve));
    try {
      store.saveProvider({ ...store.provider("test-image-provider"), models: undefined, baseUrl: `http://127.0.0.1:${(resetServer.address() as AddressInfo).port}` }, "test-image-provider");
      const project = { id: "project-1", directory: join(directory, "project") };
      const media = createModelMedia({ store, findProject: () => project, readReference: async () => { throw new Error("not used"); }, writeAsset: async () => { throw new Error("not used"); } });
      const input = { clientRequestId: "uncertain-request-001", taskType: "image", modelId: "test-image-model", projectId: project.id, canvasId: "canvas-1", nodeId: "node-1", prompt: "mock only" };
      const job = await media.submit(input);
      expect(job.status).toBe("submission_unknown");
      expect((await media.submit(input)).jobId).toBe(job.jobId);
      expect(accepted).toBe(1);
      expect(store.hasActiveTasks()).toBe(true);
      await expect(media.submit({ ...input, clientRequestId: "uncertain-request-002" })).rejects.toMatchObject({ errorCode: "NODE_BUSY" });
      expect((await media.cancel(job.jobId)).status).toBe("detached");
      expect(store.hasActiveTasks()).toBe(false);
    } finally {
      await new Promise<void>(resolve => { resetServer.close(() => resolve()); resetServer.closeAllConnections(); });
    }
  });

  test("recovered submissions from an interrupted process can be detached without a new POST", async () => {
    const job = store.createJob({ clientRequestId: "interrupted-request", providerId: "test-image-provider", modelId: "test-image-model" });
    const media = createModelMedia({ store, findProject: () => null, readReference: async () => { throw new Error("not used"); }, writeAsset: async () => { throw new Error("not used"); } });
    expect(media.get(job.id).status).toBe("submission_unknown");
    expect((await media.cancel(job.id)).status).toBe("detached");
    expect(submitted).toBe(0);
    expect(store.hasActiveTasks()).toBe(false);
  });

  test("deduplicates submission, polls ComfyUI, and materializes its output", async () => {
    const project = { id: "project-1", directory: join(directory, "project") };
    const media = createModelMedia({ store, findProject: id => id === project.id ? project : null,
      readReference: async () => { throw new Error("not used"); },
      writeAsset: (target, canvasId, nodeId, name, content) => writeProjectAsset(target.directory, canvasId, nodeId, name, content) });
    const input = { clientRequestId: "request-image-0001", taskType: "image", modelId: "test-image-model", projectId: project.id, canvasId: "canvas-1", nodeId: "node-1", prompt: "a lighthouse", params: { ratio: "1:1" } } as const;
    const first = await media.submit(input);
    const duplicate = await media.submit(input);
    expect(first.jobId).toBe(duplicate.jobId);
    expect(submitted).toBe(1);
    const done = await media.refresh(first.jobId);
    expect(done.status).toBe("succeeded");
    expect(done.assets).toHaveLength(1);
    const url = new URL(done.assets[0]!.url, "http://local");
    const relative = url.searchParams.get("path")!;
    const file = join(project.directory, ...relative.split("/"));
    expect(existsSync(file)).toBe(true);
    expect(readFileSync(file).subarray(0, 8)).toEqual(Buffer.from([137,80,78,71,13,10,26,10]));
    expect(await media.refresh(first.jobId)).toEqual(done);
  });

  test("rejects reuse of an idempotency key with changed input", async () => {
    const project = { id: "project-1", directory: join(directory, "project") };
    const media = createModelMedia({ store, findProject: () => project, readReference: async () => { throw new Error("not used"); }, writeAsset: (target, canvasId, nodeId, name, content) => writeProjectAsset(target.directory, canvasId, nodeId, name, content) });
    const input = { clientRequestId: "request-image-0002", taskType: "image", modelId: "test-image-model", projectId: project.id, canvasId: "canvas-1", nodeId: "node-1", prompt: "first", params: {} } as const;
    await media.submit(input);
    await expect(media.submit({ ...input, prompt: "changed" })).rejects.toMatchObject({ errorCode: "IDEMPOTENCY_CONFLICT", status: 409 });
    expect(submitted).toBe(1);
  });

  test("retries only image materialization after local output persistence fails", async () => {
    const project = { id: "project-1", directory: join(directory, "project") };
    let writes = 0;
    const media = createModelMedia({ store, findProject: () => project, readReference: async () => { throw new Error("not used"); },
      writeAsset: async (target, canvasId, nodeId, name, content) => {
        if (++writes === 1) throw new Error("disk temporarily unavailable");
        return writeProjectAsset(target.directory, canvasId, nodeId, name, content);
      } });
    const input = { clientRequestId: "request-image-0003", taskType: "image", modelId: "test-cloud-image-model", projectId: project.id, canvasId: "canvas-1", nodeId: "node-3", prompt: "a bridge", params: {} } as const;
    const pending = await media.submit(input);
    expect(pending).toMatchObject({ status: "output_pending", modelId: "test-cloud-image-model" });
    expect(submitted).toBe(1);
    const done = await media.refresh(pending.jobId);
    expect(done.status).toBe("succeeded");
    expect(done.assets).toHaveLength(1);
    expect(submitted).toBe(1);
  });

  test("recognizes a PNG when the image host serves it as application/octet-stream", async () => {
    const project = { id: "project-1", directory: join(directory, "project") };
    const originalFetch = globalThis.fetch;
    const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);
    globalThis.fetch = (async (input, init) => {
      const url = input instanceof Request ? new URL(input.url) : new URL(String(input));
      if (url.hostname === "images.example") return new Response(png, { headers: { "Content-Type": "application/octet-stream" } });
      return originalFetch(input, init);
    }) as typeof fetch;
    try {
      const media = createModelMedia({ store, findProject: () => project, readReference: async () => { throw new Error("not used"); },
        writeAsset: (target, canvasId, nodeId, name, content) => writeProjectAsset(target.directory, canvasId, nodeId, name, content) });
      const input = { clientRequestId: "request-image-octet-01", taskType: "image", modelId: "test-cloud-image-model", projectId: project.id, canvasId: "canvas-1", nodeId: "node-octet", prompt: "octet-stream png", params: {} } as const;
      const job = await media.submit(input);
      const done = await media.refresh(job.jobId);
      expect(done.status).toBe("succeeded");
      expect(done.assets[0]?.mimeType).toBe("image/png");
      const url = new URL(done.assets[0]!.url, "http://local");
      const relative = url.searchParams.get("path")!;
      expect(relative.endsWith(".png")).toBe(true);
      expect(readFileSync(join(project.directory, ...relative.split("/"))).subarray(0, 8)).toEqual(png.subarray(0, 8));
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("resumes cached image saves before generating only the remaining images", async () => {
    store.addModel("test-image-provider", { displayName: "Qwen", modelKey: "Qwen/Qwen-Image", enabled: true,
      routes: [{ taskType: "image", adapterType: "siliconflow-image", params: {}, enabled: true }] }, "test-qwen-image");
    const project = { id: "project", directory: join(directory, "project") };
    let writes = 0;
    const media = createModelMedia({ store, findProject: () => project, readReference: async () => { throw Error("unused"); },
      writeAsset: async (target, canvasId, nodeId, name, content) => {
        if (++writes === 1) throw Error("disk temporarily unavailable");
        return writeProjectAsset(target.directory, canvasId, nodeId, name, content);
      } });
    const pending = await media.submit({ clientRequestId: "partial-save-recovery", taskType: "image", modelId: "test-qwen-image",
      projectId: project.id, canvasId: "canvas", nodeId: "image", prompt: "a bridge", params: { count: 2 } });
    expect(pending.status).toBe("output_pending");
    let done = await media.refresh(pending.jobId);
    for (let i = 0; i < 100 && done.status !== 'succeeded'; i++) { await Bun.sleep(10); done = await media.refresh(pending.jobId); }
    expect(done.status).toBe("succeeded"); expect(done.assets).toHaveLength(2);
    expect(done.imageResult).toMatchObject({ requestedCount: 2, returnedCount: 2, savedCount: 2, complete: true });
    expect(done.imageRequest.parameters).toMatchObject({ n: 1, batch_size: 1 });
    expect(submitted).toBe(2);
    expect((await media.refresh(done.jobId)).imageResult).toEqual(done.imageResult);
    expect(submitted).toBe(2);
  });

  test("submits SiliconFlow text-only video without images", async () => {
    const project = { id: "project-1", directory: join(directory, "project") };
    const media = createModelMedia({ store, findProject: () => project, readReference: async () => ({ content: Buffer.from("image"), name: "first.png" }), writeAsset: (target, canvasId, nodeId, name, content) => writeProjectAsset(target.directory, canvasId, nodeId, name, content) });
    const base = { clientRequestId: "request-video-0001", taskType: "video", modelId: "test-video-model", projectId: project.id, canvasId: "canvas-1", nodeId: "video-node-1", prompt: "ocean", params: { duration: 7, ratio: "16:9" } } as const;
    const job = await media.submit(base);
    expect(job.status).toBe("running");
    expect(job.remoteJobId).toBe("video-request-1");
    expect(job.modelId).toBe("test-video-model");
    expect(job.effectiveParams).toMatchObject({ targetDuration: 7, duration: 10 });
    expect(lastVideoBody).toMatchObject({ duration: 10, ratio: "16:9" });
    expect(submitted).toBe(1);
    expect(lastVideoBody?.images).toBeUndefined();
    expect(submitted).toBe(1);
  });

  test("transports locked image bytes once, persists only the reference, and recovers the video after restart", async () => {
    const project = { id: "project-1", directory: join(directory, "project") };
    let reads = 0;
    const reference = { url: "/api/projects/project-1/assets?path=assets/locked.png", name: "name-is-not-a-mime-type.jpg" };
    const options = { store, findProject: () => project,
      readReference: async (projectId: string, value: { url: string }) => { reads++; expect(projectId).toBe(project.id); expect(value).toEqual(reference); return { content: firstFramePng, name: reference.name }; },
      writeAsset: (target: typeof project, canvasId: string, nodeId: string, name: string, content: Buffer) => writeProjectAsset(target.directory, canvasId, nodeId, name, content) };
    const media = createModelMedia(options);
    const input = { clientRequestId: "cloud-reference-001", taskType: "video", modelId: "test-video-model", projectId: project.id, canvasId: "canvas", nodeId: "video", prompt: "ocean", params: { duration: 5, resolution: "480p", ratio: "9:16", seed: 7 }, firstFrame: reference };
    const [job, duplicate] = await Promise.all([media.submit(input), media.submit(input)]);
    expect(duplicate.jobId).toBe(job.jobId); expect(submitted).toBe(1); expect(reads).toBe(1);
    expect(lastVideoBody).toEqual({ model: "MiniMaxAI/MiniMax-H3", prompt: "ocean", duration: 5, resolution: "480p", seed: 7, images: [{ url: `data:image/png;base64,${firstFramePng.toString("base64")}`, role: "first_frame" }] });
    expect(job.effectiveParams.ratioSource).toBe("firstFrame");
    expect(JSON.stringify(store.findJob(job.jobId))).not.toContain("data:image");
    const restored = createModelMedia(options);
    expect((await restored.submit(input)).jobId).toBe(job.jobId);
    const originalFetch = globalThis.fetch;
    const videoBytes = Buffer.from("0000ftypisom0000fixture-video");
    globalThis.fetch = (async (value, init) => {
      const url = new URL(value instanceof Request ? value.url : String(value));
      if (url.pathname === "/video/status") return Response.json({ status: "Succeed", results: { videos: [{ url: "https://video.example/result.mp4" }] } });
      if (url.hostname === "video.example") return new Response(videoBytes, { headers: { "Content-Type": "video/mp4" } });
      return originalFetch(value, init);
    }) as typeof fetch;
    try {
      const done = await restored.refresh(job.jobId);
      expect(done.status).toBe("succeeded"); expect(done.assets).toHaveLength(1);
      const path = new URL(done.assets[0].url, "http://local").searchParams.get("path")!;
      expect(readFileSync(join(project.directory, path))).toEqual(videoBytes);
      expect((await restored.refresh(job.jobId)).assets).toEqual(done.assets);
      expect(submitted).toBe(1); expect(reads).toBe(1);
    } finally { globalThis.fetch = originalFetch; }
  });

  test("rejects unreadable, unsupported and oversized references before contacting the provider", async () => {
    const project = { id: "project-1", directory };
    const cases = [
      { content: Buffer.alloc(0), code: "REFERENCE_SIZE_INVALID" },
      { content: Buffer.alloc(20 * 1024 * 1024 + 1), code: "REFERENCE_SIZE_INVALID" },
      { content: Buffer.from("<svg>not a PNG</svg>"), code: "REFERENCE_FORMAT_UNSUPPORTED" },
      { content: null, code: "MEDIA_SUBMIT_FAILED" },
    ];
    for (const [i, item] of cases.entries()) {
      const media = createModelMedia({ store, findProject: () => project, readReference: async () => { if (!item.content) throw new Error("首帧图片不存在"); return { content: item.content, name: "reference.png" }; }, writeAsset: async () => "unused" });
      const input = { clientRequestId: `invalid-reference-${i}`, taskType: "video", modelId: "test-video-model", projectId: project.id, canvasId: "canvas", nodeId: "video", prompt: "ocean", firstFrame: { url: "/uploads/reference.png" } };
      await expect(media.submit(input)).rejects.toThrow();
      const job = await media.submit(input);
      expect(job.status).toBe("failed"); expect(job.errorCode).toBe(item.code);
    }
    expect(submitted).toBe(0);
  });

  test("hides inline image data in provider errors and validates cloud video parameters", async () => {
    const project = { id: "project-1", directory };
    const media = createModelMedia({ store, findProject: () => project, readReference: async () => ({ content: firstFramePng, name: "reference.png" }), writeAsset: async () => "unused" });
    const input = { clientRequestId: "rejected-reference-01", taskType: "video" as const, modelId: "test-video-model", projectId: project.id, canvasId: "canvas", nodeId: "video", prompt: "reject reference", params: {}, firstFrame: { url: "/uploads/reference.png" } };
    await expect(media.submit(input)).rejects.toMatchObject({ errorCode: "PROVIDER_ERROR" });
    const job = await media.submit(input);
    expect(job.status).toBe("failed"); expect(job.error).toContain("图片数据已隐藏");
    expect(JSON.stringify(store.findJob(job.jobId))).not.toContain(firstFramePng.toString("base64"));
    const model = store.resolve("test-video-model", "video"); model.route.params = {};
    for (const params of [{ duration: 4 }, { duration: 16 }, { duration: 5.5 }, { resolution: "1080p" }]) expect(() => prepareMediaInput({ ...input, params }, model)).toThrow();
    expect(() => prepareMediaInput({ ...input, firstFrame: undefined, params: { ratio: "7:1" } }, model)).toThrow();
    expect(prepareMediaInput({ ...input, params: { duration: 15, resolution: "480p" } }, model).params.duration).toBe(15);
  });
});

describe("provider credentials", () => {
  test("preserves masked authentication headers through edits and honors replacement, clearing and removal", () => {
    const id = "header-provider";
    store.saveProvider({ name: "Custom", baseUrl: "https://example.com", headers: { "X-Custom-Token": "private-token", "X-Region": "test" } }, id);
    const editable = store.provider(id);
    expect(editable.headers).toEqual({ "X-Custom-Token": "••••••", "X-Region": "test" });
    store.saveProvider({ ...editable, name: "Renamed" }, id);
    expect(store.connection(id).headers).toEqual({ "X-Custom-Token": "private-token", "X-Region": "test" });
    const row = db.query("SELECT data,secret FROM model_providers WHERE id=?").get(id);
    expect(JSON.stringify(row)).not.toContain("private-token");

    store.saveProvider({ ...store.provider(id), headers: { "x-custom-token": "••••••" } }, id);
    expect(store.connection(id).headers).toEqual({ "x-custom-token": "private-token" });
    store.saveProvider({ ...store.provider(id), headers: { "x-custom-token": "replacement" } }, id);
    expect(store.connection(id).headers["x-custom-token"]).toBe("replacement");
    store.saveProvider({ ...store.provider(id), headers: { "x-custom-token": "" } }, id);
    expect(store.connection(id).headers).toEqual({});
    store.saveProvider({ ...store.provider(id), headers: { "X-Custom-Token": "another" } }, id);
    store.saveProvider({ ...store.provider(id), headers: {} }, id);
    expect(store.connection(id).headers).toEqual({});
    expect(() => store.saveProvider({ ...store.provider(id), headers: { "X-Custom-Token": "••••••" } }, id)).toThrow("没有已保存的密钥");
  });

  test("allows display-name edits with masked headers while retaining connection locks", () => {
    const id = "busy-header-provider";
    store.saveProvider({ name: "Busy", baseUrl: "https://example.com", headers: { "X-Token": "secret" } }, id);
    const job = store.createJob({ clientRequestId: "busy-request-001", providerId: id, modelId: "model" });
    store.saveProvider({ ...store.provider(id), name: "Renamed" }, id);
    expect(store.connection(id).headers["X-Token"]).toBe("secret");
    expect(() => store.saveProvider({ ...store.provider(id), headers: {} }, id)).toThrow("未完成任务");
    store.updateJob(job.id, "detached");
    store.saveProvider({ ...store.provider(id), headers: {} }, id);
    expect(store.connection(id).headers).toEqual({});
  });

  test("encrypts credentials at rest and never returns plaintext", () => {
    store.saveProvider({ name: "Cloud", providerType: "custom", location: "cloud", baseUrl: "https://example.com/v1", authType: "bearer", credentialAction: "replace", credential: "sk-super-secret", headers: {}, timeoutMs: 10_000, enabled: true }, "cloud-provider");
    store.addModel("cloud-provider", { displayName: "Text", modelKey: "text-model", routes: [{ taskType: "text", adapterType: "openai-chat" }] }, "cloud-model");
    const row = db.query("SELECT data,secret FROM model_providers WHERE id=?").get("cloud-provider") as { data: string; secret: string };
    expect(row.data).not.toContain("sk-super-secret");
    expect(row.secret).not.toContain("sk-super-secret");
    expect(JSON.stringify(store.provider("cloud-provider"))).not.toContain("sk-super-secret");
    expect(store.resolve("cloud-model", "text").credential).toBe("sk-super-secret");
  });
});
