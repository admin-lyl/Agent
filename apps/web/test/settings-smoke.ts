// Run after `bun run build`: bun apps/web/test/settings-smoke.ts
// Uses an isolated database, local fixture services and a fresh headless Edge profile.
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {dirname, join, resolve} from "node:path";
import {preview, type PreviewServer, type ProxyOptions} from "vite";
import {startServer, type ServerRuntime} from "../../server/src/runtime";
import {connectionPresets} from "../../server/src/modules/models/modelPresets";
import {installDesktopGuard} from "../../desktop/src/security";
import config from "../vite.config.ts";

const root = resolve(import.meta.dir, "../../..");
const artifactDirectory = resolve(root, ".cache/model-settings-validation");
const directory = mkdtempSync(join(tmpdir(), "xiaof-settings-ui-"));
const edge = process.env.EDGE_EXECUTABLE || "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
assert(existsSync(edge), "Set EDGE_EXECUTABLE to a Chromium-compatible browser");
assert(existsSync(resolve(root, "build/web/index.html")), "Build the web app first");
mkdirSync(artifactDirectory, {recursive: true});
let generated = 0, downloads = 0, inspections = 0, nativeSelections = 0, denied = false, offlineOllama = false;
let runtime: ServerRuntime | undefined, desktopRuntime: ServerRuntime | undefined, web: PreviewServer | undefined;
let browser: ReturnType<typeof spawn> | undefined, socket: WebSocket | undefined;
const errors: string[] = [], passed: string[] = [];
const modelIds = ["ui-text", "ui-image", "ui-video", "ui-extra-text"];
const qwenSecret = "isolated-qwen-ui-key";
const mock = Bun.serve({
    hostname: "127.0.0.1", port: 0, fetch(request) {
        const path = new URL(request.url).pathname;
        if (request.method !== "GET") {
            generated++;
            return Response.json({error: "Unexpected generation"}, {status: 400});
        }
        if (path.startsWith('/h3-public/')) {
            if (path.endsWith('/health')) return Response.json({ok: true, service: 'H3 LongVideo Plus'});
            if (request.headers.get('authorization') !== 'Bearer isolated-h3-ui-key') return Response.json({error: 'Invalid key'}, {status: 401});
            if (path.endsWith('/api/defaults')) return Response.json({settings: {quantization: 'fp8', fps: 24}});
        }
        if (path.startsWith('/protected-qwen/') && request.headers.get('authorization') !== `Bearer ${qwenSecret}`) return Response.json({error: 'Access key required'}, {status: 401});
        if (offlineOllama && path.includes('/ollama/')) return Response.json({error: {message: 'Fixture service offline'}}, {status: 503});
        if (path.endsWith("/models")) return Response.json({data: modelIds.map(id => ({id}))});
        if (path.endsWith("/api/config")) return Response.json({model: "qwen"});
        if (path.endsWith("/system_stats")) return Response.json({system: {comfyui_version: "fixture"}});
        if (path.endsWith("/object_info")) return Response.json({
            CheckpointLoaderSimple: {input: {required: {ckpt_name: [["ui-image", "ui-image-extra"]]}}},
            CLIPTextEncode: {},
            EmptyLatentImage: {},
            KSampler: {},
            VAEDecode: {},
            SaveImage: {}
        });
        return Response.json({error: "Fixture endpoint unavailable"}, {status: 404});
    }
});
const originalUrls = connectionPresets.map(item => item.baseUrl);
for (const preset of connectionPresets) preset.baseUrl = `${mock.url}${preset.id}/v1`;

async function createRuntime(desktop = false) {
    const dataDirectory = join(directory, desktop ? "desktop" : "web");
    let origin = "", token = "";
    const result = await startServer({
        dataDirectory, webDirectory: resolve(root, "build/web"),
        configure(app) {
            // Exercise the browser fallback without opening a real Windows folder dialog in a headless test.
            app.post('/api/workspace/directory-picker', (_req, res) => res.json({available: false}));
            if (desktop) {
                token = installDesktopGuard(app, () => origin);
                app.post("/api/desktop/choose-directory", (_req, res) => {
                    nativeSelections++;
                    res.json({path: directory});
                });
            }
            app.use("/api/local-models", (_req, res, next) => {
                if (denied) res.status(403).json({
                    code: 403,
                    errorCode: "LOCAL_MODEL_ACCESS_DENIED",
                    message: "本地模型管理仅允许从本机应用访问"
                });
                else next();
            });
        },
        localModels: {
            inspect: async () => {
                inspections++;
                return {
                    platform: "win32",
                    arch: "x64",
                    release: "10.0.22631",
                    ramTotal: 64 * 1024 ** 3,
                    ramFree: 32 * 1024 ** 3,
                    gpus: [{
                        index: 0,
                        name: "Fixture NVIDIA GPU",
                        vramBytes: 24 * 1024 ** 3,
                        driver: "610.60",
                        computeCapability: 8.9
                    }],
                    storage: {path: directory, freeBytes: 512 * 1024 ** 3, totalBytes: 1024 ** 4},
                    warnings: [],
                    checkedAt: Date.now(),
                };
            },
            download: async () => {
                downloads++;
                throw new Error("Smoke tests must not download models");
            },
        },
    });
    origin = result.url;
    result.database.query("INSERT OR REPLACE INTO settings(key,value) VALUES ('modelSetupV1','1')").run();
    return {result, token};
}

