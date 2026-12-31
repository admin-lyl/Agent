import { afterEach, expect, spyOn, test } from 'bun:test';
import { z } from 'zod';
import type { ResolvedModel } from '../src/modules/models/modelStore';
import { defaultAgentSettings, type AgentState } from '@h3-video/shared/agentProject';
import { appendAgentRuntimeEvent, createProjectAgentRuntime } from '../src/modules/agent/runtime/runtime';
import { runAgentPlanningLoop } from '../src/modules/agent/runtime/loop';

type Protocol = 'openai-chat' | 'anthropic-messages';
type Call = { id: string; name: string; input: unknown; arguments?: string };
const servers: ReturnType<typeof Bun.serve>[] = [];
afterEach(() => { for (const server of servers.splice(0)) server.stop(true); });
const calls: Call[] = [
  { id: 'main', name: 'skills_read', input: { name: 'workflow' } },
  { id: 'plan', name: 'skills_read', input: { name: 'workflow', path: 'references/planning.md' } },
  { id: 'continuity', name: 'skills_read', input: { name: 'workflow', path: 'references/continuity.md' } },
  { id: 'project', name: 'project_read', input: {} },
];
function toolResponse(protocol: Protocol, list: Call[], text = '') {
  return protocol === 'anthropic-messages' ? { stop_reason: 'tool_use', content: [
    { type: 'thinking', thinking: 'private reasoning', signature: 'provider-signature' },
    ...(text ? [{ type: 'text', text }] : []), ...list.map(call => ({ type: 'tool_use', id: call.id, name: call.name, input: call.input })),
  ] } : { choices: [{ finish_reason: 'tool_calls', message: { content: text || null, reasoning_content: 'provider reasoning',
    tool_calls: list.map(call => ({ id: call.id, type: 'function', function: { name: call.name, arguments: call.arguments ?? JSON.stringify(call.input) } })) } }] };
}
function finalResponse(protocol: Protocol, artifacts: boolean | null = true) {
  const text = JSON.stringify({ reply: '已规划', goal: 'plan', artifacts });
  return protocol === 'anthropic-messages' ? { stop_reason: 'end_turn', content: [{ type: 'text', text }] }
    : { choices: [{ finish_reason: 'stop', message: { content: text } }] };
}
function setup(protocol: Protocol, respond: (index: number, body: any) => unknown | Promise<unknown>) {
  const requests: any[] = [], controller = new AbortController();
  const server = Bun.serve({ hostname: '127.0.0.1', port: 0, async fetch(request) {
    const body = await request.json(); const index = requests.push(body) - 1;
    const result = await respond(index, body);
    return result instanceof Response ? result : Response.json(result);
  } });
  servers.push(server);
  const model = { baseUrl: String(server.url).replace(/\/$/, ''), credential: '', headers: {},
    provider: { id: 'provider', authType: 'none', timeoutMs: 5000, providerType: 'custom' },
    model: { id: 'model', displayName: '测试模型', modelKey: 'gpt-4o' },
    route: { adapterType: protocol, taskType: 'text', enabled: true, params: { jsonMode: true, vision: true } },
  } as unknown as ResolvedModel;
  const state: AgentState = { version: 1, projectId: 'project', canvasId: 'canvas', revision: 0, settings: defaultAgentSettings(),
    artifacts: { title: '原工程', script: '', characters: '', setting: '', style: '', assets: [], shots: [], output: { width: 1280, height: 720, fps: 24 } },
    references: [], messages: [], tasks: [], selections: {}, updatedAt: 0,
    run: { id: 'run', status: 'planning', phase: 'planning', goal: 'plan', message: '规划', startedAt: 0, taskCount: 0, planned: false } };
  const runtime = createProjectAgentRuntime({ projectId: state.projectId, runId: state.run!.id, signal: controller.signal,
    readProject: () => state, record: event => appendAgentRuntimeEvent(state, event), onSkillRead: reads => { state.run!.skillReads = reads; } });
  const schema = z.object({ reply: z.string().min(1), goal: z.literal('plan'), artifacts: z.boolean().nullable() });
  const run = (overrides: { timeoutMs?: number; limits?: Parameters<typeof runAgentPlanningLoop>[0]['limits']; images?: { mimeType: string; data: string }[] } = {}) => runAgentPlanningLoop({
    model, runtime, input: { message: '制作短片', referenceText: [] }, signal: controller.signal, timeoutMs: 2000,
    validate: raw => schema.parse(raw), requiresProject: result => !!result.artifacts,
    onProgress: progress => { state.run!.loop = progress; }, ...overrides,
  });
  return { run, state, requests, model, controller };
}

