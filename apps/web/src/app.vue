<template>
  <div class="appShell" :inert="initializing || draftSaving || desktopFlushing">
    <mainLayout
        ref="homeRef"
        v-show="page === 'home'"
        :active="page === 'home'"
        @create="createFromPrompt"
        @open="openProject"
        @open-production="openProduction"
        @open-created-canvas="openCreatedCanvas"
        @open-player="openPlayer"
        @open-settings="openSettings"/>
    <productionPlayer v-if="page === 'player' && playerProject" :key="playerProject.id" :project="playerProject"
                      :initial-time="playerTime" @back="leavePlayer" @open-canvas="openPlayerCanvas"
                      @change="changePlayer"/>
    <storyboardPage
        ref="storyboardRef"
        v-if="page === 'storyboard'"
        :prompt="draftPrompt"
        :text-mode="draftTextMode"
        :text-model-id="draftTextModelId"
        :attachments="draftAttachments"
        :use-attachment-images="draftUseAttachmentImages"
        :video-resolution="draftVideoResolution"
        :submitting="storyboardSubmitting"
        @cancel="goHome"
        @confirm="createFromStoryboard"/>
    <canvasPage
        ref="canvasRef"
        v-else-if="page === 'canvas' && canvas && project"
        :key="canvas.id"
        :canvas-id="canvas.id"
        :canvas-name="canvas.name"
        :project-id="project.id"
        :project-name="project.name"
        :initial-prompt="initialPrompt"
        :initial-storyboard="initialStoryboard"
        :initial-focus-node-id="canvasFocus?.canvasId === canvas.id ? canvasFocus.nodeId : undefined"
        :back-label="returnToPlayer ? '返回成片' : '创作台'"
        @back="backFromCanvas"
        @open-canvas="openCanvas"
        @rename="(name) => (canvas = canvas ? { ...canvas, name } : canvas)"/>
    <notFoundPage v-if="page === 'notFound'"/>
    <settingsDialog v-model="settingsVisible" :initial-category="settingsCategory" @quick-setup="openSetup"/>
    <generationTaskDrawer @open-canvas="openTaskCanvas"/>
    <modelSetupDialog v-model="setupVisible" :initial-mode="setupMode" :initial-task-type="setupTaskType"
                      :return-to-settings="setupReturnCategory !== null"
                      :lock-task-type="setupReturnCategory !== null && setupReturnCategory !== 'local'"
                      @closed="closeSetup"/>
  </div>
</template>

<script setup lang="ts">
import {h, nextTick, onBeforeUnmount, onMounted, ref, computed} from "vue";
import {
  useRoute,
  useRouter,
  isNavigationFailure,
  type RouteLocationNormalized,
  type RouteLocationRaw
} from "vue-router";
import {persistentQuery} from "./router/routes";
import notFoundPage from "./pages/notFound/index.vue";
import {ElMessage, ElMessageBox} from "element-plus";
import mainLayout from "./layouts/mainLayout.vue";
import storyboardPage from "./pages/storyboard/index.vue";
import type {StoryboardPlan} from "./api/storyboard";
import canvasPage from "./pages/canvas/index.vue";
import {loadCanvas} from './api/canvas';
import {agentRequest} from './api/agent';
import productionPlayer from "./pages/player/index.vue";
import settingsDialog from "./components/settings/settingsDialog.vue";
import modelSetupDialog from "./components/settings/modelSetupDialog.vue";
import {uiStorage} from "./lib/uiStorage";
import {flushVideoReviews} from "./lib/videoReview";
import {provideGenerationTasks} from "./lib/generationTasks";
import generationTaskDrawer from "./components/generation/generationTaskDrawer.vue";
import type {GenerationTask} from "@h3-video/shared/generationTasks";
import type {CreationAttachment} from "@h3-video/shared/creationAttachments";
import type {SettingsCategory} from "./lib/modelSetup";
import {
  createProjectCanvas,
  getModelSetup,
  createProject,
  getProject,
  openProject as openProjectById,
  type Project,
  type ProjectCanvas,
  type ProjectDetail,
  type ModelTaskType,
} from "./api/workspace";

