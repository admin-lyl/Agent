<template>
  <div class="videoFrameEntry nodrag nopan" @pointerdown.stop @dblclick.stop>
    <el-button size="small" plain class="viewVideoFrames" @click.stop="opened = true">查看抽帧</el-button>
    <el-dialog v-model="opened" class="videoFrameDialog" :title="`${label || '当前视频版本'} · 抽帧审片`"
               width="min(1120px, 94vw)" top="4vh" append-to-body destroy-on-close :before-close="closeReview">
      <div class="videoFramePanel" @keydown.stop @keydown.esc="closeReview()" @pointerdown.stop @wheel.stop>
        <p class="frameDescription">点击抽帧定位并暂停视频，再播放检查前后动作；点击「放大」查看图片细节。</p>
        <div class="reviewComparison">
          <section ref="playerSection" class="reviewPlayer" aria-label="当前版本视频">
            <video v-if="opened" :key="`${projectId}:${sourceUrl}`" ref="video" class="frameReviewVideo"
                   :src="sourceUrl" controls playsinline preload="metadata"
                   @loadedmetadata="loadedVideo" @timeupdate="syncTime" @seeked="syncTime" @error="videoFailed"/>
            <p class="reviewPosition">播放位置
              <time>{{ formatTime(position) }}</time>
              <span v-if="videoDuration"> / {{ formatTime(videoDuration) }}</span></p>
            <p v-if="videoError" class="frameError" role="alert">{{ videoError }}
              <el-button size="small" @click="reloadVideo">重新加载视频</el-button>
            </p>
            <p v-else-if="pendingSeek !== undefined" class="frameNote" role="status">正在加载视频，随后定位到
              {{ pendingSeek.toFixed(3) }} 秒…</p>
          </section>
          <aside class="reviewReference" aria-label="本版本首帧参考">
            <strong>本版本首帧参考</strong>
            <template v-if="referenceUrl">
              <el-image :key="referenceUrl" :src="referenceUrl" alt="生成此视频版本时使用的首帧参考图" fit="contain"
                        :preview-src-list="[referenceUrl]" preview-teleported hide-on-click-modal>
                <template #error><span class="referenceUnavailable">参考图暂时无法读取</span></template>
              </el-image>
              <p>生成时使用的参考图，可点击放大对照。</p>
            </template>
            <p v-else class="referenceEmpty">{{
                referenceKnown ? '此版本生成时未使用首帧参考图。' : '此历史版本未记录首帧参考图。'
              }}</p>
          </aside>
        </div>
        <p v-if="error" class="frameError" role="alert">{{ error }}
          <el-button size="small" @click="load(false)">重新连接</el-button>
        </p>
        <p v-if="!result && !error">正在读取抽帧状态…</p>
        <p v-else-if="result?.status === 'queued'">等待抽帧，后台会依次处理。关闭面板后仍会继续。</p>
        <p v-else-if="result?.status === 'running'">
          {{ result.completed ? `正在保存抽帧 ${result.completed}/${result.total}` : '正在读取视频并抽取画面…' }}</p>
        <div v-else-if="result?.status === 'failed'" class="frameError" role="alert">
          <p>抽帧失败，视频仍可正常使用。</p>
          <details>
            <summary>查看原因</summary>
            <pre>{{ result.error }}</pre>
          </details>
          <el-button size="small" :loading="loading" @click="load(true)">重试抽帧</el-button>
        </div>
        <template v-else-if="result?.status === 'ready'">
          <div class="frameReviewToolbar">
            <p class="frameReady">已抽取 {{ result.frames.length }} 张 · 视频 {{ result.duration?.toFixed(2) }} 秒<span
                v-if="result.frames.length < 6"> · 重复帧已去重</span></p>
            <div class="frameNavigation" aria-label="逐张检查抽帧">
              <el-button class="previousReviewFrame" size="small"
                         :disabled="!!videoError || selectedIndex === undefined || selectedIndex <= 0"
                         @click="seekFrame((selectedIndex ?? 0) - 1)">上一张
              </el-button>
              <el-button class="nextReviewFrame" size="small"
                         :disabled="!!videoError || !result.frames.length || selectedIndex === result.frames.length - 1"
                         @click="seekFrame(selectedIndex === undefined ? 0 : selectedIndex + 1)">下一张
              </el-button>
            </div>
          </div>
          <div class="videoFrameGrid">
            <figure v-for="(frame, index) in result.frames" :key="frame.index"
                    :class="{ selected: index === selectedIndex, flagged: markedFrames.includes(frame.index) }">
              <button type="button" class="seekReviewFrame"
                      :aria-label="`定位到第 ${index + 1} 张抽帧，${frame.timestamp.toFixed(3)} 秒`"
                      :aria-pressed="index === selectedIndex" :disabled="!!videoError" @click="seekFrame(index)">
                <el-image :src="frame.url" :alt="`第 ${index + 1} 张抽帧`" fit="contain"/>
                <span class="frameTimestamp">{{ frame.timestamp.toFixed(3) }} 秒</span>
              </button>
              <figcaption><span>{{
                  index === 0 ? (result.frames.length === 1 ? '唯一帧' : '首帧') : index === result.frames.length - 1 ? '最后有效帧' : `采样 ${index + 1}`
                }}</span>
                <button type="button" class="enlargeReviewFrame" :aria-label="`放大第 ${index + 1} 张抽帧`"
                        @click="zoomIndex = index">放大
                </button>
              </figcaption>
              <button type="button" class="markReviewFrame" :disabled="!reviewEditor?.ready"
                      :aria-label="`标记第 ${index + 1} 张抽帧的问题`" @click="markFrame(index)">
                {{ markedFrames.includes(frame.index) ? '已标记 · 编辑' : '标记问题' }}
              </button>
            </figure>
          </div>
          <p class="frameNote">首帧、20%、40%、60%、80% 和最后有效帧；标注的是实际帧时间。抽帧供人工查看，不代表质量已通过。</p>
          <videoReviewEditor :key="result.id" ref="reviewEditor" :frames="result" :canvas-id="canvasId"
                             :node-id="nodeId" :before-rework="beforeRework"
                             :selected-frame="selectedIndex === undefined ? undefined : result.frames[selectedIndex]"
                             @marks="markedFrames = $event" @select-frame="selectMarkedFrame"/>
        </template>
      </div>
      <el-image-viewer v-if="zoomIndex !== undefined && result?.status === 'ready'"
                       :url-list="result.frames.map(frame => frame.url)" :initial-index="zoomIndex" teleported
                       hide-on-click-modal @close="zoomIndex = undefined"/>
    </el-dialog>
  </div>
