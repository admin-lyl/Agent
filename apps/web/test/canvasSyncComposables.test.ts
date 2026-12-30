import {expect, test} from 'bun:test';
import {ref} from 'vue';
import type {AgentState} from '@h3-video/shared/agentProject';

function deferred<T>() {let resolve!: (value: T) => void; const promise = new Promise<T>(done => {resolve = done;}); return {promise, resolve};}

test('a managed canvas acknowledgement with implicit default edge types completes one save', async () => {
    const {useCanvasPersistence} = await import('../src/pages/canvas/useCanvasPersistence');
    const {serializeCanvasSnapshot} = await import('../src/pages/canvas/canvasModel');
    let document: any = {nodes: [{id: 'image', type: 'imageGeneration', position: {x: 0, y: 0}, data: {label: 'image', agentManaged: true}}],
        edges: [{id: 'e', source: 'text', target: 'image', sourceHandle: 'text', targetHandle: 'prompt', type: 'simplebezier'}], viewport: {x: 0, y: 0, zoom: 1}, meta: {name: 'c'}};
    let writes = 0;
    const persistence = useCanvasPersistence({projectId: 'p', canvasId: 'c', name: ref('c'), loaded: ref(true),
        read: () => serializeCanvasSnapshot(document), isDeleted: () => false, notifyError() {}, onRenamed() {},
        applyAcknowledged(_submitted, saved) {document = structuredClone(saved); return serializeCanvasSnapshot(saved);},
        api: {save: async () => {if (++writes > 2) throw Error('repeated equivalent save');
            const saved = structuredClone(document); delete saved.edges[0].type;
            saved.meta.writeCommit = {documentRevision: 2};
            return {documentRevision: 2, document: saved};}, rename: async () => {}, load: async () => document},
        storage: {get: async () => undefined, set: async () => {}}});
    persistence.initialize(serializeCanvasSnapshot(document));
    expect(await persistence.flushSave()).toBe(true);
    expect(writes).toBe(1); expect(persistence.dirty.value).toBe(false);
    persistence.dispose();
});

test('an Agent refresh begun before a completed local save cannot replace the new document or revision', async () => {
    const {useAgentCanvasSync} = await import('../src/pages/canvas/useAgentCanvasSync');
    const response = deferred<any>();
    let token = 'revision:1/snapshot:A', document = 'A', revision = 1, dirty = false;
    const sync = useAgentCanvasSync({projectId: 'p', canvasId: 'c', loaded: ref(true), conversationId: ref('default'),
        canApply: () => !dirty, snapshotToken: () => token,
        applyDocument: async value => {document = String(value.nodes[0]); revision = Number((value.meta?.writeCommit as any)?.documentRevision);},
        api: {initialize: async () => {}, read: async () => ({revision: 3} as AgentState), loadCanvas: () => response.promise}});
    const pending = sync.refresh();
    await Promise.resolve(); await Promise.resolve();
    dirty = true; document = 'manual'; revision = 2; token = 'revision:2/snapshot:manual'; dirty = false;
    response.resolve({nodes: ['A'], edges: [], viewport: {x: 0, y: 0, zoom: 1}, meta: {writeCommit: {documentRevision: 1}}});
    await pending;
    expect(document).toBe('manual'); expect(revision).toBe(2);
    expect(sync.state.value?.revision).toBe(3);
    sync.dispose();
});

test('Agent state is read before its canvas projection so a published document revision is not stale', async () => {
    const {useAgentCanvasSync} = await import('../src/pages/canvas/useAgentCanvasSync');
    const order: string[] = []; let serverRevision = 1, localDocument = '', localRevision = 0;
    const sync = useAgentCanvasSync({projectId: 'p', canvasId: 'c', loaded: ref(true), conversationId: ref('default'),
        canApply: () => true, snapshotToken: () => 'clean',
        applyDocument: async value => {localDocument = String(value.nodes[0]); localRevision = Number((value.meta?.writeCommit as any)?.documentRevision);},
        api: {initialize: async () => {}, read: async () => {order.push('agent'); await Promise.resolve(); serverRevision = 2; return {revision: 4} as AgentState;},
            loadCanvas: async () => {order.push('canvas'); return {nodes: ['published'], edges: [], viewport: {x: 0, y: 0, zoom: 1}, meta: {writeCommit: {documentRevision: serverRevision}}};}}});
    await sync.refresh(true);
    expect(order).toEqual(['agent', 'canvas']); expect(localDocument).toBe('published'); expect(localRevision).toBe(2);
    sync.dispose();
});

