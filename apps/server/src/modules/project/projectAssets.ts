import {randomUUID} from "node:crypto";
import {lstat, mkdir, realpath, rm, writeFile} from "node:fs/promises";
import {extname, join, resolve} from "node:path";
import {assetError, isWithin, maxAssetBytes} from "../assets/assets";

/**
 * 项目内素材：把素材库 / 本地文件复制进项目，保证项目文件夹自包含。
 * 布局与 Toonflow 的节点素材目录一致：<项目>/assets/<画布>/<节点>/<随机名>.<扩展名>。
 */
export const projectAssetsFolder = "assets";

function safeSegment(value: string) {
    return /^[a-zA-Z0-9_-]{1,64}$/.test(value);
}

export function normalizeProjectAssetPath(path: string) {
    const value = String(path ?? "").trim().replace(/\\/g, "/");
    if (value.startsWith("/") || /^[a-zA-Z]:[\\/]/.test(value)) throw assetError(400, "项目素材路径必须是相对路径");
    const segments = value.split("/").filter((segment) => segment && segment !== ".");
    if (!segments.length) throw assetError(400, "请指定项目素材文件");
    if (segments.some((segment) => segment === ".." || /[<>:"|?*\u0000-\u001f]/.test(segment))) {
        throw assetError(400, "项目素材路径无效");
    }
    if (segments[0] !== projectAssetsFolder) throw assetError(400, "只能访问项目里的素材目录");
    return segments.join("/");
}

export function projectAssetAbsolute(projectDirectory: string, path: string) {
    const root = resolve(projectDirectory);
    const normalized = normalizeProjectAssetPath(path);
    const absolute = resolve(root, ...normalized.split("/"));
    if (!isWithin(root, absolute)) throw assetError(400, "项目素材路径无效");
    return {root, relative: normalized, absolute};
}

/** 写入节点素材：目录不存在就建，文件名用随机 UUID 避免同名冲突。 */
export async function writeProjectAsset(
    projectDirectory: string,
    canvasId: string,
    nodeId: string,
    name: string,
    content: Buffer,
) {
    if (!safeSegment(canvasId)) throw assetError(400, "画布标识无效");
    if (!safeSegment(nodeId)) throw assetError(400, "节点标识无效");
    if (content.byteLength > maxAssetBytes) {
        throw assetError(413, `素材文件不能超过 ${maxAssetBytes / 1024 / 1024} MB`);
    }
    const root = resolve(projectDirectory);
    const directory = join(root, projectAssetsFolder, canvasId, nodeId);
    await mkdir(directory, {recursive: true});
    // 目录可能被符号链接指到项目外，建完后再用真实路径确认一次。
    const realDirectory = await realpath(directory);
    if (!isWithin(root, realDirectory)) throw assetError(403, "项目素材目录不能指向项目之外");
    const extension = /^\.[a-zA-Z0-9]{1,10}$/.test(extname(name)) ? extname(name).toLowerCase() : "";
    const file = `${randomUUID()}${extension}`;
    await writeFile(join(realDirectory, file), content, {flag: "wx"});
    return `${projectAssetsFolder}/${canvasId}/${nodeId}/${file}`;
}

export async function readProjectAsset(projectDirectory: string, path: string) {
    const target = projectAssetAbsolute(projectDirectory, path);
    const info = await lstat(target.absolute).catch((error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return null;
        throw error;
    });
    if (!info) throw assetError(404, "项目素材不存在");
    if (info.isSymbolicLink()) throw assetError(403, "不能通过符号链接读取项目素材");
    if (!info.isFile()) throw assetError(400, "只能读取项目里的素材文件");
    const real = await realpath(target.absolute);
    if (!isWithin(target.root, real)) throw assetError(403, "项目素材路径无效");
    return {...target, info};
}

/** 删除画布时一并清掉只属于它的节点素材。 */
export async function removeCanvasAssets(projectDirectory: string, canvasId: string) {
    if (!safeSegment(canvasId)) return;
    await rm(resolve(projectDirectory, projectAssetsFolder, canvasId), {recursive: true, force: true});
}
