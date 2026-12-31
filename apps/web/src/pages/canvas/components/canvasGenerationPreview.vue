<template>
  <el-dialog v-model="visible" title="核对生成提交计划" width="min(760px, 92vw)" append-to-body @closed="finish(false)">
    <div v-if="plan" class="generationPreview">
      <strong>{{ plan.taskType === 'image' ? '分镜图' : '视频' }} · {{ plan.modelName }}</strong>
      <p v-if="plan.videoReferenceNote">{{ plan.videoReferenceNote }}</p>
      <p v-if="plan.characterReferenceNote">{{ plan.characterReferenceNote }}</p>
      <div class="references">
        <div v-for="(reference,index) in plan.references" :key="reference.url">
          <el-image :src="reference.url" fit="contain" :preview-src-list="plan.references.map(item=>item.url)"
                    :initial-index="index" preview-teleported/>
          <strong>{{ reference.role }}</strong><small>{{ reference.name }}</small></div>
      </div>
      <p v-if="!plan.references.length">本次没有图片参考。</p>
      <details open>
        <summary>实际参数</summary>
        <pre>{{ JSON.stringify(plan.params, null, 2) }}</pre>
      </details>
      <details>
        <summary>最终提示词</summary>
        <pre>{{ plan.prompt }}</pre>
      </details>
    </div>
    <template #footer>
      <el-button @click="finish(false)">返回调整</el-button>
      <el-button type="primary" @click="finish(true)">确认并生成</el-button>
    </template>
  </el-dialog>
</template>
<script setup lang="ts">
import {onBeforeUnmount, ref} from 'vue';
import {previewCanvasMedia, type CanvasMediaPreview} from '../../../api/workspace';

const visible = ref(false), plan = ref<CanvasMediaPreview>();
let resolve: ((signature: string | undefined) => void) | undefined;

function finish(accepted: boolean) {
  const pending = resolve;
  resolve = undefined;
  visible.value = false;
  pending?.(accepted ? plan.value?.signature : undefined);
}

async function confirm(input: Record<string, unknown>) {
  plan.value = await previewCanvasMedia(input);
  visible.value = true;
  return new Promise<string | undefined>(done => {
    resolve = done;
  });
}

onBeforeUnmount(() => finish(false));
defineExpose({confirm});
</script>
<style scoped>
.generationPreview {
  display: grid;
  gap: 12px
}

.generationPreview p {
  margin: 0;
  line-height: 1.6
}

.references {
  display: flex;
  gap: 12px;
  overflow-x: auto
}

.references > div {
  display: grid;
  gap: 5px;
  flex: 0 0 160px
}

.references .el-image {
  width: 160px;
  height: 140px;
  background: var(--el-fill-color-light);
  border-radius: 7px
}

.references small {
  color: var(--el-text-color-secondary)
}

pre {
  max-height: 260px;
  overflow: auto;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font-size: 12px
}

summary {
  cursor: pointer
}
</style>
