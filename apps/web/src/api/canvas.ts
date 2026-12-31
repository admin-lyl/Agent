import {backendUnavailableMessage} from "../lib/apiErrors";
import {uploadProjectBlob} from "./assets";

export type CanvasSnapshot = {
    toonflowCanvas?: true;
    version?: number;
    nodes: unknown[];
    edges: unknown[];
    viewport: { x: number; y: number; zoom: number };
    meta?: Record<string, unknown>;
};

export type UploadedFile = { url: string; name: string; kind: "image" | "video" | "audio"; size: number; type: string };

const snapshotImageMimeExtensions: Record<string, string> = {
    "image/png": ".png",
    "image/jpeg": ".jpg",
    "image/webp": ".webp",
    "image/gif": ".gif",
    "image/avif": ".avif",
    "image/bmp": ".bmp",
};
const snapshotImageExtensionPattern = /\.(png|jpe?g|webp|gif|avif|bmp)$/i;

function isAllowedSnapshotSource(pathname: string, projectId: string) {
    const projectPath = `/api/projects/${encodeURIComponent(projectId)}`;
    return pathname.startsWith("/uploads/")
        || pathname === "/api/assets/read"
        || pathname === `${projectPath}/assets`
        || pathname.startsWith(`${projectPath}/production/shots/`) && pathname.endsWith("/tail-frame");
}

function snapshotFilename(name: string, mimeType: string) {
    const mime = mimeType.split(";", 1)[0]!.trim().toLowerCase();
    const mimeExtension = snapshotImageMimeExtensions[mime];
    const nameExtension = name.match(snapshotImageExtensionPattern)?.[0];
    if (mime && mime !== "application/octet-stream" && !mimeExtension) {
        throw new Error("首帧参考格式不受支持，请使用 PNG、JPEG、WebP、GIF、AVIF 或 BMP");
    }
    const extension = mimeExtension ?? nameExtension;
    if (!extension) throw new Error("首帧参考格式不受支持，请使用 PNG、JPEG、WebP、GIF、AVIF 或 BMP");
    if (!nameExtension) return `${name}${extension}`;
    if (!mimeExtension || nameExtension.toLowerCase() === mimeExtension) return name;
    return `${name.slice(0, -nameExtension.length)}${mimeExtension}`;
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
        | { code: number; data: T; message: string; errorCode?: string }
        | undefined;
    if (!response.ok) {
        if (payload?.message) throw Object.assign(new Error(payload.message), {status: response.status, errorCode: payload.errorCode});
        const text = await raw.text().catch(() => "");
        const snippet = text.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 160);
        throw new Error(`请求失败（HTTP ${response.status}）${snippet ? `：${snippet}` : "，响应不是 JSON，通常是后端不可达或网关拦截"}`);
    }
    return payload?.data as T;
}

const json = (body: unknown): RequestInit => ({
    method: "POST",
    headers: {"Content-Type": "application/json"},
    body: JSON.stringify(body),
});

export function renameCanvas(id: string, name: string) {
    return request<{ id: string; name: string }>(`/api/canvases/${encodeURIComponent(id)}`, {
        ...json({name}),
        method: "PATCH",
    });
}

export function loadCanvas(id: string) {
    return request<CanvasSnapshot>(`/api/canvases/${encodeURIComponent(id)}`, {headers: {'X-Canvas-Commands': '1'}});
}

export function saveCanvas(id: string, snapshot: CanvasSnapshot, command: {commandId: string; expectedDocumentRevision: number}) {
    return request<{ updatedAt: number; documentRevision: number; commandId: string; document?: CanvasSnapshot }>(`/api/canvases/${encodeURIComponent(id)}`, {
        ...json({...snapshot, ...command}),
        headers: {'Content-Type': 'application/json', 'X-Canvas-Reconcile': '1'},
        method: "PUT",
    });
}

export type MediaToolName = "extractAudio" | "cutClip" | "extractFrame" | "detectScenes" | "analyzeVideo" | "splitGrid" | "panoramaCapture" | "separateAV";

export type MediaToolResult = {
    kind: "audio" | "video" | "image" | "frameAnalysis" | "images" | "separateAV";
    url?: string;
    path?: string;
    name?: string;
    scenes?: number[];
    keyframes?: Array<{ index: number; time: number; url: string; path: string; name: string }>;
    clips?: Array<{ index: number; start: number; end?: number; url: string; path: string; name: string }>;
    audio?: { url: string; path: string; name: string };
    video?: { url: string; path: string; name: string };
    items?: Array<{ index: number; row: number; column: number; url: string; path: string; name: string }>;
};

export type FrameAnalysisDescription = {
    summary: string;
    shots: Array<{ time?: number; description: string; camera?: string; text?: string }>;
    modelId: string;
    modelName: string;
};

export function describeFrameAnalysis(projectId: string, body: {
    modelId?: string;
    prompt?: string;
    images: Array<{ url: string; name?: string; time?: number }>;
}): Promise<FrameAnalysisDescription> {
    return request<FrameAnalysisDescription>(`/api/projects/${encodeURIComponent(projectId)}/frame-analysis/describe`, json(body));
}

export function runMediaTool(projectId: string, body: {
    tool: MediaToolName;
    source: string;
    canvasId: string;
    nodeId: string;
    name?: string;
    start?: number;
    duration?: number;
    timestamp?: number;
    threshold?: number;
    rows?: number;
    cols?: number;
    yaw?: number;
    pitch?: number;
    fov?: number;
}): Promise<MediaToolResult> {
    return request<MediaToolResult>(`/api/projects/${encodeURIComponent(projectId)}/media-tools`, json(body));
}

export async function uploadMedia(file: File): Promise<UploadedFile> {
    let response: Response;
    try {
        response = await fetch(`/api/uploads?name=${encodeURIComponent(file.name)}`, {
            method: "POST",
            headers: {"Content-Type": file.type || "application/octet-stream"},
            body: file,
        });
    } catch {
        throw new Error(backendUnavailableMessage);
    }
    const payload = (await response.json().catch(() => undefined)) as
        | { code: number; data: UploadedFile; message: string }
        | undefined;
    if (!response.ok || !payload) throw new Error(payload?.message || "上传失败");
    return payload.data;
}

/**
 * 锁定首帧时复制成项目内独立文件。上游节点或尾帧候选以后变化，不会改写这份快照。
 */
export async function snapshotImageReference(
    projectId: string,
    canvasId: string,
    nodeId: string,
    reference: { url: string; name: string },
) {
    if (!reference.url.startsWith("/") || reference.url.startsWith("//")) throw new Error("首帧参考必须来自当前项目或素材库");
    const sourceUrl = new URL(reference.url, window.location.origin);
    if (sourceUrl.origin !== window.location.origin || !isAllowedSnapshotSource(sourceUrl.pathname, projectId)) {
        throw new Error("该地址不能用作首帧参考");
    }
    let response: Response;
    try {
        response = await fetch(sourceUrl, {signal: AbortSignal.timeout(60_000)});
    } catch {
        throw new Error(backendUnavailableMessage);
    }
    if (!response.ok) throw new Error(`无法读取首帧来源（HTTP ${response.status}）`);
    const blob = await response.blob();
    if (!blob.size) throw new Error("首帧来源内容为空");
    const name = snapshotFilename(reference.name, blob.type);
    return uploadProjectBlob(projectId, canvasId, nodeId, name, blob);
}
