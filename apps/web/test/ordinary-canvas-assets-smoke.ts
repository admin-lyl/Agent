import {fixtureCanvasCommand} from '../../server/test/fixtures/canvasCommand';
// Browser regression with isolated project data and deterministic models.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {attachmentFixture} from '../../server/test/fixtures/creationAttachments';
import {fixturePng} from '../../server/test/fixtures/imageCreation';
import type {AgentState} from '@h3-video/shared/agentProject';
import {canvasContentHash, canvasFingerprint} from '../../server/src/modules/canvas/canvasStore';

const root = resolve(import.meta.dir, '../../..');
const directory = mkdtempSync(join(tmpdir(), 'h3-ordinary-asset-ui-'));
const output = join(root, '.cache/ordinary-canvas-assets-validation');
mkdirSync(output, {recursive: true});
const fixture = await attachmentFixture(directory, join(root, 'build/web'));
const fixtureRequests: Record<string, unknown>[] = [];
fixture.store.saveDefaults({text: 'vision', image: 'gpt-image', video: 'cloud-video'});
fixture.runtime.database.query('INSERT OR REPLACE INTO settings(key,value) VALUES(?,?)').run('modelSetupV1', '1');

async function api(path: string, body?: unknown, method = body ? 'POST' : 'GET') {body=await fixtureCanvasCommand(fixture.runtime.url,path,body,method);
    const request: Record<string, unknown> = {at: Date.now(), path, method};
    if (body && typeof body === 'object') Object.assign(request, {commandId: (body as any).commandId,
        expectedRevision: (body as any).expectedDocumentRevision, requestFingerprint: canvasFingerprint(body)});
    const response = await fetch(fixture.runtime.url + path, {
        method,
        headers: {'Content-Type': 'application/json'},
        body: body ? JSON.stringify(body) : undefined
    });
    const result = await response.json();
    Object.assign(request, {receivedAt: Date.now(), status: response.status, errorCode: result.errorCode,
        revision: result.data?.documentRevision ?? result.data?.meta?.writeCommit?.documentRevision,
        contentHash: result.data?.contentHash ?? result.data?.meta?.writeCommit?.contentHash});
    fixtureRequests.push(request);
    assert(response.ok, result.message);
    return result.data;
}

const project = await api('/api/canvas-projects', {
    requestId: crypto.randomUUID(),
    name: '普通画布资产界面验证',
    directory
});
const canvasId = project.firstCanvas.id, endpoint = '/api/projects/' + project.id + '/agent';
const graph = {
    toonflowCanvas: true, version: 2,
    nodes: [
        {
            id: 'script',
            type: 'storyboardShot',
            position: {x: 20, y: 30},
            style: {width: '480px'},
            data: {
                label: '进入办公室',
                shotId: 'shot',
                script: '人物推门进入办公室',
                text: '人物推门进入办公室',
                duration: 5,
                subtitle: '保留原字幕',
                width: 480
            }
        },
        {
            id: 'video',
            type: 'videoGeneration',
            position: {x: 530, y: 30},
            style: {width: '480px'},
            data: {
                label: '原视频节点',
                shotId: 'shot',
                prompt: '人物推门进入办公室',
                status: 'idle',
                width: 480,
                params: {ratio: '16:9', duration: 5, resolution: '480p'}
            }
        },
        {
            id: 'merge',
            type: 'videoMerge',
            position: {x: 1040, y: 30},
            style: {width: '480px'},
            data: {label: '成片', shotOrder: ['shot'], status: 'idle', width: 480}
        },
    ], edges: [], viewport: {x: 0, y: 0, zoom: .8}, meta: {name: '手工画布'},
};
await api('/api/canvases/' + canvasId, graph, 'PUT');
let state: AgentState = await api(endpoint + '/initialize', {canvasId});
const refs = [];
for (let i = 0; i < 2; i++) {
    const name = 'look-' + i + '.png';
    writeFileSync(join(project.directory, name), fixturePng(i + 1));
    refs.push(await api(endpoint + '/references/files', {path: name}));
}
state = await api(endpoint);
await api(endpoint, {
    revision: state.revision, canvasId, artifacts: {
        ...state.artifacts, assets: [
            {
                id: 'person',
                kind: 'character',
                title: '小林',
                prompt: '固定人物身份',
                adoptedReferenceId: refs[0].id,
                referenceIds: [],
                locked: false
            },
            {
                id: 'casual',
                kind: 'look',
                title: '蓝色便装',
                parentId: 'person',
                prompt: '便装',
                clothing: '蓝色外套',
                adoptedReferenceId: refs[0].id,
                referenceIds: [],
                locked: false
            },
            {
                id: 'uniform',
                kind: 'look',
                title: '工作制服',
                parentId: 'person',
                prompt: '工作造型',
                clothing: '黑色制服',
                adoptedReferenceId: refs[1].id,
                referenceIds: [],
                locked: false
            },
        ]
    }
}, 'PUT');

