<template>
  <article class="mediaCard" :class="{ textCard: !poster }" @mouseenter="enter" @mouseleave="leave">
    <button class="mediaEntry" type="button" :aria-label="'打开 ' + project.name" @click="emit('open', project)">
      <span class="coverMedia">
        <img v-if="poster" :key="poster.url" class="poster" :src="poster.url" alt="" loading="lazy"
             @error="rejectPoster" @load="posterLoaded"/>
        <video v-if="previewReady && project.media?.kind === 'video' && project.media.isFinal" ref="preview"
               class="preview" :src="project.media.url" muted playsinline preload="none" @canplay="play"
               @timeupdate="limitPreview"/>
        <span v-if="!poster" class="textCover"><span class="coverEyebrow">{{ kindLabel }} · {{ textState }}</span><span
            class="coverPrompt">{{ coverPrompt }}</span><span class="coverAction">{{
            !project.exists ? '打开项目信息查看位置' : project.media?.isFinal ? '查看成片 ↗' : '进入画布继续创作 ↗'
          }}</span></span>
      </span>
      <span class="caption"><strong :title="project.name">{{ project.name }}</strong><small><template
          v-if="duration">{{ duration }} · </template>{{ poster?.label || textState }}</small></span>
    </button>
    <button v-if="statusLabel" class="status" type="button"
            :class="{ uncertain: !!taskError || statusTask?.status === 'checking', failed: statusTask?.status === 'failed' }"
            :aria-label="project.name + '：' + statusLabel + '，查看详情'" @click.stop="showStatus">{{ statusLabel }}
      <span aria-hidden="true">↗</span></button>
    <el-tooltip content="查看制作过程" placement="top" :show-after="250">
      <button class="process" type="button" aria-label="查看制作过程" :disabled="!project.exists"
              @click.stop="emit('open-canvas', project, project.media?.canvasId || project.production?.canvasId)">
        <IconGitBranch :size="18"/>
      </button>
    </el-tooltip>
    <div class="more" @click.stop>
      <el-dropdown trigger="click" @command="command">
        <button class="moreButton" type="button" aria-label="项目更多操作">
          <IconDots :size="18"/>
        </button>
        <template #dropdown>
          <el-dropdown-menu>
            <el-dropdown-item command="rename">重命名</el-dropdown-item>
            <el-dropdown-item command="info">项目信息</el-dropdown-item>
            <el-dropdown-item divided command="remove">从列表移除</el-dropdown-item>
          </el-dropdown-menu>
        </template>
      </el-dropdown>
    </div>
  </article>
</template>

<script setup lang="ts">
import {computed, nextTick, onBeforeUnmount, ref, watch} from 'vue';
import {ElMessageBox} from 'element-plus';
import {IconDots, IconGitBranch} from '@tabler/icons-vue';
import type {CoverCandidate} from '@h3-video/shared/projectCover';
import type {Project} from '../../api/workspace';
import {useGenerationTasks} from '../../lib/generationTasks';
import {activeGenerationStatuses, generationStatusLabels} from '@h3-video/shared/generationTasks';

const props = defineProps<{ project: Project }>();
const {overview, error: taskError, open: openTasks} = useGenerationTasks();
const projectTasks = computed(() => overview.value.tasks.filter(task => task.projectId === props.project.id));
const activeTasks = computed(() => projectTasks.value.filter(task => activeGenerationStatuses.has(task.status)));
const statusTask = computed(() => activeTasks.value.find(task => task.kind === 'production') || activeTasks.value[0] || projectTasks.value[0]);
const emit = defineEmits<{
  open: [project: Project];
  'open-canvas': [project: Project, canvasId?: string];
  rename: [project: Project];
  remove: [project: Project]
}>();
const preview = ref<HTMLVideoElement>();
const previewReady = ref(false);
const failedPosters = ref(new Set<string>());
const posters = computed<CoverCandidate[]>(() => {
  if (props.project.cover) return props.project.cover.candidates;
  const url = props.project.media?.kind === 'image' ? props.project.media.url : props.project.media?.posterUrl;
  return url ? [{url, label: props.project.media?.kind === 'image' ? '生成图片' : '镜头画面'}] : [];
});
const poster = computed(() => posters.value.find(candidate => !failedPosters.value.has(candidate.url)));
let posterRetryTimer: ReturnType<typeof setTimeout> | undefined;
let posterRetryDelay = 30_000;

