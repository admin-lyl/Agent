// bun run build && bun apps/web/test/generation-tasks-smoke.ts
// Uses an isolated API and mock ComfyUI; never submits GPU work.
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join, resolve} from "node:path";
import {generationTasksFixture} from "../../server/test/fixtures/generationTasks";

const root = resolve(import.meta.dir, "../../..");
const directory = mkdtempSync(join(tmpdir(), "h3-tasks-ui-"));
const artifacts = join(root, ".cache/generation-tasks-validation");
mkdirSync(artifacts, {recursive: true});
const fixture = await generationTasksFixture(directory, join(root, "build/web"));
const profile = join(directory, "browser");
const browser = spawn(process.env.EDGE_EXECUTABLE || "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", ["--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check", "--disable-extensions", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank"], {
    windowsHide: true,
    stdio: "ignore"
});
let socket: WebSocket | undefined, nextId = 0;
const errors: string[] = [], passed: string[] = [];
const pending = new Map<number, {
    resolve: (value: any) => void;
    reject: (error: Error) => void;
    timer: ReturnType<typeof setTimeout>
}>();

function send(method: string, params: Record<string, unknown> = {}): Promise<any> {
    return new Promise((resolve, reject) => {
        const id = ++nextId;
        const timer = setTimeout(() => {
            pending.delete(id);
            reject(Error("CDP timeout: " + method));
        }, 15000);
        pending.set(id, {resolve, reject, timer});
        socket!.send(JSON.stringify({id, method, params}));
    });
}

async function evaluate(expression: string) {
    const result = await send("Runtime.evaluate", {expression, awaitPromise: true, returnByValue: true});
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result?.value;
}

const visible = (selector: string) => `[...document.querySelectorAll(${JSON.stringify(selector)})].find(e=>e.getClientRects().length)`;

async function until(expression: string, label: string) {
    for (let i = 0; i < 200; i++) {
        if (await evaluate(expression)) return;
        await Bun.sleep(100);
    }
    throw Error(label + ": " + await evaluate("document.body.innerText.slice(-6000)"));
}

async function click(selector: string) {
    await until(`!!(${visible(selector)})`, "missing " + selector);
    await evaluate(`(${visible(selector)}).click()`);
}

async function closeDrawer() {
    await click('.generationDrawer .el-drawer__close-btn');
    await until(`!(${visible('.generationDrawer')})`, 'drawer close transition');
}

async function screenshot(name: string) {
    const result = await send("Page.captureScreenshot", {format: "png"});
    writeFileSync(join(artifacts, name + ".png"), Buffer.from(result.data, "base64"));
}

