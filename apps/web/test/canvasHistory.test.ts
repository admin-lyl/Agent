import { expect, test } from 'bun:test';
import { createHistoryDocument } from '../src/pages/canvas/historyDocument';
import { useCanvasHistory } from '../src/pages/canvas/useCanvasHistory';

test('undoing edits and deletion retains completed media, chosen output and task IDs', async () => {
  let doc: any = { nodes: [{ id: 'g', type: 'imageGeneration', position: { x: 0, y: 0 }, data: { label: '图片', prompt: 'before', status: 'idle' } }], edges: [] };
  const projection = createHistoryDocument();
  const history = useCanvasHistory(() => projection.snapshot(doc), value => { doc = projection.restore(value, doc); });
  history.reset();
  doc.nodes[0].data.prompt = 'after'; history.commit();
  Object.assign(doc.nodes[0].data, { status: 'done', jobId: 'job', jobTiming: { elapsedMs: 83000, finishedAt: 183000 }, url: 'selected.png', selectedImageAssetId: 'second', imageBatches: [{ jobId: 'job', assets: ['first', 'second'] }] });
  history.commit();
  await history.undo();
  expect(doc.nodes[0].data).toMatchObject({ prompt: 'before', status: 'done', jobId: 'job', jobTiming: { elapsedMs: 83000, finishedAt: 183000 }, url: 'selected.png', selectedImageAssetId: 'second' });
  expect(history.canUndo.value).toBe(false);
  await history.redo(); expect(doc.nodes[0].data.prompt).toBe('after');
  doc.nodes = []; history.commit(); await history.undo();
  expect(doc.nodes[0].data.imageBatches[0].assets).toEqual(['first', 'second']);
});

test('uploaded image replacement remains undoable and a pending polling update survives undo', async () => {
  let doc: any = { nodes: [{ id: 'i', type: 'image', position: { x: 0, y: 0 }, data: { label: 'image', url: 'original.png' } },
    { id: 'v', type: 'videoGeneration', position: { x: 300, y: 0 }, data: { label: 'video', status: 'running', jobId: 'v1' } }], edges: [] };
  const projection = createHistoryDocument(), original = projection.snapshot(doc);
  doc.nodes[0].data.url = 'replacement.png';
  doc.nodes[1].data = { ...doc.nodes[1].data, status: 'done', url: 'done.mp4' };
  doc = projection.restore(original, doc);
  expect(doc.nodes[0].data.url).toBe('original.png');
  expect(doc.nodes[1].data).toMatchObject({ jobId: 'v1', status: 'done', url: 'done.mp4' });
});
