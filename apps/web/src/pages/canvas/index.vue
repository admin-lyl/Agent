<template>
  <div class="canvasPage" :inert="leaving">
    <header class="canvasTopbar">
      <div class="canvasUtilityPill">
        <button class="backButton" type="button" :title="`返回${backLabel}`" :aria-label="`返回${backLabel}`"
                @click="leaveCanvas">
          <IconArrowLeft :size="18"/>
          <span class="visuallyHidden">{{ backLabel }}</span>
        </button>
        <button class="settingsButton" type="button" title="模型设置" aria-label="模型设置"
                @click="openModelSetup('text')">
          <IconSettings :size="18"/>
        </button>
      </div>
      <div class="canvasIdentityPill">
        <span class="projectName" :title="projectName">{{ projectName }}</span>
        <span class="projectSeparator" aria-hidden="true"/>
        <input v-model="nameDraft" class="canvasName" aria-label="画布名称" spellcheck="false" @blur="commitName"
               @keydown.enter.prevent="commitName" @keydown.stop/>
        <span class="saveState" :class="saveStatus" :title="saveLabel" role="status"><span
            class="visuallyHidden">{{ saveLabel }}</span></span>
      </div>
    </header>
    <div class="canvasViewSwitcher" role="group" aria-label="工作区视图">
      <button type="button" :class="{ active: activeView === 'canvas' }" :aria-pressed="activeView === 'canvas'"
              @click="activeView = 'canvas'">
        <IconVector :size="15"/>
        画布
      </button>
      <button type="button" :class="{ active: activeView === 'document' }" :aria-pressed="activeView === 'document'"
              @click="activeView = 'document'">
        <IconFileText :size="15"/>
        项目文件
      </button>
    </div>

    <div
        ref="workspace"
        class="canvasWorkspace"
        :class="{ edgesHidden: !showEdges, handMode: handModeActive, agentOpen: agentVisible, sceneFocused: !!focusedSceneId }"
        @dblclick.capture="onCanvasDblClick"
        @dragover.prevent
        @drop="onDrop">
      <nodeComposer ref="composerRef" :visible="composerVisible && composerPositionReady" :title="composerTitle"
                    :target-id="composerTarget" :toolbar-target="composerExtrasTarget"
                    :position="composerPosition" :toolbar-position="composerToolbarPosition" :prompt-visible="composerHasPrompt"/>
      <VueFlow
          v-show="activeView === 'canvas'"
          :id="flowId"
          v-model:nodes="nodes"
          v-model:edges="edges"
          :node-types="nodeTypes"
          :edge-types="edgeTypes"
          :default-edge-options="defaultEdgeOptions"
          :snap-to-grid="snapEnabled"
          :snap-grid="[16, 16]"
          :min-zoom="0.1"
          :max-zoom="4"
          :pan-on-drag="panOnDrag"
          :pan-activation-key-code="tool === 'move' ? 'Control' : null"
          :selection-on-drag="!handModeActive"
          :selection-key-code="selectionKeyCode"
          :multi-selection-key-code="'Shift'"
          :nodes-draggable="!handModeActive"
          :delete-key-code="null"
          :zoom-on-scroll="true"
          :pan-on-scroll="false"
          :zoom-on-double-click="false"
          :prevent-scrolling="true"
          :connection-mode="ConnectionMode.Strict"
          :selection-mode="SelectionMode.Partial"
          :elevate-nodes-on-select="true"
          :elevate-edges-on-select="false"
          :select-nodes-on-drag="false"
          :nodes-focusable="false"
          :edges-focusable="false"
          :edges-updatable="false"
          :disable-keyboard-a11y="true"
          @connect="onConnect">
        <Background :gap="16" pattern-color="#303030"/>
        <canvasControls
            v-model:tool="tool"
            v-model:snap-enabled="snapEnabled"
            v-model:show-edges="showEdges"
            @arrange="arrangeCanvas"
            @compact="compactCanvas"
            @add="openToolbarAddMenu"
            @search="searchRef?.open()"
            @upload="pickUpload">
          <template #library>
            <el-tooltip content="素材库" placement="top" :show-arrow="false" :hide-after="0">
              <el-button class="toolButton" text aria-label="素材库" :aria-pressed="assetsVisible" :icon="IconFolders"
                         :type="assetsVisible ? 'primary' : 'default'" @click="toggleAssets"/>
            </el-tooltip>
          </template>
          <template #actions>
            <generationTaskButton icon-only/>
            <el-tooltip content="撤销（Ctrl+Z）" placement="top" :show-arrow="false" :hide-after="0">
              <el-button class="toolButton" text aria-label="撤销" :icon="IconArrowBackUp"
                         :disabled="!history.canUndo.value" @click="undo"/>
            </el-tooltip>
            <el-tooltip content="重做（Ctrl+Shift+Z）" placement="top" :show-arrow="false" :hide-after="0">
              <el-button class="toolButton" text aria-label="重做" :icon="IconArrowForwardUp"
                         :disabled="!history.canRedo.value" @click="redo"/>
            </el-tooltip>
            <el-tooltip content="保存（Ctrl+S）" placement="top" :show-arrow="false" :hide-after="0">
              <el-button class="toolButton" text aria-label="保存" :icon="IconDeviceFloppy" :loading="saving"
                         @click="save(true)"/>
            </el-tooltip>
            <el-dropdown trigger="click" placement="top" @command="onCanvasCommand">
              <el-button class="toolButton canvasSwitcher" text :icon="IconLayoutGrid" :loading="loadingCanvases"
                         title="切换画布" aria-label="切换画布"/>
              <template #dropdown>
                <el-dropdown-menu class="canvasDropdown">
                  <el-dropdown-item v-for="item in projectCanvases" :key="item.id" :command="item.id"
                                    :disabled="item.id === canvasId">
                    <span class="canvasDropdownItem"><span>{{ item.name }}</span><small
                        v-if="production?.canvasId === item.id">制作中</small><small
                        v-else-if="item.id === canvasId">当前</small></span>
                  </el-dropdown-item>
                  <el-dropdown-item divided command="__create__">
                    <IconPlus :size="14"/>
                    新建画布
                  </el-dropdown-item>
                  <el-dropdown-item v-if="projectCanvases.length > 1 && !documentMeta.agentProject" command="__delete__"
                                    class="deleteCanvasCommand">删除当前画布
                  </el-dropdown-item>
                </el-dropdown-menu>
              </template>
            </el-dropdown>
          </template>
          <template #assistant>
            <toonflowAgentButton v-if="!agentVisible" @open="agentVisible = true"/>
          </template>
        </canvasControls>
        <nav v-if="agentSections.length && activeView === 'canvas'" class="agentCanvasNav nodrag nopan nowheel"
             aria-label="工程画布分类" @pointerdown.stop @wheel.stop>
          <strong>工程分类</strong>
          <button type="button" :aria-pressed="onlyProblemNodes" @click="onlyProblemNodes = !onlyProblemNodes">
            {{ onlyProblemNodes ? '显示全部' : '只看失败 / 待更新' }}
          </button>
          <button v-for="section in agentSections" :key="section.id" type="button"
                  :class="{ focused: focusedSceneId === section.id }" @click="focusAgentSection(section.id)">
            <span>{{ section.label }}</span><small>{{ section.count }} 项</small>
          </button>
          <button v-if="focusedSceneId" type="button" @click="focusedSceneId = ''">取消场景聚焦</button>
        </nav>
        <canvasEmpty v-if="loaded && !nodes.length && !loading" @create="createAtCenter"/>
        <div v-if="alignmentGuides.vertical !== undefined || alignmentGuides.horizontal !== undefined" class="alignmentGuides" aria-hidden="true">
          <span v-if="alignmentGuides.vertical !== undefined" class="alignmentGuide vertical" :style="{left: alignmentGuides.vertical + 'px'}"/>
          <span v-if="alignmentGuides.horizontal !== undefined" class="alignmentGuide horizontal" :style="{top: alignmentGuides.horizontal + 'px'}"/>
        </div>
        <selectionToolbar
            :assistant-open="agentVisible"
            @duplicate="duplicateSelection"
            @copy="copySelection"
            @save-asset="saveNodesToAssets(selectedIds())"
            @group="groupSelection"
            @ungroup="ungroupSelection"
            @delete="deleteSelection"
            @arrange="(mode) => arrangeSelection(flow, mode)"/>
        <selectionHandle @release="connectSelection"/>
        <addNodeMenu
            :visible="addMenu.visible"
            :x="addMenu.x"
            :y="addMenu.y"
            :items="addMenu.items"
            @select="createFromMenu"
            @upload="pickUpload"
            @close="closeAddMenu"/>
        <nodeSearch ref="searchRef"/>
      </VueFlow>
      <projectFiles v-if="activeView === 'document'" :project-id="projectId" :project-name="projectName"
                    :canvas-id="canvasId" :canvas-name="nameDraft" :nodes="nodes" :agent-open="agentVisible"
                    @locate="locateProjectFile" @reference="addProjectReference" @changed="projectFilesChanged"/>
      <div v-if="activeView === 'document' && !agentVisible" class="documentAgentLauncher">
        <toonflowAgentButton standalone @open="agentVisible = true"/>
      </div>

      <div v-if="loading" class="canvasLoading">
        <span class="spinner" aria-hidden="true"/>
        <span>正在打开画布…</span>
      </div>
      <div v-if="loadError" class="canvasError" role="alert">
        <strong>画布打开失败</strong>
        <span>{{ loadError }}</span>
        <el-button size="small" @click="leaveCanvas">返回创作台</el-button>
      </div>
      <div v-if="canvasSaveError" class="canvasError" role="alert">
        <strong>画布保存未完成，草稿已保留</strong>
        <span>{{ canvasSaveError }}</span>
        <el-button size="small" :disabled="saving" @click="retryCanvasSave">重试保存</el-button>
        <el-button size="small" @click="exportCanvasDraft">下载草稿</el-button>
        <el-button size="small" :disabled="saving" @click="loadLatestCanvas">保留草稿并载入最新版本</el-button>
      </div>
      <div v-else-if="recoveredCanvasDraft" class="canvasDraftNotice" role="status">
        <div class="canvasDraftNoticeContent">
          <strong>发现上次未保存的画布草稿</strong>
          <span>已打开磁盘最新版本，可以继续编辑。旧草稿仍保留，可下载核对。</span>
          <div class="canvasDraftNoticeActions">
            <el-button size="small" @click="downloadRecoveredCanvasDraft">下载上次草稿</el-button>
            <el-button size="small" @click="dismissRecoveredCanvasDraft">继续编辑</el-button>
          </div>
        </div>
      </div>

      <canvasContextMenu
          :visible="ctxMenu.visible"
          :x="ctxMenu.x"
          :y="ctxMenu.y"
          :items="ctxMenu.items"
          @select="onContextSelect"
          @close="closeContextMenu"/>

      <el-button
          v-if="edgeMenu"
          class="edgeDisconnect"
          type="danger"
          circle
          :icon="IconUnlink"
          :style="{ left: `${edgeMenu.x}px`, top: `${edgeMenu.y}px` }"
          title="断开连接"
          aria-label="断开连接"
          @click="disconnectEdge"/>

      <creationAssistant v-if="agentVisible" ref="assistantPanel" id="agentPanel" :project-id="projectId"
                         :canvas-id="canvasId"
                         :canvas-name="nameDraft" :selected-shot="selectedAssistantShot" :shot-ids="assistantShotIds"
                         :selection-count="assistantSelectionCount" :load-error="agentError"
                         @retry="initializeAssistant" @close="agentVisible = false"/>

      <assetLibrary
          v-if="assetsVisible"
          ref="assetLibraryRef"
          :visible="assetsVisible"
          @close="assetsVisible = false"
          @insert="insertAsset"
          @insert-many="insertAssets"
          @pick="onAssetPicked"
          @pick-cancel="finishAssetPick(undefined)"/>

      <input ref="uploadInput" class="hiddenInput" type="file" multiple accept="image/*,video/*"
             @change="onUploadChange"/>
      <imageTools v-if="editingImage" :source-id="editingImage.id" :source-url="editingImage.url" :initial-mode="editingImage.mode"
                  @close="editingImage = undefined" @apply="applyImageEdit"/>
    </div>
  </div>
</template>

<script setup lang="ts">
import {computed, markRaw, nextTick, onBeforeUnmount, onMounted, provide, reactive, ref, watch} from "vue";
import {
  ConnectionMode,
  SelectionMode,
  VueFlow,
  getRectOfNodes,
  useVueFlow,
  type Connection,
  type EdgeMouseEvent,
  type GraphEdge,
  type GraphNode,
} from "@vue-flow/core";
import {Background} from "@vue-flow/background";
import {ElMessage, ElMessageBox} from "element-plus";
import {
  IconArrowBackUp,
  IconArrowForwardUp,
  IconArrowLeft,
  IconDeviceFloppy,
  IconFileText,
  IconFolders,
  IconLayoutGrid,
  IconPlus,
  IconSettings,
  IconUnlink,
  IconVector,
} from "@tabler/icons-vue";
import canvasControls from "./components/canvasControls.vue";
import projectFiles from "./components/projectFiles.vue";
import type {ProjectFileEntry, ProjectFileLocation} from "../../api/projectFiles";
import {projectFileDrafts} from "./projectFileDrafts";
import generationTaskButton from "../../components/generation/generationTaskButton.vue";
import canvasEmpty from "./components/canvasEmpty.vue";
import selectionToolbar from "./components/selectionToolbar.vue";
import nodeComposer from './components/nodeComposer.vue';
import {canvasComposerKey} from './composerContext';
import {hasVisibleCanvasOverlay} from './canvasOverlay';
import selectionHandle from './components/selectionHandle.vue';
import imageTools, {type ImageEditResult} from './components/imageTools.vue';
import addNodeMenu from "./components/addNodeMenu.vue";
import canvasContextMenu, {type ContextMenuItem} from "./components/contextMenu.vue";
import nodeSearch from "./components/nodeSearch.vue";
import creationAssistant from './agent/creationAssistant.vue';
import {readAssistantUi, updateAssistantUi} from './agent/assistantUi';
import toonflowAgentButton from './agent/toonflowAgentButton.vue';
import {agentContextKey} from './agent/agentContext';
import {
  sendAgentCommand,
  addAgentNodeReference,
  addAgentFileReference,
  markAgentReferenceMissing,
  moveAgentReference,
  createAgentConversation,
  renameAgentConversation
} from '../../api/agent';
import {agentControlTarget, type AgentControlTarget} from '@h3-video/shared/agentControl';
import {agentNodeId, agentRunning, type AgentState} from '@h3-video/shared/agentProject';
import {agentVisibility, agentLayoutVersion, planAgentLayout, type LayoutNode} from '@h3-video/shared/agentLayout';
import {agentLayoutContextKey} from './agent/layoutContext';
import assetLibrary from "./components/assetLibrary.vue";
import {
  assetDragType,
  assetIdentityFromUrl,
  assetKind,
  assetReadUrl,
  copyAssetToProject,
  type AssetEntry,
  type AssetKind,
} from "../../api/assets";
import {nodeTypes} from "./nodeTypes";
import {edgeTypes} from "./edgeTypes";
import {isDerivedEdge, validateConnection} from '@h3-video/shared/canvasContract';
import {
  filterTargets,
  findPort,
  menuSpecs,
  nodeHandles,
  specOf,
  type H3NodeData,
  type MenuSpec,
  type NodeType,
} from "./nodeSpecs";
import {
  compactNodeWidth,
  createNode,
  isStoryboardAssociationEdge,
  normalizeCanvasNode,
  normalizeStoryboardEdges,
  storedNodeWidth,
  toStoredEdge,
  serializeCanvasSnapshot,
  toStoredNode,
  type CanvasEdge,
  type CanvasNode,
  type StoredEdge,
  type StoredNode
} from "./canvasModel";
import {
  arrangeSelection,
  canArrangeNodes,
  canGroupNodes,
  layoutCanvas,
  planCanvasLayout,
  planSelectionGroup,
  type ArrangeNode
} from "./arrange";
import {useCanvasHistory} from './useCanvasHistory';
import {useCanvasPersistence, canvasDocumentRevision} from './useCanvasPersistence';
import {useAgentCanvasSync} from './useAgentCanvasSync';
import {useProductionCanvasSync} from './useProductionCanvasSync';
import {applyCanvasAcknowledgement, reconcileAcknowledgedNodes} from './canvasAcknowledgement';
import {createHistoryDocument} from './historyDocument';
import {traceCanvas} from './canvasDiagnostics';
import {describeFrameAnalysis, loadCanvas, runMediaTool as runMediaToolApi, uploadMedia, type MediaToolName} from "../../api/canvas";
import {migrateLegacyFrameReference} from "./frameReferences";
import {canvasNodeActionsKey} from "./canvasContext";
import {productionContextKey} from "./productionContext";
import {
  createProjectCanvas,
  deleteCanvas,
  getProject,
  listModels,
  type ModelRecord,
  type ProjectCanvas
} from "../../api/workspace";
import {canvasInputs, reusableInputKind} from '@h3-video/shared/canvasInputs';
import {remapPromptReferences} from '@h3-video/shared/promptText';
import {computeAlignment, type AlignRect} from './alignmentGuides';
import {applyResultOperation, resultDerivedEdge, type ResultGraph, type ResultGraphNode, type ResultGraphEdge} from './resultNodes';
import {openModelSetup} from "../../lib/modelSetup";
import type {StoryboardPlan} from "../../api/storyboard";
import {invalidateShotTailFrame, type AssistantShot} from "./shotEditing";

const props = withDefaults(defineProps<{
  canvasId: string;
  canvasName: string;
  projectId: string;
  projectName: string;
  initialPrompt?: string;
  initialStoryboard?: StoryboardPlan;
  initialFocusNodeId?: string;
  backLabel?: string
}>(), {backLabel: "创作台"});
const emit = defineEmits<{
  back: [];
  rename: [name: string];
  "open-canvas": [canvas: ProjectCanvas & { focusNodeId?: string }]
}>();

