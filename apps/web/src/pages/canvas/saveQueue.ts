export type SaveState = { status: "saved" | "saving" | "dirty" | "error"; dirty: boolean };

/** Serializes immutable documents, including edits made while a write is in flight. */
export function createSaveQueue(options: {
    read: () => string;
    write: (snapshot: string, commandId: string) => Promise<void | string>;
    onState?: (state: SaveState) => void;
    onError?: (error: unknown) => void;
}) {
    let initialized = false;
    let baseline: string | null = null;
    let pending: Promise<boolean> | undefined;
    let unacknowledged: {snapshot: string; commandId: string} | undefined;
    let resolveReady!: (loaded: boolean) => void;
    const ready = new Promise<boolean>(resolve => {
        resolveReady = resolve;
    });

    function changed() {
        if (!initialized) return;
        const dirty = options.read() !== baseline;
        options.onState?.({status: pending ? "saving" : dirty ? "dirty" : "saved", dirty});
    }

    async function drain(force: boolean) {
        if (!await ready) return false;
        try {
            for (; ;) {
                const submitted = unacknowledged?.snapshot ?? options.read();
                if (!unacknowledged && !force && submitted === baseline) {
                    options.onState?.({status: "saved", dirty: false});
                    return true;
                }
                force = false;
                options.onState?.({status: "saving", dirty: submitted !== baseline});
                unacknowledged ||= {snapshot: submitted, commandId: crypto.randomUUID()};
                const acknowledged = await options.write(submitted, unacknowledged.commandId);
                unacknowledged = undefined;
                // A reconciled receipt can acknowledge a different document from the submitted snapshot.
                baseline = acknowledged ?? submitted;
            }
        } catch (error) {
            options.onState?.({status: "error", dirty: true});
            options.onError?.(error);
            return false;
        }
    }

    return {
        initialize(saved: string | null) {
            unacknowledged = undefined;
            baseline = saved;
            initialized = true;
            resolveReady(true);
            changed();
        },
        failLoading() {
            resolveReady(false);
            options.onState?.({status: "error", dirty: false});
        },
        changed,
        save(force = false): Promise<boolean> {
            // Every caller (autosave, navigation, shutdown) waits for the same complete drain.
            if (!pending) pending = drain(force).finally(() => {
                pending = undefined;
            });
            return pending;
        },
    };
}
