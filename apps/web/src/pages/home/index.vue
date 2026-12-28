<template>
  <div class="homeLayout" :class="{ sidebarCollapsed, sidebarAnimated, sidebarOverlay: narrowScreen && !sidebarCollapsed }">
    <button v-if="narrowScreen && !sidebarCollapsed" class="sidebarBackdrop" type="button" aria-label="收起侧栏" @click="narrowExpanded = false" />
    <aside id="homeSidebar" class="homeSidebar" aria-label="主侧栏">
      <div>
        <div class="sidebarHeader">
          <div class="brandLockup">
            <img class="brandIcon" src="/brand.png" alt="XiaoF" />
            <span class="brandText"><strong>XiaoF</strong><small>By Lenovo AI Edge</small></span>
          </div>
          <button class="sidebarToggle" type="button" :disabled="!sidebarReady" :aria-label="sidebarCollapsed ? '展开侧栏' : '收起侧栏'" :title="sidebarCollapsed ? '展开侧栏' : '收起侧栏'" :aria-expanded="!sidebarCollapsed" aria-controls="homeSidebar" @click="toggleSidebar">
            <IconLayoutSidebarLeftExpand v-if="sidebarCollapsed" :size="18" aria-hidden="true" />
            <IconLayoutSidebarLeftCollapse v-else :size="18" aria-hidden="true" />
          </button>
        </div>
        <nav class="mainNav" aria-label="主导航">
          <el-tooltip v-for="item in navigationItems" :key="item.id" :content="item.label" placement="right" :disabled="!sidebarCollapsed" :show-after="200">
            <button class="navItem" :class="{ active: section === item.id }" type="button" :aria-label="item.label" :aria-current="section === item.id ? 'page' : undefined" @click="section = item.id; narrowExpanded = false">
              <component :is="item.icon" class="navGlyph" :size="19" :stroke-width="1.7" aria-hidden="true" />
              <span class="navLabel">{{ item.label }}</span><span v-if="item.count !== undefined" class="navCount">{{ item.count }}</span>
            </button>
          </el-tooltip>
        </nav>
      </div>
      <div class="sidebarBottom">
        <div class="workspaceStatus" :title="saveDirectory || '未选择工作目录'" :aria-label="saveDirectory || '未选择工作目录'">
          <span class="connectionDot" :class="{ inactive: !saveDirectory }" />
          <span class="workspaceName" :title="saveDirectory || '未选择工作目录'">{{ saveDirectory ? saveDirectory.split(/[\\/]/).filter(Boolean).at(-1) || saveDirectory : "未选择工作目录" }}</span>
          <span class="versionLabel">H3</span>
        </div>
        <div ref="moreMenuRef" class="moreMenuContainer">
          <div v-if="moreOpen" class="moreMenu" role="menu">
            <button type="button" role="menuitem" @click="openSettings('text')"><IconSettings :size="15" />设置</button>
          </div>
          <button class="moreButton" type="button" aria-label="更多" title="更多" :aria-expanded="moreOpen" @click.stop="moreOpen = !moreOpen">
            <IconDots :size="18" /><span class="navLabel">更多</span>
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

      <div v-show="section === 'studio'" class="studioPage">
        <section class="heroSection">
          <h1>{{ creationCopy.headline }}</h1>
          <p class="heroCopy">{{ creationCopy.description }}</p>
          <div class="creationEntryTabs" :class="{ canvasSelected: creationEntry === 'canvas' }" role="tablist" aria-label="创作方式" @keydown="onEntryKeydown">
            <span class="creationEntryIndicator" aria-hidden="true" />
            <button id="conversation-entry-tab" role="tab" type="button" :aria-selected="creationEntry === 'conversation'" aria-controls="conversation-entry-panel" :tabindex="creationEntry === 'conversation' ? 0 : -1" :disabled="creating || !entryReady" @click="selectCreationEntry('conversation')">对话创作</button>
            <button id="canvas-entry-tab" role="tab" type="button" :aria-selected="creationEntry === 'canvas'" aria-controls="canvas-entry-panel" :tabindex="creationEntry === 'canvas' ? 0 : -1" :disabled="creating || !entryReady" @click="selectCreationEntry('canvas')">画布创作</button>
          </div>
          <div v-if="creationEntry === 'canvas'" id="canvas-entry-panel" role="tabpanel" aria-labelledby="canvas-entry-tab">
            <canvasCreationCard :directory="canvasCreation?.directory || saveDirectory" :busy="creating" :pending="!!canvasCreation" :disabled="!entryReady || !workspace || workspaceUpdating || !!pickerRef?.busy" @create="startCanvasCreation" @choose-directory="openPicker('workspace')" />
            <p v-if="canvasError" class="errorMessage" role="alert">{{ canvasError }}</p>
          </div>
          <form v-show="creationEntry === 'conversation'" id="conversation-entry-panel" role="tabpanel" aria-labelledby="conversation-entry-tab" class="promptComposer" :class="{ draggingAttachments }" @submit.prevent="startCreating" @click="focusComposer" @dragenter="dragAttachments" @dragover="dragAttachments" @dragleave="leaveAttachments" @drop="dropAttachments">
            <div v-if="draggingAttachments" class="attachmentDropOverlay">松开添加图片或文本附件</div>
            <creationAttachments ref="attachmentsRef" v-model="attachments" v-model:use-images="useAttachmentImages" compact :disabled="creating || !!imageCreation || !!agentCreation || !studioReadyState" @busy="attachmentsBusy = $event" />
            <textarea
              ref="promptEl"
              v-model="prompt"
              :class="{ withAttachments: attachments.length || attachmentsBusy }"
              :placeholder="creationCopy.placeholder"
              :aria-label="generationType === 'agent' ? 'Agent 创作需求' : generationType === 'image' ? '图片创作描述' : '视频创作描述'"
              :disabled="creating || !!imageCreation || !!agentCreation"
              :maxlength="generationType === 'video' ? 100000 : 12000"
              @keydown.enter.exact.prevent="startCreating" @paste="attachmentsRef?.paste($event)" />
            <p v-if="attachmentModelError" class="attachmentModelHint" role="status">{{ attachmentModelError }}；可关闭「使用图片参考」，仅保存图片素材。</p>
            <optimizationSettings v-if="optimizationSettingsOpen" v-model="optimizationOptions" :disabled="creating || !!imageCreation || !!agentCreation" @close="optimizationSettingsOpen = false" />
            <div v-if="optimizationError" class="optimizationError" role="alert">{{ optimizationError }}</div>
            <div v-if="suggestion" class="promptSuggestion">
              <small>由 {{ suggestion.modelName }} 优化<span v-if="suggestionStale"> · 内容或设置已变化，请重新优化</span></small>
              <div v-if="suggestion.optimization" class="optimizationProfile">
                {{ suggestion.optimization.source === 'manual' ? '手动分类' : suggestion.optimization.source === 'mixed' ? '本次分类' : '自动识别' }}：
                {{ purposeLabels[suggestion.optimization.profile.purpose] }} · {{ suggestion.optimization.profile.subjects.map(id => subjectLabels[id]).join('／') }} · {{ styleLabels[suggestion.optimization.profile.style] }}
              </div>
              <p>{{ suggestion.prompt }}</p>
              <ul v-if="suggestion.optimization" class="optimizationSummary" aria-label="修改摘要"><li v-for="(item, index) in suggestion.optimization.summary" :key="index">{{ item }}</li></ul>
              <button type="button" :disabled="suggestionStale || creating || !!imageCreation || !!agentCreation" @click="adoptSuggestion">采用并编辑</button>
              <button type="button" @click="discardOptimization">保留原文</button>
              <button v-if="suggestion.optimization" type="button" :disabled="creating || !!imageCreation || !!agentCreation" @click="adjustOptimizationProfile">调整分类</button>
            </div>
            <div class="promptFooter">
              <div class="promptTools">
                <button class="attachmentButton" type="button" aria-label="添加附件" title="添加文件或文件夹" :disabled="creating || !!imageCreation || !!agentCreation || !studioReadyState" @click="attachmentsRef?.open($event)"><IconPaperclip :size="17" /></button>
                <div class="workspaceControl" :class="{ selected: !!saveDirectory }">
                  <button class="workspaceChip" type="button" :title="saveDirectory || '选择工作目录'" aria-label="选择工作目录" :disabled="creating || workspaceUpdating || pickerRef?.busy" @click="openPicker('workspace')">
                    <IconFolder :size="15" aria-hidden="true" />
                    <span>{{ saveDirectory ? saveDirectory.split(/[\\/]/).filter(Boolean).at(-1) || saveDirectory : "选择工作目录" }}</span>
                  </button>
                  <button v-if="saveDirectory" class="workspaceClear" type="button" title="关闭当前工作目录" aria-label="关闭当前工作目录" :disabled="creating || workspaceUpdating || pickerRef?.busy" @click.stop="selectSaveDirectory('')">
                    <IconX :size="13" aria-hidden="true" />
                  </button>
                </div>
                <div class="optimizationActions">
                  <button type="button" :title="creationCopy.optimizationHint" :disabled="optimizing || creating || !!imageCreation || !!agentCreation || attachmentsBusy || !prompt.trim()" @click="optimizeDescription">{{ optimizing ? '正在优化…' : '✦ 优化描述' }}</button>
                  <button type="button" :aria-expanded="optimizationSettingsOpen" @click="optimizationSettingsOpen = !optimizationSettingsOpen">优化设置</button>
                  <button v-if="originalPrompt" type="button" :disabled="creating || !!imageCreation || !!agentCreation" @click="restoreOriginalPrompt">还原优化前描述</button>
                </div>
              </div>
              <div class="promptActions">
                <agentSettingsControl v-if="generationType === 'agent'" v-model="agentSettings" :disabled="creating" @manage="emit('open-settings', 'text')" />
                <el-popover
                  v-else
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
                <imageSettings v-if="generationType === 'image'" v-model:model-id="imageModelId" v-model:params="imageParams" :models="imageModels" :saved-params="paramsByModel" :disabled="creating || !!imageCreation || !!agentCreation" />
                <videoResolutionSettings v-if="generationType === 'video'" v-model="videoResolution" :disabled="creating || !!imageCreation || !!agentCreation" />
                <el-dropdown
                  trigger="click"
                  placement="top-start"
                  :show-arrow="false"
                  :disabled="creating || !!imageCreation || !!agentCreation"
                  popper-class="creationModeDropdown"
                  @visible-change="creationModeOpen = $event"
                  @command="selectGenerationType">
                  <button class="creationModeButton" :class="{ 'is-open': creationModeOpen }" type="button" aria-label="创作模式" :disabled="creating || !!imageCreation || !!agentCreation">
                    <component :is="generationType === 'agent' ? IconWand : generationType === 'image' ? IconPhoto : IconMovie" :size="16" :stroke-width="1.7" aria-hidden="true" />
                    <span>{{ modeLabel }}</span>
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
                      <el-dropdown-item command="agent" class="creationModeOption" :class="{selected:generationType==='agent'}" role="menuitemradio" :aria-checked="generationType==='agent'"><IconWand :size="18" /><span>Agent 模式</span><IconCheck v-if="generationType==='agent'" class="creationModeCheck" :size="15" /></el-dropdown-item>
                    </el-dropdown-menu>
                  </template>
                </el-dropdown>
                <button class="createButton promptSubmit" type="submit" :disabled="creating || workspaceUpdating || !workspace || pickerRef?.busy || (!!saveDirectory && attachmentsBusy)">
                  <span>{{ !saveDirectory ? '选择工作目录' : creating ? "正在创建…" : imageCreation || agentCreation ? '重试打开创作' : generationType === 'agent' ? '开始创作' : generationType === 'image' ? '生成图片' : '规划视频' }}</span><span class="keyHint" aria-hidden="true">↵</span>
                </button>
              </div>
            </div>
            <p class="promptMeta">
              <span>{{ saveDirectory ? 'Enter 开始' : 'Enter 选择工作目录' }} · Shift + Enter 换行</span>
              <span>{{ generationType === 'agent' ? '进入画布后，Agent 将根据需求和附件规划并推进制作' : generationType === 'image' ? '生成后直接进入画布，可选图、下载或继续创作' : '先确认分镜脚本，再生成视频或进入画布精修' }}</span>
            </p>
          </form>
          <p v-if="errorMessage" class="errorMessage" role="alert">{{ errorMessage }}</p>
        </section>

        <section v-if="section === 'studio'" class="projectSection">
          <div class="sectionHeading">
            <h2>最近项目</h2>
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

      <section v-if="section === 'projects'" class="projectsPage">
        <div class="sectionHeading">
          <div>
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
import { IconCheck, IconChevronDown, IconDevices, IconDots, IconFolder, IconLayoutGrid, IconLayoutSidebarLeftCollapse, IconLayoutSidebarLeftExpand, IconMovie, IconPaperclip, IconPhoto, IconSettings, IconSparkles, IconX } from "@tabler/icons-vue";
import workspacePicker from "../workspace/workspacePicker.vue";
import newProjectDialog from "../workspace/newProjectDialog.vue";
import assetsPage from "../assets/index.vue";
import { IconWand } from '@tabler/icons-vue';
import agentSettingsControl from '../canvas/agent/agentSettings.vue';
import { agentRequest } from '../canvas/agent/agentApi';
import { defaultAgentSettings, type AgentCreationInput } from '../../../../../shared/agentProject';
import projectMediaCard from "./projectMediaCard.vue";
import { listAssets } from "../../lib/assetApi";
import { uiStorage, type StudioDraft } from "../../lib/uiStorage";
import imageSettings from "./imageSettings.vue";
import videoResolutionSettings from './videoResolutionSettings.vue';
import canvasCreationCard from './canvasCreationCard.vue';
import creationAttachments from './creationAttachments.vue';
import { textModelSupportsImages, type CreationAttachment } from '../../../../../shared/creationAttachments';
import { referenceError } from '../../../../../shared/canvasInputs';
import optimizationSettings from './optimizationSettings.vue';
import { defaultOptimizationOptions, normalizeOptimizationOptions, purposeLabels, subjectLabels, styleLabels } from '../../../../../shared/promptOptimization';
import generationTaskButton from "../../components/generationTaskButton.vue";
import { imageCapability, defaultImageParams, imageParamsError, type ImageParams } from "../../../../../shared/imageGeneration";
import { createImageProject, createCanvasProject, optimizeImageDescription, optimizeVideoDescription, type ImageCreationInput, type CanvasCreationInput } from "../workspace/workspaceApi";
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
  create: [payload: { attachments: CreationAttachment[]; useAttachmentImages: boolean; name: string; prompt: string; textMode: "model" | "rules"; textModelId: string; saveDirectory: string; videoResolution: string }];
  open: [project: Pick<Project, "id" | "name">];
  "open-production": [project: Pick<Project, "id" | "name">, canvasId: string];
  "open-created-canvas": [project: Pick<Project, "id" | "name">, canvasId: string, opened: (success: boolean) => void];
  "open-player": [project: Project];
  "open-settings": [category: "text" | "image" | "media"];
}>();

