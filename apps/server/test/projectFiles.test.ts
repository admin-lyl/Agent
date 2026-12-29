import { afterEach, beforeEach, expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import express from 'express';
import type { Server } from 'node:http';
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync, symlinkSync, linkSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { installProjectFiles } from '../src/modules/project/projectFiles';

let db: Database, server: Server, directory: string, project: string, url: string;
function write(path: string, body: string | Buffer) { const file = join(project, path); mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, body); }
const asset = (path: string) => '/api/projects/a/assets?path=' + encodeURIComponent(path);
async function request(path = '', query: Record<string, string> = {}, id = 'a', init?: RequestInit) {
  return fetch(url + `/api/projects/${id}/files${path}?` + new URLSearchParams(query), init);
}
async function listing(path = '', query: Record<string, string> = {}) {
  const response = await request('', { path, ...query }); expect(response.status).toBe(200);
  return (await response.json()).data.entries as any[];
}
beforeEach(async () => {
  directory = mkdtempSync(join(tmpdir(), 'h3-project-files-')); project = join(directory, 'a');
  mkdirSync(join(directory, 'b')); writeFileSync(join(directory, 'b', 'private.txt'), 'other project');
  write('project.json', '{}'); write('.agent/state.json', '{"internal":true}');
  write('assets/c1/attachments/hashed.md', '# 项目说明\n测试正文');
  write('assets/c1/attachments/image.png', Buffer.from([137, 80, 78, 71]));
  write('assets/c1/n1/movie.mp4', Buffer.from('0123456789'));
  write('notes/deep/说明.txt', '项目资料');
  write('canvases/c1.json', JSON.stringify({ nodes: [
    { id: 'n1', type: 'videoGeneration', data: { label: '开场镜头', url: asset('assets/c1/n1/movie.mp4') } },
    { id: 'ref', type: 'text', data: { label: '原始需求.md', attachmentId: 'hashed', attachmentUrl: asset('assets/c1/attachments/hashed.md') } },
  ] }));
  write('canvases/c2.json', JSON.stringify({ nodes: [{ id: 'second', data: { label: '另一画布节点', text: '分镜正文' } }] }));
  db = new Database(':memory:');
  db.exec('CREATE TABLE canvases(id TEXT, name TEXT, file TEXT, projectId TEXT); CREATE TABLE settings(key TEXT PRIMARY KEY, value TEXT); CREATE TABLE agent_projects(projectId TEXT, data TEXT)');
  for (const id of ['c1', 'c2']) db.query('INSERT INTO canvases VALUES(?,?,?,?)').run(id, id === 'c1' ? '主画布' : '第二画布', join(project, 'canvases', id + '.json'), 'a');
  db.query('INSERT INTO agent_projects VALUES(?,?)').run('a', JSON.stringify({ references: [{ name: '商品原图.png', url: asset('assets/c1/attachments/image.png') }] }));
  const app = express(); app.use(express.json({ limit: '8mb' }));
  installProjectFiles(app, db, id => ['a', 'b'].includes(id) ? { id, directory: join(directory, id) } : null);
  app.use((error: any, _req: any, res: any, _next: any) => res.status(error.status || (error.name === 'ZodError' ? 400 : 500)).json({ message: error.message }));
  server = app.listen(0, '127.0.0.1');
  await new Promise<void>(ok => server.once('listening', ok));
  url = `http://127.0.0.1:${(server.address() as any).port}`;
});
afterEach(async () => {
  server.closeAllConnections(); await new Promise<void>(ok => server.close(() => ok())); db.close();
  if (dirname(directory) !== resolve(tmpdir()) || !directory.includes('h3-project-files-')) throw Error('Unexpected test directory');
  rmSync(directory, { recursive: true, force: true });
});

test('lists real project files, all canvases, readable asset names and virtual nodes', async () => {
  expect((await listing()).map(entry => entry.path)).toEqual(['assets', 'canvases', 'notes']);
  expect((await listing('canvases')).map(entry => entry.label)).toContain('第二画布');
  expect((await listing('canvases/c2.json'))[0]).toMatchObject({ type: 'node', name: 'second', label: '另一画布节点', locations: [{ canvasId: 'c2', nodeId: 'second' }] });
  expect((await listing('assets/c1/attachments')).map(entry => entry.label).sort()).toEqual(['商品原图.png', '原始需求.md'].sort());
  expect((await listing('assets/c1/n1'))[0]).toMatchObject({ kind: 'video', locations: [{ canvasId: 'c1', nodeId: 'n1' }] });
  expect((await request('', {}, 'unknown')).status).toBe(404);
});