test('an invalidated Agent refresh is discarded and forced refreshes serialize until disposal', async () => {
    const {useAgentCanvasSync} = await import('../src/pages/canvas/useAgentCanvasSync');
    const first = deferred<any>(), second = deferred<any>(); let reads = 0, applied = 0;
    const sync = useAgentCanvasSync({projectId: 'p', canvasId: 'c', loaded: ref(true), conversationId: ref('default'),
        canApply: () => true, snapshotToken: () => 'clean', applyDocument: async () => {applied++;},
        api: {initialize: async () => {}, read: () => ++reads === 1 ? first.promise : second.promise,
            loadCanvas: async () => ({nodes: [], edges: [], viewport: {x: 0, y: 0, zoom: 1}})}});
    const old = sync.refresh(); sync.invalidate(); const next = sync.refresh(true);
    expect(reads).toBe(1); first.resolve({revision: 1}); await old;
    expect(sync.state.value).toBeUndefined(); expect(applied).toBe(0);
    sync.dispose(); second.resolve({revision: 2}); await next;
    expect(applied).toBe(0); expect(sync.state.value).toBeUndefined();
});

test('a disposed Agent sync cannot initialize again after a delayed page load', async () => {
    const {useAgentCanvasSync} = await import('../src/pages/canvas/useAgentCanvasSync');
    let calls = 0;
    const sync = useAgentCanvasSync({projectId: 'p', canvasId: 'c', loaded: ref(true), conversationId: ref('default'),
        canApply: () => true, snapshotToken: () => 'clean', applyDocument: async () => {},
        api: {initialize: async () => {calls++;}, read: async () => {throw Error('unused');}, loadCanvas: async () => {throw Error('unused');}}});
    sync.dispose(); await sync.initialize(); sync.start(); await sync.refresh(true);
    expect(calls).toBe(0);
});

test('a lost canvas save response retries the original command and version before later edits', async () => {
    const {useCanvasPersistence} = await import('../src/pages/canvas/useCanvasPersistence');
    let snapshot = JSON.stringify({nodes: ['A'], edges: [], viewport: {x: 0, y: 0, zoom: 1}, meta: {name: 'c'}});
    let first = true; const writes: any[] = [], drafts: any[] = [];
    const persistence = useCanvasPersistence({projectId: 'p', canvasId: 'c', name: ref('c'), read: () => snapshot,
        loaded: ref(true), isDeleted: () => false, notifyError() {}, onRenamed() {},
        api: {save: async (_id, document, command) => {writes.push({document, command}); if (first) {first = false; throw Error('response lost');} return {documentRevision: writes.length === 2 ? 2 : 3};}, rename: async () => {}, load: async () => {throw Error('unused');}},
        storage: {get: async () => undefined, set: async value => {drafts.push(value);}}});
    persistence.adoptRevision(1); persistence.initialize('old');
    expect(await persistence.save()).toBe(false);
    snapshot = snapshot.replace('A', 'B');
    expect(await persistence.save()).toBe(true);
    expect(writes.map(write => write.command.expectedDocumentRevision)).toEqual([1, 1, 2]);
    expect(writes[0].command.commandId).toBe(writes[1].command.commandId);
    expect(writes.map(write => write.document.nodes[0])).toEqual(['A', 'A', 'B']);
    expect(drafts[0].commandId).toBe(writes[0].command.commandId);
    persistence.dispose();
});

test('a merged save receipt updates the live result before the next local edit is saved', async () => {
    const {useCanvasPersistence} = await import('../src/pages/canvas/useCanvasPersistence');
    const response = deferred<any>();
    const base: any = {nodes: [{id: 'v', type: 'videoGeneration', position: {x: 1, y: 2}, data: {prompt: 'first', url: '/old.mp4'}}], edges: [], viewport: {x: 0, y: 0, zoom: 1}, meta: {name: 'c'}};
    let snapshot = JSON.stringify(base); const writes: any[] = [];
    const persistence = useCanvasPersistence({projectId: 'p', canvasId: 'c', name: ref('c'), read: () => snapshot,
        loaded: ref(true), isDeleted: () => false, notifyError() {}, onRenamed() {},
        applyAcknowledged: (submitted, saved) => {
            const current = JSON.parse(snapshot); current.nodes[0].data.url = saved.nodes[0].data.url; snapshot = JSON.stringify(current);
            return JSON.stringify(saved);
        },
        api: {save: async (_id, document, command) => {writes.push({document, command}); return writes.length === 1 ? response.promise : {documentRevision: 4};}, rename: async () => {}, load: async () => {throw Error('unused');}},
        storage: {get: async () => undefined, set: async () => {}}});
    persistence.adoptRevision(1); persistence.initialize('old');
    const saving = persistence.save(); await Promise.resolve(); await Promise.resolve();
    base.nodes[0].data.prompt = 'typed while saving'; snapshot = JSON.stringify(base); persistence.changed();
    const saved = JSON.parse(writes[0].document ? JSON.stringify(writes[0].document) : '{}'); saved.nodes[0].data.url = '/new.mp4';
    response.resolve({documentRevision: 3, document: saved});
    expect(await saving).toBe(true);
    expect(writes).toHaveLength(2); expect(writes[1].command.expectedDocumentRevision).toBe(3);
    expect(writes[1].document.nodes[0].data).toEqual({prompt: 'typed while saving', url: '/new.mp4'});
    expect(writes[0].command.commandId).not.toBe(writes[1].command.commandId);
    persistence.dispose();
});

