<template>
  <nodeSkeleton :id="id" :data="data" :selected="selected" node-type="imageGeneration" media-bleed media-adaptive
                :media-borderless="!canBrowseBatch"
                :detail="!running && data.status === 'done' && visibleResult && !visibleResult.complete ? '本批数量不符' : statusText[data.status ?? 'idle']"
                :status-timing="currentTiming" :status-timing-status="currentTimingStatus" bottom-panel-mode="manual"
                bottom-panel-label="编辑" v-model:panel-open="panelOpen">
    <div class="imageMediaCard"
         :class="{ working: data.status === 'running', failed: data.status === 'failed', hasBatch: canBrowseBatch }">
      <img v-if="data.url && !canBrowseBatch" :src="data.url" alt="当前输出图片" draggable="false"/>
      <div v-else-if="canBrowseBatch" class="imageStackPreview">
        <span v-for="(asset, index) in stackPreviewAssets" :key="asset.assetId" class="imageStackSheet"
              :class="{ front: index === stackPreviewAssets.length - 1 }" :style="{ '--stack-index': index }"><img
            :src="asset.url" alt=""/></span>
      </div>
      <div v-else class="imageEmpty">
        <IconWand :size="25"/>
        <span>{{ running ? '正在生成图片…' : '生成的图片会显示在这里' }}</span></div>
      <span v-if="mediaTimingLabel" class="imageTime" :class="{ always: data.status === 'running' }">{{
          mediaTimingLabel
        }}</span>
      <button v-if="canBrowseBatch" type="button" class="imageBatchTrigger nodrag nopan"
              :aria-label="`查看 ${currentOutputBatch!.assets.length} 张候选图片`" @click.stop="galleryOpen = true">
        <IconMaximize :size="14"/>
        {{ currentOutputBatch!.assets.length }}张
      </button>
      <div v-if="currentOutputBatch?.assets.length" class="candidateStrip nodrag nopan nowheel" @pointerdown.stop
           @wheel.stop>
        <button v-for="asset in currentOutputBatch.assets" :key="asset.assetId" type="button"
                :class="{ active: data.selectedImageAssetId === asset.assetId }"
                :aria-label="'设为输出：' + asset.assetId" @click.stop="selectOutput(asset)"><img :src="asset.url"
                                                                                                 alt=""/></button>
      </div>
    </div>
    <el-dialog v-model="galleryOpen" class="imageBatchGallery" append-to-body top="5vh"
               width="min(1120px, calc(100vw - 32px))" :title="`图片结果 · ${currentOutputBatch?.assets.length || 0}张`"
               :close-on-click-modal="true">
      <div v-if="currentOutputBatch?.assets.length" class="imageBatchGalleryGrid"
           :class="{ single: currentOutputBatch.assets.length === 1, three: currentOutputBatch.assets.length === 3 }"
           aria-label="本批生成图片">
        <article v-for="asset in currentOutputBatch.assets" :key="asset.assetId" class="imageBatchGalleryItem"
                 :class="{ isMain: isMainOutput(asset) }" :style="{ '--gallery-ratio': galleryAspectRatio }">
          <img :src="asset.url" :alt="isMainOutput(asset) ? '当前主图' : '图片候选'"/>
          <div class="imageBatchGalleryActions">
            <a :href="downloadUrl(asset.url)" download>
              <IconDownload :size="14"/>
              下载</a>
            <button type="button" :aria-pressed="isMainOutput(asset)" @click="selectOutput(asset)">
              {{ isMainOutput(asset) ? '当前主图' : '设为主图' }}
            </button>
          </div>
        </article>
      </div>
    </el-dialog>
    <template #detail>
      <section class="imageResultDetails">
        <div v-if="batches.length" class="batchHeader"><select v-model="selectedBatchId" aria-label="图片历史批次">
          <option v-for="(batch, index) in batches" :key="batch.jobId" :value="batch.jobId">第 {{
              batches.length - index
            }} 批 · {{
              batch.assets.length
            }}{{ resultForBatch(batch).complete ? '' : '/' + resultForBatch(batch).requestedCount }}
            张{{ resultForBatch(batch).complete ? '' : terminal.includes(batch.status) ? ' · 待补齐' : ' · 生成中' }}
          </option>
        </select>
          <button type="button" class="textAction" :disabled="running" @click="reuseBatch">使用本批提示词</button>
        </div>
        <div v-if="visibleBatch?.assets.length" class="imageCandidates" aria-label="图片候选结果">
          <article v-for="asset in visibleBatch.assets" :key="asset.assetId" class="candidate"
                   :class="{ adopted: data.selectedImageAssetId === asset.assetId }" draggable="true"
                   @dragstart.stop="dragCandidate($event, asset)">
            <el-image :src="asset.url" fit="contain" :preview-src-list="visibleBatch.assets.map(a => a.url)"
                      preview-teleported/>
            <div class="candidateActions">
              <button type="button" @click="selectOutput(asset)">
                {{ data.selectedImageAssetId === asset.assetId ? '当前输出' : '设为输出' }}
              </button>
              <button type="button" @click="actions?.adoptImage(id, visibleBatch!, asset)">采用</button>
              <button type="button" @click="actions?.adoptImage(id, visibleBatch!, asset, true)">转视频</button>
              <a :href="downloadUrl(asset.url)" download>下载</a></div>
          </article>
        </div>
        <p v-if="data.message" class="jobMessage">{{ data.message }}</p>
        <canvasAssetBinding :id="id" :data="data" :running="running"/>
        <el-button v-if="visibleBatch?.canCompleteImages" size="small" :disabled="running || stopping || restoring"
                   @click.stop="completeBatch">补齐剩余
          {{ resultForBatch(visibleBatch).requestedCount - visibleBatch.assets.length }} 张
        </el-button>
      </section>
    </template>
    <template #bottom>
      <section class="imageEditPanel">
        <div class="composerReferences"><strong>输入来源</strong>
          <inputReferences :id="id" :data="data" :adapter="adapter" :model-key="selectedModel?.modelKey"
                           :disabled="running"/>
        </div>
        <label class="promptLabel">图片生成描述<textarea v-model="prompt" class="genPrompt"
                                                         placeholder="描述画面主体、场景与风格…"
                                                         aria-label="图片生成提示词" :disabled="running"
                                                         @keydown="submitOnEnter"/></label>
        <imageSettings v-model:model-id="model" v-model:params="params" :models="imageModels" :disabled="running"/>
        <small v-if="connectedPrompt">同时使用上游文本「{{ connectedPrompt.sourceLabel }}」</small>
        <details v-if="data.imageEdit || adapter === 'comfyui-checkpoint-image' && hasImages" class="referenceSection">
          <summary>图片编辑设置</summary>
          <small v-if="data.imageEdit">{{ data.imageEdit.mode === 'expand' ? '扩图' : '局部重绘' }} · 已保存编辑区域，使用
            GPT 图片模型
            <button type="button" class="textAction" :disabled="running" @click="data.imageEdit = undefined">
              移除编辑区域
            </button>
          </small>
          <label v-if="adapter === 'comfyui-checkpoint-image' && hasImages" class="strengthControl">变化强度
            {{ Number(data.params?.denoise ?? 0.65).toFixed(2) }}<input type="range" min="0.05" max="0.95" step="0.05"
                                                                        :value="data.params?.denoise ?? 0.65"
                                                                        :disabled="running" aria-label="图生图变化强度"
                                                                        @input="data.params = { ...data.params, denoise: Number(($event.target as HTMLInputElement).value) }"/><small>数值越低，保留原图越多</small></label>
        </details>
        <div class="composerSend"><span>{{ shortJobMessage }}</span>
          <button v-if="data.url" type="button" class="textAction" :disabled="running"
                  @click.stop="actions?.editImage(id)">编辑图片
          </button>
          <button v-if="canStopTracking" type="button" class="textAction" @click="stopTracking">停止跟踪</button>
          <el-button v-if="!imageModels.length" size="small" text @click.stop="openModelSetup('image')">配置图片模型
          </el-button>
          <el-button type="primary" circle :disabled="running || stopping || restoring" aria-label="生成图片"
                     @click.stop="generate">↑
          </el-button>
        </div>
      </section>
    </template>
    <canvasGenerationPreview ref="generationPreview"/>
  </nodeSkeleton>
