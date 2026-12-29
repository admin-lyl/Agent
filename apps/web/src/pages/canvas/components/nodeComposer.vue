<template>
  <Teleport to="body">
    <section v-show="visible" ref="surface" class="nodeComposer nodrag nopan nowheel" :style="position" role="region"
             :aria-label="title + '编辑区'" @pointerdown.stop @dblclick.stop @wheel.stop @contextmenu.stop>
      <header class="composerHead">
        <strong>{{ title }}</strong>
        <span v-if="status" class="composerStatus">{{ status }}</span>
        <button type="button" aria-label="收起节点编辑区" @click="emit('close')">完成 ×</button>
      </header>
      <div :id="targetId" class="composerBody"/>
      <details v-show="extrasAvailable" class="composerMore">
        <summary>更多操作</summary>
        <div :id="extrasTarget" class="composerMoreBody"/>
      </details>
    </section>
  </Teleport>
</template>

<script setup lang="ts">
import {ref} from 'vue';

defineProps<{
  visible: boolean;
  title: string;
  status?: string;
  targetId: string;
  extrasTarget: string;
  position: Record<string, string>;
  extrasAvailable?: boolean
}>();
const emit = defineEmits<{ close: [] }>();
const surface = ref<HTMLElement>();
defineExpose({element: surface});
</script>

<style scoped>
.nodeComposer {
  position: fixed;
  z-index: 2500;
  box-sizing: border-box;
  width: 680px;
  max-width: calc(100vw - 24px);
  max-height: calc(100vh - 76px);
  overflow: auto;
  container-type: inline-size;
  border: 1px solid var(--el-border-color);
  border-radius: 12px;
  background: var(--h3-surface, var(--el-bg-color-overlay));
  box-shadow: 0 20px 60px #0008;
  color: var(--el-text-color-primary)
}

.composerHead {
  position: sticky;
  top: 0;
  z-index: 2;
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 10px 12px;
  border-bottom: 1px solid var(--el-border-color);
  background: var(--h3-surface, var(--el-bg-color-overlay));
  font-size: 12px
}

.composerHead strong {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px
}

.composerStatus {
  max-width: 45%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--el-text-color-secondary);
  font-size: 11px
}

.composerHead button {
  border: 0;
  background: transparent;
  color: var(--el-color-primary);
  font: inherit;
  cursor: pointer
}

.composerBody {
  display: grid;
  min-width: 0;
  gap: 10px;
  padding: 12px
}

.composerMore {
  border-top: 1px solid var(--el-border-color)
}

.composerMore summary {
  padding: 10px 12px;
  color: var(--el-color-primary);
  cursor: pointer
}

.composerMoreBody {
  display: grid;
  min-width: 0;
  gap: 12px;
  padding: 4px 12px 12px
}
</style>
