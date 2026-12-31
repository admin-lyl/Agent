import assert from "node:assert/strict";
import {
    copyFileSync,
    existsSync,
    linkSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    realpathSync,
    statSync,
    writeFileSync
} from "node:fs";
import {basename, dirname, join, resolve} from "node:path";
import {startServer} from "../../server/src/runtime";
import {downloadFile, ownedPath} from "../../server/src/modules/localModels/download";
import {capture} from "../../server/src/modules/localModels/hardware";
import type {LocalModelInstallation} from "../../server/src/modules/localModels/types";

// Explicit opt-in real-runtime verification. Uses a new isolated database, never
// the developer's projects or API keys. Weights stay in place; same-volume test
// hardlinks are read and SHA256-verified by the normal installer. No model URL is
// fetched if a supplied offline source is missing.
const [cacheInput, weightsInput, ...flags] = process.argv.slice(2);
if (!cacheInput || !weightsInput) throw new Error("Usage: local-model-smoke.ts <verified archive cache> <H3 HiFi weight directory> [--generate] [--reuse <previous isolated test directory>]");
const repo = resolve(import.meta.dir, "../../..");
const reuseIndex = flags.indexOf("--reuse");
let root: string;
if (reuseIndex >= 0) {
    assert(flags[reuseIndex + 1], "--reuse requires a previous isolated test directory");
    root = realpathSync(resolve(flags[reuseIndex + 1]!));
    assert.equal(dirname(root).toLowerCase(), realpathSync(join(repo, "build/desktop")).toLowerCase());
    assert(/^local-model-smoke-[a-z0-9]+$/i.test(basename(root)), "Refusing a non-smoke directory");
    const previous = JSON.parse(readFileSync(join(root, "result.json"), "utf8"));
    assert.equal(previous.realRuntime, true);
    assert.equal(resolve(previous.root).toLowerCase(), root.toLowerCase());
    copyFileSync(join(root, "result.json"), join(root, `result-${previous.startedAt}.json`));
} else root = mkdtempSync(join(repo, "build/desktop/local-model-smoke-"));
const dataDirectory = join(root, "本地模型 data");
const cache = resolve(cacheInput), weights = resolve(weightsInput);
const startedAt = Date.now();
const generate = flags.includes("--generate");
if (process.platform !== "win32") throw new Error("This smoke test exercises the Windows runtime");
delete process.env.H3_BASE_URL;
delete process.env.H3_STORYBOARD_URL;
delete process.env.H3_MIN_RAM_BYTES;
process.env.PATH = `${process.env.SystemRoot}\\System32;${process.env.SystemRoot}`;
const mediaRoot = resolve(repo, ".cache/desktop/runtime/ffmpeg/9.1");
process.env.FFMPEG_PATH = join(mediaRoot, "ffmpeg.exe");
process.env.FFPROBE_PATH = join(mediaRoot, "ffprobe.exe");
console.info("LOCAL_MODEL_SMOKE", root);
const runtime = await startServer({
    dataDirectory, localModels: {
        download: async (directory, file, signal, progress) => {
            const relativeModel = file.path.split("/models/").pop()!;
            const source = file.kind === "model" ? join(weights, relativeModel) : join(cache, basename(file.path));
            assert(existsSync(source), "Missing offline test source: " + source);
            assert.equal(statSync(source).size, file.bytes, "Offline source has wrong size: " + source);
            const target = ownedPath(directory, file.path);
            mkdirSync(dirname(target), {recursive: true});
            if (!existsSync(target)) linkSync(source, target);
            // Verification uses the actual production path, with network explicitly
            // forbidden for this fixture so a mismatch cannot trigger a huge download.
            await downloadFile(directory, file, signal, progress, {
                fetch: (async () => {
                    throw new Error("Offline fixture checksum mismatch; refusing network download");
                }) as typeof fetch
            });
        },
    }
});
let current: LocalModelInstallation | undefined;
let jobId = "";
const report: Record<string, unknown> = {
    startedAt,
    root,
    realRuntime: true,
    generate,
    offlineWeights: true,
    passed: false
};

