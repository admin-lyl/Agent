import type {Express, RequestHandler} from 'express';
import type {Database} from 'bun:sqlite';
import {readdir} from 'node:fs/promises';
import {basename, extname, relative, resolve} from 'node:path';
import {z} from 'zod';
import {assetError, isWithin} from '../assets/assets';
import {
    projectFileKind,
    isProjectSystemPath as systemPath,
    type ProjectFileEntry,
    type ProjectFileLocation
} from '@h3-video/shared/projectFiles';
import {
    createProjectFileStorage,
    normalizedProjectPath as normalizedPath,
    projectFileTarget,
    boundedProjectText as boundedText
} from './projectFileStorage';

type Project = { id: string; directory: string };
type Canvas = { id: string; name: string; file: string };
const filePath = z.string().max(2048).default('');
const querySchema = z.object({
    path: filePath,
    q: z.string().trim().max(200).optional(),
    system: z.enum(['true', 'false']).optional()
});
const tabSchema = z.object({
    path: filePath,
    nodeId: z.string().max(256).optional(),
    canvasId: z.string().max(128).optional(),
    label: z.string().max(500),
    type: z.enum(['file', 'canvas', 'node']),
    kind: z.enum(['text', 'markdown', 'image', 'video', 'audio', 'unknown']).optional(),
    preview: z.boolean().optional()
});
const viewSchema = z.object({
    version: z.literal(1),
    expanded: z.array(z.string().max(2048)).max(150),
    tabs: z.array(tabSchema).max(30),
    active: z.string().max(2600),
    width: z.number().min(180).max(480),
    showSystem: z.boolean()
}).strict();

async function target(project: Project, path: string) {
    const file = await projectFileTarget(project, path);
    return {...file, info: file.info!};
}