</template>
<script setup lang="ts">
import {onBeforeUnmount, ref, watch} from "vue";
import type {VideoFrames} from "@h3-video/shared/videoFrames";
import {userFacingApiError} from "../../lib/apiErrors";
import videoReviewEditor from "./videoReviewEditor.vue";

const props = defineProps<{
  projectId: string;
  sourceUrl: string;
  label?: string;
  referenceUrl?: string;
  referenceKnown?: boolean;
  canvasId?: string;
  nodeId?: string;
  beforeRework?: () => Promise<boolean>
}>();
const emit = defineEmits<{ open: [] }>();
const opened = ref(false), loading = ref(false), error = ref("");
const result = ref<VideoFrames>();
const video = ref<HTMLVideoElement>();
const playerSection = ref<HTMLElement>();
const position = ref(0), videoDuration = ref(0), videoError = ref("");
const selectedIndex = ref<number>(), pendingSeek = ref<number>(), zoomIndex = ref<number>();
const reviewEditor = ref<InstanceType<typeof videoReviewEditor>>();
const markedFrames = ref<number[]>([]);
let controller: AbortController | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;

function stop() {
  clearTimeout(timer);
  controller?.abort();
}

function formatTime(value: number) {
  const milliseconds = Math.max(0, Math.round(value * 1000));
  return `${String(Math.floor(milliseconds / 60_000)).padStart(2, '0')}:${String(Math.floor(milliseconds / 1000) % 60).padStart(2, '0')}.${String(milliseconds % 1000).padStart(3, '0')}`;
}

function applySeek() {
  const player = video.value;
  if (!player || player.readyState < 1 || pendingSeek.value === undefined) return;
  const target = pendingSeek.value;
  try {
    player.pause();
    player.currentTime = Math.max(0, Math.min(target, Number.isFinite(player.duration) ? player.duration : target));
    position.value = player.currentTime;
    pendingSeek.value = undefined;
  } catch {
    videoError.value = "暂时无法定位视频，可重新加载后重试；抽帧图片仍可放大查看。";
    pendingSeek.value = undefined;
  }
}

