<template>
  <section class="videoReviewRework" aria-label="按审片意见重做">
    <div class="reworkHeading">
      <div><strong>按意见重做本镜头</strong>
        <p>使用此版本的生成设定与已保存意见，新增一个视频版本。</p></div>
      <el-button class="prepareVideoRework" type="primary" :loading="preparing"
                 :disabled="!ready || !canvasId || !nodeId || submitting || !!pending || active" @click="prepare">准备重做
      </el-button>
    </div>
    <p v-if="!canvasId || !nodeId" class="reworkHint">此视频缺少画布关联，请从对应的视频节点进入审片。</p>
    <p v-if="error" class="reworkError" role="alert">{{ error }}</p>
    <div v-if="pending" class="reworkUncertain" role="status"><p>
      本次提交尚未确认。核对时会沿用同一个请求，不会另建生成任务。</p>
      <el-button class="retryVideoRework" :loading="submitting" @click="submitPending">核对 / 重试本次提交</el-button>
    </div>
    <p v-if="listError" class="reworkError">{{ listError }}
      <el-button size="small" @click="refresh">刷新状态</el-button>
    </p>
    <ul v-if="requests.length" class="reworkHistory">
      <li v-for="item in requests.slice(0, 5)" :key="item.id">
        <div><strong>{{ stateLabel(item.status) }}</strong>
          <time>{{ new Date(item.createdAt).toLocaleString('zh-CN') }}</time>
          <p v-if="item.error" class="reworkError">{{ item.error }}</p>
          <p v-else>{{
              item.version ? '新版本已保存，当前选片保持不变。' : isActive(item.status) ? '关闭面板后任务仍会继续，可在右上角生成任务中查看。' : '原视频与意见仍保留，可调整意见后重新准备。'
            }}</p></div>
        <el-button v-if="item.version" class="viewReworkVersion" size="small" @click="viewed = item">查看新版本
        </el-button>
        <el-button v-else-if="item.jobId && isActive(item.status)" size="small" :loading="stopping === item.id"
                   @click="stop(item)">停止跟踪
        </el-button>
      </li>
    </ul>
    <el-dialog v-model="confirmOpen" class="videoReworkConfirm" title="确认重做本镜头" width="min(700px, 94vw)"
               append-to-body :close-on-click-modal="false" :close-on-press-escape="!submitting"
               :show-close="!submitting" @keydown.stop @pointerdown.stop @wheel.stop>
      <template v-if="preview">
        <p><strong>{{ preview.title }}</strong> · {{ preview.modelName }}</p>
        <p class="reworkHint">{{ parameterText }}</p>
        <div class="reworkReference"><img v-if="preview.referenceUrl" :src="preview.referenceUrl"
                                          alt="本次重做使用的原版本首帧"/><span>{{
            preview.referenceUrl ? '沿用原版本首帧参考' : '原版本未使用首帧参考'
          }}</span></div>
        <div class="reworkOpinions"><strong>本次采用的修改意见</strong>
          <p v-for="issue in preview.review.issues.filter(item => item.categories.length || item.note.trim())"
             :key="issue.frameIndex">{{ issue.timestamp.toFixed(3) }} 秒 ·
            {{ issue.categories.map(type => videoIssueLabels[type]).join('、') }}<br v-if="issue.note"/>{{ issue.note }}
          </p>
          <p v-if="preview.review.instructions">{{ preview.review.instructions }}</p></div>
        <details class="reworkPrompt">
          <summary>查看完整提交提示词</summary>
          <pre>{{ preview.prompt }}</pre>
        </details>
        <p>
          将重新生成整个镜头，抽帧时间用于说明原视频的问题位置。新视频作为独立版本保存，原选片、其他镜头和已有成片保持不变。</p>
        <p class="reworkHint">确认后会创建一次新的生成任务，使用云端模型可能产生费用。生成结果仍需人工查看。</p>
        <p v-if="error" class="reworkError" role="alert">{{ error }}</p>
      </template>
      <template #footer>
        <el-button :disabled="submitting" @click="confirmOpen = false">返回修改</el-button>
        <el-button class="confirmVideoRework" type="primary" :loading="submitting" :disabled="!!pending"
                   @click="confirm">确认并生成新版本
        </el-button>
      </template>
    </el-dialog>
    <el-dialog :model-value="!!viewed" class="reworkVersionDialog" title="审片重做 · 新版本" width="min(860px, 94vw)"
               append-to-body destroy-on-close @update:model-value="viewed = undefined" @keydown.stop @pointerdown.stop
               @wheel.stop>
      <video v-if="viewed?.version" :src="viewed.version.url" controls playsinline preload="metadata"/>
      <p>当前选片保持不变。可在画布的版本列表中切换，继续抽帧审片。</p>
    </el-dialog>
  </section>
