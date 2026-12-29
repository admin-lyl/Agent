import {backendUnavailableMessage} from "../lib/apiErrors";

/**
 * 全局素材库的客户端 API 与类型判断。
 * 与画布上传（/api/uploads，单次会话的临时文件）不同，素材库是跨项目复用的持久文件树。
 */
export const assetDragType = "application/h3-asset";
export const assetMaxBytes = 100 * 1024 * 1024;

export type AssetEntry = {
    name: string;
    path: string;
    type: "file" | "directory";
    size?: number;
    updatedAt?: number;
    children?: AssetEntry[];
};

export type AssetKind = "image" | "video" | "audio" | "text" | "other";

const imageExtensions = new Set(["png", "jpg", "jpeg", "webp", "gif", "avif", "apng", "bmp", "svg", "ico"]);
const videoExtensions = new Set(["mp4", "webm", "mov", "m4v", "mkv", "avi"]);
const audioExtensions = new Set(["mp3", "wav", "ogg", "m4a", "aac", "flac"]);
const textExtensions = new Set([
    "txt", "md", "markdown", "csv", "json", "xml", "html", "css", "js", "ts", "yaml", "yml", "log", "srt", "vtt",
]);

export function extensionOf(name: string) {
    const index = name.lastIndexOf(".");
    return index > 0 ? name.slice(index + 1).toLowerCase() : "";
}

export function assetKind(name: string): AssetKind {
    const extension = extensionOf(name);
    if (imageExtensions.has(extension)) return "image";
    if (videoExtensions.has(extension)) return "video";
    if (audioExtensions.has(extension)) return "audio";
    if (textExtensions.has(extension)) return "text";
    return "other";
}

export const assetKindLabels: Record<AssetKind, string> = {
    image: "图片",
    video: "视频",
    audio: "音频",
    text: "文本",
    other: "文件",
};

/** 素材库文件的直读地址，可直接作为 img / video 的 src，也支持 download=true 触发下载。 */
export function assetReadUrl(path: string, options: { download?: boolean } = {}) {
    return `/api/assets/read?path=${encodeURIComponent(path)}${options.download ? "&download=true" : ""}`;
}

