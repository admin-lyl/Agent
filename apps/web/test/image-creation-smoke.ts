// bun run build && bun apps/web/test/image-creation-smoke.ts
// Isolated services and data; no paid requests or GPU inference.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {imageCreationFixture} from '../../server/test/fixtures/imageCreation';

const root = resolve(import.meta.dir, '../../..');
const directory = mkdtempSync(join(tmpdir(), 'xiaof-image-ui-'));
const artifacts = resolve(root, '.cache/image-creation-validation');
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
    throw Error(label + ': ' + await evaluate('document.body.innerText.slice(-5000)') +
        ' DRAFT: ' + await evaluate("localStorage.getItem('h3-studio-draft-v1')"));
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

async function canvasNode(type: 'imageGeneration' | 'videoGeneration') {
    const document = await storedCanvas();
    const node = document.nodes.find((n: any) => n.type === type);
    assert(node, `Canvas ${type} node exists`);
    return node;
}

async function selectCanvasNode(id: string) {
    const selector = `.vue-flow__node[data-id="${id}"]`;
    await until(`!!document.querySelector(${JSON.stringify(selector + ' .titleBar')})`, 'canvas node ready: ' + id);
    await evaluate(`document.querySelector(${JSON.stringify(selector + ' .titleBar')}).click()`);
    await until(`document.querySelector(${JSON.stringify(selector)})?.classList.contains('selected') && !!(${visible('.nodeComposer')})`, 'node composer selected: ' + id);
}

async function openCanvasResults(id?: string) {
    const node = id ? {id} : await canvasNode('imageGeneration');
    await selectCanvasNode(node.id);
    await evaluate(`(${visible('.nodeComposer .composerMore')}).open=true`);
    await until(`!!(${visible('.nodeComposer .imageResultDetails')})`, 'image results opened');
    return node;
}

async function confirmCanvasGeneration() {
    await until(`[...document.querySelectorAll('.el-dialog')].some(e=>e.getClientRects().length&&e.textContent.includes('核对生成提交计划'))`, 'canvas generation preview');
    await click('确认并生成', '.el-dialog__footer');
}

async function generateCanvasImage(id?: string) {
    const node = await openCanvasResults(id);
    await click('生成图片', '.nodeComposer');
    await confirmCanvasGeneration();
    return node;
}

