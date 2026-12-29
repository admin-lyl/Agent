import {mkdirSync} from "node:fs";
import {resolve} from "node:path";
import {randomUUID} from "node:crypto";
import Electrobun, {ApplicationMenu, BrowserWindow, PATHS, Screen, Utils} from "electrobun/main";
import {startServer} from "../../server/src/runtime";
import {claimInstance} from "./instance";
import {installDesktopGuard} from "./security";
import {localModelPackages} from "../../server/src/modules/localModels/catalog";
import {desktopAppName, desktopDataDirectoryName} from "./branding";
import {setWindowsWindowIcons} from "./windowsIcon";
import {directoryExists} from "../../server/src/modules/project/workspace";

const dataDirectory = process.env.H3_DATA_DIR || resolve(Utils.paths.appData, desktopDataDirectoryName);
const webDirectory = resolve(PATHS.RESOURCES_FOLDER, "app/views/mainview");
let desktopServer: Awaited<ReturnType<typeof startServer>> | undefined;
let mainWindow: BrowserWindow | undefined;
let isClosing = false;
let quitPending = false;
let instanceServer: Awaited<ReturnType<typeof claimInstance>>;
let desktopOrigin = "";
let sessionToken = "";
let resolveSaveFlush: (() => void) | undefined;
let rejectSaveFlush: ((reason: Error) => void) | undefined;
let flushingSave = false;
let flushRequestId = "";

async function requestQuit(event: { response?: { allow: boolean } }) {
    if (isClosing) return;
    event.response = {allow: false};
    if (quitPending) return;
    quitPending = true;
    let flushTimeout: ReturnType<typeof setTimeout> | undefined;
    try {
        if (mainWindow) {
            flushingSave = true;
            flushRequestId = randomUUID();
            const saved = new Promise<void>((resolve, reject) => {
                resolveSaveFlush = resolve;
                rejectSaveFlush = reject;
            });
            mainWindow.webview.executeJavascript(`window.dispatchEvent(new CustomEvent("h3-desktop:flush-save", ${JSON.stringify({detail: {requestId: flushRequestId}})}))`);
            await Promise.race([
                saved,
                new Promise<never>((_resolve, reject) => {
                    flushTimeout = setTimeout(() => reject(new Error("等待保存超时，请重试退出")), 30_000);
                }),
            ]);
            resolveSaveFlush = undefined;
            rejectSaveFlush = undefined;
            flushingSave = false;
        }
        // close() checks every job/request and blocks new work atomically before closing SQLite.
        await desktopServer?.close();
        isClosing = true;
        instanceServer?.close();
        Utils.quit();
    } catch (error) {
        console.error("退出桌面端时发生错误", error);
        await Utils.showMessageBox({
            type: "error",
            title: "无法退出",
            message: error instanceof Error ? error.message : String(error)
        });
    } finally {
        clearTimeout(flushTimeout);
        flushingSave = false;
        flushRequestId = "";
        resolveSaveFlush = undefined;
        rejectSaveFlush = undefined;
        quitPending = false;
        if (!isClosing) mainWindow?.webview.executeJavascript(`window.dispatchEvent(new CustomEvent("h3-desktop:resume-editing"))`);
    }
}

async function start() {
    mkdirSync(dataDirectory, {recursive: true});
    instanceServer = await claimInstance(dataDirectory, () => {
        mainWindow?.unminimize();
        mainWindow?.show();
        mainWindow?.activate();
    });
    if (!instanceServer) {
        Utils.quit();
        return;
    }
    desktopServer = await startServer({
        dataDirectory,
        webDirectory,
        host: "127.0.0.1",
        port: 0,
        configure(app) {
            sessionToken = installDesktopGuard(app, () => desktopOrigin);
            app.post("/api/desktop/model-source", (req, res) => {
                const pkg = localModelPackages.find(item => item.id === req.query.packageId);
                if (!pkg) {
                    res.status(404).json({message: "模型方案不存在"});
                    return;
                }
                try {
                    if (!Utils.openExternal(pkg.sourceUrl)) throw new Error("无法打开浏览器，请稍后重试");
                    res.sendStatus(204);
                } catch (error) {
                    res.status(500).json({message: error instanceof Error ? error.message : "无法打开模型发布页"});
                }
            });
            app.post("/api/desktop/save-flushed", (req, res) => {
                if (flushingSave && req.query.requestId === flushRequestId) {
                    if (req.query.saved === "1") resolveSaveFlush?.();
                    else rejectSaveFlush?.(new Error("画布或创作进度保存失败，请重试退出"));
                }
                res.sendStatus(204);
            });
            let choosingDirectory = false;
            app.post("/api/desktop/choose-directory", async (req, res) => {
                if (choosingDirectory) {
                    res.status(409).json({message: "目录选择器已打开"});
                    return;
                }
                choosingDirectory = true;
                try {
                    const initialPath = typeof req.query.path === "string" ? req.query.path : "";
                    const selected = await Utils.openFileDialog({
                        ...(directoryExists(initialPath) ? {startingFolder: initialPath} : {}),
                        canChooseFiles: false,
                        canChooseDirectory: true,
                        allowsMultipleSelection: false,
                    });
                    res.json({path: selected[0] ?? null});
                } catch (error) {
                    res.status(500).json({message: error instanceof Error ? error.message : "选择目录失败"});
                } finally {
                    choosingDirectory = false;
                }
            });
        },
    });
    desktopOrigin = desktopServer.url;
    console.info("桌面服务已启动", desktopOrigin);

    ApplicationMenu.setApplicationMenu([
        {label: desktopAppName, submenu: [{role: "about"}, {type: "separator"}, {role: "quit"}]},
        {
            label: "编辑", submenu: [
                {role: "undo"}, {role: "redo"}, {type: "separator"},
                {role: "cut"}, {role: "copy"}, {role: "paste"}, {role: "selectAll"},
            ]
        },
    ]);

    const {workArea} = Screen.getPrimaryDisplay();
    const width = Math.min(1440, workArea.width - 64);
    const height = Math.min(960, workArea.height - 64);
    mainWindow = new BrowserWindow({
        title: desktopAppName,
        url: `${desktopServer.url}/desktop-session?token=${sessionToken}`,
        navigationRules: JSON.stringify([desktopServer.url + "/*"]),
        frame: {
            width, height,
            x: workArea.x + Math.round((workArea.width - width) / 2),
            y: workArea.y + Math.round((workArea.height - height) / 2),
        },
    });
    const releaseWindowIcons = setWindowsWindowIcons(mainWindow.ptr, resolve(PATHS.RESOURCES_FOLDER, "app/branding/app.ico"));
    mainWindow.on("close", releaseWindowIcons);
    // The server is stopped after the save flush and task checks approve shutdown.
    const handleClose = (event: { response?: { allow: boolean } }) => void requestQuit(event);
    Electrobun.events.on(`will-close-${mainWindow.id}`, handleClose);
    Electrobun.events.on("before-quit", handleClose);
}

void start().catch(async (error) => {
    console.error(`${desktopAppName} 桌面端启动失败`, error);
    await Utils.showMessageBox({
        type: "error",
        title: "启动失败",
        message: error instanceof Error ? error.message : String(error)
    }).catch(() => undefined);
    await desktopServer?.close().catch(() => undefined);
    instanceServer?.close();
    Utils.quit(1);
});
