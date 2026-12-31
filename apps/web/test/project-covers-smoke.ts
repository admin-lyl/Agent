// Isolated projects and locally generated test media; no model requests.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {startServer} from '../../server/src/runtime';
import {createModelStore} from '../../server/src/modules/models/modelStore';
import {mediaToolPath, runFrameTool} from '../../server/src/modules/media/ffmpegFrames';

const directory = mkdtempSync(join(tmpdir(), 'h3-cover-ui-'));
const artifacts = resolve('.cache/project-covers-validation');
mkdirSync(artifacts, {recursive: true});
const runtime = await startServer({dataDirectory: directory, webDirectory: resolve('build/web')});
const db = runtime.database, store = createModelStore(db, directory);
db.query("INSERT OR REPLACE INTO settings VALUES('modelSetupV1','1')").run();
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a6X8AAAAASUVORK5CYII=', 'base64');
const asset = (id: string, name: string) => `/api/projects/${id}/assets?path=assets/${name}`;

function project(id: string, name: string, nodes: any[], order: number) {
    const root = join(directory, id);
    mkdirSync(join(root, 'assets'), {recursive: true});
    writeFileSync(join(root, 'assets', 'image.png'), png);
    writeFileSync(join(root, 'assets', 'reference.png'), png);
    writeFileSync(join(root, 'project.json'), JSON.stringify({id, name, createdAt: order}));
    const file = join(root, 'canvas.json');
    writeFileSync(file, JSON.stringify({nodes, edges: [], viewport: {x: 0, y: 0, zoom: 1}}));
    db.query('INSERT INTO projects(id,name,directory,createdAt,updatedAt,lastOpenedAt) VALUES(?,?,?,?,?,?)').run(id, name, root, order, order, order);
    db.query('INSERT INTO canvases(id,projectId,name,file,createdAt,updatedAt) VALUES(?,?,?,?,?,?)').run(id + '-canvas', id, '画布', file, order, order);
    return root;
}

const node = (type: string, data: any) => ({id: type, type, position: {x: 0, y: 0}, data});
const clip = project('clip', '咖啡 · 已生成视频', [node('imageGeneration', {url: asset('clip', 'image.png')}), node('videoGeneration', {
    url: asset('clip', 'clip.mp4'),
    params: {duration: 1},
    referenceImageUrl: asset('clip', 'reference.png')
})], 5);
project('image', '图片 · 本次生成失败', [node('imageGeneration', {
    url: asset('image', 'image.png'),
    prompt: '清晨海岸的风景'
})], 4);
project('reference', '橙园 · 使用参考图', [node('image', {
    url: asset('reference', 'reference.png'),
    status: 'done'
}), node('videoGeneration', {prompt: '橙园里的阳光'})], 3);
project('failed', '大海 · 尚无成功结果', [], 2);
project('draft', '周五下班 · 创作草稿', [node('text', {text: '用三个镜头讲述从办公室走向海边的故事。'})], 1);
for (const id of ['image', 'failed']) {
    const job = store.createJob({
        clientRequestId: id + '-failed',
        providerId: 'unused',
        modelId: 'unused',
        nodeId: 'imageGeneration',
        data: {
            projectId: id,
            canvasId: id + '-canvas',
            taskType: 'image',
            inputSnapshot: {prompt: id === 'failed' ? '一片辽阔的大海，海平线延伸向远方。' : '清晨海岸的风景'}
        }
    });
    store.updateJob(job.id, 'failed', {error: 'mock authentication failure'});
}
await runFrameTool('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=480x270:rate=10:duration=1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', mediaToolPath(join(clip, 'assets', 'clip.mp4'))]);

const browser = spawn(process.env.EDGE_EXECUTABLE || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0', `--user-data-dir=${join(directory, 'browser')}`, 'about:blank'], {
    windowsHide: true,
    stdio: 'ignore'
});
let socket: WebSocket | undefined, sequence = 0;
const pending = new Map<number, {
    resolve: (value: any) => void;
    reject: (cause: Error) => void;
    timer: ReturnType<typeof setTimeout>
}>();
const errors: string[] = [], passed: string[] = [];

