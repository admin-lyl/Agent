import {effectiveShotPrompt} from "@h3-video/shared/shotPrompt";
import {createHash} from 'node:crypto';
import type {
    AgentAsset,
    AgentCanvasContext,
    AgentCanvasPatch,
    AgentProposalChange
} from '@h3-video/shared/agentProject';
import {shotAssetIssues} from '@h3-video/shared/assetWorkflow';
import type {AgentCanvas} from '../agentCanvas';
import {modelError} from '../../models/modelStore';

const readable = ['label', 'text', 'script', 'prompt', 'videoPrompt', 'shotId', 'shotNumber', 'targetId', 'agentKind',
    'agentManaged', 'camera', 'transition', 'storyBeat', 'startState', 'action', 'endState', 'continuityFrom', 'continuityNotes',
    'storyBible', 'targetDuration', 'duration', 'narration', 'subtitle', 'screenText', 'overlayText', 'audioCue', 'locked', 'url', 'modelId', 'params', 'assetIds', 'characterLooks'];
export const assistantHash = (value: unknown): string => {
    const canonical = (item: any): any => Array.isArray(item) ? item.map(canonical) : item && typeof item === 'object'
        ? Object.fromEntries(Object.keys(item).sort().filter(key => item[key] !== undefined).map(key => [key, canonical(item[key])])) : item;
    return createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
};

export function readAssistantCanvas(document: AgentCanvas, name: string): AgentCanvasContext {
    return {
        name, nodes: document.nodes.map(node => ({
            id: node.id, type: node.type,
            data: {
                ...Object.fromEntries(readable.filter(key => node.data?.[key] !== undefined).map(key => [key, node.data[key]])),
                ...(!node.data?.agentManaged && node.data?.shotId && document.meta?.storyboard?.storyBible ? {storyBible: document.meta.storyboard.storyBible} : {})
            }
        })),
        edges: document.edges.map(({source, target, sourceHandle, targetHandle}) => ({
            source,
            target,
            sourceHandle,
            targetHandle
        }))
    };
}

export function assistantCanvasRevision(document: AgentCanvas) {
    const context = readAssistantCanvas(document, '');
    return assistantHash({
        nodes: context.nodes.sort((a, b) => a.id.localeCompare(b.id)),
        edges: context.edges.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
        storyboard: document.meta?.storyboard
    });
}

const fieldNames: Record<string, string> = {
    label: '名称',
    text: '正文',
    script: '镜头脚本',
    prompt: '生成描述',
    videoPrompt: '视频描述',
    camera: '运镜',
    transition: '转场',
    storyBeat: '剧情推进',
    action: '动作',
    endState: '结束状态',
    startState: '开始状态',
    continuityNotes: '承接说明',
    assetIds: '绑定资产',
    characterLooks: '人物造型绑定'
};

