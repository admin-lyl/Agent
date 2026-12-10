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
    @click="onMiniMapClick" />
  <Panel class="canvasControlsPanel" position="bottom-left">
    <el-card class="canvasControlsCard" shadow="never" :body-style="{ padding: '2px 4px' }">
      <div class="canvasControls">
        <el-tooltip content="整理画布" placement="top" :show-arrow="false" :hide-after="0">
          <el-button class="toolButton" text aria-label="整理画布" @click="emit('arrange')">
            <IconSitemap :size="18" />
          </el-button>
        </el-tooltip>
        <el-tooltip :content="showMap ? '隐藏地图' : '显示地图'" placement="top" :show-arrow="false" :hide-after="0">
          <el-button class="toolButton" text :type="showMap ? 'primary' : 'default'" :aria-pressed="showMap" aria-label="显示或隐藏地图" @click="showMap = !showMap">
            <IconMap :size="18" />
          </el-button>
        </el-tooltip>
        <el-tooltip :content="snapEnabled ? '关闭网格吸附' : '开启网格吸附'" placement="top" :show-arrow="false" :hide-after="0">
          <el-button class="toolButton" text :type="snapEnabled ? 'primary' : 'default'" :aria-pressed="snapEnabled" aria-label="网格吸附" @click="snapEnabled = !snapEnabled">
            <IconMagnet :size="18" />
          </el-button>
        </el-tooltip>
        <el-tooltip :content="showEdges ? '隐藏连线' : '显示连线'" placement="top" :show-arrow="false" :hide-after="0">
          <el-button class="toolButton" text :type="showEdges ? 'primary' : 'default'" :aria-pressed="showEdges" aria-label="显示或隐藏连线" @click="showEdges = !showEdges">
            <IconArrowGuide :size="18" />
          </el-button>
        </el-tooltip>
        <el-tooltip content="适应视图" placement="top" :show-arrow="false" :hide-after="0">
          <el-button class="toolButton" text aria-label="适应视图" @click="flow.fitView({ padding: 0.18, duration: 250 })">
            <IconFocusCentered :size="18" />
          </el-button>
        </el-tooltip>
        <el-popover v-model:visible="zoomMenuVisible" trigger="click" placement="top-start" :width="150" :show-arrow="false" popper-class="canvasToolPopover">
          <template #reference>
            <el-button class="toolButton zoomButton" text :aria-label="`缩放 ${zoomPercent}%`">{{ zoomPercent }}%</el-button>
          </template>
          <div class="zoomMenu">
            <el-input-number
              :model-value="zoomPercent"
              :min="10"
              :max="400"
              :controls="false"
              size="small"
              aria-label="缩放百分比"
              @change="applyZoom" />
            <el-button text @click="flow.zoomIn()">放大</el-button>
            <el-button text @click="flow.zoomOut()">缩小</el-button>
            <el-button text @click="flow.fitView({ padding: 0.18, duration: 250 })">适合屏幕</el-button>
          </div>
        </el-popover>
        <span class="toolDivider" aria-hidden="true" />
        <el-tooltip content="移动工具（按住 Ctrl + 左键临时平移）" placement="top" :show-arrow="false" :hide-after="0">
          <el-button class="toolButton" text :type="tool === 'move' ? 'primary' : 'default'" :aria-pressed="tool === 'move'" aria-label="移动工具" @click="tool = 'move'">
            <IconPointer :size="18" />
          </el-button>
        </el-tooltip>
        <el-tooltip content="抓手平移" placement="top" :show-arrow="false" :hide-after="0">
          <el-button class="toolButton" text :type="tool === 'hand' ? 'primary' : 'default'" :aria-pressed="tool === 'hand'" aria-label="抓手平移" @click="tool = 'hand'">
            <IconHandMove :size="18" />
          </el-button>
        </el-tooltip>
        <el-tooltip content="框选工具" placement="top" :show-arrow="false" :hide-after="0">
          <el-button class="toolButton" text :type="tool === 'select' ? 'primary' : 'default'" :aria-pressed="tool === 'select'" aria-label="框选工具" @click="tool = 'select'">
            <IconMarquee :size="18" />
          </el-button>
        </el-tooltip>
        <span class="toolDivider" aria-hidden="true" />
        <el-tooltip content="搜索画布节点（Ctrl+F）" placement="top" :show-arrow="false" :hide-after="0">
          <el-button class="toolButton" text aria-label="搜索画布节点" @click="emit('search')">
            <IconSearch :size="18" />
          </el-button>
        </el-tooltip>
        <el-tooltip content="上传素材" placement="top" :show-arrow="false" :hide-after="0">
          <el-button class="toolButton" text aria-label="上传素材" @click="emit('upload')">
            <IconUpload :size="18" />
          </el-button>
        </el-tooltip>
      </div>
    </el-card>
  </Panel>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import { Panel, useVueFlow } from "@vue-flow/core";
import { MiniMap } from "@vue-flow/minimap";
import {
  IconArrowGuide,
  IconFocusCentered,
  IconHandMove,
  IconMap,
  IconMagnet,
  IconMarquee,
  IconPointer,
  IconSearch,
  IconSitemap,
  IconUpload,
} from "@tabler/icons-vue";

export type CanvasPointerTool = "move" | "hand" | "select";

const emit = defineEmits<{ arrange: []; search: []; upload: [] }>();
const tool = defineModel<CanvasPointerTool>("tool", { required: true });
const snapEnabled = defineModel<boolean>("snapEnabled", { required: true });
const showEdges = defineModel<boolean>("showEdges", { required: true });
const flow = useVueFlow();
const showMap = ref(false);
const zoomMenuVisible = ref(false);
const zoomPercent = computed(() => Math.round(flow.viewport.value.zoom * 100));

function applyZoom(value: number | undefined) {
  if (value !== undefined && Number.isFinite(value)) void flow.zoomTo(value / 100);
}

function onMiniMapClick({ position }: { position: { x: number; y: number } }) {
  void flow.setCenter(position.x, position.y, { zoom: flow.viewport.value.zoom, duration: 250 });
}
</script>

<style scoped>
.canvasControlsPanel {
  margin: 0 0 12px 12px;
}

.canvasMiniMap.vue-flow__minimap {
  bottom: 56px;
  margin-left: 12px;
  border: 1px solid var(--el-border-color);
  border-radius: var(--el-border-radius-base);
  background: var(--el-bg-color-overlay);
}

.canvasControlsCard {
  height: 34px;
  border-radius: var(--el-border-radius-base);
  background: var(--el-bg-color-overlay);
}

.canvasControls {
  display: flex;
  align-items: center;
  gap: 2px;
}

.toolButton {
  width: 28px;
  height: 28px;
  flex-shrink: 0;
  margin: 0;
  padding: 0;
  color: var(--el-text-color-regular);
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

@media (any-pointer: coarse) {
  .toolButton {
    width: 36px;
    height: 36px;
  }
  .canvasControlsCard {
    height: 42px;
  }
}
</style>
