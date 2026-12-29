import {supportedVideoResolution} from '@h3-video/shared/resolutionProfiles';
import type {Database} from "bun:sqlite";
import express from "express";
import {randomUUID} from "node:crypto";
import {accessSync, constants, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync} from "node:fs";
import {basename, extname, join, parse, resolve} from "node:path";
import {z} from "zod";
import {createAgentProjectManager} from '../modules/agent/agentProject';
import {readAssetFile} from "../modules/assets/assets";
import {createAttachmentStore} from '../modules/assets/creationAttachments';
import {createGenerationTaskControls} from "../modules/generation/generationTaskControls";
import {createGenerationTasks} from "../modules/generation/generationTasks";
import {createLocalModelManager, type LocalModelDependencies} from "../modules/localModels/manager";
import {createVideoFrames} from "../modules/media/videoFrames";
import {createVideoReviews} from "../modules/media/videoReviews";
import {createVideoReworks} from "../modules/media/videoReworks";
import {createCanvasStore} from '../modules/canvas/canvasStore';
import {createCanvasService} from '../modules/canvas/canvasService';
import {createCanvasGenerationInputs} from '../modules/canvas/generationInputs';
import {createAgentStateStore} from '../modules/agent/stateStore';
import {normalizeAgentSettings} from '../modules/agent/settings';
import {createH3Client} from "../modules/models/h3Client";
import {createModelMedia} from "../modules/models/modelMedia";
import {createModelStore, modelError} from "../modules/models/modelStore";
import {createProductionManager} from "../modules/production/production";
import {readProjectAsset, writeProjectAsset} from "../modules/project/projectAssets";
import {projectPresentation as buildProjectPresentation} from "../modules/project/projectPresentation";
import {
    directoryExists,
    emptyCanvas,
    getSetting,
    getWorkspaceRoot,
    uniqueProjectDirectory,
    canvasFilePath,
    writeProjectMeta
} from "../modules/project/workspace";
import {composeVideoPrompt} from "../modules/storyboard/videoPrompt";
import {createActivity} from "./activity";
import type {ProjectOwnership} from "./projectOwnership";
import { assertProjectStorage, assertCanvasStorage } from './projectStorage';

export const nodeSchema = z
    .object({
        id: z.string().min(1),
        type: z.string().min(1),
        position: z.object({x: z.number(), y: z.number()}),
        data: z.record(z.string(), z.unknown()),
        style: z.union([z.string(), z.record(z.string(), z.unknown())]).optional(),
        parentNode: z.string().optional(),
        extent: z.unknown().optional(),
        selected: z.boolean().optional(),
        width: z.number().optional(),
        height: z.number().optional(),
    })
    .passthrough();
export const edgeSchema = z
    .object({
        id: z.string().min(1),
        source: z.string().min(1),
        target: z.string().min(1),
        sourceHandle: z.string().nullable().optional(),
        targetHandle: z.string().nullable().optional(),
        type: z.string().optional(),
        animated: z.boolean().optional(),
        label: z.string().optional(),
    })
    .passthrough();
export const videoInputSchema = z.object({
    prompt: z.string().trim().min(1).max(12000),
    projectId: z.string().trim().min(1).max(128).optional(),
    ratio: z.enum(["16:9", "9:16", "1:1", "4:3", "3:4"]).optional(),
    resolution: z.enum(["model-default", "240p", "480p", "720p", "1080p", "1440p", "2160p"]).optional(),
    duration: z.union([z.literal(5), z.literal(10), z.literal(15)]).optional(),
    fps: z.literal(24).optional(),
    seed: z.number().int().min(0).max(0xffffffff).optional(),
    firstFrame: z.object({
        url: z.string().trim().min(1).max(4096),
        name: z.string().trim().min(1).max(255).optional()
    }).optional(),
    lastFrame: z.object({
        url: z.string().trim().min(1).max(4096),
        name: z.string().trim().min(1).max(255).optional()
    }).optional(),
    continuity: z.object({
        storyBible: z.object({
            premise: z.string(),
            characters: z.string(),
            setting: z.string(),
            visualRules: z.string()
        }).optional(),
        storyBeat: z.string().optional(),
        startState: z.string().optional(),
        action: z.string().optional(),
        endState: z.string().optional(),
        continuityNotes: z.string().optional(),
        screenText: z.string().optional(),
        overlayText: z.string().optional(),
        audioCue: z.string().optional(),
        transition: z.string().optional()
    }).optional(),
});
export const canvasSchema = z.object({
    toonflowCanvas: z.literal(true).optional(),
    version: z.number().optional(),
    nodes: z.array(nodeSchema),
    edges: z.array(edgeSchema),
    viewport: z.object({x: z.number(), y: z.number(), zoom: z.number().positive()}),
    meta: z.record(z.string(), z.unknown()).optional(),
});
export const IMAGE_TYPES = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif", ".avif", ".bmp"]);
export const VIDEO_TYPES = new Set([".mp4", ".webm", ".mov", ".m4v", ".mkv"]);
export const AUDIO_TYPES = new Set([".mp3", ".wav", ".ogg", ".m4a", ".aac", ".flac"]);
export type ProjectRow = {
    id: string;
    name: string;
    directory: string;
    createdAt: number;
    updatedAt: number;
    source: "created" | "imported" | "legacy";
    lastOpenedAt: number;
};
export type CanvasRow = {
    id: string;
    projectId: string;
    name: string;
    file: string;
    createdAt: number;
    updatedAt: number;
};

