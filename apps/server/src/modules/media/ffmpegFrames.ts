import {spawn} from "node:child_process";
import {existsSync, readdirSync} from "node:fs";
import {dirname, join, resolve} from "node:path";
import {applicationDirectory} from "../../infrastructure/paths";

const executableName = (tool: "ffmpeg" | "ffprobe", platform = process.platform) =>
    platform === "win32" ? `${tool}.exe` : tool;

/** 在 ffmpeg 目录下查找 bin/ 或其版本子目录的 bin/ 里齐全的一组 ffmpeg + ffprobe。 */
export function findMediaToolDirectory(ffmpegRoot: string, platform = process.platform) {
    const candidates = [join(ffmpegRoot, "bin")];
    if (existsSync(ffmpegRoot)) {
        try {
            for (const entry of readdirSync(ffmpegRoot, {withFileTypes: true})) {
                if (entry.isDirectory()) candidates.push(join(ffmpegRoot, entry.name, "bin"));
            }
        } catch {
        }
    }
    return candidates.find(directory =>
        existsSync(join(directory, executableName("ffmpeg", platform)))
        && existsSync(join(directory, executableName("ffprobe", platform))));
}

const bundledDirectories = new Map<string, string | null>();
function bundledMediaTool(tool: "ffmpeg" | "ffprobe") {
    for (const root of [join(applicationDirectory, "ffmpeg"), join(process.cwd(), "ffmpeg")]) {
        if (!bundledDirectories.has(root)) {
            bundledDirectories.set(root, findMediaToolDirectory(root) ?? null);
        }
        const directory = bundledDirectories.get(root);
        if (directory) return join(directory, executableName(tool));
    }
    return undefined;
}

/** 显式环境变量优先；未配置时复用项目目录里随附的 ffmpeg/ffprobe。 */
function directMediaTool(tool: "ffmpeg" | "ffprobe") {
    const explicit = tool === "ffmpeg"
        ? process.env.FFMPEG_PATH
        : process.env.FFPROBE_PATH || (process.env.FFMPEG_PATH
            ? join(dirname(process.env.FFMPEG_PATH), executableName("ffprobe"))
            : undefined);
    if (explicit && (tool === "ffmpeg" || existsSync(explicit))) return explicit;
    return bundledMediaTool(tool) ?? explicit;
}

const useWsl = (tool: "ffmpeg" | "ffprobe") => process.platform === "win32" && !directMediaTool(tool);

export function mediaToolPath(file: string, tool = "ffmpeg") {
    const absolute = resolve(file).replace(/\\/g, "/");
    return useWsl(tool === "ffprobe" ? "ffprobe" : "ffmpeg") ? absolute.replace(/^([a-zA-Z]):\//, (_, drive: string) => `/mnt/${drive.toLowerCase()}/`) : absolute;
}

/** Bounded, CPU-only subprocesses; WSL timeout also bounds the Linux child on shutdown. */
export async function runFrameTool(tool: "ffmpeg" | "ffprobe", args: string[], signal?: AbortSignal) {
    signal?.throwIfAborted();
    const wsl = useWsl(tool);
    const direct = directMediaTool(tool);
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

/** Run ffmpeg with a binary stdout pipe (e.g. audio output to `pipe:1`). */
export async function runMediaToolPipe(tool: "ffmpeg" | "ffprobe", args: string[], signal?: AbortSignal) {
    signal?.throwIfAborted();
    const wsl = useWsl(tool);
    const direct = directMediaTool(tool);
    const command = wsl ? "wsl.exe" : direct || tool;
    const commandArgs = wsl ? [...(process.env.H3_WSL_DISTRO ? ["-d", process.env.H3_WSL_DISTRO] : []), "-u", process.env.H3_WSL_USER || "h3", "--exec", "timeout", "-k", "3", "120", tool, ...args] : args;
    return new Promise<Buffer>((resolveRun, rejectRun) => {
        const child = spawn(command, commandArgs, {
            windowsHide: true,
            stdio: ["pipe", "pipe", "pipe"],
            timeout: 125_000
        });
        const chunks: Buffer[] = [];
        let size = 0, error = "", tooLarge = false;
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
            const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
            chunks.push(buffer);
            size += buffer.byteLength;
            if (size > 110 * 1024 * 1024) {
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
            else if (tooLarge) rejectRun(new Error("媒体文件不能超过 100 MB"));
            else if (code !== 0) rejectRun(new Error(`${tool} 媒体处理失败（${code}）：${error}`));
            else resolveRun(Buffer.concat(chunks));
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
    const scale = "scale=w=min(1920\\,iw):h=min(1920\\,ih):force_original_aspect_ratio=decrease";
    const frames: Array<{index: number; timestamp: number; bytes: Buffer}> = [];
    for (const index of indices) {
        // 单帧通过 stdout 管道导出：部分 Windows 环境下子进程 ffmpeg 直接写文件会返回 Permission denied。
        const bytes = await runMediaToolPipe("ffmpeg", [
            "-hide_banner", "-loglevel", "error", "-y", "-threads", "1", "-filter_threads", "1", "-protocol_whitelist", "file,pipe",
            "-i", mediaToolPath(source), "-map", "0:v:0", "-an", "-vf", `select=eq(n\\,${index}),${scale}`,
            "-fps_mode", "passthrough", "-frames:v", "1", "-f", "image2pipe", "-vcodec", "mjpeg", "-q:v", "2", "pipe:1"
        ], signal);
        if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes.length < 100) throw new Error("未能生成有效的抽帧图片");
        frames.push({index, timestamp: Math.round(Math.max(0, timestamps[index]! - timestamps[0]!) * 1000) / 1000, bytes});
    }
    const statistics = await runFrameTool("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-threads", "1", "-filter_threads", "1", "-protocol_whitelist", "file,pipe", "-i", mediaToolPath(source), "-map", "0:v:0", "-an", "-vf", `select=${select},${scale},signalstats,metadata=mode=print:file=-`, "-fps_mode", "passthrough", "-frames:v", String(indices.length), "-f", "null", "-"], signal);
    const stats = statistics.split(/frame:\d+/).slice(1).map(block => {
        const value = (key: string) => Number(block.match(new RegExp(`lavfi\\.signalstats\\.${key}=([\\d.]+)`))?.[1]);
        return {brightness: value("YAVG"), contrast: value("YHIGH") - value("YLOW")};
    });
    const middle = Math.floor(frames.length / 2);
    const preferred = frames.map((_, i) => i).filter(i => stats[i] && stats[i]!.brightness > 24 && stats[i]!.brightness < 230 && stats[i]!.contrast > 12)
        .sort((a, b) => Math.abs(a - middle) - Math.abs(b - middle))[0] ?? middle;
    return {duration, frames, posterIndex: frames[preferred]?.index};
}
