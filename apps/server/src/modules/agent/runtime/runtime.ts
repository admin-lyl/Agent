import {z} from 'zod';
import type {AgentRuntimeEvent, AgentState, AgentSkillRead} from '@h3-video/shared/agentProject';
import {modelError} from '../../models/modelStore';
import {builtinAgentSkills} from './builtinSkills';
import {createAgentToolRegistry, defineAgentReadTool, defineAgentTool, type AgentToolContext} from './tools';
import type {AgentSkillDocument} from './skills';
import type {AgentActions} from './actions';
import {
    projectWriteSchema,
    mediaGenerateSchema,
    productionMergeSchema,
    stageDeliverSchema,
    canvasProposeSchema
} from './schema';
import {agentReferenceContext} from './interactions';

export const maxAgentRuntimeEvents = 400;
type ProjectOverview = Pick<AgentState, 'projectId' | 'canvasId' | 'revision' | 'settings' | 'artifacts'> & {
    references: Pick<AgentState['references'][number], 'id' | 'name' | 'kind' | 'assetId'>[];
};

export function appendAgentRuntimeEvent(state: AgentState, event: AgentRuntimeEvent) {
    if (event.runId !== state.run?.id) throw modelError('AGENT_CONFLICT', '工具执行记录不属于当前任务', 409);
    const runtime = state.runtime ||= {version: 1, events: [], droppedEvents: 0};
    runtime.events.push(event);
    const excess = runtime.events.length - maxAgentRuntimeEvents;
    if (excess > 0) {
        runtime.events.splice(0, excess);
        runtime.droppedEvents += excess;
    }
}

