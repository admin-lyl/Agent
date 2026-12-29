import type {Database} from "bun:sqlite";
import express from "express";
import {randomUUID} from "node:crypto";
import {writeFileSync} from "node:fs";
import {basename, extname, join} from "node:path";
import {z} from "zod";
import type {ApplicationContext} from "../infrastructure/applicationContext";
import {AUDIO_TYPES, IMAGE_TYPES, VIDEO_TYPES} from "../infrastructure/applicationContext";
import {
    createAssetDirectory,
    listAssetTree,
    moveAsset,
    readAssetFile,
    removeAsset,
    writeAssetFile,
} from "../modules/assets/assets";

export function installAssetsRoutes(app: express.Express, database: Database, context: ApplicationContext) {
    const {options, tracked, uploadsDirectory} = context;
    app.post("/api/uploads", express.raw({type: () => true, limit: "512mb"}), (req, res) => {
        const body = req.body as Buffer | undefined;
        if (!body?.length)
            return res.status(400).json({code: 400, data: null, message: "上传内容为空"});
        const requestedName = String(req.query.name ?? "file");
        const extension = extname(requestedName).toLowerCase();
        const kind = IMAGE_TYPES.has(extension) ? "image" : VIDEO_TYPES.has(extension) ? "video" : AUDIO_TYPES.has(extension) ? "audio" : "file";
        if (kind === "file")
            return res.status(415).json({code: 415, data: null, message: "仅支持图片、视频或音频文件"});
        const fileName = `${randomUUID()}${extension}`;
        writeFileSync(join(uploadsDirectory, fileName), body);
        res.status(201).json({
            code: 201,
            data: {
                url: `/uploads/${fileName}`,
                name: requestedName,
                kind,
                size: body.length,
                type: String(req.headers["content-type"] ?? "")
            },
            message: "已上传",
        });
    });
    const assetQuery = z.object({path: z.string().trim().min(1).max(1024)});
    app.get("/api/assets/list", tracked(async (_req, res, next) => {
        try {
            res.set("Cache-Control", "no-store");
            res.json({code: 200, data: await listAssetTree(options.dataDirectory), message: "成功"});
        } catch (error) {
            next(error);
        }
    }));
    app.get("/api/assets/read", tracked(async (req, res, next) => {
        try {
            const path = typeof req.query.path === "string" ? req.query.path : "";
            const file = await readAssetFile(options.dataDirectory, path);
            res.set({"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"});
            if (req.query.download === "true")
                res.attachment(basename(file.absolute));
            res.sendFile(file.absolute, {dotfiles: "allow"}, (error) => {
                if (error && !res.headersSent)
                    next(error);
            });
        } catch (error) {
            next(error);
        }
    }));
    app.put("/api/assets/save", express.raw({type: () => true, limit: "100mb"}), tracked(async (req, res, next) => {
        try {
            const path = typeof req.query.path === "string" ? req.query.path : "";
            const body = req.body as Buffer | undefined;
            if (!Buffer.isBuffer(body) || !body.length) {
                return res.status(400).json({code: 400, data: null, message: "素材内容为空"});
            }
            // 与 Toonflow 一致：不覆盖已有素材；带 revision 时才按乐观锁覆盖。
            const revision = typeof req.query.revision === "string" ? req.query.revision : undefined;
            const saved = await writeAssetFile(options.dataDirectory, path, body, {revision});
            res.status(201).json({code: 201, data: saved, message: "已保存到素材库"});
        } catch (error) {
            next(error);
        }
    }));
    app.post("/api/assets/mkdir", tracked(async (req, res, next) => {
        try {
            const {path} = assetQuery.parse(req.body);
            res
                .status(201)
                .json({
                    code: 201,
                    data: await createAssetDirectory(options.dataDirectory, path),
                    message: "已创建文件夹"
                });
        } catch (error) {
            next(error);
        }
    }));
    app.post("/api/assets/rename", tracked(async (req, res, next) => {
        try {
            const {path, target} = z
                .object({path: z.string().trim().min(1).max(1024), target: z.string().trim().min(1).max(1024)})
                .parse(req.body);
            res.json({code: 200, data: await moveAsset(options.dataDirectory, path, target), message: "已保存"});
        } catch (error) {
            next(error);
        }
    }));
    app.delete("/api/assets/remove", tracked(async (req, res, next) => {
        try {
            const {path} = assetQuery.parse(req.body);
            await removeAsset(options.dataDirectory, path);
            res.json({code: 200, data: null, message: "已删除"});
        } catch (error) {
            next(error);
        }
    }));
}
