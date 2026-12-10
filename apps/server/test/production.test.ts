import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { copySingleShotOutput, createProductionManager, type ProductionShot } from "../src/production";

const temporaryDirectories: string[] = [];
const originalH3Url = process.env.H3_BASE_URL;
let comfyServer: ReturnType<typeof Bun.serve> | undefined;
afterEach(() => {
  comfyServer?.stop(true);
  comfyServer = undefined;
  if (originalH3Url === undefined) delete process.env.H3_BASE_URL;
  else process.env.H3_BASE_URL = originalH3Url;
  for (const directory of temporaryDirectories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

describe("project production", () => {
  test("builds an ordered queue from the edited canvas, reuses completed shots, and syncs node status", () => {
    const directory = mkdtempSync(join(tmpdir(), "h3-production-"));
    temporaryDirectories.push(directory);
    const canvas = { id: "canvas-1", file: join(directory, "canvas.json") };
    const project = { id: "project-1", name: "测试项目", directory };
    writeFileSync(canvas.file, JSON.stringify({
      nodes: [
        {
          type: "videoGeneration",
          data: {
            label: "视频 2", shotId: "shot-2", shotNumber: 2, status: "done",
            videoPrompt: "第二镜头的最新画布提示词", params: { ratio: "9:16", duration: 10, fps: 24 },
            url: "/api/model/output?filename=second.mp4&subfolder=H3-Video&type=output",
          },
        },
        {
          type: "videoGeneration",
          data: {
            label: "视频 1", shotId: "shot-1", shotNumber: 1, status: "idle",
            videoPrompt: "第一镜头的最新画布提示词", params: { ratio: "9:16", duration: 5, fps: 24 },
            targetDuration: 3,
            referenceImageUrl: "/uploads/character.png", referenceImageName: "角色定妆.png",
          },
        },
        { type: "videoMerge", data: { label: "合并成片", status: "idle" } },
      ],
      meta: { storyboard: { title: "测试分镜", ratio: "16:9", shots: [] } },
    }), "utf8");

    const manager = createProductionManager({
      findProject: (id) => id === project.id ? project : null,
      findCanvas: (id) => id === canvas.id ? canvas : null,
      touch: () => undefined,
    });
    const state = manager.create(project, canvas);

    expect(state.shots.map((shot) => shot.id)).toEqual(["shot-1", "shot-2"]);
    expect(state.shots[0]?.input).toMatchObject({ prompt: "第一镜头的最新画布提示词", ratio: "9:16", duration: 5, fps: 24 });
    expect(state.shots[0]?.targetDuration).toBe(3);
    expect(state.shots[0]).toMatchObject({ referenceImageUrl: "/uploads/character.png", referenceImageName: "角色定妆.png" });
    expect(state.shots[1]).toMatchObject({ status: "done", file: { filename: "second.mp4", subfolder: "H3-Video" } });
    expect(state.progress).toBe(43);
    expect(manager.summary(project)).toMatchObject({ completedShots: 1, totalShots: 2, progress: 43 });

    const saved = JSON.parse(readFileSync(canvas.file, "utf8")) as { nodes: Array<{ type: string; data: Record<string, unknown> }> };
    const videoNodes = saved.nodes.filter((node) => node.type === "videoGeneration");
    expect(videoNodes.every((node) => node.data.productionManaged === true)).toBe(true);
    expect(saved.nodes.find((node) => node.type === "videoMerge")?.data).toMatchObject({ status: "idle", progress: 43 });
  });

  test("copies a single completed shot straight to the final MP4 without invoking FFmpeg", async () => {
    const directory = mkdtempSync(join(tmpdir(), "h3-single-shot-"));
    temporaryDirectories.push(directory);
    const target = join(directory, "production", "final.mp4");
    const shot: ProductionShot = {
      id: "shot-1", number: 1, title: "镜头 1", input: { prompt: "一个镜头", duration: 5, fps: 24 },
      status: "done", file: { filename: "single.mp4", subfolder: "H3-Video", type: "output" },
    };
    let outputCalls = 0;
    await copySingleShotOutput({
      output: async () => {
        outputCalls += 1;
        return new Response(new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112]));
      },
    }, shot, target);

    expect(outputCalls).toBe(1);
    expect(readFileSync(target)).toEqual(Buffer.from([0, 0, 0, 24, 102, 116, 121, 112]));
  });

  test("labels a one-shot production node as final output", () => {
    const directory = mkdtempSync(join(tmpdir(), "h3-single-node-"));
    temporaryDirectories.push(directory);
    const canvas = { id: "canvas-1", file: join(directory, "canvas.json") };
    const project = { id: "project-1", name: "单镜头", directory };
    writeFileSync(canvas.file, JSON.stringify({
      nodes: [
        { type: "videoGeneration", data: { label: "视频 1", shotId: "shot-1", shotNumber: 1, videoPrompt: "单镜头画面" } },
        { type: "videoMerge", data: { label: "合并成片", totalShots: 1 } },
      ],
      meta: { storyboard: { title: "单镜头分镜", ratio: "16:9", shots: [] } },
    }), "utf8");
    const manager = createProductionManager({
      findProject: (id) => id === project.id ? project : null,
      findCanvas: (id) => id === canvas.id ? canvas : null,
      touch: () => undefined,
    });

    manager.create(project, canvas);

    const saved = JSON.parse(readFileSync(canvas.file, "utf8")) as { nodes: Array<{ type: string; data: Record<string, unknown> }> };
    expect(saved.nodes.find((node) => node.type === "videoMerge")?.data).toMatchObject({ label: "成片输出", totalShots: 1 });
  });

  test("rejects a final-cut duration longer than the generated clip", () => {
    const directory = mkdtempSync(join(tmpdir(), "h3-invalid-duration-"));
    temporaryDirectories.push(directory);
    const canvas = { id: "canvas-1", file: join(directory, "canvas.json") };
    const project = { id: "project-1", name: "错误时长", directory };
    writeFileSync(canvas.file, JSON.stringify({
      nodes: [{ type: "videoGeneration", data: { shotId: "shot-1", shotNumber: 1, videoPrompt: "单镜头画面", targetDuration: 10, params: { duration: 5 } } }],
      meta: { storyboard: { title: "错误时长", ratio: "16:9", shots: [] } },
    }), "utf8");
    const manager = createProductionManager({ findProject: () => project, findCanvas: () => canvas, touch: () => undefined });
    expect(() => manager.create(project, canvas)).toThrow("成片时长超过模型生成时长");
  });

  test("continues the same accepted task through a temporary ComfyUI lock and SQLite busy error", async () => {
    const directory = mkdtempSync(join(tmpdir(), "h3-transient-production-"));
    temporaryDirectories.push(directory);
    const canvas = { id: "canvas-1", file: join(directory, "canvas.json") };
    const project = { id: "project-1", name: "临时锁", directory };
    writeFileSync(canvas.file, JSON.stringify({
      nodes: [{ type: "videoGeneration", data: {
        shotId: "shot-1", shotNumber: 1, status: "running", promptId: "test-job", videoPrompt: "海边镜头", params: { duration: 5 },
      } }],
      meta: { storyboard: { title: "临时锁", ratio: "16:9", shots: [] } },
    }), "utf8");

    let historyCalls = 0;
    let submitCalls = 0;
    comfyServer = Bun.serve({
      port: 0,
      fetch(request) {
        const path = new URL(request.url).pathname;
        if (path === "/history/test-job") {
          historyCalls += 1;
          if (historyCalls === 1) return new Response("database is locked", { status: 500 });
          return Response.json({ "test-job": {
            status: { completed: true, status_str: "success" },
            outputs: { "18": { videos: [{ filename: "result.mp4", subfolder: "H3-Video", type: "output" }] } },
          } });
        }
        if (path === "/queue") return Response.json({ queue_running: [[1, "test-job", {}]], queue_pending: [] });
        if (path === "/prompt") { submitCalls += 1; return Response.json({ prompt_id: "unexpected-duplicate" }); }
        if (path === "/view") return new Response(new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112]));
        return new Response("not found", { status: 404 });
      },
    });
    process.env.H3_BASE_URL = `http://127.0.0.1:${comfyServer.port}`;

    let busyCanvasLookup = false;
    const manager = createProductionManager({
      findProject: (id) => id === project.id ? project : null,
      findCanvas: (id) => {
        if (busyCanvasLookup) {
          busyCanvasLookup = false;
          throw new Error("database is locked");
        }
        return id === canvas.id ? canvas : null;
      },
      touch: () => { throw new Error("database is locked"); },
    });
    manager.create(project, canvas);
    busyCanvasLookup = true;
    manager.start(project, canvas);

    const deadline = Date.now() + 5_000;
    while (manager.read(project)?.status !== "done" && Date.now() < deadline) {
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 20));
    }

    expect(manager.read(project)).toMatchObject({ status: "done", shots: [{ status: "done", promptId: "test-job" }] });
    expect(historyCalls).toBeGreaterThanOrEqual(2);
    expect(submitCalls).toBe(0);
  });

  test("stops a queued project by cancelling its persisted ComfyUI task and keeps it resumable", async () => {
    const directory = mkdtempSync(join(tmpdir(), "h3-stop-production-"));
    temporaryDirectories.push(directory);
    const canvas = { id: "canvas-1", file: join(directory, "canvas.json") };
    const project = { id: "project-1", name: "可停止项目", directory };
    writeFileSync(canvas.file, JSON.stringify({
      nodes: [{ type: "videoGeneration", data: { shotId: "shot-1", shotNumber: 1, status: "running", promptId: "stop-job", videoPrompt: "海边镜头", params: { duration: 5 } } }],
      meta: { storyboard: { title: "可停止项目", ratio: "16:9", shots: [] } },
    }), "utf8");
    let cancelled = false;
    comfyServer = Bun.serve({
      port: 0,
      fetch(request) {
        const path = new URL(request.url).pathname;
        if (path === "/system_stats") return Response.json({ system: { ram_total: 34_359_738_368 } });
        if (path === "/object_info") return Response.json({
          UNETLoader: { input: { required: { unet_name: [["minimax_h3_fl2va_dit_16g.safetensors"]] } } },
          CLIPLoader: { input: { required: { clip_name: [["qwen3vl_text_encoder.safetensors"]] } } },
          VAELoader: { input: { required: { vae_name: [["minimax_h3_video_vae_fp16.safetensors", "minimax_h3_audio_vae_fp32.safetensors"]] } } },
          MiniMaxH3MemoryEfficientSolAttentionPatch: {}, MiniMaxH3FusedModulation: {}, MiniMaxH3ChunkFeedForward: {}, EasyCache: {}, MiniMaxH3ImageToVideo: { input: { optional: { first_frame: ["IMAGE", {}] } } }, LoadImage: {}, RandomNoise: {}, BasicGuider: {}, KSamplerSelect: {}, BasicScheduler: {}, SamplerCustomAdvanced: {}, VAEDecode: {}, VAEDecodeAudio: {}, CreateVideo: {}, SaveVideo: {},
        });
        if (path === "/history/stop-job") return Response.json(cancelled ? {} : { "stop-job": { status: { completed: false, status_str: "running" } } });
        if (path === "/queue") return Response.json({ queue_running: cancelled ? [] : [[1, "stop-job", {}]], queue_pending: [] });
        if (path === "/prompt") return Response.json({ prompt_id: "unexpected-duplicate" });
        if (path === "/api/jobs/stop-job/cancel") { cancelled = true; return Response.json({ cancelled: true }); }
        return new Response("not found", { status: 404 });
      },
    });
    process.env.H3_BASE_URL = `http://127.0.0.1:${comfyServer.port}`;
    const manager = createProductionManager({ findProject: (id) => id === project.id ? project : null, findCanvas: (id) => id === canvas.id ? canvas : null, touch: () => undefined });
    manager.create(project, canvas);
    manager.start(project, canvas);
    const stopping = manager.stop(project);
    expect(stopping.status).toBe("stopping");
    const deadline = Date.now() + 5_000;
    while (manager.read(project)?.status !== "paused" && Date.now() < deadline) await new Promise((resolveDelay) => setTimeout(resolveDelay, 20));
    expect(cancelled).toBe(true);
    expect(manager.read(project)).toMatchObject({ status: "paused", stage: "制作已停止；已完成镜头已保留，可继续制作", shots: [{ status: "pending", submissionUncertain: false }] });
    expect(manager.read(project)?.shots[0]?.promptId).toBeUndefined();
  });

  test("keeps a failed cancellation in stopping state with its task ID and blocks resume", async () => {
    const directory = mkdtempSync(join(tmpdir(), "h3-stop-unconfirmed-"));
    temporaryDirectories.push(directory);
    const canvas = { id: "canvas-1", file: join(directory, "canvas.json") };
    const project = { id: "project-1", name: "取消未确认", directory };
    writeFileSync(canvas.file, JSON.stringify({
      nodes: [{ type: "videoGeneration", data: { shotId: "shot-1", shotNumber: 1, status: "running", promptId: "unconfirmed-job", videoPrompt: "海边镜头", params: { duration: 5 } } }],
      meta: { storyboard: { title: "取消未确认", ratio: "16:9", shots: [] } },
    }), "utf8");
    const previousTimeout = process.env.H3_CANCEL_TIMEOUT_MS;
    process.env.H3_CANCEL_TIMEOUT_MS = "200";
    comfyServer = Bun.serve({
      port: 0,
      fetch(request) {
        const path = new URL(request.url).pathname;
        if (path === "/api/jobs/unconfirmed-job/cancel") return new Response("ComfyUI unavailable", { status: 503 });
        if (path === "/history/unconfirmed-job") return new Response("ComfyUI unavailable", { status: 503 });
        if (path === "/queue") return new Response("ComfyUI unavailable", { status: 503 });
        return new Response("not found", { status: 404 });
      },
    });
    process.env.H3_BASE_URL = `http://127.0.0.1:${comfyServer.port}`;
    const manager = createProductionManager({ findProject: (id) => id === project.id ? project : null, findCanvas: (id) => id === canvas.id ? canvas : null, touch: () => undefined });
    manager.create(project, canvas);
    const state = manager.read(project)!;
    state.shots[0]!.status = "running";
    state.shots[0]!.promptId = "unconfirmed-job";
    state.status = "generating";
    writeFileSync(join(directory, "production.json"), JSON.stringify(state), "utf8");
    manager.stop(project);
    const deadline = Date.now() + 2_000;
    while (!manager.read(project)?.error && Date.now() < deadline) await new Promise((resolveDelay) => setTimeout(resolveDelay, 20));
    expect(manager.read(project)).toMatchObject({ status: "stopping", error: expect.any(String), shots: [{ status: "running", promptId: "unconfirmed-job" }] });
    expect(manager.isActive(project.id)).toBe(true);
    expect(() => manager.retry(project)).toThrow("仍在停止中");
    if (previousTimeout === undefined) delete process.env.H3_CANCEL_TIMEOUT_MS;
    else process.env.H3_CANCEL_TIMEOUT_MS = previousTimeout;
  });
});
