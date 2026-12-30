// Build first. Isolated project + synthetic video; never submits video generation.
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join, resolve} from "node:path";
import {generationTasksFixture} from "../../server/test/fixtures/generationTasks";
import {mediaToolPath, runFrameTool} from "../../server/src/modules/media/ffmpegFrames";
import {writeProjectAsset} from "../../server/src/modules/project/projectAssets";

const root = resolve(import.meta.dir, "../../..");
const directory = mkdtempSync(join(tmpdir(), "h3-frames-ui-"));
const artifacts = join(root, ".cache/video-frames-validation");
mkdirSync(artifacts, {recursive: true});
const sample = join(directory, "sample.mp4");
await runFrameTool("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=640x360:rate=10:duration=4", "-c:v", "libx264", "-pix_fmt", "yuv420p", mediaToolPath(sample)]);
const fixture = await generationTasksFixture(directory, join(root, "build/web"), readFileSync(sample));
fixture.controls.done = true;
for (let i = 0; i < 200 && fixture.store.findJob(fixture.job.id)?.status !== "succeeded"; i++) await Bun.sleep(50);
const source1 = fixture.store.findJob(fixture.job.id)!.assets[0].url;
const asset2 = await writeProjectAsset(fixture.project.directory, "fixture-canvas", "fixture-node", "take2.mp4", readFileSync(sample));
const source2 = `/api/projects/${fixture.project.id}/assets?${new URLSearchParams({path: asset2})}`;
const referenceFile = join(directory, "reference.png");
await runFrameTool("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-i", mediaToolPath(sample), "-frames:v", "1", mediaToolPath(referenceFile)]);
const referenceUrl = async () => `/api/projects/${fixture.project.id}/assets?${new URLSearchParams({path: await writeProjectAsset(fixture.project.directory, "fixture-canvas", "fixture-node", "reference.png", readFileSync(referenceFile))})}`;
const reference1 = await referenceUrl(), reference2 = await referenceUrl();
const savedJob = fixture.store.findJob(fixture.job.id)!;
fixture.store.updateJob(fixture.job.id, "succeeded", {
    inputSnapshot: {
        ...savedJob.inputSnapshot,
        firstFrame: {url: reference1}
    }
});
const canvasFile = join(fixture.project.directory, "canvases", "fixture-canvas.json");
const canvas = JSON.parse(readFileSync(canvasFile, "utf8"));
const version = (id: string, url: string) => ({
    id,
    url,
    createdAt: Date.now(),
    prompt: "抽帧测试",
    model: "fixture-model",
    params: {duration: 4},
    source: "single"
});
Object.assign(canvas.nodes[0].data, {
    shotId: "shot-1",
    shotNumber: 1,
    label: "镜头 1",
    status: "done",
    url: source1,
    referenceImageUrl: reference2,
    selectedVideoVersionId: "v1",
    videoVersions: [{...version("v1", source1), referenceImageUrl: reference1}, version("v2", source2)]
});
writeFileSync(canvasFile, JSON.stringify(canvas));
const profile = join(directory, "browser");
const browser = spawn(process.env.EDGE_EXECUTABLE || "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", ["--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check", "--disable-extensions", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank"], {
    windowsHide: true,
    stdio: "ignore"
});
let socket: WebSocket | undefined, nextId = 0;
const errors: string[] = [], passed: string[] = [];
const heldMedia: string[] = [];
const desktopReplies: string[] = [];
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
        }, 15_000);
        pending.set(id, {resolve, reject, timer});
        socket!.send(JSON.stringify({id, method, params}));
    });
}

