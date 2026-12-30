import {expect, test} from 'bun:test';
import {createHistoryDocument} from '../src/pages/canvas/historyDocument';
import {useCanvasHistory} from '../src/pages/canvas/useCanvasHistory';
import {applyCanvasAcknowledgement, reconcileAcknowledgedNodes} from '../src/pages/canvas/canvasAcknowledgement';

test('a delayed result acknowledgement after compacting does not consume the next undo', async () => {
    let doc: any = {nodes: [{id: 'v', type: 'videoGeneration', position: {x: 0, y: 0},
        style: {width: '480px'}, data: {label: 'video', prompt: 'editable', width: 480, needsUpdate: true}}],
        edges: [], viewport: {x: 0, y: 0, zoom: 1}};
    const projection = createHistoryDocument();
    const history = useCanvasHistory(() => projection.snapshot(doc), value => {doc = projection.restore(value, doc);});
    history.reset();
    const submitted = structuredClone(doc), saved = structuredClone(doc);
    saved.nodes[0].data.needsUpdate = false;
    saved.nodes[0].data.status = 'done';
    saved.nodes[0].data.url = '/completed.mp4';
    doc.nodes[0].data.width = 280; doc.nodes[0].style.width = '280px';
    history.commit();
    const acknowledged = applyCanvasAcknowledgement(submitted, doc, saved);
    doc.nodes = reconcileAcknowledgedNodes(doc.nodes, acknowledged.nodes as any[]);
    history.commit(); // The page's debounced watcher fires after the receipt.
    await history.undo();
    expect(doc.nodes[0]).toMatchObject({style: {width: '480px'}, data: {width: 480, needsUpdate: false, status: 'done', url: '/completed.mp4'}});
    expect(history.canUndo.value).toBe(false);
    await history.redo();
    expect(doc.nodes[0]).toMatchObject({style: {width: '280px'}, data: {width: 280, needsUpdate: false, status: 'done', url: '/completed.mp4'}});
});

test('a semantically unchanged Agent document with reordered keys keeps compact as one undo step', async () => {
    let doc: any = {nodes: [{id: 'v', type: 'videoGeneration', position: {x: 0, y: 0},
        style: {width: '480px'}, data: {label: 'video', prompt: 'editable', width: 480, params: {ratio: '16:9', duration: 5}}}], edges: []};
    const projection = createHistoryDocument();
    const history = useCanvasHistory(() => projection.snapshot(doc), value => {doc = projection.restore(value, doc);});
    history.reset();
    doc.nodes[0].data.width = 280; doc.nodes[0].style.width = '280px'; history.commit();
    const reverse = (value: any): any => Array.isArray(value) ? value.map(reverse) : value && typeof value === 'object'
        ? Object.fromEntries(Object.entries(value).reverse().map(([key, child]) => [key, reverse(child)])) : value;
    doc = reverse(doc);
    history.commit();
    await history.undo();
    expect(doc.nodes[0]).toMatchObject({style: {width: '480px'}, data: {width: 480}});
    expect(history.canUndo.value).toBe(false);
});

test('production metadata arriving after a resize stays current through undo and redo', async () => {
    let doc: any = {nodes: [{id: 'v', type: 'videoGeneration', position: {x: 0, y: 0},
        data: {width: 480, mediaMetadata: {width: 640}, firstFrameInfo: {source: 'old'}, deliveryOutput: {status: 'old'}}}], edges: []};
    const projection = createHistoryDocument();
    const history = useCanvasHistory(() => projection.snapshot(doc), value => {doc = projection.restore(value, doc);});
    history.reset(); doc.nodes[0].data.width = 280; history.commit();
    Object.assign(doc.nodes[0].data, {mediaMetadata: {width: 1280}, firstFrameInfo: {source: 'new'}, deliveryOutput: {status: 'new'}});
    history.commit();
    await history.undo();
    expect(doc.nodes[0].data).toEqual({width: 480, mediaMetadata: {width: 1280}, firstFrameInfo: {source: 'new'}, deliveryOutput: {status: 'new'}});
    await history.redo();
    expect(doc.nodes[0].data.width).toBe(280);
    expect(doc.nodes[0].data.mediaMetadata.width).toBe(1280);
});