const flowId = `h3-canvas-${props.canvasId}`;
const flow = useVueFlow(flowId);
const composerTarget = `h3-composer-${props.canvasId}`;
const composerExtrasTarget = `h3-composer-extras-${props.canvasId}`;
const composerRef = ref<InstanceType<typeof nodeComposer>>();
const composerPositionReady = ref(false);
const composerPosition = ref<Record<string, string>>({left: '12px', top: '60px', width: '680px'});
const composerToolbarPosition = ref<Record<string, string>>({});
let composerFrame = 0;
let composerResizeObserver: ResizeObserver | undefined;
let observedComposerElement: HTMLElement | undefined;
let observedToolbarElement: HTMLElement | undefined;
let observedNodeElement: HTMLElement | undefined;
const observedBoundsElements = new Set<HTMLElement>();
const composerSelection = computed(() => flow.getSelectedNodes.value.length === 1 ? flow.getSelectedNodes.value[0] : undefined);
const composerVisible = computed(() => activeView.value === 'canvas' && !!composerSelection.value && !['unknown', 'canvasGroup'].includes(composerSelection.value.type || ''));
const composerHasPrompt = computed(() => {
  const node = composerSelection.value;
  if (node?.data.agentKind) return ['asset', 'image', 'video', 'shot'].includes(node.data.agentKind);
  return !['image', 'video'].includes(node?.type || '');
});
const composerTitle = computed(() => String(composerSelection.value?.data.label || '节点'));

function closeComposer() {
  deselectAll();
}

provide(canvasComposerKey, {
  projectId: props.projectId,
  composerTarget,
  toolbarTarget: composerExtrasTarget,
  close: closeComposer
});

function refreshComposerPosition() {
  void nextTick(scheduleComposerPosition);
}

function observeComposerElements(surface: HTMLElement | undefined, nodeElement: HTMLElement | undefined, bounds: HTMLElement[] = []) {
  if (typeof ResizeObserver === 'undefined') return;
  composerResizeObserver ||= new ResizeObserver(scheduleComposerPosition);
  if (observedComposerElement !== surface) {
    if (observedComposerElement) composerResizeObserver.unobserve(observedComposerElement);
    observedComposerElement = surface;
    if (surface) composerResizeObserver.observe(surface);
  }
  const toolbar = surface ? composerRef.value?.toolbarElement : undefined;
  if (observedToolbarElement !== toolbar) {
    if (observedToolbarElement) composerResizeObserver.unobserve(observedToolbarElement);
    observedToolbarElement = toolbar;
    if (toolbar) composerResizeObserver.observe(toolbar);
  }
  if (observedNodeElement !== nodeElement) {
    if (observedNodeElement) composerResizeObserver.unobserve(observedNodeElement);
    observedNodeElement = nodeElement;
    if (nodeElement) composerResizeObserver.observe(nodeElement);
  }
  for (const element of observedBoundsElements) if (!bounds.includes(element)) {
    composerResizeObserver.unobserve(element);
    observedBoundsElements.delete(element);
  }
  for (const element of bounds) if (!observedBoundsElements.has(element)) {
    composerResizeObserver.observe(element);
    observedBoundsElements.add(element);
  }
}

function scheduleComposerPosition() {
  if (composerFrame) return;
  composerFrame = requestAnimationFrame(() => {
    composerFrame = 0;
    const node = composerSelection.value;
    const surface = composerRef.value?.element;
    const nodeElement = node ? Array.from(workspace.value?.querySelectorAll<HTMLElement>('.vue-flow__node') || []).find(element => element.dataset.id === node.id) : undefined;
    if (!nodeElement || !surface || !composerVisible.value) {
      composerPositionReady.value = false;
      observeComposerElements(undefined, undefined);
      return;
    }
    const canvas = workspace.value?.querySelector<HTMLElement>('.vue-flow')?.getBoundingClientRect();
    const rect = nodeElement.getBoundingClientRect();
    if (!canvas || node?.hidden || !nodeElement.getClientRects().length) {
      composerPositionReady.value = false;
      return;
    }
    const canvasElement = workspace.value?.querySelector<HTMLElement>('.vue-flow');
    const panelElement = workspace.value?.querySelector<HTMLElement>('.creationAssistant');
    const libraryElement = assetsVisible.value ? workspace.value?.querySelector<HTMLElement>('.assetLibrary') : undefined;
    observeComposerElements(surface, nodeElement, [workspace.value, canvasElement, panelElement, libraryElement].filter((element): element is HTMLElement => !!element));
    const panel = panelElement?.getBoundingClientRect();
    const library = libraryElement?.getBoundingClientRect();
    const safeLeft = Math.max(12, canvas.left + 8, library?.right ? library.right + 8 : 0);
    // At tablet and phone widths the assistant floats over the canvas instead of
    // shrinking Vue Flow. Keep the canvas overlays available above that panel.
    const assistantBoundary = window.innerWidth >= 1101 && panel ? panel.left - 8 : window.innerWidth;
    const safeRight = Math.min(window.innerWidth - 12, canvas.right - 8, assistantBoundary);
    const safeTop = Math.max(56, canvas.top + 8);
    const safeBottom = Math.min(window.innerHeight - 12, canvas.bottom - 8);
    const canvasWidth = Math.max(0, safeRight - safeLeft);
    if (canvasWidth <= 0 || safeBottom <= safeTop) {
      composerPositionReady.value = false;
      return;
    }
    const width = Math.max(0, Math.min(680, safeRight - safeLeft));
    if (width <= 0) {
      composerPositionReady.value = false;
      return;
    }
    const left = Math.max(safeLeft, Math.min(rect.left + rect.width / 2 - width / 2, safeRight - width));
    const toolbar = composerRef.value?.toolbarElement;
    const toolbarHeight = toolbar?.offsetHeight || 44;
    const toolbarWidth = Math.min(toolbar?.scrollWidth || 400, safeRight - safeLeft);
    composerToolbarPosition.value = {
      left: `${Math.round(Math.max(safeLeft, Math.min(rect.left + rect.width / 2 - toolbarWidth / 2, safeRight - toolbarWidth)))}px`,
      top: `${Math.round(Math.max(safeTop, rect.top - toolbarHeight - 18))}px`,
      maxWidth: `${Math.round(safeRight - safeLeft)}px`,
    };
    const top = rect.bottom + 12;
    composerPosition.value = {
      left: `${Math.round(left)}px`, top: `${Math.round(top)}px`, width: `${Math.round(width)}px`,
      maxHeight: `${Math.round(safeBottom - safeTop)}px`,
    };
    composerPositionReady.value = true;
  });
}

const nodes = ref<CanvasNode[]>([]);
const edges = ref<CanvasEdge[]>([]);
const workspace = ref<HTMLElement>();
const searchRef = ref<InstanceType<typeof nodeSearch>>();
const uploadInput = ref<HTMLInputElement>();
const loaded = ref(false);
const loading = ref(true);
const loadError = ref("");
const leaving = ref(false);
let canvasDeleted = false;
const nameDraft = ref(props.canvasName);
const tool = ref<"move" | "hand" | "select">("move");
const activeView = ref<'canvas' | 'document'>('canvas');
const controlPressed = ref(false);
const snapEnabled = ref(false);
const alignmentGuides = ref<{vertical?: number; horizontal?: number}>({});
let pendingAlignmentSnap: {dx: number; dy: number; ids: string[]} | undefined;
function clearAlignment() {
  alignmentGuides.value = {};
  pendingAlignmentSnap = undefined;
}
function nodeAlignRect(node: GraphNode, override?: {x: number; y: number}): AlignRect {
  const spec = specOf(node.type);
  const style = (typeof node.style === 'object' && node.style ? node.style : {}) as Record<string, unknown>;
  const styleSize = (value: unknown) => typeof value === 'number' ? value : typeof value === 'string' ? parseFloat(value) || 0 : 0;
  const width = Number(node.dimensions?.width || (node as any).width || node.data?.width || styleSize(style.width) || spec?.width || 240);
  const height = Number(node.dimensions?.height || (node as any).height || node.data?.height || styleSize(style.height) || 80);
  return {x: override?.x ?? node.computedPosition?.x ?? node.position.x, y: override?.y ?? node.computedPosition?.y ?? node.position.y, width, height};
}
function updateAlignmentGuides(node: GraphNode) {
  if (snapEnabled.value || node.data?.agentManaged || node.parentNode) return clearAlignment();
  const selected = flow.getSelectedNodes.value;
  const movingNodes = selected.some(item => item.id === node.id) ? selected : [node];
  const movingIds = new Set(movingNodes.map(item => item.id));
  const rects = movingNodes.map(item => nodeAlignRect(item, item.id === node.id ? node.position : undefined));
  if (!rects.length) return clearAlignment();
  const minX = Math.min(...rects.map(rect => rect.x)), minY = Math.min(...rects.map(rect => rect.y));
  const maxX = Math.max(...rects.map(rect => rect.x + rect.width)), maxY = Math.max(...rects.map(rect => rect.y + rect.height));
  const moving: AlignRect = {x: minX, y: minY, width: maxX - minX, height: maxY - minY};
  const others = flow.getNodes.value
      .filter(item => !movingIds.has(item.id) && !item.hidden && !item.data?.agentManaged)
      .map(item => nodeAlignRect(item));
  const zoom = flow.viewport.value.zoom || 1;
  const guide = computeAlignment(moving, others, 6 / zoom);
  const next: {vertical?: number; horizontal?: number} = {};
  if (guide.vertical !== undefined) next.vertical = flow.flowToScreenCoordinate({x: guide.vertical, y: 0}).x;
  if (guide.horizontal !== undefined) next.horizontal = flow.flowToScreenCoordinate({x: 0, y: guide.horizontal}).y;
  alignmentGuides.value = next;
  pendingAlignmentSnap = guide.dx || guide.dy ? {dx: guide.dx, dy: guide.dy, ids: [...movingIds]} : undefined;
}
function applyAlignmentSnap() {
  const pending = pendingAlignmentSnap;
  clearAlignment();
  if (!pending) return;
  for (const id of pending.ids) {
    const item = flow.findNode(id);
    if (!item || item.parentNode) continue;
    flow.updateNode(id, {position: {x: item.position.x + pending.dx, y: item.position.y + pending.dy}});
  }
}
const showEdges = ref(true);
const agentVisible = ref(true);
const onlyProblemNodes = ref(false);
const focusedSceneId = ref('');
const agentSections = computed(() => nodes.value.filter(node => node.data.agentManaged && node.data.agentSection)
    .map(node => ({
      id: node.id,
      label: node.data.label,
      count: nodes.value.filter(child => child.parentNode === node.id).length
    })));
const assistantPanel = ref<InstanceType<typeof creationAssistant>>();
const assetsVisible = ref(false);
const projectCanvases = ref<ProjectCanvas[]>([{id: props.canvasId, name: props.canvasName, updatedAt: Date.now()}]);
const loadingCanvases = ref(false);
// 画布元数据中包含可恢复制作任务所需的 storyboard；保存时必须保留这些字段。
const documentMeta = ref<Record<string, unknown>>({});
const assetLibraryRef = ref<InstanceType<typeof assetLibrary>>();
let pendingAssetPick: ((entry?: AssetEntry) => void) | undefined;
const edgeMenu = ref<{ id: string; x: number; y: number }>();
const editingImage = ref<{ id: string; url: string; mode?: 'inpaint' | 'lighting' | 'angle' | 'variation' }>();
let commitTimer: ReturnType<typeof setTimeout> | undefined;
const persistence = useCanvasPersistence({
  projectId: props.projectId, canvasId: props.canvasId, name: nameDraft, loaded,
  read: () => persistedSnapshot(), isDeleted: () => canvasDeleted,
  applyAcknowledged(submitted, saved) {
    traceCanvas('ack.before', currentDocument);
    const acknowledged = applyCanvasAcknowledgement(submitted, JSON.parse(persistedSnapshot()), saved);
    nodes.value = reconcileAcknowledgedNodes(nodes.value, acknowledged.nodes as CanvasNode[]);
    const selected = new Set(edges.value.filter(edge => edge.selected).map(edge => edge.id));
    edges.value = (acknowledged.edges as CanvasEdge[]).map(edge => ({...edge, selected: selected.has(edge.id)}));
    documentMeta.value = {...acknowledged.meta};
    traceCanvas('ack.applied', currentDocument);
    return serializeCanvasSnapshot(saved);
  },
  notifyError: message => ElMessage.error(message),
  onRenamed(name) {
    projectCanvases.value = projectCanvases.value.map(item => item.id === props.canvasId ? {...item, name} : item);
    emit('rename', name);
  },
  async applyLoaded(latest) {
    loaded.value = false;
    nodes.value = (latest.nodes as CanvasNode[]).map(normalizeCanvasNode);
    edges.value = latest.edges as CanvasEdge[];
    documentMeta.value = {...latest.meta};
    nameDraft.value = String(latest.meta?.name || props.canvasName);
    await nextTick(); loaded.value = true; history.reset();
  },
  async beforeFlush() {
    if (loadError.value) return false;
    if (!await projectFileDrafts(props.projectId).saveAll()) {
      ElMessage.error('项目文件还有未保存的修改，请先处理保存错误或文件冲突。');
      return false;
    }
    if (commitTimer) {clearTimeout(commitTimer); commitTimer = undefined;}
    if (loaded.value) history.commit();
    return true;
  }
});
const {error: canvasSaveError, recoveredDraft: recoveredCanvasDraft, saving, dirty, status: saveStatus,
  save, commitName, loadLatest: loadLatestCanvas, downloadDraft: exportCanvasDraft,
  downloadRecoveredDraft: downloadRecoveredCanvasDraft, dismissRecoveredDraft: dismissRecoveredCanvasDraft} = persistence;
const retryCanvasSave = () => save(true);
const flushSave = () => loadError.value || canvasDeleted ? Promise.resolve(true) : persistence.flushSave();
const productionSync = useProductionCanvasSync({projectId: props.projectId, canvasId: props.canvasId,
  nodes, loaded, isAgentProject: () => !!documentMeta.value.agentProject});
const {state: production, refresh: refreshProduction} = productionSync;
type ClipboardReference = { key: string; name: string };
let clipboard: {
  nodes: StoredNode[];
  edges: StoredEdge[];
  references?: Record<string, { images: ClipboardReference[]; texts: ClipboardReference[] }>;
} | undefined;

const addMenu = reactive({
  sources: [] as string[],
  visible: false,
  x: 0,
  y: 0,
  items: menuSpecs as MenuSpec[],
  position: {x: 0, y: 0},
  handle: undefined as undefined | { nodeId: string; handleId: string | null | undefined; type: "source" | "target" },
});
const ctxMenu = reactive({
  visible: false,
  x: 0,
  y: 0,
  items: [] as ContextMenuItem[],
  target: "",
  position: {x: 0, y: 0},
  nodeId: "",
});

const temporaryHandActive = computed(() => tool.value === "move" && controlPressed.value);
const handModeActive = computed(() => tool.value === "hand" || temporaryHandActive.value);
const panOnDrag = computed<boolean | number[]>(() => {
  if (handModeActive.value) return true;
  return [1];
});
const selectionKeyCode = computed(() => (tool.value === "select" ? true : "Shift"));
const saveLabel = computed(() => ({
  saved: "已保存",
  saving: "保存中…",
  dirty: "未保存",
  error: "保存失败"
})[saveStatus.value]);
let connectionStart: { nodeId: string; handleId: string | null; type: "source" | "target" } | undefined;

const defaultEdgeOptions = markRaw({
  type: "simplebezier",
  animated: false,
  interactionWidth: 40,
  selectable: false,
  focusable: false,
  updatable: false,
  class: (edge: GraphEdge) => {
    const source = (edge as unknown as { sourceNode?: GraphNode }).sourceNode;
    const target = (edge as unknown as { targetNode?: GraphNode }).targetNode;
    const active = source && target && (source.selected || source.dragging || target.selected || target.dragging);
    const scene = focusedSceneId.value;
    const focused = scene && nodes.value.some(node => node.parentNode === scene && (node.id === edge.source || node.id === edge.target));
    return [isStoryboardAssociationEdge(edge) ? "storyboardAssociation" : "", isDerivedEdge(edge) ? "derivedRelation" : "", active || focused ? "edgeActive" : "", scene && !focused ? "edgeMuted" : ""].filter(Boolean).join(" ");
  },
});

type StoryboardMeta = {
  duration?: number;
  shots?: Array<{ id?: unknown; shotId?: unknown }>;
  audioPlan?: H3NodeData["audioPlan"];
};

const selectedAssistantShot = computed<AssistantShot | undefined>(() => {
  const selected = flow.getSelectedNodes.value.filter((node) => ["storyboardShot", "videoGeneration"].includes(node.type || ""));
  const ids = uniqueShotIds(selected.map((node) => node.data.shotId));
  if (ids.length !== 1) return;
  const video = nodes.value.find((node) => node.type === "videoGeneration" && node.data.shotId === ids[0]);
  if (!video) return;
  const script = nodes.value.find((node) => node.type === "storyboardShot" && node.data.shotId === ids[0]);
  const data = video.data;
  return {
    shotId: ids[0]!, title: script?.data.label || data.label, script: script?.data.script ?? data.script ?? "",
    videoPrompt: data.videoPrompt ?? data.prompt ?? "", camera: data.camera, transition: data.transition,
    targetDuration: data.targetDuration ?? data.duration, storyBeat: data.storyBeat, startState: data.startState,
    action: data.action, endState: data.endState, continuityNotes: data.continuityNotes, storyBible: data.storyBible
  };
});
const assistantSelectionCount = computed(() => uniqueShotIds(flow.getSelectedNodes.value.map(node => node.data.shotId)).length);
const assistantShotIds = computed(() => uniqueShotIds(flow.getSelectedNodes.value.filter(node => node.data.agentManaged).map(node => node.data.shotId)));

