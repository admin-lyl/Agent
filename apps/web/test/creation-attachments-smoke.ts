// bun run build && bun apps/web/test/creation-attachments-smoke.ts
// Exercises built UI and actual HTTP payloads against isolated local providers.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync, utimesSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {attachmentFixture} from '../../server/test/fixtures/creationAttachments';
import {fixturePng} from '../../server/test/fixtures/imageCreation';
import {startServer} from '../../server/src/runtime';

const root = resolve(import.meta.dir, '../../..');
const directory = mkdtempSync(join(tmpdir(), 'h3-attachment-ui-'));
const artifacts = resolve(root, '.cache/creation-attachments-validation');
mkdirSync(artifacts, {recursive: true});
const fixture = await attachmentFixture(directory, resolve(root, 'build/web'));
let runtime = fixture.runtime;
const profile = join(directory, 'browser');
const browser = spawn(process.env.EDGE_EXECUTABLE || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], {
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
    throw Error(label + ': ' + await evaluate('document.body.innerText.slice(-4500)'));
}

async function click(label: string, scope = 'body') {
    const target = `[...document.querySelectorAll(${JSON.stringify(scope + ' button')})].find(e=>e.getClientRects().length && (e.textContent.trim()===${JSON.stringify(label)} || e.getAttribute('aria-label')===${JSON.stringify(label)} || e.querySelector(':scope > span')?.textContent.trim()===${JSON.stringify(label)}))`;
    await until(`!!(${target}) && !(${target}).disabled`, 'Button unavailable: ' + label);
    await evaluate(`(${target}).click()`);
}

