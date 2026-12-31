<template>
  <MiniMap
      v-if="showMap"
      class="canvasMiniMap"
      position="bottom-left"
      :width="190"
      :pannable="true"
      :zoomable="true"
      node-color="var(--el-fill-color-dark)"
      mask-color="var(--el-mask-color-extra-light)"
      @click="onMiniMapClick"/>
  <Panel class="canvasViewControlsPanel" position="bottom-left" role="toolbar" aria-label="画布视图工具">
    <el-card class="canvasControlsCard" shadow="never" :body-style="{ padding: '2px 4px' }">
      <div class="canvasControls">
        <slot name="library"/>
        <el-tooltip content="整理画布" placement="top" :show-arrow="false" :hide-after="0">
          <el-button class="toolButton" text aria-label="整理画布" @click="emit('arrange')">
            <IconSitemap :size="18"/>
          </el-button>
        </el-tooltip>
        <el-tooltip content="整理为紧凑节点（可撤销）" placement="top" :show-arrow="false" :hide-after="0">
          <el-button class="toolButton" text aria-label="整理为紧凑节点" @click="emit('compact')">
            <IconArrowsMinimize :size="18"/>
          </el-button>
        </el-tooltip>
        <el-tooltip :content="showMap ? '隐藏地图' : '显示地图'" placement="top" :show-arrow="false" :hide-after="0">
          <el-button class="toolButton" text :type="showMap ? 'primary' : 'default'" :aria-pressed="showMap"
                     aria-label="显示或隐藏地图" @click="showMap = !showMap">
            <IconMap :size="18"/>
          </el-button>
        </el-tooltip>
        <el-tooltip :content="snapEnabled ? '关闭网格吸附' : '开启网格吸附'" placement="top" :show-arrow="false"
                    :hide-after="0">
          <el-button class="toolButton" text :type="snapEnabled ? 'primary' : 'default'" :aria-pressed="snapEnabled"
                     aria-label="网格吸附" @click="snapEnabled = !snapEnabled">
            <IconMagnet :size="18"/>
          </el-button>
        </el-tooltip>
        <el-tooltip :content="showEdges ? '隐藏连线' : '显示连线'" placement="top" :show-arrow="false" :hide-after="0">
          <el-button class="toolButton" text :type="showEdges ? 'primary' : 'default'" :aria-pressed="showEdges"
                     aria-label="显示或隐藏连线" @click="showEdges = !showEdges">
            <IconArrowGuide :size="18"/>
          </el-button>
        </el-tooltip>
        <el-tooltip content="适应视图" placement="top" :show-arrow="false" :hide-after="0">
          <el-button class="toolButton" text aria-label="适应视图"
                     @click="flow.fitView({ padding: 0.18, duration: 250 })">
            <IconFocusCentered :size="18"/>
          </el-button>
        </el-tooltip>
        <el-popover v-model:visible="zoomMenuVisible" trigger="click" placement="top-start" :width="150"
                    :show-arrow="false" popper-class="canvasToolPopover">
          <template #reference>
            <el-button class="toolButton zoomButton" text :aria-label="`缩放 ${zoomPercent}%`">{{
                zoomPercent
              }}%
            </el-button>
          </template>
          <div class="zoomMenu">
            <el-input-number
                :model-value="zoomPercent"
                :min="10"
                :max="400"
                :controls="false"
                size="small"
                aria-label="缩放百分比"
                @change="applyZoom"/>
            <el-button text @click="flow.zoomIn()">放大</el-button>
            <el-button text @click="flow.zoomOut()">缩小</el-button>
            <el-button text @click="flow.fitView({ padding: 0.18, duration: 250 })">适合屏幕</el-button>
          </div>
        </el-popover>
      </div>
    </el-card>
  </Panel>
  <Panel class="canvasControlsPanel" position="bottom-center" role="toolbar" aria-label="画布工具栏">
    <el-card class="canvasControlsCard" shadow="never" :body-style="{ padding: '3px 4px' }">
      <div class="canvasControls">
        <el-tooltip content="添加节点" placement="top" :show-arrow="false" :hide-after="0">
          <el-button class="toolButton addButton" text aria-label="添加节点" @click="emit('add', $event)">
            <IconPlus :size="22"/>
          </el-button>
        </el-tooltip>
        <el-tooltip content="移动工具（按住 Ctrl + 左键临时平移）" placement="top" :show-arrow="false" :hide-after="0">
          <el-button class="toolButton" text :type="tool === 'move' ? 'primary' : 'default'"
                     :aria-pressed="tool === 'move'" aria-label="移动工具" @click="tool = 'move'">
            <IconPointer :size="18"/>
          </el-button>
        </el-tooltip>
        <el-tooltip content="抓手平移" placement="top" :show-arrow="false" :hide-after="0">
          <el-button class="toolButton" text :type="tool === 'hand' ? 'primary' : 'default'"
                     :aria-pressed="tool === 'hand'" aria-label="抓手平移" @click="tool = 'hand'">
            <IconHandMove :size="18"/>
          </el-button>
        </el-tooltip>
        <el-tooltip content="框选工具" placement="top" :show-arrow="false" :hide-after="0">
          <el-button class="toolButton" text :type="tool === 'select' ? 'primary' : 'default'"
                     :aria-pressed="tool === 'select'" aria-label="框选工具" @click="tool = 'select'">
            <IconMarquee :size="18"/>
          </el-button>
        </el-tooltip>
        <span class="toolDivider" aria-hidden="true"/>
        <el-tooltip content="搜索画布节点（Ctrl+F）" placement="top" :show-arrow="false" :hide-after="0">
          <el-button class="toolButton" text aria-label="搜索画布节点" @click="emit('search')">
            <IconSearch :size="18"/>
          </el-button>
        </el-tooltip>
        <el-tooltip content="上传素材" placement="top" :show-arrow="false" :hide-after="0">
          <el-button class="toolButton" text aria-label="上传素材" @click="emit('upload')">
            <IconUpload :size="18"/>
          </el-button>
        </el-tooltip>
        <span v-if="$slots.actions" class="toolDivider" aria-hidden="true"/>
        <slot name="actions"/>
      </div>
    </el-card>
    <slot name="assistant"/>
  </Panel>
