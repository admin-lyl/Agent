import type {Database} from "bun:sqlite";
import express from "express";
import {z} from "zod";
import type {ApplicationContext} from "../infrastructure/applicationContext";
import {installLocalModelRoutes} from "../modules/localModels/routes";
import {createH3Client} from "../modules/models/h3Client";
import {installModelSettings} from "../modules/models/modelSettings";
import {getSetting} from "../modules/project/workspace";

export function installSettingsRoutes(app: express.Express, database: Database, context: ApplicationContext) {
    const {tracked, modelStore, uploadsDirectory, defaultH3BaseUrl, h3BaseUrl, localModels} = context;
    installModelSettings(app, modelStore, tracked);
    installLocalModelRoutes(app, localModels, tracked);
    app.use("/uploads", express.static(uploadsDirectory, {maxAge: "7d", immutable: true, fallthrough: false}));
    app.get("/api/settings/model", (_req, res) => {
        res.json({
            code: 200,
            data: {
                baseUrl: h3BaseUrl(),
                defaultBaseUrl: defaultH3BaseUrl(),
                configured: Boolean(getSetting(database, "h3BaseUrl"))
            },
            message: "成功",
        });
    });
    app.put("/api/settings/model", (req, res) => {
        const {baseUrl} = z.object({
            baseUrl: z.string().trim().max(2048).refine((value) => {
                if (!value)
                    return true;
                try {
                    const url = new URL(value);
                    return (url.protocol === "http:" || url.protocol === "https:") && !!url.hostname;
                } catch {
                    return false;
                }
            }, "请输入有效的 HTTP 或 HTTPS 服务地址"),
        }).parse(req.body);
        const normalized = baseUrl.replace(/\/+$/, "");
        const existing = modelStore.providers().find(provider => provider.id === "local-h3-provider");
        modelStore.saveProvider({
            name: "本地 H3 / ComfyUI",
            providerType: "comfyui",
            location: "local",
            authType: "none", ...existing,
            models: undefined,
            baseUrl: normalized || defaultH3BaseUrl()
        }, "local-h3-provider");
        res.json({
            code: 200,
            data: {baseUrl: normalized || defaultH3BaseUrl(), configured: Boolean(normalized)},
            message: "已保存"
        });
    });
    app.post("/api/settings/model/test", tracked(async (req, res, next) => {
        try {
            const {baseUrl} = z.object({
                baseUrl: z.string().trim().min(1).max(2048).refine((value) => {
                    try {
                        const url = new URL(value);
                        return (url.protocol === "http:" || url.protocol === "https:") && !!url.hostname;
                    } catch {
                        return false;
                    }
                }, "请输入有效的 HTTP 或 HTTPS 服务地址")
            }).parse(req.body);
            res.json({
                code: 200,
                data: await createH3Client({baseUrl: baseUrl.replace(/\/+$/, "")}).health(),
                message: "测试完成"
            });
        } catch (error) {
            next(error);
        }
    }));
}
