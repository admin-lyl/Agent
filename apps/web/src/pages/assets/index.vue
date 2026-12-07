<template>
  <section class="assetsPage">
    <aside class="folderRail" aria-label="素材文件夹">
      <button class="railAll" :class="{ active: scope === '.' }" type="button" @click="selectScope('.')">
        <IconLayoutGrid :size="15" aria-hidden="true" />
        <span>全部素材</span>
        <span class="railCount">{{ fileCount }}</span>
      </button>
      <div class="railHeading">
        <span>文件夹</span>
        <span class="railCount">{{ folderCount }}</span>
      </div>
      <div class="railFolders">
        <div
          v-for="folder in folderRows"
          :key="folder.path"
          class="railFolderRow"
          :class="{ active: scope === folder.path }">
          <button
            class="railFolder"
            type="button"
            :style="{ paddingLeft: `${8 + folder.depth * 12}px` }"
            :title="folder.path"
            @click="selectScope(folder.path)">
            <IconFolder :size="14" aria-hidden="true" />
            <span>{{ folder.name }}</span>
            <span class="railCount">{{ folder.files }}</span>
          </button>
          <el-dropdown trigger="click" placement="bottom-end" @command="(command: string) => onFolderCommand(command, folder.path)">
            <button class="railMore" type="button" :aria-label="`${folder.name} 的更多操作`" title="更多操作" @click.stop>
              <IconDots :size="14" />
            </button>
            <template #dropdown>
              <el-dropdown-menu>
                <el-dropdown-item command="rename">重命名</el-dropdown-item>
                <el-dropdown-item command="delete" divided>删除文件夹</el-dropdown-item>
              </el-dropdown-menu>
            </template>
          </el-dropdown>
        </div>
        <p v-if="!folderRows.length" class="railEmpty">还没有文件夹</p>
      </div>
      <div class="railFooter" :title="root">
        <span class="railRoot">{{ root || "素材库" }}</span>
        <button class="railRefresh" type="button" title="刷新素材库" aria-label="刷新素材库" :disabled="loading" @click="refresh">
          <IconRefresh :size="13" />
        </button>
      </div>
    </aside>

    <div class="assetsMain">
      <header class="assetsHeader">
        <div class="headerText">
          <p class="kicker">LIBRARY</p>
          <h1>{{ scopeName }}</h1>
          <p class="headerMeta">{{ scopeFiles.length }} 个素材<span v-if="scope !== '.'"> · {{ scope }}</span></p>
        </div>
        <div class="headerActions">
          <label class="searchBox">
            <IconSearch :size="15" aria-hidden="true" />
            <input
              v-model="query"
              class="searchInput"
              :placeholder="scope === '.' ? '搜索全部素材' : '搜索当前文件夹'"
              aria-label="搜索素材"
              spellcheck="false"
              @keydown.esc="query = ''" />
            <button v-if="query" class="searchClear" type="button" aria-label="清空搜索" @click="query = ''">
              <IconX :size="13" />
            </button>
          </label>
          <button class="ghostButton" type="button" @click="startCreateFolder">
            <IconFolderPlus :size="15" aria-hidden="true" />
            <span>新建文件夹</span>
          </button>
          <button class="uploadButton" type="button" :disabled="uploading" @click="fileInput?.click()">
            <IconUpload :size="15" aria-hidden="true" />
            <span>{{ uploading ? "上传中…" : "本地上传" }}</span>
          </button>
        </div>
      </header>

      <div class="kindTabs" role="tablist" aria-label="素材类型">
        <button
          v-for="tab in kindTabs"
          :key="tab.key"
          class="kindTab"
          :class="{ active: kindFilter === tab.key }"
          type="button"
          role="tab"
          :aria-selected="kindFilter === tab.key"
          @click="kindFilter = tab.key">
          {{ tab.label }} <span>{{ tab.count }}</span>
        </button>
      </div>

      <div v-if="loading && !entries.length" class="assetsHint">正在读取素材库…</div>

      <div v-else-if="visibleFiles.length" class="assetGrid">
        <article v-for="entry in visibleFiles" :key="entry.path" class="assetCard">
          <button class="cardMedia" type="button" :title="entry.name" @click="openPreview(entry)">
            <img v-if="assetKind(entry.name) === 'image'" :src="assetReadUrl(entry.path)" :alt="entry.name" loading="lazy" />
            <span v-else class="cardGlyph">
              <IconMovie v-if="assetKind(entry.name) === 'video'" :size="26" />
              <IconMusic v-else-if="assetKind(entry.name) === 'audio'" :size="26" />
              <IconPhoto v-else-if="assetKind(entry.name) === 'text'" :size="26" />
              <IconFile v-else :size="26" />
            </span>
            <span class="kindBadge">{{ assetKindLabels[assetKind(entry.name)] }}</span>
          </button>
          <div class="cardMeta">
            <div class="cardTitles">
              <strong :title="entry.name" dir="auto">{{ entry.name }}</strong>
              <span>{{ formatAssetSize(entry.size) || "—" }}<template v-if="folderOf(entry.path)"> · {{ folderOf(entry.path) }}</template></span>
            </div>
            <el-dropdown trigger="click" placement="bottom-end" @command="(command: string) => onFileCommand(command, entry)">
              <button class="cardMore" type="button" :aria-label="`${entry.name} 的更多操作`" title="更多操作">
                <IconDots :size="15" />
              </button>
              <template #dropdown>
                <el-dropdown-menu>
                  <el-dropdown-item command="preview">预览</el-dropdown-item>
                  <el-dropdown-item command="download">下载</el-dropdown-item>
                  <el-dropdown-item command="rename">重命名</el-dropdown-item>
                  <el-dropdown-item command="move">移动到…</el-dropdown-item>
                  <el-dropdown-item command="delete" divided>删除</el-dropdown-item>
                </el-dropdown-menu>
              </template>
            </el-dropdown>
          </div>
        </article>
      </div>

      <div v-else class="emptyState">
        <IconFolderOpen :size="42" aria-hidden="true" />
        <strong>{{ query.trim() ? "没有找到匹配的素材" : kindFilter !== "all" ? "这个类型下还没有素材" : "暂无素材" }}</strong>
        <p v-if="!query.trim() && kindFilter === 'all'">
          {{ scope === "." ? "上传图片、视频或音频，或从画布节点保存到这里。" : "这个文件夹还是空的，可以上传文件或从别处移动过来。" }}
        </p>
        <button v-if="!query.trim() && kindFilter === 'all'" class="uploadButton" type="button" :disabled="uploading" @click="fileInput?.click()">
          <IconUpload :size="15" aria-hidden="true" />
          <span>本地上传</span>
        </button>
      </div>

      <input ref="fileInput" class="hiddenInput" type="file" multiple aria-label="选择本地素材" :disabled="uploading" @change="onUploadChange" />
    </div>

    <el-image-viewer
      v-if="preview && preview.kind === 'image'"
      teleported
      :z-index="2600"
      :url-list="[assetReadUrl(preview.path)]"
      :initial-index="0"
      hide-on-click-modal
      @close="preview = undefined" />

    <el-dialog
      v-if="preview && preview.kind === 'video'"
      :model-value="true"
      :title="preview.name"
      width="min(880px, calc(100vw - 32px))"
      :z-index="2600"
      append-to-body
      destroy-on-close
      @closed="preview = undefined">
      <video class="previewVideo" :src="assetReadUrl(preview.path)" controls autoplay playsinline preload="auto" />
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
      <audio class="previewAudio" :src="assetReadUrl(preview.path)" controls autoplay preload="auto" />
    </el-dialog>

    <el-dialog
      v-if="preview && preview.kind === 'text'"
      :model-value="true"
      :title="preview.name"
      width="min(720px, calc(100vw - 32px))"
      :z-index="2600"
      append-to-body
      destroy-on-close
      @closed="preview = undefined">
      <pre class="previewText">{{ preview.text || "正在读取…" }}</pre>
    </el-dialog>

    <el-dialog v-model="moveVisible" title="移动到" width="min(420px, calc(100vw - 32px))" append-to-body destroy-on-close>
      <el-select v-model="moveTarget" filterable class="moveSelect" aria-label="目标文件夹" :disabled="moving">
        <el-option
          v-for="folder in folderOptions"
          :key="folder.path"
          :label="folder.label"
          :value="folder.path"
          :disabled="moveDisabled(folder.path)" />
      </el-select>
      <template #footer>
        <el-button :disabled="moving" @click="moveVisible = false">取消</el-button>
        <el-button type="primary" :loading="moving" @click="confirmMove">移动</el-button>
      </template>
    </el-dialog>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { ElMessage, ElMessageBox } from "element-plus";
