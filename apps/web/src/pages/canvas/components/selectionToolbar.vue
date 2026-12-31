<template>
  <Teleport to="body">
    <el-card
        v-if="visible"
        class="selectionToolbar"
        :class="{ assistantOpen }"
        shadow="never"
        :body-style="{ padding: '4px' }"
        :style="toolbarStyle"
        @pointerdown.stop
        @dblclick.stop
        @contextmenu.prevent.stop>
      <div class="toolbarActions">
        <template v-if="canArrange">
          <el-button text :icon="IconLayoutColumns" :disabled="!canArrange" @click="emit('arrange', 'horizontal')">
            水平排列
          </el-button>
          <el-button text :icon="IconLayoutRows" :disabled="!canArrange" @click="emit('arrange', 'vertical')">垂直排列
          </el-button>
          <el-button text :icon="IconLayoutGrid" :disabled="!canArrange" @click="emit('arrange', 'grid')">宫格排列
          </el-button>
          <span class="toolbarDivider" aria-hidden="true"/>
          <el-button text :icon="IconCopyPlus" @click="emit('duplicate')">创建副本</el-button>
          <el-button text :icon="IconBoxMultiple" :disabled="!canGroup" @click="emit('group')">打组</el-button>
        </template>
        <el-button v-if="hasGroup" text :icon="IconDeselect" @click="emit('ungroup')">解组</el-button>
        <el-button text :icon="IconCopy" @click="emit('copy')">复制节点</el-button>
        <el-button text :icon="IconFolders" :disabled="!mediaCount" @click="emit('saveAsset')">添加到素材库</el-button>
        <el-button v-if="!canArrange" text :icon="IconCopyPlus" @click="emit('duplicate')">创建副本</el-button>
        <el-button text :icon="IconTrash" @click="emit('delete')">删除</el-button>
      </div>
    </el-card>
  </Teleport>
</template>

<script setup lang="ts">
import {computed} from "vue";
import {canArrangeNodes, canGroupNodes, type ArrangeNode} from '../arrange';
import {getRectOfNodes, useVueFlow} from "@vue-flow/core";
import {
  IconBoxMultiple,
  IconCopy,
  IconCopyPlus,
  IconDeselect,
  IconFolders,
  IconLayoutColumns,
  IconLayoutGrid,
  IconLayoutRows,
  IconTrash,
} from "@tabler/icons-vue";

defineProps<{ assistantOpen: boolean }>();
const emit = defineEmits<{
  duplicate: [];
  copy: [];
  saveAsset: [];
  group: [];
  ungroup: [];
  delete: [];
  arrange: [mode: "horizontal" | "vertical" | "grid"];
}>();
const flow = useVueFlow();
const selected = computed(() => flow.getSelectedNodes.value);
const visible = computed(() => selected.value.length > 1 || selected.value.length === 1 && ['unknown', 'canvasGroup'].includes(selected.value[0]?.type || ''));
const canArrange = computed(() => canArrangeNodes(selected.value as unknown as ArrangeNode[], flow.getNodes.value as unknown as ArrangeNode[]));
const hasGroup = computed(() => selected.value.some((node) => node.type === "canvasGroup"));
const mediaCount = computed(() => selected.value.filter((node) => typeof node.data?.url === "string" && !!node.data.url).length);
const canGroup = computed(() => canGroupNodes(selected.value as unknown as ArrangeNode[], flow.getNodes.value as unknown as ArrangeNode[]));

const toolbarStyle = computed(() => {
  const nodes = selected.value;
  if (!nodes.length) return {display: "none"};
  const rect = getRectOfNodes(nodes);
  const topPoint = flow.flowToScreenCoordinate({x: rect.x + rect.width / 2, y: rect.y});
  const bottomPoint = flow.flowToScreenCoordinate({x: rect.x + rect.width / 2, y: rect.y + rect.height});
  const halfWidth = Math.min((window.innerWidth - 24) / 2, canArrange.value ? 460 : 130);
  const toolbarHeight = document.querySelector<HTMLElement>(".selectionToolbar")?.offsetHeight || 48;
  const safeTop = 64;
  const safeBottom = window.innerHeight - 56;
  const aboveTop = topPoint.y - 14 - toolbarHeight;
  const belowTop = bottomPoint.y + 14;
  const placeAbove = aboveTop >= safeTop || belowTop + toolbarHeight > safeBottom;
  return {
    left: `${Math.max(halfWidth + 12, Math.min(window.innerWidth - halfWidth - 12, topPoint.x))}px`,
    top: `${placeAbove ? Math.max(safeTop + toolbarHeight, topPoint.y - 14) : belowTop}px`,
    transform: placeAbove ? "translate(-50%, -100%)" : "translate(-50%, 0)",
  };
});
</script>

<style scoped>
.selectionToolbar {
  max-width: calc(100vw - 24px);
  position: fixed;
  z-index: 1900;
  border-radius: var(--el-border-radius-base);
  background: var(--el-bg-color-overlay);
  box-shadow: var(--el-box-shadow-light);
}

@media (max-width: 1100px) {
  .selectionToolbar.assistantOpen {
    display: none;
  }
}

.toolbarActions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 2px;
}

.toolbarActions :deep(.el-button) {
  margin: 0;
  padding: 0 8px;
  font-size: 12px;
}

.toolbarDivider {
  width: 1px;
  height: 16px;
  margin: 0 4px;
  background: var(--el-border-color-lighter);
}
</style>