function uniqueShotIds(values: unknown[]) {
  return [...new Set(values.map((value) => typeof value === "string" ? value.trim() : "").filter(Boolean))];
}

function orderedShotIds() {
  const ordinaryNodes = nodes.value.filter(node => !node.data.agentManaged);
  const canvasShotIds = uniqueShotIds(ordinaryNodes
      .filter((node) => node.type === "videoGeneration" && node.data.shotId)
      .map((node) => node.data.shotId));
  const storedOrder = uniqueShotIds(ordinaryNodes
      .find((node) => node.type === "videoMerge")?.data.shotOrder ?? []);
  if (storedOrder.length === canvasShotIds.length && storedOrder.every((id) => canvasShotIds.includes(id))) return storedOrder;
  const storyboard = documentMeta.value.storyboard as StoryboardMeta | undefined;
  const formalOrder = uniqueShotIds((storyboard?.shots ?? []).map((shot) => shot.id ?? shot.shotId));
  if (formalOrder.length && formalOrder.length === canvasShotIds.length && formalOrder.every((id) => canvasShotIds.includes(id))) return formalOrder;
  return uniqueShotIds(ordinaryNodes
      .map((node, index) => ({node, index}))
      .filter(({node}) => node.type === "videoGeneration" && node.data.shotId)
      .sort((left, right) => Number(left.node.data.shotNumber || 0) - Number(right.node.data.shotNumber || 0) || left.index - right.index)
      .map(({node}) => node.data.shotId));
}

function syncMergeNodeData(node: CanvasNode, shotOrder = orderedShotIds()) {
  if (node.data.agentManaged) return false;
  let changed = false;
  const set = <K extends keyof H3NodeData>(key: K, value: H3NodeData[K]) => {
    if (JSON.stringify(node.data[key]) === JSON.stringify(value)) return;
    node.data[key] = value;
    changed = true;
  };
  set("label", shotOrder.length === 1 ? "成片输出" : "合并成片");
  set("projectId", props.projectId);
  set("canvasId", props.canvasId);
  set("totalShots", shotOrder.length);
  set("shotOrder", shotOrder);
  const storyboard = documentMeta.value.storyboard as StoryboardMeta | undefined;
  if (storyboard?.audioPlan) set("audioPlan", storyboard.audioPlan);
  if (node.data.timelineTargetDuration === undefined && storyboard?.duration) set("timelineTargetDuration", storyboard.duration);
  if (node.data.timelineDurationMode === undefined) set('timelineDurationMode', 'approximate');
  return changed;
}

async function waitForNodeMeasurements() {
  await nextTick();
  await new Promise<void>((resolveFrame) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolveFrame()));
  });
}

function currentDocument() {
  const shotOrder = orderedShotIds();
  return {
    nodes: nodes.value.map((node) => {
      const stored = toStoredNode(node);
      if (node.type === "videoMerge" && !node.data.agentManaged) {
        if (!stored.data.label || ['成片输出', '合并成片'].includes(String(stored.data.label))) stored.data.label = shotOrder.length === 1 ? "成片输出" : "合并成片";
        stored.data.projectId = props.projectId;
        stored.data.canvasId = props.canvasId;
        stored.data.totalShots = shotOrder.length;
        stored.data.shotOrder = shotOrder;
        return stored;
      }
      return stored;
    }),
    edges: edges.value.map(toStoredEdge),
    viewport: {...flow.viewport.value},
  };
}

const persistedSnapshot = () => serializeCanvasSnapshot({
  toonflowCanvas: true,
  version: 2,
  ...currentDocument(),
  viewport: {...flow.viewport.value},
  meta: {...Object.fromEntries(Object.entries(documentMeta.value).filter(([key]) => key !== 'writeCommit')), name: nameDraft.value.trim() || "未命名画布"},
});
const agentModels = ref<ModelRecord[]>([]);

async function loadAgentModels() {
  try {
    agentModels.value = await listModels();
  } catch { /* Keep saved targets while models are unavailable. */
  }
}

const assistantConversationId = ref('default');
const agentSync = useAgentCanvasSync({projectId: props.projectId, canvasId: props.canvasId, loaded,
  conversationId: assistantConversationId,
  canApply: () => !dirty.value && !saving.value && !canvasSaveError.value && !nodes.value.some(node => node.dragging),
  snapshotToken: persistence.snapshotToken,
  async applyDocument(document) {
    traceCanvas('agent.before', currentDocument);
    const selected = new Set(nodes.value.filter(node => node.selected).map(node => node.id));
    const oldIds = nodes.value.map(node => node.id).join('|');
    loaded.value = false;
    nodes.value = (document.nodes as CanvasNode[]).map(node => ({...normalizeCanvasNode(node), selected: selected.has(node.id)}));
    edges.value = document.edges as CanvasEdge[];
    documentMeta.value = {...document.meta};
    persistence.adoptRevision(canvasDocumentRevision(document));
    await nextTick(); loaded.value = true; persistence.initialize(persistedSnapshot());
    if (oldIds !== nodes.value.map(node => node.id).join('|')) history.reset();
    scheduleAgentLayout();
    traceCanvas('agent.applied', currentDocument);
  }
});
const {state: agentState, busy: agentBusy, error: agentError, refresh: refreshAgent, initialize: initializeAssistant} = agentSync;

const removalRequests = new Map<string, string>();
const controlRequests = new Map<string, AgentControlTarget>();

async function agentCommand(action: string, body: unknown = {}) {
  if (agentBusy.value || !agentState.value) return false;
  agentSync.invalidate();
  agentBusy.value = true;
  try {
    if (!await flushSave()) return false;
    let payload = {
      revision: agentState.value.revision,
      canvasId: props.canvasId, ...body as object
    } as Record<string, unknown>;
    let controlKey: string | undefined;
    if (['stop', 'resume', 'confirm'].includes(action)) {
      const run = action === 'stop' ? agentState.value.activeRun || agentState.value.run : agentState.value.run;
      if (!run) throw Error('任务不存在，请刷新后重试');
      controlKey = JSON.stringify([action, run.id, run.attemptId, run.controlRevision]);
      let target = controlRequests.get(controlKey);
      if (!target) {
        target = agentControlTarget(props.projectId, run, props.canvasId, crypto.randomUUID());
        controlRequests.set(controlKey, target);
      }
      payload = {...target};
    }
    if (action === 'remove') {
      const key = JSON.stringify(payload.targets);
      let requestId = removalRequests.get(key);
      if (!requestId) {
        requestId = crypto.randomUUID();
        removalRequests.set(key, requestId);
      }
      payload.requestId = requestId;
    }
    const response = await sendAgentCommand(props.projectId, action, payload);
    if (response.canvasId === props.canvasId) agentState.value = response;
    if (controlKey) controlRequests.delete(controlKey);
    if (action === 'remove') removalRequests.delete(JSON.stringify(payload.targets));
    await refreshAgent(true, true);
    return true;
  } catch (error) {
    ElMessage.error((error as Error).message);
    await refreshAgent(true);
    return false;
  } finally {
    agentBusy.value = false;
  }
}

async function addProjectReference(entry: ProjectFileEntry) {
  try {
    if (entry.type === 'node') {
      const sourceCanvasId = entry.locations?.[0]?.canvasId;
      if (!sourceCanvasId) throw Error('节点所属画布已不存在');
      const ref = await addAgentNodeReference(props.projectId, {canvasId: sourceCanvasId, nodeId: entry.name});
      await refreshAgent(true);
      agentVisible.value = true;
      await nextTick();
      assistantPanel.value?.addReference(ref.id, sourceCanvasId);
      return;
    }
    const ref = await addAgentFileReference(props.projectId, {path: entry.path, name: entry.label});
    await refreshAgent(true);
    agentVisible.value = true;
    await nextTick();
    assistantPanel.value?.addReference(ref.id);
  } catch (error) {
    ElMessage.error((error as Error).message);
  }
}

async function projectFilesChanged(change: { action: string; path: string; oldPath?: string }) {
  if (change.action === 'trash') {
    try {
      await markAgentReferenceMissing(props.projectId, change.oldPath || change.path);
      await refreshAgent(true);
      assistantPanel.value?.checkReferences();
    } catch (error) {
      ElMessage.error('助手引用来源状态更新失败：' + (error as Error).message);
    }
    return;
  }
  if (!['move', 'rename'].includes(change.action) || !change.oldPath) return;
  try {
    await moveAgentReference(props.projectId, change.oldPath, change.path);
    await refreshAgent(true);
    assistantPanel.value?.checkReferences();
  } catch (error) {
    ElMessage.error('助手引用来源更新失败：' + (error as Error).message);
  }
}

provide(agentContextKey, {
  state: agentState, models: agentModels, busy: agentBusy, command: agentCommand,
  async switchConversation(conversationId) {
    assistantConversationId.value = conversationId;
    await updateAssistantUi(props.projectId, {conversationId});
    await refreshAgent(true);
  },
  async createConversation(title) {
    const conversation = await createAgentConversation(props.projectId, {requestId: crypto.randomUUID(), ...(title ? {title} : {})});
    assistantConversationId.value = conversation.id;
    await updateAssistantUi(props.projectId, {conversationId: conversation.id});
    await refreshAgent(true);
    return conversation;
  },
  async renameConversation(conversationId, title) {
    await renameAgentConversation(props.projectId, conversationId, title);
    await refreshAgent(true);
  },
  focus(id, canvasId) {
    if (canvasId && canvasId !== props.canvasId) void locateProjectFile({
      canvasId,
      canvasName: '',
      nodeId: id || undefined
    }); else void focusDocumentNode(id);
  },
  openShot(shotId) {
    agentVisible.value = true;
    void nextTick().then(() => assistantPanel.value?.editShot(shotId));
  },
});

const historyDocument = createHistoryDocument();
const history = useCanvasHistory(() => historyDocument.snapshot(currentDocument()), async (value) => {
  const parsed = historyDocument.restore(value, currentDocument());
  nodes.value = parsed.nodes.map(normalizeCanvasNode);
  edges.value = parsed.edges as CanvasEdge[];
  if (parsed.viewport && Number.isFinite(parsed.viewport.x) && Number.isFinite(parsed.viewport.y) && Number.isFinite(parsed.viewport.zoom)) {
    await flow.setViewport(parsed.viewport);
  }
  await nextTick();
  lastAgentGeometry = JSON.stringify(nodes.value.filter(node => node.data.agentManaged).map(node => [node.id, node.parentNode, node.data.layoutCollapsed, node.data.shotNumber, node.data.layoutSize]));
  syncAgentVisibility();
});

provide(canvasNodeActionsKey, {
  connectInput: onConnect,
  async runMediaTool(id, request) {
    const source = nodes.value.find(node => node.id === id);
    if (!source) return false;
    return performMediaTool(source, source, request.tool, request);
  },
  async extractFrameAt(analysisNodeId, timestamp) {
    const analysis = nodes.value.find(node => node.id === analysisNodeId);
    const source = analysis?.data.mediaSourceNodeId ? nodes.value.find(node => node.id === analysis.data.mediaSourceNodeId) : undefined;
    if (!analysis || !source) {
      ElMessage.warning('来源视频已不在画布中');
      return false;
    }
    return performMediaTool(analysis, source, 'extractFrame', {timestamp});
  },
  async analyzeVideo(id) {
    const source = nodes.value.find(node => node.id === id);
    if (!source) return false;
    return performVideoAnalysis(source);
  },
  async describeFrames(id, options) {
    const node = nodes.value.find(item => item.id === id);
    if (!node) return false;
    if (!props.projectId) {
      ElMessage.error('缺少项目信息，无法进行 AI 分析');
      return false;
    }
    if (node.data.mediaToolRunning) return false;
    const images = (node.data.analysisPoints ?? []).filter(point => point.frameUrl).map(point => ({
      url: point.frameUrl!, name: point.frameName, time: point.time,
    }));
    if (!images.length) {
      ElMessage.warning('请先执行逐帧拉片并生成关键帧');
      return false;
    }
    node.data.mediaToolRunning = true;
    try {
      const result = await describeFrameAnalysis(props.projectId, {modelId: options.modelId, prompt: options.prompt, images});
      if (!nodes.value.includes(node)) return false;
      node.data.aiAnalysis = {
        summary: result.summary,
        shots: result.shots,
        modelId: result.modelId,
        modelName: result.modelName,
      };
      node.data.message = `AI 拉片分析完成（${result.modelName}）`;
      history.commit();
      ElMessage.success('AI 拉片分析完成');
      return true;
    } catch (error) {
      ElMessage.error(error instanceof Error ? error.message : 'AI 分析失败');
      return false;
    } finally {
      node.data.mediaToolRunning = false;
    }
  },
  async pickAssetForReference(kind) {
    if (kind !== 'image') return undefined;
    const entry = await chooseAsset(['image']);
    if (!entry) return undefined;
    const node = await insertAsset(entry);
    return node?.id;
  },
  editImage(id, mode) {
    const source = flow.findNode(id);
    if (source?.data.url) editingImage.value = {id, url: source.data.url, mode};
  },
  branchInputs,
  flushSave,
  prepareShotImage(nodeId) {
    const source = nodes.value.find(node => node.id === nodeId);
    if (!source || source.data.agentManaged) return;
    history.commit();
    const shotId = source.data.shotId || 'canvas-shot-' + source.id;
    source.data.shotId = shotId;
    let image = nodes.value.find(node => node.type === 'imageGeneration' && node.data.shotId === shotId && !node.data.agentManaged);
    if (!image) {
      image = createNode('imageGeneration', {
        x: source.position.x,
        y: source.position.y + (source.dimensions?.height || 170) + 80
      });
      if (source.parentNode) image.parentNode = source.parentNode;
      Object.assign(image.data, {
        projectId: props.projectId,
        canvasId: props.canvasId,
        shotId,
        assetIds: [...(source.data.assetIds || [])],
        characterLooks: JSON.parse(JSON.stringify(source.data.characterLooks || [])),
        label: (source.data.label || '本镜') + ' · 分镜图',
        prompt: [source.data.script || source.data.videoPrompt || source.data.prompt, '生成本镜剧情的场景化分镜图，保持所选人物、服装、场景和道具一致。'].filter(Boolean).join('\n'),
        params: {ratio: agentState.value?.settings.imageRatio || '16:9', count: 1}
      });
      nodes.value.push(image);
      const script = nodes.value.find(node => node.type === 'storyboardShot' && node.data.shotId === shotId);
      if (script) edges.value.push({
        id: crypto.randomUUID(),
        source: script.id,
        target: image.id,
        sourceHandle: 'text',
        targetHandle: 'prompt'
      });
    }
    const video = nodes.value.find(node => node.type === 'videoGeneration' && node.data.shotId === shotId && !node.data.agentManaged);
    if (video && !video.data.referenceImageUrl && !edges.value.some(edge => edge.target === video.id && ['image', 'reference'].includes(edge.targetHandle || ''))) {
      edges.value.push({
        id: crypto.randomUUID(),
        source: image.id,
        target: video.id,
        sourceHandle: 'image',
        targetHandle: 'image'
      });
      video.data.referenceMode = 'live';
    }
    deselectAll();
    image.selected = true;
    const targetId = image.id;
    void nextTick().then(() => flow.fitView({nodes: [targetId], padding: .5, maxZoom: 1, duration: 250}));
    ElMessage.info('已准备本镜分镜图。生成并采用后可作视频首帧；已有首帧和连线会保留。');
  },
  adoptImage(sourceId, batch, asset, video = false) {
    const source = nodes.value.find(n => n.id === sourceId);
    if (!source) return;
    const nodeWidth = (node: CanvasNode) => node.dimensions?.width || storedNodeWidth(node);
    let image = nodes.value.find(n => n.type === 'image' && n.data.sourceImageAssetId === asset.assetId);
    if (!image) {
      const adoptedX = source.position.x + nodeWidth(source) + 80;
      const offset = nodes.value.filter(n => n.type === 'image' && n.data.sourceImageJobId && n.position.x === adoptedX).length;
      image = createNode('image', {x: adoptedX, y: source.position.y + offset * 250});
      image.data = {
        ...image.data,
        label: `已采用图片 ${offset + 1}`,
        mediaName: `生成图片 ${offset + 1}`,
        status: 'done',
        url: asset.url,
        sourceImageAssetId: asset.assetId,
        sourceImageJobId: batch.jobId,
        sourceImageTiming: {elapsedMs: batch.elapsedMs, finishedAt: batch.finishedAt},
        sourcePrompt: batch.prompt,
        modelId: batch.modelId,
        params: Object.fromEntries(Object.entries({...batch.params, ...batch.effectiveParams}).filter((entry): entry is [string, string | number] => typeof entry[1] === 'string' || typeof entry[1] === 'number'))
      };
      const context = {
        projectId: props.projectId, canvasId: props.canvasId,
        operationId: `adopt-image:${batch.jobId}:${asset.assetId}`, operationType: 'adoptImage',
        sourceNodeId: source.id, sourceVersion: batch.jobId,
        snapshot: {url: asset.url, assetId: asset.assetId, prompt: batch.prompt},
      };
      const graph = {
        nodes: nodes.value as unknown as ResultGraph['nodes'],
        edges: edges.value as unknown as ResultGraph['edges'],
      };
      const applied = applyResultOperation(context, {projectId: props.projectId, canvasId: props.canvasId}, graph, {
        nodes: [image as unknown as ResultGraphNode],
        edges: [resultDerivedEdge(context, image.id) as unknown as ResultGraphEdge],
      });
      if (!applied) return;
      history.commit();
    }
    if (source.data.shotId) Object.assign(image.data, {
      shotId: source.data.shotId,
      assetBindingSourceNodeId: source.id
    });
    if (video && source.data.shotId) {
      const existing = nodes.value.find(node => node.type === 'videoGeneration' && !node.data.agentManaged && node.data.shotId === source.data.shotId);
      if (existing) {
        if (!existing.data.referenceImageUrl && !edges.value.some(edge => edge.target === existing.id && ['image', 'reference'].includes(edge.targetHandle || ''))) {
          edges.value.push({
            id: crypto.randomUUID(),
            source: image.id,
            target: existing.id,
            sourceHandle: 'image',
            targetHandle: 'image'
          });
          existing.data.referenceMode = 'live';
          ElMessage.success('已将本镜采用图片连接到原视频节点');
        } else ElMessage.info('本镜已有视频节点和首帧；已保留原连线，请在视频节点核对参考');
        deselectAll();
        existing.selected = true;
        void nextTick().then(() => flow.fitView({nodes: [existing.id], padding: .5, maxZoom: 1, duration: 250}));
        return;
      }
    }
    if (video) {
      const node = createNode('videoGeneration', {x: image.position.x + nodeWidth(image) + 80, y: image.position.y});
      node.data.projectId = props.projectId;
      node.data.canvasId = props.canvasId;
      if (source.data.shotId) Object.assign(node.data, {
        shotId: source.data.shotId,
        assetIds: [...(source.data.assetIds || [])],
        characterLooks: JSON.parse(JSON.stringify(source.data.characterLooks || []))
      });
      nodes.value.push(node);
      edges.value.push({
        id: crypto.randomUUID(),
        source: image.id,
        target: node.id,
        sourceHandle: 'image',
        targetHandle: 'image'
      });
      // Follow the adopted image; submission saves its immutable input snapshot.
      node.data.referenceMode = 'live';
      const imageId = image.id;
      const videoId = node.id;
      const initialVideoPosition = {...node.position};
      void nextTick().then(async () => {
        const imageElement = Array.from(workspace.value?.querySelectorAll<HTMLElement>('.vue-flow__node') || [])
            .find(element => element.dataset.id === imageId)?.querySelector<HTMLImageElement>('.assetMedia img');
        if (imageElement && !imageElement.complete) await imageElement.decode().catch(() => undefined);
        await waitForNodeMeasurements();
        const measuredImage = flow.findNode(imageId);
        const videoNode = flow.findNode(videoId);
        if (measuredImage && videoNode?.position.x === initialVideoPosition.x && videoNode.position.y === initialVideoPosition.y) {
          const x = measuredImage.position.x + (measuredImage.dimensions?.width || storedNodeWidth(measuredImage as CanvasNode)) + 80;
          flow.updateNode(videoId, {position: {x, y: measuredImage.position.y}});
        }
      });
      ElMessage.success('已添加视频节点，设置提示词和视频模型后即可生成');
    } else ElMessage.success('图片已采用，可在画布中继续创作');
    for (const node of nodes.value) node.selected = node.id === image.id;
    void nextTick().then(() => flow.fitView({nodes: [image!.id], padding: 0.5, maxZoom: 1, duration: 250}));
  },
  duplicateNode: (id: string) => void duplicateNode(id),
  removeNode: (id: string) => removeNode(id),
  openNodeMenu: (id: string, event: MouseEvent) => openNodeMenu(id, event),
  pickAssetForNode: (id: string) => void pickAssetForNode(id),
  saveNodeToAssets: (id: string) => void saveNodesToAssets([id]),
  replaceNodeMedia(id) {
    const element = Array.from(workspace.value?.querySelectorAll<HTMLElement>('.vue-flow__node') || []).find(item => item.dataset.id === id);
    element?.querySelector<HTMLInputElement>('input[type="file"]')?.click();
  },
  setNodeMedia: applyNodeMedia,
});

