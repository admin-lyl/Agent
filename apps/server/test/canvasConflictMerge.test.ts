import {Database} from 'bun:sqlite';
import {expect, test} from 'bun:test';
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createCanvasService} from '../src/modules/canvas/canvasService';
import {createCanvasStore} from '../src/modules/canvas/canvasStore';

function fixture(fault?: (stage: 'candidate' | 'prepared' | 'replaced' | 'receipt') => void) {
    const directory = mkdtempSync(join(tmpdir(), 'h3-canvas-conflict-')), file = join(directory, 'canvas.json'), db = new Database(':memory:');
    writeFileSync(file, JSON.stringify({toonflowCanvas: true, version: 2, nodes: [{id: 'video', type: 'videoGeneration', position: {x: 10, y: 20}, data: {prompt: 'old', status: 'idle', url: '/old.mp4', videoVersions: [{id: 'v1', url: '/old.mp4'}]}}], edges: [], viewport: {x: 0, y: 0, zoom: 1}, meta: {}}));
    const service = createCanvasService(createCanvasStore(db, () => ({id: 'c', projectId: 'p', file}), {fault}));
    return {service, db, reopen: () => createCanvasService(createCanvasStore(db, () => ({id: 'c', projectId: 'p', file}), {fault})), close: () => {db.close(); rmSync(directory, {recursive: true, force: true});}};
}

test('stale HTTP canvas save merges local edits with a trusted background projection using the original command', () => {
    const f = fixture();
    try {
        const baseline = f.service.read('p', 'c').document;
        f.service.mutate('p', 'c', 'video-rework.publish', document => {
            document.nodes![0]!.data.status = 'done'; document.nodes![0]!.data.url = '/new.mp4';
            document.nodes![0]!.data.videoVersions = [{id: 'v1', url: '/old.mp4'}, {id: 'v2', url: '/new.mp4'}];
        });
        const local = structuredClone(baseline); local.nodes![0]!.position = {x: 900, y: 800}; local.nodes![0]!.data.prompt = 'manual';
        const result = f.service.save('p', 'c', local, {commandId: crypto.randomUUID(), expectedDocumentRevision: 0}, document => ({document}), true);
        expect(result.revision).toBe(2);
        expect(result.document?.nodes![0]!.data.url).toBe('/new.mp4');
        expect(f.service.read('p', 'c').document.nodes![0]).toMatchObject({position: {x: 900, y: 800}, data: {prompt: 'manual', status: 'done', url: '/new.mp4'}});
    } finally { f.close(); }
});

test('managed task completion merges its historical parameters and pending review without blocking node sends', () => {
    const f = fixture();
    try {
        f.service.mutate('p', 'c', 'http.save', document => {Object.assign(document.nodes![0]!.data, {agentManaged: true, agentKind: 'image', targetId: 'shot', modelId: 'chosen-model'});});
        const baseline = f.service.read('p', 'c');
        f.service.mutate('p', 'c', 'agent.sync', document => {Object.assign(document.nodes![0]!.data, {status: 'done', url: '/generated.png', model: 'chosen-model', params: {ratio: '1:1'}, review: {status: 'pending'}});});
        const local = structuredClone(baseline.document); local.nodes![0]!.position.x = 90;
        const receipt = f.service.save('p', 'c', local, {commandId: crypto.randomUUID(), expectedDocumentRevision: baseline.revision}, document => ({document}), true);
        expect(receipt.document!.nodes![0]).toMatchObject({position: {x: 90, y: 20}, data: {modelId: 'chosen-model', url: '/generated.png', review: {status: 'pending'}, params: {ratio: '1:1'}}});
    } finally {f.close();}
});

test('stale save reports a field conflict when local and background both change the same field', () => {
    const f = fixture();
    try {
        const baseline = f.service.read('p', 'c').document;
        f.service.mutate('p', 'c', 'video-rework.publish', document => {document.nodes![0]!.data.url = '/background.mp4';});
        const local = structuredClone(baseline); local.nodes![0]!.data.url = '/manual.mp4';
        expect(() => f.service.save('p', 'c', local, {commandId: crypto.randomUUID(), expectedDocumentRevision: 0}, document => ({document}), true))
            .toThrow('画布已更新');
    } finally { f.close(); }
});

