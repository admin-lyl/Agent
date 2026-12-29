// Run after `bun run build`: bun apps/web/test/directory-picker-smoke.ts
// Tests actual UI/API behavior using isolated projects and simulated native results.
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {dirname, join, resolve} from "node:path";
import {startServer} from "../../server/src/runtime";
import {installDirectoryPicker} from "../../server/src/infrastructure/directoryPicker";

const directory = mkdtempSync(join(tmpdir(), "h3-picker-ui-"));
const selectedDirectory = join(directory, "中文 保存位置");
mkdirSync(selectedDirectory);
const projectDirectory = join(directory, "已有项目");
mkdirSync(projectDirectory);
writeFileSync(join(projectDirectory, "project.json"), JSON.stringify({
    id: "picker-project",
    name: "目录选择回归项目",
    createdAt: 1
}));
let selection: string | null = null, fail = false, supported = true;
let pendingChoice: (() => void) | undefined;
const calls: Array<{ path: string; title: string; desktop: boolean }> = [];
let browsing = 0;
let creationRequests = 0;

async function choose(path: string, title: string, desktop = false) {
    calls.push({path, title, desktop});
    await new Promise<void>(done => {
        pendingChoice = done;
    });
    pendingChoice = undefined;
    if (fail) throw Error("模拟系统选择器失败");
    return selection;
}

const runtime = await startServer({
    dataDirectory: directory, webDirectory: resolve("build/web"), configure(app) {
        app.use((req, _res, next) => {
            if (req.method === 'POST' && (['/api/projects', '/api/image-projects'].includes(req.path) || req.path.startsWith('/api/storyboard/'))) creationRequests++;
            next();
        });
        app.post("/api/workspace/directory-picker", (_req, res, next) => supported ? next() : res.json({available: false}));
        installDirectoryPicker(app, {defaultPath: () => directory, supported: true, choose});
        app.post("/api/desktop/choose-directory", async (req, res) => {
            try {
                res.json({path: await choose(String(req.query.path || ""), String(req.query.title || ""), true)});
            } catch {
                res.status(500).json({message: "模拟系统选择器失败"});
            }
        });
        app.get("/api/workspace/list", (_req, _res, next) => {
            browsing++;
            next();
        });
    }
});
runtime.database.query("INSERT OR REPLACE INTO settings VALUES('modelSetupV1','1')").run();
const browser = spawn(process.env.EDGE_EXECUTABLE || "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", [
    "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check", "--remote-debugging-port=0", `--user-data-dir=${join(directory, "browser")}`, "about:blank",
], {windowsHide: true, stdio: "ignore"});
let socket: WebSocket | undefined, sequence = 0;
const pending = new Map<number, {
    resolve: (value: any) => void;
    reject: (error: Error) => void;
    timer: ReturnType<typeof setTimeout>
}>();
const errors: string[] = [], passed: string[] = [];

function send(method: string, params: any = {}): Promise<any> {
    return new Promise((resolve, reject) => {
        const id = ++sequence;
        const timer = setTimeout(() => {
            pending.delete(id);
            reject(Error("CDP timeout: " + method));
        }, 15000);
        pending.set(id, {resolve, reject, timer});
        socket!.send(JSON.stringify({id, method, params}));
    });
}

async function evaluate(expression: string) {
    const result = await send("Runtime.evaluate", {expression, returnByValue: true, awaitPromise: true});
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result?.value;
}

async function until(check: () => Promise<unknown>) {
    for (let i = 0; i < 100; i++) {
        if (await check()) return;
        await Bun.sleep(100);
    }
    throw Error("UI timeout: " + await evaluate("document.body.innerText"));
}

const visible = (selector: string) => `[...document.querySelectorAll(${JSON.stringify(selector)})].find(e=>e.getClientRects().length)`;

async function click(label: string) {
    await evaluate(`[...document.querySelectorAll('button')].find(e=>e.getClientRects().length && (e.getAttribute('aria-label')===${JSON.stringify(label)} || e.textContent.trim()===${JSON.stringify(label)} || e.querySelector('strong')?.textContent===${JSON.stringify(label)})).click()`);
}

