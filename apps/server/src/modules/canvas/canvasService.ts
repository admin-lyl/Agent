import type {CanvasDocument, createCanvasStore} from './canvasStore';
import {canvasFingerprint} from './canvasStore';
import {resolveCanvasWriteCommand} from './canvasCommands';
import {mergeCanvasDocuments} from './canvasMerge';
export type CanvasService = ReturnType<typeof createCanvasService>;

export function createCanvasService(store: ReturnType<typeof createCanvasStore>, _legacyResolver?: unknown) {
    const active = new Set<string>();
    function exclusive<T>(projectId: string, canvasId: string, work: () => T): T {
        const key = JSON.stringify([projectId, canvasId]);
        if (active.has(key)) throw Object.assign(Error('画布命令正在提交，请稍后重试'), {status: 409, errorCode: 'CANVAS_BUSY'});
        active.add(key); try { return work(); } finally { active.delete(key); }
    }
    function write(projectId: string, canvasId: string, document: CanvasDocument, rawCommand?: unknown, source = 'unknown', effect?: unknown) {
        return exclusive(projectId, canvasId, () => {
            const command = resolveCanvasWriteCommand(rawCommand);
            return store.commit({projectId, canvasId, commandId: command.commandId, document, expectedRevision: command.expectedDocumentRevision, source, skipUnchanged: !rawCommand, effect});
        });
    }
    function mutate(projectId: string, canvasId: string, source: string, change: (document: CanvasDocument) => CanvasDocument | void) {
        return exclusive(projectId, canvasId, () => {
            const current = store.read(projectId, canvasId), result = change(current.document);
            if (result && typeof (result as any).then === 'function') throw Error('Canvas mutation must be synchronous');
            return store.commit({projectId, canvasId, commandId: crypto.randomUUID(), document: result || current.document, expectedRevision: current.revision, source, skipUnchanged: true});
        });
    }
    function save(projectId: string, canvasId: string, document: CanvasDocument, rawCommand: unknown, merge: (document: CanvasDocument) => {document: CanvasDocument; effect?: unknown}, allowReconciliation = false) {
        return exclusive(projectId, canvasId, () => {
            const command = resolveCanvasWriteCommand(rawCommand);
            const fingerprint = canvasFingerprint({source: 'http.save', command, document});
            const prior = store.replay(projectId, canvasId, command.commandId, fingerprint); if (prior) return prior;
            const current = store.read(projectId, canvasId);
            let inputDocument = document;
            if (command.expectedDocumentRevision !== current.revision) {
                const baseline = !allowReconciliation || command.expectedDocumentRevision === undefined ? undefined : store.reconciliationBase(projectId, canvasId, command.expectedDocumentRevision, current.revision);
                if (!baseline) throw Object.assign(Error('画布已更新，本地草稿已保留，请核对最新画布后重试'), {status: 409, errorCode: 'CANVAS_REVISION_CONFLICT'});
                const merged = mergeCanvasDocuments(baseline, document, current.document);
                if (!merged.document) throw Object.assign(Error('画布已更新，本地草稿已保留，请核对最新画布后重试'), {status: 409, errorCode: 'CANVAS_REVISION_CONFLICT'});
                inputDocument = merged.document;
            }
            const prepared = merge(structuredClone(inputDocument));
            return store.commit({projectId, canvasId, commandId: command.commandId, expectedRevision: current.revision, document: prepared.document, effect: prepared.effect, source: 'http.save', inputFingerprint: fingerprint,
                returnDocument: allowReconciliation && (inputDocument !== document || store.contentHash(document) !== store.contentHash(prepared.document))});
        });
    }
    function create(projectId: string, canvasId: string, document: CanvasDocument) {
        return exclusive(projectId, canvasId, () => store.commit({projectId, canvasId, document, commandId: crypto.randomUUID(), source: 'canvas.create', create: true}));
    }
    return {read: store.read, write, mutate, save, create, recover: store.recover, pending: store.pending, hasPending: store.hasPending};
}
