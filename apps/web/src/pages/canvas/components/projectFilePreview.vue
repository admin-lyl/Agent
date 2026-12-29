<template>
  <section class="filePreview" aria-label="文件内容">
    <header class="previewToolbar">
      <div><strong>{{
          entry.label
        }}</strong><small>{{
          entry.type === 'node' ? '画布节点 · 只读' : entry.type === 'canvas' ? '画布文件' : editing ? '编辑文件' : editable ? '文件预览 · 可编辑' : '文件预览 · 只读'
        }}</small></div>
      <button v-if="entry.kind === 'markdown' && entry.type !== 'node' && !editing" @click="source = !source">
        {{ source ? '阅读模式' : '查看原文' }}
      </button>
      <button v-if="editable && !editing" class="editFile" @click="editing = true">编辑</button>
      <button
          v-if="!editable && !loading && !error && entry.type === 'file' && ['text', 'markdown'].includes(entry.kind || '')"
          @click="$emit('save-copy', rawText)">创建可编辑副本
      </button>
      <template v-if="editing || draft?.dirty">
        <button class="saveFile" :disabled="!draft?.dirty || draft.saving" @click="saveDraft">
          {{ draft?.saving ? '保存中…' : '保存' }}
        </button>
        <button :disabled="draft?.saving" @click="discardDraft">{{ draft?.dirty ? '放弃修改' : '结束编辑' }}</button>
        <button @click="$emit('save-copy', draft?.text || '')">另存为</button>
      </template>
      <button v-for="location in locations" :key="location.canvasId + ':' + location.nodeId"
              :title="location.nodeName || location.canvasName" @click="$emit('locate', location)">
        <IconFocusCentered :size="15"/>
        {{ location.nodeId ? '定位节点' : '打开画布' }}
      </button>
      <button
          v-if="!loading && !error && !missing && (entry.type === 'node' || entry.type === 'file' && ['text','markdown','image'].includes(entry.kind || ''))"
          :disabled="!!draft?.dirty || !!draft?.saving"
          :title="draft?.dirty ? '请先保存文件再加入引用' : '将当前版本加入助手输入'" @click="$emit('reference',entry)">
        <IconAt :size="15"/>
        加入助手引用
      </button>
      <a v-if="entry.type !== 'node'" :href="projectFileUrl(projectId, entry.path, true)" download>
        <IconDownload :size="15"/>
        下载</a>
    </header>
    <div v-if="draft?.dirty || draft?.error || draftStore.status.recoveryError" class="editNotice" role="status">
      {{ draft?.error || draftStore.status.recoveryError || '有未保存的修改 · Ctrl/Cmd+S 保存' }}
      <button v-if="draft?.error" @click="draftStore.compare(entry.path)">比较磁盘内容</button>
    </div>
    <div v-if="editing && draft" class="editorBody">
      <textarea class="fileEditor" :aria-label="'编辑 ' + entry.label" :value="draft.text" spellcheck="false"
                @input="editText" @keydown="editorKey"/>
      <section v-if="draft.latest !== undefined" class="diskComparison">
        <header>磁盘最新内容
          <button @click="draft.latest = undefined">关闭比较</button>
        </header>
        <pre>{{ draft.latest }}</pre>
      </section>
    </div>
    <div v-else-if="missing || (!loading && entry.type === 'node' && !node)" class="previewHint" role="alert">
      {{ entry.type === 'node' ? '该节点已不存在，请刷新或返回画布查看。' : '文件已不存在，请刷新项目文件。' }}
    </div>
    <div v-else-if="loading" class="previewHint" role="status">正在读取文件…</div>
    <div v-else-if="error" class="previewHint" role="alert"><p>{{ error }}</p>
      <button @click="reload()">重试</button>
    </div>
    <div v-else-if="entry.type === 'node'" class="nodeDocument">
      <h1>{{ nodeData.label || entry.label }}</h1>
      <div v-if="safeNodeUrl" class="nodeMedia">
        <video v-if="videoNode" :src="safeNodeUrl" controls preload="metadata"/>
        <img v-else-if="imageNode" :src="safeNodeUrl" alt="节点图片"/></div>
      <section v-for="field in nodeFields" :key="field.name"><h2>{{ field.name }}</h2>
        <p>{{ field.text }}</p></section>
      <p v-if="!nodeFields.length && !nodeData.url" class="muted">该节点暂无可预览内容，可在画布中查看。</p>
    </div>
    <div v-else-if="entry.type === 'canvas'" class="nodeDocument">
      <h1>{{ entry.label }}</h1>
      <p class="muted">{{ canvasNodes.length }} 个节点 · 展开左侧画布查看节点内容</p>
      <button v-for="node in canvasNodes" :key="node.id" class="canvasNodeLink" @click="$emit('node', node)">
        {{ node.data?.label || node.id }}
        <IconChevronRight :size="15"/>
      </button>
    </div>
    <div v-else-if="entry.kind === 'image'" class="imagePreview">
      <div class="zoomBar">
        <button @click="zoom = Math.max(0.25, zoom - 0.25)" aria-label="缩小图片">−</button>
        <button @click="zoom = 1">{{ zoom === 1 ? '适应窗口' : Math.round(zoom * 100) + '%' }}</button>
        <button @click="zoom = Math.min(4, zoom + 0.25)" aria-label="放大图片">＋</button>
      </div>
      <div class="imageScroll"><img :src="mediaUrl" :alt="entry.label"
                                    :style="zoom === 1 ? {} : { maxWidth: 'none', maxHeight: 'none', width: imageWidth * zoom + 'px' }"
                                    @load="imageLoaded" @error="mediaError"/></div>
    </div>
    <div v-else-if="entry.kind === 'video' || entry.kind === 'audio'" class="mediaPreview">
      <video v-if="entry.kind === 'video'" :src="mediaUrl" controls preload="metadata" @error="mediaError"
             @loadedmetadata="mediaLoaded"/>
      <audio v-else :src="mediaUrl" controls preload="metadata" @error="mediaError" @loadedmetadata="mediaLoaded"/>
    </div>
    <article v-else-if="entry.kind === 'markdown' && !source" class="markdownPreview">
      <template v-for="(block, index) in markdown" :key="index">
        <pre v-if="block.type === 'code'"><code>{{ block.text }}</code></pre>
        <hr v-else-if="block.type === 'hr'"/>
        <component :is="block.type" v-else>
          <template v-for="(part, i) in inlineParts(block.text)" :key="i"><strong
              v-if="part.kind === 'bold'">{{ part.text }}</strong><code v-else-if="part.kind === 'code'">{{
              part.text
            }}</code><a v-else-if="part.kind === 'link'" :href="part.url" target="_blank"
                        rel="noopener noreferrer">{{ part.text }}</a><span v-else>{{ part.text }}</span></template>
        </component>
      </template>
    </article>
    <pre v-else-if="entry.kind === 'text' || entry.kind === 'markdown'" class="textPreview">{{ text }}</pre>
    <div v-else class="previewHint">
      <IconFile :size="36"/>
      <p>此文件暂不支持在线预览</p><a :href="projectFileUrl(projectId, entry.path, true)" download>下载文件</a></div>
    <footer><span :title="entry.path">{{ entry.path }}{{ entry.type === 'node' ? ' › ' + entry.name : '' }}</span><span>{{
        mediaInfo || sizeLabel
      }}</span></footer>
  </section>