const section = ref<"studio" | "projects" | "assets">("studio");
const projects = ref<Project[]>([]);
const assetCount = ref(0);
const navigationItems = computed(() => [
  { id: 'studio' as const, label: '创作台', icon: IconSparkles, count: undefined },
  { id: 'projects' as const, label: '项目', icon: IconLayoutGrid, count: projects.value.length },
  { id: 'assets' as const, label: '素材库', icon: IconPhoto, count: assetCount.value },
]);
const narrowQuery = window.matchMedia('(max-width: 900px)');
const narrowScreen = ref(narrowQuery.matches);
const narrowExpanded = ref(false);
const savedSidebarCollapsed = ref(false);
const sidebarReady = ref(false);
const sidebarAnimated = ref(false);
const sidebarCollapsed = computed(() => narrowScreen.value ? !narrowExpanded.value : savedSidebarCollapsed.value);
function updateSidebarViewport() {
  sidebarAnimated.value = true;
  narrowScreen.value = narrowQuery.matches;
  narrowExpanded.value = false;
}
function toggleSidebar() {
  sidebarAnimated.value = true;
  moreOpen.value = false;
  if (narrowScreen.value) { narrowExpanded.value = !narrowExpanded.value; return; }
  savedSidebarCollapsed.value = !savedSidebarCollapsed.value;
  void uiStorage.set('h3-home-layout-v1', { version: 1, sidebarCollapsed: savedSidebarCollapsed.value })
    .catch(() => ElMessage.error('侧栏状态保存失败，请重试'));
}
function closeSidebarOnEscape(event: KeyboardEvent) {
  if (event.key === 'Escape') { narrowExpanded.value = false; moreOpen.value = false; }
}
onMounted(async () => {
  narrowQuery.addEventListener('change', updateSidebarViewport);
  window.addEventListener('keydown', closeSidebarOnEscape);
  try { savedSidebarCollapsed.value = (await uiStorage.get('h3-home-layout-v1'))?.sidebarCollapsed ?? false; }
  catch { ElMessage.warning('侧栏状态恢复失败，暂使用默认布局'); }
  finally { sidebarReady.value = true; }
});
onBeforeUnmount(() => {
  narrowQuery.removeEventListener('change', updateSidebarViewport);
  window.removeEventListener('keydown', closeSidebarOnEscape);
});
const workspace = ref<WorkspaceInfo>();
const saveDirectory = computed(() => workspace.value?.root || "");
const workspaceUpdating = ref(false);
let workspaceVersion = 0;
const prompt = ref("");
const attachments = ref<CreationAttachment[]>([]);
const attachmentsRef = ref<InstanceType<typeof creationAttachments>>();
const attachmentsBusy = ref(false);
const useAttachmentImages = ref(true);
const studioReadyState = ref(false);
const draggingAttachments = ref(false);
function dragAttachments(event: DragEvent) {
  if (!event.dataTransfer?.types.includes('Files')) return;
  event.preventDefault();
  if (!creating.value && !imageCreation.value && studioReadyState.value) draggingAttachments.value = true;
}
function leaveAttachments(event: DragEvent) {
  if (!(event.relatedTarget instanceof Node) || !(event.currentTarget as HTMLElement).contains(event.relatedTarget)) draggingAttachments.value = false;
}
function dropAttachments(event: DragEvent) {
  draggingAttachments.value = false;
  if (!event.dataTransfer?.types.includes('Files')) return;
  event.preventDefault();
  if (event.dataTransfer) attachmentsRef.value?.drop(event.dataTransfer);
}
function resetAttachmentDrag() { draggingAttachments.value = false; }
onMounted(() => {
  window.addEventListener('dragend', resetAttachmentDrag);
  window.addEventListener('drop', resetAttachmentDrag);
  window.addEventListener('blur', resetAttachmentDrag);
});
onBeforeUnmount(() => {
  window.removeEventListener('dragend', resetAttachmentDrag);
  window.removeEventListener('drop', resetAttachmentDrag);
  window.removeEventListener('blur', resetAttachmentDrag);
});
const attachmentModelError = computed(() => {
  const count = useAttachmentImages.value ? attachments.value.filter(file => file.kind === 'image').length : 0;
  if (!count || generationType.value === 'agent') return '';
  if (generationType.value === 'video') return textModelSupportsImages(selectedScriptModel.value) ? '' : '当前文字模型不支持识图，请选择支持识图的模型';
  const model = imageModels.value.find(item => item.id === imageModelId.value);
  const route = model?.routes.find(item => item.enabled && item.taskType === 'image');
  return model && route ? referenceError(route.adapterType, model.modelKey, 'image', count) : '请选择支持参考图的生图模型';
});
const textChoice = ref("");
const generationType = ref<'video' | 'image' | 'agent'>('video');
const creationEntry = ref<'conversation' | 'canvas'>('conversation');
const entryReady = ref(false);
const canvasCreation = ref<CanvasCreationInput | null>(null);
const canvasError = ref('');
function persistEntry() { return uiStorage.set('h3-studio-entry-v1', { version: 1, mode: creationEntry.value, creation: canvasCreation.value }); }
function selectCreationEntry(mode: 'conversation' | 'canvas') {
  if (creating.value || !entryReady.value) return;
  modelPopoverRef.value?.hide();
  creationEntry.value = mode;
  void persistEntry().catch(error => { canvasError.value = error.message; ElMessage.error('创作方式保存失败，请重试'); });
}
function onEntryKeydown(event: KeyboardEvent) {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key) || creating.value || !entryReady.value) return;
  event.preventDefault();
  const next = event.key === 'Home' ? 'conversation' : event.key === 'End' ? 'canvas' : creationEntry.value === 'canvas' ? 'conversation' : 'canvas';
  selectCreationEntry(next);
  void nextTick(() => document.getElementById(next + '-entry-tab')?.focus());
}
onMounted(async () => {
  try {
    const saved = await uiStorage.get('h3-studio-entry-v1');
    if (saved) { creationEntry.value = saved.mode; canvasCreation.value = saved.creation; }
    entryReady.value = true;
  } catch (error) { canvasError.value = error instanceof Error ? error.message : '恢复画布创作状态失败，请刷新后重试'; ElMessage.error(canvasError.value); }
});
const creationCopy = computed(() => creationEntry.value === 'canvas' ? {
  headline: '从画布开始创作',
  description: '自由组织文字、图片和视频，让想法在画布中展开。',
  placeholder: '', optimizationHint: '',
} : generationType.value === 'agent' ? { headline: '让想法在画布中成形', description: '说出目标，添加资料，让 Agent 组织素材、分镜并推进制作。', placeholder: '描述你想完成的作品，也可以上传剧本、图片或 JSON……', optimizationHint: '补充作品目标、叙事和限制条件，保留原始需求。' } : generationType.value === 'image' ? {
  headline: '让灵感看得见',
  description: '描述主体、场景与风格，创作你想要的画面。',
  placeholder: '描述你想要的主体、环境和风格……',
  optimizationHint: '根据你的想法，补充构图、光影与风格细节。',
} : {
  headline: '让灵感动起来',
  description: '从一个场景或故事开始，规划分镜，创作你的视频。',
  placeholder: '描述你想拍的场景、动作和镜头……',
  optimizationHint: '根据你的想法，补充动作、镜头与画面细节。',
});
const agentSettings = ref(defaultAgentSettings());
const agentCreation = ref<AgentCreationInput | null>(null);
const modeLabel = computed(() => ({video:'视频生成', image:'图片生成', agent:'Agent 模式'})[generationType.value]);
const creationModeOpen = ref(false);
function selectGenerationType(mode: 'video' | 'image' | 'agent') {
  if (creating.value || imageCreation.value || agentCreation.value) return;
  if (generationType.value !== mode) discardOptimization();
  generationType.value = mode;
}
const imageModels = ref<ModelRecord[]>([]);
const imageModelId = ref('');
const paramsByModel = ref<Record<string, ImageParams>>({});
const imageParams = ref<ImageParams>({ ratio: '1:1', resolution: '720p', count: 1, background: 'auto' });
const videoResolution = ref('720p');
const originalPrompt = ref('');
const suggestion = ref<StudioDraft['suggestion']>(null);
const imageCreation = ref<ImageCreationInput | null>(null);
const optimizing = ref(false);
const optimizationOptions = ref(defaultOptimizationOptions());
const optimizationSettingsOpen = ref(false);
const optimizationError = ref('');
let studioReady = false;
let optimizationId = 0;
const studioDraftId = crypto.randomUUID();
const optimizationContext = () => JSON.stringify({ prompt: prompt.value, model: textChoice.value, type: generationType.value,
  attachments: attachments.value.map(file => file.id), useAttachmentImages: useAttachmentImages.value,
  options: optimizationOptions.value,
  ...(generationType.value === 'image' ? { ratio: imageParams.value.ratio, background: imageParams.value.background } : {}) });
