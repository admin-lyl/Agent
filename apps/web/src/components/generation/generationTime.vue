<template>
  <div class="generationTime" :class="{ hasTiming: !!label }">
    <slot/>
    <span v-if="label" class="timeBadge" role="note">{{ label }}</span>
  </div>
</template>

<script setup lang="ts">
import {computed, onBeforeUnmount, onMounted, ref} from 'vue';
import {generationDurationLabel, type GenerationTiming} from '@h3-video/shared/generationTiming';

const props = defineProps<{ timing?: GenerationTiming; status?: 'running' | 'succeeded' | 'stopped' }>();
const now = ref(Date.now());
const label = computed(() => generationDurationLabel(props.timing, props.status || 'succeeded', now.value));
let clock: ReturnType<typeof setInterval> | undefined;
onMounted(() => {
  clock = setInterval(() => {
    if (props.status === 'running' && props.timing?.runStartedAt) now.value = Date.now();
  }, 1000);
});
onBeforeUnmount(() => {
  if (clock) clearInterval(clock);
});
</script>

<style scoped>
.generationTime {
  position: relative;
  min-width: 0;
}

.timeBadge {
  position: absolute;
  z-index: 4;
  top: 7px;
  left: 7px;
  max-width: calc(100% - 14px);
  padding: 5px 7px;
  border: 1px solid #ffffff30;
  border-radius: 6px;
  background: #15191de8;
  color: #f2f5ec;
  font-size: 11px;
  line-height: 1.3;
  white-space: nowrap;
  pointer-events: none;
  opacity: 0;
  transition: opacity .12s ease;
}

.hasTiming:hover .timeBadge, .hasTiming:focus-within .timeBadge {
  opacity: 1;
}
</style>
