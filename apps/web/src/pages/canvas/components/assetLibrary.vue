<template>
  <aside v-if="visible" class="assetLibrary" aria-label="素材库" @dblclick.stop @contextmenu.prevent>
    <header class="libraryHeader">
      <div class="libraryTitle">
        <IconFolders :size="16" aria-hidden="true"/>
        <strong>素材库</strong>
        <span class="libraryCount">{{ fileCount }} 个素材</span>
      </div>
      <el-button text size="small" :icon="IconX" title="关闭素材库" aria-label="关闭素材库" @click="close"/>
    </header>

    <div class="libraryToolbar">
      <div class="searchField">
        <IconSearch :size="14" aria-hidden="true"/>
        <input
            v-model="query"
            class="searchInput"
            placeholder="搜索素材"
            aria-label="搜索素材"
            spellcheck="false"
            @keydown.esc.stop="query = ''"/>
        <button v-if="query" class="clearSearch" type="button" aria-label="清空搜索" @click="query = ''">
          <IconX :size="12"/>
        </button>
      </div>
      <el-button
          text
          :icon="IconUpload"
          title="本地上传"
          aria-label="本地上传"
          :loading="uploading"
          :disabled="loading"
          @click="fileInput?.click()"/>
      <el-button text :icon="IconFolderPlus" title="新建文件夹" aria-label="新建文件夹" :disabled="loading"
                 @click="startCreateFolder"/>
    </div>

    <div v-if="pickKinds" class="pickBar">
      <span>正在选择{{ pickKinds.map((kind) => assetKindLabels[kind]).join(" / ") }}素材</span>
      <el-button text size="small" @click="cancelPick">取消</el-button>
    </div>

    <div class="libraryPath" :title="root">
      <IconFolder :size="13" aria-hidden="true"/>
      <span>{{ currentFolderLabel }}</span>
      <span class="librarySpacer"/>
      <el-button text size="small" :icon="IconRefresh" title="刷新素材库" aria-label="刷新素材库" :loading="loading"
                 @click="refresh"/>
    </div>

    <div class="libraryBody">
      <div v-if="loading && !entries.length" class="libraryHint">正在读取素材…</div>
      <div v-else-if="!rows.length" class="libraryHint">
        {{ query.trim() ? "没有找到匹配的素材" : "素材库还是空的，点上方上传按钮加入图片或视频" }}
      </div>
      <el-scrollbar v-else class="libraryScroll">
        <div
            v-for="row in rows"
            :key="row.entry.path"
            class="assetRow"
            :class="{
            active: row.entry.type === 'directory' && row.entry.path === currentPath,
            file: row.entry.type === 'file',
            picked: picked.has(row.entry.path),
          }"
            :style="{ paddingLeft: `${6 + row.depth * 14}px` }"
            :draggable="row.entry.type === 'file'"
            :title="row.entry.name"
            @click="onRowClick(row.entry, $event)"
            @dblclick.stop="onRowDoubleClick(row.entry)"
            @contextmenu.prevent.stop="openEntryMenu($event, row.entry)"
            @dragstart.stop="onDragStart($event, row.entry)">
          <span v-if="row.entry.type === 'directory'" class="twisty" aria-hidden="true"
                @click.stop="toggleFolder(row.entry.path)">
            <IconChevronRight v-if="!isExpanded(row.entry.path)" :size="14"/>
            <IconChevronDown v-else :size="14"/>
          </span>
          <span v-else class="twistySpacer" aria-hidden="true"/>
          <span class="assetIcon">
            <IconFolder v-if="row.entry.type === 'directory'" :size="16"/>
            <img v-else-if="assetKind(row.entry.name) === 'image'" :src="assetReadUrl(row.entry.path)" alt=""
                 loading="lazy"/>
            <IconMovie v-else-if="assetKind(row.entry.name) === 'video'" :size="16"/>
            <IconMusic v-else-if="assetKind(row.entry.name) === 'audio'" :size="16"/>
            <IconFile v-else :size="16"/>
          </span>
          <span v-if="row.entry.type === 'file'" class="pickedMark" :class="{ on: picked.has(row.entry.path) }"
                aria-hidden="true">
            <IconCheck v-if="picked.has(row.entry.path)" :size="11"/>
          </span>
          <span class="assetName" dir="auto">{{ row.entry.name }}</span>
          <span v-if="row.entry.type === 'file'" class="assetMeta">{{ formatAssetSize(row.entry.size) }}</span>
          <button
              v-if="canPick(row.entry)"
              class="pickButton"
              type="button"
              @click.stop="pick(row.entry)">选择
          </button>
          <el-button
              class="moreButton"
              text
              :icon="IconDots"
              :aria-label="`更多 ${row.entry.name}`"
              title="更多操作"
              @click.stop="openEntryMenu($event, row.entry)"/>
        </div>
      </el-scrollbar>
    </div>

    <div v-if="!pickKinds && pickedEntries.length" class="pickedBar">
      <span>已选 {{ pickedEntries.length }} 个素材</span>
      <div class="pickedActions">
        <el-button text size="small" @click="clearPicked">清空</el-button>
        <el-button size="small" type="primary" @click="insertPicked">插入画布</el-button>
      </div>
    </div>

    <footer class="libraryFooter">
      <span class="libraryRoot" :title="root">{{ root }}</span>
    </footer>

    <input ref="fileInput" class="hiddenInput" type="file" multiple aria-label="选择本地素材" :disabled="uploading"
           @change="onUploadChange"/>
  </aside>

  <assetMenu
      :visible="menu.visible"
      :x="menu.x"
      :y="menu.y"
      :entry="menu.entry"
      :can-insert="!pickKinds"
      :can-select="!!pickKinds && !!menu.entry && canPick(menu.entry)"
      @command="onMenuCommand"
      @close="menu.visible = false"/>

  <el-image-viewer
      v-if="preview && preview.kind === 'image'"
      teleported
      :z-index="2600"
      :url-list="[assetReadUrl(preview.path)]"
      :initial-index="0"
      hide-on-click-modal
      @close="preview = undefined"/>

  <el-dialog
      v-if="preview && preview.kind === 'video'"
      :model-value="true"
      :title="preview.name"
      width="min(880px, calc(100vw - 32px))"
      :z-index="2600"
      append-to-body
      destroy-on-close
      @closed="preview = undefined">
    <video class="previewVideo" :src="assetReadUrl(preview.path)" controls autoplay playsinline preload="auto"/>
  </el-dialog>

  <el-dialog
      v-if="preview && preview.kind === 'audio'"
      :model-value="true"
      :title="preview.name"
      width="min(520px, calc(100vw - 32px))"
      :z-index="2600"
      append-to-body
      destroy-on-close
      @closed="preview = undefined">
    <audio class="previewAudio" :src="assetReadUrl(preview.path)" controls autoplay preload="auto"/>
  </el-dialog>

  <el-dialog
      v-model="saveVisible"
      title="保存到素材库"
      width="min(520px, calc(100vw - 32px))"
      :z-index="2600"
      append-to-body
      destroy-on-close
      :close-on-click-modal="false">
    <el-form label-position="top" class="saveForm" @submit.prevent="confirmSave">
      <el-form-item v-if="saveItems.length === 1" label="素材名称">
        <el-input v-model="saveName" aria-label="素材名称" placeholder="输入完整文件名" :disabled="saving"
                  @keydown.enter.prevent="confirmSave"/>
      </el-form-item>
      <el-form-item v-else label="要保存的素材">
        <span class="saveBatchHint">共 {{ saveItems.length }} 个素材，重名时自动追加序号</span>
      </el-form-item>
      <div class="saveLocation">
        <div class="locationHeader">
          <span>保存位置</span>
          <span class="locationPath" :title="saveLocationLabel">{{ saveLocationLabel }}</span>
        </div>
        <el-scrollbar max-height="200px" class="folderScroll">
          <button
              v-for="folder in folderRows"
              :key="folder.path"
              class="folderItem"
              :class="{ active: saveDirectory === folder.path }"
              type="button"
              :style="{ paddingLeft: `${8 + folder.depth * 14}px` }"
              :disabled="saving"
              @click="saveDirectory = folder.path">
            <IconFolder :size="14" aria-hidden="true"/>
            <span>{{ folder.name }}</span>
          </button>
        </el-scrollbar>
      </div>
    </el-form>
    <template #footer>
      <el-button :disabled="saving" @click="saveVisible = false">取消</el-button>
      <el-button
          type="primary"
          :loading="saving"
          :disabled="saveItems.length === 1 && !saveName.trim()"
          @click="confirmSave">保存
      </el-button>
    </template>
  </el-dialog>

  <el-dialog v-model="moveVisible" title="移动到" width="min(420px, calc(100vw - 32px))" :z-index="2600" append-to-body
             destroy-on-close>
    <el-select v-model="moveTarget" filterable class="moveSelect" aria-label="目标文件夹" :disabled="moving">
      <el-option
          v-for="folder in folderRows"
          :key="folder.path"
          :label="folder.label"
          :value="folder.path"
          :disabled="moveDisabled(folder.path)"/>
    </el-select>
    <template #footer>
      <el-button :disabled="moving" @click="moveVisible = false">取消</el-button>
      <el-button type="primary" :loading="moving" @click="confirmMove">移动</el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import {computed, ref, watch} from "vue";
