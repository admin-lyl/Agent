<template>
  <nodeSkeleton :id="id" :data="data" :selected="selected" node-type="videoMerge" :detail="statusText[data.status || 'idle']">
    <div class="mergeBody nodrag nopan" @pointerdown.stop>
      <video v-if="data.url" :src="data.url" controls preload="metadata" />
      <div v-else class="mergePlaceholder"><IconMovie :size="29" /><strong>{{ data.label || '成片输出' }}</strong><span>{{ data.totalShots || 0 }} 个镜头 · {{ data.totalShots === 1 ? '直接输出视频' : '按脚本顺序合并' }}</span></div>
      <p>{{ data.message || (data.totalShots === 1 ? '镜头生成完成后将直接输出视频。' : '全部镜头完成后会自动合并，也可以手动开始制作。') }}</p>
      <small v-if="(data.totalShots || 0) > 1" class="mergeCapability">当前仅按顺序拼接各镜头，不会自动混音、烧录字幕/文案或执行转场；已识别的声音、字幕与转场内容会作为后期剪辑方案保留。</small>
      <div v-if="data.audioPlan && (data.audioPlan.bgm || data.audioPlan.ambience || data.audioPlan.voice || data.audioPlan.subtitleStyle)" class="audioPlan">
        <strong>全片声音与字幕方案</strong>
        <span v-if="data.audioPlan.bgm"><b>BGM</b>{{ data.audioPlan.bgm }}</span>
        <span v-if="data.audioPlan.ambience"><b>音效/氛围</b>{{ data.audioPlan.ambience }}</span>
        <span v-if="data.audioPlan.voice"><b>配音</b>{{ data.audioPlan.voice }}</span>
        <span v-if="data.audioPlan.subtitleStyle"><b>字幕节奏</b>{{ data.audioPlan.subtitleStyle }}</span>
      </div>
      <div v-if="state" class="mergeProgress"><span><i :style="{ width: `${state.progress}%` }" /></span><small>{{ state.completedShots }}/{{ state.totalShots }} 个镜头 · {{ state.progress }}%</small></div>
      <el-button v-if="data.totalShots !== 1 || state?.status !== 'done'" type="primary" size="small" :loading="busy || working" :disabled="working" @click="merge">{{ displayButtonLabel }}</el-button>
      <a v-if="data.url" :href="`${data.url}?download=true`" download>下载成片</a>
    </div>
  </nodeSkeleton>
</template>

<script setup lang="ts">
import { computed, inject, ref } from "vue";
import { IconMovie } from "@tabler/icons-vue";
import { ElMessage } from "element-plus";
import nodeSkeleton from "../nodeSkeleton.vue";
import { statusText, type H3NodeData } from "../nodeSpecs";
import { productionContextKey } from "../productionContext";

const props = defineProps<{ id: string; data: H3NodeData; selected?: boolean }>();
const production = inject(productionContextKey, undefined);
const busy = ref(false);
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
  if (!production) return;
  busy.value = true;
  try { await production.merge(); }
  catch (error) { ElMessage.error(error instanceof Error ? error.message : "视频合并失败"); }
  finally { busy.value = false; }
}
</script>

<style scoped>
.mergeBody{display:grid;gap:10px}.mergeBody video{width:100%;border-radius:6px}.mergePlaceholder{display:grid;min-height:130px;place-items:center;align-content:center;gap:8px;border:1px dashed var(--el-border-color);border-radius:7px;background:var(--el-fill-color-light);color:var(--el-color-primary)}.mergePlaceholder span,.mergeBody p{margin:0;color:var(--el-text-color-secondary);font-size:11px;line-height:1.6}.mergeCapability{padding:7px 8px;border-radius:6px;background:var(--el-color-warning-light-9);color:var(--el-color-warning-dark-2);font-size:10px;line-height:1.5}.audioPlan{display:grid;gap:5px;padding:8px;border:1px solid var(--el-border-color-lighter);border-radius:7px;background:var(--el-fill-color-light);font-size:10px;line-height:1.45}.audioPlan>strong{color:var(--el-color-primary);font-size:10px}.audioPlan span{color:var(--el-text-color-secondary);white-space:pre-wrap;word-break:break-word}.audioPlan b{display:inline-block;min-width:54px;color:var(--el-text-color-regular);font-weight:600}.mergeBody a{color:var(--el-color-primary);font-size:11px;text-align:center}.mergeProgress{display:grid;gap:5px}.mergeProgress>span{height:5px;overflow:hidden;border-radius:5px;background:var(--el-fill-color-dark)}.mergeProgress i{display:block;height:100%;border-radius:inherit;background:var(--el-color-primary);transition:width .3s ease}.mergeProgress small{color:var(--el-text-color-secondary);font-size:10px}
</style>
