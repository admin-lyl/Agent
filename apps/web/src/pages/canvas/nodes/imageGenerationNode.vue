<template>
  <nodeSkeleton :id="id" :data="data" :selected="selected" node-type="imageGeneration" :detail="!running && data.status === 'done' && visibleResult && !visibleResult.complete ? '本批数量不符' : statusText[data.status ?? 'idle']" :status-timing="currentTiming" :status-timing-status="currentTimingStatus">
    <div class="generationBody nodrag nowheel" @pointerdown.stop @dblclick.stop @wheel.stop>
      <textarea v-model="prompt" class="genPrompt" placeholder="描述画面主体、场景与风格…" aria-label="图片生成提示词" :disabled="running" />
      <small v-if="connectedPrompt">同时使用上游文本「{{ connectedPrompt.sourceLabel }}」</small>
      <inputReferences :id="id" :data="data" :adapter="adapter" :model-key="selectedModel?.modelKey" :disabled="running" />
      <small v-if="data.imageEdit">{{ data.imageEdit.mode === 'expand' ? '扩图' : '局部重绘' }} · 已保存编辑区域，使用 GPT 图片模型 <button type="button" class="textAction" :disabled="running" @click="data.imageEdit = undefined">移除编辑区域</button></small>
      <label v-if="adapter === 'comfyui-checkpoint-image' && hasImages" class="strengthControl">变化强度 {{ Number(data.params?.denoise ?? 0.65).toFixed(2) }}<input type="range" min="0.05" max="0.95" step="0.05" :value="data.params?.denoise ?? 0.65" :disabled="running" aria-label="图生图变化强度" @input="data.params = { ...data.params, denoise: Number(($event.target as HTMLInputElement).value) }" /><small>数值越低，保留原图越多</small></label>
      <imageSettings v-model:model-id="model" v-model:params="params" :models="imageModels" :disabled="running" />
      <button v-if="!imageModels.length" class="textAction" type="button" @click="openModelSetup('image')">配置图片模型</button>
      <div v-if="batches.length" class="batchHeader">
        <select v-model="selectedBatchId" aria-label="图片历史批次"><option v-for="(batch, index) in batches" :key="batch.jobId" :value="batch.jobId">第 {{ batches.length - index }} 批 · {{ batch.assets.length }}{{ resultForBatch(batch).complete ? '' : '/' + resultForBatch(batch).requestedCount }} 张{{ resultForBatch(batch).complete ? '' : terminal.includes(batch.status) ? ' · 待补齐' : ' · 生成中' }}</option></select>
        <button type="button" class="textAction" :disabled="running" @click="reuseBatch">使用本批提示词</button>
      </div>
      <div v-if="visibleBatch?.assets.length" class="imageCandidates" :class="{ single: visibleBatch.assets.length === 1 }">
        <article v-for="asset in visibleBatch.assets" :key="asset.assetId" class="candidate" :class="{ adopted: data.selectedImageAssetId === asset.assetId }" draggable="true" @dragstart.stop="dragCandidate($event, asset)">
          <generationTime :timing="visibleBatch" :status="visibleBatch.status === 'succeeded' ? 'succeeded' : terminal.includes(visibleBatch.status) ? 'stopped' : 'running'"><el-image :src="asset.url" fit="contain" :preview-src-list="visibleBatch.assets.map(a => a.url)" :initial-index="visibleBatch.assets.indexOf(asset)" preview-teleported hide-on-click-modal /></generationTime>
          <div class="candidateActions">
            <button type="button" @click="selectOutput(asset)">{{ data.selectedImageAssetId === asset.assetId ? "当前输出" : "设为输出" }}</button>
            <button type="button" @click="actions?.adoptImage(id, visibleBatch!, asset)">采用</button>
            <button type="button" @click="actions?.adoptImage(id, visibleBatch!, asset, true)">转视频</button>
            <a :href="asset.url + '&download=true'" download>下载</a>
          </div>
        </article>
      </div>
      <img v-else-if="data.url" class="legacyImage" :src="data.url" alt="生成结果" />
      <div v-else class="emptyResults"><IconWand :size="25" /><span>{{ running ? '正在生成，可在此等待结果' : '生成结果会显示在这里' }}</span></div>
      <p class="jobMessage" :class="{ countWarning: showBatchResult && visibleResult && !visibleResult.complete }" role="status">{{ showBatchResult && visibleBatch ? visibleResult?.message || `已生成 ${visibleBatch.assets.length} 张图片，点击图片可放大预览` : data.message || '设置参数后生成图片，旧批次会保留' }}</p>
      <div class="nodeFooter">
        <button v-if="canStopTracking" type="button" class="textAction" :disabled="stopping" @click="stopTracking">{{ stopping ? '正在停止…' : '停止跟踪' }}</button>
        <el-button v-if="visibleBatch?.canCompleteImages" type="primary" :disabled="running || stopping || restoring" @click.stop="completeBatch">补齐剩余 {{ resultForBatch(visibleBatch).requestedCount - visibleBatch.assets.length }} 张</el-button>
        <el-button type="primary" :disabled="running || stopping || restoring" @click.stop="generate">{{ restoring ? '正在恢复…' : running ? '正在生成…' : resumable ? '继续查询 / 提交' : batches.length ? '再生成一批' : '生成图片' }}</el-button>
      </div>
    </div>
  </nodeSkeleton>