export function createProjectAgentRuntime(options: AgentToolContext & {
    readProject: () => AgentState;
    record: (event: AgentRuntimeEvent) => void;
    onSkillRead?: (reads: AgentSkillRead[]) => void;
    actions?: AgentActions;
}) {
    const {projectId, runId, signal} = options;
    const loaded = new Map<string, AgentSkillDocument>();
    let projectRead = false;

    function assertPlanningContext() {
        if (!projectRead || ['SKILL.md', 'references/planning.md', 'references/continuity.md'].some(path => !loaded.has('workflow/' + path))) {
            throw modelError('AGENT_CONTEXT_REQUIRED', '提交工程方案前，需要调用 project_read，并用 skills_read 读取 workflow 的 SKILL.md、references/planning.md 和 references/continuity.md');
        }
    }

    function assertMediaContext() {
        assertPlanningContext();
        if (!loaded.has('workflow/references/media.md')) throw modelError('AGENT_CONTEXT_REQUIRED', '制作或交付前，请用 skills_read 读取 workflow 的 references/media.md');
    }

    const tools = createAgentToolRegistry([
        defineAgentReadTool({
            name: 'skills.list', description: '列出宿主内置技能和资料目录，不读取正文。',
            activity: () => '查看制作流程',
            input: z.object({}).strict(), execute: () => builtinAgentSkills.list()
        }),
        defineAgentReadTool({
            name: 'skills.read', description: '读取一个已注册技能的 Markdown 正文；相对链接按 from 文档所在目录解析。',
            activity: input => ({
                'SKILL.md': '读取制作流程',
                'references/planning.md': '读取规划规则',
                'references/continuity.md': '检查引用与连续性规则',
                'references/media.md': '读取媒体制作规则'
            }[input.path] || '读取制作规则'),
            input: z.object({
                name: z.string().min(1).max(64), path: z.string().min(1).max(512).default('SKILL.md'),
                from: z.string().min(1).max(512).default('SKILL.md')
            }).strict(),
            execute: input => {
                const doc = builtinAgentSkills.read(input.name, input.path, input.from),
                    key = doc.name + '/' + doc.path;
                const bytes = [...loaded].filter(([id]) => id !== key).reduce((n, [, item]) => n + Buffer.byteLength(item.content), 0) + Buffer.byteLength(doc.content);
                if (bytes > 128 * 1024) throw modelError('AGENT_SKILL_CONTEXT_TOO_LONG', '本轮技能正文超过上下文上限');
                loaded.set(key, doc);
                options.onSkillRead?.([...loaded.values()].map(({name, path, version, sha256}) => ({
                    name,
                    path,
                    version,
                    sha256
                })));
                return doc;
            }
        }),
        defineAgentReadTool({
            name: 'project.read', description: '读取本轮绑定工程的规格、规划和资料目录，不读取其他工程、文件系统或凭据。',
            activity: () => '查看当前工程',
            input: z.object({}).strict(), execute: () => {
                const state = options.readProject();
                if (state.projectId !== projectId || state.run?.id !== runId) throw modelError('AGENT_CONFLICT', '工程或任务已变化', 409);
                projectRead = true;
                const references = agentReferenceContext(state);
                return structuredClone({
                    projectId,
                    canvasId: state.canvasId,
                    revision: state.revision,
                    settings: state.settings,
                    executionMode: state.run.executionMode || state.settings.mode,
                    canvasContext: state.run.canvasContext,
                    currentInput: {attachmentIds: references.attachmentIds, referenceIds: references.referenceIds},
                    recentRemovals: (state.removals || []).slice(-20).map(({targets, createdAt}) => ({
                        targets,
                        createdAt
                    })),
                    artifacts: state.artifacts,
                    references: state.references.filter(ref => !ref.removedAt).map(({id, name, kind, assetId}) => ({
                        id,
                        name,
                        kind,
                        assetId
                    })),
                    selections: state.selections,
                    tasks: state.tasks.map(({id, targetId, kind, status, url, jobId}) => ({
                        id,
                        targetId,
                        kind,
                        status,
                        url,
                        jobId
                    })),
                    run: {
                        id: runId, goal: state.run.goal, planned: state.run.planned, scopeShotId: state.run.scopeShotId,
                        checkpoints: state.run.checkpoints || [], operations: state.run.operations || []
                    }
                });
            }
        }),
        ...(options.actions ? [
            defineAgentTool({
                name: 'canvas.propose',
                effect: 'write',
                description: '为当前画布的普通文本、脚本或生成节点提出内容修改。nodeId 必须来自 canvasContext；不修改布局、引用、时长、开始状态或其他节点。宿主同步同一镜头的脚本与视频并保存待用户采用的提案。托管镜头使用 project_update。',
                activity: () => '整理画布修改建议',
                input: canvasProposeSchema,
                execute: (input, context) => {
                    assertPlanningContext();
                    return options.actions!.proposeCanvas(input, context);
                }
            }),
            defineAgentTool({
                name: 'project.update',
                effect: 'write',
                description: '保存本轮完整工程与目标，保留锁定和镜头范围。operationId 在本轮稳定且不能换参数，revision 使用最新工程修订号。',
                activity: input => `保存工程 · ${input.artifacts.shots.length} 个镜头`,
                input: projectWriteSchema,
                execute: (input, context) => {
                    assertPlanningContext();
                    return options.actions!.write(input, context);
                }
            }),
            defineAgentTool({
                name: 'media.generate',
                effect: 'media',
                description: '生成明确列出的资产、分镜图或视频，复用已成功结果。先完成上游依赖；不强制重做，不自动重试失败操作。',
                activity: input => `制作${{
                    asset: '资产',
                    image: '分镜图',
                    video: '视频'
                }[input.kind]} · ${input.targetIds.length} 项`,
                input: mediaGenerateSchema,
                execute: (input, context) => {
                    assertMediaContext();
                    return options.actions!.generate(input, context);
                }
            }),
            defineAgentTool({
                name: 'production.merge',
                effect: 'media',
                description: '校验并合成当前采用的视频。镜头必须完整且没有过期；返回实际成片地址。',
                activity: () => '合成成片',
                input: productionMergeSchema,
                execute: (input, context) => {
                    assertMediaContext();
                    return options.actions!.merge(input, context);
                }
            }),
            defineAgentTool({
                name: 'stage.deliver',
                effect: 'delivery',
                description: '检查并提交阶段结果，summary 向用户说明已完成内容。分阶段模式自动暂停等待确认；最终阶段结束任务。',
                activity: input => `检查并交付${{
                    planning: '规划',
                    assets: '资产',
                    images: '分镜图',
                    video: '视频',
                    film: '成片'
                }[input.stage]}`,
                input: stageDeliverSchema,
                execute: (input, context) => {
                    assertMediaContext();
                    return options.actions!.deliver(input, context);
                }
            }),
        ] : []),
    ]);
    const execute = (name: string, input: unknown, execution: {
        signal?: AbortSignal;
        modelCallId?: string;
        attemptId?: string
    } = {}) =>
        tools.execute(name, input, {
            projectId,
            runId, ...execution,
            signal: execution.signal ? AbortSignal.any([signal, execution.signal]) : signal
        }, options.record);
    return {
        listTools: tools.list, listSkills: builtinAgentSkills.list, execute, hasActions: !!options.actions,
        shouldYield: () => options.actions?.shouldYield() || false,
        readProject: async () => await execute('project.read', {}) as ProjectOverview,
        assertPlanningContext,
    };
}
