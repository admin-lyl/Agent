<template>
  <nodeSkeleton :id="id" :data="data" :selected="selected" node-type="videoMerge" media-bleed media-adaptive
                :detail="statusText[data.status || 'idle']">
    <div class="mergeMediaCard">
      <videoResultPreview v-if="data.url" :source-url="data.url" :poster="state?.posterUrl" :project-id="data.projectId"
                          label="成片预览" :active="!!selected"/>
      <div v-else class="mergeMediaEmpty">
        <IconMovie :size="29"/>
        <span>{{ data.totalShots || 0 }} 个镜头 · 成片待制作</span></div>
      <span v-if="working" class="mergeBadge">{{
          state?.completedShots || 0
        }}/{{ state?.totalShots || data.totalShots || 0 }} 个镜头</span>
    </div>
    <template #bottom>
      <div class="mergeBody nodrag nopan" @pointerdown.stop>
        <div v-if="state" class="mergeProgress"><span><i
            :style="{ width: `${state.progress}%` }"/></span><small>{{ state.completedShots }}/{{ state.totalShots }}
          个镜头 · {{ state.progress }}%</small></div>
        <small class="timelineSummary">{{ data.totalShots || 0 }} 个镜头 · {{ totalDuration.toFixed(1) }} 秒
          <template v-if="data.timelineTargetDuration"> / 目标 {{ data.timelineTargetDuration }} 秒 ·
            {{ durationDifference }}
          </template>
        </small>
        <small v-if="timelineError" class="timelineError" role="alert">{{ timelineError }}</small>
        <el-button type="primary" size="small" :loading="busy || working" :disabled="working || !!timelineError"
                   @click="merge">{{ displayButtonLabel }}
        </el-button>
        <a v-if="data.url" :href="`${data.url}?download=true`" download>下载成片</a>
      </div>
    </template>
    <template #detail>
      <section class="mergeDetails" aria-label="成片信息">
        <videoMedia v-if="data.url" :src="data.url" :final="true" :delivery="data.deliveryOutput"/>
        <p>{{
            data.message || (data.totalShots === 1 ? '镜头生成完成后将直接输出视频。' : '全部镜头完成后会自动合并，也可以手动开始制作。')
          }}</p>
        <p v-if="data.assetNeedsUpdate" class="timelineError" role="status">
          镜头所用素材或分镜图已变化，相关镜头和成片待更新。当前成片保留，导出旧版本前请核对。</p>
        <small v-if="(data.totalShots || 0) > 1" class="mergeCapability">当前仅按顺序拼接各镜头，不会自动混音、烧录字幕/文案或执行转场；已识别的声音、字幕与转场内容会作为后期剪辑方案保留。</small>
        <div
            v-if="data.audioPlan && (data.audioPlan.bgm || data.audioPlan.ambience || data.audioPlan.voice || data.audioPlan.subtitleStyle)"
            class="audioPlan">
          <strong>全片声音与字幕方案</strong>
          <span v-if="data.audioPlan.bgm"><b>BGM</b>{{ data.audioPlan.bgm }}</span>
          <span v-if="data.audioPlan.ambience"><b>音效/氛围</b>{{ data.audioPlan.ambience }}</span>
          <span v-if="data.audioPlan.voice"><b>配音</b>{{ data.audioPlan.voice }}</span>
          <span v-if="data.audioPlan.subtitleStyle"><b>字幕节奏</b>{{ data.audioPlan.subtitleStyle }}</span>
        </div>
      </section>
      <section class="timelineEditor" aria-label="成片时间线">
        <header><strong>成片时间线</strong><span>{{ totalDuration.toFixed(1) }} 秒</span></header>
        <label>交付比例<select v-model="mergeRatio" :disabled="working">
          <option v-for="ratio in ['9:16', '16:9', '1:1', '4:3', '3:4']" :key="ratio" :value="ratio">{{
              ratio
            }}
          </option>
        </select></label>
        <label>成片分辨率<select v-model="mergeResolution" :disabled="working">
          <option v-for="item in outputResolutions" :key="item.id" :value="item.id">{{ item.label }}</option>
        </select></label>
        <videoFraming v-model="mergeFraming" :ratio="mergeRatio" :disabled="working"/>
        <label>时长模式<select v-model="mergeDurationMode" :disabled="working">
          <option value="approximate">约时长</option>
          <option value="strict">严格导出</option>
        </select></label>
        <label>范围下限（秒）
          <el-input-number v-model="data.timelineDurationMin" :min="0" :max="600" size="small" :disabled="working"/>
        </label>
        <label>范围上限（秒）
          <el-input-number v-model="data.timelineDurationMax" :min="0" :max="600" size="small" :disabled="working"/>
        </label>
        <label class="targetDuration">全片目标（秒）
          <el-input-number :model-value="data.timelineTargetDuration" :min="0.1" :max="600" :step="1" :precision="1"
                           :disabled="working" size="small" @update:model-value="setTarget"/>
        </label>
        <p>范围上下限均为 0 时自动按目标给出允许区间。规划偏差仅提示，导出时按所选规则检查。</p>
        <durationReview :clips="durationClips" :fps="data.agentOutput?.fps || 24" :settings="durationSettings"
                        :disabled="working" @adjust="adjustDurations" @regenerate="regenerateDurationShot"/>
        <p>调整顺序仅影响成片剪辑，不改变剧情承接。保留时长从每个视频开头计时，不会暗改模型生成档位。</p>
        <article v-for="(shot, index) in shots" :key="shot.shotId" class="timelineShot">
          <div class="timelineTitle"><strong>{{ index + 1 }}. {{ shot.title }}</strong>
            <el-button-group>
              <el-button size="small" :disabled="working || index === 0" aria-label="镜头上移" @click="move(index, -1)">
                ↑
              </el-button>
              <el-button size="small" :disabled="working || index === shots.length - 1" aria-label="镜头下移"
                         @click="move(index, 1)">↓
              </el-button>
            </el-button-group>
          </div>
          <videoFraming v-if="shot.url" :model-value="shotFraming(shot.shotId)" :ratio="mergeRatio"
                        :video-url="shot.url" :disabled="working"
                        @update:model-value="setShotFraming(shot.shotId, $event)"/>
          <small>{{ shot.version }} · 生成档位 {{ shot.generated }} 秒 ·
            {{ shot.actual === undefined ? '实长将在合成前读取' : `原片 ${shot.actual.toFixed(2)} 秒` }}</small>
          <label>成片保留（秒）
            <el-input-number :model-value="shot.duration" :min="0.1" :max="15" :step="0.1" :precision="1"
                             :disabled="working" size="small"
                             @update:model-value="(value: number | undefined) => editDuration(shot.shotId, value)"/>
          </label>
          <label>转场说明
            <el-input :model-value="shot.transition" :disabled="working" size="small" maxlength="500"
                      placeholder="仅保留剪辑说明，当前不渲染转场"
                      @update:model-value="(value: string) => editTransition(shot.shotId, value)"/>
          </label>
          <small v-if="shot.error" class="timelineError">{{ shot.error }}</small>
        </article>
      </section>
    </template>
  </nodeSkeleton>