</template>
<script setup lang="ts">
import {computed, onBeforeUnmount, ref, watch} from 'vue';
import {ElMessageBox} from 'element-plus';
import {projectFileDrafts} from '../projectFileDrafts';
import {IconAt, IconChevronRight, IconDownload, IconFile, IconFocusCentered} from '@tabler/icons-vue';
import {loadCanvas} from '../../../api/canvas';
import {
  projectFileUrl,
  readProjectText,
  type ProjectFileEntry,
  type ProjectFileLocation
} from '../../../api/projectFiles';
import type {CanvasNode} from '../canvasModel';

const props = defineProps<{
  projectId: string;
  entry: ProjectFileEntry;
  currentCanvasId: string;
  currentNodes: CanvasNode[];
  revision: number;
  missing?: boolean
}>();
const emit = defineEmits<{
  locate: [location: ProjectFileLocation];
  node: [node: CanvasNode];
  dirty: [];
  saved: [];
  'save-copy': [text: string];
  reference: [entry: ProjectFileEntry]
}>();
const draftStore = projectFileDrafts(props.projectId);
const draft = computed(() => props.entry.type === 'file' ? draftStore.drafts.get(props.entry.path) : undefined);
const editing = ref(!!draft.value?.dirty), editable = ref(false);

function editText(event: Event) {
  draftStore.edit(props.entry.path, (event.target as HTMLTextAreaElement).value);
  emit('dirty');
}

