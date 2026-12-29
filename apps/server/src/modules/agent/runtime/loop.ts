import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { AgentLoopProgress, AgentValidationIssue } from '@h3-video/shared/agentProject';
import type { TextImage } from '../../assets/creationAttachments';
import { modelError, type ResolvedModel } from '../../models/modelStore';
import { redact } from '../../models/modelText';
import { createAgentModelSession, type AgentToolReply } from './model';
import type { createProjectAgentRuntime } from './runtime';
import { validationSummary } from './validation';
import { agentActionLoopLimits, agentLoopLimits } from './policy';
import { buildAgentSystemPrompt } from './prompt';

export { agentLoopLimits } from './policy';
type Runtime = ReturnType<typeof createProjectAgentRuntime>;
const recoverableToolCodes = new Set(['AGENT_TOOL_NOT_FOUND', 'AGENT_TOOL_NAME_INVALID', 'AGENT_TOOL_INPUT_INVALID',
  'AGENT_SKILL_NOT_FOUND', 'AGENT_SKILL_FILE_NOT_FOUND', 'AGENT_SKILL_PATH_INVALID', 'AGENT_CONTEXT_REQUIRED',
  'AGENT_PLAN_REQUIRED', 'AGENT_STAGE_CONFIRMATION_REQUIRED', 'AGENT_STAGE_INCOMPLETE', 'AGENT_GOAL_LIMIT',
  'AGENT_SCOPE_VIOLATION', 'TARGET_NOT_FOUND', 'DEPENDENCY_MISSING', 'FILM_INCOMPLETE', 'REFERENCE_INVALID', 'DURATION_MISMATCH']);

function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && typeof value === 'object') return '{' + Object.entries(value).sort(([a], [b]) => a.localeCompare(b))
    .map(([key, child]) => JSON.stringify(key) + ':' + canonical(child)).join(',') + '}';
  return JSON.stringify(value) ?? 'null';
}

