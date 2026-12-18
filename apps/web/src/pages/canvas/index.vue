<template>
  <div class="canvasPage" :inert="leaving">
    <header class="canvasTopbar">
      <button class="backButton" type="button" @click="leaveCanvas">
        <IconArrowLeft :size="16" />
        <span>{{ backLabel }}</span>
      </button>
      <img class="brandMark" src="/brand.png" alt="H3 Video" />
      <span class="projectName" :title="projectName">{{ projectName }}</span>
      <span class="projectSeparator">/</span>
      <input
        v-model="nameDraft"
        class="canvasName"
        aria-label="画布名称"
        spellcheck="false"
        @blur="commitName"
        @keydown.enter.prevent="commitName"
        @keydown.stop />
      <el-dropdown trigger="click" @command="onCanvasCommand">
        <el-button class="canvasSwitcher" :icon="IconLayoutGrid" :loading="loadingCanvases">
          切换画布
          <IconChevronDown :size="13" />
        </el-button>
        <template #dropdown>
          <el-dropdown-menu class="canvasDropdown">
            <el-dropdown-item
              v-for="item in projectCanvases"
              :key="item.id"
              :command="item.id"
              :disabled="item.id === canvasId">
              <span class="canvasDropdownItem"><span>{{ item.name }}</span><small v-if="production?.canvasId === item.id">制作中</small><small v-else-if="item.id === canvasId">当前</small></span>
            </el-dropdown-item>
            <el-dropdown-item divided command="__create__"><IconPlus :size="14" />新建画布</el-dropdown-item>
            <el-dropdown-item v-if="projectCanvases.length > 1" command="__delete__" class="deleteCanvasCommand">删除当前画布</el-dropdown-item>
          </el-dropdown-menu>
        </template>
      </el-dropdown>
      <span class="saveState" :class="saveStatus">{{ saveLabel }}</span>
      <div class="topActions">
        <generationTaskButton />
        <el-button-group>
          <el-button :icon="IconArrowBackUp" :disabled="!history.canUndo.value" @click="undo">撤销</el-button>
          <el-button :icon="IconArrowForwardUp" :disabled="!history.canRedo.value" @click="redo">重做</el-button>
        </el-button-group>
        <el-button :icon="IconDeviceFloppy" :loading="saving" @click="save(true)">保存</el-button>
        <el-button :icon="IconFolders" :type="assetsVisible ? 'primary' : 'default'" @click="toggleAssets">素材库</el-button>
        <el-button :icon="IconMessageChatbot" :type="agentVisible ? 'primary' : 'default'" @click="agentVisible = !agentVisible">助手</el-button>
      </div>
    </header>

    <div
      ref="workspace"
      class="canvasWorkspace"
      :class="{ edgesHidden: !showEdges, handMode: handModeActive }"
      @dblclick.capture="onCanvasDblClick"
      @dragover.prevent
      @drop="onDrop">
      <VueFlow
        :id="flowId"
        v-model:nodes="nodes"
        v-model:edges="edges"
        :node-types="nodeTypes"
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
        <Background :gap="16" pattern-color="var(--el-border-color)" />
        <canvasControls
          v-model:tool="tool"
          v-model:snap-enabled="snapEnabled"
          v-model:show-edges="showEdges"
          @arrange="arrangeCanvas"
          @search="searchRef?.open()"
          @upload="pickUpload" />
        <canvasEmpty v-if="loaded && !nodes.length && !loading" @create="createAtCenter" />
        <selectionToolbar
          @duplicate="duplicateSelection"
          @group="groupSelection"
          @ungroup="ungroupSelection"
          @delete="deleteSelection"
          @arrange="(mode) => arrangeSelection(flow, mode)" />
        <selectionHandle @release="connectSelection" />
        <addNodeMenu
          :visible="addMenu.visible"
          :x="addMenu.x"
          :y="addMenu.y"
          :items="addMenu.items"
          @select="createFromMenu"
          @upload="pickUpload"
          @close="closeAddMenu" />
        <nodeSearch ref="searchRef" />
      </VueFlow>

      <div v-if="loading" class="canvasLoading">
        <span class="spinner" aria-hidden="true" />
        <span>正在打开画布…</span>
      </div>
      <div v-if="loadError" class="canvasError" role="alert">
        <strong>画布打开失败</strong>
        <span>{{ loadError }}</span>
        <el-button size="small" @click="leaveCanvas">返回创作台</el-button>
      </div>

      <canvasContextMenu
        :visible="ctxMenu.visible"
        :x="ctxMenu.x"
        :y="ctxMenu.y"
        :items="ctxMenu.items"
        @select="onContextSelect"
        @close="closeContextMenu" />

      <el-button
        v-if="edgeMenu"
        class="edgeDisconnect"
        type="danger"
        circle
        :icon="IconUnlink"
        :style="{ left: `${edgeMenu.x}px`, top: `${edgeMenu.y}px` }"
        title="断开连接"
        aria-label="断开连接"
        @click="disconnectEdge" />

      <agentPanel
        v-if="agentVisible"
        :canvas-id="canvasId"
        :selected-shot="selectedAssistantShot"
        :disabled="productionIsWorking(production)"
        @apply="applyAssistantProposal"
        @close="agentVisible = false" />

      <assetLibrary
        v-if="assetsVisible"
        ref="assetLibraryRef"
        :visible="assetsVisible"
        @close="assetsVisible = false"
        @insert="insertAsset"
        @insert-many="insertAssets"
        @pick="onAssetPicked"
        @pick-cancel="finishAssetPick(undefined)" />

      <input ref="uploadInput" class="hiddenInput" type="file" multiple accept="image/*,video/*" @change="onUploadChange" />
      <imageTools v-if="editingImage" :source-id="editingImage.id" :source-url="editingImage.url" @close="editingImage = undefined" @apply="applyImageEdit" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, markRaw, nextTick, onBeforeUnmount, onMounted, provide, reactive, ref, watch } from "vue";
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
import { Background } from "@vue-flow/background";
import { ElMessage, ElMessageBox } from "element-plus";
import {
  IconArrowBackUp,
  IconArrowForwardUp,
  IconArrowLeft,
  IconChevronDown,
  IconDeviceFloppy,
  IconFolders,
  IconLayoutGrid,
  IconMessageChatbot,
  IconPlus,
  IconUnlink,
} from "@tabler/icons-vue";
import canvasControls from "./components/canvasControls.vue";
import generationTaskButton from "../../components/generationTaskButton.vue";
import canvasEmpty from "./components/canvasEmpty.vue";
import selectionToolbar from "./components/selectionToolbar.vue";
import selectionHandle from './components/selectionHandle.vue';
import imageTools, { type ImageEditResult } from './components/imageTools.vue';
import addNodeMenu from "./components/addNodeMenu.vue";
import canvasContextMenu, { type ContextMenuItem } from "./components/contextMenu.vue";
import nodeSearch from "./components/nodeSearch.vue";
import agentPanel from "./components/agentPanel.vue";
import assetLibrary from "./components/assetLibrary.vue";
import {
  assetDragType,
  assetIdentityFromUrl,
  assetKind,
  assetReadUrl,
  copyAssetToProject,
  type AssetEntry,
  type AssetKind,
} from "../../lib/assetApi";
import { nodeTypes } from "./nodeTypes";
import {
  filterTargets,
  findPort,
  menuSpecs,
  specOf,
  type H3NodeData,
  type MenuSpec,
  type NodeType,
} from "./nodeSpecs";
import { createNode, isStoryboardAssociationEdge, normalizeCanvasNode, normalizeStoryboardEdges, toStoredEdge, toStoredNode, type CanvasEdge, type CanvasNode, type StoredEdge, type StoredNode } from "./canvasModel";
import { arrangeSelection, layoutCanvas } from "./arrange";
import { useCanvasHistory } from "./useCanvasHistory";
import { createHistoryDocument } from './historyDocument';
import { loadCanvas, renameCanvas, saveCanvas, uploadMedia } from "./canvasApi";
import { migrateLegacyFrameReference } from "./frameReferences";
import { canvasNodeActionsKey } from "./canvasContext";
import { productionContextKey } from "./productionContext";
import { createProjectCanvas, deleteCanvas, getProduction, getVideoReworks, getControlledVideos, getProject, updateProduction, type ProductionState, type ProjectCanvas } from "../workspace/workspaceApi";
import { syncControlledVideos } from '../../../../../shared/generationTaskControls';
import { reusableInputKind } from '../../../../../shared/canvasInputs';
import { syncVideoReworks } from "./videoReworkSync";
import { openModelSetup } from "../../lib/modelSetup";
import type { StoryboardPlan } from "../storyboard/storyboardApi";
import { applyShotProposal, type AssistantProposal, type AssistantShot } from "./shotEditing";
import { productionIsWorking, syncProductionNodes } from "./productionSync";
import { createSaveQueue } from "./saveQueue";

