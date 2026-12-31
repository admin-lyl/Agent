<template>
  <section ref="panel" class="projectFiles" :style="{ '--tree-width': width + 'px', right: agentInset + 'px' }"
           aria-label="项目文件工作区" @dblclick.stop @dragover.stop @drop.stop.prevent>
    <aside class="fileRail" aria-label="项目文件树">
      <header :title="'当前项目：' + projectName">
        <IconFolder :size="15"/>
        <strong>工作区文件</strong>
        <div class="headerActions" role="toolbar" aria-label="文件管理">
          <button title="新建文件" aria-label="新建文件" @click="manager?.open('file')">
            <IconFilePlus :size="15"/>
          </button>
          <button title="新建文件夹" aria-label="新建文件夹" @click="manager?.open('directory')">
            <IconFolderPlus :size="15"/>
          </button>
          <button title="刷新项目文件" aria-label="刷新项目文件" :disabled="refreshing" @click="refresh">
            <IconRefresh :size="15" :class="{ spinning: refreshing }"/>
          </button>
        </div>
      </header>
      <label class="fileSearch">
        <IconSearch :size="13"/>
        <input ref="searchInput" v-model="query" placeholder="搜索文件" aria-label="搜索项目文件"
               @keydown.esc.stop="query = ''"/>
        <button v-if="query" aria-label="清空文件搜索" @click="query = ''">
          <IconX :size="12"/>
        </button>
      </label>
      <div class="treeOptions" role="toolbar" aria-label="文件树工具">
        <button title="脚本总览" aria-label="脚本总览" :aria-pressed="active === 'overview'"
                @click="active = 'overview'">
          <IconFileText :size="15"/>
        </button>
        <button title="定位当前文件" aria-label="定位当前文件" :disabled="!selected" @click="revealSelected">
          <IconFocusCentered :size="15"/>
        </button>
        <button title="收起全部目录" aria-label="收起全部目录" @click="expanded = new Set(); query = ''">
          <IconListTree :size="15"/>
        </button>
        <button :title="showSystem ? '隐藏工程文件' : '显示工程文件'" aria-label="显示工程文件"
                :aria-pressed="showSystem" @click="showSystem = !showSystem">
          <IconEye :size="15"/>
        </button>
        <button title="回收站" aria-label="回收站" @click="manager?.open('bin')">
          <IconTrash :size="15"/>
        </button>
        <span v-if="searching" class="searchStatus" role="status">搜索中…</span>
      </div>
      <div v-if="error" class="treeError" role="alert">{{ error }}
        <button @click="refresh">重试</button>
      </div>
      <div ref="tree" class="treeScroll" role="tree" aria-label="当前项目文件" @keydown="treeKeydown">
        <div v-for="row in rows" :key="entryKey(row.entry)" class="treeRow"
             :class="{ selected: active === entryKey(row.entry), markdownFile: row.entry.kind === 'markdown', canvasFile: row.entry.type === 'canvas' }"
             :style="{ paddingLeft: 8 + row.depth * 15 + 'px' }" role="treeitem" tabindex="0"
             :aria-level="row.depth + 1" :aria-selected="active === entryKey(row.entry)"
             :aria-expanded="expandable(row.entry) ? expanded.has(row.entry.path) : undefined"
             :title="row.entry.label + '\n' + row.entry.path" @click="selectEntry(row.entry, false)"
             @dblclick.stop="selectEntry(row.entry, true)" @contextmenu.prevent.stop="manager?.open('menu', row.entry)">
          <button v-if="expandable(row.entry) && !query.trim()" class="twisty"
                  :aria-label="(expanded.has(row.entry.path) ? '收起 ' : '展开 ') + row.entry.label" tabindex="-1"
                  @click.stop="toggle(row.entry)">
            <IconChevronDown v-if="expanded.has(row.entry.path)" :size="13"/>
            <IconChevronRight v-else :size="13"/>
          </button>
          <span v-else class="twisty"/>
          <component :is="entryIcon(row.entry)" :size="15" class="entryIcon"/>
          <span class="entryName">{{ row.entry.label }}<small v-if="query.trim()">{{ row.entry.path }}</small></span>
          <span v-if="row.entry.type === 'node'" class="entryTag">节点</span><span v-else-if="row.entry.system"
                                                                                   class="entryTag">工程</span>
          <button v-if="row.entry.type !== 'node'" class="entryMenu" :aria-label="'操作 ' + row.entry.label"
                  @click.stop="manager?.open('menu', row.entry)">⋯
          </button>
        </div>
        <p v-if="!rows.length && !refreshing && !searching" class="treeHint">
          {{ query.trim() ? '没有匹配的项目文件' : '项目目录中暂无文件' }}</p>
        <p v-if="truncated" class="treeHint">仅显示部分结果，请缩小搜索范围或展开具体目录。</p>
      </div>
      <footer class="railFooter">{{ query.trim() ? '搜索整个项目' : '当前项目 · 文件工作区' }}</footer>
    </aside>
    <div class="railResize" role="separator" tabindex="0" aria-label="调整文件树宽度" aria-orientation="vertical"
         :aria-valuenow="Math.round(width)" aria-valuemin="180" aria-valuemax="480" @pointerdown="startResize"
         @pointermove="moveResize" @pointerup="finishResize" @pointercancel="finishResize" @keydown="resizeKey"/>
    <main class="fileMain">
      <div class="fileTabs" role="tablist" aria-label="已打开的项目文件">
        <button role="tab" :aria-selected="active === 'overview'" :class="{ current: active === 'overview' }"
                @click="active = 'overview'">
          <IconFileText :size="14"/>
          脚本总览
        </button>
        <div v-for="tab in tabs" :key="entryKey(tab.entry)" class="fileTab"
             :class="{ current: active === entryKey(tab.entry), preview: tab.preview }" @dblclick="tab.preview = false">
          <button role="tab" :aria-selected="active === entryKey(tab.entry)" :title="tab.entry.path"
                  @click="active = entryKey(tab.entry)">
            <component :is="entryIcon(tab.entry)" :size="14"/>
            <span>{{ tab.entry.label }}</span><span v-if="draftStore.drafts.get(tab.entry.path)?.dirty" class="dirtyDot"
                                                    aria-label="未保存">●</span></button>
          <button class="closeTab" :aria-label="'关闭 ' + tab.entry.label" @click.stop="closeTab(entryKey(tab.entry))">
            <IconX :size="12"/>
          </button>
        </div>
      </div>
      <div class="fileContent" role="tabpanel">
        <canvasDocument v-if="active === 'overview'" :name="canvasName" :project-name="projectName" :nodes="nodes"
                        @focus="id => $emit('locate', { canvasId, canvasName, nodeId: id })"/>
        <projectFilePreview v-else-if="selected" :key="entryKey(selected)" :project-id="projectId" :entry="selected"
                            :missing="selectedMissing" :current-canvas-id="canvasId" :current-nodes="nodes"
                            :revision="revision" @locate="location => $emit('locate', location)" @node="openNode"
                            @dirty="pinActive" @saved="refresh"
                            @save-copy="text => manager?.open('copy', selected, text)"
                            @reference="entry => $emit('reference', entry)"/>
        <div v-else class="noSelection">从左侧选择项目文件进行预览</div>
      </div>
      <p v-if="saveError" class="stateError" role="alert">{{ saveError }}</p>
    </main>
    <projectFileManager ref="manager" :project-id="projectId" @changed="filesChanged"/>
  </section>
