import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import type { Server } from "node:http";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../src/serverApp";

let apiServer: Server | undefined;
let database: Database | undefined;
let dataDirectory = "";
let baseUrl = "";

function projectFolder(parent: string, folder: string, id: string, name = folder) {
  const directory = join(parent, folder);
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, "project.json"), JSON.stringify({ id, name, createdAt: 1 }), "utf8");
  return directory;
}

async function payload<T>(response: Response) {
  return await response.json() as { code: number; data: T; message: string };
}

beforeEach(async () => {
  dataDirectory = mkdtempSync(join(tmpdir(), "h3-project-directory-api-"));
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
  baseUrl = `http://127.0.0.1:${address.port}`;
});

afterEach(async () => {
  if (apiServer) await new Promise<void>((resolve) => apiServer!.close(() => resolve()));
  database?.close();
  if (dataDirectory) rmSync(dataDirectory, { recursive: true, force: true });
  apiServer = undefined;
  database = undefined;
  dataDirectory = "";
  baseUrl = "";
});

describe("project directory API", () => {
  test("previewing an ordinary folder as a project creates no lock directory", async () => {
    const folder = join(dataDirectory, 'ordinary-folder');
    mkdirSync(folder, { recursive: true });
    const response = await fetch(`${baseUrl}/api/projects/open`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ directory: folder })
    });
    expect(response.status).toBe(409);
    expect(existsSync(join(folder, '.agent'))).toBe(false);
  });

  test("listing projects is read-only and does not scan the default directory", async () => {
    projectFolder(join(dataDirectory, "workspace"), "copied-project", "copied-project");

    const response = await fetch(`${baseUrl}/api/projects`);
    const result = await payload<unknown[]>(response);

    expect(response.status).toBe(200);
    expect(result.data).toEqual([]);
    expect((database!.query("SELECT COUNT(*) AS count FROM projects").get() as { count: number }).count).toBe(0);
  });

  test("batch import confirms only the candidates that were previewed", async () => {
    const parent = join(dataDirectory, "imports");
    mkdirSync(parent, { recursive: true });
    projectFolder(parent, "first", "first-project", "第一个项目");

    const previewResponse = await fetch(`${baseUrl}/api/projects/import-directory`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ directory: parent }),
    });
    const preview = await payload<{ candidates: Array<{ name: string; directory: string }> }>(previewResponse);
    expect(preview.data.candidates).toHaveLength(1);

    projectFolder(parent, "added-after-preview", "second-project", "预览后新增");
    const confirmResponse = await fetch(`${baseUrl}/api/projects/import-directory`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ directory: parent, confirm: true, candidates: preview.data.candidates }),
    });
    const confirmed = await payload<{ importedProjects: number; skippedProjects: number }>(confirmResponse);

    expect(confirmed.data).toEqual({ importedProjects: 1, skippedProjects: 0 });
    const rows = database!.query("SELECT id FROM projects ORDER BY id").all() as Array<{ id: string }>;
    expect(rows.map((row) => row.id)).toEqual(["first-project"]);
  });

  test("opening a normal folder requires confirmation before writing project metadata", async () => {
    const directory = join(dataDirectory, "ordinary-folder");
    mkdirSync(directory, { recursive: true });

    const preview = await fetch(`${baseUrl}/api/projects/open`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ directory }),
    });
    expect(preview.status).toBe(409);
    expect(existsSync(join(directory, "project.json"))).toBe(false);

    const confirmed = await fetch(`${baseUrl}/api/projects/open`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ directory, initialize: true }),
    });
    const result = await payload<{ source: string; directory: string }>(confirmed);
    expect(confirmed.status).toBe(200);
    expect(result.data.source).toBe("imported");
    expect(existsSync(join(directory, "project.json"))).toBe(true);
  });

  test("removing a project never recursively deletes its directory", async () => {
    const directory = projectFolder(dataDirectory, "keep-files", "keep-files");
    writeFileSync(join(directory, "user-note.txt"), "keep me", "utf8");
    database!.query("INSERT INTO projects (id, name, directory, createdAt, updatedAt, source, lastOpenedAt) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run("keep-files", "保留文件", directory, 1, 1, "created", 1);

    const rejected = await fetch(`${baseUrl}/api/projects/keep-files?files=true`, { method: "DELETE" });
    expect(rejected.status).toBe(403);
    expect(existsSync(join(directory, "user-note.txt"))).toBe(true);

    const removed = await fetch(`${baseUrl}/api/projects/keep-files`, { method: "DELETE" });
    expect(removed.status).toBe(200);
    expect(existsSync(join(directory, "user-note.txt"))).toBe(true);
    expect(database!.query("SELECT id FROM projects WHERE id = ?").get("keep-files")).toBeNull();
  });
});
