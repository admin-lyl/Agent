import {spawn} from "node:child_process";
import {createHash, randomUUID} from "node:crypto";
import {createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync} from "node:fs";
import {copyFile, mkdir, rm, writeFile} from "node:fs/promises";
import {dirname, join, resolve} from "node:path";
import {Readable} from "node:stream";
import {pipeline} from "node:stream/promises";
import {createH3Client, type ComfyFile, type GenerateVideoInput, type VideoJobState} from "../models/h3Client";
import {composeVideoPrompt, type VideoContinuity} from "../storyboard/videoPrompt";
import {writeCanvasDocument} from "../project/workspace";
import type {createModelMedia} from "../models/modelMedia";
import type {CanvasService} from '../canvas/canvasService';
import type {CanvasGenerationInputs} from '../canvas/generationInputs';
import {readProjectAsset} from "../project/projectAssets";
import {generationInputs, type InputEdge, type ImageReference} from "@h3-video/shared/canvasInputs";
import {framingFilters, probeMedia} from '../media/mediaMetadata';
import {
    defaultVideoOutput,
    ratioMismatch,
    type FirstFrameInfo,
    type MediaMetadata,
    type VideoFraming,
    type VideoFit
} from '@h3-video/shared/videoPresentation';
import {targetDimensions} from '@h3-video/shared/resolutionProfiles';
import {reviewDurations, type DurationReview} from '@h3-video/shared/videoDuration';
import type {DurationSettings} from '@h3-video/shared/durationPlanning';

export type ProductionShot = {
    locked?: boolean;
    framing?: VideoFraming;
    metadata?: MediaMetadata;
    firstFrameInfo?: FirstFrameInfo;
    subtitle?: string;
    id: string;
    nodeId?: string;
    modelId?: string;
    jobId?: string;
    jobTiming?: { runStartedAt?: number; elapsedMs?: number; finishedAt?: number };
    previousJobIds?: string[];
    assetBindingSignature?: string;
    abandonedPromptIds?: string[];
    clientRequestId?: string;
    number: number;
    title: string;
    input: GenerateVideoInput;
    basePrompt?: string;
    continuityFrom?: string;
    /** 镜头在最终成片中保留的时长；input.duration 是模型实际生成档位。 */
    targetDuration?: number;
    referenceImageUrl?: string;
    lastFrameImageUrl?: string;
    referenceImageName?: string;
    lastFrame?: ImageReference;
    referenceSourceType?: "imageNode" | "tailFrame" | "legacy";
    referenceImageSourceNodeId?: string;
    referenceImageSourceShotId?: string;
    referenceImageSourceUrl?: string;
    referenceImageSourceName?: string;
    referenceImageLockedAt?: number;
    visualContinuity?: "text" | "reference" | "tailFrame";
    tailFrameUrl?: string;
    tailFrameCreatedAt?: number;
    tailFrameSourceUrl?: string;
    tailFrameError?: string;
    status: "pending" | "running" | "done" | "failed";
    promptId?: string;
    /** Persisted before submission; an ambiguous HTTP response must never allow duplicate submission. */
    submissionUncertain?: boolean;
    file?: ComfyFile;
    url?: string;
    versions?: VideoVersion[];
    selectedVersionId?: string;
    error?: string;
};

export type VideoVersion = {
    jobId?: string;
    runStartedAt?: number;
    elapsedMs?: number;
    finishedAt?: number;
    metadata?: MediaMetadata;
    firstFrameInfo?: FirstFrameInfo;
    reviewRework?: import("@h3-video/shared/videoRework").ReviewReworkOrigin;
    id: string;
    url: string;
    promptId?: string;
    createdAt: number;
    prompt: string;
    effectivePrompt?: string;
    model: string;
    params: Record<string, string | number>;
    referenceImageUrl?: string;
    lastFrameImageUrl?: string;
    source: "single" | "production";
};

export type ProductionState = {
    durationSettings?: DurationSettings;
    durationReview?: DurationReview;
    videoFit?: VideoFit;
    agentOutput?: { width: number; height: number; fps: number };
    canvasScope?: { shotIds: string[]; mergeNodeId: string };
    stopDetached?: boolean;
    projectId: string;
    canvasId: string;
    title: string;
    status: "queued" | "generating" | "checking" | "stopping" | "paused" | "merging" | "done" | "failed";
    progress: number;
    stage: string;
    shots: ProductionShot[];
    /** When set, this run creates one new take only; it must not merge the film. */
    regenerateShotId?: string;
    merge: { status: "pending" | "running" | "done" | "failed"; output?: string; error?: string };
    createdAt: number;
    updatedAt: number;
    error?: string;
};

type ProjectRef = { id: string; name: string; directory: string };
type CanvasRef = { id: string; file: string };
type CanvasDocument = {
    nodes?: Array<{ id?: string; type?: string; data?: Record<string, unknown> }>;
    meta?: Record<string, unknown>;
    [key: string]: unknown
};
type StoryboardMetadata = {
    title?: string;
    ratio?: string;
    videoResolution?: string;
    storyBible?: Record<string, unknown>;
    shots?: Array<Record<string, unknown>>;
};
type VideoOutputClient = Pick<ReturnType<typeof createH3Client>, "output">;

class StopRequested extends Error {
    constructor() {
        super("制作已停止");
        this.name = "StopRequested";
    }
}

const sleep = (ms: number, signal?: AbortSignal) => new Promise<void>((resolveDelay, rejectDelay) => {
    if (signal?.aborted) return rejectDelay(signal.reason ?? new StopRequested());
    const onAbort = () => {
        clearTimeout(timer);
        rejectDelay(signal?.reason ?? new StopRequested());
    };
    const timer = setTimeout(() => {
        signal?.removeEventListener("abort", onAbort);
        resolveDelay();
    }, ms);
    signal?.addEventListener("abort", onAbort, {once: true});
});
const productionFile = (project: ProjectRef) => join(project.directory, "production.json");
const finalOutputFile = (project: ProjectRef) => join(project.directory, "production", "final.mp4");
const productionPosterFile = (project: ProjectRef) => join(project.directory, "production", "poster.png");
type OutputMetadata = { sourceMtime: number; width: number; height: number; duration: number; hasAudio?: boolean };
const outputMetadataFile = (project: ProjectRef) => join(project.directory, "production", "media.json");

function greatestCommonDivisor(left: number, right: number): number {
    return right ? greatestCommonDivisor(right, left % right) : left;
}

async function probeOutput(source: string): Promise<Omit<OutputMetadata, "sourceMtime">> {
    const useWsl = process.platform === "win32" && !process.env.FFMPEG_PATH;
    const command = useWsl ? "wsl.exe" : process.env.FFPROBE_PATH || (process.env.FFMPEG_PATH ? join(dirname(process.env.FFMPEG_PATH), process.platform === "win32" ? "ffprobe.exe" : "ffprobe") : "ffprobe");
    const probeArgs = ["-v", "error", "-show_entries", "stream=codec_type,width,height,duration:format=duration", "-of", "json", useWsl ? wslPath(source) : source];
    const args = useWsl ? [...(process.env.H3_WSL_DISTRO ? ["-d", process.env.H3_WSL_DISTRO] : []), "-u", process.env.H3_WSL_USER || "h3", "--exec", "ffprobe", ...probeArgs] : probeArgs;
    const raw = await new Promise<string>((resolveProbe, rejectProbe) => {
        const child = spawn(command, args, {windowsHide: true, stdio: ["ignore", "pipe", "ignore"], timeout: 30_000});
        let output = "";
        child.stdout.on("data", chunk => {
            output += String(chunk);
        });
        child.once("error", rejectProbe);
        child.once("close", code => code === 0 ? resolveProbe(output) : rejectProbe(new Error("读取成片信息失败")));
    });
    const data = JSON.parse(raw);
    const video = data.streams?.find((stream: any) => stream.codec_type === 'video');
    const width = Number(video?.width), height = Number(video?.height),
        duration = Number(video?.duration || data.format?.duration);
    if (!(width > 0 && height > 0 && duration > 0)) throw new Error("成片信息不完整");
    return {
        width,
        height,
        duration,
        hasAudio: data.streams?.some((stream: any) => stream.codec_type === 'audio') || false
    };
}

function tailFrameFile(project: ProjectRef, shotId: string) {
    const safeId = /^[a-zA-Z0-9_-]{1,128}$/.test(shotId)
        ? shotId
        : createHash("sha256").update(shotId).digest("hex").slice(0, 32);
    return join(project.directory, "production", "tail-frames", `${safeId}.png`);
}

function isSqliteBusyError(error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return /database is locked|SQLITE_BUSY/i.test(message);
}

function safeReadJson<T>(file: string): T | null {
    try {
        return JSON.parse(readFileSync(file, "utf8")) as T;
    } catch {
        return null;
    }
}

function wslPath(file: string) {
    const absolute = resolve(file).replace(/\\/g, "/");
    const match = absolute.match(/^([a-zA-Z]):\/(.*)$/);
    return match ? "/mnt/" + match[1]!.toLowerCase() + "/" + match[2] : absolute;
}

