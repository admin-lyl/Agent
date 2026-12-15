import express from "express";
import type { Database } from "bun:sqlite";
import { randomUUID } from "node:crypto";
import { accessSync, constants, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { basename, extname, join, parse, resolve } from "node:path";
import { Readable } from "node:stream";
import { z } from "zod";
import {
  createAssetDirectory,
  listAssetTree,
  moveAsset,
  readAssetFile,
  removeAsset,
  writeAssetFile,
} from "./assets";
import { readProjectAsset, removeCanvasAssets, writeProjectAsset } from "./projectAssets";
import { createH3Client, type VideoJobState } from "./h3Client";
import { createProductionManager } from "./production";
import { createModelStore, modelError } from "./modelStore";
import { installModelSettings } from "./modelSettings";
import { createLocalModelManager, type LocalModelDependencies } from "./localModels/manager";
import { installLocalModelRoutes } from "./localModels/routes";
import { createModelMedia } from "./modelMedia";
import { installUiState } from "./uiState";
import { createActivity } from "./activity";
import { generateStructuredText, generatedAnalysisSchema, generatedPlanSchema, structuredOutputError, executionSource, planningInstruction, analysisInstruction } from "./modelText";
import { composeVideoPrompt } from "./videoPrompt";
import { assistantRequestSchema, assistantShotSchema, modelShotProposal, shotPlanningPrompt } from "./agentProposal";
import { buildStoryboardPlanningBrief, distributeShotDurations, modelDurationFor, parseStoryboardBrief } from "./storyboardBrief";
export { composeVideoPrompt } from "./videoPrompt";
import {
  directoryExists,
  emptyCanvas,
  getSetting,
  getWorkspaceRoot,
  listDirectory,
  makeDirectory,
  readProjectMeta,
  setSetting,
  uniqueProjectDirectory,
  writeCanvasFile,
  writeCanvasDocument,
  writeProjectMeta,
} from "./workspace";

const nodeSchema = z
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

const edgeSchema = z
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

const videoInputSchema = z.object({
  prompt: z.string().trim().min(1).max(12_000),
  projectId: z.string().trim().min(1).max(128).optional(),
  ratio: z.enum(["16:9", "9:16", "1:1", "4:3", "3:4"]).optional(),
  duration: z.union([z.literal(5), z.literal(10), z.literal(15)]).optional(),
  fps: z.literal(24).optional(),
  seed: z.number().int().min(0).max(0xffffffff).optional(),
  firstFrame: z.object({ url: z.string().trim().min(1).max(4096), name: z.string().trim().min(1).max(255).optional() }).optional(),
  continuity: z.object({ storyBible: z.object({ premise: z.string(), characters: z.string(), setting: z.string(), visualRules: z.string() }).optional(), storyBeat: z.string().optional(), startState: z.string().optional(), action: z.string().optional(), endState: z.string().optional(), continuityNotes: z.string().optional(), screenText: z.string().optional(), overlayText: z.string().optional(), audioCue: z.string().optional(), transition: z.string().optional() }).optional(),
});

const storyboardPlanSchema = z.object({
  textMode: z.enum(["model", "rules"]).optional(),
  textModelId: z.string().min(1).optional(),
  draftId: z.string().optional(),
  prompt: z.string().trim().min(1).max(12_000),
  duration: z.number().int().min(5).max(120).optional(),
  shots: z.number().int().min(1).max(24).optional(),
  ratio: z.enum(["16:9", "9:16", "1:1", "4:3", "3:4"]).optional(),
  style: z.string().trim().max(80).optional(),
  pace: z.enum(["快节奏", "标准", "舒缓"]).optional(),
});

const confirmedStoryboardSchema = z.object({
  textMode: z.enum(["model", "rules"]).optional(),
  textModelId: z.string().optional(),
  videoModelId: z.string().optional(),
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

type StoryboardShot = {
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

function parseRequestedDuration(text: string) {
  const minute = text.match(/(\d+(?:\.\d+)?)\s*(?:分钟|分)/);
  if (minute) return Math.max(5, Math.min(120, Math.round(Number(minute[1]) * 60)));
  const seconds = text.match(/(\d+(?:\.\d+)?)\s*(?:秒|s)\b/i);
  return seconds ? Math.max(5, Math.min(120, Math.round(Number(seconds[1])))) : undefined;
}

const H3_STORYBOARD_STYLE_IDS = new Set([
  "auto", "courseware", "whiteboard", "blackboard", "infographic", "technical", "cinematic", "documentary",
  "commercial", "product", "architectural", "food", "vintage", "animation", "cartoon", "anime", "illustration",
  "storybook", "ink", "clay", "pixel", "lowpoly", "scifi", "fantasy", "cyberpunk", "minimal", "custom",
]);

function normalizeH3StoryboardStyle(style?: string) {
  if (!style) return "auto";
  if (H3_STORYBOARD_STYLE_IDS.has(style)) return style;
  const hints: Array<[RegExp, string]> = [
    [/赛博|霓虹/, "cyberpunk"], [/科幻|未来科技/, "scifi"], [/奇幻|梦境/, "fantasy"], [/绘本|水彩/, "storybook"],
    [/水墨|国风/, "ink"], [/白板/, "whiteboard"], [/黑板|板书/, "blackboard"], [/教学|课件/, "courseware"],
    [/信息图|扁平/, "infographic"], [/剖面|结构演示|技术演示/, "technical"], [/产品|棚拍|微距/, "product"],
    [/建筑|空间可视化/, "architectural"], [/美食|烹饪/, "food"], [/复古|胶片/, "vintage"], [/日系动画|动漫/, "anime"],
    [/卡通/, "cartoon"], [/动画|定格/, "animation"], [/插画/, "illustration"], [/像素/, "pixel"], [/低多边形/, "lowpoly"],
    [/广告|商业/, "commercial"], [/纪实|纪录|生活随拍/, "documentary"], [/电影|写实/, "cinematic"],
  ];
  return hints.find(([pattern]) => pattern.test(style))?.[1] ?? "auto";
}

function applyStoryboardContinuity(plan: ReturnType<typeof heuristicStoryboard> | NonNullable<Awaited<ReturnType<typeof requestH3Storyboard>>>, originalPrompt: string, brief = parseStoryboardBrief(originalPrompt)) {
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

function heuristicStoryboard(input: z.infer<typeof storyboardPlanSchema>) {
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

async function storyboardServiceError(response: Response, fallback: string) {
  const body = await response.json().catch(() => null) as { error?: string; message?: string } | null;
  const detail = typeof body?.error === "string" ? body.error : typeof body?.message === "string" ? body.message : "";
  return modelError("STORYBOARD_SERVICE_ERROR", detail || `${fallback}（HTTP ${response.status}）`, 502);
}

async function requestH3Storyboard(input: z.infer<typeof storyboardPlanSchema>, timeoutMs = 20 * 60_000, connection?: { baseUrl: string; credential: string }, strict = false) {
  if (!connection && !process.env.H3_STORYBOARD_URL) return null;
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
    if (!response.ok) throw await storyboardServiceError(response, "本地分镜服务拒绝了这次规划");
    const started = await response.json() as { planning_id?: string };
    if (!started.planning_id) throw modelError("STORYBOARD_SERVICE_ERROR", "本地分镜服务没有返回 planning_id", 502);
    let payload: { status?: string; message?: string; result?: { title?: string; source?: string; durationSeconds?: number; shots?: Array<Record<string, unknown>> } } | undefined;
    while (!controller.signal.aborted) {
      const status = await fetch(`${baseUrl}/api/storyboard/${encodeURIComponent(started.planning_id)}${key ? `?key=${encodeURIComponent(key)}` : ""}`, {
        headers: key ? { Authorization: `Bearer ${key}` } : {}, signal: controller.signal, redirect: "error",
      });
      if (!status.ok) throw await storyboardServiceError(status, "本地分镜服务在查询进度时返回错误");
      payload = await status.json();
      if (payload?.status === "complete") break;
      if (payload?.status === "error") throw modelError("STORYBOARD_SERVICE_ERROR", payload.message || "本地分镜服务报告规划失败", 502);
      await new Promise((resolve) => setTimeout(resolve, 2_000));
    }
    if (controller.signal.aborted) throw modelError("STORYBOARD_TIMEOUT", `本地分镜服务在 ${Math.round(timeoutMs / 1000)} 秒内没有完成规划，请调大该模型的超时时间后重试`, 504);
    const result = payload?.result;
    if (!result?.shots?.length) throw modelError("STORYBOARD_SERVICE_ERROR", "本地分镜服务返回了完成状态，但没有镜头数据", 502);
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
  } catch (error) {
    // 连不上/超时仍然返回 null，让调用方回退到本地规则规划；
    // 但服务端明确给出的错误必须原样抛出，否则会被吞成「未返回分析结果」。
    if (strict && error && typeof error === "object" && "errorCode" in error) throw error;
    return null;
  } finally {
    clearTimeout(timer);
  }
}

const canvasSchema = z.object({
  toonflowCanvas: z.literal(true).optional(),
  version: z.number().optional(),
  nodes: z.array(nodeSchema),
  edges: z.array(edgeSchema),
  viewport: z.object({ x: z.number(), y: z.number(), zoom: z.number().positive() }),
  meta: z.record(z.string(), z.unknown()).optional(),
});

const IMAGE_TYPES = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif", ".avif", ".bmp"]);
const VIDEO_TYPES = new Set([".mp4", ".webm", ".mov", ".m4v", ".mkv"]);
const AUDIO_TYPES = new Set([".mp3", ".wav", ".ogg", ".m4a", ".aac", ".flac"]);

type ProjectRow = { id: string; name: string; directory: string; createdAt: number; updatedAt: number; source: "created" | "imported" | "legacy"; lastOpenedAt: number };
type CanvasRow = {
  id: string;
  projectId: string;
  name: string;
  file: string;
  createdAt: number;
  updatedAt: number;
};

function normalizedProjectDirectory(directory: string) {
  const resolved = resolve(directory);
  const absolute = existsSync(resolved) ? realpathSync(resolved) : resolved;
  const root = parse(absolute).root;
  return absolute.length > root.length ? absolute.replace(/[\\/]+$/, "") : absolute;
}

function canonicalProjectDirectory(directory: string) {
  const normalized = normalizedProjectDirectory(directory);
  return process.platform === "win32" ? normalized.toLowerCase() : normalized;
}

export function createApp(database: Database, options: { dataDirectory: string; webDirectory?: string; configure?: (app: express.Express) => void; localModels?: Partial<LocalModelDependencies> }) {
  const app = express();
  options.configure?.(app);
  const activity = createActivity();
  const tracked = activity.track;
  app.use(activity.middleware);
  const projectColumns = (database.query("PRAGMA table_info(projects)").all() as { name: string }[]).map((column) => column.name);
  if (!projectColumns.includes("source")) database.exec("ALTER TABLE projects ADD COLUMN source TEXT NOT NULL DEFAULT 'legacy'");
  if (!projectColumns.includes("lastOpenedAt")) database.exec("ALTER TABLE projects ADD COLUMN lastOpenedAt INTEGER NOT NULL DEFAULT 0");
  database.exec("UPDATE projects SET lastOpenedAt = updatedAt WHERE lastOpenedAt = 0");
  const modelStore = createModelStore(database, options.dataDirectory);
  const uploadsDirectory = resolve(options.dataDirectory, "uploads");
  mkdirSync(uploadsDirectory, { recursive: true });

  const listProjects = database.query<ProjectRow, []>("SELECT * FROM projects ORDER BY lastOpenedAt DESC, updatedAt DESC");
  const findProject = database.query<ProjectRow, [string]>("SELECT * FROM projects WHERE id = ?");
  const insertProject = database.query(
    "INSERT INTO projects (id, name, directory, createdAt, updatedAt, source, lastOpenedAt) VALUES (?, ?, ?, ?, ?, ?, ?)",
  );
  const renameProject = database.query("UPDATE projects SET name = ?, updatedAt = ? WHERE id = ?");
  const touchProject = database.query("UPDATE projects SET updatedAt = ? WHERE id = ?");
  const touchProjectOpened = database.query("UPDATE projects SET lastOpenedAt = ? WHERE id = ?");
  const deleteProjectRow = database.query("DELETE FROM projects WHERE id = ?");

  const listCanvasRows = database.query<CanvasRow, [string]>(
    "SELECT * FROM canvases WHERE projectId = ? ORDER BY createdAt ASC",
  );
  const findCanvas = database.query<CanvasRow, [string]>("SELECT * FROM canvases WHERE id = ?");
  const insertCanvas = database.query(
    "INSERT INTO canvases (id, projectId, name, file, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?)",
  );
  const renameCanvas = database.query("UPDATE canvases SET name = ?, updatedAt = ? WHERE id = ?");
  const touchCanvas = database.query("UPDATE canvases SET updatedAt = ? WHERE id = ?");
  const deleteCanvasRow = database.query("DELETE FROM canvases WHERE id = ?");
  const deleteProjectCanvases = database.query("DELETE FROM canvases WHERE projectId = ?");

  const workspaceRoot = () => getWorkspaceRoot(database, options.dataDirectory);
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

  /**
   * 把项目文件夹里已有的画布 JSON 导入索引：既认 canvases/*.json，
   * 也认 Toonflow 项目根目录下的「画布1.json」这类文件。
   */
  function importProjectCanvases(project: ProjectRow) {
    const existing = listCanvasRows.all(project.id);
    const knownFiles = new Set(existing.map((canvas) => resolve(canvas.file).toLowerCase()));
    const knownIds = new Set(existing.map((canvas) => canvas.id));
    const candidates: string[] = [];
    const canvasDirectory = join(project.directory, "canvases");
    if (directoryExists(canvasDirectory)) {
      for (const entry of readdirSync(canvasDirectory)) {
        if (entry.toLowerCase().endsWith(".json")) candidates.push(join(canvasDirectory, entry));
      }
    }
    if (directoryExists(project.directory)) {
      for (const entry of readdirSync(project.directory)) {
        if (entry.toLowerCase().endsWith(".json") && entry !== "project.json") candidates.push(join(project.directory, entry));
      }
    }
    let imported = 0;
    for (const file of candidates) {
      if (knownFiles.has(resolve(file).toLowerCase())) continue;
      let document: { toonflowCanvas?: boolean; nodes?: unknown[]; meta?: { name?: unknown } };
      try {
        document = JSON.parse(readFileSync(file, "utf8"));
      } catch {
        continue;
      }
      if (document?.toonflowCanvas !== true || !Array.isArray(document.nodes)) continue;
      const base = basename(file, extname(file));
      const id = knownIds.has(base) || findCanvas.get(base) ? randomUUID() : base;
      const name = typeof document.meta?.name === "string" && document.meta.name.trim() ? document.meta.name.trim() : base;
      const now = Date.now();
      insertCanvas.run(id, project.id, name, file, now, now);
      knownIds.add(id);
      knownFiles.add(resolve(file).toLowerCase());
      imported++;
    }
    if (imported) touchProject.run(Date.now(), project.id);
    return imported;
  }

  function projectPayload(project: ProjectRow) {
    const canvases = listCanvasRows.all(project.id);
    return {
      ...project,
      exists: directoryExists(project.directory),
      canvasCount: canvases.length,
      production: production.summary(project),
      media: projectMedia(project, canvases),
      canvases: canvases.map((canvas) => ({ id: canvas.id, name: canvas.name, updatedAt: canvas.updatedAt })),
    };
  }

  function projectMedia(project: ProjectRow, canvases: CanvasRow[]) {
    const overview = production.summary(project);
    if (overview?.outputUrl) return { kind: "video", isFinal: true, url: overview.outputUrl, posterUrl: overview.posterUrl, canvasId: overview.canvasId, duration: overview.duration, ratio: overview.ratio };
    if (overview?.posterUrl) return { kind: "image", url: overview.posterUrl, canvasId: overview.canvasId };
    for (const canvas of [...canvases].sort((a, b) => b.updatedAt - a.updatedAt)) {
      try {
        const document = JSON.parse(readFileSync(canvas.file, "utf8"));
        const nodes = Array.isArray(document.nodes) ? document.nodes : [];
        const video = [...nodes].reverse().find((node: { type: string; data?: { url?: string; tailFrameUrl?: string; params?: { duration?: number; ratio?: string } } }) => node.type === "videoGeneration" && typeof node.data?.url === "string" && node.data.url);
        if (video) return { kind: "video", isFinal: false, url: video.data.url, posterUrl: video.data.tailFrameUrl, canvasId: canvas.id, duration: Number(video.data.params?.duration) || undefined, ratio: video.data.params?.ratio };
        const image = [...nodes].reverse().find((node: { type: string; data?: { url?: string; tailFrameCandidateUrl?: string } }) => ["imageGeneration", "image"].includes(node.type) && typeof node.data?.url === "string" && node.data.url);
        if (image) return { kind: "image", url: image.data.url, canvasId: canvas.id };
      } catch { /* Missing canvases must not prevent the rest of the project list from loading. */ }
    }
    return undefined;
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

  async function resolveVideoReference(reference: { url: string; name?: string }, expectedProjectId?: string) {
    if (!reference.url.startsWith("/")) throw Object.assign(new Error("首帧图必须来自当前画布或素材库"), { status: 400 });
    const url = new URL(reference.url, "http://h3.local");
    let absolute: string;
    let name = reference.name || "reference.png";
    if (url.pathname.startsWith("/uploads/")) {
      const filename = decodeURIComponent(url.pathname.slice("/uploads/".length));
      if (!filename || filename !== basename(filename)) throw Object.assign(new Error("首帧图片地址无效"), { status: 400 });
      absolute = join(uploadsDirectory, filename);
      name = reference.name || filename;
    } else if (url.pathname.startsWith("/api/projects/") && url.pathname.endsWith("/assets")) {
      const match = url.pathname.match(/^\/api\/projects\/([^/]+)\/assets$/);
      const project = match ? requireProject(decodeURIComponent(match[1]!)) : null;
      const path = url.searchParams.get("path") || "";
      if (!project || !path) throw Object.assign(new Error("首帧项目素材不存在"), { status: 404 });
      if (expectedProjectId && project.id !== expectedProjectId) throw Object.assign(new Error("不能跨项目引用首帧素材"), { status: 403 });
      const file = await readProjectAsset(project.directory, path);
      absolute = file.absolute;
      name = reference.name || basename(file.absolute);
    } else if (url.pathname === "/api/assets/read") {
      const file = await readAssetFile(options.dataDirectory, url.searchParams.get("path") || "");
      absolute = file.absolute;
      name = reference.name || basename(file.absolute);
    } else {
      throw Object.assign(new Error("该图片地址不能用作视频首帧，请先把图片上传到画布"), { status: 400 });
    }
    if (!existsSync(absolute)) throw Object.assign(new Error("首帧图片不存在"), { status: 404 });
    if (!IMAGE_TYPES.has(extname(absolute).toLowerCase())) throw Object.assign(new Error("首帧图片格式不受支持"), { status: 415 });
    const content = readFileSync(absolute);
    if (!content.length || content.length > 100 * 1024 * 1024) throw Object.assign(new Error("首帧图片大小无效"), { status: 413 });
    return { content, name };
  }

  async function prepareVideoInput(parsed: z.infer<typeof videoInputSchema>) {
    const { firstFrame: reference, projectId, ...video } = parsed;
    const input = { ...video, prompt: composeVideoPrompt(video) };
    if (!reference) return input;
    const image = await resolveVideoReference(reference, projectId);
    return { ...input, firstFrame: await h3Client().uploadImage(image.content, image.name) };
  }

  const modelMedia = createModelMedia({
    store: modelStore,
    findProject: (id) => findProject.get(id) ?? null,
    readReference: async (projectId, reference) => resolveVideoReference(reference, projectId),
    writeAsset: (project, canvasId, nodeId, name, content) => writeProjectAsset(project.directory, canvasId, nodeId, name, content),
  });

  production = createProductionManager({
    findProject: (id) => findProject.get(id) ?? null,
    findCanvas: (id) => findCanvas.get(id) ?? null,
    touch: (projectId, canvasId, now) => { touchProject.run(now, projectId); touchCanvas.run(now, canvasId); },
    readReference: async (project, url, name) => resolveVideoReference({ url, name }, project.id),
    createClient: h3Client,
    media: modelMedia,
    resolveModel: (modelId, projectId, targetDuration, requestedDuration) => {
      const selected = modelStore.resolve(modelId, "video", projectId);
      const allowed = (Array.isArray(selected.route.params.durations) ? selected.route.params.durations.map(Number).filter(Number.isFinite) : selected.route.adapterType === "comfyui-h3-video" ? [5, 10, 15] : []).sort((a, b) => a - b);
      const duration = allowed.length ? allowed.find(value => value >= Math.max(targetDuration, requestedDuration || 0)) : Math.max(targetDuration, requestedDuration || Number(selected.route.params.duration || 5));
      if (!duration) throw modelError("PARAMETER_UNSUPPORTED", "所选视频模型无法覆盖镜头成片时长，请缩短时长或更换模型");
      return { id: selected.model.id, duration };
    },
  });
  const hasBackgroundWork = () => production.hasPendingWork() || modelMedia.hasPendingWork() || modelStore.hasActiveTasks()
    || listProjects.all().some(project => production.isActive(project.id));
  const localModels = createLocalModelManager(modelStore, options.dataDirectory, hasBackgroundWork, options.localModels);
  app.locals.hasActiveTasks = () => activity.isActive() || hasBackgroundWork();
  app.locals.beginShutdown = () => activity.beginShutdown(hasBackgroundWork);
  app.locals.resumeAfterShutdown = activity.resume;
  app.locals.prepareShutdown = () => localModels.shutdown();
  // Restarting the API resumes saved jobs using their existing ComfyUI task IDs.
  queueMicrotask(() => {
    for (const project of listProjects.all()) {
      const state = production.read(project);
      if (state && ["queued", "generating", "checking", "merging"].includes(state.status)) production.ensure(project, state);
      else if (state?.status === "stopping") production.stop(project);
    }
  });

  installUiState(app, database);
  app.use(express.json({ limit: "64mb" }));
  installModelSettings(app, modelStore, tracked);
  installLocalModelRoutes(app, localModels, tracked);
  app.use("/uploads", express.static(uploadsDirectory, { maxAge: "7d", immutable: true, fallthrough: false }));

  app.get("/api/settings/model", (_req, res) => {
    res.json({
      code: 200,
      data: { baseUrl: h3BaseUrl(), defaultBaseUrl: defaultH3BaseUrl(), configured: Boolean(getSetting(database, "h3BaseUrl")) },
      message: "成功",
    });
  });

  app.put("/api/settings/model", (req, res) => {
    const { baseUrl } = z.object({
      baseUrl: z.string().trim().max(2048).refine((value) => {
        if (!value) return true;
        try {
          const url = new URL(value);
          return (url.protocol === "http:" || url.protocol === "https:") && !!url.hostname;
        } catch {
          return false;
        }
      }, "请输入有效的 HTTP 或 HTTPS 服务地址"),
    }).parse(req.body);
    const normalized = baseUrl.replace(/\/+$/, "");
    const existing = modelStore.providers().find(provider => provider.id === "local-h3-provider");
    modelStore.saveProvider({ name: "本地 H3 / ComfyUI", providerType: "comfyui", location: "local", authType: "none", ...existing, models: undefined, baseUrl: normalized || defaultH3BaseUrl() }, "local-h3-provider");
    res.json({ code: 200, data: { baseUrl: normalized || defaultH3BaseUrl(), configured: Boolean(normalized) }, message: "已保存" });
  });

  app.post("/api/settings/model/test", tracked(async (req, res, next) => {
    try {
      const { baseUrl } = z.object({ baseUrl: z.string().trim().min(1).max(2048).refine((value) => {
        try {
          const url = new URL(value);
          return (url.protocol === "http:" || url.protocol === "https:") && !!url.hostname;
        } catch {
          return false;
        }
      }, "请输入有效的 HTTP 或 HTTPS 服务地址") }).parse(req.body);
      res.json({ code: 200, data: await createH3Client({ baseUrl: baseUrl.replace(/\/+$/, "") }).health(), message: "测试完成" });
    } catch (error) {
      next(error);
    }
  }));

  // ---------- 保存位置与目录浏览 ----------
  app.get("/api/workspace", (_req, res) => {
    const root = workspaceRoot();
    res.json({ code: 200, data: { root, name: basename(root), exists: directoryExists(root) }, message: "成功" });
  });

  app.put("/api/workspace", (req, res) => {
    const { root } = z.object({ root: z.string().trim().min(1) }).parse(req.body);
    if (!/^[a-zA-Z]:[\\/]|^\//.test(root)) {
      return res.status(400).json({ code: 400, data: null, message: "请填写绝对路径，例如 D:\\H3Projects" });
    }
    const absoluteRoot = normalizedProjectDirectory(resolve(root));
    if (!directoryExists(absoluteRoot)) return res.status(404).json({ code: 404, data: null, message: "保存位置不存在，请先选择一个已有文件夹" });
    try { accessSync(absoluteRoot, constants.R_OK | constants.W_OK); } catch { return res.status(403).json({ code: 403, data: null, message: "无法读写此保存位置，请检查文件夹权限" }); }
    setSetting(database, "workspaceRoot", absoluteRoot);
    res.json({ code: 200, data: { root: absoluteRoot, name: basename(absoluteRoot) }, message: "保存位置已更新" });
  });

  app.get("/api/workspace/list", (req, res, next) => {
    try {
      const path = typeof req.query.path === "string" && req.query.path ? req.query.path : workspaceRoot();
      res.json({ code: 200, data: listDirectory(path), message: "成功" });
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/workspace/mkdir", (req, res, next) => {
    try {
      const { parent, name } = z
        .object({ parent: z.string().trim().min(1), name: z.string().trim().min(1).max(120) })
        .parse(req.body);
      const target = makeDirectory(parent, name);
      res.status(201).json({ code: 201, data: { path: target, name: basename(target) }, message: "已创建文件夹" });
    } catch (error) {
      next(error);
    }
  });

  // ---------- 项目 ----------
  app.get("/api/projects", (_req, res) => {
    res.json({
      code: 200,
      data: listProjects.all().map((project) => {
        const canvases = listCanvasRows.all(project.id);
        return {
          ...project,
          exists: directoryExists(project.directory),
          canvasCount: canvases.length,
          production: production.summary(project),
          media: projectMedia(project, canvases),
        };
      }),
      message: "成功",
    });
  });

  app.post("/api/projects", (req, res) => {
    const { name, directory, originalPrompt, storyboard, autoGenerate } = z
      .object({
        name: z.string().trim().min(1).max(120),
        directory: z.string().trim().min(1).optional(),
        originalPrompt: z.string().max(12_000).optional(),
        storyboard: confirmedStoryboardSchema.optional(),
        autoGenerate: z.boolean().optional(),
      })
      .parse(req.body);
    // Fail before creating a project on disk when one-click production has no
    // usable model. The user can configure one and retry the same draft safely.
    if (autoGenerate && storyboard) modelStore.resolve(storyboard.videoModelId, "video");
    const root = workspaceRoot();
    const parent = normalizedProjectDirectory(directory ? resolve(directory) : root);
    if (!directoryExists(parent)) return res.status(404).json({ code: 404, data: null, message: "保存位置不存在，请重新选择" });
    try { accessSync(parent, constants.R_OK | constants.W_OK); } catch { return res.status(403).json({ code: 403, data: null, message: "无法读写此保存位置，请检查文件夹权限" }); }
    const canonicalParent = normalizedProjectDirectory(parent);
    if (canonicalParent === parse(canonicalParent).root) return res.status(400).json({ code: 400, data: null, message: "不能直接在磁盘根目录创建项目，请选择一个文件夹" });
    const target = uniqueProjectDirectory(parent, name);
    if (existsSync(target)) {
      return res.status(409).json({ code: 409, data: null, message: "目标文件夹已存在，请换一个项目名" });
    }
    mkdirSync(target, { recursive: true });
    const now = Date.now();
    const meta = { id: randomUUID(), name, createdAt: now };
    writeProjectMeta(target, meta);
    const projectDirectory = normalizedProjectDirectory(target);
    insertProject.run(meta.id, name, projectDirectory, now, now, "created", now);
    const project = findProject.get(meta.id) as ProjectRow;
    const canvas = createCanvasRecord(project, "画布 1");
    if (storyboard) {
      const videoModelId = storyboard.videoModelId || modelStore.defaults().video || undefined;
      const nodes: Array<Record<string, unknown>> = [];
      storyboard.shots.forEach((shot, index) => {
        const x = 80;
        const y = 80 + index * 492;
        const scriptId = randomUUID();
        const videoId = randomUUID();
        nodes.push({
          id: scriptId, type: "storyboardShot", position: { x, y }, style: { width: "260px" },
          data: {
            label: shot.title || `镜头 ${index + 1}`, status: "idle",
            text: [
              `脚本：${shot.script}`,
              `成片时长：${shot.targetDuration || shot.duration} 秒`,
              `运镜：${shot.camera}`,
              shot.subtitle ? `字幕：${shot.subtitle}` : "",
              shot.overlayText ? `后期叠加文案：${shot.overlayText}` : "",
              shot.narration ? `${shot.voiceType || "旁白"}${shot.narrationRole ? `（${shot.narrationRole}）` : ""}：${shot.narration}` : "",
              shot.audioCue ? `音效 / 配音提示：${shot.audioCue}` : "",
              shot.transition ? `转场：${shot.transition}` : "",
              shot.screenText ? `画面内文字：${shot.screenText}` : "",
            ].filter(Boolean).join("\n\n"),
            storyboardId: storyboard.id, shotId: shot.id, shotNumber: index + 1,
            script: shot.script, videoPrompt: shot.videoPrompt, sourcePrompt: originalPrompt || "",
            camera: shot.camera, narration: shot.narration, narrationRole: shot.narrationRole, voiceType: shot.voiceType, subtitle: shot.subtitle, screenText: shot.screenText, overlayText: shot.overlayText, audioCue: shot.audioCue, transition: shot.transition, duration: shot.targetDuration || shot.duration,
            targetDuration: shot.targetDuration || shot.duration, modelDuration: shot.modelDuration || modelDurationFor(shot.duration),
            durationSource: shot.durationSource || "ai",
            storyBeat: shot.storyBeat, startState: shot.startState, action: shot.action, endState: shot.endState,
            startTime: shot.startTime, endTime: shot.endTime,
            continuityFrom: shot.continuityFrom, continuityNotes: shot.continuityNotes,
            promptSyncStatus: "synced", visualContinuity: "text",
            storyBible: storyboard.storyBible,
          },
        });
        nodes.push({
          id: videoId, type: "videoGeneration", position: { x: x + 310, y }, style: { width: "300px" },
          data: {
            label: `视频 ${index + 1}`, status: "idle", prompt: shot.videoPrompt,
            storyboardId: storyboard.id, shotId: shot.id, shotNumber: index + 1, script: shot.script,
            videoPrompt: shot.videoPrompt, effectiveVideoPrompt: shot.effectiveVideoPrompt || shot.videoPrompt,
            storyBeat: shot.storyBeat, startState: shot.startState, action: shot.action, endState: shot.endState,
            continuityFrom: shot.continuityFrom, continuityNotes: shot.continuityNotes,
            storyBible: storyboard.storyBible,
            sourcePrompt: originalPrompt || "", modelId: videoModelId, model: videoModelId,
            targetDuration: shot.targetDuration || shot.duration,
            modelDuration: shot.targetDuration || shot.duration,
            durationSource: shot.durationSource || "ai",
            startTime: shot.startTime, endTime: shot.endTime,
            subtitle: shot.subtitle,
            screenText: shot.screenText,
            overlayText: shot.overlayText,
            audioCue: shot.audioCue,
            transition: shot.transition,
            narration: shot.narration,
            narrationRole: shot.narrationRole,
            voiceType: shot.voiceType,
            params: { ratio: storyboard.ratio, duration: shot.targetDuration || shot.duration },
          },
        });
      });
      const mergeId = randomUUID();
      nodes.push({
        id: mergeId, type: "videoMerge", position: { x: 830, y: 80 + storyboard.shots.length * 492 }, style: { width: "320px" },
        data: {
          label: storyboard.shots.length === 1 ? "成片输出" : "合并成片", status: "idle",
          projectId: project.id, canvasId: canvas.id, totalShots: storyboard.shots.length,
          shotOrder: storyboard.shots.map((shot) => shot.id), audioPlan: storyboard.audioPlan,
          timelineTargetDuration: storyboard.duration,
        },
      });
      writeCanvasDocument(canvas.file, {
        toonflowCanvas: true, version: 2, nodes, edges: [],
        viewport: { x: 0, y: 0, zoom: 1 },
        meta: { name: canvas.name, sourcePrompt: originalPrompt || "", storyboard: { ...storyboard, originalPrompt: originalPrompt || "" } },
      });
      if (autoGenerate) production.start(project, canvas);
    }
    res.status(201).json({
      code: 201,
      data: { ...projectPayload(project), firstCanvas: { id: canvas.id, name: canvas.name } },
      message: "项目已创建",
    });
  });

  app.get("/api/projects/:id", (req, res) => {
    const project = requireProject(req.params.id);
    if (!project) return res.status(404).json({ code: 404, data: null, message: "项目不存在" });
    res.json({ code: 200, data: projectPayload(project), message: "成功" });
  });

  app.post("/api/projects/:id/open", (req, res) => {
    const project = requireProject(req.params.id);
    if (!project) return res.status(404).json({ code: 404, data: null, message: "项目不存在" });
    const opened = openRegisteredProject(project);
    res.json({ code: 200, data: { ...projectPayload(opened.project), imported: opened.imported }, message: "已打开项目" });
  });

  app.get("/api/projects/:id/production", (req, res) => {
    const project = requireProject(req.params.id);
    if (!project) return res.status(404).json({ message: "项目不存在" });
    res.json({ code: 200, data: production.detail(project), message: "成功" });
  });

  app.post("/api/projects/:id/production", (req, res) => {
    const project = requireProject(req.params.id);
    if (!project) return res.status(404).json({ message: "项目不存在" });
    const { canvasId, action, shotId } = z.object({
      canvasId: z.string().optional(),
      shotId: z.string().trim().min(1).max(160).optional(),
      action: z.enum(["start", "pause", "resume", "retry", "merge", "remix", "regenerate", "stop"]),
    }).parse(req.body);
    const state = production.read(project);
    let result;
    if (action === "stop") result = production.stop(project);
    else {
      const canvas = findCanvas.get(canvasId || state?.canvasId || "");
      if (!canvas || canvas.projectId !== project.id) return res.status(400).json({ message: "请选择此项目中的分镜画布" });
      if (state?.status === "stopping") throw Object.assign(new Error("项目仍在停止中，请等待取消确认后再继续"), { status: 409 });
      if (action === "pause" || action === "resume") result = production.pause(project, action === "pause");
    else if (action === "retry") result = production.retry(project);
    else if (action === "regenerate") {
      if (!shotId) return res.status(400).json({ message: "请选择要生成新版本的镜头" });
      result = production.regenerateShot(project, canvas, shotId);
    }
    else if (action === "remix") result = production.remix(project, canvas);
    else if (action === "merge") {
      if (!state || state.shots.some((shot) => shot.status !== "done")) return res.status(409).json({ message: "请先完成所有分镜视频" });
      state.status = "queued";
      state.error = undefined;
      state.merge = { status: "pending" };
      result = production.retry(project);
    } else result = production.start(project, canvas);
    }
    res.status(202).json({ code: 202, data: production.detail(project) ?? result, message: "制作任务已更新" });
  });

  app.get("/api/projects/:id/production/output", (req, res) => {
    const project = requireProject(req.params.id);
    if (!project || !existsSync(production.outputFile(project))) return res.status(404).json({ message: "成片尚未生成" });
    if (req.query.download === "true") res.attachment(`${project.name}.mp4`);
    res.sendFile(resolve(production.outputFile(project)));
  });

  app.get("/api/projects/:id/production/poster", tracked(async (req, res, next) => {
    try {
      const project = requireProject(req.params.id);
      if (!project || !await production.ensurePoster(project)) return res.status(404).json({ message: "成片封面尚未生成" });
      res.set({ "Cache-Control": "private, max-age=0, must-revalidate", "X-Content-Type-Options": "nosniff" });
      res.type("png").sendFile(resolve(production.posterFile(project)));
    } catch (error) { next(error); }
  }));

  app.get("/api/projects/:id/production/shots/:shotId/tail-frame", (req, res) => {
    const project = requireProject(req.params.id);
    if (!project) return res.status(404).json({ message: "项目不存在" });
    const shot = production.read(project)?.shots.find((item) => item.id === req.params.shotId);
    if (!shot?.tailFrameUrl) return res.status(404).json({ message: "该镜头尚无尾帧候选" });
    const file = resolve(production.tailFrameFile(project, shot.id));
    if (!existsSync(file)) return res.status(404).json({ message: "尾帧文件不存在" });
    res.set({ "Cache-Control": "private, max-age=31536000, immutable", "X-Content-Type-Options": "nosniff" });
    res.type("png").sendFile(file);
  });

  app.post("/api/projects/open", (req, res) => {
    const { directory, initialize = false } = z.object({ directory: z.string().trim().min(1), initialize: z.boolean().optional() }).parse(req.body);
    const target = resolve(directory);
    if (!directoryExists(target)) {
      return res.status(404).json({ code: 404, data: null, message: "文件夹不存在，请重新选择" });
    }
    let project = findProjectAt(target);
    if (!project) {
      const meta = readProjectMeta(target);
      if (!meta) {
        if (!initialize) {
          return res.status(409).json({ code: 409, data: { needsInitialization: true }, message: "此文件夹不是 H3 项目。确认后才能在其中初始化项目。" });
        }
        const canonicalTarget = normalizedProjectDirectory(target);
        if (canonicalTarget === parse(canonicalTarget).root) {
          return res.status(400).json({ code: 400, data: null, message: "不能把磁盘根目录初始化为项目，请选择一个项目文件夹" });
        }
        const now = Date.now();
        const createdMeta = { id: randomUUID(), name: basename(target), createdAt: now };
        writeProjectMeta(target, createdMeta);
        insertProject.run(createdMeta.id, createdMeta.name, normalizedProjectDirectory(target), now, now, "imported", now);
      } else {
        const projectId = findProject.get(meta.id) ? randomUUID() : meta.id;
        if (projectId !== meta.id) writeProjectMeta(target, { ...meta, id: projectId });
        const now = Date.now();
        insertProject.run(projectId, meta.name, normalizedProjectDirectory(target), meta.createdAt || now, now, "imported", now);
      }
      project = findProjectAt(target);
    }
    if (!project) return res.status(500).json({ code: 500, data: null, message: "登记项目失败" });
    const opened = openRegisteredProject(project);
    res.json({ code: 200, data: { ...projectPayload(opened.project), imported: opened.imported }, message: "已打开项目" });
  });

  app.post("/api/projects/import-directory", (req, res) => {
    const { directory, confirm = false, candidates = [] } = z.object({
      directory: z.string().trim().min(1),
      confirm: z.boolean().optional(),
      candidates: z.array(z.object({ name: z.string().trim().min(1), directory: z.string().trim().min(1) })).max(1000).optional(),
    }).parse(req.body);
    const target = resolve(directory);
    if (!directoryExists(target)) return res.status(404).json({ code: 404, data: null, message: "文件夹不存在，请重新选择" });
    const available = listDirectory(target).entries.flatMap((entry) => {
      const meta = readProjectMeta(entry.path);
      return meta && !findProjectAt(entry.path) ? [{ name: meta.name, directory: normalizedProjectDirectory(entry.path), meta }] : [];
    });
    if (!confirm) return res.json({ code: 200, data: { candidates: available.map(({ name, directory }) => ({ name, directory })) }, message: "扫描完成" });
    const availableByDirectory = new Map(available.map((candidate) => [canonicalProjectDirectory(candidate.directory), candidate]));
    let importedProjects = 0;
    let skippedProjects = 0;
    for (const requested of candidates) {
      const entry = availableByDirectory.get(canonicalProjectDirectory(requested.directory));
      if (!entry || entry.name !== requested.name || findProjectAt(entry.directory)) { skippedProjects++; continue; }
      const { meta } = entry;
      const now = Date.now();
      const id = findProject.get(meta.id) ? randomUUID() : meta.id;
      if (id !== meta.id) writeProjectMeta(entry.directory, { ...meta, id });
      insertProject.run(id, meta.name, entry.directory, meta.createdAt || now, now, "imported", now);
      const project = findProject.get(id);
      if (project) importProjectCanvases(project);
      importedProjects++;
    }
    res.json({ code: 200, data: { importedProjects, skippedProjects }, message: importedProjects ? `已导入 ${importedProjects} 个项目` : "没有发现新的项目" });
  });

  app.patch("/api/projects/:id", (req, res) => {
    const { name } = z.object({ name: z.string().trim().min(1).max(120) }).parse(req.body);
    const project = requireProject(req.params.id);
    if (!project) return res.status(404).json({ code: 404, data: null, message: "项目不存在" });
    if (production.isActive(project.id)) return res.status(409).json({ message: "项目正在制作，请等待当前任务结束后重命名" });
    const directory = project.directory;
    // 项目显示名与磁盘目录名分离，避免重命名跨目录项目时隐式移动文件。
    renameProject.run(name, Date.now(), project.id);
    const meta = readProjectMeta(directory);
    if (meta) writeProjectMeta(directory, { ...meta, name });
    res.json({ code: 200, data: projectPayload({ ...project, name, directory }), message: "已重命名" });
  });

  app.delete("/api/projects/:id", (req, res) => {
    const project = requireProject(req.params.id);
    if (!project) return res.status(404).json({ code: 404, data: null, message: "项目不存在" });
    const removeFiles = req.query.files === "true";
    if (production.isActive(project.id)) return res.status(409).json({ message: "项目正在制作，请等待当前任务结束后删除" });
    if (removeFiles) return res.status(403).json({ message: "为避免误删项目文件，当前只能从项目列表移除；请在文件管理器中自行删除文件夹" });
    deleteProjectCanvases.run(project.id);
    deleteProjectRow.run(project.id);
    res.json({ code: 200, data: null, message: "项目已从列表移除，磁盘文件未删除" });
  });

  // ---------- 画布 ----------
  app.get("/api/projects/:id/canvases", (req, res) => {
    const project = requireProject(req.params.id);
    if (!project) return res.status(404).json({ code: 404, data: null, message: "项目不存在" });
    res.json({
      code: 200,
      data: listCanvasRows.all(project.id).map((canvas) => ({ id: canvas.id, name: canvas.name, updatedAt: canvas.updatedAt })),
      message: "成功",
    });
  });

  app.post("/api/projects/:id/canvases", (req, res) => {
    const project = requireProject(req.params.id);
    if (!project) return res.status(404).json({ code: 404, data: null, message: "项目不存在" });
    const { name } = z.object({ name: z.string().trim().min(1).max(120).optional() }).parse(req.body ?? {});
    const canvas = createCanvasRecord(project, name ?? `画布 ${listCanvasRows.all(project.id).length + 1}`);
    res.status(201).json({ code: 201, data: { id: canvas.id, name: canvas.name }, message: "已创建画布" });
  });

  app.get("/api/canvases/:id", (req, res) => {
    const canvas = findCanvas.get(req.params.id);
    if (!canvas) return res.status(404).json({ code: 404, data: null, message: "画布不存在" });
    if (!existsSync(canvas.file)) return res.status(404).json({ code: 404, data: null, message: "画布文件不存在" });
    res.json({ code: 200, data: JSON.parse(readFileSync(canvas.file, "utf8")), message: "成功" });
  });

  app.put("/api/canvases/:id", (req, res) => {
    const document = canvasSchema.parse(req.body);
    const canvas = findCanvas.get(req.params.id);
    if (!canvas) return res.status(404).json({ code: 404, data: null, message: "画布不存在" });
    writeCanvasDocument(canvas.file, document);
    const project = findProject.get(canvas.projectId);
    const state = project ? production.read(project) : null;
    // 运行中的任务以制作状态为准；任务结束后则保留用户刚保存的选片和时间线，
    // 避免旧 production.json 把 selectedVersionId / shotOrder 覆盖回去。
    if (state && state.canvasId === canvas.id && production.isActive(project!.id)) production.syncCanvas(canvas, state);
    const now = Date.now();
    touchCanvas.run(now, canvas.id);
    touchProject.run(now, canvas.projectId);
    res.json({ code: 200, data: { updatedAt: now }, message: "已保存" });
  });

  app.patch("/api/canvases/:id", (req, res) => {
    const { name } = z.object({ name: z.string().trim().min(1).max(120) }).parse(req.body);
    const canvas = findCanvas.get(req.params.id);
    if (!canvas) return res.status(404).json({ code: 404, data: null, message: "画布不存在" });
    renameCanvas.run(name, Date.now(), canvas.id);
    res.json({ code: 200, data: { id: canvas.id, name }, message: "已重命名" });
  });

  app.delete("/api/canvases/:id", tracked(async (req, res, next) => {
    const canvas = findCanvas.get(req.params.id);
    if (!canvas) return res.status(404).json({ code: 404, data: null, message: "画布不存在" });
    const project = findProject.get(canvas.projectId);
    if (project && listCanvasRows.all(project.id).length <= 1) {
      return res.status(409).json({ message: "项目至少需要保留一张画布" });
    }
    const state = project ? production.read(project) : null;
    if (project && state?.canvasId === canvas.id && production.isActive(project.id)) {
      return res.status(409).json({ message: "此画布正在制作，请等待制作结束后再删除" });
    }
    try {
      deleteCanvasRow.run(canvas.id);
      if (existsSync(canvas.file)) rmSync(canvas.file, { force: true });
      // 画布删除后，只属于它的节点素材也一起清理（素材库里的文件不受影响）。
      const project = findProject.get(canvas.projectId);
      if (project) await removeCanvasAssets(project.directory, canvas.id);
      res.json({ code: 200, data: null, message: "已删除" });
    } catch (error) {
      next(error);
    }
  }));

  // ---------- 上传 ----------
  app.post("/api/uploads", express.raw({ type: () => true, limit: "512mb" }), (req, res) => {
    const body = req.body as Buffer | undefined;
    if (!body?.length) return res.status(400).json({ code: 400, data: null, message: "上传内容为空" });
    const requestedName = String(req.query.name ?? "file");
    const extension = extname(requestedName).toLowerCase();
    const kind = IMAGE_TYPES.has(extension) ? "image" : VIDEO_TYPES.has(extension) ? "video" : AUDIO_TYPES.has(extension) ? "audio" : "file";
    if (kind === "file") return res.status(415).json({ code: 415, data: null, message: "仅支持图片、视频或音频文件" });
    const fileName = `${randomUUID()}${extension}`;
    writeFileSync(join(uploadsDirectory, fileName), body);
    res.status(201).json({
      code: 201,
      data: { url: `/uploads/${fileName}`, name: requestedName, kind, size: body.length, type: String(req.headers["content-type"] ?? "") },
      message: "已上传",
    });
  });

  // ---------- 素材库 ----------
  // 全局素材库：跨项目共用的图片 / 视频 / 音频文件树，页面按路径读写。
  const assetQuery = z.object({ path: z.string().trim().min(1).max(1024) });

  app.get("/api/assets/list", tracked(async (_req, res, next) => {
    try {
      res.set("Cache-Control", "no-store");
      res.json({ code: 200, data: await listAssetTree(options.dataDirectory), message: "成功" });
    } catch (error) {
      next(error);
    }
  }));

  app.get("/api/assets/read", tracked(async (req, res, next) => {
    try {
      const path = typeof req.query.path === "string" ? req.query.path : "";
      const file = await readAssetFile(options.dataDirectory, path);
      res.set({ "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
      if (req.query.download === "true") res.attachment(basename(file.absolute));
      res.sendFile(file.absolute, { dotfiles: "allow" }, (error) => {
        if (error && !res.headersSent) next(error);
      });
    } catch (error) {
      next(error);
    }
  }));

  app.put("/api/assets/save", express.raw({ type: () => true, limit: "100mb" }), tracked(async (req, res, next) => {
    try {
      const path = typeof req.query.path === "string" ? req.query.path : "";
      const body = req.body as Buffer | undefined;
      if (!Buffer.isBuffer(body) || !body.length) {
        return res.status(400).json({ code: 400, data: null, message: "素材内容为空" });
      }
      // 与 Toonflow 一致：不覆盖已有素材；带 revision 时才按乐观锁覆盖。
      const revision = typeof req.query.revision === "string" ? req.query.revision : undefined;
      const saved = await writeAssetFile(options.dataDirectory, path, body, { revision });
      res.status(201).json({ code: 201, data: saved, message: "已保存到素材库" });
    } catch (error) {
      next(error);
    }
  }));

  app.post("/api/assets/mkdir", tracked(async (req, res, next) => {
    try {
      const { path } = assetQuery.parse(req.body);
      res
        .status(201)
        .json({ code: 201, data: await createAssetDirectory(options.dataDirectory, path), message: "已创建文件夹" });
    } catch (error) {
      next(error);
    }
  }));

  app.post("/api/assets/rename", tracked(async (req, res, next) => {
    try {
      const { path, target } = z
        .object({ path: z.string().trim().min(1).max(1024), target: z.string().trim().min(1).max(1024) })
        .parse(req.body);
      res.json({ code: 200, data: await moveAsset(options.dataDirectory, path, target), message: "已保存" });
    } catch (error) {
      next(error);
    }
  }));

  app.delete("/api/assets/remove", tracked(async (req, res, next) => {
    try {
      const { path } = assetQuery.parse(req.body);
      await removeAsset(options.dataDirectory, path);
      res.json({ code: 200, data: null, message: "已删除" });
    } catch (error) {
      next(error);
    }
  }));

  // ---------- 项目内素材（插入画布时复制，项目文件夹自包含） ----------
  app.get("/api/projects/:id/assets", tracked(async (req, res, next) => {
    try {
      const project = requireProject(req.params.id);
      if (!project) return res.status(404).json({ code: 404, data: null, message: "项目不存在" });
      const path = typeof req.query.path === "string" ? req.query.path : "";
      const file = await readProjectAsset(project.directory, path);
      res.set({ "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
      if (req.query.download === "true") res.attachment(basename(file.absolute));
      res.sendFile(file.absolute, { dotfiles: "allow" }, (error) => {
        if (error && !res.headersSent) next(error);
      });
    } catch (error) {
      next(error);
    }
  }));

  app.put("/api/projects/:id/assets", express.raw({ type: () => true, limit: "100mb" }), tracked(async (req, res, next) => {
    try {
      const project = requireProject(req.params.id);
      if (!project) return res.status(404).json({ code: 404, data: null, message: "项目不存在" });
      if (!directoryExists(project.directory)) {
        return res.status(404).json({ code: 404, data: null, message: "项目文件夹不存在" });
      }
      const { canvas, node, name } = z
        .object({
          canvas: z.string().trim().min(1).max(64),
          node: z.string().trim().min(1).max(64),
          name: z.string().trim().max(255).optional(),
        })
        .parse(req.query);
      const body = req.body as Buffer | undefined;
      if (!Buffer.isBuffer(body) || !body.length) {
        return res.status(400).json({ code: 400, data: null, message: "素材内容为空" });
      }
      const relativePath = await writeProjectAsset(project.directory, canvas, node, name ?? "asset", body);
      res.status(201).json({
        code: 201,
        data: {
          path: relativePath,
          url: `/api/projects/${encodeURIComponent(project.id)}/assets?path=${encodeURIComponent(relativePath)}`,
        },
        message: "已复制到项目",
      });
    } catch (error) {
      next(error);
    }
  }));

  // ---------- 本地 MiniMax H3 / Agent ----------
  app.post("/api/storyboard/analyze", tracked(async (req, res, next) => {
    try {
      const { prompt } = z.object({ prompt: z.string().trim().min(1).max(12_000) }).parse(req.body);
      const brief = parseStoryboardBrief(prompt);
      let selectedAnalysis: Record<string, any> | undefined;
      let analysisSource: Record<string, unknown> = { textMode: "rules", stage: "analyze" };
      if (req.body.textMode !== "rules" && (req.body.textMode === "model" || req.body.textModelId)) {
        const selected = modelStore.resolve(req.body.textModelId, "text");
        const release = modelStore.lockText(selected.provider.id);
        try {
          analysisSource = executionSource(selected, "analyze");
          if (selected.route.adapterType === "local-qwen-storyboard") {
            const planned = await requestH3Storyboard({ prompt }, selected.provider.timeoutMs, selected, true);
            if (!planned) throw modelError("MODEL_NOT_READY", "本地 Qwen 未返回分析结果，请检查服务或更换模型", 502);
            selectedAnalysis = { detected: { ...brief.settings, title: planned.title, shotCount: planned.shots.length }, storyBible: undefined };
          } else {
            const response = await generateStructuredText(selected, analysisInstruction, { prompt, explicitShots: brief.explicitShots });
            const validated = generatedAnalysisSchema.safeParse(response);
            if (!validated.success) throw structuredOutputError("创作分析", validated.error.issues);
            selectedAnalysis = validated.data;
          }
          if (!selectedAnalysis.detected || typeof selectedAnalysis.detected !== "object") throw modelError("STRUCTURED_OUTPUT_INVALID", "模型分析缺少 detected 结构", 502);
          const detected = { ...brief.settings, ...selectedAnalysis.detected };
          if (brief.explicitShots.length) { detected.shotCount = brief.explicitShots.length; detected.explicitShotDurations = true; }
          if (/时长|\d+\s*秒/.test(prompt)) detected.targetDuration = brief.settings.targetDuration;
          brief.settings = { ...brief.settings, ...confirmedStoryboardSchema.shape.detected.unwrap().parse(detected) };
        } finally { release(); }
      }
      const advertisement = brief.settings.contentType === "advertisement";
      res.json({
        code: 200,
        data: {
          executionSource: analysisSource,
          detected: brief.settings,
          explicitShots: brief.explicitShots,
          audioPlan: {
            bgm: brief.settings.bgm,
            ambience: brief.settings.ambience,
            voice: brief.settings.voice || (brief.explicitShots.some((shot) => shot.narration) ? "按分镜旁白和角色台词生成配音" : ""),
            subtitleStyle: brief.settings.subtitleStyle,
          },
          storyBible: selectedAnalysis?.storyBible || {
            premise: brief.settings.title,
            characters: advertisement
              ? "保持产品主体、海报主视觉、LOGO、品牌标识和关键元素造型一致；没有明确人物时不要虚构固定角色"
              : brief.settings.characters
              ? brief.settings.characters + "；所有镜头保持人物身份、外貌、发型和服装一致"
              : "沿用原始创意中的人物设定，所有镜头保持身份、外貌、发型和服装一致",
            setting: advertisement
              ? "允许主视觉、局部特写、信息版式和使用场景切换；品牌色、产品比例、材质、光效和设计语言保持一致"
              : "沿用原始创意中的地点、时间、天气、陈设和光线，所有镜头保持一致",
            visualRules: [brief.settings.style, brief.settings.paceDetail, brief.settings.ratio, ...brief.settings.visualInstructions,
              advertisement ? "快切卡点；标题、卖点、价格、LOGO 和 CTA 由后期叠加，画面预留安全区，不直接生成这些文字" : "统一色彩、光线、画幅和镜头语言；画面内不生成字幕和水印",
            ].filter(Boolean).join("；"),
          },
        },
        message: brief.explicitShots.length ? "已识别创作要求和分镜时间表" : "已识别创作要求",
      });
    } catch (error) {
      next(error);
    }
  }));

  app.post("/api/storyboard/plan", tracked(async (req, res, next) => {
    try {
      const input = storyboardPlanSchema.parse(req.body);
      const selected = input.textMode !== "rules" && (input.textMode === "model" || input.textModelId) ? modelStore.resolve(input.textModelId, "text") : undefined;
      let planned: Awaited<ReturnType<typeof requestH3Storyboard>> = null;
      if (selected) {
        const release = modelStore.lockText(selected.provider.id);
        try {
          if (selected.route.adapterType === "local-qwen-storyboard") planned = await requestH3Storyboard(input, selected.provider.timeoutMs, selected);
          else {
            const response = await generateStructuredText(selected, planningInstruction, { ...input, brief: parseStoryboardBrief(input.prompt, input), confirmedBrief: req.body.confirmedBrief });
            const validated = generatedPlanSchema.safeParse(response);
            if (!validated.success) throw structuredOutputError("分镜", validated.error.issues);
            const data = validated.data;
            planned = { title: data.title, source: selected.provider.name, model: selected.model.displayName, duration: input.duration || 15, ratio: input.ratio || "16:9", style: input.style || "电影感", shots: data.shots.map((shot) => ({ ...shot, id: randomUUID(), script: shot.script || shot.videoPrompt || shot.prompt || "", videoPrompt: shot.videoPrompt || shot.prompt || shot.script || "", prompt: shot.videoPrompt || shot.prompt || shot.script || "", duration: shot.duration || (input.duration || 15) / data.shots.length, camera: shot.camera || "中景", narration: shot.narration || "", narrationRole: String(shot.narrationRole || ""), overlayText: String(shot.overlayText || ""), audioCue: String(shot.audioCue || ""), transition: String(shot.transition || ""), characters: Array.isArray(shot.characters) ? shot.characters.filter((item): item is string => typeof item === "string") : [], location: String(shot.location || ""), startState: shot.startState || "", action: shot.action || shot.script || "", endState: shot.endState || "", storyBeat: String(shot.storyBeat || shot.script || ""), subtitle: String(shot.subtitle || ""), screenText: String(shot.screenText || ""), continuityFrom: String(shot.continuityFrom || ""), continuityNotes: String(shot.continuityNotes || ""), effectiveVideoPrompt: "" })) };
          }
          if (!planned) throw modelError("MODEL_NOT_READY", "所选文本模型未返回分镜结果，请重试或主动更换模型", 502);
          planned.model = selected.model.displayName;
          planned.source = selected.provider.name;
        } finally { release(); }
      } else if (input.textMode !== "rules") planned = await requestH3Storyboard(input);
      const brief = parseStoryboardBrief(input.prompt, input);
      const base = planned ?? heuristicStoryboard(input);
      if (input.textMode === "rules") base.source = "本地规则规划（用户选择）";
      if (brief.explicitShots.length) {
        const fallbackShots = heuristicStoryboard({ ...input, shots: brief.explicitShots.length }).shots;
        base.shots = brief.explicitShots.map((authored, index) => {
          const shot = base.shots[index] || fallbackShots[index]!;
          const generatedPrompt = shot.videoPrompt || shot.prompt;
          // 用户写明的时间段属于分镜内容，而不是可由总时长重新分配的权重。
          // 即使声明总时长与时间表合计不一致，也保留原时间段，让前端提示用户确认。
          const targetDuration = authored.duration;
          const camera = shot.camera || ["全景建立环境，缓慢推近", "中景跟随主体动作", "近景捕捉关键细节", "特写收束情绪"][index % 4]!;
          const qwenKeptAuthoredScene = Boolean(generatedPrompt && generatedPrompt.includes(authored.scene));
          const startState = qwenKeptAuthoredScene && shot.startState ? shot.startState : (index === 0 ? "故事开始：" + authored.scene : "承接上一镜头结束状态");
          const endState = qwenKeptAuthoredScene && shot.endState ? shot.endState : authored.scene + "完成，主体、道具、构图和光效保持可供下一镜头承接的状态" + (authored.transition ? `；已建立“${authored.transition}”剪辑交接点` : "");
          const enrichment = qwenKeptAuthoredScene
            ? generatedPrompt
            : [
              "镜头开始状态：" + startState,
              "动作细化：" + authored.scene,
              "镜头结束状态：" + endState,
              "景别与运镜：" + camera,
              brief.settings.style + "，" + brief.settings.pace + "，" + brief.settings.ratio,
            ].filter(Boolean).join("；");
          const requiredScreenText = authored.screenText ? "。画面内必须准确显示的道具文字：" + authored.screenText.replace(/\n/g, " / ") : "";
          const overlaySafety = authored.overlayText ? "。为后期叠加文案预留清晰安全区，但不要直接生成这些文字：" + authored.overlayText.replace(/\n/g, " / ") : "";
          const editPoint = authored.transition ? "。镜头结尾为后期“" + authored.transition + "”提供清晰剪辑点" : "";
          const enrichedPrompt = "用户明确画面（最高优先级，必须保留，不得替换或改变事件）：" + authored.scene + requiredScreenText + overlaySafety + editPoint + "。AI 补充（仅补充运镜、表演细节与连续性）：" + enrichment + "。除上述必要道具文字外，不生成额外字幕和水印。";
          return {
            ...shot,
            script: authored.scene,
            videoPrompt: enrichedPrompt,
            prompt: enrichedPrompt,
            storyBeat: authored.scene,
            action: authored.scene,
            startState,
            endState,
            camera,
            duration: targetDuration,
            targetDuration,
            modelDuration: modelDurationFor(targetDuration),
            durationSource: "user" as const,
            narration: authored.narration,
            narrationRole: authored.narrationRole,
            voiceType: authored.voiceType,
            startTime: authored.startTime,
            endTime: authored.endTime,
            subtitle: authored.subtitle,
            screenText: authored.screenText,
            overlayText: authored.overlayText,
            audioCue: authored.audioCue,
            transition: authored.transition,
          };
        });
      } else {
        if (base.shots.length !== (input.shots || base.shots.length)) {
          if (selected) throw modelError("STRUCTURED_OUTPUT_INVALID", "模型返回的镜头数量与要求不一致，请重新规划", 502);
          base.shots = heuristicStoryboard(input).shots;
        }
        const distributedDurations = distributeShotDurations(brief.settings.targetDuration, base.shots.length);
        base.shots = base.shots.map((shot, index) => ({
          ...shot,
          duration: distributedDurations[index] || shot.duration,
          targetDuration: distributedDurations[index] || shot.duration,
          modelDuration: modelDurationFor(distributedDurations[index] || shot.duration),
          durationSource: "ai" as const,
        }));
      }
      const continuous = applyStoryboardContinuity(base, input.prompt, brief);
      res.json({
        code: 200,
        data: {
          ...continuous,
          textMode: selected ? "model" : input.textMode || "rules",
          textModelId: selected?.model.id,
          executionSource: selected ? executionSource(selected, "plan") : { textMode: planned ? "model" : "rules", stage: "plan" },
          title: brief.settings.title || continuous.title,
          duration: brief.settings.targetDuration,
          ratio: brief.settings.ratio,
          style: brief.settings.style,
          detected: brief.settings,
          audioPlan: {
            bgm: brief.settings.bgm,
            ambience: brief.settings.ambience,
            voice: brief.settings.voice || (continuous.shots.some((shot) => shot.narration) ? "按分镜旁白和角色台词生成配音" : ""),
            subtitleStyle: brief.settings.subtitleStyle,
          },
        },
        message: selected ? selected.model.displayName + " 分镜规划完成" : planned ? "本地 Qwen 分镜规划完成" : "已使用本地规则生成可编辑分镜",
      });
    } catch (error) {
      next(error);
    }
  }));

  const videoResult = (state: VideoJobState) => {
    if (!state.file) return state;
    const query = new URLSearchParams({
      filename: state.file.filename,
      subfolder: state.file.subfolder ?? "",
      type: state.file.type ?? "output",
    });
    return { ...state, url: `/api/model/output?${query}` };
  };

  app.post("/api/model/jobs", tracked(async (req, res, next) => {
    try {
      const canvas = findCanvas.get(String(req.body.canvasId || ""));
      if (!canvas || canvas.projectId !== req.body.projectId) throw modelError("CANVAS_NOT_FOUND", "画布不属于当前项目", 404);
      const document = JSON.parse(readFileSync(canvas.file, "utf8"));
      if (!document.nodes?.some((node: { id: string; type: string }) => node.id === req.body.nodeId && node.type === (req.body.taskType === "image" ? "imageGeneration" : "videoGeneration"))) throw modelError("NODE_NOT_FOUND", "请先保存生成节点，再提交任务", 409);
      const data = await modelMedia.submit({ ...req.body, prompt: req.body.taskType === "video" ? composeVideoPrompt(req.body) : req.body.prompt });
      res.status(202).json({ code: 202, data, message: "生成任务已提交" });
    } catch (error) { next(error); }
  }));
  app.get("/api/model/jobs/:jobId", tracked(async (req, res, next) => {
    try { res.json({ code: 200, data: await modelMedia.refresh(req.params.jobId), message: "成功" }); }
    catch (error) { next(error); }
  }));
  app.post("/api/model/jobs/:jobId/cancel", tracked(async (req, res, next) => {
    try { res.json({ code: 200, data: await modelMedia.cancel(req.params.jobId), message: "任务状态已更新" }); }
    catch (error) { next(error); }
  }));

  app.post("/api/model/video", tracked(async (req, res, next) => {
    try {
      const parsed = videoInputSchema.parse(req.body);
      const input = await prepareVideoInput(parsed);
      const result = await h3Client().submitVideo(input);
      res.status(202).json({ code: 202, data: { ...result, status: "pending" }, message: "任务已提交" });
    } catch (error) {
      next(error);
    }
  }));

  app.get("/api/model/video/status/:promptId", tracked(async (req, res, next) => {
    try {
      const promptId = z.string().trim().min(1).max(128).parse(req.params.promptId);
      const state = await h3Client().videoStatus(promptId);
      res.json({ code: 200, data: videoResult(state), message: "成功" });
    } catch (error) {
      next(error);
    }
  }));

  app.post("/api/model/video/recover", tracked(async (req, res, next) => {
    try {
      const parsed = videoInputSchema.parse(req.body);
      const input = await prepareVideoInput(parsed);
      const state = await h3Client().recoverVideo(input);
      if (!state) return res.status(404).json({ code: 404, data: null, message: "没有找到匹配的 H3 任务" });
      res.json({ code: 200, data: videoResult(state), message: "已找回任务" });
    } catch (error) {
      next(error);
    }
  }));

  app.get("/api/model/output", tracked(async (req, res, next) => {
    try {
      const file = z.object({ filename: z.string().min(1), subfolder: z.string().optional(), type: z.string().optional() }).parse(req.query);
      const output = await h3Client().output(file, req.headers.range);
      res.status(output.status);
      for (const header of ["content-type", "content-length", "accept-ranges", "content-range"]) {
        const value = output.headers.get(header);
        if (value) res.setHeader(header, value);
      }
      const stream = Readable.fromWeb(output.body as never);
      stream.on("error", (error) => {
        if (res.headersSent) res.destroy(error);
        else next(error);
      });
      res.on("close", () => stream.destroy());
      stream.pipe(res);
    } catch (error) {
      next(error);
    }
  }));

  app.post("/api/agent/chat", tracked(async (req, res, next) => {
    try {
      const { message, canvasId, shot: snapshot } = assistantRequestSchema.parse(req.body);
      const canvas = findCanvas.get(canvasId);
      if (!canvas) return res.status(404).json({ message: "画布不存在" });
      const project = requireProject(canvas.projectId);
      if (!project) return res.status(404).json({ message: "项目不存在" });
      if (production.isActive(project.id)) return res.status(409).json({ message: "请等待当前制作结束后再生成修改建议" });
      const document = JSON.parse(readFileSync(canvas.file, "utf8")) as {
        nodes?: Array<{ type?: string; data?: Record<string, unknown> }>;
        meta?: { storyboard?: { storyBible?: unknown; ratio?: string; style?: string } };
      };
      if (!document.nodes?.some((node) => node.type === "videoGeneration" && node.data?.shotId === snapshot.shotId)) {
        return res.status(400).json({ message: "选中的镜头不属于此画布" });
      }
      // 正文使用用户当前未保存的编辑，人物与环境约束使用正式故事设定。
      const storyboard = document.meta?.storyboard;
      const shot = assistantShotSchema.parse({ ...snapshot, storyBible: storyboard?.storyBible ?? snapshot.storyBible });
      const prompt = shotPlanningPrompt(shot, message);
      const result = await requestH3Storyboard({ prompt, shots: 1, duration: Math.max(5, Math.min(15, Math.ceil(shot.targetDuration || 5))),
        style: storyboard?.style }, 60_000);
      const proposal = modelShotProposal(shot, result, message);
      res.json({ code: 200, data: { proposal }, message: "建议已生成，确认后才会修改画布" });
    } catch (error) { next(error); }
  }));

  app.get("/api/model/health", tracked(async (_req, res, next) => {
    try {
      res.json({ code: 200, data: await h3Client().health(), message: "成功" });
    } catch (error) {
      next(error);
    }
  }));

  // 生产模式下直接托管已构建的前端，SPA 路由回退到 index.html。
  const webDist = options.webDirectory ?? resolve(import.meta.dir, "../../web/dist");
  if (existsSync(webDist)) {
    app.use(express.static(webDist));
    app.use((req, res, next) => {
      if (req.method !== "GET" || req.path.startsWith("/api/") || req.path.startsWith("/uploads/")) return next();
      return res.sendFile(join(webDist, "index.html"));
    });
  }

  app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const status =
      (error as { status?: number })?.status
      ?? (error instanceof z.ZodError ? 400 : 500);
    res.status(status).json({
      code: status,
      data: null,
      errorCode: (error as { errorCode?: string })?.errorCode,
      message:
        error instanceof z.ZodError
          ? error.issues.map((issue) => issue.message).join("；")
          : error instanceof Error
            ? error.message
            : "服务器错误",
    });
  });

  return app;
}
