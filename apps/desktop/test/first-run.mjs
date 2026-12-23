import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [port, phase, directory] = process.argv.slice(2);
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const resultFile = join(directory, "first-run-first.json");
const previous = phase === "restart" ? JSON.parse(readFileSync(resultFile, "utf8")) : undefined;
let generated = 0;
const mock = Bun.serve({ port: previous ? Number(new URL(previous.mockUrl).port) : 0, async fetch(request) {
  const path = new URL(request.url).pathname;
  if (path === "/system_stats") return Response.json({ system: { comfyui_version: "test" } });
  if (path === "/object_info") return Response.json({ CheckpointLoaderSimple: { input: { required: { ckpt_name: [["test.safetensors"]] } } }, CLIPTextEncode: {}, EmptyLatentImage: {}, KSampler: {}, VAEDecode: {}, SaveImage: {} });
  if (request.headers.get("authorization") !== "Bearer isolated-smoke-key") return Response.json({ error: { message: "Test credentials missing" } }, { status: 401 });
  if (path === "/v1/models") return Response.json({ data: [{ id: "mock-text" }] });
  if (path === "/v1/chat/completions") { generated++; return Response.json({ choices: [{ message: { content: JSON.stringify({ detected: { title: "Native API test", shotCount: 1 } }) } }] }); }
  return new Response("Not found", { status: 404 });
} });

