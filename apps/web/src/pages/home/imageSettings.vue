<template>
  <el-popover v-model:visible="panelOpen" placement="bottom-end" :width="336" trigger="click"
              popper-class="imageSettingsPopover" :disabled="disabled">
    <template #reference>
      <button class="imageSummary nodrag" type="button" :disabled="disabled" aria-label="图片参数" @pointerdown.stop>
        <IconPhoto :size="14"/>
        {{
          capability.sizeFromReference ? '比例与尺寸跟随参考图' : `${params.ratio} · ${resolution?.id === 'standard' ? size?.replace('x', '×') || resolution.label : resolution?.label || '选择尺寸'}`
        }} · {{ params.count }}张
        <small v-if="params.background === 'transparent'">透明</small>
        <IconChevronDown :size="12"/>
      </button>
    </template>
    <div class="imageSettings" @pointerdown.stop @wheel.stop>
      <label class="modelField">生图模型
        <select :value="modelId" aria-label="生图模型"
                @change="changeModel(($event.target as HTMLSelectElement).value)">
          <option value="" disabled>选择图片模型</option>
          <option v-for="model in models" :key="model.id" :value="model.id">{{ model.providerName }} ·
            {{ model.displayName }}
          </option>
        </select>
      </label>
      <button v-if="!models.length" class="setupLink" type="button" @click="openModelSetup('image')">配置图片模型
      </button>
      <template v-if="capability.resolutions.length">
        <div class="parameterHeading"><strong>分辨率</strong><span
            v-if="capability.resolutions.length === 1">{{ resolution?.label }}</span></div>
        <div class="choices resolutionChoices" role="group" aria-label="分辨率">
          <button v-for="item in capability.resolutions" :key="item.id" :data-resolution="item.id" type="button"
                  :class="{ chosen: params.resolution === item.id }" :aria-pressed="params.resolution === item.id"
                  :disabled="!!modelId && (item.supported === false || !Object.hasOwn(item.sizes, params.ratio))"
                  :title="item.detail || (item.supported === false ? '所选模型暂不支持' : '')"
                  @click="update({ resolution: item.id })">{{ item.label }}
          </button>
        </div>
        <strong>比例</strong>
        <div v-if="ratios.length > 1" class="ratios" role="group" aria-label="图片比例">
          <button v-for="ratio in ratios" :key="ratio" type="button" :class="{ chosen: params.ratio === ratio }"
                  :aria-pressed="params.ratio === ratio" @click="update({ ratio })"><i
              :style="ratioStyle(ratio)"/>{{ ratio }}
          </button>
        </div>
        <span v-else class="fixedValue">{{ capability.sizeFromReference ? '跟随参考图' : ratios[0] }}</span>
        <small class="dimensions">{{
            !modelId ? '目标档位将在接入模型后确认' : capability.sizeFromReference ? '输出尺寸由参考图和模型决定' : `实际尺寸 ${size?.replace('x', ' × ') || '请选择有效的比例与分辨率'}`
          }}</small>
        <template v-if="capability.backgrounds.length > 1">
          <strong>背景</strong>
          <div class="choices" role="group" aria-label="图片背景">
            <button v-for="background in capability.backgrounds" :key="background" type="button"
                    :class="{ chosen: params.background === background }"
                    :aria-pressed="params.background === background" @click="update({ background })">
              {{ background === 'transparent' ? '透明背景' : '自动' }}
            </button>
          </div>
        </template>
        <div class="parameterHeading"><strong>生成数量</strong><span
            v-if="capability.counts.length === 1">每次生成 {{ capability.counts[0] }} 张</span></div>
        <div v-if="capability.counts.length > 1" class="choices" role="group" aria-label="生成数量">
          <button v-for="count in capability.counts" :key="count" type="button"
                  :class="{ chosen: params.count === count }" :aria-pressed="params.count === count"
                  @click="update({ count })">{{ count }}张
          </button>
        </div>
        <p v-if="modelId && error" class="parameterError" role="alert">{{ error }}</p>
      </template>
    </div>
  </el-popover>
</template>

<script setup lang="ts">
import {computed, ref, onMounted, onBeforeUnmount, watch} from 'vue';
import {ElMessage} from 'element-plus';
import {IconChevronDown, IconPhoto} from '@tabler/icons-vue';
import {
  imageCapability,
  normalizeImageParams,
  imageParamsError,
  imageSize,
  type ImageParams
} from '@h3-video/shared/imageGeneration';
import type {ModelRecord} from '../../api/workspace';
import {openModelSetup} from '../../lib/modelSetup';

const props = defineProps<{
  models: ModelRecord[];
  modelId: string;
  params: ImageParams;
  savedParams?: Record<string, ImageParams>;
  disabled?: boolean
}>();
const emit = defineEmits<{ 'update:modelId': [value: string]; 'update:params': [value: ImageParams] }>();
const panelOpen = ref(false);

function closeOnEscape(event: KeyboardEvent) {
  if (event.key === 'Escape') panelOpen.value = false;
}