/** 从节点保存的 url 反推素材名称与类型，兼容 /uploads/... 与 /api/assets/read?path=...。 */
export function assetIdentityFromUrl(url: string) {
    let name = url.split(/[?#]/)[0].split("/").pop() ?? "素材";
    if (url.includes("/api/assets/read")) {
        const query = url.split("?")[1] ?? "";
        const path = new URLSearchParams(query).get("path");
        if (path) name = path.split("/").pop() || name;
    }
    try {
        name = decodeURIComponent(name);
    } catch {
        /* 名称里混入非法转义时保留原样 */
    }
    return {name, kind: assetKind(name)};
}

export function formatAssetSize(size?: number) {
    if (!size) return "";
    if (size < 1024) return `${size} B`;
    if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
    return `${(size / 1024 / 1024).toFixed(1)} MB`;
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
    let response: Response;
    try {
        response = await fetch(url, init);
    } catch {
        throw new Error(backendUnavailableMessage);
    }
    // 先留一份原始文本：后端不可达时（Vite 代理 / nginx）返回的往往不是 JSON，
    // 这时至少要把状态码和响应片段带给用户，而不是只显示“请求失败”。
    const raw = response.clone();
    const payload = (await response.json().catch(() => undefined)) as
        | { code: number; data: T; message: string }
        | undefined;
    if (!response.ok) {
        if (payload?.message) throw new Error(payload.message);
        const text = await raw.text().catch(() => "");
        const snippet = text.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 160);
        throw new Error(`请求失败（HTTP ${response.status}）${snippet ? `：${snippet}` : "，响应不是 JSON，通常是后端不可达或网关拦截"}`);
    }
    return payload?.data as T;
}

const json = (body: unknown, method = "POST"): RequestInit => ({
    method,
    headers: {"Content-Type": "application/json"},
    body: JSON.stringify(body),
});

export function listAssets() {
    return request<{ root: string; entries: AssetEntry[] }>("/api/assets/list");
}

/** 写入素材：与 Toonflow 一致，默认只新建不覆盖（重名返回 409）。 */
export function saveAsset(path: string, content: Blob) {
    return request<{ path: string; size: number; revision: string }>(
        `/api/assets/save?path=${encodeURIComponent(path)}`,
        {
            method: "PUT",
            headers: {"Content-Type": content.type || "application/octet-stream"},
            body: content,
        },
    );
}

export function createAssetFolder(path: string) {
    return request<{ path: string }>("/api/assets/mkdir", json({path}));
}

export function renameAsset(path: string, target: string) {
    return request<{ path: string }>("/api/assets/rename", json({path, target}));
}

export function removeAsset(path: string) {
    return request<null>("/api/assets/remove", json({path}, "DELETE"));
}

export async function fetchAssetBlob(path: string) {
    let response: Response;
    try {
        response = await fetch(assetReadUrl(path));
    } catch {
        throw new Error(backendUnavailableMessage);
    }
    if (!response.ok) throw new Error(`读取素材失败（HTTP ${response.status}）`);
    return response.blob();
}

/** 在已有名称集合里生成不重复的文件名，用于上传和批量保存时避免覆盖。 */
export function uniqueAssetName(name: string, existing: Set<string>) {
    const extension = extensionOf(name);
    const base = extension ? name.slice(0, -(extension.length + 1)) : name;
    let candidate = name;
    for (let index = 2; existing.has(candidate.toLocaleLowerCase()); index++) {
        candidate = `${base} (${index})${extension ? `.${extension}` : ""}`;
    }
    return candidate;
}

export async function uploadAssetFile(file: File, directory: string, existing: Set<string>) {
    if (file.size > assetMaxBytes) throw new Error(`素材文件不能超过 ${assetMaxBytes / 1024 / 1024} MB`);
    const name = uniqueAssetName(file.name || "素材", existing);
    existing.add(name.toLocaleLowerCase());
    const path = directory && directory !== "." ? `${directory}/${name}` : name;
    await saveAsset(path, file);
    return path;
}

/** 把素材库文件另存到本地：先取回 Blob 再触发浏览器下载，避免直接打开预览。 */
export async function downloadAsset(path: string, name: string) {
    const blob = await fetchAssetBlob(path);
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = name;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * 把素材库文件复制进项目，返回项目内素材地址。
 * 与 Toonflow 一致：插入画布的素材落在 <项目>/assets/<画布>/<节点>/，画布不再依赖素材库。
 */
export async function copyAssetToProject(
    projectId: string,
    canvasId: string,
    nodeId: string,
    entry: AssetEntry,
    signal?: AbortSignal,
) {
    const blob = await fetchAssetBlob(entry.path);
    return uploadProjectBlob(projectId, canvasId, nodeId, entry.name, blob, signal);
}

export async function uploadProjectBlob(
    projectId: string,
    canvasId: string,
    nodeId: string,
    name: string,
    blob: Blob,
    signal?: AbortSignal,
) {
    const query = new URLSearchParams({canvas: canvasId, node: nodeId, name});
    let response: Response;
    try {
        response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/assets?${query}`, {
            method: "PUT",
            headers: {"Content-Type": blob.type || "application/octet-stream"},
            body: blob,
            signal,
        });
    } catch (error) {
        if (signal?.aborted) throw error;
        throw new Error(backendUnavailableMessage);
    }
    const payload = (await response.json().catch(() => undefined)) as
        | { code: number; data: { path: string; url: string }; message: string }
        | undefined;
    if (!response.ok || !payload) throw new Error(payload?.message || `复制到项目失败（HTTP ${response.status}）`);
    return payload.data.url;
}
