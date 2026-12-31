<template>
  <nodeSkeleton
      :id="id"
      :data="data"
      :selected="selected"
      node-type="videoGeneration" media-bleed media-adaptive
      :detail="data.shotId ? `分镜任务 · ${statusText[data.status ?? 'idle']}` : statusText[data.status ?? 'idle']"
      :status-timing="currentTiming" :status-timing-status="currentTimingStatus">
    <div class="mediaCard" :class="{ mediaRunning: data.status === 'running', mediaFailed: data.status === 'failed' }">
      <videoResultPreview v-if="data.url" :source-url="data.url" :project-id="data.projectId" label="当前采用的视频结果"
                          :active="!!selected"/>
      <div v-else class="mediaCardEmpty">
        <IconMovie :size="26" aria-hidden="true"/>
        <span>{{ data.status === 'running' ? '正在生成视频…' : '生成的视频会显示在这里' }}</span></div>
      <span v-if="mediaTimingLabel" class="mediaTiming"
            :class="{ always: data.status === 'running' }">{{ mediaTimingLabel }}</span>
      <span v-if="reviewVersion" class="mediaVersion">{{
          'V' + (versions.indexOf(reviewVersion) + 1) + ' · ' + (reviewVersion.params.duration || duration) + ' 秒'
        }}</span>
    </div>
    <template #top>
      <videoFramePreview v-if="data.url && data.projectId" :project-id="data.projectId" :source-url="data.url"
                         :canvas-id="data.canvasId" :node-id="id" :before-rework="beforeRework"
                         :label="reviewLabel" :reference-url="reviewVersion?.referenceImageUrl"
                         :reference-known="!!reviewVersion" @open="nodeVideo?.pause()"/>
    </template>
    <template #bottom>
      <section class="generationPanel">
        <div v-if="data.promptSyncStatus === 'stale'" class="staleNotice" role="status">
          脚本已更新，提示词待同步。请在“历史与详情”中选择同步或保留当前提示词。
        </div>
        <div v-if="data.reviewReworkRunning" class="staleNotice" role="status">正在按审片意见重做，当前仍播放原选片。
        </div>
        <div v-if="frameReferenceWarning" class="referenceWarning" role="status">{{ frameReferenceWarning }}</div>
        <creativePresets/>
        <inputReferences :id="id" :data="data" :adapter="adapter" :model-key="selectedModel?.modelKey"
                         :route-params="selectedRoute?.params" video :disabled="running"/>
        <section class="editSection primaryEdit">
          <promptEditor :id="id" v-model="prompt" label="视频生成提示词" :disabled="running"
                        placeholder="描述画面动作、镜头和风格，输入 @ 引用图片" @submit="generate"/>
          <div class="promptFooter">
              <el-select v-model="model" size="small" class="paramSelect modelSelect" aria-label="视频模型" :disabled="running">
                <el-option v-for="item in videoModels" :key="item.id"
                           :label="`${item.providerName || ''} · ${item.displayName}`" :value="item.id"/>
              </el-select>
            <el-popover placement="top-start" trigger="click" width="320" :disabled="running">
              <template #reference>
                <el-button text class="videoSettingsSummary" :disabled="running" aria-label="视频生成设置">{{ ratio }} · {{ resolution }} · {{ duration }}秒⌃</el-button>
              </template>
              <div class="videoSettingsPanel" @pointerdown.stop @wheel.stop>

              <el-select v-model="ratio" size="small" class="paramSelect" aria-label="请求画面比例">
                <el-option v-for="value in videoRatios" :key="value" :label="value" :value="value"/>
              </el-select>
              <el-select v-model="resolution" size="small" class="paramSelect resolutionSelect" aria-label="视频分辨率"
                         :title="selectedResolution?.detail || '接入模型后确认可用档位'">
                <el-option v-for="item in resolutionChoices" :key="item.id" :value="item.id"
                           :disabled="!!model && !item.supported" :title="item.detail"
                           :label="!model || item.supported ? item.label : `${item.label} · ${adapter === 'comfyui-h3-video' && item.detail.includes('像素预算') ? '超出预算' : '不支持'}`"/>
              </el-select>
              <el-input-number v-model="duration" size="small" class="paramSelect" aria-label="视频时长"
                               :min="isH3Public ? 3 : isSiliconFlow ? 5 : 0.1"
                               :max="isSiliconFlow || isH3Public ? 15 : 120"
                               :step="isSiliconFlow || isH3Public ? 1 : 0.1"/>
              <el-select v-model="fps" size="small" class="paramSelect" aria-label="帧率">
                <el-option :value="24" label="24 fps"/>
              </el-select>

              </div>
            </el-popover>
            <el-button type="primary" circle class="sendButton" :aria-label="sendLabel" :title="sendLabel"
                       :loading="running"
                       :disabled="data.taskControlRunning || data.reviewReworkRunning || data.productionManaged || data.promptSyncStatus === 'stale' || data.referenceLockPending || snapshotUnavailable"
                       @click.stop="generate">↑
            </el-button>
          </div>
        </section>
        <p v-if="data.status === 'failed' || data.jobStatus === 'submission_unknown'" class="promptError" role="alert">{{ footerStatus }}</p>
      </section>
    </template>
    <template #detail>
      <section class="generationPanel">
        <details v-if="data.script" class="scriptReference">
            <summary>对应分镜脚本{{ data.promptSyncStatus === 'stale' ? ' · 待同步' : '' }}</summary>
            <p>{{ data.script }}</p>
            <div v-if="data.promptSyncStatus === 'stale'" class="syncActions">
              <el-button size="small" type="primary" plain @click.stop="syncScript">按脚本同步</el-button>
              <el-button size="small" @click.stop="keepPrompt">保留当前提示词</el-button>
            </div>
          </details>
        <details class="editSection referenceSection">
          <summary>引用与构图{{ firstFrame ? ` · ${firstFrame.name}` : '' }}</summary>
          <small v-if="adapter" class="promptSourceHint">{{ videoInputs.description }}</small>
          <small v-else class="promptSourceHint">选择视频模型后查看支持的输入。</small>
          <div v-if="firstFrame" class="frameReference"><img :src="firstFrame.url" alt="视频首帧参考"
                                                             @load="snapshotUnavailable = false"
                                                             @error="snapshotUnavailable = true"/><span><strong>本次生成的首帧 · {{
              firstFrameStatusText
            }}</strong><small>{{ firstFrame.name }}<template
              v-if="referenceSourceDescription"> · 来源：{{ referenceSourceDescription }}</template></small></span></div>
          <videoFraming v-model="framing" :ratio="ratio" :image-url="firstFrame?.url"
                        :disabled="running || data.productionManaged"/>
          <div v-if="followsFirstFrame" class="promptSourceHint cloudFrameHint">
            供应商按首帧确定比例，提交前将按上方目标处理首尾帧；返回视频仍以实测为准。
          </div>
          <div v-if="connectedImageSource || tailFrameCandidate || !liveReference" class="referenceActions">
            <el-button v-if="connectedImageSource" size="small" :loading="lockingReference"
                       @click.stop="lockCurrentImage">固定当前首帧
            </el-button>
            <el-button v-if="tailFrameCandidate" size="small" type="primary" plain :loading="lockingReference"
                       @click.stop="lockTailFrameCandidate">
              {{ data.visualContinuity === 'tailFrame' ? '重新锁定此尾帧' : '使用上一镜尾帧候选' }}
            </el-button>
            <el-button v-if="!liveReference" size="small" text type="danger" @click.stop="clearReference">清除锁定
            </el-button>
          </div>
          <div v-if="data.tailFrameUrl || data.tailFrameError" class="tailFrameStatus">
            <img v-if="data.tailFrameUrl" :src="data.tailFrameUrl" alt="本镜头尾帧候选"/>
            <span><strong>{{
                data.tailFrameUrl ? '本镜头尾帧候选已生成' : '尾帧候选暂不可用'
              }}</strong><small>{{
                data.tailFrameError || '可供下一镜确认，不会自动替换下一镜已锁定的首帧。'
              }}</small></span>
          </div>
        </details>
        <details
            v-if="data.continuityNotes || data.startState || data.endState || data.subtitle || data.overlayText || data.narration || data.audioCue || data.transition || data.screenText"
            class="editSection">
          <summary>分镜连续性与文字</summary>
          <div v-if="data.continuityNotes" class="continuityReference"><strong>连续性约束已启用</strong><span>{{
              data.continuityNotes
            }}</span><small>{{ firstFrame ? firstFrameStatusText : '仅文字连续性' }}</small></div>
          <div class="storyboardDetails">
            <div v-if="data.startState || data.endState" class="continuityStates">
              <span><b>{{ data.continuityFrom ? '承接上一镜头结束' : '开始状态' }}</b>{{ data.startState }}</span>
              <span><b>本镜头结束</b>{{ data.endState }}</span>
            </div>
            <div v-if="data.subtitle" class="shotNarration subtitle"><strong>字幕</strong>
              <p>{{ data.subtitle }}</p></div>
            <div v-if="data.overlayText" class="shotNarration overlayText"><strong>后期叠加文案</strong>
              <p>{{ data.overlayText }}</p></div>
            <div v-if="data.narration" class="shotNarration"><strong>{{ data.voiceType || '旁白' }}<span
                v-if="data.narrationRole">（{{ data.narrationRole }}）</span></strong>
              <p>{{ data.narration }}</p></div>
            <div v-if="data.audioCue" class="shotNarration audioCue"><strong>音效 / 配音提示</strong>
              <p>{{ data.audioCue }}</p></div>
            <div v-if="data.transition" class="shotNarration transition"><strong>转场</strong>
              <p>{{ data.transition }}</p></div>
            <div v-if="data.screenText" class="shotNarration screenText"><strong>画面内文字</strong>
              <p>{{ data.screenText }}</p></div>
          </div>
        </details>
        <el-button v-if="!videoModels.length" size="small" text @click.stop="openModelSetup('video')">配置视频模型
        </el-button>
        <footer class="nodeFooter panelFooter">
          <span class="footerHint" :title="data.message || connectionHint">{{
              data.referenceLockPending ? '正在复制首帧快照，请稍候…' : footerStatus
            }}</span>
          <details v-if="longError" class="errorDetails nodrag nopan" @pointerdown.stop>
            <summary>查看详情</summary>
            <p>{{ data.message }}</p></details>
          <el-button v-if="canStopTracking" size="small" :loading="stopping" @click.stop="stopTracking">停止跟踪
          </el-button>
        </footer>
          <div v-if="adapter === 'comfyui-h3-video'" class="promptSourceHint">{{ selectedResolution?.detail }}。1080p
            及以上超出当前工作流推荐像素预算。
          </div>

        <div v-if="data.url" class="resultArea">
          <videoMedia ref="nodeVideo" :src="data.url" :metadata="reviewVersion?.metadata"
                      :generation-duration="Number(reviewVersion?.params.duration || duration)"
                      :request-ratio="String(reviewVersion?.params.ratio || data.params?.ratio || '')"
                      :keep-duration="data.targetDuration || duration" :delivery="data.deliveryOutput"
                      :first-frame-info="reviewVersion?.firstFrameInfo || data.firstFrameInfo" :fit-mode="data.videoFit"
                      compact @metadata="rememberMetadata"/>
        </div>
        <section v-if="versions.length" class="versionPicker nodrag nopan" aria-label="生成版本">
          <label :for="'drawer-version-' + id">采用版本</label>
          <el-select :id="'drawer-version-' + id" :model-value="data.selectedVideoVersionId || reviewVersion?.id"
                     :disabled="data.taskControlRunning || data.productionManaged || running" size="small"
                     @change="selectVersion">
            <el-option v-for="(version, index) in versions" :key="version.id" :value="version.id"
                       :label="'V' + (index + 1) + (version.id === data.selectedVideoVersionId ? ' · 当前' : '')"/>
          </el-select>
          <el-button v-if="data.shotId" size="small"
                     :disabled="running || data.productionManaged || data.promptSyncStatus === 'stale'"
                     @click.stop="regenerateVersion">生成新版本
          </el-button>
        </section>
        <details class="editSection">
          <summary>最终提交提示词</summary>
          <pre class="effectivePromptText">{{ effectivePromptPreview }}</pre>
        </details>
        <details v-if="data.message">
          <summary>任务详情</summary>
          <p>{{ data.message }}</p></details>
        <canvasAssetBinding :id="id" :data="data" :running="running"/>
      </section>
    </template>
    <canvasGenerationPreview ref="generationPreview"/>
  </nodeSkeleton>
