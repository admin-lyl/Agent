import {describe, expect, test} from "bun:test";
import type {H3NodeData, VideoVersion} from "../src/pages/canvas/nodeSpecs";
import {syncProductionNodes} from "../src/pages/canvas/productionSync";
import {applyShotProposal, selectShotVideoVersion} from "../src/pages/canvas/shotEditing";
import {timelineShots, updateTimelineShot} from "../src/pages/canvas/timeline";
import type {ProductionState} from "../src/api/workspace";

type Node = { id?: string; type?: string; data: H3NodeData };
const version = (id: string, duration = 5): VideoVersion => ({
    id, url: `/output/${id}.mp4`, createdAt: Number(id.replace(/\D/g, "")) || 1,
    prompt: id, model: "minimax-h3-local", params: {duration}, source: "production",
});
const state = (status: ProductionState["status"], shots: ProductionState["shots"], updatedAt = 2): ProductionState => ({
    projectId: "project", canvasId: "canvas", title: "测试", status, progress: 100, stage: "完成",
    completedShots: shots.filter((shot) => shot.status === "done").length, totalShots: shots.length,
    updatedAt, shots, merge: {status: status === "done" ? "done" : "pending"},
});
const videoNode = (shotId: string, data: Partial<H3NodeData> = {}): Node => ({
    type: "videoGeneration", data: {label: shotId, shotId, ...data},
});

describe("canvas production synchronization", () => {
    test("scoped assistant progress preserves unrelated manual videos and merge results", () => {
        const manual = videoNode("manual", {
            status: "done",
            url: "/manual.mp4",
            productionManaged: false,
            tailFrameCandidateUrl: "/manual-tail.png"
        });
        const manualMerge: Node = {
            id: "manual-merge",
            type: "videoMerge",
            data: {label: "Manual cut", status: "done", url: "/manual-cut.mp4"}
        };
        const unnumbered: Node = {
            id: "manual-free-video",
            type: "videoGeneration",
            data: {label: "Free video", status: "idle"}
        };
        const originals = structuredClone([manual, manualMerge, unnumbered]);
        const managed = videoNode("assistant", {status: "idle"});
        const merge: Node = {id: "assistant-merge", type: "videoMerge", data: {label: "Assistant cut"}};
        const nodes = [manual, manualMerge, unnumbered, managed, merge];
        const running = {
            ...state("generating", [{id: "assistant", number: 1, title: "Assistant", status: "running"}]),
            canvasScope: {shotIds: ["assistant"], mergeNodeId: merge.id!}
        };
        const updatedAt = syncProductionNodes(nodes, running, 0);
        expect(nodes.slice(0, originals.length)).toEqual(originals);
        expect(managed.data.productionManaged).toBe(true);
        expect(managed.data.status).toBe("running");
        const completed = {
            ...running, status: "done" as const, updatedAt: updatedAt + 1,
            shots: [{...running.shots[0]!, status: "done" as const, url: "/assistant.mp4"}],
            merge: {status: "done" as const, output: "/assistant-cut.mp4"}
        };
        syncProductionNodes(nodes, completed, updatedAt);
        expect(nodes.slice(0, originals.length)).toEqual(originals);
        expect(managed.data).toMatchObject({status: "done", productionManaged: false, url: "/assistant.mp4"});
        expect(merge.data).toMatchObject({status: "done", url: "/assistant-cut.mp4"});
    });

    test("preserves a local terminal selection but accepts the server selection after a managed run", () => {
        const v1 = version("v1");
        const v2 = version("v2");
        const local = videoNode("shot-1", {
            status: "done",
            videoVersions: [v1, v2],
            selectedVideoVersionId: "v1",
            url: v1.url
        });
        v1.metadata = {status: "ready", width: 720, height: 1280, duration: 4.96};
        v1.firstFrameInfo = {sourceUrl: "/frame-v1.png", original: {status: "ready", width: 1024, height: 1024}};
        v2.metadata = {status: "ready", width: 1280, height: 720, duration: 5};
        syncProductionNodes([local], state("done", [{
            id: "shot-1",
            number: 1,
            title: "一",
            status: "done",
            versions: [v1, v2],
            selectedVersionId: "v2",
            url: v2.url
        }]), 1);
        expect(local.data.selectedVideoVersionId).toBe("v1");
        expect(local.data.url).toBe(v1.url);
        expect(local.data.mediaMetadata).toEqual(v1.metadata);
        expect(local.data.firstFrameInfo).toEqual(v1.firstFrameInfo);
        expect(timelineShots([local])[0]?.url).toBe(v1.url);

        local.data.productionManaged = true;
        syncProductionNodes([local], state("done", [{
            id: "shot-1",
            number: 1,
            title: "一",
            status: "done",
            versions: [v1, v2],
            selectedVersionId: "v2",
            url: v2.url
        }], 3), 2);
        expect(local.data.selectedVideoVersionId).toBe("v2");
        expect(local.data.url).toBe(v2.url);
        expect(local.data.mediaMetadata).toEqual(v2.metadata);
        expect(local.data.firstFrameInfo).toBeUndefined();
    });

    test("uses the parent's resolved selection even when the child node appears first", () => {
        const v1 = version("v1");
        const v2 = version("v2");
        const child = videoNode("shot-2", {continuityFrom: "shot-1"});
        const parent = videoNode("shot-1", {videoVersions: [v1], selectedVideoVersionId: "v1", url: v1.url});
        syncProductionNodes([child, parent], state("generating", [
            {id: "shot-2", number: 2, title: "二", continuityFrom: "shot-1", status: "pending"},
            {
                id: "shot-1",
                number: 1,
                title: "一",
                status: "done",
                versions: [v1, v2],
                selectedVersionId: "v2",
                url: v2.url,
                tailFrameUrl: "/tail/v2.png",
                tailFrameSourceUrl: v2.url,
                tailFrameCreatedAt: 10
            },
        ]), 0);
        expect(parent.data.url).toBe(v2.url);
        expect(child.data.tailFrameCandidateUrl).toBe("/tail/v2.png");
    });

    test("switching a version clears old downstream candidates without changing a locked first frame", () => {
        const v1 = version("v1");
        const v2 = version("v2");
        const parent = videoNode("shot-1", {
            videoVersions: [v1, v2], selectedVideoVersionId: "v1", url: v1.url,
            tailFrameUrl: "/tail/v1.png", tailFrameSourceUrl: v1.url
        });
        const child = videoNode("shot-2", {
            continuityFrom: "shot-1",
            tailFrameCandidateUrl: "/tail/v1.png",
            tailFrameCandidateFromShotId: "shot-1",
            referenceImageUrl: "/locked/first.png",
            referenceSourceType: "tailFrame"
        });
        expect(selectShotVideoVersion([child, parent], "shot-1", "v2")).toBe(true);
        expect(parent.data.firstFrameInfo).toBeUndefined();
        expect(parent.data.tailFrameUrl).toBeUndefined();
        expect(child.data.tailFrameCandidateUrl).toBeUndefined();
        expect(child.data.referenceImageUrl).toBe("/locked/first.png");
    });
});

