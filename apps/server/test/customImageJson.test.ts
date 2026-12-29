import { afterEach, beforeEach, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createModelMedia } from "../src/modules/models/modelMedia";
import { probeConnection } from "../src/modules/models/modelConnections";
import { customImageJsonAdapter, customImageJsonDefaults, createModelStore } from "../src/modules/models/modelStore";
import { writeProjectAsset } from "../src/modules/project/projectAssets";

let db: Database;
let directory: string;
let remote: ReturnType<typeof Bun.serve>;
let body: Record<string, unknown> | undefined;
let authorization = "";
let healthStatus = 200;
const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "h3-custom-image-json-"));
  db = new Database(":memory:");
  db.exec("CREATE TABLE settings (key TEXT PRIMARY KEY,value TEXT NOT NULL); CREATE TABLE projects (id TEXT PRIMARY KEY,name TEXT,directory TEXT,createdAt INTEGER,updatedAt INTEGER);");
  body = undefined;
  authorization = "";
  healthStatus = 200;
  remote = Bun.serve({ port: 0, async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === "/health") return healthStatus === 200
      ? Response.json({ ok: true })
      : new Response("<!doctype html><html><title>502 Bad Gateway</title><body>upstream unavailable</body></html>", { status: healthStatus, headers: { "Content-Type": "text/html" } });
    if (url.pathname !== "/api/generate" || request.method !== "POST") return new Response("missing", { status: 404 });
    authorization = request.headers.get("authorization") || "";
    body = await request.json() as Record<string, unknown>;
    return Response.json({ image_base64: png.toString("base64"), filename: "result.png" });
  } });
});

afterEach(() => { remote.stop(true); db.close(); rmSync(directory, { recursive: true, force: true }); });

test("custom synchronous JSON image service maps fields and saves image_base64", async () => {
  const store = createModelStore(db, directory);
  const baseUrl = "http://127.0.0.1:" + remote.port;
  const secret = "custom-image-secret";
  store.saveProvider({ name: "公网图片 API", providerType: "custom-image-json", location: "self-hosted", baseUrl,
    authType: "bearer", credentialAction: "replace", credential: secret, headers: {}, timeoutMs: 60_000, enabled: true }, "custom-image-provider");
  store.addModel("custom-image-provider", { displayName: "Qwen Image 2.1", modelKey: "Qwen-Image-2.1", enabled: true,
    routes: [{ taskType: "image", adapterType: customImageJsonAdapter, params: { ...structuredClone(customImageJsonDefaults),
      requestFields: { ...customImageJsonDefaults.requestFields, prompt: "input.prompt", guidanceScale: "generation.scale" }, fixedParams: { safety_checker: false } }, enabled: true }] }, "custom-image-model");
  const check = await probeConnection(store.resolve("custom-image-model", "image"));
  expect(check.endpoint).toBe("passed");
  const project = { id: "project", directory };
  const media = createModelMedia({ store, findProject: () => project, readReference: async () => { throw Error("not used"); },
    writeAsset: (target, canvasId, nodeId, name, content) => writeProjectAsset(target.directory, canvasId, nodeId, name, content) });
  const job = await media.submit({ clientRequestId: "custom-image-json-001", taskType: "image", modelId: "custom-image-model",
    projectId: project.id, canvasId: "canvas", nodeId: "image", prompt: "森林里的玻璃咖啡馆", params: { ratio: "1:1", count: 1 } });
  expect(job.status).toBe("succeeded");
  expect(authorization).toBe("Bearer " + secret);
  expect(body).toEqual({ safety_checker: false, input: { prompt: "森林里的玻璃咖啡馆" }, negative_prompt: "", width: 1024, height: 1024, steps: 40, generation: { scale: 4 }, seed: -1 });
  expect(body).not.toHaveProperty("model");
  expect(job.assets).toHaveLength(1);
  const path = new URL(job.assets[0]!.url, "http://local").searchParams.get("path")!;
  expect(existsSync(join(directory, ...path.split("/")))).toBe(true);
  expect(readFileSync(join(directory, ...path.split("/"))).subarray(0, 8)).toEqual(png.subarray(0, 8));
});

test("custom connection check explains an HTML 502 gateway response", async () => {
  const store = createModelStore(db, directory);
  store.saveProvider({ name: "公网图片 API", providerType: "custom-image-json", location: "self-hosted", baseUrl: "http://127.0.0.1:" + remote.port,
    authType: "bearer", credentialAction: "replace", credential: "custom-image-secret", headers: {}, timeoutMs: 60_000, enabled: true }, "custom-image-provider");
  store.addModel("custom-image-provider", { displayName: "Qwen Image 2.1", modelKey: "Qwen-Image-2.1", enabled: true,
    routes: [{ taskType: "image", adapterType: customImageJsonAdapter, params: structuredClone(customImageJsonDefaults), enabled: true }] }, "custom-image-model");
  healthStatus = 502;

  await expect(probeConnection(store.resolve("custom-image-model", "image"))).rejects.toMatchObject({
    status: 502,
    message: "模型服务 HTTP 502：网关无法连接上游服务，请检查公网隧道及后端服务是否在线",
  });
});