onMounted(() => window.addEventListener('keydown', closeOnEscape));
onBeforeUnmount(() => window.removeEventListener('keydown', closeOnEscape));
watch(() => props.disabled, value => {
  if (value) panelOpen.value = false;
});
const selectedModel = computed(() => props.models.find(m => m.id === props.modelId));
const capability = computed(() => imageCapability(selectedModel.value));
const resolution = computed(() => capability.value.resolutions.find(r => r.id === props.params.resolution));
const ratios = computed(() => Object.keys(resolution.value?.sizes || capability.value.resolutions[0]?.sizes || {}));
const size = computed(() => imageSize(capability.value, props.params));
const error = computed(() => imageParamsError(capability.value, props.params));
watch([capability, () => props.params, () => props.disabled], () => {
  if (!props.disabled && selectedModel.value && capability.value.resolutions.length && error.value) {
    emit('update:params', normalizeImageParams(capability.value, props.params));
  }
}, {deep: true, immediate: true});

function update(value: Partial<ImageParams>) {
  emit('update:params', props.modelId ? normalizeImageParams(capability.value, {...props.params, ...value}) : {...props.params, ...value});
}

function changeModel(id: string) {
  const next = imageCapability(props.models.find(m => m.id === id));
  const previous = props.savedParams?.[id] || props.params;
  emit('update:modelId', id);
  emit('update:params', normalizeImageParams(next, previous));
  if (imageParamsError(next, previous)) ElMessage.info('已调整新模型不支持的图片参数，请确认尺寸和数量');
}

function ratioStyle(ratio: string) {
  const [w, h] = ratio.split(':').map(Number);
  return {width: `${Math.round(18 * Math.min(1, w / h))}px`, height: `${Math.round(18 * Math.min(1, h / w))}px`};
}
</script>

<style scoped>
.parameterHeading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-top: 5px
}

.imageSettings .parameterHeading strong {
  margin-top: 0
}

.parameterHeading span, .fixedValue {
  font-size: 12px;
  color: var(--h3-text-secondary)
}

.parameterHeading span {
  text-align: right
}

.resolutionChoices {
  flex-wrap: wrap
}

.resolutionChoices button {
  flex: 0 0 calc(33.333% - 6px)
}

.imageSummary {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 32px;
  padding: 6px 10px;
  border: 1px solid var(--h3-border-strong);
  border-radius: 9px;
  background: var(--h3-surface-hover);
  color: var(--h3-text);
  font: inherit;
  font-size: 12px;
  white-space: nowrap;
  cursor: pointer
}

.imageSummary:disabled {
  opacity: .55;
  cursor: wait
}

.imageSettings {
  display: flex;
  flex-direction: column;
  gap: 10px;
  color: var(--h3-text)
}

.imageSettings strong, .modelField {
  font-size: 12px;
  font-weight: 600
}

.imageSettings strong {
  margin-top: 5px
}

.modelField {
  display: flex;
  flex-direction: column;
  gap: 8px
}

.modelField select {
  width: 100%;
  min-height: 34px;
  padding: 5px;
  border: 1px solid var(--h3-border-strong);
  border-radius: 7px;
  background: var(--h3-surface-input);
  color: var(--h3-text)
}

.choices {
  display: flex;
  gap: 8px
}

.choices button, .ratios button {
  flex: 1;
  min-height: 33px;
  background: transparent;
  color: var(--h3-text-secondary);
  border: 1px solid var(--h3-border);
  border-radius: 9px;
  cursor: pointer;
  font: inherit;
  font-size: 12px
}

.choices button.chosen, .ratios button.chosen {
  border-color: var(--h3-accent-border);
  background: var(--h3-accent-soft);
  color: var(--h3-text)
}

.choices button:disabled {
  opacity: .35;
  cursor: not-allowed
}

.ratios {
  display: grid;
  grid-template-columns:repeat(5, 1fr);
  gap: 8px
}

.ratios button {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-height: 60px
}

.ratios i {
  display: block;
  border: 1px solid currentColor;
  border-radius: 3px
}

.dimensions {
  font-size: 11px;
  color: var(--h3-text-muted)
}

.parameterError {
  color: var(--h3-warning);
  font-size: 12px;
  margin: 0
}

.setupLink {
  background: none;
  border: 0;
  color: var(--h3-text-secondary);
  cursor: pointer;
  text-align: left
}

button:focus-visible, select:focus-visible {
  outline: 2px solid var(--h3-focus);
  outline-offset: 2px
}
</style>
<style>
.el-popper.imageSettingsPopover {
  background: var(--h3-surface-raised);
  border: 1px solid var(--h3-border);
  border-radius: 16px;
  padding: 16px;
  max-width: calc(100vw - 24px);
  box-sizing: border-box
}

.imageSettingsPopover .el-popper__arrow:before {
  background: var(--h3-surface-raised);
  border-color: var(--h3-border)
}
</style>
