<template>
  <el-popover trigger="click" placement="top-start" :width="310" @show="load">
    <template #reference>
      <button type="button" class="agentSettingsButton" aria-label="模型与创作设置" :title="modelLabel"
              :disabled="disabled">
        <IconCpu :size="16"/>
        {{ modelLabel }}
        <IconChevronDown :size="12"/>
      </button>
    </template>
    <div class="agentSettingsPanel">
      <strong>按任务选择模型</strong>
      <label v-for="task in tasks" :key="task.id">{{ task.label }}<select v-model="settings[task.id]"
                                                                          :aria-label="'Agent '+task.label+'模型'"
                                                                          :disabled="disabled">
        <option value="">自动选择</option>
        <option v-for="model in choices(task.id)" :key="model.id" :value="model.id">{{ model.displayName }}</option>
      </select></label>
      <label v-if="!hideMode">执行方式<select v-model="settings.executionMode" aria-label="Agent 制作方式"
                                              :disabled="disabled">
        <option value="plan">先出方案</option>
        <option value="staged">分阶段制作</option>
        <option value="auto">自动制作</option>
      </select></label>
      <label>画面比例<select v-model="settings.ratio" aria-label="Agent 画面比例" :disabled="disabled"
                             @change="settings.imageRatio = settings.ratio">
        <option v-for="ratio in ['16:9','9:16','1:1','4:3','3:4']" :key="ratio">{{ ratio }}</option>
      </select></label>
      <label>图片分辨率<select v-model="settings.imageResolution" aria-label="Agent 图片分辨率" :disabled="disabled">
        <option v-for="item in imageResolutions" :key="item.id" :value="item.id"
                :disabled="!!settings.image && item.supported === false">{{
            item.label
          }}{{ settings.image && item.supported === false ? ' · 不支持' : '' }}
        </option>
      </select></label>
      <label>视频分辨率<select v-model="settings.videoResolution" aria-label="Agent 视频分辨率" :disabled="disabled">
        <option v-for="item in videoResolutions" :key="item.id" :value="item.id"
                :disabled="!!settings.video && !item.supported" :title="item.detail">{{
            item.label
          }}{{ settings.video && !item.supported ? ' · 不支持' : '' }}
        </option>
      </select></label>
      <label>画面适配<select v-model="settings.videoFit" aria-label="Agent 画面适配" :disabled="disabled">
        <option value="cover">裁切填满（推荐）</option>
        <option value="contain">完整保留并留边</option>
      </select></label>
      <small>首帧与成片采用此方式适配。裁切默认居中，可在视频节点调整构图；留边允许黑边。</small>
      <label>建议总时长<input v-model.number="settings.targetDuration" type="number" min="0" max="600"
                              :disabled="disabled" aria-label="Agent 目标时长"/>秒</label>
      <label>交付方式<select v-model="settings.durationMode" :disabled="disabled" aria-label="Agent 时长模式">
        <option value="approximate">约时长，范围内自然收尾</option>
        <option value="strict">严格总时长，导出按帧对齐</option>
      </select></label>
      <label>最短<input v-model.number="settings.durationMin" type="number" min="0" max="600" :disabled="disabled"
                        aria-label="Agent 最短时长"/>秒</label>
      <label>最长<input v-model.number="settings.durationMax" type="number" min="0" max="600" :disabled="disabled"
                        aria-label="Agent 最长时长"/>秒</label>
      <small>总时长为 0 时按需求规划。范围均为 0 时自动取目标前后约 10%，至少 2 秒、最多 5
        秒；手填范围须包含建议时长。规划偏差仅提示，导出时校验。</small>
      <details>
        <summary>更多设置</summary>
        <label>图片理解<select v-model="settings.imageUnderstanding" :disabled="disabled">
          <option value="auto">自动：优先识图</option>
          <option value="required">必须识图</option>
          <option value="off">仅用文字</option>
        </select></label>
        <label>文本累计等待<input v-model.number="settings.textTimeoutSeconds" type="number" min="1" max="1200"
                                  :disabled="disabled"/>秒</label>
        <small>本次任务所有模型回复合计的等待上限；不包含工具执行和图片、视频生成时间。</small>
        <label>生成任务上限<input v-model.number="settings.maxTasks" type="number" min="1" max="120"
                                  :disabled="disabled"/>个</label>
        <small>域名解析失败会短暂重试一次；已提交的请求不会因网络失败重复发送。费用以供应商记录为准。</small>
      </details>
      <button type="button" class="manage" @click="$emit('manage')">管理模型连接 ↗</button>
    </div>
  </el-popover>
