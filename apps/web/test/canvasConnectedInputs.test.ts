import {describe, expect, test} from "bun:test";
import {resolveConnectedPrompt} from "../src/pages/canvas/connectedInputs";
import {
    isStoryboardAssociationEdge,
    normalizeStoryboardEdges,
    toStoredEdge,
    type CanvasEdge,
    type CanvasNode
} from "../src/pages/canvas/canvasModel";
import {filterTargets} from "../src/pages/canvas/nodeSpecs";

describe("canvas generation text inputs", () => {
    test("preserves Agent prompt and film connections through reload without creating storyboard associations", () => {
        const nodes = [
            {
                id: 'script',
                type: 'storyboardShot',
                position: {x: 0, y: 0},
                data: {label: '脚本', shotId: 's1', agentManaged: true}
            },
            {
                id: 'video',
                type: 'videoGeneration',
                position: {x: 200, y: 0},
                data: {label: '视频', shotId: 's1', agentManaged: true}
            },
            {id: 'film', type: 'videoMerge', position: {x: 400, y: 0}, data: {label: '成片', agentManaged: true}},
        ] as CanvasNode[];
        const edges = [
            {
                id: 'prompt',
                source: 'script',
                target: 'video',
                sourceHandle: 'text',
                targetHandle: 'prompt',
                data: {kind: 'textInput', agentManaged: true}
            },
            {
                id: 'film-input',
                source: 'video',
                target: 'film',
                sourceHandle: 'video',
                targetHandle: 'video',
                data: {kind: 'filmInput', agentManaged: true}
            },
        ] as CanvasEdge[];
        expect(normalizeStoryboardEdges(nodes, edges).map(toStoredEdge)).toEqual(edges.map(toStoredEdge));
        expect(normalizeStoryboardEdges(nodes, [])).toEqual([]);
    });

    test("offers both image and video generation from a text output", () => {
        const targets = filterTargets({type: "source", nodeType: "text", handleId: "text"});
        expect(targets.map(({type}) => type)).toContain("imageGeneration");
        expect(targets.map(({type}) => type)).toContain("videoGeneration");
    });

    test("allows a generated image to feed a video first frame", () => {
        const targets = filterTargets({type: "source", nodeType: "imageGeneration", handleId: "image"});
        expect(targets.map(({type}) => type)).toContain("videoGeneration");
    });

    test("resolves live text and storyboard scripts from the prompt input", () => {
        const nodes = [
            {id: "text-1", type: "text", data: {label: "画面描述", text: "雨夜中的小巷"}},
            {id: "shot-1", type: "storyboardShot", data: {script: "角色推开木门"}},
        ];
        expect(resolveConnectedPrompt(nodes, [{
            source: "text-1",
            target: "video-1",
            targetHandle: "prompt"
        }], "video-1"))
            .toMatchObject({sourceId: "text-1", sourceLabel: "画面描述", text: "雨夜中的小巷"});
        expect(resolveConnectedPrompt(nodes, [{
            source: "shot-1",
            target: "image-1",
            targetHandle: "prompt"
        }], "image-1"))
            .toMatchObject({sourceId: "shot-1", text: "角色推开木门"});
    });

    test("restores the matching storyboard association without replacing a real prompt input", () => {
        const nodes = [
            {id: "text-1", type: "text", position: {x: 0, y: 0}, data: {label: "文本"}},
            {
                id: "shot-1",
                type: "storyboardShot",
                position: {x: 0, y: 100},
                data: {label: "分镜", shotId: "s1", script: "角色推开木门"}
            },
            {id: "video-1", type: "videoGeneration", position: {x: 100, y: 0}, data: {label: "视频", shotId: "s1"}},
        ] as CanvasNode[];
        const textEdge = {id: "e1", source: "text-1", target: "video-1", targetHandle: "prompt"};
        const restored = normalizeStoryboardEdges(nodes, [textEdge] as CanvasEdge[]);
        expect(restored).toHaveLength(2);
        const association = restored.find(isStoryboardAssociationEdge);
        expect(association).toMatchObject({
            source: "shot-1", target: "video-1", sourceHandle: "text", targetHandle: "prompt",
            data: {kind: "storyboardAssociation"},
        });
        expect(resolveConnectedPrompt(nodes, restored, "video-1"))
            .toMatchObject({sourceId: "text-1", sourceLabel: "文本"});
        expect(toStoredEdge(association!)).toMatchObject({data: {kind: "storyboardAssociation"}});
    });

    test("migrates a matching legacy edge and ignores it as a prompt source", () => {
        const nodes = [
            {
                id: "shot-1",
                type: "storyboardShot",
                position: {x: 0, y: 0},
                data: {label: "镜头 1", shotId: "s1", script: "旧脚本"}
            },
            {
                id: "video-1",
                type: "videoGeneration",
                position: {x: 100, y: 0},
                data: {label: "视频 1", shotId: "s1", videoPrompt: "精修提示词"}
            },
        ] as CanvasNode[];
        const legacyEdge = {id: "legacy", source: "shot-1", target: "video-1", targetHandle: "prompt"} as CanvasEdge;
        const [association] = normalizeStoryboardEdges(nodes, [legacyEdge]);
        expect(association?.id).toBe("legacy");
        expect(isStoryboardAssociationEdge(association!)).toBe(true);
        expect(resolveConnectedPrompt(nodes, [association!], "video-1")).toBeUndefined();
    });

    test("restores every shot once and preserves generated results across a save and reload", () => {
        const nodes = [1, 2, 3].flatMap((number): CanvasNode[] => [
            {
                id: `shot-${number}`, type: "storyboardShot", position: {x: 80, y: number * 500},
                data: {label: `镜头 ${number}`, shotId: `s${number}`, script: `脚本 ${number}`}
            },
            {
                id: `video-${number}`, type: "videoGeneration", position: {x: 440, y: number * 500},
                data: {
                    label: `视频 ${number}`, shotId: `s${number}`, status: "done", url: `/output/${number}.mp4`,
                    videoPrompt: `精修提示词 ${number}`, promptSyncStatus: "stale"
                }
            },
        ]);
        const before = JSON.stringify(nodes);
        const restored = normalizeStoryboardEdges(nodes, []);
        expect(restored.map((edge) => [edge.source, edge.target])).toEqual([
            ["shot-1", "video-1"], ["shot-2", "video-2"], ["shot-3", "video-3"],
        ]);
        const saved = JSON.parse(JSON.stringify(restored.map(toStoredEdge))) as CanvasEdge[];
        expect(normalizeStoryboardEdges(nodes, saved).map(toStoredEdge)).toEqual(saved);
        for (const video of nodes.filter((node) => node.type === "videoGeneration")) {
            expect(resolveConnectedPrompt(nodes, saved, video.id)).toBeUndefined();
        }
        expect(JSON.stringify(nodes)).toBe(before);
    });

    test("keeps cross-shot text and first-frame inputs while clearing obsolete decorative edges", () => {
        const nodes: CanvasNode[] = [
            {
                id: "shot-1",
                type: "storyboardShot",
                position: {x: 0, y: 0},
                data: {label: "镜头 1", shotId: "s1", script: "另一镜头脚本"}
            },
            {id: "shot-2", type: "storyboardShot", position: {x: 0, y: 100}, data: {label: "镜头 2", shotId: "s2"}},
            {id: "video-2", type: "videoGeneration", position: {x: 100, y: 100}, data: {label: "视频 2", shotId: "s2"}},
            {id: "merge", type: "videoMerge", position: {x: 200, y: 100}, data: {label: "成片"}},
            {id: "image", type: "image", position: {x: 0, y: 200}, data: {label: "首帧图"}},
        ];
        const edges: CanvasEdge[] = [
            {id: "cross", source: "shot-1", target: "video-2", targetHandle: "prompt"},
            {id: "first-frame", source: "image", target: "video-2", targetHandle: "image"},
            {id: "continuity", source: "shot-1", target: "shot-2", targetHandle: "continuity"},
            {id: "merge-edge", source: "video-2", target: "merge"},
            {
                id: "stale",
                source: "shot-1",
                target: "video-2",
                targetHandle: "prompt",
                data: {kind: "storyboardAssociation"}
            },
        ];
        const restored = normalizeStoryboardEdges(nodes, edges);
        expect(restored.filter((edge) => !isStoryboardAssociationEdge(edge)).map((edge) => edge.id)).toEqual(["cross", "first-frame"]);
        expect(restored.find(isStoryboardAssociationEdge)).toMatchObject({source: "shot-2", target: "video-2"});
        expect(resolveConnectedPrompt(nodes, [...restored].reverse(), "video-2"))
            .toMatchObject({sourceId: "shot-1", text: "另一镜头脚本"});
    });

    test("keeps persisted and duplicated-shot associations on their explicit node pairs", () => {
        const nodes = [
            {id: "shot-1", type: "storyboardShot", position: {x: 0, y: 0}, data: {label: "镜头 1", shotId: "s1"}},
            {id: "video-1", type: "videoGeneration", position: {x: 100, y: 0}, data: {label: "视频 1", shotId: "s1"}},
            {
                id: "shot-1-copy",
                type: "storyboardShot",
                position: {x: 0, y: 100},
                data: {label: "镜头 1 副本", shotId: "s1"}
            },
            {
                id: "video-1-copy",
                type: "videoGeneration",
                position: {x: 100, y: 100},
                data: {label: "视频 1 副本", shotId: "s1"}
            },
        ] as CanvasNode[];
        const edges = [
            {
                id: "pair-1",
                source: "shot-1",
                target: "video-1",
                sourceHandle: "text",
                targetHandle: "prompt",
                data: {kind: "storyboardAssociation"}
            },
            {
                id: "pair-2",
                source: "shot-1-copy",
                target: "video-1-copy",
                sourceHandle: "text",
                targetHandle: "prompt",
                data: {kind: "storyboardAssociation"}
            },
        ] as CanvasEdge[];
        expect(normalizeStoryboardEdges(nodes, edges).map((edge) => [edge.id, edge.source, edge.target])).toEqual([
            ["pair-1", "shot-1", "video-1"],
            ["pair-2", "shot-1-copy", "video-1-copy"],
        ]);
        expect(normalizeStoryboardEdges(nodes, [])).toHaveLength(0);
    });
});