const pending = new Map<number, {
    resolve: (value: any) => void;
    reject: (error: Error) => void;
    timer: ReturnType<typeof setTimeout>
}>();
let nextId = 0;

function send(method: string, params: Record<string, unknown> = {}): Promise<any> {
    return new Promise((resolve, reject) => {
        const id = ++nextId;
        const timer = setTimeout(() => {
            pending.delete(id);
            reject(new Error(`CDP timeout: ${method}`));
        }, 15000);
        pending.set(id, {resolve, reject, timer});
        socket!.send(JSON.stringify({id, method, params}));
    });
}

async function evaluate(expression: string) {
    const result = await send("Runtime.evaluate", {expression, awaitPromise: true, returnByValue: true});
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result?.value;
}

async function until(expression: string, message: string) {
    for (let attempt = 0; attempt < 120; attempt++) {
        if (await evaluate(expression)) return;
        await Bun.sleep(100);
    }
    throw new Error(message + ": " + await evaluate("document.body.innerText.slice(-5000)"));
}

const visible = (selector: string) => `[...document.querySelectorAll(${JSON.stringify(selector)})].find(item => item.getClientRects().length)`;

async function click(label: string, scope = ".settingsDialog") {
    const target = `[...document.querySelectorAll(${JSON.stringify(scope + " button")})].find(item => item.getClientRects().length && item.textContent.trim() === ${JSON.stringify(label)})`;
    await until(`!!(${target}) && !(${target}).disabled`, "Button unavailable: " + label);
    await evaluate(`(${target}).click()`);
}

async function fill(selector: string, value: string) {
    await until(`!!(${visible(selector)}) && !(${visible(selector)}).disabled`, "Input unavailable: " + selector);
    await evaluate(`(() => { const input = ${visible(selector)}; input.focus(); input.value = ${JSON.stringify(value)}; input.dispatchEvent(new Event('input', { bubbles: true })); })()`);
}

async function screenshot(name: string) {
    const image = await send("Page.captureScreenshot", {format: "png"});
    writeFileSync(join(artifactDirectory, name + ".png"), Buffer.from(image.data, "base64"));
}

async function openSettings(category = "文本模型") {
    await until(`!!(${visible(".moreButton")}) && !document.querySelector('.appShell').inert`, "Home did not initialize");
    await click("更多", "body");
    await click("设置", ".moreMenu");
    await selectCategory(category);
}

async function selectCategory(category: string) {
    await click(category, ".settingsNav");
    await until(`${visible(".settingsTopbar h2")}?.textContent === ${JSON.stringify(category)}`, "Wrong settings category");
}

async function returned(category: string) {
    await until(`!(${visible(".modelSetupDialog")}) && ${visible(".settingsTopbar h2")}?.textContent === ${JSON.stringify(category)}`, "Did not return to original settings category");
}

async function chooseModel(modelId: string) {
    await click("读取模型", ".modelSetupDialog");
    await until(`!!(${visible('.setupModelRow .el-select__wrapper')}) && !(${visible('.setupModelRow .el-select__wrapper')}).classList.contains('is-disabled')`, "Catalog did not load");
    await evaluate(`(${visible('.setupModelRow .el-select__wrapper')}).click()`);
    const option = `[...document.querySelectorAll('.el-select-dropdown__item')].find(item => item.getClientRects().length && item.textContent.trim() === ${JSON.stringify(modelId)})`;
    await until(`!!(${option})`, "Missing model option: " + modelId);
    await evaluate(`(${option}).click()`);
}

async function saveAndReturn(category: string, modelId: string) {
    await click("保存模型", ".modelSetupDialog");
    await until(`${visible('.setupSuccess')}?.textContent.includes(${JSON.stringify(modelId)})`, "Model save failed");
    await click("返回设置", ".modelSetupDialog");
    await returned(category);
    await until(`!!(${visible('.providerCard')})`, "Provider list was not refreshed");
}

