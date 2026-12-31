import type {ImageParams} from '@h3-video/shared/imageGeneration';
import type {CreationAttachment} from '@h3-video/shared/creationAttachments';
import type {OptimizationOptions, OptimizationMetadata} from '@h3-video/shared/promptOptimization';
import type {ImageCreationInput, CanvasCreationInput} from '../api/workspace';
import type {AgentSettings, AgentCreationInput} from "@h3-video/shared/agentProject";

export type AgentDraft = {
    version: 1;
    draftId: string;
    projectId: string;
    prompt: string;
    attachments: CreationAttachment[];
    referenceIds: string[];
    referenceVersions?: Record<string, string>;
    canvasId?: string;
    scopeShotId?: string;
    settings?: AgentSettings;
    pendingContent?: string
};
export type AssistantUi = {
    visible?: boolean;
    width?: number;
    height?: number;
    draft?: AgentDraft;
    drafts?: Record<string, AgentDraft>;
    conversationId?: string
};
export type StudioEntry = { version: 1; mode: 'conversation' | 'canvas'; creation: CanvasCreationInput | null };
export type StudioDraft = {
    attachments?: CreationAttachment[];
    useAttachmentImages?: boolean;
    version: 1;
    draftId: string;
    prompt: string;
    generationType: 'video' | 'image' | 'agent';
    textChoice: string;
    imageModelId: string;
    params: ImageParams;
    originalPrompt: string;
    videoResolution?: string;
    paramsByModel?: Record<string, ImageParams>;
    optimizationOptions?: OptimizationOptions;
    suggestion: {
        prompt: string;
        modelId: string;
        modelName: string;
        context: string;
        optimization?: OptimizationMetadata
    } | null;
    creation: ImageCreationInput | null;
    agentSettings?: AgentSettings;
    agentCreation?: AgentCreationInput | null;
};
export type StoryboardDraft = {
    duration: number; shotCount: number; ratio: string; style: string; pace: string;
    analysis?: import('../api/storyboard').StoryboardAnalysis;
    plan?: import('../api/storyboard').StoryboardPlan;
    audioPlan?: import('../api/storyboard').StoryboardPlan['audioPlan'];
    storyBible?: import('../api/storyboard').StoryBible;
    editedFields: Array<keyof import('../api/storyboard').StoryBible>;
    automaticVisualRuleTokens: string[];
};
export type CreationDraft = {
    attachments?: CreationAttachment[]; useAttachmentImages?: boolean;
    version: 1;
    draftId: string;
    prompt: string;
    textMode: "model" | "rules";
    textModelId: string;
    saveDirectory: string;
    videoResolution?: string;
    storyboard?: StoryboardDraft;
};
export type UiState = {
    "h3-agent-draft-v1": AgentDraft | null;
    "h3-assistant-ui-v1": { version: 1; projects: Record<string, AssistantUi> } | null;
    "h3-studio-entry-v1": StudioEntry | null;
    "h3-home-layout-v1": { version: 1; sidebarCollapsed: boolean } | null;
    "h3-creation-draft-v1": CreationDraft | null;
    "h3-recent-save-directories-v1": string[] | null;
    "h3-studio-draft-v1": StudioDraft | null;
    "h3-canvas-pending-draft-v1": {version: 1; projectId: string; canvasId: string; commandId: string; expectedDocumentRevision: number; name: string; document: Record<string, unknown>; updatedAt: number} | null;
};
type Key = keyof UiState;
const keys: Key[] = ["h3-creation-draft-v1", "h3-recent-save-directories-v1", "h3-studio-draft-v1", "h3-home-layout-v1", "h3-studio-entry-v1", "h3-agent-draft-v1", "h3-assistant-ui-v1", "h3-canvas-pending-draft-v1"];

