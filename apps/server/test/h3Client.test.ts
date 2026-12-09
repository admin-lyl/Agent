import { afterEach, describe, expect, test } from "bun:test";
import { createH3Client } from "../src/h3Client";

const originalUrl = process.env.H3_BASE_URL;
let server: ReturnType<typeof Bun.serve> | undefined;
afterEach(() => {
  server?.stop(true);
  if (originalUrl === undefined) delete process.env.H3_BASE_URL;
  else process.env.H3_BASE_URL = originalUrl;
});

const classes = [
  "UNETLoader", "CLIPLoader", "VAELoader", "MiniMaxH3MemoryEfficientSolAttentionPatch",
  "MiniMaxH3FusedModulation", "MiniMaxH3ChunkFeedForward", "EasyCache", "MiniMaxH3ImageToVideo",
  "RandomNoise", "BasicGuider", "KSamplerSelect", "BasicScheduler", "SamplerCustomAdvanced",
  "VAEDecode", "VAEDecodeAudio", "CreateVideo", "SaveVideo", "LoadImage",
];
const nodes = Object.fromEntries(classes.map((name) => [name, {}]));
Object.assign(nodes, {
  UNETLoader: { input: { required: { unet_name: [["minimax_h3_fl2va_dit_16g.safetensors"]] } } },
  CLIPLoader: { input: { required: { clip_name: [["qwen3vl_text_encoder.safetensors"]] } } },
  VAELoader: { input: { required: { vae_name: [["minimax_h3_video_vae_fp16.safetensors", "minimax_h3_audio_vae_fp32.safetensors"]] } } },
  MiniMaxH3ImageToVideo: { input: { optional: { first_frame: ["IMAGE", {}] } } },
});

function mockComfy(options: { ram?: number; history?: object; info?: object; queue?: object } = {}) {
  const submitted: Record<string, any>[] = [];
  server = Bun.serve({
    port: 0,
    async fetch(request) {
      const path = new URL(request.url).pathname;
      if (path === "/system_stats") return Response.json({ system: { ram_total: options.ram ?? 34_359_738_368 } });
      if (path === "/object_info") return Response.json(options.info ?? nodes);
      if (path === "/queue") return Response.json(options.queue ?? { queue_running: [], queue_pending: [] });
      if (path === "/prompt") {
        submitted.push(await request.json() as Record<string, any>);
        return Response.json({ prompt_id: "test-job" });
      }
      if (path === "/upload/image") {
        const form = await request.formData();
        const image = form.get("image");
        expect(image).toBeInstanceOf(File);
        return Response.json({ name: (image as File).name, subfolder: "", type: "input" });
      }
      if (path.startsWith("/history/") || path === "/history") return Response.json(options.history ?? {
        "other-job": { outputs: { "18": { images: [{ filename: "wrong.mp4" }] } } },
        "test-job": {
          status: { completed: true, status_str: "success" },
          outputs: {
            "15": { images: [{ filename: "preview.png" }] },
            "18": { images: [{ filename: "result.mp4", subfolder: "H3-Video", type: "output" }] },
          },
        },
      });
      if (path === "/view") {
        expect(request.headers.get("range")).toBe("bytes=0-3");
        return new Response("test", { status: 206, headers: { "Content-Range": "bytes 0-3/100" } });
      }
      return new Response("not found", { status: 404 });
    },
  });
  process.env.H3_BASE_URL = `http://127.0.0.1:${server.port}`;
  return { client: createH3Client(), submitted };
}