</template>

<script setup lang="ts">
import {computed, inject, onBeforeUnmount, onMounted, ref, watch} from "vue";
import {useVueFlow} from "@vue-flow/core";
import {ElMessage, ElMessageBox} from "element-plus";
import {userFacingApiError} from "../../../lib/apiErrors";
import {snapshotImageReference} from "../../../api/canvas";
import {
  clearFrameReference,
  frameReferenceHealth,
  lockFrameReference,
  type FrameReferenceSource
} from "../frameReferences";
import {IconMovie} from "@tabler/icons-vue";
import {statusText, type H3NodeData} from "../nodeSpecs";
import type {VideoVersion} from "../nodeSpecs";
import nodeSkeleton from "../nodeSkeleton.vue";
import videoResultPreview from '../components/videoResultPreview.vue';
import type {GenerationTiming} from "@h3-video/shared/generationTiming";
import {generationPreciseDurationLabel} from '@h3-video/shared/generationTiming';
import videoFramePreview from "../../../components/media/videoFramePreview.vue";
import videoMedia from '../../../components/media/videoMedia.vue';
import videoFraming from '../../../components/media/videoFraming.vue';
import type {MediaMetadata, FirstFrameInfo, VideoFraming} from '@h3-video/shared/videoPresentation';
import {productionContextKey} from "../productionContext";
import {canvasNodeActionsKey} from "../canvasContext";
import {invalidateShotTailFrame, selectShotVideoVersion} from "../shotEditing";
import {resolveConnectedPrompt} from "../connectedInputs";
import {canvasInputs, generationInputs, referenceError, videoInputCapability} from "@h3-video/shared/canvasInputs";
import inputReferences from "../components/inputReferences.vue";
import promptEditor from '../components/promptEditor.vue';
import {usePromptReferenceSync, usePromptTextReferenceSync} from '../usePromptReferenceSync';
import creativePresets from '../components/creativePresets.vue';
import {getModelDefaults, listModels, cancelMediaJob, probeProvider, type ModelRecord} from "../../../api/workspace";
import {openModelSetup} from "../../../lib/modelSetup";
import canvasGenerationPreview from '../components/canvasGenerationPreview.vue';
import canvasAssetBinding from '../components/canvasAssetBinding.vue';
import {
  defaultVideoResolution,
  supportedVideoResolution,
  videoResolutionChoices,
  videoResolutionError
} from '@h3-video/shared/resolutionProfiles';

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
const generationPreview = ref<InstanceType<typeof canvasGenerationPreview>>();
const stopping = ref(false);
const observedTiming = ref<GenerationTiming>();
const observedTimingStatus = ref<'running' | 'succeeded' | 'stopped'>('running');
const failedReworkTiming = computed(() => {
  if (props.data.status !== 'done' || !['failed', 'cancelled', 'detached', 'submission_unknown'].includes(props.data.reworkStatus || '')) return undefined;
  const attempt = props.data.reworkTiming;
  const job = props.data.jobTiming;
  const latestJobAt = job?.runStartedAt ?? job?.finishedAt ?? 0;
  return attempt?.finishedAt && attempt.finishedAt > latestJobAt ? attempt : undefined;
});
const currentTiming = computed(() => {
  if (props.data.reviewReworkRunning) return props.data.reworkTiming;
  if (failedReworkTiming.value) return failedReworkTiming.value;
  if (props.data.jobTiming) return props.data.jobTiming;
  if (props.data.productionManaged) return undefined;
  if (props.data.jobId) return observedTiming.value;
  return props.data.status === 'running' ? undefined : reviewVersion.value;
});
const currentTimingStatus = computed(() => props.data.reviewReworkRunning ? 'running'
    : failedReworkTiming.value ? 'stopped'
        : props.data.jobStatus ? props.data.jobStatus === 'succeeded' ? 'succeeded'
                : ['failed', 'cancelled', 'detached', 'submission_unknown'].includes(props.data.jobStatus) ? 'stopped' : 'running'
            : props.data.jobTiming ? props.data.status === 'done' ? 'succeeded' : props.data.status === 'failed' ? 'stopped' : 'running'
                : observedTimingStatus.value);
