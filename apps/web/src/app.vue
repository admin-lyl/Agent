<template>
  <div class="appShell" :inert="initializing || draftSaving || desktopFlushing">
    <homePage
      ref="homeRef"
      v-show="page === 'home'"
      :active="page === 'home'"
      @create="createFromPrompt"
      @open="openProject"
      @open-production="openProduction"
      @open-created-canvas="openCreatedCanvas"
      @open-player="openPlayer"
      @open-settings="openSettings" />
    <productionPlayer v-if="page === 'player' && playerProject" :project="playerProject" :initial-time="playerTime" @back="leavePlayer" @open-canvas="openPlayerCanvas" @change="changePlayer" />
    <storyboardPage
      v-if="page === 'storyboard'"
      :prompt="draftPrompt"
      :text-mode="draftTextMode"
      :text-model-id="draftTextModelId"
      :attachments="draftAttachments"
      :use-attachment-images="draftUseAttachmentImages"
      :video-resolution="draftVideoResolution"
      :submitting="storyboardSubmitting"
      @cancel="goHome"
      @confirm="createFromStoryboard" />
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
      @rename="(name) => (canvas = canvas ? { ...canvas, name } : canvas)" />
    <settingsDialog v-model="settingsVisible" :initial-category="settingsCategory" @quick-setup="openSetup" />
    <generationTaskDrawer @open-canvas="openTaskCanvas" />
    <modelSetupDialog v-model="setupVisible" :initial-mode="setupMode" :initial-task-type="setupTaskType" :return-to-settings="setupReturnCategory !== null" :lock-task-type="setupReturnCategory !== null && setupReturnCategory !== 'local'" @closed="closeSetup" />
  </div>
</template>

<script setup lang="ts">
import { h, nextTick, onBeforeUnmount, onMounted, ref } from "vue";
import { ElMessage, ElMessageBox } from "element-plus";
import homePage from "./pages/home/index.vue";
import storyboardPage from "./pages/storyboard/index.vue";
import type { StoryboardPlan } from "./pages/storyboard/storyboardApi";
import canvasPage from "./pages/canvas/index.vue";
import { loadCanvas } from './pages/canvas/canvasApi';
import { agentRequest } from './pages/canvas/agent/agentApi';
import productionPlayer from "./pages/player/index.vue";
import settingsDialog from "./pages/settings/settingsDialog.vue";
import modelSetupDialog from "./pages/settings/modelSetupDialog.vue";
import { uiStorage } from "./lib/uiStorage";
import { flushVideoReviews } from "./lib/videoReview";
import { provideGenerationTasks } from "./lib/generationTasks";
import generationTaskDrawer from "./components/generationTaskDrawer.vue";
import type { GenerationTask } from "../../../shared/generationTasks";
import type { CreationAttachment } from "../../../shared/creationAttachments";
import type { SettingsCategory } from "./lib/modelSetup";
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
} from "./pages/workspace/workspaceApi";

const page = ref<"home" | "storyboard" | "canvas" | "player">("home");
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
const homeRef = ref<InstanceType<typeof homePage>>();
const storyboardSubmitting = ref(false);
const settingsVisible = ref(false);
const settingsCategory = ref<SettingsCategory>("text");
const setupVisible = ref(false);
const setupMode = ref<"welcome" | "api" | "local">("welcome");
const setupTaskType = ref<ModelTaskType>("text");
const setupReturnCategory = ref<SettingsCategory | null>(null);
const canvasRef = ref<InstanceType<typeof canvasPage>>();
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
    if (!await flushVideoReviews()) throw new Error("审片意见尚未保存，请在审片面板中重试或处理意见冲突后再退出");
    await homeRef.value?.flushAttachments();
    await nextTick();
    await uiStorage.flush();
    saved = true;
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : "保存创作进度失败");
  }
  if (flushRequestId === requestId) {
    await fetch(`/api/desktop/save-flushed?saved=${saved ? 1 : 0}&requestId=${encodeURIComponent(requestId)}`, { method: "POST" }).catch(() => undefined);
  }
}

function resumeDesktopEditing() { flushRequestId = ""; desktopFlushing.value = false; }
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

