// Isolated server + mock ComfyUI + synthetic video. No real generation services.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {generationTasksFixture} from '../../server/test/fixtures/generationTasks';
import {mediaToolPath, runFrameTool} from '../../server/src/modules/media/ffmpegFrames';
import {writeProjectAsset} from '../../server/src/modules/project/projectAssets';

const root = resolve(import.meta.dir, '../../..'), directory = mkdtempSync(join(tmpdir(), 'h3-rework-ui-'));
const artifacts = join(root, '.cache/video-reworks-validation');
mkdirSync(artifacts, {recursive: true});
const sample = join(directory, 'sample.mp4'), reference = join(directory, 'reference.png');
await runFrameTool('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=10:duration=4', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', mediaToolPath(sample)]);
await runFrameTool('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', mediaToolPath(sample), '-frames:v', '1', mediaToolPath(reference)]);
const fixture = await generationTasksFixture(directory, join(root, 'build/web'), readFileSync(sample));
fixture.controls.done = true;
fixture.controls.allowRework = true;
for (let i = 0; i < 200 && fixture.store.findJob(fixture.job.id)?.status !== 'succeeded'; i++) await Bun.sleep(50);
const source = fixture.store.findJob(fixture.job.id)!.assets[0].url;
const asset = async (name: string, bytes: Buffer) => `/api/projects/${fixture.project.id}/assets?${new URLSearchParams({path: await writeProjectAsset(fixture.project.directory, 'fixture-canvas', 'fixture-node', name, bytes)})}`;
const ref1 = await asset('reference.png', readFileSync(reference)),
    ref2 = await asset('edited.png', readFileSync(reference));
