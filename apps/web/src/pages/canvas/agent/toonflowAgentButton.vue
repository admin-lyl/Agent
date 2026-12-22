<!--
  Extracted from Toonflow-app apps/web/src/pages/workspace/index.vue
  (0ba9f14796de2f8abc102538d2f8d6833867f18e).
  Copyright (c) 2026 HBAI-Ltd, MIT; see /toonflowAgentLicense.txt.
  Original visuals retained; opening the assistant is delegated to the host.
-->
<template>
  <el-tooltip content="创作助手" placement="top" :show-arrow="false" :hide-after="0" :trigger-keys="[]">
    <el-button
      class="agentButton"
      :class="{ standalone }"
      aria-label="打开创作助手"
      aria-controls="agentPanel"
      @click="emit('open')">
      <img class="agentLogo" src="/toonflowAgentLogo.svg" alt="" aria-hidden="true" />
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
  border: 1px solid color-mix(in srgb, #6edfdc 30%, var(--el-border-color-light));
  border-radius: 50%;
  background: linear-gradient(145deg, color-mix(in srgb, #96f9f0 15%, var(--el-bg-color-overlay)), var(--el-bg-color-overlay) 65%,
    color-mix(in srgb, #8588ff 18%, var(--el-bg-color-overlay)));
  box-shadow: inset 0 1px 0 #ffffff52;
  color: #f4fffe;
  overflow: hidden;
  isolation: isolate;
  transition: transform 180ms ease, box-shadow 180ms ease, border-color 180ms ease;
}

.agentButton.standalone {
  position: relative;
  left: auto;
}

.agentButton::before,
.agentButton::after {
  content: "";
  position: absolute;
  inset: 4px;
  border-radius: 50%;
  pointer-events: none;
}

.agentButton::before {
  z-index: -2;
  background: radial-gradient(ellipse at 22% 15%, #adfff0, transparent 50%), radial-gradient(ellipse at 85% 85%, #b29aff, transparent 55%),
    radial-gradient(ellipse at 85% 20%, #25dccc, transparent 50%), linear-gradient(150deg, #10aec1, #3765c6 60%, #765bd3);
  animation: agentFlow 5.4s linear infinite;
  filter: saturate(1.05);
  transition: filter 180ms ease;
}

.agentButton::after {
  z-index: -1;
  background: radial-gradient(ellipse 12% 18% at 50% 50%, #ffffffa6, #d3fff773 35%, transparent 80%),
    radial-gradient(ellipse at 32% 18%, #ffffff99, transparent 42%), radial-gradient(ellipse at 65% 95%, #17246070, transparent 65%);
  background-size: 160% 160%, 100% 100%, 100% 100%;
  background-position: 75% 85%, 0 0, 0 0;
  background-repeat: no-repeat;
  box-shadow: inset 0 0 0 1px #ffffff52, inset 0 2px 3px #ffffff80, inset 0 -3px 6px #16305b73;
  animation: agentShine 3.2s linear infinite;
}

.agentButton:hover::before {
  filter: saturate(1.2);
}

.agentButton:hover {
  transform: translateY(-1px);
  border-color: #87f2eb99;
  box-shadow: inset 0 1px 0 #ffffff70;
}

.agentButton:active {
  transform: scale(0.95);
}

.agentButton:focus-visible {
  outline: 2px solid var(--el-color-primary);
  outline-offset: 3px;
}

.agentButton .agentLogo {
  display: block;
  width: 24px;
  height: 24px;
  flex-shrink: 0;
  object-fit: contain;
}

@media (prefers-reduced-motion: reduce) {
  .agentButton { transition: none; }
  .agentButton::before,
  .agentButton::after { animation: none; }
}

@keyframes agentFlow {
  from { transform: rotate(0deg) scale(1); }
  25% { transform: rotate(90deg) scale(1.06, 1.02); }
  50% { transform: rotate(180deg) scale(1.02, 1.06); }
  75% { transform: rotate(270deg) scale(1.05, 1.03); }
  to { transform: rotate(360deg) scale(1); }
}

@keyframes agentShine {
  0%, 100% {
    background-size: 160% 160%, 100% 100%, 100% 100%;
    background-position: 75% 85%, 0 0, 0 0;
  }
  12.5% { background-position: 40% 98%, 0 0, 0 0; }
  25% {
    background-size: 180% 140%, 100% 100%, 100% 100%;
    background-position: 10% 75%, 0 0, 0 0;
  }
  37.5% { background-position: 2% 40%, 0 0, 0 0; }
  50% {
    background-size: 160% 160%, 100% 100%, 100% 100%;
    background-position: 25% 10%, 0 0, 0 0;
  }
  62.5% { background-position: 60% 2%, 0 0, 0 0; }
  75% {
    background-size: 140% 180%, 100% 100%, 100% 100%;
    background-position: 95% 25%, 0 0, 0 0;
  }
  87.5% { background-position: 98% 60%, 0 0, 0 0; }
}
</style>
