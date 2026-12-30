<template>
  <nodeSkeleton :id="id" :data="data" :selected="selected" :node-type="nodeType" :detail="detail"
                :status-timing="currentTask" :status-timing-status="currentTaskStatus" :media-bleed="mediaKind"
                :media-adaptive="mediaKind">
    <div v-if="mediaKind" class="agentMedia"
         :class="{ failed: data.status === 'failed' || data.taskStatus === 'failed' }">
      <videoResultPreview v-if="data.url && (kind === 'video' || kind === 'film')" :source-url="data.url"
                          :project-id="data.projectId" :label="data.label + '预览'" :active="!!selected"/>
      <img v-else-if="data.url" :src="data.url" :alt="data.label" draggable="false"/>
      <div v-else class="agentMediaEmpty">
        <IconMovie v-if="kind === 'video' || kind === 'film'" :size="26"/>
        <IconPhoto v-else :size="26"/>
        <span>{{ detail }}</span></div>
      <span v-if="kind === 'film' && data.url" class="agentMediaBadge">{{
          state?.filmDraft === false ? '确认版' : '草稿'
        }}</span>
    </div>
    <div v-else class="agentSummary">
      <strong v-if="kind === 'shot'">镜头 {{ String(data.shotNumber || 1).padStart(2, '0') }} ·
        {{ shot?.title || data.label }}</strong>
      <strong v-else>{{ data.label }}</strong>
      <p>{{ kind === 'shot' ? shot?.script || '选择镜头，填写脚本…' : data.text || data.readStatus || detail }}</p>
      <small v-if="kind === 'shot'">{{ shot?.duration || data.targetDuration || 5 }} 秒 ·
        {{ shot?.locked ? '已锁定' : '可编辑' }}</small>
    </div>
    <template #top>
      <el-button v-if="generationKind && editorDirty" text :disabled="editorDisabled" @click="saveEditor">保存提示词</el-button>
      <videoFramePreview v-if="(kind === 'video' || kind === 'film') && data.url && data.projectId"
                         :project-id="data.projectId" :source-url="data.url" :canvas-id="data.canvasId" :node-id="id"
                         :label="data.label" :reference-url="selectedTask?.references[0]?.url" :reference-known="!!selectedTask"/>
      <el-select v-if="versions.length" :model-value="data.selectedTaskId" :disabled="running || busy"
                 class="versionSelect" aria-label="Agent 采用版本" @change="choose">
        <el-option v-for="(version, index) in versions" :key="version.id" :value="version.id" :label="'版本 ' + (index + 1)"/>
      </el-select>
      <template v-if="generationKind && data.url">
        <el-button text :disabled="running || busy" @click="review('approved')">通过</el-button>
        <el-button text :disabled="running || busy" @click="review('changes_requested')">需修改</el-button>
      </template>
      <template v-if="kind === 'shot'">
        <el-button text :disabled="running || busy" @click="updateShot({locked: !shot?.locked})">{{ shot?.locked ? '解锁镜头' : '锁定镜头' }}</el-button>
        <el-button text :disabled="running || busy || !!shot?.locked" @click="move(-1)">向前移动</el-button>
        <el-button text :disabled="running || busy || !!shot?.locked" @click="move(1)">向后移动</el-button>
        <el-button text :disabled="busy || !!shot?.locked" @click="ctx.openShot?.(targetId)">在创作助手中精修</el-button>
      </template>
      <template v-if="kind === 'film' && state?.artifacts.shots.length">
        <el-button text :disabled="running || busy" @click="ctx.command('film',{requestId:crypto.randomUUID(),delivery:'draft'})">合成草稿</el-button>
        <el-button text :disabled="running || busy || !allVideoApproved" @click="ctx.command('film',{requestId:crypto.randomUUID(),delivery:'reviewed'})">导出确认版</el-button>
      </template>
    </template>
    <template v-if="generationKind || kind === 'shot'" #bottom>
      <section v-if="generationKind" class="agentPromptPanel" @pointerdown.stop @wheel.stop>
        <creativePresets/>
        <div v-if="promptReferences.length" class="agentPromptReferences" aria-label="节点图片输入">
          <el-image v-for="item in promptReferences" :key="item.url" :src="item.url" :alt="item.name" :title="item.name"
                    fit="cover" :preview-src-list="promptReferences.map(ref => ref.url)" preview-teleported/>
        </div>
        <promptEditor v-model="promptDraft" :label="kind === 'video' ? 'Agent 视频生成提示词' : 'Agent 图片生成提示词'"
                      :disabled="editorDisabled" placeholder="描述当前节点要生成的内容…" @submit="openProductionPreview"/>
        <div class="promptFooter">
          <el-select v-model="modelDraft" class="modelSelect" :disabled="editorDisabled" :aria-label="kind === 'video' ? 'Agent 视频模型' : 'Agent 图片模型'">
            <el-option value="" label="跟随创作设置"/>
            <el-option v-for="item in generationModels" :key="item.id" :value="item.id" :label="item.displayName"/>
          </el-select>
          <el-popover trigger="click" placement="top" width="280" :disabled="editorDisabled">
            <template #reference><el-button text :disabled="editorDisabled" aria-label="Agent 节点生成设置">{{ ratioDraft }} · {{ cardResolution || inheritedResolutionLabel }}{{ kind === 'video' ? ' · ' + shot?.duration + '秒' : '' }}</el-button></template>
            <div class="agentParameterPanel">
              <label>比例<el-select v-model="ratioDraft" aria-label="Agent 节点比例"><el-option v-for="value in ratioOptions" :key="value" :value="value" :label="value"/></el-select></label>
              <label>分辨率<el-select :model-value="cardResolution" aria-label="Agent 节点分辨率" @change="changeResolution"><el-option value="" :label="'跟随创作设置（' + inheritedResolutionLabel + '）'"/><el-option v-for="item in resolutionOptions" :key="item.id" :value="item.id" :label="item.label" :disabled="!item.supported"/></el-select></label>
            </div>
          </el-popover>
          <el-button type="primary" class="sendButton" :loading="sending" :disabled="editorDisabled || !promptDraft.trim()"
                     :aria-label="kind === 'video' ? '生成视频' : '生成图片'" @click="openProductionPreview">↑</el-button>
        </div>
        <p v-if="editorError" class="taskError" role="alert">{{ editorError }}</p>
      </section>
      <section v-else class="agentScriptPanel">
        <textarea v-model="script" aria-label="Agent 镜头脚本" :disabled="running || busy || !!shot?.locked" @blur="updateShot({script})"/>
      </section>
    </template>
    <template #detail>
      <div class="agentCard nodrag nopan nowheel" @pointerdown.stop @wheel.stop>
        <small v-if="data.shotNumber" class="shotIdentity">镜头 {{ String(data.shotNumber).padStart(2, '0') }} ·
          {{ data.targetDuration }} 秒 ·
          {{ kind === 'shot' ? '脚本' : kind === 'image' ? '来自本镜脚本与参考资产' : '来自本镜分镜图' }}</small>
        <template v-if="kind==='reference' || kind==='brief'">
          <el-image v-if="nodeType==='image' && data.url" :src="data.url" fit="contain" :preview-src-list="[data.url]"
                    preview-teleported/>
          <pre v-else>{{ data.text }}</pre>
          <small>{{ data.readStatus || '项目创作资料' }}</small>
          <button v-if="kind==='reference'" :disabled="running||busy" title="从工程移除资料及引用，保留文件和历史"
                  @click="remove('reference')">
            <IconTrash :size="14"/>
            移除资料
          </button>
        </template>
        <template v-else-if="kind==='shot'">
          <textarea v-model="script" aria-label="Agent 镜头脚本" :disabled="running || busy || !!shot?.locked"
                    @blur="updateShot({script})"/>
          <div class="shotFields"><label>时长<input :value="shot?.duration" type="number" min="0.1" max="15" step="0.1"
                                                    aria-label="Agent 镜头时长"
                                                    :disabled="running||busy||!!shot?.locked"
                                                    @change="updateShot({duration:Number(($event.target as HTMLInputElement).value)})"/>秒</label>
            <button title="锁定镜头" :disabled="running||busy" @click="updateShot({locked:!shot?.locked})">
              <IconLock v-if="shot?.locked" :size="14"/>
              <IconLockOpen v-else :size="14"/>
            </button>
            <button title="向前移动镜头" :disabled="running||busy||!!shot?.locked" @click="move(-1)">
              <IconArrowUp :size="14"/>
            </button>
            <button title="向后移动镜头" :disabled="running||busy||!!shot?.locked" @click="move(1)">
              <IconArrowDown :size="14"/>
            </button>
          </div>
          <details>
            <summary>描述、字幕与引用</summary>
            <label>生成描述<textarea :value="shot?.prompt" :disabled="running||busy||!!shot?.locked"
                                     @change="updateShot({prompt:($event.target as HTMLTextAreaElement).value})"/></label><label>字幕<input
              :value="shot?.subtitle" :disabled="running||busy||!!shot?.locked"
              @change="updateShot({subtitle:($event.target as HTMLInputElement).value})"/></label>
            <div v-for="character in characters" :key="character.id" class="lookBinding"><strong>{{
                character.title
              }}</strong><select :value="chosenLook(character.id)" :disabled="running||busy||!!shot?.locked"
                                 :aria-label="character.title+'的镜头造型'"
                                 @change="setLook(character.id,($event.target as HTMLSelectElement).value)">
              <option value="">本镜不使用</option>
              <option value="__identity">仅人物主参考</option>
              <option v-for="look in looksFor(character.id)" :key="look.id" :value="look.id">{{
                  look.title
                }}{{ look.storyPhase ? ' · ' + look.storyPhase : '' }}
              </option>
            </select>
              <div v-if="shot?.characterLooks?.some(item=>item.characterId===character.id)" class="viewChoices"><label
                  v-for="view in viewsFor(shot!.characterLooks!.find(item=>item.characterId===character.id)!.lookId)"
                  :key="view.id" class="check"><input type="checkbox"
                                                      :checked="shot?.characterLooks?.find(item=>item.characterId===character.id)?.viewIds?.includes(view.id)"
                                                      :disabled="running||busy||!!shot?.locked"
                                                      @change="toggleView(character.id,view.id)"/>{{
                  view.title
                }}</label></div>
            </div>
            <label v-for="item in otherAssets" :key="item.id" class="check"><input type="checkbox"
                                                                                   :checked="shot?.assetIds.includes(item.id)"
                                                                                   :disabled="running||busy||!!shot?.locked"
                                                                                   @change="toggleAsset(item.id)"/>{{
                item.title
              }}</label>
            <label
                v-for="ref in state?.references.filter(r=>r.kind==='image'&&!r.removedAt&&(!r.jobId||shot?.referenceIds.includes(r.id)))"
                :key="ref.id" class="check"><input type="checkbox" :checked="shot?.referenceIds.includes(ref.id)"
                                                   :disabled="running||busy||!!shot?.locked"
                                                   @change="toggleReference(ref.id)"/>{{ ref.name }}</label>
          </details>
          <button v-if="selected" :disabled="busy||!!shot?.locked" @click="ctx.openShot?.(targetId)">
            <IconArrowUp :size="16"/>
            在创作助手中精修
          </button>
          <button :disabled="running||busy||!!shot?.locked" title="移除镜头及对应的分镜图、视频节点，保留生成文件与历史"
                  @click="remove('shot')">
            <IconTrash :size="14"/>
            移除镜头
          </button>
        </template>
        <template v-else>
          <div v-if="kind==='asset'&&asset" class="assetIdentity"><small>{{
              assetKindLabel
            }}{{ assetParent ? ' · 来源：' + assetParent.title : '' }}{{
              asset.storyPhase ? ' · ' + asset.storyPhase : ''
            }}{{ asset.viewAngle ? ' · ' + viewAngleLabel : '' }}</small>
            <p v-if="asset.clothing">服装：{{ asset.clothing }}</p>
            <p v-if="asset.designRationale">设定依据：{{ asset.designRationale }}</p>
            <button v-if="asset.kind==='character'" :disabled="running||busy" @click="createLook">新增人物造型</button>
            <button v-if="['look','product','prop','scene'].includes(asset.kind)" :disabled="running||busy||!data.url"
                    @click="createViews">建立正侧背视图任务
            </button>
            <small v-if="assetUsedShots.length">使用镜头：
              <button v-for="used in assetUsedShots" :key="used.id" @click="ctx.focus(shotNodeId(used.id))">
                {{ used.title }}
              </button>
            </small></div>
          <details v-if="kind==='asset'||kind==='image'||kind==='video'" class="cardSettings">
            <summary :title="settingsSummary">{{ settingsSummary }}</summary>
            <small v-if="kind==='video' && shot">成片保留 {{ shot.duration }} 秒 · {{
                selectedTask ? '当前版本生成 ' + selectedTask.params.duration + ' 秒' : '生成前按模型能力映射档位'
              }}</small>
            <label class="cardResolution">{{ kind === 'video' ? '视频分辨率' : '图片分辨率' }}
              <select :value="cardResolution" :disabled="running||busy||!!asset?.locked||!!shot?.locked"
                      :aria-label="kind==='video' ? 'Agent 节点视频分辨率' : 'Agent 节点图片分辨率'"
                      @change="changeResolution(($event.target as HTMLSelectElement).value)">
                <option value="">跟随创作设置（{{ inheritedResolutionLabel }}）</option>
                <option v-for="item in resolutionOptions" :key="item.id" :value="item.id"
                        :disabled="item.supported===false">{{
                    item.label
                  }}{{ item.supported === false ? ' · 不支持' : '' }}
                </option>
              </select>
            </label>
            <videoFraming v-if="kind==='video' && shot"
                          :model-value="shot.framing || { fitMode: state?.settings.videoFit || 'cover' }"
                          :ratio="ratioDraft" :image-url="currentFirstFrame"
                          :disabled="running || busy || shot.locked"
                          @update:model-value="updateShot({ framing: $event })"/>
            <template v-if="kind==='asset'"><label class="assetDescription">资产设定<textarea :value="asset?.prompt"
                                                                                              :disabled="running||busy||!!asset?.locked"
                                                                                              @change="updateAsset({prompt:($event.target as HTMLTextAreaElement).value,referenceIds:[...new Set([...(asset?.referenceIds||[]),...(asset?.adoptedReferenceId?[asset.adoptedReferenceId]:[])])],adoptedReferenceId:undefined})"/></label><label
                v-if="asset?.kind==='look'">剧情阶段<input :value="asset.storyPhase"
                                                           :disabled="running||busy||!!asset.locked"
                                                           @change="updateAsset({storyPhase:($event.target as HTMLInputElement).value})"/></label><label
                v-if="asset?.kind==='look'">服装<textarea :value="asset.clothing"
                                                          :disabled="running||busy||!!asset.locked"
                                                          @change="updateAsset({clothing:($event.target as HTMLTextAreaElement).value})"/></label><label
                v-if="asset?.kind==='look'">妆发<textarea :value="asset.hairMakeup"
                                                          :disabled="running||busy||!!asset.locked"
                                                          @change="updateAsset({hairMakeup:($event.target as HTMLTextAreaElement).value})"/></label><label
                v-if="asset?.kind==='look'">配饰<textarea :value="asset.accessories"
                                                          :disabled="running||busy||!!asset.locked"
                                                          @change="updateAsset({accessories:($event.target as HTMLTextAreaElement).value})"/></label><label
                v-if="asset?.kind==='look'">设定依据<textarea :value="asset.designRationale"
                                                              :disabled="running||busy||!!asset.locked"
                                                              @change="updateAsset({designRationale:($event.target as HTMLTextAreaElement).value})"/></label>
              <button :disabled="running||busy" @click="updateAsset({locked:!asset?.locked})">
                <IconLock v-if="asset?.locked" :size="14"/>
                <IconLockOpen v-else :size="14"/>
                {{ asset?.locked ? '已锁定' : '锁定资产' }}
              </button>
              <label>采用参考<select :value="asset?.adoptedReferenceId || ''" :disabled="running||busy||!!asset?.locked"
                                     @change="updateAsset({adoptedReferenceId:($event.target as HTMLSelectElement).value||undefined})">
                <option value="">使用生成结果</option>
                <option v-for="ref in state?.references.filter(r=>r.kind==='image'&&!r.removedAt)" :key="ref.id"
                        :value="ref.id">{{ ref.name }}
                </option>
              </select></label>
              <button :disabled="running||busy||!!asset?.locked" title="从工程移除资产及引用，保留生成文件与历史"
                      @click="remove('asset')">
                <IconTrash :size="14"/>
                移除资产
              </button>
            </template>
          </details>
          <details v-if="kind==='film' && state">
            <summary>合成前时长检查 · {{ durationClips.length }} 个镜头</summary>
            <durationReview :clips="durationClips" :fps="state.artifacts.output.fps" :settings="state.settings"
                            :disabled="running||busy" @adjust="adjustDurations" @regenerate="regenerateDurationShot"/>
          </details>
          <details v-if="data.message" class="taskMessage"
                   :class="{ taskError: ['failed','submission_unknown'].includes(String(data.taskStatus)) }">
            <summary :title="data.message">{{ data.message }}</summary>
            <p>{{ data.message }}</p></details>
          <p v-if="data.needsUpdate" class="taskError">引用、设定或审查已变化，继续制作时更新；当前版本仍保留。</p>
          <div v-if="['asset','image','video'].includes(kind||'')&&data.url" class="reviewActions">
            <small>审查：{{ reviewLabel }}{{ currentReview?.notes ? ' · ' + currentReview.notes : '' }}</small>
            <button :disabled="running||busy" @click="review('approved')">通过</button>
            <button :disabled="running||busy" @click="review('changes_requested')">需修改</button>
          </div>
          <details v-if="reviewHistory.length" class="reviewHistory">
            <summary>审查记录 · {{ reviewHistory.length }}</summary>
            <p v-for="(record,index) in reviewHistory" :key="index">{{
                record.status === 'approved' ? '通过' : '需修改'
              }} · {{ record.notes || '已人工核对' }} · {{ record.taskId?.slice(-8) }}</p></details>
          <p v-if="kind==='film'&&data.url" class="deliveryStatus">
            {{ state?.filmDraft === false ? '确认版 · 镜头已审查通过' : '草稿 · 请逐镜审查视频' }}</p>
          <div class="cardActions"><select v-if="versions.length" :value="data.selectedTaskId" :disabled="running||busy"
                                           aria-label="Agent 采用版本"
                                           @change="choose(($event.target as HTMLSelectElement).value)">
            <option v-for="(version,i) in versions" :key="version.id" :value="version.id">版本 {{
                i + 1
              }}{{ version.id === data.selectedTaskId ? ' · 当前采用' : '' }}
            </option>
          </select>
            <a v-if="data.url" :href="data.url" target="_blank" rel="noopener" download>下载</a>
            <button v-if="kind==='film' && state?.artifacts.shots.length" :disabled="running||busy"
                    @click="ctx.command('film',{requestId:crypto.randomUUID(),conversationId:state?.conversation?.id||'default',delivery:'draft'})">
              合成草稿
            </button>
            <button v-if="kind==='film' && state?.artifacts.shots.length" :disabled="running||busy||!allVideoApproved"
                    @click="ctx.command('film',{requestId:crypto.randomUUID(),conversationId:state?.conversation?.id||'default',delivery:'reviewed'})">
              导出确认版
            </button>
          </div>
        </template>
      </div>
    </template>
  </nodeSkeleton>
  <el-dialog v-model="productionDialog" title="生成前确认" width="min(680px,92vw)" append-to-body>
    <div v-if="productionPlan" class="productionPlan"><p><strong>{{ productionPlan.title }}</strong> ·
      {{ productionPlan.modelName || productionPlan.modelId || '未选择模型' }}</p>
      <small>参数：{{ JSON.stringify(productionPlan.params || {}) }}</small>
      <p v-if="productionPlan.videoReferenceNote">{{ productionPlan.videoReferenceNote }}</p>
      <p v-for="issue in productionPlan.issues" :key="issue" class="taskError">{{ issue }}</p>
      <strong>实际提交参考（{{ productionPlan.references.length }}）</strong>
      <div v-for="item in productionPlan.references" :key="item.id" class="planReference"><img :src="item.url"
                                                                                               :alt="item.name"/><span>{{
          item.name
        }} · {{ item.role }}</span></div>
      <p v-if="!productionPlan.references.length">文字描述生成，无图片参考。</p>
      <details>
        <summary>查看提交提示词</summary>
        <pre>{{ productionPlan.prompt }}</pre>
      </details>
      <button :disabled="busy||running||!!productionPlan.issues.length" @click="confirmRegenerate">确认提交生成</button>
    </div>
  </el-dialog>
