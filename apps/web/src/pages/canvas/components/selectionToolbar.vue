<template>
  <Teleport to="body">
    <el-card
      v-if="visible"
      class="selectionToolbar"
      shadow="never"
      :body-style="{ padding: '4px' }"
      :style="toolbarStyle"
      @pointerdown.stop
      @dblclick.stop
      @contextmenu.prevent.stop>
      <div class="toolbarActions">
        <el-button text :icon="IconLayoutColumns" :disabled="!canArrange" @click="emit('arrange', 'horizontal')">水平排列</el-button>
        <el-button text :icon="IconLayoutRows" :disabled="!canArrange" @click="emit('arrange', 'vertical')">垂直排列</el-button>
        <el-button text :icon="IconLayoutGrid" :disabled="!canArrange" @click="emit('arrange', 'grid')">宫格排列</el-button>
        <span class="toolbarDivider" aria-hidden="true" />
        <el-button text :icon="IconCopyPlus" @click="emit('duplicate')">创建副本</el-button>
        <el-button text :icon="IconBoxMultiple" :disabled="!canGroup" @click="emit('group')">打组</el-button>
        <el-button text :icon="IconDeselect" :disabled="!hasGroup" @click="emit('ungroup')">解组</el-button>
        <el-button text :icon="IconTrash" @click="emit('delete')">删除</el-button>
      </div>
    </el-card>
  </Teleport>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { getRectOfNodes, useVueFlow } from "@vue-flow/core";
import {
  IconBoxMultiple,
  IconCopyPlus,
  IconDeselect,
  IconLayoutColumns,
  IconLayoutGrid,
  IconLayoutRows,
  IconTrash,
} from "@tabler/icons-vue";

const emit = defineEmits<{
  duplicate: [];
  group: [];
  ungroup: [];
  delete: [];
  arrange: [mode: "horizontal" | "vertical" | "grid"];
}>();
const flow = useVueFlow();
const selected = computed(() => flow.getSelectedNodes.value);
const visible = computed(() => selected.value.length > 0);
const canArrange = computed(() => selected.value.length > 1);
const hasGroup = computed(() => selected.value.some((node) => node.type === "canvasGroup"));
const canGroup = computed(() => selected.value.filter((node) => node.type !== "canvasGroup").length > 1);

const toolbarStyle = computed(() => {
  const nodes = selected.value;
  if (!nodes.length) return { display: "none" };
  const rect = getRectOfNodes(nodes);
  const point = flow.flowToScreenCoordinate({ x: rect.x + rect.width / 2, y: rect.y });
  return {
    left: `${point.x}px`,
    top: `${point.y - 14}px`,
    transform: "translate(-50%, -100%)",
  };
});
</script>

<style scoped>
.selectionToolbar {
  position: fixed;
  z-index: 2200;
  border-radius: var(--el-border-radius-base);
  background: var(--el-bg-color-overlay);
  box-shadow: var(--el-box-shadow-light);
}

.toolbarActions {
  display: flex;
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
