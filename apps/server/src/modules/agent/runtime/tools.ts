import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import type {AgentRuntimeEvent, AgentValidationIssue} from '@h3-video/shared/agentProject';
import {modelError} from '../../models/modelStore';
import {toolValidationIssues, validationSummary} from './validation';

export type AgentToolContext = {
    projectId: string;
    runId: string;
    signal: AbortSignal;
    modelCallId?: string;
    attemptId?: string
};
type RegisteredTool = {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
    effect: 'read' | 'write' | 'media' | 'delivery';
    activity: (input: unknown) => string | undefined;
    invoke: (input: unknown, context: AgentToolContext) => unknown | Promise<unknown>;
};

export function defineAgentTool<T extends z.ZodType>(definition: {
    name: string; description: string; input: T; effect: RegisteredTool['effect'];
    activity?: (input: z.output<T>) => string;
    execute: (input: z.output<T>, context: AgentToolContext) => unknown | Promise<unknown>;
}): RegisteredTool {
    return {
        name: definition.name, description: definition.description, effect: definition.effect,
        parameters: z.toJSONSchema(definition.input, {io: 'input', target: 'draft-7'}),
        activity: input => {
            const parsed = definition.input.safeParse(input);
            return parsed.success ? definition.activity?.(parsed.data) : undefined;
        },
        invoke: (input, context) => definition.execute(definition.input.parse(input), context)
    };
}

export function defineAgentReadTool<T extends z.ZodType>(definition: {
    name: string;
    description: string;
    input: T;
    activity?: (input: z.output<T>) => string;
    execute: (input: z.output<T>, context: AgentToolContext) => unknown | Promise<unknown>;
}): RegisteredTool {
    return defineAgentTool({...definition, effect: 'read'});
}

export function createAgentToolRegistry(definitions: RegisteredTool[]) {
    const tools = new Map<string, RegisteredTool>();
    for (const tool of definitions) {
        if (!/^[a-z][a-zA-Z0-9]*(?:\.[a-z][a-zA-Z0-9]*)+$/.test(tool.name) || tools.has(tool.name)) {
            throw modelError('AGENT_TOOL_INVALID', '工具名称无效或重复：' + tool.name);
        }
        tools.set(tool.name, tool);
    }
    return {
        list: () => [...tools.values()].map(tool => ({
            name: tool.name, description: tool.description,
            effect: tool.effect, parameters: structuredClone(tool.parameters)
        })),
        async execute(name: string, input: unknown, context: AgentToolContext, record: (event: AgentRuntimeEvent) => void) {
            const callId = randomUUID();
            const validName = typeof name === 'string' && name.length <= 128 && /^[a-z][a-zA-Z0-9]*(?:\.[a-z][a-zA-Z0-9]*)+$/.test(name);
            const title = validName ? tools.get(name)?.activity(input) : undefined;
            const emit = (type: AgentRuntimeEvent['type'], errorCode?: string, validationIssues?: AgentValidationIssue[]) => record({
                id: randomUUID(),
                runId: context.runId, callId, tool: validName ? name : 'invalid', type, createdAt: Date.now(),
                ...(context.modelCallId ? {modelCallId: context.modelCallId} : {}), ...(context.attemptId ? {attemptId: context.attemptId} : {}),
                ...(errorCode ? {errorCode} : {}), ...(validationIssues ? {validationIssues} : {}), ...(title ? {title} : {})
            });
            emit('tool.started');
            try {
                context.signal.throwIfAborted();
                if (!validName) throw modelError('AGENT_TOOL_NAME_INVALID', '工具名称无效');
                const tool = tools.get(name);
                if (!tool) throw modelError('AGENT_TOOL_NOT_FOUND', '工具未注册：' + name);
                const result = await tool.invoke(input, context);
                context.signal.throwIfAborted();
                emit('tool.completed');
                return result;
            } catch (error) {
                const cancelled = context.signal.aborted;
                const code = cancelled ? 'AGENT_CANCELLED' : error instanceof z.ZodError ? 'AGENT_TOOL_INPUT_INVALID'
                    : (error as { errorCode?: string })?.errorCode || 'AGENT_TOOL_FAILED';
                const issues = !cancelled && error instanceof z.ZodError ? toolValidationIssues(error, tools.get(name)?.parameters || {}) : undefined;
                emit(cancelled ? 'tool.cancelled' : 'tool.failed', code, issues);
                // Only schema diagnostics are persisted, not arguments, content or provider errors.
                if (error instanceof z.ZodError) {
                    throw Object.assign(modelError(code, '工具参数无效：' + name + '；' + validationSummary(issues || [])), {validationIssues: issues});
                }
                throw error;
            }
        },
    };
}
