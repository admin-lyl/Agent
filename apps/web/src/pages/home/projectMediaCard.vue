<template>
  <article class="mediaCard" @mouseenter="enter" @mouseleave="leave">
    <button class="mediaEntry" type="button" :aria-label="'打开 ' + project.name" @click="emit('open', project)">
      <img v-if="poster && !posterFailed" class="poster" :src="poster" alt="" loading="lazy" @error="posterFailed = true" />
      <video v-if="previewReady && project.media?.kind === 'video' && project.media.isFinal" ref="preview" class="preview" :src="project.media.url" muted playsinline preload="none" @canplay="play" @timeupdate="limitPreview" />
      <span v-if="!poster || posterFailed" class="placeholder"><IconMovie :size="35" stroke="1" /><small>{{ project.exists ? '等待作品画面' : '项目目录缺失' }}</small></span>
      <span v-if="statusLabel" class="status">{{ statusLabel }}</span>
      <span class="caption"><strong>{{ project.name }}</strong><small v-if="duration">{{ duration }}</small></span>
    </button>
    <el-tooltip content="查看制作过程" placement="top" :show-after="250">
      <button class="process" type="button" aria-label="查看制作过程" :disabled="!project.exists" @click.stop="emit('open-canvas', project, project.media?.canvasId || project.production?.canvasId)"><IconGitBranch :size="18" /></button>
    </el-tooltip>
    <div class="more" @click.stop>
      <el-dropdown trigger="click" @command="command">
        <button class="moreButton" type="button" aria-label="项目更多操作"><IconDots :size="18" /></button>
        <template #dropdown><el-dropdown-menu><el-dropdown-item command="rename">重命名</el-dropdown-item><el-dropdown-item command="info">项目信息</el-dropdown-item><el-dropdown-item divided command="remove">从列表移除</el-dropdown-item></el-dropdown-menu></template>
      </el-dropdown>
    </div>
  </article>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { ElMessageBox } from 'element-plus';
import { IconDots, IconGitBranch, IconMovie } from '@tabler/icons-vue';
import type { Project } from '../workspace/workspaceApi';

const props = defineProps<{ project: Project }>();
const emit = defineEmits<{ open: [project: Project]; 'open-canvas': [project: Project, canvasId?: string]; rename: [project: Project]; remove: [project: Project] }>();
const preview = ref<HTMLVideoElement>();
const previewReady = ref(false);
const posterFailed = ref(false);
const poster = computed(() => props.project.media?.kind === 'image' ? props.project.media.url : props.project.media?.posterUrl);
const duration = computed(() => { const value = Math.floor(props.project.media?.duration || 0); return value > 0 ? String(Math.floor(value / 60)).padStart(2, '0') + ':' + String(value % 60).padStart(2, '0') : ''; });
const statusLabel = computed(() => {
  const status = props.project.production?.status;
  if (!status || status === 'done') return '';
  if (status === 'failed') return '制作失败';
  if (status === 'paused') return '已暂停';
  if (status === 'stopping') return '正在停止';
  return '制作中 · ' + props.project.production!.completedShots + '/' + props.project.production!.totalShots;
});
let hovered = false;
let timer: ReturnType<typeof setTimeout> | undefined;
const previewEvent = 'h3-project-preview';
function stop() { preview.value?.pause(); previewReady.value = false; }
function anotherPreview(event: Event) { if ((event as CustomEvent).detail !== props.project.id) { if (timer) clearTimeout(timer); stop(); } }
function enter() {
  hovered = true;
  window.dispatchEvent(new CustomEvent(previewEvent, { detail: props.project.id }));
  timer = setTimeout(async () => {
    if (!hovered || props.project.media?.kind !== 'video' || !props.project.media.isFinal || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    previewReady.value = true; await nextTick();
    if (preview.value) { preview.value.muted = true; void preview.value.play().catch(stop); }
  }, 400);
}
function play() { if (hovered && preview.value) void preview.value.play().catch(stop); }
function limitPreview() { if (preview.value && preview.value.currentTime >= 5) preview.value.pause(); }
function leave() { hovered = false; if (timer) clearTimeout(timer); stop(); }
function command(value: string) {
  if (value === 'rename') emit('rename', props.project);
  if (value === 'remove') emit('remove', props.project);
  if (value === 'info') void ElMessageBox.alert(props.project.directory + '\n' + props.project.canvasCount + ' 个画布', props.project.name, { confirmButtonText: '关闭' });
}
watch(poster, () => { posterFailed.value = false; });
window.addEventListener(previewEvent, anotherPreview);
onBeforeUnmount(() => { leave(); window.removeEventListener(previewEvent, anotherPreview); });
</script>

<style scoped>
.mediaCard{position:relative;min-height:230px;overflow:hidden;border:1px solid #333833;border-radius:13px;background:#282a28;transition:transform .18s,border-color .18s}.mediaCard:hover,.mediaCard:focus-within{border-color:#66735d;transform:translateY(-2px)}
.mediaEntry{position:absolute;inset:0;width:100%;height:100%;padding:0;border:0;background:#282a28;color:#fff;text-align:left;cursor:pointer}.poster,.preview{position:absolute;inset:0;width:100%;height:100%;object-fit:contain}.preview{z-index:1;background:#282a28}.placeholder{position:absolute;inset:0;display:grid;place-content:center;justify-items:center;gap:10px;background:radial-gradient(ellipse at top,#333b31,#212521);color:#82907d}.placeholder small{font-size:11px}.caption{position:absolute;z-index:2;right:0;bottom:0;left:0;display:grid;gap:5px;padding:46px 58px 13px 14px;background:linear-gradient(transparent,#060806d9);pointer-events:none}.caption strong{display:-webkit-box;overflow:hidden;font-size:13px;font-weight:500;line-height:1.5;-webkit-line-clamp:2;-webkit-box-orient:vertical}.caption small{font-size:11px;color:#c4cbc1;font-variant-numeric:tabular-nums}.status{position:absolute;z-index:2;top:12px;left:12px;padding:5px 8px;border:1px solid #ffffff16;border-radius:6px;background:#121612cf;color:#d2efb5;font-size:10px}.process,.moreButton{display:grid;width:35px;height:35px;place-items:center;border:1px solid #ffffff28;border-radius:50%;background:#1a1d1ae6;color:#f1f4ed;cursor:pointer}.process{position:absolute;z-index:3;right:12px;bottom:12px;opacity:0;transition:opacity .15s}.process:hover,.moreButton:hover{color:#b8ff45;border-color:#b8ff4570}.process:disabled{opacity:.35;cursor:not-allowed}.more{position:absolute;z-index:3;top:10px;right:10px;opacity:0;transition:opacity .15s}.mediaCard:hover .process,.mediaCard:focus-within .process,.mediaCard:hover .more,.mediaCard:focus-within .more{opacity:1}
@media (hover:none){.process,.more{opacity:1}}
</style>
