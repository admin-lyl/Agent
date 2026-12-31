import {fixtureCanvasCommand} from '../../server/test/fixtures/canvasCommand';
// Real browser regression for assistant positioning; local fixtures only.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {attachmentFixture} from '../../server/test/fixtures/creationAttachments';

const root = resolve(import.meta.dir, '../../..'), directory = mkdtempSync(join(tmpdir(), 'h3-assistant-scroll-'));
const artifacts = join(root, '.cache/assistant-scroll/validation');
mkdirSync(artifacts, {recursive: true});
const fixture = await attachmentFixture(directory, join(root, 'build/web'));
fixture.runtime.database.query('INSERT OR REPLACE INTO settings(key,value) VALUES(?,?)').run('modelSetupV1', '1');

async function api(path: string, body?: unknown, method = body ? 'POST' : 'GET') {body=await fixtureCanvasCommand(fixture.runtime.url,path,body,method);
    const response = await fetch(fixture.runtime.url + path, {
        method,
        headers: {'Content-Type': 'application/json'},
        body: body ? JSON.stringify(body) : undefined
    });
    const result = await response.json();
    assert(response.ok, result.message);
    return result.data;
}

const project = await api('/api/canvas-projects', {requestId: crypto.randomUUID(), name: '助手滚动回归', directory}),
    canvasId = project.firstCanvas.id;
await api('/api/canvases/' + canvasId, {
    toonflowCanvas: true,
    version: 2,
    nodes: [],
    edges: [],
    viewport: {x: 0, y: 0, zoom: 1},
    meta: {name: '滚动测试画布'}
}, 'PUT');
await api('/api/projects/' + project.id + '/agent/initialize', {canvasId});
const secondId = crypto.randomUUID();

function messages(conversationId: string, prefix: string, count = 28) {
    return Array.from({length: count}, (_, index) => ({
        id: prefix + '-' + index,
        role: index % 2 ? 'assistant' : 'user',
        text: prefix + ' 第 ' + (index + 1) + ' 条：' + '保持人物、场景和镜头的连续性。'.repeat(14),
        createdAt: Date.now() + index,
        conversationId,
        canvasId
    }));
}

const row = fixture.runtime.database.query('SELECT data FROM agent_projects WHERE projectId=?').get(project.id) as {
    data: string
};
const state = JSON.parse(row.data);
state.conversations = [{id: 'default', title: '长对话 A', createdAt: Date.now(), updatedAt: Date.now()}, {
    id: secondId,
    title: '长对话 B',
    createdAt: Date.now(),
    updatedAt: Date.now()
}];
state.messages = [...messages('default', 'A'), ...messages(secondId, 'B')];
fixture.runtime.database.query('UPDATE agent_projects SET data=? WHERE projectId=?').run(JSON.stringify(state), project.id);
const browser = spawn(process.env.EDGE_EXECUTABLE || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--remote-debugging-port=0', '--user-data-dir=' + join(directory, 'browser'), 'about:blank'], {
    windowsHide: true,
    stdio: 'ignore'
});
let socket: WebSocket | undefined, sequence = 0;
const pending = new Map<number, {
    resolve: (value: any) => void;
    reject: (error: Error) => void;
    timer: ReturnType<typeof setTimeout>
}>(), errors: string[] = [], passed: string[] = [];

