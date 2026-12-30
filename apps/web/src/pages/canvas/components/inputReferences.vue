<template>
  <div v-if="images.length || error" class="inputReferences nodrag nopan nowheel" @pointerdown.stop @wheel.stop>
    <div v-if="images.length" class="referenceList">
      <article v-for="(item, index) in images" :key="item.key" draggable="true" :class="{ missing: !item.url }"
               :title="item.name + (video ? ' · ' + imageRole(item) : '')"
               tabindex="0" @keydown.alt.left.prevent="move(item.key, items.indexOf(item) - 1)"
               @keydown.alt.right.prevent="move(item.key, items.indexOf(item) + 1)"
               @dragstart.stop="dragKey = item.key" @dragover.prevent @drop.stop.prevent="move(dragKey, items.indexOf(item))" @dragend="dragKey = ''">
        <el-image v-if="item.url" :src="item.url" fit="cover" :preview-src-list="[item.url]" preview-teleported/>
        <span v-else class="missingImage">?</span>
        <span class="referenceIndex">{{ index + 1 }}</span>
        <button type="button" class="removeReference" :disabled="disabled" :aria-label="'移除引用 ' + (index + 1)" title="移除引用" @click="remove(item)">×</button>
      </article>
    </div>
    <el-dropdown v-if="data.referenceImageUrl" trigger="click" class="referenceOptions">
      <button type="button" :disabled="disabled" class="referenceOptionButton">参考设置</button>
      <template #dropdown>
        <el-dropdown-menu>
          <el-dropdown-item :disabled="disabled" @click="toggleMode">{{ fixed ? '改为跟随连线' : '使用固定参考' }}</el-dropdown-item>
          <el-dropdown-item v-if="images[0]?.sourceId" @click="locate(images[0])">定位来源</el-dropdown-item>
        </el-dropdown-menu>
      </template>
    </el-dropdown>
    <p v-if="error" class="referenceError" role="alert">{{ error }}</p>
  </div>
</template>
<script setup lang="ts">
import {computed, ref} from 'vue';
import {useVueFlow} from '@vue-flow/core';
import {canvasInputs, referenceError, type CanvasInput} from '@h3-video/shared/canvasInputs';
import type {H3NodeData} from '../nodeSpecs';

const props = defineProps<{
  id: string;
  data: H3NodeData;
  adapter?: string;
  modelKey?: string;
  routeParams?: Record<string, unknown>;
  video?: boolean;
  disabled?: boolean
}>();
const flow = useVueFlow();
const dragKey = ref('');
const items = computed(() => canvasInputs(flow.getNodes.value, flow.getEdges.value, props.id));
const images = computed(() => items.value.filter(item => item.kind === 'image'));
const fixed = computed(() => props.data.referenceMode === 'fixed' || (props.data.referenceMode !== 'live' && !!props.data.referenceImageUrl));
const valueOf = (item: CanvasInput) => item.kind === 'image' ? item.url : item.text;
const error = computed(() => items.value.some(item => !valueOf(item)) ? '引用素材尚未就绪，补充后才能生成。' : props.adapter ? referenceError(props.adapter, props.modelKey || '', props.video ? 'video' : 'image', items.value.filter(item => item.kind === 'image').length, props.routeParams) : '');

function imageRole(item: CanvasInput) {
  return items.value.filter(input => input.kind === 'image').indexOf(item) === 0 ? '首帧' : '尾帧';
}

function toggleMode() {
  if (!props.disabled) props.data.referenceMode = fixed.value ? 'live' : 'fixed';
}

function move(key: string, index: number) {
  if (props.disabled || index < 0 || index >= items.value.length) return;
  const order = items.value.map(item => item.key);
  const from = order.indexOf(key);
  if (from < 0) return;
  order.splice(from, 1);
  order.splice(index, 0, key);
  props.data.referenceOrder = order;
}

function locate(item: CanvasInput) {
  flow.fitView({nodes: [item.sourceId], padding: 0.6, maxZoom: 1, duration: 200});
}

function remove(item: CanvasInput) {
  if (props.disabled) return;
  if (item.fixed) {
    props.data.referenceImageUrl = undefined;
    props.data.referenceMode = 'live';
  } else flow.removeEdges(flow.getEdges.value.filter(edge => edge.target === props.id && edge.source === item.sourceId && (edge.sourceHandle || item.kind) === item.sourceHandle));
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
</style>
