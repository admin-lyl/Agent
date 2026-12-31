import {$} from "bun";
import {resolve} from "node:path";
import {prepareWindowsOutput} from "./windowsOutput";
import {createWindowsInstaller} from "./installer";

const projectRoot = resolve(import.meta.dir, "../../..");
const mode = process.argv[2];
if (!mode || !["dev", "build", "package"].includes(mode)) {
    throw new Error("用法：bun apps/desktop/scripts/build.ts <dev|build|package>");
}

// An executable inheriting a low integrity label cannot write normal app data,
// even when its owner and DACL allow it. Repair generated outputs before build.
await prepareWindowsOutput();
if (process.platform === "win32") {
    if (process.arch !== "x64") throw new Error("当前桌面安装包仅支持 Windows x64 构建");
    await $`powershell.exe -NoProfile -ExecutionPolicy Bypass -File ${resolve(import.meta.dir, "prepare-runtime.ps1")} ${mode === "package" && !process.env.H3_ISCC_PATH ? ["-Installer"] : []}`.cwd(projectRoot);
    await $`powershell.exe -NoProfile -ExecutionPolicy Bypass -File ${resolve(import.meta.dir, "prepare-icon.ps1")}`.cwd(projectRoot);
}
await $`${process.execPath} run build`.cwd(resolve(projectRoot, "apps/web"));
const cli = resolve(projectRoot, "apps/desktop/node_modules/electrobun/bin/electrobun.cjs");
const environment = mode === "dev"
    ? {...process.env, H3_DATA_DIR: process.env.H3_DATA_DIR || resolve(projectRoot, "data")}
    : process.env;
const buildMode = mode === "dev" ? "dev" : "build";
await $`${process.execPath} ${cli} ${buildMode} ${mode === "dev" ? [] : ["--env=stable"]}`.cwd(projectRoot).env(environment);
await prepareWindowsOutput(true);
if (mode === "package" && process.platform === "win32") {
    await createWindowsInstaller();
    await prepareWindowsOutput(true);
}
