<template>
  <div
    class="nodeSkeleton"
    :class="{ selected: nodeSelected, resizing: sizing }"
    :style="{ width: `${size.width}px` }"
    @contextmenu.prevent.stop="openMenu($event)">
    <div class="titleBar">
      <component :is="spec.icon" class="titleIcon" :size="16" aria-hidden="true" />
      <input
        v-if="editing"
        ref="labelInput"
        v-model="labelDraft"
        class="labelInput nodrag nopan"
        aria-label="节点名称"
        @pointerdown.stop
        @keydown.stop
        @keydown.enter="commitLabel"
        @keydown.esc.prevent="editing = false"
        @blur="commitLabel" />
      <span
        v-else
        class="labelText"
        :title="`${data.label}（双击重命名）`"
        @dblclick.stop="startEdit">{{ data.label }}</span>
      <span v-if="detail" class="titleDetail" dir="ltr">{{ detail }}</span>
      <span v-if="statusTimingLabel" class="statusTiming" role="note">{{ statusTimingLabel }}</span>
      <div v-if="!data.agentManaged" class="nodeActions nodrag nopan" @pointerdown.stop @dblclick.stop>
        <el-button v-if="$slots.bottom && bottomPanelMode === 'manual'" class="panelToggle" text size="small" :aria-expanded="bottomPanelOpen" :aria-controls="`node-panel-${id}`" :aria-label="`${bottomPanelOpen ? '收起' : '打开'}${bottomPanelLabel}面板`" :title="`${bottomPanelOpen ? '收起' : '打开'}${bottomPanelLabel}面板`" @click.stop="bottomPanelOpen = !bottomPanelOpen">{{ bottomPanelOpen ? '收起' : bottomPanelLabel }}</el-button>
        <el-button text :icon="IconCopyPlus" title="创建副本" aria-label="创建副本" @click.stop="actions?.duplicateNode(id)" />
        <el-button text :icon="IconTrash" title="删除节点" aria-label="删除节点" @click.stop="actions?.removeNode(id)" />
        <el-button text :icon="IconDots" title="更多操作" aria-label="更多操作" @click.stop="openMenu($event)" />
      </div>
    </div>
    <div class="cardContainer">
      <el-card class="contentCard" :class="{ selected: nodeSelected }" shadow="never" :body-style="{ padding: '8px' }">
        <slot />
      </el-card>
      <Handle
        v-for="(port, index) in spec.inputs"
        :id="port.id"
        :key="port.id"
        class="nodeHandle target"
        type="target"
        :position="Position.Left"
        :style="{ top: `${((index + 1) / (spec.inputs.length + 1)) * 100}%` }"
        :is-valid-connection="isValidConnection"
        :title="`${port.label} · ${port.dataType}`">
        <component :is="connectedIds.has(port.id) ? IconCircleDot : IconCircleDashed" class="handleIcon" :size="18" />
      </Handle>
      <Handle
        v-for="(port, index) in spec.outputs"
        :id="port.id"
        :key="port.id"
        class="nodeHandle source"
        type="source"
        :position="Position.Right"
        :style="{ top: `${((index + 1) / (spec.outputs.length + 1)) * 100}%` }"
        :is-valid-connection="isValidConnection"
        :title="`${port.label} · ${port.dataType}`">
        <component :is="connectedIds.has(port.id) ? IconCircleDot : IconCircleDashed" class="handleIcon" :size="18" />
      </Handle>
      <button
        v-if="spec.resizable"
        class="resizeCorner nodrag nopan"
        type="button"
        aria-label="调整节点大小"
        @pointerdown.stop.prevent="startResize"
        @pointermove.stop="moveResize"
        @pointerup.stop="finishResize"
        @pointercancel="finishResize"
        @lostpointercapture="finishResize"
        @dblclick.stop />
    </div>
    <div
      v-if="$slots.bottom && (bottomPanelMode === 'selected' ? nodeSelected : bottomPanelOpen)"
      :id="`node-panel-${id}`"
      class="nodeBottomPanel nodrag nopan nowheel"
      :style="panelStyle"
      @keydown.esc.stop="bottomPanelMode === 'manual' && (bottomPanelOpen = false)"
      @pointerdown.stop
      @dblclick.stop
      @wheel.stop>
      <header v-if="bottomPanelMode === 'manual'" class="panelHeading">
        <strong>{{ data.label }} · {{ bottomPanelLabel }}</strong>
        <el-button text size="small" aria-label="关闭编辑面板" @click.stop="bottomPanelOpen = false">收起</el-button>
      </header>
      <slot name="bottom" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, inject, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import { Handle, Position, useVueFlow, type Connection } from "@vue-flow/core";
