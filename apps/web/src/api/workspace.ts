import {backendUnavailableMessage} from "../lib/apiErrors";
import type {ImageParams} from "@h3-video/shared/imageGeneration";
import type {OptimizationOptions, OptimizedDescription} from '@h3-video/shared/promptOptimization';
import type {ImageRequestInfo, ImageResultInfo} from "@h3-video/shared/imageResults";
import type {ProjectCover, ProjectMedia} from "@h3-video/shared/projectCover";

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

export type ModelTaskType = "text" | "image" | "video";
export type ModelRoute = {
    id?: string;
    taskType: ModelTaskType;
    adapterType: string;
    baseUrlOverride?: string;
    params: Record<string, unknown>;
    enabled: boolean
};
export type ModelRecord = {
    id: string;
    providerId: string;
    displayName: string;
    modelKey: string;
    enabled: boolean;
    routes: ModelRoute[];
    providerName?: string;
    location?: "local" | "self-hosted" | "cloud";
    providerEnabled?: boolean
};
export type ModelProvider = {
    id: string;
    name: string;
    providerType: string;
    location: "local" | "self-hosted" | "cloud";
    baseUrl: string;
    authType: "none" | "bearer" | "anthropic-api-key";
    headers: Record<string, string>;
    timeoutMs: number;
    enabled: boolean;
    credentialConfigured: boolean;
    credentialMasked: string;
    models: ModelRecord[]
};
export type ModelAdapterInfo = { id: string; label: string; taskType: ModelTaskType; implemented: boolean };
export type ModelDefaults = { text: string; image: string; video: string; textMode: "model" | "rules" };
export type ModelConnectionCheck = {
    endpoint?: string;
    authentication?: string;
    model?: string;
    message?: string;
    ready?: boolean;
    reachable?: boolean;
    checkedAt?: number
};
export type ConnectionPreset = {
    id: string; name: string; providerType: string; baseUrl: string;
    location: "cloud" | "local" | "self-hosted"; authType: "none" | "bearer" | "anthropic-api-key";
    capabilities: Array<{ taskType: ModelTaskType; adapterType: string; modelHint: string; modelKey?: string }>;
};
export type LocalServiceCheck = ModelConnectionCheck & { presetId: string; baseUrl: string };

export type WorkspaceEntry = { name: string; path: string; type: "directory" };

export type WorkspaceListing = {
    path: string;
    absolutePath: string;
    parent: string | null;
    entries: WorkspaceEntry[];
};

export type Project = {
    agent?: boolean;
    id: string;
    name: string;
    directory: string;
    createdAt: number;
    updatedAt: number;
    source?: "created" | "imported" | "legacy";
    lastOpenedAt?: number;
    exists: boolean;
    canvasCount: number;
    production?: ProductionSummary;
    media?: ProjectMedia;
    cover?: ProjectCover;
};

export type ProductionStatus =
    "queued"
    | "generating"
    | "checking"
    | "stopping"
    | "paused"
    | "merging"
    | "done"
    | "failed";
