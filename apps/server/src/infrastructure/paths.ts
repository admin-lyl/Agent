import { resolve } from "node:path";

// Source is apps/server/src/infrastructure; bundled entry is build/server/index.js.
export const applicationDirectory = resolve(import.meta.dir, import.meta.path.endsWith(".ts") ? "../../../.." : "../..");