import {ElMessage, ElMessageBox} from "element-plus";
import {
  IconCheck,
  IconChevronDown,
  IconChevronRight,
  IconDots,
  IconFile,
  IconFolder,
  IconFolderPlus,
  IconFolders,
  IconMovie,
  IconMusic,
  IconRefresh,
  IconSearch,
  IconUpload,
  IconX,
} from "@tabler/icons-vue";
import assetMenu from "./assetMenu.vue";
import {
  assetDragType,
  assetKind,
  assetKindLabels,
  assetReadUrl,
  createAssetFolder,
  downloadAsset,
  formatAssetSize,
  listAssets,
  removeAsset,
  renameAsset,
  saveAsset,
  uniqueAssetName,
  uploadAssetFile,
  type AssetEntry,
  type AssetKind,
} from "../../../api/assets";

export type AssetSaveItem = { name: string; url: string };

const props = defineProps<{ visible: boolean }>();
const emit = defineEmits<{
  close: [];
  insert: [entry: AssetEntry];
  "insert-many": [entries: AssetEntry[]];
  pick: [entry: AssetEntry];
  "pick-cancel": [];
}>();
const visible = computed(() => props.visible);

const root = ref("");
const entries = ref<AssetEntry[]>([]);
const loading = ref(false);
const uploading = ref(false);
const query = ref("");
const currentPath = ref(".");
const expanded = ref<string[]>([]);
const fileInput = ref<HTMLInputElement>();
const preview = ref<{ name: string; path: string; kind: AssetKind }>();
const pickKinds = ref<AssetKind[]>();
const picked = ref<Set<string>>(new Set());

