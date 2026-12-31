import {afterEach, expect, test} from "bun:test";
import {mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {startServer, type ServerRuntime} from "../../server/src/runtime";
import {installDesktopGuard} from "../src/security";
import {claimInstance} from "../src/instance";

const directories: string[] = [];
const runtimes: ServerRuntime[] = [];

function directory() {
    const path = mkdtempSync(join(tmpdir(), "h3-desktop-test-"));
    directories.push(path);
    return path;
}

afterEach(async () => {
    for (const runtime of runtimes.splice(0)) await runtime.close();
    for (const path of directories.splice(0)) rmSync(path, {recursive: true, force: true});
});

test("desktop session protects local APIs and the bundled UI, including cross-origin requests", async () => {
    let origin = "";
    let token = "";
    const webDirectory = directory();
    writeFileSync(join(webDirectory, "index.html"), "<title>H3 desktop test</title>");
    const runtime = await startServer({
        dataDirectory: directory(), webDirectory,
        configure(app) {
            token = installDesktopGuard(app, () => origin);
        },
    });
    runtimes.push(runtime);
    origin = runtime.url;
    expect(runtime.server.address()).toMatchObject({address: "127.0.0.1"});
    expect((await fetch(origin + "/api/workspace")).status).toBe(403);
    expect((await fetch(origin + "/")).status).toBe(403);
    expect((await fetch(origin + "/desktop-session?token=wrong")).status).toBe(403);
    const session = await fetch(origin + "/desktop-session?token=" + token, {redirect: "manual"});
    expect(session.status).toBe(302);
    expect(session.headers.get("location")).toBe("/app/home?desktop=1");
    const cookie = session.headers.get("set-cookie")!.split(";")[0]!;
    const workspace = await fetch(origin + "/api/workspace", {headers: {cookie}});
    expect(workspace.status).toBe(200);
    expect((await workspace.json()).data).toEqual({root: "", name: "", exists: false});
    expect(await (await fetch(origin + "/", {headers: {cookie}})).text()).toContain("H3 desktop test");
    expect((await fetch(origin + "/api/workspace", {
        headers: {
            cookie,
            origin: "https://example.com"
        }
    })).status).toBe(403);
    expect(runtime.app.locals.hasActiveTasks()).toBe(false);
    await runtime.close();
    await runtime.close();
    await expect(fetch(origin + "/api/workspace")).rejects.toThrow();
});

test("a second desktop launch activates the first instance and releases the endpoint on exit", async () => {
    const path = directory();
    let activated = 0;
    const first = await claimInstance(path, () => activated++);
    expect(first).not.toBeNull();
    try {
        expect(await claimInstance(path, () => {
        })).toBeNull();
        expect(activated).toBe(1);
    } finally {
        await new Promise<void>((resolve, reject) => first!.close(error => error ? reject(error) : resolve()));
    }
    const reopened = await claimInstance(path, () => {
    });
    expect(reopened).not.toBeNull();
    await new Promise<void>((resolve, reject) => reopened!.close(error => error ? reject(error) : resolve()));
});
