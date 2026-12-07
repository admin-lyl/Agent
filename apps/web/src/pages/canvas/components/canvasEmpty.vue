<template>
  <div class="canvasEmpty">
    <div class="emptyHint">
      <IconClick :size="22" aria-hidden="true" />
      <span>双击画布，自由生成节点</span>
    </div>
    <div class="emptyActions">
      <button
        v-for="item in actions"
        :key="item.type"
        class="emptyAction"
        type="button"
        @pointerdown.stop
        @dblclick.stop
        @click.stop="emit('create', item.type)">
        <span class="actionIcon"><component :is="item.icon" :size="22" aria-hidden="true" /></span>
        <span>{{ item.label }}</span>
      </button>
    </div>
    <p class="emptyTip">拖动画布可平移，滚轮可缩放；从节点右侧端口拖出可继续创作。</p>
  </div>
</template>

<script setup lang="ts">
import { IconClick, IconMovie, IconPhoto, IconTextSize, IconWand } from "@tabler/icons-vue";
import type { NodeType } from "../nodeSpecs";

defineProps<{ visible?: boolean }>();
const emit = defineEmits<{ create: [type: NodeType] }>();
const actions = [
  { type: "text" as NodeType, label: "文本", icon: IconTextSize },
  { type: "imageGeneration" as NodeType, label: "图片生成", icon: IconWand },
  { type: "videoGeneration" as NodeType, label: "视频生成", icon: IconMovie },
  { type: "image" as NodeType, label: "图片素材", icon: IconPhoto },
];
</script>

<style scoped>
.canvasEmpty {
  position: absolute;
  inset: 0;
  z-index: 4;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 28px;
  padding: 24px;
  pointer-events: none;
  user-select: none;
}

.emptyHint {
  display: flex;
  align-items: center;
  gap: 10px;
  color: var(--el-text-color-secondary);
  font-size: 14px;
  font-weight: 500;
}

.emptyActions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 8px;
  max-width: 100%;
}

.emptyAction {
  display: flex;
  align-items: center;
  gap: 14px;
  width: 190px;
  max-width: 100%;
  min-height: 56px;
  padding: 6px 8px;
  border: 1px solid var(--el-border-color-light);
  border-radius: 14px;
  background: var(--el-fill-color-light);
  color: var(--el-text-color-primary);
  font-size: 14px;
  font-weight: 600;
  text-align: left;
  cursor: pointer;
  pointer-events: auto;
  transition: background-color 0.15s, border-color 0.15s;
}

.emptyAction:hover {
  border-color: var(--el-border-color-darker);
  background: var(--el-fill-color);
}

.emptyAction .actionIcon {
  display: flex;
  flex: 0 0 40px;
  align-items: center;
  justify-content: center;
  height: 40px;
  border-radius: 12px;
  background: var(--el-fill-color-darker);
  color: var(--el-color-primary);
}

.emptyTip {
  margin: 0;
  color: var(--el-text-color-placeholder);
  font-size: 12px;
}
</style>
