import {computed, inject, onBeforeUnmount, onMounted, provide, ref, type InjectionKey} from "vue";
import {ElMessage, ElMessageBox} from "element-plus";
import {userFacingApiError} from './apiErrors';
import {
    activeGenerationStatuses,
    isCurrentGenerationTask,
    type GenerationOverview,
    type GenerationTask
} from "@h3-video/shared/generationTasks";

function createTaskState() {
    const overview = ref<GenerationOverview>({tasks: [], services: [], checkedAt: 0});
    const opened = ref(false), loading = ref(true), error = ref("");
    const selectedProjectId = ref<string>();
    const taskBusy = ref<Record<string, string | undefined>>({});
    const unreadFailures = ref(new Set<string>());
    const active = computed(() => overview.value.tasks.filter(isCurrentGenerationTask));
    const recent = computed(() => overview.value.tasks.filter(task => !isCurrentGenerationTask(task)));
    const running = computed(() => active.value.filter(task => ["running", "saving", "stopping"].includes(task.status)).length);
    const queued = computed(() => active.value.filter(task => ["queued", "submitting"].includes(task.status)).length);
    const checking = computed(() => active.value.filter(task => task.status === "checking").length);
    let timer: ReturnType<typeof setTimeout> | undefined, controller: AbortController | undefined;
    let disposed = false, first = true;

    async function refresh(force = false) {
        if (disposed || (controller && !force)) return;
        controller?.abort();
        const request = new AbortController();
        controller = request;
        try {
            const response = await fetch("/api/generation-tasks", {
                signal: AbortSignal.any([request.signal, AbortSignal.timeout(8000)]),
                cache: "no-store"
            });
            if (!response.ok) throw new Error("任务状态暂时无法连接，正在重试");
            const payload = await response.json() as { data: GenerationOverview };
            if (!Array.isArray(payload.data?.tasks)) throw new Error("任务状态暂时不可用，正在重试");
            if (disposed || controller !== request) return;
            if (!first) {
                const previous = new Map(overview.value.tasks.map(task => [task.id, task.status]));
                for (const task of payload.data.tasks) {
                    if (previous.has(task.id) && activeGenerationStatuses.has(previous.get(task.id)!) && task.status === "succeeded") ElMessage.success(`${task.projectName}：视频已完成，可在生成任务中查看`);
                    if (task.status === "failed" && previous.get(task.id) !== "failed" && !opened.value) unreadFailures.value.add(task.id);
                }
            }
            overview.value = payload.data;
            first = false;
            error.value = "";
        } catch {
            if (!disposed && controller === request) error.value = "任务状态暂时无法连接，正在重试。下面保留上次已知状态。";
        } finally {
            if (controller === request) {
                controller = undefined;
                loading.value = false;
            }
        }
    }

    function open(projectId?: string) {
        selectedProjectId.value = projectId;
        opened.value = true;
        unreadFailures.value.clear();
        void refresh();
    }

    async function controlTask(task: GenerationTask, action: 'stop' | 'continue' | 'retry' | 'close' | 'detach' | 'detach-close') {
        if (taskBusy.value[task.id] || task.controlBusy || task.closeRequested) return;
        taskBusy.value[task.id] = action;
        try {
            const unsettled = activeGenerationStatuses.has(task.status) || task.canStop;
            if ((action === 'stop' || action === 'close') && unsettled && task.stopMode === 'detach') action = action === 'close' ? 'detach-close' : 'detach';
            if (action === 'detach' || action === 'detach-close') {
                await ElMessageBox.confirm(`无法保证取消「${task.title}」。停止跟踪${action === 'detach-close' ? '并关闭卡片' : ''}后，远端仍可能继续生成或计费。`, '停止跟踪任务', {
                    confirmButtonText: action === 'detach-close' ? '停止跟踪并关闭' : '停止跟踪',
                    cancelButtonText: '继续等待',
                    type: 'warning'
                });
            } else if ((action === 'close' && unsettled) || (action === 'stop' && task.status !== 'stopping')) {
                const scope = task.kind === 'production' ? `项目「${task.projectName}」的当前生成和后续镜头` : `任务「${task.title}」`;
                await ElMessageBox.confirm(`停止${scope}。${action === 'close' ? '确认停止后移除这张卡片，' : ''}已完成视频和审片记录会保留。`, action === 'close' ? '关闭此任务' : task.kind === 'production' ? '停止制作' : '停止生成', {
                    confirmButtonText: action === 'close' ? '停止并关闭' : '停止',
                    cancelButtonText: '继续等待',
                    type: 'warning'
                });
            } else if ((action === 'continue' || action === 'retry') && task.kind === 'video') {
                await ElMessageBox.confirm('将沿用该任务保存的提示词、参数、首帧参考及审片修改意见，重新生成整个镜头。已有采样进度无法接着使用，云端生成可能再次计费。', action === 'retry' ? '重试视频生成' : '继续生成', {
                    confirmButtonText: '重新开始生成',
                    cancelButtonText: '暂不继续'
                });
            }
            taskBusy.value[task.id] = action;
            const response = await fetch(`/api/generation-tasks/${encodeURIComponent(task.id)}/control`, {
                method: 'POST',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify({action, expectedUpdatedAt: action === 'retry' ? task.updatedAt : undefined}),
                signal: AbortSignal.timeout(65_000)
            });
            const result = await response.json();
            if (!response.ok) throw new Error(result.message || '任务操作失败');
            if (action === 'retry') ElMessage.success('已开始重试，已完成视频会保留');
            else if (action === 'continue') ElMessage.success(task.kind === 'production' ? '已继续制作' : '已创建新一轮生成');
            else if (action.startsWith('detach')) ElMessage.info('已请求停止跟踪，远端可能仍在执行');
            else if (action === 'close') ElMessage.info(unsettled ? '正在停止，确认结束后关闭任务卡片' : '任务卡片已关闭');
            window.dispatchEvent(new Event('video-rework-changed'));
            return true;
        } catch (cause) {
            if (cause !== "cancel" && cause !== "close") ElMessage.error(userFacingApiError(cause, '连接中断，操作结果尚未确认；恢复连接后会自动核对。'));
        } finally {
            await refresh(true);
            taskBusy.value[task.id] = undefined;
        }
    }

    onMounted(() => {
        const poll = async () => {
            await refresh();
            if (!disposed) timer = setTimeout(poll, 3000);
        };
        void poll();
    });
    onBeforeUnmount(() => {
        disposed = true;
        clearTimeout(timer);
        controller?.abort();
    });
    return {
        overview,
        opened,
        selectedProjectId,
        taskBusy,
        controlTask,
        loading,
        error,
        unreadFailures,
        active,
        recent,
        running,
        queued,
        checking,
        refresh,
        open
    };
}

type TaskState = ReturnType<typeof createTaskState>;
const key: InjectionKey<TaskState> = Symbol("generation-tasks");

export function provideGenerationTasks() {
    const state = createTaskState();
    provide(key, state);
    return state;
}

export function useGenerationTasks() {
    const state = inject(key);
    if (!state) throw new Error("Generation tasks provider is missing");
    return state;
}
