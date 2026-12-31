import {fixtureCanvasCommand} from './fixtures/canvasCommand';
import {afterEach, beforeEach, expect, test} from 'bun:test';
import {dirname, join, resolve} from 'node:path';
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {attachmentFixture} from './fixtures/creationAttachments';
import {fixturePng} from './fixtures/imageCreation';
import type {AgentState} from '@h3-video/shared/agentProject';
import {previewCanvasPatches} from '../src/modules/agent/runtime/canvasContext';

let directory: string, fixture: Awaited<ReturnType<typeof attachmentFixture>>;
beforeEach(async () => {
    directory = mkdtempSync(join(tmpdir(), 'h3-canvas-assets-'));
    fixture = await attachmentFixture(directory);
    fixture.store.saveDefaults({text: 'vision', image: 'gpt-image', video: 'cloud-video'});
});
afterEach(async () => {
    await fixture.close();
    if (dirname(directory) !== resolve(tmpdir())) throw Error('Invalid test directory');
    rmSync(directory, {recursive: true, force: true, maxRetries: 5, retryDelay: 100});
});

async function api(path: string, body?: unknown, method = body ? 'POST' : 'GET') {body=await fixtureCanvasCommand(fixture.runtime.url,path,body,method);
    const response = await fetch(fixture.runtime.url + path, {
        method,
        headers: {'Content-Type': 'application/json'},
        body: body ? JSON.stringify(body) : undefined
    });
    const result = {status: response.status, ...await response.json()};
    return result;
}

