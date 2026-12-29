import {createHash, randomUUID} from 'node:crypto';
import {lstat, mkdir, open, readdir, realpath, rename, stat, unlink, writeFile} from 'node:fs/promises';
import {basename, dirname, resolve} from 'node:path';
import {assetError, isWithin, lockAssets} from '../assets/assets';
import {projectFileKind, type ProjectFilePermissions, type ProjectTrashEntry} from '@h3-video/shared/projectFiles';

export type FileProject = { id: string; directory: string };
export const maxProjectTextBytes = 2 * 1024 * 1024;
const trashFolder = '.h3-file-trash';
const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');

export function normalizedProjectPath(value: string) {
    const path = value.replaceAll('\\', '/');
    if (path.startsWith('/') || path.split('/').some(part => part === '..' || /[<>:"|?*\u0000-\u001f]/.test(part) || /[. ]$/.test(part) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part))) throw assetError(400, '请使用有效的项目内相对路径');
    return path.split('/').filter(Boolean).join('/');
}

export async function projectFileTarget(project: FileProject, path: string, allowMissing = false) {
    const root = await realpath(project.directory).catch(() => {
        throw assetError(404, '项目文件夹不存在');
    });
    const normalized = normalizedProjectPath(path), parts = normalized.split('/').filter(Boolean);
    let absolute = root;
    for (let i = 0; i < parts.length; i++) {
        absolute = resolve(absolute, parts[i]);
        const info = await lstat(absolute).catch((error: NodeJS.ErrnoException) => {
            if (allowMissing && i === parts.length - 1 && error.code === 'ENOENT') return null;
            if (error.code === 'ENOENT') throw assetError(404, '项目文件已不存在，请刷新');
            throw error;
        });
        if (!info) return {path: normalized, absolute, root, info: null};
        if (info.isSymbolicLink() || !isWithin(root, await realpath(absolute))) throw assetError(403, '项目文件不能通过链接访问');
        if (i < parts.length - 1 && !info.isDirectory()) throw assetError(400, '上级路径不是文件夹');
    }
    return {path: normalized, absolute, root, info: await stat(absolute)};
}

export async function projectFileBytes(absolute: string, limit = maxProjectTextBytes) {
    const handle = await open(absolute, 'r');
    try {
        const info = await handle.stat();
        if (!info.isFile()) throw assetError(400, '请选择文件');
        if (info.size > limit) throw assetError(413, '文件较大，请下载后查看');
        const buffer = Buffer.alloc(Math.min(info.size + 1, limit + 1));
        let length = 0;
        while (length < buffer.length) {
            const {bytesRead} = await handle.read(buffer, length, buffer.length - length, length);
            if (!bytesRead) break;
            length += bytesRead;
        }
        if (length > limit) throw assetError(413, '文件较大，请下载后查看');
        return buffer.subarray(0, length);
    } finally {
        await handle.close();
    }
}

export async function boundedProjectText(absolute: string, limit?: number) {
    return (await projectFileBytes(absolute, limit)).toString('utf8');
}

export function projectFilePermissions(path: string, type: string, canvasPaths: string[] = []): ProjectFilePermissions {
    const lower = path.toLowerCase(), parts = lower.split('/');
    const protectedPath = parts.some(part => part.startsWith('.')) || ['assets', 'canvases', 'production'].includes(parts[0]) || ['project.json', 'production.json'].includes(lower) || canvasPaths.some(canvas => canvas.toLowerCase() === lower || canvas.toLowerCase().startsWith(lower + '/'));
    const reason = protectedPath || ['canvas', 'node'].includes(type) ? '画布、引用素材和工程状态由项目维护，请在对应画布中操作。' : undefined;
    return {
        edit: !reason && type === 'file' && ['text', 'markdown'].includes(projectFileKind(path) || ''),
        manage: !!path && !reason,
        create: !reason && type === 'directory',
        reason
    };
}

function utf8(bytes: Buffer) {
    try {
        const text = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true}).decode(bytes);
        if (text.includes('\0')) throw Error();
        return text;
    } catch {
        throw assetError(415, '该文件不是 UTF-8 文本，不能直接编辑，请先转换编码。');
    }
}

function validateText(path: string, text: string) {
    if (!['text', 'markdown'].includes(projectFileKind(path) || '')) throw assetError(415, '仅支持新建和保存文本、JSON、Markdown、字幕等文本文件');
    if (Buffer.byteLength(text, 'utf8') > maxProjectTextBytes) throw assetError(413, '文本不能超过 2 MiB');
    if (text.includes('\0')) throw assetError(415, '文本不能包含空字节');
    if (/\.json$/i.test(path)) {
        try {
            JSON.parse(text.replace(/^\uFEFF/, ''));
        } catch {
            throw assetError(400, 'JSON 格式无效，请修正后保存');
        }
    }
}

export function createProjectFileStorage(canvasPaths: (project: FileProject) => string[]) {
    const permissions = (p: FileProject, path: string, type: string) => projectFilePermissions(path, type, canvasPaths(p));

    function requireMutable(p: FileProject, path: string, type = 'file') {
        const rights = permissions(p, path, type);
        if (!rights.manage) throw assetError(403, rights.reason || '不能操作项目根目录');
    }

    async function withLock<T>(p: FileProject, work: () => Promise<T>) {
        const root = await realpath(p.directory), release = lockAssets([root]);
        try {
            return await work();
        } finally {
            release();
        }
    }

    async function inspect(p: FileProject, path: string, mutableTree = false) {
        const item = await projectFileTarget(p, path);
        const info = item.info!;
        if (!info.isFile() && !info.isDirectory()) throw assetError(400, '仅支持普通文件和文件夹');
        const records: string[] = [], pending = [item.path];
        while (pending.length) {
            if (records.length > 10000) throw assetError(413, '目录过大，请分批操作');
            const current = await projectFileTarget(p, pending.pop()!), s = current.info!;
            if (mutableTree) requireMutable(p, current.path, s.isDirectory() ? 'directory' : 'file');
            records.push(`${current.path}:${s.dev}:${s.ino}:${s.size}:${s.mtimeMs}:${s.ctimeMs}`);
            if (s.isDirectory()) for (const child of await readdir(current.absolute)) pending.push([current.path, child].filter(Boolean).join('/'));
        }
        return {
            path: item.path,
            name: basename(item.path),
            type: info.isDirectory() ? 'directory' as const : 'file' as const,
            revision: hash(records.sort().join('\n')),
            permissions: permissions(p, item.path, info.isDirectory() ? 'directory' : 'file')
        };
    }

    async function readText(p: FileProject, path: string) {
        const file = await projectFileTarget(p, path), bytes = await projectFileBytes(file.absolute);
        let text = bytes.toString('utf8'), rights = permissions(p, file.path, 'file');
        try {
            text = utf8(bytes);
        } catch (error) {
            rights = {...rights, edit: false, reason: (error as Error).message};
        }
        return {text, revision: hash(bytes), modifiedAt: file.info!.mtimeMs, permissions: rights};
    }

    async function save(p: FileProject, path: string, text: string, revision: string) {
        return withLock(p, async () => {
            const file = await projectFileTarget(p, path);
            requireMutable(p, file.path);
            validateText(file.path, text);
            if (file.info!.nlink > 1) throw assetError(403, '不能编辑具有多个硬链接的文件');
            const prior = await projectFileBytes(file.absolute);
            utf8(prior);
            const next = Buffer.from(text, 'utf8');
            if (hash(prior) !== revision && hash(prior) !== hash(next)) throw assetError(409, '文件已被其他窗口或程序修改；请比较最新内容或另存副本。', 'FILE_CONFLICT');
            if (!prior.equals(next)) {
                const temp = resolve(dirname(file.absolute), `.h3-save-${randomUUID()}`);
                try {
                    await writeFile(temp, next, {flag: 'wx', mode: file.info!.mode});
                    const handle = await open(temp, 'r+');
                    try {
                        await handle.sync();
                    } finally {
                        await handle.close();
                    }
                    const latest = await projectFileTarget(p, file.path);
                    if (hash(await projectFileBytes(latest.absolute)) !== hash(prior)) throw assetError(409, '文件在保存期间发生变化，请重新比较内容。', 'FILE_CONFLICT');
                    await rename(temp, file.absolute); // Never delete the original as a fallback.
                } finally {
                    await unlink(temp).catch(() => {
                    });
                }
            }
            return readText(p, file.path);
        });
    }

    async function create(p: FileProject, path: string, type: 'file' | 'directory', text = '') {
        return withLock(p, async () => {
            const file = await projectFileTarget(p, path, true);
            requireMutable(p, file.path, type);
            if (file.info) throw assetError(409, '同名文件或文件夹已存在，请换一个名称');
            if (type === 'directory') await mkdir(file.absolute);
            else {
                validateText(file.path, text);
                await writeFile(file.absolute, text, {flag: 'wx'});
            }
            return {path: file.path};
        });
    }

    async function checkRevision(p: FileProject, path: string, revision: string) {
        const value = await inspect(p, path, true);
        if (value.revision !== revision) throw assetError(409, '文件或目录已变化，请刷新后重新操作。', 'FILE_CONFLICT');
        return value;
    }

    async function move(p: FileProject, path: string, destination: string, revision: string) {
        return withLock(p, async () => {
            const source = await projectFileTarget(p, path), target = await projectFileTarget(p, destination, true);
            requireMutable(p, source.path);
            requireMutable(p, target.path);
            if (source.path === target.path) return {path: source.path};
            if (source.info!.isDirectory() && isWithin(source.absolute, target.absolute)) throw assetError(400, '不能将文件夹移入自身');
            if (target.info) throw assetError(409, '目标位置已有同名文件或文件夹，请换一个名称');
            await checkRevision(p, source.path, revision);
            await rename(source.absolute, target.absolute);
            return {path: target.path};
        });
    }

    async function ensureTrash(p: FileProject) {
        const folder = await projectFileTarget(p, trashFolder, true);
        if (!folder.info) await mkdir(folder.absolute);
        else if (!folder.info.isDirectory()) throw assetError(409, '回收站路径被其他文件占用');
        return folder;
    }

    async function trash(p: FileProject, path: string, revision: string) {
        return withLock(p, async () => {
            const source = await projectFileTarget(p, path);
            requireMutable(p, source.path);
            const snapshot = await checkRevision(p, source.path, revision), id = randomUUID();
            await ensureTrash(p);
            const folder = await projectFileTarget(p, `${trashFolder}/${id}`, true);
            await mkdir(folder.absolute);
            const record: ProjectTrashEntry = {id, path: source.path, type: snapshot.type, deletedAt: Date.now()};
            await writeFile(resolve(folder.absolute, 'manifest.json'), JSON.stringify(record), {flag: 'wx'});
            await rename(source.absolute, resolve(folder.absolute, 'content'));
            return record;
        });
    }

    async function listTrash(p: FileProject) {
        const folder = await projectFileTarget(p, trashFolder, true);
        if (!folder.info) return [];
        const result: ProjectTrashEntry[] = [];
        for (const id of await readdir(folder.absolute)) {
            if (!/^[a-f0-9-]{36}$/.test(id)) continue;
            try {
                await projectFileTarget(p, `${trashFolder}/${id}/content`);
                const file = await projectFileTarget(p, `${trashFolder}/${id}/manifest.json`);
                const record = JSON.parse(await boundedProjectText(file.absolute, 8192));
                if (record.id === id && typeof record.path === 'string' && ['file', 'directory'].includes(record.type) && Number.isFinite(record.deletedAt)) result.push(record);
            } catch { /* A prepared but unfinished delete is not a trashed item. */
            }
        }
        return result.sort((a, b) => b.deletedAt - a.deletedAt);
    }

    async function restore(p: FileProject, id: string, destination?: string) {
        return withLock(p, async () => {
            const record = (await listTrash(p)).find(item => item.id === id);
            if (!record) throw assetError(404, '回收站项目已不存在或已恢复');
            const target = await projectFileTarget(p, destination || record.path, true);
            requireMutable(p, target.path);
            if (target.info) throw assetError(409, '恢复位置已存在同名文件，请选择其他位置');
            const source = await projectFileTarget(p, `${trashFolder}/${id}/content`);
            await inspect(p, source.path); // Reject links inserted into a trashed directory.
            await rename(source.absolute, target.absolute);
            return {path: target.path};
        });
    }

    return {permissions, inspect, readText, save, create, move, trash, listTrash, restore};
}
