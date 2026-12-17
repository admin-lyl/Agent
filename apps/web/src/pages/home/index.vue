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
          <span class="workspaceName" :title="saveDirectory || '未选择工作目录'">{{ saveDirectory ? saveDirectory.split(/[\\/]/).filter(Boolean).at(-1) || saveDirectory : "未选择工作目录" }}</span>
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
          <generationTaskButton />
          <span class="localBadge"><i /> 本地运行</span>
        </div>
      </header>

      <div v-if="section === 'studio'" class="studioPage">
        <section class="heroSection">
          <div class="eyebrow"><span /> {{ creationCopy.eyebrow }}</div>
          <h1>让灵感，<br /><strong>{{ creationCopy.headline }}</strong></h1>
          <p class="heroCopy">{{ creationCopy.description }}</p>
          <form class="promptComposer" @submit.prevent="startCreating" @click="focusComposer">
            <textarea
              ref="promptEl"
              v-model="prompt"
              :placeholder="creationCopy.placeholder"
              :aria-label="generationType === 'image' ? '图片创作描述' : '视频创作描述'"
              :disabled="creating || !!imageCreation"
              :maxlength="generationType === 'image' ? 12000 : 100000"
              @keydown.enter.exact.prevent="startCreating" />
            <div class="optimizationActions">
              <button v-if="originalPrompt" type="button" :disabled="creating || !!imageCreation" @click="restoreOriginalPrompt">还原优化前描述</button>
              <button type="button" :title="creationCopy.optimizationHint" :disabled="optimizing || creating || !!imageCreation || !prompt.trim()" @click="optimizeDescription">{{ optimizing ? '正在优化…' : '✦ 优化描述' }}</button>
            </div>
            <div v-if="suggestion" class="promptSuggestion">
              <small>由 {{ suggestion.modelName }} 优化<span v-if="suggestionStale"> · 内容或设置已变化，请重新优化</span></small>
              <p>{{ suggestion.prompt }}</p>
              <button type="button" :disabled="suggestionStale || creating || !!imageCreation" @click="adoptSuggestion">采用并编辑</button>
              <button type="button" @click="discardOptimization">保留原文</button>
            </div>
            <div class="promptFooter">
              <div class="workspaceControl" :class="{ selected: !!saveDirectory }">
                <button class="workspaceChip" type="button" :title="saveDirectory || '选择工作目录'" aria-label="选择工作目录" :disabled="creating || workspaceUpdating || pickerRef?.busy" @click="openPicker('workspace')">
                  <IconFolder :size="15" aria-hidden="true" />
                  <span>{{ saveDirectory ? saveDirectory.split(/[\\/]/).filter(Boolean).at(-1) || saveDirectory : "选择工作目录" }}</span>
                </button>
                <button v-if="saveDirectory" class="workspaceClear" type="button" title="关闭当前工作目录" aria-label="关闭当前工作目录" :disabled="creating || workspaceUpdating || pickerRef?.busy" @click.stop="selectSaveDirectory('')">
                  <IconX :size="13" aria-hidden="true" />
                </button>
              </div>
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
                      <span class="modelPillText">{{ generationType === 'image' ? '文本' : '脚本' }} · {{ scriptModelLabel }}</span>
                      <IconChevronDown :size="12" aria-hidden="true" />
                    </button>
                  </template>
                  <div class="modelPanel">
                    <div class="modelPanelHead">
                      <strong>文本模型</strong>
                      <p>{{ generationType === 'image' ? '优化描述直接使用这里选中的大模型，生图模型在图片参数中选择。' : '用于优化视频描述、规划分镜与镜头脚本，不影响视频生成模型。' }}</p>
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
                <imageSettings v-if="generationType === 'image'" v-model:model-id="imageModelId" v-model:params="imageParams" :models="imageModels" :saved-params="paramsByModel" :disabled="creating || !!imageCreation" />
                <el-dropdown
                  trigger="click"
                  placement="top-start"
                  :show-arrow="false"
                  :disabled="creating || !!imageCreation"
                  popper-class="creationModeDropdown"
                  @visible-change="creationModeOpen = $event"
                  @command="selectGenerationType">
                  <button class="creationModeButton" :class="{ 'is-open': creationModeOpen }" type="button" aria-label="创作模式" :disabled="creating || !!imageCreation">
                    <component :is="generationType === 'image' ? IconPhoto : IconMovie" :size="16" :stroke-width="1.7" aria-hidden="true" />
                    <span>{{ generationType === 'image' ? '图片生成' : '视频生成' }}</span>
                    <IconChevronDown class="creationModeChevron" :size="12" aria-hidden="true" />
                  </button>
                  <template #dropdown>
                    <el-dropdown-menu aria-label="创作模式">
                      <li class="creationModeHeading" role="presentation">创作模式</li>
                      <el-dropdown-item command="video" class="creationModeOption" :class="{ selected: generationType === 'video' }" role="menuitemradio" :aria-checked="generationType === 'video'">
                        <IconMovie :size="18" :stroke-width="1.7" aria-hidden="true" /><span>视频生成</span>
                        <IconCheck v-if="generationType === 'video'" class="creationModeCheck" :size="15" aria-hidden="true" />
                      </el-dropdown-item>
                      <el-dropdown-item command="image" class="creationModeOption" :class="{ selected: generationType === 'image' }" role="menuitemradio" :aria-checked="generationType === 'image'">
                        <IconPhoto :size="18" :stroke-width="1.7" aria-hidden="true" /><span>图片生成</span>
                        <IconCheck v-if="generationType === 'image'" class="creationModeCheck" :size="15" aria-hidden="true" />
                      </el-dropdown-item>
                    </el-dropdown-menu>
                  </template>
                </el-dropdown>
                <button class="createButton promptSubmit" type="submit" :disabled="creating || workspaceUpdating || !workspace || pickerRef?.busy">
                  <span>{{ !saveDirectory ? '选择工作目录' : creating ? "正在创建…" : imageCreation ? '重试打开创作' : generationType === 'image' ? '生成图片' : '规划视频' }}</span><span class="keyHint" aria-hidden="true">↵</span>
                </button>
              </div>
            </div>
            <p class="promptMeta">
              <span>{{ saveDirectory ? 'Enter 开始' : 'Enter 选择工作目录' }} · Shift + Enter 换行</span>
              <span>{{ generationType === 'image' ? '生成后直接进入画布，可选图、下载或继续创作' : '先确认分镜脚本，再生成视频或进入画布精修' }}</span>
            </p>
          </form>
          <p v-if="errorMessage" class="errorMessage" role="alert">{{ errorMessage }}</p>
        </section>

        <section class="projectSection">
          <div class="sectionHeading">
            <div><span class="sectionKicker">RECENT</span><h2>最近项目</h2></div>
            <button class="textButton" @click="section = 'projects'">查看全部 <span>→</span></button>
          </div>
          <div v-if="loading" class="projectLoading">正在读取项目…</div>
          <div v-else-if="projects.length" class="projectGrid">
            <projectMediaCard v-for="project in projects.slice(0, 5)" :key="project.id" :project="project" @open="openMedia" @open-canvas="openProductionCanvas" @rename="rename" @remove="remove" />
            <button class="newProjectCard" type="button" @click="openExistingProject">
              <span class="newProjectIcon">↗</span><strong>打开已有项目</strong><span>选择项目文件夹并打开</span>
            </button>
          </div>
          <button v-else class="firstProjectCard" type="button" @click="openExistingProject">
            <span class="newProjectIcon">↗</span><strong>打开已有项目</strong>
            <span>选择项目文件夹并打开</span>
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
          <projectMediaCard v-for="project in projects" :key="project.id" :project="project" @open="openMedia" @open-canvas="openProductionCanvas" @rename="rename" @remove="remove" />
          <button class="newProjectCard" type="button" @click="openExistingProject">
            <span class="newProjectIcon">↗</span><strong>打开已有项目</strong><span>选择项目文件夹并打开</span>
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
      :initial-path="saveDirectory"
      :title="pickerTitle"
      @select="onPickerSelect" />
    <newProjectDialog
      v-model="createVisible"
      :save-directory="saveDirectory"
      :workspace-updating="workspaceUpdating"
      :initial-name="createNameHint"
      @change-location="openPicker('workspace')"
      @created="onProjectCreated" />
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { ElMessage, ElMessageBox } from "element-plus";
import { IconCheck, IconChevronDown, IconDevices, IconDots, IconFolder, IconMovie, IconPhoto, IconSettings, IconX } from "@tabler/icons-vue";
import workspacePicker from "../workspace/workspacePicker.vue";
import newProjectDialog from "../workspace/newProjectDialog.vue";
import assetsPage from "../assets/index.vue";
import projectMediaCard from "./projectMediaCard.vue";
import { listAssets } from "../../lib/assetApi";
import { uiStorage, type StudioDraft } from "../../lib/uiStorage";
import imageSettings from "./imageSettings.vue";
import generationTaskButton from "../../components/generationTaskButton.vue";
import { imageCapability, defaultImageParams, imageParamsError, type ImageParams } from "../../../../../shared/imageGeneration";
import { createImageProject, optimizeImageDescription, optimizeVideoDescription, type ImageCreationInput } from "../workspace/workspaceApi";
import { getModelDefaults, listModels, type ModelRecord } from "../workspace/workspaceApi";
import {
  deleteProject,
  getWorkspace,
  listProjects,
  importProjectsFromDirectory,
  openProjectDirectory,
  renameProject,
  setWorkspace,
  type Project,
  type ProjectCanvas,
  type ProjectDetail,
  type WorkspaceInfo,
} from "../workspace/workspaceApi";

