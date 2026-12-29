import {existsSync, readFileSync} from "node:fs";
import type {ModelStore} from "../models/modelStore";
import type {createModelMedia} from "../models/modelMedia";
import type {createProductionManager} from "../production/production";
import {watchComfyProgress} from "../models/comfyProgress";
import {
    activeGenerationStatuses, isCurrentGenerationTask, generationStageLabels, generationStatusLabels,
    type GenerationOverview, type GenerationProgress, type GenerationService, type GenerationStatus, type GenerationTask
} from "@h3-video/shared/generationTasks";

type Project = { id: string; name: string; directory: string };
type Job = NonNullable<ReturnType<ModelStore["findJob"]>>;
type Options = {
    store: ModelStore;
    media: ReturnType<typeof createModelMedia>;
    production: ReturnType<typeof createProductionManager>;
    projects: () => Project[];
    canvas: (id: string) => { file: string } | null;
    decorate?: (task: GenerationTask, includeClosed: boolean) => GenerationTask | undefined;
};
const terminal = new Set(["succeeded", "failed", "cancelled", "detached"]);

function statusOf(status: string): GenerationStatus {
    if (status === "materializing") return "saving";
    if (["output_pending", "submission_unknown"].includes(status)) return "checking";
    return status in generationStatusLabels ? status as GenerationStatus : "checking";
}

function safeImageUrl(value: unknown): string | undefined {
    // Reference snapshots belong to this API. Do not return provider URLs or data URIs.
    return typeof value === "string" && /^\/(api|uploads)\//.test(value) ? value : undefined;
}

function failureMessage(code: string | undefined, error: string | undefined, provider = "模型服务") {
    if (code === "AUTH_FAILED") return "模型服务认证失败，请检查 API 密钥和访问权限后重试。";
    if (code === "INSUFFICIENT_BALANCE") return "模型服务余额不足，请补充余额后重试。";
    if (code === "RATE_LIMITED") return "模型服务请求过于频繁，请稍后重试。";
    if (code === "PARAMETER_UNSUPPORTED") return "生成参数不受当前模型支持，请调整参数后重试。";
    const unknown = !error || /^(?:request failed:\s*)?unknown error[.!。]?$/i.test(error.trim()) || error === "SiliconFlow 视频生成失败";
    if (code === "PROVIDER_FAILED" || unknown) return `${provider}报告生成失败，${unknown ? "未提供具体原因" : "详细原因见任务详情"}。`;
    return "任务未能完成，请查看任务详情中的错误原因后重试。";
}

