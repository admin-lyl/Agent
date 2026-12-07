<template>
  <div class="projectPage">
    <header class="projectTopbar">
      <button class="backButton" type="button" @click="emit('back')">
        <IconArrowLeft :size="16" />
        <span>创作台</span>
      </button>
      <span class="brandMark">H3</span>
      <div class="projectTitle">
        <strong :title="project?.name">{{ project?.name || "项目" }}</strong>
        <button class="renameButton" type="button" title="重命名项目" aria-label="重命名项目" @click="rename">✎</button>
      </div>
      <span class="projectPath" :title="project?.directory">{{ project?.directory }}</span>
    </header>

    <main class="projectMain">
      <div class="sectionHeading">
        <div>
          <span class="sectionKicker">PROJECT</span>
          <h1>画布</h1>
          <p>{{ canvases.length }} 个画布 · 项目文件夹保存全部 JSON 画布文件</p>
        </div>
        <el-button type="primary" :icon="IconPlus" :loading="creating" @click="createCanvas">新建画布</el-button>
      </div>

      <div v-if="loading" class="loadingState">正在读取项目…</div>
      <el-alert
        v-else-if="errorMessage"
        class="errorAlert"
        :title="errorMessage"
        type="error"
        :closable="false"
        show-icon />
      <el-alert
        v-else-if="project && !project.exists"
        class="errorAlert"
        title="项目文件夹不存在或已被移动，请回到创作台重新选择工作目录。"
        type="warning"
        :closable="false"
        show-icon />

      <div v-if="!loading && canvases.length" class="canvasGrid">
        <article v-for="(canvas, index) in canvases" :key="canvas.id" class="canvasCard">
          <button class="canvasEntry" type="button" @click="emit('open', canvas)">
            <span class="canvasCover" :class="`tone${index % 4}`">
              <span class="coverGrid" />
              <span class="coverBadge">{{ String(index + 1).padStart(2, "0") }}</span>
              <span class="coverMark">H3<span>CANVAS</span></span>
            </span>
            <span class="canvasInfo">
              <strong>{{ canvas.name }}</strong>
              <span>最近编辑 {{ formatTime(canvas.updatedAt) }}</span>
            </span>
          </button>
          <button class="deleteCanvas" type="button" title="删除画布" aria-label="删除画布" @click.stop="removeCanvas(canvas)">✕</button>
        </article>
        <button class="newCanvasCard" type="button" :disabled="creating" @click="createCanvas">
          <span class="newCanvasIcon">＋</span>
          <strong>新建画布</strong>
          <span>在项目里开始一张空白画布</span>
        </button>
      </div>

      <div v-else-if="!loading && !errorMessage" class="emptyState">
        <span class="emptyOrbit">＋</span>
        <strong>这个项目还没有画布</strong>
        <p>新建一张画布，从节点开始搭建创作流程。</p>
        <el-button type="primary" :loading="creating" @click="createCanvas">新建画布</el-button>
      </div>
    </main>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { ElMessage, ElMessageBox } from "element-plus";
import { IconArrowLeft, IconPlus } from "@tabler/icons-vue";
import {
  createProjectCanvas,
  deleteCanvas,
  formatTime,
  getProject,
  renameProject,
  type ProjectCanvas,
  type ProjectDetail,
} from "../workspace/workspaceApi";

const props = defineProps<{ projectId: string }>();
const emit = defineEmits<{
  back: [];
  open: [canvas: ProjectCanvas];
  rename: [name: string];
}>();
const project = ref<ProjectDetail>();
const loading = ref(true);
const creating = ref(false);
const errorMessage = ref("");

const canvases = computed(() => project.value?.canvases ?? []);

async function load() {
  loading.value = true;
  errorMessage.value = "";
  try {
    project.value = await getProject(props.projectId);
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : "读取项目失败";
  } finally {
    loading.value = false;
  }
}

