import type {AgentBatchPreview, AgentConversation, AgentReference, AgentState} from '@h3-video/shared/agentProject';

async function request<T>(url: string, init: RequestInit | undefined, fallback: string): Promise<T> {
    const response = await fetch(url, init);
    const result = await response.json().catch(() => ({}));
    if (!response.ok || !result.data) throw Object.assign(Error(result.message || fallback), {
        status: response.status,
        errorCode: result.errorCode
    });
    return result.data;
}

export async function agentRequest<T = AgentState>(url: string, body?: unknown, method = 'POST'): Promise<T> {
    return request(url, body === undefined ? undefined : {
        method,
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify(body)
    }, 'Agent 请求失败');
}

function projectRequest<T = AgentState>(projectId: string, path: string, body?: unknown, method = 'POST', fallback = 'Agent 请求失败'): Promise<T> {
    const url = `/api/projects/${encodeURIComponent(projectId)}/agent${path}`;
    return request(url, body === undefined ? {method} : {
        method,
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify(body)
    }, fallback);
}

export function readAgent(projectId: string, scope: { canvasId: string; conversationId: string }): Promise<AgentState> {
    return projectRequest(projectId, '?' + new URLSearchParams(scope), undefined, 'GET');
}

export function initializeAgent(projectId: string, canvasId: string) {
    return projectRequest(projectId, '/initialize', {canvasId});
}

export function sendAgentCommand(projectId: string, action: string, body: unknown) {
    return projectRequest(projectId, action === 'update' ? '' : '/' + action, body, action === 'update' ? 'PUT' : 'POST');
}

export function addAgentNodeReference(projectId: string, input: {
    canvasId: string;
    nodeId: string
}, fallback = 'Agent 请求失败') {
    return projectRequest<AgentReference>(projectId, '/references/nodes', input, 'POST', fallback);
}

export function addAgentFileReference(projectId: string, input: { path: string; name: string }) {
    return projectRequest<AgentReference>(projectId, '/references/files', input);
}

export function markAgentReferenceMissing(projectId: string, path: string) {
    return projectRequest<string[]>(projectId, '/references/missing', {path});
}

export function moveAgentReference(projectId: string, oldPath: string, path: string) {
    return projectRequest<AgentReference[]>(projectId, '/references/moved', {oldPath, path});
}

export function createAgentConversation(projectId: string, input: { requestId: string; title?: string }) {
    return projectRequest<AgentConversation>(projectId, '/conversations', input);
}

export function renameAgentConversation(projectId: string, conversationId: string, title: string) {
    return projectRequest<AgentConversation>(projectId, `/conversations/${encodeURIComponent(conversationId)}`, {title}, 'PUT');
}

export function previewAgentBatch(projectId: string, input: {
    revision: number;
    canvasId: string;
    kind: 'image' | 'video';
    targetIds: string[]
}) {
    return projectRequest<AgentBatchPreview>(projectId, '/batch/preview', input, 'POST', '批量预览失败');
}

export function restoreAgentReference(projectId: string, input: { messageId: string; referenceId: string }) {
    return projectRequest<AgentReference>(projectId, '/references/restore', input, 'POST', '恢复失败');
}

export function refreshAgentReference(projectId: string, referenceId: string) {
    return projectRequest<AgentReference>(projectId, `/references/${encodeURIComponent(referenceId)}/refresh`, undefined, 'POST', '刷新失败');
}

export function preflightAgentReferences(projectId: string, input: {
    canvasId: string;
    kind: 'image' | 'video';
    modelId: string;
    useImages: boolean
}) {
    return projectRequest<{
        warnings: { title: string; error: string }[]
    }>(projectId, '/references/preflight', input, 'POST', '参考图检查失败');
}
