import {agentControlTarget} from '@h3-video/shared/agentControl';
import type {AgentState} from '@h3-video/shared/agentProject';

/** Test callers explicitly bind to a fetched snapshot; production never fills missing target fields. */
export async function fixtureAgentControl(baseUrl: string, path: string, body: any) {
    if (body?.expectedControlRevision !== undefined) return {path, body};
    const match = path.match(/^\/api\/projects\/([^/]+)\/agent\/(stop|resume)$/);
    if (!match) return {path, body};
    const projectId = decodeURIComponent(match[1]!), root = `/api/projects/${match[1]}/agent`;
    const query = body?.conversationId ? '?' + new URLSearchParams({conversationId: body.conversationId, ...(body.canvasId ? {canvasId: body.canvasId} : {})}) : '';
    const response = await fetch(baseUrl + root + query), json = await response.json();
    if (!response.ok || !json.data) return {path, body};
    const state = json.data as AgentState;
    const stored = body?.runId ? state.runs?.find(run => run.id === body.runId) || state.run : body?.conversationId && (state.run?.conversationId || 'default') !== body.conversationId
        ? state.runs?.filter(run => (run.conversationId || 'default') === body.conversationId && (!body.canvasId || run.canvasId === body.canvasId)).at(-1)
        : state.run;
    if (!stored) return {path, body};
    const action = match[2] === 'resume' && stored.checkpoints?.some(item => item.status === 'awaiting_confirmation') ? 'confirm' : match[2];
    return {
        path: root + '/' + action,
        body: agentControlTarget(projectId, stored, state.canvasId, crypto.randomUUID())
    };
}