test('hides engineering files by default and searches real and display names in nested directories', async () => {
  expect((await listing('', { system: 'true' })).map(entry => entry.path)).toContain('.agent');
  expect((await listing('', { q: 'state' }))).toEqual([]);
  expect((await listing('', { q: 'state', system: 'true' }))[0].path).toBe('.agent/state.json');
  expect((await listing('', { q: '原始需求' }))[0].path).toBe('assets/c1/attachments/hashed.md');
  expect((await listing('', { q: '说明' }))[0].path).toBe('notes/deep/说明.txt');
});

test('rejects traversal, absolute paths, other project paths and Windows junctions', async () => {
  for (const path of ['../b/private.txt', '..\\b\\private.txt', '/private.txt', 'C:\\Windows\\win.ini', 'notes/../../b/private.txt', 'notes/file:stream']) {
    expect((await request('/content', { path, text: 'true' })).status).toBe(400);
  }
  symlinkSync(join(directory, 'b'), join(project, 'linked'), process.platform === 'win32' ? 'junction' : 'dir');
  expect((await listing('', { system: 'true' })).some(entry => entry.name === 'linked')).toBe(false);
  expect((await request('/content', { path: 'linked/private.txt', text: 'true' })).status).toBe(403);
  expect((await request('/content', { path: 'private.txt', text: 'true' })).status).toBe(404);
  expect((await request('/content', { path: 'private.txt', text: 'true' }, 'b')).status).toBe(200);
});

test('bounds text previews, reports missing files, serves downloads and supports video seeking', async () => {
  const text = await request('/content', { path: 'assets/c1/attachments/hashed.md', text: 'true' });
  expect((await text.json()).data.text).toContain('测试正文');
  write('big.txt', Buffer.alloc(2 * 1024 * 1024 + 1));
  expect((await request('/content', { path: 'big.txt', text: 'true' })).status).toBe(413);
  expect((await request('/content', { path: 'missing.txt' })).status).toBe(404);
  expect((await request('/content', { path: 'notes' })).status).toBe(400);
  const download = await request('/content', { path: 'assets/c1/attachments/hashed.md', download: 'true' });
  expect(decodeURIComponent(download.headers.get('content-disposition')!)).toContain('原始需求.md');
  expect(await download.text()).toContain('测试正文');
  const canvasDownload = await request('/content', { path: 'canvases/c2.json', download: 'true' });
  expect(decodeURIComponent(canvasDownload.headers.get('content-disposition')!)).toContain('第二画布.json');
  const range = await request('/content', { path: 'assets/c1/n1/movie.mp4' }, 'a', { headers: { Range: 'bytes=2-5' } });
  expect(range.status).toBe(206); expect(range.headers.get('content-range')).toBe('bytes 2-5/10'); expect(await range.text()).toBe('2345');
  write('unsafe.html', '<script>alert(1)</script>');
  const unsafe = await request('/content', { path: 'unsafe.html' });
  expect(unsafe.headers.get('content-type')).toContain('text/plain');
  expect(unsafe.headers.get('content-security-policy')).toContain('sandbox');
});