const props = withDefaults(defineProps<{ canvasId: string; canvasName: string; projectId: string; projectName: string; initialPrompt?: string; initialStoryboard?: StoryboardPlan; backLabel?: string }>(), { backLabel: "创作台" });
const emit = defineEmits<{ back: []; rename: [name: string]; "open-canvas": [canvas: ProjectCanvas] }>();

const flowId = `h3-canvas-${props.canvasId}`;
const flow = useVueFlow(flowId);
const nodes = ref<CanvasNode[]>([]);
const edges = ref<CanvasEdge[]>([]);
const workspace = ref<HTMLElement>();
const searchRef = ref<InstanceType<typeof nodeSearch>>();
const uploadInput = ref<HTMLInputElement>();
const loaded = ref(false);
const loading = ref(true);
const loadError = ref("");
const saving = ref(false);
const leaving = ref(false);
const dirty = ref(false);
const saveStatus = ref<"saved" | "saving" | "dirty" | "error">("saved");
const nameDraft = ref(props.canvasName);
const tool = ref<"move" | "hand" | "select">("move");
const controlPressed = ref(false);
const snapEnabled = ref(false);
const showEdges = ref(true);
const agentVisible = ref(!!props.initialStoryboard);
const assetsVisible = ref(false);
const production = ref<ProductionState | null>(null);
let productionAppliedAt = 0;
let productionRefreshing = false;
const projectCanvases = ref<ProjectCanvas[]>([{ id: props.canvasId, name: props.canvasName, updatedAt: Date.now() }]);
const loadingCanvases = ref(false);
// 画布元数据中包含可恢复制作任务所需的 storyboard；保存时必须保留这些字段。
const documentMeta = ref<Record<string, unknown>>({});
const assetLibraryRef = ref<InstanceType<typeof assetLibrary>>();
let pendingAssetPick: ((entry?: AssetEntry) => void) | undefined;
const edgeMenu = ref<{ id: string; x: number; y: number }>();
const editingImage = ref<{ id: string; url: string }>();
let persistedName = props.canvasName;
let saveTimer: ReturnType<typeof setTimeout> | undefined;
let commitTimer: ReturnType<typeof setTimeout> | undefined;
let clipboard: { nodes: StoredNode[]; edges: StoredEdge[] } | undefined;

const addMenu = reactive({
  sources: [] as string[],
  visible: false,
  x: 0,
  y: 0,
  items: menuSpecs as MenuSpec[],
  position: { x: 0, y: 0 },
  handle: undefined as undefined | { nodeId: string; handleId: string | null | undefined; type: "source" | "target" },
});
const ctxMenu = reactive({
  visible: false,
  x: 0,
  y: 0,
  items: [] as ContextMenuItem[],
  target: "",
  position: { x: 0, y: 0 },
  nodeId: "",
});

const temporaryHandActive = computed(() => tool.value === "move" && controlPressed.value);
const handModeActive = computed(() => tool.value === "hand" || temporaryHandActive.value);
const panOnDrag = computed<boolean | number[]>(() => {
  if (handModeActive.value) return true;
  return [1];
});
const selectionKeyCode = computed(() => (tool.value === "select" ? true : "Shift"));
const saveLabel = computed(() => ({ saved: "已保存", saving: "保存中…", dirty: "未保存", error: "保存失败" })[saveStatus.value]);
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
    return [isStoryboardAssociationEdge(edge) ? "storyboardAssociation" : "", active ? "edgeActive" : ""].filter(Boolean).join(" ");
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
  return { shotId: ids[0]!, title: script?.data.label || data.label, script: script?.data.script ?? data.script ?? "",
    videoPrompt: data.videoPrompt ?? data.prompt ?? "", camera: data.camera, transition: data.transition,
    targetDuration: data.targetDuration ?? data.duration, storyBeat: data.storyBeat, startState: data.startState,
    action: data.action, endState: data.endState, continuityNotes: data.continuityNotes, storyBible: data.storyBible };
});

