import type { Database } from "bun:sqlite";
import express from "express";
import { accessSync, constants } from "node:fs";
import { basename, resolve } from "node:path";
import { z } from "zod";
import type { ApplicationContext } from "../infrastructure/applicationContext";
import { normalizedProjectDirectory } from "../infrastructure/applicationContext";
import { installDirectoryPicker } from "../infrastructure/directoryPicker";
import { directoryExists, listDirectory, makeDirectory, setSetting } from "../modules/project/workspace";
export function installWorkspaceRoutes(app: express.Express, database: Database, context: ApplicationContext) {
    const { workspaceRoot } = context;
    installDirectoryPicker(app, { defaultPath: workspaceRoot });
    app.get("/api/workspace", (_req, res) => {
        const root = workspaceRoot();
        res.json({ code: 200, data: { root, name: basename(root), exists: directoryExists(root) }, message: "成功" });
    });
    app.put("/api/workspace", (req, res) => {
        const { root } = z.object({ root: z.string().trim() }).parse(req.body);
        if (!root) {
            setSetting(database, "workspaceRoot", "");
            return res.json({ code: 200, data: { root: "", name: "", exists: false }, message: "已关闭工作目录" });
        }
        if (!/^[a-zA-Z]:[\\/]|^\//.test(root)) {
            return res.status(400).json({ code: 400, data: null, message: "请填写绝对路径，例如 D:\\H3Projects" });
        }
        const absoluteRoot = normalizedProjectDirectory(resolve(root));
        if (!directoryExists(absoluteRoot))
            return res.status(404).json({ code: 404, data: null, message: "保存位置不存在，请先选择一个已有文件夹" });
        try {
            accessSync(absoluteRoot, constants.R_OK | constants.W_OK);
        }
        catch {
            return res.status(403).json({ code: 403, data: null, message: "无法读写此保存位置，请检查文件夹权限" });
        }
        setSetting(database, "workspaceRoot", absoluteRoot);
        res.json({ code: 200, data: { root: absoluteRoot, name: basename(absoluteRoot), exists: true }, message: "工作目录已更新" });
    });
    app.get("/api/workspace/list", (req, res, next) => {
        try {
            const path = typeof req.query.path === "string" && req.query.path ? req.query.path : workspaceRoot();
            res.json({ code: 200, data: listDirectory(path), message: "成功" });
        }
        catch (error) {
            next(error);
        }
    });
    app.post("/api/workspace/mkdir", (req, res, next) => {
        try {
            const { parent, name } = z
                .object({ parent: z.string().trim().min(1), name: z.string().trim().min(1).max(120) })
                .parse(req.body);
            const target = makeDirectory(parent, name);
            res.status(201).json({ code: 201, data: { path: target, name: basename(target) }, message: "已创建文件夹" });
        }
        catch (error) {
            next(error);
        }
    });
}