test('stale save never auto-merges across another HTTP save', () => {
    const f = fixture();
    try {
        const baseline = f.service.read('p', 'c').document;
        f.service.mutate('p', 'c', 'http.save', document => {document.nodes![0]!.data.prompt = 'other window';});
        const local = structuredClone(baseline); local.nodes![0]!.position = {x: 900, y: 800};
        expect(() => f.service.save('p', 'c', local, {commandId: crypto.randomUUID(), expectedDocumentRevision: 0}, document => ({document}), true))
            .toThrow('画布已更新');
    } finally { f.close(); }
});

test('a client without acknowledgement support keeps the revision-conflict response', () => {
    const f = fixture();
    try {
        const local = f.service.read('p', 'c').document;
        f.service.mutate('p', 'c', 'video-rework.publish', document => {document.nodes![0]!.data.videoVersions.push({id: 'v2', url: '/new.mp4'});});
        local.nodes![0]!.data.prompt = 'old client';
        expect(() => f.service.save('p', 'c', local, {commandId: crypto.randomUUID(), expectedDocumentRevision: 0}, document => ({document}))).toThrow('画布已更新');
    } finally {f.close();}
});

test('a background input edit reverted by a later projection still blocks reconciliation', () => {
    const f = fixture();
    try {
        const local = f.service.read('p', 'c').document;
        f.service.mutate('p', 'c', 'agent.sync', document => {document.nodes![0]!.data.prompt = 'temporary changed input';});
        f.service.mutate('p', 'c', 'agent.sync', document => {document.nodes![0]!.data.prompt = 'old'; document.nodes![0]!.data.status = 'done';});
        local.nodes![0]!.position.x = 80;
        expect(() => f.service.save('p', 'c', local, {commandId: crypto.randomUUID(), expectedDocumentRevision: 0}, document => ({document}), true)).toThrow('画布已更新');
    } finally {f.close();}
});

test('save-time projection changes are acknowledged even when the submitted revision is current', () => {
    const f = fixture();
    try {
        const local = f.service.read('p', 'c').document;
        const receipt = f.service.save('p', 'c', local, {commandId: crypto.randomUUID(), expectedDocumentRevision: 0}, document => {
            document.nodes![0]!.data.status = 'done'; return {document};
        }, true);
        expect(receipt.document!.nodes![0]!.data.status).toBe('done');
    } finally {f.close();}
});

test('ambiguous duplicate node identities remain conflicts during reconciliation', () => {
    const f = fixture();
    try {
        const local = f.service.read('p', 'c').document;
        f.service.mutate('p', 'c', 'video-rework.publish', document => {document.nodes![0]!.data.status = 'done';});
        local.nodes!.push(structuredClone(local.nodes![0]));
        expect(() => f.service.save('p', 'c', local, {commandId: crypto.randomUUID(), expectedDocumentRevision: 0}, document => ({document}), true)).toThrow('画布已更新');
    } finally {f.close();}
});

test.each(['prompt', 'referenceImageUrl', 'shotOrder', 'params'])('a trusted background source cannot hide an input change to %s', field => {
    const f = fixture();
    try {
        const local = f.service.read('p', 'c').document;
        f.service.mutate('p', 'c', 'agent.sync', document => {document.nodes![0]!.data[field] = field === 'params' ? {duration: 9} : field === 'shotOrder' ? ['new'] : 'changed';});
        local.nodes![0]!.position = {x: 30, y: 40};
        expect(() => f.service.save('p', 'c', local, {commandId: crypto.randomUUID(), expectedDocumentRevision: 0}, document => ({document}), true)).toThrow('画布已更新');
    } finally {f.close();}
});

