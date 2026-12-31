<template>
  <section class="videoFraming nodrag nopan" aria-label="画面适配预览" @pointerdown.stop>
    <label>画面适配<select :value="modelValue.fitMode || 'cover'" :disabled="disabled"
                           @change="change('fitMode', ($event.target as HTMLSelectElement).value)">
      <option value="cover">裁切填满（推荐）</option>
      <option value="contain">完整保留并留边</option>
    </select></label>
    <small>目标 {{ ratio }}
      <template v-if="size"> · {{ videoUrl ? '原片' : '首帧' }}实测 {{ size.width }}×{{ size.height }}</template>
      <template v-else-if="imageUrl || videoUrl"> · {{ imageFailed ? '预览读取失败' : '正在读取预览尺寸…' }}</template>
    </small>
    <div v-if="imageUrl || videoUrl" class="framePreview" :style="{ aspectRatio: String(ratioNumber(ratio) || 16/9) }">
      <img v-if="imageUrl" :src="imageUrl" alt="处理后的首帧构图预览"
           :style="{ objectFit: modelValue.fitMode || 'cover', objectPosition: `${cropPosition(modelValue.cropX)*100}% ${cropPosition(modelValue.cropY)*100}%` }"
           @load="imageLoaded" @error="imageFailed=true"/>
      <video v-else :src="videoUrl" muted playsinline preload="metadata" aria-label="原片构图预览"
             :style="{ objectFit: modelValue.fitMode || 'cover', objectPosition: `${cropPosition(modelValue.cropX)*100}% ${cropPosition(modelValue.cropY)*100}%` }"
             @loadedmetadata="videoLoaded" @error="imageFailed=true"/>
      <div class="safeArea"><span>字幕与主体安全区参考</span></div>
    </div>
    <template v-if="(imageUrl || videoUrl) && modelValue.fitMode !== 'contain'">
      <label>左右构图<input type="range" min="0" max="1" step="0.01" :value="cropPosition(modelValue.cropX)"
                            :disabled="disabled"
                            @change="change('cropX', Number(($event.target as HTMLInputElement).value))"/></label>
      <label>上下构图<input type="range" min="0" max="1" step="0.01" :value="cropPosition(modelValue.cropY)"
                            :disabled="disabled"
                            @change="change('cropY', Number(($event.target as HTMLInputElement).value))"/></label>
    </template>
    <small v-if="modelValue.fitMode === 'contain'">保留全部画面；比例不一致时会出现黑边。</small>
    <small v-else>默认居中裁切，可调整位置。请确认人物、商品与文字没有被裁掉；预览不代表自动识别主体。</small>
    <small v-if="mismatch" class="warning">{{
        videoUrl ? '原片' : '首帧'
      }}与目标比例不一致，提交前会按上方预览处理。也可返回分镜图重新构图。</small>
  </section>
</template>
<script setup lang="ts">
import {computed, ref, watch} from 'vue';
import {cropPosition, ratioMismatch, ratioNumber, type VideoFraming} from '@h3-video/shared/videoPresentation';

const props = defineProps<{
  modelValue: VideoFraming;
  ratio: string;
  imageUrl?: string;
  videoUrl?: string;
  disabled?: boolean
}>();
const emit = defineEmits<{ 'update:modelValue': [value: VideoFraming] }>();
const size = ref<{ width: number; height: number }>(), imageFailed = ref(false);
watch(() => [props.imageUrl, props.videoUrl], () => {
  size.value = undefined;
  imageFailed.value = false;
});
const mismatch = computed(() => size.value && ratioMismatch(size.value.width, size.value.height, props.ratio));

function imageLoaded(event: Event) {
  const image = event.target as HTMLImageElement;
  size.value = {width: image.naturalWidth, height: image.naturalHeight};
  imageFailed.value = false;
}

function videoLoaded(event: Event) {
  const video = event.target as HTMLVideoElement;
  size.value = {width: video.videoWidth, height: video.videoHeight};
  imageFailed.value = false;
  if (video.duration > 0.1) video.currentTime = 0.1;
}

function change(key: string, value: string | number) {
  emit('update:modelValue', {...props.modelValue, [key]: value});
}
</script>
<style scoped>
.videoFraming {
  display: grid;
  gap: 8px;
  padding: 10px;
  border: 1px solid var(--el-border-color, var(--h3-border));
  border-radius: 7px;
  font-size: 11px
}

.videoFraming label {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px
}

.videoFraming select {
  max-width: 190px;
  background: var(--el-fill-color-light, var(--h3-surface-input));
  color: inherit;
  border: 1px solid var(--el-border-color, var(--h3-border));
  border-radius: 5px;
  padding: 5px;
  font: inherit
}

.videoFraming input {
  min-width: 0;
  max-width: 180px
}

.videoFraming small {
  font-size: 10px;
  line-height: 1.6;
  color: var(--el-text-color-secondary, var(--h3-text-secondary))
}

.framePreview {
  position: relative;
  max-width: 100%;
  max-height: 240px;
  justify-self: center;
  height: 210px;
  background: #000;
  overflow: hidden;
  border-radius: 4px
}

.framePreview img, .framePreview video {
  display: block;
  width: 100%;
  height: 100%
}

.safeArea {
  position: absolute;
  inset: 10% 8%;
  border: 1px dashed #ffffff80;
  pointer-events: none
}

.safeArea span {
  position: absolute;
  bottom: 3px;
  left: 3px;
  font-size: 9px;
  color: #fff;
  background: #0009;
  padding: 2px
}

.videoFraming .warning {
  color: var(--el-color-warning-dark-2, var(--h3-warning))
}
</style>
