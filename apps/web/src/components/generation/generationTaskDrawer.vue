<template>
  <el-drawer v-model="opened" title="生成任务" size="min(540px, 100vw)" class="generationDrawer" append-to-body>
    <template #header>
      <div class="taskDrawerHeading"><span>GENERATION</span>
        <h2>生成任务</h2></div>
    </template>
    <div class="taskDrawerContent" @keydown.stop @keydown.esc="opened = false">
      <div v-if="selectedProjectId" class="taskScope">
        <div><small>当前项目</small><strong>{{ projectName }}</strong></div>
        <button type="button" @click="open()">查看全部任务</button>
      </div>
      <div class="taskSummary">
        <div><strong>{{ running }}</strong><span>执行中</span></div>
        <div><strong>{{ queued }}</strong><span>等待中</span></div>
        <div><strong>{{ checking }}</strong><span>待确认</span></div>
        <span class="syncState" :class="{ warning: error }"><i/>{{
            error ? '连接中断' : loading ? '同步中' : '自动更新'
          }}</span>
      </div>
      <p v-if="error" class="taskNotice warning" role="status">{{ error }}</p>
      <div class="taskTabs">
        <button type="button" :aria-pressed="tab === 'active'" @click="tab = 'active'">当前任务 <span>{{
            active.length
          }}</span></button>
        <button type="button" :aria-pressed="tab === 'recent'" @click="tab = 'recent'">最近记录 <span>{{
            recent.length
          }}</span></button>
        <button type="button" class="refreshTasks" aria-label="刷新任务状态" @click="refresh()">
          <IconRefresh :size="15"/>
        </button>
      </div>
      <div v-if="loading && !overview.tasks.length" class="tasksEmpty">
        <IconLoader2 :size="28"/>
        <strong>正在读取任务…</strong></div>
      <div v-else-if="!visibleTasks.length" class="tasksEmpty">
        <IconMovie :size="32"/>
        <strong>{{
            error ? '暂时无法读取任务' : tab === 'active' ? '当前没有正在生成的视频' : '还没有最近记录'
          }}</strong>
        <p>{{
            error ? '连接恢复后会自动更新。' : tab === 'active' ? '提交视频后，可以在这里查看进度。' : '已完成、失败或停止的任务会保留在这里。'
          }}</p>
        <button v-if="tab === 'active' && recent.length" type="button" @click="tab = 'recent'">查看最近记录 →</button>
      </div>
      <article v-for="task in visibleTasks" :key="task.id" :data-task-id="task.id" class="generationCard"
               :class="{ completed: task.status === 'succeeded' }">
        <button type="button" class="closeGenerationTask" title="关闭此任务" :aria-label="`关闭任务：${task.title}`"
                :disabled="!!error || !!taskBusy[task.id] || !task.canClose" @click="controlTask(task, 'close')">
          <IconX :size="16"/>
        </button>
        <div class="taskIdentity">
          <img v-if="task.referenceUrl" :src="task.referenceUrl" alt="任务参考图" @error="hideBrokenImage"/>
          <span v-else class="taskThumbnail"><IconMovie :size="25"/></span>
          <div><h3 :title="task.title">{{ task.title }}</h3>
            <p>{{ task.projectName }} · {{ task.kind === 'production' ? '项目制作' : '视频节点' }}</p>
            <small>{{ task.modelName }}
              <template v-if="task.duration"> · {{ task.duration }} 秒</template>
              <template v-if="task.fps"> · {{ task.fps }} fps</template>
            </small></div>
        </div>
        <div class="taskStage"><strong>{{ task.stageLabel }}</strong><span class="statusPill" :class="task.status">{{
            generationStatusLabels[task.status]
          }}</span></div>
        <p v-if="task.totalShots" class="shotCount">已完成 {{ task.completedShots }}/{{ task.totalShots }} 个镜头</p>
        <template v-if="hasSampling(task)">
          <div class="samplingLabel"><span>{{
              task.progress?.stage === 'sampling' ? '采样进度' : '已完成采样'
            }} · {{ task.progress!.step }}/{{ task.progress!.total }} 步</span><b>{{ percentage(task) }}%</b></div>
          <div class="samplingTrack" role="progressbar" aria-label="采样进度" :aria-valuenow="percentage(task)"
               :aria-valuemin="0" :aria-valuemax="100"><i :style="{ width: percentage(task) + '%' }"/></div>
          <p class="samplingHint">采样完成后，还需要解码与保存。</p>
        </template>
        <p v-else-if="task.status === 'running' && !task.progress?.stage" class="samplingHint">{{
            task.supportsStepProgress === false ? '此服务暂未提供详细步骤进度。' : '后台尚未提供详细进度，收到后会自动显示。'
          }}</p>
        <div class="taskTiming"><span v-if="task.status === 'blocked'">自动查询与结果保存已暂停</span><span
            v-else>{{ task.finishedAt ? '总用时' : '已用时' }} <b>{{
            elapsed(task.createdAt, task.finishedAt || now)
          }}</b></span><span>{{ timingLabel(task) }}</span></div>
        <ol v-if="task.progress?.stage && activeGenerationStatuses.has(task.status)" class="taskSteps"
            aria-label="当前视频阶段">
          <li v-for="(stage, index) in stages" :key="stage"
              :class="{ current: stage === task.progress.stage, passed: index < stages.indexOf(task.progress.stage) }">
            <span><IconCheck v-if="index < stages.indexOf(task.progress.stage)" :size="12"/><template
                v-else>{{ index + 1 }}</template></span>{{ generationStageLabels[stage] }}
          </li>
        </ol>
        <p v-if="task.projectMissing" class="taskNotice warning">{{
            task.status === 'blocked' ? '原项目已从列表移除，无法继续查询和保存。重新打开原项目文件夹后可恢复跟踪，也可停止或关闭此任务；远端是否结束尚未确认。' : '原项目已从列表移除。重新打开原项目文件夹后可查看内容，或关闭此记录。'
          }}</p>
        <p v-else-if="task.status === 'checking'" class="taskNotice warning">{{
            task.error || '正在核对已有任务，请勿重复提交。'
          }}</p>
        <p v-else-if="task.status === 'failed'" class="taskNotice failure">{{
            task.failureMessage || '任务未能完成，请查看任务详情。'
          }}
          <template v-if="task.completedShots && task.currentShot"> 已完成视频已保留。</template>
        </p>
        <p v-else-if="task.error" class="taskNotice">{{ task.error }}</p>
        <p v-if="task.controlError && task.controlError !== task.error && !(task.projectMissing && ['项目不存在', '任务所属项目不存在'].includes(task.controlError))"
           class="taskNotice warning" role="alert">{{ task.controlError }}</p>
        <p v-if="task.closeRequested" class="taskNotice" role="status">正在停止并关闭，确认结束后将移除这张卡片。</p>
        <div class="taskActions">
          <button v-if="task.canRetry" type="button"
                  :class="task.kind === 'production' ? 'retryProduction' : 'retryVideoTask'" :disabled="busy(task)"
                  @click="retryTask(task)">{{
              taskBusy[task.id] === 'retry' ? '正在重试…' : task.kind === 'video' ? '重试生成' : task.currentShot ? '重试并继续制作' : '重试输出'
            }}
          </button>
          <button v-if="task.canOpenCanvas !== false" type="button" @click="emit('open-canvas', task)">
            {{ task.kind === 'production' ? '查看制作过程' : '打开画布' }}
            <IconArrowUpRight :size="14"/>
          </button>
          <button v-if="task.outputUrl" type="button" class="viewResult" @click="preview = task">
            <IconPlayerPlay :size="14"/>
            查看视频
          </button>
          <button v-if="task.canStop || task.status === 'stopping'" type="button"
                  :class="task.kind === 'production' ? 'stopProduction' : 'stopVideoTask'"
                  :disabled="busy(task) || (task.status === 'stopping' && !task.error)"
                  @click="controlTask(task, 'stop')">
            {{
              task.status === 'stopping' ? (task.error ? '重试停止' : '正在停止…') : taskBusy[task.id] ? '正在处理…' : task.stopMode === 'detach' ? '停止跟踪' : task.kind === 'production' ? '停止制作' : '停止'
            }}
          </button>
          <button v-if="task.canContinue" type="button"
                  :class="task.kind === 'production' ? 'resumeProduction' : 'continueVideoTask'" :disabled="busy(task)"
                  @click="continueTask(task)">
            {{ taskBusy[task.id] === 'continue' ? '正在继续…' : task.kind === 'production' ? '继续制作' : '继续' }}
          </button>
          <button
              v-if="task.canStop && (task.projectMissing || task.controlError || task.status === 'stopping' && task.error)"
              type="button" class="detachTask" :disabled="busy(task)" @click="controlTask(task, 'detach-close')">停止跟踪并关闭
          </button>
        </div>
        <p v-if="task.kind === 'video' && task.canContinue" class="samplingHint">
          继续将使用原任务设定，重新生成本镜头。</p>
        <p v-if="task.canRetry && task.currentShot" class="samplingHint">
          重试成功后将继续后续镜头；新生成可能再次计费。</p>
        <details class="taskDetails">
          <summary>任务详情</summary>
          <dl>
            <dt>提交时间</dt>
            <dd>{{ date(task.createdAt) }}</dd>
            <dt>最近确认</dt>
            <dd>{{ task.checkedAt ? date(task.checkedAt) : '尚未确认' }}</dd>
            <dt>任务编号</dt>
            <dd>{{ task.remoteJobId || task.id }}</dd>
            <template v-if="task.providerName">
              <dt>模型服务</dt>
              <dd>{{ task.providerName }}</dd>
            </template>
            <template v-if="task.errorCode">
              <dt>错误代码</dt>
              <dd>{{ task.errorCode }}</dd>
            </template>
            <template v-if="(task.status === 'failed' || task.projectMissing) && task.error">
              <dt>原始错误</dt>
              <dd>{{ task.error }}</dd>
            </template>
            <template v-if="task.failureDetails">
              <dt>服务状态</dt>
              <dd>{{ task.failureDetails.providerStatus }}</dd>
              <dt>失败时间</dt>
              <dd>{{ date(task.failureDetails.reportedAt) }}</dd>
              <template v-if="task.failureDetails.providerCode">
                <dt>服务错误码</dt>
                <dd>{{ task.failureDetails.providerCode }}</dd>
              </template>
            </template>
          </dl>
          <ul v-if="task.progress?.events.length">
            <li v-for="(event, index) in task.progress.events.slice(-8)" :key="index">
              <time>{{ time(event.at) }}</time>
              {{ event.message }}
            </li>
          </ul>
          <p v-else>{{
              task.supportsStepProgress === false ? '此服务暂未提供详细步骤进度。' : '未记录详细执行事件。'
            }}</p>
        </details>
      </article>
      <details class="runtimeDetails">
        <summary>
          <IconServer :size="15"/>
          运行信息 <span>全部本地生成服务</span></summary>
        <p v-if="!overview.services.length">当前没有视频任务使用本地 H3 服务。</p>
        <section v-for="service in overview.services" :key="service.name">
          <h4>{{ service.name }} <span :class="{ warning: !service.connected }">{{
              service.connected ? '已连接' : '连接中断'
            }}</span></h4>
          <p>
            <template v-if="!service.connected">上次记录：</template>
            本应用执行 {{ service.running }} · 排队 {{ service.queued }}
            <template v-if="service.externalRunning"> · 其他来源执行 {{ service.externalRunning }}</template>
          </p>
          <p v-for="(device, index) in service.devices" :key="index">{{ device.name }}<br/>显存
            {{ gib(device.total - device.free) }} / {{ gib(device.total) }} GiB</p>
          <p v-if="service.ramTotal && service.ramFree !== undefined">服务系统内存
            {{ gib(service.ramTotal - service.ramFree) }} / {{ gib(service.ramTotal) }} GiB</p>
          <small>{{ service.checkedAt ? '最近连通于 ' + time(service.checkedAt) : '尚未连接成功' }}</small>
        </section>
      </details>
      <p class="taskFooter">收起面板后，后台生成仍会继续。<br/>卡片右上角 × 用于关闭对应任务，已生成的视频会保留。</p>
    </div>
  </el-drawer>
  <el-dialog :model-value="!!preview" :title="preview?.title || '生成视频'" width="min(900px, 94vw)" append-to-body
             destroy-on-close @update:model-value="preview = undefined">
    <video v-if="preview?.outputUrl" ref="previewVideo" :src="preview.outputUrl" class="taskVideoPreview" controls
           autoplay playsinline/>
    <videoFramePreview v-if="preview?.kind === 'video' && preview.outputUrl" :project-id="preview.projectId"
                       :source-url="preview.outputUrl" :canvas-id="preview.canvasId" :node-id="preview.nodeId"
                       :label="preview.title" :reference-url="preview.referenceUrl" reference-known
                       @open="previewVideo?.pause()"/>
  </el-dialog>