function syncUrl(projectId?: string, canvasId?: string) {
  const url = new URL(window.location.href);
  url.searchParams.delete('drama'); url.searchParams.delete('section');
  if (projectId) url.searchParams.set("project", projectId);
  else url.searchParams.delete("project");
  if (canvasId) url.searchParams.set("canvas", canvasId);
  else url.searchParams.delete("canvas");
  if (page.value === "player") url.searchParams.set("view", "player");
  else url.searchParams.delete("view");
  window.history.replaceState(null, "", url);
}

async function createFromPrompt(payload: { name: string; prompt: string; textMode?: "model" | "rules"; textModelId?: string; saveDirectory?: string; attachments: CreationAttachment[]; useAttachmentImages: boolean; videoResolution?: string }) {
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
    await uiStorage.set("h3-creation-draft-v1", { version: 1, draftId: crypto.randomUUID(), prompt: draftPrompt.value, textMode: draftTextMode.value, textModelId: draftTextModelId.value, saveDirectory: draftSaveDirectory.value, attachments: draftAttachments.value, useAttachmentImages: draftUseAttachmentImages.value, videoResolution: draftVideoResolution.value });
    page.value = "storyboard";
  } catch (error) { ElMessage.error(error instanceof Error ? error.message : "草稿保存失败"); }
  finally { draftSaving.value = false; }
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
        h("select", { style: { width: "100%", padding: "9px", background: "var(--h3-surface-input)", color: "var(--h3-text)", border: "1px solid var(--h3-border-strong)", borderRadius: "6px" }, onChange: (event: Event) => { selectedId = (event.target as HTMLSelectElement).value; } }, detail.canvases.map(item => h("option", { value: item.id }, item.name))),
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
  return { ...created, updatedAt: Date.now() };
}

async function createFromStoryboard(plan: StoryboardPlan, options?: { autoGenerate?: boolean }) {
  if (storyboardSubmitting.value) return;
  storyboardSubmitting.value = true;
  try {
    await uiStorage.flush();
    const attachmentIds = draftAttachments.value.map(file => file.id);
    const detail = await createProject(plan.title || draftPrompt.value.slice(0, 40), { originalPrompt: draftPrompt.value, storyboard: { ...plan, videoResolution: plan.videoResolution || draftVideoResolution.value }, autoGenerate: options?.autoGenerate, directory: draftSaveDirectory.value || undefined, attachmentIds });
    try { await uiStorage.set("h3-creation-draft-v1", null); }
    catch { ElMessage.warning("项目已创建，但草稿清理失败；退出时会再次保存，请勿重复创建项目"); }
    try { await homeRef.value?.completeVideoCreation(draftPrompt.value, attachmentIds); }
    catch { ElMessage.warning("项目已创建，但创作台草稿清理失败；退出时会再次保存"); }
    draftSaveDirectory.value = "";
    project.value = { id: detail.id, name: detail.name };
    if (detail.firstCanvas) {
      initialPrompt.value = draftPrompt.value;
      initialStoryboard.value = plan;
      canvas.value = detail.firstCanvas;
      if (options?.autoGenerate) {
        canvas.value = null;
        page.value = "home";
        syncUrl();
        ElMessage.success("项目已创建，视频将在后台按顺序生成并自动合并。");
      } else {
        page.value = "canvas";
        syncUrl(detail.id, detail.firstCanvas.id);
      }
    } else {
      await goHome();
    }
  } catch (error) {
    if (["MODEL_SELECTION_REQUIRED", "MODEL_UNAVAILABLE"].includes((error as { errorCode?: string })?.errorCode || "")) openSettings("media");
    ElMessage.error(error instanceof Error ? error.message : "创建项目失败");
  } finally {
    storyboardSubmitting.value = false;
  }
}

async function openProduction(target: Pick<Project, "id" | "name">, canvasId: string) {
  try {
    const detail = await openProjectById(target.id);
    const found = await resolveProjectCanvas(detail, canvasId);
    project.value = { id: detail.id, name: detail.name };
    canvas.value = found;
    initialPrompt.value = "";
    initialStoryboard.value = undefined;
    page.value = "canvas";
    syncUrl(detail.id, found.id);
    return true;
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
    await openProduction({ id: task.projectId, name: task.projectName }, task.canvasId);
  }
  if (canvas.value?.id === task.canvasId) generationTasks.opened.value = false;
}