async function navigate(desktop: boolean) {
    await send("Page.navigate", {url: runtime.url + (desktop ? "/app/home?desktop=1" : "/")});
    await until(() => evaluate(`!!${visible('.workspaceChip')} && !document.querySelector('.appShell')?.inert && !document.querySelector('.projectLoading')`));
}

async function pick(label: string, desktop: boolean, path: string | null, selector?: string) {
    const previous = calls.length, previousBrowsing = browsing;
    selection = path;
    if (selector) await evaluate(`(${visible(selector)}).click()`);
    else await click(label);
    await until(async () => !!pendingChoice);
    assert.equal(calls.length, previous + 1);
    assert.equal(calls.at(-1)!.desktop, desktop);
    assert.equal(calls.at(-1)!.title, label === "打开已有项目" ? "打开已有项目" : "选择工作目录");
    assert.equal(browsing, previousBrowsing, "Native picker should not first browse folders");
    assert(!(await evaluate(`!!${visible('.workspaceBrowser')}`)), "Native picker should not show custom browser");
    // Repeated clicks must not spawn another picker or change the selection mode.
    await click("选择工作目录");
    await Bun.sleep(100);
    assert.equal(calls.length, previous + 1);
    pendingChoice!();
}

try {
    const portFile = join(directory, "browser", "DevToolsActivePort");
    for (let i = 0; i < 100 && !existsSync(portFile); i++) await Bun.sleep(100);
    const port = readFileSync(portFile, "utf8").split(/\r?\n/)[0];
    const tabs = await fetch(`http://127.0.0.1:${port}/json/list`).then(r => r.json());
    socket = new WebSocket(tabs.find((tab: any) => tab.type === "page").webSocketDebuggerUrl);
    await new Promise((done, reject) => {
        socket!.addEventListener("open", done, {once: true});
        socket!.addEventListener("error", reject, {once: true});
    });
    socket.addEventListener("message", event => {
        const message = JSON.parse(String(event.data)), request = pending.get(message.id);
        if (request) {
            pending.delete(message.id);
            clearTimeout(request.timer);
            message.error ? request.reject(Error(JSON.stringify(message.error))) : request.resolve(message.result);
        }
        if (message.method === "Runtime.exceptionThrown") errors.push(message.params.exceptionDetails.exception?.description || message.params.exceptionDetails.text);
    });
    await send("Runtime.enable");
    await send("Page.enable");
    await send("Emulation.setDeviceMetricsOverride", {width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false});
    for (const desktop of [false, true]) {
        await fetch(runtime.url + '/api/workspace', {
            method: 'PUT',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({root: ''})
        });
        await navigate(desktop);
        assert.equal(await evaluate("document.querySelector('.workspaceChip').textContent.trim()"), '选择工作目录');
        assert.equal(await evaluate("document.querySelector('.promptSubmit span').textContent"), '选择工作目录');
        assert(!(await evaluate("!!document.querySelector('.workspaceClear')")));
        await evaluate("(()=>{const input=document.querySelector('.promptComposer textarea');input.value='保留的创意';input.dispatchEvent(new Event('input',{bubbles:true}));})()");
        await pick("选择工作目录", desktop, null);
        await Bun.sleep(150);
        assert.equal((await (await fetch(runtime.url + '/api/workspace')).json()).data.root, '');
        assert.equal(await evaluate("document.querySelector('.promptComposer textarea').value"), '保留的创意');
        assert(!(await evaluate(`!!${visible('.workspaceBrowser')}`)));
        // Image and video submit buttons both choose a directory without starting work.
        await evaluate("document.querySelector('.creationModeButton').click()");
        await until(() => evaluate(`!!${visible('.creationModeOption')}`));
        await evaluate("[...document.querySelectorAll('.creationModeOption')].find(e=>e.textContent.trim()==='图片生成').click()");
        assert.equal(await evaluate("document.querySelector('.promptSubmit span').textContent"), '选择工作目录');
        await pick("选择工作目录", desktop, selectedDirectory, '.promptSubmit');
        await until(() => evaluate(`document.querySelector('.workspaceChip').title===${JSON.stringify(selectedDirectory)} && document.querySelector('.promptSubmit span').textContent==='生成图片'`));
        assert.equal((await (await fetch(runtime.url + "/api/workspace")).json()).data.root, selectedDirectory);
        assert.equal(creationRequests, 0);
        await evaluate("document.querySelector('.creationModeButton').click()");
        await until(() => evaluate(`!!${visible('.creationModeOption')}`));
        await evaluate("[...document.querySelectorAll('.creationModeOption')].find(e=>e.textContent.trim()==='视频生成').click()");
        await until(() => evaluate("document.querySelector('.promptSubmit span').textContent==='规划视频'"));
        await navigate(desktop);
        assert.equal(await evaluate("document.querySelector('.workspaceChip').title"), selectedDirectory);
        // Hold an old background read while the user clears the directory.
        await evaluate(`(()=>{const original=window.fetch;window.fetch=async (...args)=>{const response=await original(...args);if(String(args[0])==='/api/workspace' && (!args[1]?.method || args[1].method==='GET')){window.fetch=original;await new Promise(resolve=>window.releaseWorkspaceRead=resolve);}return response;};})()`);
        await until(() => evaluate("!!window.releaseWorkspaceRead"));
        await click('关闭当前工作目录');
        await until(() => evaluate("!document.querySelector('.workspaceClear') && document.querySelector('.promptSubmit span').textContent==='选择工作目录'"));
        await evaluate("window.releaseWorkspaceRead();delete window.releaseWorkspaceRead");
        await Bun.sleep(250);
        assert.equal(await evaluate("document.querySelector('.workspaceChip').textContent.trim()"), '选择工作目录');
        await navigate(desktop);
        assert.equal(await evaluate("document.querySelector('.promptSubmit span').textContent"), '选择工作目录');
        assert(existsSync(selectedDirectory));
        // The new-project dialog must also ask for a directory instead of using a default.
        await evaluate("document.querySelectorAll('.navItem')[1].click()");
        await evaluate("document.querySelector('.sectionActions .createButton').click()");
        await until(() => evaluate(`!!${visible('.newProjectForm')}`));
        assert.equal(await evaluate(`${visible('.dialogFooter .el-button--primary')}.textContent.trim()`), '选择工作目录');
        await pick('选择工作目录', desktop, selectedDirectory, '.dialogFooter .el-button--primary');
        await until(() => evaluate(`${visible('.locationPath')}.textContent===${JSON.stringify(selectedDirectory)}`));
        await click('取消');
        await evaluate("document.querySelectorAll('.navItem')[0].click()");
        await pick("打开已有项目", desktop, projectDirectory);
        assert.equal(calls.at(-1)!.path, selectedDirectory);
        await until(() => evaluate("document.body.innerText.includes('目录选择回归项目') && !!document.querySelector('.vue-flow')"));
        assert.equal((await (await fetch(runtime.url + "/api/projects")).json()).data[0].directory, projectDirectory);
        assert.equal(creationRequests, 0);
        passed.push(`${desktop ? 'EXE' : 'Web'}: starts unselected; both generation modes choose a directory; selection and clearing survive reload; stale polling cannot restore it; new-project dialog requires selection; existing projects open normally`);
    }
    await navigate(false);
    fail = true;
    await pick("选择工作目录", false, null);
    await until(() => evaluate(`!!${visible('.workspaceBrowser')} && !!${visible('.workspaceBrowser .el-alert')}`));
    assert((await evaluate(`${visible('.workspaceBrowser')}.innerText`)).includes("系统目录选择器打开失败"));
    await click("取消");
    await until(() => evaluate(`!${visible('.workspaceBrowser')}`));
    fail = false;
    supported = false;
    await click("选择工作目录");
    await until(() => evaluate(`!!${visible('.workspaceBrowser')} && !!${visible('.workspaceBrowser .empty')}`));
    assert(!(await evaluate(`${visible('.workspaceBrowser')}.closest('.el-dialog').innerText`)).includes("系统选择器"));
    passed.push("Native failure falls back with error; unsupported environments retain directory browser");
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({passed}, null, 2));
} finally {
    pendingChoice?.();
    for (const request of pending.values()) clearTimeout(request.timer);
    socket?.close();
    browser.kill();
    await runtime.close();
    await Bun.sleep(350);
    assert.equal(dirname(directory), resolve(tmpdir()));
    rmSync(directory, {recursive: true, force: true, maxRetries: 5, retryDelay: 200});
}