</template>
<script setup lang="ts">
import {computed, onBeforeUnmount, ref, watch} from "vue";
import {
  IconArrowUpRight,
  IconCheck,
  IconLoader2,
  IconMovie,
  IconPlayerPlay,
  IconRefresh,
  IconServer,
  IconX
} from "@tabler/icons-vue";
import {useGenerationTasks} from "../../lib/generationTasks";
import videoFramePreview from "../media/videoFramePreview.vue";
import {
  activeGenerationStatuses,
  isCurrentGenerationTask,
  generationStageLabels,
  generationStatusLabels,
  type GenerationStage,
  type GenerationTask
} from "@h3-video/shared/generationTasks";

const emit = defineEmits<{ 'open-canvas': [task: GenerationTask] }>();
const {
  opened,
  overview,
  loading,
  error,
  selectedProjectId,
  taskBusy,
  controlTask,
  refresh,
  open
} = useGenerationTasks();
const scopedTasks = computed(() => overview.value.tasks.filter(task => !selectedProjectId.value || task.projectId === selectedProjectId.value));
const active = computed(() => scopedTasks.value.filter(isCurrentGenerationTask));
const recent = computed(() => scopedTasks.value.filter(task => !isCurrentGenerationTask(task)));
const running = computed(() => active.value.filter(task => ['running', 'saving', 'stopping'].includes(task.status)).length);
const queued = computed(() => active.value.filter(task => ['queued', 'submitting'].includes(task.status)).length);
const checking = computed(() => active.value.filter(task => task.status === 'checking').length);
const projectName = computed(() => scopedTasks.value[0]?.projectName || '项目任务');
const tab = ref<'active' | 'recent'>('active');
watch([opened, selectedProjectId], () => {
  if (opened.value) tab.value = selectedProjectId.value && !active.value.length && recent.value.length ? 'recent' : 'active';
});
const preview = ref<GenerationTask>();
const previewVideo = ref<HTMLVideoElement>();
const now = ref(Date.now());
const clock = setInterval(() => {
  if (opened.value) now.value = Date.now();
}, 1000);
onBeforeUnmount(() => clearInterval(clock));
const visibleTasks = computed(() => tab.value === 'active' ? active.value : recent.value);
const stages: GenerationStage[] = ['preparing', 'sampling', 'decoding', 'saving'];
const retriedProject = ref<string>();
watch(() => scopedTasks.value.find(task => task.kind === 'production' && task.projectId === retriedProject.value)?.status, status => {
  if (status && !activeGenerationStatuses.has(status)) {
    tab.value = 'recent';
    retriedProject.value = undefined;
  }
});

