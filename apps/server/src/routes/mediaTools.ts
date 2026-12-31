import express from "express";
import {existsSync} from "node:fs";
import {basename, extname, join} from "node:path";
import {z} from "zod";
import type {ApplicationContext} from "../infrastructure/applicationContext";
import {resolveAssetPath} from "../modules/assets/assets";
import type {TextImage} from "../modules/assets/creationAttachments";
import {mediaToolPath, runFrameTool, runMediaToolPipe} from "../modules/media/ffmpegFrames";
import {generateStructuredText} from "../modules/models/modelText";
import {modelError} from "../modules/models/modelStore";
import {selectAgentModel} from "../modules/agent/agentModels";
import {readProjectAsset, writeProjectAsset} from "../modules/project/projectAssets";

export const MAX_ANALYSIS_SEGMENTS = 12;

export const mediaToolSchema = z.object({
    tool: z.enum(["extractAudio", "cutClip", "extractFrame", "detectScenes", "analyzeVideo", "splitGrid", "panoramaCapture", "separateAV"]),
    source: z.string().trim().min(1).max(2048),
    canvasId: z.string().trim().min(1).max(64),
    nodeId: z.string().trim().min(1).max(64),
    name: z.string().trim().max(255).optional(),
    start: z.number().finite().min(0).max(86400).optional(),
    duration: z.number().finite().min(0.1).max(600).optional(),
    timestamp: z.number().finite().min(0).max(86400).optional(),
    threshold: z.number().finite().min(0.05).max(0.95).optional(),
    rows: z.number().int().min(1).max(6).optional(),
    cols: z.number().int().min(1).max(6).optional(),
    yaw: z.number().finite().min(-180).max(180).optional(),
    pitch: z.number().finite().min(-90).max(90).optional(),
    fov: z.number().finite().min(20).max(140).optional(),
});

export type MediaToolRequest = z.infer<typeof mediaToolSchema>;

export const MAX_GRID_TILES = 36;

function outputStem(requested: string | undefined, fallback: string) {
    const raw = (requested || "").trim();
    const existing = extname(raw);
    const stem = existing && /^\.[a-zA-Z0-9]{1,10}$/.test(existing) ? raw.slice(0, -existing.length) : raw;
    return stem.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_").slice(0, 80) || fallback;
}

/** 把工具输出命名固定到预期扩展名，忽略用户传进来的奇怪后缀。 */
export function mediaOutputName(tool: MediaToolRequest["tool"], requested?: string) {
    const extension = tool === "extractAudio" ? ".mp3" : tool === "extractFrame" ? ".jpg" : tool === "cutClip" ? ".mp4" : "";
    if (!extension) return "";
    return outputStem(requested, tool) + extension;
}

/** 分离音视频同时产出的音频与无声视频命名。 */
export function separateOutputNames(requested?: string) {
    const stem = outputStem(requested, "separate");
    return {audio: `${stem}-音频.mp3`, video: `${stem}-视频.mp4`};
}

/** 宫格切分单块图片命名。 */
export function gridTileName(requested: string | undefined, row: number, column: number) {
    return `${outputStem(requested, "grid")}-宫格-${row + 1}-${column + 1}.png`;
}

/** 按真实帧时间戳切出的镜头片段；镜头太多时均匀抽取，避免一次生成过多节点。 */
export function frameAnalysisSegments(scenes: number[], max = MAX_ANALYSIS_SEGMENTS) {
    const unique = [...new Set(scenes.filter(value => Number.isFinite(value) && value >= 0).map(value => Math.round(value * 1000) / 1000))].sort((a, b) => a - b);
    const starts = unique.length ? unique : [0];
    const limit = Math.max(1, max);
    const picked = starts.length <= limit
        ? starts
        : Array.from({length: limit}, (_, index) => starts[Math.round(index * (starts.length - 1) / (limit - 1))]!);
    const selected = [...new Set(picked)];
    return selected.map((start, index) => ({
        index: index + 1,
        start,
        end: index + 1 < selected.length ? selected[index + 1] : undefined,
    }));
}

