import { spawn } from "node:child_process";
import { createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createH3Client, type ComfyFile, type GenerateVideoInput, type VideoJobState } from "./h3Client";
import { composeVideoPrompt, type VideoContinuity } from "./videoPrompt";
import { writeCanvasDocument } from "./workspace";

export type ProductionShot = {
  id: string;
  number: number;
  title: string;
  input: GenerateVideoInput;
  referenceImageUrl?: string;
  referenceImageName?: string;
  status: "pending" | "running" | "done" | "failed";
  promptId?: string;
  file?: ComfyFile;
  url?: string;
  error?: string;
};

export type ProductionState = {
  projectId: string;
  canvasId: string;
  title: string;
  status: "queued" | "generating" | "paused" | "merging" | "done" | "failed";
  progress: number;
  stage: string;
  shots: ProductionShot[];
  merge: { status: "pending" | "running" | "done" | "failed"; output?: string; error?: string };
  createdAt: number;
  updatedAt: number;
  error?: string;
};

type ProjectRef = { id: string; name: string; directory: string };
type CanvasRef = { id: string; file: string };
type CanvasDocument = { nodes?: Array<{ type?: string; data?: Record<string, unknown> }>; meta?: Record<string, unknown>; [key: string]: unknown };
type VideoOutputClient = Pick<ReturnType<typeof createH3Client>, "output">;
const sleep = (ms: number) => new Promise((resolveDelay) => setTimeout(resolveDelay, ms));
const productionFile = (project: ProjectRef) => join(project.directory, "production.json");
const finalOutputFile = (project: ProjectRef) => join(project.directory, "production", "final.mp4");

function safeReadJson<T>(file: string): T | null {
  try { return JSON.parse(readFileSync(file, "utf8")) as T; } catch { return null; }
}

function wslPath(file: string) {
  const absolute = resolve(file).replace(/\\/g, "/");
  const match = absolute.match(/^([a-zA-Z]):\/(.*)$/);
  return match ? "/mnt/" + match[1]!.toLowerCase() + "/" + match[2] : absolute;
}

