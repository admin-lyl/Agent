import {fixtureCanvasCommand} from '../../server/test/fixtures/canvasCommand';
// Browser checks against an isolated project; no model calls or user project changes.
// Usage: bun run build && bun apps/web/test/project-files-smoke.ts
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {startServer} from '../../server/src/runtime';
import {fixturePng} from '../../server/test/fixtures/imageCreation';

const root = resolve(import.meta.dir, '../../..');
const directory = mkdtempSync(join(tmpdir(), 'h3-files-ui-'));
const artifacts = join(root, '.cache/project-files-validation');
mkdirSync(artifacts, {recursive: true});
const runtime = await startServer({dataDirectory: join(directory, 'data'), webDirectory: join(root, 'build/web')});
runtime.database.query('INSERT INTO settings(key,value) VALUES(?,?)').run('modelSetupV1', '1');

async function api(path: string, body?: unknown, method = body ? 'POST' : 'GET') {body=await fixtureCanvasCommand(runtime.url,path,body,method);
    const response = await fetch(runtime.url + path, {
        method,
        headers: {'Content-Type': 'application/json'},
        body: body ? JSON.stringify(body) : undefined
    });
    const result = await response.json() as any;
    assert(response.ok, result.message);
    return result.data;
}

const project = await api('/api/canvas-projects', {requestId: crypto.randomUUID(), name: '项目文件演示', directory});
const canvasId = project.firstCanvas.id;
const second = await api(`/api/projects/${project.id}/canvases`, {name: '第二画布'});
const projectDir = project.directory;

function write(path: string, content: string | Buffer) {
    const file = join(projectDir, path);
    mkdirSync(dirname(file), {recursive: true});
    writeFileSync(file, content);
}

const attachmentPath = `assets/${canvasId}/attachments/original.png`;
write(attachmentPath, fixturePng(1));
write(`assets/${canvasId}/attachments/原始脚本.txt`, '原始附件内容');
write('docs/使用说明.md', '# 项目文件预览\n\n**商品广告**说明与 `提示词`。\n\n<script>window.fileXss = true</script>\n\n- 使用商品原图\n- 保留人物一致性');
write('docs/脚本.txt', '这是项目中的真实脚本文件。');
write('docs/nested/深层资料.txt', '多层目录资料');
write('.agent/debug.json', '{"private":true}');
const wav = Buffer.alloc(44 + 16000);
wav.write('RIFF');
wav.writeUInt32LE(wav.length - 8, 4);
wav.write('WAVEfmt ', 8);
wav.writeUInt32LE(16, 16);
wav.writeUInt16LE(1, 20);
wav.writeUInt16LE(1, 22);
wav.writeUInt32LE(8000, 24);
wav.writeUInt32LE(16000, 28);
wav.writeUInt16LE(2, 32);
wav.writeUInt16LE(16, 34);
wav.write('data', 36);
wav.writeUInt32LE(16000, 40);
write('media/音频.wav', wav);
await api(`/api/canvases/${canvasId}`, {
    toonflowCanvas: true, version: 2, nodes: [
        {id: 'text-one', type: 'text', position: {x: 0, y: 0}, data: {label: '项目脚本', text: '主画布脚本正文'}},
        {
            id: 'image-one',
            type: 'image',
            position: {x: 400, y: 0},
            data: {
                label: '商品原图.png',
                attachmentId: 'original',
                mediaName: '商品原图.png',
                url: `/api/projects/${project.id}/assets?path=${encodeURIComponent(attachmentPath)}`
            }
        },
    ], edges: [], viewport: {x: 0, y: 0, zoom: 1}, meta: {name: '画布 1'}
}, 'PUT');
await api(`/api/canvases/${second.id}`, {
    toonflowCanvas: true,
    version: 2,
    nodes: [{
        id: 'second-node',
        type: 'text',
        position: {x: 650, y: 250},
        data: {label: '第二画布节点', text: '跨画布的正文'}
    }],
    edges: [],
    viewport: {x: 0, y: 0, zoom: 1},
    meta: {name: '第二画布'}
}, 'PUT');

