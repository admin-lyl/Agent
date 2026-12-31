import {ref, type Ref} from 'vue';
import {initializeAgent, readAgent} from '../../api/agent';
import {loadCanvas, type CanvasSnapshot} from '../../api/canvas';
import type {AgentState} from '@h3-video/shared/agentProject';

type Options = {
    projectId: string; canvasId: string; loaded: Ref<boolean>; conversationId: Ref<string>;
    canApply: () => boolean; snapshotToken: () => string; applyDocument: (document: CanvasSnapshot) => Promise<void>;
    api?: {initialize: (projectId: string, canvasId: string) => Promise<unknown>;
        read: (projectId: string, input: {canvasId: string; conversationId: string}) => Promise<AgentState>; loadCanvas: (canvasId: string) => Promise<CanvasSnapshot>};
};

export function useAgentCanvasSync(options: Options) {
    const api = options.api || {initialize: initializeAgent, read: readAgent, loadCanvas};
    const state = ref<AgentState>(), busy = ref(false), error = ref('');
    let disposed = false, version = 0, pending: Promise<void> | undefined, timer: ReturnType<typeof setInterval> | undefined;
    async function refresh(force = false, _replaceCanvas = false) {
        if (disposed || !options.loaded.value || !force && busy.value) return;
        while (pending) {if (!force) return; await pending;}
        if (disposed) return;
        let finish!: () => void; pending = new Promise<void>(resolve => {finish = resolve;});
        const requestVersion = version, token = options.snapshotToken();
        try {
            // Reading Agent state can publish a newer canvas projection. Read the document afterwards.
            const nextState = await api.read(options.projectId, {canvasId: options.canvasId, conversationId: options.conversationId.value});
            const document = await api.loadCanvas(options.canvasId);
            if (disposed || requestVersion !== version) return;
            state.value = nextState; error.value = '';
            if (options.canApply() && token === options.snapshotToken()) await options.applyDocument(document);
        } catch (cause) {if (!disposed && requestVersion === version && force) error.value = (cause as Error).message;}
        finally {pending = undefined; finish();}
    }
    async function initialize() {
        if (disposed) return;
        error.value = '';
        try {await api.initialize(options.projectId, options.canvasId); if (!disposed) await refresh(true);}
        catch (cause) {if (!disposed) error.value = (cause as Error).message;}
    }
    return {state, busy, error, refresh, initialize, invalidate() {version++;}, isDisposed: () => disposed,
        start() {if (!timer && !disposed) timer = setInterval(() => {if (state.value) void refresh();}, 1500);},
        dispose() {disposed = true; version++; if (timer) clearInterval(timer); timer = undefined;}};
}
