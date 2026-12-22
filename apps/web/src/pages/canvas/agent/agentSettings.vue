<template>
  <el-popover trigger="click" placement="top-start" :width="310" @show="load">
    <template #reference><button type="button" class="agentSettingsButton" aria-label="模型与创作设置" :title="modelLabel" :disabled="disabled"><IconCpu :size="16" />{{ modelLabel }}<IconChevronDown :size="12" /></button></template>
    <div class="agentSettingsPanel">
      <strong>按任务选择模型</strong>
      <label v-for="task in tasks" :key="task.id">{{ task.label }}<select v-model="settings[task.id]" :aria-label="'Agent '+task.label+'模型'" :disabled="disabled"><option value="">自动选择</option><option v-for="model in choices(task.id)" :key="model.id" :value="model.id">{{ model.displayName }}</option></select></label>
      <label v-if="!hideMode">执行方式<select v-model="settings.executionMode" aria-label="Agent 制作方式" :disabled="disabled"><option value="plan">先出方案</option><option value="staged">分阶段制作</option><option value="auto">自动制作</option></select></label>
      <label>画面比例<select v-model="settings.ratio" aria-label="Agent 画面比例" :disabled="disabled" @change="settings.imageRatio = settings.ratio"><option v-for="ratio in ['16:9','9:16','1:1','4:3','3:4']" :key="ratio">{{ ratio }}</option></select></label>
      <label>目标时长<input v-model.number="settings.targetDuration" type="number" min="0" max="600" :disabled="disabled" aria-label="Agent 目标时长" />秒</label>
      <small>0 表示按需求规划。字幕与输出规格也可直接写在描述中。</small>
      <details><summary>更多设置</summary>
        <label>图片理解<select v-model="settings.imageUnderstanding" :disabled="disabled"><option value="auto">自动：优先识图</option><option value="required">必须识图</option><option value="off">仅用文字</option></select></label>
        <label>文本等待<input v-model.number="settings.textTimeoutSeconds" type="number" min="1" max="1200" :disabled="disabled" />秒</label>
        <label>生成任务上限<input v-model.number="settings.maxTasks" type="number" min="1" max="120" :disabled="disabled" />个</label>
        <small>域名解析失败会短暂重试一次；已提交的请求不会因网络失败重复发送。费用以供应商记录为准。</small>
      </details>
      <button type="button" class="manage" @click="$emit('manage')">管理模型连接 ↗</button>
    </div>
  </el-popover>
</template>
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { IconCpu, IconChevronDown } from '@tabler/icons-vue';
import { ElMessage } from 'element-plus';
import { listModels, type ModelRecord, type ModelTaskType } from '../../workspace/workspaceApi';
import type { AgentSettings } from '../../../../../../shared/agentProject';
const props=defineProps<{disabled?:boolean;hideMode?:boolean;resolvedName?:string}>(); defineEmits<{manage:[]}>();
const settings=defineModel<AgentSettings>({required:true});
const models=ref<ModelRecord[]>([]),tasks=[{id:'text' as const,label:'规划与识图'},{id:'image' as const,label:'图片'},{id:'video' as const,label:'视频'}];
const modelLabel=computed(()=>settings.value.text?models.value.find(model=>model.id===settings.value.text)?.displayName||'已选文字模型':props.resolvedName||'选择文字模型');
function choices(task:ModelTaskType){return models.value.filter(m=>m.enabled&&m.providerEnabled&&m.routes.some(r=>r.enabled&&r.taskType===task&&(task!=='text'||['openai-chat','anthropic-messages'].includes(r.adapterType))));}
async function load(){try{models.value=await listModels();}catch(e){ElMessage.error((e as Error).message);}}
onMounted(load);
</script>
<style scoped>
.agentSettingsButton{display:inline-flex;align-items:center;gap:6px;padding:7px 10px;border:1px solid #3b3e43;border-radius:999px;background:#292c2f;color:#c5c9cf;font:inherit;font-size:11px;cursor:pointer}.agentSettingsPanel{display:grid;gap:13px;color:#d4dbd4}.agentSettingsPanel label{display:flex;align-items:center;gap:6px;font-size:12px}.agentSettingsPanel select{min-width:135px;max-width:190px;margin-left:auto}.agentSettingsPanel input{width:65px;margin-left:auto}.agentSettingsPanel input,.agentSettingsPanel select{padding:6px;border:1px solid #414642;border-radius:6px;background:#232725;color:#dbe4d9}.agentSettingsPanel small{color:#939e95;line-height:1.6}.agentSettingsPanel details{display:grid;font-size:12px}.agentSettingsPanel details label{margin-top:12px}.agentSettingsPanel summary{cursor:pointer}.manage{background:transparent;border:0;text-align:left;color:#c7e8a1;cursor:pointer}
</style>
