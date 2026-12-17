import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { startServer, type ServerRuntime } from "../src/runtime";

let directory: string;
let runtime: ServerRuntime;
beforeEach(async () => {
  directory = mkdtempSync(join(tmpdir(), "h3-workspace-selection-"));
  runtime = await startServer({ dataDirectory: directory });
});
afterEach(async () => {
  await runtime.close();
  if (dirname(directory) !== resolve(tmpdir())) throw Error("Unexpected test directory");
  rmSync(directory, { recursive: true, force: true });
});
async function request(path = "/api/workspace", body?: unknown, method = body ? "PUT" : "GET") {
  const response = await fetch(runtime.url + path, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  return { status: response.status, ...await response.json() };
}
async function restart() {
  await runtime.close();
  runtime = await startServer({ dataDirectory: directory });
}

test("fresh installs have no selected workspace and browsing never selects or creates one", async () => {
  const empty = { root: "", name: "", exists: false };
  expect((await request()).data).toEqual(empty);
  expect((await request("/api/workspace/list")).status).toBe(200);
  expect((await request()).data).toEqual(empty);
  expect(existsSync(join(directory, "workspace"))).toBe(false);
  await restart();
  expect((await request()).data).toEqual(empty);
  expect(existsSync(join(directory, "workspace"))).toBe(false);
});

test("creation requires a directory before creating projects or contacting models", async () => {
  const video = await request("/api/projects", { name: "未选目录" }, "POST");
  expect(video.status).toBe(400);
  expect(video.errorCode).toBe("WORKSPACE_REQUIRED");
  const image = await request("/api/image-projects", { requestId: crypto.randomUUID(), prompt: "未选目录", modelId: "unused", directory: "",
    params: { ratio: "1:1", resolution: "standard", count: 1, background: "auto" } }, "POST");
  expect(image.status).toBe(400);
  expect(image.errorCode).toBe("WORKSPACE_REQUIRED");
  expect((await request("/api/projects")).data).toEqual([]);
  expect(existsSync(join(directory, "workspace"))).toBe(false);
});

test("selection and clearing both survive restart, while existing projects and files stay intact", async () => {
  const chosen = join(directory, "主动选择的目录"); mkdirSync(chosen);
  expect((await request("/api/workspace", { root: chosen })).data).toMatchObject({ root: chosen, exists: true });
  const created = await request("/api/projects", { name: "保留项目" }, "POST");
  expect(created.status).toBe(201);
  expect(dirname(created.data.directory)).toBe(chosen);
  const metadata = readFileSync(join(created.data.directory, "project.json"), "utf8");
  await restart();
  expect((await request()).data).toMatchObject({ root: chosen, exists: true });
  expect((await request("/api/workspace", { root: "" })).data).toEqual({ root: "", name: "", exists: false });
  expect((await request("/api/projects", { name: "不应创建" }, "POST")).errorCode).toBe("WORKSPACE_REQUIRED");
  expect((await request("/api/projects")).data).toHaveLength(1);
  await restart();
  expect((await request()).data).toEqual({ root: "", name: "", exists: false });
  expect((await request(`/api/projects/${created.data.id}`)).status).toBe(200);
  expect(readFileSync(join(created.data.directory, "project.json"), "utf8")).toBe(metadata);
  expect(existsSync(join(directory, "workspace"))).toBe(false);
  expect((await request("/api/workspace", { root: chosen })).data.root).toBe(chosen);
});
