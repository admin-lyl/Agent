import type {CanvasDocument} from './canvasStore';

type AnyRecord = Record<string, any>;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const isRecord = (value: unknown): value is AnyRecord => !!value && typeof value === 'object' && !Array.isArray(value);
const has = (value: AnyRecord, key: string) => Object.prototype.hasOwnProperty.call(value, key);
const resultFields = new Set(['status', 'url', 'message', 'progress', 'videoVersions', 'versions', 'selectedVideoVersionId', 'selectedTaskId',
    'promptId', 'jobId', 'jobStatus', 'jobTiming', 'clientRequestId', 'taskControlRunning', 'pendingVideoVersion',
    'reviewReworkRunning', 'reworkStatus', 'reworkTiming', 'productionManaged', 'productionUpdatedAt', 'mediaMetadata', 'firstFrameInfo',
    'deliveryOutput', 'needsUpdate', 'assetNeedsUpdate', 'assetBindingIssues', 'taskStatus', 'readStatus', 'modelName',
    'tailFrameUrl', 'tailFrameCreatedAt', 'tailFrameSourceUrl', 'tailFrameError', 'tailFrameCandidateUrl', 'tailFrameCandidateName',
    'tailFrameCandidateFromShotId', 'tailFrameCandidateFromShotNumber', 'tailFrameCandidateCreatedAt', 'tailFrameCandidateError']);
const metadataFields = new Set(['agentRevision', 'agentUpdatedAt']);
// Managed inputs are stored in Agent artifacts. These projected fields describe
// the generated take; ordinary node params remain editable inputs.
const managedResultFields = ['model', 'params', 'review'];
const selectionFields = ['url', 'selectedVideoVersionId', 'selectedTaskId', 'selectedImageAssetId', 'promptId', 'mediaMetadata', 'firstFrameInfo'];

/** A source label alone grants no authority over editable inputs or graph structure. */
export function canvasResultsOnlyChange(base: CanvasDocument, latest: CanvasDocument) {
    const strip = (document: CanvasDocument) => {
        const value = structuredClone(document);
        if (value.meta) for (const key of ['writeCommit', ...metadataFields]) delete value.meta[key];
        for (const node of value.nodes || []) if (isRecord(node.data)) {
            for (const key of resultFields) delete node.data[key];
            if (node.data.agentManaged) for (const key of managedResultFields) delete node.data[key];
        }
        return value;
    };
    return same(strip(base), strip(latest));
}

function mergeValue(base: any, local: any, latest: any, path: string): {value?: any; conflicts: string[]} {
    if (same(local, base)) return {value: structuredClone(latest), conflicts: []};
    if (same(latest, base) || same(local, latest)) return {value: structuredClone(local), conflicts: []};
    if (Array.isArray(base) && Array.isArray(local) && Array.isArray(latest)) return mergeArray(base, local, latest, path);
    if (isRecord(base) && isRecord(local) && isRecord(latest)) {
        const value: AnyRecord = {}, conflicts: string[] = [];
        const selectionChanged = (record: AnyRecord) => selectionFields.some(key => !same(base[key], record[key]));
        if (path.endsWith('.data') && selectionChanged(local) && selectionChanged(latest)
            && selectionFields.some(key => !same(local[key], latest[key]))) return {conflicts: [path + '.selection']};
        for (const key of new Set([...Object.keys(base), ...Object.keys(local), ...Object.keys(latest)])) {
            const baseHas = has(base, key), localHas = has(local, key), latestHas = has(latest, key), childPath = path ? `${path}.${key}` : key;
            if (!baseHas) {
                if (localHas && latestHas) {
                    if (same(local[key], latest[key])) value[key] = structuredClone(local[key]); else conflicts.push(childPath);
                } else if (localHas) value[key] = structuredClone(local[key]); else if (latestHas) value[key] = structuredClone(latest[key]);
                continue;
            }
            if (!localHas && !latestHas) continue;
            if (!localHas) { if (!same(latest[key], base[key])) conflicts.push(childPath); continue; }
            if (!latestHas) { if (!same(local[key], base[key])) conflicts.push(childPath); continue; }
            const child = mergeValue(base[key], local[key], latest[key], childPath);
            if (child.conflicts.length) conflicts.push(...child.conflicts); else if (child.value !== undefined) value[key] = child.value;
        }
        return conflicts.length ? {conflicts} : {value, conflicts: []};
    }
    return {conflicts: [path || 'document']};
}

function mergeArray(base: any[], local: any[], latest: any[], path: string) {
    const keyed = [base, local, latest].every(items => items.every(item => isRecord(item) && typeof item.id === 'string'));
    if (!keyed || [base, local, latest].some(items => new Set(items.map(item => item.id)).size !== items.length)) return {conflicts: [path || 'document']};
    const map = (items: any[]) => new Map(items.map(item => [item.id, item]));
    const baseById = map(base), localById = map(local), latestById = map(latest), merged = new Map<string, any>(), conflicts: string[] = [];
    for (const id of new Set([...base.map(item => item.id), ...local.map(item => item.id), ...latest.map(item => item.id)])) {
        const child = mergeValue(baseById.get(id), localById.get(id), latestById.get(id), `${path}.${id}`);
        if (child.conflicts.length) conflicts.push(...child.conflicts); else if (child.value !== undefined) merged.set(id, child.value);
    }
    if (conflicts.length) return {conflicts};
    const ids = [...local.map(item => item.id), ...latest.map(item => item.id)].filter(id => merged.has(id));
    return {value: [...new Set(ids)].map(id => merged.get(id)), conflicts: []};
}

export function mergeCanvasDocuments(base: CanvasDocument, local: CanvasDocument, latest: CanvasDocument): {document?: CanvasDocument; conflicts: string[]} {
    if (!canvasResultsOnlyChange(base, latest)) return {conflicts: ['background-input-or-structure']};
    const clean = (document: CanvasDocument) => {
        const value = structuredClone(document);
        if (value.meta) delete value.meta.writeCommit;
        return value;
    };
    const result = mergeValue(clean(base), clean(local), clean(latest), '');
    return result.conflicts.length || !result.value ? {conflicts: result.conflicts} : {document: result.value as CanvasDocument, conflicts: []};
}