export function installProjectFiles(app: Express, db: Database, findProject: (id: string) => Project | null | undefined, tracked: (handler: RequestHandler<{
    id: string
}>) => RequestHandler<{ id: string }> = handler => handler) {
    function project(id: string) {
        const p = findProject(id);
        if (!p) throw assetError(404, '项目不存在');
        return p;
    }

    function canvases(p: Project) {
        return db.query('SELECT id,name,file FROM canvases WHERE projectId=?').all(p.id) as Canvas[];
    }

    const storage = createProjectFileStorage(p => canvases(p).map(canvas => relative(p.directory, canvas.file).replaceAll('\\', '/')));
    const revisionSchema = z.string().regex(/^[a-f0-9]{64}$/);
    const actionSchema = z.discriminatedUnion('action', [
        z.object({
            action: z.literal('create'),
            path: filePath,
            type: z.enum(['file', 'directory']),
            text: z.string().max(2 * 1024 * 1024).default('')
        }).strict(),
        z.object({action: z.literal('move'), path: filePath, target: filePath, revision: revisionSchema}).strict(),
        z.object({action: z.literal('trash'), path: filePath, revision: revisionSchema}).strict(),
        z.object({
            action: z.literal('restore'),
            id: z.string().uuid(),
            target: z.string().min(1).max(2048).optional()
        }).strict(),
    ]);
    app.get('/api/projects/:id/files/info', async (req, res, next) => {
        try {
            res.json({
                code: 200,
                data: await storage.inspect(project(String(req.params.id)), filePath.parse(req.query.path))
            });
        } catch (error) {
            next(error);
        }
    });
    app.get('/api/projects/:id/files/trash', async (req, res, next) => {
        try {
            res.json({code: 200, data: await storage.listTrash(project(String(req.params.id)))});
        } catch (error) {
            next(error);
        }
    });
    app.put('/api/projects/:id/files/content', tracked(async (req, res, next) => {
        try {
            const input = z.object({
                path: filePath,
                text: z.string().max(2 * 1024 * 1024),
                revision: revisionSchema
            }).strict().parse(req.body);
            res.json({
                code: 200,
                data: await storage.save(project(String(req.params.id)), input.path, input.text, input.revision)
            });
        } catch (error) {
            next(error);
        }
    }));
    app.post('/api/projects/:id/files/actions', tracked(async (req, res, next) => {
        try {
            const input = actionSchema.parse(req.body), p = project(String(req.params.id));
            const data = input.action === 'create' ? await storage.create(p, input.path, input.type, input.text)
                : input.action === 'move' ? await storage.move(p, input.path, input.target, input.revision)
                    : input.action === 'trash' ? await storage.trash(p, input.path, input.revision)
                        : await storage.restore(p, input.id, input.target);
            res.json({code: 200, data});
        } catch (error) {
            next(error);
        }
    }));

    async function metadata(p: Project) {
        const labels = new Map<string, string>(), locations = new Map<string, ProjectFileLocation[]>(),
            canvasPaths = new Map<string, Canvas>();

        function referencePath(url: unknown) {
            if (typeof url !== 'string') return;
            try {
                const u = new URL(url, 'http://project.local');
                if (u.origin === 'http://project.local' && u.pathname === `/api/projects/${encodeURIComponent(p.id)}/assets`) return normalizedPath(u.searchParams.get('path') || '');
            } catch { /* unrelated URL */
            }
        }

        for (const canvas of canvases(p)) {
            const path = relative(p.directory, canvas.file).replaceAll('\\', '/');
            if (!isWithin(resolve(p.directory), resolve(canvas.file))) continue;
            canvasPaths.set(path, canvas);
            labels.set(path, canvas.name);
            labels.set(`assets/${canvas.id}`, canvas.name);
            try {
                const file = await target(p, path),
                    document = JSON.parse(await boundedText(file.absolute, 8 * 1024 * 1024));
                for (const node of Array.isArray(document.nodes) ? document.nodes : []) {
                    if (typeof node?.id !== 'string') continue;
                    const label = String(node.data?.label || node.type || '未命名节点');
                    const location = {canvasId: canvas.id, canvasName: canvas.name, nodeId: node.id, nodeName: label};
                    const folder = `assets/${canvas.id}/${node.id}`;
                    labels.set(folder, label);
                    locations.set(folder, [location]);
                    const path = referencePath(node.data?.url || node.data?.attachmentUrl);
                    if (path) {
                        locations.set(path, [...(locations.get(path) || []), location]);
                        if (node.data?.attachmentId) labels.set(path, String(node.data.mediaName || label));
                    }
                }
            } catch { /* An unreadable canvas must not hide the rest of the project. */
            }
        }
        const hasAgent = db.query("SELECT name FROM sqlite_master WHERE type='table' AND name='agent_projects'").get();
        const row = hasAgent ? db.query('SELECT data FROM agent_projects WHERE projectId=?').get(p.id) as {
            data: string
        } | null : null;
        if (row) {
            try {
                for (const ref of JSON.parse(row.data).references || []) {
                    const path = referencePath(ref.url);
                    if (path && typeof ref.name === 'string') labels.set(path, ref.name);
                }
            } catch { /* original file names remain available */
            }
        }
        return {labels, locations, canvasPaths};
    }

    app.get('/api/projects/:id/files/view', (req, res, next) => {
        try {
            project(req.params.id);
            const row = db.query('SELECT value FROM settings WHERE key=?').get('ui.projectFiles.' + req.params.id) as {
                value: string
            } | null;
            res.json({code: 200, data: row ? viewSchema.parse(JSON.parse(row.value)) : null});
        } catch (error) {
            next(error);
        }
    });
    app.put('/api/projects/:id/files/view', (req, res, next) => {
        try {
            project(req.params.id);
            const state = viewSchema.parse(req.body);
            db.query('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run('ui.projectFiles.' + req.params.id, JSON.stringify(state));
            res.json({code: 200, data: state});
        } catch (error) {
            next(error);
        }
    });
    app.get('/api/projects/:id/files', async (req, res, next) => {
        try {
            const p = project(req.params.id), input = querySchema.parse(req.query), start = await target(p, input.path),
                meta = await metadata(p);
            const canvas = meta.canvasPaths.get(start.path);
            if (canvas && !input.q) {
                const document = JSON.parse(await boundedText(start.absolute, 8 * 1024 * 1024));
                const entries: ProjectFileEntry[] = (Array.isArray(document.nodes) ? document.nodes : []).map((node: any) => ({
                    path: start.path,
                    name: String(node.id),
                    label: String(node.data?.label || '未命名节点'),
                    type: 'node',
                    locations: [{
                        canvasId: canvas.id,
                        canvasName: canvas.name,
                        nodeId: node.id,
                        nodeName: String(node.data?.label || '')
                    }]
                }));
                return res.json({code: 200, data: {path: start.path, entries}});
            }
            if (!start.info.isDirectory()) throw assetError(400, '请选择目录');
            const entries: ProjectFileEntry[] = [], pending = [start.path];
            let visited = 0, truncated = false;
            while (pending.length && !truncated && !res.destroyed) {
                const path = pending.shift()!, dir = await target(p, path);
                const children = await readdir(dir.absolute, {withFileTypes: true});
                for (const item of children) {
                    if (++visited > 10000 || entries.length >= 1000) {
                        truncated = true;
                        break;
                    }
                    if (item.isSymbolicLink() || !item.isFile() && !item.isDirectory()) continue;
                    const childPath = [path, item.name].filter(Boolean).join('/');
                    if (systemPath(childPath) && input.system !== 'true') continue;
                    const child = await target(p, childPath).catch(() => null);
                    if (!child) continue;
                    const link = meta.canvasPaths.get(childPath);
                    const itemLocations = meta.locations.get(childPath) || (link ? [{
                        canvasId: link.id,
                        canvasName: link.name
                    }] : meta.locations.get(childPath.slice(0, childPath.lastIndexOf('/'))));
                    const label = meta.labels.get(childPath) || (item.isFile() && itemLocations?.[0]?.nodeName ? `${itemLocations[0].nodeName} · ${item.name.slice(0, 8)}${item.name.includes('.') ? '.' + item.name.split('.').at(-1) : ''}` : item.name);
                    if (!input.q || `${item.name}\n${label}\n${childPath}`.toLocaleLowerCase().includes(input.q.toLocaleLowerCase())) entries.push({
                        path: childPath,
                        name: item.name,
                        label,
                        type: item.isDirectory() ? 'directory' : link ? 'canvas' : 'file',
                        kind: projectFileKind(item.name),
                        size: child.info.size,
                        modifiedAt: child.info.mtimeMs,
                        system: systemPath(childPath),
                        locations: itemLocations,
                        permissions: storage.permissions(p, childPath, item.isDirectory() ? 'directory' : link ? 'canvas' : 'file')
                    });
                    if (input.q && item.isDirectory()) pending.push(childPath);
                }
            }
            entries.sort((a, b) => Number(b.type === 'directory') - Number(a.type === 'directory') || a.label.localeCompare(b.label, 'zh-CN', {numeric: true}));
            res.json({code: 200, data: {path: start.path, entries, truncated}});
        } catch (error) {
            next(error);
        }
    });
    app.get('/api/projects/:id/files/content', async (req, res, next) => {
        try {
            const input = z.object({
                path: filePath,
                text: z.enum(['true']).optional(),
                download: z.enum(['true']).optional()
            }).parse(req.query);
            const p = project(req.params.id), file = await target(p, input.path);
            if (!file.info.isFile()) throw assetError(400, '请选择文件');
            res.set({'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff'});
            if (input.text) return res.json({code: 200, data: await storage.readText(p, file.path)});
            if (input.download) {
                const meta = await metadata(p), label = meta.labels.get(file.path) || basename(file.absolute),
                    extension = extname(file.absolute);
                res.attachment(label + (extname(label).toLowerCase() === extension.toLowerCase() ? '' : extension));
            } else if (!['image', 'video', 'audio'].includes(projectFileKind(file.path) || '')) res.type('text/plain');
            // SVG is only embedded as an image; no file may execute HTML/scripts in this origin.
            res.set('Content-Security-Policy', "sandbox; default-src 'none'");
            res.sendFile(file.absolute, {dotfiles: 'allow'}, error => {
                if (error && !res.headersSent) next(error);
            });
        } catch (error) {
            next(error);
        }
    });
}
