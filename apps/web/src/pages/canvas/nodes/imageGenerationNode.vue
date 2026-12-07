<template>
  <nodeSkeleton
    :id="id"
    :data="data"
    :selected="selected"
    node-type="imageGeneration"
    :detail="statusText[data.status ?? 'idle']">
    <div class="generationBody">
      <textarea
        v-model="prompt"
        class="genPrompt nodrag nowheel"
        placeholder="描述画面主体、场景与风格…"
        aria-label="图片生成提示词"
        @pointerdown.stop
        @dblclick.stop
        @wheel.stop />
      <div class="paramRow">
        <el-select v-model="model" size="small" class="paramSelect" aria-label="图片模型">
          <el-option label="H3 Image Pro" value="h3-image-pro" />
          <el-option label="H3 Image Turbo" value="h3-image-turbo" />
        </el-select>
        <el-select v-model="ratio" size="small" class="paramSelect" aria-label="画面比例">
          <el-option label="16:9" value="16:9" />
          <el-option label="9:16" value="9:16" />
          <el-option label="1:1" value="1:1" />
          <el-option label="4:3" value="4:3" />
        </el-select>
      </div>
      <div class="resultArea" :class="{ empty: !data.url }">
        <img v-if="data.url" :src="data.url" alt="生成结果" draggable="false" />
        <template v-else>
          <IconWand :size="20" aria-hidden="true" />
          <span>生成结果会显示在这里</span>
        </template>
      </div>
    </div>
    <div class="nodeFooter">
      <span class="footerHint">{{ data.message || "尚未接入模型执行器" }}</span>
      <el-button type="primary" size="small" :loading="data.status === 'running'" @click.stop="generate">生成</el-button>
    </div>
  </nodeSkeleton>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import { ElMessage } from "element-plus";
import { IconWand } from "@tabler/icons-vue";
import { statusText, type H3NodeData } from "../nodeSpecs";
import nodeSkeleton from "../nodeSkeleton.vue";

const props = defineProps<{ id: string; data: H3NodeData; selected?: boolean }>();
const running = ref(false);
const prompt = computed({
  get: () => props.data.prompt ?? "",
  set: (value: string) => { props.data.prompt = value; },
});
const model = computed({
  get: () => props.data.model ?? "h3-image-pro",
  set: (value: string) => { props.data.model = value; },
});
const ratio = computed({
  get: () => String(props.data.params?.ratio ?? "16:9"),
  set: (value: string) => { props.data.params = { ...props.data.params, ratio: value }; },
});

async function generate() {
  if (running.value) return;
  running.value = true;
  props.data.status = "running";
  props.data.message = "";
  try {
    const response = await fetch("/api/model/health").then((res) => res.json());
    const health = response?.data as { configured?: boolean; reachable?: boolean } | undefined;
    if (!health?.configured) {
      props.data.status = "idle";
      props.data.message = "尚未配置 H3 服务，参数已保存";
      ElMessage.warning("尚未配置 H3 模型服务（H3_BASE_URL），节点参数已保存。");
      return;
    }
    props.data.status = "idle";
    props.data.message = "本版本暂未实现生成执行器";
    ElMessage.info("H3 服务已连接，但本版本暂未实现生成执行器。");
  } catch {
    props.data.status = "failed";
    props.data.message = "无法连接 H3 服务";
  } finally {
    running.value = false;
  }
}
</script>

<style scoped>
.generationBody {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.genPrompt {
  box-sizing: border-box;
  width: 100%;
  min-height: 64px;
  max-height: 180px;
  padding: 6px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: var(--el-border-radius-small);
  outline: none;
  background: var(--el-fill-color-lighter);
  color: var(--el-text-color-primary);
  font: inherit;
  font-size: 12px;
  line-height: 1.6;
  resize: vertical;
}

.genPrompt:focus {
  border-color: var(--el-color-primary);
}

.genPrompt::placeholder {
  color: var(--el-text-color-placeholder);
}

.paramRow {
  display: flex;
  gap: 6px;
}

.paramSelect {
  flex: 1;
  min-width: 0;
}

.resultArea {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 96px;
  padding: 8px;
  border-radius: var(--el-border-radius-small);
  background: var(--el-fill-color-lighter);
  color: var(--el-text-color-secondary);
  font-size: 11px;
}

.resultArea img {
  display: block;
  width: 100%;
  max-height: 260px;
  object-fit: contain;
}

.nodeFooter {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-top: 6px;
  color: var(--el-text-color-secondary);
  font-size: 11px;
}

.footerHint {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
