import { mkdirSync } from "node:fs";
import { resolve } from "node:path";

const outdir = resolve(import.meta.dir, "../../../build/server");
mkdirSync(outdir, { recursive: true });
const result = await Bun.build({ entrypoints: [resolve(import.meta.dir, "../src/index.ts")], outdir, target: "bun" });
if (!result.success) {
  for (const log of result.logs) console.error(log);
  process.exit(1);
}
console.log(`Server built: ${outdir}`);