test('background invalidation on a storyboard does not hide a real node ordering edit', async () => {
    let doc: any = {nodes: [
        {id: 'a', type: 'storyboardShot', position: {x: 0, y: 0}, data: {script: 'first', needsUpdate: true}},
        {id: 'b', type: 'storyboardShot', position: {x: 300, y: 0}, data: {script: 'second'}}
    ], edges: []};
    const projection = createHistoryDocument();
    const history = useCanvasHistory(() => projection.snapshot(doc), value => {doc = projection.restore(value, doc);});
    history.reset(); doc.nodes.reverse(); history.commit();
    doc.nodes[1].data.needsUpdate = false; history.commit();
    await history.undo();
    expect(doc.nodes.map((node: any) => node.id)).toEqual(['a', 'b']);
    expect(doc.nodes[0].data).toEqual({script: 'first', needsUpdate: false});
    await history.redo(); expect(doc.nodes.map((node: any) => node.id)).toEqual(['b', 'a']);
});

test('undoing edits and deletion retains completed media, chosen output and task IDs', async () => {
    let doc: any = {
        nodes: [{
            id: 'g',
            type: 'imageGeneration',
            position: {x: 0, y: 0},
            data: {label: '图片', prompt: 'before', status: 'idle'}
        }], edges: []
    };
    const projection = createHistoryDocument();
    const history = useCanvasHistory(() => projection.snapshot(doc), value => {
        doc = projection.restore(value, doc);
    });
    history.reset();
    doc.nodes[0].data.prompt = 'after';
    history.commit();
    Object.assign(doc.nodes[0].data, {
        status: 'done',
        jobId: 'job',
        jobTiming: {elapsedMs: 83000, finishedAt: 183000},
        url: 'selected.png',
        selectedImageAssetId: 'second',
        imageBatches: [{jobId: 'job', assets: ['first', 'second']}]
    });
    history.commit();
    await history.undo();
    expect(doc.nodes[0].data).toMatchObject({
        prompt: 'before',
        status: 'done',
        jobId: 'job',
        jobTiming: {elapsedMs: 83000, finishedAt: 183000},
        url: 'selected.png',
        selectedImageAssetId: 'second'
    });
    expect(history.canUndo.value).toBe(false);
    await history.redo();
    expect(doc.nodes[0].data.prompt).toBe('after');
    doc.nodes = [];
    history.commit();
    await history.undo();
    expect(doc.nodes[0].data.imageBatches[0].assets).toEqual(['first', 'second']);
});

test('uploaded image replacement remains undoable and a pending polling update survives undo', async () => {
    let doc: any = {
        nodes: [{id: 'i', type: 'image', position: {x: 0, y: 0}, data: {label: 'image', url: 'original.png'}},
            {
                id: 'v',
                type: 'videoGeneration',
                position: {x: 300, y: 0},
                data: {label: 'video', status: 'running', jobId: 'v1'}
            }], edges: []
    };
    const projection = createHistoryDocument(), original = projection.snapshot(doc);
    doc.nodes[0].data.url = 'replacement.png';
    doc.nodes[1].data = {...doc.nodes[1].data, status: 'done', url: 'done.mp4'};
    doc = projection.restore(original, doc);
    expect(doc.nodes[0].data.url).toBe('original.png');
    expect(doc.nodes[1].data).toMatchObject({jobId: 'v1', status: 'done', url: 'done.mp4'});
});

test('one arrange history step restores positions, layout modes and viewport', async () => {
    let doc: any = {
        nodes: [
            {
                id: 'group',
                type: 'canvasGroup',
                position: {x: 400, y: 300},
                data: {agentManaged: true, agentSection: 'assets', layoutMode: 'manual'}
            },
            {
                id: 'asset',
                type: 'imageGeneration',
                parentNode: 'group',
                position: {x: 900, y: 700},
                data: {agentManaged: true, layoutMode: 'manual'}
            },
        ], edges: [], viewport: {x: 160, y: 80, zoom: 1.2}
    };
    const projection = createHistoryDocument();
    const history = useCanvasHistory(() => projection.snapshot(doc), value => {
        doc = projection.restore(value, doc);
    });
    history.reset();
    doc.nodes[0].position = {x: 0, y: 0};
    doc.nodes[1].position = {x: 40, y: 76};
    doc.nodes[0].data.layoutMode = 'auto';
    doc.nodes[1].data.layoutMode = 'auto';
    doc.viewport = {x: -300, y: 100, zoom: 0.5};
    history.commit();
    await history.undo();
    expect(doc.nodes.map((node: any) => [node.position, node.data.layoutMode])).toEqual([
        [{x: 400, y: 300}, 'manual'], [{x: 900, y: 700}, 'manual'],
    ]);
    expect(doc.viewport).toEqual({x: 160, y: 80, zoom: 1.2});
    expect(history.canUndo.value).toBe(false);
    await history.redo();
    expect(doc.viewport).toEqual({x: -300, y: 100, zoom: 0.5});
});
