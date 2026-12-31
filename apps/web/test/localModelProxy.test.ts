import {afterAll, beforeAll, expect, test} from "bun:test";
import {mkdtempSync, rmSync} from "node:fs";
import {networkInterfaces, tmpdir} from "node:os";
import {dirname, join, resolve} from "node:path";
import {createServer, type ProxyOptions, type ViteDevServer} from "vite";
import {startServer, type ServerRuntime} from "../../server/src/runtime";
import configFactory from "../vite.config.ts";
import {installDirectoryPicker} from "../../server/src/infrastructure/directoryPicker";

let directory: string, runtime: ServerRuntime, vite: ViteDevServer, origin: string;
let inspected = 0;
let selections = 0;
const remoteAddress = Object.values(networkInterfaces()).flat().find(item => item?.family === "IPv4" && !item.internal)?.address;

beforeAll(async () => {
    const config = configFactory({command: 'serve', mode: 'test'});
    directory = mkdtempSync(join(tmpdir(), "xiaof-web-proxy-"));
    runtime = await startServer({
        dataDirectory: directory,
        configure(app) {
            installDirectoryPicker(app, {
                defaultPath: () => directory, supported: true, choose: async () => {
                    selections++;
                    return directory;
                }
            });
        },
        localModels: {
            inspect: async () => {
                inspected++;
                return {
                    platform: "win32",
                    arch: "x64",
                    release: "10.0.22631",
                    ramTotal: 64 * 1024 ** 3,
                    ramFree: 32 * 1024 ** 3,
                    gpus: [],
                    storage: null,
                    warnings: [],
                    checkedAt: Date.now()
                };
            }
        }
    });
    vite = await createServer({
        ...config, configFile: false, root: resolve(import.meta.dir, ".."), logLevel: "silent",
        optimizeDeps: {noDiscovery: true, include: []},
        server: {
            ...config.server, host: "0.0.0.0", port: 0, strictPort: false, hmr: false, watch: null,
            proxy: {"/api": {...(config.server!.proxy!["/api"] as ProxyOptions), target: runtime.url}}
        }
    });
    await vite.listen();
    const address = vite.httpServer!.address() as { port: number };
    origin = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
    await vite?.close();
    await runtime?.close();
    if (directory) {
        if (dirname(directory) !== resolve(tmpdir())) throw new Error("Unexpected test directory");
        rmSync(directory, {recursive: true, force: true});
    }
});

function check(headers: Record<string, string> = {}, url = origin) {
    return fetch(url + "/api/local-models/check", {
        method: "POST", headers: {
            "Content-Type": "application/json", Origin: origin, "Sec-Fetch-Site": "same-origin", ...headers,
        }, body: JSON.stringify({directory}), signal: AbortSignal.timeout(5000)
    });
}

test("browser same-origin hardware checks pass through the actual Vite proxy", async () => {
    const response = await check();
    expect(response.status).toBe(200);
    expect((await response.json()).data.hardware.platform).toBe("win32");
    expect(inspected).toBe(1);
    expect((await fetch(origin + "/api/local-models")).status).toBe(200);
});

test("the proxy preserves origin, host and fetch-site rejection", async () => {
    for (const headers of [
        {Origin: "https://untrusted.example"},
        {Origin: "http://localhost:1"},
        {"Sec-Fetch-Site": "cross-site"},
        {Host: "untrusted.example", Origin: "http://untrusted.example"},
    ]) expect((await check(headers)).status).toBe(403);
    expect(inspected).toBe(1);
});

test("local directory selection passes through Vite and rejects cross-origin calls", async () => {
    const response = await fetch(origin + "/api/workspace/directory-picker", {
        method: "POST",
        headers: {Origin: origin}
    });
    expect((await response.json()).path).toBe(directory);
    expect(selections).toBe(1);
    const denied = await fetch(origin + "/api/workspace/directory-picker", {
        method: "POST",
        headers: {Origin: "https://example.com"}
    });
    expect(denied.status).toBe(403);
    expect(selections).toBe(1);
});

(remoteAddress ? test : test.skip)("remote peers cannot open a native picker through Vite with forged local headers", async () => {
    const url = new URL(origin);
    url.hostname = remoteAddress!;
    const response = await fetch(url.origin + "/api/workspace/directory-picker", {
        method: "POST",
        headers: {Host: new URL(origin).host, Origin: origin}
    });
    expect(response.status).toBe(403);
    expect((await response.json()).available).toBe(false);
    expect(selections).toBe(1);
});

(remoteAddress ? test : test.skip)("remote peers cannot use the proxy with forged local headers", async () => {
    const url = new URL(origin);
    url.hostname = remoteAddress!;
    const response = await check({Host: new URL(origin).host}, url.origin);
    expect(response.status).toBe(403);
    expect((await response.json()).errorCode).toBe("LOCAL_MODEL_ACCESS_DENIED");
    expect(inspected).toBe(1);
});
