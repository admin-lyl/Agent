<template>
  <input ref="fileInput" class="attachmentInput" type="file" :accept="attachmentAccept" multiple hidden
         :disabled="disabled" @change="selectFiles"/>
  <input ref="folderInput" class="attachmentFolderInput" type="file" webkitdirectory multiple hidden
         :disabled="disabled" @change="selectFiles"/>
  <el-popover v-model:visible="pickerOpen" :virtual-ref="pickerTarget" virtual-triggering :trigger="[]"
              placement="top-start" :width="160">
    <div class="attachmentPickerMenu">
      <button type="button" @click="chooseFiles(false)">选择文件</button>
      <button type="button" @click="chooseFiles(true)">选择文件夹</button>
    </div>
  </el-popover>
  <span v-if="scanning" class="attachmentScanStatus" role="status">正在读取文件夹…</span>
  <div v-if="items.length" class="creationAttachments" :class="{ compact }">
    <div v-if="items.some(item => item.attachment?.kind === 'image') && !readonly" class="attachmentHeading">
      <label v-if="items.some(item => item.attachment?.kind === 'image') && !readonly"><input v-model="useImages"
                                                                                              type="checkbox"
                                                                                              :disabled="disabled"/>使用图片参考</label>
    </div>
    <div class="attachmentList" aria-label="创作附件">
      <div v-for="item in items" :key="item.key" class="attachmentItem" :class="{ failed: item.status === 'failed' }"
           :title="item.error || item.path || item.name">
        <button type="button" class="attachmentPreview" :disabled="item.status !== 'ready'"
                :aria-label="'预览 ' + item.name" @click="preview(item)">
          <img v-if="item.attachment?.kind === 'image'" :src="attachmentUrl(item.attachment.id)" :alt="item.name"/>
          <IconFileText v-else :size="22" aria-hidden="true"/>
          <span class="attachmentName">{{ item.name }}</span>
        </button>
        <span v-if="item.status === 'uploading'" class="attachmentState" role="status">正在添加…</span>
        <span v-else-if="item.status === 'checking'" class="attachmentState" role="status">正在恢复…</span>
        <button v-else-if="item.status === 'failed'" class="attachmentRetry" type="button"
                :disabled="disabled || readonly" @click="process(item)">重试
        </button>
        <button v-if="!readonly" class="attachmentRemove" type="button" :disabled="disabled"
                :aria-label="'移除 ' + item.name" @click="remove(item)">
          <IconX :size="12"/>
        </button>
      </div>
    </div>
    <p v-if="!useImages && model.length && !readonly" class="attachmentNote">
      图片仅保存为项目素材，本次不传给模型；文本附件仍参与创作。</p>
    <p v-if="items.some(item => item.status === 'failed')" class="attachmentError" role="alert">
      {{ items.find(item => item.status === 'failed')?.error }} · 请重试或移除该附件。</p>
  </div>
  <el-dialog v-model="previewOpen" :title="previewItem?.name" width="min(800px, 90vw)" append-to-body destroy-on-close>
    <img v-if="previewItem?.kind === 'image'" class="attachmentLargeImage" :src="attachmentUrl(previewItem.id)"
         :alt="previewItem.name"/>
    <pre v-else class="attachmentText">{{ previewText }}</pre>
  </el-dialog>
</template>

<script setup lang="ts">
import {computed, onBeforeUnmount, ref, watch} from 'vue';
import {ElMessage} from 'element-plus';
import {IconFileText, IconX} from '@tabler/icons-vue';
import {attachmentAccept, type CreationAttachment} from '@h3-video/shared/creationAttachments';
import {
  collectAttachmentFiles,
  collectDroppedAttachments,
  type AttachmentFile,
  type AttachmentFiles
} from './attachmentFiles';

