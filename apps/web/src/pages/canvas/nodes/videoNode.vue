<template>
  <nodeSkeleton
      :id="id"
      :data="data"
      :selected="selected"
      node-type="video" media-bleed media-adaptive
      :detail="data.mediaName ? '已选择' : ''">
    <div class="assetMedia" :class="{ empty: !data.url }" @dragover.prevent.stop @drop.prevent.stop="dropFile">
      <video v-if="data.url" :src="data.url" controls muted playsinline preload="metadata" aria-label="视频素材预览"/>
      <button v-else class="uploadPlaceholder" type="button" @click.stop="pick">＋ 上传视频 / 从素材库选择</button>
    </div>
    <template #bottom>
      <div class="mediaArea" :class="{ empty: !data.url }" @dragover.prevent.stop @drop.prevent.stop="dropFile">
        <videoMedia v-if="data.url" :src="data.url"/>
        <div v-if="data.url" class="assetComposer">
          <el-input v-model="data.mediaName" class="fileName nodrag nopan" size="small" placeholder="视频名称"
                    aria-label="视频名称" @pointerdown.stop/>
        </div>
        <div v-else class="emptyAssetActions">
          <el-button type="primary" size="small" :icon="IconVideoPlus" @click.stop="pick">上传视频</el-button>
          <el-button text size="small" :icon="IconFolders" @click.stop="pickFromLibrary">从素材库选择</el-button>
          <small>也可以拖入 MP4 / WEBM / MOV</small>
        </div>
      </div>
      <div class="nodeFooter">
        <span class="footerHint">{{ statusText[data.status ?? "idle"] }}</span>
        <div class="footerActions">
          <el-button v-if="data.url" text size="small" @click.stop="actions?.saveNodeToAssets(id)">添加到素材库
          </el-button>
          <el-button text size="small" :icon="IconFolders" @click.stop="pickFromLibrary">素材库</el-button>
          <el-button text size="small" :loading="uploading" @click.stop="pick">更换</el-button>
        </div>
      </div>
    </template>
    <input ref="fileInput" class="hiddenInput" type="file" accept="video/*" @change="onFileChange"/>
  </nodeSkeleton>
</template>

<script setup lang="ts">
import {inject, ref} from "vue";
import {ElMessage} from "element-plus";
import {IconFolders, IconVideoPlus} from "@tabler/icons-vue";
import {uploadMedia} from "../../../api/canvas";
import {statusText, type H3NodeData} from "../nodeSpecs";
import {canvasNodeActionsKey} from "../canvasContext";
import nodeSkeleton from "../nodeSkeleton.vue";
import videoMedia from '../../../components/media/videoMedia.vue';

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
  if (!file.type.startsWith("video/")) return ElMessage.warning("请拖入视频文件");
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
.mediaArea {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.assetComposer {
  display: grid;
  gap: 8px;
  min-height: 36px
}

.emptyAssetActions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px
}

.emptyAssetActions small {
  color: var(--el-text-color-secondary);
  font-size: 10px
}

.assetMedia {
  overflow: hidden;
  background: var(--el-fill-color-darker)
}

.assetMedia video {
  display: block;
  width: auto;
  height: auto;
  max-width: min(100%, 160px);
  max-height: min(48vh, 130px);
  object-fit: contain
}

.assetMedia.empty {
  display: grid;
  place-items: center;
  min-width: min(180px, 60vw);
  min-height: 118px
}

.assetMedia .uploadPlaceholder {
  height: 100%;
  border: 0
}

.mediaArea video {
  display: block;
  width: 100%;
  max-height: 320px;
  border-radius: var(--el-border-radius-small);
  background: #000;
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
</style>
