import type { Database } from "bun:sqlite";
import express from "express";
import { basename } from "node:path";
import { z } from "zod";
import type { ApplicationContext } from "../infrastructure/applicationContext";
import { readProjectAsset, writeProjectAsset } from "../modules/project/projectAssets";
import { installProjectFiles } from '../modules/project/projectFiles';
import { directoryExists } from "../modules/project/workspace";
export function installProjectAssetsRoutes(app: express.Express, database: Database, context: ApplicationContext) {
    const { tracked, findProject, requireProject } = context;
    installProjectFiles(app, database, id => findProject.get(id), tracked);
    app.get("/api/projects/:id/assets", tracked(async (req, res, next) => {
        try {
            const project = requireProject(req.params.id);
            if (!project)
                return res.status(404).json({ code: 404, data: null, message: "项目不存在" });
            const path = typeof req.query.path === "string" ? req.query.path : "";
            const file = await readProjectAsset(project.directory, path);
            res.set({ "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
            if (req.query.download === "true")
                res.attachment(basename(file.absolute));
            res.sendFile(file.absolute, { dotfiles: "allow" }, (error) => {
                if (error && !res.headersSent)
                    next(error);
            });
        }
        catch (error) {
            next(error);
        }
    }));
    app.put("/api/projects/:id/assets", express.raw({ type: () => true, limit: "100mb" }), tracked(async (req, res, next) => {
        try {
            const project = requireProject(req.params.id);
            if (!project)
                return res.status(404).json({ code: 404, data: null, message: "项目不存在" });
            if (!directoryExists(project.directory)) {
                return res.status(404).json({ code: 404, data: null, message: "项目文件夹不存在" });
            }
            const { canvas, node, name } = z
                .object({
                canvas: z.string().trim().min(1).max(64),
                node: z.string().trim().min(1).max(64),
                name: z.string().trim().max(255).optional(),
            })
                .parse(req.query);
            const body = req.body as Buffer | undefined;
            if (!Buffer.isBuffer(body) || !body.length) {
                return res.status(400).json({ code: 400, data: null, message: "素材内容为空" });
            }
            const relativePath = await writeProjectAsset(project.directory, canvas, node, name ?? "asset", body);
            res.status(201).json({
                code: 201,
                data: {
                    path: relativePath,
                    url: `/api/projects/${encodeURIComponent(project.id)}/assets?path=${encodeURIComponent(relativePath)}`,
                },
                message: "已复制到项目",
            });
        }
        catch (error) {
            next(error);
        }
    }));
}
