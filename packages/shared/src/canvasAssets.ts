import type {AgentAsset, AgentCharacterLook} from './agentProject';
import type {InputNode} from './canvasInputs';

export type CanvasAssetBinding = { assetIds: string[]; characterLooks?: AgentCharacterLook[] };
export type CanvasAssetSnapshot = CanvasAssetBinding & {
    signature: string;
    storyboard?: { nodeId: string; url: string; versionId: string };
    tailFrame?: { nodeId: string; url: string; versionId: string };
    assets: Array<{ id: string; title: string; kind: AgentAsset['kind']; versionId: string; url: string }>;
    references: Array<{ url: string; name: string; role: string; assetIds: string[] }>;
};
export const assetRole = (kind: string) => ({
    character: '人物身份',
    look: '服装造型',
    view: '视角与细节',
    scene: '场景',
    prop: '道具',
    product: '商品'
} as Record<string, string>)[kind] || '图片参考';

export function nodeAssetBinding(nodes: InputNode[], nodeId: string): CanvasAssetBinding {
    const node = nodes.find(item => item.id === nodeId);
    const data = (node?.data || {}) as Record<string, any>;
    if (data.agentManaged) return {assetIds: []};
    const source = nodes.find(item => item.id === data.assetBindingSourceNodeId && !(item.data as any)?.agentManaged);
    const sibling = data.shotId ? nodes.find(item => item.type === 'storyboardShot' && (item.data as any)?.shotId === data.shotId && !(item.data as any)?.agentManaged)
        || nodes.find(item => item.type === 'videoGeneration' && (item.data as any)?.shotId === data.shotId && !(item.data as any)?.agentManaged) : undefined;
    const binding = (source?.data || sibling?.data || data) as Record<string, any>;
    return {
        assetIds: Array.isArray(binding.assetIds) ? [...binding.assetIds] : [],
        characterLooks: Array.isArray(binding.characterLooks) ? binding.characterLooks.map((item: AgentCharacterLook) => ({
            characterId: item.characterId,
            lookId: item.lookId, ...(item.viewIds ? {viewIds: [...item.viewIds]} : {})
        })) : undefined
    };
}

export function bindingPrompt(assets: AgentAsset[], binding: CanvasAssetBinding): string[] {
    return (binding.characterLooks || []).map(item => {
        const character = assets.find(asset => asset.id === item.characterId),
            look = assets.find(asset => asset.id === item.lookId);
        return ['本镜人物造型：' + (character?.title || item.characterId) + ' → ' + (look?.title || item.lookId), look?.clothing && '服装：' + look.clothing,
            look?.hairMakeup && '妆发：' + look.hairMakeup, look?.accessories && '配饰：' + look.accessories].filter(Boolean).join('；');
    });
}