function applyAssistantProposal(proposal: AssistantProposal, before: AssistantShot) {
  if (productionIsWorking(production.value)) return void ElMessage.warning("请等待当前制作结束后再应用修改");
  if (JSON.stringify(selectedAssistantShot.value) !== JSON.stringify(before)) return void ElMessage.warning("镜头内容已变化，请重新生成提案");
  try {
    history.commit();
    applyShotProposal(nodes.value, selectedAssistantShot.value?.shotId || "", proposal);
    history.commit();
    ElMessage.success("修改已应用，后续镜头的承接状态已对齐；可手动生成新版本");
  } catch (error) { ElMessage.error(error instanceof Error ? error.message : "应用修改失败"); }
}

function uniqueShotIds(values: unknown[]) {
  return [...new Set(values.map((value) => typeof value === "string" ? value.trim() : "").filter(Boolean))];
}

function orderedShotIds() {
  const canvasShotIds = uniqueShotIds(nodes.value
    .filter((node) => node.type === "videoGeneration" && node.data.shotId)
    .map((node) => node.data.shotId));
  const storedOrder = uniqueShotIds(nodes.value
    .find((node) => node.type === "videoMerge")?.data.shotOrder ?? []);
  if (storedOrder.length === canvasShotIds.length && storedOrder.every((id) => canvasShotIds.includes(id))) return storedOrder;
  const storyboard = documentMeta.value.storyboard as StoryboardMeta | undefined;
  const formalOrder = uniqueShotIds((storyboard?.shots ?? []).map((shot) => shot.id ?? shot.shotId));
  if (formalOrder.length && formalOrder.length === canvasShotIds.length && formalOrder.every((id) => canvasShotIds.includes(id))) return formalOrder;
  return uniqueShotIds(nodes.value
    .map((node, index) => ({ node, index }))
    .filter(({ node }) => node.type === "videoGeneration" && node.data.shotId)
    .sort((left, right) => Number(left.node.data.shotNumber || 0) - Number(right.node.data.shotNumber || 0) || left.index - right.index)
    .map(({ node }) => node.data.shotId));
}

function syncMergeNodeData(node: CanvasNode, shotOrder = orderedShotIds()) {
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
      if (node.type === "videoMerge") {
        stored.data.label = shotOrder.length === 1 ? "成片输出" : "合并成片";
        stored.data.projectId = props.projectId;
        stored.data.canvasId = props.canvasId;
        stored.data.totalShots = shotOrder.length;
        stored.data.shotOrder = shotOrder;
        return stored;
      }
      return stored;
    }),
    edges: edges.value.map(toStoredEdge),
  };
}
const persistedSnapshot = () => JSON.stringify({
  toonflowCanvas: true,
  version: 2,
  ...currentDocument(),
  viewport: { ...flow.viewport.value },
  meta: { ...documentMeta.value, name: nameDraft.value.trim() || "未命名画布" },
});
const saveQueue = createSaveQueue({
  read: persistedSnapshot,
  async write(snapshot) {
    const document = JSON.parse(snapshot);
    await saveCanvas(props.canvasId, document);
    const name = document.meta.name as string;
    if (name !== persistedName) {
      await renameCanvas(props.canvasId, name);
      persistedName = name;
      projectCanvases.value = projectCanvases.value.map(item => item.id === props.canvasId ? { ...item, name } : item);
      emit("rename", name);
    }
  },
  onState(state) {
    saving.value = state.status === "saving";
    dirty.value = state.dirty;
    saveStatus.value = state.status;
  },
  onError(error) { ElMessage.error(error instanceof Error ? error.message : "保存失败"); },
});

const historyDocument = createHistoryDocument();
const history = useCanvasHistory(() => historyDocument.snapshot(currentDocument()), async (value) => {
  const parsed = historyDocument.restore(value, currentDocument());
  nodes.value = parsed.nodes.map(normalizeCanvasNode);
  edges.value = parsed.edges as CanvasEdge[];
  await nextTick();
});

provide(canvasNodeActionsKey, {
  editImage(id) {
    const source = flow.findNode(id);
    if (source?.data.url) editingImage.value = { id, url: source.data.url };
  },
  branchInputs,
  flushSave,
  adoptImage(sourceId, batch, asset, video = false) {
    const source = nodes.value.find(n => n.id === sourceId);
    if (!source) return;
    let image = nodes.value.find(n => n.type === 'image' && n.data.sourceImageAssetId === asset.assetId);
    if (!image) {
      const offset = nodes.value.filter(n => n.type === 'image' && n.data.sourceImageJobId && n.position.x === source.position.x + 490).length;
      image = createNode('image', { x: source.position.x + 490, y: source.position.y + offset * 280 });
      image.data = { ...image.data, label: `已采用图片 ${offset + 1}`, mediaName: `生成图片 ${offset + 1}`, status: 'done', url: asset.url,
        sourceImageAssetId: asset.assetId, sourceImageJobId: batch.jobId, sourcePrompt: batch.prompt, modelId: batch.modelId,
        params: Object.fromEntries(Object.entries({ ...batch.params, ...batch.effectiveParams }).filter((entry): entry is [string, string | number] => typeof entry[1] === 'string' || typeof entry[1] === 'number')) };
      nodes.value.push(image);
    }
    if (video) {
      const node = createNode('videoGeneration', { x: image.position.x + 310, y: image.position.y });
      node.data.projectId = props.projectId; node.data.canvasId = props.canvasId;
      nodes.value.push(node);
      edges.value.push({ id: crypto.randomUUID(), source: image.id, target: node.id, sourceHandle: 'image', targetHandle: 'image' });
      // Follow the adopted image; submission saves its immutable input snapshot.
      node.data.referenceMode = 'live';
      ElMessage.success('已添加视频节点，设置提示词和视频模型后即可生成');
    } else ElMessage.success('图片已采用，可在画布中继续创作');
    for (const node of nodes.value) node.selected = node.id === image.id;
    void nextTick().then(() => flow.fitView({ nodes: [image!.id], padding: 0.5, maxZoom: 1, duration: 250 }));
  },
  duplicateNode: (id: string) => void duplicateNode(id),
  removeNode: (id: string) => removeNode(id),
  openNodeMenu: (id: string, event: MouseEvent) => openNodeMenu(id, event),
  pickAssetForNode: (id: string) => void pickAssetForNode(id),
  saveNodeToAssets: (id: string) => void saveNodesToAssets([id]),
});

