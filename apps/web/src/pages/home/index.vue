<template>
  <div class="homeLayout">
    <aside class="homeSidebar">
      <div>
        <div class="brandLockup">
          <img class="brandIcon" src="/brand.png" alt="XiaoF Video" />
          <span class="brandText"><strong>XiaoF</strong><small>By Lenovo AI Edge</small></span>
        </div>
        <nav class="mainNav" aria-label="主导航">
          <button class="navItem" :class="{ active: section === 'studio' }" @click="section = 'studio'">
            <span class="navGlyph">✦</span>创作台
          </button>
          <button class="navItem" :class="{ active: section === 'projects' }" @click="section = 'projects'">
            <span class="navGlyph">▦</span>项目<span class="navCount">{{ projects.length }}</span>
          </button>
          <button class="navItem" :class="{ active: section === 'assets' }" @click="section = 'assets'">
            <span class="navGlyph">▤</span>素材库<span class="navCount">{{ assetCount }}</span>
          </button>
        </nav>
      </div>
      <div class="sidebarBottom">
        <div class="workspaceStatus">
          <span class="connectionDot" />
          <span class="workspaceName" :title="saveDirectory || workspace?.root">{{ saveDirectory ? saveDirectory.split(/[\\/]/).filter(Boolean).at(-1) || saveDirectory : "保存位置" }}</span>
          <span class="versionLabel">H3</span>
        </div>
        <div ref="moreMenuRef" class="moreMenuContainer">
          <div v-if="moreOpen" class="moreMenu" role="menu">
            <button type="button" role="menuitem" @click="openSettings('text')"><IconSettings :size="15" />设置</button>
          </div>
          <button class="moreButton" type="button" :aria-expanded="moreOpen" @click.stop="moreOpen = !moreOpen">
            <IconDots :size="16" />更多
          </button>
        </div>
      </div>
    </aside>

    <main class="homeMain">
      <header class="homeTopbar">
        <span class="workspaceHeader">{{ sectionLabel }}</span>
        <div class="topbarActions">
          <span class="localBadge"><i /> 本地运行</span>
        </div>
      </header>

      <div v-if="section === 'studio'" class="studioPage">
        <section class="heroSection">
          <div class="eyebrow"><span /> AI VIDEO CREATION</div>
          <h1>把一个念头，<br /><strong>变成一场好戏。</strong></h1>
          <p class="heroCopy">从一句描述开始，在项目画布上搭建属于你的创作流程。</p>
          <form class="promptComposer" @submit.prevent="startCreating" @click="focusComposer">
            <textarea
              ref="promptEl"
              v-model="prompt"
              placeholder="描述你想创作的视频画面…"
              aria-label="视频创作描述"
              @keydown.enter.exact.prevent="startCreating" />
            <div class="promptFooter">
              <el-popover ref="savePopoverRef" :teleported="false" placement="bottom-start" :width="320" trigger="click" popper-class="saveLocationPopover">
                <template #reference>
                  <button class="workspaceChip" type="button" :title="saveDirectory || '选择保存位置'">
                    <IconFolder :size="15" aria-hidden="true" />
                    <span>{{ saveDirectory ? saveDirectory.split(/[\\/]/).filter(Boolean).at(-1) || saveDirectory : "保存位置" }}</span>
                    <IconChevronDown :size="13" aria-hidden="true" />
                  </button>
                </template>
                <div class="saveLocationPanel">
                  <strong>保存位置</strong>
                  <p :title="saveDirectory">{{ saveDirectory || "尚未选择" }}</p>
                  <button v-for="directory in recentSaveDirectories" :key="directory" type="button" :class="{ active: directory === saveDirectory }" :title="directory" @click="selectSaveDirectory(directory)">
                    <IconFolder :size="14" /><span>{{ directory }}</span>
                  </button>
                  <div class="saveLocationActions">
                    <button type="button" @click="chooseOtherSaveDirectory">选择其他文件夹…</button>
                  </div>
                </div>
              </el-popover>
              <div class="promptActions">
                <el-popover
                  ref="modelPopoverRef"
                  :teleported="false"
                  placement="top-start"
                  :width="304"
                  :offset="10"
                  trigger="click"
                  popper-class="modelPopover">
                  <template #reference>
                    <button type="button" class="modelPill" :title="scriptModelTitle">
                      <span class="modelDot" :class="{ remote: scriptModelIsRemote }" />
                      <span class="modelPillText">脚本 · {{ scriptModelLabel }}</span>
                      <IconChevronDown :size="12" aria-hidden="true" />
                    </button>
                  </template>
                  <div class="modelPanel">
                    <div class="modelPanelHead">
                      <strong>脚本模型</strong>
                      <p>只决定分镜规划与镜头脚本，不影响画布里的图片 / 视频模型。</p>
                    </div>
                    <div class="modelList" role="radiogroup" aria-label="脚本模型">
                      <button
                        v-for="item in scriptChoices"
                        :key="item.value"
                        type="button"
                        role="radio"
                        :aria-checked="textChoice === item.value"
                        class="modelOption"
                        :class="{ active: textChoice === item.value }"
                        :title="item.full"
                        @click="pickScriptModel(item.value)">
                        <span class="optionText">
                          <span class="optionName">{{ item.label }}</span>
                          <span class="optionTag">{{ item.tag }}</span>
                        </span>
                        <span v-if="textChoice === item.value" class="optionCheck" aria-hidden="true">✓</span>
                      </button>
                    </div>
                    <div v-if="!scriptChoices.length" class="modelEmpty">还没有可用的文本模型，先去「设置」里添加。</div>
                    <p class="modelPanelFoot">只对这次创建生效，不会改动设置里的默认模型。</p>
                  </div>
                </el-popover>
                <button class="createButton promptSubmit" type="submit" :disabled="creating">
                  <span>{{ creating ? "正在创建…" : "开始创作" }}</span><span class="keyHint" aria-hidden="true">↵</span>
                </button>
              </div>
            </div>
            <p class="promptMeta">
              <span>Enter 开始 · Shift + Enter 换行</span>
              <span>描述会成为项目名，并放进画布的第一个文本节点</span>
            </p>
          </form>
          <p v-if="errorMessage" class="errorMessage" role="alert">{{ errorMessage }}</p>
        </section>

        <section v-if="activeProductions.length" class="projectSection productionSection">
          <div class="sectionHeading">
            <div><span class="sectionKicker">ACTIVE WORK</span><h2>正在制作</h2></div>
            <span class="backgroundHint"><i /> 离开页面后仍会继续</span>
          </div>
          <div class="activeProductionList">
            <article v-for="(project, index) in activeProductions" :key="project.id" class="activeProductionCard">
              <span class="projectCover" :class="`coverTone${index % 4}`">
                <span class="coverGrid" /><span class="coverBadge">{{ String(index + 1).padStart(2, "0") }}</span><span class="coverMark">H3<span>VIDEO</span></span>
              </span>
              <div class="activeProductionBody">
                <div><strong>{{ project.name }}</strong><span>{{ productionStatusLabel(project.production!.status) }}</span></div>
                <p>{{ project.production!.stage }}<template v-if="project.production!.status === 'checking'"> · 最近核验 {{ formatTime(project.production!.updatedAt) }}</template></p>
                <span class="activeProgress"><i :style="{ width: `${project.production!.progress}%` }" /></span>
                <small>{{ project.production!.completedShots }}/{{ project.production!.totalShots }} 个镜头 · {{ project.production!.progress }}%</small>
              </div>
              <div class="activeProductionActions">
                <button v-if="canStop(project)" class="stopProductionButton" type="button" :disabled="!!productionBusy[project.id] || (project.production!.status === 'stopping' && !project.production!.error)" @click="stopProduction(project)">
                  {{ project.production!.status === 'stopping' ? (project.production!.error ? '重试停止' : '正在停止…') : '停止制作' }}
                </button>
                <button v-if="project.production!.status === 'paused'" class="resumeProductionButton" type="button" :disabled="!!productionBusy[project.id]" @click="resumeProduction(project)">{{ productionBusy[project.id] ? '正在继续…' : '继续制作' }}</button>
                <button type="button" @click="emit('open-production', project, project.production!.canvasId)">{{ productionAction(project) }}</button>
              </div>
            </article>
          </div>
        </section>

        <section class="projectSection">
          <div class="sectionHeading">
            <div><span class="sectionKicker">RECENT</span><h2>最近项目</h2></div>
            <button class="textButton" @click="section = 'projects'">查看全部 <span>→</span></button>
          </div>
          <div v-if="loading" class="projectLoading">正在读取项目…</div>
          <div v-else-if="projects.length" class="projectGrid">
            <article v-for="(project, index) in projects.slice(0, 5)" :key="project.id" class="projectCard">
      <button class="projectEntry" type="button" :title="project.directory" @click="openProject(project)">
                <span class="projectCover" :class="`coverTone${index % 4}`">
                  <span class="coverGrid" />
                  <span class="coverBadge">{{ String(index + 1).padStart(2, "0") }}</span>
                  <span class="coverMark">H3<span>VIDEO</span></span>
                  <span v-if="!project.exists" class="missingBadge">目录缺失</span>
                </span>
                <span class="projectInfo" :class="{ hasProduction: project.production }">
                  <strong>{{ project.name }}</strong>
                  <span>{{ project.canvasCount }} 个画布 · 最近打开 {{ formatTime(project.lastOpenedAt || project.updatedAt) }}</span>
                  <span class="projectDirectory" :title="project.directory">{{ project.directory }}</span>
                  <span v-if="project.production" class="productionMeta">{{ productionStatusLabel(project.production.status) }} · {{ project.production.completedShots }}/{{ project.production.totalShots }} 个镜头</span>
                  <span v-if="project.production" class="productionBar"><i :style="{ width: `${project.production.progress}%` }" /></span>
                </span>
              </button>
              <button v-if="project.production" class="productionAction" type="button" @click.stop="emit('open-production', project, project.production.canvasId)">{{ productionAction(project) }}</button>
              <div class="cardActions">
                <button type="button" title="重命名项目" aria-label="重命名项目" @click.stop="rename(project)">✎</button>
                <button type="button" class="danger" title="从列表移除" aria-label="从列表移除项目" @click.stop="remove(project)">✕</button>
              </div>
            </article>
            <button class="newProjectCard" @click="openCreateDialog">
              <span class="newProjectIcon">＋</span><strong>新建项目</strong><span>新建，或打开已有项目文件夹</span>
            </button>
          </div>
          <button v-else class="firstProjectCard" @click="openCreateDialog">
            <span class="newProjectIcon">＋</span><strong>创建第一个项目</strong>
            <span>新建项目，或打开已有项目文件夹</span>
            <b>新建项目　↗</b>
          </button>
        </section>
      </div>

      <section v-else-if="section === 'projects'" class="projectsPage">
        <div class="sectionHeading">
          <div>
            <span class="sectionKicker">PROJECTS</span>
            <h1>项目</h1>
            <p class="workspacePath">最近打开的项目，可位于不同文件夹。</p>
          </div>
          <div class="sectionActions">
            <button class="textButton" type="button" @click="openExistingProject">打开已有项目</button>
            <button class="textButton" type="button" @click="openPicker('batch')">批量导入</button>
            <button class="createButton" @click="openCreateDialog"><span>新建项目</span><b>＋</b></button>
          </div>
        </div>
        <div v-if="projects.length" class="projectGrid">
          <article v-for="(project, index) in projects" :key="project.id" class="projectCard">
            <button class="projectEntry" type="button" :title="project.directory" @click="openProject(project)">
              <span class="projectCover" :class="`coverTone${index % 4}`">
                <span class="coverGrid" />
                <span class="coverBadge">{{ String(index + 1).padStart(2, "0") }}</span>
                <span class="coverMark">H3<span>VIDEO</span></span>
                <span v-if="!project.exists" class="missingBadge">目录缺失</span>
              </span>
              <span class="projectInfo" :class="{ hasProduction: project.production }">
                <strong>{{ project.name }}</strong>
                <span>{{ project.canvasCount }} 个画布 · 最近打开 {{ formatTime(project.lastOpenedAt || project.updatedAt) }}</span>
                <span class="projectDirectory" :title="project.directory">{{ project.directory }}</span>
                <span v-if="project.production" class="productionMeta">{{ productionStatusLabel(project.production.status) }} · {{ project.production.completedShots }}/{{ project.production.totalShots }} 个镜头</span>
                <span v-if="project.production" class="productionBar"><i :style="{ width: `${project.production.progress}%` }" /></span>
              </span>
            </button>
            <button v-if="project.production" class="productionAction" type="button" @click.stop="emit('open-production', project, project.production.canvasId)">{{ productionAction(project) }}</button>
            <div class="cardActions">
              <button type="button" title="重命名项目" aria-label="重命名项目" @click.stop="rename(project)">✎</button>
              <button type="button" class="danger" title="从列表移除" aria-label="从列表移除项目" @click.stop="remove(project)">✕</button>
            </div>
          </article>
          <button class="newProjectCard" @click="openCreateDialog">
            <span class="newProjectIcon">＋</span><strong>新建项目</strong><span>新建，或打开已有项目文件夹</span>
          </button>
        </div>
        <div v-else class="emptyProjects">
          <span class="emptyOrbit">＋</span><strong>这里还没有项目</strong>
          <p>新项目会保存在当前保存位置。</p>
          <button class="createButton" @click="openCreateDialog"><span>新建项目</span><b>↗</b></button>
        </div>
      </section>

      <assetsPage v-else-if="section === 'assets'" @changed="assetCount = $event" />

      <footer v-if="section !== 'assets'" class="homeFooter"><span>XIAOF STUDIO</span><span>创作由你掌控 · 流程在画布中展开</span></footer>
    </main>

    <workspacePicker
      ref="pickerRef"
      v-model="pickerVisible"
      :initial-path="saveDirectory || workspace?.root"
      :title="pickerTitle"
      @select="onPickerSelect" />
    <newProjectDialog
      v-model="createVisible"
      :save-directory="saveDirectory || workspace?.root || ''"
      :initial-name="createNameHint"
      @change-location="chooseOtherSaveDirectory"
      @created="onProjectCreated" />
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { ElMessage, ElMessageBox } from "element-plus";
import { IconChevronDown, IconDevices, IconDots, IconFolder, IconSettings } from "@tabler/icons-vue";
import workspacePicker from "../workspace/workspacePicker.vue";
import newProjectDialog from "../workspace/newProjectDialog.vue";
import assetsPage from "../assets/index.vue";
import { listAssets } from "../../lib/assetApi";
import { getModelDefaults, listModels, type ModelRecord } from "../workspace/workspaceApi";
import {
  deleteProject,
  formatTime,
  getWorkspace,
  listProjects,
  importProjectsFromDirectory,
  openProjectDirectory,
  renameProject,
  setWorkspace,
  updateProduction,
  type Project,
  type ProjectCanvas,
  type ProjectDetail,
  type WorkspaceInfo,
  type ProductionSummary,
} from "../workspace/workspaceApi";

