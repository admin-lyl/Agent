<template>
  <Teleport to="body">
    <section v-show="visible && promptVisible" ref="surface" class="nodeComposer nodrag nopan nowheel" :style="position" role="region"
             :aria-label="title + '提示词编辑区'" @pointerdown.stop @dblclick.stop @wheel.stop @contextmenu.stop>
      <div :id="targetId" class="composerBody"/>
    </section>
    <div v-show="visible" ref="toolbarSurface" class="nodeToolbarSurface nodrag nopan nowheel" :style="toolbarPosition"
         role="toolbar" aria-label="节点操作工具栏" @pointerdown.stop @dblclick.stop @wheel.stop @contextmenu.stop>
      <div :id="toolbarTarget"/>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import {ref} from 'vue';
defineProps<{ visible: boolean; promptVisible: boolean; title: string; targetId: string; toolbarTarget: string; position: Record<string, string>; toolbarPosition: Record<string, string> }>();
const surface = ref<HTMLElement>();
const toolbarSurface = ref<HTMLElement>();
defineExpose({element: surface, toolbarElement: toolbarSurface});
</script>

<style scoped>
.nodeComposer { position: fixed; z-index: 1900; box-sizing: border-box; width: 680px; max-width: calc(100vw - 24px); max-height: calc(100vh - 76px); overflow: auto; container-type: inline-size; border: 1px solid var(--el-border-color); border-radius: 18px; background: var(--h3-surface, var(--el-bg-color-overlay)); box-shadow: 0 20px 60px #0008; color: var(--el-text-color-primary); }
.composerBody { display: grid; min-width: 0; gap: 10px; padding: 16px; }
.nodeToolbarSurface { position: fixed; z-index: 1901; max-width: calc(100vw - 24px); }
.composerBody :deep(.promptFooter) { display: flex; align-items: center; gap: 10px; min-width: 0; padding-top: 10px; }
.composerBody :deep(.promptFooter .modelSelect) { flex: 0 1 250px; min-width: 100px; }
.composerBody :deep(.promptFooter .sendButton) { margin-left: auto; flex-shrink: 0; width: 36px; height: 36px; border-radius: 12px; }
@media (max-width: 600px) { .composerBody { padding: 12px; } .composerBody :deep(.promptFooter) { flex-wrap: wrap; } .composerBody :deep(.promptFooter .modelSelect) { flex-basis: calc(100% - 50px); } .composerBody :deep(.promptFooter .sendButton) { width: 44px; height: 44px; } }
</style>