</template>

<script setup lang="ts">
import {computed, inject, onBeforeUnmount, onMounted, ref} from 'vue';
import type {GenerationTiming} from '@h3-video/shared/generationTiming';
import {generationPreciseDurationLabel} from '@h3-video/shared/generationTiming';
import {useVueFlow} from '@vue-flow/core';
import {ElMessage, ElMessageBox} from 'element-plus';
import {IconDownload, IconMaximize, IconWand} from '@tabler/icons-vue';
import {
  imageCapability,
  imageParamsError,
  normalizeImageParams,
  type ImageParams
} from '@h3-video/shared/imageGeneration';
import {imageResultInfo} from '@h3-video/shared/imageResults';
import {statusText, type H3NodeData} from '../nodeSpecs';
import nodeSkeleton from '../nodeSkeleton.vue';
import imageSettings from '../../home/imageSettings.vue';
import {
  getModelDefaults,
  listModels,
  submitImageJob,
  readMediaJob,
  cancelMediaJob,
  completeImageBatch,
  readImageHistory,
  type ImageBatch,
  type MediaJob,
  type ModelRecord
} from '../../../api/workspace';
import {resolveConnectedPrompt} from '../connectedInputs';
import {canvasInputs, generationInputs, referenceError} from '@h3-video/shared/canvasInputs';
import inputReferences from '../components/inputReferences.vue';
import {canvasNodeActionsKey} from '../canvasContext';
import {openModelSetup} from '../../../lib/modelSetup';
import canvasGenerationPreview from '../components/canvasGenerationPreview.vue';
import canvasAssetBinding from '../components/canvasAssetBinding.vue';
import {hasVisibleCanvasOverlay} from '../canvasOverlay';

