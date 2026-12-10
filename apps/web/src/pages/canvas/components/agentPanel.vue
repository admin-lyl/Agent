<template>
  <aside class="agentPanel" aria-label="创作助手">
    <header class="agentHeader">
      <div class="agentTitle">
        <span class="agentDot" aria-hidden="true" />
        <strong>创作助手</strong>
      </div>
      <el-button text :icon="IconX" size="small" aria-label="关闭助手" @click="emit('close')" />
    </header>
    <div ref="list" class="conversation">
      <p class="systemMessage">描述你的创作目标，助手会结合当前画布给出建议。</p>
      <div v-for="(item, index) in messages" :key="index" :class="['chatMessage', item.role]">{{ item.text }}</div>
      <p v-if="pending" class="chatMessage assistant">正在思考…</p>
    </div>
    <form class="composer" @submit.prevent="send">
      <textarea
        v-model="draft"
        rows="2"
        placeholder="例如：帮我规划一条 15 秒的短视频流程"
        aria-label="发送给创作助手"
        @keydown.enter.exact.prevent="send" />
      <el-button type="primary" :disabled="!draft.trim() || pending" :loading="pending" @click="send">发送</el-button>
    </form>
  </aside>
</template>

<script setup lang="ts">
import { nextTick, ref } from "vue";
import { IconX } from "@tabler/icons-vue";
import { userFacingApiError } from "../../../lib/apiErrors";

const props = defineProps<{ canvasId: string }>();
const emit = defineEmits<{ close: [] }>();
const draft = ref("");
const pending = ref(false);
const messages = ref<{ role: "user" | "assistant"; text: string }[]>([]);
const list = ref<HTMLElement>();

async function send() {
  const text = draft.value.trim();
  if (!text || pending.value) return;
  draft.value = "";
  messages.value.push({ role: "user", text });
  pending.value = true;
  await scrollToBottom();
  try {
    const response = await fetch("/api/agent/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: text, canvasId: props.canvasId }),
    });
    if (!response.ok || !response.body) throw new Error(`请求失败（HTTP ${response.status}）`);
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const frames = buffer.split("\n\n");
      buffer = frames.pop() ?? "";
      for (const frame of frames) {
        const data = frame.replace(/^data: /, "").trim();
        if (!data || data === "[DONE]") continue;
        try {
          const payload = JSON.parse(data) as { text?: string };
          if (payload.text) messages.value.push({ role: "assistant", text: payload.text });
        } catch {
          /* 忽略无法解析的帧 */
        }
      }
      await scrollToBottom();
    }
  } catch (error) {
    messages.value.push({ role: "assistant", text: userFacingApiError(error, "创作助手暂时不可用，请确认 H3-Video 后端仍在运行。") });
  } finally {
    pending.value = false;
    await scrollToBottom();
  }
}

async function scrollToBottom() {
  await nextTick();
  if (list.value) list.value.scrollTop = list.value.scrollHeight;
}
</script>

<style scoped>
.agentPanel {
  position: absolute;
  right: 14px;
  bottom: 14px;
  z-index: 2100;
  display: flex;
  width: min(340px, calc(100% - 28px));
  max-height: min(560px, calc(100% - 28px));
  flex-direction: column;
  border: 1px solid var(--el-border-color);
  border-radius: var(--el-border-radius-base);
  background: var(--el-bg-color-overlay);
  box-shadow: var(--el-box-shadow-light);
}

.agentHeader {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 10px;
  border-bottom: 1px solid var(--el-border-color-lighter);
}

.agentTitle {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
}

.agentDot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--el-color-primary);
  box-shadow: 0 0 8px var(--el-color-primary);
}

.conversation {
  display: flex;
  min-height: 120px;
  flex: 1;
  flex-direction: column;
  gap: 8px;
  padding: 10px;
  overflow-y: auto;
  font-size: 12px;
  line-height: 1.6;
}

.systemMessage {
  margin: 0;
  color: var(--el-text-color-secondary);
  font-size: 11px;
}

.chatMessage {
  max-width: 92%;
  padding: 7px 10px;
  border-radius: var(--el-border-radius-base);
  white-space: pre-wrap;
  word-break: break-word;
}

.chatMessage.user {
  align-self: flex-end;
  background: var(--el-color-primary-light-9);
}

.chatMessage.assistant {
  align-self: flex-start;
  background: var(--el-fill-color-light);
}

.composer {
  display: flex;
  gap: 8px;
  padding: 8px 10px 10px;
  border-top: 1px solid var(--el-border-color-lighter);
}

.composer textarea {
  flex: 1;
  min-width: 0;
  padding: 6px 8px;
  border: 1px solid var(--el-border-color);
  border-radius: var(--el-border-radius-small);
  outline: none;
  background: var(--el-fill-color-blank);
  color: var(--el-text-color-primary);
  font-size: 12px;
  line-height: 1.5;
  resize: none;
}

.composer textarea:focus {
  border-color: var(--el-color-primary);
}
</style>