async function performMediaTool(anchor: CanvasNode, source: CanvasNode, tool: MediaToolName, options: {start?: number; duration?: number; timestamp?: number; rows?: number; cols?: number; yaw?: number; pitch?: number; fov?: number}) {
  if (!props.projectId) {
    ElMessage.error('缺少项目信息，无法处理媒体');
    return false;
  }
  const sourceUrl = source.data.url;
  if (!sourceUrl) {
    ElMessage.warning('请先为视频选择素材');
    return false;
  }
  if (anchor.data.mediaToolRunning) return false;
  anchor.data.mediaToolRunning = true;
  if (source !== anchor) source.data.mediaToolRunning = true;
  try {
    const result = await runMediaToolApi(props.projectId, {
      tool, source: sourceUrl, canvasId: props.canvasId, nodeId: source.id, ...options,
    });
    const context = {
      projectId: props.projectId, canvasId: props.canvasId,
      operationId: `media-tool:${source.id}:${tool}:${crypto.randomUUID()}`,
      operationType: tool, sourceNodeId: source.id,
      sourceVersion: sourceUrl,
      snapshot: {sourceUrl, ...options},
    };
    const position = {
      x: anchor.position.x + (anchor.dimensions?.width || storedNodeWidth(anchor)) + 80,
      y: anchor.position.y,
    };
    const created: CanvasNode[] = [];
    const imageNode = (label: string, media: {url?: string; name?: string}, at: {x: number; y: number}) => {
      const node = createNode('image', at);
      node.data = {
        ...node.data,
        label,
        mediaName: media.name || label,
        status: 'done',
        url: media.url,
        projectId: props.projectId,
        canvasId: props.canvasId,
      };
      return node;
    };
    if (tool === 'detectScenes') {
      const scenes = result.scenes?.length ? result.scenes : [0];
      const points = scenes.map((time, index) => ({time, label: `镜头 ${index + 1}`}));
      const node = createNode('frameAnalysis', position);
      node.data = {
        ...node.data,
        label: '拉片分析',
        status: 'done',
        sourceVideoUrl: sourceUrl,
        mediaSourceNodeId: source.id,
        analysisPoints: points,
        text: points.map(point => `镜头 ${point.label.replace('镜头 ', '')} ${point.time.toFixed(1)}s`).join('\n'),
        message: `识别到 ${points.length} 个镜头`,
        projectId: props.projectId,
        canvasId: props.canvasId,
      };
      created.push(node);
    } else if (tool === 'splitGrid') {
      const items = result.items ?? [];
      if (!items.length) {
        ElMessage.warning('宫格切分没有生成有效图片');
        return false;
      }
      const tileWidth = specOf('image')?.width ?? 280;
      const tileHeight = 210;
      const gap = 40;
      for (const item of items) {
        created.push(imageNode(`宫格 ${item.index}`, item, {
          x: position.x + item.column * (tileWidth + gap),
          y: position.y + item.row * (tileHeight + gap),
        }));
      }
    } else if (tool === 'separateAV') {
      const video = result.video;
      if (!video) {
        ElMessage.warning('分离音视频没有生成有效视频');
        return false;
      }
      const videoNode = createNode('video', position);
      videoNode.data = {
        ...videoNode.data,
        label: '分离视频',
        mediaName: video.name || '分离视频',
        status: 'done',
        url: video.url,
        projectId: props.projectId,
        canvasId: props.canvasId,
      };
      created.push(videoNode);
      if (result.audio) {
        const audioNode = createNode('audio', {
          x: position.x + (specOf('video')?.width ?? 360) + 60,
          y: position.y,
        });
        audioNode.data = {
          ...audioNode.data,
          label: '分离音频',
          mediaName: result.audio.name || '分离音频',
          status: 'done',
          url: result.audio.url,
          projectId: props.projectId,
          canvasId: props.canvasId,
        };
        created.push(audioNode);
      }
    } else {
      const type: NodeType = result.kind === 'audio' ? 'audio' : result.kind === 'image' ? 'image' : 'video';
      const label = tool === 'extractAudio' ? '提取声音' : tool === 'extractFrame' ? '截取画面' : tool === 'panoramaCapture' ? '全景截图' : '截取片段';
      const node = createNode(type, position);
      node.data = {
        ...node.data,
        label,
        mediaName: result.name || label,
        status: 'done',
        url: result.url,
        projectId: props.projectId,
        canvasId: props.canvasId,
      };
      created.push(node);
    }
    const graph = {
      nodes: nodes.value as unknown as ResultGraph['nodes'],
      edges: edges.value as unknown as ResultGraph['edges'],
    };
    const applied = applyResultOperation(context, {projectId: props.projectId, canvasId: props.canvasId}, graph, {
      nodes: created.map(node => node as unknown as ResultGraphNode),
      edges: created.map(node => resultDerivedEdge(context, node.id) as unknown as ResultGraphEdge),
    });
    if (!applied) {
      ElMessage.warning('结果已过期或重复，未写入画布');
      return false;
    }
    history.commit();
    ElMessage.success(tool === 'detectScenes'
      ? `拉片完成，识别到 ${created[0]?.data.analysisPoints?.length ?? 0} 个镜头`
      : tool === 'splitGrid' ? `宫格切分完成，生成 ${created.length} 张图片` : `${created[0]?.data.label ?? '媒体处理'}已完成`);
    return true;
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '媒体处理失败');
    return false;
  } finally {
    anchor.data.mediaToolRunning = false;
    if (source !== anchor) source.data.mediaToolRunning = false;
  }
}

async function performVideoAnalysis(source: CanvasNode) {
  if (!props.projectId) {
    ElMessage.error('缺少项目信息，无法处理媒体');
    return false;
  }
  const sourceUrl = source.data.url;
  if (!sourceUrl) {
    ElMessage.warning('请先为视频选择素材');
    return false;
  }
  if (source.data.mediaToolRunning) return false;
  source.data.mediaToolRunning = true;
  try {
    const result = await runMediaToolApi(props.projectId, {
      tool: 'analyzeVideo', source: sourceUrl, canvasId: props.canvasId, nodeId: source.id,
    });
    const keyframes = result.keyframes ?? [];
    const clips = result.clips ?? [];
    if (!keyframes.length && !clips.length) {
      ElMessage.warning('没有可用的拉片结果');
      return false;
    }
    const context = {
      projectId: props.projectId, canvasId: props.canvasId,
      operationId: `media-tool:${source.id}:analyzeVideo:${crypto.randomUUID()}`,
      operationType: 'analyzeVideo', sourceNodeId: source.id,
      sourceVersion: sourceUrl,
      snapshot: {sourceUrl, scenes: result.scenes ?? []},
    };
    const frameByIndex = new Map(keyframes.map(frame => [frame.index, frame]));
    const points = (clips.length ? clips.map(clip => ({index: clip.index, time: clip.start})) : keyframes.map(frame => ({index: frame.index, time: frame.time})))
      .map(item => {
        const frame = frameByIndex.get(item.index);
        return {
          time: item.time,
          label: `镜头 ${item.index}`,
          ...(frame ? {frameUrl: frame.url, frameName: frame.name} : {}),
        };
      });
    const baseX = source.position.x + (source.dimensions?.width || storedNodeWidth(source)) + 80;
    const baseY = source.position.y;
    const created: CanvasNode[] = [];
    const analysis = createNode('frameAnalysis', {x: baseX, y: baseY});
    analysis.data = {
      ...analysis.data,
      label: '拉片分析',
      status: 'done',
      sourceVideoUrl: sourceUrl,
      mediaSourceNodeId: source.id,
      analysisPoints: points,
      text: points.map(point => `${point.label} ${point.time.toFixed(1)}s`).join('\n'),
      message: `识别到 ${points.length} 个镜头`,
      projectId: props.projectId,
      canvasId: props.canvasId,
    };
    created.push(analysis);
    if (result.audio) {
      const audio = createNode('audio', {x: baseX + (analysis.dimensions?.width || 300) + 80, y: baseY});
      audio.data = {
        ...audio.data,
        label: '原音轨',
        mediaName: result.audio.name,
        status: 'done',
        url: result.audio.url,
        projectId: props.projectId,
        canvasId: props.canvasId,
      };
      created.push(audio);
    }
    clips.forEach((clip, index) => {
      const column = index % 2;
      const row = Math.floor(index / 2);
      const video = createNode('video', {x: baseX + column * 320, y: baseY + 360 + row * 300});
      video.data = {
        ...video.data,
        label: `镜头 ${clip.index} 片段`,
        mediaName: clip.name,
        status: 'done',
        url: clip.url,
        projectId: props.projectId,
        canvasId: props.canvasId,
      };
      created.push(video);
    });
    const graph = {
      nodes: nodes.value as unknown as ResultGraph['nodes'],
      edges: edges.value as unknown as ResultGraph['edges'],
    };
    const applied = applyResultOperation(context, {projectId: props.projectId, canvasId: props.canvasId}, graph, {
      nodes: created as unknown as ResultGraphNode[],
      edges: created.map(node => resultDerivedEdge(context, node.id) as unknown as ResultGraphEdge),
    });
    if (!applied) {
      ElMessage.warning('结果已过期或重复，未写入画布');
      return false;
    }
    history.commit();
    ElMessage.success(`拉片完成：${points.length} 个镜头，${keyframes.length} 张关键帧${result.audio ? '，已提取原音轨' : ''}`);
    return true;
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '拉片分析失败');
    return false;
  } finally {
    source.data.mediaToolRunning = false;
  }
}

function branchInputs(ids: string[], type: 'imageGeneration' | 'videoGeneration') {
  const sources = [...new Set(ids)].map(id => flow.findNode(id));
  if (!sources.length) return;
  if (sources.some(source => !reusableInputKind(source))) {
    ElMessage.warning('请选择已有内容的图片或文本素材后再生成');
    return;
  }
  const ready = sources.filter(source => !!source);
  if (type === 'videoGeneration') {
    const shotIds = [...new Set(ready.map(source => source.data?.shotId).filter((id): id is string => typeof id === 'string' && !!id))];
    if (shotIds.length === 1) {
      const existing = nodes.value.find(node => node.type === 'videoGeneration' && !node.data.agentManaged && node.data.shotId === shotIds[0]);
      if (existing) {
        ElMessage.info('本镜已有视频节点，已定位原节点；请在该节点调整首帧或生成新版本');
        deselectAll();
        existing.selected = true;
        void nextTick().then(() => flow.fitView({nodes: [existing.id], padding: .5, maxZoom: 1, duration: 250}));
        return existing;
      }
    }
  }
  history.commit();
  const node = createNode(type, {
    x: Math.max(...ready.map(source => source.computedPosition.x + (source.dimensions.width || storedNodeWidth(source)))) + 80,
    y: Math.min(...ready.map(source => source.computedPosition.y)),
  });
  node.data.projectId = props.projectId;
  node.data.canvasId = props.canvasId;
  const boundSource = ready.find(source => source.data?.shotId && !source.data.agentManaged);
  if (boundSource) Object.assign(node.data, {
    shotId: boundSource.data.shotId,
    assetIds: [...(boundSource.data.assetIds || [])],
    characterLooks: JSON.parse(JSON.stringify(boundSource.data.characterLooks || []))
  });
  // Stack branches instead of hiding a prior branch under a new node.
  for (const other of [...flow.getNodes.value].sort((a, b) => a.computedPosition.y - b.computedPosition.y)) {
    if (Math.abs(other.computedPosition.x - node.position.x) < (other.dimensions.width || storedNodeWidth(other)) + 48 && Math.abs(other.computedPosition.y - node.position.y) < (other.dimensions.height || 170) + 80) node.position.y = other.computedPosition.y + (other.dimensions.height || 170) + 80;
  }
  deselectAll();
  node.selected = true;
  flow.addNodes(node);
  for (const source of ready) {
    const kind = reusableInputKind(source)!;
    onConnect({
      source: source.id,
      sourceHandle: kind,
      target: node.id,
      targetHandle: kind === 'text' ? 'prompt' : type === 'imageGeneration' ? 'reference' : 'image'
    });
  }
  void nextTick().then(() => flow.fitView({nodes: [node.id], padding: 0.5, maxZoom: 1, duration: 250}));
  return node;
}

function applyImageEdit(result: ImageEditResult) {
  const source = flow.findNode(result.sourceId);
  if (!source || source.data.url !== result.sourceUrl) {
    ElMessage.warning('原图片已变化，请重新打开图片编辑');
    editingImage.value = undefined;
    return;
  }
  history.commit();
  let sourceId = result.sourceId;
  if (result.url) {
    const image = createNode('image', {
      x: source.computedPosition.x,
      y: source.computedPosition.y + (source.dimensions.height || 280) + 100
    });
    Object.assign(image.data, {
      label: `${source.data.label} · ${result.label}`,
      url: result.url,
      mediaName: `${result.label}.png`,
      status: 'done'
    });
    deselectAll();
    image.selected = true;
    flow.addNodes(image);
    sourceId = image.id;
  }
  if (result.prompt) {
    const node = branchInputs([sourceId], 'imageGeneration');
    if (node) Object.assign(node.data, {
      label: `${source.data.label} · ${result.label}`,
      prompt: result.prompt,
      modelId: result.modelId,
      params: result.params,
      ...(result.maskUrl ? {
        imageEdit: {
          sourceUrl: result.url || result.sourceUrl,
          maskUrl: result.maskUrl,
          mode: result.mode
        }
      } : {})
    });
  } else void nextTick().then(() => flow.fitView({nodes: [sourceId], padding: 0.5, maxZoom: 1, duration: 200}));
  editingImage.value = undefined;
}

async function refreshProjectCanvases() {
  loadingCanvases.value = true;
  try {
    projectCanvases.value = (await getProject(props.projectId)).canvases;
  } catch {
    /* 画布列表失败不影响当前画布编辑 */
  } finally {
    loadingCanvases.value = false;
  }
}