import {
  IconDots,
  IconFile,
  IconFolder,
  IconFolderOpen,
  IconFolderPlus,
  IconLayoutGrid,
  IconMovie,
  IconMusic,
  IconPhoto,
  IconRefresh,
  IconSearch,
  IconUpload,
  IconX,
} from "@tabler/icons-vue";
import {
  assetKind,
  assetKindLabels,
  assetReadUrl,
  createAssetFolder,
  downloadAsset,
  fetchAssetBlob,
  formatAssetSize,
  listAssets,
  removeAsset,
  renameAsset,
  uploadAssetFile,
  type AssetEntry,
  type AssetKind,
} from "../../lib/assetApi";

const emit = defineEmits<{ changed: [count: number] }>();

const root = ref("");
const entries = ref<AssetEntry[]>([]);
const loading = ref(false);
const uploading = ref(false);
const query = ref("");
const scope = ref(".");
const kindFilter = ref<"all" | AssetKind>("all");
const fileInput = ref<HTMLInputElement>();
const preview = ref<{ name: string; path: string; kind: AssetKind; text?: string }>();
const moveVisible = ref(false);
const moveTarget = ref(".");
const moving = ref(false);
let moveEntry: AssetEntry | undefined;

type FolderRow = { path: string; name: string; depth: number; files: number };