const emit = defineEmits<{
  create: [payload: { name: string; prompt: string; textMode: "model" | "rules"; textModelId: string; saveDirectory: string }];
  open: [project: Pick<Project, "id" | "name">];
  "open-production": [project: Pick<Project, "id" | "name">, canvasId: string];
  "open-settings": [category: "text" | "image" | "media"];
}>();

const section = ref<"studio" | "projects" | "assets">("studio");
const projects = ref<Project[]>([]);
const assetCount = ref(0);
const workspace = ref<WorkspaceInfo>();
const saveDirectory = ref("");
const prompt = ref("");
const textChoice = ref("");
const textModels = ref<ModelRecord[]>([]);
const promptEl = ref<HTMLTextAreaElement>();
const modelPopoverRef = ref<{ hide: () => void }>();
const savePopoverRef = ref<{ hide: () => void }>();
const recentSaveDirectories = ref<string[]>([]);
function modelLabel(model: ModelRecord) { return (model.location === "local" ? "本地" : "云端") + " · " + model.providerName + " · " + model.displayName; }
const scriptChoices = computed(() => [
  { value: "rules", label: "本地规则", tag: "不调用模型", full: "本地规则（不调用模型）" },
  ...textModels.value.map((model) => ({
    value: model.id,
    label: model.displayName,
    tag: model.location === "local" ? "本地" : "云端",
    full: modelLabel(model),
  })),
]);
const selectedScriptModel = computed(() => textModels.value.find((model) => model.id === textChoice.value));
const scriptModelLabel = computed(() => scriptChoices.value.find((item) => item.value === textChoice.value)?.label ?? "正在读取模型…");
const scriptModelTitle = computed(() => selectedScriptModel.value ? modelLabel(selectedScriptModel.value) : "脚本模型：决定分镜规划与镜头脚本");
const scriptModelIsRemote = computed(() => !!selectedScriptModel.value && selectedScriptModel.value.location !== "local");
function pickScriptModel(value: string) {
  textChoice.value = value;
  modelPopoverRef.value?.hide();
}
function focusComposer(event: MouseEvent) {
  const target = event.target as HTMLElement | null;
  if (target?.closest("button, textarea, a, .el-popper")) return;
  promptEl.value?.focus();
}
async function loadTextModels() {
  try {
    const [models, defaults] = await Promise.all([listModels("text", true), getModelDefaults()]);
    textModels.value = models;
    if (!textChoice.value) textChoice.value = defaults.textMode === "rules" ? "rules" : defaults.text;
  } catch { if (!textChoice.value) textChoice.value = "rules"; }
}
onMounted(() => { void loadTextModels(); window.addEventListener("model-settings-changed", loadTextModels); });
onBeforeUnmount(() => window.removeEventListener("model-settings-changed", loadTextModels));
const loading = ref(true);
const creating = ref(false);
const errorMessage = ref("");
const pickerVisible = ref(false);
const pickerMode = ref<"workspace" | "project" | "batch">("workspace");
const createVisible = ref(false);
const createNameHint = ref("");
const pickerRef = ref<InstanceType<typeof workspacePicker>>();
const moreMenuRef = ref<HTMLElement>();
const moreOpen = ref(false);
const pickerTitle = computed(() => pickerMode.value === "project" ? "打开已有项目" : pickerMode.value === "batch" ? "扫描并导入项目" : "选择保存位置");
const sectionLabel = computed(() => ({ studio: "创作台", projects: "项目", assets: "素材库" })[section.value]);
const activeProductions = computed(() => projects.value.filter((project) => project.production && ["queued", "generating", "checking", "merging", "stopping"].includes(project.production.status)));
const refreshTimer = ref<ReturnType<typeof setInterval>>();
const productionBusy = ref<Record<string, boolean>>({});
let loadVersion = 0;

