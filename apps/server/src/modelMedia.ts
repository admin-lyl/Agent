import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { createH3Client, type ComfyFile } from "./h3Client";
import { modelError, type ModelStore, type ResolvedModel } from "./modelStore";
import { modelRequest } from "./modelText";

export const mediaJobInputSchema = z.object({
  clientRequestId: z.string().trim().min(8).max(128),
  taskType: z.enum(["image", "video"]),
  modelId: z.string().trim().min(1).max(128).optional(),
  projectId: z.string().trim().min(1).max(128),
  canvasId: z.string().trim().min(1).max(128),
  nodeId: z.string().trim().min(1).max(128),
  prompt: z.string().trim().min(1).max(12_000),
  params: z.record(z.string(), z.unknown()).default({}),
  firstFrame: z.object({ url: z.string().trim().min(1).max(4096), name: z.string().trim().max(255).optional() }).optional(),
});
export type MediaJobInput = z.infer<typeof mediaJobInputSchema>;

type Project = { id: string; directory: string };
type StoredJob = ReturnType<ModelStore["findJob"]> & Record<string, any>;
type MediaOptions = {
  store: ModelStore;
  findProject: (id: string) => Project | null;
  readReference: (projectId: string, reference: { url: string; name?: string }) => Promise<{ content: Buffer; name: string }>;
  writeAsset: (project: Project, canvasId: string, nodeId: string, name: string, content: Buffer) => Promise<string>;
};

const terminal = new Set(["succeeded", "failed", "cancelled", "detached", "submission_unknown"]);
const dimensions: Record<string, [number, number]> = {
  "16:9": [1024, 576], "9:16": [576, 1024], "1:1": [1024, 1024], "4:3": [1024, 768], "3:4": [768, 1024],
};

