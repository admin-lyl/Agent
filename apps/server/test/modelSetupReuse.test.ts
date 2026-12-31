import {fixtureCanvasCommand} from './fixtures/canvasCommand';
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { startServer, type ServerRuntime } from "../src/runtime";
import { createModelStore, type ModelStore } from "../src/modules/models/modelStore";
import { connectionPresets } from "../src/modules/models/modelPresets";

let directory: string, runtime: ServerRuntime, store: ModelStore, remote: ReturnType<typeof Bun.serve>;
let generated: number, qwenAttempts: number;
const secret = "isolated-reuse-test-key";
const originalUrls = connectionPresets.map(preset => preset.baseUrl);

beforeEach(async () => {
  directory = mkdtempSync(join(tmpdir(), "xiaof-setup-reuse-"));
  generated = 0; qwenAttempts = 0;
  remote = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch(request) {
    const path = new URL(request.url).pathname;
    if (request.method !== "GET") { generated++; return new Response("No generation in this test", { status: 400 }); }
    if (path === "/qwen/api/config") {
      qwenAttempts++;
      return request.headers.get("authorization") === `Bearer ${secret}`
        ? Response.json({ model: "qwen" }) : Response.json({ error: "Access key required" }, { status: 401 });
    }
    if (path.endsWith("/models")) return Response.json({ data: [{ id: "shared-model" }] });
    return new Response("Fixture endpoint unavailable", { status: 404 });
  } });
  for (const preset of connectionPresets.filter(item => item.location === "local")) preset.baseUrl = `${remote.url}${preset.id}`;
  runtime = await startServer({ dataDirectory: directory });
  store = createModelStore(runtime.database, directory);
});

afterEach(async () => {
  await runtime?.close(); remote?.stop(true);
  connectionPresets.forEach((preset, index) => { preset.baseUrl = originalUrls[index]!; });
  if (dirname(directory) !== resolve(tmpdir())) throw new Error("Unexpected test directory");
  rmSync(directory, { recursive: true, force: true });
});

