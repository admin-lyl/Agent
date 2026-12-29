import { afterEach, beforeEach, expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createModelStore } from '../src/modules/models/modelStore';
import { createModelMedia, prepareMediaInput } from '../src/modules/models/modelMedia';
import { probeConnection } from '../src/modules/models/modelConnections';
import { h3PublicVideoUrl, h3PollTimeoutMs } from '../src/modules/models/h3Public';

let db: Database, directory: string, store: ReturnType<typeof createModelStore>;
let remote: ReturnType<typeof Bun.serve>, media: ReturnType<typeof createModelMedia>;
let requests: Array<{ path: string; method: string; auth: string | null; body?: any }>;
let submitted: any, status: any, submitHttp: number, statusHttp: number, downloadHttp: number, downloads: Buffer[];
let health: any, defaults: any;
const secret = 'h3-fixture-secret';
const mp4 = Buffer.from([0, 0, 0, 24, ...Buffer.from('ftypisom'), 0, 0, 0, 0]);
const input = (nodeId = 'node', params: Record<string, unknown> = {}) => ({
  clientRequestId: `request-${nodeId}`, taskType: 'video' as const, modelId: 'model',
  projectId: 'project', canvasId: 'canvas', nodeId, prompt: 'A quiet lake at sunrise.', params,
});
const makeMedia = () => createModelMedia({ store,
  findProject: id => id === 'project' ? { id, directory } : null,
  readReference: async () => { throw new Error('References must not be uploaded'); },
  writeAsset: async (_project, _canvas, _node, name, content) => { downloads.push(content); return `assets/${name}`; },
});
const expireInterval = (id: string) => { const job = store.findJob(id)!; store.updateJob(id, job.status, { h3NextPollAt: 0 }); };
const count = (path: string) => requests.filter(item => item.path === '/h3/' + path).length;

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'h3-public-test-'));
  db = new Database(':memory:');
  db.exec('CREATE TABLE settings (key TEXT PRIMARY KEY,value TEXT NOT NULL)');
  requests = []; downloads = [];
  submitted = { ok: true, job_id: 'remote-1' }; status = { status: 'queued' };
  health = { ok: true, service: 'H3 LongVideo Plus' }; defaults = { settings: { quantization: 'fp8', fps: 24 } };
  submitHttp = 200; statusHttp = 200; downloadHttp = 200;
  remote = Bun.serve({ hostname: '127.0.0.1', port: 0, async fetch(request) {
    const path = new URL(request.url).pathname;
    const body = request.method === 'POST' ? await request.json() : undefined;
    requests.push({ path, method: request.method, auth: request.headers.get('authorization'), body });
    if (path === '/h3/health') return Response.json(health);
    if (request.headers.get('authorization') !== `Bearer ${secret}`) return Response.json({ error: 'Invalid key' }, { status: 401 });
    if (path === '/h3/api/defaults') return Response.json(defaults);
    if (path === '/h3/api/generate') return Response.json(submitted, { status: submitHttp });
    if (path.startsWith('/h3/api/jobs/')) return Response.json(status, { status: statusHttp });
    if (path === '/h3/api/video') return new Response(mp4, { status: downloadHttp, headers: { 'Content-Type': 'application/octet-stream' } });
    if (path === '/h3/api/redirect') return Response.redirect(new URL('/h3/api/video', remote.url).href);
    return new Response('missing', { status: 404 });
  } });
  store = createModelStore(db, directory);
  store.saveProvider({ name: 'H3 test', providerType: 'h3-public', location: 'self-hosted', baseUrl: `${remote.url}h3`,
    authType: 'bearer', credentialAction: 'replace', credential: secret }, 'provider');
  store.addModel('provider', { displayName: 'H3 video', modelKey: 'h3-public-video',
    routes: [{ taskType: 'video', adapterType: 'h3-public-video', params: {} }] }, 'model');
  media = makeMedia();
});
afterEach(() => { remote.stop(true); db.close(); rmSync(directory, { recursive: true, force: true }); });

