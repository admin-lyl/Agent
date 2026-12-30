import {expect, test} from 'bun:test';

const doc = () => ({nodes: [{id: 'v', type: 'videoGeneration', position: {x: 1, y: 2}, data: {prompt: 'old', url: '/v1.mp4', selectedVideoVersionId: 'v1', videoVersions: [{id: 'v1', url: '/v1.mp4'}]}}], edges: [], viewport: {x: 0, y: 0, zoom: 1}, meta: {name: 'c'}});

test('late canvas acknowledgement preserves typing, dragging and selection while adding result history', async () => {
    const {applyCanvasAcknowledgement} = await import('../src/pages/canvas/canvasAcknowledgement');
    const submitted = doc(), current = doc(), saved = doc();
    current.nodes[0]!.data.prompt = 'typed'; current.nodes[0]!.position = {x: 80, y: 90};
    current.nodes[0]!.data.url = '/manual.mp4'; current.nodes[0]!.data.selectedVideoVersionId = 'manual';
    saved.nodes[0]!.data.videoVersions.push({id: 'v2', url: '/v2.mp4'});
    saved.nodes[0]!.data.url = '/v2.mp4'; saved.nodes[0]!.data.selectedVideoVersionId = 'v2';
    const result = applyCanvasAcknowledgement(submitted, current, saved);
    expect(result.nodes[0]).toMatchObject({position: {x: 80, y: 90}, data: {prompt: 'typed', url: '/manual.mp4', selectedVideoVersionId: 'manual'}});
    expect(result.nodes[0]!.data.videoVersions).toEqual([{id: 'v1', url: '/v1.mp4'}, {id: 'v2', url: '/v2.mp4'}]);
});

test('late canvas acknowledgement does not resurrect removed nodes or replace newer result fields', async () => {
    const {applyCanvasAcknowledgement} = await import('../src/pages/canvas/canvasAcknowledgement');
    const submitted = doc(), current = doc(), saved = doc();
    current.nodes = []; saved.nodes[0]!.data.url = '/v2.mp4';
    expect(applyCanvasAcknowledgement(submitted, current, saved).nodes).toEqual([]);
    const newer = doc(); newer.nodes[0]!.data.videoVersions[0]!.url = '/updated-v1.mp4';
    saved.nodes[0]!.data.videoVersions.push({id: 'v2', url: '/v2.mp4'});
    expect(applyCanvasAcknowledgement(submitted, newer, saved).nodes[0]!.data.videoVersions)
        .toEqual([{id: 'v1', url: '/updated-v1.mp4'}, {id: 'v2', url: '/v2.mp4'}]);
});

test('acknowledgement treats result selection fields atomically when a local take changes', async () => {
    const {applyCanvasAcknowledgement} = await import('../src/pages/canvas/canvasAcknowledgement');
    const submitted = doc(), current = doc(), saved = doc();
    current.nodes[0]!.data.selectedVideoVersionId = 'manual';
    saved.nodes[0]!.data.url = '/v2.mp4'; saved.nodes[0]!.data.selectedVideoVersionId = 'v2';
    expect(applyCanvasAcknowledgement(submitted, current, saved).nodes[0]!.data)
        .toMatchObject({url: '/v1.mp4', selectedVideoVersionId: 'manual'});
});

test('acknowledgement adds save-time projected nodes and edges while preserving a newly edited local node', async () => {
    const {applyCanvasAcknowledgement} = await import('../src/pages/canvas/canvasAcknowledgement');
    const submitted = doc(), current = doc(), saved = doc();
    current.nodes[0]!.data.prompt = 'edited while saving';
    (saved.nodes as any[]).push({id: 'generated', type: 'image', position: {x: 4, y: 5}, data: {url: '/generated.png'}});
    (saved.edges as any[]).push({id: 'edge', source: 'generated', target: 'v'});
    const result = applyCanvasAcknowledgement(submitted, current, saved);
    expect((result.nodes as any[]).map(node => node.id)).toEqual(['v', 'generated']);
    expect((result.nodes[0] as any).data.prompt).toBe('edited while saving');
    expect(result.edges).toEqual([{id: 'edge', source: 'generated', target: 'v'}]);
});

test('live canvas acknowledgement keeps existing VueFlow identities and inserts projected nodes', async () => {
    const {reconcileAcknowledgedNodes} = await import('../src/pages/canvas/canvasAcknowledgement');
    const existing: any = {...doc().nodes[0], selected: true, dragging: true, dimensions: {width: 240, height: 200}};
    const after: any[] = [{...doc().nodes[0], data: {prompt: 'typed', url: '/v2.mp4'}}, {id: 'new', type: 'image', position: {x: 4, y: 5}, data: {label: 'new', url: '/image.png'}}];
    const result = reconcileAcknowledgedNodes([existing], after);
    expect(result[0]).toBe(existing); expect(result[0]).toMatchObject({selected: true, dragging: true, dimensions: {width: 240, height: 200}, data: {prompt: 'typed', url: '/v2.mp4'}});
    expect(result.map(node => node.id)).toEqual(['v', 'new']);
});
