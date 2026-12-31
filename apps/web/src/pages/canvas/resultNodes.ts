import {derivedEdgeData, type DerivedEdgeData} from '@h3-video/shared/canvasContract';

export type DerivedEdgeInput = {
    id?: string;
    source: string;
    target: string;
    operationId: string;
    operationType: string;
    sourceVersion?: unknown;
    snapshot?: unknown;
};

export type CanvasDerivedEdge = {
    id: string;
    source: string;
    target: string;
    type: 'derived';
    data: DerivedEdgeData;
};

/** Result nodes carry no input port; provenance is drawn as a derived edge outside input parsing. */
export function createDerivedEdge(input: DerivedEdgeInput): CanvasDerivedEdge {
    return {
        id: input.id ?? crypto.randomUUID(),
        source: input.source,
        target: input.target,
        type: 'derived',
        data: derivedEdgeData({
            id: input.operationId,
            type: input.operationType,
            sourceVersion: input.sourceVersion,
            snapshot: input.snapshot,
        }),
    };
}

export type ResultOperationContext = {
    projectId: string;
    canvasId: string;
    operationId: string;
    operationType: string;
    sourceNodeId: string;
    sourceVersion?: unknown;
    snapshot?: unknown;
};

export type ResultGraphNode = { id: string; data?: Record<string, unknown> };
export type ResultGraphEdge = { id: string; source: string; target: string; type?: string; data?: Record<string, unknown> };
export type ResultGraph = { nodes: ResultGraphNode[]; edges: ResultGraphEdge[] };

export type ResultOperation = {
    nodes: ResultGraphNode[];
    edges: ResultGraphEdge[];
};

export function resultContextMatches(context: Pick<ResultOperationContext, 'projectId' | 'canvasId'>, current: { projectId: string; canvasId: string }) {
    return context.projectId === current.projectId && context.canvasId === current.canvasId;
}

/** Commit one operation's result nodes and edges together; stale canvases and repeated completions are ignored. */
export function applyResultOperation(context: ResultOperationContext, current: { projectId: string; canvasId: string }, graph: ResultGraph, result: ResultOperation): boolean {
    if (!resultContextMatches(context, current)) return false;
    const nodeIds = new Set(graph.nodes.map(node => node.id));
    if (result.nodes.some(node => nodeIds.has(node.id))) return false;
    const operationIds = new Set(graph.edges.map(edge => edge.data?.operationId).filter(Boolean));
    if (result.edges.some(edge => {
        if (edge.data?.operationId) return operationIds.has(edge.data.operationId);
        return graph.edges.some(existing => existing.id === edge.id);
    })) return false;
    graph.nodes.push(...result.nodes);
    graph.edges.push(...result.edges);
    return true;
}

/** Provenance edge for a result produced by an operation. */
export function resultDerivedEdge(context: Pick<ResultOperationContext, 'operationId' | 'operationType' | 'sourceNodeId' | 'sourceVersion' | 'snapshot'>, targetId: string) {
    return createDerivedEdge({
        source: context.sourceNodeId,
        target: targetId,
        operationId: context.operationId,
        operationType: context.operationType,
        sourceVersion: context.sourceVersion,
        snapshot: context.snapshot,
    });
}