const browser = spawn(process.env.EDGE_EXECUTABLE || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--remote-debugging-port=0', '--user-data-dir=' + join(directory, 'browser'), 'about:blank',
], {windowsHide: true, stdio: 'ignore'});
let socket: WebSocket | undefined, sequence = 0;
const pending = new Map<number, {
    resolve: (value: any) => void;
    reject: (error: Error) => void;
    timer: ReturnType<typeof setTimeout>
}>();
const errors: string[] = [];
// Identity/revision diagnostics only: never record prompts, reference bytes or full documents.
const canvasRequests = new Map<string, Record<string, unknown>>();
const diagnosticReads: Promise<void>[] = [];
const timeline: unknown[] = [];
const passed = ['manual look changes shared across original nodes', 'asset and ordinary shot locate each other', 'storyboard preparation is idempotent and preserves layout', 'image preview cancellation does not submit', 'confirmed image inputs use selected assets', 'adoption reuses original video and preserves subtitles/order', 'video preview and submission use frozen storyboard first frame', 'asset changes mark dependent image/video/film for update'];

function cdp(method: string, params: any = {}): Promise<any> {
    return new Promise((resolve, reject) => {
        const id = ++sequence, timer = setTimeout(() => {
            pending.delete(id);
            reject(Error(method + ' timeout'));
        }, 15000);
        pending.set(id, {resolve, reject, timer});
        socket!.send(JSON.stringify({id, method, params}));
    });
}