const props = defineProps<{ disabled?: boolean; readonly?: boolean; compact?: boolean }>();
const model = defineModel<CreationAttachment[]>({default: () => []});
const useImages = defineModel<boolean>('useImages', {default: true});
const emit = defineEmits<{ busy: [value: boolean] }>();
type Item = {
  key: string;
  name: string;
  path?: string;
  file?: File;
  attachment?: CreationAttachment;
  status: 'uploading' | 'checking' | 'ready' | 'failed';
  error?: string;
  controller?: AbortController
};
const items = ref<Item[]>([]);
const fileInput = ref<HTMLInputElement>();
const folderInput = ref<HTMLInputElement>();
const pickerOpen = ref(false), pickerTarget = ref<HTMLElement>();
const scanning = ref(0);
const pending = new Set<Promise<void>>();
const busy = computed(() => scanning.value > 0 || items.value.some(item => item.status !== 'ready'));
const previewOpen = ref(false);
const previewItem = ref<CreationAttachment>();
const previewText = ref('');
let previewVersion = 0;
let disposed = false;
const attachmentUrl = (id: string) => `/api/creation-attachments/${encodeURIComponent(id)}/content`;
watch(busy, value => emit('busy', value), {immediate: true});
watch(model, attachments => {
  for (const item of [...items.value]) {
    if (item.attachment && !attachments.some(file => file.id === item.attachment!.id)) {
      item.controller?.abort();
      items.value = items.value.filter(row => row.key !== item.key);
    }
  }
  for (const attachment of attachments) {
    if (items.value.some(item => item.attachment?.id === attachment.id)) continue;
    const item: Item = {key: crypto.randomUUID(), name: attachment.name, attachment, status: 'checking'};
    items.value.push(item);
    void process(items.value.at(-1)!);
  }
}, {immediate: true});

function sync() {
  model.value = items.value.flatMap(item => item.attachment ? [item.attachment] : []);
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body.data) throw Error(body.message || '附件添加失败');
  return body.data;
}

function process(item: Item) {
  if (item.controller || disposed) return Promise.resolve();
  item.status = item.file ? 'uploading' : 'checking';
  item.error = '';
  const controller = new AbortController();
  item.controller = controller;
  const operation = (async () => {
    try {
      const attachment = item.file
          ? await request<CreationAttachment>('/api/creation-attachments?name=' + encodeURIComponent(item.file.name), {
            method: 'POST',
            headers: {'Content-Type': 'application/octet-stream'},
            body: item.file,
            signal: controller.signal
          })
          : await request<CreationAttachment>('/api/creation-attachments/' + item.attachment!.id, {signal: controller.signal});
      if (disposed || !items.value.some(row => row.key === item.key)) return;
      if (items.value.some(row => row.key !== item.key && row.attachment?.id === attachment.id)) {
        items.value = items.value.filter(row => row.key !== item.key);
        ElMessage.info('该文件已经添加');
      } else {
        item.attachment = attachment;
        item.file = undefined;
        item.status = 'ready';
      }
      sync();
    } catch (error) {
      if (disposed || controller.signal.aborted || !items.value.some(row => row.key === item.key)) return;
      item.status = 'failed';
      item.error = error instanceof Error ? error.message : '附件添加失败，请重试';
    } finally {
      item.controller = undefined;
    }
  })();
  pending.add(operation);
  void operation.finally(() => pending.delete(operation));
  return operation;
}

function enqueue(files: AttachmentFile[]) {
  if (props.disabled || props.readonly) return;
  for (const {file, path} of files) {
    if (items.value.some(item => item.file === file)) continue;
    items.value.push({key: crypto.randomUUID(), name: file.name, path, file, status: 'uploading'});
    void process(items.value.at(-1)!);
  }
}

function accept(result: AttachmentFiles) {
  if (disposed) return;
  enqueue(result.files);
  if (result.skipped.length || result.failed.length) ElMessage.warning([
    result.skipped.length ? `已跳过 ${result.skipped.length} 个文件（格式不支持或内容为空）` : '',
    result.failed.length ? `${result.failed.length} 项无法读取，请检查权限后重试` : '',
  ].filter(Boolean).join('；'));
  else if (result.hasDirectory && !result.files.length) ElMessage.info('文件夹中没有可上传的文件');
}

function add(files: File[]) {
  if (!props.disabled && !props.readonly) accept(collectAttachmentFiles(files));
}

