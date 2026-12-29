<template>
  <el-dialog
      v-model="visible"
      title="画布节点搜索"
      width="min(480px, calc(100vw - 32px))"
      align-center
      append-to-body
      @opened="searchInput?.focus()">
    <div class="nodeSearch">
      <el-input
          ref="searchInput"
          v-model="query"
          :prefix-icon="IconSearch"
          placeholder="搜索节点名称或类型"
          clearable
          @keydown="navigateResults"/>
      <div class="resultList" role="listbox" aria-label="画布节点">
        <button
            v-for="(item, index) in results"
            :key="item.node.id"
            class="nodeResult"
            type="button"
            role="option"
            :aria-selected="activeIndex === index"
            @mouseenter="activeIndex = index"
            @click="selectNode(index)">
          <span class="nodeLabel">{{ item.label }}</span>
          <span class="nodeType">{{ item.typeLabel }}</span>
        </button>
        <p v-if="!results.length" class="empty">没有匹配的节点</p>
      </div>
    </div>
  </el-dialog>
</template>

<script setup lang="ts">
import {computed, nextTick, ref, watch} from "vue";
import {useVueFlow, type GraphNode} from "@vue-flow/core";
import {IconSearch} from "@tabler/icons-vue";
import {specOf} from "../nodeSpecs";

const props = defineProps<{ disabled?: boolean }>();
const flow = useVueFlow();
const visible = ref(false);
const query = ref("");
const activeIndex = ref(0);
const searchInput = ref<{ focus: () => void }>();
const resultList = ref<HTMLElement>();

const results = computed(() => {
  const keyword = query.value.trim().toLocaleLowerCase();
  return flow.getNodes.value
      .filter((node) => !node.hidden)
      .map((node) => ({
        node,
        label: String(node.data?.label || specOf(node.type)?.label || "未命名节点"),
        typeLabel: node.type === "canvasGroup" ? "分组" : specOf(node.type)?.label ?? node.type ?? "",
      }))
      .filter((item) => `${item.label} ${item.typeLabel} ${item.node.id}`.toLocaleLowerCase().includes(keyword));
});

watch(query, () => {
  activeIndex.value = 0;
});
watch(activeIndex, async (index) => {
  await nextTick();
  resultList.value?.children[index]?.scrollIntoView({block: "nearest"});
});
watch(() => props.disabled, (disabled) => {
  if (disabled) visible.value = false;
});

function open() {
  if (props.disabled) return;
  query.value = "";
  activeIndex.value = 0;
  visible.value = true;
}

function navigateResults(event: KeyboardEvent) {
  if (event.isComposing || !["ArrowDown", "ArrowUp", "Enter"].includes(event.key)) return;
  event.preventDefault();
  if (event.key === "ArrowDown") activeIndex.value = Math.min(activeIndex.value + 1, results.value.length - 1);
  else if (event.key === "ArrowUp") activeIndex.value = Math.max(activeIndex.value - 1, 0);
  else void selectNode(activeIndex.value);
}

async function selectNode(index: number) {
  const node = results.value[index]?.node as GraphNode | undefined;
  if (!node) return;
  visible.value = false;
  flow.removeSelectedElements();
  flow.addSelectedNodes([node]);
  await nextTick();
  await flow.fitView({nodes: [node.id], padding: 0.4, maxZoom: 1.4, duration: 220});
}

defineExpose({open});
</script>

<style scoped>
.nodeSearch {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.resultList {
  max-height: min(360px, 50vh);
  overflow-y: auto;
}

.nodeResult {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  width: 100%;
  padding: 10px 12px;
  border: 0;
  border-radius: var(--el-border-radius-base);
  background: transparent;
  color: var(--el-text-color-primary);
  font-size: 13px;
  text-align: left;
  cursor: pointer;
}

.nodeResult[aria-selected="true"] {
  background: var(--el-color-primary-light-9);
}

.nodeResult .nodeLabel {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.nodeResult .nodeType {
  flex-shrink: 0;
  color: var(--el-text-color-secondary);
  font-size: 12px;
}

.empty {
  margin: 24px 0;
  color: var(--el-text-color-secondary);
  text-align: center;
}
</style>