const props = defineProps<{ id: string; data: H3NodeData; selected?: boolean }>();
const badgeNow = ref(Date.now());
let badgeClock: ReturnType<typeof setInterval> | undefined;
onMounted(() => {
  badgeClock = setInterval(() => {
    if (!document.hidden) badgeNow.value = Date.now();
  }, 100);
});
onBeforeUnmount(() => {
  if (badgeClock) clearInterval(badgeClock);
});
const panelOpen = ref(false);
const flow = useVueFlow();
const hasImages = computed(() => canvasInputs(flow.getNodes.value, flow.getEdges.value, props.id).some(item => item.kind === 'image'));
const actions = inject(canvasNodeActionsKey);
const generationPreview = ref<InstanceType<typeof canvasGenerationPreview>>();
const running = ref(false), stopping = ref(false), restoring = ref(true);
const imageModels = ref<ModelRecord[]>([]);
const batches = ref<ImageBatch[]>(props.data.imageBatches || []);
const selectedBatchId = ref(batches.value[0]?.jobId || '');
const galleryOpen = ref(false);
const visibleBatch = computed(() => batches.value.find(b => b.jobId === selectedBatchId.value) || batches.value[0]);
const currentOutputBatch = computed(() => batches.value.find(batch => batch.assets.some(asset => asset.assetId === props.data.selectedImageAssetId || asset.url === props.data.url)));
const canBrowseBatch = computed(() => (currentOutputBatch.value?.assets.length || 0) > 1);
const stackPreviewAssets = computed(() => {
  const assets = currentOutputBatch.value?.assets || [];
  const chosen = assets.find(asset => asset.assetId === props.data.selectedImageAssetId) || assets.find(asset => asset.url === props.data.url) || assets[0];
  return [...assets.filter(asset => asset !== chosen).slice(0, 2).reverse(), ...(chosen ? [chosen] : [])];
});
const galleryAspectRatio = computed(() => {
  const ratio = currentOutputBatch.value?.effectiveParams?.ratio || currentOutputBatch.value?.params?.ratio || '16:9';
  const [width, height] = String(ratio).split(':').map(Number);
  return width > 0 && height > 0 ? `${width} / ${height}` : '16 / 9';
});
const mediaTimingLabel = computed(() => props.data.status === 'running'
    ? generationPreciseDurationLabel(currentTiming.value, 'running', badgeNow.value) || '正在生成'
    : props.data.status === 'failed' ? props.data.message || '生成失败'
        : generationPreciseDurationLabel(currentOutputBatch.value, 'succeeded', badgeNow.value) || (props.data.url ? '用时未记录' : undefined));
const currentTiming = computed<GenerationTiming | undefined>(() => {
  if (currentAppliedTiming.value && props.data.jobId) return currentAppliedTiming.value;
  if (props.data.status === 'running') return undefined;
  return visibleBatch.value;
});
const currentAppliedTiming = ref<GenerationTiming>();
const currentTimingStatus = computed<'running' | 'succeeded' | 'stopped'>(() => {
  const status = currentAppliedTiming.value && props.data.jobId ? props.data.jobStatus : visibleBatch.value?.status;
  return status === 'succeeded' ? 'succeeded' : terminal.includes(status || '') ? 'stopped' : 'running';
});
const terminal = ['succeeded', 'failed', 'cancelled', 'detached', 'submission_unknown'];

function submitOnEnter(event: KeyboardEvent) {
  if (event.key !== 'Enter' || event.shiftKey || event.isComposing || event.repeat || (event as KeyboardEvent & {
    keyCode?: number
  }).keyCode === 229) return;
  if (hasVisibleCanvasOverlay()) return;
  event.preventDefault();
  if (!running.value && !stopping.value && !restoring.value) void generate();
}

function downloadUrl(url: string) {
  const target = new URL(url, window.location.href);
  target.searchParams.set('download', 'true');
  return target.href;
}

function selectOutput(asset: ImageBatch['assets'][number]) {
  props.data.selectedImageAssetId = asset.assetId;
  props.data.url = asset.url;
}

