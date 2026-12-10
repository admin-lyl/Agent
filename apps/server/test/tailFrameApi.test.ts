import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import type { Server } from "node:http";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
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
});
