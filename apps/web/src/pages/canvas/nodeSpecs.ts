import type {Component} from "vue";
import {markRaw} from "vue";
import {
    IconBox,
    IconFileText,
    IconFileUnknown,
    IconMovie,
    IconMusic,
    IconPhoto,
    IconTextSize,
    IconVideo,
    IconWand,
} from "@tabler/icons-vue";

/** 画布里的节点种类。canvasGroup 只由「打组」创建，不出现在添加菜单里。 */
export type NodeType =
    "text"
    | "storyboardShot"
    | "image"
    | "video"
    | "audio"
    | "file"
    | "frameAnalysis"
    | "videoMerge"
    | "imageGeneration"
    | "videoGeneration"
    | "unknown"
    | "canvasGroup";
export type DataType = "text" | "image" | "video" | "audio" | "file";
export type NodeStatus = "idle" | "running" | "done" | "failed";
export type PromptSyncStatus = "synced" | "stale";

export type VideoVersion = {
    runStartedAt?: number;
    elapsedMs?: number;
    finishedAt?: number;
    metadata?: import('@h3-video/shared/videoPresentation').MediaMetadata;
    firstFrameInfo?: import('@h3-video/shared/videoPresentation').FirstFrameInfo;
    reviewRework?: import("@h3-video/shared/videoRework").ReviewReworkOrigin;
    id: string;
    url: string;
    promptId?: string;
    modelId?: string;
    jobId?: string;
    clientRequestId?: string;
    resultAssets?: Array<{ assetId: string; kind: string; url: string; mimeType: string; size: number }>;
    createdAt: number;
    prompt: string;
    effectivePrompt?: string;
    model: string;
    params: Record<string, string | number>;
    referenceImageUrl?: string;
    lastFrameImageUrl?: string;
    source: "single" | "production";
};

export type PendingVideoVersion = {
    prompt: string;
    effectivePrompt: string;
    model: string;
    params: Record<string, string | number>;
    referenceImageUrl?: string;
    lastFrameImageUrl?: string;
};

