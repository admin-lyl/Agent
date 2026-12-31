import {computed, onBeforeUnmount, reactive, ref, watch} from "vue";
import {videoIssueTypes, type VideoReview, type VideoReviewInput} from "@h3-video/shared/videoReview";
import {userFacingApiError} from "./apiErrors";

const pendingReviews = new Set<() => Promise<boolean>>();

/** The desktop shell must wait for review edits just as it waits for canvas edits. */
export async function flushVideoReviews() {
    for (const flush of [...pendingReviews]) if (!await flush()) return false;
    return true;
}

/** Each instance captures one immutable video version, including saves finishing after unmount. */
export function useVideoReview(projectId: string, frameSetId: string) {
    const url = `/api/projects/${encodeURIComponent(projectId)}/video-frames/${encodeURIComponent(frameSetId)}/review`;
    const draft = reactive<VideoReviewInput>({issues: [], instructions: ""});
    const loaded = ref(false), saving = ref(false), loading = ref(false), error = ref("");
    const revision = ref(0), savedAt = ref(0), conflict = ref(false), latest = ref<VideoReview>();
    const confirmed = ref("");
    let timer: ReturnType<typeof setTimeout> | undefined;
    let inFlight: Promise<boolean> | undefined;
    let disposed = false;
    const content = (value: VideoReviewInput): VideoReviewInput => ({
        instructions: value.instructions,
        issues: value.issues.map(issue => ({
            frameIndex: issue.frameIndex,
            categories: videoIssueTypes.filter(type => issue.categories.includes(type)),
            note: issue.note
        })).sort((a, b) => a.frameIndex - b.frameIndex),
    });
    const serialized = computed(() => JSON.stringify(content(draft)));
    const dirty = computed(() => loaded.value && serialized.value !== confirmed.value);

    async function request(init?: RequestInit): Promise<VideoReview> {
        const response = await fetch(url, {...init, signal: AbortSignal.timeout(15_000)});
        const body = await response.json();
        if (!response.ok || !body.data) throw Object.assign(new Error(body.message || "读取审片意见失败"), {code: body.errorCode});
        return body.data;
    }

    function adopt(value: VideoReview) {
        confirmed.value = JSON.stringify(content(value));
        revision.value = value.revision;
        savedAt.value = value.updatedAt;
        draft.issues = content(value).issues;
        draft.instructions = value.instructions;
        conflict.value = false;
        latest.value = undefined;
        error.value = "";
        loaded.value = true;
    }

    async function load() {
        loading.value = true;
        error.value = "";
        try {
            const value = await request();
            if (!disposed) adopt(value);
        } catch (e) {
            if (!disposed) error.value = userFacingApiError(e);
        } finally {
            loading.value = false;
        }
    }

    async function runSave() {
        saving.value = true;
        error.value = "";
        try {
            while (dirty.value && !conflict.value) {
                const value = await request({
                    method: "PUT", headers: {"Content-Type": "application/json"},
                    body: JSON.stringify({...content(draft), expectedRevision: revision.value}), keepalive: true
                });
                revision.value = value.revision;
                savedAt.value = value.updatedAt;
                confirmed.value = JSON.stringify(content(value));
                // Do not replace the editor: input typed during this request is saved by the next iteration.
            }
            return !dirty.value;
        } catch (e) {
            error.value = userFacingApiError(e);
            if ((e as { code?: string }).code === "REVIEW_CONFLICT") {
                conflict.value = true;
                latest.value = await request().catch(() => undefined);
            }
            return false;
        }
    }

    function flush(): Promise<boolean> {
        clearTimeout(timer);
        if (inFlight) return inFlight;
        if (conflict.value) return Promise.resolve(false);
        if (!dirty.value) return Promise.resolve(true);
        inFlight = runSave().finally(() => {
            inFlight = undefined;
            saving.value = false;
            if (disposed && !dirty.value) release();
        });
        return inFlight;
    }

    async function resolveConflict(keepMine: boolean) {
        if (saving.value || loading.value) return;
        loading.value = true;
        try {
            const value = await request();
            if (!keepMine) adopt(value);
            else {
                revision.value = value.revision;
                savedAt.value = value.updatedAt;
                confirmed.value = JSON.stringify(content(value));
                conflict.value = false;
                latest.value = undefined;
                error.value = "";
                await flush();
            }
        } catch (e) {
            error.value = userFacingApiError(e);
        } finally {
            loading.value = false;
        }
    }

    watch(serialized, () => {
        clearTimeout(timer);
        if (loaded.value && dirty.value && !conflict.value && !disposed) timer = setTimeout(() => void flush(), 600);
    }, {flush: "sync"});

    function beforeUnload(event: BeforeUnloadEvent) {
        if (dirty.value) {
            void flush();
            event.preventDefault();
            event.returnValue = "";
        }
    }

    function release() {
        pendingReviews.delete(flush);
        window.removeEventListener("beforeunload", beforeUnload);
    }

    window.addEventListener("beforeunload", beforeUnload);
    pendingReviews.add(flush);
    onBeforeUnmount(() => {
        disposed = true;
        clearTimeout(timer);
        void flush().then(saved => {
            if (saved) release();
        });
    });
    void load();
    return {
        draft,
        loaded,
        loading,
        saving,
        dirty,
        savedAt,
        revision,
        error,
        conflict,
        latest,
        load,
        flush,
        resolveConflict
    };
}
