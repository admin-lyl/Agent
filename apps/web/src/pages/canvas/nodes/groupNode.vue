<template>
  <div
    class="groupNode"
    :class="{ selected }"
    :style="groupStyle"
    @contextmenu.prevent.stop="openMenu($event)">
    <input
      v-if="editing"
      ref="labelInput"
      v-model="labelDraft"
      class="groupLabelInput nodrag nopan"
      aria-label="分组名称"
      @pointerdown.stop
      @click.stop
      @dblclick.stop
      @keydown.stop
      @keydown.enter="commitLabel"
      @keydown.esc.prevent="editing = false"
      @blur="commitLabel" />
    <span
      v-else
      class="groupLabel"
      :title="`${data.label || '分组'}（双击重命名）`"
      @dblclick.stop="startEdit">{{ data.label || "分组" }}</span>
    <button
      v-for="corner in corners"
      :key="corner.name"
      class="resizeCorner nodrag nopan"
      :class="corner.name"
      type="button"
      :aria-label="`调整分组${corner.label}`"
      @pointerdown.stop.prevent="startResize($event, corner)"
      @pointermove.stop="moveResize"
      @pointerup.stop="finishResize"
      @pointercancel="finishResize"
      @lostpointercapture="finishResize"
      @dblclick.stop />
  </div>
</template>

<script setup lang="ts">
import { computed, inject, ref, shallowRef } from "vue";
import { useVueFlow, type GraphNode } from "@vue-flow/core";
import type { H3NodeData } from "../nodeSpecs";
import { canvasNodeActionsKey } from "../canvasContext";

const props = defineProps<{ id: string; data: H3NodeData; selected?: boolean }>();
const flow = useVueFlow();
const actions = inject(canvasNodeActionsKey, undefined);
const editing = ref(false);
const labelDraft = ref("");
const labelInput = ref<HTMLInputElement>();
const corners = [
  { name: "topLeft", label: "左上角", x: -1, y: -1 },
  { name: "topRight", label: "右上角", x: 1, y: -1 },
  { name: "bottomLeft", label: "左下角", x: -1, y: 1 },
  { name: "bottomRight", label: "右下角", x: 1, y: 1 },
] as const;
type Corner = (typeof corners)[number];

const groupStyle = computed(() => {
  const color = props.data.color ?? "#808080";
  const opacity = Number(props.data.opacity ?? 25);
  return {
    borderColor: props.selected ? "color-mix(in srgb, var(--el-color-primary) 55%, var(--el-border-color))" : "var(--el-border-color)",
    background: `color-mix(in srgb, ${color} ${opacity}%, transparent)`,
  };
});

const resize = shallowRef<{
  node: GraphNode;
  corner: Corner;
  pointerId: number;
  startX: number;
  startY: number;
  width: number;
  height: number;
  x: number;
  y: number;
}>();

function openMenu(event: MouseEvent) {
  actions?.openNodeMenu(props.id, event);
}

function startEdit() {
  labelDraft.value = props.data.label || "分组";
  editing.value = true;
  requestAnimationFrame(() => labelInput.value?.select());
}

function commitLabel() {
  if (!editing.value) return;
  const label = labelDraft.value.trim();
  if (label) flow.updateNodeData(props.id, { label });
  editing.value = false;
}

function startResize(event: PointerEvent, corner: Corner) {
  const node = flow.findNode(props.id);
  if (!node) return;
  const style = typeof node.style === "object" && node.style ? (node.style as Record<string, string>) : {};
  resize.value = {
    node,
    corner,
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    width: Number.parseFloat(style.width ?? "") || node.dimensions.width || 320,
    height: Number.parseFloat(style.height ?? "") || node.dimensions.height || 200,
    x: node.position.x,
    y: node.position.y,
  };
  (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
}

function moveResize(event: PointerEvent) {
  const state = resize.value;
  if (!state || event.pointerId !== state.pointerId) return;
  const zoom = flow.viewport.value.zoom || 1;
  const dx = (event.clientX - state.startX) / zoom;
  const dy = (event.clientY - state.startY) / zoom;
  const width = Math.max(180, Math.round(state.width + dx * state.corner.x));
  const height = Math.max(120, Math.round(state.height + dy * state.corner.y));
  const x = state.x + (state.corner.x < 0 ? state.width - width : 0);
  const y = state.y + (state.corner.y < 0 ? state.height - height : 0);
  const shiftX = x - state.node.position.x;
  const shiftY = y - state.node.position.y;
  if (shiftX || shiftY) {
    for (const child of flow.getNodes.value) {
      if (child.parentNode === props.id) {
        flow.updateNode(child.id, { position: { x: child.position.x - shiftX, y: child.position.y - shiftY } });
      }
    }
  }
  flow.updateNode(props.id, {
    position: { x, y },
    style: { ...(typeof state.node.style === "object" ? state.node.style : {}), width: `${width}px`, height: `${height}px` },
  });
  state.width = width;
  state.height = height;
  state.x = x;
  state.y = y;
}

function finishResize() {
  resize.value = undefined;
}
</script>

<style scoped>
.groupNode {
  position: relative;
  box-sizing: border-box;
  width: 100%;
  height: 100%;
  border: 1px solid var(--el-border-color);
  border-radius: var(--el-border-radius-base);
}

.groupNode.selected {
  border-color: color-mix(in srgb, var(--el-color-primary) 55%, var(--el-border-color));
}

.groupNode .groupLabel,
.groupNode .groupLabelInput {
  position: absolute;
  left: 0;
  bottom: calc(100% + 8px);
  height: 22px;
  max-width: 100%;
  line-height: 20px;
}

.groupNode .groupLabel {
  display: inline-block;
  overflow: hidden;
  color: var(--el-text-color-secondary);
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
  cursor: text;
  user-select: none;
}

.groupNode .groupLabelInput {
  box-sizing: border-box;
  width: 100%;
  padding: 0 3px;
  border: 1px solid var(--el-color-primary);
  border-radius: var(--el-border-radius-small);
  outline: none;
  background: var(--el-bg-color);
  color: var(--el-text-color-primary);
  font-size: 12px;
}

.groupNode .resizeCorner {
  position: absolute;
  width: 9px;
  height: 9px;
  padding: 0;
  border: 1px solid var(--el-color-primary);
  border-radius: 2px;
  background: var(--el-bg-color);
  opacity: 0;
  touch-action: none;
}

.groupNode:hover .resizeCorner,
.groupNode.selected .resizeCorner {
  opacity: 1;
}

.groupNode .resizeCorner.topLeft { top: -5px; left: -5px; cursor: nwse-resize; }
.groupNode .resizeCorner.topRight { top: -5px; right: -5px; cursor: nesw-resize; }
.groupNode .resizeCorner.bottomLeft { bottom: -5px; left: -5px; cursor: nesw-resize; }
.groupNode .resizeCorner.bottomRight { bottom: -5px; right: -5px; cursor: nwse-resize; }
</style>