const route = useRoute();
const router = useRouter();
const page = computed(() => route.meta.page as 'home' | 'storyboard' | 'canvas' | 'player' | 'notFound');
const playerProject = ref<Project | null>(null);
const playerTime = ref(0);
const returnToPlayer = ref(false);
const project = ref<Pick<Project, "id" | "name"> | null>(null);
const canvas = ref<ProjectCanvas | null>(null);
const canvasFocus = ref<{ canvasId: string; nodeId: string }>();
const initialPrompt = ref("");
const initialStoryboard = ref<StoryboardPlan>();
const draftPrompt = ref("");
const draftTextMode = ref<"model" | "rules">("rules");
const draftTextModelId = ref("");
const draftSaveDirectory = ref("");
const draftAttachments = ref<CreationAttachment[]>([]);
const draftUseAttachmentImages = ref(true);
const draftVideoResolution = ref('720p');
const homeRef = ref<InstanceType<typeof mainLayout>>();
const storyboardSubmitting = ref(false);
const settingsVisible = ref(false);
const settingsCategory = ref<SettingsCategory>("text");
const setupVisible = ref(false);
const setupMode = ref<"welcome" | "api" | "local">("welcome");
const setupTaskType = ref<ModelTaskType>("text");
const setupReturnCategory = ref<SettingsCategory | null>(null);
const canvasRef = ref<InstanceType<typeof canvasPage>>();
const storyboardRef = ref<InstanceType<typeof storyboardPage>>();
const initializing = ref(true);
const draftSaving = ref(false);
const desktopFlushing = ref(false);
const generationTasks = provideGenerationTasks();
let startup: Promise<void> = Promise.resolve();
let flushRequestId = "";

async function flushDesktopShell(event: Event) {
  if (new URLSearchParams(window.location.search).get("desktop") !== "1") return;
  const requestId = String((event as CustomEvent<{ requestId?: string }>).detail?.requestId || "");
  if (!requestId) return;
  flushRequestId = requestId;
  desktopFlushing.value = true;
  let saved = false;
  try {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    await startup;
    await nextTick();
    if (storyboardSubmitting.value) throw new Error("正在创建项目，请稍后再退出");
    if (page.value === "canvas" && !await canvasRef.value?.flushSave()) throw new Error("画布保存失败，请重试");
    await storyboardRef.value?.flushDraft();
    if (!await flushVideoReviews()) throw new Error("审片意见尚未保存，请在审片面板中重试或处理意见冲突后再退出");
    await homeRef.value?.flushAttachments();
    await nextTick();
    await uiStorage.flush();
    saved = true;
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : "保存创作进度失败");
  }
  if (flushRequestId === requestId) {
    await fetch(`/api/desktop/save-flushed?saved=${saved ? 1 : 0}&requestId=${encodeURIComponent(requestId)}`, {method: "POST"}).catch(() => undefined);
  }
}

function resumeDesktopEditing() {
  flushRequestId = "";
  desktopFlushing.value = false;
}

onMounted(() => {
  window.addEventListener("h3-desktop:flush-save", flushDesktopShell);
  window.addEventListener("h3-desktop:resume-editing", resumeDesktopEditing);
  window.addEventListener("open-model-setup", handleModelSetup);
});
onBeforeUnmount(() => {
  window.removeEventListener("h3-desktop:flush-save", flushDesktopShell);
  window.removeEventListener("h3-desktop:resume-editing", resumeDesktopEditing);
  window.removeEventListener("open-model-setup", handleModelSetup);
});

function openSetup(mode: "welcome" | "api" | "local", taskType: ModelTaskType = "text", returnCategory?: SettingsCategory) {
  setupReturnCategory.value = returnCategory ?? null;
  settingsVisible.value = false;
  setupMode.value = mode;
  setupTaskType.value = taskType;
  setupVisible.value = true;
}

function closeSetup() {
  if (setupReturnCategory.value !== null) {
    settingsCategory.value = setupReturnCategory.value;
    setupReturnCategory.value = null;
    settingsVisible.value = true;
  }
}