describe("local H3 integration", () => {
  test("blocks an underprovisioned HiFi service before submitting a GPU task", async () => {
    const { client, submitted } = mockComfy({ ram: 16_417_505_280 });
    const state = await client.health();
    expect(state.reachable).toBe(true);
    expect(state.h3Available).toBe(true);
    expect(state.ready).toBe(false);
    await expect(client.generateVideo({ prompt: "test" })).rejects.toMatchObject({ status: 503 });
    expect(submitted).toHaveLength(0);
  });

  test("reports missing weights separately from service reachability", async () => {
    const { client } = mockComfy({ info: { ...nodes, CLIPLoader: {} } });
    const state = await client.health();
    expect(state.reachable).toBe(true);
    expect(state.ready).toBe(false);
    expect(state.error).toContain("qwen3vl_text_encoder");
  });

  test("requires the H3 first-frame input and ComfyUI image loader for visual references", async () => {
    const { client } = mockComfy({ info: { ...nodes, MiniMaxH3ImageToVideo: { input: { optional: {} } } } });
    const state = await client.health();
    expect(state.reachable).toBe(true);
    expect(state.ready).toBe(false);
    expect(state.error).toContain("不支持 first_frame");
  });

  test("accepts the configured 28 GB WSL profile while retaining a configurable safety floor", async () => {
    const { client } = mockComfy({ ram: 29_426_135_040 });
    const state = await client.health();
    expect(state.ready).toBe(true);
    expect(state.ramTotal).toBe(29_426_135_040);
  });

  test("returns only the completed job's SaveVideo output and forwards byte ranges", async () => {
    const { client, submitted } = mockComfy();
    const result = await client.generateVideo({ prompt: "sea waves", ratio: "4:3", duration: 5, seed: 42 });
    expect(result.promptId).toBe("test-job");
    expect(result.file.filename).toBe("result.mp4");
    const graph = submitted[0]!.prompt;
    expect(graph["9"].inputs).toMatchObject({ prompt: "sea waves", width: 768, height: 576, length: 124 });
    expect(graph["17"].inputs.fps).toBe(24);
    const output = await client.output(result.file, "bytes=0-3");
    expect(output.status).toBe(206);
    expect(await output.text()).toBe("test");
  });

  test("uploads a stable reference image and passes it to MiniMax H3 as the first frame", async () => {
    const { client, submitted } = mockComfy();
    const firstFrame = await client.uploadImage(new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), "人物参考.png");
    expect(firstFrame).toMatchObject({ filename: "h3-reference-4c4b6a3be1314ab86138bef4.png", type: "input" });
    await client.submitVideo({ prompt: "同一个人物起身", firstFrame, seed: 7 });
    const graph = submitted[0]!.prompt;
    expect(graph["19"]).toEqual({ class_type: "LoadImage", inputs: { image: firstFrame.filename } });
    expect(graph["9"].inputs.first_frame).toEqual(["19", 0]);
  });

  test("recovers a queued image-to-video job only when its reference image also matches", async () => {
    const firstFrame = { filename: "character.png", subfolder: "", type: "input" };
    const input = { prompt: "same prompt", firstFrame };
    const graph: Record<string, { class_type: string; inputs: Record<string, unknown> }> = {
      "1": { class_type: "UNETLoader", inputs: { unet_name: "minimax_h3_fl2va_dit_16g.safetensors" } },
      "9": { class_type: "MiniMaxH3ImageToVideo", inputs: { prompt: "same prompt", width: 832, height: 480, length: 124, first_frame: ["19", 0] } },
      "19": { class_type: "LoadImage", inputs: { image: "character.png" } },
    };
    const queue = { queue_running: [], queue_pending: [[1, "reference-job", graph]], };
    const { client } = mockComfy({ queue, history: {} });
    expect(await client.recoverVideo(input)).toMatchObject({ promptId: "reference-job", status: "pending" });
    graph["19"]!.inputs.image = "different.png";
    expect(await client.recoverVideo(input)).toBeNull();
  });

  test("recovers an active task before older results, then finds its latest matching completed output", async () => {
    const workflow = {
      "1": { class_type: "UNETLoader", inputs: { unet_name: "minimax_h3_fl2va_dit_16g.safetensors" } },
      "9": { class_type: "MiniMaxH3ImageToVideo", inputs: { prompt: "recover me", width: 832, height: 480, length: 124 } },
    };
    const history = {
      "old-job": {
        prompt: [0, "old-job", workflow, { create_time: 1 }, ["18"]],
        status: { status_str: "success", completed: true },
        outputs: { "18": { videos: [{ filename: "recovered.mp4", subfolder: "H3-Video", type: "output" }] } },
      },
    };
    const queue = { queue_running: [[1, "queued-job", workflow]], queue_pending: [] };
    const { client } = mockComfy({ queue, history });
    expect(await client.videoStatus("queued-job")).toMatchObject({ promptId: "queued-job", status: "running" });
    expect(await client.recoverVideo({ prompt: "recover me" })).toMatchObject({ promptId: "queued-job", status: "running" });
    queue.queue_running = [];
    expect(await client.recoverVideo({ prompt: "recover me", ratio: "16:9", duration: 5 })).toMatchObject({
      promptId: "old-job", status: "done", file: { filename: "recovered.mp4" },
    });
    expect(await client.recoverVideo({ prompt: "different prompt" })).toBeNull();
    expect(await client.recoverVideo({ prompt: "recover me", duration: 10 })).toBeNull();
  });

  test("submission returns a task id before completion; independent requests report pending and unknown tasks", async () => {
    const { client, submitted } = mockComfy({ history: {}, queue: { queue_running: [], queue_pending: [[1, "test-job", {}]] } });
    expect(await client.submitVideo({ prompt: "test" })).toEqual({ promptId: "test-job" });
    expect(submitted).toHaveLength(1);
    expect(await createH3Client().videoStatus("test-job")).toEqual({ promptId: "test-job", status: "pending" });
    expect(await client.videoStatus("missing-job")).toEqual({ promptId: "missing-job", status: "unknown" });
  });

  test("completed tasks with no video report failure rather than waiting forever", async () => {
    const { client } = mockComfy({ history: {
      "test-job": { status: { status_str: "success", completed: true }, outputs: { "18": { images: [{ filename: "preview.png" }] } } },
    } });
    expect(await client.videoStatus("test-job")).toMatchObject({ status: "failed", error: "H3 任务已结束，但 SaveVideo 未返回视频文件" });
  });

  test("preserves the actual node exception when generation fails", async () => {
    const { client } = mockComfy({ history: {
      "test-job": { status: { status_str: "error", messages: [
        ["execution_error", { node_type: "CLIPLoader", exception_message: "Cannot allocate memory" }],
      ] } },
    } });
    await expect(client.generateVideo({ prompt: "test" })).rejects.toThrow("CLIPLoader：Cannot allocate memory");
  });
});