</template>
<script setup lang="ts">
import {computed, nextTick, onBeforeUnmount, onMounted, ref, shallowReactive, watch} from 'vue';
import {
  IconChevronDown,
  IconChevronRight,
  IconEye,
  IconFile,
  IconFilePlus,
  IconFileText,
  IconFocusCentered,
  IconFolder,
  IconFolderPlus,
  IconListTree,
  IconMarkdown,
  IconMusic,
  IconPhoto,
  IconRefresh,
  IconSearch,
  IconTrash,
  IconVector,
  IconVideo,
  IconX
} from '@tabler/icons-vue';
import canvasDocument from './canvasDocument.vue';
import projectFilePreview from './projectFilePreview.vue';
import {
  listProjectFiles,
  readFileView,
  saveFileView,
  projectFileKey,
  isProjectSystemPath,
  type ProjectFileEntry,
  type ProjectFileLocation,
  type ProjectFileView
} from '../../../api/projectFiles';
import type {CanvasNode} from '../canvasModel';
import {ElMessageBox} from 'element-plus';
import projectFileManager from './projectFileManager.vue';
import {projectFileDrafts} from '../projectFileDrafts';
import {projectFileKind} from '../../../api/projectFiles';

const props = defineProps<{
  projectId: string;
  projectName: string;
  canvasId: string;
  canvasName: string;
  nodes: CanvasNode[];
  agentOpen: boolean
}>();
const emit = defineEmits<{
  locate: [location: ProjectFileLocation];
  reference: [entry: ProjectFileEntry];
  changed: [change: { action: string; path: string; oldPath?: string }]
}>();
const manager = ref<InstanceType<typeof projectFileManager>>();
const draftStore = projectFileDrafts(props.projectId);
const panel = ref<HTMLElement>(), tree = ref<HTMLElement>(), searchInput = ref<HTMLInputElement>();
const width = ref(260), showSystem = ref(false), query = ref(''), active = ref('overview'), error = ref(''),
    saveError = ref(''), refreshing = ref(false), searching = ref(false), truncated = ref(false), revision = ref(0),
    agentInset = ref(0);