async function onCanvasCommand(command: string) {
  if (command === props.canvasId || leaving.value) return;
  leaving.value = true;
  let navigated = false;
  try {
    if (command === "__delete__") {
      const accepted = await ElMessageBox.confirm(
          `删除画布「${nameDraft.value}」后无法恢复，确定继续吗？`,
          "删除当前画布",
          {confirmButtonText: "删除", cancelButtonText: "取消", type: "warning"},
      ).then(() => true).catch(() => false);
      if (!accepted || !await flushSave()) return;
      await deleteCanvas(props.canvasId);
      canvasDeleted = true;
      const target = projectCanvases.value
          .filter((item) => item.id !== props.canvasId)
          .sort((left, right) => right.updatedAt - left.updatedAt)[0];
      navigated = true;
      if (target) emit("open-canvas", target);
      else emit("back");
      ElMessage.success("画布已删除");
      return;
    }
    if (!await flushSave()) return;
    if (command !== "__create__") {
      const target = projectCanvases.value.find((item) => item.id === command);
      if (target) {
        navigated = true;
        emit("open-canvas", target);
      }
      return;
    }
    loadingCanvases.value = true;
    const created = await createProjectCanvas(props.projectId);
    navigated = true;
    emit("open-canvas", {...created, updatedAt: Date.now()});
    ElMessage.success("已创建「" + created.name + "」");
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : "切换画布失败");
  } finally {
    loadingCanvases.value = false;
    leaving.value = false;
  }
}

async function leaveCanvas() {
  if (leaving.value) return;
  leaving.value = true;
  // A failed load must never write an empty document back to the server.
  const saved = await flushSave();
  leaving.value = false;
  if (saved) emit("back");
}

async function startProductionAction(action: "start" | "resume" | "merge" | "remix" | "retry" | "regenerate", shotId?: string) {
  try {
    await productionSync.update(action, shotId);
  } catch (error) {
    if (["MODEL_SELECTION_REQUIRED", "MODEL_UNAVAILABLE"].includes((error as {
      errorCode?: string
    })?.errorCode || "")) openModelSetup("video");
    throw error;
  }
}

async function mergeOrStart() {
  if (production.value?.status === "stopping") throw new Error("项目正在停止，请等待取消确认后再继续");
  // “进入画布精修”后应以当前画布内容制作，先把刚编辑的提示词和参数落盘。
  const mergeNode = nodes.value.find((node) => node.type === "videoMerge" && !node.data.agentManaged);
  if (mergeNode) syncMergeNodeData(mergeNode);
  if (!await flushSave()) throw new Error("画布尚未保存，无法开始制作");
  if (!production.value) return startProductionAction("start");
  if (production.value.status === "failed" || production.value.status === "paused") return startProductionAction("remix");
  return startProductionAction("remix");
}

async function regenerateShot(shotId: string) {
  if (!shotId) throw new Error("当前视频节点没有关联镜头");
  if (!await flushSave()) throw new Error("画布尚未保存，无法生成新版本");
  await startProductionAction("regenerate", shotId);
}

provide(productionContextKey, {
  state: production,
  merge: mergeOrStart,
  retry: () => startProductionAction("retry"),
  regenerate: regenerateShot,
});

onMounted(async () => {
  window.addEventListener("keydown", onKeydown, true);
  window.addEventListener("keyup", onKeyup);
  window.addEventListener("blur", resetTemporaryHand);
  window.addEventListener("pointerdown", onGlobalPointerDown, true);
  flow.onConnectEnd(onConnectEnd);
  flow.onConnectStart((params) => {
    if (!params.nodeId || !params.handleType) return;
    connectionStart = {nodeId: params.nodeId, handleId: params.handleId ?? null, type: params.handleType};
  });
  flow.onPaneContextMenu(onPaneContextMenu);
  flow.onSelectionContextMenu(onSelectionContextMenu);
  flow.onEdgeClick(onEdgeClick);
  flow.onMoveStart(closeAllMenus);
  flow.onMove(scheduleComposerPosition);
  flow.onNodeDrag(({node}) => {
    updateAlignmentGuides(node);
    scheduleComposerPosition();
  });
  flow.onNodeDragStop(applyAlignmentSnap);
  flow.onSelectionDrag(scheduleComposerPosition);
  flow.onNodesChange(scheduleComposerPosition);
  flow.onPaneClick(() => deselectAll());
  window.addEventListener('resize', scheduleComposerPosition);
  window.addEventListener('scroll', scheduleComposerPosition, true);
  flow.onNodeDragStart(() => {
    edgeMenu.value = undefined;
  });
  flow.onNodeDragStop(({node}) => {
    if (node.data.agentManaged) {
      flow.updateNodeData(node.id, {layoutMode: 'manual'});
      scheduleAgentLayout();
    }
  });
  try {
    let seeded = false;
    let requiresStoryboardLayout = false;
    let initializedFromProps = false;
    const document = await loadCanvas(props.canvasId);
    await persistence.recoverDraft();
    persistence.adoptRevision(canvasDocumentRevision(document));
    documentMeta.value = {...(document.meta ?? {})};
    nodes.value = ((document.nodes ?? []) as CanvasNode[]).map((storedNode) => {
      const node = normalizeCanvasNode(storedNode);
      if (node.style?.width !== storedNode.style?.width || node.data?.width !== storedNode.data?.width) seeded = true;
      return node;
    });
    productionSync.initializeWatermark();
    if (document.meta?.storyboard && documentMeta.value.storyboardCanvasLayoutVersion !== 1) {
      seeded = true;
      requiresStoryboardLayout = true;
    }
    const loadedEdges = (document.edges ?? []) as CanvasEdge[];
    edges.value = normalizeStoryboardEdges(nodes.value, loadedEdges);
    if (JSON.stringify(edges.value.map(toStoredEdge)) !== JSON.stringify(loadedEdges.map(toStoredEdge))) {
      seeded = true;
    }
    for (const node of nodes.value) {
      if (node.type !== "videoGeneration" || !node.data.referenceImageUrl || node.data.referenceSourceType) continue;
      const edge = edges.value.find((item) => item.target === node.id && item.targetHandle === "image");
      const sourceNode = edge ? nodes.value.find((item) => item.id === edge.source) : undefined;
      const sourceUrl = typeof sourceNode?.data?.url === "string" ? sourceNode.data.url.trim() : "";
      const source = sourceNode?.type === "image" && sourceUrl ? {
        type: "imageNode" as const,
        nodeId: sourceNode.id,
        url: sourceUrl,
        name: String(sourceNode.data.mediaName || sourceNode.data.label || "参考图片"),
      } : undefined;
      if (migrateLegacyFrameReference(node.data, source)) seeded = true;
    }
    if (document.meta?.storyboard && !nodes.value.some((node) => node.type === "videoMerge")) {
      const mergeNode = createNode("videoMerge", {x: 830, y: 80});
      syncMergeNodeData(mergeNode);
      nodes.value.push(mergeNode);
      seeded = true;
      requiresStoryboardLayout = true;
    }
    const shotOrder = orderedShotIds();
    for (const node of nodes.value) {
      if (node.type === "videoGeneration" || node.type === "imageGeneration") {
        if (node.data.projectId !== props.projectId) {
          node.data.projectId = props.projectId;
          seeded = true;
        }
        if (node.data.canvasId !== props.canvasId) {
          node.data.canvasId = props.canvasId;
          seeded = true;
        }
      }
      if (node.type === "videoGeneration") {
        if (node.data.referenceLockPending) {
          node.data.referenceLockPending = false;
          seeded = true;
        }
      }
      if (node.type !== "videoMerge") continue;
      const hadShotOrder = Array.isArray(node.data.shotOrder) && node.data.shotOrder.length > 0;
      if (syncMergeNodeData(node, shotOrder)) seeded = true;
      if (!hadShotOrder && shotOrder.length) requiresStoryboardLayout = true;
    }
    await nextTick();
    if (document.viewport) flow.setViewport(document.viewport);
    if (!nodes.value.length && props.initialStoryboard?.shots?.length) {
      const createdNodes: CanvasNode[] = [];
      props.initialStoryboard.shots.forEach((shot, index) => {
        const x = 80;
        const y = 80 + index * 492;
        const scriptNode = createNode("storyboardShot", {x, y});
        scriptNode.data.label = shot.title || `镜头 ${index + 1}`;
        const script = shot.script || shot.prompt;
        const videoPrompt = shot.videoPrompt || shot.prompt;
        scriptNode.data.text = [
          `脚本：${script}`,
          `成片时长：${shot.targetDuration || shot.duration} 秒`,
          `运镜：${shot.camera}`,
          shot.subtitle ? `字幕：${shot.subtitle}` : "",
          shot.overlayText ? `后期叠加文案：${shot.overlayText}` : "",
          shot.narration ? `${shot.voiceType || "旁白"}${shot.narrationRole ? `（${shot.narrationRole}）` : ""}：${shot.narration}` : "",
          shot.audioCue ? `音效 / 配音提示：${shot.audioCue}` : "",
          shot.transition ? `转场：${shot.transition}` : "",
          shot.screenText ? `画面内文字：${shot.screenText}` : "",
        ].filter(Boolean).join("\n\n");
        scriptNode.data.storyboardId = props.initialStoryboard?.id || "storyboard";
        scriptNode.data.shotId = shot.id;
        scriptNode.data.script = script;
        scriptNode.data.videoPrompt = videoPrompt;
        scriptNode.data.sourcePrompt = props.initialPrompt;
        scriptNode.data.camera = shot.camera;
        scriptNode.data.narration = shot.narration;
        scriptNode.data.narrationRole = shot.narrationRole;
        scriptNode.data.voiceType = shot.voiceType;
        scriptNode.data.subtitle = shot.subtitle;
        scriptNode.data.screenText = shot.screenText;
        scriptNode.data.overlayText = shot.overlayText;
        scriptNode.data.audioCue = shot.audioCue;
        scriptNode.data.transition = shot.transition;
        scriptNode.data.duration = shot.duration;
        scriptNode.data.targetDuration = shot.targetDuration || shot.duration;
        scriptNode.data.modelDuration = shot.modelDuration;
        scriptNode.data.shotNumber = index + 1;
        scriptNode.data.storyBeat = shot.storyBeat;
        scriptNode.data.startState = shot.startState;
        scriptNode.data.action = shot.action;
        scriptNode.data.endState = shot.endState;
        scriptNode.data.continuityFrom = shot.continuityFrom;
        scriptNode.data.continuityNotes = shot.continuityNotes;
        scriptNode.data.storyBible = props.initialStoryboard?.storyBible;
        const videoNode = createNode("videoGeneration", {x: x + storedNodeWidth(scriptNode) + 56, y});
        videoNode.data.projectId = props.projectId;
        videoNode.data.canvasId = props.canvasId;
        videoNode.data.label = `视频 ${index + 1}`;
        videoNode.data.prompt = videoPrompt;
        videoNode.data.storyboardId = props.initialStoryboard?.id || "storyboard";
        videoNode.data.shotId = shot.id;
        videoNode.data.shotNumber = index + 1;
        videoNode.data.script = script;
        videoNode.data.videoPrompt = videoPrompt;
        videoNode.data.effectiveVideoPrompt = shot.effectiveVideoPrompt || videoPrompt;
        videoNode.data.storyBeat = shot.storyBeat;
        videoNode.data.startState = shot.startState;
        videoNode.data.action = shot.action;
        videoNode.data.endState = shot.endState;
        videoNode.data.continuityFrom = shot.continuityFrom;
        videoNode.data.continuityNotes = shot.continuityNotes;
        videoNode.data.narration = shot.narration;
        videoNode.data.narrationRole = shot.narrationRole;
        videoNode.data.voiceType = shot.voiceType;
        videoNode.data.subtitle = shot.subtitle;
        videoNode.data.screenText = shot.screenText;
        videoNode.data.overlayText = shot.overlayText;
        videoNode.data.audioCue = shot.audioCue;
        videoNode.data.transition = shot.transition;
        videoNode.data.duration = shot.targetDuration || shot.duration;
        videoNode.data.targetDuration = shot.targetDuration || shot.duration;
        const targetDuration = Number(shot.targetDuration || shot.duration);
        videoNode.data.modelDuration = shot.modelDuration || targetDuration;
        videoNode.data.storyBible = props.initialStoryboard?.storyBible;
        videoNode.data.promptSyncStatus = "synced";
        videoNode.data.visualContinuity = "text";
        videoNode.data.sourcePrompt = props.initialPrompt;
        videoNode.data.modelId = props.initialStoryboard?.videoModelId;
        videoNode.data.model = props.initialStoryboard?.videoModelId;
        videoNode.data.params = {
          ratio: props.initialStoryboard?.ratio || "16:9",
          duration: videoNode.data.modelDuration
        };
        createdNodes.push(scriptNode, videoNode);
      });
      const mergeNode = createNode("videoMerge", {x: 830, y: 80 + props.initialStoryboard.shots.length * 492});
      mergeNode.data.label = props.initialStoryboard.shots.length === 1 ? "成片输出" : "合并成片";
      mergeNode.data.projectId = props.projectId;
      mergeNode.data.canvasId = props.canvasId;
      mergeNode.data.totalShots = props.initialStoryboard.shots.length;
      mergeNode.data.shotOrder = props.initialStoryboard.shots.map((shot) => shot.id);
      mergeNode.data.audioPlan = props.initialStoryboard.audioPlan;
      mergeNode.data.timelineTargetDuration = props.initialStoryboard.duration;
      createdNodes.push(mergeNode);
      nodes.value = createdNodes;
      edges.value = normalizeStoryboardEdges(nodes.value, []);
      seeded = true;
      initializedFromProps = true;
      requiresStoryboardLayout = true;
    } else if (!nodes.value.length && props.initialPrompt?.trim() && !props.initialStoryboard) {
      const node = createNode("text", {x: 120, y: 140});
      node.data.text = props.initialPrompt.trim();
      nodes.value = [node];
      seeded = true;
      await nextTick();
      await flow.fitView({padding: 0.4, maxZoom: 1.2});
    }
    if (seeded) {
      documentMeta.value = {
        ...documentMeta.value,
        name: nameDraft.value,
        sourcePrompt: documentMeta.value.sourcePrompt || props.initialPrompt || "",
        ...(initializedFromProps ? {
          storyboard: {
            ...props.initialStoryboard,
            originalPrompt: props.initialPrompt
          }
        } : {}),
      };
      if (requiresStoryboardLayout) {
        await waitForNodeMeasurements();
        layoutCanvas(flow);
        documentMeta.value.storyboardCanvasLayoutVersion = 1;
        await waitForNodeMeasurements();
        await flow.fitView({padding: 0.16, maxZoom: 1.05});
      }
    }
    history.reset();
    loaded.value = true;
    persistence.initialize(seeded ? null : persistedSnapshot());
    const imageCreation = documentMeta.value.imageCreation as { focusNodeId?: string; focused?: boolean } | undefined;
    if (imageCreation?.focusNodeId && !imageCreation.focused) {
      await waitForNodeMeasurements();
      await flow.fitView({nodes: [imageCreation.focusNodeId], padding: 0.3, maxZoom: 1});
      documentMeta.value.imageCreation = {...imageCreation, focused: true};
      seeded = true;
    }
    if (seeded) await save(true);
    const assistantUi = await readAssistantUi(props.projectId).catch(() => ({visible: true} as Awaited<ReturnType<typeof readAssistantUi>>));
    assistantConversationId.value = assistantUi.conversationId || 'default';
    agentVisible.value = assistantUi.visible ?? true;
    await initializeAssistant();
    scheduleAgentLayout();
    agentSync.start();
    await refreshProduction();
    if (props.initialFocusNodeId) {
      await waitForNodeMeasurements();
      await focusDocumentNode(props.initialFocusNodeId);
    }
  } catch (error) {
    loadError.value = error instanceof Error ? error.message : "未知错误";
    persistence.failLoading();
  } finally {
    loading.value = false;
  }
});

onMounted(() => productionSync.start(window));
onMounted(() => {
  void refreshProjectCanvases();
});
onMounted(() => {
  void loadAgentModels();
  window.addEventListener('model-settings-changed', loadAgentModels);
});

onBeforeUnmount(() => {
  composerResizeObserver?.disconnect();
  if (agentLayoutTimer) clearTimeout(agentLayoutTimer);
  agentResizeObserver?.disconnect();
  agentSync.dispose();
  productionSync.dispose();
  persistence.dispose();
  window.removeEventListener('model-settings-changed', loadAgentModels);
  window.removeEventListener("keydown", onKeydown, true);
  window.removeEventListener("keyup", onKeyup);
  window.removeEventListener("blur", resetTemporaryHand);
  window.removeEventListener("pointerdown", onGlobalPointerDown, true);
  window.removeEventListener('resize', scheduleComposerPosition);
  window.removeEventListener('scroll', scheduleComposerPosition, true);
  if (composerFrame) cancelAnimationFrame(composerFrame);
  if (commitTimer) clearTimeout(commitTimer);
  if (loaded.value && !leaving.value) void save();
});

watch([nodes, edges], () => {
  if (!loaded.value || arrangingCanvas) return;
  if (commitTimer) clearTimeout(commitTimer);
  commitTimer = setTimeout(() => history.commit(), 420);
}, {deep: true});

watch([nodes, edges, nameDraft, documentMeta, () => flow.viewport.value], () => {
  if (!loaded.value) return;
  persistence.changed();
}, {deep: true});

defineExpose({flushSave});

// ---------- 菜单 ----------
function openAddMenu(
    clientX: number,
    clientY: number,
    items: MenuSpec[],
    position = flow.screenToFlowCoordinate({x: clientX, y: clientY}),
    handle?: typeof addMenu.handle,
) {
  ctxMenu.visible = false;
  edgeMenu.value = undefined;
  addMenu.visible = true;
  addMenu.x = clientX;
  addMenu.y = clientY;
  addMenu.items = items;
  addMenu.position = position;
  addMenu.handle = handle;
  addMenu.sources = [];
}

function openToolbarAddMenu(event: MouseEvent) {
  const bounds = workspace.value?.getBoundingClientRect();
  if (!bounds) return;
  openAddMenu(event.clientX, event.clientY, menuSpecs, flow.screenToFlowCoordinate({
    x: bounds.left + bounds.width / 2,
    y: bounds.top + bounds.height / 2
  }));
}

