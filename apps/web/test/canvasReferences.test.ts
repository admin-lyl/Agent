import {describe, test, expect} from 'bun:test';
import {canvasInputs, generationInputs, referenceError} from '@h3-video/shared/canvasInputs';
import {normalizeStoryboardEdges, type CanvasNode} from '../src/pages/canvas/canvasModel';

describe('Toonflow canvas references', () => {
    const nodes = [
        {id: 'a', type: 'image', data: {label: '人物', url: '/a.png'}},
        {id: 'b', type: 'imageGeneration', data: {label: '场景', url: '/b.png'}},
        {id: 'text', type: 'text', data: {text: '保持人物服装'}},
        {id: 'video', type: 'videoGeneration', data: {referenceMode: 'live', referenceOrder: [] as string[]}},
    ];
    const edges = [{source: 'a', target: 'video', targetHandle: 'image', sourceHandle: 'image'}, {
        source: 'b',
        target: 'video',
        targetHandle: 'image',
        sourceHandle: 'image'
    }, {source: 'text', target: 'video', targetHandle: 'prompt', sourceHandle: 'text'}];
    test('keeps all images in persisted order, joins text and responds to later upload', () => {
        const document = structuredClone(nodes);
        document[3]!.data.referenceOrder = [JSON.stringify(['b', 'image']), JSON.stringify(['a', 'image'])];
        const before = generationInputs(document, edges, 'video', '缓慢推进');
        expect(before.images.map(image => image.url)).toEqual(['/b.png', '/a.png']);
        expect(before.prompt).toContain('缓慢推进');
        expect(before.prompt).toContain('保持人物服装');
        document[0]!.data.url = '';
        expect(() => generationInputs(document, edges, 'video', '移动')).toThrow('暂无内容');
        document[0]!.data.url = '/uploaded.png';
        expect(generationInputs(document, edges, 'video', '移动').images[1]!.url).toBe('/uploaded.png');
        expect(before.images[1]!.url).toBe('/a.png');
    });
    test('reordered image references identify the same image that lock current first frame uses', () => {
        const document = structuredClone(nodes);
        document[3]!.data.referenceOrder = [JSON.stringify(['b', 'image']), JSON.stringify(['a', 'image'])];
        const first = canvasInputs(document, edges, 'video').find(item => item.kind === 'image')!;
        expect(first.sourceId).toBe('b');
        expect(first.url).toBe('/b.png');
    });
    test('fan-out resolves the same image separately and removing an edge removes that input', () => {
        const document = [...nodes, {id: 'second', type: 'videoGeneration', data: {}}];
        const connections = [...edges, {source: 'a', target: 'second', sourceHandle: 'image', targetHandle: 'image'}];
        expect(generationInputs(document, connections, 'second', '转身').images[0]!.url).toBe('/a.png');
        expect(generationInputs(document, connections.filter(edge => edge.source !== 'b'), 'video', '').images).toHaveLength(1);
    });
    test('preserves legacy fixed references until explicitly switched to live', () => {
        const document = [...nodes.slice(0, 3), {
            id: 'video',
            type: 'videoGeneration',
            data: {referenceImageUrl: '/old.png', referenceMode: 'fixed'}
        }];
        expect(canvasInputs(document, edges, 'video').filter(input => input.kind === 'image')[0]!.url).toBe('/old.png');
        document[3]!.data.referenceMode = 'live';
        expect(generationInputs(document, edges, 'video', '').images).toHaveLength(2);
    });
    test('never silently drops excess or unsupported reference images', () => {
        expect(referenceError('comfyui-h3-video', 'minimax-h3-local', 'video', 2)).toBe('');
        expect(referenceError('comfyui-h3-video', 'minimax-h3-local', 'video', 3)).toContain('最多支持 2');
        expect(referenceError('siliconflow-video', 'MiniMaxAI/MiniMax-H3', 'video', 2)).toBe('');
        expect(referenceError('siliconflow-image', 'Qwen/Qwen-Image', 'image', 1)).toContain('仅支持文字');
        expect(referenceError('siliconflow-image', 'Qwen/Qwen-Image-Edit-2509', 'image', 3)).toBe('');
        expect(referenceError('siliconflow-image', 'Qwen/Qwen-Image-Edit-2509', 'image', 4)).toContain('最多支持 3');
        expect(referenceError('siliconflow-image', 'Qwen/Qwen-Image-Edit-2509', 'image', 0)).toContain('至少 1 张');
        expect(referenceError('siliconflow-image', 'Qwen/Qwen-Image-Edit', 'image', 2)).toContain('最多支持 1');
        expect(referenceError('siliconflow-image', 'Kwai-Kolors/Kolors', 'image', 1)).toBe('');
        expect(referenceError('siliconflow-image', 'unknown-edit', 'image', 1)).toContain('仅支持文字');
        expect(referenceError('openai-images', 'gpt-image-1', 'image', 3)).toBe('');
    });
    test('derived edges never reach generation inputs while legacy edges without relation stay inputs', () => {
        const document = structuredClone(nodes);
        const derived = edges.map(edge => ({...edge, data: {relation: 'derived'}}));
        expect(canvasInputs(document, derived, 'video')).toEqual([]);
        expect(generationInputs(document, derived, 'video', '缓慢推进')).toMatchObject({prompt: '缓慢推进', images: []});
        expect(canvasInputs(document, edges, 'video').filter(item => item.kind === 'image').map(item => item.url)).toEqual(['/a.png', '/b.png']);
        expect(generationInputs(document, edges, 'video', '缓慢推进').prompt).toContain('保持人物服装');
    });
    test('video route settings can restrict frames but cannot invent unsupported inputs', () => {
        expect(referenceError('siliconflow-video', 'MiniMaxAI/MiniMax-H3', 'video', 1, {firstFrame: false})).toContain('仅支持文字');
        expect(referenceError('comfyui-h3-video', 'minimax-h3-local', 'video', 2, {lastFrame: false})).toContain('最多支持 1');
        expect(referenceError('comfyui-h3-video', 'minimax-h3-local', 'video', 1, {lastFrame: false})).toBe('');
        expect(referenceError('h3-public-video', 'h3-public-video', 'video', 1, {
            firstFrame: true,
            lastFrame: true
        })).toContain('仅支持文字');
    });
    test('legacy attachment links render on the image reference port and retain live reuse after saving', () => {
        const document = [
            {id: 'attachment', type: 'image', position: {x: 0, y: 0}, data: {label: '产品图', url: '/product.png'}},
            {id: 'generation', type: 'imageGeneration', position: {x: 400, y: 0}, data: {label: '生成'}},
        ] as CanvasNode[];
        const before = [{
            id: 'link',
            source: 'attachment',
            target: 'generation',
            sourceHandle: 'image',
            targetHandle: 'image'
        }];
        const repaired = normalizeStoryboardEdges(document, before);
        expect(repaired).toEqual([{...before[0], targetHandle: 'reference'}]);
        expect(before[0]!.targetHandle).toBe('image');
        expect(generationInputs(document, repaired, 'generation', '调整光线').images).toEqual([{
            url: '/product.png',
            name: '产品图',
            sourceNodeId: 'attachment'
        }]);
        expect(normalizeStoryboardEdges(document, repaired)).toEqual(repaired);
    });
});
