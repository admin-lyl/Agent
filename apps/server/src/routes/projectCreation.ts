import type {Database} from "bun:sqlite";
import express from "express";
import {createHash, randomUUID} from "node:crypto";
import {accessSync, constants, existsSync, mkdirSync} from "node:fs";
import {parse, resolve} from "node:path";
import {z} from "zod";
import type {ApplicationContext} from "../infrastructure/applicationContext";
import {type ProjectRow, normalizedProjectDirectory} from "../infrastructure/applicationContext";
import {confirmedStoryboardSchema} from "../modules/storyboard/schema";
import {attachmentIdsSchema} from '../modules/assets/creationAttachments';
import {prepareMediaInput} from "../modules/models/modelMedia";
import {modelError} from "../modules/models/modelStore";
import {
    directoryExists,
    uniqueProjectDirectory,
    writeProjectMeta
} from "../modules/project/workspace";
import {optimizeImagePrompt, optimizeVideoPrompt} from "../modules/storyboard/promptOptimization";
import {supplementTextPrompt} from '../modules/storyboard/textPrompt';
import {modelDurationFor} from "../modules/storyboard/storyboardBrief";

export function installProjectCreationRoutes(app: express.Express, database: Database, context: ApplicationContext) {
    const {
        tracked,
        modelStore,
        creationAttachments,
        listProjects,
        findProject,
        insertProject,
        listCanvasRows,
        findCanvas,
        workspaceRoot,
        production,
        createCanvasRecord,
        projectPayload,
        projectPresentation,
        modelMedia,
        agentProjects
    } = context;
    app.get("/api/projects", (_req, res) => {
        res.json({
            code: 200,
            data: listProjects.all().map((project) => {
                const canvases = listCanvasRows.all(project.id);
                return {
                    ...project,
                    agent: agentProjects.isAgent(project.id),
                    exists: directoryExists(project.directory),
                    canvasCount: canvases.length,
                    production: production.summary(project),
                    ...projectPresentation(project, canvases),
                };
            }),
            message: "成功",
        });
    });
    app.post('/api/text-prompt/supplement', tracked(async (req, res, next) => {
        try { res.json({code:200, data:await supplementTextPrompt(modelStore,req.body), message:'提示词已补充'}); }
        catch(error) { next(error); }
    }));
    app.post("/api/image-prompt/optimize", tracked(async (req, res, next) => {
        try {
            res.json({
                code: 200,
                data: await optimizeImagePrompt(modelStore, req.body, creationAttachments),
                message: "描述已优化"
            });
        } catch (error) {
            next(error);
        }
    }));
    app.post("/api/video-prompt/optimize", tracked(async (req, res, next) => {
        try {
            res.json({
                code: 200,
                data: await optimizeVideoPrompt(modelStore, req.body, creationAttachments),
                message: "描述已优化"
            });
        } catch (error) {
            next(error);
        }
    }));
    app.post("/api/image-projects", (req, res) => {
        const input = z.object({
            attachmentIds: attachmentIdsSchema.optional(),
            useAttachmentImages: z.boolean().optional(),
            requestId: z.string().uuid(),
            prompt: z.string().trim().min(1).max(12000),
            modelId: z.string().min(1).max(128),
            directory: z.string().max(4096).default(""),
            params: z.object({
                ratio: z.string().max(20),
                resolution: z.string().max(30),
                count: z.number().int(),
                background: z.string().max(30)
            })
        }).parse(req.body);
        const fingerprint = createHash("sha256").update(JSON.stringify(input)).digest("hex");
        const prior = database.query("SELECT * FROM image_creations WHERE requestId=?").get(input.requestId) as {
            fingerprint: string;
            projectId: string;
            canvasId: string;
        } | null;
        if (prior) {
            if (prior.fingerprint !== fingerprint)
                throw modelError("IDEMPOTENCY_CONFLICT", "此创建请求已用于其他内容，请重新发起创作", 409);
            const project = findProject.get(prior.projectId);
            const canvas = findCanvas.get(prior.canvasId);
            if (project && canvas) context.initializeCanvasRecord(canvas);
            if (!project || !canvas || !existsSync(canvas.file))
                throw modelError("PROJECT_NOT_FOUND", "此前创建的项目或画布已不存在，请重新开始", 404);
            return res.json({
                code: 200,
                data: {...projectPayload(project), firstCanvas: {id: canvas.id, name: canvas.name}},
                message: "已恢复创建结果"
            });
        }
        const selectedDirectory = input.directory.trim() || workspaceRoot();
        if (!selectedDirectory)
            throw modelError("WORKSPACE_REQUIRED", "请先选择工作目录", 400);
        const model = modelStore.resolve(input.modelId, "image");
        const prepared = creationAttachments.prepare(input.attachmentIds, input.prompt, undefined, input.useAttachmentImages !== false);
        const imageFiles = prepared.files.filter(file => file.kind === 'image' && input.useAttachmentImages !== false);
        prepareMediaInput({
            clientRequestId: input.requestId,
            taskType: "image",
            modelId: input.modelId,
            projectId: "pending",
            canvasId: "pending",
            nodeId: "pending",
            prompt: prepared.prompt,
            params: input.params,
            images: imageFiles.map(file => ({url: `/api/creation-attachments/${file.id}/content`, name: file.name}))
        }, model);
        const parent = normalizedProjectDirectory(resolve(selectedDirectory));
        if (!directoryExists(parent))
            throw modelError("DIRECTORY_MISSING", "保存位置不存在，请重新选择", 404);
        if (parent === parse(parent).root)
            throw modelError("INVALID_DIRECTORY", "请选择磁盘中的文件夹作为保存位置");
        try {
            accessSync(parent, constants.R_OK | constants.W_OK);
        } catch {
            throw modelError("DIRECTORY_NOT_WRITABLE", "保存位置不可写，请重新选择", 403);
        }
        const name = input.prompt.slice(0, 40);
        const nodeId = randomUUID();
        const created = database.transaction(() => {
            const target = uniqueProjectDirectory(parent, name);
            mkdirSync(target, {recursive: true});
            context.claimProject(target);
            const now = Date.now();
            const meta = {id: randomUUID(), name, createdAt: now};
            writeProjectMeta(target, meta);
            insertProject.run(meta.id, name, normalizedProjectDirectory(target), now, now, "created", now);
            const project = findProject.get(meta.id)!;
            const canvas = createCanvasRecord(project, "图片创作");
            const references = creationAttachments.materialize(prepared.files, project, canvas.id);
            const edges = references.filter(file => file.kind === 'text' || input.useAttachmentImages !== false).map(file => ({
                id: randomUUID(),
                source: file.nodeId,
                target: nodeId,
                sourceHandle: file.kind,
                targetHandle: file.kind === 'text' ? 'prompt' : 'reference'
            }));
            context.stageCanvasInitialization(canvas, {
                toonflowCanvas: true,
                version: 2,
                nodes: [...references.map(file => file.node), {
                    id: nodeId, type: "imageGeneration", position: {x: 100, y: 100}, style: {width: "420px"}, data: {
                        label: "图片生成",
                        prompt: input.prompt,
                        modelId: input.modelId,
                        model: input.modelId,
                        params: input.params,
                        projectId: project.id,
                        canvasId: canvas.id,
                        clientRequestId: input.requestId,
                        status: "running",
                        jobStatus: "submitting",
                        message: "正在提交图片任务…",
                    }
                }],
                edges,
                viewport: {x: 0, y: 0, zoom: 1},
                meta: {name: canvas.name, sourcePrompt: input.prompt, imageCreation: {focusNodeId: nodeId}}
            });
            database.query("INSERT INTO image_creations VALUES(?,?,?,?)").run(input.requestId, fingerprint, project.id, canvas.id);
            return {project, canvas, references};
        })();
        context.initializeCanvasRecord(created.canvas);
        // Persist the node before dispatch. The canvas discovers the durable job through
        // its node history even if the creation response or a later save is lost.
        void modelMedia.submit({
            clientRequestId: input.requestId,
            taskType: "image",
            modelId: input.modelId,
            projectId: created.project.id,
            canvasId: created.canvas.id,
            nodeId,
            prompt: prepared.prompt,
            params: input.params,
            images: created.references.filter(file => file.kind === 'image' && input.useAttachmentImages !== false).map(file => ({
                url: file.url,
                name: file.name,
                sourceNodeId: file.nodeId
            }))
        }).catch(() => undefined);
        res.status(201).json({
            code: 201,
            data: {...projectPayload(created.project), firstCanvas: {id: created.canvas.id, name: created.canvas.name}},
            message: "已创建图片创作"
        });
    });
    app.post("/api/canvas-projects", (req, res) => {
        const input = z.object({
            requestId: z.string().uuid(),
            name: z.string().trim().min(1).max(120),
            directory: z.string().trim().min(1).max(4096)
        }).strict().parse(req.body);
        const fingerprint = createHash("sha256").update(JSON.stringify(input)).digest("hex");
        const prior = database.query("SELECT * FROM canvas_creations WHERE requestId=?").get(input.requestId) as {
            fingerprint: string;
            projectId: string;
            canvasId: string;
        } | null;
        if (prior) {
            if (prior.fingerprint !== fingerprint)
                throw modelError("IDEMPOTENCY_CONFLICT", "此创建请求已用于其他内容，请重新发起创作", 409);
            const project = findProject.get(prior.projectId), canvas = findCanvas.get(prior.canvasId);
            if (project && canvas) context.initializeCanvasRecord(canvas);
            if (!project || !canvas || !existsSync(canvas.file))
                throw modelError("PROJECT_NOT_FOUND", "此前创建的项目或画布已不存在，请重新新建画布", 404);
            return res.json({
                code: 200,
                data: {...projectPayload(project), firstCanvas: {id: canvas.id, name: canvas.name}},
                message: "已恢复创建结果"
            });
        }
        const parent = normalizedProjectDirectory(resolve(input.directory));
        if (!directoryExists(parent))
            throw modelError("DIRECTORY_MISSING", "保存位置不存在，请重新选择", 404);
        if (parent === parse(parent).root)
            throw modelError("INVALID_DIRECTORY", "请选择磁盘中的文件夹作为保存位置");
        try {
            accessSync(parent, constants.R_OK | constants.W_OK);
        } catch {
            throw modelError("DIRECTORY_NOT_WRITABLE", "保存位置不可写，请重新选择", 403);
        }
        // No model or storyboard is needed. Persist creation identity with the empty
        // canvas so a lost response or client restart cannot create another project.
        const created = database.transaction(() => {
            const target = uniqueProjectDirectory(parent, input.name);
            mkdirSync(target, {recursive: true});
            context.claimProject(target);
            const now = Date.now(), meta = {id: randomUUID(), name: input.name, createdAt: now};
            writeProjectMeta(target, meta);
            insertProject.run(meta.id, meta.name, normalizedProjectDirectory(target), now, now, "created", now);
            const project = findProject.get(meta.id)!;
            const canvas = createCanvasRecord(project, "画布 1");
            database.query("INSERT INTO canvas_creations VALUES(?,?,?,?)").run(input.requestId, fingerprint, project.id, canvas.id);
            return {project, canvas};
        })();
        context.initializeCanvasRecord(created.canvas);
        res.status(201).json({
            code: 201,
            data: {...projectPayload(created.project), firstCanvas: {id: created.canvas.id, name: created.canvas.name}},
            message: "已创建空白画布"
        });
    });
    app.post("/api/projects", (req, res) => {
        const {name, directory, originalPrompt, storyboard, autoGenerate, attachmentIds} = z
            .object({
                attachmentIds: attachmentIdsSchema.optional(),
                name: z.string().trim().min(1).max(120),
                directory: z.string().trim().min(1).optional(),
                originalPrompt: z.string().max(12000).optional(),
                storyboard: confirmedStoryboardSchema.optional(),
                autoGenerate: z.boolean().optional(),
            })
            .parse(req.body);
        const attachmentFiles = creationAttachments.load(attachmentIds);
        const selectedDirectory = directory || workspaceRoot();
        if (!selectedDirectory)
            throw modelError("WORKSPACE_REQUIRED", "请先选择工作目录", 400);
        // Fail before creating a project on disk when one-click production has no
        // usable model. The user can configure one and retry the same draft safely.
        if (autoGenerate && storyboard)
            modelStore.resolve(storyboard.videoModelId, "video");
        const parent = normalizedProjectDirectory(resolve(selectedDirectory));
        if (!directoryExists(parent))
            return res.status(404).json({code: 404, data: null, message: "保存位置不存在，请重新选择"});
        try {
            accessSync(parent, constants.R_OK | constants.W_OK);
        } catch {
            return res.status(403).json({code: 403, data: null, message: "无法读写此保存位置，请检查文件夹权限"});
        }
        const canonicalParent = normalizedProjectDirectory(parent);
        if (canonicalParent === parse(canonicalParent).root)
            return res.status(400).json({
                code: 400,
                data: null,
                message: "不能直接在磁盘根目录创建项目，请选择一个文件夹"
            });
        const target = uniqueProjectDirectory(parent, name);
        if (existsSync(target)) {
            return res.status(409).json({code: 409, data: null, message: "目标文件夹已存在，请换一个项目名"});
        }
        mkdirSync(target, {recursive: true});
        context.claimProject(target);
        const now = Date.now();
        const meta = {id: randomUUID(), name, createdAt: now};
        writeProjectMeta(target, meta);
        const projectDirectory = normalizedProjectDirectory(target);
        insertProject.run(meta.id, name, projectDirectory, now, now, "created", now);
        const project = findProject.get(meta.id) as ProjectRow;
        const canvas = createCanvasRecord(project, "画布 1");
        const references = creationAttachments.materialize(attachmentFiles, project, canvas.id);
        if (storyboard) {
            const videoModelId = storyboard.videoModelId || modelStore.defaults().video || undefined;
            const nodes: Array<Record<string, unknown>> = references.map(file => file.node);
            storyboard.shots.forEach((shot, index) => {
                const x = 80;
                const y = 80 + index * 492;
                const scriptId = randomUUID();
                const videoId = randomUUID();
                nodes.push({
                    id: scriptId, type: "storyboardShot", position: {x, y}, style: {width: "260px"},
                    data: {
                        label: shot.title || `镜头 ${index + 1}`,
                        status: "idle",
                        text: [
                            `脚本：${shot.script}`,
                            `成片时长：${shot.targetDuration || shot.duration} 秒`,
                            `运镜：${shot.camera}`,
                            shot.subtitle ? `字幕：${shot.subtitle}` : "",
                            shot.overlayText ? `后期叠加文案：${shot.overlayText}` : "",
                            shot.narration ? `${shot.voiceType || "旁白"}${shot.narrationRole ? `（${shot.narrationRole}）` : ""}：${shot.narration}` : "",
                            shot.audioCue ? `音效 / 配音提示：${shot.audioCue}` : "",
                            shot.transition ? `转场：${shot.transition}` : "",
                            shot.screenText ? `画面内文字：${shot.screenText}` : "",
                        ].filter(Boolean).join("\n\n"),
                        storyboardId: storyboard.id,
                        shotId: shot.id,
                        shotNumber: index + 1,
                        script: shot.script,
                        videoPrompt: shot.videoPrompt,
                        sourcePrompt: originalPrompt || "",
                        camera: shot.camera,
                        narration: shot.narration,
                        narrationRole: shot.narrationRole,
                        voiceType: shot.voiceType,
                        subtitle: shot.subtitle,
                        screenText: shot.screenText,
                        overlayText: shot.overlayText,
                        audioCue: shot.audioCue,
                        transition: shot.transition,
                        duration: shot.targetDuration || shot.duration,
                        targetDuration: shot.targetDuration || shot.duration,
                        modelDuration: shot.modelDuration || modelDurationFor(shot.duration),
                        durationSource: shot.durationSource || "ai",
                        storyBeat: shot.storyBeat,
                        startState: shot.startState,
                        action: shot.action,
                        endState: shot.endState,
                        startTime: shot.startTime,
                        endTime: shot.endTime,
                        continuityFrom: shot.continuityFrom,
                        continuityNotes: shot.continuityNotes,
                        promptSyncStatus: "synced",
                        visualContinuity: "text",
                        storyBible: storyboard.storyBible,
                    },
                });
                nodes.push({
                    id: videoId, type: "videoGeneration", position: {x: x + 310, y}, style: {width: "300px"},
                    data: {
                        label: `视频 ${index + 1}`,
                        status: "idle",
                        prompt: shot.videoPrompt,
                        storyboardId: storyboard.id,
                        shotId: shot.id,
                        shotNumber: index + 1,
                        script: shot.script,
                        videoPrompt: shot.videoPrompt,
                        effectiveVideoPrompt: shot.effectiveVideoPrompt || shot.videoPrompt,
                        storyBeat: shot.storyBeat,
                        startState: shot.startState,
                        action: shot.action,
                        endState: shot.endState,
                        continuityFrom: shot.continuityFrom,
                        continuityNotes: shot.continuityNotes,
                        storyBible: storyboard.storyBible,
                        sourcePrompt: originalPrompt || "",
                        modelId: videoModelId,
                        model: videoModelId,
                        targetDuration: shot.targetDuration || shot.duration,
                        modelDuration: shot.targetDuration || shot.duration,
                        durationSource: shot.durationSource || "ai",
                        startTime: shot.startTime,
                        endTime: shot.endTime,
                        subtitle: shot.subtitle,
                        screenText: shot.screenText,
                        overlayText: shot.overlayText,
                        audioCue: shot.audioCue,
                        transition: shot.transition,
                        narration: shot.narration,
                        narrationRole: shot.narrationRole,
                        voiceType: shot.voiceType,
                        params: {
                            ratio: storyboard.ratio,
                            duration: shot.targetDuration || shot.duration,
                            resolution: storyboard.videoResolution || '720p'
                        },
                    },
                });
            });
            const mergeId = randomUUID();
            nodes.push({
                id: mergeId,
                type: "videoMerge",
                position: {x: 830, y: 80 + storyboard.shots.length * 492},
                style: {width: "320px"},
                data: {
                    label: storyboard.shots.length === 1 ? "成片输出" : "合并成片", status: "idle",
                    projectId: project.id, canvasId: canvas.id, totalShots: storyboard.shots.length,
                    shotOrder: storyboard.shots.map((shot) => shot.id), audioPlan: storyboard.audioPlan,
                    timelineTargetDuration: storyboard.duration,
                    outputRatio: storyboard.ratio, outputResolution: storyboard.videoResolution || '720p',
                },
            });
            context.canvasService.write(project.id, canvas.id, {
                toonflowCanvas: true, version: 2, nodes, edges: [],
                viewport: {x: 0, y: 0, zoom: 1},
                meta: {
                    name: canvas.name,
                    sourcePrompt: originalPrompt || "",
                    storyboard: {...storyboard, originalPrompt: originalPrompt || ""}
                },
            });
            if (autoGenerate)
                production.start(project, canvas);
        } else if (references.length) {
            context.canvasService.write(project.id, canvas.id, {
                toonflowCanvas: true,
                version: 2,
                nodes: references.map(file => file.node),
                edges: [],
                viewport: {x: 0, y: 0, zoom: 1},
                meta: {name: canvas.name}
            });
        }
        res.status(201).json({
            code: 201,
            data: {...projectPayload(project), firstCanvas: {id: canvas.id, name: canvas.name}},
            message: "项目已创建",
        });
    });
}
