import {homedir} from "node:os";
import {dirname, resolve} from "node:path";
import {installLogging} from "./logging";
import {configureBundledRuntime} from "./bundledRuntime";
import {setNativeWindowsEnvironment} from "./windowsEnvironment";
import {desktopAppName, desktopDataDirectoryName} from "./branding";

if (process.platform === "win32") {
    const profile = process.env.LOCALAPPDATA || resolve(homedir(), "AppData/Local");
    process.env.H3_DATA_DIR ??= resolve(profile, desktopDataDirectoryName);
}

// A logging failure must still reach the native startup error dialog and shutdown.
try {
    if (process.env.H3_DATA_DIR) installLogging(process.env.H3_DATA_DIR);
} catch (error) {
    console.error("无法写入桌面日志", error);
}

try {
    console.info(`${desktopAppName} 桌面端正在启动`);
    const bundled = configureBundledRuntime(resolve(dirname(process.execPath), "../Resources/app/runtime"));
    if (bundled && process.env.WEBVIEW2_BROWSER_EXECUTABLE_FOLDER) setNativeWindowsEnvironment("WEBVIEW2_BROWSER_EXECUTABLE_FOLDER", process.env.WEBVIEW2_BROWSER_EXECUTABLE_FOLDER);
    console.info("桌面运行依赖", bundled ? "使用安装包内置运行时" : "使用开发环境运行时");
    await import("./main");
} catch (error) {
    console.error(`${desktopAppName} 桌面端启动失败`, error);
    try {
        const {Utils} = await import("electrobun/main");
        await Utils.showMessageBox({
            type: "error",
            title: "启动失败",
            message: error instanceof Error ? error.message : String(error)
        });
        Utils.quit(1);
    } catch {
        process.exit(1);
    }
}