async function createCanvas() {
  if (creating.value) return;
  creating.value = true;
  try {
    const canvas = await createProjectCanvas(props.projectId);
    ElMessage.success(`已创建「${canvas.name}」`);
    emit("open", { id: canvas.id, name: canvas.name, updatedAt: Date.now() });
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : "新建画布失败");
  } finally {
    creating.value = false;
  }
}

async function removeCanvas(canvas: ProjectCanvas) {
  try {
    await ElMessageBox.confirm(`删除画布「${canvas.name}」后无法恢复，确定继续吗？`, "删除画布", {
      confirmButtonText: "删除",
      cancelButtonText: "取消",
      type: "warning",
    });
  } catch {
    return;
  }
  try {
    await deleteCanvas(canvas.id);
    if (project.value) {
      project.value = {
        ...project.value,
        canvases: project.value.canvases.filter((item) => item.id !== canvas.id),
        canvasCount: Math.max(0, project.value.canvasCount - 1),
      };
    }
    ElMessage.success("画布已删除");
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : "删除画布失败");
  }
}

async function rename() {
  if (!project.value) return;
  const result = await ElMessageBox.prompt("请输入项目名称", "重命名项目", {
    inputValue: project.value.name,
    confirmButtonText: "保存",
    cancelButtonText: "取消",
    inputValidator: (value) => !!value?.trim() || "项目名称不能为空",
  }).catch(() => null);
  if (!result) return;
  try {
    const updated = await renameProject(project.value.id, result.value.trim());
    project.value = { ...project.value, name: updated.name };
    emit("rename", updated.name);
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : "重命名失败");
  }
}

onMounted(load);
</script>