const expanded = ref(new Set<string>()), children = shallowReactive(new Map<string, ProjectFileEntry[]>()),
    tabs = ref<{ entry: ProjectFileEntry; preview: boolean }[]>([]), searchResults = ref<ProjectFileEntry[]>([]);
const lifetime = new AbortController();
let searchController: AbortController | undefined, searchTimer: ReturnType<typeof setTimeout> | undefined,
    saveTimer: ReturnType<typeof setTimeout> | undefined, pollTimer: ReturnType<typeof setInterval> | undefined,
    resizeObserver: ResizeObserver | undefined;
const requests = new Map<string, Promise<void>>();
let ready = false, canPersist = false, refreshAgain = false, refreshingGeneration = 0;
const entryKey = (entry: ProjectFileEntry) => projectFileKey({
  path: entry.path,
  nodeId: entry.type === 'node' ? entry.name : undefined
});
const expandable = (entry: ProjectFileEntry) => ['directory', 'canvas'].includes(entry.type);

function entryIcon(entry: ProjectFileEntry) {
  return entry.type === 'directory' ? IconFolder : entry.type === 'canvas' || entry.type === 'node' ? IconVector : entry.kind === 'image' ? IconPhoto : entry.kind === 'video' ? IconVideo : entry.kind === 'audio' ? IconMusic : entry.kind === 'markdown' ? IconMarkdown : entry.kind === 'text' ? IconFileText : IconFile;
}

const rows = computed(() => {
  if (query.value.trim()) return searchResults.value.map(entry => ({entry, depth: 0}));
  const result: { entry: ProjectFileEntry; depth: number }[] = [];

  function append(path: string, depth: number) {
    for (const entry of children.get(path) || []) {
      result.push({entry, depth});
      if (expandable(entry) && expanded.value.has(entry.path)) append(entry.path, depth + 1);
    }
  }

  append('', 0);
  return result;
});
const selected = computed(() => {
  const tab = tabs.value.find(tab => entryKey(tab.entry) === active.value);
  if (!tab) return;
  const latest = [...children.values()].flat().find(entry => entryKey(entry) === active.value) || searchResults.value.find(entry => entryKey(entry) === active.value);
  return latest || tab.entry;
});
const parentPath = (path: string) => path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
const selectedMissing = computed(() => {
  const entry = selected.value;
  if (!entry || (!showSystem.value && isProjectSystemPath(entry.path))) return false;
  return [...ancestors(entry.path), entry.path].some(path => {
    const parent = children.get(parentPath(path));
    return !!parent && !parent.some(item => item.path === path);
  });
});

function ancestors(path: string) {
  const parts = path.split('/'), result: string[] = [];
  for (let i = 1; i < parts.length; i++) result.push(parts.slice(0, i).join('/'));
  return result;
}

async function revealSelected() {
  const entry = selected.value;
  if (!entry) return;
  query.value = '';
  if (isProjectSystemPath(entry.path)) showSystem.value = true;
  expanded.value = new Set([...expanded.value, ...ancestors(entry.path), ...(entry.type === 'node' ? [entry.path] : [])]);
  try {
    await nextTick();
    for (const path of ['', ...ancestors(entry.path), ...(entry.type === 'node' ? [entry.path] : [])]) await load(path);
    await nextTick();
    const target = tree.value?.querySelector<HTMLElement>('.treeRow.selected');
    target?.scrollIntoView({block: 'nearest'});
    target?.focus({preventScroll: true});
  } catch (e) {
    if (!lifetime.signal.aborted) error.value = (e as Error).message;
  }
}

