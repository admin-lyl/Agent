<template>
  <nodeSkeleton
    :id="id"
    :data="data"
    :selected="selected"
    node-type="imageGeneration"
    :detail="statusText[data.status ?? 'idle']">
    <div class="generationBody">
      <textarea
        v-model="prompt"
        class="genPrompt nodrag nowheel"
        placeholder="描述画面主体、场景与风格…"
        aria-label="图片生成提示词"
        :disabled="Boolean(connectedPrompt)"
        @pointerdown.stop
        @dblclick.stop
        @wheel.stop />
      <div v-if="connectedPrompt" class="inputHint">提示词来自「{{ connectedPrompt.sourceLabel }}」节点{{ connectedPrompt.text.trim() ? '' : '，请先填写文本' }}</div>
      <div class="paramRow">
        <el-select v-model="model" size="small" class="paramSelect" aria-label="图片模型">
          <el-option v-for="item in imageModels" :key="item.id" :label="`${item.providerName || ''} · ${item.displayName}`" :value="item.id" />
        </el-select>
        <el-select v-model="ratio" size="small" class="paramSelect" aria-label="画面比例">
          <el-option label="16:9" value="16:9" />
          <el-option label="9:16" value="9:16" />
          <el-option label="1:1" value="1:1" />
          <el-option label="4:3" value="4:3" />
        </el-select>
      </div>
      <el-button v-if="!imageModels.length" size="small" text @click.stop="openModelSetup('image')">配置图片模型</el-button>
      <div class="resultArea" :class="{ empty: !data.url }">
        <img v-if="data.url" :src="data.url" alt="生成结果" draggable="false" />
        <template v-else>
          <IconWand :size="20" aria-hidden="true" />
          <span>生成结果会显示在这里</span>
        </template>
      </div>
    </div>
    <div class="nodeFooter">
      <span class="footerHint">{{ data.message || '输入提示词后生成图片' }}</span>
      <el-button v-if="canStopTracking" size="small" :loading="stopping" @click.stop="stopTracking">停止跟踪</el-button>
      <el-button type="primary" size="small" :loading="data.status === 'running'" @click.stop="generate">生成</el-button>
    </div>
  </nodeSkeleton>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { useVueFlow } from "@vue-flow/core";
import { ElMessage, ElMessageBox } from "element-plus";
import { IconWand } from "@tabler/icons-vue";
import { statusText, type H3NodeData } from "../nodeSpecs";
import nodeSkeleton from "../nodeSkeleton.vue";
import { getModelDefaults, listModels, submitMediaJob, readMediaJob, cancelMediaJob, type MediaJob, type ModelRecord } from "../../workspace/workspaceApi";
import { resolveConnectedPrompt } from "../connectedInputs";
import { openModelSetup } from "../../../lib/modelSetup";

const props = defineProps<{ id: string; data: H3NodeData; selected?: boolean }>();
const flow = useVueFlow();
const running = ref(false);
const stopping = ref(false);
const canStopTracking = computed(() => !!props.data.jobId && props.data.status !== "done" && !["succeeded", "failed", "cancelled", "detached"].includes(props.data.jobStatus || ""));
const imageModels = ref<ModelRecord[]>([]);
let disposed = false;
onBeforeUnmount(() => { disposed = true; window.removeEventListener("model-settings-changed", loadModels); });
function loadModels() {
  void Promise.all([listModels("image", true), getModelDefaults()]).then(([items, defaults]) => { if (disposed) return; imageModels.value = items; if (!props.data.modelId) props.data.modelId = defaults.image; }).catch(() => undefined);
}
onMounted(() => {
  loadModels();
  window.addEventListener("model-settings-changed", loadModels);
  if (props.data.status === "running" && props.data.jobId) void resume();
});
const connectedPrompt = computed(() => resolveConnectedPrompt(flow.getNodes.value, flow.getEdges.value, props.id));
const prompt = computed({
  get: () => connectedPrompt.value?.text ?? props.data.prompt ?? "",
  set: (value: string) => { if (!connectedPrompt.value) props.data.prompt = value; },
});
const model = computed({
  get: () => props.data.modelId || "",
  set: (value: string) => { props.data.modelId = value; props.data.model = value; },
});
const ratio = computed({
  get: () => String(props.data.params?.ratio ?? "16:9"),
  set: (value: string) => { props.data.params = { ...props.data.params, ratio: value }; },
});