async function evaluate(expression: string, userGesture = false) {
    const result = await send("Runtime.evaluate", {expression, awaitPromise: true, returnByValue: true, userGesture});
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

async function closeFrames() {
    await click('.videoFrameDialog .el-dialog__headerbtn');
    await until(`!(${visible('.videoFrameDialog')})`, 'frames close');
}

async function screenshot(name: string) {
    const result = await send("Page.captureScreenshot", {format: "png"});
    writeFileSync(join(artifacts, name + ".png"), Buffer.from(result.data, "base64"));
}

async function ready() {
    await until("document.querySelector('.frameReady')?.textContent.includes('已抽取 6 张') && [...document.querySelectorAll('.videoFrameGrid img')].filter(e=>e.complete&&e.naturalWidth>0).length===6", "six loaded frames");
}

async function atFrame(index: number, time: number) {
    await until(`(()=>{const v=document.querySelector('.frameReviewVideo'); return v?.readyState>=2 && !v.seeking && Math.abs(v.currentTime-${time})<0.02 && v.paused && document.querySelectorAll('.seekReviewFrame')[${index}]?.getAttribute('aria-pressed')==='true';})()`, 'seek to ' + time);
}

async function edit(selector: string, value: string) {
    await until(`!!(${visible(selector)}) && !(${visible(selector)}).disabled`, 'editable ' + selector);
    await evaluate(`(()=>{const input=${visible(selector)};input.value=${JSON.stringify(value)};input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
}

async function reviewSaved() {
    await until("document.querySelector('.reviewSaveStatus')?.textContent==='已保存' && document.querySelector('.saveVideoReview')?.disabled", 'review saved');
}

function savedReview() {
    const row = fixture.runtime.database.query('SELECT data FROM video_reviews ORDER BY rowid LIMIT 1').get() as {
        data: string
    } | null;
    return row ? JSON.parse(row.data) : undefined;
}

async function desktopFlush(id: string, expected: boolean) {
    await evaluate(`(()=>{const url=new URL(location.href);url.searchParams.set('desktop','1');history.replaceState(null,'',url);window.dispatchEvent(new CustomEvent('h3-desktop:flush-save',{detail:{requestId:${JSON.stringify(id)}}}));})()`);
    for (let i = 0; i < 200 && !desktopReplies.some(url => new URL(url).searchParams.get('requestId') === id); i++) await Bun.sleep(50);
    const reply = desktopReplies.find(url => new URL(url).searchParams.get('requestId') === id);
    assert(reply, 'desktop flush acknowledgement');
    assert.equal(new URL(reply).searchParams.get('saved'), expected ? '1' : '0');
    await evaluate("(()=>{window.dispatchEvent(new Event('h3-desktop:resume-editing'));const url=new URL(location.href);url.searchParams.delete('desktop');history.replaceState(null,'',url);})()");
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
        if (message.method === "Fetch.requestPaused") heldMedia.push(message.params.requestId);
        if (message.method === "Network.requestWillBeSent" && message.params.request.url.includes('/api/desktop/save-flushed')) desktopReplies.push(message.params.request.url);
    });
    await send("Runtime.enable");
    await send("Page.enable");
    await send("Network.enable");
    await send("Emulation.setDeviceMetricsOverride", {width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false});
    await send("Page.navigate", {url: fixture.runtime.url});
    await until("!document.querySelector('.appShell')?.inert && !!document.querySelector('.generationTaskButton')", "home");
    await click('.homeTopbar .generationTaskButton');
    await click('.taskTabs button:nth-child(2)');
    await click('.viewResult');
    await until("document.querySelector('.taskVideoPreview')?.readyState>=2", 'parent video loaded');
    await evaluate("document.querySelector('.taskVideoPreview').currentTime=0; document.querySelector('.taskVideoPreview').play()", true);
    await click('.viewVideoFrames');
    await ready();
    assert(await evaluate("document.querySelector('.taskVideoPreview').paused"));
    assert.deepEqual(await evaluate("[...document.querySelectorAll('.videoFrameGrid .frameTimestamp')].map(e=>e.textContent)"), ['0.000 秒', '0.800 秒', '1.600 秒', '2.400 秒', '3.200 秒', '3.900 秒']);
    await until("document.querySelector('.reviewReference img')?.naturalWidth>0", 'saved reference');
    assert((await evaluate("document.querySelector('.reviewReference img').getAttribute('src')")) === reference1);
    const firstImages = await evaluate("[...document.querySelectorAll('.videoFrameGrid img')].map(e=>e.src)");
    await click('.videoFrameGrid figure:nth-child(3) .seekReviewFrame');
    await atFrame(2, 1.6);
    await evaluate("document.querySelector('.frameReviewVideo').play()", true);
    await until("document.querySelector('.frameReviewVideo').currentTime>1.7", 'plays from chosen frame');
    await click('.videoFrameGrid figure:last-child .seekReviewFrame');
    await atFrame(5, 3.9);
    assert(await evaluate("document.querySelector('.nextReviewFrame').disabled"));
    await click('.previousReviewFrame');
    await atFrame(4, 3.2);
    await click('.nextReviewFrame');
    await atFrame(5, 3.9);
    await click('.videoFrameGrid figure:first-child .seekReviewFrame');
    await atFrame(0, 0);
    assert(await evaluate("document.querySelector('.previousReviewFrame').disabled"));
    passed.push('Review pauses the parent player, seeks precisely to first/middle/last frames, resumes playback and supports previous/next');
    await screenshot('frames-desktop');
    await click('.enlargeReviewFrame');
    await until(`!!(${visible('.el-image-viewer__wrapper')})`, 'zoom preview');
    await click('.el-image-viewer__close');
    await click('.reviewReference img');
    await until(`!!(${visible('.el-image-viewer__wrapper')})`, 'reference zoom');
    await click('.el-image-viewer__close');
    passed.push('Home task review displays its saved reference and six frames; reference and frame images can both be enlarged');
    await send('Emulation.setDeviceMetricsOverride', {width: 390, height: 844, deviceScaleFactor: 1, mobile: false});
    await Bun.sleep(150);
    assert(await evaluate("document.querySelector('.videoFrameDialog').scrollWidth<=document.querySelector('.videoFrameDialog').clientWidth"));
    assert(await evaluate("document.querySelector('.videoFramePanel').scrollWidth<=document.querySelector('.videoFramePanel').clientWidth"));
    await screenshot('frames-mobile');
    await evaluate("document.querySelector('.videoFramePanel').scrollTop = document.querySelector('.videoFramePanel').scrollHeight");
    await screenshot('frames-mobile-thumbnails');
    await click('.videoFrameGrid figure:nth-child(4) .seekReviewFrame');
    await atFrame(3, 2.4);
    passed.push('Frame preview fits a 390px viewport');
    await send('Emulation.setDeviceMetricsOverride', {width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false});
    await closeFrames();
    await click('.viewVideoFrames');
    await ready();
    assert.deepEqual(await evaluate("[...document.querySelectorAll('.videoFrameGrid img')].map(e=>e.src)"), firstImages);
    assert.equal(await evaluate("document.querySelector('.frameReviewVideo').currentTime"), 0);
    assert.equal(await evaluate("document.querySelectorAll('.videoFrameGrid figure.selected').length"), 0);
    // Hold actual media requests so a frame is clicked before metadata arrives.
    await send('Network.setCacheDisabled', {cacheDisabled: true});
    await send('Fetch.enable', {patterns: [{resourceType: 'Media', requestStage: 'Request'}]});
    await evaluate("document.querySelector('.frameReviewVideo').load()");
    await until("document.querySelector('.frameReviewVideo').readyState===0", 'metadata pending');
    await click('.videoFrameGrid figure:nth-child(2) .seekReviewFrame');
    await click('.videoFrameGrid figure:nth-child(5) .seekReviewFrame');
    assert((await evaluate("document.querySelector('.reviewPlayer').textContent")).includes('随后定位到 3.200 秒'));
    assert(heldMedia.length > 0, 'actual media request was held');
    // Disabling Fetch releases the held responses; only the last clicked frame should win.
    await send('Fetch.disable');
    heldMedia.length = 0;
    await atFrame(4, 3.2);
    passed.push('A click before metadata is loaded is applied after load; rapid clicks keep only the last target');
    // A media error must not remove the already cached images or disable enlargement.
    await send('Network.setBlockedURLs', {urls: [`*${new URL(source1, fixture.runtime.url).searchParams.get('path')!.split('/').pop()}*`]});
    await evaluate("document.querySelector('.frameReviewVideo').load()");
    await until("document.querySelector('.reviewPlayer .frameError')?.textContent.includes('暂时无法播放')", 'video unavailable');
    assert.equal(await evaluate("document.querySelectorAll('.videoFrameGrid img').length"), 6);
    await click('.enlargeReviewFrame');
    await until(`!!(${visible('.el-image-viewer__wrapper')})`, 'zoom without video');
    await click('.el-image-viewer__close');
    await send('Network.setBlockedURLs', {urls: []});
    await click('.reviewPlayer .frameError .el-button');
    await atFrame(4, 3.2);
    passed.push('Video failure keeps frame inspection available and reload restores the selected timestamp');
    await evaluate("document.querySelector('.seekReviewFrame').focus()");
    await send('Input.dispatchKeyEvent', {type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27});
    await until(`!(${visible('.videoFrameDialog')})`, 'Escape closes review from a focused frame');
    await click('.viewVideoFrames');
    await ready();
    await closeFrames();
    await evaluate("[...document.querySelectorAll('.el-dialog')].find(e=>e.querySelector('.taskVideoPreview'))?.querySelector('.el-dialog__headerbtn').click()");
    await click('.taskActions button:first-child');
    await until("!!document.querySelector('.vue-flow__node-videoGeneration')&&!document.querySelector('.canvasLoading')", 'canvas loaded');
    await click('.vue-flow__node-videoGeneration');
    await until(`!!(${visible('.nodeToolbarSurface .viewVideoFrames')})`, 'canvas frames entry');
    await evaluate("[...document.querySelectorAll('.nodeDrawerContents')].find(e=>e.getClientRects().length)?.closest('.el-dialog')?.querySelector('.el-dialog__headerbtn').click()");
    await click('.nodeToolbarSurface .viewVideoFrames');
    await ready();
    assert.deepEqual(await evaluate("[...document.querySelectorAll('.videoFrameGrid img')].map(e=>e.src)"), firstImages);
    assert.equal(await evaluate("document.querySelector('.reviewReference img').getAttribute('src')"), reference1);
    assert.notEqual(await evaluate("document.querySelector('.reviewReference img').getAttribute('src')"), reference2);
    await until("!document.querySelector('.markReviewFrame')?.disabled", 'review editor ready');
    await click('.videoFrameGrid figure:nth-child(3) .markReviewFrame');
    await click('.reviewIssueCategories input[value="anatomy"]');
    await edit('.frameIssueNote', '右手多余手指，请修正手部形态。');
    await edit('.videoReviewInstructions', '保留人物、服装与背景，让手部动作更自然。');
    await reviewSaved();
    assert.deepEqual(savedReview().issues, [{
        frameIndex: 16,
        timestamp: 1.6,
        categories: ['anatomy'],
        note: '右手多余手指，请修正手部形态。'
    }]);
    assert.equal(savedReview().instructions, '保留人物、服装与背景，让手部动作更自然。');
    assert.equal(await evaluate("document.querySelectorAll('.videoFrameGrid figure.flagged').length"), 1);
    passed.push('Frame categories, notes and whole-version instructions save automatically with the actual frame timestamp');

    // Delay one save, then type again before it completes. The newest edit must be saved next.
    heldMedia.length = 0;
    await send('Fetch.enable', {patterns: [{urlPattern: '*/video-frames/*/review', requestStage: 'Request'}]});
    await edit('.videoReviewInstructions', '保存中的第一轮意见');
    await until("document.querySelector('.reviewSaveStatus')?.textContent==='正在保存…'", 'delayed review save');
    await edit('.videoReviewInstructions', '最终意见：保留背景，修正右手，放慢动作。');
    assert(heldMedia.length > 0, 'review request held');
    await send('Fetch.disable');
    heldMedia.length = 0;
    await reviewSaved();
    assert.equal(savedReview().instructions, '最终意见：保留背景，修正右手，放慢动作。');
    passed.push('Edits typed during an in-flight save are retained and saved in order');

    await send('Network.setBlockedURLs', {urls: ['*/video-frames/*/review']});
    await edit('.frameIssueNote', '断网时补充：1.6 秒附近右手异常，保持其他部分不变。');
    await until("!!document.querySelector('.reviewSaveError') && document.querySelector('.reviewSaveStatus')?.textContent==='有未保存修改'", 'failed save retains draft');
    await click('.videoFrameDialog .el-dialog__headerbtn');
    await until("!!document.querySelector('.reviewSaveError') && document.querySelector('.reviewSaveStatus')?.textContent==='有未保存修改'", 'failed close waits for save');
    assert(await evaluate(`!!(${visible('.videoFrameDialog')})`));
    assert((await evaluate("document.querySelector('.frameIssueNote').value")).includes('断网时补充'));
    await desktopFlush('review-save-failure', false);
    await send('Network.setBlockedURLs', {urls: []});
    await click('.saveVideoReview');
    await reviewSaved();
    assert(savedReview().issues[0].note.includes('断网时补充'));
    passed.push('Failed saves retain all input, prevent closing with unsaved changes, and retry without generation');
    await edit('.videoReviewInstructions', '桌面退出前输入的修改意见');
    await desktopFlush('review-save-success', true);
    assert.equal(savedReview().instructions, '桌面退出前输入的修改意见');
    passed.push('Desktop exit flush waits for pending review edits and refuses exit when review saving fails');

    const reviewUrl = `${fixture.runtime.url}/api/projects/${fixture.project.id}/video-frames/${savedReview().frameSetId}/review`;
    const remote = await fetch(reviewUrl, {
        method: 'PUT', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({
            expectedRevision: savedReview().revision,
            issues: savedReview().issues.map(({frameIndex, categories, note}: any) => ({frameIndex, categories, note})),
            instructions: '另一个窗口保存的意见',
        })
    });
    assert.equal(remote.status, 200);
    await edit('.videoReviewInstructions', '本窗口最终意见：修正右手，保留其余画面。');
    await until("!!document.querySelector('.keepLocalReview') && document.querySelector('.reviewSaveError')?.textContent.includes('另一个窗口保存的意见') && document.querySelector('.reviewSaveStatus')?.textContent !== '正在保存…'", 'concurrent save conflict and remote review loaded');
    assert((await evaluate("document.querySelector('.reviewSaveError').textContent")).includes('另一个窗口保存的意见'));
    assert.equal(await evaluate("document.querySelector('.videoReviewInstructions').value"), '本窗口最终意见：修正右手，保留其余画面。');
    await click('.keepLocalReview');
    await reviewSaved();
    assert.equal(savedReview().instructions, '本窗口最终意见：修正右手，保留其余画面。');
    passed.push('Concurrent edits show the saved and local opinions; explicitly keeping local input resolves the conflict');
    await evaluate("document.querySelector('.videoReviewEditor').scrollIntoView({block:'end'})");
    await screenshot('review-notes-desktop');
    await send('Emulation.setDeviceMetricsOverride', {width: 390, height: 844, deviceScaleFactor: 1, mobile: false});
    await Bun.sleep(150);
    await evaluate("document.querySelector('.videoReviewEditor').scrollIntoView({block:'end'})");
    assert(await evaluate("document.querySelector('.videoFramePanel').scrollWidth<=document.querySelector('.videoFramePanel').clientWidth"));
    await screenshot('review-notes-mobile');
    await send('Emulation.setDeviceMetricsOverride', {width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false});
    await closeFrames();
    // A full page reload must recover from the backend, not an editor's component memory.
    await evaluate("window.__reviewBeforeReload = true");
    await send('Page.reload');
    await until("!window.__reviewBeforeReload && !!document.querySelector('.appShell') && !document.querySelector('.appShell').inert", 'reload after saved review');
    if (await evaluate(`!!(${visible('.canvasTopbar .backButton')})`)) await click('.canvasTopbar .backButton');
    await click('.homeTopbar .generationTaskButton');
    await click('.taskTabs button:nth-child(2)');
    await click('.viewResult');
    await click('.viewVideoFrames');
    await ready();
    await reviewSaved();
    assert.equal(await evaluate("document.querySelector('.videoReviewInstructions').value"), '本窗口最终意见：修正右手，保留其余画面。');
    assert.equal(await evaluate("document.querySelectorAll('.videoFrameGrid figure.flagged').length"), 1);
    await click('.markedFrameList button');
    await atFrame(2, 1.6);
    assert((await evaluate("document.querySelector('.frameIssueNote').value")).includes('断网时补充'));
    passed.push('Reload and the homepage entry restore the same version notes; clicking a marked issue seeks to its frame');
    await closeFrames();
    await evaluate("[...document.querySelectorAll('.el-dialog')].find(e=>e.querySelector('.taskVideoPreview'))?.querySelector('.el-dialog__headerbtn').click()");
    await click('.taskActions button:first-child');
    await until("!!document.querySelector('.vue-flow__node-videoGeneration')&&!document.querySelector('.canvasLoading')", 'return to canvas');
    await click('.vue-flow__node-videoGeneration');
    await evaluate("[...document.querySelectorAll('.nodeToolbarSurface button')].find(e=>e.textContent.trim()==='历史与详情').click()");
    await click('.versionPicker .el-select__wrapper');
    await until("[...document.querySelectorAll('.el-select-dropdown__item')].some(e=>e.getClientRects().length&&e.textContent.startsWith('V2'))", 'V2 option');
    await evaluate("[...document.querySelectorAll('.el-select-dropdown__item')].find(e=>e.getClientRects().length&&e.textContent.startsWith('V2')).click()");
    await evaluate("[...document.querySelectorAll('.nodeDrawerContents')].find(e=>e.getClientRects().length)?.closest('.el-dialog')?.querySelector('.el-dialog__headerbtn').click()");
    await click('.nodeToolbarSurface .viewVideoFrames');
    await ready();
    assert((await evaluate("document.querySelector('.videoFrameDialog .el-dialog__title').textContent")).includes('V2'));
    assert.notDeepEqual(await evaluate("[...document.querySelectorAll('.videoFrameGrid img')].map(e=>e.src)"), firstImages);
    assert((await evaluate("document.querySelector('.reviewReference').textContent")).includes('此版本生成时未使用首帧参考图'));
    assert.equal(await evaluate("document.querySelectorAll('.reviewReference img').length"), 0);
    assert.equal(await evaluate("document.querySelector('.frameReviewVideo').currentTime"), 0);
    await click('.videoFrameGrid figure:nth-child(3) .seekReviewFrame');
    await atFrame(2, 1.6);
    assert.equal(fixture.runtime.database.query('SELECT COUNT(*) AS n FROM video_frame_jobs').get()!.n, 2);
    await screenshot('frames-version-2');
    passed.push('Canvas uses the version reference instead of the edited node reference; V2 has independent frames, no inherited reference and a reset player');
    await until("document.querySelector('.reviewSaveStatus')?.textContent==='尚未记录意见'", 'V2 has no inherited opinions');
    assert.equal(await evaluate("document.querySelector('.videoReviewInstructions').value"), '');
    assert.equal(await evaluate("document.querySelectorAll('.videoFrameGrid figure.flagged').length"), 0);
    await edit('.videoReviewInstructions', '只属于 V2 的修改意见');
    await reviewSaved();
    assert.equal(fixture.runtime.database.query('SELECT COUNT(*) AS n FROM video_reviews').get()!.n, 2);
    await closeFrames();
    await evaluate("[...document.querySelectorAll('.nodeToolbarSurface button')].find(e=>e.textContent.trim()==='历史与详情').click()");
    await click('.versionPicker .el-select__wrapper');
    await evaluate("[...document.querySelectorAll('.el-select-dropdown__item')].find(e=>e.getClientRects().length&&e.textContent.startsWith('V1')).click()");
    await click('.vue-flow__node-videoGeneration');
    await evaluate("[...document.querySelectorAll('.nodeDrawerContents')].find(e=>e.getClientRects().length)?.closest('.el-dialog')?.querySelector('.el-dialog__headerbtn').click()");
    await click('.nodeToolbarSurface .viewVideoFrames');
    await ready();
    await reviewSaved();
    assert.equal(await evaluate("document.querySelector('.videoReviewInstructions').value"), '本窗口最终意见：修正右手，保留其余画面。');
    await click('.markedFrameList button');
    await atFrame(2, 1.6);
    await click('.clearFrameIssue');
    await reviewSaved();
    assert.equal(savedReview().issues.length, 0);
    assert.equal(await evaluate("document.querySelectorAll('.videoFrameGrid figure.flagged').length"), 0);
    assert.equal(savedReview().instructions, '本窗口最终意见：修正右手，保留其余画面。');
    passed.push('V2 opinions stay separate from V1; clearing a frame mark persists without deleting the version instructions');
    assert.equal(fixture.controls.submissions, 0);
    assert.deepEqual(errors, []);
    writeFileSync(join(artifacts, 'report.json'), JSON.stringify({passed, errors}, null, 2));
    console.log(JSON.stringify({passed, artifacts}, null, 2));
} finally {
    for (const request of pending.values()) clearTimeout(request.timer);
    socket?.close();
    browser.kill();
    await fixture.close();
    await Bun.sleep(350);
    rmSync(directory, {recursive: true, force: true, maxRetries: 5, retryDelay: 200});
}
