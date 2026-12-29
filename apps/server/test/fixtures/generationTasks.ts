import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { startServer } from "../../src/runtime";
import { createModelStore } from "../../src/modules/models/modelStore";

export async function generationTasksFixture(directory: string, webDirectory?: string, videoBytes?: Buffer) {
  const controls = { step: 18, total: 20, phase: "sampling", queued: false, offline: false, done: false, fail: false, submissions: 0, cancellations: [] as string[], cancelDelay: 0,
    allowRework: false, reworkState: 'running', submitHttp: 200, submitDelay: 0, reworkBodies: [] as any[], uploads: 0, cancelHttp: 200, cancelConfirmed: true,
    statusQueries: 0, downloads: 0 };
  const sockets = new Set<any>();
  const graph = { "9": { class_type: "MiniMaxH3ImageToVideo" }, "14": { class_type: "SamplerCustomAdvanced" }, "15": { class_type: "VAEDecode" }, "18": { class_type: "SaveVideo" } };
  function message() {
    return controls.phase === "sampling" ? { type: "progress", data: { prompt_id: "fixture-video", node: "14", value: controls.step, max: controls.total } }
      : { type: "executing", data: { prompt_id: "fixture-video", node: controls.phase === "decoding" ? "15" : "18" } };
  }
  function broadcast() { for (const socket of sockets) socket.send(JSON.stringify(message())); }
  const mock = Bun.serve({ hostname: "127.0.0.1", port: 0,
    async fetch(request, server) {
      const url = new URL(request.url);
      if (url.pathname.startsWith('/history/')) controls.statusQueries++;
      if (url.pathname === '/view') controls.downloads++;
      if (url.pathname === "/ws") {
        if (url.searchParams.get("clientId") !== "fixture-client") return new Response("Wrong client", { status: 400 });
        if (server.upgrade(request, { data: {} })) return;
      }
      if (controls.offline) return new Response("offline", { status: 503 });
      if (request.method === "POST" && url.pathname.startsWith("/api/jobs/") && url.pathname.endsWith("/cancel")) {
        controls.cancellations.push(decodeURIComponent(url.pathname.split("/")[3]!));
        await Bun.sleep(controls.cancelDelay);
        return Response.json({ cancelled: controls.cancelConfirmed }, { status: controls.cancelHttp });
      }
      if (controls.allowRework && url.pathname === '/object_info') return Response.json({
        UNETLoader: { input: { required: { unet_name: [['minimax_h3_fl2va_dit_16g.safetensors']] } } },
        CLIPLoader: { input: { required: { clip_name: [['qwen3vl_text_encoder.safetensors']] } } },
        VAELoader: { input: { required: { vae_name: [['minimax_h3_video_vae_fp16.safetensors', 'minimax_h3_audio_vae_fp32.safetensors']] } } },
        MiniMaxH3MemoryEfficientSolAttentionPatch: {}, MiniMaxH3FusedModulation: {}, MiniMaxH3ChunkFeedForward: {}, EasyCache: {}, MiniMaxH3ImageToVideo: { input: { optional: { first_frame: ['IMAGE', {}] } } }, LoadImage: {}, RandomNoise: {}, BasicGuider: {}, KSamplerSelect: {}, BasicScheduler: {}, SamplerCustomAdvanced: {}, VAEDecode: {}, VAEDecodeAudio: {}, CreateVideo: {}, SaveVideo: {},
      });
      if (controls.allowRework && request.method === 'POST' && url.pathname === '/upload/image') { controls.uploads++; return Response.json({ name: 'saved-reference.png', type: 'input' }); }
      if (controls.allowRework && request.method === 'POST' && url.pathname === '/prompt') {
        controls.submissions++; controls.reworkBodies.push(await request.json());
        await Bun.sleep(controls.submitDelay);
        return Response.json(controls.submitHttp === 200 ? { prompt_id: `rework-${controls.submissions}` } : { error: 'mock submit failure' }, { status: controls.submitHttp });
      }
      if (request.method === "POST") { controls.submissions++; return new Response("Must not submit", { status: 400 }); }
      if (url.pathname === "/queue") {
        const task = [1, "fixture-video", graph, { client_id: "fixture-client" }, ["18"]];
        const reworks = controls.reworkState === 'running' ? controls.reworkBodies.map((body, index) => [index + 2, `rework-${index + 1}`, body.prompt, { client_id: body.client_id }, ['18']]) : [];
        return Response.json({ queue_running: [...(controls.queued || controls.done || controls.fail ? [] : [task]), ...reworks], queue_pending: controls.queued ? [task] : [] });
      }
      if (url.pathname === "/system_stats") return Response.json({ system: { ram_total: 32 * 1024 ** 3, ram_free: 16 * 1024 ** 3 }, devices: [{ name: "NVIDIA GeForce RTX 5060 Ti", vram_total: 16 * 1024 ** 3, vram_free: 8 * 1024 ** 3 }] });
      if (url.pathname.startsWith('/history/rework-')) {
        const id = url.pathname.split('/').pop()!;
        return Response.json(controls.reworkState === 'done' ? { [id]: { status: { completed: true, status_str: 'success' }, outputs: { '18': { images: [{ filename: `${id}.mp4`, type: 'output' }] } } } }
          : controls.reworkState === 'failed' ? { [id]: { status: { status_str: 'error', messages: [['execution_error', { exception_message: '测试：重做失败' }]] } } } : {});
      }
      if (url.pathname.startsWith("/history/")) return Response.json(controls.fail ? { "fixture-video": { status: { status_str: "error", messages: [["execution_error", { exception_message: "测试：模型执行失败", node_type: "SamplerCustomAdvanced" }]] } } }
        : controls.done ? { "fixture-video": { status: { completed: true, status_str: "success" }, outputs: { "18": { images: [{ filename: "fixture.mp4", type: "output" }] } } } } : {});
      if (url.pathname === "/view") return new Response(videoBytes ?? Buffer.from("0000ftypisom-fixture-video"), { headers: { "content-type": "video/mp4" } });
      return new Response("Missing", { status: 404 });
    },
    websocket: { open(socket) { sockets.add(socket); socket.send(JSON.stringify(message())); }, message() {}, close(socket) { sockets.delete(socket); } },
  });
  let runtime = await startServer({ dataDirectory: directory, webDirectory });
  runtime.database.query("INSERT OR REPLACE INTO settings(key,value) VALUES('modelSetupV1','1')").run();
  let store = createModelStore(runtime.database, directory);
  store.saveProvider({ name: "本地 H3 / ComfyUI", providerType: "comfyui", location: "local", baseUrl: String(mock.url).replace(/\/$/, ""), authType: "none", enabled: true }, "fixture-h3");
  store.addModel("fixture-h3", { displayName: "MiniMax H3", modelKey: "minimax-h3-local", enabled: true, routes: [{ taskType: "video", adapterType: "comfyui-h3-video", enabled: true, params: {} }] }, "fixture-model");
  const projectDirectory = join(directory, "project");
  mkdirSync(join(projectDirectory, "canvases"), { recursive: true });
  const createdAt = Date.now() - 51 * 60_000;
  const project = { id: "fixture-project", name: "午后咖啡 · 产品宣传片", directory: projectDirectory };
  writeFileSync(join(projectDirectory, "project.json"), JSON.stringify({ ...project, createdAt }));
  const canvasFile = join(projectDirectory, "canvases", "fixture-canvas.json");
  const input = { projectId: project.id, canvasId: "fixture-canvas", nodeId: "fixture-node", taskType: "video", modelId: "fixture-model", prompt: "帮我根据这个图片出一个宣传片", params: { duration: 15, ratio: "16:9", fps: 24 } };
  runtime.database.query("INSERT INTO projects(id,name,directory,createdAt,updatedAt) VALUES(?,?,?,?,?)").run(project.id, project.name, project.directory, createdAt, createdAt);
  runtime.database.query("INSERT INTO canvases(id,projectId,name,file,createdAt,updatedAt) VALUES(?,?,?,?,?,?)").run("fixture-canvas", project.id, "宣传片画布", canvasFile, createdAt, createdAt);
  const job = store.createJob({ clientRequestId: "fixture-request", providerId: "fixture-h3", modelId: "fixture-model", nodeId: "fixture-node", data: { ...input, inputSnapshot: input, effectiveParams: input.params, remoteJobId: "fixture-video", routeSnapshot: { baseUrl: String(mock.url).replace(/\/$/, ""), adapterType: "comfyui-h3-video", modelKey: "minimax-h3-local", params: {} } } });
  store.updateJob(job.id, "running", { createdAt });
  writeFileSync(canvasFile, JSON.stringify({ nodes: [{ id: "fixture-node", type: "videoGeneration", position: { x: 0, y: 0 }, data: { projectId: project.id, canvasId: "fixture-canvas", title: "咖啡产品宣传片", prompt: input.prompt, model: "fixture-model", params: input.params, jobId: job.id, status: "running" } }], edges: [], viewport: { x: 150, y: 180, zoom: 1 } }));
  return { get runtime() { return runtime; }, get store() { return store; }, controls, project, job, broadcast, socketCount: () => sockets.size,
    async restart() { await runtime.close(); runtime = await startServer({ dataDirectory: directory, webDirectory }); store = createModelStore(runtime.database, directory); },
    async close() {
    for (const row of runtime.database.query("SELECT id FROM model_jobs").all() as { id: string }[]) store.updateJob(row.id, "cancelled");
    const productionFile = join(project.directory, 'production.json');
    if (existsSync(productionFile) && JSON.parse(readFileSync(productionFile, 'utf8')).status === 'stopping')
      await fetch(`${runtime.url}/api/projects/${project.id}/production`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'stop' }) });
    for (let i = 0; i < 200 && runtime.app.locals.hasActiveTasks(); i++) await Bun.sleep(25);
    await runtime.close(); mock.stop(true);
  } };
}