function handleModelSetup(event: Event) {
  const taskType = (event as CustomEvent<{ taskType: ModelTaskType }>).detail?.taskType;
  if (taskType === "text") openSettings("text");
  else if (taskType === "image") openSettings("image");
  else if (taskType === "video") openSettings("media");
}

function openSettings(category: SettingsCategory) {
  settingsCategory.value = category;
  settingsVisible.value = true;
}

async function navigate(target: RouteLocationRaw) {
  const result = await router.push(target);
  return !isNavigationFailure(result);
}

function homeLocation() {
  return {name: 'home', query: persistentQuery(route)};
}

function canvasLocation(projectId: string, canvasId: string) {
  return {name: 'canvas', params: {projectId, canvasId}, query: persistentQuery(route)};
}

async function createFromPrompt(payload: {
  name: string;
  prompt: string;
  textMode?: "model" | "rules";
  textModelId?: string;
  saveDirectory?: string;
  attachments: CreationAttachment[];
  useAttachmentImages: boolean;
  videoResolution?: string
}) {
  if (draftSaving.value) return;
  draftSaving.value = true;
  draftPrompt.value = payload.prompt;
  draftSaveDirectory.value = payload.saveDirectory || "";
  draftTextMode.value = payload.textMode || "rules";
  draftTextModelId.value = payload.textModelId || "";
  draftAttachments.value = [...payload.attachments];
  draftUseAttachmentImages.value = payload.useAttachmentImages;
  draftVideoResolution.value = payload.videoResolution || '720p';
  try {
    await uiStorage.set("h3-creation-draft-v1", {
      version: 1,
      draftId: crypto.randomUUID(),
      prompt: draftPrompt.value,
      textMode: draftTextMode.value,
      textModelId: draftTextModelId.value,
      saveDirectory: draftSaveDirectory.value,
      attachments: draftAttachments.value,
      useAttachmentImages: draftUseAttachmentImages.value,
      videoResolution: draftVideoResolution.value
    });
    await navigate({name: "storyboard", query: persistentQuery(route)});
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : "草稿保存失败");
  } finally {
    draftSaving.value = false;
  }
}

async function resolveProjectCanvas(detail: ProjectDetail, requestedId?: string): Promise<ProjectCanvas> {
  if (!requestedId && detail.agent) {
    const state = await agentRequest(`/api/projects/${encodeURIComponent(detail.id)}/agent`);
    const primary = detail.canvases.find(item => item.id === state.canvasId);
    if (primary) return primary;
  }
  const requested = requestedId ? detail.canvases.find((item) => item.id === requestedId) : undefined;
  if (requestedId && !requested) {
    if (!detail.canvases.length) throw new Error("作品的来源画布已不存在，项目中没有其他可用画布");
    let selectedId = detail.canvases[0]!.id;
    await ElMessageBox({
      title: "选择制作画布",
      message: h("div", [
        h("p", "作品的来源画布已不存在，请选择要打开的画布。"),
        h("select", {
          style: {
            width: "100%",
            padding: "9px",
            background: "var(--h3-surface-input)",
            color: "var(--h3-text)",
            border: "1px solid var(--h3-border-strong)",
            borderRadius: "6px"
          }, onChange: (event: Event) => {
            selectedId = (event.target as HTMLSelectElement).value;
          }
        }, detail.canvases.map(item => h("option", {value: item.id}, item.name))),
      ]),
      showCancelButton: true, confirmButtonText: "打开画布", cancelButtonText: "取消",
    });
    return detail.canvases.find(item => item.id === selectedId)!;
  }
  const productionCanvas = detail.production
      ? detail.canvases.find((item) => item.id === detail.production?.canvasId)
      : undefined;
  const recentCanvas = [...detail.canvases].sort((left, right) => right.updatedAt - left.updatedAt)[0];
  if (requested || productionCanvas || recentCanvas) return requested || productionCanvas || recentCanvas!;
  const created = await createProjectCanvas(detail.id, "画布 1");
  return {...created, updatedAt: Date.now()};
}

