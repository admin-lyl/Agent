import {expect, test} from 'bun:test';
import type {AgentState, AgentRuntimeEvent} from '@h3-video/shared/agentProject';
import {agentActivities} from '../src/pages/canvas/agent/agentActivity';

const event = (callId: string, type: AgentRuntimeEvent['type'], createdAt: number): AgentRuntimeEvent => ({
    id: callId + type,
    runId: 'run',
    callId,
    tool: 'media.generate',
    type,
    createdAt,
    attemptId: 'attempt',
    title: '制作分镜图 · 2 项'
});
const state = (events: AgentRuntimeEvent[]) => ({
    run: {id: 'run', status: 'running', loop: {attemptId: 'attempt'}},
    runtime: {events}
} as AgentState);
test('activity rows combine persisted events without duplicating calls and ignore earlier turns', () => {
    const project = state([event('one', 'tool.started', 1), event('one', 'tool.completed', 2), event('two', 'tool.started', 3), {
        ...event('old', 'tool.completed', 0),
        runId: 'old'
    }]);
    expect(agentActivities(project)).toEqual([{
        id: 'one',
        title: '制作分镜图 · 2 项',
        startedAt: 1,
        status: 'done',
        finishedAt: 2,
        errorCode: undefined
    }, {id: 'two', title: '制作分镜图 · 2 项', startedAt: 3, status: 'running'}]);
    project.run!.status = 'paused';
    expect(agentActivities(project).at(-1)?.status).toBe('interrupted');
    project.run!.status = 'running';
    project.run!.loop!.attemptId = 'new';
    expect(agentActivities(project).at(-1)?.status).toBe('interrupted');
});
test('trimmed histories and older events still show truthful terminal status after reload', () => {
    const project = state([{
        ...event('done', 'tool.completed', 3),
        title: undefined
    }, event('failed', 'tool.failed', 4), event('stopped', 'tool.cancelled', 5)]);
    expect(agentActivities(JSON.parse(JSON.stringify(project))).map(row => [row.title, row.status])).toEqual([['制作媒体', 'done'], ['制作分镜图 · 2 项', 'failed'], ['制作分镜图 · 2 项', 'interrupted']]);
    expect(agentActivities()).toEqual([]);
});
