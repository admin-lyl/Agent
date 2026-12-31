import {fixtureCanvasCommand} from '../../server/test/fixtures/canvasCommand';
// Exercises the unified assistant with real browser, files and local model fixtures.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {attachmentFixture} from '../../server/test/fixtures/creationAttachments';

const root = resolve(import.meta.dir, '../../..'), directory = mkdtempSync(join(tmpdir(), 'h3-unified-ui-'));
const artifacts = join(root, '.cache/unified-assistant-a/validation');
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

const project = await api('/api/canvas-projects', {
    requestId: crypto.randomUUID(),
    name: '统一创作助手演示',
    directory
}), canvasId = project.firstCanvas.id;
await api('/api/canvases/' + canvasId, {
    toonflowCanvas: true,
    version: 2,
    nodes: [
        {
            id: 'script',
            type: 'storyboardShot',
            position: {x: 0, y: 0},
            data: {
                shotId: 'original-shot',
                label: '回头镜头',
                script: '人物轻轻回头',
                text: '人物轻轻回头',
                targetDuration: 5
            }
        },
        {
            id: 'video',
            type: 'videoGeneration',
            position: {x: 390, y: 0},
            data: {
                shotId: 'original-shot',
                label: '回头视频',
                script: '人物轻轻回头',
                videoPrompt: '白衣人物在黄昏海边回头',
                prompt: '白衣人物在黄昏海边回头',
                targetDuration: 5,
                startState: '背对镜头',
                endState: '望向朋友'
            }
        },
        {
            id: 'note',
            type: 'text',
            position: {x: 0, y: 580},
            data: {label: '创作笔记', text: '保留白衣、黄昏和海边环境。'}
        },
    ],
    edges: [{id: 'original-edge', source: 'script', target: 'video', sourceHandle: 'text', targetHandle: 'prompt'}],
    viewport: {x: 80, y: 80, zoom: .8},
    meta: {name: '创作画布'}
}, 'PUT');
fixture.controls.rewrite = {
    reply: '## 创作建议\n\n可以保持**人物与环境一致**，先确定动作和镜头节奏。',
    goal: 'plan',
    artifacts: null
};
const browser = spawn(process.env.EDGE_EXECUTABLE || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--remote-debugging-port=0', `--user-data-dir=${join(directory, 'browser')}`, 'about:blank'], {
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
    for (let i = 0; i < 180; i++) {
        if (await evaluate(expression)) return;
        await Bun.sleep(100);
    }
    throw Error(label + ' / ' + await evaluate('document.body.innerText.slice(-4000)'));
}

async function reload() {
    await evaluate('window.__assistantSmokeReload=true');
    await cdp('Page.reload');
    await until("!window.__assistantSmokeReload&&!!document.querySelector('.canvasPage')&&!document.querySelector('.canvasLoading')&&!document.querySelector('.appShell')?.inert", 'fresh canvas reload');
}

async function click(selector: string) {
    await until(`!!document.querySelector(${JSON.stringify(selector)})&&!document.querySelector(${JSON.stringify(selector)}).disabled`, selector);
    await evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
}