function branchInputs(ids: string[], type: 'imageGeneration' | 'videoGeneration') {
  const sources = [...new Set(ids)].map(id => flow.findNode(id));
  if (!sources.length) return;
  if (sources.some(source => !reusableInputKind(source))) {
    ElMessage.warning('请选择已有内容的图片或文本素材后再生成');
    return;
  }
  const ready = sources.filter(source => !!source);
  history.commit();
  const node = createNode(type, {
    x: Math.max(...ready.map(source => source.computedPosition.x + (source.dimensions.width || 320))) + 80,
    y: Math.min(...ready.map(source => source.computedPosition.y)),
  });
  node.data.projectId = props.projectId; node.data.canvasId = props.canvasId;
  // Stack branches instead of hiding a prior branch under a new node.
  for (const other of [...flow.getNodes.value].sort((a, b) => a.computedPosition.y - b.computedPosition.y)) {
    if (Math.abs(other.computedPosition.x - node.position.x) < 300 && Math.abs(other.computedPosition.y - node.position.y) < 320) node.position.y = other.computedPosition.y + (other.dimensions.height || 300) + 80;
  }
  deselectAll(); node.selected = true; flow.addNodes(node);
  for (const source of ready) {
    const kind = reusableInputKind(source)!;
    onConnect({ source: source.id, sourceHandle: kind, target: node.id, targetHandle: kind === 'text' ? 'prompt' : type === 'imageGeneration' ? 'reference' : 'image' });
  }
  void nextTick().then(() => flow.fitView({ nodes: [node.id], padding: 0.5, maxZoom: 1, duration: 250 }));
  return node;
}

function applyImageEdit(result: ImageEditResult) {
  const source = flow.findNode(result.sourceId);
  if (!source || source.data.url !== result.sourceUrl) { ElMessage.warning('原图片已变化，请重新打开图片编辑'); editingImage.value = undefined; return; }
  history.commit();
  let sourceId = result.sourceId;
  if (result.url) {
    const image = createNode('image', { x: source.computedPosition.x, y: source.computedPosition.y + (source.dimensions.height || 280) + 100 });
    Object.assign(image.data, { label: `${source.data.label} · ${result.label}`, url: result.url, mediaName: `${result.label}.png`, status: 'done' });
    deselectAll(); image.selected = true; flow.addNodes(image); sourceId = image.id;
  }
  if (result.prompt) {
    const node = branchInputs([sourceId], 'imageGeneration');
    if (node) Object.assign(node.data, { label: `${source.data.label} · ${result.label}`, prompt: result.prompt, modelId: result.modelId, params: result.params,
      ...(result.maskUrl ? { imageEdit: { sourceUrl: result.url || result.sourceUrl, maskUrl: result.maskUrl, mode: result.mode } } : {}) });
  } else void nextTick().then(() => flow.fitView({ nodes: [sourceId], padding: 0.5, maxZoom: 1, duration: 200 }));
  editingImage.value = undefined;
}

async function refreshProduction() {
  if (!loaded.value || productionRefreshing) return;
  productionRefreshing = true;
  try {
    const results = await Promise.allSettled([getProduction(props.projectId), getVideoReworks(props.canvasId), getControlledVideos(props.canvasId)]);
    if (results[0].status === 'fulfilled') {
      const state = results[0].value;
      production.value = state?.canvasId === props.canvasId ? state : null;
      productionAppliedAt = syncProductionNodes(nodes.value, production.value, productionAppliedAt);
    }
    if (results[1].status === 'fulfilled') syncVideoReworks(nodes.value, results[1].value);
    if (results[2].status === 'fulfilled') syncControlledVideos(nodes.value, results[2].value);
  } catch { /* 短暂断线保留当前结果，等待下次轮询。 */ }
  finally { productionRefreshing = false; }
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
        { confirmButtonText: "删除", cancelButtonText: "取消", type: "warning" },
      ).then(() => true).catch(() => false);
      if (!accepted || !await flushSave()) return;
      await deleteCanvas(props.canvasId);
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
      if (target) { navigated = true; emit("open-canvas", target); }
      return;
    }
    loadingCanvases.value = true;
    const created = await createProjectCanvas(props.projectId);
    navigated = true;
    emit("open-canvas", { ...created, updatedAt: Date.now() });
    ElMessage.success("已创建「" + created.name + "」");
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : "切换画布失败");
  } finally {
    loadingCanvases.value = false;
    if (!navigated) leaving.value = false;
  }
}

async function leaveCanvas() {
  if (leaving.value) return;
  leaving.value = true;
  // A failed load must never write an empty document back to the server.
  if (loadError.value || await flushSave()) emit("back");
  else leaving.value = false;
}

async function startProductionAction(action: "start" | "resume" | "merge" | "remix" | "retry" | "regenerate", shotId?: string) {
  try { production.value = await updateProduction(props.projectId, { canvasId: props.canvasId, action, shotId }); }
  catch (error) {
    if (["MODEL_SELECTION_REQUIRED", "MODEL_UNAVAILABLE"].includes((error as { errorCode?: string })?.errorCode || "")) openModelSetup("video");
    throw error;
  }
  await refreshProduction();
}