const mediaTimingLabel = computed(() => {
  if (props.data.status === 'running' || props.data.reviewReworkRunning) return generationPreciseDurationLabel(currentTiming.value, 'running', badgeNow.value) || '正在生成';
  if (props.data.status === 'failed') return props.data.message || '生成失败';
  return generationPreciseDurationLabel(reviewVersion.value, 'succeeded', badgeNow.value) || (props.data.url ? '用时未记录' : undefined);
});
const canStopTracking = computed(() => !!props.data.jobId && !props.data.productionManaged && props.data.status !== "done" && !["succeeded", "failed", "cancelled", "detached"].includes(props.data.jobStatus || ""));
const flow = useVueFlow();
const production = inject(productionContextKey, undefined);
const canvasActions = inject(canvasNodeActionsKey, undefined);

async function beforeRework() {
  if (props.data.taskControlRunning || running.value || props.data.productionManaged || props.data.reviewReworkRunning || props.data.referenceLockPending) return false;
  return canvasActions ? canvasActions.flushSave() : true;
}

const running = ref(false);

const lockingReference = ref(false);
const snapshotUnavailable = ref(false);
const lifetime = new AbortController();
let disposed = false;
onBeforeUnmount(() => {
  disposed = true;
  lifetime.abort();
  window.removeEventListener("model-settings-changed", loadModels);
});
const connectionHint = ref("状态按所选视频模型检查");
const footerStatus = computed(() => {
  const message = props.data.message || connectionHint.value;
  if (props.data.status === 'failed' || props.data.jobStatus === 'submission_unknown') return message.length > 70 ? `${message.slice(0, 70)}…` : message;
  return message;
});
const sendLabel = computed(() => props.data.referenceLockPending ? '首帧锁定中' : props.data.productionManaged ? '后台管理' : props.data.status === 'running' ? '查询结果' : props.data.url ? '重新生成' : '生成视频');
const longError = computed(() => !!props.data.message && props.data.message.length > 70 && (props.data.status === 'failed' || props.data.jobStatus === 'submission_unknown'));
const videoModels = ref<ModelRecord[]>([]);

function loadModels() {
  void Promise.all([listModels("video", true), getModelDefaults()]).then(([items, defaults]) => {
    if (disposed) return;
    videoModels.value = items;
    if (!props.data.modelId) props.data.modelId = props.data.model === "minimax-h3-local" ? "local-h3-model" : props.data.model || defaults.video;
    const selected = items.find(item => item.id === props.data.modelId);
    if (selected?.providerName) connectionHint.value = `${selected.providerName} · ${selected.displayName}`;
    if (selected?.routes.some(route => route.taskType === "video" && route.adapterType === "comfyui-h3-video")) void updateHealth(selected);
  }).catch(() => undefined);
}

onMounted(() => {
  loadModels();
  window.addEventListener("model-settings-changed", loadModels);
  if (props.data.status === "running" && !props.data.productionManaged) void resume();
});

async function updateHealth(selected: ModelRecord) {
  try {
    const check = await probeProvider({
      providerId: selected.providerId,
      adapterType: "comfyui-h3-video",
      modelKey: selected.modelKey
    });
    if (props.data.modelId === selected.id) connectionHint.value = check.ready ? "MiniMax H3 已连接" : check.message || "本地 H3 尚未就绪";
  } catch {
    connectionHint.value = "无法连接项目后端";
  }
}

const connectedPrompt = computed(() => resolveConnectedPrompt(flow.getNodes.value, flow.getEdges.value, props.id));
const prompt = computed({
  get: () => props.data.videoPrompt ?? props.data.prompt ?? "",
  set: (value: string) => {
    props.data.videoPrompt = value;
    // effectiveVideoPrompt 仅保存当前界面预览；服务端提交任务时会用正式字段重新组装。
    props.data.effectiveVideoPrompt = buildEffectivePrompt(value.trim());
  },
});
usePromptReferenceSync(() => canvasInputs(flow.getNodes.value, flow.getEdges.value, props.id)
    .filter(item => item.kind === 'image').map(item => item.key), () => prompt.value, value => { prompt.value = value; });
usePromptTextReferenceSync(() => canvasInputs(flow.getNodes.value, flow.getEdges.value, props.id)
    .filter(item => item.kind === 'text').map(item => ({key: item.key, name: item.name})), () => prompt.value, value => { prompt.value = value; });
