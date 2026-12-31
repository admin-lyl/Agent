<template>
  <div class="studioPage">
    <section class="heroSection">
      <h1>{{ creationCopy.headline }}</h1>
      <p class="heroCopy">{{ creationCopy.description }}</p>
      <div class="creationEntryTabs" :class="{ canvasSelected: creationEntry === 'canvas' }" role="tablist"
           aria-label="创作方式" @keydown="onEntryKeydown">
        <span class="creationEntryIndicator" aria-hidden="true"/>
        <button id="conversation-entry-tab" role="tab" type="button" :aria-selected="creationEntry === 'conversation'"
                aria-controls="conversation-entry-panel" :tabindex="creationEntry === 'conversation' ? 0 : -1"
                :disabled="creating || !entryReady" @click="selectCreationEntry('conversation')">对话创作
        </button>
        <button id="canvas-entry-tab" role="tab" type="button" :aria-selected="creationEntry === 'canvas'"
                aria-controls="canvas-entry-panel" :tabindex="creationEntry === 'canvas' ? 0 : -1"
                :disabled="creating || !entryReady" @click="selectCreationEntry('canvas')">画布创作
        </button>
      </div>
      <div v-if="creationEntry === 'canvas'" id="canvas-entry-panel" role="tabpanel" aria-labelledby="canvas-entry-tab">
        <canvasCreationCard :directory="canvasCreation?.directory || saveDirectory" :busy="creating"
                            :pending="!!canvasCreation"
                            :disabled="!entryReady || !workspace || workspaceUpdating || !!pickerRef?.busy"
                            @create="startCanvasCreation" @choose-directory="openPicker('workspace')"/>
        <p v-if="canvasError" class="errorMessage" role="alert">{{ canvasError }}</p>
      </div>
      <form v-show="creationEntry === 'conversation'" id="conversation-entry-panel" role="tabpanel"
            aria-labelledby="conversation-entry-tab" class="promptComposer" :class="{ draggingAttachments }"
            @submit.prevent="startCreating" @click="focusComposer" @dragenter="dragAttachments"
            @dragover="dragAttachments" @dragleave="leaveAttachments" @drop="dropAttachments">
        <div v-if="draggingAttachments" class="attachmentDropOverlay">松开添加图片或文本附件</div>
        <creationAttachments ref="attachmentsRef" v-model="attachments" v-model:use-images="useAttachmentImages" compact
                             :disabled="creating || !!imageCreation || !!agentCreation || !studioReadyState"
                             @busy="attachmentsBusy = $event"/>
        <textarea
            ref="promptEl"
            v-model="prompt"
            :class="{ withAttachments: attachments.length || attachmentsBusy }"
            :placeholder="creationCopy.placeholder"
            :aria-label="generationType === 'agent' ? 'Agent 创作需求' : generationType === 'image' ? '图片创作描述' : '视频创作描述'"
            :disabled="creating || !!imageCreation || !!agentCreation"
            :maxlength="generationType === 'video' ? 100000 : 12000"
            @keydown.enter.exact.prevent="startCreating" @paste="attachmentsRef?.paste($event)"/>
        <p v-if="attachmentModelError" class="attachmentModelHint" role="status">{{
            attachmentModelError
          }}；可关闭「使用图片参考」，仅保存图片素材。</p>
        <optimizationSettings v-if="optimizationSettingsOpen" v-model="optimizationOptions"
                              :disabled="creating || !!imageCreation || !!agentCreation"
                              @close="optimizationSettingsOpen = false"/>
        <div v-if="optimizationError" class="optimizationError" role="alert">{{ optimizationError }}</div>
        <div v-if="suggestion" class="promptSuggestion">
          <small>由 {{ suggestion.modelName }} 优化<span
              v-if="suggestionStale"> · 内容或设置已变化，请重新优化</span></small>
          <div v-if="suggestion.optimization" class="optimizationProfile">
            {{
              suggestion.optimization.source === 'manual' ? '手动分类' : suggestion.optimization.source === 'mixed' ? '本次分类' : '自动识别'
            }}：
            {{ purposeLabels[suggestion.optimization.profile.purpose] }} ·
            {{ suggestion.optimization.profile.subjects.map(id => subjectLabels[id]).join('／') }} ·
            {{ styleLabels[suggestion.optimization.profile.style] }}
          </div>
          <p>{{ suggestion.prompt }}</p>
          <ul v-if="suggestion.optimization" class="optimizationSummary" aria-label="修改摘要">
            <li v-for="(item, index) in suggestion.optimization.summary" :key="index">{{ item }}</li>
          </ul>
          <button type="button" :disabled="suggestionStale || creating || !!imageCreation || !!agentCreation"
                  @click="adoptSuggestion">采用并编辑
          </button>
          <button type="button" @click="discardOptimization">保留原文</button>
          <button v-if="suggestion.optimization" type="button"
                  :disabled="creating || !!imageCreation || !!agentCreation" @click="adjustOptimizationProfile">调整分类
          </button>
        </div>
        <div class="promptFooter">
          <div class="promptTools">
            <button class="attachmentButton" type="button" aria-label="添加附件" title="添加文件或文件夹"
                    :disabled="creating || !!imageCreation || !!agentCreation || !studioReadyState"
                    @click="attachmentsRef?.open($event)">
              <IconPaperclip :size="17"/>
            </button>
            <div class="workspaceControl" :class="{ selected: !!saveDirectory }">
              <button class="workspaceChip" type="button" :title="saveDirectory || '选择工作目录'"
                      aria-label="选择工作目录" :disabled="creating || workspaceUpdating || pickerRef?.busy"
                      @click="openPicker('workspace')">
                <IconFolder :size="15" aria-hidden="true"/>
                <span>{{
                    saveDirectory ? saveDirectory.split(/[\\/]/).filter(Boolean).at(-1) || saveDirectory : "选择工作目录"
                  }}</span>
              </button>
              <button v-if="saveDirectory" class="workspaceClear" type="button" title="关闭当前工作目录"
                      aria-label="关闭当前工作目录" :disabled="creating || workspaceUpdating || pickerRef?.busy"
                      @click.stop="selectSaveDirectory('')">
                <IconX :size="13" aria-hidden="true"/>
              </button>
            </div>
            <div class="optimizationActions">
              <button type="button" :title="creationCopy.optimizationHint"
                      :disabled="optimizing || creating || !!imageCreation || !!agentCreation || attachmentsBusy || !prompt.trim()"
                      @click="optimizeDescription">{{ optimizing ? '正在优化…' : '✦ 优化描述' }}
              </button>
              <button type="button" :aria-expanded="optimizationSettingsOpen"
                      @click="optimizationSettingsOpen = !optimizationSettingsOpen">优化设置
              </button>
              <button v-if="originalPrompt" type="button" :disabled="creating || !!imageCreation || !!agentCreation"
                      @click="restoreOriginalPrompt">还原优化前描述
              </button>
            </div>
          </div>
          <div class="promptActions">
            <agentSettingsControl v-if="generationType === 'agent'" v-model="agentSettings" :disabled="creating"
                                  @manage="workspaceEmit('open-settings', 'text')"/>
            <el-popover
                v-else
                ref="modelPopoverRef"
                :teleported="false"
                placement="top-start"
                :width="304"
                :offset="10"
                trigger="click"
                popper-class="modelPopover">
              <template #reference>
                <button type="button" class="modelPill" :title="scriptModelTitle">
                  <span class="modelDot" :class="{ remote: scriptModelIsRemote }"/>
                  <span class="modelPillText">{{ generationType === 'image' ? '文本' : '脚本' }} · {{
                      scriptModelLabel
                    }}</span>
                  <IconChevronDown :size="12" aria-hidden="true"/>
                </button>
              </template>
              <div class="modelPanel">
                <div class="modelPanelHead">
                  <strong>文本模型</strong>
                  <p>{{
                      generationType === 'image' ? '优化描述直接使用这里选中的大模型，生图模型在图片参数中选择。' : '用于优化视频描述、规划分镜与镜头脚本，不影响视频生成模型。'
                    }}</p>
                </div>
                <div class="modelList" role="radiogroup" aria-label="脚本模型">
                  <button
                      v-for="item in scriptChoices"
                      :key="item.value"
                      type="button"
                      role="radio"
                      :aria-checked="textChoice === item.value"
                      class="modelOption"
                      :class="{ active: textChoice === item.value }"
                      :title="item.full"
                      @click="pickScriptModel(item.value)">
                        <span class="optionText">
                          <span class="optionName">{{ item.label }}</span>
                          <span class="optionTag">{{ item.tag }}</span>
                        </span>
                    <span v-if="textChoice === item.value" class="optionCheck" aria-hidden="true">✓</span>
                  </button>
                </div>
                <div v-if="!scriptChoices.length" class="modelEmpty">还没有可用的文本模型，先去「设置」里添加。</div>
                <p class="modelPanelFoot">只对这次创建生效，不会改动设置里的默认模型。</p>
              </div>
            </el-popover>
            <imageSettings v-if="generationType === 'image'" v-model:model-id="imageModelId"
                           v-model:params="imageParams" :models="imageModels" :saved-params="paramsByModel"
                           :disabled="creating || !!imageCreation || !!agentCreation"/>
            <videoResolutionSettings v-if="generationType === 'video'" v-model="videoResolution"
                                     :disabled="creating || !!imageCreation || !!agentCreation"/>
            <el-dropdown
                trigger="click"
                placement="top-start"
                :show-arrow="false"
                :disabled="creating || !!imageCreation || !!agentCreation"
                popper-class="creationModeDropdown"
                @visible-change="creationModeOpen = $event"
                @command="selectGenerationType">
              <button class="creationModeButton" :class="{ 'is-open': creationModeOpen }" type="button"
                      aria-label="创作模式" :disabled="creating || !!imageCreation || !!agentCreation">
                <component
                    :is="generationType === 'agent' ? IconWand : generationType === 'image' ? IconPhoto : IconMovie"
                    :size="16" :stroke-width="1.7" aria-hidden="true"/>
                <span>{{ modeLabel }}</span>
                <IconChevronDown class="creationModeChevron" :size="12" aria-hidden="true"/>
              </button>
              <template #dropdown>
                <el-dropdown-menu aria-label="创作模式">
                  <li class="creationModeHeading" role="presentation">创作模式</li>
                  <el-dropdown-item command="video" class="creationModeOption"
                                    :class="{ selected: generationType === 'video' }" role="menuitemradio"
                                    :aria-checked="generationType === 'video'">
                    <IconMovie :size="18" :stroke-width="1.7" aria-hidden="true"/>
                    <span>视频生成</span>
                    <IconCheck v-if="generationType === 'video'" class="creationModeCheck" :size="15"
                               aria-hidden="true"/>
                  </el-dropdown-item>
                  <el-dropdown-item command="image" class="creationModeOption"
                                    :class="{ selected: generationType === 'image' }" role="menuitemradio"
                                    :aria-checked="generationType === 'image'">
                    <IconPhoto :size="18" :stroke-width="1.7" aria-hidden="true"/>
                    <span>图片生成</span>
                    <IconCheck v-if="generationType === 'image'" class="creationModeCheck" :size="15"
                               aria-hidden="true"/>
                  </el-dropdown-item>
                  <el-dropdown-item command="agent" class="creationModeOption"
                                    :class="{selected:generationType==='agent'}" role="menuitemradio"
                                    :aria-checked="generationType==='agent'">
                    <IconWand :size="18"/>
                    <span>Agent 模式</span>
                    <IconCheck v-if="generationType==='agent'" class="creationModeCheck" :size="15"/>
                  </el-dropdown-item>
                </el-dropdown-menu>
              </template>
            </el-dropdown>
            <button class="createButton promptSubmit" type="submit"
                    :disabled="creating || workspaceUpdating || !workspace || pickerRef?.busy || (!!saveDirectory && attachmentsBusy)">
              <span>{{
                  !saveDirectory ? '选择工作目录' : creating ? "正在创建…" : imageCreation || agentCreation ? '重试打开创作' : generationType === 'agent' ? '开始创作' : generationType === 'image' ? '生成图片' : '规划视频'
                }}</span><span class="keyHint" aria-hidden="true">↵</span>
            </button>
          </div>
        </div>
        <p class="promptMeta">
          <span>{{ saveDirectory ? 'Enter 开始' : 'Enter 选择工作目录' }} · Shift + Enter 换行</span>
          <span>{{
              generationType === 'agent' ? '进入画布后，Agent 将根据需求和附件规划并推进制作' : generationType === 'image' ? '生成后直接进入画布，可选图、下载或继续创作' : '先确认分镜脚本，再生成视频或进入画布精修'
            }}</span>
        </p>
      </form>
      <p v-if="errorMessage" class="errorMessage" role="alert">{{ errorMessage }}</p>
    </section>

    <section class="projectSection">
      <div class="sectionHeading">
        <h2>最近项目</h2>
        <button class="textButton" @click="showSection('projects')">查看全部 <span>→</span></button>
      </div>
      <div v-if="loading" class="projectLoading">正在读取项目…</div>
      <div v-else-if="projects.length" class="projectGrid">
        <projectMediaCard v-for="project in projects.slice(0, 5)" :key="project.id" :project="project" @open="openMedia"
                          @open-canvas="openProductionCanvas" @rename="rename" @remove="remove"/>
        <button class="newProjectCard" type="button" @click="openExistingProject">
          <span class="newProjectIcon">↗</span><strong>打开已有项目</strong><span>选择项目文件夹并打开</span>
        </button>
      </div>
      <button v-else class="firstProjectCard" type="button" @click="openExistingProject">
        <span class="newProjectIcon">↗</span><strong>打开已有项目</strong>
        <span>选择项目文件夹并打开</span>
      </button>
    </section>
  </div>