</template>
<script setup lang="ts">
import {computed, onBeforeUnmount, onMounted, ref} from 'vue';
import {ElMessageBox} from 'element-plus';
import type {VideoRework, VideoReworkPreview} from '@h3-video/shared/videoRework';
import {videoIssueLabels} from '@h3-video/shared/videoReview';
import {userFacingApiError} from '../../lib/apiErrors';
import {cancelMediaJob} from '../../api/workspace';

const props = defineProps<{
  projectId: string;
  frameSetId: string;
  canvasId?: string;
  nodeId?: string;
  ready: boolean;
  revision: number;
  flush: () => Promise<boolean>;
  beforeRework?: () => Promise<boolean>
}>();
type Pending = { id: string; canvasId: string; nodeId: string; expectedRevision: number; fingerprint: string };
const root = `/api/projects/${encodeURIComponent(props.projectId)}/video-frames/${encodeURIComponent(props.frameSetId)}`;
const storageKey = `h3-video-rework:${props.projectId}:${props.frameSetId}:${props.canvasId}:${props.nodeId}`;
const pending = ref<Pending>(), requests = ref<VideoRework[]>([]), preview = ref<VideoReworkPreview>(),
    viewed = ref<VideoRework>();
const error = ref(''), listError = ref(''), preparing = ref(false), submitting = ref(false), confirmOpen = ref(false),
    stopping = ref('');
const isActive = (status: string) => !['succeeded', 'failed', 'cancelled', 'detached'].includes(status);
const active = computed(() => requests.value.some(item => isActive(item.status)));
const parameterText = computed(() => Object.entries(preview.value?.params || {}).filter(([key]) => ['duration', 'ratio', 'resolution', 'fps'].includes(key)).map(([key, value]) => `${({
  duration: '时长',
  ratio: '比例',
  resolution: '分辨率',
  fps: '帧率'
} as Record<string, string>)[key]}：${value}${key === 'duration' ? ' 秒' : ''}`).join(' · '));

function stateLabel(status: string) {
  return ({
    submitting: '正在提交',
    queued: '等待生成',
    running: '正在生成',
    checking: '正在确认生成状态',
    materializing: '正在保存新版本',
    output_pending: '等待保存结果',
    submission_unknown: '提交结果待确认',
    succeeded: '新版本已生成',
    failed: '重做失败',
    cancelled: '已取消',
    detached: '已停止跟踪'
  } as Record<string, string>)[status] || '正在处理';
}

let disposed = false, timer: ReturnType<typeof setTimeout> | undefined, refreshing = false;
try {
  const saved = JSON.parse(localStorage.getItem(storageKey) || 'null');
  if (saved?.id && saved.canvasId === props.canvasId && saved.nodeId === props.nodeId && typeof saved.fingerprint === 'string') pending.value = saved;
} catch { /* 没有待核对的提交。 */
}

function remember(value?: Pending) {
  if (value) localStorage.setItem(storageKey, JSON.stringify(value)); else localStorage.removeItem(storageKey);
  pending.value = value;
}

async function api<T>(url: string, body?: unknown): Promise<T> {
  const response = await fetch(url, {
    ...(body === undefined ? {} : {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify(body)
    }), signal: AbortSignal.timeout(30_000)
  });
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.message || '读取重做任务失败'), {definitive: response.status >= 400 && response.status < 500});
  return result.data;
}

function changed() {
  window.dispatchEvent(new Event('video-rework-changed'));
}

async function refresh() {
  if (!props.canvasId || !props.nodeId || refreshing || disposed) return;
  refreshing = true;
  clearTimeout(timer);
  try {
    const result = await api<VideoRework[]>(`${root}/reworks?${new URLSearchParams({
      canvasId: props.canvasId,
      nodeId: props.nodeId
    })}`);
    if (disposed) return;
    requests.value = result;
    listError.value = '';
    if (pending.value && result.some(item => item.id === pending.value?.id)) {
      remember();
      error.value = '';
      changed();
    }
  } catch (failure) {
    if (!disposed) listError.value = userFacingApiError(failure);
  } finally {
    refreshing = false;
    if (!disposed) timer = setTimeout(() => void refresh(), 3000);
  }
}

