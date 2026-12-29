import {fixtureCanvasCommand} from '../../server/test/fixtures/canvasCommand';
// bun run build && bun apps/web/test/image-creation-smoke.ts
// Isolated services and data; no paid requests or GPU inference.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {fixturePng, imageCreationFixture} from '../../server/test/fixtures/imageCreation';
import {inspectFrame} from '../../server/src/modules/media/mediaMetadata';

const root = resolve(import.meta.dir, '../../..');
const directory = mkdtempSync(join(tmpdir(), 'h3-canvas-input-ui-'));
const artifacts = resolve(root, '.cache/canvas-input-validation');
mkdirSync(artifacts, {recursive: true});
const fixture = await imageCreationFixture(directory, resolve(root, 'build/web'));
await fetch(fixture.runtime.url + '/api/workspace', {
    method: 'PUT',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({root: directory})
});
const edge = process.env.EDGE_EXECUTABLE || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const profile = join(directory, 'browser');
const browser = spawn(edge, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], {
    windowsHide: true,
    stdio: 'ignore'
});
let socket: WebSocket | undefined, nextId = 0;
const errors: string[] = [], passed: string[] = [];
const pending = new Map<number, {
    resolve: (data: any) => void;
    reject: (error: Error) => void;
    timer: ReturnType<typeof setTimeout>
}>();

function send(method: string, params: Record<string, unknown> = {}): Promise<any> {
    return new Promise((resolve, reject) => {
        const id = ++nextId;
        const timer = setTimeout(() => {
            pending.delete(id);
            reject(Error('CDP timeout: ' + method));
        }, 15000);
        pending.set(id, {resolve, reject, timer});
        socket!.send(JSON.stringify({id, method, params}));
    });
}