test.each(['position', 'nodes', 'edges'])('background %s structure or layout changes remain explicit conflicts', field => {
    const f = fixture();
    try {
        const local = f.service.read('p', 'c').document;
        f.service.mutate('p', 'c', 'agent.sync', document => {
            if (field === 'position') document.nodes![0]!.position.x = 50;
            else if (field === 'nodes') document.nodes!.push({id: 'added'});
            else document.edges = [{id: 'edge', source: 'video', target: 'video'}];
        });
        local.nodes![0]!.data.prompt = 'manual';
        expect(() => f.service.save('p', 'c', local, {commandId: crypto.randomUUID(), expectedDocumentRevision: 0}, document => ({document}), true)).toThrow('画布已更新');
    } finally {f.close();}
});

test('background selection changes conflict with local selection metadata as one unit', () => {
    const f = fixture();
    try {
        const local = f.service.read('p', 'c').document;
        f.service.mutate('p', 'c', 'generation.publish', document => {document.nodes![0]!.data.url = '/new.mp4'; document.nodes![0]!.data.selectedVideoVersionId = 'v2';});
        local.nodes![0]!.data.selectedVideoVersionId = 'manual-selection';
        expect(() => f.service.save('p', 'c', local, {commandId: crypto.randomUUID(), expectedDocumentRevision: 0}, document => ({document}), true)).toThrow('画布已更新');
    } finally {f.close();}
});

test('a background URL update cannot combine with a local-only selection ID change', () => {
    const f = fixture();
    try {
        const local = f.service.read('p', 'c').document;
        f.service.mutate('p', 'c', 'generation.publish', document => {document.nodes![0]!.data.url = '/new.mp4';});
        local.nodes![0]!.data.selectedVideoVersionId = 'manual-selection';
        expect(() => f.service.save('p', 'c', local, {commandId: crypto.randomUUID(), expectedDocumentRevision: 0}, document => ({document}), true)).toThrow('画布已更新');
    } finally {f.close();}
});

test('local node order survives a background result update', () => {
    const f = fixture();
    try {
        f.service.mutate('p', 'c', 'http.save', document => {document.nodes!.push({id: 'note', type: 'text', position: {x: 5, y: 5}, data: {text: 'keep'}});});
        const local = f.service.read('p', 'c').document; local.nodes!.reverse();
        f.service.mutate('p', 'c', 'video-rework.publish', document => {document.nodes![0]!.data.status = 'done';});
        const receipt = f.service.save('p', 'c', local, {commandId: crypto.randomUUID(), expectedDocumentRevision: 1}, document => ({document}), true);
        expect(receipt.document!.nodes!.map(node => node.id)).toEqual(['note', 'video']);
    } finally {f.close();}
});

test('a missing or expired baseline falls back to the original revision conflict', () => {
    const f = fixture();
    try {
        const local = f.service.read('p', 'c').document;
        for (let i = 0; i < 32; i++) f.service.mutate('p', 'c', 'video-rework.publish', document => {document.nodes![0]!.data.progress = i;});
        expect((f.db.query('SELECT count(*) AS total FROM canvas_revision_snapshots').get() as any).total).toBeLessThanOrEqual(32);
        expect(() => f.service.save('p', 'c', local, {commandId: crypto.randomUUID(), expectedDocumentRevision: 0}, document => ({document}), true)).toThrow('画布已更新');
        const later = f.service.read('p', 'c');
        f.service.mutate('p', 'c', 'generation.publish', document => {document.nodes![0]!.data.progress = 99;});
        f.db.query('DELETE FROM canvas_revision_snapshots WHERE revision=?').run(later.revision);
        expect(() => f.service.save('p', 'c', later.document, {commandId: crypto.randomUUID(), expectedDocumentRevision: later.revision}, document => ({document}), true)).toThrow('画布已更新');
    } finally {f.close();}
});

