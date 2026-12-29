import type {Express, RequestHandler} from "express";
import {z} from "zod";
import type {createLocalModelManager} from "./manager";

export function installLocalModelRoutes(app: Express, manager: ReturnType<typeof createLocalModelManager>, tracked: <P extends Record<string, string>>(handler: RequestHandler<P>) => RequestHandler<P>) {
    // The desktop additionally requires its per-launch session cookie. In web
    // development these machine-management routes are still loopback + same-origin.
    app.use("/api/local-models", (req, res, next) => {
        const local = ["127.0.0.1", "::1", "::ffff:127.0.0.1"];
        const host = req.hostname.replace(/^\[|\]$/g, "");
        const origin = req.get("origin");
        if (!local.includes(req.socket.remoteAddress || "") || !["127.0.0.1", "localhost", "::1"].includes(host)
            || req.get("sec-fetch-site") === "cross-site" || origin && origin !== `${req.protocol}://${req.get("host")}`) {
            res.status(403).json({
                code: 403,
                errorCode: "LOCAL_MODEL_ACCESS_DENIED",
                message: "本地模型管理仅允许从本机应用访问"
            });
            return;
        }
        res.setHeader("Cache-Control", "no-store");
        next();
    });
    const directory = z.object({directory: z.string().trim().min(1).max(2048).optional()}).strict();
    const send = (res: any, data: unknown, status = 200) => res.status(status).json({
        code: status,
        data,
        message: "成功"
    });
    app.get("/api/local-models", (_req, res) => send(res, manager.catalog()));
    app.post("/api/local-models/check", tracked(async (req, res, next) => {
        try {
            send(res, await manager.check(directory.parse(req.body).directory));
        } catch (error) {
            next(error);
        }
    }));
    app.post("/api/local-models/:id/install", tracked(async (req, res, next) => {
        try {
            send(res, await manager.install(req.params.id, directory.parse(req.body).directory), 202);
        } catch (error) {
            next(error);
        }
    }));
    for (const action of ["pause", "start", "stop", "setDefault"] as const) {
        app.post(`/api/local-models/:id/${action}`, tracked(async (req, res, next) => {
            try {
                z.object({}).strict().parse(req.body);
                send(res, await manager[action](req.params.id), action === "start" ? 202 : 200);
            } catch (error) {
                next(error);
            }
        }));
    }
    app.get("/api/local-models/:id/logs", (req, res, next) => {
        try {
            send(res, manager.logs(req.params.id));
        } catch (error) {
            next(error);
        }
    });
}