const menu = ref<{ visible: boolean; x: number; y: number; entry?: AssetEntry }>({visible: false, x: 0, y: 0});
const saveVisible = ref(false);
const saveItems = ref<AssetSaveItem[]>([]);
const saveName = ref("");
const saveDirectory = ref(".");
const saving = ref(false);
const moveVisible = ref(false);
const moveTarget = ref(".");
const moving = ref(false);
let moveEntry: AssetEntry | undefined;

const fileCount = computed(() => countFiles(entries.value));
const currentFolderLabel = computed(() => (currentPath.value === "." ? "素材库" : `素材库 / ${currentPath.value.split("/").join(" / ")}`));
const saveLocationLabel = computed(() => (saveDirectory.value === "." ? "素材库" : `素材库 / ${saveDirectory.value.split("/").join(" / ")}`));

type Row = { entry: AssetEntry; depth: number };

function countFiles(items: AssetEntry[]): number {
  return items.reduce((total, item) => total + (item.type === "file" ? 1 : countFiles(item.children ?? [])), 0);
}

function messageOf(error: unknown) {
  return error instanceof Error ? error.message : "操作失败";
}

/** 搜索时只保留命中文件及其上级文件夹，目录结构保持不变。 */
function filterEntries(items: AssetEntry[], keyword: string): AssetEntry[] {
  if (!keyword) return items;
  const result: AssetEntry[] = [];
  for (const item of items) {
    if (item.type === "directory") {
      const children = filterEntries(item.children ?? [], keyword);
      if (children.length || item.name.toLocaleLowerCase().includes(keyword)) {
        result.push({...item, children});
      }
    } else if (item.name.toLocaleLowerCase().includes(keyword)) {
      result.push(item);
    }
  }
  return result;
}