async function evaluate(expression: string) {
    const result = await send('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true});
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result?.value;
}

const visible = (selector: string) => `[...document.querySelectorAll(${JSON.stringify(selector)})].find(e=>e.getClientRects().length)`;

async function until(expression: string, label: string) {
    for (let i = 0; i < 200; i++) {
        if (await evaluate(expression)) return;
        await Bun.sleep(100);
    }
    throw Error(label + ': ' + await evaluate('document.body.innerText.slice(-5000)'));
}

async function click(label: string, scope = 'body') {
    const target = `[...document.querySelectorAll(${JSON.stringify(scope + ' button')})].find(e=>e.getClientRects().length && (e.textContent.trim()===${JSON.stringify(label)} || e.getAttribute('aria-label')===${JSON.stringify(label)} || e.querySelector(':scope > span')?.textContent.trim()===${JSON.stringify(label)}))`;
    await until(`!!(${target}) && !(${target}).disabled`, 'Button unavailable: ' + label);
    await evaluate(`(${target}).click()`);
}

async function fill(selector: string, value: string, event = 'input') {
    await until(`!!(${visible(selector)}) && !(${visible(selector)}).disabled`, 'Field unavailable: ' + selector);
    await evaluate(`(()=>{const e=${visible(selector)};e.value=${JSON.stringify(value)};e.dispatchEvent(new Event(${JSON.stringify(event)},{bubbles:true}));})()`);
}

async function screenshot(name: string) {
    const result = await send('Page.captureScreenshot', {format: 'png'});
    writeFileSync(join(artifacts, name + '.png'), Buffer.from(result.data, 'base64'));
}

async function reload() {
    await send('Page.reload');
    await Bun.sleep(300);
    await until("document.readyState==='complete' && !document.querySelector('.appShell')?.inert", 'reload');
}

async function openParameters() {
    await evaluate(`(${visible('button[aria-label="图片参数"]')}).click()`);
    await until(`!!(${visible('.imageSettings')})`, 'parameter panel');
}

async function chooseMode(label: string) {
    await evaluate("document.querySelector('.creationModeButton').click()");
    await until(`!!(${visible('.creationModeOption')})`, 'creation mode menu');
    await screenshot('creation-mode-menu');
    await evaluate(`[...document.querySelectorAll('.creationModeOption')].find(e=>e.textContent.trim()===${JSON.stringify(label)}).click()`);
}

async function storedCanvas() {
    return evaluate("fetch('/api/canvases/'+decodeURIComponent(location.pathname.split('/canvas/')[1] || '')).then(r=>r.json()).then(r=>r.data)");
}


async function api(path: string, body?: unknown, method = 'POST') {body=await fixtureCanvasCommand(fixture.runtime.url,path,body,method);
    const r = await fetch(fixture.runtime.url + path, body === undefined ? undefined : {
        method,
        headers: {'content-type': 'application/json'},
        body: JSON.stringify(body)
    });
    const result = await r.json();
    assert(r.ok, JSON.stringify(result));
    return result.data;
}

async function point(selector: string) {
    return evaluate(`(()=>{const e=${visible(selector)};if(!e)throw Error('Missing '+${JSON.stringify(selector)});e.scrollIntoView({block:'nearest',inline:'nearest'});const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
}

async function pointerClick(selector: string, modifiers = 0) {
    const p = await point(selector);
    await send('Input.dispatchMouseEvent', {type: 'mousePressed', ...p, button: 'left', clickCount: 1, modifiers});
    await send('Input.dispatchMouseEvent', {type: 'mouseReleased', ...p, button: 'left', clickCount: 1, modifiers});
}

async function selectMediaNode(id: string, modifiers = 0) {
    const p = await evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(node(id) + ' .nodeFooter')}) || document.querySelector(${JSON.stringify(node(id) + ' .contentCard')});if(!e)throw Error('Missing media card');e.scrollIntoView({block:'nearest',inline:'nearest'});const r=e.getBoundingClientRect();return {x:r.left+Math.min(20,r.width/2),y:r.top+r.height/2}})()`);
    await send('Input.dispatchMouseEvent', {type: 'mousePressed', ...p, button: 'left', clickCount: 1, modifiers});
    await send('Input.dispatchMouseEvent', {type: 'mouseReleased', ...p, button: 'left', clickCount: 1, modifiers});
}

async function assertNoImagePreview() {
    assert.equal(await evaluate(`!!document.querySelector('.el-image-viewer')`), false, 'Clicking a canvas image must not open a large image preview');
}

async function openMoreOperations() {
    await until(`!!document.querySelector('.nodeComposer .composerMore')`, 'more operations');
    await evaluate(`document.querySelector('.nodeComposer .composerMore').open=true`);
}

async function drag(from: string, to: string | { x: number; y: number }) {
    const start = await point(from), end = typeof to === 'string' ? await point(to) : to;
    await send('Input.dispatchMouseEvent', {type: 'mouseMoved', ...start});
    await send('Input.dispatchMouseEvent', {type: 'mousePressed', ...start, button: 'left', clickCount: 1});
    for (let i = 1; i <= 12; i++) await send('Input.dispatchMouseEvent', {
        type: 'mouseMoved',
        x: start.x + (end.x - start.x) * i / 12,
        y: start.y + (end.y - start.y) * i / 12,
        buttons: 1
    });
    await send('Input.dispatchMouseEvent', {type: 'mouseReleased', ...end, button: 'left', clickCount: 1});
    await Bun.sleep(150);
}

const node = (id: string) => `.vue-flow__node[data-id="${id}"]`;
const source = (id: string) => node(id) + ' .nodeHandle.source';
const target = (id: string, port: string) => node(id) + ` .nodeHandle.target[data-handleid="${port}"]`;

async function saved() {
    try {
        await until("document.querySelector('.saveState')?.getAttribute('title')==='已保存'", 'canvas saved');
    } catch (error) {
        throw Error(String(error) + '\nFailed requests: ' + JSON.stringify(await evaluate('window.__canvasSmokeFailures || []')));
    }
    await Bun.sleep(200);
    return storedCanvas();
}

async function chooseModel(selector: string, label: string) {
    await pointerClick(selector);
    await until(`[...document.querySelectorAll('.el-select-dropdown__item')].some(e=>e.getClientRects().length&&e.textContent.includes(${JSON.stringify(label)}))`, 'model option');
    await evaluate(`[...document.querySelectorAll('.el-select-dropdown__item')].find(e=>e.getClientRects().length&&e.textContent.includes(${JSON.stringify(label)})).click()`);
}

async function generateThroughPreview(label: string) {
    await click(label, '.nodeComposer');
    await until(`[...document.querySelectorAll('.el-dialog')].some(e=>e.getClientRects().length&&e.textContent.includes('核对生成提交计划'))`, 'generation submission preview');
    await click('确认并生成', '.el-dialog__footer');
    await until(`![...document.querySelectorAll('.el-dialog')].some(e=>e.getClientRects().length&&e.textContent.includes('核对生成提交计划'))`, 'generation preview closes after confirmation');
}

try {
    const portFile = join(profile, 'DevToolsActivePort');
    for (let i = 0; i < 100 && !existsSync(portFile); i++) await Bun.sleep(100);
    assert(existsSync(portFile), 'Edge did not start');
    const port = readFileSync(portFile, 'utf8').split(/\r?\n/)[0];
    const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    socket = new WebSocket(targets.find((t: any) => t.type === 'page').webSocketDebuggerUrl);
    await new Promise((done, reject) => {
        socket!.addEventListener('open', done, {once: true});
        socket!.addEventListener('error', reject, {once: true});
    });
    socket.addEventListener('message', event => {
        const m = JSON.parse(String(event.data));
        const request = pending.get(m.id);
        if (request) {
            clearTimeout(request.timer);
            pending.delete(m.id);
            m.error ? request.reject(Error(JSON.stringify(m.error))) : request.resolve(m.result);
        }
        if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    });
    await send('Runtime.enable');
    await send('Page.enable');
    await send('Page.addScriptToEvaluateOnNewDocument', {
        source: `(() => {
    window.__canvasSmokeFailures = [];
    const originalFetch = window.fetch;
    window.fetch = async (...args) => {
      const response = await originalFetch(...args);
      if (!response.ok) {
        const url = String(args[0] instanceof Request ? args[0].url : args[0]);
        if (url.includes('/api/canvases/')) window.__canvasSmokeFailures.push({ url, status: response.status, body: await response.clone().text().catch(() => '') });
      }
      return response;
    };
  })();`
    });
    await send('Emulation.setDeviceMetricsOverride', {width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false});

    const project = await api('/api/canvas-projects', {
        requestId: crypto.randomUUID(),
        name: '画布引用验证',
        directory
    });
    const projectId = project.id, canvasId = project.firstCanvas.id;
    // Matching the configured 16:9 request keeps this smoke test focused on exact
    // reference-byte transport without invoking the production frame-cropping path.
    const aBytes = fixturePng(0, 240, 135);
    const bBytes = fixturePng(1, 240, 135);
    const uploaded = await (await fetch(fixture.runtime.url + '/api/uploads?name=B.png', {
        method: 'POST',
        headers: {'content-type': 'image/png'},
        body: bBytes
    })).json();
    const aFile = join(directory, 'A.png');
    writeFileSync(aFile, aBytes);
    const make = (id: string, type: string, x: number, y: number, data: any) => ({
        id,
        type,
        position: {x, y},
        data: {label: id, status: 'idle', projectId, canvasId, referenceMode: 'live', ...data}
    });
    await api('/api/canvases/' + canvasId, {
        nodes: [
            make('A', 'image', 70, 70, {}), make('B', 'image', 70, 420, {
                url: uploaded.data.url,
                mediaName: 'B.png',
                status: 'done'
            }),
            make('V', 'videoGeneration', 520, 70, {
                modelId: 'cloud-video',
                prompt: '保持主体，让镜头缓慢推进',
                params: {duration: 5, ratio: '16:9', resolution: '768p', fps: 24}
            }),
            make('G', 'imageGeneration', 1080, 70, {
                modelId: 'gpt-image',
                prompt: '保持图片主体，调整光线',
                params: {count: 2, ratio: '1:1', resolution: 'standard', background: 'auto'}
            })
        ], edges: [], viewport: {x: 0, y: 0, zoom: 0.9}
    }, 'PUT');
    await send('Emulation.setDeviceMetricsOverride', {width: 1920, height: 1280, deviceScaleFactor: 1, mobile: false});
    await send('Page.navigate', {url: fixture.runtime.url + '/?project=' + projectId + '&canvas=' + canvasId});
    await until("document.querySelectorAll('.vue-flow__node').length===4&&!document.querySelector('.appShell')?.inert", 'canvas ready');
    await Bun.sleep(700);
    await drag(source('A'), target('V', 'image'));
    await drag(source('B'), target('V', 'image'));
    await drag(source('A'), target('G', 'reference'));
    let doc = await saved();
    assert.equal(doc.edges.length, 3, 'fan-out preserves both prior links');
    await pointerClick(node('V') + ' .titleBar');
    assert.equal(await evaluate(`!!document.querySelector('${node('V')} .nodeBottomPanel')`), false, 'selection keeps generation editor closed');
    await until(`!!document.querySelector('.nodeComposer .generationPanel')`, 'video composer');
    await pointerClick('.nodeComposer .paramRow .el-select__wrapper');
    await until(`!![...document.querySelectorAll('.el-popper')].find(e=>e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden')`, 'visible model menu');
    await send('Input.dispatchKeyEvent', {type: 'keyDown', key: 'Escape', code: 'Escape'});
    await send('Input.dispatchKeyEvent', {type: 'keyUp', key: 'Escape', code: 'Escape'});
    await until(`![...document.querySelectorAll('.el-popper')].some(e=>e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden')`, 'escape closes model menu');
    assert(await evaluate(`!!document.querySelector('.nodeComposer')&&getComputedStyle(document.querySelector('.nodeComposer')).display!=='none'`), 'Escape closes the active parameter menu without hiding the composer');
    await send('Input.dispatchKeyEvent', {type: 'keyDown', key: 'Escape', code: 'Escape'});
    await send('Input.dispatchKeyEvent', {type: 'keyUp', key: 'Escape', code: 'Escape'});
    await until(`getComputedStyle(document.querySelector('.nodeComposer')).display==='none'`, 'escape closes composer');
    await pointerClick(node('V') + ' .titleBar');
    await until(`!!document.querySelector('.nodeComposer .generationPanel')`, 'reopened video composer');
    await evaluate("document.querySelector('.zoomButton').click()");
    await until("!![...document.querySelectorAll('.zoomMenu')].find(e=>e.getClientRects().length)", 'zoom controls');
    for (let step = 0; step < 8 && await evaluate("Number(document.querySelector('.zoomButton').textContent.replace('%','').trim())>52"); step++) await evaluate("[...document.querySelectorAll('.zoomMenu button')].find(button=>button.textContent.trim()==='缩小').click()");
    await until("Number(document.querySelector('.zoomButton').textContent.replace('%','').trim())<=52", '45 percent zoom');
    assert(await evaluate("!!document.querySelector('.vue-flow__node[data-id=\"V\"] .nodeSkeleton.lowZoom .nodeHandle.source')"), 'Port remains present at low zoom');
    await evaluate("document.querySelector('.zoomButton').click()");
    const dragInitial = await evaluate("(()=>{const r=document.querySelector('.vue-flow__node[data-id=\"V\"]').getBoundingClientRect();return {left:r.left,top:r.top}})()");
    const dragStart = await point(node('V') + ' .titleBar');
    await send('Input.dispatchMouseEvent', {type: 'mouseMoved', ...dragStart});
    await send('Input.dispatchMouseEvent', {type: 'mousePressed', ...dragStart, button: 'left', clickCount: 1});
    for (let step = 1; step <= 6; step++) await send('Input.dispatchMouseEvent', {
        type: 'mouseMoved',
        x: dragStart.x + step * 12,
        y: dragStart.y + step * 8,
        buttons: 1
    });
    await Bun.sleep(100);
    const dragPlacement = await evaluate("(()=>{const n=document.querySelector('.vue-flow__node[data-id=\"V\"]')?.getBoundingClientRect(),c=document.querySelector('.nodeComposer')?.getBoundingClientRect();return {node:n&&{left:n.left,top:n.top,bottom:n.bottom},composer:c&&{left:c.left,top:c.top,height:c.height},visible:getComputedStyle(document.querySelector('.nodeComposer')).display!=='none'}})()");
    assert(dragPlacement.visible && dragPlacement.node && dragPlacement.composer, 'Composer remains visible while dragging');
    assert(Math.abs(dragPlacement.node.left - dragInitial.left) > 20, 'Node moves while dragging: ' + JSON.stringify({
        dragInitial,
        placement: dragPlacement
    }));
    const below = Math.abs(dragPlacement.composer.top - (dragPlacement.node.bottom + 12));
    const above = Math.abs(dragPlacement.composer.top - (dragPlacement.node.top - dragPlacement.composer.height - 12));
    assert(Math.min(below, above) < 4, 'Composer stays anchored during node drag');
    await send('Input.dispatchMouseEvent', {
        type: 'mouseReleased',
        x: dragStart.x + 72,
        y: dragStart.y + 48,
        button: 'left',
        clickCount: 1
    });
    await evaluate("document.querySelector('.zoomButton').click();[...document.querySelectorAll('.zoomMenu button')].find(button=>button.textContent.trim()==='适合屏幕').click()");
    await until("Number(document.querySelector('.zoomButton').textContent.replace('%','').trim())>=50", 'fit canvas');
    for (let step = 0; step < 8 && await evaluate("Number(document.querySelector('.zoomButton').textContent.replace('%','').trim())<95"); step++) {
        if (!await evaluate("!![...document.querySelectorAll('.zoomMenu')].find(e=>e.getClientRects().length)")) await evaluate("document.querySelector('.zoomButton').click()");
        await evaluate("[...document.querySelectorAll('.zoomMenu button')].find(button=>button.textContent.trim()==='放大').click()");
        await Bun.sleep(180);
    }
    await until("Number(document.querySelector('.zoomButton').textContent.replace('%','').trim())>=95", 'restore canvas to about 100 percent zoom');
    if (await evaluate("!![...document.querySelectorAll('.zoomMenu')].find(e=>e.getClientRects().length)")) await evaluate("document.querySelector('.zoomButton').click()");
    await evaluate("document.querySelector('.zoomButton').click();[...document.querySelectorAll('.zoomMenu button')].find(button=>button.textContent.trim()==='适合屏幕').click()");
    await Bun.sleep(400);
    if (await evaluate("!![...document.querySelectorAll('.zoomMenu')].find(e=>e.getClientRects().length)")) await evaluate("document.querySelector('.zoomButton').click()");
    passed.push('At 45% zoom, ports remain visible and the anchored composer follows a node during drag');
    await evaluate(`document.querySelector('.nodeComposer .referenceSection summary').click()`);
    await until(`document.querySelectorAll('.nodeComposer .referenceList article').length===2`, 'two input cards');
    assert((await evaluate(`document.querySelector('.nodeComposer .referenceSection').textContent`)).includes('不支持直接传入角色多视图'));
    assert((await evaluate(`document.querySelector('.nodeComposer .inputReferences').textContent`)).includes('尚未就绪'));
    const dom = await send('DOM.getDocument');
    const input = await send('DOM.querySelector', {nodeId: dom.root.nodeId, selector: node('A') + ' input[type=file]'});
    await send('DOM.setFileInputFiles', {nodeId: input.nodeId, files: [aFile]});
    await until(`!!document.querySelector('${node('A')} .assetMedia img')`, 'upload after connection');
    await until(`!document.querySelector('.nodeComposer .inputReferences .referenceError')`, 'live input updates');
    await screenshot('live-multiple-references');
    await evaluate(`document.querySelector('.nodeComposer .referenceSection summary').click()`);
    await generateThroughPreview('生成视频');
    for (let i = 0; i < 100 && !fixture.videoRequests.length; i++) await Bun.sleep(100);
    assert.equal(fixture.videoRequests.length, 1);
    assert.equal(fixture.videoRequests[0].images.length, 2);
    assert.equal(fixture.videoRequests[0].images[0].url, 'data:image/png;base64,' + aBytes.toString('base64'));
    assert.equal(fixture.videoRequests[0].images[1].url, 'data:image/png;base64,' + bBytes.toString('base64'));
    fixture.controls.videoStatus = 'Failed';
    await until(`!document.querySelector('.nodeComposer .sendButton')?.classList.contains('is-loading')`, 'video settles');
    passed.push('Real pointer connections retain fan-out and multiple inputs; uploading after connecting submits both exact image byte streams');
    await evaluate(`document.querySelector('.nodeComposer .referenceSection summary').click()`);
    await evaluate(`document.querySelectorAll('.nodeComposer .referenceList button[title="向前移动引用"]')[1].click()`);
    await evaluate(`document.querySelector('.nodeComposer .referenceSection summary').click()`);
    await generateThroughPreview('生成视频');
    for (let i = 0; i < 100 && fixture.videoRequests.length < 2; i++) await Bun.sleep(100);
    assert.equal(fixture.videoRequests[1].images[0].url, 'data:image/png;base64,' + bBytes.toString('base64'));
    assert.equal(fixture.videoRequests[1].images[0].role, 'first_frame');
    assert.equal(fixture.videoRequests[1].images[1].role, 'last_frame');
    await until(`!document.querySelector('.nodeComposer .sendButton')?.classList.contains('is-loading')`, 'second video settles');
    passed.push('Reordering reference cards changes first/last roles in the actual provider request');
    await pointerClick(node('G') + ' .titleBar');
    await until(`!!document.querySelector('.nodeComposer .imageEditPanel')`, 'image composer');
    await generateThroughPreview('生成图片');
    await openMoreOperations();
    await until(`document.querySelectorAll('.nodeComposer .composerMoreBody .candidate').length===2`, 'two edited images');
    assert.equal(fixture.imageRequests.at(-1).references[0], aBytes.toString('base64'));
    await evaluate(`document.querySelectorAll('.nodeComposer .composerMoreBody .candidate')[1].querySelector('.candidateActions button').click()`);
    doc = await saved();
    const output = doc.nodes.find((n: any) => n.id === 'G').data.url;
    assert.equal(doc.nodes.find((n: any) => n.id === 'G').data.selectedImageAssetId, doc.nodes.find((n: any) => n.id === 'G').data.imageBatches[0].assets[1].assetId);
    await reload();
    await pointerClick(node('G') + ' .titleBar');
    await openMoreOperations();
    await until(`document.querySelectorAll('.nodeComposer .composerMoreBody .candidate').length===2`, 'history restored');
    assert.equal((await storedCanvas()).nodes.find((n: any) => n.id === 'G').data.url, output);
    passed.push('GPT image editing receives the reference bytes; choosing candidate two persists as the output across reload');
    await evaluate(`document.querySelector('.nodeComposer .composerMore').open=false`);
    await assertNoImagePreview();
    await selectMediaNode('A');
    await assertNoImagePreview();
    await until(`!!document.querySelector('.nodeComposer .assetComposer')`, 'image material composer');
    assert.equal(await evaluate(`!!document.querySelector('.selectionToolbar')`), false, 'Single image material uses one anchored editor');
    await evaluate(`document.querySelector('.nodeComposer .composerHead button').click()`);
    await until(`getComputedStyle(document.querySelector('.nodeComposer')).display==='none'`, 'material composer closes');
    await selectMediaNode('A');
    await until(`!!document.querySelector('.nodeComposer .assetComposer')`, 'image material composer reopens');
    await send('Input.dispatchKeyEvent', {type: 'keyDown', key: 'Shift', code: 'ShiftLeft', modifiers: 8});
    await selectMediaNode('B', 8);
    await send('Input.dispatchKeyEvent', {type: 'keyUp', key: 'Shift', code: 'ShiftLeft'});
    await assertNoImagePreview();
    await until("document.querySelectorAll('.vue-flow__node.selected').length===2&&!!document.querySelector('.selectionHandle')", 'multi selection');
    await drag('.selectionHandle', node('G') + ' .titleBar');
    doc = await saved();
    assert.equal(doc.edges.filter((e: any) => e.target === 'G').length, 2);
    passed.push('Multi-selection drag connects every selected image without duplicating existing connections');
    await assertNoImagePreview();
    await pointerClick(node('G') + ' .titleBar');
    await assertNoImagePreview();
    await until(`document.querySelectorAll('.vue-flow__node.selected').length===1&&document.querySelector('${node('G')}').classList.contains('selected')&&!!document.querySelector('.selectionHandle')`, 'generated image selected for branching');
    const branchDrop = await evaluate(`(()=>{for(const y of [800,900,700,1000,600,1100])for(const x of [1150,1050,1250,950,1350,850])if(document.elementFromPoint(x,y)?.classList.contains('vue-flow__pane'))return {x,y};return null})()`);
    assert(branchDrop, 'No visible empty canvas point for branch creation');
    await drag('.selectionHandle', branchDrop);
    await until("!!document.querySelector('.addNodeMenu')", 'create from selection');
    await evaluate("[...document.querySelectorAll('.addNodeMenu .nodeItem')].find(e=>e.textContent.includes('视频生成')).click()");
    await until("document.querySelectorAll('.vue-flow__node-videoGeneration').length===2", 'branch node created');
    doc = await saved();
    const branch = doc.nodes.find((n: any) => n.type === 'videoGeneration' && n.id !== 'V');
    assert(doc.edges.some((e: any) => e.source === 'G' && e.target === branch.id));
    assert.equal(doc.nodes.find((n: any) => n.id === 'G').data.url, output);
    await screenshot('branch-and-selected-output');
    passed.push('Dragging the selection handle into empty space opens a compatible node menu and creates a connected branch from the chosen candidate');


    await pointerClick(node(branch.id) + ' .titleBar');
    await until(`!!document.querySelector('.nodeComposer .generationPanel')`, 'new branch settings');
    await chooseModel('.nodeComposer .paramRow .el-select__wrapper', '云端视频模型');
    await fill('.nodeComposer textarea[aria-label="视频生成提示词"]', '让选中的候选画面动起来');
    await generateThroughPreview('生成视频');
    for (let i = 0; i < 100 && fixture.videoRequests.length < 3; i++) await Bun.sleep(100);
    const outputBytes = Buffer.from(await (await fetch(fixture.runtime.url + output)).arrayBuffer());
    const expectedBranchFrame = await inspectFrame(outputBytes, '16:9', {fitMode: 'cover', cropX: 0.5, cropY: 0.5});
    const submittedBranchFrame = Buffer.from(fixture.videoRequests[2].images[0].url.split(',')[1], 'base64');
    assert(expectedBranchFrame.bytes, 'Expected the server to prepare the selected image for the video aspect ratio');
    assert(submittedBranchFrame.equals(expectedBranchFrame.bytes), 'The branched video did not submit the selected candidate after the standard 16:9 frame preparation');
    await until(`!document.querySelector('.nodeComposer .sendButton')?.classList.contains('is-loading')`, 'branch settles');
    passed.push('The newly branched video submits candidate two as its actual first frame after reload');
    await pointerClick(node('G') + ' .titleBar');
    await evaluate(`document.querySelector('.nodeComposer button[aria-label="图片参数"]').click()`);
    await fill('.imageSettings select', 'qwen-image', 'change');
    await evaluate("document.body.click()");
    const beforeUnsupported = fixture.imageRequests.length;
    await click('生成图片', '.nodeComposer');
    await until("document.body.innerText.includes('仅支持文字生成')", 'unsupported reference warning');
    assert.equal(fixture.imageRequests.length, beforeUnsupported);
    assert.equal((await saved()).edges.filter((e: any) => e.target === 'G').length, 2);
    passed.push('Switching to a text-only image model preserves references and blocks generation before contacting the provider');
    // The source remains intact while editing creates independent image / generation nodes.
    await click('编辑图片', '.nodeComposer');
    await until("document.querySelector('.imageEditor canvas')?.width===240", 'image editor ready');
    await Bun.sleep(350);
    const cropBounds = await evaluate("(()=>{const r=document.querySelector('.imageEditor canvas').getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height}})()");
    const cropHit = await evaluate(`(()=>{const x=${cropBounds.x + cropBounds.width / 4},y=${cropBounds.y + cropBounds.height / 4};return document.elementFromPoint(x,y)===document.querySelector('.imageEditor canvas')})()`);
    assert(cropHit, 'Image editor canvas is obscured at the crop drag point');
    await send('Input.dispatchMouseEvent', {
        type: 'mouseMoved',
        x: cropBounds.x + cropBounds.width / 4,
        y: cropBounds.y + cropBounds.height / 4
    });
    await send('Input.dispatchMouseEvent', {
        type: 'mousePressed',
        x: cropBounds.x + cropBounds.width / 4,
        y: cropBounds.y + cropBounds.height / 4,
        button: 'left',
        clickCount: 1
    });
    for (let step = 1; step <= 12; step++) await send('Input.dispatchMouseEvent', {
        type: 'mouseMoved',
        x: cropBounds.x + cropBounds.width * (.25 + .5 * step / 12),
        y: cropBounds.y + cropBounds.height * (.25 + .5 * step / 12),
        buttons: 1
    });
    await send('Input.dispatchMouseEvent', {
        type: 'mouseReleased',
        x: cropBounds.x + cropBounds.width * 3 / 4,
        y: cropBounds.y + cropBounds.height * 3 / 4,
        button: 'left',
        clickCount: 1
    });
    await screenshot('crop-selection');
    await click('保存为新图片', '.el-dialog');
    await until("!document.querySelector('.imageEditor')", 'crop created');
    doc = await saved();
    const cropped = doc.nodes.find((n: any) => n.data.label === 'G · 裁剪');
    assert(cropped);
    const cropBytes = Buffer.from(await (await fetch(fixture.runtime.url + cropped.data.url)).arrayBuffer());
    assert(Math.abs(cropBytes.readUInt32BE(16) - 120) <= 2 && Math.abs(cropBytes.readUInt32BE(20) - 80) <= 2, JSON.stringify({
        width: cropBytes.readUInt32BE(16),
        height: cropBytes.readUInt32BE(20)
    }));
    assert.notEqual(cropped.data.url, doc.nodes.find((n: any) => n.id === 'G').data.url);
    passed.push('Crop uses the actual drawn rectangle, produces a 120×80 PNG and preserves the source');
    await assertNoImagePreview();
    await pointerClick(node('G') + ' .titleBar');
    await until(`document.querySelector('.nodeComposer .composerHead strong')?.textContent==='G'`, 'source image selected for mask editing');
    await click('编辑图片', '.nodeComposer');
    await until("document.querySelector('.imageEditor canvas')?.width===240", 'mask editor');
    await Bun.sleep(350);
    await click('局部重绘', '.imageEditor');
    await pointerClick('.imageEditor canvas');
    await fill('.imageEditor textarea', '将选中部分改为柔和的红色');
    await click('创建编辑节点', '.el-dialog');
    await until("!document.querySelector('.imageEditor')", 'masked node created');
    doc = await saved();
    const masked = doc.nodes.find((n: any) => n.data.imageEdit?.mode === 'inpaint');
    assert(masked);
    assert.equal(masked.data.imageEdit.sourceUrl, doc.nodes.find((n: any) => n.id === 'G').data.url);
    await pointerClick(node(masked.id) + ' .titleBar');
    await generateThroughPreview('生成图片');
    await openMoreOperations();
    await until(`!!document.querySelector('.nodeComposer .composerMoreBody .candidate')`, 'masked edit result');
    const maskedRequest = fixture.imageRequests.at(-1);
    assert(maskedRequest.mask);
    assert.equal(maskedRequest.references[0], outputBytes.toString('base64'));
    // Decode alpha in the browser, so a blank or opaque mask cannot accidentally pass.
    const alpha = await evaluate(`(async()=>{const img=new Image();img.src=${JSON.stringify(masked.data.imageEdit.maskUrl)};await img.decode();const c=document.createElement('canvas');c.width=img.width;c.height=img.height;const x=c.getContext('2d');x.drawImage(img,0,0);return [x.getImageData(0,0,1,1).data[3],x.getImageData(120,80,1,1).data[3]]})()`);
    assert.deepEqual(alpha, [255, 0]);
    passed.push('Inpainting sends an actual PNG alpha mask with the exact source bytes to the image edit endpoint');
    await evaluate(`document.querySelector('.nodeComposer .composerMore').open=false`);
    await pointerClick(node('G') + ' .titleBar');
    await click('编辑图片', '.nodeComposer');
    await until("document.querySelector('.imageEditor canvas')?.width===240", 'expand editor');
    await Bun.sleep(350);
    await click('扩图', '.imageEditor');
    await click('创建编辑节点', '.el-dialog');
    await until("!document.querySelector('.imageEditor')", 'expansion node');
    doc = await saved();
    const expanded = doc.nodes.find((n: any) => n.data.imageEdit?.mode === 'expand');
    assert(expanded);
    const expandedImage = Buffer.from(await (await fetch(fixture.runtime.url + expanded.data.imageEdit.sourceUrl)).arrayBuffer());
    assert.equal(expandedImage.readUInt32BE(16), 360);
    assert.equal(expandedImage.readUInt32BE(20), 240);
    await pointerClick(node(expanded.id) + ' .titleBar');
    await generateThroughPreview('生成图片');
    await openMoreOperations();
    await until(`!!document.querySelector('.nodeComposer .composerMoreBody .candidate')`, 'expanded edit result');
    assert(fixture.imageRequests.at(-1).mask);
    await screenshot('image-edit-branches');
    passed.push('Expansion creates a padded image with matching transparent-area mask and submits both to GPT image editing');
    assert.deepEqual(errors, []);
    writeFileSync(join(artifacts, 'result.json'), JSON.stringify({
        passed,
        errors,
        imageRequests: fixture.imageRequests.length,
        videoRequests: fixture.videoRequests.length
    }, null, 2));
    console.log(JSON.stringify({passed: passed.length, artifacts}, null, 2));
} catch (error) {
    if (socket?.readyState === WebSocket.OPEN) await screenshot('failure').catch(() => undefined);
    writeFileSync(join(artifacts, 'failure.json'), JSON.stringify({passed, errors, error: String(error)}, null, 2));
    throw error;
} finally {
    for (const request of pending.values()) clearTimeout(request.timer);
    socket?.close();
    browser.kill();
    if (browser.exitCode === null) await Promise.race([new Promise(done => browser.once('exit', done)), Bun.sleep(3000)]);
    // Finish fixture jobs before closing the isolated server, also on a UI assertion failure.
    fixture.controls.videoStatus = 'Failed';
    const jobs = fixture.runtime.database.query("SELECT id FROM model_jobs WHERE status NOT IN ('succeeded','failed','cancelled','detached')").all() as {
        id: string
    }[];
    for (const job of jobs) for (let i = 0; i < 100; i++) {
        const result = await (await fetch(fixture.runtime.url + '/api/model/jobs/' + job.id)).json();
        if (['succeeded', 'failed', 'cancelled', 'detached'].includes(result.data.status)) break;
        if (result.data.status === 'submission_unknown') {
            await fetch(fixture.runtime.url + '/api/model/jobs/' + job.id + '/cancel', {method: 'POST'});
            break;
        }
        await Bun.sleep(100);
    }
    await fixture.close();
    if (dirname(directory) !== resolve(tmpdir())) throw Error('Unexpected fixture directory');
    try {
        rmSync(directory, {recursive: true, force: true, maxRetries: 8, retryDelay: 100});
    } catch {
        console.log('Browser profile retained at ' + directory);
    }
}
