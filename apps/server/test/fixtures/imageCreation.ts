import { deflateSync } from 'node:zlib';
import { startServer } from '../../src/runtime';
import { createModelStore } from '../../src/modelStore';

// A small valid PNG generated locally; never calls an external image service.
export function fixturePng(index: number) {
  const width = 240, height = 160;
  const rows = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const at = y * (width * 3 + 1) + 1 + x * 3;
    rows[at] = 35 + index * 35 + Math.floor(x / 3); rows[at + 1] = 75 + Math.floor(y / 2); rows[at + 2] = 155 + index * 10;
  }
  function chunk(type: string, data: Buffer) {
    const name = Buffer.from(type), payload = Buffer.concat([name, data]);
    let crc = 0xffffffff;
    for (const byte of payload) { crc ^= byte; for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0); }
    const head = Buffer.alloc(4), tail = Buffer.alloc(4); head.writeUInt32BE(data.length); tail.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
    return Buffer.concat([head, payload, tail]);
  }
  const header = Buffer.alloc(13); header.writeUInt32BE(width); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 2;
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}
export async function imageCreationFixture(directory: string, webDirectory?: string) {
  const textRequests: any[] = [], imageRequests: any[] = [], workflows = new Map<string, { prompt: any; readyAt: number }>();
  const videoRequests: any[] = [];
  const controls = { textDelay: 0, imageDelay: 0, badText: false, badRewrite: false, failImage: false, videoStatus: 'InProgress',
    analysis: null as Record<string, unknown> | null, rewrite: null as Record<string, unknown> | null,
    imageCountField: 'batch_size' as 'batch_size' | 'n', imageReturnLimit: 0, failImageAt: 0,
    imageResponseShape: 'default' as 'default' | 'mirrored' | 'empty-data' | 'truncated-data' | 'invalid' };
  const mock = Bun.serve({ hostname: '127.0.0.1', port: 0, async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === '/video/submit') {
      videoRequests.push(await request.json());
      return Response.json({ requestId: `fixture-video-${videoRequests.length}` });
    }
    if (url.pathname === '/video/status') return Response.json({ status: controls.videoStatus, reason: controls.videoStatus === 'Failed' ? 'fixture video failure' : undefined });
    if (url.pathname === '/chat/completions' || url.pathname === '/messages') {
      const body = await request.json() as any; textRequests.push(body);
      const system = body.system || body.messages?.[0]?.content || '';
      const userContent = body.messages.at(-1).content;
      const input = JSON.parse(typeof userContent === 'string' ? userContent : userContent.find((part: any) => part.type === 'text').text);
      const analysis = system.includes('本次任务是识别创作意图');
      const video = system.includes('本次任务是优化视频创作描述');
      const prompt = String(input.prompt);
      const result = system.includes('shotCount 为1到24的整数') ? {
        detected: { title: '参考素材创作', targetDuration: 5, shotCount: 1, ratio: '16:9', style: '电影感', pace: '标准', characters: '', bgm: '', ambience: '', visualInstructions: [] },
        storyBible: { premise: prompt, characters: '保持主体', setting: '室内', visualRules: '柔和光线' },
      } : system.includes('按要求的镜头数量返回') ? {
        title: '参考素材分镜', shots: [{ title: '素材特写', script: prompt, videoPrompt: prompt, duration: 5, camera: '缓慢推进', narration: '' }],
      } : analysis ? controls.analysis || {
        purpose: /广告/.test(prompt) ? 'advertising' : 'general',
        subjects: /茶饮/.test(prompt) ? ['product', 'landscape'] : ['other'],
        style: /动漫/.test(prompt) ? 'anime' : 'preserve', constraints: [], missingDetails: [], completeness: 'brief', conflicts: [],
      } : controls.rewrite || {
        prompt: prompt.slice(0, 1000) + (video ? '：主体动作连贯，镜头低机位平稳跟随。' : '，主体位置清晰，光线柔和，细节自然。'),
        summary: [video ? '补充动作与镜头衔接，保留原有要求。' : '补充主体位置和光线，保留原有要求。'], conflicts: [],
      };
      const content = controls.badText || (!analysis && controls.badRewrite) ? 'invalid output' : JSON.stringify(result);
      await Bun.sleep(controls.textDelay);
      return Response.json(url.pathname === '/messages' ? { content: [{ type: 'text', text: content }] } : { choices: [{ message: { content } }] });
    }
    if (url.pathname === '/images/generations' || url.pathname === '/images/edits') {
      const form = url.pathname === '/images/edits' ? await request.formData() : undefined;
      const body = form ? { ...Object.fromEntries([...form.entries()].filter(([key]) => key !== 'image[]' && key !== 'mask')), mask: form.get('mask') ? Buffer.from(await (form.get('mask') as File).arrayBuffer()).toString('base64') : undefined, references: await Promise.all(form.getAll('image[]').map(async image => Buffer.from(await (image as File).arrayBuffer()).toString('base64'))) } : await request.json() as any;
      imageRequests.push(body); const callNumber = imageRequests.length; await Bun.sleep(controls.imageDelay);
      if (controls.failImage || controls.failImageAt === callNumber) return Response.json({ message: 'fixture image failure' }, { status: 400 });
      const requested = body.model === 'Qwen/Qwen-Image' ? body[controls.imageCountField] || 1 : body.n || 1;
      const images = Array.from({ length: controls.imageReturnLimit ? Math.min(requested, controls.imageReturnLimit) : requested }, (_, i) => ({ b64_json: fixturePng(body.seed === undefined ? i : (body.seed + i) % 4).toString('base64') }));
      if (controls.imageResponseShape === 'invalid') return Response.json({ images: [null, {}, { url: '' }], data: [] });
      if (controls.imageResponseShape === 'mirrored') return Response.json({ images, data: images });
      if (controls.imageResponseShape === 'empty-data') return Response.json({ images, data: [] });
      if (controls.imageResponseShape === 'truncated-data') return Response.json({ images, data: images.slice(0, 1) });
      return Response.json(body.model === 'Qwen/Qwen-Image' ? { images } : { data: images });
    }
    if (url.pathname === '/prompt') {
      const body = await request.json() as any; imageRequests.push(body);
      const id = `fixture-${imageRequests.length}`; workflows.set(id, { prompt: body.prompt, readyAt: Date.now() + controls.imageDelay });
      return Response.json({ prompt_id: id });
    }
    if (url.pathname.startsWith('/history/')) {
      const id = url.pathname.split('/').at(-1)!; const work = workflows.get(id);
      if (!work || Date.now() < work.readyAt) return Response.json({});
      return Response.json({ [id]: { status: { completed: true }, outputs: { '7': { images: Array.from({ length: work.prompt['4'].inputs.batch_size }, (_, i) => ({ filename: `${id}-${i}.png`, subfolder: '', type: 'output' })) } } } });
    }
    if (url.pathname === '/view') return new Response(fixturePng(Number(url.searchParams.get('filename')?.match(/-(\d+)\.png/)?.[1] || 0)), { headers: { 'content-type': 'image/png' } });
    return Response.json({ message: 'fixture endpoint unavailable' }, { status: 404 });
  } });
  const runtime = await startServer({ dataDirectory: directory, ...(webDirectory ? { webDirectory } : {}) });
  runtime.database.query("INSERT OR REPLACE INTO settings(key,value) VALUES('modelSetupV1','1')").run();
  const store = createModelStore(runtime.database, directory);
  store.saveProvider({ name: '隔离测试服务', providerType: 'custom', location: 'local', baseUrl: String(mock.url).replace(/\/$/, ''), authType: 'none', credentialAction: 'clear', headers: {}, timeoutMs: 15000, enabled: true }, 'fixture-provider');
  for (const [id, name, key, taskType, adapterType] of [
    ['text-a', '文本模型 A', 'text-a', 'text', 'openai-chat'], ['text-b', '文本模型 B', 'text-b', 'text', 'openai-chat'],
    ['storyboard-only', '专用分镜', 'qwen-storyboard', 'text', 'local-qwen-storyboard'],
    ['image-model', '图片模型', 'fixture-image', 'image', 'openai-images'], ['checkpoint', '本地图片模型', 'fixture.safetensors', 'image', 'comfyui-checkpoint-image'],
    ['gpt-image', 'GPT 图片模型', 'gpt-image-1', 'image', 'openai-images'],
    ['qwen-image', 'Qwen-Image', 'Qwen/Qwen-Image', 'image', 'siliconflow-image'],
    ['dall-e-3', 'DALL-E 3', 'dall-e-3', 'image', 'openai-images'],
    ['cloud-video', '云端视频模型', 'MiniMaxAI/MiniMax-H3', 'video', 'siliconflow-video'],
  ]) store.addModel('fixture-provider', { displayName: name, modelKey: key, enabled: true, routes: [{ taskType, adapterType, enabled: true, params: {} }] }, id);
  store.saveDefaults({ text: 'text-a', image: 'checkpoint', video: '', textMode: 'model' });
  return { runtime, mock, controls, textRequests, imageRequests, videoRequests, store, async close() {
    for (let i = 0; i < 200 && runtime.app.locals.hasActiveTasks?.(); i++) await Bun.sleep(20);
    await runtime.close(); mock.stop(true);
  } };
}