const browser = spawn(process.env.EDGE_EXECUTABLE || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--remote-debugging-port=0', `--user-data-dir=${join(directory, 'browser')}`, 'about:blank'], {
    windowsHide: true,
    stdio: 'ignore'
});
let socket: WebSocket | undefined, sequence = 0;
const pending = new Map<number, {
    resolve: (value: any) => void;
    reject: (error: Error) => void;
    timer: ReturnType<typeof setTimeout>
}>();
const errors: string[] = [], passed: string[] = [];

function send(method: string, params: any = {}): Promise<any> {
    return new Promise((resolve, reject) => {
        const id = ++sequence, timer = setTimeout(() => {
            pending.delete(id);
            reject(Error('CDP timeout: ' + method));
        }, 20000);
        pending.set(id, {resolve, reject, timer});
        socket!.send(JSON.stringify({id, method, params}));
    });
}

async function evaluate(expression: string) {
    const result = await send('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true});
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result?.value;
}

async function until(expression: string, label: string, seconds = 15) {
    for (let i = 0; i < seconds * 10; i++) {
        if (await evaluate(expression)) return;
        await Bun.sleep(100);
    }
    throw Error(label + ' / ' + await evaluate('document.body.innerText.slice(-2500)'));
}

async function click(selector: string) {
    const target = `document.querySelector(${JSON.stringify(selector)})`;
    await until(`!!${target}&&${target}.getClientRects().length&&!${target}.disabled`, selector);
    await evaluate(`${target}.click()`);
}

async function clickText(selector: string, label: string) {
    const target = `[...document.querySelectorAll(${JSON.stringify(selector)})].find(e=>e.getClientRects().length&&e.textContent.trim()===${JSON.stringify(label)})`;
    await until(`!!${target}&&!${target}.disabled`, 'button ' + label);
    await evaluate(`${target}.click()`);
}

async function fill(selector: string, value: string) {
    await evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});e.value=${JSON.stringify(value)};e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
}

async function operation(label: string, action: string, destination?: string) {
    await until(`!!${row(label)}`, 'operation entry ' + label);
    await evaluate(`${row(label)}.querySelector('.entryMenu').click()`);
    await clickText('.actionGrid button', action);
    if (destination !== undefined) await fill('.projectFileDialog input', destination);
    await click('.projectFileDialog .primary');
    await until("![...document.querySelectorAll('.projectFileDialog')].some(e=>e.getClientRects().length)", 'operation complete');
}

async function screenshot(name: string) {
    const result = await send('Page.captureScreenshot', {format: 'png'});
    writeFileSync(join(artifacts, name + '.png'), Buffer.from(result.data, 'base64'));
}

const row = (label: string) => `[...document.querySelectorAll('.treeRow')].find(e=>e.querySelector('.entryName')?.textContent.trim()===${JSON.stringify(label)})`;

async function open(label: string, pinned = false) {
    await until(`!!${row(label)}`, 'tree entry ' + label);
    await evaluate(`${row(label)}.click()`);
    if (pinned) await evaluate(`${row(label)}.dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))`);
}