function fingerprint(input: MediaJobInput, model: ResolvedModel) {
  return createHash("sha256").update(JSON.stringify({ ...input, modelId: model.model.id, route: model.route.id })).digest("hex");
}
export function prepareMediaInput(input: MediaJobInput, model: ResolvedModel): MediaJobInput {
  const params = { ...input.params };
  const config = model.route.params;
  if (input.taskType === "video") {
    const requested = Number(params.duration || config.duration || 5);
    if (!Number.isFinite(requested) || requested <= 0 || requested > 120) throw modelError("PARAMETER_UNSUPPORTED", "视频时长必须在 0 至 120 秒范围内");
    const durations = (Array.isArray(config.durations) ? config.durations.map(Number) : model.route.adapterType === "comfyui-h3-video" ? [5, 10, 15] : []).filter(Number.isFinite).sort((a,b) => a-b);
    const effective = durations.length ? durations.find(value => value >= requested) : requested;
    if (!effective) throw modelError("PARAMETER_UNSUPPORTED", "所选模型不能生成足够长的视频，请缩短时长或更换模型");
    params.targetDuration = requested; params.duration = effective;
    if (model.route.adapterType === "comfyui-h3-video" && params.fps !== undefined && Number(params.fps) !== 24) throw modelError("PARAMETER_UNSUPPORTED", "本地 H3 只支持 24 fps");
    if (model.route.adapterType === "siliconflow-video" && input.firstFrame) throw modelError("INPUT_TRANSPORT_UNAVAILABLE", "SiliconFlow 首帧需要公网可访问地址；当前项目素材未配置公网托管，请清除首帧或选择本地模型", 409);
  }
  if (Array.isArray(config.ratios) && !config.ratios.includes(params.ratio || "16:9")) throw modelError("PARAMETER_UNSUPPORTED", "所选模型不支持当前画面比例");
  return { ...input, params };
}
function projectAssetUrl(projectId: string, path: string) {
  return `/api/projects/${encodeURIComponent(projectId)}/assets?path=${encodeURIComponent(path)}`;
}
function imageWorkflow(input: MediaJobInput, model: ResolvedModel) {
  const params = model.route.params;
  const [width, height] = dimensions[String(input.params.ratio || params.ratio || "1:1")] || dimensions["1:1"]!;
  const checkpoint = String(params.checkpoint || model.model.modelKey);
  const seed = Number.isInteger(input.params.seed) ? Number(input.params.seed) : Math.floor(Math.random() * 0xffffffff);
  const node = (class_type: string, inputs: Record<string, unknown>) => ({ class_type, inputs });
  return {
    "1": node("CheckpointLoaderSimple", { ckpt_name: checkpoint }),
    "2": node("CLIPTextEncode", { text: input.prompt, clip: ["1", 1] }),
    "3": node("CLIPTextEncode", { text: String(input.params.negativePrompt || params.negativePrompt || ""), clip: ["1", 1] }),
    "4": node("EmptyLatentImage", { width: Number(input.params.width || width), height: Number(input.params.height || height), batch_size: Math.min(4, Math.max(1, Number(input.params.count || 1))) }),
    "5": node("KSampler", { model: ["1", 0], positive: ["2", 0], negative: ["3", 0], latent_image: ["4", 0], seed, steps: Number(input.params.steps || params.steps || 24), cfg: Number(input.params.cfg || params.cfg || 7), sampler_name: String(params.sampler || "euler"), scheduler: String(params.scheduler || "normal"), denoise: 1 }),
    "6": node("VAEDecode", { samples: ["5", 0], vae: ["1", 2] }),
    "7": node("SaveImage", { images: ["6", 0], filename_prefix: `H3-Video/image-${Date.now()}` }),
  };
}
function findFiles(value: unknown, extensions: RegExp): ComfyFile[] {
  if (!value || typeof value !== "object") return [];
  const record = value as Record<string, unknown>;
  const own: ComfyFile[] = typeof record.filename === "string" && extensions.test(record.filename)
    ? [{ filename: record.filename, subfolder: typeof record.subfolder === "string" ? record.subfolder : "", type: typeof record.type === "string" ? record.type : "output" }]
    : [];
  return [...own, ...Object.values(record).flatMap(child => Array.isArray(child) ? child.flatMap(item => findFiles(item, extensions)) : findFiles(child, extensions))];
}
function publicJob(job: StoredJob) {
  if (!job) throw modelError("JOB_NOT_FOUND", "任务不存在", 404);
  return {
    jobId: job.id, clientRequestId: job.clientRequestId, taskType: job.taskType, modelId: job.modelId,
    status: job.status, remoteJobId: job.remoteJobId, assets: job.assets || [], effectiveParams: job.effectiveParams, errorCode: job.errorCode, error: job.error,
    createdAt: job.createdAt, updatedAt: job.updatedAt,
  };
}
function safeRemoteUrl(value: string) {
  const url = new URL(value);
  const host = url.hostname.toLowerCase();
  if (url.protocol !== "https:" || host === "localhost" || host === "::1" || /^127\./.test(host) || /^10\./.test(host)
    || /^192\.168\./.test(host) || /^169\.254\./.test(host) || /^172\.(1[6-9]|2\d|3[01])\./.test(host)) {
    throw modelError("UNSAFE_OUTPUT_URL", "供应商返回了不允许下载的结果地址", 502);
  }
  return url;
}

