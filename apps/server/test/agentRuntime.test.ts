import { expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import { defaultAgentSettings, type AgentRuntimeEvent, type AgentState } from '@h3-video/shared/agentProject';
import { createAgentSkillCatalog, resolveSkillPath } from '../src/modules/agent/runtime/skills';
import { builtinAgentSkills } from '../src/modules/agent/runtime/builtinSkills';
import { createAgentToolRegistry, defineAgentReadTool } from '../src/modules/agent/runtime/tools';
import { appendAgentRuntimeEvent, createProjectAgentRuntime, maxAgentRuntimeEvents } from '../src/modules/agent/runtime/runtime';

function project(): AgentState {
  return { version: 1, projectId: 'project-a', canvasId: 'canvas-a', revision: 0, settings: defaultAgentSettings(),
    artifacts: { title: '测试', script: '', characters: '', setting: '', style: '', assets: [], shots: [], output: { width: 1280, height: 720, fps: 24 } },
    references: [], messages: [], tasks: [], selections: {}, updatedAt: Date.now(),
    run: { id: 'run-a', status: 'planning', phase: 'planning', goal: 'plan', message: '测试', startedAt: Date.now(), taskCount: 0, planned: false } };
}
const main = '\uFEFF---\r\nname: example\r\ndescription: |\r\n  多行技能说明\r\nmetadata:\r\n  version: "2.0.0"\r\n---\r\n# 示例技能\r\n';

test('skills preserve Markdown and YAML metadata, resolve relative links, and return independent catalogs', () => {
  const source = { files: { 'SKILL.md': main, 'references/plan.md': '完整规划正文', 'references/nested/check.md': '核对说明' } };
  const catalog = createAgentSkillCatalog([source]);
  expect(catalog.list()[0]).toMatchObject({ name: 'example', version: '2.0.0', description: '多行技能说明' });
  const doc = catalog.read('example', '../plan.md#交付', 'references/nested/check.md');
  expect(doc.content).toBe('完整规划正文');
  expect(doc.path).toBe('references/plan.md');
  expect(doc.sha256).toBe(createHash('sha256').update(doc.content).digest('hex'));
  expect(catalog.read('example').content).toBe(main);
  expect(resolveSkillPath('#本节', 'references/plan.md')).toBe('references/plan.md');
  catalog.list()[0]!.files.length = 0;
  source.files['SKILL.md'] = '被外部改写';
  expect(catalog.list()[0]!.files).toHaveLength(3);
  expect(catalog.read('example').content).toBe(main);
});

test('skills reject traversal, absolute or encoded paths, unknown files and invalid metadata', () => {
  const catalog = createAgentSkillCatalog([{ files: { 'SKILL.md': main } }]);
  for (const path of ['../secret.md', '/secret.md', 'C:/secret.md', '..\\secret.md', '%2e%2e/secret.md', 'https://example.com/secret.md', 'file.md?raw=1', 'script.ts']) {
    expect(() => catalog.read('example', path)).toThrow();
  }
  expect(() => catalog.read('example', 'missing.md')).toThrow('技能资料不存在');
  expect(() => catalog.read('example', 'SKILL.md', 'missing.md')).toThrow('来源文档不存在');
  expect(() => catalog.read('missing')).toThrow('技能不存在');
  expect(() => createAgentSkillCatalog([{ files: { 'SKILL.md': '# 没有元信息' } }])).toThrow();
  expect(() => createAgentSkillCatalog([{ files: { 'SKILL.md': '---\nname: broken\n---\n正文' } }])).toThrow();
  expect(() => createAgentSkillCatalog([{ files: { 'SKILL.md': '\uFEFF---\nname: empty\ndescription: 空白\n---\n' } }])).toThrow();
  expect(() => createAgentSkillCatalog([{ files: { 'SKILL.md': main, '../escape.md': 'x' } }])).toThrow();
  expect(() => createAgentSkillCatalog([{ files: { 'SKILL.md': main, 'huge.md': 'x'.repeat(96 * 1024 + 1) } }])).toThrow();
  expect(() => createAgentSkillCatalog([{ files: { 'SKILL.md': main } }, { files: { 'SKILL.md': main } }])).toThrow('名称重复');
});

test('bundled skills work from a different directory without external Markdown assets', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'h3-agent-skills-bundle-'));
  try {
    const build = await Bun.build({ entrypoints: [resolve(import.meta.dir, '../src/modules/agent/runtime/builtinSkills.ts')],
      outdir: directory, target: 'bun', minify: true });
    expect(build.success, String(build.logs)).toBe(true);
    const bundle = build.outputs.find(output => output.kind === 'entry-point')!;
    const script = 'const {builtinAgentSkills}=await import(process.argv[1]); console.log(JSON.stringify(builtinAgentSkills.read("workflow", "references/planning.md")))';
    const child = Bun.spawn([process.execPath, '-e', script, pathToFileURL(bundle.path).href], { cwd: directory, stdout: 'pipe', stderr: 'pipe' });
    const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
    expect(code, stderr).toBe(0);
    const loaded = JSON.parse(stdout);
    expect(loaded).toEqual(builtinAgentSkills.read('workflow', 'references/planning.md'));
  } finally {
    if (dirname(directory) !== resolve(tmpdir())) throw Error('Unexpected bundle test directory');
    rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('the runtime loads only requested documents and binds project reads to the current project and run', async () => {
  const state = project(), controller = new AbortController(), events: AgentRuntimeEvent[] = [];
  const runtime = createProjectAgentRuntime({ projectId: state.projectId, runId: state.run!.id, signal: controller.signal,
    readProject: () => state, record: event => events.push(event), onSkillRead: reads => { state.run!.skillReads = reads; } });
  expect(runtime.listTools().map(tool => tool.name)).toEqual(['skills.list', 'skills.read', 'project.read']);
  expect(state.run!.skillReads).toBeUndefined();expect(() => runtime.assertPlanningContext()).toThrow('提交工程方案前');
  for (const path of ['SKILL.md', 'references/planning.md', 'references/continuity.md']) await runtime.execute('skills.read', { name: 'workflow', path });
  expect(state.run!.skillReads?.map(read => read.path)).toEqual(['SKILL.md', 'references/planning.md', 'references/continuity.md']);
  for (const read of state.run!.skillReads!) expect(read.sha256).toBe(builtinAgentSkills.read(read.name, read.path).sha256);
  expect(() => runtime.assertPlanningContext()).toThrow('project_read');
  const overview = await runtime.readProject();
  runtime.assertPlanningContext();
  overview.artifacts.title = '不应写入工程';
  expect(state.artifacts.title).toBe('测试');
  await expect(runtime.execute('project.read', { projectId: 'project-b' })).rejects.toMatchObject({ errorCode: 'AGENT_TOOL_INPUT_INVALID' });
  await expect(runtime.execute('skills.read', { name: 'workflow', path: '../private.md' })).rejects.toMatchObject({ errorCode: 'AGENT_SKILL_PATH_INVALID' });
  await expect(runtime.execute('shell.exec', { command: 'private-secret-marker' })).rejects.toMatchObject({ errorCode: 'AGENT_TOOL_NOT_FOUND' });
  expect(JSON.stringify(events)).not.toContain('private-secret-marker');
  state.run!.id = 'run-b';
  await expect(runtime.readProject()).rejects.toMatchObject({ errorCode: 'AGENT_CONFLICT' });
  expect(events.filter(event => event.type === 'tool.completed').map(event => event.tool)).toContain('project.read');
});

test('tool dispatch rejects duplicates and malformed input before invoking handlers; cancellation is recorded', async () => {
  let calls = 0;
  const controller = new AbortController(), events: AgentRuntimeEvent[] = [];
  const definition = defineAgentReadTool({ name: 'test.read', description: '测试工具', input: z.object({ value: z.string() }).strict(),
    execute: async (_input, context) => { calls++; await new Promise<void>(resolve => context.signal.addEventListener('abort', () => resolve(), { once: true })); return 'late'; } });
  expect(() => createAgentToolRegistry([definition, definition])).toThrow('重复');
  const registry = createAgentToolRegistry([definition]), context = { projectId: 'project-a', runId: 'run-a', signal: controller.signal };
  await expect(registry.execute('test.read', { value: 12 }, context, event => events.push(event))).rejects.toMatchObject({ errorCode: 'AGENT_TOOL_INPUT_INVALID',message:expect.stringContaining('value') });
  expect(calls).toBe(0);
  const waiting = registry.execute('test.read', { value: 'secret-document' }, context, event => events.push(event));
  controller.abort();
  await expect(waiting).rejects.toBeDefined();
  expect(calls).toBe(1);
  expect(events.at(-1)?.type).toBe('tool.cancelled');
  await expect(registry.execute('test.read', { value: 'x' }, context, event => events.push(event))).rejects.toBeDefined();
  expect(calls).toBe(1);
  expect(JSON.stringify(events)).not.toContain('secret-document');
  expect(events.filter(event => event.type === 'tool.started').every(event => events.some(end => end.callId === event.callId && end.type !== 'tool.started'))).toBe(true);
});

test('validation feedback gives enum and size constraints without echoing invalid data', async () => {
  const definition = defineAgentReadTool({ name: 'test.validate', description: '约束反馈',
    input: z.object({ kind: z.enum(['character','look']), duration: z.number().max(120), title: z.string().max(4) }).strict(),
    execute: () => { throw Error('Invalid inputs must not execute'); } });
  const registry = createAgentToolRegistry([definition]), events: AgentRuntimeEvent[] = [];
  const error = await registry.execute('test.validate', { kind: 'private-enum-marker', duration: 999, title: 'private-text-marker' },
    { projectId: 'p', runId: 'r', signal: new AbortController().signal }, event => events.push(event)).catch(error => error);
  expect(error.errorCode).toBe('AGENT_TOOL_INPUT_INVALID');
  expect(error.message).toContain('character');expect(error.message).toContain('look');
  expect(error.message).toContain('duration');expect(error.message).toContain('120');
  expect(error.message).toContain('title');expect(error.message).toContain('4');
  expect(error.message).not.toContain('private-enum-marker');expect(error.message).not.toContain('private-text-marker');
  expect(error.message).not.toContain('999');expect(JSON.stringify(events)).not.toContain('private-');
});

test('validation failure audit survives reload with schema paths and constraints but no submitted values', async () => {
  const definition = defineAgentReadTool({ name: 'test.validate', description: '安全诊断',
    input: z.object({ operationId: z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/).describe('仅使用 1–128 位英文字母、数字、下划线或连字符'),
      shots: z.array(z.object({ duration: z.number().max(120), kind: z.enum(['character','look']) }).strict()) }).strict(),
    execute: () => { throw Error('Invalid inputs must not execute'); } });
  const events: AgentRuntimeEvent[] = [], registry = createAgentToolRegistry([definition]);
  const error = await registry.execute('test.validate', { operationId: 'private value!', shots: [{duration:999,kind:'private-kind'}], private_unknown_key:'private-content' },
    { projectId:'p',runId:'r',signal:new AbortController().signal }, event=>events.push(event)).catch(error=>error);
  const failure: any = JSON.parse(JSON.stringify(events)).at(-1);
  expect(failure.type).toBe('tool.failed');
  expect(failure.validationIssues).toEqual(expect.arrayContaining([
    expect.objectContaining({path:'operationId',code:'invalid_format'}),
    expect.objectContaining({path:'shots.0.duration',code:'too_big'}),
    expect.objectContaining({path:'shots.0.kind',code:'invalid_value'}),
  ]));
  expect(JSON.stringify(failure.validationIssues)).toContain('120');
  expect(JSON.stringify(failure.validationIssues)).not.toContain('private');
  expect(JSON.stringify(failure.validationIssues)).not.toContain('999');
  expect(error.message).toContain('英文字母');
  expect(error.validationIssues).toEqual(failure.validationIssues);
});

