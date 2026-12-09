import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { copySingleShotOutput, createProductionManager, type ProductionShot } from "../src/production";

const temporaryDirectories: string[] = [];
afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

describe("project production", () => {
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
            label: "视频 2", shotId: "shot-2", shotNumber: 2, status: "done",
            videoPrompt: "第二镜头的最新画布提示词", params: { ratio: "9:16", duration: 10, fps: 24 },
            url: "/api/model/output?filename=second.mp4&subfolder=H3-Video&type=output",
          },
        },
        {
          type: "videoGeneration",
          data: {
            label: "视频 1", shotId: "shot-1", shotNumber: 1, status: "idle",
            videoPrompt: "第一镜头的最新画布提示词", params: { ratio: "9:16", duration: 5, fps: 24 },
            referenceImageUrl: "/uploads/character.png", referenceImageName: "角色定妆.png",
          },
        },
        { type: "videoMerge", data: { label: "合并成片", status: "idle" } },
      ],
      meta: { storyboard: { title: "测试分镜", ratio: "16:9", shots: [] } },
    }), "utf8");

    const manager = createProductionManager({
      findProject: (id) => id === project.id ? project : null,
      findCanvas: (id) => id === canvas.id ? canvas : null,
      touch: () => undefined,
    });
    const state = manager.create(project, canvas);

    expect(state.shots.map((shot) => shot.id)).toEqual(["shot-1", "shot-2"]);
    expect(state.shots[0]?.input).toMatchObject({ prompt: "第一镜头的最新画布提示词", ratio: "9:16", duration: 5, fps: 24 });
    expect(state.shots[0]).toMatchObject({ referenceImageUrl: "/uploads/character.png", referenceImageName: "角色定妆.png" });
    expect(state.shots[1]).toMatchObject({ status: "done", file: { filename: "second.mp4", subfolder: "H3-Video" } });
    expect(state.progress).toBe(43);
    expect(manager.summary(project)).toMatchObject({ completedShots: 1, totalShots: 2, progress: 43 });

    const saved = JSON.parse(readFileSync(canvas.file, "utf8")) as { nodes: Array<{ type: string; data: Record<string, unknown> }> };
    const videoNodes = saved.nodes.filter((node) => node.type === "videoGeneration");
    expect(videoNodes.every((node) => node.data.productionManaged === true)).toBe(true);
    expect(saved.nodes.find((node) => node.type === "videoMerge")?.data).toMatchObject({ status: "idle", progress: 43 });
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
});
