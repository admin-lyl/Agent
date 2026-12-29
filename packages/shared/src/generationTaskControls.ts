export type ControlledVideoJob = {
    timing?: { runStartedAt?: number; elapsedMs?: number; finishedAt?: number };
    id: string; previousJobId?: string; nodeId: string; status: string; clientRequestId: string; error?: string;
    version?: {
        id: string;
        url: string;
        promptId?: string;
        createdAt: number;
        elapsedMs?: number;
        finishedAt?: number;
        prompt: string;
        effectivePrompt: string;
        model: string;
        params: Record<string, string | number>;
        referenceImageUrl?: string;
        lastFrameImageUrl?: string;
        source: 'single'
    };
};
type Node = { id?: string; type?: string; data?: Record<string, any> };
const terminal = new Set(['succeeded', 'failed', 'cancelled', 'detached']);

/** Merge drawer-controlled attempts without replacing edited prompts, references, or newer jobs. */
export function syncControlledVideos(nodes: Node[], jobs: ControlledVideoJob[]) {
    for (const job of jobs) {
        const data = nodes.find(node => node.id === job.nodeId && node.type === 'videoGeneration')?.data;
        if (!data) continue;
        const ownsNode = data.jobId === job.id || !!job.previousJobId && data.jobId === job.previousJobId;
        if (ownsNode) {
            Object.assign(data, {
                jobId: job.id,
                jobStatus: job.status,
                jobTiming: job.timing,
                clientRequestId: job.clientRequestId,
                taskControlRunning: !terminal.has(job.status)
            });
            data.status = !terminal.has(job.status) ? 'running' : job.status === 'succeeded' || data.url ? 'done' : job.status === 'failed' ? 'failed' : 'idle';
            data.message = job.status === 'cancelled' ? '任务已停止，可在生成任务中继续' : job.status === 'detached' ? '已停止跟踪；远端可能仍在执行'
                : job.status === 'succeeded' ? '继续生成的视频已保存' : job.error || (job.status === 'failed' ? '生成失败' : '正在继续生成，进度可在生成任务中查看');
        }
        if (!job.version) continue;
        const versions = [...(data.videoVersions || [])];
        const existing = versions.findIndex(version => version.id === job.version!.id || version.url === job.version!.url);
        if (existing >= 0 && versions[existing].id !== job.version.id) continue;
        if (existing < 0) versions.push(job.version);
        else if (JSON.stringify(versions[existing]) === JSON.stringify(job.version)) continue;
        else versions[existing] = job.version;
        data.videoVersions = versions;
        if (ownsNode && existing < 0) {
            Object.assign(data, {
                url: job.version.url,
                selectedVideoVersionId: job.version.id,
                promptId: job.version.promptId,
                pendingVideoVersion: undefined
            });
            if (data.shotId) for (const node of nodes) {
                if (node.type !== 'videoGeneration' || !node.data) continue;
                if (node.data.shotId === data.shotId) Object.assign(node.data, {
                    tailFrameUrl: undefined,
                    tailFrameCreatedAt: undefined,
                    tailFrameSourceUrl: undefined,
                    tailFrameError: '生成结果已变化，重新输出后更新尾帧候选'
                });
                if (node.data.continuityFrom === data.shotId || node.data.tailFrameCandidateFromShotId === data.shotId)
                    for (const key of ['tailFrameCandidateUrl', 'tailFrameCandidateName', 'tailFrameCandidateFromShotId', 'tailFrameCandidateFromShotNumber', 'tailFrameCandidateCreatedAt', 'tailFrameCandidateError']) node.data[key] = undefined;
            }
        }
    }
}
