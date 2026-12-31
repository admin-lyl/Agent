import { expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createProductionManager } from '../src/modules/production/production';
import { writeProjectAsset } from '../src/modules/project/projectAssets';
import { resolveDurationShortfall } from '@h3-video/shared/videoDuration';

const useWsl = process.platform === 'win32' && !process.env.FFMPEG_PATH;
function mediaPath(path: string) {
  const absolute = resolve(path).replaceAll('\\', '/');
  return useWsl ? absolute.replace(/^([a-zA-Z]):/, (_, drive: string) => '/mnt/' + drive.toLowerCase()) : absolute;
}

const hasMediaTools = mediaTool('ffmpeg', ['-version']).status === 0 && mediaTool('ffprobe', ['-version']).status === 0;

(hasMediaTools ? test : test.skip)('ordinary canvas duration settings allow a slightly short completed source', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'h3-duration-ordinary-'));
  let manager: ReturnType<typeof createProductionManager> | undefined;
  try {
    const source = join(directory, 'source.mp4');
    const generated = mediaTool('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=blue:s=128x128:r=24',
      '-frames:v', '141', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', mediaPath(source)]);
    expect(generated.status, generated.stderr).toBe(0);
    const project = { id: 'duration-project', name: 'Duration', directory };
    const canvas = { id: 'canvas', file: join(directory, 'canvas.json') };
    const asset = await writeProjectAsset(directory, canvas.id, 'video', 'ordinary.mp4', readFileSync(source));
    writeFileSync(canvas.file, JSON.stringify({ nodes: [
      { id: 'video', type: 'videoGeneration', data: { shotId: 'shot', status: 'done',
        url: '/api/projects/' + project.id + '/assets?path=' + encodeURIComponent(asset),
        videoPrompt: 'Existing clip', targetDuration: 6, params: { duration: 6 } } },
      { id: 'merge', type: 'videoMerge', data: { timelineTargetDuration: 6, timelineDurationMode: 'approximate', outputRatio: '1:1', videoFit: 'cover' } },
    ], edges: [] }));
    manager = createProductionManager({ findProject: () => project, findCanvas: () => canvas, touch() {},
      media: { submit: async () => { throw new Error('Existing video must be reused'); } } as never });
    manager.remix(project, canvas);
    const deadline = Date.now() + 30_000;
    while (manager.hasPendingWork() && Date.now() < deadline) await Bun.sleep(50);
    expect(manager.hasPendingWork()).toBe(false);
    const state = manager.read(project)!;
    expect(state.status, state.error).toBe('done');
    expect(state.durationReview?.shots[0]?.status).toBe('pad');
    const probe = mediaTool('ffprobe', ['-v', 'error', '-show_entries', 'stream=nb_frames,codec_type', '-of', 'json', mediaPath(join(directory, 'production', 'final.mp4'))]);
    expect(probe.status, probe.stderr).toBe(0);
    expect((JSON.parse(probe.stdout).streams as Array<{ codec_type: string; nb_frames: string }>).find(stream => stream.codec_type === 'video')?.nb_frames).toBe('144');
  } finally {
    if (!manager?.hasPendingWork()) rmSync(directory, { recursive: true, force: true });
  }
}, 40_000);