</template>

<script setup lang="ts">
import {computed, ref} from "vue";
import {Panel, useVueFlow} from "@vue-flow/core";
import {MiniMap} from "@vue-flow/minimap";
import {
  IconArrowGuide,
  IconArrowsMinimize,
  IconFocusCentered,
  IconHandMove,
  IconMap,
  IconMagnet,
  IconMarquee,
  IconPointer,
  IconPlus,
  IconSearch,
  IconSitemap,
  IconUpload,
} from "@tabler/icons-vue";

export type CanvasPointerTool = "move" | "hand" | "select";

const emit = defineEmits<{ arrange: []; compact: []; search: []; upload: []; add: [event: MouseEvent] }>();
const tool = defineModel<CanvasPointerTool>("tool", {required: true});
const snapEnabled = defineModel<boolean>("snapEnabled", {required: true});
const showEdges = defineModel<boolean>("showEdges", {required: true});
const flow = useVueFlow();
const showMap = ref(false);
const zoomMenuVisible = ref(false);
const zoomPercent = computed(() => Math.round(flow.viewport.value.zoom * 100));

function applyZoom(value: number | undefined) {
  if (value !== undefined && Number.isFinite(value)) void flow.zoomTo(value / 100);
}

function onMiniMapClick({position}: { position: { x: number; y: number } }) {
  void flow.setCenter(position.x, position.y, {zoom: flow.viewport.value.zoom, duration: 250});
}
</script>

<style scoped>
.canvasControlsPanel {
  display: flex;
  align-items: center;
  max-width: calc(100% - 108px);
  margin: 0 0 12px;
}

.canvasViewControlsPanel {
  max-width: calc(100% - 24px);
  margin: 0 0 14px 14px;
}

.canvasMiniMap.vue-flow__minimap {
  bottom: 56px;
  margin-left: 12px;
  border: 1px solid var(--el-border-color);
  border-radius: 12px;
  background: var(--el-bg-color-overlay);
}

.canvasControlsCard {
  width: max-content;
  max-width: 100%;
  min-height: 34px;
  border: 1px solid var(--h3-border);
  border-radius: 12px;
  background: var(--h3-surface);
  box-shadow: 0 3px 14px #0003;
}

.canvasControlsCard :deep(.el-card__body) {
  overflow-x: auto;
  scrollbar-width: thin;
}

.canvasControls {
  display: flex;
  width: max-content;
  align-items: center;
  gap: 2px;
}

.toolButton,
.canvasControls :deep(.toolButton) {
  width: 28px;
  height: 28px;
  flex-shrink: 0;
  margin: 0;
  padding: 0;
  color: var(--el-text-color-regular);
  border-radius: 8px;
}

.canvasControls :deep(.toolButton[aria-pressed="true"]) {
  color: var(--canvas-accent, var(--h3-accent));
  background: color-mix(in srgb, var(--h3-accent) 7%, transparent);
}

.canvasControls .addButton {
  color: var(--h3-accent-ink);
  background: var(--h3-accent);
}

.canvasControls .addButton:hover {
  color: var(--h3-accent-ink);
  background: var(--h3-accent-hover);
}

.canvasControls :deep(.toolButton .el-icon) {
  font-size: 18px;
}

.toolButton.zoomButton {
  width: auto;
  min-width: 46px;
  padding: 0 4px;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.toolDivider {
  width: 1px;
  height: 16px;
  flex-shrink: 0;
  margin: 0 3px;
  background: var(--el-border-color-lighter);
}

.zoomMenu {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.zoomMenu :deep(.el-input-number) {
  width: 100%;
}

@media (max-width: 960px) {
  .canvasViewControlsPanel {
    bottom: 52px;
  }

  .canvasMiniMap.vue-flow__minimap {
    bottom: 108px;
  }
}

@media (any-pointer: coarse) {
  .toolButton,
  .canvasControls :deep(.toolButton) {
    width: 36px;
    height: 36px;
  }

  .canvasControlsCard {
    min-height: 42px;
  }
}
</style>
