// UI + real persistence/FFmpeg against isolated, deterministic model responses.
// Usage: bun apps/web/test/agent-project-smoke.ts <backpack example directory>
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync, readdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join, resolve, basename} from 'node:path';
import {attachmentFixture} from '../../server/test/fixtures/creationAttachments';
import {agentNodeId, defaultAgentSettings, type AgentArtifacts, type AgentState} from '@h3-video/shared/agentProject';

const example = resolve(process.argv[2] || process.env.AGENT_EXAMPLE || '');
assert(existsSync(join(example, '任务说明.json')), 'Pass the backpack example directory');
const task = JSON.parse(readFileSync(join(example, '任务说明.json'), 'utf8'));
const prompt = readFileSync(join(example, '给Agent的任务.txt'), 'utf8');
const root = resolve(import.meta.dir, '../../..'), directory = mkdtempSync(join(tmpdir(), 'h3-agent-ui-'));
const artifacts = resolve(root, '.cache/agent-validation');
mkdirSync(artifacts, {recursive: true});
const fixture = await attachmentFixture(directory, resolve(root, 'build/web'));
fixture.store.saveDefaults({text: 'vision', image: 'gpt-image', video: 'cloud-video'});
const wsl = process.platform === 'win32' && !process.env.FFMPEG_PATH;
const mediaPath = (path: string) => wsl ? '/mnt/' + path[0]!.toLowerCase() + path.slice(2).replaceAll('\\', '/') : path;

async function media(binary: string, args: string[]) {
    const child = Bun.spawn(wsl ? ['wsl.exe', '--exec', binary, ...args] : [binary === 'ffmpeg' ? process.env.FFMPEG_PATH || binary : process.env.FFPROBE_PATH || binary, ...args], {
        stdout: 'pipe',
        stderr: 'pipe'
    });
    const [output, error] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()]);
    assert.equal(await child.exited, 0, error);
    return output;
}

