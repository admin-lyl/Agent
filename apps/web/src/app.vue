<template>
  <div class="appShell">
    <homePage
      v-show="page === 'home'"
      :active="page === 'home'"
      @create="createFromPrompt"
      @open="openProject"
      @open-production="openProduction"
      @open-player="openPlayer"
      @open-settings="openSettings" />
    <productionPlayer v-if="page === 'player' && playerProject" :project="playerProject" :initial-time="playerTime" @back="leavePlayer" @open-canvas="openPlayerCanvas" @change="changePlayer" />
    <storyboardPage
      v-if="page === 'storyboard'"
      :prompt="draftPrompt"
      :text-mode="draftTextMode"
      :text-model-id="draftTextModelId"
      :submitting="storyboardSubmitting"
      @cancel="goHome"
      @confirm="createFromStoryboard" />
    <canvasPage
      v-else-if="page === 'canvas' && canvas && project"
      :key="canvas.id"
      :canvas-id="canvas.id"
      :canvas-name="canvas.name"
      :project-id="project.id"
      :project-name="project.name"
      :initial-prompt="initialPrompt"
      :initial-storyboard="initialStoryboard"
      :back-label="returnToPlayer ? '返回成片' : '创作台'"
      @back="backFromCanvas"
      @open-canvas="openCanvas"
      @rename="(name) => (canvas = canvas ? { ...canvas, name } : canvas)" />
    <settingsDialog v-model="settingsVisible" :initial-category="settingsCategory" />
  </div>
</template>

<script setup lang="ts">
import { h, onMounted, ref } from "vue";
import { ElMessage, ElMessageBox } from "element-plus";
import homePage from "./pages/home/index.vue";
import storyboardPage from "./pages/storyboard/index.vue";
import type { StoryboardPlan } from "./pages/storyboard/storyboardApi";
import canvasPage from "./pages/canvas/index.vue";
import productionPlayer from "./pages/player/index.vue";
import settingsDialog from "./pages/settings/settingsDialog.vue";
import {
  createProjectCanvas,
  createProject,
  getProject,
  openProject as openProjectById,
  type Project,
  type ProjectCanvas,
  type ProjectDetail,
} from "./pages/workspace/workspaceApi";

const page = ref<"home" | "storyboard" | "canvas" | "player">("home");
const playerProject = ref<Project | null>(null);
const playerTime = ref(0);
const returnToPlayer = ref(false);
const project = ref<Pick<Project, "id" | "name"> | null>(null);
const canvas = ref<ProjectCanvas | null>(null);
const initialPrompt = ref("");
const initialStoryboard = ref<StoryboardPlan>();
const draftPrompt = ref("");
const draftTextMode = ref<"model" | "rules">("rules");
const draftTextModelId = ref("");
const draftSaveDirectory = ref("");
const storyboardSubmitting = ref(false);
const settingsVisible = ref(false);
const settingsCategory = ref<"text" | "image" | "media">("text");

function openSettings(category: "text" | "image" | "media") {
  settingsCategory.value = category;
  settingsVisible.value = true;
}

function syncUrl(projectId?: string, canvasId?: string) {
  const url = new URL(window.location.href);
  if (projectId) url.searchParams.set("project", projectId);
  else url.searchParams.delete("project");
  if (canvasId) url.searchParams.set("canvas", canvasId);
  else url.searchParams.delete("canvas");
  if (page.value === "player") url.searchParams.set("view", "player");
  else url.searchParams.delete("view");
  window.history.replaceState(null, "", url);
}

function createFromPrompt(payload: { name: string; prompt: string; textMode?: "model" | "rules"; textModelId?: string; saveDirectory?: string }) {
  draftPrompt.value = payload.prompt;
  draftSaveDirectory.value = payload.saveDirectory || "";
  draftTextMode.value = payload.textMode || "rules";
  draftTextModelId.value = payload.textModelId || "";
  localStorage.setItem("h3-creation-draft-v1", JSON.stringify({ version: 1, draftId: crypto.randomUUID(), prompt: draftPrompt.value, textMode: draftTextMode.value, textModelId: draftTextModelId.value, saveDirectory: draftSaveDirectory.value }));
  page.value = "storyboard";
}

async function resolveProjectCanvas(detail: ProjectDetail, requestedId?: string): Promise<ProjectCanvas> {
  const requested = requestedId ? detail.canvases.find((item) => item.id === requestedId) : undefined;
  if (requestedId && !requested) {
    if (!detail.canvases.length) throw new Error("作品的来源画布已不存在，项目中没有其他可用画布");
    let selectedId = detail.canvases[0]!.id;
    await ElMessageBox({
      title: "选择制作画布",
      message: h("div", [
        h("p", "作品的来源画布已不存在，请选择要打开的画布。"),
        h("select", { style: { width: "100%", padding: "9px", background: "#252a25", color: "#fff", border: "1px solid #596052", borderRadius: "6px" }, onChange: (event: Event) => { selectedId = (event.target as HTMLSelectElement).value; } }, detail.canvases.map(item => h("option", { value: item.id }, item.name))),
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
    const detail = await createProject(plan.title || draftPrompt.value.slice(0, 40), { originalPrompt: draftPrompt.value, storyboard: plan, autoGenerate: options?.autoGenerate, directory: draftSaveDirectory.value || undefined });
    localStorage.removeItem("h3-creation-draft-v1");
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
      goHome();
    }
  } catch (error) {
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
  } catch (error) {
    if (error !== "cancel" && error !== "close") ElMessage.error(error instanceof Error ? error.message : "无法打开制作过程");
  }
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

function openCanvas(target: ProjectCanvas) {
  if (!project.value) return;
  canvas.value = target;
  initialPrompt.value = "";
  initialStoryboard.value = undefined;
  page.value = "canvas";
  syncUrl(project.value.id, target.id);
}

function goHome() {
  if (page.value === "storyboard") {
    localStorage.removeItem("h3-creation-draft-v1");
    draftSaveDirectory.value = "";
  }
  page.value = "home";
  returnToPlayer.value = false;
  project.value = null;
  canvas.value = null;
  initialPrompt.value = "";
  initialStoryboard.value = undefined;
  draftPrompt.value = "";
  syncUrl();
}

onMounted(async () => {
  const params = new URLSearchParams(window.location.search);
  const projectId = params.get("project");
  const canvasId = params.get("canvas");
  if (!projectId) {
    try {
      const draft = JSON.parse(localStorage.getItem("h3-creation-draft-v1") || "null");
      if (draft?.version === 1 && typeof draft.prompt === "string" && draft.prompt.trim()) {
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
});
</script>

<style>
.appShell {
  width: 100%;
  height: 100%;
}
</style>