function cdp(method: string, params: any = {}): Promise<any> {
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
    const result = await cdp('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true});
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result?.value;
}

async function until(expression: string, label: string) {
    for (let i = 0; i < 220; i++) {
        if (await evaluate(expression)) return;
        await Bun.sleep(100);
    }
    throw Error(label + ' / ' + await evaluate('document.body.innerText.slice(-3000)'));
}

async function click(selector: string) {
    await until('!!document.querySelector(' + JSON.stringify(selector) + ')&&!document.querySelector(' + JSON.stringify(selector) + ').disabled', selector);
    await evaluate('document.querySelector(' + JSON.stringify(selector) + ').click()');
}

const atBottom = "(()=>{const e=document.querySelector('.creationAssistant .messages');return !!e&&e.scrollHeight-e.scrollTop-e.clientHeight<40})()";

async function scrollUp() {
    await evaluate("(()=>{const e=document.querySelector('.creationAssistant .messages');e.dispatchEvent(new WheelEvent('wheel',{deltaY:-500,bubbles:true}));e.scrollTop=0;e.dispatchEvent(new Event('scroll'));})()");
    await Bun.sleep(80);
}

try {
    const portFile = join(directory, 'browser/DevToolsActivePort');
    for (let i = 0; i < 120 && !existsSync(portFile); i++) await Bun.sleep(100);
    const port = readFileSync(portFile, 'utf8').split('\n')[0],
        targets = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json() as any[];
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
    await cdp('Runtime.enable');
    await cdp('Page.enable');
    await cdp('Emulation.setDeviceMetricsOverride', {width: 1440, height: 900, deviceScaleFactor: 1, mobile: false});
    await cdp('Page.navigate', {url: fixture.runtime.url + '/?project=' + project.id + '&canvas=' + canvasId});
    await until("!!document.querySelector('.creationAssistant .messages .message')&&!document.querySelector('.canvasLoading')&&!document.querySelector('.appShell')?.inert", 'long conversation loaded');
    await until("document.querySelector('.creationAssistant .messages').scrollHeight>document.querySelector('.creationAssistant .messages').clientHeight+100", 'long conversation overflows');
    await until(atBottom, 'initial latest position');
    passed.push('Initial history restoration opens at the latest message');
    await scrollUp();
    assert.equal(await evaluate("document.querySelector('.creationAssistant .messages').scrollTop"), 0);
    const raw = fixture.runtime.database.query('SELECT data FROM agent_projects WHERE projectId=?').get(project.id) as {
        data: string
    }, changed = JSON.parse(raw.data);
    changed.messages = changed.messages.filter((message: any) => message.id !== 'A-0');
    changed.messages.push({
        id: 'A-new',
        role: 'assistant',
        text: '后台到达的新结果。'.repeat(16),
        createdAt: Date.now(),
        conversationId: 'default',
        canvasId
    });
    fixture.runtime.database.query('UPDATE agent_projects SET data=? WHERE projectId=?').run(JSON.stringify(changed), project.id);
    await until('!!document.querySelector(".creationAssistant [aria-label=\\"有新内容，回到最新\\"]")', 'new content notice while reading older messages');
    assert.equal(await evaluate("document.querySelectorAll('.creationAssistant .messages .message').length"), 28);
    assert.equal(await evaluate("document.querySelector('.creationAssistant .messages').scrollTop"), 0);
    passed.push('New content preserves deliberate upward reading position');
    await click('.latestNotice');
    await until(atBottom, 'return to latest');
    await scrollUp();
    await evaluate("[...document.querySelectorAll('.creationAssistant .views button')].find(b=>b.textContent==='资产').click()");
    await until("!!document.querySelector('.creationAssistant .assetList')", 'assets tab');
    await evaluate("[...document.querySelectorAll('.creationAssistant .views button')].find(b=>b.textContent==='对话').click()");
    await until("!!document.querySelector('.creationAssistant .messages .message')", 'conversation tab restored');
    await Bun.sleep(100);
    assert.equal(await evaluate("document.querySelector('.creationAssistant .messages').scrollTop"), 0);
    passed.push('Changing tabs preserves this session reading position');
    await evaluate("(()=>{const e=document.querySelector('.creationAssistant .messages');e.scrollTop=e.scrollHeight;e.dispatchEvent(new Event('scroll'));})()");
    await until(atBottom, 'resume latest follow');
    await evaluate("(()=>{const host=document.querySelector('.creationAssistant .messageContent'),image=document.createElement('img');image.alt='delayed media layout';image.style.cssText='display:block;width:20px;height:20px';host.append(image);requestAnimationFrame(()=>requestAnimationFrame(()=>{image.style.height='480px';image.dispatchEvent(new Event('load'));}));})()");
    await Bun.sleep(200);
    assert(await evaluate(atBottom));
    passed.push('Delayed media height changes keep the latest result visible');
    await click('.conversationSelect');
    await click('.conversationMenu [role=option]:nth-child(2)');
    await until("document.querySelector('.creationAssistant .messages .message:last-of-type')?.textContent.includes('B 第 28 条')", 'conversation switch');
    await until(atBottom, 'other conversation latest');
    assert.equal(await evaluate("document.querySelectorAll('.creationAssistant .messages .message').length"), 28);
    passed.push('Equal-count conversation switch resets to its own latest content');
    await evaluate('window.__scrollReload=true');
    await cdp('Page.reload');
    await until("!window.__scrollReload&&document.querySelector('.creationAssistant .messages .message:last-of-type')?.textContent.includes('B 第 28 条')&&!document.querySelector('.appShell')?.inert", 'reenter selected conversation');
    await until(atBottom, 'reentry latest position');
    passed.push('Canvas reentry opens the selected conversation at the latest message');
    assert.deepEqual(errors, []);
    writeFileSync(join(artifacts, 'report.json'), JSON.stringify({passed, errors, paidRequests: 0}, null, 2));
    console.log(JSON.stringify({passed, artifacts}, null, 2));
} catch (error) {
    if (socket?.readyState === WebSocket.OPEN) console.error({
        passed,
        visible: await evaluate('document.body.innerText.slice(-3000)').catch(() => ''),
        error: String(error)
    });
    throw error;
} finally {
    for (const request of pending.values()) clearTimeout(request.timer);
    socket?.close();
    browser.kill();
    await api('/api/projects/' + project.id + '/agent/stop', {}).catch(() => {
    });
    await fixture.close();
    if (dirname(directory) !== resolve(tmpdir())) throw Error('Invalid temporary directory');
    try {
        rmSync(directory, {recursive: true, force: true, maxRetries: 5, retryDelay: 100});
    } catch {/* Browser profile may still be closing. */
    }
}
