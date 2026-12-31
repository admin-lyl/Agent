import {existsSync, readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {modelError, type ModelStore} from '../models/modelStore';
import {mediaJobInputSchema, type createModelMedia} from '../models/modelMedia';
import type {createProductionManager} from '../production/production';
import type {createVideoReworks} from '../media/videoReworks';
import {writeCanvasDocument} from '../project/workspace';
import {activeGenerationStatuses, type GenerationTask} from '@h3-video/shared/generationTasks';
import {syncControlledVideos, type ControlledVideoJob} from '@h3-video/shared/generationTaskControls';
import type {CanvasService} from '../canvas/canvasService';

type State = { closedAt?: number; closeRequested?: boolean; resumeId?: string; nextJobId?: string; error?: string };
type Action = 'stop' | 'continue' | 'retry' | 'close' | 'detach' | 'detach-close';
type Project = { id: string; name: string; directory: string };
type Canvas = { id: string; projectId: string; file: string };
const terminal = new Set(['succeeded', 'failed', 'cancelled', 'detached']);

export function createGenerationTaskControls(options: {
    store: ModelStore;
    media: ReturnType<typeof createModelMedia>;
    production: ReturnType<typeof createProductionManager>;
    reworks: ReturnType<typeof createVideoReworks>;
    tasks: () => GenerationTask[];
    project: (id: string) => Project | null;
    canvas: (id: string) => Canvas | null;
    touch: (projectId: string, canvasId: string) => void;
    canvasService?: CanvasService;
}) {
    const {store, media, production} = options, db = store.db;
    db.exec('CREATE TABLE IF NOT EXISTS generation_task_controls (id TEXT PRIMARY KEY, data TEXT NOT NULL)');
    const operations = new Map<string, { action: Action; work: Promise<unknown> }>();
    const read = (id: string): State => {
        const row = db.query('SELECT data FROM generation_task_controls WHERE id=?').get(id) as { data: string } | null;
        return row ? JSON.parse(row.data) : {};
    };
    const save = (id: string, state: State) => db.query('INSERT INTO generation_task_controls VALUES(?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data').run(id, JSON.stringify(state));
    const patch = (id: string, update: Partial<State>) => save(id, {...read(id), ...update});
    // A lost cancellation response never proves a video stopped. Retain it for an explicit retry.
    for (const row of db.query('SELECT id,data FROM generation_task_controls').all() as {
        id: string;
        data: string
    }[]) {
        const state: State = JSON.parse(row.data);
        if (state.closeRequested && !row.id.startsWith('production:')) {
            const job = store.findJob(row.id);
            patch(row.id, job && terminal.has(job.status) ? {
                    closeRequested: false,
                    closedAt: Date.now(),
                    error: undefined
                }
                : {closeRequested: false, error: '上次关闭尚未确认，请核对状态后重试'});
        }
    }

    function assertNode(job: any) {
        const canvas = options.canvas(job.canvasId);
        if (!canvas || canvas.projectId !== job.projectId || !existsSync(canvas.file)) throw modelError('CANVAS_NOT_FOUND', '对应画布不存在', 404);
        const doc = JSON.parse(readFileSync(canvas.file, 'utf8'));
        if (!doc.nodes?.some((node: any) => node.id === job.nodeId && node.type === 'videoGeneration')) throw modelError('NODE_NOT_FOUND', '原视频节点已移除，请返回画布确认', 409);
        return canvas;
    }

    function decorate(task: GenerationTask, includeClosed = false): GenerationTask | undefined {
        const state = read(task.id), operation = operations.get(task.id);
        const result = {
            ...task,
            controlBusy: operation?.action,
            controlError: state.error,
            closeRequested: state.closeRequested
        };
        if (task.kind === 'video') {
            const job = store.findJob(task.id);
            if (!job) return;
            let nodeAvailable = false;
            if (['failed', 'cancelled'].includes(job.status) && options.project(job.projectId)) {
                try {
                    assertNode(job);
                    nodeAvailable = true;
                } catch { /* A missing node must not advertise regeneration. */
                }
            }
            const continueAllowed = !state.nextJobId && !job.clientRequestId.startsWith('production-') && !!job.inputSnapshot?.prompt && nodeAvailable;
            result.canContinue = job.status === 'cancelled' && continueAllowed;
            result.canRetry = job.status === 'failed' && continueAllowed;
            result.canStop = !terminal.has(job.status) && job.status !== 'submitting';
            result.stopMode = job.status === 'submission_unknown' || job.routeSnapshot?.adapterType !== 'comfyui-h3-video'
            || task.projectMissing && ['materializing', 'output_pending'].includes(job.status) ? 'detach' : 'cancel';
            if (result.canContinue) {
                result.status = 'paused';
                result.stageLabel = '已停止 · 可继续';
            }
            if (operation && ['stop', 'close'].includes(operation.action) && !terminal.has(job.status)) {
                result.status = 'stopping';
                result.stageLabel = '正在停止任务…';
            }
        } else {
            const project = options.project(task.projectId), productionState = project && production.read(project);
            if (productionState?.stopDetached && task.status === 'paused') {
                result.status = 'detached';
                result.stageLabel = '已停止跟踪；远端可能仍在执行';
            }
            result.canContinue = result.status === 'paused' && task.canOpenCanvas !== false;
            if (task.canOpenCanvas === false) result.canRetry = false;
            result.stopMode = 'cancel';
        }
        if (state.closeRequested && !operation) {
            if (result.status === 'stopping' && result.error) {
                patch(task.id, {closeRequested: false, error: result.error});
                result.closeRequested = false;
                result.controlError = result.error;
            } else if (!activeGenerationStatuses.has(result.status) && !result.canStop) {
                patch(task.id, {closedAt: Date.now(), closeRequested: false, error: undefined});
                state.closedAt = Date.now();
                result.closeRequested = false;
            }
        }
        result.canClose = !operation && !result.closeRequested && result.status !== 'submitting'
            && (task.kind !== 'video' || store.findJob(task.id)?.status !== 'submitting') && (result.status !== 'stopping' || !!result.error);
        result.closed = !!state.closedAt;
        return result.closed && !includeClosed ? undefined : result;
    }

    function show(id: string) {
        patch(id, {closedAt: undefined, closeRequested: false, error: undefined});
    }

    function controlledJobs(projectId: string, canvasId: string): ControlledVideoJob[] {
        const rows = db.query("SELECT id FROM model_jobs WHERE json_extract(data,'$.projectId')=? AND json_extract(data,'$.canvasId')=? AND json_extract(data,'$.taskControlled')=1 ORDER BY rowid").all(projectId, canvasId) as {
            id: string
        }[];
        return rows.map(({id}) => {
            const job = store.findJob(id)!;
            const snapshot = job.inputSnapshot;
            const url = job.status === 'succeeded' ? job.assets?.find((asset: any) => asset.kind === 'video')?.url : undefined;
            return {
                id: job.id,
                previousJobId: job.previousTaskJobId,
                nodeId: job.nodeId!,
                status: job.status,
                clientRequestId: job.clientRequestId,
                error: job.error,
                timing: {runStartedAt: job.runStartedAt, elapsedMs: job.elapsedMs, finishedAt: job.finishedAt},
                version: url && snapshot ? {
                    id: job.id,
                    url,
                    promptId: job.remoteJobId,
                    createdAt: job.updatedAt || job.createdAt,
                    elapsedMs: job.elapsedMs,
                    finishedAt: job.finishedAt,
                    metadata: job.assets?.find((asset: any) => asset.url === url)?.metadata,
                    firstFrameInfo: job.firstFrameInfo,
                    prompt: snapshot.prompt,
                    effectivePrompt: snapshot.prompt,
                    model: job.modelId,
                    params: Object.fromEntries(Object.entries(job.effectiveParams || snapshot.params || {}).filter((entry): entry is [string, string | number] => ['string', 'number'].includes(typeof entry[1]))),
                    referenceImageUrl: snapshot.firstFrame?.url,
                    lastFrameImageUrl: snapshot.lastFrame?.url,
                    source: 'single' as const
                } : undefined
            };
        });
    }

    function mergeCanvas(projectId: string, canvasId: string, doc: { nodes?: any[]; [key: string]: any }) {
        syncControlledVideos(doc.nodes || [], controlledJobs(projectId, canvasId));
        return doc;
    }

    function publish(projectId: string) {
        const rows = db.query("SELECT DISTINCT json_extract(data,'$.canvasId') AS id FROM model_jobs WHERE json_extract(data,'$.projectId')=? AND json_extract(data,'$.taskControlled')=1").all(projectId) as {
            id: string
        }[];
        for (const row of rows) {
            const canvas = options.canvas(row.id);
            if (!canvas || !existsSync(canvas.file)) continue;
            if (options.canvasService) {
                options.canvasService.mutate(projectId, canvas.id, 'generation.publish', doc => mergeCanvas(projectId, canvas.id, doc));
                continue;
            }
            const doc = JSON.parse(readFileSync(canvas.file, 'utf8')), before = JSON.stringify(doc);
            mergeCanvas(projectId, canvas.id, doc);
            if (JSON.stringify(doc) !== before) {
                writeCanvasDocument(canvas.file, doc);
                options.touch(projectId, canvas.id);
            }
        }
    }

    function continueVideo(task: GenerationTask) {
        const state = read(task.id), job = store.findJob(task.id)!;
        if (state.nextJobId) return {nextTaskId: state.nextJobId};
        if (job.clientRequestId.startsWith('production-')) throw modelError('PROJECT_TASK_ONLY', '这是项目制作中的镜头，请从项目制作卡片继续', 409);
        if (!['failed', 'cancelled'].includes(job.status)) throw modelError('TASK_NOT_STOPPED', '任务尚未确认停止或失败，不能创建新一轮生成', 409);
        assertNode(job);
        const selected = store.resolve(job.modelId, 'video', job.projectId), original = job.routeSnapshot;
        if (original && (original.adapterType !== selected.route.adapterType || original.modelKey !== selected.model.modelKey || original.baseUrl !== selected.baseUrl))
            throw modelError('TASK_MODEL_CHANGED', '原任务的模型或连接已变更，请返回画布重新确认后生成', 409);
        const project = options.project(task.projectId)!;
        const productionState = production.read(project);
        if (productionState && ['queued', 'generating', 'checking', 'merging', 'stopping'].includes(productionState.status)) throw modelError('PRODUCTION_BUSY', '项目正在制作，请先结束当前制作', 409);
        const id = state.resumeId || randomUUID();
        patch(task.id, {resumeId: id});
        let next;
        if (job.clientRequestId.startsWith('review-rework-')) {
            const result = options.reworks.continueJob(job.id, id);
            next = result.jobId ? media.get(result.jobId) : undefined;
        } else {
            if (options.reworks.hasActive(job.projectId)) throw modelError('REWORK_BUSY', '项目有未完成的审片重做，请先等待完成', 409);
            const input = mediaJobInputSchema.parse({
                ...job.inputSnapshot,
                params: job.effectiveParams || job.inputSnapshot?.params,
                modelId: job.modelId,
                clientRequestId: `task-continue-${id}`,
                projectId: job.projectId,
                canvasId: job.canvasId,
                nodeId: job.nodeId,
                taskType: 'video'
            });
            input.useCanvasInputs = false;
            input.previewSignature = undefined;
            const submission = media.submit(input, {sourceJobId: job.id});
            next = media.findByRequestId(input.clientRequestId);
            if (!next) {
                // Preflight failed before a provider was contacted; propagate the useful error.
                return submission.then(() => {
                    throw modelError('CONTINUE_FAILED', '未能创建继续任务，请重试');
                });
            }
            void submission.catch(() => undefined);
            store.updateJob(next.jobId, next.status, {taskControlled: true, previousTaskJobId: job.id});
        }
        if (!next) {
            patch(task.id, {resumeId: undefined});
            throw modelError('CONTINUE_FAILED', '未能创建继续任务，请检查模型配置后重试');
        }
        patch(task.id, {nextJobId: next.jobId, error: undefined});
        publish(task.projectId);
        return {nextTaskId: next.jobId};
    }

    async function run(task: GenerationTask, action: Action, expectedUpdatedAt?: number) {
        const project = options.project(task.projectId);
        if (action === 'continue' || action === 'retry') {
            if (!project) throw modelError('PROJECT_NOT_FOUND', '项目已移除，请重新打开原项目后再生成', 404);
            if (read(task.id).closedAt) throw modelError('TASK_CLOSED', '此任务已关闭，请刷新任务列表', 409);
            if (task.kind === 'video') return continueVideo(task);
            const canvas = options.canvas(task.canvasId);
            if (!canvas || canvas.projectId !== project.id || !existsSync(canvas.file)) throw modelError('CANVAS_NOT_FOUND', '对应画布不存在', 404);
            if (options.reworks.hasActive(project.id)) throw modelError('REWORK_BUSY', '项目有未完成的审片重做，请先等待完成', 409);
            if (action === 'continue' && task.status !== 'paused') {
                if (['queued', 'running', 'checking', 'saving'].includes(task.status)) return {nextTaskId: task.id};
                throw modelError('TASK_NOT_STOPPED', '此制作任务当前不能继续', 409);
            }
            if (action === 'retry') production.retry(project, expectedUpdatedAt);
            else production.pause(project, false);
            show(task.id);
            return {nextTaskId: task.id};
        }
        const closing = action === 'close' || action === 'detach-close',
            detach = action === 'detach' || action === 'detach-close';
        if (read(task.id).closedAt) return {closed: true};
        if (task.status === 'submitting') throw modelError('SUBMISSION_IN_PROGRESS', '正在提交，请等待提交结果后再操作', 409);
        patch(task.id, {closeRequested: closing, error: undefined});
        if (task.kind === 'production') {
            if (!project) throw modelError('PROJECT_NOT_FOUND', '项目不存在', 404);
            if (activeGenerationStatuses.has(task.status) || task.canStop) production.stop(project, detach);
        } else {
            const job = store.findJob(task.id)!;
            if (!terminal.has(job.status) && !job.clientRequestId.startsWith('review-rework-')) store.updateJob(job.id, job.status, {taskControlled: true});
            if (!terminal.has(job.status)) await media.cancel(job.id, {allowDetach: false, detach});
            if (project) {
                publish(task.projectId);
                options.reworks.publish(task.projectId);
            }
        }
        // Persist terminal closure before replying; it must not depend on the next browser poll.
        if (closing) {
            const state = task.kind === 'production' && project ? production.read(project) : undefined;
            const closed = task.kind === 'video' ? terminal.has(store.findJob(task.id)!.status)
                : !!state && ['paused', 'done'].includes(state.status) || task.status === 'failed' && !task.canStop;
            if (closed) patch(task.id, {closedAt: Date.now(), closeRequested: false, error: undefined});
        }
        return {closeRequested: closing};
    }

    function act(id: string, action: Action, expectedUpdatedAt?: number): Promise<unknown> {
        const existing = operations.get(id);
        if (existing) return existing.action === action ? existing.work : Promise.reject(modelError('TASK_BUSY', '任务正在处理，请稍候', 409));
        const task = options.tasks().find(task => task.id === id);
        if (!task) return Promise.reject(modelError('TASK_NOT_FOUND', '任务不存在或已不在最近记录中，请刷新列表', 404));
        const work = Promise.resolve().then(() => run(task, action, expectedUpdatedAt)).catch(error => {
            patch(id, {closeRequested: false, error: error instanceof Error ? error.message : '操作失败'});
            throw error;
        }).finally(() => operations.delete(id));
        operations.set(id, {action, work});
        return work;
    }

    return {decorate, act, show, controlledJobs, mergeCanvas, publish, isClosed: (id: string) => !!read(id).closedAt};
}
