<template>
  <nodeSkeleton
      :id="id"
      :data="data"
      :selected="selected"
      node-type="text"
      :detail="`${data.attachmentId ? '创作附件 · ' : ''}${text.length} 字`">
    <div class="textSummary">{{ text || '点击节点，输入创意或提示词…' }}</div>
    <template #bottom>
      <label class="textComposerLabel">文本内容<textarea
          v-model="text"
          class="nodeTextArea nodrag nowheel"
          placeholder="输入文本内容，例如画面描述、旁白或提示词…"
          aria-label="文本内容"
          @pointerdown.stop @dblclick.stop @wheel.stop/></label>
      <div class="textActions nodrag nopan" @pointerdown.stop>
        <el-button text size="small" :disabled="!text.trim()" title="创建图片生成节点，自动引用这份文本"
                   @click.stop="actions?.branchInputs([id], 'imageGeneration')">生成图片
        </el-button>
        <el-button text size="small" :disabled="!text.trim()" title="创建视频生成节点，自动引用这份文本"
                   @click.stop="actions?.branchInputs([id], 'videoGeneration')">生成视频
        </el-button>
      </div>
    </template>
  </nodeSkeleton>
</template>

<script setup lang="ts">
import {computed, inject} from "vue";
import {canvasNodeActionsKey} from '../canvasContext';
import type {H3NodeData} from "../nodeSpecs";
import nodeSkeleton from "../nodeSkeleton.vue";

const props = defineProps<{ id: string; data: H3NodeData; selected?: boolean }>();
const actions = inject(canvasNodeActionsKey);
const text = computed({
  get: () => props.data.text ?? "",
  set: (value: string) => {
    props.data.text = value;
  },
});
</script>

<style scoped>
.textActions {
  display: flex;
  justify-content: flex-end;
  gap: 4px;
}

.textSummary {
  min-height: 84px;
  overflow: hidden;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 4;
  color: var(--el-text-color-secondary);
  font-size: 12px;
  line-height: 1.55
}

.textComposerLabel {
  display: grid;
  gap: 7px;
  color: var(--el-text-color-secondary);
  font-size: 11px
}

.textActions .el-button {
  margin: 0;
}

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