function drop(transfer: DataTransfer) {
  if (props.disabled || props.readonly) return;
  scanning.value++;
  const operation = collectDroppedAttachments(transfer).then(accept).catch(() => {
    if (!disposed) ElMessage.warning('文件夹读取失败，请重新选择文件夹');
  }).finally(() => {
    scanning.value--;
  });
  pending.add(operation);
  void operation.finally(() => pending.delete(operation));
}

function open(event: MouseEvent) {
  if (props.disabled || props.readonly) return;
  pickerTarget.value = event.currentTarget as HTMLElement;
  pickerOpen.value = true;
}

function chooseFiles(folder: boolean) {
  pickerOpen.value = false;
  if (!props.disabled && !props.readonly) (folder ? folderInput : fileInput).value?.click();
}

function remove(item: Item) {
  item.controller?.abort();
  items.value = items.value.filter(row => row.key !== item.key);
  sync();
}

function selectFiles(event: Event) {
  const input = event.target as HTMLInputElement;
  add(Array.from(input.files || []));
  input.value = '';
}

function paste(event: ClipboardEvent) {
  const files = Array.from(event.clipboardData?.files || []);
  if (!files.length) return;
  event.preventDefault();
  event.stopPropagation();
  add(files);
}

async function preview(item: Item) {
  const attachment = item.attachment;
  if (!attachment) return;
  const version = ++previewVersion;
  previewItem.value = attachment;
  previewOpen.value = true;
  previewText.value = '正在读取…';
  if (attachment.kind !== 'text') return;
  try {
    const response = await fetch(attachmentUrl(attachment.id));
    if (!response.ok) throw Error('附件读取失败，请重试');
    const text = await response.text();
    if (version === previewVersion) previewText.value = text;
  } catch (error) {
    if (version === previewVersion) previewText.value = (error as Error).message;
  }
}

async function flush() {
  while (pending.size) await Promise.all([...pending]);
  if (busy.value) throw Error('仍有未添加成功的附件，请重试或移除后再退出');
}

function beforeUnload(event: BeforeUnloadEvent) {
  if (busy.value) {
    event.preventDefault();
    event.returnValue = '';
  }
}

function closePicker(event: KeyboardEvent) {
  if (!pickerOpen.value || event.key !== 'Escape') return;
  event.preventDefault();
  event.stopImmediatePropagation();
  pickerOpen.value = false;
  pickerTarget.value?.focus();
}

window.addEventListener('beforeunload', beforeUnload);
window.addEventListener('keydown', closePicker, true);
onBeforeUnmount(() => {
  disposed = true;
  previewVersion++;
  items.value.forEach(item => item.controller?.abort());
  window.removeEventListener('beforeunload', beforeUnload);
  window.removeEventListener('keydown', closePicker, true);
});
defineExpose({open, add, drop, paste, flush});
</script>

<style scoped>
.creationAttachments {
  margin: 0 0 14px;
  cursor: default;
}

.attachmentPickerMenu {
  display: flex;
  flex-direction: column;
  gap: 2px
}

.attachmentPickerMenu button {
  min-height: 44px;
  padding: 8px 12px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--h3-text);
  text-align: left;
  font: inherit;
  cursor: pointer
}

.attachmentPickerMenu button:hover {
  background: var(--h3-surface-hover)
}

.attachmentScanStatus {
  display: block;
  color: var(--h3-text-secondary);
  font-size: 12px
}

.attachmentHeading {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 10px;
  color: var(--h3-text-muted);
  font-size: 11px;
}

.attachmentHeading label {
  display: flex;
  align-items: center;
  gap: 5px;
  cursor: pointer;
}

.attachmentHeading input {
  accent-color: var(--h3-accent);
}

.attachmentList {
  --attachment-scrollbar-thumb: transparent;
  display: flex;
  gap: 10px;
  overflow-x: auto;
  padding: 5px 3px 6px;
}

.attachmentList:hover, .attachmentList:focus-within {
  --attachment-scrollbar-thumb: var(--h3-border-strong);
}

