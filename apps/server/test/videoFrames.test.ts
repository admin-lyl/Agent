import { afterEach, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createVideoFrames } from "../src/modules/media/videoFrames";
import { extractVideoFrames, mediaToolPath, runFrameTool, sampleFrameIndices } from "../src/modules/media/ffmpegFrames";
import { readProjectAsset, writeProjectAsset } from "../src/modules/project/projectAssets";
import { generationTasksFixture } from "./fixtures/generationTasks";
import type { VideoFrames } from "@h3-video/shared/videoFrames";
import { createProductionManager } from "../src/modules/production/production";

const cleanups: Array<() => void | Promise<void>> = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup(); });
function directory() {
  const path = mkdtempSync(join(tmpdir(), "h3-frame-test-"));
  cleanups.push(() => rmSync(path, { recursive: true, force: true })); return path;
}
async function until<T>(read: () => T | Promise<T>, check: (value: T) => boolean): Promise<T> {
  for (let i = 0; i < 300; i++) { const value = await read(); if (check(value)) return value; await Bun.sleep(30); }
  throw new Error("抽帧任务没有达到预期状态：" + JSON.stringify(await read()));
}
const url = (path: string) => `/api/projects/project/assets?${new URLSearchParams({ path })}`;
const fakeResult = { duration: 1, frames: [{ index: 0, timestamp: 0, bytes: Buffer.from([255, 216, 255, 217]) }] };
async function setup(extract: typeof extractVideoFrames) {
  const root = directory(), db = new Database(":memory:");
  cleanups.push(() => db.close());
  const project = { id: "project", directory: root };
  const create = () => createVideoFrames({ db, findProject: id => id === project.id ? project : null, readLegacy: async () => { throw Error("unexpected remote read"); }, extract });
  const service = create(); cleanups.push(() => service.stop()); service.start();
  const sourceUrl = url(await writeProjectAsset(root, "canvas", "node", "one.mp4", Buffer.from("video")));
  return { project, db, service, create, sourceUrl };
}

test("samples actual timestamps, includes last decoded frame, and deduplicates very short clips", () => {
  expect(sampleFrameIndices([0, .1, .4, .9], 1)).toEqual([0, 1, 2, 3]);
  expect(sampleFrameIndices([0], .04)).toEqual([0]);
  expect(sampleFrameIndices([2, 2.1, 2.4, 2.9], 1)).toEqual([0, 1, 2, 3]);
});

test("serial queue deduplicates a version and persists independent results for new versions", async () => {
  let active = 0, maxActive = 0, calls = 0;
  const f = await setup(async () => { active++; calls++; maxActive = Math.max(active, maxActive); await Bun.sleep(40); active--; return fakeResult; });
  const first = f.service.ensure(f.project.id, f.sourceUrl);
  expect(f.service.ensure(f.project.id, f.sourceUrl).id).toBe(first.id);
  const source2 = url(await writeProjectAsset(f.project.directory, "canvas", "node", "two.mp4", Buffer.from("new video")));
  const second = f.service.ensure(f.project.id, source2);
  expect(second.id).not.toBe(first.id);
  const ready = await until(() => f.service.get(f.project.id, second.id)!, job => job.status === "ready");
  const original = f.service.get(f.project.id, first.id)!;
  expect(maxActive).toBe(1); expect(calls).toBe(2);
  expect(original.frames[0]!.url).not.toBe(ready.frames[0]!.url);
  expect(f.service.ensure(f.project.id, f.sourceUrl, true)).toEqual(original);
  await f.service.stop();
  const restarted = f.create(); cleanups.push(() => restarted.stop()); restarted.start();
  expect(restarted.get(f.project.id, first.id)).toEqual(original);
  expect(restarted.ensure(f.project.id, source2)).toEqual(ready);
  expect(calls).toBe(2);
});

