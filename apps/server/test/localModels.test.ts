import { afterEach, beforeEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { startServer, type ServerRuntime } from "../src/runtime";
import { downloadFile } from "../src/modules/localModels/download";
import { evaluateHardware, parseNvidiaGpus } from "../src/modules/localModels/hardware";
import { localModelPackages } from "../src/modules/localModels/catalog";
import { launchOwned } from "../src/modules/localModels/process";
import type { LocalModelDependencies } from "../src/modules/localModels/manager";
import type { LocalHardware, LocalModelInstallation, LocalModelPackage } from "../src/modules/localModels/types";

let directory: string, runtime: ServerRuntime, remote: ReturnType<typeof Bun.serve>;
let downloaded: number, prepared: number, launched: number, networkMode: "fast" | "slow";
let pkg: LocalModelPackage, hardware: LocalHardware, dependencies: Partial<LocalModelDependencies>;
const bytes = Buffer.from("verified-local-model".repeat(2500));

beforeEach(async () => {
  directory = mkdtempSync(join(tmpdir(), "h3-model-manager-"));
  downloaded = 0; prepared = 0; launched = 0; networkMode = "fast";
  remote = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch(request) {
    downloaded++;
    if (networkMode === "slow") {
      let timer: ReturnType<typeof setTimeout>;
      return new Response(new ReadableStream({ start(c) { c.enqueue(bytes.subarray(0, 1000)); timer = setTimeout(() => { c.enqueue(bytes.subarray(1000)); c.close(); }, 5000); }, cancel() { clearTimeout(timer); } }));
    }
    const offset = Number(/bytes=(\d+)-/.exec(request.headers.get("range") || "")?.[1] || 0);
    return new Response(bytes.subarray(offset), offset ? { status: 206, headers: { "Content-Range": `bytes ${offset}-${bytes.length - 1}/${bytes.length}` } } : {});
  } });
  pkg = { ...localModelPackages[0]!, id: "fixture", version: "1", extraDiskBytes: 1024, files: [{ id: "fixture", name: "test weights", kind: "model", path: "models/test.safetensors", bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex"), url: remote.url.toString() }] };
  hardware = { platform: "win32", arch: "x64", release: "10.0.22631", ramTotal: 64 * 1024 ** 3, ramFree: 32 * 1024 ** 3, gpus: [{ index: 0, name: "RTX 5060 Ti", vramBytes: 16 * 1024 ** 3, driver: "610.60", computeCapability: 12 }], storage: { path: directory, freeBytes: 200 * 1024 ** 3, totalBytes: 1024 ** 4 }, warnings: [], checkedAt: Date.now() };
  dependencies = { packages: [pkg], inspect: async () => hardware, download: (root, file, signal, progress) => downloadFile(root, file, signal, progress, { allowHttp: true }),
    prepare: async () => { prepared++; }, probe: async () => ({ ready: true }), startupTimeoutMs: 5000,
    launch: async (state, port, _gpu, log) => { launched++; return launchOwned(process.execPath, [resolve(import.meta.dir, "fixtures/localModelService.ts"), String(port), state.installationId], { cwd: directory, log }); } };
  runtime = await startServer({ dataDirectory: directory, localModels: dependencies });
});
afterEach(async () => { await runtime?.close(); remote?.stop(true); rmSync(directory, { recursive: true, force: true }); });
async function request(path: string, body?: unknown, headers: Record<string, string> = {}) {
  const response = await fetch(runtime.url + path, { method: body === undefined ? "GET" : "POST", headers: { "Content-Type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const result = await response.json() as { data: any; message: string };
  return { ...result, status: response.status };
}
const action = (action: string) => request("/api/local-models/fixture/" + action, {});
async function state() { return (await request("/api/local-models")).data.installations[0] as LocalModelInstallation | undefined; }
async function waitPhase(...phases: string[]) {
  for (let i = 0; i < 160; i++) { const result = await state(); if (result && phases.includes(result.phase)) return result; await Bun.sleep(30); }
  throw new Error("Unexpected state: " + JSON.stringify(await state()));
}
async function install() { expect((await action("install")).status).toBe(202); return waitPhase("installed", "failed"); }
async function start() { expect((await action("start")).status).toBe(202); return waitPhase("running", "failed"); }

test("hardware uses a single capable GPU and does not sum multiple small cards", () => {
  const gpus = parseNvidiaGpus("0, RTX 4060, 8188, 610.60, 8.9\n1, RTX 4060, 8188, 610.60, 8.9\n");
  expect(evaluateHardware({ ...hardware, gpus }, pkg).supported).toBe(false);
  expect(evaluateHardware({ ...hardware, gpus: [...gpus, hardware.gpus[0]!] }, pkg).supported).toBe(true);
  expect(evaluateHardware({ ...hardware, gpus: [{ ...hardware.gpus[0]!, driver: "550.0" }] }, pkg).supported).toBe(false);
  expect(evaluateHardware({ ...hardware, storage: null }, pkg).supported).toBe(false);
  expect(evaluateHardware({ ...hardware, ramTotal: 16 * 1024 ** 3 }, pkg).supported).toBe(false);
});

test("opening model management and checking hardware never downloads or starts a service", async () => {
  expect((await request("/api/local-models")).data.installations).toEqual([]);
  const result = await request("/api/local-models/check", { directory });
  expect(result.data.compatibility.fixture.supported).toBe(true);
  expect(downloaded).toBe(0); expect(launched).toBe(0);
  expect((await request("/api/settings/providers")).data).toEqual([]);
});

test("insufficient hardware fails before downloading, and the app remains usable", async () => {
  hardware.ramTotal = 8 * 1024 ** 3;
  const result = await action("install");
  expect(result.status).toBe(400); expect(result.message).toContain("32 GB");
  expect((await request("/api/local-models")).data.installations).toEqual([]);
  expect(downloaded).toBe(0); expect(prepared).toBe(0);
  expect((await request("/api/projects", { name: "Still editable", directory })).status).toBe(201);
});

test("installation verifies files without auto-starting; start registers a stable model; stop keeps files", async () => {
  const installed = await install();
  expect(installed.phase).toBe("installed"); expect(installed.installed).toBe(true);
  expect(downloaded).toBe(1); expect(prepared).toBe(1); expect(launched).toBe(0);
  expect((await request("/api/settings/providers")).data).toEqual([]);
  const running = await start();
  expect(running.phase).toBe("running"); expect(running.modelId).toBe("managed-fixture-video");
  expect((await request("/api/settings/model-defaults")).data.video).toBe(running.modelId);
  const baseUrl = running.baseUrl!;
  expect((await action("start")).status).toBe(202); expect(launched).toBe(1);
  expect((await action("stop")).status).toBe(200);
  await expect(fetch(baseUrl + "/queue")).rejects.toThrow();
  expect(readFileSync(join(installed.directory, "models/test.safetensors"))).toEqual(bytes);
  expect((await request("/api/settings/providers")).data[0].enabled).toBe(false);
  expect((await start()).modelId).toBe(running.modelId);
  expect((await request("/api/settings/providers")).data).toHaveLength(1);
});

test("a running ComfyUI queue blocks stopping and quitting without losing the service", async () => {
  await install(); const running = await start();
  await fetch(running.baseUrl + "/busy");
  expect((await action("stop")).status).toBe(409);
  await expect(runtime.close()).rejects.toThrow("本地服务仍有任务");
  expect((await state())?.phase).toBe("running");
  expect((await fetch(running.baseUrl + "/queue")).ok).toBe(true);
  await fetch(running.baseUrl + "/idle");
  expect((await action("stop")).status).toBe(200);
});

test("an interrupted installation is resumable after a port-changing application restart", async () => {
  networkMode = "slow";
  await action("install");
  await waitPhase("downloading");
  for (let i = 0; i < 60 && (await state())!.completedBytes < 1000; i++) await Bun.sleep(20);
  expect((await action("install")).status).toBe(409);
  const previous = await state();
  await runtime.close();
  expect(existsSync(join(previous!.directory, "models/test.safetensors.part"))).toBe(true);
  networkMode = "fast";
  runtime = await startServer({ dataDirectory: directory, localModels: dependencies });
  expect((await state())?.phase).toBe("paused");
  const installed = await install();
  expect(installed.phase).toBe("installed");
  expect(installed.directory).toBe(previous!.directory);
  expect(launched).toBe(0);
});

test("normal app shutdown stops owned processes and does not start them on the next launch", async () => {
  await install(); const running = await start();
  await runtime.close();
  await expect(fetch(running.baseUrl + "/queue")).rejects.toThrow();
  runtime = await startServer({ dataDirectory: directory, localModels: dependencies });
  expect((await state())?.phase).toBe("stopped");
  expect((await state())?.installed).toBe(true);
  expect(launched).toBe(1);
  expect((await request("/api/settings/providers")).data[0].enabled).toBe(false);
  expect((await start()).phase).toBe("running");
});

test("unexpected process exit is reported and a later start can recover", async () => {
  await install(); const running = await start();
  runtime.database.query("INSERT INTO model_jobs(id,clientRequestId,providerId,modelId,status,data) VALUES(?,?,?,?,?,?)").run("interrupted-owned-job", "owned-request", "managed-fixture", running.modelId!, "running", JSON.stringify({ taskType: "video", routeSnapshot: { baseUrl: running.baseUrl }, assets: [] }));
  await fetch(running.baseUrl + "/exit");
  const stopped = await waitPhase("failed");
  expect(stopped.error).toContain("7");
  expect((runtime.database.query("SELECT status FROM model_jobs WHERE id='interrupted-owned-job'").get() as {status:string}).status).toBe("failed");
  expect((await request("/api/settings/providers")).data[0].enabled).toBe(false);
  expect((await start()).phase).toBe("running");
});

test("local install APIs reject cross-origin, untrusted hosts, arbitrary commands and packages", async () => {
  expect((await request("/api/local-models", undefined, { Origin: "https://other.example" })).status).toBe(403);
  expect((await request("/api/local-models", undefined, { Host: "other.example" })).status).toBe(403);
  expect((await request("/api/local-models/unknown/install", {})).status).toBe(404);
  expect((await request("/api/local-models/fixture/install", { command: "arbitrary.exe" })).status).toBe(400);
  expect((await request("/api/local-models/fixture/install", { directory: "../outside" })).status).toBe(400);
  expect(downloaded).toBe(0);
});

test("an installed model never replaces an existing default without an explicit choice", async () => {
  const provider = (await request("/api/settings/providers", { name: "Existing", providerType: "siliconflow", location: "cloud", baseUrl: "https://api.example.test", authType: "none", credentialAction: "keep", headers: {}, enabled: true })).data;
  const model = (await request(`/api/settings/providers/${provider.id}/models`, { displayName: "Existing video", modelKey: "existing", routes: [{ taskType: "video", adapterType: "siliconflow-video", params: {}, enabled: true }] })).data;
  runtime.database.query("INSERT OR REPLACE INTO settings(key,value) VALUES ('defaultModel.video',?)").run(model.id);
  await install(); const running = await start();
  expect((await request("/api/settings/model-defaults")).data.video).toBe(model.id);
  expect((await action("setDefault")).status).toBe(200);
  expect((await request("/api/settings/model-defaults")).data.video).toBe(running.modelId);
});

test("a failed runtime preparation stays retryable and cannot be started", async () => {
  await runtime.close();
  runtime = await startServer({ dataDirectory: directory, localModels: { ...dependencies, prepare: async () => { throw new Error("runtime dependency unavailable"); } } });
  expect((await install()).error).toContain("dependency unavailable");
  expect((await action("start")).status).toBe(409);
  expect((await request("/api/local-models/fixture/logs")).data.text).toContain("dependency unavailable");
  expect(launched).toBe(0);
  await runtime.close();
  runtime = await startServer({ dataDirectory: directory, localModels: dependencies });
  expect((await install()).phase).toBe("installed");
  expect(downloaded).toBe(1);
});