function seekFrame(index: number) {
  const frame = result.value?.frames[index];
  if (!frame || videoError.value) return;
  selectedIndex.value = index;
  video.value?.pause();
  pendingSeek.value = frame.timestamp;
  applySeek();
  playerSection.value?.scrollIntoView({behavior: "smooth", block: "nearest"});
}

function markFrame(index: number) {
  const frame = result.value?.frames[index];
  if (!frame) return;
  selectedIndex.value = index;
  video.value?.pause();
  if (!videoError.value) {
    pendingSeek.value = frame.timestamp;
    applySeek();
  }
  void reviewEditor.value?.mark(frame.index);
}

function selectMarkedFrame(frameIndex: number) {
  const index = result.value?.frames.findIndex(frame => frame.index === frameIndex) ?? -1;
  if (index < 0) return;
  selectedIndex.value = index;
  if (!videoError.value) seekFrame(index);
}

async function closeReview(done?: () => void) {
  video.value?.pause();
  for (; ;) {
    const editor = reviewEditor.value;
    if (editor && !await editor.flush()) {
      editor.reveal();
      return;
    }
    if (editor === reviewEditor.value) break;
  }
  if (done) done(); else opened.value = false;
}

function loadedVideo(event: Event) {
  if (event.target !== video.value) return;
  videoError.value = "";
  videoDuration.value = Number.isFinite(video.value.duration) ? video.value.duration : 0;
  applySeek();
}

function syncTime(event: Event) {
  if (event.target === video.value) position.value = video.value.currentTime;
}

function videoFailed(event: Event) {
  if (event.target !== video.value) return;
  videoError.value = "视频暂时无法播放，仍可查看并放大抽帧图片。";
  pendingSeek.value = undefined;
}

function reloadVideo() {
  videoError.value = "";
  pendingSeek.value = selectedIndex.value === undefined ? undefined : result.value?.frames[selectedIndex.value]?.timestamp;
  video.value?.load();
}

async function load(retry = false, poll = false) {
  stop();
  const request = new AbortController();
  controller = request;
  loading.value = true;
  error.value = "";
  const base = `/api/projects/${encodeURIComponent(props.projectId)}/video-frames`;
  try {
    const response = await fetch(poll && result.value ? `${base}/${result.value.id}` : base, {
      method: poll ? "GET" : "POST", signal: AbortSignal.any([request.signal, AbortSignal.timeout(15_000)]),
      ...(poll ? {} : {
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify({sourceUrl: props.sourceUrl, retry})
      }),
    });
    const body = await response.json();
    if (!response.ok || !body.data) throw new Error(body.message || "读取抽帧失败");
    if (request.signal.aborted) return;
    result.value = body.data;
    if (opened.value && ["queued", "running"].includes(body.data.status)) timer = setTimeout(() => void load(false, true), 1500);
  } catch (e) {
    if (!request.signal.aborted) error.value = userFacingApiError(e);
  } finally {
    if (!request.signal.aborted) loading.value = false;
  }
}

watch([opened, () => props.projectId, () => props.sourceUrl], () => {
  video.value?.pause();
  selectedIndex.value = undefined;
  pendingSeek.value = undefined;
  zoomIndex.value = undefined;
  markedFrames.value = [];
  position.value = 0;
  videoDuration.value = 0;
  videoError.value = "";
  stop();
  result.value = undefined;
  error.value = "";
  if (opened.value) {
    emit("open");
    void load();
  }
});
onBeforeUnmount(() => {
  stop();
  video.value?.pause();
});
</script>
<style scoped>
.videoFrameEntry {
  padding: 6px 0;
}

.videoFramePanel {
  color: var(--el-text-color-primary);
  max-height: calc(92dvh - 80px);
  overflow-y: auto;
  overscroll-behavior: contain;
  padding-right: 4px;
}

.frameDescription, .frameNote {
  color: var(--el-text-color-secondary);
  line-height: 1.7;
  margin: 0 0 16px;
}

