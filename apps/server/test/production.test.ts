import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { copySingleShotOutput, createProductionManager, type ProductionShot } from "../src/modules/production/production";
import { writeProjectAsset } from "../src/modules/project/projectAssets";

const temporaryDirectories: string[] = [];
const originalH3Url = process.env.H3_BASE_URL;
let comfyServer: ReturnType<typeof Bun.serve> | undefined;

test('pausing while production prepares a media request prevents its dispatch', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'h3-production-dispatch-')); temporaryDirectories.push(directory);
  const project = { id: 'guard-project', name: 'Guard', directory };
  const canvas = { id: 'guard-canvas', file: join(directory, 'canvas.json') };
  writeFileSync(canvas.file, JSON.stringify({ nodes: [{ id: 'video', type: 'videoGeneration', data: {
    shotId: 'shot', videoPrompt: 'paper boat', modelId: 'cloud', targetDuration: 5, params: { duration: 5 }
  } }], edges: [] }));
  let entered!: () => void, release!: () => void, posts = 0;
  const ready = new Promise<void>(resolve => { entered = resolve; });
  const waiting = new Promise<void>(resolve => { release = resolve; });
  const media = { submit: async (_input: unknown, control?: { beforeDispatch?: () => void }) => {
    entered(); await waiting; control?.beforeDispatch?.(); posts++;
    return { jobId: 'never', status: 'failed', assets: [] };
  }, findByRequestId: () => undefined };
  const manager = createProductionManager({ findProject: () => project, findCanvas: () => canvas, touch() {},
    media: media as never, resolveModel: () => ({ id: 'cloud', duration: 5 }) });
  manager.start(project, canvas);
  await ready; manager.pause(project, true); release();
  for (let i = 0; i < 100 && manager.hasPendingWork(); i++) await Bun.sleep(5);
  expect(posts).toBe(0);
  expect(manager.read(project)?.status).toBe('paused');
});

test('production resolves current ordered canvas images and text, and retry retains those inputs', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'h3-production-inputs-')); temporaryDirectories.push(directory);
  const project = { id: 'project', name: 'References', directory }, canvas = { id: 'canvas', file: join(directory, 'canvas.json') };
  const doc = { nodes: [
    { id: 'first', type: 'image', data: { label: 'first', url: '/first.png' } },
    { id: 'last', type: 'image', data: { label: 'last', url: '/last.png' } },
    { id: 'text', type: 'text', data: { label: 'motion', text: 'slow pan' } },
    { id: 'video', type: 'videoGeneration', data: { shotId: 'shot', videoPrompt: 'person', referenceMode: 'live', referenceOrder: ['["last","image"]', '["first","image"]'], params: { duration: 5 } } },
  ], edges: [
    { source: 'first', sourceHandle: 'image', target: 'video', targetHandle: 'image' },
    { source: 'last', sourceHandle: 'image', target: 'video', targetHandle: 'image' },
    { source: 'text', sourceHandle: 'text', target: 'video', targetHandle: 'prompt' },
  ] };
  writeFileSync(canvas.file, JSON.stringify(doc));
  const requests: any[] = [], jobs = new Map<string, any>();
  const media = { submit: async (input: any) => { requests.push(input); const job = { jobId: `job-${requests.length}`, status: 'failed', error: 'fixture stop', assets: [] }; jobs.set(job.jobId, job); return job; }, get: (id: string) => jobs.get(id), refresh: async (id: string) => jobs.get(id) };
  const manager = createProductionManager({ findProject: () => project, findCanvas: () => canvas, touch() {}, media: media as never, resolveModel: () => ({ id: 'cloud', duration: 5 }) });
  manager.start(project, canvas);
  for (let i = 0; i < 100 && manager.hasPendingWork(); i++) await Bun.sleep(20);
  expect(requests[0]).toMatchObject({ firstFrame: { url: '/last.png' }, lastFrame: { url: '/first.png' }, freezeReferences: true });
  expect(requests[0].prompt).toContain('slow pan');
  doc.nodes[0]!.data.url = '/changed.png'; writeFileSync(canvas.file, JSON.stringify(doc));
  manager.retry(project);
  for (let i = 0; i < 100 && manager.hasPendingWork(); i++) await Bun.sleep(20);
  expect(requests).toHaveLength(2);
  expect(requests[1].lastFrame).toEqual(requests[0].lastFrame);
  expect(requests[1].clientRequestId).not.toBe(requests[0].clientRequestId);
});

test("retrying a confirmed failed media job creates a new request instead of reusing the failed job", async () => {
  const directory = mkdtempSync(join(tmpdir(), "h3-production-retry-"));
  temporaryDirectories.push(directory);
  const project = { id: "retry-project", name: "Retry", directory };
  const canvas = { id: "retry-canvas", file: join(directory, "canvas.json") };
  writeFileSync(canvas.file, JSON.stringify({ nodes: [{ id: "video", type: "videoGeneration", data: { shotId: "shot-1", shotNumber: 1, videoPrompt: "paper boat", modelId: "managed-h3", targetDuration: 5, params: { duration: 5 } } }], edges: [], meta: { storyboard: { shots: [] } } }));
  const requests: string[] = [];
  const jobs = new Map<string, any>();
  const media = {
    submit: async (input: {clientRequestId:string}) => {
      requests.push(input.clientRequestId);
      const job = { jobId: `job-${requests.length}`, status: "failed", error: "local service stopped", assets: [] };
      jobs.set(job.jobId, job); return job;
    },
    refresh: async (id: string) => jobs.get(id),
    get: (id: string) => jobs.get(id),
  };
  const manager = createProductionManager({ findProject: () => project, findCanvas: () => canvas, touch() {}, media: media as never, resolveModel: () => ({ id: "managed-h3", duration: 5 }) });
  manager.start(project, canvas);
  for (let i = 0; i < 100 && manager.hasPendingWork(); i++) await Bun.sleep(20);
  expect(manager.read(project)?.status).toBe("failed");
  manager.retry(project);
  for (let i = 0; i < 100 && manager.hasPendingWork(); i++) await Bun.sleep(20);
  expect(requests).toHaveLength(2);
  expect(requests[1]).not.toBe(requests[0]);
});

