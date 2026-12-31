import {agentRunning, type AgentState} from '@h3-video/shared/agentProject';

export const agentStageNames = {planning: '规划', assets: '资产', images: '分镜图', video: '视频', film: '成片'};
const toolNames: Record<string, string> = {
    'skills.list': '查看制作流程',
    'skills.read': '读取制作规则',
    'project.read': '查看当前工程',
    'project.update': '处理工程方案',
    'canvas.propose': '提出画布修改',
    'media.generate': '制作媒体',
    'production.merge': '合成成片',
    'stage.deliver': '检查并交付阶段结果'
};
export type AgentActivity = {
    id: string;
    title: string;
    startedAt: number;
    finishedAt?: number;
    status: 'running' | 'done' | 'failed' | 'interrupted';
    errorCode?: string
};

export function agentActivities(state?: AgentState): AgentActivity[] {
    const run = state?.activeRun || state?.run;
    if (!state || !run) return [];
    const rows = new Map<string, AgentActivity>();
    for (const event of state.runtime?.events || []) {
        if (event.runId !== run.id) continue;
        const current = rows.get(event.callId) || {
            id: event.callId,
            title: event.title || toolNames[event.tool] || '执行制作操作',
            startedAt: event.createdAt,
            status: 'running' as const
        };
        if (event.type !== 'tool.started') {
            current.status = event.type === 'tool.completed' ? 'done' : event.type === 'tool.failed' ? 'failed' : 'interrupted';
            current.finishedAt = event.createdAt;
            current.errorCode = event.errorCode;
        } else if (!agentRunning(state) || event.attemptId && event.attemptId !== run.loop?.attemptId) current.status = 'interrupted';
        rows.set(event.callId, current);
    }
    return [...rows.values()];
}