<style scoped>
.projectPage {
  display: flex;
  width: 100%;
  height: 100dvh;
  flex-direction: column;
  overflow: hidden;
  background: radial-gradient(ellipse at 70% 0%, #222a2233 0, transparent 46%), #181b19;
  color: #e8ebe8;
}

.projectTopbar {
  display: flex;
  height: 58px;
  flex: 0 0 58px;
  align-items: center;
  gap: 12px;
  padding: 0 22px;
  border-bottom: 1px solid #2b302c;
  background: #181b19cc;
  backdrop-filter: blur(10px);
}

.backButton {
  display: flex;
  align-items: center;
  gap: 6px;
  height: 30px;
  padding: 0 10px;
  border: 1px solid transparent;
  border-radius: 7px;
  background: transparent;
  color: #aab3ac;
  font-size: 12px;
  cursor: pointer;
}

.backButton:hover {
  border-color: #3a433b;
  color: #fff;
}

.brandMark {
  display: grid;
  width: 26px;
  height: 26px;
  place-items: center;
  border-radius: 6px;
  background: #b8ff45;
  color: #182015;
  font-size: 12px;
  font-weight: 800;
}

.projectTitle {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 6px;
}

.projectTitle strong {
  overflow: hidden;
  max-width: 340px;
  font-size: 14px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.renameButton {
  display: grid;
  width: 22px;
  height: 22px;
  place-items: center;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: #78827b;
  font-size: 11px;
  cursor: pointer;
}

.renameButton:hover {
  background: #262c27;
  color: #b8ff45;
}

.projectPath {
  overflow: hidden;
  max-width: 40vw;
  margin-left: 4px;
  color: #6f7972;
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.topActions {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-left: auto;
}

.projectMain {
  width: 100%;
  max-width: 1180px;
  margin: 0 auto;
  padding: 48px 34px 40px;
  overflow-y: auto;
}

.sectionHeading {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 24px;
}

.sectionKicker {
  color: #758078;
  font-size: 10px;
  letter-spacing: 2px;
}

.sectionHeading h1 {
  margin: 6px 0 0;
  font-size: 28px;
  font-weight: 600;
  letter-spacing: -0.8px;
}

.sectionHeading p {
  margin: 8px 0 0;
  color: #7f8982;
  font-size: 12px;
}

.loadingState {
  padding: 48px 0;
  color: #7f8982;
  font-size: 13px;
}

.errorAlert {
  margin-bottom: 18px;
}

.canvasGrid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 18px;
}

.canvasCard {
  position: relative;
  overflow: hidden;
  border: 1px solid #2e342f;
  border-radius: 14px;
  background: #1b201c;
  transition: border-color 0.18s, transform 0.18s;
}

.canvasCard:hover {
  border-color: #4a554b;
  transform: translateY(-2px);
}

.canvasEntry {
  display: flex;
  width: 100%;
  flex-direction: column;
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  text-align: left;
  cursor: pointer;
}

.canvasCover {
  position: relative;
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  height: 140px;
  padding: 14px;
  overflow: hidden;
}

.tone0 { background: radial-gradient(circle at 20% 20%, #2f3a2a, #1a211a); }
.tone1 { background: radial-gradient(circle at 80% 10%, #2a333b, #181d21); }
.tone2 { background: radial-gradient(circle at 30% 80%, #3a302a, #211b19); }
.tone3 { background: radial-gradient(circle at 70% 70%, #332c3a, #1c1922); }

.coverGrid {
  position: absolute;
  inset: 0;
  background-image: linear-gradient(#ffffff08 1px, transparent 1px), linear-gradient(90deg, #ffffff08 1px, transparent 1px);
  background-size: 22px 22px;
}

.coverBadge {
  position: relative;
  color: #ffffff66;
  font-size: 10px;
  letter-spacing: 1px;
}

.coverMark {
  position: relative;
  display: flex;
  flex-direction: column;
  color: #f2f6ef;
  font-size: 26px;
  font-weight: 700;
  letter-spacing: -1px;
  line-height: 0.9;
}

.coverMark span {
  color: #b8ff45;
  font-size: 8px;
  letter-spacing: 3px;
}

.canvasInfo {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 13px 15px 15px;
  border-top: 1px solid #262c27;
}

.canvasInfo strong {
  overflow: hidden;
  color: #e9eee8;
  font-size: 13px;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.canvasInfo span {
  color: #78827b;
  font-size: 10px;
}

.deleteCanvas {
  position: absolute;
  top: 10px;
  right: 10px;
  display: grid;
  width: 24px;
  height: 24px;
  place-items: center;
  border: 1px solid #ffffff1f;
  border-radius: 50%;
  background: #12161380;
  color: #cfd6d0;
  font-size: 10px;
  opacity: 0;
  cursor: pointer;
  transition: opacity 0.15s, color 0.15s;
}

.canvasCard:hover .deleteCanvas {
  opacity: 1;
}

.deleteCanvas:hover {
  border-color: #ff8d7a80;
  color: #ff8d7a;
}

.newCanvasCard {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-height: 200px;
  border: 1px dashed #39403a;
  border-radius: 14px;
  background: #1a1e1b;
  color: #9aa59c;
  cursor: pointer;
}

.newCanvasCard:hover {
  border-color: #b8ff45;
  color: #dff4d1;
}

.newCanvasIcon {
  display: grid;
  width: 36px;
  height: 36px;
  place-items: center;
  border: 1px solid #414941;
  border-radius: 10px;
  color: #b8ff45;
  font-size: 16px;
}

.newCanvasCard strong {
  font-size: 13px;
  font-weight: 500;
}

.newCanvasCard span {
  color: #707a73;
  font-size: 11px;
}

.emptyState {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  padding: 70px 0;
  text-align: center;
}

.emptyOrbit {
  display: grid;
  width: 48px;
  height: 48px;
  place-items: center;
  border: 1px dashed #414941;
  border-radius: 50%;
  color: #b8ff45;
}

.emptyState strong {
  font-size: 16px;
}

.emptyState p {
  margin: 0 0 8px;
  color: #7f8982;
  font-size: 12px;
}

@media (max-width: 1000px) {
  .projectMain { padding: 40px 5% 28px; }
  .canvasGrid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}

@media (max-width: 680px) {
  .projectTopbar { padding: 0 14px; }
  .projectPath { display: none; }
  .canvasGrid { grid-template-columns: 1fr; }
}
</style>
