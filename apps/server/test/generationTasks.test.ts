import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { reduceComfyProgress } from "../src/modules/models/comfyProgress";
import { generationTasksFixture } from "./fixtures/generationTasks";
import type { GenerationOverview, GenerationProgress } from "@h3-video/shared/generationTasks";

const graph = { "14": { class_type: "SamplerCustomAdvanced" }, "15": { class_type: "VAEDecode" }, "18": { class_type: "SaveVideo" } };
describe("provider progress", () => {
  test("keeps step progress distinct from completion and ignores unrelated or repeated events", () => {
    const initial: GenerationProgress = { events: [] };
    const event = { type: "progress", data: { prompt_id: "own", node: "14", value: 18, max: 20 } };
    expect(reduceComfyProgress(initial, event, graph, "other")).toBe(initial);
    const sampling = reduceComfyProgress(initial, event, graph, "own", 1234);
    expect(sampling).toMatchObject({ stage: "sampling", step: 18, total: 20, lastProgressAt: 1234 });
    expect(reduceComfyProgress(sampling, event, graph, "own", 5000)).toBe(sampling);
    expect(reduceComfyProgress(sampling, { type: "executing", data: { node: "14" } }, graph, "own", 6000)).toBe(sampling);
    const decoding = reduceComfyProgress(sampling, { type: "executing", data: { prompt_id: "own", node: "15" } }, graph, "own", 7000);
    expect(decoding).toMatchObject({ stage: "decoding", step: undefined, total: undefined, lastProgressAt: 7000 });
    expect(decoding.events).toHaveLength(2);
    const loadingDecoder = reduceComfyProgress(sampling, { type: "executing", data: { prompt_id: "own", node: "4" } }, { ...graph, "4": { class_type: "VAELoader" } }, "own");
    expect(loadingDecoder.stage).toBe("decoding");
    const reconnect = reduceComfyProgress(initial, { type: "executing", data: { node: "14" } }, graph, "own");
    expect(reconnect.stage).toBe("sampling"); expect(reconnect.lastProgressAt).toBeUndefined();
  });
  test("ignores ComfyUI's initial 0/1 placeholder and binary/unknown messages", () => {
    const initial: GenerationProgress = { events: [] };
    const placeholder = reduceComfyProgress(initial, { type: "progress_state", data: { prompt_id: "own", nodes: { "14": { state: "running", value: 0, max: 1 } } } }, graph, "own");
    expect(placeholder.stage).toBe("sampling"); expect(placeholder.total).toBeUndefined();
    expect(reduceComfyProgress(initial, { type: "status", data: { queue_remaining: 1 } }, graph, "own")).toBe(initial);
    expect(reduceComfyProgress(initial, { type: "progress", data: { prompt_id: "own", node: "14", value: 30, max: 20 } }, graph, "own").step).toBeUndefined();
  });
});