</template>
<script setup lang="ts">
import {computed, inject, ref, watch} from 'vue';
import promptEditor from '../components/promptEditor.vue';
import creativePresets from '../components/creativePresets.vue';
import videoFramePreview from '../../../components/media/videoFramePreview.vue';
import {agentMediaPrompt} from '@h3-video/shared/agentMediaPrompt';
import {
  IconArrowUp,
  IconArrowDown,
  IconLock,
  IconLockOpen,
  IconPhoto,
  IconMovie,
  IconTrash
} from '@tabler/icons-vue';
import nodeSkeleton from '../nodeSkeleton.vue';
import videoResultPreview from '../components/videoResultPreview.vue';
import videoFraming from '../../../components/media/videoFraming.vue';
import durationReview from '../../../components/media/durationReview.vue';
import type {H3NodeData, NodeType} from '../nodeSpecs';
import {agentNodeId, agentRunning, type AgentAsset, type AgentShot} from '@h3-video/shared/agentProject';
import {assetBelongsTo} from '@h3-video/shared/assetWorkflow';
import {imageCapability} from '@h3-video/shared/imageGeneration';
import {resolutionTargets, videoResolutionChoices} from '@h3-video/shared/resolutionProfiles';
import {agentContextKey} from './agentContext';
import {useVueFlow} from '@vue-flow/core';
import {nodeAssetBinding} from '@h3-video/shared/canvasAssets';