export function createGenerationTasks(options: Options) {
    const {store, media, production} = options;
    store.db.exec("CREATE TABLE IF NOT EXISTS generation_observations (id TEXT PRIMARY KEY, progress TEXT NOT NULL, checkedAt INTEGER)");
    store.db.exec('CREATE TABLE IF NOT EXISTS generation_task_controls (id TEXT PRIMARY KEY, data TEXT NOT NULL)');
    const services = new Map<string, GenerationService>();
    const sockets = new Map<string, WebSocket>();
    const refreshing = new Map<string, Promise<unknown>>();
    const attempted = new Map<string, number>();
    const lifetime = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let ticking: Promise<void> | undefined;
    let stopped = false;
    let checkedAt = 0;

    function jobs(): Job[] {
        // Never truncate active tasks, or load cached image/base64 results into memory.
        const rows = store.db.query(`SELECT id
                                     FROM model_jobs
                                     WHERE json_extract(data, '$.taskType') = 'video'
                                       AND (status NOT IN ('succeeded', 'failed', 'cancelled', 'detached') OR
                                            status = 'cancelled'
                                                AND clientRequestId NOT LIKE 'production-%'
                                                AND json_extract(data, '$.inputSnapshot.prompt') IS NOT NULL
                                                AND NOT EXISTS (SELECT 1
                                                                FROM generation_task_controls c
                                                                WHERE c.id = model_jobs.id
                                                                  AND (json_extract(c.data, '$.closedAt') IS NOT NULL OR
                                                                       json_extract(c.data, '$.nextJobId') IS NOT NULL)))
                                     UNION
                                     SELECT id
                                     FROM (SELECT id
                                           FROM model_jobs
                                           WHERE json_extract(data, '$.taskType') = 'video'
                                             AND status IN ('succeeded', 'failed', 'cancelled', 'detached')
                                           ORDER BY rowid DESC LIMIT 60)`).all() as { id: string }[];
        return rows.map(row => store.findJob(row.id)!);
    }

    function observation(id: string): { progress: GenerationProgress; checkedAt?: number } {
        const row = store.db.query("SELECT progress,checkedAt FROM generation_observations WHERE id=?").get(id) as {
            progress: string;
            checkedAt?: number
        } | null;
        return row ? {
            progress: JSON.parse(row.progress),
            checkedAt: row.checkedAt || undefined
        } : {progress: {events: []}};
    }

    function saveProgress(id: string, progress: GenerationProgress) {
        if (stopped) return;
        store.db.query("INSERT INTO generation_observations(id,progress) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET progress=excluded.progress").run(id, JSON.stringify(progress));
    }

    function markChecked(id: string) {
        if (stopped) return;
        store.db.query("INSERT INTO generation_observations(id,progress,checkedAt) VALUES(?,'{\"events\":[]}',?) ON CONFLICT(id) DO UPDATE SET checkedAt=excluded.checkedAt").run(id, Date.now());
    }

    function connection(job: Job) {
        try {
            const model = store.resolve(job.modelId, "video", job.projectId, true);
            return {
                baseUrl: String(job.routeSnapshot?.baseUrl || model.baseUrl).replace(/\/+$/, ""),
                adapter: job.routeSnapshot?.adapterType || model.route.adapterType,
                name: model.provider.name
            };
        } catch {
            return undefined;
        }
    }

    async function inspectService(baseUrl: string, name: string, active: Job[]) {
        const own = new Set(active.map(job => job.remoteJobId).filter(Boolean));
        try {
            const response = await fetch(baseUrl + "/queue", {signal: AbortSignal.any([lifetime.signal, AbortSignal.timeout(5000)])});
            if (!response.ok) throw new Error("Queue unavailable");
            const queue = await response.json() as { queue_running?: any[][]; queue_pending?: any[][] };
            if (stopped) return;
            if (!Array.isArray(queue.queue_running) || !Array.isArray(queue.queue_pending)) throw new Error("Invalid queue");
            const running = queue.queue_running, pending = queue.queue_pending;
            services.set(baseUrl, {
                ...services.get(baseUrl),
                name,
                connected: true,
                checkedAt: Date.now(),
                running: running.filter(row => own.has(row[1])).length,
                queued: pending.filter(row => own.has(row[1])).length,
                externalRunning: running.filter(row => !own.has(row[1])).length
            });
            for (const job of active) {
                const row = running.find(row => row[1] === job.remoteJobId);
                const key = job.id;
                if (!row) {
                    sockets.get(key)?.close();
                    sockets.delete(key);
                    continue;
                }
                const clientId = row[3]?.client_id;
                if (typeof clientId !== "string" || !row[2]) continue;
                const existing = sockets.get(key);
                if (existing && existing.readyState < WebSocket.CLOSING) continue;
                const socket = watchComfyProgress(baseUrl, clientId, job.remoteJobId, row[2],
                    () => observation(key).progress, progress => saveProgress(key, progress));
                sockets.set(key, socket);
            }
            const stats = await fetch(baseUrl + "/system_stats", {signal: AbortSignal.any([lifetime.signal, AbortSignal.timeout(4000)])}).then(r => r.ok ? r.json() : null).catch(() => null);
            if (stats && !stopped) {
                const service = services.get(baseUrl)!;
                service.ramTotal = Number(stats.system?.ram_total) || undefined;
                service.ramFree = typeof stats.system?.ram_free === "number" ? stats.system.ram_free : undefined;
                service.devices = Array.isArray(stats.devices) ? stats.devices.map((device: any) => ({
                    name: String(device.name || "GPU"),
                    total: Number(device.vram_total) || 0,
                    free: Number(device.vram_free) || 0
                })) : undefined;
            }
        } catch {
            if (!stopped) services.set(baseUrl, {
                checkedAt: 0,
                running: 0,
                queued: 0,
                externalRunning: 0, ...services.get(baseUrl),
                name,
                connected: false
            });
        }
    }

    function refreshJob(job: Job) {
        if (refreshing.has(job.id) || refreshing.size >= 4 || job.status === "submission_unknown") return;
        attempted.set(job.id, Date.now());
        const work = media.refresh(job.id).then(result => {
            if (!["checking", "output_pending", "submission_unknown"].includes(result.status)) markChecked(job.id);
        }).catch(() => { /* Per-task errors remain addressable in the persisted media job. */
        })
            .finally(() => refreshing.delete(job.id));
        refreshing.set(job.id, work);
    }

    async function tick() {
        if (stopped) return;
        const projectIds = new Set(options.projects().map(project => project.id));
        // Missing registration is recoverable by reopening the original project. Keep
        // remote IDs/results, but do not poll or download results that cannot be saved.
        const active = jobs().filter(job => !terminal.has(job.status) && projectIds.has(job.projectId)).sort((a, b) => (attempted.get(a.id) || 0) - (attempted.get(b.id) || 0));
        const activeIds = new Set(active.map(job => job.id));
        for (const [id, socket] of sockets) if (!activeIds.has(id)) {
            socket.close();
            sockets.delete(id);
        }
        for (const id of attempted.keys()) if (!activeIds.has(id)) attempted.delete(id);
        const groups = new Map<string, { name: string; jobs: Job[] }>();
        for (const job of active) {
            const route = connection(job);
            if (route?.adapter === "comfyui-h3-video" && job.remoteJobId) {
                const group = groups.get(route.baseUrl) || {name: route.name, jobs: []};
                group.jobs.push(job);
                groups.set(route.baseUrl, group);
            }
            refreshJob(job);
        }
        // Service snapshots describe only services used by current video tasks.
        for (const baseUrl of services.keys()) if (!groups.has(baseUrl)) services.delete(baseUrl);
        await Promise.allSettled([...groups].map(([baseUrl, group]) => inspectService(baseUrl, group.name, group.jobs)));
        if (!stopped) checkedAt = Date.now();
    }

    function refresh() {
        if (stopped) return Promise.resolve();
        if (!ticking) ticking = tick().catch(error => {
            // A host/test may close its database directly instead of using runtime.close().
            if (/closed|finalized|not open/i.test(String(error))) stop();
        }).finally(() => {
            ticking = undefined;
        });
        return ticking;
    }

    function start() {
        const schedule = () => {
            if (stopped) return;
            timer = setTimeout(() => void refresh().finally(schedule), 3000);
            timer.unref();
        };
        void refresh().finally(schedule);
    }

    function stop() {
        stopped = true;
        lifetime.abort();
        clearTimeout(timer);
        for (const socket of sockets.values()) socket.close();
        sockets.clear();
    }

    function snapshot(includeClosed = false): GenerationOverview {
        const projects = options.projects();
        const byProject = new Map(projects.map(project => [project.id, project]));
        const allJobs = jobs();
        const byJob = new Map(allJobs.map(job => [job.id, job]));
        const models = new Map(store.models("video").map(model => [model.id, model]));
        const canvasDocuments = new Map<string, any>();

        function node(job: Job) {
            if (!canvasDocuments.has(job.canvasId)) {
                try {
                    const canvas = options.canvas(job.canvasId);
                    canvasDocuments.set(job.canvasId, canvas ? JSON.parse(readFileSync(canvas.file, "utf8")) : null);
                } catch {
                    canvasDocuments.set(job.canvasId, null);
                }
            }
            return canvasDocuments.get(job.canvasId)?.nodes?.find((node: any) => node.id === job.nodeId)?.data;
        }

        function fromJob(job: Job): GenerationTask {
            const projectMissing = !byProject.has(job.projectId);
            const status = projectMissing && !terminal.has(job.status) ? "blocked" : statusOf(job.status);
            const observed = observation(job.id);
            const progress = observed.progress;
            const data = node(job);
            const model = models.get(job.modelId);
            const adapter = job.routeSnapshot?.adapterType || model?.routes.find(route => route.taskType === "video")?.adapterType;
            const providerName = model?.providerName || (adapter === "siliconflow-video" ? "硅基流动" : undefined);
            let stageLabel = generationStatusLabels[status];
            if (status === "blocked") stageLabel = "项目已移除，跟踪已暂停";
            if (status === "running") stageLabel = progress.stage ? generationStageLabels[progress.stage] : "正在执行，暂未提供详细进度";
            if (status === "checking") stageLabel = job.errorCode === 'LOCAL_STATUS_TIMEOUT' ? '查询期限已到 · 请人工核对' : job.status === "submission_unknown" ? "提交结果待确认" : job.status === "output_pending" ? "结果保存待重试" : "暂时无法确认，正在重新查询";
            return {
                id: job.id,
                kind: "video",
                projectId: job.projectId,
                projectName: byProject.get(job.projectId)?.name || "项目已移除",
                canvasId: job.canvasId,
                projectMissing,
                canOpenCanvas: !projectMissing && !!canvasDocuments.get(job.canvasId),
                nodeId: job.nodeId,
                title: `${data?.title || data?.label || job.inputSnapshot?.prompt?.slice(0, 48) || "视频生成"}${job.clientRequestId?.startsWith("review-rework-") ? " · 审片重做" : ""}`,
                modelName: model?.displayName || "视频模型",
                providerName,
                status,
                stageLabel,
                createdAt: job.createdAt,
                updatedAt: job.updatedAt || job.createdAt,
                finishedAt: terminal.has(job.status) ? job.finishedAt ?? job.updatedAt : undefined,
                checkedAt: observed.checkedAt,
                progress,
                remoteJobId: job.remoteJobId,
                referenceUrl: projectMissing ? undefined : safeImageUrl(job.inputSnapshot?.firstFrame?.url),
                outputUrl: status === "succeeded" && !projectMissing ? job.assets?.find((asset: any) => asset.kind === "video")?.url : undefined,
                duration: Number(job.effectiveParams?.duration) || undefined,
                fps: Number(job.effectiveParams?.fps) || undefined,
                ratio: job.effectiveParams?.ratio,
                error: job.error,
                errorCode: job.errorCode,
                supportsStepProgress: adapter === "comfyui-h3-video",
                failureDetails: job.failureDetails,
                failureMessage: status === "failed" ? failureMessage(job.errorCode, job.error, providerName) : undefined
            };
        }

        const tasks: GenerationTask[] = [];
        const managed = new Set<string>();
        for (const project of projects) {
            const state = production.read(project);
            if (!state) continue;
            for (const shot of state.shots) {
                if (shot.jobId) managed.add(shot.jobId);
                for (const id of shot.previousJobIds || []) managed.add(id);
            }
            const merging = state.status === "merging" || state.merge.status === "failed";
            const shot = merging || state.status === "done" ? undefined : state.status === "failed"
                ? state.shots.find(shot => shot.status === "failed")
                : state.shots.find(shot => shot.status === "running") || state.shots.find(shot => shot.status === "pending");
            const current = shot?.jobId ? byJob.get(shot.jobId) || store.findJob(shot.jobId) : undefined;
            const detail = current ? fromJob(current) : undefined;
            let status: GenerationStatus = state.status === "done" ? "succeeded" : state.status === "generating" ? "running" : state.status === "merging" ? "saving" : state.status;
            if (status === "running" && detail && activeGenerationStatuses.has(detail.status)) status = detail.status;
            const summary = production.summary(project);
            const unsettled = state.shots.some(shot => {
                if (shot.status === "done") return false;
                if (!shot.jobId) return !!shot.promptId || shot.submissionUncertain === true;
                const job = byJob.get(shot.jobId) || store.findJob(shot.jobId);
                return !job || !terminal.has(job.status);
            });
            const stageLabel = status === "failed"
                ? merging ? "成片输出失败" : shot ? `第 ${shot.number}/${state.shots.length} 镜头「${shot.title}」生成失败` : "项目制作失败"
                : state.status === "generating" && detail ? `镜头 ${shot!.number} · ${detail.stageLabel}` : state.stage;
            tasks.push({
                ...detail,
                id: `production:${project.id}:${state.createdAt}`,
                kind: "production",
                projectId: project.id,
                projectName: project.name,
                projectMissing: false,
                canOpenCanvas: existsSync(options.canvas(state.canvasId)?.file || ""),
                canvasId: state.canvasId,
                title: state.title || project.name,
                modelName: detail?.modelName || "项目视频制作",
                status,
                stageLabel,
                canRetry: status === "failed" && !unsettled,
                canStop: activeGenerationStatuses.has(status) || status === "failed" && unsettled,
                failureMessage: status === "failed" ? merging ? "成片输出失败，已完成镜头已保留，可重试输出。" : detail?.failureMessage || failureMessage(undefined, state.error) : undefined,
                createdAt: state.createdAt,
                updatedAt: state.updatedAt,
                finishedAt: activeGenerationStatuses.has(status) ? undefined : state.updatedAt,
                completedShots: state.shots.filter(shot => shot.status === "done").length,
                totalShots: state.shots.length,
                currentShot: shot?.number,
                outputUrl: status === "succeeded" ? summary?.outputUrl : undefined,
                referenceUrl: detail?.referenceUrl || safeImageUrl(shot?.referenceImageUrl) || summary?.posterUrl,
                duration: summary?.duration,
                error: state.error || detail?.error
            });
        }
        for (const job of allJobs) if (!managed.has(job.id)) tasks.push(fromJob(job));
        tasks.sort((a, b) => Number(activeGenerationStatuses.has(b.status)) - Number(activeGenerationStatuses.has(a.status)) || (b.finishedAt || b.createdAt) - (a.finishedAt || a.createdAt));
        const visible = options.decorate ? tasks.map(task => options.decorate!(task, includeClosed)).filter((task): task is GenerationTask => !!task) : tasks;
        visible.sort((a, b) => Number(isCurrentGenerationTask(b)) - Number(isCurrentGenerationTask(a)) || (isCurrentGenerationTask(a) && isCurrentGenerationTask(b) ? b.createdAt - a.createdAt : (b.finishedAt || b.createdAt) - (a.finishedAt || a.createdAt)));
        return {tasks: visible, services: [...services.values()], checkedAt};
    }

    return {start, stop, refresh, snapshot};
}