const connectedImageSource = computed<FrameReferenceSource | undefined>(() => {
  // Read live edges in their saved order even while a fixed snapshot is active.
  const liveNodes = flow.getNodes.value.map(node => node.id === props.id ? {
    ...node,
    data: {...node.data, referenceMode: 'live'}
  } : node);
  const first = canvasInputs(liveNodes, flow.getEdges.value, props.id).find(item => item.kind === 'image' && !item.fixed);
  const source = first ? flow.findNode(first.sourceId) : undefined;
  if (!source || !["image", "imageGeneration"].includes(source.type || "") || typeof source.data?.url !== "string" || !source.data.url.trim()) return undefined;
  return {
    type: "imageNode",
    nodeId: source.id,
    url: source.data.url.trim(),
    name: String(source.data.mediaName || source.data.label || "参考图片")
  };
});
const tailFrameCandidate = computed<FrameReferenceSource | undefined>(() => props.data.tailFrameCandidateUrl ? ({
  type: "tailFrame", url: props.data.tailFrameCandidateUrl,
  name: props.data.tailFrameCandidateName || `镜头 ${props.data.tailFrameCandidateFromShotNumber || ''} 尾帧候选`,
  shotId: props.data.tailFrameCandidateFromShotId,
}) : undefined);
const referenceHealth = computed(() => {
  const source = props.data.referenceSourceType === "tailFrame" ? tailFrameCandidate.value : connectedImageSource.value;
  return frameReferenceHealth(props.data, source);
});
const references = computed(() => canvasInputs(flow.getNodes.value, flow.getEdges.value, props.id));
const selectedModel = computed(() => videoModels.value.find(item => item.id === model.value));
const modelLabel = computed(() => selectedModel.value?.displayName || '选择模型');
const selectedRoute = computed(() => selectedModel.value?.routes.find(route => route.taskType === 'video' && route.enabled));
const adapter = computed(() => selectedRoute.value?.adapterType || '');
const videoInputs = computed(() => videoInputCapability(adapter.value, selectedRoute.value?.params));
const liveReference = computed(() => props.data.referenceMode === 'live' || !props.data.referenceImageUrl);
const firstFrame = computed(() => {
  const image = references.value.find(item => item.kind === 'image');
  return image?.url ? {url: image.url, name: image.name} : undefined;
});
const firstFrameStatusText = computed(() => liveReference.value ? '跟随上游当前图片' : snapshotUnavailable.value ? "锁定快照失效" : ({
  locked: "来源未变化",
  changed: "来源已变化 · 快照保持不变",
  missing: "来源已断开 · 快照仍有效",
  legacy: "旧版快照 · 来源未记录",
  none: "仅文字连续性",
}[referenceHealth.value]));
const referenceSourceDescription = computed(() => {
  if (props.data.referenceSourceType === "tailFrame") return `镜头 ${props.data.referenceImageSourceShotId || "上一镜"} 尾帧`;
  return props.data.referenceImageSourceName || props.data.referenceImageName || "";
});
const frameReferenceWarning = computed(() => {
  if (liveReference.value) return "";
  if (snapshotUnavailable.value) return "已锁定的首帧快照无法读取，请从当前图片来源或尾帧候选重新锁定后再生成。";
  if (referenceHealth.value === "changed") return "引用来源已变化。当前生成仍会使用原首帧快照；如需更新，请明确点击“更新首帧”。";
  if (referenceHealth.value === "missing") return "引用来源已断开或不可用。当前生成仍会使用原首帧快照。";
  if (referenceHealth.value === "legacy") return "这是旧版参考，来源无法追溯；它会保持原样，直到你手动更新或清除。";
  if (props.data.tailFrameCandidateError) return `上一镜尾帧候选不可用：${props.data.tailFrameCandidateError}`;
  return "";
});

async function lockSource(source?: FrameReferenceSource) {
  if (!source || lockingReference.value) return;
  lockingReference.value = true;
  props.data.referenceLockPending = true;
  try {
    const snapshotUrl = await snapshotImageReference(String(props.data.projectId || ""), String(props.data.canvasId || ""), props.id, source);
    const current = source.type === "imageNode" ? connectedImageSource.value : tailFrameCandidate.value;
    if (!current || current.url !== source.url || current.nodeId !== source.nodeId || current.shotId !== source.shotId) {
      ElMessage.warning("来源已变化，未替换当前首帧快照，请重新选择。");
      return;
    }
    lockFrameReference(props.data, snapshotUrl, source);
    props.data.referenceMode = 'fixed';
    snapshotUnavailable.value = false;
    ElMessage.success("已锁定新的首帧快照。");
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : "锁定首帧失败");
  } finally {
    lockingReference.value = false;
    props.data.referenceLockPending = false;
  }
}

function lockCurrentImage() {
  return lockSource(connectedImageSource.value);
}

function lockTailFrameCandidate() {
  return lockSource(tailFrameCandidate.value);
}

function clearReference() {
  clearFrameReference(props.data);
  props.data.referenceMode = 'live';
  snapshotUnavailable.value = false;
}

watch(() => firstFrame.value?.url, () => {
  snapshotUnavailable.value = false;
});
const effectivePromptPreview = computed(() => {
  const base = buildEffectivePrompt(prompt.value.trim());
  return [base, ...references.value.filter(item => item.kind === 'text' && item.text).map(item => `参考文本「${item.name}」：\n${item.text}`)].filter(Boolean).join('\n\n');
});

function syncScript() {
  const shotNode = flow.getNodes.value.find((node) => node.type === "storyboardShot" && node.data?.shotId === props.data.shotId);
  const latestScript = String(shotNode?.data?.script || props.data.script || "").trim();
  if (!latestScript) return;
  props.data.script = latestScript;
  prompt.value = latestScript;
  props.data.videoPrompt = prompt.value;
  props.data.promptSyncStatus = "synced";
  ElMessage.success("已将镜头脚本同步到视频提示词。");
}

function keepPrompt() {
  const shotNode = flow.getNodes.value.find((node) => node.type === "storyboardShot" && node.data?.shotId === props.data.shotId);
  props.data.script = String(shotNode?.data?.script || props.data.script || "");
  props.data.storyBeat = String(shotNode?.data?.storyBeat || props.data.storyBeat || props.data.script || "");
  props.data.action = String(shotNode?.data?.action || props.data.action || props.data.script || "");
  props.data.endState = String(shotNode?.data?.endState || props.data.endState || "");
  props.data.promptSyncStatus = "synced";
  ElMessage.success("已保留当前视频提示词。");
}

