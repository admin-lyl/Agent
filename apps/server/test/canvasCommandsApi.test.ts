import {expect, test} from 'bun:test';
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {startServer} from '../src/runtime';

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