async function api(path: string, body?: unknown, method = body === undefined ? "GET" : "POST") {
    if (method === 'PUT' && /^\/api\/canvases\/[^/]+$/.test(path)) {
        const current = await fetch(runtime.url + path, {headers: {'X-Canvas-Commands': '1'}}).then(response => response.json());
        body = {...body as object, commandId: crypto.randomUUID(), expectedDocumentRevision: current.data.meta?.writeCommit?.documentRevision || 0};
    }
    const response = await fetch(runtime.url + path, {
        method,
        headers: {"Content-Type": "application/json"},
        body: body === undefined ? undefined : JSON.stringify(body)
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.message);
    return result.data;
}

async function waitFor(phase: string, timeoutMs: number) {
    const until = Date.now() + timeoutMs;
    let printed = 0;
    while (Date.now() < until) {
        current = (await api("/api/local-models")).installations[0];
        if (current?.phase === phase) return current!;
        if (current?.phase === "failed") throw new Error(current.error);
        if (Date.now() - printed > 20_000) {
            console.info(current?.phase, current?.message, `${((current?.completedBytes || 0) / 1024 ** 3).toFixed(1)} GiB`);
            printed = Date.now();
        }
        await Bun.sleep(1000);
    }
    throw new Error(`Timed out waiting for ${phase}`);
}

try {
    report.hardware = await api("/api/local-models/check", {directory: dataDirectory});
    await api("/api/local-models/h3-hifi-windows/install", {directory: dataDirectory});
    const installed = await waitFor("installed", 30 * 60_000);
    assert(installed.installed);
    await api("/api/local-models/h3-hifi-windows/start", {});
    const running = await waitFor("running", 4 * 60_000);
    report.installation = running;
    report.health = await (await fetch(running.baseUrl + "/system_stats")).json();
    assert(running.modelId);
    console.info("REAL H3 SERVICE READY", running.baseUrl);
    if (generate) {
        const project = await api("/api/projects", {name: "第二版真实 H3 验收", directory: dataDirectory});
        const nodeId = "local-h3-smoke";
        await api(`/api/canvases/${project.firstCanvas.id}`, {
            nodes: [{
                id: nodeId,
                type: "videoGeneration",
                position: {x: 80, y: 80},
                data: {
                    label: "H3 验收",
                    videoPrompt: "A small red paper boat gently floating on calm water, morning light, locked camera, no text",
                    modelId: running.modelId,
                    targetDuration: 5,
                    params: {duration: 5, ratio: "16:9", fps: 24}
                }
            }], edges: [], viewport: {x: 0, y: 0, zoom: 1}
        }, "PUT");
        const job = await api("/api/model/jobs", {
            clientRequestId: crypto.randomUUID(),
            taskType: "video",
            modelId: running.modelId,
            projectId: project.id,
            canvasId: project.firstCanvas.id,
            nodeId,
            prompt: "A small red paper boat gently floating on calm water, morning light, locked camera, no text",
            params: {duration: 5, ratio: "16:9", fps: 24, seed: 42}
        });
        jobId = job.jobId;
        const until = Date.now() + 30 * 60_000;
        let done: any;
        while (Date.now() < until) {
            done = await api(`/api/model/jobs/${jobId}`);
            if (["failed", "submission_unknown"].includes(done.status)) throw new Error(done.error);
            if (done.status === "succeeded") break;
            console.info("REAL GENERATION", done.status);
            await Bun.sleep(15_000);
        }
        assert.equal(done?.status, "succeeded");
        report.job = done;
        const source = join(root, "real-h3-source.mp4");
        const response = await fetch(runtime.url + done.assets[0].url);
        assert(response.ok);
        await Bun.write(source, response);
        const output = join(root, "real-h3-export.mp4");
        await capture(process.env.FFMPEG_PATH!, ["-y", "-hide_banner", "-loglevel", "error", "-i", source, "-t", "5", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", output], 120_000);
        report.export = JSON.parse(await capture(process.env.FFPROBE_PATH!, ["-v", "error", "-show_streams", "-show_format", "-of", "json", output]));
        assert(statSync(output).size > 1000);
        report.output = output;
    }
    await api("/api/local-models/h3-hifi-windows/stop", {});
    assert.equal((await api("/api/local-models")).installations[0].phase, "stopped");
    report.passed = true;
} catch (error) {
    report.error = error instanceof Error ? error.message : String(error);
    process.exitCode = 1;
    console.error(report.error);
} finally {
    try {
        report.logs = (await api("/api/local-models/h3-hifi-windows/logs")).text;
    } catch {
    }
    if (jobId) {
        try {
            await api(`/api/model/jobs/${jobId}/cancel`, {});
        } catch {
        }
    }
    try {
        await runtime.close();
    } catch (error) {
        report.shutdownError = String(error);
        process.exitCode = 1;
    }
    report.finishedAt = Date.now();
    writeFileSync(join(root, "result.json"), JSON.stringify(report, null, 2));
    console.info("LOCAL_MODEL_RESULT", join(root, "result.json"));
}