test('persists bounded workspace state per project without writing any project file', async () => {
  const state = { version: 1, expanded: ['canvases'], tabs: [{ path: 'canvases/c2.json', type: 'canvas', label: '第二画布' }], active: 'overview', width: 320, showSystem: false };
  const put = (body: unknown) => request('/view', {}, 'a', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  expect((await put(state)).status).toBe(200);
  expect((await (await request('/view')).json()).data).toEqual(state);
  expect((await (await request('/view', {}, 'b')).json()).data).toBeNull();
  expect((await put({ ...state, width: 10000 })).status).toBe(400);
  expect((await put({ ...state, tabs: Array(31).fill(state.tabs[0]) })).status).toBe(400);
  expect((await (await request('/view')).json()).data).toEqual(state);
});

test('refresh sees new output, removal and changed text without stale directory cache', async () => {
  expect(await listing('notes')).toHaveLength(1);
  write('notes/new.md', '# 新输出');
  expect((await listing('notes')).some(entry => entry.name === 'new.md')).toBe(true);
  write('notes/new.md', '# 已更新');
  expect((await (await request('/content', { path: 'notes/new.md', text: 'true' })).json()).data.text).toBe('# 已更新');
  rmSync(join(project, 'notes/new.md'));
  expect(await listing('notes')).toHaveLength(1);
});

const jsonBody = (body: unknown, method = 'POST') => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
async function action(body: unknown, id = 'a') { return request('/actions', {}, id, jsonBody(body)); }
async function info(path: string) { const response = await request('/info', { path }); expect(response.status).toBe(200); return (await response.json()).data; }
async function textFile(path: string) { return (await (await request('/content', { path, text: 'true' })).json()).data; }

test('edits UTF-8 text atomically, preserves BOM/line endings and rejects stale revisions, invalid JSON and binary text', async () => {
  write('notes/edit.txt', '\uFEFF原始\r\n文本');
  const initial = await textFile('notes/edit.txt');
  expect(initial.permissions.edit).toBe(true); expect(initial.text).toBe('\uFEFF原始\r\n文本');
  const save = (text: string, revision = initial.revision, path = 'notes/edit.txt') => request('/content', {}, 'a', jsonBody({ path, text, revision }, 'PUT'));
  const first = await save('\uFEFF新的\r\n内容'); expect(first.status).toBe(200);
  expect(readFileSync(join(project, 'notes/edit.txt'), 'utf8')).toBe('\uFEFF新的\r\n内容');
  expect((await save('陈旧窗口的内容')).status).toBe(409);
  expect((await save('\uFEFF新的\r\n内容')).status).toBe(200); // Lost-response retry is harmless.
  write('notes/edit.txt', '外部程序修改');
  expect((await save('不应覆盖', (await first.json()).data.revision)).status).toBe(409);
  expect(readFileSync(join(project, 'notes/edit.txt'), 'utf8')).toBe('外部程序修改');
  write('notes/data.json', '{"value":1}');
  expect((await save('{bad', (await textFile('notes/data.json')).revision, 'notes/data.json')).status).toBe(400);
  expect(readFileSync(join(project, 'notes/data.json'), 'utf8')).toBe('{"value":1}');
  write('notes/binary.txt', Buffer.from([0xff, 0x00]));
  const binary = await textFile('notes/binary.txt'); expect(binary.permissions.edit).toBe(false);
  expect((await save('bad', binary.revision, 'notes/binary.txt')).status).toBe(415);
  const current = await textFile('notes/edit.txt');
  expect((await save('汉'.repeat(800000), current.revision)).status).toBe(413);
  const attempts = await Promise.all([save('并发一', current.revision), save('并发二', current.revision)]);
  expect(attempts.map(r => r.status).sort()).toEqual([200, 409]);
});

test('creates text and directories, renames and moves without overwriting or stale directory operations', async () => {
  expect((await action({ action: 'create', type: 'directory', path: 'drafts' })).status).toBe(200);
  expect((await action({ action: 'create', type: 'file', path: 'drafts/第一版.md', text: '# 初稿' })).status).toBe(200);
  expect((await action({ action: 'create', type: 'file', path: 'drafts/第一版.md', text: '覆盖' })).status).toBe(409);
  const source = await info('drafts/第一版.md');
  expect((await action({ action: 'move', path: source.path, target: 'drafts/第二版.md', revision: source.revision })).status).toBe(200);
  expect(existsSync(join(project, source.path))).toBe(false);
  const renamed = await info('drafts/第二版.md');
  expect((await action({ action: 'move', path: renamed.path, target: 'notes/第二版.md', revision: renamed.revision })).status).toBe(200);
  expect(readFileSync(join(project, 'notes/第二版.md'), 'utf8')).toBe('# 初稿');
  const notes = await info('notes');
  expect((await action({ action: 'move', path: 'notes', target: 'notes/deep/notes', revision: notes.revision })).status).toBe(400);
  expect((await action({ action: 'move', path: 'notes', target: 'drafts', revision: notes.revision })).status).toBe(409);
  write('notes/new.txt', '后来新增');
  expect((await action({ action: 'move', path: 'notes', target: 'notes-renamed', revision: notes.revision })).status).toBe(409);
  expect((await action({ action: 'move', path: 'notes', target: 'notes-renamed', revision: (await info('notes')).revision })).status).toBe(200);
  expect(readFileSync(join(project, 'notes-renamed/deep/说明.txt'), 'utf8')).toBe('项目资料');
});

test('trashes and restores complete folders, survives storage recreation and resolves restore conflicts without overwrites', async () => {
  const before = await info('notes');
  const removed = await action({ action: 'trash', path: 'notes', revision: before.revision }); expect(removed.status).toBe(200);
  const record = (await removed.json()).data;
  expect(existsSync(join(project, 'notes'))).toBe(false);
  const bin = (await (await request('/trash')).json()).data;
  expect(bin).toHaveLength(1); expect(bin[0].path).toBe('notes');
  // Manifest and bytes live in the project, independent of a server's in-memory state.
  const { createProjectFileStorage } = await import('../src/modules/project/projectFileStorage');
  expect(await createProjectFileStorage(() => []).listTrash({ id: 'a', directory: project })).toHaveLength(1);
  expect((await action({ action: 'restore', id: record.id }, 'b')).status).toBe(404);
  write('notes/new.txt', '新内容');
  expect((await action({ action: 'restore', id: record.id })).status).toBe(409);
  expect(readFileSync(join(project, 'notes/new.txt'), 'utf8')).toBe('新内容');
  expect((await action({ action: 'restore', id: record.id, target: '恢复的脚本' })).status).toBe(200);
  expect(readFileSync(join(project, '恢复的脚本/deep/说明.txt'), 'utf8')).toBe('项目资料');
  expect((await (await request('/trash')).json()).data).toEqual([]);
});

test('protects managed files, registered legacy canvases and linked paths across every mutation', async () => {
  write('legacy/custom.json', '{"nodes":[]}');
  db.query('INSERT INTO canvases VALUES(?,?,?,?)').run('legacy', '旧画布', join(project, 'legacy/custom.json'), 'a');
  for (const path of ['project.json', '.agent/state.json', 'assets/c1/attachments/hashed.md', 'canvases/c1.json', 'legacy/custom.json']) {
    const content = await textFile(path), snapshot = await info(path);
    expect(content.permissions.edit).toBe(false);
    expect((await request('/content', {}, 'a', jsonBody({ path, text: '{}', revision: content.revision }, 'PUT'))).status).toBe(403);
    expect((await action({ action: 'trash', path, revision: snapshot.revision })).status).toBe(403);
    expect((await action({ action: 'move', path, target: 'notes/changed.txt', revision: snapshot.revision })).status).toBe(403);
  }
  expect((await action({ action: 'trash', path: 'legacy', revision: (await info('legacy')).revision })).status).toBe(403);
  for (const path of ['../b/new.txt', 'C:/outside.txt', 'notes/NUL.txt', 'notes/stream.txt:hidden', 'notes/trailing.']) expect((await action({ action: 'create', type: 'file', path, text: '' })).status).toBe(400);
  for (const path of ['assets/new.txt', 'canvases/new.json', 'production/new.txt', '.agent/new.txt', 'PROJECT.JSON']) expect((await action({ action: 'create', type: 'file', path, text: '{}' })).status).toBeGreaterThanOrEqual(400);
  symlinkSync(join(directory, 'b'), join(project, 'notes/linked'), process.platform === 'win32' ? 'junction' : 'dir');
  expect((await action({ action: 'create', type: 'file', path: 'notes/linked/escape.txt', text: '' })).status).toBe(403);
  expect((await request('/info', { path: 'notes' })).status).toBe(403);
  expect(existsSync(join(directory, 'b/escape.txt'))).toBe(false);
  linkSync(join(directory, 'b/private.txt'), join(project, 'hardlink.txt'));
  const linked = await textFile('hardlink.txt');
  expect((await request('/content', {}, 'a', jsonBody({ path: 'hardlink.txt', text: 'bad', revision: linked.revision }, 'PUT'))).status).toBe(403);
  expect(readFileSync(join(directory, 'b/private.txt'), 'utf8')).toBe('other project');
  write('mixed/.agent/state.json', '{}');
  expect((await action({ action: 'trash', path: 'mixed', revision: (await info('mixed')).revision })).status).toBe(403);
  expect(existsSync(join(project, 'mixed/.agent/state.json'))).toBe(true);
});