function isMainOutput(asset: ImageBatch['assets'][number]) {
  return props.data.selectedImageAssetId === asset.assetId || (!props.data.selectedImageAssetId && props.data.url === asset.url);
}

function dragCandidate(event: DragEvent, asset: ImageBatch['assets'][number]) {
  if (!visibleBatch.value || !event.dataTransfer) return;
  event.dataTransfer.setData('application/h3-image-result', JSON.stringify({
    sourceId: props.id,
    jobId: visibleBatch.value.jobId,
    assetId: asset.assetId
  }));
  event.dataTransfer.effectAllowed = 'copy';
}

function resultForBatch(batch: ImageBatch) {
  return batch.imageResult || imageResultInfo(Number(batch.effectiveParams?.count ?? batch.params?.count ?? 1), batch.assets.length, batch.assets.length);
}

const visibleResult = computed(() => visibleBatch.value ? resultForBatch(visibleBatch.value) : undefined);
const showBatchResult = computed(() => !running.value && props.data.status === 'done' && !!visibleBatch.value);
const jobMessage = computed(() => showBatchResult.value && visibleBatch.value ? visibleResult.value?.message || `已生成 ${visibleBatch.value.assets.length} 张图片，可在图片列表查看候选结果` : props.data.message || '设置参数后生成图片，旧批次会保留');
const showJobDetails = computed(() => jobMessage.value.length > 90 && (props.data.status === 'failed' || !!visibleResult.value && !visibleResult.value.complete));
const shortJobMessage = computed(() => showJobDetails.value ? `${jobMessage.value.slice(0, 90)}…` : jobMessage.value);
const resumable = computed(() => !!props.data.clientRequestId && !terminal.includes(props.data.jobStatus || ''));
const canStopTracking = computed(() => !!props.data.jobId && !['succeeded', 'failed', 'cancelled', 'detached'].includes(props.data.jobStatus || ''));
let disposed = false;
let polling = 0;
const connectedPrompt = computed(() => resolveConnectedPrompt(flow.getNodes.value, flow.getEdges.value, props.id));
const prompt = computed({
  get: () => props.data.prompt ?? '', set: (value: string) => {
    props.data.prompt = value;
  }
});
const selectedModel = computed(() => imageModels.value.find(item => item.id === model.value));
const adapter = computed(() => selectedModel.value?.routes.find(route => route.taskType === 'image' && route.enabled)?.adapterType || '');
const model = computed({
  get: () => props.data.modelId || '', set: (value: string) => {
    props.data.modelId = value;
    props.data.model = value;
  }
});
const params = computed<ImageParams>({
  get: () => ({
    ratio: String(props.data.params?.ratio || '1:1'),
    resolution: String(props.data.params?.resolution || 'standard'),
    count: Number(props.data.params?.count || 1),
    background: String(props.data.params?.background || 'auto')
  }),
  set: value => {
    props.data.params = {...props.data.params, ...value};
  },
});

async function loadModels() {
  const [models, defaults] = await Promise.all([listModels('image', true), getModelDefaults()]);
  if (disposed) return;
  imageModels.value = models;
  if (!model.value && defaults.image) {
    model.value = defaults.image;
    params.value = normalizeImageParams(imageCapability(models.find(m => m.id === model.value)), params.value);
  }
}

function applyJob(job: MediaJob) {
  currentAppliedTiming.value = {
    createdAt: job.createdAt,
    runStartedAt: job.runStartedAt,
    elapsedMs: job.elapsedMs,
    finishedAt: job.finishedAt
  };
  props.data.jobId = job.jobId;
  props.data.jobStatus = job.status;
  props.data.clientRequestId = job.clientRequestId;
  if (job.assets.length || job.status === 'succeeded') {
    const batch = job as ImageBatch;
    const index = batches.value.findIndex(b => b.jobId === job.jobId);
    if (index < 0) batches.value.unshift(batch); else batches.value.splice(index, 1, batch);
    selectedBatchId.value = job.jobId;
    props.data.imageBatches = batches.value;
    if (!props.data.selectedImageAssetId && job.assets[0]) selectOutput(job.assets[0]);
    props.data.resultAssets = job.assets;
  }
  if (job.status === 'succeeded') {
    props.data.status = job.assets.length ? 'done' : 'failed';
    props.data.message = job.imageResult?.message || (job.assets.length ? `已生成 ${job.assets.length} 张图片，可在图片列表查看候选结果` : '任务完成但没有返回图片');
    props.data.imagePendingInput = undefined;
  } else if (terminal.includes(job.status)) {
    props.data.status = 'failed';
    props.data.message = job.error || (job.status === 'detached' ? '已停止跟踪' : '图片生成失败');
    if (job.status !== 'submission_unknown') props.data.imagePendingInput = undefined;
  } else {
    props.data.status = 'running';
    props.data.message = job.error || (job.imageProgress ? `已生成 ${job.imageProgress.completed}/${job.imageProgress.total} 张，${job.status === 'materializing' ? '正在保存图片' : '正在生成第 ' + Math.min(job.imageProgress.completed + 1, job.imageProgress.total) + ' 张'}…` : ({
      submitting: '正在提交图片任务…',
      materializing: '正在保存图片…',
      output_pending: '图片已生成，正在重试保存…'
    }[job.status] || '正在生成图片…'));
  }
  return terminal.includes(job.status);
}