</template>

<script setup lang="ts">
import { computed, inject, onBeforeUnmount, onMounted, ref } from 'vue';
import generationTime from '../../../components/generationTime.vue';
import type { GenerationTiming } from '../../../../../../shared/generationTiming';
import { useVueFlow } from '@vue-flow/core';
import { ElMessage, ElMessageBox } from 'element-plus';
import { IconWand } from '@tabler/icons-vue';
import { imageCapability, imageParamsError, normalizeImageParams, type ImageParams } from '../../../../../../shared/imageGeneration';
import { imageResultInfo } from '../../../../../../shared/imageResults';
import { statusText, type H3NodeData } from '../nodeSpecs';
import nodeSkeleton from '../nodeSkeleton.vue';
import imageSettings from '../../home/imageSettings.vue';
import { getModelDefaults, listModels, submitImageJob, readMediaJob, cancelMediaJob, completeImageBatch, readImageHistory, type ImageBatch, type MediaJob, type ModelRecord } from '../../workspace/workspaceApi';
import { resolveConnectedPrompt } from '../connectedInputs';
import { canvasInputs, generationInputs, referenceError } from '../../../../../../shared/canvasInputs';
import inputReferences from '../components/inputReferences.vue';
import { canvasNodeActionsKey } from '../canvasContext';
import { openModelSetup } from '../../../lib/modelSetup';
const props = defineProps<{ id: string; data: H3NodeData; selected?: boolean }>();
const flow = useVueFlow();
const hasImages = computed(() => canvasInputs(flow.getNodes.value, flow.getEdges.value, props.id).some(item => item.kind === 'image'));
const actions = inject(canvasNodeActionsKey);
const running = ref(false), stopping = ref(false), restoring = ref(true);
const imageModels = ref<ModelRecord[]>([]);
const batches = ref<ImageBatch[]>(props.data.imageBatches || []);
const selectedBatchId = ref(batches.value[0]?.jobId || '');
const visibleBatch = computed(() => batches.value.find(b => b.jobId === selectedBatchId.value) || batches.value[0]);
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
function selectOutput(asset: ImageBatch['assets'][number]) {
  props.data.selectedImageAssetId = asset.assetId; props.data.url = asset.url;
}
function dragCandidate(event: DragEvent, asset: ImageBatch['assets'][number]) {
  if (!visibleBatch.value || !event.dataTransfer) return;
  event.dataTransfer.setData('application/h3-image-result', JSON.stringify({ sourceId: props.id, jobId: visibleBatch.value.jobId, assetId: asset.assetId }));
  event.dataTransfer.effectAllowed = 'copy';
}
function resultForBatch(batch: ImageBatch) {
  return batch.imageResult || imageResultInfo(Number(batch.effectiveParams?.count ?? batch.params?.count ?? 1), batch.assets.length, batch.assets.length);
}
const visibleResult = computed(() => visibleBatch.value ? resultForBatch(visibleBatch.value) : undefined);
const showBatchResult = computed(() => !running.value && props.data.status === 'done' && !!visibleBatch.value);
const resumable = computed(() => !!props.data.clientRequestId && !terminal.includes(props.data.jobStatus || ''));
const canStopTracking = computed(() => !!props.data.jobId && !['succeeded', 'failed', 'cancelled', 'detached'].includes(props.data.jobStatus || ''));
let disposed = false;
let polling = 0;
const connectedPrompt = computed(() => resolveConnectedPrompt(flow.getNodes.value, flow.getEdges.value, props.id));
const prompt = computed({ get: () => props.data.prompt ?? '', set: (value: string) => { props.data.prompt = value; } });
const selectedModel = computed(() => imageModels.value.find(item => item.id === model.value));
const adapter = computed(() => selectedModel.value?.routes.find(route => route.taskType === 'image' && route.enabled)?.adapterType || '');
const model = computed({ get: () => props.data.modelId || '', set: (value: string) => { props.data.modelId = value; props.data.model = value; } });
const params = computed<ImageParams>({
  get: () => ({ ratio: String(props.data.params?.ratio || '1:1'), resolution: String(props.data.params?.resolution || 'standard'), count: Number(props.data.params?.count || 1), background: String(props.data.params?.background || 'auto') }),
  set: value => { props.data.params = { ...props.data.params, ...value }; },
});
async function loadModels() {
  const [models, defaults] = await Promise.all([listModels('image', true), getModelDefaults()]);
  if (disposed) return;
  imageModels.value = models;
  if (!model.value && defaults.image) { model.value = defaults.image; params.value = normalizeImageParams(imageCapability(models.find(m => m.id === model.value)), params.value); }
}
function applyJob(job: MediaJob) {
  currentAppliedTiming.value = { createdAt: job.createdAt, runStartedAt: job.runStartedAt, elapsedMs: job.elapsedMs, finishedAt: job.finishedAt };
  props.data.jobId = job.jobId; props.data.jobStatus = job.status; props.data.clientRequestId = job.clientRequestId;
  if (job.assets.length || job.status === 'succeeded') {
    const batch = job as ImageBatch;
    const index = batches.value.findIndex(b => b.jobId === job.jobId);
    if (index < 0) batches.value.unshift(batch); else batches.value.splice(index, 1, batch);
    selectedBatchId.value = job.jobId;
    props.data.imageBatches = batches.value;
    if (!props.data.selectedImageAssetId && job.assets[0]) selectOutput(job.assets[0]); props.data.resultAssets = job.assets;
  }
  if (job.status === 'succeeded') {
    props.data.status = job.assets.length ? 'done' : 'failed';
    props.data.message = job.imageResult?.message || (job.assets.length ? `已生成 ${job.assets.length} 张图片，点击图片可放大预览` : '任务完成但没有返回图片');
    props.data.imagePendingInput = undefined;
  } else if (terminal.includes(job.status)) {
    props.data.status = 'failed'; props.data.message = job.error || (job.status === 'detached' ? '已停止跟踪' : '图片生成失败');
    if (job.status !== 'submission_unknown') props.data.imagePendingInput = undefined;
  } else {
    props.data.status = 'running';
    props.data.message = job.error || (job.imageProgress ? `已生成 ${job.imageProgress.completed}/${job.imageProgress.total} 张，${job.status === 'materializing' ? '正在保存图片' : '正在生成第 ' + Math.min(job.imageProgress.completed + 1, job.imageProgress.total) + ' 张'}…` : ({ submitting: '正在提交图片任务…', materializing: '正在保存图片…', output_pending: '图片已生成，正在重试保存…' }[job.status] || '正在生成图片…'));
  }
  return terminal.includes(job.status);
}
async function poll(job: MediaJob) {
  const token = ++polling; const start = Date.now();
  running.value = true;
  try {
    while (!disposed && token === polling) {
      if (applyJob(job)) break;
      if (Date.now() - start > 20 * 60_000) { props.data.message = '等待较久，稍后可继续查询同一任务'; break; }
      await new Promise(resolve => setTimeout(resolve, 1600));
      if (disposed || token !== polling) break;
      try { job = await readMediaJob(job.jobId); }
      catch (error) { props.data.message = error instanceof Error ? error.message : '连接中断，可继续查询'; break; }
    }
  } finally { if (token === polling) running.value = false; }
}
async function history() { return readImageHistory(props.data.projectId!, props.data.canvasId!, props.id); }
onMounted(async () => {
  try {
    await loadModels();
    if (props.data.projectId && props.data.canvasId) {
      const jobs = await history();
      if (disposed) return;
      const complete = jobs.filter(j => j.status === 'succeeded' || j.assets.length > 0);
      if (complete.length) { batches.value = complete; props.data.imageBatches = complete; selectedBatchId.value = complete[0].jobId; }
      const latest = jobs[0];
      // A saved new request may not have reached the server. Do not erase it
      // with an older completed batch while recovering the canvas.
      if (latest && (!resumable.value || latest.clientRequestId === props.data.clientRequestId)) {
        restoring.value = false; await poll(latest);
      } else if (resumable.value) props.data.message = '尚未找到本次提交，可点击继续查询 / 提交恢复同一请求';
    }
  } catch (error) { props.data.message = error instanceof Error ? error.message : '恢复图片任务失败，可重试'; }
  finally { restoring.value = false; }
  if (!disposed) window.addEventListener('model-settings-changed', reloadModels);
});
function reloadModels() { void loadModels().catch(error => ElMessage.error(error.message)); }
onBeforeUnmount(() => { disposed = true; polling++; window.removeEventListener('model-settings-changed', reloadModels); });
function reuseBatch() {
  const batch = visibleBatch.value; if (!batch) return;
  prompt.value = batch.prompt; model.value = batch.modelId; props.data.params = { ...batch.params };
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
  } catch (error) { ElMessage.error(error instanceof Error ? error.message : '补齐图片失败'); }
  finally { running.value = false; }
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
      if (found) { await poll(found); return; }
    }
    let input = resumable.value ? props.data.imagePendingInput : undefined;
    if (!input) {
      const resolved = generationInputs(flow.getNodes.value, flow.getEdges.value, props.id, prompt.value);
      if (!resolved.prompt) throw new Error('请先填写图片提示词');
      const referenceIssue = referenceError(adapter.value, selectedModel.value?.modelKey || '', 'image', resolved.images.length);
      if (referenceIssue) throw new Error(referenceIssue);
      if (resolved.mask && (adapter.value !== 'openai-images' || !/^gpt-image/i.test(selectedModel.value?.modelKey || ''))) throw new Error('局部编辑需要支持蒙版的 GPT 图片模型，请更换模型');
      if (!model.value) { openModelSetup('image'); return; }
      const error = imageParamsError(imageCapability(imageModels.value.find(m => m.id === model.value)), params.value);
      if (error) throw new Error(error);
      input = { clientRequestId: resumable.value ? props.data.clientRequestId : crypto.randomUUID(), taskType: 'image', modelId: model.value, projectId: props.data.projectId, canvasId: props.data.canvasId, nodeId: props.id, prompt: prompt.value.trim() || ' ', useCanvasInputs: true, params: { ...props.data.params, ...params.value } };
    }
    props.data.imagePendingInput = input; props.data.clientRequestId = String(input.clientRequestId);
    currentAppliedTiming.value = undefined;
    props.data.jobId = undefined; props.data.jobStatus = 'submitting'; props.data.status = 'running'; props.data.message = '正在提交图片任务…';
    if (!actions || !await actions.flushSave()) throw new Error('画布保存失败，尚未提交生成，请重试');
    const job = await submitImageJob(input);
    if (!disposed) await poll(job);
  } catch (error) {
    props.data.message = error instanceof Error ? error.message : '图片生成失败';
    // Retain input and request ID on network errors, including a lost response.
    const status = (error as { status?: number }).status;
    if (status && status >= 400 && status < 500 && status !== 409) { props.data.jobStatus = 'failed'; props.data.status = 'failed'; props.data.imagePendingInput = undefined; }
    ElMessage.error(props.data.message);
  } finally { running.value = false; }
}
async function stopTracking() {
  if (!props.data.jobId || stopping.value) return;
  const accepted = await ElMessageBox.confirm('远端任务可能仍会执行或计费。停止跟踪后保留已有结果，确认停止跟踪？', '停止跟踪图片任务', { confirmButtonText: '停止跟踪', cancelButtonText: '继续等待' }).then(() => true, () => false);
  if (!accepted) return;
  stopping.value = true;
  try { const job = await cancelMediaJob(props.data.jobId); polling++; running.value = false; applyJob(job); }
  catch (error) { ElMessage.error(error instanceof Error ? error.message : '停止跟踪失败'); }
  finally { stopping.value = false; }
}
</script>