async function createFromStoryboard(plan: StoryboardPlan, options?: { autoGenerate?: boolean }) {
  if (storyboardSubmitting.value) return;
  storyboardSubmitting.value = true;
  try {
    await uiStorage.flush();
    const attachmentIds = draftAttachments.value.map(file => file.id);
    const detail = await createProject(plan.title || draftPrompt.value.slice(0, 40), {
      originalPrompt: draftPrompt.value,
      storyboard: {...plan, videoResolution: plan.videoResolution || draftVideoResolution.value},
      autoGenerate: options?.autoGenerate,
      directory: draftSaveDirectory.value || undefined,
      attachmentIds
    });
    try {
      await uiStorage.set("h3-creation-draft-v1", null);
    } catch {
      ElMessage.warning("项目已创建，但草稿清理失败；退出时会再次保存，请勿重复创建项目");
    }
    try {
      await homeRef.value?.completeVideoCreation(draftPrompt.value, attachmentIds);
    } catch {
      ElMessage.warning("项目已创建，但创作台草稿清理失败；退出时会再次保存");
    }
    draftSaveDirectory.value = "";
    if (detail.firstCanvas && !options?.autoGenerate) {
      initialPrompt.value = draftPrompt.value;
      initialStoryboard.value = plan;
      await navigate(canvasLocation(detail.id, detail.firstCanvas.id));
    } else {
      await navigate(homeLocation());
      if (options?.autoGenerate) ElMessage.success("项目已创建，视频将在后台按顺序生成并自动合并。");
    }
  } catch (error) {
    if (["MODEL_SELECTION_REQUIRED", "MODEL_UNAVAILABLE"].includes((error as {
      errorCode?: string
    })?.errorCode || "")) openSettings("media");
    ElMessage.error(error instanceof Error ? error.message : "创建项目失败");
  } finally {
    storyboardSubmitting.value = false;
  }
}

async function openProduction(target: Pick<Project, "id" | "name">, canvasId: string) {
  try {
    const detail = await openProjectById(target.id);
    const found = await resolveProjectCanvas(detail, canvasId);
    initialPrompt.value = "";
    initialStoryboard.value = undefined;
    return await navigate(canvasLocation(detail.id, found.id));
  } catch (error) {
    if (error !== "cancel" && error !== "close") ElMessage.error(error instanceof Error ? error.message : "无法打开制作过程");
    return false;
  }
}

async function openCreatedCanvas(target: Pick<Project, "id" | "name">, canvasId: string, opened: (success: boolean) => void) {
  try {
    // Acknowledge only after the saved document can be read. The home page keeps
    // the creation ID when opening fails, so retry cannot create another project.
    await loadCanvas(canvasId);
    opened(await openProduction(target, canvasId));
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '无法打开新建画布');
    opened(false);
  }
}

async function openTaskCanvas(task: GenerationTask) {
  if (page.value === "canvas" && !await canvasRef.value?.flushSave()) return;
  if (page.value !== "canvas" || canvas.value?.id !== task.canvasId) {
    returnToPlayer.value = false;
    await openProduction({id: task.projectId, name: task.projectName}, task.canvasId);
  }
  if (canvas.value?.id === task.canvasId) generationTasks.opened.value = false;
}

async function openPlayer(target: Project) {
  returnToPlayer.value = false;
  await navigate({name: 'player', params: {projectId: target.id}, query: persistentQuery(route)});
}

async function changePlayer(target: Project) {
  await navigate({name: 'player', params: {projectId: target.id}, query: persistentQuery(route)});
}

async function openPlayerCanvas(target: Project, canvasId: string, time: number) {
  playerTime.value = time;
  returnToPlayer.value = true;
  await openProduction(target, canvasId);
}

async function backFromCanvas() {
  if (returnToPlayer.value && playerProject.value) {
    await navigate({name: 'player', params: {projectId: playerProject.value.id}, query: persistentQuery(route)});
  } else await goHome();
}

async function leavePlayer() {
  returnToPlayer.value = false;
  await goHome();
}

async function openProject(target: Pick<Project, 'id' | 'name'>) {
  await navigate({name: 'projectEntry', params: {projectId: target.id}, query: persistentQuery(route)});
}

