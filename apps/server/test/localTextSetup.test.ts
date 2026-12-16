import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { startServer, type ServerRuntime } from "../src/runtime";

let directory: string, runtime: ServerRuntime, remote: ReturnType<typeof Bun.serve>;
let requests: string[], generated: number;
const secret = "isolated-lm-studio-test-key";

beforeEach(async () => {
  directory = mkdtempSync(join(tmpdir(), "xiaof-local-text-"));
  requests = []; generated = 0;
  remote = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch(request) {
    const path = new URL(request.url).pathname;
    requests.push(path);
    if (path.includes("chat/completions")) generated++;
    if (path.startsWith("/studio/") && request.headers.get("authorization") !== `Bearer ${secret}`) {
      return Response.json({ error: { message: "Access key required" } }, { status: 401 });
    }
    if (path === "/ollama/v1/models" || path === "/studio/v1/models") return Response.json({ data: [{ id: "local-qwen" }] });
    if (path === "/qwen/api/config") return Response.json({ model: "qwen" });
    return new Response("Not found", { status: 404 });
  } });
  runtime = await startServer({ dataDirectory: directory });
});

afterEach(async () => {
  await runtime?.close(); remote?.stop(true);
  if (directory) {
    if (dirname(directory) !== resolve(tmpdir())) throw new Error("Unexpected test directory");
    rmSync(directory, { recursive: true, force: true });
  }
});

async function request(path: string, body?: unknown, method = body ? "POST" : "GET") {
  const response = await fetch(runtime.url + path, { method,
    headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  return { status: response.status, ...await response.json() };
}
function connection(presetId: "ollama" | "lm-studio", extra: Record<string, unknown> = {}) {
  return { requestId: crypto.randomUUID(), presetId, taskType: "text", modelKey: "local-qwen", setDefault: true,
    baseUrl: `${remote.url}${presetId === "ollama" ? "ollama" : "studio"}/v1`,
    ...(presetId === "lm-studio" ? { authType: "bearer", credential: secret } : {}), ...extra };
}

test("local text presets expose supported capabilities and conventional service addresses", async () => {
  const { data } = await request("/api/settings/setup");
  for (const [id, baseUrl] of [["ollama", "http://127.0.0.1:11434/v1"], ["lm-studio", "http://127.0.0.1:1234/v1"]]) {
    const preset = data.presets.find((item: { id: string }) => item.id === id);
    expect(preset).toMatchObject({ location: "local", authType: "none", baseUrl });
    expect(preset.capabilities).toHaveLength(1);
    expect(preset.capabilities[0]).toMatchObject({ taskType: "text", adapterType: "openai-chat" });
  }
  expect((await request("/api/settings/setup/connection", connection("ollama", { taskType: "video" }))).status).toBe(400);
  expect(requests).toEqual([]);
});

test("Ollama saves without a key, preserves IDs and defaults after restart, and does not generate", async () => {
  const input = connection("ollama");
  const saved = await request("/api/settings/setup/connection", input);
  expect(saved.status).toBe(200);
  expect(saved.data.provider).toMatchObject({ providerType: "ollama", location: "local", credentialConfigured: false });
  expect(saved.data.defaults.text).toBe(saved.data.model.id);
  expect((await request("/api/settings/setup/connection", input)).data.model.id).toBe(saved.data.model.id);
  await runtime.close();
  runtime = await startServer({ dataDirectory: directory });
  expect((await request("/api/settings/model-defaults")).data.text).toBe(saved.data.model.id);
  expect((await request("/api/settings/providers")).data).toHaveLength(1);
  expect(requests.every(path => path === "/ollama/v1/models")).toBe(true);
  expect(generated).toBe(0);
});

test("LM Studio accepts protected services without exposing credentials or replacing another default", async () => {
  const first = await request("/api/settings/setup/connection", connection("ollama"));
  const saved = await request("/api/settings/setup/connection", connection("lm-studio", { setDefault: false }));
  expect(saved.status).toBe(200);
  expect(saved.data.provider).toMatchObject({ providerType: "lm-studio", location: "local", credentialConfigured: true });
  expect(saved.data.defaults.text).toBe(first.data.model.id);
  expect(JSON.stringify(saved)).not.toContain(secret);
  expect((await request("/api/settings/setup/connection", connection("lm-studio", { credential: "", authType: "none" }))).status).toBeGreaterThanOrEqual(400);
  expect((await request("/api/settings/providers")).data).toHaveLength(2);
  expect(generated).toBe(0);
});

test("text discovery keeps Ollama and LM Studio addresses separate and skips image/video services", async () => {
  const ollama = connection("ollama"), studio = connection("lm-studio", { setDefault: false });
  await request("/api/settings/setup/connection", ollama);
  await request("/api/settings/setup/connection", studio);
  const qwen = await request("/api/settings/setup/connection", { requestId: crypto.randomUUID(), presetId: "qwen-storyboard", taskType: "text",
    baseUrl: `${remote.url}qwen`, modelKey: "qwen-storyboard", setDefault: false });
  expect((await request(`/api/settings/providers/${qwen.data.provider.id}`, { ...qwen.data.provider, providerType: "custom", credentialAction: "keep" }, "PUT")).status).toBe(200);
  requests = [];
  const result = await request("/api/settings/setup/discover", { taskType: "text" });
  expect(result.status).toBe(200);
  expect(result.data).toHaveLength(3);
  expect(result.data.find((item: { presetId: string }) => item.presetId === "ollama")).toMatchObject({ baseUrl: ollama.baseUrl, endpoint: "passed" });
  expect(result.data.find((item: { presetId: string }) => item.presetId === "lm-studio")).toMatchObject({ baseUrl: studio.baseUrl, endpoint: "passed" });
  expect(requests.toSorted()).toEqual(["/ollama/v1/models", "/qwen/api/config", "/studio/v1/models"]);
  expect((await request("/api/settings/setup/discover", { taskType: "audio" })).status).toBe(400);
  expect(generated).toBe(0);
});
