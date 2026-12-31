/**
 * 为本地开发准备与桌面运行包一致的 Windows FFmpeg（Gyan 9.1 essentials）。
 * 下载的压缩包经过 SHA256 校验，只解压 ffmpeg.exe 与 ffprobe.exe 到仓库根 ffmpeg/9.1/bin，
 * 供服务端 `findMediaToolDirectory` 直接发现。重复运行会跳过已就绪的文件。
 */
import {createHash} from "node:crypto";
import {spawnSync} from "node:child_process";
import {copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, writeFileSync} from "node:fs";
import {dirname, join, resolve} from "node:path";

const VERSION = "9.1";
const ARCHIVE_NAME = "ffmpeg-9.1-essentials_build.zip";
const DOWNLOAD_URL = `https://github.com/GyanD/codexffmpeg/releases/download/${VERSION}/${ARCHIVE_NAME}`;
const SHA256 = "B9BBBB3ACECE000CBEEC994F856649354E52C773807841E78908374B24D658FD";
const TOOLS = ["ffmpeg.exe", "ffprobe.exe"] as const;

const repoRoot = resolve(import.meta.dir, "..");
const targetDir = join(repoRoot, "ffmpeg", VERSION, "bin");
const cacheDir = join(repoRoot, ".cache", "ffmpeg");
const archivePath = join(cacheDir, ARCHIVE_NAME);
const expandedDir = join(cacheDir, `expanded-${VERSION}`);

async function sha256(file: string) {
    const hash = createHash("sha256");
    // 压缩包约 100 MB，分块读取避免一次性载入内存。
    for await (const chunk of Bun.file(file).stream()) hash.update(chunk);
    return hash.digest("hex").toUpperCase();
}

async function download(url: string, destination: string) {
    console.log(`下载 ${url}`);
    const response = await fetch(url, {redirect: "follow"});
    if (!response.ok) throw new Error(`下载失败（HTTP ${response.status}）：${url}`);
    const partial = `${destination}.partial`;
    await Bun.write(partial, response);
    const actual = await sha256(partial);
    if (actual !== SHA256) {
        rmSync(partial, {force: true});
        throw new Error(`SHA256 不匹配：期望 ${SHA256}，实际 ${actual}`);
    }
    renameSync(partial, destination);
}

function extract(destination: string) {
    if (process.platform === "win32") {
        const result = spawnSync("powershell.exe", [
            "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command",
            `Expand-Archive -LiteralPath '${archivePath.replace(/'/g, "''")}' -DestinationPath '${destination.replace(/'/g, "''")}' -Force`
        ], {stdio: "inherit"});
        if (result.status !== 0) throw new Error("解压 FFmpeg 压缩包失败");
        return;
    }
    const result = spawnSync("unzip", ["-oq", archivePath, "-d", destination], {stdio: "inherit"});
    if (result.status !== 0) throw new Error("解压 FFmpeg 压缩包失败（需要 unzip）");
}

function findFile(root: string, name: string): string | undefined {
    for (const entry of readdirSync(root, {withFileTypes: true})) {
        const path = join(root, entry.name);
        if (entry.isDirectory()) {
            const found = findFile(path, name);
            if (found) return found;
        } else if (entry.name.toLowerCase() === name) {
            return path;
        }
    }
    return undefined;
}

function verify(binary: string) {
    const result = spawnSync(binary, ["-version"], {encoding: "utf8"});
    if (result.status !== 0) throw new Error(`无法运行 ${binary}：${result.stderr || result.error?.message}`);
    return result.stdout.split(/\r?\n/)[0]?.trim() ?? "";
}

async function main() {
    if (process.platform !== "win32") {
        console.warn("此脚本只下载 Windows x64 版 FFmpeg；当前系统请使用系统包管理器安装 ffmpeg/ffprobe 并设置 FFMPEG_PATH、FFPROBE_PATH。");
        return;
    }
    const ready = TOOLS.every(tool => existsSync(join(targetDir, tool)));
    if (ready) {
        console.log(`FFmpeg ${VERSION} 已就绪：${targetDir}`);
        for (const tool of TOOLS) console.log(`  ${verify(join(targetDir, tool))}`);
        return;
    }

    mkdirSync(cacheDir, {recursive: true});
    if (existsSync(archivePath) && await sha256(archivePath) === SHA256) {
        console.log(`复用已校验的缓存：${archivePath}`);
    } else {
        // 桌面打包脚本会把同一压缩包缓存在 .cache/desktop/downloads，直接复用避免重复下载。
        const desktopCache = join(repoRoot, ".cache", "desktop", "downloads", ARCHIVE_NAME);
        if (existsSync(desktopCache) && await sha256(desktopCache) === SHA256) {
            console.log(`复用桌面构建缓存：${desktopCache}`);
            copyFileSync(desktopCache, archivePath);
        } else {
            await download(DOWNLOAD_URL, archivePath);
        }
    }

    rmSync(expandedDir, {recursive: true, force: true});
    extract(expandedDir);
    mkdirSync(targetDir, {recursive: true});
    for (const tool of TOOLS) {
        const source = findFile(expandedDir, tool);
        if (!source) throw new Error(`压缩包中缺少 ${tool}`);
        copyFileSync(source, join(targetDir, tool));
        console.log(`  ${verify(join(targetDir, tool))}`);
    }
    rmSync(expandedDir, {recursive: true, force: true});

    const size = TOOLS.reduce((total, tool) => total + statSync(join(targetDir, tool)).size, 0) / 1024 / 1024;
    console.log(`完成：${targetDir}（${size.toFixed(1)} MB，共 ${TOOLS.length} 个文件）`);
}

await main();
