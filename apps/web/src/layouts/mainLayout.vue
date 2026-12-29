<template>
  <div class="homeLayout"
       :class="{ sidebarCollapsed, sidebarAnimated, sidebarOverlay: narrowScreen && !sidebarCollapsed }">
    <button v-if="narrowScreen && !sidebarCollapsed" class="sidebarBackdrop" type="button" aria-label="收起侧栏"
            @click="narrowExpanded = false"/>
    <aside id="homeSidebar" class="homeSidebar" aria-label="主侧栏">
      <div>
        <div class="sidebarHeader">
          <div class="brandLockup">
            <img class="brandIcon" src="/brand.png" alt="XiaoF"/>
            <span class="brandText"><strong>XiaoF</strong><small>By Lenovo AI Edge</small></span>
          </div>
          <button class="sidebarToggle" type="button" :disabled="!sidebarReady"
                  :aria-label="sidebarCollapsed ? '展开侧栏' : '收起侧栏'"
                  :title="sidebarCollapsed ? '展开侧栏' : '收起侧栏'" :aria-expanded="!sidebarCollapsed"
                  aria-controls="homeSidebar" @click="toggleSidebar">
            <IconLayoutSidebarLeftExpand v-if="sidebarCollapsed" :size="18" aria-hidden="true"/>
            <IconLayoutSidebarLeftCollapse v-else :size="18" aria-hidden="true"/>
          </button>
        </div>
        <nav class="mainNav" aria-label="主导航">
          <el-tooltip v-for="item in navigationItems" :key="item.id" :content="item.label" placement="right"
                      :disabled="!sidebarCollapsed" :show-after="200">
            <button class="navItem" :class="{ active: section === item.id }" type="button" :aria-label="item.label"
                    :aria-current="section === item.id ? 'page' : undefined" @click="showSection(item.id)">
              <component :is="item.icon" class="navGlyph" :size="19" :stroke-width="1.7" aria-hidden="true"/>
              <span class="navLabel">{{ item.label }}</span><span v-if="item.count !== undefined"
                                                                  class="navCount">{{ item.count }}</span>
            </button>
          </el-tooltip>
        </nav>
      </div>
      <div class="sidebarBottom">
        <div class="workspaceStatus" :title="saveDirectory || '未选择工作目录'"
             :aria-label="saveDirectory || '未选择工作目录'">
          <span class="connectionDot" :class="{ inactive: !saveDirectory }"/>
          <span class="workspaceName" :title="saveDirectory || '未选择工作目录'">{{
              saveDirectory ? saveDirectory.split(/[\\/]/).filter(Boolean).at(-1) || saveDirectory : "未选择工作目录"
            }}</span>
          <span class="versionLabel">H3</span>
        </div>
        <div ref="moreMenuRef" class="moreMenuContainer">
          <div v-if="moreOpen" class="moreMenu" role="menu">
            <button type="button" role="menuitem" @click="openSettings('text')">
              <IconSettings :size="15"/>
              设置
            </button>
          </div>
          <button class="moreButton" type="button" aria-label="更多" title="更多" :aria-expanded="moreOpen"
                  @click.stop="moreOpen = !moreOpen">
            <IconDots :size="18"/>
            <span class="navLabel">更多</span>
          </button>
        </div>
      </div>
    </aside>

    <main class="homeMain">
      <header class="homeTopbar">
        <span class="workspaceHeader">{{ sectionLabel }}</span>
        <div class="topbarActions">
          <generationTaskButton/>
          <span class="localBadge"><i/> 本地运行</span>
        </div>
      </header>

      <homePage v-show="section === 'studio'"/>
      <router-view v-slot="{ Component }">
        <component :is="Component" v-if="active && section !== 'studio'"/>
      </router-view>


      <footer v-if="section !== 'assets'" class="homeFooter">
        <span>XIAOF STUDIO</span><span>创作由你掌控 · 流程在画布中展开</span></footer>
    </main>

    <workspacePicker
        ref="pickerRef"
        v-model="pickerVisible"
        :initial-path="saveDirectory"
        :title="pickerTitle"
        @select="onPickerSelect"/>
    <newProjectDialog
        v-model="createVisible"
        :save-directory="saveDirectory"
        :workspace-updating="workspaceUpdating"
        :initial-name="createNameHint"
        @change-location="openPicker('workspace')"
        @created="onProjectCreated"/>
  </div>
</template>
<script setup lang="ts">
import {provide} from "vue";
import homePage from "../pages/home/index.vue";
import {mainContextKey} from "./mainContext";
import {useCreationWorkspace} from "../stores/creationWorkspace";

const props = defineProps<{ active: boolean }>();
const emit = defineEmits<import("../stores/creationWorkspace").WorkspaceEvents>();
const context = useCreationWorkspace(props, emit);
provide(mainContextKey, context);
const {
  ref,
  IconDots,
  IconLayoutSidebarLeftCollapse,
  IconLayoutSidebarLeftExpand,
  IconSettings,
  workspacePicker,
  newProjectDialog,
  generationTaskButton,
  router,
  section,
  showSection,
  navigationItems,
  narrowScreen,
  narrowExpanded,
  sidebarReady,
  sidebarAnimated,
  sidebarCollapsed,
  toggleSidebar,
  workspace,
  saveDirectory,
  workspaceUpdating,
  pickerVisible,
  createVisible,
  createNameHint,
  pickerRef,
  moreMenuRef,
  moreOpen,
  pickerTitle,
  sectionLabel,
  openSettings,
  openPicker,
  onPickerSelect,
  onProjectCreated,
  flushAttachments,
  completeVideoCreation
} = context;
defineExpose({flushAttachments, completeVideoCreation});
</script>
<style scoped src="../styles/main.css"></style>
