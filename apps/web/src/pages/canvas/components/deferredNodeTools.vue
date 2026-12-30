<template>
  <el-button v-if="media" text :icon="IconFolders" :disabled="!data.url" @click="actions?.saveNodeToAssets(id)">添加到素材库</el-button>
  <template v-if="image">
    <el-button text @click="later('全景图')">全景图</el-button>
    <el-button text :disabled="!data.url || busy" @click="edit('编辑图片')">编辑图片</el-button>
    <el-button text :disabled="!data.url || busy" @click="edit('涂抹重画', 'inpaint')">涂抹重画</el-button>
    <el-button text :disabled="!data.url || busy" @click="edit('调整光线', 'lighting')">调整光线</el-button>
    <el-button text :disabled="!data.url || busy" @click="edit('更换视角', 'angle')">更换视角</el-button>
    <el-button text @click="later('分格切图')">分格切图</el-button>
  </template>
  <template v-if="video">
    <el-button v-for="tool in ['片段重拍', '提取声音', '分离音视频', '截取片段', '逐帧拉片']" :key="tool" text @click="later(tool)">{{ tool }}</el-button>
  </template>
  <template v-if="media && nodeType.endsWith('Generation') && !data.agentManaged">
    <el-button text :disabled="busy || replacing" @click="actions?.pickAssetForNode(id)">从素材库替换</el-button>
    <el-button text :disabled="busy || replacing" :loading="replacing" @click="pickReplacement">替换结果</el-button>
  </template>
  <el-dropdown v-if="media" trigger="click" @command="later">
    <el-button text>更多<IconChevronDown :size="14"/></el-button>
    <template #dropdown><el-dropdown-menu>
      <el-dropdown-item :command="image ? '图片增强' : '视频增强'">{{ image ? '图片增强' : '视频增强' }}</el-dropdown-item>
    </el-dropdown-menu></template>
  </el-dropdown>
  <el-button v-if="data.url" text @click="previewOpen = true">全屏预览</el-button>
  <a v-if="data.url" :href="data.url + (data.url.includes('?') ? '&' : '?') + 'download=1'" download class="toolbarDownload" title="下载" aria-label="下载"><IconDownload :size="16"/></a>
  <input ref="replacementInput" class="hiddenInput" type="file" :accept="video ? 'video/*' : 'image/*'" @change="replace"/>
  <el-dialog v-model="previewOpen" title="全屏预览" width="min(1100px, calc(100vw - 32px))" append-to-body destroy-on-close>
    <img v-if="image" :src="data.url" alt="当前图片" class="fullscreenMedia"/>
    <video v-else :src="data.url" controls autoplay playsinline class="fullscreenMedia"/>
  </el-dialog>
  <el-dialog v-model="pending" :title="pendingTool" width="min(360px, calc(100vw - 32px))" append-to-body>
    <p>后续功能待添加</p>
    <template #footer><el-button @click="pending = false">知道了</el-button></template>
  </el-dialog>
</template>
<script setup lang="ts">
import {computed, inject, ref} from 'vue';
import {uploadMedia} from '../../../api/canvas';
import {ElMessage} from 'element-plus';
import {IconFolders, IconDownload, IconChevronDown} from '@tabler/icons-vue';
import type {H3NodeData, NodeType} from '../nodeSpecs';
import {canvasNodeActionsKey} from '../canvasContext';
const props = defineProps<{id: string; data: H3NodeData; nodeType: NodeType}>();
const actions = inject(canvasNodeActionsKey);
const image = computed(() => ['image', 'imageGeneration'].includes(props.nodeType));
const video = computed(() => ['video', 'videoGeneration'].includes(props.nodeType));
const media = computed(() => image.value || video.value);
const busy = computed(() => props.data.status === 'running' || props.data.taskControlRunning || props.data.reviewReworkRunning || props.data.productionManaged || props.data.jobStatus === 'submission_unknown');
const replacing = ref(false);
const pending = ref(false), pendingTool = ref('');
const previewOpen = ref(false), replacementInput = ref<HTMLInputElement>();
function pickReplacement() { replacementInput.value?.click(); }
async function replace(event: Event) {
  const file = (event.target as HTMLInputElement).files?.[0];
  if (!file || busy.value || replacing.value) return;
  replacing.value = true;
  try {
    if (video.value && !file.type.startsWith('video/')) throw Error('请选择视频文件');
    if (image.value && !file.type.startsWith('image/')) throw Error('请选择图片文件');
    const uploaded = await uploadMedia(file);
    actions?.setNodeMedia?.(props.id, uploaded.url, uploaded.name);
  } catch (error) { ElMessage.error(error instanceof Error ? error.message : '替换失败'); }
  finally { replacing.value = false; if (replacementInput.value) replacementInput.value.value = ''; }
}
function later(label: string) { pendingTool.value = label; pending.value = true; }
function edit(label: string, mode?: 'inpaint' | 'lighting' | 'angle') {
  if (props.data.agentManaged) later(label);
  else actions?.editImage(props.id, mode);
}
</script>
<style scoped>
.toolbarDownload { display: inline-flex; align-items: center; justify-content: center; width: 32px; height: 32px; color: var(--el-text-color-regular); border-radius: 8px; }
.toolbarDownload:hover { background: var(--el-fill-color); }
p { color: var(--el-text-color-secondary); }
.hiddenInput { display:none; }
.fullscreenMedia { display:block; width:100%; max-height:78vh; object-fit:contain; background:#000; }
</style>
