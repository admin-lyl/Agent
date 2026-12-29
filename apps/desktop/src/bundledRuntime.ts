import {existsSync, readFileSync} from "node:fs";
import {resolve, relative, isAbsolute} from "node:path";

export function configureBundledRuntime(directory: string, env: NodeJS.ProcessEnv = process.env) {
    const manifestPath = resolve(directory, "runtime.json");
    if (!existsSync(manifestPath)) return false;
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
        platform: string; arch: string;
        ffmpeg: { executable: string; probe: string };
        webview2: { directory: string };
    };
    if (manifest.platform !== process.platform || manifest.arch !== process.arch) throw new Error("桌面运行依赖与当前系统不匹配，请重新安装对应版本");
    const bundledPath = (path: string) => {
        const target = resolve(directory, path);
        const child = relative(directory, target);
        if (isAbsolute(child) || child === ".." || child.startsWith("..\\") || child.startsWith("../") || !existsSync(target)) throw new Error("安装包中的运行依赖缺失，请重新安装应用");
        return target;
    };
    // These must be set before importing Electrobun or initializing the server.
    // Explicit media overrides remain available for development/debugging.
    if (!env.FFMPEG_PATH) {
        env.FFMPEG_PATH = bundledPath(manifest.ffmpeg.executable);
        env.FFPROBE_PATH ||= bundledPath(manifest.ffmpeg.probe);
    }
    const browser = bundledPath(manifest.webview2.directory);
    bundledPath(manifest.webview2.directory + "/msedgewebview2.exe");
    env.WEBVIEW2_BROWSER_EXECUTABLE_FOLDER = browser;
    return true;
}
