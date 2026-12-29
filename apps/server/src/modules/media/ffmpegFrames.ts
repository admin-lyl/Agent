import {spawn} from "node:child_process";
import {dirname, join, resolve} from "node:path";
import {readFile} from "node:fs/promises";

const useWsl = (tool: string) => process.platform === "win32" && !process.env.FFMPEG_PATH && !(tool === "ffprobe" && process.env.FFPROBE_PATH);

export function mediaToolPath(file: string, tool = "ffmpeg") {
    const absolute = resolve(file).replace(/\\/g, "/");
    return useWsl(tool) ? absolute.replace(/^([a-zA-Z]):\//, (_, drive: string) => `/mnt/${drive.toLowerCase()}/`) : absolute;
}

/** Bounded, CPU-only subprocesses; WSL timeout also bounds the Linux child on shutdown. */
export async function runFrameTool(tool: "ffmpeg" | "ffprobe", args: string[], signal?: AbortSignal) {
    signal?.throwIfAborted();
    const wsl = useWsl(tool);
    const direct = tool === "ffmpeg" ? process.env.FFMPEG_PATH : process.env.FFPROBE_PATH || (process.env.FFMPEG_PATH ? join(dirname(process.env.FFMPEG_PATH), process.platform === "win32" ? "ffprobe.exe" : "ffprobe") : undefined);
    const command = wsl ? "wsl.exe" : direct || tool;
    const commandArgs = wsl ? [...(process.env.H3_WSL_DISTRO ? ["-d", process.env.H3_WSL_DISTRO] : []), "-u", process.env.H3_WSL_USER || "h3", "--exec", "timeout", "-k", "3", "120", tool, ...args] : args;
    return new Promise<string>((resolveRun, rejectRun) => {
        const child = spawn(command, commandArgs, {
            windowsHide: true,
            stdio: ["pipe", "pipe", "pipe"],
            timeout: 125_000
        });
        let output = "", error = "", tooLarge = false;
        const stop = () => {
            child.stdin.end("q\n");
            if (!wsl || tool === "ffprobe") child.kill();
        };
        signal?.addEventListener("abort", stop, {once: true});
        if (signal?.aborted) stop();
        child.stdin.on("error", () => {
        });
        child.stdout.on("data", chunk => {
            if (tooLarge) return;
            output += String(chunk);
            if (output.length > 16 * 1024 * 1024) {
                tooLarge = true;
                stop();
            }
        });
        child.stderr.on("data", chunk => {
            error = (error + String(chunk)).slice(-2000);
        });
        const cleanup = () => signal?.removeEventListener("abort", stop);
        child.once("error", e => {
            cleanup();
            rejectRun(e);
        });
        child.once("close", code => {
            cleanup();
            if (signal?.aborted) rejectRun(signal.reason);
            else if (tooLarge) rejectRun(new Error("视频帧信息过大，暂不支持抽帧"));
            else if (code !== 0) rejectRun(new Error(`${tool} 抽帧失败（${code}）：${error}`));
            else resolveRun(output);
        });
    });
}

export function sampleFrameIndices(timestamps: number[], duration: number) {
    if (!timestamps.length) throw new Error("视频没有可解码的画面");
    const start = timestamps[0]!, last = timestamps.length - 1;
    const indices = [0];
    for (const fraction of [0.2, 0.4, 0.6, 0.8]) {
        const target = Math.min(start + duration * fraction, timestamps[last]!);
        let best = 0;
        for (let i = 1; i < timestamps.length; i++) if (Math.abs(timestamps[i]! - target) < Math.abs(timestamps[best]! - target)) best = i;
        indices.push(best);
    }
    indices.push(last);
    return [...new Set(indices)].sort((a, b) => a - b);
}

export async function extractVideoFrames(source: string, directory: string, signal: AbortSignal): Promise<{
    duration: number;
    frames: Array<{ index: number; timestamp: number; bytes: Buffer }>;
    posterIndex?: number
}> {
    const raw = await runFrameTool("ffprobe", ["-v", "error", "-threads", "1", "-protocol_whitelist", "file,pipe", "-select_streams", "v:0", "-show_frames", "-show_entries", "frame=best_effort_timestamp_time:stream=duration:format=duration", "-of", "json", mediaToolPath(source, "ffprobe")], signal);
    const data = JSON.parse(raw);
    const timestamps: number[] = (data.frames ?? []).map((frame: {
        best_effort_timestamp_time?: string
    }) => Number(frame.best_effort_timestamp_time));
    if (!timestamps.length || timestamps.some(t => !Number.isFinite(t))) throw new Error("无法读取视频的实际帧时间");
    const duration = Number(data.streams?.[0]?.duration || data.format?.duration);
    if (!(duration > 0 && Number.isFinite(duration))) throw new Error("无法读取视频时长");
    const indices = sampleFrameIndices(timestamps, duration);
    const select = indices.map(index => `eq(n\\,${index})`).join("+");
    const statistics = await runFrameTool("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-threads", "1", "-filter_threads", "1", "-protocol_whitelist", "file,pipe", "-i", mediaToolPath(source), "-map", "0:v:0", "-an", "-vf", `select=${select},scale=w=min(1920\\,iw):h=min(1920\\,ih):force_original_aspect_ratio=decrease,signalstats,metadata=mode=print:file=-`, "-vsync", "0", "-frames:v", String(indices.length), "-q:v", "2", "-threads", "1", mediaToolPath(join(directory, "frame-%02d.jpg"))], signal);
    const frames = await Promise.all(indices.map(async (index, i) => {
        const bytes = await readFile(join(directory, `frame-${String(i + 1).padStart(2, "0")}.jpg`));
        if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes.length < 100) throw new Error("未能生成有效的抽帧图片");
        return {index, timestamp: Math.max(0, timestamps[index]! - timestamps[0]!), bytes};
    }));
    const stats = statistics.split(/frame:\d+/).slice(1).map(block => {
        const value = (key: string) => Number(block.match(new RegExp(`lavfi\\.signalstats\\.${key}=([\\d.]+)`))?.[1]);
        return {brightness: value("YAVG"), contrast: value("YHIGH") - value("YLOW")};
    });
    const middle = Math.floor(frames.length / 2);
    const preferred = frames.map((_, i) => i).filter(i => stats[i] && stats[i]!.brightness > 24 && stats[i]!.brightness < 230 && stats[i]!.contrast > 12)
        .sort((a, b) => Math.abs(a - middle) - Math.abs(b - middle))[0] ?? middle;
    return {duration, frames, posterIndex: frames[preferred]?.index};
}
