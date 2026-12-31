<template>
  <section class="canvasDocument" aria-label="画布文档">
    <div class="documentPage">
      <header><small>{{ projectName }}</small>
        <h1>{{ name || '未命名画布' }}</h1>
        <p>画布中的文字、提示词与分镜</p></header>
      <div v-if="!entries.length" class="documentEmpty">
        <IconFileText :size="32"/>
        <p>画布中还没有文字内容</p><span>添加文本或分镜后，会自动汇总在这里。</span></div>
      <article v-for="entry in entries" :key="entry.id">
        <div class="documentHeading">
          <div><small>{{ entry.kind }}</small>
            <h2>{{ entry.title }}</h2></div>
          <button type="button" :aria-label="`在画布中查看${entry.title}`" title="在画布中查看"
                  @click="$emit('focus', entry.id)">
            <IconFocusCentered :size="18"/>
          </button>
        </div>
        <p>{{ entry.text }}</p>
        <dl v-if="entry.camera || entry.narration || entry.subtitle">
          <template v-if="entry.camera">
            <dt>镜头</dt>
            <dd>{{ entry.camera }}</dd>
          </template>
          <template v-if="entry.narration">
            <dt>旁白 / 台词</dt>
            <dd>{{ entry.narration }}</dd>
          </template>
          <template v-if="entry.subtitle">
            <dt>字幕</dt>
            <dd>{{ entry.subtitle }}</dd>
          </template>
        </dl>
      </article>
    </div>
  </section>
</template>
<script setup lang="ts">
import {computed} from 'vue';
import {IconFileText, IconFocusCentered} from '@tabler/icons-vue';
import type {CanvasNode} from '../canvasModel';
import {specOf} from '../nodeSpecs';

const props = defineProps<{ name: string; projectName: string; nodes: CanvasNode[] }>();
defineEmits<{ focus: [id: string] }>();
const entries = computed(() => props.nodes.filter(node => node.type !== 'canvasGroup')
    .slice().sort((a, b) => a.position.y - b.position.y || a.position.x - b.position.x)
    .map(node => ({
      id: node.id, title: node.data.label || '未命名节点', kind: specOf(node.type)?.label || '文字',
      text: node.data.script || node.data.text || node.data.prompt || node.data.sourcePrompt || '',
      camera: node.data.camera, narration: node.data.narration, subtitle: node.data.subtitle || node.data.screenText
    }))
    .filter(entry => entry.text || entry.camera || entry.narration || entry.subtitle));
</script>
<style scoped>
.canvasDocument {
  position: absolute;
  inset: 0;
  overflow: auto;
  padding: 90px 24px 70px;
  color: var(--h3-text);
  background: var(--h3-bg-canvas)
}

.documentPage {
  max-width: 760px;
  margin: 0 auto
}

.documentPage > header {
  margin-bottom: 36px;
  padding-bottom: 24px;
  border-bottom: 1px solid var(--h3-border)
}

.documentPage small {
  color: var(--h3-text-muted);
  font-size: 11px
}

.documentPage h1 {
  margin: 10px 0;
  font-size: 28px;
  font-weight: 600
}

.documentPage header p {
  color: var(--h3-text-muted);
  font-size: 12px
}

.documentPage article {
  margin-bottom: 18px;
  padding: 22px;
  border: 1px solid var(--h3-border);
  border-radius: 14px;
  background: var(--h3-surface)
}

.documentHeading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px
}

.documentHeading h2 {
  margin: 5px 0 0;
  font-size: 15px;
  font-weight: 600
}

.documentHeading button {
  display: grid;
  place-items: center;
  flex-shrink: 0;
  width: 30px;
  height: 30px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--h3-text-muted);
  cursor: pointer
}

.documentHeading button:hover {
  background: #ffffff0b;
  color: var(--h3-accent)
}

.documentPage article > p, .documentPage dd {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  line-height: 1.85;
  font-size: 13px
}

.documentPage dl {
  display: grid;
  grid-template-columns:85px 1fr;
  gap: 8px;
  margin: 18px 0 0;
  padding-top: 16px;
  border-top: 1px solid var(--h3-border)
}

.documentPage dt {
  color: var(--h3-text-secondary);
  font-size: 12px;
  line-height: 1.85
}

.documentPage dd {
  margin: 0
}

.documentEmpty {
  display: grid;
  justify-items: center;
  padding: 80px 16px;
  color: var(--h3-text-muted)
}

.documentEmpty p {
  font-size: 15px
}

.documentEmpty span {
  font-size: 12px
}
</style>
