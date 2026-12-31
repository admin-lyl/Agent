<template>
  <div class="canvasEntry">
    <button class="canvasEntryCard" type="button" :disabled="disabled || busy" :aria-busy="busy"
            @click="emit('create')">
      <span class="canvasEntryPlus" aria-hidden="true"><IconPlus :size="21" :stroke-width="2"/></span>
      <strong>{{ busy ? '正在打开画布…' : pending ? '重试打开画布' : '新建画布' }}</strong>
    </button>
    <div class="canvasEntryLocation">
      <IconFolder :size="15" aria-hidden="true"/>
      <span :title="directory">{{ directory || '未选择工作目录' }}</span>
      <button type="button" :disabled="disabled || busy || pending" @click="emit('choose-directory')">
        {{ directory ? '更改保存位置' : '选择工作目录' }}
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import {IconFolder, IconPlus} from '@tabler/icons-vue';

defineProps<{ directory: string; busy: boolean; pending: boolean; disabled: boolean }>();
const emit = defineEmits<{ create: []; 'choose-directory': [] }>();
</script>

<style scoped>
.canvasEntry {
  width: 100%;
  text-align: left
}

.canvasEntryCard {
  position: relative;
  isolation: isolate;
  overflow: hidden;
  width: 100%;
  min-height: 160px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 24px 20px;
  border: 1px solid var(--h3-border);
  border-radius: 16px;
  color: var(--h3-text);
  background: var(--h3-surface);
  font: inherit;
  cursor: pointer;
  transition: border-color .18s, background-color .18s
}

.canvasEntryCard::before, .canvasEntryCard::after {
  position: absolute;
  inset: 0;
  border-radius: inherit;
  content: "";
  pointer-events: none
}

.canvasEntryCard::before {
  background-image: radial-gradient(ellipse at center, rgba(255, 255, 255, .1), rgba(255, 255, 255, .04) 48%, transparent 82%), radial-gradient(circle, rgba(235, 238, 240, .35) .8px, transparent 1px);
  background-size: 100% 100%, 18px 18px;
  opacity: .8
}

.canvasEntryCard::after {
  background-image: radial-gradient(circle, rgba(245, 247, 248, .75) .8px, transparent 1px);
  background-size: 18px 18px;
  mask-image: radial-gradient(ellipse at center, #000 45%, transparent 72%), radial-gradient(ellipse at center, #000 45%, transparent 72%);
  mask-size: 0% 0%, 0% 0%;
  mask-position: center, center;
  mask-repeat: no-repeat;
  mask-composite: exclude;
  animation: canvasParticlesSpread 5.2s linear infinite
}

.canvasEntryCard > span, .canvasEntryCard > strong {
  position: relative;
  z-index: 1
}

.canvasEntryCard:hover:not(:disabled) {
  border-color: var(--h3-border-strong);
  background-color: var(--h3-surface-hover)
}

.canvasEntryCard:hover:not(:disabled)::before {
  opacity: 1
}

.canvasEntryCard:hover:not(:disabled)::after {
  animation: none;
  mask-size: 200% 200%, 0% 0%
}

.canvasEntryPlus {
  display: grid;
  place-items: center;
  width: 58px;
  height: 40px;
  color: #141414;
  background: #f7f7f7;
  border: 1px solid #fff;
  border-radius: 12px;
  box-shadow: 0 3px 12px #0003
}

.canvasEntryCard strong {
  font-size: 14px;
  font-weight: 600;
  line-height: 1.4
}

.canvasEntryCard:focus-visible, .canvasEntryLocation button:focus-visible {
  outline: 2px solid var(--accent, var(--h3-accent));
  outline-offset: 4px
}

.canvasEntryCard:disabled {
  cursor: wait;
  opacity: .65
}

.canvasEntryLocation {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 12px;
  min-width: 0;
  color: var(--h3-text-muted);
  font-size: 12px
}

.canvasEntryLocation svg {
  flex-shrink: 0
}

.canvasEntryLocation > span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  flex: 1
}

.canvasEntryLocation button {
  flex-shrink: 0;
  border: 0;
  background: none;
  padding: 6px;
  color: var(--h3-accent);
  cursor: pointer;
  font: inherit
}

.canvasEntryLocation button:disabled {
  opacity: .45;
  cursor: default
}

@keyframes canvasParticlesSpread {
  0% {
    mask-size: 0% 0%, 0% 0%
  }
  50% {
    mask-size: 200% 200%, 0% 0%
  }
  100% {
    mask-size: 200% 200%, 200% 200%
  }
}

@media (prefers-reduced-motion: reduce) {
  .canvasEntryCard::after {
    animation: none;
    mask-size: 200% 200%, 0% 0%
  }
}

@media (max-width: 600px) {
  .canvasEntryCard {
    min-height: 154px;
    padding: 22px 14px
  }

  .canvasEntryLocation {
    font-size: 11px;
    gap: 5px
  }
}
</style>