</template>

<script setup lang="ts">
import {computed, inject, ref} from "vue";
import {IconMovie} from "@tabler/icons-vue";
import {ElMessage} from "element-plus";
import nodeSkeleton from "../nodeSkeleton.vue";
import videoMedia from '../../../components/media/videoMedia.vue';
import videoResultPreview from '../components/videoResultPreview.vue';
import videoFraming from '../../../components/media/videoFraming.vue';
import durationReview from '../../../components/media/durationReview.vue';
import type {VideoFraming} from '@h3-video/shared/videoPresentation';
import {statusText, type H3NodeData} from "../nodeSpecs";
import {productionContextKey} from "../productionContext";
import {useVueFlow} from "@vue-flow/core";
import {resolutionTargets} from '@h3-video/shared/resolutionProfiles';
import {timelineShots, updateTimelineShot} from "../timeline";

const props = defineProps<{ id: string; data: H3NodeData; selected?: boolean }>();
const production = inject(productionContextKey, undefined);
const busy = ref(false);
const flow = useVueFlow();
const mergeRatio = computed({
  get: () => String(props.data.outputRatio || flow.getNodes.value.find(node => node.type === 'videoGeneration' && !node.data.agentManaged)?.data.params?.ratio || '16:9'),
  set: value => {
    props.data.outputRatio = value;
  },
});
const outputResolutions = [{id: 'model-default', label: '默认输出 · 720p'}, ...resolutionTargets];
const mergeResolution = computed({
  get: () => String(props.data.outputResolution || '720p'), set: value => {
    props.data.outputResolution = value;
  }
});
const mergeFraming = computed<VideoFraming>({
  get: () => ({fitMode: props.data.videoFit || 'cover'}), set: value => {
    props.data.videoFit = value.fitMode;
    props.data.outputRatio = mergeRatio.value;
  }
});
const mergeDurationMode = computed({
  get: () => props.data.timelineDurationMode || 'approximate', set: value => {
    props.data.timelineDurationMode = value;
  }
});
const shots = computed(() => timelineShots(flow.getNodes.value.filter(node => !node.data.agentManaged), props.data.shotOrder, props.data.agentOutput?.fps || 24));
const durationClips = computed(() => shots.value.map(shot => ({
  id: shot.shotId,
  title: shot.title || shot.shotId,
  target: shot.duration,
  actual: shot.actual
})));
const durationSettings = computed(() => ({
  targetDuration: Number(props.data.timelineTargetDuration || 0),
  durationMode: props.data.timelineDurationMode || 'approximate' as const,
  durationMin: props.data.timelineDurationMin,
  durationMax: props.data.timelineDurationMax
}));