export type ProductionSummary = {
    status: ProductionStatus;
    progress: number;
    stage: string;
    canvasId: string;
    currentShot?: number;
    completedShots: number;
    totalShots: number;
    outputUrl?: string;
    posterUrl?: string;
    duration?: number;
    ratio?: string;
    updatedAt: number;
    error?: string;
};
export type ProductionState = ProductionSummary & {
    agentOutput?: import('@h3-video/shared/videoPresentation').VideoOutput;
    projectId: string;
    title: string;
    canvasScope?: { shotIds: string[]; mergeNodeId: string };
    shots: Array<{
        jobTiming?: { runStartedAt?: number; elapsedMs?: number; finishedAt?: number };
        metadata?: import('@h3-video/shared/videoPresentation').MediaMetadata;
        firstFrameInfo?: import('@h3-video/shared/videoPresentation').FirstFrameInfo;
        id: string;
        number: number;
        title: string;
        promptId?: string;
        continuityFrom?: string;
        status: "pending" | "running" | "done" | "failed";
        url?: string;
        versions?: Array<{
            elapsedMs?: number;
            finishedAt?: number;
            metadata?: import('@h3-video/shared/videoPresentation').MediaMetadata;
            firstFrameInfo?: import('@h3-video/shared/videoPresentation').FirstFrameInfo;
            id: string;
            url: string;
            promptId?: string;
            createdAt: number;
            prompt: string;
            effectivePrompt?: string;
            model: string;
            params: Record<string, string | number>;
            referenceImageUrl?: string;
            source: "single" | "production";
        }>;
        selectedVersionId?: string;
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
        tailFrameSourceUrl?: string;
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
    const raw = response.clone();
    const payload = (await response.json().catch(() => undefined)) as
        | { code: number; data: T; message: string; errorCode?: string }
        | undefined;
    if (!response.ok) {
        const responseText = payload?.message ? "" : await raw.text().catch(() => "");
        const snippet = responseText.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 240);
        const message = payload?.message || (snippet ? `请求失败（HTTP ${response.status}）：${snippet}` : `请求失败（HTTP ${response.status}）`);
        const error = new Error(message) as Error & { status?: number; data?: unknown; errorCode?: string };
        error.status = response.status;
        error.data = payload?.data;
        error.errorCode = payload?.errorCode;
        throw error;
    }
    return payload?.data as T;
}

const json = (body: unknown, method = "POST"): RequestInit => ({
    method,
    headers: {"Content-Type": "application/json"},
    body: JSON.stringify(body),
});

export function getWorkspace() {
    return request<WorkspaceInfo>("/api/workspace");
}

export function getModelSettings() {
    return request<ModelSettings>("/api/settings/model");
}

export function saveModelSettings(baseUrl: string) {
    return request<Pick<ModelSettings, "baseUrl" | "configured">>("/api/settings/model", json({baseUrl}, "PUT"));
}

export function testModelConnection(baseUrl: string) {
    return request<ModelHealth>("/api/settings/model/test", json({baseUrl}));
}

export function listModelAdapters() {
    return request<ModelAdapterInfo[]>("/api/settings/adapters");
}

export function listModelProviders(taskType?: ModelTaskType) {
    return request<ModelProvider[]>(`/api/settings/providers${taskType ? `?taskType=${taskType}` : ""}`);
}

export function createModelProvider(input: Record<string, unknown>) {
    return request<ModelProvider>("/api/settings/providers", json(input));
}

export function updateModelProvider(id: string, input: Record<string, unknown>) {
    return request<ModelProvider>(`/api/settings/providers/${encodeURIComponent(id)}`, json(input, "PUT"));
}

export function deleteModelProvider(id: string) {
    return request<null>(`/api/settings/providers/${encodeURIComponent(id)}`, {method: "DELETE"});
}

export function listModels(taskType?: ModelTaskType, enabled = false) {
    const query = new URLSearchParams();
    if (taskType) query.set("taskType", taskType);
    if (enabled) query.set("enabled", "true");
    return request<ModelRecord[]>(`/api/settings/models${query.size ? `?${query}` : ""}`);
}

export function addProviderModel(providerId: string, input: Record<string, unknown>) {
    return request<ModelRecord>(`/api/settings/providers/${encodeURIComponent(providerId)}/models`, json(input));
}

export function updateModel(id: string, input: Record<string, unknown>) {
    return request<ModelRecord>(`/api/settings/models/${encodeURIComponent(id)}`, json(input, "PUT"));
}

export function deleteModel(id: string) {
    return request<null>(`/api/settings/models/${encodeURIComponent(id)}`, {method: "DELETE"});
}

export function getModelDefaults() {
    return request<ModelDefaults>("/api/settings/model-defaults");
}

export function saveModelDefaults(input: Partial<ModelDefaults>) {
    return request<ModelDefaults>("/api/settings/model-defaults", json(input, "PUT"));
}

export function probeProvider(input: Record<string, unknown>) {
    return request<ModelConnectionCheck>("/api/settings/providers/probe", json(input));
}

export function readProviderCatalog(input: Record<string, unknown>) {
    return request<Array<{ modelKey: string; displayName: string }>>("/api/settings/providers/catalog", json(input));
}

