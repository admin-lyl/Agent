import {fixtureCanvasCommand} from './fixtures/canvasCommand';
import { afterEach, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generationTasksFixture } from './fixtures/generationTasks';
import { syncControlledVideos } from '@h3-video/shared/generationTaskControls';
import { isCurrentGenerationTask } from '@h3-video/shared/generationTasks';
import {canvasContentHash} from '../src/modules/canvas/canvasStore';

const cleanup: Array<() => void | Promise<void>> = [];
afterEach(async () => { for (const action of cleanup.splice(0).reverse()) await action(); });
async function setup() {
  const directory = mkdtempSync(join(tmpdir(), 'h3-task-controls-'));
  cleanup.push(() => rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const f = await generationTasksFixture(directory); cleanup.push(() => f.close()); f.controls.allowRework = true;
  const file = join(f.project.directory, 'canvases/fixture-canvas.json');
  async function api(path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST') {body=await fixtureCanvasCommand(f.runtime.url,path,body,method);
    const response = await fetch(f.runtime.url + path, { method, headers: { 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: response.status, ...await response.json() };
  }
  const act = (action: string, id = f.job.id) => api(`/api/generation-tasks/${encodeURIComponent(id)}/control`, { action });
  const tasks = async () => (await api('/api/generation-tasks')).data.tasks as any[];
  async function waitJob(id: string, status: string) {
    for (let i = 0; i < 150; i++) { const result = (await api(`/api/model/jobs/${id}`)).data; if (result.status === status) return result; await Bun.sleep(20); }
    throw Error('job state: ' + JSON.stringify(f.store.findJob(id)));
  }
  async function waitTask(check: (tasks: any[]) => boolean) {
    for (let i = 0; i < 150; i++) { const result = await tasks(); if (check(result)) return result; await Bun.sleep(30); }
    throw Error('task state: ' + JSON.stringify(await tasks()));
  }
  return { f, file, api, act, tasks, waitJob, waitTask };
}

test('stop preserves a current card; continue deduplicates, uses frozen inputs and persists the resulting canvas version', async () => {
  const t = await setup(), { f } = t;
  const doc = JSON.parse(readFileSync(t.file, 'utf8'));
  doc.nodes[0].data.prompt = 'current edits must not be used'; doc.nodes[0].data.params = { duration: 5 };
  doc.nodes.push({ id: 'unrelated', type: 'videoGeneration', position: {x: 300, y: 0}, data: { url: 'other.mp4', referenceImageUrl: 'locked.png' } });
  writeFileSync(t.file, JSON.stringify(doc));
  f.controls.cancelDelay = 120;
  const a = t.act('stop'), b = t.act('stop');
  await t.waitTask(items => items[0]?.status === 'stopping');
  expect((await a).status).toBe(202); expect((await b).status).toBe(202);
  expect(f.controls.cancellations).toEqual(['fixture-video']);
  const stopped = (await t.tasks())[0]; expect(stopped).toMatchObject({ status: 'paused', canContinue: true }); expect(isCurrentGenerationTask(stopped)).toBe(true);
  const [one, two] = await Promise.all([t.act('continue'), t.act('continue')]);
  const next = one.data.nextTaskId; expect(next).toBe(two.data.nextTaskId); expect(next).not.toBe(f.job.id);
  await t.waitJob(next, 'running'); expect(f.controls.submissions).toBe(1);
  expect(f.store.findJob(next)?.inputSnapshot).toMatchObject({ prompt: f.job.inputSnapshot.prompt, params: { duration: 15 } });
  expect((await t.act('continue')).data.nextTaskId).toBe(next); expect(f.controls.submissions).toBe(1);
  expect((await t.tasks()).find(item => item.id === f.job.id).canContinue).toBe(false);
  expect((await t.tasks()).find(item => item.id === next).progress.step).toBeUndefined();
  const staleResponse = await fetch(f.runtime.url + '/api/canvases/fixture-canvas', {headers: {'X-Canvas-Commands': '1'}});
  const staleDocument = (await staleResponse.json()).data;
  expect(canvasContentHash(staleDocument)).toBe(staleDocument.meta.writeCommit.contentHash);
  f.controls.reworkState = 'done'; await t.waitJob(next, 'succeeded');
  const saved = JSON.parse(readFileSync(t.file, 'utf8'));
  expect(saved.nodes[0].data).toMatchObject({ jobId: next, status: 'done', selectedVideoVersionId: next, prompt: 'current edits must not be used' });
  expect(saved.nodes[0].data.videoVersions).toHaveLength(1); expect(saved.nodes[1]).toEqual(doc.nodes[1]);
  staleDocument.nodes[0].data.prompt = 'continued job with concurrent manual edit';
  const staleSave = await fetch(f.runtime.url + '/api/canvases/fixture-canvas', {method: 'PUT', headers: {'Content-Type': 'application/json', 'X-Canvas-Reconcile': '1'},
    body: JSON.stringify({...staleDocument, commandId: crypto.randomUUID(), expectedDocumentRevision: staleDocument.meta.writeCommit.documentRevision})});
  expect(staleSave.status).toBe(200);
  expect((await t.api('/api/canvases/fixture-canvas')).data.nodes[0].data.selectedVideoVersionId).toBe(next);
  expect((await t.api('/api/canvases/fixture-canvas')).data.nodes[0].data.prompt).toBe('continued job with concurrent manual edit');
  const controlled = (await t.api('/api/canvases/fixture-canvas/task-controls')).data;
  syncControlledVideos(doc.nodes, controlled); syncControlledVideos(doc.nodes, controlled);
  expect(doc.nodes[0].data.videoVersions).toHaveLength(1); expect(doc.nodes[0].data.jobId).toBe(next);
}, 30_000);

test('closing persists across server restart without deleting records or hiding a new task', async () => {
  const t = await setup(), { f } = t;
  expect((await t.act('close')).status).toBe(202);
  expect(f.store.findJob(f.job.id)?.status).toBe('cancelled');
  expect(JSON.parse((f.runtime.database.query('SELECT data FROM generation_task_controls WHERE id=?').get(f.job.id) as { data: string }).data).closedAt).toBeGreaterThan(0);
  await f.restart(); expect(await t.tasks()).toHaveLength(0); expect(f.controls.submissions).toBe(0);
  const created = f.store.createJob({ clientRequestId: 'another-user-task', providerId: 'fixture-h3', modelId: 'fixture-model', nodeId: 'fixture-node', data: { projectId: f.project.id, canvasId: 'fixture-canvas', nodeId: 'fixture-node', taskType: 'video', inputSnapshot: f.job.inputSnapshot } });
  f.store.updateJob(created.id, 'failed');
  expect((await t.tasks()).map(item => item.id)).toEqual([created.id]);
}, 30_000);

test('failed or unconfirmed cancellation retains the card; explicit detachment is required to close it', async () => {
  const t = await setup(), { f } = t;
  f.controls.cancelConfirmed = false;
  const denied = await t.act('close'); expect(denied.status).toBe(409); expect(denied.errorCode).toBe('CANCEL_UNCONFIRMED');
  expect((await t.tasks())[0]).toMatchObject({ closed: false, canContinue: false, canStop: true, closeRequested: false });
  expect(f.store.findJob(f.job.id)?.status).not.toBe('detached');
  expect((await t.act('continue')).status).toBe(409);
  expect((await t.act('detach-close')).status).toBe(202);
  expect(await t.tasks()).toHaveLength(0); expect(f.store.findJob(f.job.id)?.status).toBe('detached'); expect(f.controls.submissions).toBe(0);
}, 30_000);

test('a video completing during cancellation wins the race and its output is preserved', async () => {
  const t = await setup(), { f } = t;
  f.controls.cancelDelay = 180;
  const stopping = t.act('stop');
  for (let i = 0; i < 100 && !f.controls.cancellations.length; i++) await Bun.sleep(10);
  f.controls.done = true;
  expect((await stopping).status).toBe(202);
  const task = (await t.tasks())[0]; expect(task.status).toBe('succeeded'); expect(task.outputUrl).toBeTruthy(); expect(task.canContinue).toBe(false);
  expect((await fetch(f.runtime.url + task.outputUrl)).status).toBe(200);
  await t.act('close'); expect(await t.tasks()).toHaveLength(0); expect(f.store.findJob(f.job.id)?.assets[0].url).toBe(task.outputUrl);
}, 30_000);

test('unknown provider submissions cannot restart or silently cancel', async () => {
  const t = await setup(), { f } = t;
  f.store.updateJob(f.job.id, 'submission_unknown');
  expect((await t.tasks())[0]).toMatchObject({ stopMode: 'detach', status: 'checking', canContinue: false });
  expect((await t.act('continue')).status).toBe(409); expect((await t.act('close')).status).toBe(409);
  expect((await t.tasks())[0].closed).toBe(false);
  await t.act('detach-close'); expect(await t.tasks()).toHaveLength(0); expect(f.controls.submissions).toBe(0);
}, 30_000);

test('closing a project cancels only its managed job, retains finished shots and survives restart', async () => {
  const t = await setup(), { f } = t;
  const state = { projectId: f.project.id, canvasId: 'fixture-canvas', title: 'project', status: 'queued', createdAt: 1, updatedAt: 1, progress: 40, stage: 'waiting',
    shots: [{ id: 'done', number: 1, title: 'done', status: 'done', url: 'kept.mp4', input: { prompt: 'done' } },
      { id: 'pending', nodeId: 'fixture-node', number: 2, title: 'pending', status: 'running', jobId: f.job.id, promptId: 'fixture-video', input: { prompt: 'mock only' } }], merge: { status: 'pending' } };
  const stateFile = join(f.project.directory, 'production.json'); writeFileSync(stateFile, JSON.stringify(state));
  const id = `production:${f.project.id}:1`;
  await t.act('close', id); await t.waitTask(items => !items.some(item => item.id === id));
  const stopped = JSON.parse(readFileSync(stateFile, 'utf8'));
  expect(stopped.status).toBe('paused'); expect(stopped.shots[0]).toEqual(state.shots[0]);
  expect(stopped.shots[1].previousJobIds).toEqual([f.job.id]); expect(f.controls.cancellations).toEqual(['fixture-video']);
  expect(await t.tasks()).toHaveLength(0);
  await f.restart(); expect(await t.tasks()).toHaveLength(0); expect(f.controls.submissions).toBe(0);
}, 30_000);

test('continue after a restart recovers the same accepted attempt rather than submitting twice', async () => {
  const t = await setup(), { f } = t;
  await t.act('stop'); const next = (await t.act('continue')).data.nextTaskId;
  await t.waitJob(next, 'running'); f.controls.reworkState = 'done'; await t.waitJob(next, 'succeeded');
  await f.restart(); expect((await t.act('continue')).data.nextTaskId).toBe(next); expect(f.controls.submissions).toBe(1);
}, 30_000);

test('a project whose cancellation is uncertain stays visible until explicitly detached', async () => {
  const t = await setup(), { f } = t;
  const state = { projectId: f.project.id, canvasId: 'fixture-canvas', title: 'project', status: 'queued', createdAt: 2, updatedAt: 2, progress: 0, stage: 'waiting',
    shots: [{ id: 'pending', nodeId: 'fixture-node', number: 1, title: 'pending', status: 'running', jobId: f.job.id, promptId: 'fixture-video', input: { prompt: 'mock' } }], merge: { status: 'pending' } };
  writeFileSync(join(f.project.directory, 'production.json'), JSON.stringify(state));
  f.controls.cancelConfirmed = false;
  const id = `production:${f.project.id}:2`;
  await t.act('close', id);
  const tasks = await t.waitTask(items => items.some(item => item.status === 'stopping' && item.error));
  expect(tasks[0]).toMatchObject({ closed: false, canContinue: false, closeRequested: false });
  expect((await t.act('continue', id)).status).toBe(409);
  await t.act('detach-close', id); await t.waitTask(items => !items.length);
  expect(f.store.findJob(f.job.id)?.status).toBe('detached'); expect(f.controls.submissions).toBe(0);
}, 30_000);

test('a real in-flight provider submission rejects premature close and continue', async () => {
  const t = await setup(), { f } = t; await t.act('stop');
  f.controls.submitDelay = 400;
  const submission = t.api('/api/model/jobs', { ...f.job.inputSnapshot, clientRequestId: 'delayed-control-test' });
  let row: { id: string } | null = null;
  for (let i = 0; i < 100 && !row; i++) { row = f.runtime.database.query('SELECT id FROM model_jobs WHERE clientRequestId=?').get('delayed-control-test') as { id: string } | null; if (!row) await Bun.sleep(5); }
  expect(row).toBeTruthy();
  expect((await t.tasks()).find(item => item.id === row!.id)).toMatchObject({ status: 'submitting', canClose: false, canContinue: false });
  expect((await t.act('close', row!.id)).status).toBe(409); expect((await t.act('continue', row!.id)).status).toBe(409);
  expect((await submission).status).toBe(202); expect(f.controls.submissions).toBe(1); expect(f.controls.cancellations).toHaveLength(1);
}, 30_000);

test('continuation refuses a changed provider instead of silently sending the original task elsewhere', async () => {
  const t = await setup(), { f } = t; await t.act('stop');
  const provider = f.store.provider('fixture-h3');
  f.store.saveProvider({ ...provider, models: undefined, baseUrl: provider.baseUrl + '/changed' }, 'fixture-h3');
  const result = await t.act('continue');
  expect(result.status).toBe(409); expect(result.errorCode).toBe('TASK_MODEL_CHANGED'); expect(f.controls.submissions).toBe(0);
}, 30_000);

test('a historical project shot cannot be restarted as an independent video after its production record changes', async () => {
  const t = await setup(), { f } = t;
  f.runtime.database.query('UPDATE model_jobs SET clientRequestId=? WHERE id=?').run('production-historical-shot', f.job.id);
  f.store.updateJob(f.job.id, 'cancelled');
  expect((await t.tasks())[0]).toMatchObject({ canContinue: false, canRetry: false });
  expect((await t.act('continue')).status).toBe(409); expect(f.controls.submissions).toBe(0);
}, 30_000);

test('closing an old completed task never changes the current selected take or appends a duplicate', async () => {
  const t = await setup(), { f } = t;
  const oldUrl = `/api/projects/${f.project.id}/assets?path=assets/old.mp4`;
  f.store.updateJob(f.job.id, 'succeeded', { assets: [{ kind: 'video', url: oldUrl }] });
  const doc = JSON.parse(readFileSync(t.file, 'utf8'));
  Object.assign(doc.nodes[0].data, { url: 'newer.mp4', status: 'done', selectedVideoVersionId: 'v2', videoVersions: [{ id: 'v1', url: oldUrl }, { id: 'v2', url: 'newer.mp4' }] });
  writeFileSync(t.file, JSON.stringify(doc));
  await t.act('close'); expect(await t.tasks()).toHaveLength(0);
  expect(JSON.parse(readFileSync(t.file, 'utf8'))).toEqual(doc);
  expect(f.store.findJob(f.job.id)?.taskControlled).toBeUndefined();
}, 30_000);
