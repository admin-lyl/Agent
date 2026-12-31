import type {
    ProjectFileListing,
    ProjectFileView,
    ProjectTextContent,
    ProjectFilePermissions,
    ProjectTrashEntry
} from '@h3-video/shared/projectFiles';

export type {
    ProjectFileEntry,
    ProjectFileLocation,
    ProjectFileTab,
    ProjectFileView,
    ProjectTextContent,
    ProjectTrashEntry
} from '@h3-video/shared/projectFiles';
export {projectFileKey, isProjectSystemPath, projectFileKind} from '@h3-video/shared/projectFiles';

async function request<T>(url: string, init?: RequestInit): Promise<T> {
    const response = await fetch(url, init);
    const result = await response.json().catch(() => null);
    if (!response.ok || !result) throw Object.assign(new Error(result?.message || `项目文件操作失败（HTTP ${response.status}）`), {status: response.status});
    return result.data;
}

const endpoint = (projectId: string) => `/api/projects/${encodeURIComponent(projectId)}/files`;

export function listProjectFiles(projectId: string, path: string, showSystem: boolean, query = '', signal?: AbortSignal) {
    return request<ProjectFileListing>(endpoint(projectId) + '?' + new URLSearchParams({
        path,
        system: String(showSystem), ...(query ? {q: query} : {})
    }), {signal});
}

export function projectFileUrl(projectId: string, path: string, download = false) {
    return endpoint(projectId) + '/content?' + new URLSearchParams({path, ...(download ? {download: 'true'} : {})});
}

export function readProjectText(projectId: string, path: string, signal?: AbortSignal) {
    return request<ProjectTextContent>(projectFileUrl(projectId, path) + '&text=true', {signal});
}

export function saveProjectText(projectId: string, path: string, text: string, revision: string) {
    return request<ProjectTextContent>(endpoint(projectId) + '/content', {
        method: 'PUT',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({path, text, revision})
    });
}

export function inspectProjectFile(projectId: string, path: string) {
    return request<{
        path: string;
        revision: string;
        permissions: ProjectFilePermissions
    }>(endpoint(projectId) + '/info?' + new URLSearchParams({path}));
}

export function projectFileAction(projectId: string, input: {
    action: 'create';
    path: string;
    type: 'file' | 'directory';
    text?: string
} | { action: 'move'; path: string; target: string; revision: string } | {
    action: 'trash';
    path: string;
    revision: string
} | { action: 'restore'; id: string; target?: string }) {
    return request<{ path: string }>(endpoint(projectId) + '/actions', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify(input)
    });
}

export function listProjectTrash(projectId: string) {
    return request<ProjectTrashEntry[]>(endpoint(projectId) + '/trash');
}

export async function readFileView(projectId: string, signal?: AbortSignal) {
    await saves.get(projectId)?.catch(() => {
    });
    return request<ProjectFileView | null>(endpoint(projectId) + '/view', {signal});
}

// Serialize writes even when a panel is unmounted and reopened quickly.
const saves = new Map<string, Promise<void>>();

export function saveFileView(projectId: string, state: ProjectFileView) {
    const body = JSON.stringify(state);
    const work = (saves.get(projectId) || Promise.resolve()).catch(() => {
    }).then(async () => {
        await request(endpoint(projectId) + '/view', {
            method: 'PUT',
            headers: {'Content-Type': 'application/json'},
            body
        });
    });
    saves.set(projectId, work);
    void work.finally(() => {
        if (saves.get(projectId) === work) saves.delete(projectId);
    }).catch(() => {
    });
    return work;
}
