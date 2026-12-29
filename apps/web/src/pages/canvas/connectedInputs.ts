import {isStoryboardAssociationEdge, type CanvasEdgeData} from "./canvasModel";

type PromptNode = {
    id: string;
    type?: string;
    data?: { label?: unknown; text?: unknown; script?: unknown; prompt?: unknown }
};
type PromptEdge = { source: string; target: string; targetHandle?: string | null; data?: CanvasEdgeData };

export type ConnectedPrompt = { sourceId: string; sourceType?: string; sourceLabel: string; text: string };

/** Resolves the live text value wired to a generation node's prompt input. */
export function resolveConnectedPrompt(nodes: PromptNode[], edges: PromptEdge[], targetId: string): ConnectedPrompt | undefined {
    const edge = edges.find((item) => item.target === targetId && item.targetHandle === "prompt" && !isStoryboardAssociationEdge(item));
    if (!edge) return undefined;

    const source = nodes.find((node) => node.id === edge.source);
    if (!source) return {sourceId: edge.source, sourceLabel: "文本节点", text: ""};

    const value = source.type === "storyboardShot"
        ? source.data?.script ?? source.data?.text
        : source.type === "text"
            ? source.data?.text
            : source.data?.text ?? source.data?.prompt;
    return {
        sourceId: source.id,
        sourceType: source.type,
        sourceLabel: String(source.data?.label || (source.type === "storyboardShot" ? "分镜脚本" : "文本节点")),
        text: typeof value === "string" ? value : "",
    };
}
