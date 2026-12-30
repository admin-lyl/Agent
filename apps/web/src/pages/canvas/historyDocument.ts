import type {StoredNode, StoredEdge} from './canvasModel';

// Edits are undoable. Submitted jobs and their results belong to the task history.
const taskFields = new Set(['status', 'message', 'progress', 'jobId', 'jobStatus', 'clientRequestId', 'promptId',
    'url', 'resultAssets', 'imageBatches', 'imagePendingInput', 'videoPendingInput', 'selectedImageAssetId', 'videoVersions',
    'selectedVideoVersionId', 'pendingVideoVersion', 'productionManaged', 'productionUpdatedAt', 'jobTiming', 'reworkTiming', 'mediaMetadata', 'firstFrameInfo', 'deliveryOutput',
    'taskControlRunning', 'reviewReworkRunning', 'referenceLockPending', 'assetBindingSignature', 'assetNeedsUpdate', 'assetBindingIssues', 'tailFrameUrl', 'tailFrameCreatedAt',
    'tailFrameSourceUrl', 'tailFrameError', 'tailFrameCandidateUrl', 'tailFrameCandidateName',
    'tailFrameCandidateFromShotId', 'tailFrameCandidateFromShotNumber', 'tailFrameCandidateCreatedAt', 'tailFrameCandidateError', 'reworkStatus',
    'needsUpdate']);
const generated = (node: StoredNode) => ['imageGeneration', 'videoGeneration', 'videoMerge'].includes(node.type);
type Document = { nodes: StoredNode[]; edges: StoredEdge[]; viewport?: { x: number; y: number; zoom: number } };

// Object key order can change during a server round trip; array order remains editable.
function stable(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(stable);
    if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value as Record<string, unknown>).sort()
        .map(key => [key, stable((value as Record<string, unknown>)[key])]));
    return value;
}

const serialize = (value: unknown) => JSON.stringify(stable(value));

export function createHistoryDocument() {
    const latest = new Map<string, Record<string, unknown>>();

    function snapshot(document: Document) {
        return serialize({
            ...document, nodes: document.nodes.map(node => {
                const data = {...node.data}, tasks: Record<string, unknown> = {};
                for (const key of generated(node) ? taskFields : ['needsUpdate']) {
                    if (key in data) tasks[key] = (data as Record<string, unknown>)[key];
                    delete (data as Record<string, unknown>)[key];
                }
                latest.set(node.id, JSON.parse(JSON.stringify(tasks)));
                return {...node, data};
            })
        });
    }

    function restore(value: string, current: Document): Document {
        // Capture polling updates even when undo happens before the debounced commit.
        snapshot(current);
        const document: Document = JSON.parse(value);
        document.nodes = document.nodes.map(node => ({
            ...node,
            data: {...node.data, ...latest.get(node.id)}
        }));
        return document;
    }

    return {snapshot, restore};
}
