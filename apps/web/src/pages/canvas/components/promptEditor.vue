<template>
  <div class="promptEditor" @pointerdown.stop @dblclick.stop @wheel.stop>
    <button class="expandPrompt" type="button" title="展开编辑提示词" aria-label="展开编辑提示词" @click="expanded = true"><IconMaximize :size="16"/></button>
    <textarea ref="input" :value="modelValue" :disabled="disabled" :aria-label="label" :placeholder="placeholder || '描述一下生成内容，输入 @ 引用参考'"
              @input="update" @keydown="keydown" @click="checkMention" @keyup="checkMention"/>
    <div v-if="mentionOpen" class="mentionMenu" role="listbox" aria-label="引用素材">
      <button v-for="item in references" :key="item.key" type="button" role="option" @mousedown.prevent="insert(item)">
        <img v-if="item.url" :src="item.url" alt=""/><span>{{ item.kind === 'image' ? '图片' : '文本' }} · {{ item.name }}</span>
      </button>
    </div>
    <el-dialog v-model="expanded" title="编辑提示词" width="min(900px, calc(100vw - 32px))" append-to-body>
      <textarea class="expandedPrompt" :value="modelValue" :disabled="disabled" :aria-label="label" @input="emit('update:modelValue', ($event.target as HTMLTextAreaElement).value)"/>
    </el-dialog>
  </div>
</template>
<script setup lang="ts">
import {computed, nextTick, ref} from 'vue';
import {useVueFlow} from '@vue-flow/core';
import {IconMaximize} from '@tabler/icons-vue';
import {canvasInputs, type CanvasInput} from '@h3-video/shared/canvasInputs';
const props = defineProps<{modelValue:string; id?:string; disabled?:boolean; label:string; placeholder?:string}>();
const emit = defineEmits<{'update:modelValue':[value:string]; submit:[]}>();
const flow=useVueFlow();
const references=computed(()=>props.id ? canvasInputs(flow.getNodes.value,flow.getEdges.value,props.id) : []);
const expanded=ref(false), mentionOpen=ref(false), input=ref<HTMLTextAreaElement>();
let mentionStart=-1;
function checkMention() {
  const el=input.value;
  if(!el || props.disabled) return;
  const before=el.value.slice(0,el.selectionStart);
  const match=before.match(/@[^\s@]*$/);
  mentionStart=match ? before.length-match[0].length : -1;
  mentionOpen.value=mentionStart>=0 && references.value.length>0;
}
function update(event:Event) { emit('update:modelValue',(event.target as HTMLTextAreaElement).value); checkMention(); }
function insert(item:CanvasInput) {
  const el=input.value;
  if(!el || mentionStart<0) return;
  const images=references.value.filter(value=>value.kind==='image');
  const tag=item.kind==='image' ? '【图片'+(images.indexOf(item)+1)+'】' : '【文本：'+item.name+'】';
  const value=el.value.slice(0,mentionStart)+tag+el.value.slice(el.selectionStart);
  const caret=mentionStart+tag.length;
  emit('update:modelValue',value); mentionOpen.value=false;
  void nextTick(()=>{el.focus();el.setSelectionRange(caret,caret);});
}
function keydown(event:KeyboardEvent) {
  if(event.isComposing || event.keyCode===229) return;
  if(mentionOpen.value && event.key==='Escape') { event.preventDefault();event.stopPropagation();mentionOpen.value=false;return; }
  if(mentionOpen.value && event.key==='Enter') { event.preventDefault();insert(references.value[0]!);return; }
  if(event.key==='Enter' && !event.shiftKey && !event.repeat) { event.preventDefault();emit('submit'); }
}
</script>
<style scoped>
.promptEditor { position:relative; min-width:0; }
textarea { display:block; box-sizing:border-box; width:100%; min-height:112px; max-height:280px; padding:12px 32px 12px 2px; resize:vertical; border:0; outline:none; background:transparent; color:var(--el-text-color-primary); font:inherit; font-size:15px; line-height:1.65; }
textarea::placeholder { color:var(--el-text-color-placeholder); }
.expandPrompt { position:absolute; top:8px; right:0; display:grid; place-items:center; width:28px; height:28px; padding:0; border:0; border-radius:7px; background:transparent; color:var(--el-text-color-secondary); cursor:pointer; }
.expandPrompt:hover { background:var(--el-fill-color); }
.mentionMenu { position:absolute; left:0; bottom:12px; z-index:4; display:grid; min-width:220px; max-width:100%; max-height:180px; overflow:auto; padding:5px; border:1px solid var(--el-border-color); border-radius:10px; background:var(--el-bg-color-overlay); box-shadow:var(--el-box-shadow); }
.mentionMenu button { display:flex; align-items:center; gap:8px; min-height:38px; padding:5px 8px; border:0; border-radius:6px; background:transparent; color:var(--el-text-color-primary); text-align:left; cursor:pointer; }
.mentionMenu button:hover { background:var(--el-fill-color); }
.mentionMenu img { width:28px; height:28px; object-fit:cover; border-radius:4px; }
.expandedPrompt { min-height:50vh; max-height:70vh; }
</style>