async function retryTask(task: GenerationTask) {
  if (await controlTask(task, 'retry')) {
    const running = active.value.some(item => item.projectId === task.projectId);
    tab.value = running ? 'active' : 'recent';
    retriedProject.value = running ? task.projectId : undefined;
  }
}

function busy(task: GenerationTask) {
  return !!error.value || !!taskBusy.value[task.id] || !!task.controlBusy || !!task.closeRequested;
}

async function continueTask(task: GenerationTask) {
  if (await controlTask(task, 'continue')) tab.value = 'active';
}

function timingLabel(task: GenerationTask) {
  if (task.finishedAt) return (task.status === 'failed' ? '失败于 ' : '结束于 ') + time(task.failureDetails?.reportedAt || task.finishedAt);
  if (task.progress?.lastProgressAt) return '最近进展：' + ago(task.progress.lastProgressAt);
  if (task.checkedAt) return '最近确认：' + ago(task.checkedAt);
  return task.supportsStepProgress === false ? '等待服务返回状态' : '尚未收到步骤更新';
}

function hasSampling(task: GenerationTask) {
  return activeGenerationStatuses.has(task.status) && task.progress?.stage === 'sampling' && task.progress.step !== undefined && !!task.progress.total;
}

function percentage(task: GenerationTask) {
  return Math.min(100, Math.round((task.progress?.step || 0) / (task.progress?.total || 1) * 100));
}