const rows = computed<Row[]>(() => {
  const keyword = query.value.trim().toLocaleLowerCase();
  const list = filterEntries(entries.value, keyword);
  const result: Row[] = [];
  const walk = (items: AssetEntry[], depth: number) => {
    for (const item of items) {
      result.push({entry: item, depth});
      if (item.type === "directory" && (keyword || expanded.value.includes(item.path))) {
        walk(item.children ?? [], depth + 1);
      }
    }
  };
  walk(list, 0);
  return result;
});

/** 平铺的文件夹列表，供保存/移动对话框选择目标位置。 */
const folderRows = computed(() => {
  const result: { path: string; name: string; label: string; depth: number }[] = [
    {path: ".", name: "素材库", label: "素材库", depth: 0},
  ];
  const walk = (items: AssetEntry[], depth: number, prefix: string) => {
    for (const item of items) {
      if (item.type !== "directory") continue;
      result.push({path: item.path, name: item.name, label: `${prefix} / ${item.name}`, depth});
      walk(item.children ?? [], depth + 1, `${prefix} / ${item.name}`);
    }
  };
  walk(entries.value, 1, "素材库");
  return result;
});

function isExpanded(path: string) {
  return expanded.value.includes(path);
}

function toggleFolder(path: string) {
  expanded.value = isExpanded(path) ? expanded.value.filter((item) => item !== path) : [...expanded.value, path];
}

function expandFolder(path: string) {
  const parts = path === "." ? [] : path.split("/");
  const keys = parts.map((_name, index) => parts.slice(0, index + 1).join("/"));
  expanded.value = [...new Set([...expanded.value, ...keys])];
}

function childrenOf(path: string) {
  if (path === ".") return entries.value;
  const walk = (items: AssetEntry[]): AssetEntry[] => {
    for (const item of items) {
      if (item.type !== "directory") continue;
      if (item.path === path) return item.children ?? [];
      const found = walk(item.children ?? []);
      if (found.length) return found;
    }
    return [];
  };
  return walk(entries.value);
}

function existingNames(directory: string) {
  return new Set(childrenOf(directory).map((item) => item.name.toLocaleLowerCase()));
}

function allFilesOf(items: AssetEntry[], result: AssetEntry[] = []) {
  for (const item of items) {
    if (item.type === "directory") allFilesOf(item.children ?? [], result);
    else result.push(item);
  }
  return result;
}

/** 已勾选素材（按素材库路径去重，文件被删除后自动失效）。 */
const pickedEntries = computed(() => {
  const index = new Map(allFilesOf(entries.value).map((entry) => [entry.path, entry]));
  return [...picked.value].map((path) => index.get(path)).filter((entry): entry is AssetEntry => !!entry);
});

function clearPicked() {
  picked.value = new Set();
}

function togglePicked(entry: AssetEntry, additive: boolean) {
  const next = new Set(additive ? picked.value : []);
  if (picked.value.has(entry.path)) next.delete(entry.path);
  else next.add(entry.path);
  picked.value = next;
}

function insertPicked() {
  const entries = pickedEntries.value;
  if (!entries.length) return;
  clearPicked();
  emit("insert-many", entries);
}

async function refresh() {
  loading.value = true;
  try {
    const data = await listAssets();
    root.value = data.root;
    entries.value = data.entries;
    const existing = new Set(allFilesOf(data.entries).map((entry) => entry.path));
    picked.value = new Set([...picked.value].filter((path) => existing.has(path)));
  } catch (error) {
    ElMessage.error(messageOf(error));
  } finally {
    loading.value = false;
  }
}

