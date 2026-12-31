<template>
  <nodeSkeleton :id="id" :data="data" :selected="selected" node-type="text" :detail="String(text.length) + ' 字'">
    <div class="textSummary">{{ text || '点击节点，输入创意或提示词…' }}</div>
    <template #top>
      <el-button text :disabled="!text" @click="downloadText">下载文本</el-button>
    </template>
    <template #bottom>
      <promptEditor v-model="text" label="文本提示词" :disabled="running" placeholder="输入创意，选择模型补充提示词…" @submit="supplement"/>
      <div class="promptFooter">
        <el-select v-model="model" class="modelSelect" placeholder="选择文本模型" aria-label="文本模型" :disabled="running" @visible-change="(visible: boolean) => visible && loadModels()">
          <el-option v-for="item in models" :key="item.id" :value="item.id" :label="item.displayName"/>
        </el-select>
        <el-button v-if="!models.length" text @click="openModelSetup('text')">配置模型</el-button>
        <el-button class="sendButton" type="primary" circle :icon="IconArrowUp" :loading="running" :disabled="!text.trim() || !model || running" title="补充提示词" aria-label="补充提示词" @click="supplement"/>
      </div>
      <p v-if="error" class="promptError" role="alert">{{ error }}</p>
    </template>
  </nodeSkeleton>
</template>
<script setup lang="ts">
import {computed, onBeforeUnmount, onMounted, ref} from 'vue';
import {IconArrowUp} from '@tabler/icons-vue';
import {listModels, getModelDefaults, supplementNodePrompt, type ModelRecord} from '../../../api/workspace';
import {openModelSetup} from '../../../lib/modelSetup';
import type {H3NodeData} from '../nodeSpecs';
import nodeSkeleton from '../nodeSkeleton.vue';
import promptEditor from '../components/promptEditor.vue';
const props=defineProps<{id:string;data:H3NodeData;selected?:boolean}>();
const text=computed({get:()=>props.data.text??'',set:(value:string)=>{props.data.text=value;}});
const model=computed({get:()=>props.data.modelId??'',set:(value:string)=>{props.data.modelId=value;}});
const models=ref<ModelRecord[]>([]), running=ref(false), error=ref('');
let disposed=false;
async function loadModels() {
 try { const [items,defaults]=await Promise.all([listModels('text',true),getModelDefaults()]); if(disposed)return;
 models.value=items.filter(item=>item.routes.some(route=>route.taskType==='text' && route.enabled && ['openai-chat','anthropic-messages'].includes(route.adapterType)));
 if(!model.value && models.value.some(item=>item.id===defaults.text)) model.value=defaults.text;
 } catch(e) { if(!disposed)error.value=e instanceof Error?e.message:'模型读取失败'; }
}
async function supplement() {
 if(running.value || !text.value.trim() || !model.value)return;
 running.value=true;error.value='';
 const original=text.value;
 try { const result=await supplementNodePrompt({prompt:original,textModelId:model.value}); if(!disposed && text.value===original)text.value=result.prompt; }
 catch(e) { if(!disposed)error.value=e instanceof Error?e.message:'提示词补充失败'; }
 finally { running.value=false; }
}
function downloadText() {const url=URL.createObjectURL(new Blob([text.value],{type:'text/plain;charset=utf-8'}));const link=document.createElement('a');link.href=url;link.download=props.data.label+'.txt';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
onMounted(()=>{void loadModels();window.addEventListener('model-settings-changed',loadModels);});
onBeforeUnmount(()=>{disposed=true;window.removeEventListener('model-settings-changed',loadModels);});
</script>
<style scoped>
.textActions {
  display: flex;
  justify-content: flex-end;
  gap: 4px;
}

.textSummary {
  min-height: 84px;
  overflow: hidden;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 4;
  color: var(--el-text-color-secondary);
  font-size: 12px;
  line-height: 1.55
}

.textComposerLabel {
  display: grid;
  gap: 7px;
  color: var(--el-text-color-secondary);
  font-size: 11px
}

.textActions .el-button {
  margin: 0;
}

.nodeTextArea {
  box-sizing: border-box;
  width: 100%;
  min-height: 96px;
  max-height: 320px;
  padding: 6px;
  border: 1px solid transparent;
  border-radius: var(--el-border-radius-small);
  outline: none;
  background: transparent;
  color: var(--el-text-color-primary);
  font: inherit;
  font-size: 12px;
  line-height: 1.6;
  resize: vertical;
}

.nodeTextArea:hover,
.nodeTextArea:focus {
  border-color: var(--el-border-color);
  background: var(--el-fill-color-blank);
}

.nodeTextArea::placeholder {
  color: var(--el-text-color-placeholder);
}
.promptError { margin:8px 0 0; color:var(--el-color-danger); font-size:12px; }
</style>
