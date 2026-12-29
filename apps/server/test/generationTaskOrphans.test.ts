import {fixtureCanvasCommand} from './fixtures/canvasCommand';
import { afterEach, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { generationTasksFixture } from './fixtures/generationTasks';
import { activeGenerationStatuses, isCurrentGenerationTask } from '@h3-video/shared/generationTasks';

const cleanup: Array<() => void | Promise<void>> = [];
afterEach(async () => { for (const action of cleanup.splice(0).reverse()) await action(); });
async function setup() {
  const directory = mkdtempSync(join(tmpdir(), 'h3-orphan-tasks-'));
  cleanup.push(() => {
    if (!resolve(directory).startsWith(join(tmpdir(), 'h3-orphan-tasks-'))) throw Error('Unexpected fixture directory');
    rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  const f = await generationTasksFixture(directory); cleanup.push(() => f.close());
  const file = join(f.project.directory, 'canvases/fixture-canvas.json');
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), toonflowCanvas: true }));
  const original = readFileSync(file, 'utf8');
  async function api(path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST') {body=await fixtureCanvasCommand(f.runtime.url,path,body,method);
    const response = await fetch(f.runtime.url + path, { method, headers: { 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { http: response.status, ...await response.json() };
  }
  const tasks = async () => (await api('/api/generation-tasks')).data.tasks as any[];
  const act = (action: string) => api(`/api/generation-tasks/${f.job.id}/control`, { action });
  const removeRegistration = () => {
    // Reproduce legacy rows; the public removal API now rejects this state.
    f.runtime.database.query('DELETE FROM canvases WHERE projectId=?').run(f.project.id);
    f.runtime.database.query('DELETE FROM projects WHERE id=?').run(f.project.id);
  };
  return { f, file, original, api, tasks, act, removeRegistration };
}

test('missing-project pending output stops downloads and polling, remains actionable across restart, and closes without a provider', async () => {
  const t = await setup(), { f } = t;
  t.removeRegistration();
  const files = [{ filename: 'fixture.mp4', type: 'output' }];
  f.store.updateJob(f.job.id, 'output_pending', { remoteFiles: files, error: '任务所属项目不存在', errorCode: 'PROJECT_NOT_FOUND' });
  const before = f.store.findJob(f.job.id);
  // Simulate restarting after an external process exit. Ordinary shutdown keeps
  // its remote-job warning until the user explicitly stops/detaches this job.
  expect(f.runtime.app.locals.hasActiveTasks()).toBe(true);
  f.runtime.app.locals.beginShutdown = () => true;
  await f.restart();
  const task = (await t.tasks())[0];
  expect(task).toMatchObject({ status: 'blocked', projectMissing: true, canOpenCanvas: false, canContinue: false, canRetry: false, canStop: true, canClose: true, stopMode: 'detach' });
  expect(isCurrentGenerationTask(task)).toBe(true); expect(activeGenerationStatuses.has(task.status)).toBe(false);
  const queries = f.controls.statusQueries, downloads = f.controls.downloads;
  for (let i = 0; i < 3; i++) await t.api(`/api/model/jobs/${f.job.id}`);
  await Bun.sleep(3300); // Covers the independent background monitor too.
  expect(f.controls.statusQueries).toBe(queries); expect(f.controls.downloads).toBe(downloads); expect(f.socketCount()).toBe(0);
  expect(f.store.findJob(f.job.id)?.updatedAt).toBe(before?.updatedAt);
  f.runtime.database.query('DELETE FROM model_models WHERE id=?').run('fixture-model');
  expect((await t.act('detach-close')).http).toBe(202); expect(await t.tasks()).toHaveLength(0);
  expect(f.store.findJob(f.job.id)).toMatchObject({ status: 'detached', remoteFiles: files, remoteJobId: 'fixture-video' });
  await f.restart(); expect(await t.tasks()).toHaveLength(0);
  expect(readFileSync(t.file, 'utf8')).toBe(t.original); expect(f.controls.submissions).toBe(0);
}, 30_000);

test('missing-project checking task can be stopped and closed using its remote ID', async () => {
  const t = await setup(), { f } = t;
  t.removeRegistration(); f.store.updateJob(f.job.id, 'checking');
  expect((await t.act('continue')).http).toBe(404);
  expect((await t.act('stop')).http).toBe(202);
  expect(f.controls.cancellations).toEqual(['fixture-video']);
  expect((await t.tasks())[0]).toMatchObject({ status: 'cancelled', canContinue: false, canOpenCanvas: false });
  expect((await t.act('close')).http).toBe(202); expect(await t.tasks()).toHaveLength(0);
  expect(f.controls.submissions).toBe(0); expect(readFileSync(t.file, 'utf8')).toBe(t.original);
}, 30_000);

test('remote completion after removal is not labelled cancelled; explicit detachment remains available', async () => {
  const t = await setup(), { f } = t;
  t.removeRegistration(); f.controls.done = true;
  const result = await t.act('close');
  expect(result.http).toBe(409); expect(result.errorCode).toBe('OUTPUT_PROJECT_MISSING');
  expect((await t.tasks())[0]).toMatchObject({ status: 'blocked', canClose: true, canStop: true });
  expect(f.store.findJob(f.job.id)?.status).toBe('running'); expect(f.controls.downloads).toBe(0);
  expect((await t.act('detach-close')).http).toBe(202); expect(await t.tasks()).toHaveLength(0);
}, 30_000);

test('reopening the original project recovers its cached output without generating again', async () => {
  const t = await setup(), { f } = t;
  t.removeRegistration();
  f.store.updateJob(f.job.id, 'output_pending', { remoteFiles: [{ filename: 'fixture.mp4', type: 'output' }], error: '任务所属项目不存在', errorCode: 'PROJECT_NOT_FOUND' });
  expect((await t.tasks())[0].status).toBe('blocked');
  const opened = await t.api('/api/projects/open', { directory: f.project.directory });
  expect(opened.http).toBe(200); expect(opened.data.id).toBe(f.project.id);
  expect((await t.tasks())[0].canOpenCanvas).toBe(true);
  const job = (await t.api(`/api/model/jobs/${f.job.id}`)).data;
  expect(job.status).toBe('succeeded'); expect(job.error).toBeUndefined(); expect(job.errorCode).toBeUndefined();
  expect(job.assets).toHaveLength(1); expect(f.controls.downloads).toBe(1); expect(f.controls.submissions).toBe(0);
  expect((await fetch(f.runtime.url + job.assets[0].url)).status).toBe(200);
}, 30_000);

test('project removal rejects every unfinished media state but preserves files and completed jobs when allowed', async () => {
  const t = await setup(), { f } = t;
  f.controls.offline = true;
  for (const status of ['submitting', 'submission_unknown', 'queued', 'running', 'checking', 'materializing', 'output_pending']) {
    f.store.updateJob(f.job.id, status);
    const result = await t.api(`/api/projects/${f.project.id}`, undefined, 'DELETE');
    expect(result.http).toBe(409); expect(result.errorCode).toBe('PROJECT_TASKS_ACTIVE');
  }
  f.store.updateJob(f.job.id, 'running', { taskType: 'image' });
  expect((await t.api(`/api/projects/${f.project.id}`, undefined, 'DELETE')).http).toBe(409);
  f.store.updateJob(f.job.id, 'succeeded', { taskType: 'video', assets: [{ kind: 'video', url: 'preserved.mp4' }] });
  expect((await t.api(`/api/projects/${f.project.id}`, undefined, 'DELETE')).http).toBe(200);
  expect(existsSync(t.file)).toBe(true); expect(readFileSync(t.file, 'utf8')).toBe(t.original);
  expect((await t.tasks())[0]).toMatchObject({ status: 'succeeded', projectMissing: true, canOpenCanvas: false, canClose: true });
  expect((await t.act('close')).http).toBe(202);
  expect(f.store.findJob(f.job.id)?.assets).toEqual([{ kind: 'video', url: 'preserved.mp4' }]);
}, 30_000);

test('canvas deletion rejects an unfinished job and missing canvas cannot advertise continuation', async () => {
  const t = await setup(), { f } = t;
  expect((await t.api(`/api/projects/${f.project.id}/canvases`, { name: '第二张画布' })).http).toBe(201);
  expect((await t.api('/api/canvases/fixture-canvas', undefined, 'DELETE')).errorCode).toBe('CANVAS_TASKS_ACTIVE');
  f.store.updateJob(f.job.id, 'cancelled');
  f.runtime.database.query('DELETE FROM canvases WHERE id=?').run('fixture-canvas');
  expect((await t.tasks())[0]).toMatchObject({ canOpenCanvas: false, canContinue: false, canClose: true });
  expect((await t.act('continue')).http).toBe(404); expect(f.controls.submissions).toBe(0);
  expect((await t.act('close')).http).toBe(202);
}, 30_000);
