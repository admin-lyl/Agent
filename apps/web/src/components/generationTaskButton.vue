<template>
  <button class="generationTaskButton" :class="{ working: running > 0, uncertain: !!error || checking > 0, iconOnly }" type="button"
    aria-haspopup="dialog" :aria-expanded="opened" aria-label="查看生成任务" :title="iconOnly ? `${label}${active.length ? ` · ${active.length}` : ''}` : undefined" @click="open()">
    <IconLoader2 v-if="running > 0 && !error" :size="iconOnly ? 18 : 16" class="spinning" />
    <IconAlertCircle v-else-if="error || checking" :size="iconOnly ? 18 : 16" />
    <IconListDetails v-else :size="iconOnly ? 18 : 16" />
    <span v-if="!iconOnly">{{ label }}</span>
    <span v-if="!iconOnly && active.length && !error" class="taskCount">{{ active.length }}</span>
    <i v-if="unreadFailures.size" class="failureDot" aria-label="有新的失败任务" />
  </button>
</template>
<script setup lang="ts">
import { computed } from "vue";
import { IconAlertCircle, IconListDetails, IconLoader2 } from "@tabler/icons-vue";
import { useGenerationTasks } from "../lib/generationTasks";
defineProps<{ iconOnly?: boolean }>();
const { opened, error, running, queued, checking, active, unreadFailures, open } = useGenerationTasks();
const label = computed(() => error.value ? "状态连接异常" : running.value ? "生成中" : queued.value ? "等待中" : checking.value ? "状态待确认" : "生成任务");
</script>
<style scoped>
.generationTaskButton { position: relative; display: inline-flex; align-items: center; gap: 7px; flex-shrink: 0; min-height: 34px; padding: 7px 11px; border: 1px solid #3b4238; border-radius: 8px; background: #20251e; color: #c7d0c0; font-size: 12px; cursor: pointer; }
.generationTaskButton:hover { border-color: #81965c; background: #293022; }
.generationTaskButton:focus-visible { outline: 2px solid var(--h3-accent); outline-offset: 3px; }
.working { color: var(--h3-accent); border-color: #586f35; }
.uncertain { color: #e3b86a; }
.generationTaskButton.iconOnly { width: 28px; height: 28px; min-height: 28px; padding: 0; justify-content: center; border: 0; border-radius: var(--el-border-radius-base); background: transparent; }
.generationTaskButton.iconOnly:hover { background: var(--el-fill-color-light); }
.iconOnly .failureDot { right: 1px; top: 1px; width: 6px; height: 6px; }
.taskCount { min-width: 18px; padding: 1px 5px; border-radius: 5px; background: #b8ff4520; text-align: center; font-variant-numeric: tabular-nums; }
.failureDot { position: absolute; right: -3px; top: -3px; width: 8px; height: 8px; border-radius: 50%; background: #f47772; }
.spinning { animation: taskSpin 1.4s linear infinite; }
@keyframes taskSpin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .spinning { animation: none; } }
@media (any-pointer: coarse) { .generationTaskButton.iconOnly { width: 36px; height: 36px; } }
</style>
