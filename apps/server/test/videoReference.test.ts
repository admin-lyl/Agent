import { afterEach, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import type { Server } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../src/serverApp";

const originalH3Url = process.env.H3_BASE_URL;
let apiServer: Server | undefined;
let comfyServer: ReturnType<typeof Bun.serve> | undefined;
let database: Database | undefined;
let dataDirectory: string | undefined;

afterEach(async () => {
  if (apiServer) await new Promise<void>((resolve) => apiServer!.close(() => resolve()));
  comfyServer?.stop(true);
  database?.close();
  if (dataDirectory) rmSync(dataDirectory, { recursive: true, force: true });
  apiServer = undefined;
  comfyServer = undefined;
  database = undefined;
  dataDirectory = undefined;
  if (originalH3Url === undefined) delete process.env.H3_BASE_URL;
  else process.env.H3_BASE_URL = originalH3Url;
});

describe("video first-frame reference API", () => {
  test.each([false, true])('uploads and submits the local video API frame inputs (last frame: %s)', async (withLastFrame) => {
    const classes = [
      "UNETLoader", "CLIPLoader", "VAELoader", "MiniMaxH3MemoryEfficientSolAttentionPatch",
      "MiniMaxH3FusedModulation", "MiniMaxH3ChunkFeedForward", "EasyCache", "MiniMaxH3ImageToVideo",
      "RandomNoise", "BasicGuider", "KSamplerSelect", "BasicScheduler", "SamplerCustomAdvanced",
      "VAEDecode", "VAEDecodeAudio", "CreateVideo", "SaveVideo", "LoadImage",
    ];
    const info: Record<string, unknown> = Object.fromEntries(classes.map((name) => [name, {}]));
    info.UNETLoader = { input: { required: { unet_name: [["minimax_h3_fl2va_dit_16g.safetensors"]] } } };
    info.CLIPLoader = { input: { required: { clip_name: [["qwen3vl_text_encoder.safetensors"]] } } };
    info.VAELoader = { input: { required: { vae_name: [["minimax_h3_video_vae_fp16.safetensors", "minimax_h3_audio_vae_fp32.safetensors"]] } } };
    info.MiniMaxH3ImageToVideo = { input: { optional: { first_frame: ["IMAGE", {}], last_frame: ['IMAGE', {}] } } };
    let submitted: Record<string, any> | undefined;
    let uploadedName = "";
    comfyServer = Bun.serve({
      port: 0,
      async fetch(request) {
        const path = new URL(request.url).pathname;
        if (path === "/system_stats") return Response.json({ system: { ram_total: 34_359_738_368 } });
        if (path === "/object_info") return Response.json(info);
        if (path === "/upload/image") {
          const form = await request.formData();
          uploadedName = (form.get("image") as File).name;
          return Response.json({ name: uploadedName, subfolder: "", type: "input" });
        }
        if (path === "/prompt") {
          submitted = await request.json() as Record<string, any>;
          return Response.json({ prompt_id: "reference-api-job" });
        }
        return new Response("not found", { status: 404 });
      },
    });
    process.env.H3_BASE_URL = `http://127.0.0.1:${comfyServer.port}`;

    dataDirectory = mkdtempSync(join(tmpdir(), "h3-video-reference-"));
    database = new Database(":memory:");
    database.exec(`
      CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, directory TEXT NOT NULL UNIQUE, createdAt INTEGER NOT NULL, updatedAt INTEGER NOT NULL);
      CREATE TABLE canvases (id TEXT PRIMARY KEY, projectId TEXT NOT NULL, name TEXT NOT NULL, file TEXT NOT NULL, createdAt INTEGER NOT NULL, updatedAt INTEGER NOT NULL);
    `);
    apiServer = createApp(database, { dataDirectory }).listen(0, "127.0.0.1");
    await new Promise<void>((resolve, reject) => {
      apiServer!.once("listening", resolve);
      apiServer!.once("error", reject);
    });
    const address = apiServer.address();
    if (!address || typeof address === "string") throw new Error("API test server failed to bind");
    const baseUrl = `http://127.0.0.1:${address.port}`;

    const upload = await fetch(`${baseUrl}/api/uploads?name=character.png`, {
      method: "POST",
      headers: { "Content-Type": "image/png" },
      body: new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    });
    const uploaded = await upload.json() as { data: { url: string; name: string } };
    expect(upload.status).toBe(201);

    const response = await fetch(`${baseUrl}/api/model/video`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        prompt: "同一个人物起身",
        ...(withLastFrame ? { resolution: '720p' } : {}),
        firstFrame: uploaded.data,
        ...(withLastFrame ? { lastFrame: uploaded.data } : {}),
        continuity: {
          screenText: "今日步数：328 步",
          overlayText: "立即扫码",
          audioCue: "重低音咚声",
          transition: "闪白",
        },
      }),
    });
    expect(response.status).toBe(202);
    expect(uploadedName).toBe("h3-reference-4c4b6a3be1314ab86138bef4.png");
    expect(submitted?.prompt["19"]).toEqual({ class_type: "LoadImage", inputs: { image: uploadedName } });
    expect(submitted?.prompt["9"].inputs.first_frame).toEqual(["19", 0]);
    if (withLastFrame) {
      expect(submitted?.prompt['9'].inputs).toMatchObject({ width: 1280, height: 736 });
      expect(submitted?.prompt['20']).toEqual({ class_type: 'LoadImage', inputs: { image: uploadedName } });
      expect(submitted?.prompt['9'].inputs.last_frame).toEqual(['20', 0]);
    } else expect(submitted?.prompt['9'].inputs.last_frame).toBeUndefined();
    expect(submitted?.prompt["9"].inputs.prompt).toContain("画面内必须准确显示的文字：今日步数：328 步");
    expect(submitted?.prompt["9"].inputs.prompt).toContain("后期叠加文案预留安全区域");
    expect(submitted?.prompt["9"].inputs.prompt).toContain("声音设计提示（后期音轨）：重低音咚声");
    expect(submitted?.prompt["9"].inputs.prompt).toContain("剪辑转场交接点：闪白");
  });
});
