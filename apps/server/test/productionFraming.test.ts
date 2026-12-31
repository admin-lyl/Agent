import { expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createProductionManager } from '../src/modules/production/production';
import { writeProjectAsset } from '../src/modules/project/projectAssets';

const useWsl = process.platform === 'win32' && !process.env.FFMPEG_PATH;
function mediaTool(tool: 'ffmpeg' | 'ffprobe', args: string[]) {
  const binary = tool === 'ffmpeg' ? process.env.FFMPEG_PATH || tool
    : process.env.FFPROBE_PATH || (process.env.FFMPEG_PATH ? join(dirname(process.env.FFMPEG_PATH), process.platform === 'win32' ? 'ffprobe.exe' : tool) : tool);
  const command = useWsl ? 'wsl.exe' : binary;
  const parameters = useWsl ? [...(process.env.H3_WSL_DISTRO ? ['-d', process.env.H3_WSL_DISTRO] : []), '-u', process.env.H3_WSL_USER || 'h3', '--exec', tool, ...args] : args;
  return spawnSync(command, parameters, { encoding: 'utf8', windowsHide: true, timeout: 30_000 });
}
function pathForMedia(path: string) {
  const absolute = resolve(path).replaceAll('\\', '/');
  return useWsl ? absolute.replace(/^([a-zA-Z]):/, (_, drive: string) => '/mnt/' + drive.toLowerCase()) : absolute;
}
const available = mediaTool('ffmpeg', ['-version']).status === 0 && mediaTool('ffprobe', ['-version']).status === 0;

for (const format of [{ name: 'square', size: '192x192' }, { name: 'wide', size: '192x108' }]) for (const fitMode of ['cover', 'contain'] as const) {
  (available ? test : test.skip)(
    `full production ${format.name} ${fitMode} exports portrait dimensions, duration and frame appearance`,
    async () => {
      const directory = mkdtempSync(join(tmpdir(), 'h3-production-framing-'));
      let manager: ReturnType<typeof createProductionManager> | undefined;
      try {
        const source = join(directory, 'wide.mp4');
        const generated = mediaTool('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=blue:s=${format.size}:r=24`,
          '-t', '1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', pathForMedia(source)]);
        expect(generated.status, generated.stderr).toBe(0);
        const project = { id: 'framing-project', name: 'Framing', directory };
        const canvas = { id: 'canvas', file: join(directory, 'canvas.json') };
        const asset = await writeProjectAsset(directory, canvas.id, 'video', 'wide.mp4', readFileSync(source));
        const url = '/api/projects/' + project.id + '/assets?path=' + encodeURIComponent(asset);
        writeFileSync(canvas.file, JSON.stringify({ nodes: [
          { id: 'video', type: 'videoGeneration', data: { agentManaged: true, shotId: 'shot', status: 'done', url,
            videoPrompt: 'Blue sample', targetDuration: 1, params: { ratio: '9:16', duration: 1 }, videoFit: fitMode } },
          { id: 'merge', type: 'videoMerge', data: { agentManaged: true } },
        ], edges: [] }));
        manager = createProductionManager({ findProject: () => project, findCanvas: () => canvas, touch() {},
          media: { submit: async () => { throw new Error('Existing video must be reused'); } } as never });
        manager.remix(project, canvas, { shotIds: ['shot'], mergeNodeId: 'merge', output: { width: 144, height: 256, fps: 24 }, fit: fitMode });
        const deadline = Date.now() + 30_000;
        while (manager.hasPendingWork() && Date.now() < deadline) await Bun.sleep(50);
        expect(manager.hasPendingWork()).toBe(false);
        const state = manager.read(project)!;
        expect(state.status, state.error).toBe('done');
        expect(state.shots[0]?.framing?.fitMode).toBe(fitMode);
        expect(state.shots[0]?.metadata).toMatchObject({ status: 'ready', width: 192, height: Number(format.size.split('x')[1]), duration: 1 });

        const output = join(directory, 'production', 'final.mp4');
        const probe = mediaTool('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,width,height,duration', '-of', 'json', pathForMedia(output)]);
        expect(probe.status, probe.stderr).toBe(0);
        const streams = JSON.parse(probe.stdout).streams as Array<{ codec_type: string; width?: number; height?: number; duration?: string }>;
        const video = streams.find(stream => stream.codec_type === 'video');
        expect(video).toMatchObject({ width: 144, height: 256 });
        expect(Number(video?.duration)).toBeGreaterThanOrEqual(0.99);
        expect(Number(video?.duration)).toBeLessThanOrEqual(1.01);

        const frame = mediaTool('ffmpeg', ['-hide_banner', '-loglevel', 'info', '-i', pathForMedia(output), '-vf',
          'crop=16:16:0:0,signalstats,metadata=mode=print:file=-', '-frames:v', '1', '-f', 'null', '-']);
        expect(frame.status, frame.stderr).toBe(0);
        const yAverage = Number((frame.stderr + frame.stdout).match(/lavfi\.signalstats\.YAVG=([\d.]+)/)?.[1]);
        expect(yAverage).toBeGreaterThan(0);
        if (fitMode === 'contain') expect(yAverage).toBeLessThan(20);
        else expect(yAverage).toBeGreaterThan(30);
      } finally {
        if (!manager?.hasPendingWork()) rmSync(directory, { recursive: true, force: true });
      }
    }, 40_000,
  );
}