test('H3 submits the documented payload once, polls with auth and restores after restart', async () => {
  const submittedJob = await media.submit(input('node', { duration: 3, ratio: '9:16', seed: 42 }));
  expect(submittedJob.status).toBe('queued');
  expect(submittedJob.remoteJobId).toBe('remote-1');
  expect((await media.submit(input('node', { duration: 3, ratio: '9:16', seed: 42 }))).jobId).toBe(submittedJob.jobId);
  expect(count('api/generate')).toBe(1);
  expect(requests[0]!.body).toEqual({ manualMode: true, globalPrompt: '', shots: [{ prompt: input().prompt, seconds: 3 }],
    settings: { quantization: 'fp8', steps: 8, segmentSeconds: 3, megapixels: 0.4, aspectRatio: '9:16', fps: 24,
      continuityMode: 'cut', clipToRequestedSeconds: true, disableAudio: true, filenamePrefix: `xiaof_${submittedJob.jobId}`, seed: 42 } });
  await media.refresh(submittedJob.jobId);
  expect(count('api/jobs/remote-1')).toBe(0);
  expireInterval(submittedJob.jobId);
  status = { status: 'running' };
  expect((await media.refresh(submittedJob.jobId)).status).toBe('running');
  await media.refresh(submittedJob.jobId);
  expect(count('api/jobs/remote-1')).toBe(1);
  store = createModelStore(db, directory); media = makeMedia();
  status = { status: 'complete', videos: [{ download_url: `${remote.url}h3/api/video`, url: '/wrong' }] };
  expireInterval(submittedJob.jobId);
  const [done, same] = await Promise.all([media.refresh(submittedJob.jobId), media.refresh(submittedJob.jobId)]);
  expect(done.status).toBe('succeeded'); expect(same.status).toBe('succeeded');
  expect(done.assets[0].url).toContain('/api/projects/project/assets?');
  expect(downloads).toEqual([mp4]); expect(count('api/video')).toBe(1);
  expect(requests.every(item => item.auth === `Bearer ${secret}`)).toBe(true);
  expect(JSON.stringify(done)).not.toContain(secret);
});

test('H3 maps a selected 1080p target to the closest supported pixel budget', async () => {
  const result = await media.submit(input('1080p-node', { duration: 5, ratio: '16:9', resolution: '1080p' }));
  expect(result.status).toBe('queued');
  expect(requests.at(-1)?.body.settings.megapixels).toBe(2.1);
});

test.each(['/api/video', '/h3/api/video', 'api/video'])('relative video URL %s preserves the service prefix exactly once', async path => {
  const job = await media.submit(input()); expireInterval(job.jobId);
  status = { status: 'complete', videos: [{ url: path }] };
  expect((await media.refresh(job.jobId)).status).toBe('succeeded');
  expect(count('api/video')).toBe(1);
});

test('a failed download persists its URL and retries without another generation or status request', async () => {
  const job = await media.submit(input()); expireInterval(job.jobId);
  status = { status: 'complete', videos: [{ url: '/api/video' }] }; downloadHttp = 503;
  expect((await media.refresh(job.jobId)).status).toBe('output_pending');
  media = makeMedia(); downloadHttp = 200; expireInterval(job.jobId);
  expect((await media.refresh(job.jobId)).status).toBe('succeeded');
  expect(count('api/jobs/remote-1')).toBe(1); expect(count('api/generate')).toBe(1);
});

test.each(['error', 'missing'])('remote %s is terminal and redacts credentials', async remoteStatus => {
  const job = await media.submit(input()); expireInterval(job.jobId);
  status = { status: remoteStatus, message: `problem ${secret}` };
  const failed = await media.refresh(job.jobId);
  expect(failed.status).toBe('failed'); expect(failed.error).not.toContain(secret);
  await media.refresh(job.jobId); expect(count('api/jobs/remote-1')).toBe(1);
});

test('a missing remote job stops polling, while a gateway outage is retried on the next interval', async () => {
  const job = await media.submit(input()); expireInterval(job.jobId); statusHttp = 502;
  expect((await media.refresh(job.jobId)).status).toBe('checking');
  await media.refresh(job.jobId); expect(count('api/jobs/remote-1')).toBe(1);
  expireInterval(job.jobId); statusHttp = 404;
  expect((await media.refresh(job.jobId)).status).toBe('failed');
  await media.refresh(job.jobId); expect(count('api/jobs/remote-1')).toBe(2);
});

test('polling expires across restart without resubmitting and retains the remote ID', async () => {
  const job = await media.submit(input());
  store.updateJob(job.jobId, 'queued', { h3DeadlineAt: Date.now() - 1, createdAt: Date.now() - h3PollTimeoutMs - 1 });
  media = makeMedia();
  const result = await media.refresh(job.jobId);
  expect(result).toMatchObject({ status: 'failed', errorCode: 'H3_POLL_TIMEOUT', remoteJobId: 'remote-1' });
  expect(count('api/jobs/remote-1')).toBe(0); expect(count('api/generate')).toBe(1);
});

