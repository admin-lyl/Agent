import {expect, test} from "bun:test";
import {createSaveQueue, type SaveState} from "../src/pages/canvas/saveQueue";

function deferred() {
    let resolve!: () => void;
    const promise = new Promise<void>(done => {
        resolve = done;
    });
    return {promise, resolve};
}

test("closing during a delayed load waits and never saves the empty initial canvas", async () => {
    let current = JSON.stringify({nodes: []});
    const writes: string[] = [];
    const queue = createSaveQueue({
        read: () => current, write: async value => {
            writes.push(value);
        }
    });
    let acknowledged = false;
    const close = queue.save(true).then(saved => {
        acknowledged = saved;
    });
    await Promise.resolve();
    expect(acknowledged).toBe(false);
    expect(writes).toEqual([]);
    current = JSON.stringify({nodes: [{id: "existing", text: "preserve me"}]});
    queue.initialize(current);
    await close;
    expect(acknowledged).toBe(true);
    expect(writes).toEqual([current]);
});

test("a failed load rejects the save handshake without writing", async () => {
    const writes: string[] = [];
    const queue = createSaveQueue({
        read: () => "empty", write: async value => {
            writes.push(value);
        }
    });
    const close = queue.save(true);
    queue.failLoading();
    expect(await close).toBe(false);
    expect(await queue.save(true)).toBe(false);
    expect(writes).toEqual([]);
});

test("navigation and shutdown join an in-flight save and wait for newer edits to persist", async () => {
    let current = "A";
    let state: SaveState | undefined;
    const started = deferred();
    const release = deferred();
    const latestStarted = deferred();
    const latestRelease = deferred();
    const writes: string[] = [];
    const queue = createSaveQueue({
        read: () => current,
        async write(value) {
            writes.push(value);
            if (value === "A") {
                started.resolve();
                await release.promise;
            } else {
                latestStarted.resolve();
                await latestRelease.promise;
            }
        },
        onState(value) {
            state = value;
        },
    });
    queue.initialize("previous");
    const autoSave = queue.save();
    await started.promise;
    current = "B";
    queue.changed();
    let left = false;
    const navigation = queue.save(true).then(saved => {
        left = saved;
    });
    const close = queue.save(true);
    release.resolve();
    await latestStarted.promise;
    expect(left).toBe(false);
    expect(state).toEqual({status: "saving", dirty: true});
    expect(writes).toEqual(["A", "B"]);
    latestRelease.resolve();
    expect(await autoSave).toBe(true);
    expect(await close).toBe(true);
    await navigation;
    expect(left).toBe(true);
    expect(state).toEqual({status: "saved", dirty: false});
    await queue.save();
    expect(writes).toEqual(["A", "B"]);
});

test("a failed write keeps edits dirty and a later retry saves the latest document", async () => {
    let current = "A";
    let fails = true;
    let state: SaveState | undefined;
    const writes: string[] = [];
    const queue = createSaveQueue({
        read: () => current,
        async write(value) {
            if (fails) throw new Error("disk full");
            writes.push(value);
        },
        onState(value) {
            state = value;
        },
    });
    queue.initialize("previous");
    expect(await queue.save(true)).toBe(false);
    expect(state).toEqual({status: "error", dirty: true});
    fails = false;
    current = "B";
    expect(await queue.save()).toBe(true);
    expect(writes).toEqual(["A", "B"]);
    expect(state).toEqual({status: "saved", dirty: false});
});

test('a lost response retries the same immutable command before sending newer edits', async () => {
    let current = 'A', fail = true;
    const writes: Array<{snapshot: string; commandId: string}> = [];
    const queue = createSaveQueue({read: () => current, write: async (snapshot, commandId) => {
        writes.push({snapshot, commandId});
        if (fail) { fail = false; throw Error('response lost'); }
    }});
    queue.initialize('old');
    expect(await queue.save()).toBe(false);
    current = 'B';
    expect(await queue.save()).toBe(true);
    expect(writes.map(item => item.snapshot)).toEqual(['A', 'A', 'B']);
    expect(writes[0]!.commandId).toBe(writes[1]!.commandId);
    expect(writes[1]!.commandId).not.toBe(writes[2]!.commandId);
});
