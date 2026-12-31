import {Database} from 'bun:sqlite';
import {existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {expect, test} from 'bun:test';
import {createCanvasStore} from '../src/modules/canvas/canvasStore';
import {createCanvasService} from '../src/modules/canvas/canvasService';

test('canvas commands commit one revision and replay the same command without a second write', () => {
    const root = mkdtempSync(join(tmpdir(), 'h3-canvas-store-')), file = join(root, 'canvas.json'), db = new Database(':memory:');
    writeFileSync(file, JSON.stringify({toonflowCanvas: true, version: 2, nodes: [], edges: [], viewport: {x: 0, y: 0, zoom: 1}, meta: {}}));
    try {
        const store = createCanvasStore(db, () => ({id: 'c', projectId: 'p', file})), service = createCanvasService(store, () => ({id: 'c', projectId: 'p', file}));
        const document = {...service.read('p', 'c').document, nodes: [{id: 'n'}]}, commandId = crypto.randomUUID();
        const first = service.write('p', 'c', document, {commandId, expectedDocumentRevision: 0}, 'test');
        expect(first.revision).toBe(1);
        expect((service.read('p', 'c').document.meta as any).writeCommit.documentRevision).toBe(1);
        const replay = service.write('p', 'c', document, {commandId, expectedDocumentRevision: 0}, 'test');
        expect(replay.replay).toBe(true);
        expect(store.pending('p', 'c')).toHaveLength(0);
        expect(JSON.parse(readFileSync(file, 'utf8')).nodes).toEqual([{id: 'n'}]);
    } finally { db.close(); rmSync(root, {recursive: true, force: true}); }
});

test('canvas commands reject stale revisions and conflicting command reuse', () => {
    const root = mkdtempSync(join(tmpdir(), 'h3-canvas-store-')), file = join(root, 'canvas.json'), db = new Database(':memory:');
    writeFileSync(file, JSON.stringify({nodes: [], edges: [], viewport: {x: 0, y: 0, zoom: 1}, meta: {}}));
    try {
        const service = createCanvasService(createCanvasStore(db, () => ({id: 'c', projectId: 'p', file})), () => ({id: 'c', projectId: 'p', file}));
        const commandId = crypto.randomUUID(); service.write('p', 'c', {nodes: [{id: 'a'}]}, {commandId, expectedDocumentRevision: 0}, 'test');
        expect(() => service.write('p', 'c', {nodes: [{id: 'b'}]}, {commandId: crypto.randomUUID(), expectedDocumentRevision: 0}, 'test')).toThrow('刷新');
        expect(() => service.write('p', 'c', {nodes: [{id: 'different'}]}, {commandId, expectedDocumentRevision: 1}, 'other')).toThrow('不同');
    } finally { db.close(); rmSync(root, {recursive: true, force: true}); }
});

test('prepared canvas command is recovered as aborted when the before document remains', () => {
    const root = mkdtempSync(join(tmpdir(), 'h3-canvas-store-')), file = join(root, 'canvas.json'), db = new Database(':memory:');
    writeFileSync(file, JSON.stringify({nodes: [], edges: [], viewport: {x: 0, y: 0, zoom: 1}, meta: {}}));
    try {
        const store = createCanvasStore(db, () => ({id: 'c', projectId: 'p', file})), current = store.read('p', 'c'), commandId = crypto.randomUUID();
        db.query('INSERT INTO canvas_commands(projectId,canvasId,commandId,inputFingerprint,beforeRevision,beforeHash,afterRevision,afterHash,candidatePath,status,result,createdAt,updatedAt) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)').run('p', 'c', commandId, 'fingerprint', current.revision, current.contentHash, 1, 'after', join(root, 'candidate'), 'prepared', null, Date.now(), Date.now());
        expect(store.recover('p', 'c').revision).toBe(0);
        expect((db.query('SELECT status FROM canvas_commands WHERE commandId=?').get(commandId) as any).status).toBe('aborted');
        expect(existsSync(join(root, 'candidate'))).toBe(false);
    } finally { db.close(); rmSync(root, {recursive: true, force: true}); }
});

test('a failed receipt freezes later writes, and recovery proves the exact after commit', () => {
    const root = mkdtempSync(join(tmpdir(), 'h3-canvas-fault-')), file = join(root, 'canvas.json'), db = new Database(':memory:');
    writeFileSync(file, JSON.stringify({nodes: [], meta: {}}));
    let fault = '';
    try {
        const store = createCanvasStore(db, () => ({id: 'c', projectId: 'p', file}), {fault: stage => { if (stage === fault) throw Error(stage); }});
        const service = createCanvasService(store);
        fault = 'replaced';
        expect(() => service.write('p', 'c', {nodes: [{id: 'once'}]}, {commandId: crypto.randomUUID(), expectedDocumentRevision: 0}, 'test')).toThrow('核对');
        expect(() => service.write('p', 'c', {nodes: []}, {commandId: crypto.randomUUID(), expectedDocumentRevision: 1}, 'test')).toThrow('核对');
        fault = '';
        service.recover('p', 'c');
        expect(service.read('p', 'c').revision).toBe(1);
        expect(service.read('p', 'c').document.nodes).toEqual([{id: 'once'}]);
    } finally { db.close(); rmSync(root, {recursive: true, force: true}); }
});

test('an applied receipt replays its fixed result after later revisions; changed expected revision conflicts', () => {
    const root = mkdtempSync(join(tmpdir(), 'h3-canvas-replay-')), file = join(root, 'canvas.json'), db = new Database(':memory:');
    writeFileSync(file, JSON.stringify({nodes: [], meta: {}}));
    try {
        const service = createCanvasService(createCanvasStore(db, () => ({id: 'c', projectId: 'p', file})));
        const commandId = crypto.randomUUID(), first = {nodes: [{id: 'first'}]};
        service.write('p', 'c', first, {commandId, expectedDocumentRevision: 0}, 'test');
        service.write('p', 'c', {nodes: [{id: 'later'}]}, {commandId: crypto.randomUUID(), expectedDocumentRevision: 1}, 'test');
        expect(service.write('p', 'c', first, {commandId, expectedDocumentRevision: 0}, 'test').revision).toBe(1);
        expect(service.read('p', 'c').document.nodes).toEqual([{id: 'later'}]);
        expect(() => service.write('p', 'c', first, {commandId, expectedDocumentRevision: 2}, 'test')).toThrow('不同');
        const tampered = service.read('p', 'c').document; delete tampered.meta!.writeCommit;
        writeFileSync(file, JSON.stringify(tampered));
        expect(() => service.write('p', 'c', first, {commandId: crypto.randomUUID(), expectedDocumentRevision: 0}, 'test')).toThrow('核对');
    } finally { db.close(); rmSync(root, {recursive: true, force: true}); }
});

test.each(['candidate', 'prepared', 'replaced', 'receipt'] as const)('recovery preserves exact evidence at the %s fault window', stage => {
    const root = mkdtempSync(join(tmpdir(), 'h3-canvas-window-')), file = join(root, 'canvas.json'), db = new Database(':memory:');
    writeFileSync(file, JSON.stringify({nodes: [], meta: {}}));
    let failing = true;
    try {
        const store = createCanvasStore(db, () => ({id: 'c', projectId: 'p', file}), {fault: current => {if (failing && current === stage) throw Error(stage);}});
        const service = createCanvasService(store), commandId = crypto.randomUUID();
        expect(() => service.write('p', 'c', {nodes: [{id: 'once'}]}, {commandId, expectedDocumentRevision: 0}, 'test')).toThrow();
        failing = false;
        service.recover('p', 'c');
        const executed = ['replaced', 'receipt'].includes(stage);
        expect(service.read('p', 'c').document.nodes).toEqual(executed ? [{id: 'once'}] : []);
        expect(store.pending('p', 'c')).toHaveLength(0);
        if (stage === 'prepared') expect(() => service.write('p', 'c', {nodes: [{id: 'once'}]}, {commandId, expectedDocumentRevision: 0}, 'test')).toThrow('中止');
    } finally {db.close(); rmSync(root, {recursive: true, force: true});}
});

test('recovery rejects a forged after marker and keeps an unrelated canvas writable', () => {
    const root = mkdtempSync(join(tmpdir(), 'h3-canvas-forged-')), file = join(root, 'c.json'), other = join(root, 'd.json'), db = new Database(':memory:');
    for (const path of [file, other]) writeFileSync(path, JSON.stringify({nodes: [], meta: {}}));
    let failing = true;
    try {
        const store = createCanvasStore(db, (_p, id) => ({id, projectId: 'p', file: id === 'c' ? file : other}),
            {fault: stage => {if (failing && stage === 'replaced') throw Error('crash');}});
        const service = createCanvasService(store);
        expect(() => service.write('p', 'c', {nodes: [{id: 'a'}]}, undefined, 'test')).toThrow();
        const forged = JSON.parse(readFileSync(file, 'utf8')); forged.meta.writeCommit.commitId = crypto.randomUUID();
        writeFileSync(file, JSON.stringify(forged)); failing = false;
        expect(() => service.recover('p', 'c')).toThrow('核对');
        expect(store.pending('p', 'c')[0]!.status).toBe('unknown');
        expect(() => service.mutate('p', 'd', 'test', document => {document.nodes!.push({id: 'safe'});})).not.toThrow();
    } finally {db.close(); rmSync(root, {recursive: true, force: true});}
});

test('recovery retries a durable associated effect without applying it twice', () => {
    const root = mkdtempSync(join(tmpdir(), 'h3-canvas-effect-')), file = join(root, 'c.json'), db = new Database(':memory:');
    writeFileSync(file, JSON.stringify({nodes: [], meta: {}}));
    let failing = true, applications = 0;
    const receipts = new Set<string>();
    try {
        const store = createCanvasStore(db, () => ({id: 'c', projectId: 'p', file}), {applyEffect: (_p, commandId) => {
            if (!receipts.has(commandId)) {applications++; receipts.add(commandId);}
            if (failing) throw Error('effect committed before receipt');
        }});
        const service = createCanvasService(store);
        expect(() => service.write('p', 'c', {nodes: [{id: 'a'}]}, undefined, 'test', {type: 'fixture'})).toThrow();
        expect(applications).toBe(1); failing = false; service.recover('p', 'c');
        expect(applications).toBe(1);
        expect(service.read('p', 'c').document.nodes).toEqual([{id: 'a'}]);
    } finally {db.close(); rmSync(root, {recursive: true, force: true});}
});
