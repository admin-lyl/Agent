import { $ } from "bun";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createHash } from "node:crypto";
import config from "../../../electrobun.config";

export async function createWindowsInstaller() {
  const root = resolve(import.meta.dir, "../../..");
  const artifacts = join(root, "build/desktop/artifacts");
  const compiler = process.env.H3_ISCC_PATH || join(root, ".cache/desktop/inno-7.1.1/ISCC.exe");
  if (!existsSync(compiler)) throw new Error("找不到 Inno Setup 编译器，请先准备桌面依赖");
  const stage = mkdtempSync(join(root, "build/desktop/installer-stage-"));
  const archive = join(artifacts, "stable-win-x64-H3VideoStudio.tar.zst");
  await $`tar.exe -xf ${archive} -C ${stage}`;
  const source = join(stage, "H3VideoStudio");
  for (const file of ["bin/launcher.exe", "bin/bun.exe", "Resources/app/runtime/runtime.json", "Resources/app/views/mainview/index.html"]) {
    if (!existsSync(join(source, file))) throw new Error(`安装包文件缺失：${file}`);
  }
  await $`${compiler} /Qp ${`/DSourceDir=${source}`} ${`/DOutputDir=${artifacts}`} ${`/DAppVersion=${config.app.version}`} ${join(root, "apps/desktop/installer/windows.iss")}`;
  const installer = join(artifacts, `H3VideoStudio-${config.app.version}-Setup-x64.exe`);
  const hash = createHash("sha256");
  for await (const chunk of Bun.file(installer).stream()) hash.update(chunk);
  const digest = hash.digest("hex");
  writeFileSync(installer + ".sha256", `${digest}  ${installer.split(/[\\/]/).pop()}\n`);
  console.info(`单文件 Windows 安装包：${installer}\nSHA256: ${digest}`);
  return installer;
}

if (import.meta.main) await createWindowsInstaller();