for (const protocol of ['openai-chat', 'anthropic-messages'] as const) test(`${protocol} returns real tool results with native call IDs and preserves reasoning blocks`, async () => {
  const fixture = setup(protocol, index => index === 0 ? toolResponse(protocol, calls, '{"reply":"not final yet"}') : finalResponse(protocol));
  const result = await fixture.run({ images: [{ mimeType: 'image/png', data: 'AAAA' }] });
  expect(result.artifacts).toBe(true);expect(fixture.requests).toHaveLength(2);
  const next = fixture.requests[1];
  expect(next).not.toHaveProperty('response_format');
  expect(fixture.state.run?.loop).toMatchObject({ status: 'done', rounds: 2, toolCalls: 4 });
  expect(fixture.state.run?.skillReads).toHaveLength(3);
  expect(fixture.state.runtime?.events.filter(event => event.type === 'tool.completed').map(event => event.modelCallId)).toEqual(['main', 'plan', 'continuity', 'project']);
  expect(fixture.state.runtime?.events.every(event => event.attemptId === fixture.state.run?.loop?.attemptId)).toBe(true);
  expect(JSON.stringify(fixture.state)).not.toContain('private reasoning');
  if (protocol === 'openai-chat') {
    expect(next.tools[0].function.name).toBe('skills_list');
    expect(next.messages.find((message: any) => message.role === 'assistant').reasoning_content).toBe('provider reasoning');
    const replies = next.messages.filter((message: any) => message.role === 'tool');
    expect(replies.map((reply: any) => reply.tool_call_id)).toEqual(['main', 'plan', 'continuity', 'project']);
    expect(JSON.parse(replies[0].content).result.content).toContain('# 视频制作工作流');
    expect(next.messages.find((message: any) => message.role === 'user').content[1].image_url.url).toBe('data:image/png;base64,AAAA');
  } else {
    expect(next.tools[0].name).toBe('skills_list');
    expect(next.tools[0].input_schema.type).toBe('object');
    expect(next.messages.find((message: any) => message.role === 'assistant').content[0].signature).toBe('provider-signature');
    const replies = next.messages.at(-1).content;
    expect(replies.map((reply: any) => reply.tool_use_id)).toEqual(['main', 'plan', 'continuity', 'project']);
    expect(replies.every((reply: any) => reply.type === 'tool_result' && !reply.is_error)).toBe(true);
    expect(next.messages[0].content[1].source).toEqual({ type: 'base64', media_type: 'image/png', data: 'AAAA' });
  }
});

test('invalid tool names, malformed JSON and traversal return errors that the model can correct', async () => {
  const fixture = setup('openai-chat', index => index === 0 ? toolResponse('openai-chat', [
    { id: 'unknown', name: 'shell_exec', input: { command: 'secret-command' } },
    { id: 'bad-json', name: 'skills_read', input: {}, arguments: '{' },
    { id: 'escape', name: 'skills_read', input: { name: 'workflow', path: '../private.md' } },
  ]) : index === 1 ? toolResponse('openai-chat', calls) : finalResponse('openai-chat'));
  await fixture.run();
  const replies = fixture.requests[1].messages.filter((message: any) => message.role === 'tool');
  expect(replies.every((reply: any) => JSON.parse(reply.content).ok === false)).toBe(true);
  expect(JSON.stringify(fixture.state.runtime)).not.toContain('secret-command');
  expect(fixture.state.run?.loop).toMatchObject({ status: 'done', rounds: 3, toolCalls: 7 });
});

