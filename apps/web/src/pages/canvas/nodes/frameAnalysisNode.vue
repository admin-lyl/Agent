<template>
  <nodeSkeleton
      :id="id"
      :data="data"
      :selected="selected"
      node-type="frameAnalysis"
      :detail="points.length ? `${points.length} 个镜头` : data.message || ''">
    <div class="analysisBody">
      <p v-if="!points.length" class="analysisEmpty">{{ data.message || '运行「逐帧拉片」后显示镜头切换时间线' }}</p>
      <ol v-else class="analysisList">
        <li v-for="(point, index) in points" :key="index" class="analysisItem">
          <img v-if="point.frameUrl" :src="point.frameUrl" :alt="point.label" class="analysisThumb"/>
          <span v-else class="analysisIndex">{{ index + 1 }}</span>
          <span class="analysisTime">{{ formatTime(point.time) }}</span>
          <span class="analysisLabel">{{ point.label }}</span>
          <el-button text size="small" :disabled="!!data.mediaToolRunning" @click="actions?.extractFrameAt?.(id, point.time)">截取画面</el-button>
        </li>
      </ol>
      <div v-if="points.length" class="analysisAiBar">
        <el-button text size="small" :loading="!!data.mediaToolRunning && aiRequested" :disabled="!!data.mediaToolRunning || !frames.length" @click="openAiDialog">AI 分析</el-button>
        <small>{{ frames.length ? `${frames.length} 张关键帧` : '暂无关键帧' }}</small>
      </div>
      <div v-if="data.aiAnalysis" class="aiResult">
        <p class="aiSummary">{{ data.aiAnalysis.summary || 'AI 分析结果' }}</p>
        <ul v-if="data.aiAnalysis.shots.length" class="aiShots">
          <li v-for="(shot, index) in data.aiAnalysis.shots" :key="index">
            <span v-if="shot.time !== undefined" class="analysisTime">{{ formatTime(shot.time) }}</span>
            <span>{{ shot.description }}</span>
            <small v-if="shot.camera || shot.text">{{ [shot.camera, shot.text].filter(Boolean).join(' · ') }}</small>
          </li>
        </ul>
        <small class="aiModel">模型：{{ data.aiAnalysis.modelName }}</small>
      </div>
    </div>
    <el-dialog v-model="aiOpen" title="AI 拉片分析" width="min(460px, calc(100vw - 32px))" append-to-body>
      <div class="aiDialog">
        <p class="aiHint">将发送 {{ frames.length }} 张关键帧到所选文本模型进行画面理解，仅在点击开始后调用模型。</p>
        <el-select v-model="modelId" class="aiModelSelect" placeholder="选择文本模型" :disabled="running" @visible-change="(visible: boolean) => visible && loadModels()">
          <el-option v-for="item in models" :key="item.id" :value="item.id" :label="item.displayName"/>
        </el-select>
        <el-button v-if="!models.length" text @click="openModelSetup('text')">配置模型</el-button>
        <el-input v-model="prompt" type="textarea" :rows="2" placeholder="补充分析要求（可选）" :disabled="running"/>
        <p v-if="error" class="aiError" role="alert">{{ error }}</p>
      </div>
      <template #footer>
        <el-button @click="aiOpen = false">取消</el-button>
        <el-button type="primary" :loading="running" :disabled="!modelId || running" @click="runAi">开始分析</el-button>
      </template>
    </el-dialog>
  </nodeSkeleton>
</template>

<script setup lang="ts">
import {computed, inject, onBeforeUnmount, onMounted, ref} from "vue";
import {ElMessage} from "element-plus";
import {listModels, type ModelRecord} from "../../../api/workspace";
import {openModelSetup} from "../../../lib/modelSetup";
import type {H3NodeData} from "../nodeSpecs";
import {canvasNodeActionsKey} from "../canvasContext";
import nodeSkeleton from "../nodeSkeleton.vue";

const props = defineProps<{ id: string; data: H3NodeData; selected?: boolean }>();
const actions = inject(canvasNodeActionsKey, undefined);
const points = computed(() => props.data.analysisPoints ?? []);
const frames = computed(() => points.value.filter(point => point.frameUrl));
const running = computed(() => !!props.data.mediaToolRunning);
const aiOpen = ref(false), aiRequested = ref(false), modelId = ref(""), prompt = ref(""), error = ref("");
const models = ref<ModelRecord[]>([]);
let disposed = false;