import { IconCircleDashed, IconCircleDot, IconCopyPlus, IconDots, IconTrash } from "@tabler/icons-vue";
import { specOf, type H3NodeData, type NodeType } from "./nodeSpecs";
import { canvasNodeActionsKey } from "./canvasContext";
import { generationDurationLabel, type GenerationTiming } from "../../../../../shared/generationTiming";

const props = withDefaults(defineProps<{
  id: string;
  data: H3NodeData;
  selected?: boolean;
  nodeType: NodeType;
  detail?: string;
  statusTiming?: GenerationTiming;
  statusTimingStatus?: 'running' | 'succeeded' | 'stopped';
  bottomPanelMode?: 'selected' | 'manual';
  bottomPanelLabel?: string;
}>(), { bottomPanelMode: 'selected', bottomPanelLabel: '编辑' });
const timingNow = ref(Date.now());
let timingClock: ReturnType<typeof setInterval> | undefined;
watch(() => props.statusTimingStatus === 'running' && !!props.statusTiming?.runStartedAt, active => {
  if (timingClock) clearInterval(timingClock);
  timingClock = active ? setInterval(() => { timingNow.value = Date.now(); }, 1000) : undefined;
}, { immediate: true });
onBeforeUnmount(() => { if (timingClock) clearInterval(timingClock); });
const statusTimingLabel = computed(() => generationDurationLabel(props.statusTiming, props.statusTimingStatus || 'succeeded', timingNow.value));
const flow = useVueFlow();
const actions = inject(canvasNodeActionsKey, undefined);
const spec = computed(() => specOf(props.nodeType)!);
const nodeSelected = computed(() => !!props.selected);
const bottomPanelOpen = defineModel<boolean>('panelOpen', { default: false });
watch(nodeSelected, selected => { if (!selected) bottomPanelOpen.value = false; });
watch(bottomPanelOpen, open => {
  if (!open || props.bottomPanelMode !== 'manual') return;
  const node = flow.findNode(props.id);
  if (!node) return;
  flow.removeSelectedNodes(flow.getSelectedNodes.value.filter(item => item.id !== props.id));
  flow.addSelectedNodes([node]);
});
const panelStyle = computed(() => {
  const node = flow.findNode(props.id);
  if (!node || !nodeSelected.value) return {};
  const zoom = flow.viewport.value.zoom || 1;
  const point = flow.flowToScreenCoordinate(node.computedPosition);
  const width = Math.min(620, (window.innerWidth - 32) / zoom);
  const height = Math.min(560, window.innerHeight - 120);
  const left = Math.max(16, Math.min(point.x, window.innerWidth - width * zoom - 16));
  const top = Math.max(80, Math.min(point.y + (node.dimensions.height + 12) * zoom, window.innerHeight - height - 16));
  return { left: `${(left - point.x) / zoom}px`, top: `${(top - point.y) / zoom}px`, width: `${width}px`, maxHeight: `${height / zoom}px`, overflowY: 'auto' as const };
});
const editing = ref(false);
const labelDraft = ref("");
const labelInput = ref<HTMLInputElement>();
const size = ref({ width: Number(props.data.width) || spec.value.width, height: Number(props.data.height) || 0 });
const sizing = shallowRef<{ startX: number; startY: number; width: number; height: number; pointerId: number; node: HTMLElement }>();
const connectedIds = computed(() => {
  const ids = new Set<string>();
  for (const edge of flow.getEdges.value) {
    if (edge.source === props.id && edge.sourceHandle) ids.add(edge.sourceHandle);
    if (edge.target === props.id && edge.targetHandle) ids.add(edge.targetHandle);
  }
  return ids;
});

