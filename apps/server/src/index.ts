import {resolve} from "node:path";
import {startServer} from "./runtime";
import {applicationDirectory} from "./infrastructure/paths";

const runtime = await startServer({
    dataDirectory: resolve(applicationDirectory, process.env.H3_DATA_DIR ?? "data"),
    port: Number(process.env.PORT ?? 3100),
    host: process.env.HOST ?? "0.0.0.0",
});
console.log(`应用地址: ${runtime.url}/app/home`);
console.log(`API 地址: ${runtime.url}/api`);
for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => void runtime.close().then(() => process.exit(0)));
}
