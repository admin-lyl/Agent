import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";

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

function httpError(status: number, message: string) {
  return Object.assign(new Error(message), { status });
}

export function getAssetsDirectory(dataDirectory: string) {
  const root = resolve(dataDirectory, "assets");
  mkdirSync(root, { recursive: true });
  return root;
}

/**
 * 把客户端传来的路径规范成素材库内的相对路径。
 * 绝对路径、盘符、`..` 一律拒绝，避免读写素材库之外的文件。
 */
export function normalizeAssetPath(path: string) {
  const value = String(path ?? "").trim().replace(/\\/g, "/");
  if (/^[a-zA-Z]:/.test(value) || value.startsWith("/")) {
    throw httpError(400, "素材路径必须是素材库内的相对路径");
  }
  if (value.includes("\0")) throw httpError(400, "素材路径包含非法字符");
  const segments = value.split("/").filter((segment) => segment && segment !== ".");
  if (segments.some((segment) => segment === "..")) throw httpError(400, "素材路径不能跳出素材库");
  return segments.join("/");
}

export function resolveAssetPath(dataDirectory: string, path: string) {
  const root = getAssetsDirectory(dataDirectory);
  const relative = normalizeAssetPath(path);
  const absolute = relative ? resolve(join(root, ...relative.split("/"))) : root;
  if (absolute !== root && !absolute.startsWith(root + sep)) {
    throw httpError(400, "素材路径不能跳出素材库");
  }
  return { root, relative, absolute };
}

function entryOf(root: string, absolute: string): AssetEntry {
  const relative = absolute === root ? "" : absolute.slice(root.length + 1).split(sep).join("/");
  const name = absolute === root ? "" : (relative.split("/").pop() ?? "");
  const info = statSync(absolute);
  if (info.isDirectory()) {
    return { name, path: relative, type: "directory", updatedAt: info.mtimeMs, children: listEntries(root, absolute) };
  }
  return { name, path: relative, type: "file", size: info.size, updatedAt: info.mtimeMs };
}

/** 递归列出素材库；文件夹排在前面，名称按中文与数字自然序排列。 */
export function listEntries(root: string, directory = root): AssetEntry[] {
  const entries = readdirSync(directory, { withFileTypes: true }).filter(
    (entry) => entry.isDirectory() || entry.isFile(),
  );
  return entries
    .map((entry) => ({ name: entry.name, absolute: join(directory, entry.name), directory: entry.isDirectory() }))
    .sort(
      (left, right) =>
        Number(right.directory) - Number(left.directory) ||
        left.name.localeCompare(right.name, "zh-CN", { numeric: true }),
    )
    .map((entry) => entryOf(root, entry.absolute));
}

export function listAssetTree(dataDirectory: string) {
  const root = getAssetsDirectory(dataDirectory);
  return { root, entries: listEntries(root) };
}

export function readAssetFile(dataDirectory: string, path: string) {
  const target = resolveAssetPath(dataDirectory, path);
  if (!target.relative) throw httpError(400, "请指定素材文件");
  if (!existsSync(target.absolute)) throw httpError(404, "素材不存在");
  const info = statSync(target.absolute);
  if (!info.isFile()) throw httpError(400, "只能读取普通素材文件");
  if (info.size > maxAssetBytes) throw httpError(413, `素材文件不能超过 ${maxAssetBytes / 1024 / 1024} MB`);
  return { ...target, info, content: readFileSync(target.absolute) };
}

export function writeAssetFile(
  dataDirectory: string,
  path: string,
  content: Buffer,
  options: { overwrite?: boolean } = {},
) {
  const target = resolveAssetPath(dataDirectory, path);
  if (!target.relative) throw httpError(400, "请指定素材文件路径");
  if (content.byteLength > maxAssetBytes) {
    throw httpError(413, `素材文件不能超过 ${maxAssetBytes / 1024 / 1024} MB`);
  }
  if (!existsSync(dirname(target.absolute))) throw httpError(404, "目标文件夹不存在");
  if (!options.overwrite && existsSync(target.absolute)) {
    throw httpError(409, "同名素材已存在，请换一个名称或先删除旧素材");
  }
  writeFileSync(target.absolute, content);
  return { path: target.relative, size: content.byteLength };
}

export function createAssetDirectory(dataDirectory: string, path: string) {
  const target = resolveAssetPath(dataDirectory, path);
  if (!target.relative) throw httpError(400, "请指定文件夹路径");
  if (existsSync(target.absolute)) throw httpError(409, "同名文件或文件夹已存在");
  if (!existsSync(dirname(target.absolute))) throw httpError(404, "上级文件夹不存在");
  mkdirSync(target.absolute);
  return { path: target.relative };
}

/** 重命名或移动素材，目标已存在时拒绝覆盖；文件夹不能移进自己的子目录。 */
export function moveAsset(dataDirectory: string, path: string, target: string) {
  const source = resolveAssetPath(dataDirectory, path);
  const destination = resolveAssetPath(dataDirectory, target);
  if (!source.relative) throw httpError(400, "不能移动素材库根目录");
  if (!destination.relative) throw httpError(400, "请指定目标路径");
  if (!existsSync(source.absolute)) throw httpError(404, "素材不存在");
  if (source.absolute === destination.absolute) return { path: destination.relative };
  if (existsSync(destination.absolute)) throw httpError(409, "目标位置已存在同名文件或文件夹");
  if (!existsSync(dirname(destination.absolute))) throw httpError(404, "目标文件夹不存在");
  if (statSync(source.absolute).isDirectory() && destination.absolute.startsWith(source.absolute + sep)) {
    throw httpError(400, "不能把文件夹移动到自身内部");
  }
  renameSync(source.absolute, destination.absolute);
  return { path: destination.relative };
}

export function removeAsset(dataDirectory: string, path: string) {
  const target = resolveAssetPath(dataDirectory, path);
  if (!target.relative) throw httpError(400, "不能删除素材库根目录");
  if (!existsSync(target.absolute)) throw httpError(404, "素材不存在");
  rmSync(target.absolute, { recursive: true, force: true });
}