watch(() => props.data.width, (value) => { if (value && !sizing.value) size.value.width = Number(value); });

function isValidConnection(connection: Connection) {
  const sourceSpec = specOf(flow.findNode(connection.source)?.type);
  const targetSpec = specOf(flow.findNode(connection.target)?.type);
  const sourcePort = sourceSpec?.outputs.find((port) => port.id === connection.sourceHandle);
  const targetPort = targetSpec?.inputs.find((port) => port.id === connection.targetHandle);
  return !!sourcePort && !!targetPort && sourcePort.dataType === targetPort.dataType;
}

function openMenu(event: MouseEvent) {
  actions?.openNodeMenu(props.id, event);
}

function startEdit() {
  if(props.data.agentManaged)return;
  labelDraft.value = props.data.label;
  editing.value = true;
  requestAnimationFrame(() => labelInput.value?.select());
}

function commitLabel() {
  if (!editing.value) return;
  const label = labelDraft.value.trim();
  if (label && label !== props.data.label) flow.updateNodeData(props.id, { label });
  editing.value = false;
}

function startResize(event: PointerEvent) {
  const nodeElement = (event.currentTarget as HTMLElement).closest(".nodeSkeleton") as HTMLElement;
  sizing.value = {
    startX: event.clientX,
    startY: event.clientY,
    width: nodeElement.offsetWidth,
    height: nodeElement.offsetHeight,
    pointerId: event.pointerId,
    node: nodeElement,
  };
  (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
}

function moveResize(event: PointerEvent) {
  const state = sizing.value;
  if (!state || event.pointerId !== state.pointerId) return;
  const zoom = flow.viewport.value.zoom || 1;
  const width = Math.max(spec.value.width, Math.round(state.width + (event.clientX - state.startX) / zoom));
  const height = Math.max(80, Math.round(state.height + (event.clientY - state.startY) / zoom));
  size.value = { width, height };
  const element = state.node.querySelector(".contentCard") as HTMLElement | null;
  if (element) element.style.minHeight = `${Math.max(0, height - 28)}px`;
  flow.updateNode(props.id, { style: { width: `${width}px` } });
}

function finishResize() {
  const state = sizing.value;
  if (!state) return;
  sizing.value = undefined;
  flow.updateNodeData(props.id, { width: size.value.width, height: size.value.height });
}
</script>

<style scoped>
.nodeSkeleton {
  position: relative;
  color: var(--el-text-color-primary);
  text-align: left;
  font-size: 12px;
}

.nodeBottomPanel {
  position: absolute;
  top: calc(100% + 12px);
  left: 0;
  z-index: 1200;
  box-sizing: border-box;
  width: min(620px, calc(100vw - 64px));
  padding: 14px 16px;
  border: 1px solid var(--el-border-color);
  border-radius: var(--el-border-radius-base);
  background: var(--el-bg-color-overlay);
  box-shadow: var(--el-box-shadow-light);
}

.panelHeading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin: -7px -8px 10px 0;
  font-size: 12px;
}