const source = join(directory, 'fixture-motion.mp4');
await media('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=160x288:rate=24', '-t', '15', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', mediaPath(source)]);
fixture.controls.videoBytes = readFileSync(source);
fixture.controls.videoStatus = 'Succeed';
fixture.controls.textDelay = 700;
let expectedPlan: AgentArtifacts;
fixture.controls.agentPlan = input => {
    if (!input.references) return null;
    const ref = (name: string) => input.references.find((r: any) => r.name === name)?.id;
    assert(ref('backpack_hero.png'));
    assert(ref('meeting_environment.png'));
    const propNames = ['一本A4笔记本', '一个水杯', '一件薄外套'];
    const shots = [
        ['整理出门物品', 4, '桌面', '人物将三件物品放在桌面，今天需要的物品完整出现。', '今天需要的，刚刚好'],
        ['检查三件物品', 4, '桌面', '同一人物整理A4笔记本、水杯、薄外套。', '今天需要的，刚刚好'],
        ['背包完整展示', 5, '桌面', '藏蓝织物背包完整入镜，橙色提手与前拉链口袋清楚。', ''],
        ['展示前袋与背带', 6, '桌面', '同一背包轻轻转动，前袋与双肩背带保持。', ''],
        ['放入笔记本', 4, '装包', '打开同一背包，人物把A4笔记本实际放入包内。', ''],
        ['放入水杯', 4, '装包', '笔记本保留在包内，人物接着把水杯放入。', ''],
        ['放入薄外套', 5, '装包', '两件物品保留，人物把薄外套放入，物品不消失、不穿模。', ''],
        ['背起背包', 6, '通勤', '人物收好三件物品，背起同一个橙色提手背包。', ''],
        ['进入办公室', 6, '通勤', '相同衣服的人物背着同一款背包走入参考办公室。', ''],
        ['提手与缝线', 4, '细节', '镜头轻微移动，展示橙色提手及缝线。', ''],
        ['前袋细节', 4, '细节', '手自然拉动前袋拉链，背包材质和外观不变。', ''],
        ['出发收尾', 8, '收尾', '同一人物拿起同一背包自然走动，留出完整字幕安全区。', '轻装出发，带上今天需要的'],
    ] as const;
    expectedPlan = {
        title: task.title,
        script: readFileSync(join(example, '09_实用场景任务/固定脚本/backpack_ad.txt'), 'utf8'),
        characters: '同一位通勤人物，白衬衫与深色长裤；服装与外貌保持一致',
        setting: '出门前桌面及所提供的办公室',
        style: '写实商品广告；不添加防水等级、容量升数、承重、认证、价格、获奖或购买网址',
        output: {width: task.output_width, height: task.output_height, fps: task.fps},
        assets: [
            {
                id: 'bag',
                kind: 'product',
                title: '城市通勤包 B1',
                prompt: '藏蓝色织物、橙色提手、一个前拉链口袋、双肩背带',
                adoptedReferenceId: ref('backpack_hero.png'),
                referenceIds: [],
                locked: false
            },
            {
                id: 'office',
                kind: 'scene',
                title: '办公室',
                prompt: '使用所提供的办公室参考',
                adoptedReferenceId: ref('meeting_environment.png'),
                referenceIds: [],
                locked: false
            },
            {
                id: 'person',
                kind: 'character',
                title: '通勤人物',
                prompt: '固定身份的写实通勤人物，清楚展示面部和身体比例',
                referenceIds: [],
                locked: false
            },
            {
                id: 'outfit',
                kind: 'look',
                title: '通勤造型',
                prompt: '采用同一人物，白衬衫和深色长裤',
                parentId: 'person',
                referenceIds: [],
                locked: false
            },
            ...propNames.map((title, i) => ({
                id: 'prop-' + i,
                kind: 'prop' as const,
                title,
                prompt: title + '，写实商品道具参考',
                referenceIds: [],
                locked: false
            })),
        ],
        shots: shots.map(([title, duration, scene, script, subtitle], i) => ({
            id: 'shot-' + (i + 1),
            title,
            duration,
            scene,
            script,
            prompt: script + '；保持背包外观和人物服装连续，不编造商品卖点',
            subtitle,
            camera: '自然平稳移动',
            narration: i === 2 ? '城市通勤包 B1' : '',
            assetIds: ['bag', 'outfit', ...(i === 8 ? ['office'] : []), ...(i < 7 ? ['prop-0', 'prop-1', 'prop-2'] : [])],
            referenceIds: [],
            locked: false
        }))
    };
    return {
        reply: '已将资料映射到画布：7项资产、12个镜头，总计60秒。按场景组织引用，开始制作分镜图和视频。',
        goal: 'film',
        artifacts: expectedPlan
    };
};
const browser = spawn(process.env.EDGE_EXECUTABLE || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--remote-debugging-port=0', `--user-data-dir=${join(directory, 'browser')}`, 'about:blank'], {
    windowsHide: true,
    stdio: 'ignore'
});
let socket: WebSocket | undefined, sequence = 0;
const pending = new Map<number, {
    resolve: (value: any) => void;
    reject: (e: Error) => void;
    timer: ReturnType<typeof setTimeout>
}>();
const errors: string[] = [], passed: string[] = [], screenshotWarnings: string[] = [];

