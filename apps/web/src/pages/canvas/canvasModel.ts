import {nodeSpecs, specOf, type H3NodeData, type NodeType} from "./nodeSpecs";

export type StoredNode = {
    id: string;
    type: string;
    position: { x: number; y: number };
    data: H3NodeData;
    style?: Record<string, string>;
    parentNode?: string;
};

export type CanvasEdgeData = { kind?: string; [key: string]: unknown };

export type StoredEdge = {
    id: string;
    source: string;
    target: string;
    sourceHandle?: string | null;
    targetHandle?: string | null;
    type?: string;
    data?: CanvasEdgeData;
};

export type CanvasDocument = {
    toonflowCanvas: true;
    version: 2;
    nodes: StoredNode[];
    edges: StoredEdge[];
    viewport: { x: number; y: number; zoom: number };
    meta?: Record<string, unknown>;
};

export type CanvasNode = {
    id: string;
    type?: string;
    position: { x: number; y: number };
    data: H3NodeData;
    style?: any;
    parentNode?: string;
    selected?: boolean;
    dragging?: boolean;
    dimensions?: { width: number; height: number };
    computedPosition?: { x: number; y: number };
    [key: string]: any;
};

/** 只描述保存需要的字段，避免把 Vue Flow 的深层泛型带进序列化函数。 */
export type NodeLike = {
    id: string;
    type?: string;
    position: { x: number; y: number };
    data?: H3NodeData;
    style?: unknown;
    parentNode?: string;
};

export function createNode(type: NodeType, position: { x: number; y: number }): CanvasNode {
    const spec = nodeSpecs[type];
    const mediaTypes: NodeType[] = ["image", "video", "imageGeneration", "videoGeneration", "videoMerge"];
    return {
        id: crypto.randomUUID(),
        type,
        position: {...position},
        // New media cards measure their result; existing saved widths stay intact.
        ...(mediaTypes.includes(type) ? {} : {style: {width: `${spec.width}px`}}),
        data: spec.defaults(),
    };
}

/** Preserve saved node sizes until the user explicitly compacts a canvas. */
export function storedNodeWidth(node: Pick<CanvasNode, 'type' | 'data' | 'style'>): number {
    const dataWidth = Number(node.data.width);
    if (Number.isFinite(dataWidth) && dataWidth > 0) return dataWidth;
    const styleWidth = Number.parseFloat(String(node.style?.width ?? ''));
    if (Number.isFinite(styleWidth) && styleWidth > 0) return styleWidth;
    return specOf(node.type)?.width ?? nodeSpecs.unknown.width;
}

export function compactNodeWidth(node: Pick<CanvasNode, 'type' | 'data' | 'style'>): number | undefined {
    if (node.data.agentKind || node.data.agentManaged || node.type === 'unknown' || node.type === 'canvasGroup') return;
    return specOf(node.type)?.width;
}

const legacyMediaWidths: Partial<Record<NodeType, number>> = {
    image: 240, video: 260, imageGeneration: 420, videoGeneration: 300, videoMerge: 320,
};

export function legacyMediaTemplateWidth(type?: string): number | undefined {
    return type ? legacyMediaWidths[type as NodeType] : undefined;
}