test("failure waits for explicit retry, shutdown requeues active extraction, and startup recovers interrupted tasks", async () => {
  let calls = 0;
  const f = await setup(async (_source, _dir, signal) => {
    calls++;
    if (calls === 1) throw Error("mock decoder failure");
    if (calls === 2) await new Promise<void>((_resolve, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }));
    return fakeResult;
  });
  const job = f.service.ensure(f.project.id, f.sourceUrl);
  await until(() => f.service.get(f.project.id, job.id)!, state => state.status === "failed");
  expect(f.service.ensure(f.project.id, f.sourceUrl).status).toBe("failed"); expect(calls).toBe(1);
  f.service.ensure(f.project.id, f.sourceUrl, true);
  await until(() => calls, value => value === 2);
  await f.service.stop();
  expect(f.service.get(f.project.id, job.id)?.status).toBe("queued");
  // Also exercise a hard exit persisted halfway through the running state.
  const interrupted = { ...f.service.get(f.project.id, job.id)!, status: "running" };
  f.db.query("UPDATE video_frame_jobs SET status='running',data=? WHERE id=?").run(JSON.stringify(interrupted), job.id);
  const restarted = f.create(); cleanups.push(() => restarted.stop()); restarted.start();
  const ready = await until(() => restarted.get(f.project.id, job.id)!, state => state.status === "ready");
  expect(ready.error).toBeUndefined(); expect(ready.frames).toHaveLength(1); expect(calls).toBe(3);
});

test('missing or empty cached cover files are rebuilt with the same frame-set identity', async () => {
  let calls = 0;
  const f = await setup(async () => { calls++; return fakeResult; });
  const job = f.service.ensure(f.project.id, f.sourceUrl);
  let ready = await until(() => f.service.get(f.project.id, job.id)!, value => value.status === 'ready');
  for (const damage of ['missing', 'empty']) {
    const previousUrl = ready.posterUrl;
    const path = new URL(previousUrl!, 'http://localhost').searchParams.get('path')!;
    const file = (await readProjectAsset(f.project.directory, path)).absolute;
    if (damage === 'missing') rmSync(file); else writeFileSync(file, Buffer.alloc(0));
    expect(f.service.ensure(f.project.id, f.sourceUrl)).toMatchObject({ id: job.id, status: 'queued' });
    expect(f.service.ensure(f.project.id, f.sourceUrl).id).toBe(job.id);
    ready = await until(() => f.service.get(f.project.id, job.id)!, value => value.status === 'ready');
    expect(ready.posterUrl).not.toBe(previousUrl);
    expect(ready.frames[0]!.index).toBe(0);
    expect(f.db.query('SELECT COUNT(*) AS count FROM video_frame_jobs').get()).toEqual({ count: 1 });
  }
  expect(calls).toBe(3);
});

test("rejects remote, foreign-project and traversal sources before invoking a decoder", async () => {
  const f = await setup(async () => { throw Error("decoder must not run"); });
  for (const source of ["https://example.com/a.mp4", "/api/projects/foreign/assets?path=assets/a.mp4", "/api/projects/project/assets?path=assets/../secret.mp4", "/api/projects/project/assets?path=assets/image.png", "/api/model/output?filename=a.mp4&project=foreign"]) {
    expect(() => f.service.ensure(f.project.id, source)).toThrow();
  }
  expect(f.service.get("foreign", f.service.ensure(f.project.id, f.sourceUrl).id)).toBeNull();
});

test("real FFmpeg extracts six valid JPEGs at actual timestamps and handles VFR and a single-frame video", async () => {
  const root = directory();
  for (const mode of ["normal", "vfr", "single"]) {
    const source = join(root, `测试 ${mode} video's.mp4`);
    await runFrameTool("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=160x90:rate=10:duration=1", ...(mode === "vfr" ? ["-vf", "select=eq(n\\,0)+eq(n\\,1)+eq(n\\,4)+eq(n\\,9)", "-vsync", "vfr"] : []), ...(mode === "single" ? ["-frames:v", "1"] : []), "-c:v", "libx264", "-pix_fmt", "yuv420p", mediaToolPath(source)]);
    const result = await extractVideoFrames(source, root, new AbortController().signal);
    expect(result.frames.map(frame => frame.timestamp)).toEqual(mode === "normal" ? [0, .2, .4, .6, .8, .9] : mode === "vfr" ? [0, .1, .4, .9] : [0]);
    for (const frame of result.frames) expect(frame.bytes.subarray(0, 2)).toEqual(Buffer.from([255, 216]));
  }
}, 60_000);