const props = defineProps<{ id: string; data: H3NodeData; selected?: boolean; nodeType: NodeType }>();
const ctx = inject(agentContextKey)!, {state, busy, models} = ctx, kind = computed(() => props.data.agentKind),
    targetId = computed(() => String(props.data.targetId || ''));
const mediaKind = computed(() => ['asset', 'image', 'video', 'film'].includes(kind.value || '') || kind.value === 'reference' && props.nodeType === 'image');
const shot = computed(() => state.value?.artifacts.shots.find(s => s.id === targetId.value)),
    asset = computed(() => state.value?.artifacts.assets.find(s => s.id === targetId.value));
const generationKind = computed(() => ['asset', 'image', 'video'].includes(kind.value || '') ? kind.value as 'asset' | 'image' | 'video' : undefined);
const editorDisabled = computed(() => running.value || busy.value || sending.value || !!asset.value?.locked || !!shot.value?.locked);
const generationModels = computed(() => models.value.filter(item => item.enabled && item.routes.some(route => route.enabled && route.taskType === (kind.value === 'video' ? 'video' : 'image'))));
const storedEditor = computed(() => ({
  prompt: kind.value === 'asset' ? asset.value?.prompt || '' : state.value && generationKind.value ? agentMediaPrompt(state.value, generationKind.value, targetId.value) : '',
  model: (kind.value === 'asset' ? asset.value?.modelId : kind.value === 'video' ? shot.value?.videoModelId : shot.value?.imageModelId) || '',
  ratio: (kind.value === 'asset' ? asset.value?.imageRatio : kind.value === 'video' ? shot.value?.videoRatio : shot.value?.imageRatio) || (kind.value === 'video' ? state.value?.settings.ratio : state.value?.settings.imageRatio) || '16:9'
}));
const promptDraft = ref(''), modelDraft = ref(''), ratioDraft = ref('16:9'), sending = ref(false), editorError = ref('');
const editorDirty = computed(() => promptDraft.value !== storedEditor.value.prompt || modelDraft.value !== storedEditor.value.model || ratioDraft.value !== storedEditor.value.ratio);
const recoveryKey = 'h3-agent-node-input-v1:' + JSON.stringify([props.data.projectId, props.data.canvasId, props.id]);
let editorInitialized = false, receivingEditor = false;
function persistEditorDraft() {
  if (!editorInitialized || receivingEditor) return;
  try {
    if (editorDirty.value) localStorage.setItem(recoveryKey, JSON.stringify({prompt: promptDraft.value, model: modelDraft.value, ratio: ratioDraft.value}));
    else localStorage.removeItem(recoveryKey);
  } catch { editorError.value = '本地草稿备份失败，请保存提示词后再离开。'; }
}
// Polling may replace the node projection; preserve unsaved edits across those refreshes.
watch(storedEditor, (next, previous) => {
  if (!state.value || !generationKind.value || !(asset.value || shot.value)) return;
  receivingEditor = true;
  if (!editorInitialized) {
    let restored = next;
    try {
      const saved = JSON.parse(localStorage.getItem(recoveryKey) || 'null');
      if (saved && typeof saved.prompt === 'string' && typeof saved.model === 'string' && typeof saved.ratio === 'string') restored = saved;
    } catch { editorError.value = '无法读取本地草稿，请核对提示词。'; }
    promptDraft.value = restored.prompt; modelDraft.value = restored.model; ratioDraft.value = restored.ratio;
    editorInitialized = true; receivingEditor = false; persistEditorDraft(); return;
  }
  if (!previous || promptDraft.value === previous.prompt) promptDraft.value = next.prompt;
  if (!previous || modelDraft.value === previous.model) modelDraft.value = next.model;
  if (!previous || ratioDraft.value === previous.ratio) ratioDraft.value = next.ratio;
  receivingEditor = false; persistEditorDraft();
}, {immediate: true});
watch([promptDraft, modelDraft, ratioDraft], persistEditorDraft, {flush: 'sync'});
const ratioOptions = computed(() => kind.value === 'video' ? ['16:9', '9:16', '1:1', '4:3', '3:4'] : ['1:1', '16:9', '9:16', '3:2', '2:3', '4:3', '3:4']);
const promptReferences = computed(() => {
  const current = state.value;
  if (!current?.settings.useImages) return [];
  const selected = (type: 'asset' | 'image', id: string) => {
    const tasks = current.tasks.filter(item => item.kind === type && item.targetId === id && item.status === 'succeeded' && item.url);
    return tasks.find(item => item.id === current.selections[type + ':' + id]) || tasks.at(-1);
  };
  const assetSource = (id: string) => {
    const item = current.artifacts.assets.find(value => value.id === id);
    return item?.adoptedReferenceId ? current.references.find(ref => ref.id === item.adoptedReferenceId) : {url: selected('asset', id)?.url, name: item?.title};
  };
  const ids = kind.value === 'asset' ? [...(asset.value?.referenceIds || []), ...(asset.value?.adoptedReferenceId ? [asset.value.adoptedReferenceId] : [])] : shot.value?.referenceIds || [];
  const sources = kind.value === 'video'
      ? [{url: selected('image', targetId.value)?.url, name: '本镜分镜图'}]
      : [...ids.map(id => current.references.find(ref => ref.id === id)), ...(kind.value === 'asset' ? asset.value?.parentId ? [assetSource(asset.value.parentId)] : [] : (shot.value?.assetIds || []).map(assetSource))];
  return [...new Map(sources.filter((item): item is {url: string; name: string} => !!item?.url).map(item => [item.url, item])).values()];
});

