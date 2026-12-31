import {fixtureCanvasCommand} from './fixtures/canvasCommand';
import { afterEach, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generationTasksFixture } from './fixtures/generationTasks';
import { createVideoReworks } from '../src/modules/media/videoReworks';
import { createVideoReviews } from '../src/modules/media/videoReviews';
import { createModelMedia } from '../src/modules/models/modelMedia';
import { syncVideoReworks } from '../../web/src/pages/canvas/videoReworkSync';
import type { VideoFrames } from '@h3-video/shared/videoFrames';
import {canvasContentHash} from '../src/modules/canvas/canvasStore';

const cleanup: Array<() => void | Promise<void>> = [];
afterEach(async () => { for (const action of cleanup.splice(0).reverse()) await action(); });
async function fixture(legacy = false) {
  const directory = mkdtempSync(join(tmpdir(), 'h3-reworks-'));
  cleanup.push(() => rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const f = await generationTasksFixture(directory); cleanup.push(() => f.close());
  f.controls.allowRework = true;
  const source = `/api/projects/${f.project.id}/assets?path=assets%2Ffixture-canvas%2Ffixture-node%2Foriginal.mp4`;
  f.store.updateJob(f.job.id, 'succeeded', { assets: [{ kind: 'video', url: source }] });
  const canvasFile = join(f.project.directory, 'canvases', 'fixture-canvas.json');
  const doc = JSON.parse(readFileSync(canvasFile, 'utf8'));
  const data = doc.nodes[0].data;
  Object.assign(data, { url: source, status: 'done', prompt: '不能用于重做的当前编辑内容', params: { duration: 5, ratio: '9:16' }, referenceImageUrl: 'must-not-use.png',
    tailFrameUrl: 'original-tail.png', selectedVideoVersionId: legacy ? undefined : 'v1', videoVersions: legacy ? undefined : [{ id: 'v1', url: source.replace(/%2F/g, '/'), createdAt: 50, model: 'fixture-model', prompt: 'fallback', params: { duration: 5 }, source: 'single' }] });
  doc.nodes.push({ id: 'next', type: 'videoGeneration', position: {x: 300, y: 0}, data: { url: 'next.mp4', referenceImageUrl: 'next-locked.png' } }, { id: 'final', type: 'videoMerge', position: {x: 600, y: 0}, data: { url: 'film.mp4', status: 'done' } });
  writeFileSync(canvasFile, JSON.stringify(doc));
  const frames: VideoFrames = { id: 'original-frames', projectId: f.project.id, sourceUrl: source, status: 'ready', completed: 1, total: 1, updatedAt: 1, duration: 15, frames: [{ index: 16, timestamp: 1.6, url: 'frame.jpg' }] };
  f.runtime.database.query('INSERT INTO video_frame_jobs VALUES(?,?,?,?)').run(frames.id, frames.projectId, frames.status, JSON.stringify(frames));
  const base = `/api/projects/${f.project.id}/video-frames/${frames.id}`;
  async function api(path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST') {body=await fixtureCanvasCommand(f.runtime.url,path,body,method);
    const response = await fetch(f.runtime.url + path, { method, headers: { 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: response.status, ...(await response.json()) };
  }
  await api(base + '/review', { expectedRevision: 0, issues: [{ frameIndex: 16, categories: ['anatomy'], note: '修正右手' }], instructions: '保持背景，动作放慢' }, 'PUT');
  const context = { canvasId: 'fixture-canvas', nodeId: 'fixture-node', expectedRevision: 1 };
  const preview = () => api(base + '/rework-preview', context);
  const submit = (fingerprint: string, id = crypto.randomUUID()) => api(base + '/reworks', { ...context, fingerprint, id });
  async function settle(jobId: string, expected: string) {
    for (let i = 0; i < 100; i++) {
      const job = (await api(`/api/model/jobs/${jobId}`)).data;
      if (job.status === expected) return job;
      await Bun.sleep(30);
    }
    throw Error(`job did not become ${expected}: ${JSON.stringify(f.store.findJob(jobId))}`);
  }
  return { ...f, directory, canvasFile, doc, data, frames, source, base, api, context, preview, submit, settle };
}

test('review rework submits both frames from the original job and retains them in version metadata', async () => {
  const f = await fixture();
  f.store.addModel(f.job.providerId, { displayName: 'Cloud frames', modelKey: 'MiniMaxAI/MiniMax-H3', enabled: true, routes: [{ taskType: 'video', adapterType: 'siliconflow-video', enabled: true, params: {} }] }, 'review-frames');
  f.store.updateJob(f.job.id, 'succeeded', { modelId: 'review-frames', inputSnapshot: { prompt: 'original motion', params: { duration: 5 }, firstFrame: { url: '/original-first.png' }, lastFrame: { url: '/original-last.png' } }, effectiveParams: { duration: 5 } });
  let submitted: any, origin: any, job: any;
  const media = { findByRequestId: () => job, submit: async (input: any, source: any) => { submitted = input; origin = source; job = { jobId: 'rework-both', status: 'succeeded', updatedAt: 100, assets: [{ kind: 'video', url: f.source.replace('original.mp4', 'reworked.mp4') }] }; return job; } };
  const reworks = createVideoReworks({ store: f.store, media: media as never, reviews: createVideoReviews({ db: f.runtime.database, projectExists: () => true, frames: () => f.frames }), findCanvas: () => ({ id: 'fixture-canvas', projectId: f.project.id, file: f.canvasFile }), productionBusy: () => false, touch() {} });
  const preview = reworks.preview(f.project.id, f.frames.id, f.context);
  expect(preview.referenceUrl).toBe('/original-first.png'); expect(preview.lastFrameUrl).toBe('/original-last.png');
  const result = reworks.submit(f.project.id, f.frames.id, { ...f.context, id: crypto.randomUUID(), fingerprint: preview.fingerprint });
  expect(submitted.firstFrame.url).toBe('/original-first.png'); expect(submitted.lastFrame.url).toBe('/original-last.png');
  expect(origin).toEqual({ sourceJobId: f.job.id });
  expect(result.version).toMatchObject({ referenceImageUrl: '/original-first.png', lastFrameImageUrl: '/original-last.png' });
  expect(result.sourceVersion.lastFrameImageUrl).toBe('/original-last.png');
}, 30_000);

test('preview freezes original inputs and saved opinions; stale confirmations and foreign sources do not generate', async () => {
  const f = await fixture();
  const p = await f.preview(); expect(p.status).toBe(200);
  expect(p.data.prompt).toContain('帮我根据这个图片出一个宣传片');
  expect(p.data.prompt).toContain('1.600 秒'); expect(p.data.prompt).toContain('修正右手');
  expect(p.data.prompt).not.toContain('不能用于重做'); expect(p.data.referenceUrl).toBeUndefined();
  expect(p.data.params).toMatchObject({ duration: 15, ratio: '16:9' });
  expect((await f.preview()).data.fingerprint).toBe(p.data.fingerprint);
  f.data.selectedVideoVersionId = 'another'; writeFileSync(f.canvasFile, JSON.stringify(f.doc));
  expect((await f.submit(p.data.fingerprint)).status).toBe(409);
  expect((await f.api(f.base + '/rework-preview', { ...f.context, nodeId: 'next' })).status).toBe(409);
  await f.api(f.base + '/review', { expectedRevision: 1, issues: [], instructions: '更新的意见' }, 'PUT');
  expect((await f.submit(p.data.fingerprint)).status).toBe(409);
  expect(f.controls.submissions).toBe(0);
}, 30_000);

test('one confirmation submits once, survives service recreation, appends a version and protects stale canvas writes', async () => {
  const f = await fixture(); const p = (await f.preview()).data;
  const id = crypto.randomUUID();
  const [a, b] = await Promise.all([f.submit(p.fingerprint, id), f.submit(p.fingerprint, id)]);
  expect(a.status).toBe(202); expect(b.data.jobId).toBe(a.data.jobId);
  await f.settle(a.data.jobId, 'running'); expect(f.controls.submissions).toBe(1);
  expect(f.controls.reworkBodies[0].prompt['9'].inputs.prompt).toContain('修正右手');
  expect((await f.preview()).status).toBe(409);
  expect((await f.api(`/api/projects/${f.project.id}/production`, { canvasId: 'fixture-canvas', action: 'start' })).status).toBe(409);
  const media = createModelMedia({ store: f.store, findProject: () => f.project, readReference: async () => { throw Error('must not read'); }, writeAsset: async () => { throw Error('must not write'); } });
  const recovered = createVideoReworks({ store: f.store, media,
    reviews: createVideoReviews({ db: f.runtime.database, projectExists: () => true, frames: () => f.frames }),
    findCanvas: () => ({ id: 'fixture-canvas', projectId: f.project.id, file: f.canvasFile }), productionBusy: () => false, touch() {} });
  expect(recovered.submit(f.project.id, f.frames.id, { ...f.context, id, fingerprint: p.fingerprint }).jobId).toBe(a.data.jobId);
  expect(f.controls.submissions).toBe(1);
  const staleResponse = await fetch(f.runtime.url + '/api/canvases/fixture-canvas', {headers: {'X-Canvas-Commands': '1'}});
  const staleDocument = (await staleResponse.json()).data;
  expect(canvasContentHash(staleDocument)).toBe(staleDocument.meta?.writeCommit?.contentHash);
  f.controls.reworkState = 'done'; await f.settle(a.data.jobId, 'succeeded');
  const result = (await f.api('/api/canvases/fixture-canvas/video-reworks')).data[0];
  expect(result.version.reviewRework).toMatchObject({ reviewRevision: 1, sourceUrl: f.source, sourceVersionId: 'v1' });
  const onDisk = JSON.parse(readFileSync(f.canvasFile, 'utf8'));
  expect(onDisk.nodes[0].data.videoVersions).toHaveLength(2);
  for (const key of ['url', 'selectedVideoVersionId', 'prompt', 'referenceImageUrl', 'tailFrameUrl', 'status', 'jobId']) expect(onDisk.nodes[0].data[key]).toEqual(f.data[key]);
  expect(onDisk.nodes.slice(1).map((node: any) => node.data.url)).toEqual(['next.mp4', 'film.mp4']);
  staleDocument.nodes[0].data.prompt = '并发保存的人工提示词';
  const staleSave = await fetch(f.runtime.url + '/api/canvases/fixture-canvas', {method: 'PUT', headers: {'Content-Type': 'application/json', 'X-Canvas-Reconcile': '1'},
    body: JSON.stringify({...staleDocument, commandId: crypto.randomUUID(), expectedDocumentRevision: staleDocument.meta?.writeCommit?.documentRevision || 0})});
  expect(staleSave.status).toBe(200);
  const reread = (await f.api('/api/canvases/fixture-canvas')).data;
  expect(reread.nodes[0].data.videoVersions).toHaveLength(2); expect(reread.nodes[0].data.url).toBe(f.source);
  expect(reread.nodes[0].data.prompt).toBe('并发保存的人工提示词');
  syncVideoReworks(f.doc.nodes, [result]); syncVideoReworks(f.doc.nodes, [result]);
  expect(f.doc.nodes[0].data.videoVersions).toHaveLength(2); expect(f.doc.nodes[0].data.url).toBe(f.source);
  expect((await f.submit(p.fingerprint, id)).data.version.id).toBe(result.version.id);
  expect(f.controls.submissions).toBe(1);
}, 30_000);

test('URL-only legacy videos keep their original take and gain an independent history entry', async () => {
  const f = await fixture(true), p = (await f.preview()).data;
  const request = (await f.submit(p.fingerprint)).data;
  await f.settle(request.jobId, 'running'); f.controls.reworkState = 'done'; await f.settle(request.jobId, 'succeeded');
  const result = (await f.api('/api/canvases/fixture-canvas/video-reworks')).data;
  syncVideoReworks(f.doc.nodes, result);
  expect(f.data.videoVersions.map((item: any) => item.url)[0]).toBe(f.source);
  expect(f.data.videoVersions).toHaveLength(2); expect(f.data.selectedVideoVersionId).toBe(f.job.id); expect(f.data.url).toBe(f.source);
  expect((await f.api('/api/canvases/fixture-canvas')).data.nodes[0].data).toMatchObject({ selectedVideoVersionId: f.job.id, url: f.source });
}, 30_000);

test('uncertain submissions remain blocked and idempotent until explicitly detached; failed outputs keep the original', async () => {
  const f = await fixture(); f.controls.submitHttp = 503;
  const p = (await f.preview()).data, id = crypto.randomUUID();
  const request = (await f.submit(p.fingerprint, id)).data;
  await f.settle(request.jobId, 'submission_unknown');
  expect((await f.submit(p.fingerprint, id)).data.status).toBe('submission_unknown');
  expect((await f.preview()).status).toBe(409); expect(f.controls.submissions).toBe(1);
  expect((await f.api(`/api/model/jobs/${request.jobId}/cancel`, {})).data.status).toBe('detached');
  f.controls.submitHttp = 200;
  const next = (await f.submit((await f.preview()).data.fingerprint)).data;
  await f.settle(next.jobId, 'running'); f.controls.reworkState = 'failed'; await f.settle(next.jobId, 'failed');
  const doc = (await f.api('/api/canvases/fixture-canvas')).data;
  expect(doc.nodes[0].data.videoVersions).toHaveLength(1); expect(doc.nodes[0].data.url).toBe(f.source);
  expect(doc.nodes[2].data.url).toBe('film.mp4'); expect(f.controls.submissions).toBe(2);
  expect((await f.api(f.base + '/review')).data.revision).toBe(1);
}, 30_000);

test('empty reviews and missing historical inputs are rejected before creating any request', async () => {
  const f = await fixture();
  await f.api(f.base + '/review', { expectedRevision: 1, issues: [{ frameIndex: 16, categories: [], note: '' }], instructions: '' }, 'PUT');
  expect((await f.api(f.base + '/rework-preview', { ...f.context, expectedRevision: 2 })).errorCode).toBe('REVIEW_EMPTY');
  f.store.updateJob(f.job.id, 'succeeded', { inputSnapshot: {}, modelId: undefined });
  f.data.videoVersions[0].prompt = ''; writeFileSync(f.canvasFile, JSON.stringify(f.doc));
  expect((await f.api(f.base + '/rework-preview', { ...f.context, expectedRevision: 2 })).errorCode).toBe('REWORK_SNAPSHOT_MISSING');
  expect(f.controls.submissions).toBe(0); expect(f.runtime.database.query('SELECT count(*) n FROM video_reworks').get()).toEqual({ n: 0 });
}, 30_000);

test('a historical version supplies its own complete snapshot when the source job lacks one', async () => {
  const f = await fixture();
  f.store.updateJob(f.job.id, 'succeeded', { inputSnapshot: {} });
  Object.assign(f.data.videoVersions[0], { effectivePrompt: '历史版本完整提示词', referenceImageUrl: 'saved-version-reference.png', params: { duration: 10, ratio: '1:1' } });
  writeFileSync(f.canvasFile, JSON.stringify(f.doc));
  const preview = (await f.preview()).data;
  expect(preview.referenceUrl).toBe('saved-version-reference.png');
  expect(preview.params).toMatchObject({ duration: 10, ratio: '1:1' });
  expect(preview.prompt).toStartWith('历史版本完整提示词');
  expect(f.controls.submissions).toBe(0);
  let submitted: any, origin: unknown = 'not-called', job: any;
  const media = { findByRequestId: () => job, submit: async (input: any, source: unknown) => { submitted = input; origin = source; job = { jobId: 'legacy-version-rework', status: 'running', assets: [] }; return job; } };
  const reworks = createVideoReworks({ store: f.store, media: media as never, reviews: createVideoReviews({ db: f.runtime.database, projectExists: () => true, frames: () => f.frames }), findCanvas: () => ({ id: 'fixture-canvas', projectId: f.project.id, file: f.canvasFile }), productionBusy: () => false, touch() {} });
  reworks.submit(f.project.id, f.frames.id, { ...f.context, id: crypto.randomUUID(), fingerprint: reworks.preview(f.project.id, f.frames.id, f.context).fingerprint });
  expect(submitted.firstFrame.url).toBe('saved-version-reference.png');
  expect(origin).toBeUndefined();
}, 30_000);

test('reworking an older take preserves a different currently displayed take even without a selection ID', async () => {
  const f = await fixture();
  const current = f.source.replace('original.mp4', 'current.mp4');
  f.data.videoVersions.push({ ...f.data.videoVersions[0], id: 'current', url: current });
  f.data.url = current; delete f.data.selectedVideoVersionId;
  writeFileSync(f.canvasFile, JSON.stringify(f.doc));
  const request = (await f.submit((await f.preview()).data.fingerprint)).data;
  await f.settle(request.jobId, 'running'); f.controls.reworkState = 'done'; await f.settle(request.jobId, 'succeeded');
  const results = (await f.api('/api/canvases/fixture-canvas/video-reworks')).data;
  syncVideoReworks(f.doc.nodes, results);
  expect(f.data).toMatchObject({ url: current, selectedVideoVersionId: 'current' });
  expect((await f.api('/api/canvases/fixture-canvas')).data.nodes[0].data).toMatchObject({ url: current, selectedVideoVersionId: 'current' });
  expect(f.data.videoVersions).toHaveLength(3);
}, 30_000);

test('drawer continuation uses the stopped rework opinions even after the review is edited', async () => {
  const f = await fixture(), preview = (await f.preview()).data;
  const first = (await f.submit(preview.fingerprint)).data;
  await f.settle(first.jobId, 'running');
  const control = (id: string, action: string) => f.api(`/api/generation-tasks/${id}/control`, { action });
  expect((await control(first.jobId, 'stop')).status).toBe(202);
  await f.api(f.base + '/review', { expectedRevision: 1, issues: [], instructions: '后来修改的意见，本次继续不采用' }, 'PUT');
  const next = (await control(first.jobId, 'continue')).data.nextTaskId;
  await f.settle(next, 'running');
  expect(f.store.findJob(next)?.inputSnapshot.prompt).toBe(preview.prompt);
  expect(f.store.findJob(next)?.inputSnapshot.prompt).not.toContain('后来修改');
  expect((await control(first.jobId, 'continue')).data.nextTaskId).toBe(next);
  expect(f.controls.submissions).toBe(2);
  f.controls.reworkState = 'done'; await f.settle(next, 'succeeded');
  const doc = (await f.api('/api/canvases/fixture-canvas')).data;
  expect(doc.nodes[0].data).toMatchObject({ url: f.source, selectedVideoVersionId: 'v1' });
  expect(doc.nodes[0].data.videoVersions).toHaveLength(2);
  expect(doc.nodes[0].data.videoVersions[1].reviewRework.reviewRevision).toBe(1);
  expect(doc.nodes[2].data.url).toBe('film.mp4');
}, 30_000);

test('a closed paused production does not keep blocking new review rework', async () => {
  const f = await fixture();
  writeFileSync(join(f.project.directory, 'production.json'), JSON.stringify({ projectId: f.project.id, canvasId: 'fixture-canvas', title: 'finished waiting', status: 'paused', createdAt: 3, updatedAt: 3, progress: 0, stage: 'paused', shots: [], merge: { status: 'pending' } }));
  expect((await f.preview()).status).toBe(409);
  expect((await f.api(`/api/generation-tasks/${encodeURIComponent(`production:${f.project.id}:3`)}/control`, { action: 'close' })).status).toBe(202);
  expect((await f.preview()).status).toBe(200); expect(f.controls.submissions).toBe(0);
}, 30_000);