function state(): ProjectFileView {
  return {
    version: 1,
    expanded: [...expanded.value].slice(0, 150),
    active: active.value,
    width: width.value,
    showSystem: showSystem.value,
    tabs: tabs.value.map(({entry, preview}) => ({
      path: entry.path,
      label: entry.label,
      type: entry.type,
      kind: entry.kind,
      preview,
      canvasId: entry.locations?.[0]?.canvasId, ...(entry.type === 'node' ? {nodeId: entry.name} : {})
    }))
  };
}

function persist() {
  if (!ready || !canPersist) return;
  void saveFileView(props.projectId, state()).then(() => {
    saveError.value = '';
  }).catch(e => {
    saveError.value = '文件工作区状态保存失败：' + e.message;
  });
}

watch([expanded, tabs, active, width, showSystem], () => {
  if (!ready) return;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(persist, 400);
}, {deep: true});

async function load(path: string) {
  if (requests.has(path)) return requests.get(path);
  const generation = refreshingGeneration;
  const promise = listProjectFiles(props.projectId, path, showSystem.value, '', lifetime.signal).then(result => {
    if (lifetime.signal.aborted || generation !== refreshingGeneration) return;
    children.set(path, result.entries);
    if (result.truncated) truncated.value = true;
  }).finally(() => {
    if (requests.get(path) === promise) requests.delete(path);
  });
  requests.set(path, promise);
  return promise;
}

async function toggle(entry: ProjectFileEntry) {
  const next = new Set(expanded.value);
  if (next.has(entry.path)) next.delete(entry.path);
  else {
    next.add(entry.path);
    if (!children.has(entry.path)) try {
      await load(entry.path);
    } catch (e) {
      if (!lifetime.signal.aborted) error.value = (e as Error).message;
    }
  }
  expanded.value = next;
}

function selectEntry(entry: ProjectFileEntry, fixed: boolean) {
  if (entry.type === 'directory') {
    if (query.value.trim()) {
      query.value = '';
      expanded.value = new Set([...expanded.value, ...ancestors(entry.path), entry.path]);
      void refresh();
    } else if (!fixed) void toggle(entry);
    return;
  }
  const key = entryKey(entry), old = tabs.value.find(tab => entryKey(tab.entry) === key);
  if (old) {
    if (fixed) old.preview = false;
  } else {
    const preview = tabs.value.findIndex(tab => tab.preview);
    if (!fixed && preview >= 0) tabs.value.splice(preview, 1);
    if (tabs.value.length >= 30) {
      error.value = '最多同时打开 30 个文件，请先关闭部分标签。';
      return;
    }
    tabs.value.push({entry, preview: !fixed});
  }
  active.value = key;
}

function pinActive() {
  const tab = tabs.value.find(tab => entryKey(tab.entry) === active.value);
  if (tab) tab.preview = false;
}

async function closeTab(key: string) {
  const tab = tabs.value.find(tab => entryKey(tab.entry) === key);
  if (!tab) return;
  const draft = draftStore.drafts.get(tab.entry.path);
  if (draft?.saving) {
    error.value = '文件正在保存，请稍后关闭。';
    return;
  }
  if (draft?.dirty) {
    const choice = await ElMessageBox.confirm(`「${tab.entry.label}」有未保存的修改。`, '关闭文件', {
      confirmButtonText: '保存并关闭',
      cancelButtonText: '放弃并关闭',
      distinguishCancelAndClose: true,
      type: 'warning'
    }).then(() => 'save').catch(action => action === 'cancel' ? 'discard' : 'keep');
    if (choice === 'keep' || choice === 'save' && !await draftStore.save(tab.entry.path)) return;
    if (choice === 'discard') draftStore.forget(tab.entry.path);
  }
  const index = tabs.value.indexOf(tab);
  if (index < 0) return;
  tabs.value.splice(index, 1);
  if (active.value === key) active.value = tabs.value[Math.min(index, tabs.value.length - 1)] ? entryKey(tabs.value[Math.min(index, tabs.value.length - 1)].entry) : 'overview';
}

