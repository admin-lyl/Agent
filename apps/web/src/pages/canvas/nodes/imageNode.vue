<template>
  <nodeSkeleton
    :id="id"
    :data="data"
    :selected="selected"
    node-type="image"
    :detail="data.attachmentId ? '创作附件' : data.mediaName ? '已选择' : ''">
    <div class="mediaArea" :class="{ empty: !data.url }" @dragover.prevent @drop.prevent="dropFile">
      <generationTime v-if="data.url" :timing="data.sourceImageTiming" status="succeeded"><img :src="data.url" :alt="data.mediaName || '画布图片'" draggable="false" /></generationTime>
      <button v-else class="uploadPlaceholder" type="button" @click.stop="pick">
        <IconPhotoPlus :size="22" aria-hidden="true" />
        <span>上传图片</span>
        <small>支持拖入 PNG / JPG / WEBP</small>
      </button>
      <div v-if="!data.url" class="libraryEntry">
        <el-button text size="small" :icon="IconFolders" @click.stop="pickFromLibrary">从素材库选择</el-button>
      </div>
      <el-input
        v-if="data.url"
        v-model="data.mediaName"
        class="fileName nodrag nopan"
        size="small"
        placeholder="图片名称"
        @pointerdown.stop />
    </div>
    <div v-if="data.url" class="imageTools nodrag nopan" @pointerdown.stop>
      <el-button text size="small" @click.stop="actions?.editImage(id)">编辑图片</el-button>
      <el-button text size="small" title="创建图片生成节点，自动带入这张参考图" @click.stop="actions?.branchInputs([id], 'imageGeneration')">图生图</el-button>
      <el-button text size="small" title="创建视频生成节点，自动使用这张图作为首帧" @click.stop="actions?.branchInputs([id], 'videoGeneration')">转视频</el-button>
    </div>
    <div class="nodeFooter">
      <span class="footerHint">{{ statusText[data.status ?? "idle"] }}</span>
      <div class="footerActions">
        <el-button text size="small" :icon="IconFolders" @click.stop="pickFromLibrary">素材库</el-button>
        <el-button text size="small" :loading="uploading" @click.stop="pick">更换</el-button>
      </div>
    </div>
    <input ref="fileInput" class="hiddenInput" type="file" accept="image/*" @change="onFileChange" />
  </nodeSkeleton>
</template>

<script setup lang="ts">
import { inject, ref } from "vue";
import { ElMessage } from "element-plus";
import { IconFolders, IconPhotoPlus } from "@tabler/icons-vue";
import { uploadMedia } from "../canvasApi";
import { statusText, type H3NodeData } from "../nodeSpecs";
import { canvasNodeActionsKey } from "../canvasContext";
import nodeSkeleton from "../nodeSkeleton.vue";
import generationTime from "../../../components/generationTime.vue";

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
  if ((event.dataTransfer?.files.length || 0) > 1) return; // The canvas imports a multi-file drop as separate nodes.
  const file = event.dataTransfer?.files?.[0];
  if (!file) return;
  event.stopPropagation();
  if (!file.type.startsWith("image/")) return ElMessage.warning("请拖入图片文件");
  await applyFile(file);
}

async function applyFile(file: File) {
  uploading.value = true;
  try {
    const uploaded = await uploadMedia(file);
    props.data.url = uploaded.url;
    props.data.mediaName = uploaded.name;
    props.data.status = "done";
    props.data.sourceImageTiming = undefined;
    props.data.sourceImageJobId = undefined;
    props.data.sourceImageAssetId = undefined;
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : "上传失败");
  } finally {
    uploading.value = false;
  }
}
</script>

<style scoped>
.imageTools{display:flex;justify-content:center;gap:4px}.imageTools .el-button{margin:0}
.mediaArea {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.mediaArea img {
  display: block;
  width: 100%;
  max-height: 320px;
  border-radius: var(--el-border-radius-small);
  object-fit: contain;
  background: var(--el-fill-color-darker);
}

.uploadPlaceholder {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  width: 100%;
  min-height: 118px;
  padding: 14px 8px;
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

.uploadPlaceholder span {
  font-size: 12px;
}

.uploadPlaceholder small {
  color: var(--el-text-color-placeholder);
  font-size: 10px;
}

.nodeFooter {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-top: 6px;
  color: var(--el-text-color-secondary);
  font-size: 11px;
}

.nodeFooter :deep(.el-button) {
  margin: 0;
  padding: 0 4px;
  font-size: 11px;
}

.footerActions {
  display: flex;
  align-items: center;
  gap: 2px;
}

.libraryEntry {
  display: flex;
  justify-content: center;
}

.libraryEntry :deep(.el-button) {
  margin: 0;
  font-size: 11px;
  color: var(--el-text-color-secondary);
}

.hiddenInput {
  display: none;
}

.fileName {
  --el-input-bg-color: var(--el-fill-color-blank);
}
</style>
