import {fixtureCanvasCommand} from '../../server/test/fixtures/canvasCommand';
// Run after the web build. Exercises the rendered Agent grid with local image fixtures.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {imageCreationFixture, fixturePng} from '../../server/test/fixtures/imageCreation';
import {agentNodeId, defaultAgentSettings, type AgentState} from '@h3-video/shared/agentProject';

const root = resolve(import.meta.dir, '../../..');
const directory = mkdtempSync(join(tmpdir(), 'h3-agent-grid-ui-'));
const output = join(root, '.cache/agent-asset-grid-validation');
mkdirSync(output, {recursive: true});
const fixture = await imageCreationFixture(directory, join(root, 'build/web'));
fixture.store.saveDefaults({text: 'text-a', image: 'gpt-image', video: 'cloud-video'});

async function api(path: string, body?: unknown, method = body ? 'POST' : 'GET') {body=await fixtureCanvasCommand(fixture.runtime.url,path,body,method);
    const response = await fetch(fixture.runtime.url + path, {
        method, headers: {'Content-Type': 'application/json'},
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    const result = await response.json();
    assert(response.ok, result.message);
    return result.data;
}

const upload = await fetch(fixture.runtime.url + '/api/creation-attachments?name=asset-reference.png', {
    method: 'POST', headers: {'Content-Type': 'application/octet-stream'}, body: fixturePng(3, 480, 270),
});
assert(upload.ok, 'fixture image upload failed');
const attachmentId = (await upload.json()).data.id as string;
fixture.controls.rewrite = {
    reply: 'Asset layout ready', goal: 'plan', artifacts: {
        title: 'Agent asset grid', script: 'Twelve reusable image assets', characters: '', setting: '', style: '',
        output: {width: 480, height: 270, fps: 24}, shots: [],
        assets: Array.from({length: 12}, (_, index) => ({
            id: `asset-${index}`, kind: 'prop', title: `Asset ${index + 1}`, prompt: `Reference asset ${index + 1}`,
            adoptedReferenceId: attachmentId, referenceIds: [], locked: false,
        })),
    }
};
const project = await api('/api/agent-projects', {
    requestId: crypto.randomUUID(), name: 'Agent asset grid validation', directory,
    prompt: 'Arrange twelve reusable image assets', attachmentIds: [attachmentId],
    settings: {...defaultAgentSettings(), executionMode: 'auto'},
});
const canvasId = project.firstCanvas.id;
const endpoint = `/api/projects/${project.id}/agent`;
const assetNodeIds = Array.from({length: 12}, (_, index) => agentNodeId('asset', `asset-${index}`));
const assetGroupId = agentNodeId('section', 'assets');
const manualGroupId = 'ordinary-group';
const ordinaryNodeId = 'ordinary-note';
let state: AgentState | undefined;
for (let attempt = 0; attempt < 400; attempt++) {
    state = await api(endpoint);
    if (state.run?.status === 'done' || state.run?.status === 'failed') break;
    await Bun.sleep(50);
}
assert.equal(state?.run?.status, 'done', state?.run?.error || 'Agent did not settle');
assert.equal(state.artifacts.assets.length, 12);
const graph = await api(`/api/canvases/${canvasId}`);
assert.equal(graph.nodes.filter((node: any) => assetNodeIds.includes(node.id)).length, 12, 'Agent assets were not published to the canvas');
const mixedGraph = {
    ...graph,
    nodes: [
        ...graph.nodes,
        {
            id: manualGroupId,
            type: 'canvasGroup',
            position: {x: -2600, y: -800},
            style: {width: '420px', height: '300px'},
            data: {label: '普通素材分组', color: '#808080', opacity: 25}
        },
        {
            id: ordinaryNodeId,
            type: 'text',
            parentNode: manualGroupId,
            position: {x: 32, y: 64},
            data: {label: '普通笔记', text: '与 Agent 资产一起整理'}
        },
    ],
};
await api(`/api/canvases/${canvasId}`, mixedGraph, 'PUT');
const browser = spawn(process.env.EDGE_EXECUTABLE || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--remote-debugging-port=0',
    `--user-data-dir=${join(directory, 'browser')}`, 'about:blank',
], {windowsHide: true, stdio: 'ignore'});
let socket: WebSocket | undefined, sequence = 0;
const pending = new Map<number, {
    resolve: (value: any) => void;
    reject: (error: Error) => void;
    timer: ReturnType<typeof setTimeout>
}>();
const errors: string[] = [];

function send(method: string, params: Record<string, unknown> = {}): Promise<any> {
    return new Promise((resolvePromise, reject) => {
        const id = ++sequence;
        const timer = setTimeout(() => {
            pending.delete(id);
            reject(Error(`CDP timeout: ${method}`));
        }, 15000);
        pending.set(id, {resolve: resolvePromise, reject, timer});
        socket!.send(JSON.stringify({id, method, params}));
    });
}

async function evaluate(expression: string) {
    const result = await send('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true});
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result?.value;
}

async function until(expression: string, label: string) {
    for (let attempt = 0; attempt < 180; attempt++) {
        if (await evaluate(expression)) return;
        await Bun.sleep(100);
    }
    throw Error(label + ': ' + JSON.stringify(await evaluate(gridMetrics)) + ': ' + await evaluate('document.body.innerText.slice(-1200)'));
}

async function screenshot(name: string) {
    const result = await send('Page.captureScreenshot', {format: 'png'});
    writeFileSync(join(output, `${name}.png`), Buffer.from(result.data, 'base64'));
}

const gridMetrics = `(() => {
  const assetIds = ${JSON.stringify(assetNodeIds)};
  const nodes = [...document.querySelectorAll('.vue-flow__node')].filter(node => node.querySelector('.agentMedia img') && assetIds.includes(node.getAttribute('data-id')));
  const rects = nodes.map(node => ({ id: node.getAttribute('data-id'), x: Math.round(node.getBoundingClientRect().x), y: Math.round(node.getBoundingClientRect().y), width: node.getBoundingClientRect().width, image: node.querySelector('.agentMedia img') }));
  const xs = [...new Set(rects.map(rect => rect.x))].sort((a, b) => a - b);
  const ys = [...new Set(rects.map(rect => rect.y))].sort((a, b) => a - b);
  return { count: nodes.length, xs, ys, rows: ys.map(y => rects.filter(rect => rect.y === y).length),
    loaded: rects.every(rect => rect.image.naturalWidth > 0),
    borderless: nodes.every(node => getComputedStyle(node.querySelector('.contentCard')).borderTopWidth === '0px'),
    previewLongEdge: Math.min(...nodes.map(node=>{const image=node.querySelector('.agentMedia img');return Math.max(image.offsetWidth,image.offsetHeight);})),
    mediaFit: nodes.every(node => {
      const media=node.querySelector('.agentMedia'), image=media.querySelector('img');
      return Math.abs(media.offsetWidth-image.offsetWidth)<=1 && Math.abs(media.offsetHeight-image.offsetHeight)<=1
        && Math.abs(image.offsetWidth/image.offsetHeight-image.naturalWidth/image.naturalHeight)<.03
        && getComputedStyle(media).backgroundColor==='rgba(0, 0, 0, 0)';
    }),
    maxWidth: Math.max(0, ...rects.map(rect => rect.width)),
    groupHeight: document.querySelector('.vue-flow__node[data-id=${JSON.stringify(assetGroupId)}]')?.getBoundingClientRect().height,
  };
})()`;
const arrangementMetrics = `(() => {
  const ids = ${JSON.stringify([assetGroupId, manualGroupId, ordinaryNodeId])};
  const nodes = ids.map(id => document.querySelector('.vue-flow__node[data-id="' + id + '"]')).filter(Boolean);
  return Object.fromEntries(nodes.map(node => [node.getAttribute('data-id'), { x: Math.round(node.getBoundingClientRect().x), y: Math.round(node.getBoundingClientRect().y) }]));
})()`;
try {
    const portFile = join(directory, 'browser', 'DevToolsActivePort');
    for (let attempt = 0; attempt < 100 && !existsSync(portFile); attempt++) await Bun.sleep(100);
    assert(existsSync(portFile), 'Edge did not start');
    const port = readFileSync(portFile, 'utf8').split(/\r?\n/)[0];
    const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    socket = new WebSocket(targets.find((item: any) => item.type === 'page').webSocketDebuggerUrl);
    await new Promise((done, reject) => {
        socket!.addEventListener('open', done, {once: true});
        socket!.addEventListener('error', reject, {once: true});
    });
    socket.addEventListener('message', event => {
        const message = JSON.parse(String(event.data)), request = pending.get(message.id);
        if (request) {
            clearTimeout(request.timer);
            pending.delete(message.id);
            message.error ? request.reject(Error(JSON.stringify(message.error))) : request.resolve(message.result);
        }
        if (message.method === 'Runtime.exceptionThrown') errors.push(message.params.exceptionDetails.exception?.description || message.params.exceptionDetails.text);
    });
    await send('Runtime.enable');
    await send('Page.enable');
    await send('Emulation.setDeviceMetricsOverride', {width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false});
    await send('Page.navigate', {url: `${fixture.runtime.url}/?project=${project.id}&canvas=${canvasId}`});
    await until(`${gridMetrics}.count === 12 && ${gridMetrics}.loaded && ${gridMetrics}.ys.length === 4`, 'rendered 12-asset grid');
    const desktop = await evaluate(gridMetrics);
    assert.equal(desktop.xs.length, 3, JSON.stringify(desktop));
    assert.deepEqual(desktop.rows, [3, 3, 3, 3]);
    assert(desktop.borderless, 'asset previews have no card border');
    assert(desktop.previewLongEdge>=350, 'Agent previews are enlarged');
    assert(desktop.mediaFit, 'Agent media fills the preview without empty side panels: '+JSON.stringify(desktop));
    assert(desktop.groupHeight < 1000, JSON.stringify(desktop));
    const beforeArrange = await evaluate(arrangementMetrics);
    const beforeStored = await api(`/api/canvases/${canvasId}`);
    await evaluate(`document.querySelector('button[aria-label="整理画布"]').click(); true`);
    await until(`document.querySelector('button[aria-label="撤销"]') && !document.querySelector('button[aria-label="撤销"]').disabled`, 'arrange committed to history');
    await Bun.sleep(1600);
    const afterArrange = await evaluate(arrangementMetrics);
    assert.notDeepEqual(afterArrange, beforeArrange, 'arrange canvas did not move the mixed roots');
    const arrangedGraph = await api(`/api/canvases/${canvasId}`);
    assert.equal(arrangedGraph.nodes.find((node: any) => node.id === ordinaryNodeId).parentNode, manualGroupId);
    assert.equal(arrangedGraph.nodes.find((node: any) => node.id === assetNodeIds[0]).parentNode, assetGroupId);
    await evaluate(`document.querySelector('button[aria-label="撤销"]').click(); true`);
    await until(`${arrangementMetrics}[${JSON.stringify(manualGroupId)}]?.x === ${beforeArrange[manualGroupId]?.x}`, 'undo restored ordinary group');
    const afterUndo = await evaluate(arrangementMetrics);
    assert.deepEqual(afterUndo, beforeArrange);
    await until(`fetch('/api/canvases/${canvasId}').then(r=>r.json()).then(r=>r.data.nodes.find(n=>n.id===${JSON.stringify(manualGroupId)}).position.x === ${beforeStored.nodes.find((node: any) => node.id === manualGroupId).position.x})`, 'undo saved the ordinary group position');
    await evaluate(`document.querySelector('.vue-flow__node[data-id="${assetGroupId}"] button[aria-label^="整理"]').click(); true`);
    await Bun.sleep(600);
    const localGraph = await api(`/api/canvases/${canvasId}`);
    assert.deepEqual(localGraph.nodes.find((node: any) => node.id === manualGroupId).position, beforeStored.nodes.find((node: any) => node.id === manualGroupId).position, 'local arrangement moved an ordinary group');
    await evaluate(`document.querySelector('button[aria-label="整理画布"]').click(); true`);
    await until(`${arrangementMetrics}[${JSON.stringify(manualGroupId)}]?.x === ${afterArrange[manualGroupId]?.x}`, 'second global arrangement moved the ordinary group');
    await evaluate(`document.querySelector('button[aria-label="保存"]').click(); true`);
    await until(`fetch('/api/canvases/${canvasId}').then(r=>r.json()).then(r=>r.data.nodes.find(n=>n.id===${JSON.stringify(manualGroupId)}).position.x !== ${beforeStored.nodes.find((node: any) => node.id === manualGroupId).position.x})`, 'global arrangement persisted');
    const savedArrange = await api(`/api/canvases/${canvasId}`);
    await screenshot('desktop-1440');
    await evaluate('window.__agentGridReload = true');
    await send('Page.reload');
    await until(`!window.__agentGridReload && ${gridMetrics}.count === 12 && ${gridMetrics}.loaded && ${gridMetrics}.ys.length === 4`, 'grid restored after reload');
    const restored = await evaluate(gridMetrics);
    assert.equal(restored.xs.length, 3);
    assert(restored.mediaFit, 'Agent media remains fitted after reload: '+JSON.stringify(restored));
    assert.deepEqual(restored.rows, [3, 3, 3, 3]);
    const afterReloadStored = await api(`/api/canvases/${canvasId}`);
    assert.deepEqual(afterReloadStored.nodes.find((node: any) => node.id === manualGroupId).position, savedArrange.nodes.find((node: any) => node.id === manualGroupId).position);
    assert.equal(afterReloadStored.nodes.find((node: any) => node.id === ordinaryNodeId).parentNode, manualGroupId);
    await send('Emulation.setDeviceMetricsOverride', {width: 390, height: 900, deviceScaleFactor: 1, mobile: false});
    await until(`${gridMetrics}.count === 12 && ${gridMetrics}.ys.length === 4`, 'grid at narrow viewport');
    const narrow = await evaluate(`({ ...${gridMetrics}, viewportWidth: window.innerWidth, documentWidth: document.documentElement.scrollWidth })`);
    assert(narrow.mediaFit, 'Agent media stays fitted at narrow viewport: '+JSON.stringify(narrow));
    assert(narrow.documentWidth <= narrow.viewportWidth, JSON.stringify(narrow));
    await screenshot('narrow-390');
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({passed: true, desktop, restored, narrow, screenshots: output}, null, 2));
} catch (error) {
    if (socket?.readyState === WebSocket.OPEN) await screenshot('failure').catch(() => undefined);
    throw error;
} finally {
    for (const request of pending.values()) clearTimeout(request.timer);
    socket?.close();
    if (browser.exitCode === null) {
        browser.kill();
        await Promise.race([new Promise(done => browser.once('exit', done)), Bun.sleep(3000)]);
    }
    await fixture.close();
    assert.equal(dirname(directory), resolve(tmpdir()));
    for (let attempt = 0; attempt < 30; attempt++) {
        try {
            rmSync(directory, {recursive: true, force: true, maxRetries: 2, retryDelay: 100});
            break;
        } catch (error) {
            if (attempt === 29) throw error;
            await Bun.sleep(200);
        }
    }
}