async function loadModels() {
  try {
    const items = await listModels('text', true);
    if (disposed) return;
    models.value = items.filter(item => item.routes.some(route => route.taskType === 'text' && route.enabled && ['openai-chat', 'anthropic-messages'].includes(route.adapterType)));
    if (!modelId.value && models.value.length === 1) modelId.value = models.value[0]!.id;
  } catch (e) {
    if (!disposed) error.value = e instanceof Error ? e.message : '模型读取失败';
  }
}

function openAiDialog() {
  error.value = '';
  aiOpen.value = true;
  void loadModels();
}

async function runAi() {
  if (!modelId.value || running.value) return;
  error.value = '';
  aiRequested.value = true;
  try {
    const ok = await actions?.describeFrames?.(props.id, {modelId: modelId.value, prompt: prompt.value.trim() || undefined});
    if (ok) aiOpen.value = false;
    else if (!disposed) error.value = 'AI 分析失败，请检查模型是否支持图片理解或更换模型';
  } catch (e) {
    if (!disposed) error.value = e instanceof Error ? e.message : 'AI 分析失败';
  } finally {
    aiRequested.value = false;
  }
}

function formatTime(seconds: number) {
  const value = Math.max(0, Number(seconds) || 0);
  const minutes = Math.floor(value / 60);
  const rest = value - minutes * 60;
  return `${String(minutes).padStart(2, "0")}:${rest.toFixed(1).padStart(4, "0")}`;
}

onMounted(() => {
  window.addEventListener('model-settings-changed', loadModels);
});
onBeforeUnmount(() => {
  disposed = true;
  window.removeEventListener('model-settings-changed', loadModels);
});
</script>

<style scoped>
.analysisBody {
  min-height: 64px;
  max-height: 320px;
  overflow: auto;
}

.analysisEmpty {
  margin: 0;
  color: var(--el-text-color-secondary);
  font-size: 11px;
  line-height: 1.6;
}

.analysisList {
  display: grid;
  gap: 3px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.analysisItem {
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 30px;
  font-size: 11px;
}

.analysisThumb {
  width: 48px;
  height: 28px;
  flex: none;
  border-radius: 5px;
  background: var(--el-fill-color);
  object-fit: cover;
}

.analysisIndex {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: var(--el-fill-color);
  color: var(--el-text-color-secondary);
  font-size: 10px;
}

.analysisTime {
  font-variant-numeric: tabular-nums;
  color: var(--el-color-primary);
}

.analysisLabel {
  flex: 1;
  color: var(--el-text-color-regular);
}

.analysisItem :deep(.el-button),
.analysisAiBar :deep(.el-button) {
  margin: 0;
  padding: 0 4px;
  font-size: 11px;
}

.analysisAiBar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: 6px;
  padding-top: 6px;
  border-top: 1px solid var(--el-border-color-lighter);
}

.analysisAiBar small {
  color: var(--el-text-color-secondary);
  font-size: 10px;
}

.aiResult {
  margin-top: 8px;
  padding: 8px;
  border-radius: 8px;
  background: var(--el-fill-color-lighter);
  font-size: 11px;
  line-height: 1.55;
}

.aiSummary {
  margin: 0 0 6px;
  color: var(--el-text-color-regular);
  white-space: pre-wrap;
}

.aiShots {
  display: grid;
  gap: 4px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.aiShots li {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 6px;
  color: var(--el-text-color-regular);
}

.aiShots small {
  width: 100%;
  color: var(--el-text-color-secondary);
  font-size: 10px;
}

.aiModel {
  display: block;
  margin-top: 6px;
  color: var(--el-text-color-placeholder);
  font-size: 10px;
}

.aiDialog {
  display: grid;
  gap: 10px;
}

.aiHint {
  margin: 0;
  color: var(--el-text-color-secondary);
  font-size: 12px;
  line-height: 1.6;
}

.aiModelSelect {
  width: 100%;
}

.aiDialog :deep(.el-button) {
  justify-self: start;
  margin: 0;
}

.aiError {
  margin: 0;
  color: var(--el-color-danger);
  font-size: 12px;
  line-height: 1.5;
}
</style>
