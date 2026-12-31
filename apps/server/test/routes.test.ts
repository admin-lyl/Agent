import {afterEach, expect, test} from 'bun:test';
import {mkdtempSync, mkdirSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {startServer, type ServerRuntime} from '../src/runtime';

const directories: string[] = [];
let runtime: ServerRuntime | undefined;
afterEach(async () => {
    await runtime?.close();
    runtime = undefined;
    for (const path of directories.splice(0)) rmSync(path, {recursive: true, force: true});
});
test('history routes serve the app while missing API and media paths stay HTTP errors', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'h3-routes-'));
    directories.push(directory);
    const webDirectory = join(directory, 'web');
    mkdirSync(webDirectory);
    writeFileSync(join(webDirectory, 'index.html'), '<title>history routing fixture</title>');
    runtime = await startServer({dataDirectory: join(directory, 'data'), webDirectory});
    for (const path of ['/', '/app', '/app/home', '/app/project', '/app/assets', '/app/storyboard', '/app/project/p/canvas/c', '/app/project/p/player', '/app/missing']) {
        const response = await fetch(runtime.url + path);
        expect(response.status).toBe(200);
        expect(await response.text()).toContain('history routing fixture');
    }
    for (const path of ['/api/missing', '/uploads/missing.png']) {
        const response = await fetch(runtime.url + path);
        expect(response.status).toBe(404);
        expect(await response.text()).not.toContain('history routing fixture');
    }
    expect((await fetch(runtime.url + '/api/projects')).status).toBe(200);
    expect((await fetch(runtime.url + '/app/project', {method: 'POST'})).status).toBe(404);
});