test("retry resumes at the failed shot, keeps completed media, and rejects duplicate and stale retry requests", async () => {
  const directory = mkdtempSync(join(tmpdir(), "h3-production-resume-"));
  temporaryDirectories.push(directory);
  const project = { id: "retry-project", name: "Retry", directory };
  const canvas = { id: "retry-canvas", file: join(directory, "canvas.json") };
  writeFileSync(canvas.file, JSON.stringify({ nodes: [], edges: [] }));
  const bytes = Buffer.from("0000ftypisom-completed-shot");
  const first = await writeProjectAsset(directory, canvas.id, "node-1", "first.mp4", bytes);
  const second = await writeProjectAsset(directory, canvas.id, "node-2", "second.mp4", bytes);
  const url = (path: string) => `/api/projects/${project.id}/assets?path=${encodeURIComponent(path)}`;
  const shots = [
    { id: "shot-1", nodeId: "node-1", number: 1, title: "已完成", status: "done", url: url(first), versions: [{ id: "original", url: url(first) }], input: { prompt: "first", duration: 5 } },
    { id: "shot-2", nodeId: "node-2", number: 2, title: "失败镜头", status: "failed", jobId: "old-failed", error: "Unknown error", input: { prompt: "second", duration: 5 } },
    { id: "shot-3", nodeId: "node-3", number: 3, title: "后续镜头", status: "pending", input: { prompt: "third", duration: 5 } },
  ];
  writeFileSync(join(directory, "production.json"), JSON.stringify({ projectId: project.id, canvasId: canvas.id, title: "Retry", status: "failed", shots, merge: { status: "pending" }, createdAt: 100, updatedAt: 200, progress: 28 }));
  const requests: Array<{ nodeId: string; clientRequestId: string }> = [];
  const jobs = new Map<string, any>([["old-failed", { jobId: "old-failed", status: "failed", error: "Unknown error", assets: [] }]]);
  const media = {
    submit: async (input: { nodeId: string; clientRequestId: string }) => {
      requests.push(input);
      // Fail the last mock shot so this test exercises the queue without invoking FFmpeg merging.
      const job = { jobId: `retry-${requests.length}`, modelId: "mock", status: input.nodeId === "node-2" ? "succeeded" : "failed", assets: input.nodeId === "node-2" ? [{ url: url(second) }] : [], error: input.nodeId === "node-3" ? "mock last-shot failure" : undefined };
      jobs.set(job.jobId, job); return job;
    },
    get: (id: string) => jobs.get(id), refresh: async (id: string) => jobs.get(id),
  };
  const manager = createProductionManager({ findProject: () => project, findCanvas: () => canvas, touch() {}, media: media as never,
    extractTailFrame: async (_source, target) => writeFileSync(target, Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) });
  manager.retry(project, 200);
  expect(() => manager.retry(project, 200)).toThrow("请勿重复重试");
  for (let i = 0; i < 150 && manager.hasPendingWork(); i++) await Bun.sleep(20);
  expect(requests.map(request => request.nodeId)).toEqual(["node-2", "node-3"]);
  const state = manager.read(project)!;
  expect(state.shots[0]).toMatchObject({ status: "done", url: url(first), versions: shots[0]!.versions });
  expect(readFileSync(join(directory, first))).toEqual(bytes);
  expect(state.shots[1]).toMatchObject({ status: "done", url: url(second), previousJobIds: ["old-failed"] });
  expect(jobs.get("old-failed").status).toBe("failed");
  expect(() => manager.retry(project, 200)).toThrow("任务状态已更新");
  expect(requests).toHaveLength(2);
});
afterEach(() => {
  comfyServer?.stop(true);
  comfyServer = undefined;
  if (originalH3Url === undefined) delete process.env.H3_BASE_URL;
  else process.env.H3_BASE_URL = originalH3Url;
  for (const directory of temporaryDirectories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

describe("project production", () => {
  test("assistant production only selects and synchronizes its own shots and merge node on a mixed canvas", () => {
    const directory = mkdtempSync(join(tmpdir(), "h3-assistant-production-scope-"));
    temporaryDirectories.push(directory);
    const canvas = { id: "canvas", file: join(directory, "canvas.json") };
    const project = { id: "project", name: "Mixed canvas", directory };
    const clip = (name: string) => `/api/model/output?filename=${name}.mp4&subfolder=H3-Video&type=output`;
    const manualNodes = [
      { id: "manual-video", type: "videoGeneration", position: { x: 100, y: 200 }, data: {
        shotId: "manual-shot", status: "done", videoPrompt: "manual prompt", url: clip("manual"),
        productionManaged: false, tailFrameCandidateUrl: "/manual-tail.png", params: { duration: 5 },
      } },
      { id: "manual-merge", type: "videoMerge", data: { label: "Manual cut", status: "done", url: clip("manual-cut"), shotOrder: ["manual-shot"] } },
      { id: "note", type: "text", data: { text: "Keep this note" } },
    ];
    const document = {
      nodes: [...manualNodes,
        { id: "assistant-video-1", type: "videoGeneration", data: { agentManaged: true, shotId: "assistant-1", shotNumber: 1, status: "done", videoPrompt: "first", url: clip("first"), params: { duration: 5 } } },
        { id: "assistant-video-2", type: "videoGeneration", data: { agentManaged: true, shotId: "assistant-2", shotNumber: 2, status: "done", videoPrompt: "second", url: clip("second"), params: { duration: 5 } } },
        { id: "assistant-merge", type: "videoMerge", data: { agentManaged: true, label: "Assistant cut", agentOutput: { width: 1280, height: 720, fps: 24 } } },
      ],
      edges: [{ id: "manual-link", source: "manual-video", target: "manual-merge" }],
      meta: { agentProject: { projectId: project.id }, storyboard: { title: "Manual storyboard", shots: [{ id: "manual-shot", videoPrompt: "manual" }] } },
    };
    writeFileSync(canvas.file, JSON.stringify(document));
    const manager = createProductionManager({ findProject: () => project, findCanvas: () => canvas, touch() {} });
    const scope = { shotIds: ["assistant-2", "assistant-1"], mergeNodeId: "assistant-merge", output: { width: 720, height: 1280, fps: 30 } };
    const state = manager.create(project, canvas, undefined, scope);
    expect(state.shots.map(shot => shot.id)).toEqual(scope.shotIds);
    expect(state.shots.every(shot => shot.status === "done")).toBe(true);
    expect(state.agentOutput).toEqual(scope.output);
    expect(manager.read(project)?.canvasScope).toEqual({ shotIds: scope.shotIds, mergeNodeId: scope.mergeNodeId });
    let saved = JSON.parse(readFileSync(canvas.file, "utf8"));
    expect(saved.nodes.slice(0, manualNodes.length)).toEqual(manualNodes);
    expect(saved.edges).toEqual(document.edges);
    expect(saved.meta).toEqual(document.meta);
    expect(saved.nodes.find((node: any) => node.id === scope.mergeNodeId).data.shotOrder).toEqual(scope.shotIds);

    state.status = "done";
    state.merge = { status: "done", output: clip("assistant-cut") };
    manager.syncCanvas(canvas, state);
    saved = JSON.parse(readFileSync(canvas.file, "utf8"));
    expect(saved.nodes.slice(0, manualNodes.length)).toEqual(manualNodes);
    expect(saved.nodes.find((node: any) => node.id === scope.mergeNodeId).data.url).toBe(clip("assistant-cut"));
    expect(() => manager.create(project, canvas, undefined, { ...scope, shotIds: ["assistant-1", "missing"] })).toThrow("助手合成目标");
    expect(() => manager.create(project, canvas, undefined, { ...scope, shotIds: ["assistant-1", "assistant-1"] })).toThrow("助手合成目标");
    expect(JSON.parse(readFileSync(canvas.file, "utf8"))).toEqual(saved);
    const managedNodes = saved.nodes.slice(manualNodes.length);
    const ordinary = manager.create(project, canvas);
    expect(ordinary.shots.map(shot => shot.id)).toEqual(["manual-shot"]);
    expect(ordinary.canvasScope).toEqual({ shotIds: ["manual-shot"], mergeNodeId: "manual-merge" });
    expect(ordinary.agentOutput).toBeUndefined();
    expect(JSON.parse(readFileSync(canvas.file, "utf8")).nodes.slice(manualNodes.length)).toEqual(managedNodes);
  });

  test("ordinary canvas keeps its selected portrait delivery ratio and framing on the production state", () => {
    const directory = mkdtempSync(join(tmpdir(), "h3-production-format-"));
    temporaryDirectories.push(directory);
    const project = { id: "format-project", name: "Portrait", directory };
    const canvas = { id: "canvas", file: join(directory, "canvas.json") };
    writeFileSync(canvas.file, JSON.stringify({ nodes: [
      { id: "shot", type: "videoGeneration", data: { shotId: "shot-1", videoPrompt: "sample", targetDuration: 5,
        params: { ratio: "16:9", duration: 5 }, videoFit: "contain", cropX: 0.2, cropY: 0.7 } },
      { id: "merge", type: "videoMerge", data: { outputRatio: "9:16", videoFit: "cover" } },
    ], edges: [] }));
    const manager = createProductionManager({ findProject: () => project, findCanvas: () => canvas, touch() {} });
    const state = manager.create(project, canvas);
    expect(state.agentOutput).toEqual({ width: 720, height: 1280, fps: 24 });
    expect(state.shots[0]?.framing).toEqual({ fitMode: "contain", cropX: 0.2, cropY: 0.7 });
    const saved = JSON.parse(readFileSync(canvas.file, "utf8"));
    expect(saved.nodes.find((node: any) => node.id === "merge").data.deliveryOutput).toEqual(state.agentOutput);
  });

  test("an existing agent canvas uses its saved output size and respects an edited delivery ratio", () => {
    const directory = mkdtempSync(join(tmpdir(), "h3-agent-format-"));
    temporaryDirectories.push(directory);
    const project = { id: "agent-format-project", name: "Agent", directory };
    const canvas = { id: "canvas", file: join(directory, "canvas.json") };
    const document = { nodes: [
      { id: "shot", type: "videoGeneration", data: { shotId: "shot-1", videoPrompt: "sample", targetDuration: 5,
        params: { ratio: "9:16", duration: 5 }, videoFit: "cover" } },
      { id: "merge", type: "videoMerge", data: { agentOutput: { width: 768, height: 1366, fps: 24 } } },
    ], meta: { agentProject: true }, edges: [] };
    writeFileSync(canvas.file, JSON.stringify(document));
    const manager = createProductionManager({ findProject: () => project, findCanvas: () => canvas, touch() {} });
    expect(manager.create(project, canvas).agentOutput).toEqual({ width: 768, height: 1366, fps: 24 });
    document.nodes[1]!.data.outputRatio = "16:9";
    writeFileSync(canvas.file, JSON.stringify(document));
    expect(manager.create(project, canvas).agentOutput).toEqual({ width: 1280, height: 720, fps: 24 });
  });

  test("builds an ordered queue from the edited canvas, reuses completed shots, and syncs node status", () => {
    const directory = mkdtempSync(join(tmpdir(), "h3-production-"));
    temporaryDirectories.push(directory);
    const canvas = { id: "canvas-1", file: join(directory, "canvas.json") };
    const project = { id: "project-1", name: "测试项目", directory };
    writeFileSync(canvas.file, JSON.stringify({
      nodes: [
        {
          type: "videoGeneration",
          data: {
            label: "视频 2", shotId: "shot-2", shotNumber: 1, status: "done",
            videoPrompt: "第二镜头的最新画布提示词", params: { ratio: "9:16", duration: 10, fps: 24 },
            url: "/api/model/output?filename=second.mp4&subfolder=H3-Video&type=output",
            referenceImageUrl: "/uploads/second-locked.png", referenceImageName: "第二镜锁定参考.png",
            referenceSourceType: "imageNode", referenceImageSourceNodeId: "image-second",
            referenceImageSourceUrl: "/uploads/second-source.png", referenceImageLockedAt: 123,
          },
        },
        {
          type: "videoGeneration",
          data: {
            label: "视频 1", shotId: "shot-1", shotNumber: 2, status: "idle",
            videoPrompt: "第一镜头的最新画布提示词", effectiveVideoPrompt: "包含旧人物设定的缓存完整提示词",
            storyBeat: "最新剧情推进", startState: "最新开始状态", action: "最新动作", endState: "最新结束状态",
            overlayText: "后期标题", audioCue: "清脆提示音", transition: "闪白",
            params: { ratio: "9:16", duration: 5, fps: 24 },
            targetDuration: 3,
            referenceImageUrl: "/uploads/character.png", referenceImageName: "角色定妆.png",
          },
        },
        { type: "videoMerge", data: { label: "合并成片", status: "idle", shotOrder: ["shot-2", "shot-1"] } },
      ],
      meta: { storyboard: {
        title: "测试分镜", ratio: "16:9",
        storyBible: { premise: "当前故事主线", characters: "当前人物设定", setting: "当前场景设定", visualRules: "当前视觉规则" },
        shots: [
          { id: "shot-1", title: "正式镜头 1", videoPrompt: "第一镜头的旧元数据提示词", effectiveVideoPrompt: "第一镜头的旧完整提示词", duration: 3, targetDuration: 3 },
          { id: "shot-2", title: "正式镜头 2", videoPrompt: "第二镜头的旧元数据提示词", effectiveVideoPrompt: "第二镜头的旧完整提示词", duration: 10, targetDuration: 10 },
        ],
      } },
    }), "utf8");

    const manager = createProductionManager({
      findProject: (id) => id === project.id ? project : null,
      findCanvas: (id) => id === canvas.id ? canvas : null,
      touch: () => undefined,
    });
    const state = manager.create(project, canvas);

    expect(state.shots.map((shot) => shot.id)).toEqual(["shot-2", "shot-1"]);
    const shot1 = state.shots.find((shot) => shot.id === "shot-1")!;
    const shot2 = state.shots.find((shot) => shot.id === "shot-2")!;
    expect(shot1.input).toMatchObject({ ratio: "9:16", duration: 5, fps: 24 });
    expect(shot1.input.prompt).toContain("人物统一设定：当前人物设定");
    expect(shot1.input.prompt).toContain("本镜头动作：最新动作");
    expect(shot1.input.prompt).toContain("生成内容：第一镜头的最新画布提示词");
    expect(shot1.input.prompt).toContain("声音设计提示（后期音轨）：清脆提示音");
    expect(shot1.input.prompt).not.toContain("旧人物设定");
    expect(shot1.targetDuration).toBe(3);
    expect(shot1).toMatchObject({ referenceImageUrl: "/uploads/character.png", referenceImageName: "角色定妆.png" });
    expect(shot2).toMatchObject({
      referenceImageUrl: "/uploads/second-locked.png", referenceSourceType: "imageNode",
      referenceImageSourceNodeId: "image-second", referenceImageSourceUrl: "/uploads/second-source.png", referenceImageLockedAt: 123,
    });
    expect(shot2).toMatchObject({ status: "done", file: { filename: "second.mp4", subfolder: "H3-Video" } });
    expect(state.progress).toBe(43);
    expect(manager.summary(project)).toMatchObject({ completedShots: 1, totalShots: 2, progress: 43 });

    const saved = JSON.parse(readFileSync(canvas.file, "utf8")) as { nodes: Array<{ type: string; data: Record<string, unknown> }> };
    const videoNodes = saved.nodes.filter((node) => node.type === "videoGeneration");
    expect(videoNodes.every((node) => node.data.productionManaged === true)).toBe(true);
    expect(saved.nodes.find((node) => node.type === "videoMerge")?.data).toMatchObject({ status: "idle", progress: 43, shotOrder: ["shot-2", "shot-1"] });

    shot1.tailFrameUrl = "/api/projects/project-1/production/shots/shot-1/tail-frame?v=456";
    shot1.tailFrameCreatedAt = 456;
    shot1.url = "/api/model/output?filename=first.mp4&subfolder=H3-Video&type=output";
    shot1.tailFrameSourceUrl = shot1.url;
    manager.syncCanvas(canvas, state);
    const withCandidate = JSON.parse(readFileSync(canvas.file, "utf8")) as { nodes: Array<{ type: string; data: Record<string, unknown> }> };
    const second = withCandidate.nodes.find((node) => node.data.shotId === "shot-2")?.data;
    expect(second).toMatchObject({
      referenceImageUrl: "/uploads/second-locked.png",
      tailFrameCandidateUrl: "/api/projects/project-1/production/shots/shot-1/tail-frame?v=456",
      tailFrameCandidateFromShotId: "shot-1",
    });

    const recovered = createProductionManager({ findProject: () => project, findCanvas: () => canvas, touch: () => undefined }).read(project);
    expect(recovered?.shots.find((shot) => shot.id === "shot-2")).toMatchObject({
      referenceImageUrl: "/uploads/second-locked.png", referenceImageSourceNodeId: "image-second",
    });
  });

  test("copies a single completed shot straight to the final MP4 without invoking FFmpeg", async () => {
    const directory = mkdtempSync(join(tmpdir(), "h3-single-shot-"));
    temporaryDirectories.push(directory);
    const target = join(directory, "production", "final.mp4");
    const shot: ProductionShot = {
      id: "shot-1", number: 1, title: "镜头 1", input: { prompt: "一个镜头", duration: 5, fps: 24 },
      status: "done", file: { filename: "single.mp4", subfolder: "H3-Video", type: "output" },
    };
    let outputCalls = 0;
    await copySingleShotOutput({
      output: async () => {
        outputCalls += 1;
        return new Response(new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112]));
      },
    }, shot, target);

    expect(outputCalls).toBe(1);
    expect(readFileSync(target)).toEqual(Buffer.from([0, 0, 0, 24, 102, 116, 121, 112]));
  });

  test("labels a one-shot production node as final output", () => {
    const directory = mkdtempSync(join(tmpdir(), "h3-single-node-"));
    temporaryDirectories.push(directory);
    const canvas = { id: "canvas-1", file: join(directory, "canvas.json") };
    const project = { id: "project-1", name: "单镜头", directory };
    writeFileSync(canvas.file, JSON.stringify({
      nodes: [
        { type: "videoGeneration", data: { label: "视频 1", shotId: "shot-1", shotNumber: 1, videoPrompt: "单镜头画面" } },
        { type: "videoMerge", data: { label: "合并成片", totalShots: 1 } },
      ],
      meta: { storyboard: { title: "单镜头分镜", ratio: "16:9", shots: [] } },
    }), "utf8");
    const manager = createProductionManager({
      findProject: (id) => id === project.id ? project : null,
      findCanvas: (id) => id === canvas.id ? canvas : null,
      touch: () => undefined,
    });

    manager.create(project, canvas);

    const saved = JSON.parse(readFileSync(canvas.file, "utf8")) as { nodes: Array<{ type: string; data: Record<string, unknown> }> };
    expect(saved.nodes.find((node) => node.type === "videoMerge")?.data).toMatchObject({ label: "成片输出", totalShots: 1 });
  });

  test('uses the chosen resolution for the generated shot and final film', () => {
    const directory = mkdtempSync(join(tmpdir(), 'h3-production-resolution-'));
    temporaryDirectories.push(directory);
    const project = { id: 'resolution-project', name: '分辨率', directory };
    const canvas = { id: 'resolution-canvas', file: join(directory, 'canvas.json') };
    writeFileSync(canvas.file, JSON.stringify({
      nodes: [
        { id: 'video', type: 'videoGeneration', data: { shotId: 'shot-1', videoPrompt: '海边', params: { ratio: '16:9', duration: 5, resolution: '720p' } } },
        { id: 'merge', type: 'videoMerge', data: { outputRatio: '16:9', outputResolution: '1080p' } },
      ], edges: [], meta: { storyboard: { title: '海边', ratio: '16:9', shots: [] } },
    }));
    const manager = createProductionManager({ findProject: () => project, findCanvas: () => canvas, touch: () => undefined,
      resolveModel: (_id, _projectId, _duration, _requested, params) => ({ id: 'video-model', duration: 5, resolution: params?.resolution }) });
    const state = manager.create(project, canvas);
    expect(state.shots[0]?.input.resolution).toBe('720p');
    expect(state.agentOutput).toEqual({ width: 1920, height: 1080, fps: 24 });
    expect(state.shots[0]?.modelId).toBe('video-model');
  });

  test("rejects a final-cut duration longer than the generated clip", () => {
    const directory = mkdtempSync(join(tmpdir(), "h3-invalid-duration-"));
    temporaryDirectories.push(directory);
    const canvas = { id: "canvas-1", file: join(directory, "canvas.json") };
    const project = { id: "project-1", name: "错误时长", directory };
    writeFileSync(canvas.file, JSON.stringify({
      nodes: [{ type: "videoGeneration", data: { shotId: "shot-1", shotNumber: 1, videoPrompt: "单镜头画面", targetDuration: 8, params: { duration: 5 } } }],
      meta: { storyboard: { title: "错误时长", ratio: "16:9", shots: [] } },
    }), "utf8");
    const manager = createProductionManager({ findProject: () => project, findCanvas: () => canvas, touch: () => undefined });
    expect(() => manager.create(project, canvas)).toThrow("成片时长超过模型生成时长");
  });

  test("accepts an eight-second final cut when the selected history version is ten seconds", () => {
    const directory = mkdtempSync(join(tmpdir(), "h3-history-duration-"));
    temporaryDirectories.push(directory);
    const canvas = { id: "canvas-1", file: join(directory, "canvas.json") };
    const project = { id: "project-1", name: "历史选片", directory };
    const shortUrl = "/api/model/output?filename=short.mp4&subfolder=H3-Video&type=output";
    const longUrl = "/api/model/output?filename=long.mp4&subfolder=H3-Video&type=output";
    writeFileSync(canvas.file, JSON.stringify({
      nodes: [{ type: "videoGeneration", data: {
        shotId: "shot-1", shotNumber: 1, status: "done", videoPrompt: "单镜头画面", targetDuration: 8,
        params: { duration: 5 }, url: longUrl, selectedVideoVersionId: "long",
        videoVersions: [
          { id: "short", url: shortUrl, createdAt: 1, prompt: "短版", model: "minimax-h3-local", params: { duration: 5 }, source: "production" },
          { id: "long", url: longUrl, createdAt: 2, prompt: "长版", model: "minimax-h3-local", params: { duration: 10 }, source: "production" },
        ],
      } }],
      meta: { storyboard: { title: "历史选片", ratio: "16:9", shots: [] } },
    }), "utf8");
    const manager = createProductionManager({ findProject: () => project, findCanvas: () => canvas, touch: () => undefined });
    const state = manager.create(project, canvas);
    expect(state.shots[0]).toMatchObject({ status: "done", targetDuration: 8, selectedVersionId: "long", url: longUrl });
    expect(state.shots[0]?.input.duration).toBe(5);
    const saved = JSON.parse(readFileSync(canvas.file, "utf8"));
    saved.nodes[0].data.selectedVideoVersionId = "short";
    saved.nodes[0].data.url = shortUrl;
    writeFileSync(canvas.file, JSON.stringify(saved), "utf8");
    expect(() => manager.create(project, canvas)).toThrow("成片保留时长超过所选历史版本的生成时长");
  });

  test("regenerates only the requested shot, preserves old takes, and does not merge automatically", async () => {
    const directory = mkdtempSync(join(tmpdir(), "h3-regenerate-shot-"));
    temporaryDirectories.push(directory);
    const canvas = { id: "canvas-1", file: join(directory, "canvas.json") };
    const project = { id: "project-1", name: "单镜重生成", directory };
    const firstUrl = "/api/model/output?filename=first-old.mp4&subfolder=H3-Video&type=output";
    const secondUrl = "/api/model/output?filename=second-old.mp4&subfolder=H3-Video&type=output";
    const take = (id: string, url: string, prompt: string) => ({ id, url, createdAt: 1, prompt, model: "minimax-h3-local", params: { duration: 5 }, source: "production" });
    writeFileSync(canvas.file, JSON.stringify({
      nodes: [
        { type: "videoGeneration", data: { shotId: "shot-1", shotNumber: 1, status: "done", videoPrompt: "只重新生成第一镜", params: { duration: 5 }, url: firstUrl, selectedVideoVersionId: "first-old", videoVersions: [take("first-old", firstUrl, "第一镜旧版")] } },
        { type: "videoGeneration", data: { shotId: "shot-2", shotNumber: 2, status: "done", videoPrompt: "不要重新生成第二镜", params: { duration: 5 }, url: secondUrl, selectedVideoVersionId: "second-old", videoVersions: [take("second-old", secondUrl, "第二镜旧版")] } },
        { type: "videoMerge", data: { shotOrder: ["shot-1", "shot-2"] } },
      ],
      meta: { storyboard: { title: "单镜重生成", ratio: "16:9", shots: [] } },
    }), "utf8");
    const submitted: string[] = [];
    let sequence = 0;
    const client = {
      submitVideo: async (input: { prompt: string }, _signal?: AbortSignal, promptId?: string) => {
        submitted.push(input.prompt);
        return { promptId: promptId || `new-take-${++sequence}` };
      },
      videoStatus: async (promptId: string) => ({ promptId, status: "done" as const, file: { filename: `${promptId}.mp4`, subfolder: "H3-Video", type: "output" } }),
      output: async () => new Response(new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112])),
    } as never;
    const manager = createProductionManager({
      findProject: () => project, findCanvas: () => canvas, touch: () => undefined,
      createClient: () => client,
      extractTailFrame: async (_source, target) => writeFileSync(target, new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0])),
    });
    manager.regenerateShot(project, canvas, "shot-1");
    const deadline = Date.now() + 4_500;
    while (manager.read(project)?.status !== "done" && Date.now() < deadline) await new Promise((resolveDelay) => setTimeout(resolveDelay, 10));
    const state = manager.read(project)!;
    const first = state.shots.find((shot) => shot.id === "shot-1")!;
    const second = state.shots.find((shot) => shot.id === "shot-2")!;
    expect(submitted).toHaveLength(1);
    expect(submitted[0]).toContain("只重新生成第一镜");
    expect(first.versions?.some((version) => version.id === "first-old" && version.url === firstUrl)).toBe(true);
    expect(first.versions).toHaveLength(2);
    expect(first.selectedVersionId).not.toBe("first-old");
    expect(second).toMatchObject({ status: "done", selectedVersionId: "second-old", url: secondUrl });
    expect(second.versions).toHaveLength(1);
    expect(state).toMatchObject({ status: "done", regenerateShotId: "shot-1", merge: { status: "pending" } });
    expect(state.stage).toContain("新版本已完成");
    expect(existsSync(join(directory, "production", "final.mp4"))).toBe(false);
  });

  test("recovers a failed shot with an accepted prompt ID by querying instead of submitting again", async () => {
    const directory = mkdtempSync(join(tmpdir(), "h3-recover-failed-shot-"));
    temporaryDirectories.push(directory);
    const canvas = { id: "canvas-1", file: join(directory, "canvas.json") };
    const project = { id: "project-1", name: "恢复已提交任务", directory };
    writeFileSync(canvas.file, JSON.stringify({
      nodes: [{ type: "videoGeneration", data: { shotId: "shot-1", shotNumber: 1, status: "failed", promptId: "accepted-job", videoPrompt: "恢复原任务", params: { duration: 5 } } }],
      meta: { storyboard: { title: "恢复任务", ratio: "16:9", shots: [] } },
    }), "utf8");
    let submitCalls = 0;
    const queries: string[] = [];
    const client = {
      submitVideo: async () => { submitCalls += 1; return { promptId: "unexpected-duplicate" }; },
      videoStatus: async (promptId: string) => {
        queries.push(promptId);
        return { promptId, status: "done" as const, file: { filename: "recovered.mp4", subfolder: "H3-Video", type: "output" } };
      },
      output: async () => new Response(new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112])),
    } as never;
    const manager = createProductionManager({
      findProject: () => project, findCanvas: () => canvas, touch: () => undefined, createClient: () => client,
      extractTailFrame: async (_source, target) => writeFileSync(target, new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0])),
    });
    const state = manager.create(project, canvas);
    state.status = "failed";
    state.shots[0]!.status = "failed";
    writeFileSync(join(directory, "production.json"), JSON.stringify(state), "utf8");
    manager.retry(project);
    const deadline = Date.now() + 2_000;
    while (manager.read(project)?.status !== "done" && Date.now() < deadline) await new Promise((resolveDelay) => setTimeout(resolveDelay, 10));
    expect(submitCalls).toBe(0);
    expect(queries).toEqual(["accepted-job"]);
    expect(manager.read(project)).toMatchObject({ status: "done", shots: [{ status: "done", promptId: "accepted-job" }] });
  });

  test("continues the same accepted task through a temporary ComfyUI lock and SQLite busy error", async () => {
    const directory = mkdtempSync(join(tmpdir(), "h3-transient-production-"));
    temporaryDirectories.push(directory);
    const canvas = { id: "canvas-1", file: join(directory, "canvas.json") };
    const project = { id: "project-1", name: "临时锁", directory };
    writeFileSync(canvas.file, JSON.stringify({
      nodes: [{ type: "videoGeneration", data: {
        shotId: "shot-1", shotNumber: 1, status: "running", promptId: "test-job", videoPrompt: "海边镜头", params: { duration: 5 },
      } }],
      meta: { storyboard: { title: "临时锁", ratio: "16:9", shots: [] } },
    }), "utf8");

    let historyCalls = 0;
    let submitCalls = 0;
    comfyServer = Bun.serve({
      port: 0,
      fetch(request) {
        const path = new URL(request.url).pathname;
        if (path === "/history/test-job") {
          historyCalls += 1;
          if (historyCalls === 1) return new Response("database is locked", { status: 500 });
          return Response.json({ "test-job": {
            status: { completed: true, status_str: "success" },
            outputs: { "18": { videos: [{ filename: "result.mp4", subfolder: "H3-Video", type: "output" }] } },
          } });
        }
        if (path === "/queue") return Response.json({ queue_running: [[1, "test-job", {}]], queue_pending: [] });
        if (path === "/prompt") { submitCalls += 1; return Response.json({ prompt_id: "unexpected-duplicate" }); }
        if (path === "/view") return new Response(new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112]));
        return new Response("not found", { status: 404 });
      },
    });
    process.env.H3_BASE_URL = `http://127.0.0.1:${comfyServer.port}`;

    let busyCanvasLookup = false;
    const manager = createProductionManager({
      findProject: (id) => id === project.id ? project : null,
      findCanvas: (id) => {
        if (busyCanvasLookup) {
          busyCanvasLookup = false;
          throw new Error("database is locked");
        }
        return id === canvas.id ? canvas : null;
      },
      touch: () => { throw new Error("database is locked"); },
      extractTailFrame: async (_source, target) => {
        writeFileSync(target, new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0]));
      },
    });
    manager.create(project, canvas);
    busyCanvasLookup = true;
    manager.start(project, canvas);

    const deadline = Date.now() + 5_000;
    while (manager.read(project)?.status !== "done" && Date.now() < deadline) {
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 20));
    }

    expect(manager.read(project)).toMatchObject({
      status: "done",
      shots: [{ status: "done", promptId: "test-job", tailFrameUrl: expect.stringContaining("/shots/shot-1/tail-frame?v=") }],
    });
    expect(existsSync(manager.tailFrameFile(project, "shot-1"))).toBe(true);
    const recovered = createProductionManager({ findProject: () => project, findCanvas: () => canvas, touch: () => undefined }).read(project);
    expect(recovered?.shots[0]?.tailFrameUrl).toContain("/shots/shot-1/tail-frame?v=");
    expect(historyCalls).toBeGreaterThanOrEqual(2);
    expect(submitCalls).toBe(0);
  });

  test("stops a queued project by cancelling its persisted ComfyUI task and keeps it resumable", async () => {
    const directory = mkdtempSync(join(tmpdir(), "h3-stop-production-"));
    temporaryDirectories.push(directory);
    const canvas = { id: "canvas-1", file: join(directory, "canvas.json") };
    const project = { id: "project-1", name: "可停止项目", directory };
    writeFileSync(canvas.file, JSON.stringify({
      nodes: [{ type: "videoGeneration", data: { shotId: "shot-1", shotNumber: 1, status: "running", promptId: "stop-job", videoPrompt: "海边镜头", params: { duration: 5 } } }],
      meta: { storyboard: { title: "可停止项目", ratio: "16:9", shots: [] } },
    }), "utf8");
    let cancelled = false;
    comfyServer = Bun.serve({
      port: 0,
      fetch(request) {
        const path = new URL(request.url).pathname;
        if (path === "/system_stats") return Response.json({ system: { ram_total: 34_359_738_368 } });
        if (path === "/object_info") return Response.json({
          UNETLoader: { input: { required: { unet_name: [["minimax_h3_fl2va_dit_16g.safetensors"]] } } },
          CLIPLoader: { input: { required: { clip_name: [["qwen3vl_text_encoder.safetensors"]] } } },
          VAELoader: { input: { required: { vae_name: [["minimax_h3_video_vae_fp16.safetensors", "minimax_h3_audio_vae_fp32.safetensors"]] } } },
          MiniMaxH3MemoryEfficientSolAttentionPatch: {}, MiniMaxH3FusedModulation: {}, MiniMaxH3ChunkFeedForward: {}, EasyCache: {}, MiniMaxH3ImageToVideo: { input: { optional: { first_frame: ["IMAGE", {}] } } }, LoadImage: {}, RandomNoise: {}, BasicGuider: {}, KSamplerSelect: {}, BasicScheduler: {}, SamplerCustomAdvanced: {}, VAEDecode: {}, VAEDecodeAudio: {}, CreateVideo: {}, SaveVideo: {},
        });
        if (path === "/history/stop-job") return Response.json(cancelled ? {} : { "stop-job": { status: { completed: false, status_str: "running" } } });
        if (path === "/queue") return Response.json({ queue_running: cancelled ? [] : [[1, "stop-job", {}]], queue_pending: [] });
        if (path === "/prompt") return Response.json({ prompt_id: "unexpected-duplicate" });
        if (path === "/api/jobs/stop-job/cancel") { cancelled = true; return Response.json({ cancelled: true }); }
        return new Response("not found", { status: 404 });
      },
    });
    process.env.H3_BASE_URL = `http://127.0.0.1:${comfyServer.port}`;
    const manager = createProductionManager({ findProject: (id) => id === project.id ? project : null, findCanvas: (id) => id === canvas.id ? canvas : null, touch: () => undefined });
    manager.create(project, canvas);
    manager.start(project, canvas);
    expect(manager.isActive(project.id)).toBe(false);
    expect(manager.hasPendingWork()).toBe(true);
    const stopping = manager.stop(project);
    expect(stopping.status).toBe("stopping");
    const deadline = Date.now() + 5_000;
    while (manager.read(project)?.status !== "paused" && Date.now() < deadline) await new Promise((resolveDelay) => setTimeout(resolveDelay, 20));
    expect(cancelled).toBe(true);
    expect(manager.read(project)).toMatchObject({ status: "paused", stage: "制作已停止；已完成镜头已保留，可继续制作", shots: [{ status: "pending", submissionUncertain: false }] });
    expect(manager.read(project)?.shots[0]?.promptId).toBeUndefined();
  });

  test("keeps a failed cancellation in stopping state with its task ID and blocks resume", async () => {
    const directory = mkdtempSync(join(tmpdir(), "h3-stop-unconfirmed-"));
    temporaryDirectories.push(directory);
    const canvas = { id: "canvas-1", file: join(directory, "canvas.json") };
    const project = { id: "project-1", name: "取消未确认", directory };
    writeFileSync(canvas.file, JSON.stringify({
      nodes: [{ type: "videoGeneration", data: { shotId: "shot-1", shotNumber: 1, status: "running", promptId: "unconfirmed-job", videoPrompt: "海边镜头", params: { duration: 5 } } }],
      meta: { storyboard: { title: "取消未确认", ratio: "16:9", shots: [] } },
    }), "utf8");
    const previousTimeout = process.env.H3_CANCEL_TIMEOUT_MS;
    process.env.H3_CANCEL_TIMEOUT_MS = "200";
    comfyServer = Bun.serve({
      port: 0,
      fetch(request) {
        const path = new URL(request.url).pathname;
        if (path === "/api/jobs/unconfirmed-job/cancel") return new Response("ComfyUI unavailable", { status: 503 });
        if (path === "/history/unconfirmed-job") return new Response("ComfyUI unavailable", { status: 503 });
        if (path === "/queue") return new Response("ComfyUI unavailable", { status: 503 });
        return new Response("not found", { status: 404 });
      },
    });
    process.env.H3_BASE_URL = `http://127.0.0.1:${comfyServer.port}`;
    const manager = createProductionManager({ findProject: (id) => id === project.id ? project : null, findCanvas: (id) => id === canvas.id ? canvas : null, touch: () => undefined });
    manager.create(project, canvas);
    const state = manager.read(project)!;
    state.shots[0]!.status = "running";
    state.shots[0]!.promptId = "unconfirmed-job";
    state.status = "generating";
    writeFileSync(join(directory, "production.json"), JSON.stringify(state), "utf8");
    manager.stop(project);
    const deadline = Date.now() + 2_000;
    while (!manager.read(project)?.error && Date.now() < deadline) await new Promise((resolveDelay) => setTimeout(resolveDelay, 20));
    expect(manager.read(project)).toMatchObject({ status: "stopping", error: expect.any(String), shots: [{ status: "running", promptId: "unconfirmed-job" }] });
    expect(manager.isActive(project.id)).toBe(true);
    expect(() => manager.retry(project)).toThrow("仍在停止中");
    if (previousTimeout === undefined) delete process.env.H3_CANCEL_TIMEOUT_MS;
    else process.env.H3_CANCEL_TIMEOUT_MS = previousTimeout;
  });
});