async function request(path: string, body?: unknown, method = body === undefined ? "GET" : "POST") {body=await fixtureCanvasCommand(runtime.url,path,body,method);
  const response = await fetch(runtime.url + path, { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: response.status, ...await response.json() };
}
function input(overrides: Record<string, unknown> = {}) {
  return { requestId: crypto.randomUUID(), presetId: "openai-compatible", taskType: "text", baseUrl: `${remote.url}v1`,
    credential: secret, authType: "bearer", modelKey: "shared-model", setDefault: false, ...overrides };
}
function qwen(overrides: Record<string, unknown> = {}) {
  return input({ presetId: "qwen-storyboard", baseUrl: `${remote.url}qwen`, modelKey: "qwen-storyboard", ...overrides });
}
const save = (body: unknown) => request("/api/settings/setup/connection", body);

test('quick setup never reuses another deployment location', async () => {
  const first = await save(input());
  store.saveProvider({ ...first.data.provider, models: undefined, location: 'self-hosted', credentialAction: 'keep' }, first.data.provider.id);
  const saved = await save(input());
  expect(saved.status).toBe(200);
  expect(saved.data.provider.id).not.toBe(first.data.provider.id);
  expect(store.provider(first.data.provider.id).location).toBe('self-hosted');
});

test('quick setup retries reject headers, deployment or protocol changes without rebinding requests', async () => {
  for (const change of [{ headers: { 'X-Project': 'later-project' } }, { location: 'self-hosted' }, { providerType: 'different-protocol' }]) {
    const body = input({ baseUrl: `${remote.url}replay-${crypto.randomUUID()}` });
    const first = await save(body);
    store.saveProvider({ ...first.data.provider, models: undefined, ...change, credentialAction: 'keep' }, first.data.provider.id);
    const before = store.provider(first.data.provider.id);
    expect(await save(body)).toMatchObject({ status: 409, errorCode: 'IDEMPOTENCY_CONFLICT' });
    expect(store.provider(first.data.provider.id)).toEqual(before);
    expect(runtime.database.query('SELECT providerId FROM model_setup_requests WHERE requestId=?').get(body.requestId)).toEqual({ providerId: before.id });
  }
});

test("reopening quick setup reuses IDs, names, timeout, route parameters and disabled state", async () => {
  const first = await save(input());
  const provider = store.saveProvider({ ...first.data.provider, models: undefined, name: "My named connection", timeoutMs: 45000, enabled: false, credentialAction: "keep" }, first.data.provider.id);
  const model = store.addModel(provider.id, { ...first.data.model, displayName: "My named model", enabled: false,
    routes: [{ ...first.data.model.routes[0], enabled: false, params: { temperature: 0.25 } }] }, first.data.model.id);
  const reopened = await save(input({ baseUrl: `${remote.url}v1/`, credential: ` ${secret} ` }));
  expect(reopened.status).toBe(200);
  expect(reopened.data).toMatchObject({ reusedProvider: true, reusedModel: true, model });
  expect(reopened.data.provider).toEqual(store.provider(provider.id));
  expect(reopened.data.provider).toMatchObject({ name: provider.name, timeoutMs: 45000, enabled: false });
  expect(store.providers()).toHaveLength(1);
  expect(store.defaults()).toMatchObject({ text: "", textMode: "rules" });
  expect(JSON.stringify(reopened)).not.toContain(secret);
  expect(generated).toBe(0);
});

test("historical Qwen duplicates remain referenced while quick setup prefers the existing default", async () => {
  const models = ["old-no-key", "saved-one", "saved-two"].map((id, index) => {
    store.saveProvider({ name: "Qwen", providerType: index === 0 ? "custom" : "qwen", location: "local", baseUrl: `${remote.url}qwen`,
      authType: index === 0 ? "none" : "bearer", credentialAction: index === 0 ? "clear" : "replace", credential: index === 0 ? "" : secret }, id);
    return store.addModel(id, { displayName: "Qwen", modelKey: "qwen-storyboard", routes: [{ taskType: "text", adapterType: "local-qwen-storyboard" }] }, `model-${id}`);
  });
  store.saveDefaults({ text: models[2]!.id, textMode: "model" });
  const project = (await request("/api/projects", { name: "Preserve model references", directory })).data;
  store.saveDefaults({ text: models[1]!.id }, project.id);
  const canvas = { nodes: [{ id: "text", type: "text", position: { x: 0, y: 0 }, data: { text: "Keep selection", modelId: models[0]!.id } }], edges: [], viewport: { x: 0, y: 0, zoom: 1 } };
  expect((await request(`/api/canvases/${project.firstCanvas.id}`, canvas, "PUT")).status).toBe(200);
  const saved = await save(qwen());
  expect(saved.status).toBe(200);
  expect(saved.data.model.id).toBe(models[2]!.id);
  expect(store.providers()).toHaveLength(3);
  expect(store.models().map(model => model.id)).toEqual(models.map(model => model.id));
  expect(store.defaults().text).toBe(models[2]!.id);
  expect((await request(`/api/projects/${project.id}/model-defaults`)).data.text).toBe(models[1]!.id);
  expect((await request(`/api/canvases/${project.firstCanvas.id}`)).data.nodes[0].data.modelId).toBe(models[0]!.id);
  expect(store.provider("old-no-key").credentialConfigured).toBe(false);
  expect(generated).toBe(0);
});

test("different credentials, headers, adapters, endpoints and provider types are never silently merged", async () => {
  const variants = [
    { provider: { credential: "another-account" } },
    { provider: { authType: "none", credentialAction: "clear" } },
    { provider: { headers: { "X-Project": "another-project", "X-Access-Token": "another-header-key" } } },
    { route: { adapterType: "anthropic-messages" } },
    { route: { baseUrlOverride: `${remote.url}another-interface` } },
    { provider: { providerType: "lm-studio" } },
  ];
  for (const [index, variant] of variants.entries()) {
    const baseUrl = `${remote.url}case-${index}/v1`;
    const provider = store.saveProvider({ name: "Keep separate", providerType: "custom", location: "local", baseUrl,
      authType: "bearer", credentialAction: "replace", credential: secret, ...variant.provider });
    store.addModel(provider.id, { displayName: "Original", modelKey: "shared-model", routes: [{ taskType: "text", adapterType: "openai-chat", ...variant.route }] });
    const before = store.provider(provider.id);
    const saved = await save(input({ baseUrl }));
    expect(saved.status).toBe(200);
    expect(saved.data.provider.id).not.toBe(provider.id);
    expect(store.provider(provider.id)).toEqual(before);
    expect((await save(input({ baseUrl }))).data.provider.id).toBe(saved.data.provider.id);
  }
  expect(store.providers()).toHaveLength(variants.length * 2);
  expect(generated).toBe(0);
});

test("adding another purpose to a reused model preserves its old route and project identity", async () => {
  const first = await save(input());
  const previous = store.addModel(first.data.provider.id, { ...first.data.model, enabled: false,
    routes: [{ ...first.data.model.routes[0], params: { maxTokens: 1024 }, enabled: false }] }, first.data.model.id);
  const result = await save(input({ taskType: "image" }));
  expect(result.status).toBe(200);
  expect(result.data.provider.id).toBe(first.data.provider.id);
  expect(result.data.model.id).toBe(previous.id);
  expect(result.data.model.enabled).toBe(false);
  expect(result.data.model.routes[0]).toEqual(previous.routes[0]);
  expect(result.data.model.routes[1]).toMatchObject({ taskType: "image", adapterType: "openai-images" });
  expect(store.models()).toHaveLength(1);
});

test("reused request bindings survive restart and retries cannot replace later defaults or credentials", async () => {
  const first = await save(input({ setDefault: true }));
  const reopened = input({ setDefault: true });
  expect((await save(reopened)).data.provider.id).toBe(first.data.provider.id);
  const latest = await save(input({ modelKey: "later-default", setDefault: true }));
  expect((await save(reopened)).data.defaults.text).toBe(latest.data.model.id);
  for (const change of [{ baseUrl: "https://other.example.test/v1" }, { credential: "different-key" }, { modelKey: "different-model" }]) {
    expect(await save({ ...reopened, ...change })).toMatchObject({ status: 409, errorCode: "IDEMPOTENCY_CONFLICT" });
  }
  expect(JSON.stringify(runtime.database.query("SELECT * FROM model_setup_requests").all())).not.toContain(secret);
  await runtime.close();
  runtime = await startServer({ dataDirectory: directory });
  store = createModelStore(runtime.database, directory);
  const retry = await save(reopened);
  expect(retry.data.model.id).toBe(first.data.model.id);
  expect(retry.data.defaults.text).toBe(latest.data.model.id);
  expect(store.providers()).toHaveLength(1);
  expect(store.models()).toHaveLength(2);
  expect(generated).toBe(0);
});

test("concurrent local setup requests converge on one provider, model and route", async () => {
  const duplicateRequest = qwen();
  const results = await Promise.all([duplicateRequest, duplicateRequest, qwen(), qwen({ credential: ` ${secret} `, baseUrl: `${remote.url}qwen/` }), qwen()].map(save));
  for (const result of results) expect(result.status).toBe(200);
  expect(new Set(results.map(result => result.data.provider.id)).size).toBe(1);
  expect(new Set(results.map(result => result.data.model.id)).size).toBe(1);
  expect(new Set(results.map(result => result.data.model.routes[0].id)).size).toBe(1);
  expect(store.providers()).toHaveLength(1);
  expect(generated).toBe(0);
});

test("reusing an unchanged model is safe during a job but adding a model still respects the lock", async () => {
  const first = await save(input());
  const job = store.createJob({ clientRequestId: crypto.randomUUID(), providerId: first.data.provider.id, modelId: first.data.model.id });
  try {
    expect((await save(input())).data.model).toEqual(first.data.model);
    const additional = input({ modelKey: "new-model" });
    expect(await save(additional)).toMatchObject({ status: 409, errorCode: "CONFIG_IN_USE" });
    expect(store.providers()).toHaveLength(1);
    expect(store.models()).toHaveLength(1);
    expect(runtime.database.query("SELECT requestId FROM model_setup_requests WHERE requestId=?").get(additional.requestId)).toBeNull();
  } finally { store.updateJob(job.id, "cancelled"); }
});

test("discovery tries saved authenticated Qwen connections instead of stopping at an old failed record", async () => {
  for (const [index, credential] of ["", "wrong-key", secret].entries()) {
    const provider = store.saveProvider({ name: "Qwen", providerType: "custom", location: "local", baseUrl: `${remote.url}qwen`,
      authType: credential ? "bearer" : "none", credentialAction: credential ? "replace" : "clear", credential });
    store.addModel(provider.id, { displayName: `Qwen ${index}`, modelKey: "qwen-storyboard", routes: [{ taskType: "text", adapterType: "local-qwen-storyboard" }] });
  }
  const before = store.providers();
  const discovery = await request("/api/settings/setup/discover", { taskType: "text" });
  expect(discovery.status).toBe(200);
  expect(discovery.data.find((item: { presetId: string }) => item.presetId === "qwen-storyboard")).toMatchObject({ endpoint: "passed", baseUrl: `${remote.url}qwen` });
  expect(qwenAttempts).toBe(2);
  expect(store.providers()).toEqual(before);
  expect(JSON.stringify(discovery)).not.toContain(secret);
  expect(generated).toBe(0);
});