async function setup() {
    const project = (await api('/api/canvas-projects', {
        requestId: crypto.randomUUID(),
        name: '普通镜头资产验证',
        directory
    })).data;
    const canvasId = project.firstCanvas.id, endpoint = '/api/projects/' + project.id + '/agent';
    const graph: any = {
        toonflowCanvas: true,
        version: 2,
        nodes: [
            {
                id: 'script-a',
                type: 'storyboardShot',
                position: {x: 20, y: 30},
                data: {label: '便装镜头', shotId: 'a', script: '人物进门', text: '人物进门', subtitle: '保留字幕'}
            },
            {
                id: 'video-a',
                type: 'videoGeneration',
                position: {x: 450, y: 30},
                data: {
                    label: '便装视频',
                    shotId: 'a',
                    prompt: '人物进门',
                    url: '/kept-a.mp4',
                    videoVersions: [{id: 'old-a', url: '/kept-a.mp4'}]
                }
            },
            {
                id: 'script-b',
                type: 'storyboardShot',
                position: {x: 20, y: 560},
                data: {label: '制服镜头', shotId: 'b', script: '人物工作', text: '人物工作'}
            },
            {
                id: 'video-b',
                type: 'videoGeneration',
                position: {x: 450, y: 560},
                data: {
                    label: '制服视频',
                    shotId: 'b',
                    prompt: '人物工作',
                    url: '/kept-b.mp4',
                    videoVersions: [{id: 'old-b', url: '/kept-b.mp4'}]
                }
            },
            {
                id: 'merge',
                type: 'videoMerge',
                position: {x: 900, y: 0},
                data: {label: '旧成片', shotOrder: ['b', 'a'], url: '/kept-film.mp4'}
            },
        ],
        edges: [{id: 'text-a', source: 'script-a', target: 'video-a', sourceHandle: 'text', targetHandle: 'prompt'}],
        viewport: {x: 100, y: 200, zoom: .8},
        meta: {name: '手工画布'}
    };
    expect((await api('/api/canvases/' + canvasId, graph, 'PUT')).status).toBe(200);
    let state = (await api(endpoint + '/initialize', {canvasId})).data as AgentState;
    expect((await api('/api/canvases/' + canvasId)).data).toEqual(graph);
    const refs = [];
    for (let i = 0; i < 3; i++) {
        const name = 'asset-' + i + '.png';
        writeFileSync(join(project.directory, name), fixturePng(i));
        refs.push((await api(endpoint + '/references/files', {path: name})).data);
    }
    state = (await api(endpoint)).data;
    const assets: any[] = [
        {
            id: 'person',
            kind: 'character',
            title: '小林',
            prompt: '同一身份',
            referenceIds: [],
            adoptedReferenceId: refs[0].id,
            locked: false
        },
        {
            id: 'casual',
            kind: 'look',
            title: '便装',
            parentId: 'person',
            prompt: '便装',
            clothing: '蓝色外套',
            referenceIds: [],
            adoptedReferenceId: refs[0].id,
            locked: false
        },
        {
            id: 'uniform',
            kind: 'look',
            title: '制服',
            parentId: 'person',
            prompt: '工作制服',
            clothing: '黑色制服',
            referenceIds: [],
            adoptedReferenceId: refs[1].id,
            locked: false
        },
        {
            id: 'uniform-side',
            kind: 'view',
            title: '制服侧面',
            parentId: 'uniform',
            prompt: '侧面',
            viewAngle: 'side',
            referenceIds: [],
            adoptedReferenceId: refs[2].id,
            locked: false
        },
    ];
    const updated = await api(endpoint, {
        revision: state.revision,
        canvasId,
        artifacts: {...state.artifacts, assets}
    }, 'PUT');
    expect(updated.status).toBe(200);

    async function bind(nodeId: string, lookId: string, views: string[] = []) {
        const current = (await api(endpoint)).data;
        return api(endpoint + '/canvas-bindings', {
            revision: current.revision,
            canvasId,
            nodeId,
            binding: {
                assetIds: ['person', lookId, ...views],
                characterLooks: [{characterId: 'person', lookId, viewIds: views}]
            }
        });
    }

    const input = (nodeId: string, taskType = 'image') => ({
        clientRequestId: crypto.randomUUID(),
        projectId: project.id,
        canvasId,
        nodeId,
        taskType,
        modelId: taskType === 'image' ? 'gpt-image' : 'cloud-video',
        prompt: '人物动作',
        params: taskType === 'image' ? {ratio: '1:1', count: 1} : {ratio: '16:9', duration: 5, resolution: '480p'},
        useCanvasInputs: true
    });

    async function addImages() {
        const document = (await api('/api/canvases/' + canvasId)).data;
        for (const shotId of ['a', 'b']) {
            document.nodes.push({
                id: 'image-' + shotId,
                type: 'imageGeneration',
                position: {x: 20, y: 1050},
                data: {label: '分镜图 ' + shotId, shotId, prompt: '人物动作'}
            });
            document.edges.push({
                id: 'frame-' + shotId,
                source: 'image-' + shotId,
                target: 'video-' + shotId,
                sourceHandle: 'image',
                targetHandle: 'image'
            });
        }
        expect((await api('/api/canvases/' + canvasId, document, 'PUT')).status).toBe(200);
    }

    async function generateImage(nodeId: string) {
        const request = input(nodeId), preview = await api('/api/model/jobs/preview', request);
        expect(preview.status).toBe(200);
        const accepted = await api('/api/model/image-jobs', {...request, previewSignature: preview.data.signature});
        expect(accepted.status).toBe(202);
        let job = accepted.data;
        for (let i = 0; i < 100 && job.status !== 'succeeded'; i++) {
            await Bun.sleep(20);
            job = (await api('/api/model/jobs/' + job.jobId)).data;
        }
        expect(job.status).toBe('succeeded');
        const document = (await api('/api/canvases/' + canvasId)).data,
            node = document.nodes.find((node: any) => node.id === nodeId);
        Object.assign(node.data, {url: job.assets[0].url, selectedImageAssetId: job.assets[0].assetId, status: 'done'});
        expect((await api('/api/canvases/' + canvasId, document, 'PUT')).status).toBe(200);
        return {job, request, preview};
    }

    return {project, canvasId, endpoint, graph, assets, refs, bind, input, addImages, generateImage};
}

