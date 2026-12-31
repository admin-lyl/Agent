<template>
  <Teleport to="body">
    <div
        v-if="visible"
        ref="panel"
        class="canvasMenuPanel"
        :style="{ left: `${left}px`, top: `${top}px` }"
        role="menu"
        @pointerdown.stop
        @contextmenu.prevent>
      <template v-for="item in items" :key="item.key">
        <div v-if="item.key === 'divider'" class="menuDivider"/>
        <button
            v-else
            class="menuItem"
            :class="{ danger: item.danger }"
            type="button"
            role="menuitem"
            :disabled="item.disabled"
            @click="!item.disabled && emit('select', item.key)">
          <component :is="item.icon" v-if="item.icon" :size="15" aria-hidden="true"/>
          <span>{{ item.label }}</span>
          <span v-if="item.hint" class="menuHint">{{ item.hint }}</span>
        </button>
      </template>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import {computed, nextTick, ref, watch, type Component} from "vue";

export type ContextMenuItem = {
  key: string;
  label: string;
  icon?: Component;
  hint?: string;
  disabled?: boolean;
  danger?: boolean;
};

const props = defineProps<{
  visible: boolean;
  x: number;
  y: number;
  items: ContextMenuItem[];
}>();
const emit = defineEmits<{ select: [key: string]; close: [] }>();
const panel = ref<HTMLElement>();
const left = ref(props.x);
const top = ref(props.y);

const width = computed(() => 220);
const height = computed(() => props.items.length * 37 + 12);

watch(() => props.visible, async (visible) => {
  if (!visible) return;
  await nextTick();
  left.value = Math.max(8, Math.min(props.x, window.innerWidth - width.value - 8));
  top.value = Math.max(8, Math.min(props.y, Math.max(8, window.innerHeight - Math.min(height.value, window.innerHeight - 16) - 8)));
});

watch([() => props.x, () => props.y], ([x, y]) => {
  left.value = Math.max(8, Math.min(x, window.innerWidth - width.value - 8));
  top.value = Math.max(8, Math.min(y, Math.max(8, window.innerHeight - Math.min(height.value, window.innerHeight - 16) - 8)));
});

defineExpose({contains: (target: Node) => !!panel.value?.contains(target)});
</script>

<style scoped>
.menuItem.danger {
  color: var(--el-color-danger);
}
</style>
