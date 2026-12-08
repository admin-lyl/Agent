export type CanvasSnapshot = {
  toonflowCanvas?: true;
  version?: number;
  nodes: unknown[];
  edges: unknown[];
  viewport: { x: number; y: number; zoom: number };
  meta?: Record<string, unknown>;
};

export type UploadedFile = { url: string; name: string; kind: "image" | "video" | "audio"; size: number; type: string };

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, init);
  } catch {
    throw new Error("无法连接 H3-Video 后端，请确认一键启动窗口仍在运行。");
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
  const response = await fetch(`/api/uploads?name=${encodeURIComponent(file.name)}`, {
    method: "POST",
    headers: { "Content-Type": file.type || "application/octet-stream" },
    body: file,
  });
  const payload = (await response.json().catch(() => undefined)) as
    | { code: number; data: UploadedFile; message: string }
    | undefined;
  if (!response.ok || !payload) throw new Error(payload?.message || "上传失败");
  return payload.data;
}