function close() {
  const picking = !!pickKinds.value;
  menu.value.visible = false;
  preview.value = undefined;
  pickKinds.value = undefined;
  clearPicked();
  emit("close");
  // 关闭面板时如果还在选择素材，调用方需要收到取消，否则对话框会一直等下去。
  if (picking) emit("pick-cancel");
}

/** 只有处于选择模式、且文件类型符合要求的素材才显示「选择」。 */
function canPick(entry: AssetEntry) {
  if (!pickKinds.value || entry.type !== "file") return false;
  return pickKinds.value.includes(assetKind(entry.name));
}

function pick(entry: AssetEntry) {
  if (!canPick(entry)) return;
  pickKinds.value = undefined;
  emit("pick", entry);
}

function cancelPick() {
  pickKinds.value = undefined;
  emit("pick-cancel");
}

function startPick(kinds: AssetKind[]) {
  pickKinds.value = kinds;
  clearPicked();
  menu.value.visible = false;
}

function onRowClick(entry: AssetEntry, event?: MouseEvent) {
  if (entry.type === "directory") {
    currentPath.value = entry.path;
    toggleFolder(entry.path);
    return;
  }
  currentPath.value = entry.path.split("/").slice(0, -1).join("/") || ".";
  if (canPick(entry)) return pick(entry);
  // 浏览模式下单击选中；按住 Ctrl / ⌘ / Shift 追加，便于一次插入多个素材。
  togglePicked(entry, !!event && (event.ctrlKey || event.metaKey || event.shiftKey));
}

function onRowDoubleClick(entry: AssetEntry) {
  if (entry.type === "directory") {
    expandFolder(entry.path);
    return;
  }
  const kind = assetKind(entry.name);
  if (kind === "image" || kind === "video" || kind === "audio") {
    preview.value = {name: entry.name, path: entry.path, kind};
  }
}

function onDragStart(event: DragEvent, entry: AssetEntry) {
  if (entry.type !== "file" || !event.dataTransfer) return;
  event.dataTransfer.effectAllowed = "copy";
  event.dataTransfer.setData(assetDragType, entry.path);
  event.dataTransfer.setData("text/plain", entry.path);
}

function openEntryMenu(event: MouseEvent, entry: AssetEntry) {
  menu.value = {visible: true, x: event.clientX, y: event.clientY, entry};
}

function parentOf(path: string) {
  return path.split("/").slice(0, -1).join("/") || ".";
}

async function onMenuCommand(command: string) {
  const entry = menu.value.entry;
  menu.value.visible = false;
  if (!entry) return;
  if (command === "insert") return emit("insert", entry);
  if (command === "pick") return pick(entry);
  if (command === "download") {
    try {
      await downloadAsset(entry.path, entry.name);
    } catch (error) {
      ElMessage.error(messageOf(error));
    }
    return;
  }
  if (command === "rename") return renameEntry(entry);
  if (command === "move") return startMove(entry);
  if (command === "delete") return deleteEntry(entry);
}

async function startCreateFolder() {
  try {
    const {value} = await ElMessageBox.prompt(
        currentPath.value === "." ? "文件夹会创建在素材库根目录" : `文件夹会创建在「${currentPath.value}」里`,
        "新建文件夹",
        {
          inputValue: "新建文件夹",
          inputValidator: (input: string) => (!!input?.trim() && !/[\\/]/.test(input) ? true : "名称不能为空且不能包含斜杠"),
          confirmButtonText: "创建",
          cancelButtonText: "取消",
        },
    );
    const path = currentPath.value === "." ? value.trim() : `${currentPath.value}/${value.trim()}`;
    await createAssetFolder(path);
    expandFolder(currentPath.value);
    currentPath.value = path;
    await refresh();
  } catch (error) {
    if (error !== "cancel" && error !== "close") ElMessage.error(messageOf(error));
  }
}