test('ordinary bindings preserve IDs, layout, old media, subtitles, edges and order; wrong views and removals are blocked', async () => {
    const f = await setup();
    expect((await f.bind('script-a', 'casual')).status).toBe(200);
    expect((await f.bind('script-b', 'uniform', ['uniform-side'])).status).toBe(200);
    const graph = (await api('/api/canvases/' + f.canvasId)).data;
    expect(graph.edges).toEqual(f.graph.edges);
    expect(graph.viewport).toEqual(f.graph.viewport);
    expect(graph.nodes.map((node: any) => [node.id, node.position])).toEqual(f.graph.nodes.map((node: any) => [node.id, node.position]));
    expect(graph.nodes.find((node: any) => node.id === 'video-a').data.videoVersions).toEqual(f.graph.nodes[1].data.videoVersions);
    expect(graph.nodes[0].data.subtitle).toBe('保留字幕');
    expect(graph.nodes[4].data.shotOrder).toEqual(['b', 'a']);
    expect(graph.nodes[1].data.characterLooks[0].lookId).toBe('casual');
    const bad = await f.bind('script-a', 'casual', ['uniform-side']);
    expect(bad.status).toBe(400);
    expect(bad.message).toContain('视图');
    const state = (await api(f.endpoint)).data;
    const removed = await api(f.endpoint + '/remove', {
        requestId: crypto.randomUUID(),
        revision: state.revision,
        canvasId: f.canvasId,
        targets: [{kind: 'asset', id: 'casual'}]
    });
    expect(removed.status).toBe(400);
    expect((await api(f.endpoint)).data.artifacts.assets.some((asset: any) => asset.id === 'casual')).toBe(true);
    expect((await api(f.endpoint)).data.artifacts.shots).toHaveLength(0);
});
test('canvas proposals validate shared bindings and preserve original media until application', async () => {
    const f = await setup();
    const patches = [{
        nodeId: 'script-b',
        changes: {
            assetIds: ['person', 'uniform', 'uniform-side'],
            characterLooks: [{characterId: 'person', lookId: 'uniform', viewIds: ['uniform-side']}]
        }
    }];
    const preview = previewCanvasPatches(f.graph, patches, undefined, f.assets);
    expect(f.graph.nodes[2].data.assetIds).toBeUndefined();
    expect(preview.document.nodes[3].data.url).toBe('/kept-b.mp4');
    expect(preview.document.edges).toEqual(f.graph.edges);
    expect(preview.changes.some(change => change.field === '人物造型绑定')).toBe(true);
    expect(() => previewCanvasPatches(f.graph, [{
        nodeId: 'script-b',
        changes: {
            assetIds: ['person', 'casual', 'uniform-side'],
            characterLooks: [{characterId: 'person', lookId: 'casual', viewIds: ['uniform-side']}]
        }
    }], undefined, f.assets)).toThrow('视图');
});
test('image preview deduplicates shared originals with all roles; actual files freeze and model limits fail before submission', async () => {
    const f = await setup();
    await f.bind('script-a', 'casual');
    await f.bind('script-b', 'uniform', ['uniform-side']);
    await f.addImages();
    let preview = await api('/api/model/jobs/preview', f.input('image-a'));
    expect(preview.status).toBe(200);
    expect(preview.data.references).toHaveLength(1);
    expect(preview.data.references[0].role).toContain('人物身份');
    expect(preview.data.references[0].role).toContain('服装造型');
    expect(preview.data.prompt).toContain('蓝色外套');
    const before = fixture.imageRequests.length;
    preview = await api('/api/model/jobs/preview', {...f.input('image-b'), modelId: 'checkpoint'});
    expect(preview.status).toBe(400);
    expect(preview.message).toContain('最多支持 1');
    expect(fixture.imageRequests).toHaveLength(before);
    const result = await f.generateImage('image-a');
    expect(fixture.imageRequests.at(-1).references).toHaveLength(1);
    expect(fixture.imageRequests.at(-1).references[0]).toBe(fixturePng(0).toString('base64'));
    expect(result.job.inputReferences.images[0].url).not.toBe(f.refs[0].url);
    expect(result.job.assetBindingSnapshot.assets).toHaveLength(2);
});
test('video only accepts its adopted storyboard; changed uniform only invalidates related image, video and film; preview and history remain safe', async () => {
    const f = await setup();
    await f.bind('script-a', 'casual');
    await f.bind('script-b', 'uniform');
    await f.addImages();
    const missing = await api('/api/model/jobs/preview', f.input('video-b', 'video'));
    expect(missing.status).toBe(400);
    expect(missing.message).toContain('暂无内容');
    const a = await f.generateImage('image-a'), b = await f.generateImage('image-b');
    const videoInput = f.input('video-b', 'video'), preview = await api('/api/model/jobs/preview', videoInput);
    expect(preview.status).toBe(200);
    expect(preview.data.references).toHaveLength(1);
    expect(preview.data.references[0].url).toBe(b.job.assets[0].url);
    expect(preview.data.videoReferenceNote).toContain('间接');
    const video = await api('/api/model/jobs', {...videoInput, previewSignature: preview.data.signature});
    expect(video.status).toBe(202);
    expect(fixture.videoRequests).toHaveLength(1);
    await api('/api/model/jobs/' + video.data.jobId + '/cancel', {});
    const pending = f.input('image-b'), stalePreview = await api('/api/model/jobs/preview', pending);
    expect(stalePreview.status).toBe(200);
    const state = (await api(f.endpoint)).data;
    const changed = await api(f.endpoint, {
        revision: state.revision,
        canvasId: f.canvasId,
        artifacts: {
            ...state.artifacts,
            assets: state.artifacts.assets.map((asset: any) => asset.id === 'uniform' ? {
                ...asset,
                clothing: '白色制服'
            } : asset)
        }
    }, 'PUT');
    expect(changed.status).toBe(200);
    const graph = (await api('/api/canvases/' + f.canvasId)).data;
    expect(graph.nodes.find((node: any) => node.id === 'image-a').data.assetNeedsUpdate).toBe(false);
    expect(graph.nodes.find((node: any) => node.id === 'image-b').data.assetNeedsUpdate).toBe(true);
    expect(graph.nodes.find((node: any) => node.id === 'video-b').data.assetNeedsUpdate).toBe(true);
    expect(graph.nodes.find((node: any) => node.id === 'merge').data.needsUpdate).toBe(true);
    expect(graph.nodes.find((node: any) => node.id === 'image-a').data.url).toBe(a.job.assets[0].url);
    const rejected = await api('/api/model/image-jobs', {...pending, previewSignature: stalePreview.data.signature});
    expect(rejected.status).toBe(409);
    expect(rejected.message).toContain('重新检查');
    const replay = await api('/api/model/image-jobs', {...b.request, previewSignature: b.preview.data.signature});
    expect(replay.status).toBe(202);
    expect(replay.data.jobId).toBe(b.job.jobId);
    expect(replay.data.assetBindingSnapshot.signature).toBe(b.job.assetBindingSnapshot.signature);
    const production = await api('/api/projects/' + f.project.id + '/production', {
        canvasId: f.canvasId,
        action: 'regenerate',
        shotId: 'b'
    });
    expect(production.status).toBe(409);
    expect(production.message).toContain('分镜图');
    expect(fixture.videoRequests).toHaveLength(1);
});
test('task continuation retains the frozen storyboard after a look changes', async () => {
    const f = await setup();
    await f.bind('script-b', 'uniform');
    await f.addImages();
    await f.generateImage('image-a');
    await f.generateImage('image-b');
    const request = f.input('video-b', 'video'), preview = await api('/api/model/jobs/preview', request);
    expect(preview.status).toBe(200);
    const original = await api('/api/model/jobs', {...request, previewSignature: preview.data.signature});
    expect(original.status).toBe(202);
    expect(fixture.videoRequests).toHaveLength(1);
    const source = fixture.store.findJob(original.data.jobId) as any;
    expect(source.inputSnapshot.assetBindingSnapshot.assets.some((asset: any) => asset.id === 'uniform')).toBe(true);
    fixture.store.updateJob(source.id, 'failed', {error: '模拟已停止的历史任务'});
    const state = (await api(f.endpoint)).data;
    expect((await api(f.endpoint, {
        revision: state.revision,
        canvasId: f.canvasId,
        artifacts: {
            ...state.artifacts,
            assets: state.artifacts.assets.map((asset: any) => asset.id === 'uniform' ? {
                ...asset,
                clothing: '白色制服'
            } : asset)
        }
    }, 'PUT')).status).toBe(200);
    const direct = await api('/api/model/jobs', {
        clientRequestId: crypto.randomUUID(),
        projectId: f.project.id,
        canvasId: f.canvasId,
        nodeId: 'video-b',
        taskType: 'video',
        modelId: 'cloud-video',
        prompt: '重新提交历史输入',
        params: {ratio: '16:9', duration: 5, resolution: '480p'},
        firstFrame: source.inputSnapshot.firstFrame
    });
    expect(direct.status).toBe(409);
    expect(direct.message).toContain('分镜图');
    const continued = await api('/api/generation-tasks/' + source.id + '/control', {action: 'continue'});
    expect(continued.status).toBe(202);
    const nextId = continued.data.nextTaskId;
    expect(nextId).toBeTruthy();
    const next = fixture.store.findJob(nextId) as any;
    expect(next.inputSnapshot.assetBindingSnapshot.signature).toBe(source.inputSnapshot.assetBindingSnapshot.signature);
    expect(next.inputSnapshot.firstFrame.url).toBe(source.inputSnapshot.firstFrame.url);
    expect(next.inputSnapshot.prompt).toBe(source.inputSnapshot.prompt);
    for (let i = 0; i < 100 && fixture.videoRequests.length < 2; i++) await Bun.sleep(20);
    expect(fixture.videoRequests).toHaveLength(2);
    await api('/api/model/jobs/' + nextId + '/cancel', {});
});