export type H3NodeData = {
    jobTiming?: import('@h3-video/shared/generationTiming').GenerationTiming;
    reworkTiming?: import('@h3-video/shared/generationTiming').GenerationTiming;
    reworkStatus?: string;
    agentSection?: import('@h3-video/shared/agentLayout').LayoutSection;
    scene?: string;
    layoutMode?: 'auto' | 'manual';
    layoutVersion?: number;
    layoutSize?: { width: number; height: number };
    layoutCollapsed?: boolean;
    videoFit?: import('@h3-video/shared/videoPresentation').VideoFit;
    cropX?: number;
    cropY?: number;
    outputRatio?: string;
    outputResolution?: string;
    mediaMetadata?: import('@h3-video/shared/videoPresentation').MediaMetadata;
    firstFrameInfo?: import('@h3-video/shared/videoPresentation').FirstFrameInfo;
    deliveryOutput?: import('@h3-video/shared/videoPresentation').VideoOutput;
    agentOutput?: import('@h3-video/shared/videoPresentation').VideoOutput;
    needsUpdate?: boolean;
    locked?: boolean;
    /** Shared assistant assets used by this ordinary shot or image generator. */
    assetIds?: string[];
    characterLooks?: import('@h3-video/shared/agentProject').AgentCharacterLook[];
    /** Image/video versions retain the asset selection used at submission. */
    assetBindingSignature?: string;
    assetBindingSourceNodeId?: string;
    assetNeedsUpdate?: boolean;
    assetBindingIssues?: string[];
    agentManaged?: boolean;
    agentKind?: string;
    targetId?: string;
    taskStatus?: string;
    readStatus?: string;
    selectedTaskId?: string;
    modelName?: string;
    versions?: { id: string; url: string; createdAt: number }[];
    assetKind?: string;
    parentId?: string;
    attachmentId?: string;
    attachmentUrl?: string;
    imageEdit?: { sourceUrl: string; maskUrl: string; mode: 'inpaint' | 'expand' };
    referenceMode?: 'live' | 'fixed';
    referenceOrder?: string[];
    selectedImageAssetId?: string;
    taskControlRunning?: boolean;
    reviewReworkRunning?: boolean;
    imageBatches?: import('../../api/workspace').ImageBatch[];
    imagePendingInput?: Record<string, unknown>;
    videoPendingInput?: Record<string, unknown>;
    sourceImageAssetId?: string;
    sourceImageJobId?: string;
    sourceImageTiming?: import('@h3-video/shared/generationTiming').GenerationTiming;
    label: string;
    modelId?: string;
    jobId?: string;
    jobStatus?: string;
    clientRequestId?: string;
    resultAssets?: Array<{ assetId: string; kind: string; url: string; mimeType: string; size: number }>;
    status?: NodeStatus;
    text?: string;
    prompt?: string;
    url?: string;
    /** 媒体工具生成的来源视频，用于在拉片分析节点中回溯或继续截取。 */
    sourceVideoUrl?: string;
    /** 拉片分析得到的镜头切换时间点（秒）。 */
    analysisPoints?: Array<{ time: number; label: string; frameUrl?: string; frameName?: string }>;
    /** 用户手动触发 AI 拉片分析后的结果。 */
    aiAnalysis?: {
        summary: string;
        shots: Array<{ time?: number; description: string; camera?: string; text?: string }>;
        modelId: string;
        modelName: string;
    };
    parentOperationId?: string;
    /** 派生结果节点回溯到的来源节点（例如拉片分析继续截帧）。 */
    mediaSourceNodeId?: string;
    /** 媒体工具处理中，用于禁用重复触发。 */
    mediaToolRunning?: boolean;
    promptId?: string;
    /** 单镜头的全部已完成结果；url 始终指向当前选中的最终版本。 */
    videoVersions?: VideoVersion[];
    selectedVideoVersionId?: string;
    /** 单镜任务提交时的参数快照，用于任务完成后生成可追溯的历史版本。 */
    pendingVideoVersion?: PendingVideoVersion;
    mediaName?: string;
    model?: string;
    params?: Record<string, string | number>;
    message?: string;
    color?: string;
    opacity?: number;
    width?: number;
    height?: number;
    originalType?: string;
    storyboardId?: string;
    shotId?: string;
    script?: string;
    videoPrompt?: string;
    sourcePrompt?: string;
    camera?: string;
    narration?: string;
    narrationRole?: string;
    voiceType?: "旁白" | "台词" | "";
    duration?: number;
    targetDuration?: number;
    modelDuration?: number;
    durationSource?: "user" | "ai";
    subtitle?: string;
    screenText?: string;
    overlayText?: string;
    audioCue?: string;
    transition?: string;
    shotNumber?: number;
    storyBeat?: string;
    startState?: string;
    action?: string;
    endState?: string;
    continuityFrom?: string;
    continuityNotes?: string;
    effectiveVideoPrompt?: string;
    storyBible?: { premise: string; characters: string; setting: string; visualRules: string };
    promptSyncStatus?: PromptSyncStatus;
    visualContinuity?: "text" | "reference" | "tailFrame";
    projectId?: string;
    canvasId?: string;
    totalShots?: number;
    /** 成片镜头的稳定顺序；不再用多条视频连线推断。 */
    shotOrder?: string[];
    /** 分镜规划时的全片目标时长，用于时间线偏差提示。 */
    timelineTargetDuration?: number;
    timelineDurationMode?: 'approximate' | 'strict';
    timelineDurationMin?: number;
    timelineDurationMax?: number;
    /** 最近一次已同步到画布的制作状态时间，防止轮询覆盖用户之后的本地选片。 */
    productionUpdatedAt?: number;
    audioPlan?: { bgm: string; ambience: string; voice: string; subtitleStyle: string };
    progress?: number;
    productionManaged?: boolean;
    referenceImageUrl?: string;
    lastFrameImageUrl?: string;
    referenceImageName?: string;
    /** 不可变首帧快照的来源；快照本身仍由 referenceImageUrl 提交给模型。 */
    referenceSourceType?: "imageNode" | "tailFrame" | "legacy";
    referenceImageSourceNodeId?: string;
    referenceImageSourceShotId?: string;
    referenceImageSourceUrl?: string;
    referenceImageSourceName?: string;
    referenceImageLockedAt?: number;
    referenceLockPending?: boolean;
    /** 当前镜头输出视频提取出的尾帧，供后一镜作为候选。 */
    tailFrameUrl?: string;
    tailFrameCreatedAt?: number;
    tailFrameSourceUrl?: string;
    tailFrameError?: string;
    tailFrameCandidateUrl?: string;
    tailFrameCandidateName?: string;
    tailFrameCandidateFromShotId?: string;
    tailFrameCandidateFromShotNumber?: number;
    tailFrameCandidateCreatedAt?: number;
    tailFrameCandidateError?: string;
};

