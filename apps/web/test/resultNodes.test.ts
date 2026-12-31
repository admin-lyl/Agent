import {describe, expect, test} from 'bun:test';
import {applyResultOperation, createDerivedEdge, resultDerivedEdge} from '../src/pages/canvas/resultNodes';
import {isDerivedEdge, isInputEdge} from '@h3-video/shared/canvasContract';

describe('result derived edges', () => {
    test('records operation provenance and stays outside input parsing', () => {
        const edge = createDerivedEdge({
            id: 'edge-1', source: 'gen', target: 'result', operationId: 'op-1', operationType: 'adoptImage',
            sourceVersion: 'asset-2', snapshot: {url: '/a.png'},
        });
        expect(edge).toMatchObject({
            id: 'edge-1', source: 'gen', target: 'result', type: 'derived',
            data: {relation: 'derived', operationId: 'op-1', operationType: 'adoptImage', sourceVersion: 'asset-2', snapshot: {url: '/a.png'}},
        });
        expect(isDerivedEdge(edge)).toBe(true);
        expect(isInputEdge(edge)).toBe(false);
    });
    test('commits nodes and derived edges once and rejects stale canvases or repeated completions', () => {
        const context = {projectId: 'p', canvasId: 'c', operationId: 'op-1', operationType: 'adoptImage', sourceNodeId: 'gen'};
        const graph = {nodes: [{id: 'gen'}], edges: [] as any[]};
        const result = {nodes: [{id: 'result'}], edges: [resultDerivedEdge(context, 'result')]};
        expect(applyResultOperation(context, {projectId: 'p', canvasId: 'other'}, graph, result)).toBe(false);
        expect(graph.nodes).toHaveLength(1);
        expect(applyResultOperation(context, {projectId: 'p', canvasId: 'c'}, graph, result)).toBe(true);
        expect(graph.nodes.map(node => node.id)).toEqual(['gen', 'result']);
        expect(graph.edges).toHaveLength(1);
        expect(applyResultOperation(context, {projectId: 'p', canvasId: 'c'}, graph, {nodes: [{id: 'result-2'}], edges: [resultDerivedEdge(context, 'result-2')]})).toBe(false);
        expect(applyResultOperation(context, {projectId: 'p', canvasId: 'c'}, graph, {nodes: [{id: 'result'}], edges: []})).toBe(false);
        expect(graph.nodes).toHaveLength(2);
    });
});
