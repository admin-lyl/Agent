import type { Database } from "bun:sqlite";
import express from "express";
import { z } from "zod";
import type { ApplicationContext } from "../infrastructure/applicationContext";
import { modelError } from "../modules/models/modelStore";
export function installReviewsRoutes(app: express.Express, database: Database, context: ApplicationContext) {
    const { findProject, findCanvas, videoFrames, videoReworks, videoReviews } = context;
    app.post("/api/projects/:id/video-frames", (req, res) => {
        const input = z.object({ sourceUrl: z.string().min(1).max(4096), retry: z.boolean().default(false) }).parse(req.body);
        res.json({ code: 200, data: videoFrames.ensure(req.params.id, input.sourceUrl, input.retry), message: "成功" });
    });
    app.get("/api/projects/:id/video-frames/:frameId", (req, res) => {
        const result = videoFrames.get(req.params.id, req.params.frameId);
        if (!result || !findProject.get(req.params.id))
            throw modelError("FRAMES_NOT_FOUND", "抽帧任务不存在", 404);
        res.json({ code: 200, data: result, message: "成功" });
    });
    app.get("/api/projects/:id/video-frames/:frameId/review", (req, res) => {
        res.json({ code: 200, data: videoReviews.get(req.params.id, req.params.frameId), message: "成功" });
    });
    app.put("/api/projects/:id/video-frames/:frameId/review", (req, res) => {
        res.json({ code: 200, data: videoReviews.save(req.params.id, req.params.frameId, req.body), message: "已保存" });
    });
    const reworkContextSchema = z.object({ canvasId: z.string().min(1).max(128), nodeId: z.string().min(1).max(128), expectedRevision: z.number().int().min(0) });
    app.post("/api/projects/:id/video-frames/:frameId/rework-preview", (req, res) => {
        const input = reworkContextSchema.parse(req.body);
        res.json({ code: 200, data: videoReworks!.preview(req.params.id, req.params.frameId, input), message: "请确认重做内容" });
    });
    app.post("/api/projects/:id/video-frames/:frameId/reworks", (req, res) => {
        const input = reworkContextSchema.extend({ id: z.string().uuid(), fingerprint: z.string().regex(/^[a-f0-9]{64}$/) }).parse(req.body);
        res.status(202).json({ code: 202, data: videoReworks!.submit(req.params.id, req.params.frameId, input), message: "重做任务已记录" });
    });
    app.get("/api/projects/:id/video-frames/:frameId/reworks", (req, res) => {
        videoReviews.get(req.params.id, req.params.frameId);
        const input = z.object({ canvasId: z.string().min(1), nodeId: z.string().min(1) }).parse(req.query);
        res.json({ code: 200, data: videoReworks!.list(req.params.id, input.canvasId, req.params.frameId, input.nodeId), message: "成功" });
    });
    app.get("/api/canvases/:id/video-reworks", (req, res) => {
        const canvas = findCanvas.get(req.params.id);
        if (!canvas)
            throw modelError("CANVAS_NOT_FOUND", "画布不存在", 404);
        res.json({ code: 200, data: videoReworks!.list(canvas.projectId, canvas.id), message: "成功" });
    });
}
