// Run after bun run build. Uses a fresh runtime, no configured models or generation calls.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {startServer} from '../../server/src/runtime';

const directory = mkdtempSync(join(tmpdir(), 'h3-routes-ui-'));
const saveDirectory = join(directory, '创作目录');
mkdirSync(saveDirectory);
const artifacts = resolve('.cache/routes-validation');
mkdirSync(artifacts, {recursive: true});
let selection: string | null = saveDirectory, pickerCalls = 0, generationCalls = 0;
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
    await send('Emulation.setDeviceMetricsOverride', {width: 1440, height: 900, deviceScaleFactor: 1, mobile: false});

    async function ready() {
        await until("document.readyState==='complete'&&!!document.querySelector('.appShell')&&!document.querySelector('.appShell').inert", 'ready');
    }

    async function visit(path: string) {
        await send('Page.navigate', {url: runtime.url + path});
        await ready();
    }

    async function path(expected: string) {
        await until(`location.pathname===${JSON.stringify(expected)}`, expected);
    }

    async function section(label: string) {
        await click(`.mainNav button[aria-label="${label}"]`);
    }

    await visit('/');
    await path('/app/home');
    await fill('.promptComposer textarea', '路由切换后的创作草稿');
    await section('项目');
    await path('/app/project');
    await reload();
    await section('素材库');
    await path('/app/assets');
    await reload();
    await evaluate('history.back()');
    await path('/app/project');
    await evaluate('history.forward()');
    await path('/app/assets');
    await section('创作台');
    await path('/app/home');
    assert.equal(await evaluate("document.querySelector('.promptComposer textarea').value"), '路由切换后的创作草稿');
    for (const width of [1440, 1024, 768, 390]) {
        await send('Emulation.setDeviceMetricsOverride', {width, height: 900, deviceScaleFactor: 1, mobile: false});
        await screenshot('home-' + width);
        assert(await evaluate('document.documentElement.scrollWidth<=innerWidth+1'));
    }
    await send('Emulation.setDeviceMetricsOverride', {width: 1440, height: 900, deviceScaleFactor: 1, mobile: false});
    passed.push('Home/project/assets use distinct URLs; reload, history, responsive layouts and creation draft work');

    await click('#canvas-entry-tab');
    await click('.canvasEntryCard');
    await until("!!document.querySelector('.canvasEmpty')", 'canvas');
    const canvasPath = await evaluate('location.pathname');
    const projectId = canvasPath.split('/')[3], canvasId = canvasPath.split('/')[5];
    assert(projectId && canvasId);
    await click('.emptyActions .emptyAction');
    await until(`!!(${visible('.nodeComposer .promptEditor textarea')})`, 'composer');
    await fill('.nodeComposer .promptEditor textarea', '离开之前必须保存');
    await click('.canvasTopbar button');
    await path('/app/home');
    await evaluate('history.back()');
    await path(canvasPath);
    await until("!!document.querySelector('.vue-flow__node-text')&&!document.querySelector('.canvasLoading')", 'saved node');
    const saved = await (await fetch(runtime.url + '/api/canvases/' + canvasId)).json();
    assert(JSON.stringify(saved.data).includes('离开之前必须保存'));
    await reload();
    await visit(`/?drama=${projectId}&canvas=${canvasId}&desktop=1`);
    await path(canvasPath);
    assert.equal(await evaluate('location.search'), '?desktop=1');
    await click('.canvasTopbar button');
    await path('/app/home');
    assert.equal(await evaluate('location.search'), '?desktop=1');
    await visit('/app/project/' + projectId);
    await path(canvasPath);
    passed.push('Canvas deep links canonicalize legacy URLs and project entries; browser back and refresh recover saved content and preserve desktop mode');

    await click('.vue-flow__node-text');
    await until(`!!(${visible('.nodeComposer .promptEditor textarea')})`, 'composer reopen');
    await evaluate(`window.originalRouteFetch=window.fetch;window.fetch=(...args)=>String(args[0])==='/api/canvases/${canvasId}'&&args[1]?.method==='PUT'?Promise.resolve(new Response(JSON.stringify({message:'fixture save refused'}),{status:503,headers:{'Content-Type':'application/json'}})):window.originalRouteFetch(...args)`);
    await fill('.nodeComposer .promptEditor textarea', '保存失败时保留页面');
    await click('.canvasTopbar button');
    await until("document.body.innerText.includes('fixture save refused')||document.body.innerText.includes('保存失败')", 'failed save');
    assert.equal(await evaluate('location.pathname'), canvasPath);
    await evaluate('window.fetch=window.originalRouteFetch');
    await click('.canvasTopbar button');
    await path('/app/home');
    passed.push('A failed canvas save blocks navigation, retry saves and permits leaving');

    await visit('/app/project/nonexistent/canvas/nonexistent');
    await path('/app/home');
    await evaluate(`window.originalRouteFetch=window.fetch;window.fetch=(...args)=>String(args[0])==='/api/canvases/${canvasId}'&&!args[1]?.method?Promise.resolve(new Response(JSON.stringify({message:'fixture cannot load canvas'}),{status:503,headers:{'Content-Type':'application/json'}})):window.originalRouteFetch(...args)`);
    await section('项目');
    await click('.projectsPage .mediaEntry');
    await until("document.body.innerText.includes('fixture cannot load canvas')", 'failed canvas load');
    await click('.canvasTopbar button');
    await path('/app/home');
    await evaluate('window.fetch=window.originalRouteFetch');
    await visit('/app/storyboard');
    await path('/app/home');
    await visit('/app/missing');
    await until("document.body.innerText.includes('页面不存在')", 'not found');
    await click('.missingPage a');
    await path('/app/home');
    await visit('/app/home/');
    await path('/app/home');
    passed.push('Missing project/draft and unknown paths offer recovery; trailing slashes normalize');

    await evaluate(`localStorage.setItem('h3-creation-draft-v1',JSON.stringify({version:1,draftId:'route-test',prompt:'5秒森林短片',textMode:'rules',textModelId:'',saveDirectory:${JSON.stringify(saveDirectory)},attachments:[]}))`);
    await visit('/app/storyboard');
    await until("!!document.querySelector('.recognizedPanel')", 'storyboard analysis');
    await fill('input[aria-label="背景音乐方案"]', '保留用户编辑的声音方案');
    await reload();
    await until("!!document.querySelector('.recognizedPanel')", 'storyboard restored');
    assert.equal(await evaluate("document.querySelector('input[aria-label=\"背景音乐方案\"]').value"), '保留用户编辑的声音方案');
    passed.push('Storyboard edits persist across refresh');
    // Keep project loading real; provide deterministic final-media metadata without generating media.
    const other = await (await fetch(runtime.url + '/api/canvas-projects', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({requestId: crypto.randomUUID(), name: '第二个成片项目', directory: saveDirectory})
    })).json();
    assert(other.data?.id);
    await evaluate(`window.originalRouteFetch=window.fetch;window.fetch=async(...args)=>{const response=await window.originalRouteFetch(...args);if(/^\\/api\\/projects(?:$|\\/[^/]+\\/open$)/.test(String(args[0]))&&response.ok){const body=await response.json();const media=p=>({...p,media:{kind:'video',isFinal:true,url:'/uploads/route-player-fixture.mp4',canvasId:p.canvases?.[0]?.id||''}});body.data=Array.isArray(body.data)?body.data.map(media):media(body.data);return new Response(JSON.stringify(body),{status:200,headers:{'Content-Type':'application/json'}});}return response;}`);
    // Same-document history changes preserve the fixture and exercise browser navigation.
    await evaluate(`history.pushState({},'',${JSON.stringify('/app/project/' + projectId + '/player')});window.dispatchEvent(new PopStateEvent('popstate'))`);
    await until("!!document.querySelector('.playerPage')", 'player direct');
    const firstTitle = await evaluate("document.querySelector('.filmInfo h1').textContent");
    await click('.filmStrip button:not(.active)');
    await path('/app/project/' + other.data.id + '/player');
    await until("document.querySelector('.filmInfo h1')?.textContent==='第二个成片项目'", 'second player');
    await evaluate('history.back()');
    await path('/app/project/' + projectId + '/player');
    await until(`document.querySelector('.filmInfo h1')?.textContent===${JSON.stringify(firstTitle)}`, 'player back');
    await evaluate('history.forward()');
    await path('/app/project/' + other.data.id + '/player');
    await until("document.querySelector('.filmInfo h1')?.textContent==='第二个成片项目'", 'player forward');
    passed.push('Player switching and browser history keep the displayed film aligned with its URL');
    const secondCanvas = await (await fetch(runtime.url + `/api/projects/${projectId}/canvases`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({name: '备用画布'})
    })).json();
    assert(secondCanvas.data?.id);
    await evaluate(`history.pushState({},'',${JSON.stringify(canvasPath)});window.dispatchEvent(new PopStateEvent('popstate'))`);
    await path(canvasPath);
    await until("!!document.querySelector('.canvasPage')&&!document.querySelector('.canvasLoading')", 'canvas for deletion');
    await click('.canvasSwitcher');
    await click('.deleteCanvasCommand');
    await until(`!!(${visible('.el-message-box__btns .el-button--primary')})`, 'delete confirmation');
    await click('.el-message-box__btns .el-button--primary');
    await until(`location.pathname!==${JSON.stringify(canvasPath)}&&!document.querySelector('.canvasPage')?.inert`, 'deleted canvas navigation');
    passed.push('Deleting the current canvas permits navigation without saving the removed document');
    assert.deepEqual(errors, []);
    writeFileSync(join(artifacts, 'result.json'), JSON.stringify({passed, errors}, null, 2));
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
