import {resolve} from "node:path";

export async function prepareWindowsOutput(checkOnly = false) {
    if (process.platform !== "win32") return;
    const powershell = resolve(process.env.SystemRoot || "C:/Windows", "System32/WindowsPowerShell/v1.0/powershell.exe");
    const child = Bun.spawn([
        powershell, "-NoProfile", "-ExecutionPolicy", "Bypass", "-File",
        resolve(import.meta.dir, "prepare-windows.ps1"), ...(checkOnly ? ["-CheckOnly"] : []),
    ], {stdout: "inherit", stderr: "inherit"});
    if (await child.exited !== 0) {
        throw new Error("桌面构建目录权限检查失败。请在普通 PowerShell 窗口运行 bun run repair:desktop，再重试构建；具体路径见上方错误。");
    }
}

if (import.meta.main) await prepareWindowsOutput(process.argv.includes("--check"));