function elapsed(from: number, to: number) {
  const seconds = Math.max(0, Math.floor((to - from) / 1000));
  return seconds < 60 ? `${seconds} 秒` : seconds < 3600 ? `${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒` : `${Math.floor(seconds / 3600)} 小时 ${Math.floor(seconds % 3600 / 60)} 分`;
}

function ago(value: number) {
  const seconds = Math.max(0, Math.floor((now.value - value) / 1000));
  return seconds < 10 ? '刚刚' : seconds < 60 ? `${seconds} 秒前` : seconds < 3600 ? `${Math.floor(seconds / 60)} 分钟前` : `${Math.floor(seconds / 3600)} 小时前`;
}

function date(value: number) {
  return new Date(value).toLocaleString('zh-CN', {hour12: false});
}

function time(value: number) {
  return new Date(value).toLocaleTimeString('zh-CN', {hour12: false});
}

function gib(value: number) {
  return (Math.max(0, value) / 1024 ** 3).toFixed(1);
}

function hideBrokenImage(event: Event) {
  (event.target as HTMLImageElement).style.visibility = 'hidden';
}
</script>
<style scoped>
.generationDrawer {
  --el-drawer-bg-color: var(--h3-bg-page);
  --el-drawer-padding-primary: 24px;
}

.generationDrawer :deep(.el-drawer__header) {
  margin-bottom: 20px;
}