function send(method: string, params: any = {}, timeoutMs = 20000): Promise<any> {
    return new Promise((resolve, reject) => {
        const id = ++sequence, timer = setTimeout(() => {
            pending.delete(id);
            reject(Error('CDP timeout: ' + method));
        }, timeoutMs);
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

async function until(expression: string, label: string, seconds = 30) {
    for (let i = 0; i < seconds * 10; i++) {
        if (await evaluate(expression)) return;
        await Bun.sleep(100);
    }
    throw Error(label + ' / ' + await evaluate('document.body.innerText.slice(-4000)'));
}

async function reload() {
    await evaluate('window.__assistantSmokeReload=true');
    await send('Page.reload');
    await until("!window.__assistantSmokeReload&&!!document.querySelector('.appShell')&&!document.querySelector('.appShell').inert", 'fresh page reload');
}

async function click(selector: string) {
    await until(`${visible(selector)}&&!${visible(selector)}.matches(':disabled')`, 'enabled ' + selector);
    await evaluate(`${visible(selector)}.click()`);
}

async function clickText(selector: string, value: string) {
    const target = `[...document.querySelectorAll(${JSON.stringify(selector)})].find(e=>e.getClientRects().length&&e.textContent.trim()===${JSON.stringify(value)})`;
    await until(`${target}&&!${target}.matches(':disabled')`, 'enabled ' + value);
    await evaluate(`${target}.click()`);
}

async function fill(selector: string, value: string) {
    await evaluate(`(()=>{const e=${visible(selector)};e.value=${JSON.stringify(value)};e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
}

async function screenshot(name: string) {
    try {
        const result = await send('Page.captureScreenshot', {format: 'png', captureBeyondViewport: false}, 8000);
        writeFileSync(join(artifacts, name + '.png'), Buffer.from(result.data, 'base64'));
    } catch (error) {
        const warning = `${name}: ${String(error)}`;
        screenshotWarnings.push(warning);
        console.warn('Optional screenshot skipped: ' + warning);
    }
}

async function api(path: string) {
    const response = await fetch(fixture.runtime.url + path);
    const result = await response.json() as any;
    assert.equal(response.status, 200, result.message);
    return result.data;
}

async function waitForRun(id: string, status: string, seconds = 30) {
    for (let i = 0; i < seconds * 10; i++) {
        const current = await api(`/api/projects/${id}/agent`);
        if (current.run?.status === status) return current;
        if (current.run?.status === 'failed') throw Error(current.run.error);
        await Bun.sleep(100);
    }
    throw Error('Run did not reach ' + status);
}

const files = (dir: string): string[] => readdirSync(dir, {withFileTypes: true}).flatMap(entry => entry.isDirectory() ? files(join(dir, entry.name)) : [join(dir, entry.name)]);
let projectId = '', elapsed = 0;
try {
    const portFile = join(directory, 'browser', 'DevToolsActivePort');
    for (let i = 0; i < 100 && !existsSync(portFile); i++) await Bun.sleep(100);
    const port = readFileSync(portFile, 'utf8').split('\n')[0],
        targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json() as any[];
    socket = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
    await new Promise((ok, no) => {
        socket!.addEventListener('open', ok, {once: true});
        socket!.addEventListener('error', no, {once: true});
    });
    socket.addEventListener('message', event => {
        const m = JSON.parse(String(event.data)), request = pending.get(m.id);
        if (request) {
            clearTimeout(request.timer);
            pending.delete(m.id);
            m.error ? request.reject(Error(JSON.stringify(m.error))) : request.resolve(m.result);
        }
        if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    });
    await send('Runtime.enable');
    await send('Page.enable');
    await send('Emulation.setDeviceMetricsOverride', {width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false});
    await send('Page.navigate', {url: fixture.runtime.url + '/app/home?desktop=1'});
    await until("!document.querySelector('.appShell')?.inert&&!!document.querySelector('.promptSubmit')", 'home ready');
    assert.equal(await evaluate("!!document.querySelector('.navItem[aria-label=\"AI 短剧\"]')"), false);
    assert((await evaluate("document.querySelector('.promptSubmit').textContent")).includes('选择工作目录'));
    await evaluate(`fetch('/api/workspace',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({root:${JSON.stringify(directory)}})})`);
    await reload();
    await until("!document.querySelector('.appShell')?.inert&&document.querySelector('.promptSubmit')?.textContent.includes('规划视频')", 'selected workspace restored');
    await click('.creationModeButton');
    await clickText('.creationModeOption', 'Agent 模式');
    await fill('.promptComposer textarea', prompt);
    await click('.promptComposer .agentSettingsButton');
    await evaluate("(()=>{const select=[...document.querySelectorAll('select[aria-label=\"Agent 制作方式\"]')].find(e=>e.getClientRects().length);select.value='auto';select.dispatchEvent(new Event('change',{bubbles:true}));})()");
    await click('.promptComposer .agentSettingsButton');
    const doc = await send('DOM.getDocument');
    const input = await send('DOM.querySelector', {
        nodeId: doc.root.nodeId,
        selector: '.promptComposer input[type=file]'
    });
    assert(input.nodeId);
    await send('DOM.setFileInputFiles', {nodeId: input.nodeId, files: files(example)});
    await until("document.querySelectorAll('.promptComposer .attachmentItem').length===7&&!document.querySelector('.promptComposer .attachmentState,.promptComposer .attachmentRetry')", 'all actual example attachments ready');
    await click('.creationModeButton');
    await clickText('.creationModeOption', '图片生成');
    assert.equal((await evaluate("document.querySelector('.promptComposer textarea').value")).replace(/\r\n/g, '\n'), prompt.replace(/\r\n/g, '\n'));
    assert.equal(await evaluate("document.querySelectorAll('.promptComposer .attachmentItem').length"), 7);
    await click('.creationModeButton');
    await clickText('.creationModeOption', 'Agent 模式');
    await screenshot('01-studio-agent');
    const started = Date.now();
    await click('.promptSubmit');
    await until("!!document.querySelector('.creationAssistant .user')&&!!document.querySelector('.canvasPage')", 'immediate canvas and first message');
    projectId = await evaluate("decodeURIComponent(location.pathname.split('/project/')[1]?.split('/')[0] || '')");
    assert(projectId);
    assert.equal((await evaluate("[...document.querySelectorAll('.creationAssistant .user .assistantText p')].map(p=>p.textContent).join(' ')")).replace(/\s+/g, ' ').trim(), prompt.replace(/\s+/g, ' ').trim());
    assert.equal(await evaluate("document.querySelectorAll('.creationAssistant .user .chips button').length"), 7);
    await screenshot('02-sources-and-agent');
    await reload();
    await until("!!document.querySelector('.creationAssistant')&&!document.querySelector('.appShell').inert", 'canvas restored');
    await waitForRun(projectId, 'done', 180);
    elapsed = (Date.now() - started) / 1000;
    const state = await api(`/api/projects/${projectId}/agent`) as AgentState;
    assert.equal(state.run?.status, 'done');
    assert.equal(state.messages.filter(m => m.role === 'user').length, 1);
    assert.equal(fixture.textRequests.length, 12);
    assert.equal(state.run?.loop?.status, 'yielded');
    assert.equal(state.run?.loop?.rounds, 12);
    assert.equal(state.run?.loop?.toolCalls, 16);
    assert.deepEqual(state.run?.operations?.map(op => op.tool), ['project.update', 'stage.deliver', 'media.generate', 'stage.deliver', 'media.generate', 'stage.deliver', 'media.generate', 'stage.deliver', 'production.merge', 'stage.deliver']);
    assert(state.run?.operations?.every(op => op.status === 'done'));
    assert.equal(state.artifacts.shots.length, task.planned_shots);
    assert.equal(state.artifacts.shots.reduce((n, s) => n + s.duration, 0), 60);
    const context = fixture.textRequests[0].messages.at(-1).content;
    const contextText = typeof context === 'string' ? context : context.find((p: any) => p.type === 'text').text;
    const parsed = JSON.parse(contextText);
    assert.equal(parsed.referenceText.length, 5);
    assert.equal(parsed.imageInput.observedIds.length, 2);
    assert(parsed.referenceText.some((r: any) => r.name === 'backpack.json' && r.text.includes('橙色提手')));
    assert.equal(fixture.imageRequests.length, 17);
    assert.equal(fixture.videoRequests.length, 12);
    assert.equal(state.tasks.filter(t => t.kind === 'asset').length, 5);
    assert(state.tasks.filter(t => t.kind === 'video').every(t => t.references.length === 1 && t.references[0]?.jobId));
    const graph = await api('/api/canvases/' + state.canvasId);
    assert.equal(graph.nodes.filter((n: any) => n.data.agentKind === 'shot').length, 12);
    assert.equal(graph.edges.filter((e: any) => e.data.kind === 'filmInput').length, 12);
    assert.equal((await api(`/api/projects/${projectId}/canvases`)).length, 1);
    const film = await api(`/api/projects/${projectId}/production`);
    assert.equal(film.status, 'done', film.error);
    const output = join(artifacts, 'final.mp4');
    writeFileSync(output, Buffer.from(await (await fetch(fixture.runtime.url + film.outputUrl)).arrayBuffer()));
    const metadata = JSON.parse(await media('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,width,height,r_frame_rate:format=duration', '-of', 'json', mediaPath(output)]));
    const video = metadata.streams.find((s: any) => s.codec_type === 'video');
    assert.equal(video.width, 768);
    assert.equal(video.height, 1366);
    assert.equal(video.r_frame_rate, '24/1');
    assert(Math.abs(Number(metadata.format.duration) - 60) < 0.15);
    const detail = await api('/api/projects/' + projectId);
    const subtitleFiles = files(join(detail.directory, 'production')).filter(path => path.endsWith('.ass'));
    assert(subtitleFiles.some(path => readFileSync(path, 'utf8').includes('轻装出发，带上今天需要的')));
    writeFileSync(join(artifacts, 'project-state.json'), JSON.stringify(state, null, 2));
    writeFileSync(join(artifacts, 'canvas.json'), JSON.stringify(graph, null, 2));
    await click('[aria-label="查看执行进度"]');
    await until("document.querySelectorAll('.executionHistory ol:last-of-type li').length===16", 'actual tool progress visible');
    assert.equal(await evaluate("document.querySelectorAll('.executionHistory ol:last-of-type .done').length"), 16);
    assert((await evaluate("document.querySelector('.executionHistory').textContent")).includes('制作视频 · 12 项'));
    await screenshot('06-execution-progress');
    await clickText('.creationAssistant .views button', '分镜');
    await clickText('.assetList button', '1 · 整理出门物品4 秒');
    await Bun.sleep(400);
    await screenshot('03-shot-workspace');
    await evaluate(`document.querySelector('[data-id="${agentNodeId('shot', 'shot-1')}"]').dispatchEvent(new MouseEvent('click',{bubbles:true}))`);
    await clickText('.agentCard button', '在创作助手中精修');
    await until("document.querySelector('[aria-label=\"助手操作范围\"]')?.value==='shot-1'", 'single shot in unified composer');
    await click('.backButton');
    await until(`${visible('.promptSubmit')}`, 'back to studio');
    await click('.creationModeButton');
    await clickText('.creationModeOption', '视频生成');
    await fill('.promptComposer textarea', '人物在车站等朋友，生成五秒视频。');
    await click('.promptSubmit');
    await until("!!document.querySelector('.plannerPage')", 'ordinary studio retains storyboard workflow');
    await screenshot('04-original-storyboard');
    passed.push('Agent mode in studio, no independent drama navigation; mode switching retains 7 real attachments and prompt');
    passed.push('Immediate canvas, right project Agent and automatic first message; reload does not submit twice');
    passed.push('7 assets, 12 shots, actual reference requests, 17 image jobs and 12 video jobs; one canonical canvas');
    passed.push('Actual FFmpeg 60s, 768x1366, 24fps MP4 with complete CTA subtitles');
    passed.push('Selected shot opens the unified composer; ordinary studio still opens storyboard planning');
    fixture.controls.agentPlan = null;
    fixture.controls.textDelay = 0;
    fixture.controls.rewrite = {
        reply: '请检查当前分镜',
        goal: 'images',
        artifacts: {...expectedPlan!, assets: [], shots: [{...expectedPlan!.shots[0]!, assetIds: [], referenceIds: []}]}
    };
    const stagedResponse = await fetch(fixture.runtime.url + '/api/agent-projects', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
            requestId: crypto.randomUUID(),
            name: '分阶段确认',
            directory,
            prompt: '制作一幅分镜图，先确认方案',
            attachmentIds: [],
            settings: {...defaultAgentSettings(), executionMode: 'staged', mode: 'staged'}
        })
    });
    assert.equal(stagedResponse.status, 200);
    const staged = (await stagedResponse.json()).data;
    projectId = staged.id;
    const beforeImages = fixture.imageRequests.length;
    await send('Page.navigate', {url: fixture.runtime.url + '/?desktop=1&project=' + staged.id + '&canvas=' + staged.firstCanvas.id});
    await until("!!document.querySelector('.proposalCard')&&!document.querySelector('.creationAssistant .working')", 'staged proposal visible');
    assert.equal(fixture.imageRequests.length, beforeImages);
    await screenshot('05-stage-confirmation');
    await clickText('.proposalCard button', '应用并分阶段制作');
    await until("!!document.querySelector('.taskStatus .continue')", 'stage continuation visible');
    await click('.taskStatus .continue');
    await waitForRun(projectId, 'done');
    const confirmed = await api(`/api/projects/${staged.id}/agent`);
    assert.equal(confirmed.proposals[0].status, 'applied');
    assert.equal(fixture.imageRequests.length, beforeImages + 1);
    passed.push('Staged UI waits before generation and Confirm and continue resumes exactly once');
    passed.push('Actual tool activity and stage results are visible without exposing model reasoning');
    fixture.controls.rewrite = {reply: '已读取新增资料，请说明下一步目标', goal: 'plan', artifacts: null};
    fixture.controls.textDelay = 250;
    const followupFile = join(directory, 'followup.md');
    writeFileSync(followupFile, '新增包装为蓝色。仅补充资料，暂不生成媒体。');
    const composerDoc = await send('DOM.getDocument'), composerInput = await send('DOM.querySelector', {
        nodeId: composerDoc.root.nodeId,
        selector: '.creationAssistant .composer input[type=file]'
    });
    await send('DOM.setFileInputFiles', {nodeId: composerInput.nodeId, files: [followupFile]});
    await until("document.querySelectorAll('.creationAssistant .composer .attachmentItem').length===1&&!document.querySelector('.creationAssistant .composer .attachmentState,.creationAssistant .composer .attachmentRetry')", 'followup attachment ready');
    assert.equal(await evaluate("document.querySelector('.creationAssistant .composer textarea').value"), '');
    const requestsBeforeFollowup = fixture.textRequests.length, mediaBeforeFollowup = fixture.imageRequests.length;
    await evaluate(`(()=>{const original=window.fetch;window.fetch=async(...args)=>{if(String(args[0]).endsWith('/agent/messages')){window.fetch=original;await original(...args);throw Error('fixture lost message response');}return original(...args);};})()`);
    await click('.creationAssistant .composer button[aria-label="发送创作消息"]');
    await until("document.querySelectorAll('.creationAssistant .user').length===2&&!document.querySelector('.creationAssistant .working')", 'attachment-only followup accepted');
    const afterFollowup = await api(`/api/projects/${staged.id}/agent`),
        followupId = afterFollowup.references.find((ref: any) => ref.name === 'followup.md').id;
    await reload();
    await until("!!document.querySelector('.creationAssistant')&&!document.querySelector('.appShell').inert&&document.querySelectorAll('.creationAssistant .composer .attachmentItem').length===1&&!document.querySelector('.creationAssistant .composer .attachmentState')", 'lost-response draft restored');
    await click('.creationAssistant .composer button[aria-label="发送创作消息"]');
    await until("document.querySelectorAll('.creationAssistant .composer .attachmentItem').length===0", 'idempotent retry clears draft');
    assert.equal(fixture.textRequests.length, requestsBeforeFollowup + 3);
    assert.equal(fixture.imageRequests.length, mediaBeforeFollowup);
    assert.equal((await api(`/api/projects/${staged.id}/agent`)).messages.filter((m: any) => m.role === 'user').length, 2);
    passed.push('Attachment-only followup survives a lost response and reload without duplicate messages or model calls');
    await click('[aria-label="引用项目资料"]');
    await until("[...document.querySelectorAll('.referencePicker label')].some(e=>e.getClientRects().length&&e.textContent.includes('followup.md'))", 'reference picker');
    await evaluate("[...document.querySelectorAll('.referencePicker label')].find(e=>e.getClientRects().length&&e.textContent.includes('followup.md')).querySelector('input').click()");
    await until(`fetch('/api/ui-state').then(r=>r.json()).then(r=>r.data['h3-assistant-ui-v1']?.projects[${JSON.stringify(projectId)}]?.draft?.referenceIds?.includes(${JSON.stringify(followupId)}))`, 'selected reference persisted');
    await reload();
    await until("document.querySelector('.creationAssistant .composer .chips')?.textContent.includes('followup.md')&&!document.querySelector('.appShell').inert", 'reference-only draft restored');
    await click('.creationAssistant .composer button[aria-label="发送创作消息"]');
    await until("document.querySelectorAll('.creationAssistant .user').length===3&&!document.querySelector('.creationAssistant .working')", 'reference-only followup');
    const refContent = fixture.textRequests.at(-1).messages.find((m: any) => m.role === 'user').content;
    const refContext = JSON.parse(typeof refContent === 'string' ? refContent : refContent.find((part: any) => part.type === 'text').text);
    assert.deepEqual(refContext.currentInput, {attachmentIds: [], referenceIds: [followupId]});
    await screenshot('07-followup-and-reference');
    passed.push('Reference-only draft restores and passes explicitly selected IDs into the Agent context');
    await clickText('.creationAssistant .views button', '分镜');
    await clickText('.assetList button', '1 · 整理出门物品4 秒');
    await clickText('.agentCard button', '移除镜头');
    await until("!document.querySelector('.vue-flow__node-storyboardShot')", 'shot and its derived nodes removed');
    let removed = await api(`/api/projects/${staged.id}/agent`);
    assert.equal(removed.artifacts.shots.length, 0);
    assert.equal(removed.tasks.length, 1);
    assert.equal((await fetch(fixture.runtime.url + removed.tasks[0].url)).status, 200);
    await reload();
    await until("!!document.querySelector('.creationAssistant')&&!document.querySelector('.appShell').inert", 'removed shot reload');
    assert.equal(await evaluate("document.querySelectorAll('.vue-flow__node-storyboardShot').length"), 0);
    await clickText('.creationAssistant .views button', '资产');
    await until(`!!document.querySelector('[data-id="${agentNodeId('ref', followupId)}"] .nodeSkeleton')`, 'reference node after reload');
    await evaluate(`document.querySelector('[data-id="${agentNodeId('ref', followupId)}"] .nodeSkeleton').click()`);
    await until("!!document.querySelector('.nodeComposer .agentCard')", 'reference composer after selection');
    await clickText('.nodeComposer .agentCard button', '移除资料');
    await until(`!document.querySelector('[data-id="${agentNodeId('ref', followupId)}"]')`, 'reference removed');
    removed = await api(`/api/projects/${staged.id}/agent`);
    assert(removed.references.find((ref: any) => ref.id === followupId).removedAt);
    assert.equal((await fetch(fixture.runtime.url + removed.references.find((ref: any) => ref.id === followupId).url)).status, 200);
    await reload();
    await until("!!document.querySelector('.creationAssistant')&&!document.querySelector('.appShell').inert", 'removed reference reload');
    assert.equal(await evaluate(`!!document.querySelector('[data-id="${agentNodeId('ref', followupId)}"]')`), false);
    await screenshot('08-persistent-removal');
    passed.push('Removing a shot and reference persists across reload while media files and history remain readable');
    assert.deepEqual(errors, []);
    writeFileSync(join(artifacts, 'report.json'), JSON.stringify({
        testMode: 'isolated model fixtures + actual browser, source attachments, persistence and FFmpeg',
        case: task.task_id,
        elapsedSeconds: elapsed,
        passed,
        errors,
        screenshotWarnings,
        metadata,
        limitations: ['Synthetic motion test footage, not AI-generated backpack advertising', 'Visual identity, actual packing actions and voiceover quality require live model acceptance']
    }, null, 2));
    console.log(JSON.stringify({passed, elapsedSeconds: elapsed, artifacts}, null, 2));
} catch (error) {
    const uiErrors = await evaluate("[...document.querySelectorAll('.errorMessage,.el-message')].map(e=>e.textContent)").catch(() => []);
    await screenshot('failure').catch(() => undefined);
    writeFileSync(join(artifacts, 'failure.json'), JSON.stringify({
        error: String(error),
        errors,
        uiErrors,
        passed
    }, null, 2));
    throw error;
} finally {
    if (projectId) await fetch(fixture.runtime.url + `/api/projects/${projectId}/agent/stop`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: '{}'
    }).catch(() => undefined);
    if (socket?.readyState === WebSocket.OPEN) await Promise.race([send('Browser.close'), new Promise(resolve => browser.once('exit', resolve))]).catch(() => undefined);
    for (const request of pending.values()) clearTimeout(request.timer);
    socket?.close();
    browser.kill();
    await Bun.sleep(350);
    await fixture.close();
    if (dirname(directory) !== resolve(tmpdir())) throw Error('Unexpected test path');
    try {
        rmSync(directory, {recursive: true, force: true, maxRetries: 10, retryDelay: 200});
    } catch (error) {
        if (!['EBUSY', 'EPERM'].includes((error as NodeJS.ErrnoException).code || '')) throw error;
        console.warn('Temporary browser profile is still closing: ' + directory);
    }
}
