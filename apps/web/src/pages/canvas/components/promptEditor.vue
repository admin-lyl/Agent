<template>
  <div class="promptEditor" @pointerdown.stop @dblclick.stop @wheel.stop>
    <button class="expandPrompt" type="button" title="展开编辑提示词" aria-label="展开编辑提示词" @click="expanded = true"><IconMaximize :size="16"/></button>
    <textarea ref="input" :value="modelValue" :disabled="disabled" :aria-label="label" :placeholder="placeholder || '描述一下生成内容，输入 @ 引用参考'"
              @input="update" @keydown="keydown" @click="checkMention" @keyup="checkMention"/>
    <div v-if="mentionOpen" class="mentionMenu" role="listbox" aria-label="引用素材">
      <button v-for="item in mentionItems" :key="item.key" type="button" role="option" @mousedown.prevent="insert(item)">
        <img v-if="item.url" :src="item.url" alt=""/><span>{{ item.kind === 'image' ? '图片' : '文本' }} · {{ item.name }}</span>
        <em v-if="!item.connected" class="unconnectedHint">连接</em>
      </button>
      <button v-if="actions?.pickAssetForReference && id" type="button" role="option" class="libraryOption" @mousedown.prevent="insertFromLibrary">从素材库选择图片…</button>
    </div>
    <el-dialog v-model="expanded" title="编辑提示词" width="min(900px, calc(100vw - 32px))" append-to-body>
      <textarea class="expandedPrompt" :value="modelValue" :disabled="disabled" :aria-label="label" @input="emit('update:modelValue', ($event.target as HTMLTextAreaElement).value)"/>
    </el-dialog>
  </div>
</template>
<script setup lang="ts">
import {computed, inject, nextTick, ref} from 'vue';
import type {CanvasInput} from '@h3-video/shared/canvasInputs';
import {reusableInputKind} from '@h3-video/shared/canvasInputs';
import {imageReferenceTag, textReferenceTag} from '@h3-video/shared/promptText';
import {nodeHandles} from '../nodeSpecs';
import {canvasNodeActionsKey} from '../canvasContext';
import {useNodeReferences} from '../useNodeReferences';
type MentionItem = { key: string; sourceId: string; sourceHandle: string; kind: 'image' | 'text'; name: string; url?: string; connected: boolean };
const props = defineProps<{modelValue:string; id?:string; disabled?:boolean; label:string; placeholder?:string}>();
const emit = defineEmits<{'update:modelValue':[value:string]; submit:[]}>();
const actions = inject(canvasNodeActionsKey, undefined);
const {flow, items: references, images} = useNodeReferences(() => props.id || '');
const connectedItems = computed<MentionItem[]>(() => references.value.map(item => ({
  key: item.key, sourceId: item.sourceId, sourceHandle: item.sourceHandle, kind: item.kind, name: item.name, url: item.url, connected: true
})));
const unconnectedItems = computed<MentionItem[]>(() => {
  const target = props.id ? flow.findNode(props.id) : undefined;
  if (!target || target.data.agentManaged) return [];
  const connected = new Set(references.value.map(item => item.sourceId));
  return flow.getNodes.value.flatMap(node => {
    if (node.id === props.id || connected.has(node.id) || node.data?.agentManaged) return [];
    const kind = reusableInputKind(node as { id: string; type?: string; data?: object });
    if (!kind) return [];
    const targetPort = nodeHandles(target.type, 'target').find(port => port.dataType === kind);
    const sourcePort = nodeHandles(node.type, 'source').find(port => port.dataType === kind);
    if (!targetPort || !sourcePort) return [];
    const data = (node.data || {}) as Record<string, unknown>;
    return [{
      key: 'unconnected:' + node.id, sourceId: node.id, sourceHandle: sourcePort.id, kind,
      name: String(data.mediaName || data.label || '引用素材'), url: kind === 'image' ? String(data.url || '') : undefined, connected: false
    }];
  });
});
const mentionItems = computed(() => [...connectedItems.value, ...unconnectedItems.value]);
const expanded=ref(false), mentionOpen=ref(false), input=ref<HTMLTextAreaElement>();
let mentionStart=-1;
function checkMention() {
  const el=input.value;
  if(!el || props.disabled) return;
  const before=el.value.slice(0,el.selectionStart);
  const match=before.match(/@[^\s@]*$/);
  mentionStart=match ? before.length-match[0].length : -1;
  mentionOpen.value=mentionStart>=0 && mentionItems.value.length>0;
}
function update(event:Event) { emit('update:modelValue',(event.target as HTMLTextAreaElement).value); checkMention(); }
function insert(item: MentionItem | CanvasInput) {
  const el=input.value;
  if(!el || mentionStart<0) return;
  const unconnected = 'connected' in item && !item.connected;
  if (unconnected) {
    const targetPort = props.id ? targetHandleFor(item.kind) : undefined;
    const connected = (props.id && targetPort && actions?.connectInput?.({source: item.sourceId, sourceHandle: item.sourceHandle, target: props.id, targetHandle: targetPort})) ?? false;
    if (!connected) { mentionOpen.value = false; return; }
  }
  let imageIndex = 0;
  if (item.kind === 'image') {
    imageIndex = unconnected
      ? images.value.filter(entry => entry.kind === 'image').length + 1
      : images.value.findIndex(entry => entry.key === item.key) + 1;
    if (!imageIndex) return;
  }
  const tag=item.kind==='image' ? imageReferenceTag(imageIndex) : textReferenceTag(item.name);
  const value=el.value.slice(0,mentionStart)+tag+el.value.slice(el.selectionStart);
  const caret=mentionStart+tag.length;
  emit('update:modelValue',value); mentionOpen.value=false;
  void nextTick(()=>{el.focus();el.setSelectionRange(caret,caret);});
}
function targetHandleFor(kind: 'image' | 'text') {
  const target = props.id ? flow.findNode(props.id) : undefined;
  return nodeHandles(target?.type, 'target').find(port => port.dataType === kind)?.id;
}
async function insertFromLibrary() {
  const el = input.value;
  if (!el || mentionStart < 0 || !props.id) return;
  const start = mentionStart, end = el.selectionStart;
  const imageCount = images.value.length;
  mentionOpen.value = false;
  const nodeId = await actions?.pickAssetForReference?.('image');
  const targetPort = targetHandleFor('image');
  if (!nodeId || !targetPort || !actions?.connectInput?.({source: nodeId, sourceHandle: 'image', target: props.id, targetHandle: targetPort})) return;
  const tag = imageReferenceTag(imageCount + 1);
  emit('update:modelValue', el.value.slice(0, start) + tag + el.value.slice(end));
  void nextTick(() => { el.focus(); el.setSelectionRange(start + tag.length, start + tag.length); });
}
function keydown(event:KeyboardEvent) {
  if(event.isComposing || event.keyCode===229) return;
  if(mentionOpen.value && event.key==='Escape') { event.preventDefault();event.stopPropagation();mentionOpen.value=false;return; }
  if(mentionOpen.value && event.key==='Enter') { event.preventDefault();insert(mentionItems.value[0]!);return; }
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
.mentionMenu .unconnectedHint { margin-left:auto; color:var(--el-text-color-secondary); font-size:11px; font-style:normal; }
.mentionMenu .libraryOption { border-top:1px solid var(--el-border-color-lighter); border-radius:0; color:var(--el-text-color-secondary); margin-top:2px; }
.mentionMenu button:hover { background:var(--el-fill-color); }
.mentionMenu img { width:28px; height:28px; object-fit:cover; border-radius:4px; }
.expandedPrompt { min-height:50vh; max-height:70vh; }
</style>
