<template>
  <nodeSkeleton
    :id="id"
    :data="data"
    :selected="selected"
    node-type="text"
    :detail="`${text.length} 字`">
    <textarea
      v-model="text"
      class="nodeTextArea nodrag nowheel"
      placeholder="输入文本内容，例如画面描述、旁白或提示词…"
      aria-label="文本内容"
      @pointerdown.stop
      @dblclick.stop
      @wheel.stop />
  </nodeSkeleton>
</template>

<script setup lang="ts">
import { computed } from "vue";
import type { H3NodeData } from "../nodeSpecs";
import nodeSkeleton from "../nodeSkeleton.vue";

const props = defineProps<{ id: string; data: H3NodeData; selected?: boolean }>();
const text = computed({
  get: () => props.data.text ?? "",
  set: (value: string) => { props.data.text = value; },
});
</script>

<style scoped>
.nodeTextArea {
  box-sizing: border-box;
  width: 100%;
  min-height: 96px;
  max-height: 320px;
  padding: 6px;
  border: 1px solid transparent;
  border-radius: var(--el-border-radius-small);
  outline: none;
  background: transparent;
  color: var(--el-text-color-primary);
  font: inherit;
  font-size: 12px;
  line-height: 1.6;
  resize: vertical;
}

.nodeTextArea:hover,
.nodeTextArea:focus {
  border-color: var(--el-border-color);
  background: var(--el-fill-color-blank);
}

.nodeTextArea::placeholder {
  color: var(--el-text-color-placeholder);
}
</style>
