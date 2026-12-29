import {createHash} from "node:crypto";
import {extname} from "node:path";
import {h3ResolutionDimensions, h3WorkflowDimensions} from '@h3-video/shared/resolutionProfiles';

export type ComfyFile = { filename: string; subfolder?: string; type?: string };
export type GenerateVideoInput = {
    prompt: string;
    ratio?: string;
    resolution?: string;
    duration?: number;
    fps?: number;
    seed?: number;
    firstFrame?: ComfyFile;
    lastFrame?: ComfyFile
};
export type VideoJobState = {
    promptId: string;
    status: "pending" | "running" | "done" | "failed" | "unknown" | "checking";
    file?: ComfyFile;
    error?: string;
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function dimensionsOf(ratio = "16:9", resolution = "model-default") {
    const dimensions = resolution === 'model-default' ? h3WorkflowDimensions(ratio) : h3ResolutionDimensions(resolution, ratio);
    if (!dimensions) throw Object.assign(new Error(`本地 H3 不支持 ${resolution} 与 ${ratio} 的分辨率组合`), {status: 400});
    return [dimensions.width, dimensions.height] as const;
}

function findOutputFile(value: unknown): ComfyFile | null {
    if (!value || typeof value !== "object") return null;
    const record = value as Record<string, unknown>;
    if (typeof record.filename === "string" && /\.(mp4|webm|mov|mkv)$/i.test(record.filename)) {
        return {
            filename: record.filename,
            subfolder: typeof record.subfolder === "string" ? record.subfolder : "",
            type: typeof record.type === "string" ? record.type : "output"
        };
    }
    for (const child of Object.values(record)) {
        if (Array.isArray(child)) {
            for (const item of child) {
                const found = findOutputFile(item);
                if (found) return found;
            }
        } else {
            const found = findOutputFile(child);
            if (found) return found;
        }
    }
    return null;
}

function workflow(input: GenerateVideoInput) {
    const [width, height] = dimensionsOf(input.ratio, input.resolution);
    // MiniMax H3 的时序、音频同步和 17k+5 帧网格均按 24 fps 定义。
    const fps = 24;
    const duration = Math.min(15, Math.max(1, Number(input.duration ?? 5)));
    const desiredFrames = Math.max(124, Math.round(duration * 24));
    const numFrames = Math.ceil((desiredFrames - 5) / 17) * 17 + 5;
    const seed = Number.isInteger(input.seed) ? input.seed! : Math.floor(Math.random() * 0xffffffff);
    const node = (classType: string, inputs: Record<string, unknown>) => ({class_type: classType, inputs});
    const imageToVideoInputs: Record<string, unknown> = {
        clip: ["2", 0],
        vae: ["3", 0],
        prompt: input.prompt,
        width,
        height,
        length: numFrames
    };
    const graph: Record<string, { class_type: string; inputs: Record<string, unknown> }> = {
        "1": node("UNETLoader", {unet_name: "minimax_h3_fl2va_dit_16g.safetensors", weight_dtype: "default"}),
        "2": node("CLIPLoader", {clip_name: "qwen3vl_text_encoder.safetensors", type: "minimax", device: "default"}),
        "3": node("VAELoader", {vae_name: "minimax_h3_video_vae_fp16.safetensors"}),
        "4": node("VAELoader", {vae_name: "minimax_h3_audio_vae_fp32.safetensors"}),
        "5": node("MiniMaxH3MemoryEfficientSolAttentionPatch", {
            model: ["1", 0],
            enabled: true,
            tau: 1,
            min_tokens: 4096,
            strict: false,
            thresh_type: "diag",
            int8_qk: false,
            int8_pv: false,
            sink_conditioning: "exact_kv",
            dense_blocks: ""
        }),
        "6": node("MiniMaxH3FusedModulation", {model: ["5", 0], enabled: true}),
        "7": node("MiniMaxH3ChunkFeedForward", {model: ["6", 0], enabled: true, chunks: 4, min_tokens: 8192}),
        "8": node("EasyCache", {
            model: ["7", 0],
            reuse_threshold: 0.1,
            start_percent: 0.15,
            end_percent: 0.85,
            verbose: false
        }),
        "9": node("MiniMaxH3ImageToVideo", imageToVideoInputs),
        "10": node("RandomNoise", {noise_seed: seed}),
        "11": node("BasicGuider", {model: ["8", 0], conditioning: ["9", 0]}),
        "12": node("KSamplerSelect", {sampler_name: "res_multistep"}),
        "13": node("BasicScheduler", {model: ["8", 0], scheduler: "simple", steps: 20, denoise: 1}),
        "14": node("SamplerCustomAdvanced", {
            noise: ["10", 0],
            guider: ["11", 0],
            sampler: ["12", 0],
            sigmas: ["13", 0],
            latent_image: ["9", 1]
        }),
        "15": node("VAEDecode", {samples: ["14", 0], vae: ["3", 0]}),
        "16": node("VAEDecodeAudio", {samples: ["14", 0], vae: ["4", 0]}),
        "17": node("CreateVideo", {images: ["15", 0], fps, audio: ["16", 0], bit_depth: "auto", color_space: "sRGB"}),
        "18": node("SaveVideo", {
            video: ["17", 0],
            filename_prefix: `H3-Video/minimax-h3-${Date.now()}`,
            format: "auto",
            codec: "auto"
        }),
    };
    if (input.firstFrame) {
        const image = [input.firstFrame.subfolder, input.firstFrame.filename].filter(Boolean).join("/");
        graph["19"] = node("LoadImage", {image});
        imageToVideoInputs.first_frame = ["19", 0];
    }
    if (input.lastFrame) {
        graph["20"] = node("LoadImage", {image: [input.lastFrame.subfolder, input.lastFrame.filename].filter(Boolean).join("/")});
        imageToVideoInputs.last_frame = ["20", 0];
    }
    return graph;
}

function executionError(job: Record<string, unknown>) {
    const status = job.status as {
        messages?: [string, { exception_message?: string; node_type?: string }][]
    } | undefined;
    const failure = status?.messages?.find(([event]) => event === "execution_error")?.[1];
    return `H3 生成失败：${failure?.node_type ?? "ComfyUI"}：${failure?.exception_message?.slice(0, 1200) ?? "任务执行失败，请检查 ComfyUI 日志"}`;
}

function completedState(promptId: string, job: Record<string, unknown>): VideoJobState {
    const status = job.status as { status_str?: string; completed?: boolean } | undefined;
    if (status?.status_str === "error") return {promptId, status: "failed", error: executionError(job)};
    if (status?.completed && status.status_str === "success") {
        const outputs = job.outputs as Record<string, unknown> | undefined;
        const file = findOutputFile(outputs?.["18"]);
        return file
            ? {promptId, status: "done", file}
            : {promptId, status: "failed", error: "H3 任务已结束，但 SaveVideo 未返回视频文件"};
    }
    return {promptId, status: "unknown"};
}

function containsPromptId(value: unknown, promptId: string): boolean {
    if (value === promptId) return true;
    if (Array.isArray(value)) return value.some((child) => containsPromptId(child, promptId));
    if (value && typeof value === "object") return Object.values(value).some((child) => containsPromptId(child, promptId));
    return false;
}

function isTransientStatusError(error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return /database is locked|SQLITE_BUSY|time(?:d\s+out|out)|abort(?:ed)?|fetch failed|ECONNRESET|ECONNREFUSED|EAI_AGAIN|HTTP 5\d\d/i.test(message);
}

export function createH3Client(options: { baseUrl?: string } = {}) {
    const baseUrl = (options.baseUrl ?? process.env.H3_BASE_URL ?? "http://127.0.0.1:8188").replace(/\/+$/, "");
    const timeout = Number(process.env.H3_TIMEOUT_MS ?? 1_800_000);
    const clientId = crypto.randomUUID();

    async function json(path: string, init?: RequestInit, requestTimeout = 15_000) {
        const deadline = AbortSignal.timeout(requestTimeout);
        const response = await fetch(new URL(path, `${baseUrl}/`), {
            ...init,
            signal: init?.signal ? AbortSignal.any([init.signal, deadline]) : deadline
        });
        if (!response.ok) {
            const detail = await response.text().catch(() => "");
            throw Object.assign(new Error(`本地 H3 服务请求失败：HTTP ${response.status}${detail ? ` - ${detail.slice(0, 500)}` : ""}`), {status: response.status});
        }
        return response.json() as Promise<Record<string, unknown>>;
    }

    async function health(signal?: AbortSignal) {
        const common = {configured: true, provider: "comfyui", baseUrl, model: "MiniMax H3 (local)"};
        let reachable = false;
        try {
            const stats = await json("system_stats", {signal});
            reachable = true;
            const nodes = await json("object_info", {signal});
            const system = stats.system as Record<string, unknown> | undefined;
            const graph = workflow({prompt: "health check"});
            const missingNodes = [...new Set(Object.values(graph).map((node) => node.class_type))].filter((name) => !nodes[name]);
            const missingModels: string[] = [];
            for (const [loader, input, filename] of [
                ["UNETLoader", "unet_name", "minimax_h3_fl2va_dit_16g.safetensors"],
                ["CLIPLoader", "clip_name", "qwen3vl_text_encoder.safetensors"],
                ["VAELoader", "vae_name", "minimax_h3_video_vae_fp16.safetensors"],
                ["VAELoader", "vae_name", "minimax_h3_audio_vae_fp32.safetensors"],
            ]) {
                const info = nodes[loader!] as { input?: { required?: Record<string, unknown[]> } } | undefined;
                const names = info?.input?.required?.[input!]?.[0];
                if (!Array.isArray(names) || !names.includes(filename)) missingModels.push(filename!);
            }
            const ramTotal = Number(system?.ram_total ?? 0);
            // The supplied 28 GB WSL + 32 GB swap profile reports about 27.4 GiB.
            // Keep 32 GB as the recommendation; this floor is not a generation guarantee.
            const minimumRam = Number(process.env.H3_MIN_RAM_BYTES ?? 27_000_000_000);
            const resourceWarning = ramTotal > 0 && ramTotal < minimumRam
                ? `ComfyUI 可用系统内存总量仅 ${(ramTotal / 1024 ** 3).toFixed(1)} GiB；当前 H3 HiFi 配置建议 32 GB 系统内存，启动任务至少需要约 ${(minimumRam / 1024 ** 3).toFixed(1)} GiB WSL 内存。已暂停提交任务。`
                : undefined;
            const error = missingNodes.length ? `缺少 ComfyUI 节点：${missingNodes.join(", ")}`
                : inputMissingFirstFrame(nodes) ? "当前 MiniMax H3 节点不支持 first_frame，请更新 H3 ComfyUI 节点"
                    : missingModels.length ? `缺少 H3 模型：${missingModels.join(", ")}` : resourceWarning;
            const imageInputs = (nodes.MiniMaxH3ImageToVideo as {
                input?: { optional?: Record<string, unknown> }
            } | undefined)?.input?.optional;
            return {
                ...common,
                reachable,
                h3Available: missingNodes.length === 0,
                ready: !error,
                supportsLastFrame: !!imageInputs?.last_frame && !!nodes.LoadImage,
                comfyuiVersion: system?.comfyui_version,
                ramTotal,
                missingNodes,
                missingModels,
                resourceWarning,
                error
            };
        } catch (error) {
            if (signal?.aborted) throw signal.reason ?? error;
            return {
                ...common,
                reachable,
                h3Available: false,
                ready: false,
                supportsLastFrame: false,
                error: error instanceof Error ? error.message : "无法连接本地 H3 服务"
            };
        }
    }

    async function uploadImage(content: Uint8Array, originalName = "reference.png", signal?: AbortSignal): Promise<ComfyFile> {
        if (!content.byteLength) throw new Error("参考图内容为空");
        const extension = /^\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(extname(originalName)) ? extname(originalName).toLowerCase() : ".png";
        const digest = createHash("sha256").update(content).digest("hex").slice(0, 24);
        const filename = `h3-reference-${digest}${extension}`;
        const form = new FormData();
        form.append("image", new Blob([new Uint8Array(content)]), filename);
        form.append("type", "input");
        form.append("overwrite", "true");
        const deadline = AbortSignal.timeout(120_000);
        const response = await fetch(new URL("upload/image", `${baseUrl}/`), {
            method: "POST",
            body: form,
            signal: signal ? AbortSignal.any([signal, deadline]) : deadline
        });
        const result = await response.json().catch(() => undefined) as {
            name?: string;
            filename?: string;
            subfolder?: string;
            type?: string
        } | undefined;
        const uploadedName = result?.name || result?.filename;
        if (!response.ok || !uploadedName) throw new Error(`参考图上传到 ComfyUI 失败：HTTP ${response.status}`);
        return {filename: uploadedName, subfolder: result?.subfolder ?? "", type: result?.type ?? "input"};
    }

    async function submitVideo(input: GenerateVideoInput, signal?: AbortSignal, requestedPromptId?: string, beforeDispatch?: () => void) {
        const state = await health(signal);
        if (!state.ready) throw Object.assign(new Error(state.error || "本地 H3 尚未就绪"), {status: 503});
        if (input.lastFrame && !input.firstFrame) throw Object.assign(new Error('请先指定首帧，再添加尾帧'), {status: 400});
        if (input.lastFrame && !state.supportsLastFrame) throw Object.assign(new Error('当前本地 H3 节点尚不支持尾帧，请更新节点后再使用首尾帧生成'), {status: 400});
        signal?.throwIfAborted();
        beforeDispatch?.();
        const submitted = await json("prompt", {
            method: "POST",
            headers: {"Content-Type": "application/json"},
            body: JSON.stringify({
                prompt: workflow(input),
                client_id: clientId, ...(requestedPromptId ? {prompt_id: requestedPromptId} : {})
            }),
            signal,
        }).catch((error) => {
            // A lost HTTP response does not prove the GPU job was never accepted.
            throw Object.assign(error, {submissionUncertain: !error.status || error.status >= 500});
        });
        const promptId = typeof submitted.prompt_id === "string" ? submitted.prompt_id : "";
        if (!promptId) throw new Error(`ComfyUI 未返回任务 ID：${JSON.stringify(submitted).slice(0, 500)}`);
        return {promptId};
    }

    async function cancelVideo(promptId: string, signal?: AbortSignal) {
        const result = await json(`api/jobs/${encodeURIComponent(promptId)}/cancel`, {method: "POST", signal}, 30_000);
        return {cancelled: result.cancelled === true};
    }

    async function videoStatus(promptId: string, signal?: AbortSignal): Promise<VideoJobState> {
        let historyError: unknown;
        try {
            const history = await json(`history/${encodeURIComponent(promptId)}`, {signal}, 30_000);
            const job = history[promptId] as Record<string, unknown> | undefined;
            if (job) return completedState(promptId, job);
        } catch (error) {
            if (signal?.aborted) throw signal.reason ?? error;
            if (!isTransientStatusError(error)) throw error;
            historyError = error;
        }

        let queue: Record<string, unknown>;
        try {
            queue = await json("queue", {signal}, 30_000);
        } catch (error) {
            if (signal?.aborted) throw signal.reason ?? error;
            if (!isTransientStatusError(error)) throw error;
            const detail = error instanceof Error ? error.message : String(error);
            return {promptId, status: "checking", error: `暂时无法确认 H3 任务状态，正在重试：${detail}`};
        }
        if (containsPromptId(queue.queue_running, promptId)) return {promptId, status: "running"};
        if (containsPromptId(queue.queue_pending, promptId)) return {promptId, status: "pending"};
        if (historyError) {
            const detail = historyError instanceof Error ? historyError.message : String(historyError);
            return {promptId, status: "checking", error: `暂时无法读取 H3 任务记录，正在重试：${detail}`};
        }
        return {promptId, status: "unknown"};
    }

    async function recoverVideo(input: GenerateVideoInput, signal?: AbortSignal): Promise<VideoJobState | null> {
        const expectedGraph = workflow(input);
        const expected = expectedGraph["9"].inputs;
        const expectedImage = expectedGraph["19"]?.inputs.image;
        const expectedLastImage = expectedGraph["20"]?.inputs.image;
        const matchesGraph = (graph: Record<string, {
            class_type?: string;
            inputs?: Record<string, unknown>
        }> | undefined) => {
            const actual = graph?.["9"]?.inputs;
            return graph?.["9"]?.class_type === "MiniMaxH3ImageToVideo"
                && graph?.["1"]?.inputs?.unet_name === "minimax_h3_fl2va_dit_16g.safetensors"
                && actual?.prompt === expected.prompt && actual?.width === expected.width
                && actual?.height === expected.height && actual?.length === expected.length
                && graph?.["19"]?.inputs?.image === expectedImage
                && graph?.["20"]?.inputs?.image === expectedLastImage
                && JSON.stringify(actual?.first_frame) === JSON.stringify(expected.first_frame)
                && JSON.stringify(actual?.last_frame) === JSON.stringify(expected.last_frame);
        };
        const queue = await json("queue", {signal}, 30_000);
        for (const [key, status] of [["queue_running", "running"], ["queue_pending", "pending"]] as const) {
            const items = queue[key];
            if (!Array.isArray(items)) continue;
            for (const item of [...items].reverse()) {
                if (!Array.isArray(item) || typeof item[1] !== "string") continue;
                if (matchesGraph(item[2])) return {promptId: item[1], status};
            }
        }
        const history = await json("history?max_items=50", {signal}, 30_000);
        const matches = Object.entries(history).flatMap(([promptId, value]) => {
            const job = value as Record<string, unknown>;
            const prompt = job.prompt as unknown[] | undefined;
            const graph = prompt?.[2] as Record<string, {
                class_type?: string;
                inputs?: Record<string, unknown>
            }> | undefined;
            if (!matchesGraph(graph)) return [];
            const meta = prompt?.[3] as { create_time?: number } | undefined;
            return [{promptId, job, createdAt: Number(meta?.create_time ?? 0)}];
        }).sort((a, b) => b.createdAt - a.createdAt);
        return matches[0] ? completedState(matches[0].promptId, matches[0].job) : null;
    }

    async function generateVideo(input: GenerateVideoInput, signal?: AbortSignal) {
        const {promptId} = await submitVideo(input, signal);
        const started = Date.now();
        const deadline = AbortSignal.timeout(timeout);
        signal = signal ? AbortSignal.any([signal, deadline]) : deadline;
        while (Date.now() - started < timeout) {
            if (signal?.aborted) throw signal.reason ?? new Error("生成已取消");
            const state = await videoStatus(promptId, signal);
            if (state.status === "failed") throw new Error(state.error);
            if (state.status === "done" && state.file) return {promptId, file: state.file};
            await sleep(2_000);
        }
        throw new Error(`H3 生成超时（${Math.round(timeout / 1000)} 秒）`);
    }

    async function output(file: ComfyFile, range?: string, signal?: AbortSignal) {
        const url = new URL("view", `${baseUrl}/`);
        url.searchParams.set("filename", file.filename);
        url.searchParams.set("subfolder", file.subfolder ?? "");
        url.searchParams.set("type", file.type ?? "output");
        const deadline = AbortSignal.timeout(120_000);
        const response = await fetch(url, {
            headers: range ? {Range: range} : undefined,
            signal: signal ? AbortSignal.any([signal, deadline]) : deadline
        });
        if (!response.ok || !response.body) throw new Error(`读取 H3 输出失败：HTTP ${response.status}`);
        return response;
    }

    return {health, uploadImage, submitVideo, cancelVideo, videoStatus, recoverVideo, generateVideo, output};
}

function inputMissingFirstFrame(nodes: Record<string, unknown>) {
    const node = nodes.MiniMaxH3ImageToVideo as { input?: { optional?: Record<string, unknown> } } | undefined;
    return !node?.input?.optional?.first_frame || !nodes.LoadImage;
}
