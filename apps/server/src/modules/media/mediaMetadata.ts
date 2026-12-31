import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {mediaToolPath, runFrameTool, runMediaToolPipe} from './ffmpegFrames';
import {cropPosition, ratioNumber, type MediaMetadata, type VideoFraming} from '@h3-video/shared/videoPresentation';

export async function probeMedia(source: string): Promise<Extract<MediaMetadata, { status: 'ready' }>> {
    const raw = await runFrameTool('ffprobe', ['-v', 'error', '-threads', '1', '-protocol_whitelist', 'file,pipe',
        '-show_entries', 'stream=codec_type,width,height,duration,sample_aspect_ratio:stream_tags=rotate:stream_side_data=rotation:format=duration', '-of', 'json', mediaToolPath(source, 'ffprobe')]);
    const data = JSON.parse(raw);
    const video = data.streams?.find((s: any) => s.codec_type === 'video');
    let width = Number(video?.width), height = Number(video?.height);
    const sar = String(video?.sample_aspect_ratio || '1:1').split(':').map(Number);
    if (sar[0]! > 0 && sar[1]! > 0) width = Math.round(width * sar[0]! / sar[1]!);
    const rotation = Number(video?.side_data_list?.find((s: any) => s.rotation !== undefined)?.rotation ?? video?.tags?.rotate ?? 0);
    if (Math.abs(rotation % 180) === 90) [width, height] = [height, width];
    if (!(width > 0 && height > 0)) throw new Error('无法读取媒体画面尺寸');
    const duration = Number(video?.duration || data.format?.duration);
    return {
        status: 'ready', width, height, ...(duration > 0 && Number.isFinite(duration) ? {duration} : {}),
        hasAudio: data.streams?.some((s: any) => s.codec_type === 'audio') || false
    };
}

export function framingFilters(width: number, height: number, framing: VideoFraming = {}) {
    const x = cropPosition(framing.cropX), y = cropPosition(framing.cropY);
    return framing.fitMode === 'cover'
        ? [`scale=${width}:${height}:force_original_aspect_ratio=increase`, `crop=${width}:${height}:(iw-ow)*${x}:(ih-oh)*${y}`, 'setsar=1']
        : [`scale=${width}:${height}:force_original_aspect_ratio=decrease`, `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=black`, 'setsar=1'];
}

export async function inspectFrame(bytes: Buffer, ratio?: string, framing?: VideoFraming) {
    const directory = await mkdtemp(join(tmpdir(), 'h3-frame-format-'));
    try {
        const source = join(directory, 'source');
        await writeFile(source, bytes);
        const original = await probeMedia(source);
        if (!framing?.fitMode || (framing.fitMode === 'cover' && Math.abs(original.width / original.height / (ratioNumber(ratio) || 1) - 1) < 0.001)) return {original};
        const r = ratioNumber(ratio);
        if (!r) throw new Error('首帧处理需要有效的目标比例');
        const width = r >= 1 ? Math.round(720 * r / 2) * 2 : 720;
        const height = r >= 1 ? 720 : Math.round(720 / r / 2) * 2;
        const target = join(directory, 'prepared.png');
        // 通过 stdout 管道取图再由 Node 落盘：部分 Windows 环境下子进程 ffmpeg 直接写文件会返回 Permission denied。
        const preparedBytes = await runMediaToolPipe('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-threads', '1', '-filter_threads', '1',
            '-protocol_whitelist', 'file,pipe', '-i', mediaToolPath(source), '-vf', framingFilters(width, height, framing).join(','),
            '-frames:v', '1', '-f', 'image2pipe', '-vcodec', 'png', 'pipe:1']);
        if (!preparedBytes.length) throw new Error('未能生成处理后的首尾帧');
        await writeFile(target, preparedBytes);
        return {original, prepared: await probeMedia(target), bytes: preparedBytes};
    } finally {
        await rm(directory, {recursive: true, force: true});
    }
}