async function openCanvas(target: ProjectCanvas & { focusNodeId?: string }) {
  if (!project.value) return;
  const focus = target.focusNodeId ? {canvasId: target.id, nodeId: target.focusNodeId} : undefined;
  if (await navigate(canvasLocation(project.value.id, target.id))) canvasFocus.value = focus;
}

async function goHome() {
  await navigate(homeLocation());
}

async function restoreDraft() {
  const draft = await uiStorage.get('h3-creation-draft-v1');
  if (typeof draft?.prompt !== 'string' || !draft.prompt.trim()) return false;
  draftAttachments.value = draft.attachments || [];
  draftUseAttachmentImages.value = draft.useAttachmentImages !== false;
  draftVideoResolution.value = draft.videoResolution || '720p';
  draftPrompt.value = draft.prompt;
  draftTextMode.value = draft.textMode === 'model' ? 'model' : 'rules';
  draftTextModelId.value = draft.textModelId || '';
  draftSaveDirectory.value = draft.saveDirectory || '';
  return true;
}

const storageReady = uiStorage.initialize();
let routeVersion = 0;
const removeNavigationGuard = router.beforeResolve(async (to, from) => {
  const version = ++routeVersion;
  try {
    await storageReady;
    if (from.name && to.fullPath !== from.fullPath) {
      if (desktopFlushing.value) return false;
      if (storyboardSubmitting.value && await uiStorage.get('h3-creation-draft-v1')) return false;
      if (from.meta.page === 'canvas' && canvasRef.value && !await canvasRef.value.flushSave()) return false;
      if (from.meta.page === 'storyboard') await storyboardRef.value?.flushDraft();
      if (!await flushVideoReviews()) return false;
      await homeRef.value?.flushAttachments();
      await uiStorage.flush();
    }
    if (to.name === 'storyboard' && !await restoreDraft()) {
      ElMessage.info('没有可恢复的分镜草稿，请先在创作台规划视频');
      return {...homeLocation(), replace: true};
    }
    if (to.meta.page === 'canvas' || to.meta.page === 'player') {
      const detail = await openProjectById(String(to.params.projectId));
      if (version !== routeVersion) return false;
      if (to.meta.page === 'player') {
        if (!detail.media?.isFinal) throw new Error('成片文件不可用，请进入制作画布检查');
        playerProject.value = detail;
        if (!returnToPlayer.value) playerTime.value = 0;
      } else {
        const found = await resolveProjectCanvas(detail, to.params.canvasId ? String(to.params.canvasId) : undefined);
        if (version !== routeVersion) return false;
        if (to.name === 'projectEntry' || found.id !== to.params.canvasId) return {
          ...canvasLocation(detail.id, found.id),
          replace: true
        };
        project.value = {id: detail.id, name: detail.name};
        canvas.value = found;
        canvasFocus.value = undefined;
      }
    }
  } catch (error) {
    if (error === 'cancel' || error === 'close') return from.name ? false : {...homeLocation(), replace: true};
    ElMessage.error(error instanceof Error ? error.message : '无法打开页面');
    return from.name ? false : {...homeLocation(), replace: true};
  }
});
onBeforeUnmount(removeNavigationGuard);
router.afterEach((to, from, failure) => {
  if (failure) return;
  if (from.meta.page === 'canvas' && (to.meta.page !== 'canvas' || to.params.canvasId !== from.params.canvasId)) {
    initialPrompt.value = '';
    initialStoryboard.value = undefined;
  }
  if (to.meta.page !== 'canvas' && to.meta.page !== 'player') returnToPlayer.value = false;
});

async function restoreSession() {
  await storageReady;
  await router.isReady();
}

onMounted(() => {
  startup = restoreSession()
      .then(async () => {
        if (!(await getModelSetup()).completed) openSetup("welcome");
      })
      .catch(error => {
        ElMessage.error(error instanceof Error ? error.message : "恢复创作进度失败");
      })
      .finally(() => {
        initializing.value = false;
      });
});
</script>

<style>
.appShell {
  width: 100%;
  height: 100%;
}
</style>
