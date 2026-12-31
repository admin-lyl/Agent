<template>
  <el-dialog v-model="visible" title="新建项目" width="min(520px, 92vw)" append-to-body :close-on-click-modal="false">
    <el-form class="newProjectForm" label-position="top" @submit.prevent="submit">
      <el-form-item label="项目名称" :error="nameError">
        <el-input
            v-model="name"
            placeholder="例如：雨夜霓虹短片"
            maxlength="80"
            show-word-limit
            autofocus
            @keydown.enter.prevent="submit"/>
      </el-form-item>
      <el-form-item label="保存到">
        <div class="location">
          <IconFolder :size="16" aria-hidden="true"/>
          <span class="locationPath" :title="saveDirectory">{{ saveDirectory || '未选择工作目录' }}</span>
          <el-button text :disabled="creating || workspaceUpdating" @click="emit('change-location')">
            {{ saveDirectory ? '更改' : '选择工作目录' }}
          </el-button>
        </div>
      </el-form-item>
      <p class="hint">项目会创建在当前保存位置下。已有项目请到项目页选择“打开已有项目”。</p>
    </el-form>
    <template #footer>
      <div class="dialogFooter">
        <div class="footerActions">
          <el-button :disabled="creating" @click="visible = false">取消</el-button>
          <el-button type="primary" :loading="creating" :disabled="workspaceUpdating" @click="submit">
            {{ saveDirectory ? '创建项目' : '选择工作目录' }}
          </el-button>
        </div>
      </div>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import {ref, watch} from "vue";
import {ElMessage} from "element-plus";
import {IconFolder} from "@tabler/icons-vue";
import {createProject, type ProjectDetail, type ProjectCanvas} from "../../api/workspace";

const props = defineProps<{ saveDirectory: string; initialName?: string; workspaceUpdating?: boolean }>();
const visible = defineModel<boolean>({required: true});
const emit = defineEmits<{
  created: [project: ProjectDetail & { firstCanvas: ProjectCanvas }];
  "change-location": [];
}>();
const name = ref("");
const creating = ref(false);
const nameError = ref("");

watch(visible, (open) => {
  if (!open) return;
  name.value = props.initialName?.slice(0, 80) ?? "";
  nameError.value = "";
});

async function submit() {
  if (creating.value || props.workspaceUpdating) return;
  if (!props.saveDirectory) {
    emit("change-location");
    return;
  }
  const value = name.value.trim();
  if (!value) {
    nameError.value = "请输入项目名称";
    return;
  }
  if (/[\\/:*?"<>|]/.test(value)) {
    nameError.value = "项目名称不能包含 \\ / : * ? \" < > |";
    return;
  }
  creating.value = true;
  try {
    const project = await createProject(value, {
      originalPrompt: "",
      storyboard: undefined,
      directory: props.saveDirectory
    });
    emit("created", project);
    visible.value = false;
    ElMessage.success(`项目「${project.name}」已创建`);
  } catch (error) {
    nameError.value = error instanceof Error ? error.message : "创建项目失败";
  } finally {
    creating.value = false;
  }
}
</script>

<style scoped>
.newProjectForm {
  display: flex;
  flex-direction: column;
}

.location {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 8px 10px;
  border: 1px solid var(--el-border-color-light);
  border-radius: var(--el-border-radius-small);
  background: var(--el-fill-color-lighter);
  color: var(--el-text-color-regular);
  font-size: 12px;
}

.location svg {
  flex-shrink: 0;
  color: var(--el-color-primary);
}

.locationPath {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.hint {
  margin: 0;
  color: var(--el-text-color-placeholder);
  font-size: 11px;
  line-height: 1.6;
}

.dialogFooter {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 12px;
}

.footerActions {
  display: flex;
  gap: 8px;
}
</style>
