<template>
  <nodeSkeleton :id="id" :data="data" :selected="selected" node-type="storyboardShot" :detail="`${data.duration || 5} 秒 · ${data.camera || '待设置运镜'}`">
    <div class="shotBody">
      <div class="shotBadges">
        <span>镜头 {{ data.shotNumber || 1 }}</span>
        <span>{{ data.continuityFrom ? "承接上一镜头" : "首镜头" }}</span>
        <span v-if="data.narration">含旁白</span>
      </div>
      <label>脚本正文<textarea v-model="script" aria-label="镜头脚本正文" /></label>
      <div v-if="data.startState || data.endState" class="stateFlow">
        <span><b>开始</b>{{ data.startState }}</span>
        <i>→</i>
        <span><b>结束</b>{{ data.endState }}</span>
      </div>
      <div v-if="data.narration" class="shotNarration"><strong>旁白</strong><p>{{ data.narration }}</p></div>
    </div>
  </nodeSkeleton>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { useVueFlow } from "@vue-flow/core";
import type { H3NodeData } from "../nodeSpecs";
import nodeSkeleton from "../nodeSkeleton.vue";

const props = defineProps<{ id: string; data: H3NodeData; selected?: boolean }>();
const flow = useVueFlow();
const script = computed({
  get: () => props.data.script ?? props.data.text ?? "",
  set: (value: string) => {
    props.data.script = value;
    props.data.storyBeat = value;
    props.data.action = value;
    props.data.endState = value + "完成，人物、道具和空间关系保持可供下一镜头承接的状态";
    props.data.text = ["脚本：" + value, props.data.duration ? "时长：" + props.data.duration + " 秒" : "", props.data.camera ? "运镜：" + props.data.camera : "", props.data.narration ? "旁白：" + props.data.narration : ""].filter(Boolean).join("\n\n");
    const videoNode = flow.getNodes.value.find((node) => node.type === "videoGeneration" && node.data?.shotId === props.data.shotId);
    if (videoNode) {
      const changed = String(videoNode.data?.script || "") !== value;
      flow.updateNodeData(videoNode.id, {
        script: value,
        storyBeat: value,
        action: value,
        endState: props.data.endState,
        promptSyncStatus: changed ? "stale" : videoNode.data?.promptSyncStatus || "synced",
      });
    }
    const nextShot = flow.getNodes.value.find((node) => node.type === "storyboardShot" && node.data?.continuityFrom === props.data.shotId);
    if (nextShot) {
      const continuityNotes = "必须从上一镜头结束状态直接开始：" + props.data.endState;
      flow.updateNodeData(nextShot.id, { startState: props.data.endState, continuityNotes });
      const nextVideo = flow.getNodes.value.find((node) => node.type === "videoGeneration" && node.data?.shotId === nextShot.data?.shotId);
      if (nextVideo) flow.updateNodeData(nextVideo.id, { startState: props.data.endState, continuityNotes });
    }
  },
});
</script>

<style scoped>
.shotBody { display: grid; gap: 8px; }
.shotBadges { display:flex;flex-wrap:wrap;gap:5px; }
.shotBadges span { padding:2px 6px;border-radius:999px;background:var(--el-fill-color-light);color:var(--el-text-color-secondary);font-size:9px; }
.shotBadges span:nth-child(2) { background:var(--el-color-success-light-9);color:var(--el-color-success); }
.shotBody label { display: grid; gap: 5px; color: var(--el-text-color-secondary); font-size: 10px; }
.shotBody textarea { box-sizing: border-box; width: 100%; min-height: 96px; padding: 7px; border: 1px solid var(--el-border-color-lighter); border-radius: var(--el-border-radius-small); outline: 0; background: var(--el-fill-color-lighter); color: var(--el-text-color-primary); font: inherit; font-size: 12px; line-height: 1.6; resize: vertical; }
.shotBody textarea:focus { border-color: var(--el-color-primary); }
.shotNarration { padding: 6px 8px; border-left: 2px solid var(--el-border-color); background: var(--el-fill-color-light); }
.shotNarration strong { font-size: 10px; color: var(--el-text-color-secondary); }
.shotNarration p { margin: 3px 0 0; font-size: 11px; line-height: 1.5; }
.stateFlow { display:grid;grid-template-columns:1fr auto 1fr;gap:6px;align-items:center;color:var(--el-text-color-secondary);font-size:10px;line-height:1.45 }
.stateFlow span { min-width:0;padding:5px 6px;border-radius:var(--el-border-radius-small);background:var(--el-fill-color-light) }
.stateFlow b { display:block;margin-bottom:2px;color:var(--el-color-primary);font-weight:600 }
.stateFlow i { font-style:normal;color:var(--el-text-color-placeholder) }
</style>