async function saveEditor() {
  if (!state.value || !generationKind.value || running.value || busy.value) return false;
  if (!editorDirty.value) return true;
  const current = state.value, prompt = promptDraft.value, modelId = modelDraft.value || undefined;
  const artifacts = generationKind.value === 'asset' ? {...current.artifacts, assets: current.artifacts.assets.map(item => item.id === targetId.value
      ? {...item, prompt, modelId, imageRatio: ratioDraft.value as AgentAsset['imageRatio'], ...(prompt !== item.prompt ? {adoptedReferenceId: undefined, referenceIds: [...new Set([...item.referenceIds, ...(item.adoptedReferenceId ? [item.adoptedReferenceId] : [])])]} : {})} : item)}
      : {...current.artifacts, shots: current.artifacts.shots.map(item => item.id === targetId.value ? {...item,
        ...(generationKind.value === 'video' ? {videoPrompt: prompt, videoModelId: modelId, videoRatio: ratioDraft.value as AgentShot['videoRatio']}
            : {imagePrompt: prompt, imageModelId: modelId, imageRatio: ratioDraft.value as AgentShot['imageRatio']})} : item)};
  const ok = await ctx.command('update', {artifacts});
  if (!ok) editorError.value = '节点输入保存失败，请重试。';
  else editorError.value = '';
  return ok;
}
const characters = computed(() => state.value?.artifacts.assets.filter(item => item.kind === 'character') || []);
const otherAssets = computed(() => state.value?.artifacts.assets.filter(item => item.kind === 'scene' || item.kind === 'prop' || item.kind === 'product' || item.kind === 'look' && !item.parentId || item.kind === 'view' && !characters.value.some(character => assetBelongsTo(state.value!.artifacts.assets, item.id, character.id))) || []);
const assetParent = computed(() => state.value?.artifacts.assets.find(item => item.id === asset.value?.parentId));
const flow = useVueFlow();
const assetUsedShots = computed(() => {
  const managed = state.value?.artifacts.shots.filter(item => !!asset.value && item.assetIds.includes(asset.value.id)).map(item => ({
    id: item.id,
    title: item.title
  })) || [];
  const ordinary = [...new Map(flow.getNodes.value.filter(node => !node.data.agentManaged && node.data.shotId && nodeAssetBinding(flow.getNodes.value, node.id).assetIds.includes(asset.value?.id || '')).map(node => [String(node.data.shotId), {
    id: String(node.data.shotId),
    title: String(node.data.label || '普通镜头')
  }])).values()];
  return [...managed, ...ordinary];
});
const assetKindLabel = computed(() => ({
  character: '人物',
  look: '造型',
  view: '视图',
  scene: '场景',
  prop: '道具',
  product: '商品'
} as Record<string, string>)[asset.value?.kind || ''] || '资产');
const viewAngleLabel = computed(() => ({
  front: '正面',
  side: '侧面',
  back: '背面',
  face: '脸部',
  detail: '细节',
  triptych: '三视图',
  other: '其他'
} as Record<string, string>)[asset.value?.viewAngle || ''] || '');