const frameAnalysisShotSchema = z.object({
    time: z.coerce.number().min(0).optional(),
    description: z.string().trim().min(1),
    camera: z.string().trim().optional(),
    text: z.string().trim().optional(),
});

const frameAnalysisDescriptionSchema = z.object({
    summary: z.string().trim().default(""),
    shots: z.array(frameAnalysisShotSchema).max(50).default([]),
});

const frameAnalysisInstruction = "请根据提供的视频关键帧（按时间顺序）进行拉片分析。"
    + "输出 JSON：{\"summary\":\"整体概述\",\"shots\":[{\"time\":秒数(数字),\"description\":\"画面内容\",\"camera\":\"景别/运镜\",\"text\":\"画面或字幕文字\"}]}。"
    + "只描述实际看到的内容，不要虚构未出现的细节。";

function imageMimeType(name: string) {
    const extension = extname(name).toLowerCase();
    return extension === ".png" ? "image/png" : extension === ".webp" ? "image/webp" : extension === ".gif" ? "image/gif" : "image/jpeg";
}

/** 从 ffmpeg metadata=print 输出中提取场景切换时间点（秒）。 */
export function parseSceneTimes(output: string, duration?: number) {
    const times = new Set<number>([0]);
    for (const match of output.matchAll(/pts_time:([\d.]+)/g)) {
        const value = Number(match[1]);
        if (Number.isFinite(value) && value >= 0 && (duration === undefined || value <= duration)) times.add(Math.round(value * 1000) / 1000);
    }
    return [...times].sort((a, b) => a - b).slice(0, 200);
}

async function resolveMediaSource(context: ApplicationContext, project: {id: string; directory: string}, source: string) {
    if (!source.startsWith("/")) {
        const file = await readProjectAsset(project.directory, source);
        return file.absolute;
    }
    const url = new URL(source, "http://h3.local");
    if (url.pathname.startsWith("/uploads/")) {
        const filename = decodeURIComponent(url.pathname.slice("/uploads/".length));
        if (!filename || filename !== basename(filename)) throw mediaToolError(400, "视频地址无效");
        return join(context.uploadsDirectory, filename);
    }
    if (url.pathname === "/api/projects/" + encodeURIComponent(project.id) + "/assets") {
        const path = url.searchParams.get("path") || "";
        if (!path) throw mediaToolError(400, "请指定视频素材");
        return (await readProjectAsset(project.directory, path)).absolute;
    }
    if (/^\/api\/projects\/[^/]+\/assets$/.test(url.pathname)) {
        throw mediaToolError(403, "不能跨项目处理素材");
    }
    if (url.pathname === "/api/assets/read") {
        const file = await resolveAssetPath(context.options.dataDirectory, url.searchParams.get("path") || "");
        if (!existsSync(file.absolute)) throw mediaToolError(404, "素材不存在");
        return file.absolute;
    }
    throw mediaToolError(400, "该视频地址不能用于媒体工具，请先上传或保存到项目");
}

function mediaToolError(status: number, message: string) {
    return Object.assign(new Error(message), {status});
}

const mediaCommonArgs = ["-hide_banner", "-loglevel", "error", "-y", "-threads", "1", "-filter_threads", "1", "-protocol_whitelist", "file,pipe"];

async function detectSceneTimes(input: string, threshold: number, signal?: AbortSignal) {
    const output = await runFrameTool("ffmpeg", [
        ...mediaCommonArgs, "-i", input,
        "-vf", `select='gt(scene,${threshold})',metadata=mode=print:file=-`,
        "-an", "-f", "null", "-"
    ], signal);
    return parseSceneTimes(output);
}

function extractAudioBytes(input: string, signal?: AbortSignal) {
    return runMediaToolPipe("ffmpeg", [...mediaCommonArgs, "-i", input, "-vn", "-map", "0:a:0", "-c:a", "libmp3lame", "-q:a", "2", "-f", "mp3", "pipe:1"], signal);
}