async function fill(value: string) {
    await evaluate(`(()=>{const e=document.querySelector('.promptComposer textarea');e.value=${JSON.stringify(value)};e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
}

async function screenshot(name: string) {
    const result = await send('Page.captureScreenshot', {format: 'png'});
    writeFileSync(join(artifacts, name + '.png'), Buffer.from(result.data, 'base64'));
}

async function ready() {
    await until(`!!(${visible('.attachmentButton')}) && (!document.querySelector('.attachmentButton').disabled || document.querySelector('.promptSubmit').textContent.includes('重试打开创作')) && !document.querySelector('.appShell').inert`, 'studio ready');
}

async function reload() {
    await send('Page.reload');
    await Bun.sleep(250);
    await ready();
}

async function count(n: number) {
    await until(`document.querySelectorAll('.promptComposer .attachmentItem').length===${n} && !document.querySelector('.promptComposer .attachmentState,.promptComposer .attachmentRetry')`, 'ready attachments ' + n);
}

async function addText(name: string, text = '蓝色玻璃茶杯，背景纯白。') {
    await evaluate(`(()=>{const dt=new DataTransfer();dt.items.add(new File([${JSON.stringify(text)}],${JSON.stringify(name)},{type:'text/plain'}));document.querySelector('.promptComposer').dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:dt}));})()`);
}

async function removeAll() {
    await evaluate("document.querySelectorAll('.promptComposer .attachmentRemove').forEach(e=>e.click())");
    await count(0);
}

async function chooseMode(label: string) {
    await evaluate("document.querySelector('.creationModeButton').click()");
    await until(`!!(${visible('.creationModeOption')})`, 'mode menu');
    await evaluate(`[...document.querySelectorAll('.creationModeOption')].find(e=>e.textContent.trim()===${JSON.stringify(label)}).click()`);
}

async function pickFiles(files: string[], selector = '.promptComposer .attachmentInput') {
    const {root} = await send('DOM.getDocument');
    const {nodeId} = await send('DOM.querySelector', {nodeId: root.nodeId, selector});
    await send('DOM.setFileInputFiles', {nodeId, files});
}

async function canvas() {
    return evaluate("fetch('/api/canvases/'+decodeURIComponent(location.pathname.split('/canvas/')[1] || '')).then(r=>r.json()).then(r=>r.data)");
}

const nodeSelector = (id: string) => `.vue-flow__node[data-id="${id}"]`;

async function selectNode(id: string) {
    await until(`!!document.querySelector(${JSON.stringify(nodeSelector(id) + ' .titleBar')})`, 'node ready to select: ' + id);
    await evaluate(`document.querySelector(${JSON.stringify(nodeSelector(id) + ' .titleBar')}).click()`);
    await until(`document.querySelector(${JSON.stringify(nodeSelector(id))})?.classList.contains('selected')&&!!document.querySelector('.nodeComposer')&&getComputedStyle(document.querySelector('.nodeComposer')).display!=='none'`, 'selected node composer');
}

async function confirmGeneration() {
    await until(`[...document.querySelectorAll('.el-dialog')].some(e=>e.getClientRects().length&&e.textContent.includes('核对生成提交计划'))`, 'generation preview');
    await click('确认并生成', '.el-dialog__footer');
}

async function generateNode(id: string, kind: 'image' | 'video') {
    await selectNode(id);
    const label = kind === 'image' ? '生成图片' : '生成视频';
    await until(`[...document.querySelectorAll('.nodeComposer button')].some(e=>e.getAttribute('aria-label')===${JSON.stringify(label)}&&!e.disabled)`, 'composer ready to generate: ' + label);
    await evaluate(`[...document.querySelectorAll('.nodeComposer button')].find(e=>e.getAttribute('aria-label')===${JSON.stringify(label)}&&!e.disabled).click()`);
    await confirmGeneration();
    if (kind === 'image') await evaluate("document.querySelector('.nodeComposer .composerMore').open=true");
}

async function savedCanvas() {
    await until("document.querySelector('.saveState')?.textContent==='已保存'", 'canvas save');
    return canvas();
}

async function newBranch(type: 'imageGeneration' | 'videoGeneration', before: any) {
    await until(`document.querySelectorAll('.vue-flow__node-${type}').length===${before.nodes.filter((n: any) => n.type === type).length + 1}`, 'reuse creates one node');
    const document = await savedCanvas();
    const branch = document.nodes.find((n: any) => n.type === type && !before.nodes.some((old: any) => old.id === n.id));
    assert(branch, 'New generation node was saved');
    return branch;
}

async function fillNode(selector: string, value: string) {
    await evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});e.value=${JSON.stringify(value)};e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
}

async function selectSources(ids: string[]) {
    await evaluate(`document.querySelector(${JSON.stringify(nodeSelector(ids[0]!) + ' .titleBar')}).click()`);
    await send('Input.dispatchKeyEvent', {type: 'keyDown', key: 'Shift', code: 'ShiftLeft', modifiers: 8});
    for (const id of ids.slice(1)) await evaluate(`document.querySelector(${JSON.stringify(nodeSelector(id) + ' .titleBar')}).dispatchEvent(new MouseEvent('click',{bubbles:true,shiftKey:true}))`);
    await send('Input.dispatchKeyEvent', {type: 'keyUp', key: 'Shift', code: 'ShiftLeft'});
    await until(`document.querySelectorAll('.vue-flow__node.selected').length===${ids.length}`, 'reuse source selection');
}

async function settleVideo(id: string, count: number) {
    await until(`document.querySelector('${nodeSelector(id)}')?.textContent.includes('fixture video failure')`, 'mock video completed');
    assert.equal(fixture.videoRequests.length, count);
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
    await send('DOM.enable');
    await send('Emulation.setDeviceMetricsOverride', {width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false});
    await send('Page.navigate', {url: runtime.url});
    await ready();
    assert((await evaluate("document.querySelector('.promptSubmit').textContent")).includes('选择工作目录'));
    const emptyComposerSize = await evaluate("(()=>{const r=document.querySelector('.promptComposer').getBoundingClientRect();return {width:r.width,height:r.height}})()");
    const pngPath = join(directory, '外观.png'), textPath = join(directory, '创作要求.md');
    writeFileSync(pngPath, fixturePng(1));
    writeFileSync(textPath, '# 产品要求\n蓝色玻璃茶杯，背景纯白。');
    // The shared picker offers both files and recursive folder selection.
    await click('添加附件');
    await until(`!!(${visible('.attachmentPickerMenu')})`, 'attachment source menu');
    for (const width of [1440, 1024, 768, 390]) {
        await send('Emulation.setDeviceMetricsOverride', {width, height: 1000, deviceScaleFactor: 1, mobile: false});
        await Bun.sleep(120);
        assert(await evaluate("(()=>{const e=[...document.querySelectorAll('.attachmentPickerMenu')].find(e=>e.getClientRects().length),r=e.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight&&[...e.querySelectorAll('button')].every(b=>b.getBoundingClientRect().height>=44)&&document.documentElement.scrollWidth<=innerWidth})()"));
        await screenshot('folder-picker-' + width);
    }
    await send('Emulation.setDeviceMetricsOverride', {width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false});
    await evaluate("document.querySelector('.promptComposer textarea').click()");
    await until(`!(${visible('.attachmentPickerMenu')})`, 'picker closes on outside click');
    await click('添加附件');
    await send('Input.dispatchKeyEvent', {type: 'keyDown', key: 'Escape', code: 'Escape'});
    await send('Input.dispatchKeyEvent', {type: 'keyUp', key: 'Escape', code: 'Escape'});
    await until(`!(${visible('.attachmentPickerMenu')})`, 'picker closes on Escape');
    await click('添加附件');
    await evaluate("window.fileClicks=0;document.querySelector('.attachmentInput').addEventListener('click',e=>{e.preventDefault();window.fileClicks++},{once:true})");
    await click('选择文件', '.attachmentPickerMenu');
    assert.equal(await evaluate('window.fileClicks'), 1);
    const folderPath = join(directory, '整包素材');
    mkdirSync(join(folderPath, '甲'), {recursive: true});
    mkdirSync(join(folderPath, '乙'), {recursive: true});
    writeFileSync(join(folderPath, '甲', '设定.txt'), '红色');
    writeFileSync(join(folderPath, '乙', '设定.txt'), '蓝色');
    for (const name of ['甲', '乙']) utimesSync(join(folderPath, name, '设定.txt'), 123, 123);
    writeFileSync(join(folderPath, '外观.png'), fixturePng(3));
    writeFileSync(join(folderPath, '忽略.pdf'), 'not supported');
    writeFileSync(join(folderPath, '空.txt'), '');
    await click('添加附件');
    await evaluate("window.folderClicks=0;document.querySelector('.attachmentFolderInput').addEventListener('click',e=>{e.preventDefault();window.folderClicks++},{once:true})");
    await click('选择文件夹', '.attachmentPickerMenu');
    assert.equal(await evaluate('window.folderClicks'), 1);
    await pickFiles([folderPath], '.promptComposer .attachmentFolderInput');
    await count(3);
    await until("document.body.innerText.includes('已跳过 2 个文件')", 'folder filtering summary');
    const folderContents = await evaluate("Promise.all([...document.querySelectorAll('.promptComposer .attachmentPreview')].filter(e=>e.textContent.includes('设定.txt')).map(e=>e.closest('.attachmentItem').title)).then(paths=>paths.sort())");
    assert.deepEqual(folderContents, ['整包素材/乙/设定.txt', '整包素材/甲/设定.txt'].sort());
    const importedTexts: string[] = [];
    for (let index = 0; index < 2; index++) {
        await evaluate(`[...document.querySelectorAll('.promptComposer .attachmentPreview')].filter(e=>e.textContent.includes('设定.txt'))[${index}].click()`);
        await until("['红色','蓝色'].includes(document.querySelector('.attachmentText')?.textContent)", 'nested file exact text');
        importedTexts.push(await evaluate("document.querySelector('.attachmentText').textContent"));
        await evaluate("document.querySelector('.el-dialog__headerbtn').click()");
    }
    assert.deepEqual(importedTexts.sort(), ['红色', '蓝色'].sort());
    await reload();
    await count(3);
    await removeAll();
    passed.push('Folder picker recursively uploads supported nested files, skips unsupported/empty files and retains different content with identical names and timestamps');

    await fill('等待附件读取');
    await evaluate(`(()=>{const entry={name:'拖入目录',isDirectory:true,isFile:false,createReader(){let index=0;return{readEntries(ok){const batches=[[{name:'一.md',isFile:true,isDirectory:false,file(done){setTimeout(()=>done(new File(['一'],'一.md')),1000)}}],[{name:'二.json',isFile:true,isDirectory:false,file(done){done(new File(['{}'],'二.json'))}}],[]];ok(batches[index++]||[])}}}};const dt=new DataTransfer();dt.items.add(new File([''],'拖入目录'));Object.defineProperty(dt,'items',{value:[{kind:'file',webkitGetAsEntry:()=>entry,getAsFile:()=>null}]});document.querySelector('.promptComposer').dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:dt}))})()`);
    await until("document.querySelector('.attachmentScanStatus')?.textContent.includes('正在读取文件夹')", 'folder scanning status');
    assert.equal(await evaluate("[...document.querySelectorAll('.optimizationActions button')].find(e=>e.textContent.includes('优化描述')).disabled"), true);
    await count(2);
    await reload();
    await count(2);
    await removeAll();
    await fill('');
    passed.push('Folder drop reads every entry batch, marks scanning busy and restores uploaded files after refresh');
    const jsonPath = join(directory, '角色设定.JSON'), jsonText = '{\n  "角色": "红衣女孩",\n  "场景": "雨夜车站"\n}';
    writeFileSync(jsonPath, jsonText);
    assert((await evaluate("document.querySelector('.promptComposer input[type=file]').accept")).includes('.json'));
    await pickFiles([jsonPath]);
    await count(1);
    await evaluate("document.querySelector('button[aria-label=\"预览 角色设定.JSON\"]').click()");
    await until(`document.querySelector('.attachmentText')?.textContent===${JSON.stringify(jsonText)}`, 'JSON text preview');
    await evaluate("document.querySelector('.el-dialog__headerbtn').click()");
    await reload();
    await count(1);
    await removeAll();
    passed.push('JSON file picker, original structured text preview and draft restoration');
    await pickFiles([pngPath, textPath]);
    await count(2);
    assert.deepEqual(await evaluate("(()=>{const r=document.querySelector('.promptComposer').getBoundingClientRect();return {width:r.width,height:r.height}})()"), emptyComposerSize, 'Attachments do not resize the composer');
    assert.equal(await evaluate("document.querySelector('.promptComposer').innerText.includes('创作附件')"), false, 'Attachment heading is hidden');
    await pickFiles([pngPath]);
    await count(2);
    await evaluate("document.querySelector('button[aria-label=\"预览 创作要求.md\"]').click()");
    await until("document.querySelector('.attachmentText')?.textContent.includes('蓝色玻璃茶杯')", 'text preview');
    await evaluate("document.querySelector('.el-dialog__headerbtn').click()");
    await evaluate("document.querySelector('button[aria-label=\"预览 外观.png\"]').click()");
    await until("document.querySelector('.attachmentLargeImage')?.naturalWidth===240", 'image preview');
    await evaluate("document.querySelector('.el-dialog__headerbtn').click()");
    await fill('根据参考素材创作');
    await reload();
    await count(2);
    passed.push('Native multi-file input, deduplication, image/text previews and refresh before workspace selection');

    await evaluate(`(()=>{const dt=new DataTransfer();dt.items.add(new File([Uint8Array.from(atob(${JSON.stringify(fixturePng(2).toString('base64'))}),c=>c.charCodeAt(0))],'粘贴图片.png',{type:'image/png'}));document.querySelector('.promptComposer textarea').dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:dt}));})()`);
    await count(3);
    assert.equal(await evaluate("(()=>{const dt=new DataTransfer();dt.setData('text/plain','普通文字');const e=new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:dt});document.querySelector('.promptComposer textarea').dispatchEvent(e);return e.defaultPrevented})()"), false);
    await evaluate("document.querySelector('button[aria-label=\"移除 粘贴图片.png\"]').click()");
    await count(2);
    await evaluate("(()=>{const orig=window.fetch;window.fetch=async(...args)=>{if(String(args[0]).startsWith('/api/creation-attachments?')){window.fetch=orig;throw Error('fixture upload failed')}return orig(...args)}})()");
    await addText('重试.txt');
    await until("!!document.querySelector('.attachmentRetry')", 'upload error');
    await click('重试', '.attachmentItem');
    await count(3);
    await evaluate("document.querySelector('button[aria-label=\"移除 重试.txt\"]').click()");
    await evaluate("(()=>{const orig=window.fetch;window.fetch=async(...args)=>{if(String(args[0]).startsWith('/api/creation-attachments?')){window.fetch=orig;await new Promise(r=>setTimeout(r,300))}return orig(...args)}})()");
    await addText('已移除.txt');
    await evaluate("document.querySelector('button[aria-label=\"移除 已移除.txt\"]').click()");
    await count(2);
    await Bun.sleep(450);
    await count(2);
    await addText('unsupported.pdf');
    await count(2);
    for (let i = 0; i < 9; i++) await addText(`要求${i}.txt`);
    await count(11);
    await send('Emulation.setDeviceMetricsOverride', {width: 480, height: 960, deviceScaleFactor: 1, mobile: false});
    await screenshot('attachments-narrow');
    assert(await evaluate("document.documentElement.scrollWidth<=innerWidth && document.querySelector('.attachmentList').getBoundingClientRect().right<=innerWidth"));
    await send('Emulation.setDeviceMetricsOverride', {width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false});
    await evaluate("[...document.querySelectorAll('.attachmentRemove')].filter(e=>e.getAttribute('aria-label').includes('要求')&&!e.getAttribute('aria-label').includes('创作要求')).forEach(e=>e.click())");
    await count(2);
    await chooseMode('图片生成');
    await count(2);
    await chooseMode('视频生成');
    await count(2);
    await click('画布创作');
    await click('对话创作');
    await count(2);
    await evaluate("document.querySelector('.navItem[aria-label=\"项目\"]').click()");
    await evaluate("document.querySelector('.navItem[aria-label=\"创作台\"]').click()");
    await count(2);
    passed.push('Paste, drag/drop, failed upload retry, removal during upload, type/count limits, mode/navigation retention and narrow layout');

    fixture.controls.textDelay = 350;
    await click('✦ 优化描述');
    await addText('补充要求.txt', '镜头平稳');
    await count(3);
    await until("document.querySelector('.promptSuggestion')?.textContent.includes('内容或设置已变化')", 'stale attachment optimization');
    assert(await evaluate("document.querySelector('.promptSuggestion button').disabled"));
    assert.equal(await evaluate("document.querySelector('.promptComposer textarea').value"), '根据参考素材创作');
    fixture.controls.textDelay = 0;
    await evaluate("document.querySelector('button[aria-label=\"移除 补充要求.txt\"]').click()");
    await count(2);
    await screenshot('studio-attachments');
    passed.push('Changing attachments invalidates optimization without replacing the user prompt');

    await fetch(runtime.url + '/api/workspace', {
        method: 'PUT',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({root: directory})
    });
    await reload();
    await count(2);
    fixture.controls.badText = true;
    await click('规划视频', '.promptComposer');
    await until("!!document.querySelector('.plannerPage .errorState')", 'analysis failure');
    assert.equal(await evaluate("document.querySelectorAll('.briefCard .attachmentItem').length"), 2);
    await click('返回创作台');
    await ready();
    await count(2);
    fixture.controls.badText = false;
    await click('规划视频', '.promptComposer');
    await until("!!document.querySelector('.recognizedPanel')", 'analysis success');
    await click('生成分镜脚本');
    await until("!!document.querySelector('.shotCard')", 'plan success');
    await click('进入画布精修');
    await until("!!document.querySelector('.canvasPage')", 'video project canvas');
    const videoCanvas = await canvas();
    await until("!!document.querySelector('.creationAssistant .composer .attachmentFolderInput')", 'assistant folder input');
    await click('添加创作附件', '.creationAssistant');
    await click('选择文件夹', '.attachmentPickerMenu');
    await pickFiles([folderPath], '.creationAssistant .attachmentFolderInput');
    await until("document.querySelectorAll('.creationAssistant .composer .attachmentItem').length===3&&!document.querySelector('.creationAssistant .attachmentState,.creationAssistant .attachmentRetry')", 'assistant folder uploaded');
    await evaluate("document.querySelectorAll('.creationAssistant .composer .attachmentRemove').forEach(e=>e.click())");
    const canvasNodesBeforeAssistantDrop = await evaluate("document.querySelectorAll('.vue-flow__node').length");
    await evaluate(`(()=>{const dt=new DataTransfer();dt.items.add(new File([Uint8Array.from(atob(${JSON.stringify(fixturePng(4).toString('base64'))}),c=>c.charCodeAt(0))],'助手拖入.png',{type:'image/png'}));document.querySelector('.creationAssistant .composer').dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:dt}));})()`);
    await until("document.querySelectorAll('.creationAssistant .composer .attachmentItem').length===1&&!document.querySelector('.creationAssistant .attachmentState,.creationAssistant .attachmentRetry')", 'assistant drag uploaded');
    await Bun.sleep(400);
    assert.equal(await evaluate("document.querySelectorAll('.vue-flow__node').length"), canvasNodesBeforeAssistantDrop, 'Assistant drop does not also import into the underlying canvas');
    await evaluate("document.querySelectorAll('.creationAssistant .composer .attachmentRemove').forEach(e=>e.click())");
    passed.push('Project assistant shares the folder chooser and uploads nested supported files without sending a model request');
    assert.equal(videoCanvas.nodes.filter((n: any) => n.data.attachmentId).length, 2);
    assert(!videoCanvas.edges.some((e: any) => e.source.startsWith('attachment-')));
    assert.equal(fixture.videoRequests.length, 0);
    const sourceImage = videoCanvas.nodes.find((n: any) => n.type === 'image' && n.data.attachmentId);
    const sourceText = videoCanvas.nodes.find((n: any) => n.type === 'text' && n.data.attachmentId);
    fixture.store.saveDefaults({text: 'vision', image: 'gpt-image', video: 'cloud-video', textMode: 'model'});
    fixture.controls.videoStatus = 'Failed'; // Local endpoint accepts the request, then settles without GPU work.
    await selectNode(sourceText.id);
    await click('生成图片', '.nodeComposer .textActions');
    const textImage = await newBranch('imageGeneration', videoCanvas);
    assert.equal(fixture.imageRequests.length, 0, 'Creating the connected node must not submit the model');
    assert.equal(textImage.data.prompt, '');
    assert((await savedCanvas()).edges.some((e: any) => e.source === sourceText.id && e.target === textImage.id && e.targetHandle === 'prompt'));
    await generateNode(textImage.id, 'image');
    await until(`!!document.querySelector('.nodeComposer .candidate')`, 'image from attached text');
    assert.equal(fixture.imageRequests.length, 1);
    assert.equal(fixture.imageRequests[0].prompt.match(/蓝色玻璃茶杯/g).length, 1);
    assert.equal(fixture.imageRequests[0].references, undefined);

    let before = await savedCanvas();
    await selectNode(sourceText.id);
    await click('生成视频', '.nodeComposer .textActions');
    const textVideo = await newBranch('videoGeneration', before);
    assert.equal(fixture.videoRequests.length, 0);
    await generateNode(textVideo.id, 'video');
    await settleVideo(textVideo.id, 1);
    assert.equal(fixture.videoRequests[0].prompt.match(/蓝色玻璃茶杯/g).length, 1);
    assert.equal(fixture.videoRequests[0].images, undefined);
    passed.push('Text attachment quick actions create connected image/video nodes and submit their text without copying prompts');

    before = await savedCanvas();
    await selectNode(sourceImage.id);
    await click('转视频', '.nodeComposer .imageTools');
    const imageVideo = await newBranch('videoGeneration', before);
    assert.equal(fixture.videoRequests.length, 1);
    await selectNode(imageVideo.id);
    await fillNode('.nodeComposer .genPrompt', '保持杯子外观，镜头缓慢推进');
    await generateNode(imageVideo.id, 'video');
    await settleVideo(imageVideo.id, 2);
    assert.equal(fixture.videoRequests[1].images[0].role, 'first_frame');
    const preparedImageFrame = Buffer.from(fixture.videoRequests[1].images[0].url.split(',')[1], 'base64');
    assert.deepEqual([preparedImageFrame.readUInt32BE(16), preparedImageFrame.readUInt32BE(20)], [1280, 720]);
    assert.deepEqual(Buffer.from(await (await fetch(runtime.url + sourceImage.data.url)).arrayBuffer()), fixturePng(1));
    passed.push('Image attachment quick action preserves the project source and prepares its video first frame for the requested ratio');

    before = await savedCanvas();
    await selectSources([sourceImage.id, sourceText.id]);
    await click('生成图片', '.selectionToolbar');
    const mixedImage = await newBranch('imageGeneration', before);
    const mixedEdges = (await savedCanvas()).edges.filter((e: any) => e.target === mixedImage.id);
    assert.deepEqual(mixedEdges.map((e: any) => e.targetHandle).sort(), ['prompt', 'reference']);
    assert.equal(fixture.imageRequests.length, 1);
    await selectNode(sourceText.id);
    await fillNode('.nodeComposer textarea[aria-label="文本内容"]', '翠绿陶瓷茶杯，背景纯白。');
    await selectNode(mixedImage.id);
    await until(`document.querySelector('.nodeComposer .inputReferences')?.textContent.includes('翠绿陶瓷茶杯')`, 'live text reuse');
    await savedCanvas();
    await send('Page.reload');
    await Bun.sleep(300);
    await selectNode(mixedImage.id);
    await until(`document.querySelectorAll('.nodeComposer .referenceList article').length===2`, 'reuse references survive restart');
    await generateNode(mixedImage.id, 'image');
    await until(`!!document.querySelector('.nodeComposer .candidate')`, 'mixed reference generation');
    assert.deepEqual(fixture.imageRequests[1].references, [fixturePng(1).toString('base64')]);
    assert.equal(fixture.imageRequests[1].prompt.match(/翠绿陶瓷茶杯/g).length, 1);
    assert(!fixture.imageRequests[1].prompt.includes('蓝色玻璃茶杯'));
    await screenshot('project-attachment-reuse');
    passed.push('Multi-select reuses image and text together; live text edits and links survive reload and reach the image request exactly once');

    before = await savedCanvas();
    await selectSources([sourceImage.id, sourceText.id]);
    await click('生成视频', '.selectionToolbar');
    const mixedVideo = await newBranch('videoGeneration', before);
    await generateNode(mixedVideo.id, 'video');
    await settleVideo(mixedVideo.id, 3);
    const preparedMixedFrame = Buffer.from(fixture.videoRequests[2].images[0].url.split(',')[1], 'base64');
    assert.deepEqual([preparedMixedFrame.readUInt32BE(16), preparedMixedFrame.readUInt32BE(20)], [1280, 720]);
    assert.equal(fixture.videoRequests[2].prompt.match(/翠绿陶瓷茶杯/g).length, 1);
    const reused = await savedCanvas();
    assert.equal(reused.nodes.filter((n: any) => n.data.attachmentId).length, 2, 'Reuse must not duplicate source attachments');
    assert.equal(reused.nodes.find((n: any) => n.id === sourceImage.id).data.url, sourceImage.data.url);
    assert.deepEqual(Buffer.from(await (await fetch(runtime.url + sourceImage.data.url)).arrayBuffer()), fixturePng(1));
    passed.push('Mixed references also reach video generation; the original project attachment nodes and image file remain reusable');
    await click('创作台', '.canvasTopbar');
    await ready();
    await count(0);
    passed.push('Failed planning and cancellation retain draft; confirmed video project contains reusable assets without first-frame assignment');

    const imagesBeforeCreation = fixture.imageRequests.length;
    await pickFiles([pngPath, textPath]);
    await count(2);
    await fill('生成参考商品图片');
    await chooseMode('图片生成');
    await evaluate("(()=>{const orig=window.fetch;window.fetch=async(...args)=>{if(String(args[0])==='/api/image-projects'){window.fetch=orig;await orig(...args);throw Error('fixture lost response')}return orig(...args)}})()");
    await click('生成图片', '.promptComposer');
    await until("document.querySelector('.promptSubmit').textContent.includes('重试打开创作') && !document.querySelector('.promptSubmit').disabled", 'lost creation response');
    await count(2);
    assert.equal(await evaluate("document.querySelector('.promptComposer textarea').value"), '生成参考商品图片');
    await reload();
    await count(2);
    await click('重试打开创作', '.promptComposer');
    await until("!!document.querySelector('.vue-flow__node-imageGeneration')", 'image generation canvas');
    const imageCanvasForResults = await canvas();
    const imageGeneration = imageCanvasForResults.nodes.find((n: any) => n.type === 'imageGeneration');
    await selectNode(imageGeneration.id);
    await evaluate("document.querySelector('.nodeComposer .composerMore').open=true");
    await until("!!document.querySelector('.nodeComposer .candidate')", 'image generation');
    assert.equal(fixture.imageRequests.length, imagesBeforeCreation + 1);
    assert.deepEqual(fixture.imageRequests.at(-1).references, [fixturePng(1).toString('base64')]);
    assert(fixture.imageRequests.at(-1).prompt.includes('蓝色玻璃茶杯'));
    const imageCanvas = await canvas();
    assert.equal(imageCanvas.edges.length, 2);
    await screenshot('image-reference-canvas');
    await click('创作台', '.canvasTopbar');
    await ready();
    await count(0);
    passed.push('Image generation sends exact references and survives a lost response/reload without duplicate project or task');

    await send('Page.navigate', {url: runtime.url + '?desktop=1'});
    await ready();
    await fill('桌面附件恢复');
    await evaluate("(()=>{const orig=window.fetch;window.fetch=async(...args)=>{if(String(args[0]).startsWith('/api/creation-attachments?'))await new Promise(r=>setTimeout(r,400));if(String(args[0]).startsWith('/api/desktop/save-flushed')){window.flushAck=String(args[0]);return new Response('{}')}return orig(...args)}})()");
    await evaluate(`(()=>{const entry={name:'桌面目录',isDirectory:true,isFile:false,createReader(){let done=false;return{readEntries(ok){if(done)return ok([]);done=true;ok([{name:'目录说明.txt',isFile:true,isDirectory:false,file(resolve){setTimeout(()=>resolve(new File(['扫描完成后保存'],'目录说明.txt')),500)}}])}}}};const dt=new DataTransfer();dt.items.add(new File([''],'桌面目录'));Object.defineProperty(dt,'items',{value:[{kind:'file',webkitGetAsEntry:()=>entry,getAsFile:()=>null}]});document.querySelector('.promptComposer').dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:dt}))})()`);
    await evaluate("window.dispatchEvent(new CustomEvent('h3-desktop:flush-save',{detail:{requestId:'attachments-test'}}))");
    await until("window.flushAck?.includes('saved=1')", 'desktop flush waits for attachment upload');
    await count(1);
    const scannedState = (await (await fetch(runtime.url + '/api/ui-state')).json()).data;
    assert.equal(scannedState['h3-studio-draft-v1'].attachments[0].name, '目录说明.txt');
    await removeAll();
    await pickFiles([pngPath, textPath]);
    await count(2);
    await evaluate("window.flushAck='';window.dispatchEvent(new CustomEvent('h3-desktop:flush-save',{detail:{requestId:'attachments-files-test'}}))");
    await until("window.flushAck?.includes('saved=1')", 'desktop file flush');
    const state = (await (await fetch(runtime.url + '/api/ui-state')).json()).data;
    assert.equal(state['h3-studio-draft-v1'].attachments.length, 2);
    assert.equal(state['h3-studio-draft-v1'].prompt, '桌面附件恢复');
    await send('Page.navigate', {url: 'about:blank'});
    await runtime.close();
    runtime = await startServer({dataDirectory: directory, webDirectory: resolve(root, 'build/web')});
    await send('Page.navigate', {url: runtime.url + '?desktop=1'});
    await ready();
    await count(2);
    assert.equal(await evaluate("document.querySelector('.promptComposer textarea').value"), '桌面附件恢复');
    assert(await evaluate("document.querySelector('.attachmentPreview img').naturalWidth===240"));
    passed.push('Desktop save handshake waits for uploads and restores metadata/content after server restart on a new port');
    assert.deepEqual(errors, []);
    writeFileSync(join(artifacts, 'result.json'), JSON.stringify({
        passed,
        errors,
        textRequests: fixture.textRequests.length,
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
    for (let i = 0; i < 200 && runtime.app.locals.hasActiveTasks?.(); i++) await Bun.sleep(20);
    await runtime.close();
    fixture.mock.stop(true);
    if (dirname(directory) !== resolve(tmpdir())) throw Error('Unexpected fixture directory');
    try {
        rmSync(directory, {recursive: true, force: true, maxRetries: 8, retryDelay: 100});
    } catch {
        console.log('Browser profile retained at ' + directory);
    }
}