export function createModelMedia(options: MediaOptions) {
  const active = new Map<string, Promise<unknown>>();
  const submitting = new Set<string>();
  // A restarted process cannot know whether an interrupted POST reached its provider.
  for (const row of options.store.db.query("SELECT id FROM model_jobs WHERE status='submitting'").all() as { id: string }[]) {
    options.store.updateJob(row.id, "submission_unknown", { errorCode: "SUBMISSION_UNKNOWN", error: "应用在提交期间退出，结果尚未确认；请先核对远端任务或停止跟踪" });
  }
  let pendingOperations = 0;
  async function track<T>(work: () => Promise<T>) {
    pendingOperations++;
    try { return await work(); }
    finally { pendingOperations--; }
  }
  const readJob = (id: string) => options.store.findJob(id) as StoredJob;
  const update = (id: string, status: string, data: Record<string, unknown> = {}) => {
    const current = readJob(id);
    // A late polling/materialization result must not restart a detached task.
    if (current && ["cancelled", "detached"].includes(current.status)) return current;
    if (current?.status === "failed" && current.errorCode === "LOCAL_SERVICE_STOPPED") return current;
    return options.store.updateJob(id, status, data) as StoredJob;
  };
  const resolveForJob = (job: StoredJob) => {
    const model = options.store.resolve(job.modelId, job.taskType, job.projectId, true);
    const snapshot = job.routeSnapshot;
    if (snapshot) {
      model.baseUrl = snapshot.baseUrl;
      model.model = { ...model.model, modelKey: snapshot.modelKey };
      model.route = { ...model.route, id: snapshot.routeId || model.route.id, adapterType: snapshot.adapterType, params: snapshot.params };
    }
    return model;
  };

  async function persistBytes(job: StoredJob, bytes: Buffer, contentType = "application/octet-stream", index = 0) {
    if (bytes.byteLength > 100 * 1024 * 1024) throw modelError("OUTPUT_TOO_LARGE", "生成结果超过 100MB，无法保存", 502);
    const project = options.findProject(job.projectId);
    if (!project) throw modelError("PROJECT_NOT_FOUND", "任务所属项目不存在", 404);
    const extension = contentType.includes("png") ? ".png" : contentType.includes("jpeg") ? ".jpg" : contentType.includes("webp") ? ".webp" : contentType.includes("mp4") ? ".mp4" : job.taskType === "video" ? ".mp4" : ".png";
    const path = await options.writeAsset(project, job.canvasId, job.nodeId, `generated-${index}${extension}`, bytes);
    return { assetId: randomUUID(), kind: job.taskType, url: projectAssetUrl(project.id, path), mimeType: contentType, size: bytes.byteLength };
  }
  async function responseBytes(response: Response) {
    const length = Number(response.headers.get("content-length") || 0);
    if (!response.ok || !response.body) throw modelError("OUTPUT_DOWNLOAD_FAILED", `读取生成结果失败：HTTP ${response.status}`, 502);
    if (length > 100 * 1024 * 1024) throw modelError("OUTPUT_TOO_LARGE", "生成结果超过 100MB，无法保存", 502);
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.byteLength > 100 * 1024 * 1024) throw modelError("OUTPUT_TOO_LARGE", "生成结果超过 100MB，无法保存", 502);
    return { bytes, contentType: response.headers.get("content-type")?.split(";")[0] || "application/octet-stream" };
  }
  function imageContentType(contentType: string, bytes: Buffer) {
    if (contentType.startsWith("image/")) return contentType;
    if (contentType && !/octet-stream|binary/i.test(contentType)) return undefined;
    if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return "image/png";
    if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
    if (bytes.length >= 12 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP") return "image/webp";
    if (bytes.length >= 6 && (bytes.toString("ascii", 0, 6) === "GIF87a" || bytes.toString("ascii", 0, 6) === "GIF89a")) return "image/gif";
    return undefined;
  }
  async function materializeComfy(job: StoredJob, model: ResolvedModel, files: ComfyFile[]) {
    const assets = [];
    for (let index = 0; index < files.length; index++) {
      const file = files[index]!;
      const url = new URL("view", model.baseUrl + "/");
      url.searchParams.set("filename", file.filename); url.searchParams.set("subfolder", file.subfolder || ""); url.searchParams.set("type", file.type || "output");
      const response = await fetch(url, { headers: model.headers, redirect: "error", signal: AbortSignal.timeout(model.provider.timeoutMs) });
      const result = await responseBytes(response);
      assets.push(await persistBytes(job, result.bytes, result.contentType, index));
    }
    return assets;
  }
  // 部分对象存储/CDN 会用 application/octet-stream 返回 mp4，这里用 ISO BMFF 的 ftyp box 兜底判断，
  // 避免把真实视频当成"供应商结果不是视频"丢掉。
  function looksLikeVideo(contentType: string, bytes: Buffer) {
    if (contentType.startsWith("video/")) return true;
    if (contentType && !/octet-stream|binary/i.test(contentType)) return false;
    return bytes.length > 12 && bytes.subarray(4, 8).toString("latin1") === "ftyp";
  }

  async function materializeImageResult(job: StoredJob, result: Record<string, any>) {
    const rows = Array.isArray(result.data) ? result.data : Array.isArray(result.images) ? result.images : [];
    if (!rows.length) throw modelError("OUTPUT_MISSING", "图片服务未返回生成结果", 502);
    const assets = [];
    for (let index = 0; index < rows.length; index++) {
      const row = rows[index] || {};
      if (typeof row.b64_json === "string") assets.push(await persistBytes(job, Buffer.from(row.b64_json, "base64"), "image/png", index));
      else if (typeof row.url === "string") {
        const response = await fetch(safeRemoteUrl(row.url), { redirect: "error", signal: AbortSignal.timeout(120_000) });
        const output = await responseBytes(response);
        const contentType = imageContentType(output.contentType, output.bytes);
        if (!contentType) throw modelError("OUTPUT_TYPE_INVALID", `供应商结果不是可识别的图片（content-type：${output.contentType || "无"}）`, 502);
        assets.push(await persistBytes(job, output.bytes, contentType, index));
      }
    }
    if (!assets.length) throw modelError("OUTPUT_MISSING", "图片服务未返回可保存的图片", 502);
    return assets;
  }

  async function submit(inputValue: unknown) {
    const input = mediaJobInputSchema.parse(inputValue);
    const project = options.findProject(input.projectId);
    if (!project) throw modelError("PROJECT_NOT_FOUND", "项目不存在", 404);
    const prior = options.store.db.query("SELECT id FROM model_jobs WHERE clientRequestId=?").get(input.clientRequestId) as { id: string } | null;
    if (prior) {
      const existing = readJob(prior.id);
      const priorModel = resolveForJob(existing);
      if (existing.requestFingerprint !== fingerprint(input, priorModel)) throw modelError("IDEMPOTENCY_CONFLICT", "同一请求标识不能提交不同的生成参数", 409);
      return publicJob(existing);
    }
    const model = options.store.resolve(input.modelId, input.taskType, input.projectId);
    const effectiveInput = prepareMediaInput(input, model);
    const occupied = options.store.db.query("SELECT id,data FROM model_jobs WHERE nodeId=? AND status NOT IN ('succeeded','failed','cancelled','detached')").all(input.nodeId) as { id: string; data: string }[];
    if (occupied.some(row => { const data = JSON.parse(row.data); return data.projectId === input.projectId && data.canvasId === input.canvasId; })) throw modelError("NODE_BUSY", "此节点已有未完成任务，请先查询或停止跟踪原任务", 409);
    const requestFingerprint = fingerprint(input, model);
    let job = options.store.createJob({ clientRequestId: input.clientRequestId, providerId: model.provider.id, modelId: model.model.id, nodeId: input.nodeId,
      data: { taskType: input.taskType, projectId: input.projectId, canvasId: input.canvasId, nodeId: input.nodeId, inputSnapshot: input, effectiveParams: effectiveInput.params, requestFingerprint,
        routeSnapshot: { routeId: model.route.id, adapterType: model.route.adapterType, modelKey: model.model.modelKey, baseUrl: model.baseUrl, params: model.route.params } } }) as StoredJob;
    if (job.reused) return publicJob(readJob(job.id));
    submitting.add(job.id);
    try {
      if (model.route.adapterType === "comfyui-h3-video") {
        const client = createH3Client({ baseUrl: model.baseUrl });
        let firstFrame: ComfyFile | undefined;
        if (input.firstFrame) {
          const source = await options.readReference(project.id, input.firstFrame);
          firstFrame = await client.uploadImage(source.content, source.name);
        }
        const submitted = await client.submitVideo({ prompt: input.prompt, ratio: String(input.params.ratio || "16:9"), duration: Number(effectiveInput.params.duration || 5), fps: 24, seed: Number(input.params.seed), firstFrame });
        job = update(job.id, "running", { remoteJobId: submitted.promptId });
      } else if (model.route.adapterType === "comfyui-checkpoint-image") {
        const result = await modelRequest(model, "prompt", { prompt: imageWorkflow(input, model), client_id: randomUUID() });
        if (typeof result.prompt_id !== "string") throw modelError("SUBMISSION_INVALID", "ComfyUI 未返回任务 ID", 502);
        job = update(job.id, "running", { remoteJobId: result.prompt_id });
      } else if (model.route.adapterType === "openai-images" || model.route.adapterType === "siliconflow-image") {
        const [width, height] = dimensions[String(input.params.ratio || "1:1")] || dimensions["1:1"]!;
        const result = await modelRequest(model, "images/generations", model.route.adapterType === "siliconflow-image"
          ? { model: model.model.modelKey, prompt: input.prompt, image_size: String(input.params.size || `${width}x${height}`), num_inference_steps: Number(input.params.steps || model.route.params.steps || 20), guidance_scale: Number(input.params.guidanceScale || model.route.params.guidanceScale || 7.5), ...(input.params.seed !== undefined ? { seed: Number(input.params.seed) } : {}) }
          : { model: model.model.modelKey, prompt: input.prompt, n: Math.min(4, Math.max(1, Number(input.params.count || 1))), size: String(input.params.size || `${width}x${height}`), response_format: "b64_json" });
        job = update(job.id, "materializing", { remoteImageResult: result });
        const assets = await materializeImageResult(job, result);
        job = update(job.id, "succeeded", { assets });
      } else if (model.route.adapterType === "siliconflow-video") {
        if (input.firstFrame) throw modelError("INPUT_TRANSPORT_UNAVAILABLE", "SiliconFlow 首帧需要公网可访问地址；当前项目素材未配置公网托管，请清除首帧或选择本地模型", 409);
        const result = await modelRequest(model, "video/submit", { model: model.model.modelKey, prompt: input.prompt, duration: Number(effectiveInput.params.duration || model.route.params.duration || 5), resolution: String(input.params.resolution || model.route.params.resolution || "768p"), ratio: String(input.params.ratio || model.route.params.ratio || "16:9"), ...(input.params.seed !== undefined ? { seed: Number(input.params.seed) } : {}) });
        if (typeof result.requestId !== "string") throw modelError("SUBMISSION_INVALID", "SiliconFlow 未返回 requestId", 502);
        job = update(job.id, "running", { remoteJobId: result.requestId });
      } else throw modelError("ADAPTER_NOT_IMPLEMENTED", "所选媒体适配器尚未实现", 409);
      return publicJob(job);
    } catch (error) {
      const uncertain = (error as { submissionUncertain?: boolean }).submissionUncertain === true;
      if (job.status === "materializing") return publicJob(update(job.id, "output_pending", { errorCode: (error as any)?.errorCode || "OUTPUT_SAVE_FAILED", error: error instanceof Error ? error.message : String(error) }));
      const failed = update(job.id, uncertain ? "submission_unknown" : "failed", { errorCode: (error as any)?.errorCode || "MEDIA_SUBMIT_FAILED", error: error instanceof Error ? error.message : String(error) });
      // Return the persisted ID so callers can inspect or explicitly detach an uncertain job.
      if (uncertain) return publicJob(failed);
      throw error;
    } finally {
      submitting.delete(job.id);
    }
  }

  async function refresh(id: string) {
    let job = readJob(id);
    if (!job) throw modelError("JOB_NOT_FOUND", "任务不存在", 404);
    if (terminal.has(job.status)) return publicJob(job);
    if (active.has(id)) { await active.get(id); return publicJob(readJob(id)); }
    const task = (async () => {
      const model = resolveForJob(job);
      try {
        if (job.remoteImageResult) {
          const assets = await materializeImageResult(job, job.remoteImageResult);
          job = update(id, "succeeded", { assets, remoteImageResult: undefined, error: undefined, errorCode: undefined });
          return;
        }
        if (job.remoteFiles?.length) {
          const assets = await materializeComfy(job, model, job.remoteFiles);
          job = update(id, "succeeded", { assets });
          return;
        }
        if (model.route.adapterType === "comfyui-h3-video") {
          const state = await createH3Client({ baseUrl: model.baseUrl }).videoStatus(job.remoteJobId);
          if (state.status === "failed") job = update(id, "failed", { errorCode: "PROVIDER_FAILED", error: state.error || "视频生成失败" });
          else if (state.status === "done" && state.file) {
            job = update(id, "materializing", { remoteFiles: [state.file] });
            const assets = await materializeComfy(job, model, [state.file]);
            job = update(id, "succeeded", { assets });
          } else job = update(id, state.status === "checking" || state.status === "unknown" ? "checking" : "running", { error: state.error });
        } else if (model.route.adapterType === "comfyui-checkpoint-image") {
          const history = await modelRequest(model, `history/${encodeURIComponent(job.remoteJobId)}`);
          const remote = history[job.remoteJobId] as Record<string, unknown> | undefined;
          const remoteStatus = remote?.status as { status_str?: string; completed?: boolean; messages?: unknown[] } | undefined;
          if (remoteStatus?.status_str === "error") job = update(id, "failed", { errorCode: "PROVIDER_FAILED", error: "ComfyUI 图片生成失败，请查看服务日志" });
          else if (remoteStatus?.completed) {
            const files = findFiles((remote?.outputs as Record<string, unknown>)?.["7"], /\.(png|jpe?g|webp)$/i);
            if (!files.length) throw modelError("OUTPUT_MISSING", "ComfyUI 未返回 SaveImage 输出", 502);
            job = update(id, "materializing", { remoteFiles: files });
            const assets = await materializeComfy(job, model, files);
            job = update(id, "succeeded", { assets });
          } else job = update(id, "running");
        } else if (model.route.adapterType === "siliconflow-video") {
          const result = await modelRequest(model, "video/status", { requestId: job.remoteJobId });
          const status = String(result.status || "").toLowerCase();
          if (["failed", "failure", "error"].includes(status)) job = update(id, "failed", { errorCode: "PROVIDER_FAILED", error: String(result.reason || "SiliconFlow 视频生成失败") });
          else if (["succeed", "succeeded", "success"].includes(status)) {
            const urls = Array.isArray(result.results?.videos) ? result.results.videos : Array.isArray(result.videos) ? result.videos : [];
            if (!urls.length || typeof urls[0]?.url !== "string") throw modelError("OUTPUT_MISSING", "SiliconFlow 未返回视频结果", 502);
            job = update(id, "materializing");
            const videoUrl = urls[0].url as string;
            const response = await fetch(safeRemoteUrl(videoUrl), { redirect: "error", signal: AbortSignal.timeout(120_000) });
            const output = await responseBytes(response);
            if (!looksLikeVideo(output.contentType, output.bytes)) throw modelError("OUTPUT_TYPE_INVALID", `供应商结果不是视频（HTTP ${response.status}，content-type：${output.contentType || "无"}，URL：${videoUrl.slice(0, 140)}）`, 502);
            const asset = await persistBytes(job, output.bytes, output.contentType.startsWith("video/") ? output.contentType : "video/mp4");
            job = update(id, "succeeded", { assets: [asset] });
          } else job = update(id, "running", { error: result.reason ? String(result.reason) : undefined });
        }
      } catch (error) {
        job = update(id, job.status === "materializing" || job.remoteFiles?.length ? "output_pending" : "checking", { errorCode: (error as any)?.errorCode || "STATUS_CHECK_FAILED", error: error instanceof Error ? error.message : String(error) });
      }
    })().finally(() => active.delete(id));
    active.set(id, task);
    await task;
    return publicJob(readJob(id));
  }

  async function cancel(id: string) {
    if (active.has(id)) await active.get(id);
    const job = readJob(id);
    if (!job) throw modelError("JOB_NOT_FOUND", "任务不存在", 404);
    if (terminal.has(job.status) && job.status !== "submission_unknown") return publicJob(job);
    if (job.status === "submitting" && submitting.has(id)) throw modelError("SUBMISSION_IN_PROGRESS", "任务正在提交，请等待提交结果后再停止跟踪", 409);
    if (job.status === "submission_unknown" || job.status === "submitting") return publicJob(update(id, "detached", { error: "提交结果尚未确认，已停止跟踪；远端任务可能仍会执行或计费" }));
    const model = resolveForJob(job);
    if (model.route.adapterType === "comfyui-h3-video" && job.remoteJobId) {
      const result = await createH3Client({ baseUrl: model.baseUrl }).cancelVideo(job.remoteJobId);
      if (result.cancelled) return publicJob(update(id, "cancelled"));
    }
    return publicJob(update(id, "detached", { error: "供应商不支持可靠取消，应用已停止跟踪；远端任务可能仍会执行或计费" }));
  }
  return {
    submit: (input: unknown) => track(() => submit(input)),
    refresh: (id: string) => track(() => refresh(id)),
    cancel: (id: string) => track(() => cancel(id)),
    hasPendingWork: () => pendingOperations > 0,
    get: (id: string) => publicJob(readJob(id)),
  };
}
