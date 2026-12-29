<!--
  Extracted from Toonflow-app apps/web/src/pages/workspace/index.vue
  (0ba9f14796de2f8abc102538d2f8d6833867f18e).
  Copyright (c) 2026 HBAI-Ltd, MIT; see /toonflowAgentLicense.txt.
  Opening the assistant is delegated to the host; visuals follow the host theme.
-->
<template>
  <el-tooltip content="创作助手" placement="top" :show-arrow="false" :hide-after="0" :trigger-keys="[]">
    <el-button
        class="agentButton"
        :class="{ standalone }"
        aria-label="打开创作助手"
        aria-controls="agentPanel"
        @click="emit('open')">
      <img class="agentLogo" src="/toonflowAgentLogo.svg" alt="" aria-hidden="true"/>
    </el-button>
  </el-tooltip>
</template>

<script setup lang="ts">
defineProps<{ standalone?: boolean }>();
const emit = defineEmits<{ open: [] }>();
</script>

<style scoped>
.agentButton {
  position: absolute;
  left: calc(100% + 8px);
  width: 34px;
  height: 34px;
  flex-shrink: 0;
  margin: 0;
  padding: 0;
  border: 1px solid var(--h3-border-strong);
  border-radius: 50%;
  background: var(--h3-surface-raised);
  color: var(--h3-text);
  transition: background 180ms ease, border-color 180ms ease;
}

.agentButton.standalone {
  position: relative;
  left: auto;
}

.agentButton:hover {
  border-color: var(--h3-text-muted);
  background: var(--h3-surface-hover);
}

.agentButton:active {
  background: var(--h3-accent-soft);
}

.agentButton:focus-visible {
  outline: 2px solid var(--h3-focus);
  outline-offset: 3px;
}

.agentButton .agentLogo {
  display: block;
  width: 24px;
  height: 24px;
  flex-shrink: 0;
  object-fit: contain;
}

</style>
