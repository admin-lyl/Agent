import type {Database} from "bun:sqlite";
import express from "express";
import {randomUUID} from "node:crypto";
import {existsSync} from "node:fs";
import {basename, parse, resolve} from "node:path";
import {z} from "zod";
import type {ApplicationContext} from "../infrastructure/applicationContext";
import {canonicalProjectDirectory, normalizedProjectDirectory} from "../infrastructure/applicationContext";
import {modelError} from "../modules/models/modelStore";
import {directoryExists, listDirectory, readProjectMeta, writeProjectMeta} from "../modules/project/workspace";

export function installProjectsRoutes(app: express.Express, database: Database, context: ApplicationContext) {
    const {
        tracked,
        modelStore,
        findProject,
        insertProject,
        renameProject,
        deleteProjectRow,
        listCanvasRows,
        findCanvas,
        deleteProjectCanvases,
        production,
        createCanvasRecord,
        importProjectCanvases,
        projectPayload,
        findProjectAt,
        requireProject,
        openRegisteredProject,
        videoReworks,
        taskControls
    } = context;
    app.get("/api/projects/:id", (req, res) => {
        const project = requireProject(req.params.id);
        if (!project)
            return res.status(404).json({code: 404, data: null, message: "项目不存在"});
        res.json({code: 200, data: projectPayload(project), message: "成功"});
    });
    app.post("/api/projects/:id/open", (req, res) => {
        const project = requireProject(req.params.id);
        if (!project)
            return res.status(404).json({code: 404, data: null, message: "项目不存在"});
        const opened = openRegisteredProject(project);
        res.json({
            code: 200,
            data: {...projectPayload(opened.project), imported: opened.imported},
            message: "已打开项目"
        });
    });
    app.get("/api/projects/:id/production", (req, res) => {
        const project = requireProject(req.params.id);
        if (!project)
            return res.status(404).json({message: "项目不存在"});
        res.json({code: 200, data: production.detail(project), message: "成功"});
    });
    app.post("/api/projects/:id/production", (req, res) => {
        const project = requireProject(req.params.id);
        if (!project)
            return res.status(404).json({message: "项目不存在"});
        const {canvasId, action, shotId, expectedUpdatedAt} = z.object({
            canvasId: z.string().optional(),
            shotId: z.string().trim().min(1).max(160).optional(),
            expectedUpdatedAt: z.number().int().nonnegative().optional(),
            action: z.enum(["start", "pause", "resume", "retry", "merge", "remix", "regenerate", "stop"]),
        }).parse(req.body);
        const state = production.read(project);
        let result;
        if (action === "stop")
            result = production.stop(project);
        else {
            const canvas = findCanvas.get(canvasId || state?.canvasId || "");
            if (!canvas || canvas.projectId !== project.id)
                return res.status(400).json({message: "请选择此项目中的分镜画布"});
            if (action !== "pause" && videoReworks!.hasActive(project.id))
                throw modelError("REWORK_BUSY", "项目有未完成的审片重做，请等待或停止跟踪后再操作", 409);
            videoReworks!.publish(project.id);
            if (state?.status === "stopping")
                throw Object.assign(new Error("项目仍在停止中，请等待取消确认后再继续"), {status: 409});
            if (action === "pause" || action === "resume")
                result = production.pause(project, action === "pause");
            else if (action === "retry")
                result = production.retry(project, expectedUpdatedAt);
            else if (action === "regenerate") {
                if (!shotId)
                    return res.status(400).json({message: "请选择要生成新版本的镜头"});
                result = production.regenerateShot(project, canvas, shotId);
            } else if (action === "remix")
                result = production.remix(project, canvas);
            else if (action === "merge") {
                if (!state || state.shots.some((shot) => shot.status !== "done"))
                    return res.status(409).json({message: "请先完成所有分镜视频"});
                result = production.retry(project);
            } else
                result = production.start(project, canvas);
        }
        if (action !== 'stop' && action !== 'pause') {
            const current = production.read(project);
            if (current)
                taskControls!.show(`production:${project.id}:${current.createdAt}`);
        }
        res.status(202).json({code: 202, data: production.detail(project) ?? result, message: "制作任务已更新"});
    });
    app.get("/api/projects/:id/production/output", (req, res) => {
        const project = requireProject(req.params.id);
        if (!project || !existsSync(production.outputFile(project)))
            return res.status(404).json({message: "成片尚未生成"});
        if (req.query.download === "true")
            res.attachment(`${project.name}.mp4`);
        res.sendFile(resolve(production.outputFile(project)));
    });
    app.get("/api/projects/:id/production/poster", tracked(async (req, res, next) => {
        try {
            const project = requireProject(req.params.id);
            if (!project || !await production.ensurePoster(project))
                return res.status(404).json({message: "成片封面尚未生成"});
            res.set({"Cache-Control": "private, max-age=0, must-revalidate", "X-Content-Type-Options": "nosniff"});
            res.type("png").sendFile(resolve(production.posterFile(project)));
        } catch (error) {
            next(error);
        }
    }));
    app.get("/api/projects/:id/production/shots/:shotId/tail-frame", (req, res) => {
        const project = requireProject(req.params.id);
        if (!project)
            return res.status(404).json({message: "项目不存在"});
        const shot = production.read(project)?.shots.find((item) => item.id === req.params.shotId);
        if (!shot?.tailFrameUrl)
            return res.status(404).json({message: "该镜头尚无尾帧候选"});
        const file = resolve(production.tailFrameFile(project, shot.id));
        if (!existsSync(file))
            return res.status(404).json({message: "尾帧文件不存在"});
        res.set({"Cache-Control": "private, max-age=31536000, immutable", "X-Content-Type-Options": "nosniff"});
        res.type("png").sendFile(file);
    });
    app.post("/api/projects/open", (req, res) => {
        const {directory, initialize = false} = z.object({
            directory: z.string().trim().min(1),
            initialize: z.boolean().optional()
        }).parse(req.body);
        const target = resolve(directory);
        if (!directoryExists(target)) {
            return res.status(404).json({code: 404, data: null, message: "文件夹不存在，请重新选择"});
        }
        let project = findProjectAt(target);
        if (!project) {
            const meta = readProjectMeta(target);
            if (!meta) {
                if (!initialize) {
                    return res.status(409).json({
                        code: 409,
                        data: {needsInitialization: true},
                        message: "此文件夹不是 H3 项目。确认后才能在其中初始化项目。"
                    });
                }
                const canonicalTarget = normalizedProjectDirectory(target);
                if (canonicalTarget === parse(canonicalTarget).root) {
                    return res.status(400).json({
                        code: 400,
                        data: null,
                        message: "不能把磁盘根目录初始化为项目，请选择一个项目文件夹"
                    });
                }
                context.claimProject(target);
                const now = Date.now();
                const createdMeta = {id: randomUUID(), name: basename(target), createdAt: now};
                writeProjectMeta(target, createdMeta);
                insertProject.run(createdMeta.id, createdMeta.name, normalizedProjectDirectory(target), now, now, "imported", now);
            } else {
                context.claimProject(target);
                const projectId = findProject.get(meta.id) ? randomUUID() : meta.id;
                if (projectId !== meta.id)
                    writeProjectMeta(target, {...meta, id: projectId});
                const now = Date.now();
                insertProject.run(projectId, meta.name, normalizedProjectDirectory(target), meta.createdAt || now, now, "imported", now);
            }
            project = findProjectAt(target);
        }
        if (!project)
            return res.status(500).json({code: 500, data: null, message: "登记项目失败"});
        const opened = openRegisteredProject(project);
        res.json({
            code: 200,
            data: {...projectPayload(opened.project), imported: opened.imported},
            message: "已打开项目"
        });
    });
    app.post("/api/projects/import-directory", (req, res) => {
        const {directory, confirm = false, candidates = []} = z.object({
            directory: z.string().trim().min(1),
            confirm: z.boolean().optional(),
            candidates: z.array(z.object({
                name: z.string().trim().min(1),
                directory: z.string().trim().min(1)
            })).max(1000).optional(),
        }).parse(req.body);
        const target = resolve(directory);
        if (!directoryExists(target))
            return res.status(404).json({code: 404, data: null, message: "文件夹不存在，请重新选择"});
        const available = listDirectory(target).entries.flatMap((entry) => {
            const meta = readProjectMeta(entry.path);
            return meta && !findProjectAt(entry.path) ? [{
                name: meta.name,
                directory: normalizedProjectDirectory(entry.path),
                meta
            }] : [];
        });
        if (!confirm)
            return res.json({
                code: 200,
                data: {candidates: available.map(({name, directory}) => ({name, directory}))},
                message: "扫描完成"
            });
        const availableByDirectory = new Map(available.map((candidate) => [canonicalProjectDirectory(candidate.directory), candidate]));
        let importedProjects = 0;
        let skippedProjects = 0;
        for (const requested of candidates) {
            const entry = availableByDirectory.get(canonicalProjectDirectory(requested.directory));
            if (!entry || entry.name !== requested.name || findProjectAt(entry.directory)) {
                skippedProjects++;
                continue;
            }
            context.claimProject(entry.directory);
            const {meta} = entry;
            const now = Date.now();
            const id = findProject.get(meta.id) ? randomUUID() : meta.id;
            if (id !== meta.id)
                writeProjectMeta(entry.directory, {...meta, id});
            insertProject.run(id, meta.name, entry.directory, meta.createdAt || now, now, "imported", now);
            const project = findProject.get(id);
            if (project)
                importProjectCanvases(project);
            importedProjects++;
        }
        res.json({
            code: 200,
            data: {importedProjects, skippedProjects},
            message: importedProjects ? `已导入 ${importedProjects} 个项目` : "没有发现新的项目"
        });
    });
    app.patch("/api/projects/:id", (req, res) => {
        const {name} = z.object({name: z.string().trim().min(1).max(120)}).parse(req.body);
        const project = requireProject(req.params.id);
        if (!project)
            return res.status(404).json({code: 404, data: null, message: "项目不存在"});
        if (production.isActive(project.id))
            return res.status(409).json({message: "项目正在制作，请等待当前任务结束后重命名"});
        const directory = project.directory;
        // 项目显示名与磁盘目录名分离，避免重命名跨目录项目时隐式移动文件。
        renameProject.run(name, Date.now(), project.id);
        const meta = readProjectMeta(directory);
        if (meta)
            writeProjectMeta(directory, {...meta, name});
        res.json({code: 200, data: projectPayload({...project, name, directory}), message: "已重命名"});
    });
    app.delete("/api/projects/:id", (req, res) => {
        const project = requireProject(req.params.id);
        if (!project)
            return res.status(404).json({code: 404, data: null, message: "项目不存在"});
        const removeFiles = req.query.files === "true";
        if (production.isActive(project.id))
            return res.status(409).json({message: "项目正在制作，请等待当前任务结束后删除"});
        if (removeFiles)
            return res.status(403).json({message: "为避免误删项目文件，当前只能从项目列表移除；请在文件管理器中自行删除文件夹"});
        const unfinished = modelStore.db.query("SELECT id FROM model_jobs WHERE json_extract(data,'$.projectId')=? AND status NOT IN ('succeeded','failed','cancelled','detached') LIMIT 1").get(project.id);
        if (unfinished || videoReworks?.hasActive(project.id))
            return res.status(409).json({
                errorCode: "PROJECT_TASKS_ACTIVE",
                message: "项目仍有生成或结果保存任务，请先在生成任务中停止或明确停止跟踪后再移除；图片任务请到对应画布处理",
            });
        deleteProjectCanvases.run(project.id);
        deleteProjectRow.run(project.id);
        res.json({code: 200, data: null, message: "项目已从列表移除，磁盘文件未删除"});
    });
    app.get("/api/projects/:id/canvases", (req, res) => {
        const project = requireProject(req.params.id);
        if (!project)
            return res.status(404).json({code: 404, data: null, message: "项目不存在"});
        res.json({
            code: 200,
            data: listCanvasRows.all(project.id).map((canvas) => ({
                id: canvas.id,
                name: canvas.name,
                updatedAt: canvas.updatedAt
            })),
            message: "成功",
        });
    });
    app.post("/api/projects/:id/canvases", (req, res) => {
        const project = requireProject(req.params.id);
        if (!project)
            return res.status(404).json({code: 404, data: null, message: "项目不存在"});
        const {name} = z.object({name: z.string().trim().min(1).max(120).optional()}).parse(req.body ?? {});
        const canvas = createCanvasRecord(project, name ?? `画布 ${listCanvasRows.all(project.id).length + 1}`);
        res.status(201).json({code: 201, data: {id: canvas.id, name: canvas.name}, message: "已创建画布"});
    });
}
