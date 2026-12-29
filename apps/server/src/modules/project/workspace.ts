import type {Database} from "bun:sqlite";
import {existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync} from "node:fs";
import {basename, dirname, isAbsolute, join, parse, resolve} from "node:path";

export const emptyCanvas = () => ({
    toonflowCanvas: true as const,
    version: 2,
    nodes: [] as unknown[],
    edges: [] as unknown[],
    viewport: {x: 0, y: 0, zoom: 1},
    meta: {} as Record<string, unknown>,
});

/** 去掉 Windows 不允许的字符，生成可以当文件夹名的项目名。 */
export function sanitizeFolderName(name: string) {
    const cleaned = name
        .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "-")
        .replace(/\s+/g, " ")
        .trim()
        .replace(/[. ]+$/, "")
        .slice(0, 80);
    return cleaned || "未命名项目";
}

export function getSetting(database: Database, key: string): string | undefined {
    const row = database.query("SELECT value FROM settings WHERE key = ?").get(key) as { value: string } | null;
    return row?.value;
}

export function setSetting(database: Database, key: string, value: string) {
    database
        .query("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
        .run(key, value);
}

/** Only an explicitly selected workspace is active; an empty value stays empty. */
export function getWorkspaceRoot(database: Database) {
    const configured = getSetting(database, "workspaceRoot");
    return configured && isAbsolute(configured) ? resolve(configured) : "";
}

export function directoryExists(path: string) {
    try {
        return statSync(path).isDirectory();
    } catch {
        return false;
    }
}

/** 在根目录下生成不冲突的项目文件夹。 */
export function uniqueProjectDirectory(root: string, name: string) {
    const base = sanitizeFolderName(name);
    let candidate = join(root, base);
    for (let index = 2; existsSync(candidate); index++) candidate = join(root, `${base}-${index}`);
    return candidate;
}

export type ProjectMeta = { id: string; name: string; createdAt: number };

export function readProjectMeta(directory: string): ProjectMeta | null {
    const file = join(directory, "project.json");
    if (!existsSync(file)) return null;
    try {
        const parsed = JSON.parse(readFileSync(file, "utf8")) as Partial<ProjectMeta>;
        if (typeof parsed.id !== "string" || typeof parsed.name !== "string") return null;
        return {id: parsed.id, name: parsed.name, createdAt: Number(parsed.createdAt) || 0};
    } catch {
        return null;
    }
}

export function writeProjectMeta(directory: string, meta: ProjectMeta) {
    writeFileSync(join(directory, "project.json"), JSON.stringify(meta, null, 2), "utf8");
}

/** 列出目录内容；空路径在 Windows 上返回可用盘符，在其它平台返回根目录。 */
export function listDirectory(path: string) {
    const target = path.trim();
    if (!target) {
        if (process.platform === "win32") {
            const entries = [];
            for (let code = 65; code <= 90; code++) {
                const drive = `${String.fromCharCode(code)}:\\`;
                if (existsSync(drive)) entries.push({name: drive, path: drive, type: "directory" as const});
            }
            return {path: "", absolutePath: "", parent: null, entries};
        }
        return listDirectory("/");
    }
    const absolutePath = resolve(target);
    if (!directoryExists(absolutePath)) throw Object.assign(new Error("目录不存在"), {status: 404});
    const entries = readdirSync(absolutePath, {withFileTypes: true})
        .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
        .map((entry) => ({name: entry.name, path: join(absolutePath, entry.name), type: "directory" as const}))
        .sort((left, right) => left.name.localeCompare(right.name, "zh-CN", {numeric: true}));
    const root = parse(absolutePath).root;
    return {
        path: absolutePath,
        absolutePath,
        parent: absolutePath === root ? null : dirname(absolutePath),
        entries,
    };
}

export function makeDirectory(parent: string, name: string) {
    const folder = sanitizeFolderName(name);
    const target = join(resolve(parent), folder);
    if (existsSync(target)) throw Object.assign(new Error("同名文件夹已存在"), {status: 409});
    mkdirSync(target, {recursive: false});
    return target;
}

export function canvasFilePath(projectDirectory: string, canvasId: string) {
    return join(projectDirectory, "canvases", `${canvasId}.json`);
}

export function writeCanvasFile(projectDirectory: string, canvasId: string, document: unknown) {
    const folder = join(projectDirectory, "canvases");
    mkdirSync(folder, {recursive: true});
    const file = canvasFilePath(projectDirectory, canvasId);
    writeCanvasDocument(file, document);
    return file;
}

/** 直接写入指定画布文件，用于兼容项目根目录下的旧画布文件。 */
export function writeCanvasDocument(file: string, document: unknown) {
    mkdirSync(dirname(file), {recursive: true});
    writeFileSync(file, JSON.stringify(document, null, 2), "utf8");
    return file;
}

export function projectDisplayName(directory: string) {
    return readProjectMeta(directory)?.name ?? basename(directory);
}