async function filesChanged(change: { action: string; path: string; oldPath?: string; type?: 'file' | 'directory' }) {
  emit('changed', change);
  const {action, path, oldPath} = change;
  const matches = (value: string) => !!oldPath && (value === oldPath || value.startsWith(oldPath + '/'));
  if (['move', 'rename'].includes(action) && oldPath) {
    draftStore.remap(oldPath, path);
    for (const tab of tabs.value) if (matches(tab.entry.path)) {
      const wasActive = entryKey(tab.entry) === active.value, next = path + tab.entry.path.slice(oldPath.length),
          name = next.split('/').at(-1)!;
      tab.entry = {...tab.entry, path: next, name, label: name, kind: projectFileKind(name)};
      if (wasActive) active.value = entryKey(tab.entry);
    }
    expanded.value = new Set([...expanded.value].map(value => matches(value) ? path + value.slice(oldPath.length) : value));
  }
  if (action === 'trash') {
    for (const tab of [...tabs.value]) if (matches(tab.entry.path)) {
      draftStore.forget(tab.entry.path);
      await closeTab(entryKey(tab.entry));
    }
    expanded.value = new Set([...expanded.value].filter(value => !matches(value)));
  }
  query.value = '';
  expanded.value = new Set([...expanded.value, ...ancestors(path), ...(change.type === 'directory' ? [path] : [])]);
  refreshingGeneration++;
  requests.clear();
  children.clear();
  await refresh();
  if (change.type === 'file') {
    const name = path.split('/').at(-1)!;
    selectEntry({path, name, label: name, type: 'file', kind: projectFileKind(name)}, true);
  }
}

function openNode(node: CanvasNode) {
  if (!selected.value?.locations?.[0]) return;
  const location = selected.value.locations[0];
  selectEntry({
    path: selected.value.path,
    name: node.id,
    label: node.data.label || node.id,
    type: 'node',
    locations: [{...location, nodeId: node.id, nodeName: node.data.label}]
  }, true);
}

async function refresh() {
  if (refreshing.value) {
    refreshAgain = true;
    return;
  }
  refreshing.value = true;
  error.value = '';
  truncated.value = false;
  try {
    await load('');
    const paths = new Set([...expanded.value, ...tabs.value.flatMap(tab => ancestors(tab.entry.path))]);
    for (const path of [...paths].sort((a, b) => a.split('/').length - b.split('/').length)) {
      if (lifetime.signal.aborted) break;
      const parent = children.get(parentPath(path));
      if (!parent?.some(entry => entry.path === path && expandable(entry))) {
        children.delete(path);
        continue;
      }
      try {
        await load(path);
      } catch (e) {
        if (!lifetime.signal.aborted) error.value = `无法刷新 ${path}：${(e as Error).message}`;
      }
    }
    for (const tab of tabs.value) {
      const latest = [...children.values()].flat().find(entry => entryKey(entry) === entryKey(tab.entry));
      if (latest && JSON.stringify(latest) !== JSON.stringify(tab.entry)) tab.entry = latest;
    }
    revision.value++;
    if (query.value.trim()) search();
  } catch (e) {
    if (!lifetime.signal.aborted) error.value = (e as Error).message;
  } finally {
    refreshing.value = false;
    if (refreshAgain && !lifetime.signal.aborted) {
      refreshAgain = false;
      void refresh();
    }
  }
}

function search() {
  searchController?.abort();
  searchController = new AbortController();
  const controller = searchController;
  if (!query.value.trim()) {
    searching.value = false;
    searchResults.value = [];
    return;
  }
  searching.value = true;
  void listProjectFiles(props.projectId, '', showSystem.value, query.value.trim(), controller.signal).then(result => {
    if (!controller.signal.aborted) {
      searchResults.value = result.entries;
      truncated.value = !!result.truncated;
    }
  }).catch(e => {
    if (!controller.signal.aborted) error.value = e.message;
  }).finally(() => {
    if (!controller.signal.aborted) searching.value = false;
  });
}

watch(query, () => {
  searchController?.abort();
  if (searchTimer) clearTimeout(searchTimer);
  searchTimer = setTimeout(search, 220);
});
watch(showSystem, async () => {
  if (!ready) return;
  refreshingGeneration++;
  requests.clear();
  children.clear();
  await refresh();
});