test('a revision conflict preserves the local draft and explicit latest-load starts at the latest revision', async () => {
    const {useCanvasPersistence} = await import('../src/pages/canvas/useCanvasPersistence');
    let snapshot = JSON.stringify({nodes: ['local'], edges: [], viewport: {x: 0, y: 0, zoom: 1}, meta: {name: 'c'}});
    const writes: any[] = [], drafts: any[] = []; let loadedDocument = '';
    const persistence = useCanvasPersistence({projectId: 'p', canvasId: 'c', name: ref('c'), read: () => snapshot,
        loaded: ref(true), isDeleted: () => false, notifyError() {}, onRenamed() {},
        applyLoaded: async value => {loadedDocument = String(value.nodes[0]); snapshot = JSON.stringify(value);},
        api: {save: async (_id, document, command) => {writes.push({document, command}); if (writes.length === 1) throw Object.assign(Error('canvas changed'), {status: 409, errorCode: 'CANVAS_REVISION_CONFLICT'}); return {documentRevision: 6};},
            rename: async () => {}, load: async () => ({nodes: ['server'], edges: [], viewport: {x: 0, y: 0, zoom: 1}, meta: {name: 'c', writeCommit: {documentRevision: 5}}})},
        storage: {get: async () => drafts.at(-1), set: async value => {drafts.push(value);}}});
    persistence.adoptRevision(4); persistence.initialize('old');
    expect(await persistence.save()).toBe(false);
    const failed = writes[0]; expect(failed.command.expectedDocumentRevision).toBe(4);
    expect(drafts[0].document.nodes).toEqual(['local']); expect(drafts[0].commandId).toBe(failed.command.commandId);
    await persistence.loadLatest();
    expect(loadedDocument).toBe('server'); expect(persistence.recoveredDraft.value?.document.nodes).toEqual(['local']);
    expect(await persistence.save(true)).toBe(true);
    expect(writes).toHaveLength(2); expect(writes[1].command.expectedDocumentRevision).toBe(5);
    expect(writes[1].document.nodes).toEqual(['server']);
    persistence.dispose();
});

test('loading the latest canvas does not wait for another draft read after restoring the live document', async () => {
    const {useCanvasPersistence} = await import('../src/pages/canvas/useCanvasPersistence');
    const storedDraftRead = deferred<any>(); let snapshot = JSON.stringify({nodes: ['local'], meta: {name: 'c'}}), applied = false;
    const writes: any[] = [];
    const persistence = useCanvasPersistence({projectId: 'p', canvasId: 'c', name: ref('c'), read: () => snapshot,
        loaded: ref(true), isDeleted: () => false, notifyError() {}, onRenamed() {},
        applyLoaded: async value => {snapshot = JSON.stringify(value); applied = true;},
        api: {save: async (_id, document) => {writes.push(document); return {documentRevision: 6};}, rename: async () => {},
            load: async () => ({nodes: ['server'], edges: [], viewport: {x: 0, y: 0, zoom: 1}, meta: {name: 'c', writeCommit: {documentRevision: 5}}})},
        storage: {get: () => storedDraftRead.promise, set: async () => {}}});
    persistence.initialize(snapshot); const loading = persistence.loadLatest();
    for (let i = 0; i < 8 && !applied; i++) await Promise.resolve();
    await Promise.resolve(); await Promise.resolve();
    snapshot = snapshot.replace('server', 'new local edit'); persistence.changed();
    storedDraftRead.resolve(undefined); await loading; await persistence.save();
    expect(writes.map(value => value.nodes[0])).toEqual(['new local edit']);
    persistence.dispose();
});