const suggestionStale = computed(() => !!suggestion.value && suggestion.value.context !== optimizationContext());
function persistStudio() {
  return uiStorage.set('h3-studio-draft-v1', { version: 1, draftId: studioDraftId, prompt: prompt.value, generationType: generationType.value, textChoice: textChoice.value,
    attachments: attachments.value, useAttachmentImages: useAttachmentImages.value, agentSettings: agentSettings.value, agentCreation: agentCreation.value,
    imageModelId: imageModelId.value, params: imageParams.value, paramsByModel: paramsByModel.value, videoResolution: videoResolution.value, originalPrompt: originalPrompt.value, suggestion: suggestion.value, creation: imageCreation.value, optimizationOptions: optimizationOptions.value });
}
watch([prompt, attachments, useAttachmentImages, generationType, textChoice, imageModelId, imageParams, videoResolution, originalPrompt, suggestion, imageCreation, optimizationOptions, agentSettings, agentCreation], () => {
  if (imageModelId.value) paramsByModel.value[imageModelId.value] = { ...imageParams.value };
  if (studioReady) void persistStudio().catch(error => { errorMessage.value = error.message; });
}, { deep: true });
async function optimizeDescription() {
  if (optimizing.value || creating.value || imageCreation.value || agentCreation.value || attachmentsBusy.value || !prompt.value.trim()) return;
  const model = generationType.value === 'agent' ? textModels.value.find(m => m.id === agentSettings.value.text) || textModels.value.find(m => m.routes.some(r => r.enabled && ['openai-chat','anthropic-messages'].includes(r.adapterType))) : textModels.value.find(m => m.id === textChoice.value);
  if (useAttachmentImages.value && attachments.value.some(file => file.kind === 'image') && !textModelSupportsImages(model)) return void ElMessage.warning('当前文字模型不支持识图，请更换模型或关闭「使用图片参考」');
  if (!model || !model.routes.some(r => r.enabled && r.taskType === 'text' && ['openai-chat', 'anthropic-messages'].includes(r.adapterType))) {
    ElMessage.warning('请在下方选择支持文本优化的大模型，本地规则与专用分镜服务不能优化描述'); return;
  }
  const id = ++optimizationId; const context = optimizationContext();
  optimizing.value = true; optimizationError.value = ''; suggestion.value = null;
  try {
    const input = { attachmentIds: attachments.value.map(file => file.id), useAttachmentImages: useAttachmentImages.value, prompt: prompt.value.trim(), textModelId: model.id, options: { ...optimizationOptions.value, subjects: [...optimizationOptions.value.subjects] } };
    const result = generationType.value !== 'image'
      ? await optimizeVideoDescription(input)
      : await optimizeImageDescription({ ...input, ratio: imageParams.value.ratio, background: imageParams.value.background });
    if (id === optimizationId) suggestion.value = { ...result, context };
  } catch (error) {
    if (id === optimizationId) {
      optimizationError.value = error instanceof Error ? error.message : '优化失败，请重试';
      ElMessage.error(optimizationError.value);
    }
  }
  finally { if (id === optimizationId) optimizing.value = false; }
}
function adoptSuggestion() {
  if (!suggestion.value || suggestionStale.value || creating.value || imageCreation.value || agentCreation.value) return;
  originalPrompt.value = prompt.value; prompt.value = suggestion.value.prompt; discardOptimization();
}
function discardOptimization() {
  optimizationId++;
  optimizing.value = false;
  suggestion.value = null;
  optimizationError.value = '';
}
function adjustOptimizationProfile() {
  if (!suggestion.value?.optimization) return;
  const profile = suggestion.value.optimization.profile;
  optimizationOptions.value = { ...optimizationOptions.value, ...profile, subjects: [...profile.subjects] };
  optimizationSettingsOpen.value = true;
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
      videoResolution.value = draft.videoResolution || '720p';
      paramsByModel.value = draft.paramsByModel || {};
      optimizationOptions.value = normalizeOptimizationOptions(draft.optimizationOptions);
      agentSettings.value = { ...defaultAgentSettings(), ...draft.agentSettings }; agentCreation.value = draft.agentCreation || null;
      attachments.value = draft.attachments || []; useAttachmentImages.value = draft.useAttachmentImages !== false;
    }
    await loadTextModels(); studioReady = true; studioReadyState.value = true;
  } catch (error) { errorMessage.value = error instanceof Error ? error.message : '恢复草稿失败'; }
  window.addEventListener("model-settings-changed", loadTextModels);
});
onBeforeUnmount(() => window.removeEventListener("model-settings-changed", loadTextModels));
const loading = ref(true);
const creating = ref(false);
const errorMessage = ref("");
const pickerVisible = ref(false);
const pickerMode = ref<"workspace" | "project" | "batch" | "canvas">("workspace");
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
  else if (project.agent) emit('open', project);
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
async function openPicker(mode: "workspace" | "project" | "batch" | "canvas" = "workspace") {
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
  if (pickerMode.value === 'canvas') {
    if (await selectSaveDirectory(path)) await startCanvasCreation();
    return;
  }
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
    return true;
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : "更新工作目录失败");
    return false;
  } finally {
    workspaceVersion++;
    workspaceUpdating.value = false;
  }
}