async function prepare() {
  if (preparing.value || submitting.value || pending.value || active.value || !props.canvasId || !props.nodeId) return;
  preparing.value = true;
  error.value = '';
  try {
    if (!await props.flush()) throw new Error('请先保存审片意见，处理保存错误后再重做。');
    if (props.beforeRework && !await props.beforeRework()) throw new Error('画布尚未保存或此节点正在生成，请稍后再试。');
    preview.value = await api<VideoReworkPreview>(`${root}/rework-preview`, {
      canvasId: props.canvasId,
      nodeId: props.nodeId,
      expectedRevision: props.revision
    });
    if (!disposed) confirmOpen.value = true;
  } catch (failure) {
    error.value = userFacingApiError(failure);
  } finally {
    preparing.value = false;
  }
}

async function confirm() {
  if (!preview.value || submitting.value || pending.value) return;
  submitting.value = true;
  error.value = '';
  try {
    if (!await props.flush() || props.revision !== preview.value.review.revision) throw new Error('意见有变化，请返回并重新准备重做。');
    if (props.beforeRework && !await props.beforeRework()) throw new Error('画布尚未保存或节点正在生成，请返回后重试。');
    remember({
      id: crypto.randomUUID(),
      canvasId: preview.value.canvasId,
      nodeId: preview.value.nodeId,
      expectedRevision: preview.value.review.revision,
      fingerprint: preview.value.fingerprint
    });
  } catch (failure) {
    error.value = userFacingApiError(failure);
  } finally {
    submitting.value = false;
  }
  if (pending.value) {
    confirmOpen.value = false;
    await submitPending();
  }
}

async function submitPending() {
  if (!pending.value || submitting.value) return;
  submitting.value = true;
  error.value = '';
  try {
    const result = await api<VideoRework>(`${root}/reworks`, pending.value);
    requests.value = [result, ...requests.value.filter(item => item.id !== result.id)];
    remember();
    changed();
  } catch (failure) {
    if ((failure as { definitive?: boolean }).definitive) remember();
    error.value = userFacingApiError(failure, '连接中断，尚不能确认本次提交结果，请核对本次提交。');
  } finally {
    submitting.value = false;
    void refresh();
  }
}

async function stop(item: VideoRework) {
  if (!item.jobId || stopping.value) return;
  const accepted = await ElMessageBox.confirm('应用会尝试取消本次重做；若供应商无法取消，将停止跟踪，远端仍可能执行或计费。', '停止跟踪本次重做', {
    confirmButtonText: '停止跟踪',
    cancelButtonText: '继续等待',
    type: 'warning'
  }).then(() => true, () => false);
  if (!accepted) return;
  stopping.value = item.id;
  try {
    await cancelMediaJob(item.jobId);
    await refresh();
    changed();
  } catch (failure) {
    error.value = userFacingApiError(failure);
  } finally {
    stopping.value = '';
  }
}

onMounted(() => void refresh());
onBeforeUnmount(() => {
  disposed = true;
  clearTimeout(timer);
});
</script>
<style scoped>
.videoReviewRework {
  margin-top: 18px;
  padding-top: 16px;
  border-top: 1px solid var(--el-border-color);
  font-size: 13px;
  line-height: 1.7;
}

.reworkHeading, .reworkHistory li {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.reworkHeading p, .reworkHistory p {
  margin: 4px 0;
  color: var(--el-text-color-secondary);
}

.reworkHeading .el-button {
  flex-shrink: 0;
}

.reworkHint, .reworkHistory time {
  color: var(--el-text-color-secondary);
  font-size: 12px;
}

.reworkError, .reworkHistory .reworkError {
  color: var(--el-color-danger);
  overflow-wrap: anywhere;
}

.reworkHistory {
  list-style: none;
  margin: 14px 0 0;
  padding: 0;
}

.reworkHistory li {
  padding: 12px 0;
  border-top: 1px solid var(--el-border-color-lighter);
}

.reworkHistory time {
  display: block;
}

.reworkUncertain {
  padding: 10px;
  border: 1px solid var(--el-color-warning-light-5);
  border-radius: 6px;
}

.reworkReference {
  display: flex;
  align-items: center;
  gap: 12px;
  margin: 16px 0;
}

.reworkReference img {
  width: 120px;
  height: 80px;
  object-fit: contain;
  background: #111;
  border-radius: 6px;
}

.reworkOpinions {
  background: var(--el-fill-color-light);
  padding: 12px;
  border-radius: 6px;
}

.reworkOpinions p, .reworkPrompt pre {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.reworkPrompt {
  margin-top: 16px;
}

.reworkPrompt pre {
  max-height: 240px;
  overflow: auto;
  font: inherit;
  line-height: 1.7;
}

.reworkVersionDialog video {
  display: block;
  width: 100%;
  max-height: 65vh;
  background: #111;
}

@media (max-width: 600px) {
  .reworkHeading {
    align-items: flex-start;
    flex-direction: column;
  }

  .reworkHistory li {
    flex-wrap: wrap;
  }
}
</style>
