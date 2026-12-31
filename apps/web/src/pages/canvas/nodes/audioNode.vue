<template>
  <nodeSkeleton
      :id="id"
      :data="data"
      :selected="selected"
      node-type="audio"
      :detail="data.mediaName ? '已选择' : ''">
    <div class="audioBody" @dragover.prevent.stop @drop.prevent.stop="dropFile">
      <audio v-if="data.url" :src="data.url" controls class="audioPlayback"/>
      <button v-else class="uploadPlaceholder" type="button" @click.stop="pick">＋ 上传音频 / 从素材库选择</button>
    </div>
    <template #top>
      <el-button text :icon="IconFolders" @click.stop="pickFromLibrary">从素材库选择</el-button>
      <el-button text :loading="uploading" @click.stop="pick">{{ data.url ? '替换音频' : '上传音频' }}</el-button>
    </template>
    <input ref="fileInput" class="hiddenInput" type="file" accept="audio/*" @change="onFileChange"/>
  </nodeSkeleton>
</template>

<script setup lang="ts">
import {inject, ref} from "vue";
import {ElMessage} from "element-plus";
import {IconFolders} from "@tabler/icons-vue";
import {uploadMedia} from "../../../api/canvas";
import type {H3NodeData} from "../nodeSpecs";
import {canvasNodeActionsKey} from "../canvasContext";
import nodeSkeleton from "../nodeSkeleton.vue";

const props = defineProps<{ id: string; data: H3NodeData; selected?: boolean }>();
const actions = inject(canvasNodeActionsKey, undefined);
const fileInput = ref<HTMLInputElement>();
const uploading = ref(false);

function pick() {
  fileInput.value?.click();
}

function pickFromLibrary() {
  actions?.pickAssetForNode(props.id);
}

async function onFileChange(event: Event) {
  const file = (event.target as HTMLInputElement).files?.[0];
  if (file) await applyFile(file);
  if (fileInput.value) fileInput.value.value = "";
}

async function dropFile(event: DragEvent) {
  event.stopPropagation();
  const file = event.dataTransfer?.files?.[0];
  if (!file) return;
  if (!file.type.startsWith("audio/")) return ElMessage.warning("请拖入音频文件");
  await applyFile(file);
}

async function applyFile(file: File) {
  uploading.value = true;
  try {
    const uploaded = await uploadMedia(file);
    props.data.url = uploaded.url;
    props.data.mediaName = uploaded.name;
    props.data.status = "done";
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : "上传失败");
  } finally {
    uploading.value = false;
  }
}
</script>

<style scoped>
.audioBody {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.audioPlayback {
  display: block;
  width: 100%;
  min-height: 40px;
}

.uploadPlaceholder {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 92px;
  padding: 12px 8px;
  border: 1px dashed var(--el-border-color);
  border-radius: var(--el-border-radius-base);
  background: var(--el-fill-color-lighter);
  color: var(--el-text-color-secondary);
  cursor: pointer;
}

.uploadPlaceholder:hover {
  border-color: var(--el-color-primary);
  color: var(--el-color-primary);
}

.hiddenInput {
  display: none;
}
</style>