function openProject(project: Project) {
  emit("open", project);
}

function openSettings(category: "text" | "image" | "media") {
  moreOpen.value = false;
  emit("open-settings", category);
}

function closeMoreMenuOnOutside(event: PointerEvent) {
  if (!moreMenuRef.value?.contains(event.target as Node)) moreOpen.value = false;
}

function productionStatusLabel(status: ProductionSummary["status"]) {
  return status === "checking" ? "状态待确认" : status === "stopping" ? "正在停止" : status === "merging" ? "正在合并成片" : status === "done" ? "制作完成" : status === "failed" ? "制作失败" : status === "paused" ? "制作已暂停" : status === "queued" ? "等待制作" : "后台制作中";
}

function canStop(project: Project) {
  return !!project.production && (["queued", "generating", "checking", "merging", "stopping"].includes(project.production.status) || (project.production.status === "failed" && project.production.currentShot !== undefined));
}

async function stopProduction(project: Project) {
  if (productionBusy.value[project.id]) return;
  if (project.production?.status !== "stopping") {
    try {
      await ElMessageBox.confirm(`停止项目「${project.name}」的当前生成和后续镜头，并取消对应的 ComfyUI 任务。已完成镜头会保留，之后可继续制作。`, "停止制作", { confirmButtonText: "停止制作", cancelButtonText: "继续等待", type: "warning" });
    } catch { return; }
  }
  await changeProduction(project, "stop");
}

