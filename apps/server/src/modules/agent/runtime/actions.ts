import {createHash, randomUUID} from 'node:crypto';
import {z} from 'zod';
import type {
    AgentArtifacts,
    AgentGoal,
    AgentOperation,
    AgentStage,
    AgentState,
    AgentTask
} from '@h3-video/shared/agentProject';
import {modelError} from '../../models/modelStore';
import {
    projectWriteSchema,
    mediaGenerateSchema,
    productionMergeSchema,
    stageDeliverSchema,
    canvasProposeSchema
} from './schema';
import type {AgentToolContext} from './tools';

const stages: AgentStage[] = ['planning', 'assets', 'images', 'video', 'film'];
const goalStage = {plan: 'planning', images: 'images', video: 'video', film: 'film'} as const;

function canonical(value: unknown): string {
    if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
    if (value && typeof value === 'object') return '{' + Object.entries(value).sort(([a], [b]) => a.localeCompare(b))
        .map(([key, child]) => JSON.stringify(key) + ':' + canonical(child)).join(',') + '}';
    return JSON.stringify(value) ?? 'null';
}

export const agentActionHash = (value: unknown) => createHash('sha256').update(canonical(value)).digest('hex');

export function agentStageSignature(state: AgentState, stage: AgentStage) {
    const artifacts = {
        ...state.artifacts,
        assets: state.artifacts.assets.map(({review: _review, reviewHistory: _history, ...asset}) => asset),
        shots: state.artifacts.shots.map(({
                                              review: _review,
                                              imageReview: _imageReview,
                                              reviewHistory: _history,
                                              ...shot
                                          }) => shot)
    };
    return agentActionHash({
        stage, goal: state.run?.goal, artifacts,
        selections: stage === 'planning' ? undefined : Object.fromEntries(Object.entries(state.selections).filter(([key]) =>
            stage === 'assets' ? key.startsWith('asset:') : stage === 'images' ? !key.startsWith('video:') : true))
    });
}

export function confirmAgentStage(state: AgentState) {
    const pending = state.run?.checkpoints?.slice().reverse().find(item => item.status === 'awaiting_confirmation');
    if (!pending) return;
    if (pending.signature !== agentStageSignature(state, pending.stage)) throw modelError('AGENT_STAGE_STALE', '工程已变化，请重新提交当前阶段后确认', 409);
    pending.status = 'confirmed';
    pending.confirmedAt = Date.now();
}

type Dependencies = {
    projectId: string;
    runId: string;
    read: () => AgentState;
    persist: (state: AgentState) => unknown;
    save: (state: AgentState) => unknown;
    apply: (state: AgentState, artifacts: AgentArtifacts) => void;
    current: (state: AgentState, kind: AgentTask['kind'], targetId: string) => boolean;
    preflight: (state: AgentState) => void;
    prepareGenerate: (state: AgentState, kind: AgentTask['kind'], targetIds: string[]) => unknown;
    generate: (kind: AgentTask['kind'], targetIds: string[], signal: AbortSignal) => Promise<unknown>;
    merge: (signal: AbortSignal) => Promise<unknown>;
    film: (state: AgentState) => { status: string; outputUrl?: string } | undefined;
    modelName: string;
    inputNote?: string;
    propose?: (state: AgentState, artifacts: AgentArtifacts, goal: AgentGoal) => unknown;
    proposeCanvas?: (state: AgentState, input: z.output<typeof canvasProposeSchema>) => unknown;
};

