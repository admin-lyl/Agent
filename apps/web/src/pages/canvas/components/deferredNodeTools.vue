<template>
  <el-button v-if="media" text :icon="IconFolders" :disabled="!data.url" @click="actions?.saveNodeToAssets(id)">添加到素材库</el-button>
  <template v-if="image">
    <el-button text :disabled="!data.url || busy" @click="edit('编辑图片')">编辑图片</el-button>
    <el-button text :disabled="!data.url || busy" @click="edit('涂抹重画', 'inpaint')">涂抹重画</el-button>
    <el-button text :disabled="!data.url || busy" @click="edit('调整光线', 'lighting')">调整光线</el-button>
    <el-button text :disabled="!data.url || busy" @click="edit('更换视角', 'angle')">更换视角</el-button>
    <el-button text :disabled="!data.url || busy" @click="edit('图片变体', 'variation')">图片变体</el-button>
    <el-button text :disabled="!data.url || busy" @click="gridOpen = true">宫格切分</el-button>
    <el-button text :disabled="!data.url || busy" @click="panoramaOpen = true">全景截图</el-button>
  </template>
  <template v-if="video">
    <el-button text :disabled="!data.url || busy" @click="run('extractAudio')">提取声音</el-button>
    <el-button text :disabled="!data.url || busy" @click="run('separateAV')">分离音视频</el-button>
    <el-button text :disabled="!data.url || busy" @click="cutOpen = true">截取片段</el-button>
    <el-button text :disabled="!data.url || busy" @click="frameOpen = true">截取画面</el-button>
    <el-button text :disabled="!data.url || busy" @click="run('analyzeVideo')">逐帧拉片</el-button>
  </template>
  <template v-if="media && nodeType.endsWith('Generation') && !data.agentManaged">
    <el-button text :disabled="busy || replacing" @click="actions?.pickAssetForNode(id)">从素材库替换</el-button>
    <el-button text :disabled="busy || replacing" :loading="replacing" @click="pickReplacement">替换结果</el-button>
  </template>
  <el-button v-if="data.url" text @click="previewOpen = true">全屏预览</el-button>
  <a v-if="data.url" :href="data.url + (data.url.includes('?') ? '&' : '?') + 'download=1'" download class="toolbarDownload" title="下载" aria-label="下载"><IconDownload :size="16"/></a>
  <input ref="replacementInput" class="hiddenInput" type="file" :accept="video ? 'video/*' : 'image/*'" @change="replace"/>
  <el-dialog v-model="cutOpen" title="截取片段" width="min(420px, calc(100vw - 32px))" append-to-body>
    <div class="toolForm">
      <label>开始时间（秒）<el-input-number v-model="cutStart" :min="0" :max="86400" :step="0.5" :precision="1"/></label>
      <label>截取时长（秒）<el-input-number v-model="cutDuration" :min="0.1" :max="600" :step="0.5" :precision="1"/></label>
    </div>
    <template #footer>
      <el-button @click="cutOpen = false">取消</el-button>
      <el-button type="primary" :disabled="busy" @click="submitCut">开始截取</el-button>
    </template>
  </el-dialog>
  <el-dialog v-model="frameOpen" title="截取画面" width="min(420px, calc(100vw - 32px))" append-to-body>
    <div class="toolForm">
      <label>时间点（秒）<el-input-number v-model="frameTime" :min="0" :max="86400" :step="0.5" :precision="1"/></label>
    </div>
    <template #footer>
      <el-button @click="frameOpen = false">取消</el-button>
      <el-button type="primary" :disabled="busy" @click="submitFrame">截取画面</el-button>
    </template>
  </el-dialog>
  <el-dialog v-model="gridOpen" title="宫格切分" width="min(420px, calc(100vw - 32px))" append-to-body>
    <div class="toolForm">
      <label>行数<el-input-number v-model="gridRows" :min="1" :max="6" :step="1" :precision="0"/></label>
      <label>列数<el-input-number v-model="gridCols" :min="1" :max="6" :step="1" :precision="0"/></label>
    </div>
    <template #footer>
      <el-button @click="gridOpen = false">取消</el-button>
      <el-button type="primary" :disabled="busy" @click="submitGrid">开始切分</el-button>
    </template>
  </el-dialog>
  <el-dialog v-model="panoramaOpen" title="全景截图" width="min(420px, calc(100vw - 32px))" append-to-body>
    <div class="toolForm">
      <label>水平角度（度）<el-input-number v-model="panoramaYaw" :min="-180" :max="180" :step="15" :precision="1"/></label>
      <label>俯仰角度（度）<el-input-number v-model="panoramaPitch" :min="-90" :max="90" :step="10" :precision="1"/></label>
      <label>视野范围（度）<el-input-number v-model="panoramaFov" :min="20" :max="140" :step="10" :precision="1"/></label>
    </div>
    <template #footer>
      <el-button @click="panoramaOpen = false">取消</el-button>
      <el-button type="primary" :disabled="busy" @click="submitPanorama">截取全景画面</el-button>
    </template>
  </el-dialog>
  <el-dialog v-model="previewOpen" title="全屏预览" width="min(1100px, calc(100vw - 32px))" append-to-body destroy-on-close>
    <img v-if="image" :src="data.url" alt="当前图片" class="fullscreenMedia"/>
    <videoResultPreview v-else :key="data.url" :source-url="data.url || ''" :project-id="data.projectId" label="全屏预览" :active="previewOpen"/>
  </el-dialog>
