<template>
  <main ref="shell" class="playerPage">
    <video ref="video" class="film" :src="current.media?.url" :poster="current.media?.posterUrl" playsinline
           @loadedmetadata="loaded" @timeupdate="sync" @play="playing = true" @pause="playing = false"
           @ended="playing = false" @error="playbackError = '视频暂时无法播放，可返回制作画布检查成片文件'"
           @click="toggle"/>
    <div class="vignette"/>
    <button v-if="!playing && !playbackError" class="centerPlay" type="button" aria-label="播放成片" @click="toggle">
      <IconPlayerPlay :size="28" fill="currentColor"/>
    </button>
    <button class="back" type="button" aria-label="返回首页" @click="back">
      <IconArrowLeft :size="23"/>
    </button>
    <p v-if="playbackError" class="playbackError" role="alert">{{ playbackError }}</p>
    <div v-if="films.length > 1" class="filmStrip" aria-label="其他成片">
      <button v-for="item in films" :key="item.id" type="button" :class="{ active: item.id === current.id }"
              :title="item.name" @click="select(item)">
        <img v-if="item.media?.posterUrl" :src="item.media.posterUrl" alt=""/><span v-else>{{ item.name }}</span>
      </button>
    </div>
    <section class="filmInfo"><h1>{{ current.name }}</h1>
      <p>{{ current.media?.ratio || '原始比例' }} · {{ format(total || current.media?.duration || 0) }}</p></section>
    <div class="playerActions">
      <button class="process" type="button" @click="openCanvas">
        <IconGitBranch :size="18"/>
        查看制作过程
      </button>
      <a class="download" :href="downloadUrl" download title="下载成片">
        <IconDownload :size="18"/>
      </a>
    </div>
    <footer class="controls">
      <button type="button" :aria-label="playing ? '暂停' : '播放'" @click="toggle">
        <IconPlayerPause v-if="playing" :size="19"/>
        <IconPlayerPlay v-else :size="19"/>
      </button>
      <span>{{ format(position) }}</span>
      <input class="timeline" type="range" min="0" :max="total || 0" step="0.05" :value="position" aria-label="播放进度"
             @input="seek"/>
      <span>{{ format(total) }}</span>
      <IconVolume :size="18"/>
      <input class="volume" type="range" min="0" max="1" step="0.05" :value="volume" aria-label="音量"
             @input="setVolume"/>
      <button type="button" aria-label="全屏" @click="fullscreen">
        <IconMaximize :size="19"/>
      </button>
    </footer>
  </main>
</template>

<script setup lang="ts">
import {computed, onBeforeUnmount, onMounted, ref} from 'vue';
import {
  IconArrowLeft,
  IconDownload,
  IconGitBranch,
  IconMaximize,
  IconPlayerPause,
  IconPlayerPlay,
  IconVolume
} from '@tabler/icons-vue';
import {listProjects, type Project} from '../../api/workspace';

const props = defineProps<{ project: Project; initialTime?: number }>();
const emit = defineEmits<{
  back: [];
  'open-canvas': [project: Project, canvasId: string, time: number];
  change: [project: Project]
}>();
const shell = ref<HTMLElement>();
const video = ref<HTMLVideoElement>();
const projects = ref<Project[]>([]);
const current = ref<Project>(props.project);
const playing = ref(false);
const position = ref(0);
const total = ref(0);
const volume = ref(1);
const playbackError = ref('');
const films = computed(() => projects.value.filter(item => item.media?.isFinal));
const downloadUrl = computed(() => {
  const url = new URL(current.value.media?.url || '', window.location.origin);
  url.searchParams.set('download', 'true');
  return url.pathname + url.search;
});

function format(value: number) {
  const seconds = Math.max(0, Math.floor(value || 0));
  return String(Math.floor(seconds / 60)).padStart(2, '0') + ':' + String(seconds % 60).padStart(2, '0');
}

let restoreTime = props.initialTime || 0;

function select(item: Project) {
  if (item.id === current.value.id) return;
  emit('change', item);
}

function loaded() {
  if (!video.value) return;
  total.value = Number.isFinite(video.value.duration) ? video.value.duration : current.value.media?.duration || 0;
  video.value.volume = volume.value;
  video.value.currentTime = Math.min(restoreTime, total.value);
  restoreTime = 0;
  void video.value.play().catch(() => undefined);
}

function sync() {
  if (video.value) position.value = video.value.currentTime;
}

function toggle() {
  if (!video.value) return;
  if (video.value.paused) void video.value.play().then(() => playing.value = true).catch(() => undefined); else {
    video.value.pause();
    playing.value = false;
  }
}

function seek(event: Event) {
  if (!video.value) return;
  video.value.currentTime = Number((event.target as HTMLInputElement).value);
  sync();
}

function setVolume(event: Event) {
  volume.value = Number((event.target as HTMLInputElement).value);
  if (video.value) video.value.volume = volume.value;
}

function fullscreen() {
  if (!document.fullscreenElement) void shell.value?.requestFullscreen().catch(() => undefined); else void document.exitFullscreen();
}

function exitFullscreen() {
  if (document.fullscreenElement === shell.value) void document.exitFullscreen().catch(() => undefined);
}

function back() {
  video.value?.pause();
  exitFullscreen();
  emit('back');
}

