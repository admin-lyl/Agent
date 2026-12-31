<template>
  <div class="creativePresets" role="group" aria-label="创作预设">
    <button v-for="item in presets" :key="item.label" type="button" @click="selected = item.label; opened = true">
      <component :is="item.icon" :size="17"/><span>{{ item.label }}</span><IconChevronDown :size="13"/>
    </button>
    <el-dialog v-model="opened" :title="selected" width="min(360px, calc(100vw - 32px))" append-to-body>
      <p>后续功能待添加</p>
      <template #footer><el-button @click="opened = false">知道了</el-button></template>
    </el-dialog>
  </div>
</template>
<script setup lang="ts">
import {ref} from 'vue';
import {IconCamera, IconPalette, IconPhoto, IconChevronDown} from '@tabler/icons-vue';
const presets = [{label:'相机', icon:IconCamera}, {label:'配色', icon:IconPalette}, {label:'风格', icon:IconPhoto}];
const selected = ref(''), opened = ref(false);
</script>
<style scoped>
.creativePresets { display:flex; gap:7px; margin-bottom:10px; }
button { display:flex; align-items:center; gap:8px; flex:1; min-width:0; min-height:38px; padding:8px 10px; border:0; border-radius:10px; background:var(--el-fill-color-light); color:var(--el-text-color-regular); font:inherit; font-size:13px; cursor:pointer; }
button span { flex:1; text-align:left; } button:hover { background:var(--el-fill-color); }
p { color:var(--el-text-color-secondary); }
@media (max-width:600px) { button { min-height:44px; padding:8px; } }
</style>