export type PortSpec = { id: string; label: string; dataType: DataType };

export type NodeSpec = {
    label: string;
    description: string;
    category: "素材" | "生成";
    icon: Component;
    inputs: PortSpec[];
    outputs: PortSpec[];
    defaults: () => H3NodeData;
    width: number;
    resizable: boolean;
    menu: boolean;
};

export const nodeSpecs: Record<NodeType, NodeSpec> = {
    videoMerge: {
        label: "成片输出",
        description: "单镜头直接输出，多镜头按分镜顺序合并",
        category: "生成",
        icon: markRaw(IconMovie),
        inputs: [],
        outputs: [{id: "video", label: "成片视频", dataType: "video"}],
        defaults: () => ({label: "成片输出", status: "idle"}),
        width: 300,
        resizable: false,
        menu: false,
    },
    text: {
        label: "文本",
        description: "编写提示词、脚本或旁白",
        category: "素材",
        icon: markRaw(IconTextSize),
        inputs: [],
        outputs: [{id: "text", label: "文本", dataType: "text"}],
        defaults: () => ({label: "文本", status: "idle", text: ""}),
        width: 220,
        resizable: true,
        menu: true,
    },
    storyboardShot: {
        label: "分镜脚本",
        description: "已确认的镜头脚本",
        category: "素材",
        icon: markRaw(IconTextSize),
        inputs: [],
        outputs: [{id: "text", label: "镜头脚本", dataType: "text"}],
        defaults: () => ({label: "分镜脚本", status: "idle", script: "", camera: "", narration: "", duration: 5}),
        width: 240,
        resizable: false,
        menu: false,
    },
    image: {
        label: "图片",
        description: "导入参考图或角色设定图",
        category: "素材",
        icon: markRaw(IconPhoto),
        inputs: [],
        outputs: [{id: "image", label: "图片", dataType: "image"}],
        defaults: () => ({label: "图片", status: "idle"}),
        width: 240,
        resizable: true,
        menu: true,
    },
    video: {
        label: "视频",
        description: "导入已有视频素材",
        category: "素材",
        icon: markRaw(IconVideo),
        inputs: [],
        outputs: [{id: "video", label: "视频", dataType: "video"}],
        defaults: () => ({label: "视频", status: "idle"}),
        width: 240,
        resizable: true,
        menu: true,
    },
    audio: {
        label: "音频",
        description: "导入音频素材，或保存视频提取的声音",
        category: "素材",
        icon: markRaw(IconMusic),
        inputs: [],
        outputs: [{id: "audio", label: "音频", dataType: "audio"}],
        defaults: () => ({label: "音频", status: "idle"}),
        width: 256,
        resizable: true,
        menu: true,
    },
    file: {
        label: "文件",
        description: "媒体工具生成的文件",
        category: "素材",
        icon: markRaw(IconFileText),
        inputs: [],
        outputs: [{id: "file", label: "文件", dataType: "file"}],
        defaults: () => ({label: "文件", status: "idle"}),
        width: 240,
        resizable: false,
        menu: false,
    },
    frameAnalysis: {
        label: "拉片分析",
        description: "视频镜头切换点与时间线",
        category: "生成",
        icon: markRaw(IconMovie),
        inputs: [],
        outputs: [{id: "text", label: "镜头时间线", dataType: "text"}],
        defaults: () => ({label: "拉片分析", status: "idle", analysisPoints: []}),
        width: 300,
        resizable: true,
        menu: false,
    },
    imageGeneration: {
        label: "图片生成",
        description: "用文本和参考图生成画面",
        category: "生成",
        icon: markRaw(IconWand),
        inputs: [
            {id: "prompt", label: "提示词", dataType: "text"},
            {id: "reference", label: "参考图", dataType: "image"},
        ],
        outputs: [{id: "image", label: "图片", dataType: "image"}],
        defaults: () => ({
            label: "图片生成",
            referenceMode: 'live',
            status: "idle",
            prompt: "",
            params: {ratio: "1:1", resolution: "720p", count: 1, background: "auto"},
        }),
        width: 300,
        resizable: false,
        menu: true,
    },
    videoGeneration: {
        label: "视频生成",
        description: "用文本提示词和可选首尾帧生成视频",
        category: "生成",
        icon: markRaw(IconMovie),
        inputs: [
            {id: "prompt", label: "提示词", dataType: "text"},
            {id: "image", label: "首尾帧", dataType: "image"},
        ],
        outputs: [{id: "video", label: "视频", dataType: "video"}],
        defaults: () => ({
            label: "视频生成",
            referenceMode: 'live',
            videoFit: 'cover',
            status: "idle",
            prompt: "",
            params: {ratio: "16:9", duration: 5, fps: 24, resolution: 'model-default'},
        }),
        width: 280,
        resizable: false,
        menu: true,
    },
    unknown: {
        label: "外部节点",
        description: "来自其他版本或插件的节点，暂不支持编辑",
        category: "素材",
        icon: markRaw(IconFileUnknown),
        inputs: [],
        outputs: [],
        defaults: () => ({label: "外部节点", status: "idle"}),
        width: 240,
        resizable: false,
        menu: false,
    },
    canvasGroup: {
        label: "分组",
        description: "把相关节点收进一个分组",
        category: "素材",
        icon: markRaw(IconBox),
        inputs: [],
        outputs: [],
        defaults: () => ({label: "分组", color: "#808080", opacity: 25}),
        width: 320,
        resizable: false,
        menu: false,
    },
};