test('validation audit never includes user-controlled record keys or values', async () => {
  const definition = defineAgentReadTool({name:'test.record',description:'动态字段',
    input:z.object({values:z.record(z.string(),z.number())}),execute:()=>null});
  const events:AgentRuntimeEvent[]=[];
  await createAgentToolRegistry([definition]).execute('test.record',{values:{private_user_key:'private-value'}},
    {projectId:'p',runId:'r',signal:new AbortController().signal},event=>events.push(event)).catch(()=>undefined);
  expect(JSON.stringify(events)).not.toContain('private');
  expect((events.at(-1) as any).validationIssues[0].path).toBe('values.*');
});

test('old states acquire bounded runtime records without changing artifacts or revision', () => {
  const state = project(), before = JSON.stringify(state.artifacts);
  for (let i = 0; i < maxAgentRuntimeEvents + 3; i++) appendAgentRuntimeEvent(state, {
    id: String(i), runId: 'run-a', callId: String(i), tool: 'skills.read', type: 'tool.completed', createdAt: i,
  });
  expect(state.runtime!.events).toHaveLength(maxAgentRuntimeEvents);
  expect(state.runtime!.droppedEvents).toBe(3);
  expect(state.runtime!.events[0]!.id).toBe('3');
  expect(JSON.stringify(state.artifacts)).toBe(before);
  expect(state.revision).toBe(0);
  const restored: AgentState = JSON.parse(JSON.stringify(state));
  expect(restored.runtime).toEqual(state.runtime);
  expect(() => appendAgentRuntimeEvent(restored, { ...state.runtime!.events[0]!, runId: 'foreign-run' })).toThrow('不属于当前任务');
  expect(restored.runtime).toEqual(state.runtime);
});
