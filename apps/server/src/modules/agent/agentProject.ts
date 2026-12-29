import type {Database} from 'bun:sqlite';
import {randomUUID, createHash} from 'node:crypto';
import {existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {z} from 'zod';
import {
    agentNodeId,
    agentRunning,
    defaultAgentSettings,
    type AgentState,
    type AgentRun, type AgentReference,
    type AgentReferenceSnapshot,
    type AgentTask,
    type AgentGoal,
    type AgentArtifacts,
    type AgentAsset,
    type AgentShot,
    type AgentWorkspace,
    type AgentProposal,
    type AgentProposalChange,
    type AgentCanvasPatch,
    type AgentConversation
} from '@h3-video/shared/agentProject';
import {attachmentIdsSchema, type CreationAttachmentStore, type TextImage} from '../assets/creationAttachments';
import {modelError, type ModelStore} from '../models/modelStore';
import {selectAgentModel, selectAgentChatModel, agentModelSignature} from './agentModels';
import type {createModelMedia, MediaJobInput} from '../models/modelMedia';
import type {createProductionManager} from '../production/production';
import {writeCanvasDocument} from '../project/workspace';
import type {CanvasService} from '../canvas/canvasService';
import {agentCanvas, selectedTask, type AgentCanvas} from './agentCanvas';
import {appendAgentRuntimeEvent, createProjectAgentRuntime} from './runtime/runtime';
import {runAgentPlanningLoop} from './runtime/loop';
import {createAgentStateStore} from './stateStore';
import { recoverAgentState } from './recovery';
import {agentArtifactsSchema, agentGoalSchema as goalSchema} from './runtime/schema';

export {agentArtifactsSchema} from './runtime/schema';
import {createAgentActions, confirmAgentStage, agentStageSignature} from './runtime/actions';
import {agentReferenceContext, removeAgentItems} from './runtime/interactions';
import {
    assistantHash,
    readAssistantCanvas,
    assistantCanvasRevision,
    previewCanvasPatches
} from './runtime/canvasContext';
import {projectFileTarget, projectFileBytes} from '../project/projectFileStorage';
import {projectFileKind, isProjectSystemPath} from '@h3-video/shared/projectFiles';
import {writeProjectAsset} from '../project/projectAssets';
import {
    canvasInputs,
    referenceError,
    videoInputCapability,
    type VideoInputCapability
} from '@h3-video/shared/canvasInputs';
import {generatedDurationCanCover} from '@h3-video/shared/durationPlanning';
import {targetDimensions} from '@h3-video/shared/resolutionProfiles';
import {
    assetBelongsTo,
    assetProductionPrompt,
    assetWorkflowIssues,
    reviewNeedsChanges,
    shotAssetIssues,
    shotContinuityIssues
} from '@h3-video/shared/assetWorkflow';
import {assetRole, bindingPrompt, nodeAssetBinding, type CanvasAssetSnapshot} from '@h3-video/shared/canvasAssets';

type Project = { id: string; name: string; directory: string };
type Canvas = { id: string; projectId: string; name: string; file: string };
type Dependencies = {
    db: Database; store: ModelStore; attachments: CreationAttachmentStore;
    media: ReturnType<typeof createModelMedia>; production: ReturnType<typeof createProductionManager>;
    project: (id: string) => Project | null; canvas: (id: string) => Canvas | null;
    create: (name: string, directory: string) => { project: Project; canvas: Canvas };
    canvasService?: CanvasService;
    readReference: (id: string, ref: { url: string; name?: string }) => Promise<{ content: Buffer; name: string }>;
    touch: (id: string) => void
};
const id = z.string().trim().min(1).max(128), refs = z.array(id).max(16).default([]);
const conversationIdSchema = z.union([z.literal('default'), z.string().uuid()]);
const defaults = defaultAgentSettings();
export const agentSettingsSchema = z.object({
    text: z.string().max(128).default(''),
    image: z.string().max(128).default(''),
    video: z.string().max(128).default(''),
    imageUnderstanding: z.enum(['auto', 'required', 'off']).default('auto'),
    textTimeoutSeconds: z.number().int().min(1).max(1200).default(300),
    ratio: z.enum(['16:9', '9:16', '1:1', '4:3', '3:4']).default('16:9'),
    imageRatio: z.enum(['16:9', '9:16', '1:1', '3:2', '2:3', '4:3', '3:4']).default('16:9'),
    imageResolution: z.enum(['model-default', '240p', '480p', '720p', '1080p', '1440p', '2160p']).default('model-default'),
    videoResolution: z.enum(['model-default', '240p', '480p', '720p', '768p', '1080p', '1440p', '2160p']).default('model-default'),
    videoFit: z.enum(['cover', 'contain']).default('cover'),
    useImages: z.boolean().default(true),
    mode: z.enum(['auto', 'staged']).default('auto'),
    executionMode: z.enum(['plan', 'staged', 'auto']).default('plan'),
    maxTasks: z.number().int().min(1).max(120).default(48),
    targetDuration: z.number().min(0).max(600).default(0),
    durationMode: z.enum(['approximate', 'strict']).default('approximate'),
    durationMin: z.number().min(0).max(600).default(0),
    durationMax: z.number().min(0).max(600).default(0)
}).refine(value => (!value.durationMin && !value.durationMax) || !!value.targetDuration && value.durationMin > 0 && value.durationMin <= value.targetDuration && value.targetDuration <= value.durationMax,
    '时长范围需同时填写，且包含目标时长');
const terminal = new Set(['succeeded', 'failed', 'cancelled', 'detached']);
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const contentHash = (value: Buffer) => createHash('sha256').update(value).digest('hex');

export function createAgentProjectManager(d: Dependencies) {
    d.db.exec('CREATE TABLE IF NOT EXISTS agent_projects(projectId TEXT PRIMARY KEY,data TEXT NOT NULL); CREATE TABLE IF NOT EXISTS agent_creations(requestId TEXT PRIMARY KEY,fingerprint TEXT NOT NULL,projectId TEXT NOT NULL)');
    const workers = new Map<string, { controller: AbortController; promise: Promise<void> }>();
    const project = (projectId: string) => {
        const p = d.project(projectId);
        if (!p || !existsSync(p.directory)) throw modelError('PROJECT_NOT_FOUND', '项目目录不存在', 404);
        return p;
    };
    const stateStore = createAgentStateStore({
        db: d.db, project, touch: d.touch,
        normalizeSettings: value => agentSettingsSchema.parse({...defaults, ...value})
    });
    const rawRead = stateStore.rawRead;

    function hasAssistant(projectId: string) {
        const p = d.project(projectId);
        return !!p && existsSync(p.directory) && stateStore.has(projectId);
    }

    function isAgent(projectId: string) {
        const row = rawRead(projectId);
        if (!row) return hasAssistant(projectId);
        const state: AgentState = JSON.parse(row.data);
        return state.assistantVersion !== 1 || !!state.canvasPublished || Object.values(state.workspaces || {}).some(item => item.canvasPublished);
    }

    function canvasFor(projectId: string, canvasId: string) {
        const canvas = d.canvas(canvasId);
        if (!canvas || canvas.projectId !== projectId) throw modelError('CANVAS_NOT_FOUND', '目标画布不属于当前项目或已删除', 404);
        return canvas;
    }

    const documentFor = (projectId: string, canvasId: string): AgentCanvas => (d.canvasService
        ? d.canvasService.read(projectId, canvasId).document
        : JSON.parse(readFileSync(canvasFor(projectId, canvasId).file, 'utf8'))) as AgentCanvas;
    const workspaceKeys = ['canvasId', 'artifacts', 'tasks', 'selections', 'run', 'filmNeedsUpdate', 'filmDraft', 'removals', 'canvasMode', 'canvasPublished'] as const;

    function workspace(state: AgentState): AgentWorkspace {
        return structuredClone(Object.fromEntries(workspaceKeys.map(key => [key, state[key]]))) as AgentWorkspace;
    }

    function emptyWorkspace(projectId: string, canvasId: string): AgentWorkspace {
        const canvas = canvasFor(projectId, canvasId);
        return {
            canvasId,
            canvasMode: 'canvas',
            canvasPublished: false,
            artifacts: agentArtifactsSchema.parse({title: canvas.name, script: '', shots: []}),
            tasks: [],
            selections: {},
            run: undefined,
            removals: undefined,
            filmNeedsUpdate: undefined,
            filmDraft: undefined
        };
    }

    function activate(state: AgentState, canvasId: string) {
        canvasFor(state.projectId, canvasId);
        if (canvasId === state.canvasId) return;
        if (agentRunning(state) || workers.has(state.projectId)) throw modelError('AGENT_BUSY', '另一张画布正在执行，请先暂停当前任务', 409);
        (state.workspaces ||= {})[state.canvasId] = workspace(state);
        const selected = state.workspaces[canvasId] || emptyWorkspace(state.projectId, canvasId);
        for (const key of workspaceKeys) (state as any)[key] = structuredClone(selected[key]);
        delete state.workspaces[canvasId];
    }

    const read = stateStore.read;
    let capturedCanvasState: AgentState | undefined, capturingCanvasState = false;
    const persist = (state: AgentState) => {
        if (capturingCanvasState) { capturedCanvasState = structuredClone(state); return state; }
        if (d.canvasService?.pending(state.projectId, state.canvasId).length) throw modelError('CANVAS_WRITE_UNKNOWN', '画布关联状态待核对，已暂停工程写入', 503);
        return stateStore.commit(state);
    };
    function prepareCanvasSave(projectId: string, canvasId: string, document: AgentCanvas) {
        capturedCanvasState = undefined; capturingCanvasState = true;
        try {
            const output = mergeCanvas(projectId, canvasId, document, true);
            return {document: output, effect: capturedCanvasState ? {type: 'agent-state', state: capturedCanvasState} : undefined};
        } finally { capturingCanvasState = false; capturedCanvasState = undefined; }
    }
    function applyCanvasEffect(projectId: string, commandId: string, raw: unknown) {
        const effect = raw as {type?: string; state?: AgentState};
        if (effect.type !== 'agent-state' || effect.state?.projectId !== projectId) throw modelError('CANVAS_EFFECT_INVALID', '画布关联状态无法核对', 409);
        stateStore.repair(projectId);
        const current = read(projectId);
        if (current.canvasCommandReceipts?.includes(commandId)) return;
        const next = structuredClone(effect.state);
        next.canvasCommandReceipts = [...(current.canvasCommandReceipts || []), commandId];
        stateStore.commit(next);
    }

    function sync(state: AgentState, document?: AgentCanvas) {
        stateStore.assertReady(state.projectId);
        const canvas = d.canvas(state.canvasId);
        if (!canvas) throw modelError('CANVAS_NOT_FOUND', '制作画布不存在', 404);
        const transform = (old: AgentCanvas) => refreshOrdinaryAssets(state, state.canvasPublished === false ? old : projectCanvas(state, old));
        let output!: AgentCanvas;
        if (d.canvasService) d.canvasService.mutate(state.projectId, canvas.id, 'agent.sync', old => output = transform(old as AgentCanvas));
        else { output = transform(document || documentFor(state.projectId, canvas.id)); writeCanvasDocument(canvas.file, output); }
        return output;
    }

    function previewOnly(state: AgentState) {
        return state.run?.executionMode === 'plan' || state.run?.executionMode === 'staged' && !state.run.planned;
    }

    function save(state: AgentState, publish = false) {
        persist(state);
        if (publish || !previewOnly(state)) sync(state);
        return state;
    }

    function initialize(projectId: string, raw: unknown) {
        const {canvasId} = z.object({canvasId: id}).parse(raw);
        const p = project(projectId);
        canvasFor(projectId, canvasId);
        if (hasAssistant(projectId)) return get(projectId, canvasId);
        const state: AgentState = {
            version: 1,
            assistantVersion: 1,
            projectId, ...emptyWorkspace(projectId, canvasId),
            revision: 0,
            settings: defaultAgentSettings(),
            references: [],
            messages: [],
            updatedAt: Date.now(),
            conversation: {id: 'default', title: '默认对话'},
            conversations: [{id: 'default', title: '默认对话', createdAt: Date.now(), updatedAt: Date.now()}],
            proposals: [],
            runs: [],
            workspaces: {}
        };
        refreshCanvasSources(state, documentFor(projectId, canvasId));
        persist(state);
        return get(p.id, canvasId);
    }

    function listConversations(projectId: string) {
        const state = read(projectId);
        return [...(state.conversations || [])].sort((a, b) => b.updatedAt - a.updatedAt);
    }

    function conversationHistory(projectId: string, conversationId: string) {
        const state = read(projectId), conversation = state.conversations?.find(item => item.id === conversationId);
        if (!conversation) throw modelError('CONVERSATION_NOT_FOUND', '对话已不存在', 404);
        const tasks = [...state.tasks, ...Object.values(state.workspaces || {}).flatMap(workspace => workspace.tasks), ...(state.archivedTasks || [])]
            .filter(task => (task.conversationId || 'default') === conversationId).sort((a, b) => a.createdAt - b.createdAt);
        return {
            conversation,
            messages: state.messages.filter(item => (item.conversationId || 'default') === conversationId),
            proposals: (state.proposals || []).filter(item => item.conversationId === conversationId),
            runs: (state.runs || []).filter(item => (item.conversationId || 'default') === conversationId),
            tasks
        };
    }

    function createConversation(projectId: string, raw: unknown) {
        const input = z.object({
            requestId: z.string().uuid(),
            title: z.string().trim().min(1).max(80).optional()
        }).parse(raw);
        const state = read(projectId), existing = state.conversations?.find(item => item.id === input.requestId);
        if (existing) return existing;
        if ((state.conversations?.length || 0) >= 100) throw modelError('CONVERSATION_LIMIT', '此项目最多保存100个对话');
        const now = Date.now(), conversation: AgentConversation = {
            id: input.requestId,
            title: input.title || '新对话',
            createdAt: now,
            updatedAt: now
        };
        (state.conversations ||= []).push(conversation);
        persist(state);
        return conversation;
    }

    function renameConversation(projectId: string, conversationId: string, raw: unknown) {
        conversationIdSchema.parse(conversationId);
        const input = z.object({title: z.string().trim().min(1).max(80)}).parse(raw), state = read(projectId),
            conversation = state.conversations?.find(item => item.id === conversationId);
        if (!conversation) throw modelError('CONVERSATION_NOT_FOUND', '对话已不存在', 404);
        if (conversation.title !== input.title) {
            conversation.title = input.title;
            conversation.updatedAt = Date.now();
            if (state.conversation?.id === conversationId) state.conversation.title = input.title;
            persist(state);
        }
        return conversation;
    }

    function refreshCanvasSources(state: AgentState, document: AgentCanvas) {
        const present = new Set<string>();
        for (const node of document.nodes) {
            if (node.data?.agentManaged || !['text', 'image', 'imageGeneration'].includes(node.type)) continue;
            const text = node.type === 'text' ? node.data?.text : undefined,
                url = node.type !== 'text' ? node.data?.url : undefined;
            if (!text && !url) continue;
            const id = 'canvas-ref-' + hash([state.canvasId, node.id]).slice(0, 32),
                existing = state.references.find(ref => ref.id === id);
            present.add(id);
            if (existing?.removedAt && !existing.sourceMissing) continue;
            const sourceRevision = hash([text || '', url || '']);
            if (existing?.explicitOnly) {
                if (existing.sourceRevision === sourceRevision) {
                    existing.removedAt = undefined;
                    existing.sourceMissing = undefined;
                    existing.sourceChanged = undefined;
                } else {
                    existing.sourceMissing = undefined;
                    existing.sourceChanged = true;
                }
                continue;
            }
            const source: AgentReference = {
                id,
                name: node.data.label || node.id,
                kind: node.type === 'text' ? 'text' : 'image',
                url: url || '',
                text,
                sourceRevision,
                sourceCanvasId: state.canvasId,
                sourceNodeId: node.id
            };
            if (existing) Object.assign(existing, source, {
                removedAt: undefined,
                sourceMissing: undefined
            }); else state.references.push(source);
        }
        for (const source of state.references) if (source.sourceCanvasId === state.canvasId && !present.has(source.id) && !source.removedAt) {
            source.removedAt = Date.now();
            source.sourceMissing = true;
            source.sourceChanged = undefined;
        }
    }

    function projectCanvas(state: AgentState, document: AgentCanvas) {
        const stale = staleTargets(state);
        const production = d.production.read(project(state.projectId));
        const ownsFilm = production?.canvasId === state.canvasId && (!production.canvasScope || production.canvasScope.mergeNodeId === agentNodeId('film', 'root'));
        const output: AgentCanvas = agentCanvas(state, document, ownsFilm ? d.production.summary(project(state.projectId)) || undefined : undefined, stale);
        if (state.canvasMode === 'canvas') output.meta = {
            ...output.meta,
            agentProject: document.meta?.agentProject || false,
            assistantCanvas: true
        };
        return output;
    }

    function staleTargets(state: AgentState) {
        const stale = new Set<string>();
        const visit = (kind: AgentTask['kind'], targetId: string) => {
            const selected = selectedTask(state, kind, targetId);
            if (!selected) return;
            try {
                const prepared = taskInput(state, kind, targetId);
                if (!prepared.locked && !prepared.adopted && !taskMatches(state, selected, prepared.signature)) stale.add(kind + ':' + targetId);
            } catch {
                stale.add(kind + ':' + targetId);
            }
        };
        for (const asset of state.artifacts.assets) {
            visit('asset', asset.id);
            if (reviewNeedsChanges(asset.review, asset.adoptedReferenceId ? 'adopted:' + asset.adoptedReferenceId : selectedTask(state, 'asset', asset.id)?.id)) stale.add('asset:' + asset.id);
        }
        for (let i = 0; i < state.artifacts.assets.length; i++) for (const asset of state.artifacts.assets) if (!asset.locked && !asset.adoptedReferenceId && asset.parentId && stale.has('asset:' + asset.parentId)) stale.add('asset:' + asset.id);
        for (const shot of state.artifacts.shots) {
            visit('image', shot.id);
            visit('video', shot.id);
            if (reviewNeedsChanges(shot.imageReview, selectedTask(state, 'image', shot.id)?.id)) stale.add('image:' + shot.id);
            if (reviewNeedsChanges(shot.review, selectedTask(state, 'video', shot.id)?.id)) stale.add('video:' + shot.id);
            if (!shot.locked && shot.assetIds.some(id => stale.has('asset:' + id))) stale.add('image:' + shot.id);
            if (!shot.locked && stale.has('image:' + shot.id)) stale.add('video:' + shot.id);
        }
        if (state.filmNeedsUpdate || state.artifacts.shots.some(shot => stale.has('video:' + shot.id)) || state.run?.filmSignature && state.run.filmSignature !== filmSignature(state)) stale.add('film:root');
        return stale;
    }

    function selectedVersion(state: AgentState, kind: AgentTask['kind'], targetId: string) {
        return selectedTask(state, kind, targetId);
    }

    function uncertainTarget(state: AgentState, kind: AgentTask['kind'], targetId: string) {
        return state.tasks.some(task => task.kind === kind && task.targetId === targetId && ['submission_unknown', 'submitting'].includes(d.media.findByRequestId(task.requestId)?.status || task.status));
    }

    function batchPlan(state: AgentState, kind: 'image' | 'video', targetIds: string[]) {
        const unique = [...new Set(targetIds)], stale = staleTargets(state);
        if (unique.length !== targetIds.length) throw modelError('AGENT_BATCH_DUPLICATE', '批量目标不能重复', 400);
        const targets = unique.map(targetId => {
            const shot = state.artifacts.shots.find(item => item.id === targetId);
            if (!shot) throw modelError('TARGET_NOT_FOUND', `镜头 ${targetId} 已不存在`, 404);
            const key = kind + ':' + targetId, locked = !!shot.locked,
                selected = selectedVersion(state, kind, targetId);
            const uncertain = uncertainTarget(state, kind, targetId);
            const dependencyError = !state.settings.useImages ? undefined : kind === 'image'
                ? shot.assetIds.find(assetId => !taskCurrent(state, 'asset', assetId))
                : !taskCurrent(state, 'image', targetId) ? targetId : undefined;
            const needsUpdate = stale.has(key), current = taskCurrent(state, kind, targetId);
            return {
                targetId, title: shot.title, locked, uncertain, selectedTaskId: selected?.id, needsUpdate, current,
                dependencyError: dependencyError ? kind === 'image' ? '上游资产未完成或已过期' : '分镜图未完成或已过期' : undefined,
                impact: kind === 'image' ? ['此镜头视频待更新', '已合成成片待更新'] : ['已合成成片待更新'],
                action: locked ? 'locked' as const : uncertain ? 'uncertain' as const : dependencyError ? 'blocked' as const : current ? 'reuse' as const : 'generate' as const
            };
        });
        const blocked = targets.filter(target => ['locked', 'uncertain', 'blocked'].includes(target.action));
        const generateCount = targets.filter(target => target.action === 'generate').length,
            limitExceeded = generateCount > state.settings.maxTasks;
        return {
            revision: state.revision,
            canvasId: state.canvasId,
            kind,
            targetIds: unique,
            targets,
            canApply: blocked.length === 0 && !limitExceeded,
            generateCount,
            reuseCount: targets.filter(target => target.action === 'reuse').length,
            maxTasks: state.settings.maxTasks,
            limitExceeded
        };
    }

    function previewBatch(projectId: string, raw: unknown) {
        const input = z.object({
            revision: z.number().int(),
            canvasId: id,
            kind: z.enum(['image', 'video']),
            targetIds: z.array(id).min(1).max(80)
        }).parse(raw), root = read(projectId);
        assertRevision(root, input.revision);
        canvasFor(projectId, input.canvasId);
        const state = input.canvasId === root.canvasId ? root : {...root, ...(root.workspaces?.[input.canvasId] || emptyWorkspace(projectId, input.canvasId))};
        return batchPlan(state, input.kind, input.targetIds);
    }

    function assertRevision(state: AgentState, revision: number) {
        if (revision !== state.revision) throw modelError('AGENT_CONFLICT', '工程已更新，请刷新后再修改；当前输入已保留', 409);
    }

    function validate(state: AgentState) {
        const {assets, shots} = state.artifacts;
        if (new Set(assets.map(a => a.id)).size !== assets.length || new Set(shots.map(s => s.id)).size !== shots.length) throw modelError('REFERENCE_INVALID', '资产和镜头 ID 必须唯一');
        const image = (refId: string) => state.references.some(r => r.id === refId && r.kind === 'image' && !r.removedAt);
        for (const asset of assets) {
            if (asset.referenceIds.some(r => !image(r)) || asset.adoptedReferenceId && !image(asset.adoptedReferenceId)) throw modelError('REFERENCE_INVALID', `资产「${asset.title}」引用不存在`);
            const chain = new Set([asset.id]);
            let parentId = asset.parentId;
            while (parentId) {
                const parent = assets.find(a => a.id === parentId);
                if (!parent || chain.has(parentId)) throw modelError('REFERENCE_INVALID', '资产依赖缺失或成环');
                chain.add(parentId);
                parentId = parent.parentId;
            }
        }
        for (const shot of shots) if (shot.referenceIds.some(r => !image(r)) || shot.assetIds.some(id => !assets.some(a => a.id === id))) throw modelError('REFERENCE_INVALID', `镜头「${shot.title}」引用不存在`);
        const issue = assetWorkflowIssues(state.artifacts)[0];
        if (issue) throw modelError('REFERENCE_INVALID', `${issue.title}：${issue.message}`);
    }

    function validateOrdinaryAssets(state: AgentState) {
        const document = documentFor(state.projectId, state.canvasId);
        for (const node of document.nodes) {
            if (node.data?.agentManaged) continue;
            const binding = nodeAssetBinding(document.nodes, node.id);
            const issue = shotAssetIssues(state.artifacts, binding)[0];
            if (issue) throw modelError('REFERENCE_INVALID', '普通镜头「' + (node.data.label || node.id) + '」：' + issue + '；请先修改该镜头的绑定');
        }
    }

    function attachments(state: AgentState, ids: string[]) {
        const files = d.attachments.load(ids),
            materialized = d.attachments.materialize(files, project(state.projectId), state.canvasId);
        for (const ref of materialized) {
            const existing = state.references.find(item => item.id === ref.id);
            if (existing) {
                existing.removedAt = undefined;
                continue;
            }
            const file = files.find(file => file.id === ref.id)!;
            state.references.push({
                id: ref.id,
                name: ref.name,
                kind: ref.kind,
                url: ref.url,
                text: file.text,
                mimeType: file.mimeType
            });
        }
    }

    function create(raw: unknown) {
        const input = z.object({
            requestId: z.string().uuid(),
            name: z.string().trim().min(1).max(120),
            directory: z.string().trim().min(1),
            prompt: z.string().max(12000),
            attachmentIds: attachmentIdsSchema.default([]),
            settings: agentSettingsSchema.default(agentSettingsSchema.parse(defaults))
        }).parse(raw);
        if (!input.prompt.trim() && !input.attachmentIds.length) throw modelError('INPUT_REQUIRED', '请描述需求或添加附件');
        const fingerprint = hash(input),
            existing = d.db.query('SELECT * FROM agent_creations WHERE requestId=?').get(input.requestId) as {
                fingerprint: string;
                projectId: string
            } | null;
        if (existing) {
            if (existing.fingerprint !== fingerprint) throw modelError('IDEMPOTENCY_CONFLICT', '此请求已用于其他创作', 409);
            return creationResult(read(existing.projectId));
        }
        d.attachments.prepare(input.attachmentIds, input.prompt, undefined, input.settings.useImages);
        selectAgentModel(d.store, 'text', {override: input.settings.text});
        const {project: p, canvas} = d.create(input.name, input.directory);
        const state: AgentState = {
            version: 1,
            projectId: p.id,
            canvasId: canvas.id,
            revision: 0,
            settings: input.settings,
            assistantVersion: 1,
            conversation: {id: 'default', title: '默认对话'},
            conversations: [{id: 'default', title: '默认对话', createdAt: Date.now(), updatedAt: Date.now()}],
            canvasMode: 'managed',
            canvasPublished: (input.settings.executionMode || input.settings.mode) === 'auto',
            workspaces: {},
            proposals: [],
            runs: [],
            artifacts: agentArtifactsSchema.parse({title: input.name, script: '', shots: []}),
            references: [],
            messages: [],
            tasks: [],
            selections: {},
            updatedAt: Date.now()
        };
        attachments(state, input.attachmentIds);
        sync(state);
        const message = input.prompt.trim() || '请根据附件整理制作目标、素材与分镜，并完成附件明确要求的作品。目标不明确时先询问。';
        register(state, input.requestId, message, input.attachmentIds);
        save(state);
        d.db.query('INSERT INTO agent_creations VALUES(?,?,?)').run(input.requestId, fingerprint, p.id);
        schedule(p.id);
        return creationResult(state);
    }

    function creationResult(state: AgentState) {
        return {
            ...project(state.projectId),
            agent: true,
            firstCanvas: {id: state.canvasId, name: d.canvas(state.canvasId)!.name}
        };
    }

    async function addFileReference(projectId: string, raw: unknown) {
        const input = z.object({
            path: z.string().trim().min(1).max(2048),
            name: z.string().trim().max(200).optional()
        }).parse(raw), state = read(projectId), p = project(projectId);
        if (isProjectSystemPath(input.path)) throw modelError('REFERENCE_INVALID', '工程系统文件不能作为助手资料引用', 400);
        const file = await projectFileTarget(p, input.path), kind = projectFileKind(file.path);
        if (!file.info?.isFile() || !['text', 'markdown', 'image'].includes(kind || '')) throw modelError('REFERENCE_INVALID', '仅支持文本、Markdown 和图片文件作为助手资料', 400);
        if (kind === 'image' && !/\.(png|jpe?g|webp|gif|avif|bmp)$/i.test(file.path)) throw modelError('REFERENCE_INVALID', '此图片格式暂不能作为模型参考', 415);
        const bytes = await projectFileBytes(file.absolute), sourceRevision = contentHash(bytes),
            referenceId = state.references.find(item => item.sourcePath === file.path)?.id || 'file-ref-' + hash(file.path).slice(0, 32);
        const current = state.references.find(item => item.id === referenceId);
        const filename = file.path.split('/').at(-1) || 'reference.png';
        const snapshotPath = kind === 'image' && (!current || current.sourceRevision !== sourceRevision || !current.url.includes('/assets?path=')) ? await writeProjectAsset(p.directory, 'assistant', 'file-reference', filename, bytes) : undefined;
        const url = kind === 'image' ? (snapshotPath ? '/api/projects/' + encodeURIComponent(projectId) + '/assets?path=' + encodeURIComponent(snapshotPath) : current!.url) : '/api/projects/' + encodeURIComponent(projectId) + '/files/content?path=' + encodeURIComponent(file.path);
        const ref: AgentReference = {
            id: referenceId,
            name: input.name || file.path.split('/').at(-1) || file.path,
            kind: kind === 'image' ? 'image' : 'text',
            url,
            text: kind === 'image' ? undefined : bytes.toString('utf8'),
            mimeType: kind === 'image' ? 'image/' + (file.path.split('.').at(-1) || 'png') : 'text/plain',
            sourcePath: file.path,
            sourceRevision,
            explicitOnly: true
        };
        if (current) Object.assign(current, ref, {
            removedAt: undefined,
            sourceMissing: undefined,
            sourceChanged: undefined
        }); else state.references.push(ref);
        persist(state);
        return ref;
    }

    async function refreshFileReference(projectId: string, referenceId: string) {
        const state = read(projectId), ref = state.references.find(item => item.id === referenceId);
        if (!ref?.sourcePath) throw modelError('REFERENCE_NOT_FOUND', '文件引用不存在', 404);
        return addFileReference(projectId, {path: ref.sourcePath, name: ref.name});
    }

    async function moveFileReferences(projectId: string, raw: unknown) {
        const input = z.object({oldPath: z.string().min(1).max(2048), path: z.string().min(1).max(2048)}).parse(raw),
            state = read(projectId), p = project(projectId);
        const affected = state.references.filter(ref => ref.sourcePath && (ref.sourcePath === input.oldPath || ref.sourcePath.startsWith(input.oldPath + '/')));
        const updates = await Promise.all(affected.map(async ref => {
            const nextPath = input.path + ref.sourcePath!.slice(input.oldPath.length),
                target = await projectFileTarget(p, nextPath);
            if (!target.info?.isFile() || contentHash(await projectFileBytes(target.absolute)) !== ref.sourceRevision) throw modelError('REFERENCE_CHANGED', `「${ref.name}」移动后的内容已变化，请重新加入引用`, 409);
            return {ref, nextPath};
        }));
        for (const {ref, nextPath} of updates) {
            ref.sourcePath = nextPath;
            ref.name = nextPath.split('/').at(-1) || ref.name;
            ref.sourceMissing = undefined;
            if (ref.kind === 'text') ref.url = '/api/projects/' + encodeURIComponent(projectId) + '/files/content?path=' + encodeURIComponent(nextPath);
        }
        if (updates.length) persist(state);
        return updates.map(({ref}) => ref);
    }

    function markFileReferencesMissing(projectId: string, raw: unknown) {
        const input = z.object({path: z.string().min(1).max(2048)}).parse(raw), state = read(projectId);
        const affected = state.references.filter(ref => ref.sourcePath && (ref.sourcePath === input.path || ref.sourcePath.startsWith(input.path + '/')));
        for (const ref of affected) ref.sourceMissing = true;
        if (affected.length) persist(state);
        return affected.map(ref => ref.id);
    }

    function restoreReferenceSnapshot(projectId: string, raw: unknown) {
        const input = z.object({messageId: id, referenceId: id}).parse(raw), state = read(projectId);
        const snapshot = state.messages.find(message => message.id === input.messageId)?.referenceSnapshots?.find(ref => ref.id === input.referenceId);
        if (!snapshot) throw modelError('REFERENCE_NOT_FOUND', '历史引用快照不存在', 404);
        const ref: AgentReference = {
            ...structuredClone(snapshot), id: 'snapshot-ref-' + randomUUID(), name: snapshot.name + '（历史版本）',
            sourcePath: undefined, sourceCanvasId: undefined, sourceNodeId: undefined, explicitOnly: true
        };
        state.references.push(ref);
        persist(state);
        return ref;
    }

    async function addNodeReference(projectId: string, raw: unknown) {
        const input = z.object({canvasId: id, nodeId: id}).parse(raw),
            document = documentFor(projectId, input.canvasId);
        const node = document.nodes.find(item => item.id === input.nodeId);
        if (!node || node.data?.agentManaged || !['text', 'image', 'imageGeneration'].includes(node.type)) throw modelError('REFERENCE_NOT_FOUND', '此画布节点不能作为助手资料', 404);
        const text = node.type === 'text' ? node.data?.text : undefined,
            url = node.type === 'text' ? '' : node.data?.url;
        if (typeof text !== 'string' && typeof url !== 'string') throw modelError('REFERENCE_INVALID', '节点没有可读取的文字或图片', 400);
        const state = read(projectId), referenceId = 'canvas-ref-' + hash([input.canvasId, input.nodeId]).slice(0, 32);
        let snapshotUrl = url || '';
        if (node.type !== 'text') {
            const image = await d.readReference(projectId, {
                url: snapshotUrl,
                name: String(node.data?.label || input.nodeId)
            });
            const assetPath = await writeProjectAsset(project(projectId).directory, 'assistant', 'node-reference', image.name || 'reference.png', image.content);
            snapshotUrl = '/api/projects/' + encodeURIComponent(projectId) + '/assets?path=' + encodeURIComponent(assetPath);
        }
        const ref: AgentReference = {
            id: referenceId,
            name: String(node.data?.label || input.nodeId),
            kind: node.type === 'text' ? 'text' : 'image',
            url: snapshotUrl,
            text,
            sourceCanvasId: input.canvasId,
            sourceNodeId: input.nodeId,
            sourceRevision: hash([text || '', url || '']),
            explicitOnly: true
        };
        const current = state.references.find(item => item.id === referenceId);
        if (current) Object.assign(current, ref, {
            removedAt: undefined,
            sourceMissing: undefined,
            sourceChanged: undefined
        }); else state.references.push(ref);
        persist(state);
        return ref;
    }

    function register(state: AgentState, requestId: string, message: string, attachmentIds: string[] = [], scopeShotId?: string, referenceIds: string[] = [], inputSignature?: string, conversationId = 'default', referenceSnapshots: AgentReferenceSnapshot[] = []) {
        const canvasId = state.canvasId;
        state.messages.push({
            id: requestId,
            role: 'user',
            text: message,
            attachmentIds,
            referenceIds,
            inputSignature,
            scope: scopeShotId,
            createdAt: Date.now(),
            conversationId,
            canvasId,
            referenceSnapshots
        });
        const conversation = state.conversations?.find(item => item.id === conversationId);
        if (conversation) conversation.updatedAt = Date.now();
        const document = documentFor(state.projectId, canvasId),
            executionMode = state.settings.executionMode || state.settings.mode;
        state.run = {
            id: requestId,
            status: 'queued',
            controlRevision: (state.run?.controlRevision || 0) + 1,
            phase: 'planning',
            goal: state.run?.goal || 'plan',
            message,
            scopeShotId,
            attachmentIds,
            referenceIds,
            startedAt: Date.now(),
            attemptStartedAt: Date.now(),
            taskCount: 0,
            planned: false,
            toolDriven: true,
            conversationId,
            canvasId,
            executionMode,
            referenceSnapshots,
            settings: {
                ...structuredClone(state.settings),
                mode: executionMode === 'staged' ? 'staged' : state.settings.mode
            },
            canvasRevision: assistantCanvasRevision(document),
            canvasContext: readAssistantCanvas(document, canvasFor(state.projectId, canvasId).name)
        };
    }

    async function send(projectId: string, raw: unknown) {
        const input = z.object({
            requestId: z.string().uuid(),
            revision: z.number().int(),
            canvasId: id.optional(),
            conversationId: conversationIdSchema.default('default'),
            settings: agentSettingsSchema.optional(),
            message: z.string().trim().max(12000).default(''),
            attachmentIds: attachmentIdsSchema.default([]),
            referenceIds: refs,
            referenceVersions: z.record(id, z.string().max(128)).optional(),
            scopeShotId: id.optional()
        }).parse(raw);
        if (!input.message && !input.attachmentIds.length && !input.referenceIds.length) throw modelError('INPUT_REQUIRED', '请输入需求、添加附件或选择项目资料');
        const signature = hash({
            message: input.message,
            attachmentIds: input.attachmentIds,
            referenceIds: input.referenceIds,
            referenceVersions: input.referenceVersions,
            scopeShotId: input.scopeShotId,
            canvasId: input.canvasId,
            conversationId: input.conversationId,
            settings: input.settings
        });
        const state = read(projectId), existing = state.messages.find(m => m.id === input.requestId);
        if (existing) {
            if (existing.inputSignature && existing.inputSignature !== signature) throw modelError('IDEMPOTENCY_CONFLICT', '此消息标识已用于不同内容，请重新发送', 409);
            return state;
        }
        if (!state.conversations?.some(item => item.id === input.conversationId)) throw modelError('CONVERSATION_NOT_FOUND', '对话已不存在，请刷新历史列表', 404);
        assertRevision(state, input.revision);
        if (agentRunning(state) || workers.has(projectId)) throw modelError('AGENT_BUSY', '请先暂停当前任务', 409);
        activate(state, input.canvasId || state.canvasId);
        if (input.settings) state.settings = input.settings;
        selectAgentModel(d.store, 'text', {projectId, override: state.settings.text});
        const document = documentFor(projectId, state.canvasId);
        refreshCanvasSources(state, document);
        if (input.scopeShotId && !state.artifacts.shots.some(s => s.id === input.scopeShotId) && !document.nodes.some(node => node.data?.shotId === input.scopeShotId)) throw modelError('SHOT_NOT_FOUND', '镜头不属于本轮画布');
        for (const referenceId of input.referenceIds) {
            const ref = state.references.find(item => item.id === referenceId);
            if (ref?.sourceMissing) throw modelError('REFERENCE_MISSING', `「${ref.name}」来源已移动或删除，请重新选择`, 409);
            if (ref?.sourceNodeId && ref.removedAt) throw modelError('REFERENCE_MISSING', `「${ref.name}」来源节点已删除，请重新选择`, 409);
            if (!ref || ref.removedAt) throw modelError('REFERENCE_INVALID', '所选资料不存在或已移除', 409);
        }
        if (input.referenceIds.some(id => state.references.find(r => r.id === id)?.sourceCanvasId && state.references.find(r => r.id === id)?.sourceCanvasId !== state.canvasId)) throw modelError('REFERENCE_INVALID', '节点引用不属于本轮目标画布', 409);
        const selectedReferences = input.referenceIds.map(id => state.references.find(ref => ref.id === id)!);
        for (const ref of selectedReferences) {
            if (ref.sourceRevision && ref.explicitOnly && input.referenceVersions?.[ref.id] !== ref.sourceRevision) throw modelError('REFERENCE_CHANGED', `「${ref.name}」内容版本已变化，请重新加入引用`, 409);
            if (ref.sourceCanvasId && ref.sourceNodeId) {
                const source = documentFor(projectId, ref.sourceCanvasId).nodes.find(node => node.id === ref.sourceNodeId);
                if (!source || source.data?.agentManaged) throw modelError('REFERENCE_MISSING', `「${ref.name}」来源节点已删除，请重新选择`, 409);
                const text = source.type === 'text' ? source.data?.text : undefined,
                    url = source.type === 'text' ? '' : source.data?.url;
                if (hash([text || '', url || '']) !== ref.sourceRevision) throw modelError('REFERENCE_CHANGED', `「${ref.name}」来源节点已修改，请重新加入引用`, 409);
            }
            if (ref.sourcePath) {
                const source = await projectFileTarget(project(projectId), ref.sourcePath).catch(() => {
                    throw modelError('REFERENCE_MISSING', `「${ref.name}」源文件已移动或删除，请在文件工作区重新加入引用`, 409);
                });
                if (contentHash(await projectFileBytes(source.absolute)) !== ref.sourceRevision) throw modelError('REFERENCE_CHANGED', `「${ref.name}」源文件已修改，请刷新引用版本后发送`, 409);
            }
        }
        d.attachments.prepare(input.attachmentIds, input.message, undefined, state.settings.useImages);
        const message = input.message || (input.attachmentIds.length ? '请结合本次附件和已有工程，整理附件中的需求与素材。制作目标不明确时先询问，再继续制作。' : '请重点查看本次选中的项目资料，结合已有工程说明可如何使用；制作目标不明确时先询问。');
        attachments(state, input.attachmentIds);
        const snapshots = selectedReferences.map(ref => ({
            id: ref.id,
            name: ref.name,
            kind: ref.kind,
            url: ref.url,
            text: ref.text,
            mimeType: ref.mimeType,
            sourcePath: ref.sourcePath,
            sourceRevision: ref.sourceRevision,
            sourceCanvasId: ref.sourceCanvasId,
            sourceNodeId: ref.sourceNodeId
        }));
        register(state, input.requestId, message, input.attachmentIds, input.scopeShotId, input.referenceIds, signature, input.conversationId, snapshots);
        agentReferenceContext(state);
        save(state);
        schedule(projectId);
        return state;
    }

    function preserveReviews(proposed: AgentArtifacts, before: AgentArtifacts) {
        for (const asset of proposed.assets) {
            const old = before.assets.find(item => item.id === asset.id);
            asset.review = old?.review;
            asset.reviewHistory = old?.reviewHistory;
        }
        for (const shot of proposed.shots) {
            const old = before.shots.find(item => item.id === shot.id);
            shot.review = old?.review;
            shot.imageReview = old?.imageReview;
            shot.reviewHistory = old?.reviewHistory;
        }
    }

    function artifactContentHash(artifacts: AgentArtifacts) {
        return assistantHash({
            ...artifacts, assets: artifacts.assets.map(({review: _, reviewHistory: __, ...asset}) => asset),
            shots: artifacts.shots.map(({review: _, imageReview: __, reviewHistory: ___, ...shot}) => shot)
        });
    }

    function applyArtifacts(state: AgentState, proposed: AgentArtifacts) {
        const before = state.artifacts;
        preserveReviews(proposed, before);
        if (state.canvasMode === 'canvas') {
            const ordinaryShots = new Set(documentFor(state.projectId, state.canvasId).nodes.filter(node => !node.data?.agentManaged).map(node => node.data?.shotId).filter(Boolean));
            if (proposed.shots.some(shot => ordinaryShots.has(shot.id))) throw modelError('AGENT_SCOPE_VIOLATION', '普通镜头已经存在，请用 canvas_propose 修改原节点，不要复制到托管分镜');
        }
        if (state.run?.scopeShotId) {
            const shot = proposed.shots.find(item => item.id === state.run!.scopeShotId);
            if (!shot) throw modelError('SHOT_NOT_FOUND', '模型没有返回所选镜头');
            const original = before.shots.find(item => item.id === shot.id);
            if (!original) throw modelError('AGENT_SCOPE_VIOLATION', '普通镜头请使用 canvas_propose 修改现有节点');
            if (original.locked && assistantHash(original) !== assistantHash(shot)) throw modelError('TARGET_LOCKED', '所选镜头已锁定');
            const expected = {...before, shots: before.shots.map(item => item.id === shot.id ? shot : item)};
            if (assistantHash(expected) !== assistantHash(proposed)) throw modelError('AGENT_SCOPE_VIOLATION', '本轮只能修改所选镜头，其余工程内容必须保持不变');
            state.artifacts = {
                ...before,
                shots: before.shots.map(item => item.id === shot.id && !item.locked ? shot : item)
            };
        } else {
            state.artifacts = structuredClone(proposed);
            for (const key of ['assets', 'shots'] as const) for (const locked of before[key].filter(item => item.locked)) {
                const index = state.artifacts[key].findIndex(item => item.id === locked.id);
                if (index >= 0) (state.artifacts[key] as any[])[index] = locked; else (state.artifacts[key] as any[]).push(locked);
            }
        }
        validate(state);
        validateOrdinaryAssets(state);
        if (state.artifacts.shots.some(shot => shot.duration > 15 && !before.shots.some(old => old.id === shot.id && old.duration === shot.duration))) throw modelError('REFERENCE_INVALID', '新增镜头不能超过15秒，请拆分长动作');
        // Planning differences are shown in the proposal; enforce delivery rules at export.
        if (hash(before) !== hash(state.artifacts)) state.revision++;
        const ratio = state.artifacts.output.width / state.artifacts.output.height;
        state.settings.ratio = (['16:9', '9:16', '1:1', '4:3', '3:4'] as const).reduce((best, item) => {
            const value = (s: string) => {
                const [a, b] = s.split(':').map(Number);
                return a! / b!;
            };
            return Math.abs(value(item) - ratio) < Math.abs(value(best) - ratio) ? item : best;
        });
        state.settings.imageRatio = state.settings.ratio;
        if (state.run) state.run.settings = structuredClone(state.settings);
    }

    function storeProposal(state: AgentState, details: Pick<AgentProposal, 'kind' | 'goal' | 'artifacts' | 'patches' | 'changes'>, summary: string) {
        const run = state.run!, document = documentFor(state.projectId, state.canvasId);
        if (run.canvasRevision && run.canvasRevision !== assistantCanvasRevision(document)) throw modelError('AGENT_PROPOSAL_STALE', '规划期间画布内容已变化，请重新发送需求', 409);
        if ((state.proposals?.length || 0) >= 128) throw modelError('AGENT_PROPOSAL_LIMIT', '此项目的提案记录已达到上限');
        const proposal: AgentProposal = {
            id: randomUUID(),
            runId: run.id,
            conversationId: run.conversationId || 'default',
            canvasId: state.canvasId,
            scopeShotId: run.scopeShotId,
            status: 'pending',
            createdAt: Date.now(),
            baseArtifacts: artifactContentHash(state.artifacts),
            canvasRevision: assistantCanvasRevision(document),
            settings: structuredClone(run.settings || state.settings), ...details
        };
        (state.proposals ||= []).push(proposal);
        run.status = 'done';
        run.finishedAt = Date.now();
        run.planned = false;
        run.goal = details.goal;
        state.messages.push({
            id: randomUUID(),
            role: 'assistant',
            text: summary,
            proposalId: proposal.id,
            canvasId: state.canvasId,
            conversationId: proposal.conversationId,
            createdAt: Date.now()
        });
        return {revision: state.revision, proposalId: proposal.id, status: 'awaiting_application', applied: false};
    }

    function proposeArtifacts(state: AgentState, artifacts: AgentArtifacts, goal: AgentGoal) {
        const preview = structuredClone(state);
        applyArtifacts(preview, artifacts);
        const changes: AgentProposalChange[] = [];
        for (const key of ['title', 'script', 'characters', 'setting', 'style', 'output'] as const) if (assistantHash(state.artifacts[key]) !== assistantHash(preview.artifacts[key])) changes.push({
            targetId: 'project',
            title: '项目设定',
            field: ({
                title: '名称',
                script: '剧本',
                characters: '人物',
                setting: '场景',
                style: '风格',
                output: '输出规格'
            })[key],
            before: typeof state.artifacts[key] === 'string' ? String(state.artifacts[key]) : JSON.stringify(state.artifacts[key]),
            after: typeof preview.artifacts[key] === 'string' ? String(preview.artifacts[key]) : JSON.stringify(preview.artifacts[key])
        });
        for (const kind of ['assets', 'shots'] as const) {
            const before = new Map(state.artifacts[kind].map(item => [item.id, item])),
                after = new Map(preview.artifacts[kind].map(item => [item.id, item]));
            for (const targetId of new Set([...before.keys(), ...after.keys()])) if (assistantHash(before.get(targetId) || null) !== assistantHash(after.get(targetId) || null)) changes.push({
                targetId,
                title: after.get(targetId)?.title || before.get(targetId)?.title || targetId,
                field: kind === 'shots' ? '镜头内容' : '资产内容',
                before: before.has(targetId) ? JSON.stringify(before.get(targetId), null, 2) : '（新增）',
                after: after.has(targetId) ? JSON.stringify(after.get(targetId), null, 2) : '（移除）'
            });
        }
        const result = storeProposal(state, {
            kind: 'artifacts',
            goal,
            artifacts: preview.artifacts,
            changes
        }, changes.length ? '已整理修改方案，请检查下方对比后应用。' : '工程方案保持不变；可采用当前方案后开始制作。');
        state.proposals!.at(-1)!.settings = structuredClone(preview.settings);
        return result;
    }

    function proposeCanvas(state: AgentState, input: { patches: AgentCanvasPatch[]; summary: string }) {
        const preview = previewCanvasPatches(documentFor(state.projectId, state.canvasId), input.patches, state.run?.scopeShotId, state.artifacts.assets);
        return storeProposal(state, {
            kind: 'canvas',
            goal: 'plan',
            patches: input.patches,
            changes: preview.changes
        }, input.summary + '；请检查修改对比后应用。');
    }

    function applyProposal(projectId: string, raw: unknown) {
        const input = z.object({
            requestId: z.string().uuid(),
            revision: z.number().int(),
            proposalId: id,
            canvasId: id,
            action: z.enum(['apply', 'discard', 'staged', 'auto']).default('apply')
        }).parse(raw);
        const state = read(projectId), proposal = state.proposals?.find(item => item.id === input.proposalId);
        if (!proposal || proposal.canvasId !== input.canvasId) throw modelError('PROPOSAL_NOT_FOUND', '提案不属于目标画布', 404);
        if (proposal.requestId === input.requestId) {
            if (proposal.applyMode !== input.action && !(proposal.status === 'discarded' && input.action === 'discard')) throw modelError('IDEMPOTENCY_CONFLICT', '请求已用于不同操作', 409);
            return get(projectId, input.canvasId);
        }
        if (proposal.status !== 'pending') throw modelError('AGENT_PROPOSAL_CLOSED', '此提案已经处理', 409);
        assertRevision(state, input.revision);
        if (agentRunning(state) || workers.has(projectId) || d.production.isActive(projectId)) throw modelError('AGENT_BUSY', '请先暂停制作再应用方案', 409);
        activate(state, input.canvasId);
        if (input.action === 'discard') {
            proposal.status = 'discarded';
            proposal.requestId = input.requestId;
            persist(state);
            return get(projectId, input.canvasId);
        }
        const document = documentFor(projectId, input.canvasId);
        if (proposal.canvasRevision !== assistantCanvasRevision(document) || ![artifactContentHash(state.artifacts), assistantHash(state.artifacts)].includes(proposal.baseArtifacts)) throw modelError('AGENT_PROPOSAL_STALE', '工程内容已变化，此提案不能直接应用，请重新生成', 409);
        if (proposal.kind === 'canvas' && input.action !== 'apply') throw modelError('AGENT_SCOPE_VIOLATION', '节点修改只应用内容，生成请使用对应节点或发送新的制作需求');
        const backupDirectory = join(project(projectId).directory, '.agent', 'proposal-backups');
        mkdirSync(backupDirectory, {recursive: true});
        if (!existsSync(join(backupDirectory, proposal.id + '.json'))) writeFileSync(join(backupDirectory, proposal.id + '.json'), JSON.stringify(document), {flag: 'wx'});
        state.run = {
            id: input.requestId,
            status: 'done',
            phase: 'planning',
            goal: proposal.goal,
            message: '采用创作方案',
            startedAt: Date.now(),
            finishedAt: Date.now(),
            taskCount: 0,
            planned: true,
            scopeShotId: proposal.scopeShotId,
            canvasId: state.canvasId,
            conversationId: proposal.conversationId,
            executionMode: input.action === 'staged' ? 'staged' : input.action === 'auto' ? 'auto' : 'plan',
            settings: structuredClone(proposal.settings)
        };
        if (proposal.kind === 'canvas') {
            state.revision++;
        } else {
            state.settings = structuredClone(proposal.settings);
            applyArtifacts(state, proposal.artifacts!);
            state.canvasPublished = true;
        }
        proposal.status = 'applied';
        proposal.requestId = input.requestId;
        proposal.appliedAt = Date.now();
        proposal.applyMode = input.action;
        if (input.action === 'staged' || input.action === 'auto') {
            state.settings = {...proposal.settings, executionMode: input.action, mode: input.action};
            state.run.settings = structuredClone(state.settings);
            state.run.status = 'running';
            state.run.phase = 'assets';
            state.run.attemptStartedAt = Date.now();
            state.run.finishedAt = undefined;
            state.run.toolDriven = false;
        }
        if (proposal.kind === 'canvas' && d.canvasService) {
            const preview = previewCanvasPatches(document, proposal.patches!, proposal.scopeShotId, state.artifacts.assets);
            d.canvasService.write(projectId, input.canvasId, preview.document, {commandId: input.requestId, expectedDocumentRevision: document.meta?.writeCommit?.documentRevision || 0}, 'agent.proposal', {type: 'agent-state', state});
        } else if (proposal.kind === 'canvas') {
            writeCanvasDocument(canvasFor(projectId, input.canvasId).file, previewCanvasPatches(document, proposal.patches!, proposal.scopeShotId, state.artifacts.assets).document);
            persist(state);
        } else save(state, true);
        if (input.action === 'staged' || input.action === 'auto') schedule(projectId);
        return get(projectId, input.canvasId);
    }

    async function plan(projectId: string, signal: AbortSignal) {
        let state = read(projectId);
        const run = state.run!;
        run.toolDriven = true;
        run.status = 'planning';
        run.attemptId ||= randomUUID();
        run.skillReads = [];
        save(state);
        const references = agentReferenceContext(state), {sources, images} = references;
        const selected = selectAgentChatModel(d.store, {
            projectId,
            override: state.settings.text,
            imageCount: images.length,
            mode: state.settings.imageUnderstanding
        });
        const inputNote = [selected.inputNote, references.omittedImages.length ? `本次优先使用新增与选中的图片，另有 ${references.omittedImages.length} 张项目图片未传入本轮视觉输入；可选中它们后继续。` : undefined].filter(Boolean).join('\n') || undefined;
        const requestMessage = state.messages.find(message => message.id === run.id);
        if (requestMessage && inputNote) {
            requestMessage.inputNote = inputNote;
            persist(state);
        }
        const payload: TextImage[] = [];
        if (selected.useVision) for (const ref of images) {
            signal.throwIfAborted();
            const file = await d.readReference(projectId, ref);
            const mimeType = file.content[0] === 0xff && file.content[1] === 0xd8 ? 'image/jpeg' : file.content.subarray(8, 12).toString() === 'WEBP' ? 'image/webp' : ref.mimeType || 'image/png';
            payload.push({mimeType, data: file.content.toString('base64')});
        }
        const actions = createAgentActions({
            projectId,
            runId: run.id,
            read: () => read(projectId),
            persist,
            save,
            apply: (current, artifacts) => {
                applyArtifacts(current, artifacts);
                current.canvasPublished = true;
                if (selected.useVision) for (const ref of current.references) if (images.some(image => image.id === ref.id)) ref.observed = true;
            },
            propose: proposeArtifacts,
            proposeCanvas,
            current: taskCurrent,
            preflight,
            prepareGenerate: orderBatch,
            generate: (kind, ids, signal) => generateBatch(projectId, kind, ids, signal),
            merge: signal => mergeAgentFilm(projectId, signal),
            film: current => current.run?.filmSignature === filmSignature(current) && current.run.filmCreatedAt === d.production.read(project(projectId))?.createdAt && current.artifacts.shots.every(shot => taskCurrent(current, 'video', shot.id)) ? d.production.summary(project(projectId)) : undefined,
            modelName: selected.model.model.displayName,
            inputNote
        });
        const runtime = createProjectAgentRuntime({
            projectId, runId: run.id, signal, actions, readProject: () => read(projectId), record: event => {
                const latest = read(projectId);
                appendAgentRuntimeEvent(latest, event);
                persist(latest);
            }, onSkillRead: reads => {
                const latest = read(projectId);
                if (latest.run?.id !== run.id) throw modelError('AGENT_CONFLICT', '规划任务已变化', 409);
                latest.run.skillReads = reads;
                persist(latest);
            }
        });
        const referenceText = sources.filter(r => r.kind === 'text').map(r => ({id: r.id, name: r.name, text: r.text}));
        const context = {
            projectId,
            canvasId: state.canvasId,
            revision: state.revision,
            settings: state.settings,
            artifacts: state.artifacts,
            executionMode: run.executionMode || state.settings.mode,
            canvasContext: run.canvasContext,
            references: state.references.filter(r => !r.removedAt).map(({id, name, kind, assetId}) => ({
                id,
                name,
                kind,
                assetId
            })),
            currentInput: {attachmentIds: references.attachmentIds, referenceIds: references.referenceIds},
            recentRemovals: (state.removals || []).slice(-20).map(({targets, createdAt}) => ({targets, createdAt})),
            message: run.message,
            scopeShotId: run.scopeShotId,
            previousGoal: run.goal,
            referenceText,
            run: {
                id: run.id,
                goal: run.goal,
                planned: run.planned,
                checkpoints: run.checkpoints || [],
                operations: run.operations || []
            },
            imageInput: {
                observedIds: selected.useVision ? images.map(r => r.id) : [],
                referenceOnlyIds: references.allImages.filter(r => !selected.useVision || !images.some(image => image.id === r.id)).map(r => r.id),
                omittedIds: references.omittedImages.map(r => r.id),
                disabled: !state.settings.useImages
            },
            history: (() => {
                const previous = state.messages.filter(m => m.id !== run.id && !m.errorCode && (m.conversationId || 'default') === (run.conversationId || 'default'));
                return [...(previous.length > 12 ? [{
                    role: 'system',
                    text: `此对话较早的 ${previous.length - 12} 条消息未包含在本轮上下文中；若需要依赖早期约束，请向用户核实。`
                }] : []), ...previous.slice(-12).map(({role, text}) => ({role, text}))];
            })()
        };
        if (JSON.stringify(context).length > 180000) throw modelError('CONTEXT_TOO_LONG', '项目文字超过本次模型上下文限制，请精简资料后重试；原文仍保留在画布中');
        const resultSchema = z.object({
            reply: z.string().trim().min(1).max(12000),
            goal: goalSchema.default('plan'),
            artifacts: agentArtifactsSchema.nullish()
        });
        const release = d.store.lockText(selected.model.provider.id);
        let result: z.infer<typeof resultSchema>;
        try {
            result = await runAgentPlanningLoop({
                model: selected.model,
                runtime,
                input: context,
                images: payload,
                attemptId: run.attemptId,
                signal,
                timeoutMs: state.settings.textTimeoutSeconds * 1000,
                validate: raw => {
                    const parsed = resultSchema.parse(raw);
                    if (parsed.artifacts) {
                        runtime.assertPlanningContext();
                        throw modelError('AGENT_WRITE_REQUIRED', '请用 project_update 保存工程，不在最终回复中代替工具写入');
                    }
                    if (read(projectId).run!.operations?.some(item => item.status === 'done')) throw modelError('AGENT_DELIVERY_REQUIRED', '请用 stage_deliver 校验并交付当前阶段');
                    return parsed;
                },
                requiresProject: () => false,
                onYield: () => ({
                    reply: read(projectId).messages.at(-1)?.text || '阶段已提交',
                    goal: read(projectId).run!.goal,
                    artifacts: null
                }),
                onProgress: progress => {
                    const latest = read(projectId);
                    if (latest.run?.id !== run.id) throw modelError('AGENT_CONFLICT', '规划任务已变化', 409);
                    latest.run.loop = progress;
                    persist(latest);
                }
            });
        } finally {
            release();
        }
        signal.throwIfAborted();
        state = read(projectId);
        if (['paused', 'done'].includes(state.run!.status)) return;
        if (selected.useVision) for (const ref of state.references) if (images.some(image => image.id === ref.id)) ref.observed = true;
        state.messages.push({
            id: randomUUID(),
            role: 'assistant',
            text: result.reply,
            modelName: selected.model.model.displayName,
            inputNote,
            createdAt: Date.now(),
            canvasId: run.canvasId || state.canvasId,
            conversationId: run.conversationId || 'default'
        });
        state.run!.planned = true;
        state.run!.goal = 'plan';
        save(state);
        finish(projectId);
    }

    function assetReference(state: AgentState, assetId: string): AgentReference | undefined {
        const asset = state.artifacts.assets.find(a => a.id === assetId)!;
        if (asset.adoptedReferenceId) {
            const reference = state.references.find(r => r.id === asset.adoptedReferenceId);
            return reference ? {...reference, assetId} : undefined;
        }
        const task = selectedTask(state, 'asset', assetId);
        return task?.url ? {
            id: 'generated:' + task.id,
            name: asset.title,
            kind: 'image',
            url: task.url,
            assetId,
            jobId: task.jobId
        } : undefined;
    }

    function canvasWorkspace(projectId: string, canvasId: string): AgentState | undefined {
        if (!hasAssistant(projectId)) return;
        const root = read(projectId);
        return root.canvasId === canvasId ? root : {...root, ...(root.workspaces?.[canvasId] || emptyWorkspace(projectId, canvasId))};
    }

    function canvasAssetSnapshot(state: AgentState, document: AgentCanvas, nodeId: string) {
        const binding = nodeAssetBinding(document.nodes, nodeId), issues = shotAssetIssues(state.artifacts, binding);
        const assets: CanvasAssetSnapshot['assets'] = [], references: CanvasAssetSnapshot['references'] = [];
        for (const id of binding.assetIds) {
            const asset = state.artifacts.assets.find(item => item.id === id);
            if (!asset) continue;
            const reference = assetReference(state, id);
            if (!reference || reference.removedAt || reference.sourceMissing) issues.push('资产「' + asset.title + '」没有可用的采用图片');
            if (!taskCurrent(state, 'asset', id)) issues.push('资产「' + asset.title + '」未完成、已过期或需要修改');
            if (!reference) continue;
            const versionId = asset.adoptedReferenceId ? 'adopted:' + asset.adoptedReferenceId : selectedTask(state, 'asset', id)!.id;
            assets.push({id, title: asset.title, kind: asset.kind, versionId, url: reference.url});
            const prior = references.find(item => item.url === reference.url), role = assetRole(asset.kind);
            if (prior) {
                prior.assetIds.push(id);
                if (!prior.role.split('、').includes(role)) prior.role += '、' + role;
            } else references.push({url: reference.url, name: asset.title, role, assetIds: [id]});
        }
        const signature = assistantHash({
            shotId: document.nodes.find(node => node.id === nodeId)?.data.shotId,
            binding,
            assets,
            issues,
            settings: binding.assetIds.map(id => {
                const asset = state.artifacts.assets.find(item => item.id === id);
                return asset && {id, parentId: asset.parentId, prompt: assetProductionPrompt(asset)};
            })
        });
        const snapshot: CanvasAssetSnapshot = {...binding, assets, references, signature};
        return {snapshot, issues, prompt: bindingPrompt(state.artifacts.assets, binding)};
    }

    function ordinaryOutputSnapshot(projectId: string, canvasId: string, node: AgentCanvas['nodes'][number]): CanvasAssetSnapshot | undefined {
        const data = node.data;
        const version = node.type === 'videoGeneration' ? data.videoVersions?.find((item: any) => item.id === data.selectedVideoVersionId || item.url === data.url) : undefined;
        const id = node.type === 'image' ? data.sourceImageJobId : node.type === 'videoGeneration' ? (version?.jobId || version?.id) : undefined;
        if (id) {
            const job = d.store.findJob(String(id)) as any;
            if (job?.projectId === projectId && job.canvasId === canvasId && job.assets?.some((asset: any) => asset.url === data.url)) return job.inputSnapshot?.assetBindingSnapshot;
        }
        if (node.type === 'imageGeneration') {
            const selected = data.selectedImageAssetId;
            const rows = d.store.db.query("SELECT id FROM model_jobs WHERE nodeId=? AND json_extract(data,'$.projectId')=? AND json_extract(data,'$.canvasId')=? ORDER BY rowid DESC").all(node.id, projectId, canvasId) as {
                id: string
            }[];
            for (const row of rows) {
                const job = d.store.findJob(row.id) as any;
                if (job?.assets?.some((asset: any) => asset.url === data.url && (!selected || asset.assetId === selected))) return job.inputSnapshot?.assetBindingSnapshot;
            }
        }
    }

    function currentStoryboard(projectId: string, canvasId: string, document: AgentCanvas, nodeId: string, snapshot: CanvasAssetSnapshot, firstFrameUrl?: string) {
        const node = document.nodes.find(item => item.id === nodeId)!;
        const images = canvasInputs(document.nodes, document.edges, nodeId).filter(ref => ref.kind === 'image');
        const first = images[0];
        const source = document.nodes.find(item => item.id === first?.sourceId);
        const adopted = source && ordinaryOutputSnapshot(projectId, canvasId, source);
        if (!first?.url || first.url !== firstFrameUrl || !source || !adopted || adopted.signature !== snapshot.signature)
            throw modelError('STORYBOARD_REQUIRED', '请先生成并采用本镜当前资产的分镜图，再连接为视频首帧；人物和视图先参与分镜图合成', 409);
        if (first.fixed && node.data.referenceImageSourceUrl !== source.data.url) throw modelError('STORYBOARD_CHANGED', '固定首帧对应的分镜图已变化，请重新固定或使用当前分镜图', 409);
        snapshot.storyboard = {
            nodeId: source.id,
            url: first.url,
            versionId: String(source.data.selectedImageAssetId || source.data.sourceImageAssetId || source.data.url)
        };
        const tail = images[1];
        if (tail) {
            const tailSource = document.nodes.find(item => item.id === tail.sourceId);
            const tailAdopted = tailSource && ordinaryOutputSnapshot(projectId, canvasId, tailSource);
            if (!tail.url || !tailSource || !tailAdopted || tailAdopted.signature !== snapshot.signature)
                throw modelError('TAIL_FRAME_CHANGED', '视频尾帧不是本镜当前资产生成并采用的分镜图，请更新尾帧后再制作', 409);
            snapshot.tailFrame = {
                nodeId: tailSource.id,
                url: tail.url,
                versionId: String(tailSource.data.selectedImageAssetId || tailSource.data.sourceImageAssetId || tailSource.data.url)
            };
            snapshot.signature = assistantHash({assets: snapshot.signature, tailFrame: snapshot.tailFrame});
        }
        return snapshot.signature;
    }

    function resolveCanvasMedia(input: MediaJobInput, document: AgentCanvas): MediaJobInput {
        const node = document.nodes.find(item => item.id === input.nodeId);
        if (!node || node.data?.agentManaged) return input;
        const binding = nodeAssetBinding(document.nodes, node.id);
        if (!binding.assetIds.length && !binding.characterLooks?.length) return input;
        const state = canvasWorkspace(input.projectId, input.canvasId);
        if (!state) throw modelError('REFERENCE_INVALID', '请先在创作助手中建立本画布的资产');
        const prepared = canvasAssetSnapshot(state, document, node.id);
        if (prepared.issues.length) throw modelError('REFERENCE_NOT_READY', prepared.issues.join('；'), 409);
        const snapshot = prepared.snapshot;
        const referenceRoles = input.taskType === 'image' ? [...(input.images || []), ...snapshot.references.map(ref => ({
            url: ref.url,
            name: ref.name
        }))]
            .filter((ref, index, all) => all.findIndex(item => item.url === ref.url) === index)
            .map((ref, index) => `第${index + 1}张参考图「${ref.name || '画布图片'}」：${snapshot.references.find(item => item.url === ref.url)?.role || '画布构图参考'}。`) : [];
        const prompt = [input.prompt, ...prepared.prompt, ...(referenceRoles.length ? ['参考图按以下顺序输入；请按各自用途保持人物身份、服装与视角一致，避免照搬设定图版式：', ...referenceRoles] : [])].filter(Boolean).join('\n');
        if (prompt.length > 12000) throw modelError('PROMPT_REQUIRED', '组合资产设定后的提示词超过 12000 字符');
        if (input.taskType === 'image') {
            const images = [...new Map([...(input.images || []), ...snapshot.references.map(ref => ({
                url: ref.url,
                name: ref.name
            }))].map(ref => [ref.url, ref])).values()];
            return {...input, prompt, images, assetBindingSnapshot: snapshot, freezeReferences: true};
        }
        currentStoryboard(input.projectId, input.canvasId, document, node.id, snapshot, input.firstFrame?.url);
        return {...input, prompt, assetBindingSnapshot: snapshot, freezeReferences: true};
    }

    function validateCanvasVideo(projectId: string, canvasId: string, nodeId: string, firstFrameUrl?: string) {
        const document = documentFor(projectId, canvasId), node = document.nodes.find(item => item.id === nodeId);
        if (!node || node.data?.agentManaged) return;
        const binding = nodeAssetBinding(document.nodes, nodeId);
        if (!binding.assetIds.length && !binding.characterLooks?.length) return;
        const state = canvasWorkspace(projectId, canvasId);
        if (!state) throw modelError('REFERENCE_INVALID', '本画布没有可用的资产工程');
        const prepared = canvasAssetSnapshot(state, document, nodeId);
        if (prepared.issues.length) throw modelError('REFERENCE_NOT_READY', prepared.issues.join('；'), 409);
        return currentStoryboard(projectId, canvasId, document, nodeId, prepared.snapshot, firstFrameUrl);
    }

    const ordinaryBindingSchema = z.object({
        assetIds: z.array(id).max(40).default([]),
        characterLooks: z.array(z.object({
            characterId: id,
            lookId: id,
            viewIds: z.array(id).max(8).optional()
        })).max(16).optional()
    });

    function bindCanvasAssets(projectId: string, raw: unknown) {
        const input = z.object({
            revision: z.number().int(),
            canvasId: id,
            nodeId: id,
            binding: ordinaryBindingSchema
        }).parse(raw), state = read(projectId);
        assertRevision(state, input.revision);
        activate(state, input.canvasId);
        if (agentRunning(state) || workers.has(projectId)) throw modelError('AGENT_BUSY', '请先暂停制作再修改资产绑定', 409);
        const document = documentFor(projectId, input.canvasId),
            node = document.nodes.find(item => item.id === input.nodeId);
        if (!node || node.data.agentManaged || !['storyboardShot', 'imageGeneration', 'videoGeneration'].includes(node.type)) throw modelError('TARGET_NOT_FOUND', '普通镜头节点不存在', 404);
        const issue = shotAssetIssues(state.artifacts, input.binding)[0];
        if (issue) throw modelError('REFERENCE_INVALID', issue);
        if (!node.data.shotId) node.data.shotId = 'canvas-shot-' + node.id;
        const targets = node.data.shotId ? document.nodes.filter(item => !item.data.agentManaged && item.data.shotId === node.data.shotId) : [node];
        if (targets.some(item => item.data.locked)) throw modelError('TARGET_LOCKED', '请先解锁镜头再修改资产绑定');
        for (const target of targets) {
            Object.assign(target.data, structuredClone(input.binding));
            target.data.needsUpdate = true;
        }
        refreshOrdinaryAssets(state, document);
        state.revision++;
        if (d.canvasService) d.canvasService.write(projectId, input.canvasId, document, undefined, 'agent.binding', {type: 'agent-state', state});
        else { writeCanvasDocument(canvasFor(projectId, input.canvasId).file, document); persist(state); }
        return get(projectId, input.canvasId);
    }

    function normalizeOrdinaryBindings(state: AgentState, document: AgentCanvas, canonical?: AgentCanvas) {
        const ordinary = document.nodes.filter(node => !node.data?.agentManaged && ['storyboardShot', 'videoGeneration', 'imageGeneration'].includes(node.type));
        const parsed = (node: AgentCanvas['nodes'][number]) => ordinaryBindingSchema.parse({
            assetIds: node.data?.assetIds,
            characterLooks: node.data?.characterLooks
        });
        const visited = new Set<string>();
        for (const node of ordinary) {
            const group = node.data.shotId ? ordinary.filter(item => item.data.shotId === node.data.shotId) : [node];
            if (group.some(item => visited.has(item.id))) continue;
            group.forEach(item => visited.add(item.id));
            const changed = canonical ? group.filter(item => {
                const old = canonical.nodes.find(before => before.id === item.id);
                return old ? assistantHash(parsed(old)) !== assistantHash(parsed(item)) : !!item.data.assetIds?.length || !!item.data.characterLooks?.length;
            }) : [];
            if (new Set(changed.map(item => assistantHash(parsed(item)))).size > 1) throw modelError('REFERENCE_INVALID', '同一镜头的资产绑定不一致，请刷新画布后重新选择');
            const source = changed[0] || group.find(item => item.type === 'storyboardShot') || group[0]!;
            const binding = parsed(source);
            if (!binding.assetIds.length && !binding.characterLooks?.length && !changed.length) continue;
            const issue = shotAssetIssues(state.artifacts, binding)[0];
            if (issue) throw modelError('REFERENCE_INVALID', issue);
            if (changed.length && group.some(item => canonical?.nodes.find(old => old.id === item.id)?.data.locked)) throw modelError('TARGET_LOCKED', '请先解锁镜头再修改资产绑定');
            for (const sibling of group) {
                sibling.data.assetIds = structuredClone(binding.assetIds);
                sibling.data.characterLooks = structuredClone(binding.characterLooks);
            }
        }
    }

    function refreshOrdinaryAssets(state: AgentState, document: AgentCanvas) {
        let staleVideo = false;
        for (const node of document.nodes) {
            if (node.data?.agentManaged || !['imageGeneration', 'videoGeneration'].includes(node.type)) continue;
            const binding = nodeAssetBinding(document.nodes, node.id);
            if (!binding.assetIds.length && !binding.characterLooks?.length) {
                if (node.data.assetNeedsUpdate) {
                    node.data.assetNeedsUpdate = false;
                    node.data.assetBindingIssues = [];
                    node.data.needsUpdate = false;
                }
                continue;
            }
            const prepared = canvasAssetSnapshot(state, document, node.id),
                adopted = ordinaryOutputSnapshot(state.projectId, state.canvasId, node);
            const issues = [...prepared.issues];
            let currentSignature = prepared.snapshot.signature;
            if (node.type === 'videoGeneration' && adopted) {
                try {
                    currentSignature = currentStoryboard(state.projectId, state.canvasId, document, node.id, prepared.snapshot, canvasInputs(document.nodes, document.edges, node.id).find(ref => ref.kind === 'image')?.url);
                } catch (error) {
                    issues.push((error as Error).message);
                }
            }
            if (!adopted || adopted.signature !== currentSignature) issues.push(node.type === 'imageGeneration' ? '本镜资产已变化或尚未生成当前分镜图' : '本镜资产已变化或尚未生成当前视频');
            if (node.type === 'videoGeneration' && adopted) {
                const first = canvasInputs(document.nodes, document.edges, node.id).find(ref => ref.kind === 'image');
                if (!first || adopted.storyboard?.url !== first.url) issues.push('已采用分镜图或视频首帧已变化');
            }
            const stale = issues.length > 0;
            if (stale || node.data.assetNeedsUpdate) node.data.needsUpdate = stale;
            node.data.assetNeedsUpdate = stale;
            node.data.assetBindingIssues = issues;
            node.data.assetBindingSignature = adopted?.signature;
            if (node.type === 'videoGeneration' && stale) staleVideo = true;
        }
        for (const merge of document.nodes.filter(node => !node.data?.agentManaged && node.type === 'videoMerge')) {
            const dependent = staleVideo && (!Array.isArray(merge.data.shotOrder) || document.nodes.some(node => node.type === 'videoGeneration' && node.data.assetNeedsUpdate && merge.data.shotOrder.includes(node.data.shotId)));
            if (dependent || merge.data.assetNeedsUpdate) merge.data.needsUpdate = dependent;
            if (dependent || merge.data.assetNeedsUpdate !== undefined) merge.data.assetNeedsUpdate = dependent;
        }
        return document;
    }

    function taskInput(state: AgentState, kind: AgentTask['kind'], targetId: string, previousDuration?: number) {
        const asset = kind === 'asset' ? state.artifacts.assets.find(a => a.id === targetId) : undefined;
        const shot = kind !== 'asset' ? state.artifacts.shots.find(s => s.id === targetId) : undefined;
        if (!asset && !shot) throw modelError('TARGET_NOT_FOUND', '目标已不存在');
        let references: AgentReference[] = [];
        if (state.settings.useImages) {
            if (asset) {
                references = [...asset.referenceIds, ...(asset.adoptedReferenceId ? [asset.adoptedReferenceId] : [])].map(id => state.references.find(r => r.id === id)!);
                if (asset.parentId) {
                    const parent = assetReference(state, asset.parentId);
                    if (!parent) throw modelError('DEPENDENCY_MISSING', '上游资产尚未完成');
                    references.push(parent);
                }
            } else if (kind === 'image') {
                references = shot!.referenceIds.map(id => state.references.find(r => r.id === id)!);
                for (const id of shot!.assetIds) {
                    const ref = assetReference(state, id);
                    if (!ref) throw modelError('DEPENDENCY_MISSING', '镜头引用的资产尚未完成');
                    references.push(ref);
                }
            } else {
                const first = selectedTask(state, 'image', targetId);
                if (!first?.url) throw modelError('DEPENDENCY_MISSING', '请先完成该镜头的分镜图');
                references = [{
                    id: 'generated:' + first.id,
                    kind: 'image',
                    name: shot!.title + ' · 分镜图',
                    url: first.url,
                    jobId: first.jobId
                }];
            }
        }
        const referenceUses = references;
        references = [...new Map(references.map(r => [r.url, r])).values()];
        const lookDetails = shot?.characterLooks?.map(binding => {
            const character = state.artifacts.assets.find(item => item.id === binding.characterId),
                look = state.artifacts.assets.find(item => item.id === binding.lookId);
            return `本镜人物造型：${character?.title || binding.characterId} → ${look?.title || binding.lookId}${look?.clothing ? '；服装：' + look.clothing : ''}${look?.hairMakeup ? '；妆发：' + look.hairMakeup : ''}`;
        }) || [];
        const prompt = asset ? assetProductionPrompt(asset) : [shot!.prompt || shot!.script, `画面：${shot!.script}`, ...lookDetails, state.artifacts.characters && `人物：${state.artifacts.characters}`, state.artifacts.setting && `场景：${state.artifacts.setting}`, state.artifacts.style && `风格：${state.artifacts.style}`, shot!.camera && `运镜：${shot!.camera}`, shot!.narration && `声音：${shot!.narration}`, shot!.subtitle && '字幕由后期叠加，画面预留安全区，不在图像中生成字幕'].filter(Boolean).join('\n');
        const input: MediaJobInput = {
            clientRequestId: randomUUID(),
            projectId: state.projectId,
            canvasId: state.canvasId,
            nodeId: agentNodeId(kind, targetId),
            taskType: kind === 'video' ? 'video' : 'image',
            prompt,
            params: kind === 'video' ? {
                ratio: state.settings.ratio,
                duration: previousDuration ?? shot!.duration,
                fps: state.artifacts.output.fps,
                resolution: shot!.videoResolution || state.settings.videoResolution
            } : {
                ratio: asset?.imageRatio || state.settings.imageRatio,
                count: 1, ...((asset?.imageResolution || shot?.imageResolution || state.settings.imageResolution) !== 'model-default' ? {resolution: asset?.imageResolution || shot?.imageResolution || state.settings.imageResolution} : {}),
                background: 'auto'
            },
            freezeReferences: true,
            ...(kind === 'video' && references[0] ? {
                firstFrameFraming: {
                    ...shot!.framing,
                    fitMode: shot!.framing?.fitMode || state.settings.videoFit || 'cover'
                }
            } : {}),
            ...(kind === 'video' ? {firstFrame: references[0]} : {images: references})
        };
        const signature = hash({
            kind,
            targetId,
            prompt,
            references: references.map(r => r.url),
            params: input.params,
            framing: input.firstFrameFraming,
            model: state.settings[input.taskType]
        });
        return {
            input,
            references,
            referenceUses,
            signature,
            locked: !!(asset?.locked || shot?.locked),
            adopted: asset?.adoptedReferenceId
        };
    }

    function taskMatches(state: AgentState, task: AgentTask, signature: string) {
        if (task.signature === signature) return true;
        const shot = state.artifacts.shots.find(item => item.id === task.targetId);
        const oldDuration = Number(task.params.targetDuration || task.params.duration);
        if (!Number.isFinite(oldDuration) || oldDuration <= 0) return false;
        return task.kind === 'video' && !!shot && generatedDurationCanCover(shot.duration, Number(task.params.duration)) &&
            task.signature === taskInput(state, 'video', task.targetId, oldDuration).signature;
    }

    async function performTask(projectId: string, kind: AgentTask['kind'], targetId: string, signal: AbortSignal, force = false) {
        let state = read(projectId);
        signal.throwIfAborted();
        let prepared = taskInput(state, kind, targetId);
        if (prepared.adopted && !force) {
            const adoptedAsset = state.artifacts.assets.find(item => item.id === targetId);
            if (reviewNeedsChanges(adoptedAsset?.review, 'adopted:' + prepared.adopted)) throw modelError('REVIEW_CHANGES_REQUIRED', '已采用原图被标记为需修改；请更换原图或重新生成此资产', 409);
            return;
        }
        for (const pending of state.tasks.filter(t => t.kind === kind && t.targetId === targetId && t.status === 'submission_unknown')) {
            const known = d.media.findByRequestId(pending.requestId);
            if (!known || !terminal.has(known.status)) throw modelError('SUBMISSION_UNKNOWN', '此目标仍有提交结果未确认的任务，请先在任务中心核对并停止跟踪；不能自动重复生成', 409);
            pending.status = known.status;
            pending.url = known.assets[0]?.url;
            pending.jobId = known.jobId;
            pending.error = known.error;
            save(state);
        }
        const adopted = selectedTask(state, kind, targetId);
        if (prepared.locked) {
            if (force || !adopted && !prepared.adopted) throw modelError('TARGET_LOCKED', '此资产或镜头已锁定');
            return;
        }
        const item = kind === 'asset' ? state.artifacts.assets.find(a => a.id === targetId) : state.artifacts.shots.find(s => s.id === targetId);
        const review = kind === 'image' ? (item as AgentShot)?.imageReview : item?.review;
        const needsRedo = reviewNeedsChanges(review, adopted?.id);
        if (!force && adopted && taskMatches(state, adopted, prepared.signature) && !needsRedo) return;
        let task = state.tasks.filter(t => t.kind === kind && t.targetId === targetId && t.signature === prepared.signature && (!force && !needsRedo || t.runId === state.run!.id)).at(-1);
        if (reviewNeedsChanges(review, task?.id)) task = undefined;
        if (task?.status === 'submission_unknown') throw modelError('SUBMISSION_UNKNOWN', '此任务提交结果不确定，请先在任务中心核对，不能自动重复生成', 409);
        if (task && terminal.has(task.status) && task.status !== 'succeeded') task = undefined;
        if (!task) {
            if (state.run!.taskCount >= state.settings.maxTasks) throw modelError('TASK_LIMIT', '达到本次生成数量上限，可调整设置后继续');
            const selected = selectAgentModel(d.store, prepared.input.taskType, {
                projectId,
                override: state.settings[prepared.input.taskType],
                input: prepared.input
            });
            task = {
                id: randomUUID(),
                targetId,
                kind,
                targetTitle: kind === 'asset' ? state.artifacts.assets.find(item => item.id === targetId)?.title : state.artifacts.shots.find(item => item.id === targetId)?.title,
                signature: prepared.signature,
                nodeId: prepared.input.nodeId,
                requestId: prepared.input.clientRequestId,
                modelId: selected.model.model.id,
                modelName: selected.model.model.displayName,
                modelSignature: agentModelSignature(selected.model),
                prompt: prepared.input.prompt,
                params: selected.input!.params,
                references: prepared.references,
                status: 'pending',
                createdAt: Date.now(),
                runId: state.run?.id,
                conversationId: state.run?.conversationId || 'default',
                canvasId: state.canvasId
            };
            state.tasks.push(task);
            state.run!.taskCount++;
            save(state);
        }
        const taskId = task.id;
        let job = d.media.findByRequestId(task.requestId);
        if (!job) {
            task.status = 'submitting';
            save(state);
            try {
                const input: MediaJobInput = {
                    ...prepared.input,
                    clientRequestId: task.requestId,
                    modelId: task.modelId,
                    prompt: task.prompt,
                    params: {...task.params, ...(kind === 'video' ? {duration: task.params.targetDuration || task.params.duration} : {})}, ...(kind === 'video' ? {
                        firstFrame: task.references[0],
                        firstFrameFraming: task.references[0] ? {
                            ...state.artifacts.shots.find(shot => shot.id === targetId)?.framing,
                            fitMode: state.artifacts.shots.find(shot => shot.id === targetId)?.framing?.fitMode || state.settings.videoFit || 'cover'
                        } : undefined
                    } : {images: task.references})
                };
                stateStore.assertReady(projectId);
                const chosen = selectAgentModel(d.store, input.taskType, {projectId, override: task.modelId, input});
                if (agentModelSignature(chosen.model) !== task.modelSignature) throw modelError('MODEL_CHANGED', '模型配置已变化，请重新执行此任务');
                const runId = state.run!.id, attemptId = state.run!.attemptId;
                await d.media.submit(chosen.input!, { signal, beforeDispatch: () => {
                    signal.throwIfAborted();
                    stateStore.assertReady(projectId);
                    const current = read(projectId).run;
                    if (current?.id !== runId || current.attemptId !== attemptId || !['queued', 'planning', 'running'].includes(current.status))
                        throw modelError('AGENT_CONTROL_STALE', '运行已变化，已停止后续媒体派发', 409);
                } });
                job = d.media.findByRequestId(task.requestId);
            } catch (error) {
                state = read(projectId);
                const current = state.tasks.find(t => t.id === taskId)!;
                current.status = (error as any).submissionUncertain ? 'submission_unknown' : 'failed';
                current.error = (error as Error).message;
                save(state);
                throw error;
            }
        }
        while (job) {
            state = read(projectId);
            task = state.tasks.find(t => t.id === taskId)!;
            task.jobId = job.jobId;
            task.status = job.status;
            task.url = job.assets[0]?.url;
            task.error = job.error;
            task.runStartedAt = job.runStartedAt;
            task.elapsedMs = job.elapsedMs;
            task.finishedAt = job.finishedAt;
            if (kind === 'video') {
                task.metadata = job.assets[0]?.metadata;
                task.firstFrameInfo = job.firstFrameInfo;
            }
            if (task.status === 'succeeded' && task.url) {
                const before = state.selections[`${kind}:${targetId}`];
                state.selections[`${kind}:${targetId}`] = task.id;
                if (before !== task.id) {
                    if (kind === 'asset') state.artifacts.assets.find(a => a.id === targetId)!.review = {status: 'pending'};
                    else if (kind === 'image') state.artifacts.shots.find(s => s.id === targetId)!.imageReview = {status: 'pending'};
                    else state.artifacts.shots.find(s => s.id === targetId)!.review = {status: 'pending'};
                }
                if (kind === 'video' && before !== task.id) state.filmNeedsUpdate = true;
                if (kind === 'asset' && force) {
                    const asset = state.artifacts.assets.find(a => a.id === targetId)!;
                    if (asset.adoptedReferenceId) {
                        asset.referenceIds = [...new Set([...asset.referenceIds, asset.adoptedReferenceId])];
                        asset.adoptedReferenceId = undefined;
                        state.revision++;
                    }
                }
                if (kind !== 'video' && !state.references.some(r => r.id === 'generated:' + task!.id)) state.references.push({
                    id: 'generated:' + task.id,
                    name: kind === 'asset' ? state.artifacts.assets.find(a => a.id === targetId)!.title : state.artifacts.shots.find(s => s.id === targetId)!.title + ' · 分镜图',
                    kind: 'image',
                    url: task.url,
                    mimeType: job.assets[0]?.mimeType || 'image/png',
                    assetId: kind === 'asset' ? targetId : undefined,
                    jobId: task.jobId
                });
            }
            save(state);
            signal.throwIfAborted();
            if (terminal.has(job.status)) {
                if (job.status !== 'succeeded' || !task.url) throw modelError('TASK_FAILED', job.error || '生成任务没有可用输出');
                return;
            }
            if (job.status === 'submission_unknown') throw modelError('SUBMISSION_UNKNOWN', job.error || '任务提交结果不确定');
            await new Promise<void>(resolve => {
                const timer = setTimeout(done, 250);

                function done() {
                    clearTimeout(timer);
                    signal.removeEventListener('abort', done);
                    resolve();
                }

                signal.addEventListener('abort', done, {once: true});
            });
            signal.throwIfAborted();
            await d.media.refresh(job.jobId);
            job = d.media.findByRequestId(task.requestId);
        }
        throw modelError('TASK_NOT_FOUND', '未找到已提交任务，请先核对任务中心');
    }

    function taskCurrent(state: AgentState, kind: AgentTask['kind'], targetId: string): boolean {
        const item = kind === 'asset' ? state.artifacts.assets.find(a => a.id === targetId) : state.artifacts.shots.find(s => s.id === targetId);
        if (!item) return false;
        const selected = selectedTask(state, kind, targetId);
        const review = kind === 'image' ? (item as AgentShot).imageReview : item.review;
        const version = kind === 'asset' && 'adoptedReferenceId' in item && item.adoptedReferenceId ? 'adopted:' + item.adoptedReferenceId : selected?.id;
        if (reviewNeedsChanges(review, version)) return false;
        if (kind === 'asset' && assetReference(state, targetId) && state.artifacts.assets.find(a => a.id === targetId)?.adoptedReferenceId) return true;
        const task = selected;
        if (!task?.url) return false;
        if (item.locked) return true;
        if (state.settings.useImages) {
            if (kind === 'asset') {
                const parent = state.artifacts.assets.find(a => a.id === targetId)?.parentId;
                if (parent && !taskCurrent(state, 'asset', parent)) return false;
            } else if (kind === 'image') {
                if (state.artifacts.shots.find(s => s.id === targetId)!.assetIds.some(id => !taskCurrent(state, 'asset', id))) return false;
            } else if (!taskCurrent(state, 'image', targetId)) return false;
        }
        try {
            return taskMatches(state, task, taskInput(state, kind, targetId).signature);
        } catch {
            return false;
        }
    }

    function orderBatch(state: AgentState, kind: AgentTask['kind'], ids: string[]) {
        const ordered: string[] = [], visited = new Set<string>();

        function visit(id: string) {
            if (visited.has(id)) return;
            visited.add(id);
            const item = kind === 'asset' ? state.artifacts.assets.find(a => a.id === id)! : state.artifacts.shots.find(s => s.id === id)!;
            if (taskCurrent(state, kind, id)) {
                ordered.push(id);
                return;
            }
            if (item.locked) throw modelError('TARGET_LOCKED', '此资产或镜头已锁定且没有可用输出');
            if (state.settings.useImages) {
                if (kind === 'asset') {
                    const parent = state.artifacts.assets.find(a => a.id === id)!.parentId;
                    if (parent && !taskCurrent(state, 'asset', parent)) {
                        if (!ids.includes(parent)) throw modelError('DEPENDENCY_MISSING', '请先生成缺少的上游资产，或将它加入当前批次');
                        visit(parent);
                    }
                } else if (kind === 'image') {
                    if (state.artifacts.shots.find(s => s.id === id)!.assetIds.some(asset => !taskCurrent(state, 'asset', asset))) throw modelError('DEPENDENCY_MISSING', '镜头引用的资产尚未完成或已过期');
                } else if (!taskCurrent(state, 'image', id)) throw modelError('DEPENDENCY_MISSING', '请先完成该镜头当前版本的分镜图');
            }
            ordered.push(id);
        }

        // Validate the entire requested batch before submitting its first job.
        ids.forEach(visit);
        return ordered;
    }

    async function generateBatch(projectId: string, kind: AgentTask['kind'], ids: string[], signal: AbortSignal) {
        const ordered = orderBatch(read(projectId), kind, ids);
        for (const id of ordered) {
            signal.throwIfAborted();
            if (!taskCurrent(read(projectId), kind, id)) await performTask(projectId, kind, id, signal);
        }
        const latest = read(projectId);
        return {
            revision: latest.revision, kind, targets: ids.map(id => {
                const adopted = kind === 'asset' ? latest.artifacts.assets.find(a => a.id === id)?.adoptedReferenceId : undefined;
                const task = selectedTask(latest, kind, id);
                return adopted ? {
                    id,
                    status: 'adopted',
                    referenceId: adopted,
                    url: assetReference(latest, id)?.url
                } : {id, status: task?.status, taskId: task?.id, jobId: task?.jobId, url: task?.url};
            })
        };
    }

    function filmSignature(state: AgentState) {
        return hash({
            output: state.artifacts.output,
            resolution: state.settings.videoResolution,
            fit: state.settings.videoFit || 'cover',
            duration: {
                mode: state.settings.durationMode,
                target: state.settings.targetDuration,
                min: state.settings.durationMin,
                max: state.settings.durationMax
            },
            shots: state.artifacts.shots.map(shot => ({
                id: shot.id,
                duration: shot.duration,
                subtitle: shot.subtitle,
                framing: shot.framing,
                video: selectedTask(state, 'video', shot.id)?.id
            }))
        });
    }

    function filmReviewIssues(state: AgentState) {
        const issues: string[] = [];
        for (const shot of state.artifacts.shots) {
            const task = selectedTask(state, 'video', shot.id);
            if (!taskCurrent(state, 'video', shot.id)) issues.push(`${shot.title}的视频尚未完成当前版本`);
            else if (shot.review?.status !== 'approved' || shot.review.taskId !== task?.id) issues.push(`${shot.title}的视频尚未通过审查`);
        }
        return issues;
    }

    async function mergeAgentFilm(projectId: string, signal: AbortSignal) {
        const state = read(projectId), signature = filmSignature(state), p = project(projectId),
            canvas = d.canvas(state.canvasId)!;
        if (state.run?.delivery === 'reviewed' && filmReviewIssues(state).length) throw modelError('FILM_REVIEW_REQUIRED', filmReviewIssues(state).join('；'), 409);
        sync(state);
        let production = d.production.read(p);
        const matching = state.run!.filmSignature === signature && state.run!.filmCreatedAt === production?.createdAt && production?.canvasId === state.canvasId;
        if (d.production.isActive(projectId) && !matching) throw modelError('PRODUCTION_BUSY', '当前工程已有其他合成任务，请等待完成', 409);
        const reusable = matching && (d.production.isActive(projectId) || production?.status === 'done' && !!d.production.summary(p)?.outputUrl) && (!state.run?.delivery || state.filmDraft === (state.run.delivery === 'draft'));
        const dimensions = targetDimensions(state.settings.videoResolution, state.settings.ratio);
        const filmOutput = dimensions ? {...dimensions, fps: state.artifacts.output.fps} : state.artifacts.output;
        if (!reusable) {
            production = d.production.remix(p, canvas, {
                shotIds: state.artifacts.shots.map(shot => shot.id),
                mergeNodeId: agentNodeId('film', 'root'),
                output: filmOutput,
                fit: state.settings.videoFit || 'cover',
                durationSettings: state.settings
            });
            state.run!.filmSignature = signature;
            state.run!.filmCreatedAt = production.createdAt;
            persist(state);
        }
        const syncDurations = () => {
            if (!production) return;
            const current = read(projectId);
            let changed = false;
            for (const shot of production.shots) {
                const task = selectedTask(current, 'video', shot.id);
                if (task && task.url === shot.url && shot.metadata && hash(task.metadata) !== hash(shot.metadata)) {
                    task.metadata = shot.metadata;
                    changed = true;
                }
            }
            if (changed) persist(current);
        };
        while (production && production.status !== 'done') {
            syncDurations();
            signal.throwIfAborted();
            if (['failed', 'paused', 'stopping'].includes(production.status)) throw modelError('FILM_FAILED', production.error || production.stage);
            await new Promise<void>(resolve => {
                const timer = setTimeout(done, 250);

                function done() {
                    clearTimeout(timer);
                    signal.removeEventListener('abort', done);
                    resolve();
                }

                signal.addEventListener('abort', done, {once: true});
            });
            signal.throwIfAborted();
            production = d.production.read(p);
            sync(read(projectId));
        }
        syncDurations();
        const summary = d.production.summary(p);
        if (!summary?.outputUrl) throw modelError('FILM_FAILED', '合成任务没有可用成片');
        const finished = read(projectId);
        finished.filmNeedsUpdate = false;
        finished.filmDraft = finished.run?.delivery !== 'reviewed';
        save(finished);
        return summary;
    }

    function preflight(state: AgentState) {
        const projectId = state.projectId;
        const check = (kind: 'image' | 'video', count: number, duration = 5, target: {
            imageResolution?: string;
            imageRatio?: string;
            videoResolution?: string
        } = {}) => {
            const input: MediaJobInput = {
                clientRequestId: 'preflight',
                projectId,
                canvasId: state.canvasId,
                nodeId: 'preflight',
                taskType: kind,
                prompt: '模型能力检查',
                freezeReferences: true,
                params: kind === 'image' ? {
                    ratio: target.imageRatio || state.settings.imageRatio,
                    count: 1, ...((target.imageResolution || state.settings.imageResolution) !== 'model-default' ? {resolution: target.imageResolution || state.settings.imageResolution} : {})
                } : {
                    ratio: state.settings.ratio,
                    duration,
                    fps: state.artifacts.output.fps,
                    resolution: target.videoResolution || state.settings.videoResolution
                },
                ...(kind === 'image' ? {images: Array.from({length: count}, (_, i) => ({url: 'preflight-reference-' + i}))} : count ? {firstFrame: {url: 'preflight-first-frame'}} : {})
            };
            selectAgentModel(d.store, kind, {projectId, override: state.settings[kind], input});
        };
        for (const asset of state.artifacts.assets) if (!asset.adoptedReferenceId && !asset.locked) check('image', plannedImageReferenceCount(state, 'asset', asset.id, state.settings.useImages), 5, asset);
        for (const shot of state.artifacts.shots.filter(s => !state.run!.scopeShotId || s.id === state.run!.scopeShotId)) if (!shot.locked) {
            check('image', plannedImageReferenceCount(state, 'image', shot.id, state.settings.useImages), 5, shot);
            if (state.run!.goal !== 'images') check('video', Number(state.settings.useImages), shot.duration, shot);
        }
    }

    function plannedImageReferenceCount(state: AgentState, kind: 'asset' | 'image', targetId: string, useImages: boolean) {
        if (!useImages) return 0;
        const urls = new Set<string>();
        const addReference = (referenceId: string) => urls.add(state.references.find(ref => ref.id === referenceId)?.url || 'reference:' + referenceId);
        const addAsset = (assetId: string) => {
            const asset = state.artifacts.assets.find(item => item.id === assetId);
            if (asset?.adoptedReferenceId) addReference(asset.adoptedReferenceId);
            else {
                const selected = selectedTask(state, 'asset', assetId);
                urls.add(selected && taskCurrent(state, 'asset', assetId) ? selected.url! : 'asset:' + assetId);
            }
        };
        if (kind === 'asset') {
            const asset = state.artifacts.assets.find(item => item.id === targetId)!;
            for (const id of asset.referenceIds) addReference(id);
            if (asset.adoptedReferenceId) addReference(asset.adoptedReferenceId);
            if (asset.parentId) addAsset(asset.parentId);
        } else {
            const shot = state.artifacts.shots.find(item => item.id === targetId)!;
            for (const id of shot.referenceIds) addReference(id);
            for (const id of shot.assetIds) addAsset(id);
        }
        return urls.size;
    }

    function referencePreflight(projectId: string, raw: unknown) {
        const input = z.object({
            canvasId: id,
            kind: z.enum(['image', 'video']),
            modelId: z.string().max(128).optional(),
            useImages: z.boolean().optional()
        }).parse(raw), state = read(projectId);
        canvasFor(projectId, input.canvasId);
        const space: AgentState = input.canvasId === state.canvasId ? state : {...state, ...(state.workspaces?.[input.canvasId] || emptyWorkspace(projectId, input.canvasId))};
        const useImages = input.useImages ?? state.settings.useImages;
        const targets = input.kind === 'image' ? [
            ...space.artifacts.assets.filter(asset => !asset.locked && !asset.adoptedReferenceId).map(asset => ({
                id: asset.id,
                title: asset.title,
                resolution: asset.imageResolution || state.settings.imageResolution,
                ratio: asset.imageRatio || state.settings.imageRatio,
                count: plannedImageReferenceCount(space, 'asset', asset.id, useImages)
            })),
            ...space.artifacts.shots.filter(shot => !shot.locked).map(shot => ({
                id: shot.id,
                title: shot.title,
                resolution: shot.imageResolution || state.settings.imageResolution,
                count: plannedImageReferenceCount(space, 'image', shot.id, useImages)
            }))
        ] : space.artifacts.shots.filter(shot => !shot.locked).map(shot => ({
            id: shot.id,
            title: shot.title,
            resolution: shot.videoResolution || state.settings.videoResolution,
            count: useImages ? 1 : 0
        }));
        if (!targets.length) return {warnings: []};
        const warnings: { targetId: string; title: string; count: number; modelName?: string; error: string }[] = [];
        for (const target of targets) {
            const sample: MediaJobInput = {
                clientRequestId: 'preflight',
                projectId,
                canvasId: input.canvasId,
                nodeId: 'preflight',
                taskType: input.kind,
                prompt: '模型参考检查',
                freezeReferences: true,
                params: input.kind === 'image' ? {
                    ratio: 'ratio' in target ? target.ratio : state.settings.imageRatio,
                    count: 1, ...(target.resolution !== 'model-default' ? {resolution: target.resolution} : {})
                } : {
                    ratio: state.settings.ratio,
                    duration: 5,
                    fps: space.artifacts.output.fps,
                    resolution: target.resolution
                },
                ...(input.kind === 'image' ? {images: Array.from({length: target.count}, (_, index) => ({url: 'preflight-reference-' + index}))} : target.count ? {firstFrame: {url: 'preflight-first-frame'}} : {})
            };
            try {
                const selected = selectAgentModel(d.store, input.kind, {
                    projectId,
                    override: input.modelId || state.settings[input.kind],
                    input: sample
                });
                const error = referenceError(selected.model.route.adapterType, selected.model.model.modelKey, input.kind, target.count, selected.model.route.params);
                if (error) warnings.push({
                    targetId: target.id,
                    title: target.title,
                    count: target.count,
                    modelName: selected.model.model.displayName,
                    error
                });
            } catch (error) {
                warnings.push({
                    targetId: target.id,
                    title: target.title,
                    count: target.count,
                    error: (error as Error).message
                });
            }
        }
        return {warnings};
    }

    function productionPreview(projectId: string, raw: unknown) {
        const input = z.object({canvasId: id, kind: z.enum(['asset', 'image', 'video']), targetId: id}).parse(raw),
            root = read(projectId);
        canvasFor(projectId, input.canvasId);
        const state: AgentState = input.canvasId === root.canvasId ? root : {...root, ...(root.workspaces?.[input.canvasId] || emptyWorkspace(projectId, input.canvasId))};
        const asset = input.kind === 'asset' ? state.artifacts.assets.find(item => item.id === input.targetId) : undefined;
        const shot = input.kind === 'asset' ? undefined : state.artifacts.shots.find(item => item.id === input.targetId);
        if (!asset && !shot) throw modelError('TARGET_NOT_FOUND', '制作目标不存在', 404);
        const chosen = selectedTask(state, input.kind, input.targetId);
        const graphIssues = [...assetWorkflowIssues(state.artifacts), ...shotContinuityIssues(state.artifacts)].filter(issue => issue.targetId === input.targetId).map(issue => issue.message);
        if (state.settings.useImages && asset?.parentId && !taskCurrent(state, 'asset', asset.parentId)) graphIssues.push('上游资产未完成或已过期');
        if (state.settings.useImages && input.kind === 'image') for (const id of shot!.assetIds) if (!taskCurrent(state, 'asset', id)) graphIssues.push(`上游资产「${state.artifacts.assets.find(item => item.id === id)?.title || id}」未完成或已过期`);
        if (state.settings.useImages && input.kind === 'video' && !taskCurrent(state, 'image', input.targetId)) graphIssues.push('本镜分镜图未完成或已过期');
        const references = asset?.adoptedReferenceId ? [state.references.find(ref => ref.id === asset.adoptedReferenceId)].filter(Boolean) as AgentReference[] : [];
        let prepared: ReturnType<typeof taskInput> | undefined;
        let preparationError: string | undefined;
        try {
            prepared = taskInput(state, input.kind, input.targetId);
        } catch (error) {
            preparationError = (error as Error).message;
        }
        const roleFor = (ref: AgentReference) => input.kind === 'video' ? '视频首帧' :
            ({
                character: '人物身份',
                look: '服装造型',
                view: '视角与细节',
                scene: '场景',
                prop: '道具',
                product: '商品'
            } as Record<string, string>)[state.artifacts.assets.find(asset => asset.id === ref.assetId)?.kind || ''] ||
            (asset?.adoptedReferenceId === ref.id ? '已采用原图' : input.kind === 'image' ? '镜头直接参考' : '图片参考');
        const rolesByUrl = new Map<string, Set<string>>();
        for (const ref of prepared?.referenceUses || references) {
            const roles = rolesByUrl.get(ref.url) || new Set<string>();
            roles.add(roleFor(ref));
            rolesByUrl.set(ref.url, roles);
        }
        const inputs = (prepared?.references || references).map(ref => ({
            id: ref.id, name: ref.name, url: ref.url, assetId: ref.assetId,
            role: [...(rolesByUrl.get(ref.url) || new Set([roleFor(ref)]))].join('、')
        }));
        const modelId = state.settings[input.kind === 'video' ? 'video' : 'image'];
        let modelName: string | undefined, modelErrorText: string | undefined, resolvedModelId = modelId,
            resolvedParams = prepared?.input.params, videoInputs: VideoInputCapability | undefined;
        if (prepared) try {
            const selected = selectAgentModel(d.store, prepared.input.taskType, {
                projectId,
                override: modelId,
                input: prepared.input
            });
            modelName = selected.model.model.displayName;
            resolvedModelId = selected.model.model.id;
            resolvedParams = selected.input!.params;
            if (input.kind === 'video') videoInputs = videoInputCapability(selected.model.route.adapterType, selected.model.route.params);
        } catch (error) {
            modelErrorText = (error as Error).message;
        }
        return {
            revision: root.revision,
            kind: input.kind,
            targetId: input.targetId,
            title: (asset || shot)!.title,
            modelId: resolvedModelId,
            modelName,
            params: resolvedParams,
            prompt: prepared?.input.prompt,
            references: inputs,
            selectedTaskId: chosen?.id,
            adoptedReferenceId: asset?.adoptedReferenceId,
            review: asset?.review || (input.kind === 'image' ? shot?.imageReview : shot?.review),
            issues: [...graphIssues, ...(preparationError ? [preparationError] : []), ...(modelErrorText ? [modelErrorText] : [])],
            videoInputCapability: videoInputs,
            videoReferenceNote: input.kind === 'video' ? [videoInputs?.description, state.settings.useImages ? '本次只提交已采用的本镜分镜图作为首帧；人物、造型、商品和场景参考先参与分镜图生成。' : '图片参考已关闭；本次为文字生成视频，不提交分镜图或资产图片。'].filter(Boolean).join(' ') : undefined
        };
    }

    function reviewTarget(projectId: string, raw: unknown) {
        const input = z.object({
            revision: z.number().int(),
            canvasId: id,
            kind: z.enum(['asset', 'image', 'video']),
            targetId: id,
            status: z.enum(['pending', 'approved', 'changes_requested']),
            notes: z.string().max(2000).optional(),
            taskId: id.optional()
        }).parse(raw);
        const state = read(projectId);
        assertRevision(state, input.revision);
        if (agentRunning(state) || workers.has(projectId)) throw modelError('AGENT_BUSY', '请先暂停制作，再记录审查结果', 409);
        activate(state, input.canvasId);
        const target = input.kind === 'asset' ? state.artifacts.assets.find(item => item.id === input.targetId) : state.artifacts.shots.find(item => item.id === input.targetId);
        if (!target) throw modelError('TARGET_NOT_FOUND', '审查目标不存在', 404);
        const selected = selectedTask(state, input.kind, input.targetId);
        const version = input.kind === 'asset' && 'adoptedReferenceId' in target && target.adoptedReferenceId ? 'adopted:' + target.adoptedReferenceId : selected?.id;
        if (input.status !== 'pending' && !version) throw modelError('REVIEW_VERSION_REQUIRED', '请先采用一个结果版本再审查', 409);
        if (input.taskId && input.taskId !== version) throw modelError('REVIEW_VERSION_STALE', '采用版本已变化，请重新审查', 409);
        if (input.status === 'changes_requested' && !input.notes?.trim()) throw modelError('REVIEW_NOTES_REQUIRED', '请描述需要修改的问题', 400);
        const result = {
            status: input.status,
            notes: input.notes?.trim() || undefined,
            taskId: input.status === 'pending' ? undefined : version
        };
        if (input.kind === 'image') (target as AgentShot).imageReview = result; else target.review = result;
        target.reviewHistory = [...(target.reviewHistory || []), {
            kind: input.kind, ...result,
            createdAt: Date.now()
        }].slice(-256);
        if (input.status === 'changes_requested' && state.run?.planned) {
            if (state.run.checkpoints?.some(item => item.status === 'awaiting_confirmation')) {
                state.run.checkpoints = [];
                state.run.confirmationInvalidated = true;
            }
            state.run.toolDriven = false;
            state.run.phase = 'assets';
            state.run.status = 'paused';
            state.run.finishedAt = Date.now();
            state.run.only = undefined;
            state.run.scopeShotId = undefined;
            state.run.batch = undefined;
            state.run.error = state.run.confirmationInvalidated ? '阶段确认已失效，请重新发送需求并提交当前阶段' : '审查已记录，继续制作时只补做受影响的任务';
        }
        if (input.kind === 'video') state.filmNeedsUpdate = input.status === 'changes_requested' || state.filmNeedsUpdate;
        state.revision++;
        return save(state, true);
    }

    async function pipeline(projectId: string, signal: AbortSignal) {
        let state = read(projectId);
        if (state.run?.settings) {
            state.settings = structuredClone(state.run.settings);
            persist(state);
        }
        if (state.run?.canvasId && state.run.canvasId !== state.canvasId) throw modelError('AGENT_SCOPE_VIOLATION', '执行画布与本轮目标不一致');
        if (state.run!.toolDriven || !state.run!.planned) {
            await plan(projectId, signal);
            return;
        }
        if (state.run!.executionMode === 'plan') throw modelError('AGENT_PLAN_ONLY', '先出方案模式不能启动生成，请明确选择开始制作');
        state = read(projectId);
        if (state.run!.status === 'paused') return;
        if (state.run!.only) {
            const only = state.run!.only;
            await performTask(projectId, only.kind, only.targetId, signal, true);
            finish(projectId);
            return;
        }
        if (state.run!.batch) {
            const batch = state.run!.batch;
            for (const targetId of batch.targetIds) {
                signal.throwIfAborted();
                const latest = read(projectId), plan = batchPlan(latest, batch.kind, [targetId]);
                if (!plan.canApply) throw modelError('AGENT_BATCH_STALE', '批量目标状态已变化，请重新预览', 409);
                if (plan.targets[0]?.action === 'generate') await performTask(projectId, batch.kind, targetId, signal);
            }
            finish(projectId);
            return;
        }
        if (state.run!.goal === 'plan') {
            finish(projectId);
            return;
        }
        if (!state.artifacts.shots.length) throw modelError('SHOTS_REQUIRED', '还没有可制作的分镜，请先补充剧本或让 Agent 规划镜头');
        // Resolve capabilities for the whole plan before spending on upstream assets.
        // These placeholder references are never submitted or fetched.
        if (state.run!.phase === 'assets') preflight(state);
        const phases = ['assets', 'images', 'video', 'film'] as const;
        const end = state.run!.goal === 'images' ? 1 : state.run!.goal === 'video' ? 2 : 3;
        for (let index = phases.indexOf(state.run!.phase as any); index <= end; index++) {
            signal.throwIfAborted();
            state = read(projectId);
            state.run!.phase = phases[index]!;
            state.run!.status = 'running';
            save(state);
            if (index === 0) {
                const done = new Set<string>();

                async function visit(assetId: string) {
                    if (done.has(assetId)) return;
                    const asset = read(projectId).artifacts.assets.find(a => a.id === assetId)!;
                    if (asset.parentId) await visit(asset.parentId);
                    await performTask(projectId, 'asset', assetId, signal);
                    done.add(assetId);
                }

                for (const asset of state.artifacts.assets) await visit(asset.id);
            } else if (index < 3) {
                for (const shot of state.artifacts.shots.filter(s => !state.run!.scopeShotId || s.id === state.run!.scopeShotId)) await performTask(projectId, index === 1 ? 'image' : 'video', shot.id, signal);
            } else {
                state = read(projectId);
                if (state.artifacts.shots.some(s => !selectedTask(state, 'video', s.id))) throw modelError('FILM_INCOMPLETE', '仍有镜头未完成，请补齐后合成');
                await mergeAgentFilm(projectId, signal);
            }
            state = read(projectId);
            if (state.settings.mode === 'staged' && index < end) {
                state.run!.phase = phases[index + 1]!;
                state.run!.status = 'paused';
                state.run!.finishedAt = Date.now();
                state.run!.error = '本阶段完成，检查结果后继续';
                save(state);
                return;
            }
        }
        finish(projectId);
    }

    function finish(projectId: string) {
        const state = read(projectId);
        state.run!.status = 'done';
        state.run!.finishedAt = Date.now();
        state.run!.error = undefined;
        if (state.run!.phase === 'film') state.filmNeedsUpdate = false;
        save(state);
    }

    function schedule(projectId: string) {
        if (workers.has(projectId)) return;
        stateStore.assertReady(projectId);
        const state = read(projectId);
        if (!state.run) throw modelError('RUN_NOT_FOUND', '请先发送需求');
        state.run.attemptId ||= randomUUID(); persist(state);
        const runId = state.run.id, attemptId = state.run.attemptId;
        const controller = new AbortController();
        const promise = Promise.resolve().then(() => {
            controller.signal.throwIfAborted(); stateStore.assertReady(projectId);
            return pipeline(projectId, controller.signal);
        }).catch(error => {
            if (controller.signal.aborted || !stateStore.isReady(projectId) || d.canvasService?.pending(projectId, state.canvasId).length) return;
            const latest = read(projectId);
            if (latest.run?.id !== runId || latest.run.attemptId !== attemptId) return;
            latest.run.status = 'failed'; latest.run.finishedAt = Date.now();
            latest.run.error = (error as Error).message; latest.run.errorCode = (error as any).errorCode;
            latest.messages.push({ id: randomUUID(), role: 'assistant', text: (error as Error).message,
                errorCode: (error as any).errorCode || 'AGENT_FAILED', createdAt: Date.now(),
                canvasId: latest.run.canvasId || latest.canvasId, conversationId: latest.run.conversationId || 'default' });
            save(latest);
        }).finally(() => workers.delete(projectId));
        workers.set(projectId, { controller, promise });
    }

    function targetInput(projectId: string, raw: unknown) {
        const parsed = z.object({ requestId: z.string().uuid(), projectId: id, runId: id, canvasId: id,
            conversationId: conversationIdSchema, expectedControlRevision: z.number().int().nonnegative(),
            expectedAttemptId: z.string().nullable(), checkpointId: id.optional(), signature: z.string().optional() }).strict().safeParse(raw);
        if (!parsed.success) throw modelError('AGENT_CONTROL_TARGET_REQUIRED', '控制操作缺少明确任务身份，请刷新客户端后重试', 409);
        if (parsed.data.projectId !== projectId) throw modelError('AGENT_CONTROL_STALE', '控制操作不属于当前项目', 409);
        return parsed.data;
    }
    function controlReceipt(state: AgentState, action: 'stop' | 'resume' | 'confirm', input: { requestId: string }, fingerprint: string) {
        const runs = [state.run, ...(state.runs || []), ...Object.values(state.workspaces || {}).map(space => space.run)];
        const old = runs.flatMap(run => run?.controlReceipts || []).find(item => item.requestId === input.requestId);
        if (old && (old.action !== action || old.fingerprint !== fingerprint)) throw modelError('AGENT_CONTROL_CONFLICT', '控制请求标识已用于其他目标或参数', 409);
        return old;
    }
    function targetRun(state: AgentState, input: ReturnType<typeof targetInput>) {
        const run = state.run?.id === input.runId ? state.run : state.runs?.find(item => item.id === input.runId);
        if (!run || run.id !== input.runId || (run.conversationId || 'default') !== input.conversationId ||
            (run.canvasId || state.canvasId) !== input.canvasId || (run.controlRevision || 0) !== input.expectedControlRevision ||
            (run.attemptId || null) !== input.expectedAttemptId) throw modelError('AGENT_CONTROL_STALE', '任务已变化，请刷新后重新操作', 409);
        return run;
    }
    function receipt(run: AgentRun, requestId: string, action: 'stop' | 'resume' | 'confirm', fingerprint: string, result: 'stopped' | 'resumed' | 'confirmed') {
        run.controlRevision = (run.controlRevision || 0) + 1;
        const value = { requestId, action, fingerprint, result, controlRevision: run.controlRevision, attemptId: run.attemptId || null, createdAt: Date.now() };
        (run.controlReceipts ||= []).push(value); return value;
    }
    function controlResult(state: AgentState, saved: NonNullable<AgentRun['controlReceipts']>[number]) {
        return { ...state, controlReceipt: saved };
    }
    async function stop(projectId: string, raw: unknown) {
        const input = targetInput(projectId, raw), signature = hash({ action: 'stop', ...input }), state = read(projectId);
        const prior = controlReceipt(state, 'stop', input, signature);
        if (prior) return controlResult(state, prior);
        const run = targetRun(state, input);
        if (state.run?.id !== run.id || !['queued', 'planning', 'running'].includes(run.status)) throw modelError('AGENT_CONTROL_STALE', '此任务当前不可停止', 409);
        // Close the in-memory dispatch gate before persistence; storage failure must never resume dispatch.
        const worker = workers.get(projectId); worker?.controller.abort();
        run.status = 'paused'; run.finishedAt = Date.now(); run.error = '已暂停；已完成内容保留，当前媒体请求会记录结果后停止后续任务';
        if (d.production.isActive(projectId)) d.production.pause(project(projectId), true);
        const saved = receipt(run, input.requestId, 'stop', signature, 'stopped');
        state.run = run; persist(state);
        if (run.phase === 'planning') await worker?.promise;
        return controlResult(read(projectId), saved);
    }
    function continueRun(projectId: string, raw: unknown, action: 'resume' | 'confirm') {
        const input = targetInput(projectId, raw), signature = hash({ action, ...input }), state = read(projectId);
        const prior = controlReceipt(state, action, input, signature);
        if (prior) return controlResult(state, prior);
        stateStore.assertReady(projectId);
        const run = targetRun(state, input);
        if (workers.has(projectId)) throw modelError('AGENT_BUSY', '任务仍在停止或释放，请稍后刷新重试', 409);
        if (!['paused', 'failed'].includes(run.status)) throw modelError('AGENT_CONTROL_STALE', '此任务当前不可恢复', 409);
        if (run.confirmationInvalidated) throw modelError('AGENT_STAGE_STALE', '阶段确认已因工程修改失效，请重新发送需求并提交当前阶段', 409);
        const checkpoint = run.checkpoints?.find(item => item.status === 'awaiting_confirmation');
        if (action === 'resume' && checkpoint) throw modelError('AGENT_CONFIRM_REQUIRED', '当前阶段等待明确确认，请先确认阶段', 409);
        if (action === 'confirm' && (!checkpoint || checkpoint.id !== input.checkpointId || checkpoint.signature !== input.signature)) throw modelError('AGENT_CONFIRMATION_STALE', '当前阶段确认目标已变化，请刷新任务', 409);
        if (run.canvasId && run.canvasId !== state.canvasId) activate(state, run.canvasId);
        state.run = structuredClone(run);
        if (action === 'confirm') {
            if (checkpoint!.signature !== agentStageSignature(state, checkpoint!.stage)) throw modelError('AGENT_STAGE_STALE', '工程已变化，请重新提交当前阶段', 409);
            confirmAgentStage(state);
        }
        for (const operation of state.run.operations || []) if (operation.status === 'failed') operation.status = 'interrupted';
        state.run.attemptId = randomUUID(); state.run.attemptStartedAt = Date.now();
        state.run.status = state.run.planned ? 'running' : 'queued'; state.run.finishedAt = undefined; state.run.error = undefined; state.run.errorCode = undefined;
        const saved = receipt(state.run, input.requestId, action, signature, action === 'confirm' ? 'confirmed' : 'resumed');
        persist(state);
        if (d.production.read(project(projectId))?.status === 'paused' && state.run.phase === 'film') d.production.pause(project(projectId), false);
        schedule(projectId); return controlResult(read(projectId), saved);
    }
    const resume = (projectId: string, raw: unknown) => continueRun(projectId, raw, 'resume');
    const confirm = (projectId: string, raw: unknown) => continueRun(projectId, raw, 'confirm');
    function repair(projectId: string) {
        if (workers.has(projectId)) throw modelError('AGENT_BUSY', '任务仍在释放，请稍后同步', 409);
        stateStore.repair(projectId);
        const state = read(projectId); recoverAgentState(state, requestId => !!d.media.findByRequestId(requestId)); persist(state);
        return get(projectId);
    }

    function update(projectId: string, raw: unknown) {
        const input = z.object({
            revision: z.number().int(),
            canvasId: id.optional(),
            settings: agentSettingsSchema.optional(),
            artifacts: agentArtifactsSchema.optional(),
            selection: z.object({kind: z.enum(['asset', 'image', 'video']), targetId: id, taskId: id}).optional()
        }).parse(raw);
        const state = read(projectId);
        assertRevision(state, input.revision);
        if (agentRunning(state) || workers.has(projectId)) throw modelError('AGENT_BUSY', '请先暂停制作，再修改工程', 409);
        if (input.canvasId) activate(state, input.canvasId);
        if (input.settings) {
            state.settings = input.settings;
            if (state.run && !agentRunning(state)) state.run.settings = structuredClone(input.settings);
        }
        if (!input.artifacts && !input.selection) {
            persist(state);
            return get(projectId, state.canvasId);
        }
        if (input.artifacts) {
            for (const shot of state.artifacts.shots.filter(item => item.locked)) {
                if (input.artifacts.shots.findIndex(item => item.id === shot.id) !== state.artifacts.shots.findIndex(item => item.id === shot.id)) throw modelError('TARGET_LOCKED', `镜头「${shot.title}」已锁定，请先解锁再调整顺序`, 409);
            }
            preserveReviews(input.artifacts, state.artifacts);
            state.artifacts = input.artifacts;
        }
        if (input.selection) {
            const {kind, targetId, taskId} = input.selection;
            const task = state.tasks.find(t => t.id === taskId && t.kind === kind && t.targetId === targetId && t.status === 'succeeded' && t.url);
            if (!task) throw modelError('VERSION_NOT_FOUND', '此版本不可用');
            const target = kind === 'asset' ? state.artifacts.assets.find(a => a.id === targetId) : state.artifacts.shots.find(s => s.id === targetId);
            if (target?.locked) throw modelError('TARGET_LOCKED', '请先解锁再切换采用版本');
            if (!target) throw modelError('TARGET_NOT_FOUND', '版本目标已不存在', 404);
            const changed = state.selections[kind + ':' + targetId] !== taskId || kind === 'asset' && !!state.artifacts.assets.find(a => a.id === targetId)?.adoptedReferenceId;
            if (kind === 'video' && changed) state.filmNeedsUpdate = true;
            const historical = target.reviewHistory?.filter(record => record.kind === kind && record.taskId === taskId).at(-1);
            const review = historical ? {
                status: historical.status,
                notes: historical.notes,
                taskId: historical.taskId
            } : {status: 'pending' as const};
            if (kind === 'asset') {
                const asset = state.artifacts.assets.find(a => a.id === targetId)!;
                asset.adoptedReferenceId = undefined;
                if (changed) asset.review = review;
            }
            if (kind === 'image' && changed) state.artifacts.shots.find(s => s.id === targetId)!.imageReview = review;
            if (kind === 'video' && changed) state.artifacts.shots.find(s => s.id === targetId)!.review = review;
            state.selections[kind + ':' + targetId] = taskId;
        }
        validate(state);
        validateOrdinaryAssets(state);
        state.revision++;
        if (state.run?.planned) {
            if (state.run.checkpoints?.some(item => item.status === 'awaiting_confirmation')) {
                state.run.checkpoints = [];
                state.run.confirmationInvalidated = true;
            }
            state.run.toolDriven = false;
            state.run.phase = 'assets';
            state.run.status = 'paused';
            state.run.finishedAt = Date.now();
            state.run.only = undefined;
            state.run.scopeShotId = undefined;
            state.run.error = state.run.confirmationInvalidated ? '阶段确认已失效，请重新发送需求并提交当前阶段' : '工程已更新，继续制作时只补做受影响的任务';
        }
        return save(state, true);
    }

    function remove(projectId: string, raw: unknown) {
        const input = z.object({
            requestId: z.string().uuid(),
            revision: z.number().int(),
            canvasId: id.optional(),
            targets: z.array(z.object({kind: z.enum(['shot', 'asset', 'reference']), id}).strict()).min(1).max(80)
        }).strict().parse(raw);
        const targets = [...new Map(input.targets.map(item => [item.kind + ':' + item.id, item])).values()].sort((a, b) => (a.kind + ':' + a.id).localeCompare(b.kind + ':' + b.id));
        const state = read(projectId), signature = hash(targets),
            receipt = state.removals?.find(item => item.requestId === input.requestId);
        if (receipt) {
            if (receipt.signature !== signature) throw modelError('IDEMPOTENCY_CONFLICT', '此移除请求已用于不同内容', 409);
            return state;
        }
        assertRevision(state, input.revision);
        if (agentRunning(state) || workers.has(projectId) || d.production.isActive(projectId)) throw modelError('AGENT_BUSY', '请先暂停并等待当前制作结束，再移除工程内容', 409);
        if (input.canvasId) activate(state, input.canvasId);
        if (state.tasks.some(task => !terminal.has(d.media.findByRequestId(task.requestId)?.status || task.status))) throw modelError('AGENT_MEDIA_PENDING', '仍有未结束或提交结果待核对的媒体任务，请先在任务中心处理', 409);
        if ((state.removals?.length || 0) >= 128) throw modelError('AGENT_REMOVAL_LIMIT', '此工程的移除记录已达上限');
        removeAgentItems(state, targets);
        validate(state);
        validateOrdinaryAssets(state);
        state.revision++;
        state.filmNeedsUpdate = true;
        state.removals = [...(state.removals || []), {
            requestId: input.requestId,
            signature,
            targets,
            revision: state.revision,
            createdAt: Date.now()
        }];
        if (state.run) {
            if (state.run.checkpoints?.some(item => item.status === 'awaiting_confirmation')) state.run.confirmationInvalidated = true;
            state.run.toolDriven = false;
            state.run.status = 'paused';
            state.run.finishedAt = Date.now();
            state.run.phase = 'assets';
            state.run.only = undefined;
            state.run.scopeShotId = undefined;
            state.run.checkpoints = [];
            state.run.filmSignature = undefined;
            state.run.filmCreatedAt = undefined;
            state.run.error = state.run.confirmationInvalidated ? '阶段确认已失效，请重新发送需求并提交当前阶段' : '工程内容已移除，媒体文件与任务历史保留；可调整方案后继续';
            state.run.errorCode = undefined;
        }
        return save(state, true);
    }

    function regenerate(projectId: string, raw: unknown) {
        const input = z.object({
            revision: z.number().int(),
            canvasId: id.optional(),
            conversationId: conversationIdSchema.default('default'),
            kind: z.enum(['asset', 'image', 'video']),
            targetId: id,
            requestId: z.string().uuid()
        }).parse(raw), state = read(projectId);
        if (state.run?.id === input.requestId) return state;
        assertRevision(state, input.revision);
        if (agentRunning(state) || workers.has(projectId)) throw modelError('AGENT_BUSY', '请先暂停当前制作', 409);
        if (input.canvasId) activate(state, input.canvasId);
        const target = input.kind === 'asset' ? state.artifacts.assets.find(item => item.id === input.targetId) : state.artifacts.shots.find(item => item.id === input.targetId);
        if (!target) throw modelError('TARGET_NOT_FOUND', '重做目标已不存在', 404);
        if (target.locked) throw modelError('TARGET_LOCKED', '请先解锁再重做', 409);
        if (uncertainTarget(state, input.kind, input.targetId)) throw modelError('SUBMISSION_UNKNOWN', '此目标仍有提交结果未确认的任务，请先在任务中心核对', 409);
        if (state.settings.useImages && input.kind === 'image' && state.artifacts.shots.find(item => item.id === input.targetId)!.assetIds.some(assetId => !taskCurrent(state, 'asset', assetId))) throw modelError('DEPENDENCY_MISSING', '上游资产尚未完成或已过期，请先补齐', 409);
        if (state.settings.useImages && input.kind === 'asset' && (target as AgentAsset).parentId && !taskCurrent(state, 'asset', (target as AgentAsset).parentId!)) throw modelError('DEPENDENCY_MISSING', '上游资产尚未完成或已过期，请先补齐', 409);
        if (state.settings.useImages && input.kind === 'video' && !taskCurrent(state, 'image', input.targetId)) throw modelError('DEPENDENCY_MISSING', '分镜图尚未完成或已过期，请先补齐', 409);
        taskInput(state, input.kind, input.targetId);
        state.run = {
            id: input.requestId,
            status: 'running',
            phase: input.kind === 'asset' ? 'assets' : input.kind === 'image' ? 'images' : 'video',
            goal: input.kind === 'video' ? 'video' : 'images',
            message: '局部重新生成',
            startedAt: Date.now(),
            taskCount: 0,
            planned: true,
            only: {kind: input.kind, targetId: input.targetId},
            canvasId: state.canvasId,
            conversationId: state.conversations?.find(item => item.id === input.conversationId)?.id || 'default',
            executionMode: 'auto'
        };
        save(state);
        schedule(projectId);
        return state;
    }

    function regenerateBatch(projectId: string, raw: unknown) {
        const input = z.object({
            requestId: z.string().uuid(),
            revision: z.number().int(),
            canvasId: id,
            conversationId: conversationIdSchema.default('default'),
            kind: z.enum(['image', 'video']),
            targetIds: z.array(id).min(1).max(80)
        }).parse(raw), state = read(projectId);
        if (state.run?.id === input.requestId) return state;
        assertRevision(state, input.revision);
        if (agentRunning(state) || workers.has(projectId)) throw modelError('AGENT_BUSY', '请先暂停当前制作', 409);
        if (!state.conversations?.some(item => item.id === input.conversationId)) throw modelError('CONVERSATION_NOT_FOUND', '对话已不存在', 404);
        const plan = previewBatch(projectId, input);
        if (plan.limitExceeded) throw modelError('TASK_LIMIT', `本批次需要生成 ${plan.generateCount} 项，超过每轮 ${plan.maxTasks} 项上限，请缩小选择或调整设置`, 409);
        if (!plan.canApply) throw modelError('AGENT_BATCH_BLOCKED', '批量目标包含锁定、依赖缺失或提交未知的镜头，请按预览处理', 409);
        if (!plan.generateCount) return state;
        activate(state, input.canvasId);
        state.run = {
            id: input.requestId,
            status: 'running',
            phase: input.kind === 'image' ? 'images' : 'video',
            goal: input.kind === 'image' ? 'images' : 'video',
            message: '批量补做受影响镜头',
            startedAt: Date.now(),
            taskCount: 0,
            planned: true,
            batch: {kind: input.kind, targetIds: plan.targetIds},
            canvasId: state.canvasId,
            conversationId: input.conversationId,
            executionMode: 'auto'
        };
        save(state);
        schedule(projectId);
        return state;
    }

    function retryFailed(projectId: string, raw: unknown) {
        const input = z.object({
            revision: z.number().int(),
            canvasId: id,
            conversationId: conversationIdSchema.default('default'),
            requestId: z.string().uuid(),
            kind: z.enum(['asset', 'image', 'video']),
            targetId: id
        }).parse(raw), state = read(projectId);
        if (state.run?.id === input.requestId) return state;
        assertRevision(state, input.revision);
        if (agentRunning(state) || workers.has(projectId)) throw modelError('AGENT_BUSY', '请先暂停当前制作', 409);
        if (!state.conversations?.some(item => item.id === input.conversationId)) throw modelError('CONVERSATION_NOT_FOUND', '对话已不存在', 404);
        const space: AgentState = input.canvasId === state.canvasId ? state : {...state, ...(state.workspaces?.[input.canvasId] || emptyWorkspace(projectId, input.canvasId))};
        canvasFor(projectId, input.canvasId);
        const failed = space.tasks.filter(task => task.kind === input.kind && task.targetId === input.targetId && ['failed', 'cancelled', 'detached'].includes(d.media.findByRequestId(task.requestId)?.status || task.status)).at(-1);
        if (!failed) throw modelError('TASK_NOT_FAILED', '此目标没有可恢复的失败任务', 409);
        if (uncertainTarget(space, input.kind, input.targetId)) throw modelError('SUBMISSION_UNKNOWN', '此目标存在提交未知任务，请先在任务中心核对', 409);
        if (taskCurrent(space, input.kind, input.targetId)) return state;
        const target = input.kind === 'asset' ? space.artifacts.assets.find(item => item.id === input.targetId) : space.artifacts.shots.find(item => item.id === input.targetId);
        if (!target || target.locked) throw modelError('TARGET_LOCKED', '目标已删除或锁定，请先检查工程', 409);
        if (space.settings.useImages && input.kind === 'image' && space.artifacts.shots.find(item => item.id === input.targetId)!.assetIds.some(assetId => !taskCurrent(space, 'asset', assetId))) throw modelError('DEPENDENCY_MISSING', '请先补齐上游资产', 409);
        if (space.settings.useImages && input.kind === 'video' && !taskCurrent(space, 'image', input.targetId)) throw modelError('DEPENDENCY_MISSING', '请先补齐分镜图', 409);
        activate(state, input.canvasId);
        state.run = {
            id: input.requestId,
            status: 'running',
            phase: input.kind === 'asset' ? 'assets' : input.kind === 'image' ? 'images' : 'video',
            goal: input.kind === 'video' ? 'video' : 'images',
            message: '恢复失败的媒体目标',
            startedAt: Date.now(),
            taskCount: 0,
            planned: true,
            batch: {kind: input.kind === 'asset' ? 'image' : input.kind, targetIds: [input.targetId]},
            canvasId: state.canvasId,
            conversationId: input.conversationId,
            executionMode: 'auto'
        };
        if (input.kind === 'asset') {
            state.run.batch = undefined;
            state.run.only = {kind: 'asset', targetId: input.targetId};
        }
        save(state);
        schedule(projectId);
        return state;
    }

    function film(projectId: string, raw: unknown) {
        const input = z.object({
            revision: z.number().int(),
            canvasId: id.optional(),
            conversationId: conversationIdSchema.default('default'),
            requestId: z.string().uuid(),
            delivery: z.enum(['draft', 'reviewed']).default('draft')
        }).parse(raw), state = read(projectId);
        if (state.run?.id === input.requestId) return state;
        assertRevision(state, input.revision);
        if (agentRunning(state) || workers.has(projectId)) throw modelError('AGENT_BUSY', '请先暂停当前制作', 409);
        if (input.canvasId) activate(state, input.canvasId);
        if (!state.artifacts.shots.length || state.artifacts.shots.some(s => !taskCurrent(state, 'video', s.id))) throw modelError('FILM_INCOMPLETE', '请先完成每个镜头的当前视频版本并处理需修改的审查结果');
        if (input.delivery === 'reviewed' && filmReviewIssues(state).length) throw modelError('FILM_REVIEW_REQUIRED', filmReviewIssues(state).join('；'), 409);
        state.run = {
            id: input.requestId,
            status: 'running',
            phase: 'film',
            goal: 'film',
            message: input.delivery === 'reviewed' ? '合成审查通过的成片' : '合成已采用的镜头草稿',
            delivery: input.delivery,
            startedAt: Date.now(),
            taskCount: 0,
            planned: true,
            canvasId: state.canvasId,
            conversationId: input.conversationId,
            executionMode: 'auto'
        };
        save(state);
        schedule(projectId);
        return state;
    }

    function mergeCanvas(projectId: string, canvasId: string, document: AgentCanvas, editing = false) {
        if (!hasAssistant(projectId)) return document;
        const root = read(projectId),
            state = root.canvasId === canvasId ? root : {...root, ...(root.workspaces?.[canvasId] || emptyWorkspace(projectId, canvasId))};
        const canonical = documentFor(projectId, canvasId);
        if (editing) normalizeOrdinaryBindings(state, document, canonical);
        if (!state.canvasPublished) return refreshOrdinaryAssets(state, document);
        // A discussion may save new attachments, but only published references belong on the canvas.
        const published = new Set(canonical.nodes.filter(node => node.data?.agentKind === 'reference').map(node => node.data.targetId));
        const projection = previewOnly(state) ? {
            ...state,
            references: state.references.filter(ref => published.has(ref.id) || !!ref.jobId || ref.sourceCanvasId === canvasId && canonical.nodes.some(node => node.id === ref.sourceNodeId))
        } : state;
        const projected = projectCanvas(projection, canonical),
            owned = new Map(projected.nodes.filter(n => n.data?.agentManaged).map(n => [n.id, n]));
        const key = (e: any) => JSON.stringify([e.source, e.target, e.sourceHandle, e.targetHandle]);
        const ownedEdges = (doc: AgentCanvas) => doc.edges.filter(e => owned.has(e.target)).map(key).sort();
        if (editing && JSON.stringify(ownedEdges(projected)) !== JSON.stringify(ownedEdges(document))) {
            assertRevision(state, Number(document.meta?.agentRevision));
            if (agentRunning(state) || workers.has(projectId)) throw modelError('AGENT_BUSY', '请暂停制作后修改引用连线', 409);
            if (!state.settings.useImages) throw modelError('REFERENCE_DISABLED', '请先启用图片参考，再修改引用连线');
            const editable = (e: any) => ['image', 'asset'].includes(owned.get(e.target)?.data.agentKind) && e.targetHandle === 'reference' && e.sourceHandle === 'image';
            const fixed = (doc: AgentCanvas) => doc.edges.filter(e => owned.has(e.target) && !editable(e)).map(key).sort();
            if (JSON.stringify(fixed(projected)) !== JSON.stringify(fixed(document))) throw modelError('AGENT_CONNECTION_INVALID', '分镜到视频、视频到成片的连线由工程维护；可修改图片节点的参考连线');
            const incomingRefs = (nodeId: string) => document.edges.filter(e => e.target === nodeId && editable(e)).map(e => {
                const source = owned.get(e.source);
                if (!source) {
                    const reference = state.references.find(ref => ref.kind === 'image' && !ref.removedAt && ref.sourceCanvasId === canvasId && ref.sourceNodeId === e.source);
                    if (reference) return {referenceId: reference.id};
                    throw modelError('AGENT_CONNECTION_INVALID', '请先让创作助手读取此画布资料，再连接到图片节点');
                }
                const kind = source.data.agentKind, targetId = source.data.targetId;
                if (kind === 'asset') return {assetId: targetId as string};
                const reference = kind === 'reference' ? state.references.find(r => r.id === targetId && r.kind === 'image') : kind === 'image' ? state.references.find(r => r.id === 'generated:' + selectedTask(state, 'image', targetId)?.id) : undefined;
                if (!reference) throw modelError('AGENT_CONNECTION_INVALID', '此节点没有可用的参考图片');
                return {referenceId: reference.id};
            });
            const unique = (ids: (string | undefined)[]) => [...new Set(ids.filter((id): id is string => !!id))];
            const before = JSON.stringify(state.artifacts);
            for (const shot of state.artifacts.shots) {
                const refs = incomingRefs(agentNodeId('image', shot.id)), assetIds = unique(refs.map(r => r.assetId)),
                    referenceIds = unique(refs.map(r => r.referenceId));
                if (shot.locked && (JSON.stringify([...shot.assetIds].sort()) !== JSON.stringify([...assetIds].sort()) || JSON.stringify([...shot.referenceIds].sort()) !== JSON.stringify([...referenceIds].sort()))) throw modelError('TARGET_LOCKED', '请先解锁镜头再修改引用');
                shot.assetIds = assetIds;
                shot.referenceIds = referenceIds;
                const bindings = (shot.characterLooks || []).filter(binding => assetIds.includes(binding.characterId) && assetIds.includes(binding.lookId))
                    .map(binding => ({
                        ...binding,
                        viewIds: binding.viewIds?.filter(viewId => assetIds.includes(viewId))
                    }));
                for (const lookId of assetIds) {
                    const look = state.artifacts.assets.find(asset => asset.id === lookId && asset.kind === 'look');
                    if (!look?.parentId || !assetIds.includes(look.parentId) || bindings.some(binding => binding.characterId === look.parentId)) continue;
                    bindings.push({
                        characterId: look.parentId,
                        lookId,
                        viewIds: assetIds.filter(id => state.artifacts.assets.find(asset => asset.id === id && asset.kind === 'view') && assetBelongsTo(state.artifacts.assets, id, lookId))
                    });
                }
                shot.characterLooks = bindings.length ? bindings : undefined;
            }
            for (const asset of state.artifacts.assets) {
                const refs = incomingRefs(agentNodeId('asset', asset.id)), parents = unique(refs.map(r => r.assetId)),
                    referenceIds = unique(refs.map(r => r.referenceId));
                if (parents.length > 1) throw modelError('AGENT_CONNECTION_INVALID', '派生资产只能指定一个上游资产，其余素材请通过图片参考连接');
                const next = {
                    ...asset,
                    parentId: parents[0],
                    adoptedReferenceId: referenceIds.includes(asset.adoptedReferenceId || '') ? asset.adoptedReferenceId : undefined
                };
                next.referenceIds = referenceIds.filter(id => id !== next.adoptedReferenceId);
                if (asset.locked && hash({...asset, referenceIds: [...asset.referenceIds].sort()}) !== hash({
                    ...next,
                    referenceIds: [...next.referenceIds].sort()
                })) throw modelError('TARGET_LOCKED', '请先解锁资产再修改引用');
                Object.assign(asset, next);
            }
            validate(state);
            if (before !== JSON.stringify(state.artifacts)) {
                state.revision++;
                if (state.run?.planned) {
                    if (state.run.checkpoints?.some(item => item.status === 'awaiting_confirmation')) {
                        state.run.checkpoints = [];
                        state.run.confirmationInvalidated = true;
                    }
                    state.run.toolDriven = false;
                    state.run.phase = 'assets';
                    state.run.status = 'paused';
                    state.run.finishedAt = Date.now();
                    state.run.only = undefined;
                    state.run.scopeShotId = undefined;
                    state.run.error = state.run.confirmationInvalidated ? '阶段确认已失效，请重新发送需求并提交当前阶段' : '引用已更新，继续制作时只补做受影响的任务';
                }
                if (root.canvasId === canvasId) persist(state); else {
                    root.workspaces![canvasId] = workspace(state);
                    root.revision = state.revision;
                    persist(root);
                }
            }
        }
        const incoming = new Map(document.nodes.map(node => [node.id, node]));
        if (editing) for (const node of document.nodes) {
            const before = canonical.nodes.find(item => item.id === node.id);
            if (before?.data?.agentManaged && node.data && node.data.layoutMode === undefined && JSON.stringify(before.position) !== JSON.stringify(node.position)) node.data.layoutMode = 'manual';
        }
        for (const node of canonical.nodes.filter(n => n.data?.agentManaged)) if (!incoming.has(node.id)) document.nodes.push(node);
        return refreshOrdinaryAssets(state, projectCanvas(projection, document));
    }

    function get(projectId: string, canvasId?: string, conversationId?: string) {
        const state = read(projectId);
        if (!state.mirrorPending && !previewOnly(state)) sync(state);
        const selectedConversation = conversationId || state.conversation?.id || 'default';
        if (!state.conversations?.some(item => item.id === selectedConversation)) throw modelError('CONVERSATION_NOT_FOUND', '对话已不存在', 404);
        const response = canvasId && canvasId !== state.canvasId ? {...structuredClone(state), ...(state.workspaces?.[canvasId] || emptyWorkspace(projectId, canvasId))} : structuredClone(state);
        response.conversation = structuredClone(state.conversations.find(item => item.id === selectedConversation)!);
        response.messages = response.messages.filter(item => (item.conversationId || 'default') === selectedConversation);
        response.proposals = (response.proposals || []).filter(item => item.conversationId === selectedConversation);
        response.runs = (state.runs || []).filter(item => (item.conversationId || 'default') === selectedConversation);
        response.run = response.run && (response.run.conversationId || 'default') === selectedConversation ? response.run :
            response.runs.filter(item => (item.canvasId || state.canvasId) === response.canvasId).at(-1);
        response.conversations = structuredClone(state.conversations);
        const taskLocations = [...state.tasks.map(task => ({
            task,
            space: state
        })), ...Object.values(state.workspaces || {}).flatMap(space => space.tasks.map(task => ({task, space}))),
            ...(state.archivedTasks || []).map(task => ({task, space: undefined}))];
        response.staleTargets = [...staleTargets(response)];
        response.conversationTasks = taskLocations.filter(({task}) => (task.conversationId || 'default') === selectedConversation).sort((a, b) => a.task.createdAt - b.task.createdAt).map(({
                                                                                                                                                                                                task,
                                                                                                                                                                                                space
                                                                                                                                                                                            }) => {
            const canvasId = task.canvasId || space?.canvasId, canvasAvailable = !!canvasId && !!d.canvas(canvasId);
            const target = task.kind === 'asset' ? space?.artifacts.assets.find(item => item.id === task.targetId) : space?.artifacts.shots.find(item => item.id === task.targetId);
            const targetTitle = task.kind === 'asset' ? (space?.artifacts.assets.find(item => item.id === task.targetId)?.title) : (space?.artifacts.shots.find(item => item.id === task.targetId)?.title);
            const selectedId = space?.selections[task.kind + ':' + task.targetId] || space?.tasks.filter(candidate => candidate.kind === task.kind && candidate.targetId === task.targetId && candidate.status === 'succeeded' && candidate.url).at(-1)?.id;
            return {
                ...structuredClone(task),
                canvasId,
                targetTitle: task.targetTitle || targetTitle,
                canvasAvailable,
                targetAvailable: canvasAvailable && !!target,
                targetLocked: !!target?.locked,
                selected: selectedId === task.id,
                needsUpdate: !!space && staleTargets({...state, ...space}).has(task.kind + ':' + task.targetId),
                versions: space?.tasks.filter(candidate => candidate.kind === task.kind && candidate.targetId === task.targetId && candidate.status === 'succeeded' && candidate.url)
                    .map(candidate => ({
                        id: candidate.id,
                        url: candidate.url!,
                        createdAt: candidate.createdAt,
                        elapsedMs: candidate.elapsedMs,
                        finishedAt: candidate.finishedAt,
                        params: candidate.params,
                        firstFrameInfo: candidate.firstFrameInfo,
                        metadata: candidate.metadata
                    }))
            };
        });
        if (agentRunning(state)) {
            response.activeRun = structuredClone(state.run);
            response.activeTasks = structuredClone(state.tasks);
        }
        try {
            const selected = selectAgentChatModel(d.store, {
                projectId,
                override: state.settings.text,
                imageCount: state.settings.useImages ? state.references.filter(ref => ref.kind === 'image' && !ref.removedAt).length : 0,
                mode: state.settings.imageUnderstanding
            });
            response.resolvedTextModel = {id: selected.model.model.id, name: selected.model.model.displayName};
        } catch (error) {
            response.modelError = (error as Error).message;
        }
        return response;
    }

    function prepareCanvasDeletion(projectId: string, canvasId: string) {
        if (!hasAssistant(projectId)) return;
        const state = read(projectId), target = state.canvasId === canvasId ? state : state.workspaces?.[canvasId];
        if (target?.canvasPublished) throw modelError('AGENT_CANVAS_MANAGED', '画布包含助手制作内容，请先保留该画布', 409);
        if (target?.run && ['queued', 'planning', 'running'].includes(target.run.status) || state.canvasId === canvasId && workers.has(projectId)) throw modelError('AGENT_BUSY', '此画布正在执行助手任务，请先暂停', 409);
        const archived = target?.tasks.map(task => ({...task, canvasId: task.canvasId || canvasId})) || [];
        if (state.canvasId === canvasId) {
            const replacement = d.db.query('SELECT id FROM canvases WHERE projectId=? AND id<>? ORDER BY updatedAt DESC LIMIT 1').get(projectId, canvasId) as {
                id: string
            } | null;
            if (!replacement) throw modelError('CANVAS_REQUIRED', '项目至少需要保留一张画布', 409);
            activate(state, replacement.id);
        }
        if (archived.length) (state.archivedTasks ||= []).push(...archived);
        if (state.workspaces) delete state.workspaces[canvasId];
        persist(state);
    }

    let recoveredAtStartup = false;
    function start() {
        if (recoveredAtStartup) return;
        // Run recovery only after startServer owns every project and has bound its listener.
        for (const row of d.db.query('SELECT projectId FROM agent_projects').all() as { projectId: string }[]) {
            const p = d.project(row.projectId);
            if (!p || !existsSync(p.directory)) continue;
            stateStore.repair(p.id);
            const state = read(p.id);
            recoverAgentState(state, requestId => !!d.media.findByRequestId(requestId));
            persist(state);
        }
        recoveredAtStartup = true;
    }
    return {
        start,
        prepareCanvasSave,
        applyCanvasEffect,
        create,
        isAgent,
        initialize,
        applyProposal,
        prepareCanvasDeletion,
        read: get,
        send,
        stop,
        resume,
        confirm,
        repair,
        update,
        remove,
        regenerate,
        previewBatch,
        regenerateBatch,
        retryFailed,
        film,
        mergeCanvas,
        resolveCanvasMedia,
        validateCanvasVideo,
        bindCanvasAssets,
        listConversations,
        conversationHistory,
        createConversation,
        renameConversation,
        addFileReference,
        addNodeReference,
        moveFileReferences,
        markFileReferencesMissing,
        restoreReferenceSnapshot,
        refreshFileReference,
        referencePreflight,
        productionPreview,
        reviewTarget,
        hasPendingWork: () => workers.size > 0 || stateStore.hasPendingMirrors()
    };
}