export function createAgentActions(d: Dependencies) {
    function read() {
        const state = d.read();
        if (state.projectId !== d.projectId || state.run?.id !== d.runId) throw modelError('AGENT_CONFLICT', '工具操作不属于当前工程或任务', 409);
        return state;
    }

    function begin(tool: string, input: { operationId: string; revision: number }, context: AgentToolContext) {
        context.signal.throwIfAborted();
        if (context.projectId !== d.projectId || context.runId !== d.runId) throw modelError('AGENT_CONFLICT', '工具上下文不属于当前工程或任务', 409);
        const state = read(), signature = agentActionHash({tool, input}),
            old = state.run!.operations?.find(item => item.id === input.operationId);
        if (old && (old.tool !== tool || old.signature !== signature)) throw modelError('AGENT_OPERATION_CONFLICT', '操作标识已用于不同参数，请读取工程后为新操作使用新标识', 409);
        if (old?.status === 'done') return {state, operation: old, replay: true};
        if (old?.status === 'failed') throw modelError('AGENT_OPERATION_FAILED', '该操作已失败，请先由用户继续或重新发送；不会自动重复生成', 409);
        if (['media.generate', 'production.merge'].includes(tool) && state.run!.operations?.some(item => item.status === 'failed')) throw modelError('AGENT_OPERATION_FAILED', '本轮存在失败操作，请由用户核对后继续，不能换标识重试生成', 409);
        if (state.run!.status === 'paused' || state.run!.status === 'done') throw modelError('AGENT_STAGE_CONFIRMATION_REQUIRED', '当前阶段已交付或等待用户确认，停止继续调用制作工具', 409);
        if (input.revision !== state.revision) throw modelError('AGENT_CONFLICT', '工程修订号已变化，请重新读取工程', 409);
        if (!old && (state.run!.operations?.length || 0) >= 128) throw modelError('AGENT_OPERATION_LIMIT', '本轮持久化操作数量达到上限，请重新发送需求');
        const operation: AgentOperation = old || {
            id: input.operationId, tool, signature, status: 'running',
            // Async operations need their exact original arguments after restart. Full
            // project artifacts are already saved atomically and need not be duplicated.
            ...(['media.generate', 'production.merge'].includes(tool) ? {input: structuredClone(input)} : {}),
            createdAt: Date.now(), updatedAt: Date.now()
        };
        return {state, operation, replay: false};
    }

    function install(state: AgentState, operation: AgentOperation) {
        const entries = state.run!.operations ||= [];
        if (!entries.some(item => item.id === operation.id)) entries.push(operation);
    }

    function complete(state: AgentState, operation: AgentOperation, result: unknown) {
        install(state, operation);
        operation.status = 'done';
        operation.result = result;
        operation.updatedAt = Date.now();
        operation.errorCode = undefined;
        return result;
    }

    function allowed(state: AgentState, stage: AgentStage) {
        if (state.run!.executionMode === 'plan') throw modelError('AGENT_PLAN_ONLY', '当前为先出方案模式，应用方案并明确开始生成后才能制作');
        if (!state.run!.planned) throw modelError('AGENT_PLAN_REQUIRED', '请先调用 project_update 保存并校验本轮工程与制作目标');
        if (stages.indexOf(stage) > stages.indexOf(goalStage[state.run!.goal])) throw modelError('AGENT_GOAL_LIMIT', '此操作超出本轮已保存的制作目标');
        if (state.settings.mode !== 'staged') return;
        const prerequisites = stages.slice(0, stages.indexOf(stage)).filter(item => item !== 'assets' || state.artifacts.assets.length > 0);
        for (const prerequisite of prerequisites) {
            if (!state.run!.checkpoints?.some(item => item.stage === prerequisite && item.status === 'confirmed' && item.signature === agentStageSignature(state, prerequisite))) {
                throw modelError('AGENT_STAGE_CONFIRMATION_REQUIRED', `请先调用 stage_deliver 提交 ${prerequisite} 阶段，等待用户确认后再继续`, 409);
            }
        }
    }

    async function media(tool: string, input: { operationId: string; revision: number }, context: AgentToolContext,
                         prepare: (state: AgentState) => void, execute: () => Promise<unknown>) {
        const started = begin(tool, input, context);
        if (started.replay) return structuredClone(started.operation.result);
        prepare(started.state);
        install(started.state, started.operation);
        started.operation.status = 'running';
        started.operation.updatedAt = Date.now();
        d.save(started.state);
        try {
            const result = await execute(), state = read(),
                operation = state.run!.operations!.find(item => item.id === input.operationId)!;
            complete(state, operation, result);
            d.persist(state);
            return result;
        } catch (error) {
            const state = read(), operation = state.run!.operations!.find(item => item.id === input.operationId)!;
            operation.status = context.signal.aborted ? 'interrupted' : 'failed';
            operation.updatedAt = Date.now();
            operation.errorCode = (error as {
                errorCode?: string
            })?.errorCode || (context.signal.aborted ? 'AGENT_CANCELLED' : 'AGENT_OPERATION_FAILED');
            d.persist(state);
            throw error;
        }
    }

    return {
        shouldYield: () => ['paused', 'done'].includes(read().run!.status),
        write(input: z.output<typeof projectWriteSchema>, context: AgentToolContext) {
            const started = begin('project.update', input, context);
            if (started.replay) return structuredClone(started.operation.result);
            const {state, operation} = started;
            if (state.run!.executionMode === 'plan' || state.run!.executionMode === 'staged' && !state.run!.planned || state.run!.scopeShotId) {
                if (!d.propose) throw modelError('AGENT_PLAN_ONLY', '当前请求需要先保存修改提案');
                const result = complete(state, operation, d.propose(state, input.artifacts, input.goal));
                Object.assign(state.messages.at(-1)!, {modelName: d.modelName, inputNote: d.inputNote});
                d.persist(state);
                return result;
            }
            d.apply(state, input.artifacts);
            state.run!.goal = input.goal;
            state.run!.planned = true;
            state.run!.phase = 'planning';
            state.run!.status = 'running';
            const result = complete(state, operation, {
                revision: state.revision, goal: input.goal,
                assets: state.artifacts.assets.length, shots: state.artifacts.shots.length
            });
            // The project mutation and completed receipt are persisted together.
            d.save(state);
            return result;
        },
        proposeCanvas(input: z.output<typeof canvasProposeSchema>, context: AgentToolContext) {
            const started = begin('canvas.propose', input, context);
            if (started.replay) return structuredClone(started.operation.result);
            if (!d.proposeCanvas) throw modelError('AGENT_SCOPE_VIOLATION', '当前上下文不支持修改普通节点');
            const result = complete(started.state, started.operation, d.proposeCanvas(started.state, input));
            Object.assign(started.state.messages.at(-1)!, {modelName: d.modelName, inputNote: d.inputNote});
            d.persist(started.state);
            return result;
        },
        generate(input: z.output<typeof mediaGenerateSchema>, context: AgentToolContext) {
            const stage = {asset: 'assets', image: 'images', video: 'video'}[input.kind] as AgentStage;
            return media('media.generate', input, context, state => {
                allowed(state, stage);
                if (new Set(input.targetIds).size !== input.targetIds.length) throw modelError('AGENT_TOOL_INPUT_INVALID', '生成目标不能重复');
                const valid = input.kind === 'asset' ? state.artifacts.assets : state.artifacts.shots;
                if (input.targetIds.some(id => !valid.some(item => item.id === id))) throw modelError('TARGET_NOT_FOUND', '生成目标不存在');
                if (state.run!.scopeShotId && (input.kind === 'asset' || input.targetIds.some(id => id !== state.run!.scopeShotId))) throw modelError('AGENT_SCOPE_VIOLATION', '本轮只允许生成所选镜头');
                d.prepareGenerate(state, input.kind, input.targetIds);
                d.preflight(state);
                state.run!.phase = stage;
                state.run!.status = 'running';
            }, () => d.generate(input.kind, input.targetIds, context.signal));
        },
        merge(input: z.output<typeof productionMergeSchema>, context: AgentToolContext) {
            return media('production.merge', input, context, state => {
                allowed(state, 'film');
                if (!state.artifacts.shots.length || state.artifacts.shots.some(shot => !d.current(state, 'video', shot.id))) throw modelError('FILM_INCOMPLETE', '仍有镜头未完成或已过期，请先补齐视频');
                state.run!.phase = 'film';
                state.run!.status = 'running';
            }, () => d.merge(context.signal));
        },
        deliver(input: z.output<typeof stageDeliverSchema>, context: AgentToolContext) {
            const started = begin('stage.deliver', input, context);
            if (started.replay) return structuredClone(started.operation.result);
            const {state, operation} = started;
            allowed(state, input.stage);
            const shots = state.artifacts.shots.filter(shot => !state.run!.scopeShotId || shot.id === state.run!.scopeShotId);
            const ready = input.stage === 'planning' ? state.run!.planned : input.stage === 'assets'
                ? state.artifacts.assets.every(asset => d.current(state, 'asset', asset.id)) : input.stage === 'film'
                    ? d.film(state)?.status === 'done' && !!d.film(state)?.outputUrl
                    : shots.length > 0 && shots.every(shot => d.current(state, input.stage === 'images' ? 'image' : 'video', shot.id));
            if (!ready) throw modelError('AGENT_STAGE_INCOMPLETE', '该阶段的结果尚未齐全或已过期，不能交付');
            const existing = state.run!.checkpoints?.find(item => item.stage === input.stage && item.signature === agentStageSignature(state, input.stage));
            if (existing?.status === 'confirmed') {
                const result = complete(state, operation, {
                    revision: state.revision,
                    stage: input.stage,
                    status: 'confirmed',
                    finished: false
                });
                d.persist(state);
                return result;
            }
            const final = input.stage === goalStage[state.run!.goal],
                waiting = !final && state.settings.mode === 'staged';
            const checkpoint = {
                id: randomUUID(),
                stage: input.stage,
                revision: state.revision,
                signature: agentStageSignature(state, input.stage),
                status: waiting ? 'awaiting_confirmation' as const : 'delivered' as const,
                summary: input.summary,
                createdAt: Date.now()
            };
            state.run!.checkpoints = [...(state.run!.checkpoints || []).filter(item => item.stage !== input.stage), checkpoint];
            state.run!.phase = input.stage;
            state.run!.status = final ? 'done' : waiting ? 'paused' : 'running';
            state.run!.error = waiting ? input.summary + '；请检查结果后确认并继续' : undefined;
            if (final) state.run!.finishedAt = Date.now();
            state.messages.push({
                id: randomUUID(),
                role: 'assistant',
                text: input.summary,
                modelName: d.modelName,
                inputNote: d.inputNote,
                canvasId: state.run!.canvasId || state.canvasId,
                conversationId: state.run!.conversationId || 'default',
                createdAt: Date.now()
            });
            const result = complete(state, operation, {
                revision: state.revision, stage: input.stage, status: checkpoint.status,
                finished: final, ...(input.stage === 'film' ? {outputUrl: d.film(state)?.outputUrl} : {})
            });
            d.save(state);
            return result;
        },
    };
}

export type AgentActions = ReturnType<typeof createAgentActions>;