function applyJob(job: MediaJob) {
  props.data.jobId = job.jobId;
  props.data.jobStatus = job.status;
  if (job.status === "succeeded") {
    const asset = job.assets[0];
    if (!asset) throw new Error("任务已完成，但没有返回图片");
    props.data.url = asset.url; props.data.resultAssets = job.assets; props.data.status = "done"; props.data.message = "图片生成完成";
    return true;
  }
  if (["failed", "submission_unknown", "detached", "cancelled"].includes(job.status)) {
    props.data.status = "failed"; props.data.message = job.error || "图片任务失败"; return true;
  }
  props.data.status = "running"; props.data.message = job.status === "materializing" ? "正在保存图片…" : "所选模型正在生成图片…";
  return false;
}
async function poll(job: MediaJob) {
  const started = Date.now();
  while (!disposed && !applyJob(job)) {
    if (Date.now() - started > 20 * 60_000) throw new Error("等待超过 20 分钟，可稍后点击生成按钮继续查询");
    await new Promise((resolve) => setTimeout(resolve, 1800));
    job = await readMediaJob(job.jobId);
  }
}
async function resume() {
  if (!props.data.jobId || running.value) return;
  running.value = true;
  try { await poll(await readMediaJob(props.data.jobId)); }
  catch (error) { props.data.message = error instanceof Error ? error.message : "查询图片任务失败"; ElMessage.warning(props.data.message); }
  finally { running.value = false; }
}
async function generate() {
  if (running.value || stopping.value) return;
  if (props.data.jobStatus === "submission_unknown") return void ElMessage.warning("上次提交结果尚未确认，请先核对远端任务；需要放弃该任务时可停止跟踪");
  if (props.data.status === "running" && props.data.jobId) return resume();
  if (!prompt.value.trim()) return void ElMessage.warning("请先填写图片提示词");
  if (!model.value) { openModelSetup("image"); return; }
  if (!imageModels.value.some(item => item.id === model.value)) return void ElMessage.warning("所选图片模型不可用，请重新选择或配置模型");
  if (!props.data.projectId || !props.data.canvasId) return void ElMessage.warning("请先保存当前项目画布");
  running.value = true;
  props.data.status = "running";
  props.data.message = "正在提交图片任务…";
  props.data.jobId = undefined;
  props.data.jobStatus = "submitting";
  props.data.clientRequestId = crypto.randomUUID();
  try {
    const job = await submitMediaJob({ clientRequestId: props.data.clientRequestId, taskType: "image", modelId: model.value, projectId: props.data.projectId, canvasId: props.data.canvasId, nodeId: props.id, prompt: prompt.value.trim(), params: { ...props.data.params, ratio: ratio.value } });
    props.data.jobId = job.jobId;
    await poll(job);
  } catch (error) {
    props.data.status = "failed";
    props.data.message = error instanceof Error ? error.message : "图片生成失败";
    ElMessage.error(props.data.message);
  } finally {
    running.value = false;
  }
}

async function stopTracking() {
  if (!props.data.jobId || stopping.value) return;
  const accepted = await ElMessageBox.confirm("停止跟踪后可退出应用；远端图片任务可能仍会执行或计费。确认停止跟踪？", "停止跟踪图片任务", { confirmButtonText: "停止跟踪", cancelButtonText: "继续等待", type: "warning" }).then(() => true, () => false);
  if (!accepted) return;
  stopping.value = true;
  try { applyJob(await cancelMediaJob(props.data.jobId)); }
  catch (error) { ElMessage.error(error instanceof Error ? error.message : "停止跟踪失败"); }
  finally { stopping.value = false; }
}
</script>

<style scoped>
.generationBody {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.genPrompt {
  box-sizing: border-box;
  width: 100%;
  min-height: 64px;
  max-height: 180px;
  padding: 6px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: var(--el-border-radius-small);
  outline: none;
  background: var(--el-fill-color-lighter);
  color: var(--el-text-color-primary);
  font: inherit;
  font-size: 12px;
  line-height: 1.6;
  resize: vertical;
}

.genPrompt:focus {
  border-color: var(--el-color-primary);
}

.genPrompt:disabled {
  cursor: not-allowed;
  opacity: 0.72;
}

.inputHint {
  color: var(--el-color-primary);
  font-size: 10px;
  line-height: 1.5;
}

.genPrompt::placeholder {
  color: var(--el-text-color-placeholder);
}

.paramRow {
  display: flex;
  gap: 6px;
}

.paramSelect {
  flex: 1;
  min-width: 0;
}

.resultArea {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 96px;
  padding: 8px;
  border-radius: var(--el-border-radius-small);
  background: var(--el-fill-color-lighter);
  color: var(--el-text-color-secondary);
  font-size: 11px;
}

.resultArea img {
  display: block;
  width: 100%;
  max-height: 260px;
  object-fit: contain;
}

.nodeFooter {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-top: 6px;
  color: var(--el-text-color-secondary);
  font-size: 11px;
}

.footerHint {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
