import type {CanvasSnapshot} from '../../api/canvas';
import {normalizeCanvasNode, type CanvasNode} from './canvasModel';

const same = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);
const record = (value: any) => value && typeof value === 'object' && !Array.isArray(value);
const selection = ['url', 'selectedVideoVersionId', 'selectedTaskId', 'selectedImageAssetId', 'promptId', 'mediaMetadata', 'firstFrameInfo'];

function apply(base: any, current: any, saved: any): any {
    if (same(current, base)) return structuredClone(saved);
    if (same(saved, base) || same(current, saved)) return structuredClone(current);
    if (Array.isArray(base) && Array.isArray(current) && Array.isArray(saved)) {
        if (![base, current, saved].every(items => items.every(item => record(item) && typeof item.id === 'string'))) return structuredClone(current);
        const before = new Map(base.map(item => [item.id, item])), after = new Map(saved.map(item => [item.id, item]));
        const value = current.map(item => after.has(item.id) ? apply(before.get(item.id), item, after.get(item.id)) : structuredClone(item));
        // Add server additions, but never resurrect an item removed after submission.
        for (const item of saved) if (!before.has(item.id) && !current.some(existing => existing.id === item.id)) value.push(structuredClone(item));
        return value;
    }
    if (record(base) && record(current) && record(saved)) {
        const value = structuredClone(current);
        const keepSelection = selection.some(key => !same(current[key], base[key]));
        for (const key of new Set([...Object.keys(base), ...Object.keys(saved)])) {
            if (key === 'writeCommit' || keepSelection && selection.includes(key)) continue;
            if (!(key in saved)) {if (same(current[key], base[key])) delete value[key];}
            else if (!(key in base)) {if (!(key in current)) value[key] = structuredClone(saved[key]);}
            else if (key in current) value[key] = apply(base[key], current[key], saved[key]);
        }
        return value;
    }
    return structuredClone(current);
}

/** Apply an acknowledged server delta without discarding edits made after submission. */
export function applyCanvasAcknowledgement(submitted: CanvasSnapshot, current: CanvasSnapshot, saved: CanvasSnapshot): CanvasSnapshot {
    return apply(submitted, current, saved);
}

export function reconcileAcknowledgedNodes(current: CanvasNode[], acknowledged: CanvasNode[]): CanvasNode[] {
    const existing = new Map(current.map(node => [node.id, node]));
    return acknowledged.map(next => {
        const node = existing.get(next.id);
        if (!node) return normalizeCanvasNode(next);
        for (const key of Object.keys(node.data)) if (!(key in next.data)) delete (node.data as Record<string, unknown>)[key];
        Object.assign(node.data, next.data);
        node.position = next.position;
        if (next.style) node.style = next.style; else delete node.style;
        if (next.parentNode) node.parentNode = next.parentNode; else delete node.parentNode;
        return node;
    });
}