function openCreateDialog() {
  createNameHint.value = "";
  createVisible.value = true;
}

async function startCanvasCreation() {
  if (creating.value || workspaceUpdating.value || !workspace.value || !entryReady.value) return;
  if (!canvasCreation.value && !saveDirectory.value) { await openPicker('canvas'); return; }
  creating.value = true; canvasError.value = '';
  try {
    if (!canvasCreation.value) {
      const now = new Date();
      const part = (n: number) => String(n).padStart(2, '0');
      const stamp = `${now.getFullYear()}-${part(now.getMonth() + 1)}-${part(now.getDate())} ${part(now.getHours())}${part(now.getMinutes())}${part(now.getSeconds())}`;
      canvasCreation.value = { requestId: crypto.randomUUID(), name: `未命名画布 ${stamp}`, directory: saveDirectory.value };
    }
    await persistEntry();
    const detail = await createCanvasProject(canvasCreation.value);
    const opened = await new Promise<boolean>(resolve => emit('open-created-canvas', detail, detail.firstCanvas.id, resolve));
    if (!opened) { canvasError.value = '画布已创建，但暂时无法打开。点击“重试打开画布”继续，不会重复创建项目。'; return; }
    canvasCreation.value = null;
    await persistEntry();
  } catch (error) {
    const status = (error as { status?: number }).status;
    if (status && status >= 400 && status < 500) { canvasCreation.value = null; await persistEntry().catch(() => undefined); }
    canvasError.value = error instanceof Error ? error.message : '创建画布失败，请重试';
    if (canvasCreation.value) canvasError.value += '；可重试打开同一画布，不会重复创建项目。';
  } finally { creating.value = false; }
}

