<template>
  <Teleport to="body">
    <button v-if="sources.length" class="selectionHandle nodrag nopan" :style="position"
            title="拖动，将选中素材连接到生成节点或空白处" aria-label="拉取选中素材" @pointerdown.stop.prevent="start">＋
    </button>
    <svg v-if="drag" class="selectionWire">
      <path
          :d="`M ${drag.x} ${drag.y} C ${drag.x + 90} ${drag.y}, ${drag.endX - 90} ${drag.endY}, ${drag.endX} ${drag.endY}`"/>
    </svg>
  </Teleport>
</template>
<script setup lang="ts">
import {computed, ref, onBeforeUnmount} from 'vue';
import {getRectOfNodes, useVueFlow} from '@vue-flow/core';
import {specOf} from '../nodeSpecs';

const flow = useVueFlow();
const emit = defineEmits<{ release: [sourceIds: string[], x: number, y: number, targetId?: string] }>();
const sources = computed(() => flow.getSelectedNodes.value.filter(node => specOf(node.type)?.outputs.length));
const position = computed(() => {
  if (!sources.value.length) return {};
  const rect = getRectOfNodes(sources.value);
  const p = flow.flowToScreenCoordinate({x: rect.x + rect.width, y: rect.y + rect.height / 2});
  return {left: `${p.x + 16}px`, top: `${p.y - 14}px`};
});
const drag = ref<{ x: number; y: number; endX: number; endY: number; sources: string[] }>();

function move(event: PointerEvent) {
  if (drag.value) {
    drag.value.endX = event.clientX;
    drag.value.endY = event.clientY;
  }
}

function clear() {
  drag.value = undefined;
  window.removeEventListener('pointermove', move);
  window.removeEventListener('pointerup', finish);
  window.removeEventListener('pointercancel', clear);
}

function finish(event: PointerEvent) {
  if (!drag.value) return;
  const ids = [...drag.value.sources];
  const target = document.elementFromPoint(event.clientX, event.clientY)?.closest('.vue-flow__node')?.getAttribute('data-id') || undefined;
  clear();
  emit('release', ids, event.clientX, event.clientY, target);
}

function start(event: PointerEvent) {
  if (event.button !== 0) return;
  drag.value = {
    x: event.clientX,
    y: event.clientY,
    endX: event.clientX,
    endY: event.clientY,
    sources: sources.value.map(node => node.id)
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', finish);
  window.addEventListener('pointercancel', clear);
}

onBeforeUnmount(clear);
</script>
<style scoped>
.selectionHandle {
  position: fixed;
  z-index: 12;
  width: 28px;
  height: 28px;
  display: grid;
  place-items: center;
  border: 1px solid var(--el-color-primary);
  border-radius: 50%;
  background: var(--el-bg-color);
  color: var(--el-color-primary);
  font-size: 22px;
  cursor: crosshair;
  box-shadow: 0 2px 10px #0003
}

.selectionWire {
  position: fixed;
  inset: 0;
  width: 100vw;
  height: 100vh;
  pointer-events: none;
  z-index: 3000
}

.selectionWire path {
  fill: none;
  stroke: var(--el-color-primary);
  stroke-width: 2;
  stroke-dasharray: 6 4
}
</style>