function messageOf(error: unknown) {
  return error instanceof Error ? error.message : "操作失败";
}

function walkFiles(items: AssetEntry[], result: AssetEntry[] = []): AssetEntry[] {
  for (const item of items) {
    if (item.type === "directory") walkFiles(item.children ?? [], result);
    else result.push(item);
  }
  return result;
}

function countFolders(items: AssetEntry[]): number {
  return items.reduce((total, item) => total + (item.type === "directory" ? 1 + countFolders(item.children ?? []) : 0), 0);
}

function folderRowsOf(items: AssetEntry[], depth = 1): FolderRow[] {
  const rows: FolderRow[] = [];
  for (const item of items) {
    if (item.type !== "directory") continue;
    rows.push({
      path: item.path,
      name: item.name,
      depth,
      files: walkFiles(item.children ?? []).length,
    });
    rows.push(...folderRowsOf(item.children ?? [], depth + 1));
  }
  return rows;
}

function findFolder(path: string, items = entries.value): AssetEntry | undefined {
  for (const item of items) {
    if (item.type !== "directory") continue;
    if (item.path === path) return item;
    const found = findFolder(path, item.children ?? []);
    if (found) return found;
  }
  return undefined;
}

const allFiles = computed(() => walkFiles(entries.value));
const fileCount = computed(() => allFiles.value.length);
const folderCount = computed(() => countFolders(entries.value));
const folderRows = computed(() => folderRowsOf(entries.value));
const scopeName = computed(() => (scope.value === "." ? "全部素材" : (scope.value.split("/").pop() ?? scope.value)));
const scopeFiles = computed(() => (scope.value === "." ? allFiles.value : walkFiles(findFolder(scope.value)?.children ?? [])));
const folderOptions = computed(() => [
  { path: ".", label: "素材库" },
  ...folderRows.value.map((folder) => ({ path: folder.path, label: `素材库 / ${folder.path.split("/").join(" / ")}` })),
]);

const kindTabs = computed(() => {
  const count = (kind: AssetKind) => scopeFiles.value.filter((entry) => assetKind(entry.name) === kind).length;
  return [
    { key: "all" as const, label: "全部", count: scopeFiles.value.length },
    { key: "image" as const, label: "图片", count: count("image") },
    { key: "video" as const, label: "视频", count: count("video") },
    { key: "audio" as const, label: "音频", count: count("audio") },
    { key: "text" as const, label: "文本", count: count("text") },
    { key: "other" as const, label: "其他", count: count("other") },
  ];
});

const visibleFiles = computed(() => {
  const keyword = query.value.trim().toLocaleLowerCase();
  return scopeFiles.value.filter((entry) => {
    if (kindFilter.value !== "all" && assetKind(entry.name) !== kindFilter.value) return false;
    return !keyword || entry.name.toLocaleLowerCase().includes(keyword) || entry.path.toLocaleLowerCase().includes(keyword);
  });
});

function folderOf(path: string) {
  return path.split("/").slice(0, -1).join("/");
}

async function refresh() {
  loading.value = true;
  try {
    const data = await listAssets();
    root.value = data.root;
    entries.value = data.entries;
    emit("changed", walkFiles(data.entries).length);
    if (scope.value !== "." && !findFolder(scope.value)) scope.value = ".";
  } catch (error) {
    ElMessage.error(messageOf(error));
  } finally {
    loading.value = false;
  }
}