test('invalid tool input returns field feedback without echoing submitted values', async () => {
  const fixture = setup('openai-chat', index => index === 0 ? toolResponse('openai-chat', [
    { id: 'bad-project', name: 'project_read', input: { forbidden: 'secret-value' } },
  ]) : finalResponse('openai-chat', null));
  await fixture.run();
  const reply = fixture.requests[1].messages.find((message: any) => message.role === 'tool');
  const result = JSON.parse(reply.content);
  expect(result.error.code).toBe('AGENT_TOOL_INPUT_INVALID');
  expect(result.error.message).toContain('未定义字段');
  expect(result.error.message).not.toContain('secret-value');
});

test('an early final plan cannot bypass mandatory skill and project reads', async () => {
  const fixture = setup('openai-chat', () => finalResponse('openai-chat'));
  await expect(fixture.run()).rejects.toMatchObject({ errorCode: 'AGENT_CONTEXT_REQUIRED' });
  expect(fixture.requests).toHaveLength(3);expect(fixture.state.runtime).toBeUndefined();
  expect(fixture.state.artifacts.title).toBe('原工程');expect(fixture.state.run?.loop?.status).toBe('failed');
});

test('a clarification can finish without forcing tools or production', async () => {
  const fixture = setup('anthropic-messages', () => finalResponse('anthropic-messages', null));
  expect((await fixture.run()).artifacts).toBeNull();expect(fixture.requests).toHaveLength(1);expect(fixture.state.runtime).toBeUndefined();
});

test('duplicate call IDs reuse read results; conflicting arguments and repeated calls stop the loop', async () => {
  const cached = setup('openai-chat', index => index < 2 ? toolResponse('openai-chat', [calls[0]!]) : finalResponse('openai-chat', null));
  await cached.run();expect(cached.state.runtime?.events).toHaveLength(2);expect(cached.state.run?.loop?.toolCalls).toBe(2);
  const conflict = setup('openai-chat', index => toolResponse('openai-chat', [{ ...calls[0]!, input: index ? { name: 'workflow', path: 'references/planning.md' } : { name: 'workflow' } }]));
  await expect(conflict.run()).rejects.toMatchObject({ errorCode: 'AGENT_TOOL_CALL_CONFLICT' });
  expect(conflict.state.runtime?.events).toHaveLength(2);
  const repeated = setup('openai-chat', index => toolResponse('openai-chat', [{ ...calls[0]!, id: 'repeat-' + index }]));
  await expect(repeated.run()).rejects.toMatchObject({ errorCode: 'AGENT_TOOL_LOOP' });expect(repeated.requests).toHaveLength(4);
});

test('round and tool budgets stop before further requests or dispatch', async () => {
  const rounds = setup('openai-chat', () => toolResponse('openai-chat', [calls[0]!]));
  await expect(rounds.run({ limits: { maxRounds: 1 } })).rejects.toMatchObject({ errorCode: 'AGENT_ROUND_LIMIT' });expect(rounds.requests).toHaveLength(1);
  const tools = setup('openai-chat', () => toolResponse('openai-chat', calls));
  await expect(tools.run({ limits: { maxToolCalls: 2 } })).rejects.toMatchObject({ errorCode: 'AGENT_TOOL_LIMIT' });expect(tools.state.runtime).toBeUndefined();
});

test('context and tool result budgets stop without truncating source material', async () => {
  const context = setup('openai-chat', () => finalResponse('openai-chat', null));
  await expect(context.run({ limits: { maxContextBytes: 100 } })).rejects.toMatchObject({ errorCode: 'AGENT_CONTEXT_LIMIT' });expect(context.requests).toHaveLength(0);
  const result = setup('openai-chat', () => toolResponse('openai-chat', [calls[0]!]));
  await expect(result.run({ limits: { maxToolResultBytes: 100 } })).rejects.toMatchObject({ errorCode: 'AGENT_TOOL_RESULT_LIMIT' });expect(result.requests).toHaveLength(1);
});