function treeKeydown(event: KeyboardEvent) {
  const elements = [...(tree.value?.querySelectorAll<HTMLElement>('.treeRow') || [])],
      index = elements.indexOf(document.activeElement as HTMLElement), row = rows.value[index];
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    elements[Math.max(0, Math.min(elements.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)))]?.focus();
  } else if (row && ['Enter', ' '].includes(event.key)) {
    event.preventDefault();
    selectEntry(row.entry, event.key === 'Enter');
  } else if (row && expandable(row.entry) && (event.key === 'ArrowRight' && !expanded.value.has(row.entry.path) || event.key === 'ArrowLeft' && expanded.value.has(row.entry.path))) {
    event.preventDefault();
    void toggle(row.entry);
  }
}

let drag: { id: number; x: number; width: number; handle: HTMLElement } | undefined;

function startResize(event: PointerEvent) {
  if (event.button || !event.isPrimary) return;
  event.preventDefault();
  const handle = event.currentTarget as HTMLElement;
  drag = {id: event.pointerId, x: event.clientX, width: width.value, handle};
  handle.setPointerCapture(event.pointerId);
}

function moveResize(event: PointerEvent) {
  if (drag?.id === event.pointerId) width.value = Math.max(180, Math.min(480, drag.width + event.clientX - drag.x));
}

function finishResize() {
  if (drag?.handle.hasPointerCapture(drag.id)) drag.handle.releasePointerCapture(drag.id);
  drag = undefined;
}

function resizeKey(event: KeyboardEvent) {
  if (['ArrowLeft', 'ArrowRight', 'Home'].includes(event.key)) {
    event.preventDefault();
    width.value = event.key === 'Home' ? 260 : Math.max(180, Math.min(480, width.value + (event.key === 'ArrowLeft' ? -16 : 16)));
  }
}

function shortcuts(event: KeyboardEvent) {
  if (!(event.ctrlKey || event.metaKey) || !panel.value?.getClientRects().length || event.target instanceof HTMLElement && event.target.closest('.el-dialog, .el-message-box')) return;
  if (event.key.toLowerCase() === 'f' && !event.shiftKey) {
    event.preventDefault();
    searchInput.value?.focus();
  }
  if (event.key.toLowerCase() === 's' && selected.value) {
    event.preventDefault();
    void draftStore.save(selected.value.path).then(ok => {
      if (ok) void refresh();
    });
  }
}

async function measureAgent() {
  resizeObserver?.disconnect();
  await nextTick();
  const agent = panel.value?.parentElement?.querySelector<HTMLElement>('#agentPanel');
  const measure = () => {
    agentInset.value = props.agentOpen && agent && window.innerWidth > 1100 ? agent.getBoundingClientRect().width + 28 : 0;
  };
  resizeObserver = new ResizeObserver(measure);
  if (agent) resizeObserver.observe(agent);
  if (panel.value?.parentElement) resizeObserver.observe(panel.value.parentElement);
  measure();
}

watch(() => props.agentOpen, measureAgent);
onMounted(async () => {
  window.addEventListener('keydown', shortcuts);
  void measureAgent();
  try {
    const saved = await readFileView(props.projectId, lifetime.signal);
    if (lifetime.signal.aborted) return;
    canPersist = true;
    if (saved) {
      expanded.value = new Set(saved.expanded);
      width.value = saved.width;
      showSystem.value = saved.showSystem;
      active.value = saved.active;
      tabs.value = saved.tabs.map(tab => ({
        preview: !!tab.preview,
        entry: {
          path: tab.path,
          label: tab.label,
          name: tab.nodeId || tab.path.split('/').at(-1) || tab.label,
          type: tab.type,
          kind: tab.kind,
          locations: tab.canvasId ? [{canvasId: tab.canvasId, canvasName: tab.label, nodeId: tab.nodeId}] : undefined
        }
      }));
      if (active.value !== 'overview' && !tabs.value.some(tab => entryKey(tab.entry) === active.value)) active.value = 'overview';
    } else expanded.value = new Set(['canvases', 'assets', `assets/${props.canvasId}`, `assets/${props.canvasId}/attachments`]);
  } catch (e) {
    if (!lifetime.signal.aborted) saveError.value = '无法恢复文件工作区：' + (e as Error).message;
  }
  if (lifetime.signal.aborted) return;
  for (const draft of draftStore.drafts.values()) if (draft.dirty) {
    const name = draft.path.split('/').at(-1)!;
    selectEntry({path: draft.path, name, label: name, type: 'file', kind: projectFileKind(name)}, true);
  }
  ready = true;
  await refresh();
  pollTimer = setInterval(() => {
    if (!document.hidden && panel.value?.getClientRects().length) void refresh();
  }, 5000);
});
onBeforeUnmount(() => {
  if (saveTimer) clearTimeout(saveTimer);
  persist();
  lifetime.abort();
  searchController?.abort();
  if (searchTimer) clearTimeout(searchTimer);
  if (pollTimer) clearInterval(pollTimer);
  resizeObserver?.disconnect();
  finishResize();
  window.removeEventListener('keydown', shortcuts);
});
</script>
<style scoped>
.projectFiles {
  position: absolute;
  inset: 64px 0 0;
  display: flex;
  min-width: 0;
  background: var(--h3-surface-input);
  color: var(--h3-text);
  border-top: 1px solid var(--h3-border);
}