.panelHeading strong {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.nodeSkeleton .titleBar {
  position: relative;
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: 6px;
  padding: 0 4px 8px;
  font-size: 14px;
  line-height: 20px;
}

.nodeSkeleton .titleIcon {
  color: var(--el-text-color-secondary);
}

.nodeSkeleton.selected .titleIcon {
  color: var(--el-color-primary);
}

.nodeSkeleton .labelText {
  overflow: hidden;
  color: var(--el-text-color-primary);
  text-overflow: ellipsis;
  white-space: nowrap;
  cursor: grab;
  user-select: none;
}

.nodeSkeleton .labelText:active {
  cursor: grabbing;
}

.nodeSkeleton .labelInput {
  box-sizing: border-box;
  width: 100%;
  min-width: 0;
  padding: 0 4px;
  border: 1px solid var(--el-color-primary);
  border-radius: var(--el-border-radius-small);
  outline: none;
  background: var(--el-bg-color);
  color: inherit;
  font: inherit;
}

.nodeSkeleton .titleDetail {
  grid-area: 1 / 3;
  color: var(--el-text-color-secondary);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.nodeSkeleton .statusTiming {
  position: absolute;
  z-index: 5;
  top: 30px;
  left: 8px;
  padding: 5px 7px;
  border: 1px solid #ffffff30;
  border-radius: 6px;
  background: #15191de8;
  color: #f2f5ec;
  font-size: 11px;
  white-space: nowrap;
  pointer-events: none;
  opacity: 0;
  transition: opacity .12s ease;
}
.nodeSkeleton .titleBar:hover .statusTiming,
.nodeSkeleton .titleBar:focus-within .statusTiming { opacity: 1; }

.nodeSkeleton .nodeActions {
  grid-area: 1 / 3;
  display: none;
  justify-self: end;
  gap: 2px;
}

.nodeSkeleton:hover .nodeActions,
.nodeSkeleton.selected .nodeActions,
.nodeSkeleton .nodeActions:has(:focus-visible) {
  display: flex;
}

.nodeSkeleton:hover .titleDetail,
.nodeSkeleton.selected .titleDetail {
  display: none;
}

.nodeSkeleton .nodeActions :deep(.el-button) {
  width: 24px;
  height: 24px;
  margin: 0;
  padding: 0;
}

.nodeSkeleton .nodeActions :deep(.panelToggle) {
  width: auto;
  min-width: 42px;
  padding: 0 5px;
  font-size: 11px;
}

.nodeSkeleton .cardContainer {
  position: relative;
}

.nodeSkeleton .contentCard {
  border-color: var(--el-border-color);
  border-radius: var(--el-border-radius-base);
  background: var(--el-bg-color-overlay);
  transition: border-color 0.15s ease;
}

.nodeSkeleton .contentCard.selected {
  border-color: color-mix(in srgb, var(--el-color-primary) 55%, var(--el-border-color));
}

.nodeSkeleton :deep(.el-card__body) {
  overflow: hidden;
}

.nodeSkeleton .nodeHandle {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  border: 0;
  background: transparent;
  color: var(--el-text-color-secondary);
}

.nodeSkeleton .nodeHandle.vue-flow__handle-left {
  left: -12px;
}

.nodeSkeleton .nodeHandle.vue-flow__handle-right {
  right: -12px;
}

.nodeSkeleton .nodeHandle::before {
  content: "";
  position: absolute;
  inset: -12px;
  border-radius: 50%;
}

.nodeSkeleton .handleIcon {
  pointer-events: none;
  opacity: 0;
  transition: opacity 120ms ease-out;
}

.nodeSkeleton:hover .handleIcon,
.nodeSkeleton.selected .handleIcon,
.nodeSkeleton .nodeHandle.linking .handleIcon {
  opacity: 1;
}

.nodeSkeleton .nodeHandle:hover {
  color: var(--el-color-primary);
}

.nodeSkeleton .resizeCorner {
  position: absolute;
  right: 3px;
  bottom: 3px;
  width: 8px;
  height: 8px;
  padding: 0;
  border: 1px solid var(--el-border-color);
  border-radius: 2px;
  background: var(--el-bg-color);
  opacity: 0;
  cursor: nwse-resize;
  touch-action: none;
}

.nodeSkeleton:hover .resizeCorner,
.nodeSkeleton.resizing .resizeCorner {
  opacity: 0.6;
}

@media (hover: none) {
  .nodeSkeleton .nodeActions,
  .nodeSkeleton .handleIcon {
    display: flex;
    opacity: 1;
  }
  .nodeSkeleton .titleDetail {
    display: none;
  }
}
</style>