let socket;
const errors = [];
try {
  let target;
  for (let attempt = 0; attempt < 150; attempt++) {
    try { target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(page => page.type === "page" && page.url.startsWith("http://127.0.0.1:")); if (target) break; } catch {}
    await pause(200);
  }
  assert(target, "The native WebView2 page did not start");
  socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.addEventListener("open", resolve, { once: true }); socket.addEventListener("error", reject, { once: true }); });
  let nextId = 0;
  const pending = new Map();
  socket.addEventListener("message", event => {
    const message = JSON.parse(String(event.data));
    if (message.id && pending.has(message.id)) { const { resolve, reject, timer } = pending.get(message.id); clearTimeout(timer); pending.delete(message.id); if (message.error) reject(new Error(JSON.stringify(message.error))); else resolve(message.result); }
    if (message.method === "Runtime.exceptionThrown") errors.push(message.params.exceptionDetails.exception?.description || message.params.exceptionDetails.text);
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++nextId;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`CDP timeout: ${method}`)); }, 25_000);
    pending.set(id, { resolve, reject, timer }); socket.send(JSON.stringify({ id, method, params }));
  });
  async function evaluate(expression) {
    const result = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
    return result.result?.value;
  }
  async function until(expression, message) {
    for (let attempt = 0; attempt < 150; attempt++) { if (await evaluate(expression)) return; await pause(100); }
    const body = await evaluate("document.body.innerText.slice(0, 7000)");
    await screenshot(`first-run-${phase}-failure`);
    writeFileSync(join(directory, `first-run-${phase}-failure.json`), JSON.stringify({ message, body, errors }, null, 2));
    throw new Error(message + ": " + body);
  }
  async function screenshot(name) { const capture = await send("Page.captureScreenshot", { format: "png" }); writeFileSync(join(directory, name + ".png"), Buffer.from(capture.data, "base64")); }
  async function clickButton(text, scope = ".modelSetupDialog") {
    const expression = `[...document.querySelectorAll(${JSON.stringify(scope + " button")})].find(button => button.textContent.trim() === ${JSON.stringify(text)})`;
    await until(`!!(${expression}) && !(${expression}).disabled`, "Button unavailable: " + text);
    await evaluate(`(${expression}).click()`);
  }
  async function fill(selector, value) {
    await until(`!!document.querySelector(${JSON.stringify(selector)})`, "Input unavailable: " + selector);
    await evaluate(`(() => { const input = document.querySelector(${JSON.stringify(selector)}); input.focus(); input.value = ${JSON.stringify(value)}; input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  }
  async function select(index, label) {
    await until(`document.querySelectorAll('.setupFields .el-select__wrapper')[${index}] && !document.querySelectorAll('.setupFields .el-select__wrapper')[${index}].classList.contains('is-disabled')`, "Select is still busy");
    await evaluate(`document.querySelectorAll('.setupFields .el-select__wrapper')[${index}].click()`);
    const option = `[...document.querySelectorAll('.el-select-dropdown__item')].find(item => item.getClientRects().length && item.textContent.trim() === ${JSON.stringify(label)})`;
    await until(`!!(${option})`, "Option unavailable: " + label);
    await evaluate(`(${option}).click()`);
  }
  async function api(path, body, method = body === undefined ? "GET" : "POST") {
    return evaluate(`(async () => { const response = await fetch(${JSON.stringify(path)}, { method: ${JSON.stringify(method)}, headers: { 'Content-Type': 'application/json' }, ${body === undefined ? "" : "body: " + JSON.stringify(JSON.stringify(body))} }); const result = await response.json(); if (!response.ok) throw new Error(result.message); return result.data; })()`);
  }
  await send("Runtime.enable");
  await send("Page.enable");
  await until("document.querySelector('.appShell') && !document.querySelector('.appShell').inert", "App initialization timed out");
  const browser = await send("Browser.getVersion");
  assert(browser.product.includes("159."), "The expected fixed WebView2 version was not used: " + browser.product);
  const origin = await evaluate("location.origin");
  let fixture = previous?.fixture;
  if (phase === "first") {
    await until("document.querySelector('.setupChoices')", "Fresh install did not show setup choices");
    await screenshot("welcome");
    assert.deepEqual(await api("/api/settings/providers"), []);
    assert.deepEqual(await api("/api/settings/model-defaults"), { text: "", image: "", video: "", textMode: "rules" });
    assert.equal(await evaluate("document.querySelectorAll('.setupChoices button').length"), 3);
    await evaluate("document.querySelectorAll('.setupChoices button')[2].click()");
    await until("document.querySelector('.hardwareSummary') && document.querySelector('.localPackage')", "Local model manager or hardware detection did not open");
    assert(await evaluate("!!document.querySelector('.localServiceSection')"), "Saved local service management is missing");
    assert.equal(await evaluate("document.querySelector('.localRecommendations').open"), false, "Recommended downloads should start collapsed");
    const localCatalog = await api("/api/local-models");
    assert.equal(localCatalog.packages[0].id, "h3-hifi-windows");
    assert(localCatalog.packages[0].downloadBytes > 60 * 1024 ** 3);
    assert.deepEqual(localCatalog.installations, []);
    await screenshot("local-model-manager");
    // Opening/checking this page must never start a multi-GB download.
    assert.deepEqual((await api("/api/local-models")).installations, []);
    await clickButton("返回");
    await until("document.querySelector('.setupChoices')", "Could not return from local management");
    await clickButton("稍后配置，进入项目");
    await until("!document.querySelector('.setupChoices')", "Skipping setup did not close it");
    assert.equal((await api("/api/workspace")).root, "");
    await api("/api/workspace", { root: directory }, "PUT");
    const project = await api("/api/projects", { name: "首次安装 无模型项目" });
    fixture = { projectId: project.id, canvasId: project.firstCanvas.id };
    await api(`/api/canvases/${fixture.canvasId}`, { nodes: [{ id: "text", type: "text", position: { x: 80, y: 80 }, data: { label: "离线文本", text: "Original" } }], edges: [], viewport: { x: 0, y: 0, zoom: 1 } }, "PUT");
    await send("Page.navigate", { url: `${origin}/?desktop=1&project=${fixture.projectId}&canvas=${fixture.canvasId}` });
    await until("document.querySelector('textarea[aria-label=\"文本内容\"]')", "Canvas did not open without models");
    await fill('textarea[aria-label="文本内容"]', "无模型也能编辑并保存");
    await evaluate("document.querySelector('.settingsButton').click()");
    await until("document.querySelector('.settingsDialog .settingsTopbar h2')?.textContent === '文本模型'", "Canvas settings button did not open model settings");
    assert(!await evaluate("!!document.querySelector('.setupChoices')"), "Canvas settings reopened the first-run guide");
    await evaluate("document.querySelector('.settingsDialog .closeButton').click()");
    await until("!document.querySelector('.settingsDialog')", "Canvas settings did not close");
    await evaluate("document.querySelector('.backButton').click()");
    await until("!document.querySelector('textarea[aria-label=\"文本内容\"]')", "Canvas navigation did not finish saving");
    assert.equal((await api(`/api/canvases/${fixture.canvasId}`)).nodes[0].data.text, "无模型也能编辑并保存");
    await evaluate("window.dispatchEvent(new CustomEvent('open-model-setup', {detail:{taskType:'text'}}))");
    await until("document.querySelector('.settingsDialog .settingsTopbar h2')?.textContent === '文本模型'", "Canvas model settings did not open");
    await clickButton("配置 API", ".settingsDialog");
    await until("document.querySelectorAll('.setupFields .el-select').length === 3", "API setup fields missing");
    await select(1, "OpenAI 兼容服务");
    await fill('input[aria-label="服务地址"]', `${mock.url}v1`);
    await fill('input[aria-label="API Key"]', "isolated-smoke-key");
    await clickButton("读取模型");
    await select(2, "mock-text");
    await clickButton("检测连接");
    await until("document.querySelector('.modelSetupDialog').textContent.includes('连接与认证成功')", "API connection probe failed");
    await screenshot("api-setup");
    assert.equal(generated, 0);
    await clickButton("保存模型");
    await until("document.querySelector('.setupSuccess')", "API configuration was not saved");
    await clickButton("返回设置");
    await until("document.querySelector('.settingsDialog .settingsTopbar h2')?.textContent === '文本模型'", "API setup did not return to settings");
    await clickButton("连接本地模型", ".settingsDialog");
    await until("document.querySelectorAll('.localServices button').length === 3 && !document.querySelector('.localServices button').disabled", "Local detection did not finish");
    await clickButton("取消并返回设置");
    await until("document.querySelector('.settingsDialog .settingsTopbar h2')?.textContent === '文本模型'", "Local setup did not return to settings");
    await clickButton("图片模型", ".settingsNav");
    await clickButton("连接本地模型", ".settingsDialog");
    await until("document.querySelectorAll('.localServices button').length === 1 && !document.querySelector('.localServices button').disabled", "Image service detection did not finish");
    await evaluate("[...document.querySelectorAll('.localServices button')].find(button => button.textContent.includes('ComfyUI 图片')).click()");
    await fill('input[aria-label="服务地址"]', mock.url.toString());
    await clickButton("读取模型");
    await select(1, "test.safetensors");
    await clickButton("保存模型");
    await until("document.querySelector('.setupSuccess')", "Local checkpoint was not connected");
    await screenshot("models-ready");
    await clickButton("返回设置");
    await until("!document.querySelector('.setupSuccess')", "Finishing setup failed");
    assert.equal(generated, 0);
  } else {
    assert.notEqual(origin, previous.origin, "Restart did not use a different app port");
    assert(!(await evaluate("!!document.querySelector('.setupChoices')")), "Setup reappeared after restart");
    assert.equal((await api(`/api/canvases/${fixture.canvasId}`)).nodes[0].data.text, "无模型也能编辑并保存");
  }
  const providers = await api("/api/settings/providers");
  assert.equal(providers.length, 2);
  assert(!JSON.stringify(providers).includes("isolated-smoke-key"));
  const defaults = await api("/api/settings/model-defaults");
  assert(defaults.text && defaults.image && !defaults.video);
  const reused = await api("/api/settings/setup/connection", { requestId: crypto.randomUUID(), presetId: "openai-compatible", taskType: "text",
    baseUrl: `${mock.url}v1`, credential: "isolated-smoke-key", modelKey: "mock-text", setDefault: false });
  assert.equal(reused.model.id, defaults.text, "Repeated setup changed the saved model identity");
  assert.equal(reused.reusedProvider, true, "Packaged backend did not reuse the saved connection");
  assert.equal(reused.reusedModel, true, "Packaged backend did not reuse the saved model");
  assert.equal((await api("/api/settings/providers")).length, 2, "Repeated setup duplicated a provider");
  assert.deepEqual(await api("/api/settings/model-defaults"), defaults);
  const analysis = await api("/api/storyboard/analyze", { prompt: "A seaside walk", textMode: "model" });
  assert.equal(analysis.executionSource.modelId, defaults.text);
  assert.equal(generated, 1);
  assert.deepEqual(errors, []);
  writeFileSync(join(directory, `first-run-${phase}.json`), JSON.stringify({ passed: true, origin, mockUrl: mock.url.toString(), fixture, browser: browser.product, defaults, checks: ["no account", "empty defaults", "local model management", "hardware detection", "no automatic downloads", "skip setup", "canvas save", "API wizard", "encrypted credentials", "local checkpoint", "mixed defaults", "repeated setup reuses models", "explicit generation", "restart persistence"] }, null, 2));
  console.info("Native first-run verification passed:", phase);
} finally { socket?.close(); mock.stop(true); }
