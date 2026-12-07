import express from "express";
import type { Database } from "bun:sqlite";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join, resolve } from "node:path";
import { z } from "zod";
import {
  createAssetDirectory,
  listAssetTree,
  moveAsset,
  readAssetFile,
  removeAsset,
  writeAssetFile,
} from "./assets";
import { readProjectAsset, removeCanvasAssets, writeProjectAsset } from "./projectAssets";
import { createH3Client } from "./h3Client";
import {
  canvasFilePath,
  directoryExists,
  emptyCanvas,
  getWorkspaceRoot,
  listDirectory,
  makeDirectory,
  readProjectMeta,
  sanitizeFolderName,
  setSetting,
  uniqueProjectDirectory,
  writeCanvasFile,
  writeCanvasDocument,
  writeProjectMeta,
} from "./workspace";

const nodeSchema = z
  .object({
    id: z.string().min(1),
    type: z.string().min(1),
    position: z.object({ x: z.number(), y: z.number() }),
    data: z.record(z.string(), z.unknown()),
    style: z.union([z.string(), z.record(z.string(), z.unknown())]).optional(),
    parentNode: z.string().optional(),
    extent: z.unknown().optional(),
    selected: z.boolean().optional(),
    width: z.number().optional(),
    height: z.number().optional(),
  })
  .passthrough();

const edgeSchema = z
  .object({
    id: z.string().min(1),
    source: z.string().min(1),
    target: z.string().min(1),
    sourceHandle: z.string().nullable().optional(),
    targetHandle: z.string().nullable().optional(),
    type: z.string().optional(),
    animated: z.boolean().optional(),
    label: z.string().optional(),
  })
  .passthrough();

const canvasSchema = z.object({
  toonflowCanvas: z.literal(true).optional(),
  version: z.number().optional(),
  nodes: z.array(nodeSchema),
  edges: z.array(edgeSchema),
  viewport: z.object({ x: z.number(), y: z.number(), zoom: z.number().positive() }),
  meta: z.record(z.string(), z.unknown()).optional(),
});

const IMAGE_TYPES = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif", ".avif", ".bmp"]);
const VIDEO_TYPES = new Set([".mp4", ".webm", ".mov", ".m4v", ".mkv"]);
const AUDIO_TYPES = new Set([".mp3", ".wav", ".ogg", ".m4a", ".aac", ".flac"]);

type ProjectRow = { id: string; name: string; directory: string; createdAt: number; updatedAt: number };
type CanvasRow = {
  id: string;
  projectId: string;
  name: string;
  file: string;
  createdAt: number;
  updatedAt: number;
};