function adjustDurations(changes: Array<{ id: string; duration: number }>) {
  for (const change of changes) updateTimelineShot(flow.getNodes.value, change.id, {duration: change.duration});
}

async function regenerateDurationShot(id: string) {
  try {
    await production?.regenerate(id);
  } catch (error) {
    ElMessage.error((error as Error).message);
  }
}

const totalDuration = computed(() => shots.value.reduce((total, shot) => total + (Number.isFinite(shot.duration) ? shot.duration : 0), 0));
const timelineError = computed(() => {
  const shot = shots.value.find((item) => item.error);
  return shot ? shot.title + "：" + shot.error : "";
});
const durationDifference = computed(() => {
  const delta = totalDuration.value - Number(props.data.timelineTargetDuration || 0);
  return Math.abs(delta) < 0.05 ? "时长一致" : (delta > 0 ? "超出 " : "还差 ") + Math.abs(delta).toFixed(1) + " 秒";
});

function setTarget(value: number | undefined) {
  if (!working.value) props.data.timelineTargetDuration = value;
}

function move(index: number, offset: number) {
  if (working.value) return;
  const order = shots.value.map((shot) => shot.shotId);
  const target = index + offset;
  if (target < 0 || target >= order.length) return;
  [order[index], order[target]] = [order[target]!, order[index]!];
  props.data.shotOrder = order;
}

function editDuration(id: string, value: number | undefined) {
  if (!working.value && value !== undefined) updateTimelineShot(flow.getNodes.value, id, {duration: value});
}

function editTransition(id: string, value: string) {
  if (!working.value) updateTimelineShot(flow.getNodes.value, id, {transition: value});
}

function shotNode(id: string) {
  return flow.getNodes.value.find(node => node.type === 'videoGeneration' && node.data.shotId === id && !node.data.agentManaged);
}

function shotFraming(id: string): VideoFraming {
  const data = shotNode(id)?.data;
  return {
    fitMode: data?.videoFit || props.data.videoFit || 'cover',
    cropX: data?.cropX ?? 0.5,
    cropY: data?.cropY ?? 0.5
  };
}

function setShotFraming(id: string, value: VideoFraming) {
  const data = shotNode(id)?.data;
  if (data && !working.value) {
    data.videoFit = value.fitMode;
    data.cropX = value.cropX;
    data.cropY = value.cropY;
  }
}

const state = computed(() => production?.state.value ?? null);
const working = computed(() => !!state.value && ["queued", "generating", "merging", "stopping"].includes(state.value.status));
const buttonLabel = computed(() => {
  if (!state.value) return "开始制作并自动合并";
  if (state.value.status === "failed") return "重试制作";
  if (state.value.status === "paused") return "继续制作";
  if (state.value.status === "done") return "重新合并视频";
  return "后台制作中";
});
const displayButtonLabel = computed(() => {
  if (state.value?.status === "stopping") return "正在停止…";
  if (props.data.totalShots !== 1) return buttonLabel.value;
  if (!state.value) return "开始生成并输出";
  if (state.value.status === "failed") return "重试生成";
  if (state.value.status === "paused") return "继续生成";
  if (state.value.status === "done") return "重新输出";
  return "后台生成中";
});

