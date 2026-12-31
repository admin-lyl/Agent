import type {AgentState, AgentRemovalTarget} from '@h3-video/shared/agentProject';
import {agentSourceReferences} from '@h3-video/shared/agentProject';
import {modelError} from '../../models/modelStore';

export function agentReferenceContext(state: AgentState) {
    const message = state.messages.find(item => item.id === state.run?.id);
    const attachmentIds = state.run?.attachmentIds || message?.attachmentIds || [];
    const referenceIds = state.run?.referenceIds || message?.referenceIds || [];
    const active = state.references.filter(ref => !ref.removedAt);
    const snapshots = state.run?.referenceSnapshots || message?.referenceSnapshots || [];
    const priority = [...new Set([...referenceIds, ...attachmentIds])].flatMap(id => {
        const snapshot = snapshots.find(ref => ref.id === id);
        return snapshot ? [snapshot] : active.filter(ref => ref.id === id);
    });
    const sources = [...priority, ...agentSourceReferences(state).filter(ref => !priority.some(item => item.id === ref.id))];
    const allImages = sources.filter(ref => ref.kind === 'image');
    if (state.settings.useImages && priority.filter(ref => ref.kind === 'image').length > 10) {
        throw modelError('REFERENCE_IMAGE_LIMIT', '本轮新增与选中的图片合计不能超过10张，请减少选中图片后发送');
    }
    return {
        attachmentIds, referenceIds, sources, images: state.settings.useImages ? allImages.slice(0, 10) : [],
        allImages, omittedImages: state.settings.useImages ? allImages.slice(10) : []
    };
}

/** Edit a transaction-local state. Nothing is persisted until all locks and dependencies pass. */
export function removeAgentItems(state: AgentState, targets: AgentRemovalTarget[]) {
    const shots = new Set(targets.filter(item => item.kind === 'shot').map(item => item.id));
    const assets = new Set(targets.filter(item => item.kind === 'asset').map(item => item.id));
    // Removing a parent removes its entire dependent asset tree. A look or view
    // cannot remain as a root asset with its identity silently detached.
    let expanded = true;
    while (expanded) {
        expanded = false;
        for (const asset of state.artifacts.assets) if (asset.parentId && assets.has(asset.parentId) && !assets.has(asset.id)) {
            assets.add(asset.id);
            expanded = true;
        }
    }
    const references = new Set(targets.filter(item => item.kind === 'reference').map(item => item.id));
    for (const target of targets) {
        const collection = target.kind === 'shot' ? state.artifacts.shots : target.kind === 'asset' ? state.artifacts.assets : state.references.filter(ref => !ref.removedAt);
        if (!collection.some(item => item.id === target.id)) throw modelError('TARGET_NOT_FOUND', '要移除的工程内容已不存在，请刷新后重试', 409);
    }
    for (const shot of state.artifacts.shots) if (shot.locked && (shots.has(shot.id) || shot.assetIds.some(id => assets.has(id)) || shot.characterLooks?.some(binding => assets.has(binding.characterId) || assets.has(binding.lookId) || binding.viewIds?.some(id => assets.has(id))) || shot.referenceIds.some(id => references.has(id)))) {
        throw modelError('TARGET_LOCKED', `镜头「${shot.title}」已锁定，请先解锁后再移除相关内容`, 409);
    }
    for (const asset of state.artifacts.assets) if (asset.locked && (assets.has(asset.id) || assets.has(asset.parentId || '') || references.has(asset.adoptedReferenceId || '') || asset.referenceIds.some(id => references.has(id)))) {
        throw modelError('TARGET_LOCKED', `资产「${asset.title}」已锁定，请先解锁后再移除相关内容`, 409);
    }
    state.artifacts.shots = state.artifacts.shots.filter(shot => !shots.has(shot.id)).map(shot => ({
        ...shot,
        assetIds: shot.assetIds.filter(id => !assets.has(id)),
        referenceIds: shot.referenceIds.filter(id => !references.has(id)),
        characterLooks: shot.characterLooks?.filter(item => !assets.has(item.characterId) && !assets.has(item.lookId)).map(item => ({
            ...item,
            viewIds: item.viewIds?.filter(id => !assets.has(id))
        }))
    }));
    state.artifacts.assets = state.artifacts.assets.filter(asset => !assets.has(asset.id)).map(asset => ({
        ...asset,
        parentId: asset.parentId,
        adoptedReferenceId: references.has(asset.adoptedReferenceId || '') ? undefined : asset.adoptedReferenceId,
        referenceIds: asset.referenceIds.filter(id => !references.has(id))
    }));
    for (const ref of state.references) if (references.has(ref.id)) ref.removedAt = Date.now();
    for (const id of shots) {
        delete state.selections['image:' + id];
        delete state.selections['video:' + id];
    }
    for (const id of assets) delete state.selections['asset:' + id];
}
