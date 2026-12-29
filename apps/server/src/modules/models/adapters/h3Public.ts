import {h3PublicPayload, submitH3Public, h3PublicMessage, h3PublicVideoUrl} from '../h3Public';
import {modelRequest, connectionHeaders} from '../modelText';
import {modelError, type ResolvedModel} from '../modelStore';
import type {MediaAdapterContext, PreparedRemoteSubmission, MediaPollResult} from './types';

export async function prepareH3Public(context: MediaAdapterContext): Promise<PreparedRemoteSubmission> {
    const {model, input, effectiveInput, jobId} = context;
    return {kind: 'remote', async execute(beforeDispatch) {
        beforeDispatch();
        const remoteJobId = await submitH3Public(model, h3PublicPayload(input.prompt, effectiveInput.params, jobId));
        return {status: 'queued', remoteJobId};
    }};
}

export async function pollH3Public(model: ResolvedModel, remoteJobId: string): Promise<MediaPollResult> {
    const result = await modelRequest(model, 'api/jobs/' + encodeURIComponent(remoteJobId));
    const status = String(result?.status || '').toLowerCase();
    if (['error', 'missing'].includes(status) || result?.ok === false) return {
        status: 'failed', errorCode: status === 'missing' ? 'REMOTE_JOB_MISSING' : 'PROVIDER_FAILED',
        error: h3PublicMessage(model, result, status === 'missing' ? 'H3 远端任务不存在' : 'H3 视频生成失败')
    };
    if (status === 'complete') {
        const video = Array.isArray(result.videos) ? result.videos[0] : undefined;
        return {status: 'complete', videoUrl: h3PublicVideoUrl(model.baseUrl, video?.download_url || video?.url).href};
    }
    if (['created', 'queued', 'running'].includes(status)) return {status: status === 'running' ? 'running' : 'queued'};
    throw modelError('STATUS_INVALID', 'H3 公网服务返回了无法识别的任务状态', 502);
}

export function downloadH3Public(model: ResolvedModel, value: string) {
    return fetch(h3PublicVideoUrl(model.baseUrl, value), {headers: connectionHeaders(model), redirect: 'error', signal: AbortSignal.timeout(300_000)});
}