async function merge() {
  if (!production || timelineError.value) return;
  props.data.videoFit ||= 'cover';
  props.data.outputRatio ||= mergeRatio.value;
  props.data.outputResolution ||= mergeResolution.value;
  busy.value = true;
  try {
    await production.merge();
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : "视频合并失败");
  } finally {
    busy.value = false;
  }
}
</script>

<style scoped>
.mergeDetails {
  display: grid;
  gap: 9px
}

.mergeDetails p {
  margin: 0;
  color: var(--el-text-color-secondary);
  font-size: 11px;
  line-height: 1.6
}

.timelineSummary, .timelineEditor p {
  color: var(--el-text-color-secondary);
  font-size: 11px;
  line-height: 1.6
}

.timelineError {
  color: var(--el-color-danger);
  font-size: 11px
}

.timelineEditor {
  display: grid;
  gap: 10px;
  width: 360px;
  max-height: 560px;
  overflow: auto;
  padding: 12px;
  border: 1px solid var(--el-border-color);
  border-radius: 8px;
  background: var(--el-bg-color-overlay)
}

.timelineEditor header, .timelineTitle {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px
}

.timelineEditor header {
  font-size: 13px
}

.timelineEditor p {
  margin: 0
}

.timelineShot {
  display: grid;
  gap: 7px;
  padding: 9px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 6px;
  font-size: 11px
}

.timelineTitle strong {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap
}

.timelineShot > small {
  color: var(--el-text-color-secondary)
}

.timelineEditor label {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 11px
}

.timelineShot .el-input {
  width: 240px
}

.timelineShot .timelineError {
  color: var(--el-color-danger)
}

.mergeBody {
  display: grid;
  gap: 10px
}

.mergeBody video {
  width: 100%;
  border-radius: 6px
}

.mergePlaceholder {
  display: grid;
  min-height: 130px;
  place-items: center;
  align-content: center;
  gap: 8px;
  border: 1px dashed var(--el-border-color);
  border-radius: 7px;
  background: var(--el-fill-color-light);
  color: var(--el-color-primary)
}

.mergePlaceholder span, .mergeBody p {
  margin: 0;
  color: var(--el-text-color-secondary);
  font-size: 11px;
  line-height: 1.6
}

.mergeCapability {
  padding: 7px 8px;
  border-radius: 6px;
  background: var(--el-color-warning-light-9);
  color: var(--el-color-warning-dark-2);
  font-size: 10px;
  line-height: 1.5
}

.audioPlan {
  display: grid;
  gap: 5px;
  padding: 8px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 7px;
  background: var(--el-fill-color-light);
  font-size: 10px;
  line-height: 1.45
}

.audioPlan > strong {
  color: var(--el-color-primary);
  font-size: 10px
}

.audioPlan span {
  color: var(--el-text-color-secondary);
  white-space: pre-wrap;
  word-break: break-word
}

.audioPlan b {
  display: inline-block;
  min-width: 54px;
  color: var(--el-text-color-regular);
  font-weight: 600
}

.mergeBody a {
  color: var(--el-color-primary);
  font-size: 11px;
  text-align: center
}

.mergeProgress {
  display: grid;
  gap: 5px
}

.mergeProgress > span {
  height: 5px;
  overflow: hidden;
  border-radius: 5px;
  background: var(--el-fill-color-dark)
}

.mergeProgress i {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: var(--el-color-primary);
  transition: width .3s ease
}

.mergeProgress small {
  color: var(--el-text-color-secondary);
  font-size: 10px
}

.mergeMediaCard {
  position: relative;
  overflow: hidden;
  background: transparent
}

.mergeMediaEmpty {
  display: grid;
  place-content: center;
  justify-items: center;
  gap: 8px;
  min-width: 180px;
  min-height: 118px;
  color: var(--el-text-color-secondary);
  font-size: 11px
}

.mergeBadge {
  position: absolute;
  left: 7px;
  top: 7px;
  padding: 3px 7px;
  border-radius: 6px;
  background: #080c11dd;
  color: #f0f5fa;
  font-size: 10px
}
</style>
