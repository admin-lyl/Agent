<template>
  <homePage v-if="page === 'home'" @create="createFromPrompt" @open="openProject" />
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
    @back="backToProject"
    @rename="(name) => (canvas = canvas ? { ...canvas, name } : canvas)" />
</template>

<script setup lang="ts">
import { onMounted, ref } from "vue";
import { ElMessage } from "element-plus";
import homePage from "./pages/home/index.vue";
import projectPage from "./pages/project/index.vue";
import canvasPage from "./pages/canvas/index.vue";
import {
  createProject,
  getProject,
  type Project,
  type ProjectCanvas,
} from "./pages/workspace/workspaceApi";

const page = ref<"home" | "project" | "canvas">("home");
const project = ref<Pick<Project, "id" | "name"> | null>(null);
const canvas = ref<ProjectCanvas | null>(null);
const initialPrompt = ref("");

function syncUrl(projectId?: string, canvasId?: string) {
  const url = new URL(window.location.href);
  if (projectId) url.searchParams.set("project", projectId);
  else url.searchParams.delete("project");
  if (canvasId) url.searchParams.set("canvas", canvasId);
  else url.searchParams.delete("canvas");
  window.history.replaceState(null, "", url);
}

async function createFromPrompt(payload: { name: string; prompt: string }) {
  try {
    const detail = await createProject(payload.name);
    project.value = { id: detail.id, name: detail.name };
    if (payload.prompt.trim() && detail.firstCanvas) {
      initialPrompt.value = payload.prompt;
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
  page.value = "project";
  syncUrl(target.id);
}

function openCanvas(target: ProjectCanvas) {
  if (!project.value) return;
  canvas.value = target;
  initialPrompt.value = "";
  page.value = "canvas";
  syncUrl(project.value.id, target.id);
}

function backToProject() {
  if (!project.value) return goHome();
  page.value = "project";
  canvas.value = null;
  initialPrompt.value = "";
  syncUrl(project.value.id);
}

function goHome() {
  page.value = "home";
  project.value = null;
  canvas.value = null;
  initialPrompt.value = "";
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