async function resumeProduction(project: Project) {
  await changeProduction(project, "resume");
}

async function changeProduction(project: Project, action: "stop" | "resume") {
  if (productionBusy.value[project.id]) return;
  productionBusy.value[project.id] = true;
  ++loadVersion;
  try {
    const state = await updateProduction(project.id, { action });
    const current = projects.value.find((item) => item.id === project.id);
    if (current?.production) {
      current.production = { ...current.production, status: state.status, stage: state.stage, progress: state.progress, error: state.error, updatedAt: state.updatedAt, completedShots: state.shots.filter((shot) => shot.status === "done").length, totalShots: state.shots.length };
    }
    if (action === "stop") ElMessage.info(state.status === "paused" ? "制作已停止" : "正在停止，确认任务退出后可继续制作");
    else ElMessage.success("已继续制作");
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : "更新制作任务失败");
  } finally {
    productionBusy.value[project.id] = false;
    await load(true);
  }
}

function productionAction(project: Project) {
  return project.production?.status === "done" ? "播放成片 / 查看画布 →" : "查看制作过程 →";
}

async function load(background = false) {
  const version = ++loadVersion;
  if (!background) loading.value = true;
  try {
    const [workspaceInfo, projectList] = await Promise.all([getWorkspace(), listProjects()]);
    if (version !== loadVersion) return;
    workspace.value = workspaceInfo;
    if (!saveDirectory.value) saveDirectory.value = workspaceInfo.root;
    if (!recentSaveDirectories.value.length) {
      try { recentSaveDirectories.value = JSON.parse(localStorage.getItem("h3-recent-save-directories-v1") || "[]"); } catch { recentSaveDirectories.value = []; }
      rememberSaveDirectory(workspaceInfo.root);
    }
    projects.value = projectList.map((project) => productionBusy.value[project.id] ? projects.value.find((item) => item.id === project.id) ?? project : project);
    errorMessage.value = "";
  } catch (error) {
    if (version === loadVersion) errorMessage.value = error instanceof Error ? error.message : "读取项目列表失败";
  } finally {
    if (!background) loading.value = false;
  }
  if (!background) void loadAssetCount();
}

async function loadAssetCount() {
  try {
    const data = await listAssets();
    assetCount.value = countFiles(data.entries);
  } catch {
    /* 素材库读取失败不影响创作台 */
  }
}

function countFiles(items: { type: string; children?: unknown[] }[]): number {
  return items.reduce(
    (total, item) =>
      total + (item.type === "file" ? 1 : countFiles((item.children ?? []) as { type: string; children?: unknown[] }[])),
    0,
  );
}

function openPicker(mode: "workspace" | "project" | "batch" = "workspace") {
  pickerMode.value = mode;
  (pickerRef.value as unknown as { open?: () => void } | undefined)?.open?.();
}

function openExistingProject() {
  createVisible.value = false;
  openPicker("project");
}

async function onPickerSelect(path: string) {
  if (pickerMode.value === "batch") {
    try {
      const preview = await importProjectsFromDirectory(path);
      if (!preview.candidates?.length) { ElMessage.info("没有发现新的项目"); return; }
      const names = preview.candidates.slice(0, 5).map((item) => `• ${item.name}\n  ${item.directory}`).join("\n");
      const extra = preview.candidates.length > 5 ? `\n等 ${preview.candidates.length} 个项目` : "";
      const confirmed = await ElMessageBox.confirm(`将在此目录下导入以下项目：\n${names}${extra}\n\n只加入项目列表，不移动或删除文件。`, "确认批量导入", { confirmButtonText: "导入项目", cancelButtonText: "取消", type: "info" }).then(() => true, () => false);
      if (!confirmed) return;
      const result = await importProjectsFromDirectory(path, true, preview.candidates);
      ElMessage.success(result.importedProjects ? `已导入 ${result.importedProjects} 个项目${result.skippedProjects ? `，${result.skippedProjects} 个项目已变化并跳过` : ""}` : "没有发现新的项目");
      await load();
    } catch (error) { ElMessage.error(error instanceof Error ? error.message : "批量导入失败"); }
    return;
  }
  if (pickerMode.value === "project") {
    try {
      let project: ProjectDetail;
      try { project = await openProjectDirectory(path); }
      catch (error) {
        const status = (error as Error & { status?: number }).status;
        if (status !== 409) throw error;
        const confirm = await ElMessageBox.confirm(`“${path}”不是 H3 项目。确认后会在此文件夹中写入项目配置和画布文件。`, "初始化此文件夹？", { confirmButtonText: "初始化并打开", cancelButtonText: "取消", type: "warning" }).then(() => true, () => false);
        if (!confirm) return;
        project = await openProjectDirectory(path, true);
      }
      ElMessage.success(`已打开项目「${project.name}」`);
      emit("open", project);
    } catch (error) {
      ElMessage.error(error instanceof Error ? error.message : "打开项目失败");
    }
    return;
  }
  await selectSaveDirectory(path);
}