export function normalizedProjectDirectory(directory: string) {
    const resolved = resolve(directory);
    const absolute = existsSync(resolved) ? realpathSync(resolved) : resolved;
    const root = parse(absolute).root;
    return absolute.length > root.length ? absolute.replace(/[\\/]+$/, "") : absolute;
}

export function canonicalProjectDirectory(directory: string) {
    const normalized = normalizedProjectDirectory(directory);
    return process.platform === "win32" ? normalized.toLowerCase() : normalized;
}

export type ServerAppOptions = {
    ownership?: ProjectOwnership;
    deferBackgroundStart?: boolean;
    dataDirectory: string;
    webDirectory?: string;
    configure?: (app: express.Express) => void;
    localModels?: Partial<LocalModelDependencies>;
};

export function createApplicationContext(app: express.Express, database: Database, options: ServerAppOptions) {
    options.configure?.(app);
    const activity = createActivity();
    const tracked = activity.track;
    app.use(activity.middleware);
    const projectColumns = (database.query("PRAGMA table_info(projects)").all() as {
        name: string;
    }[]).map((column) => column.name);
    if (!projectColumns.includes("source"))
        database.exec("ALTER TABLE projects ADD COLUMN source TEXT NOT NULL DEFAULT 'legacy'");
    if (!projectColumns.includes("lastOpenedAt"))
        database.exec("ALTER TABLE projects ADD COLUMN lastOpenedAt INTEGER NOT NULL DEFAULT 0");
    database.exec("UPDATE projects SET lastOpenedAt = updatedAt WHERE lastOpenedAt = 0");
    const modelStore = createModelStore(database, options.dataDirectory);
    const creationAttachments = createAttachmentStore(database, options.dataDirectory);
    database.exec("CREATE TABLE IF NOT EXISTS image_creations (requestId TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, projectId TEXT NOT NULL, canvasId TEXT NOT NULL)");
    database.exec("CREATE TABLE IF NOT EXISTS canvas_creations (requestId TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, projectId TEXT NOT NULL, canvasId TEXT NOT NULL)");
    const uploadsDirectory = resolve(options.dataDirectory, "uploads");
    mkdirSync(uploadsDirectory, {recursive: true});
    const listProjects = database.query<ProjectRow, []>("SELECT * FROM projects ORDER BY lastOpenedAt DESC, updatedAt DESC");
    const claimProject = (directory: string, projectId?: string) => { options.ownership?.claim(directory); assertProjectStorage(database, directory, projectId); assertCanvasStorage(database, directory); };
    for (const project of listProjects.all()) if (directoryExists(project.directory)) claimProject(project.directory, project.id);
    const findProject = database.query<ProjectRow, [
        string
    ]>("SELECT * FROM projects WHERE id = ?");
    const insertProject = database.query("INSERT INTO projects (id, name, directory, createdAt, updatedAt, source, lastOpenedAt) VALUES (?, ?, ?, ?, ?, ?, ?)");
    const renameProject = database.query("UPDATE projects SET name = ?, updatedAt = ? WHERE id = ?");
    const touchProject = database.query("UPDATE projects SET updatedAt = ? WHERE id = ?");
    const touchProjectOpened = database.query("UPDATE projects SET lastOpenedAt = ? WHERE id = ?");
    const deleteProjectRow = database.query("DELETE FROM projects WHERE id = ?");
    const listCanvasRows = database.query<CanvasRow, [
        string
    ]>("SELECT * FROM canvases WHERE projectId = ? ORDER BY createdAt ASC");
    const findCanvas = database.query<CanvasRow, [
        string
    ]>("SELECT * FROM canvases WHERE id = ?");
    const canvasStore = createCanvasStore(database, (projectId, canvasId) => {
        const row = findCanvas.get(canvasId);
        return row && row.projectId === projectId ? {id: row.id, projectId: row.projectId, file: row.file} : null;
    }, {touch: (projectId, canvasId, time) => { touchCanvas.run(time, canvasId); touchProject.run(time, projectId); },
        applyEffect: (projectId, commandId, effect) => agentProjects.applyCanvasEffect(projectId, commandId, effect)});
    const canvasService = createCanvasService(canvasStore);
    const agentStateStore = createAgentStateStore({
        db: database,
        project: id => {
            const project = findProject.get(id);
            if (!project || !existsSync(project.directory)) throw modelError('PROJECT_NOT_FOUND', '项目目录不存在', 404);
            return project;
        },
        touch: id => { touchProject.run(Date.now(), id); },
        normalizeSettings: normalizeAgentSettings
    });
    const canvasInputs = createCanvasGenerationInputs({
        assets: agentStateStore, jobs: modelStore,
        readCanvas: (projectId, canvasId) => canvasService.read(projectId, canvasId).document as {nodes: any[]; edges: any[]}
    });
    database.exec('CREATE TABLE IF NOT EXISTS canvas_initializations (canvasId TEXT PRIMARY KEY,projectId TEXT NOT NULL,data TEXT NOT NULL)');
    const insertCanvas = database.query("INSERT INTO canvases (id, projectId, name, file, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?)");
    const renameCanvas = database.query("UPDATE canvases SET name = ?, updatedAt = ? WHERE id = ?");
    const touchCanvas = database.query("UPDATE canvases SET updatedAt = ? WHERE id = ?");
    const deleteCanvasRow = database.query("DELETE FROM canvases WHERE id = ?");
    const deleteProjectCanvases = database.query("DELETE FROM canvases WHERE projectId = ?");
    const workspaceRoot = () => getWorkspaceRoot(database);
    const defaultH3BaseUrl = () => (process.env.H3_BASE_URL ?? "http://127.0.0.1:8188").replace(/\/+$/, "");
    const h3BaseUrl = () => modelStore.providers().find(provider => provider.id === "local-h3-provider")?.baseUrl || getSetting(database, "h3BaseUrl") || defaultH3BaseUrl();
    const h3Client = () => createH3Client({baseUrl: h3BaseUrl()});
    let production: ReturnType<typeof createProductionManager>;

    function initializeCanvasRecord(canvas: CanvasRow) {
        if (database.inTransaction) throw modelError('CANVAS_TRANSACTION_NESTED', '初始化画布必须在登记事务提交之后执行', 409);
        const pending = database.query('SELECT data FROM canvas_initializations WHERE canvasId=? AND projectId=?').get(canvas.id, canvas.projectId) as {data: string} | null;
        if (!pending) return;
        if (canvasService.pending(canvas.projectId, canvas.id).length) canvasService.recover(canvas.projectId, canvas.id);
        if (!existsSync(canvas.file)) canvasService.create(canvas.projectId, canvas.id, JSON.parse(pending.data));
        const stored = canvasService.read(canvas.projectId, canvas.id);
        if (canvasStore.contentHash(stored.document) !== canvasStore.contentHash(JSON.parse(pending.data)))
            throw modelError('CANVAS_WRITE_UNKNOWN', '新建画布与初始化意图不一致，请先恢复核对', 503);
        database.query('DELETE FROM canvas_initializations WHERE canvasId=?').run(canvas.id);
    }

    function stageCanvasInitialization(canvas: CanvasRow, document: unknown) {
        database.query('INSERT INTO canvas_initializations VALUES(?,?,?) ON CONFLICT(canvasId) DO UPDATE SET data=excluded.data')
            .run(canvas.id, canvas.projectId, JSON.stringify(document));
    }

    function createCanvasRecord(project: ProjectRow, name: string): CanvasRow {
        claimProject(project.directory);
        const id = randomUUID();
        const now = Date.now();
        const file = canvasFilePath(project.directory, id);
        const canvas = {id, projectId: project.id, name, file, createdAt: now, updatedAt: now};
        database.transaction(() => {
            insertCanvas.run(id, project.id, name, file, now, now);
            stageCanvasInitialization(canvas, emptyCanvas());
            touchProject.run(now, project.id);
        })();
        if (!database.inTransaction) initializeCanvasRecord(canvas);
        return canvas;
    }

    function importProjectCanvases(project: ProjectRow) {
        claimProject(project.directory);
        const existing = listCanvasRows.all(project.id);
        const knownFiles = new Set(existing.map((canvas) => resolve(canvas.file).toLowerCase()));
        const knownIds = new Set(existing.map((canvas) => canvas.id));
        const candidates: string[] = [];
        const canvasDirectory = join(project.directory, "canvases");
        if (directoryExists(canvasDirectory)) {
            for (const entry of readdirSync(canvasDirectory)) {
                if (entry.toLowerCase().endsWith(".json"))
                    candidates.push(join(canvasDirectory, entry));
            }
        }
        if (directoryExists(project.directory)) {
            for (const entry of readdirSync(project.directory)) {
                if (entry.toLowerCase().endsWith(".json") && entry !== "project.json")
                    candidates.push(join(project.directory, entry));
            }
        }
        let imported = 0;
        for (const file of candidates) {
            if (knownFiles.has(resolve(file).toLowerCase()))
                continue;
            let document: {
                toonflowCanvas?: boolean;
                nodes?: unknown[];
                meta?: {
                    name?: unknown;
                };
            };
            try {
                document = JSON.parse(readFileSync(file, "utf8"));
            } catch {
                continue;
            }
            if (document?.toonflowCanvas !== true || !Array.isArray(document.nodes))
                continue;
            const base = basename(file, extname(file));
            const id = knownIds.has(base) || findCanvas.get(base) ? randomUUID() : base;
            const name = typeof document.meta?.name === "string" && document.meta.name.trim() ? document.meta.name.trim() : base;
            const now = Date.now();
            insertCanvas.run(id, project.id, name, file, now, now);
            canvasService.recover(project.id, id);
            knownIds.add(id);
            knownFiles.add(resolve(file).toLowerCase());
            imported++;
        }
        if (imported)
            touchProject.run(Date.now(), project.id);
        return imported;
    }

    function projectPayload(project: ProjectRow) {
        const canvases = listCanvasRows.all(project.id);
        return {
            ...project,
            agent: agentProjects.isAgent(project.id),
            exists: directoryExists(project.directory),
            canvasCount: canvases.length,
            production: production.summary(project),
            ...projectPresentation(project, canvases),
            canvases: canvases.map((canvas) => ({id: canvas.id, name: canvas.name, updatedAt: canvas.updatedAt})),
        };
    }

    function projectPresentation(project: ProjectRow, canvases: CanvasRow[]) {
        // Read only fields needed for cards; image job snapshots can contain large base64 outputs.
        const rows = database.query(`SELECT nodeId,
                                            status,
                                            json_extract(data, '$.taskType')                 AS taskType,
                                            json_extract(data, '$.canvasId')                 AS canvasId,
                                            json_extract(data, '$.assets')                   AS assets,
                                            json_extract(data, '$.inputSnapshot.prompt')     AS prompt,
                                            json_extract(data, '$.inputSnapshot.firstFrame') AS firstFrame
                                     FROM model_jobs
                                     WHERE json_extract(data, '$.projectId') = ?
                                     ORDER BY rowid DESC LIMIT 80`).all(project.id) as any[];
        const jobs = rows.map(row => ({
            ...row,
            assets: row.assets ? JSON.parse(row.assets) : [],
            inputSnapshot: {prompt: row.prompt, firstFrame: row.firstFrame ? JSON.parse(row.firstFrame) : undefined}
        }));
        return buildProjectPresentation({
            canvases, summary: production.summary(project), jobs, frames: (sourceUrl, enqueue) => {
                const url = new URL(sourceUrl, "http://localhost");
                // Old canvas files predate the project tag. Their saved association supplies it.
                if (url.pathname === "/api/model/output" && !url.searchParams.has("project"))
                    url.searchParams.set("project", project.id);
                const source = url.pathname + url.search;
                return enqueue ? videoFrames.ensure(project.id, source) : videoFrames.find(project.id, source);
            }
        });
    }

    function findProjectAt(directory: string) {
        const canonical = canonicalProjectDirectory(directory);
        return listProjects.all().find((project) => canonicalProjectDirectory(project.directory) === canonical) ?? null;
    }

    function requireProject(id: string) {
        return findProject.get(id) ?? null;
    }

    function openRegisteredProject(project: ProjectRow) {
        claimProject(project.directory);
        const openedAt = Date.now();
        touchProjectOpened.run(openedAt, project.id);
        const imported = importProjectCanvases(project);
        return {project: findProject.get(project.id) ?? {...project, lastOpenedAt: openedAt}, imported};
    }

    async function resolveVideoReference(reference: {
        url: string;
        name?: string;
    }, expectedProjectId?: string) {
        if (!reference.url.startsWith("/"))
            throw Object.assign(new Error("首帧图必须来自当前画布或素材库"), {status: 400});
        const url = new URL(reference.url, "http://h3.local");
        let absolute: string;
        let name = reference.name || "reference.png";
        if (url.pathname.startsWith("/uploads/")) {
            const filename = decodeURIComponent(url.pathname.slice("/uploads/".length));
            if (!filename || filename !== basename(filename))
                throw Object.assign(new Error("首帧图片地址无效"), {status: 400});
            absolute = join(uploadsDirectory, filename);
            name = reference.name || filename;
        } else if (url.pathname.startsWith("/api/projects/") && url.pathname.endsWith("/assets")) {
            const match = url.pathname.match(/^\/api\/projects\/([^/]+)\/assets$/);
            const project = match ? requireProject(decodeURIComponent(match[1]!)) : null;
            const path = url.searchParams.get("path") || "";
            if (!project || !path)
                throw Object.assign(new Error("首帧项目素材不存在"), {status: 404});
            if (expectedProjectId && project.id !== expectedProjectId)
                throw Object.assign(new Error("不能跨项目引用首帧素材"), {status: 403});
            const file = await readProjectAsset(project.directory, path);
            absolute = file.absolute;
            name = reference.name || basename(file.absolute);
        } else if (url.pathname === "/api/assets/read") {
            const file = await readAssetFile(options.dataDirectory, url.searchParams.get("path") || "");
            absolute = file.absolute;
            name = reference.name || basename(file.absolute);
        } else {
            throw Object.assign(new Error("该图片地址不能用作视频首帧，请先把图片上传到画布"), {status: 400});
        }
        if (!existsSync(absolute))
            throw Object.assign(new Error("首帧图片不存在"), {status: 404});
        if (!IMAGE_TYPES.has(extname(absolute).toLowerCase()))
            throw Object.assign(new Error("首帧图片格式不受支持"), {status: 415});
        const content = readFileSync(absolute);
        if (!content.length || content.length > 100 * 1024 * 1024)
            throw Object.assign(new Error("首帧图片大小无效"), {status: 413});
        // A canvas label is not a filename. Keep the verified source extension when
        // copying a reference or ComfyUI would receive an unreadable .bin snapshot.
        name = basename(name, extname(name)) + extname(absolute).toLowerCase();
        return {content, name};
    }

    async function prepareVideoInput(parsed: z.infer<typeof videoInputSchema>) {
        const {firstFrame: reference, lastFrame, projectId, ...video} = parsed;
        const input = {...video, prompt: composeVideoPrompt(video)};
        if (lastFrame && !reference)
            throw modelError('REFERENCE_INVALID', '请先指定首帧，再添加尾帧');
        if (!reference)
            return input;
        const image = await resolveVideoReference(reference, projectId);
        const tail = lastFrame ? await resolveVideoReference(lastFrame, projectId) : undefined;
        return {
            ...input,
            firstFrame: await h3Client().uploadImage(image.content, image.name), ...(tail ? {lastFrame: await h3Client().uploadImage(tail.content, tail.name)} : {})
        };
    }

    const videoFrames = createVideoFrames({
        db: database, findProject: id => findProject.get(id) ?? null,
        readLegacy: (file, signal) => h3Client().output(file, undefined, signal)
    });
    let videoReworks: ReturnType<typeof createVideoReworks> | undefined;
    let taskControls: ReturnType<typeof createGenerationTaskControls> | undefined;
    const onVideoReady = (projectId: string, url: string) => {
        videoFrames.ensure(projectId, url);
        videoReworks?.publish(projectId);
        taskControls?.publish(projectId);
    };
    const videoReviews = createVideoReviews({
        db: database,
        projectExists: id => !!findProject.get(id),
        frames: videoFrames.get
    });
    const modelMedia = createModelMedia({
        store: modelStore,
        assertCanvasReady: (projectId, canvasId) => { canvasService.read(projectId, canvasId); },
        canvasInputs,
        readCanvas: (projectId, canvasId) => {
            const canvas = findCanvas.get(canvasId);
            if (!canvas || canvas.projectId !== projectId)
                throw modelError('CANVAS_NOT_FOUND', '画布不存在或不属于当前项目', 404);
            return canvasService.read(projectId, canvasId).document as {nodes: any[]; edges: any[]};
        },
        findProject: (id) => findProject.get(id) ?? null,
        readReference: async (projectId, reference) => resolveVideoReference(reference, projectId),
        writeAsset: (project, canvasId, nodeId, name, content) => writeProjectAsset(project.directory, canvasId, nodeId, name, content),
        onVideoReady,
    });
    production = createProductionManager({
        canvasInputs,
        findProject: (id) => findProject.get(id) ?? null,
        findCanvas: (id) => findCanvas.get(id) ?? null,
        touch: (projectId, canvasId, now) => {
            touchProject.run(now, projectId);
            touchCanvas.run(now, canvasId);
        },
        readReference: async (project, url, name) => resolveVideoReference({url, name}, project.id),
        createClient: h3Client,
        media: modelMedia,
        canvasService,
        onVideoReady,
        resolveModel: (modelId, projectId, targetDuration, requestedDuration, params) => {
            const selected = modelStore.resolve(modelId, "video", projectId);
            const allowed = (Array.isArray(selected.route.params.durations) ? selected.route.params.durations.map(Number).filter(Number.isFinite) : selected.route.adapterType === "comfyui-h3-video" ? [5, 10, 15] : []).sort((a, b) => a - b);
            const duration = allowed.length ? allowed.find(value => value >= Math.max(targetDuration, requestedDuration || 0)) : Math.max(targetDuration, requestedDuration || Number(selected.route.params.duration || 5));
            if (!duration)
                throw modelError("PARAMETER_UNSUPPORTED", "所选视频模型无法覆盖镜头成片时长，请缩短时长或更换模型");
            const profile = {modelKey: selected.model.modelKey, routes: [{...selected.route, enabled: true}]};
            return {
                id: selected.model.id,
                duration,
                resolution: supportedVideoResolution(profile, params?.resolution || 'model-default', params?.ratio || '16:9')
            };
        },
    });
    videoReworks = createVideoReworks({
        store: modelStore, media: modelMedia, reviews: videoReviews,
        findCanvas: id => findCanvas.get(id) ?? null,
        productionBusy: id => {
            const project = findProject.get(id);
            if (!project)
                return false;
            const state = production.read(project);
            return production.isActive(id) || !!state && (["queued", "generating", "checking", "merging", "stopping"].includes(state.status)
                || state.status === 'paused' && !taskControls?.isClosed(`production:${id}:${state.createdAt}`));
        },
        touch: (projectId, canvasId) => {
            touchProject.run(Date.now(), projectId);
            touchCanvas.run(Date.now(), canvasId);
        },
        canvasService
    });
    const agentProjects = createAgentProjectManager({
        db: database, store: modelStore, attachments: creationAttachments, media: modelMedia, production,
        stateStore: agentStateStore, canvasInputs,
        project: id => findProject.get(id) ?? null, canvas: id => findCanvas.get(id) ?? null,
        canvasService,
        readReference: (id, reference) => resolveVideoReference(reference, id),
        touch: id => {
            touchProject.run(Date.now(), id);
        },
        create: (name, directory) => {
            const parent = normalizedProjectDirectory(directory);
            if (!directoryExists(parent))
                throw modelError('DIRECTORY_MISSING', '请先选择有效的工作目录');
            if (parent === parse(parent).root)
                throw modelError('INVALID_DIRECTORY', '请选择磁盘中的文件夹作为保存位置');
            try {
                accessSync(parent, constants.R_OK | constants.W_OK);
            } catch {
                throw modelError('DIRECTORY_NOT_WRITABLE', '工作目录不可写');
            }
            const target = uniqueProjectDirectory(parent, name);
            mkdirSync(target, {recursive: true});
            claimProject(target);
            const now = Date.now(), meta = {id: randomUUID(), name, createdAt: now};
            writeProjectMeta(target, meta);
            insertProject.run(meta.id, name, target, now, now, 'created', now);
            const project = findProject.get(meta.id)!;
            return {project, canvas: createCanvasRecord(project, 'Agent 制作画布')};
        },
    });
    const hasBackgroundWork = () => canvasService.hasPending() || agentProjects.hasPendingWork() || production.hasPendingWork() || modelMedia.hasPendingWork() || modelStore.hasActiveTasks()
        || listProjects.all().some(project => production.isActive(project.id));
    const localModels = createLocalModelManager(modelStore, options.dataDirectory, hasBackgroundWork, options.localModels);
    app.locals.hasActiveTasks = () => activity.isActive() || hasBackgroundWork();
    app.locals.beginShutdown = () => activity.beginShutdown(hasBackgroundWork);
    app.locals.resumeAfterShutdown = activity.resume;
    const generationTasks = createGenerationTasks({
        store: modelStore, media: modelMedia, production,
        projects: () => listProjects.all(), canvas: id => findCanvas.get(id) ?? null,
        decorate: (task, includeClosed) => taskControls ? taskControls.decorate(task, includeClosed) : task
    });
    taskControls = createGenerationTaskControls({
        store: modelStore, media: modelMedia, production, reworks: videoReworks,
        canvasService,
        tasks: () => generationTasks.snapshot(true).tasks,
        project: id => findProject.get(id) ?? null, canvas: id => findCanvas.get(id) ?? null,
        touch: (projectId, canvasId) => {
            touchProject.run(Date.now(), projectId);
            touchCanvas.run(Date.now(), canvasId);
        }
    });
    app.locals.prepareShutdown = async () => {
        await localModels.shutdown();
        generationTasks.stop();
        await videoFrames.stop();
    };
    let backgroundStarted = false;
    app.locals.startBackground = () => {
        if (backgroundStarted) return;
        for (const row of database.query('SELECT c.* FROM canvases c JOIN canvas_initializations i ON c.id=i.canvasId').all() as CanvasRow[]) initializeCanvasRecord(row);
        for (const canvas of database.query('SELECT id,projectId,file FROM canvases').all() as CanvasRow[]) {
            if (existsSync(canvas.file) || canvasService.pending(canvas.projectId, canvas.id).length) canvasService.recover(canvas.projectId, canvas.id);
        }
        agentProjects.start();
        backgroundStarted = true;
        generationTasks.start();
        videoFrames.start();
        for (const project of listProjects.all()) {
            const state = production.read(project);
            if (state && ["queued", "generating", "checking", "merging"].includes(state.status))
                production.ensure(project, state);
            else if (state?.status === "stopping")
                production.stop(project);
        }
    };
    if (!options.deferBackgroundStart) queueMicrotask(() => app.locals.startBackground());
    return {
        options,
        activity,
        tracked,
        claimProject,
        projectColumns,
        modelStore,
        creationAttachments,
        uploadsDirectory,
        listProjects,
        findProject,
        insertProject,
        renameProject,
        touchProject,
        touchProjectOpened,
        deleteProjectRow,
        listCanvasRows,
        findCanvas,
        insertCanvas,
        renameCanvas,
        touchCanvas,
        deleteCanvasRow,
        deleteProjectCanvases,
        workspaceRoot,
        defaultH3BaseUrl,
        h3BaseUrl,
        h3Client,
        production,
        createCanvasRecord,
        initializeCanvasRecord,
        stageCanvasInitialization,
        importProjectCanvases,
        projectPayload,
        projectPresentation,
        findProjectAt,
        requireProject,
        openRegisteredProject,
        resolveVideoReference,
        prepareVideoInput,
        videoFrames,
        videoReworks,
        taskControls,
        onVideoReady,
        videoReviews,
        modelMedia,
        canvasService,
        agentProjects,
        hasBackgroundWork,
        localModels,
        generationTasks
    };
}

export type ApplicationContext = ReturnType<typeof createApplicationContext>;