function selectScope(path: string) {
  scope.value = path;
  kindFilter.value = "all";
}

function openPreview(entry: AssetEntry) {
  const kind = assetKind(entry.name);
  if (kind === "other") {
    ElMessage.info("这种文件不支持预览，请下载后查看");
    return;
  }
  preview.value = { name: entry.name, path: entry.path, kind };
  if (kind !== "text") return;
  void fetchAssetBlob(entry.path)
    .then((blob) => (blob.size > 256 * 1024 ? "（文件较大，已省略预览，请下载查看）" : blob.text()))
    .then((text) => {
      if (preview.value?.path === entry.path) preview.value = { ...preview.value, text };
    })
    .catch(() => {
      if (preview.value?.path === entry.path) preview.value = { ...preview.value, text: "无法读取这个文件" };
    });
}

async function onFileCommand(command: string, entry: AssetEntry) {
  if (command === "preview") return openPreview(entry);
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

async function onFolderCommand(command: string, path: string) {
  const folder = findFolder(path);
  if (!folder) return;
  if (command === "rename") return renameEntry(folder);
  if (command === "delete") return deleteEntry(folder);
}

async function startCreateFolder() {
  try {
    const { value } = await ElMessageBox.prompt(
      scope.value === "." ? "文件夹会创建在素材库根目录" : `文件夹会创建在「${scope.value}」里`,
      "新建文件夹",
      {
        inputValue: "新建文件夹",
        inputValidator: (input: string) => (!!input?.trim() && !/[\\/]/.test(input) ? true : "名称不能为空且不能包含斜杠"),
        confirmButtonText: "创建",
        cancelButtonText: "取消",
      },
    );
    const path = scope.value === "." ? value.trim() : `${scope.value}/${value.trim()}`;
    await createAssetFolder(path);
    ElMessage.success("已创建文件夹");
    await refresh();
    selectScope(path);
  } catch (error) {
    if (error !== "cancel" && error !== "close") ElMessage.error(messageOf(error));
  }
}

async function renameEntry(entry: AssetEntry) {
  try {
    const { value } = await ElMessageBox.prompt("名称", "重命名", {
      inputValue: entry.name,
      inputValidator: (input: string) => (!!input?.trim() && !/[\\/]/.test(input) ? true : "名称不能为空且不能包含斜杠"),
      confirmButtonText: "保存",
      cancelButtonText: "取消",
    });
    const name = value.trim();
    if (name === entry.name) return;
    const parent = folderOf(entry.path);
    const target = parent ? `${parent}/${name}` : name;
    await renameAsset(entry.path, target);
    if (scope.value === entry.path || scope.value.startsWith(`${entry.path}/`)) {
      scope.value = target + scope.value.slice(entry.path.length);
    }
    await refresh();
  } catch (error) {
    if (error !== "cancel" && error !== "close") ElMessage.error(messageOf(error));
  }
}

function startMove(entry: AssetEntry) {
  moveEntry = entry;
  moveTarget.value = folderOf(entry.path) || ".";
  moveVisible.value = true;
}

function moveDisabled(path: string) {
  const entry = moveEntry;
  if (!entry) return true;
  if (path === (folderOf(entry.path) || ".")) return true;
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
    ElMessage.success("已移动");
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
      entry.type === "directory" ? `确定删除文件夹「${entry.name}」及其全部内容？此操作无法撤销。` : `确定删除素材「${entry.name}」？`,
      "删除素材",
      { type: "warning", confirmButtonText: "删除", cancelButtonText: "取消" },
    );
    await removeAsset(entry.path);
    if (scope.value === entry.path || scope.value.startsWith(`${entry.path}/`)) scope.value = ".";
    ElMessage.success("已删除");
    await refresh();
  } catch (error) {
    if (error !== "cancel" && error !== "close") ElMessage.error(messageOf(error));
  }
}

async function onUploadChange(event: Event) {
  const input = event.target as HTMLInputElement;
  const files = [...(input.files ?? [])];
  input.value = "";
  if (!files.length || uploading.value) return;
  const directory = scope.value;
  const folder = findFolder(directory);
  const existing = new Set(
    (directory === "." ? entries.value : folder?.children ?? [])
      .filter((entry) => entry.type === "file")
      .map((entry) => entry.name.toLocaleLowerCase()),
  );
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
      ElMessage.success(`已上传 ${uploaded} 个素材`);
      await refresh();
    }
  } finally {
    uploading.value = false;
  }
}