const props = withDefaults(defineProps<{ active?: boolean }>(), { active: true });

const emit = defineEmits<{
  create: [payload: { name: string; prompt: string; textMode: "model" | "rules"; textModelId: string; saveDirectory: string }];
  open: [project: Pick<Project, "id" | "name">];
  "open-production": [project: Pick<Project, "id" | "name">, canvasId: string];
  "open-player": [project: Project];
  "open-settings": [category: "text" | "image" | "media"];
}>();

const section = ref<"studio" | "projects" | "assets">("studio");
const projects = ref<Project[]>([]);
const assetCount = ref(0);
const workspace = ref<WorkspaceInfo>();
const saveDirectory = computed(() => workspace.value?.root || "");
const workspaceUpdating = ref(false);
let workspaceVersion = 0;
const prompt = ref("");
const textChoice = ref("");
const generationType = ref<'video' | 'image'>('video');
const creationCopy = computed(() => generationType.value === 'image' ? {
  eyebrow: '图片创作 · IMAGE',
  headline: '看得见。',
  description: '描述主体、场景与风格，创作你想要的画面。',
  placeholder: '描述你想要的主体、环境和风格，例如：雨夜街头的一只白猫，霓虹倒影，电影质感……',
  optimizationHint: '根据你的想法，补充构图、光影与风格细节。',
} : {
  eyebrow: '视频创作 · VIDEO',
  headline: '动起来。',
  description: '从一个场景或故事开始，规划分镜，创作你的视频。',
  placeholder: '描述你想拍的场景、动作和镜头，例如：雨夜街头，一只白猫缓慢走过，镜头低机位跟随……',
  optimizationHint: '根据你的想法，补充动作、镜头与画面细节。',
});
const creationModeOpen = ref(false);
function selectGenerationType(mode: 'video' | 'image') {
  if (creating.value || imageCreation.value) return;
  if (generationType.value !== mode) discardOptimization();
  generationType.value = mode;
}
const imageModels = ref<ModelRecord[]>([]);
const imageModelId = ref('');
const paramsByModel = ref<Record<string, ImageParams>>({});
const imageParams = ref<ImageParams>({ ratio: '1:1', resolution: 'standard', count: 1, background: 'auto' });
const originalPrompt = ref('');
const suggestion = ref<StudioDraft['suggestion']>(null);
const imageCreation = ref<ImageCreationInput | null>(null);
const optimizing = ref(false);
let studioReady = false;
let optimizationId = 0;
const studioDraftId = crypto.randomUUID();
const optimizationContext = () => JSON.stringify({ prompt: prompt.value, model: textChoice.value, type: generationType.value,
  ...(generationType.value === 'image' ? { ratio: imageParams.value.ratio, background: imageParams.value.background } : {}) });
