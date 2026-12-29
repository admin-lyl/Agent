import type {Express, RequestHandler} from "express";
import {z} from "zod";
import {adapters, modelError, type ModelStore} from "./modelStore";
import {modelRequest} from "./modelText";
import {draftConnection, probeConnection} from "./modelConnections";
import {installModelSetup} from "./modelSetup";
import {h3PublicModelKey} from './h3Public';

export function installModelSettings(app: Express, store: ModelStore, tracked: <P extends Record<string, string>>(handler: RequestHandler<P>) => RequestHandler<P> = handler => handler) {
    const send = (res: any, data: unknown, message = "成功") => res.json({code: 200, data, message});
    const kind = (value: unknown) => value ? z.enum(["text", "image", "video"]).parse(value) : undefined;
    app.get("/api/settings/adapters", (_req, res) => send(res, adapters));
    app.get("/api/settings/providers", (req, res) => {
        const type = kind(req.query.taskType);
        send(res, store.providers().filter(provider => !type || !provider.models.length || provider.models.some(model => model.routes.some(route => route.taskType === type))));
    });
    app.post("/api/settings/providers", (req, res) => send(res, store.saveProvider(req.body), "已保存"));
    const draft = (body: any) => draftConnection(store, body);
    installModelSetup(app, store, tracked);
    app.post("/api/settings/providers/catalog", tracked(async (req, res, next) => {
        try {
            const model = await draft(req.body);
            if (model.route.adapterType === 'h3-public-video') {
                await probeConnection(model);
                return send(res, [{modelKey: h3PublicModelKey, displayName: 'H3 公网视频（文字生成）'}]);
            }
            if (model.route.adapterType.startsWith("comfyui")) {
                const data = await modelRequest(model, "object_info");
                const values = data.CheckpointLoaderSimple?.input?.required?.ckpt_name?.[0] || [];
                return send(res, values.map((id: string) => ({modelKey: id, displayName: id})));
            }
            if (model.route.adapterType === "local-qwen-storyboard" || model.route.adapterType === "custom-image-json") return send(res, [], "此服务支持手动添加模型");
            const data = await modelRequest(model, "models");
            send(res, (data.data || []).map((item: any) => ({modelKey: item.id, displayName: item.id})));
        } catch (error) {
            next(error);
        }
    }));
    app.post("/api/settings/providers/probe", tracked(async (req, res, next) => {
        try {
            const model = await draft(req.body);
            send(res, await probeConnection(model));
        } catch (error) {
            next(error);
        }
    }));
    app.get("/api/settings/providers/:providerId", (req, res) => send(res, store.provider(req.params.providerId)));
    app.put("/api/settings/providers/:providerId", (req, res) => {
        const body = {...req.body};
        delete body.models;
        send(res, store.saveProvider({
            ...store.provider(req.params.providerId), ...body,
            models: undefined
        }, req.params.providerId), "已保存");
    });
    app.delete("/api/settings/providers/:providerId", (req, res) => {
        store.deleteProvider(req.params.providerId);
        send(res, null, "已删除");
    });
    app.get("/api/settings/models", (req, res) => send(res, store.models(kind(req.query.taskType)).filter(model => req.query.enabled !== "true" || model.enabled && model.providerEnabled && model.routes.some(route => route.enabled && (!req.query.taskType || route.taskType === req.query.taskType)))));
    app.post("/api/settings/providers/:providerId/models", (req, res) => send(res, store.addModel(req.params.providerId, req.body), "模型已添加"));
    app.put("/api/settings/models/:modelId", (req, res) => {
        const model = store.models().find(model => model.id === req.params.modelId);
        if (!model) throw modelError("MODEL_UNAVAILABLE", "模型不存在", 404);
        send(res, store.addModel(model.providerId, {...model, ...req.body}, model.id), "模型已保存");
    });
    app.delete("/api/settings/models/:modelId", (req, res) => {
        store.deleteModel(req.params.modelId);
        send(res, null, "模型已删除");
    });
    app.get("/api/settings/model-defaults", (_req, res) => send(res, store.defaults()));
    app.put("/api/settings/model-defaults", (req, res) => send(res, store.saveDefaults(req.body), "默认模型已保存"));
    app.get("/api/projects/:projectId/model-defaults", (req, res) => {
        const row = store.db.query("SELECT data FROM project_model_defaults WHERE projectId=?").get(req.params.projectId) as {
            data: string
        } | null;
        send(res, row ? JSON.parse(row.data) : {});
    });
    app.put("/api/projects/:projectId/model-defaults", (req, res) => {
        if (!store.db.query("SELECT id FROM projects WHERE id=?").get(req.params.projectId)) throw modelError("PROJECT_NOT_FOUND", "项目不存在", 404);
        send(res, store.saveDefaults(req.body, req.params.projectId));
    });
}

