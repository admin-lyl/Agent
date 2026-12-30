import type {Database} from "bun:sqlite";
import express from "express";
import {existsSync, rmSync} from "node:fs";
import {z} from "zod";
import type {ApplicationContext} from "../infrastructure/applicationContext";
import {canvasSchema} from "../infrastructure/applicationContext";
import {removeCanvasAssets} from "../modules/project/projectAssets";
import {canvasWriteSchema} from '../modules/canvas/canvasCommands';

export function installCanvasesRoutes(app: express.Express, database: Database, context: ApplicationContext) {
    const {
        tracked,
        modelStore,
        findProject,
        touchProject,
        listCanvasRows,
        findCanvas,
        renameCanvas,
        touchCanvas,
        deleteCanvasRow,
        production,
        videoReworks,
        taskControls,
        agentProjects,
        canvasService
    } = context;
    app.get("/api/canvases/:id", (req, res) => {
        const canvas = findCanvas.get(req.params.id);
        if (!canvas)
            return res.status(404).json({code: 404, data: null, message: "画布不存在"});
        if (!existsSync(canvas.file)) return res.status(404).json({code: 404, data: null, message: "画布文件不存在"});
        const includeCommandMetadata = req.get('X-Canvas-Commands') === '1';
        // A read projection must have the same durable revision as the returned document.
        canvasService.mutate(canvas.projectId, canvas.id, 'canvas.projection', stored =>
            agentProjects.mergeCanvas(canvas.projectId, canvas.id, taskControls!.mergeCanvas(canvas.projectId, canvas.id, videoReworks!.mergeVersions(canvas.projectId, canvas.id, stored as any)) as any));
        const output = canvasService.read(canvas.projectId, canvas.id).document;
        if (!includeCommandMetadata && output.meta?.writeCommit) { output.meta = {...output.meta}; delete output.meta.writeCommit; }
        res.json({
            code: 200,
            data: output,
            message: "成功"
        });
    });
    app.put("/api/canvases/:id", (req, res) => {
        const document = canvasSchema.parse(req.body);
        const canvas = findCanvas.get(req.params.id);
        if (!canvas)
            return res.status(404).json({code: 404, data: null, message: "画布不存在"});
        const parsed = canvasWriteSchema.safeParse(req.body);
        if (!parsed.success || !parsed.data.commandId || parsed.data.expectedDocumentRevision === undefined)
            return res.status(409).json({code: 409, errorCode: 'CANVAS_COMMAND_REQUIRED', data: null, message: '保存缺少画布命令或版本，请刷新客户端；草稿保留'});
        const committed = canvasService.save(canvas.projectId, canvas.id, document, parsed.data, incoming =>
            agentProjects.prepareCanvasSave(canvas.projectId, canvas.id, taskControls!.mergeCanvas(canvas.projectId, canvas.id, videoReworks!.mergeVersions(canvas.projectId, canvas.id, incoming)) as any), req.get('X-Canvas-Reconcile') === '1');
        res.json({code: 200, data: committed, message: "已保存"});
    });
    app.patch("/api/canvases/:id", (req, res) => {
        const {name} = z.object({name: z.string().trim().min(1).max(120)}).parse(req.body);
        const canvas = findCanvas.get(req.params.id);
        if (!canvas)
            return res.status(404).json({code: 404, data: null, message: "画布不存在"});
        renameCanvas.run(name, Date.now(), canvas.id);
        res.json({code: 200, data: {id: canvas.id, name}, message: "已重命名"});
    });
    app.delete("/api/canvases/:id", tracked(async (req, res, next) => {
        const canvas = findCanvas.get(req.params.id);
        if (!canvas)
            return res.status(404).json({code: 404, data: null, message: "画布不存在"});
        const project = findProject.get(canvas.projectId);
        if (project && listCanvasRows.all(project.id).length <= 1) {
            return res.status(409).json({message: "项目至少需要保留一张画布"});
        }
        if (project && agentProjects.isAgent(project.id) && agentProjects.read(project.id, canvas.id).canvasPublished) {
            return res.status(409).json({message: "这是 Agent 工程的主画布，请保留；如需移除整个工程，请在项目列表操作"});
        }
        const state = project ? production.read(project) : null;
        if (project && state?.canvasId === canvas.id && production.isActive(project.id)) {
            return res.status(409).json({message: "此画布正在制作，请等待制作结束后再删除"});
        }
        if (modelStore.db.query("SELECT id FROM model_jobs WHERE json_extract(data,'$.projectId')=? AND json_extract(data,'$.canvasId')=? AND status NOT IN ('succeeded','failed','cancelled','detached') LIMIT 1").get(canvas.projectId, canvas.id)) {
            return res.status(409).json({
                errorCode: "CANVAS_TASKS_ACTIVE",
                message: "此画布仍有生成或结果保存任务，请先停止或明确停止跟踪后再删除"
            });
        }
        try {
            agentProjects.prepareCanvasDeletion(canvas.projectId, canvas.id);
            deleteCanvasRow.run(canvas.id);
            if (existsSync(canvas.file))
                rmSync(canvas.file, {force: true});
            // 画布删除后，只属于它的节点素材也一起清理（素材库里的文件不受影响）。
            const project = findProject.get(canvas.projectId);
            if (project)
                await removeCanvasAssets(project.directory, canvas.id);
            res.json({code: 200, data: null, message: "已删除"});
        } catch (error) {
            next(error);
        }
    }));
}
