import {createHash, randomUUID} from 'node:crypto';
import {agentNodeId, type AgentState, type AgentReference, type AgentTask, type AgentShot} from '@h3-video/shared/agentProject';
import {reviewNeedsChanges} from '@h3-video/shared/assetWorkflow';
import {agentMediaPrompt} from '@h3-video/shared/agentMediaPrompt';
import {generatedDurationCanCover} from '@h3-video/shared/durationPlanning';
import {modelError} from '../models/modelStore';
import type {MediaJobInput} from '../models/modelMedia';

/** Only the asset and task facts needed for input preparation, with no worker or persistence authority. */
export type CanvasAssetState = Pick<AgentState, 'projectId' | 'canvasId' | 'artifacts' | 'references' | 'tasks' | 'selections' | 'settings'>;
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

export function selectedTask(state: CanvasAssetState, kind: AgentTask['kind'], targetId: string) {
    const tasks = state.tasks.filter(task => task.kind === kind && task.targetId === targetId && task.status === 'succeeded' && task.url);
    return tasks.find(task => task.id === state.selections[`${kind}:${targetId}`]) || tasks.at(-1);
}

export function assetReference(state: CanvasAssetState, assetId: string): AgentReference | undefined {
    const asset = state.artifacts.assets.find(a => a.id === assetId)!;
    if (asset.adoptedReferenceId) {
        const reference = state.references.find(r => r.id === asset.adoptedReferenceId);
        return reference ? {...reference, assetId} : undefined;
    }
    const task = selectedTask(state, 'asset', assetId);
    return task?.url ? {
        id: 'generated:' + task.id,
        name: asset.title,
        kind: 'image',
        url: task.url,
        assetId,
        jobId: task.jobId
    } : undefined;
}

export function taskInput(state: CanvasAssetState, kind: AgentTask['kind'], targetId: string, previousDuration?: number) {
    const asset = kind === 'asset' ? state.artifacts.assets.find(a => a.id === targetId) : undefined;
    const shot = kind !== 'asset' ? state.artifacts.shots.find(s => s.id === targetId) : undefined;
    if (!asset && !shot) throw modelError('TARGET_NOT_FOUND', '目标已不存在');
    let references: AgentReference[] = [];
    if (state.settings.useImages) {
        if (asset) {
            references = [...asset.referenceIds, ...(asset.adoptedReferenceId ? [asset.adoptedReferenceId] : [])].map(id => state.references.find(r => r.id === id)!);
            if (asset.parentId) {
                const parent = assetReference(state, asset.parentId);
                if (!parent) throw modelError('DEPENDENCY_MISSING', '上游资产尚未完成');
                references.push(parent);
            }
        } else if (kind === 'image') {
            references = shot!.referenceIds.map(id => state.references.find(r => r.id === id)!);
            for (const id of shot!.assetIds) {
                const ref = assetReference(state, id);
                if (!ref) throw modelError('DEPENDENCY_MISSING', '镜头引用的资产尚未完成');
                references.push(ref);
            }
        } else {
            const first = selectedTask(state, 'image', targetId);
            if (!first?.url) throw modelError('DEPENDENCY_MISSING', '请先完成该镜头的分镜图');
            references = [{
                id: 'generated:' + first.id,
                kind: 'image',
                name: shot!.title + ' · 分镜图',
                url: first.url,
                jobId: first.jobId
            }];
        }
    }
    const referenceUses = references;
    references = [...new Map(references.map(r => [r.url, r])).values()];
    const prompt = agentMediaPrompt(state, kind, targetId);
    const modelId = (asset ? asset.modelId : kind === 'video' ? shot?.videoModelId : shot?.imageModelId) || state.settings[kind === 'video' ? 'video' : 'image'];
    const input: MediaJobInput = {
        clientRequestId: randomUUID(),
        projectId: state.projectId,
        canvasId: state.canvasId,
        nodeId: agentNodeId(kind, targetId),
        taskType: kind === 'video' ? 'video' : 'image',
        prompt,
        params: kind === 'video' ? {
            ratio: shot!.videoRatio || state.settings.ratio,
            duration: previousDuration ?? shot!.duration,
            fps: state.artifacts.output.fps,
            resolution: shot!.videoResolution || state.settings.videoResolution
        } : {
            ratio: asset?.imageRatio || shot?.imageRatio || state.settings.imageRatio,
            count: 1, ...((asset?.imageResolution || shot?.imageResolution || state.settings.imageResolution) !== 'model-default' ? {resolution: asset?.imageResolution || shot?.imageResolution || state.settings.imageResolution} : {}),
            background: 'auto'
        },
        freezeReferences: true,
        ...(kind === 'video' && references[0] ? {
            firstFrameFraming: {
                ...shot!.framing,
                fitMode: shot!.framing?.fitMode || state.settings.videoFit || 'cover'
            }
        } : {}),
        ...(kind === 'video' ? {firstFrame: references[0]} : {images: references})
    };
    const signature = hash({
        kind,
        targetId,
        prompt,
        references: references.map(r => r.url),
        params: input.params,
        framing: input.firstFrameFraming,
        model: modelId
    });
    return {
        input,
        modelId,
        references,
        referenceUses,
        signature,
        locked: !!(asset?.locked || shot?.locked),
        adopted: asset?.adoptedReferenceId
    };
}

export function taskMatches(state: CanvasAssetState, task: AgentTask, signature: string) {
    if (task.signature === signature) return true;
    const shot = state.artifacts.shots.find(item => item.id === task.targetId);
    const oldDuration = Number(task.params.targetDuration || task.params.duration);
    if (!Number.isFinite(oldDuration) || oldDuration <= 0) return false;
    return task.kind === 'video' && !!shot && generatedDurationCanCover(shot.duration, Number(task.params.duration)) &&
        task.signature === taskInput(state, 'video', task.targetId, oldDuration).signature;
}

export function taskCurrent(state: CanvasAssetState, kind: AgentTask['kind'], targetId: string): boolean {
    const item = kind === 'asset' ? state.artifacts.assets.find(a => a.id === targetId) : state.artifacts.shots.find(s => s.id === targetId);
    if (!item) return false;
    const selected = selectedTask(state, kind, targetId);
    const review = kind === 'image' ? (item as AgentShot).imageReview : item.review;
    const version = kind === 'asset' && 'adoptedReferenceId' in item && item.adoptedReferenceId ? 'adopted:' + item.adoptedReferenceId : selected?.id;
    if (reviewNeedsChanges(review, version)) return false;
    if (kind === 'asset' && assetReference(state, targetId) && state.artifacts.assets.find(a => a.id === targetId)?.adoptedReferenceId) return true;
    const task = selected;
    if (!task?.url) return false;
    if (item.locked) return true;
    if (state.settings.useImages) {
        if (kind === 'asset') {
            const parent = state.artifacts.assets.find(a => a.id === targetId)?.parentId;
            if (parent && !taskCurrent(state, 'asset', parent)) return false;
        } else if (kind === 'image') {
            if (state.artifacts.shots.find(s => s.id === targetId)!.assetIds.some(id => !taskCurrent(state, 'asset', id))) return false;
        } else if (!taskCurrent(state, 'image', targetId)) return false;
    }
    try {
        return taskMatches(state, task, taskInput(state, kind, targetId).signature);
    } catch {
        return false;
    }
}