function extractFrameBytes(input: string, timestamp: number, signal?: AbortSignal) {
    return runMediaToolPipe("ffmpeg", [...mediaCommonArgs, "-ss", String(timestamp), "-i", input, "-map", "0:v:0", "-frames:v", "1", "-f", "image2pipe", "-vcodec", "mjpeg", "-q:v", "2", "pipe:1"], signal);
}

function cutClipBytes(input: string, start: number, duration: number | undefined, signal?: AbortSignal) {
    return runMediaToolPipe("ffmpeg", [
        ...mediaCommonArgs, "-ss", String(start), ...(duration === undefined ? [] : ["-t", String(duration)]), "-i", input,
        "-map", "0:v:0", "-map", "0:a:0?",
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-b:a", "192k",
        "-movflags", "frag_keyframe+empty_moov+default_base_moof", "-f", "mp4", "pipe:1"
    ], signal);
}

function splitGridTileBytes(input: string, rows: number, cols: number, row: number, column: number, signal?: AbortSignal) {
    return runMediaToolPipe("ffmpeg", [
        ...mediaCommonArgs, "-i", input,
        "-vf", `crop=w=iw/${cols}:h=ih/${rows}:x=(iw/${cols})*${column}:y=(ih/${rows})*${row}`,
        "-frames:v", "1", "-f", "image2pipe", "-vcodec", "png", "pipe:1"
    ], signal);
}

function panoramaCaptureBytes(input: string, yaw: number, pitch: number, fov: number, signal?: AbortSignal) {
    return runMediaToolPipe("ffmpeg", [
        ...mediaCommonArgs, "-i", input,
        "-vf", `v360=input=equirect:output=flat:yaw=${yaw}:pitch=${pitch}:h_fov=${fov}:w=1280:h=720`,
        "-frames:v", "1", "-f", "image2pipe", "-vcodec", "mjpeg", "-q:v", "2", "pipe:1"
    ], signal);
}

function extractVideoOnlyBytes(input: string, signal?: AbortSignal) {
    return runMediaToolPipe("ffmpeg", [
        ...mediaCommonArgs, "-i", input,
        "-map", "0:v:0", "-an",
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-pix_fmt", "yuv420p",
        "-movflags", "frag_keyframe+empty_moov+default_base_moof", "-f", "mp4", "pipe:1"
    ], signal);
}

