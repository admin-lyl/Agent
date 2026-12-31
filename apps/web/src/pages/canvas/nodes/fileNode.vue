<template>
  <nodeSkeleton
      :id="id"
      :data="data"
      :selected="selected"
      node-type="file"
      :detail="data.mediaName || ''">
    <div class="fileBody">
      <IconFileText :size="22"/>
      <div class="fileText">
        <strong>{{ data.mediaName || data.label }}</strong>
        <small>{{ data.url ? '已生成文件' : '暂无文件' }}</small>
      </div>
      <a v-if="data.url" :href="data.url + (data.url.includes('?') ? '&' : '?') + 'download=1'" download class="fileDownload">下载</a>
    </div>
  </nodeSkeleton>
</template>

<script setup lang="ts">
import {IconFileText} from "@tabler/icons-vue";
import type {H3NodeData} from "../nodeSpecs";
import nodeSkeleton from "../nodeSkeleton.vue";

defineProps<{ id: string; data: H3NodeData; selected?: boolean }>();
</script>

<style scoped>
.fileBody {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 48px;
  color: var(--el-text-color-regular);
}

.fileText {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
}

.fileText strong {
  overflow: hidden;
  font-size: 12px;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.fileText small {
  color: var(--el-text-color-secondary);
  font-size: 10px;
}

.fileDownload {
  color: var(--el-color-primary);
  font-size: 12px;
  text-decoration: none;
}
</style>
