<template>
  <el-dialog
      v-model="visible"
      :title="title"
      width="min(680px, 92vw)"
      append-to-body
      :close-on-click-modal="!busy"
      @closed="reset">
    <div class="workspaceBrowser">
      <div class="directoryHeader">
        <el-button :icon="IconArrowUp" circle :disabled="!listing?.parent || busy" aria-label="上一级目录"
                   @click="load(listing?.parent ?? '')"/>
        <el-input
            v-model="pathDraft"
            class="pathInput"
            placeholder="输入绝对路径，例如 D:\\H3Projects"
            aria-label="目录绝对路径"
            @keydown.enter.prevent="load(pathDraft)">
          <template #prefix>
            <IconFolder :size="15"/>
          </template>
        </el-input>
        <el-button :icon="IconCornerDownLeft" :disabled="busy" aria-label="前往路径" @click="load(pathDraft)"/>
        <el-button :icon="IconFolderPlus" :disabled="busy || !listing?.absolutePath" @click="createFolder">新建文件夹
        </el-button>
      </div>

      <el-alert v-if="errorMessage" :title="errorMessage" type="error" :closable="false"/>

      <div v-loading="busy" class="entryList" role="listbox" aria-label="目录列表">
        <button
            v-for="entry in listing?.entries ?? []"
            :key="entry.path"
            class="entryRow"
            type="button"
            role="option"
            :aria-selected="false"
            @click="load(entry.path)">
          <IconFolder :size="18"/>
          <span class="entryName">{{ entry.name }}</span>
          <IconChevronRight :size="14" class="chevron"/>
        </button>
        <p v-if="!busy && !errorMessage && !(listing?.entries ?? []).length" class="empty">当前目录没有子文件夹</p>
      </div>
      <p class="hint">{{ hint }}</p>
    </div>
    <template #footer>
      <el-button :disabled="busy" @click="visible = false">取消</el-button>
      <el-button v-if="nativeAvailable" :disabled="busy" @click="chooseNative">系统选择器</el-button>
      <el-button type="primary" :disabled="busy || !listing?.absolutePath" @click="confirm">
        选择此目录
      </el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import {computed, ref} from "vue";
import {ElMessage, ElMessageBox} from "element-plus";
import {
  IconArrowUp,
  IconChevronRight,
  IconCornerDownLeft,
  IconFolder,
  IconFolderPlus,
} from "@tabler/icons-vue";
import {browseDirectory, createFolder as createFolderApi, type WorkspaceListing} from "../../api/workspace";

const props = withDefaults(defineProps<{ initialPath?: string; title?: string; hint?: string }>(), {
  title: "选择工作目录",
  hint: "项目创建时会在所选保存位置下建立独立文件夹；打开已有项目时会读取所选文件夹。",
});
const visible = defineModel<boolean>({required: true});
const emit = defineEmits<{ select: [path: string] }>();
const listing = ref<WorkspaceListing>();
const pathDraft = ref("");
const busy = ref(false);
const errorMessage = ref("");
const desktop = new URLSearchParams(window.location.search).get("desktop") === "1";
const nativeAvailable = ref(desktop || ["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname));

const currentPath = computed(() => listing.value?.absolutePath ?? "");

async function load(path: string) {
  if (busy.value) return;
  busy.value = true;
  errorMessage.value = "";
  try {
    listing.value = await browseDirectory(path || undefined);
    pathDraft.value = listing.value.absolutePath;
  } catch (error) {
    listing.value = undefined;
    pathDraft.value = "";
    errorMessage.value = error instanceof Error ? error.message : "读取目录失败";
  } finally {
    busy.value = false;
  }
}

async function createFolder() {
  if (!currentPath.value) return;
  const result = await ElMessageBox.prompt("请输入文件夹名称", "新建文件夹", {
    inputValue: "新项目",
    confirmButtonText: "创建",
    cancelButtonText: "取消",
    inputValidator: (value) => !!value?.trim() && !/[\\/:*?"<>|]/.test(value) || "请输入有效的文件夹名称",
  }).catch(() => null);
  if (!result) return;
  try {
    await createFolderApi(currentPath.value, result.value.trim());
    ElMessage.success("文件夹已创建");
    await load(currentPath.value);
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : "创建文件夹失败");
  }
}

function confirm() {
  if (!currentPath.value) return;
  emit("select", currentPath.value);
  visible.value = false;
}

async function chooseNative() {
  if (busy.value) return true;
  busy.value = true;
  errorMessage.value = "";
  try {
    const query = new URLSearchParams({path: currentPath.value || props.initialPath || "", title: props.title});
    const endpoint = desktop ? "/api/desktop/choose-directory" : "/api/workspace/directory-picker";
    const response = await fetch(`${endpoint}?${query}`, {method: "POST"});
    const body = await response.json() as { path?: string | null; available?: boolean; message?: string };
    if (body.available === false) {
      nativeAvailable.value = false;
      return false;
    }
    if (!response.ok) throw new Error(body.message || "系统目录选择器打开失败");
    if (body.path) {
      visible.value = false;
      emit("select", body.path);
    }
    return true;
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : "系统目录选择器打开失败";
    return false;
  } finally {
    busy.value = false;
  }
}

function reset() {
  listing.value = undefined;
  errorMessage.value = "";
  pathDraft.value = "";
}

async function open() {
  if (busy.value) return;
  if (nativeAvailable.value && await chooseNative()) return;
  const nativeError = errorMessage.value;
  visible.value = true;
  await load(props.initialPath || "");
  if (nativeError) errorMessage.value = nativeError;
}

defineExpose({open, load, busy});
</script>

<style scoped>
.workspaceBrowser {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.directoryHeader {
  display: flex;
  align-items: center;
  gap: 6px;
}

.pathInput {
  flex: 1;
  min-width: 0;
}

.entryList {
  min-height: 260px;
  max-height: 320px;
  overflow-y: auto;
  border: 1px solid var(--el-border-color-light);
  border-radius: var(--el-border-radius-base);
}

.entryRow {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 9px 12px;
  border: 0;
  background: transparent;
  color: var(--el-text-color-primary);
  font-size: 13px;
  text-align: left;
  cursor: pointer;
}

.entryRow:hover,
.entryRow:focus-visible {
  outline: none;
  background: var(--el-fill-color-light);
}

.entryRow svg {
  flex-shrink: 0;
  color: var(--el-color-primary);
}

.entryName {
  overflow: hidden;
  flex: 1;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.chevron {
  color: var(--el-text-color-placeholder);
}

.empty {
  margin: 24px 0;
  color: var(--el-text-color-secondary);
  font-size: 12px;
  text-align: center;
}

.hint {
  margin: 0;
  color: var(--el-text-color-placeholder);
  font-size: 11px;
}
</style>
