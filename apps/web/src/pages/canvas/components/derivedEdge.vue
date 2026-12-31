<template>
  <g class="derivedEdge" :class="{ selected }" :data-operation-id="data?.operationId" :data-operation-type="data?.operationType">
    <BaseEdge :id="id" :path="path" :marker-end="markerEnd" :style="edgeStyle"/>
  </g>
</template>

<script setup lang="ts">
import {computed} from 'vue';
import {BaseEdge, useVueFlow} from '@vue-flow/core';
import type {DerivedEdgeData} from '@h3-video/shared/canvasContract';

const props = defineProps<{
  id: string;
  source: string;
  target: string;
  markerEnd?: string;
  selected?: boolean;
  data?: DerivedEdgeData;
  style?: Record<string, string | number>;
}>();

const flow = useVueFlow();

/** Result nodes have no input ports; derive anchor points from the real node rectangles. */
function rectOf(id: string) {
  const node = flow.findNode(id);
  if (!node) return undefined;
  const position = node.computedPosition ?? node.position;
  const width = Number(node.dimensions?.width || (node as unknown as { width?: number }).width || 240);
  const height = Number(node.dimensions?.height || (node as unknown as { height?: number }).height || 120);
  return {x: position.x, y: position.y, width, height};
}

const path = computed(() => {
  const source = rectOf(props.source);
  const target = rectOf(props.target);
  if (!source || !target) return '';
  const sx = source.x + source.width;
  const sy = source.y + source.height / 2;
  const tx = target.x;
  const ty = target.y + target.height / 2;
  const distance = Math.max(40, Math.abs(tx - sx) / 2);
  return `M ${sx},${sy} C ${sx + distance},${sy} ${tx - distance},${ty} ${tx},${ty}`;
});

const edgeStyle = computed(() => ({...props.style}));
</script>

<style scoped>
.derivedEdge :deep(.vue-flow__edge-path),
.derivedEdge :deep(path) {
  stroke: var(--el-color-primary);
  stroke-width: 1.5;
  stroke-dasharray: 6 4;
}

.derivedEdge.selected :deep(path) {
  stroke-width: 2.5;
}
</style>
