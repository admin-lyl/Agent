import {createHash} from "node:crypto";
import {existsSync, readFileSync} from "node:fs";
import type {ModelStore} from "../models/modelStore";
import {modelError} from "../models/modelStore";
import {mediaJobInputSchema, prepareMediaInput, type createModelMedia} from "../models/modelMedia";
import {canonicalVideoSource} from "./videoFrames";
import type {createVideoReviews} from "./videoReviews";
import {writeCanvasDocument} from "../project/workspace";
import {videoIssueLabels, type VideoReview} from "@h3-video/shared/videoReview";
import type {ReviewReworkVersion, VideoRework, VideoReworkPreview} from "@h3-video/shared/videoRework";
import type {CanvasService} from '../canvas/canvasService';

type Canvas = { id: string; projectId: string; file: string };
type Document = { nodes?: Array<{ id?: string; type?: string; data?: Record<string, any> }>; [key: string]: unknown };
type Stored = VideoReworkPreview & { id: string; createdAt: number; submissionError?: string; sourceJobId?: string };
const settled = new Set(["succeeded", "failed", "cancelled", "detached"]);
const requestId = (id: string) => `review-rework-${id}`;

export function reviewReworkPrompt(base: string, review: VideoReview) {
    const issues = review.issues.filter(issue => issue.categories.length || issue.note.trim()).map(issue =>
        `原版本 ${issue.timestamp.toFixed(3)} 秒附近：${issue.categories.map(type => videoIssueLabels[type]).join("、")}${issue.note.trim() ? `；${issue.note.trim()}` : ""}`);
    if (!issues.length && !review.instructions.trim()) throw modelError("REVIEW_EMPTY", "请先填写问题类型、问题说明或修改意见，再准备重做");
    const prompt = `${base.trim()}\n\n【审片后的修改要求】\n根据以下意见重新生成本镜头；修改要求优先于原描述中冲突的部分。未要求修改的主体、服装、场景、风格及叙事目标沿用原设定。\n${issues.join("\n")}\n${review.instructions.trim() ? `整体修改意见：${review.instructions.trim()}\n` : ""}上述时间只用于说明原视频的问题位置，不要把时间、标记或审片意见绘制在画面中。`;
    if (prompt.length > 12_000) throw modelError("REWORK_PROMPT_TOO_LONG", "原提示词与修改意见合计超过 12000 字符，请精简意见后再重做");
    return prompt;
}