function send(method: string, params: any = {}): Promise<any> {
    return new Promise((resolve, reject) => {
        const id = ++sequence;
        const timer = setTimeout(() => {
            pending.delete(id);
            reject(Error('CDP timeout ' + method));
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

async function until(expression: string, attempts = 200) {
    for (let i = 0; i < attempts; i++) {
        if (await evaluate(expression)) return;
        await Bun.sleep(100);
    }
    throw Error('UI timeout: ' + expression + '\n' + await evaluate('document.body.innerText'));
}

const card = (name: string) => `[...document.querySelectorAll('.mediaCard')].find(e=>e.textContent.includes(${JSON.stringify(name)}))`;

async function screenshot(name: string) {
    const result = await send('Page.captureScreenshot', {format: 'png'});
    writeFileSync(join(artifacts, name + '.png'), Buffer.from(result.data, 'base64'));
}

try {
    const initial = await fetch(runtime.url + '/api/projects').then(r => r.json());
    assert.equal(initial.data[0].cover.candidates[0].label, '生成图片');
    const portFile = join(directory, 'browser', 'DevToolsActivePort');
    for (let i = 0; i < 100 && !existsSync(portFile); i++) await Bun.sleep(100);
    const port = readFileSync(portFile, 'utf8').split(/\r?\n/)[0];
    const tabs = await fetch(`http://127.0.0.1:${port}/json/list`).then(r => r.json());
    socket = new WebSocket(tabs.find((tab: any) => tab.type === 'page').webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
        socket!.addEventListener('open', resolve, {once: true});
        socket!.addEventListener('error', reject, {once: true});
    });
    socket.addEventListener('message', event => {
        const message = JSON.parse(String(event.data)), request = pending.get(message.id);
        if (request) {
            pending.delete(message.id);
            clearTimeout(request.timer);
            message.error ? request.reject(Error(JSON.stringify(message.error))) : request.resolve(message.result);
        }
        if (message.method === 'Runtime.exceptionThrown') errors.push(message.params.exceptionDetails.exception?.description || message.params.exceptionDetails.text);
    });
    await send('Runtime.enable');
    await send('Page.enable');
    await send('Network.enable');
    await send('Emulation.setDeviceMetricsOverride', {width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false});
    await send('Page.navigate', {url: runtime.url});
    await until("document.querySelectorAll('.mediaCard').length===5 && !document.querySelector('.appShell')?.inert");
    await evaluate("document.querySelector('.recentProjects, .recentSection, .mediaCard').scrollIntoView({block:'center'})");
    await until(`${card('已生成视频')}.querySelector('img')?.naturalWidth>1`);
    const poster = await evaluate(`${card('已生成视频')}.querySelector('img').getAttribute('src')`);
    assert(poster.includes('frame-review'));
    const cardsBefore = await evaluate("[...document.querySelectorAll('.mediaCard')].filter(e=>e.getClientRects().length).map(e=>e.innerText)");
    await evaluate("document.querySelectorAll('.navItem')[1].click()");
    await until("!!document.querySelector('.projectsPage')");
    assert.deepEqual(await evaluate("[...document.querySelectorAll('.mediaCard')].filter(e=>e.getClientRects().length).map(e=>e.innerText)"), cardsBefore);
    assert(await evaluate(`${card('本次生成失败')}.querySelector('img').naturalWidth>0`));
    assert((await evaluate(`${card('使用参考图')}.innerText`)).includes('参考图'));
    assert((await evaluate(`${card('尚无成功结果')}.querySelector('.textCover').innerText`)).includes('生成失败'));
    assert((await evaluate(`${card('创作草稿')}.querySelector('.textCover').innerText`)).includes('用三个镜头'));
    assert(!(await evaluate('document.body.innerText')).includes('等待作品画面'));
    await screenshot('project-covers-desktop');
    passed.push('Historical video gets a cached cover; home and project list show identical visual content, failures preserve prior images, references are labeled, empty projects show text');
    const frameJobs = db.query('SELECT COUNT(*) AS count FROM video_frame_jobs').get() as { count: number };
    await fetch(runtime.url + '/api/projects');
    await fetch(runtime.url + '/api/projects');
    assert.equal((db.query('SELECT COUNT(*) AS count FROM video_frame_jobs').get() as {
        count: number
    }).count, frameJobs.count);
    await send('Network.setBlockedURLs', {urls: ['*' + poster]});
    await send('Page.reload');
    await until(`${card('已生成视频')}?.querySelector('img')?.getAttribute('src')===${JSON.stringify(asset('clip', 'image.png'))}`);
    assert(await evaluate(`${card('已生成视频')}.querySelector('img').naturalWidth>0`));
    await send('Network.setBlockedURLs', {urls: []});
    await evaluate("window.dispatchEvent(new Event('online'))");
    await until(`${card('已生成视频')}?.querySelector('img')?.getAttribute('src')===${JSON.stringify(poster)} && ${card('已生成视频')}.querySelector('img').naturalWidth>1`);
    passed.push('A transient cover request failure recovers to the preferred cover on reconnection without reloading the page');
    await send('Network.setBlockedURLs', {urls: ['*' + poster]});
    await send('Page.reload');
    await until(`${card('已生成视频')}?.querySelector('img')?.getAttribute('src')===${JSON.stringify(asset('clip', 'image.png'))}`);
    await send('Network.setBlockedURLs', {urls: []});
    // Recover without a browser online event or reload: exercise the real backoff timer.
    await until(`${card('已生成视频')}?.querySelector('img')?.getAttribute('src')===${JSON.stringify(poster)} && ${card('已生成视频')}.querySelector('img').naturalWidth>1`, 400);
    passed.push('A failed image request is retried automatically after backoff, while normal API polling preserves the fallback');
    await send('Network.setBlockedURLs', {urls: ['*/api/projects/clip/assets*']});
    await send('Page.reload');
    await until(`!!${card('已生成视频')}?.querySelector('.textCover')`);
    assert((await evaluate(`${card('已生成视频')}.innerText`)).includes('作品已生成'));
    passed.push('Broken cover falls back to an existing image; when every image is unavailable the card remains informative and clickable');
    await send('Network.setBlockedURLs', {urls: []});
    await evaluate("window.dispatchEvent(new Event('online'))");
    await until(`${card('已生成视频')}?.querySelector('img')?.naturalWidth>1`);
    await evaluate("document.querySelectorAll('.navItem')[1].click()");
    await send('Emulation.setDeviceMetricsOverride', {width: 390, height: 844, deviceScaleFactor: 1, mobile: false});
    await Bun.sleep(300);
    assert(await evaluate("[...document.querySelectorAll('.mediaCard')].filter(e=>e.getClientRects().length).every(e=>e.scrollWidth<=e.clientWidth && e.getBoundingClientRect().right<=innerWidth+1)"));
    await screenshot('project-covers-mobile');
    assert.deepEqual(errors, []);
    passed.push('Narrow cards have no horizontal overflow; repeated listing reuses the extraction cache; no browser exceptions');
    writeFileSync(join(artifacts, 'report.json'), JSON.stringify({passed, errors}, null, 2));
    console.log(JSON.stringify({passed, artifacts}, null, 2));
} finally {
    for (const request of pending.values()) clearTimeout(request.timer);
    socket?.close();
    browser.kill();
    await runtime.close();
    await Bun.sleep(350);
    rmSync(directory, {recursive: true, force: true, maxRetries: 5, retryDelay: 200});
}
