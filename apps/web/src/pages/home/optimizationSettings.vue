<template>
  <section class="optimizationSettings" aria-label="优化设置" @click.stop>
    <div class="settingsHeading"><strong>优化设置</strong><button type="button" :disabled="disabled" @click="options = defaultOptimizationOptions()">恢复默认</button></div>
    <div class="settingsFields">
      <label>创作用途
        <select v-model="options.purpose" aria-label="优化用途" :disabled="disabled">
          <option value="auto">自动识别</option><option v-for="(label, value) in purposeLabels" :key="value" :value="value">{{ label }}</option>
        </select>
      </label>
      <label>视觉风格
        <select v-model="options.style" aria-label="优化风格" :disabled="disabled">
          <option value="auto">自动识别</option><option v-for="(label, value) in styleLabels" :key="value" :value="value">{{ label }}</option>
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
        <button v-for="(label, value) in subjectLabels" :key="value" type="button" :aria-pressed="options.subjects.includes(value)" :disabled="options.subjects.length >= 3 && !options.subjects.includes(value) && value !== 'other'" @click="toggleSubject(value)">{{ label }}</button>
      </div>
    </fieldset>
    <p>{{ intensityDescriptions[options.intensity] }} 原文未指定风格时保持开放。</p>
  </section>
</template>

<script setup lang="ts">
import { defaultOptimizationOptions, purposeLabels, subjectLabels, styleLabels, intensityLabels, intensityDescriptions, type OptimizationOptions, type OptimizationSubject } from '../../../../../shared/promptOptimization';
defineProps<{ disabled?: boolean }>();
const options = defineModel<OptimizationOptions>({ required: true });
function toggleSubject(value: OptimizationSubject) {
  const current = options.value.subjects;
  options.value.subjects = current.includes(value) ? current.filter(item => item !== value)
    : value === 'other' ? ['other'] : [...current.filter(item => item !== 'other'), value].slice(0, 3);
}
</script>

<style scoped>
.optimizationSettings { margin: 8px 0 14px; padding: 14px; border: 1px solid #43483d; border-radius: 12px; background: #242720; color: #d9dfd1; font-size: 12px; }
.settingsHeading { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 12px; }
.settingsHeading button { border: 0; background: transparent; color: #c7dab0; cursor: pointer; font: inherit; }
.settingsFields { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }
label { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
select { width: 100%; min-height: 34px; border: 1px solid #484e41; border-radius: 7px; padding: 5px 8px; background: #292d25; color: #e1e8d9; font: inherit; }
fieldset { margin: 12px 0 0; padding: 0; border: 0; min-width: 0; }
legend { margin-bottom: 8px; padding: 0; } legend span { color: #9ea793; margin-left: 8px; }
.subjectChoices { display: flex; flex-wrap: wrap; gap: 6px; }
.subjectChoices button { min-height: 30px; padding: 4px 9px; border: 1px solid #454b3d; border-radius: 7px; background: transparent; color: #bfc9b5; font: inherit; cursor: pointer; }
.subjectChoices button[aria-pressed="true"] { border-color: #829a68; background: #36412d; color: #e0f0cd; }
p { margin: 10px 0 0; line-height: 1.6; color: #aab49f; }
button:disabled, select:disabled { opacity: .5; cursor: default; }
button:focus-visible, select:focus-visible { outline: 2px solid #b8ff4599; outline-offset: 2px; }
@media (max-width: 560px) { .settingsFields { grid-template-columns: 1fr; } }
</style>