function escapeConcatPath(file: string) {
    return file.replace(/'/g, "'\\''");
}

async function executeFfmpeg(ffmpegArgs: string[], operation: string, signal?: AbortSignal) {
    signal?.throwIfAborted();
    const direct = process.env.FFMPEG_PATH;
    const useWsl = process.platform === "win32" && !direct;
    const command = useWsl ? "wsl.exe" : direct || "ffmpeg";
    const args = useWsl
        ? [...(process.env.H3_WSL_DISTRO ? ["-d", process.env.H3_WSL_DISTRO] : []), "-u", process.env.H3_WSL_USER || "h3", "--exec", "ffmpeg", ...ffmpegArgs]
        : ffmpegArgs;
    await new Promise<void>((resolveRun, rejectRun) => {
        const child = spawn(command, args, {windowsHide: true, stdio: ["pipe", "ignore", "pipe"]});
        let errorText = "";
        let stopped = false;
        let killTimer: ReturnType<typeof setTimeout> | undefined;
        const cleanup = () => {
            signal?.removeEventListener("abort", stopChild);
            if (killTimer) clearTimeout(killTimer);
        };
        const stopChild = () => {
            stopped = true;
            child.stdin.write("q\n", () => child.stdin.end());
            // Killing wsl.exe alone cannot confirm Linux FFmpeg exited. Wait for its real exit.
            if (!useWsl) killTimer = setTimeout(() => {
                if (child.exitCode === null) child.kill();
            }, 2_000);
        };
        if (signal?.aborted) stopChild(); else signal?.addEventListener("abort", stopChild, {once: true});
        child.stdin.on("error", () => { /* FFmpeg may close stdin while finishing. */
        });
        child.stderr.on("data", (chunk) => {
            errorText = (errorText + String(chunk)).slice(-6000);
        });
        child.once("error", (error) => {
            cleanup();
            rejectRun(error);
        });
        child.once("close", (code) => {
            cleanup();
            if (stopped) rejectRun(new StopRequested());
            else if (code === 0) resolveRun();
            else rejectRun(new Error(`FFmpeg ${operation}失败（退出码 ${code}）：${errorText.slice(-1800)}`));
        });
    });
}

async function runFfmpeg(listFile: string, target: string, signal?: AbortSignal) {
    const useWsl = process.platform === "win32" && !process.env.FFMPEG_PATH;
    await executeFfmpeg(["-y", "-f", "concat", "-safe", "0", "-i", useWsl ? wslPath(listFile) : listFile, "-c", "copy", "-movflags", "+faststart", useWsl ? wslPath(target) : target], "合并", signal);
}

async function trimShot(source: string, target: string, duration: number, signal?: AbortSignal, output?: ProductionState['agentOutput'], subtitle?: string, framing?: VideoFraming) {
    const useWsl = process.platform === "win32" && !process.env.FFMPEG_PATH;
    let filters: string[] = [], audioSource = '0:a?';
    if (output) {
        const info = await probeOutput(source);
        // Providers can return a few frames less than requested. Fill only a bounded
        // rounding gap; larger shortfalls still need an explicit timeline edit.
        if (info.duration + 0.25 < duration) throw new Error(`镜头实际时长 ${info.duration.toFixed(2)} 秒，短于需要的 ${duration} 秒；可缩短本镜、调整相邻镜头或重新生成，已完成视频会保留`);
        filters = [...framingFilters(output.width, output.height, framing), `fps=${output.fps}`, 'tpad=stop_mode=clone:stop_duration=0.25'];
        if (subtitle?.trim()) {
            const file = target + '.ass';
            const text = subtitle.replace(/\\/g, '\\\\').replace(/[{}]/g, '').replace(/\r?\n/g, '\\N');
            const fontSize = Math.round(output.height * 0.033);
            await writeFile(file, `[Script Info]\nScriptType: v4.00+\nPlayResX: ${output.width}\nPlayResY: ${output.height}\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\nStyle: Default,Noto Sans CJK SC,${fontSize},&H00FFFFFF,&H00FFFFFF,&H00202020,&H80000000,0,0,0,0,100,100,0,0,1,2,0,2,30,30,${Math.round(output.height * 0.07)},1\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:00.00,0:10:00.00,Default,,0,0,0,,${text}\n`, 'utf8');
            const path = (useWsl ? wslPath(file) : file.replaceAll('\\', '/')).replaceAll(':', '\\:').replaceAll("'", "'\\''");
            filters.push(`subtitles=filename='${path}'`);
        }
        audioSource = info.hasAudio ? '0:a:0' : '1:a:0';
    }
    const ffmpegArgs = [
        "-y", "-i", useWsl ? wslPath(source) : source,
        ...(output ? ['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo'] : []),
        "-t", String(Math.max(0.1, duration)),
        "-map", "0:v:0", "-map", audioSource,
        ...(filters.length ? ['-vf', filters.join(','), '-af', 'apad=pad_dur=0.25', '-pix_fmt', 'yuv420p', '-ac', '2'] : []),
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "18",
        "-c:a", "aac", "-ar", "48000", "-movflags", "+faststart",
        useWsl ? wslPath(target) : target,
    ];
    await executeFfmpeg(ffmpegArgs, "裁剪", signal);
}

function publicVideoUrl(projectId: string, file: ComfyFile) {
    const query = new URLSearchParams({
        filename: file.filename,
        subfolder: file.subfolder ?? "",
        type: file.type ?? "output"
    });
    return `/api/model/output?${query.toString()}&project=${encodeURIComponent(projectId)}`;
}

function comfyFileFromUrl(value: unknown): ComfyFile | undefined {
    if (typeof value !== "string") return undefined;
    try {
        const url = new URL(value, "http://localhost");
        if (url.pathname !== "/api/model/output") return undefined;
        const filename = url.searchParams.get("filename");
        if (!filename || !/\.(mp4|webm|mov|mkv)$/i.test(filename)) return undefined;
        return {
            filename,
            subfolder: url.searchParams.get("subfolder") || "",
            type: url.searchParams.get("type") || "output"
        };
    } catch {
        return undefined;
    }
}

function projectOutputPath(value: unknown, projectId?: string) {
    if (typeof value !== "string") return undefined;
    try {
        const url = new URL(value, "http://localhost");
        const match = url.pathname.match(/^\/api\/projects\/([^/]+)\/assets$/);
        const path = url.searchParams.get("path");
        if (!match || !path || projectId && decodeURIComponent(match[1]!) !== projectId) return undefined;
        return path;
    } catch {
        return undefined;
    }
}

function isProjectOutputUrl(value: unknown) {
    return !!projectOutputPath(value);
}

function videoVersionsFrom(value: unknown): VideoVersion[] {
    if (!Array.isArray(value)) return [];
    const seen = new Set<string>();
    const versions: VideoVersion[] = [];
    for (const item of value) {
        if (!item || typeof item !== "object") continue;
        const record = item as Record<string, unknown>;
        const id = String(record.id || "").trim();
        const url = String(record.url || "").trim();
        if (!id || !url || seen.has(id) || (!comfyFileFromUrl(url) && !isProjectOutputUrl(url))) continue;
        seen.add(id);
        versions.push({
            id, url,
            ...(typeof record.jobId === 'string' ? {jobId: record.jobId} : {}),
            ...(typeof record.promptId === "string" ? {promptId: record.promptId} : {}),
            createdAt: Number(record.createdAt) || Date.now(),
            ...(Number.isFinite(record.elapsedMs) ? {
                elapsedMs: Number(record.elapsedMs),
                finishedAt: Number(record.finishedAt) || undefined
            } : {}),
            prompt: String(record.prompt || ""),
            ...(typeof record.effectivePrompt === "string" ? {effectivePrompt: record.effectivePrompt} : {}),
            model: String(record.model || "minimax-h3-local"),
            params: record.params && typeof record.params === "object" ? record.params as Record<string, string | number> : {},
            ...(record.metadata ? {metadata: record.metadata as MediaMetadata} : {}),
            ...(record.firstFrameInfo ? {firstFrameInfo: record.firstFrameInfo as FirstFrameInfo} : {}),
            ...(typeof record.referenceImageUrl === "string" ? {referenceImageUrl: record.referenceImageUrl} : {}),
            ...(typeof record.lastFrameImageUrl === "string" ? {lastFrameImageUrl: record.lastFrameImageUrl} : {}),
            source: record.source === "single" ? "single" : "production",
            ...(record.reviewRework && typeof record.reviewRework === "object" ? {reviewRework: record.reviewRework as VideoVersion["reviewRework"]} : {}),
        });
    }
    return versions.sort((left, right) => left.createdAt - right.createdAt);
}

function rememberCompletedVersion(shot: ProductionShot, source: VideoVersion["source"] = "production", timing?: {
    elapsedMs?: number;
    finishedAt?: number
}) {
    if (!shot.url) return;
    const id = shot.promptId || `output-${createHash("sha256").update(shot.url).digest("hex").slice(0, 16)}`;
    const version: VideoVersion = {
        id,
        url: shot.url,
        promptId: shot.promptId,
        createdAt: Date.now(),
        ...(shot.jobId ? {jobId: shot.jobId} : {}),
        ...(timing?.finishedAt ? {elapsedMs: timing.elapsedMs, finishedAt: timing.finishedAt} : {}),
        prompt: shot.basePrompt ?? shot.input.prompt,
        effectivePrompt: shot.input.prompt,
        model: shot.modelId || "minimax-h3-local",
        params: {ratio: shot.input.ratio || "16:9", duration: shot.input.duration || 5, fps: shot.input.fps || 24},
        metadata: shot.metadata,
        firstFrameInfo: shot.firstFrameInfo,
        ...(shot.referenceImageUrl ? {referenceImageUrl: shot.referenceImageUrl} : {}),
        ...(shot.lastFrame ? {lastFrameImageUrl: shot.lastFrame.url} : {}),
        source,
    };
    shot.versions = [...(shot.versions ?? []).filter((item) => item.id !== id && item.url !== shot.url), version];
    shot.selectedVersionId = id;
}

function completedClipDuration(shot: ProductionShot) {
    const selected = shot.versions?.find((version) => version.id === shot.selectedVersionId);
    const duration = Number(selected?.metadata?.status === 'ready' ? selected.metadata.duration : shot.metadata?.status === 'ready' ? shot.metadata.duration : selected?.params.duration);
    return shot.status === "done" && Number.isFinite(duration) && duration > 0 ? duration : shot.input.duration || 5;
}

export async function copySingleShotOutput(client: VideoOutputClient, shot: ProductionShot, target: string, signal?: AbortSignal) {
    if (!shot.file) throw new Error("镜头 " + shot.number + " 没有可输出的视频文件");
    await mkdir(dirname(target), {recursive: true});
    const response = await client.output(shot.file, undefined, signal);
    if (!response.body) throw new Error("无法读取镜头 " + shot.number + " 的视频文件");
    await pipeline(Readable.fromWeb(response.body as never), createWriteStream(target), signal ? {signal} : {});
}

async function extractLastFrame(source: string, target: string, signal?: AbortSignal) {
    const useWsl = process.platform === "win32" && !process.env.FFMPEG_PATH;
    await executeFfmpeg([
        "-y", "-sseof", "-1", "-i", useWsl ? wslPath(source) : source,
        "-map", "0:v:0", "-vf", "reverse", "-frames:v", "1", "-update", "1",
        useWsl ? wslPath(target) : target,
    ], "提取镜头尾帧", signal);
    const png = readFileSync(target);
    if (png.length < 8 || !png.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
        throw new Error("FFmpeg 未能生成有效的 PNG 尾帧");
    }
}

function publicTailFrameUrl(projectId: string, shotId: string, createdAt: number) {
    return `/api/projects/${encodeURIComponent(projectId)}/production/shots/${encodeURIComponent(shotId)}/tail-frame?v=${createdAt}`;
}

export function createProductionManager(options: {
    findProject: (id: string) => ProjectRef | null;
    findCanvas: (id: string) => CanvasRef | null;
    touch: (projectId: string, canvasId: string, time: number) => void;
    readReference?: (project: ProjectRef, url: string, name?: string) => Promise<{ content: Uint8Array; name: string }>;
    extractTailFrame?: (source: string, target: string, signal?: AbortSignal) => Promise<void>;
    onVideoReady?: (projectId: string, url: string) => void;
    createClient?: () => ReturnType<typeof createH3Client>;
    media?: ReturnType<typeof createModelMedia>;
    canvasService?: CanvasService;
    canvasInputs?: Pick<CanvasGenerationInputs, 'validateCanvasVideo'>;
    resolveModel?: (modelId: string | undefined, projectId: string, targetDuration: number, requestedDuration?: number, params?: {
        ratio: string;
        resolution?: string
    }) => { id: string; duration: number; resolution?: string };
}) {
    type Runtime = {
        controller: AbortController;
        client: ReturnType<typeof createH3Client>;
        started: boolean;
        finished: boolean;
        submitting: boolean
    };
    const active = new Map<string, Promise<void>>();
    const runtimes = new Map<string, Runtime>();
    const stopping = new Map<string, Promise<void>>();
    const live = new Map<string, ProductionState>();
    const posterTasks = new Map<string, Promise<boolean>>();
    let queue = Promise.resolve();

    function queueVideoFrames(project: ProjectRef, shot: ProductionShot) {
        try {
            if (shot.url) options.onVideoReady?.(project.id, shot.url);
        } catch (error) {
            console.warn("镜头已生成，抽帧入队失败：", error);
        }
    }

    function read(project: ProjectRef) {
        return live.get(project.id) ?? safeReadJson<ProductionState>(productionFile(project));
    }

    function assertNotStopping(state: ProductionState, signal?: AbortSignal) {
        if (state.status === "stopping" || signal?.aborted) throw new StopRequested();
    }

    function syncCanvas(canvas: CanvasRef, state: ProductionState) {
        if (options.canvasService) {
            options.canvasService.mutate(state.projectId, canvas.id, 'production.sync', document => projectProduction(document, state));
        } else {
            const document = safeReadJson<CanvasDocument>(canvas.file);
            if (document) { projectProduction(document, state); writeCanvasDocument(canvas.file, document); }
        }
    }

    function projectProduction(document: CanvasDocument, state: ProductionState) {
        if (!document?.nodes) return;
        const videoNodes = document.nodes.filter((node) => node.type === "videoGeneration" && typeof node.data?.shotId === "string" && (!state.canvasScope || state.canvasScope.shotIds.includes(node.data.shotId)));
        for (const node of videoNodes) {
            const data = node.data ?? {};
            data.tailFrameCandidateUrl = undefined;
            data.tailFrameCandidateName = undefined;
            data.tailFrameCandidateFromShotId = undefined;
            data.tailFrameCandidateFromShotNumber = undefined;
            data.tailFrameCandidateCreatedAt = undefined;
            data.tailFrameCandidateError = undefined;
        }
        for (const node of document.nodes) {
            const data = node.data ?? {};
            if (node.type === "videoGeneration" && typeof data.shotId === "string") {
                const shot = state.shots.find((item) => item.id === data.shotId);
                if (!shot) continue;
                data.productionManaged = ["queued", "generating", "checking", "merging", "stopping"].includes(state.status);
                data.productionUpdatedAt = state.updatedAt;
                data.status = shot.status === "pending" ? "idle" : shot.status;
                data.promptId = shot.promptId;
                if (shot.jobId) data.jobId = shot.jobId;
                data.jobTiming = shot.jobTiming;
                if (shot.modelId) data.modelId = shot.modelId;
                data.url = shot.url;
                data.mediaMetadata = shot.metadata;
                data.firstFrameInfo = shot.firstFrameInfo;
                data.deliveryOutput = state.agentOutput;
                data.videoVersions = shot.versions ?? [];
                data.selectedVideoVersionId = shot.selectedVersionId;
                data.tailFrameUrl = shot.tailFrameUrl;
                data.tailFrameCreatedAt = shot.tailFrameCreatedAt;
                data.tailFrameSourceUrl = shot.tailFrameSourceUrl;
                data.tailFrameError = shot.tailFrameError;
                data.message = shot.error || (shot.status === "done" ? "后台生成完成" : shot.status === "running" ? "后台正在生成此镜头…" : "等待前序镜头完成");
            }
            if (node.type === "videoMerge" && (!state.canvasScope || node.id === state.canvasScope.mergeNodeId)) {
                data.deliveryOutput = state.agentOutput;
                if (!data.label || ['成片输出', '合并成片'].includes(String(data.label))) data.label = state.shots.length === 1 ? "成片输出" : "合并成片";
                data.totalShots = state.shots.length;
                data.shotOrder = state.shots.map((shot) => shot.id);
                data.status = state.merge.status === "pending" ? "idle" : state.merge.status;
                data.url = state.merge.output;
                data.message = state.merge.error || state.stage;
                data.progress = state.progress;
                data.productionUpdatedAt = state.updatedAt;
            }
        }
        for (const current of state.shots) {
            const previous = state.shots.find((shot) => shot.id === current.continuityFrom);
            if (!previous) continue;
            const nextNode = videoNodes.find((node) => node.data?.shotId === current.id);
            if (!nextNode) continue;
            nextNode.data ??= {};
            const candidateValid = !!previous.tailFrameUrl && previous.tailFrameSourceUrl === previous.url;
            nextNode.data.tailFrameCandidateUrl = candidateValid ? previous.tailFrameUrl : undefined;
            nextNode.data.tailFrameCandidateName = candidateValid ? `镜头 ${previous.number} 尾帧候选` : undefined;
            nextNode.data.tailFrameCandidateFromShotId = candidateValid ? previous.id : undefined;
            nextNode.data.tailFrameCandidateFromShotNumber = candidateValid ? previous.number : undefined;
            nextNode.data.tailFrameCandidateCreatedAt = candidateValid ? previous.tailFrameCreatedAt : undefined;
            nextNode.data.tailFrameCandidateError = candidateValid ? previous.tailFrameError : undefined;
        }
    }

    function save(project: ProjectRef, state: ProductionState) {
        state.updatedAt = Math.max(Date.now(), state.updatedAt + 1);
        mkdirSync(project.directory, {recursive: true});
        const file = productionFile(project);
        const temporary = file + ".tmp";
        writeFileSync(temporary, JSON.stringify(state, null, 2), "utf8");
        renameSync(temporary, file);
        try {
            const canvas = options.findCanvas(state.canvasId);
            if (canvas && existsSync(canvas.file)) syncCanvas(canvas, state);
        } catch (error) {
            // A transient SQLite lock must not mark an already-submitted GPU job as failed.
            if (!isSqliteBusyError(error)) throw error;
        }
        try {
            options.touch(project.id, state.canvasId, state.updatedAt);
        } catch (error) {
            // Production state is durably stored in production.json; the SQLite timestamps are only an index.
            if (!isSqliteBusyError(error)) throw error;
        }
        return state;
    }

    function summary(project: ProjectRef) {
        const state = read(project);
        if (!state) return undefined;
        const firstShot = state.shots[0];
        const poster = state.shots.find((shot) => shot.tailFrameUrl)?.tailFrameUrl;
        const outputAvailable = !!state.merge?.output && existsSync(finalOutputFile(project));
        const outputMtime = outputAvailable ? statSync(finalOutputFile(project)).mtimeMs : undefined;
        const cached = outputAvailable ? safeReadJson<OutputMetadata>(outputMetadataFile(project)) : null;
        const metadata = cached?.sourceMtime === outputMtime ? cached : null;
        return {
            status: state.status,
            progress: state.progress,
            stage: state.stage,
            canvasId: state.canvasId,
            currentShot: state.shots.find((shot) => shot.status === "running")?.number,
            completedShots: state.shots.filter((shot) => shot.status === "done").length,
            totalShots: state.shots.length,
            outputUrl: outputAvailable ? state.merge.output + "?v=" + outputMtime : undefined,
            posterUrl: outputAvailable ? "/api/projects/" + encodeURIComponent(project.id) + "/production/poster?v=" + outputMtime : poster,
            ratio: metadata ? metadata.width / greatestCommonDivisor(metadata.width, metadata.height) + ":" + metadata.height / greatestCommonDivisor(metadata.width, metadata.height) : firstShot?.input?.ratio,
            width: metadata?.width,
            height: metadata?.height,
            duration: metadata?.duration ?? state.shots.reduce((total, shot) => total + Number(shot.targetDuration || shot.input?.duration || 0), 0),
            updatedAt: state.updatedAt,
            error: state.error,
        };
    }

    function detail(project: ProjectRef) {
        const state = read(project);
        const overview = summary(project);
        return state && overview ? {...state, ...overview} : state;
    }

    function create(project: ProjectRef, canvas: CanvasRef, regenerateShotId?: string, assistant?: {
        shotIds: string[];
        mergeNodeId: string;
        output: { width: number; height: number; fps: number };
        fit?: VideoFit;
        durationSettings?: DurationSettings
    }) {
        const document = options.canvasService ? options.canvasService.read(project.id, canvas.id).document : safeReadJson<CanvasDocument>(canvas.file);
        const hasManagedNodes = document?.nodes?.some(node => node.data?.agentManaged);
        const storyboard = assistant ? undefined : document?.meta?.storyboard as StoryboardMetadata | undefined;
        const canvasShots = (document?.nodes ?? [])
            .filter((node) => node.type === "videoGeneration" && node.data && typeof node.data.shotId === "string" && (assistant ? assistant.shotIds.includes(node.data.shotId) : !node.data.agentManaged))
            .map((node, index) => ({
                data: {...node.data!, generationNodeId: node.id} as Record<string, unknown>,
                index
            }));
        const ordinaryMerge = document?.nodes?.find(node => node.type === "videoMerge" && !node.data?.agentManaged);
        const mergeOrder = assistant?.shotIds || ordinaryMerge?.data?.shotOrder;
        const orderRank = new Map(
            (Array.isArray(mergeOrder) ? mergeOrder : [])
                .filter((id): id is string => typeof id === "string" && !!id.trim())
                .map((id, index) => [id, index]),
        );
        canvasShots.sort((left, right) => {
            const leftId = String(left.data.shotId || "");
            const rightId = String(right.data.shotId || "");
            const leftRank = orderRank.get(leftId);
            const rightRank = orderRank.get(rightId);
            if (leftRank !== undefined || rightRank !== undefined) {
                if (leftRank === undefined) return 1;
                if (rightRank === undefined) return -1;
                if (leftRank !== rightRank) return leftRank - rightRank;
            }
            return Number(left.data.shotNumber || 0) - Number(right.data.shotNumber || 0) || left.index - right.index;
        });
        const orderedCanvasShots = canvasShots.map(({data}) => data);
        if (assistant && (!assistant.shotIds.length || assistant.shotIds.length !== orderedCanvasShots.length || new Set(assistant.shotIds).size !== assistant.shotIds.length)) throw new Error('助手合成目标与画布镜头不一致');
        const canvasByShotId = new Map<string, Record<string, unknown>>();
        for (const shot of orderedCanvasShots) {
            const shotId = String(shot.shotId || "").trim();
            if (shotId && canvasByShotId.has(shotId)) throw Object.assign(new Error(`镜头 ID 重复：${shotId}`), {status: 400});
            if (shotId) canvasByShotId.set(shotId, shot);
        }
        const formalShots = Array.isArray(storyboard?.shots) ? storyboard.shots : [];
        const executionFields = [
            "script", "videoPrompt", "prompt", "effectiveVideoPrompt", "params", "model", "modelId", "jobId", "clientRequestId", "generationNodeId", "duration", "targetDuration", "modelDuration",
            "storyBeat", "startState", "action", "endState", "continuityFrom", "continuityNotes", "screenText", "overlayText", "audioCue", "transition", "camera",
            "referenceImageUrl", "referenceImageName", "promptSyncStatus", "status", "url", "promptId",
            "videoVersions", "selectedVideoVersionId", "submissionUncertain",
            "referenceSourceType", "referenceImageSourceNodeId", "referenceImageSourceShotId", "referenceImageSourceUrl",
            "referenceImageSourceName", "referenceImageLockedAt", "visualContinuity",
            "referenceLockPending",
            "videoFit", "cropX", "cropY",
            "tailFrameUrl", "tailFrameCreatedAt", "tailFrameSourceUrl", "tailFrameError",
        ] as const;
        const sourceShots = formalShots.length
            ? formalShots.map((formalShot, index) => {
                const shotId = String(formalShot.id || formalShot.shotId || `shot-${index + 1}`);
                const canvasShot = canvasByShotId.get(shotId);
                const merged: Record<string, unknown> = {...formalShot, shotId, shotNumber: index + 1};
                // 项目级故事设定是正式来源；节点副本只是创建时快照，之后可能已经过期。
                if (storyboard?.storyBible) merged.storyBible = storyboard.storyBible;
                if (canvasShot) {
                    for (const field of executionFields) {
                        if (canvasShot[field] !== undefined) merged[field] = canvasShot[field];
                    }
                    const canvasBasePrompt = canvasShot.videoPrompt ?? canvasShot.prompt;
                    const formalBasePrompt = formalShot.videoPrompt ?? formalShot.prompt;
                    if (canvasBasePrompt !== undefined
                        && canvasBasePrompt !== formalBasePrompt
                        && (canvasShot.effectiveVideoPrompt === undefined || !String(canvasShot.effectiveVideoPrompt).includes(String(canvasBasePrompt)))) {
                        delete merged.effectiveVideoPrompt;
                    }
                }
                return merged;
            })
            : orderedCanvasShots;
        if (!sourceShots.length) throw Object.assign(new Error("画布中没有可生成的分镜脚本"), {status: 400});
        const sourceIds = sourceShots.map((shot, index) => String(shot.shotId || shot.id || `shot-${index + 1}`));
        if (new Set(sourceIds).size !== sourceIds.length || formalShots.length && (sourceIds.length !== canvasByShotId.size || sourceIds.some((id) => !canvasByShotId.has(id)))) {
            throw Object.assign(new Error("画布镜头与正式分镜不一致，存在重复、缺失或未知镜头"), {status: 400});
        }
        // 旧画布没有显式关系时，按原始脚本编号补齐；成片重排不改变这个关系。
        const storyOrder = [...sourceShots].sort((left, right) => Number(left.shotNumber || 0) - Number(right.shotNumber || 0));
        const predecessors = new Map(storyOrder.map((shot, index) => [String(shot.shotId || shot.id), index ? String(storyOrder[index - 1]!.shotId || storyOrder[index - 1]!.id) : undefined]));
        if (Array.isArray(mergeOrder)) {
            const requestedOrder = mergeOrder.filter((id): id is string => typeof id === "string" && !!id.trim());
            const uniqueOrder = [...new Set(requestedOrder)];
            if (requestedOrder.length !== mergeOrder.length || requestedOrder.length !== uniqueOrder.length || requestedOrder.length !== sourceIds.length
                || uniqueOrder.some((id) => !sourceIds.includes(id))) {
                throw Object.assign(new Error("成片镜头顺序包含重复、缺失或未知镜头，请先修正时间线"), {status: 400});
            }
            sourceShots.sort((left, right) => uniqueOrder.indexOf(String(left.shotId || left.id)) - uniqueOrder.indexOf(String(right.shotId || right.id)));
        }
        if (regenerateShotId && !sourceIds.includes(regenerateShotId)) {
            throw Object.assign(new Error("要重新生成的镜头不在当前画布中"), {status: 404});
        }
        const requestedShots = sourceShots.filter((shot) => !regenerateShotId || String(shot.shotId || shot.id) === regenerateShotId);
        if (requestedShots.some((shot) => shot.promptSyncStatus === "stale")) {
            throw Object.assign(new Error("脚本已更新，请先同步视频节点的提示词，再开始制作"), {status: 400});
        }
        if (requestedShots.some((shot) => shot.referenceLockPending === true)) {
            throw Object.assign(new Error("部分镜头的首帧参考仍在锁定，请等待锁定完成后再开始制作"), {status: 409});
        }
        const shots: ProductionShot[] = sourceShots.map((shot, index) => {
            const params = shot.params && typeof shot.params === "object" ? shot.params as Record<string, unknown> : {};
            const versions = videoVersionsFrom(shot.videoVersions);
            // 旧画布只有 url，也必须在重新生成前保留已有结果。
            if (shot.status === "done" && comfyFileFromUrl(shot.url) && !versions.some((version) => version.url === shot.url)) {
                versions.push({
                    id: String(shot.promptId || randomUUID()),
                    url: String(shot.url),
                    createdAt: Date.now(),
                    prompt: String(shot.videoPrompt ?? shot.prompt ?? ""),
                    effectivePrompt: String(shot.effectiveVideoPrompt || ""),
                    model: String(shot.model || "minimax-h3-local"),
                    params: {
                        ratio: String(params.ratio || "16:9"),
                        duration: Number(params.duration || shot.modelDuration || 5),
                        fps: 24
                    },
                    source: "single",
                });
            }
            const selectedVersionId = typeof shot.selectedVideoVersionId === "string" ? shot.selectedVideoVersionId : undefined;
            if (selectedVersionId && !versions.some((item) => item.id === selectedVersionId)) {
                throw Object.assign(new Error("选中的视频版本不存在，请重新选片"), {status: 400});
            }
            const selectedVersion = versions.find((item) => item.id === selectedVersionId)
                ?? versions.find((item) => item.url === shot.url);
            const selectedUrl = selectedVersion?.url ?? (typeof shot.url === "string" ? shot.url : undefined);
            const forceRegenerate = regenerateShotId === String(shot.shotId || shot.id || `shot-${index + 1}`);
            const existingFile = !forceRegenerate && shot.status === "done" ? comfyFileFromUrl(selectedUrl) : undefined;
            const existingAsset = !forceRegenerate && shot.status === "done" && isProjectOutputUrl(selectedUrl);
            let prompt = String(shot.videoPrompt ?? shot.prompt ?? shot.script ?? "").trim();
            let referenceImageUrl = typeof shot.referenceImageUrl === "string" ? shot.referenceImageUrl : undefined;
            let referenceImageName = typeof shot.referenceImageName === "string" ? shot.referenceImageName : undefined;
            let lastFrame: ImageReference | undefined;
            const inputNode = shot.generationNodeId ? document?.nodes?.find(node => node.id === shot.generationNodeId) : undefined;
            if (inputNode && !inputNode.data?.agentManaged && (existingFile || existingAsset)) {
                if (inputNode.data?.assetNeedsUpdate)
                    throw Object.assign(new Error(`镜头 ${index + 1} 的资产或分镜图待更新，请先生成并采用当前视频后再合成`), {status: 409});
                const current = options.canvasInputs?.validateCanvasVideo(project.id, canvas.id, inputNode.id!, referenceImageUrl);
                if (current && inputNode.data?.assetBindingSignature !== current)
                    throw Object.assign(new Error(`镜头 ${index + 1} 的资产或分镜图待更新，请先生成并采用当前视频后再合成`), {status: 409});
            }
            if (inputNode && (!existingFile && !existingAsset || forceRegenerate)) {
                const resolved = generationInputs((document?.nodes || []).filter((node): node is typeof node & {
                    id: string
                } => !!node.id), (document?.edges || []) as InputEdge[], inputNode.id!, prompt);
                if (resolved.images.length > 2) throw new Error(`镜头 ${index + 1} 的首尾帧最多使用两张图片`);
                prompt = resolved.prompt;
                referenceImageUrl = resolved.images[0]?.url;
                referenceImageName = resolved.images[0]?.name;
                lastFrame = resolved.images[1];
            }
            const assetBindingSignature = inputNode && !inputNode.data?.agentManaged && (!existingFile && !existingAsset || forceRegenerate)
                ? options.canvasInputs?.validateCanvasVideo(project.id, canvas.id, inputNode.id!, referenceImageUrl) : undefined;
            const referenceSourceType = referenceImageUrl
                ? (shot.referenceSourceType === "imageNode" || shot.referenceSourceType === "tailFrame" || shot.referenceSourceType === "legacy" ? shot.referenceSourceType : "legacy")
                : undefined;
            const hasContinuity = !!(shot.storyBible || shot.startState || shot.endState || shot.continuityNotes || shot.screenText || shot.overlayText || shot.audioCue || shot.transition || shot.camera);
            const tailFrameUrl = !forceRegenerate && shot.tailFrameSourceUrl === selectedUrl && typeof shot.tailFrameUrl === "string" ? shot.tailFrameUrl : undefined;
            // effectiveVideoPrompt 仅是界面预览和旧版快照。提交任务时始终使用最新基础提示词
            // 与当前连续性字段重新组装，避免人物或场景设定修改后仍提交旧文本。
            const cachedEffectivePrompt = String(shot.effectiveVideoPrompt || "").trim();
            const submittedPrompt = prompt
                ? composeVideoPrompt({prompt, continuity: hasContinuity ? shot as VideoContinuity : undefined})
                : cachedEffectivePrompt;
            const targetDuration = Number(shot.targetDuration ?? shot.duration ?? params.duration ?? 5);
            const requestedModelId = typeof shot.modelId === "string" ? shot.modelId : typeof shot.model === "string" ? shot.model : undefined;
            const selectedModel = options.resolveModel?.(requestedModelId, project.id, targetDuration, Number(params.duration || 0), {
                ratio: String(params.ratio || storyboard?.ratio || '16:9'),
                resolution: typeof params.resolution === 'string' ? params.resolution : storyboard?.videoResolution,
            });
            if ((!regenerateShotId || forceRegenerate) && (!Number.isFinite(targetDuration) || targetDuration < 0.1 || targetDuration > (options.media ? 120 : 15))) {
                throw Object.assign(new Error("镜头 " + (index + 1) + " 的成片时长无效"), {status: 400});
            }
            return {
                ...(assetBindingSignature ? {assetBindingSignature} : {}),
                framing: {
                    fitMode: shot.videoFit === 'contain' ? 'contain' as const : shot.videoFit === 'cover' ? 'cover' as const : assistant?.fit,
                    cropX: Number(shot.cropX ?? 0.5), cropY: Number(shot.cropY ?? 0.5)
                },
                metadata: selectedVersion?.metadata || shot.mediaMetadata as MediaMetadata | undefined,
                firstFrameInfo: selectedVersion?.firstFrameInfo,
                locked: shot.locked === true,
                id: String(shot.shotId || shot.id || `shot-${index + 1}`),
                nodeId: String(shot.generationNodeId || ""),
                modelId: selectedModel?.id || requestedModelId,
                jobId: !forceRegenerate && typeof shot.jobId === "string" && shot.status !== "done" ? shot.jobId : undefined,
                jobTiming: !forceRegenerate && typeof shot.jobId === "string" && shot.status !== "done" && shot.jobTiming && typeof shot.jobTiming === "object"
                    ? shot.jobTiming as ProductionShot["jobTiming"] : undefined,
                clientRequestId: !forceRegenerate && typeof shot.clientRequestId === "string" && shot.status === "running" ? shot.clientRequestId : undefined,
                continuityFrom: typeof shot.continuityFrom === "string" ? shot.continuityFrom : predecessors.get(String(shot.shotId || shot.id)),
                number: index + 1,
                targetDuration,
                lastFrame,
                basePrompt: prompt,
                title: String(shot.label || shot.title || `镜头 ${index + 1}`),
                subtitle: typeof shot.subtitle === 'string' ? shot.subtitle : undefined,
                input: {
                    prompt: submittedPrompt,
                    ratio: String(params.ratio || storyboard?.ratio || "16:9"),
                    resolution: selectedModel?.resolution || (typeof params.resolution === 'string' ? params.resolution : storyboard?.videoResolution),
                    duration: selectedModel?.duration ?? [5, 10, 15].reduce((best, value) => Math.abs(value - Number(params.duration || shot.duration || 5)) < Math.abs(best - Number(params.duration || shot.duration || 5)) ? value : best, 5),
                    fps: 24,
                },
                ...(referenceImageUrl ? {
                    referenceImageUrl, referenceImageName, referenceSourceType,
                    referenceImageSourceNodeId: typeof shot.referenceImageSourceNodeId === "string" ? shot.referenceImageSourceNodeId : undefined,
                    referenceImageSourceShotId: typeof shot.referenceImageSourceShotId === "string" ? shot.referenceImageSourceShotId : undefined,
                    referenceImageSourceUrl: typeof shot.referenceImageSourceUrl === "string" ? shot.referenceImageSourceUrl : undefined,
                    referenceImageSourceName: typeof shot.referenceImageSourceName === "string" ? shot.referenceImageSourceName : undefined,
                    referenceImageLockedAt: typeof shot.referenceImageLockedAt === "number" ? shot.referenceImageLockedAt : undefined,
                    visualContinuity: shot.visualContinuity === "tailFrame" ? "tailFrame" : "reference",
                } : {visualContinuity: "text" as const}),
                ...(tailFrameUrl ? {
                    tailFrameUrl,
                    tailFrameCreatedAt: typeof shot.tailFrameCreatedAt === "number" ? shot.tailFrameCreatedAt : undefined,
                    tailFrameSourceUrl: typeof shot.tailFrameSourceUrl === "string" ? shot.tailFrameSourceUrl : undefined,
                    tailFrameError: typeof shot.tailFrameError === "string" ? shot.tailFrameError : undefined
                } : {}),
                versions,
                ...(selectedVersion ? {selectedVersionId: selectedVersion.id} : {}),
                ...(existingFile || existingAsset ? {
                    status: "done" as const,
                    file: existingFile,
                    url: String(selectedUrl)
                } : {status: "pending" as const}),
                ...(existingFile && selectedVersion?.promptId ? {promptId: selectedVersion.promptId} : {}),
                ...(!forceRegenerate && (shot.status === "running" || shot.status === "failed") && typeof shot.promptId === "string"
                    ? {promptId: shot.promptId, submissionUncertain: shot.submissionUncertain === true} : {}),
                ...(regenerateShotId && !forceRegenerate && (shot.status === "running" || shot.status === "failed") ? {status: shot.status} : {}),
            };
        });
        const validatedShots = shots.filter((shot) => !regenerateShotId || shot.id === regenerateShotId);
        if (validatedShots.some((shot) => !shot.input.prompt.trim())) throw Object.assign(new Error("部分分镜缺少视频提示词"), {status: 400});
        if (validatedShots.some((shot) => shot.status !== "done" && (shot.targetDuration || 0) > (shot.input.duration || 5))) {
            throw Object.assign(new Error("部分镜头的成片时长超过模型生成时长，请提高生成档位或缩短成片时长"), {status: 400});
        }
        // With normalized output, real sources are checked together before any trimming.
        // Legacy exports retain their existing early check.
        if (!assistant && !ordinaryMerge?.data?.videoFit && !ordinaryMerge?.data?.timelineTargetDuration && validatedShots.some(shot =>
            shot.status === 'done' && !!shot.selectedVersionId && (shot.targetDuration || 0) > completedClipDuration(shot))) {
            throw Object.assign(new Error('成片保留时长超过所选历史版本的生成时长，请缩短时长或选择更长的版本'), {status: 400});
        }
        const durationSettings = assistant?.durationSettings || (ordinaryMerge?.data?.timelineTargetDuration ? {
            targetDuration: Number(ordinaryMerge.data.timelineTargetDuration),
            durationMode: ordinaryMerge.data.timelineDurationMode === 'strict' ? 'strict' as const : 'approximate' as const,
            durationMin: Number(ordinaryMerge.data.timelineDurationMin || 0),
            durationMax: Number(ordinaryMerge.data.timelineDurationMax || 0),
        } : undefined);
        if (durationSettings && (!Number.isFinite(durationSettings.targetDuration) || durationSettings.targetDuration < 0 || durationSettings.targetDuration > 600
            || ![durationSettings.durationMin || 0, durationSettings.durationMax || 0].every(value => Number.isFinite(value) && value >= 0 && value <= 600)
            || (!!durationSettings.durationMin || !!durationSettings.durationMax) && !(durationSettings.durationMin! > 0 && durationSettings.durationMin! <= durationSettings.targetDuration && durationSettings.targetDuration <= durationSettings.durationMax!))) {
            throw Object.assign(new Error('时长范围需同时填写上下限，并包含目标时长'), {status: 400});
        }
        const state: ProductionState = {
            ...(durationSettings ? {durationSettings} : {}),
            videoFit: assistant?.fit || (ordinaryMerge?.data?.videoFit === 'cover' ? 'cover' : 'contain'),
            ...(!assistant && (ordinaryMerge?.data?.videoFit || durationSettings) ? {agentOutput: defaultVideoOutput(ordinaryMerge?.data?.outputRatio || storyboard?.ratio || shots[0]?.input.ratio)} : {}),
            ...(!assistant && (typeof ordinaryMerge?.data?.outputResolution === 'string' || typeof storyboard?.videoResolution === 'string') ? {
                agentOutput: (() => {
                    const resolution = typeof ordinaryMerge?.data?.outputResolution === 'string' ? ordinaryMerge.data.outputResolution : storyboard?.videoResolution;
                    const dimensions = resolution === 'model-default' ? defaultVideoOutput(ordinaryMerge?.data?.outputRatio || storyboard?.ratio || shots[0]?.input.ratio)
                        : targetDimensions(String(resolution), String(ordinaryMerge?.data?.outputRatio || storyboard?.ratio || shots[0]?.input.ratio || '16:9'));
                    if (!dimensions) throw new Error('成片分辨率无效，请重新选择');
                    return {...dimensions, fps: 24};
                })()
            } : {}),
            ...(!assistant && !hasManagedNodes && document?.meta?.agentProject && ordinaryMerge?.data?.agentOutput ? {
                agentOutput: (() => {
                    const value = ordinaryMerge.data.agentOutput as Record<string, number>;
                    if (![value.width, value.height].every(n => Number.isInteger(n) && n! >= 128 && n! <= 4096 && n! % 2 === 0)
                        || !Number.isInteger(value.fps) || value.fps! < 12 || value.fps! > 60) throw new Error('Agent 输出规格无效');
                    return ordinaryMerge.data.outputRatio && ratioMismatch(value.width!, value.height!, ordinaryMerge.data.outputRatio)
                        ? defaultVideoOutput(ordinaryMerge.data.outputRatio)
                        : {width: value.width!, height: value.height!, fps: value.fps!};
                })()
            } : {}),
            projectId: project.id,
            canvasId: canvas.id,
            title: storyboard?.title || project.name,
            ...(hasManagedNodes && !assistant ? {
                canvasScope: {
                    shotIds: shots.map(shot => shot.id),
                    mergeNodeId: ordinaryMerge?.id || ''
                }
            } : {}),
            ...(assistant ? {
                canvasScope: {shotIds: [...assistant.shotIds], mergeNodeId: assistant.mergeNodeId},
                agentOutput: assistant.output
            } : {}),
            status: "queued",
            progress: Math.round(shots.filter((shot) => shot.status === "done").length / shots.length * 85),
            stage: `准备生成 ${shots.length} 个镜头`,
            shots,
            ...(regenerateShotId ? {regenerateShotId} : {}),
            merge: {status: "pending"},
            createdAt: Math.max(Date.now(), (read(project)?.updatedAt || 0) + 1),
            updatedAt: Math.max(Date.now(), (read(project)?.updatedAt || 0) + 1),
        };
        return save(project, state);
    }

    async function waitForMedia(project: ProjectRef, state: ProductionState, shot: ProductionShot, runtime: Runtime) {
        if (!options.media) throw new Error("统一媒体任务服务未初始化");
        if (shot.assetBindingSignature && !shot.jobId) {
            const current = options.canvasInputs?.validateCanvasVideo(project.id, state.canvasId, shot.nodeId || shot.id, shot.referenceImageUrl);
            if (current !== shot.assetBindingSignature) throw new Error('普通镜头的资产或分镜图已变化，请重新检查后制作');
        }
        let job = shot.jobId ? await options.media.refresh(shot.jobId) : await options.media.submit({
            clientRequestId: shot.clientRequestId ||= `production-${createHash("sha256").update(`${project.id}:${state.createdAt}:${shot.id}`).digest("hex")}`,
            taskType: "video",
            modelId: shot.modelId,
            projectId: project.id,
            canvasId: state.canvasId,
            nodeId: shot.nodeId || shot.id,
            prompt: shot.input.prompt,
            params: {
                ratio: shot.input.ratio,
                duration: shot.input.duration,
                fps: shot.input.fps,
                seed: shot.input.seed,
                resolution: shot.input.resolution
            },
            ...(shot.referenceImageUrl && shot.framing?.fitMode ? {
                firstFrameFraming: {
                    ...shot.framing,
                    fitMode: shot.framing.fitMode
                }
            } : {}),
            freezeReferences: true,
            lastFrame: shot.lastFrame,
            ...(shot.referenceImageUrl ? {
                firstFrame: {
                    url: shot.referenceImageUrl,
                    name: shot.referenceImageName
                }
            } : {}),
        }, { signal: runtime.controller.signal, beforeDispatch: () => {
            assertNotStopping(state, runtime.controller.signal);
            const current = read(project);
            if (current?.createdAt !== state.createdAt || current.status === 'paused') throw new StopRequested();
        } }).catch(error => {
            if (state.status === 'paused' || runtime.controller.signal.aborted) throw new StopRequested();
            // A rejected submission still has a persisted job. Associate it with the shot
            // so retry history and error details remain part of this production.
            const failed = options.media!.findByRequestId(shot.clientRequestId!);
            if (failed?.status !== "failed") throw error;
            return failed;
        });
        shot.jobId = job.jobId;
        shot.jobTiming = {runStartedAt: job.runStartedAt, elapsedMs: job.elapsedMs, finishedAt: job.finishedAt};
        shot.modelId = job.modelId;
        shot.promptId = job.remoteJobId;
        shot.status = "running";
        if (state.status !== "paused") state.status = job.status === "checking" ? "checking" : "generating";
        state.stage = job.status === "checking" ? `镜头 ${shot.number}/${state.shots.length} 状态待确认：${job.error || "正在查询生成服务"}` : `正在生成镜头 ${shot.number}/${state.shots.length} · ${shot.title}`;
        save(project, state);
        while (!new Set(["succeeded", "failed", "cancelled", "detached", "submission_unknown"]).has(job.status)) {
            assertNotStopping(state, runtime.controller.signal);
            await sleep(2_000, runtime.controller.signal);
            job = await options.media.refresh(job.jobId);
            shot.jobTiming = {runStartedAt: job.runStartedAt, elapsedMs: job.elapsedMs, finishedAt: job.finishedAt};
            shot.promptId = job.remoteJobId;
            if (state.status !== "paused" && job.status === "checking") {
                state.status = "checking";
                state.stage = `镜头 ${shot.number}/${state.shots.length} 状态待确认：${job.error || "正在查询生成服务"}`;
                save(project, state);
            } else if (state.status === "checking" && job.status !== "checking") {
                state.status = "generating";
                state.stage = `正在生成镜头 ${shot.number}/${state.shots.length} · ${shot.title}`;
                save(project, state);
            }
            if (job.error && shot.error !== job.error) {
                shot.error = job.error;
                save(project, state);
            }
        }
        if (job.status !== "succeeded" || !job.assets[0]?.url) throw new Error(job.error || `镜头 ${shot.number} 生成失败`);
        shot.url = job.assets[0].url;
        shot.metadata = job.assets[0].metadata;
        shot.firstFrameInfo = job.firstFrameInfo;
        if (job.inputReferences?.firstFrame) {
            shot.referenceImageUrl = job.inputReferences.firstFrame.url;
            shot.referenceImageName = job.inputReferences.firstFrame.name;
        }
        if (job.inputReferences?.lastFrame) shot.lastFrame = job.inputReferences.lastFrame;
        shot.file = undefined;
        shot.status = "done";
        shot.error = undefined;
        rememberCompletedVersion(shot, "production", job);
        queueVideoFrames(project, shot);
        const completed = state.shots.filter((item) => item.status === "done").length;
        state.progress = Math.round((completed / state.shots.length) * 85);
        state.stage = `已完成 ${completed}/${state.shots.length} 个镜头`;
        save(project, state);
    }

    async function waitForVideo(client: ReturnType<typeof createH3Client>, project: ProjectRef, state: ProductionState, shot: ProductionShot, runtime: Runtime) {
        if (options.media) return waitForMedia(project, state, shot, runtime);
        let job: VideoJobState;
        if (shot.promptId) job = await client.videoStatus(shot.promptId, runtime.controller.signal);
        else {
            if (!shot.input.firstFrame && shot.referenceImageUrl) {
                if (!options.readReference) throw new Error("当前服务无法读取镜头参考图");
                const reference = await options.readReference(project, shot.referenceImageUrl, shot.referenceImageName);
                assertNotStopping(state, runtime.controller.signal);
                shot.input.firstFrame = await client.uploadImage(reference.content, reference.name, runtime.controller.signal);
                save(project, state);
            }
            if (!shot.input.lastFrame && shot.lastFrame) {
                if (!options.readReference) throw new Error('当前服务无法读取镜头尾帧');
                const reference = await options.readReference(project, shot.lastFrame.url, shot.lastFrame.name);
                assertNotStopping(state, runtime.controller.signal);
                shot.input.lastFrame = await client.uploadImage(reference.content, reference.name, runtime.controller.signal);
                save(project, state);
            }
            assertNotStopping(state, runtime.controller.signal);
            shot.promptId ??= crypto.randomUUID();
            shot.submissionUncertain = true;
            runtime.submitting = true;
            save(project, state);
            try {
                // Once POST /prompt starts, let it return so stop can cancel the exact persisted ID.
                const submitted = await client.submitVideo(shot.input, runtime.controller.signal, shot.promptId, () => {
                    assertNotStopping(state, runtime.controller.signal);
                    if (read(project)?.status === 'paused') throw new StopRequested();
                });
                shot.promptId = submitted.promptId;
                shot.submissionUncertain = false;
            } catch (error) {
                if (!(error as { submissionUncertain?: boolean }).submissionUncertain) {
                    shot.promptId = undefined;
                    shot.submissionUncertain = false;
                }
                throw error;
            } finally {
                runtime.submitting = false;
            }
            job = {promptId: shot.promptId, status: "pending"};
        }
        assertNotStopping(state, runtime.controller.signal);
        shot.status = "running";
        if (state.status !== "paused") state.status = "generating";
        state.stage = `正在生成镜头 ${shot.number}/${state.shots.length} · ${shot.title}`;
        save(project, state);
        const started = Date.now();
        const waitTimeout = Number(process.env.H3_TIMEOUT_MS || 1_800_000);
        let reportedLongWait = false;
        while (job.status !== "done" && job.status !== "failed") {
            if (!reportedLongWait && Date.now() - started > waitTimeout) {
                state.stage = `镜头等待超过 ${Math.round(waitTimeout / 60_000)} 分钟，仍在查询已提交任务`;
                shot.error = undefined;
                save(project, state);
                reportedLongWait = true;
            }
            if (job.status === "checking" || job.status === "unknown") {
                state.status = "checking";
                shot.error = job.error || (job.status === "unknown" ? "暂未在队列或历史记录中找到任务，正在继续查询；不会重复提交" : "暂时无法确认 H3 任务状态，正在重试");
                const stage = `镜头 ${shot.number}/${state.shots.length} 状态暂时无法确认，正在重试`;
                if (state.stage !== stage) {
                    state.stage = stage;
                    save(project, state);
                }
            } else if (shot.error) {
                state.status = "generating";
                shot.error = undefined;
                state.stage = `正在生成镜头 ${shot.number}/${state.shots.length} · ${shot.title}`;
                save(project, state);
            }
            await sleep(2_000, runtime.controller.signal);
            job = await client.videoStatus(shot.promptId!, runtime.controller.signal);
        }
        assertNotStopping(state, runtime.controller.signal);
        if (job.status === "failed") shot.promptId = undefined;
        if (job.status === "failed" || !job.file) throw new Error(job.error || `镜头 ${shot.number} 生成失败`);
        shot.file = job.file;
        shot.url = publicVideoUrl(project.id, job.file);
        shot.status = "done";
        shot.error = undefined;
        rememberCompletedVersion(shot);
        queueVideoFrames(project, shot);
        const completed = state.shots.filter((item) => item.status === "done").length;
        state.progress = Math.round((completed / state.shots.length) * 85);
        state.stage = `已完成 ${completed}/${state.shots.length} 个镜头`;
        save(project, state);
    }

    async function ensureTailFrame(client: ReturnType<typeof createH3Client>, project: ProjectRef, state: ProductionState, shot: ProductionShot, runtime: Runtime) {
        if (!shot.url) return;
        const target = tailFrameFile(project, shot.id);
        if (shot.tailFrameUrl && shot.tailFrameSourceUrl === shot.url && existsSync(target)) return;
        shot.tailFrameError = undefined;
        await mkdir(dirname(target), {recursive: true});
        const source = target.replace(/\.png$/i, ".source.mp4");
        const staged = target.replace(/\.png$/i, ".partial.png");
        const previous = target.replace(/\.png$/i, ".previous.png");
        try {
            await copyShotSource(client, project, shot, source, runtime.controller.signal);
            assertNotStopping(state, runtime.controller.signal);
            const extract = options.extractTailFrame ?? extractLastFrame;
            await extract(source, staged, runtime.controller.signal);
            assertNotStopping(state, runtime.controller.signal);
            await rm(previous, {force: true});
            if (existsSync(target)) renameSync(target, previous);
            try {
                renameSync(staged, target);
            } catch (error) {
                if (existsSync(previous) && !existsSync(target)) renameSync(previous, target);
                throw error;
            }
            await rm(previous, {force: true});
            shot.tailFrameSourceUrl = shot.url;
            shot.tailFrameCreatedAt = Date.now();
            shot.tailFrameUrl = publicTailFrameUrl(project.id, shot.id, shot.tailFrameCreatedAt);
            shot.tailFrameError = undefined;
        } catch (error) {
            if (error instanceof StopRequested || runtime.controller.signal.aborted) throw error;
            shot.tailFrameError = error instanceof Error ? error.message : "提取尾帧失败";
            shot.tailFrameUrl = undefined;
        } finally {
            await Promise.all([rm(source, {force: true}), rm(staged, {force: true}), rm(previous, {force: true})]);
        }
        save(project, state);
    }

    async function copyShotSource(client: ReturnType<typeof createH3Client>, project: ProjectRef, shot: ProductionShot, target: string, signal: AbortSignal) {
        const assetPath = projectOutputPath(shot.url, project.id);
        if (assetPath) {
            const asset = await readProjectAsset(project.directory, assetPath);
            await copyFile(asset.absolute, target);
            return;
        }
        if (!shot.file) throw new Error(`镜头 ${shot.number} 没有可合并的视频文件`);
        const response = await client.output(shot.file, undefined, signal);
        if (!response.body) throw new Error(`无法读取镜头 ${shot.number} 的视频文件`);
        await pipeline(Readable.fromWeb(response.body as never), createWriteStream(target), {signal});
    }

    async function prepareDurationReview(project: ProjectRef, state: ProductionState, client: ReturnType<typeof createH3Client>, runtime: Runtime) {
        const directory = join(project.directory, 'production', 'shots');
        await mkdir(directory, {recursive: true});
        const actual: Array<{ id: string; title: string; target: number; actual: number; locked?: boolean }> = [];
        for (const shot of state.shots) {
            assertNotStopping(state, runtime.controller.signal);
            const source = join(directory, 'source-' + String(shot.number).padStart(3, '0') + '.mp4');
            state.stage = `合成前检查原片时长 ${shot.number}/${state.shots.length}`;
            save(project, state);
            await copyShotSource(client, project, shot, source, runtime.controller.signal);
            const info = await probeOutput(source);
            shot.metadata = await probeMedia(source).catch(() => ({
                status: 'ready',
                width: info.width,
                height: info.height,
                duration: info.duration
            } as MediaMetadata));
            const version = shot.versions?.find(v => v.url === shot.url);
            if (version) version.metadata = shot.metadata;
            actual.push({
                id: shot.id,
                title: shot.title,
                target: shot.targetDuration || shot.input.duration || 5,
                actual: info.duration,
                locked: shot.locked
            });
            save(project, state);
        }
        const review = reviewDurations(actual, state.agentOutput?.fps || 24, state.durationSettings);
        state.durationReview = review;
        if (review.error) {
            const short = review.shots.filter(item => item.status === 'short').map(item => `${item.title}：原片 ${item.actual!.toFixed(2)} 秒 / 保留 ${item.duration.toFixed(2)} 秒`).join('；');
            state.stage = `${short || review.error}；${review.error}`;
            save(project, state);
            throw new Error(state.stage);
        }
        state.stage = review.shots.some(item => item.status === 'pad') ? '原片有轻微不足，合成时有界补帧；成功素材已保留' : '原片时长检查通过，正在输出';
        save(project, state);
        return review;
    }

    async function mergeShots(project: ProjectRef, state: ProductionState, client: ReturnType<typeof createH3Client>, runtime: Runtime) {
        await mkdir(join(project.directory, "production"), {recursive: true});
        state.status = "merging";
        state.merge = {status: "running"};
        state.progress = Math.max(86, state.progress);
        state.stage = `正在合并 ${state.shots.length} 个镜头`;
        save(project, state);
        const directory = join(project.directory, "production");
        const shotDirectory = join(directory, "shots");
        await mkdir(shotDirectory, {recursive: true});
        const review = state.agentOutput || state.durationSettings ? await prepareDurationReview(project, state, client, runtime) : undefined;
        const inputs: string[] = [];
        for (const shot of state.shots) {
            assertNotStopping(state, runtime.controller.signal);
            const target = join(shotDirectory, `${String(shot.number).padStart(3, "0")}.mp4`);
            const source = join(shotDirectory, "source-" + String(shot.number).padStart(3, "0") + ".mp4");
            if (!review) await copyShotSource(client, project, shot, source, runtime.controller.signal);
            const planned = review?.shots.find(item => item.id === shot.id);
            await trimShot(source, target, planned?.duration || shot.targetDuration || shot.input.duration || 5, runtime.controller.signal, state.agentOutput, shot.subtitle, {
                ...shot.framing,
                fitMode: shot.framing?.fitMode || state.videoFit
            });
            inputs.push(target);
            state.progress = Math.min(94, 86 + Math.round((shot.number / state.shots.length) * 8));
            state.stage = `正在准备合并素材 ${shot.number}/${state.shots.length}`;
            save(project, state);
        }
        const listFile = join(directory, "concat.txt");
        const useWsl = process.platform === "win32" && !process.env.FFMPEG_PATH;
        await writeFile(listFile, inputs.map((file) => `file '${escapeConcatPath(useWsl ? wslPath(file) : file)}'`).join("\n"), "utf8");
        const staged = join(directory, "final.partial.mp4");
        await rm(staged, {force: true});
        await runFfmpeg(listFile, staged, runtime.controller.signal);
        if (review?.strictFrames !== undefined) {
            const metadata = await probeOutput(staged);
            const expected = review.strictFrames / review.fps;
            if (Math.abs(metadata.duration - expected) > 1 / review.fps + 0.015) throw new Error(`严格时长验收失败：实际 ${metadata.duration.toFixed(3)} 秒，目标 ${expected.toFixed(3)} 秒`);
        }
        assertNotStopping(state, runtime.controller.signal);
        renameSync(staged, finalOutputFile(project));
        state.status = "done";
        state.progress = 100;
        state.stage = "成片制作完成";
        state.merge = {status: "done", output: `/api/projects/${encodeURIComponent(project.id)}/production/output`};
        save(project, state);
    }

    async function finalizeSingleShot(project: ProjectRef, state: ProductionState, client: ReturnType<typeof createH3Client>, runtime: Runtime) {
        const shot = state.shots[0];
        if (!shot) throw new Error("没有可输出的镜头");
        state.merge = {status: "running"};
        state.stage = "镜头已完成，正在输出成片";
        state.progress = 94;
        save(project, state);
        const review = state.agentOutput || state.durationSettings ? await prepareDurationReview(project, state, client, runtime) : undefined;
        const targetDuration = review?.shots[0]!.duration || shot.targetDuration || shot.input.duration || 5;
        const staged = join(project.directory, "production", "final.partial.mp4");
        await rm(staged, {force: true});
        if (state.agentOutput || targetDuration < completedClipDuration(shot)) {
            const source = review ? join(project.directory, 'production', 'shots', 'source-' + String(shot.number).padStart(3, '0') + '.mp4') : join(project.directory, 'production', 'single-source.mp4');
            if (!review) await copyShotSource(client, project, shot, source, runtime.controller.signal);
            await trimShot(source, staged, targetDuration, runtime.controller.signal, state.agentOutput, shot.subtitle, {
                ...shot.framing,
                fitMode: shot.framing?.fitMode || state.videoFit
            });
        } else {
            if (review) await copyFile(join(project.directory, 'production', 'shots', 'source-' + String(shot.number).padStart(3, '0') + '.mp4'), staged);
            else await copyShotSource(client, project, shot, staged, runtime.controller.signal);
        }
        if (review?.strictFrames !== undefined) {
            const metadata = await probeOutput(staged);
            const expected = review.strictFrames / review.fps;
            if (Math.abs(metadata.duration - expected) > 1 / review.fps + 0.015) throw new Error(`严格时长验收失败：实际 ${metadata.duration.toFixed(3)} 秒，目标 ${expected.toFixed(3)} 秒`);
        }
        assertNotStopping(state, runtime.controller.signal);
        renameSync(staged, finalOutputFile(project));
        state.status = "done";
        state.progress = 100;
        state.stage = "成片输出完成";
        state.merge = {
            status: "done",
            output: "/api/projects/" + encodeURIComponent(project.id) + "/production/output"
        };
        save(project, state);
    }

    async function run(project: ProjectRef, state: ProductionState, runtime: Runtime) {
        const client = runtime.client;
        try {
            const runShots = state.regenerateShotId
                ? state.shots.filter((shot) => shot.id === state.regenerateShotId)
                : state.shots;
            if (state.regenerateShotId && runShots.length !== 1) {
                throw new Error("要重新生成的镜头不存在");
            }
            for (const shot of runShots) {
                if (state.status === "paused") return;
                assertNotStopping(state, runtime.controller.signal);
                if (shot.status === "done") {
                    if (!shot.tailFrameUrl || shot.tailFrameSourceUrl !== shot.url || !existsSync(tailFrameFile(project, shot.id))) {
                        await ensureTailFrame(client, project, state, shot, runtime);
                    }
                    continue;
                }
                try {
                    await waitForVideo(client, project, state, shot, runtime);
                } catch (error) {
                    if (error instanceof StopRequested || runtime.controller.signal.aborted || state.status === "stopping") throw new StopRequested();
                    shot.status = "failed";
                    shot.error = error instanceof Error ? error.message : "镜头生成失败";
                    throw error;
                }
                await ensureTailFrame(client, project, state, shot, runtime);
            }
            if (state.status === "paused") return;
            assertNotStopping(state, runtime.controller.signal);
            if (state.regenerateShotId) {
                state.status = "done";
                state.progress = 100;
                state.error = undefined;
                state.stage = `镜头 ${runShots[0]!.number} 新版本已完成，请选择版本后重新输出`;
                state.merge = {status: "pending"};
                save(project, state);
                return;
            }
            if (state.shots.length === 1) await finalizeSingleShot(project, state, client, runtime);
            else await mergeShots(project, state, client, runtime);
        } catch (error) {
            if (error instanceof StopRequested || runtime.controller.signal.aborted || state.status === "stopping") return;
            const message = error instanceof Error ? error.message : "制作任务失败";
            state.status = "failed";
            state.error = message;
            state.stage = message;
            if (state.merge.status === "running") state.merge = {status: "failed", error: message};
            save(project, state);
        }
    }

    function ensure(project: ProjectRef, state: ProductionState) {
        if (state.status === "done" || state.status === "paused" || state.status === "stopping") return;
        const running = active.get(project.id);
        if (running) {
            // 失败/恢复请求可能和旧任务的 finally 重叠；等旧任务收尾后再入队。
            void running.then(() => {
                const latest = read(project);
                if (latest?.status === "queued") ensure(project, latest);
            });
            return;
        }
        const runtime: Runtime = {
            controller: new AbortController(),
            client: options.createClient?.() ?? createH3Client(),
            started: false,
            finished: false,
            submitting: false,
        };
        runtimes.set(project.id, runtime);
        live.set(project.id, state);
        const promise = queue.then(async () => {
            runtime.started = true;
            await run(project, state, runtime);
        }).finally(() => {
            runtime.finished = true;
            if (active.get(project.id) === promise) active.delete(project.id);
            if (runtimes.get(project.id) === runtime) runtimes.delete(project.id);
            if (!stopping.has(project.id) && live.get(project.id) === state) live.delete(project.id);
        });
        queue = promise.catch(() => undefined);
        active.set(project.id, promise);
    }

    function start(project: ProjectRef, canvas: CanvasRef) {
        const existing = read(project);
        if (existing?.status === "stopping") throw Object.assign(new Error("项目仍在停止中，请等待取消确认后再继续"), {status: 409});
        const state = existing?.status === "done" || existing?.status === "failed" ? create(project, canvas) : existing || create(project, canvas);
        state.status = "queued";
        state.error = undefined;
        save(project, state);
        ensure(project, state);
        return state;
    }

    function remix(project: ProjectRef, canvas: CanvasRef, assistant?: {
        shotIds: string[];
        mergeNodeId: string;
        output: { width: number; height: number; fps: number };
        fit?: VideoFit;
        durationSettings?: DurationSettings
    }) {
        const existing = read(project);
        if (existing && ["queued", "generating", "checking", "merging", "stopping"].includes(existing.status)) {
            throw Object.assign(new Error("当前制作任务尚未结束，暂时不能重新合并"), {status: 409});
        }
        const state = create(project, canvas, undefined, assistant);
        state.status = "queued";
        state.stage = "正在按当前选片与时间线重新输出";
        save(project, state);
        ensure(project, state);
        return state;
    }

    function regenerateShot(project: ProjectRef, canvas: CanvasRef, shotId: string) {
        const existing = read(project);
        if (existing && ["queued", "generating", "checking", "merging", "stopping"].includes(existing.status)) {
            throw Object.assign(new Error("当前制作任务尚未结束，暂时不能生成新版本"), {status: 409});
        }
        const state = create(project, canvas, shotId);
        state.status = "queued";
        state.stage = `正在为镜头 ${state.shots.find((shot) => shot.id === shotId)?.number || ""} 生成新版本`;
        save(project, state);
        ensure(project, state);
        return state;
    }

    function pause(project: ProjectRef, paused: boolean) {
        const state = read(project);
        if (!state) throw Object.assign(new Error("项目没有制作任务"), {status: 404});
        if (state.status === "stopping") throw Object.assign(new Error("项目仍在停止中，请等待取消确认后再继续"), {status: 409});
        if (!paused) state.stopDetached = false;
        state.status = paused ? "paused" : "queued";
        state.stage = paused ? "制作已暂停；当前镜头完成后停止后续任务" : "正在继续制作";
        save(project, state);
        if (!paused) ensure(project, state);
        return state;
    }

    function retry(project: ProjectRef, expectedUpdatedAt?: number) {
        const state = read(project);
        if (!state) throw Object.assign(new Error("项目没有制作任务"), {status: 404});
        if (state.status === "stopping") throw Object.assign(new Error("项目仍在停止中，请先重试停止并等待确认"), {status: 409});
        if (["queued", "generating", "checking", "merging"].includes(state.status)) {
            throw Object.assign(new Error("制作任务已在执行或核对中，请勿重复重试"), {status: 409});
        }
        if (expectedUpdatedAt !== undefined && state.updatedAt !== expectedUpdatedAt) {
            throw Object.assign(new Error("任务状态已更新，请刷新后再重试"), {status: 409});
        }
        for (const shot of state.shots) if (shot.status === "failed") {
            if (shot.jobId && options.media && ["failed", "cancelled", "detached"].includes(options.media.get(shot.jobId).status)) {
                shot.previousJobIds = [...new Set([...(shot.previousJobIds || []), shot.jobId])];
                shot.jobId = undefined;
                shot.jobTiming = undefined;
                shot.promptId = undefined;
                shot.clientRequestId = `production-retry-${randomUUID()}`;
                shot.submissionUncertain = false;
            }
            shot.status = "pending";
            shot.error = undefined;
        }
        if (state.merge.status === "failed") state.merge = {status: "pending"};
        state.progress = Math.round(state.shots.filter((shot) => shot.status === "done").length / state.shots.length * 85);
        state.status = "queued";
        state.error = undefined;
        state.stage = "正在重试制作任务";
        save(project, state);
        ensure(project, state);
        return state;
    }

    async function cancelShot(client: ReturnType<typeof createH3Client>, project: ProjectRef, state: ProductionState, shot: ProductionShot, detach = false) {
        if (shot.jobId && options.media) {
            const result = await options.media.cancel(shot.jobId, {allowDetach: false, detach});
            if (result.status === "succeeded" && result.assets[0]?.url) {
                shot.url = result.assets[0].url;
                shot.status = "done";
                shot.error = undefined;
                return;
            }
            shot.previousJobIds = [...new Set([...(shot.previousJobIds || []), shot.jobId])];
            shot.jobId = undefined;
            shot.jobTiming = undefined;
            shot.clientRequestId = undefined;
            shot.promptId = undefined;
            shot.status = "pending";
            shot.error = undefined;
            return;
        }
        const promptId = shot.promptId;
        if (!promptId) return;
        if (detach) {
            shot.abandonedPromptIds = [...new Set([...(shot.abandonedPromptIds || []), promptId])];
            shot.promptId = undefined;
            shot.submissionUncertain = false;
            shot.status = "pending";
            shot.error = undefined;
            return;
        }
        const deadline = Date.now() + Number(process.env.H3_CANCEL_TIMEOUT_MS || 30_000);
        let absentChecks = 0;
        let lastError = "";
        while (Date.now() < deadline) {
            try {
                const cancellation = await client.cancelVideo(promptId);
                const status = await client.videoStatus(promptId);
                if (cancellation.cancelled || status.status === "pending" || status.status === "running") shot.submissionUncertain = false;
                if (status.status === "done" && status.file) {
                    shot.file = status.file;
                    shot.url = publicVideoUrl(project.id, status.file);
                    shot.status = "done";
                    shot.error = undefined;
                    return;
                }
                if (status.status === "failed") break;
                if (status.status === "unknown" && !shot.submissionUncertain) {
                    absentChecks += 1;
                    if (absentChecks >= 2) break;
                } else {
                    absentChecks = 0;
                    lastError = shot.submissionUncertain ? "任务提交结果尚未确认，保留任务 ID 以防重复生成" : status.error || `任务仍处于 ${status.status} 状态`;
                }
            } catch (error) {
                lastError = error instanceof Error ? error.message : "无法连接 ComfyUI";
            }
            await sleep(1_000);
        }
        if (Date.now() >= deadline) throw new Error(lastError || `未能确认 ComfyUI 任务 ${promptId} 已停止`);
        shot.promptId = undefined;
        shot.submissionUncertain = false;
        shot.file = undefined;
        shot.url = undefined;
        shot.error = undefined;
        shot.status = "pending";
    }

    async function settleStop(project: ProjectRef, state: ProductionState, detach = false) {
        const runtime = runtimes.get(project.id);
        const submissionDeadline = Date.now() + 45_000;
        while (runtime?.submitting && Date.now() < submissionDeadline) await sleep(100);
        if (runtime?.submitting) throw new Error("任务提交尚未结束，暂时无法确认取消");

        const client = runtime?.client ?? options.createClient?.() ?? createH3Client();
        for (const shot of state.shots.filter((item) => item.status !== "done" && (item.promptId || item.jobId))) {
            await cancelShot(client, project, state, shot, detach);
            save(project, state);
        }
        const workerDeadline = Date.now() + 10_000;
        while (runtime?.started && !runtime.finished && Date.now() < workerDeadline) await sleep(50);
        if (runtime?.started && !runtime.finished) throw new Error("本地制作进程尚未退出");

        for (const shot of state.shots) {
            if (shot.status === "running") shot.status = "pending";
        }
        if (state.merge.status === "running") state.merge = {status: "pending"};
        state.status = "paused";
        state.stopDetached = detach;
        state.error = undefined;
        state.progress = Math.round(state.shots.filter((shot) => shot.status === "done").length / state.shots.length * 85);
        state.stage = detach ? "已停止跟踪制作；远端任务可能仍会执行或计费" : "制作已停止；已完成镜头已保留，可继续制作";
        save(project, state);
    }

    function stop(project: ProjectRef, detach = false) {
        const state = read(project);
        if (!state) throw Object.assign(new Error("项目没有制作任务"), {status: 404});
        if (state.status === "done") throw Object.assign(new Error("项目制作已经完成"), {status: 409});
        if (state.status === "paused") return state;
        state.status = "stopping";
        state.error = undefined;
        state.stage = "正在停止制作并取消模型任务…";
        live.set(project.id, state);
        save(project, state);
        runtimes.get(project.id)?.controller.abort(new StopRequested());
        if (!stopping.has(project.id)) {
            const task = settleStop(project, state, detach).catch((error) => {
                state.status = "stopping";
                state.error = error instanceof Error ? error.message : "无法确认制作任务已停止";
                state.stage = `停止尚未确认：${state.error}；可重试停止`;
                save(project, state);
            }).finally(() => {
                if (stopping.get(project.id) === task) stopping.delete(project.id);
                if (!active.has(project.id) && live.get(project.id) === state) live.delete(project.id);
            });
            stopping.set(project.id, task);
        }
        return state;
    }

    return {
        read, summary, detail, create, start, remix, regenerateShot, pause, retry, stop, ensure, syncCanvas,
        hasPendingWork: () => active.size > 0 || stopping.size > 0 || posterTasks.size > 0,
        isActive: (id: string) => {
            const project = options.findProject(id);
            return (!!runtimes.get(id)?.started && active.has(id)) || stopping.has(id) || !!(project && read(project)?.status === "stopping");
        },
        outputFile: finalOutputFile,
        posterFile: productionPosterFile,
        ensurePoster: async (project: ProjectRef): Promise<boolean> => {
            const pending = posterTasks.get(project.id);
            if (pending) return pending;
            if (!existsSync(finalOutputFile(project))) return false;
            const task = (async () => {
                const target = productionPosterFile(project);
                if (!existsSync(target) || statSync(target).mtimeMs < statSync(finalOutputFile(project)).mtimeMs) {
                    const staged = target.slice(0, -4) + ".partial.png";
                    await mkdir(dirname(target), {recursive: true});
                    try {
                        const useWsl = process.platform === "win32" && !process.env.FFMPEG_PATH;
                        const source = useWsl ? wslPath(finalOutputFile(project)) : finalOutputFile(project);
                        const output = useWsl ? wslPath(staged) : staged;
                        await executeFfmpeg(["-y", "-i", source, "-map", "0:v:0", "-vf", "blackframe=amount=0:threshold=32,metadata=select:key=lavfi.blackframe.pblack:value=95:function=less", "-frames:v", "1", "-update", "1", output], "提取成片封面");
                        // Entirely dark footage still needs an honest, decodable cover.
                        if (!existsSync(staged)) await executeFfmpeg(["-y", "-i", source, "-map", "0:v:0", "-frames:v", "1", "-update", "1", output], "提取成片封面");
                        await rm(target, {force: true});
                        renameSync(staged, target);
                    } finally {
                        await rm(staged, {force: true});
                    }
                }
                const sourceMtime = statSync(finalOutputFile(project)).mtimeMs;
                if (safeReadJson<OutputMetadata>(outputMetadataFile(project))?.sourceMtime !== sourceMtime) {
                    try {
                        const metadata = await probeOutput(finalOutputFile(project));
                        await writeFile(outputMetadataFile(project), JSON.stringify({
                            ...metadata,
                            sourceMtime
                        }), "utf8");
                    } catch { /* A metadata failure must not prevent a valid poster from being displayed. */
                    }
                }
                return true;
            })().finally(() => posterTasks.delete(project.id));
            posterTasks.set(project.id, task);
            return task;
        },
        tailFrameFile,
    };
}
