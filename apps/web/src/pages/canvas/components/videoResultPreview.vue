<template>
  <div class="videoResultPreview">
    <template v-if="posterUrl && !playing">
      <img :src="posterUrl" :alt="label + '封面'" @error="invalidatePoster"/>
      <button type="button" class="posterPlay" :aria-label="'播放' + label" @click="playing = true">▶</button>
    </template>
    <video v-else ref="videoElement" :src="sourceUrl" controls muted playsinline preload="metadata" :aria-label="label"/>
    <span v-if="posterError" class="posterNote" role="status">封面暂不可用，可直接播放视频</span>
  </div>
</template>

<script setup lang="ts">
import {computed, onBeforeUnmount, onMounted, ref, watch} from 'vue';
import type {VideoFrames} from '@h3-video/shared/videoFrames';

const posterCache = new Map<string, string>();
const props = withDefaults(defineProps<{
  projectId?: string;
  sourceUrl: string;
  poster?: string;
  label?: string;
  active?: boolean
}>(), {active: false});
const posterUrl = ref('');
const posterError = ref(false);
const playing = ref(false);
const videoElement = ref<HTMLVideoElement>();
function pauseIfHidden() {
  if (document.hidden) videoElement.value?.pause();
}
onMounted(() => document.addEventListener('visibilitychange', pauseIfHidden));
const label = computed(() => props.label || '视频');
let controller: AbortController | undefined;
let requestToken = 0;

async function readResponse(response: Response): Promise<VideoFrames> {
  const body = await response.json() as { data?: VideoFrames; message?: string };
  if (!response.ok || !body.data) throw new Error(body.message || '读取视频封面失败');
  return body.data;
}

async function waitForUpdate(signal: AbortSignal) {
  await new Promise<void>((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    const onAbort = () => {
      clearTimeout(timeout);
      reject(signal.reason);
    };
    const timeout = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, 1200);
    signal.addEventListener('abort', onAbort, {once: true});
  });
}

async function loadPoster() {
  if (!props.active || !props.projectId || !props.sourceUrl || props.poster) return;
  const key = `${props.projectId}\n${props.sourceUrl}`;
  const cached = posterCache.get(key);
  controller?.abort();
  if (cached) {
    posterUrl.value = cached;
    posterError.value = false;
    return;
  }
  if (posterError.value) return;
  const request = new AbortController();
  controller = request;
  const token = ++requestToken;
  const base = `/api/projects/${encodeURIComponent(props.projectId)}/video-frames`;
  try {
    let job = await readResponse(await fetch(base, {
      method: 'POST', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({sourceUrl: props.sourceUrl}), signal: request.signal,
    }));
    const deadline = Date.now() + 120_000;
    while (!request.signal.aborted && token === requestToken) {
      if (job.status === 'ready' && job.posterUrl) {
        if (posterCache.size >= 80) posterCache.delete(posterCache.keys().next().value!);
        posterCache.set(key, job.posterUrl);
        posterUrl.value = job.posterUrl;
        posterError.value = false;
        return;
      }
      if (job.status === 'failed' || Date.now() >= deadline) throw new Error(job.error || '视频封面生成超时');
      await waitForUpdate(request.signal);
      job = await readResponse(await fetch(`${base}/${encodeURIComponent(job.id)}`, {signal: request.signal}));
    }
  } catch (error) {
    if (!request.signal.aborted && token === requestToken) posterError.value = true;
  }
}

function invalidatePoster() {
  const key = `${props.projectId}\n${props.sourceUrl}`;
  posterCache.delete(key);
  posterUrl.value = '';
  posterError.value = true;
}

watch([() => props.projectId, () => props.sourceUrl, () => props.poster], () => {
  controller?.abort();
  controller = undefined;
  requestToken += 1;
  posterUrl.value = props.poster || '';
  posterError.value = false;
  playing.value = false;
  if (props.active) void loadPoster();
}, {immediate: true});
watch(() => props.active, active => {
  if (active) void loadPoster();
  else {
    videoElement.value?.pause();
    controller?.abort();
    controller = undefined;
    requestToken += 1;
  }
});
onBeforeUnmount(() => {
  document.removeEventListener('visibilitychange', pauseIfHidden);
  controller?.abort();
  requestToken += 1;
});
</script>

<style scoped>
.videoResultPreview {
  position: relative;
  display: block;
  width: auto;
  height: auto;
  overflow: hidden;
  background: transparent
}

.videoResultPreview > img, .videoResultPreview > video {
  display: block;
  width: 100%;
  height: auto;
  max-width: 100%;
  object-fit: contain;
  background: transparent
}

.posterPlay {
  position: absolute;
  inset: 50% auto auto 50%;
  transform: translate(-50%, -50%);
  display: grid;
  width: 46px;
  height: 46px;
  place-items: center;
  padding: 0 0 0 3px;
  border: 1px solid #ffffff99;
  border-radius: 50%;
  background: #05080ad9;
  color: #fff;
  font-size: 18px;
  cursor: pointer
}

.posterPlay:hover {
  background: #111820
}

.posterNote {
  position: absolute;
  right: 7px;
  bottom: 7px;
  padding: 3px 6px;
  border-radius: 5px;
  background: #080c11dd;
  color: #fff;
  font-size: 9px
}
</style>
