import {canvasInputs} from '@h3-video/shared/canvasInputs';
import {nodeAssetBinding, type CanvasAssetSnapshot} from '@h3-video/shared/canvasAssets';
import {modelError, type ModelStore} from '../models/modelStore';
import type {MediaJobInput} from '../models/modelMedia';
import {canvasFingerprint} from './canvasStore';
import {canvasAssetSnapshot, type CanvasGraph} from './assetBindings';
import type {CanvasAssetState} from './taskInputs';

type Options = {
    assets: {readCanvasAssets: (projectId: string, canvasId: string) => CanvasAssetState | undefined};
    jobs: Pick<ModelStore, 'findJob' | 'canvasJobIds'>;
    readCanvas: (projectId: string, canvasId: string) => CanvasGraph;
};
export type CanvasGenerationInputs = ReturnType<typeof createCanvasGenerationInputs>;

/** Shared by media preview/submission, production preflight and Agent projection. Never dispatches or persists. */
export function createCanvasGenerationInputs(options: Options) {
    function ordinaryOutputSnapshot(projectId: string, canvasId: string, node: CanvasGraph['nodes'][number]): CanvasAssetSnapshot | undefined {
        const data = node.data;
        const version = node.type === 'videoGeneration' ? data.videoVersions?.find((item: any) => item.id === data.selectedVideoVersionId || item.url === data.url) : undefined;
        const id = node.type === 'image' ? data.sourceImageJobId : node.type === 'videoGeneration' ? (version?.jobId || version?.id) : undefined;
        if (id) {
            const job = options.jobs.findJob(String(id)) as any;
            if (job?.projectId === projectId && job.canvasId === canvasId && job.assets?.some((asset: any) => asset.url === data.url)) return job.inputSnapshot?.assetBindingSnapshot;
        }
        if (node.type === 'imageGeneration') {
            const selected = data.selectedImageAssetId;
            const ids = options.jobs.canvasJobIds(projectId, canvasId, node.id);
            for (const id of ids) {
                const job = options.jobs.findJob(id);
                if (job?.assets?.some((asset: any) => asset.url === data.url && (!selected || asset.assetId === selected))) return job.inputSnapshot?.assetBindingSnapshot;
            }
        }
    }

    function currentStoryboard(projectId: string, canvasId: string, document: CanvasGraph, nodeId: string, snapshot: CanvasAssetSnapshot, firstFrameUrl?: string) {
        const node = document.nodes.find(item => item.id === nodeId)!;
        const images = canvasInputs(document.nodes, document.edges, nodeId).filter(ref => ref.kind === 'image');
        const first = images[0];
        const source = document.nodes.find(item => item.id === first?.sourceId);
        const adopted = source && ordinaryOutputSnapshot(projectId, canvasId, source);
        if (!first?.url || first.url !== firstFrameUrl || !source || !adopted || adopted.signature !== snapshot.signature)
            throw modelError('STORYBOARD_REQUIRED', '请先生成并采用本镜当前资产的分镜图，再连接为视频首帧；人物和视图先参与分镜图合成', 409);
        if (first.fixed && node.data.referenceImageSourceUrl !== source.data.url) throw modelError('STORYBOARD_CHANGED', '固定首帧对应的分镜图已变化，请重新固定或使用当前分镜图', 409);
        snapshot.storyboard = {
            nodeId: source.id,
            url: first.url,
            versionId: String(source.data.selectedImageAssetId || source.data.sourceImageAssetId || source.data.url)
        };
        const tail = images[1];
        if (tail) {
            const tailSource = document.nodes.find(item => item.id === tail.sourceId);
            const tailAdopted = tailSource && ordinaryOutputSnapshot(projectId, canvasId, tailSource);
            if (!tail.url || !tailSource || !tailAdopted || tailAdopted.signature !== snapshot.signature)
                throw modelError('TAIL_FRAME_CHANGED', '视频尾帧不是本镜当前资产生成并采用的分镜图，请更新尾帧后再制作', 409);
            snapshot.tailFrame = {
                nodeId: tailSource.id,
                url: tail.url,
                versionId: String(tailSource.data.selectedImageAssetId || tailSource.data.sourceImageAssetId || tailSource.data.url)
            };
            snapshot.signature = canvasFingerprint({assets: snapshot.signature, tailFrame: snapshot.tailFrame});
        }
        return snapshot.signature;
    }

    function resolveCanvasMedia(input: MediaJobInput, document: CanvasGraph): MediaJobInput {
        const node = document.nodes.find(item => item.id === input.nodeId);
        if (!node || node.data?.agentManaged) return input;
        const binding = nodeAssetBinding(document.nodes, node.id);
        if (!binding.assetIds.length && !binding.characterLooks?.length) return input;
        const state = options.assets.readCanvasAssets(input.projectId, input.canvasId);
        if (!state) throw modelError('REFERENCE_INVALID', '请先在创作助手中建立本画布的资产');
        const prepared = canvasAssetSnapshot(state, document, node.id);
        if (prepared.issues.length) throw modelError('REFERENCE_NOT_READY', prepared.issues.join('；'), 409);
        const snapshot = prepared.snapshot;
        const referenceRoles = input.taskType === 'image' ? [...(input.images || []), ...snapshot.references.map(ref => ({
            url: ref.url,
            name: ref.name
        }))]
            .filter((ref, index, all) => all.findIndex(item => item.url === ref.url) === index)
            .map((ref, index) => `第${index + 1}张参考图「${ref.name || '画布图片'}」：${snapshot.references.find(item => item.url === ref.url)?.role || '画布构图参考'}。`) : [];
        const prompt = [input.prompt, ...prepared.prompt, ...(referenceRoles.length ? ['参考图按以下顺序输入；请按各自用途保持人物身份、服装与视角一致，避免照搬设定图版式：', ...referenceRoles] : [])].filter(Boolean).join('\n');
        if (prompt.length > 12000) throw modelError('PROMPT_REQUIRED', '组合资产设定后的提示词超过 12000 字符');
        if (input.taskType === 'image') {
            const images = [...new Map([...(input.images || []), ...snapshot.references.map(ref => ({
                url: ref.url,
                name: ref.name
            }))].map(ref => [ref.url, ref])).values()];
            return {...input, prompt, images, assetBindingSnapshot: snapshot, freezeReferences: true};
        }
        currentStoryboard(input.projectId, input.canvasId, document, node.id, snapshot, input.firstFrame?.url);
        return {...input, prompt, assetBindingSnapshot: snapshot, freezeReferences: true};
    }

    function validateCanvasVideo(projectId: string, canvasId: string, nodeId: string, firstFrameUrl?: string) {
        const document = options.readCanvas(projectId, canvasId), node = document.nodes.find(item => item.id === nodeId);
        if (!node || node.data?.agentManaged) return;
        const binding = nodeAssetBinding(document.nodes, nodeId);
        if (!binding.assetIds.length && !binding.characterLooks?.length) return;
        const state = options.assets.readCanvasAssets(projectId, canvasId);
        if (!state) throw modelError('REFERENCE_INVALID', '本画布没有可用的资产工程');
        const prepared = canvasAssetSnapshot(state, document, nodeId);
        if (prepared.issues.length) throw modelError('REFERENCE_NOT_READY', prepared.issues.join('；'), 409);
        return currentStoryboard(projectId, canvasId, document, nodeId, prepared.snapshot, firstFrameUrl);
    }

    function refreshOrdinaryAssets<T extends CanvasGraph>(state: CanvasAssetState, document: T) {
        let staleVideo = false;
        for (const node of document.nodes) {
            if (node.data?.agentManaged || !['imageGeneration', 'videoGeneration'].includes(node.type)) continue;
            const binding = nodeAssetBinding(document.nodes, node.id);
            if (!binding.assetIds.length && !binding.characterLooks?.length) {
                if (node.data.assetNeedsUpdate) {
                    node.data.assetNeedsUpdate = false;
                    node.data.assetBindingIssues = [];
                    node.data.needsUpdate = false;
                }
                continue;
            }
            const prepared = canvasAssetSnapshot(state, document, node.id),
                adopted = ordinaryOutputSnapshot(state.projectId, state.canvasId, node);
            const issues = [...prepared.issues];
            let currentSignature = prepared.snapshot.signature;
            if (node.type === 'videoGeneration' && adopted) {
                try {
                    currentSignature = currentStoryboard(state.projectId, state.canvasId, document, node.id, prepared.snapshot, canvasInputs(document.nodes, document.edges, node.id).find(ref => ref.kind === 'image')?.url);
                } catch (error) {
                    issues.push((error as Error).message);
                }
            }
            if (!adopted || adopted.signature !== currentSignature) issues.push(node.type === 'imageGeneration' ? '本镜资产已变化或尚未生成当前分镜图' : '本镜资产已变化或尚未生成当前视频');
            if (node.type === 'videoGeneration' && adopted) {
                const first = canvasInputs(document.nodes, document.edges, node.id).find(ref => ref.kind === 'image');
                if (!first || adopted.storyboard?.url !== first.url) issues.push('已采用分镜图或视频首帧已变化');
            }
            const stale = issues.length > 0;
            if (stale || node.data.assetNeedsUpdate) node.data.needsUpdate = stale;
            node.data.assetNeedsUpdate = stale;
            node.data.assetBindingIssues = issues;
            node.data.assetBindingSignature = adopted?.signature;
            if (node.type === 'videoGeneration' && stale) staleVideo = true;
        }
        for (const merge of document.nodes.filter(node => !node.data?.agentManaged && node.type === 'videoMerge')) {
            const dependent = staleVideo && (!Array.isArray(merge.data.shotOrder) || document.nodes.some(node => node.type === 'videoGeneration' && node.data.assetNeedsUpdate && merge.data.shotOrder.includes(node.data.shotId)));
            if (dependent || merge.data.assetNeedsUpdate) merge.data.needsUpdate = dependent;
            if (dependent || merge.data.assetNeedsUpdate !== undefined) merge.data.assetNeedsUpdate = dependent;
        }
        return document;
    }

    return {resolveCanvasMedia, validateCanvasVideo, refreshOrdinaryAssets};
}