const suggestionStale = computed(() => !!suggestion.value && suggestion.value.context !== optimizationContext());
function persistStudio() {
  return uiStorage.set('h3-studio-draft-v1', { version: 1, draftId: studioDraftId, prompt: prompt.value, generationType: generationType.value, textChoice: textChoice.value,
    imageModelId: imageModelId.value, params: imageParams.value, paramsByModel: paramsByModel.value, originalPrompt: originalPrompt.value, suggestion: suggestion.value, creation: imageCreation.value });
}
watch([prompt, generationType, textChoice, imageModelId, imageParams, originalPrompt, suggestion, imageCreation], () => {
  if (imageModelId.value) paramsByModel.value[imageModelId.value] = { ...imageParams.value };
  if (studioReady) void persistStudio().catch(error => { errorMessage.value = error.message; });
}, { deep: true });
async function optimizeDescription() {
  if (optimizing.value || creating.value || imageCreation.value || !prompt.value.trim()) return;
  const model = textModels.value.find(m => m.id === textChoice.value);
  if (!model || !model.routes.some(r => r.enabled && r.taskType === 'text' && ['openai-chat', 'anthropic-messages'].includes(r.adapterType))) {
    ElMessage.warning('请在下方选择支持文本优化的大模型，本地规则与专用分镜服务不能优化描述'); return;
  }
  const id = ++optimizationId; const context = optimizationContext();
  optimizing.value = true;
  try {
    const input = { prompt: prompt.value.trim(), textModelId: model.id };
    const result = generationType.value === 'video'
      ? await optimizeVideoDescription(input)
      : await optimizeImageDescription({ ...input, ratio: imageParams.value.ratio, background: imageParams.value.background });
    if (id === optimizationId) suggestion.value = { ...result, context };
  } catch (error) { if (id === optimizationId) ElMessage.error(error instanceof Error ? error.message : '优化失败，请重试'); }
  finally { if (id === optimizationId) optimizing.value = false; }
}
function adoptSuggestion() {
  if (!suggestion.value || suggestionStale.value || creating.value || imageCreation.value) return;
  originalPrompt.value = prompt.value; prompt.value = suggestion.value.prompt; discardOptimization();
}
function discardOptimization() {
  optimizationId++;
  optimizing.value = false;
  suggestion.value = null;
}
function restoreOriginalPrompt() {
  prompt.value = originalPrompt.value;
  originalPrompt.value = '';
  discardOptimization();
}
let scriptChoiceWasPicked = false;
const textModels = ref<ModelRecord[]>([]);
const promptEl = ref<HTMLTextAreaElement>();
const modelPopoverRef = ref<{ hide: () => void }>();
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
const scriptModelLabel = computed(() => scriptChoices.value.find((item) => item.value === textChoice.value)?.label ?? (textChoice.value ? "模型不可用，请重新选择" : "选择文本模型"));
const scriptModelTitle = computed(() => selectedScriptModel.value ? modelLabel(selectedScriptModel.value) : "脚本模型：决定分镜规划与镜头脚本");
const scriptModelIsRemote = computed(() => !!selectedScriptModel.value && selectedScriptModel.value.location !== "local");
function pickScriptModel(value: string) {
  scriptChoiceWasPicked = true;
  textChoice.value = value;
  modelPopoverRef.value?.hide();
}
function focusComposer(event: MouseEvent) {
  const target = event.target as HTMLElement | null;
  if (target?.closest("button, textarea, select, input, a, .el-popper")) return;
  promptEl.value?.focus();
}
async function loadTextModels() {
  try {
    const [models, defaults, images] = await Promise.all([listModels("text", true), getModelDefaults(), listModels('image', true)]);
    textModels.value = models;
    imageModels.value = images;
    if (!imageModelId.value) { imageModelId.value = defaults.image; imageParams.value = defaultImageParams(imageCapability(images.find(m => m.id === defaults.image))); }
    if (!scriptChoiceWasPicked) textChoice.value = defaults.textMode === "rules" ? "rules" : defaults.text;
  } catch { if (!textChoice.value) textChoice.value = "rules"; }
}
onMounted(async () => {
  try {
    const draft = await uiStorage.get('h3-studio-draft-v1');
    if (draft?.version === 1 && draft.params) {
      prompt.value = draft.prompt; generationType.value = draft.generationType; textChoice.value = draft.textChoice; scriptChoiceWasPicked = !!draft.textChoice;
      imageModelId.value = draft.imageModelId; imageParams.value = draft.params; originalPrompt.value = draft.originalPrompt; suggestion.value = draft.suggestion; imageCreation.value = draft.creation;
      paramsByModel.value = draft.paramsByModel || {};
    }
    await loadTextModels(); studioReady = true;
  } catch (error) { errorMessage.value = error instanceof Error ? error.message : '恢复草稿失败'; }
  window.addEventListener("model-settings-changed", loadTextModels);
});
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
const pickerTitle = computed(() => pickerMode.value === "project" ? "打开已有项目" : pickerMode.value === "batch" ? "扫描并导入项目" : "选择工作目录");
const sectionLabel = computed(() => ({ studio: "创作台", projects: "项目", assets: "素材库" })[section.value]);
const refreshTimer = ref<ReturnType<typeof setInterval>>();
let loadVersion = 0;