async function mergeOrStart() {
  if (production.value?.status === "stopping") throw new Error("项目正在停止，请等待取消确认后再继续");
  // “进入画布精修”后应以当前画布内容制作，先把刚编辑的提示词和参数落盘。
  const mergeNode = nodes.value.find((node) => node.type === "videoMerge");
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
  window.addEventListener("keydown", onKeydown);
  window.addEventListener("keyup", onKeyup);
  window.addEventListener("blur", resetTemporaryHand);
  window.addEventListener("pointerdown", onGlobalPointerDown, true);
  flow.onConnectEnd(onConnectEnd);
  flow.onConnectStart((params) => {
    if (!params.nodeId || !params.handleType) return;
    connectionStart = { nodeId: params.nodeId, handleId: params.handleId ?? null, type: params.handleType };
  });
  flow.onPaneContextMenu(onPaneContextMenu);
  flow.onSelectionContextMenu(onSelectionContextMenu);
  flow.onEdgeClick(onEdgeClick);
  flow.onMoveStart(closeAllMenus);
  flow.onNodeDragStart(() => { edgeMenu.value = undefined; });
  try {
    let seeded = false;
    let requiresStoryboardLayout = false;
    let initializedFromProps = false;
    const document = await loadCanvas(props.canvasId);
    documentMeta.value = { ...(document.meta ?? {}) };
    nodes.value = (document.nodes ?? []).map((node) => normalizeCanvasNode(node as CanvasNode));
    productionAppliedAt = Number(nodes.value.find((node) => node.type === "videoMerge")?.data.productionUpdatedAt) || 0;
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
      const mergeNode = createNode("videoMerge", { x: 830, y: 80 });
      syncMergeNodeData(mergeNode);
      nodes.value.push(mergeNode);
      seeded = true;
      requiresStoryboardLayout = true;
    }
    const shotOrder = orderedShotIds();
    for (const node of nodes.value) {
      if (node.type === "videoGeneration" || node.type === "imageGeneration") {
        if (node.data.projectId !== props.projectId) { node.data.projectId = props.projectId; seeded = true; }
        if (node.data.canvasId !== props.canvasId) { node.data.canvasId = props.canvasId; seeded = true; }
      }
      if (node.type === "videoGeneration") {
        if (node.data.referenceLockPending) { node.data.referenceLockPending = false; seeded = true; }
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
        const scriptNode = createNode("storyboardShot", { x, y });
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
        const videoNode = createNode("videoGeneration", { x: x + 310, y });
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
        videoNode.data.params = { ratio: props.initialStoryboard?.ratio || "16:9", duration: videoNode.data.modelDuration };
        createdNodes.push(scriptNode, videoNode);
      });
      const mergeNode = createNode("videoMerge", { x: 830, y: 80 + props.initialStoryboard.shots.length * 492 });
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
      const node = createNode("text", { x: 120, y: 140 });
      node.data.text = props.initialPrompt.trim();
      nodes.value = [node];
      seeded = true;
      await nextTick();
      await flow.fitView({ padding: 0.4, maxZoom: 1.2 });
    }
    if (seeded) {
      documentMeta.value = {
        ...documentMeta.value,
        name: nameDraft.value,
        sourcePrompt: documentMeta.value.sourcePrompt || props.initialPrompt || "",
        ...(initializedFromProps ? { storyboard: { ...props.initialStoryboard, originalPrompt: props.initialPrompt } } : {}),
      };
      if (requiresStoryboardLayout) {
        await waitForNodeMeasurements();
        layoutCanvas(flow);
        documentMeta.value.storyboardCanvasLayoutVersion = 1;
        await waitForNodeMeasurements();
        await flow.fitView({ padding: 0.16, maxZoom: 1.05 });
      }
    }
    history.reset();
    loaded.value = true;
    saveQueue.initialize(seeded ? null : persistedSnapshot());
    const imageCreation = documentMeta.value.imageCreation as { focusNodeId?: string; focused?: boolean } | undefined;
    if (imageCreation?.focusNodeId && !imageCreation.focused) {
      await waitForNodeMeasurements();
      await flow.fitView({ nodes: [imageCreation.focusNodeId], padding: 0.3, maxZoom: 1 });
      documentMeta.value.imageCreation = { ...imageCreation, focused: true };
      seeded = true;
    }
    if (seeded) await save(true);
    await refreshProduction();
  } catch (error) {
    loadError.value = error instanceof Error ? error.message : "未知错误";
    saveQueue.failLoading();
  } finally {
    loading.value = false;
  }
});

let productionTimer: ReturnType<typeof setInterval> | undefined;
onMounted(() => { productionTimer = setInterval(() => void refreshProduction(), 3_000); window.addEventListener('video-rework-changed', refreshProduction); });
onMounted(() => { void refreshProjectCanvases(); });

onBeforeUnmount(() => {
  window.removeEventListener('video-rework-changed', refreshProduction);
  window.removeEventListener("keydown", onKeydown);
  window.removeEventListener("keyup", onKeyup);
  window.removeEventListener("blur", resetTemporaryHand);
  window.removeEventListener("pointerdown", onGlobalPointerDown, true);
  if (saveTimer) clearTimeout(saveTimer);
  if (commitTimer) clearTimeout(commitTimer);
  if (productionTimer) clearInterval(productionTimer);
  if (loaded.value && !leaving.value) void save();
});

watch([nodes, edges], () => {
  if (!loaded.value) return;
  if (commitTimer) clearTimeout(commitTimer);
  commitTimer = setTimeout(() => history.commit(), 420);
}, { deep: true });

watch([nodes, edges, nameDraft, documentMeta, () => flow.viewport.value], () => {
  if (!loaded.value) return;
  saveQueue.changed();
  if (dirty.value) scheduleSave();
}, { deep: true });

function scheduleSave() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => void save(), 1200);
}

async function save(force = false): Promise<boolean> {
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = undefined; }
  return saveQueue.save(force);
}

async function flushSave() {
  if (commitTimer) { clearTimeout(commitTimer); commitTimer = undefined; }
  if (loaded.value) history.commit();
  return save(true);
}

async function commitName() {
  nameDraft.value = nameDraft.value.trim() || "未命名画布";
  if (nameDraft.value !== persistedName) await save(true);
}

defineExpose({ flushSave });

// ---------- 菜单 ----------
function openAddMenu(
  clientX: number,
  clientY: number,
  items: MenuSpec[],
  position = flow.screenToFlowCoordinate({ x: clientX, y: clientY }),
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
  const target = event.target as HTMLElement;
  if (!target.closest(".vue-flow__pane")) return;
  openAddMenu(event.clientX, event.clientY, menuSpecs);
}

function onPaneContextMenu(event: MouseEvent) {
  event.preventDefault();
  showContextMenu(event.clientX, event.clientY, [
    { key: "add", label: "添加节点" },
    { key: "upload", label: "上传文件" },
    { key: "divider", label: "" },
    { key: "undo", label: "撤销", disabled: !history.canUndo.value },
    { key: "redo", label: "重做", disabled: !history.canRedo.value },
    { key: "paste", label: "粘贴", disabled: !clipboard },
    { key: "divider", label: "" },
    { key: "arrange", label: "整理画布" },
  ], "canvas", flow.screenToFlowCoordinate({ x: event.clientX, y: event.clientY }));
}

