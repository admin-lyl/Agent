<template>
  <div class="videoMedia">
    <video ref="player" :src="src" controls preload="metadata" @loadedmetadata="loaded" @error="onError"/>
    <component :is="compact ? 'details' : 'div'" class="mediaFacts" :class="{ compactFacts: compact }"
               aria-live="polite">
      <summary v-if="compact">{{ final ? '成片' : '原片' }} {{ mediaTime(actual?.duration) }}
        <template v-if="actual"> · {{ mediaDimensions(actual) }}</template>
        <span class="detailsLabel">详情</span></summary>
      <strong v-else>{{ final ? '成片' : '原片' }} {{ mediaTime(actual?.duration) }}
        <template v-if="!final && keepDuration"> / 成片保留 {{ mediaTime(keepDuration) }}</template>
      </strong>
      <span v-if="actual">实测 {{ mediaDimensions(actual) }}</span>
      <span v-else>{{ unavailable ? '媒体信息读取失败' : '正在读取实际尺寸和时长…' }} <button
          v-if="unavailable && !compact" type="button" @click="retry">重新读取</button></span>
      <span v-if="requestRatio">本版本请求 {{ requestRatio }}</span>
      <span v-if="generationDuration && !final">本版本生成档位 {{ generationDuration }} 秒<template v-if="keepDuration"> · 成片保留 {{
          keepDuration
        }} 秒</template></span>
      <span v-if="delivery">项目交付 {{ delivery.width }}×{{ delivery.height }} · {{ delivery.fps }} fps</span>
      <span v-if="firstFrameInfo">首帧实测 {{ mediaDimensions(firstFrameInfo.original) }}<template
          v-if="firstFrameInfo.prepared"> → 提交 {{ mediaDimensions(firstFrameInfo.prepared) }}</template></span>
    </component>
    <span v-if="compact && unavailable" class="formatWarning" role="status">媒体信息读取失败 <button type="button"
                                                                                                     @click="retry">重新读取</button></span>
    <span v-if="mismatch" class="formatWarning" role="status">{{
        final ? '成片' : '原片'
      }}比例与{{
        delivery ? '交付尺寸' : '请求'
      }}不一致 · {{
        final ? '请检查交付规格并重新输出' : fitMode === 'cover' ? '合成时裁切填满，请检查构图' : fitMode === 'contain' ? '合成时完整保留并留黑边' : '待选择合成适配方式'
      }}</span>
  </div>
</template>
<script setup lang="ts">
import {computed, ref, watch} from 'vue';
import {
  mediaDimensions,
  mediaTime,
  ratioMismatch,
  type FirstFrameInfo,
  type MediaMetadata,
  type VideoFit,
  type VideoOutput
} from '@h3-video/shared/videoPresentation';

const props = defineProps<{
  src: string;
  metadata?: MediaMetadata;
  requestRatio?: string;
  generationDuration?: number;
  keepDuration?: number;
  delivery?: VideoOutput;
  firstFrameInfo?: FirstFrameInfo;
  fitMode?: VideoFit;
  final?: boolean;
  compact?: boolean
}>();
const emit = defineEmits<{ metadata: [value: MediaMetadata] }>();
const player = ref<HTMLVideoElement>(), measured = ref<Extract<MediaMetadata, { status: 'ready' }>>(),
    failed = ref(false), retrying = ref(false);
watch(() => props.src, () => {
  measured.value = undefined;
  failed.value = false;
  retrying.value = false;
});
const actual = computed(() => measured.value || (props.metadata?.status === 'ready' ? props.metadata : undefined));
const unavailable = computed(() => failed.value || props.metadata?.status === 'failed' && !retrying.value);
const mismatch = computed(() => actual.value && ratioMismatch(actual.value.width, actual.value.height, props.delivery ? `${props.delivery.width}:${props.delivery.height}` : props.requestRatio));

function loaded() {
  const video = player.value;
  if (!video || !(video.videoWidth > 0 && video.videoHeight > 0 && Number.isFinite(video.duration) && video.duration > 0)) {
    failed.value = true;
    return;
  }
  failed.value = false;
  retrying.value = false;
  measured.value = {status: 'ready', width: video.videoWidth, height: video.videoHeight, duration: video.duration};
  emit('metadata', measured.value);
}

function onError() {
  failed.value = true;
  retrying.value = false;
}

function retry() {
  failed.value = false;
  retrying.value = true;
  player.value?.load();
}

defineExpose({pause: () => player.value?.pause()});
</script>
<style scoped>
.videoMedia {
  width: 100%;
  min-width: 0;
  display: grid;
  gap: 7px
}

.videoMedia video {
  display: block;
  width: 100%;
  max-height: 260px;
  object-fit: contain;
  background: #000;
  border-radius: 6px
}

.mediaFacts {
  display: grid;
  gap: 4px;
  font-size: 10px;
  line-height: 1.6;
  color: var(--el-text-color-secondary, var(--h3-text-secondary));
  overflow-wrap: anywhere
}

.mediaFacts strong {
  font-size: 11px;
  color: var(--el-text-color-primary, var(--h3-text))
}

.mediaFacts button {
  padding: 0 4px;
  border: 0;
  background: none;
  color: var(--el-color-primary, var(--h3-accent));
  cursor: pointer;
  font: inherit
}

.formatWarning {
  color: var(--el-color-warning-dark-2, var(--h3-warning))
}

.compactFacts {
  display: block
}

.compactFacts summary {
  cursor: pointer;
  line-height: 1.6
}

.compactFacts[open] > span {
  display: block;
  margin-top: 4px
}

.detailsLabel {
  float: right;
  color: var(--el-color-primary, var(--h3-accent));
  margin-left: 8px
}

.formatWarning {
  font-size: 10px;
  line-height: 1.6
}

.formatWarning button {
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  cursor: pointer;
  text-decoration: underline
}
</style>
