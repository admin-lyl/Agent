import {expect, test} from 'bun:test';
import {Database} from 'bun:sqlite';
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createCanvasStore} from '../src/modules/canvas/canvasStore';
import {createCanvasService} from '../src/modules/canvas/canvasService';
import {createProductionManager, type ProductionState} from '../src/modules/production/production';

test('production merges results into current manual positions and labels, while a stale manual snapshot conflicts', () => {
    const directory = mkdtempSync(join(tmpdir(), 'h3-canvas-writers-')), file = join(directory, 'c.json'), db = new Database(':memory:');
    const project = {id: 'p', name: 'project', directory}, canvas = {id: 'c', file};
    writeFileSync(file, JSON.stringify({nodes: [
        {id: 'video', type: 'videoGeneration', position: {x: 1, y: 2}, data: {shotId: 'shot', label: 'original', prompt: 'original'}},
        {id: 'note', type: 'text', position: {x: 3, y: 4}, data: {text: 'keep'}}
    ], edges: [], meta: {}}));
    try {
        const service = createCanvasService(createCanvasStore(db, () => ({...canvas, projectId: 'p'})));
        const manager = createProductionManager({findProject: () => project, findCanvas: () => canvas, touch() {}, canvasService: service});
        const stale = service.read('p', 'c');
        service.mutate('p', 'c', 'manual', document => {
            document.nodes![0].position = {x: 900, y: 800}; document.nodes![0].data.label = 'new title'; document.nodes![0].data.prompt = 'new prompt';
        });
        const state = {projectId: 'p', canvasId: 'c', title: 'project', status: 'generating', progress: 30, stage: 'running',
            shots: [{id: 'shot', number: 1, title: 'old title', status: 'done', url: '/done.mp4', input: {prompt: 'old prompt'}, versions: []}],
            merge: {status: 'pending'}, createdAt: 1, updatedAt: 2} as ProductionState;
        manager.syncCanvas(canvas, state);
        const latest = service.read('p', 'c');
        expect(latest.document.nodes![0]).toMatchObject({position: {x: 900, y: 800}, data: {label: 'new title', prompt: 'new prompt', url: '/done.mp4'}});
        expect(latest.document.nodes![1]).toEqual(stale.document.nodes![1]);
        expect(() => service.write('p', 'c', stale.document, {commandId: crypto.randomUUID(), expectedDocumentRevision: stale.revision}, 'manual')).toThrow('刷新');
        const revision = latest.revision; manager.syncCanvas(canvas, state);
        expect(service.read('p', 'c').revision).toBe(revision);
    } finally {db.close(); rmSync(directory, {recursive: true, force: true});}
});
