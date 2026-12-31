import {expect, test} from 'bun:test';
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {startServer} from '../src/runtime';
import {createCanvasStore} from '../src/modules/canvas/canvasStore';
import {createCanvasService} from '../src/modules/canvas/canvasService';

test('HTTP saves require explicit targets, reject stale edits, and replay a lost response after newer edits', async () => {
    const root = mkdtempSync(join(tmpdir(), 'h3-canvas-api-'));
    const runtime = await startServer({dataDirectory: join(root, 'data')});
    const api = async (path: string, body?: unknown, method = body ? 'POST' : 'GET') => {
        const response = await fetch(runtime.url + path, {method, headers: {'Content-Type': 'application/json', 'X-Canvas-Commands': '1'}, body: body ? JSON.stringify(body) : undefined});
        return {status: response.status, ...await response.json()};
    };
    try {
        const project = (await api('/api/canvas-projects', {requestId: crypto.randomUUID(), name: 'commands', directory: root})).data;
        const path = '/api/canvases/' + project.firstCanvas.id, original = (await api(path)).data;
        expect((await api(path, original, 'PUT')).errorCode).toBe('CANVAS_COMMAND_REQUIRED');
        const first = {...original, commandId: crypto.randomUUID(), expectedDocumentRevision: original.meta.writeCommit.documentRevision,
            nodes: [{id: 'n', type: 'text', position: {x: 1, y: 2}, data: {text: 'first'}}]};
        const saved = await api(path, first, 'PUT'); expect(saved.status, saved.message).toBe(200);
        const latest = (await api(path)).data;
        const second = {...latest, commandId: crypto.randomUUID(), expectedDocumentRevision: saved.data.documentRevision,
            nodes: [{...latest.nodes[0], position: {x: 90, y: 80}, data: {text: 'latest'}}]};
        expect((await api(path, second, 'PUT')).status).toBe(200);
        const stale = await api(path, {...first, commandId: crypto.randomUUID()}, 'PUT');
        expect(stale.errorCode).toBe('CANVAS_REVISION_CONFLICT');
        const replay = await api(path, first, 'PUT');
        expect(replay.data.documentRevision).toBe(saved.data.documentRevision);
        expect((await api(path)).data.nodes[0]).toMatchObject({position: {x: 90, y: 80}, data: {text: 'latest'}});
        expect((await api(path, {...first, expectedDocumentRevision: 500}, 'PUT')).errorCode).toBe('CANVAS_COMMAND_CONFLICT');
        const row = runtime.database.query('SELECT file FROM canvases WHERE id=?').get(project.firstCanvas.id) as {file: string};
        expect(JSON.parse(readFileSync(row.file, 'utf8')).meta.writeCommit.commandId).toBe(second.commandId);
    } finally { await runtime.close(); rmSync(root, {recursive: true, force: true}); }
});

test('HTTP reconciliation is opt-in and replays the exact merged receipt without another write', async () => {
    const root = mkdtempSync(join(tmpdir(), 'h3-canvas-merge-api-'));
    const runtime = await startServer({dataDirectory: join(root, 'data')});
    const api = async (path: string, body?: unknown, reconcile = false) => {
        const response = await fetch(runtime.url + path, {method: body ? 'PUT' : 'GET', headers: {'Content-Type': 'application/json', 'X-Canvas-Commands': '1', ...(reconcile ? {'X-Canvas-Reconcile': '1'} : {})}, body: body ? JSON.stringify(body) : undefined});
        return {status: response.status, ...await response.json()};
    };
    try {
        const created = await fetch(runtime.url + '/api/canvas-projects', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({requestId: crypto.randomUUID(), name: 'merge', directory: root})});
        const project = (await created.json()).data, id = project.firstCanvas.id, path = '/api/canvases/' + id;
        const service = createCanvasService(createCanvasStore(runtime.database, () => runtime.database.query('SELECT id,projectId,file FROM canvases WHERE id=?').get(id) as any));
        service.mutate(project.id, id, 'fixture', document => {document.nodes = [{id: 'v', type: 'videoGeneration', position: {x: 1, y: 2}, data: {prompt: 'old', videoVersions: [{id: 'v1', url: '/old.mp4'}]}}];});
        const baseline = (await api(path)).data;
        service.mutate(project.id, id, 'video-rework.publish', document => {document.nodes![0]!.data.videoVersions.push({id: 'v2', url: '/new.mp4'});});
        const request = {...baseline, nodes: [{...baseline.nodes[0], data: {...baseline.nodes[0].data, prompt: 'manual'}}], commandId: crypto.randomUUID(), expectedDocumentRevision: baseline.meta.writeCommit.documentRevision};
        expect((await api(path, request)).errorCode).toBe('CANVAS_REVISION_CONFLICT');
        const merged = await api(path, request, true);
        expect(merged.status).toBe(200); expect(merged.data.document.nodes[0].data).toMatchObject({prompt: 'manual', videoVersions: [{id: 'v1', url: '/old.mp4'}, {id: 'v2', url: '/new.mp4'}]});
        const next = (await api(path)).data;
        next.nodes[0].position = {x: 30, y: 40};
        expect((await api(path, {...next, commandId: crypto.randomUUID(), expectedDocumentRevision: merged.data.documentRevision}, true)).status).toBe(200);
        const replay = await api(path, request, true);
        expect(replay.data).toEqual({...merged.data, replay: true});
        expect((await api(path)).data.nodes[0].position).toEqual({x: 30, y: 40});
    } finally {await runtime.close(); rmSync(root, {recursive: true, force: true});}
});