.generationDrawer :deep(.el-drawer__body) {
  padding-top: 0;
}

.taskDrawerHeading span {
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 2.4px;
  color: var(--h3-accent);
}

.taskDrawerHeading h2 {
  margin: 5px 0 0;
  font-size: 23px;
  color: var(--h3-text);
  letter-spacing: .5px;
}

.taskDrawerContent {
  color: var(--h3-text);
  font-size: 12px;
}

.taskScope {
  display: flex;
  gap: 14px;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 17px;
}

.taskScope > div {
  display: grid;
  min-width: 0;
  gap: 5px;
}

.taskScope small {
  color: var(--h3-text-muted);
  font-size: 10px;
}

.taskScope strong {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
  font-weight: 500;
}

.taskScope button {
  flex-shrink: 0;
  padding: 6px 0;
  border: 0;
  background: transparent;
  color: var(--h3-accent);
  font-size: 11px;
  cursor: pointer;
}

.taskSummary {
  display: flex;
  gap: 27px;
  padding: 17px 18px;
  background: var(--h3-surface);
  border: 1px solid var(--h3-border);
  border-radius: 11px;
}

.taskSummary > div {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.taskSummary strong {
  font-size: 24px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  line-height: 1;
}

.taskSummary > div:first-child strong {
  color: var(--h3-accent);
}

.taskSummary span {
  color: var(--h3-text-secondary);
  font-size: 11px;
}

.taskSummary .syncState {
  margin: auto 0 auto auto;
  font-size: 10px;
  white-space: nowrap;
}

.syncState i {
  display: inline-block;
  width: 5px;
  height: 5px;
  margin-right: 5px;
  border-radius: 50%;
  background: var(--h3-success);
}

.syncState.warning i {
  background: var(--h3-warning);
}

.taskTabs {
  display: flex;
  gap: 21px;
  align-items: center;
  margin: 21px 0 17px;
  border-bottom: 1px solid var(--h3-border);
}

.taskTabs button {
  position: relative;
  padding: 0 0 12px;
  border: 0;
  background: transparent;
  color: var(--h3-text-muted);
  cursor: pointer;
  font-size: 12px;
}

.taskTabs button[aria-pressed=true] {
  color: var(--h3-text);
}

.taskTabs button[aria-pressed=true]::after {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  bottom: -1px;
  height: 2px;
  background: var(--h3-accent);
}

.taskTabs button span {
  margin-left: 5px;
  color: var(--h3-text-secondary);
  font-size: 10px;
}

.taskTabs .refreshTasks {
  margin-left: auto;
}

.generationCard {
  position: relative;
  padding: 18px;
  margin-bottom: 14px;
  border: 1px solid var(--h3-border);
  background: var(--h3-surface);
  border-radius: 12px;
}

.closeGenerationTask {
  position: absolute;
  top: 10px;
  right: 10px;
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--h3-text-secondary);
  cursor: pointer;
}

.closeGenerationTask:hover {
  background: var(--h3-danger-soft);
  color: var(--h3-danger);
}