.attachmentList::-webkit-scrollbar {
  height: 4px;
}

.attachmentList::-webkit-scrollbar-track {
  background: transparent;
}

.attachmentList::-webkit-scrollbar-thumb {
  background: var(--attachment-scrollbar-thumb);
  border-radius: 999px;
}

.attachmentList::-webkit-scrollbar-button {
  display: none;
  width: 0;
  height: 0;
}

@supports not selector(::-webkit-scrollbar) {
  .attachmentList {
    scrollbar-width: thin;
    scrollbar-color: var(--attachment-scrollbar-thumb) transparent;
  }
}

.attachmentItem {
  position: relative;
  flex: 0 0 126px;
  min-width: 0;
  padding: 6px;
  border: 1px solid var(--h3-border);
  border-radius: 10px;
  background: var(--h3-surface-raised);
}

.attachmentItem.failed {
  border-color: var(--h3-danger-border);
}

.attachmentPreview {
  display: flex;
  width: 100%;
  align-items: center;
  gap: 8px;
  padding: 0;
  border: 0;
  background: none;
  color: var(--h3-text-secondary);
  text-align: left;
  cursor: pointer;
}

.attachmentPreview img {
  width: 48px;
  height: 48px;
  flex-shrink: 0;
  object-fit: cover;
  border-radius: 6px;
}

.attachmentPreview svg {
  flex: 0 0 28px;
  height: 48px;
}

.attachmentName {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 11px;
}

.attachmentRemove {
  position: absolute;
  right: -3px;
  top: -5px;
  display: grid;
  width: 19px;
  height: 19px;
  place-items: center;
  padding: 0;
  border: 1px solid var(--h3-border-strong);
  border-radius: 50%;
  background: var(--h3-surface-hover);
  color: var(--h3-text);
  cursor: pointer;
}

.attachmentState, .attachmentRetry {
  display: block;
  margin-top: 5px;
  font-size: 10px;
  color: var(--h3-text-secondary);
}

.attachmentRetry {
  border: 0;
  background: none;
  color: var(--h3-text);
  cursor: pointer;
}

.attachmentNote, .attachmentError {
  margin: 7px 0 0;
  color: var(--h3-text-muted);
  font-size: 11px;
  line-height: 1.6;
}

.attachmentError {
  color: var(--h3-danger);
}

.creationAttachments.compact {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  height: 38px;
  margin: 0;
}

.compact .attachmentHeading {
  order: 2;
  flex: 0 0 auto;
  margin: 0 0 0 auto;
}

.compact .attachmentList {
  flex: 1;
  min-width: 0;
  gap: 7px;
  padding: 3px 3px 4px;
}

.compact .attachmentItem {
  flex-basis: 112px;
  height: 30px;
  padding: 3px 7px;
  border-radius: 7px;
}

.compact .attachmentPreview {
  height: 22px;
  gap: 5px;
}

.compact .attachmentPreview img {
  width: 22px;
  height: 22px;
  border-radius: 4px;
}

.compact .attachmentPreview svg {
  flex-basis: 18px;
  width: 18px;
  height: 22px;
}

.compact .attachmentRemove {
  right: -3px;
  top: -5px;
  width: 16px;
  height: 16px;
}

.compact .attachmentState, .compact .attachmentRetry {
  position: absolute;
  left: 27px;
  bottom: 0;
  margin: 0;
  font-size: 9px;
}

.compact .attachmentNote, .compact .attachmentError {
  position: absolute;
  top: 38px;
  left: 3px;
  max-width: calc(100% - 6px);
  margin: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.attachmentLargeImage {
  display: block;
  max-width: 100%;
  max-height: 70vh;
  margin: auto;
  object-fit: contain;
}

.attachmentText {
  max-height: 65vh;
  overflow: auto;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font: inherit;
  font-size: 13px;
  line-height: 1.7;
}

button:disabled {
  cursor: default;
  opacity: .5;
}

button:focus-visible {
  outline: 2px solid var(--h3-focus);
  outline-offset: 2px;
}
</style>