async function renameEntry(entry: AssetEntry) {
  try {
    const {value} = await ElMessageBox.prompt("名称", "重命名", {
      inputValue: entry.name,
      inputValidator: (input: string) => (!!input?.trim() && !/[\\/]/.test(input) ? true : "名称不能为空且不能包含斜杠"),
      confirmButtonText: "保存",
      cancelButtonText: "取消",
    });
    const name = value.trim();
    if (name === entry.name) return;
    const parent = parentOf(entry.path);
    const target = parent === "." ? name : `${parent}/${name}`;
    await renameAsset(entry.path, target);
    if (currentPath.value === entry.path || currentPath.value.startsWith(`${entry.path}/`)) {
      currentPath.value = target + currentPath.value.slice(entry.path.length);
    }
    expanded.value = expanded.value.map((path) =>
        path === entry.path || path.startsWith(`${entry.path}/`) ? target + path.slice(entry.path.length) : path,
    );
    await refresh();
  } catch (error) {
    if (error !== "cancel" && error !== "close") ElMessage.error(messageOf(error));
  }
}

function startMove(entry: AssetEntry) {
  moveEntry = entry;
  moveTarget.value = parentOf(entry.path);
  moveVisible.value = true;
}

/** 不能移到自己所在目录，也不能把文件夹移到自身或子目录里。 */
function moveDisabled(path: string) {
  const entry = moveEntry;
  if (!entry) return true;
  if (path === parentOf(entry.path)) return true;
  return entry.type === "directory" && (path === entry.path || path.startsWith(`${entry.path}/`));
}

async function confirmMove() {
  const entry = moveEntry;
  if (!entry || moving.value) return;
  if (moveDisabled(moveTarget.value)) {
    ElMessage.warning("请选择其他文件夹");
    return;
  }
  moving.value = true;
  try {
    const target = moveTarget.value === "." ? entry.name : `${moveTarget.value}/${entry.name}`;
    await renameAsset(entry.path, target);
    moveVisible.value = false;
    expandFolder(moveTarget.value);
    currentPath.value = moveTarget.value;
    await refresh();
  } catch (error) {
    ElMessage.error(messageOf(error));
  } finally {
    moving.value = false;
  }
}

async function deleteEntry(entry: AssetEntry) {
  try {
    await ElMessageBox.confirm(
        entry.type === "directory"
            ? `确定删除文件夹「${entry.name}」及其全部内容？此操作无法撤销。`
            : `确定删除素材「${entry.name}」？`,
        "删除素材",
        {type: "warning", confirmButtonText: "删除", cancelButtonText: "取消"},
    );
    await removeAsset(entry.path);
    if (currentPath.value === entry.path || currentPath.value.startsWith(`${entry.path}/`)) currentPath.value = parentOf(entry.path);
    await refresh();
    ElMessage.success("已删除");
  } catch (error) {
    if (error !== "cancel" && error !== "close") ElMessage.error(messageOf(error));
  }
}

async function onUploadChange(event: Event) {
  const input = event.target as HTMLInputElement;
  const files = [...(input.files ?? [])];
  input.value = "";
  if (!files.length || uploading.value) return;
  const directory = currentPath.value;
  const existing = existingNames(directory);
  uploading.value = true;
  let uploaded = 0;
  try {
    for (const file of files) {
      try {
        await uploadAssetFile(file, directory, existing);
        uploaded += 1;
      } catch (error) {
        ElMessage.error(`${file.name}：${messageOf(error)}`);
      }
    }
    if (uploaded) {
      expandFolder(directory);
      ElMessage.success(`已上传 ${uploaded} 个素材`);
      await refresh();
    }
  } finally {
    uploading.value = false;
  }
}

/** 打开保存对话框：items 来自画布节点，url 可以是 /uploads 文件，也可以是素材库文件。 */
function openSave(items: AssetSaveItem[]) {
  if (!items.length) return;
  saveItems.value = items;
  saveName.value = items.length === 1 ? items[0]!.name : "";
  saveDirectory.value = currentPath.value;
  saveVisible.value = true;
  pickKinds.value = undefined;
  void refresh();
}

