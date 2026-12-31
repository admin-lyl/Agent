<template>
  <el-dialog v-model="visible" :title="title" width="min(580px, 94vw)" :close-on-click-modal="false"
             :close-on-press-escape="!busy" :show-close="!busy" class="projectFileDialog">
    <template v-if="mode === 'menu' && entry">
      <p class="path">{{ entry.path }}</p>
      <p v-if="entry.permissions?.reason" class="hint">{{ entry.permissions.reason }}</p>
      <div class="actionGrid">
        <button v-if="entry.type === 'directory'" :disabled="!entry.permissions?.create"
                @click="prepare('file', entry)">新建文本文件
        </button>
        <button v-if="entry.type === 'directory'" :disabled="!entry.permissions?.create"
                @click="prepare('directory', entry)">新建文件夹
        </button>
        <button :disabled="!entry.permissions?.manage" @click="prepare('rename', entry)">重命名</button>
        <button :disabled="!entry.permissions?.manage" @click="prepare('move', entry)">移动</button>
        <button :disabled="!entry.permissions?.manage" @click="prepare('trash', entry)">移入回收站</button>
      </div>
    </template>
    <template v-else-if="mode === 'bin'">
      <p class="hint">删除的项目文件保留在这里，可恢复到原位置或指定新位置。</p>
      <div v-for="item in trash" :key="item.id" class="trashItem">
        <div><strong>{{ item.path }}</strong><small>{{ new Date(item.deletedAt).toLocaleString() }}</small></div>
        <button :disabled="busy" @click="prepareRestore(item)">恢复…</button>
      </div>
      <p v-if="!trash.length && !busy">回收站为空</p>
    </template>
    <form v-else @submit.prevent="submit">
      <p v-if="mode === 'trash'">将「{{ entry?.label }}」{{
          entry?.type === 'directory' ? '及其全部内容' : ''
        }}移入项目回收站，可稍后恢复。</p>
      <label v-else class="pathLabel">{{ mode === 'rename' ? '新名称' : '项目内路径' }}<input v-model="path"
                                                                                              :disabled="busy"
                                                                                              aria-label="文件操作路径"
                                                                                              autofocus
                                                                                              autocomplete="off"/></label>
      <p v-if="['file', 'directory', 'move', 'restore', 'copy'].includes(mode)" class="hint">相对于当前项目，例如
        docs/脚本.md。目标父文件夹需要已存在。</p>
      <p v-if="mode === 'file'" class="hint">支持 .txt、.md、.json、.csv、.srt、.vtt、.yaml、.yml、.log。</p>
      <div class="dialogActions">
        <button type="button" :disabled="busy" @click="visible = false">取消</button>
        <button type="submit" class="primary" :disabled="busy || (!path.trim() && mode !== 'trash')">
          {{ busy ? '处理中…' : mode === 'trash' ? '移入回收站' : '确定' }}
        </button>
      </div>
    </form>
    <p v-if="error" class="operationError" role="alert">{{ error }}</p>
  </el-dialog>
</template>
<script setup lang="ts">
import {computed, ref} from 'vue';
import {ElDialog} from 'element-plus';
import {
  inspectProjectFile,
  listProjectTrash,
  projectFileAction,
  type ProjectFileEntry,
  type ProjectTrashEntry
} from '../../../api/projectFiles';
import {projectFileDrafts} from '../projectFileDrafts';

const props = defineProps<{ projectId: string }>();
const emit = defineEmits<{
  changed: [change: { action: string; path: string; oldPath?: string; type?: 'file' | 'directory' }]
}>();
type Mode = 'menu' | 'file' | 'directory' | 'rename' | 'move' | 'trash' | 'bin' | 'restore' | 'copy';
const visible = ref(false), mode = ref<Mode>('menu'), path = ref(''), error = ref(''), busy = ref(false);
const entry = ref<ProjectFileEntry>(), trash = ref<ProjectTrashEntry[]>([]);
let revision = '', copyText = '', restoreId = '';
const title = computed(() => ({
  menu: '文件操作',
  file: '新建文本文件',
  directory: '新建文件夹',
  rename: '重命名',
  move: '移动文件',
  trash: '移入回收站',
  bin: '项目回收站',
  restore: '恢复文件',
  copy: '另存为'
}[mode.value]));
const parent = (value: string) => value.includes('/') ? value.slice(0, value.lastIndexOf('/')) : '';