async function poll(job: MediaJob) {
  const token = ++polling;
  const start = Date.now();
  running.value = true;
  try {
    while (!disposed && token === polling) {
      if (applyJob(job)) break;
      if (Date.now() - start > 20 * 60_000) {
        props.data.message = '等待较久，稍后可继续查询同一任务';
        break;
      }
      await new Promise(resolve => setTimeout(resolve, 1600));
      if (disposed || token !== polling) break;
      try {
        job = await readMediaJob(job.jobId);
      } catch (error) {
        props.data.message = error instanceof Error ? error.message : '连接中断，可继续查询';
        break;
      }
    }
  } finally {
    if (token === polling) running.value = false;
  }
}

async function history() {
  return readImageHistory(props.data.projectId!, props.data.canvasId!, props.id);
}

onMounted(async () => {
  try {
    await loadModels();
    if (props.data.projectId && props.data.canvasId) {
      const jobs = await history();
      if (disposed) return;
      const complete = jobs.filter(j => j.status === 'succeeded' || j.assets.length > 0);
      if (complete.length) {
        batches.value = complete;
        props.data.imageBatches = complete;
        selectedBatchId.value = complete[0].jobId;
      }
      const latest = jobs[0];
      // A saved new request may not have reached the server. Do not erase it
      // with an older completed batch while recovering the canvas.
      if (latest && (!resumable.value || latest.clientRequestId === props.data.clientRequestId)) {
        restoring.value = false;
        await poll(latest);
      } else if (resumable.value) props.data.message = '尚未找到本次提交，可点击继续查询 / 提交恢复同一请求';
    }
  } catch (error) {
    props.data.message = error instanceof Error ? error.message : '恢复图片任务失败，可重试';
  } finally {
    restoring.value = false;
  }
  if (!disposed) window.addEventListener('model-settings-changed', reloadModels);
});

function reloadModels() {
  void loadModels().catch(error => ElMessage.error(error.message));
}

onBeforeUnmount(() => {
  disposed = true;
  polling++;
  window.removeEventListener('model-settings-changed', reloadModels);
});

function reuseBatch() {
  const batch = visibleBatch.value;
  if (!batch) return;
  prompt.value = batch.prompt;
  model.value = batch.modelId;
  props.data.params = {...batch.params};
}

async function completeBatch() {
  const batch = visibleBatch.value;
  if (!batch?.canCompleteImages || running.value || stopping.value) return;
  running.value = true;
  try {
    const job = await completeImageBatch(batch.jobId);
    applyJob(job);
    await actions?.flushSave();
    await poll(job);
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '补齐图片失败');
  } finally {
    running.value = false;
  }
}

