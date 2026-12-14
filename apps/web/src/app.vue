<template>
  <div class="appShell">
    <homePage
      v-if="page === 'home'"
      @create="createFromPrompt"
      @open="openProject"
      @open-production="openProduction"
      @open-settings="openSettings" />
    <storyboardPage
      v-else-if="page === 'storyboard'"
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
      @back="goHome"
      @open-canvas="openCanvas"
      @rename="(name) => (canvas = canvas ? { ...canvas, name } : canvas)" />
    <settingsDialog v-model="settingsVisible" :initial-category="settingsCategory" />
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from "vue";
import { ElMessage } from "element-plus";
import homePage from "./pages/home/index.vue";
import storyboardPage from "./pages/storyboard/index.vue";
import type { StoryboardPlan } from "./pages/storyboard/storyboardApi";
import canvasPage from "./pages/canvas/index.vue";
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

const page = ref<"home" | "storyboard" | "canvas">("home");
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
    ElMessage.error(error instanceof Error ? error.message : "无法打开制作过程");
  }
}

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