.fileRail {
  width: var(--tree-width);
  max-width: 45%;
  min-width: 160px;
  display: flex;
  flex-direction: column;
  flex-shrink: 0;
  background: var(--h3-bg-sidebar);
  color: var(--h3-text);
  overflow: hidden;
}

.fileRail > header {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 41px;
  padding: 0 9px 0 11px;
  box-sizing: border-box;
}

.fileRail > header > svg {
  flex-shrink: 0;
  color: var(--h3-text-secondary);
}

.fileRail strong {
  flex: 1;
  min-width: 0;
  font-size: 13px;
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.fileRail button {
  border: 0;
  background: none;
  color: var(--h3-text-secondary);
  cursor: pointer;
  font: inherit;
}

.headerActions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.headerActions button, .treeOptions button {
  display: grid;
  place-items: center;
  width: 26px;
  height: 26px;
  padding: 0;
  border-radius: 4px;
  flex-shrink: 0;
}

.fileRail button:hover {
  background: var(--h3-surface-hover);
  color: var(--h3-text);
}

.fileRail button:disabled {
  opacity: .35;
  cursor: default;
}

.fileRail button:disabled:hover {
  background: none;
}

.treeOptions button[aria-pressed="true"] {
  background: var(--h3-accent-soft);
  color: var(--h3-accent);
}

.fileSearch {
  display: flex;
  align-items: center;
  gap: 6px;
  height: 24px;
  box-sizing: border-box;
  margin: 0 8px;
  padding: 0 7px;
  background: var(--h3-surface-input);
  border: 1px solid var(--h3-border-strong);
  border-radius: 7px;
  color: var(--h3-text-muted);
}

.fileSearch:focus-within {
  border-color: var(--h3-accent);
}

.fileSearch > svg {
  flex-shrink: 0;
}

.fileSearch input {
  flex: 1;
  width: 100%;
  min-width: 0;
  padding: 0;
  border: 0;
  outline: 0;
  background: none;
  color: var(--h3-text);
  font: inherit;
  font-size: 12px;
  line-height: 20px;
}

.fileSearch input::placeholder {
  color: var(--h3-text-muted);
}

.fileSearch button {
  display: grid;
  place-items: center;
  padding: 0;
  border-radius: 3px;
}

.treeOptions {
  display: flex;
  align-items: center;
  gap: 2px;
  min-height: 34px;
  padding: 2px 7px;
  box-sizing: border-box;
}

.searchStatus {
  margin-left: auto;
  padding-right: 2px;
  font-size: 10px;
  color: var(--h3-text-muted);
}

.treeScroll {
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: 2px 4px 18px;
  scrollbar-width: thin;
}

.treeRow {
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 28px;
  padding: 3px 5px;
  box-sizing: border-box;
  border-radius: 3px;
  font-size: 13px;
  cursor: pointer;
}

.treeRow:hover {
  background: var(--h3-surface-hover);
}

.treeRow.selected {
  background: var(--h3-accent-soft);
  color: var(--h3-text);
}

.twisty {
  width: 14px;
  flex-shrink: 0;
  display: grid;
  place-items: center;
  padding: 0;
  color: var(--h3-text-muted);
}

.entryIcon {
  flex-shrink: 0;
  color: var(--h3-text-secondary);
}

.treeRow.markdownFile .entryIcon {
  color: var(--h3-info);
}

.treeRow.canvasFile .entryIcon {
  color: var(--h3-text-secondary);
}

.entryName {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.entryName small {
  display: block;
  font-size: 10px;
  color: var(--h3-text-muted);
  overflow: hidden;
  text-overflow: ellipsis;
}

.entryTag {
  font-size: 9px;
  color: var(--h3-text-muted);
  flex-shrink: 0;
  opacity: 0;
}

.entryMenu {
  font-size: 18px !important;
  line-height: 16px !important;
  padding: 0 3px;
  border-radius: 3px;
  flex-shrink: 0;
  opacity: 0;
}

.treeRow:hover .entryMenu, .treeRow:focus-within .entryMenu,
.treeRow:hover .entryTag, .treeRow:focus-within .entryTag {
  opacity: 1;
}

.treeHint, .treeError {
  margin: 10px;
  font-size: 11px;
  line-height: 1.7;
  color: var(--h3-text-secondary);
  overflow-wrap: anywhere;
}

.treeError {
  color: var(--h3-danger);
}

.treeError button {
  display: block;
  color: var(--h3-accent);
}

.railFooter {
  padding: 8px 12px;
  color: var(--h3-text-muted);
  font-size: 10px;
  border-top: 1px solid var(--h3-border);
}

.railResize {
  width: 3px;
  flex-shrink: 0;
  background: var(--h3-border-strong);
  cursor: col-resize;
  touch-action: none;
}

.railResize:hover, .railResize:focus-visible {
  background: var(--h3-accent);
}

.fileMain {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  background: var(--h3-surface-input);
}

.fileTabs {
  display: flex;
  align-items: stretch;
  min-height: 41px;
  overflow: auto;
  border-bottom: 1px solid var(--h3-border);
  background: var(--h3-surface);
  scrollbar-width: thin;
}

.fileTabs > button, .fileTab > button {
  display: flex;
  align-items: center;
  gap: 6px;
  border: 0;
  background: none;
  color: var(--h3-text-secondary);
  padding: 11px 13px;
  font: inherit;
  font-size: 11px;
  white-space: nowrap;
  cursor: pointer;
}

.fileTabs > button.current, .fileTab.current {
  background: var(--h3-surface-input);
  box-shadow: inset 0 2px var(--h3-accent);
  color: var(--h3-text);
}

.fileTab {
  display: flex;
  border-right: 1px solid var(--h3-surface-hover);
}

.fileTab.current > button {
  color: var(--h3-text);
}

.fileTab.preview > button:first-child {
  font-style: italic;
}

.fileTab > button:first-child {
  max-width: 240px;
}

.fileTab > button > span {
  overflow: hidden;
  text-overflow: ellipsis;
}

.fileTab .closeTab {
  padding: 8px;
}

.dirtyDot {
  color: var(--h3-warning);
  font-size: 9px;
}

.fileContent {
  flex: 1;
  min-height: 0;
  position: relative;
  overflow: hidden;
}

.fileContent :deep(.canvasDocument) {
  position: absolute;
  inset: 0;
  padding: 28px 24px 50px;
  background: var(--h3-surface-input);
}

.fileContent :deep(.documentPage) {
  max-width: 860px;
}

.fileContent :deep(.documentPage > header) {
  margin-bottom: 20px;
  padding-bottom: 15px;
}

.fileContent :deep(.documentPage h1) {
  font-size: 23px;
}

.noSelection {
  display: grid;
  height: 100%;
  place-items: center;
  color: var(--h3-text-muted);
  font-size: 13px;
}

.stateError {
  margin: 0;
  padding: 8px 14px;
  background: var(--h3-danger-soft);
  color: var(--h3-danger);
  font-size: 11px;
}

.spinning {
  animation: spin 1s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

button:focus-visible, a:focus-visible, .treeRow:focus-visible {
  outline: 2px solid var(--h3-accent);
  outline-offset: -2px;
}

@media (hover: none) {
  .entryMenu {
    opacity: 1;
  }
}

@media (max-width: 700px) {
  .fileRail {
    max-width: 42%;
    min-width: 180px;
  }

  .headerActions {
    gap: 0;
  }

  .headerActions button {
    width: 22px;
  }

  .fileRail > header {
    gap: 5px;
    padding-left: 8px;
    padding-right: 5px;
  }

  .entryTag {
    display: none;
  }

  .fileTabs > button, .fileTab > button {
    padding: 10px 7px;
  }
}
</style>