async function evaluate(expression: string) {
    const result = await cdp('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true});
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result?.value;
}

async function until(expression: string, label: string) {
    for (let i = 0; i < 180; i++) {
        if (await evaluate(expression)) return;
        await Bun.sleep(100);
    }
    throw Error(label + ' / ' + await evaluate('document.body.innerText.slice(-5000)'));
}

async function clickText(scope: string, label: string) {
    const element = '[...document.querySelectorAll(' + JSON.stringify(scope) + ')].find(e=>e.getClientRects().length&&(e.textContent.trim()===' + JSON.stringify(label) + '||e.getAttribute("aria-label")===' + JSON.stringify(label) + '))';
    await until('!!(' + element + ')&&!(' + element + ').disabled', label);
    await evaluate('(' + element + ').click()');
}

async function screenshot(name: string) {
    await Bun.sleep(350); // Let dialog and viewport transitions settle before capturing evidence.
    const result = await cdp('Page.captureScreenshot', {format: 'png'});
    writeFileSync(join(output, name + '.png'), Buffer.from(result.data, 'base64'));
}

async function pressEscape() {
    await cdp('Input.dispatchKeyEvent', {type: 'keyDown', key: 'Escape', code: 'Escape'});
    await cdp('Input.dispatchKeyEvent', {type: 'keyUp', key: 'Escape', code: 'Escape'});
}

const node = (id: string) => '[data-id="' + id + '"]';

async function selectNode(id: string) {
    const title = await evaluate('document.querySelector(' + JSON.stringify(node(id) + ' .labelText') + ')?.textContent.trim()');
    assert(title, 'Missing node label: ' + id);
    await evaluate('document.querySelector(' + JSON.stringify(node(id) + ' .titleBar') + ').click()');
    await until('document.querySelector(".nodeComposer .composerHead strong")?.textContent===' + JSON.stringify(title) + '&&getComputedStyle(document.querySelector(".nodeComposer")).display!=="none"', 'selected node composer: ' + id);
}

async function openDetails() {
    await until('!!document.querySelector(".nodeComposer .composerMore")', 'more operations');
    await evaluate('document.querySelector(".nodeComposer .composerMore").open=true');
    await until('document.querySelector(".nodeComposer .composerMore").open', 'more operations expanded');
}

async function closeDetails() {
    await evaluate('document.querySelector(".nodeComposer .composerMore").open=false');
}

const canvasExpression = 'fetch(' + JSON.stringify('/api/canvases/' + canvasId) + ').then(r=>r.json()).then(r=>r.data)';
const dialogOpen = "[...document.querySelectorAll('.el-dialog')].some(e=>e.getClientRects().length&&e.textContent.includes('核对生成提交计划'))";
try {
    const portFile = join(directory, 'browser/DevToolsActivePort');
    for (let i = 0; i < 100 && !existsSync(portFile); i++) await Bun.sleep(100);
    assert(existsSync(portFile), 'Edge did not start');
    const port = readFileSync(portFile, 'utf8').split(/\r?\n/)[0];
    const tabs = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
    socket = new WebSocket(tabs.find((tab: any) => tab.type === 'page').webSocketDebuggerUrl);
    await new Promise((ok, no) => {
        socket!.addEventListener('open', ok, {once: true});
        socket!.addEventListener('error', no, {once: true});
    });
    socket.addEventListener('message', event => {
        const message = JSON.parse(String(event.data)), request = pending.get(message.id);
        if (request) {
            clearTimeout(request.timer);
            pending.delete(message.id);
            message.error ? request.reject(Error(JSON.stringify(message.error))) : request.resolve(message.result);
        }
        if (message.method === 'Runtime.exceptionThrown') errors.push(message.params.exceptionDetails.exception?.description || message.params.exceptionDetails.text);
        if (message.method === 'Network.requestWillBeSent') {
            const {requestId, request} = message.params;
            const path = new URL(request.url).pathname;
            if (path === '/api/canvases/' + canvasId || path.startsWith(endpoint)) {
                let body: any;
                try {body = JSON.parse(request.postData || '{}');} catch {}
                canvasRequests.set(requestId, {at: Date.now(), path, method: request.method,
                    commandId: body?.commandId, expectedRevision: body?.expectedDocumentRevision,
                    nodeSizes: body?.nodes?.map((node: any) => ({id: node.id, width: node.data?.width, styleWidth: node.style?.width})),
                    requestFingerprint: request.postData ? canvasFingerprint(body) : undefined,
                    snapshotHash: body?.nodes ? canvasContentHash(Object.fromEntries(Object.entries(body).filter(([key]) => !['commandId', 'expectedDocumentRevision'].includes(key)))) : undefined});
            }
        }
        if (message.method === 'Network.responseReceived') {
            const item = canvasRequests.get(message.params.requestId);
            if (item) item.status = message.params.response.status;
        }
        if (message.method === 'Network.loadingFinished' && canvasRequests.has(message.params.requestId)) {
            const item = canvasRequests.get(message.params.requestId)!;
            diagnosticReads.push(cdp('Network.getResponseBody', {requestId: message.params.requestId}).then(result => {
                const value = JSON.parse(result.body), data = value.data;
                Object.assign(item, {receivedAt: Date.now(), errorCode: value.errorCode,
                    revision: data?.documentRevision ?? data?.meta?.writeCommit?.documentRevision,
                    contentHash: data?.contentHash ?? data?.meta?.writeCommit?.contentHash,
                    receiptCommandId: data?.commandId ?? data?.meta?.writeCommit?.commandId});
                if (data?.document?.nodes) item.savedSizes = data.document.nodes.map((node: any) => ({id: node.id, width: node.data?.width, styleWidth: node.style?.width}));
            }).catch(() => {}));
        }
    });
    await cdp('Runtime.enable');
    await cdp('Network.enable');
    await cdp('Page.enable');
    await cdp('Page.addScriptToEvaluateOnNewDocument', {source: 'window.__H3_CANVAS_DIAGNOSTICS__=[]'});
    await cdp('Emulation.setDeviceMetricsOverride', {width: 1600, height: 1100, deviceScaleFactor: 1, mobile: false});
    await cdp('Page.navigate', {url: fixture.runtime.url + '/?project=' + project.id + '&canvas=' + canvasId});
    await until("!!document.querySelector('.creationAssistant')&&!document.querySelector('.canvasLoading')&&!document.querySelector('.appShell')?.inert&&!!document.querySelector('[data-id=\"script\"]')", 'canvas ready');
    await selectNode('script');
    await openDetails();
    let placement = await evaluate('(()=>{const composer=document.querySelector(".nodeComposer").getBoundingClientRect(),assistant=document.querySelector(".creationAssistant").getBoundingClientRect();return {composer:{left:composer.left,right:composer.right},assistant:{left:assistant.left,right:assistant.right},canvas:document.querySelector(".vue-flow").getBoundingClientRect().toJSON()}})()');
    assert(placement.composer.right <= placement.assistant.left && placement.composer.left >= placement.canvas.left, 'Desktop editor stays inside canvas beside the assistant: ' + JSON.stringify(placement));
    assert.equal(await evaluate('[...document.querySelectorAll(".nodeComposer .composerHead button")].some(e=>e.textContent.trim()==="详情")'), false);
    await screenshot('05-desktop-editor-bounds');
    await until('!!document.querySelector(".nodeComposer .composerMoreBody [aria-label=\\"小林的普通镜头造型\\"]")', 'shot asset binding');
    await evaluate('document.querySelector(".nodeComposer .composerMoreBody .canvasAssets").open=true');
    for (const lookId of ['casual', 'uniform']) {
        await evaluate('(()=>{const e=document.querySelector(".nodeComposer .composerMoreBody .canvasAssets select");e.value=' + JSON.stringify(lookId) + ';e.dispatchEvent(new Event("change",{bubbles:true}));})()');
        await until(canvasExpression + '.then(d=>d.nodes.find(n=>n.id==="video").data.characterLooks?.[0]?.lookId===' + JSON.stringify(lookId) + ')', 'shared look persisted');
        await until('!document.querySelector(".nodeComposer .composerMoreBody .canvasAssets select").disabled', 'binding ready');
    }
    assert.equal((await api(endpoint)).artifacts.shots.length, 0, 'ordinary shots are not copied into managed artifacts');
    await clickText('.nodeComposer .composerMoreBody .selectedAssets button', '工作制服 ↗');
    await until("document.activeElement?.closest('.assetEntry')?.textContent.includes('工作制服')", 'asset focus without a managed canvas node');
    await clickText('.assetEntry small button', '进入办公室');
    await until('!!document.querySelector(' + JSON.stringify(node('script') + ' .nodeSkeleton.selected') + ')', 'asset links back to original shot');
    await screenshot('01-shared-look-binding');
    await clickText('.nodeComposer .composerMoreBody .canvasAssets button', '准备 / 定位本镜分镜图');
    await until(canvasExpression + '.then(d=>d.nodes.some(n=>n.type==="imageGeneration"))', 'storyboard prepared');
    let document = await api('/api/canvases/' + canvasId);
    const imageId = document.nodes.find((item: any) => item.type === 'imageGeneration').id;
    assert(document.edges.some((edge: any) => edge.source === imageId && edge.target === 'video'));
    await selectNode('script');
    await openDetails();
    await clickText('.nodeComposer .composerMoreBody .canvasAssets button', '准备 / 定位本镜分镜图');
    await closeDetails();
    await selectNode(imageId);
    await clickText('.nodeComposer button', '生成图片');
    await until(dialogOpen, 'image submission preview');
    assert.equal(fixture.imageRequests.length, 0);
    assert(await evaluate("document.querySelector('.generationPreview').textContent.includes('人物身份')&&document.querySelector('.generationPreview').textContent.includes('服装造型')&&document.querySelector('.generationPreview').textContent.includes('黑色制服')"));
    await screenshot('02-image-input-preview');
    await clickText('.el-dialog__footer button', '返回调整');
    await until('!(' + dialogOpen + ')', 'image preview cancelled');
    assert.equal(fixture.imageRequests.length, 0);
    await clickText('.nodeComposer button', '生成图片');
    await until(dialogOpen, 'image preview reopened');
    await clickText('.el-dialog__footer button', '确认并生成');
    await openDetails();
    await until('!!document.querySelector(".nodeComposer .composerMoreBody .candidateActions")', 'image generated');
    assert.equal(fixture.imageRequests.length, 1);
    assert.equal(fixture.imageRequests[0].references.length, 2);
    await clickText('.nodeComposer .composerMoreBody .candidateActions button', '转视频');
    await until(canvasExpression + '.then(d=>d.nodes.some(n=>n.type==="image"&&n.data.sourceImageJobId))', 'image adopted');
    document = await api('/api/canvases/' + canvasId);
    assert.equal(document.nodes.filter((item: any) => item.type === 'imageGeneration').length, 1);
    assert.equal(document.nodes.filter((item: any) => item.type === 'videoGeneration').length, 1, 'adoption reuses the original video node');
    assert.equal(document.nodes.find((item: any) => item.id === 'script').data.subtitle, '保留原字幕');
    assert.deepEqual(document.nodes.find((item: any) => item.id === 'merge').data.shotOrder, ['shot']);
    for (const original of graph.nodes) assert.deepEqual(document.nodes.find((item: any) => item.id === original.id).position, original.position);
    await closeDetails();
    await selectNode('video');
    await clickText('.nodeComposer button', '生成视频');
    await until(dialogOpen, 'video submission preview');
    assert.equal(fixture.videoRequests.length, 0);
    assert(await evaluate("[...document.querySelectorAll('.generationPreview')].some(e=>e.getClientRects().length&&e.textContent.includes('间接参与')&&e.querySelectorAll('.references>div').length===1)"));
    await screenshot('03-storyboard-video-preview');
    await clickText('.el-dialog__footer button', '返回调整');
    await until('!(' + dialogOpen + ')', 'video preview cancelled');
    assert.equal(fixture.videoRequests.length, 0);
    await clickText('.nodeComposer button', '生成视频');
    await until(dialogOpen, 'video preview reopened');
    await clickText('.el-dialog__footer button', '确认并生成');
    await until(canvasExpression + '.then(d=>!!d.nodes.find(n=>n.id==="video").data.jobId)', 'video submitted');
    document = await api('/api/canvases/' + canvasId);
    const videoJob = fixture.store.findJob(document.nodes.find((item: any) => item.id === 'video').data.jobId) as any;
    assert.equal(fixture.videoRequests.length, 1);
    assert(videoJob.inputSnapshot.assetBindingSnapshot.storyboard);
    assert.notEqual(videoJob.inputSnapshot.firstFrame.url, document.nodes.find((item: any) => item.id === imageId).data.url, 'video input is a frozen file');
    await api('/api/model/jobs/' + videoJob.id + '/cancel', {});
    state = await api(endpoint);
    await api(endpoint, {
        revision: state.revision,
        canvasId,
        artifacts: {
            ...state.artifacts,
            assets: state.artifacts.assets.map(asset => asset.id === 'uniform' ? {
                ...asset,
                clothing: '白色制服'
            } : asset)
        }
    }, 'PUT');
    await openDetails();
    await until("document.querySelector('.nodeComposer .composerMoreBody .canvasAssets summary')?.textContent.includes('待更新')", 'video asset change warning');
    await screenshot('04-video-update-warning');
    await closeDetails();
    await selectNode('merge');
    await openDetails();
    await until("document.querySelector('.nodeComposer .composerMoreBody .timelineError')?.textContent.includes('待更新')", 'film asset change warning');
    document = await api('/api/canvases/' + canvasId);
    assert(document.nodes.find((item: any) => item.id === imageId).data.assetNeedsUpdate);
    assert(document.nodes.find((item: any) => item.id === 'video').data.assetNeedsUpdate);
    assert(document.nodes.find((item: any) => item.id === 'merge').data.assetNeedsUpdate);
    assert(document.nodes.find((item: any) => item.id === imageId).data.url, 'previous output is retained');
    await screenshot('04-dependent-update-warnings');
    await closeDetails();
    await cdp('Emulation.setDeviceMetricsOverride', {width: 720, height: 920, deviceScaleFactor: 1, mobile: false});
    await selectNode('script');
    await openDetails();
    await until('getComputedStyle(document.querySelector(".nodeComposer")).display!=="none"&&document.querySelector(".nodeComposer .composerMore").open', 'narrow editor extras');
    await until('document.querySelector(".nodeComposer").getBoundingClientRect().right<=innerWidth&&document.querySelector(".nodeComposer").getBoundingClientRect().left>=0', 'narrow editor positioned');
    placement = await evaluate('(()=>{const composer=document.querySelector(".nodeComposer").getBoundingClientRect();return {composer:{left:composer.left,right:composer.right,top:composer.top,bottom:composer.bottom},width:innerWidth,height:innerHeight}})()');
    assert(placement.composer.left >= 0 && placement.composer.right <= placement.width && placement.composer.top >= 0 && placement.composer.bottom <= placement.height, 'Narrow editor stays within viewport: ' + JSON.stringify(placement));
    await screenshot('06-narrow-editor-bounds');
    await pressEscape();
    await until('getComputedStyle(document.querySelector(".nodeComposer")).display==="none"', 'escape closes editor');
    passed.push('The editor stays inside the canvas and secondary actions remain available in the collapsible section');
    await cdp('Emulation.setDeviceMetricsOverride', {width: 1600, height: 1100, deviceScaleFactor: 1, mobile: false});
    await clickText('.canvasViewControlsPanel button', '整理为紧凑节点');
    await clickText('.el-message-box__btns button', '缩小节点');
    const compactWidths = 'd.nodes.find(n=>n.id==="script").data.width===240&&d.nodes.find(n=>n.id==="script").style.width==="240px"&&d.nodes.find(n=>n.id==="video").data.width===280&&d.nodes.find(n=>n.id==="video").style.width==="280px"&&d.nodes.find(n=>n.id==="merge").data.width===300&&d.nodes.find(n=>n.id==="merge").style.width==="300px"';
    await until(canvasExpression + '.then(d=>' + compactWidths + ')', 'compacted widths persisted');
    await screenshot('07-nodes-compacted');
    if (process.env.H3_CANVAS_HISTORY_RACE === '1') {
        // A delayed Agent GET may carry the same JSON object with a different key order.
        // Hold its response until compact is durable; arrays and every value stay intact.
        await evaluate(`(()=>{const original=window.fetch;window.__historyReads=0;window.fetch=async function(url,init){
            const response=await original(url,init);if(String(url)===${JSON.stringify('/api/canvases/' + canvasId)}&&init?.headers?.['X-Canvas-Commands']==='1'){
                window.fetch=original;const payload=await response.json();window.__historyReads++;await new Promise(resolve=>window.__releaseHistoryRead=resolve);
                const reorder=v=>Array.isArray(v)?v.map(reorder):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).reverse().map(([k,c])=>[k,reorder(c)])):v;
                return new Response(JSON.stringify(reorder(payload)),{status:response.status,headers:response.headers});}return response;};})()`);
        await until('window.__historyReads>0', 'Agent canvas response held');
        await evaluate('window.__historyApplied=window.__H3_CANVAS_DIAGNOSTICS__.filter(e=>e.event==="agent.applied").length;window.__releaseHistoryRead()');
        await until('window.__H3_CANVAS_DIAGNOSTICS__.filter(e=>e.event==="agent.applied").length>window.__historyApplied', 'reordered Agent document applied');
        // Trigger the same node watcher through a real selection after Agent has applied.
        await selectNode('script');
        await until('window.__H3_CANVAS_DIAGNOSTICS__.filter(e=>e.event.startsWith("history.")).at(-1)?.sequence>window.__H3_CANVAS_DIAGNOSTICS__.filter(e=>e.event==="agent.applied").at(-1)?.sequence', 'history watcher settled after Agent read');
    }
    await clickText('.canvasControlsPanel button', '撤销');
    const wideWidths = 'd.nodes.find(n=>n.id==="script").data.width===480&&d.nodes.find(n=>n.id==="script").style.width==="480px"&&d.nodes.find(n=>n.id==="video").data.width===480&&d.nodes.find(n=>n.id==="video").style.width==="480px"&&d.nodes.find(n=>n.id==="merge").data.width===480&&d.nodes.find(n=>n.id==="merge").style.width==="480px"';
    await until(canvasExpression + '.then(d=>' + wideWidths + ')', 'undo restored legacy widths');
    await clickText('.canvasControlsPanel button', '重做');
    await until(canvasExpression + '.then(d=>' + compactWidths + ')', 'redo restored compact widths');
    timeline.push(...await evaluate('window.__H3_CANVAS_DIAGNOSTICS__'));
    await cdp('Page.reload');
    await Bun.sleep(350);
    await until('!document.querySelector(".canvasLoading")&&document.querySelectorAll(".vue-flow__node").length>=3', 'compacted canvas reload');
    assert(await evaluate(`document.querySelector('[data-id="script"] .nodeSkeleton').getBoundingClientRect().width<=241`), 'Compact node width survives reload');
    passed.push('Legacy widths compact to the target size, undo restores old widths, redo reapplies compact widths, and saving survives reload');
    assert.deepEqual(errors, []);
    writeFileSync(join(output, 'report.json'), JSON.stringify({passed, errors}, null, 2));
    console.log(JSON.stringify({passed: passed.length, output, errors}, null, 2));
} catch (error) {
    await screenshot('failure').catch(() => undefined);
    throw error;
} finally {
    await Promise.allSettled(diagnosticReads);
    try {
        writeFileSync(join(output, 'save-diagnostics.json'), JSON.stringify({canvasId, requests: [...canvasRequests.values()], fixtureRequests,
            timeline: [...timeline, ...await evaluate('window.__H3_CANVAS_DIAGNOSTICS__')],
            commands: fixture.runtime.database.query('SELECT commandId,inputFingerprint,beforeRevision,beforeHash,afterRevision,status,afterHash,createdAt,updatedAt,(effect IS NOT NULL) AS hasEffect FROM canvas_commands WHERE canvasId=? ORDER BY rowid').all(canvasId)
        }, null, 2));
    } catch (error) {console.warn('Could not write save diagnostics', error);}
    if (socket?.readyState === WebSocket.OPEN) await Promise.race([cdp('Browser.close'), new Promise(ok => browser.once('exit', ok))]).catch(() => undefined);
    for (const request of pending.values()) clearTimeout(request.timer);
    socket?.close();
    browser.kill();
    await Bun.sleep(350);
    await fixture.close();
    if (dirname(directory) !== resolve(tmpdir())) throw Error('Unexpected test directory');
    try {
        rmSync(directory, {recursive: true, force: true, maxRetries: 10, retryDelay: 200});
    } catch (error) {
        if (!['EBUSY', 'EPERM'].includes((error as NodeJS.ErrnoException).code || '')) throw error;
    }
}