function openProject(project: Project) {
  emit("open", project);
}

function openMedia(project: Project) {
  if (project.media?.isFinal) emit("open-player", project);
  else openProductionCanvas(project, project.media?.canvasId || project.production?.canvasId);
}

function openProductionCanvas(project: Project, canvasId?: string) {
  if (canvasId) emit("open-production", project, canvasId);
  else emit("open", project);
}

function openSettings(category: "text" | "image" | "media") {
  moreOpen.value = false;
  emit("open-settings", category);
}

function closeMoreMenuOnOutside(event: PointerEvent) {
  if (!moreMenuRef.value?.contains(event.target as Node)) moreOpen.value = false;
}

async function load(background = false) {
  const version = ++loadVersion;
  const workspaceReadVersion = workspaceVersion;
  if (!background) loading.value = true;
  try {
    const [workspaceInfo, projectList] = await Promise.all([getWorkspace(), listProjects()]);
    if (version !== loadVersion) return;
    if (workspaceReadVersion === workspaceVersion && !workspaceUpdating.value) workspace.value = workspaceInfo;
    projects.value = projectList;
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

let openingPicker = false;
async function openPicker(mode: "workspace" | "project" | "batch" = "workspace") {
  if (openingPicker || pickerRef.value?.busy || workspaceUpdating.value || creating.value) return;
  openingPicker = true;
  pickerMode.value = mode;
  try {
    await nextTick();
    await pickerRef.value?.open();
  } finally {
    openingPicker = false;
  }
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

async function selectSaveDirectory(directory: string) {
  if (workspaceUpdating.value || creating.value) return;
  workspaceUpdating.value = true;
  workspaceVersion++;
  try {
    workspace.value = await setWorkspace(directory);
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : "更新工作目录失败");
  } finally {
    workspaceVersion++;
    workspaceUpdating.value = false;
  }
}

function openCreateDialog() {
  createNameHint.value = "";
  createVisible.value = true;
}

async function startCreating() {
  if (creating.value || workspaceUpdating.value || !workspace.value) return;
  if (!saveDirectory.value) {
    await openPicker("workspace");
    return;
  }
  const description = prompt.value.trim();
  if (generationType.value === 'image') {
    if (!imageCreation.value) {
      if (!description) return void ElMessage.warning('请先描述想生成的图片');
      if (!imageModelId.value) return void emit('open-settings', 'image');
      const error = imageParamsError(imageCapability(imageModels.value.find(m => m.id === imageModelId.value)), imageParams.value);
      if (error) return void ElMessage.warning(error);
      imageCreation.value = { requestId: crypto.randomUUID(), prompt: description, modelId: imageModelId.value, directory: saveDirectory.value, params: { ...imageParams.value } };
    }
    creating.value = true; errorMessage.value = '';
    try {
      await persistStudio();
      const detail = await createImageProject(imageCreation.value);
      imageCreation.value = null; prompt.value = ''; suggestion.value = null; originalPrompt.value = ''; optimizationId++; optimizing.value = false;
      await persistStudio();
      emit('open-production', detail, detail.firstCanvas.id);
    } catch (error) {
      const status = (error as { status?: number }).status;
      if (status && status >= 400 && status < 500) imageCreation.value = null;
      errorMessage.value = error instanceof Error ? error.message : '创建图片任务失败，可重试恢复';
    } finally { creating.value = false; }
    return;
  }
  if (!description) {
    createNameHint.value = "";
    createVisible.value = true;
    return;
  }
  creating.value = true;
  try {
    if (!textChoice.value) { ElMessage.warning("请先选择文本模型或本地规则"); return; }
    emit("create", { name: description.slice(0, 40), prompt: description, textMode: textChoice.value === "rules" ? "rules" : "model", textModelId: textChoice.value === "rules" ? "" : textChoice.value, saveDirectory: saveDirectory.value });
    prompt.value = "";
    originalPrompt.value = "";
    discardOptimization();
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
  refreshTimer.value = setInterval(() => { if (props.active && section.value !== "assets") void load(true); }, 4_000);
});
watch(() => props.active, active => {
  if (active) void load(true);
  else window.dispatchEvent(new CustomEvent("h3-project-preview", { detail: null }));
});
onBeforeUnmount(() => {
  if (refreshTimer.value) clearInterval(refreshTimer.value);
  document.removeEventListener("pointerdown", closeMoreMenuOnOutside);
});
</script>

<style scoped>
.optimizationActions{display:flex;justify-content:flex-end;gap:10px;padding:0 14px 10px}.optimizationActions button,.promptSuggestion button{border:1px solid #4b5546;border-radius:8px;background:#30372c;color:#d5ebc3;padding:7px 12px;cursor:pointer;font:inherit;font-size:12px}.optimizationActions button:disabled,.promptSuggestion button:disabled{opacity:.5;cursor:default}.promptSuggestion{margin:0 14px 14px;padding:14px;border:1px solid #47543e;border-radius:10px;background:#20271e}.promptSuggestion small{color:#b7c6aa}.promptSuggestion p{white-space:pre-wrap;max-height:200px;overflow:auto;font-size:13px;line-height:1.7}.promptSuggestion button{margin-right:8px}.promptActions{flex-wrap:wrap}.promptFooter{flex-wrap:wrap;gap:10px}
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
.workspaceControl { display: flex; min-width: 0; align-items: center; }
.workspaceChip { display: flex; max-width: 260px; min-width: 0; align-items: center; gap: 7px; height: 30px; padding: 0 10px; border: 1px solid #343a35; border-radius: 999px; background: #252b24; color: #b3bcb4; font-size: 11px; cursor: pointer; }
.workspaceControl.selected .workspaceChip { border-right: 0; border-radius: 999px 0 0 999px; }
.workspaceClear { display: grid; flex-shrink: 0; width: 25px; height: 30px; place-items: center; padding: 0 4px 0 2px; border: 1px solid #343a35; border-left: 0; border-radius: 0 999px 999px 0; background: #252b24; color: #879384; cursor: pointer; }
.workspaceClear:hover { background: #343a30; color: #e4ebdf; }
.workspaceChip:disabled, .workspaceClear:disabled { opacity: .55; cursor: not-allowed; }
.workspaceChip:hover { border-color: #56634f; color: var(--accent); }
.workspaceChip span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.localBadge { display: flex; align-items: center; gap: 8px; color: #7f8982; font-size: 11px; }
.localBadge i { width: 7px; height: 7px; border-radius: 50%; background: #8dd85a; box-shadow: 0 0 10px #8dd85a55; }

.studioPage, .projectsPage { width: 100%; max-width: 1180px; margin: 0 auto; padding: 44px 34px 28px; }
.studioPage { padding-top: 32px; }
.heroSection { width: 100%; margin-bottom: 40px; }
.eyebrow { display: flex; align-items: center; gap: 10px; color: #8f9a92; font-size: 10px; letter-spacing: 2.6px; }
.eyebrow span { width: 26px; height: 1px; background: var(--accent); }
.heroSection h1 { margin: 14px 0 10px; font-size: 48px; font-weight: 600; line-height: 1.08; letter-spacing: -2.2px; }
.heroSection h1 strong { color: var(--accent); font-weight: 600; }
.heroCopy { margin: 0 0 18px; color: #8d978f; font-size: 14px; line-height: 1.8; }
.promptComposer { padding: 16px 18px 14px; border: 1px solid #39423a; border-radius: 16px; background: linear-gradient(180deg, #232922, #1d221e); cursor: text; transition: border-color 0.18s, box-shadow 0.18s, background 0.18s; }
.promptComposer:focus-within { border-color: #b8ff4580; background: linear-gradient(180deg, #252b24, #1f241f); box-shadow: 0 0 0 3px #b8ff4514, 0 18px 40px -22px #000000aa; }
.promptComposer textarea { width: 100%; min-height: 96px; padding: 0; border: 0; outline: none; background: transparent; color: #eef2ee; font: inherit; font-size: 15px; line-height: 1.7; resize: none; }
.promptComposer textarea::placeholder { color: #8b958d; }
.promptFooter { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-top: 14px; }
.promptActions { display: flex; min-width: 0; align-items: center; gap: 12px; }
.promptMeta { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin: 10px 2px 0; color: #79837b; font-size: 10.5px; }
.createButton.promptSubmit { flex-shrink: 0; justify-content: center; height: 32px; padding: 0 6px 0 13px; border: 1px solid #b8ff4566; border-radius: 999px; gap: 8px; font-size: 12px; line-height: 1; white-space: nowrap; transition: background .15s, box-shadow .15s; }
.createButton.promptSubmit:not(:disabled):hover { background: #c6ff6a; box-shadow: 0 0 0 3px #b8ff4514; }
.createButton.promptSubmit:focus-visible { outline: 2px solid #d5ff9b; outline-offset: 3px; }
.keyHint { display: grid; flex-shrink: 0; width: 20px; height: 20px; place-items: center; border-radius: 50%; background: #18201514; color: #30431f; font-size: 11px; font-weight: 500; }

.modelPill { display: inline-flex; align-items: center; gap: 8px; height: 30px; padding: 0 11px; border: 1px solid #39422f; border-radius: 999px; background: #252b24; color: #b7c1b3; font-size: 11.5px; cursor: pointer; }
.modelPill:hover { border-color: #566b45; color: #e6f2dc; }
/* Dropdown clones its trigger slot; style through the stable parent scope. */
.promptActions :deep(.creationModeButton) { appearance: none; display: inline-flex; flex-shrink: 0; align-items: center; justify-content: center; gap: 7px; height: 30px; padding: 0 11px; border: 1px solid #39422f; border-radius: 999px; background: #252b24; color: #cbd6c5; font: inherit; font-size: 11.5px; font-weight: 500; line-height: 1; white-space: nowrap; cursor: pointer; transition: background .15s, border-color .15s, color .15s; }
.promptActions :deep(.creationModeButton:hover), .promptActions :deep(.creationModeButton.is-open) { border-color: #566b45; background: #2d352a; color: #e6f2dc; }
.promptActions :deep(.creationModeButton:focus-visible) { outline: 2px solid #b8ff4599; outline-offset: 2px; }
.promptActions :deep(.creationModeButton:disabled) { opacity: .5; cursor: not-allowed; }
.promptActions :deep(.creationModeButton > svg) { flex-shrink: 0; }
.promptActions :deep(.creationModeChevron) { margin-left: 1px; color: #929e8c; transition: transform .15s; }
.promptActions :deep(.creationModeButton.is-open .creationModeChevron) { transform: rotate(180deg); }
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
  .studioPage { padding-top: 28px; }
  .heroSection h1 { font-size: 40px; letter-spacing: -1.8px; }
  .projectGrid { grid-template-columns: 1fr; }
  .homeFooter { padding: 15px 20px; font-size: 8px; }
}

@media (max-width: 520px) {
  .heroCopy { min-height: 3.6em; }
}
</style>

<style>
/* 脚本模型浮层由 Element Plus 渲染，选择器写在全局作用域，避免 popper 被 teleport 后拿不到 scoped 样式。 */
.modelPopover.el-popover.el-popper { padding: 0; border: 1px solid #3b443b; border-radius: 12px; background: #1b1f1c; box-shadow: 0 18px 40px -18px #000000cc; color: #e8ebe8; }
.modelPopover .el-popper__arrow::before { background: #1b1f1c; border-color: #3b443b; }
.creationModeDropdown.el-popper { padding: 0; overflow: hidden; border: 1px solid #3a403c; border-radius: 12px; background: #202522; box-shadow: 0 10px 28px #0005; }
.creationModeDropdown .el-dropdown-menu { min-width: 172px; padding: 6px; background: transparent; }
.creationModeHeading { padding: 6px 9px 8px; color: #858e87; font-size: 11px; font-weight: 500; line-height: 18px; list-style: none; }
.creationModeDropdown .creationModeOption { display: flex; align-items: center; gap: 10px; min-height: 38px; padding: 0 9px; border-radius: 7px; color: #e3e8e3; font-size: 13px; font-weight: 500; line-height: 20px; }
.creationModeDropdown .creationModeOption + .creationModeOption { margin-top: 3px; }
.creationModeDropdown .creationModeOption.selected { background: #343b36; color: #f1f5f1; }
.creationModeDropdown .creationModeOption:not(.is-disabled):hover, .creationModeDropdown .creationModeOption:not(.is-disabled):focus { background: #3b443e; color: #fff; }
.creationModeOption > svg { flex-shrink: 0; }
.creationModeCheck { margin-left: auto; color: #dce6de; }
</style>