<style scoped>
.strengthControl{display:flex;flex-wrap:wrap;align-items:center;gap:7px;font-size:11px}.strengthControl small{color:var(--el-text-color-secondary)}
.candidate.adopted{border-color:var(--el-color-primary);box-shadow:0 0 0 1px var(--el-color-primary)}
.jobMessage.countWarning{padding:9px 10px;border:1px solid #836533;border-radius:8px;background:#372d1c;color:#ffd08b}
.generationBody{display:flex;flex-direction:column;gap:10px}.genPrompt{box-sizing:border-box;width:100%;min-height:90px;max-height:260px;resize:vertical;padding:9px;border:1px solid var(--el-border-color);border-radius:8px;background:var(--el-fill-color-light);color:var(--el-text-color-primary);font:inherit;font-size:12px;line-height:1.7}.genPrompt:focus{outline:1px solid var(--el-color-primary)}.batchHeader{display:flex;gap:8px;justify-content:space-between}.batchHeader select{min-width:0;background:var(--el-fill-color);color:var(--el-text-color-primary);border:1px solid var(--el-border-color);border-radius:6px;font-size:12px}.imageCandidates{display:grid;grid-template-columns:1fr 1fr;gap:9px}.imageCandidates.single{grid-template-columns:1fr}.candidate{min-width:0;border:1px solid var(--el-border-color);border-radius:8px;overflow:hidden;background:var(--el-fill-color-light)}.candidate .el-image{display:block;width:100%;height:150px;cursor:zoom-in}.single .el-image{height:250px}.candidateActions{display:flex;justify-content:space-around;gap:3px;padding:8px 3px}.candidateActions button,.candidateActions a,.textAction{padding:3px;border:0;background:none;color:var(--el-color-primary);text-decoration:none;font:inherit;font-size:11px;cursor:pointer}.textAction:disabled{opacity:.5;cursor:default}.emptyResults{min-height:140px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;background:var(--el-fill-color-light);border-radius:8px;color:var(--el-text-color-secondary);font-size:12px}.legacyImage{max-width:100%;max-height:280px;object-fit:contain}.jobMessage{margin:0;line-height:1.6;font-size:11px;color:var(--el-text-color-secondary);white-space:pre-wrap;overflow-wrap:anywhere}.nodeFooter{display:flex;justify-content:flex-end;align-items:center;gap:12px}
</style>
