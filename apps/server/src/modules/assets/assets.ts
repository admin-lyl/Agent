import {createHash, randomUUID} from "node:crypto";
import {constants as fsConstants} from "node:fs";
import {
    copyFile,
    lstat,
    mkdir,
    readFile,
    readdir,
    realpath,
    rename,
    rm,
    stat,
    unlink,
    writeFile
} from "node:fs/promises";
import {basename, dirname, isAbsolute, join, relative, resolve, sep} from "node:path";

/**
 * 全局素材库：所有项目共用一份素材目录，默认放在数据目录下的 assets。
 * 与项目文件夹里的画布素材不同，素材库不跟随项目删除，用于跨项目复用参考图、视频等。
 */
export const maxAssetBytes = 100 * 1024 * 1024;

export type AssetEntry = {
    name: string;
    /** 素材库内的相对路径，始终用 / 分隔；根目录自身用空字符串表示。 */
    path: string;
    type: "file" | "directory";
    size?: number;
    updatedAt?: number;
    children?: AssetEntry[];
};

export type AssetTarget = { root: string; relative: string; absolute: string };

const isWindows = process.platform === "win32";
const invalidSegment = /[<>:"|?*\u0000-\u001f]/;
const reservedSegment = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;

export function assetError(status: number, message: string, code?: string) {
    return Object.assign(new Error(message), {status, ...(code ? {code} : {})});
}

/** 判断 target 是否在 root 之下（与 Toonflow 的 isWithin 行为一致）。 */
export function isWithin(root: string, target: string) {
    const offset = relative(root, target);
    return offset !== ".." && !offset.startsWith(`..${sep}`) && !isAbsolute(offset);
}

export async function getAssetsDirectory(dataDirectory: string) {
    const root = resolve(dataDirectory, "assets");
    await mkdir(root, {recursive: true});
    return realpath(root);
}

/**
 * 把客户端传来的路径规范成素材库内的相对路径。
 * 绝对路径、盘符、`..`、Windows 非法字符与保留名一律拒绝，避免读写素材库之外的文件。
 */
export function normalizeAssetPath(path: string) {
    const value = String(path ?? "").trim().replace(/\\/g, "/");
    if (/^[a-zA-Z]:[\\/]/.test(value) || value.startsWith("/")) {
        throw assetError(400, "素材路径必须是素材库内的相对路径");
    }
    const segments = value.split("/").filter((segment) => segment && segment !== ".");
    for (const segment of segments) {
        if (segment === "..") throw assetError(400, "素材路径不能跳出素材库");
        if (invalidSegment.test(segment)) throw assetError(400, "素材路径包含非法字符");
        if (isWindows && (/[. ]$/.test(segment) || reservedSegment.test(segment))) {
            throw assetError(400, "素材名称不是有效的 Windows 文件名");
        }
    }
    return segments.join("/");
}

/**
 * 解析素材库内的路径：拒绝符号链接，并用父目录的 realpath 校验最终位置仍在素材库内。
 * allowMissingParents=true 时用于写入/新建，目标本身可以还不存在。
 */
export async function resolveAssetPath(
    dataDirectory: string,
    path: string,
    allowMissingParents = false,
): Promise<AssetTarget> {
    const root = await getAssetsDirectory(dataDirectory);
    const normalized = normalizeAssetPath(path);
    const target = normalized ? resolve(root, normalized) : root;
    const info = await lstat(target).catch((error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return null;
        throw error;
    });
    if (info?.isSymbolicLink()) throw assetError(403, "不能通过符号链接操作素材");
    let parent = dirname(target);
    if (!info && allowMissingParents) {
        while (!(await lstat(parent).catch(() => null))) parent = dirname(parent);
    }
    const actualParent = await realpath(parent).catch(() => null);
    if (!actualParent) throw assetError(404, "素材目录不存在");
    const actual = resolveUnder(actualParent, parent, target);
    if (!isWithin(root, actual)) throw assetError(400, "素材路径不能跳出素材库");
    return {root, relative: normalized, absolute: actual};
}

/** 用真实父目录拼出目标路径，避免符号链接把路径带出根目录。 */
function resolveUnder(realParent: string, parent: string, target: string) {
    return resolve(realParent, relative(parent, target));
}

// 桌面与独立 Server 都是单进程；锁避免并发文件操作互相覆盖（与 Toonflow 的 lockWorkspaceFiles 一致）。
const busyFiles = new Set<string>();

export function lockAssets(paths: string[]) {
    const keys = paths.map((path) => (isWindows ? resolve(path).toLowerCase() : resolve(path)));
    if (keys.some((key) => [...busyFiles].some((busy) => isWithin(key, busy) || isWithin(busy, key)))) {
        throw assetError(409, "文件正在使用，请等待操作完成", "EBUSY");
    }
    for (const key of keys) busyFiles.add(key);
    return () => {
        for (const key of keys) busyFiles.delete(key);
    };
}

/** 先写临时文件再改名，避免写入中断留下半个文件；Windows 不允许覆盖时先删再改名。 */
async function writeAtomic(file: string, content: Buffer) {
    const temp = join(dirname(file), `.tmp-${randomUUID()}`);
    await writeFile(temp, content);
    try {
        await rename(temp, file);
    } catch {
        await rm(file, {force: true});
        await rename(temp, file);
    } finally {
        await rm(temp, {force: true});
    }
}

async function hashOf(file: string) {
    return createHash("sha256").update(await readFile(file)).digest("hex");
}

async function entryOf(root: string, absolute: string): Promise<AssetEntry> {
    const path = absolute === root ? "" : relative(root, absolute).split(sep).join("/");
    const name = absolute === root ? "" : basename(absolute);
    const info = await stat(absolute);
    if (info.isDirectory()) {
        return {name, path, type: "directory", updatedAt: info.mtimeMs, children: await listEntries(root, absolute)};
    }
    return {name, path, type: "file", size: info.size, updatedAt: info.mtimeMs};
}

/** 递归列出素材库；文件夹排在前面，名称按中文与数字自然序排列。 */
export async function listEntries(root: string, directory = root): Promise<AssetEntry[]> {
    const entries = await readdir(directory, {withFileTypes: true});
    const rows = entries
        .filter((entry) => entry.isDirectory() || entry.isFile())
        .map((entry) => ({name: entry.name, absolute: join(directory, entry.name), directory: entry.isDirectory()}))
        .sort(
            (left, right) =>
                Number(right.directory) - Number(left.directory) ||
                left.name.localeCompare(right.name, "zh-CN", {numeric: true}),
        );
    return Promise.all(rows.map((row) => entryOf(root, row.absolute)));
}

export async function listAssetTree(dataDirectory: string) {
    const root = await getAssetsDirectory(dataDirectory);
    return {root, entries: await listEntries(root)};
}

export async function readAssetFile(dataDirectory: string, path: string) {
    const target = await resolveAssetPath(dataDirectory, path);
    if (!target.relative) throw assetError(400, "请指定素材文件");
    const release = lockAssets([target.absolute]);
    try {
        const info = await lstat(target.absolute).catch(() => null);
        if (!info) throw assetError(404, "素材不存在");
        if (!info.isFile()) throw assetError(400, "只能读取普通素材文件");
        if (info.size > maxAssetBytes) throw assetError(413, `素材文件不能超过 ${maxAssetBytes / 1024 / 1024} MB`);
        const content = await readFile(target.absolute);
        if (content.byteLength > maxAssetBytes) throw assetError(413, `素材文件不能超过 ${maxAssetBytes / 1024 / 1024} MB`);
        return {...target, info, content, revision: createHash("sha256").update(content).digest("hex")};
    } finally {
        release();
    }
}

/**
 * 写入素材。默认只新建不覆盖；传入 revision 时按乐观锁覆盖（内容已变化则 409 ESTALE）。
 * 与 Toonflow 的 writeAssetFile 相同语义。
 */
export async function writeAssetFile(
    dataDirectory: string,
    path: string,
    content: Buffer,
    options: { revision?: string } = {},
) {
    if (content.byteLength > maxAssetBytes) {
        throw assetError(413, `素材文件不能超过 ${maxAssetBytes / 1024 / 1024} MB`);
    }
    const target = await resolveAssetPath(dataDirectory, path, true);
    if (!target.relative) throw assetError(400, "请指定素材文件路径");
    const release = lockAssets([target.absolute]);
    try {
        const parent = await realpath(dirname(target.absolute)).catch(() => null);
        if (!parent) throw assetError(404, "目标文件夹不存在");
        const existing = await lstat(target.absolute).catch(() => null);
        if (options.revision !== undefined) {
            if (!existing?.isFile()) throw assetError(409, "素材已不存在，请重新读取后再更新", "ESTALE");
            if ((await hashOf(target.absolute)) !== options.revision) {
                throw assetError(409, "素材已被修改，请重新读取后再更新", "ESTALE");
            }
            await writeAtomic(target.absolute, content);
        } else {
            if (existing) throw assetError(409, "同名素材已存在，请换一个名称或先删除旧素材", "EEXIST");
            await writeFile(target.absolute, content, {flag: "wx"}).catch((error: NodeJS.ErrnoException) => {
                if (error.code === "EEXIST") throw assetError(409, "同名素材已存在，请换一个名称或先删除旧素材", "EEXIST");
                throw error;
            });
        }
        return {
            path: target.relative,
            size: content.byteLength,
            revision: createHash("sha256").update(content).digest("hex"),
        };
    } finally {
        release();
    }
}

export async function createAssetDirectory(dataDirectory: string, path: string) {
    const target = await resolveAssetPath(dataDirectory, path, true);
    if (!target.relative) throw assetError(400, "请指定文件夹路径");
    const release = lockAssets([target.absolute]);
    try {
        const parent = await realpath(dirname(target.absolute)).catch(() => null);
        if (!parent) throw assetError(404, "上级文件夹不存在");
        if (await lstat(target.absolute).catch(() => null)) throw assetError(409, "同名文件或文件夹已存在");
        await mkdir(target.absolute);
        return {path: target.relative};
    } finally {
        release();
    }
}

/** 重命名或移动素材，目标已存在时拒绝覆盖；文件夹不能移进自己的子目录。 */
export async function moveAsset(dataDirectory: string, path: string, target: string) {
    const source = await resolveAssetPath(dataDirectory, path);
    const destination = await resolveAssetPath(dataDirectory, target, true);
    if (!source.relative) throw assetError(400, "不能移动素材库根目录");
    if (!destination.relative) throw assetError(400, "请指定目标路径");
    const release = lockAssets([source.absolute, destination.absolute]);
    try {
        const info = await lstat(source.absolute).catch(() => null);
        if (!info) throw assetError(404, "素材不存在");
        if (source.absolute === destination.absolute) return {path: destination.relative};
        if (isWindows && source.absolute.toLowerCase() === destination.absolute.toLowerCase()) {
            await rename(source.absolute, destination.absolute);
            return {path: destination.relative};
        }
        if (await lstat(destination.absolute).catch(() => null)) throw assetError(409, "目标位置已存在同名文件或文件夹");
        if (!(await realpath(dirname(destination.absolute)).catch(() => null))) {
            throw assetError(404, "目标文件夹不存在");
        }
        if (info.isDirectory() && isWithin(source.absolute, destination.absolute)) {
            throw assetError(400, "不能把文件夹移动到自身内部");
        }
        try {
            await rename(source.absolute, destination.absolute);
        } catch (error) {
            // 跨卷时 rename 会失败，退回「复制 + 删除」。
            if ((error as NodeJS.ErrnoException).code !== "EXDEV") throw error;
            await copyFile(source.absolute, destination.absolute, fsConstants.COPYFILE_EXCL);
            await unlink(source.absolute);
        }
        return {path: destination.relative};
    } finally {
        release();
    }
}

export async function removeAsset(dataDirectory: string, path: string) {
    const target = await resolveAssetPath(dataDirectory, path);
    if (!target.relative) throw assetError(400, "不能删除素材库根目录");
    const release = lockAssets([target.absolute]);
    try {
        const info = await lstat(target.absolute).catch(() => null);
        if (!info) throw assetError(404, "素材不存在");
        if (info.isDirectory()) await rm(target.absolute, {recursive: true});
        else if (info.isFile()) await unlink(target.absolute);
        else throw assetError(400, "只能删除普通素材文件或文件夹");
    } finally {
        release();
    }
}