describe("shot assistant and final-cut timeline", () => {
    test("timeline accepts bounded padding and probes completed clips whose real duration is unknown", () => {
        const completed = videoNode('short', {
            url: '/clip.mp4', targetDuration: 6, params: {duration: 6},
            mediaMetadata: {status: 'ready', width: 128, height: 128, duration: 5.875}
        });
        expect(timelineShots([completed])[0]).toMatchObject({actual: 5.875, generated: 6, error: ''});
        completed.data.mediaMetadata = {status: 'ready', width: 128, height: 128, duration: 5.5};
        expect(timelineShots([completed])[0]?.error).toContain('超过可用视频');
        completed.data.mediaMetadata = {status: 'ready', width: 128, height: 128};
        completed.data.params = {duration: 5};
        expect(timelineShots([completed])[0]).toMatchObject({actual: undefined, generated: 5, error: ''});
        completed.data.url = undefined;
        expect(timelineShots([completed])[0]?.error).toContain('超过模型生成档位');
    });

    test("applies one confirmed proposal to siblings and propagates end state through an explicit continuity chain", () => {
        const nodes: Node[] = [
            {type: "storyboardShot", data: {label: "脚本一", shotId: "s1"}},
            videoNode("s1", {endState: "旧状态"}),
            videoNode("s2", {continuityFrom: "s1"}),
            {type: "storyboardShot", data: {label: "脚本二", shotId: "s2", continuityFrom: "s1"}},
            videoNode("s3", {continuityFrom: "s2"}),
        ];
        applyShotProposal(nodes, "s1", {
            shotId: "s1", script: "新脚本", videoPrompt: "新画面", camera: "推进",
            transition: "硬切", storyBeat: "推进剧情", action: "起身", endState: "站在门口", source: "qwen"
        });
        expect(nodes[0]!.data).toMatchObject({script: "新脚本", text: "新脚本", videoPrompt: "新画面"});
        expect(nodes[2]!.data.startState).toBe("站在门口");
        expect(nodes[4]!.data.startState).toBe(nodes[2]!.data.endState || "");
        expect(() => applyShotProposal(nodes, "s2", {
            shotId: "s1", script: "", videoPrompt: "", camera: "",
            transition: "", storyBeat: "", action: "", endState: "", source: "rules"
        })).toThrow("选中的镜头已变化");
    });

    test("orders and trims selected history without changing model duration or story continuity", () => {
        const long = version("v10", 10);
        const first = videoNode("s1", {shotNumber: 1, targetDuration: 4, params: {duration: 5}, continuityFrom: "s0"});
        const second = videoNode("s2", {
            shotNumber: 2, targetDuration: 8, params: {duration: 5},
            videoVersions: [long], selectedVideoVersionId: long.id, url: long.url, continuityFrom: "s1"
        });
        const nodes = [first, second];
        const timeline = timelineShots(nodes, ["s2", "s1"]);
        expect(timeline.map((shot) => shot.shotId)).toEqual(["s2", "s1"]);
        expect(timeline[0]).toMatchObject({duration: 8, available: 10, error: ""});
        updateTimelineShot(nodes, "s2", {duration: 7, transition: "叠化说明"});
        expect(second.data).toMatchObject({
            duration: 7,
            targetDuration: 7,
            transition: "叠化说明",
            continuityFrom: "s1"
        });
        expect(second.data.params?.duration).toBe(5);
    });
});