const source2 = await asset('take2.mp4', readFileSync(sample));
fixture.store.updateJob(fixture.job.id, 'succeeded', {
    inputSnapshot: {
        ...fixture.store.findJob(fixture.job.id)!.inputSnapshot,
        firstFrame: {url: ref1}
    }
});
const canvasFile = join(fixture.project.directory, 'canvases/fixture-canvas.json');
const doc = JSON.parse(readFileSync(canvasFile, 'utf8'));
Object.assign(doc.nodes[0].data, {
    status: 'done',
    label: '咖啡产品镜头',
    url: source,
    prompt: '当前编辑的提示词，不应被审片重做使用',
    params: {duration: 5},
    referenceImageUrl: ref2,
    selectedVideoVersionId: 'v1',
    videoVersions: [source, source2].map((url, index) => ({
        id: `v${index + 1}`,
        url,
        createdAt: Date.now() - 1000 + index,
        prompt: '旧版提示词',
        model: 'fixture-model',
        params: {duration: 15},
        referenceImageUrl: ref1,
        source: 'single'
    }))
});
writeFileSync(canvasFile, JSON.stringify(doc));
const profile = join(directory, 'browser');
const browser = spawn(process.env.EDGE_EXECUTABLE || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], {
    windowsHide: true,
    stdio: 'ignore'
});
let socket: WebSocket | undefined, sequence = 0;
const errors: string[] = [], passed: string[] = [];
const pending = new Map<number, {
    resolve: (result: any) => void;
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

async function edit(value: string) {
    await evaluate(`(()=>{const input=document.querySelector('.videoReviewInstructions');input.value=${JSON.stringify(value)};input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
}

async function saved() {
    await until("document.querySelector('.reviewSaveStatus')?.textContent==='已保存' && document.querySelector('.saveVideoReview')?.disabled", 'saved review');
}

async function ready() {
    await until("document.querySelector('.frameReady')?.textContent.includes('已抽取 6 张') && !document.querySelector('.prepareVideoRework')?.disabled", 'review ready');
}

async function closeFrames() {
    await click('.videoFrameDialog .el-dialog__headerbtn');
    await until(`!(${visible('.videoFrameDialog')})`, 'close frames');
}

async function screenshot(name: string) {
    const result = await send('Page.captureScreenshot', {format: 'png'});
    writeFileSync(join(artifacts, name + '.png'), Buffer.from(result.data, 'base64'));
}

async function prepare() {
    await click('.prepareVideoRework');
    await until(`!!(${visible('.videoReworkConfirm')})`, 'rework confirmation');
}

try {
    const portFile = join(profile, 'DevToolsActivePort');
    for (let i = 0; i < 100 && !existsSync(portFile); i++) await Bun.sleep(100);
    assert(existsSync(portFile), 'Edge did not start');
    const port = readFileSync(portFile, 'utf8').split(/\r?\n/)[0];
    const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    socket = new WebSocket(targets.find((target: any) => target.type === 'page').webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
        socket!.addEventListener('open', resolve, {once: true});
        socket!.addEventListener('error', reject, {once: true});
    });
    socket.addEventListener('message', event => {
        const message = JSON.parse(String(event.data));
        const request = pending.get(message.id);
        if (request) {
            clearTimeout(request.timer);
            pending.delete(message.id);
            message.error ? request.reject(Error(JSON.stringify(message.error))) : request.resolve(message.result);
        }
        if (message.method === 'Runtime.exceptionThrown') errors.push(message.params.exceptionDetails.exception?.description || message.params.exceptionDetails.text);
    });
    await send('Runtime.enable');
    await send('Page.enable');
    await send('Emulation.setDeviceMetricsOverride', {width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false});
    await send('Page.navigate', {url: fixture.runtime.url});
    await until("!document.querySelector('.appShell')?.inert && !!document.querySelector('.homeTopbar .generationTaskButton')", 'home');
    await click('.homeTopbar .generationTaskButton');
    await click('.taskTabs button:nth-child(2)');
    await click('.viewResult');
    await click('.viewVideoFrames');
    await ready();
    await click('.videoFrameGrid figure:nth-child(3) .markReviewFrame');
    await click('.reviewIssueCategories input[value="anatomy"]');
    await edit('修正右手形态，保持人物与背景。');
    await saved();
    await prepare();
    assert.equal(fixture.controls.submissions, 0);
    assert.equal(await evaluate("document.querySelector('.reworkReference img').getAttribute('src')"), ref1);
    const text = await evaluate("document.querySelector('.videoReworkConfirm').innerText");
    assert(text.includes('时长：15 秒') && text.includes('1.600 秒') && text.includes('修正右手形态') && text.includes('独立版本'));
    assert((await evaluate("document.querySelector('.reworkPrompt pre').textContent")).includes('帮我根据这个图片出一个宣传片'));
    assert(!(await evaluate("document.querySelector('.reworkPrompt pre').textContent")).includes('当前编辑的提示词'));
    await screenshot('rework-confirm-desktop');
    await send('Emulation.setDeviceMetricsOverride', {width: 390, height: 844, deviceScaleFactor: 1, mobile: false});
    assert(await evaluate("document.querySelector('.videoReworkConfirm').scrollWidth<=document.querySelector('.videoReworkConfirm').clientWidth"));
    await screenshot('rework-confirm-mobile');
    await click('.videoReworkConfirm .el-dialog__footer .el-button:first-child');
    await until(`!(${visible('.videoReworkConfirm')}) && !!(${visible('.videoFrameDialog')})`, 'return leaves review open');
    passed.push('Home review previews original model inputs, reference and saved frame timestamps; cancellation creates no task; confirmation fits desktop and mobile');
    await send('Emulation.setDeviceMetricsOverride', {width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false});
    // Simulate a lost accepted POST response and temporarily unavailable status reads.
    await evaluate(`(()=>{window.__fetch=window.fetch;window.__dropSubmit=true;window.__blockList=true;window.fetch=async function(url,init){const u=String(url);if(window.__blockList&&u.includes('/reworks?'))throw new TypeError('Failed to fetch');const response=await window.__fetch(url,init);if(window.__dropSubmit&&u.endsWith('/reworks')&&init?.method==='POST')throw new TypeError('Failed to fetch');return response;};})()`);
    await edit('修正右手形态并放慢动作，保留服装和背景。');
    await saved();
    await prepare();
    await evaluate("document.querySelector('.confirmVideoRework').click();document.querySelector('.confirmVideoRework').click()");
    await until(`!!(${visible('.retryVideoRework')}) && !(${visible('.retryVideoRework')}).disabled`, 'uncertain confirmation');
    for (let i = 0; i < 100 && fixture.controls.submissions < 1; i++) await Bun.sleep(50);
    assert.equal(fixture.controls.submissions, 1);
    assert.equal(fixture.controls.uploads, 1);
    assert(fixture.controls.reworkBodies[0].prompt['9'].inputs.prompt.includes('放慢动作'));
    assert((await evaluate("Object.keys(localStorage).some(k=>k.startsWith('h3-video-rework:'))")));
    await closeFrames();
    await click('.viewVideoFrames');
    await until(`!!(${visible('.retryVideoRework')})`, 'uncertain request restored');
    await evaluate('window.__dropSubmit=false');
    await click('.retryVideoRework');
    await until(`!(${visible('.retryVideoRework')}) && !!document.querySelector('.reworkHistory li')`, 'same request recovered');
    assert.equal(fixture.controls.submissions, 1);
    await evaluate('window.__blockList=false');
    passed.push('Double confirmation and a lost HTTP response produce one generation; reopening restores the pending request and retry uses the same ID');
    await closeFrames();
    await evaluate("[...document.querySelectorAll('.el-dialog')].find(e=>e.querySelector('.taskVideoPreview'))?.querySelector('.el-dialog__headerbtn').click()");
    await click('.taskActions button:first-child');
    await until("!!document.querySelector('.canvasPage .vue-flow__node-videoGeneration')", 'rework canvas opens');
    await click('.canvasPage .vue-flow__node-videoGeneration');
    await click('.nodeComposer .composerMore summary');
    await until("document.querySelector('.nodeComposer .staleNotice')?.textContent.includes('正在按审片意见重做')", 'canvas rework status');
    assert.equal(await evaluate("document.querySelector('.nodeComposer .resultArea video').getAttribute('src')"), source);
    assert(await evaluate("document.querySelector('.nodeComposer .sendButton').disabled"));
    fixture.controls.reworkState = 'done';
    await until("!document.querySelector('.nodeComposer .staleNotice')?.textContent.includes('正在按审片意见重做')", 'background completion');
    assert.equal(await evaluate("document.querySelector('.nodeComposer .resultArea video').getAttribute('src')"), source);
    const completed = JSON.parse(readFileSync(canvasFile, 'utf8')).nodes[0].data;
    assert.equal(completed.selectedVideoVersionId, 'v1');
    assert.equal(completed.videoVersions.length, 3);
    assert.equal(completed.referenceImageUrl, ref2);
    await click('.nodeComposer .composerMore summary');
    await click('.nodeComposer .viewVideoFrames');
    await ready();
    await click('.viewReworkVersion');
    await until("document.querySelector('.reworkVersionDialog video')?.readyState>=2", 'new version playback');
    await screenshot('rework-new-version');
    assert.equal(await evaluate("document.querySelector('.reworkVersionDialog video').getAttribute('src')"), completed.videoVersions[2].url);
    await click('.reworkVersionDialog .el-dialog__headerbtn');
    await closeFrames();
    passed.push('Background completion appends V3, preserves the original selection and editable reference, and supports separate playback');
    await click('.versionPicker .el-select__wrapper');
    await evaluate("[...document.querySelectorAll('.el-select-dropdown__item')].find(e=>e.getClientRects().length&&e.textContent.startsWith('V3')).click()");
    await click('.nodeComposer .viewVideoFrames');
    await ready();
    assert.equal(await evaluate("document.querySelector('.videoReviewInstructions').value"), '');
    assert.equal(await evaluate("document.querySelectorAll('.videoFrameGrid figure.flagged').length"), 0);
    assert.equal(await evaluate("document.querySelector('.reviewReference img').getAttribute('src')"), ref1);
    passed.push('Standalone video nodes can select the added version; its frames and review are independent and retain the correct original reference');
    fixture.controls.submitHttp = 400;
    fixture.controls.reworkState = 'running';
    await edit('测试失败时保留当前视频');
    await saved();
    await prepare();
    await click('.confirmVideoRework');
    await until("document.querySelector('.reworkHistory')?.textContent.includes('重做失败')", 'provider rejection');
    assert.equal(await evaluate("document.querySelector('.nodeComposer .resultArea video').getAttribute('src')"), completed.videoVersions[2].url);
    assert.equal(fixture.controls.submissions, 2);
    fixture.controls.submitHttp = 503;
    await prepare();
    await click('.confirmVideoRework');
    await until("document.querySelector('.reworkHistory')?.textContent.includes('提交结果待确认')", 'provider uncertainty');
    assert(await evaluate("document.querySelector('.prepareVideoRework').disabled"));
    await click('.reworkHistory li:first-child .el-button');
    await click('.el-message-box__btns .el-button--primary');
    await until("document.querySelector('.reworkHistory')?.textContent.includes('已停止跟踪') && !document.querySelector('.prepareVideoRework').disabled", 'explicit detach');
    assert.equal(fixture.controls.submissions, 3);
    assert.deepEqual(errors, []);
    await screenshot('rework-failure-preserved');
    passed.push('A failed rework leaves the selected video intact; an uncertain provider submission blocks a fresh task until explicitly detached');
    writeFileSync(join(artifacts, 'report.json'), JSON.stringify({passed, errors}, null, 2));
    console.log(JSON.stringify({passed, artifacts}, null, 2));
} catch (error) {
    await screenshot('failure').catch(() => undefined);
    throw error;
} finally {
    for (const item of pending.values()) clearTimeout(item.timer);
    socket?.close();
    browser.kill();
    await fixture.close();
    await Bun.sleep(350);
    rmSync(directory, {recursive: true, force: true, maxRetries: 5, retryDelay: 200});
}
