<template>
  <el-popover placement="bottom-end" :width="300" trigger="click" popper-class="videoResolutionPopover"
              :disabled="disabled">
    <template #reference>
      <button class="resolutionSummary" type="button" :disabled="disabled" aria-label="视频目标分辨率">视频 · {{
          label
        }} ▾
      </button>
    </template>
    <div class="resolutionSettings">
      <strong>视频目标分辨率</strong>
      <small>视频模型将在分镜后确定；接入模型时确认支持的档位。</small>
      <div role="group" aria-label="视频目标分辨率">
        <button v-for="item in choices" :key="item.id" type="button" :class="{ selected: modelValue === item.id }"
                :aria-pressed="modelValue === item.id" @click="emit('update:modelValue', item.id)">{{ item.label }}
        </button>
      </div>
    </div>
  </el-popover>
</template>
<script setup lang="ts">
import {computed} from 'vue';
import {resolutionTargets} from '@h3-video/shared/resolutionProfiles';

const props = defineProps<{ modelValue: string; disabled?: boolean }>();
const emit = defineEmits<{ 'update:modelValue': [value: string] }>();
const choices = resolutionTargets;
const label = computed(() => choices.find(item => item.id === props.modelValue)?.label || props.modelValue);
</script>
<style scoped>
.resolutionSummary {
  height: 32px;
  padding: 0 10px;
  border: 1px solid var(--h3-border-strong);
  border-radius: 999px;
  background: var(--h3-surface-hover);
  color: var(--h3-text-secondary);
  font: inherit;
  font-size: 11px;
  cursor: pointer
}

.resolutionSummary:disabled {
  opacity: .55
}

.resolutionSettings {
  display: grid;
  gap: 11px;
  color: var(--h3-text);
  font-size: 12px
}

.resolutionSettings small {
  color: var(--h3-text-muted);
  line-height: 1.5
}

.resolutionSettings > div {
  display: grid;
  grid-template-columns:repeat(3, 1fr);
  gap: 7px
}

.resolutionSettings button {
  padding: 8px 4px;
  border: 1px solid var(--h3-border);
  border-radius: 8px;
  background: transparent;
  color: var(--h3-text-secondary);
  cursor: pointer
}

.resolutionSettings button.selected {
  border-color: var(--h3-accent-border);
  background: var(--h3-accent-soft);
  color: var(--h3-text)
}
</style>
