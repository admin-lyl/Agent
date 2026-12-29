// Browser regression with isolated data and deterministic models; no paid requests.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {attachmentFixture} from '../../server/test/fixtures/creationAttachments';
import {fixturePng} from '../../server/test/fixtures/imageCreation';
import {agentNodeId, defaultAgentSettings, type AgentArtifacts, type AgentState} from '@h3-video/shared/agentProject';

const root = resolve(import.meta.dir, '../../..'), directory = mkdtempSync(join(tmpdir(), 'h3-asset-ui-'));
const output = join(root, '.cache/asset-workflow-validation');
mkdirSync(output, {recursive: true});
const fixture = await attachmentFixture(directory, join(root, 'build/web'));
fixture.store.saveDefaults({text: 'vision', image: 'gpt-image', video: 'cloud-video'});
fixture.runtime.database.query('INSERT OR REPLACE INTO settings(key,value) VALUES(?,?)').run('modelSetupV1', '1');

async function api(path: string, body?: unknown, method = body ? 'POST' : 'GET') {
    const response = await fetch(fixture.runtime.url + path, {
        method,
        headers: {'Content-Type': 'application/json'},
        body: body ? JSON.stringify(body) : undefined
    });
    const json = await response.json();
    assert(response.ok, json.message);
    return json.data;
}

async function upload(name: string, variant: number) {
    const response = await fetch(fixture.runtime.url + '/api/creation-attachments?name=' + name, {
        method: 'POST',
        headers: {'Content-Type': 'application/octet-stream'},
        body: fixturePng(variant)
    });
    return (await response.json()).data.id as string;
}

const casualRef = await upload('casual.png', 1), uniformRef = await upload('uniform.png', 2);
const plan: AgentArtifacts = {
    title: '人物换装验证',
    script: '同一人物从便装切换制服',
    characters: '小林',
    setting: '办公室',
    style: '写实',
    output: {width: 160, height: 288, fps: 24},
    assets: [
        {
            id: 'person',
            kind: 'character',
            title: '小林',
            prompt: '固定身份',
            adoptedReferenceId: casualRef,
            referenceIds: [],
            locked: false
        },
        {
            id: 'casual',
            kind: 'look',
            title: '蓝色便装',
            prompt: '蓝色便装',
            clothing: '蓝色外套',
            storyPhase: '出发前',
            parentId: 'person',
            adoptedReferenceId: casualRef,
            referenceIds: [],
            locked: false
        },
        {
            id: 'uniform',
            kind: 'look',
            title: '工作制服',
            prompt: '黑色工作制服',
            clothing: '黑色制服',
            storyPhase: '工作时',
            parentId: 'person',
            adoptedReferenceId: uniformRef,
            referenceIds: [],
            locked: false
        },
    ],
    shots: [{
        id: 'shot',
        title: '进入办公室',
        scene: '办公室',
        script: '人物推门',
        prompt: '人物推门进入办公室',
        duration: 5,
        camera: '平移',
        narration: '',
        subtitle: '',
        assetIds: ['person', 'casual'],
        characterLooks: [{characterId: 'person', lookId: 'casual', viewIds: []}],
        referenceIds: [],
        locked: false
    }]
};
fixture.controls.rewrite = {reply: '换装分镜', goal: 'images', artifacts: plan};
const project = await api('/api/agent-projects', {
    requestId: crypto.randomUUID(),
    name: '资产流程界面验证',
    directory,
    prompt: '制作分镜图',
    attachmentIds: [casualRef, uniformRef],
    settings: {...defaultAgentSettings(), executionMode: 'auto'}
});
const endpoint = '/api/projects/' + project.id + '/agent';

async function settled() {
    for (let i = 0; i < 400; i++) {
        const state = await api(endpoint) as AgentState;
        if (state.run?.status === 'done') return state;
        if (state.run?.status === 'failed') throw Error(state.run.error);
        await Bun.sleep(50);
    }
    throw Error('run timeout');
}

let state = await settled();
const browser = spawn(process.env.EDGE_EXECUTABLE || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--remote-debugging-port=0', '--user-data-dir=' + join(directory, 'browser'), 'about:blank'], {
    windowsHide: true,
    stdio: 'ignore'
});
let socket: WebSocket | undefined, sequence = 0;
const pending = new Map<number, {
    resolve: (value: any) => void;
    reject: (error: Error) => void;
    timer: ReturnType<typeof setTimeout>
}>(), errors: string[] = [];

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
    throw Error(label + ' / ' + await evaluate('document.body.innerText.slice(-3000)'));
}

async function clickText(scope: string, label: string) {
    const element = '[...document.querySelectorAll(' + JSON.stringify(scope) + ')].find(e=>e.getClientRects().length&&e.textContent.trim()===' + JSON.stringify(label) + ')';
    await until('!!(' + element + ')&&!(' + element + ').disabled', label);
    await evaluate('(' + element + ').click()');
}

async function screenshot(name: string) {
    const result = await cdp('Page.captureScreenshot', {format: 'png'});
    writeFileSync(join(output, name + '.png'), Buffer.from(result.data, 'base64'));
}

