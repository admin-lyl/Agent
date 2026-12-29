import type {Database} from "bun:sqlite";
import express from "express";
import {readFileSync} from "node:fs";
import {Readable} from "node:stream";
import {z} from "zod";
import type {ApplicationContext} from "../infrastructure/applicationContext";
import {videoInputSchema} from "../infrastructure/applicationContext";
import {type VideoJobState} from "../modules/models/h3Client";
import {mediaJobInputSchema} from "../modules/models/modelMedia";
import {modelError} from "../modules/models/modelStore";
import {composeVideoPrompt} from "../modules/storyboard/videoPrompt";

export function installModelsRoutes(app: express.Express, database: Database, context: ApplicationContext) {
    const {
        tracked,
        modelStore,
        findCanvas,
        h3Client,
        prepareVideoInput,
        taskControls,
        modelMedia,
        generationTasks
    } = context;
    const videoResult = (state: VideoJobState) => {
        if (!state.file)
            return state;
        const query = new URLSearchParams({
            filename: state.file.filename,
            subfolder: state.file.subfolder ?? "",
            type: state.file.type ?? "output",
        });
        return {...state, url: `/api/model/output?${query}`};
    };
    app.get("/api/model/image-history", (req, res) => {
        const input = z.object({
            projectId: z.string().min(1),
            canvasId: z.string().min(1),
            nodeId: z.string().min(1)
        }).parse(req.query);
        const canvas = findCanvas.get(input.canvasId);
        if (!canvas || canvas.projectId !== input.projectId)
            throw modelError("CANVAS_NOT_FOUND", "画布不存在", 404);
        res.json({code: 200, data: modelMedia.history(input.projectId, input.canvasId, input.nodeId), message: "成功"});
    });
    app.post("/api/model/image-jobs", tracked(async (req, res, next) => {
        try {
            const input = mediaJobInputSchema.parse(req.body);
            if (input.taskType !== 'image')
                throw modelError('INVALID_TASK_TYPE', '此接口只接受图片任务');
            const canvas = findCanvas.get(input.canvasId);
            if (!canvas || canvas.projectId !== input.projectId)
                throw modelError('CANVAS_NOT_FOUND', '画布不存在', 404);
            const prior = database.query('SELECT id FROM model_jobs WHERE clientRequestId=?').get(input.clientRequestId);
            const submission = modelMedia.submit(input);
            if (prior)
                return res.status(202).json({code: 202, data: await submission, message: '已恢复任务'});
            // submit creates its durable record before the first provider await.
            const accepted = database.query('SELECT id FROM model_jobs WHERE clientRequestId=?').get(input.clientRequestId) as {
                id: string;
            } | null;
            if (!accepted)
                await submission; // Propagate preflight errors without creating a task.
            else
                void submission.catch(() => undefined);
            res.status(202).json({code: 202, data: modelMedia.get(accepted!.id), message: '图片任务已开始'});
        } catch (error) {
            next(error);
        }
    }));
    app.post('/api/model/jobs/preview', (req, res, next) => {
        try {
            res.json({
                code: 200,
                data: modelMedia.preview({
                    ...req.body,
                    prompt: req.body.taskType === 'video' ? composeVideoPrompt(req.body) : req.body.prompt
                }),
                message: '成功'
            });
        } catch (error) {
            next(error);
        }
    });
    app.post("/api/model/jobs", tracked(async (req, res, next) => {
        try {
            const canvas = findCanvas.get(String(req.body.canvasId || ""));
            if (!canvas || canvas.projectId !== req.body.projectId)
                throw modelError("CANVAS_NOT_FOUND", "画布不属于当前项目", 404);
            const document = JSON.parse(readFileSync(canvas.file, "utf8"));
            if (!document.nodes?.some((node: {
                id: string;
                type: string;
            }) => node.id === req.body.nodeId && node.type === (req.body.taskType === "image" ? "imageGeneration" : "videoGeneration")))
                throw modelError("NODE_NOT_FOUND", "请先保存生成节点，再提交任务", 409);
            const data = await modelMedia.submit({
                ...req.body,
                prompt: req.body.taskType === "video" ? composeVideoPrompt(req.body) : req.body.prompt
            });
            res.status(202).json({code: 202, data, message: "生成任务已提交"});
        } catch (error) {
            next(error);
        }
    }));
    app.get("/api/model/jobs/:jobId", tracked(async (req, res, next) => {
        try {
            res.json({code: 200, data: await modelMedia.refresh(req.params.jobId), message: "成功"});
        } catch (error) {
            next(error);
        }
    }));
    app.post("/api/model/jobs/:jobId/complete-images", (req, res) => {
        const job = modelStore.findJob(req.params.jobId);
        const canvas = job ? findCanvas.get(String(job.canvasId)) : undefined;
        if (!job || !canvas || canvas.projectId !== job.projectId)
            throw modelError("CANVAS_NOT_FOUND", "任务所属画布不存在", 404);
        res.status(202).json({
            code: 202,
            data: modelMedia.completeImages(req.params.jobId),
            message: "已开始补齐剩余图片"
        });
    });
    app.get("/api/generation-tasks", (_req, res) => {
        res.setHeader("Cache-Control", "no-store");
        res.json({code: 200, data: generationTasks.snapshot(), message: "成功"});
    });
    app.post('/api/generation-tasks/:id/control', tracked(async (req, res, next) => {
        try {
            const input = z.object({
                action: z.enum(['stop', 'continue', 'retry', 'close', 'detach', 'detach-close']),
                expectedUpdatedAt: z.number().int().nonnegative().optional()
            }).parse(req.body);
            const data = await taskControls!.act(req.params.id, input.action, input.expectedUpdatedAt);
            res.status(202).json({code: 202, data, message: '任务已更新'});
        } catch (error) {
            next(error);
        }
    }));
    app.get('/api/canvases/:id/task-controls', (req, res) => {
        const canvas = findCanvas.get(req.params.id);
        if (!canvas)
            throw modelError('CANVAS_NOT_FOUND', '画布不存在', 404);
        res.json({code: 200, data: taskControls!.controlledJobs(canvas.projectId, canvas.id), message: '成功'});
    });
    app.post("/api/model/jobs/:jobId/cancel", tracked(async (req, res, next) => {
        try {
            res.json({code: 200, data: await modelMedia.cancel(req.params.jobId), message: "任务状态已更新"});
        } catch (error) {
            next(error);
        }
    }));
    app.post("/api/model/video", tracked(async (req, res, next) => {
        try {
            const parsed = videoInputSchema.parse(req.body);
            const input = await prepareVideoInput(parsed);
            const result = await h3Client().submitVideo(input);
            res.status(202).json({code: 202, data: {...result, status: "pending"}, message: "任务已提交"});
        } catch (error) {
            next(error);
        }
    }));
    app.get("/api/model/video/status/:promptId", tracked(async (req, res, next) => {
        try {
            const promptId = z.string().trim().min(1).max(128).parse(req.params.promptId);
            const state = await h3Client().videoStatus(promptId);
            res.json({code: 200, data: videoResult(state), message: "成功"});
        } catch (error) {
            next(error);
        }
    }));
    app.post("/api/model/video/recover", tracked(async (req, res, next) => {
        try {
            const parsed = videoInputSchema.parse(req.body);
            const input = await prepareVideoInput(parsed);
            const state = await h3Client().recoverVideo(input);
            if (!state)
                return res.status(404).json({code: 404, data: null, message: "没有找到匹配的 H3 任务"});
            res.json({code: 200, data: videoResult(state), message: "已找回任务"});
        } catch (error) {
            next(error);
        }
    }));
    app.get("/api/model/output", tracked(async (req, res, next) => {
        try {
            const file = z.object({
                filename: z.string().min(1),
                subfolder: z.string().optional(),
                type: z.string().optional()
            }).parse(req.query);
            const output = await h3Client().output(file, req.headers.range);
            res.status(output.status);
            for (const header of ["content-type", "content-length", "accept-ranges", "content-range"]) {
                const value = output.headers.get(header);
                if (value)
                    res.setHeader(header, value);
            }
            const stream = Readable.fromWeb(output.body as never);
            stream.on("error", (error) => {
                if (res.headersSent)
                    res.destroy(error);
                else
                    next(error);
            });
            res.on("close", () => stream.destroy());
            stream.pipe(res);
        } catch (error) {
            next(error);
        }
    }));
    app.post('/api/agent/chat', (_req, res) => res.status(410).json({
        errorCode: 'ASSISTANT_UNIFIED',
        message: '单镜助手已并入创作助手，请使用项目助手的消息与提案接口。'
    }));
    app.get("/api/model/health", tracked(async (_req, res, next) => {
        try {
            res.json({code: 200, data: await h3Client().health(), message: "成功"});
        } catch (error) {
            next(error);
        }
    }));
}