</template>
<script setup lang="ts">
import {computed, onMounted, ref, watch} from 'vue';
import {IconCpu, IconChevronDown} from '@tabler/icons-vue';
import {ElMessage} from 'element-plus';
import {listModels, type ModelRecord, type ModelTaskType} from '../../../api/workspace';
import type {AgentSettings} from '@h3-video/shared/agentProject';
import {imageCapability} from '@h3-video/shared/imageGeneration';
import {resolutionTargets, supportedVideoResolution, videoResolutionChoices} from '@h3-video/shared/resolutionProfiles';

const props = defineProps<{ disabled?: boolean; hideMode?: boolean; resolvedName?: string }>();
defineEmits<{ manage: [] }>();
const settings = defineModel<AgentSettings>({required: true});
const models = ref<ModelRecord[]>([]),
    tasks = [{id: 'text' as const, label: '规划与识图'}, {id: 'image' as const, label: '图片'}, {
      id: 'video' as const,
      label: '视频'
    }];
const modelLabel = computed(() => settings.value.text ? models.value.find(model => model.id === settings.value.text)?.displayName || '已选文字模型' : props.resolvedName || '选择文字模型');

function choices(task: ModelTaskType) {
  return models.value.filter(m => m.enabled && m.providerEnabled && m.routes.some(r => r.enabled && r.taskType === task && (task !== 'text' || ['openai-chat', 'anthropic-messages'].includes(r.adapterType))));
}

async function load() {
  try {
    models.value = await listModels();
  } catch (e) {
    ElMessage.error((e as Error).message);
  }
}

const imageResolutions = computed(() => [{
  id: 'model-default',
  label: '模型默认',
  supported: true
}, ...resolutionTargets.map(item => {
  const choice = imageCapability(models.value.find(model => model.id === settings.value.image)).resolutions.find(value => value.id === item.id);
  return {
    id: item.id,
    label: item.label,
    supported: !settings.value.image || !!choice && choice.supported !== false && Object.keys(choice.sizes).length > 0
  };
})]);
const videoResolutions = computed(() => videoResolutionChoices(models.value.find(model => model.id === settings.value.video), settings.value.ratio));
watch([() => settings.value.image, models], () => {
  const model = models.value.find(item => item.id === settings.value.image);
  if (!model) return;
  const capability = imageCapability(model);
  if (settings.value.imageResolution !== 'model-default' && !imageResolutions.value.some(item => item.id === settings.value.imageResolution && item.supported)) settings.value.imageResolution = 'model-default';
});
watch([() => settings.value.video, () => settings.value.ratio, models], () => {
  const model = models.value.find(item => item.id === settings.value.video);
  if (!model) return;
  settings.value.videoResolution = supportedVideoResolution(model, settings.value.videoResolution, settings.value.ratio);
});
onMounted(load);
</script>
<style scoped>
.agentSettingsButton {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 7px 10px;
  border: 1px solid var(--h3-border);
  border-radius: 999px;
  background: var(--h3-surface-raised);
  color: var(--h3-text-secondary);
  font: inherit;
  font-size: 11px;
  cursor: pointer
}

.agentSettingsPanel {
  display: grid;
  gap: 13px;
  color: var(--h3-text)
}

.agentSettingsPanel label {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px
}

.agentSettingsPanel select {
  min-width: 135px;
  max-width: 190px;
  margin-left: auto
}

.agentSettingsPanel input {
  width: 65px;
  margin-left: auto
}

.agentSettingsPanel input, .agentSettingsPanel select {
  padding: 6px;
  border: 1px solid var(--h3-border);
  border-radius: 6px;
  background: var(--h3-surface-input);
  color: var(--h3-text)
}

.agentSettingsPanel small {
  color: var(--h3-text-muted);
  line-height: 1.6
}

.agentSettingsPanel details {
  display: grid;
  font-size: 12px
}

.agentSettingsPanel details label {
  margin-top: 12px
}

.agentSettingsPanel summary {
  cursor: pointer
}

.manage {
  background: transparent;
  border: 0;
  text-align: left;
  color: var(--h3-accent);
  cursor: pointer
}
</style>