test('continuing after a latest-load keeps the recovery backup and edits the latest canvas', async () => {
    const {useCanvasPersistence} = await import('../src/pages/canvas/useCanvasPersistence');
    const {createUiStorage} = await import('../src/lib/uiStorage');
    const local = new Map<string, string>();
    const storage = createUiStorage({desktop: false, local: {
        getItem: key => local.get(key) ?? null,
        setItem: (key, value) => {local.set(key, value);},
        removeItem: key => {local.delete(key);},
    }});
    let snapshot = JSON.stringify({nodes: ['local draft'], edges: [], viewport: {x: 0, y: 0, zoom: 1}, meta: {name: 'c'}});
    const writes: {document: unknown; revision: number}[] = [];
    const persistence = useCanvasPersistence({projectId: 'p', canvasId: 'c', name: ref('c'), read: () => snapshot,
        loaded: ref(true), isDeleted: () => false, notifyError() {}, onRenamed() {},
        applyLoaded: async value => {snapshot = JSON.stringify(value);},
        api: {save: async (_id, document, command) => {writes.push({document, revision: command.expectedDocumentRevision}); return {documentRevision: 6};},
            rename: async () => {}, load: async () => ({nodes: ['latest'], edges: [], viewport: {x: 0, y: 0, zoom: 1}, meta: {name: 'c', writeCommit: {documentRevision: 5}}})},
        storage: {get: () => storage.get('h3-canvas-pending-draft-v1'), set: value => storage.set('h3-canvas-pending-draft-v1', value)}});
    persistence.adoptRevision(4); persistence.initialize(snapshot);
    try {
        await persistence.loadLatest();
        expect(persistence.recoveredDraft.value?.document.nodes).toEqual(['local draft']);
        persistence.dismissRecoveredDraft();
        expect(persistence.recoveredDraft.value).toBeUndefined();
        expect(JSON.parse(snapshot).nodes).toEqual(['latest']);
        snapshot = snapshot.replace('latest', 'edited latest');
        expect(await persistence.save()).toBe(true);
        expect(writes).toEqual([{document: {nodes: ['edited latest'], edges: [], viewport: {x: 0, y: 0, zoom: 1}, meta: {name: 'c', writeCommit: {documentRevision: 5}}}, revision: 5}]);
        expect((await storage.get('h3-canvas-pending-draft-v1'))?.document.nodes).toEqual(['local draft']);
        await persistence.recoverDraft();
        expect(persistence.recoveredDraft.value?.document.nodes).toEqual(['local draft']);
    } finally {persistence.dispose();}
});

test('production refresh ignores results after disposal', async () => {
    const {useProductionCanvasSync} = await import('../src/pages/canvas/useProductionCanvasSync');
    const reworks = deferred<any>();
    const node: any = {id: 'v', type: 'videoGeneration', data: {shotId: 'shot', status: 'idle'}};
    const sync = useProductionCanvasSync({projectId: 'p', canvasId: 'c', nodes: ref([node]), loaded: ref(true), isAgentProject: () => false,
        api: {production: async () => {throw Error('offline');}, reworks: () => reworks.promise, controlled: async () => []}});
    const pending = sync.refresh(); sync.dispose();
    reworks.resolve([]); await pending;
    expect(sync.state.value).toBeNull(); expect(node.data.status).toBe('idle');
});

test('production refresh merges successful rework and controlled results when production API is unavailable', async () => {
    const {useProductionCanvasSync} = await import('../src/pages/canvas/useProductionCanvasSync');
    const node: any = {id: 'v', type: 'videoGeneration', data: {shotId: 'shot', jobId: 'job', url: '/old.mp4', status: 'running'}};
    const sync = useProductionCanvasSync({projectId: 'p', canvasId: 'c', nodes: ref([node]), loaded: ref(true), isAgentProject: () => false,
        api: {production: async () => {throw Error('offline');}, reworks: async () => [{nodeId: 'v', status: 'failed', sourceVersion: {id: 'v0', url: '/old.mp4'}, runStartedAt: 1, elapsedMs: 9, finishedAt: 10}],
            controlled: async () => [{id: 'job', nodeId: 'v', status: 'failed', clientRequestId: 'request', error: 'model failed'}]}});
    await sync.refresh();
    expect(node.data.reworkStatus).toBe('failed'); expect(node.data.jobStatus).toBe('failed'); expect(node.data.status).toBe('done');
    expect(node.data.url).toBe('/old.mp4');
    expect(sync.state.value).toBeNull(); sync.dispose();
});