function onSelectionContextMenu({ event, nodes: selection }: { event: MouseEvent; nodes: GraphNode[] }) {
  event.preventDefault();
  const mediaCount = selection.filter((node) => typeof node.data?.url === "string" && !!node.data.url).length;
  showContextMenu(event.clientX, event.clientY, [
    { key: "duplicate", label: "创建副本" },
    { key: "horizontal", label: "水平排列", disabled: selection.length < 2 },
    { key: "vertical", label: "垂直排列", disabled: selection.length < 2 },
    { key: "grid", label: "宫格排列", disabled: selection.length < 2 },
    { key: "divider", label: "" },
    { key: "saveAsset", label: `添加到素材库${mediaCount > 1 ? `（${mediaCount} 个）` : ""}`, disabled: !mediaCount },
    { key: "divider", label: "" },
    { key: "group", label: "打组", disabled: selection.filter((node) => node.type !== "canvasGroup").length < 2 },
    { key: "ungroup", label: "解组", disabled: !selection.some((node) => node.type === "canvasGroup") },
    { key: "delete", label: "删除选中节点", danger: true },
  ], "selection", flow.screenToFlowCoordinate({ x: event.clientX, y: event.clientY }));
}

function openNodeMenu(id: string, event: MouseEvent) {
  const node = nodes.value.find((item) => item.id === id);
  const hasMedia = !!node && typeof node.data?.url === "string" && !!node.data.url;
  const canPickAsset = node?.type === "image" || node?.type === "video";
  showContextMenu(event.clientX, event.clientY, [
    { key: "duplicate", label: "创建副本" },
    { key: "copy", label: "复制节点" },
    { key: "divider", label: "" },
    ...(canPickAsset ? [{ key: "pickAsset", label: "从素材库选择…" }] : []),
    ...(hasMedia ? [{ key: "saveAsset", label: "添加到素材库…" }] : []),
    ...(canPickAsset || hasMedia ? [{ key: "divider", label: "" }] : []),
    { key: "delete", label: "删除节点", danger: true },
  ], "node", flow.screenToFlowCoordinate({ x: event.clientX, y: event.clientY }), node?.type === "canvasGroup" ? id : id);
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
  const { target, nodeId, position } = ctxMenu;
  closeContextMenu();
  if (key === "add") return openAddMenu(ctxMenu.x, ctxMenu.y, menuSpecs, position);
  if (key === "upload") return pickUpload();
  if (key === "undo") return void history.undo();
  if (key === "redo") return void history.redo();
  if (key === "paste") return void pasteNodes(position);
  if (key === "arrange") return arrangeCanvas();
  if (key === "duplicate") return target === "node" ? void duplicateNode(nodeId) : void duplicateSelection();
  if (key === "copy") return void copyNode(nodeId);
  if (key === "saveAsset") return void saveNodesToAssets(target === "node" ? [nodeId] : selectedIds());
  if (key === "pickAsset") return void pickAssetForNode(nodeId);
  if (key === "delete") return target === "node" ? removeNode(nodeId) : deleteSelection();
  if (key === "group") return groupSelection();
  if (key === "ungroup") return ungroupSelection();
  if (key === "horizontal" || key === "vertical" || key === "grid") return arrangeSelection(flow, key);
}

// ---------- 节点创建与连线 ----------
function onConnect(connection: Connection) {
  if (!connection.source || !connection.target || connection.source === connection.target) return;
  const exists = edges.value.some((edge) =>
    edge.source === connection.source && edge.target === connection.target
    && edge.sourceHandle === connection.sourceHandle && edge.targetHandle === connection.targetHandle);
  if (exists) return;
  const target = flow.findNode(connection.target);
  const source = flow.findNode(connection.source);
  const sourcePort = specOf(source?.type)?.outputs.find(port => port.id === connection.sourceHandle);
  const targetPort = specOf(target?.type)?.inputs.find(port => port.id === connection.targetHandle);
  if (!sourcePort || !targetPort || sourcePort.dataType !== targetPort.dataType) return;
  if (target && targetPort.dataType === 'image') target.data.referenceMode = 'live';
  edges.value = normalizeStoryboardEdges(nodes.value, [...edges.value, { ...connection, id: crypto.randomUUID(), type: 'simplebezier' } as CanvasEdge]);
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
  const items = filterTargets({ type: handleType, nodeType: node.type, handleId: handleId ?? "" });
  openAddMenu(
    point.clientX,
    point.clientY,
    items,
    flow.screenToFlowCoordinate({ x: point.clientX, y: point.clientY }),
    { nodeId: node.id, handleId, type: handleType },
  );
}

async function createFromMenu(type: NodeType) {
  const { position, handle } = addMenu;
  const sources = [...addMenu.sources];
  closeAddMenu();
  const node = createNode(type, position);
  if (type === "videoGeneration" || type === "imageGeneration") { node.data.projectId = props.projectId; node.data.canvasId = props.canvasId; }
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
    addMenu.sources = sources.map(node => node!.id); return;
  }
  const target = flow.findNode(targetId);
  if (!target || !compatible(target.type) || sources.some(source => source!.id === targetId)) return void ElMessage.warning('该节点无法接收选中的全部素材，请选择图片或视频生成节点');
  for (const source of sources) {
    const output = specOf(source!.type)!.outputs.find(output => specOf(target.type)!.inputs.some(input => input.dataType === output.dataType))!;
    const input = specOf(target.type)!.inputs.find(input => input.dataType === output.dataType)!;
    onConnect({ source: source!.id, sourceHandle: output.id, target: targetId, targetHandle: input.id });
  }
}

function connectNewNode(id: string, type: NodeType, handle: NonNullable<typeof addMenu.handle>) {
  const startNode = flow.findNode(handle.nodeId);
  const spec = specOf(type);
  if (!startNode || !spec) return;
  const startPort = findPort(startNode.type, handle.handleId ?? "", handle.type);
  if (!startPort) return;
  const connection: Connection = { source: "", target: "" };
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
    ? flow.screenToFlowCoordinate({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 })
    : { x: 240, y: 240 };
  const node = createNode(type, { x: position.x - 120, y: position.y - 80 });
  if (type === "videoGeneration" || type === "imageGeneration") { node.data.projectId = props.projectId; node.data.canvasId = props.canvasId; }
  deselectAll();
  node.selected = true;
  flow.addNodes(node);
}

