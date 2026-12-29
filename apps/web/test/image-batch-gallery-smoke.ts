import {fixtureCanvasCommand} from '../../server/test/fixtures/canvasCommand';
// Run after `bun run --filter '@h3-video/web' build`.
// Uses an isolated project and local PNG/MP4 fixtures; no model requests.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {imageCreationFixture, fixturePng} from '../../server/test/fixtures/imageCreation';
import {mediaToolPath, runFrameTool} from '../../server/src/modules/media/ffmpegFrames';

const root = resolve(import.meta.dir, '../../..');
const directory = mkdtempSync(join(tmpdir(), 'h3-image-gallery-ui-'));
const output = join(root, '.cache/image-batch-gallery-validation');
mkdirSync(output, {recursive: true});
const fixture = await imageCreationFixture(directory, join(root, 'build/web'));
const landscapeVideoFile = join(directory, 'landscape.mp4');
const portraitVideoFile = join(directory, 'portrait.mp4');
await runFrameTool('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=10:duration=1', '-an', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', mediaToolPath(landscapeVideoFile)]);
await runFrameTool('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=360x640:rate=10:duration=1', '-an', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', mediaToolPath(portraitVideoFile)]);

async function api(path: string, body?: unknown, method = body ? 'POST' : 'GET') {body=await fixtureCanvasCommand(fixture.runtime.url,path,body,method);
    const response = await fetch(fixture.runtime.url + path, {
        method,
        headers: {'Content-Type': 'application/json'},
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    const result = await response.json();
    assert(response.ok, result.message);
    return result.data;
}

const project = await api('/api/canvas-projects', {
    requestId: crypto.randomUUID(),
    name: '图片批次展示验证',
    directory
});
const canvasId = project.firstCanvas.id;

async function uploadVideo(name: string, path: string) {
    const response = await fetch(fixture.runtime.url + `/api/uploads?name=${encodeURIComponent(name)}`, {
        method: 'POST', headers: {'Content-Type': 'video/mp4'}, body: readFileSync(path),
    });
    const uploaded = await response.json();
    assert.equal(uploaded.code, 201);
    return uploaded.data.url as string;
}

const landscapeVideoUrl = await uploadVideo('legacy-landscape.mp4', landscapeVideoFile);
const portraitVideoUrl = await uploadVideo('legacy-portrait.mp4', portraitVideoFile);
const assets = [];
for (let i = 0; i < 4; i++) {
    const dimensions = i === 1 ? [270, 480] : i === 2 ? [360, 360] : [480, 270];
    const uploaded = await (await fetch(fixture.runtime.url + `/api/uploads?name=gallery-${i}.png`, {
        method: 'POST', headers: {'Content-Type': 'image/png'}, body: fixturePng(i, dimensions[0], dimensions[1]),
    })).json();
    assert.equal(uploaded.code, 201);
    assets.push({
        assetId: `gallery-${i}`,
        kind: 'image',
        url: uploaded.data.url,
        mimeType: 'image/png',
        size: uploaded.data.size
    });
}
const batch = {
    jobId: 'gallery-batch',
    clientRequestId: 'gallery-request',
    taskType: 'image',
    modelId: 'image-model',
    status: 'succeeded',
    createdAt: Date.now(),
    prompt: '图片批次展示验证',
    params: {ratio: '16:9', resolution: '720p', count: 4},
    assets,
};
await api('/api/canvases/' + canvasId, {
    toonflowCanvas: true, version: 2,
    nodes: [{
        id: 'gallery', type: 'imageGeneration', position: {x: 90, y: 110}, data: {
            label: '图片生成', status: 'done', projectId: project.id, canvasId, modelId: 'image-model',
            prompt: batch.prompt, params: batch.params, url: assets[0].url, selectedImageAssetId: assets[0].assetId,
            imageBatches: [batch], resultAssets: assets,
        }
    },
        {
            id: 'legacy-landscape',
            type: 'image',
            position: {x: 560, y: 110},
            style: {width: '240px'},
            data: {label: '旧横图', url: assets[0].url, status: 'done'}
        },
        {
            id: 'legacy-portrait',
            type: 'imageGeneration',
            position: {x: 870, y: 110},
            style: {width: '420px'},
            data: {label: '旧竖图', url: assets[1].url, status: 'done'}
        },
        {
            id: 'new-uploaded-image',
            type: 'image',
            position: {x: 1120, y: 110},
            data: {label: '新上传图片', url: assets[0].url, status: 'done'}
        },
        {
            id: 'user-sized-image',
            type: 'image',
            position: {x: 560, y: 470},
            style: {width: '460px'},
            data: {label: '手动调整', width: 460, height: 200, url: assets[0].url, status: 'done'}
        },
        {
            id: 'legacy-video-landscape',
            type: 'video',
            position: {x: 90, y: 750},
            style: {width: '260px'},
            data: {label: '旧横屏视频', url: landscapeVideoUrl, status: 'done'}
        },
        {
            id: 'legacy-video-portrait',
            type: 'video',
            position: {x: 500, y: 750},
            style: {width: '260px'},
            data: {label: '旧竖屏视频', url: portraitVideoUrl, status: 'done'}
        },
        {
            id: 'user-sized-video',
            type: 'video',
            position: {x: 880, y: 750},
            style: {width: '460px'},
            data: {label: '手动调整视频', width: 460, height: 200, url: landscapeVideoUrl, status: 'done'}
        },
        {
            id: 'generated-video-landscape',
            type: 'videoGeneration',
            position: {x: 90, y: 1450},
            style: {width: '300px'},
            data: {label: '旧横屏生成视频', url: landscapeVideoUrl, status: 'done'}
        },
        {
            id: 'generated-video-portrait',
            type: 'videoGeneration',
            position: {x: 500, y: 1450},
            style: {width: '300px'},
            data: {label: '旧竖屏生成视频', url: portraitVideoUrl, status: 'done'}
        },
        {
            id: 'generated-video-custom',
            type: 'videoGeneration',
            position: {x: 880, y: 1450},
            style: {width: '460px'},
            data: {label: '手动调整生成视频', width: 460, height: 200, url: landscapeVideoUrl, status: 'done'}
        },
    ],
    edges: [], viewport: {x: 0, y: 0, zoom: 1},
}, 'PUT');

const browser = spawn(process.env.EDGE_EXECUTABLE || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--remote-debugging-port=0',
    `--user-data-dir=${join(directory, 'browser')}`, 'about:blank',
], {windowsHide: true, stdio: 'ignore'});
let socket: WebSocket | undefined, nextId = 0;
const pending = new Map<number, {
    resolve: (value: any) => void;
    reject: (error: Error) => void;
    timer: ReturnType<typeof setTimeout>
}>();
const errors: string[] = [];

function send(method: string, params: Record<string, unknown> = {}): Promise<any> {
    return new Promise((resolvePromise, reject) => {
        const id = ++nextId;
        const timer = setTimeout(() => {
            pending.delete(id);
            reject(Error(`CDP timeout: ${method}`));
        }, 15000);
        pending.set(id, {resolve: resolvePromise, reject, timer});
        socket!.send(JSON.stringify({id, method, params}));
    });
}

async function evaluate(expression: string) {
    const result = await send('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true});
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result?.value;
}

async function until(expression: string, label: string) {
    for (let i = 0; i < 150; i++) {
        if (await evaluate(expression)) return;
        await Bun.sleep(100);
    }
    throw Error(label + ': ' + await evaluate('document.body.innerText.slice(-1500)'));
}

async function screenshot(name: string) {
    await Bun.sleep(200);
    const result = await send('Page.captureScreenshot', {format: 'png'});
    writeFileSync(join(output, `${name}.png`), Buffer.from(result.data, 'base64'));
}

try {
    const portFile = join(directory, 'browser', 'DevToolsActivePort');
    for (let i = 0; i < 100 && !existsSync(portFile); i++) await Bun.sleep(100);
    assert(existsSync(portFile), 'Edge did not start');
    const port = readFileSync(portFile, 'utf8').split(/\r?\n/)[0];
    const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    socket = new WebSocket(targets.find((item: any) => item.type === 'page').webSocketDebuggerUrl);
    await new Promise((done, reject) => {
        socket!.addEventListener('open', done, {once: true});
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
    await send('Emulation.setDeviceMetricsOverride', {width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false});
    await send('Page.navigate', {url: `${fixture.runtime.url}/?project=${project.id}&canvas=${canvasId}`});
    await until("document.querySelector('.imageBatchTrigger')?.textContent.trim()==='4张' && !document.querySelector('.canvasLoading')", 'batch entry');
    await until("fetch('/api/canvases/'+decodeURIComponent(location.pathname.split('/canvas/')[1] || '')).then(r=>r.json()).then(r=>{const nodes=r.data.nodes;return !nodes.find(n=>n.id==='legacy-landscape').style?.width && !nodes.find(n=>n.id==='legacy-portrait').style?.width && nodes.find(n=>n.id==='user-sized-image').style?.width==='460px' && !nodes.find(n=>n.id==='legacy-video-landscape').style?.width && !nodes.find(n=>n.id==='legacy-video-portrait').style?.width && nodes.find(n=>n.id==='user-sized-video').style?.width==='460px' && !nodes.find(n=>n.id==='generated-video-landscape').style?.width && !nodes.find(n=>n.id==='generated-video-portrait').style?.width && nodes.find(n=>n.id==='generated-video-custom').style?.width==='460px'})", 'legacy media width migration saved');
    await until("(()=>{const ids=['legacy-video-landscape','legacy-video-portrait','user-sized-video','generated-video-landscape','generated-video-portrait','generated-video-custom'];return ids.every(id=>{const video=document.querySelector('[data-id=\"'+id+'\"] .assetMedia video,[data-id=\"'+id+'\"] .videoResultPreview video');return video?.readyState>=1&&video.videoWidth>0})})()", 'video metadata loaded');
    assert.equal(await evaluate("document.querySelectorAll('.imageStackSheet').length"), 3);
    assert(await evaluate("(()=>{const image=document.querySelector('.imageStackSheet.front img').getBoundingClientRect();return image.width<=160&&image.height<=130&&Math.abs(image.width/image.height-16/9)<0.03})()"), 'new generated image fits the reference size and keeps its natural aspect ratio');
    const legacyMedia = await evaluate("(()=>{const read=id=>{const node=document.querySelector('[data-id=\"'+id+'\"]'),img=node.querySelector('.assetMedia img,.imageMediaCard>img');return {outer:node.getBoundingClientRect().width,image:img.getBoundingClientRect().toJSON(),ratio:img.naturalWidth/img.naturalHeight}};return {landscape:read('legacy-landscape'),portrait:read('legacy-portrait'),custom:read('user-sized-image')}})()");
    assert(Math.abs(legacyMedia.landscape.image.width / legacyMedia.landscape.image.height - legacyMedia.landscape.ratio) < 0.03, 'legacy landscape node follows image ratio: ' + JSON.stringify(legacyMedia));
    assert(legacyMedia.portrait.image.height > legacyMedia.portrait.image.width && Math.abs(legacyMedia.portrait.image.width / legacyMedia.portrait.image.height - legacyMedia.portrait.ratio) < 0.03, 'legacy portrait node follows image ratio: ' + JSON.stringify(legacyMedia));
    assert(legacyMedia.landscape.outer <= 180 && legacyMedia.portrait.outer <= 180 && legacyMedia.landscape.image.width <= 160 && legacyMedia.landscape.image.height <= 130 && legacyMedia.portrait.image.width <= 160 && legacyMedia.portrait.image.height <= 130, 'legacy images stay within the reference media bounds: ' + JSON.stringify(legacyMedia));
    const newUploadedImage = await evaluate("(()=>{const node=document.querySelector('[data-id=\"new-uploaded-image\"]'),img=node.querySelector('.assetMedia img'),box=img.getBoundingClientRect();return {outer:node.getBoundingClientRect().width,box:box.toJSON(),ratio:img.naturalWidth/img.naturalHeight}})()");
    assert(newUploadedImage.outer <= 180 && newUploadedImage.box.width <= 160 && newUploadedImage.box.height <= 130 && Math.abs(newUploadedImage.box.width / newUploadedImage.box.height - newUploadedImage.ratio) < 0.03, 'new uploaded image fits the reference size and keeps its natural aspect ratio: ' + JSON.stringify(newUploadedImage));
    assert(legacyMedia.custom.outer > 450, 'explicitly resized image keeps custom width: ' + JSON.stringify(legacyMedia));
    const legacyVideos = await evaluate("(()=>{const read=id=>{const node=document.querySelector('[data-id=\"'+id+'\"]'),video=node.querySelector('.assetMedia video');return {outer:node.getBoundingClientRect().width,media:video.getBoundingClientRect().toJSON(),ratio:video.videoWidth/video.videoHeight,dimensions:[video.videoWidth,video.videoHeight]}};return {landscape:read('legacy-video-landscape'),portrait:read('legacy-video-portrait'),custom:read('user-sized-video')}})()");
    assert(legacyVideos.landscape.media.width > legacyVideos.landscape.media.height && Math.abs(legacyVideos.landscape.media.width / legacyVideos.landscape.media.height - legacyVideos.landscape.ratio) < 0.03, 'legacy landscape video follows its media ratio: ' + JSON.stringify(legacyVideos));
    assert(legacyVideos.portrait.media.height > legacyVideos.portrait.media.width && Math.abs(legacyVideos.portrait.media.width / legacyVideos.portrait.media.height - legacyVideos.portrait.ratio) < 0.03, 'legacy portrait video follows its media ratio: ' + JSON.stringify(legacyVideos));
    assert(legacyVideos.landscape.outer <= 180 && legacyVideos.portrait.outer <= 180 && legacyVideos.landscape.media.width <= 160 && legacyVideos.landscape.media.height <= 130 && legacyVideos.portrait.media.width <= 160 && legacyVideos.portrait.media.height <= 130, 'ordinary video nodes stay within the reference media bounds: ' + JSON.stringify(legacyVideos));
    assert(legacyVideos.custom.outer > 450, 'explicitly resized video keeps custom width: ' + JSON.stringify(legacyVideos));
    const generatedVideos = await evaluate("(()=>{const read=id=>{const node=document.querySelector('[data-id=\"'+id+'\"]'),video=node.querySelector('.videoResultPreview video');return {outer:node.getBoundingClientRect().width,media:video.getBoundingClientRect().toJSON(),ratio:video.videoWidth/video.videoHeight}};return {landscape:read('generated-video-landscape'),portrait:read('generated-video-portrait'),custom:read('generated-video-custom')}})()");
    assert(generatedVideos.landscape.media.width > generatedVideos.landscape.media.height && Math.abs(generatedVideos.landscape.media.width / generatedVideos.landscape.media.height - generatedVideos.landscape.ratio) < 0.03, 'generated landscape video follows its media ratio: ' + JSON.stringify(generatedVideos));
    assert(generatedVideos.portrait.media.height > generatedVideos.portrait.media.width && Math.abs(generatedVideos.portrait.media.width / generatedVideos.portrait.media.height - generatedVideos.portrait.ratio) < 0.03, 'generated portrait video follows its media ratio: ' + JSON.stringify(generatedVideos));
    assert(generatedVideos.landscape.outer <= 180 && generatedVideos.portrait.outer <= 180 && generatedVideos.landscape.media.width <= 160 && generatedVideos.landscape.media.height <= 130 && generatedVideos.portrait.media.width <= 160 && generatedVideos.portrait.media.height <= 130, 'generated video nodes stay within the reference media bounds: ' + JSON.stringify(generatedVideos));
    assert(generatedVideos.custom.outer > 450, 'explicitly resized generated video keeps custom width: ' + JSON.stringify(generatedVideos));
    await send('Emulation.setDeviceMetricsOverride', {width: 1440, height: 2200, deviceScaleFactor: 1, mobile: false});
    await screenshot('video-adaptive-1440');
    await send('Emulation.setDeviceMetricsOverride', {width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false});
    await evaluate("document.querySelector('[data-id=\"legacy-video-landscape\"] .assetMedia video').click()");
    await until("document.querySelector('[data-id=\"legacy-video-landscape\"] .nodeSkeleton').classList.contains('selected')", 'ordinary video selected');
    await Bun.sleep(350);
    await until("getComputedStyle(document.querySelector('.nodeComposer')).display==='block'&&!!document.querySelector('.nodeComposer .assetComposer')", 'ordinary video composer');
    assert.equal(await evaluate("!!document.querySelector('.selectionToolbar')"), false, 'ordinary video has one editor');
    assert(await evaluate("['素材库','更换','添加到素材库'].every(label=>[...document.querySelectorAll('.nodeComposer button')].some(button=>button.textContent.trim()===label))"), 'ordinary video exposes media actions in composer');
    assert(await evaluate("(()=>{const r=document.querySelector('.nodeComposer').getBoundingClientRect();return r.left>=0&&r.right<=innerWidth})()"), 'video composer fits the desktop viewport');
    await screenshot('ordinary-video-composer');
    assert.equal(await evaluate("!!document.querySelector('.el-image-viewer__wrapper,.el-dialog__wrapper')"), false, 'clicking an ordinary video does not open a media dialog');
    await evaluate("document.querySelector('[data-id=\"legacy-landscape\"] .assetMedia img').click()");
    await until("document.querySelector('[data-id=\"legacy-landscape\"] .nodeSkeleton').classList.contains('selected')", 'ordinary image selected');
    await Bun.sleep(350);
    await until("getComputedStyle(document.querySelector('.nodeComposer')).display==='block'&&!!document.querySelector('.nodeComposer .assetComposer')", 'ordinary image composer');
    assert.equal(await evaluate("!!document.querySelector('.selectionToolbar')"), false, 'ordinary image has one editor');
    assert(await evaluate("['素材库','更换','添加到素材库','编辑图片','图生图','转视频'].every(label=>[...document.querySelectorAll('.nodeComposer button')].some(button=>button.textContent.trim()===label))"), 'ordinary image exposes media actions in composer');
    await screenshot('ordinary-image-composer');
    for (const width of [1440, 1024, 768, 390]) {
        await send('Emulation.setDeviceMetricsOverride', {width, height: 900, deviceScaleFactor: 1, mobile: false});
        await until("(()=>{const e=document.querySelector('.nodeComposer');if(getComputedStyle(e).display==='none')return false;const r=e.getBoundingClientRect();return r.left>=-1&&r.right<=innerWidth+1&&r.top>=0&&r.bottom<=innerHeight+1})()", `image composer fits at ${width}px`);
        assert.equal(await evaluate("!!document.querySelector('.selectionToolbar')"), false, `no duplicate media toolbar at ${width}px`);
        if (width === 390) await screenshot('ordinary-image-composer-390');
    }
    await send('Emulation.setDeviceMetricsOverride', {width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false});
    assert.equal(await evaluate("!!document.querySelector('.el-image-viewer__wrapper')"), false, 'clicking an ordinary image does not open a lightbox');
    await evaluate("document.querySelector('.imageStackPreview').click()");
    assert.equal(await evaluate("!!document.querySelector('.imageBatchGallery')"), false, 'clicking the node media only selects the node; the batch button opens the gallery');
    await screenshot('collapsed-1440');
    await evaluate("document.querySelector('.imageBatchTrigger').click()");
    await until("document.querySelectorAll('.imageBatchGalleryItem').length===4", 'four gallery tiles');
    assert.equal(await evaluate("document.querySelectorAll('.imageBatchGalleryItem button[aria-pressed=\"true\"]').length"), 1);
    assert(await evaluate("[...document.querySelectorAll('.imageBatchGalleryItem a')].every(e=>new URL(e.href).searchParams.get('download')==='true'&&e.hasAttribute('download'))"));
    for (const width of [1440, 1024, 768, 390]) {
        await send('Emulation.setDeviceMetricsOverride', {width, height: 900, deviceScaleFactor: 1, mobile: false});
        await until(`(()=>{const e=document.querySelector('.imageBatchGallery');const r=e.getBoundingClientRect();return r.left>=-1&&r.right<=innerWidth+1})()`, `dialog fits ${width}px`);
        assert(await evaluate("[...document.querySelectorAll('.imageBatchGalleryItem')].every(e=>{const r=e.getBoundingClientRect();return r.left>=-1&&r.right<=innerWidth+1})"), `tiles fit ${width}px`);
        if (width === 1440) assert(await evaluate("Math.abs(document.querySelectorAll('.imageBatchGalleryItem')[0].getBoundingClientRect().top-document.querySelectorAll('.imageBatchGalleryItem')[1].getBoundingClientRect().top)<2 && document.querySelectorAll('.imageBatchGalleryItem')[2].getBoundingClientRect().top>document.querySelectorAll('.imageBatchGalleryItem')[0].getBoundingClientRect().top"), 'gallery uses two rows and columns');
        if (width === 390) assert(await evaluate("[...document.querySelectorAll('.imageBatchGalleryActions')].every(e=>getComputedStyle(e).opacity==='1')"), 'mobile actions remain visible');
        await screenshot(`expanded-${width}`);
    }
    await send('Emulation.setDeviceMetricsOverride', {width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false});
    await evaluate("document.querySelectorAll('.imageBatchGalleryItem button')[1].click()");
    await until("(()=>{const image=document.querySelector('.imageStackSheet.front img').getBoundingClientRect();return image.height>image.width&&Math.abs(image.width/image.height-270/480)<0.03})()", 'portrait output resizes to its own aspect ratio');
    assert.equal(await evaluate("document.querySelectorAll('.imageBatchGalleryItem button[aria-pressed=\"true\"]').length"), 1);
    assert(await evaluate("document.querySelectorAll('.imageBatchGalleryItem button[aria-pressed=\"true\"]')[0].closest('.imageBatchGalleryItem').querySelector('img').src===document.querySelector('.imageStackSheet.front img').src"), 'main image follows selection');
    await evaluate("document.querySelector('.imageBatchGallery .el-dialog__headerbtn').click()");
    await until("(()=>{const dialog=document.querySelector('.imageBatchGallery');return !dialog || !dialog.getClientRects().length})()", 'close button closes gallery');
    await until("fetch('/api/canvases/'+decodeURIComponent(location.pathname.split('/canvas/')[1] || '')).then(r=>r.json()).then(r=>r.data.nodes.find(n=>n.id==='gallery').data.selectedImageAssetId==='gallery-1')", 'main image saved');
    await send('Page.reload');
    await until("document.querySelector('.imageStackSheet.front img')?.src.includes('gallery-1') || document.querySelector('.candidateStrip button.active')?.getAttribute('aria-label')==='设为输出：gallery-1'", 'main image restored');
    await until("(()=>{const old=document.querySelector('[data-id=\"legacy-landscape\"] .assetMedia img'),custom=document.querySelector('[data-id=\"user-sized-image\"]');if(!old?.naturalWidth||!custom||Math.abs(old.getBoundingClientRect().width/old.getBoundingClientRect().height-old.naturalWidth/old.naturalHeight)>=0.03||custom.getBoundingClientRect().width<=450)return false;return [['legacy-video-landscape','.assetMedia video',false],['legacy-video-portrait','.assetMedia video',true],['generated-video-landscape','.videoResultPreview video',false],['generated-video-portrait','.videoResultPreview video',true]].every(([id,selector,portrait])=>{const video=document.querySelector('[data-id=\"'+id+'\"] '+selector);if(!video?.videoWidth)return false;const box=video.getBoundingClientRect();return (portrait?box.height>box.width:box.width>box.height)&&Math.abs(box.width/box.height-video.videoWidth/video.videoHeight)<0.03})&&['user-sized-video','generated-video-custom'].every(id=>document.querySelector('[data-id=\"'+id+'\"]')?.getBoundingClientRect().width>450)})()", 'migrated image and video sizes survive reload');
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({passed: true, screenshots: output}, null, 2));
} catch (error) {
    if (socket?.readyState === WebSocket.OPEN) await screenshot('failure').catch(() => undefined);
    throw error;
} finally {
    for (const request of pending.values()) clearTimeout(request.timer);
    socket?.close();
    if (browser.exitCode === null) {
        browser.kill();
        await Promise.race([new Promise(done => browser.once('exit', done)), Bun.sleep(3000)]);
    }
    await fixture.close();
    assert.equal(dirname(directory), resolve(tmpdir()));
    // Edge's child processes can release the profile files shortly after the parent exits.
    for (let attempt = 0; attempt < 30; attempt++) {
        try {
            rmSync(directory, {recursive: true, force: true, maxRetries: 2, retryDelay: 100});
            break;
        } catch (error) {
            if (attempt === 29) throw error;
            await Bun.sleep(200);
        }
    }
}
