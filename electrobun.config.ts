import type { ElectrobunConfig } from "./.hutch/devkit/api/config/ElectrobunConfig";
import { desktopAppName } from "./apps/desktop/src/branding";

export default {
  app: { name: desktopAppName, identifier: "local.h3video.studio", version: "0.2.0" },
  build: {
    mainProcess: "bun",
    bun: { entrypoint: "apps/desktop/src/bootstrap.ts", minify: true },
    copy: {
      "apps/web/dist": "views/mainview",
      ...(process.platform === "win32" ? { ".cache/desktop/runtime": "runtime", ".cache/desktop/branding": "branding" } : {}),
    },
    buildFolder: "build/desktop/app",
    artifactFolder: "build/desktop/artifacts",
    win: { bundleCEF: false, icon: ".cache/desktop/branding/app.ico" },
    mac: { bundleCEF: false },
    linux: { bundleCEF: false },
  },
  runtime: { exitOnLastWindowClosed: false },
  release: { updateAuthority: "none", generatePatch: false },
} satisfies ElectrobunConfig;