function deselectAll() {
  flow.removeSelectedNodes(flow.getSelectedNodes.value);
}

// ---------- 选择与编辑 ----------
function selectedIds() {
  return flow.getSelectedNodes.value.map((node) => node.id);
}

function copyNodes(ids: Set<string>) {
  if (!ids.size) return;
  clipboard = {
    nodes: nodes.value.filter((node) => ids.has(node.id)).map(toStoredNode),
    edges: edges.value.filter((edge) => ids.has(edge.source) && ids.has(edge.target)).map(toStoredEdge),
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
      ? flow.screenToFlowCoordinate({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 })
      : { x: 240, y: 240 };
    return point;
  })();
  const pasted = source.nodes.map((node) => ({
    ...structuredClone(node),
    id: map.get(node.id)!,
    parentNode: node.parentNode ? map.get(node.parentNode) : undefined,
    position: node.parentNode
      ? { ...node.position }
      : { x: Math.round(base.x + (node.position.x - minX)), y: Math.round(base.y + (node.position.y - minY)) },
    selected: true,
  })) as CanvasNode[];
  const pastedEdges = source.edges
    .filter((edge) => map.has(edge.source) && map.has(edge.target))
    .map((edge) => ({ ...structuredClone(edge), id: crypto.randomUUID(), source: map.get(edge.source)!, target: map.get(edge.target)! })) as CanvasEdge[];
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
  await pasteNodes({ x: node.position.x + 32, y: node.position.y + 32 });
}

function collectWithChildren(id: string) {
  const ids = new Set<string>([id]);
  for (const node of nodes.value) if (node.parentNode === id) ids.add(node.id);
  return ids;
}

function removeNode(id: string) {
  const ids = collectWithChildren(id);
  flow.removeNodes([...ids], true);
}

function deleteSelection() {
  const selected = flow.getSelectedNodes.value;
  if (!selected.length) return;
  const ids = new Set<string>();
  for (const node of selected) for (const id of collectWithChildren(node.id)) ids.add(id);
  flow.removeNodes([...ids], true);
}

function groupSelection() {
  const selected = flow.getSelectedNodes.value.filter((node) => node.type !== "canvasGroup");
  if (selected.length < 2) return;
  const rect = getRectOfNodes(selected);
  const padding = 32;
  const header = 40;
  const groupId = crypto.randomUUID();
  const position = { x: rect.x - padding, y: rect.y - padding - header };
  const group = {
    id: groupId,
    type: "canvasGroup",
    position,
    style: { width: `${rect.width + padding * 2}px`, height: `${rect.height + padding * 2 + header}px` },
    data: { label: "分组", color: "#808080", opacity: 25 },
  } as CanvasNode;
  const origins = new Map(selected.map((node) => [node.id, { ...node.position }]));
  nodes.value = [
    group,
    ...nodes.value.map((node) => {
      if (!origins.has(node.id)) return node;
      const origin = origins.get(node.id)!;
      return {
        ...node,
        parentNode: groupId,
        position: { x: origin.x - position.x, y: origin.y - position.y },
        selected: false,
      };
    }),
  ];
  ElMessage.success("已打组");
}

function ungroupSelection() {
  const groups = flow.getSelectedNodes.value.filter((node) => node.type === "canvasGroup");
  if (!groups.length) return;
  const ids = new Set(groups.map((node) => node.id));
  const positions = new Map(groups.map((node) => [node.id, { ...node.position }]));
  nodes.value = nodes.value
    .filter((node) => !ids.has(node.id))
    .map((node) => {
      if (!node.parentNode || !ids.has(node.parentNode)) return node;
      const origin = positions.get(node.parentNode)!;
      return {
        ...node,
        parentNode: undefined,
        position: { x: Math.round(node.position.x + origin.x), y: Math.round(node.position.y + origin.y) },
      };
    });
  ElMessage.success("已解组");
}

// ---------- 画布操作 ----------
function arrangeCanvas() {
  layoutCanvas(flow);
  void flow.fitView({ padding: 0.12, minZoom: 0.52, maxZoom: 1.05, duration: 320 });
}

function undo() { void history.undo(); }
function redo() { void history.redo(); }

function onEdgeClick({ event, edge }: EdgeMouseEvent) {
  if (isStoryboardAssociationEdge(edge)) { edgeMenu.value = undefined; return; }
  const point = event as MouseEvent;
  edgeMenu.value = { id: edge.id, x: point.clientX, y: point.clientY };
}

function disconnectEdge() {
  if (!edgeMenu.value) return;
  const edge = edges.value.find((item) => item.id === edgeMenu.value?.id);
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
  const point = flow.screenToFlowCoordinate({ x: event.clientX, y: event.clientY });
  const candidate = event.dataTransfer?.getData('application/h3-image-result');
  if (candidate) {
    try {
      const value = JSON.parse(candidate);
      const batch = nodes.value.find(node => node.id === value.sourceId)?.data.imageBatches?.find(batch => batch.jobId === value.jobId);
      const asset = batch?.assets.find(asset => asset.assetId === value.assetId);
      if (!asset || !batch) return;
      const image = createNode('image', point);
      image.data = { ...image.data, url: asset.url, mediaName: '生成图片', sourceImageAssetId: asset.assetId, sourceImageJobId: batch.jobId, status: 'done' };
      deselectAll(); image.selected = true; flow.addNodes(image);
    } catch { ElMessage.warning('图片结果已变化，请重新拖出'); }
    return;
  }
  // 从素材库拖进来的文件只有库内相对路径，直接按扩展名生成素材节点。
  const assetPath = event.dataTransfer?.getData(assetDragType);
  if (assetPath) {
    await insertAsset({ name: assetPath.split("/").pop() ?? assetPath, path: assetPath, type: "file" }, point);
    return;
  }
  const files = [...(event.dataTransfer?.files ?? [])];
  if (!files.length) return;
  await createMediaNodes(files, point);
}

