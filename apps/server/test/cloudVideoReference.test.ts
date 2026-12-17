import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { imageCreationFixture } from './fixtures/imageCreation';

let directory: string;
let fixture: Awaited<ReturnType<typeof imageCreationFixture>>;
beforeEach(async () => { directory = mkdtempSync(join(tmpdir(), 'h3-cloud-frame-')); fixture = await imageCreationFixture(directory); });
afterEach(async () => {
  fixture.controls.videoStatus = 'Failed';
  const jobs = fixture.runtime.database.query("SELECT id FROM model_jobs WHERE status='running'").all() as { id: string }[];
  for (const job of jobs) await api('/api/model/jobs/' + job.id);
  await fixture.close(); rmSync(directory, { recursive: true, force: true });
});
async function api(path: string, body?: unknown, method = 'POST') {
  const response = await fetch(fixture.runtime.url + path, body === undefined ? undefined : { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { status: response.status, ...await response.json() };
}
async function projectWithImage() {
  const created = await api('/api/image-projects', { requestId: crypto.randomUUID(), prompt: 'first frame', modelId: 'image-model', directory, params: { ratio: '1:1', resolution: 'standard', count: 1, background: 'auto' } });
  expect(created.status).toBe(201);
  const project = created.data;
  const canvasPath = '/api/canvases/' + project.firstCanvas.id;
  const canvas = (await api(canvasPath)).data;
  const jobsPath = `/api/model/image-history?projectId=${project.id}&canvasId=${project.firstCanvas.id}&nodeId=${canvas.nodes[0].id}`;
  const imageJob = (await api(jobsPath)).data[0];
  let done: any;
  for (let i = 0; i < 100; i++) {
    done = (await api('/api/model/jobs/' + imageJob.jobId)).data;
    if (done.status === 'succeeded') break;
    await Bun.sleep(20);
  }
  expect(done.status).toBe('succeeded');
  canvas.nodes.push({ id: 'video', type: 'videoGeneration', position: { x: 600, y: 0 }, data: { label: 'video', modelId: 'cloud-video', referenceImageUrl: done.assets[0].url } });
  expect((await api(canvasPath, canvas, 'PUT')).status).toBe(200);
  const input = { clientRequestId: crypto.randomUUID(), taskType: 'video', modelId: 'cloud-video', projectId: project.id, canvasId: project.firstCanvas.id, nodeId: 'video', prompt: 'slow camera movement', params: { duration: 5, resolution: '768p' }, firstFrame: { url: done.assets[0].url } };
  return { input, asset: done.assets[0] };
}

test('the canvas job API reads a generated project asset and submits its actual bytes as a cloud first frame', async () => {
  const { input, asset } = await projectWithImage();
  const expected = Buffer.from(await (await fetch(fixture.runtime.url + asset.url)).arrayBuffer());
  const response = await api('/api/model/jobs', input);
  expect(response.status).toBe(202); expect(response.data.status).toBe('running');
  expect(fixture.videoRequests).toHaveLength(1);
  const frame = fixture.videoRequests[0].images[0];
  expect(frame.role).toBe('first_frame'); expect(frame.url).toStartWith('data:image/png;base64,');
  expect(Buffer.from(frame.url.split(',')[1], 'base64')).toEqual(expected);
  expect((await api('/api/model/jobs', input)).data.jobId).toBe(response.data.jobId);
  expect((await api('/api/model/jobs/' + response.data.jobId)).data.remoteJobId).toBe(response.data.remoteJobId);
  expect(fixture.videoRequests).toHaveLength(1);
});

test('cloud transport retains project isolation and cannot submit missing references', async () => {
  const first = await projectWithImage(), second = await projectWithImage();
  const crossProject = await api('/api/model/jobs', { ...first.input, firstFrame: { url: second.asset.url } });
  expect(crossProject.status).toBe(403); expect(crossProject.message).toContain('跨项目');
  const missing = await api('/api/model/jobs', { ...first.input, clientRequestId: crypto.randomUUID(), firstFrame: { url: '/uploads/missing.png' } });
  expect(missing.status).toBe(404); expect(missing.message).toContain('不存在');
  expect(fixture.videoRequests).toHaveLength(0);
});
