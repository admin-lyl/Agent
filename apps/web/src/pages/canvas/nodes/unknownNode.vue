<template>
  <nodeSkeleton
      :id="id"
      :data="data"
      :selected="selected"
      node-type="unknown"
      :detail="data.originalType || '外部节点'">
    <div class="unknownBody">
      <p>该节点来自其他版本或插件，暂不支持在 XiaoF Video 中编辑。</p>
      <code>{{ data.originalType || "unknown" }}</code>
    </div>
  </nodeSkeleton>
</template>

<script setup lang="ts">
import type {H3NodeData} from "../nodeSpecs";
import nodeSkeleton from "../nodeSkeleton.vue";

defineProps<{ id: string; data: H3NodeData & { originalType?: string }; selected?: boolean }>();
</script>

<style scoped>
.unknownBody {
  display: flex;
  flex-direction: column;
  gap: 8px;
  color: var(--el-text-color-secondary);
  font-size: 11px;
  line-height: 1.6;
}

.unknownBody p {
  margin: 0;
}

.unknownBody code {
  overflow: hidden;
  padding: 4px 6px;
  border-radius: var(--el-border-radius-small);
  background: var(--el-fill-color-lighter);
  color: var(--el-color-warning);
  font-size: 10px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
