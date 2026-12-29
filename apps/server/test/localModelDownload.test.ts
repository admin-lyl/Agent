import {afterEach, beforeEach, expect, test} from "bun:test";
import {createHash} from "node:crypto";
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {downloadFile, ownedPath} from "../src/modules/localModels/download";
import type {LocalModelFile} from "../src/modules/localModels/types";

let root: string;
let remote: ReturnType<typeof Bun.serve>;
const content = Buffer.from("model-fixture-".repeat(30_000));
const digest = createHash("sha256").update(content).digest("hex");
let ranges: string[];
let mode: "range" | "ignore" | "wrong-range" | "corrupt" | "slow";
beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "h3-local-download-"));
    ranges = [];
    mode = "range";
    remote = Bun.serve({
        port: 0, hostname: "127.0.0.1", fetch(request) {
            const range = request.headers.get("range") || "";
            ranges.push(range);
            const start = Number(/bytes=(\d+)-/.exec(range)?.[1] || 0);
            if (mode === "slow") {
                let timer: ReturnType<typeof setTimeout>;
                return new Response(new ReadableStream({
                    start(controller) {
                        controller.enqueue(content.subarray(0, 16000));
                        timer = setTimeout(() => {
                            controller.enqueue(content.subarray(16000));
                            controller.close();
                        }, 3000);
                    }, cancel() {
                        clearTimeout(timer);
                    }
                }));
            }
            if (mode === "ignore" || !range) return new Response(mode === "corrupt" ? Buffer.alloc(content.length) : content);
            return new Response(content.subarray(start), {
                status: 206,
                headers: {"Content-Range": `bytes ${mode === "wrong-range" ? start + 1 : start}-${content.length - 1}/${content.length}`}
            });
        }
    });
});
afterEach(() => {
    remote.stop(true);
    rmSync(root, {recursive: true, force: true});
});

function descriptor(): LocalModelFile {
    return {
        id: "test",
        name: "fixture",
        kind: "model",
        path: "models/fixture.safetensors",
        url: remote.url.toString(),
        bytes: content.length,
        sha256: digest
    };
}

const download = (signal = new AbortController().signal, progress = (_stage: string, _bytes: number) => {
}) => downloadFile(root, descriptor(), signal, progress, {allowHttp: true});

function partial(bytes: number) {
    mkdirSync(join(root, "models"), {recursive: true});
    writeFileSync(join(root, "models/fixture.safetensors.part"), content.subarray(0, bytes));
}

test("resumes a partial model at the exact byte and verifies before promoting it", async () => {
    partial(12345);
    await download();
    expect(ranges).toEqual(["bytes=12345-"]);
    expect(readFileSync(join(root, descriptor().path))).toEqual(content);
    expect(existsSync(join(root, descriptor().path + ".part"))).toBe(false);
    await download();
    expect(ranges).toHaveLength(1);
});

test("a server ignoring Range replaces the partial file instead of appending", async () => {
    mode = "ignore";
    partial(21000);
    await download();
    expect(readFileSync(join(root, descriptor().path))).toEqual(content);
});

test("pausing keeps written bytes; continuing resumes them without an automatic restart", async () => {
    mode = "slow";
    const abort = new AbortController();
    await expect(download(abort.signal, (stage, bytes) => {
        if (stage === "downloading" && bytes >= 16000) abort.abort(new Error("pause"));
    })).rejects.toThrow("pause");
    expect(existsSync(join(root, descriptor().path))).toBe(false);
    const size = statSync(join(root, descriptor().path + ".part")).size;
    expect(size).toBe(16000);
    mode = "range";
    await download();
    expect(ranges.at(-1)).toBe("bytes=16000-");
    expect(readFileSync(join(root, descriptor().path))).toEqual(content);
});

test("a full partial file is verified and committed without another network request", async () => {
    partial(content.length);
    await download();
    expect(ranges).toEqual([]);
    expect(readFileSync(join(root, descriptor().path))).toEqual(content);
});

test("wrong Content-Range cannot corrupt an existing partial file", async () => {
    partial(19000);
    mode = "wrong-range";
    await expect(download()).rejects.toThrow("续传范围");
    expect(readFileSync(join(root, descriptor().path + ".part"))).toEqual(content.subarray(0, 19000));
    expect(existsSync(join(root, descriptor().path))).toBe(false);
});

test("checksum failures never leave a usable model or executable", async () => {
    mode = "corrupt";
    await expect(download()).rejects.toThrow("SHA256");
    expect(existsSync(join(root, descriptor().path))).toBe(false);
    expect(existsSync(join(root, descriptor().path + ".part"))).toBe(false);
});

test("a corrupt completed file is repaired before it can be reused", async () => {
    mkdirSync(join(root, "models"));
    writeFileSync(join(root, descriptor().path), Buffer.alloc(content.length));
    await download();
    expect(ranges).toHaveLength(1);
    expect(readFileSync(join(root, descriptor().path))).toEqual(content);
});

test("paths cannot escape a model installation, including a Windows junction", async () => {
    expect(() => ownedPath(root, "../other/model.bin")).toThrow("超出");
    const outside = mkdtempSync(join(tmpdir(), "h3-model-outside-"));
    try {
        symlinkSync(outside, join(root, "models"), process.platform === "win32" ? "junction" : "dir");
        await expect(download()).rejects.toThrow("符号链接");
        expect(existsSync(join(outside, "fixture.safetensors.part"))).toBe(false);
    } finally {
        rmSync(join(root, "models"), {recursive: true, force: true});
        rmSync(outside, {recursive: true, force: true});
    }
});

test("production downloads reject clear-text URLs", async () => {
    await expect(downloadFile(root, descriptor(), new AbortController().signal, () => {
    })).rejects.toThrow("HTTPS");
    expect(ranges).toEqual([]);
});

test("a host returning short valid ranges keeps making progress beyond three responses", async () => {
    partial(1000);
    let requests = 0;
    const segmentedFetch = (async (_url: unknown, options?: RequestInit) => {
        requests++;
        const offset = Number(new Headers(options?.headers).get("Range")!.match(/\d+/)![0]);
        const end = Math.min(offset + 100_000, content.length);
        return new Response(content.subarray(offset, end), {
            status: 206,
            headers: {"Content-Range": `bytes ${offset}-${end - 1}/${content.length}`}
        });
    }) as typeof fetch;
    await downloadFile(root, descriptor(), new AbortController().signal, () => {
    }, {allowHttp: true, fetch: segmentedFetch});
    expect(requests).toBeGreaterThan(3);
    expect(readFileSync(join(root, descriptor().path))).toEqual(content);
});
