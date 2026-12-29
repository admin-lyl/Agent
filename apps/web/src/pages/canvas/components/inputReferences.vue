<template>
  <div v-if="items.length || data.referenceImageUrl" class="inputReferences nodrag nopan nowheel" @pointerdown.stop
       @wheel.stop>
    <div class="referenceHeader"><strong>输入引用 · {{ items.length }}</strong>
      <button v-if="data.referenceImageUrl" type="button" @click="toggleMode">{{
          fixed ? '改为跟随连线' : '使用固定参考'
        }}
      </button>
    </div>
    <div class="referenceList">
      <article v-for="(item, index) in items" :key="item.key" draggable="true" :class="{ missing: !valueOf(item) }"
               @dragstart.stop="dragKey = item.key" @dragover.prevent @drop.stop.prevent="move(dragKey, index)"
               @dragend="dragKey = ''">
        <el-image v-if="item.kind === 'image' && item.url" :src="item.url" fit="cover" :preview-src-list="[item.url]"
                  preview-teleported/>
        <span v-else class="textPreview">{{ item.kind === 'text' ? item.text || '文本为空' : '等待图片' }}</span>
        <div class="referenceName"><span>{{ index + 1 }} · {{ item.fixed ? '固定' : '' }}{{ item.name }}</span><small
            v-if="item.kind === 'image' && video">{{ imageRole(item) }}</small></div>
        <div class="referenceButtons">
          <button type="button" :disabled="index === 0 || disabled" title="向前移动引用"
                  @click="move(item.key, index - 1)">←
          </button>
          <button type="button" :disabled="index === items.length - 1 || disabled" title="向后移动引用"
                  @click="move(item.key, index + 1)">→
          </button>
          <button type="button" :disabled="!item.sourceId" title="定位来源" @click="locate(item)">定位</button>
          <button type="button" :disabled="disabled" title="移除引用" @click="remove(item)">×</button>
        </div>
      </article>
    </div>
    <p v-if="error" class="referenceError" role="alert">{{ error }}</p>
    <small v-else>{{
        fixed ? '固定使用此图；已提交任务保留当时的输入。' : '跟随上游当前采用的素材；拖动卡片可调整顺序。'
      }}</small>
    <small v-if="video && items.filter(item => item.kind === 'image').length > 1">两张图分别作为视频开头和结尾。主体与场景组合请先连接到图片生成节点，再将合成结果转视频。</small>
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
  if (item.fixed) {
    props.data.referenceImageUrl = undefined;
    props.data.referenceMode = 'live';
  } else flow.removeEdges(flow.getEdges.value.filter(edge => edge.target === props.id && edge.source === item.sourceId && (edge.sourceHandle || item.kind) === item.sourceHandle));
}
</script>
<style scoped>
.inputReferences {
  display: flex;
  flex-direction: column;
  gap: 7px;
  min-width: 0;
  margin: 8px 0
}

.referenceHeader {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  font-size: 11px
}

.referenceList {
  display: flex;
  gap: 8px;
  overflow-x: auto;
  padding-bottom: 4px
}

.referenceList article {
  flex: 0 0 112px;
  border: 1px solid var(--el-border-color);
  border-radius: 8px;
  overflow: hidden;
  background: var(--el-fill-color-light)
}

.referenceList .el-image, .textPreview {
  display: block;
  width: 112px;
  height: 70px
}

.textPreview {
  box-sizing: border-box;
  padding: 6px;
  font-size: 10px;
  overflow: hidden;
  white-space: pre-wrap
}

.referenceName {
  padding: 4px 6px;
  font-size: 10px
}

.referenceName span {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap
}

.referenceName small {
  color: var(--el-color-primary)
}

.referenceButtons {
  display: flex;
  justify-content: space-around;
  padding: 2px 3px 6px
}

.inputReferences button {
  border: 0;
  background: none;
  color: var(--el-color-primary);
  font: inherit;
  font-size: 10px;
  cursor: pointer
}

.inputReferences button:disabled {
  opacity: .4;
  cursor: default
}

.inputReferences > small {
  font-size: 10px;
  color: var(--el-text-color-secondary)
}

.referenceList .missing {
  border-color: var(--el-color-warning)
}

.referenceError {
  margin: 0;
  color: var(--el-color-warning);
  font-size: 11px;
  line-height: 1.5
}
</style>
