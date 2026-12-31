<template>
  <nodeSkeleton :id="id" :data="data" :selected="selected" node-type="storyboardShot"
                :detail="`${data.duration || 5} 秒 · ${data.camera || '待设置运镜'}`">
    <div class="shotSummary">
      <strong>{{ '镜头 ' + (data.shotNumber || 1) }}</strong>
      <p>{{ script || '点击节点填写分镜脚本…' }}</p>
      <small>{{ data.targetDuration || data.duration || 5 }} 秒 · {{ data.camera || '待设置运镜' }} ·
        {{ data.continuityFrom ? '承接上一镜' : '首镜头' }}</small>
    </div>
    <template #bottom>
      <div class="shotBody">
        <div class="shotBadges">
          <span>镜头 {{ data.shotNumber || 1 }}</span>
          <span v-if="data.continuityFrom">承接镜头 {{ Math.max(1, Number(data.shotNumber || 1) - 1) }}</span>
          <span v-else>首镜头</span>
          <span>成片 {{ data.targetDuration || data.duration || 5 }} 秒</span>
          <span>生成 {{ data.modelDuration || 5 }} 秒</span>
          <span v-if="data.narration">含{{ data.voiceType || '旁白' }}</span>
        </div>
        <label>脚本正文<textarea v-model="script" aria-label="镜头脚本正文"/></label>
      </div>
    </template>
    <template #detail>
      <div class="shotBody" aria-label="分镜详情">
        <canvasAssetBinding :id="id" :data="data"/>
        <div v-if="data.startState || data.endState" class="stateFlow">
          <span><b>{{ data.continuityFrom ? '承接上一镜头结束' : '开始状态' }}</b>{{ data.startState }}</span>
          <i>→</i>
          <span><b>结束</b>{{ data.endState }}</span>
        </div>
        <div v-if="data.narration" class="shotNarration"><strong>{{ data.voiceType || '旁白' }}<span
            v-if="data.narrationRole">（{{ data.narrationRole }}）</span></strong>
          <p>{{ data.narration }}</p></div>
        <div v-if="data.subtitle" class="shotNarration subtitle"><strong>字幕</strong>
          <p>{{ data.subtitle }}</p></div>
        <div v-if="data.overlayText" class="shotNarration overlayText"><strong>后期叠加文案</strong>
          <p>{{ data.overlayText }}</p></div>
        <div v-if="data.screenText" class="shotNarration screenText"><strong>画面内文字</strong>
          <p>{{ data.screenText }}</p></div>
        <div v-if="data.audioCue" class="shotNarration audioCue"><strong>音效 / 配音提示</strong>
          <p>{{ data.audioCue }}</p></div>
        <div v-if="data.transition" class="shotNarration transition"><strong>转场</strong>
          <p>{{ data.transition }}</p></div>
      </div>
    </template>
  </nodeSkeleton>
</template>

<script setup lang="ts">
import {computed} from "vue";
import {useVueFlow} from "@vue-flow/core";
import type {H3NodeData} from "../nodeSpecs";
import nodeSkeleton from "../nodeSkeleton.vue";
import canvasAssetBinding from '../components/canvasAssetBinding.vue';

const props = defineProps<{ id: string; data: H3NodeData; selected?: boolean }>();
const flow = useVueFlow();
const script = computed({
  get: () => props.data.script ?? props.data.text ?? "",
  set: (value: string) => {
    props.data.script = value;
    props.data.storyBeat = value;
    props.data.action = value;
    props.data.endState = value + "完成，人物、道具和空间关系保持可供下一镜头承接的状态";
    props.data.text = [
      "脚本：" + value,
      props.data.duration ? "成片时长：" + props.data.duration + " 秒" : "",
      props.data.camera ? "运镜：" + props.data.camera : "",
      props.data.subtitle ? "字幕：" + props.data.subtitle : "",
      props.data.overlayText ? "后期叠加文案：" + props.data.overlayText : "",
      props.data.narration ? (props.data.voiceType || "旁白") + (props.data.narrationRole ? "（" + props.data.narrationRole + "）" : "") + "：" + props.data.narration : "",
      props.data.audioCue ? "音效 / 配音提示：" + props.data.audioCue : "",
      props.data.transition ? "转场：" + props.data.transition : "",
      props.data.screenText ? "画面内文字：" + props.data.screenText : "",
    ].filter(Boolean).join("\n\n");
    const videoNode = flow.getNodes.value.find((node) => node.type === "videoGeneration" && node.data?.shotId === props.data.shotId);
    if (videoNode) {
      const changed = String(videoNode.data?.script || "") !== value;
      const updatedVideoData = {
        ...(videoNode.data || {}),
        script: value,
        storyBeat: value,
        action: value,
        endState: props.data.endState,
      };
      const basePrompt = String(updatedVideoData.videoPrompt || updatedVideoData.prompt || "");
      flow.updateNodeData(videoNode.id, {
        script: value,
        storyBeat: value,
        action: value,
        endState: props.data.endState,
        effectiveVideoPrompt: buildEffectiveStoryboardPrompt(updatedVideoData, updatedVideoData.storyBible, basePrompt),
        promptSyncStatus: changed ? "stale" : videoNode.data?.promptSyncStatus || "synced",
      });
    }
    updateContinuityChain();
  },
});

