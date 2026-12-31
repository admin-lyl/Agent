import {expect, test} from 'bun:test';
import {mkdtempSync, rmSync, mkdirSync, symlinkSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import * as ownership from '../src/infrastructure/projectOwnership';
import {startServer} from '../src/runtime';
import {Database} from 'bun:sqlite';
import {readFileSync} from 'node:fs';

test('native ownership rejects another process and path aliases, releases on normal close and process death', async () => {
    expect(typeof ownership.createProjectOwnership).toBe('function');
    const root = mkdtempSync(join(tmpdir(), 'h3-owner-'));
    const project = join(root, 'project');
    mkdirSync(project);
    const alias = join(root, 'alias');
    symlinkSync(project, alias, process.platform === 'win32' ? 'junction' : 'dir');
    const owner = ownership.createProjectOwnership(join(root, 'data'));
    try {
        owner.claim(project);
        owner.claim(alias);
        const child = (directory: string) => Bun.spawn([process.execPath, join(import.meta.dir, 'fixtures/projectOwner.ts'), directory], {
            stdout: 'pipe',
            stderr: 'pipe'
        });
        const blocked = child(alias);
        expect(await blocked.exited).toBe(2);
        expect(await new Response(blocked.stderr).text()).toContain('PROJECT_IN_USE');
        owner.close();
        const acquired = child(project);
        const reader = acquired.stdout.getReader();
        expect(new TextDecoder().decode((await reader.read()).value)).toContain('locked');
        acquired.kill();
        await acquired.exited;
        const successor = ownership.createProjectOwnership(join(root, 'successor'));
        try {
            successor.claim(project);
        } finally {
            successor.close();
        }
    } finally {
        owner.close();
        rmSync(root, {recursive: true, force: true});
    }
});

test('server rejects shared data or project directories before recovery and releases locks after a failed boot', async () => {
    const root = mkdtempSync(join(tmpdir(), 'h3-owner-runtime-'));
    let first: Awaited<ReturnType<typeof startServer>> | undefined,
        second: Awaited<ReturnType<typeof startServer>> | undefined;
    try {
        const dataA = join(root, 'data-a'), dataB = join(root, 'data-b');
        first = await startServer({dataDirectory: dataA});
        const created = await fetch(first.url + '/api/canvas-projects', {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({requestId: crypto.randomUUID(), name: 'shared', directory: root})
        }).then(r => r.json());
        const project = created.data;
        await expect(startServer({dataDirectory: dataA})).rejects.toMatchObject({errorCode: 'PROJECT_IN_USE'});
        second = await startServer({dataDirectory: dataB});
        await second.close();
        second = undefined;
        await expect(startServer({ dataDirectory: join(root, 'failed-listen'), port: first.port })).rejects.toMatchObject({ code: 'EADDRINUSE' });
    const retried = await startServer({ dataDirectory: join(root, 'failed-listen') }); await retried.close();
    const db = new Database(join(dataB, 'h3-video.sqlite'));
    db.query('INSERT INTO projects VALUES(?,?,?,?,?,?,?)').run(project.id, project.name, project.directory, 1, 1, 'imported', 1); db.close();
    const before = readFileSync(join(project.directory, 'project.json'), 'utf8');
    await expect(startServer({ dataDirectory: dataB })).rejects.toMatchObject({ errorCode: 'PROJECT_IN_USE' });
    expect(readFileSync(join(project.directory, 'project.json'), 'utf8')).toBe(before);
    await first.close(); first = undefined;
    await expect(startServer({ dataDirectory: dataB })).rejects.toMatchObject({ errorCode: 'CANVAS_STORAGE_CONFLICT' });
  } finally { await first?.close(); await second?.close(); rmSync(root, { recursive: true, force: true });
    }
});