const model = computed({
  get: () => props.data.modelId || props.data.model || "",
  set: (value: string) => {
    props.data.modelId = value;
    props.data.model = value;
  },
});
const isSiliconFlow = computed(() => videoModels.value.find(item => item.id === model.value)?.routes.some(route => route.taskType === "video" && route.adapterType === "siliconflow-video") ?? false);
const resolutionChoices = computed(() => videoResolutionChoices(selectedModel.value, ratio.value));
const selectedResolution = computed(() => resolutionChoices.value.find(item => item.id === resolution.value));
const isH3Public = computed(() => adapter.value === 'h3-public-video');
const videoRatios = computed(() => isH3Public.value ? ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'] : ['16:9', '9:16', '1:1']);
const followsFirstFrame = computed(() => isSiliconFlow.value && !!firstFrame.value);
const resolution = computed({
  get: () => String(props.data.params?.resolution || defaultVideoResolution(selectedModel.value)),
  set: (value: string) => setParam("resolution", value),
});
const ratio = computed({
  get: () => videoRatios.value.includes(String(props.data.params?.ratio)) ? String(props.data.params?.ratio) : "16:9",
  set: (value: string) => setParam("ratio", value),
});
watch([model, ratio, videoModels], () => {
  if (!model.value || !selectedModel.value || resolutionChoices.value.some(item => item.id === resolution.value && item.supported)) return;
  const fallback = supportedVideoResolution(selectedModel.value, resolution.value, ratio.value);
  setParam('resolution', fallback);
  ElMessage.info(`当前模型不支持原目标分辨率，已切换为${resolutionChoices.value.find(item => item.id === fallback)?.label || fallback}`);
}, {deep: true});
const duration = computed({
  get: () => Number(props.data.params?.duration || props.data.targetDuration || 5),
  set: (value: number) => {
    setParam("duration", value);
    props.data.modelDuration = value;
  },
});
const fps = computed({
  get: () => 24,
  set: (value: number) => setParam("fps", value),
});
const versions = computed(() => props.data.videoVersions ?? []);
const nodeVideo = ref<InstanceType<typeof videoMedia>>();
const framing = computed<VideoFraming>({
  get: () => ({
    fitMode: props.data.videoFit || 'cover',
    cropX: props.data.cropX ?? 0.5,
    cropY: props.data.cropY ?? 0.5
  }),
  set: value => {
    props.data.videoFit = value.fitMode;
    props.data.cropX = value.cropX;
    props.data.cropY = value.cropY;
  }
});

function rememberMetadata(metadata: MediaMetadata) {
  if (reviewVersion.value) reviewVersion.value.metadata = metadata;
  props.data.mediaMetadata = metadata;
}

// A node's editable reference may already belong to the next take. Review only the saved version.
const reviewVersion = computed(() => versions.value.find(version => version.id === props.data.selectedVideoVersionId && version.url === props.data.url)
    ?? versions.value.find(version => version.url === props.data.url));
const reviewLabel = computed(() => `${props.data.label || '视频'}${reviewVersion.value ? ' · V' + (versions.value.indexOf(reviewVersion.value) + 1) : ''}`);

function selectVersion(id: string) {
  if (props.data.taskControlRunning || props.data.productionManaged || running.value) return;
  if (props.data.shotId) selectShotVideoVersion(flow.getNodes.value, props.data.shotId, id);
  else {
    const version = versions.value.find(item => item.id === id);
    if (version) Object.assign(props.data, {
      selectedVideoVersionId: id,
      url: version.url,
      promptId: version.promptId,
      status: 'done'
    });
  }
}

async function regenerateVersion() {
  if (props.data.assetIds?.length || props.data.characterLooks?.length) return generate();
  if (!production || !props.data.shotId || props.data.reviewReworkRunning) return;
  try {
    await production.regenerate(props.data.shotId);
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : "生成新版本失败");
  }
}

function setParam(key: string, value: string | number) {
  props.data.params = {...props.data.params, [key]: value};
}

type Job = {
  createdAt?: number;
  runStartedAt?: number;
  elapsedMs?: number;
  finishedAt?: number;
  prompt?: string;
  modelId?: string;
  effectiveParams?: Record<string, unknown>;
  firstFrameInfo?: FirstFrameInfo;
  inputReferences?: { firstFrame?: { url: string }; lastFrame?: { url: string } };
  taskControlled?: boolean;
  jobId: string;
  status: string;
  assets?: Array<{ url: string; metadata?: MediaMetadata }>;
  remoteJobId?: string;
  error?: string;
};

function buildEffectivePrompt(basePrompt: string) {
  const bible = props.data.storyBible;
  return bible ? [
    "故事主线：" + bible.premise,
    "人物统一设定：" + bible.characters,
    "场景统一设定：" + bible.setting,
    "视觉统一规则：" + bible.visualRules,
    "本镜头剧情推进：" + (props.data.storyBeat || props.data.script || basePrompt),
    "镜头开始状态：" + (props.data.startState || ""),
    "本镜头动作：" + (props.data.action || props.data.script || basePrompt),
    "镜头结束状态：" + (props.data.endState || ""),
    props.data.continuityNotes || "",
    props.data.screenText ? "画面内必须准确显示的文字：" + props.data.screenText.replace(/\n/g, " / ") : "",
    props.data.overlayText ? "请为后期叠加文案预留安全区域，不要在视频画面中直接生成这些文字：" + props.data.overlayText.replace(/\n/g, " / ") : "",
    props.data.audioCue ? "声音设计提示（后期音轨）：" + props.data.audioCue : "",
    props.data.transition ? "剪辑转场交接点：" + props.data.transition : "",
    props.data.camera ? "运镜：" + props.data.camera : "",
    "生成内容：" + basePrompt,
  ].filter(Boolean).join("。") + "。" : basePrompt;
}

function input() {
  const basePrompt = prompt.value.trim();
  const effectivePrompt = buildEffectivePrompt(basePrompt);
  if (!connectedPrompt.value) props.data.prompt = basePrompt;
  props.data.effectiveVideoPrompt = effectivePrompt;
  props.data.videoFit ||= 'cover';
  return {
    prompt: basePrompt || " ",
    projectId: props.data.projectId,
    ratio: ratio.value,
    duration: duration.value,
    fps: fps.value,
    params: {
      ...props.data.params,
      ratio: ratio.value,
      duration: duration.value,
      fps: fps.value,
      resolution: resolution.value
    },
    useCanvasInputs: true,
    firstFrame: firstFrame.value,
    ...(firstFrame.value ? {firstFrameFraming: framing.value} : {}),
    continuity: {
      storyBible: props.data.storyBible,
      storyBeat: props.data.storyBeat,
      startState: props.data.startState,
      action: props.data.action,
      endState: props.data.endState,
      continuityNotes: props.data.continuityNotes,
      screenText: props.data.screenText,
      overlayText: props.data.overlayText,
      audioCue: props.data.audioCue,
      transition: props.data.transition,
      camera: props.data.camera,
    },
  };
}

function request(url: string, init?: RequestInit) {
  return fetch(url, {...init, signal: AbortSignal.any([lifetime.signal, AbortSignal.timeout(60_000)])});
}

async function readJob(response: Response): Promise<Job> {
  const payload = await response.json().catch(() => undefined) as {
    data?: Job;
    message?: string;
    errorCode?: string
  } | undefined;
  if (!response.ok || !payload?.data?.jobId) {
    const error = Object.assign(new Error(payload?.message || "请求失败（HTTP " + response.status + "）"), {
      status: response.status,
      errorCode: payload?.errorCode
    });
    throw error;
  }
  return payload.data;
}

