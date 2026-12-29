import {afterEach, expect, test} from "bun:test";
import {createServer} from "node:http";
import {mkdtempSync, readFileSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {startServer, type ServerRuntime} from "../../server/src/runtime";
import {installDesktopGuard} from "../src/security";

const directories: string[] = [];
const runtimes: ServerRuntime[] = [];
const remotes: ReturnType<typeof Bun.serve>[] = [];
const releaseRequests: Array<() => void> = [];

function directory() {
    const path = mkdtempSync(join(tmpdir(), "h3-desktop-regression-"));
    directories.push(path);
    return path;
}

function deferred() {
    let resolve!: () => void;
    const promise = new Promise<void>(done => {
        resolve = done;
    });
    return {promise, resolve};
}

async function boot(dataDirectory = directory()) {
    let origin = "";
    let token = "";
    const runtime = await startServer({
        dataDirectory, configure(app) {
            token = installDesktopGuard(app, () => origin);
        }
    });
    runtimes.push(runtime);
    origin = runtime.url;
    const session = await fetch(origin + "/desktop-session?token=" + token, {redirect: "manual"});
    const cookie = session.headers.get("set-cookie")!.split(";")[0]!;

    async function request(path: string, method = "GET", body?: unknown, signal?: AbortSignal) {
        return fetch(origin + path, {
            method,
            headers: {cookie, origin, "Content-Type": "application/json"},
            body: body === undefined ? undefined : JSON.stringify(body),
            signal
        });
    }

    async function api(path: string, method = "GET", body?: unknown) {
        if (method === 'PUT' && /^\/api\/canvases\/[^/]+$/.test(path)) {
            const row = runtime.database.query('SELECT file FROM canvases WHERE id=?').get(path.split('/').at(-1)!) as {file: string};
            const stored = JSON.parse(readFileSync(row.file, 'utf8'));
            body = {...body as object, commandId: crypto.randomUUID(), expectedDocumentRevision: stored.meta?.writeCommit?.documentRevision || 0};
        }
        const response = await request(path, method, body);
        const payload = await response.json();
        if (!response.ok) throw new Error(JSON.stringify(payload));
        return payload.data;
    }

    return {runtime, api, request};
}

afterEach(async () => {
    for (const release of releaseRequests.splice(0)) release();
    for (const remote of remotes.splice(0)) await remote.stop(true);
    for (const runtime of runtimes.splice(0)) {
        // Reset only records in this test's temporary database after failed assertions.
        try {
            runtime.database.exec("UPDATE model_jobs SET status='detached'");
        } catch { /* Already closed. */
        }
        for (let attempt = 0; ; attempt++) {
            try {
                await runtime.close();
                break;
            } catch (error) {
                if (attempt >= 100) throw error;
                await new Promise(resolve => setTimeout(resolve, 10));
            }
        }
    }
    for (const path of directories.splice(0)) rmSync(path, {recursive: true, force: true});
});

test("drafts and recent directories survive a desktop restart on a different port, including deletion", async () => {
    const path = directory();
    const first = await boot(path);
    const draftKey = "h3-creation-draft-v1";
    const directoriesKey = "h3-recent-save-directories-v1";
    const layoutKey = "h3-home-layout-v1";
    const entryKey = "h3-studio-entry-v1";
    const entry = {
        version: 1,
        mode: "canvas",
        creation: {requestId: crypto.randomUUID(), name: "待打开画布", directory: path}
    };
    const collapsedLayout = {version: 1, sidebarCollapsed: true};
    const draft = {
        version: 1,
        draftId: "restart-test",
        prompt: "重启后继续创作",
        textMode: "rules",
        textModelId: "",
        saveDirectory: join(path, "workspace"),
        storyboard: {
            duration: 15,
            shotCount: 3,
            ratio: '16:9',
            style: '电影感',
            pace: '标准',
            audioPlan: {bgm: '编辑后的声音方案', ambience: '', voice: '', subtitleStyle: ''},
            editedFields: [],
            automaticVisualRuleTokens: []
        }
    };
    const recent = [join(path, "workspace"), join(path, "another-workspace")];
    await first.api("/api/ui-state/" + draftKey, "PUT", {value: draft});
    await first.api("/api/ui-state/" + directoriesKey, "PUT", {value: recent});
    await first.api("/api/ui-state/" + layoutKey, "PUT", {value: collapsedLayout});
    await first.api("/api/ui-state/" + entryKey, "PUT", {value: entry});
    expect((await fetch(first.runtime.url + "/api/ui-state")).status).toBe(403);
    expect((await first.request("/api/ui-state/defaultModel.text", "PUT", {value: "overwritten"})).status).toBe(400);
    expect((await first.request("/api/ui-state/" + directoriesKey, "PUT", {value: [123]})).status).toBe(400);
    expect((await first.request("/api/ui-state/" + layoutKey, "PUT", {
        value: {
            version: 1,
            sidebarCollapsed: "false"
        }
    })).status).toBe(400);
    expect((await first.request("/api/ui-state/" + layoutKey, "PUT", {
        value: {
            ...collapsedLayout,
            unexpected: true
        }
    })).status).toBe(400);
    expect((await first.request("/api/ui-state/" + draftKey, "PUT", {
        value: {
            ...draft,
            prompt: "x".repeat(150_000)
        }
    })).status).toBe(413);
    const previousPort = first.runtime.port;
    await first.runtime.close();
    const blocker = createServer();
    await new Promise<void>(resolve => blocker.listen(previousPort, "127.0.0.1", resolve));
    try {
        const second = await boot(path);
        expect(second.runtime.port).not.toBe(previousPort);
        expect(await second.api("/api/ui-state")).toEqual({
            [draftKey]: draft,
            [directoriesKey]: recent,
            [layoutKey]: collapsedLayout,
            [entryKey]: entry
        });
        await second.api("/api/ui-state/" + draftKey, "PUT", {value: null});
        await second.api("/api/ui-state/" + layoutKey, "PUT", {value: {version: 1, sidebarCollapsed: false}});
        await second.api("/api/ui-state/" + entryKey, "PUT", {value: {...entry, creation: null}});
        await second.runtime.close();
        const third = await boot(path);
        expect(await third.api("/api/ui-state")).toEqual({
            [draftKey]: null,
            [directoriesKey]: recent,
            [layoutKey]: {version: 1, sidebarCollapsed: false},
            [entryKey]: {...entry, creation: null}
        });
    } finally {
        await new Promise<void>(resolve => blocker.close(() => resolve()));
    }
});

test("a standalone media job blocks shutdown until it is completed or explicitly detached", async () => {
    const remote = Bun.serve({port: 0, fetch: () => Response.json({prompt_id: "isolated-image-job"})});
    remotes.push(remote);
    const selectedDirectory = directory();
    const {runtime, api} = await boot();
    await api("/api/workspace", "PUT", {root: selectedDirectory});
    const provider = await api("/api/settings/providers", "POST", {
        name: "Local test", baseUrl: `http://127.0.0.1:${remote.port}`, authType: "none", location: "local",
        models: [{
            displayName: "Image",
            modelKey: "test.safetensors",
            routes: [{taskType: "image", adapterType: "comfyui-checkpoint-image"}]
        }],
    });
    const project = await api("/api/projects", "POST", {name: "Exit protection test"});
    await api(`/api/canvases/${project.firstCanvas.id}`, "PUT", {
        nodes: [{id: "image-node", type: "imageGeneration", position: {x: 0, y: 0}, data: {label: "Image"}}],
        edges: [], viewport: {x: 0, y: 0, zoom: 1},
    });
    const job = await api("/api/model/jobs", "POST", {
        clientRequestId: "standalone-image-request", taskType: "image", modelId: provider.models[0].id,
        projectId: project.id, canvasId: project.firstCanvas.id, nodeId: "image-node", prompt: "Local mock only",
    });
    expect(job.status).toBe("running");
    expect(runtime.app.locals.hasActiveTasks()).toBe(true);
    await expect(runtime.close()).rejects.toThrow("仍有生成");
    for (const status of ["submitting", "running", "checking", "materializing", "output_pending", "submission_unknown"]) {
        runtime.database.query("UPDATE model_jobs SET status=? WHERE id=?").run(status, job.jobId);
        expect(runtime.app.locals.hasActiveTasks()).toBe(true);
    }
    expect((await api(`/api/model/jobs/${job.jobId}/cancel`, "POST", {})).status).toBe("detached");
    expect(runtime.app.locals.hasActiveTasks()).toBe(false);
    for (const status of ["succeeded", "failed", "cancelled", "detached"]) {
        runtime.database.query("UPDATE model_jobs SET status=? WHERE id=?").run(status, job.jobId);
        expect(runtime.app.locals.hasActiveTasks()).toBe(false);
    }
    expect(runtime.app.locals.beginShutdown()).toBe(true);
    const denied = await fetch(runtime.url + "/api/ui-state");
    expect(denied.status).toBe(403);
    // Authenticated requests are also refused after the atomic shutdown gate is set.
    await expect(api("/api/projects", "POST", {name: "Too late"})).rejects.toThrow("应用正在退出");
    await runtime.close();
});

test("a disconnected text request remains active until its asynchronous handler settles", async () => {
    const accepted = deferred();
    const release = deferred();
    releaseRequests.push(release.resolve);
    const remote = Bun.serve({
        port: 0, async fetch(request) {
            await request.text();
            accepted.resolve();
            await release.promise;
            return Response.json({choices: [{message: {content: JSON.stringify({detected: {title: "Test"}})}}]});
        }
    });
    remotes.push(remote);
    const {runtime, api, request} = await boot();
    const provider = await api("/api/settings/providers", "POST", {
        name: "Text test", baseUrl: `http://127.0.0.1:${remote.port}`, authType: "none", location: "local",
        models: [{displayName: "Text", modelKey: "test", routes: [{taskType: "text", adapterType: "openai-chat"}]}],
    });
    const controller = new AbortController();
    const response = request("/api/storyboard/analyze", "POST", {
        prompt: "测试分镜",
        textMode: "model",
        textModelId: provider.models[0].id
    }, controller.signal).catch(() => undefined);
    await accepted.promise;
    controller.abort();
    await response;
    expect(runtime.app.locals.hasActiveTasks()).toBe(true);
    await expect(runtime.close()).rejects.toThrow("仍有生成");
    release.resolve();
    for (let attempt = 0; runtime.app.locals.hasActiveTasks() && attempt < 100; attempt++) await new Promise(resolve => setTimeout(resolve, 10));
    expect(runtime.app.locals.hasActiveTasks()).toBe(false);
    await runtime.close();
});

test("provider edits and connection probes keep the masked custom authentication header", async () => {
    const received: Array<string | null> = [];
    const remote = Bun.serve({
        port: 0, fetch(request) {
            received.push(request.headers.get("x-custom-token"));
            return Response.json({data: [{id: "test-model"}]});
        }
    });
    remotes.push(remote);
    const {api} = await boot();
    const provider = await api("/api/settings/providers", "POST", {
        name: "Masked header test",
        baseUrl: `http://127.0.0.1:${remote.port}`,
        authType: "none",
        location: "local",
        headers: {"X-Custom-Token": "test-only-secret"},
    });
    expect(provider.headers["X-Custom-Token"]).toBe("••••••");
    await api(`/api/settings/providers/${provider.id}`, "PUT", {...provider, name: "Renamed"});
    await api("/api/settings/providers/probe", "POST", {
        providerId: provider.id,
        adapterType: "openai-chat",
        modelKey: "test-model"
    });
    expect(received).toEqual(["test-only-secret"]);
});