async function openParameters() {
    if (await evaluate(`!!document.querySelector('.canvasPage')`)) {
        await openCanvasResults();
        await evaluate(`(${visible('.nodeComposer .imageSummary')}).click()`);
        await until(`!!(${visible('.imageSettingsPopover')})`, 'canvas parameter panel');
    } else {
        await evaluate(`(${visible('button[aria-label="图片参数"]')}).click()`);
        await until(`!!(${visible('.imageSettings')})`, 'parameter panel');
    }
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
    await send('Emulation.setDeviceMetricsOverride', {width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false});
    await send('Page.navigate', {url: fixture.runtime.url});
    await until(`!!(${visible('.creationModeButton')}) && !document.querySelector('.appShell').inert`, 'studio initialization');
    await chooseMode('图片生成');
    await fill('.promptComposer textarea', '一只白猫站在雨夜街角');
    await evaluate("document.querySelector('.modelPill').click()");
    const secondModel = "[...document.querySelectorAll('.modelOption')].find(e=>e.textContent.includes('文本模型 B'))";
    await until(`!!(${secondModel})`, 'text model B');
    await evaluate(`(${secondModel}).click()`);
    await fill('.promptComposer textarea', '动漫风格的茶饮广告，山间茶园，5秒，一个镜头，无字幕。');
    const beforeAutomatic = fixture.textRequests.length;
    await click('✦ 优化描述');
    await until("document.querySelector('.optimizationProfile')?.textContent.includes('动漫') && document.querySelector('.optimizationSummary li')", 'mixed automatic classification and summary');
    assert.equal(fixture.textRequests.length, beforeAutomatic + 2);
    assert((await evaluate("document.querySelector('.optimizationProfile').textContent")).includes('商品／风景'));
    await click('调整分类');
    assert(await evaluate("document.querySelector('.promptSuggestion button').disabled"));
    assert.equal(await evaluate("document.querySelector('select[aria-label=\"优化用途\"]').value"), 'advertising');
    await fill('select[aria-label="优化程度"]', 'creative', 'change');
    const beforeManual = fixture.textRequests.length;
    await click('✦ 优化描述');
    await until("document.querySelector('.optimizationProfile')?.textContent.includes('手动分类')", 'manual classification');
    assert.equal(fixture.textRequests.length, beforeManual + 1);
    assert(fixture.textRequests.at(-1).messages[0].content.includes('[intensity.creative]'));
    await screenshot('optimization-settings-and-result');
    await reload();
    await until("document.querySelector('.optimizationProfile')?.textContent.includes('手动分类')", 'classification draft recovery');
    assert(!(await evaluate("document.querySelector('.promptSuggestion button').disabled")));
    await click('优化设置');
    assert.equal(await evaluate("document.querySelector('select[aria-label=\"优化程度\"]').value"), 'creative');
    await send('Emulation.setDeviceMetricsOverride', {width: 480, height: 960, deviceScaleFactor: 1, mobile: false});
    await screenshot('optimization-settings-narrow');
    assert(await evaluate("[...document.querySelectorAll('.optimizationSettings select, .optimizationSettings button')].every(e=>e.getBoundingClientRect().right<=innerWidth && e.getBoundingClientRect().left>=0)"));
    await send('Emulation.setDeviceMetricsOverride', {width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false});
    await fill('select[aria-label="优化程度"]', 'light', 'change');
    await until("document.querySelector('.promptSuggestion button').disabled", 'intensity invalidates suggestion');
    fixture.controls.rewrite = {prompt: '', summary: [], conflicts: ['原文要求写实摄影，手动选择了动漫']};
    await fill('.promptComposer textarea', '必须写实摄影的茶饮广告');
    await click('✦ 优化描述');
    await until("document.querySelector('.optimizationError')?.textContent.includes('请调整原文或优化设置')", 'manual conflict guidance');
    assert.equal(await evaluate("document.querySelector('.promptComposer textarea').value"), '必须写实摄影的茶饮广告');
    fixture.controls.rewrite = null;
    await click('恢复默认', '.optimizationSettings');
    await click('优化设置');
    await fill('.promptComposer textarea', '一只白猫站在雨夜街角');
    passed.push('Automatic mixed classification, manual single-call optimization, intensity, summaries, conflict guidance, settings persistence and narrow layout work');
    fixture.controls.textDelay = 500;
    await click('✦ 优化描述');
    await fill('.promptComposer textarea', '我手动修改了描述');
    await until("document.querySelector('.promptSuggestion')?.textContent.includes('内容或设置已变化')", 'stale suggestion protection');
    assert.equal(await evaluate("document.querySelector('.promptComposer textarea').value"), '我手动修改了描述');
    assert(await evaluate("document.querySelector('.promptSuggestion button').disabled"));
    await click('✦ 优化描述');
    await until("document.querySelector('.promptSuggestion button') && !document.querySelector('.promptSuggestion button').disabled", 'fresh suggestion');
    await click('采用并编辑');
    assert(fixture.textRequests.every(r => r.model === 'text-b'));
    assert.equal(fixture.imageRequests.length, 0);
    passed.push('Selected LLM is used; optimization is optional, editable, and late results never overwrite input');

    await openParameters();
    await evaluate(`(${visible('.imageSettings [data-resolution="1080p"]')}).click()`);
    await click('16:9', '.imageSettings');
    await click('4张', '.imageSettings');
    await until("document.querySelector('.imageSummary')?.textContent.includes('1080p · 4张')", 'selected image resolution and count');
    await until("JSON.parse(localStorage.getItem('h3-studio-draft-v1') || 'null')?.params?.resolution === '1080p' && JSON.parse(localStorage.getItem('h3-studio-draft-v1') || 'null')?.params?.count === 4", 'saved image resolution and count');
    await screenshot('studio-image-parameters');
    await evaluate(`(${visible('button[aria-label="图片参数"]')}).click()`);
    await reload();
    await until("document.querySelector('.imageSummary')?.textContent.includes('4张')", 'studio draft recovery');
    assert((await evaluate("document.querySelector('.modelPill').textContent")).includes('文本模型 B'));
    passed.push('Image parameters and selected text model survive a reload');

    fixture.controls.imageDelay = 4000;
    await click('生成图片', '.promptComposer');
    await until("!!document.querySelector('.canvasPage .vue-flow__node-imageGeneration')", 'canvas entry');
    assert.equal(await evaluate("!!document.querySelector('.nodeComposer .imageEditPanel')"), false, 'image editor starts closed');
    await screenshot('image-generating');
    await reload();
    const firstImageNode = await openCanvasResults();
    await until("document.querySelectorAll('.nodeComposer .candidate').length===4", 'four generated candidates');
    assert.equal(fixture.imageRequests.length, 1);
    assert(await evaluate("(()=>{const cards=[...document.querySelectorAll('.nodeComposer .candidate')];const list=document.querySelector('.nodeComposer .imageCandidates');return cards.length===4&&cards.every(e=>e.getBoundingClientRect().width>0)&&list.scrollWidth<=list.clientWidth+1})()"), 'all image candidates remain visible without horizontal overflow');
    await screenshot('image-candidates');
    passed.push('Generation opens the canvas immediately; reload tracks the same task and displays four images');

    await click('采用', '.candidateActions');
    await until("document.querySelectorAll('.vue-flow__node-image').length===1", 'first image adoption');
    await openCanvasResults(firstImageNode.id);
    await click('采用', '.candidateActions');
    await until("document.querySelectorAll('.vue-flow__node-image').length===1", 'idempotent adoption');
    await until("document.querySelector('.saveState')?.textContent==='已保存'", 'adopted image save');
    const adopted = (await storedCanvas()).nodes.find((n: any) => n.type === 'image');
    assert(adopted?.data.url);
    const firstUrl = adopted.data.url;
    fixture.controls.imageDelay = 100;
    await openCanvasResults(firstImageNode.id);
    await fill('.nodeComposer .genPrompt', '第二批白猫图片');
    await generateCanvasImage(firstImageNode.id);
    await until("document.querySelector('select[aria-label=\"图片历史批次\"]')?.options.length===2", 'second batch');
    await until("document.querySelector('.saveState')?.textContent==='已保存'", 'second batch save');
    assert.equal((await storedCanvas()).nodes.find((n: any) => n.type === 'image').data.url, firstUrl);
    await reload();
    await openCanvasResults(firstImageNode.id);
    await until("document.querySelector('select[aria-label=\"图片历史批次\"]')?.options.length===2", 'batch history recovery');
    assert.equal(fixture.imageRequests.length, 2);
    await click('转视频', '.candidateActions');
    await until("document.querySelectorAll('.vue-flow__node-videoGeneration').length===1", 'video from selected image');
    assert.equal(fixture.imageRequests.length, 2);
    await until("document.querySelector('.saveState')?.textContent==='已保存'", 'video reference save');
    const video = (await storedCanvas()).nodes.find((n: any) => n.type === 'videoGeneration');
    assert.equal(video.data.referenceMode, 'live');
    assert((await storedCanvas()).edges.some((edge: any) => edge.target === video.id && edge.targetHandle === 'image'));
    passed.push('Adopted images stay immutable; batch history survives reload; image-to-video creates a node without submitting video');

    await selectCanvasNode(video.id);
    await until(`!!(${visible('.nodeComposer .generationPanel')})`, 'video parameters');
    assert.equal(await evaluate("document.querySelectorAll('.nodeComposer .generationPanel .sendButton').length"), 1, 'video exposes one primary generation action');
    assert.equal(await evaluate("document.querySelectorAll('.nodeComposer .generationPanel .primaryEdit').length"), 1, 'description and parameters are available');
    assert.equal(await evaluate("document.querySelector('.generationPanel .referenceSection').open"), false);
    assert.equal(await evaluate("document.querySelector('.generationPanel .scriptReference')?.open || false"), false, 'storyboard script is folded beside the editable prompt');
    await screenshot('video-compact-editor');
    await evaluate("document.querySelector('.generationPanel .paramRow .el-select__wrapper').click()");
    const localOption = "[...document.querySelectorAll('.el-select-dropdown__item')].find(e=>e.getClientRects().length&&e.textContent.includes('本地 MiniMax H3'))";
    await until(`!!(${localOption})`, 'local H3 model choice');
    await evaluate(`(${localOption}).click()`);
    await evaluate("document.querySelector('.generationPanel .resolutionSelect .el-select__wrapper').click()");
    await until("[...document.querySelectorAll('.el-select-dropdown__item')].filter(e=>e.getClientRects().length).length===7", 'local H3 resolution options');
    assert.deepEqual(await evaluate("Array.from(document.querySelectorAll('.el-select-dropdown__item')).filter(e=>e.getClientRects().length).map(e=>({label:e.textContent.trim(),disabled:e.classList.contains('is-disabled')}))"), [
        {label: '模型默认', disabled: false}, {label: '240p', disabled: false}, {
            label: '480p',
            disabled: false
        }, {label: '720p', disabled: false},
        {label: '1080p · 超出预算', disabled: true}, {label: '2K · 超出预算', disabled: true}, {
            label: '4K · 超出预算',
            disabled: true
        },
    ]);
    await evaluate("[...document.querySelectorAll('.el-select-dropdown__item')].find(e=>e.getClientRects().length&&e.textContent.trim()==='720p').click()");
    await evaluate("document.querySelector('.generationPanel .paramRow .el-select__wrapper').click()");
    const cloudOption = "[...document.querySelectorAll('.el-select-dropdown__item')].find(e=>e.getClientRects().length&&e.textContent.includes('云端视频模型'))";
    await until(`!!(${cloudOption})`, 'cloud model choice');
    await evaluate(`(${cloudOption}).click()`);
    await until("!!document.querySelector('.cloudFrameHint')", 'cloud first frame hint');
    await evaluate("document.querySelector('.generationPanel .resolutionSelect .el-select__wrapper').click()");
    await until("[...document.querySelectorAll('.el-select-dropdown__item')].filter(e=>e.getClientRects().length).length===8", 'video resolution options');
    assert.deepEqual(await evaluate("Array.from(document.querySelectorAll('.el-select-dropdown__item')).filter(e=>e.getClientRects().length).map(e=>({label:e.textContent.trim(), disabled:e.classList.contains('is-disabled')}))"), [
        {label: '模型默认', disabled: false}, {label: '240p · 不支持', disabled: true},
        {label: '480p', disabled: false}, {label: '720p · 不支持', disabled: true},
        {label: '768p · 模型原生', disabled: false}, {label: '1080p · 不支持', disabled: true},
        {label: '2K · 不支持', disabled: true}, {label: '4K · 不支持', disabled: true},
    ]);
    await evaluate("[...document.querySelectorAll('.el-select-dropdown__item')].find(e=>e.getClientRects().length&&e.textContent.trim()==='480p').click()");
    await fill('.generationPanel textarea', '镜头缓缓向前推进');
    await until("document.querySelector('.saveState')?.textContent==='已保存'", 'cloud input saved');
    await click('生成视频', '.generationPanel');
    await confirmCanvasGeneration();
    await until("document.querySelector('.vue-flow__node-videoGeneration .titleDetail')?.textContent.includes('运行中')", 'cloud task submitted');
    await until("document.querySelector('.saveState')?.textContent==='已保存'", 'cloud job saved');
    for (let i = 0; i < 100 && !fixture.videoRequests.length; i++) await Bun.sleep(100);
    assert.equal(fixture.videoRequests.length, 1, JSON.stringify({text: await evaluate("document.body.innerText")}));
    assert.equal(fixture.videoRequests[0].resolution, '480p');
    const sentFrame = fixture.videoRequests[0].images[0];
    assert.equal(sentFrame.role, 'first_frame');
    assert(sentFrame.url.startsWith('data:image/png;base64,'));
    const videoRecord = fixture.runtime.database.query('SELECT id FROM model_jobs WHERE nodeId=? ORDER BY rowid DESC LIMIT 1').get(video.id) as {
        id: string
    };
    const submittedVideo = (await (await fetch(fixture.runtime.url + '/api/model/jobs/' + videoRecord.id)).json()).data;
    const lockedBytes = Buffer.from(await (await fetch(fixture.runtime.url + submittedVideo.inputReferences.firstFrame.url)).arrayBuffer());
    assert.deepEqual(Buffer.from(sentFrame.url.split(',')[1], 'base64'), lockedBytes);
    assert.equal(fixture.videoRequests[0].ratio, undefined);
    await reload();
    await until("document.querySelector('.vue-flow__node-videoGeneration .titleDetail')?.textContent.includes('运行中')", 'cloud task reload');
    for (let i = 0; i < 100 && !fixture.videoRequests.length; i++) await Bun.sleep(100);
    assert.equal(fixture.videoRequests.length, 1, JSON.stringify({text: await evaluate("document.body.innerText")}));
    fixture.controls.videoStatus = 'Failed';
    await until("document.querySelector('.vue-flow__node-videoGeneration')?.textContent.includes('fixture video failure')", 'cloud failure recovery');
    await selectCanvasNode(video.id);
    await until("!!document.querySelector('.nodeComposer .generationPanel .referenceSection')", 'video reference editor');
    await evaluate("document.querySelector('.generationPanel .referenceSection summary').click()");
    await evaluate("document.querySelector('.generationPanel .inputReferences button[title=\"移除引用\"]').click()");
    await until("!document.querySelector('.cloudFrameHint')", 'text-only mode restored');
    await click('生成视频', '.generationPanel');
    await confirmCanvasGeneration();
    await until("document.querySelector('.vue-flow__node-videoGeneration')?.textContent.includes('fixture video failure')", 'text-only cloud request');
    assert.equal(fixture.videoRequests.length, 2);
    assert.equal(fixture.videoRequests[1].images, undefined);
    passed.push('Cloud video receives the locked image bytes; reload does not resubmit; failure and text-only retry remain usable');

    await click('创作台', '.canvasTopbar');
    await until(`!!(${visible('.creationModeButton')})`, 'return studio');
    await send('Emulation.setDeviceMetricsOverride', {width: 900, height: 850, deviceScaleFactor: 1, mobile: false});
    await fill('.promptComposer textarea', '窄窗口测试');
    await openParameters();
    await screenshot('studio-image-narrow');
    const panel = await evaluate(`(()=>{const r=${visible('.imageSettingsPopover')}.getBoundingClientRect();return {left:r.left,right:r.right,width:innerWidth}})()`);
    assert(panel.left >= 0 && panel.right <= panel.width + 1);
    await send('Input.dispatchKeyEvent', {type: 'keyDown', key: 'Escape', code: 'Escape'});
    await send('Input.dispatchKeyEvent', {type: 'keyUp', key: 'Escape', code: 'Escape'});
    await until(`!(${visible('.imageSettingsPopover')})`, 'Escape closes parameters');
    await openParameters();
    await fill('.imageSettings select', 'image-model', 'change');
    await fill('.imageSettings select', 'checkpoint', 'change');
    assert((await evaluate(`(${visible('.imageSummary')}).textContent`)).includes('4张'));
    await fill('.imageSettings select', 'image-model', 'change');
    await evaluate(`(${visible('button[aria-label="图片参数"]')}).click()`);
    await fill('.promptComposer textarea', '测试响应丢失和失败恢复');
    fixture.controls.failImage = true;
    await evaluate(`(()=>{const original=window.fetch;window.fetch=async (...args)=>{if(String(args[0])==='/api/image-projects'){window.fetch=original;await original(...args);throw new Error('fixture lost response');}return original(...args);};})()`);
    await click('生成图片', '.promptComposer');
    await until("document.querySelector('.promptSubmit')?.textContent.includes('重试打开创作') && !document.querySelector('.promptSubmit').disabled", 'lost response recovery');
    await click('重试打开创作', '.promptComposer');
    await until("document.querySelector('.vue-flow__node-imageGeneration')?.textContent.includes('fixture image failure')", 'provider failure shown');
    assert.equal(fixture.imageRequests.length, 3);
    fixture.controls.failImage = false;
    await generateCanvasImage();
    await until("document.querySelectorAll('.nodeComposer .candidate').length===1", 'retry after provider failure');
    assert.equal(fixture.imageRequests.length, 4);
    passed.push('Model-specific parameters restore; Escape closes panel; lost creation response does not duplicate a project or job; failed generation can retry');
    await click('创作台', '.canvasTopbar');
    await until(`!!(${visible('.creationModeButton')})`, 'return after retry');
    await openParameters();
    await fill('.imageSettings select', 'qwen-image', 'change');
    await click('16:9', '.imageSettings');
    await click('4张', '.imageSettings');
    assert((await evaluate(`(${visible('.imageSettings .dimensions')}).textContent`)).includes('1664 × 928'));
    assert.equal(await evaluate(`(${visible('.imageSettings')}).querySelectorAll('[aria-label="分辨率"] button:disabled').length`), 6);
    assert.equal(await evaluate(`(${visible('.imageSettings')}).querySelectorAll('[aria-label="图片背景"]').length`), 0);
    assert.equal(await evaluate(`(${visible('.imageSettings')}).querySelectorAll('[aria-label="分辨率"] button:not(:disabled)').length`), 1);
    assert((await evaluate(`(${visible('.imageSettings')}).textContent`)).includes('模型推荐'));
    assert.deepEqual(await evaluate(`Array.from((${visible('.imageSettings')}).querySelectorAll('[aria-label="生成数量"] button'), e=>e.textContent.trim())`), ['1张', '2张', '4张']);
    await click('9:16', '.imageSettings');
    assert((await evaluate(`(${visible('.imageSettings .dimensions')}).textContent`)).includes('928 × 1664'));
    await click('16:9', '.imageSettings');
    await screenshot('qwen-image-parameters');
    await fill('.imageSettings select', 'gpt-image', 'change');
    await click('3:2', '.imageSettings');
    await click('透明背景', '.imageSettings');
    await click('2张', '.imageSettings');
    assert(!(await evaluate(`(${visible('.imageSettings')}).textContent`)).includes('保留背景'));
    await fill('.imageSettings select', 'qwen-image', 'change');
    assert((await evaluate(`(${visible('.imageSummary')}).textContent`)).includes('16:9 · 1664×928 · 4张'));
    assert.equal(await evaluate(`(${visible('.imageSettings')}).querySelectorAll('[aria-label="图片背景"]').length`), 0);
    await fill('.imageSettings select', 'gpt-image', 'change');
    assert((await evaluate(`(${visible('.imageSummary')}).textContent`)).includes('3:2 · 1536×1024 · 2张'));
    assert.equal(await evaluate(`(${visible('.imageSettings [aria-label="图片背景"] button[aria-pressed="true"]')}).textContent`), '透明背景');
    await fill('.imageSettings select', 'dall-e-3', 'change');
    assert((await evaluate(`(${visible('.imageSettings')}).textContent`)).includes('每次生成 1 张'));
    assert.equal(await evaluate(`(${visible('.imageSettings')}).querySelectorAll('[aria-label="图片背景"], [aria-label="生成数量"]').length`), 0);
    assert.equal(await evaluate(`(${visible('.imageSettings')}).querySelectorAll('[aria-label="分辨率"] button:not(:disabled)').length`), 1);
    await screenshot('single-image-parameters');
    await fill('.imageSettings select', 'image-model', 'change');
    assert((await evaluate(`(${visible('.imageSettings')}).textContent`)).includes('默认尺寸'));
    assert.equal(await evaluate(`(${visible('.imageSettings')}).querySelectorAll('[aria-label="图片比例"], [aria-label="生成数量"]').length`), 0);
    await fill('.imageSettings select', 'checkpoint', 'change');
    assert.deepEqual(await evaluate(`Array.from((${visible('.imageSettings')}).querySelectorAll('[aria-label="分辨率"] button:not(:disabled)'),e=>e.textContent.trim())`), ['标准', '1.5K（旧档位）', '2K（旧档位）', '240p', '480p', '720p', '1080p']);
    assert((await evaluate(`(${visible('.imageSummary')}).textContent`)).includes('4张'));
    await fill('.imageSettings select', 'qwen-image', 'change');
    await evaluate(`(${visible('button[aria-label="图片参数"]')}).click()`);
    await reload();
    await until("document.querySelector('.imageSummary')?.textContent.includes('1664×928 · 4张')", 'Qwen parameter recovery');
    passed.push('Parameters adapt to Qwen, GPT Image, DALL-E 3, unknown models and ComfyUI; unsupported resolutions are disabled and each model restores its settings');
    fixture.controls.imageDelay = 900;
    fixture.controls.imageReturnLimit = 1;
    fixture.controls.imageResponseShape = 'mirrored';
    const beforeQwen = fixture.imageRequests.length;
    await fill('.promptComposer textarea', '四张雨夜街头的白猫');
    await click('生成图片', '.promptComposer');
    await until("!!document.querySelector('.vue-flow__node-imageGeneration')", 'Qwen canvas entry');
    const qwenNode = await openCanvasResults();
    await until("document.querySelectorAll('.nodeComposer .candidate').length>0 && document.querySelectorAll('.nodeComposer .candidate').length<4 && document.querySelector('.nodeComposer .jobMessage')?.textContent.includes('/4')", 'incremental Qwen progress');
    await reload();
    await openCanvasResults(qwenNode.id);
    await until("document.querySelectorAll('.nodeComposer .candidate').length===4 && document.querySelector('.nodeComposer .jobMessage')?.textContent.includes('已生成 4 张')", 'four Qwen candidates');
    assert.equal(fixture.imageRequests.length, beforeQwen + 4);
    assert.equal(fixture.imageRequests.at(-1).batch_size, 1);
    assert.equal(fixture.imageRequests.at(-1).n, 1);
    assert.equal(new Set(fixture.imageRequests.slice(beforeQwen).map(r => r.seed)).size, 4);
    assert.equal(fixture.imageRequests.at(-1).image_size, '1664x928');
    await reload();
    await openCanvasResults(qwenNode.id);
    await until("document.querySelectorAll('.nodeComposer .candidate').length===4", 'Qwen candidates recovered');
    assert.equal(fixture.imageRequests.length, beforeQwen + 4);
    await openParameters();
    assert((await evaluate(`(${visible('.imageSummary')}).textContent`)).includes('1664×928 · 4张'));
    assert.equal(await evaluate(`(${visible('.imageSettings')}).querySelectorAll('[aria-label="分辨率"] button:disabled').length`), 6);
    await screenshot('qwen-image-candidates');
    await evaluate(`(${visible('button[aria-label="图片参数"]')}).click()`);
    passed.push('Qwen submits its exact batch size and recommended dimensions; all four candidates survive reload without another submission');

    fixture.controls.imageDelay = 150;
    fixture.controls.failImageAt = fixture.imageRequests.length + 2;
    await openParameters();
    await click('2张', '.imageSettings');
    await evaluate(`(${visible('button[aria-label="图片参数"]')}).click()`);
    await fill('.nodeComposer .genPrompt', '模拟第二张失败后补齐');
    await generateCanvasImage(qwenNode.id);
    await until("document.querySelector('.nodeComposer .jobMessage')?.textContent.includes('fixture image failure') && document.querySelectorAll('.nodeComposer .candidate').length===1", 'partial failure preserves first image');
    assert.equal(await evaluate("document.querySelectorAll('.nodeComposer .candidate').length"), 1);
    assert((await evaluate("document.querySelector('select[aria-label=\"图片历史批次\"]')?.selectedOptions[0].textContent")).includes('1/2 张'));
    assert.equal(fixture.imageRequests.at(-1).n, 1);
    assert.equal(fixture.imageRequests.at(-1).batch_size, 1);
    const afterShortBatch = fixture.imageRequests.length;
    await reload();
    await openCanvasResults(qwenNode.id);
    await until("document.querySelector('.nodeComposer .imageResultDetails')?.textContent.includes('补齐剩余 1 张')", 'partial batch survives reload');
    assert.equal(fixture.imageRequests.length, afterShortBatch);
    await screenshot('qwen-image-complete-remaining');
    const historyIds = await evaluate("Array.from(document.querySelector('select[aria-label=\"图片历史批次\"]').options, e=>e.value)");
    await fill('select[aria-label="图片历史批次"]', historyIds[1], 'change');
    await until("document.querySelectorAll('.nodeComposer .candidate').length===4 && !document.querySelector('.countWarning')", 'older complete batch remains complete');
    await fill('select[aria-label="图片历史批次"]', historyIds[0], 'change');
    await until("document.querySelectorAll('.nodeComposer .candidate').length===1", 'return to incomplete batch');
    await openParameters();
    await click('4张', '.imageSettings');
    assert((await evaluate("document.querySelector('.nodeComposer .imageResultDetails').textContent")).includes('补齐剩余 1 张'));
    await click('2张', '.imageSettings');
    await evaluate(`(${visible('button[aria-label="图片参数"]')}).click()`);
    await click('采用', '.candidateActions');
    await until("document.querySelectorAll('.vue-flow__node-image').length===1", 'partial output is still usable');
    fixture.controls.imageReturnLimit = 0;
    fixture.controls.imageCountField = 'n';
    fixture.controls.imageResponseShape = 'empty-data';
    await openCanvasResults(qwenNode.id);
    await click('补齐剩余 1 张', '.nodeComposer .imageResultDetails');
    await until("document.querySelectorAll('.nodeComposer .candidate').length===2 && document.querySelector('.nodeComposer .jobMessage')?.textContent.includes('已生成 2 张')", 'remaining image generated in same batch');
    assert.equal(fixture.imageRequests.length, afterShortBatch + 1);
    assert.equal(await evaluate("document.querySelector('select[aria-label=\"图片历史批次\"]').options.length"), 2);
    await screenshot('qwen-image-completed-batch');
    await reload();
    await openCanvasResults(qwenNode.id);
    await until("document.querySelectorAll('.nodeComposer .candidate').length===2", 'completed batch retained');
    assert.equal(fixture.imageRequests.length, afterShortBatch + 1);
    passed.push('Partial failures preserve images and progress; completing only the missing image updates the same batch and survives reload');
    await click('创作台', '.canvasTopbar');
    await until(`!!(${visible('.creationModeButton')})`, 'return after Qwen generation');
    await chooseMode('视频生成');
    await fill('.promptComposer textarea', '五秒的白猫视频');
    const mediaCounts = [fixture.imageRequests.length, fixture.videoRequests.length];
    await click('✦ 优化描述');
    await until("document.querySelector('.promptSuggestion p')?.textContent.includes('平稳跟随')", 'video optimization suggestion');
    assert.equal(await evaluate("document.querySelector('.promptComposer textarea').value"), '五秒的白猫视频');
    assert.equal(fixture.textRequests.at(-1).model, 'text-b');
    assert(fixture.textRequests.at(-1).messages[0].content.includes('本次任务是优化视频创作描述'));
    const videoOptimizationInput = JSON.parse(fixture.textRequests.at(-1).messages[1].content);
    assert.equal(videoOptimizationInput.prompt, '五秒的白猫视频');
    assert.equal(videoOptimizationInput.textModelId, 'text-b');
    assert.equal(videoOptimizationInput.ratio, undefined);
    assert.equal(videoOptimizationInput.background, undefined);
    await click('保留原文');
    assert.equal(await evaluate("document.querySelector('.promptComposer textarea').value"), '五秒的白猫视频');
    await click('✦ 优化描述');
    await until("document.querySelector('.promptSuggestion button') && !document.querySelector('.promptSuggestion button').disabled", 'video optimization ready');
    await click('采用并编辑');
    assert((await evaluate("document.querySelector('.promptComposer textarea').value")).includes('平稳跟随'));
    await reload();
    await until("document.querySelector('.creationModeButton')?.textContent.includes('视频生成') && document.querySelector('.promptComposer textarea')?.value.includes('平稳跟随')", 'video optimization draft restored');
    await click('还原优化前描述');
    assert.equal(await evaluate("document.querySelector('.promptComposer textarea').value"), '五秒的白猫视频');
    await click('✦ 优化描述');
    await fill('.promptComposer textarea', '我手动修改了视频动作');
    await until("document.querySelector('.promptSuggestion')?.textContent.includes('内容或设置已变化')", 'stale video suggestion');
    assert(await evaluate("document.querySelector('.promptSuggestion button').disabled"));
    await click('保留原文');
    fixture.controls.textDelay = 1500;
    await click('✦ 优化描述');
    await chooseMode('图片生成');
    await Bun.sleep(3300);
    assert(!(await evaluate("!!document.querySelector('.promptSuggestion')")), 'Late video result must not appear in image mode');
    await chooseMode('视频生成');
    await evaluate(`(${visible('button[aria-label="视频目标分辨率"]')}).click()`);
    await until(`!!(${visible('.resolutionSettings [role="group"]')})`, 'studio video resolution choices');
    assert.deepEqual(await evaluate(`Array.from((${visible('.resolutionSettings [role="group"]')}).querySelectorAll('button'), e=>e.textContent.trim())`), ['240p', '480p', '720p', '1080p', '2K', '4K']);
    await click('4K', '.resolutionSettings');
    await until("document.querySelector('button[aria-label=\"视频目标分辨率\"]')?.textContent.includes('4K')", 'studio video resolution selection');
    await reload();
    await until("document.querySelector('.creationModeButton')?.textContent.includes('视频生成') && document.querySelector('button[aria-label=\"视频目标分辨率\"]')?.textContent.includes('4K')", 'studio video resolution recovery');
    await evaluate(`(${visible('button[aria-label="视频目标分辨率"]')}).click()`);
    await click('720p', '.resolutionSettings');
    fixture.controls.textDelay = 0;
    fixture.controls.badText = true;
    await click('✦ 优化描述');
    await until("document.body.innerText.includes('模型未返回有效 JSON')", 'video optimization error');
    assert.equal(await evaluate("document.querySelector('.promptComposer textarea').value"), '我手动修改了视频动作');
    fixture.controls.badText = false;
    await click('✦ 优化描述');
    await until("document.querySelector('.promptSuggestion button') && !document.querySelector('.promptSuggestion button').disabled", 'video optimization retry');
    await screenshot('studio-video-optimization');
    await click('保留原文');
    assert.deepEqual([fixture.imageRequests.length, fixture.videoRequests.length], mediaCounts);
    passed.push('Video optimization uses its own instructions and the selected LLM; preview, keep, adopt, restore, reload, stale-result protection and retry work without creating media');
    await evaluate("document.querySelector('.modelPill').click()");
    await evaluate("[...document.querySelectorAll('.modelOption')].find(e=>e.textContent.includes('本地规则')).click()");
    const textRequestsBeforeRules = fixture.textRequests.length;
    await click('✦ 优化描述');
    await until("document.body.innerText.includes('本地规则与专用分镜服务不能优化描述')", 'rules cannot optimize video');
    assert.equal(fixture.textRequests.length, textRequestsBeforeRules);
    await fill('.promptComposer textarea', '五秒的白猫视频');
    await click('规划视频', '.promptComposer');
    await until("!!document.querySelector('.plannerPage')", 'video regression');
    passed.push('Narrow parameter panel fits; original video storyboard entry remains available');
    assert.deepEqual(errors, []);
    writeFileSync(join(artifacts, 'result.json'), JSON.stringify({
        passed,
        textRequests: fixture.textRequests.length,
        imageRequests: fixture.imageRequests.length,
        videoRequests: fixture.videoRequests.length,
        errors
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
