import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { startServer, type ServerRuntime } from '../src/runtime';
import {fixtureCanvasCommand} from './fixtures/canvasCommand';

let directory: string, runtime: ServerRuntime;
beforeEach(async () => { directory = mkdtempSync(join(tmpdir(), 'h3-canvas-entry-')); runtime = await startServer({ dataDirectory: directory }); });
afterEach(async () => {
  await runtime.close();
  if (dirname(directory) !== resolve(tmpdir())) throw Error('Unexpected test directory');
  rmSync(directory, { recursive: true, force: true });
});
async function api(path: string, body?: unknown, method = 'POST') {
  body = await fixtureCanvasCommand(runtime.url, path, body, method);
  const response = await fetch(runtime.url + path, body === undefined ? undefined : { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { status: response.status, ...await response.json() };
}
const input = () => ({ requestId: crypto.randomUUID(), name: '未命名画布', directory });

test('creates an empty editable canvas without models and deduplicates concurrent clicks', async () => {
  expect((await api('/api/settings/models')).data).toHaveLength(0);
  const request = input();
  const [first, duplicate] = await Promise.all([api('/api/canvas-projects', request), api('/api/canvas-projects', request)]);
  expect(first.status).toBe(201); expect(duplicate.status).toBe(200);
  expect(first.data.id).toBe(duplicate.data.id); expect(first.data.firstCanvas).toEqual(duplicate.data.firstCanvas);
  expect((await api('/api/projects')).data).toHaveLength(1);
  const canvasPath = '/api/canvases/' + first.data.firstCanvas.id;
  const canvas = (await api(canvasPath)).data;
  expect(canvas.nodes).toEqual([]); expect(canvas.edges).toEqual([]);
  canvas.nodes.push({ id: 'text', type: 'text', position: { x: 0, y: 0 }, data: { label: '文本', text: '保留我的编辑' } });
  expect((await api(canvasPath, canvas, 'PUT')).status).toBe(200);
  await api('/api/canvas-projects', request);
  expect((await api(canvasPath)).data.nodes[0].data.text).toBe('保留我的编辑');
  expect(runtime.database.query('SELECT COUNT(*) AS count FROM model_jobs').get()).toEqual({ count: 0 });
});

test('recovers the same project and pending desktop entry after application restart', async () => {
  const request = input();
  const state = { version: 1, mode: 'canvas', creation: request };
  expect((await api('/api/ui-state/h3-studio-entry-v1', { value: state }, 'PUT')).status).toBe(200);
  const created = (await api('/api/canvas-projects', request)).data;
  await runtime.close(); runtime = await startServer({ dataDirectory: directory });
  expect((await api('/api/ui-state')).data['h3-studio-entry-v1']).toEqual(state);
  expect((await api('/api/canvas-projects', request)).data.id).toBe(created.id);
  expect((await api('/api/projects')).data).toHaveLength(1);
  const changed = await api('/api/canvas-projects', { ...request, name: '另一份创作' });
  expect(changed.status).toBe(409); expect(changed.errorCode).toBe('IDEMPOTENCY_CONFLICT');
});

test('invalid directories and requests create no projects; a new deliberate click creates a separate project', async () => {
  const before = readdirSync(directory);
  expect((await api('/api/canvas-projects', { ...input(), directory: join(directory, 'missing') })).status).toBe(404);
  expect((await api('/api/canvas-projects', { ...input(), directory: '' })).status).toBe(400);
  expect((await api('/api/canvas-projects', { ...input(), autoGenerate: true })).status).toBe(400);
  expect((await api('/api/projects')).data).toHaveLength(0);
  expect(readdirSync(directory)).toEqual(before);
  const first = (await api('/api/canvas-projects', input())).data;
  const second = (await api('/api/canvas-projects', input())).data;
  expect(first.id).not.toBe(second.id); expect(first.directory).not.toBe(second.directory);
});

test('removing a created project does not silently recreate it when an old operation is retried', async () => {
  const request = input();
  const created = (await api('/api/canvas-projects', request)).data;
  await api('/api/projects/' + created.id, {}, 'DELETE');
  const retry = await api('/api/canvas-projects', request);
  expect(retry.status).toBe(404); expect(retry.errorCode).toBe('PROJECT_NOT_FOUND');
  expect((await api('/api/projects')).data).toHaveLength(0);
});
