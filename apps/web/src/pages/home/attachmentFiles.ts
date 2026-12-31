import {attachmentFileError} from '@h3-video/shared/creationAttachments';

export type AttachmentFile = { file: File; path: string };
export type AttachmentFiles = {
    files: AttachmentFile[];
    skipped: Array<{ path: string; reason: string }>;
    failed: string[];
    hasDirectory: boolean
};
const emptyResult = (): AttachmentFiles => ({files: [], skipped: [], failed: [], hasDirectory: false});

function append(result: AttachmentFiles, file: File, path: string) {
    const reason = attachmentFileError(file.name, file.size);
    if (reason) result.skipped.push({path, reason});
    else result.files.push({file, path});
}

export function collectAttachmentFiles(files: File[]): AttachmentFiles {
    const result = emptyResult();
    for (const file of files) {
        const path = file.webkitRelativePath || file.name;
        if (file.webkitRelativePath) result.hasDirectory = true;
        append(result, file, path);
    }
    return result;
}

export async function collectDroppedAttachments(transfer: DataTransfer): Promise<AttachmentFiles> {
    // Capture drag entries before the drop event's protected data store expires.
    const fallback = Array.from(transfer.files);
    const sources = Array.from(transfer.items).filter(item => item.kind === 'file').map((item, index) => {
        let entry: FileSystemEntry | null = null;
        try {
            entry = item.webkitGetAsEntry?.() || null;
        } catch { /* Fall back to ordinary files. */
        }
        return {entry, file: entry ? null : item.getAsFile?.() || fallback[index] || null};
    });
    if (!sources.length) return collectAttachmentFiles(fallback);
    const result = emptyResult();

    async function visit(entry: FileSystemEntry, parent = ''): Promise<void> {
        const path = parent ? `${parent}/${entry.name}` : entry.name;
        try {
            if (entry.isFile) {
                const file = await new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject));
                append(result, file, path);
            } else if (entry.isDirectory) {
                result.hasDirectory = true;
                const reader = (entry as FileSystemDirectoryEntry).createReader();
                // Chromium readers return directory contents in multiple batches.
                while (true) {
                    const entries = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
                    if (!entries.length) break;
                    for (const child of entries) await visit(child, path);
                }
            }
        } catch {
            result.failed.push(path);
        }
    }

    for (const source of sources) {
        if (source.entry) await visit(source.entry);
        else if (source.file) append(result, source.file, source.file.webkitRelativePath || source.file.name);
    }
    return result;
}