test('a bound video rejects a tail frame made for a different look before submitting', async () => {
    const f = await setup();
    await f.bind('script-a', 'casual');
    await f.bind('script-b', 'uniform');
    await f.addImages();
    const a = await f.generateImage('image-a');
    await f.generateImage('image-b');
    const graph = (await api('/api/canvases/' + f.canvasId)).data;
    graph.edges.push({
        id: 'wrong-tail',
        source: 'image-a',
        target: 'video-b',
        sourceHandle: 'image',
        targetHandle: 'image'
    });
    expect((await api('/api/canvases/' + f.canvasId, graph, 'PUT')).status).toBe(200);
    const preview = await api('/api/model/jobs/preview', f.input('video-b', 'video'));
    expect(preview.status).toBe(409);
    expect(preview.message).toContain('尾帧');
    expect(fixture.videoRequests).toHaveLength(0);
    expect(a.job.assets[0].url).toBeTruthy();
});

test('a bound video cannot reuse an outdated completed take in a new film', async () => {
    const f = await setup();
    await f.bind('script-b', 'uniform');
    await f.addImages();
    await f.generateImage('image-a');
    await f.generateImage('image-b');
    const graph = (await api('/api/canvases/' + f.canvasId)).data;
    const video = graph.nodes.find((node: any) => node.id === 'video-b');
    video.data.status = 'done';
    video.data.url = '/api/model/output?filename=old-b.mp4&subfolder=H3-Video&type=output';
    video.data.videoVersions = [{
        id: 'old-b',
        url: video.data.url,
        createdAt: Date.now(),
        params: {ratio: '16:9', duration: 5}
    }];
    expect((await api('/api/canvases/' + f.canvasId, graph, 'PUT')).status).toBe(200);
    const current = (await api(f.endpoint)).data;
    expect((await api(f.endpoint, {
        revision: current.revision,
        canvasId: f.canvasId,
        artifacts: {
            ...current.artifacts,
            assets: current.artifacts.assets.map((asset: any) => asset.id === 'uniform' ? {
                ...asset,
                clothing: '白色制服'
            } : asset)
        }
    }, 'PUT')).status).toBe(200);
    const updated = (await api('/api/canvases/' + f.canvasId)).data;
    expect(updated.nodes.find((node: any) => node.id === 'video-b').data.assetNeedsUpdate).toBe(true);
    const result = await api('/api/projects/' + f.project.id + '/production', {canvasId: f.canvasId, action: 'remix'});
    expect(result).toMatchObject({status: 409});
    expect(result.message).toContain('待更新');
});

test('the image model prompt identifies each asset reference by role and order', async () => {
    const f = await setup();
    await f.bind('script-b', 'uniform', ['uniform-side']);
    await f.addImages();
    const preview = await api('/api/model/jobs/preview', f.input('image-b'));
    expect(preview.status).toBe(200);
    expect(preview.data.prompt).toContain('第1张参考图');
    expect(preview.data.prompt).toContain('第2张参考图');
    expect(preview.data.prompt).toContain('服装造型');
    expect(preview.data.prompt).toContain('视角与细节');
    expect(preview.data.references.map((ref: any) => ref.role).join('、')).toContain('视角与细节');
});