.closeGenerationTask:disabled {
  opacity: .35;
  cursor: wait;
}

.closeGenerationTask:focus-visible {
  outline: 2px solid var(--h3-accent);
}

.generationCard.completed {
  border-color: var(--h3-border-strong);
}

.taskIdentity {
  display: flex;
  gap: 12px;
  align-items: center;
  padding: 0 25px 17px 0;
  border-bottom: 1px solid #ffffff0c;
}

.taskIdentity img, .taskThumbnail {
  width: 55px;
  height: 61px;
  border-radius: 6px;
  object-fit: cover;
  flex-shrink: 0;
}

.taskThumbnail {
  display: grid;
  place-items: center;
  color: var(--h3-text-secondary);
  background: var(--h3-surface-raised);
}

.taskIdentity > div {
  min-width: 0;
}

.taskIdentity h3 {
  margin: 0 0 5px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 14px;
  font-weight: 600;
}

.taskIdentity p {
  margin: 0 0 5px;
  color: var(--h3-text-secondary);
  font-size: 11px;
}

.taskIdentity small {
  display: block;
  color: var(--h3-text-muted);
  font-size: 10px;
  line-height: 1.5;
}

.taskStage {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
  margin: 17px 0 12px;
}

.taskStage strong {
  font-size: 13px;
  line-height: 1.6;
}

.statusPill {
  flex-shrink: 0;
  border-radius: 4px;
  background: #ffffff08;
  padding: 3px 6px;
  color: var(--h3-text-secondary);
  font-size: 10px;
}

.statusPill.running, .statusPill.saving {
  background: var(--h3-accent-soft);
  color: var(--h3-accent);
}

.statusPill.succeeded {
  background: var(--h3-success-soft);
  color: var(--h3-success);
}

.statusPill.failed {
  color: var(--h3-danger);
  background: var(--h3-danger-soft);
}

.statusPill.checking, .statusPill.blocked {
  color: var(--h3-warning);
  background: var(--h3-warning-soft);
}

.samplingLabel {
  display: flex;
  justify-content: space-between;
  color: var(--h3-text-secondary);
  font-size: 11px;
  margin-bottom: 8px;
}

.samplingLabel b {
  color: var(--h3-accent);
  font-weight: 500;
}

.samplingTrack {
  height: 5px;
  overflow: hidden;
  border-radius: 3px;
  background: var(--h3-border);
}

.samplingTrack i {
  display: block;
  height: 100%;
  background: var(--h3-accent);
  border-radius: inherit;
  transition: width .35s;
}

.samplingHint {
  color: var(--h3-text-muted);
  font-size: 10px;
  margin: 9px 0 15px;
  line-height: 1.6;
}

.taskTiming {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
  color: var(--h3-text-muted);
  font-size: 10px;
  line-height: 1.7;
}

.taskTiming b {
  color: var(--h3-text-secondary);
  font-weight: 400;
  margin-left: 4px;
}

.taskSteps {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  padding: 17px 0 4px;
  margin: 14px 0;
  border-top: 1px solid #ffffff0c;
  list-style: none;
  gap: 5px;
}

.taskSteps li {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  color: var(--h3-text-muted);
  font-size: 10px;
  text-align: center;
}

.taskSteps li > span {
  display: grid;
  place-items: center;
  width: 22px;
  height: 22px;
  border: 1px solid var(--h3-border-strong);
  border-radius: 50%;
  font-size: 10px;
}

.taskSteps .current {
  color: var(--h3-accent);
}

.taskSteps .current > span {
  background: var(--h3-accent-soft);
  border-color: var(--h3-accent-border);
}

.taskSteps .passed {
  color: var(--h3-success);
}

.taskSteps .passed > span {
  border-color: var(--h3-success-border);
}

.taskActions {
  display: flex;
  flex-wrap: wrap;
  gap: 9px;
  margin: 16px 0;
}

.taskActions button, .tasksEmpty button {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 7px 10px;
  border: 1px solid var(--h3-border-strong);
  border-radius: 6px;
  background: transparent;
  color: var(--h3-text-secondary);
  font-size: 11px;
  cursor: pointer;
}

.taskActions .viewResult {
  color: var(--h3-accent);
  background: var(--h3-accent-soft);
  border-color: var(--h3-accent-border);
}