async function confirmSave() {
  if (saving.value) return;
  const directory = saveDirectory.value;
  const existing = existingNames(directory);
  const names: string[] = [];
  if (saveItems.value.length === 1) {
    const name = saveName.value.trim();
    if (!name || /[\\/]/.test(name)) {
      ElMessage.warning("素材名称不能为空且不能包含斜杠");
      return;
    }
    names.push(name);
  } else {
    for (const item of saveItems.value) {
      const name = uniqueAssetName(item.name.replace(/[\\/]/g, "_"), existing);
      existing.add(name.toLocaleLowerCase());
      names.push(name);
    }
  }
  saving.value = true;
  let saved = 0;
  try {
    for (const [index, item] of saveItems.value.entries()) {
      const name = names[index]!;
      try {
        const response = await fetch(item.url);
        if (!response.ok) throw new Error(`读取节点文件失败（HTTP ${response.status}）`);
        const blob = await response.blob();
        const path = directory === "." ? name : `${directory}/${name}`;
        await saveAsset(path, blob);
        saved += 1;
      } catch (error) {
        ElMessage.error(`${name}：${messageOf(error)}`);
      }
    }
    if (!saved) return;
    saveVisible.value = false;
    expandFolder(directory);
    ElMessage.success(saveItems.value.length > 1 ? `已保存 ${saved} 个素材到素材库` : "已保存到素材库");
    await refresh();
  } finally {
    saving.value = false;
  }
}

watch(
    () => props.visible,
    (opened) => {
      if (opened) {
        void refresh();
        return;
      }
      query.value = "";
      preview.value = undefined;
      menu.value.visible = false;
      pickKinds.value = undefined;
    },
    {immediate: true},
);

defineExpose({refresh, openSave, startPick, cancelPick});
</script>

<style scoped>
.assetLibrary {
  position: absolute;
  bottom: 58px;
  left: 14px;
  /* 低于 Element Plus 的浮层（2000+），对话框和提示框才能盖住面板。 */
  z-index: 1900;
  display: flex;
  width: min(330px, calc(100% - 28px));
  max-height: calc(100% - 128px);
  flex-direction: column;
  border: 1px solid var(--el-border-color);
  border-radius: var(--el-border-radius-base);
  background: var(--el-bg-color-overlay);
  box-shadow: var(--el-box-shadow-light);
  font-size: 12px;
}

.libraryHeader {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: space-between;
  padding: 8px 8px 8px 10px;
  border-bottom: 1px solid var(--el-border-color-lighter);
}

.libraryTitle {
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--el-text-color-primary);
  font-size: 13px;
}

.libraryCount {
  color: var(--el-text-color-secondary);
  font-size: 11px;
}

.libraryToolbar {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 4px;
  padding: 8px 8px 6px;
}

.libraryToolbar :deep(.el-button) {
  width: 28px;
  height: 28px;
  margin: 0;
  padding: 0;
}

.searchField {
  display: flex;
  min-width: 0;
  flex: 1;
  align-items: center;
  gap: 6px;
  height: 28px;
  padding: 0 8px;
  border: 1px solid var(--el-border-color);
  border-radius: var(--el-border-radius-small);
  background: var(--el-fill-color-blank);
  color: var(--el-text-color-secondary);
}

.searchField:focus-within {
  border-color: var(--el-color-primary);
}

.searchInput {
  width: 100%;
  min-width: 0;
  border: 0;
  outline: none;
  background: transparent;
  color: var(--el-text-color-primary);
  font-size: 12px;
}

.clearSearch {
  display: flex;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--el-text-color-secondary);
  cursor: pointer;
}

.pickBar {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: space-between;
  margin: 0 8px 6px;
  padding: 4px 8px;
  border-radius: var(--el-border-radius-small);
  background: var(--el-color-primary-light-9);
  color: var(--el-text-color-primary);
  font-size: 11px;
}

.libraryPath {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 6px;
  padding: 0 8px 6px;
  color: var(--el-text-color-secondary);
  font-size: 11px;
}