function openCanvas() {
  const id = current.value.media?.canvasId || current.value.production?.canvasId;
  if (id) {
    video.value?.pause();
    exitFullscreen();
    emit('open-canvas', current.value, id, position.value);
  }
}

onMounted(async () => {
  try {
    projects.value = await listProjects();
  } catch {
    projects.value = [props.project];
  }
});
onBeforeUnmount(() => {
  video.value?.pause();
  exitFullscreen();
});
</script>

<style scoped>
.centerPlay {
  position: absolute;
  z-index: 2;
  top: 50%;
  left: 50%;
  display: grid;
  width: 66px;
  height: 66px;
  place-items: center;
  padding-left: 5px;
  transform: translate(-50%, -50%);
  border: 1px solid #ffffff55;
  border-radius: 50%;
  background: #1115;
  color: #fff;
  cursor: pointer
}

.centerPlay:hover {
  background: var(--h3-accent);
  color: var(--h3-accent-ink)
}

.playbackError {
  position: absolute;
  z-index: 2;
  top: 45%;
  right: 20px;
  left: 20px;
  padding: 18px;
  text-align: center;
  color: var(--h3-danger);
  font-size: 13px;
  background: color-mix(in srgb, var(--h3-surface) 86%, transparent)
}

.playerPage {
  position: relative;
  width: 100%;
  height: 100dvh;
  overflow: hidden;
  background: var(--h3-bg-canvas);
  color: var(--h3-text)
}

.film {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: contain;
  background: var(--h3-bg-canvas)
}

.vignette {
  position: absolute;
  inset: 0;
  pointer-events: none;
  background: linear-gradient(#0008 0, transparent 18%, transparent 69%, #000b 100%)
}

.back {
  position: absolute;
  z-index: 2;
  top: 20px;
  left: 20px;
  display: grid;
  width: 42px;
  height: 42px;
  place-items: center;
  border: 1px solid color-mix(in srgb, var(--h3-text) 12%, transparent);
  border-radius: 9px;
  background: color-mix(in srgb, var(--h3-surface) 85%, transparent);
  color: var(--h3-text);
  cursor: pointer
}

.back:hover {
  background: var(--h3-surface-hover)
}

.filmStrip {
  position: absolute;
  z-index: 2;
  top: 14px;
  right: 22px;
  display: flex;
  max-width: 60vw;
  gap: 9px;
  overflow-x: auto;
  padding: 2px
}

.filmStrip button {
  width: 126px;
  height: 70px;
  flex: 0 0 auto;
  overflow: hidden;
  padding: 0;
  border: 1px solid color-mix(in srgb, var(--h3-text) 10%, transparent);
  border-radius: 10px;
  background: var(--h3-surface);
  color: var(--h3-text-secondary);
  cursor: pointer
}

.filmStrip button.active {
  border: 2px solid var(--h3-accent)
}

.filmStrip img {
  width: 100%;
  height: 100%;
  object-fit: contain
}

.filmStrip span {
  display: -webkit-box;
  padding: 8px;
  font-size: 10px;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical
}

.filmInfo {
  position: absolute;
  z-index: 2;
  bottom: 75px;
  left: 28px;
  max-width: min(520px, 48vw)
}

.filmInfo h1 {
  margin: 0 0 7px;
  font-size: 25px;
  font-weight: 500
}

.filmInfo p {
  margin: 0;
  color: var(--h3-text-secondary);
  font-size: 11px
}

.playerActions {
  position: absolute;
  z-index: 3;
  right: 28px;
  bottom: 78px;
  display: flex;
  align-items: center;
  gap: 10px
}

.process, .download {
  display: flex;
  height: 39px;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 0 15px;
  border: 1px solid color-mix(in srgb, var(--h3-text) 14%, transparent);
  border-radius: 9px;
  background: color-mix(in srgb, var(--h3-surface) 92%, transparent);
  color: var(--h3-text);
  font-size: 12px;
  text-decoration: none;
  cursor: pointer
}

.download {
  width: 39px;
  padding: 0
}

.process:hover, .download:hover {
  border-color: var(--h3-accent-border);
  color: var(--h3-accent)
}

.controls {
  position: absolute;
  z-index: 3;
  right: 0;
  bottom: 0;
  left: 0;
  display: flex;
  height: 58px;
  align-items: center;
  gap: 10px;
  padding: 0 22px;
  border-top: 1px solid color-mix(in srgb, var(--h3-text) 8%, transparent);
  background: color-mix(in srgb, var(--h3-bg-canvas) 92%, transparent)
}

.controls button {
  display: grid;
  width: 33px;
  height: 33px;
  place-items: center;
  border: 0;
  background: transparent;
  color: var(--h3-text);
  cursor: pointer
}

.controls span {
  min-width: 38px;
  color: var(--h3-text-secondary);
  font-size: 10px;
  font-variant-numeric: tabular-nums
}

.controls input {
  accent-color: var(--h3-accent)
}

.timeline {
  min-width: 100px;
  flex: 1
}

.volume {
  width: 75px
}

@media (max-width: 760px) {
  .filmStrip {
    display: none
  }

  .filmInfo {
    right: 20px;
    bottom: 124px;
    left: 20px;
    max-width: none
  }

  .playerActions {
    right: 20px;
    bottom: 75px
  }

  .controls {
    padding: 0 10px
  }

  .volume, .controls > svg {
    display: none
  }
}
</style>
