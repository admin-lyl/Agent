import {ref, type Ref} from 'vue';
import {loadCanvas, renameCanvas, saveCanvas, type CanvasSnapshot} from '../../api/canvas';
import {uiStorage, type UiState} from '../../lib/uiStorage';
import {createSaveQueue, type SaveState} from './saveQueue';

type Draft = NonNullable<UiState['h3-canvas-pending-draft-v1']>;
type Options = {
    projectId: string; canvasId: string; name: Ref<string>; loaded: Ref<boolean>;
    read: () => string; isDeleted: () => boolean; notifyError: (message: string) => void;
    onRenamed: (name: string) => void;
    applyLoaded?: (document: CanvasSnapshot) => Promise<void>;
    applyAcknowledged?: (submitted: CanvasSnapshot, saved: CanvasSnapshot) => string;
    beforeFlush?: () => Promise<boolean>;
    api?: {save: (id: string, document: CanvasSnapshot, command: {commandId: string; expectedDocumentRevision: number}) => Promise<{documentRevision: number; document?: CanvasSnapshot}>;
        rename: (id: string, name: string) => Promise<unknown>; load: (id: string) => Promise<CanvasSnapshot>};
    storage?: {get: () => Promise<Draft | null | undefined>; set: (draft: Draft | null) => Promise<void>};
};

/** Owns one canvas instance's immutable write commands, version and recoverable draft. */
export function useCanvasPersistence(options: Options) {
    const api = options.api || {save: saveCanvas, rename: renameCanvas, load: loadCanvas};
    const storage = options.storage || {get: () => uiStorage.get('h3-canvas-pending-draft-v1'), set: (draft: Draft | null) => uiStorage.set('h3-canvas-pending-draft-v1', draft)};
    const error = ref(''), recoveredDraft = ref<Draft>();
    const saving = ref(false), dirty = ref(false), status = ref<SaveState['status']>('saved');
    let revision = 0, persistedName = options.name.value, timer: ReturnType<typeof setTimeout> | undefined;
    const commands = new Map<string, {snapshot: string; revision: number}>();
    async function readDraft() {
        const value = await storage.get();
        return value?.projectId === options.projectId && value.canvasId === options.canvasId ? value : undefined;
    }
    function draft(commandId: string, expectedDocumentRevision: number): Draft {
        return {version: 1, projectId: options.projectId, canvasId: options.canvasId, commandId, expectedDocumentRevision,
            name: options.name.value, document: JSON.parse(options.read()), updatedAt: Date.now()};
    }
    const queue = createSaveQueue({read: options.read, async write(snapshot, commandId) {
        let pending = commands.get(commandId);
        if (!pending) {pending = {snapshot, revision}; commands.set(commandId, pending);}
        const content = JSON.parse(pending.snapshot) as CanvasSnapshot, hadError = !!error.value;
        let acknowledged: string | undefined;
        try {
            const receipt = await api.save(options.canvasId, content, {commandId, expectedDocumentRevision: pending.revision});
            if (receipt.document) {
                if (!options.applyAcknowledged) throw Error('服务端已合并画布，请保留草稿并载入最新版本后继续');
                acknowledged = options.applyAcknowledged(content, receipt.document);
            }
            revision = receipt.documentRevision; error.value = '';
            if (hadError) await storage.set(null);
        } catch (cause) {
            error.value = cause instanceof Error ? cause.message : '保存失败';
            try {await storage.set(draft(commandId, pending.revision));} catch { /* Live page and download retain the draft. */ }
            throw cause;
        }
        const name = content.meta?.name as string;
        if (name !== persistedName) {await api.rename(options.canvasId, name); persistedName = name; options.onRenamed(name);}
        commands.delete(commandId);
        return acknowledged;
    }, onState(value) {saving.value = value.status === 'saving'; dirty.value = value.dirty; status.value = value.status;},
        onError(cause) {error.value = cause instanceof Error ? cause.message : '保存失败'; options.notifyError(error.value);}});
    function cancelTimer() {if (timer) clearTimeout(timer); timer = undefined;}
    async function save(force = false) {cancelTimer(); return options.isDeleted() ? true : queue.save(force);}
    async function flushSave() {
        if (options.isDeleted()) return true;
        if (options.beforeFlush && !await options.beforeFlush()) return false;
        return save(true);
    }
    function changed() {
        if (!options.loaded.value) return;
        queue.changed();
        if (dirty.value) {cancelTimer(); timer = setTimeout(() => void save(), 1200);}
    }
    async function loadLatest() {
        try {
            cancelTimer();
            const savedDraft = draft(crypto.randomUUID(), revision);
            await storage.set(savedDraft);
            const latest = await api.load(options.canvasId);
            await options.applyLoaded?.(latest);
            revision = canvasDocumentRevision(latest); commands.clear();
            recoveredDraft.value = savedDraft; error.value = ''; queue.initialize(options.read());
        } catch (cause) {options.notifyError(cause instanceof Error ? cause.message : '载入失败，草稿仍保留');}
    }
    function download(value: string, name: string) {
        const url = URL.createObjectURL(new Blob([value], {type: 'application/json'}));
        const link = document.createElement('a'); link.href = url; link.download = name; link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
    return {error, recoveredDraft, saving, dirty, status, save, flushSave, changed, loadLatest,
        initialize: queue.initialize, failLoading: queue.failLoading, dispose: cancelTimer,
        adoptRevision(value: number) {revision = value;},
        snapshotToken: () => revision + ':' + options.read(),
        async recoverDraft() {recoveredDraft.value = await readDraft().catch(() => undefined);},
        dismissRecoveredDraft() {recoveredDraft.value = undefined;},
        downloadDraft: () => download(options.read(), (options.name.value || 'canvas') + '-draft.json'),
        downloadRecoveredDraft() {const value = recoveredDraft.value; if (value) download(JSON.stringify(value.document, null, 2), value.name + '-recovered-draft.json');},
        async commitName() {options.name.value = options.name.value.trim() || '未命名画布'; if (options.name.value !== persistedName) await save(true);}};
}

export const canvasDocumentRevision = (document: CanvasSnapshot) => Number((document.meta?.writeCommit as {documentRevision?: number} | undefined)?.documentRevision) || 0;
