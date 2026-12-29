export type ProjectFileLocation = { canvasId: string; canvasName: string; nodeId?: string; nodeName?: string };
export type ProjectFilePermissions = { edit: boolean; manage: boolean; create: boolean; reason?: string };
export type ProjectTrashEntry = { id: string; path: string; type: 'file' | 'directory'; deletedAt: number };
export type ProjectTextContent = {
    text: string;
    revision: string;
    modifiedAt: number;
    permissions: ProjectFilePermissions
};
export type ProjectFileEntry = {
    path: string;
    name: string;
    label: string;
    type: 'directory' | 'file' | 'canvas' | 'node';
    kind?: 'text' | 'markdown' | 'image' | 'video' | 'audio' | 'unknown';
    size?: number;
    modifiedAt?: number;
    system?: boolean;
    locations?: ProjectFileLocation[];
    permissions?: ProjectFilePermissions;
};
export type ProjectFileListing = { path: string; entries: ProjectFileEntry[]; truncated?: boolean };
export type ProjectFileTab = {
    path: string;
    nodeId?: string;
    canvasId?: string;
    label: string;
    type: ProjectFileEntry['type'];
    kind?: ProjectFileEntry['kind'];
    preview?: boolean
};
export type ProjectFileView = {
    version: 1;
    expanded: string[];
    tabs: ProjectFileTab[];
    active: string;
    width: number;
    showSystem: boolean
};

export function projectFileKey(item: { path: string; nodeId?: string }) {
    return JSON.stringify([item.path, item.nodeId || '']);
}

export function isProjectSystemPath(path: string) {
    return path.split('/').some(part => part.startsWith('.')) || ['project.json', 'production.json', 'production/media.json'].includes(path);
}

export function projectFileKind(name: string): ProjectFileEntry['kind'] {
    const extension = name.split('.').at(-1)?.toLowerCase();
    if (extension === 'md' || extension === 'markdown') return 'markdown';
    if (['txt', 'json', 'csv', 'srt', 'vtt', 'log', 'yaml', 'yml'].includes(extension || '')) return 'text';
    if (['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif', 'bmp', 'svg'].includes(extension || '')) return 'image';
    if (['mp4', 'webm', 'mov', 'm4v', 'mkv'].includes(extension || '')) return 'video';
    if (['mp3', 'wav', 'ogg', 'm4a', 'flac', 'aac'].includes(extension || '')) return 'audio';
    return 'unknown';
}