try {
    const portFile = join(profile, "DevToolsActivePort");
    for (let i = 0; i < 100 && !existsSync(portFile); i++) await Bun.sleep(100);
    assert(existsSync(portFile), "Edge did not start");
    const port = readFileSync(portFile, "utf8").split(/\r?\n/)[0];
    const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    socket = new WebSocket(targets.find((target: any) => target.type === "page").webSocketDebuggerUrl);
    await new Promise((done, reject) => {
        socket!.addEventListener("open", done, {once: true});
        socket!.addEventListener("error", reject, {once: true});
    });
    socket.addEventListener("message", event => {
        const message = JSON.parse(String(event.data));
        const request = pending.get(message.id);
        if (request) {
            clearTimeout(request.timer);
            pending.delete(message.id);
            message.error ? request.reject(Error(JSON.stringify(message.error))) : request.resolve(message.result);
        }
        if (message.method === "Runtime.exceptionThrown") errors.push(message.params.exceptionDetails.exception?.description || message.params.exceptionDetails.text);
    });
    await send("Runtime.enable");
    await send("Page.enable");
    await send("Network.enable");
    await send("Emulation.setDeviceMetricsOverride", {width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false});
    await send("Page.navigate", {url: fixture.runtime.url});
    await until("!document.querySelector('.appShell')?.inert && document.querySelector('.generationTaskButton')?.innerText.includes('生成中')", "home task button");
    assert.equal(await evaluate("document.querySelectorAll('.productionSection').length"), 0);
    await until("document.querySelector('.mediaCard .status')?.textContent.includes('生成中')", "single video status on project card");
    await click(".mediaCard .status");
    await until("document.querySelector('.taskScope')?.textContent.includes('午后咖啡')", "project-specific drawer");
    await click(".taskScope button");
    await until("document.querySelector('.samplingLabel')?.textContent.includes('18/20')", "actual sampling steps");
    assert.equal(await evaluate("document.querySelectorAll('.generationCard').length"), 1);
    assert.equal(await evaluate("document.querySelector('.samplingTrack').getAttribute('aria-valuenow')"), "90");
    await screenshot("generation-tasks-desktop");
    await click(".taskDetails summary");
    assert((await evaluate("document.querySelector('.taskDetails').innerText")).includes("采样 18/20 步"));
    passed.push("Homepage entry opens the drawer with real sampling steps, timing, phases, and event details");
    await closeDrawer();
    fixture.controls.step = 19;
    fixture.broadcast();
    await Bun.sleep(3400);
    await click(".homeTopbar .generationTaskButton");
    await until("document.querySelector('.samplingLabel')?.textContent.includes('19/20')", "background updates while closed");
    await send("Page.reload");
    await until("!document.querySelector('.appShell')?.inert", "reload");
    await click(".homeTopbar .generationTaskButton");
    await until("document.querySelector('.samplingLabel')?.textContent.includes('19/20')", "durable progress after reload");
    passed.push("Closing the drawer and reloading the page preserve the same task and progress");
    await send("Network.setBlockedURLs", {urls: ["*/api/generation-tasks"]});
    await until("document.querySelector('.taskSummary .syncState')?.textContent.includes('连接中断')", "connection failure");
    assert((await evaluate("document.querySelector('.samplingLabel').textContent")).includes("19/20"));
    await screenshot("generation-tasks-offline");
    await send("Network.setBlockedURLs", {urls: []});
    await until("document.querySelector('.taskSummary .syncState')?.textContent.includes('自动更新')", "connection recovery");
    passed.push("A browser/API disconnect preserves the last progress and recovers without resubmitting");
    await send("Emulation.setDeviceMetricsOverride", {width: 390, height: 844, deviceScaleFactor: 1, mobile: false});
    await Bun.sleep(350);
    const bounds = await evaluate("(()=>{const e=document.querySelector('.generationDrawer');const r=e.getBoundingClientRect();return {left:r.left,right:r.right,width:innerWidth,overflow:e.scrollWidth>e.clientWidth};})()");
    assert(bounds.left >= -1 && bounds.right <= bounds.width + 1 && !bounds.overflow);
    await screenshot("generation-tasks-mobile");
    await click(".refreshTasks");
    await evaluate("document.querySelector('.refreshTasks').focus()");
    await send("Input.dispatchKeyEvent", {type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27});
    await send("Input.dispatchKeyEvent", {type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27});
    await until(`!(${visible('.generationDrawer')})`, "Escape closes drawer");
    passed.push("Drawer fits a narrow screen and supports Escape from focused controls");
    await send("Emulation.setDeviceMetricsOverride", {width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false});
    await click(".homeTopbar .generationTaskButton");
    await click(".taskActions button");
    await until("!!document.querySelector('.canvasPage')", "source canvas");
    await click(".canvasControls .generationTaskButton");
    await until("document.querySelector('.samplingLabel')?.textContent.includes('19/20')", "shared canvas task state");
    passed.push("Open canvas navigates to the correct project; canvas and homepage share one task state");
    fixture.controls.phase = "decoding";
    fixture.broadcast();
    await until("document.querySelector('.taskStage')?.innerText.includes('解码音视频')", "decoding phase");
    assert.equal(await evaluate("document.querySelectorAll('.samplingTrack').length"), 0);
    fixture.controls.done = true;
    await until("document.querySelector('.tasksEmpty')?.innerText.includes('当前没有')", "completion");
    await click(".taskTabs button:nth-child(2)");
    await until("document.querySelector('.statusPill')?.textContent.includes('已完成')", "recent completed task");
    await screenshot("generation-tasks-completed");
    await click(".viewResult");
    await until("!!document.querySelector('.taskVideoPreview')?.getAttribute('src')", "video result entry");
    assert((await evaluate("document.querySelector('.taskVideoPreview').getAttribute('src')")).startsWith("/api/projects/"));
    passed.push("Decoding does not show a false overall percentage; completed output has a video viewer entry");
    await click(".el-dialog .el-dialog__headerbtn");
    await closeDrawer();
    await click(".canvasPage .backButton");
    await until(`!!(${visible('.homeTopbar')}) && !(${visible('.canvasPage')})`, "return to homepage");

    // Register two existing project productions after startup; the mock never generates new media.
    const started = Date.now();
    fixture.controls.done = false;
    fixture.controls.phase = "sampling";
    fixture.controls.cancelDelay = 1300;
    fixture.store.updateJob(fixture.job.id, "running", {remoteFiles: undefined, assets: []});
    const state = {
        projectId: fixture.project.id,
        canvasId: "fixture-canvas",
        title: "咖啡广告",
        status: "generating",
        stage: "正在生成镜头 1/10",
        createdAt: started,
        updatedAt: started,
        progress: 0,
        shots: Array.from({length: 10}, (_, index) => ({
            id: 'shot-' + index,
            nodeId: index === 0 ? 'fixture-node' : 'unused-' + index,
            number: index + 1,
            title: '镜头 ' + (index + 1),
            status: index === 0 ? 'running' : 'pending',
            ...(index === 0 ? {jobId: fixture.job.id, promptId: 'fixture-video'} : {}),
            input: {prompt: '咖啡', duration: 15}
        })),
        merge: {status: "pending"}
    };
    writeFileSync(join(fixture.project.directory, "production.json"), JSON.stringify(state));
    const otherDirectory = join(directory, 'other-project');
    mkdirSync(otherDirectory, {recursive: true});
    writeFileSync(join(otherDirectory, 'project.json'), JSON.stringify({
        id: 'other-project',
        name: '另一个项目',
        createdAt: started
    }));
    fixture.runtime.database.query('INSERT INTO projects(id,name,directory,createdAt,updatedAt) VALUES(?,?,?,?,?)').run('other-project', '另一个项目', otherDirectory, started, started);
    writeFileSync(join(otherDirectory, 'production.json'), JSON.stringify({
        ...state,
        projectId: 'other-project',
        title: '另一个项目',
        status: 'queued',
        stage: '等待制作',
        shots: [{
            id: 'other-shot',
            number: 1,
            title: '其他镜头',
            status: 'pending',
            input: {prompt: 'other', duration: 15}
        }]
    }));
    await until("[...document.querySelectorAll('.mediaCard .status')].some(e=>e.textContent.includes('生成中 · 镜头 1/10'))", 'unified project badge');
    assert.equal(await evaluate("document.querySelectorAll('.productionSection,.activeProgress').length"), 0);
    const badge = "[...document.querySelectorAll('.mediaCard .status')].find(e=>e.textContent.includes('镜头 1/10'))";
    await evaluate(`(${badge}).scrollIntoView({block:'center'})`);
    await screenshot('homepage-project-task-badge');
    await evaluate(`(${badge}).click()`);
    await until("document.querySelector('.taskScope')?.textContent.includes('午后咖啡')", 'selected project scope');
    assert.equal(await evaluate("document.querySelectorAll('.generationCard').length"), 1);
    assert((await evaluate("document.querySelector('.generationCard').innerText")).includes('已完成 0/10 个镜头'));
    assert.equal(await evaluate("[...document.querySelectorAll('.taskSummary strong')].map(e=>e.textContent).join(',')"), '1,0,0');
    await screenshot('project-task-details');
    await click('.taskScope button');
    await until("document.querySelectorAll('.generationCard').length===2", 'all project tasks');
    await closeDrawer();
    await evaluate(`(${badge}).click()`);
    passed.push('Homepage has one project card, whose badge opens only that project; All tasks restores the global list');
    await click('.stopProduction');
    await until(`!!(${visible('.el-message-box')})`, 'stop confirmation');
    assert((await evaluate("document.querySelector('.el-message-box').innerText")).includes(fixture.project.name));
    await click('.el-message-box__btns button:first-child');
    await until("!document.querySelector('.stopProduction').disabled", 'cancelled stop confirmation');
    await until(`!(${visible('.el-message-box')})`, 'cancelled confirmation finishes closing');
    assert.deepEqual(fixture.controls.cancellations, []);
    await click('.stopProduction');
    await click('.el-message-box__btns button:last-child');
    await until("document.querySelector('.stopProduction')?.textContent.includes('正在停止') && document.querySelector('.stopProduction').disabled", 'stopping lock');
    await until("[...document.querySelectorAll('.mediaCard .status')].some(e=>e.textContent.includes('已暂停'))", 'shared paused status');
    assert.deepEqual(fixture.controls.cancellations, ['fixture-video']);
    assert.equal(JSON.parse(readFileSync(join(otherDirectory, 'production.json'), 'utf8')).status, 'queued');
    await closeDrawer();
    await evaluate("[...document.querySelectorAll('.mediaCard .status')].find(e=>e.textContent.includes('已暂停')).click()");
    await until("document.querySelector('.resumeProduction') && !document.querySelector('.resumeProduction').disabled", 'resume entry after stopping');
    assert.equal(await evaluate("document.querySelector('.taskTabs button:first-child').getAttribute('aria-pressed')"), 'true');
    await screenshot('project-stopped-resume');
    passed.push('Stop retains confirmation, targets only the selected project, blocks duplicate clicks, and preserves the resume entry');
    assert.equal(fixture.controls.submissions, 0);

    // Reproduce a failed cloud shot followed by an unsubmitted shot, including old saved error text.
    await closeDrawer();
    const rawFailure = 'Request failed: Unknown error.';
    const failedAt = Date.now();
    fixture.store.updateJob(fixture.job.id, 'failed', {
        errorCode: 'PROVIDER_FAILED', error: rawFailure, routeSnapshot: {adapterType: 'siliconflow-video'},
        failureDetails: {
            providerStatus: 'Failed',
            providerCode: 'UNKNOWN',
            remoteJobId: 'fixture-video',
            reason: rawFailure,
            reportedAt: failedAt
        }
    });
    fixture.runtime.database.query('DELETE FROM generation_observations WHERE id=?').run(fixture.job.id);
    fixture.store.saveProvider({
        ...fixture.store.provider('fixture-h3'),
        models: undefined,
        name: '硅基流动（模拟）'
    }, 'fixture-h3');
    fixture.store.addModel('fixture-h3', {
        displayName: 'MiniMax H3',
        modelKey: 'MiniMaxAI/MiniMax-H3',
        enabled: true,
        routes: [{taskType: 'video', adapterType: 'siliconflow-video', enabled: true, params: {}}]
    }, 'fixture-model');
    writeFileSync(join(fixture.project.directory, 'production.json'), JSON.stringify({
        ...state, status: 'failed', stage: rawFailure, error: rawFailure, updatedAt: failedAt,
        shots: [
            {
                id: 'completed-shot',
                number: 1,
                title: '阳光橙园开场',
                status: 'done',
                input: {prompt: 'completed', duration: 5}
            },
            {
                id: 'failed-shot',
                nodeId: 'fixture-node',
                modelId: 'fixture-model',
                jobId: fixture.job.id,
                promptId: 'fixture-video',
                number: 2,
                title: '伸手采摘',
                status: 'failed',
                input: {prompt: 'retry mock only', duration: 5}
            },
            {
                id: 'pending-shot',
                number: 3,
                title: '切开飞溅',
                status: 'pending',
                input: {prompt: 'pending', duration: 5}
            },
        ]
    }));
    await click('.homeTopbar .generationTaskButton');
    await click('.taskTabs button:nth-child(2)');
    await until("document.querySelector('.retryProduction')?.textContent.includes('重试并继续制作')", 'failed production retry entry');
    assert((await evaluate("document.querySelector('.taskStage').innerText")).includes('第 2/3 镜头「伸手采摘」生成失败'));
    assert((await evaluate("document.querySelector('.taskNotice.failure').innerText")).includes('未提供具体原因'));
    assert((await evaluate("document.querySelector('.shotCount').innerText")).includes('已完成 1/3'));
    assert.equal(await evaluate("document.querySelectorAll('.stopProduction').length"), 0);
    assert(!(await evaluate("document.querySelector('.taskTiming').innerText")).includes('尚未收到步骤更新'));
    assert((await evaluate("document.querySelector('.taskTiming').innerText")).includes('失败于'));
    await click('.taskDetails summary');
    const details = await evaluate("document.querySelector('.taskDetails').innerText");
    assert(details.includes(rawFailure) && details.includes('fixture-video') && details.includes('UNKNOWN'));
    assert(details.includes('此服务暂未提供详细步骤进度'));
    assert.equal((await evaluate("document.querySelector('.generationCard').innerText")).split(rawFailure).length - 1, 1);
    await screenshot('project-failed-retry');
    await send('Emulation.setDeviceMetricsOverride', {width: 390, height: 844, deviceScaleFactor: 1, mobile: false});
    await Bun.sleep(250);
    assert(await evaluate("document.querySelector('.generationDrawer').scrollWidth<=document.querySelector('.generationDrawer').clientWidth"));
    await screenshot('project-failed-retry-mobile');
    await send('Emulation.setDeviceMetricsOverride', {width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false});
    // The local mock rejects the new attempt immediately; a second click must not enqueue another.
    await evaluate("(()=>{const button=document.querySelector('.retryProduction');button.click();button.click();})()");
    await until("[...document.querySelectorAll('.el-message')].some(e=>e.textContent.includes('已开始重试'))", 'retry API action');
    for (let i = 0; i < 100 && fixture.controls.submissions === 0; i++) await Bun.sleep(50);
    assert.equal(fixture.controls.submissions, 1);
    await until("document.querySelectorAll('.generationCard').length===1 && document.querySelector('.retryProduction') && !document.querySelector('.retryProduction').disabled", 'retried mock failure remains grouped');
    const retried = JSON.parse(readFileSync(join(fixture.project.directory, 'production.json'), 'utf8'));
    assert.equal(retried.shots[0].status, 'done');
    assert.equal(retried.shots[2].status, 'pending');
    assert.deepEqual(retried.shots[1].previousJobIds, [fixture.job.id]);
    assert.notEqual(retried.shots[1].jobId, fixture.job.id);
    passed.push('Failed cloud production identifies shot 2, keeps raw diagnostics in details, has no misleading stop/progress label, and retries once on double click');
    assert.deepEqual(errors, []);
    writeFileSync(join(artifacts, "report.json"), JSON.stringify({passed, errors}, null, 2));
    console.log(JSON.stringify({passed, artifacts}, null, 2));
} finally {
    for (const request of pending.values()) clearTimeout(request.timer);
    socket?.close();
    browser.kill();
    await fixture.close();
    await Bun.sleep(350);
    rmSync(directory, {recursive: true, force: true, maxRetries: 5, retryDelay: 200});
}