test('a recreated service uses the same durable baseline and merged receipt', () => {
    const f = fixture();
    try {
        const local = f.service.read('p', 'c').document;
        f.service.mutate('p', 'c', 'agent.sync', document => {document.nodes![0]!.data.taskStatus = 'succeeded';});
        local.nodes![0]!.data.prompt = 'manual';
        const command = {commandId: crypto.randomUUID(), expectedDocumentRevision: 0};
        const receipt = f.reopen().save('p', 'c', local, command, document => ({document}), true);
        expect(f.reopen().save('p', 'c', local, command, () => {throw Error('must replay');}, true)).toMatchObject({documentRevision: 2, document: receipt.document, replay: true});
    } finally {f.close();}
});

test('oversized baselines retain strict CAS without storing the document in snapshot history', () => {
    const f = fixture();
    try {
        f.service.mutate('p', 'c', 'fixture', document => {document.nodes![0]!.data.prompt = 'x'.repeat(2 * 1024 * 1024);});
        const local = f.service.read('p', 'c');
        f.service.mutate('p', 'c', 'video-rework.publish', document => {document.nodes![0]!.data.status = 'done';});
        expect(f.db.query('SELECT 1 FROM canvas_revision_snapshots WHERE revision=?').get(local.revision)).toBeNull();
        expect(() => f.service.save('p', 'c', local.document, {commandId: crypto.randomUUID(), expectedDocumentRevision: local.revision}, document => ({document}), true)).toThrow('画布已更新');
    } finally {f.close();}
});

test.each(['prepared', 'replaced', 'receipt'] as const)('a merged command at the %s window keeps its identity until exact recovery', stage => {
    let failing = false; const f = fixture(current => {if (failing && current === stage) throw Error('crash');});
    try {
        const local = f.service.read('p', 'c').document;
        f.service.mutate('p', 'c', 'generation.publish', document => {document.nodes![0]!.data.status = 'done';});
        const command = {commandId: crypto.randomUUID(), expectedDocumentRevision: 0}; local.nodes![0]!.data.prompt = 'manual';
        failing = true;
        expect(() => f.service.save('p', 'c', local, command, document => ({document}), true)).toThrow('待核对');
        expect(() => f.service.save('p', 'c', local, command, document => ({document}), true)).toThrow('未决');
        failing = false; const recovered = f.reopen(); recovered.recover('p', 'c');
        if (stage === 'prepared') expect(() => recovered.save('p', 'c', local, command, document => ({document}), true)).toThrow('中止');
        else {
            const receipt = recovered.save('p', 'c', local, command, () => {throw Error('must replay');}, true);
            expect(receipt).toMatchObject({replay: true, documentRevision: 2});
            expect(receipt.document!.nodes![0]!.data).toMatchObject({prompt: 'manual', status: 'done'});
        }
    } finally {f.close();}
});

test('the original merged command replays after later saves without changing its request or result', () => {
    const f = fixture();
    try {
        const local = f.service.read('p', 'c').document;
        f.service.mutate('p', 'c', 'video-rework.publish', document => {document.nodes![0]!.data.videoVersions.push({id: 'v2', url: '/new.mp4'});});
        local.nodes![0]!.data.prompt = 'manual';
        const command = {commandId: crypto.randomUUID(), expectedDocumentRevision: 0};
        const receipt = f.service.save('p', 'c', local, command, document => ({document}), true);
        const later = f.service.read('p', 'c').document; later.nodes![0]!.data.prompt = 'later';
        f.service.save('p', 'c', later, {commandId: crypto.randomUUID(), expectedDocumentRevision: 2}, document => ({document}), true);
        const replay = f.service.save('p', 'c', local, command, () => {throw Error('must not merge again');}, true);
        expect(replay).toMatchObject({replay: true, revision: receipt.revision});
        expect(replay.document).toEqual(receipt.document);
        expect(() => f.service.save('p', 'c', local, {...command, expectedDocumentRevision: 3}, document => ({document}), true)).toThrow('不同');
        expect(f.service.read('p', 'c').document.nodes![0]!.data.prompt).toBe('later');
    } finally {f.close();}
});