function rememberSaveDirectory(directory: string) {
  if (!directory) return;
  recentSaveDirectories.value = [directory, ...recentSaveDirectories.value.filter((item) => item !== directory)].slice(0, 5);
  localStorage.setItem("h3-recent-save-directories-v1", JSON.stringify(recentSaveDirectories.value));
}

async function selectSaveDirectory(directory: string) {
  try {
    const result = await setWorkspace(directory);
    workspace.value = { ...result, exists: true };
    saveDirectory.value = result.root;
    rememberSaveDirectory(result.root);
    savePopoverRef.value?.hide();
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : "更新保存位置失败");
  }
}

function chooseOtherSaveDirectory() {
  savePopoverRef.value?.hide();
  openPicker("workspace");
}

function openCreateDialog() {
  createNameHint.value = "";
  createVisible.value = true;
}

async function startCreating() {
  if (creating.value) return;
  const description = prompt.value.trim();
  if (!description) {
    createNameHint.value = "";
    createVisible.value = true;
    return;
  }
  creating.value = true;
  try {
    if (!textChoice.value) { ElMessage.warning("请先选择文本模型或本地规则"); return; }
    emit("create", { name: description.slice(0, 40), prompt: description, textMode: textChoice.value === "rules" ? "rules" : "model", textModelId: textChoice.value === "rules" ? "" : textChoice.value, saveDirectory: saveDirectory.value || workspace.value?.root || "" });
    prompt.value = "";
  } finally {
    creating.value = false;
  }
}

function onProjectCreated(project: ProjectDetail & { firstCanvas: ProjectCanvas }) {
  emit("open", project);
}

async function rename(project: Project) {
  const result = await ElMessageBox.prompt("请输入项目名称", "重命名项目", {
    inputValue: project.name,
    confirmButtonText: "保存",
    cancelButtonText: "取消",
    inputValidator: (value) => !!value?.trim() || "项目名称不能为空",
  }).catch(() => null);
  if (!result) return;
  try {
    const updated = await renameProject(project.id, result.value.trim());
    projects.value = projects.value.map((item) => (item.id === updated.id ? { ...item, name: updated.name } : item));
    ElMessage.success("项目已重命名");
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : "重命名失败");
  }
}

async function remove(project: Project) {
  try {
    await ElMessageBox.confirm(
      `将只从项目列表移除「${project.name}」。文件夹和其中的文件都会保留：\n${project.directory}`,
      "从列表移除项目",
      { confirmButtonText: "移除", cancelButtonText: "取消", type: "warning" },
    );
  } catch {
    return;
  }
  try {
    await deleteProject(project.id);
    projects.value = projects.value.filter((item) => item.id !== project.id);
    ElMessage.success("项目已从列表移除，文件仍保留在磁盘");
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : "删除项目失败");
  }
}

onMounted(() => {
  document.addEventListener("pointerdown", closeMoreMenuOnOutside);
  void load();
  refreshTimer.value = setInterval(() => { if (section.value !== "assets") void load(true); }, 4_000);
});
onBeforeUnmount(() => {
  if (refreshTimer.value) clearInterval(refreshTimer.value);
  document.removeEventListener("pointerdown", closeMoreMenuOnOutside);
});
</script>

<style scoped>
.homeLayout {
  --accent: #b8ff45;
  display: grid;
  grid-template-columns: 248px minmax(0, 1fr);
  width: 100%;
  height: 100dvh;
  overflow: hidden;
  background: #181b19;
  color: #e8ebe8;
}

.homeSidebar {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  padding: 27px 16px 18px;
  border-right: 1px solid #2e332f;
  background: #1c201d;
}