/** 把不认识的节点类型换成只读的外部节点，避免 Vue Flow 因缺少组件而不渲染。 */
export function normalizeCanvasNode(node: CanvasNode): CanvasNode {
    if (specOf(node.type)) {
        // Agent media is measured from its output. Old persisted card dimensions
        // must not keep Vue Flow's outer node wider or taller than the preview.
        if (node.data?.agentManaged && node.data.agentKind
            && ['image', 'imageGeneration', 'videoGeneration', 'videoMerge'].includes(node.type || '')) {
            const {width: _width, height: _height, ...style} = node.style ?? {};
            const {width: _dataWidth, height: _dataHeight, ...data} = node.data;
            return {...node, data, style: Object.keys(style).length ? style : undefined};
        }
        const legacyWidth = legacyMediaTemplateWidth(node.type);
        const storedDataWidth = Number(node.data?.width);
        const storedDataHeight = Number(node.data?.height);
        const styleWidth = Number.parseFloat(String(node.style?.width ?? ''));
        // Old releases stored the media template width on Vue Flow's outer node.
        // It was not a user resize unless an explicit data width was also saved.
        const defaultWidths = [legacyWidth, specOf(node.type)?.width];
        const compactWidth = compactNodeWidth(node);
        const hasDataWidth = Number.isFinite(storedDataWidth) && storedDataWidth > 0;
        const implicitDataWidth = hasDataWidth && !(Number.isFinite(storedDataHeight) && storedDataHeight > 0)
            && defaultWidths.some(width => width && Math.abs(storedDataWidth - width) <= 1)
            && !(compactWidth && Math.abs(storedDataWidth - compactWidth) <= 1
                && (legacyWidth === undefined || Math.abs(storedDataWidth - legacyWidth) > 1));
        if (!node.data?.agentManaged && legacyWidth && (!hasDataWidth || implicitDataWidth)
            && defaultWidths.some(width => width && Math.abs(styleWidth - width) <= 1)) {
            const {width: _legacyWidth, ...style} = node.style ?? {};
            node = {...node, ...(Object.keys(style).length ? {style} : {style: undefined})};
        }
        if (!node.data?.agentManaged && legacyWidth && implicitDataWidth) {
            const {width: _legacyWidth, ...data} = node.data;
            return {...node, data};
        }
        return node;
    }
    return {
        ...node,
        type: "unknown",
        data: {
            ...(node.data ?? {}),
            label: typeof node.data?.label === "string" && node.data.label ? node.data.label : "外部节点",
            originalType: node.type ?? "unknown",
        },
    };
}

export function toStoredNode(node: NodeLike): StoredNode {
    const style = node.style && typeof node.style === "object" ? {...(node.style as Record<string, string>)} : undefined;
    const type = node.type === "unknown" && typeof node.data?.originalType === "string" ? node.data.originalType : node.type ?? "text";
    return {
        id: node.id,
        type,
        position: {x: Math.round(node.position.x), y: Math.round(node.position.y)},
        data: JSON.parse(JSON.stringify(node.data ?? {})) as H3NodeData,
        ...(style && Object.keys(style).length ? {style} : {}),
        ...(node.parentNode ? {parentNode: node.parentNode} : {}),
    };
}

export type CanvasEdge = {
    id: string;
    source: string;
    target: string;
    sourceHandle?: string | null;
    targetHandle?: string | null;
    type?: string;
    data?: CanvasEdgeData;
    animated?: boolean;
    selected?: boolean;
    label?: string;
    [key: string]: any;
};

export type EdgeLike = {
    id: string;
    source: string;
    target: string;
    sourceHandle?: string | null;
    targetHandle?: string | null;
    type?: string;
    data?: CanvasEdgeData;
};

export function toStoredEdge(edge: EdgeLike): StoredEdge {
    return {
        id: edge.id,
        source: edge.source,
        target: edge.target,
        sourceHandle: edge.sourceHandle ?? null,
        targetHandle: edge.targetHandle ?? null,
        type: edge.type ?? "simplebezier",
        ...(edge.data ? {data: JSON.parse(JSON.stringify(edge.data)) as CanvasEdgeData} : {}),
    };
}

/** Canonical save comparison includes browser defaults and excludes receipt metadata. */
export function serializeCanvasSnapshot(document: {nodes: unknown[]; edges: unknown[]; meta?: Record<string, unknown>; [key: string]: unknown}) {
    const stable = (value: unknown): unknown => Array.isArray(value) ? value.map(stable)
        : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, child]) => [key, stable(child)])) : value;
    const {writeCommit: _receipt, ...meta} = document.meta || {};
    return JSON.stringify(stable({...document, meta, edges: (document.edges as EdgeLike[]).map(toStoredEdge)}));
}

