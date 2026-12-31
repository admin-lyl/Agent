import {expect, test} from 'bun:test';
import {
    compactNodeWidth,
    normalizeCanvasNode,
    storedNodeWidth,
    toStoredNode,
    type CanvasNode
} from '../src/pages/canvas/canvasModel';
import {generationPreciseDurationLabel} from '@h3-video/shared/generationTiming';

test('old canvas dimensions survive reload until an ordinary node is explicitly compacted', () => {
    const saved = {
        id: 'old-image',
        type: 'image',
        position: {x: 24, y: 48},
        style: {width: '460px'},
        data: {label: '旧图片', width: 460, url: '/image.png'}
    } as CanvasNode;
    const loaded = normalizeCanvasNode(saved);
    expect(storedNodeWidth(loaded)).toBe(460);
    expect(toStoredNode(loaded).style?.width).toBe('460px');
    const compactWidth = compactNodeWidth(loaded);
    expect(compactWidth).toBe(240);
    loaded.data.width = compactWidth;
    loaded.style = {...loaded.style, width: `${compactWidth}px`};
    expect(storedNodeWidth(normalizeCanvasNode(toStoredNode(loaded) as CanvasNode))).toBe(240);
    expect(saved.position).toEqual({x: 24, y: 48});
});

test('legacy media template widths become adaptive while explicitly resized media stays sized', () => {
    const oldImage = normalizeCanvasNode({
        id: 'legacy-image', type: 'image', position: {x: 0, y: 0},
        style: {width: '240px', zIndex: '2'}, data: {label: '旧图片', url: '/image.png'},
    } as CanvasNode);
    expect(oldImage.style).toEqual({zIndex: '2'});
    expect(oldImage.data.width).toBeUndefined();

    const oldGenerator = normalizeCanvasNode({
        id: 'legacy-generator', type: 'imageGeneration', position: {x: 0, y: 0},
        style: {width: '420px'}, data: {label: '旧图片生成'},
    } as CanvasNode);
    expect(oldGenerator.style).toBeUndefined();

    const custom = normalizeCanvasNode({
        id: 'resized-image', type: 'image', position: {x: 0, y: 0},
        style: {width: '460px'}, data: {label: '已调整图片', width: 460},
    } as CanvasNode);
    expect(custom.style?.width).toBe('460px');
    expect(storedNodeWidth(custom)).toBe(460);

    const deliberatelySizedToDefault = normalizeCanvasNode({
        id: 'resized-default', type: 'image', position: {x: 0, y: 0},
        style: {width: '240px'}, data: {label: '手动调整图片', width: 240, height: 170},
    } as CanvasNode);
    expect(deliberatelySizedToDefault.style?.width).toBe('240px');
    expect(deliberatelySizedToDefault.data.width).toBe(240);

    const olderCompactSave = normalizeCanvasNode({
        id: 'old-compacted-image', type: 'image', position: {x: 0, y: 0},
        style: {width: '240px'}, data: {label: '整理过的图片', width: 240},
    } as CanvasNode);
    expect(olderCompactSave.style).toBeUndefined();
    expect(olderCompactSave.data.width).toBeUndefined();
});

test('explicit compact dimensions on generated media survive history restore', () => {
    const compactVideo = normalizeCanvasNode({
        id: 'compacted-video', type: 'videoGeneration', position: {x: 0, y: 0},
        style: {width: '280px'}, data: {label: '紧凑视频', width: 280},
    } as CanvasNode);
    expect(compactVideo.data.width).toBe(280);
    expect(compactVideo.style?.width).toBe('280px');

    const compactFilm = normalizeCanvasNode({
        id: 'compacted-film', type: 'videoMerge', position: {x: 0, y: 0},
        style: {width: '300px'}, data: {label: '紧凑成片', width: 300},
    } as CanvasNode);
    expect(compactFilm.data.width).toBe(300);
    expect(compactFilm.style?.width).toBe('300px');
});

test('compact operation excludes Agent layout nodes and unknown node types', () => {
    const agent = {
        type: 'image',
        style: {width: '460px'},
        data: {label: 'Agent', agentKind: 'asset', layoutSize: {width: 460, height: 180}}
    } as CanvasNode;
    expect(compactNodeWidth(agent)).toBeUndefined();
    expect(compactNodeWidth({...agent, type: 'unknown', data: {label: '外部'}})).toBeUndefined();
    expect(agent.data.layoutSize).toEqual({width: 460, height: 180});
});

test('precise badge follows persisted timing and does not invent a start time', () => {
    expect(generationPreciseDurationLabel({runStartedAt: 1000, elapsedMs: 400}, 'running', 2650)).toBe('已用时 2.0秒');
    expect(generationPreciseDurationLabel({elapsedMs: 65340, finishedAt: 9999}, 'succeeded')).toBe('生成耗时 1分5.3秒');
    expect(generationPreciseDurationLabel({createdAt: 1000}, 'running', 2000)).toBeUndefined();
});


test('Agent media drops obsolete outer card dimensions while retaining its layout and result', () => {
    for (const [type, agentKind] of [['image', 'reference'], ['imageGeneration', 'asset'], ['imageGeneration', 'image'], ['videoGeneration', 'video'], ['videoMerge', 'film']]) {
        const saved = {
            id: 'old-agent-' + agentKind, type, position: {x: 410, y: 76}, parentNode: 'scene',
            style: {width: '420px', height: '180px', zIndex: '2'},
            data: {label: 'Agent media', agentKind, agentManaged: true, width: 420, height: 180,
                layoutMode: 'manual', layoutSize: {width: 420, height: 180}, url: '/result.png'}
        } as CanvasNode;
        const loaded = normalizeCanvasNode(saved);
        expect(loaded.style).toEqual({zIndex: '2'});
        expect(loaded.data.width).toBeUndefined();
        expect(loaded.data.height).toBeUndefined();
        expect(loaded.data.url).toBe('/result.png');
        expect(loaded.position).toEqual(saved.position);
        expect(loaded.parentNode).toBe('scene');
        expect(loaded.data.layoutMode).toBe('manual');
        expect(saved.style.width).toBe('420px');
    }
    const script = normalizeCanvasNode({id: 'script', type: 'storyboardShot', position: {x: 0, y: 0},
        style: {width: '280px'}, data: {label: 'script', agentKind: 'shot', agentManaged: true, width: 280}} as CanvasNode);
    expect(script.style?.width).toBe('280px');
});