.taskActions .stopProduction, .taskActions .stopVideoTask {
  margin-left: auto;
  color: var(--h3-danger);
  border-color: var(--h3-danger-border);
  background: var(--h3-danger-soft);
}

.taskActions .continueVideoTask {
  margin-left: auto;
  color: var(--h3-accent);
  border-color: var(--h3-accent-border);
}

.taskActions .detachTask {
  color: var(--h3-warning);
}

.taskActions .resumeProduction, .taskActions .retryProduction {
  color: var(--h3-accent);
  border-color: var(--h3-accent-border);
}

.taskActions .retryProduction {
  background: var(--h3-accent-soft);
}

.taskActions button:disabled {
  opacity: .5;
  cursor: wait;
}

.taskDetails {
  border-top: 1px solid color-mix(in srgb, var(--h3-border) 40%, transparent);
  padding-top: 12px;
  color: var(--h3-text-muted);
  font-size: 10px;
}

.taskDetails summary {
  cursor: pointer;
}

.taskDetails dl {
  display: grid;
  grid-template-columns: 65px 1fr;
  gap: 9px;
  line-height: 1.6;
}

.taskDetails dd {
  margin: 0;
  color: var(--h3-text-secondary);
  overflow-wrap: anywhere;
}

.taskDetails ul {
  list-style: none;
  margin: 13px 0 0;
  padding: 0;
}

.taskDetails li {
  display: flex;
  gap: 13px;
  margin-top: 7px;
}

.taskDetails time {
  color: var(--h3-text-muted);
  font-variant-numeric: tabular-nums;
}

.taskNotice {
  padding: 10px 12px;
  border-radius: 6px;
  background: var(--h3-surface-raised);
  color: var(--h3-text-secondary);
  font-size: 11px;
  line-height: 1.7;
  overflow-wrap: anywhere;
}

.taskNotice.warning {
  background: var(--h3-warning-soft);
}

.warning {
  color: var(--h3-warning) !important;
}

.failure {
  color: var(--h3-danger);
  background: var(--h3-danger-soft);
}

.shotCount {
  color: var(--h3-text-secondary);
  font-size: 11px;
}

.tasksEmpty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 14px;
  padding: 52px 12px;
  text-align: center;
  color: var(--h3-text-muted);
}

.tasksEmpty strong {
  font-size: 14px;
  font-weight: 500;
  color: var(--h3-text);
}

.tasksEmpty p {
  margin: 0;
  line-height: 1.7;
  font-size: 11px;
}

.runtimeDetails {
  padding: 16px 0;
  margin-top: 20px;
  border-top: 1px solid var(--h3-border);
  color: var(--h3-text-secondary);
  font-size: 11px;
}

.runtimeDetails summary {
  display: flex;
  align-items: center;
  gap: 7px;
  cursor: pointer;
}

.runtimeDetails summary::after {
  content: '+';
  margin-left: 4px;
}

.runtimeDetails[open] summary::after {
  content: '−';
}

.runtimeDetails summary span {
  margin-left: auto;
  font-size: 10px;
  color: var(--h3-text-muted);
}

.runtimeDetails section {
  background: #ffffff04;
  padding: 10px 13px;
  margin-top: 12px;
  border-radius: 7px;
}

.runtimeDetails h4 {
  display: flex;
  justify-content: space-between;
  gap: 10px;
  margin: 0;
  color: var(--h3-text-secondary);
  font-size: 11px;
}

.runtimeDetails h4 span {
  font-weight: 400;
  color: var(--h3-accent);
}

.runtimeDetails p {
  line-height: 1.8;
}

.runtimeDetails small {
  font-size: 10px;
  color: var(--h3-text-muted);
}

.taskFooter {
  color: var(--h3-text-muted);
  font-size: 10px;
  line-height: 1.8;
  margin: 10px 0 0;
}

.taskVideoPreview {
  display: block;
  width: 100%;
  max-height: 70vh;
  background: #000;
}

button:focus-visible, summary:focus-visible {
  outline: 2px solid var(--h3-accent);
  outline-offset: 3px;
}

@media (max-width: 480px) {
  .generationDrawer {
    --el-drawer-padding-primary: 16px;
  }

  .taskSummary {
    gap: 20px;
  }

  .generationCard {
    padding: 14px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .samplingTrack i {
    transition: none;
  }
}
</style>
