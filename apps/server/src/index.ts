import { resolve } from "node:path";
import { startServer } from "./runtime";

const runtime = await startServer({
  dataDirectory: resolve(import.meta.dir, "../../../", process.env.H3_DATA_DIR ?? "data"),
  port: Number(process.env.PORT ?? 3100),
  host: process.env.HOST ?? "0.0.0.0",
});
console.log(`API listening on ${runtime.url}`);
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => void runtime.close().then(() => process.exit(0)));
}