async function generate() {
  if (running.value || stopping.value) return;
  if (props.data.jobStatus === 'submission_unknown') return void ElMessage.warning('提交结果尚未确认，请核对远端任务或明确停止跟踪后再生成');
  if (!props.data.projectId || !props.data.canvasId) return void ElMessage.warning('请先保存项目画布');
  running.value = true;
  try {
    if (resumable.value) {
      const jobs = await history();
      const found = jobs.find(j => j.clientRequestId === props.data.clientRequestId);
      if (found) {
        await poll(found);
        return;
      }
    }
    let input = resumable.value ? props.data.imagePendingInput : undefined;
    if (!input) {
      const resolved = generationInputs(flow.getNodes.value, flow.getEdges.value, props.id, prompt.value);
      if (!resolved.prompt) throw new Error('请先填写图片提示词');
      const referenceIssue = referenceError(adapter.value, selectedModel.value?.modelKey || '', 'image', resolved.images.length);
      if (referenceIssue) throw new Error(referenceIssue);
      if (resolved.mask && (adapter.value !== 'openai-images' || !/^gpt-image/i.test(selectedModel.value?.modelKey || ''))) throw new Error('局部编辑需要支持蒙版的 GPT 图片模型，请更换模型');
      if (!model.value) {
        openModelSetup('image');
        return;
      }
      const error = imageParamsError(imageCapability(imageModels.value.find(m => m.id === model.value)), params.value);
      if (error) throw new Error(error);
      input = {
        clientRequestId: resumable.value ? props.data.clientRequestId : crypto.randomUUID(),
        taskType: 'image',
        modelId: model.value,
        projectId: props.data.projectId,
        canvasId: props.data.canvasId,
        nodeId: props.id,
        prompt: prompt.value.trim() || ' ',
        useCanvasInputs: true,
        params: {...props.data.params, ...params.value}
      };
      if (props.data.assetIds?.length || props.data.characterLooks?.length || !props.data.productionManaged) {
        if (!actions || !await actions.flushSave()) throw new Error('画布尚未保存，无法核对实际输入');
        const signature = await generationPreview.value?.confirm(input);
        if (!signature) return;
        input = {...input, previewSignature: signature};
      }
    }
    props.data.imagePendingInput = input;
    props.data.clientRequestId = String(input.clientRequestId);
    currentAppliedTiming.value = undefined;
    props.data.jobId = undefined;
    props.data.jobStatus = 'submitting';
    props.data.status = 'running';
    props.data.message = '正在提交图片任务…';
    if (!actions || !await actions.flushSave()) throw new Error('画布保存失败，尚未提交生成，请重试');
    const job = await submitImageJob(input);
    if (!disposed) await poll(job);
  } catch (error) {
    props.data.message = error instanceof Error ? error.message : '图片生成失败';
    // Retain input and request ID on network errors, including a lost response.
    const status = (error as { status?: number }).status;
    if (status === 409 && (error as { errorCode?: string }).errorCode === 'PREVIEW_STALE') {
      props.data.jobStatus = 'failed';
      props.data.status = props.data.url ? 'done' : 'failed';
      props.data.clientRequestId = undefined;
      props.data.jobId = undefined;
      props.data.imagePendingInput = undefined;
    }
    if (status && status >= 400 && status < 500 && status !== 409) {
      props.data.jobStatus = 'failed';
      props.data.status = 'failed';
      props.data.imagePendingInput = undefined;
    }
    ElMessage.error(props.data.message);
  } finally {
    running.value = false;
  }
}

async function stopTracking() {
  if (!props.data.jobId || stopping.value) return;
  const accepted = await ElMessageBox.confirm('远端任务可能仍会执行或计费。停止跟踪后保留已有结果，确认停止跟踪？', '停止跟踪图片任务', {
    confirmButtonText: '停止跟踪',
    cancelButtonText: '继续等待'
  }).then(() => true, () => false);
  if (!accepted) return;
  stopping.value = true;
  try {
    const job = await cancelMediaJob(props.data.jobId);
    polling++;
    running.value = false;
    applyJob(job);
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '停止跟踪失败');
  } finally {
    stopping.value = false;
  }
}
</script>

<style scoped>
.promptSummary {
  display: -webkit-box;
  width: 100%;
  padding: 0;
  border: 0;
  background: none;
  text-align: left;
  color: var(--el-text-color-secondary);
  font: inherit;
  font-size: 11px;
  line-height: 1.6;
  cursor: pointer;
  white-space: pre-wrap;
  overflow: hidden;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow-wrap: anywhere
}

.promptSummary:hover {
  color: var(--el-color-primary)
}

.parameterSummary {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0
}

.parameterSummary > span {
  min-width: 0;
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 11px;
  color: var(--el-text-color-secondary)
}

.parameterSummary :deep(.imageSummary) {
  max-width: 100%;
  font-size: 11px;
  min-height: 28px;
  padding: 4px 7px
}

.referenceSummary {
  align-self: flex-start;
  text-align: left
}

.imageEditPanel {
  display: grid;
  gap: 12px
}

.imageEditPanel header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 10px
}

.imageEditPanel header small, .imageEditPanel > small {
  font-size: 10px;
  color: var(--el-text-color-secondary)
}

.imageEditPanel .promptLabel {
  display: grid;
  gap: 7px;
  font-size: 11px;
  color: var(--el-text-color-secondary)
}

.imageEditPanel .referenceSection {
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 8px;
  padding: 9px 10px;
  font-size: 11px
}

.imageEditPanel summary {
  cursor: pointer
}

.imageEditPanel .referenceSection[open] > label {
  margin-top: 10px
}

.promptSummary:focus-visible {
  outline: 2px solid var(--el-color-primary);
  outline-offset: 3px;
  border-radius: 4px
}

.strengthControl {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 7px;
  font-size: 11px
}

.strengthControl small {
  color: var(--el-text-color-secondary)
}

.candidate.adopted {
  border-color: var(--el-color-primary);
  box-shadow: 0 0 0 1px var(--el-color-primary)
}

.jobMessage.countWarning {
  padding: 9px 10px;
  border: 1px solid #836533;
  border-radius: 8px;
  background: #372d1c;
  color: #ffd08b
}

.jobDetails {
  font-size: 11px;
  color: var(--el-text-color-secondary)
}