function retryPosters() {
  clearTimeout(posterRetryTimer);
  posterRetryTimer = undefined;
  failedPosters.value = new Set();
}

function recoverPosters() {
  posterRetryDelay = 30_000;
  retryPosters();
}

function rejectPoster(event: Event) {
  const url = (event.target as HTMLImageElement).getAttribute('src');
  if (url) failedPosters.value = new Set([...failedPosters.value, url]);
  if (!posterRetryTimer && navigator.onLine) {
    posterRetryTimer = setTimeout(retryPosters, posterRetryDelay);
    posterRetryDelay = Math.min(posterRetryDelay * 2, 300_000);
  }
}

function posterLoaded(event: Event) {
  if ((event.target as HTMLImageElement).getAttribute('src') === posters.value[0]?.url) recoverPosters();
}

const kindLabel = computed(() => ({
  image: '图片创作',
  video: '视频创作',
  text: '创作草稿'
}[props.project.cover?.kind || 'text']));
const textState = computed(() => !props.project.exists ? '目录缺失' : ({
  draft: '未开始生成',
  running: '生成中',
  failed: '生成失败',
  ready: '作品已生成'
}[props.project.cover?.status || 'draft']));
const coverPrompt = computed(() => {
  const prompt = props.project.cover?.prompt;
  if (prompt && prompt !== props.project.name) return prompt;
  if (props.project.media?.isFinal) return '成片已保留，点击查看播放。';
  return props.project.cover?.status === 'failed' ? '本次生成未完成，可进入画布查看原因并继续创作。' : props.project.cover?.status === 'ready' ? '作品已保留，进入画布查看生成结果。' : '从这个想法出发，在画布中继续完善你的作品。';
});
const duration = computed(() => {
  const value = Math.floor(props.project.media?.duration || 0);
  return value > 0 ? String(Math.floor(value / 60)).padStart(2, '0') + ':' + String(value % 60).padStart(2, '0') : '';
});
const statusLabel = computed(() => {
  const task = statusTask.value;
  if (!task || task.status === 'succeeded') return props.project.cover?.status === 'failed' ? '本次生成失败' : props.project.cover?.status === 'running' ? '生成中' : '';
  if (taskError.value) return '状态待确认';
  const label = task.status === 'running' ? '生成中' : generationStatusLabels[task.status];
  if (activeTasks.value.length > 1) return label + ' · ' + activeTasks.value.length + ' 项任务';
  if (task.status === 'running' && task.currentShot && task.totalShots) return `生成中 · 镜头 ${task.currentShot}/${task.totalShots}`;
  return label;
});

function showStatus() {
  if (statusTask.value && statusTask.value.status !== 'succeeded') openTasks(props.project.id);
  else emit('open-canvas', props.project, props.project.media?.canvasId || props.project.production?.canvasId);
}

let hovered = false;
let timer: ReturnType<typeof setTimeout> | undefined;
const previewEvent = 'h3-project-preview';

function stop() {
  preview.value?.pause();
  previewReady.value = false;
}

function anotherPreview(event: Event) {
  if ((event as CustomEvent).detail !== props.project.id) {
    if (timer) clearTimeout(timer);
    stop();
  }
}

function enter() {
  hovered = true;
  window.dispatchEvent(new CustomEvent(previewEvent, {detail: props.project.id}));
  timer = setTimeout(async () => {
    if (!hovered || props.project.media?.kind !== 'video' || !props.project.media.isFinal || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    previewReady.value = true;
    await nextTick();
    if (preview.value) {
      preview.value.muted = true;
      void preview.value.play().catch(stop);
    }
  }, 400);
}

function play() {
  if (hovered && preview.value) void preview.value.play().catch(stop);
}

function limitPreview() {
  if (preview.value && preview.value.currentTime >= 5) preview.value.pause();
}

function leave() {
  hovered = false;
  if (timer) clearTimeout(timer);
  stop();
}

function command(value: string) {
  if (value === 'rename') emit('rename', props.project);
  if (value === 'remove') emit('remove', props.project);
  if (value === 'info') void ElMessageBox.alert(props.project.directory + '\n' + props.project.canvasCount + ' 个画布', props.project.name, {confirmButtonText: '关闭'});
}

watch(() => props.project.id, recoverPosters);
watch(posters, candidates => {
  const urls = new Set(candidates.map(candidate => candidate.url));
  failedPosters.value = new Set([...failedPosters.value].filter(url => urls.has(url)));
  if (!failedPosters.value.size) {
    clearTimeout(posterRetryTimer);
    posterRetryTimer = undefined;
  }
});
window.addEventListener(previewEvent, anotherPreview);
window.addEventListener('online', recoverPosters);
onBeforeUnmount(() => {
  leave();
  clearTimeout(posterRetryTimer);
  window.removeEventListener('online', recoverPosters);
  window.removeEventListener(previewEvent, anotherPreview);
});
</script>

<style scoped>
.mediaCard {
  position: relative;
  min-width: 0;
  overflow: hidden;
  border: 1px solid var(--h3-border);
  border-radius: 14px;
  background: var(--h3-surface);
  transition: border-color .18s, transform .18s;
}

.mediaCard:hover, .mediaCard:focus-within {
  border-color: var(--h3-border-strong);
  transform: translateY(-2px);
}

.mediaEntry {
  display: block;
  width: 100%;
  height: 100%;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--h3-text);
  text-align: left;
  cursor: pointer;
}