function looksFor(characterId: string) {
  return state.value?.artifacts.assets.filter(item => item.kind === 'look' && item.parentId === characterId) || [];
}

function chosenLook(characterId: string) {
  return shot.value?.characterLooks?.find(item => item.characterId === characterId)?.lookId || looksFor(characterId).find(item => shot.value?.assetIds.includes(item.id))?.id || (shot.value?.assetIds.includes(characterId) ? '__identity' : '');
}

function viewsFor(parentId: string) {
  return state.value?.artifacts.assets.filter(item => item.kind === 'view' && item.parentId === parentId) || [];
}

const shotNodeId = (id: string) => flow.getNodes.value.find(node => !node.data.agentManaged && node.data.shotId === id && node.type === 'storyboardShot')?.id || flow.getNodes.value.find(node => !node.data.agentManaged && node.data.shotId === id)?.id || agentNodeId('shot', id);
type ProductionPlan = {
  revision: number;
  title: string;
  modelId?: string;
  modelName?: string;
  params?: Record<string, unknown>;
  prompt?: string;
  references: Array<{ id: string; name: string; url: string; role: string }>;
  issues: string[];
  videoReferenceNote?: string
};
const productionDialog = ref(false), productionPlan = ref<ProductionPlan>();
const currentVersionId = computed(() => kind.value === 'asset' && asset.value?.adoptedReferenceId ? 'adopted:' + asset.value.adoptedReferenceId : String(props.data.selectedTaskId || ''));
const currentReview = computed(() => {
  const review = kind.value === 'asset' ? asset.value?.review : kind.value === 'image' ? shot.value?.imageReview : shot.value?.review;
  return review?.taskId && review.taskId !== currentVersionId.value ? undefined : review;
});
const reviewHistory = computed(() => (asset.value?.reviewHistory || shot.value?.reviewHistory || []).filter(record => record.kind === kind.value));
const allVideoApproved = computed(() => !!state.value?.artifacts.shots.length && state.value.artifacts.shots.every(item => item.review?.status === 'approved' && item.review.taskId === state.value?.selections['video:' + item.id] && !state.value?.staleTargets?.includes('video:' + item.id)));
const reviewLabel = computed(() => ({
  approved: '已通过',
  changes_requested: '需修改',
  pending: '待审查'
} as Record<string, string>)[currentReview.value?.status || 'pending']);
const cardResolution = computed(() => {
  const value = kind.value === 'asset' ? asset.value?.imageResolution : kind.value === 'image' ? shot.value?.imageResolution : kind.value === 'video' ? shot.value?.videoResolution : undefined;
  return !value || value === 'model-default' ? '' : value;
});
const inheritedResolution = computed(() => kind.value === 'video' ? state.value?.settings.videoResolution || 'model-default' : state.value?.settings.imageResolution || 'model-default');
const inheritedResolutionLabel = computed(() => inheritedResolution.value === '768p' ? '768p · 模型原生' : resolutionTargets.find(item => item.id === inheritedResolution.value)?.label || '模型默认');
const settingsSummary = computed(() => {
  const label = cardResolution.value === '768p' ? '768p' : resolutionTargets.find(item => item.id === cardResolution.value)?.label || inheritedResolutionLabel.value;
  return `参数 · ${generationModels.value.find(item => item.id === (modelDraft.value || (kind.value === 'video' ? state.value?.settings.video : state.value?.settings.image)))?.displayName || '跟随创作模型'} · ${ratioDraft.value} · ${label}`;
});
const resolutionOptions = computed(() => {
  const modelId = modelDraft.value || (kind.value === 'video' ? state.value?.settings.video : state.value?.settings.image);
  const model = models.value.find(item => item.id === modelId);
  const hasModel = !!modelId;
  if (kind.value === 'video') return videoResolutionChoices(model, ratioDraft.value).filter(item => item.id !== 'model-default').map(item => ({
    id: item.id,
    label: item.label,
    supported: !hasModel || !model || item.supported
  }));
  const capability = model ? imageCapability(model) : undefined;
  return resolutionTargets.map(target => {
    const choice = capability?.resolutions.find(item => item.id === target.id);
    return {
      id: target.id,
      label: target.label,
      supported: !hasModel || !model || !!choice && choice.supported !== false && Object.keys(choice.sizes).length > 0
    };
  });
});