let fixture: Awaited<ReturnType<typeof generationTasksFixture>> | undefined;
let directory = "";
afterEach(async () => { await fixture?.close(); fixture = undefined; if (directory) rmSync(directory, { recursive: true, force: true }); directory = ""; });
async function setup() { directory = mkdtempSync(join(tmpdir(), "h3-tasks-test-")); fixture = await generationTasksFixture(directory); return fixture; }
async function read() { return (await (await fetch(fixture!.runtime.url + "/api/generation-tasks")).json()).data as GenerationOverview; }
async function until(check: (data: GenerationOverview) => boolean) {
  for (let i = 0; i < 150; i++) { const data = await read(); if (check(data)) return data; await Bun.sleep(100); }
  throw new Error("Task snapshot did not reach expected state: " + JSON.stringify(await read()));
}
describe("global generation task API", () => {
  test("identifies the failed shot ahead of pending shots and preserves diagnostics for existing productions", async () => {
    const f = await setup();
    const rawError = "Request failed: Unknown error.";
    f.store.updateJob(f.job.id, "failed", { errorCode: "PROVIDER_FAILED", error: rawError, routeSnapshot: { adapterType: "siliconflow-video" }, failureDetails: { providerStatus: "Failed", remoteJobId: "fixture-video", reportedAt: 12346, reason: rawError } });
    const state = { projectId: f.project.id, canvasId: "fixture-canvas", title: "果粒橙的宣传片", status: "failed", stage: rawError, error: rawError, createdAt: 12345, updatedAt: 12347, progress: 7,
      shots: [
        { id: "shot-1", number: 1, title: "阳光橙园开场", status: "done", input: { duration: 5 } },
        { id: "shot-2", number: 2, title: "伸手采摘", status: "failed", jobId: f.job.id, input: { duration: 5 } },
        { id: "shot-3", number: 3, title: "切开飞溅", status: "pending", input: { duration: 5 } },
      ], merge: { status: "pending" } };
    const file = join(f.project.directory, "production.json");
    writeFileSync(file, JSON.stringify(state));
    const data = await read();
    expect(data.tasks).toHaveLength(1);
    expect(data.tasks[0]).toMatchObject({ status: "failed", stageLabel: "第 2/3 镜头「伸手采摘」生成失败", currentShot: 2, completedShots: 1, totalShots: 3,
      canRetry: true, canStop: false, remoteJobId: "fixture-video", modelName: "MiniMax H3", supportsStepProgress: false, updatedAt: 12347, error: rawError, errorCode: "PROVIDER_FAILED" });
    expect(data.tasks[0]!.failureMessage).toContain("未提供具体原因");
    expect(data.tasks[0]!.failureDetails?.reportedAt).toBe(12346);
    const stale = await fetch(f.runtime.url + `/api/projects/${f.project.id}/production`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "retry", expectedUpdatedAt: 12346 }) });
    expect(stale.status).toBe(409);
    expect((await stale.json()).message).toContain("任务状态已更新");
    state.status = "queued";
    writeFileSync(file, JSON.stringify(state));
    const duplicate = await fetch(f.runtime.url + `/api/projects/${f.project.id}/production`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "retry", expectedUpdatedAt: 12347 }) });
    expect(duplicate.status).toBe(409);
    state.status = "failed";
    writeFileSync(file, JSON.stringify(state));

    // A query/submission with unknown outcome must not get the paid-generation retry button.
    f.store.updateJob(f.job.id, "submission_unknown");
    expect((await read()).tasks[0]).toMatchObject({ canRetry: false, canStop: true, currentShot: 2 });
    f.store.updateJob(f.job.id, "failed");
    state.merge.status = "failed";
    writeFileSync(file, JSON.stringify(state));
    const merge = (await read()).tasks[0]!;
    expect(merge).toMatchObject({ stageLabel: "成片输出失败", canRetry: true });
    expect(merge.currentShot).toBeUndefined(); expect(merge.remoteJobId).toBeUndefined();

    // Previous failed attempts stay in the database but do not become separate project cards.
    state.merge.status = "pending";
    state.shots[1] = { ...state.shots[1]!, jobId: undefined, previousJobIds: [f.job.id] } as typeof state.shots[number];
    writeFileSync(file, JSON.stringify(state));
    expect((await read()).tasks).toHaveLength(1);
    expect(f.controls.submissions).toBe(0);
  });

  test("observes existing client events, keeps a durable last-progress time, and saves completed output without a canvas poll", async () => {
    const f = await setup();
    const running = await until(data => data.tasks[0]?.progress?.step === 18);
    const task = running.tasks[0]!;
    expect(task.status).toBe("running"); expect(task.projectName).toBe(f.project.name);
    expect(task.progress!.total).toBe(20); expect(running.services[0]?.running).toBe(1);
    const lastProgressAt = task.progress!.lastProgressAt;
    await Bun.sleep(3200);
    expect((await read()).tasks[0]!.progress!.lastProgressAt).toBe(lastProgressAt);
    f.controls.phase = "decoding"; f.broadcast();
    await until(data => data.tasks[0]?.progress?.stage === "decoding");
    f.controls.done = true;
    const done = await until(data => data.tasks[0]?.status === "succeeded");
    expect(done.tasks[0]!.outputUrl).toStartWith("/api/projects/");
    expect(done.tasks[0]!.finishedAt).toBeGreaterThan(task.createdAt);
    expect((await fetch(f.runtime.url + done.tasks[0]!.outputUrl)).status).toBe(200);
    expect(f.controls.submissions).toBe(0);
  }, 20000);
  test("preserves queued state and treats unavailable status as uncertainty, without resubmission", async () => {
    const f = await setup(); f.controls.queued = true;
    await until(data => data.tasks[0]?.status === "queued");
    f.controls.queued = false;
    const running = await until(data => data.tasks[0]?.progress?.step === 18);
    f.controls.offline = true;
    const uncertain = await until(data => data.tasks[0]?.status === "checking" && data.services[0]?.connected === false);
    expect(uncertain.tasks[0]!.progress!.step).toBe(18);
    expect(uncertain.tasks[0]!.progress!.lastProgressAt).toBe(running.tasks[0]!.progress!.lastProgressAt);
    f.controls.offline = false; f.controls.fail = true;
    const failed = await until(data => data.tasks[0]?.status === "failed");
    expect(failed.tasks[0]!.error).toContain("模型执行失败");
    expect(f.controls.submissions).toBe(0);
  }, 20000);
  test('an old local H3 status check stops automatic polling and keeps its remote ID for manual review', async () => {
    const f=await setup();
    f.store.updateJob(f.job.id,'checking',{createdAt:Date.now()-3*60*60*1000});
    const response=await fetch(f.runtime.url+'/api/model/jobs/'+f.job.id);
    const job=(await response.json()).data;
    expect(job).toMatchObject({status:'submission_unknown',errorCode:'LOCAL_STATUS_TIMEOUT',remoteJobId:'fixture-video'});
    const priorQueries=f.controls.statusQueries;
    const second=await fetch(f.runtime.url+'/api/model/jobs/'+f.job.id);
    expect((await second.json()).data.status).toBe('submission_unknown');
    expect(f.controls.statusQueries).toBe(priorQueries);
    expect(f.controls.submissions).toBe(0);
    const task=(await read()).tasks[0]!;
    expect(task.canRetry).toBe(false);
    expect(task.stageLabel).toContain('人工核对');
  });
  test("groups production shots under their project and never exposes connection secrets", async () => {
    const f = await setup();
    writeFileSync(join(f.project.directory, "production.json"), JSON.stringify({ projectId: f.project.id, canvasId: "fixture-canvas", title: "咖啡广告", status: "generating", stage: "生成镜头 1", createdAt: 12345, updatedAt: 12346, progress: 0,
      shots: [{ id: "shot-1", number: 1, title: "产品特写", status: "running", jobId: f.job.id, promptId: "fixture-video", input: { prompt: "咖啡", duration: 15 } }], merge: { status: "pending" } }));
    const data = await until(data => data.tasks[0]?.progress?.step === 18);
    expect(data.tasks).toHaveLength(1); expect(data.tasks[0]!.kind).toBe("production");
    expect(data.tasks[0]!.completedShots).toBe(0); expect(data.tasks[0]!.totalShots).toBe(1);
    expect(JSON.stringify(data)).not.toContain("routeSnapshot"); expect(JSON.stringify(data)).not.toContain("baseUrl");
    expect(JSON.stringify(data)).not.toContain("client_id");
  }, 10000);
});