export function isStoryboardAssociationEdge(edge: { data?: CanvasEdgeData }) {
    return edge.data?.kind === "storyboardAssociation";
}

/**
 * 根据 shotId 恢复脚本与视频的可视关联，但不把脚本当作普通提示词输入。
 * 连续性和成片顺序仍由 continuityFrom、shotOrder 表达，清理对应的旧装饰边。
 */
export function normalizeStoryboardEdges(nodes: CanvasNode[], edges: CanvasEdge[]): CanvasEdge[] {
    const nodesById = new Map(nodes.map((node) => [node.id, node]));
    const scriptsByShot = new Map<string, CanvasNode[]>();
    const videosByShot = new Map<string, CanvasNode[]>();
    for (const node of nodes) {
        if (node.data.agentManaged) continue;
        const shotId = node.data.shotId;
        if (!shotId?.trim() || (node.type !== "storyboardShot" && node.type !== "videoGeneration")) continue;
        const groupedNodes = node.type === "storyboardShot" ? scriptsByShot : videosByShot;
        groupedNodes.set(shotId, [...(groupedNodes.get(shotId) ?? []), node]);
    }
    const associatedVideos = new Set<string>();
    const associatedScripts = new Set<string>();
    const normalized: CanvasEdge[] = [];
    for (const edge of edges) {
        const source = nodesById.get(edge.source);
        const target = nodesById.get(edge.target);
        // Agent connections are the canonical executable graph, including film inputs.
        // Ordinary storyboard migration must not remove or recategorize those edges.
        if (edge.data?.agentManaged || source?.data.agentManaged && target?.data.agentManaged) {
            normalized.push(edge);
            continue;
        }
        // Earlier attachment projects saved image inputs under the video port name.
        // Repair the visual handle while retaining the original source and edge ID.
        if (target?.type === 'imageGeneration' && edge.targetHandle === 'image' && ['image', 'imageGeneration'].includes(source?.type || '')) {
            normalized.push({...edge, targetHandle: 'reference'});
            continue;
        }
        if (source?.type === "storyboardShot" && target?.type === "storyboardShot" && edge.targetHandle === "continuity") continue;
        if (source?.type === "videoGeneration" && target?.type === "videoMerge") continue;
        if (source?.type === "storyboardShot" && target?.type === "videoGeneration" && edge.targetHandle === "prompt"
            && source.data.shotId?.trim() && source.data.shotId === target.data.shotId) {
            if (associatedVideos.has(target.id)) continue;
            associatedVideos.add(target.id);
            associatedScripts.add(source.id);
            normalized.push({...edge, sourceHandle: "text", data: {...edge.data, kind: "storyboardAssociation"}});
            continue;
        }
        // 关联元数据失效后删除该派生边，不能让它变成真实提示词输入。
        if (!isStoryboardAssociationEdge(edge)) normalized.push(edge);
    }
    for (const [shotId, videos] of videosByShot) {
        const unmatchedVideos = videos.filter((video) => !associatedVideos.has(video.id));
        const unmatchedScripts = (scriptsByShot.get(shotId) ?? []).filter((script) => !associatedScripts.has(script.id));
        if (unmatchedVideos.length !== 1 || unmatchedScripts.length !== 1) continue;
        const [video] = unmatchedVideos;
        const [script] = unmatchedScripts;
        if (!video || !script) continue;
        normalized.push({
            id: crypto.randomUUID(),
            source: script.id,
            target: video.id,
            sourceHandle: "text",
            targetHandle: "prompt",
            type: "simplebezier",
            data: {kind: "storyboardAssociation"},
        });
    }
    return normalized;
}

/** 历史与保存共用的规范化快照，去掉选中态、尺寸缓存等运行时字段。 */
export function documentSnapshot(document: Pick<CanvasDocument, "nodes" | "edges">) {
    return JSON.stringify({nodes: document.nodes, edges: document.edges});
}
