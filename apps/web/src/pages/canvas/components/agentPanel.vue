<template>
  <aside class="agentPanel" aria-label="创作助手">
    <header><strong>创作助手 · 单镜精修</strong><el-button text :icon="IconX" aria-label="关闭助手" @click="emit('close')" /></header>
    <div class="conversation">
      <p class="notice">{{ selectedShot ? "当前镜头：" + selectedShot.title : "请先选中一个分镜脚本或视频生成节点。" }}</p>
      <p class="notice">建议确认后才修改画布，不自动生成视频。人物、场景与起始状态保持约束；结束状态变化会同步后镜承接。</p>
      <p v-if="disabled" class="warning">制作进行中，暂时不能生成或应用建议。</p>
      <p v-if="requestText" class="request">{{ requestText }}</p>
      <p v-if="pending" role="status">正在结合镜头与故事设定生成建议，最多约一分钟…</p>
      <p v-if="error" class="warning" role="alert">{{ error }}</p>
      <section v-if="proposal && before" class="proposal" aria-label="修改提案">
        <strong>{{ proposal.source === "qwen" ? "本地 Qwen 建议" : "本地规则回退" }}</strong>
        <p class="notice">{{ proposal.reason }}</p>
        <article v-for="change in changes" :key="change.key" class="difference">
          <b>{{ change.label }}</b><small>修改前</small><p>{{ change.before || "（空）" }}</p>
          <small>修改后</small><p class="after">{{ change.after || "（空）" }}</p>
        </article>
        <p v-if="!changes.length" class="notice">没有检测到字段变化。</p>
        <p v-if="stale" class="warning">选中镜头或内容已变化，请重新生成建议。</p>
        <p v-if="applied" role="status">已应用到脚本和视频节点。生成新版本后可重新选片。</p>
        <div class="actions"><el-button type="primary" :disabled="disabled || stale || applied || !changes.length" @click="apply">确认应用</el-button><el-button :disabled="applied" @click="discard">放弃提案</el-button></div>
      </section>
    </div>
    <form class="composer" @submit.prevent="send">
      <textarea v-model="draft" rows="3" maxlength="2000" :disabled="!selectedShot || disabled" placeholder="例如：保留人物服装和黄昏海边环境，让动作更克制，结尾停在人物回头的状态" aria-label="镜头修改要求" @keydown.enter.exact.prevent="send" />
      <el-button type="primary" :disabled="!draft.trim() || !selectedShot || disabled || pending" :loading="pending" @click="send">生成建议</el-button>
    </form>
  </aside>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from "vue";
import { IconX } from "@tabler/icons-vue";
import { userFacingApiError } from "../../../lib/apiErrors";
import type { AssistantProposal, AssistantShot } from "../shotEditing";

const props = defineProps<{ canvasId: string; selectedShot?: AssistantShot; disabled?: boolean }>();
const emit = defineEmits<{ close: []; apply: [proposal: AssistantProposal, before: AssistantShot] }>();
const draft = ref("");
const requestText = ref("");
const pending = ref(false);
const error = ref("");
const before = ref<AssistantShot>();
const proposal = ref<AssistantProposal>();
const applied = ref(false);
let controller: AbortController | undefined;
const fields = [
  ["script", "镜头脚本"], ["videoPrompt", "视频提示词"], ["camera", "运镜"], ["transition", "转场说明"],
  ["storyBeat", "剧情推进"], ["action", "动作"], ["endState", "结束状态"],
] as const;
const changes = computed(() => fields.map(([key, label]) => ({ key, label, before: before.value?.[key] || "", after: proposal.value?.[key] || "" })).filter(item => item.before !== item.after));
const stale = computed(() => JSON.stringify(props.selectedShot) !== JSON.stringify(before.value));
function discard() { proposal.value = undefined; before.value = undefined; applied.value = false; }
function apply() {
  if (!proposal.value || !before.value || stale.value || props.disabled || applied.value || !changes.value.length) return;
  emit("apply", proposal.value, before.value);
  applied.value = true;
}
async function send() {
  const message = draft.value.trim();
  if (!message || !props.selectedShot || props.disabled || pending.value) return;
  discard();
  before.value = JSON.parse(JSON.stringify(props.selectedShot)) as AssistantShot;
  requestText.value = message;
  error.value = "";
  pending.value = true;
  const requestController = new AbortController();
  controller = requestController;
  const timeout = setTimeout(() => requestController.abort(), 75_000);
  try {
    const response = await fetch("/api/agent/chat", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ canvasId: props.canvasId, message, shot: before.value }), signal: requestController.signal });
    const payload = await response.json() as { message?: string; data?: { proposal?: AssistantProposal } };
    if (!response.ok || !payload.data?.proposal) throw new Error(payload.message || "未能生成修改建议");
    proposal.value = payload.data.proposal;
  } catch (caught) {
    error.value = requestController.signal.aborted ? "请求已取消或超时，请稍后重试。" : userFacingApiError(caught, "创作助手暂时不可用，请检查后端连接。");
  } finally { clearTimeout(timeout); pending.value = false; controller = undefined; }
}
onBeforeUnmount(() => controller?.abort());
</script>

<style scoped>
.agentPanel{position:absolute;right:14px;bottom:14px;z-index:2100;display:flex;width:min(430px,calc(100% - 28px));max-height:calc(100% - 28px);flex-direction:column;border:1px solid var(--el-border-color);border-radius:8px;background:var(--el-bg-color-overlay);box-shadow:var(--el-box-shadow-light)}
header{display:flex;align-items:center;justify-content:space-between;padding:8px 12px;border-bottom:1px solid var(--el-border-color-lighter);font-size:13px}.conversation{display:grid;gap:10px;min-height:130px;padding:12px;overflow-y:auto;font-size:12px;line-height:1.6}.conversation p{margin:0;white-space:pre-wrap;word-break:break-word}.notice{color:var(--el-text-color-secondary);font-size:11px}.warning{color:var(--el-color-warning-dark-2)}.request{padding:8px;background:var(--el-color-primary-light-9);border-radius:6px}.proposal{display:grid;gap:10px}.difference{display:grid;gap:5px;padding:8px;border:1px solid var(--el-border-color-lighter);border-radius:6px}.difference small{color:var(--el-text-color-secondary)}.difference p{padding:6px;background:var(--el-fill-color-light);max-height:180px;overflow:auto}.difference p.after{background:var(--el-color-success-light-9)}.actions{display:flex;gap:6px}.composer{display:grid;gap:8px;padding:10px;border-top:1px solid var(--el-border-color-lighter)}textarea{width:100%;box-sizing:border-box;padding:8px;border:1px solid var(--el-border-color);border-radius:5px;background:var(--el-fill-color-blank);color:var(--el-text-color-primary);resize:vertical;font:inherit;font-size:12px}.composer .el-button{justify-self:end}
</style>
