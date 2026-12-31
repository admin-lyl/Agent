import { afterEach, expect, test } from "bun:test";
import express from "express";
import type { Server } from "node:http";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { installDirectoryPicker, type chooseSystemDirectory } from "../src/infrastructure/directoryPicker";

let server: Server | undefined;
let directory = "";
afterEach(async () => {
  if (server) await new Promise<void>(done => server!.close(() => done()));
  if (directory && dirname(directory) === resolve(tmpdir())) rmSync(directory, { recursive: true, force: true });
  server = undefined; directory = "";
});

async function fixture(choose: typeof chooseSystemDirectory, supported = true) {
  directory = mkdtempSync(join(tmpdir(), "h3-picker-test-"));
  const app = express();
  installDirectoryPicker(app, { defaultPath: () => directory, choose, supported });
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>(done => server!.once("listening", done));
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  return (query = "", headers: Record<string, string> = {}) => fetch(`${origin}/api/workspace/directory-picker${query}`, {
    method: "POST", headers: { Origin: origin, ...headers },
  });
}

test("native selection preserves Unicode paths and titles, missing starting folders use the workspace", async () => {
  const calls: string[][] = [];
  const request = await fixture(async (path, title) => { calls.push([path, title]); return path; });
  const chosen = join(directory, "中文 项目 ' $文件"); mkdirSync(chosen);
  const response = await request("?" + new URLSearchParams({ path: chosen, title: "打开已有项目" }));
  expect(await response.json()).toEqual({ available: true, path: chosen });
  expect(calls).toEqual([[chosen, "打开已有项目"]]);
  expect((await (await request("?path=missing")).json()).path).toBe(directory);
});

test("cancel returns no selection; failure releases the picker so it can be retried", async () => {
  let fail = false;
  const request = await fixture(async () => { if (fail) throw Error("fixture failure"); return null; });
  expect(await (await request()).json()).toEqual({ available: true, path: null });
  fail = true;
  expect((await request()).status).toBe(500);
  fail = false;
  expect((await request()).status).toBe(200);
});

test("only one native dialog can be open at a time", async () => {
  let finish!: (value: string | null) => void;
  let opened!: () => void;
  const opening = new Promise<void>(resolve => { opened = resolve; });
  const request = await fixture(() => new Promise(resolve => { finish = resolve; opened(); }));
  const first = request();
  await opening;
  try { expect((await request()).status).toBe(409); }
  finally { finish(null); }
  expect((await first).status).toBe(200);
});

test("unsupported hosts and untrusted requests never launch a dialog", async () => {
  let calls = 0;
  const request = await fixture(async () => { calls++; return null; }, false);
  expect(await (await request()).json()).toEqual({ available: false });
  for (const headers of [
    { Origin: "https://example.com" }, { Host: "remote.example" },
    { "Sec-Fetch-Site": "cross-site" }, { "X-Forwarded-For": "192.168.1.20" },
    { Forwarded: "for=192.168.1.20" },
  ]) expect((await request("", headers)).status).toBe(403);
  expect(calls).toBe(0);
});