export function getModelSetup() {
    return request<{ completed: boolean; presets: ConnectionPreset[] }>("/api/settings/setup");
}

export function completeModelSetup() {
    return request<{ completed: boolean }>("/api/settings/setup/complete", json({}));
}

export function discoverLocalServices(taskType?: ModelTaskType) {
    return request<LocalServiceCheck[]>("/api/settings/setup/discover", json({taskType}));
}

export function saveSetupConnection(input: Record<string, unknown>) {
    return request<{
        provider: ModelProvider;
        model: ModelRecord;
        defaults: ModelDefaults;
        reusedProvider?: boolean;
        reusedModel?: boolean
    }>("/api/settings/setup/connection", json(input));
}

export type MediaJob = {
    jobId: string;
    clientRequestId: string;
    taskType: "image" | "video";
    modelId: string;
    status: string;
    createdAt: number;
    updatedAt?: number;
    runStartedAt?: number;
    elapsedMs?: number;
    finishedAt?: number;
    remoteJobId?: string;
    effectiveParams?: Record<string, unknown>;
    imageRequest?: ImageRequestInfo;
    imageRequests?: ImageRequestInfo[];
    imageProgress?: { completed: number; total: number };
    canCompleteImages?: boolean;
    imageResult?: ImageResultInfo;
    assets: Array<{ assetId: string; kind: string; url: string; mimeType: string; size: number }>;
    errorCode?: string;
    error?: string
};

export function submitMediaJob(input: Record<string, unknown>) {
    return request<MediaJob>("/api/model/jobs", json(input));
}

export type CanvasMediaPreview = {
    signature: string;
    taskType: 'image' | 'video';
    modelName: string;
    prompt: string;
    params: Record<string, unknown>;
    references: Array<{ url: string; name?: string; role: string }>;
    assetBindingSnapshot?: import('@h3-video/shared/canvasAssets').CanvasAssetSnapshot;
    videoInputCapability?: import('@h3-video/shared/canvasInputs').VideoInputCapability;
    videoReferenceNote?: string;
    characterReferenceNote?: string
};

export function previewCanvasMedia(input: Record<string, unknown>) {
    return request<CanvasMediaPreview>('/api/model/jobs/preview', json(input));
}

export function readMediaJob(id: string) {
    return request<MediaJob>(`/api/model/jobs/${encodeURIComponent(id)}`);
}

export function cancelMediaJob(id: string) {
    return request<MediaJob>(`/api/model/jobs/${encodeURIComponent(id)}/cancel`, json({}));
}

export function completeImageBatch(id: string) {
    return request<MediaJob>(`/api/model/jobs/${encodeURIComponent(id)}/complete-images`, json({}));
}

export function setWorkspace(root: string) {
    return request<WorkspaceInfo>("/api/workspace", json({root}, "PUT"));
}

export function browseDirectory(path?: string) {
    const query = path ? `?path=${encodeURIComponent(path)}` : "";
    return request<WorkspaceListing>(`/api/workspace/list${query}`);
}

export function createFolder(parent: string, name: string) {
    return request<{ path: string; name: string }>("/api/workspace/mkdir", json({parent, name}));
}

export function listProjects() {
    return request<Project[]>("/api/projects");
}

export type ImageCreationInput = {
    attachmentIds?: string[];
    useAttachmentImages?: boolean;
    requestId: string;
    prompt: string;
    modelId: string;
    directory: string;
    params: ImageParams
};

export function createImageProject(input: ImageCreationInput) {
    return request<ProjectDetail & { firstCanvas: ProjectCanvas }>("/api/image-projects", json(input));
}

export type CanvasCreationInput = { requestId: string; name: string; directory: string };

export function createCanvasProject(input: CanvasCreationInput) {
    return request<ProjectDetail & { firstCanvas: ProjectCanvas }>("/api/canvas-projects", {
        ...json(input),
        signal: AbortSignal.timeout(30_000)
    });
}

export function supplementNodePrompt(input: {prompt:string; textModelId:string}) {
    return request<{prompt:string; modelId:string; modelName:string}>('/api/text-prompt/supplement', json(input));
}

