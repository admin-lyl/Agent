import { $ } from "bun";
import { resolve } from "node:path";

const projectRoot = resolve(import.meta.dir, "../../..");
await $`${process.execPath} ${resolve(projectRoot, "apps/desktop/node_modules/electrobun/bin/electrobun.cjs")} prepare`.cwd(projectRoot);
await $`${process.execPath} run --filter @h3-video/desktop typecheck`.cwd(projectRoot);
