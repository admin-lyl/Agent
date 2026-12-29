// Run after bun run build. Uses a fresh runtime, no configured models or generation calls.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {startServer} from '../../server/src/runtime';

const directory = mkdtempSync(join(tmpdir(), 'h3-canvas-entry-ui-'));
const saveDirectory = join(directory, '创作目录');
mkdirSync(saveDirectory);
const artifacts = resolve('.cache/canvas-entry-validation');
mkdirSync(artifacts, {recursive: true});
let selection: string | null = null, pickerCalls = 0, generationCalls = 0;
const runtime = await startServer({
    dataDirectory: directory, webDirectory: resolve('build/web'), configure(app) {
        app.post('/api/workspace/directory-picker', (_req, res) => {
            pickerCalls++;
            res.json({path: selection});
        });
        app.use((req, _res, next) => {
            if (req.method === 'POST' && /\/api\/(model\/(jobs|image-jobs)|image-projects|storyboard\/plan|(?:image|video)-prompt\/optimize)/.test(req.path)) generationCalls++;
            next();
        });
    }
});
runtime.database.query("INSERT OR REPLACE INTO settings VALUES('modelSetupV1','1')").run();
const profile = join(directory, 'browser');
const browser = spawn(process.env.EDGE_EXECUTABLE || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], {
    windowsHide: true,
    stdio: 'ignore'
});
let socket: WebSocket | undefined, sequence = 0;
const pending = new Map<number, {
    resolve: (value: any) => void;
    reject: (error: Error) => void;
    timer: ReturnType<typeof setTimeout>
}>();
const passed: string[] = [], errors: string[] = [];

function send(method: string, params: any = {}): Promise<any> {
    return new Promise((resolve, reject) => {
        const id = ++sequence, timer = setTimeout(() => {
            pending.delete(id);
            reject(Error('CDP timeout: ' + method));
        }, 15000);
        pending.set(id, {resolve, reject, timer});
        socket!.send(JSON.stringify({id, method, params}));
    });
}

