/**
 * 画布节点契约：端口、输出、连线关系与校验规则的唯一来源。
 * 当前画布文档仍为 version 2，字段保持可往返兼容：
 * - 旧节点仍保存在 data.url / data.text，由 canvasInputs.ts 统一读取，不在此重复解析；
 * - 旧边没有 data.relation 时视为普通输入边（legacy），显式 "derived" 才是派生来源边。
 */

export type NodeDataType = 'text' | 'image' | 'video' | 'audio' | 'file' | (string & {});

export type NodeHandle = {
    id: string;
    type: 'source' | 'target';
    dataType: NodeDataType;
    label?: string;
};

export type NodeMediaValue = { path: string; mimeType?: string };

export type NodeOutput =
    | { dataType: 'text'; value: string }
    | { dataType: 'image' | 'video' | 'audio' | 'file'; value: NodeMediaValue | string };

export type EdgeRelation = 'input' | 'derived';

/** 可参与生成输入解析的边只包括普通输入边；旧边缺少 relation 时按 input 处理。 */
export function edgeRelation(edge: { data?: { relation?: unknown; kind?: unknown } }): EdgeRelation {
    if (edge.data?.relation === 'derived') return 'derived';
    return 'input';
}

export function isDerivedEdge(edge: { data?: { relation?: unknown; kind?: unknown } }) {
    return edgeRelation(edge) === 'derived';
}

export function isInputEdge(edge: { data?: { relation?: unknown; kind?: unknown } }) {
    return edgeRelation(edge) === 'input' && edge.data?.kind !== 'storyboardAssociation';
}

/** Provenance recorded when a result was produced; later upstream changes never rewrite it. */
export type DerivedEdgeData = {
    relation: 'derived';
    operationId?: string;
    operationType?: string;
    sourceVersion?: unknown;
    snapshot?: unknown;
};

export function derivedEdgeData(operation: { id: string; type?: string; sourceVersion?: unknown; snapshot?: unknown }): DerivedEdgeData {
    return {
        relation: 'derived',
        operationId: operation.id,
        operationType: operation.type,
        sourceVersion: operation.sourceVersion,
        snapshot: operation.snapshot,
    };
}

export function isTypeCompatible(sourceType: NodeDataType | undefined, targetType: NodeDataType | undefined) {
    if (!sourceType || !targetType) return false;
    if (sourceType === '*' || targetType === '*') return true;
    return sourceType === targetType;
}

export type ConnectionLike = {
    source?: string | null;
    target?: string | null;
    sourceHandle?: string | null;
    targetHandle?: string | null;
};

export type ConnectionValidationContext = {
    sourceHandles: readonly NodeHandle[];
    targetHandles: readonly NodeHandle[];
    /** 已有边，用于拒绝完全重复的连接。 */
    edges?: readonly { source: string; target: string; sourceHandle?: string | null; targetHandle?: string | null }[];
    /** 节点级附加规则（例如 Agent 托管节点只允许特定输入），返回 false 时拒绝。 */
    allows?: (connection: ConnectionLike) => boolean;
};

/** 手工拖线、反向拖线、拖线创建节点、素材引用和自动连线共用的连接校验。 */
export function validateConnection(connection: ConnectionLike, context: ConnectionValidationContext): boolean {
    const {source, target, sourceHandle, targetHandle} = connection;
    if (!source || !target || source === target) return false;
    const sourcePort = context.sourceHandles.find(handle => handle.id === sourceHandle && handle.type === 'source');
    const targetPort = context.targetHandles.find(handle => handle.id === targetHandle && handle.type === 'target');
    if (!sourcePort || !targetPort || !isTypeCompatible(sourcePort.dataType, targetPort.dataType)) return false;
    if (context.edges?.some(edge =>
        edge.source === source && edge.target === target
        && (edge.sourceHandle ?? null) === (sourceHandle ?? null)
        && (edge.targetHandle ?? null) === (targetHandle ?? null))) return false;
    return context.allows ? context.allows(connection) : true;
}