function applyJob(job: Job) {
  if (job.taskControlled || props.data.jobId && props.data.jobId !== job.jobId) return true;
  observedTiming.value = {
    createdAt: job.createdAt,
    runStartedAt: job.runStartedAt,
    elapsedMs: job.elapsedMs,
    finishedAt: job.finishedAt
  };
  props.data.jobTiming = observedTiming.value;
  observedTimingStatus.value = job.status === 'succeeded' ? 'succeeded' : ['failed', 'cancelled', 'detached', 'submission_unknown'].includes(job.status) ? 'stopped' : 'running';
  props.data.jobId = job.jobId;
  props.data.jobStatus = job.status;
  if (job.status === "succeeded") {
    const url = job.assets?.find((item) => item.url)?.url;
    if (!url) throw new Error("任务已完成，但没有返回视频地址");
    props.data.url = url;
    props.data.status = "done";
    const snapshot = props.data.pendingVideoVersion;
    const version: VideoVersion = {
      id: job.jobId,
      url,
      createdAt: Date.now(),
      runStartedAt: job.runStartedAt,
      elapsedMs: job.elapsedMs,
      finishedAt: job.finishedAt,
      promptId: job.remoteJobId,
      metadata: job.assets?.find(item => item.url === url)?.metadata,
      firstFrameInfo: job.firstFrameInfo,
      prompt: snapshot?.prompt ?? prompt.value,
      effectivePrompt: job.prompt ?? snapshot?.effectivePrompt ?? effectivePromptPreview.value,
      model: job.modelId ?? snapshot?.model ?? model.value,
      params: Object.fromEntries(Object.entries(job.effectiveParams ?? snapshot?.params ?? {
        ratio: ratio.value,
        duration: duration.value,
        fps: fps.value
      }).filter((entry): entry is [string, string | number] => typeof entry[1] === 'string' || typeof entry[1] === 'number')),
      referenceImageUrl: job.inputReferences?.firstFrame?.url ?? snapshot?.referenceImageUrl,
      lastFrameImageUrl: job.inputReferences?.lastFrame?.url ?? snapshot?.lastFrameImageUrl,
      source: "single",
    };
    props.data.videoVersions = [...versions.value.filter((item) => item.id !== version.id && item.url !== version.url), version];
    props.data.selectedVideoVersionId = version.id;
    invalidateShotTailFrame(flow.getNodes.value, String(props.data.shotId || ""), "生成结果已变化，重新输出后会更新尾帧候选；已锁定的首帧保持不变");
    props.data.pendingVideoVersion = undefined;
    props.data.message = "所选视频模型生成完成";
    ElMessage.success("视频生成完成。");
    return true;
  }
  if (["failed", "submission_unknown", "detached", "cancelled"].includes(job.status)) {
    props.data.status = "failed";
    props.data.message = job.error || "所选视频模型任务执行失败";
    return true;
  }
  props.data.status = "running";
  props.data.message = job.status === "queued" || job.status === "submitting" ? "任务排队中…"
      : job.status === "running" ? "所选模型正在生成，完成后会自动显示视频…" : "正在保存或核对任务结果…";
  return false;
}

async function poll(job: Job) {
  const started = Date.now();
  let unknown = 0;
  while (!disposed && !applyJob(job)) {
    if (job.status !== "checking") unknown = 0;
    if (job.status === "checking" && ++unknown >= 6) {
      throw new Error("暂未找到此任务。点击「查询结果」重试；不会重新生成。");
    }
    if (Date.now() - started > 30 * 60_000) {
      throw new Error("等待已超过 30 分钟。点击「查询结果」继续检查任务。");
    }
    await new Promise((resolve) => setTimeout(resolve, 2000));
    if (disposed) return;
    job = await readJob(await request("/api/model/jobs/" + encodeURIComponent(job.jobId)));
  }
}

function paused(error: unknown) {
  if (disposed) return;
  const raw = error instanceof Error ? error.message : "连接中断，请点击「查询结果」重试。";
  props.data.message = userFacingApiError(error, "无法连接 H3-Video 后端，请确认服务仍在运行。") || raw;
  ElMessage.warning(props.data.message);
}

async function resume() {
  if (running.value) return;
  running.value = true;
  try {
    const response = props.data.jobId
        ? await request("/api/model/jobs/" + encodeURIComponent(props.data.jobId))
        : await request("/api/model/jobs", {
          method: "POST",
          headers: {"Content-Type": "application/json"},
          body: JSON.stringify(props.data.videoPendingInput || {
            ...input(),
            taskType: "video",
            modelId: model.value,
            canvasId: props.data.canvasId,
            nodeId: props.id,
            clientRequestId: props.data.clientRequestId || crypto.randomUUID()
          }),
        });
    if (response.status === 404 && !props.data.jobId) {
      props.data.status = "failed";
      props.data.message = "未找到旧任务记录；可以重新生成。";
      return;
    }
    await poll(await readJob(response));
  } catch (error) {
    paused(error);
  } finally {
    running.value = false;
  }
}

async function generate() {
  if (props.data.promptSyncStatus === 'stale') return;
  if (props.data.reviewReworkRunning || props.data.taskControlRunning) return;
  if (stopping.value) return;
  if (props.data.jobStatus === "submission_unknown") return void ElMessage.warning("上次提交结果尚未确认，请先核对远端任务；需要放弃该任务时可停止跟踪");
  if (snapshotUnavailable.value) {
    ElMessage.warning("锁定的首帧快照无法读取，请先更新或清除参考。");
    return;
  }
  if (props.data.referenceLockPending) {
    ElMessage.info("正在锁定首帧快照，请稍候。");
    return;
  }
  if (props.data.productionManaged) {
    ElMessage.info("此镜头由项目制作队列控制，请使用合并成片节点管理整部视频。");
    return;
  }
  if (running.value) return;
  if (props.data.status === "running") return resume();
  let resolved;
  try {
    resolved = generationInputs(flow.getNodes.value, flow.getEdges.value, props.id, prompt.value);
    const issue = referenceError(adapter.value, selectedModel.value?.modelKey || '', 'video', resolved.images.length, selectedRoute.value?.params);
    if (issue) throw new Error(issue);
  } catch (error) {
    ElMessage.warning((error as Error).message);
    return;
  }
  if (!resolved.prompt) {
    ElMessage.warning("请先填写视频提示词。");
    return;
  }
  if (!model.value) {
    openModelSetup("video");
    return;
  }
  if (!videoModels.value.some(item => item.id === model.value)) {
    ElMessage.warning("所选视频模型不可用，请重新选择或配置模型");
    return;
  }
  const resolutionError = videoResolutionError(selectedModel.value, resolution.value, ratio.value);
  if (resolutionError) {
    ElMessage.warning(resolutionError);
    return;
  }
  let previewSignature: string | undefined;
  if (props.data.assetIds?.length || props.data.characterLooks?.length || !props.data.productionManaged) {
    running.value = true;
    try {
      if (!canvasActions || !await canvasActions.flushSave()) throw new Error('画布尚未保存，无法核对实际输入');
      previewSignature = await generationPreview.value?.confirm({
        ...input(),
        taskType: 'video',
        modelId: model.value,
        canvasId: props.data.canvasId,
        nodeId: props.id,
        clientRequestId: crypto.randomUUID()
      });
      if (!previewSignature) return;
    } catch (error) {
      ElMessage.warning((error as Error).message);
      return;
    } finally {
      running.value = false;
    }
  }
  running.value = true;
  props.data.status = "running";
  props.data.model = model.value;
  props.data.promptId = undefined;
  props.data.jobId = undefined;
  props.data.jobTiming = undefined;
  observedTiming.value = undefined;
  props.data.jobStatus = "submitting";
  props.data.clientRequestId = crypto.randomUUID();
  try {
    props.data.message = "正在提交视频模型任务…";
    const submitted = input();
    props.data.pendingVideoVersion = {
      prompt: prompt.value.trim(),
      effectivePrompt: effectivePromptPreview.value,
      model: model.value,
      params: {...submitted.params},
      ...(firstFrame.value?.url ? {referenceImageUrl: firstFrame.value.url} : {}),
      lastFrameImageUrl: references.value.filter(item => item.kind === "image")[1]?.url,
    };
    props.data.videoPendingInput = {
      ...submitted,
      taskType: 'video',
      modelId: model.value,
      canvasId: props.data.canvasId,
      nodeId: props.id,
      clientRequestId: props.data.clientRequestId
    };
    if (previewSignature) props.data.videoPendingInput = {...props.data.videoPendingInput, previewSignature};
    if (!canvasActions || !await canvasActions.flushSave()) {
      props.data.status = 'failed';
      props.data.jobStatus = 'failed';
      throw new Error("画布保存失败，尚未提交生成");
    }
    const response = await request("/api/model/jobs", {
      method: "POST",
      headers: {"Content-Type": "application/json"},
      body: JSON.stringify(props.data.videoPendingInput),
    });
    if (!response.ok) props.data.status = "failed";
    const job = await readJob(response);
    props.data.jobId = job.jobId;
    props.data.promptId = job.remoteJobId;
    await poll(job);
  } catch (error) {
    if ((error as { status?: number; errorCode?: string }).status === 409 && (error as {
      errorCode?: string
    }).errorCode === 'PREVIEW_STALE') {
      props.data.status = props.data.url ? 'done' : 'failed';
      props.data.jobStatus = 'failed';
      props.data.clientRequestId = undefined;
      props.data.jobId = undefined;
      props.data.videoPendingInput = undefined;
      props.data.pendingVideoVersion = undefined;
    }
    paused(error);
  } finally {
    running.value = false;
  }
}