.brandLockup { display: flex; align-items: center; gap: 13px; padding: 0 10px 35px; }
.brandIcon { display: block; width: 38px; height: 29px; object-fit: contain; flex: 0 0 auto; }
.brandText { display: flex; flex-direction: column; gap: 3px; }
.brandText strong { font-size: 15px; }
.brandText small { color: #818a83; font-size: 9px; letter-spacing: 1.4px; }
.mainNav { display: grid; gap: 7px; }
.navItem { display: flex; align-items: center; gap: 13px; height: 46px; padding: 0 13px; border: 0; border-radius: 8px; background: transparent; color: #a9b0ab; font-size: 13px; text-align: left; cursor: pointer; }
.navItem:hover { background: #282d29; color: #fff; }
.navItem.active { background: #2a2f2b; color: #fff; box-shadow: inset 3px 0 var(--accent); }
.navGlyph { width: 19px; color: #aab3ac; font-size: 17px; text-align: center; }
.navItem.active .navGlyph { color: var(--accent); }
.navCount { margin-left: auto; color: #7e8880; font-size: 11px; }
.sidebarBottom { display: grid; gap: 9px; padding: 13px 0 0; color: #89928c; font-size: 11px; }
.workspaceStatus { display: flex; min-width: 0; align-items: center; gap: 9px; padding: 0 10px 4px; }
.connectionDot { width: 7px; height: 7px; flex-shrink: 0; border-radius: 50%; background: #8dd85a; box-shadow: 0 0 10px #8dd85a55; }
.workspaceName { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.versionLabel { margin-left: auto; color: #687169; font-size: 10px; letter-spacing: 1px; }
.moreMenuContainer { position: relative; }
.moreButton { display: flex; width: 100%; height: 42px; align-items: center; gap: 10px; padding: 0 11px; border: 0; border-radius: 7px; background: #252a26; color: #d9dfd9; font-size: 12px; text-align: left; cursor: pointer; }
.moreButton:hover, .moreButton[aria-expanded="true"] { background: #2c322d; color: #fff; }
.moreButton :deep(svg) { color: #98a29a; }
.moreMenu { position: absolute; z-index: 20; right: 0; bottom: calc(100% + 8px); left: 0; display: grid; gap: 3px; padding: 7px; border: 1px solid #3a403c; border-radius: 9px; background: #202321; box-shadow: 0 12px 32px #0008; }
.moreMenu button { display: flex; align-items: center; gap: 10px; min-height: 36px; padding: 0 9px; border: 0; border-radius: 5px; background: transparent; color: #d9dfd9; font-size: 12px; text-align: left; cursor: pointer; }
.moreMenu button:hover { background: #2d332f; color: var(--accent); }
.moreMenu button :deep(svg) { color: #9aa49b; }

.homeMain { display: flex; min-width: 0; flex-direction: column; overflow: auto; background: radial-gradient(ellipse at 63% 10%, #242b2540 0, transparent 43%), #181b19; }
.homeTopbar { position: sticky; top: 0; z-index: 2; display: flex; min-height: 58px; flex: 0 0 58px; align-items: center; justify-content: space-between; gap: 12px; padding: 0 34px; border-bottom: 1px solid #2b302c; background: #181b19cc; backdrop-filter: blur(10px); color: #98a29b; font-size: 12px; }
.topbarActions { display: flex; align-items: center; gap: 10px; }
.workspaceChip { display: flex; max-width: 260px; min-width: 0; align-items: center; gap: 7px; height: 30px; padding: 0 10px; border: 1px solid #343a35; border-radius: 999px; background: #252b24; color: #b3bcb4; font-size: 11px; cursor: pointer; }
.workspaceChip:hover { border-color: #56634f; color: var(--accent); }
.workspaceChip span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.saveLocationPanel { display: grid; gap: 8px; padding: 4px; }
.saveLocationPanel strong { color: #e9efe7; font-size: 12px; }
.saveLocationPanel p { overflow: hidden; margin: 0; color: #7f8a80; font-size: 10px; text-overflow: ellipsis; white-space: nowrap; }
.saveLocationPanel > button { display: flex; min-width: 0; align-items: center; gap: 8px; padding: 7px 8px; border: 0; border-radius: 6px; background: transparent; color: #b9c3b9; font-size: 11px; text-align: left; cursor: pointer; }
.saveLocationPanel > button:hover, .saveLocationPanel > button.active { background: #b8ff4512; color: #e6f2dc; }
.saveLocationPanel > button span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.saveLocationActions { display: flex; justify-content: space-between; gap: 8px; padding-top: 8px; border-top: 1px solid #2c332c; }
.saveLocationActions button { padding: 0; border: 0; background: transparent; color: #a9d77b; font-size: 10.5px; cursor: pointer; }
.saveLocationActions button:hover { color: #dff4d1; }
.localBadge { display: flex; align-items: center; gap: 8px; color: #7f8982; font-size: 11px; }
.localBadge i { width: 7px; height: 7px; border-radius: 50%; background: #8dd85a; box-shadow: 0 0 10px #8dd85a55; }

.studioPage, .projectsPage { width: 100%; max-width: 1180px; margin: 0 auto; padding: 44px 34px 28px; }
.heroSection { width: 100%; margin-bottom: 40px; }
.eyebrow { display: flex; align-items: center; gap: 10px; color: #8f9a92; font-size: 10px; letter-spacing: 2.6px; }
.eyebrow span { width: 26px; height: 1px; background: var(--accent); }
.heroSection h1 { margin: 18px 0 14px; font-size: 54px; font-weight: 600; line-height: 1.08; letter-spacing: -2.2px; }
.heroSection h1 strong { color: var(--accent); font-weight: 600; }
.heroCopy { margin: 0 0 22px; color: #8d978f; font-size: 14px; line-height: 1.8; }
.promptComposer { padding: 16px 18px 14px; border: 1px solid #39423a; border-radius: 16px; background: linear-gradient(180deg, #232922, #1d221e); cursor: text; transition: border-color 0.18s, box-shadow 0.18s, background 0.18s; }
.promptComposer:focus-within { border-color: #b8ff4580; background: linear-gradient(180deg, #252b24, #1f241f); box-shadow: 0 0 0 3px #b8ff4514, 0 18px 40px -22px #000000aa; }
.promptComposer textarea { width: 100%; min-height: 96px; padding: 0; border: 0; outline: none; background: transparent; color: #eef2ee; font: inherit; font-size: 15px; line-height: 1.7; resize: none; }
.promptComposer textarea::placeholder { color: #8b958d; }
.promptFooter { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-top: 14px; }
.promptActions { display: flex; min-width: 0; align-items: center; gap: 12px; }
.promptMeta { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin: 10px 2px 0; color: #79837b; font-size: 10.5px; }
.createButton.promptSubmit { height: 42px; padding: 0 8px 0 18px; border-radius: 10px; gap: 10px; }
.keyHint { display: grid; width: 26px; height: 26px; place-items: center; border-radius: 7px; background: #0000001c; color: #22300f; font-size: 12px; font-weight: 500; }

.modelPill { display: inline-flex; align-items: center; gap: 8px; height: 30px; padding: 0 11px; border: 1px solid #39422f; border-radius: 999px; background: #252b24; color: #b7c1b3; font-size: 11.5px; cursor: pointer; }
.modelPill:hover { border-color: #566b45; color: #e6f2dc; }
.modelDot { width: 6px; height: 6px; flex: 0 0 auto; border-radius: 50%; background: var(--accent); box-shadow: 0 0 8px #b8ff4566; }
.modelDot.remote { background: #7fb4ff; box-shadow: 0 0 8px #7fb4ff55; }

.modelPanel { display: grid; gap: 12px; padding: 14px; }
.modelPanelHead strong { display: block; color: #e9efe7; font-size: 12px; font-weight: 600; }
.modelPanelHead p { margin: 4px 0 0; color: #7f8a80; font-size: 10.5px; line-height: 1.55; }
.modelList { display: grid; gap: 3px; max-height: 236px; overflow: auto; }
.modelOption { display: flex; align-items: center; justify-content: space-between; gap: 10px; width: 100%; padding: 8px 9px; border: 1px solid transparent; border-radius: 8px; background: transparent; color: #d9e1d7; text-align: left; cursor: pointer; }
.modelOption:hover { background: #232a23; }
.modelOption.active { border-color: #b8ff4559; background: #b8ff4512; }
.optionText { display: flex; min-width: 0; align-items: center; gap: 8px; }
.optionName { overflow: hidden; font-size: 12px; text-overflow: ellipsis; white-space: nowrap; }
.optionTag { flex: 0 0 auto; padding: 1px 6px; border-radius: 4px; background: #ffffff0f; color: #8d998e; font-size: 9.5px; }
.optionCheck { flex: 0 0 auto; color: var(--accent); font-size: 12px; }
.modelEmpty { padding: 6px 2px; color: #8b958d; font-size: 11px; }
.modelPanelFoot { margin: 0; padding-top: 9px; border-top: 1px solid #2c332c; color: #6f7972; font-size: 10px; }
@media (max-width: 680px) { .promptFooter { flex-wrap: wrap; } .promptActions { flex: 1; justify-content: flex-end; } .promptMeta { flex-direction: column; align-items: flex-start; gap: 6px; } }
.createButton { display: inline-flex; align-items: center; gap: 12px; height: 40px; padding: 0 16px; border: 0; border-radius: 8px; background: var(--accent); color: #182015; font-size: 13px; font-weight: 600; cursor: pointer; }
.createButton b { font-size: 14px; }
.createButton:disabled { opacity: 0.6; cursor: wait; }
.errorMessage { margin: 12px 2px 0; color: #ff8d7a; font-size: 12px; }

.sectionHeading { display: flex; align-items: flex-end; justify-content: space-between; gap: 16px; margin-bottom: 22px; }
.sectionKicker { color: #758078; font-size: 10px; letter-spacing: 2px; }
.sectionHeading h1, .sectionHeading h2 { margin: 6px 0 0; color: #eef2ee; font-size: 24px; font-weight: 600; letter-spacing: -0.6px; }
.sectionHeading p { margin: 8px 0 0; color: #7f8982; font-size: 12px; }
.workspacePath { overflow: hidden; max-width: 60vw; text-overflow: ellipsis; white-space: nowrap; }
.textButton { display: inline-flex; align-items: center; gap: 8px; padding: 0; border: 0; background: transparent; color: #9aa59c; font-size: 12px; cursor: pointer; }
.textButton:hover { color: var(--accent); }
.sectionActions { display: flex; align-items: center; gap: 14px; }

.projectGrid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px; }
.projectCard { position: relative; display: flex; overflow: hidden; border: 1px solid #2e342f; border-radius: 12px; background: #1d211e; transition: border-color 0.18s, transform 0.18s; }
.projectCard:hover { border-color: #4a554b; transform: translateY(-2px); }
.projectEntry { display: flex; flex: 1; min-width: 0; flex-direction: column; padding: 0; border: 0; background: transparent; color: inherit; text-align: left; cursor: pointer; }
.projectCover { position: relative; display: flex; align-items: flex-end; justify-content: space-between; width: 100%; height: 128px; padding: 12px; overflow: hidden; background: #232823; }
.coverTone0 { background: radial-gradient(circle at 20% 20%, #2f3a2a, #1d241d); }
.coverTone1 { background: radial-gradient(circle at 80% 10%, #2a333b, #1b2024); }
.coverTone2 { background: radial-gradient(circle at 30% 80%, #3a302a, #241d1b); }
.coverTone3 { background: radial-gradient(circle at 70% 70%, #332c3a, #1f1b24); }
.coverGrid { position: absolute; inset: 0; background-image: linear-gradient(#ffffff08 1px, transparent 1px), linear-gradient(90deg, #ffffff08 1px, transparent 1px); background-size: 22px 22px; }
.coverBadge { position: relative; color: #ffffff70; font-size: 10px; letter-spacing: 1px; }
.coverMark { position: relative; display: flex; flex-direction: column; color: #f2f6ef; font-size: 24px; font-weight: 700; letter-spacing: -1px; line-height: 0.9; }
.coverMark span { color: var(--accent); font-size: 8px; letter-spacing: 3px; }
.missingBadge { position: absolute; top: 10px; right: 10px; padding: 3px 7px; border: 1px solid #ff8d7a66; border-radius: 4px; background: #2a1b18cc; color: #ff9a8c; font-size: 10px; }
.projectInfo { display: flex; flex-direction: column; gap: 5px; padding: 13px 14px 15px; }
.projectInfo.hasProduction { padding-bottom: 36px; }
.projectInfo strong { overflow: hidden; color: #e9eee8; font-size: 13px; font-weight: 500; text-overflow: ellipsis; white-space: nowrap; }
.projectInfo span { color: #78827b; font-size: 10px; }
.projectInfo .projectDirectory { overflow: hidden; color: #657168; text-overflow: ellipsis; white-space: nowrap; }
.productionMeta { color: var(--accent) !important; }
.productionBar { display: block; width: 100%; height: 4px; overflow: hidden; border-radius: 4px; background: #343d35; }
.productionBar i { display: block; height: 100%; border-radius: inherit; background: var(--accent); transition: width .3s ease; }
.productionAction { position: absolute; right: 10px; bottom: 12px; z-index: 2; border: 0; background: transparent; color: #b8d0ae; font-size: 10px; cursor: pointer; }
.productionAction:hover { color: var(--accent); }
.productionSection { margin-top: 34px; }
.backgroundHint { display:flex;align-items:center;gap:6px;color:#7d8980;font-size:10px; }
.backgroundHint i { width:6px;height:6px;border-radius:50%;background:var(--accent);box-shadow:0 0 9px #b8ff4566; }
.activeProductionList { display:grid;gap:10px; }
.activeProductionCard { display:grid;grid-template-columns:190px minmax(0,1fr) auto;gap:18px;align-items:center;padding:11px;border:1px solid #3b4739;border-radius:12px;background:#1d231e; }
.activeProductionCard>.projectCover { height:106px;border-radius:8px; }
.activeProductionBody { display:grid;gap:8px;min-width:0; }
.activeProductionBody>div { display:flex;align-items:center;justify-content:space-between;gap:12px; }
.activeProductionBody strong { overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:14px; }
.activeProductionBody>div span,.activeProductionBody p,.activeProductionBody small { margin:0;color:#8b988e;font-size:10px; }
.activeProductionBody>div span { color:var(--accent);white-space:nowrap; }
.activeProgress { height:5px;overflow:hidden;border-radius:5px;background:#343d35; }
.activeProgress i { display:block;height:100%;border-radius:inherit;background:var(--accent);transition:width .3s ease; }
.activeProductionActions { display:flex;flex-direction:column;align-items:stretch;gap:9px; }
.activeProductionActions button { padding:7px 10px;border:0;border-radius:6px;background:transparent;color:#b8d0ae;font-size:11px;white-space:nowrap;cursor:pointer; }
.activeProductionActions button:hover { color:var(--accent); }
.activeProductionActions .stopProductionButton { border:1px solid #91554f;color:#f1a69d;background:#492f2b44; }
.activeProductionActions .stopProductionButton:hover { border-color:#e8978b;color:#ffb9ad; }
.activeProductionActions .resumeProductionButton { border:1px solid #657c50;color:var(--accent); }
.activeProductionActions button:disabled { opacity:.5;cursor:wait; }
.cardActions { position: absolute; top: 8px; right: 8px; display: flex; gap: 4px; opacity: 0; transition: opacity 0.15s; }
.projectCard:hover .cardActions, .projectCard:focus-within .cardActions { opacity: 1; }
.cardActions button { display: grid; width: 24px; height: 24px; place-items: center; border: 1px solid #ffffff1f; border-radius: 50%; background: #12161380; color: #cfd6d0; font-size: 10px; cursor: pointer; }
.cardActions button:hover { color: var(--accent); border-color: #b8ff4580; }
.cardActions button.danger:hover { color: #ff8d7a; border-color: #ff8d7a80; }

.newProjectCard, .firstProjectCard { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; min-height: 200px; border: 1px dashed #39403a; border-radius: 12px; background: #1a1e1b; color: #9aa59c; cursor: pointer; }
.newProjectCard:hover, .firstProjectCard:hover { border-color: var(--accent); color: #dff4d1; }
.newProjectIcon { display: grid; width: 36px; height: 36px; place-items: center; border: 1px solid #414941; border-radius: 10px; color: var(--accent); font-size: 16px; }
.newProjectCard strong, .firstProjectCard strong { font-size: 13px; font-weight: 500; }
.newProjectCard span, .firstProjectCard span { color: #707a73; font-size: 11px; }
.firstProjectCard { min-height: 220px; }
.firstProjectCard b { margin-top: 10px; padding: 7px 14px; border-radius: 6px; background: var(--accent); color: #182015; font-size: 11px; font-weight: 600; }

.projectLoading { padding: 40px 0; color: #7f8982; font-size: 12px; }
.emptyProjects { display: flex; flex-direction: column; align-items: center; gap: 12px; padding: 70px 0; text-align: center; }
.emptyOrbit { display: grid; width: 48px; height: 48px; place-items: center; border: 1px dashed #414941; border-radius: 50%; color: var(--accent); }
.emptyProjects strong { font-size: 16px; }
.emptyProjects p { margin: 0 0 8px; color: #7f8982; font-size: 12px; }
.homeFooter { display: flex; justify-content: space-between; gap: 16px; padding: 40px 34px 24px; color: #5f6862; font-size: 9px; letter-spacing: 1.6px; }

@media (max-width: 1000px) {
  .homeLayout { grid-template-columns: 205px minmax(0, 1fr); }
  .studioPage, .projectsPage { padding-right: 5%; padding-left: 5%; }
  .homeTopbar { padding: 0 5%; }
  .projectGrid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .activeProductionCard { grid-template-columns:150px minmax(0,1fr); }
  .activeProductionActions { grid-column:2;justify-self:end;flex-direction:row; }
  .heroSection { margin-bottom: 52px; }
}

@media (max-width: 680px) {
  .homeLayout { grid-template-columns: 62px minmax(0, 1fr); }
  .homeSidebar { align-items: center; padding: 18px 7px 14px; }
  .brandLockup { padding: 0 0 30px; }
  .brandText, .navCount, .versionLabel, .workspaceName { display: none; }
  .mainNav { width: 100%; }
  .navItem { justify-content: center; padding: 0; }
  .workspaceStatus { justify-content: center; padding: 0 0 4px; }
  .moreButton { justify-content: center; gap: 0; padding: 0; font-size: 0; }
  .moreButton :deep(svg) { width: 18px; height: 18px; }
  .moreMenu { right: auto; left: 52px; bottom: 0; width: 150px; }
  .homeTopbar { height: auto; min-height: 49px; flex-basis: 49px; padding: 8px 18px; }
  .localBadge { display: none; }
  .workspaceChip { max-width: 130px; }
  .studioPage, .projectsPage { padding: 45px 20px 28px; }
  .heroSection h1 { font-size: 43px; letter-spacing: -1.8px; }
  .projectGrid { grid-template-columns: 1fr; }
  .activeProductionCard { grid-template-columns:1fr; }
  .activeProductionActions { grid-column:auto;justify-self:start;flex-wrap:wrap; }
  .homeFooter { padding: 15px 20px; font-size: 8px; }
}
</style>

<style>
/* 脚本模型浮层由 Element Plus 渲染，选择器写在全局作用域，避免 popper 被 teleport 后拿不到 scoped 样式。 */
.modelPopover.el-popover.el-popper { padding: 0; border: 1px solid #3b443b; border-radius: 12px; background: #1b1f1c; box-shadow: 0 18px 40px -18px #000000cc; color: #e8ebe8; }
.modelPopover .el-popper__arrow::before { background: #1b1f1c; border-color: #3b443b; }
</style>
