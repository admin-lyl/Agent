// Build first. Uses an isolated server and mock provider; no real generation.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {generationTasksFixture} from '../../server/test/fixtures/generationTasks';

const root = resolve(import.meta.dir, '../../..'), directory = mkdtempSync(join(tmpdir(), 'h3-task-control-ui-'));
const artifacts = join(root, '.cache/generation-task-controls-validation');
mkdirSync(artifacts, {recursive: true});
const f = await generationTasksFixture(directory, join(root, 'build/web'));
f.controls.allowRework = true;
const canvasFile = join(f.project.directory, 'canvases/fixture-canvas.json');
const canvas = JSON.parse(readFileSync(canvasFile, 'utf8'));
canvas.nodes[0].data.prompt = '后续编辑不用于继续生成';
writeFileSync(canvasFile, JSON.stringify(canvas));
const profile = join(directory, 'browser');
const browser = spawn(process.env.EDGE_EXECUTABLE || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], {
    windowsHide: true,
    stdio: 'ignore'
});
let socket: WebSocket | undefined, sequence = 0;
const errors: string[] = [], passed: string[] = [];
const pending = new Map<number, {
    resolve: (value: any) => void;
    reject: (error: Error) => void;
    timer: ReturnType<typeof setTimeout>
}>();

function send(method: string, params: Record<string, unknown> = {}): Promise<any> {
    return new Promise((resolve, reject) => {
        const id = ++sequence;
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
    for (let i = 0; i < 250; i++) {
        if (await evaluate(expression)) return;
        await Bun.sleep(100);
    }
    throw Error(label + ': ' + await evaluate('document.body.innerText.slice(-6000)'));
}

async function click(selector: string) {
    await until(`!!(${visible(selector)}) && !(${visible(selector)}).disabled`, selector);
    await evaluate(`(${visible(selector)}).click()`);
}

async function screenshot(name: string) {
    const result = await send('Page.captureScreenshot', {format: 'png'});
    writeFileSync(join(artifacts, name + '.png'), Buffer.from(result.data, 'base64'));
}

async function confirm(yes = true) {
    await click(`.el-message-box__btns button:${yes ? 'last' : 'first'}-child`);
    await until(`!(${visible('.el-message-box')})`, 'confirmation closes');
}

async function closeDrawer() {
    await click('.generationDrawer .el-drawer__close-btn');
    await until(`!(${visible('.generationDrawer')})`, 'drawer closes');
}

async function reload() {
    await evaluate('window.__oldControlPage=true');
    await send('Page.reload');
    await until("!window.__oldControlPage && !!document.querySelector('.appShell') && !document.querySelector('.appShell').inert && !!document.querySelector('.generationTaskButton')", 'reloaded');
}

const card = (id: string) => `.generationCard[data-task-id="${id}"]`;

function extraJob(requestId: string) {
    return f.store.createJob({
        clientRequestId: requestId,
        providerId: 'fixture-h3',
        modelId: 'fixture-model',
        nodeId: 'fixture-node',
        data: {
            projectId: f.project.id,
            canvasId: 'fixture-canvas',
            nodeId: 'fixture-node',
            taskType: 'video',
            inputSnapshot: f.job.inputSnapshot,
            routeSnapshot: f.job.routeSnapshot,
            remoteJobId: 'fixture-video'
        }
    });
}

try {
    const portFile = join(profile, 'DevToolsActivePort');
    for (let i = 0; i < 100 && !existsSync(portFile); i++) await Bun.sleep(100);
    assert(existsSync(portFile), 'Edge did not start');
    const port = readFileSync(portFile, 'utf8').split(/\r?\n/)[0],
        targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    socket = new WebSocket(targets.find((target: any) => target.type === 'page').webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
        socket!.addEventListener('open', resolve, {once: true});
        socket!.addEventListener('error', reject, {once: true});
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
    await send('Network.enable');
    await send('Emulation.setDeviceMetricsOverride', {width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false});
    await send('Page.navigate', {url: f.runtime.url});
    await until("!document.querySelector('.appShell')?.inert && !!document.querySelector('.generationTaskButton')", 'home');
    await click('.generationTaskButton');
    await until("!!document.querySelector('.stopVideoTask') && !document.querySelector('.closeGenerationTask').disabled", 'video controls');
    await screenshot('controls-running-desktop');
    await click('.closeGenerationTask');
    await until(`!!(${visible('.el-message-box')})`, 'close warning');
    assert((await evaluate("document.querySelector('.el-message-box').innerText")).includes('停止并关闭'));
    await confirm(false);
    assert.equal(f.controls.cancellations.length, 0);
    await send('Emulation.setDeviceMetricsOverride', {width: 390, height: 844, deviceScaleFactor: 1, mobile: false});
    assert(await evaluate("document.querySelector('.generationDrawer').scrollWidth<=document.querySelector('.generationDrawer').clientWidth"));
    await screenshot('controls-running-mobile');
    await send('Emulation.setDeviceMetricsOverride', {width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false});
    f.controls.cancelDelay = 300;
    await evaluate("document.querySelector('.stopVideoTask').click();document.querySelector('.stopVideoTask').click()");
    await confirm();
    await until("!!document.querySelector('.continueVideoTask') && !document.querySelector('.continueVideoTask').disabled", 'stopped and resumable');
    assert.equal(f.controls.cancellations.length, 1);
    assert.equal(await evaluate("document.querySelector('.taskTabs button:first-child').getAttribute('aria-pressed')"), 'true');
    assert.equal(await evaluate("document.querySelector('.taskSummary > div:first-child strong').textContent"), '0');
    await screenshot('controls-stopped');
    passed.push('Individual video cards have Stop and X; cancelling X leaves generation untouched; stopping stays in Current with Continue and zero running count, and fits mobile');
    await closeDrawer();
    await reload();
    await click('.generationTaskButton');
    await until("!!document.querySelector('.continueVideoTask')", 'stopped state survives reload');
    await click('.continueVideoTask');
    await until(`!!(${visible('.el-message-box')})`, 'continue warning');
    assert((await evaluate("document.querySelector('.el-message-box').innerText")).includes('重新生成整个镜头'));
    await confirm();
    await until("!!document.querySelector('.stopVideoTask') && !document.querySelector('.stopVideoTask').disabled", 'continued task');
    for (let i = 0; i < 150 && f.controls.submissions < 1; i++) await Bun.sleep(30);
    assert.equal(f.controls.submissions, 1);
    assert(f.controls.reworkBodies[0].prompt['9'].inputs.prompt.includes(f.job.inputSnapshot.prompt));
    assert(!f.controls.reworkBodies[0].prompt['9'].inputs.prompt.includes('后续编辑'));
    const storedControl = JSON.parse((f.runtime.database.query('SELECT data FROM generation_task_controls WHERE id=?').get(f.job.id) as {
        data: string
    }).data), next = storedControl.nextJobId;
    assert(await evaluate(`!!document.querySelector(${JSON.stringify(card(next))})`));
    assert(!(await evaluate("document.querySelector('.samplingLabel')?.textContent || ''")).includes('18/20'));
    passed.push('Stopped tasks survive reload; Continue explains restart, submits original inputs once, and resets sampling progress');
    await click(`${card(next)} .taskActions button:first-child`);
    await until("!!document.querySelector('.canvasPage .vue-flow__node-videoGeneration .mediaCardEmpty') && document.querySelector('.canvasPage .vue-flow__node-videoGeneration .mediaCardEmpty')?.textContent.includes('正在生成视频')", 'canvas follows continued job');
    await click('.canvasPage .vue-flow__node-videoGeneration');
    await until("!!document.querySelector('.nodeComposer .sendButton')?.disabled", 'continued job disables composer send');
    await click('.nodeComposer .composerMore summary');
    f.controls.reworkState = 'done';
    await until("!!document.querySelector('.nodeComposer .resultArea video') && !document.querySelector('.nodeComposer .sendButton')?.disabled", 'continued video appears');
    const output = f.store.findJob(next)!.assets[0].url;
    assert.equal(await evaluate("document.querySelector('.nodeComposer .resultArea video').getAttribute('src')"), output);
    await click('.generationTaskButton');
    await click('.taskTabs button:nth-child(2)');
    await click(`${card(next)} .closeGenerationTask`);
    await until(`!document.querySelector(${JSON.stringify(card(next))})`, 'completed card closed');
    assert.equal(f.store.findJob(next)?.assets[0].url, output);
    await closeDrawer();
    await reload();
    await click('.generationTaskButton');
    await click('.taskTabs button:nth-child(2)');
    assert(!await evaluate(`!!document.querySelector(${JSON.stringify(card(next))})`));
    await until("!!document.querySelector('.canvasPage .vue-flow__node-videoGeneration .videoResultPreview video')", 'saved video after reload');
    assert.equal(await evaluate("document.querySelector('.canvasPage .vue-flow__node-videoGeneration .videoResultPreview video').getAttribute('src')"), output);
    passed.push('The live canvas follows continuation and receives its result; closing the completed card survives reload and keeps the video');
    const failing = extraJob('unconfirmed-cancel-test');
    f.store.updateJob(failing.id, 'running');
    f.controls.cancelConfirmed = false;
    await click('.taskTabs button:first-child');
    await until(`!!document.querySelector(${JSON.stringify(card(failing.id))})`, 'new task visible');
    await click(`${card(failing.id)} .closeGenerationTask`);
    await confirm();
    await until(`!!document.querySelector(${JSON.stringify(card(failing.id) + ' .detachTask')})`, 'unconfirmed cancel retained');
    assert.equal(f.store.findJob(failing.id)?.status, 'running');
    await screenshot('controls-unconfirmed');
    await click(`${card(failing.id)} .detachTask`);
    await confirm();
    await until(`!document.querySelector(${JSON.stringify(card(failing.id))})`, 'explicit detached close');
    assert.equal(f.store.findJob(failing.id)?.status, 'detached');
    assert.equal(f.controls.submissions, 1);
    passed.push('An unconfirmed cancellation keeps its card and never enables Continue; explicit Stop tracking and close dismisses it without resubmission');
    f.controls.submitDelay = 10_000;
    const submission = fetch(f.runtime.url + '/api/model/jobs', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({...f.job.inputSnapshot, clientRequestId: 'submitting-control-test'})
    });
    let submitting: { id: string } | null = null;
    for (let i = 0; i < 100 && !submitting; i++) {
        submitting = f.runtime.database.query('SELECT id FROM model_jobs WHERE clientRequestId=?').get('submitting-control-test') as {
            id: string
        } | null;
        if (!submitting) await Bun.sleep(20);
    }
    assert(submitting, 'real delayed provider submission is persisted');
    await until(`!!document.querySelector(${JSON.stringify(card(submitting.id))})`, 'submitting card');
    assert(await evaluate(`document.querySelector(${JSON.stringify(card(submitting.id) + ' .closeGenerationTask')}).disabled`));
    assert(!await evaluate(`!!document.querySelector(${JSON.stringify(card(submitting.id) + ' .continueVideoTask')})`));
    assert.equal((await submission).status, 202);
    assert.deepEqual(errors, []);
    passed.push('An in-flight submission cannot be closed or continued prematurely');

    // Legacy screenshot reproduction: two tasks survive removal of their project.
    f.store.updateJob(submitting.id, 'cancelled');
    const pendingOutput = extraJob('orphan-output-ui'), checking = extraJob('orphan-checking-ui');
    f.runtime.database.query('DELETE FROM canvases WHERE projectId=?').run(f.project.id);
    f.runtime.database.query('DELETE FROM projects WHERE id=?').run(f.project.id);
    f.store.updateJob(pendingOutput.id, 'output_pending', {
        remoteFiles: [{filename: 'fixture.mp4', type: 'output'}],
        error: '任务所属项目不存在',
        errorCode: 'PROJECT_NOT_FOUND',
        createdAt: Date.now() - 68 * 3600_000
    });
    f.store.updateJob(checking.id, 'checking', {error: '暂时无法确认', createdAt: Date.now() - 137 * 3600_000});
    f.runtime.database.query('INSERT OR REPLACE INTO generation_task_controls(id,data) VALUES(?,?)').run(pendingOutput.id, JSON.stringify({error: '项目不存在'}));
    await send('Page.navigate', {url: f.runtime.url});
    await until("!!document.querySelector('.homeLayout') && !!document.querySelector('.generationTaskButton')", 'home after removal');
    await click('.generationTaskButton');
    await until(`document.querySelectorAll('.statusPill.blocked').length===2`, 'both missing-project tasks are blocked');
    assert.deepEqual(await evaluate("[...document.querySelectorAll('.taskSummary > div strong')].map(e=>e.textContent)"), ['0', '0', '0']);
    assert.equal(await evaluate(`document.querySelector(${JSON.stringify(card(pendingOutput.id))}).querySelectorAll('.taskNotice').length`), 1);
    const text = await evaluate(`document.querySelector(${JSON.stringify(card(pendingOutput.id))}).innerText`);
    assert(!text.includes('已用时') && !text.includes('打开画布') && !text.includes('正在重新查询'));
    assert(text.includes('自动查询与结果保存已暂停') && text.includes('停止跟踪并关闭'));
    assert(!await evaluate("!!document.querySelector('.continueVideoTask') || !!document.querySelector('.retryVideoTask') || !!document.querySelector('.samplingTrack')"));
    await screenshot('controls-project-removed-desktop');
    await send('Emulation.setDeviceMetricsOverride', {width: 390, height: 844, deviceScaleFactor: 1, mobile: false});
    assert(await evaluate("document.querySelector('.generationDrawer').scrollWidth<=document.querySelector('.generationDrawer').clientWidth"));
    await screenshot('controls-project-removed-mobile');
    await send('Emulation.setDeviceMetricsOverride', {width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false});
    const cancellations = f.controls.cancellations.length;
    await click(`${card(pendingOutput.id)} .closeGenerationTask`);
    await until(`!!(${visible('.el-message-box')})`, 'orphan close confirmation');
    assert((await evaluate("document.querySelector('.el-message-box').innerText")).includes('远端仍可能继续生成或计费'));
    await confirm(false);
    assert.equal(f.store.findJob(pendingOutput.id)?.status, 'output_pending');
    await click(`${card(pendingOutput.id)} .closeGenerationTask`);
    await confirm();
    await until(`!document.querySelector(${JSON.stringify(card(pendingOutput.id))})`, 'orphan output closed');
    await click(`${card(checking.id)} .detachTask`);
    await confirm();
    await until(`!document.querySelector(${JSON.stringify(card(checking.id))})`, 'orphan checking closed');
    assert.equal(f.controls.cancellations.length, cancellations);
    assert.equal(f.store.findJob(pendingOutput.id)?.status, 'detached');
    assert.equal(f.store.findJob(checking.id)?.status, 'detached');
    await closeDrawer();
    await reload();
    await click('.generationTaskButton');
    await click('.taskTabs button:nth-child(2)');
    assert(!await evaluate(`!!document.querySelector(${JSON.stringify(card(pendingOutput.id))}) || !!document.querySelector(${JSON.stringify(card(checking.id))})`));
    assert(existsSync(canvasFile));
    assert.deepEqual(errors, []);
    passed.push('Removed-project tasks show a single actionable explanation, zero execution counters, no elapsed animation or broken navigation on desktop/mobile; X and explicit detach close them after confirmation and remain closed after reload');
    writeFileSync(join(artifacts, 'report.json'), JSON.stringify({passed, errors}, null, 2));
    console.log(JSON.stringify({passed, artifacts}, null, 2));
} catch (error) {
    console.error(error);
    console.error('Completed scenarios:', passed);
    writeFileSync(join(artifacts, 'failure.txt'), await evaluate('document.body.innerText').catch(() => 'page unavailable'));
    await screenshot('failure').catch(() => undefined);
    throw error;
} finally {
    await send('Browser.close').catch(() => undefined);
    for (const item of pending.values()) clearTimeout(item.timer);
    socket?.close();
    browser.kill();
    await f.close();
    await Bun.sleep(700);
    assert(directory === resolve(directory) && directory.startsWith(join(tmpdir(), 'h3-task-control-ui-')));
    rmSync(directory, {recursive: true, force: true, maxRetries: 8, retryDelay: 300});
}
