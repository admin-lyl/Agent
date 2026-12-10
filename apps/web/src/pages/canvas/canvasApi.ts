import { backendUnavailableMessage } from "../../lib/apiErrors";
import { uploadProjectBlob } from "../../lib/assetApi";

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
  const payload = (await response.json().catch(() => undefined)) as
    | { code: number; data: T; message: string }
    | undefined;
  if (!response.ok) throw new Error(payload?.message || `请求失败（HTTP ${response.status}）`);
  return payload?.data as T;
}

const json = (body: unknown): RequestInit => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

export function renameCanvas(id: string, name: string) {
  return request<{ id: string; name: string }>(`/api/canvases/${encodeURIComponent(id)}`, {
    ...json({ name }),
    method: "PATCH",
  });
}

export function loadCanvas(id: string) {
  return request<CanvasSnapshot>(`/api/canvases/${encodeURIComponent(id)}`);
}

export function saveCanvas(id: string, snapshot: CanvasSnapshot) {
  return request<{ updatedAt: number }>(`/api/canvases/${encodeURIComponent(id)}`, {
    ...json(snapshot),
    method: "PUT",
  });
}

export async function uploadMedia(file: File): Promise<UploadedFile> {
  let response: Response;
  try {
    response = await fetch(`/api/uploads?name=${encodeURIComponent(file.name)}`, {
      method: "POST",
      headers: { "Content-Type": file.type || "application/octet-stream" },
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
    response = await fetch(sourceUrl, { signal: AbortSignal.timeout(60_000) });
  } catch {
    throw new Error(backendUnavailableMessage);
  }
  if (!response.ok) throw new Error(`无法读取首帧来源（HTTP ${response.status}）`);
  const blob = await response.blob();
  if (!blob.size) throw new Error("首帧来源内容为空");
  const name = snapshotFilename(reference.name, blob.type);
  return uploadProjectBlob(projectId, canvasId, nodeId, name, blob);
}
