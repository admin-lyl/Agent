import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { projectPresentation } from "../src/modules/project/projectPresentation";
import type { VideoFrames } from "@h3-video/shared/videoFrames";

const directories: string[] = [];
afterEach(() => { for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true }); });
const image = '/api/projects/p/assets?path=assets/c/image.png', video = '/api/projects/p/assets?path=assets/c/video.mp4', reference = '/uploads/reference.png';
function canvas(nodes: any[], updatedAt = 1) {
  const root = mkdtempSync(join(tmpdir(), 'h3-cover-test-')); directories.push(root);
  const file = join(root, 'canvas.json'); writeFileSync(file, JSON.stringify({ nodes }));
  return { id: 'canvas', file, updatedAt };
}
test('an existing video without a poster falls back to generated images and then references', () => {
  const file = canvas([{ type: 'imageGeneration', data: { url: image, prompt: '海浪' } }, { type: 'videoGeneration', data: { url: video, referenceImageUrl: reference, params: { duration: 5 } } }]);
  const calls: boolean[] = [];
  const read = (frames?: VideoFrames) => projectPresentation({ canvases: [file], jobs: [], frames: (_, enqueue) => { calls.push(enqueue); return frames; } });
  const pending = read();
  expect(pending.media).toMatchObject({ kind: 'video', url: video, duration: 5 });
  expect(pending.cover.candidates).toEqual([{ url: image, label: '生成图片' }, { url: reference, label: '参考图' }]);
  const ready = read({ id: 'frames', projectId: 'p', sourceUrl: video, status: 'ready', total: 1, completed: 1, updatedAt: 1,
    posterUrl: '/uploads/cover.jpg', frames: [{ index: 4, timestamp: 1, url: '/uploads/cover.jpg' }] });
  expect(ready.cover.candidates.map(item => item.url)).toEqual(['/uploads/cover.jpg', image, reference]);
  expect(calls).toEqual([true, true]);
});
test('a broken newer canvas does not hide an older image; an obsolete tail frame is not used', () => {
  const current = canvas([{ type: 'videoGeneration', data: { url: video, tailFrameUrl: '/uploads/old.png', tailFrameSourceUrl: '/api/old.mp4' } }], 2);
  const result = projectPresentation({ canvases: [current, canvas([{ type: 'image', data: { url: image } }])], jobs: [], frames: () => null });
  expect(result.cover.candidates).toEqual([{ url: image, label: '参考图' }]);
});

test('failed or unavailable preferred videos do not block a usable older clip and only one unresolved clip is queued', () => {
  const older = '/api/projects/p/assets?path=assets/c/older.mp4';
  const oldest = '/api/projects/p/assets?path=assets/c/oldest.mp4';
  const file = canvas([oldest, older, video].map(url => ({ type: 'videoGeneration', data: { url } })));
  const calls: Array<[string, boolean]> = [];
  const queued = { id: 'frames', projectId: 'p', sourceUrl: older, status: 'queued' as const, completed: 0, total: 6, updatedAt: 1, frames: [] };
  projectPresentation({ canvases: [file], jobs: [], frames: (url, enqueue) => {
    calls.push([url, enqueue]);
    return url === video ? { ...queued, status: 'failed' } : url === older ? queued : null;
  } });
  expect(calls).toEqual([[video, true], [older, true], [oldest, false]]);
  const ready = projectPresentation({ canvases: [file], jobs: [], frames: url => {
    if (url === video) throw Error('legacy video unavailable');
    return url === older ? { ...queued, status: 'ready', posterUrl: '/uploads/older-cover.jpg', frames: [{ index: 3, timestamp: .5, url: '/uploads/older-cover.jpg' }] } : null;
  } });
  expect(ready.cover.candidates).toEqual([{ url: '/uploads/older-cover.jpg', label: '镜头画面' }]);
  expect(ready.media?.url).toBe(video);
});

test('an imported image is labeled as a reference and does not claim generation succeeded', () => {
  const result = projectPresentation({ canvases: [canvas([{ type: 'image', data: { url: reference, status: 'done' } }])], jobs: [], frames: () => null });
  expect(result.cover).toMatchObject({ kind: 'image', status: 'draft', candidates: [{ url: reference, label: '参考图' }] });
  expect(result.media).toBeUndefined();
});
test('selected results survive failed regeneration; unsaved successful job results can supply a cover', () => {
  const chosen = canvas([{ id: 'image', type: 'imageGeneration', data: { url: image, prompt: '咖啡广告' } }]);
  const result = projectPresentation({ canvases: [chosen], jobs: [{ status: 'failed', taskType: 'image', nodeId: 'image', canvasId: 'canvas' }], frames: () => null });
  expect(result.cover).toMatchObject({ status: 'failed', prompt: '咖啡广告', candidates: [{ url: image, label: '生成图片' }] });
  const unsaved = projectPresentation({ canvases: [], jobs: [{ status: 'succeeded', taskType: 'image', canvasId: 'canvas', assets: [{ kind: 'image', url: image }] }], frames: () => null });
  expect(unsaved.media?.url).toBe(image); expect(unsaved.cover.status).toBe('ready');
});
test('reference-only, failed empty and text-only projects have honest cover content', () => {
  const referenceOnly = projectPresentation({ canvases: [canvas([{ type: 'videoGeneration', data: { referenceImageUrl: reference, prompt: '橙园', status: 'running' } }])], jobs: [], frames: () => null });
  expect(referenceOnly.media).toBeUndefined();
  expect(referenceOnly.cover).toMatchObject({ kind: 'video', status: 'running', prompt: '橙园', candidates: [{ url: reference, label: '参考图' }] });
  const failed = projectPresentation({ canvases: [], jobs: [{ status: 'failed', taskType: 'image', inputSnapshot: { prompt: '一片汪洋的大海' } }], frames: () => null });
  expect(failed.cover).toMatchObject({ kind: 'image', status: 'failed', prompt: '一片汪洋的大海', candidates: [] });
  const draft = projectPresentation({ canvases: [canvas([{ type: 'text', data: { text: '周五下班的故事' } }])], jobs: [], frames: () => null });
  expect(draft.cover).toMatchObject({ kind: 'text', status: 'draft', prompt: '周五下班的故事' });
});
test('final films take priority while keeping image fallbacks and not scheduling historical clips', () => {
  const result = projectPresentation({ canvases: [canvas([{ type: 'videoGeneration', data: { url: video } }, { type: 'image', data: { url: image } }])], jobs: [],
    summary: { status: 'done', outputUrl: '/api/projects/p/production/output', posterUrl: '/api/projects/p/production/poster', canvasId: 'canvas' },
    frames: (_, enqueue) => { expect(enqueue).toBe(false); return null; } });
  expect(result.media?.isFinal).toBe(true);
  expect(result.cover.candidates.map(item => item.url)).toEqual(['/api/projects/p/production/poster', image]);
});