async function fill(text: string) {
    await evaluate(`(()=>{const e=document.querySelector('.creationAssistant .composer textarea');e.value=${JSON.stringify(text)};e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
}

async function screenshot(name: string) {
    const result = await cdp('Page.captureScreenshot', {format: 'png'});
    writeFileSync(join(artifacts, name + '.png'), Buffer.from(result.data, 'base64'));
}

try {
    const portFile = join(directory, 'browser/DevToolsActivePort');
    for (let i = 0; i < 100 && !existsSync(portFile); i++) await Bun.sleep(100);
    const port = readFileSync(portFile, 'utf8').split('\n')[0],
        targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json() as any[];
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
    await cdp('Emulation.setDeviceMetricsOverride', {width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false});
    await cdp('Page.navigate', {url: fixture.runtime.url + `/?project=${project.id}&canvas=${canvasId}`});
    await until("!!document.querySelector('.creationAssistant .welcome')&&!document.querySelector('.appShell').inert&&!document.querySelector('.canvasLoading')", 'welcome');
    await until("document.querySelector('.creationAssistant .agentSettingsButton')?.textContent.includes('vision')", 'actual configured text model');
    assert.equal(await evaluate("document.querySelectorAll('[aria-label=\"创作助手\"]').length"), 1);
    await screenshot('01-welcome');
    await click('.creationAssistant .suggestion');
    assert(await evaluate("document.querySelector('.creationAssistant .composer textarea').value.includes('先给我方案')"));
    assert.equal(fixture.textRequests.length, 0);
    await evaluate("document.querySelector('.creationAssistant .composer textarea').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',isComposing:true,bubbles:true}))");
    await Bun.sleep(150);
    assert.equal(fixture.textRequests.length, 0);
    await fill('请先讨论镜头，不改动画布');
    await click('[aria-label="发送创作消息"]');
    await until("!!document.querySelector('.creationAssistant .assistant h4')&&!document.querySelector('.creationAssistant .working')", 'discussion rendered');
    assert.equal((await api('/api/canvases/' + canvasId)).nodes.length, 3);
    passed.push('Unified welcome, real model name, draft-only suggestions, IME Enter, discussion without canvas writes');

    await fill('尚未发送的创作草稿');
    await Bun.sleep(300);
    await reload();
    await until("document.querySelector('.creationAssistant .composer textarea')?.value==='尚未发送的创作草稿'&&!document.querySelector('.appShell').inert", 'draft restore');
    await until("document.querySelectorAll('.creationAssistant .message.user').length===1", 'conversation restored');
    await click('[aria-label="调整助手宽度"]');
    await evaluate("document.querySelector('[aria-label=\"调整助手宽度\"]').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowLeft',shiftKey:true,bubbles:true}))");
    await Bun.sleep(200);
    const width = await evaluate("Math.round(document.querySelector('.creationAssistant').getBoundingClientRect().width)");
    assert(width >= 450);
    await click('[aria-label="收起创作助手"]');
    await Bun.sleep(250);
    await reload();
    await until("!!document.querySelector('.canvasPage')&&!document.querySelector('.canvasLoading')&&!document.querySelector('.appShell').inert", 'closed restore');
    await Bun.sleep(350);
    assert.equal(await evaluate("!!document.querySelector('.creationAssistant')"), false);
    await evaluate("[...document.querySelectorAll('button')].find(button=>/Toonflow|创作助手|打开助手|Agent/.test((button.getAttribute('aria-label')||'')+' '+(button.title||''))&&button.getClientRects().length)?.click()");
    await until("!!document.querySelector('.creationAssistant .composer textarea')", 'reopen assistant');
    assert.equal(await evaluate("Math.round(document.querySelector('.creationAssistant').getBoundingClientRect().width)"), width);
    passed.push('Conversation and draft survive reload; width and collapsed state persist');

    fixture.controls.agentTurn = (body, input) => {
        const round = body.messages.filter((message: any) => message.role === 'assistant').length;
        if (round !== 2) return null;
        return {
            choices: [{
                finish_reason: 'tool_calls',
                message: {
                    role: 'assistant',
                    content: null,
                    tool_calls: [{
                        id: 'edit-shot',
                        type: 'function',
                        function: {
                            name: 'canvas_propose',
                            arguments: JSON.stringify({
                                operationId: 'edit',
                                revision: input.revision,
                                summary: '让镜头更克制',
                                patches: [{
                                    nodeId: 'video',
                                    changes: {
                                        script: '人物听见呼唤后缓慢回头',
                                        prompt: '同一白衣人物在黄昏海边缓慢回头，保持环境与起始状态'
                                    }
                                }]
                            })
                        }
                    }]
                }
            }]
        };
    };
    await fill('让回头动作更克制，先给出修改对比');
    await click('[aria-label="发送创作消息"]');
    await until("!!document.querySelector('.proposalCard')&&!document.querySelector('.creationAssistant .working')", 'proposal preview');
    let graph = await api('/api/canvases/' + canvasId);
    assert.equal(graph.nodes.find((node: any) => node.id === 'video').data.script, '人物轻轻回头');
    await screenshot('02-proposal');
    await click('.proposalCard .primary');
    await until("document.querySelector('.proposalCard header span')?.textContent==='已应用'", 'proposal applied');
    graph = await api('/api/canvases/' + canvasId);
    assert.equal(graph.nodes.length, 3);
    assert.equal(graph.nodes.find((node: any) => node.id === 'video').data.script, '人物听见呼唤后缓慢回头');
    assert.equal(graph.nodes.find((node: any) => node.id === 'note').data.text, '保留白衣、黄昏和海边环境。');
    assert.equal(fixture.imageRequests.length, 0);
    assert.equal(fixture.videoRequests.length, 0);
    passed.push('Reviewed proposal applies to original shot and paired script; manual notes and original nodes remain');

    fixture.controls.agentTurn = null;
    fixture.controls.rewrite = {reply: '已记录补充要求', goal: 'plan', artifacts: null};
    await evaluate("(()=>{const original=window.fetch;window.fetch=async(...args)=>{const response=await original(...args);if(String(args[0]).endsWith('/agent/messages')){window.fetch=original;await response.clone().json();throw new TypeError('测试：响应丢失');}return response;};})()");
    await fill('这条消息只应发送一次');
    await click('[aria-label="发送创作消息"]');
    await until("document.querySelectorAll('.creationAssistant .message.user').length===3&&!document.querySelector('.creationAssistant .working')", 'accepted lost response');
    await reload();
    await until("document.querySelector('.creationAssistant .composer textarea')?.value==='这条消息只应发送一次'&&!document.querySelector('.appShell').inert", 'lost response draft restored');
    const requestCount = fixture.textRequests.length;
    await click('[aria-label="发送创作消息"]');
    await until("document.querySelector('.creationAssistant .composer textarea')?.value===''", 'request replay confirmed');
    assert.equal(fixture.textRequests.length, requestCount);
    assert.equal((await api(`/api/projects/${project.id}/agent`)).messages.filter((message: any) => message.role === 'user').length, 3);
    passed.push('Lost message response and reload retry reuse one accepted request');

    graph = await api('/api/canvases/' + canvasId);
    graph.nodes.push({
        id: 'manual-merge',
        type: 'videoMerge',
        position: {x: 790, y: 0},
        data: {
            label: '成片输出',
            projectId: project.id,
            canvasId,
            totalShots: 1,
            shotOrder: ['original-shot'],
            status: 'idle'
        }
    });
    await api('/api/canvases/' + canvasId, graph, 'PUT');
    await reload();
    await until("!!document.querySelector('.creationAssistant .composer textarea')&&!document.querySelector('.canvasLoading')&&!document.querySelector('.appShell').inert", 'mixed canvas ready');
    fixture.controls.rewrite = {
        reply: '新增一个独立特写',
        goal: 'plan',
        artifacts: {
            title: '新增特写',
            script: '新增独立镜头，保留已有手工镜头',
            characters: '白衣人物',
            setting: '海边',
            style: '写实',
            assets: [],
            shots: [{
                id: 'new-shot',
                title: '手部特写',
                script: '手掌轻轻张开',
                prompt: '黄昏海边，手掌轻轻张开',
                duration: 5,
                camera: '固定近景',
                narration: '',
                subtitle: '',
                assetIds: [],
                referenceIds: [],
                locked: false
            }],
            output: {width: 1280, height: 720, fps: 24}
        }
    };
    await fill('新增一个手部特写，保留当前镜头');
    await click('[aria-label="发送创作消息"]');
    await until("document.querySelectorAll('.proposalCard').length===2&&!document.querySelector('.creationAssistant .working')", 'additional managed proposal');
    await click('.proposalCard .primary');
    await until("[...document.querySelectorAll('.proposalCard header span')].every(span=>span.textContent==='已应用')", 'additional proposal applied');
    await reload();
    await until("document.querySelectorAll('.proposalCard').length===2&&!document.querySelector('.canvasLoading')&&!document.querySelector('.appShell').inert", 'mixed canvas saved and restored');
    graph = await api('/api/canvases/' + canvasId);
    assert.deepEqual(graph.nodes.find((node: any) => node.id === 'manual-merge').data.shotOrder, ['original-shot']);
    assert.deepEqual(graph.nodes.find((node: any) => node.data.agentKind === 'film').data.shotOrder, ['new-shot']);
    assert.equal(graph.nodes.find((node: any) => node.id === 'note').data.text, '保留白衣、黄昏和海边环境。');
    passed.push('Saving and reopening a mixed canvas preserves separate manual and assistant timelines');
    const managedShot = graph.nodes.find((node: any) => node.data.agentKind === 'shot');
    await evaluate(`document.querySelector('[data-id="${managedShot.id}"]').dispatchEvent(new MouseEvent('click',{bubbles:true}))`);
    await until("!!document.querySelector('.creationAssistant [aria-label=\"镜头迭代\"]')", 'selected managed shot iteration actions');
    assert((await evaluate("document.querySelector('.iterationActions').textContent")).includes('重做分镜图'));
    passed.push('Selecting a managed shot reveals image and video local regeneration controls');
    const current = await api(`/api/projects/${project.id}/agent`);
    const secondShot = {...current.artifacts.shots[0], id: 'batch-second', title: '批量第二镜头', locked: true};
    await api(`/api/projects/${project.id}/agent`, {
        revision: current.revision,
        canvasId,
        artifacts: {...current.artifacts, shots: [...current.artifacts.shots, secondShot]}
    }, 'PUT');
    await reload();
    const batchGraph = await api('/api/canvases/' + canvasId);
    const shotNodes = batchGraph.nodes.filter((node: any) => node.data.agentKind === 'shot');
    assert.equal(shotNodes.length, 2);
    await until("!!document.querySelector('.creationAssistant [aria-label=\"批量镜头操作\"]')", 'batch selection actions');
    await evaluate("document.querySelectorAll('.batchShotPicker input')[0].click();document.querySelectorAll('.batchShotPicker input')[1].click()");
    await until("document.querySelectorAll('.batchShotPicker input:checked').length===2", 'two batch targets selected');
    await click('.batchActions button');
    await until("document.querySelectorAll('.batchPreview li').length===2", 'batch target preview');
    assert((await evaluate("document.querySelector('.batchPreview').textContent")).includes('已锁定'));
    passed.push('Multi-shot batch preview lists both targets and locked items before execution');

    await screenshot('03-conversation');
    await cdp('Emulation.setDeviceMetricsOverride', {width: 640, height: 820, deviceScaleFactor: 1, mobile: false});
    await Bun.sleep(300);
    const bounds = await evaluate("(()=>{const panel=document.querySelector('.creationAssistant').getBoundingClientRect(),send=document.querySelector('[aria-label=\"发送创作消息\"]').getBoundingClientRect();return {left:panel.left,right:panel.right,bottom:send.bottom,viewport:innerHeight};})()");
    assert(bounds.left >= 0 && bounds.right <= 640);
    assert(bounds.bottom <= bounds.viewport);
    await screenshot('04-narrow');
    assert.deepEqual(errors, []);
    passed.push('Narrow layout keeps input and controls visible, with no browser exceptions');
    writeFileSync(join(artifacts, 'report.json'), JSON.stringify({
        passed,
        screenshots: ['01-welcome.png', '02-proposal.png', '03-conversation.png', '04-narrow.png'],
        model: 'local deterministic fixture',
        paidRequests: 0
    }, null, 2));
    console.log(JSON.stringify({passed, artifacts}, null, 2));
} catch (error) {
    if (socket?.readyState === WebSocket.OPEN) {
        await screenshot('failure').catch(() => {
        });
        console.error({
            passed,
            visible: await evaluate('document.body.innerText.slice(-4000)').catch(() => ''),
            error: String(error)
        });
    }
    throw error;
} finally {
    for (const request of pending.values()) clearTimeout(request.timer);
    socket?.close();
    browser.kill();
    await api(`/api/projects/${project.id}/agent/stop`, {}).catch(() => {
    });
    await fixture.close();
    if (dirname(directory) !== resolve(tmpdir())) throw Error('Invalid temporary directory');
    try {
        rmSync(directory, {recursive: true, force: true, maxRetries: 5, retryDelay: 100});
    } catch {/* Browser profile may still be closing. */
    }
}