async function focusDocumentNode(id: string) {
  activeView.value = 'canvas';
  const target = nodes.value.find(node => node.id === id);
  if (!target) {
    const asset = agentState.value?.artifacts.assets.find(item => agentNodeId('asset', item.id) === id);
    if (asset) {
      agentVisible.value = true;
      await nextTick();
      assistantPanel.value?.openAsset(asset.id);
      return;
    }
  }
  const parent = nodes.value.find(node => node.id === target?.parentNode);
  if (parent?.data.layoutCollapsed) {
    parent.data.layoutCollapsed = false;
    await measureAgentLayout();
  }
  if (target?.hidden && onlyProblemNodes.value) onlyProblemNodes.value = false;
  await nextTick();
  flow.removeSelectedElements();
  const node = flow.findNode(id);
  if (node) flow.addSelectedNodes([node]);
  await flow.fitView({nodes: [id], padding: 0.4, maxZoom: 1.2, duration: 250});
}

async function locateProjectFile(location: ProjectFileLocation) {
  try {
    if (location.canvasId === props.canvasId) {
      if (location.nodeId) await focusDocumentNode(location.nodeId);
      else activeView.value = 'canvas';
      return;
    }
    if (!await flushSave()) throw new Error('当前画布尚未保存，请保存后重试。');
    const detail = await getProject(props.projectId);
    const target = detail.canvases.find(canvas => canvas.id === location.canvasId);
    if (!target) throw new Error('关联画布已不存在，请刷新项目文件。');
    emit('open-canvas', {...target, focusNodeId: location.nodeId});
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '打开关联画布失败');
  }
}

watch(activeView, () => closeAllMenus());
watch([composerSelection, activeView, agentVisible, assetsVisible], () => {
  void nextTick(scheduleComposerPosition);
});
watch(composerVisible, visible => {
  if (!visible) composerPositionReady.value = false;
});
watch(() => composerSelection.value?.data, refreshComposerPosition, {deep: true});
watch(agentVisible, value => {
  if (loaded.value) void updateAssistantUi(props.projectId, {visible: value}).catch(error => ElMessage.error(error.message));
});

function closeAddMenu() {
  addMenu.visible = false;
  addMenu.handle = undefined;
  addMenu.sources = [];
}

function closeContextMenu() {
  ctxMenu.visible = false;
  ctxMenu.target = "";
  ctxMenu.nodeId = "";
}

function closeAllMenus() {
  closeAddMenu();
  closeContextMenu();
  edgeMenu.value = undefined;
}

function onGlobalPointerDown(event: PointerEvent) {
  // If the page regained focus while Ctrl was already held, recover the
  // temporary hand state from the pointer event itself.
  if (tool.value === "move" && event.button === 0 && event.ctrlKey && workspace.value?.contains(event.target as Node)) {
    controlPressed.value = true;
  }
  const target = event.target as HTMLElement | null;
  if (!target) return;
  if (addMenu.visible && !target.closest(".addNodeMenu")) closeAddMenu();
  if (ctxMenu.visible && !target.closest(".canvasMenuPanel")) closeContextMenu();
}

function onCanvasDblClick(event: MouseEvent) {
  if (activeView.value !== 'canvas') return;
  const target = event.target as HTMLElement;
  if (!target.closest(".vue-flow__pane")) return;
  openAddMenu(event.clientX, event.clientY, menuSpecs);
}

function onPaneContextMenu(event: MouseEvent) {
  event.preventDefault();
  showContextMenu(event.clientX, event.clientY, [
    {key: "add", label: "添加节点"},
    {key: "upload", label: "上传文件"},
    {key: "divider", label: ""},
    {key: "undo", label: "撤销", disabled: !history.canUndo.value},
    {key: "redo", label: "重做", disabled: !history.canRedo.value},
    {key: "paste", label: "粘贴", disabled: !clipboard},
    {key: "divider", label: ""},
    {key: "arrange", label: "整理画布"},
    {key: "compact", label: "整理为紧凑节点…"},
  ], "canvas", flow.screenToFlowCoordinate({x: event.clientX, y: event.clientY}));
}

function onSelectionContextMenu({event, nodes: selection}: { event: MouseEvent; nodes: GraphNode[] }) {
  event.preventDefault();
  const mediaCount = selection.filter((node) => typeof node.data?.url === "string" && !!node.data.url).length;
  const canArrange = canArrangeNodes(selection as unknown as ArrangeNode[], nodes.value as unknown as ArrangeNode[]);
  const canGroup = canGroupNodes(selection as unknown as ArrangeNode[], nodes.value as unknown as ArrangeNode[]);
  showContextMenu(event.clientX, event.clientY, [
    {key: "duplicate", label: "创建副本"},
    {key: "compact", label: "整理为紧凑节点…"},
    {key: "horizontal", label: "水平排列", disabled: !canArrange},
    {key: "vertical", label: "垂直排列", disabled: !canArrange},
    {key: "grid", label: "宫格排列", disabled: !canArrange},
    {key: "divider", label: ""},
    {key: "saveAsset", label: `添加到素材库${mediaCount > 1 ? `（${mediaCount} 个）` : ""}`, disabled: !mediaCount},
    {key: "divider", label: ""},
    {key: "group", label: "打组", disabled: !canGroup},
    {key: "ungroup", label: "解组", disabled: !selection.some((node) => node.type === "canvasGroup")},
    {key: "delete", label: "删除选中节点", danger: true},
  ], "selection", flow.screenToFlowCoordinate({x: event.clientX, y: event.clientY}));
}

function openNodeMenu(id: string, event: MouseEvent) {
  const node = nodes.value.find((item) => item.id === id);
  const hasMedia = !!node && typeof node.data?.url === "string" && !!node.data.url;
  const canPickAsset = node?.type === "image" || node?.type === "video";
  showContextMenu(event.clientX, event.clientY, [
    {key: "duplicate", label: "创建副本"},
    {key: "copy", label: "复制节点"},
    ...(!node?.data.agentManaged && node?.type !== 'canvasGroup' ? [{key: "rename", label: "重命名…"}] : []),
    {key: "divider", label: ""},
    ...(canPickAsset ? [{key: "pickAsset", label: "从素材库选择…"}] : []),
    ...(hasMedia ? [{key: "saveAsset", label: "添加到素材库…"}] : []),
    ...(canPickAsset || hasMedia ? [{key: "divider", label: ""}] : []),
    {key: "delete", label: "删除节点", danger: true},
  ], "node", flow.screenToFlowCoordinate({x: event.clientX, y: event.clientY}), node?.type === "canvasGroup" ? id : id);
}

function showContextMenu(
    clientX: number,
    clientY: number,
    items: ContextMenuItem[],
    target: string,
    position: { x: number; y: number },
    nodeId = "",
) {
  addMenu.visible = false;
  ctxMenu.visible = true;
  ctxMenu.x = clientX;
  ctxMenu.y = clientY;
  ctxMenu.target = target;
  ctxMenu.position = position;
  ctxMenu.nodeId = nodeId;
  ctxMenu.items = items
      .filter((item, index, all) => !(item.key === "divider" && (index === 0 || index === all.length - 1 || all[index - 1]?.key === "divider")));
}

function onContextSelect(key: string) {
  const {target, nodeId, position} = ctxMenu;
  closeContextMenu();
  if (key === "add") return openAddMenu(ctxMenu.x, ctxMenu.y, menuSpecs, position);
  if (key === "upload") return pickUpload();
  if (key === "undo") return void history.undo();
  if (key === "redo") return void history.redo();
  if (key === "paste") return void pasteNodes(position);
  if (key === "arrange") return arrangeCanvas();
  if (key === "compact") return void compactCanvas();
  if (key === "duplicate") return target === "node" ? void duplicateNode(nodeId) : void duplicateSelection();
  if (key === "copy") return void copyNode(nodeId);
  if (key === "rename") return void renameNode(nodeId);
  if (key === "saveAsset") return void saveNodesToAssets(target === "node" ? [nodeId] : selectedIds());
  if (key === "pickAsset") return void pickAssetForNode(nodeId);
  if (key === "delete") return target === "node" ? removeNode(nodeId) : deleteSelection();
  if (key === "group") return groupSelection();
  if (key === "ungroup") return ungroupSelection();
  if (key === "horizontal" || key === "vertical" || key === "grid") return arrangeSelection(flow, key);
}

async function renameNode(id: string) {
  const node = nodes.value.find(item => item.id === id);
  if (!node || node.data.agentManaged || node.type === 'canvasGroup') return;
  const result = await ElMessageBox.prompt('节点名称', '重命名节点', {
    inputValue: node.data.label, inputPattern: /\S/, inputErrorMessage: '请输入节点名称',
    confirmButtonText: '保存', cancelButtonText: '取消',
  }).catch(() => undefined);
  const label = result?.value?.trim();
  if (label && label !== node.data.label) flow.updateNodeData(id, {label});
}

// ---------- 节点创建与连线 ----------
function onConnect(connection: Connection) {
  if (!connection.source || !connection.target || connection.source === connection.target) return false;
  const target = flow.findNode(connection.target);
  const source = flow.findNode(connection.source);
  if (target?.data.agentManaged && (agentRunning(agentState.value) || !['asset', 'image'].includes(String(target.data.agentKind)) || connection.targetHandle !== 'reference' || !['asset', 'image', 'reference'].includes(String(source?.data.agentKind)))) {
    void ElMessage.info('暂停后可将项目参考或资产连接到图片节点；其他制作关系由工程维护');
    return false;
  }
  if (!validateConnection(connection, {
    sourceHandles: nodeHandles(source?.type, 'source'),
    targetHandles: nodeHandles(target?.type, 'target'),
    edges: edges.value,
  })) return false;
  const targetPort = findPort(target?.type, connection.targetHandle ?? undefined, 'target');
  if (target && targetPort?.dataType === 'image') target.data.referenceMode = 'live';
  edges.value = normalizeStoryboardEdges(nodes.value, [...edges.value, {
    ...connection,
    id: crypto.randomUUID(),
    type: 'simplebezier'
  } as CanvasEdge]);
  return true;
}

function onConnectEnd(event?: MouseEvent | TouchEvent) {
  const start = connectionStart;
  connectionStart = undefined;
  const handle = flow.connectionStartHandle.value;
  const point = event ? ("changedTouches" in event ? event.changedTouches[0] : event) : undefined;
  const nodeId = handle?.nodeId ?? start?.nodeId;
  const handleId = handle?.id ?? start?.handleId ?? null;
  const handleType = (handle?.type ?? start?.type) as "source" | "target" | undefined;
  if (!event || !nodeId || !handleType || flow.connectionStatus.value === "valid") return;
  if (!point) return;
  const target = point ? document.elementFromPoint(point.clientX, point.clientY) : undefined;
  if (!target?.classList.contains("vue-flow__pane")) return;
  const node = flow.findNode(nodeId);
  if (!node || !specOf(node.type)) return;
  const items = filterTargets({type: handleType, nodeType: node.type, handleId: handleId ?? ""});
  openAddMenu(
      point.clientX,
      point.clientY,
      items,
      flow.screenToFlowCoordinate({x: point.clientX, y: point.clientY}),
      {nodeId: node.id, handleId, type: handleType},
  );
}

async function createFromMenu(type: NodeType) {
  const {position, handle} = addMenu;
  const sources = [...addMenu.sources];
  closeAddMenu();
  const node = createNode(type, position);
  if (type === "videoGeneration" || type === "imageGeneration") {
    node.data.projectId = props.projectId;
    node.data.canvasId = props.canvasId;
  }
  node.selected = true;
  deselectAll();
  node.selected = true;
  flow.addNodes(node);
  await nextTick();
  if (handle) connectNewNode(node.id, type, handle);
  if (sources.length) connectSelection(sources, 0, 0, node.id);
}

function connectSelection(sourceIds: string[], x: number, y: number, targetId?: string) {
  const sources = sourceIds.map(id => flow.findNode(id)).filter(node => !!node && !!specOf(node.type)?.outputs.length);
  if (!sources.length) return;
  const compatible = (type: string | undefined) => sources.every(source => specOf(source!.type)!.outputs.some(output => specOf(type)?.inputs.some(input => input.dataType === output.dataType)));
  if (!targetId) {
    openAddMenu(x, y, menuSpecs.filter(spec => compatible(spec.type)));
    addMenu.sources = sources.map(node => node!.id);
    return;
  }
  const target = flow.findNode(targetId);
  if (!target || !compatible(target.type) || sources.some(source => source!.id === targetId)) return void ElMessage.warning('该节点无法接收选中的全部素材，请选择图片或视频生成节点');
  for (const source of sources) {
    const output = specOf(source!.type)!.outputs.find(output => specOf(target.type)!.inputs.some(input => input.dataType === output.dataType))!;
    const input = specOf(target.type)!.inputs.find(input => input.dataType === output.dataType)!;
    onConnect({source: source!.id, sourceHandle: output.id, target: targetId, targetHandle: input.id});
  }
}

function connectNewNode(id: string, type: NodeType, handle: NonNullable<typeof addMenu.handle>) {
  const startNode = flow.findNode(handle.nodeId);
  const spec = specOf(type);
  if (!startNode || !spec) return;
  const startPort = findPort(startNode.type, handle.handleId ?? "", handle.type);
  if (!startPort) return;
  const connection: Connection = {source: "", target: ""};
  if (handle.type === "source") {
    const port = spec.inputs.find((item) => item.dataType === startPort.dataType);
    if (!port) return void ElMessage.warning("该节点没有兼容的输入端口");
    connection.source = startNode.id;
    connection.sourceHandle = handle.handleId ?? undefined;
    connection.target = id;
    connection.targetHandle = port.id;
  } else {
    const port = spec.outputs.find((item) => item.dataType === startPort.dataType);
    if (!port) return void ElMessage.warning("该节点没有兼容的输出端口");
    connection.source = id;
    connection.sourceHandle = port.id;
    connection.target = startNode.id;
    connection.targetHandle = handle.handleId ?? undefined;
  }
  onConnect(connection);
}

function createAtCenter(type: NodeType) {
  const rect = workspace.value?.getBoundingClientRect();
  const position = rect
      ? flow.screenToFlowCoordinate({x: rect.left + rect.width / 2, y: rect.top + rect.height / 2})
      : {x: 240, y: 240};
  const width = specOf(type)?.width || 240;
  const node = createNode(type, {x: position.x - width / 2, y: position.y - 80});
  if (type === "videoGeneration" || type === "imageGeneration") {
    node.data.projectId = props.projectId;
    node.data.canvasId = props.canvasId;
  }
  deselectAll();
  node.selected = true;
  flow.addNodes(node);
}

function deselectAll() {
  edgeMenu.value = undefined;
  flow.removeSelectedNodes(flow.getSelectedNodes.value);
}

// ---------- 选择与编辑 ----------
function selectedIds() {
  return flow.getSelectedNodes.value.map((node) => node.id);
}

function copyNodes(ids: Set<string>) {
  if (!ids.size) return;
  if (nodes.value.some(node => ids.has(node.id) && node.data.agentManaged)) {
    clipboard = undefined;
    ElMessage.info('请让项目 Agent 添加或复制镜头，以保留工程引用');
    return;
  }
  const references: Record<string, { images: ClipboardReference[]; texts: ClipboardReference[] }> = {};
  for (const node of nodes.value) {
    if (!ids.has(node.id)) continue;
    const inputs = canvasInputs(nodes.value, edges.value, node.id);
    references[node.id] = {
      images: inputs.filter(item => item.kind === 'image').map(item => ({key: item.key, name: item.name})),
      texts: inputs.filter(item => item.kind === 'text').map(item => ({key: item.key, name: item.name})),
    };
  }
  clipboard = {
    nodes: nodes.value.filter((node) => ids.has(node.id)).map(toStoredNode),
    edges: edges.value.filter((edge) => ids.has(edge.source) && ids.has(edge.target)).map(toStoredEdge),
    references,
  };
}

function copySelection() {
  copyNodes(new Set(selectedIds()));
  if (clipboard) ElMessage.success(`已复制 ${clipboard.nodes.length} 个节点`);
}

function copyNode(id: string) {
  copyNodes(new Set([id]));
  if (clipboard) ElMessage.success("已复制节点");
}

async function pasteNodes(position?: { x: number; y: number }) {
  if (!clipboard?.nodes.length) return;
  const source = clipboard;
  const map = new Map(source.nodes.map((node) => [node.id, crypto.randomUUID()]));
  const roots = source.nodes.filter((node) => !node.parentNode);
  const minX = roots.length ? Math.min(...roots.map((node) => node.position.x)) : 0;
  const minY = roots.length ? Math.min(...roots.map((node) => node.position.y)) : 0;
  const base = position ?? (() => {
    const rect = workspace.value?.getBoundingClientRect();
    const point = rect
        ? flow.screenToFlowCoordinate({x: rect.left + rect.width / 2, y: rect.top + rect.height / 2})
        : {x: 240, y: 240};
    return point;
  })();
  const remapClipboardKey = (key: string) => {
    if (key === 'fixed') return key;
    const [sourceId, handle] = JSON.parse(key) as [string, string];
    const mapped = map.get(sourceId);
    return mapped ? JSON.stringify([mapped, handle]) : undefined;
  };
  const pasted = source.nodes.map((node) => {
    const copy = {
      ...structuredClone(node),
      id: map.get(node.id)!,
      parentNode: node.parentNode ? map.get(node.parentNode) : undefined,
      position: node.parentNode
          ? {...node.position}
          : {x: Math.round(base.x + (node.position.x - minX)), y: Math.round(base.y + (node.position.y - minY))},
      selected: true,
    } as CanvasNode;
    const references = source.references?.[node.id];
    if (references) {
      const nextImages = references.images.flatMap(item => remapClipboardKey(item.key) ? [{key: item.key, name: item.name}] : []);
      const nextTexts = references.texts.flatMap(item => remapClipboardKey(item.key) ? [{key: item.key, name: item.name}] : []);
      if (Array.isArray(copy.data.referenceOrder)) {
        copy.data.referenceOrder = copy.data.referenceOrder
            .map(remapClipboardKey)
            .filter((key): key is string => !!key);
      }
      for (const field of ['prompt', 'videoPrompt'] as const) {
        if (typeof copy.data[field] === 'string') {
          copy.data[field] = remapPromptReferences(copy.data[field], references.images, nextImages, references.texts, nextTexts);
        }
      }
    }
    return copy;
  });
  const pastedEdges = source.edges
      .filter((edge) => map.has(edge.source) && map.has(edge.target))
      .map((edge) => ({
        ...structuredClone(edge),
        id: crypto.randomUUID(),
        source: map.get(edge.source)!,
        target: map.get(edge.target)!
      })) as CanvasEdge[];
  deselectAll();
  nodes.value = [...nodes.value, ...pasted];
  edges.value = [...edges.value, ...pastedEdges];
  await nextTick();
}