function updateContinuityChain() {
  const shots = flow.getNodes.value
      .filter((node) => node.type === "storyboardShot" && node.data?.shotId)
      .sort((left, right) => Number(left.data?.shotNumber || 0) - Number(right.data?.shotNumber || 0));
  const changedIndex = shots.findIndex((node) => node.id === props.id);
  if (changedIndex < 0) return;
  for (let index = changedIndex + 1; index < shots.length; index += 1) {
    const previous = shots[index - 1];
    const current = shots[index];
    const previousEnd = String(previous.data?.endState || "");
    const continuityNotes = `必须从镜头 ${Number(previous.data?.shotNumber || index)} 的实际结束画面直接承接。上一镜头结束状态：${previousEnd}`;
    flow.updateNodeData(current.id, {startState: previousEnd, continuityNotes});
    const video = flow.getNodes.value.find((node) => node.type === "videoGeneration" && node.data?.shotId === current.data?.shotId);
    if (video) {
      const updatedData = {...(video.data || {}), startState: previousEnd, continuityNotes};
      const basePrompt = String(updatedData.videoPrompt || updatedData.prompt || "");
      flow.updateNodeData(video.id, {
        startState: previousEnd,
        continuityNotes,
        effectiveVideoPrompt: buildEffectiveStoryboardPrompt(updatedData, updatedData.storyBible, basePrompt)
      });
    }
  }
}

function buildEffectiveStoryboardPrompt(shot: Record<string, unknown>, storyBible: H3NodeData["storyBible"], basePrompt: string) {
  if (!storyBible) return basePrompt;
  return [
    "故事主线：" + storyBible.premise,
    "人物统一设定：" + storyBible.characters,
    "场景统一设定：" + storyBible.setting,
    "视觉统一规则：" + storyBible.visualRules,
    "本镜头剧情推进：" + String(shot.storyBeat || basePrompt),
    "镜头开始状态：" + String(shot.startState || ""),
    "本镜头动作：" + String(shot.action || basePrompt),
    "镜头结束状态：" + String(shot.endState || ""),
    String(shot.continuityNotes || ""),
    shot.screenText ? "画面内必须准确显示的文字：" + String(shot.screenText).replace(/\n/g, " / ") : "",
    shot.overlayText ? "请为后期叠加文案预留安全区域，不要在视频画面中直接生成这些文字：" + String(shot.overlayText).replace(/\n/g, " / ") : "",
    shot.transition ? "剪辑转场交接点：" + String(shot.transition) : "",
    "生成内容：" + basePrompt,
  ].filter(Boolean).join("。") + "。";
}
</script>

<style scoped>
.shotBody {
  display: grid;
  gap: 8px;
}

.shotSummary {
  min-height: 102px;
  display: grid;
  align-content: space-between;
  gap: 5px
}

.shotSummary strong {
  font-size: 11px
}

.shotSummary p {
  margin: 0;
  max-height: 60px;
  overflow: hidden;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 3;
  line-height: 1.5;
  color: var(--el-text-color-secondary)
}

.shotSummary small {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  color: var(--el-text-color-secondary)
}

.shotBadges {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}

.shotBadges span {
  padding: 2px 6px;
  border-radius: 999px;
  background: var(--el-fill-color-light);
  color: var(--el-text-color-secondary);
  font-size: 9px;
}

.shotBadges span:nth-child(2) {
  background: var(--el-color-success-light-9);
  color: var(--el-color-success);
}

.shotBody label {
  display: grid;
  gap: 5px;
  color: var(--el-text-color-secondary);
  font-size: 10px;
}

.shotBody textarea {
  box-sizing: border-box;
  width: 100%;
  min-height: 96px;
  padding: 7px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: var(--el-border-radius-small);
  outline: 0;
  background: var(--el-fill-color-lighter);
  color: var(--el-text-color-primary);
  font: inherit;
  font-size: 12px;
  line-height: 1.6;
  resize: vertical;
}

.shotBody textarea:focus {
  border-color: var(--el-color-primary);
}

.shotNarration {
  padding: 6px 8px;
  border-left: 2px solid var(--el-border-color);
  background: var(--el-fill-color-light);
}

.shotNarration strong {
  font-size: 10px;
  color: var(--el-text-color-secondary);
}

.shotNarration p {
  margin: 3px 0 0;
  font-size: 11px;
  line-height: 1.5;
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

.stateFlow {
  display: grid;
  grid-template-columns:1fr auto 1fr;
  gap: 6px;
  align-items: center;
  color: var(--el-text-color-secondary);
  font-size: 10px;
  line-height: 1.45
}

.stateFlow span {
  min-width: 0;
  padding: 5px 6px;
  border-radius: var(--el-border-radius-small);
  background: var(--el-fill-color-light)
}

.stateFlow b {
  display: block;
  margin-bottom: 2px;
  color: var(--el-color-primary);
  font-weight: 600
}

.stateFlow i {
  font-style: normal;
  color: var(--el-text-color-placeholder)
}
</style>