async function startAgentCreation() {
  if (!prompt.value.trim() && !attachments.value.length && !agentCreation.value) return void ElMessage.warning('请描述需求或添加附件');
  creating.value = true; errorMessage.value = '';
  try {
    await attachmentsRef.value?.flush();
    if (!agentCreation.value) agentCreation.value = { requestId: crypto.randomUUID(), name: prompt.value.trim().slice(0,30) || '附件创作', prompt: prompt.value.trim(), directory: saveDirectory.value, attachmentIds: attachments.value.map(file=>file.id), settings: { ...agentSettings.value, useImages: useAttachmentImages.value } };
    await persistStudio();
    const detail = await agentRequest<ProjectDetail & {firstCanvas: ProjectCanvas}>('/api/agent-projects', agentCreation.value);
    const opened = await new Promise<boolean>(resolve=>emit('open-created-canvas',detail,detail.firstCanvas.id,resolve));
    if (!opened) { errorMessage.value='工程已创建，可重试打开同一画布'; return; }
    agentCreation.value=null; prompt.value=''; attachments.value=[]; originalPrompt.value=''; discardOptimization(); await persistStudio();
  } catch (error) {
    const status=(error as any).status; if(status && status>=400 && status<500)agentCreation.value=null;
    errorMessage.value=(error as Error).message; await persistStudio();
  } finally { creating.value=false; }
}