async function duplicateSelection() {
  const ids = new Set(selectedIds());
  if (!ids.size) return;
  copyNodes(ids);
  await pasteNodes();
}

async function duplicateNode(id: string) {
  const node = nodes.value.find((item) => item.id === id);
  if (!node) return;
  const ids = new Set<string>([id]);
  for (const child of nodes.value) if (child.parentNode === id) ids.add(child.id);
  copyNodes(ids);
  await pasteNodes({x: node.position.x + 32, y: node.position.y + 32});
}

function collectWithChildren(id: string) {
  const ids = new Set<string>([id]);
  for (const node of nodes.value) if (node.parentNode === id) ids.add(node.id);
  return ids;
}

async function removeAgentNodes(ids: Set<string>) {
  if (agentBusy.value || agentRunning(agentState.value)) return void ElMessage.info('请先暂停当前制作，再移除工程内容');
  const managed = nodes.value.filter(node => ids.has(node.id) && node.data.agentManaged);
  const targets = new Map<string, { kind: 'shot' | 'asset' | 'reference'; id: string }>();
  for (const node of managed) {
    const kind = String(node.data.agentKind || '');
    if (node.type === 'canvasGroup') continue;
    if (['image', 'video'].includes(kind)) {
      if (managed.some(other => other.data.agentKind === 'shot' && other.data.targetId === node.data.targetId)) continue;
      return void ElMessage.info('分镜图和视频属于镜头；请在镜头卡片中选择“移除镜头”，已有文件与版本会保留');
    }
    if (!['shot', 'asset', 'reference'].includes(kind)) return void ElMessage.info('需求和成片入口由工程保留；可以移除镜头、资产或资料');
    targets.set(kind + ':' + node.data.targetId, {
      kind: kind as 'shot' | 'asset' | 'reference',
      id: String(node.data.targetId)
    });
  }
  if (targets.size && await agentCommand('remove', {targets: [...targets.values()]})) {
    const ordinary = nodes.value.filter(node => ids.has(node.id) && !node.data.agentManaged).map(node => node.id);
    if (ordinary.length) flow.removeNodes(ordinary, true);
  }
}

function removeNode(id: string) {
  const ids = collectWithChildren(id);
  if (nodes.value.some(node => ids.has(node.id) && node.data.agentManaged)) return void removeAgentNodes(ids);
  flow.removeNodes([...ids], true);
}

function deleteSelection() {
  const selected = flow.getSelectedNodes.value;
  if (!selected.length) return;
  const ids = new Set<string>();
  for (const node of selected) for (const id of collectWithChildren(node.id)) ids.add(id);
  if (nodes.value.some(node => ids.has(node.id) && node.data.agentManaged)) return void removeAgentNodes(ids);
  flow.removeNodes([...ids], true);
}

function groupSelection() {
  const selected = flow.getSelectedNodes.value;
  if (selected.some(node => node.data.agentManaged)) return void ElMessage.info('工程按镜头场景分组，可让项目 Agent 调整所属场景');
  const plan = planSelectionGroup(selected as unknown as ArrangeNode[], nodes.value as unknown as ArrangeNode[]);
  if (!plan) return;
  const groupId = crypto.randomUUID();
  const position = plan.position;
  const group = {
    id: groupId,
    type: "canvasGroup",
    position,
    style: {width: `${plan.width}px`, height: `${plan.height}px`},
    data: {label: "分组", color: "#808080", opacity: 25},
  } as CanvasNode;
  const regrouped = [
    group,
    ...nodes.value.map((node) => {
      if (!plan.positions.has(node.id)) return node;
      const origin = plan.positions.get(node.id)!;
      return {
        ...node,
        parentNode: groupId,
        position: {x: origin.x - position.x, y: origin.y - position.y},
        selected: false,
      };
    }),
  ];
  const oldParents = new Set(plan.roots.map(node => node.parentNode).filter((id): id is string => !!id));
  nodes.value = regrouped.filter(node => !oldParents.has(node.id) || regrouped.some(child => child.parentNode === node.id));
  ElMessage.success("已打组");
}

function ungroupSelection() {
  const groups = flow.getSelectedNodes.value.filter((node) => node.type === "canvasGroup");
  if (!groups.length) return;
  if (groups.some(node => node.data.agentManaged)) return void ElMessage.info('工程分组由镜头的场景设定维护');
  const ids = new Set(groups.map((node) => node.id));
  const positions = new Map(groups.map((node) => [node.id, {...node.position}]));
  nodes.value = nodes.value
      .filter((node) => !ids.has(node.id))
      .map((node) => {
        if (!node.parentNode || !ids.has(node.parentNode)) return node;
        const origin = positions.get(node.parentNode)!;
        return {
          ...node,
          parentNode: undefined,
          position: {x: Math.round(node.position.x + origin.x), y: Math.round(node.position.y + origin.y)},
        };
      });
  ElMessage.success("已解组");
}

// ---------- 画布操作 ----------
let arrangingCanvas = false;

function arrangeCanvas() {
  void arrangeEntireCanvas();
}

async function arrangeEntireCanvas() {
  if (arrangingCanvas) return;
  if (commitTimer) {
    clearTimeout(commitTimer);
    commitTimer = undefined;
  }
  history.commit();
  arrangingCanvas = true;
  try {
    if (agentSections.value.length) {
      for (const node of nodes.value) if (node.data.agentManaged) node.data.layoutMode = 'auto';
      await measureAgentLayout(true);
    }
    await waitForNodeMeasurements();
    const hasGroups = nodes.value.some(node => node.type === 'canvasGroup');
    if (hasGroups || agentSections.value.length) {
      const ratio = workspace.value ? Math.max(0.75, Math.min(2, workspace.value.clientWidth / Math.max(1, workspace.value.clientHeight))) : 1.6;
      const plan = planCanvasLayout(nodes.value as ArrangeNode[], edges.value, ratio);
      for (const node of nodes.value.filter(item => !item.parentNode)) {
        const position = plan.get(node.id);
        if (position) flow.updateNode(node.id, {position});
        if (node.data.agentManaged) flow.updateNodeData(node.id, {layoutMode: 'manual'});
      }
    } else {
      layoutCanvas(flow);
    }
    await nextTick();
    await flow.fitView({padding: 0.12, minZoom: 0.52, maxZoom: 1.05, duration: 320});
    history.commit();
  } finally {
    arrangingCanvas = false;
  }
}

async function compactCanvas() {
  const candidates = nodes.value.filter(node => {
    const width = compactNodeWidth(node);
    return width !== undefined && Math.abs(storedNodeWidth(node) - width) > 1;
  });
  if (!candidates.length) return void ElMessage.info('普通节点已经是紧凑尺寸');
  const wide = candidates.filter(node => storedNodeWidth(node) >= (compactNodeWidth(node) || 0) + 160).length;
  const message = `将 ${candidates.length} 个普通节点缩为方案尺寸${wide ? `，其中 ${wide} 个比目标宽至少 160px` : ''}。此操作可撤销；随后可单独使用“整理画布”重新排版。`;
  const accepted = await ElMessageBox.confirm(message, '整理为紧凑节点', {
    confirmButtonText: '缩小节点', cancelButtonText: '取消', type: 'info',
  }).then(() => true, () => false);
  if (!accepted) return;
  if (commitTimer) {
    clearTimeout(commitTimer);
    commitTimer = undefined;
  }
  history.commit();
  for (const node of candidates) {
    const width = compactNodeWidth(node)!;
    flow.updateNode(node.id, {style: {...node.style, width: `${width}px`}});
    flow.updateNodeData(node.id, {width});
  }
  await nextTick();
  flow.updateNodeInternals(candidates.map(node => node.id));
  history.commit();
  scheduleComposerPosition();
  ElMessage.success(`已整理 ${candidates.length} 个节点，可按 Ctrl+Z 撤销`);
}

function focusAgentSection(id: string) {
  focusedSceneId.value = nodes.value.find(node => node.id === id)?.data.agentSection === 'shots' ? id : '';
  void focusDocumentNode(id);
}

let agentLayoutTimer: ReturnType<typeof setTimeout> | undefined;
let agentResizeObserver: ResizeObserver | undefined;
const observedAgentElements = new WeakSet<Element>();

function syncAgentVisibility() {
  const visible = agentVisibility(nodes.value as LayoutNode[], onlyProblemNodes.value);
  for (const node of nodes.value) if (node.data.agentManaged && !!node.hidden === visible.has(node.id)) node.hidden = !visible.has(node.id);
}

watch([onlyProblemNodes, nodes], syncAgentVisibility, {deep: true});
let lastAgentGeometry = '';
watch(() => nodes.value.map(node => `${node.id}:${node.parentNode}:${node.data.layoutCollapsed}:${node.data.shotNumber}`).join('|'), scheduleAgentLayout);

function scheduleAgentLayout() {
  if (!loaded.value || !nodes.value.some(node => node.data.agentSection)) return;
  if (agentLayoutTimer) clearTimeout(agentLayoutTimer);
  agentLayoutTimer = setTimeout(() => {
    void measureAgentLayout();
  }, 180);
}

async function measureAgentLayout(force = false, groupIds?: string[]) {
  await waitForNodeMeasurements();
  if (!loaded.value || agentSync.isDisposed() || nodes.value.some(node => node.dragging)) return;
  agentResizeObserver ||= new ResizeObserver(scheduleAgentLayout);
  workspace.value?.querySelectorAll('.vue-flow__node .nodeSkeleton').forEach(element => {
    if (!observedAgentElements.has(element)) {
      observedAgentElements.add(element);
      agentResizeObserver!.observe(element);
    }
  });
  let changed = force;
  for (const node of nodes.value.filter(node => node.data.agentManaged && !node.data.agentSection)) {
    const measured = flow.findNode(node.id)?.dimensions;
    if (!measured?.width || !measured.height || node.hidden || !node.parentNode) continue;
    if (Math.abs((node.data.layoutSize?.width || 0) - measured.width) > 8 || Math.abs((node.data.layoutSize?.height || 0) - measured.height) > 8) {
      node.data.layoutSize = {width: measured.width, height: measured.height};
      changed = true;
    }
  }
  const geometry = nodes.value.filter(node => node.data.agentManaged).map(node => [node.id, node.parentNode, node.data.layoutCollapsed, node.data.shotNumber, node.data.layoutSize]);
  const signature = JSON.stringify(geometry);
  if (!changed && signature === lastAgentGeometry) return;
  lastAgentGeometry = signature;
  const plan = planAgentLayout(nodes.value as LayoutNode[], {force, groupIds});
  for (const node of nodes.value.filter(node => node.data.agentManaged)) {
    const next = plan.get(node.id);
    if (!next) continue;
    if (node.position.x !== next.position.x || node.position.y !== next.position.y) flow.updateNode(node.id, {position: next.position});
    if (next.width && (node.data.width !== next.width || node.data.height !== next.height)) {
      flow.updateNode(node.id, {style: {...node.style, width: next.width + 'px', height: next.height + 'px'}});
      flow.updateNodeData(node.id, {width: next.width, height: next.height});
    }
    if (node.data.layoutVersion !== agentLayoutVersion) flow.updateNodeData(node.id, {layoutVersion: agentLayoutVersion});
  }
  syncAgentVisibility();
}

async function arrangeAgentCanvas(groupId?: string) {
  if (arrangingCanvas) return;
  if (commitTimer) {
    clearTimeout(commitTimer);
    commitTimer = undefined;
  }
  history.commit();
  arrangingCanvas = true;
  try {
    for (const node of nodes.value) if (node.data.agentManaged && (!groupId || node.id === groupId || node.parentNode === groupId)) node.data.layoutMode = 'auto';
    await measureAgentLayout(true, groupId ? [groupId] : undefined);
    if (groupId) flow.updateNodeData(groupId, {layoutMode: 'manual'});
    const target = groupId || focusedSceneId.value || agentSections.value.find(section => nodes.value.find(node => node.id === section.id)?.data.agentSection === 'shots')?.id;
    if (target) await flow.fitView({nodes: [target], padding: 0.18, maxZoom: 1, duration: 280});
    history.commit();
  } finally {
    arrangingCanvas = false;
  }
}

provide(agentLayoutContextKey, {
  collapse(id) {
    const node = nodes.value.find(node => node.id === id);
    if (!node) return;
    history.commit();
    node.data.layoutCollapsed = !node.data.layoutCollapsed;
    void measureAgentLayout().then(() => history.commit());
  },
  arrange(id) {
    void arrangeAgentCanvas(id);
  },
});

function undo() {
  void history.undo();
}

function redo() {
  void history.redo();
}

function onEdgeClick({event, edge}: EdgeMouseEvent) {
  if (isStoryboardAssociationEdge(edge)) {
    edgeMenu.value = undefined;
    return;
  }
  const point = event as MouseEvent;
  edgeMenu.value = {id: edge.id, x: point.clientX, y: point.clientY};
}

function disconnectEdge() {
  if (!edgeMenu.value) return;
  const edge = edges.value.find((item) => item.id === edgeMenu.value?.id);
  if (edge?.data?.agentManaged && (agentRunning(agentState.value) || edge.targetHandle !== 'reference')) {
    edgeMenu.value = undefined;
    return void ElMessage.info('暂停后可修改参考连线；分镜到视频和成片的关系由工程维护');
  }
  if (edge && !isStoryboardAssociationEdge(edge)) flow.removeEdges(edge.id);
  edgeMenu.value = undefined;
}

// ---------- 上传 ----------
function pickUpload() {
  closeAllMenus();
  uploadInput.value?.click();
}

async function onUploadChange(event: Event) {
  const files = [...((event.target as HTMLInputElement).files ?? [])];
  if (files.length) await createMediaNodes(files);
  if (uploadInput.value) uploadInput.value.value = "";
}

async function onDrop(event: DragEvent) {
  event.preventDefault();
  if (activeView.value !== 'canvas') return;
  const point = flow.screenToFlowCoordinate({x: event.clientX, y: event.clientY});
  const candidate = event.dataTransfer?.getData('application/h3-image-result');
  if (candidate) {
    try {
      const value = JSON.parse(candidate);
      const batch = nodes.value.find(node => node.id === value.sourceId)?.data.imageBatches?.find(batch => batch.jobId === value.jobId);
      const asset = batch?.assets.find(asset => asset.assetId === value.assetId);
      if (!asset || !batch) return;
      const image = createNode('image', point);
      image.data = {
        ...image.data,
        url: asset.url,
        mediaName: '生成图片',
        sourceImageAssetId: asset.assetId,
        sourceImageJobId: batch.jobId,
        sourceImageTiming: {elapsedMs: batch.elapsedMs, finishedAt: batch.finishedAt},
        status: 'done'
      };
      deselectAll();
      image.selected = true;
      flow.addNodes(image);
    } catch {
      ElMessage.warning('图片结果已变化，请重新拖出');
    }
    return;
  }
  // 从素材库拖进来的文件只有库内相对路径，直接按扩展名生成素材节点。
  const assetPath = event.dataTransfer?.getData(assetDragType);
  if (assetPath) {
    await insertAsset({name: assetPath.split("/").pop() ?? assetPath, path: assetPath, type: "file"}, point);
    return;
  }
  const files = [...(event.dataTransfer?.files ?? [])];
  if (!files.length) return;
  await createMediaNodes(files, point);
}

async function createMediaNodes(files: File[], position?: { x: number; y: number }) {
  const rect = workspace.value?.getBoundingClientRect();
  const base = position ?? (rect
      ? flow.screenToFlowCoordinate({x: rect.left + rect.width / 2, y: rect.top + rect.height / 2})
      : {x: 240, y: 240});
  let offset = 0;
  for (const file of files) {
    const type: NodeType | undefined = file.type.startsWith("image/") ? "image" : file.type.startsWith("video/") ? "video" : undefined;
    if (!type) {
      ElMessage.warning(`已跳过 ${file.name}：仅支持图片或视频`);
      continue;
    }
    try {
      const uploaded = await uploadMedia(file);
      const node = createNode(type, {x: base.x - 120, y: base.y + offset});
      node.data.url = uploaded.url;
      node.data.mediaName = uploaded.name;
      node.data.status = "done";
      deselectAll();
      node.selected = true;
      flow.addNodes(node);
      offset += 60;
    } catch (error) {
      ElMessage.error(error instanceof Error ? error.message : "上传失败");
    }
  }
}

// ---------- 素材库 ----------
function toggleAssets() {
  assetsVisible.value = !assetsVisible.value;
  // 收起面板时结束还在等待的选择，避免 pickAssetForNode 一直挂着。
  if (!assetsVisible.value) finishAssetPick(undefined);
}

/** 打开素材库并进入选择模式，返回用户选中的素材；关闭或取消时返回 undefined。 */
async function chooseAsset(accept: AssetKind[]) {
  assetsVisible.value = true;
  await nextTick();
  assetLibraryRef.value?.startPick(accept);
  return new Promise<AssetEntry | undefined>((resolve) => {
    pendingAssetPick = resolve;
  });
}

function finishAssetPick(entry?: AssetEntry) {
  const resolve = pendingAssetPick;
  pendingAssetPick = undefined;
  resolve?.(entry);
}

function onAssetPicked(entry: AssetEntry) {
  finishAssetPick(entry);
}