export function createUiStorage(options: {
    desktop: boolean;
    local: Pick<Storage, "getItem" | "setItem" | "removeItem">;
    request?: typeof fetch;
}) {
    const request = options.request ?? ((...args: Parameters<typeof fetch>) => fetch(...args));
    const cache: Partial<UiState> = {};
    let initialized: Promise<void> | undefined;
    let tail: Promise<void> = Promise.resolve();
    const pending = new Map<Key, { value: UiState[Key] }>();

    function localValue(key: Key): UiState[Key] {
        try {
            const value = JSON.parse(options.local.getItem(key) || "null");
            if (key === 'h3-canvas-pending-draft-v1') return value?.version === 1 && typeof value.canvasId === 'string' && value.document && typeof value.document === 'object' ? value : null;
            if (key === 'h3-assistant-ui-v1') return value?.version === 1 && value.projects && typeof value.projects === 'object' ? value : null;
            if (key === "h3-studio-entry-v1") return value?.version === 1 && ['conversation', 'canvas'].includes(value.mode) && (value.creation === null || (typeof value.creation?.requestId === 'string' && typeof value.creation?.name === 'string' && typeof value.creation?.directory === 'string')) ? value : null;
            if (key === "h3-home-layout-v1") return value?.version === 1 && typeof value.sidebarCollapsed === "boolean" ? {
                version: 1,
                sidebarCollapsed: value.sidebarCollapsed
            } : null;
            if (key === "h3-recent-save-directories-v1") return Array.isArray(value) && value.every(item => typeof item === "string") ? value.slice(0, 5) : null;
            return value?.version === 1 && typeof value.prompt === "string" && typeof value.draftId === "string" ? value : null;
        } catch {
            return null;
        }
    }

    async function remoteWrite(key: Key, value: UiState[Key]) {
        const response = await request(`/api/ui-state/${key}`, {
            method: "PUT", headers: {"Content-Type": "application/json"}, body: JSON.stringify({value}),
            signal: AbortSignal.timeout(15_000),
        });
        if (!response.ok) throw new Error("创作进度保存失败，请重试后再退出");
    }

    function initialize(): Promise<void> {
        if (!initialized) initialized = (async () => {
            if (options.desktop) {
                const response = await request("/api/ui-state", {signal: AbortSignal.timeout(15_000)});
                if (!response.ok) throw new Error("恢复创作进度失败，请重试");
                const {data} = await response.json() as { data: Partial<UiState> };
                for (const key of keys) {
                    if (Object.hasOwn(data, key)) Object.assign(cache, {[key]: data[key]});
                    else {
                        const value = localValue(key);
                        if (value !== null) await remoteWrite(key, value);
                        Object.assign(cache, {[key]: value});
                    }
                    // Delete a legacy entry only after its persistent copy (or tombstone) is known.
                    try {
                        options.local.removeItem(key);
                    } catch { /* WebView storage may be disabled. */
                    }
                }
            } else {
                for (const key of keys) Object.assign(cache, {[key]: localValue(key)});
            }
        })().catch(error => {
            initialized = undefined;
            throw error;
        });
        return initialized;
    }

    function enqueue(work: () => Promise<void>) {
        const result = tail.then(work);
        // Retain failed values for flush(), but keep the queue usable for later edits/deletions.
        tail = result.catch(() => undefined);
        return result;
    }

    async function write(key: Key, change: { value: UiState[Key] }) {
        await initialize();
        if (options.desktop) await remoteWrite(key, change.value);
        else if (change.value === null) options.local.removeItem(key);
        else options.local.setItem(key, JSON.stringify(change.value));
        Object.assign(cache, {[key]: change.value});
        if (pending.get(key) === change) pending.delete(key);
    }

    return {
        initialize,
        async get<K extends Key>(key: K): Promise<UiState[K]> {
            await initialize();
            await tail;
            return structuredClone((pending.has(key) ? pending.get(key)!.value : cache[key] ?? null) as UiState[K]);
        },
        set<K extends Key>(key: K, value: UiState[K]) {
            // Vue refs may contain proxies, which structuredClone cannot copy. Persist a JSON snapshot.
            const change = {value: JSON.parse(JSON.stringify(value)) as UiState[K]};
            pending.set(key, change);
            return enqueue(() => write(key, change));
        },
        async flush() {
            await initialize();
            // Include writes queued while an earlier save is still running.
            for (; ;) {
                const current = tail;
                await current;
                if (tail !== current) continue;
                if (!pending.size) return;
                for (const [key, change] of [...pending]) await enqueue(() => write(key, change));
            }
        },
    };
}

export const uiStorage = createUiStorage({
    desktop: typeof window !== "undefined" && new URLSearchParams(window.location.search).get("desktop") === "1",
    // Access lazily so tests and environments with disabled browser storage can import this module.
    local: {
        getItem: key => localStorage.getItem(key),
        setItem: (key, value) => localStorage.setItem(key, value),
        removeItem: key => localStorage.removeItem(key),
    },
});
