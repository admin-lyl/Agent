<template>
  <div class="canvasEntry">
    <button class="canvasEntryCard" type="button" :disabled="disabled || busy" :aria-busy="busy" @click="emit('create')">
      <span class="canvasEntryPlus" aria-hidden="true"><IconPlus :size="30" :stroke-width="1.5" /></span>
      <strong>{{ busy ? '正在打开画布…' : pending ? '重试打开画布' : '新建画布' }}</strong>
      <span>{{ pending ? '继续打开本次创建的画布' : '自由添加文本、图片和视频，搭建你的创作流程' }}</span>
    </button>
    <div class="canvasEntryLocation">
      <IconFolder :size="15" aria-hidden="true" />
      <span :title="directory">{{ directory || '未选择工作目录' }}</span>
      <button type="button" :disabled="disabled || busy || pending" @click="emit('choose-directory')">{{ directory ? '更改保存位置' : '选择工作目录' }}</button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { IconFolder, IconPlus } from '@tabler/icons-vue';
defineProps<{ directory: string; busy: boolean; pending: boolean; disabled: boolean }>();
const emit = defineEmits<{ create: []; 'choose-directory': [] }>();
</script>

<style scoped>
.canvasEntry{width:100%;text-align:left}
.canvasEntryCard{width:100%;min-height:220px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:15px;padding:30px 20px;border:1px solid #393e3b;border-radius:16px;color:#f0f2f0;background-color:#1b1e1c;background-image:radial-gradient(#424841 1px,transparent 1px);background-size:18px 18px;font:inherit;cursor:pointer;transition:border-color .15s,background-color .15s}
.canvasEntryCard:hover:not(:disabled){border-color:#8fbb73;background-color:#222721}
.canvasEntryPlus{display:grid;place-items:center;width:54px;height:54px;background:#ffffff09;border:1px solid #4a5149;border-radius:14px}
.canvasEntryCard strong{font-size:17px;font-weight:500}.canvasEntryCard>span:last-child{font-size:12px;line-height:1.7;color:#a0a89f;text-align:center}
.canvasEntryCard:focus-visible,.canvasEntryLocation button:focus-visible{outline:2px solid var(--accent,#b8ff45);outline-offset:4px}
.canvasEntryCard:disabled{cursor:wait;opacity:.65}.canvasEntryLocation{display:flex;align-items:center;gap:8px;margin-top:12px;min-width:0;color:#929a92;font-size:12px}
.canvasEntryLocation svg{flex-shrink:0}.canvasEntryLocation>span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1}
.canvasEntryLocation button{flex-shrink:0;border:0;background:none;padding:6px;color:#d0d9ca;cursor:pointer;font:inherit}.canvasEntryLocation button:disabled{opacity:.45;cursor:default}
@media(max-width:600px){.canvasEntryCard{min-height:210px;padding:24px 14px}.canvasEntryLocation{font-size:11px;gap:5px}}
</style>