const node = (kind: string, id: string) => '[data-id="' + agentNodeId(kind, id) + '"]';

async function selectNode(kind: string, id: string) {
    await evaluate('document.querySelector(' + JSON.stringify(node(kind, id) + ' .titleBar') + ').click()');
    await until('!!document.querySelector(".nodeComposer .agentCard")&&getComputedStyle(document.querySelector(".nodeComposer")).display!=="none"', 'selected ' + kind + ' composer');
}

const stateExpression = 'fetch(' + JSON.stringify(endpoint) + ').then(r=>r.json()).then(r=>r.data)';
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
    });
    await cdp('Runtime.enable');
    await cdp('Page.enable');
    await cdp('Emulation.setDeviceMetricsOverride', {width: 1600, height: 1100, deviceScaleFactor: 1, mobile: false});
    await cdp('Page.navigate', {url: fixture.runtime.url + '/?project=' + project.id + '&canvas=' + state.canvasId});
    await until("!!document.querySelector('.creationAssistant')&&!document.querySelector('.canvasLoading')&&!document.querySelector('.appShell')?.inert", 'canvas ready');
    await clickText('.creationAssistant .views button', '分镜');
    await clickText('.assetEntry>button', '1 · 进入办公室5 秒');
    await selectNode('shot', 'shot');
    await evaluate('document.querySelector(".nodeComposer .agentCard details").open=true');
    const select = '.nodeComposer .agentCard select[aria-label="小林的镜头造型"]';
    await until('document.querySelector(' + JSON.stringify(select) + ")?.value==='casual'", 'existing look');
    await evaluate('(()=>{const e=document.querySelector(' + JSON.stringify(select) + ");e.value='uniform';e.dispatchEvent(new Event('change',{bubbles:true}));})()");
    await until(stateExpression + ".then(s=>s.artifacts.shots[0].characterLooks[0].lookId==='uniform')", 'look persisted');
    state = await api(endpoint);
    assert.deepEqual(state.artifacts.shots[0]!.assetIds, ['person', 'uniform']);
    await clickText('.creationAssistant .views button', '资产');
    await clickText('.assetEntry>button', '工作制服造型');
    await selectNode('asset', 'uniform');
    assert(await evaluate("document.querySelector('.assetList').textContent.includes('来源：')"));
    const before = fixture.imageRequests.length;
    await clickText('.nodeComposer .agentCard button', '建立正侧背视图任务');
    await until(stateExpression + ".then(s=>s.artifacts.assets.filter(a=>a.kind==='view').length===3)", 'views created');
    state = await api(endpoint);
    assert.equal(fixture.imageRequests.length, before, 'creating tasks does not generate media');
    const view = state.artifacts.assets.find(asset => asset.kind === 'view' && asset.viewAngle === 'front')!;
    assert.equal(view.parentId, 'uniform');
    await selectNode('asset', view.id);
    await clickText('.nodeComposer .agentCard .cardActions button', '生成');
    await until("[...document.querySelectorAll('.el-dialog')].some(e=>e.getClientRects().length&&e.textContent.includes('生成前确认'))", 'production preview');
    assert.equal(fixture.imageRequests.length, before);
    assert(await evaluate("document.querySelector('.productionPlan').textContent.includes('工作制服')"));
    await screenshot('01-reference-preview');
    await clickText('.productionPlan button', '确认提交生成');
    state = await settled();
    const generated = state.tasks.filter(task => task.kind === 'asset' && task.targetId === view.id).at(-1)!;
    assert.equal(generated.references[0]?.assetId, 'uniform');
    assert.equal(fixture.imageRequests.length, before + 1);
    await clickText('.nodeComposer .agentCard .reviewActions button', '通过');
    await until(stateExpression + '.then(s=>s.artifacts.assets.find(a=>a.id===' + JSON.stringify(view.id) + ").review?.status==='approved')", 'approval saved');
    await evaluate("window.prompt=()=> '侧面结构需要修改'");
    await clickText('.nodeComposer .agentCard .reviewActions button', '需修改');
    await until(stateExpression + '.then(s=>s.artifacts.assets.find(a=>a.id===' + JSON.stringify(view.id) + ").review?.status==='changes_requested')", 'changes saved');
    state = await api(endpoint);
    assert.equal(state.artifacts.assets.find(asset => asset.id === view.id)?.reviewHistory?.length, 2);
    assert(state.staleTargets?.includes('asset:' + view.id));
    await screenshot('02-review-history');
    assert.deepEqual(errors, []);
    writeFileSync(join(output, 'report.json'), JSON.stringify({
        passed: ['atomic character look selection', 'derived front/side/back tasks without spending', 'actual parent input preview', 'confirmed generation uses selected look', 'versioned approval and change history'],
        errors
    }, null, 2));
    console.log(JSON.stringify({passed: 5, output, errors}, null, 2));
} catch (error) {
    await screenshot('failure').catch(() => undefined);
    throw error;
} finally {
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
