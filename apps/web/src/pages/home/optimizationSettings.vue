<template>
  <section class="optimizationSettings" aria-label="优化设置" @click.stop>
    <div class="settingsHeading">
      <strong>优化设置</strong>
      <div class="settingsHeadingActions">
        <button type="button" :disabled="disabled" @click="options = defaultOptimizationOptions()">恢复默认</button>
        <button class="settingsClose" type="button" aria-label="关闭优化设置" title="关闭" @click="emit('close')">
          <IconX :size="16" aria-hidden="true"/>
        </button>
      </div>
    </div>
    <div class="settingsFields">
      <label>创作用途
        <select v-model="options.purpose" aria-label="优化用途" :disabled="disabled">
          <option value="auto">自动识别</option>
          <option v-for="(label, value) in purposeLabels" :key="value" :value="value">{{ label }}</option>
        </select>
      </label>
      <label>视觉风格
        <select v-model="options.style" aria-label="优化风格" :disabled="disabled">
          <option value="auto">自动识别</option>
          <option v-for="(label, value) in styleLabels" :key="value" :value="value">{{ label }}</option>
        </select>
      </label>
      <label>优化程度
        <select v-model="options.intensity" aria-label="优化程度" :disabled="disabled">
          <option v-for="(label, value) in intensityLabels" :key="value" :value="value">{{ label }}</option>
        </select>
      </label>
    </div>
    <fieldset :disabled="disabled">
      <legend>内容主体 <span>可组合，最多三项</span></legend>
      <div class="subjectChoices">
        <button type="button" :aria-pressed="!options.subjects.length" @click="options.subjects = []">自动识别</button>
        <button v-for="(label, value) in subjectLabels" :key="value" type="button"
                :aria-pressed="options.subjects.includes(value)"
                :disabled="options.subjects.length >= 3 && !options.subjects.includes(value) && value !== 'other'"
                @click="toggleSubject(value)">{{ label }}
        </button>
      </div>
    </fieldset>
    <p>{{ intensityDescriptions[options.intensity] }} 原文未指定风格时保持开放。</p>
  </section>
</template>

<script setup lang="ts">
import {IconX} from '@tabler/icons-vue';
import {
  defaultOptimizationOptions,
  purposeLabels,
  subjectLabels,
  styleLabels,
  intensityLabels,
  intensityDescriptions,
  type OptimizationOptions,
  type OptimizationSubject
} from '@h3-video/shared/promptOptimization';

defineProps<{ disabled?: boolean }>();
const emit = defineEmits<{ close: [] }>();
const options = defineModel<OptimizationOptions>({required: true});

function toggleSubject(value: OptimizationSubject) {
  const current = options.value.subjects;
  options.value.subjects = current.includes(value) ? current.filter(item => item !== value)
      : value === 'other' ? ['other'] : [...current.filter(item => item !== 'other'), value].slice(0, 3);
}
</script>

<style scoped>
.optimizationSettings {
  margin: 8px 0 14px;
  padding: 14px;
  border: 1px solid var(--h3-border);
  border-radius: 12px;
  background: var(--h3-surface-raised);
  color: var(--h3-text);
  font-size: 12px;
}

.settingsHeading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 12px;
}

.settingsHeadingActions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.settingsHeading button {
  border: 0;
  background: transparent;
  color: var(--h3-text-secondary);
  cursor: pointer;
  font: inherit;
}

.settingsHeading button:hover {
  color: var(--h3-text);
}

.settingsHeading .settingsClose {
  display: grid;
  width: 28px;
  height: 28px;
  place-items: center;
  padding: 0;
  border-radius: 7px;
}

.settingsHeading .settingsClose:hover {
  background: var(--h3-surface-hover);
}

.settingsFields {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
}

label {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

select {
  width: 100%;
  min-height: 34px;
  border: 1px solid var(--h3-border);
  border-radius: 7px;
  padding: 5px 8px;
  background: var(--h3-surface-input);
  color: var(--h3-text);
  font: inherit;
}

fieldset {
  margin: 12px 0 0;
  padding: 0;
  border: 0;
  min-width: 0;
}

legend {
  margin-bottom: 8px;
  padding: 0;
}

legend span {
  color: var(--h3-text-muted);
  margin-left: 8px;
}

.subjectChoices {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.subjectChoices button {
  min-height: 30px;
  padding: 4px 9px;
  border: 1px solid var(--h3-border);
  border-radius: 7px;
  background: transparent;
  color: var(--h3-text-secondary);
  font: inherit;
  cursor: pointer;
}

.subjectChoices button:hover {
  border-color: var(--h3-border-strong);
  color: var(--h3-text);
}

.subjectChoices button[aria-pressed="true"] {
  border-color: var(--h3-accent-border);
  background: var(--h3-accent-soft);
  color: var(--h3-text);
}

p {
  margin: 10px 0 0;
  line-height: 1.6;
  color: var(--h3-text-secondary);
}

button:disabled, select:disabled {
  opacity: .5;
  cursor: default;
}

button:focus-visible, select:focus-visible {
  outline: 2px solid var(--h3-focus);
  outline-offset: 2px;
}

@media (max-width: 560px) {
  .settingsFields {
    grid-template-columns: 1fr;
  }
}
</style>