.jobDetails summary {
  cursor: pointer
}

.jobDetails p {
  margin: 7px 0 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  line-height: 1.6
}

.generationBody {
  display: flex;
  flex-direction: column;
  gap: 10px
}

.genPrompt {
  box-sizing: border-box;
  width: 100%;
  min-height: 90px;
  max-height: 260px;
  resize: vertical;
  padding: 9px;
  border: 1px solid var(--el-border-color);
  border-radius: 8px;
  background: var(--el-fill-color-light);
  color: var(--el-text-color-primary);
  font: inherit;
  font-size: 12px;
  line-height: 1.7
}

.genPrompt:focus {
  outline: 1px solid var(--el-color-primary)
}

.batchHeader {
  display: flex;
  gap: 8px;
  justify-content: space-between
}

.batchHeader select {
  min-width: 0;
  background: var(--el-fill-color);
  color: var(--el-text-color-primary);
  border: 1px solid var(--el-border-color);
  border-radius: 6px;
  font-size: 12px
}

.imageCandidates {
  display: flex;
  gap: 8px;
  max-width: 100%;
  overflow-x: auto;
  overscroll-behavior-inline: contain;
  scroll-snap-type: x proximity;
  padding: 2px 2px 7px;
  scrollbar-width: thin
}

.imageCandidates:focus-visible {
  outline: 2px solid var(--el-color-primary);
  outline-offset: 2px
}

.candidate {
  flex: 0 0 156px;
  min-width: 0;
  border: 1px solid var(--el-border-color);
  border-radius: 8px;
  overflow: hidden;
  background: var(--el-fill-color-light);
  scroll-snap-align: start
}

.imageCandidates.single .candidate {
  flex: 1 1 100%
}

.candidate .el-image {
  display: block;
  width: 100%;
  height: 130px;
  cursor: zoom-in
}

.single .el-image {
  height: 220px
}

.candidateActions {
  display: grid;
  grid-template-columns:repeat(2, minmax(0, 1fr));
  gap: 2px 0;
  padding: 4px 3px
}

.candidateActions button, .candidateActions a, .textAction {
  padding: 3px;
  border: 0;
  background: none;
  color: var(--el-color-primary);
  text-decoration: none;
  font: inherit;
  font-size: 11px;
  cursor: pointer
}

.candidateActions button, .candidateActions a {
  white-space: nowrap;
  text-align: center
}

.textAction:disabled {
  opacity: .5;
  cursor: default
}

.emptyResults {
  min-height: 140px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  background: var(--el-fill-color-light);
  border-radius: 8px;
  color: var(--el-text-color-secondary);
  font-size: 12px
}

.legacyImage {
  max-width: 100%;
  max-height: 280px;
  object-fit: contain
}

.jobMessage {
  margin: 0;
  line-height: 1.6;
  font-size: 11px;
  color: var(--el-text-color-secondary);
  white-space: pre-wrap;
  overflow-wrap: anywhere
}

.nodeFooter {
  display: flex;
  justify-content: flex-end;
  align-items: center;
  gap: 12px
}

.imageMediaCard {
  position: relative;
  overflow: hidden;
  background: #111720
}

.imageMediaCard > img {
  display: block;
  width: auto;
  height: auto;
  max-width: min(100%, 160px);
  max-height: min(48vh, 130px);
  object-fit: contain
}

.imageStackPreview {
  position: relative;
  display: block;
  box-sizing: border-box;
  width: fit-content;
  max-width: 100%;
  padding: 0 10px 10px 0
}

.imageStackSheet {
  position: absolute;
  inset: 0 10px 10px 0;
  z-index: calc(var(--stack-index) + 1);
  overflow: hidden;
  border: 1px solid #ffffffbb;
  border-radius: 10px;
  background: #f5f5f3;
  box-shadow: 0 7px 18px #0004;
  transform: translate(calc((2 - var(--stack-index)) * 7px), calc((2 - var(--stack-index)) * 5px));
  transition: transform .16s ease;
  pointer-events: none
}

.imageStackSheet.front {
  position: relative;
  inset: auto;
  display: block;
  width: fit-content;
  max-width: 100%;
  transform: none
}

.imageStackSheet img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: contain
}

.imageStackSheet.front img {
  width: auto;
  height: auto;
  max-width: min(100%, 160px);
  max-height: min(48vh, 130px)
}

.imageBatchTrigger {
  position: absolute;
  z-index: 4;
  top: 7px;
  right: 7px;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-height: 30px;
  padding: 0 9px;
  border: 1px solid #ffffff27;
  border-radius: 7px;
  background: #171a1dcc;
  color: #fff;
  font: inherit;
  font-size: 11px;
  cursor: pointer;
  backdrop-filter: blur(8px)
}