for (const scenario of ['strict-multiple', 'recover-shortfall'] as const) {
  (hasMediaTools ? test : test.skip)(scenario === 'strict-multiple'
    ? 'strict export aligns five mixed-audio clips to the exact final frame count'
    : 'a failed duration precheck can redistribute footage and remix without regenerating successful shots', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'h3-duration-multiple-'));
    let manager: ReturnType<typeof createProductionManager> | undefined;
    try {
      const project = { id: 'duration-project', name: 'Duration', directory };
      const canvas = { id: 'canvas', file: join(directory, 'canvas.json') };
      const lengths = scenario === 'strict-multiple' ? [1, 1, 1, 1, 1.25] : [0.5, 1.5];
      const nodes: Array<{ id: string; type: string; data: Record<string, unknown> }> = [];
      for (const [index, length] of lengths.entries()) {
        const source = join(directory, `source-${index}.mp4`);
        const audio = index % 2 === 1;
        const generated = mediaTool('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=blue:s=128x128:r=24',
          ...(audio ? ['-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000', '-t', String(length)] : []),
          '-frames:v', String(length * 24), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', ...(audio ? ['-c:a', 'aac'] : []), mediaPath(source)]);
        expect(generated.status, generated.stderr).toBe(0);
        const asset = await writeProjectAsset(directory, canvas.id, 'video', `clip-${index}.mp4`, readFileSync(source));
        nodes.push({ id: 'video-' + index, type: 'videoGeneration', data: { agentManaged: true, shotId: 'shot-' + index,
          status: 'done', url: '/api/projects/' + project.id + '/assets?path=' + encodeURIComponent(asset),
          videoPrompt: 'Existing clip ' + index, targetDuration: 1, params: { duration: 5 } } });
      }
      nodes.push({ id: 'merge', type: 'videoMerge', data: { agentManaged: true } });
      const saveCanvas = () => writeFileSync(canvas.file, JSON.stringify({ nodes, edges: [] }));
      saveCanvas();
      let submissions = 0;
      manager = createProductionManager({ findProject: () => project, findCanvas: () => canvas, touch() {},
        media: { submit: async () => { submissions++; throw new Error('Existing video must be reused'); } } as never });
      const scope = { shotIds: lengths.map((_, i) => 'shot-' + i), mergeNodeId: 'merge', output: { width: 128, height: 128, fps: 24 },
        durationSettings: { targetDuration: scenario === 'strict-multiple' ? 5.25 : 2, durationMode: 'strict' as const } };
      const settle = async () => {
        const deadline = Date.now() + 30_000;
        while (manager!.hasPendingWork() && Date.now() < deadline) await Bun.sleep(50);
        expect(manager!.hasPendingWork()).toBe(false);
        return manager!.read(project)!;
      };
      manager.remix(project, canvas, scope);
      let state = await settle();
      if (scenario === 'recover-shortfall') {
        expect(state.status, state.error).toBe('failed');
        expect(state.shots.every(shot => shot.status === 'done')).toBe(true);
        const changes = resolveDurationShortfall(state.durationReview!.shots, 'shot-0', true, 24)!;
        expect(changes.map(change => change.duration)).toEqual([0.5, 1.5]);
        for (const change of changes) nodes.find(node => node.data.shotId === change.id)!.data.targetDuration = change.duration;
        saveCanvas();
        manager.remix(project, canvas, scope);
        state = await settle();
      }
      expect(state.status, state.error).toBe('done');
      expect(submissions).toBe(0);
      const probe = mediaTool('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,duration,nb_frames,start_time', '-of', 'json', mediaPath(join(directory, 'production', 'final.mp4'))]);
      expect(probe.status, probe.stderr).toBe(0);
      const streams = JSON.parse(probe.stdout).streams as Array<{ codec_type: string; duration: string; nb_frames: string }>;
      const video = streams.find(stream => stream.codec_type === 'video')!;
      const audio = streams.find(stream => stream.codec_type === 'audio')!;
      expect(video.nb_frames).toBe(String(scope.durationSettings.targetDuration * 24));
      expect(Number(video.duration)).toBeCloseTo(scope.durationSettings.targetDuration, 3);
      expect(Math.abs(Number(audio.duration) - scope.durationSettings.targetDuration)).toBeLessThanOrEqual(1 / 24);
    } finally {
      if (!manager?.hasPendingWork()) rmSync(directory, { recursive: true, force: true });
    }
  }, 40_000);
}
function mediaTool(tool: 'ffmpeg' | 'ffprobe', args: string[]) {
  const binary = tool === 'ffmpeg' ? process.env.FFMPEG_PATH || tool
    : process.env.FFPROBE_PATH || (process.env.FFMPEG_PATH ? join(dirname(process.env.FFMPEG_PATH), process.platform === 'win32' ? 'ffprobe.exe' : tool) : tool);
  const command = useWsl ? 'wsl.exe' : binary;
  const parameters = useWsl ? [...(process.env.H3_WSL_DISTRO ? ['-d', process.env.H3_WSL_DISTRO] : []), '-u', process.env.H3_WSL_USER || 'h3', '--exec', tool, ...args] : args;
  return spawnSync(command, parameters, { encoding: 'utf8', windowsHide: true, timeout: 30_000 });
}
for (const scenario of [
  { name: 'pads three missing frames and silent audio', frames: 21, audio: false, succeeds: true },
  { name: 'pads three missing frames with an existing audio track', frames: 21, audio: true, succeeds: true },
  { name: 'rejects a substantial shortfall', frames: 12, audio: false, succeeds: false },
  { name: 'pads a 5.875 second source to a six second cut', frames: 141, target: 6, audio: true, succeeds: true },
  { name: 'strict export adds six frames within the bounded padding allowance', frames: 24, target: 1, strictTarget: 1.25, audio: false, succeeds: true },
]) {
  (hasMediaTools ? test : test.skip)(scenario.name, async () => {
    const directory = mkdtempSync(join(tmpdir(), 'h3-duration-'));
    let manager: ReturnType<typeof createProductionManager> | undefined;
    try {
      const source = join(directory, 'source.mp4');
      const generated = mediaTool('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=blue:s=128x128:r=24',
        ...(scenario.audio ? ['-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000', '-t', String(scenario.frames / 24)] : []),
        '-frames:v', String(scenario.frames), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', ...(scenario.audio ? ['-c:a', 'aac'] : []), mediaPath(source)]);
      expect(generated.status, generated.stderr).toBe(0);
      const project = { id: 'duration-project', name: 'Duration', directory };
      const canvas = { id: 'canvas', file: join(directory, 'canvas.json') };
      const asset = await writeProjectAsset(directory, canvas.id, 'video', 'clip.mp4', readFileSync(source));
      const url = '/api/projects/' + project.id + '/assets?path=' + encodeURIComponent(asset);
      writeFileSync(canvas.file, JSON.stringify({ nodes: [
        { id: 'video', type: 'videoGeneration', data: { agentManaged: true, shotId: 'shot', status: 'done', url, videoPrompt: 'Blue sample', targetDuration: 'target' in scenario ? scenario.target : 1, params: { duration: 'target' in scenario ? scenario.target : 1 } } },
        { id: 'merge', type: 'videoMerge', data: { agentManaged: true } },
      ], edges: [] }));
      manager = createProductionManager({ findProject: () => project, findCanvas: () => canvas, touch() {},
        media: { submit: async () => { throw new Error('Existing video must be reused'); } } as never });
      manager.remix(project, canvas, { shotIds: ['shot'], mergeNodeId: 'merge', output: { width: 128, height: 128, fps: 24 },
        ...('strictTarget' in scenario ? { durationSettings: { targetDuration: scenario.strictTarget!, durationMode: 'strict' as const } } : {}) });
      const deadline = Date.now() + 30_000;
      while (manager.hasPendingWork() && Date.now() < deadline) await Bun.sleep(50);
      expect(manager.hasPendingWork()).toBe(false);
      const state = manager.read(project)!;
      expect(state.status).toBe(scenario.succeeds ? 'done' : 'failed');
      if (scenario.succeeds) {
        const probe = mediaTool('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,duration,nb_frames', '-of', 'json', mediaPath(join(directory, 'production', 'final.mp4'))]);
        expect(probe.status, probe.stderr).toBe(0);
        const streams = JSON.parse(probe.stdout).streams as Array<{ codec_type: string; duration: string; nb_frames: string }>;
        expect(streams.find(stream => stream.codec_type === 'video')?.nb_frames).toBe(String(Math.round(('strictTarget' in scenario ? scenario.strictTarget! : 'target' in scenario ? scenario.target! : 1) * 24)));
        const audio = streams.find(stream => stream.codec_type === 'audio');
        expect(Number(audio?.duration)).toBeGreaterThanOrEqual('strictTarget' in scenario ? scenario.strictTarget! : 'target' in scenario ? scenario.target! : 1);
      } else {
        expect(state.error).toContain('原片明显短于保留时长');
        expect(state.durationReview?.shots[0]).toMatchObject({ status: 'short', actual: 0.5 });
      }
    } finally {
      if (!manager?.hasPendingWork()) rmSync(directory, { recursive: true, force: true });
    }
  }, 40_000);
}