async function createMediaNodes(files: File[], position?: { x: number; y: number }) {
  const rect = workspace.value?.getBoundingClientRect();
  const base = position ?? (rect
    ? flow.screenToFlowCoordinate({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 })
    : { x: 240, y: 240 });
  let offset = 0;
  for (const file of files) {
    const type: NodeType | undefined = file.type.startsWith("image/") ? "image" : file.type.startsWith("video/") ? "video" : undefined;
    if (!type) {
      ElMessage.warning(`已跳过 ${file.name}：仅支持图片或视频`);
      continue;
    }
    try {
      const uploaded = await uploadMedia(file);
      const node = createNode(type, { x: base.x - 120, y: base.y + offset });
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
  return kind === "image" ? "image" : kind === "video" ? "video" : undefined;
}

/** 把素材文件落到项目里（与 Toonflow 一致：插入画布会复制，项目自包含）。 */
async function materializeAsset(entry: AssetEntry, nodeId: string) {
  if (!props.projectId) return assetReadUrl(entry.path);
  return copyAssetToProject(props.projectId, props.canvasId, nodeId, entry);
}

/** 把素材库文件放到画布上：图片生图片节点，视频生视频节点，文件复制进项目。 */
async function insertAsset(entry: AssetEntry, position?: { x: number; y: number }) {
  const type = assetNodeType(entry);
  if (!type) return void ElMessage.warning("仅支持把图片或视频素材插入画布");
  const rect = workspace.value?.getBoundingClientRect();
  const base = position
    ?? (rect ? flow.screenToFlowCoordinate({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }) : { x: 240, y: 240 });
  const node = createNode(type, { x: base.x - 120, y: base.y - 80 });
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
    ?? (rect ? flow.screenToFlowCoordinate({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }) : { x: 240, y: 240 });
  let offset = 0;
  for (const entry of entries) {
    await insertAsset(entry, { x: base.x + offset, y: base.y + offset });
    offset += 36;
  }
}

async function applyAssetToNode(id: string, entry: AssetEntry) {
  if (!assetNodeType(entry)) return void ElMessage.warning("该节点只接受图片或视频素材");
  try {
    const url = await materializeAsset(entry, id);
    flow.updateNodeData(id, { url, mediaName: entry.name, status: "done" });
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : "素材复制失败");
  }
}

async function pickAssetForNode(id: string) {
  const node = nodes.value.find((item) => item.id === id);
  if (!node) return;
  const kind: AssetKind = node.type === "video" ? "video" : "image";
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
    .map((node) => ({ name: suggestedAssetName(node), url: String(node.data.url) }));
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
  if (editing) return;
  const command = event.ctrlKey || event.metaKey;
  const key = event.key.toLowerCase();
  if (command && key === "z") { event.preventDefault(); event.shiftKey ? void redo() : void undo(); }
  else if (command && key === "y") { event.preventDefault(); void redo(); }
  else if (command && key === "c") { event.preventDefault(); copySelection(); }
  else if (command && key === "v") { event.preventDefault(); void pasteClipboard(); }
  else if (command && key === "d") { event.preventDefault(); void duplicateSelection(); }
  else if (command && key === "a") { event.preventDefault(); nodes.value = nodes.value.map((node) => ({ ...node, selected: true })); }
  else if (command && key === "f") { event.preventDefault(); searchRef.value?.open(); }
  else if (command && key === "s") { event.preventDefault(); void save(true); }
  else if (key === "delete" || key === "backspace") { event.preventDefault(); deleteSelection(); }
  else if (key === "escape") { closeAllMenus(); deselectAll(); }
}

async function pasteClipboard() {
  try {
    const items = await navigator.clipboard.read();
    const files: File[] = [];
    for (const item of items) for (const type of item.types.filter(type => type.startsWith('image/'))) {
      files.push(new File([await item.getType(type)], `粘贴图片-${Date.now()}.png`, { type })); break;
    }
    if (files.length) { await createMediaNodes(files); return; }
  } catch { /* The browser may deny system clipboard access; canvas copies remain available. */ }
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
  display: flex;
  width: 100%;
  height: 100dvh;
  flex-direction: column;
  overflow: hidden;
  background: var(--el-bg-color-page);
}

.canvasTopbar {
  display: flex;
  height: 52px;
  flex: 0 0 52px;
  align-items: center;
  gap: 10px;
  padding: 0 14px;
  border-bottom: 1px solid var(--el-border-color);
  background: var(--el-bg-color);
}

.backButton {
  display: flex;
  align-items: center;
  gap: 6px;
  height: 30px;
  padding: 0 10px;
  border: 1px solid transparent;
  border-radius: var(--el-border-radius-base);
  background: transparent;
  color: var(--el-text-color-regular);
  font-size: 12px;
  cursor: pointer;
}

.backButton:hover {
  border-color: var(--el-border-color);
  color: var(--el-text-color-primary);
}

.brandMark {
  display: block;
  width: 38px;
  height: 26px;
  object-fit: contain;
}

.projectName {
  max-width: 180px;
  overflow: hidden;
  color: var(--el-text-color-secondary);
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.projectSeparator { color: var(--el-text-color-placeholder); }
.canvasSwitcher { flex: 0 0 auto; }
.canvasDropdownItem { display: flex; width: 100%; align-items: center; justify-content: space-between; gap: 18px; }
.canvasDropdownItem small { color: var(--el-color-primary); font-size: 10px; }
.deleteCanvasCommand { color: var(--el-color-danger); }

.canvasName {
  width: min(280px, 30vw);
  padding: 4px 8px;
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
  color: var(--el-text-color-secondary);
  font-size: 11px;
}

.saveState.dirty {
  color: var(--el-color-warning);
}

.saveState.error {
  color: var(--el-color-danger);
}

.saveState.saving {
  color: var(--el-color-primary);
}

.topActions {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-left: auto;
}

.canvasWorkspace {
  position: relative;
  flex: 1;
  min-height: 0;
  background: var(--el-bg-color);
}

.canvasWorkspace :deep(.vue-flow) {
  width: 100%;
  height: 100%;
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

.spinner {
  width: 18px;
  height: 18px;
  border: 2px solid var(--el-border-color);
  border-top-color: var(--el-color-primary);
  border-radius: 50%;
  animation: canvasSpin 0.8s linear infinite;
}

@keyframes canvasSpin {
  to { transform: rotate(360deg); }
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

@media (max-width: 900px) {
  .projectName, .projectSeparator { display: none; }
  .canvasName { width: min(190px, 22vw); }
  .canvasTopbar { gap: 5px; padding: 0 8px; }
}
</style>