defineExpose({ refresh });

onMounted(refresh);
</script>

<style scoped>
.assetsPage {
  --panel: #1c201d;
  --panel-2: #1d211e;
  --line: #2e332f;
  --line-soft: #2b302c;
  --ink: #e8ebe8;
  --muted: #818a83;
  --accent: #b8ff45;
  display: grid;
  grid-template-columns: 232px minmax(0, 1fr);
  flex: 1;
  min-height: 0;
  overflow: hidden;
  color: var(--ink);
}

.folderRail {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 22px 14px 14px;
  border-right: 1px solid var(--line);
  background: #1a1e1b;
  overflow: hidden;
}

.railAll {
  display: flex;
  align-items: center;
  gap: 10px;
  height: 42px;
  padding: 0 12px;
  border: 1px solid transparent;
  border-radius: 9px;
  background: transparent;
  color: #a9b0ab;
  font-size: 13px;
  text-align: left;
  cursor: pointer;
}

.railAll:hover {
  background: #282d29;
  color: #fff;
}

.railAll.active {
  border-color: #39412f;
  background: #2a2f2b;
  color: #fff;
}

.railAll.active svg {
  color: var(--accent);
}

.railCount {
  margin-left: auto;
  color: #7e8880;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.railHeading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin: 16px 4px 6px;
  color: #758078;
  font-size: 10px;
  letter-spacing: 1.6px;
}

.railFolders {
  min-height: 0;
  flex: 1;
  overflow: auto;
}

.railFolderRow {
  display: flex;
  align-items: center;
  border-radius: 8px;
}

.railFolderRow:hover {
  background: #232825;
}

.railFolderRow.active {
  background: #2a2f2b;
}

.railFolder {
  display: flex;
  min-width: 0;
  flex: 1;
  align-items: center;
  gap: 8px;
  height: 34px;
  padding-right: 6px;
  border: 0;
  background: transparent;
  color: #a9b0ab;
  font-size: 12px;
  text-align: left;
  cursor: pointer;
}

.railFolderRow.active .railFolder {
  color: #fff;
}

.railFolder svg {
  flex: 0 0 auto;
  color: #8d968f;
}

.railFolder span:not(.railCount) {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.railMore {
  display: grid;
  width: 22px;
  height: 22px;
  flex: 0 0 auto;
  margin-right: 4px;
  place-items: center;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: #8d968f;
  opacity: 0;
  cursor: pointer;
}

.railFolderRow:hover .railMore,
.railFolderRow.active .railMore,
.railMore:focus-visible {
  opacity: 1;
}

.railMore:hover {
  background: #333a34;
  color: #fff;
}

.railEmpty {
  margin: 18px 8px;
  color: #707a73;
  font-size: 11px;
}

.railFooter {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 8px 4px 0;
  border-top: 1px solid var(--line-soft);
}

.railRoot {
  overflow: hidden;
  flex: 1;
  color: #5f6862;
  font-size: 10px;
  text-overflow: ellipsis;
  white-space: nowrap;
  direction: ltr;
}

.railRefresh {
  display: grid;
  width: 22px;
  height: 22px;
  place-items: center;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: #8d968f;
  cursor: pointer;
}

.railRefresh:hover {
  background: #282d29;
  color: var(--accent);
}

.assetsMain {
  display: flex;
  min-width: 0;
  flex-direction: column;
  padding: 26px 34px 30px;
  overflow: auto;
}

.assetsHeader {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  justify-content: space-between;
  gap: 18px;
}

.kicker {
  margin: 0;
  color: #758078;
  font-size: 10px;
  letter-spacing: 2px;
}

.headerText h1 {
  margin: 6px 0 6px;
  font-size: 26px;
  font-weight: 600;
  letter-spacing: -0.6px;
}

.headerMeta {
  margin: 0;
  color: var(--muted);
  font-size: 12px;
}

.headerActions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}

.searchBox {
  display: flex;
  width: min(320px, 42vw);
  align-items: center;
  gap: 8px;
  height: 36px;
  padding: 0 12px;
  border: 1px solid #343a35;
  border-radius: 9px;
  background: #141715;
  color: #818a83;
}

.searchBox:focus-within {
  border-color: #5b7350;
}

.searchInput {
  width: 100%;
  min-width: 0;
  border: 0;
  outline: none;
  background: transparent;
  color: var(--ink);
  font: inherit;
  font-size: 13px;
}

.searchClear {
  display: grid;
  flex: 0 0 auto;
  padding: 0;
  place-items: center;
  border: 0;
  background: transparent;
  color: #818a83;
  cursor: pointer;
}

