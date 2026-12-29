export type GenerationStage = "preparing" | "sampling" | "decoding" | "saving";
export type GenerationStatus =
    "submitting"
    | "queued"
    | "running"
    | "checking"
    | "saving"
    | "succeeded"
    | "failed"
    | "cancelled"
    | "paused"
    | "stopping"
    | "detached"
    | "blocked";
export type GenerationProgress = {
    stage?: GenerationStage;
    nodeId?: string;
    step?: number;
    total?: number;
    lastProgressAt?: number;
    events: Array<{ at: number; message: string }>;
};
export type GenerationFailureDetails = {
    providerStatus: string;
    providerCode?: string;
    reason?: string;
    remoteJobId: string;
    reportedAt: number;
};
export type GenerationTask = {
    id: string;
    kind: "video" | "production";
    projectId: string;
    projectName: string;
    canvasId: string;
    nodeId?: string;
    title: string;
    modelName: string;
    status: GenerationStatus;
    stageLabel: string;
    createdAt: number;
    updatedAt: number;
    finishedAt?: number;
    checkedAt?: number;
    progress?: GenerationProgress;
    remoteJobId?: string;
    referenceUrl?: string;
    outputUrl?: string;
    duration?: number;
    fps?: number;
    ratio?: string;
    completedShots?: number;
    totalShots?: number;
    currentShot?: number;
    providerName?: string;
    supportsStepProgress?: boolean;
    canRetry?: boolean;
    canStop?: boolean;
    canContinue?: boolean;
    canClose?: boolean;
    projectMissing?: boolean;
    canOpenCanvas?: boolean;
    stopMode?: "cancel" | "detach";
    controlBusy?: string;
    controlError?: string;
    closeRequested?: boolean;
    closed?: boolean;
    errorCode?: string;
    failureMessage?: string;
    failureDetails?: GenerationFailureDetails;
    error?: string;
};
export type GenerationService = {
    name: string;
    connected: boolean;
    checkedAt: number;
    running: number;
    queued: number;
    externalRunning: number;
    ramTotal?: number;
    ramFree?: number;
    devices?: Array<{ name: string; total: number; free: number }>;
};
export type GenerationOverview = { tasks: GenerationTask[]; services: GenerationService[]; checkedAt: number };
export const activeGenerationStatuses = new Set<GenerationStatus>(["submitting", "queued", "running", "checking", "saving", "stopping"]);
export const isCurrentGenerationTask = (task: Pick<GenerationTask, "status">) => activeGenerationStatuses.has(task.status) || task.status === "paused" || task.status === "blocked";
export const generationStageLabels: Record<GenerationStage, string> = {
    preparing: "准备素材与模型", sampling: "生成画面", decoding: "解码音视频", saving: "保存结果",
};
export const generationStatusLabels: Record<GenerationStatus, string> = {
    blocked: "待处理",
    submitting: "正在提交",
    queued: "排队中",
    running: "执行中",
    checking: "状态待确认",
    saving: "保存中",
    succeeded: "已完成",
    failed: "生成失败",
    cancelled: "已取消",
    paused: "已暂停",
    stopping: "正在停止",
    detached: "已停止跟踪",
};