async function evaluate(expression: string) {
    const result = await send('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true});
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result?.value;
}

const visible = (selector: string) => `[...document.querySelectorAll(${JSON.stringify(selector)})].find(e=>e.getClientRects().length)`;

async function until(expression: string, label: string) {
    for (let i = 0; i < 150; i++) {
        if (await evaluate(expression)) return;
        await Bun.sleep(100);
    }
    throw Error(label + ': ' + await evaluate('document.body.innerText.slice(-5000)'));
}

async function click(selector: string) {
    await until(`!!(${visible(selector)}) && !(${visible(selector)}).disabled`, selector);
    await evaluate(`(${visible(selector)}).click()`);
}

async function fill(selector: string, value: string) {
    await evaluate(`(()=>{const e=${visible(selector)};e.value=${JSON.stringify(value)};e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
}

async function screenshot(name: string) {
    const output = await send('Page.captureScreenshot', {format: 'png'});
    writeFileSync(join(artifacts, name + '.png'), Buffer.from(output.data, 'base64'));
}

async function reload() {
    await send('Page.reload');
    await Bun.sleep(350);
    await until("document.readyState==='complete'&&!document.querySelector('.appShell')?.inert", 'reload');
}

async function projects() {
    return (await (await fetch(runtime.url + '/api/projects')).json()).data;
}

async function back() {
    await click('.canvasTopbar button');
    await until(`!!(${visible('.canvasEntryCard')})`, 'back to canvas entry');
}

try {
    const portFile = join(profile, 'DevToolsActivePort');
    for (let i = 0; i < 100 && !existsSync(portFile); i++) await Bun.sleep(100);
    assert(existsSync(portFile));
    const port = readFileSync(portFile, 'utf8').split(/\r?\n/)[0];
    const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    socket = new WebSocket(pages.find((p: any) => p.type === 'page').webSocketDebuggerUrl);
    await new Promise((done, reject) => {
        socket!.addEventListener('open', done, {once: true});
        socket!.addEventListener('error', reject, {once: true});
    });
    socket.addEventListener('message', event => {
        const m = JSON.parse(String(event.data)), item = pending.get(m.id);
        if (item) {
            clearTimeout(item.timer);
            pending.delete(m.id);
            m.error ? item.reject(Error(JSON.stringify(m.error))) : item.resolve(m.result);
        }
        if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    });
    await send('Runtime.enable');
    await send('Page.enable');
    await send('Emulation.setDeviceMetricsOverride', {width: 1280, height: 900, deviceScaleFactor: 1, mobile: false});
    await send('Page.navigate', {url: runtime.url});
    await until("!!document.querySelector('#canvas-entry-tab')&&!document.querySelector('.appShell')?.inert&&!document.querySelector('#canvas-entry-tab')?.disabled&&!document.querySelector('.projectLoading')", 'home ready');
    assert.equal(await evaluate("document.querySelector('#conversation-entry-tab').getAttribute('aria-selected')"), 'true');
    await fill('.promptComposer textarea', '这段对话草稿必须保留');
    await click('.creationModeButton');
    await until(`!!(${visible('.creationModeOption')})`, 'generation menu');
    await evaluate("[...document.querySelectorAll('.creationModeOption')].find(e=>e.textContent.trim()==='图片生成').click()");
    await click('#canvas-entry-tab');
    assert.equal((await projects()).length, 0);
    assert.equal(generationCalls, 0);
    assert(!(await evaluate(`!!(${visible('.promptComposer')})`)));
    await screenshot('canvas-entry-desktop');
    await reload();
    await until(`!!(${visible('.canvasEntryCard')})`, 'mode restored');
    await click('#conversation-entry-tab');
    assert.equal(await evaluate("document.querySelector('.promptComposer textarea').value"), '这段对话草稿必须保留');
    assert((await evaluate("document.querySelector('.creationModeButton').textContent")).includes('图片生成'));
    await evaluate("document.querySelector('#conversation-entry-tab').focus()");
    await send('Input.dispatchKeyEvent', {type: 'keyDown', key: 'ArrowRight', code: 'ArrowRight'});
    await until("document.activeElement?.id==='canvas-entry-tab'", 'keyboard tab switch');
    passed.push('Mode switching and reload retain dialogue text and generation type without creating projects or calling models');

    await click('.canvasEntryCard');
    await until("!document.querySelector('.canvasEntryCard').disabled", 'picker cancellation');
    assert.equal(pickerCalls, 1);
    assert.equal((await projects()).length, 0);
    selection = saveDirectory;
    await click('.canvasEntryCard');
    await until("!!document.querySelector('.canvasEmpty')", 'direct empty canvas');
    assert.equal((await projects()).length, 1);
    assert.equal(await evaluate("document.querySelectorAll('.vue-flow__node').length"), 0);
    assert(await evaluate("location.pathname.startsWith('/app/project/')&&location.pathname.includes('/canvas/')"));
    await click('.emptyActions .emptyAction');
    await until(`!!(${visible('.nodeComposer .nodeTextArea')})`, 'new text composer');
    await fill('.nodeComposer .nodeTextArea', '空白画布的第一段内容');
    await until("document.querySelector('.saveState')?.textContent==='已保存'", 'node saved');
    await reload();
    await click('.vue-flow__node-text');
    await until("document.querySelector('.nodeComposer:not([style*=\"display: none\"]) .nodeTextArea')?.value==='空白画布的第一段内容'", 'saved node reload');
    let placement = await evaluate("(()=>{const node=document.querySelector('.vue-flow__node-text').getBoundingClientRect(),composer=document.querySelector('.nodeComposer').getBoundingClientRect();return {node:{left:node.left,top:node.top,bottom:node.bottom},composer:{left:composer.left,top:composer.top,right:composer.right,bottom:composer.bottom},viewport:{width:innerWidth,height:innerHeight}}})()");
    assert(placement.composer.left >= 0 && placement.composer.right <= placement.viewport.width + 1 && placement.composer.bottom <= placement.viewport.height + 1);
    await send('Emulation.setDeviceMetricsOverride', {width: 720, height: 680, deviceScaleFactor: 1, mobile: false});
    await until("document.querySelector('.nodeComposer').getBoundingClientRect().right<=innerWidth+1", 'narrow composer bound');
    placement = await evaluate("(()=>{const r=document.querySelector('.nodeComposer').getBoundingClientRect();return {left:r.left,right:r.right,bottom:r.bottom,width:innerWidth,height:innerHeight}})()");
    assert(placement.left >= 0 && placement.right <= placement.width + 1 && placement.bottom <= placement.height + 1);
    await send('Emulation.setDeviceMetricsOverride', {width: 1280, height: 900, deviceScaleFactor: 1, mobile: false});
    await click('.canvasViewSwitcher button:nth-child(2)');
    await until("document.querySelector('.nodeComposer')?.style.display==='none'", 'composer closes in project files');
    await click('.canvasViewSwitcher button:first-child');
    await back();
    assert.equal(await evaluate("document.querySelector('.canvasEntryCard strong').textContent"), '新建画布');
    passed.push('Cancelling directory selection creates nothing; choosing a directory opens an editable empty canvas without models; saved nodes, composer bounds and project-file switching work after reload');

    await evaluate(`(()=>{const original=window.fetch;window.fetch=async(...args)=>{if(String(args[0])==='/api/canvas-projects'){window.fetch=original;await original(...args);throw new Error('fixture lost creation response');}return original(...args);};})()`);
    await evaluate("document.querySelector('.canvasEntryCard').click();document.querySelector('.canvasEntryCard').click()");
    await until("document.querySelector('.canvasEntryCard strong')?.textContent==='重试打开画布'&&!document.querySelector('.canvasEntryCard').disabled", 'lost response');
    assert.equal((await projects()).length, 2);
    await reload();
    await until("document.querySelector('.canvasEntryCard strong')?.textContent==='重试打开画布'", 'pending request restored');
    await click('.canvasEntryCard');
    await until("!!document.querySelector('.canvasEmpty')", 'recover pending canvas');
    assert.equal((await projects()).length, 2);
    await back();
    passed.push('Double-clicking and losing a response retain one creation ID; reload and retry recover the same project');

    await evaluate(`(()=>{const original=window.fetch;window.fetch=async(...args)=>{if(String(args[0]).startsWith('/api/canvases/')&&!args[1]?.method){window.fetch=original;return new Response(JSON.stringify({message:'fixture open failed'}),{status:503,headers:{'Content-Type':'application/json'}});}return original(...args);};})()`);
    await click('.canvasEntryCard');
    await until("document.querySelector('#canvas-entry-panel .errorMessage')?.textContent.includes('画布已创建')", 'open failure retained');
    assert.equal((await projects()).length, 3);
    await click('.canvasEntryCard');
    await until("!!document.querySelector('.canvasEmpty')", 'retry opening');
    assert.equal((await projects()).length, 3);
    await back();
    passed.push('A created canvas whose initial open fails can be reopened without a duplicate project');

    await send('Emulation.setDeviceMetricsOverride', {width: 390, height: 844, deviceScaleFactor: 1, mobile: false});
    await screenshot('canvas-entry-narrow');
    const bounds = await evaluate("(()=>{const r=document.querySelector('.canvasEntryCard').getBoundingClientRect();return {left:r.left,right:r.right,width:innerWidth}})()");
    assert(bounds.left >= 0 && bounds.right <= bounds.width + 1);
    assert.equal(generationCalls, 0);
    assert.deepEqual(errors, []);
    passed.push('The entry remains reachable at 390px; the complete canvas flow performs no AI generation requests');
    writeFileSync(join(artifacts, 'result.json'), JSON.stringify({passed, generationCalls, errors}, null, 2));
    console.log(JSON.stringify({passed: passed.length, artifacts}, null, 2));
} catch (error) {
    if (socket?.readyState === WebSocket.OPEN) await screenshot('failure').catch(() => undefined);
    writeFileSync(join(artifacts, 'failure.json'), JSON.stringify({passed, errors, error: String(error)}, null, 2));
    throw error;
} finally {
    for (const item of pending.values()) clearTimeout(item.timer);
    socket?.close();
    browser.kill();
    if (browser.exitCode === null) await Promise.race([new Promise(done => browser.once('exit', done)), Bun.sleep(3000)]);
    await runtime.close();
    if (dirname(directory) !== resolve(tmpdir())) throw Error('Unexpected test directory');
    try {
        rmSync(directory, {recursive: true, force: true, maxRetries: 8, retryDelay: 100});
    } catch {
        console.log('Browser profile retained at ' + directory);
    }
}