export function installMediaToolsRoutes(app: express.Express, context: ApplicationContext) {
    const {tracked, requireProject} = context;
    app.post("/api/projects/:id/media-tools", tracked(async (req, res, next) => {
        try {
            const project = requireProject(req.params.id);
            if (!project) return res.status(404).json({code: 404, data: null, message: "项目不存在"});
            const request = mediaToolSchema.parse(req.body);
            if (request.tool === "cutClip" && request.duration === undefined) throw mediaToolError(400, "请填写截取时长");
            const source = await resolveMediaSource(context, project, request.source);
            const controller = new AbortController();
            const onClose = () => {
                if (!res.writableEnded) controller.abort(new Error("媒体处理已取消"));
            };
            res.on("close", onClose);
            try {
                const input = mediaToolPath(source);
                const threshold = request.threshold ?? 0.35;
                if (request.tool === "detectScenes" || request.tool === "analyzeVideo") {
                    const scenes = await detectSceneTimes(input, threshold, controller.signal);
                    if (request.tool === "detectScenes") {
                        return res.json({
                            code: 200,
                            data: {kind: "frameAnalysis", scenes},
                            message: "已识别视频镜头切换点",
                        });
                    }
                    const saveResult = async (name: string, bytes: Buffer) => {
                        const relativePath = await writeProjectAsset(project.directory, request.canvasId, request.nodeId, name, bytes);
                        return {
                            path: relativePath,
                            url: `/api/projects/${encodeURIComponent(project.id)}/assets?path=${encodeURIComponent(relativePath)}`,
                            name,
                        };
                    };
                    const segments = frameAnalysisSegments(scenes);
                    const keyframes: Array<{index: number; time: number; path: string; url: string; name: string}> = [];
                    const clips: Array<{index: number; start: number; end?: number; path: string; url: string; name: string}> = [];
                    for (const segment of segments) {
                        if (controller.signal.aborted) break;
                        const frameName = `镜头${segment.index}关键帧.jpg`;
                        try {
                            const bytes = await extractFrameBytes(input, segment.start, controller.signal);
                            if (bytes.length) keyframes.push({index: segment.index, time: segment.start, ...(await saveResult(frameName, bytes))});
                        } catch (error) {
                            if (controller.signal.aborted) throw error;
                        }
                        const clipName = `镜头${segment.index}片段.mp4`;
                        try {
                            const duration = segment.end === undefined ? undefined : Math.max(0.1, segment.end - segment.start);
                            const bytes = await cutClipBytes(input, segment.start, duration, controller.signal);
                            if (bytes.length) clips.push({index: segment.index, start: segment.start, end: segment.end, ...(await saveResult(clipName, bytes))});
                        } catch (error) {
                            if (controller.signal.aborted) throw error;
                        }
                    }
                    let audio: {path: string; url: string; name: string} | undefined;
                    try {
                        const bytes = await extractAudioBytes(input, controller.signal);
                        if (bytes.length) audio = await saveResult("原音轨.mp3", bytes);
                    } catch (error) {
                        // 无声视频没有原音轨，不影响画面拉片结果。
                        if (controller.signal.aborted) throw error;
                    }
                    if (!clips.length && !keyframes.length) throw mediaToolError(500, "未能生成拉片结果");
                    return res.status(201).json({
                        code: 201,
                        data: {kind: "frameAnalysis", scenes, keyframes, clips, audio},
                        message: "拉片分析完成",
                    });
                }
                const saveResult = async (name: string, bytes: Buffer) => {
                    const relativePath = await writeProjectAsset(project.directory, request.canvasId, request.nodeId, name, bytes);
                    return {
                        path: relativePath,
                        url: `/api/projects/${encodeURIComponent(project.id)}/assets?path=${encodeURIComponent(relativePath)}`,
                        name,
                    };
                };
                if (request.tool === "splitGrid") {
                    const rows = request.rows ?? 2, cols = request.cols ?? 2;
                    if (rows * cols > MAX_GRID_TILES) throw mediaToolError(400, "宫格切分最多支持 36 张");
                    const items: Array<{index: number; row: number; column: number; path: string; url: string; name: string}> = [];
                    for (let row = 0; row < rows; row++) {
                        for (let column = 0; column < cols; column++) {
                            if (controller.signal.aborted) break;
                            const bytes = await splitGridTileBytes(input, rows, cols, row, column, controller.signal);
                            if (!bytes.length) continue;
                            items.push({
                                index: row * cols + column + 1, row, column,
                                ...(await saveResult(gridTileName(request.name || request.nodeId, row, column), bytes)),
                            });
                        }
                    }
                    if (!items.length) throw mediaToolError(500, "宫格切分没有生成有效图片");
                    return res.status(201).json({
                        code: 201,
                        data: {kind: "images", items},
                        message: "宫格切分完成",
                    });
                }
                if (request.tool === "panoramaCapture") {
                    const bytes = await panoramaCaptureBytes(input, request.yaw ?? 0, request.pitch ?? 0, request.fov ?? 90, controller.signal);
                    if (!bytes.length) throw mediaToolError(500, "全景截图没有生成有效图片");
                    const saved = await saveResult(mediaOutputName("extractFrame", request.name || "全景截图"), bytes);
                    return res.status(201).json({
                        code: 201,
                        data: {kind: "image", ...saved},
                        message: "全景截图完成",
                    });
                }
                if (request.tool === "separateAV") {
                    const names = separateOutputNames(request.name || request.nodeId);
                    const videoBytes = await extractVideoOnlyBytes(input, controller.signal);
                    if (!videoBytes.length) throw mediaToolError(500, "分离音视频没有生成有效视频");
                    const video = await saveResult(names.video, videoBytes);
                    let audio: {path: string; url: string; name: string} | undefined;
                    try {
                        const audioBytes = await extractAudioBytes(input, controller.signal);
                        if (audioBytes.length) audio = await saveResult(names.audio, audioBytes);
                    } catch (error) {
                        // 无声视频没有音轨，仍然返回分离后的视频。
                        if (controller.signal.aborted) throw error;
                    }
                    return res.status(201).json({
                        code: 201,
                        data: {kind: "separateAV", video, audio},
                        message: "分离音视频完成",
                    });
                }
                const outputName = mediaOutputName(request.tool, request.name || request.nodeId);
                // 全部结果走 stdout 管道由服务端落盘：部分 Windows 环境下子进程 ffmpeg
                // 直接创建输出文件会返回 Permission denied，而输入读取不受影响。
                let bytes: Buffer;
                if (request.tool === "extractAudio") {
                    bytes = await extractAudioBytes(input, controller.signal);
                } else if (request.tool === "extractFrame") {
                    bytes = await extractFrameBytes(input, request.timestamp ?? 0, controller.signal);
                } else {
                    bytes = await cutClipBytes(input, request.start ?? 0, request.duration, controller.signal);
                }
                if (!bytes.length) throw mediaToolError(500, "媒体工具没有生成有效文件");
                const relativePath = await writeProjectAsset(project.directory, request.canvasId, request.nodeId, outputName, bytes);
                const kind = request.tool === "extractAudio" ? "audio" : request.tool === "extractFrame" ? "image" : "video";
                res.status(201).json({
                    code: 201,
                    data: {
                        path: relativePath,
                        url: `/api/projects/${encodeURIComponent(project.id)}/assets?path=${encodeURIComponent(relativePath)}`,
                        kind,
                        name: outputName,
                    },
                    message: "媒体处理完成",
                });
            } catch (error) {
                if (error instanceof Error) error.message = error.message.replace(/ffmpeg 抽帧失败/g, "媒体处理失败");
                throw error;
            } finally {
                res.off("close", onClose);
            }
        } catch (error) {
            next(error);
        }
    }));
    app.post("/api/projects/:id/frame-analysis/describe", tracked(async (req, res, next) => {
        try {
            const project = requireProject(req.params.id);
            if (!project) return res.status(404).json({code: 404, data: null, message: "项目不存在"});
            const input = z.object({
                modelId: z.string().trim().min(1).max(128).optional(),
                prompt: z.string().trim().max(4000).optional(),
                images: z.array(z.object({
                    url: z.string().trim().min(1).max(2048),
                    name: z.string().trim().max(255).optional(),
                    time: z.number().finite().min(0).max(86400).optional(),
                })).min(1).max(MAX_ANALYSIS_SEGMENTS),
            }).parse(req.body);
            const images: TextImage[] = [];
            for (const image of input.images) {
                const resolved = await context.resolveVideoReference({url: image.url, name: image.name}, project.id);
                images.push({mimeType: imageMimeType(resolved.name), data: resolved.content.toString("base64")});
            }
            const selected = (() => {
                try {
                    return selectAgentModel(context.modelStore, "text", {projectId: project.id, override: input.modelId, vision: true}).model;
                } catch (error) {
                    if (!input.modelId && (error as {errorCode?: string}).errorCode === "NO_COMPATIBLE_MODEL") {
                        throw modelError("VISION_UNSUPPORTED", "当前没有启用的识图文本模型，请先在模型设置中配置支持图片理解的文本模型");
                    }
                    throw error;
                }
            })();
            const release = context.modelStore.lockText(selected.provider.id);
            try {
                const response = await generateStructuredText(selected, frameAnalysisInstruction, {
                    prompt: input.prompt || "",
                    frames: input.images.map((image, index) => ({image: index + 1, time: image.time})),
                }, {role: "你是专业的影视拉片分析助手。", images});
                const parsed = frameAnalysisDescriptionSchema.safeParse(response);
                if (!parsed.success) throw modelError("STRUCTURED_OUTPUT_INVALID", "模型未返回有效的拉片分析结果，请重试或更换模型", 502);
                return res.json({
                    code: 200,
                    data: {...parsed.data, modelId: selected.model.id, modelName: selected.model.displayName},
                    message: "AI 拉片分析完成",
                });
            } finally {
                release();
            }
        } catch (error) {
            next(error);
        }
    }));
}
