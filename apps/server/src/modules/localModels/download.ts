import {createHash} from "node:crypto";
import {createReadStream, existsSync, lstatSync, mkdirSync, statSync, unlinkSync} from "node:fs";
import {open, rename} from "node:fs/promises";
import {dirname, isAbsolute, relative, resolve} from "node:path";
import type {LocalModelFile} from "./types";

export function ownedPath(root: string, path: string) {
    const absoluteRoot = resolve(root), target = resolve(root, path), rel = relative(absoluteRoot, target);
    if (!rel || rel === ".." || rel.startsWith("..\\") || rel.startsWith("../") || isAbsolute(rel)) throw new Error("模型文件路径超出安装目录");
    let current = target;
    while (current !== dirname(absoluteRoot)) {
        if (existsSync(current) && lstatSync(current).isSymbolicLink()) throw new Error("模型目录中存在符号链接，请选择独立目录");
        if (current === absoluteRoot) break;
        current = dirname(current);
    }
    return target;
}

export async function verifyFile(path: string, file: Pick<LocalModelFile, "bytes" | "sha256">, signal: AbortSignal, progress?: (bytes: number) => void) {
    signal.throwIfAborted();
    if (!existsSync(path) || statSync(path).size !== file.bytes) return false;
    const hash = createHash("sha256");
    let read = 0;
    for await (const chunk of createReadStream(path, {highWaterMark: 4 * 1024 * 1024, signal})) {
        signal.throwIfAborted();
        hash.update(chunk);
        read += chunk.length;
        progress?.(read);
    }
    return hash.digest("hex") === file.sha256;
}

export type DownloadProgress = (stage: "downloading" | "verifying", bytes: number) => void;

/** Resumes immutable, checksummed files. A Range-ignoring response replaces the
 * partial file; a malformed Content-Range never gets appended. */
export async function downloadFile(root: string, file: LocalModelFile, signal: AbortSignal, progress: DownloadProgress, options: {
    fetch?: typeof fetch;
    allowHttp?: boolean
} = {}) {
    const target = ownedPath(root, file.path), partial = ownedPath(root, file.path + ".part");
    if (!/^https:\/\//.test(file.url) && !(options.allowHttp && /^http:\/\/127\.0\.0\.1[:/]/.test(file.url))) throw new Error("下载地址必须使用 HTTPS");
    if (await verifyFile(target, file, signal, bytes => progress("verifying", bytes))) {
        progress("downloading", file.bytes);
        return;
    }
    if (existsSync(target)) unlinkSync(ownedPath(root, file.path));
    mkdirSync(dirname(target), {recursive: true});
    let lastError: unknown;
    for (let attempt = 0; attempt < 3; attempt++) {
        signal.throwIfAborted();
        let offset = existsSync(partial) ? statSync(partial).size : 0;
        if (offset > file.bytes) {
            unlinkSync(ownedPath(root, file.path + ".part"));
            offset = 0;
        }
        const startingOffset = offset;
        const timeout = new AbortController();
        let timer: ReturnType<typeof setTimeout>;
        const heartbeat = () => {
            clearTimeout(timer);
            timer = setTimeout(() => timeout.abort(new Error("下载长时间无响应，已保留进度，请重试")), 45_000);
        };
        try {
            if (offset < file.bytes) {
                heartbeat();
                const response = await (options.fetch || fetch)(file.url, {
                    headers: {"Accept-Encoding": "identity", ...(offset ? {Range: `bytes=${offset}-`} : {})},
                    signal: AbortSignal.any([signal, timeout.signal])
                });
                if (!response.ok || !response.body) throw new Error(`下载失败：HTTP ${response.status}，可暂停后重试`);
                if (!options.allowHttp && !response.url.startsWith("https://")) {
                    await response.body.cancel();
                    throw new Error("下载被重定向到不安全地址");
                }
                if (response.status === 206) {
                    const range = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(response.headers.get("content-range") || "");
                    if (!range || Number(range[1]) !== offset || Number(range[3]) !== file.bytes || Number(range[2]) < offset || Number(range[2]) >= file.bytes) {
                        await response.body.cancel();
                        throw new Error("下载服务器返回了错误的续传范围，请稍后重试");
                    }
                } else if (response.status === 200) offset = 0;
                else {
                    await response.body.cancel();
                    throw new Error(`下载响应不受支持：HTTP ${response.status}`);
                }
                ownedPath(root, file.path + ".part");
                const output = await open(partial, offset ? "a" : "w");
                try {
                    for await (const chunk of response.body) {
                        signal.throwIfAborted();
                        heartbeat();
                        if (offset + chunk.length > file.bytes) throw new Error("下载文件超过预期大小，已停止接收");
                        let written = 0;
                        while (written < chunk.length) {
                            const result = await output.write(chunk, written, chunk.length - written);
                            if (!result.bytesWritten) throw new Error("无法写入模型文件，请检查磁盘空间");
                            written += result.bytesWritten;
                        }
                        offset += chunk.length;
                        progress("downloading", offset);
                    }
                    await output.sync();
                } finally {
                    await output.close();
                }
            }
            clearTimeout(timer!);
            if (offset !== file.bytes) throw new Error("下载未完成，已保留进度，请重试");
            if (!await verifyFile(partial, file, signal, bytes => progress("verifying", bytes))) {
                unlinkSync(ownedPath(root, file.path + ".part"));
                throw new Error("文件 SHA256 校验失败，已丢弃损坏的分片，请重试");
            }
            signal.throwIfAborted();
            await rename(ownedPath(root, file.path + ".part"), ownedPath(root, file.path));
            progress("downloading", file.bytes);
            return;
        } catch (error) {
            signal.throwIfAborted();
            lastError = error;
            // Large model hosts may end a response after a fixed byte quota. As long
            // as durable progress was made, continue automatically from those bytes.
            // Repeated failures at the same byte still stop after three attempts.
            if (existsSync(partial) && statSync(partial).size > startingOffset && statSync(partial).size < file.bytes) attempt = -1;
            if (attempt < 2) await new Promise<void>((done, fail) => {
                const stop = () => {
                    clearTimeout(delay);
                    fail(signal.reason);
                };
                const delay = setTimeout(() => {
                    signal.removeEventListener("abort", stop);
                    done();
                }, 500 * 2 ** attempt);
                signal.addEventListener("abort", stop, {once: true});
            });
        } finally {
            clearTimeout(timer!);
        }
    }
    throw lastError;
}
