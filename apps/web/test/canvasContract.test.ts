import {describe, expect, test} from 'bun:test';
import {isInputEdge, isTypeCompatible, validateConnection} from '@h3-video/shared/canvasContract';
import {canvasInputs, generationInputs} from '@h3-video/shared/canvasInputs';
import {resolveConnectedPrompt} from '../src/pages/canvas/connectedInputs';
import {filterTargets, nodeHandles} from '../src/pages/canvas/nodeSpecs';

describe('画布节点契约', () => {
    test('端口类型兼容只接受相同类型或通配', () => {
        expect(isTypeCompatible('image', 'image')).toBe(true);
        expect(isTypeCompatible('image', 'video')).toBe(false);
        expect(isTypeCompatible('*', 'text')).toBe(true);
        expect(isTypeCompatible(undefined, 'image')).toBe(false);
    });

    test('连接校验共用规则：拒绝自连、缺失端口、类型不匹配、重复连接和附加规则拒绝', () => {
        const sourceHandles = nodeHandles('image', 'source');
        const targetHandles = nodeHandles('videoGeneration', 'target');
        const base = {source: 'a', target: 'v', sourceHandle: 'image', targetHandle: 'image'};
        expect(validateConnection(base, {sourceHandles, targetHandles})).toBe(true);
        expect(validateConnection({...base, source: 'v'}, {sourceHandles, targetHandles})).toBe(false);
        expect(validateConnection({...base, sourceHandle: 'missing'}, {sourceHandles, targetHandles})).toBe(false);
        expect(validateConnection({...base, targetHandle: 'prompt'}, {sourceHandles, targetHandles})).toBe(false);
        expect(validateConnection(base, {
            sourceHandles, targetHandles, edges: [base],
        })).toBe(false);
        expect(validateConnection(base, {
            sourceHandles, targetHandles, allows: () => false,
        })).toBe(false);
        expect(filterTargets({type: 'source', nodeType: 'image', handleId: 'image'}).map(item => item.type)).toContain('videoGeneration');
    });

    test('派生边不进入输入解析，旧边缺省 relation 仍按普通输入边处理', () => {
        const nodes = [
            {id: 'a', type: 'image', data: {label: '人物', url: '/a.png'}},
            {id: 'v', type: 'videoGeneration', data: {label: '视频', referenceMode: 'live'}},
        ];
        const inputEdge = {source: 'a', target: 'v', sourceHandle: 'image', targetHandle: 'image', data: {relation: 'input'}};
        const legacyEdge = {source: 'a', target: 'v', sourceHandle: 'image', targetHandle: 'image'};
        const derivedEdge = {...inputEdge, data: {relation: 'derived'}};
        expect(isInputEdge(inputEdge)).toBe(true);
        expect(isInputEdge(legacyEdge)).toBe(true);
        expect(isInputEdge(derivedEdge)).toBe(false);
        expect(canvasInputs(nodes, [inputEdge], 'v').map(item => item.url)).toEqual(['/a.png']);
        expect(canvasInputs(nodes, [legacyEdge], 'v').map(item => item.url)).toEqual(['/a.png']);
        expect(canvasInputs(nodes, [derivedEdge], 'v')).toEqual([]);
        expect(() => generationInputs(nodes, [derivedEdge], 'v', '转身')).not.toThrow();
        expect(generationInputs(nodes, [derivedEdge], 'v', '转身').images).toEqual([]);
    });

    test('提示词解析忽略派生边与分镜装饰边', () => {
        const nodes = [
            {id: 'text-1', type: 'text', data: {label: '画面', text: '雨夜'}},
            {id: 'text-2', type: 'text', data: {label: '来源', text: '旧来源'}},
        ];
        const edges = [
            {source: 'text-1', target: 'v', targetHandle: 'prompt', data: {relation: 'derived'}},
            {source: 'text-1', target: 'v', targetHandle: 'prompt', data: {kind: 'storyboardAssociation'}},
        ];
        expect(resolveConnectedPrompt(nodes, edges, 'v')).toBeUndefined();
        expect(resolveConnectedPrompt(nodes, [...edges, {source: 'text-1', target: 'v', targetHandle: 'prompt'}], 'v'))
            .toMatchObject({sourceId: 'text-1', sourceLabel: '画面', text: '雨夜'});
    });
});
