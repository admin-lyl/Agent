import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { createModelMedia } from "../src/modelMedia";
import { createModelStore } from "../src/modelStore";
import { writeProjectAsset } from "../src/projectAssets";

let db: Database;
let directory = "";
let remote: ReturnType<typeof Bun.serve>;
let store: ReturnType<typeof createModelStore>;
let submitted = 0;
let videoPolled = 0;
let lastVideoBody: Record<string, unknown> | undefined;

beforeEach(() => {
  submitted = 0;
  videoPolled = 0;
  lastVideoBody = undefined;
  directory = mkdtempSync(join(tmpdir(), "h3-model-media-"));
  db = new Database(":memory:");
  db.exec("CREATE TABLE settings (key TEXT PRIMARY KEY,value TEXT NOT NULL); CREATE TABLE projects (id TEXT PRIMARY KEY,name TEXT,directory TEXT,createdAt INTEGER,updatedAt INTEGER); CREATE TABLE canvases (id TEXT PRIMARY KEY,projectId TEXT,name TEXT,file TEXT,createdAt INTEGER,updatedAt INTEGER);");
  remote = Bun.serve({ port: 0, async fetch(request) {
    const url = new URL(request.url);
    if (request.method === "POST" && url.pathname === "/prompt") { submitted++; return Response.json({ prompt_id: "remote-image-1" }); }
    if (request.method === "POST" && url.pathname === "/video/submit") { submitted++; lastVideoBody = await request.json() as Record<string, unknown>; return Response.json({ requestId: "video-request-1" }); }
    if (request.method === "POST" && url.pathname === "/images/generations") {
      submitted++;
      const body = await request.json() as { prompt?: string };
      if (body.prompt === "octet-stream png") return Response.json({ data: [{ url: "https://images.example/generated.png" }] });
      return Response.json({ data: [{ b64_json: Buffer.from([137,80,78,71,13,10,26,10,1,2,3]).toString("base64") }] });
    }
    if (request.method === "POST" && url.pathname === "/video/status") { videoPolled++; return Response.json({ status: "Succeed", results: { videos: [{ url: `https://127.0.0.1:${remote.port}/generated.mp4` }] } }); }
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

describe("unified media jobs", () => {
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

  test("submits SiliconFlow video with the verified requestId contract and blocks private first-frame transport", async () => {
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
    const withFrame = { ...base, clientRequestId: "request-video-0002", nodeId: "video-node-2", firstFrame: { url: "/api/assets/read?path=first.png" } };
    await expect(media.submit(withFrame)).rejects.toMatchObject({ errorCode: "INPUT_TRANSPORT_UNAVAILABLE", status: 409 });
    expect(submitted).toBe(1);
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