</template>
<script setup lang="ts">
import {computed, inject, ref} from 'vue';
import {uploadMedia} from '../../../api/canvas';
import {ElMessage} from 'element-plus';
import {IconFolders, IconDownload} from '@tabler/icons-vue';
import type {H3NodeData, NodeType} from '../nodeSpecs';
import {canvasNodeActionsKey} from '../canvasContext';
import videoResultPreview from './videoResultPreview.vue';
const props = defineProps<{id: string; data: H3NodeData; nodeType: NodeType}>();
const actions = inject(canvasNodeActionsKey);
const image = computed(() => ['image', 'imageGeneration'].includes(props.nodeType));
const video = computed(() => ['video', 'videoGeneration'].includes(props.nodeType));
const media = computed(() => image.value || video.value);
const busy = computed(() => props.data.status === 'running' || props.data.mediaToolRunning || props.data.taskControlRunning || props.data.reviewReworkRunning || props.data.productionManaged || props.data.jobStatus === 'submission_unknown');
const replacing = ref(false);
const previewOpen = ref(false), replacementInput = ref<HTMLInputElement>();
const cutOpen = ref(false), frameOpen = ref(false), gridOpen = ref(false), panoramaOpen = ref(false);
const cutStart = ref(0), cutDuration = ref(5), frameTime = ref(0);
const gridRows = ref(2), gridCols = ref(2), panoramaYaw = ref(0), panoramaPitch = ref(0), panoramaFov = ref(90);
async function run(tool: 'extractAudio' | 'detectScenes' | 'cutClip' | 'extractFrame' | 'analyzeVideo' | 'splitGrid' | 'panoramaCapture' | 'separateAV', options: {start?: number; duration?: number; timestamp?: number; rows?: number; cols?: number; yaw?: number; pitch?: number; fov?: number} = {}) {
  if (busy.value || !props.data.url) return false;
  if (tool === 'analyzeVideo') return (await actions?.analyzeVideo?.(props.id)) ?? false;
  return (await actions?.runMediaTool?.(props.id, {tool, ...options})) ?? false;
}
async function submitCut() {
  if (!Number.isFinite(cutStart.value) || cutStart.value < 0) return void ElMessage.warning('开始时间不能小于 0');
  if (!Number.isFinite(cutDuration.value) || cutDuration.value <= 0) return void ElMessage.warning('截取时长必须大于 0');
  cutOpen.value = false;
  await run('cutClip', {start: cutStart.value, duration: cutDuration.value});
}
async function submitFrame() {
  if (!Number.isFinite(frameTime.value) || frameTime.value < 0) return void ElMessage.warning('时间点不能小于 0');
  frameOpen.value = false;
  await run('extractFrame', {timestamp: frameTime.value});
}
async function submitGrid() {
  const rows = Math.round(gridRows.value), cols = Math.round(gridCols.value);
  if (!Number.isFinite(rows) || !Number.isFinite(cols) || rows < 1 || cols < 1 || rows > 6 || cols > 6) return void ElMessage.warning('行数和列数需在 1 到 6 之间');
  if (rows * cols > 36) return void ElMessage.warning('宫格切分最多支持 36 张');
  gridOpen.value = false;
  await run('splitGrid', {rows, cols});
}
async function submitPanorama() {
  if (!Number.isFinite(panoramaYaw.value) || panoramaYaw.value < -180 || panoramaYaw.value > 180) return void ElMessage.warning('水平角度需在 -180 到 180 之间');
  if (!Number.isFinite(panoramaPitch.value) || panoramaPitch.value < -90 || panoramaPitch.value > 90) return void ElMessage.warning('俯仰角度需在 -90 到 90 之间');
  if (!Number.isFinite(panoramaFov.value) || panoramaFov.value < 20 || panoramaFov.value > 140) return void ElMessage.warning('视野范围需在 20 到 140 之间');
  panoramaOpen.value = false;
  await run('panoramaCapture', {yaw: panoramaYaw.value, pitch: panoramaPitch.value, fov: panoramaFov.value});
}
function pickReplacement() { replacementInput.value?.click(); }
async function replace(event: Event) {
  const file = (event.target as HTMLInputElement).files?.[0];
  if (!file || busy.value || replacing.value) return;
  replacing.value = true;
  try {
    if (video.value && !file.type.startsWith('video/')) throw Error('请选择视频文件');
    if (image.value && !file.type.startsWith('image/')) throw Error('请选择图片文件');
    const uploaded = await uploadMedia(file);
    actions?.setNodeMedia?.(props.id, uploaded.url, uploaded.name);
  } catch (error) { ElMessage.error(error instanceof Error ? error.message : '替换失败'); }
  finally { replacing.value = false; if (replacementInput.value) replacementInput.value.value = ''; }
}
function edit(label: string, mode?: 'inpaint' | 'lighting' | 'angle' | 'variation') {
  if (props.data.agentManaged) return void ElMessage.info('请在创作助手中编辑托管素材');
  actions?.editImage(props.id, mode);
}
</script>
<style scoped>
.toolbarDownload { display: inline-flex; align-items: center; justify-content: center; width: 32px; height: 32px; color: var(--el-text-color-regular); border-radius: 8px; }
.toolbarDownload:hover { background: var(--el-fill-color); }
.hiddenInput { display:none; }
.toolForm { display:grid; gap:12px; }
.toolForm label { display:flex; align-items:center; justify-content:space-between; gap:12px; color:var(--el-text-color-regular); font-size:13px; }
.fullscreenMedia { display:block; width:100%; max-height:78vh; object-fit:contain; background:#000; }
:deep(.videoResultPreview) { position:relative; width:100%; max-height:78vh; background:#000; }
:deep(.videoResultPreview img), :deep(.videoResultPreview video) { display:block; width:100%; max-height:78vh; object-fit:contain; }
</style>
