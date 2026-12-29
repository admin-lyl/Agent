import type {StoredNode, StoredEdge} from './canvasModel';

// Edits are undoable. Submitted jobs and their results belong to the task history.
const taskFields = new Set(['status', 'message', 'progress', 'jobId', 'jobStatus', 'clientRequestId', 'promptId',
    'url', 'resultAssets', 'imageBatches', 'imagePendingInput', 'videoPendingInput', 'selectedImageAssetId', 'videoVersions',
    'selectedVideoVersionId', 'pendingVideoVersion', 'productionManaged', 'productionUpdatedAt', 'jobTiming', 'reworkTiming',
    'taskControlRunning', 'reviewReworkRunning', 'referenceLockPending', 'assetBindingSignature', 'assetNeedsUpdate', 'assetBindingIssues', 'tailFrameUrl', 'tailFrameCreatedAt',
    'tailFrameSourceUrl', 'tailFrameError', 'tailFrameCandidateUrl', 'tailFrameCandidateName',
    'tailFrameCandidateFromShotId', 'tailFrameCandidateFromShotNumber', 'tailFrameCandidateCreatedAt', 'tailFrameCandidateError', 'reworkStatus']);
const generated = (node: StoredNode) => ['imageGeneration', 'videoGeneration', 'videoMerge'].includes(node.type);
type Document = { nodes: StoredNode[]; edges: StoredEdge[]; viewport?: { x: number; y: number; zoom: number } };

export function createHistoryDocument() {
    const latest = new Map<string, Record<string, unknown>>();

    function snapshot(document: Document) {
        return JSON.stringify({
            ...document, nodes: document.nodes.map(node => {
                if (!generated(node)) return node;
                const data = {...node.data}, tasks: Record<string, unknown> = {};
                for (const key of taskFields) {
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
        document.nodes = document.nodes.map(node => generated(node) ? {
            ...node,
            data: {...node.data, ...latest.get(node.id)}
        } : node);
        return document;
    }

    return {snapshot, restore};
}