async function search(query: string) {
    await evaluate(`(()=>{const input=document.querySelector('.fileSearch input');input.value=${JSON.stringify(query)};input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
    await until(`!document.querySelector('.treeOptions')?.textContent.includes('搜索中')`, 'search');
    await Bun.sleep(300);
}

async function files() {
    await click('.canvasViewSwitcher button:nth-child(2)');
    await until("!!document.querySelector('.projectFiles .treeRow')&&!document.querySelector('.spinning')", 'project files loaded');
}

try {
    const portFile = join(directory, 'browser/DevToolsActivePort');
    for (let i = 0; i < 100 && !existsSync(portFile); i++) await Bun.sleep(100);
    const port = readFileSync(portFile, 'utf8').split('\n')[0];
    const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json() as any[];
    socket = new WebSocket(targets.find(target => target.type === 'page').webSocketDebuggerUrl);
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
    });
    await send('Runtime.enable');
    await send('Page.enable');
    await send('Emulation.setDeviceMetricsOverride', {width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false});
    await send('Page.navigate', {url: runtime.url + `/?project=${project.id}&canvas=${canvasId}`});
    await until("!!document.querySelector('.canvasViewSwitcher')&&!document.querySelector('.appShell').inert&&!document.querySelector('.canvasLoading')", 'canvas ready');
    // Produce a real short video entirely in the browser, without model or FFmpeg dependencies.
    const video = await evaluate(`(async()=>{const canvas=document.createElement('canvas');canvas.width=160;canvas.height=90;const context=canvas.getContext('2d');const stream=canvas.captureStream(10);const recorder=new MediaRecorder(stream,{mimeType:'video/webm'}),chunks=[];recorder.ondataavailable=e=>chunks.push(e.data);const stopped=new Promise(ok=>recorder.onstop=ok);recorder.start();for(let i=0;i<6;i++){context.fillStyle=i%2?'#24578c':'#76a7d9';context.fillRect(0,0,160,90);await new Promise(ok=>setTimeout(ok,100));}recorder.stop();await stopped;stream.getTracks().forEach(t=>t.stop());return Array.from(new Uint8Array(await new Blob(chunks).arrayBuffer()));})()`);
    write('media/生成视频.webm', Buffer.from(video));
    await files();
    assert.equal(await evaluate("!!document.querySelector('.treeError')"), false);
    assert.equal(await evaluate("document.querySelector('.treeScroll').textContent.includes('.agent')"), false);
    assert(await evaluate(`!!${row('第二画布')}`));
    await open('docs');
    await open('使用说明.md');
    await until("document.querySelector('.markdownPreview h1')?.textContent==='项目文件预览'", 'Markdown preview');
    assert.equal(await evaluate('!!window.fileXss'), false);
    assert.equal(await evaluate("document.querySelectorAll('.fileTab.preview').length"), 1);
    await open('脚本.txt');
    await until("document.querySelector('.textPreview')?.textContent.includes('真实脚本')", 'text preview');
    assert.equal(await evaluate("document.querySelectorAll('.fileTab').length"), 1);
    await open('脚本.txt', true);
    await open('使用说明.md');
    assert.equal(await evaluate("document.querySelectorAll('.fileTab').length"), 2);
    assert.equal(await evaluate("document.querySelectorAll('.fileTab.preview').length"), 1);
    await clickText('.previewToolbar button', '加入助手引用');
    await until("!!document.querySelector('.creationAssistant .chips button')&&document.querySelector('.creationAssistant .chips').textContent.includes('使用说明.md')", 'explicit file reference');
    const firstReference = (await api(`/api/projects/${project.id}/agent`)).references.find((item: any) => item.sourcePath === 'docs/使用说明.md');
    assert(firstReference?.sourceRevision);
    await clickText('.creationAssistant .subtitle button', '新对话');
    await until("document.querySelector('.creationAssistant .chips')===null", 'new conversation draft isolated');
    await fill('.creationAssistant .composer textarea', '第二会话草稿');
    await click('[aria-label="当前助手对话"]');
    await clickText('.conversationMenu [role="option"]', '默认对话');
    await until("document.querySelector('.creationAssistant .chips')?.textContent.includes('使用说明.md')", 'first conversation reference restored');
    await operation('使用说明.md', '重命名', '使用说明-新.md');
    await until("document.querySelector('.creationAssistant .chips')?.textContent.includes('使用说明-新.md')", 'moved reference follows source');
    assert.equal((await api(`/api/projects/${project.id}/agent`)).references.find((item: any) => item.id === firstReference.id)?.sourcePath, 'docs/使用说明-新.md');
    await operation('使用说明-新.md', '重命名', '使用说明.md');
    await until("document.querySelector('.creationAssistant .chips')?.textContent.includes('使用说明.md')", 'reference follows restored name');
    assert.equal((await api(`/api/projects/${project.id}/agent`)).references.find((item: any) => item.id === firstReference.id)?.sourcePath, 'docs/使用说明.md');
    passed.push('Explicit file reference, conversation draft isolation and rename follows unsent source');
    passed.push('Real files, all canvases, safe Markdown, temporary preview and double-click pinned tabs');
    if (!await evaluate("!!document.querySelector('#agentPanel')")) await click('.documentAgentLauncher button');
    await until("!!document.querySelector('#agentPanel')&&parseFloat(document.querySelector('.projectFiles').style.right)>300", 'Agent alongside files');
    assert(await evaluate("document.querySelector('.projectFiles').getBoundingClientRect().right<=document.querySelector('#agentPanel').getBoundingClientRect().left"));
    await screenshot('01-project-files');
    await open('商品原图.png', true);
    await until("document.querySelector('.imageScroll img')?.naturalWidth===240", 'image preview');
    await screenshot('02-image-preview');
    await open('media');
    await open('生成视频.webm');
    await until("document.querySelector('.mediaPreview video')?.readyState>=1", 'video preview');
    await evaluate("(()=>{const video=document.querySelector('.mediaPreview video');video.muted=true;return video.play();})()");
    await until("document.querySelector('.mediaPreview video')?.currentTime>0", 'video playback');
    await screenshot('03-video-preview');
    await open('音频.wav');
    await until("document.querySelector('.mediaPreview audio')?.duration===1", 'audio metadata');
    passed.push('Agent layout, original attachment names, image, playable video and audio previews');
    await click('.treeOptions [aria-label="显示工程文件"]');
    await until(`!!${row('.agent')}`, 'engineering files');
    await click('.treeOptions [aria-label="显示工程文件"]');
    await until(`!${row('.agent')}`, 'hide engineering files');
    await search('nested');
    await until("[...document.querySelectorAll('.treeRow')].some(e=>e.textContent.includes('nested'))", 'nested directory search');
    await evaluate("[...document.querySelectorAll('.treeRow')].find(e=>e.querySelector('.entryName')?.firstChild.textContent==='nested').click()");
    await until(`!!${row('深层资料.txt')}`, 'reveal ancestors');
    await open('使用说明.md', true);
    await evaluate("document.querySelector('.railResize').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}))");
    await until(`fetch('/api/projects/${project.id}/files/view').then(r=>r.json()).then(r=>r.data?.width===276)`, 'view persisted');
    await send('Page.reload');
    await until("!!document.querySelector('.canvasViewSwitcher')&&!document.querySelector('.appShell').inert&&!document.querySelector('.canvasLoading')", 'reload');
    await files();
    await until("document.querySelector('.markdownPreview h1')?.textContent==='项目文件预览'", 'active file restored');
    assert.equal(await evaluate("document.querySelector('.railResize').getAttribute('aria-valuenow')"), '276');
    assert(await evaluate(`!!${row('深层资料.txt')}`));
    passed.push('System toggle, search with directory reveal, tabs/active file/tree width/expanded paths restored');
    write('docs/新生成.txt', '自动刷新可见');
    await until(`!!${row('新生成.txt')}`, 'generated file refresh');
    await open('新生成.txt');
    await until("document.querySelector('.textPreview')?.textContent==='自动刷新可见'", 'new text');
    write('docs/新生成.txt', '内容已经更新');
    await until("document.querySelector('.textPreview')?.textContent==='内容已经更新'", 'changed file refresh');
    rmSync(join(projectDir, 'docs/新生成.txt'));
    await until("document.querySelector('.previewHint')?.textContent.includes('文件已不存在')", 'deleted file message');
    await open('第二画布');
    await until("document.querySelector('.canvasNodeLink')?.textContent.includes('第二画布节点')", 'other canvas preview');
    await click('.canvasNodeLink');
    await until("document.querySelector('.nodeDocument')?.textContent.includes('跨画布的正文')", 'node preview');
    await click('.previewToolbar button');
    await until(`decodeURIComponent(location.pathname.split('/canvas/')[1] || '')===${JSON.stringify(second.id)}&&!document.querySelector('.canvasLoading')`, 'cross canvas navigation');
    await until("!!document.querySelector('.vue-flow__node.selected[data-id=\"second-node\"]')", 'target node focused');
    passed.push('New, changed and removed files refresh automatically; preview and focus node in another canvas');
    await files();
    await open('使用说明.md');
    if (process.argv.includes('--edit')) {
        await click('.editFile');
        await fill('.fileEditor', '# 编辑后的说明\n\n已写入磁盘');
        assert.equal(readFileSync(join(projectDir, 'docs/使用说明.md'), 'utf8').includes('编辑后的说明'), false);
        assert.equal(await evaluate("document.querySelector('.fileTab.current')?.classList.contains('preview')"), false);
        await open('脚本.txt');
        await open('使用说明.md');
        await until("document.querySelector('.fileEditor')?.value.includes('编辑后的说明')", 'draft kept between tabs');
        await evaluate("document.querySelector('.fileEditor').dispatchEvent(new KeyboardEvent('keydown',{key:'s',ctrlKey:true,bubbles:true}))");
        await until("!document.querySelector('.fileTab.current .dirtyDot')", 'keyboard save');
        assert.equal(readFileSync(join(projectDir, 'docs/使用说明.md'), 'utf8'), '# 编辑后的说明\n\n已写入磁盘');
        await fill('.fileEditor', '# 用户未保存的草稿');
        write('docs/使用说明.md', '# 外部程序的新版本');
        await click('.saveFile');
        await until("document.querySelector('.editNotice')?.textContent.includes('其他窗口')", 'save conflict');
        assert.equal(readFileSync(join(projectDir, 'docs/使用说明.md'), 'utf8'), '# 外部程序的新版本');
        assert.equal(await evaluate("document.querySelector('.fileEditor').value"), '# 用户未保存的草稿');
        await clickText('.editNotice button', '比较磁盘内容');
        await until("document.querySelector('.diskComparison')?.textContent.includes('外部程序的新版本')", 'compare disk');
        await screenshot('05-file-editor-conflict');
        // Native reload confirmation is explicitly accepted by this test; the draft must recover.
        socket.addEventListener('message', event => {
            const message = JSON.parse(String(event.data));
            if (message.method === 'Page.javascriptDialogOpening' && message.params.type === 'beforeunload') void send('Page.handleJavaScriptDialog', {accept: true});
        });
        await send('Page.reload');
        await until("!!document.querySelector('.canvasViewSwitcher')&&!document.querySelector('.appShell').inert&&!document.querySelector('.canvasLoading')", 'reload with draft');
        await files();
        await until("document.querySelector('.fileEditor')?.value==='# 用户未保存的草稿'", 'local draft recovered');
        await clickText('.previewToolbar button', '另存为');
        await fill('.projectFileDialog input', 'docs/保留副本.md');
        await click('.projectFileDialog .primary');
        await until(`!!${row('保留副本.md')}`, 'save a conflict copy');
        assert.equal(readFileSync(join(projectDir, 'docs/保留副本.md'), 'utf8'), '# 用户未保存的草稿');
        await open('使用说明.md');
        await clickText('.previewToolbar button', '放弃修改');
        await clickText('.el-message-box__btns button', '放弃修改');
        await until("!document.querySelector('.fileTab.current .dirtyDot')&&!document.querySelector('.fileEditor')", 'discard explicitly');
        await click('.headerActions [aria-label="新建文件夹"]');
        await fill('.projectFileDialog input', '稿件');
        await click('.projectFileDialog .primary');
        await until(`!!${row('稿件')}`, 'new folder');
        await click('.headerActions [aria-label="新建文件"]');
        await fill('.projectFileDialog input', '稿件/初稿.md');
        await click('.projectFileDialog .primary');
        await until(`!!${row('初稿.md')}`, 'new file');
        await click('.editFile');
        await fill('.fileEditor', '# 初稿正文');
        await click('.saveFile');
        await until("!document.querySelector('.fileTab.current .dirtyDot')", 'new file saved');
        await operation('初稿.md', '重命名', '定稿.md');
        await until("document.querySelector('.fileTab.current')?.textContent.includes('定稿.md')", 'renamed tab follows file');
        await operation('定稿.md', '移动', 'docs/定稿.md');
        await until("document.querySelector('.filePreview footer')?.textContent.includes('docs/定稿.md')", 'moved active file');
        await operation('定稿.md', '移入回收站');
        assert.equal(existsSync(join(projectDir, 'docs/定稿.md')), false);
        await click('.treeOptions [aria-label="回收站"]');
        await clickText('.trashItem button', '恢复…');
        await click('.projectFileDialog .primary');
        await until(`!!${row('定稿.md')}`, 'restored file visible');
        assert.equal(readFileSync(join(projectDir, 'docs/定稿.md'), 'utf8'), '# 初稿正文');
        await open('定稿.md');
        await click('.editFile');
        await fill('.fileEditor', '关闭时放弃的内容');
        await click('.fileTab.current .closeTab');
        await clickText('.el-message-box__btns button', '放弃并关闭');
        assert.equal(readFileSync(join(projectDir, 'docs/定稿.md'), 'utf8'), '# 初稿正文');
        await open('商品原图.png');
        assert.equal(await evaluate("!!document.querySelector('.editFile')"), false);
        await evaluate(`${row('商品原图.png')}.querySelector('.entryMenu').click()`);
        assert(await evaluate("[...document.querySelectorAll('.actionGrid button')].every(e=>e.disabled)"));
        await click('.projectFileDialog .el-dialog__headerbtn');
        await open('原始脚本.txt');
        await clickText('.previewToolbar button', '创建可编辑副本');
        assert.equal(await evaluate("document.querySelector('.projectFileDialog input').value"), '副本-原始脚本.txt');
        await click('.projectFileDialog .primary');
        await until(`!!${row('副本-原始脚本.txt')}`, 'editable attachment copy');
        await click('.editFile');
        await fill('.fileEditor', '修改后的独立副本');
        await evaluate("document.querySelector('.filePreview').click();document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'s',ctrlKey:true,bubbles:true}))");
        await until("!document.querySelector('.fileTab.current .dirtyDot')", 'save shortcut outside editor');
        assert.equal(readFileSync(join(projectDir, '副本-原始脚本.txt'), 'utf8'), '修改后的独立副本');
        assert.equal(readFileSync(join(projectDir, `assets/${canvasId}/attachments/原始脚本.txt`), 'utf8'), '原始附件内容');
        await open('定稿.md');
        await click('.editFile');
        await screenshot('06-file-editor');
        passed.push('Text edit/save, dirty tab retention, reload recovery, conflict comparison/save-copy, explicit discard, create/rename/move/trash/restore and protected assets');
    }
    await send('Emulation.setDeviceMetricsOverride', {width: 900, height: 800, deviceScaleFactor: 1, mobile: false});
    await screenshot('04-narrow-workspace');
    assert(await evaluate("document.querySelector('.fileMain').getBoundingClientRect().width>400"));
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({passed, browserErrors: errors, artifacts}, null, 2));
} catch (error) {
    if (socket?.readyState === WebSocket.OPEN) await screenshot('failure').catch(() => {
    });
    throw error;
} finally {
    socket?.close();
    browser.kill();
    for (const request of pending.values()) clearTimeout(request.timer);
    await runtime.close();
    await Bun.sleep(300);
    if (dirname(directory) !== resolve(tmpdir()) || !directory.includes('h3-files-ui-')) throw Error('Unexpected test directory');
    try {
        rmSync(directory, {recursive: true, force: true});
    } catch { /* Edge may still be releasing its temporary profile. */
    }
}