function changeResolution(value: string) {
  if (kind.value === 'asset') void updateAsset({imageResolution: value || undefined});
  else if (kind.value === 'image') void updateShot({imageResolution: value || undefined});
  else if (kind.value === 'video') void updateShot({videoResolution: value || undefined});
}

const selectedTask = computed(() => state.value?.tasks.find(task => task.id === props.data.selectedTaskId));
const currentTask = computed(() => state.value?.tasks.filter(task => task.kind === kind.value && task.targetId === targetId.value).at(-1));
const currentTaskStatus = computed(() => currentTask.value?.status === 'succeeded' ? 'succeeded' : ['failed', 'cancelled', 'detached', 'submission_unknown'].includes(currentTask.value?.status || '') ? 'stopped' : 'running');
const currentFirstFrame = computed(() => {
  const tasks = state.value?.tasks.filter(task => task.kind === 'image' && task.targetId === targetId.value && task.status === 'succeeded');
  return tasks?.find(task => task.id === state.value?.selections['image:' + targetId.value])?.url || tasks?.at(-1)?.url;
});
const durationClips = computed(() => state.value?.artifacts.shots.map(item => {
  const tasks = state.value!.tasks.filter(task => task.kind === 'video' && task.targetId === item.id && task.status === 'succeeded' && task.url);
  const task = tasks.find(task => task.id === state.value!.selections['video:' + item.id]) || tasks.at(-1);
  return {
    id: item.id,
    title: item.title,
    target: item.duration,
    locked: item.locked,
    actual: task?.metadata?.status === 'ready' ? task.metadata.duration : undefined
  };
}) || []);

async function adjustDurations(changes: Array<{ id: string; duration: number }>) {
  if (!state.value) return;
  await ctx.command('update', {
    artifacts: {
      ...state.value.artifacts,
      shots: state.value.artifacts.shots.map(item => ({
        ...item,
        duration: changes.find(change => change.id === item.id)?.duration ?? item.duration
      }))
    }
  });
}

function regenerateDurationShot(id: string) {
  void ctx.command('regenerate', {
    requestId: crypto.randomUUID(),
    conversationId: state.value?.conversation?.id || 'default',
    kind: 'video',
    targetId: id
  });
}

const running = computed(() => agentRunning(state.value)), script = ref('');
watch(() => shot.value?.script, value => {
  script.value = value || '';
}, {immediate: true});
const versions = computed(() => props.data.versions as { id: string; url: string }[] || []);
const detail = computed(() => props.data.readStatus || ({
  waiting: '等待上游资料',
  pending: '等待生成',
  submitting: '正在提交',
  queued: '队列中',
  running: '正在生成',
  succeeded: '已完成',
  adopted: '采用已有参考',
  failed: '生成失败',
  submission_unknown: '提交结果待核对',
  cancelled: '已取消',
  detached: '已停止跟踪'
}[String(props.data.taskStatus)] || (kind.value === 'shot' ? `${shot.value?.duration || 0} 秒` : '制作节点')));

async function updateShot(patch: Partial<AgentShot>) {
  if (!state.value || !shot.value || running.value || busy.value) return;
  const next = {...shot.value, ...patch};
  if (JSON.stringify(next) === JSON.stringify(shot.value)) return;
  await ctx.command('update', {
    artifacts: {
      ...state.value.artifacts,
      shots: state.value.artifacts.shots.map(s => s.id === targetId.value ? next : s)
    }
  });
}

async function updateAsset(patch: Partial<AgentAsset>) {
  if (!state.value || !asset.value) return;
  await ctx.command('update', {
    artifacts: {
      ...state.value.artifacts,
      assets: state.value.artifacts.assets.map(a => a.id === targetId.value ? {...a, ...patch} : a)
    }
  });
}

