import {fixtureCanvasCommand} from './fixtures/canvasCommand';
import { afterEach, beforeEach, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { startServer, type ServerRuntime } from "../src/runtime";
import { createModelStore } from "../src/modules/models/modelStore";

let directory: string;
let runtime: ServerRuntime;
let remote: ReturnType<typeof Bun.serve>;
let generated: number;
let serviceRequests: string[];
let legacyQwenReady: boolean | undefined;
const secret = "setup-test-key-do-not-return";
const nodes = { CheckpointLoaderSimple: { input: { required: { ckpt_name: [["test.safetensors"]] } } }, CLIPTextEncode: {}, EmptyLatentImage: {}, KSampler: {}, VAEDecode: {}, SaveImage: {} };

beforeEach(async () => {
  directory = mkdtempSync(join(tmpdir(), "h3-model-setup-"));
  generated = 0;
  serviceRequests = [];
  legacyQwenReady = true;
  remote = Bun.serve({ port: 0, async fetch(request) {
    const path = new URL(request.url).pathname;
    serviceRequests.push(path);
    if (path === "/system_stats") return Response.json({ system: { comfyui_version: "test" } });
    if (path === "/object_info") return Response.json(nodes);
    if (path === "/api/config" || path === "/openapi.json" || path === "/health") return new Response("<html>Please log in</html>", { headers: { "Content-Type": "text/html" } });
    if (path.startsWith("/legacy-qwen/")) {
      if (path === "/legacy-qwen/health") return Response.json({ ok: true, service: "H3 LongVideo Plus" });
      if (request.headers.get("authorization") !== `Bearer ${secret}` || new URL(request.url).searchParams.get("key") !== secret) {
        return Response.json({ error: "Access key required" }, { status: 401 });
      }
      if (path === "/legacy-qwen/api/education/info") return Response.json({ text_model_ready: legacyQwenReady, templates: [] });
      if (path === "/legacy-qwen/openapi.json") return Response.redirect(new URL("/", remote.url).href, 303);
      return new Response("<html>H3 LongVideo Plus</html>", { headers: { "Content-Type": "text/html" } });
    }
    if (path === "/qwen/api/config") return request.headers.get("authorization") === `Bearer ${secret}` && new URL(request.url).searchParams.get("key") === secret
      ? Response.json({ model: "qwen" }) : Response.json({ message: "Access key required" }, { status: 401 });
    if (path === "/qwen/api/storyboard" && request.headers.get("authorization") === `Bearer ${secret}` && new URL(request.url).searchParams.get("key") === secret) {
      generated++; return Response.json({ planning_id: "test" });
    }
    if (path === "/qwen/api/storyboard/test") return Response.json({ status: "complete", result: { title: "Local Qwen test", durationSeconds: 5, shots: [{ script: "海边", videoPrompt: "海边", seconds: 5 }] } });
    if (request.headers.get("authorization") !== `Bearer ${secret}`) return Response.json({ error: { message: "Invalid API Key" } }, { status: 401 });
    if (path === '/h3/health') return Response.json({ ok: true, service: 'H3 LongVideo Plus' });
    if (path === '/h3/api/defaults') return Response.json({ settings: { quantization: 'fp8', fps: 24 } });
    if (path === "/v1/models") return Response.json({ data: [{ id: "mock-text" }, { id: "mock-image" }] });
    if (path === "/v1/chat/completions") {
      generated++;
      return Response.json({ choices: [{ message: { content: JSON.stringify({ detected: { title: "Mock API analysis", shotCount: 1 } }) } }] });
    }
    return new Response("Not found", { status: 404 });
  } });
  runtime = await startServer({ dataDirectory: directory });
});
afterEach(async () => {
  await runtime?.close();
  remote?.stop(true);
  rmSync(directory, { recursive: true, force: true });
});

async function request(path: string, body?: unknown, method = body === undefined ? "GET" : "POST") {body=await fixtureCanvasCommand(runtime.url,path,body,method);
  const response = await fetch(runtime.url + path, { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: response.status, ...(await response.json()) as { code: number; data: any; message: string } };
}
function cloud(overrides: Record<string, unknown> = {}) {
  return { requestId: crypto.randomUUID(), presetId: "openai-compatible", taskType: "text", baseUrl: `${remote.url}v1`, credential: secret, modelKey: "mock-text", setDefault: true, ...overrides };
}
function legacyQwen(overrides: Record<string, unknown> = {}) {
  return { requestId: crypto.randomUUID(), presetId: "qwen-storyboard", taskType: "text", baseUrl: `${remote.url}legacy-qwen`, modelKey: "qwen-storyboard", credential: secret, authType: "bearer", ...overrides };
}

test('H3 public video setup exposes the correct adapter and saves encrypted reusable defaults without generation', async () => {
  const setup = await request('/api/settings/setup');
  const preset = setup.data.presets.find((item: any) => item.id === 'h3-public');
  expect(preset).toMatchObject({ location: 'self-hosted', authType: 'bearer', capabilities: [{ taskType: 'video', adapterType: 'h3-public-video', modelKey: 'h3-public-video' }] });
  const input = cloud({ presetId: preset.id, taskType: 'video', baseUrl: `${remote.url}h3`, modelKey: preset.capabilities[0].modelKey });
  const saved = await request('/api/settings/setup/connection', input);
  expect(saved.status).toBe(200);
  expect(saved.data.defaults.video).toBe(saved.data.model.id);
  expect(saved.data.provider.location).toBe('self-hosted');
  expect(saved.data.model.routes[0].adapterType).toBe('h3-public-video');
  const connection = { providerId: saved.data.provider.id, adapterType: 'h3-public-video' };
  expect((await request('/api/settings/providers/probe', connection)).data.authentication).toBe('passed');
  expect((await request('/api/settings/providers/catalog', connection)).data).toEqual([{ modelKey: 'h3-public-video', displayName: 'H3 公网视频（文字生成）' }]);
  expect(serviceRequests.every(path => ['/h3/health', '/h3/api/defaults'].includes(path))).toBe(true);
  expect(JSON.stringify(saved)).not.toContain(secret);
  const stored = runtime.database.query('SELECT secret FROM model_providers WHERE id=?').get(saved.data.provider.id) as { secret: string };
  expect(stored.secret).not.toContain(secret);
  await runtime.close(); runtime = await startServer({ dataDirectory: directory });
  expect((await request('/api/settings/setup/connection', input)).data.model.id).toBe(saved.data.model.id);
  expect((await request('/api/settings/model-defaults')).data.video).toBe(saved.data.model.id);
  expect(generated).toBe(0);
});

test("a clean install opens and saves projects without models; skipping setup survives restart", async () => {
  expect((await request("/api/settings/providers")).data).toEqual([]);
  expect((await request("/api/settings/model-defaults")).data).toEqual({ text: "", image: "", video: "", textMode: "rules" });
  expect((await request("/api/settings/setup")).data.completed).toBe(false);
  expect((await request("/api/workspace")).data.root).toBe("");
  await request("/api/workspace", { root: directory }, "PUT");
  const project = (await request("/api/projects", { name: "No models required" })).data;
  const document = { nodes: [{ id: "text", type: "text", position: { x: 0, y: 0 }, data: { label: "Text", text: "Offline content" } }], edges: [], viewport: { x: 0, y: 0, zoom: 1 } };
  expect((await request(`/api/canvases/${project.firstCanvas.id}`, document, "PUT")).status).toBe(200);
  expect((await request("/api/settings/setup/complete", {})).status).toBe(200);
  await runtime.close();
  runtime = await startServer({ dataDirectory: directory });
  expect((await request("/api/settings/setup")).data.completed).toBe(true);
  expect((await request("/api/settings/providers")).data).toEqual([]);
  expect((await request(`/api/canvases/${project.firstCanvas.id}`)).data.nodes[0].data.text).toBe("Offline content");
  expect(serviceRequests).toEqual([]);
});

test("API setup is encrypted, idempotent and reusable after restart without automatic generation", async () => {
  const input = cloud();
  const saved = await request("/api/settings/setup/connection", input);
  expect(saved.status).toBe(200);
  expect(JSON.stringify(saved)).not.toContain(secret);
  expect(saved.data.provider.credentialConfigured).toBe(true);
  expect(saved.data.defaults.text).toBe(saved.data.model.id);
  expect(saved.data.defaults.textMode).toBe("model");
  expect((await request("/api/settings/setup/connection", input)).data.model.id).toBe(saved.data.model.id);
  expect((await request("/api/settings/providers")).data).toHaveLength(1);
  const stored = runtime.database.query("SELECT data, secret FROM model_providers").get() as { data: string; secret: string };
  expect(stored.data + stored.secret).not.toContain(secret);
  expect(readFileSync(join(directory, "secrets/model-master.key")).length).toBe(32);
  expect(serviceRequests).toEqual([]);
  const probe = await request("/api/settings/providers/probe", { providerId: saved.data.provider.id, adapterType: "openai-chat", modelKey: "mock-text" });
  expect(probe.data.endpoint).toBe("passed");
  expect(probe.data.model).toBe("unknown");
  expect(generated).toBe(0);
  await runtime.close();
  runtime = await startServer({ dataDirectory: directory });
  const analysis = await request("/api/storyboard/analyze", { prompt: "A walk by the sea", textMode: "model" });
  expect(analysis.status).toBe(200);
  expect(analysis.data.executionSource.modelId).toBe(saved.data.model.id);
  expect(generated).toBe(1);
});

test("one-click production with no video model does not leave a partial project", async () => {
  const plan = (await request("/api/storyboard/plan", { prompt: "海边散步", textMode: "rules", duration: 5, shots: 1 })).data;
  const response = await request("/api/projects", { name: "Needs video setup", directory, storyboard: plan, autoGenerate: true });
  expect(response.status).toBe(400);
  expect((await request("/api/projects")).data).toEqual([]);
  expect(serviceRequests).toEqual([]);
});

test("local checkpoint setup validates resources and can be mixed with an existing text API", async () => {
  const text = await request("/api/settings/setup/connection", cloud());
  const local = { requestId: crypto.randomUUID(), presetId: "comfyui-image", taskType: "image", baseUrl: remote.url.toString(), modelKey: "missing.safetensors", setDefault: true };
  const missing = await request("/api/settings/setup/connection", local);
  expect(missing.status).toBe(400);
  expect((await request("/api/settings/providers")).data).toHaveLength(1);
  const saved = await request("/api/settings/setup/connection", { ...local, modelKey: "test.safetensors" });
  expect(saved.status).toBe(200);
  expect(saved.data.model.routes[0].params.checkpoint).toBe("test.safetensors");
  expect(saved.data.defaults).toMatchObject({ text: text.data.model.id, image: saved.data.model.id, video: "" });
  expect(generated).toBe(0);
  expect(serviceRequests.every(path => ["/system_stats", "/object_info"].includes(path))).toBe(true);
});

test("a login page with HTTP 200 is not accepted as a Qwen model service", async () => {
  const response = await request("/api/settings/setup/connection", { requestId: crypto.randomUUID(), presetId: "qwen-storyboard", taskType: "text", baseUrl: remote.url.toString(), modelKey: "qwen-storyboard" });
  expect(response.status).toBe(400);
  expect((await request("/api/settings/providers")).data).toEqual([]);
});

test("a protected Qwen service uses only the user's configured access key", async () => {
  const saved = await request("/api/settings/setup/connection", { requestId: crypto.randomUUID(), presetId: "qwen-storyboard", taskType: "text", baseUrl: `${remote.url}qwen`, modelKey: "qwen-storyboard", credential: secret, authType: "bearer" });
  expect(saved.status).toBe(200);
  expect(generated).toBe(0);
  expect(JSON.stringify(saved)).not.toContain(secret);
  const analyzed = await request("/api/storyboard/analyze", { prompt: "海边散步", textMode: "model" });
  expect(analyzed.status).toBe(200);
  expect(analyzed.data.executionSource.modelId).toBe(saved.data.model.id);
  expect(generated).toBe(1);
});

test("H3 LongVideo Plus can be probed and saved without following its OpenAPI login redirect", async () => {
  const input = legacyQwen();
  const probe = await request("/api/settings/providers/probe", {
    draft: { ...input, name: "Local Qwen", providerType: "qwen", location: "local", credentialAction: "replace" },
    adapterType: "local-qwen-storyboard", modelKey: input.modelKey,
  });
  expect(probe.status).toBe(200);
  expect(probe.data).toMatchObject({ endpoint: "passed", authentication: "passed", model: "passed", ready: true });
  const saved = await request("/api/settings/setup/connection", input);
  expect(saved.status).toBe(200);
  expect(saved.data.provider.credentialConfigured).toBe(true);
  expect(saved.data.defaults.text).toBe(saved.data.model.id);
  expect(JSON.stringify({ probe, saved })).not.toContain(secret);
  expect(generated).toBe(0);
  expect(serviceRequests).toEqual([
    "/legacy-qwen/api/config", "/legacy-qwen/health", "/legacy-qwen/api/education/info",
    "/legacy-qwen/api/config", "/legacy-qwen/health", "/legacy-qwen/api/education/info",
  ]);
});

test("H3 LongVideo Plus still requires a valid access key", async () => {
  for (const credentials of [{ credential: "", authType: "none" }, { credential: "wrong-key", authType: "bearer" }]) {
    const response = await request("/api/settings/setup/connection", legacyQwen(credentials));
    expect(response.status).toBe(401);
  }
  expect((await request("/api/settings/providers")).data).toEqual([]);
  expect(generated).toBe(0);
});

test("H3 LongVideo Plus reports missing Qwen weights without saving an unusable model", async () => {
  legacyQwenReady = false;
  const response = await request("/api/settings/setup/connection", legacyQwen());
  expect(response.status).toBe(400);
  expect(response.message).toContain("缺少本地 Qwen 模型权重");
  expect((await request("/api/settings/providers")).data).toEqual([]);
  expect(generated).toBe(0);
});

test("H3 LongVideo Plus health alone is insufficient when model info is invalid", async () => {
  legacyQwenReady = undefined;
  const response = await request("/api/settings/setup/connection", legacyQwen());
  expect(response.status).toBe(400);
  expect(response.message).toContain("未返回有效的本地文字模型状态");
  expect((await request("/api/settings/providers")).data).toEqual([]);
  expect(generated).toBe(0);
});

test("an OpenAI-compatible local service can be configured without an API key", async () => {
  const saved = await request("/api/settings/setup/connection", cloud({ credential: "", authType: "none" }));
  expect(saved.status).toBe(200);
  expect(saved.data.provider).toMatchObject({ location: "local", authType: "none", credentialConfigured: false });
  expect(serviceRequests).toEqual([]);
});

test("rejects unsupported capabilities and missing credentials before saving", async () => {
  expect((await request("/api/settings/setup/connection", cloud({ presetId: "deepseek", taskType: "video" }))).status).toBe(400);
  expect((await request("/api/settings/setup/connection", cloud({ credential: "" }))).status).toBe(400);
  expect((await request("/api/settings/setup/connection", cloud({ presetId: "openai", authType: "none", credential: "" }))).status).toBe(400);
  expect((await request("/api/settings/providers")).data).toEqual([]);
});

test("optional defaults do not replace user selections; a failed default save rolls back the connection", async () => {
  const first = await request("/api/settings/setup/connection", cloud());
  const second = await request("/api/settings/setup/connection", cloud({ modelKey: "another-text-model", setDefault: false }));
  expect(second.data.defaults.text).toBe(first.data.model.id);
  expect(second.data.provider.id).toBe(first.data.provider.id);
  expect(second.data.model.id).not.toBe(first.data.model.id);
  runtime.database.exec("CREATE TRIGGER fail_default BEFORE UPDATE ON settings WHEN new.key='defaultModel.text' BEGIN SELECT RAISE(ABORT, 'simulated write failure'); END;");
  const failed = await request("/api/settings/setup/connection", cloud({ baseUrl: "https://failed.example.test/v1" }));
  expect(failed.status).toBe(500);
  expect((await request("/api/settings/providers")).data).toHaveLength(1);
  expect((await request("/api/settings/providers")).data[0].models).toHaveLength(2);
  expect((await request("/api/settings/model-defaults")).data.text).toBe(first.data.model.id);
  runtime.database.exec("DROP TRIGGER fail_default");
});

test("upgrading an already configured installation preserves defaults and credentials", () => {
  const db = new Database(":memory:");
  try {
    db.exec("CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT NOT NULL); INSERT INTO settings VALUES('modelProvidersMigrationV1','1');");
    const store = createModelStore(db, directory);
    store.saveProvider({ name: "Existing API", baseUrl: remote.url.toString(), credentialAction: "replace", credential: secret }, "existing");
    store.addModel("existing", { displayName: "Existing model", modelKey: "mock-text", routes: [{ taskType: "text", adapterType: "openai-chat" }] }, "existing-model");
    store.saveDefaults({ text: "existing-model", textMode: "rules" });
    const upgraded = createModelStore(db, directory);
    expect(upgraded.providers()).toHaveLength(1);
    expect(upgraded.defaults()).toMatchObject({ text: "existing-model", textMode: "rules", video: "" });
    expect(upgraded.resolve("existing-model", "text").credential).toBe(secret);
  } finally { db.close(); }
});