async function navigate(url: string) {
    await send("Page.navigate", {url});
    await until(`!!(${visible('.homeLayout')}) && !document.querySelector('.appShell').inert`, "App did not load");
}

async function api(path: string, body?: unknown) {
    const response = await fetch(runtime!.url + path, {
        method: body ? 'POST' : 'GET',
        headers: {'Content-Type': 'application/json'},
        body: body ? JSON.stringify(body) : undefined
    });
    const result = await response.json();
    assert(response.ok, result.message);
    return result.data;
}

async function selectCatalogModel(modelId: string) {
    const row = `[...document.querySelectorAll('.serviceCatalogItem')].find(item => item.querySelector('small')?.textContent === ${JSON.stringify(modelId)})`;
    await until(`!!(${row}) && !(${row}).querySelector('input').disabled`, 'Catalog model unavailable: ' + modelId);
    await evaluate(`(${row}).querySelector('input').click()`);
}

async function pageApi(path: string, body?: unknown) {
    const options = {
        method: body ? 'POST' : 'GET',
        headers: {'Content-Type': 'application/json'},
        body: body ? JSON.stringify(body) : undefined
    };
    const result = await evaluate(`fetch(${JSON.stringify(path)}, ${JSON.stringify(options)}).then(response => response.json())`);
    assert.equal(result.code, 200, result.message);
    return result.data;
}

async function verifyQwenConnections(environment: string) {
    const defaults = await pageApi('/api/settings/model-defaults');
    const records = [];
    for (let index = 0; index < 3; index++) {
        records.push(await pageApi('/api/settings/providers', {
            name: '本地 Qwen 分镜服务',
            providerType: index === 0 ? 'custom' : 'qwen',
            location: 'local',
            baseUrl: `${mock.url}protected-qwen`,
            authType: index === 0 ? 'none' : 'bearer',
            credentialAction: index === 0 ? 'clear' : 'replace',
            credential: index === 0 ? '' : qwenSecret,
            models: [{
                modelKey: 'qwen-storyboard',
                displayName: 'Qwen 分镜服务',
                routes: [{taskType: 'text', adapterType: 'local-qwen-storyboard'}]
            }]
        }));
    }
    const card = `.localServiceCard[data-service-url="${mock.url}protected-qwen"]`;
    const old = `${card} .serviceConnection[data-provider-id="${records[0].id}"]`;
    const valid = `${card} .serviceConnection[data-provider-id="${records[1].id}"]`;
    await click('刷新服务列表', '.localServiceSection');
    await until(`document.querySelector(${JSON.stringify(card)})?.textContent.includes('1 条认证失败') && document.querySelector(${JSON.stringify(card)})?.textContent.includes('2 条检测通过')`, 'Qwen history health was not summarized accurately');
    assert.equal(await evaluate(`document.querySelectorAll(${JSON.stringify(card)}).length`), 1);
    assert(await evaluate(`document.querySelector(${JSON.stringify(card)}).textContent.includes('已配置 1 种模型')`));
    assert.equal(await evaluate(`document.querySelectorAll(${JSON.stringify(card + ' .serviceConnection')}).length`), 0);
    await click('展开 3 条连接记录', card);
    await until(`document.querySelector(${JSON.stringify(old)})?.textContent.includes('未配置访问密钥（HTTP 401）')`, 'Missing Qwen key was not explained');
    assert(await evaluate(`document.querySelector(${JSON.stringify(valid)}).textContent.includes('检测通过')`));
    assert(!await evaluate(`document.querySelector(${JSON.stringify(card)}).textContent.includes('可选模型')`));
    await click('读取模型', old);
    await until("document.querySelector('.localServiceCatalog .el-alert--error')?.textContent.includes('未配置访问密钥')", 'Reading a failed record silently used another credential');
    await click('关闭', '.localServiceCatalog');
    await click('读取模型', valid);
    await until("document.querySelector('.serviceCatalogItem')?.textContent.includes('已接入') && document.querySelector('.serviceCatalogItem input')?.disabled", 'Valid Qwen record did not keep its registered model');
    await click('关闭', '.localServiceCatalog');
    await click('停用', old);
    await until(`document.querySelector(${JSON.stringify(old)})?.textContent.includes('0 个已启用模型')`, 'Disabling one history record did not update it');
    const afterToggle = await pageApi('/api/settings/providers');
    for (const [index, record] of records.entries()) {
        const saved = afterToggle.find((provider: { id: string }) => provider.id === record.id);
        assert.equal(saved.enabled, index !== 0);
        assert.deepEqual(saved.models, record.models);
    }
    await evaluate(`document.querySelector(${JSON.stringify(card)}).scrollIntoView({block:'center'})`);
    await screenshot(`${environment}-qwen-connections`);
    await selectCategory('文本模型');
    await click('连接本地模型');
    const qwenButton = "[...document.querySelectorAll('.localServices button')].find(item => item.querySelector('strong')?.textContent === '本地 Qwen 分镜服务')";
    await until(`!!(${qwenButton}) && !(${qwenButton}).disabled`, 'Qwen setup was not available');
    await evaluate(`(${qwenButton}).click()`);
    await fill('.modelSetupDialog input[aria-label="本地访问密钥"]', qwenSecret);
    // A fresh desktop has no default, so setup initially offers to select one.
    // This scenario explicitly tests reuse without changing the user's defaults.
    await evaluate("(() => { const input = [...document.querySelectorAll('.modelSetupDialog .el-checkbox')].find(item => item.textContent.includes('设为默认')).querySelector('input'); if (input.checked) input.click(); })()");
    await click('保存模型', '.modelSetupDialog');
    await until("document.querySelector('.setupSuccess')?.textContent.includes('已复用现有连接和模型')", 'Repeated quick setup did not report reuse');
    await click('返回设置', '.modelSetupDialog');
    await returned('文本模型');
    assert.equal((await pageApi('/api/settings/providers')).length, afterToggle.length);
    assert.deepEqual(await pageApi('/api/settings/model-defaults'), defaults);
    await selectCategory('本地模型管理');
    await until(`document.querySelectorAll(${JSON.stringify(card)}).length === 1`, 'Repeated setup duplicated the service card');
    passed.push(`${environment}: three Qwen records use one card, clear auth states, independent controls and repeated-setup reuse`);
}