.imageBatchTrigger:hover, .imageBatchTrigger:focus-visible {
  background: #171a1df2;
  outline: 2px solid #ffffff9c;
  outline-offset: 2px
}

.imageMediaCard.hasBatch :deep(.el-image) {
  pointer-events: none
}

.imageEmpty {
  display: grid;
  place-content: center;
  justify-items: center;
  gap: 8px;
  min-width: 180px;
  min-height: 118px;
  color: var(--el-text-color-secondary);
  font-size: 11px
}

.imageMediaCard.working {
  background: linear-gradient(110deg, #151a21, #263447, #151a21);
  background-size: 200% 100%;
  animation: imageShimmer 1.6s linear infinite
}

.imageMediaCard.failed {
  outline: 1px solid var(--el-color-danger)
}

.imageTime {
  position: absolute;
  top: 7px;
  left: 7px;
  z-index: 2;
  max-width: calc(100% - 14px);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  padding: 3px 7px;
  border-radius: 6px;
  background: #080c11dd;
  color: #f0f5fa;
  font-size: 10px;
  opacity: 0;
  pointer-events: none
}

.imageMediaCard:hover .imageTime, .imageMediaCard:focus-within .imageTime, .imageTime.always {
  opacity: 1
}

.candidateStrip {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  display: flex;
  gap: 5px;
  overflow: auto;
  padding: 5px;
  background: #080c11aa
}

.candidateStrip button {
  flex: 0 0 42px;
  height: 34px;
  padding: 0;
  border: 1px solid #ffffff44;
  border-radius: 4px;
  overflow: hidden;
  background: #111;
  cursor: pointer
}

.candidateStrip button.active {
  border: 2px solid var(--el-color-primary)
}

.candidateStrip img {
  width: 100%;
  height: 100%;
  object-fit: cover
}

.imageResultDetails {
  display: grid;
  gap: 12px
}

.imageResultDetails .imageCandidates {
  flex-wrap: wrap
}

.imageResultDetails .candidate {
  flex-basis: 145px
}

.composerSend {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px
}

.composerSend > span {
  margin-right: auto;
  min-width: 0;
  color: var(--el-text-color-secondary);
  font-size: 11px
}

.composerReferences {
  display: grid;
  gap: 6px
}

.composerReferences > strong {
  font-size: 11px
}

:global(.imageBatchGallery.el-dialog) {
  max-width: calc(100vw - 32px);
  margin-bottom: 0;
  border-radius: 12px;
  overflow: hidden
}

:global(.imageBatchGallery .el-dialog__body) {
  padding: 0 14px 14px
}

.imageBatchGalleryGrid {
  display: grid;
  grid-template-columns:repeat(2, minmax(0, 1fr));
  gap: 8px;
  max-height: 74vh;
  overflow: auto;
  padding: 1px
}

.imageBatchGalleryGrid.single {
  grid-template-columns:minmax(0, 1fr)
}

.imageBatchGalleryGrid.three .imageBatchGalleryItem:last-child {
  grid-column: 1/-1;
  width: calc(50% - 4px);
  justify-self: center
}

.imageBatchGalleryItem {
  position: relative;
  min-width: 0;
  aspect-ratio: var(--gallery-ratio, 16 / 9);
  overflow: hidden;
  border: 1px solid var(--el-border-color);
  border-radius: 9px;
  background: #f4f4f2
}

.imageBatchGalleryItem > img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: contain
}

.imageBatchGalleryActions {
  position: absolute;
  top: 7px;
  right: 7px;
  display: flex;
  gap: 5px;
  opacity: 1
}

.imageBatchGalleryActions a, .imageBatchGalleryActions button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  min-height: 34px;
  padding: 0 9px;
  border: 1px solid #ffffff2e;
  border-radius: 7px;
  background: #191c20df;
  color: #fff;
  text-decoration: none;
  font: inherit;
  font-size: 11px;
  cursor: pointer;
  backdrop-filter: blur(8px)
}

.imageBatchGalleryActions [aria-pressed="true"] {
  background: var(--el-color-primary);
  color: #fff
}

.imageBatchGalleryActions a:hover, .imageBatchGalleryActions button:hover {
  background: #191c20f5
}

@media (max-width: 620px) {
  .imageBatchGalleryGrid {
    grid-template-columns:minmax(0, 1fr)
  }

  .imageBatchGalleryGrid.three .imageBatchGalleryItem:last-child {
    grid-column: auto;
    width: auto
  }

  .imageBatchGalleryActions {
    opacity: 1
  }

  .imageBatchGalleryActions a, .imageBatchGalleryActions button {
    min-height: 40px
  }
}

@keyframes imageShimmer {
  to {
    background-position: -200% 0
  }
}
</style>