async function saveDraft() {
  if (await draftStore.save(props.entry.path)) emit('saved');
}

function editorKey(event: KeyboardEvent) {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
    event.preventDefault();
    event.stopPropagation();
    void saveDraft();
  }
}

async function discardDraft() {
  if (!draft.value?.dirty) {
    editing.value = false;
    return;
  }
  const accepted = await ElMessageBox.confirm('放弃此文件尚未保存的修改，重新读取磁盘内容？', '放弃修改', {
    confirmButtonText: '放弃修改',
    cancelButtonText: '继续编辑',
    type: 'warning'
  }).then(() => true).catch(() => false);
  if (!accepted) return;
  try {
    await draftStore.discard(props.entry.path);
    editing.value = false;
    await reload();
  } catch (e) {
    if (draft.value) draft.value.error = (e as Error).message;
  }
}

const text = ref(''), rawText = ref(''), source = ref(false), error = ref(''), loading = ref(false), zoom = ref(1),
    imageWidth = ref(600), mediaInfo = ref('');
const storedNodes = ref<CanvasNode[]>([]);
let controller: AbortController | undefined, sequence = 0;
const locations = computed(() => props.entry.locations || []);
const canvasId = computed(() => locations.value[0]?.canvasId);
const canvasNodes = computed(() => canvasId.value === props.currentCanvasId ? props.currentNodes : storedNodes.value);
const node = computed(() => canvasNodes.value.find(node => node.id === props.entry.name));
const nodeData = computed<Partial<CanvasNode['data']>>(() => node.value?.data || {});
const videoNode = computed(() => ['video', 'videoGeneration', 'videoMerge'].includes(node.value?.type || ''));
const imageNode = computed(() => ['image', 'imageGeneration'].includes(node.value?.type || ''));
const safeNodeUrl = computed(() => {
  const url = String(nodeData.value.url || '');
  return url.startsWith('/api/projects/' + encodeURIComponent(props.projectId) + '/') || /^\/uploads\//.test(url) || /^\/api\/assets\/read\?/.test(url) ? url : undefined;
});
const nodeFields = computed(() => {
  const d = nodeData.value;
  return [{name: '正文', text: d.script || d.text}, {name: '提示词', text: d.prompt || d.sourcePrompt}, {
    name: '镜头',
    text: d.camera
  }, {name: '旁白 / 台词', text: d.narration}, {
    name: '字幕',
    text: d.subtitle || d.screenText
  }].filter(field => typeof field.text === 'string' && field.text);
});
const sizeLabel = computed(() => props.entry.size === undefined ? '' : props.entry.size < 1024 ? props.entry.size + ' B' : props.entry.size < 1024 * 1024 ? (props.entry.size / 1024).toFixed(1) + ' KB' : (props.entry.size / 1024 / 1024).toFixed(1) + ' MB');
const mediaUrl = computed(() => projectFileUrl(props.projectId, props.entry.path) + '&v=' + (props.entry.modifiedAt || 0));

async function reload(background = false) {
  controller?.abort();
  controller = new AbortController();
  const signal = controller.signal, current = ++sequence;
  error.value = '';
  if (!background) loading.value = true;
  try {
    if (props.entry.type === 'node' || props.entry.type === 'canvas') {
      if (canvasId.value && canvasId.value !== props.currentCanvasId) {
        const document = await loadCanvas(canvasId.value);
        if (current === sequence) storedNodes.value = document.nodes as CanvasNode[];
      }
    } else if (props.entry.kind === 'text' || props.entry.kind === 'markdown') {
      const result = await readProjectText(props.projectId, props.entry.path, signal);
      if (current === sequence) {
        editable.value = result.permissions.edit;
        if (editable.value || draft.value?.dirty) draftStore.receive(props.entry.path, result);
        text.value = result.text;
        rawText.value = result.text;
        if (props.entry.name.endsWith('.json')) try {
          text.value = JSON.stringify(JSON.parse(text.value), null, 2);
        } catch { /* display original invalid JSON */
        }
      }
    }
  } catch (e) {
    if (!signal.aborted && current === sequence) error.value = (e as Error).message;
  } finally {
    if (current === sequence) loading.value = false;
  }
}

