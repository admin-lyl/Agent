import {agentNodeId, agentSourceReferences, type AgentState, type AgentTask} from '@h3-video/shared/agentProject';
import {durationAssessment} from '@h3-video/shared/durationPlanning';
import {agentLayoutVersion, planAgentLayout} from '@h3-video/shared/agentLayout';
import {targetDimensions} from '@h3-video/shared/resolutionProfiles';
import {selectedTask} from '../canvas/taskInputs';

export {selectedTask} from '../canvas/taskInputs';

export type AgentCanvas = {
    nodes: any[];
    edges: any[];
    viewport: { x: number; y: number; zoom: number };
    meta?: Record<string, any>;
    [key: string]: any
};

/** A projection of the project: task outputs and identities are never accepted from browser saves. */
export function agentCanvas(state: AgentState, old: AgentCanvas, film?: {
    status: string;
    outputUrl?: string;
    error?: string
}, stale = new Set<string>()) {
    const nodes: any[] = [], edges: any[] = [];
    const previous = new Map(old.nodes.map(node => [node.id, node]));

    function node(id: string, type: string, x: number, y: number, data: Record<string, any>, parentNode?: string) {
        const before = previous.get(id);
        const sameParent = before?.parentNode === parentNode;
        const adaptiveMedia = !!data.agentKind && (type === 'image' || ['imageGeneration', 'videoGeneration', 'videoMerge'].includes(type));
        const previousStyle = adaptiveMedia && before?.style
            ? Object.fromEntries(Object.entries(before.style).filter(([key]) => key !== 'width' && key !== 'height'))
            : before?.style;
        nodes.push({
            id,
            type,
            position: sameParent && before?.position ? before.position : {x, y}, ...(parentNode ? {parentNode} : {}),
            ...(previousStyle && Object.keys(previousStyle).length ? {style: previousStyle} : {}),
            data: {
                ...data,
                ...(sameParent ? {
                    layoutMode: before?.data?.layoutMode,
                    layoutVersion: before?.data?.layoutVersion
                } : {}),
                layoutSize: before?.data?.layoutSize,
                layoutCollapsed: before?.data?.layoutCollapsed ?? data.layoutCollapsed ?? false,
                projectId: state.projectId,
                canvasId: state.canvasId,
                agentManaged: true
            }
        });
    }

    function edge(source: string, target: string, sourceHandle: string, targetHandle: string, kind: string) {
        const id = `agent-edge:${source}:${target}:${sourceHandle}:${targetHandle}`;
        if (!edges.some(edge => edge.id === id)) edges.push({
            id,
            source,
            target,
            sourceHandle,
            targetHandle,
            data: {kind, agentManaged: true}
        });
    }

    const common = {
        characters: state.artifacts.characters,
        setting: state.artifacts.setting,
        visualRules: state.artifacts.style,
        premise: state.artifacts.script
    };
    const inputGroup = agentNodeId('section', 'inputs'), assetGroup = agentNodeId('section', 'assets'),
        filmGroup = agentNodeId('section', 'film');
    node(inputGroup, 'canvasGroup', -800, 0, {label: '01 输入资料', agentSection: 'inputs'});
    node(assetGroup, 'canvasGroup', -200, 0, {label: '02 可复用资产', agentSection: 'assets'});
    node(agentNodeId('brief', 'root'), 'text', 40, 76, {
        agentKind: 'brief',
        label: state.artifacts.title || '创作需求',
        text: state.artifacts.script || state.messages.find(m => m.role === 'user')?.text || '',
        status: 'done'
    }, inputGroup);
    const sources = agentSourceReferences(state);
    sources.forEach((ref, index) => {
        if (ref.sourceCanvasId === state.canvasId && ref.sourceNodeId && previous.has(ref.sourceNodeId)) return;
        node(agentNodeId('ref', ref.id), ref.kind, -720, 310 + index * 290,
            {
                agentKind: 'reference',
                targetId: ref.id,
                label: ref.name,
                url: ref.url,
                text: ref.text,
                status: 'done',
                readStatus: ref.kind === 'text' ? '正文已读取' : ref.observed ? '图片已理解' : '图片已保存为参考'
            }, inputGroup);
    });
    const refNode = (id: string) => {
        const ref = state.references.find(ref => ref.id === id);
        if (ref?.sourceCanvasId === state.canvasId && ref.sourceNodeId && previous.has(ref.sourceNodeId)) return ref.sourceNodeId;
        const task = ref?.jobId && state.tasks.find(task => task.jobId === ref.jobId);
        const targetExists = task && (task.kind === 'asset' ? state.artifacts.assets : state.artifacts.shots).some(item => item.id === task.targetId);
        return task && targetExists ? agentNodeId(task.kind, task.targetId) : agentNodeId('ref', id);
    };

    function taskData(kind: AgentTask['kind'], targetId: string) {
        const task = state.tasks.filter(task => task.kind === kind && task.targetId === targetId).at(-1);
        const adopted = selectedTask(state, kind, targetId);
        return {
            needsUpdate: stale.has(kind + ':' + targetId),
            taskStatus: task?.status || 'waiting',
            status: task?.status === 'succeeded' ? 'done' : task?.status === 'failed' || task?.status === 'submission_unknown' ? 'failed' : task && !['cancelled', 'detached'].includes(task.status) ? 'running' : 'idle',
            url: adopted?.url,
            modelId: task?.modelId,
            model: task?.modelId,
            modelName: task?.modelName,
            params: task?.params,
            mediaMetadata: adopted?.metadata,
            firstFrameInfo: adopted?.firstFrameInfo,
            videoFit: state.settings.videoFit || 'cover',
            deliveryOutput: state.artifacts.output,
            jobId: task?.jobId,
            message: task?.error,
            agentKind: kind,
            targetId,
            selectedTaskId: adopted?.id,
            versions: state.tasks.filter(t => t.kind === kind && t.targetId === targetId && t.url && t.status === 'succeeded').map(t => ({
                id: t.id,
                url: t.url,
                createdAt: t.createdAt
            }))
        };
    }

    state.artifacts.assets.forEach((asset, index) => {
        const adopted = state.references.find(ref => ref.id === asset.adoptedReferenceId);
        const id = agentNodeId('asset', asset.id);
        node(id, 'imageGeneration', -320, index * 450, {
            ...taskData('asset', asset.id),
            label: asset.title,
            prompt: asset.prompt,
            modelId: asset.modelId || state.settings.image,
            assetKind: asset.kind,
            parentId: asset.parentId,
            locked: asset.locked,
            storyPhase: asset.storyPhase,
            viewAngle: asset.viewAngle,
            review: asset.review, ...(adopted ? {url: adopted.url, status: 'done', taskStatus: 'adopted'} : {})
        }, assetGroup);
        for (const refId of [...(state.settings.useImages ? asset.referenceIds : []), ...(asset.adoptedReferenceId ? [asset.adoptedReferenceId] : [])]) edge(refNode(refId), id, 'image', 'reference', 'imageInput');
        if (state.settings.useImages && asset.parentId) edge(agentNodeId('asset', asset.parentId), id, 'image', 'reference', 'imageInput');
    });
    const scenes = [...new Set(state.artifacts.shots.map(shot => shot.scene || '镜头'))];
    let sceneY = 0;
    for (const scene of scenes) {
        const shots = state.artifacts.shots.filter(shot => (shot.scene || '镜头') === scene);
        const groupId = agentNodeId('group', scene);
        node(groupId, 'canvasGroup', 100, sceneY, {
            label: `03 镜头制作 · ${scene}`,
            scene,
            agentSection: 'shots',
            layoutCollapsed: scenes.length > 3 && scenes.indexOf(scene) > 1,
            width: 1190,
            height: Math.max(560, shots.length * 500 + 90)
        });
        shots.forEach((shot, index) => {
            const shotNumber = state.artifacts.shots.indexOf(shot) + 1;
            const scriptId = agentNodeId('shot', shot.id), imageId = agentNodeId('image', shot.id),
                videoId = agentNodeId('video', shot.id);
            node(scriptId, 'storyboardShot', 30, 60 + index * 500, {
                agentKind: 'shot',
                targetId: shot.id,
                shotId: shot.id,
                shotNumber,
                label: shot.title,
                text: shot.script,
                script: shot.script,
                prompt: shot.prompt,
                camera: shot.camera,
                duration: shot.duration,
                targetDuration: shot.duration,
                videoFit: shot.framing?.fitMode || state.settings.videoFit || 'cover',
                cropX: shot.framing?.cropX,
                cropY: shot.framing?.cropY,
                narration: shot.narration,
                subtitle: shot.subtitle,
                locked: shot.locked,
                status: 'done',
                storyBible: common,
                characterLooks: shot.characterLooks,
                review: shot.review
            }, groupId);
            node(imageId, 'imageGeneration', 410, 60 + index * 500, {
                ...taskData('image', shot.id),
                label: `${shot.title} · 分镜图`,
                prompt: shot.imagePrompt ?? shot.prompt,
                modelId: shot.imageModelId || state.settings.image,
                shotId: shot.id,
                shotNumber,
                targetDuration: shot.duration,
                review: shot.imageReview
            }, groupId);
            const video = selectedTask(state, 'video', shot.id);
            node(videoId, 'videoGeneration', 790, 60 + index * 500, {
                ...taskData('video', shot.id),
                label: `${shot.title} · 视频`,
                prompt: shot.videoPrompt ?? shot.prompt,
                modelId: shot.videoModelId || state.settings.video,
                shotId: shot.id,
                shotNumber,
                script: shot.script,
                videoPrompt: shot.videoPrompt ?? shot.prompt,
                narration: shot.narration,
                subtitle: shot.subtitle,
                targetDuration: shot.duration,
                duration: video?.params.duration || shot.duration,
                storyBible: common,
                videoFit: shot.framing?.fitMode || state.settings.videoFit || 'cover',
                cropX: shot.framing?.cropX,
                cropY: shot.framing?.cropY,
                review: shot.review,
                selectedVideoVersionId: video?.id,
                videoVersions: state.tasks.filter(t => t.kind === 'video' && t.targetId === shot.id && t.url && t.status === 'succeeded').map(t => ({
                    id: t.id,
                    url: t.url,
                    createdAt: t.createdAt,
                    elapsedMs: t.elapsedMs,
                    finishedAt: t.finishedAt,
                    prompt: t.prompt,
                    model: t.modelId,
                    params: t.params,
                    metadata: t.metadata,
                    firstFrameInfo: t.firstFrameInfo,
                    source: 'single'
                }))
            }, groupId);
            edge(scriptId, imageId, 'text', 'prompt', 'textInput');
            if (state.settings.useImages) {
                for (const assetId of shot.assetIds) edge(agentNodeId('asset', assetId), imageId, 'image', 'reference', 'imageInput');
                for (const refId of shot.referenceIds) edge(refNode(refId), imageId, 'image', 'reference', 'imageInput');
                edge(imageId, videoId, 'image', 'image', 'imageInput');
            }
            edge(scriptId, videoId, 'text', 'prompt', 'textInput');
            edge(videoId, agentNodeId('film', 'root'), 'video', 'video', 'filmInput');
        });
        sceneY += shots.length * 500 + 200;
    }
    node(filmGroup, 'canvasGroup', 1450, 0, {label: '04 成片', agentSection: 'film'});
    node(agentNodeId('film', 'root'), 'videoMerge', 40, 76, {
        agentKind: 'film',
        label: state.filmDraft === false ? '确认版成片' : '草稿成片',
        filmDraft: state.filmDraft !== false,
        needsUpdate: stale.has('film:root'),
        status: film?.status === 'done' ? 'done' : 'idle',
        url: film?.outputUrl,
        message: film?.error,
        totalShots: state.artifacts.shots.length,
        shotOrder: state.artifacts.shots.map(shot => shot.id),
        agentOutput: {...state.artifacts.output, ...targetDimensions(state.settings.videoResolution, state.settings.ratio)},
        timelineTargetDuration: state.settings.targetDuration || state.artifacts.shots.reduce((sum, shot) => sum + shot.duration, 0),
        timelineDurationMode: state.settings.durationMode || 'approximate',
        timelineDurationMin: state.settings.durationMin || 0,
        timelineDurationMax: state.settings.durationMax || 0,
        timelineDurationAssessment: durationAssessment(state.artifacts.shots.reduce((sum, shot) => sum + shot.duration, 0), state.settings)
    }, filmGroup);
    const managed = new Set(nodes.map(node => node.id));
    const unmanagedNodes = old.nodes.filter(node => !node.data?.agentManaged && !node.id.startsWith('agent:'));
    const valid = new Set([...managed, ...unmanagedNodes.map(node => node.id)]);
    const extraEdges = old.edges.filter(edge => !edge.data?.agentManaged && !edge.id?.startsWith('agent-edge:') && !managed.has(edge.target) && valid.has(edge.source) && valid.has(edge.target));
    const layout = planAgentLayout([...nodes, ...unmanagedNodes]);
    for (const node of nodes) {
        const planned = layout.get(node.id);
        if (planned) {
            node.position = planned.position;
            if (planned.width) {
                node.data.width = planned.width;
                node.data.height = planned.height;
                node.style = {...node.style, width: planned.width + 'px', height: planned.height + 'px'};
            }
        }
        node.data.layoutVersion = agentLayoutVersion;
    }
    return {
        ...old,
        toonflowCanvas: true,
        version: 2,
        nodes: [...nodes, ...unmanagedNodes],
        edges: [...edges.filter(e => valid.has(e.source) && valid.has(e.target)), ...extraEdges],
        meta: {...old.meta, agentProject: true, agentRevision: state.revision, agentUpdatedAt: state.updatedAt},
        viewport: old.viewport || {x: 0, y: 0, zoom: 0.7}
    };
}