test('truncated or duplicate native tool calls never reach handlers', async () => {
  const truncated = setup('openai-chat', () => ({ choices: [{ ...(toolResponse('openai-chat', calls) as any).choices[0], finish_reason: 'length' }] }));
  await expect(truncated.run()).rejects.toMatchObject({ errorCode: 'AGENT_RESPONSE_INCOMPLETE' });expect(truncated.state.runtime).toBeUndefined();
  const duplicate = setup('anthropic-messages', () => toolResponse('anthropic-messages', [calls[0]!, calls[0]!]));
  await expect(duplicate.run()).rejects.toMatchObject({ errorCode: 'AGENT_TOOL_PROTOCOL_INVALID' });expect(duplicate.state.runtime).toBeUndefined();
});

test('unsupported tools and provider errors are not retried or silently downgraded', async () => {
  const unsupported = setup('openai-chat', () => Response.json({ error: { message: 'tools is not supported for this model' } }, { status: 400 }));
  await expect(unsupported.run()).rejects.toMatchObject({ errorCode: 'AGENT_TOOLS_UNSUPPORTED' });expect(unsupported.requests).toHaveLength(1);
  const unavailable = setup('anthropic-messages', () => Response.json({ message: 'temporarily unavailable' }, { status: 500 }));
  await expect(unavailable.run()).rejects.toMatchObject({ errorCode: 'PROVIDER_ERROR' });expect(unavailable.requests).toHaveLength(1);
});

test('native tool requests retain SiliconFlow thinking settings without forcing JSON response mode', async () => {
  const fixture = setup('openai-chat', () => finalResponse('openai-chat', null));
  fixture.model.provider.providerType = 'siliconflow';fixture.model.model.modelKey = 'Qwen/Qwen3.8-27B';
  await fixture.run();expect(fixture.requests[0].enable_thinking).toBe(false);expect(fixture.requests[0]).not.toHaveProperty('response_format');
  fixture.model.route.params = { enableThinking: true, thinkingBudget: 1024, maxTokens: 8192 };
  await fixture.run();expect(fixture.requests[1]).toMatchObject({ enable_thinking: true, thinking_budget: 1024, max_tokens: 8192 });
});

test('cancellation interrupts a later model round and timeout accumulates model requests', async () => {
  const cancelled = setup('openai-chat', async index => { if (index) await Bun.sleep(400); return toolResponse('openai-chat', [calls[0]!]); });
  const running = cancelled.run();
  for (let i = 0; i < 100 && cancelled.requests.length < 2; i++) await Bun.sleep(5);
  expect(cancelled.requests).toHaveLength(2);cancelled.controller.abort();
  await expect(running).rejects.toMatchObject({ errorCode: 'TEXT_CANCELLED' });expect(cancelled.state.run?.loop?.status).toBe('cancelled');
  const timeout = setup('openai-chat', async () => { await Bun.sleep(80); return toolResponse('openai-chat', [calls[0]!]); });
  await expect(timeout.run({ timeoutMs: 130 })).rejects.toMatchObject({ errorCode: 'TEXT_TIMEOUT' });
  expect(timeout.requests).toHaveLength(2);expect(timeout.state.run?.loop?.status).toBe('failed');
});

test('a cumulative deadline names the full budget, round and parameter correction count without blaming connection', async () => {
  const fixture = setup('openai-chat', async index => {
    await Bun.sleep(index ? 300 : 70);
    return toolResponse('openai-chat', [{ id: 'invalid', name: 'project_read', input: { forbidden: 'private-input-value' } }]);
  });
  let failure: any;
  try { await fixture.run({ timeoutMs: 200 }); } catch (error) { failure = error; }
  expect(failure?.errorCode).toBe('TEXT_TIMEOUT');
  expect(failure?.message).toContain('累计等待');
  expect(failure?.message).toContain('上限 0.2 秒');
  expect(failure?.message).toContain('第 2 轮');
  expect(failure?.message).toContain('1 次工具参数校验失败');
  expect(failure?.message).toContain('最近失败：project.read');
  expect(failure?.message).not.toContain('检测连接');
  expect(failure?.message).not.toContain('private-input-value');
  expect(fixture.requests).toHaveLength(2);
});