function imageLoaded(event: Event) {
  const img = event.target as HTMLImageElement;
  imageWidth.value = img.naturalWidth;
  mediaInfo.value = `${img.naturalWidth} × ${img.naturalHeight}`;
}

function mediaLoaded(event: Event) {
  const media = event.target as HTMLMediaElement;
  mediaInfo.value = Number.isFinite(media.duration) ? `${media.duration.toFixed(1)} 秒` : '';
}

function mediaError() {
  error.value = '文件无法播放或预览，请刷新后重试，也可以下载查看。';
}

// Render Markdown through Vue text nodes; embedded HTML and unsafe URLs never execute.
const markdown = computed(() => {
  const blocks: { type: string; text: string }[] = [];
  let code: string[] | undefined;
  for (const line of text.value.split('\n')) {
    if (/^\s*```/.test(line)) {
      if (code) {
        blocks.push({type: 'code', text: code.join('\n')});
        code = undefined;
      } else code = [];
      continue;
    }
    if (code) {
      code.push(line);
      continue;
    }
    if (!line.trim()) continue;
    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) blocks.push({type: 'h' + heading[1].length, text: heading[2]});
    else if (/^\s*([-*_])\1\1+\s*$/.test(line)) blocks.push({type: 'hr', text: ''});
    else if (/^>\s?/.test(line)) blocks.push({type: 'blockquote', text: line.replace(/^>\s?/, '')});
    else blocks.push({type: 'p', text: line.replace(/^\s*[-*+]\s+/, '• ')});
  }
  if (code) blocks.push({type: 'code', text: code.join('\n')});
  return blocks;
});

function inlineParts(value: string) {
  return value.split(/(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\(https?:\/\/[^\s)]+\))/g).map(text => {
    if (text.startsWith('**') && text.endsWith('**')) return {kind: 'bold', text: text.slice(2, -2)};
    if (text.startsWith('`') && text.endsWith('`')) return {kind: 'code', text: text.slice(1, -1)};
    const link = text.match(/^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/);
    return link ? {kind: 'link', text: link[1], url: link[2]} : {kind: 'text', text};
  });
}

watch(() => [props.projectId, props.entry.path, props.entry.name, canvasId.value, props.entry.modifiedAt], (value, previous) => {
  const sameFile = !!previous && value.slice(0, 4).every((part, index) => part === previous[index]);
  if (!sameFile) {
    zoom.value = 1;
    mediaInfo.value = '';
  }
  void reload(sameFile);
}, {immediate: true});
watch(() => props.revision, () => {
  if (canvasId.value !== props.currentCanvasId && (props.entry.type === 'canvas' || props.entry.type === 'node')) void reload(true);
});
onBeforeUnmount(() => {
  sequence++;
  controller?.abort();
});
</script>
<style scoped>
.editNotice {
  padding: 9px 16px;
  background: var(--h3-warning-soft);
  color: var(--h3-warning);
  font-size: 12px;
  display: flex;
  gap: 12px;
  align-items: center;
  white-space: pre-wrap
}

.editNotice button, .diskComparison button {
  background: none;
  border: 0;
  color: var(--h3-accent);
  cursor: pointer
}

.editorBody {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column
}

.fileEditor {
  flex: 1;
  min-height: 160px;
  resize: none;
  border: 0;
  outline: 0;
  padding: 22px;
  background: var(--h3-surface-input);
  color: var(--h3-text);
  font: 13px/1.85 Consolas, monospace;
  tab-size: 2
}

.fileEditor:focus {
  box-shadow: inset 0 0 0 1px var(--h3-accent-border)
}

.diskComparison {
  max-height: 40%;
  overflow: auto;
  background: var(--h3-surface-raised);
  padding: 12px 20px
}

.diskComparison header {
  display: flex;
  justify-content: space-between;
  font-size: 12px;
  color: var(--h3-text-secondary)
}

.diskComparison pre {
  white-space: pre-wrap;
  font: 12px/1.6 Consolas, monospace
}

.filePreview {
  height: 100%;
  min-width: 0;
  display: flex;
  flex-direction: column;
  color: var(--h3-text);
  overflow: hidden
}

.previewToolbar {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 14px 20px;
  border-bottom: 1px solid var(--h3-border);
  flex-wrap: wrap
}

.previewToolbar > div {
  flex: 1;
  min-width: 120px
}

.previewToolbar strong {
  display: block;
  font-size: 14px;
  overflow-wrap: anywhere
}

.previewToolbar small {
  display: block;
  margin-top: 5px;
  font-size: 10px;
  color: var(--h3-text-muted)
}

.previewToolbar button, .previewToolbar a, .previewHint button, .zoomBar button {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  background: var(--h3-surface-raised);
  border: 1px solid var(--h3-border);
  border-radius: 6px;
  color: var(--h3-text-secondary);
  padding: 6px 9px;
  font: inherit;
  font-size: 11px;
  text-decoration: none;
  cursor: pointer
}

.previewToolbar button:hover, .previewToolbar a:hover {
  border-color: var(--h3-accent-border);
  color: var(--h3-text)
}

footer {
  display: flex;
  gap: 16px;
  justify-content: space-between;
  padding: 9px 16px;
  border-top: 1px solid var(--h3-border);
  color: var(--h3-text-muted);
  font-size: 10px
}

footer span:first-child {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap
}

footer span:last-child {
  flex-shrink: 0
}

.previewHint {
  flex: 1;
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: center;
  gap: 10px;
  padding: 30px;
  text-align: center;
  color: var(--h3-text-secondary);
  font-size: 13px
}

.previewHint a {
  color: var(--h3-accent)
}

.nodeDocument, .markdownPreview {
  flex: 1;
  overflow: auto;
  padding: 30px clamp(20px, 4vw, 64px);
  line-height: 1.9;
  overflow-wrap: anywhere
}

.nodeDocument h1, .markdownPreview h1 {
  font-size: 24px
}

.nodeDocument h2 {
  font-size: 12px;
  color: var(--h3-text-secondary);
  margin-top: 28px
}

.nodeDocument p {
  white-space: pre-wrap;
  font-size: 13px
}

.muted {
  color: var(--h3-text-muted)
}

.textPreview {
  flex: 1;
  overflow: auto;
  margin: 0;
  padding: 24px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font: 13px/1.85 Consolas, monospace;
  tab-size: 2
}

.markdownPreview {
  font-size: 14px
}

.markdownPreview h2 {
  font-size: 20px;
  border-bottom: 1px solid var(--h3-border);
  padding-bottom: 8px
}

.markdownPreview pre {
  background: var(--h3-bg-canvas);
  padding: 16px;
  overflow: auto;
  border-radius: 6px
}

.markdownPreview code {
  background: var(--h3-surface-hover);
  padding: 2px 4px;
  border-radius: 3px;
  font-size: 12px
}

.markdownPreview a {
  color: var(--h3-accent)
}

.markdownPreview blockquote {
  border-left: 3px solid var(--h3-accent-border);
  padding-left: 14px;
  margin-left: 0;
  color: var(--h3-text-secondary)
}

.markdownPreview hr {
  border: 0;
  border-top: 1px solid var(--h3-border)
}

.imagePreview {
  flex: 1;
  min-height: 0;
  position: relative;
  display: flex;
  flex-direction: column
}

.zoomBar {
  display: flex;
  gap: 4px;
  justify-content: center;
  padding: 9px
}

.imageScroll {
  flex: 1;
  overflow: auto;
  display: grid;
  place-items: center;
  padding: 16px;
  min-height: 0;
  background: repeating-conic-gradient(var(--h3-surface) 0% 25%, var(--h3-surface-raised) 0% 50%) 50%/24px 24px
}

.imageScroll img {
  max-width: 100%;
  max-height: 100%;
  object-fit: contain
}

.mediaPreview {
  flex: 1;
  min-height: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  background: var(--h3-bg-canvas)
}

.mediaPreview video {
  max-width: 100%;
  max-height: 100%
}

.mediaPreview audio {
  width: min(100%, 600px)
}

.nodeMedia img, .nodeMedia video {
  max-width: 100%;
  max-height: 420px
}

.canvasNodeLink {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  width: 100%;
  padding: 12px 0;
  color: var(--h3-text-secondary);
  border: 0;
  border-bottom: 1px solid var(--h3-border);
  background: none;
  text-align: left;
  cursor: pointer
}

button:focus-visible, a:focus-visible {
  outline: 2px solid var(--h3-accent);
  outline-offset: 2px
}
</style>