export async function runAgentPlanningLoop<T>(options: {
  model: ResolvedModel; runtime: Runtime; input: unknown; images?: TextImage[]; signal: AbortSignal; timeoutMs: number;
  validate: (raw: unknown) => T; requiresProject: (result: T) => boolean;
  onProgress: (progress: AgentLoopProgress) => void; onYield?: () => T; limits?: Partial<typeof agentLoopLimits>; attemptId?: string;
}): Promise<T> {
    const limits = {...agentLoopLimits, ...(options.runtime.hasActions ? agentActionLoopLimits : {}), ...options.limits};
    const progress: AgentLoopProgress = {
        attemptId: options.attemptId || randomUUID(), status: 'running', rounds: 0, toolCalls: 0,
        maxRounds: limits.maxRounds, maxToolCalls: limits.maxToolCalls, startedAt: Date.now()
    };
    const signal = options.signal;
    let remainingModelMs = options.timeoutMs;
    let invalidToolInputs = 0;
    const repairs = new Map<string, { attempts: number; signatures: Map<string, number> }>();
    let latestInvalid: { tool: string; issues: AgentValidationIssue[] } | undefined;
    const cumulativeTimeout = (requestBudgetMs = 0) => {
        const seconds = (ms: number) => ms >= 1000 ? Math.ceil(ms / 1000) : ms / 1000;
        return modelError('TEXT_TIMEOUT', redact(
            `Agent 使用文本模型「${options.model.model.displayName || options.model.model.modelKey}」的本次累计等待已达到上限 ${seconds(options.timeoutMs)} 秒（第 ${progress.rounds} 轮）。`
            + (requestBudgetMs > 0 ? `最后一轮仅剩 ${seconds(requestBudgetMs)} 秒额度，未收到完整回复。` : '')
            + (invalidToolInputs ? `期间有 ${invalidToolInputs} 次工具参数校验失败，修正参数也会消耗等待额度。` : '')
            + (latestInvalid ? `最近失败：${latestInvalid.tool}；${validationSummary(latestInvalid.issues)}。` : '')
            + '请在「模型与创作设置 → 更多设置」中调整「文本累计等待」，或减少本轮任务范围、更换支持工具调用的文本模型。已有资料和任务结果保留，本次不会自动重发请求。',
            [options.model.credential, ...Object.values(options.model.headers)],
        ), 504);
    };
    const system = buildAgentSystemPrompt({
        hasActions: options.runtime.hasActions,
        skillCatalog: options.runtime.listSkills()
    });
    const session = createAgentModelSession(options.model, {
        system,
        input: options.input,
        images: options.images,
        tools: options.runtime.listTools()
    });
    const seen = new Map<string, { signature: string; reply: AgentToolReply }>(),
        repetitions = new Map<string, number>();
    const effects = new Map(options.runtime.listTools().map(tool => [tool.name, tool.effect]));
    let corrections = 0;
    const save = () => options.onProgress({...progress});
    const checkContext = () => {
        if (session.contextBytes() > limits.maxContextBytes) throw modelError('AGENT_CONTEXT_LIMIT', '工具对话超过本轮上下文上限，请精简工程资料后重新发送');
    };
    try {
        save();
        for (let round = 0; round < limits.maxRounds; round++) {
            signal.throwIfAborted();
            checkContext();
            progress.rounds++;
            save();
            if (remainingModelMs <= 0) throw cumulativeTimeout();
            const requestBudgetMs = Math.max(1, remainingModelMs);
            const requestStarted = Date.now();
            const turn = await session.complete({signal, timeoutMs: requestBudgetMs}).catch(error => {
                if (!signal.aborted && error?.errorCode === 'TEXT_TIMEOUT' && error?.timeoutSource === 'request_deadline') throw cumulativeTimeout(requestBudgetMs);
                throw error;
            }).finally(() => {
                remainingModelMs -= Date.now() - requestStarted;
            });
            signal.throwIfAborted();
            checkContext();
            if (turn.calls.length) {
                if (progress.toolCalls + turn.calls.length > limits.maxToolCalls) throw modelError('AGENT_TOOL_LIMIT', 'Agent 达到本轮工具调用上限，请调整需求后重新发送');
                // Check the entire batch before running any handler.
                for (const call of turn.calls) {
                    const old = seen.get(call.id), signature = call.name + ':' + canonical(call.input);
                    if (old && old.signature !== signature) throw modelError('AGENT_TOOL_CALL_CONFLICT', '模型复用了工具调用标识但修改了参数，本轮已停止', 502);
                }
                const replies: AgentToolReply[] = [];
                for (const call of turn.calls) {
                    signal.throwIfAborted();
                    progress.toolCalls++;
                    save();
                    const signature = call.name + ':' + canonical(call.input),
                        count = (repetitions.get(signature) || 0) + 1;
                    repetitions.set(signature, count);
                    if (count > limits.maxRepeatedCalls) throw modelError('AGENT_TOOL_LOOP', '模型反复提交相同的工具请求而没有推进，本轮已停止，请调整需求或更换模型');
                    const old = seen.get(call.id);
                    if (old) {
                        replies.push(old.reply);
                        continue;
                    }
                    let content: string, failed = false;
                    try {
                        const result = await options.runtime.execute(call.name, call.input, {
                            signal,
                            modelCallId: call.id,
                            attemptId: progress.attemptId
                        });
                        content = JSON.stringify({ok: true, result});
                        repairs.delete(call.name);
                        if (latestInvalid?.tool === call.name) latestInvalid = undefined;
                        if (effects.get(call.name) !== 'read') repetitions.clear();
                    } catch (error) {
                        const code = (error as { errorCode?: string })?.errorCode;
                        if (code === 'AGENT_TOOL_INPUT_INVALID') {
                            invalidToolInputs++;
                            const issues = (error as { validationIssues?: AgentValidationIssue[] }).validationIssues;
                            if (issues?.length) {
                                latestInvalid = {tool: call.name, issues};
                                const signature = canonical(issues.map(issue => ({
                                    ...issue,
                                    path: issue.path.replace(/\.\d+(?=\.|$)/g, '.*')
                                })));
                                const repair = repairs.get(call.name) || {
                                    attempts: 0,
                                    signatures: new Map<string, number>()
                                };
                                repair.attempts++;
                                repair.signatures.set(signature, (repair.signatures.get(signature) || 0) + 1);
                                repairs.set(call.name, repair);
                                if (repair.signatures.get(signature)! >= 2 || repair.attempts >= 3) throw modelError('AGENT_TOOL_REPAIR_FAILED',
                                    `模型连续 ${repair.attempts} 次未能按协议调用 ${call.name}，已停止本次无效往返。失败字段：${validationSummary(issues)}。已有资料和任务结果保留；请更换支持工具调用的文本模型后再继续，或核对模型返回参数。增加等待时长不能修正这些字段错误。`, 502);
                            }
                        }
                        if (signal.aborted || !code || !recoverableToolCodes.has(code)) throw error;
                        failed = true;
                        content = JSON.stringify({
                            ok: false, error: {
                                code,
                                message: code === 'AGENT_TOOL_INPUT_INVALID' || recoverableToolCodes.has(code) && !code.startsWith('AGENT_TOOL_') && !code.startsWith('AGENT_SKILL_')
                                    ? (error as Error).message.slice(0, 1600) : '工具或参数无效，请按工具定义及技能目录修正；不得读取目录外文件。'
                            }
                        });
                    }
                    if (Buffer.byteLength(content) > limits.maxToolResultBytes) throw modelError('AGENT_TOOL_RESULT_LIMIT', '工具返回内容超过本轮上限，请精简工程资料');
                    const reply = {id: call.id, name: call.name, content, failed};
                    seen.set(call.id, {signature, reply});
                    replies.push(reply);
                    if (options.runtime.shouldYield()) {
                        if (!options.onYield) throw modelError('AGENT_STAGE_STOPPED', '当前阶段已结束，停止继续调用');
                        progress.status = 'yielded';
                        save();
                        return options.onYield();
                    }
                }
                session.returnTools(replies);
                continue;
            }
            try {
                let raw: unknown;
                try {
                    raw = JSON.parse(turn.text.trim().replace(/^```(?:json)?\s*|\s*```$/g, '').replace(/^~~~(?:json)?\s*|\s*~~~$/g, ''));
                } catch {
                    throw modelError('STRUCTURED_OUTPUT_INVALID', '最终回复需要是完整 JSON 对象');
                }
                const result = options.validate(raw);
                if (options.requiresProject(result)) options.runtime.assertPlanningContext();
                signal.throwIfAborted();
                progress.status = 'done';
                save();
                return result;
            } catch (error) {
                if (signal.aborted) throw error;
                const code = (error as { errorCode?: string })?.errorCode;
                if (!(error instanceof z.ZodError) && !['STRUCTURED_OUTPUT_INVALID', 'REFERENCE_INVALID', 'AGENT_CONTEXT_REQUIRED', 'AGENT_WRITE_REQUIRED', 'AGENT_DELIVERY_REQUIRED'].includes(code || '')) throw error;
                if (corrections++ >= limits.maxFinalCorrections) throw modelError(code || 'STRUCTURED_OUTPUT_INVALID', '模型未能按工具读取与工程格式要求完成规划，请调整需求或更换支持工具调用的模型', 502);
                const issue = error instanceof z.ZodError ? error.issues.slice(0, 5).map(item => item.path.join('.') + ':' + item.message).join('；') : (error as Error).message;
                session.correct('上次最终方案未通过校验，请修正后继续。' + issue.slice(0, 1600));
            }
        }
        throw modelError('AGENT_ROUND_LIMIT', 'Agent 达到本轮推理轮数上限，尚未提交工程方案，请调整需求后重新发送');
    } catch (error) {
        const failure = error;
        progress.status = options.signal.aborted ? 'cancelled' : 'failed';
        progress.errorCode = options.signal.aborted ? 'TEXT_CANCELLED' : (failure as {
            errorCode?: string
        })?.errorCode || 'AGENT_LOOP_FAILED';
        save();
        throw failure;
    }
}