.ghostButton,
.uploadButton {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  height: 36px;
  padding: 0 14px;
  border-radius: 9px;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}

.ghostButton {
  border: 1px solid #343a35;
  background: #1d211e;
  color: #c3ccc5;
}

.ghostButton:hover {
  border-color: #56634f;
  color: var(--accent);
}

.uploadButton {
  border: 0;
  background: #8fc9ff;
  color: #0f1b26;
  font-weight: 600;
}

.uploadButton:hover {
  filter: brightness(1.06);
}

.uploadButton:disabled {
  opacity: 0.6;
  cursor: wait;
}

.kindTabs {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin: 22px 0 18px;
}

.kindTab {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  height: 32px;
  padding: 0 13px;
  border: 1px solid transparent;
  border-radius: 8px;
  background: transparent;
  color: #9aa59c;
  font-size: 12px;
  cursor: pointer;
}

.kindTab span {
  color: #6f7972;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.kindTab:hover {
  color: #dfe6df;
}

.kindTab.active {
  border-color: #3a423a;
  background: #2a2f2b;
  color: #fff;
}

.kindTab.active span {
  color: var(--accent);
}

.assetGrid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(196px, 1fr));
  gap: 16px;
  align-content: start;
}

.assetCard {
  display: flex;
  overflow: hidden;
  flex-direction: column;
  border: 1px solid var(--line);
  border-radius: 11px;
  background: var(--panel-2);
  transition: border-color 0.16s, transform 0.16s;
}

.assetCard:hover {
  border-color: #4a554b;
  transform: translateY(-2px);
}

.cardMedia {
  position: relative;
  display: grid;
  width: 100%;
  height: 118px;
  padding: 0;
  overflow: hidden;
  place-items: center;
  border: 0;
  border-bottom: 1px solid var(--line-soft);
  background: #141715;
  color: #7d8780;
  cursor: pointer;
}

.cardMedia img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  transition: transform 0.2s;
}

.assetCard:hover .cardMedia img {
  transform: scale(1.03);
}

.cardGlyph {
  display: grid;
  width: 52px;
  height: 52px;
  place-items: center;
  border: 1px solid #333a34;
  border-radius: 12px;
  background: #1b201c;
  color: #98a29b;
}

.kindBadge {
  position: absolute;
  right: 8px;
  bottom: 8px;
  padding: 2px 7px;
  border-radius: 5px;
  background: #0f1210cc;
  color: #c6cec7;
  font-size: 10px;
}

.cardMeta {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 10px 10px 11px 12px;
}

.cardTitles {
  display: flex;
  min-width: 0;
  flex: 1;
  flex-direction: column;
  gap: 3px;
}

.cardTitles strong {
  overflow: hidden;
  color: #e9eee8;
  font-size: 12px;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cardTitles span {
  overflow: hidden;
  color: #78827b;
  font-size: 10px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cardMore {
  display: grid;
  width: 24px;
  height: 24px;
  flex: 0 0 auto;
  place-items: center;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: #818a83;
  cursor: pointer;
}

.cardMore:hover {
  background: #2a2f2b;
  color: #fff;
}

.assetsHint {
  padding: 60px 0;
  color: #7f8982;
  font-size: 12px;
  text-align: center;
}

.emptyState {
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  padding: 60px 0 80px;
  color: #7f8982;
  text-align: center;
}

.emptyState strong {
  color: #dfe6df;
  font-size: 15px;
  font-weight: 500;
}

.emptyState p {
  max-width: 360px;
  margin: 0 0 6px;
  font-size: 12px;
  line-height: 1.8;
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

.previewText {
  overflow: auto;
  max-height: 60dvh;
  margin: 0;
  padding: 12px;
  border-radius: 8px;
  background: var(--el-fill-color-lighter);
  color: var(--el-text-color-primary);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12px;
  line-height: 1.7;
  white-space: pre-wrap;
  word-break: break-word;
}

.moveSelect {
  width: 100%;
}

@media (max-width: 1000px) {
  .assetsPage {
    grid-template-columns: 190px minmax(0, 1fr);
  }
  .assetsMain {
    padding: 22px 20px 26px;
  }
  .searchBox {
    width: 100%;
  }
}

@media (max-width: 680px) {
  .assetsPage {
    grid-template-columns: minmax(0, 1fr);
    overflow: auto;
  }
  .folderRail {
    display: none;
  }
}
</style>