.reviewComparison {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 220px;
  gap: 16px;
  margin-bottom: 18px;
}

.reviewPlayer {
  min-width: 0;
}

.frameReviewVideo {
  display: block;
  width: 100%;
  height: clamp(180px, 36vh, 390px);
  object-fit: contain;
  background: var(--h3-bg-canvas);
  border-radius: 10px;
}

.reviewPosition {
  font-size: 12px;
  margin: 8px 0 0;
  color: var(--el-text-color-secondary);
  font-variant-numeric: tabular-nums;
}

.reviewPosition time {
  color: var(--el-text-color-primary);
  margin-left: 6px;
}

.reviewReference {
  min-width: 0;
  padding: 12px;
  background: var(--el-fill-color-light);
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 10px;
}

.reviewReference strong {
  display: block;
  font-size: 13px;
  margin-bottom: 12px;
}

.reviewReference .el-image {
  height: 200px;
  aspect-ratio: auto;
  cursor: zoom-in;
}

.reviewReference p {
  color: var(--el-text-color-secondary);
  font-size: 12px;
  line-height: 1.7;
}

.referenceUnavailable {
  display: grid;
  place-items: center;
  height: 100%;
  color: var(--h3-text-secondary);
  font-size: 12px;
}

.frameReviewToolbar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  margin: 0 0 12px;
}

.frameReady {
  font-size: 13px;
  margin: 0;
}

.frameNavigation {
  display: flex;
  flex-shrink: 0;
}

.videoFrameGrid {
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 1fr));
  gap: 10px;
}

figure {
  margin: 0;
  overflow: hidden;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 10px;
  background: var(--el-fill-color-light);
}

figure.selected {
  border-color: var(--el-color-primary);
  box-shadow: inset 0 0 0 1px var(--el-color-primary);
}

figure.flagged {
  background: var(--el-color-warning-light-9);
}

.markReviewFrame {
  display: block;
  width: 100%;
  padding: 6px 4px;
  border: 0;
  border-top: 1px solid var(--el-border-color-lighter);
  background: transparent;
  color: var(--el-text-color-secondary);
  cursor: pointer;
  font-size: 12px;
}

.flagged .markReviewFrame {
  color: var(--el-color-warning-dark-2);
  font-weight: 600;
}

.markReviewFrame:disabled {
  opacity: .5;
  cursor: default;
}

.markReviewFrame:focus-visible {
  outline: 2px solid var(--el-color-primary);
  outline-offset: -2px;
}

.seekReviewFrame {
  display: block;
  padding: 0;
  width: 100%;
  border: 0;
  background: transparent;
  color: inherit;
  cursor: pointer;
  font: inherit;
  text-align: left;
}

.seekReviewFrame:disabled {
  cursor: default;
}

.seekReviewFrame:focus-visible, .enlargeReviewFrame:focus-visible {
  outline: 2px solid var(--el-color-primary);
  outline-offset: -2px;
}

.el-image {
  display: block;
  width: 100%;
  aspect-ratio: 16 / 9;
  background: var(--h3-bg-canvas);
}

.frameTimestamp {
  display: block;
  padding: 8px 8px 0;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

figcaption {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 4px;
  padding: 6px 8px 8px;
  font-size: 12px;
  color: var(--el-text-color-secondary);
}

.enlargeReviewFrame {
  border: 0;
  background: transparent;
  padding: 3px;
  color: var(--el-color-primary);
  font: inherit;
  cursor: pointer;
  white-space: nowrap;
}

.frameNote {
  margin: 16px 0 0;
  font-size: 12px;
}

.frameError {
  color: var(--el-color-danger);
}

.frameError pre {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  max-height: 140px;
  overflow: auto;
}

.frameError .el-button {
  margin-top: 10px;
}

@media (max-width: 900px) {
  .videoFrameGrid {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }

  .reviewComparison {
    grid-template-columns: minmax(0, 1fr) 180px;
  }
}

@media (max-width: 600px) {
  .reviewComparison {
    grid-template-columns: minmax(0, 1fr);
  }

  .reviewReference .el-image {
    height: 120px;
  }

  .frameReviewVideo {
    height: 220px;
  }

  .videoFrameGrid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .frameReviewToolbar {
    align-items: flex-start;
    flex-direction: column;
  }
}
</style>