test('planning instructions group independent prerequisite reads without bypassing context checks', async () => {
  const fixture = setup('openai-chat', index => index === 0 ? toolResponse('openai-chat', calls) : finalResponse('openai-chat'));
  await fixture.run();
  const instruction = fixture.requests[0].messages[0].content;
  expect(instruction).toContain('同一批工具调用');
  expect(instruction).toContain('references/media.md');
  expect(fixture.state.run?.skillReads).toHaveLength(3);
  expect(fixture.state.run?.loop?.rounds).toBe(2);
});

test('a connection timeout keeps its network diagnosis instead of being called a cumulative deadline', async () => {
  const fixture = setup('openai-chat', () => finalResponse('openai-chat', null));
  const fetchSpy = spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('fetch failed', {
    cause: Object.assign(new Error('connection timed out'), { code: 'UND_ERR_CONNECT_TIMEOUT' }),
  }));
  try {
    const failure = await fixture.run({ timeoutMs: 2000 }).catch(error => error);
    expect(failure.errorCode).toBe('TEXT_TIMEOUT');
    expect(failure.message).toContain('连接超时');
    expect(failure.message).not.toContain('累计等待');
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  } finally { fetchSpy.mockRestore(); }
});

test('the same invalid field stops after one correction even when argument values and call IDs change', async () => {
  const fixture = setup('openai-chat', index => toolResponse('openai-chat', [{
    id: 'invalid-'+index, name:'skills_read', input:{name:'workflow',path:index?43:42},
  }]));
  const failure = await fixture.run().catch(error=>error);
  expect(failure.errorCode).toBe('AGENT_TOOL_REPAIR_FAILED');
  expect(failure.message).toContain('skills.read');expect(failure.message).toContain('path');
  expect(failure.message).toContain('string');expect(failure.message).not.toContain('changed-invalid-marker');
  expect(fixture.requests).toHaveLength(2);
  expect(fixture.state.run?.loop).toMatchObject({status:'failed',errorCode:'AGENT_TOOL_REPAIR_FAILED'});
});

test('tool parameter repair may fix a field and succeed without removing strict validation', async () => {
  const fixture=setup('openai-chat',index=>index===0?toolResponse('openai-chat',[{id:'bad',name:'skills_read',input:{name:'workflow',path:42}}])
    :index===1?toolResponse('openai-chat',[calls[0]!]):finalResponse('openai-chat',null));
  expect((await fixture.run()).artifacts).toBeNull();
  expect(fixture.requests).toHaveLength(3);
  expect(fixture.state.run?.skillReads).toHaveLength(1);
});

test('changing invalid fields still has a bounded repair budget for the same tool',async()=>{
  const inputs=[{name:42},{name:'workflow',path:42},{name:'workflow',from:42}];
  const fixture=setup('openai-chat',index=>toolResponse('openai-chat',[{id:'bad-'+index,name:'skills_read',input:inputs[index]}]));
  const failure=await fixture.run().catch(error=>error);
  expect(failure.errorCode).toBe('AGENT_TOOL_REPAIR_FAILED');expect(fixture.requests).toHaveLength(3);
  expect(failure.message).toContain('from');
});

test('successful reads of another tool do not reset an invalid tool repair budget',async()=>{
  const fixture=setup('openai-chat',index=>toolResponse('openai-chat',[{id:'bad-'+index,name:'skills_read',input:{name:'workflow',path:40+index}},
    {id:'project-'+index,name:'project_read',input:{}}]));
  const failure=await fixture.run().catch(error=>error);
  expect(failure.errorCode).toBe('AGENT_TOOL_REPAIR_FAILED');expect(fixture.requests).toHaveLength(2);
  expect(fixture.state.runtime?.events.filter(event=>event.tool==='project.read'&&event.type==='tool.completed')).toHaveLength(1);
});
