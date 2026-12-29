<template>
  <Teleport to="body">
    <div
        v-if="visible"
        ref="panel"
        class="canvasMenuPanel addNodeMenu"
        :style="{ left: `${left}px`, top: `${top}px`, maxHeight: `${Math.max(80, windowHeight - 16)}px` }"
        role="dialog"
        aria-label="添加节点"
        @pointerdown.stop
        @wheel.stop
        @contextmenu.prevent>
      <div class="menuSearch">
        <IconSearch :size="14" aria-hidden="true"/>
        <input
            ref="searchInput"
            v-model="query"
            class="searchField"
            placeholder="搜索节点"
            aria-label="搜索节点"
            @keydown="onKeydown"/>
      </div>
      <div class="menuList" role="listbox" aria-label="节点列表">
        <template v-for="group in groups" :key="group.name">
          <div class="menuTitle">{{ group.name }}</div>
          <button
              v-for="item in group.items"
              :key="item.type"
              class="menuItem nodeItem"
              :class="{ active: item.type === activeItem?.type }"
              type="button"
              role="option"
              :aria-selected="item.type === activeItem?.type"
              @mouseenter="activeKey = item.type"
              @click="choose(item.type)">
            <span class="nodeIcon"><component :is="item.icon" :size="18" aria-hidden="true"/></span>
            <span class="nodeText">
              <strong>{{ item.label }}</strong>
              <small>{{ item.description }}</small>
            </span>
            <span class="menuHint">{{ item.category }}</span>
          </button>
        </template>
        <p v-if="!filtered.length" class="emptyResult">没有匹配的节点</p>
      </div>
      <div class="menuDivider"/>
      <button class="menuItem" type="button" @click="emit('upload')">
        <span class="nodeIcon"><IconUpload :size="18" aria-hidden="true"/></span>
        <span class="nodeText"><strong>上传文件</strong><small>图片或视频会直接生成素材节点</small></span>
      </button>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import {computed, nextTick, ref, watch} from "vue";
import {IconSearch, IconUpload} from "@tabler/icons-vue";
import type {MenuSpec, NodeType} from "../nodeSpecs";

const props = defineProps<{
  visible: boolean;
  x: number;
  y: number;
  items: MenuSpec[];
}>();
const emit = defineEmits<{ select: [type: NodeType]; upload: []; close: [] }>();
const panel = ref<HTMLElement>();
const searchInput = ref<HTMLInputElement>();
const query = ref("");
const activeKey = ref<string>();
const left = ref(props.x);
const top = ref(props.y);
const windowHeight = ref(window.innerHeight);

function place(x: number, y: number) {
  windowHeight.value = window.innerHeight;
  left.value = Math.max(8, Math.min(x, window.innerWidth - 308));
  top.value = Math.max(8, Math.min(y, window.innerHeight - Math.min(panel.value?.offsetHeight || 420, window.innerHeight - 16) - 8));
}

const filtered = computed(() => {
  const keyword = query.value.trim().toLocaleLowerCase();
  if (!keyword) return props.items;
  return props.items.filter((item) =>
      `${item.label} ${item.description} ${item.type}`.toLocaleLowerCase().includes(keyword));
});

const groups = computed(() => {
  const names = ["素材", "生成"] as const;
  return names
      .map((name) => ({name, items: filtered.value.filter((item) => item.category === name)}))
      .filter((group) => group.items.length);
});

const flat = computed(() => groups.value.flatMap((group) => group.items));
const activeItem = computed(() => flat.value.find((item) => item.type === activeKey.value) ?? flat.value[0]);

watch(() => props.visible, async (visible) => {
  if (!visible) return;
  query.value = "";
  activeKey.value = undefined;
  place(props.x, props.y);
  await nextTick();
  place(props.x, props.y);
  searchInput.value?.focus();
});

watch([() => props.x, () => props.y], ([x, y]) => {
  if (!props.visible) return;
  place(x, y);
});

watch(activeItem, (item) => {
  if (item && !activeKey.value) activeKey.value = item.type;
});

function choose(type: NodeType) {
  emit("select", type);
}

function onKeydown(event: KeyboardEvent) {
  if (event.isComposing) return;
  const index = flat.value.findIndex((item) => item.type === activeItem.value?.type);
  if (event.key === "ArrowDown") {
    event.preventDefault();
    const next = flat.value[(index + 1) % flat.value.length];
    if (next) activeKey.value = next.type;
  } else if (event.key === "ArrowUp") {
    event.preventDefault();
    const previous = flat.value[(index - 1 + flat.value.length) % flat.value.length];
    if (previous) activeKey.value = previous.type;
  } else if (event.key === "Enter") {
    event.preventDefault();
    if (activeItem.value) choose(activeItem.value.type);
  } else if (event.key === "Escape") {
    event.preventDefault();
    emit("close");
  }
}
</script>

<style scoped>
.addNodeMenu {
  width: 300px;
  max-height: 460px;
}

.menuSearch {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 2px 2px 6px;
  padding: 0 8px;
  border: 1px solid var(--el-border-color);
  border-radius: var(--el-border-radius-small);
  background: var(--el-fill-color-blank);
  color: var(--el-text-color-secondary);
}

.searchField {
  width: 100%;
  padding: 7px 0;
  border: 0;
  outline: none;
  background: transparent;
  color: var(--el-text-color-primary);
  font-size: 12px;
}

.menuList {
  overflow-y: auto;
  min-height: 0;
}

.menuSearch:focus-within {
  border-color: var(--el-color-primary);
}

.nodeItem {
  align-items: flex-start;
}

.nodeItem.active {
  background: var(--el-fill-color-light);
}

.nodeIcon {
  display: flex;
  flex: 0 0 28px;
  align-items: center;
  justify-content: center;
  height: 28px;
  border-radius: var(--el-border-radius-small);
  background: var(--el-fill-color-darker);
  color: var(--el-color-primary);
}

.nodeText {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 2px;
}

.nodeText strong {
  font-size: 13px;
  font-weight: 500;
}

.nodeText small {
  overflow: hidden;
  color: var(--el-text-color-secondary);
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.emptyResult {
  margin: 20px 0;
  color: var(--el-text-color-secondary);
  font-size: 12px;
  text-align: center;
}
</style>