function escapeConcatPath(file: string) {
  return file.replace(/'/g, "'\\''");
}

async function runFfmpeg(listFile: string, target: string) {
  const direct = process.env.FFMPEG_PATH;
  const useWsl = process.platform === "win32" && !direct;
  const ffmpegArgs = ["-y", "-f", "concat", "-safe", "0", "-i", useWsl ? wslPath(listFile) : listFile, "-c", "copy", "-movflags", "+faststart", useWsl ? wslPath(target) : target];
  const command = useWsl ? "wsl.exe" : direct || "ffmpeg";
  const args = useWsl
    ? [...(process.env.H3_WSL_DISTRO ? ["-d", process.env.H3_WSL_DISTRO] : []), "-u", process.env.H3_WSL_USER || "h3", "--", "ffmpeg", ...ffmpegArgs]
    : ffmpegArgs;
  await new Promise<void>((resolveRun, rejectRun) => {
    const child = spawn(command, args, { windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
    let errorText = "";
    child.stderr.on("data", (chunk) => { errorText = (errorText + String(chunk)).slice(-6000); });
    child.once("error", rejectRun);
    child.once("exit", (code) => code === 0 ? resolveRun() : rejectRun(new Error(`FFmpeg 合并失败（退出码 ${code}）：${errorText.slice(-1800)}`)));
  });
}

function publicVideoUrl(projectId: string, file: ComfyFile) {
  const query = new URLSearchParams({ filename: file.filename, subfolder: file.subfolder ?? "", type: file.type ?? "output" });
  return `/api/model/output?${query.toString()}&project=${encodeURIComponent(projectId)}`;
}

function comfyFileFromUrl(value: unknown): ComfyFile | undefined {
  if (typeof value !== "string") return undefined;
  try {
    const url = new URL(value, "http://localhost");
    if (url.pathname !== "/api/model/output") return undefined;
    const filename = url.searchParams.get("filename");
    if (!filename || !/\.(mp4|webm|mov|mkv)$/i.test(filename)) return undefined;
    return { filename, subfolder: url.searchParams.get("subfolder") || "", type: url.searchParams.get("type") || "output" };
  } catch { return undefined; }
}

export async function copySingleShotOutput(client: VideoOutputClient, shot: ProductionShot, target: string) {
  if (!shot.file) throw new Error("镜头 " + shot.number + " 没有可输出的视频文件");
  await mkdir(dirname(target), { recursive: true });
  const response = await client.output(shot.file);
  if (!response.body) throw new Error("无法读取镜头 " + shot.number + " 的视频文件");
  await pipeline(Readable.fromWeb(response.body as never), createWriteStream(target));
}

export function createProductionManager(options: {
  findProject: (id: string) => ProjectRef | null;
  findCanvas: (id: string) => CanvasRef | null;
  touch: (projectId: string, canvasId: string, time: number) => void;
  readReference?: (project: ProjectRef, url: string, name?: string) => Promise<{ content: Uint8Array; name: string }>;
}) {
  const active = new Map<string, Promise<void>>();
  const live = new Map<string, ProductionState>();
  let queue = Promise.resolve();

  function read(project: ProjectRef) {
    return live.get(project.id) ?? safeReadJson<ProductionState>(productionFile(project));
  }

  function syncCanvas(canvas: CanvasRef, state: ProductionState) {
    const document = safeReadJson<CanvasDocument>(canvas.file);
    if (!document?.nodes) return;
    for (const node of document.nodes) {
      const data = node.data ?? {};
      if (node.type === "videoGeneration" && typeof data.shotId === "string") {
        const shot = state.shots.find((item) => item.id === data.shotId);
        if (!shot) continue;
        data.productionManaged = true;
        data.status = shot.status === "pending" ? "idle" : shot.status;
        data.promptId = shot.promptId;
        data.url = shot.url;
        data.message = shot.error || (shot.status === "done" ? "后台生成完成" : shot.status === "running" ? "后台正在生成此镜头…" : "等待前序镜头完成");
      }
      if (node.type === "videoMerge") {
        data.label = state.shots.length === 1 ? "成片输出" : "合并成片";
        data.totalShots = state.shots.length;
        data.status = state.merge.status === "pending" ? "idle" : state.merge.status;
        data.url = state.merge.output;
        data.message = state.merge.error || state.stage;
        data.progress = state.progress;
      }
    }
    writeCanvasDocument(canvas.file, document);
  }

  function save(project: ProjectRef, state: ProductionState) {
    state.updatedAt = Date.now();
    mkdirSync(project.directory, { recursive: true });
    const file = productionFile(project);
    const temporary = file + ".tmp";
    writeFileSync(temporary, JSON.stringify(state, null, 2), "utf8");
    renameSync(temporary, file);
    const canvas = options.findCanvas(state.canvasId);
    if (canvas && existsSync(canvas.file)) syncCanvas(canvas, state);
    options.touch(project.id, state.canvasId, state.updatedAt);
    return state;
  }

  function summary(project: ProjectRef) {
    const state = read(project);
    if (!state) return undefined;
    return {
      status: state.status,
      progress: state.progress,
      stage: state.stage,
      canvasId: state.canvasId,
      currentShot: state.shots.find((shot) => shot.status === "running")?.number,
      completedShots: state.shots.filter((shot) => shot.status === "done").length,
      totalShots: state.shots.length,
      outputUrl: state.merge.output,
      updatedAt: state.updatedAt,
      error: state.error,
    };
  }

  function create(project: ProjectRef, canvas: CanvasRef) {
    const document = safeReadJson<CanvasDocument>(canvas.file);
    const storyboard = document?.meta?.storyboard as { title?: string; ratio?: string; shots?: Array<Record<string, unknown>> } | undefined;
    const canvasShots = (document?.nodes ?? [])
      .filter((node) => node.type === "videoGeneration" && node.data && typeof node.data.shotId === "string")
      .map((node) => node.data!)
      .sort((left, right) => Number(left.shotNumber || 0) - Number(right.shotNumber || 0));
    const sourceShots = canvasShots.length ? canvasShots : storyboard?.shots ?? [];
    if (!sourceShots.length) throw Object.assign(new Error("画布中没有可生成的分镜脚本"), { status: 400 });
    if (sourceShots.some((shot) => shot.promptSyncStatus === "stale")) {
      throw Object.assign(new Error("脚本已更新，请先同步视频节点的提示词，再开始制作"), { status: 400 });
    }
    const shots: ProductionShot[] = sourceShots.map((shot, index) => {
      const params = shot.params && typeof shot.params === "object" ? shot.params as Record<string, unknown> : {};
      const existingFile = shot.status === "done" ? comfyFileFromUrl(shot.url) : undefined;
      const prompt = String(shot.videoPrompt ?? shot.prompt ?? shot.script ?? "").trim();
      const referenceImageUrl = typeof shot.referenceImageUrl === "string" ? shot.referenceImageUrl : undefined;
      const referenceImageName = typeof shot.referenceImageName === "string" ? shot.referenceImageName : undefined;
      const hasContinuity = !!(shot.storyBible || shot.startState || shot.endState || shot.continuityNotes);
      const effectivePrompt = String(shot.effectiveVideoPrompt || "").trim();
      return {
        id: String(shot.shotId || shot.id || `shot-${index + 1}`),
        number: index + 1,
        title: String(shot.label || shot.title || `镜头 ${index + 1}`),
        input: {
          prompt: effectivePrompt || (prompt ? composeVideoPrompt({ prompt, continuity: hasContinuity ? shot as VideoContinuity : undefined }) : ""),
          ratio: String(params.ratio || storyboard?.ratio || "16:9"),
          duration: [5, 10, 15].reduce((best, value) => Math.abs(value - Number(params.duration || shot.duration || 5)) < Math.abs(best - Number(params.duration || shot.duration || 5)) ? value : best, 5),
          fps: 24,
        },
        ...(referenceImageUrl ? { referenceImageUrl, referenceImageName } : {}),
        ...(existingFile ? { status: "done" as const, file: existingFile, url: String(shot.url) } : { status: "pending" as const }),
        ...(shot.status === "running" && typeof shot.promptId === "string" ? { promptId: shot.promptId } : {}),
      };
    });
    if (shots.some((shot) => !shot.input.prompt.trim())) throw Object.assign(new Error("部分分镜缺少视频提示词"), { status: 400 });
    const state: ProductionState = {
      projectId: project.id, canvasId: canvas.id, title: storyboard?.title || project.name,
      status: "queued", progress: Math.round(shots.filter((shot) => shot.status === "done").length / shots.length * 85), stage: `准备生成 ${shots.length} 个镜头`, shots,
      merge: { status: "pending" }, createdAt: Date.now(), updatedAt: Date.now(),
    };
    return save(project, state);
  }

  async function waitForVideo(client: ReturnType<typeof createH3Client>, project: ProjectRef, state: ProductionState, shot: ProductionShot) {
    let job: VideoJobState;
    if (shot.promptId) job = await client.videoStatus(shot.promptId);
    else {
      if (!shot.input.firstFrame && shot.referenceImageUrl) {
        if (!options.readReference) throw new Error("当前服务无法读取镜头参考图");
        const reference = await options.readReference(project, shot.referenceImageUrl, shot.referenceImageName);
        shot.input.firstFrame = await client.uploadImage(reference.content, reference.name);
        save(project, state);
      }
      const submitted = await client.submitVideo(shot.input);
      shot.promptId = submitted.promptId;
      job = { promptId: submitted.promptId, status: "pending" };
    }
    shot.status = "running";
    if (state.status !== "paused") state.status = "generating";
    state.stage = `正在生成镜头 ${shot.number}/${state.shots.length} · ${shot.title}`;
    save(project, state);
    let unknownCount = 0;
    const started = Date.now();
    while (job.status !== "done" && job.status !== "failed") {
      if (Date.now() - started > Number(process.env.H3_TIMEOUT_MS || 1_800_000)) throw new Error("镜头等待超时；重试会继续查询已提交任务");
      if (job.status === "unknown" && ++unknownCount >= 3) throw new Error("暂未找到已提交的 H3 任务；重试将继续查询，避免重复生成");
      await sleep(2_000);
      job = await client.videoStatus(shot.promptId!);
    }
    if (job.status === "failed") shot.promptId = undefined;
    if (job.status === "failed" || !job.file) throw new Error(job.error || `镜头 ${shot.number} 生成失败`);
    shot.file = job.file;
    shot.url = publicVideoUrl(project.id, job.file);
    shot.status = "done";
    shot.error = undefined;
    const completed = state.shots.filter((item) => item.status === "done").length;
    state.progress = Math.round((completed / state.shots.length) * 85);
    state.stage = `已完成 ${completed}/${state.shots.length} 个镜头`;
    save(project, state);
  }

  async function downloadShot(client: ReturnType<typeof createH3Client>, shot: ProductionShot, target: string) {
    if (!shot.file) throw new Error(`镜头 ${shot.number} 没有可合并的视频文件`);
    const response = await client.output(shot.file);
    if (!response.body) throw new Error(`无法读取镜头 ${shot.number} 的视频文件`);
    await pipeline(Readable.fromWeb(response.body as never), createWriteStream(target));
  }

  async function mergeShots(project: ProjectRef, state: ProductionState, client: ReturnType<typeof createH3Client>) {
    await mkdir(join(project.directory, "production"), { recursive: true });
    state.status = "merging";
    state.merge = { status: "running" };
    state.progress = Math.max(86, state.progress);
    state.stage = `正在合并 ${state.shots.length} 个镜头`;
    save(project, state);
    const directory = join(project.directory, "production");
    const shotDirectory = join(directory, "shots");
    await mkdir(shotDirectory, { recursive: true });
    const inputs: string[] = [];
    for (const shot of state.shots) {
      const target = join(shotDirectory, `${String(shot.number).padStart(3, "0")}.mp4`);
      await downloadShot(client, shot, target);
      inputs.push(target);
      state.progress = Math.min(94, 86 + Math.round((shot.number / state.shots.length) * 8));
      state.stage = `正在准备合并素材 ${shot.number}/${state.shots.length}`;
      save(project, state);
    }
    const listFile = join(directory, "concat.txt");
    const useWsl = process.platform === "win32" && !process.env.FFMPEG_PATH;
    await writeFile(listFile, inputs.map((file) => `file '${escapeConcatPath(useWsl ? wslPath(file) : file)}'`).join("\n"), "utf8");
    await runFfmpeg(listFile, finalOutputFile(project));
    state.status = "done";
    state.progress = 100;
    state.stage = "成片制作完成";
    state.merge = { status: "done", output: `/api/projects/${encodeURIComponent(project.id)}/production/output` };
    save(project, state);
  }

  async function finalizeSingleShot(project: ProjectRef, state: ProductionState, client: ReturnType<typeof createH3Client>) {
    const shot = state.shots[0];
    if (!shot) throw new Error("没有可输出的镜头");
    state.merge = { status: "running" };
    state.stage = "镜头已完成，正在输出成片";
    state.progress = 94;
    save(project, state);
    await copySingleShotOutput(client, shot, finalOutputFile(project));
    state.status = "done";
    state.progress = 100;
    state.stage = "成片输出完成";
    state.merge = { status: "done", output: "/api/projects/" + encodeURIComponent(project.id) + "/production/output" };
    save(project, state);
  }

  async function run(project: ProjectRef, state: ProductionState) {
    const client = createH3Client();
    try {
      for (const shot of state.shots) {
        if (state.status === "paused") return;
        if (shot.status === "done") continue;
        try { await waitForVideo(client, project, state, shot); }
        catch (error) { shot.status = "failed"; shot.error = error instanceof Error ? error.message : "镜头生成失败"; throw error; }
      }
      if (state.status === "paused") return;
      if (state.shots.length === 1) await finalizeSingleShot(project, state, client);
      else await mergeShots(project, state, client);
    } catch (error) {
      const message = error instanceof Error ? error.message : "制作任务失败";
      state.status = "failed";
      state.error = message;
      state.stage = message;
      if (state.merge.status === "running") state.merge = { status: "failed", error: message };
      save(project, state);
    }
  }

  function ensure(project: ProjectRef, state: ProductionState) {
    if (state.status === "done" || state.status === "paused") return;
    const running = active.get(project.id);
    if (running) {
      // 失败/恢复请求可能和旧任务的 finally 重叠；等旧任务收尾后再入队。
      void running.then(() => {
        const latest = read(project);
        if (latest?.status === "queued") ensure(project, latest);
      });
      return;
    }
    live.set(project.id, state);
    const promise = queue.then(() => run(project, state)).finally(() => { active.delete(project.id); live.delete(project.id); });
    queue = promise.catch(() => undefined);
    active.set(project.id, promise);
  }

  function start(project: ProjectRef, canvas: CanvasRef) {
    const existing = read(project);
    const state = existing?.status === "done" || existing?.status === "failed" ? create(project, canvas) : existing || create(project, canvas);
    state.status = "queued";
    state.error = undefined;
    save(project, state);
    ensure(project, state);
    return state;
  }

  function pause(project: ProjectRef, paused: boolean) {
    const state = read(project);
    if (!state) throw Object.assign(new Error("项目没有制作任务"), { status: 404 });
    state.status = paused ? "paused" : "queued";
    state.stage = paused ? "制作已暂停；当前镜头完成后停止后续任务" : "正在继续制作";
    save(project, state);
    if (!paused) ensure(project, state);
    return state;
  }

  function retry(project: ProjectRef) {
    const state = read(project);
    if (!state) throw Object.assign(new Error("项目没有制作任务"), { status: 404 });
    for (const shot of state.shots) if (shot.status === "failed") { shot.status = "pending"; shot.error = undefined; }
    if (state.merge.status === "failed") state.merge = { status: "pending" };
    state.progress = Math.round(state.shots.filter((shot) => shot.status === "done").length / state.shots.length * 85);
    state.status = "queued";
    state.error = undefined;
    state.stage = "正在重试制作任务";
    save(project, state);
    ensure(project, state);
    return state;
  }

  return { read, summary, create, start, pause, retry, ensure, syncCanvas, isActive: (id: string) => active.has(id), outputFile: finalOutputFile };
}