</template>
<script setup lang="ts">
import {useMainContext} from "../../layouts/mainContext";

const {
  emit: workspaceEmit,
  ref,
  IconCheck,
  IconChevronDown,
  IconFolder,
  IconMovie,
  IconPaperclip,
  IconPhoto,
  IconX,
  IconWand,
  agentSettingsControl,
  projectMediaCard,
  imageSettings,
  videoResolutionSettings,
  canvasCreationCard,
  creationAttachments,
  optimizationSettings,
  purposeLabels,
  subjectLabels,
  styleLabels,
  section,
  showSection,
  projects,
  workspace,
  saveDirectory,
  workspaceUpdating,
  prompt,
  attachments,
  attachmentsRef,
  attachmentsBusy,
  useAttachmentImages,
  studioReadyState,
  draggingAttachments,
  dragAttachments,
  leaveAttachments,
  dropAttachments,
  attachmentModelError,
  textChoice,
  generationType,
  creationEntry,
  entryReady,
  canvasCreation,
  canvasError,
  selectCreationEntry,
  onEntryKeydown,
  creationCopy,
  agentSettings,
  agentCreation,
  modeLabel,
  creationModeOpen,
  selectGenerationType,
  imageModels,
  imageModelId,
  paramsByModel,
  imageParams,
  videoResolution,
  originalPrompt,
  suggestion,
  imageCreation,
  optimizing,
  optimizationOptions,
  optimizationSettingsOpen,
  optimizationError,
  suggestionStale,
  optimizeDescription,
  adoptSuggestion,
  discardOptimization,
  adjustOptimizationProfile,
  restoreOriginalPrompt,
  promptEl,
  modelPopoverRef,
  scriptChoices,
  scriptModelLabel,
  scriptModelTitle,
  scriptModelIsRemote,
  pickScriptModel,
  focusComposer,
  loading,
  creating,
  errorMessage,
  pickerRef,
  openMedia,
  openProductionCanvas,
  openPicker,
  openExistingProject,
  selectSaveDirectory,
  startCanvasCreation,
  startCreating,
  rename,
  remove
} = useMainContext();
</script>
<style scoped src="../../styles/main.css"></style>