export function createApp(database: Database, options: { dataDirectory: string }) {
  const app = express();
  const uploadsDirectory = resolve(options.dataDirectory, "uploads");
  mkdirSync(uploadsDirectory, { recursive: true });

  const listProjects = database.query<ProjectRow, []>("SELECT * FROM projects ORDER BY updatedAt DESC");
  const findProject = database.query<ProjectRow, [string]>("SELECT * FROM projects WHERE id = ?");
  const findProjectByDirectory = database.query<ProjectRow, [string]>("SELECT * FROM projects WHERE directory = ?");
  const insertProject = database.query(
    "INSERT INTO projects (id, name, directory, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?)",
  );
  const renameProject = database.query("UPDATE projects SET name = ?, updatedAt = ? WHERE id = ?");
  const touchProject = database.query("UPDATE projects SET updatedAt = ? WHERE id = ?");
  const deleteProjectRow = database.query("DELETE FROM projects WHERE id = ?");

  const listCanvasRows = database.query<CanvasRow, [string]>(
    "SELECT * FROM canvases WHERE projectId = ? ORDER BY createdAt ASC",
  );
  const findCanvas = database.query<CanvasRow, [string]>("SELECT * FROM canvases WHERE id = ?");
  const insertCanvas = database.query(
    "INSERT INTO canvases (id, projectId, name, file, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?)",
  );
  const renameCanvas = database.query("UPDATE canvases SET name = ?, updatedAt = ? WHERE id = ?");
  const touchCanvas = database.query("UPDATE canvases SET updatedAt = ? WHERE id = ?");
  const deleteCanvasRow = database.query("DELETE FROM canvases WHERE id = ?");
  const deleteProjectCanvases = database.query("DELETE FROM canvases WHERE projectId = ?");

  const workspaceRoot = () => getWorkspaceRoot(database, options.dataDirectory);

  function createCanvasRecord(project: ProjectRow, name: string): CanvasRow {
    const id = randomUUID();
    const now = Date.now();
    const file = writeCanvasFile(project.directory, id, emptyCanvas());
    insertCanvas.run(id, project.id, name, file, now, now);
    touchProject.run(now, project.id);
    return { id, projectId: project.id, name, file, createdAt: now, updatedAt: now };
  }

  /** 把工作目录里已存在的项目文件夹补录进项目表，避免手动拷入的目录不可见。 */
  function scanWorkspaceProjects() {
    const root = workspaceRoot();
    if (!directoryExists(root)) return;
    for (const entry of listDirectory(root).entries) {
      const meta = readProjectMeta(entry.path);
      if (!meta) continue;
      if (findProjectByDirectory.get(entry.path)) continue;
      const projectId = findProject.get(meta.id) ? randomUUID() : meta.id;
      if (projectId !== meta.id) writeProjectMeta(entry.path, { ...meta, id: projectId });
      insertProject.run(projectId, meta.name, entry.path, meta.createdAt || Date.now(), Date.now());
      importProjectCanvases(findProject.get(projectId) as ProjectRow);
    }
  }

  /**
   * 把项目文件夹里已有的画布 JSON 导入索引：既认 canvases/*.json，
   * 也认 Toonflow 项目根目录下的「画布1.json」这类文件。
   */
  function importProjectCanvases(project: ProjectRow) {
    const existing = listCanvasRows.all(project.id);
    const knownFiles = new Set(existing.map((canvas) => resolve(canvas.file).toLowerCase()));
    const knownIds = new Set(existing.map((canvas) => canvas.id));
    const candidates: string[] = [];
    const canvasDirectory = join(project.directory, "canvases");
    if (directoryExists(canvasDirectory)) {
      for (const entry of readdirSync(canvasDirectory)) {
        if (entry.toLowerCase().endsWith(".json")) candidates.push(join(canvasDirectory, entry));
      }
    }
    if (directoryExists(project.directory)) {
      for (const entry of readdirSync(project.directory)) {
        if (entry.toLowerCase().endsWith(".json") && entry !== "project.json") candidates.push(join(project.directory, entry));
      }
    }
    let imported = 0;
    for (const file of candidates) {
      if (knownFiles.has(resolve(file).toLowerCase())) continue;
      let document: { toonflowCanvas?: boolean; nodes?: unknown[]; meta?: { name?: unknown } };
      try {
        document = JSON.parse(readFileSync(file, "utf8"));
      } catch {
        continue;
      }
      if (document?.toonflowCanvas !== true || !Array.isArray(document.nodes)) continue;
      const base = basename(file, extname(file));
      const id = knownIds.has(base) || findCanvas.get(base) ? randomUUID() : base;
      const name = typeof document.meta?.name === "string" && document.meta.name.trim() ? document.meta.name.trim() : base;
      const now = Date.now();
      insertCanvas.run(id, project.id, name, file, now, now);
      knownIds.add(id);
      knownFiles.add(resolve(file).toLowerCase());
      imported++;
    }
    if (imported) touchProject.run(Date.now(), project.id);
    return imported;
  }

  function projectPayload(project: ProjectRow) {
    const canvases = listCanvasRows.all(project.id);
    return {
      ...project,
      exists: directoryExists(project.directory),
      canvasCount: canvases.length,
      canvases: canvases.map((canvas) => ({ id: canvas.id, name: canvas.name, updatedAt: canvas.updatedAt })),
    };
  }

  function requireProject(id: string) {
    return findProject.get(id) ?? null;
  }

  app.use(express.json({ limit: "64mb" }));
  app.use("/uploads", express.static(uploadsDirectory, { maxAge: "7d", immutable: true, fallthrough: false }));

  // ---------- 工作目录 ----------
  app.get("/api/workspace", (_req, res) => {
    const root = workspaceRoot();
    res.json({ code: 200, data: { root, name: basename(root), exists: directoryExists(root) }, message: "成功" });
  });

  app.put("/api/workspace", (req, res) => {
    const { root } = z.object({ root: z.string().trim().min(1) }).parse(req.body);
    if (!/^[a-zA-Z]:[\\/]|^\//.test(root)) {
      return res.status(400).json({ code: 400, data: null, message: "请填写绝对路径，例如 D:\\H3Projects" });
    }
    const absoluteRoot = resolve(root);
    mkdirSync(absoluteRoot, { recursive: true });
    setSetting(database, "workspaceRoot", absoluteRoot);
    res.json({ code: 200, data: { root: absoluteRoot, name: basename(absoluteRoot) }, message: "工作目录已更新" });
  });

  app.get("/api/workspace/list", (req, res, next) => {
    try {
      const path = typeof req.query.path === "string" && req.query.path ? req.query.path : workspaceRoot();
      res.json({ code: 200, data: listDirectory(path), message: "成功" });
    } catch (error) {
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
    } catch (error) {
      next(error);
    }
  });

  // ---------- 项目 ----------
  app.get("/api/projects", (_req, res) => {
    scanWorkspaceProjects();
    res.json({
      code: 200,
      data: listProjects.all().map((project) => {
        const canvases = listCanvasRows.all(project.id);
        return {
          ...project,
          exists: directoryExists(project.directory),
          canvasCount: canvases.length,
        };
      }),
      message: "成功",
    });
  });

  app.post("/api/projects", (req, res) => {
    const { name, directory } = z
      .object({ name: z.string().trim().min(1).max(120), directory: z.string().trim().optional() })
      .parse(req.body);
    const root = workspaceRoot();
    const target = directory ? resolve(directory) : uniqueProjectDirectory(root, name);
    if (existsSync(target)) {
      return res.status(409).json({ code: 409, data: null, message: "目标文件夹已存在，请换一个项目名" });
    }
    mkdirSync(target, { recursive: true });
    const now = Date.now();
    const meta = { id: randomUUID(), name, createdAt: now };
    writeProjectMeta(target, meta);
    insertProject.run(meta.id, name, target, now, now);
    const project = findProject.get(meta.id) as ProjectRow;
    const canvas = createCanvasRecord(project, "画布 1");
    res.status(201).json({
      code: 201,
      data: { ...projectPayload(project), firstCanvas: { id: canvas.id, name: canvas.name } },
      message: "项目已创建",
    });
  });

  app.get("/api/projects/:id", (req, res) => {
    const project = requireProject(req.params.id);
    if (!project) return res.status(404).json({ code: 404, data: null, message: "项目不存在" });
    importProjectCanvases(project);
    res.json({ code: 200, data: projectPayload(project), message: "成功" });
  });

  app.post("/api/projects/open", (req, res) => {
    const { directory } = z.object({ directory: z.string().trim().min(1) }).parse(req.body);
    const target = resolve(directory);
    if (!directoryExists(target)) {
      return res.status(404).json({ code: 404, data: null, message: "文件夹不存在，请重新选择" });
    }
    let project = findProjectByDirectory.get(target) ?? null;
    if (!project) {
      let meta = readProjectMeta(target);
      if (!meta) {
        meta = { id: randomUUID(), name: basename(target), createdAt: Date.now() };
        writeProjectMeta(target, meta);
      } else if (findProject.get(meta.id)) {
        meta = { ...meta, id: randomUUID() };
        writeProjectMeta(target, meta);
      }
      insertProject.run(meta.id, meta.name, target, meta.createdAt || Date.now(), Date.now());
      project = findProject.get(meta.id) ?? null;
    }
    if (!project) return res.status(500).json({ code: 500, data: null, message: "登记项目失败" });
    const imported = importProjectCanvases(project);
    if (!listCanvasRows.all(project.id).length) createCanvasRecord(project, "画布 1");
    res.json({ code: 200, data: { ...projectPayload(project), imported }, message: "已打开项目" });  });

  app.patch("/api/projects/:id", (req, res) => {
    const { name } = z.object({ name: z.string().trim().min(1).max(120) }).parse(req.body);
    const project = requireProject(req.params.id);
    if (!project) return res.status(404).json({ code: 404, data: null, message: "项目不存在" });
    let directory = project.directory;
    // 工作目录内的项目改名时同步改文件夹名，避免项目名和磁盘目录对不上。
    const parent = dirname(directory);
    const target = join(parent, sanitizeFolderName(name));
    if (parent === workspaceRoot() && directory !== target && !existsSync(target) && directoryExists(directory)) {
      renameSync(directory, target);
      const updateFile = database.query("UPDATE canvases SET file = ? WHERE id = ?");
      for (const canvas of listCanvasRows.all(project.id)) updateFile.run(canvasFilePath(target, canvas.id), canvas.id);
      database.query("UPDATE projects SET directory = ? WHERE id = ?").run(target, project.id);
      directory = target;
    }
    renameProject.run(name, Date.now(), project.id);
    const meta = readProjectMeta(directory);
    if (meta) writeProjectMeta(directory, { ...meta, name });
    res.json({ code: 200, data: projectPayload({ ...project, name, directory }), message: "已重命名" });
  });

  app.delete("/api/projects/:id", (req, res) => {
    const project = requireProject(req.params.id);
    if (!project) return res.status(404).json({ code: 404, data: null, message: "项目不存在" });
    const removeFiles = req.query.files === "true";
    deleteProjectCanvases.run(project.id);
    deleteProjectRow.run(project.id);
    if (removeFiles && directoryExists(project.directory)) rmSync(project.directory, { recursive: true, force: true });
    res.json({ code: 200, data: null, message: removeFiles ? "项目及文件已删除" : "项目已从列表移除" });
  });

  // ---------- 画布 ----------
  app.get("/api/projects/:id/canvases", (req, res) => {
    const project = requireProject(req.params.id);
    if (!project) return res.status(404).json({ code: 404, data: null, message: "项目不存在" });
    res.json({
      code: 200,
      data: listCanvasRows.all(project.id).map((canvas) => ({ id: canvas.id, name: canvas.name, updatedAt: canvas.updatedAt })),
      message: "成功",
    });
  });

  app.post("/api/projects/:id/canvases", (req, res) => {
    const project = requireProject(req.params.id);
    if (!project) return res.status(404).json({ code: 404, data: null, message: "项目不存在" });
    const { name } = z.object({ name: z.string().trim().min(1).max(120).optional() }).parse(req.body ?? {});
    const canvas = createCanvasRecord(project, name ?? `画布 ${listCanvasRows.all(project.id).length + 1}`);
    res.status(201).json({ code: 201, data: { id: canvas.id, name: canvas.name }, message: "已创建画布" });
  });

  app.get("/api/canvases/:id", (req, res) => {
    const canvas = findCanvas.get(req.params.id);
    if (!canvas) return res.status(404).json({ code: 404, data: null, message: "画布不存在" });
    if (!existsSync(canvas.file)) return res.status(404).json({ code: 404, data: null, message: "画布文件不存在" });
    res.json({ code: 200, data: JSON.parse(readFileSync(canvas.file, "utf8")), message: "成功" });
  });

  app.put("/api/canvases/:id", (req, res) => {
    const document = canvasSchema.parse(req.body);
    const canvas = findCanvas.get(req.params.id);
    if (!canvas) return res.status(404).json({ code: 404, data: null, message: "画布不存在" });
    writeCanvasDocument(canvas.file, document);
    const now = Date.now();
    touchCanvas.run(now, canvas.id);
    touchProject.run(now, canvas.projectId);
    res.json({ code: 200, data: { updatedAt: now }, message: "已保存" });
  });

  app.patch("/api/canvases/:id", (req, res) => {
    const { name } = z.object({ name: z.string().trim().min(1).max(120) }).parse(req.body);
    const canvas = findCanvas.get(req.params.id);
    if (!canvas) return res.status(404).json({ code: 404, data: null, message: "画布不存在" });
    renameCanvas.run(name, Date.now(), canvas.id);
    res.json({ code: 200, data: { id: canvas.id, name }, message: "已重命名" });
  });

  app.delete("/api/canvases/:id", async (req, res, next) => {
    const canvas = findCanvas.get(req.params.id);
    if (!canvas) return res.status(404).json({ code: 404, data: null, message: "画布不存在" });
    try {
      deleteCanvasRow.run(canvas.id);
      if (existsSync(canvas.file)) rmSync(canvas.file, { force: true });
      // 画布删除后，只属于它的节点素材也一起清理（素材库里的文件不受影响）。
      const project = findProject.get(canvas.projectId);
      if (project) await removeCanvasAssets(project.directory, canvas.id);
      res.json({ code: 200, data: null, message: "已删除" });
    } catch (error) {
      next(error);
    }
  });

  // ---------- 上传 ----------
  app.post("/api/uploads", express.raw({ type: () => true, limit: "512mb" }), (req, res) => {
    const body = req.body as Buffer | undefined;
    if (!body?.length) return res.status(400).json({ code: 400, data: null, message: "上传内容为空" });
    const requestedName = String(req.query.name ?? "file");
    const extension = extname(requestedName).toLowerCase();
    const kind = IMAGE_TYPES.has(extension) ? "image" : VIDEO_TYPES.has(extension) ? "video" : AUDIO_TYPES.has(extension) ? "audio" : "file";
    if (kind === "file") return res.status(415).json({ code: 415, data: null, message: "仅支持图片、视频或音频文件" });
    const fileName = `${randomUUID()}${extension}`;
    writeFileSync(join(uploadsDirectory, fileName), body);
    res.status(201).json({
      code: 201,
      data: { url: `/uploads/${fileName}`, name: requestedName, kind, size: body.length, type: String(req.headers["content-type"] ?? "") },
      message: "已上传",
    });
  });

  // ---------- 素材库 ----------
  // 全局素材库：跨项目共用的图片 / 视频 / 音频文件树，页面按路径读写。
  const assetQuery = z.object({ path: z.string().trim().min(1).max(1024) });

  app.get("/api/assets/list", async (_req, res, next) => {
    try {
      res.set("Cache-Control", "no-store");
      res.json({ code: 200, data: await listAssetTree(options.dataDirectory), message: "成功" });
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/assets/read", async (req, res, next) => {
    try {
      const path = typeof req.query.path === "string" ? req.query.path : "";
      const file = await readAssetFile(options.dataDirectory, path);
      res.set({ "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
      if (req.query.download === "true") res.attachment(basename(file.absolute));
      res.sendFile(file.absolute, { dotfiles: "allow" }, (error) => {
        if (error && !res.headersSent) next(error);
      });
    } catch (error) {
      next(error);
    }
  });

  app.put("/api/assets/save", express.raw({ type: () => true, limit: "100mb" }), async (req, res, next) => {
    try {
      const path = typeof req.query.path === "string" ? req.query.path : "";
      const body = req.body as Buffer | undefined;
      if (!Buffer.isBuffer(body) || !body.length) {
        return res.status(400).json({ code: 400, data: null, message: "素材内容为空" });
      }
      // 与 Toonflow 一致：不覆盖已有素材；带 revision 时才按乐观锁覆盖。
      const revision = typeof req.query.revision === "string" ? req.query.revision : undefined;
      const saved = await writeAssetFile(options.dataDirectory, path, body, { revision });
      res.status(201).json({ code: 201, data: saved, message: "已保存到素材库" });
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/assets/mkdir", async (req, res, next) => {
    try {
      const { path } = assetQuery.parse(req.body);
      res
        .status(201)
        .json({ code: 201, data: await createAssetDirectory(options.dataDirectory, path), message: "已创建文件夹" });
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/assets/rename", async (req, res, next) => {
    try {
      const { path, target } = z
        .object({ path: z.string().trim().min(1).max(1024), target: z.string().trim().min(1).max(1024) })
        .parse(req.body);
      res.json({ code: 200, data: await moveAsset(options.dataDirectory, path, target), message: "已保存" });
    } catch (error) {
      next(error);
    }
  });

  app.delete("/api/assets/remove", async (req, res, next) => {
    try {
      const { path } = assetQuery.parse(req.body);
      await removeAsset(options.dataDirectory, path);
      res.json({ code: 200, data: null, message: "已删除" });
    } catch (error) {
      next(error);
    }
  });

  // ---------- 项目内素材（插入画布时复制，项目文件夹自包含） ----------
  app.get("/api/projects/:id/assets", async (req, res, next) => {
    try {
      const project = requireProject(req.params.id);
      if (!project) return res.status(404).json({ code: 404, data: null, message: "项目不存在" });
      const path = typeof req.query.path === "string" ? req.query.path : "";
      const file = await readProjectAsset(project.directory, path);
      res.set({ "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
      if (req.query.download === "true") res.attachment(basename(file.absolute));
      res.sendFile(file.absolute, { dotfiles: "allow" }, (error) => {
        if (error && !res.headersSent) next(error);
      });
    } catch (error) {
      next(error);
    }
  });

  app.put("/api/projects/:id/assets", express.raw({ type: () => true, limit: "100mb" }), async (req, res, next) => {
    try {
      const project = requireProject(req.params.id);
      if (!project) return res.status(404).json({ code: 404, data: null, message: "项目不存在" });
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
    } catch (error) {
      next(error);
    }
  });

  // ---------- Agent 占位 ----------
  app.post("/api/agent/chat", (req, res) => {
    const { message, canvasId } = z
      .object({ message: z.string().trim().min(1).max(8000), canvasId: z.string().min(1).optional() })
      .parse(req.body);
    res.set({ "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
    res.write(`data: ${JSON.stringify({ type: "message", text: `已收到：${message}` })}\n\n`);
    res.write(
      `data: ${JSON.stringify({
        type: "notice",
        text: canvasId ? "规划模型尚未配置；你可以直接在画布中编辑节点。" : "请先打开一个画布。",
      })}\n\n`,
    );
    res.end("data: [DONE]\n\n");
  });

  app.get("/api/model/health", async (_req, res, next) => {
    try {
      res.json({ code: 200, data: await createH3Client().health(), message: "成功" });
    } catch (error) {
      next(error);
    }
  });

  // 生产模式下直接托管已构建的前端，SPA 路由回退到 index.html。
  const webDist = resolve(import.meta.dir, "../../web/dist");
  if (existsSync(webDist)) {
    app.use(express.static(webDist));
    app.use((req, res, next) => {
      if (req.method !== "GET" || req.path.startsWith("/api/") || req.path.startsWith("/uploads/")) return next();
      return res.sendFile(join(webDist, "index.html"));
    });
  }

  app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const status =
      (error as { status?: number })?.status
      ?? (error instanceof z.ZodError ? 400 : 500);
    res.status(status).json({
      code: status,
      data: null,
      message:
        error instanceof z.ZodError
          ? error.issues.map((issue) => issue.message).join("；")
          : error instanceof Error
            ? error.message
            : "服务器错误",
    });
  });

  return app;
}
