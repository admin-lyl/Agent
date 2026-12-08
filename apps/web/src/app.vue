<template>
  <homePage v-if="page === 'home'" @create="createFromPrompt" @open="openProject" />
  <storyboardPage
    v-else-if="page === 'storyboard'"
    :prompt="draftPrompt"
    @cancel="goHome"
    @confirm="createFromStoryboard" />
  <projectPage
    v-else-if="page === 'project' && project"
    :key="project.id"
    :project-id="project.id"
    @back="goHome"
    @open="openCanvas"
    @rename="(name) => (project = project ? { ...project, name } : project)" />
  <canvasPage
    v-else-if="page === 'canvas' && canvas && project"
    :key="canvas.id"
    :canvas-id="canvas.id"
    :canvas-name="canvas.name"
    :project-id="project.id"
    :initial-prompt="initialPrompt"
    :initial-storyboard="initialStoryboard"
    @back="backToProject"
    @rename="(name) => (canvas = canvas ? { ...canvas, name } : canvas)" />
</template>

<script setup lang="ts">
import { onMounted, ref } from "vue";
import { ElMessage } from "element-plus";
import homePage from "./pages/home/index.vue";
import storyboardPage from "./pages/storyboard/index.vue";
import type { StoryboardPlan } from "./pages/storyboard/storyboardApi";
import projectPage from "./pages/project/index.vue";
import canvasPage from "./pages/canvas/index.vue";
import {
  createProject,
  getProject,
  type Project,
  type ProjectCanvas,
} from "./pages/workspace/workspaceApi";

const page = ref<"home" | "storyboard" | "project" | "canvas">("home");
const project = ref<Pick<Project, "id" | "name"> | null>(null);
const canvas = ref<ProjectCanvas | null>(null);
const initialPrompt = ref("");
const initialStoryboard = ref<StoryboardPlan>();
const draftPrompt = ref("");

function syncUrl(projectId?: string, canvasId?: string) {
  const url = new URL(window.location.href);
  if (projectId) url.searchParams.set("project", projectId);
  else url.searchParams.delete("project");
  if (canvasId) url.searchParams.set("canvas", canvasId);
  else url.searchParams.delete("canvas");
  window.history.replaceState(null, "", url);
}

function createFromPrompt(payload: { name: string; prompt: string }) {
  draftPrompt.value = payload.prompt;
  page.value = "storyboard";
}

async function createFromStoryboard(plan: StoryboardPlan) {
  try {
    const detail = await createProject(plan.title || draftPrompt.value.slice(0, 40), { originalPrompt: draftPrompt.value, storyboard: plan });
    project.value = { id: detail.id, name: detail.name };
    if (detail.firstCanvas) {
      initialPrompt.value = draftPrompt.value;
      initialStoryboard.value = plan;
      canvas.value = detail.firstCanvas;
      page.value = "canvas";
      syncUrl(detail.id, detail.firstCanvas.id);
    } else {
      page.value = "project";
      syncUrl(detail.id);
    }
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : "创建项目失败");
  }
}

function openProject(target: Pick<Project, "id" | "name">) {
  project.value = { id: target.id, name: target.name };
  canvas.value = null;
  initialPrompt.value = "";
  initialStoryboard.value = undefined;
  page.value = "project";
  syncUrl(target.id);
}

function openCanvas(target: ProjectCanvas) {
  if (!project.value) return;
  canvas.value = target;
  initialPrompt.value = "";
  initialStoryboard.value = undefined;
  page.value = "canvas";
  syncUrl(project.value.id, target.id);
}

function backToProject() {
  if (!project.value) return goHome();
  page.value = "project";
  canvas.value = null;
  initialPrompt.value = "";
  initialStoryboard.value = undefined;
  syncUrl(project.value.id);
}

function goHome() {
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
  if (!projectId) return;
  try {
    const detail = await getProject(projectId);
    project.value = { id: detail.id, name: detail.name };
    const found = canvasId ? detail.canvases.find((item) => item.id === canvasId) : undefined;
    if (found) {
      canvas.value = found;
      page.value = "canvas";
      syncUrl(detail.id, found.id);
    } else {
      page.value = "project";
      syncUrl(detail.id);
    }
  } catch {
    /* 深链接失效时回到创作台 */
  }
});
</script>