function assetNodeType(entry: AssetEntry): NodeType | undefined {
  const kind = assetKind(entry.name);
  return kind === "image" ? "image" : kind === "video" ? "video" : kind === "audio" ? "audio" : undefined;
}

/** 把素材文件落到项目里（与 Toonflow 一致：插入画布会复制，项目自包含）。 */
async function materializeAsset(entry: AssetEntry, nodeId: string) {
  if (!props.projectId) return assetReadUrl(entry.path);
  return copyAssetToProject(props.projectId, props.canvasId, nodeId, entry);
}

/** 把素材库文件放到画布上：图片生图片节点，视频生视频节点，文件复制进项目。 */
async function insertAsset(entry: AssetEntry, position?: { x: number; y: number }) {
  const type = assetNodeType(entry);
  if (!type) return void ElMessage.warning("仅支持把图片、视频或音频素材插入画布");
  const rect = workspace.value?.getBoundingClientRect();
  const base = position
      ?? (rect ? flow.screenToFlowCoordinate({x: rect.left + rect.width / 2, y: rect.top + rect.height / 2}) : {
        x: 240,
        y: 240
      });
  const node = createNode(type, {x: base.x - 120, y: base.y - 80});
  try {
    node.data.url = await materializeAsset(entry, node.id);
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : "素材复制失败");
    return;
  }
  node.data.mediaName = entry.name;
  node.data.status = "done";
  deselectAll();
  node.selected = true;
  flow.addNodes(node);
  return node;
}

/** 一次插入多个素材：每个素材复制一份到项目，按 36px 阶梯错开摆放。 */
async function insertAssets(entries: AssetEntry[], position?: { x: number; y: number }) {
  if (!entries.length) return;
  const rect = workspace.value?.getBoundingClientRect();
  const base = position
      ?? (rect ? flow.screenToFlowCoordinate({x: rect.left + rect.width / 2, y: rect.top + rect.height / 2}) : {
        x: 240,
        y: 240
      });
  let offset = 0;
  for (const entry of entries) {
    await insertAsset(entry, {x: base.x + offset, y: base.y + offset});
    offset += 36;
  }
}

function canReplaceNodeMedia(node: CanvasNode) {
  return node.data.status !== 'running' && !node.data.taskControlRunning && !node.data.reviewReworkRunning
      && !node.data.productionManaged && node.data.jobStatus !== 'submission_unknown';
}

function applyNodeMedia(id: string, url: string, name?: string) {
  const node = nodes.value.find(item => item.id === id);
  if (!node || !canReplaceNodeMedia(node)) return;
  flow.updateNodeData(id, {
    url, mediaName: name || node.data.mediaName || node.data.label, status: 'done',
    message: '已替换当前结果',
    selectedImageAssetId: node.type === 'imageGeneration' ? 'manual-' + crypto.randomUUID() : undefined,
    selectedVideoVersionId: undefined,
    mediaMetadata: undefined, firstFrameInfo: undefined, deliveryOutput: undefined,
    sourceImageTiming: undefined, sourceImageJobId: undefined, sourceImageAssetId: undefined
  });
  if (node.type === 'videoGeneration' && node.data.shotId) invalidateShotTailFrame(nodes.value, node.data.shotId, '视频结果已替换，请重新提取尾帧');
  history.commit();
  void flushSave();
}

async function applyAssetToNode(id: string, entry: AssetEntry) {
  const node = nodes.value.find(item => item.id === id);
  if (!node || !canReplaceNodeMedia(node)) return;
  const expected = ['video', 'videoGeneration'].includes(node.type || '') ? 'video' : node.type === 'audio' ? 'audio' : 'image';
  if (assetNodeType(entry) !== expected) return void ElMessage.warning('请选择' + (expected === 'video' ? '视频' : expected === 'audio' ? '音频' : '图片') + '素材');
  try {
    const url = await materializeAsset(entry, id);
    applyNodeMedia(id, url, entry.name);
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : "素材复制失败");
  }
}

async function pickAssetForNode(id: string) {
  const node = nodes.value.find((item) => item.id === id);
  if (!node || !canReplaceNodeMedia(node)) return;
  const kind: AssetKind = ['video', 'videoGeneration'].includes(node.type || '') ? "video" : node.type === 'audio' ? "audio" : "image";
  const entry = await chooseAsset([kind]);
  if (entry) await applyAssetToNode(id, entry);
}

function suggestedAssetName(node: CanvasNode) {
  const identity = assetIdentityFromUrl(String(node.data?.url ?? ""));
  const extension = identity.name.match(/\.[^./\\]+$/)?.[0] ?? "";
  const base = (node.data?.mediaName || node.data?.label || "素材").trim();
  if (extension && base.toLocaleLowerCase().endsWith(extension.toLocaleLowerCase())) return base;
  return `${base}${extension}`;
}

/** 把节点的图片 / 视频输出收集成保存项，交给素材库的「保存到素材库」对话框。 */
async function saveNodesToAssets(ids: string[]) {
  const items = ids
      .map((id) => nodes.value.find((node) => node.id === id))
      .filter((node): node is CanvasNode => !!node && typeof node.data?.url === "string" && !!node.data.url)
      .map((node) => ({name: suggestedAssetName(node), url: String(node.data.url)}));
  if (!items.length) return void ElMessage.warning("选中的节点还没有可保存的图片或视频");
  // 保存对话框是模态的，先清掉选中态，避免浮动工具栏压在对话框上。
  deselectAll();
  assetsVisible.value = true;
  await nextTick();
  assetLibraryRef.value?.openSave(items);
}

// ---------- 键盘 ----------
function onKeydown(event: KeyboardEvent) {
  const target = event.target as HTMLElement | null;
  const editing = target?.closest("input, textarea, select, [contenteditable='true'], .el-select");
  if (event.key === "Control" && !editing) controlPressed.value = true;
  if (event.key === 'Escape') {
    if (addMenu.visible) {
      event.preventDefault();
      event.stopImmediatePropagation();
      closeAddMenu();
      return;
    }
    if (ctxMenu.visible) {
      event.preventDefault();
      event.stopImmediatePropagation();
      closeContextMenu();
      return;
    }
    if (edgeMenu.value) {
      event.preventDefault();
      event.stopImmediatePropagation();
      edgeMenu.value = undefined;
      return;
    }
    // Let an active Element Plus modal, menu, or media viewer handle its own dismissal.
    if (hasVisibleCanvasOverlay()) return;
    if (composerVisible.value) {
      event.preventDefault();
      event.stopImmediatePropagation();
      closeComposer();
      return;
    }
  }
  if (editing) return;
  const command = event.ctrlKey || event.metaKey;
  const key = event.key.toLowerCase();
  if (activeView.value === 'document') {
    return;
  }
  if (command && key === "z") {
    event.preventDefault();
    event.shiftKey ? void redo() : void undo();
  } else if (command && key === "y") {
    event.preventDefault();
    void redo();
  } else if (command && key === "c") {
    event.preventDefault();
    copySelection();
  } else if (command && key === "v") {
    event.preventDefault();
    void pasteClipboard();
  } else if (command && key === "d") {
    event.preventDefault();
    void duplicateSelection();
  } else if (command && key === "a") {
    event.preventDefault();
    nodes.value = nodes.value.map((node) => ({...node, selected: true}));
  } else if (command && key === "f") {
    event.preventDefault();
    searchRef.value?.open();
  } else if (command && key === "s") {
    event.preventDefault();
    void save(true);
  } else if (key === "delete" || key === "backspace") {
    event.preventDefault();
    deleteSelection();
  } else if (key === "escape") {
    closeAllMenus();
    deselectAll();
  }
}

async function pasteClipboard() {
  try {
    const items = await navigator.clipboard.read();
    const files: File[] = [];
    for (const item of items) for (const type of item.types.filter(type => type.startsWith('image/'))) {
      files.push(new File([await item.getType(type)], `粘贴图片-${Date.now()}.png`, {type}));
      break;
    }
    if (files.length) {
      await createMediaNodes(files);
      return;
    }
  } catch { /* The browser may deny system clipboard access; canvas copies remain available. */
  }
  await pasteNodes();
}

function onKeyup(event: KeyboardEvent) {
  if (event.key === "Control") resetTemporaryHand();
}

function resetTemporaryHand() {
  controlPressed.value = false;
}
</script>

<style scoped>
.canvasPage {
  --canvas-accent: var(--h3-accent);
  position: relative;
  display: flex;
  width: 100%;
  height: 100dvh;
  flex-direction: column;
  overflow: hidden;
  background: var(--el-bg-color-page);
}

.canvasTopbar {
  position: absolute;
  top: 14px;
  left: 14px;
  z-index: 25;
  display: flex;
  max-width: calc(50% - 95px);
  height: 36px;
  align-items: center;
  gap: 8px;
}

.canvasUtilityPill,
.canvasIdentityPill,
.canvasViewSwitcher {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 3px;
  border: 1px solid var(--h3-border);
  border-radius: 12px;
  background: var(--h3-surface);
  box-shadow: 0 3px 14px #0003;
}

.canvasUtilityPill {
  flex: 0 0 auto;
}

.canvasIdentityPill {
  min-width: 0;
  padding: 3px 9px;
}

.backButton,
.settingsButton {
  display: grid;
  place-items: center;
  width: 30px;
  height: 30px;
  padding: 0;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--h3-text-secondary);
  cursor: pointer;
}

.backButton:hover,
.settingsButton:hover {
  background: #ffffff0c;
  color: #fff;
}

.backButton:focus-visible,
.settingsButton:focus-visible,
.canvasViewSwitcher button:focus-visible {
  outline: 2px solid var(--canvas-accent);
  outline-offset: 2px;
}

.canvasViewSwitcher {
  position: absolute;
  z-index: 25;
  top: 14px;
  left: 50%;
  transform: translateX(-50%);
}

.canvasViewSwitcher button {
  display: flex;
  align-items: center;
  gap: 5px;
  padding: 5px 10px;
  border: 0;
  border-radius: 8px;
  color: var(--h3-text-secondary);
  background: transparent;
  font-size: 12px;
  cursor: pointer;
}

.canvasViewSwitcher button:hover {
  color: var(--h3-text);
}

.canvasViewSwitcher button.active {
  color: var(--h3-accent-ink);
  background: var(--canvas-accent);
}

.projectName {
  max-width: 105px;
  overflow: hidden;
  color: var(--el-text-color-secondary);
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.projectSeparator {
  width: 1px;
  height: 14px;
  margin: 0 3px;
  background: var(--h3-border-strong);
  flex-shrink: 0;
}

.canvasSwitcher {
  flex: 0 0 auto;
}

.canvasDropdownItem {
  display: flex;
  width: 100%;
  align-items: center;
  justify-content: space-between;
  gap: 18px;
}

.canvasDropdownItem small {
  color: var(--el-color-primary);
  font-size: 10px;
}

.deleteCanvasCommand {
  color: var(--el-color-danger);
}

.canvasName {
  width: 160px;
  min-width: 70px;
  padding: 4px 5px;
  border: 1px solid transparent;
  border-radius: var(--el-border-radius-small);
  outline: none;
  background: transparent;
  color: var(--el-text-color-primary);
  font-size: 13px;
  font-weight: 600;
}

.canvasName:hover,
.canvasName:focus {
  border-color: var(--el-border-color);
  background: var(--el-fill-color-blank);
}

.saveState {
  width: 6px;
  height: 6px;
  flex-shrink: 0;
  margin: 0 3px;
  border-radius: 50%;
  background: var(--h3-success);
}

.saveState.dirty {
  background: var(--el-color-warning);
}

.saveState.error {
  background: var(--el-color-danger);
}

.saveState.saving {
  background: var(--canvas-accent);
}

.visuallyHidden {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
  border: 0;
}

.documentAgentLauncher {
  position: absolute;
  bottom: 12px;
  left: 50%;
  z-index: 5;
  transform: translateX(-50%);
}

.canvasWorkspace {
  position: relative;
  flex: 1;
  min-height: 0;
  background: var(--h3-bg-canvas);
}

.canvasWorkspace :deep(.vue-flow) {
  width: 100%;
  height: 100%;
}

@media (min-width: 1101px) {
  .canvasWorkspace.agentOpen :deep(.vue-flow) {
    width: calc(100% - var(--assistant-width, 448px));
  }
}

@media (max-width: 960px) {
  .canvasTopbar {
    max-width: calc(100% - 185px);
  }

  .projectName, .projectSeparator {
    display: none;
  }

  .canvasName {
    width: 140px;
  }

  .canvasViewSwitcher {
    left: auto;
    right: 14px;
    transform: none;
  }
}

@media (max-width: 480px) {
  .canvasTopbar {
    left: 8px;
    gap: 5px;
    max-width: calc(100% - 165px);
  }

  .canvasIdentityPill {
    padding: 3px;
  }

  .canvasName {
    width: 80px;
    min-width: 45px;
  }

  .canvasViewSwitcher {
    right: 8px;
  }
}

.canvasWorkspace :deep(.vue-flow__pane) {
  cursor: default;
}

.canvasWorkspace.handMode :deep(.vue-flow__pane) {
  cursor: grab;
}

.canvasWorkspace.handMode :deep(.vue-flow__pane.dragging) {
  cursor: grabbing;
}

.agentCanvasNav {
  position: absolute;
  z-index: 6;
  top: 88px;
  left: 16px;
  display: grid;
  gap: 5px;
  width: 205px;
  max-height: calc(100% - 190px);
  overflow: auto;
  padding: 10px;
  border: 1px solid var(--h3-border);
  border-radius: 10px;
  background: var(--h3-surface);
  box-shadow: var(--el-box-shadow-light);
  font-size: 11px
}

.agentCanvasNav strong {
  padding: 4px;
  color: var(--h3-text-secondary)
}

.agentCanvasNav button {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  border: 0;
  border-radius: 5px;
  padding: 7px;
  background: transparent;
  color: var(--h3-text-secondary);
  text-align: left;
  font: inherit;
  cursor: pointer
}

.agentCanvasNav button:hover, .agentCanvasNav button.focused, .agentCanvasNav button[aria-pressed=true] {
  background: var(--h3-accent-soft);
  color: var(--h3-accent)
}

.agentCanvasNav span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap
}

.agentCanvasNav small {
  flex-shrink: 0;
  color: var(--h3-text-muted)
}

.canvasWorkspace :deep(.vue-flow__edge.edgeMuted) {
  opacity: .12
}

.canvasWorkspace :deep(.vue-flow__node-canvasGroup) {
  z-index: -1 !important
}

.canvasWorkspace :deep(.vue-flow__edge-path) {
  stroke: var(--el-border-color-darker);
  stroke-width: 1.5;
}

.canvasWorkspace :deep(.vue-flow__edge.storyboardAssociation .vue-flow__edge-path) {
  stroke: var(--el-color-success);
  stroke-width: 1.8;
  stroke-dasharray: 6 4;
}

.canvasWorkspace :deep(.vue-flow__edge.edgeActive .vue-flow__edge-path) {
  stroke: var(--el-color-primary);
  stroke-width: 2;
}

.canvasWorkspace :deep(.vue-flow__connection-path) {
  stroke: var(--el-color-primary);
  stroke-width: 2;
}

.canvasWorkspace.edgesHidden :deep(.vue-flow__edge) {
  opacity: 0;
  pointer-events: none;
}

.canvasWorkspace.edgesHidden :deep(.nodeSkeleton .handleIcon) {
  visibility: hidden;
}

.canvasWorkspace :deep(.vue-flow__nodesselection-rect) {
  box-sizing: content-box;
  padding: 8px;
  margin: -8px;
  border: 1px dashed var(--el-color-primary);
  border-radius: 4px;
  background: color-mix(in srgb, var(--el-color-primary) 8%, transparent);
}

.canvasLoading,
.canvasError {
  position: absolute;
  inset: 0;
  z-index: 20;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  background: color-mix(in srgb, var(--el-bg-color) 88%, transparent);
  color: var(--el-text-color-secondary);
  font-size: 13px;
}

.canvasError strong {
  color: var(--el-color-danger);
  font-size: 14px;
}

.canvasDraftNotice {
  position: absolute;
  top: 64px;
  right: 16px;
  left: 16px;
  z-index: 20;
  display: flex;
  justify-content: center;
  pointer-events: none;
}

.canvasDraftNoticeContent {
  display: grid;
  gap: 8px;
  max-width: 520px;
  padding: 14px 16px;
  border: 1px solid var(--el-color-warning-light-5);
  border-radius: 10px;
  background: var(--h3-surface);
  box-shadow: var(--el-box-shadow-light);
  color: var(--el-text-color-secondary);
  font-size: 13px;
  pointer-events: auto;
}

.canvasDraftNoticeContent strong {
  color: var(--el-color-warning);
  font-size: 14px;
}

.canvasDraftNoticeActions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.canvasDraftNoticeActions :deep(.el-button + .el-button) {
  margin-left: 0;
}

.spinner {
  width: 18px;
  height: 18px;
  border: 2px solid var(--el-border-color);
  border-top-color: var(--el-color-primary);
  border-radius: 50%;
  animation: canvasSpin 0.8s linear infinite;
}

@keyframes canvasSpin {
  to {
    transform: rotate(360deg);
  }
}

.edgeDisconnect {
  position: fixed;
  z-index: 2600;
  width: 30px;
  height: 30px;
  transform: translate(-50%, -50%);
}

.hiddenInput {
  display: none;
}

.alignmentGuides {
  position: fixed;
  inset: 0;
  z-index: 1800;
  pointer-events: none;
}

.alignmentGuide {
  position: fixed;
  background: var(--el-color-primary);
}

.alignmentGuide.vertical {
  top: 0;
  bottom: 0;
  width: 1px;
}

.alignmentGuide.horizontal {
  left: 0;
  right: 0;
  height: 1px;
}

@media (max-width: 900px) {
  .projectName, .projectSeparator {
    display: none;
  }

  .canvasName {
    width: min(190px, 22vw);
  }

  .canvasTopbar {
    gap: 5px;
    padding: 0 8px;
  }
}
</style>