/** Only content is patched. IDs, layout, connections, settings and media versions stay in the live document. */
export function previewCanvasPatches(document: AgentCanvas, patches: AgentCanvasPatch[], scopeShotId?: string, assets: AgentAsset[] = []) {
    const output: AgentCanvas = structuredClone(document);
    const requested = new Map<string, Record<string, any>>();
    for (const patch of patches) {
        const node = output.nodes.find(item => item.id === patch.nodeId);
        if (!node) throw modelError('TARGET_NOT_FOUND', '提案中的节点已不存在');
        if (node.data?.agentManaged) throw modelError('AGENT_SCOPE_VIOLATION', '托管镜头请使用 project_update，并保留所选镜头之外的工程内容');
        if (scopeShotId && node.data?.shotId !== scopeShotId) throw modelError('AGENT_SCOPE_VIOLATION', '提案超出了本轮所选镜头');
        const allowed = ['text', 'storyboardShot', 'imageGeneration', 'videoGeneration'].includes(node.type);
        if (!allowed) throw modelError('AGENT_SCOPE_VIOLATION', '此节点不支持修改创作正文');
        for (const [key, value] of Object.entries(patch.changes)) {
            const binding = key === 'assetIds' || key === 'characterLooks';
            if (binding && (!node.data?.shotId || !['storyboardShot', 'videoGeneration', 'imageGeneration'].includes(node.type))) throw modelError('AGENT_SCOPE_VIOLATION', '资产绑定需要现有镜头节点的稳定镜头 ID');
            if (!binding && typeof value !== 'string') continue;
            if (key === 'text' && !['text', 'storyboardShot'].includes(node.type)) throw modelError('AGENT_SCOPE_VIOLATION', '此节点没有可编辑正文');
            if (!['label', 'text', 'prompt'].includes(key) && !node.data?.shotId) throw modelError('AGENT_SCOPE_VIOLATION', '镜头字段只能用于镜头节点');
            const targets = node.data?.shotId && key !== 'label'
                ? output.nodes.filter(item => !item.data?.agentManaged && item.data?.shotId === node.data.shotId && (binding ? ['storyboardShot', 'videoGeneration', 'imageGeneration'] : ['storyboardShot', 'videoGeneration']).includes(item.type)) : [node];
            const targetKey = key === 'text' && node.type === 'storyboardShot' ? 'script' : key;
            for (const target of targets) {
                if (target.data?.locked) throw modelError('TARGET_LOCKED', '请先解锁镜头再应用修改');
                const changes = requested.get(target.id) || {};
                if (changes[targetKey] !== undefined && JSON.stringify(changes[targetKey]) !== JSON.stringify(value)) throw modelError('AGENT_TOOL_INPUT_INVALID', '同一镜头的脚本与视频节点包含冲突修改');
                changes[targetKey] = value;
                requested.set(target.id, changes);
            }
        }
    }
    for (const [nodeId, changes] of requested) {
        const node = output.nodes.find(item => item.id === nodeId)!;
        Object.assign(node.data, changes);
        if ('assetIds' in changes || 'characterLooks' in changes) {
            const issues = shotAssetIssues({assets}, {
                assetIds: node.data.assetIds || [],
                characterLooks: node.data.characterLooks
            });
            if (issues.length) throw modelError('REFERENCE_INVALID', issues[0]!);
            node.data.needsUpdate = true;
        }
        if ('script' in changes && node.type === 'storyboardShot') node.data.text = changes.script;
        if ('prompt' in changes && node.data.shotId) {
            node.data.videoPrompt = changes.prompt;
            node.data.promptSyncStatus = 'synced';
        }
        if (node.data.shotId) {
            const children = output.nodes.filter(item => item.data?.continuityFrom === node.data.shotId);
            const before = document.nodes.find(item => item.id === nodeId)!;
            if ('endState' in changes && changes.endState !== before.data.endState && children.length) {
                if (scopeShotId) throw modelError('AGENT_SCOPE_VIOLATION', '结束状态会影响后续镜头，请使用当前画布范围重新生成提案，或保留结束状态');
                for (const child of children) {
                    if (child.data.locked) throw modelError('TARGET_LOCKED', '承接镜头已锁定，不能同步修改结束状态');
                    child.data.startState = changes.endState;
                    child.data.continuityNotes = '必须从上一镜头结束状态直接开始：' + changes.endState;
                }
            }
        }
    }
    const changes: AgentProposalChange[] = [];
    for (const node of output.nodes) {
        const before = document.nodes.find(item => item.id === node.id)!;
        for (const key of Object.keys(fieldNames)) if (JSON.stringify(before.data?.[key] ?? '') !== JSON.stringify(node.data?.[key] ?? '')) {
            changes.push({
                targetId: node.id, title: node.data.label || node.id, field: fieldNames[key]!,
                before: typeof before.data?.[key] === 'object' ? JSON.stringify(before.data[key]) : String(before.data?.[key] ?? ''),
                after: typeof node.data?.[key] === 'object' ? JSON.stringify(node.data[key]) : String(node.data?.[key] ?? '')
            });
        }
        if (changes.some(change => change.targetId === node.id) && node.type === 'videoGeneration') {
            node.data.effectiveVideoPrompt = effectiveShotPrompt({
                ...node.data,
                storyBible: document.meta?.storyboard?.storyBible || node.data.storyBible
            });
            node.data.needsUpdate = true;
        }
    }
    if (!changes.length) throw modelError('AGENT_PROPOSAL_EMPTY', '没有检测到内容变化，请直接回复用户');
    return {document: output, changes};
}