test('video covers skip a black opening frame and are cached with the sampled results', async () => {
  const root = directory(), source = join(root, 'black-opening.mp4');
  await runFrameTool('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=160x90:rate=10:duration=1', '-vf', 'drawbox=color=black:t=fill:enable=lt(t\\,0.3)', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', mediaToolPath(source)]);
  const result = await extractVideoFrames(source, root, new AbortController().signal);
  expect(result.posterIndex).toBeGreaterThanOrEqual(3);
  const mostlyBlack = join(root, 'mostly-black.mp4');
  await runFrameTool('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=160x90:rate=10:duration=1', '-vf', 'drawbox=color=black:t=fill:enable=not(between(t\\,0.19\\,0.29))', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', mediaToolPath(mostlyBlack)]);
  expect((await extractVideoFrames(mostlyBlack, root, new AbortController().signal)).posterIndex).toBe(2);
  mkdirSync(join(root, 'production'));
  copyFileSync(source, join(root, 'production', 'final.mp4'));
  const production = createProductionManager({ findProject: () => null, findCanvas: () => null, touch() {} });
  const project = { id: 'poster-project', name: 'Poster', directory: root };
  expect(await production.ensurePoster(project)).toBe(true);
  const metadata = await runFrameTool('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', mediaToolPath(production.posterFile(project)), '-vf', 'signalstats,metadata=mode=print:file=-', '-f', 'null', '-']);
  expect(Number(metadata.match(/lavfi\.signalstats\.YAVG=([\d.]+)/)?.[1])).toBeGreaterThan(24);
  const f = await setup(async () => result);
  const job = f.service.ensure(f.project.id, f.sourceUrl);
  const ready = await until(() => f.service.get(f.project.id, job.id)!, value => value.status === 'ready');
  expect(ready.posterUrl).toBe(ready.frames.find(frame => frame.index === result.posterIndex)?.url);
  expect(f.service.find(f.project.id, f.sourceUrl)).toEqual(ready);
}, 30_000);

test("completed media automatically queues extraction; API retry never resubmits generation", async () => {
  const root = directory();
  const f = await generationTasksFixture(root); cleanups.push(() => f.close());
  f.controls.done = true;
  const saved = await until(() => f.store.findJob(f.job.id)!, job => job.status === "succeeded");
  const row = await until(() => f.runtime.database.query("SELECT data FROM video_frame_jobs").get() as { data: string } | null, row => !!row);
  const job: VideoFrames = JSON.parse(row!.data);
  const base = `${f.runtime.url}/api/projects/${f.project.id}/video-frames`;
  const read = async () => (await (await fetch(`${base}/${job.id}`)).json()).data as VideoFrames;
  const failed = await until(read, result => result.status === "failed");
  expect(failed.error).toContain("ffprobe");
  const sourceUrl = saved.assets[0].url;
  const request = (retry: boolean) => fetch(base, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sourceUrl, retry }) });
  expect((await (await request(false)).json()).data.status).toBe("failed");
  expect((await (await request(true)).json()).data.id).toBe(job.id);
  await until(read, result => result.status === "failed");
  expect(f.store.findJob(f.job.id)?.status).toBe("succeeded");
  expect(f.controls.submissions).toBe(0);
  expect((await fetch(`${f.runtime.url}/api/projects/foreign/video-frames/${job.id}`)).status).toBe(404);
  expect((await fetch(base, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sourceUrl: "https://example.com/video.mp4" }) })).status).toBe(400);
}, 30_000);