async function openPlayer(target: Project) {
  try {
    const detail = await openProjectById(target.id);
    if (!detail.media?.isFinal) throw new Error("成片文件不可用，请进入制作画布检查");
    playerProject.value = detail;
    playerTime.value = 0;
    returnToPlayer.value = false;
    page.value = "player";
    syncUrl(detail.id);
  } catch (error) { ElMessage.error(error instanceof Error ? error.message : "无法打开成片"); }
}

function changePlayer(target: Project) {
  playerProject.value = target;
  playerTime.value = 0;
  syncUrl(target.id);
}

async function openPlayerCanvas(target: Project, canvasId: string, time: number) {
  playerProject.value = target;
  playerTime.value = time;
  returnToPlayer.value = true;
  await openProduction(target, canvasId);
}

function backFromCanvas() {
  if (returnToPlayer.value && playerProject.value) { page.value = "player"; syncUrl(playerProject.value.id); }
  else goHome();
}

function leavePlayer() { returnToPlayer.value = false; goHome(); }

async function openProject(target: Pick<Project, "id" | "name">) {
  try {
    const detail = await openProjectById(target.id);
    const targetCanvas = await resolveProjectCanvas(detail);
    project.value = { id: detail.id, name: detail.name };
    canvas.value = targetCanvas;
    initialPrompt.value = "";
    initialStoryboard.value = undefined;
    page.value = "canvas";
    syncUrl(detail.id, targetCanvas.id);
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : "打开项目失败");
  }
}

function openCanvas(target: ProjectCanvas & { focusNodeId?: string }) {
  if (!project.value) return;
  canvasFocus.value = target.focusNodeId ? { canvasId: target.id, nodeId: target.focusNodeId } : undefined;
  canvas.value = target;
  initialPrompt.value = "";
  initialStoryboard.value = undefined;
  page.value = "canvas";
  syncUrl(project.value.id, target.id);
}

async function goHome() {
  if (page.value === "storyboard") {
    try { await uiStorage.set("h3-creation-draft-v1", null); }
    catch (error) { ElMessage.error(error instanceof Error ? error.message : "清理草稿失败"); return; }
    draftSaveDirectory.value = "";
  }
  page.value = "home";
  returnToPlayer.value = false;
  project.value = null;
  canvas.value = null;
  canvasFocus.value = undefined;
  initialPrompt.value = "";
  initialStoryboard.value = undefined;
  draftPrompt.value = "";
  draftAttachments.value = [];
  syncUrl();
}

async function restoreSession() {
  await uiStorage.initialize();
  const params = new URLSearchParams(window.location.search);

  const projectId = params.get("project") || params.get("drama");
  const canvasId = params.get("canvas");
  if (!projectId) {
    try {
      const draft = await uiStorage.get("h3-creation-draft-v1");
      if (draft?.version === 1 && typeof draft.prompt === "string" && draft.prompt.trim()) {
        draftAttachments.value = draft.attachments || []; draftUseAttachmentImages.value = draft.useAttachmentImages !== false;
        draftVideoResolution.value = draft.videoResolution || '720p';
        draftPrompt.value = draft.prompt; draftTextMode.value = draft.textMode === "model" ? "model" : "rules"; draftTextModelId.value = String(draft.textModelId || ""); draftSaveDirectory.value = typeof draft.saveDirectory === "string" ? draft.saveDirectory : ""; page.value = "storyboard";
      }
    } catch { /* Ignore obsolete or damaged local drafts. */ }
    return;
  }
  try {
    const detail = await openProjectById(projectId);
    if (params.get("view") === "player" && detail.media?.isFinal) {
      playerProject.value = detail;
      page.value = "player";
      syncUrl(detail.id);
      return;
    }
    project.value = { id: detail.id, name: detail.name };
    const found = await resolveProjectCanvas(detail, canvasId || undefined);
    canvas.value = found;
    page.value = "canvas";
    syncUrl(detail.id, found.id);
  } catch {
    /* 深链接失效时回到创作台 */
  }
}

onMounted(() => {
  startup = restoreSession()
    .then(async () => { if (!(await getModelSetup()).completed) openSetup("welcome"); })
    .catch(error => { ElMessage.error(error instanceof Error ? error.message : "恢复创作进度失败"); })
    .finally(() => { initializing.value = false; });
});
</script>

<style>
.appShell {
  width: 100%;
  height: 100%;
}
</style>