.libraryPath > span:first-of-type {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.librarySpacer {
  flex: 1;
}

.libraryPath :deep(.el-button) {
  width: 22px;
  height: 22px;
  margin: 0;
  padding: 0;
}

.libraryBody {
  min-height: 90px;
  flex: 1;
  overflow: hidden;
  border-top: 1px solid var(--el-border-color-lighter);
  border-bottom: 1px solid var(--el-border-color-lighter);
}

.libraryScroll {
  height: 100%;
  max-height: min(420px, calc(100dvh - 320px));
}

.libraryHint {
  padding: 26px 16px;
  color: var(--el-text-color-secondary);
  font-size: 11px;
  line-height: 1.7;
  text-align: center;
}

.assetRow {
  display: flex;
  align-items: center;
  gap: 6px;
  height: 34px;
  padding-right: 6px;
  border-radius: var(--el-border-radius-small);
  color: var(--el-text-color-primary);
  cursor: default;
  user-select: none;
}

.assetRow:hover {
  background: var(--el-fill-color-light);
}

.assetRow.active {
  background: var(--el-color-primary-light-9);
}

.assetRow.picked {
  background: var(--el-color-primary-light-9);
}

.pickedMark {
  display: flex;
  width: 14px;
  height: 14px;
  flex: 0 0 14px;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--el-border-color-darker);
  border-radius: 4px;
  color: var(--el-color-primary);
}

.pickedMark.on {
  border-color: var(--el-color-primary);
}

.pickedBar {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 8px 6px 10px;
  border-top: 1px solid var(--el-border-color-lighter);
  background: var(--el-color-primary-light-9);
  color: var(--el-text-color-primary);
  font-size: 11px;
}

.pickedActions {
  display: flex;
  align-items: center;
  gap: 4px;
}

.pickedActions :deep(.el-button) {
  margin: 0;
}

.assetRow.file[draggable="true"] {
  cursor: grab;
}

.twisty,
.twistySpacer {
  display: flex;
  flex: 0 0 14px;
  align-items: center;
  justify-content: center;
  color: var(--el-text-color-secondary);
  cursor: pointer;
}

.assetIcon {
  display: flex;
  flex: 0 0 30px;
  align-items: center;
  justify-content: center;
  height: 26px;
  overflow: hidden;
  border-radius: var(--el-border-radius-small);
  background: var(--el-fill-color-darker);
  color: var(--el-text-color-secondary);
}

.assetIcon img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.assetName {
  min-width: 0;
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.assetMeta {
  flex: 0 0 auto;
  color: var(--el-text-color-secondary);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
}

.pickButton {
  flex: 0 0 auto;
  padding: 2px 6px;
  border: 1px solid var(--el-color-primary);
  border-radius: var(--el-border-radius-small);
  background: transparent;
  color: var(--el-color-primary);
  font-size: 11px;
  cursor: pointer;
}

.pickButton:hover {
  background: var(--el-color-primary-light-9);
}

.moreButton {
  width: 22px;
  height: 22px;
  flex: 0 0 auto;
  margin: 0;
  padding: 0;
  color: var(--el-text-color-secondary);
}

.libraryFooter {
  flex: 0 0 auto;
  padding: 5px 10px 7px;
}

.libraryRoot {
  display: block;
  overflow: hidden;
  color: var(--el-text-color-placeholder);
  font-size: 10px;
  text-overflow: ellipsis;
  white-space: nowrap;
  direction: ltr;
}

.hiddenInput {
  display: none;
}

.previewVideo {
  display: block;
  width: 100%;
  max-height: 70dvh;
  background: #000;
}

.previewAudio {
  display: block;
  width: 100%;
}

.saveForm .saveLocation {
  margin-top: 4px;
}

.saveBatchHint {
  color: var(--el-text-color-secondary);
  font-size: 12px;
}

.locationHeader {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 6px;
  font-size: 12px;
  color: var(--el-text-color-regular);
}

.locationPath {
  overflow: hidden;
  color: var(--el-text-color-secondary);
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.folderScroll {
  border: 1px solid var(--el-border-color-lighter);
  border-radius: var(--el-border-radius-small);
}

.folderItem {
  display: flex;
  width: 100%;
  align-items: center;
  gap: 6px;
  padding: 7px 8px;
  border: 0;
  background: transparent;
  color: var(--el-text-color-primary);
  font-size: 12px;
  text-align: left;
  cursor: pointer;
}

.folderItem:hover:not(:disabled) {
  background: var(--el-fill-color-light);
}

.folderItem.active {
  background: var(--el-color-primary-light-9);
  color: var(--el-color-primary);
}

.folderItem span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.moveSelect {
  width: 100%;
}
</style>