export function optimizeImageDescription(input: {
    attachmentIds?: string[];
    useAttachmentImages?: boolean;
    prompt: string;
    textModelId: string;
    ratio: string;
    background: string;
    options?: OptimizationOptions
}) {
    return request<OptimizedDescription>("/api/image-prompt/optimize", json(input));
}

export function optimizeVideoDescription(input: {
    attachmentIds?: string[];
    useAttachmentImages?: boolean;
    prompt: string;
    textModelId: string;
    options?: OptimizationOptions
}) {
    return request<OptimizedDescription>("/api/video-prompt/optimize", json(input));
}

export type ImageBatch = MediaJob & { createdAt: number; prompt: string; params: Record<string, string | number> };

export function submitImageJob(input: Record<string, unknown>) {
    return request<ImageBatch>('/api/model/image-jobs', json(input));
}

export function readImageHistory(projectId: string, canvasId: string, nodeId: string) {
    return request<ImageBatch[]>(`/api/model/image-history?${new URLSearchParams({projectId, canvasId, nodeId})}`);
}

export function createProject(name: string, initial?: {
    attachmentIds?: string[];
    originalPrompt: string;
    storyboard: unknown;
    autoGenerate?: boolean;
    directory?: string
}) {
    return request<ProjectDetail & { firstCanvas: ProjectCanvas }>("/api/projects", json({name, ...initial}));
}

export function getProduction(projectId: string) {
    return request<ProductionState | null>(`/api/projects/${encodeURIComponent(projectId)}/production`);
}

export function getVideoReworks(canvasId: string) {
    return request<import("@h3-video/shared/videoRework").VideoRework[]>(`/api/canvases/${encodeURIComponent(canvasId)}/video-reworks`);
}

export function getControlledVideos(canvasId: string) {
    return request<import('@h3-video/shared/generationTaskControls').ControlledVideoJob[]>(`/api/canvases/${encodeURIComponent(canvasId)}/task-controls`);
}

export function updateProduction(projectId: string, input: {
    canvasId?: string;
    shotId?: string;
    expectedUpdatedAt?: number;
    action: "start" | "pause" | "resume" | "retry" | "merge" | "remix" | "regenerate" | "stop";
}) {
    return request<ProductionState>(`/api/projects/${encodeURIComponent(projectId)}/production`, json(input));
}

export function getProject(id: string) {
    return request<ProjectDetail>(`/api/projects/${encodeURIComponent(id)}`);
}

export function openProject(id: string) {
    return request<ProjectDetail & { imported: number }>(`/api/projects/${encodeURIComponent(id)}/open`, json({}));
}

/** 显式登记并打开已有项目文件夹；普通文件夹只有 initialize=true 才会写入项目文件。 */
export function openProjectDirectory(directory: string, initialize = false) {
    return request<ProjectDetail & { imported: number }>("/api/projects/open", json({directory, initialize}));
}

export type ProjectImportCandidate = { name: string; directory: string };

export function importProjectsFromDirectory(directory: string, confirm = false, candidates?: ProjectImportCandidate[]) {
    return request<{
        importedProjects?: number;
        skippedProjects?: number;
        candidates?: ProjectImportCandidate[]
    }>("/api/projects/import-directory", json({directory, confirm, candidates}));
}

export function renameProject(id: string, name: string) {
    return request<ProjectDetail>(`/api/projects/${encodeURIComponent(id)}`, json({name}, "PATCH"));
}

export function deleteProject(id: string, files = false) {
    return request<null>(`/api/projects/${encodeURIComponent(id)}?files=${files}`, {method: "DELETE"});
}

export function createProjectCanvas(projectId: string, name?: string) {
    return request<{ id: string; name: string }>(
        `/api/projects/${encodeURIComponent(projectId)}/canvases`,
        json({name}),
    );
}

export function deleteCanvas(canvasId: string) {
    return request<null>(`/api/canvases/${encodeURIComponent(canvasId)}`, {method: "DELETE"});
}

export function formatTime(value: number) {
    return value
        ? new Intl.DateTimeFormat("zh-CN", {
            month: "short",
            day: "numeric",
            hour: "2-digit",
            minute: "2-digit"
        }).format(value)
        : "尚未编辑";
}