async function startCreating() {
  if (creationEntry.value !== 'conversation') return;
  if (creating.value || workspaceUpdating.value || !workspace.value) return;
  if (!saveDirectory.value) {
    await openPicker("workspace");
    return;
  }
  const description = prompt.value.trim();
  if (attachmentsBusy.value) return void ElMessage.warning('请等待附件添加完成，失败的附件可重试或移除');
  if (generationType.value === 'agent') { await startAgentCreation(); return; }
  if (attachmentModelError.value) return void ElMessage.warning(attachmentModelError.value);
  if (attachments.value.length && !description) return void ElMessage.warning('请补充一句创作要求，例如：根据附件制作一个广告视频');
  if (generationType.value === 'image') {
    if (!imageCreation.value) {
      if (!description) return void ElMessage.warning('请先描述想生成的图片');
      if (!imageModelId.value) return void emit('open-settings', 'image');
      const error = imageParamsError(imageCapability(imageModels.value.find(m => m.id === imageModelId.value)), imageParams.value);
      if (error) return void ElMessage.warning(error);
      imageCreation.value = { attachmentIds: attachments.value.map(file => file.id), useAttachmentImages: useAttachmentImages.value, requestId: crypto.randomUUID(), prompt: description, modelId: imageModelId.value, directory: saveDirectory.value, params: { ...imageParams.value } };
    }
    creating.value = true; errorMessage.value = '';
    try {
      await persistStudio();
      const detail = await createImageProject(imageCreation.value);
      const opened = await new Promise<boolean>(resolve => emit('open-created-canvas', detail, detail.firstCanvas.id, resolve));
      if (!opened) { errorMessage.value = '项目已创建，但暂时无法打开。请重试打开同一创作。'; return; }
      imageCreation.value = null; prompt.value = ''; attachments.value = []; suggestion.value = null; originalPrompt.value = ''; optimizationId++; optimizing.value = false;
      try { await persistStudio(); }
      catch { ElMessage.warning('项目已创建，但草稿清理失败；退出时会再次保存'); }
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
    emit("create", { attachments: [...attachments.value], useAttachmentImages: useAttachmentImages.value, name: description.slice(0, 40), prompt: description, textMode: textChoice.value === "rules" ? "rules" : "model", textModelId: textChoice.value === "rules" ? "" : textChoice.value, saveDirectory: saveDirectory.value, videoResolution: videoResolution.value });
  } finally {
    creating.value = false;
  }
}

function onProjectCreated(project: ProjectDetail & { firstCanvas: ProjectCanvas }) {
  emit("open", project);
}

async function completeVideoCreation(description: string, ids: string[]) {
  if (prompt.value.trim() !== description.trim() || JSON.stringify(attachments.value.map(file => file.id)) !== JSON.stringify(ids)) return;
  prompt.value = ''; attachments.value = []; originalPrompt.value = ''; discardOptimization();
  await persistStudio();
}
defineExpose({ flushAttachments: async () => { await attachmentsRef.value?.flush(); }, completeVideoCreation });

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
.homeLayout {
  --accent: var(--h3-accent);
  --sidebar-width: 240px;
  position: relative;
  display: grid;
  grid-template-columns: var(--sidebar-width) minmax(0, 1fr);
  width: 100%;
  height: 100dvh;
  overflow: hidden;
  background: var(--h3-bg-page);
  color: var(--h3-text);
}
.homeLayout.sidebarAnimated { transition: grid-template-columns .2s ease; }
.homeLayout.sidebarCollapsed { --sidebar-width: 72px; }
.homeSidebar { grid-column: 1; grid-row: 1; z-index: 5; display: flex; min-width: 0; min-height: 0; flex-direction: column; justify-content: space-between; padding: 22px 12px 16px; border-right: 1px solid var(--h3-border); background: var(--h3-bg-sidebar); }
.sidebarHeader { position: relative; display: flex; align-items: center; height: 38px; margin-bottom: 32px; padding: 0 8px; }
.brandLockup { display: flex; min-width: 0; align-items: center; gap: 10px; overflow: hidden; }
.brandIcon { display: block; width: 32px; height: 28px; flex: 0 0 32px; object-fit: contain; transition: opacity .14s; }
.brandText { display: grid; gap: 5px; overflow: hidden; white-space: nowrap; transition: opacity .14s; }
.brandText strong { font-size: 16px; letter-spacing: .2px; }
.brandText small { color: var(--h3-text-muted); font-size: 8px; letter-spacing: .3px; }
.sidebarToggle { position: absolute; right: 0; top: 3px; display: grid; width: 32px; height: 32px; place-items: center; padding: 0; border: 0; border-radius: 8px; background: transparent; color: var(--h3-text-secondary); cursor: pointer; transition: opacity .14s, background .14s; }
.sidebarToggle:hover { background: var(--h3-surface-hover); color: var(--h3-text); }
.sidebarToggle:focus-visible, .homeSidebar :deep(.navItem:focus-visible), .moreButton:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.sidebarToggle:disabled { cursor: wait; }
.mainNav { display: grid; gap: 6px; }
.homeSidebar :deep(.navItem) { display: flex; width: 100%; min-width: 0; height: 44px; align-items: center; gap: 12px; padding: 0 14px; border: 0; border-radius: 10px; background: transparent; color: var(--h3-text-secondary); font: inherit; font-size: 13px; text-align: left; cursor: pointer; }
.homeSidebar :deep(.navItem:hover) { background: var(--h3-surface-hover); color: var(--h3-text); }
.homeSidebar :deep(.navItem.active) { background: var(--h3-accent-soft); color: var(--h3-text); }
.homeSidebar :deep(.navGlyph) { flex: 0 0 19px; }
.homeSidebar :deep(.navItem.active .navGlyph) { color: var(--accent); }
.homeSidebar :deep(.navLabel) { overflow: hidden; white-space: nowrap; }
.homeSidebar :deep(.navCount) { margin-left: auto; color: var(--h3-text-muted); font-size: 11px; }
.sidebarBottom { display: grid; gap: 10px; padding-top: 24px; color: var(--h3-text-muted); font-size: 11px; }
.workspaceStatus { display: flex; min-width: 0; height: 22px; align-items: center; gap: 9px; padding: 0 14px; }
.connectionDot { width: 6px; height: 6px; flex: 0 0 6px; border-radius: 50%; background: var(--h3-success); }
.connectionDot.inactive { background: var(--h3-border-strong); }
.workspaceName { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.versionLabel { margin-left: auto; color: var(--h3-text-muted); font-size: 10px; }
.moreMenuContainer { position: relative; }
.moreButton { display: flex; width: 100%; height: 40px; align-items: center; gap: 12px; padding: 0 14px; border: 0; border-radius: 9px; background: transparent; color: var(--h3-text-secondary); font-size: 12px; text-align: left; cursor: pointer; }
.moreButton:hover, .moreButton[aria-expanded="true"] { background: var(--h3-surface-hover); color: var(--h3-text); }
.moreMenu { position: absolute; z-index: 20; right: 0; bottom: calc(100% + 8px); left: 0; display: grid; gap: 3px; padding: 7px; border: 1px solid var(--h3-border); border-radius: 10px; background: var(--h3-surface-raised); box-shadow: 0 12px 32px #0006; }
.moreMenu button { display: flex; align-items: center; gap: 10px; min-height: 36px; padding: 0 9px; border: 0; border-radius: 6px; background: transparent; color: var(--h3-text-secondary); font-size: 12px; text-align: left; cursor: pointer; }
.moreMenu button:hover { background: var(--h3-surface-hover); color: var(--accent); }
.sidebarCollapsed .brandText, .sidebarCollapsed :deep(.navLabel), .sidebarCollapsed :deep(.navCount), .sidebarCollapsed .workspaceName, .sidebarCollapsed .versionLabel { display: none; }
.sidebarCollapsed .sidebarToggle { right: 8px; opacity: 0; }
.sidebarCollapsed .sidebarHeader:hover .brandIcon, .sidebarCollapsed .sidebarHeader:has(.sidebarToggle:focus-visible) .brandIcon { opacity: 0; }
.sidebarCollapsed .sidebarHeader:hover .sidebarToggle, .sidebarCollapsed .sidebarHeader:has(.sidebarToggle:focus-visible) .sidebarToggle { opacity: 1; }
.sidebarCollapsed .workspaceStatus { justify-content: center; padding: 0; }
.sidebarCollapsed .moreMenu { right: auto; left: 54px; bottom: 0; width: 156px; }
@media (hover: none), (any-pointer: coarse) {
  .sidebarCollapsed .brandIcon { opacity: 0; }
  .sidebarCollapsed .sidebarToggle { opacity: 1; }
}
.sidebarBackdrop { position: absolute; z-index: 4; inset: 0; border: 0; background: #0006; cursor: pointer; }
.homeMain { grid-column: 2; grid-row: 1; container: homeContent / inline-size; display: flex; min-width: 0; flex-direction: column; overflow: auto; scrollbar-gutter: stable; background: var(--h3-bg-page); }
.homeTopbar { position: sticky; top: 0; z-index: 2; display: flex; min-height: 58px; flex: 0 0 58px; align-items: center; justify-content: space-between; gap: 12px; padding: 0 28px; border-bottom: 1px solid var(--h3-border); background: color-mix(in srgb, var(--h3-bg-page) 92%, transparent); backdrop-filter: blur(12px); color: var(--h3-text-secondary); font-size: 12px; }
.topbarActions { display: flex; align-items: center; gap: 12px; }
.localBadge { display: flex; align-items: center; gap: 7px; color: var(--h3-text-muted); font-size: 11px; }
.localBadge i { width: 6px; height: 6px; border-radius: 50%; background: var(--h3-success); }

.studioPage, .projectsPage { width: 100%; max-width: 1008px; margin: 0 auto; padding: 56px 24px 28px; }
.projectsPage { padding-top: 36px; }
.heroSection { width: 100%; margin-bottom: 44px; }
.heroSection h1 { margin: 0 0 12px; color: var(--h3-text); font-size: 32px; font-weight: 600; line-height: 1.3; letter-spacing: .5px; text-align: center; }
.heroCopy { margin: 0 0 28px; color: var(--h3-text-secondary); font-size: 13px; line-height: 24px; text-align: center; }
.creationEntryTabs{position:relative;isolation:isolate;display:flex;justify-content:center;gap:4px;margin:0 auto 18px;padding:4px;width:fit-content;border:1px solid var(--h3-border);border-radius:11px;background:var(--h3-surface)}
.creationEntryIndicator{position:absolute;z-index:-1;top:4px;bottom:4px;left:4px;width:calc((100% - 12px)/2);overflow:hidden;border:1px solid color-mix(in srgb,var(--h3-accent) 20%,transparent);border-radius:8px;background:linear-gradient(115deg,color-mix(in srgb,var(--h3-accent) 15%,var(--h3-surface-hover)),var(--h3-accent-soft) 54%,color-mix(in srgb,var(--h3-accent) 10%,var(--h3-surface-hover)));box-shadow:0 2px 8px #0002;transition:transform .38s cubic-bezier(.2,.8,.2,1)}
.creationEntryIndicator::after{position:absolute;top:-40%;bottom:-40%;left:-45%;width:35%;content:"";background:linear-gradient(90deg,transparent,#ffffff18,transparent);transform:skewX(-20deg);transition:left .38s cubic-bezier(.2,.8,.2,1)}
.canvasSelected .creationEntryIndicator{transform:translateX(calc(100% + 4px))}.canvasSelected .creationEntryIndicator::after{left:110%}
.creationEntryTabs button{position:relative;z-index:1;min-width:110px;padding:9px 16px;border:0;border-radius:8px;background:transparent;color:var(--h3-text-secondary);font:inherit;font-size:13px;cursor:pointer;transition:color .2s ease}
.creationEntryTabs button[aria-selected="true"]{color:var(--h3-text)}.creationEntryTabs button:hover:not(:disabled){color:var(--h3-text)}
.creationEntryTabs button:focus-visible{outline:2px solid var(--accent);outline-offset:2px}.creationEntryTabs button:disabled{opacity:.5;cursor:wait}
@media(prefers-reduced-motion:reduce){.creationEntryIndicator,.creationEntryIndicator::after,.creationEntryTabs button{transition:none}}
.promptComposer { position: relative; min-width: 0; padding: 18px 18px 12px; border: 1px solid var(--h3-border); border-radius: 18px; background: var(--h3-surface-raised); box-shadow: 0 8px 24px #00000014; cursor: text; transition: border-color .18s, box-shadow .18s; }
.attachmentButton { display: grid; width: 30px; height: 30px; flex-shrink: 0; place-items: center; border: 0; border-radius: 7px; background: transparent; color: var(--h3-text-secondary); cursor: pointer; }
.attachmentButton:hover { background: var(--h3-surface-hover); color: var(--h3-text); }
.attachmentButton:disabled { opacity: .45; cursor: default; }
.attachmentButton:focus-visible { outline: 2px solid var(--h3-accent); outline-offset: 2px; }
.attachmentDropOverlay { position: absolute; inset: 0; z-index: 5; display: grid; place-items: center; padding: 20px; border: 1px dashed var(--h3-accent); border-radius: inherit; background: color-mix(in srgb, var(--h3-surface-raised) 94%, transparent); color: var(--h3-text); font-size: 14px; pointer-events: none; }
.attachmentModelHint { position:absolute; z-index:1; top:54px; left:18px; right:18px; margin:0; color:var(--h3-warning); font-size:11px; line-height:1.4; pointer-events:none; }
.promptComposer:focus-within { border-color: var(--h3-accent-border); box-shadow: 0 0 0 3px color-mix(in srgb, var(--h3-accent) 4%, transparent), 0 8px 24px #00000014; }
.promptComposer textarea { display: block; width: 100%; min-height: 88px; padding: 0; border: 0; outline: none; background: transparent; color: var(--h3-text); font: inherit; font-size: 14px; line-height: 1.8; resize: none; }
.promptComposer :deep(.creationAttachments.compact) { position:absolute; top:12px; left:18px; width:calc(100% - 36px); }
.promptComposer textarea.withAttachments { height:88px; min-height:88px; padding-top:42px; box-sizing:border-box; }
.promptComposer textarea::placeholder { color: var(--h3-text-muted); }
.promptFooter { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px 16px; margin-top: 14px; }
.promptTools { display: flex; min-width: 0; max-width: 100%; flex-wrap: wrap; align-items: center; gap: 8px; }
.workspaceControl { display: flex; min-width: 0; align-items: center; }
.workspaceChip { display: flex; max-width: 144px; min-width: 0; align-items: center; gap: 7px; height: 32px; padding: 0 10px; border: 1px solid var(--h3-border); border-radius: 999px; background: var(--h3-surface-raised); color: var(--h3-text-secondary); font-size: 11px; cursor: pointer; }
.workspaceControl.selected .workspaceChip { border-right: 0; border-radius: 999px 0 0 999px; }
.workspaceClear { display: grid; flex-shrink: 0; width: 25px; height: 32px; place-items: center; padding: 0 4px 0 2px; border: 1px solid var(--h3-border); border-left: 0; border-radius: 0 999px 999px 0; background: var(--h3-surface-raised); color: var(--h3-text-secondary); cursor: pointer; }
.workspaceClear:hover { background: var(--h3-surface-hover); color: var(--h3-text); }
.workspaceChip:disabled, .workspaceClear:disabled { opacity: .55; cursor: not-allowed; }
.workspaceChip:hover { color: var(--h3-text); }
.workspaceChip span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.workspaceChip svg { flex-shrink: 0; }
.optimizationActions { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.optimizationActions button { height: 32px; padding: 0 8px; border: 0; border-radius: 8px; background: transparent; color: var(--h3-text-secondary); cursor: pointer; font: inherit; font-size: 11px; white-space: nowrap; }
.optimizationActions button:not(:disabled):hover { background: var(--h3-surface-hover); color: var(--h3-text); }
.optimizationActions button:disabled, .promptSuggestion button:disabled { opacity: .45; cursor: default; }
.promptSuggestion { margin: 8px 0 16px; padding: 14px; border: 1px solid var(--h3-border); border-radius: 12px; background: var(--h3-surface-raised); }
.promptSuggestion small { color: var(--h3-text-secondary); font-size: 11px; }
.optimizationProfile { margin-top: 10px; color: var(--h3-text); font-size: 12px; line-height: 1.6; }
.optimizationSummary { padding-left: 18px; color: var(--h3-text-secondary); font-size: 12px; line-height: 1.7; }
.optimizationError { margin: 8px 0; color: var(--h3-danger); font-size: 12px; line-height: 1.6; overflow-wrap: anywhere; }
.promptSuggestion p { white-space: pre-wrap; overflow-wrap: anywhere; max-height: 200px; overflow: auto; font-size: 13px; line-height: 1.7; }
.promptSuggestion button { margin-right: 8px; padding: 7px 12px; border: 1px solid var(--h3-border); border-radius: 8px; background: var(--h3-surface-hover); color: var(--h3-accent); cursor: pointer; font: inherit; font-size: 12px; }
.promptActions { display: flex; min-width: 0; max-width: 100%; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 8px; margin-left: auto; }
.promptMeta { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 6px 12px; margin: 10px 2px 0; color: var(--h3-text-muted); font-size: 10px; line-height: 18px; }
.createButton { display: inline-flex; align-items: center; gap: 12px; height: 40px; padding: 0 16px; border: 0; border-radius: 9px; background: var(--accent); color: var(--h3-accent-ink); font-size: 13px; font-weight: 600; cursor: pointer; }
.createButton b { font-size: 14px; }
.createButton:disabled { opacity: .55; cursor: wait; }
.createButton.promptSubmit { flex-shrink: 0; justify-content: center; height: 32px; padding: 0 6px 0 13px; border: 1px solid color-mix(in srgb, var(--h3-accent) 40%, transparent); border-radius: 999px; gap: 8px; font-size: 12px; line-height: 1; white-space: nowrap; transition: background .15s, box-shadow .15s; }
.createButton.promptSubmit:not(:disabled):hover { background: var(--h3-accent-hover); box-shadow: 0 0 0 3px color-mix(in srgb, var(--h3-accent) 8%, transparent); }
.createButton:focus-visible, .optimizationActions button:focus-visible, .workspaceChip:focus-visible, .workspaceClear:focus-visible { outline: 2px solid color-mix(in srgb, var(--h3-accent) 60%, transparent); outline-offset: 3px; }
.keyHint { display: grid; flex-shrink: 0; width: 20px; height: 20px; place-items: center; border-radius: 50%; background: var(--h3-accent-ink); color: var(--h3-accent); font-size: 11px; font-weight: 500; }
.modelPill { display: inline-flex; min-width: 0; max-width: 180px; align-items: center; gap: 7px; height: 32px; padding: 0 10px; border: 1px solid var(--h3-border); border-radius: 999px; background: var(--h3-surface-raised); color: var(--h3-text-secondary); font-size: 11px; cursor: pointer; }
.modelPillText { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.modelPill svg { flex-shrink: 0; }
.modelPill:hover { border-color: var(--h3-border-strong); color: var(--h3-text); }
/* Dropdown clones its trigger slot; style through the stable parent scope. */
.promptActions :deep(.creationModeButton), .promptActions :deep(.imageSummary) { appearance: none; display: inline-flex; flex-shrink: 0; align-items: center; justify-content: center; gap: 6px; height: 32px; min-height: 32px; padding: 0 10px; border: 1px solid var(--h3-border); border-radius: 999px; background: var(--h3-surface-raised); color: var(--h3-text-secondary); font: inherit; font-size: 11px; font-weight: 400; line-height: 1; white-space: nowrap; cursor: pointer; transition: background .15s, border-color .15s; }
.promptActions :deep(.creationModeButton:hover), .promptActions :deep(.creationModeButton.is-open), .promptActions :deep(.imageSummary:hover) { border-color: var(--h3-border-strong); background: var(--h3-surface-hover); color: var(--h3-text); }
.promptActions :deep(.creationModeButton:focus-visible), .modelPill:focus-visible { outline: 2px solid color-mix(in srgb, var(--h3-accent) 60%, transparent); outline-offset: 2px; }
.promptActions :deep(.creationModeButton:disabled) { opacity: .5; cursor: not-allowed; }
.promptActions :deep(.creationModeButton > svg) { flex-shrink: 0; }
.promptActions :deep(.creationModeChevron) { margin-left: 1px; color: var(--h3-text-muted); transition: transform .15s; }
.promptActions :deep(.creationModeButton.is-open .creationModeChevron) { transform: rotate(180deg); }
.modelDot { width: 6px; height: 6px; flex: 0 0 auto; border-radius: 50%; background: var(--h3-success); }
.modelDot.remote { background: var(--h3-info); }
.modelPanel { display: grid; gap: 12px; padding: 14px; }
.modelPanelHead strong { display: block; color: var(--h3-text); font-size: 12px; font-weight: 600; }
.modelPanelHead p { margin: 4px 0 0; color: var(--h3-text-muted); font-size: 11px; line-height: 1.6; }
.modelList { display: grid; gap: 3px; max-height: 236px; overflow: auto; }
.modelOption { display: flex; align-items: center; justify-content: space-between; gap: 10px; width: 100%; padding: 8px 9px; border: 1px solid transparent; border-radius: 8px; background: transparent; color: var(--h3-text-secondary); text-align: left; cursor: pointer; }
.modelOption:hover { background: var(--h3-surface-hover); }
.modelOption.active { border-color: color-mix(in srgb, var(--h3-accent) 25%, transparent); background: color-mix(in srgb, var(--h3-accent) 5%, transparent); }
.optionText { display: flex; min-width: 0; align-items: center; gap: 8px; }
.optionName { overflow: hidden; font-size: 12px; text-overflow: ellipsis; white-space: nowrap; }
.optionTag { flex: 0 0 auto; padding: 1px 6px; border-radius: 4px; background: color-mix(in srgb, var(--h3-text) 6%, transparent); color: var(--h3-text-muted); font-size: 9.5px; }
.optionCheck { flex: 0 0 auto; color: var(--accent); font-size: 12px; }
.modelEmpty { padding: 6px 2px; color: var(--h3-text-muted); font-size: 11px; }
.modelPanelFoot { margin: 0; padding-top: 9px; border-top: 1px solid var(--h3-border); color: var(--h3-text-secondary); font-size: 10px; }
.errorMessage { margin: 12px 2px 0; color: var(--h3-danger); font-size: 12px; }

.sectionHeading { display: flex; align-items: center; justify-content: space-between; gap: 16px; margin-bottom: 18px; }
.sectionHeading h1, .sectionHeading h2 { margin: 0; color: var(--h3-text); font-size: 18px; font-weight: 600; }
.sectionHeading h1 { font-size: 24px; }
.sectionHeading p { margin: 8px 0 0; color: var(--h3-text-secondary); font-size: 12px; }
.workspacePath { overflow: hidden; max-width: 48vw; text-overflow: ellipsis; white-space: nowrap; }
.textButton { display: inline-flex; align-items: center; gap: 8px; padding: 0; border: 0; background: transparent; color: var(--h3-text-secondary); font-size: 12px; white-space: nowrap; cursor: pointer; }
.textButton:hover { color: var(--h3-accent); }
.sectionActions { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 12px; }
.projectGrid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 20px 16px; }
.newProjectCard, .firstProjectCard { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 9px; min-height: 210px; padding: 20px; border: 1px dashed var(--h3-border); border-radius: 14px; background: var(--h3-surface); color: var(--h3-text-secondary); cursor: pointer; }
.newProjectCard:hover, .firstProjectCard:hover { border-color: var(--h3-accent-border); background: var(--h3-surface-hover); color: var(--h3-text); }
.newProjectIcon { display: grid; width: 36px; height: 36px; margin-bottom: 3px; place-items: center; border: 1px solid var(--h3-border-strong); border-radius: 10px; color: var(--h3-text-secondary); font-size: 18px; }
.newProjectCard strong, .firstProjectCard strong { font-size: 13px; font-weight: 500; }
.newProjectCard > span:last-child, .firstProjectCard > span:last-child { color: var(--h3-text-muted); font-size: 11px; }
.firstProjectCard { width: 100%; min-height: 180px; }
.projectLoading { padding: 40px 0; color: var(--h3-text-secondary); font-size: 12px; }
.emptyProjects { display: flex; flex-direction: column; align-items: center; gap: 12px; padding: 70px 0; text-align: center; }
.emptyOrbit { display: grid; width: 48px; height: 48px; place-items: center; border: 1px dashed var(--h3-border-strong); border-radius: 50%; color: var(--h3-text-secondary); }
.emptyProjects strong { font-size: 16px; }
.emptyProjects p { margin: 0 0 8px; color: var(--h3-text-secondary); font-size: 12px; }
.homeFooter { display: flex; width: 100%; max-width: 1008px; justify-content: space-between; gap: 16px; margin: auto auto 0; padding: 32px 24px 24px; color: var(--h3-text-muted); font-size: 9px; letter-spacing: 1px; }

@media (max-width: 900px) {
  .homeLayout { grid-template-columns: 72px minmax(0, 1fr); }
  .sidebarOverlay .homeSidebar { position: absolute; inset: 0 auto 0 0; width: 240px; box-shadow: 12px 0 40px #0005; }
}
@container homeContent (max-width: 880px) {
  .studioPage { padding-top: 36px; }
  .projectGrid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .promptActions { flex-basis: 100%; }
  .heroSection { margin-bottom: 32px; }
}
@container homeContent (max-width: 520px) {
  .studioPage, .projectsPage { padding: 28px 16px 20px; }
  .homeTopbar { padding: 0 16px; }
  .localBadge { display: none; }
  .heroSection h1 { font-size: 26px; }
  .heroCopy { min-height: 48px; margin-bottom: 20px; font-size: 12px; }
  .promptComposer { padding: 14px 12px 10px; }
  .promptComposer :deep(.creationAttachments.compact) { top:8px; left:12px; width:calc(100% - 24px); }
  .attachmentModelHint { top:48px; left:12px; right:12px; }
  .promptTools { gap: 6px; }
  .workspaceChip { max-width: 124px; }
  .promptMeta { flex-direction: column; align-items: flex-start; }
  .projectGrid { grid-template-columns: 1fr; }
  .sectionHeading { align-items: flex-start; flex-wrap: wrap; }
  .sectionActions { justify-content: flex-start; }
  .homeFooter { padding: 24px 16px; font-size: 8px; letter-spacing: 0; }
}
@media (prefers-reduced-motion: reduce) {
  .homeLayout.sidebarAnimated, .brandIcon, .brandText, .sidebarToggle, .promptComposer { transition: none; }
}
</style>

<style>
/* 脚本模型浮层由 Element Plus 渲染，选择器写在全局作用域，避免 popper 被 teleport 后拿不到 scoped 样式。 */
.modelPopover.el-popover.el-popper { max-width: calc(100vw - 24px); padding: 0; border: 1px solid var(--h3-border); border-radius: 12px; background: var(--h3-surface); box-shadow: 0 18px 40px -18px #000000cc; color: var(--h3-text); }
.modelPopover .el-popper__arrow::before { background: var(--h3-surface); border-color: var(--h3-border); }
.creationModeDropdown.el-popper { padding: 0; overflow: hidden; border: 1px solid var(--h3-border); border-radius: 12px; background: var(--h3-surface-raised); box-shadow: 0 10px 28px #0005; }
.creationModeDropdown .el-dropdown-menu { min-width: 172px; padding: 6px; background: transparent; }
.creationModeHeading { padding: 6px 9px 8px; color: var(--h3-text-muted); font-size: 11px; font-weight: 500; line-height: 18px; list-style: none; }
.creationModeDropdown .creationModeOption { display: flex; align-items: center; gap: 10px; min-height: 38px; padding: 0 9px; border-radius: 7px; color: var(--h3-text); font-size: 13px; font-weight: 500; line-height: 20px; }
.creationModeDropdown .creationModeOption + .creationModeOption { margin-top: 3px; }
.creationModeDropdown .creationModeOption.selected { background: var(--h3-surface-hover); color: var(--h3-text); }
.creationModeDropdown .creationModeOption:not(.is-disabled):hover, .creationModeDropdown .creationModeOption:not(.is-disabled):focus { background: var(--h3-surface-hover); color: var(--h3-text); }
.creationModeOption > svg { flex-shrink: 0; }
.creationModeCheck { margin-left: auto; color: var(--h3-text); }
</style>