export type MenuSpec = NodeSpec & { type: NodeType };

export const menuSpecs: MenuSpec[] = (Object.keys(nodeSpecs) as NodeType[])
    .filter((type) => nodeSpecs[type].menu)
    .map((type) => ({type, ...nodeSpecs[type]}));

export const nodeMenuGroups = ["素材", "生成"] as const;

export function specOf(type: string | undefined): NodeSpec | undefined {
    return type ? nodeSpecs[type as NodeType] : undefined;
}

import {isTypeCompatible} from '@h3-video/shared/canvasContract';
export {isTypeCompatible};

/** 端口按所在节点与方向查找，用于连线校验与菜单过滤。 */
export function findPort(type: string | undefined, handleId: string | undefined, kind: "source" | "target"): PortSpec | undefined {
    const spec = specOf(type);
    if (!spec) return undefined;
    const ports = kind === "source" ? spec.outputs : spec.inputs;
    return ports.find((port) => port.id === handleId) ?? ports[0];
}

export function nodeHandles(type: string | undefined, kind: "source" | "target") {
    const spec = specOf(type);
    if (!spec) return [];
    return (kind === "source" ? spec.outputs : spec.inputs).map((port) => ({
        id: port.id,
        type: kind,
        dataType: port.dataType,
        label: port.label,
    }));
}

export function acceptsSource(type: string | undefined, dataType: DataType) {
    return specOf(type)?.inputs.some((port) => isTypeCompatible(dataType, port.dataType)) ?? false;
}

export function providesType(type: string | undefined, dataType: DataType) {
    return specOf(type)?.outputs.some((port) => isTypeCompatible(port.dataType, dataType)) ?? false;
}

/** 从某个端口拖线时，只保留能接上的节点。 */
export function filterTargets(handle: { type: "source" | "target"; nodeType: string; handleId: string }): MenuSpec[] {
    const port = findPort(handle.nodeType, handle.handleId, handle.type);
    if (!port) return [];
    return menuSpecs.filter((item) =>
        handle.type === "source" ? acceptsSource(item.type, port.dataType) : providesType(item.type, port.dataType),
    );
}

export const statusText: Record<NodeStatus, string> = {
    idle: "待运行",
    running: "运行中",
    done: "已完成",
    failed: "失败",
};
