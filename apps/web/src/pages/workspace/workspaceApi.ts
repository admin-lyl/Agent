import { backendUnavailableMessage } from "../../lib/apiErrors";

export type WorkspaceInfo = { root: string; name: string; exists: boolean };
export type ModelSettings = { baseUrl: string; defaultBaseUrl: string; configured: boolean };
export type ModelHealth = {
  configured: boolean;
  provider: string;
  baseUrl: string;
  model: string;
  reachable: boolean;
  h3Available: boolean;
  ready: boolean;
  error?: string;
  missingNodes?: string[];
  missingModels?: string[];
  resourceWarning?: string;
};

export type WorkspaceEntry = { name: string; path: string; type: "directory" };

export type WorkspaceListing = {
  path: string;
  absolutePath: string;
  parent: string | null;
  entries: WorkspaceEntry[];
};

export type Project = {
  id: string;
  name: string;
  directory: string;
  createdAt: number;
  updatedAt: number;
  exists: boolean;
  canvasCount: number;
  production?: ProductionSummary;
};

export type ProductionStatus = "queued" | "generating" | "stopping" | "paused" | "merging" | "done" | "failed";
export type ProductionSummary = {
  status: ProductionStatus;
  progress: number;
  stage: string;
  canvasId: string;
  currentShot?: number;
  completedShots: number;
  totalShots: number;
  outputUrl?: string;
  updatedAt: number;
  error?: string;
};
export type ProductionState = ProductionSummary & {
  projectId: string;
  title: string;
  shots: Array<{
    id: string;
    number: number;
    title: string;
    status: "pending" | "running" | "done" | "failed";
    url?: string;
    error?: string;
    visualContinuity?: "text" | "reference" | "tailFrame";
    referenceImageUrl?: string;
    referenceImageName?: string;
    referenceSourceType?: "imageNode" | "tailFrame" | "legacy";
    referenceImageSourceNodeId?: string;
    referenceImageSourceShotId?: string;
    referenceImageSourceUrl?: string;
    referenceImageSourceName?: string;
    referenceImageLockedAt?: number;
    tailFrameUrl?: string;
    tailFrameCreatedAt?: number;
    tailFrameError?: string;
  }>;
  merge: { status: "pending" | "running" | "done" | "failed"; output?: string; error?: string };
};

export type ProjectCanvas = { id: string; name: string; updatedAt: number };

export type ProjectDetail = Project & { canvases: ProjectCanvas[] };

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

const json = (body: unknown, method = "POST"): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

export function getWorkspace() {
  return request<WorkspaceInfo>("/api/workspace");
}

export function getModelSettings() {
  return request<ModelSettings>("/api/settings/model");
}

export function saveModelSettings(baseUrl: string) {
  return request<Pick<ModelSettings, "baseUrl" | "configured">>("/api/settings/model", json({ baseUrl }, "PUT"));
}

export function testModelConnection(baseUrl: string) {
  return request<ModelHealth>("/api/settings/model/test", json({ baseUrl }));
}

export function setWorkspace(root: string) {
  return request<{ root: string; name: string }>("/api/workspace", json({ root }, "PUT"));
}

export function browseDirectory(path?: string) {
  const query = path ? `?path=${encodeURIComponent(path)}` : "";
  return request<WorkspaceListing>(`/api/workspace/list${query}`);
}

export function createFolder(parent: string, name: string) {
  return request<{ path: string; name: string }>("/api/workspace/mkdir", json({ parent, name }));
}

export function listProjects() {
  return request<Project[]>("/api/projects");
}

export function createProject(name: string, initial?: { originalPrompt: string; storyboard: unknown; autoGenerate?: boolean }) {
  return request<ProjectDetail & { firstCanvas: ProjectCanvas }>("/api/projects", json({ name, ...initial }));
}

export function getProduction(projectId: string) {
  return request<ProductionState | null>(`/api/projects/${encodeURIComponent(projectId)}/production`);
}

export function updateProduction(projectId: string, input: { canvasId?: string; action: "start" | "pause" | "resume" | "retry" | "merge" | "stop" }) {
  return request<ProductionState>(`/api/projects/${encodeURIComponent(projectId)}/production`, json(input));
}

export function getProject(id: string) {
  return request<ProjectDetail>(`/api/projects/${encodeURIComponent(id)}`);
}

/** 把已存在的项目文件夹登记并打开；会导入文件夹里已有的画布 JSON。 */
export function openProjectDirectory(directory: string) {
  return request<ProjectDetail & { imported: number }>("/api/projects/open", json({ directory }));
}

export function renameProject(id: string, name: string) {
  return request<ProjectDetail>(`/api/projects/${encodeURIComponent(id)}`, json({ name }, "PATCH"));
}

export function deleteProject(id: string, files = true) {
  return request<null>(`/api/projects/${encodeURIComponent(id)}?files=${files}`, { method: "DELETE" });
}

export function createProjectCanvas(projectId: string, name?: string) {
  return request<{ id: string; name: string }>(
    `/api/projects/${encodeURIComponent(projectId)}/canvases`,
    json({ name }),
  );
}

export function deleteCanvas(canvasId: string) {
  return request<null>(`/api/canvases/${encodeURIComponent(canvasId)}`, { method: "DELETE" });
}

export function formatTime(value: number) {
  return value
    ? new Intl.DateTimeFormat("zh-CN", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(value)
    : "尚未编辑";
}
