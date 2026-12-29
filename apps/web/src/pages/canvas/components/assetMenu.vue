<template>
  <Teleport to="body">
    <div
        v-if="visible && entry"
        ref="panel"
        class="canvasMenuPanel assetMenu"
        :style="{ left: `${left}px`, top: `${top}px` }"
        role="menu"
        :aria-label="entry.name"
        @pointerdown.stop
        @contextmenu.prevent>
      <div class="menuTitle" dir="auto">{{ entry.name }}</div>
      <button
          v-if="entry.type === 'file' && canInsert"
          class="menuItem"
          type="button"
          role="menuitem"
          @click="emit('command', 'insert')">
        <span>插入到画布</span>
      </button>
      <button
          v-if="entry.type === 'file' && canSelect"
          class="menuItem"
          type="button"
          role="menuitem"
          @click="emit('command', 'pick')">
        <span>选择这个素材</span>
      </button>
      <button class="menuItem" type="button" role="menuitem" @click="emit('command', 'rename')">
        <span>重命名</span>
      </button>
      <button class="menuItem" type="button" role="menuitem" @click="emit('command', 'move')">
        <span>移动到…</span>
      </button>
      <button
          v-if="entry.type === 'file'"
          class="menuItem"
          type="button"
          role="menuitem"
          @click="emit('command', 'download')">
        <span>下载</span>
      </button>
      <div class="menuDivider"/>
      <button class="menuItem danger" type="button" role="menuitem" @click="emit('command', 'delete')">
        <span>删除</span>
      </button>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import {computed, nextTick, ref, watch} from "vue";
import type {AssetEntry} from "../../../api/assets";

const props = defineProps<{
  visible: boolean;
  x: number;
  y: number;
  entry?: AssetEntry;
  canInsert?: boolean;
  canSelect?: boolean;
}>();
const emit = defineEmits<{ command: [key: string]; close: [] }>();
const panel = ref<HTMLElement>();
const left = ref(props.x);
const top = ref(props.y);

const height = computed(() => {
  const rows = 4 + (props.entry?.type === "file" ? 2 : 0);
  return rows * 35 + 34;
});

function place(x: number, y: number) {
  left.value = Math.max(8, Math.min(x, window.innerWidth - 220 - 8));
  top.value = Math.max(8, Math.min(y, window.innerHeight - height.value - 8));
}

watch(
    () => props.visible,
    async (visible) => {
      if (!visible) return;
      await nextTick();
      place(props.x, props.y);
    },
);

watch([() => props.x, () => props.y], ([x, y]) => place(x, y));
</script>

<style scoped>
.assetMenu {
  min-width: 200px;
  max-width: 260px;
}

.assetMenu .menuItem.danger {
  color: var(--el-color-danger);
}

.assetMenu .menuTitle {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
