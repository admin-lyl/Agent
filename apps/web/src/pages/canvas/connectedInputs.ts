import {canvasInputs} from "@h3-video/shared/canvasInputs";
import type {CanvasEdgeData} from "./canvasModel";

type PromptNode = {
    id: string;
    type?: string;
    data?: { label?: unknown; text?: unknown; script?: unknown; prompt?: unknown }
};
type PromptEdge = { source: string; target: string; sourceHandle?: string | null; targetHandle?: string | null; data?: CanvasEdgeData };

export type ConnectedPrompt = { sourceId: string; sourceType?: string; sourceLabel: string; text: string };

/**
 * Resolves the live text value wired to a generation node's prompt input.
 * 与 canvasInputs 共用同一输入解析（普通输入边、忽略分镜装饰边与派生边），这里只补充提示词来源的展示名。
 */
export function resolveConnectedPrompt(nodes: PromptNode[], edges: PromptEdge[], targetId: string): ConnectedPrompt | undefined {
    const input = canvasInputs(nodes, edges, targetId).find(item => item.kind === "text");
    if (!input) return undefined;

    const source = nodes.find((node) => node.id === input.sourceId);
    if (!source) return {sourceId: input.sourceId, sourceLabel: "文本节点", text: ""};
    return {
        sourceId: source.id,
        sourceType: source.type,
        sourceLabel: String(source.data?.label || (source.type === "storyboardShot" ? "分镜脚本" : "文本节点")),
        text: input.text ?? "",
    };
}