function setLook(characterId: string, lookId: string) {
  if (!shot.value || !state.value) return;
  const assets = state.value.artifacts.assets;
  const assetIds = shot.value.assetIds.filter(id => !assetBelongsTo(assets, id, characterId));
  const characterLooks = (shot.value.characterLooks || []).filter(item => item.characterId !== characterId);
  if (lookId === '__identity') assetIds.push(characterId);
  else if (lookId) {
    assetIds.push(characterId, lookId);
    characterLooks.push({characterId, lookId, viewIds: []});
  }
  void updateShot({assetIds: [...new Set(assetIds)], characterLooks});
}

function toggleView(characterId: string, viewId: string) {
  if (!shot.value) return;
  const binding = shot.value.characterLooks?.find(item => item.characterId === characterId);
  if (!binding) return;
  const viewIds = binding.viewIds?.includes(viewId) ? binding.viewIds.filter(id => id !== viewId) : [...(binding.viewIds || []), viewId];
  const assetIds = viewIds.includes(viewId) ? [...new Set([...shot.value.assetIds, viewId])] : shot.value.assetIds.filter(id => id !== viewId);
  void updateShot({
    assetIds,
    characterLooks: shot.value.characterLooks!.map(item => item.characterId === characterId ? {...item, viewIds} : item)
  });
}

function toggleAsset(id: string) {
  if (shot.value) void updateShot({assetIds: shot.value.assetIds.includes(id) ? shot.value.assetIds.filter(v => v !== id) : [...shot.value.assetIds, id]});
}

function toggleReference(id: string) {
  if (shot.value) void updateShot({referenceIds: shot.value.referenceIds.includes(id) ? shot.value.referenceIds.filter(v => v !== id) : [...shot.value.referenceIds, id]});
}

async function move(delta: number) {
  if (!state.value) return;
  const shots = [...state.value.artifacts.shots], at = shots.findIndex(s => s.id === targetId.value);
  if (at + delta < 0 || at + delta >= shots.length) return;
  [shots[at], shots[at + delta]] = [shots[at + delta]!, shots[at]!];
  await ctx.command('update', {artifacts: {...state.value.artifacts, shots}});
}

function choose(taskId: string) {
  void ctx.command('update', {selection: {kind: kind.value, targetId: targetId.value, taskId}});
}

async function openProductionPreview() {
  if (!state.value || editorDisabled.value || !promptDraft.value.trim()) return;
  sending.value = true;
  try {
    if (!await saveEditor()) return;
    const response = await fetch(`/api/projects/${encodeURIComponent(state.value.projectId)}/agent/production/preview`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({canvasId: state.value.canvasId, kind: kind.value, targetId: targetId.value})
    });
    const json = await response.json();
    if (!response.ok) throw Error(json.message || '生成预览失败');
    productionPlan.value = json.data;
    productionDialog.value = true;
  } catch (error) {
    editorError.value = (error as Error).message;
  } finally { sending.value = false; }
}

async function confirmRegenerate() {
  const plan = productionPlan.value;
  if (!plan) return;
  productionDialog.value = false;
  await ctx.command('regenerate', {
    revision: plan.revision,
    requestId: crypto.randomUUID(),
    conversationId: state.value?.conversation?.id || 'default',
    kind: kind.value,
    targetId: targetId.value
  });
}

function review(status: 'approved' | 'changes_requested') {
  if (!state.value) return;
  const notes = status === 'changes_requested' ? window.prompt('请写明需要修改的问题', currentReview.value?.notes || '') : undefined;
  if (status === 'changes_requested' && !notes?.trim()) return;
  void ctx.command('review', {
    kind: kind.value,
    targetId: targetId.value,
    status,
    notes,
    taskId: currentVersionId.value
  });
}

async function createViews() {
  if (!state.value || !asset.value) return;
  const source = asset.value, existing = new Set(viewsFor(source.id).map(item => item.viewAngle));
  const missing = (['front', 'side', 'back'] as const).filter(angle => !existing.has(angle));
  if (!missing.length) {
    window.alert('正面、侧面和背面视图已创建');
    return;
  }
  const labels = {front: '正面', side: '侧面', back: '背面'};
  const views: AgentAsset[] = missing.map(angle => ({
    id: crypto.randomUUID(),
    kind: 'view',
    title: `${source.title} · ${labels[angle]}`,
    prompt: `保持「${source.title}」当前采用版本的身份、造型、颜色和关键细节，生成${labels[angle]}参考图。${source.kind === 'product' || source.kind === 'prop' ? '保留商品结构、Logo 和文字，需人工核对。' : ''}`,
    parentId: source.id,
    viewAngle: angle,
    storyPhase: source.storyPhase,
    referenceIds: [],
    imageRatio: '3:4',
    locked: false
  }));
  const ok = await ctx.command('update', {
    artifacts: {
      ...state.value.artifacts,
      assets: [...state.value.artifacts.assets, ...views]
    }
  });
  if (ok) ctx.focus(agentNodeId('asset', views[0]!.id));
}

async function createLook() {
  if (!state.value || !asset.value || asset.value.kind !== 'character') return;
  const title = window.prompt('造型名称，例如：通勤便装、夜间制服')?.trim();
  if (!title) return;
  const look: AgentAsset = {
    id: crypto.randomUUID(),
    kind: 'look',
    title,
    prompt: `${asset.value.title}的${title}；保持人物身份和面容一致。`,
    parentId: asset.value.id,
    referenceIds: [],
    locked: false
  };
  const ok = await ctx.command('update', {
    artifacts: {
      ...state.value.artifacts,
      assets: [...state.value.artifacts.assets, look]
    }
  });
  if (ok) ctx.focus(agentNodeId('asset', look.id));
}

function remove(kind: 'shot' | 'asset' | 'reference') {
  void ctx.command('remove', {targets: [{kind, id: targetId.value}]});
}

const crypto = window.crypto;
</script>
<style scoped>
.agentPromptReferences { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 8px; }
.agentPromptReferences .el-image { width: 48px; height: 48px; border-radius: 8px; }
.versionSelect { width: 110px; }
.agentParameterPanel { display: grid; gap: 12px; }
.agentParameterPanel label { display: grid; gap: 6px; }
.agentScriptPanel textarea { box-sizing: border-box; display: block; width: 100%; min-height: 112px; resize: vertical; border: 0; outline: none; background: transparent; color: var(--el-text-color-primary); font: inherit; line-height: 1.65; }
.agentPromptPanel .taskError { margin-top: 8px; }
.cardSettings {
  min-width: 0;
  border: 1px solid var(--h3-border);
  border-radius: 7px;
  padding: 7px 9px
}

