import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import type { Server } from "node:http";
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../src/serverApp";

let apiServer: Server | undefined;
let database: Database | undefined;
let dataDirectory = "";
let projectDirectory = "";
let baseUrl = "";

const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0]);

beforeEach(async () => {
  dataDirectory = mkdtempSync(join(tmpdir(), "h3-tail-frame-api-"));
  projectDirectory = join(dataDirectory, "project");
  mkdirSync(join(projectDirectory, "production", "tail-frames"), { recursive: true });
  writeFileSync(join(projectDirectory, "production", "tail-frames", "shot-1.png"), png);
  // If an unsafe implementation joined the raw malicious shot ID, this file would be exposed.
  writeFileSync(join(projectDirectory, "production", "outside.png"), new Uint8Array([...png, 99]));
  writeFileSync(join(projectDirectory, "production.json"), JSON.stringify({
    status: "done",
    shots: [
      { id: "shot-1", tailFrameUrl: "/api/projects/project-1/production/shots/shot-1/tail-frame?v=1" },
      { id: "missing-file", tailFrameUrl: "/api/projects/project-1/production/shots/missing-file/tail-frame?v=1" },
      { id: "../../outside", tailFrameUrl: "/api/projects/project-1/production/shots/traversal/tail-frame?v=1" },
    ],
  }), "utf8");

  database = new Database(":memory:");
  database.exec(`
    CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, directory TEXT NOT NULL UNIQUE, createdAt INTEGER NOT NULL, updatedAt INTEGER NOT NULL);
    CREATE TABLE canvases (id TEXT PRIMARY KEY, projectId TEXT NOT NULL, name TEXT NOT NULL, file TEXT NOT NULL, createdAt INTEGER NOT NULL, updatedAt INTEGER NOT NULL);
  `);
  database.query("INSERT INTO projects (id, name, directory, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?)")
    .run("project-1", "尾帧测试", projectDirectory, 1, 1);
  apiServer = createApp(database, { dataDirectory }).listen(0, "127.0.0.1");
  await new Promise<void>((resolve, reject) => {
    apiServer!.once("listening", resolve);
    apiServer!.once("error", reject);
  });
  const address = apiServer.address();
  if (!address || typeof address === "string") throw new Error("API test server failed to bind");
  baseUrl = `http://127.0.0.1:${address.port}`;
});

afterEach(async () => {
  if (apiServer) await new Promise<void>((resolve) => apiServer!.close(() => resolve()));
  database?.close();
  if (dataDirectory) rmSync(dataDirectory, { recursive: true, force: true });
  apiServer = undefined;
  database = undefined;
  dataDirectory = "";
  projectDirectory = "";
  baseUrl = "";
});

describe("production tail-frame API", () => {
  test("serves an existing PNG as an immutable private response", async () => {
    const response = await fetch(`${baseUrl}/api/projects/project-1/production/shots/shot-1/tail-frame`);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("image/png");
    expect(response.headers.get("cache-control")).toBe("private, max-age=31536000, immutable");
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(png);
  });

  test("returns 404 for an unknown project, unknown shot, or missing tail-frame file", async () => {
    const statuses = await Promise.all([
      fetch(`${baseUrl}/api/projects/unknown/production/shots/shot-1/tail-frame`).then((response) => response.status),
      fetch(`${baseUrl}/api/projects/project-1/production/shots/unknown/tail-frame`).then((response) => response.status),
      fetch(`${baseUrl}/api/projects/project-1/production/shots/missing-file/tail-frame`).then((response) => response.status),
    ]);
    expect(statuses).toEqual([404, 404, 404]);
  });

  test("does not resolve a path-traversal shot ID outside the tail-frame directory", async () => {
    const shotId = encodeURIComponent("../../outside");
    const response = await fetch(`${baseUrl}/api/projects/project-1/production/shots/${shotId}/tail-frame`);
    expect(response.status).toBe(404);
    expect(response.headers.get("content-type")).not.toContain("image/png");
  });

  test("uses generated canvas media as a project-card cover when no final film exists", async () => {
    const imageProject = join(dataDirectory, "image-project");
    const canvasFile = join(imageProject, "canvas.json");
    mkdirSync(imageProject, { recursive: true });
    writeFileSync(canvasFile, JSON.stringify({ nodes: [{ type: "imageGeneration", data: { url: "/api/projects/image-project/assets?path=cover.png" } }] }), "utf8");
    database!.query("INSERT INTO projects (id, name, directory, createdAt, updatedAt, source, lastOpenedAt) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run("image-project", "图片项目", imageProject, 2, 2, "created", 2);
    database!.query("INSERT INTO canvases (id, projectId, name, file, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?)")
      .run("image-canvas", "image-project", "画布", canvasFile, 2, 2);
    const response = await fetch(baseUrl + "/api/projects");
    const payload = await response.json() as { data: Array<{ id: string; media?: { kind: string; url: string; canvasId: string } }> };
    expect(payload.data.find(item => item.id === "image-project")?.media).toEqual({
      kind: "image", url: "/api/projects/image-project/assets?path=cover.png", canvasId: "image-canvas",
    });
  });

  test("returns a playable film only while its output exists and reuses a cached original-size poster", async () => {
    const output = join(projectDirectory, "production", "final.mp4");
    writeFileSync(output, new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112]));
    writeFileSync(join(projectDirectory, "production", "poster.png"), png);
    writeFileSync(join(projectDirectory, "production", "media.json"), JSON.stringify({ sourceMtime: statSync(output).mtimeMs, width: 576, height: 1024, duration: 12.4 }));
    writeFileSync(join(projectDirectory, "production.json"), JSON.stringify({
      canvasId: "film-canvas", status: "done", shots: [], merge: { status: "done", output: "/api/projects/project-1/production/output" },
    }));
    const list = await fetch(baseUrl + "/api/projects").then(response => response.json()) as { data: Array<{ media?: Record<string, unknown> }> };
    expect(list.data[0]?.media).toMatchObject({ kind: "video", isFinal: true, canvasId: "film-canvas", ratio: "9:16", duration: 12.4 });
    const poster = await fetch(baseUrl + "/api/projects/project-1/production/poster");
    expect(poster.status).toBe(200);
    expect(new Uint8Array(await poster.arrayBuffer())).toEqual(png);
    rmSync(output);
    const missing = await fetch(baseUrl + "/api/projects").then(response => response.json()) as { data: Array<{ media?: unknown }> };
    expect(missing.data[0]?.media).toBeUndefined();
    expect((await fetch(baseUrl + "/api/projects/project-1/production/poster")).status).toBe(404);
  });
});
