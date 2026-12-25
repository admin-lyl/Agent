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
        <el-button v-if="selectedImage" text @click="actions?.editImage(selectedImage.id)">编辑图片</el-button>
        <template v-if="canReuse">
          <el-button text :title="`将选中的 ${selected.length} 个素材自动带入图片生成`" @click="actions?.branchInputs(selected.map(node => node.id), 'imageGeneration')">{{ selectedImage ? '图生图' : '生成图片' }}</el-button>
          <el-button text :title="`将选中的 ${selected.length} 个素材自动带入视频生成，图片作为首尾帧`" @click="actions?.branchInputs(selected.map(node => node.id), 'videoGeneration')">{{ selectedImage ? '转视频' : '生成视频' }}</el-button>
          <span class="toolbarDivider" />
        </template>
        <template v-if="selectedMedia">
          <el-button v-if="selectedMedia.data.url" text @click="actions?.saveNodeToAssets(selectedMedia.id)">添加到素材库</el-button>
          <el-button text @click="actions?.pickAssetForNode(selectedMedia.id)">从素材库选择</el-button>
          <el-button text @click="actions?.replaceNodeMedia(selectedMedia.id)">{{ selectedMedia.data.url ? '替换' : '上传' }}{{ selectedMedia.type === 'video' ? '视频' : '图片' }}</el-button>
          <span class="toolbarDivider" aria-hidden="true" />
        </template>
        <template v-if="canArrange">
        <el-button text :icon="IconLayoutColumns" :disabled="!canArrange" @click="emit('arrange', 'horizontal')">水平排列</el-button>
        <el-button text :icon="IconLayoutRows" :disabled="!canArrange" @click="emit('arrange', 'vertical')">垂直排列</el-button>
        <el-button text :icon="IconLayoutGrid" :disabled="!canArrange" @click="emit('arrange', 'grid')">宫格排列</el-button>
        <span class="toolbarDivider" aria-hidden="true" />
        <el-button text :icon="IconCopyPlus" @click="emit('duplicate')">创建副本</el-button>
        <el-button text :icon="IconBoxMultiple" :disabled="!canGroup" @click="emit('group')">打组</el-button>
        </template>
        <el-button v-if="hasGroup" text :icon="IconDeselect" @click="emit('ungroup')">解组</el-button>
        <el-button v-if="!canArrange" text :icon="IconCopyPlus" @click="emit('duplicate')">创建副本</el-button>
        <el-button text :icon="IconTrash" @click="emit('delete')">删除</el-button>
      </div>
    </el-card>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, inject } from "vue";
import { canvasNodeActionsKey } from '../canvasContext';
import { reusableInputKind } from '../../../../../../shared/canvasInputs';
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

defineProps<{ assistantOpen: boolean }>();
const emit = defineEmits<{
  duplicate: [];
  group: [];
  ungroup: [];
  delete: [];
  arrange: [mode: "horizontal" | "vertical" | "grid"];
}>();
const flow = useVueFlow();
const selected = computed(() => flow.getSelectedNodes.value);
const visible = computed(() => selected.value.length > 1 || selectedMedia.value !== undefined || selected.value.length === 1 && ['unknown', 'canvasGroup'].includes(selected.value[0]?.type || ''));
const canArrange = computed(() => selected.value.length > 1);
const actions = inject(canvasNodeActionsKey);
const selectedMedia = computed(() => selected.value.length === 1 && ['image', 'video'].includes(selected.value[0]?.type || '') ? selected.value[0] : undefined);
const canReuse = computed(() => selected.value.length > 0 && selected.value.every(node => reusableInputKind(node)));
const selectedImage = computed(() => selected.value.length === 1 && ['image', 'imageGeneration'].includes(selected.value[0]?.type || '') && selected.value[0]?.data.url ? selected.value[0] : undefined);
const hasGroup = computed(() => selected.value.some((node) => node.type === "canvasGroup"));
const canGroup = computed(() => selected.value.filter((node) => node.type !== "canvasGroup").length > 1);

const toolbarStyle = computed(() => {
  const nodes = selected.value;
  if (!nodes.length) return { display: "none" };
  const rect = getRectOfNodes(nodes);
  const topPoint = flow.flowToScreenCoordinate({ x: rect.x + rect.width / 2, y: rect.y });
  const bottomPoint = flow.flowToScreenCoordinate({ x: rect.x + rect.width / 2, y: rect.y + rect.height });
  const halfWidth = Math.min((window.innerWidth - 24) / 2, canArrange.value ? 460 : canReuse.value ? 320 : selectedMedia.value ? 230 : 130);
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
  z-index: 2200;
  border-radius: var(--el-border-radius-base);
  background: var(--el-bg-color-overlay);
  box-shadow: var(--el-box-shadow-light);
}

@media (max-width: 1100px) {
  .selectionToolbar.assistantOpen { display: none; }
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