async function prepare(next: Mode, value?: ProjectFileEntry, text = '') {
  mode.value = next;
  entry.value = value;
  error.value = '';
  visible.value = true;
  copyText = text;
  revision = '';
  const folder = next === 'copy' && !value?.permissions?.manage ? '' : value?.type === 'directory' ? value.path : value ? parent(value.path) : '';
  const copyName = (value?.label || value?.name || '文件.txt').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-');
  path.value = next === 'rename' ? value!.name : next === 'move' ? value!.path : [folder, next === 'directory' ? '新建文件夹' : next === 'copy' ? '副本-' + copyName : '未命名.md'].filter(Boolean).join('/');
  if (['move', 'rename', 'trash'].includes(next) && value) {
    busy.value = true;
    try {
      if (!await projectFileDrafts(props.projectId).saveAll(value.path)) throw Error('此路径下有未保存内容，请先处理保存错误，再进行文件操作。');
      revision = (await inspectProjectFile(props.projectId, value.path)).revision;
    } catch (e) {
      error.value = (e as Error).message;
    } finally {
      busy.value = false;
    }
  }
  if (next === 'bin') {
    busy.value = true;
    try {
      trash.value = await listProjectTrash(props.projectId);
    } catch (e) {
      error.value = (e as Error).message;
    } finally {
      busy.value = false;
    }
  }
}

function prepareRestore(item: ProjectTrashEntry) {
  mode.value = 'restore';
  restoreId = item.id;
  path.value = item.path;
  error.value = '';
}

async function submit() {
  if (busy.value) return;
  busy.value = true;
  error.value = '';
  try {
    const action = mode.value, oldPath = entry.value?.path;
    let destination = path.value.trim();
    if (action === 'rename') {
      if (/[\\/]/.test(destination)) throw Error('重命名只填写名称；移动目录请使用“移动”。');
      destination = [parent(oldPath!), destination].filter(Boolean).join('/');
    }
    let result: { path: string };
    if (action === 'file' || action === 'directory' || action === 'copy') result = await projectFileAction(props.projectId, {
      action: 'create',
      path: destination,
      type: action === 'directory' ? 'directory' : 'file',
      text: action === 'copy' ? copyText : /\.json$/i.test(destination) ? '{}\n' : ''
    });
    else if (action === 'restore') result = await projectFileAction(props.projectId, {
      action: 'restore',
      id: restoreId,
      target: destination
    });
    else {
      if (!revision || !oldPath) throw Error('文件状态未成功读取，请关闭此窗口后重试。');
      result = await projectFileAction(props.projectId, action === 'trash' ? {
        action: 'trash',
        path: oldPath,
        revision
      } : {action: 'move', path: oldPath, target: destination, revision});
    }
    visible.value = false;
    emit('changed', {
      action,
      oldPath,
      path: result.path,
      type: action === 'directory' ? 'directory' : action === 'file' || action === 'copy' ? 'file' : undefined
    });
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}

defineExpose({open: prepare});
</script>
<style scoped>
.path, .hint {
  overflow-wrap: anywhere
}

.hint {
  font-size: 12px;
  color: var(--h3-text-muted);
  line-height: 1.7
}

.actionGrid {
  display: flex;
  flex-wrap: wrap;
  gap: 10px
}

.pathLabel {
  display: flex;
  flex-direction: column;
  gap: 10px
}

.pathLabel input {
  padding: 10px;
  background: var(--h3-surface-input);
  border: 1px solid var(--h3-border-strong);
  border-radius: 6px;
  color: var(--h3-text);
  font: 13px Consolas, monospace;
  width: 100%;
  box-sizing: border-box
}

.dialogActions {
  display: flex;
  gap: 10px;
  justify-content: flex-end;
  margin-top: 22px
}

button {
  padding: 8px 13px;
  border: 1px solid var(--h3-border-strong);
  border-radius: 6px;
  background: var(--h3-surface-raised);
  color: var(--h3-text-secondary);
  cursor: pointer
}

button:disabled {
  opacity: .45;
  cursor: default
}

button.primary {
  background: var(--h3-accent);
  color: var(--h3-accent-ink);
  border-color: var(--h3-accent)
}

.operationError {
  color: var(--h3-danger);
  white-space: pre-wrap
}

.trashItem {
  display: flex;
  gap: 12px;
  align-items: center;
  padding: 12px 0;
  border-bottom: 1px solid var(--h3-border)
}

.trashItem > div {
  flex: 1;
  overflow-wrap: anywhere;
  min-width: 0
}

.trashItem small {
  display: block;
  color: var(--h3-text-muted);
  margin-top: 6px
}
</style>
