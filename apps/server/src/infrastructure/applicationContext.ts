import { supportedVideoResolution } from '@h3-video/shared/resolutionProfiles';
import type { Database } from "bun:sqlite";
import express from "express";
import { randomUUID } from "node:crypto";
import { accessSync, constants, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { basename, extname, join, parse, resolve } from "node:path";
import { z } from "zod";
import { createAgentProjectManager } from '../modules/agent/agentProject';
import { readAssetFile } from "../modules/assets/assets";
import { attachmentIdsSchema, createAttachmentStore } from '../modules/assets/creationAttachments';
import { createGenerationTaskControls } from "../modules/generation/generationTaskControls";
import { createGenerationTasks } from "../modules/generation/generationTasks";
import { createLocalModelManager, type LocalModelDependencies } from "../modules/localModels/manager";
import { createVideoFrames } from "../modules/media/videoFrames";
import { createVideoReviews } from "../modules/media/videoReviews";
import { createVideoReworks } from "../modules/media/videoReworks";
import { createH3Client } from "../modules/models/h3Client";
import { createModelMedia } from "../modules/models/modelMedia";
import { createModelStore, modelError } from "../modules/models/modelStore";
import { createProductionManager } from "../modules/production/production";
import { readProjectAsset, writeProjectAsset } from "../modules/project/projectAssets";
import { projectPresentation as buildProjectPresentation } from "../modules/project/projectPresentation";
import { directoryExists, emptyCanvas, getSetting, getWorkspaceRoot, uniqueProjectDirectory, writeCanvasFile, writeProjectMeta } from "../modules/project/workspace";
import { buildStoryboardPlanningBrief, distributeShotDurations, modelDurationFor, parseStoryboardBrief } from "../modules/storyboard/storyboardBrief";
import { composeVideoPrompt } from "../modules/storyboard/videoPrompt";
import { createActivity } from "./activity";
export const nodeSchema = z
    .object({
    id: z.string().min(1),
    type: z.string().min(1),
    position: z.object({ x: z.number(), y: z.number() }),
    data: z.record(z.string(), z.unknown()),
    style: z.union([z.string(), z.record(z.string(), z.unknown())]).optional(),
    parentNode: z.string().optional(),
    extent: z.unknown().optional(),
    selected: z.boolean().optional(),
    width: z.number().optional(),
    height: z.number().optional(),
})
    .passthrough();
export const edgeSchema = z
    .object({
    id: z.string().min(1),
    source: z.string().min(1),
    target: z.string().min(1),
    sourceHandle: z.string().nullable().optional(),
    targetHandle: z.string().nullable().optional(),
    type: z.string().optional(),
    animated: z.boolean().optional(),
    label: z.string().optional(),
})
    .passthrough();
export const videoInputSchema = z.object({
    prompt: z.string().trim().min(1).max(12000),
    projectId: z.string().trim().min(1).max(128).optional(),
    ratio: z.enum(["16:9", "9:16", "1:1", "4:3", "3:4"]).optional(),
    resolution: z.enum(["model-default", "240p", "480p", "720p", "1080p", "1440p", "2160p"]).optional(),
    duration: z.union([z.literal(5), z.literal(10), z.literal(15)]).optional(),
    fps: z.literal(24).optional(),
    seed: z.number().int().min(0).max(0xffffffff).optional(),
    firstFrame: z.object({ url: z.string().trim().min(1).max(4096), name: z.string().trim().min(1).max(255).optional() }).optional(),
    lastFrame: z.object({ url: z.string().trim().min(1).max(4096), name: z.string().trim().min(1).max(255).optional() }).optional(),
    continuity: z.object({ storyBible: z.object({ premise: z.string(), characters: z.string(), setting: z.string(), visualRules: z.string() }).optional(), storyBeat: z.string().optional(), startState: z.string().optional(), action: z.string().optional(), endState: z.string().optional(), continuityNotes: z.string().optional(), screenText: z.string().optional(), overlayText: z.string().optional(), audioCue: z.string().optional(), transition: z.string().optional() }).optional(),
});
export const storyboardPlanSchema = z.object({
    attachmentIds: attachmentIdsSchema.optional(), useAttachmentImages: z.boolean().optional(),
    textMode: z.enum(["model", "rules"]).optional(),
    textModelId: z.string().min(1).optional(),
    draftId: z.string().optional(),
    prompt: z.string().trim().min(1).max(12000),
    duration: z.number().int().min(5).max(120).optional(),
    shots: z.number().int().min(1).max(24).optional(),
    ratio: z.enum(["16:9", "9:16", "1:1", "4:3", "3:4"]).optional(),
    style: z.string().trim().max(80).optional(),
    pace: z.enum(["快节奏", "标准", "舒缓"]).optional(),
});
export const confirmedStoryboardSchema = z.object({
    textMode: z.enum(["model", "rules"]).optional(),
    textModelId: z.string().optional(),
    videoModelId: z.string().optional(),
    videoResolution: z.string().max(30).optional(),
    executionSource: z.record(z.string(), z.unknown()).optional(),
    analysisSource: z.record(z.string(), z.unknown()).optional(),
    id: z.string().min(1),
    title: z.string().min(1),
    source: z.string(),
    model: z.string(),
    duration: z.number().positive(),
    ratio: z.string(),
    style: z.string(),
    detected: z.object({
        title: z.string(),
        targetDuration: z.number().positive(),
        shotCount: z.number().int().positive(),
        ratio: z.string(),
        style: z.string(),
        pace: z.string(),
        characters: z.string(),
        bgm: z.string(),
        ambience: z.string(),
        voice: z.string().optional(),
        subtitleStyle: z.string().optional(),
        paceDetail: z.string().optional(),
        contentType: z.enum(["advertisement", "narrative"]).optional(),
        visualInstructions: z.array(z.string()),
        explicitShotDurations: z.boolean(),
    }).optional(),
    audioPlan: z.object({
        bgm: z.string(),
        ambience: z.string(),
        voice: z.string(),
        subtitleStyle: z.string(),
    }).optional(),
    storyBible: z.object({ premise: z.string(), characters: z.string(), setting: z.string(), visualRules: z.string() }).optional(),
    shots: z.array(z.object({
        id: z.string().min(1),
        title: z.string(),
        script: z.string(),
        videoPrompt: z.string(),
        prompt: z.string(),
        duration: z.number().positive(),
        camera: z.string(),
        narration: z.string(),
        narrationRole: z.string().optional(),
        voiceType: z.enum(["旁白", "台词", ""]).optional(),
        startTime: z.number().nonnegative().optional(),
        endTime: z.number().positive().optional(),
        storyBeat: z.string().optional(),
        characters: z.array(z.string()).optional(),
        location: z.string().optional(),
        startState: z.string().optional(),
        action: z.string().optional(),
        endState: z.string().optional(),
        continuityFrom: z.string().optional(),
        continuityNotes: z.string().optional(),
        effectiveVideoPrompt: z.string().optional(),
        subtitle: z.string().optional(),
        screenText: z.string().optional(),
        overlayText: z.string().optional(),
        audioCue: z.string().optional(),
        transition: z.string().optional(),
        targetDuration: z.number().positive().optional(),
        modelDuration: z.number().positive().max(120).optional(),
        durationSource: z.enum(["user", "ai"]).optional(),
    })).min(1).max(24),
});
export type StoryboardShot = {
    id: string;
    title: string;
    script: string;
    videoPrompt: string;
    prompt: string;
    duration: number;
    camera: string;
    narration: string;
    narrationRole?: string;
    voiceType?: "旁白" | "台词" | "";
    startTime?: number;
    endTime?: number;
    storyBeat?: string;
    characters?: string[];
    location?: string;
    startState?: string;
    action?: string;
    endState?: string;
    continuityFrom?: string;
    continuityNotes?: string;
    effectiveVideoPrompt?: string;
    subtitle?: string;
    screenText?: string;
    overlayText?: string;
    audioCue?: string;
    transition?: string;
    targetDuration?: number;
    modelDuration?: number;
    durationSource?: "user" | "ai";
};
export function parseRequestedDuration(text: string) {
    const minute = text.match(/(\d+(?:\.\d+)?)\s*(?:分钟|分)/);
    if (minute)
        return Math.max(5, Math.min(120, Math.round(Number(minute[1]) * 60)));
    const seconds = text.match(/(\d+(?:\.\d+)?)\s*(?:秒|s)\b/i);
    return seconds ? Math.max(5, Math.min(120, Math.round(Number(seconds[1])))) : undefined;
}
export const H3_STORYBOARD_STYLE_IDS = new Set([
    "auto", "courseware", "whiteboard", "blackboard", "infographic", "technical", "cinematic", "documentary",
    "commercial", "product", "architectural", "food", "vintage", "animation", "cartoon", "anime", "illustration",
    "storybook", "ink", "clay", "pixel", "lowpoly", "scifi", "fantasy", "cyberpunk", "minimal", "custom",
]);
export function normalizeH3StoryboardStyle(style?: string) {
    if (!style)
        return "auto";
    if (H3_STORYBOARD_STYLE_IDS.has(style))
        return style;
    const hints: Array<[
        RegExp,
        string
    ]> = [
        [/赛博|霓虹/, "cyberpunk"], [/科幻|未来科技/, "scifi"], [/奇幻|梦境/, "fantasy"], [/绘本|水彩/, "storybook"],
        [/水墨|国风/, "ink"], [/白板/, "whiteboard"], [/黑板|板书/, "blackboard"], [/教学|课件/, "courseware"],
        [/信息图|扁平/, "infographic"], [/剖面|结构演示|技术演示/, "technical"], [/产品|棚拍|微距/, "product"],
        [/建筑|空间可视化/, "architectural"], [/美食|烹饪/, "food"], [/复古|胶片/, "vintage"], [/日系动画|动漫/, "anime"],
        [/卡通/, "cartoon"], [/动画|定格/, "animation"], [/插画/, "illustration"], [/像素/, "pixel"], [/低多边形/, "lowpoly"],
        [/广告|商业/, "commercial"], [/纪实|纪录|生活随拍/, "documentary"], [/电影|写实/, "cinematic"],
    ];
    return hints.find(([pattern]) => pattern.test(style))?.[1] ?? "auto";
}
export function applyStoryboardContinuity(plan: ReturnType<typeof heuristicStoryboard> | NonNullable<Awaited<ReturnType<typeof requestH3Storyboard>>>, originalPrompt: string, brief = parseStoryboardBrief(originalPrompt)) {
    const advertisement = brief.settings.contentType === "advertisement";
    const storyBible = {
        premise: brief.settings.title || originalPrompt,
        characters: advertisement
            ? "保持产品主体、海报主视觉、LOGO、品牌标识和关键元素造型一致；没有明确人物时不要虚构固定角色"
            : brief.settings.characters
                ? brief.settings.characters + "；所有镜头中人物身份、外貌、发型与服装保持一致"
                : "所有镜头中人物身份、外貌、发型与服装保持一致",
        setting: advertisement
            ? "允许主视觉、局部特写、信息版式和使用场景切换；品牌色、产品比例、材质、光效和设计语言保持一致"
            : "所有镜头中地点、时间、天气、陈设与光线保持一致",
        visualRules: [plan.style, brief.settings.paceDetail, brief.settings.ratio, ...brief.settings.visualInstructions,
            advertisement ? "按快切和卡点建立剪辑交接点；标题、卖点、价格、LOGO 和 CTA 由后期叠加，画面预留安全区，不直接生成这些文字" : "统一色彩、光线、画幅和镜头语言；无字幕、无水印",
        ].filter(Boolean).join("；"),
    };
    let previousEnd = "";
    const sourceShots = plan.shots.map((shot) => ({ ...shot }));
    plan.shots = sourceShots.map((shot, index) => {
        const current = shot as StoryboardShot;
        const storyBeat = current.storyBeat || current.script || current.prompt;
        // 后续镜头必须从上一镜头的真实结束状态开始，避免 Qwen 的占位文本破坏连续性。
        const startState = index === 0 ? current.startState || "故事开始：" + storyBeat : previousEnd;
        const action = current.action || storyBeat;
        const endState = current.endState || action + "完成，人物、道具和空间关系保持可供下一镜头承接的状态" + (current.transition ? `；已建立“${current.transition}”剪辑交接点` : "");
        const continuityFrom = index ? sourceShots[index - 1]?.id : undefined;
        const continuityNotes = index ? "必须从上一镜头结束状态直接开始：" + startState : "建立统一人物、场景和视觉基准";
        const effectiveVideoPrompt = ["故事主线：" + storyBible.premise, "人物统一设定：" + storyBible.characters, "场景统一设定：" + storyBible.setting, "视觉统一规则：" + storyBible.visualRules, "本镜头剧情推进：" + storyBeat, "镜头开始状态：" + startState, "本镜头动作：" + action, "镜头结束状态：" + endState, continuityNotes, current.screenText ? "画面内必须准确显示的文字：" + current.screenText.replace(/\n/g, " / ") : "", current.overlayText ? "为后期叠加文案预留清晰安全区，不要直接生成文案文字" : "", current.transition ? "镜头结尾为后期“" + current.transition + "”预留清晰剪辑点" : "", "生成内容：" + (current.videoPrompt || current.prompt)].filter(Boolean).join("。") + "。";
        previousEnd = endState;
        return { ...shot, storyBeat, characters: [], location: storyBible.setting, startState, action, endState, continuityFrom, continuityNotes, effectiveVideoPrompt };
    });
    return { ...plan, storyBible };
}
export function heuristicStoryboard(input: z.infer<typeof storyboardPlanSchema>) {
    const brief = parseStoryboardBrief(input.prompt, input);
    const detected = brief.settings;
    const duration = detected.targetDuration ?? input.duration ?? parseRequestedDuration(input.prompt) ?? 15;
    const count = brief.explicitShots.length || input.shots || detected.shotCount || Math.max(1, Math.min(12, Math.round(duration / 5)));
    const distributedDurations = distributeShotDurations(duration, count);
    const creativeBody = input.prompt
        .replace(/\*\*/g, "")
        .split(/(?:^|\n)\s*(?:分镜脚本|时间\s+画面|拍摄(?:\s*\/\s*生成)?提示|生成提示)\s*[：:]?/i)[0] || input.prompt;
    const fragments = creativeBody.split(/[，。；;.!！？?\r\n]/).map((part) => part.replace(/^\s*(?:视频主题|主题|时长|风格|人物|BGM)\s*[：:]\s*/, "").trim()).filter(Boolean);
    const style = input.style || detected.style || "电影感";
    const cameras = ["全景建立环境，缓慢推近", "中景跟随主体动作", "近景捕捉关键细节", "特写收束情绪"];
    const phases = ["建立人物、场景与事件起点", "承接前一状态并推动主体采取行动", "呈现关键变化、转折或重要细节", "完成动作并收束情绪与结果"];
    const explicit = brief.explicitShots;
    const shots: StoryboardShot[] = Array.from({ length: count }, (_, index) => {
        const authored = explicit[index];
        const fragment = authored?.scene || fragments[index % Math.max(1, fragments.length)] || input.prompt;
        const camera = cameras[index % cameras.length];
        const phaseIndex = count === 1 ? 3 : Math.min(3, Math.floor(index * 4 / count));
        const storyBeat = authored ? fragment : phases[phaseIndex] + "：" + fragment;
        const targetDuration = authored?.duration || distributedDurations[index] || 5;
        const modelDuration = modelDurationFor(targetDuration);
        return {
            id: crypto.randomUUID(),
            title: `镜头 ${index + 1}`,
            script: storyBeat,
            videoPrompt: `${storyBeat}。${camera}，${style}，保持人物、场景、光线与色彩连续；无字幕、无水印。`,
            prompt: `${storyBeat}。${camera}，${style}，保持人物、场景、光线与色彩连续；无字幕、无水印。`,
            duration: targetDuration,
            targetDuration,
            modelDuration,
            durationSource: authored ? "user" : "ai",
            camera,
            narration: authored?.narration || "",
            narrationRole: authored?.narrationRole || "",
            subtitle: authored?.subtitle || "",
            screenText: authored?.screenText || "",
            overlayText: authored?.overlayText || "",
            audioCue: authored?.audioCue || "",
            transition: authored?.transition || "",
        };
    });
    return {
        title: detected.title || input.prompt.slice(0, 40),
        source: "本地规则规划（Qwen 当前不可用）",
        model: "本地规则",
        duration,
        shots,
        ratio: input.ratio || detected.ratio || "16:9",
        style,
        detected,
    };
}
export async function storyboardServiceError(response: Response, fallback: string) {
    const body = await response.json().catch(() => null) as {
        error?: string;
        message?: string;
    } | null;
    const detail = typeof body?.error === "string" ? body.error : typeof body?.message === "string" ? body.message : "";
    return modelError("STORYBOARD_SERVICE_ERROR", detail || `${fallback}（HTTP ${response.status}）`, 502);
}
export async function requestH3Storyboard(input: z.infer<typeof storyboardPlanSchema>, timeoutMs = 20 * 60000, connection?: {
    baseUrl: string;
    credential: string;
}, strict = false) {
    if (!connection && !process.env.H3_STORYBOARD_URL)
        return null;
    const baseUrl = (connection?.baseUrl || process.env.H3_STORYBOARD_URL || "http://127.0.0.1:8399").replace(/\/$/, "");
    // An explicit connection owns its credentials. Never try a developer's key
    // or read credentials from another application's data directory.
    const key = connection ? connection.credential : process.env.H3_STORYBOARD_KEY || "";
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const planningBrief = buildStoryboardPlanningBrief(input.prompt, input);
        const response = await fetch(`${baseUrl}/api/storyboard${key ? `?key=${encodeURIComponent(key)}` : ""}`, {
            method: "POST",
            headers: { "Content-Type": "application/json", ...(key ? { Authorization: `Bearer ${key}` } : {}) },
            body: JSON.stringify({ brief: planningBrief, durationSeconds: input.duration, segments: input.shots, ratio: input.ratio, style: normalizeH3StoryboardStyle(input.style), pace: input.pace }),
            signal: controller.signal,
            redirect: "error",
        });
        if (!response.ok)
            throw await storyboardServiceError(response, "本地分镜服务拒绝了这次规划");
        const started = await response.json() as {
            planning_id?: string;
        };
        if (!started.planning_id)
            throw modelError("STORYBOARD_SERVICE_ERROR", "本地分镜服务没有返回 planning_id", 502);
        let payload: {
            status?: string;
            message?: string;
            result?: {
                title?: string;
                source?: string;
                durationSeconds?: number;
                shots?: Array<Record<string, unknown>>;
            };
        } | undefined;
        while (!controller.signal.aborted) {
            const status = await fetch(`${baseUrl}/api/storyboard/${encodeURIComponent(started.planning_id)}${key ? `?key=${encodeURIComponent(key)}` : ""}`, {
                headers: key ? { Authorization: `Bearer ${key}` } : {}, signal: controller.signal, redirect: "error",
            });
            if (!status.ok)
                throw await storyboardServiceError(status, "本地分镜服务在查询进度时返回错误");
            payload = await status.json();
            if (payload?.status === "complete")
                break;
            if (payload?.status === "error")
                throw modelError("STORYBOARD_SERVICE_ERROR", payload.message || "本地分镜服务报告规划失败", 502);
            await new Promise((resolve) => setTimeout(resolve, 2000));
        }
        if (controller.signal.aborted)
            throw modelError("STORYBOARD_TIMEOUT", `本地分镜服务在 ${Math.round(timeoutMs / 1000)} 秒内没有完成规划，请调大该模型的超时时间后重试`, 504);
        const result = payload?.result;
        if (!result?.shots?.length)
            throw modelError("STORYBOARD_SERVICE_ERROR", "本地分镜服务返回了完成状态，但没有镜头数据", 502);
        const rawShots = result.shots;
        const shots = rawShots.map((shot, index) => {
            const videoPrompt = typeof shot.videoPrompt === "string" ? shot.videoPrompt : typeof shot.prompt === "string" ? shot.prompt : [shot.startState, shot.action, shot.endState, shot.camera].filter((item) => typeof item === "string").join("。") || input.prompt;
            const script = typeof shot.script === "string" ? shot.script : [shot.action, shot.narration].filter((item) => typeof item === "string" && item).join("\n") || videoPrompt;
            return {
                id: crypto.randomUUID(), title: typeof shot.title === "string" ? shot.title : `镜头 ${index + 1}`,
                script, videoPrompt, prompt: videoPrompt,
                duration: Number(shot.seconds) || Number(result.durationSeconds || input.duration || 15) / rawShots.length,
                camera: typeof shot.camera === "string" ? shot.camera : "中景",
                narration: typeof shot.narration === "string" ? shot.narration : "",
                narrationRole: typeof shot.narrationRole === "string" ? shot.narrationRole : "",
                overlayText: typeof shot.overlayText === "string" ? shot.overlayText : "",
                audioCue: typeof shot.audioCue === "string" ? shot.audioCue : "",
                transition: typeof shot.transition === "string" ? shot.transition : "",
                storyBeat: typeof shot.storyBeat === "string" ? shot.storyBeat : script,
                characters: Array.isArray(shot.characters) ? shot.characters.filter((item): item is string => typeof item === "string") : [],
                location: typeof shot.location === "string" ? shot.location : "",
                startState: typeof shot.startState === "string" ? shot.startState : "",
                action: typeof shot.action === "string" ? shot.action : script,
                endState: typeof shot.endState === "string" ? shot.endState : "",
                continuityNotes: "", effectiveVideoPrompt: "",
            };
        });
        return { title: result.title || input.prompt.slice(0, 40), source: result.source || "本地 Qwen", model: "Qwen2.5 本地", duration: Number(result.durationSeconds) || input.duration || 15, shots, ratio: input.ratio || "16:9", style: input.style || "电影感" };
    }
    catch (error) {
        // 连不上/超时仍然返回 null，让调用方回退到本地规则规划；
        // 但服务端明确给出的错误必须原样抛出，否则会被吞成「未返回分析结果」。
        if (strict && error && typeof error === "object" && "errorCode" in error)
            throw error;
        return null;
    }
    finally {
        clearTimeout(timer);
    }
}
export const canvasSchema = z.object({
    toonflowCanvas: z.literal(true).optional(),
    version: z.number().optional(),
    nodes: z.array(nodeSchema),
    edges: z.array(edgeSchema),
    viewport: z.object({ x: z.number(), y: z.number(), zoom: z.number().positive() }),
    meta: z.record(z.string(), z.unknown()).optional(),
});
export const IMAGE_TYPES = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif", ".avif", ".bmp"]);
export const VIDEO_TYPES = new Set([".mp4", ".webm", ".mov", ".m4v", ".mkv"]);
export const AUDIO_TYPES = new Set([".mp3", ".wav", ".ogg", ".m4a", ".aac", ".flac"]);
export type ProjectRow = {
    id: string;
    name: string;
    directory: string;
    createdAt: number;
    updatedAt: number;
    source: "created" | "imported" | "legacy";
    lastOpenedAt: number;
};
export type CanvasRow = {
    id: string;
    projectId: string;
    name: string;
    file: string;
    createdAt: number;
    updatedAt: number;
};
export function normalizedProjectDirectory(directory: string) {
    const resolved = resolve(directory);
    const absolute = existsSync(resolved) ? realpathSync(resolved) : resolved;
    const root = parse(absolute).root;
    return absolute.length > root.length ? absolute.replace(/[\\/]+$/, "") : absolute;
}
export function canonicalProjectDirectory(directory: string) {
    const normalized = normalizedProjectDirectory(directory);
    return process.platform === "win32" ? normalized.toLowerCase() : normalized;
}
export type ServerAppOptions = {
    dataDirectory: string;
    webDirectory?: string;
    configure?: (app: express.Express) => void;
    localModels?: Partial<LocalModelDependencies>;
};
export function createApplicationContext(app: express.Express, database: Database, options: ServerAppOptions) {
    options.configure?.(app);
    const activity = createActivity();
    const tracked = activity.track;
    app.use(activity.middleware);
    const projectColumns = (database.query("PRAGMA table_info(projects)").all() as {
        name: string;
    }[]).map((column) => column.name);
    if (!projectColumns.includes("source"))
        database.exec("ALTER TABLE projects ADD COLUMN source TEXT NOT NULL DEFAULT 'legacy'");
    if (!projectColumns.includes("lastOpenedAt"))
        database.exec("ALTER TABLE projects ADD COLUMN lastOpenedAt INTEGER NOT NULL DEFAULT 0");
    database.exec("UPDATE projects SET lastOpenedAt = updatedAt WHERE lastOpenedAt = 0");
    const modelStore = createModelStore(database, options.dataDirectory);
    const creationAttachments = createAttachmentStore(database, options.dataDirectory);
    database.exec("CREATE TABLE IF NOT EXISTS image_creations (requestId TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, projectId TEXT NOT NULL, canvasId TEXT NOT NULL)");
    database.exec("CREATE TABLE IF NOT EXISTS canvas_creations (requestId TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, projectId TEXT NOT NULL, canvasId TEXT NOT NULL)");
    const uploadsDirectory = resolve(options.dataDirectory, "uploads");
    mkdirSync(uploadsDirectory, { recursive: true });
    const listProjects = database.query<ProjectRow, [
    ]>("SELECT * FROM projects ORDER BY lastOpenedAt DESC, updatedAt DESC");
    const findProject = database.query<ProjectRow, [
        string
    ]>("SELECT * FROM projects WHERE id = ?");
    const insertProject = database.query("INSERT INTO projects (id, name, directory, createdAt, updatedAt, source, lastOpenedAt) VALUES (?, ?, ?, ?, ?, ?, ?)");
    const renameProject = database.query("UPDATE projects SET name = ?, updatedAt = ? WHERE id = ?");
    const touchProject = database.query("UPDATE projects SET updatedAt = ? WHERE id = ?");
    const touchProjectOpened = database.query("UPDATE projects SET lastOpenedAt = ? WHERE id = ?");
    const deleteProjectRow = database.query("DELETE FROM projects WHERE id = ?");
    const listCanvasRows = database.query<CanvasRow, [
        string
    ]>("SELECT * FROM canvases WHERE projectId = ? ORDER BY createdAt ASC");
    const findCanvas = database.query<CanvasRow, [
        string
    ]>("SELECT * FROM canvases WHERE id = ?");
    const insertCanvas = database.query("INSERT INTO canvases (id, projectId, name, file, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?)");
    const renameCanvas = database.query("UPDATE canvases SET name = ?, updatedAt = ? WHERE id = ?");
    const touchCanvas = database.query("UPDATE canvases SET updatedAt = ? WHERE id = ?");
    const deleteCanvasRow = database.query("DELETE FROM canvases WHERE id = ?");
    const deleteProjectCanvases = database.query("DELETE FROM canvases WHERE projectId = ?");
    const workspaceRoot = () => getWorkspaceRoot(database);
    const defaultH3BaseUrl = () => (process.env.H3_BASE_URL ?? "http://127.0.0.1:8188").replace(/\/+$/, "");
    const h3BaseUrl = () => modelStore.providers().find(provider => provider.id === "local-h3-provider")?.baseUrl || getSetting(database, "h3BaseUrl") || defaultH3BaseUrl();
    const h3Client = () => createH3Client({ baseUrl: h3BaseUrl() });
    let production: ReturnType<typeof createProductionManager>;
    function createCanvasRecord(project: ProjectRow, name: string): CanvasRow {
        const id = randomUUID();
        const now = Date.now();
        const file = writeCanvasFile(project.directory, id, emptyCanvas());
        insertCanvas.run(id, project.id, name, file, now, now);
        touchProject.run(now, project.id);
        return { id, projectId: project.id, name, file, createdAt: now, updatedAt: now };
    }
    function importProjectCanvases(project: ProjectRow) {
        const existing = listCanvasRows.all(project.id);
        const knownFiles = new Set(existing.map((canvas) => resolve(canvas.file).toLowerCase()));
        const knownIds = new Set(existing.map((canvas) => canvas.id));
        const candidates: string[] = [];
        const canvasDirectory = join(project.directory, "canvases");
        if (directoryExists(canvasDirectory)) {
            for (const entry of readdirSync(canvasDirectory)) {
                if (entry.toLowerCase().endsWith(".json"))
                    candidates.push(join(canvasDirectory, entry));
            }
        }
        if (directoryExists(project.directory)) {
            for (const entry of readdirSync(project.directory)) {
                if (entry.toLowerCase().endsWith(".json") && entry !== "project.json")
                    candidates.push(join(project.directory, entry));
            }
        }
        let imported = 0;
        for (const file of candidates) {
            if (knownFiles.has(resolve(file).toLowerCase()))
                continue;
            let document: {
                toonflowCanvas?: boolean;
                nodes?: unknown[];
                meta?: {
                    name?: unknown;
                };
            };
            try {
                document = JSON.parse(readFileSync(file, "utf8"));
            }
            catch {
                continue;
            }
            if (document?.toonflowCanvas !== true || !Array.isArray(document.nodes))
                continue;
            const base = basename(file, extname(file));
            const id = knownIds.has(base) || findCanvas.get(base) ? randomUUID() : base;
            const name = typeof document.meta?.name === "string" && document.meta.name.trim() ? document.meta.name.trim() : base;
            const now = Date.now();
            insertCanvas.run(id, project.id, name, file, now, now);
            knownIds.add(id);
            knownFiles.add(resolve(file).toLowerCase());
            imported++;
        }
        if (imported)
            touchProject.run(Date.now(), project.id);
        return imported;
    }
    function projectPayload(project: ProjectRow) {
        const canvases = listCanvasRows.all(project.id);
        return {
            ...project,
            agent: agentProjects.isAgent(project.id),
            exists: directoryExists(project.directory),
            canvasCount: canvases.length,
            production: production.summary(project),
            ...projectPresentation(project, canvases),
            canvases: canvases.map((canvas) => ({ id: canvas.id, name: canvas.name, updatedAt: canvas.updatedAt })),
        };
    }
    function projectPresentation(project: ProjectRow, canvases: CanvasRow[]) {
        // Read only fields needed for cards; image job snapshots can contain large base64 outputs.
        const rows = database.query(`SELECT nodeId,status,json_extract(data,'$.taskType') AS taskType,
      json_extract(data,'$.canvasId') AS canvasId,json_extract(data,'$.assets') AS assets,
      json_extract(data,'$.inputSnapshot.prompt') AS prompt,json_extract(data,'$.inputSnapshot.firstFrame') AS firstFrame
      FROM model_jobs WHERE json_extract(data,'$.projectId')=? ORDER BY rowid DESC LIMIT 80`).all(project.id) as any[];
        const jobs = rows.map(row => ({ ...row, assets: row.assets ? JSON.parse(row.assets) : [], inputSnapshot: { prompt: row.prompt, firstFrame: row.firstFrame ? JSON.parse(row.firstFrame) : undefined } }));
        return buildProjectPresentation({ canvases, summary: production.summary(project), jobs, frames: (sourceUrl, enqueue) => {
                const url = new URL(sourceUrl, "http://localhost");
                // Old canvas files predate the project tag. Their saved association supplies it.
                if (url.pathname === "/api/model/output" && !url.searchParams.has("project"))
                    url.searchParams.set("project", project.id);
                const source = url.pathname + url.search;
                return enqueue ? videoFrames.ensure(project.id, source) : videoFrames.find(project.id, source);
            } });
    }
    function findProjectAt(directory: string) {
        const canonical = canonicalProjectDirectory(directory);
        return listProjects.all().find((project) => canonicalProjectDirectory(project.directory) === canonical) ?? null;
    }
    function requireProject(id: string) {
        return findProject.get(id) ?? null;
    }
    function openRegisteredProject(project: ProjectRow) {
        const openedAt = Date.now();
        touchProjectOpened.run(openedAt, project.id);
        const imported = importProjectCanvases(project);
        return { project: findProject.get(project.id) ?? { ...project, lastOpenedAt: openedAt }, imported };
    }
    async function resolveVideoReference(reference: {
        url: string;
        name?: string;
    }, expectedProjectId?: string) {
        if (!reference.url.startsWith("/"))
            throw Object.assign(new Error("首帧图必须来自当前画布或素材库"), { status: 400 });
        const url = new URL(reference.url, "http://h3.local");
        let absolute: string;
        let name = reference.name || "reference.png";
        if (url.pathname.startsWith("/uploads/")) {
            const filename = decodeURIComponent(url.pathname.slice("/uploads/".length));
            if (!filename || filename !== basename(filename))
                throw Object.assign(new Error("首帧图片地址无效"), { status: 400 });
            absolute = join(uploadsDirectory, filename);
            name = reference.name || filename;
        }
        else if (url.pathname.startsWith("/api/projects/") && url.pathname.endsWith("/assets")) {
            const match = url.pathname.match(/^\/api\/projects\/([^/]+)\/assets$/);
            const project = match ? requireProject(decodeURIComponent(match[1]!)) : null;
            const path = url.searchParams.get("path") || "";
            if (!project || !path)
                throw Object.assign(new Error("首帧项目素材不存在"), { status: 404 });
            if (expectedProjectId && project.id !== expectedProjectId)
                throw Object.assign(new Error("不能跨项目引用首帧素材"), { status: 403 });
            const file = await readProjectAsset(project.directory, path);
            absolute = file.absolute;
            name = reference.name || basename(file.absolute);
        }
        else if (url.pathname === "/api/assets/read") {
            const file = await readAssetFile(options.dataDirectory, url.searchParams.get("path") || "");
            absolute = file.absolute;
            name = reference.name || basename(file.absolute);
        }
        else {
            throw Object.assign(new Error("该图片地址不能用作视频首帧，请先把图片上传到画布"), { status: 400 });
        }
        if (!existsSync(absolute))
            throw Object.assign(new Error("首帧图片不存在"), { status: 404 });
        if (!IMAGE_TYPES.has(extname(absolute).toLowerCase()))
            throw Object.assign(new Error("首帧图片格式不受支持"), { status: 415 });
        const content = readFileSync(absolute);
        if (!content.length || content.length > 100 * 1024 * 1024)
            throw Object.assign(new Error("首帧图片大小无效"), { status: 413 });
        // A canvas label is not a filename. Keep the verified source extension when
        // copying a reference or ComfyUI would receive an unreadable .bin snapshot.
        name = basename(name, extname(name)) + extname(absolute).toLowerCase();
        return { content, name };
    }
    async function prepareVideoInput(parsed: z.infer<typeof videoInputSchema>) {
        const { firstFrame: reference, lastFrame, projectId, ...video } = parsed;
        const input = { ...video, prompt: composeVideoPrompt(video) };
        if (lastFrame && !reference)
            throw modelError('REFERENCE_INVALID', '请先指定首帧，再添加尾帧');
        if (!reference)
            return input;
        const image = await resolveVideoReference(reference, projectId);
        const tail = lastFrame ? await resolveVideoReference(lastFrame, projectId) : undefined;
        return { ...input, firstFrame: await h3Client().uploadImage(image.content, image.name), ...(tail ? { lastFrame: await h3Client().uploadImage(tail.content, tail.name) } : {}) };
    }
    const videoFrames = createVideoFrames({ db: database, findProject: id => findProject.get(id) ?? null,
        readLegacy: (file, signal) => h3Client().output(file, undefined, signal) });
    let videoReworks: ReturnType<typeof createVideoReworks> | undefined;
    let taskControls: ReturnType<typeof createGenerationTaskControls> | undefined;
    const onVideoReady = (projectId: string, url: string) => { videoFrames.ensure(projectId, url); videoReworks?.publish(projectId); taskControls?.publish(projectId); };
    const videoReviews = createVideoReviews({ db: database, projectExists: id => !!findProject.get(id), frames: videoFrames.get });
    const modelMedia = createModelMedia({
        store: modelStore,
        resolveCanvasMedia: (input, document) => agentProjects.resolveCanvasMedia(input, document as any),
        readCanvas: (projectId, canvasId) => {
            const canvas = findCanvas.get(canvasId);
            if (!canvas || canvas.projectId !== projectId)
                throw modelError('CANVAS_NOT_FOUND', '画布不存在或不属于当前项目', 404);
            return JSON.parse(readFileSync(canvas.file, 'utf8'));
        },
        findProject: (id) => findProject.get(id) ?? null,
        readReference: async (projectId, reference) => resolveVideoReference(reference, projectId),
        writeAsset: (project, canvasId, nodeId, name, content) => writeProjectAsset(project.directory, canvasId, nodeId, name, content),
        onVideoReady,
    });
    production = createProductionManager({
        validateCanvasVideo: (projectId, canvasId, nodeId, firstFrameUrl) => agentProjects.validateCanvasVideo(projectId, canvasId, nodeId, firstFrameUrl),
        findProject: (id) => findProject.get(id) ?? null,
        findCanvas: (id) => findCanvas.get(id) ?? null,
        touch: (projectId, canvasId, now) => { touchProject.run(now, projectId); touchCanvas.run(now, canvasId); },
        readReference: async (project, url, name) => resolveVideoReference({ url, name }, project.id),
        createClient: h3Client,
        media: modelMedia,
        onVideoReady,
        resolveModel: (modelId, projectId, targetDuration, requestedDuration, params) => {
            const selected = modelStore.resolve(modelId, "video", projectId);
            const allowed = (Array.isArray(selected.route.params.durations) ? selected.route.params.durations.map(Number).filter(Number.isFinite) : selected.route.adapterType === "comfyui-h3-video" ? [5, 10, 15] : []).sort((a, b) => a - b);
            const duration = allowed.length ? allowed.find(value => value >= Math.max(targetDuration, requestedDuration || 0)) : Math.max(targetDuration, requestedDuration || Number(selected.route.params.duration || 5));
            if (!duration)
                throw modelError("PARAMETER_UNSUPPORTED", "所选视频模型无法覆盖镜头成片时长，请缩短时长或更换模型");
            const profile = { modelKey: selected.model.modelKey, routes: [{ ...selected.route, enabled: true }] };
            return { id: selected.model.id, duration, resolution: supportedVideoResolution(profile, params?.resolution || 'model-default', params?.ratio || '16:9') };
        },
    });
    videoReworks = createVideoReworks({ store: modelStore, media: modelMedia, reviews: videoReviews,
        findCanvas: id => findCanvas.get(id) ?? null,
        productionBusy: id => {
            const project = findProject.get(id);
            if (!project)
                return false;
            const state = production.read(project);
            return production.isActive(id) || !!state && (["queued", "generating", "checking", "merging", "stopping"].includes(state.status)
                || state.status === 'paused' && !taskControls?.isClosed(`production:${id}:${state.createdAt}`));
        },
        touch: (projectId, canvasId) => { touchProject.run(Date.now(), projectId); touchCanvas.run(Date.now(), canvasId); } });
    const agentProjects = createAgentProjectManager({ db: database, store: modelStore, attachments: creationAttachments, media: modelMedia, production,
        project: id => findProject.get(id) ?? null, canvas: id => findCanvas.get(id) ?? null,
        readReference: (id, reference) => resolveVideoReference(reference, id),
        touch: id => { touchProject.run(Date.now(), id); },
        create: (name, directory) => {
            const parent = normalizedProjectDirectory(directory);
            if (!directoryExists(parent))
                throw modelError('DIRECTORY_MISSING', '请先选择有效的工作目录');
            if (parent === parse(parent).root)
                throw modelError('INVALID_DIRECTORY', '请选择磁盘中的文件夹作为保存位置');
            try {
                accessSync(parent, constants.R_OK | constants.W_OK);
            }
            catch {
                throw modelError('DIRECTORY_NOT_WRITABLE', '工作目录不可写');
            }
            const target = uniqueProjectDirectory(parent, name);
            mkdirSync(target, { recursive: true });
            const now = Date.now(), meta = { id: randomUUID(), name, createdAt: now };
            writeProjectMeta(target, meta);
            insertProject.run(meta.id, name, target, now, now, 'created', now);
            const project = findProject.get(meta.id)!;
            return { project, canvas: createCanvasRecord(project, 'Agent 制作画布') };
        },
    });
    const hasBackgroundWork = () => agentProjects.hasPendingWork() || production.hasPendingWork() || modelMedia.hasPendingWork() || modelStore.hasActiveTasks()
        || listProjects.all().some(project => production.isActive(project.id));
    const localModels = createLocalModelManager(modelStore, options.dataDirectory, hasBackgroundWork, options.localModels);
    app.locals.hasActiveTasks = () => activity.isActive() || hasBackgroundWork();
    app.locals.beginShutdown = () => activity.beginShutdown(hasBackgroundWork);
    app.locals.resumeAfterShutdown = activity.resume;
    const generationTasks = createGenerationTasks({ store: modelStore, media: modelMedia, production,
        projects: () => listProjects.all(), canvas: id => findCanvas.get(id) ?? null,
        decorate: (task, includeClosed) => taskControls ? taskControls.decorate(task, includeClosed) : task });
    taskControls = createGenerationTaskControls({ store: modelStore, media: modelMedia, production, reworks: videoReworks,
        tasks: () => generationTasks.snapshot(true).tasks,
        project: id => findProject.get(id) ?? null, canvas: id => findCanvas.get(id) ?? null,
        touch: (projectId, canvasId) => { touchProject.run(Date.now(), projectId); touchCanvas.run(Date.now(), canvasId); } });
    app.locals.prepareShutdown = async () => { await localModels.shutdown(); generationTasks.stop(); await videoFrames.stop(); };
    generationTasks.start();
    videoFrames.start();
    queueMicrotask(() => {
        for (const project of listProjects.all()) {
            const state = production.read(project);
            if (state && ["queued", "generating", "checking", "merging"].includes(state.status))
                production.ensure(project, state);
            else if (state?.status === "stopping")
                production.stop(project);
        }
    });
    return { options, activity, tracked, projectColumns, modelStore, creationAttachments, uploadsDirectory, listProjects, findProject, insertProject, renameProject, touchProject, touchProjectOpened, deleteProjectRow, listCanvasRows, findCanvas, insertCanvas, renameCanvas, touchCanvas, deleteCanvasRow, deleteProjectCanvases, workspaceRoot, defaultH3BaseUrl, h3BaseUrl, h3Client, production, createCanvasRecord, importProjectCanvases, projectPayload, projectPresentation, findProjectAt, requireProject, openRegisteredProject, resolveVideoReference, prepareVideoInput, videoFrames, videoReworks, taskControls, onVideoReady, videoReviews, modelMedia, agentProjects, hasBackgroundWork, localModels, generationTasks };
}
export type ApplicationContext = ReturnType<typeof createApplicationContext>;
