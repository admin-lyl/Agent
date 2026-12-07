import { nodeSpecs, specOf, type H3NodeData, type NodeType } from "./nodeSpecs";
export type StoredNode = {
  id: string;
  type: string;
  position: { x: number; y: number };
  data: H3NodeData;
  style?: Record<string, string>;
  parentNode?: string;
};

export type StoredEdge = {
  id: string;
  source: string;
  target: string;
  sourceHandle?: string | null;
  targetHandle?: string | null;
  type?: string;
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
  return {
    id: crypto.randomUUID(),
    type,
    position: { ...position },
    style: { width: `${spec.width}px` },
    data: spec.defaults(),
  };
}

/** 把不认识的节点类型换成只读的外部节点，避免 Vue Flow 因缺少组件而不渲染。 */
export function normalizeCanvasNode(node: CanvasNode): CanvasNode {
  if (specOf(node.type)) return node;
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
  const style = node.style && typeof node.style === "object" ? { ...(node.style as Record<string, string>) } : undefined;
  const type = node.type === "unknown" && typeof node.data?.originalType === "string" ? node.data.originalType : node.type ?? "text";
  return {
    id: node.id,
    type,
    position: { x: Math.round(node.position.x), y: Math.round(node.position.y) },
    data: JSON.parse(JSON.stringify(node.data ?? {})) as H3NodeData,
    ...(style && Object.keys(style).length ? { style } : {}),
    ...(node.parentNode ? { parentNode: node.parentNode } : {}),
  };
}

export type CanvasEdge = {
  id: string;
  source: string;
  target: string;
  sourceHandle?: string | null;
  targetHandle?: string | null;
  type?: string;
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
};

export function toStoredEdge(edge: EdgeLike): StoredEdge {
  return {
    id: edge.id,
    source: edge.source,
    target: edge.target,
    sourceHandle: edge.sourceHandle ?? null,
    targetHandle: edge.targetHandle ?? null,
    type: edge.type ?? "simplebezier",
  };
}

/** 历史与保存共用的规范化快照，去掉选中态、尺寸缓存等运行时字段。 */
export function documentSnapshot(document: Pick<CanvasDocument, "nodes" | "edges">) {
  return JSON.stringify({ nodes: document.nodes, edges: document.edges });
}