async function stopTracking() {
  if (!props.data.jobId || stopping.value || props.data.productionManaged) return;
  const accepted = await ElMessageBox.confirm("应用会尝试取消任务；若供应商无法取消，将停止跟踪，远端仍可能执行或计费。确认继续？", "停止跟踪视频任务", {
    confirmButtonText: "停止跟踪",
    cancelButtonText: "继续等待",
    type: "warning"
  }).then(() => true, () => false);
  if (!accepted) return;
  stopping.value = true;
  try {
    applyJob(await cancelMediaJob(props.data.jobId));
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : "停止跟踪失败");
  } finally {
    stopping.value = false;
  }
}
</script>

<style scoped>
.generationBody {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.summaryRow {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  color: var(--el-text-color-secondary);
  font-size: 10px;
}

.summaryRow span:first-child {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.summaryRow span:last-child {
  flex-shrink: 0;
  color: var(--el-color-primary);
}

.scriptPreview {
  display: -webkit-box;
  margin: 0;
  overflow: hidden;
  color: var(--el-text-color-secondary);
  font-size: 10px;
  line-height: 1.5;
  white-space: pre-wrap;
  word-break: break-word;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

.staleNotice {
  padding: 6px 8px;
  border-radius: var(--el-border-radius-small);
  background: var(--el-color-warning-light-9);
  color: var(--el-color-warning-dark-2);
  font-size: 10px;
}

.promptPreview {
  display: -webkit-box;
  width: 100%;
  margin: 0;
  padding: 0;
  border: 0;
  background: none;
  text-align: left;
  overflow: hidden;
  color: var(--el-text-color-secondary);
  font: inherit;
  font-size: 11px;
  line-height: 1.6;
  white-space: pre-wrap;
  word-break: break-word;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  cursor: pointer;
}

.parameterSummary {
  width: 100%;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 6px;
  background: var(--el-fill-color-light);
  padding: 6px 8px;
  color: var(--el-text-color-secondary);
  font: inherit;
  font-size: 10px;
  line-height: 1.5;
  text-align: left;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  cursor: pointer;
}

.promptPreview:hover, .parameterSummary:hover {
  color: var(--el-color-primary);
}

.promptPreview:focus-visible, .parameterSummary:focus-visible {
  outline: 2px solid var(--el-color-primary);
  outline-offset: 2px;
}

.promptSourceHint {
  color: var(--el-color-primary);
  font-size: 10px;
  line-height: 1.5;
}

.generationPanel {
  display: grid;
  gap: 12px;
}

.editSection {
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 8px;
  background: var(--el-fill-color-lighter);
  padding: 0 10px 9px;
  min-width: 0;
}

.editSection > summary {
  padding: 9px 0;
  font-size: 11px;
  color: var(--el-text-color-primary);
  cursor: pointer;
}

.editSection:not([open]) {
  padding-bottom: 0;
}

.editSection[open] {
  display: grid;
  gap: 10px;
}

.editSection .paramRow {
  min-width: 0;
}

.panelHeader, .panelFooter {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.panelHeader > div {
  display: grid;
  gap: 2px;
}

.panelHeader strong {
  font-size: 14px;
}

.panelHeader div span, .panelFooter > span {
  color: var(--el-text-color-secondary);
  font-size: 10px;
}

.syncState {
  padding: 3px 7px;
  border-radius: 999px;
  font-size: 10px;
}

.syncState.synced {
  background: var(--el-color-success-light-9);
  color: var(--el-color-success);
}

.syncState.stale {
  background: var(--el-color-warning-light-9);
  color: var(--el-color-warning-dark-2);
}

.syncActions {
  display: flex;
  gap: 6px;
  margin-top: 8px;
}

.promptLabel {
  display: grid;
  gap: 6px;
  color: var(--el-text-color-secondary);
  font-size: 10px;
}

.generationPanel .genPrompt {
  min-height: 100px;
  max-height: 260px;
}

.generationPanel .genPrompt:disabled {
  cursor: not-allowed;
  opacity: .72;
}

.generationPanel .composerControls {
  display: grid;
  grid-template-columns:minmax(0, 1fr) 32px;
  align-items: end;
  gap: 8px;
  min-width: 0
}

.generationPanel .paramRow {
  display: grid;
  grid-template-columns:minmax(120px, 2fr) repeat(2, minmax(75px, 1fr)) minmax(80px, 1fr) minmax(70px, 1fr);
  gap: 5px;
  min-width: 0;
}

.generationPanel .paramRow.cloudParams {
  grid-template-columns:minmax(120px, 2fr) repeat(2, minmax(75px, 1fr)) minmax(80px, 1fr) minmax(70px, 1fr);
}

.generationPanel .sendButton {
  width: 32px;
  height: 32px;
  margin: 0;
  font-size: 17px
}

.generationPanel .paramRow :deep(.el-select), .generationPanel .paramRow :deep(.el-input-number) {
  min-width: 0;
  width: 100%;
}

.generationPanel .paramRow :deep(.el-input-number .el-input__wrapper) {
  padding: 0 24px;
}

.generationPanel .paramRow :deep(.el-select__selected-item) {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

@container (max-width: 600px) {
  .generationPanel .paramRow, .generationPanel .paramRow.cloudParams {
    grid-template-columns:repeat(2, minmax(0, 1fr));
  }

  .generationPanel .paramRow .modelSelect {
    grid-column: 1 / -1;
  }
}

@container (max-width: 310px) {
  .generationPanel .composerControls {
    grid-template-columns:minmax(0, 1fr)
  }

  .generationPanel .sendButton {
    justify-self: end
  }
}

.continuityReference small {
  color: var(--el-color-warning);
}

.frameReference {
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 8px;
  border: 1px solid var(--el-color-primary-light-7);
  border-radius: var(--el-border-radius-small);
  background: var(--el-color-primary-light-9);
  color: var(--el-text-color-secondary);
  font-size: 10px;
}

.frameReference img {
  width: 72px;
  height: 44px;
  flex: 0 0 auto;
  border-radius: 4px;
  background: #111;
  object-fit: cover;
}

.frameReference span {
  display: grid;
  min-width: 0;
  gap: 2px;
}

.frameReference strong {
  color: var(--el-color-primary);
  font-size: 11px;
}

.frameReference small {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.frameReference.compact {
  padding: 6px;
}

.frameReference.compact img {
  width: 52px;
  height: 32px;
}

.emptyReference {
  border-style: dashed;
  background: var(--el-fill-color-lighter);
  line-height: 1.6;
}

.referenceWarning {
  padding: 7px 9px;
  border: 1px solid var(--el-color-warning-light-5);
  border-radius: var(--el-border-radius-small);
  background: var(--el-color-warning-light-9);
  color: var(--el-color-warning-dark-2);
  font-size: 10px;
  line-height: 1.55;
}

.referenceActions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.tailFrameStatus {
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 8px;
  border: 1px dashed var(--el-border-color);
  border-radius: var(--el-border-radius-small);
  background: var(--el-fill-color-lighter);
}

.tailFrameStatus img {
  width: 72px;
  height: 44px;
  flex: 0 0 auto;
  border-radius: 4px;
  background: #111;
  object-fit: cover;
}

.tailFrameStatus span {
  display: grid;
  min-width: 0;
  gap: 2px;
  color: var(--el-text-color-secondary);
  font-size: 10px;
  line-height: 1.45;
}

.tailFrameStatus strong {
  color: var(--el-text-color-regular);
  font-size: 11px;
}

.tailFrameStatus small {
  white-space: normal;
  word-break: break-word;
}

.effectivePromptText {
  max-height: 220px;
  margin: 0;
  padding: 0 0 8px;
  overflow: auto;
  color: var(--el-text-color-regular);
  font: 11px/1.65 system-ui;
  white-space: pre-wrap;
  word-break: break-word;
}

.panelFooter {
  position: sticky;
  bottom: -14px;
  margin: 0 -10px -9px;
  padding: 10px;
  background: var(--el-bg-color-overlay);
  border-top: 1px solid var(--el-border-color-lighter);
}

.panelFooter > span {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.scriptReference {
  padding: 7px 8px;
  border-left: 2px solid var(--el-color-primary);
  border-radius: var(--el-border-radius-small);
  background: var(--el-fill-color-light);
}

.scriptReference strong {
  color: var(--el-text-color-secondary);
  font-size: 10px;
}

.scriptReference summary {
  color: var(--el-text-color-secondary);
  font-size: 10px;
  cursor: pointer;
}

.errorDetails {
  padding: 6px 8px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: var(--el-border-radius-small);
  color: var(--el-text-color-secondary);
  font-size: 10px;
}

.errorDetails summary {
  cursor: pointer;
}

.errorDetails p {
  margin: 7px 0 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  line-height: 1.55;
}

.scriptReference button {
  float: right;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--el-color-primary);
  font-size: 10px;
  cursor: pointer;
}

.scriptReference p {
  display: -webkit-box;
  margin: 3px 0 0;
  overflow: hidden;
  font-size: 11px;
  line-height: 1.5;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 3;
}

.continuityReference {
  display: grid;
  gap: 2px;
  padding: 6px 8px;
  border: 1px solid var(--el-color-success-light-7);
  border-radius: var(--el-border-radius-small);
  background: var(--el-color-success-light-9);
  color: var(--el-text-color-secondary);
  font-size: 10px;
  line-height: 1.5
}

.continuityReference strong {
  color: var(--el-color-success);
}

.storyboardDetails {
  display: grid;
  gap: 6px;
}

.storyboardDetails .shotNarration {
  padding: 5px 7px;
}

.shotNarration {
  padding: 6px 8px;
  border-left: 2px solid var(--el-border-color);
  background: var(--el-fill-color-light);
}

.shotNarration strong {
  display: block;
  color: var(--el-text-color-secondary);
  font-size: 10px;
}

.shotNarration p {
  margin: 3px 0 0;
  font-size: 10px;
  line-height: 1.45;
  white-space: pre-wrap;
  word-break: break-word;
}

.shotNarration.subtitle {
  border-left-color: var(--el-color-primary);
}

.shotNarration.screenText {
  border-left-color: var(--el-color-warning);
}

.shotNarration.overlayText {
  border-left-color: var(--el-color-success);
}

.shotNarration.audioCue {
  border-left-color: var(--el-color-danger);
}

.shotNarration.transition {
  border-left-color: var(--el-color-info);
}

.continuityStates {
  display: grid;
  grid-template-columns:1fr 1fr;
  gap: 6px;
  color: var(--el-text-color-secondary);
  font-size: 10px;
  line-height: 1.45;
}

.continuityStates span {
  min-width: 0;
  padding: 5px 6px;
  border-radius: var(--el-border-radius-small);
  background: var(--el-fill-color-light);
  white-space: pre-wrap;
  word-break: break-word;
}

.continuityStates b {
  display: block;
  margin-bottom: 2px;
  color: var(--el-color-success);
  font-size: 9px;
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
  min-height: 148px;
  padding: 8px;
  border-radius: var(--el-border-radius-small);
  background: var(--el-fill-color-lighter);
  color: var(--el-text-color-secondary);
  font-size: 11px;
}

.resultArea video {
  display: block;
  width: 100%;
  max-height: 260px;
  border-radius: var(--el-border-radius-small);
  background: #000;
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
  min-width: 0;
  overflow-wrap: anywhere;
  white-space: normal;
}

.trimNotice {
  padding: 6px 8px;
  border-radius: 6px;
  background: var(--h3-surface-raised);
  color: var(--h3-text-secondary);
  font-size: 10px
}

.versionPicker {
  display: grid;
  grid-template-columns:auto minmax(0, 1fr) auto;
  align-items: center;
  gap: 6px;
  padding: 7px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 6px;
  background: var(--el-fill-color-light)
}

.versionPicker > label {
  color: var(--el-text-color-secondary);
  font-size: 10px
}

.mediaCard {
  position: relative;
  overflow: hidden;
  border-radius: 9px;
  background: transparent
}

.mediaCardEmpty {
  display: grid;
  place-content: center;
  justify-items: center;
  gap: 8px;
  min-width: 180px;
  min-height: 118px;
  color: var(--el-text-color-secondary);
  font-size: 11px
}

.mediaRunning {
  background: linear-gradient(110deg, #151a21, #263447, #151a21);
  background-size: 200% 100%;
  animation: mediaShimmer 1.6s linear infinite
}

.mediaFailed {
  outline: 1px solid var(--el-color-danger)
}

.mediaTiming, .mediaVersion {
  position: absolute;
  z-index: 2;
  padding: 3px 7px;
  border-radius: 6px;
  background: #080c11dd;
  color: #f0f5fa;
  font-size: 10px;
  pointer-events: none;
  opacity: 0
}

.mediaTiming {
  top: 7px;
  left: 7px;
  max-width: calc(100% - 14px);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap
}

.mediaVersion {
  right: 7px;
  bottom: 7px
}

.mediaCard:hover .mediaTiming, .mediaCard:focus-within .mediaTiming, .mediaCard:hover .mediaVersion, .mediaCard:focus-within .mediaVersion, .mediaTiming.always {
  opacity: 1
}

@keyframes mediaShimmer {
  to {
    background-position: -200% 0
  }
}
.generationPanel .primaryEdit { padding:0; border:0; background:transparent; }
.videoSettingsPanel { display:grid; gap:12px; }
.videoSettingsPanel .paramSelect { width:100%; }
.promptFooter .modelSelect { min-width:0; }
.promptError { margin:8px 0 0; color:var(--el-color-danger); font-size:12px; overflow-wrap:anywhere; }
</style>