.mediaEntry:focus-visible {
  outline: 2px solid var(--h3-accent);
  outline-offset: -3px;
  border-radius: 13px;
}

.coverMedia {
  position: relative;
  display: block;
  width: 100%;
  aspect-ratio: 16 / 9;
  overflow: hidden;
  background: var(--h3-surface-raised);
}

.poster, .preview {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.preview {
  z-index: 1;
  background: var(--h3-surface-raised);
}

.caption {
  display: grid;
  gap: 6px;
  min-height: 70px;
  padding: 13px 52px 13px 14px;
  border-top: 1px solid var(--h3-border);
}

.caption strong {
  display: block;
  overflow: hidden;
  font-size: 13px;
  font-weight: 500;
  line-height: 20px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.caption small {
  overflow: hidden;
  color: var(--h3-text-muted);
  font-size: 11px;
  line-height: 16px;
  font-variant-numeric: tabular-nums;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.status {
  position: absolute;
  z-index: 3;
  top: 10px;
  left: 10px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  max-width: calc(100% - 62px);
  padding: 5px 8px;
  border: 1px solid var(--h3-border-strong);
  border-radius: 7px;
  background: #151515e8;
  color: var(--h3-text);
  font: inherit;
  font-size: 10px;
  text-align: left;
  cursor: pointer;
}

.status:hover {
  border-color: var(--h3-text-muted);
  background: var(--h3-surface-raised);
}

.status:focus-visible {
  outline: 2px solid var(--h3-accent);
  outline-offset: 3px;
}

.status.uncertain {
  color: var(--h3-warning);
}

.status.failed {
  color: var(--h3-danger);
}

.process, .moreButton {
  display: grid;
  width: 30px;
  height: 30px;
  place-items: center;
  border: 1px solid var(--h3-border-strong);
  border-radius: 8px;
  background: #202020e8;
  color: var(--h3-text-secondary);
  cursor: pointer;
}

.process {
  position: absolute;
  z-index: 3;
  right: 12px;
  bottom: 20px;
  opacity: 0;
  transition: opacity .15s;
}

.process:hover, .moreButton:hover {
  color: var(--h3-text);
  border-color: var(--h3-text-muted);
}

.process:disabled {
  cursor: not-allowed;
}

.more {
  position: absolute;
  z-index: 3;
  top: 10px;
  right: 10px;
  opacity: 0;
  transition: opacity .15s;
}

.mediaCard:hover .process, .mediaCard:focus-within .process, .mediaCard:hover .more, .mediaCard:focus-within .more {
  opacity: 1;
}

.mediaCard .process:disabled {
  opacity: .35;
}

.textCover {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 42px 18px 16px;
  overflow: hidden;
  background: var(--h3-surface-raised);
  color: var(--h3-text);
}

.coverEyebrow {
  color: var(--h3-text-muted);
  font-size: 10px;
}

.coverPrompt {
  display: -webkit-box;
  overflow: hidden;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  color: var(--h3-text-secondary);
  font-size: 12px;
  line-height: 1.6;
  overflow-wrap: anywhere;
}

.coverAction {
  margin-top: auto;
  color: var(--h3-text-secondary);
  font-size: 10px;
}

.mediaCard.textCard .process {
  opacity: 1;
}

@media (hover: none) {
  .process, .more {
    opacity: 1;
  }
}

@media (prefers-reduced-motion: reduce) {
  .mediaCard, .process, .more {
    transition: none;
  }

  .mediaCard:hover, .mediaCard:focus-within {
    transform: none;
  }
}
</style>
