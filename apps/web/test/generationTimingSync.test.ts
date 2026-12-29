import {expect, test} from "bun:test";
import {generationDurationLabel} from "@h3-video/shared/generationTiming";
import {syncProductionNodes} from "../src/pages/canvas/productionSync";
import {syncVideoReworks} from "../src/pages/canvas/videoReworkSync";
import type {H3NodeData} from "../src/pages/canvas/nodeSpecs";
import type {ProductionState} from "../src/api/workspace";

test("production sync carries active timing into the node and completed timing into its version", () => {
    const nodes = [{
        id: "video-node",
        type: "videoGeneration",
        data: {label: "镜头", shotId: "shot-1", status: "idle"} as H3NodeData
    }];
    const state = {
        canvasId: "canvas", status: "generating", updatedAt: 2_000_000, stage: "正在生成",
        shots: [{id: "shot-1", status: "running", jobTiming: {runStartedAt: 1_917_000, elapsedMs: 0}, versions: []}],
    } as unknown as ProductionState;
    let applied = syncProductionNodes(nodes, state, 0);
    expect(nodes[0]!.data.jobTiming).toMatchObject({runStartedAt: 1_917_000, elapsedMs: 0});
    expect(generationDurationLabel(nodes[0]!.data.jobTiming, "running", 2_000_000)).toBe("已用时 1分23秒");

    state.status = "done";
    state.updatedAt += 1;
    Object.assign(state.shots[0]!, {
        status: "done",
        jobTiming: {elapsedMs: 83_000, finishedAt: 2_000_000},
        versions: [{
            id: "version-1",
            url: "/result.mp4",
            createdAt: 2_000_000,
            elapsedMs: 83_000,
            finishedAt: 2_000_000
        }],
        selectedVersionId: "version-1", url: "/result.mp4",
    });
    applied = syncProductionNodes(nodes, state, applied);
    expect(applied).toBe(state.updatedAt);
    expect(nodes[0]!.data.videoVersions?.[0]).toMatchObject({elapsedMs: 83_000, finishedAt: 2_000_000});
    expect(generationDurationLabel(nodes[0]!.data.jobTiming, "succeeded")).toBe("生成耗时 1分23秒");
});

test("an uncertain review rework stops its clock while preserving the selected video", () => {
    const nodes = [{
        id: "video-node", type: "videoGeneration", data: {
            label: "镜头", status: "done", url: "/selected.mp4", selectedVideoVersionId: "selected",
        } as H3NodeData
    }];
    syncVideoReworks(nodes, [{
        id: "rework-1", nodeId: "video-node", status: "submission_unknown",
        runStartedAt: undefined, elapsedMs: 35_000, finishedAt: 2_000_000,
    } as Parameters<typeof syncVideoReworks>[1][number]]);
    expect(nodes[0]!.data.reviewReworkRunning).toBeUndefined();
    expect(nodes[0]!.data.url).toBe("/selected.mp4");
    expect(nodes[0]!.data.reworkTiming).toMatchObject({elapsedMs: 35_000, finishedAt: 2_000_000});
    expect(generationDurationLabel(nodes[0]!.data.reworkTiming, "stopped")).toBe("运行了 35秒");
});
