import {afterEach, beforeEach, expect, test} from 'bun:test';
import {mkdtempSync, rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {attachmentFixture} from './fixtures/creationAttachments';
import {defaultAgentSettings, type AgentState} from '@h3-video/shared/agentProject';
import {agentControlTarget} from '@h3-video/shared/agentControl';
import { recoverAgentState } from '../src/modules/agent/recovery';
import { agentStageSignature } from '../src/modules/agent/runtime/actions';

let directory: string, f: Awaited<ReturnType<typeof attachmentFixture>>;
beforeEach(async () => {
    directory = mkdtempSync(join(tmpdir(), 'h3-control-'));
    f = await attachmentFixture(directory);
});
afterEach(async () => {
    await f.close();
    rmSync(directory, {recursive: true, force: true});
});

async function api(path: string, body?: unknown) {
    const response = await fetch(f.runtime.url + path, body === undefined ? undefined : {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify(body)
    });
    return {status: response.status, ...await response.json()};
}

async function setup() {
    const p = (await api('/api/canvas-projects', {requestId: crypto.randomUUID(), name: '控制', directory})).data;
    await api(`/api/projects/${p.id}/agent/initialize`, {canvasId: p.firstCanvas.id});
    const state = (await api(`/api/projects/${p.id}/agent`)).data as AgentState;
    f.controls.rewrite = {reply: '讨论完成', goal: 'plan', artifacts: null};
    f.controls.textDelay = 350;
    await api(`/api/projects/${p.id}/agent/messages`, {
        requestId: crypto.randomUUID(), revision: state.revision, canvasId: state.canvasId,
        conversationId: 'default', message: '讨论', settings: defaultAgentSettings()
    });
    for (let i = 0; i < 100; i++) {
        const next = (await api(`/api/projects/${p.id}/agent`)).data as AgentState;
        if (next.run?.loop) return {p, state: next};
        await Bun.sleep(10);
    }
    throw Error('No attempt');
}

test('explicit stop rejects missing or stale identity; receipt retry never cancels a later attempt', async () => {
    const {p, state} = await setup(), path = `/api/projects/${p.id}/agent`;
    const missing = await api(path + '/stop', {});
    expect(missing.status).toBe(409);
    expect(missing.errorCode).toBe('AGENT_CONTROL_TARGET_REQUIRED');
    const target = agentControlTarget(p.id, state.run!, state.canvasId, crypto.randomUUID());
    expect((await api(path + '/stop', {...target, expectedAttemptId: 'old'})).errorCode).toBe('AGENT_CONTROL_STALE');
    const stopped = await api(path + '/stop', target);
    expect(stopped.status, stopped.message).toBe(200);
    expect(stopped.data.run.status).toBe('paused');
    f.controls.textDelay = 0;
    const resume = agentControlTarget(p.id, stopped.data.run, state.canvasId, crypto.randomUUID());
    const resumed = await api(path + '/resume', resume);
    expect(resumed.status, resumed.message).toBe(200);
    expect(resumed.data.run.attemptId).not.toBe(state.run!.attemptId);
    const replay = await api(path + '/stop', target);
    expect(replay.status).toBe(200);
    expect(replay.data.controlReceipt.result).toBe('stopped');
    expect(replay.data.run.attemptId).toBe(resumed.data.run.attemptId);
    expect(replay.data.run.status).not.toBe('paused');
    expect((await api(path + '/stop', {
        ...target,
        expectedControlRevision: target.expectedControlRevision + 1
    })).errorCode).toBe('AGENT_CONTROL_CONFLICT');
});

test('resume cannot confirm a stage and stale confirmation or repeated receipt cannot dispatch twice', async () => {
  const { p, state } = await setup(), path = `/api/projects/${p.id}/agent`;
  const stopped = (await api(path + '/stop', agentControlTarget(p.id, state.run!, state.canvasId, crypto.randomUUID()))).data as AgentState;
  const row = f.runtime.database.query('SELECT data FROM agent_projects WHERE projectId=?').get(p.id) as { data: string };
  const prepared = JSON.parse(row.data) as AgentState;
  prepared.run!.checkpoints = [{ id: 'checkpoint-1', stage: 'planning', revision: prepared.revision, signature: agentStageSignature(prepared, 'planning'), status: 'awaiting_confirmation', summary: '检查', createdAt: 1 }];
  prepared.runs = [structuredClone(prepared.run!)];
  f.runtime.database.query('UPDATE agent_projects SET data=? WHERE projectId=?').run(JSON.stringify(prepared), p.id);
  const target = agentControlTarget(p.id, prepared.run!, prepared.canvasId, crypto.randomUUID());
  expect((await api(path + '/resume', target)).errorCode).toBe('AGENT_CONFIRM_REQUIRED');
  expect((await api(path + '/confirm', { ...target, signature: 'old' })).errorCode).toBe('AGENT_CONFIRMATION_STALE');
  f.controls.textDelay = 0;
  const accepted = await api(path + '/confirm', target); expect(accepted.status, accepted.message).toBe(200);
  expect(accepted.data.run.checkpoints[0].status).toBe('confirmed');
  const replay = await api(path + '/confirm', target); expect(replay.status).toBe(200);
  expect(replay.data.controlReceipt.requestId).toBe(target.requestId);
  expect(replay.data.run.attemptId).toBe(accepted.data.run.attemptId);
  expect(stopped.run?.id).toBe(prepared.run?.id);
});

test('recovery reconciles parked canvases and historical runs without reclassifying accepted media requests', () => {
  const run = { id: 'r', status: 'running', phase: 'assets', goal: 'images', message: '', startedAt: 1, taskCount: 0, planned: true,
    operations: [{ id: 'op', tool: 'media.generate', signature: 's', status: 'running', createdAt: 1, updatedAt: 1 }] } as const;
  const state = { tasks: [], runs: [structuredClone(run)], workspaces: { c: { tasks: [
    { requestId: 'accepted', status: 'submitting' }, { requestId: 'unknown', status: 'submitting' }], run: structuredClone(run) } } } as unknown as AgentState;
  recoverAgentState(state, requestId => requestId === 'accepted');
  expect(state.runs![0]!.status).toBe('paused');
  expect(state.workspaces!.c!.run!.operations![0]!.status).toBe('interrupted');
  expect(state.workspaces!.c!.tasks.map(task => task.status)).toEqual(['submitting', 'submission_unknown']);
});
