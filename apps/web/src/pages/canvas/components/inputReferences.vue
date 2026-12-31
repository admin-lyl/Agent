<template>
  <div v-if="images.length || texts.length || error" class="inputReferences nodrag nopan nowheel" @pointerdown.stop @wheel.stop>
    <div v-if="images.length" class="referenceList">
      <article v-for="(item, index) in images" :key="item.key" draggable="true" :class="{ missing: !item.url }"
               :title="item.name + (video ? ' · ' + imageRole(item) : '')"
               tabindex="0" @keydown.alt.left.prevent="moveWithin(item, index - 1)"
               @keydown.alt.right.prevent="moveWithin(item, index + 1)"
               @dragstart.stop="dragKey = item.key" @dragover.prevent @drop.stop.prevent="moveWithin(dragKey, index)" @dragend="dragKey = ''">
        <el-image v-if="item.url" :src="item.url" fit="cover" :preview-src-list="[item.url]" preview-teleported/>
        <span v-else class="missingImage">?</span>
        <span class="referenceIndex">{{ index + 1 }}</span>
        <button type="button" class="removeReference" :disabled="disabled" :aria-label="'移除引用 ' + (index + 1)" title="移除引用" @click="remove(item, index)">×</button>
      </article>
    </div>
    <div v-if="texts.length" class="textReferenceList">
      <span v-for="item in texts" :key="item.key" class="textReferenceChip" :class="{ missing: !item.text }" :title="item.text || item.name">
        <button type="button" class="textReferenceLocate" :disabled="disabled" @click="locate(item)">文本 · {{ item.name }}</button>
        <button type="button" class="textReferenceRemove" :disabled="disabled" :aria-label="'移除文本引用 ' + item.name" title="移除文本引用" @click="removeText(item)">×</button>
      </span>
    </div>
    <el-dropdown v-if="data.referenceImageUrl" trigger="click" class="referenceOptions">
      <button type="button" :disabled="disabled" class="referenceOptionButton">参考设置</button>
      <template #dropdown>
        <el-dropdown-menu>
          <el-dropdown-item :disabled="disabled" @click="toggle">{{ fixed ? '改为跟随连线' : '使用固定参考' }}</el-dropdown-item>
          <el-dropdown-item v-if="images[0]?.sourceId" @click="locate(images[0]!)">定位来源</el-dropdown-item>
        </el-dropdown-menu>
      </template>
    </el-dropdown>
    <p v-if="error" class="referenceError" role="alert">{{ error }}</p>
  </div>
</template>
<script setup lang="ts">
import {computed, ref} from 'vue';
import {referenceError, type CanvasInput} from '@h3-video/shared/canvasInputs';
import {removePromptImageReference} from '@h3-video/shared/promptText';
import type {H3NodeData} from '../nodeSpecs';
import {useNodeReferences} from '../useNodeReferences';

const props = defineProps<{
  id: string;
  data: H3NodeData;
  adapter?: string;
  modelKey?: string;
  routeParams?: Record<string, unknown>;
  video?: boolean;
  disabled?: boolean
}>();
const dragKey = ref('');
const {items, images, texts, imageRole, move, locate, remove: removeReference, toggleFixed} = useNodeReferences(() => props.id);
const fixed = computed(() => props.data.referenceMode === 'fixed' || (props.data.referenceMode !== 'live' && !!props.data.referenceImageUrl));
const valueOf = (item: CanvasInput) => item.kind === 'image' ? item.url : item.text;
const error = computed(() => items.value.some(item => !valueOf(item)) ? '引用素材尚未就绪，补充后才能生成。' : props.adapter ? referenceError(props.adapter, props.modelKey || '', props.video ? 'video' : 'image', images.value.length, props.routeParams) : '');

function moveWithin(keyOrItem: string | CanvasInput, index: number) {
  if (props.disabled) return;
  const key = typeof keyOrItem === 'string' ? keyOrItem : keyOrItem.key;
  const target = items.value.findIndex(entry => entry.key === key);
  if (target < 0) return;
  // Image cards index into the image list; map to the shared input order.
  const targetKey = images.value[index]?.key;
  if (!targetKey) return;
  move(key, items.value.findIndex(entry => entry.key === targetKey));
}

function toggle() {
  if (!props.disabled) toggleFixed(props.data);
}

function remove(item: CanvasInput, imageIndex: number) {
  if (props.disabled) return;
  removeReference(item, props.data);
  if (item.kind === 'image' && typeof props.data.prompt === 'string') {
    props.data.prompt = removePromptImageReference(props.data.prompt, imageIndex + 1);
  }
}
function removeText(item: CanvasInput) {
  if (props.disabled) return;
  removeReference(item, props.data);
}
</script>
<style scoped>
.inputReferences { margin:0 0 8px; min-width:0; }
.referenceList { display:flex; gap:8px; flex-wrap:wrap; }
.referenceList article { position:relative; flex:0 0 48px; width:48px; height:48px; overflow:hidden; border:1px solid var(--el-border-color); border-radius:8px; background:var(--el-fill-color-light); cursor:grab; }
.referenceList .el-image { display:block; width:100%; height:100%; }
.referenceIndex { position:absolute; top:2px; left:3px; padding:0 3px; border-radius:3px; background:#181818c9; color:#fff; font-size:10px; pointer-events:none; }
.removeReference { position:absolute; top:0; right:0; display:grid; place-items:center; width:19px; height:19px; padding:0; border:0; border-radius:0 0 0 6px; background:#181818c9; color:#fff; cursor:pointer; }
.referenceOptions { margin-top:4px; }
.referenceOptionButton { padding:0; border:0; background:transparent; color:var(--el-text-color-secondary); font:inherit; font-size:11px; cursor:pointer; }
.referenceError { margin:7px 0; color:var(--el-color-warning); font-size:12px; }
.missingImage { display:grid; place-items:center; height:100%; color:var(--el-color-warning); }
.referenceList article.missing { border-color:var(--el-color-warning); }
.textReferenceList { display:flex; gap:6px; flex-wrap:wrap; margin-top:6px; }
.textReferenceChip { display:inline-flex; align-items:center; max-width:100%; overflow:hidden; border:1px solid var(--el-border-color); border-radius:12px; background:var(--el-fill-color-light); font-size:11px; }
.textReferenceChip.missing { border-color:var(--el-color-warning); }
.textReferenceChip button { padding:0; border:0; background:transparent; color:var(--el-text-color-primary); font:inherit; cursor:pointer; }
.textReferenceLocate { overflow:hidden; max-width:180px; padding:2px 8px; text-overflow:ellipsis; white-space:nowrap; }
.textReferenceRemove { padding:2px 7px 2px 2px; color:var(--el-text-color-secondary); }
.textReferenceChip button:disabled { cursor:default; }
</style>