.cardSettings > summary {
  font-size: 10px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap
}

.cardSettings[open] > label, .cardSettings[open] > .videoFraming, .cardSettings[open] > button, .cardSettings[open] > small {
  margin-top: 10px
}

.cardSettings .cardResolution {
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: space-between
}

.cardSettings select {
  min-width: 0;
  max-width: 170px
}

.taskMessage {
  font-size: 10px;
  color: var(--h3-text-muted);
  min-width: 0
}

.taskMessage > summary {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap
}

.taskMessage p {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  line-height: 1.6
}

.agentCard {
  display: grid;
  gap: 10px;
  padding: 13px;
  color: var(--h3-text);
  font-size: 12px
}

.agentCard video, .agentCard :deep(.el-image) {
  width: 100%;
  height: 180px;
  border-radius: 7px;
  background: var(--h3-surface-input);
  object-fit: contain
}

.agentCard pre {
  max-height: 220px;
  overflow: auto;
  white-space: pre-wrap;
  word-break: break-word;
  font: inherit;
  line-height: 1.7;
  margin: 0
}

.agentCard small {
  color: var(--h3-text-muted);
  font-size: 10px
}

.agentCard textarea {
  box-sizing: border-box;
  width: 100%;
  min-height: 84px;
  resize: vertical;
  line-height: 1.65
}

.agentCard textarea, .agentCard input, .agentCard select {
  border: 1px solid var(--h3-border);
  border-radius: 6px;
  background: var(--h3-surface-input);
  color: var(--h3-text);
  padding: 6px;
  font: inherit
}

.agentCard button {
  border: 1px solid var(--h3-accent-border);
  background: var(--h3-accent-soft);
  color: var(--h3-accent);
  border-radius: 5px;
  padding: 5px 7px;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 4px
}

.agentCard button:disabled {
  opacity: .45;
  cursor: default
}

.shotFields, .cardActions {
  display: flex;
  align-items: center;
  gap: 7px
}

.shotFields input {
  width: 46px
}

.shotFields label {
  margin-right: auto;
  display: flex;
  align-items: center;
  gap: 4px
}

.agentCard summary {
  cursor: pointer;
  color: var(--h3-text-secondary)
}

.agentCard details label {
  display: flex;
  gap: 5px;
  margin-top: 9px;
  align-items: center
}

.agentCard details label:not(.check) {
  flex-direction: column;
  align-items: stretch
}

.shotComposer {
  display: flex;
  gap: 6px
}

.shotComposer input {
  min-width: 0;
  flex: 1
}

.waiting {
  display: grid;
  place-items: center;
  gap: 12px;
  height: 170px;
  background: var(--h3-surface-raised);
  border: 1px dashed var(--h3-border-strong);
  border-radius: 8px;
  color: var(--h3-text-muted)
}

.taskError {
  color: var(--h3-danger);
  line-height: 1.6;
  margin: 0
}

.cardActions {
  flex-wrap: wrap
}

.cardActions select {
  max-width: 150px
}

.cardActions a {
  color: var(--h3-accent);
  margin-left: auto
}

.assetDescription {
  display: grid;
  gap: 5px
}

.agentCard > label > select {
  max-width: 100%;
  margin-top: 5px
}

.lookBinding, .assetIdentity, .reviewActions {
  display: grid;
  gap: 6px;
  padding: 7px;
  border: 1px solid var(--h3-border);
  border-radius: 7px
}

.lookBinding select {
  width: 100%
}

.lookBinding .viewChoices {
  display: flex;
  flex-wrap: wrap;
  gap: 7px
}

.assetIdentity p {
  margin: 0;
  line-height: 1.5
}

.assetIdentity small button {
  padding: 2px 5px
}

.reviewActions {
  display: flex;
  align-items: center;
  flex-wrap: wrap
}

.reviewActions small {
  flex: 1
}

.productionPlan {
  display: grid;
  gap: 9px;
  max-height: 70vh;
  overflow: auto;
  color: var(--h3-text)
}

.productionPlan p {
  margin: 0;
  line-height: 1.6
}

.productionPlan small {
  color: var(--h3-text-secondary)
}

.productionPlan pre {
  white-space: pre-wrap;
  overflow-wrap: anywhere
}

.productionPlan button {
  justify-self: start;
  padding: 7px 10px;
  border: 1px solid var(--h3-accent-border);
  border-radius: 6px;
  background: var(--h3-accent-soft);
  color: var(--h3-accent);
  cursor: pointer
}

.productionPlan button:disabled {
  opacity: .45
}

.planReference {
  display: flex;
  align-items: center;
  gap: 8px
}

.planReference img {
  width: 65px;
  height: 65px;
  object-fit: contain;
  background: var(--h3-surface-input)
}

.reviewHistory p, .deliveryStatus {
  margin: 5px 0;
  color: var(--h3-text-secondary);
  font-size: 10px;
  line-height: 1.5
}

.agentMedia {
  position: relative;
  overflow: hidden;
  background: transparent
}

.agentMedia.failed {
  outline: 1px solid var(--el-color-danger)
}

.agentMedia > img, .agentMedia :deep(.videoResultPreview>img), .agentMedia :deep(.videoResultPreview>video) {
  display: block;
  width: 100%;
  height: auto;
  max-width: 100%;
  max-height: none;
  object-fit: contain;
  background: transparent
}

.agentMediaEmpty {
  display: grid;
  place-content: center;
  justify-items: center;
  gap: 8px;
  min-width: 180px;
  min-height: 118px;
  color: var(--h3-text-muted);
  font-size: 11px
}

.agentMediaBadge {
  position: absolute;
  left: 8px;
  bottom: 8px;
  padding: 3px 6px;
  border-radius: 5px;
  background: #080c11dd;
  color: #fff;
  font-size: 10px
}

.agentSummary {
  min-height: 110px;
  display: grid;
  align-content: space-between;
  gap: 6px;
  padding: 10px
}

.agentSummary strong {
  font-size: 11px
}

.agentSummary p {
  display: -webkit-box;
  overflow: hidden;
  margin: 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 3;
  color: var(--h3-text-secondary);
  font-size: 11px;
  line-height: 1.6
}

.agentSummary small {
  color: var(--h3-text-muted);
  font-size: 10px
}

.agentDetail {
  display: grid;
  gap: 8px;
  font-size: 11px;
  line-height: 1.6;
  color: var(--h3-text-secondary)
}

.agentDetail p {
  margin: 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere
}
</style>
