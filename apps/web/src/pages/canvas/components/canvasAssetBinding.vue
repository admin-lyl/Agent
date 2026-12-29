<template>
  <details v-if="ctx?.state.value" class="canvasAssets nodrag nopan nowheel" @pointerdown.stop @wheel.stop>
    <summary>镜头素材 · {{ binding.assetIds.length }} 项<span v-if="data.assetNeedsUpdate"> · 待更新</span></summary>
    <p v-if="!assets.length">先在创作助手中建立人物、造型、场景或商品，再在这里选择本镜素材。</p>
    <div v-for="character in characters" :key="character.id" class="character">
      <label>{{ character.title }}
        <select :value="chosenLook(character.id)" :disabled="disabled" :aria-label="character.title+'的普通镜头造型'"
                @change="setLook(character.id,($event.target as HTMLSelectElement).value)">
          <option value="">本镜不使用</option>
          <option value="__identity">仅人物主参考</option>
          <option v-for="look in looksFor(character.id)" :key="look.id" :value="look.id">{{
              look.title
            }}{{ look.storyPhase ? ' · ' + look.storyPhase : '' }}
          </option>
        </select>
      </label>
      <label v-for="view in viewsFor(chosenLook(character.id))" :key="view.id" class="check"><input type="checkbox"
                                                                                                    :checked="binding.assetIds.includes(view.id)"
                                                                                                    :disabled="disabled"
                                                                                                    @change="toggleView(character.id,view.id)"/>{{
          view.title
        }}</label>
    </div>
    <label v-for="asset in otherAssets" :key="asset.id" class="check"><input type="checkbox"
                                                                             :checked="binding.assetIds.includes(asset.id)"
                                                                             :disabled="disabled"
                                                                             @change="toggleAsset(asset.id)"/>{{
        asset.title
      }}</label>
    <div v-if="selectedAssets.length" class="selectedAssets">
      <button v-for="asset in selectedAssets" :key="asset.id" type="button"
              @click="ctx?.focus(agentNodeId('asset',asset.id))">{{ asset.title }} ↗
      </button>
    </div>
    <p v-for="issue in data.assetBindingIssues || []" :key="issue" class="issue">{{ issue }}</p>
    <button v-if="isShot" type="button" :disabled="disabled" @click="actions?.prepareShotImage?.(id)">准备 /
      定位本镜分镜图
    </button>
    <small>人物、造型和视图先参与分镜图生成；视频使用本镜采用的分镜图作首帧。旧结果保留。</small>
  </details>
</template>
<script setup lang="ts">
import {computed, inject} from 'vue';
import {useVueFlow} from '@vue-flow/core';
import {agentNodeId, agentRunning} from '@h3-video/shared/agentProject';
import {assetAncestors, assetBelongsTo} from '@h3-video/shared/assetWorkflow';
import {nodeAssetBinding, type CanvasAssetBinding} from '@h3-video/shared/canvasAssets';
import {agentContextKey} from '../agent/agentContext';
import {canvasNodeActionsKey} from '../canvasContext';
import type {H3NodeData} from '../nodeSpecs';

const props = defineProps<{ id: string; data: H3NodeData; running?: boolean }>();
const ctx = inject(agentContextKey), actions = inject(canvasNodeActionsKey), flow = useVueFlow();
const assets = computed(() => ctx?.state.value?.artifacts.assets || []);
const binding = computed(() => nodeAssetBinding(flow.getNodes.value, props.id));
const disabled = computed(() => !!props.running || !!props.data.locked || !!ctx?.busy.value || agentRunning(ctx?.state.value));
const isShot = computed(() => ['storyboardShot', 'videoGeneration'].includes(flow.findNode(props.id)?.type || ''));
const characters = computed(() => assets.value.filter(asset => asset.kind === 'character'));
const otherAssets = computed(() => assets.value.filter(asset => !['character', 'look'].includes(asset.kind) && !assetAncestors(assets.value, asset).some(parent => parent.kind === 'character')));
const selectedAssets = computed(() => assets.value.filter(asset => binding.value.assetIds.includes(asset.id)));
const looksFor = (id: string) => assets.value.filter(asset => asset.kind === 'look' && asset.parentId === id);
const viewsFor = (id: string) => assets.value.filter(asset => asset.kind === 'view' && assetBelongsTo(assets.value, asset.id, id));
const chosenLook = (id: string) => binding.value.characterLooks?.find(item => item.characterId === id)?.lookId || (binding.value.assetIds.includes(id) ? '__identity' : '');

async function save(next: CanvasAssetBinding) {
  await ctx?.command('canvas-bindings', {nodeId: props.data.assetBindingSourceNodeId || props.id, binding: next});
}

function setLook(characterId: string, lookId: string) {
  const assetIds = binding.value.assetIds.filter(id => !assetBelongsTo(assets.value, id, characterId));
  const characterLooks = (binding.value.characterLooks || []).filter(item => item.characterId !== characterId);
  if (lookId) {
    assetIds.push(characterId);
    if (lookId !== '__identity') {
      assetIds.push(lookId);
      characterLooks.push({characterId, lookId, viewIds: []});
    }
  }
  void save({assetIds, characterLooks});
}

function toggleView(characterId: string, viewId: string) {
  const selected = binding.value.assetIds.includes(viewId);
  const assetIds = selected ? binding.value.assetIds.filter(id => id !== viewId) : [...binding.value.assetIds, viewId];
  const characterLooks = (binding.value.characterLooks || []).map(item => item.characterId === characterId ? {
    ...item,
    viewIds: selected ? item.viewIds?.filter(id => id !== viewId) : [...(item.viewIds || []), viewId]
  } : item);
  void save({assetIds, characterLooks});
}

function toggleAsset(id: string) {
  void save({
    ...binding.value,
    assetIds: binding.value.assetIds.includes(id) ? binding.value.assetIds.filter(item => item !== id) : [...binding.value.assetIds, id]
  });
}
</script>
<style scoped>
.canvasAssets {
  padding: 8px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 7px;
  font-size: 11px;
  color: var(--el-text-color-secondary)
}

summary {
  cursor: pointer;
  color: var(--el-text-color-primary)
}

.character, label {
  display: grid;
  gap: 5px;
  margin-top: 8px
}

.check {
  display: flex;
  align-items: center;
  gap: 6px
}

select {
  max-width: 100%;
  padding: 5px;
  border: 1px solid var(--el-border-color);
  border-radius: 5px;
  background: var(--el-fill-color);
  color: var(--el-text-color-primary);
  font: inherit
}

button {
  margin: 6px 5px 0 0;
  padding: 4px 6px;
  border: 1px solid var(--el-border-color);
  border-radius: 5px;
  background: var(--el-fill-color-light);
  color: var(--el-color-primary);
  font: inherit;
  cursor: pointer
}

button:disabled {
  opacity: .5;
  cursor: default
}

small {
  display: block;
  margin-top: 7px;
  line-height: 1.5
}

.issue {
  color: var(--el-color-warning);
  line-height: 1.5
}

.selectedAssets {
  display: flex;
  flex-wrap: wrap
}

p {
  line-height: 1.6
}
</style>