test.each([502, 504])('submission HTTP %s is uncertain and is never replayed', async http => {
  submitHttp = http; submitted = { error: 'Gateway timeout' };
  const job = await media.submit(input()); expect(job.status).toBe('submission_unknown');
  expect((await media.submit(input())).jobId).toBe(job.jobId);
  expect((await media.refresh(job.jobId)).status).toBe('submission_unknown'); expect(count('api/generate')).toBe(1);
});

test('explicit rejection fails, but an invalid successful response keeps submission uncertain', async () => {
  submitted = { ok: false, error: `queue full ${secret}` };
  await expect(media.submit(input())).rejects.toMatchObject({ errorCode: 'PROVIDER_REJECTED' });
  expect(media.findByRequestId('request-node')?.status).toBe('failed');
  expect(media.findByRequestId('request-node')?.error).not.toContain(secret);
  submitted = { ok: true };
  expect((await media.submit(input('next'))).status).toBe('submission_unknown');
});

test('only three active submissions are allowed across connections to the same H3 service', async () => {
  await Promise.all(['one', 'two', 'three'].map(node => media.submit(input(node))));
  store.saveProvider({ name: 'Same endpoint', baseUrl: `${remote.url}h3`, authType: 'bearer', credentialAction: 'replace', credential: secret }, 'second-provider');
  store.addModel('second-provider', { displayName: 'Second connection', modelKey: 'h3-public-video', routes: [{ taskType: 'video', adapterType: 'h3-public-video' }] }, 'second-model');
  await expect(media.submit({ ...input('four'), modelId: 'second-model' })).rejects.toMatchObject({ errorCode: 'RATE_LIMITED' });
  expect(count('api/generate')).toBe(3);
});

test('unsupported references and invalid parameters are rejected before any remote request', async () => {
  await expect(media.submit({ ...input(), firstFrame: { url: '/image.png' } })).rejects.toMatchObject({ errorCode: 'REFERENCE_UNSUPPORTED' });
  for (const params of [{ duration: 16 }, { duration: 2 }, { duration: 4.5 }, { fps: 30 }, { steps: 21 }, { megapixels: 3 }, { ratio: '2:1' }, { seed: -1 }, { disableAudio: 'false' }]) {
    expect(() => prepareMediaInput(input('node', params), store.resolve('model', 'video'))).toThrow();
  }
  expect(requests).toEqual([]);
});

test('the health probe checks a protected endpoint and never generates', async () => {
  const model = store.resolve('model', 'video');
  expect(await probeConnection(model)).toMatchObject({ endpoint: 'passed', authentication: 'passed', model: 'unknown' });
  expect(requests.map(item => item.path)).toEqual(['/h3/health', '/h3/api/defaults']);
  await expect(probeConnection({ ...model, credential: 'wrong' })).rejects.toMatchObject({ errorCode: 'AUTH_FAILED' });
  defaults = { message: '<html>login</html>' };
  await expect(probeConnection(model)).rejects.toMatchObject({ errorCode: 'SERVICE_MISMATCH' });
  health = null;
  await expect(probeConnection(model)).rejects.toMatchObject({ errorCode: 'SERVICE_MISMATCH' });
  expect(count('api/generate')).toBe(0);
});

test('cross-origin outputs and redirects cannot forward the access key', async () => {
  for (const path of ['https://untrusted.example/result.mp4', '//untrusted.example/result.mp4', 'file:///video.mp4', 'http://user:pass@127.0.0.1/video']) {
    expect(() => h3PublicVideoUrl(`${remote.url}h3`, path)).toThrow();
  }
  const job = await media.submit(input()); expireInterval(job.jobId);
  status = { status: 'complete', videos: [{ download_url: 'https://untrusted.example/result.mp4' }] };
  expect((await media.refresh(job.jobId)).errorCode).toBe('UNSAFE_OUTPUT_URL');
  const redirectJob = await media.submit(input('redirect')); expireInterval(redirectJob.jobId);
  status = { status: 'complete', videos: [{ url: '/api/redirect' }] };
  expect((await media.refresh(redirectJob.jobId)).status).toBe('output_pending');
  expect(count('api/video')).toBe(0);
});

test('completion without a video stops polling, and stopping tracking does not call an undocumented cancel API', async () => {
  const job = await media.submit(input()); expireInterval(job.jobId);
  status = { status: 'complete', videos: [] };
  expect((await media.refresh(job.jobId)).errorCode).toBe('OUTPUT_MISSING');
  const next = await media.submit(input('next'));
  expect((await media.cancel(next.jobId)).status).toBe('detached');
  expect(requests.some(item => item.path.includes('cancel'))).toBe(false);
});
