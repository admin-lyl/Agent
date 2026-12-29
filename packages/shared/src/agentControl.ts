import type {AgentRun} from './agentProject';

export type AgentControlAction = 'stop' | 'resume' | 'confirm';
export type AgentControlTarget = {
    requestId: string; projectId: string; runId: string; conversationId: string; canvasId: string;
    expectedControlRevision: number; expectedAttemptId: string | null;
    checkpointId?: string; signature?: string;
};

/** Bind the command to the snapshot the user reviewed, never to a later server-side run. */
export function agentControlTarget(projectId: string, run: AgentRun, canvasId: string, requestId: string): AgentControlTarget {
    const checkpoint = run.checkpoints?.find(item => item.status === 'awaiting_confirmation');
    return {
        requestId,
        projectId,
        runId: run.id,
        conversationId: run.conversationId || 'default',
        canvasId: run.canvasId || canvasId,
        expectedControlRevision: run.controlRevision || 0,
        expectedAttemptId: run.attemptId || null,
        ...(checkpoint ? {checkpointId: checkpoint.id, signature: checkpoint.signature} : {})
    };
}
