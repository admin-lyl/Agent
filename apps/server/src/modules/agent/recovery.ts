import type { AgentRun, AgentState, AgentTask } from '@h3-video/shared/agentProject';

/** Reconcile every stored workspace/run without dispatching any model or media request. */
export function recoverAgentState(state: AgentState, hasMediaRequest: (requestId: string) => boolean) {
  const recoverRun = (run?: AgentRun) => {
    if (!run) return;
    if (['queued', 'planning', 'running'].includes(run.status)) {
      run.status = 'paused'; run.finishedAt = Date.now(); run.error = '上次制作被中断，已保留进度；点击继续恢复';
      run.controlRevision = (run.controlRevision || 0) + 1;
    }
    if (run.loop?.status === 'running') { run.loop.status = 'cancelled'; run.loop.errorCode = 'AGENT_INTERRUPTED'; }
    for (const operation of run.operations || []) if (operation.status === 'running') { operation.status = 'interrupted'; operation.errorCode = 'AGENT_INTERRUPTED'; }
  };
  const recoverTasks = (tasks: AgentTask[]) => {
    for (const task of tasks) if (task.status === 'submitting' && !hasMediaRequest(task.requestId)) {
      task.status = 'submission_unknown'; task.error = '应用在提交期间退出，请核对远端任务';
    }
  };
  recoverRun(state.run); recoverTasks(state.tasks);
  for (const run of state.runs || []) if (run.id !== state.run?.id) recoverRun(run);
  for (const workspace of Object.values(state.workspaces || {})) { recoverRun(workspace.run); recoverTasks(workspace.tasks); }
  recoverTasks(state.archivedTasks || []);
}
