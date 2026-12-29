import {expect, test} from "bun:test";
import {reactive} from "vue";
import {createUiStorage, type CreationDraft} from "../src/lib/uiStorage";

const draftKey = "h3-creation-draft-v1";
const draft: CreationDraft = {
    version: 1,
    draftId: "draft-1",
    prompt: "保存这段创意",
    textMode: "rules",
    textModelId: "",
    saveDirectory: "D:/Videos"
};

test('failed canvas drafts survive browser storage and desktop persistence', async () => {
    const key = 'h3-canvas-pending-draft-v1' as const;
    const value = {version: 1 as const, projectId: 'p', canvasId: 'c', commandId: crypto.randomUUID(),
        expectedDocumentRevision: 3, name: '草稿', document: {nodes: [{id: 'keep'}]}, updatedAt: 10};
    const local = localStore(), browser = createUiStorage({desktop: false, local});
    await browser.set(key, value);
    expect(await createUiStorage({desktop: false, local}).get(key)).toEqual(value);
    const remote = new Map<string, unknown>();
    const request = (async (_input, init) => {
        if (!init?.method) return Response.json({data: Object.fromEntries(remote)});
        remote.set(key, JSON.parse(init.body as string).value); return Response.json({data: null});
    }) as typeof fetch;
    await createUiStorage({desktop: true, local: localStore(), request}).set(key, value);
    expect(await createUiStorage({desktop: true, local: localStore(), request}).get(key)).toEqual(value);
});

function localStore() {
    const data = new Map<string, string>();
    return {
        getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => {
            data.set(key, value);
        }, removeItem: (key: string) => {
            data.delete(key);
        }
    };
}

function deferred() {
    let resolve!: () => void;
    const promise = new Promise<void>(done => {
        resolve = done;
    });
    return {promise, resolve};
}

test("shutdown waits for draft writes and a queued cancellation before acknowledging", async () => {
    const first = deferred();
    const releaseFirst = deferred();
    const removed = deferred();
    const releaseRemoval = deferred();
    const values: unknown[] = [];
    const storage = createUiStorage({
        desktop: true, local: localStore(), request: (async (_input, init) => {
            if (!init?.method) return Response.json({data: {}});
            const {value} = JSON.parse(init.body as string);
            if (value) {
                first.resolve();
                await releaseFirst.promise;
            } else {
                removed.resolve();
                await releaseRemoval.promise;
            }
            values.push(value);
            return Response.json({data: value});
        }) as typeof fetch
    });
    const create = storage.set(draftKey, draft);
    await first.promise;
    const cancel = storage.set(draftKey, null);
    let acknowledged = false;
    const close = storage.flush().then(() => {
        acknowledged = true;
    });
    releaseFirst.resolve();
    await removed.promise;
    expect(acknowledged).toBe(false);
    releaseRemoval.resolve();
    await Promise.all([create, cancel, close]);
    expect(values).toEqual([draft, null]);
    expect(acknowledged).toBe(true);
    expect(await storage.get(draftKey)).toBeNull();
});

test("a failed persistent write blocks shutdown and remains retryable", async () => {
    let offline = true;
    const values: unknown[] = [];
    const storage = createUiStorage({
        desktop: true, local: localStore(), request: (async (_input, init) => {
            if (!init?.method) return Response.json({data: {}});
            if (offline) throw new Error("offline");
            values.push(JSON.parse(init.body as string).value);
            return Response.json({});
        }) as typeof fetch
    });
    await expect(storage.set(draftKey, draft)).rejects.toThrow("offline");
    await expect(storage.flush()).rejects.toThrow("offline");
    offline = false;
    await storage.flush();
    expect(values).toEqual([draft]);
});

test("migrates accessible legacy data once and never resurrects a cleared persistent draft", async () => {
    const local = localStore();
    local.setItem(draftKey, JSON.stringify(draft));
    const saved: Record<string, unknown> = {};
    let writes = 0;
    const request = (async (input, init) => {
        if (!init?.method) return Response.json({data: saved});
        writes++;
        saved[String(input).split("/").at(-1)!] = JSON.parse(init.body as string).value;
        return Response.json({});
    }) as typeof fetch;
    const first = createUiStorage({desktop: true, local, request});
    expect(await first.get(draftKey)).toEqual(draft);
    expect(writes).toBe(1);
    expect(local.getItem(draftKey)).toBeNull();
    await first.set(draftKey, null);
    local.setItem(draftKey, JSON.stringify(draft));
    const restarted = createUiStorage({desktop: true, local, request});
    expect(await restarted.get(draftKey)).toBeNull();
    expect(writes).toBe(2);
});

test("the web version retains browser storage without requiring a desktop API", async () => {
    const local = localStore();
    const storage = createUiStorage({
        desktop: false, local, request: (async () => {
            throw new Error("unexpected HTTP request");
        }) as typeof fetch
    });
    await storage.set(draftKey, draft);
    expect(JSON.parse(local.getItem(draftKey)!)).toEqual(draft);
    await storage.set(draftKey, null);
    expect(local.getItem(draftKey)).toBeNull();
    const layoutKey = "h3-home-layout-v1";
    await storage.set(layoutKey, {version: 1, sidebarCollapsed: true});
    const restarted = createUiStorage({desktop: false, local});
    expect(await restarted.get(layoutKey)).toEqual({version: 1, sidebarCollapsed: true});
    await restarted.set(layoutKey, {version: 1, sidebarCollapsed: false});
    expect(await createUiStorage({desktop: false, local}).get(layoutKey)).toEqual({
        version: 1,
        sidebarCollapsed: false
    });
    local.setItem(layoutKey, JSON.stringify({version: 1, sidebarCollapsed: "false"}));
    expect(await createUiStorage({desktop: false, local}).get(layoutKey)).toBeNull();
});

test("persists a snapshot of Vue reactive recent directories without cloning the proxy", async () => {
    const saved: unknown[] = [];
    const storage = createUiStorage({
        desktop: true, local: localStore(), request: (async (_input, init) => {
            if (!init?.method) return Response.json({data: {}});
            saved.push(JSON.parse(init.body as string).value);
            return Response.json({});
        }) as typeof fetch
    });
    const directories = reactive(["D:/First"]);
    const pending = storage.set("h3-recent-save-directories-v1", directories);
    directories.push("D:/EditedWhileSaving");
    await pending;
    expect(saved).toEqual([["D:/First"]]);
});