export function createVideoReworks(options: {
    store: ModelStore; media: ReturnType<typeof createModelMedia>; reviews: ReturnType<typeof createVideoReviews>;
    findCanvas: (id: string) => Canvas | null;
    productionBusy: (projectId: string) => boolean;
    touch: (projectId: string, canvasId: string) => void;
    canvasService?: CanvasService;
}) {
    const {store, media} = options, db = store.db;
    db.exec("CREATE TABLE IF NOT EXISTS video_reworks (id TEXT PRIMARY KEY, projectId TEXT NOT NULL, canvasId TEXT NOT NULL, frameSetId TEXT NOT NULL, data TEXT NOT NULL)");
    const submitting = new Set<string>();
    const decode = (row: unknown): Stored | null => row ? JSON.parse((row as { data: string }).data) : null;
    const stored = (id: string) => decode(db.query("SELECT data FROM video_reworks WHERE id=?").get(id));

    function rows(projectId: string, canvasId?: string): Stored[] {
        return (canvasId ? db.query("SELECT data FROM video_reworks WHERE projectId=? AND canvasId=? ORDER BY rowid DESC").all(projectId, canvasId)
            : db.query("SELECT data FROM video_reworks WHERE projectId=? ORDER BY rowid DESC").all(projectId)).map(row => decode(row)!);
    }

    function sameSource(projectId: string, a: unknown, b: string) {
        try {
            return typeof a === "string" && canonicalVideoSource(projectId, a) === canonicalVideoSource(projectId, b);
        } catch {
            return false;
        }
    }

    function status(row: Stored): VideoRework {
        const job = media.findByRequestId(requestId(row.id));
        const state = job?.status || (submitting.has(row.id) ? "submitting" : "failed");
        const asset = job?.status === "succeeded" ? job.assets.find((item: {
            kind?: string;
            url?: string
        }) => item.kind === "video" && item.url) : undefined;
        const version: ReviewReworkVersion | undefined = asset ? {
            id: job!.jobId,
            url: asset.url,
            promptId: job!.remoteJobId,
            createdAt: job!.updatedAt || row.createdAt,
            elapsedMs: job!.elapsedMs,
            finishedAt: job!.finishedAt,
            metadata: asset.metadata,
            firstFrameInfo: job!.firstFrameInfo,
            prompt: row.prompt,
            effectivePrompt: row.prompt,
            model: row.modelId,
            params: Object.fromEntries(Object.entries(row.params).filter((entry): entry is [string, string | number] => typeof entry[1] === "string" || typeof entry[1] === "number")),
            ...(row.referenceUrl ? {referenceImageUrl: row.referenceUrl} : {}),
            ...(row.lastFrameUrl ? {lastFrameImageUrl: row.lastFrameUrl} : {}),
            source: "single",
            reviewRework: {
                requestId: row.id,
                frameSetId: row.frameSetId,
                reviewRevision: row.review.revision,
                sourceUrl: row.sourceUrl,
                sourceVersionId: row.sourceVersionId
            },
        } : undefined;
        return {
            id: row.id,
            projectId: row.projectId,
            frameSetId: row.frameSetId,
            canvasId: row.canvasId,
            nodeId: row.nodeId,
            status: state,
            createdAt: row.createdAt,
            jobId: job?.jobId,
            version,
            runStartedAt: job?.runStartedAt,
            elapsedMs: job?.elapsedMs,
            finishedAt: job?.finishedAt,
            sourceVersion: {
                id: row.sourceVersionId!,
                url: row.sourceUrl,
                prompt: row.basePrompt,
                effectivePrompt: row.basePrompt,
                model: row.modelId,
                params: Object.fromEntries(Object.entries(row.params).filter((entry): entry is [string, string | number] => typeof entry[1] === "string" || typeof entry[1] === "number")),
                createdAt: row.sourceCreatedAt,
                referenceImageUrl: row.referenceUrl,
                lastFrameImageUrl: row.lastFrameUrl,
                source: "single"
            },
            error: job?.error || row.submissionError || (!job && !submitting.has(row.id) ? "应用在提交前退出，尚未创建生成任务；可重新准备重做" : undefined)
        };
    }

    function list(projectId: string, canvasId?: string, frameSetId?: string, nodeId?: string) {
        return rows(projectId, canvasId).filter(row => (!frameSetId || row.frameSetId === frameSetId) && (!nodeId || row.nodeId === nodeId)).map(status);
    }

    function assertIdle(projectId: string) {
        if (options.productionBusy(projectId)) throw modelError("PRODUCTION_BUSY", "项目正在制作或仍有暂停的制作任务，请结束当前制作后再重做", 409);
        if (list(projectId).some(row => !settled.has(row.status))) throw modelError("REWORK_BUSY", "此项目已有未完成的审片重做，请先等待完成或停止跟踪", 409);
    }

    function preview(projectId: string, frameSetId: string, context: {
        canvasId: string;
        nodeId: string;
        expectedRevision: number
    }): VideoReworkPreview {
        const review = options.reviews.get(projectId, frameSetId);
        if (review.revision !== context.expectedRevision) throw modelError("REVIEW_CHANGED", "审片意见已变化，请重新准备重做", 409);
        assertIdle(projectId);
        const canvas = options.findCanvas(context.canvasId);
        if (!canvas || canvas.projectId !== projectId || !existsSync(canvas.file)) throw modelError("CANVAS_NOT_FOUND", "对应画布不存在", 404);
        const doc = JSON.parse(readFileSync(canvas.file, "utf8")) as Document;
        // Include completed reworks even if this is an older canvas file saved by another window.
        mergeVersions(projectId, canvas.id, doc);
        const node = doc.nodes?.find(node => node.id === context.nodeId && node.type === "videoGeneration");
        if (!node?.data) throw modelError("NODE_NOT_FOUND", "原视频节点不存在，请返回画布确认", 404);
        const data = node.data;
        const sourceVersion = (Array.isArray(data.videoVersions) ? data.videoVersions : []).find(version => sameSource(projectId, version.url, review.sourceUrl));
        if (!sourceVersion && !sameSource(projectId, data.url, review.sourceUrl)) throw modelError("REWORK_SOURCE_CHANGED", "该视频版本已不属于此节点，请刷新画布后重试", 409);
        const jobs = db.query("SELECT id FROM model_jobs WHERE nodeId=? ORDER BY rowid DESC").all(context.nodeId) as {
            id: string
        }[];
        const sourceJob = jobs.map(row => store.findJob(row.id)).find(job => job?.projectId === projectId && job.canvasId === canvas.id && job.taskType === "video" && job.status === "succeeded"
            && job.assets?.some((asset: { url?: string }) => sameSource(projectId, asset.url, review.sourceUrl)));
        const busy = jobs.map(row => store.findJob(row.id)).some(job => job?.projectId === projectId && job.canvasId === canvas.id && !settled.has(job.status));
        if (busy) throw modelError("NODE_BUSY", "此节点已有未完成任务，请先等待或停止跟踪", 409);
        const useJobSnapshot = typeof sourceJob?.inputSnapshot?.prompt === 'string' && !!sourceJob.inputSnapshot.prompt.trim();
        const basePrompt = useJobSnapshot ? sourceJob!.inputSnapshot.prompt : sourceVersion?.effectivePrompt || sourceVersion?.prompt;
        const modelId = useJobSnapshot ? sourceJob!.modelId : sourceVersion?.model;
        if (!basePrompt || !modelId) throw modelError("REWORK_SNAPSHOT_MISSING", "此历史视频缺少生成提示词或模型记录，无法按原版本重做");
        const selected = store.resolve(modelId === "minimax-h3-local" ? "local-h3-model" : modelId, "video", projectId);
        const referenceUrl = useJobSnapshot ? sourceJob!.inputSnapshot.firstFrame?.url : sourceVersion?.referenceImageUrl;
        const lastFrameUrl = useJobSnapshot ? sourceJob!.inputSnapshot.lastFrame?.url : sourceVersion?.lastFrameImageUrl;
        const prompt = reviewReworkPrompt(String(basePrompt), review);
        const input = prepareMediaInput(mediaJobInputSchema.parse({
            clientRequestId: "preview-only",
            taskType: "video",
            modelId: selected.model.id,
            projectId,
            canvasId: canvas.id,
            nodeId: context.nodeId,
            prompt,
            params: useJobSnapshot ? sourceJob!.effectiveParams || sourceJob!.inputSnapshot.params || {} : sourceVersion?.params || {},
            ...(referenceUrl ? {firstFrame: {url: referenceUrl}} : {}), ...(lastFrameUrl ? {lastFrame: {url: lastFrameUrl}} : {})
        }), selected);
        const result = {
            projectId,
            frameSetId,
            canvasId: canvas.id,
            nodeId: context.nodeId,
            title: String(data.label || data.title || "当前镜头"),
            ...(useJobSnapshot ? {sourceJobId: sourceJob!.id} : {}),
            sourceUrl: review.sourceUrl,
            sourceVersionId: sourceVersion?.id || sourceJob?.id || `review-source-${frameSetId}`,
            sourceCreatedAt: sourceVersion?.createdAt || sourceJob?.createdAt || review.updatedAt || 0,
            basePrompt: String(basePrompt),
            modelId: selected.model.id,
            modelName: `${selected.provider.name} · ${selected.model.displayName}`,
            prompt,
            params: input.params,
            referenceUrl,
            lastFrameUrl,
            review
        };
        const fingerprint = createHash("sha256").update(JSON.stringify({
            ...result,
            route: selected.route,
            providerId: selected.provider.id,
            baseUrl: selected.baseUrl,
            modelKey: selected.model.modelKey,
            selectedVersion: data.selectedVideoVersionId,
            selectedUrl: data.url
        })).digest("hex");
        return {...result, fingerprint};
    }

    function submit(projectId: string, frameSetId: string, input: {
        id: string;
        canvasId: string;
        nodeId: string;
        expectedRevision: number;
        fingerprint: string
    }) {
        const prior = stored(input.id);
        if (prior) {
            if (prior.projectId !== projectId || prior.frameSetId !== frameSetId || prior.canvasId !== input.canvasId || prior.nodeId !== input.nodeId || prior.fingerprint !== input.fingerprint)
                throw modelError("IDEMPOTENCY_CONFLICT", "同一重做请求不能用于不同的视频或意见", 409);
            return status(prior);
        }
        const prepared = preview(projectId, frameSetId, input);
        if (prepared.fingerprint !== input.fingerprint) throw modelError("REWORK_PREVIEW_CHANGED", "生成参数或选片已变化，请重新准备并确认重做", 409);
        const row: Stored = {...prepared, id: input.id, createdAt: Date.now()};
        return start(row);
    }

    function start(row: Stored) {
        const projectId = row.projectId;
        db.query("INSERT INTO video_reworks VALUES(?,?,?,?,?)").run(row.id, projectId, row.canvasId, row.frameSetId, JSON.stringify(row));
        submitting.add(row.id);
        // Media jobs persist their idempotency key before contacting any provider. Recovery only queries it.
        void media.submit({
            clientRequestId: requestId(row.id),
            taskType: "video",
            projectId,
            canvasId: row.canvasId,
            nodeId: row.nodeId,
            modelId: row.modelId,
            prompt: row.prompt,
            params: row.params, ...(row.referenceUrl ? {firstFrame: {url: row.referenceUrl}} : {}), ...(row.lastFrameUrl ? {lastFrame: {url: row.lastFrameUrl}} : {})
        }, row.sourceJobId ? {sourceJobId: row.sourceJobId} : undefined)
            .catch(error => {
                row.submissionError = error instanceof Error ? error.message : "提交失败";
                db.query("UPDATE video_reworks SET data=? WHERE id=?").run(JSON.stringify(row), row.id);
            })
            .finally(() => {
                submitting.delete(row.id);
            });
        return status(row);
    }

    function continueJob(jobId: string, id: string) {
        const job = store.findJob(jobId);
        const origin = job?.clientRequestId?.startsWith('review-rework-') ? stored(job.clientRequestId.slice('review-rework-'.length)) : null;
        if (!origin) throw modelError('REWORK_NOT_FOUND', '找不到本次审片重做的生成快照', 404);
        const prior = stored(id);
        if (prior) return status(prior);
        if (!['cancelled', 'failed'].includes(job!.status)) throw modelError('REWORK_NOT_STOPPED', '请先确认原任务已停止或失败', 409);
        assertIdle(origin.projectId);
        const canvas = options.findCanvas(origin.canvasId);
        if (!canvas || !existsSync(canvas.file) || !JSON.parse(readFileSync(canvas.file, 'utf8')).nodes?.some((node: any) => node.id === origin.nodeId && node.type === 'videoGeneration'))
            throw modelError('NODE_NOT_FOUND', '原视频节点不存在，请返回画布确认', 404);
        return start({...origin, id, createdAt: Date.now(), submissionError: undefined});
    }

    function mergeVersions(projectId: string, canvasId: string, doc: Document) {
        const requests = list(projectId, canvasId);
        for (const node of doc.nodes || []) if (node.type === "videoGeneration" && node.data) {
            const running = requests.some(request => request.nodeId === node.id && !settled.has(request.status));
            if (running || node.data.reviewReworkRunning !== undefined) node.data.reviewReworkRunning = running;
        }
        for (const request of [...requests].reverse()) {
            if (!request.version) continue;
            const data = doc.nodes?.find(node => node.id === request.nodeId && node.type === "videoGeneration")?.data;
            if (!data) continue;
            const versions = Array.isArray(data.videoVersions) ? [...data.videoVersions] : [];
            const origin = stored(request.id)!;
            if (!versions.some(version => sameSource(projectId, version.url, origin.sourceUrl))) versions.push(request.sourceVersion);
            if (!data.selectedVideoVersionId) data.selectedVideoVersionId = versions.find(version => sameSource(projectId, data.url, version.url))?.id;
            // Source URL, selected take, editable prompts, tail-frame locks and final output stay untouched.
            const index = versions.findIndex(version => version.id === request.version!.id);
            if (index >= 0) versions[index] = request.version; else versions.push(request.version);
            data.videoVersions = versions;
        }
        return doc;
    }

    function publish(projectId: string) {
        for (const canvasId of new Set(rows(projectId).map(row => row.canvasId))) {
            const canvas = options.findCanvas(canvasId);
            if (!canvas || canvas.projectId !== projectId || !existsSync(canvas.file)) continue;
            if (options.canvasService) {
                options.canvasService.mutate(projectId, canvasId, 'video-rework.publish', doc => mergeVersions(projectId, canvasId, doc));
                continue;
            }
            const doc = JSON.parse(readFileSync(canvas.file, "utf8"));
            const before = JSON.stringify(doc);
            mergeVersions(projectId, canvasId, doc);
            if (before !== JSON.stringify(doc)) {
                writeCanvasDocument(canvas.file, doc);
                options.touch(projectId, canvasId);
            }
        }
    }

    return {
        preview,
        submit,
        continueJob,
        list,
        mergeVersions,
        publish,
        hasActive: (projectId: string) => list(projectId).some(row => !settled.has(row.status))
    };
}