try {
    runtime = (await createRuntime()).result;
    web = await preview({
        ...config, configFile: false, root: resolve(root, "apps/web"), logLevel: "silent",
        preview: {
            host: "127.0.0.1", port: 0, strictPort: false,
            proxy: {"/api": {...(config.server!.proxy!["/api"] as ProxyOptions), target: runtime.url}}
        }
    });
    const webOrigin = `http://127.0.0.1:${(web.httpServer.address() as { port: number }).port}`;
    const profile = join(directory, "edge-profile");
    browser = spawn(edge, ["--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check", "--disable-extensions",
        "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank"], {
        windowsHide: true,
        stdio: "ignore"
    });
    browser.on("error", error => errors.push(error.message));
    const activePort = join(profile, "DevToolsActivePort");
    for (let attempt = 0; attempt < 100 && !existsSync(activePort); attempt++) await Bun.sleep(100);
    assert(existsSync(activePort), "Headless browser did not start");
    const port = readFileSync(activePort, "utf8").split(/\r?\n/)[0];
    const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    socket = new WebSocket(targets.find((target: { type: string }) => target.type === "page").webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
        socket!.addEventListener("open", resolve, {once: true});
        socket!.addEventListener("error", reject, {once: true});
    });
    socket.addEventListener("message", event => {
        const message = JSON.parse(String(event.data));
        const request = pending.get(message.id);
        if (request) {
            clearTimeout(request.timer);
            pending.delete(message.id);
            message.error ? request.reject(new Error(JSON.stringify(message.error))) : request.resolve(message.result);
        }
        if (message.method === "Runtime.exceptionThrown") errors.push(message.params.exceptionDetails.exception?.description || message.params.exceptionDetails.text);
    });
    await send("Runtime.enable");
    await send("Page.enable");
    await send("Emulation.setDeviceMetricsOverride", {width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false});
    await navigate(webOrigin);
    for (const [taskType, category] of [["text", "文本模型"], ["image", "图片模型"], ["video", "媒体模型"]]) {
        await evaluate(`window.dispatchEvent(new CustomEvent('open-model-setup', { detail: { taskType: ${JSON.stringify(taskType)} } }))`);
        await until(`${visible('.settingsTopbar h2')}?.textContent === ${JSON.stringify(category)}`, `Model settings did not open for ${taskType}`);
        assert(!await evaluate(`!!(${visible('.setupChoices')})`), 'First-run choices appeared from a model settings entry');
        await evaluate(`(${visible('.settingsDialog .closeButton')}).click()`);
        await until(`!(${visible('.settingsDialog')})`, 'Model settings did not close');
    }
    await openSettings();

    for (const [category, purpose, modelId] of [["文本模型", "文本", "ui-text"], ["图片模型", "图片", "ui-image"], ["媒体模型", "视频", "ui-video"]]) {
        await selectCategory(category!);
        assert.equal(await evaluate("document.querySelector('.quickSetupRow strong').textContent"), "快速接入模型");
        await click("配置 API");
        await until(`!!(${visible('.setupFields .el-select__wrapper')}) && (${visible('.setupFields .el-select__wrapper')}).classList.contains('is-disabled')`, "Settings purpose was not locked");
        assert((await evaluate("document.querySelector('.setupFields label').textContent")).includes(purpose));
        await click("取消并返回设置", ".modelSetupDialog");
        await returned(category!);
        await click("配置 API");
        await fill('.modelSetupDialog input[aria-label="API Key"]', "isolated-ui-fixture-key");
        await chooseModel(modelId!);
        await saveAndReturn(category!, modelId!);
        await until(`document.querySelector('.defaultRow').textContent.includes(${JSON.stringify(modelId)})`, "Saved default is not selectable");
        passed.push(`${category}: correct purpose, cancellation, save, return and default selection`);
    }

    await selectCategory("文本模型");
    const duplicateUrl = `${mock.url}CaseSensitiveService/v1`;
    const duplicates = [];
    for (const name of ['旧连接甲', '另一个账户']) duplicates.push(await api('/api/settings/providers', {
        name,
        providerType: 'custom',
        location: 'local',
        baseUrl: duplicateUrl,
        authType: 'bearer',
        credentialAction: 'replace',
        credential: 'fixture-' + name,
        models: [{
            modelKey: 'ui-text',
            displayName: '旧模型',
            routes: [{taskType: 'text', adapterType: 'openai-chat'}]
        }],
    }));
    await click('关闭');
    await openSettings();
    await until("[...document.querySelectorAll('.providerCard')].filter(card => card.textContent.includes('疑似重复连接')).length === 2", 'Same-address historical connections were not identified');
    const beforeDuplicates = await api('/api/settings/providers');
    await click('添加供应商 / 复用连接');
    await click('自定义 API', '.el-dialog');
    await fill('.editorCard input[placeholder="https://api.siliconflow.cn/v1"]', duplicateUrl + '/');
    await until("document.querySelectorAll('.connectionSuggestions button').length === 2", 'New connection did not suggest saved connections');
    for (const width of [1440, 1024, 768, 390]) {
        await send('Emulation.setDeviceMetricsOverride', {width, height: 1000, deviceScaleFactor: 1, mobile: false});
        await Bun.sleep(100);
        assert(await evaluate("(() => { const item=document.querySelector('.connectionSuggestions'); const box=item.getBoundingClientRect(); return box.left>=0 && box.right<=innerWidth+1 && item.scrollWidth<=item.clientWidth+1; })()"), `Connection suggestions overflow at ${width}px`);
        await screenshot(`connection-suggestions-${width}`);
    }
    await send('Emulation.setDeviceMetricsOverride', {width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false});
    await fill('.editorCard input[placeholder="https://api.siliconflow.cn/v1"]', duplicateUrl.replace('CaseSensitive', 'casesensitive'));
    await until("!document.querySelector('.connectionSuggestions')", 'Different service path case was treated as a duplicate');
    await fill('.editorCard input[placeholder="https://api.siliconflow.cn/v1"]', duplicateUrl);
    await click('打开连接：旧连接甲', '.connectionSuggestions');
    await until("document.querySelector('.modelRow')?.textContent.includes('旧模型')", 'Saved connection was not opened for model reuse');
    assert.deepEqual(await api('/api/settings/providers'), beforeDuplicates, 'Opening a connection modified historical IDs or configuration');
    await click('返回列表');
    passed.push('Same-address connections show warnings and explicit reuse at four widths; case-sensitive paths stay separate and history is unchanged');
    for (const provider of duplicates) {
        for (const model of provider.models) {
            const response = await fetch(runtime!.url + '/api/settings/models/' + model.id, {method: 'DELETE'});
            assert(response.ok, 'Could not remove an isolated model fixture');
        }
        const response = await fetch(runtime!.url + '/api/settings/providers/' + provider.id, {method: 'DELETE'});
        assert(response.ok, 'Could not remove an isolated connection fixture');
    }
    await click("连接本地模型");
    await until("document.querySelectorAll('.localServices button').length === 3", "Text services were not filtered");
    assert.deepEqual(await evaluate("[...document.querySelectorAll('.localServices strong')].map(item => item.textContent)"), ["Ollama", "LM Studio", "本地 Qwen 分镜服务"]);
    await chooseModel("ui-text");
    await saveAndReturn("文本模型", "ui-text");
    await until("document.querySelector('.settingsSection').textContent.includes('Ollama')", "Local model did not appear");
    assert((await evaluate("document.querySelector('.defaultRow').textContent")).includes("OpenAI"), "Existing text default was replaced");
    await screenshot("web-text-models");
    passed.push("Ollama is available immediately and preserves the previous default");

    for (const [category, service] of [["图片模型", "本地 ComfyUI 图片"], ["媒体模型", "本地 H3 / ComfyUI"]]) {
        await selectCategory(category!);
        await click("连接本地模型");
        await until("document.querySelectorAll('.localServices strong').length === 1", "Local services leaked across purposes");
        assert.equal(await evaluate("document.querySelector('.localServices strong').textContent"), service);
        await click("取消并返回设置", ".modelSetupDialog");
        await returned(category!);
    }
    passed.push("Image/video local services stay in their own category");

    await selectCategory("本地模型管理");
    await until("!!document.querySelector('.hardwareSummary')", "Web hardware detection failed");
    assert(!await evaluate("document.querySelector('.localModelsPanel').textContent.includes('仅允许从本机应用访问')"));
    assert.equal(await evaluate("document.querySelector('.localRecommendations').open"), false);
    assert((await evaluate("document.querySelector('.localImportPlan').textContent")).includes('后续开放'));
    const defaultsBefore = await api('/api/settings/model-defaults');
    const ollamaBefore = (await api('/api/settings/providers')).find((provider: {
        providerType: string
    }) => provider.providerType === 'ollama');
    const ollamaCard = `.localServiceCard[data-provider-id="${ollamaBefore.id}"]`;
    await until(`document.querySelector(${JSON.stringify(ollamaCard)})?.textContent.includes('检测通过')`, 'Saved local service was not detected');
    await click('读取模型', ollamaCard);
    await selectCatalogModel('ui-extra-text');
    await click('接入所选模型（1）', '.localServiceCatalog');
    await until(`!(${visible('.localServiceCatalog')}) && document.querySelector(${JSON.stringify(ollamaCard)})?.textContent.includes('2 个已启用模型')`, 'New local model was not registered');
    const ollamaAfter = (await api('/api/settings/providers')).find((provider: {
        id: string
    }) => provider.id === ollamaBefore.id);
    assert.equal(ollamaAfter.models.find((model: {
        modelKey: string
    }) => model.modelKey === 'ui-text').id, ollamaBefore.models[0].id);
    assert.deepEqual(await api('/api/settings/model-defaults'), defaultsBefore);
    await selectCategory('文本模型');
    await until("[...document.querySelectorAll('.providerCard')].some(item => item.textContent.includes('Ollama') && item.textContent.includes('2 个模型'))", 'Model settings did not refresh after local catalog import');
    await selectCategory('本地模型管理');
    await click('读取模型', ollamaCard);
    await until("[...document.querySelectorAll('.serviceCatalogItem')].some(item => item.querySelector('small')?.textContent === 'ui-extra-text' && item.querySelector('input').disabled)", 'An already connected model could be imported twice');
    await click('关闭', '.localServiceCatalog');
    await click('停用', ollamaCard);
    await until(`document.querySelector(${JSON.stringify(ollamaCard)})?.textContent.includes('0 个已启用模型')`, 'Disabled service still reports enabled models');
    await click('启用', ollamaCard);
    await until(`document.querySelector(${JSON.stringify(ollamaCard)})?.textContent.includes('2 个已启用模型')`, 'Re-enabling a service lost its models');
    passed.push('Local service catalog reuses the connection, preserves model IDs/defaults, prevents duplicates and refreshes settings');
    offlineOllama = true;
    await click('检测连接', ollamaCard);
    await until(`document.querySelector(${JSON.stringify(ollamaCard)})?.textContent.includes('连接失败')`, 'Offline service was reported as connected');
    offlineOllama = false;
    await click('检测连接', ollamaCard);
    await until(`document.querySelector(${JSON.stringify(ollamaCard)})?.textContent.includes('检测通过')`, 'Service detection did not recover');
    passed.push('Saved connection enablement is separate from live service health and can recover');

    const imageProvider = await api('/api/settings/providers', {
        name: 'Fixture ComfyUI',
        providerType: 'comfyui',
        location: 'local',
        authType: 'none',
        baseUrl: `${mock.url}comfyui-image/v1`,
        models: [{
            modelKey: 'ui-image',
            displayName: 'Existing image',
            routes: [{taskType: 'image', adapterType: 'comfyui-checkpoint-image', params: {checkpoint: 'ui-image'}}]
        }]
    });
    await click('刷新服务列表', '.localServiceSection');
    const imageCard = `.localServiceCard[data-provider-id="${imageProvider.id}"]`;
    await click('读取模型', imageCard);
    await selectCatalogModel('ui-image-extra');
    await click('接入所选模型（1）', '.localServiceCatalog');
    await until(`!(${visible('.localServiceCatalog')})`, 'Image catalog import did not finish');
    const imageAfter = (await api('/api/settings/providers')).find((provider: {
        id: string
    }) => provider.id === imageProvider.id);
    assert.deepEqual(imageAfter.models.find((model: {
        modelKey: string
    }) => model.modelKey === 'ui-image-extra').routes[0].params, {checkpoint: 'ui-image-extra'});
    assert.deepEqual(await api('/api/settings/model-defaults'), defaultsBefore);
    passed.push('ComfyUI model selection registers the correct checkpoint without replacing defaults');
    await verifyQwenConnections('web');

    await click("选择目录");
    await until(`!!(${visible('.workspaceBrowser [aria-label="目录列表"]')}) && document.querySelector('.workspaceBrowser input').value !== '' && !(${visible('.workspaceBrowser .el-alert--error')})`, "Web directory picker failed");
    await fill('.workspaceBrowser input[aria-label="目录绝对路径"]', directory);
    await evaluate("document.querySelector('.workspaceBrowser button[aria-label=\"前往路径\"]').click()");
    await click("选择此目录", ".el-dialog");
    await until(`document.querySelector('#local-model-directory').value === ${JSON.stringify(directory)}`, "Directory selection did not return");
    await evaluate("document.querySelector('.localRecommendations > summary').click()");
    await click("下载安装");
    assert.equal(downloads, 0);
    await click("取消", ".el-dialog");
    await evaluate("document.querySelector('.localRecommendations > summary').click()");
    await screenshot("web-local-models");
    passed.push("Web hardware check, directory selection and download consent without starting a download");

    denied = true;
    await selectCategory("文本模型");
    await selectCategory("本地模型管理");
    await until("document.querySelector('.localModelsPanel').textContent.includes('当前访问方式不支持管理本机模型')", "Restricted access was not explained");
    assert.equal(await evaluate("!!document.querySelector('.localStorage')"), false);
    assert.equal(await evaluate("!!document.querySelector('.localPackage')"), false);
    await until("document.querySelectorAll('.localServiceCard').length === 3", 'Remote access lost its saved model services');
    await click("配置 API");
    await click("取消并返回设置", ".modelSetupDialog");
    await returned("本地模型管理");
    await screenshot("web-remote-access");
    denied = false;
    await click("重新检查");
    await until("!!document.querySelector('.hardwareSummary')", "Access retry failed");
    passed.push("Remote access explains available actions, keeps API setup usable and can retry");

    await send("Emulation.setDeviceMetricsOverride", {width: 390, height: 844, deviceScaleFactor: 1, mobile: false});
    for (const category of ["文本模型", "本地模型管理"]) {
        await selectCategory(category);
        await Bun.sleep(150);
        const bounds = await evaluate("(() => { const dialog = document.querySelector('.settingsDialog').getBoundingClientRect(); const close = document.querySelector('.settingsFooter').getBoundingClientRect(); const nav = document.querySelector('.settingsNav'); return {left:dialog.left,right:dialog.right,bottom:close.bottom,width:innerWidth,height:innerHeight,navOverflow:nav.scrollWidth-nav.clientWidth}; })()");
        assert(bounds.left >= 0 && bounds.right <= bounds.width + 1 && bounds.bottom <= bounds.height && bounds.navOverflow < 2, "Settings overflow a narrow viewport: " + JSON.stringify(bounds));
    }
    await screenshot("web-narrow-settings");
    passed.push("Settings fit a 390px viewport with reachable footer controls");
    await send("Emulation.setDeviceMetricsOverride", {width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false});
    await navigate(webOrigin);
    await openSettings();
    await until("document.querySelector('.settingsSection').textContent.includes('Ollama')", "Saved providers did not survive refresh");
    passed.push("Providers and defaults survive a browser refresh");

    await selectCategory('媒体模型');
    const videoDefaultBeforeH3 = (await api('/api/settings/model-defaults')).video;
    await click('配置 API');
    await until("!!document.querySelector('.modelSetupDialog input[aria-label=\"供应商\"]')", 'API providers did not load');
    await evaluate("document.querySelector('.modelSetupDialog input[aria-label=\"供应商\"]').closest('.el-select__wrapper').click()");
    const h3Option = "[...document.querySelectorAll('.el-select-dropdown__item')].find(item => item.getClientRects().length && item.textContent.trim() === 'H3 公网视频')";
    await until(`!!(${h3Option})`, 'H3 public provider is missing');
    await evaluate(`(${h3Option}).click()`);
    await until("document.querySelector('.setupModelRow .el-select__wrapper')?.classList.contains('is-disabled')", 'H3 should not require a model ID');
    assert(await evaluate("document.querySelector('.modelSetupDialog').textContent.includes('暂不支持首尾帧')"));
    assert(!await evaluate("[...document.querySelectorAll('.modelSetupDialog button')].some(item => item.textContent.trim() === '读取模型')"));
    await fill('.modelSetupDialog input[aria-label="API Key"]', 'isolated-h3-ui-key');
    await click('检测连接', '.modelSetupDialog');
    await until("document.querySelector('.modelSetupDialog .el-alert--success')?.textContent.includes('H3 公网服务与认证已连接')", 'H3 protected connection probe failed');
    await screenshot('web-h3-public-setup');
    await saveAndReturn('媒体模型', 'H3 公网视频');
    const h3Provider = (await api('/api/settings/providers')).find((item: {
        providerType: string
    }) => item.providerType === 'h3-public');
    assert.equal(h3Provider.location, 'self-hosted');
    assert.equal(h3Provider.models[0].routes[0].adapterType, 'h3-public-video');
    assert.equal((await api('/api/settings/model-defaults')).video, videoDefaultBeforeH3);
    passed.push('H3 public video uses a fixed service, authenticated probe and saved adapter without changing the existing default or generating');

    const desktop = await createRuntime(true);
    desktopRuntime = desktop.result;
    await navigate(`${desktopRuntime.url}/desktop-session?token=${encodeURIComponent(desktop.token)}`);
    await openSettings("本地模型管理");
    await until("!!document.querySelector('.hardwareSummary')", "Desktop shared view could not check hardware");
    await click("选择目录");
    await until(`document.querySelector('#local-model-directory').value === ${JSON.stringify(directory)}`, "Desktop directory selection failed");
    assert.equal(nativeSelections, 1);
    assert.equal(await evaluate(`!!(${visible('.workspaceBrowser')})`), false);
    await click("连接已有服务");
    await click("取消并返回设置", ".modelSetupDialog");
    await returned("本地模型管理");
    const desktopProvider = {
        name: 'Desktop Ollama',
        providerType: 'ollama',
        location: 'local',
        authType: 'none',
        baseUrl: `${mock.url}ollama/v1`,
        models: [{
            modelKey: 'ui-text',
            displayName: 'Desktop text',
            routes: [{taskType: 'text', adapterType: 'openai-chat'}]
        }]
    };
    assert(await evaluate(`fetch('/api/settings/providers', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(${JSON.stringify(desktopProvider)})}).then(response=>response.ok)`));
    await click('刷新服务列表', '.localServiceSection');
    await until("document.querySelector('.localServiceCard')?.textContent.includes('检测通过')", 'Desktop service health check failed');
    await click('读取模型', '.localServiceCard');
    await selectCatalogModel('ui-extra-text');
    await click('接入所选模型（1）', '.localServiceCatalog');
    await until("document.querySelector('.localServiceCard')?.textContent.includes('2 个已启用模型')", 'Desktop model catalog import failed');
    await screenshot("desktop-shared-settings");
    passed.push("Desktop session, native directory selection, local model catalogs and return flow remain compatible");
    await verifyQwenConnections('desktop');
    assert.equal(generated, 0);
    assert.equal(downloads, 0);
    assert(inspections > 0);
    assert.deepEqual(errors, []);
    writeFileSync(join(artifactDirectory, "result.json"), JSON.stringify({
        passed,
        generated,
        downloads,
        inspections,
        errors
    }, null, 2));
    console.log(JSON.stringify({passed: passed.length, generated, downloads, artifactDirectory}, null, 2));
} catch (error) {
    if (socket?.readyState === WebSocket.OPEN) await screenshot("failure").catch(() => undefined);
    writeFileSync(join(artifactDirectory, "failure.json"), JSON.stringify({
        passed,
        errors,
        error: String(error)
    }, null, 2));
    throw error;
} finally {
    for (const request of pending.values()) clearTimeout(request.timer);
    socket?.close();
    browser?.kill();
    if (browser && browser.exitCode === null) await Promise.race([new Promise(done => browser!.once("exit", done)), Bun.sleep(3000)]);
    if (web) {
        web.httpServer.closeAllConnections();
        await new Promise<void>(done => web!.httpServer.close(() => done()));
    }
    await desktopRuntime?.close();
    await runtime?.close();
    mock.stop(true);
    connectionPresets.forEach((item, index) => {
        item.baseUrl = originalUrls[index]!;
    });
    if (dirname(directory) !== resolve(tmpdir())) throw new Error("Unexpected browser test directory");
    try {
        rmSync(directory, {recursive: true, force: true, maxRetries: 10, retryDelay: 100});
    } catch {
        console.log("Browser profile cleanup deferred: " + directory);
    }
}
