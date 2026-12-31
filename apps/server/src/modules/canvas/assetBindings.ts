import {z} from 'zod';
import {assetProductionPrompt, shotAssetIssues} from '@h3-video/shared/assetWorkflow';
import {assetRole, bindingPrompt, nodeAssetBinding, type CanvasAssetSnapshot, type CanvasAssetBinding} from '@h3-video/shared/canvasAssets';
import {canvasFingerprint} from './canvasStore';
import {assetReference, selectedTask, taskCurrent, type CanvasAssetState} from './taskInputs';
import {modelError} from '../models/modelStore';

export type CanvasGraph = {nodes: any[]; edges: any[]};
const id = z.string().trim().min(1).max(128);

export const ordinaryBindingSchema = z.object({
    assetIds: z.array(id).max(40).default([]),
    characterLooks: z.array(z.object({
        characterId: id,
        lookId: id,
        viewIds: z.array(id).max(8).optional()
    })).max(16).optional()
});

export function canvasAssetSnapshot(state: CanvasAssetState, document: CanvasGraph, nodeId: string) {
    const binding = nodeAssetBinding(document.nodes, nodeId), issues = shotAssetIssues(state.artifacts, binding);
    const assets: CanvasAssetSnapshot['assets'] = [], references: CanvasAssetSnapshot['references'] = [];
    for (const id of binding.assetIds) {
        const asset = state.artifacts.assets.find(item => item.id === id);
        if (!asset) continue;
        const reference = assetReference(state, id);
        if (!reference || reference.removedAt || reference.sourceMissing) issues.push('资产「' + asset.title + '」没有可用的采用图片');
        if (!taskCurrent(state, 'asset', id)) issues.push('资产「' + asset.title + '」未完成、已过期或需要修改');
        if (!reference) continue;
        const versionId = asset.adoptedReferenceId ? 'adopted:' + asset.adoptedReferenceId : selectedTask(state, 'asset', id)!.id;
        assets.push({id, title: asset.title, kind: asset.kind, versionId, url: reference.url});
        const prior = references.find(item => item.url === reference.url), role = assetRole(asset.kind);
        if (prior) {
            prior.assetIds.push(id);
            if (!prior.role.split('、').includes(role)) prior.role += '、' + role;
        } else references.push({url: reference.url, name: asset.title, role, assetIds: [id]});
    }
    const signature = canvasFingerprint({
        shotId: document.nodes.find(node => node.id === nodeId)?.data.shotId,
        binding,
        assets,
        issues,
        settings: binding.assetIds.map(id => {
            const asset = state.artifacts.assets.find(item => item.id === id);
            return asset && {id, parentId: asset.parentId, prompt: assetProductionPrompt(asset)};
        })
    });
    const snapshot: CanvasAssetSnapshot = {...binding, assets, references, signature};
    return {snapshot, issues, prompt: bindingPrompt(state.artifacts.assets, binding)};
}

export function applyCanvasAssetBinding(state: CanvasAssetState, document: CanvasGraph, nodeId: string, binding: CanvasAssetBinding) {
    const node = document.nodes.find(item => item.id === nodeId);
    if (!node || node.data.agentManaged || !['storyboardShot', 'imageGeneration', 'videoGeneration'].includes(node.type)) throw modelError('TARGET_NOT_FOUND', '普通镜头节点不存在', 404);
    const issue = shotAssetIssues(state.artifacts, binding)[0];
    if (issue) throw modelError('REFERENCE_INVALID', issue);
    if (!node.data.shotId) node.data.shotId = 'canvas-shot-' + node.id;
    const targets = node.data.shotId ? document.nodes.filter(item => !item.data.agentManaged && item.data.shotId === node.data.shotId) : [node];
    if (targets.some(item => item.data.locked)) throw modelError('TARGET_LOCKED', '请先解锁镜头再修改资产绑定');
    for (const target of targets) {
        Object.assign(target.data, structuredClone(binding));
        target.data.needsUpdate = true;
    }
}
export function normalizeOrdinaryBindings(state: CanvasAssetState, document: CanvasGraph, canonical?: CanvasGraph) {
    const ordinary = document.nodes.filter(node => !node.data?.agentManaged && ['storyboardShot', 'videoGeneration', 'imageGeneration'].includes(node.type));
    const parsed = (node: CanvasGraph['nodes'][number]) => ordinaryBindingSchema.parse({
        assetIds: node.data?.assetIds,
        characterLooks: node.data?.characterLooks
    });
    const visited = new Set<string>();
    for (const node of ordinary) {
        const group = node.data.shotId ? ordinary.filter(item => item.data.shotId === node.data.shotId) : [node];
        if (group.some(item => visited.has(item.id))) continue;
        group.forEach(item => visited.add(item.id));
        const changed = canonical ? group.filter(item => {
            const old = canonical.nodes.find(before => before.id === item.id);
            return old ? canvasFingerprint(parsed(old)) !== canvasFingerprint(parsed(item)) : !!item.data.assetIds?.length || !!item.data.characterLooks?.length;
        }) : [];
        if (new Set(changed.map(item => canvasFingerprint(parsed(item)))).size > 1) throw modelError('REFERENCE_INVALID', '同一镜头的资产绑定不一致，请刷新画布后重新选择');
        const source = changed[0] || group.find(item => item.type === 'storyboardShot') || group[0]!;
        const binding = parsed(source);
        if (!binding.assetIds.length && !binding.characterLooks?.length && !changed.length) continue;
        const issue = shotAssetIssues(state.artifacts, binding)[0];
        if (issue) throw modelError('REFERENCE_INVALID', issue);
        if (changed.length && group.some(item => canonical?.nodes.find(old => old.id === item.id)?.data.locked)) throw modelError('TARGET_LOCKED', '请先解锁镜头再修改资产绑定');
        for (const sibling of group) {
            sibling.data.assetIds = structuredClone(binding.assetIds);
            sibling.data.characterLooks = structuredClone(binding.characterLooks);
        }
    }
}

export function validateOrdinaryAssets(state: CanvasAssetState, document: CanvasGraph) {
    for (const node of document.nodes) {
        if (node.data?.agentManaged) continue;
        const binding = nodeAssetBinding(document.nodes, node.id);
        const issue = shotAssetIssues(state.artifacts, binding)[0];
        if (issue) throw modelError('REFERENCE_INVALID', '普通镜头「' + (node.data.label || node.id) + '」：' + issue + '；请先修改该镜头的绑定');
    }
}
