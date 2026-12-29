<template>
  <aside ref="panel" class="creationAssistant" :class="{resizing}" :style="panelStyle" aria-label="创作助手">
    <div v-for="handle in resizeHandles" :key="handle.axis" class="resizeHandle" :class="handle.className" role="button"
         tabindex="0" :aria-label="handle.label" :title="handle.label+'；方向键微调，双击恢复默认大小'"
         @pointerdown.stop="startResize($event,handle.axis)" @pointermove.stop="moveResize"
         @pointerup.stop="finishResize" @pointercancel.stop="finishResize" @lostpointercapture="finishResize"
         @keydown.stop="resizeWithKeys($event,handle.axis)" @dblclick.stop="resetSize"/>
    <header class="assistantHeader">
      <div class="heading">
        <IconSparkles :size="19"/>
        <strong>创作助手</strong></div>
      <div class="headerActions">
        <button title="执行进度" aria-label="查看执行进度" :aria-pressed="tab==='进度'"
                @click="tab=tab==='进度'?'对话':'进度'">
          <IconHistory :size="17"/>
        </button>
        <button title="收起助手" aria-label="收起创作助手" @click="$emit('close')">
          <IconX :size="18"/>
        </button>
      </div>
    </header>
    <div class="subtitle conversationBar">
      <div v-if="state?.conversations?.length" class="conversationPicker">
        <button class="conversationSelect" type="button" aria-label="当前助手对话" aria-haspopup="listbox"
                :aria-expanded="conversationMenuOpen" :disabled="busy||sending"
                @click.stop="conversationMenuOpen = !conversationMenuOpen">
          <span class="conversationDot" aria-hidden="true"/>
          <span class="conversationSelectLabel">{{ currentConversation?.title || '当前对话' }}</span>
          <IconChevronDown :size="14" aria-hidden="true"/>
        </button>
        <div v-if="conversationMenuOpen" class="conversationMenu" role="listbox" aria-label="选择助手对话">
          <button v-for="conversation in state.conversations" :key="conversation.id" type="button" role="option"
                  :aria-selected="conversation.id === conversationId" @click="chooseConversation(conversation.id)">
            <span class="conversationOptionTitle">{{ conversation.title }}</span>
            <IconCheck v-if="conversation.id === conversationId" :size="14" aria-hidden="true"/>
          </button>
        </div>
      </div>
      <div class="conversationActions">
        <button class="conversationAction" type="button" title="新建对话" @click="newConversation">
          <IconPlus :size="13" aria-hidden="true"/>
          新对话
        </button>
        <button class="conversationAction" type="button" title="重命名当前对话" @click="renameCurrent">
          <IconPencil :size="13" aria-hidden="true"/>
          重命名
        </button>
      </div>
      <span class="canvasContext"><i aria-hidden="true"/>{{ canvasName }}</span>
    </div>
    <div v-if="loadError" class="assistantError" role="alert">{{ loadError }}
      <button @click="$emit('retry')">重新连接</button>
    </div>
    <nav v-if="state?.messages.length||displayShots.length||state?.artifacts.assets.length||sourceReferences.length"
         class="views">
      <button v-for="item in ['对话','资产','分镜']" :key="item" :class="{active:tab===item}" @click="tab=item">{{
          item
        }}
      </button>
    </nav>
    <div v-if="tab==='对话'" class="conversationViewport">
      <div ref="messagesEl" class="messages" tabindex="0" aria-label="助手对话记录" @scroll="onMessagesScroll"
           @wheel.passive="onScrollIntent" @touchmove.passive="onScrollIntent" @keydown="onMessagesKeydown"
           @pointerdown="onMessagesPointerDown">
        <div ref="messagesContentEl" class="messageContent" @load.capture="onMediaLoad">
          <p v-if="!state&&!loadError" class="working" role="status">正在读取项目对话……</p>
          <div v-if="state&&!state.messages.length" class="welcome">
            <div class="welcomeIntro">
              <div class="welcomeMark" aria-hidden="true">
                <IconSparkles :size="25"/>
              </div>
              <div class="welcomeCopy"><h2>从一个想法开始</h2>
                <p>一起整理故事、打磨画面，完成你的作品。</p></div>
            </div>
            <button v-for="suggestion in suggestions" :key="suggestion.title" class="suggestion" :disabled="sending"
                    @click="chooseSuggestion(suggestion.prompt)">
              <component :is="suggestion.icon" :size="19"/>
              <span><strong>{{ suggestion.title }}</strong><small>{{ suggestion.description }}</small></span>
              <IconArrowUpRight :size="16"/>
            </button>
            <button v-if="selectedShot" class="suggestion selectedSuggestion" @click="editShot(selectedShot.shotId)">
              <IconFocus2 :size="19"/>
              <span><strong>精修当前镜头</strong><small>{{ selectedShot.title }}</small></span>
              <IconArrowUpRight :size="16"/>
            </button>
          </div>
          <article v-for="message in state?.messages" :key="message.id" class="message" :class="message.role">
            <div class="messageMeta">{{ message.role === 'user' ? '你' : '创作助手' }}<span v-if="message.modelName"> · {{
                message.modelName
              }}</span><span v-if="message.scope"> · 单镜修改</span>
              <button v-if="message.canvasId&&message.canvasId!==canvasId" @click="ctx.focus('',message.canvasId)">
                查看所属画布 ↗
              </button>
            </div>
            <assistantMessage :text="message.text"/>
            <p v-if="message.inputNote" class="inputNote">{{ message.inputNote }}</p>
            <div v-if="message.attachmentIds?.length||message.referenceIds?.length" class="chips"><span
                v-for="id in [...(message.attachmentIds||[]),...(message.referenceIds||[])]" :key="id"><button
                @click="previewReference(id,message)">{{
                message.referenceSnapshots?.find(ref => ref.id === id)?.name || referenceName(id)
              }}</button><button v-if="message.referenceSnapshots?.some(ref=>ref.id===id)"
                                 title="将当时的引用内容加入本轮阅读资料"
                                 @click="restoreHistoricalReference(message.id,id)">恢复版本 ↗</button></span></div>
            <assistantProposal v-if="proposalFor(message.proposalId)" :proposal="proposalFor(message.proposalId)!"
                               :disabled="busy||running||sending" @action="handleProposal"/>
          </article>
          <section v-if="selectedManagedShot" class="iterationActions" aria-label="镜头迭代">
            <header><strong>局部迭代</strong><small>{{ selectedManagedShot.title }}</small></header>
            <div class="resultActions">
              <button :disabled="busy||running" @click="redoSelected('image')">重做分镜图</button>
              <button :disabled="busy||running" @click="redoSelected('video')">重做视频</button>
            </div>
            <p>只重做当前镜头，其他镜头和已采用的原图会复用。</p></section>
          <section v-if="(state?.artifacts.shots.length||0)>1" class="batchActions" aria-label="批量镜头操作">
            <header><strong>批量镜头操作</strong><small>已选 {{ batchShotIds.length }} 个镜头</small></header>
            <div class="batchShotPicker"><label v-for="shot in state?.artifacts.shots" :key="shot.id"><input
                type="checkbox" :checked="batchShotIds.includes(shot.id)" :disabled="busy||running"
                @change="toggleBatchShot(shot.id,($event.target as HTMLInputElement).checked)"/>{{ shot.title }}<small
                v-if="shot.locked">已锁定</small></label></div>
            <div class="resultActions"><select v-model="batchKind" aria-label="批量媒体类型">
              <option value="image">分镜图</option>
              <option value="video">视频</option>
            </select>
              <button :disabled="busy||running||!batchShotIds.length" @click="previewBatch">预览影响范围</button>
              <button v-if="batchPreview" :disabled="busy||running||!batchPreview.canApply||!batchPreview.generateCount"
                      @click="applyBatch">确认补做 {{ batchPreview.generateCount }} 项
              </button>
            </div>
            <ul v-if="batchPreview" class="batchPreview">
              <li v-for="target in batchPreview.targets" :key="target.targetId"><strong>{{
                  target.title
                }}</strong><span>{{ batchActionName(target.action) }}</span><small
                  v-if="target.dependencyError">{{ target.dependencyError }}</small><small
                  v-else-if="target.impact.length">影响：{{ target.impact.join('、') }}</small></li>
            </ul>
            <p v-if="batchPreview?.limitExceeded" class="referenceWarning">本批次需要生成 {{
                batchPreview.generateCount
              }} 项，超过每轮上限 {{ batchPreview.maxTasks }} 项，请缩小选择或调整设置。</p>
            <p v-else-if="batchPreview&&!batchPreview.generateCount&&batchPreview.canApply">
              全部目标均可复用，无需补做。</p>
            <p v-if="batchPreview&&!batchPreview.canApply&&!batchPreview.limitExceeded" class="referenceWarning">
              预览包含锁定、依赖缺失或提交未知的目标，请处理后重新预览。</p></section>
          <section v-if="conversationTasks.length" class="mediaResults" aria-label="本对话媒体结果"><h3>媒体结果</h3>
            <article v-for="task in conversationTasks" :key="task.id" class="mediaResult">
              <header><strong>{{ task.kind === 'asset' ? '资产图片' : task.kind === 'image' ? '分镜图' : '视频' }} ·
                {{ taskTitle(task) }}</strong><small>{{ taskStatusName(task.status) }}</small></header>
              <generationTime v-if="task.kind==='video'&&task.url" :timing="task" status="succeeded">
                <videoMedia :src="task.url" :metadata="task.metadata"
                            :generation-duration="Number(task.params.duration)"
                            :request-ratio="String(task.params.ratio || '')" :keep-duration="shotDuration(task)"
                            :delivery="taskDelivery(task)" :first-frame-info="task.firstFrameInfo"
                            :fit-mode="taskSpace(task)?.artifacts.shots.find(shot => shot.id === task.targetId)?.framing?.fitMode || state?.settings.videoFit || 'cover'"/>
              </generationTime>
              <generationTime v-else-if="task.url" :timing="task" status="succeeded"><img :src="task.url"
                                                                                          :alt="taskTitle(task)"/>
              </generationTime>
              <p v-if="task.error">{{ task.error }}</p>
              <p v-if="task.needsUpdate" class="needsUpdate">后续视频或成片待更新</p><small>{{ task.modelName }} · 任务
              {{ task.id.slice(0, 8) }}</small>
              <p v-if="!task.canvasAvailable">来源画布已删除；历史文件仍可下载。</p>
              <p v-else-if="!task.targetAvailable">目标已删除；此版本仅供查看。</p>
              <p v-else-if="task.targetLocked">目标已锁定，解锁后可采用或重做。</p>
              <div class="resultActions">
                <button v-if="task.canvasAvailable&&task.targetAvailable"
                        @click="ctx.focus(task.nodeId,task.canvasId||canvasId)">定位画布
                </button>
                <button v-if="task.status==='succeeded'&&task.url&&task.targetAvailable"
                        :disabled="busy||running||task.targetLocked||task.selected" @click="adoptTask(task)">
                  {{ task.selected ? '已采用' : '采用此版本' }}
                </button>
                <button v-if="task.status==='succeeded'&&task.versions&&task.versions.length>1"
                        :disabled="busy||running" @click="compareTask(task)">比较版本
                </button>
                <button v-if="['failed','cancelled','detached'].includes(task.status)"
                        :disabled="busy||running||task.targetLocked" @click="retryTask(task)">恢复失败任务
                </button>
                <button v-if="task.targetAvailable&&task.status!=='submission_unknown'"
                        :disabled="busy||running||task.targetLocked" @click="redoTask(task)">重新生成
                </button>
                <a v-if="task.url" :href="task.url" download target="_blank" rel="noopener">下载</a></div>
            </article>
          </section>
          <p v-if="running" class="working" role="status"><span class="pulse"/>{{ stageLabel }} · 本次尝试 {{ elapsed }}
            秒<span v-if="run?.loop?.status==='running'"> · 第 {{ run.loop.rounds }}/{{ run.loop.maxRounds }} 轮</span>
          </p>
        </div>
      </div>
      <button v-if="hasNewContent" class="latestNotice" type="button" aria-label="有新内容，回到最新"
              @click="jumpToLatest">有新内容 · 回到最新
      </button>
    </div>
    <div v-else-if="tab==='资产'" class="messages assetList assetOverview"><p v-if="unusedAssets.length">
      {{ unusedAssets.length }} 项资产尚未用于镜头：{{ unusedAssets.map(asset => asset.title).join('、') }}</p>
      <div v-for="asset in orderedAssets" :key="asset.id" class="assetEntry"><img v-if="assetImage(asset.id)"
                                                                                  class="assetThumbnail"
                                                                                  :src="assetImage(asset.id)"
                                                                                  :alt="asset.title+'当前采用图'"/>
        <button @click="ctx.focus(agentNodeId('asset',asset.id))"><span>{{
            asset.title
          }}</span><small>{{ assetKindName(asset.kind) }}{{
            asset.locked ? ' · 已锁定' : ''
          }}{{ asset.viewAngle ? ' · ' + viewName(asset.viewAngle) : '' }}</small></button>
        <small v-if="asset.parentId">来源：
          <button @click="ctx.focus(agentNodeId('asset',asset.parentId!))">{{ assetName(asset.parentId) }}</button>
        </small><small v-if="asset.storyPhase">剧情阶段：{{ asset.storyPhase }}</small><small
            v-if="asset.clothing">服装：{{ asset.clothing }}</small><small
            v-if="asset.designRationale">设定依据：{{ asset.designRationale }}</small><small
            v-if="usedByShots(asset.id).length">使用镜头：
          <button v-for="shot in usedByShots(asset.id)" :key="shot.id" @click="ctx.focus(shotNodeId(shot.id))">
            {{ shot.title }}
          </button>
        </small></div>
      <p v-if="!state?.artifacts.assets.length">采用方案后，角色、场景和商品资产会显示在这里。</p><strong
          v-if="sourceReferences.length">项目资料</strong>
      <button v-for="reference in sourceReferences" :key="reference.id" @click="previewReference(reference.id)"><span>{{
          reference.name
        }}</span><small>{{
          reference.kind === 'text' ? '查看正文' : reference.observed ? '已理解' : '参考图片'
        }}</small></button>
    </div>
    <div v-else-if="tab==='分镜'" class="messages assetList">
      <div v-for="(shot,index) in displayShots" :key="shot.id" class="assetEntry">
        <button @click="ctx.focus(shotNodeId(shot.id))"><span>{{ index + 1 }} · {{
            shot.title
          }}</span><small>{{ shot.duration }} 秒</small></button>
        <small v-for="binding in shot.characterLooks||[]" :key="binding.characterId">{{
            assetName(binding.characterId)
          }} →
          <button @click="ctx.focus(agentNodeId('asset',binding.lookId))">{{ assetName(binding.lookId) }}</button>
          {{ binding.viewIds?.length ? ' · ' + binding.viewIds.map(assetName).join('、') : '' }}</small></div>
      <p v-if="!displayShots.length">选择画布中的镜头，可以在同一对话里精修。</p></div>
    <div v-else class="messages executionHistory" aria-label="执行进度"><p v-if="!run">
      开始任务后，这里显示实际执行进度。</p>
      <ol v-if="run?.checkpoints?.length">
        <li v-for="checkpoint in run.checkpoints" :key="checkpoint.stage"><strong>{{
            agentStageNames[checkpoint.stage]
          }}</strong><small>{{
            {
              awaiting_confirmation: '等待确认',
              confirmed: '已确认',
              delivered: '已交付'
            }[checkpoint.status]
          }}</small>
          <p>{{ checkpoint.summary }}</p></li>
      </ol>
      <ol>
        <li v-for="activity in activities.slice(-40)" :key="activity.id" :class="activity.status">
          <span>{{ activity.title }}</span><small>{{ activityStatus[activity.status] }}</small></li>
      </ol>
      <p v-if="!activities.length&&run">当前没有工具执行记录。</p></div>
    <div v-if="run&&(running||['paused','failed'].includes(run.status))" class="taskStatus">
      <button class="statusTitle" @click="tab='进度'">{{ stageLabel }}<span v-if="currentTasks.length">{{
          completed
        }}/{{ currentTasks.length }}</span></button>
      <small v-if="run.canvasId&&run.canvasId!==canvasId">任务正在另一张画布执行
        <button @click="ctx.focus('',run.canvasId)">前往 ↗</button>
      </small>
      <p v-if="run.error">{{ run.error }}</p>
      <button v-if="['paused','failed'].includes(run.status)" class="continue"
              :disabled="busy||running||!!run.confirmationInvalidated"
              @click="ctx.command('resume',{canvasId:run.canvasId||canvasId,conversationId})">
        <IconPlayerPlay :size="14"/>
        {{ awaitingConfirmation ? '确认并继续' : '继续处理' }}
      </button>
    </div>
    <div v-if="!state?.resolvedTextModel&&!settings.text&&state" class="modelNotice">先选择文字模型，即可开始创作。
      <button @click="openModelSetup('text')">配置模型 ↗</button>
    </div>
    <p v-if="error" class="assistantError" role="alert">{{ error }}</p>
    <form class="composer" @submit.prevent="send" @dragover="dragAttachments" @drop="dropAttachments">
      <div class="scopeBar">
        <IconFocus2 :size="14"/>
        <select v-model="scopeShotId" aria-label="助手操作范围" :disabled="sending" @change="draftCanvasId=canvasId">
          <option value="">当前画布</option>
          <option v-if="selectedShot" :value="selectedShot.shotId">所选镜头 · {{ selectedShot.title }}</option>
          <option v-if="scopeShotId&&scopeShotId!==selectedShot?.shotId" :value="scopeShotId">已指定镜头 · {{
              scopeTitle
            }}
          </option>
        </select><small v-if="selectionCount>1">已选 {{ selectionCount }} 个镜头，单镜精修请只选一个</small></div>
      <p v-if="draftCanvasId!==canvasId" class="draftOrigin">草稿属于另一张画布。
        <button type="button" @click="ctx.focus('',draftCanvasId)">返回该画布</button>
        <button type="button" @click="draftCanvasId=canvasId;scopeShotId=''">改用当前画布</button>
      </p>
      <creationAttachments ref="files" v-model="attachments" v-model:use-images="settings.useImages" :disabled="sending"
                           @busy="uploading=$event"/>
      <div v-if="referenceIds.length" class="chips">
        <button v-for="id in referenceIds" :key="id" type="button" @click="removeDraftReference(id)">
          {{ referenceName(id) }} ×
        </button>
        <button v-if="staleFileReferences.some(ref=>ref.sourcePath||ref.sourceChanged)" type="button"
                @click="refreshFileReferences">刷新可用引用
        </button>
      </div>
      <p v-if="staleFileReferences.length" class="referenceWarning">引用来源可能已移动、删除或修改：{{
          staleFileReferences.map(ref => ref.name).join('、')
        }}。可刷新有新版本的来源，或从草稿移除后重新加入。</p>
      <p v-if="referenceIds.length" class="referenceHint">本轮阅读资料 {{ referenceIds.length }} 项，含图片
        {{ selectedReadImages.length }} 张。生成参考由资产与镜头的连接单独指定，不会因加入聊天而自动使用。</p>
      <p v-if="readingLimitWarning||generationWarnings.length" class="referenceWarning" role="alert">
        {{ [readingLimitWarning, ...generationWarnings].filter(Boolean).join('；') }}</p>
      <textarea ref="inputEl" v-model="draft" aria-label="创作助手消息" placeholder="描述想创作或调整的内容……"
                :disabled="sending" maxlength="12000" @keydown="onComposerKeydown" @paste="files?.paste($event)"/>
      <div class="composerActions">
        <div class="executionModeRow">
          <el-popover v-model:visible="executionModeMenuOpen" trigger="click" placement="top-start" :width="232"
                      :offset="8" popper-class="executionModePopover" :disabled="sending||busy">
            <template #reference>
              <button class="executionModeTrigger" type="button" aria-label="助手执行方式"
                      :aria-expanded="executionModeMenuOpen" :disabled="sending||busy">
                <span class="executionModeDot" aria-hidden="true"/>
                <span>{{
                    executionModeOptions.find(item => item.value === settings.executionMode)?.label || '先出方案'
                  }}</span>
                <IconChevronDown :size="13" aria-hidden="true"/>
              </button>
            </template>
            <div class="executionModeMenu" role="group" aria-label="助手执行方式">
              <span class="executionModeMenuTitle">执行方式</span>
              <button v-for="item in executionModeOptions" :key="item.value" type="button"
                      :aria-pressed="settings.executionMode === item.value" @click="selectExecutionMode(item.value)">
                <span class="executionModeOptionText"><strong>{{ item.label }}</strong><small>{{
                    item.description
                  }}</small></span>
                <IconCheck v-if="settings.executionMode === item.value" :size="15" aria-hidden="true"/>
              </button>
            </div>
          </el-popover>
        </div>
        <div class="sendActions">
          <button v-if="running" type="button" class="send" title="暂停当前任务" aria-label="暂停创作任务"
                  :disabled="busy" @click="ctx.command('stop',{})">
            <IconPlayerStopFilled :size="16"/>
          </button>
          <button v-else type="submit" class="send" title="发送" aria-label="发送创作消息"
                  :disabled="!ready||!state||busy||sending||uploading||!hasInput">
            <IconArrowUp :size="19"/>
          </button>
          <small class="sendHint">Enter 发送 · Shift+Enter 换行</small>
        </div>
      </div>
      <div class="toolbar">
        <button type="button" title="添加文件或文件夹" aria-label="添加创作附件" :disabled="sending"
                @click="files?.open($event)">
          <IconPaperclip :size="18"/>
        </button>
        <el-popover trigger="click" placement="top" :width="260">
          <template #reference>
            <button type="button" title="引用项目资料" aria-label="引用项目资料">
              <IconAt :size="18"/>
            </button>
          </template>
          <div class="referencePicker"><label v-for="reference in pickableReferences" :key="reference.id"><input
              type="checkbox" :checked="referenceIds.includes(reference.id)" :disabled="sending"
              @change="toggleReference(reference,($event.target as HTMLInputElement).checked)"/>{{
              reference.name
            }}</label><small>{{
              pickableReferences.length ? '选择本轮重点资料，其他项目背景仍可用。' : '可先添加图片或文本附件。'
            }}</small></div>
        </el-popover>
        <agentSettings v-model="settings" :disabled="sending||busy" hide-mode
                       :resolved-name="state?.resolvedTextModel?.name" @manage="openModelSetup('text')"/>
      </div>
    </form>
    <el-dialog v-model="referenceDialog" :title="preview?.name||'项目资料'" width="min(680px,90vw)" append-to-body><p
        v-if="preview?.sourceRevision" class="referenceVersion">内容版本：{{ preview.sourceRevision }}<br
        v-if="preview.sourcePath"/><span v-if="preview.sourcePath">来源：{{ preview.sourcePath }}</span></p><img
        v-if="preview?.kind==='image'" :src="preview.url" class="referenceImage"/>
      <pre v-else class="referenceText">{{ preview?.text }}</pre>
    </el-dialog>
    <el-dialog v-model="versionDialog" title="比较候选版本" width="min(820px,92vw)" append-to-body>
      <div v-if="compareTarget" class="versionCompare">
        <article v-for="version in compareTarget.versions" :key="version.id">
          <generationTime :timing="version" status="succeeded">
            <videoMedia v-if="compareTarget.kind==='video'" :src="version.url" :metadata="version.metadata"
                        :request-ratio="String(version.params?.ratio || '')" :first-frame-info="version.firstFrameInfo"
                        :keep-duration="shotDuration(compareTarget)" :delivery="taskDelivery(compareTarget)"
                        :fit-mode="taskSpace(compareTarget)?.artifacts.shots.find(shot => shot.id === compareTarget?.targetId)?.framing?.fitMode || state?.settings.videoFit || 'cover'"/>
            <img v-else :src="version.url" :alt="version.id"/></generationTime>
          <button :disabled="busy||running||version.id===selectedVersionId" @click="adoptVersion(version.id)">
            {{ version.id === selectedVersionId ? '当前采用' : '采用此版本' }}
          </button>
        </article>
      </div>
    </el-dialog>
  </aside>
</template>
<script setup lang="ts">
import {computed, inject, nextTick, onBeforeUnmount, ref, watch} from 'vue';
import {
  IconSparkles,
  IconX,
  IconAt,
  IconPaperclip,
  IconArrowUp,
  IconPlayerStopFilled,
  IconPlayerPlay,
  IconHistory,
  IconMovie,
  IconPhoto,
  IconFileText,
  IconArrowUpRight,
  IconFocus2,
  IconChevronDown,
  IconCheck,
  IconPlus,
  IconPencil
} from '@tabler/icons-vue';
import {agentContextKey} from './agentContext';
import {
  agentRunning,
  agentNodeId,
  defaultAgentSettings,
  type AgentBatchPreview,
  type AgentProposal,
  type AgentReference,
  type AgentTask,
  type AgentMessage
} from '@h3-video/shared/agentProject';
import {readProjectText, projectFileUrl} from '../../../api/projectFiles';
import type {CreationAttachment} from '@h3-video/shared/creationAttachments';
import type {AssistantShot} from '../shotEditing';
import {agentActivities, agentStageNames} from './agentActivity';
import {readAssistantUi, updateAssistantUi} from './assistantUi';
import {openModelSetup} from '../../../lib/modelSetup';
import creationAttachments from '../../home/creationAttachments.vue';
import agentSettings from './agentSettings.vue';
import assistantMessage from './assistantMessage.vue';
import assistantProposal from './assistantProposal.vue';
import videoMedia from '../../../components/media/videoMedia.vue';
import generationTime from '../../../components/generation/generationTime.vue';
import {useAgentPanelResize} from './useAgentPanelResize';
import {useVueFlow} from '@vue-flow/core';
import {nodeAssetBinding} from '@h3-video/shared/canvasAssets';

const props = defineProps<{
  projectId: string;
  canvasId: string;
  canvasName: string;
  selectedShot?: AssistantShot;
  shotIds?: string[];
  selectionCount: number;
  loadError?: string
}>();
defineEmits<{ close: []; retry: [] }>();
const ctx = inject(agentContextKey)!, {state, busy} = ctx;
const draft = ref(''), attachments = ref<CreationAttachment[]>([]), referenceIds = ref<string[]>([]),
    referenceVersions = ref<Record<string, string>>({}), settings = ref(defaultAgentSettings()), scopeShotId = ref(''),
    draftCanvasId = ref(props.canvasId);
const tab = ref('对话'), error = ref(''), sending = ref(false), uploading = ref(false), ready = ref(false),
    elapsed = ref(0);
const files = ref<InstanceType<typeof creationAttachments>>(), messagesEl = ref<HTMLElement>(),
    inputEl = ref<HTMLTextAreaElement>(), panel = ref<HTMLElement>();

function dragAttachments(event: DragEvent) {
  if (event.dataTransfer?.types.includes('Files')) event.preventDefault();
}

function dropAttachments(event: DragEvent) {
  if (!event.dataTransfer?.types.includes('Files')) return;
  event.preventDefault();
  event.stopPropagation();
  files.value?.drop(event.dataTransfer);
}

const messagesContentEl = ref<HTMLElement>(), hasNewContent = ref(false);
const {
  panelStyle,
  resizing,
  startResize,
  moveResize,
  finishResize,
  resetSize,
  resizeWithKeys
} = useAgentPanelResize(panel, props.projectId);
const resizeHandles = [{axis: 'width', className: 'resizeLeft', label: '调整助手宽度'}, {
  axis: 'height',
  className: 'resizeTop',
  label: '调整助手高度'
}, {axis: 'both', className: 'resizeCorner', label: '调整助手大小'}] as const;
const running = computed(() => agentRunning(state.value)),
    run = computed(() => state.value?.activeRun || state.value?.run),
    sourceReferences = computed(() => state.value ? state.value.references.filter(ref => !ref.removedAt) : []);
const assetName = (id: string) => state.value?.artifacts.assets.find(item => item.id === id)?.title || id;
const assetKindName = (kind: string) => ({
  character: '人物',
  look: '造型',
  view: '视图',
  scene: '场景',
  prop: '道具',
  product: '商品'
} as Record<string, string>)[kind] || kind;
const viewName = (angle: string) => ({
  front: '正面',
  side: '侧面',
  back: '背面',
  face: '脸部',
  detail: '细节',
  triptych: '三视图',
  other: '其他'
} as Record<string, string>)[angle] || angle;
const flow = useVueFlow();
const ordinaryShots = computed(() => {
  const candidates = flow.getNodes.value.filter(node => !node.data.agentManaged && node.data.shotId && ['storyboardShot', 'videoGeneration'].includes(node.type || ''));
  return [...new Set(candidates.map(node => String(node.data.shotId)))].map(id => {
    const node = candidates.find(item => item.type === 'storyboardShot' && item.data.shotId === id) || candidates.find(item => item.data.shotId === id)!;
    return {
      id,
      title: String(node.data.label || '普通镜头'),
      duration: Number(node.data.targetDuration || node.data.duration || 5), ...nodeAssetBinding(flow.getNodes.value, node.id)
    };
  });
});
const displayShots = computed(() => [...(state.value?.artifacts.shots || []), ...ordinaryShots.value]);
const usedByShots = (id: string) => displayShots.value.filter(shot => shot.assetIds.includes(id));
const unusedAssets = computed(() => state.value?.artifacts.assets.filter(asset => !usedByShots(asset.id).length) || []);
const orderedAssets = computed(() => {
  const assets = state.value?.artifacts.assets || [], ordered: typeof assets = [];
  const visit = (parentId?: string) => {
    for (const asset of assets.filter(item => item.parentId === parentId)) {
      ordered.push(asset);
      visit(asset.id);
    }
  };
  visit();
  return [...ordered, ...assets.filter(asset => !ordered.some(item => item.id === asset.id))];
});

function assetImage(id: string) {
  const asset = state.value?.artifacts.assets.find(item => item.id === id);
  if (asset?.adoptedReferenceId) return state.value?.references.find(item => item.id === asset.adoptedReferenceId)?.url;
  const tasks = state.value?.tasks.filter(item => item.kind === 'asset' && item.targetId === id && item.status === 'succeeded' && item.url) || [];
  return tasks.find(item => item.id === state.value?.selections['asset:' + id])?.url || tasks.at(-1)?.url;
}

const shotNodeId = (id: string) => flow.getNodes.value.find(node => !node.data.agentManaged && node.data.shotId === id && node.type === 'storyboardShot')?.id || flow.getNodes.value.find(node => !node.data.agentManaged && node.data.shotId === id)?.id || agentNodeId('shot', id);
const pickableReferences = computed(() => sourceReferences.value.filter(ref => !ref.sourceCanvasId || ref.sourceCanvasId === draftCanvasId.value));
const conversationId = ref(state.value?.conversation?.id || 'default'),
    currentConversation = computed(() => state.value?.conversations?.find(item => item.id === conversationId.value));
const conversationMenuOpen = ref(false);
const executionModeMenuOpen = ref(false);
const executionModeOptions = [
  {value: 'plan', label: '先出方案', description: '先讨论方案，确认后再制作'},
  {value: 'staged', label: '分阶段制作', description: '每阶段完成后等待确认'},
  {value: 'auto', label: '自动制作', description: '按设定连续完成制作'},
] as const;

function selectExecutionMode(mode: (typeof executionModeOptions)[number]['value']) {
  settings.value.executionMode = mode;
  executionModeMenuOpen.value = false;
}

function closeConversationMenu(event: PointerEvent) {
  if (!(event.target as Element).closest('.conversationPicker')) conversationMenuOpen.value = false;
}

document.addEventListener('pointerdown', closeConversationMenu);

async function chooseConversation(id: string) {
  conversationMenuOpen.value = false;
  await switchConversation(id);
}

const conversationTasks = computed(() => state.value?.conversationTasks || []);
const shotIds = computed(() => props.shotIds || []);
const batchShotIds = ref<string[]>([...(props.shotIds || [])]);

function toggleBatchShot(id: string, checked: boolean) {
  batchShotIds.value = checked ? [...new Set([...batchShotIds.value, id])] : batchShotIds.value.filter(value => value !== id);
}

const selectedManagedShot = computed(() => props.selectedShot && state.value?.artifacts.shots.some(shot => shot.id === props.selectedShot?.shotId) ? props.selectedShot : undefined);
const batchKind = ref<'image' | 'video'>('image');
const batchPreview = ref<AgentBatchPreview>();
const versionDialog = ref(false), compareTarget = ref<AgentTask>();
const selectedVersionId = computed(() => {
  const target = compareTarget.value;
  if (!target || !state.value) return;
  const canvasId = target.canvasId || props.canvasId;
  const space = canvasId === state.value.canvasId ? state.value : state.value.workspaces?.[canvasId];
  return space?.selections[target.kind + ':' + target.targetId] || conversationTasks.value.find(task => task.kind === target.kind && task.targetId === target.targetId && task.canvasId === canvasId && task.selected)?.id;
});
const staleFileReferences = ref<AgentReference[]>([]);
const selectedReadImages = computed(() => referenceIds.value.filter(id => state.value?.references.some(ref => ref.id === id && ref.kind === 'image')));
const generationWarnings = ref<string[]>([]);
const readingLimitWarning = computed(() => settings.value.useImages && selectedReadImages.value.length + attachments.value.filter(file => file.kind === 'image').length > 10 ? '本轮新增与选中的图片合计最多 10 张，请减少图片后再发送。' : '');
let generationCheck = 0;

function taskTitle(task: AgentTask) {
  return task.targetTitle || (task.kind === 'asset' ? state.value?.artifacts.assets.find(item => item.id === task.targetId)?.title : state.value?.artifacts.shots.find(item => item.id === task.targetId)?.title) || task.targetId;
}

function taskSpace(task: AgentTask) {
  return task.canvasId && task.canvasId !== state.value?.canvasId ? state.value?.workspaces?.[task.canvasId] : state.value;
}

function taskDelivery(task: AgentTask) {
  return taskSpace(task)?.artifacts.output;
}

function shotDuration(task: AgentTask) {
  return taskSpace(task)?.artifacts.shots.find(shot => shot.id === task.targetId)?.duration || Number(task.params.targetDuration || task.params.duration || 0);
}

function taskStatusName(status: string) {
  return ({
    pending: '等待生成',
    submitting: '正在提交',
    queued: '排队中',
    running: '生成中',
    succeeded: '已完成',
    failed: '失败',
    submission_unknown: '提交结果待核对',
    cancelled: '已取消',
    detached: '已停止跟踪'
  } as Record<string, string>)[status] || status;
}

async function adoptTask(task: AgentTask) {
  await ctx.command('update', {
    canvasId: task.canvasId || props.canvasId,
    selection: {kind: task.kind, targetId: task.targetId, taskId: task.id}
  });
}

async function redoTask(task: AgentTask) {
  await ctx.command('regenerate', {
    requestId: crypto.randomUUID(),
    conversationId: conversationId.value,
    canvasId: task.canvasId || props.canvasId,
    kind: task.kind,
    targetId: task.targetId
  });
}

async function redoSelected(kind: 'image' | 'video') {
  if (!selectedManagedShot.value) return;
  await ctx.command('regenerate', {
    requestId: crypto.randomUUID(),
    conversationId: conversationId.value,
    canvasId: props.canvasId,
    kind,
    targetId: selectedManagedShot.value.shotId
  });
}

async function previewBatch() {
  if (!batchShotIds.value.length || !state.value) return;
  try {
    const response = await fetch(`/api/projects/${encodeURIComponent(props.projectId)}/agent/batch/preview`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        revision: state.value.revision,
        canvasId: props.canvasId,
        kind: batchKind.value,
        targetIds: batchShotIds.value
      })
    });
    const json = await response.json();
    if (!response.ok) throw Error(json.message || '批量预览失败');
    batchPreview.value = json.data;
  } catch (e) {
    error.value = (e as Error).message;
  }
}

async function applyBatch() {
  const plan = batchPreview.value;
  if (!plan || !state.value || !plan.canApply || !plan.generateCount) return;
  const applied = await ctx.command('batch/regenerate', {
    requestId: crypto.randomUUID(),
    conversationId: conversationId.value,
    canvasId: plan.canvasId,
    kind: plan.kind,
    targetIds: plan.targetIds
  });
  if (applied) batchPreview.value = undefined;
}

function batchActionName(action: string) {
  return ({
    reuse: '复用当前版本',
    generate: '需要生成',
    locked: '已锁定',
    uncertain: '提交未知',
    blocked: '依赖缺失'
  } as Record<string, string>)[action] || action;
}

function compareTask(task: AgentTask) {
  compareTarget.value = task;
  versionDialog.value = true;
}

async function adoptVersion(taskId: string) {
  if (!compareTarget.value) return;
  if (await ctx.command('update', {
    canvasId: compareTarget.value.canvasId || props.canvasId,
    selection: {kind: compareTarget.value.kind, targetId: compareTarget.value.targetId, taskId}
  })) versionDialog.value = false;
}

async function retryTask(task: AgentTask) {
  await ctx.command('retry-failed', {
    requestId: crypto.randomUUID(),
    canvasId: task.canvasId || props.canvasId,
    conversationId: conversationId.value,
    kind: task.kind,
    targetId: task.targetId
  });
}

watch(() => shotIds.value.join('|'), () => {
  if (shotIds.value.length) batchShotIds.value = [...shotIds.value];
});
watch(() => [batchShotIds.value.join('|'), batchKind.value, props.canvasId, state.value?.revision, run.value?.id, run.value?.status], () => batchPreview.value = undefined);

async function restoreHistoricalReference(messageId: string, referenceId: string) {
  try {
    const response = await fetch('/api/projects/' + encodeURIComponent(props.projectId) + '/agent/references/restore', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({messageId, referenceId})
    });
    const json = await response.json();
    if (!response.ok) throw Error(json.message || '恢复失败');
    await ctx.switchConversation?.(conversationId.value);
    addReference((json.data as AgentReference).id);
  } catch (e) {
    error.value = (e as Error).message;
  }
}

const hasInput = computed(() => !!draft.value.trim() || attachments.value.length > 0 || referenceIds.value.length > 0),
    activities = computed(() => agentActivities(state.value));
const activityStatus = {running: '执行中', done: '已完成', failed: '失败', interrupted: '已中断'};
const currentTasks = computed(() => (state.value?.activeTasks || state.value?.tasks || []).filter(task => task.createdAt >= (run.value?.startedAt || Infinity))),
    completed = computed(() => currentTasks.value.filter(task => task.status === 'succeeded').length);
const awaitingConfirmation = computed(() => run.value?.checkpoints?.some(item => item.status === 'awaiting_confirmation'));
const stageLabel = computed(() => run.value ? ({
  queued: '正在准备',
  planning: '正在读取资料与规划',
  running: {
    planning: '正在规划',
    assets: '正在准备资产',
    images: '正在制作分镜图',
    video: '正在制作视频',
    film: '正在合成成片'
  }[run.value.phase],
  paused: awaitingConfirmation.value ? '阶段完成，等待确认' : '任务已暂停',
  failed: '需要处理',
  done: '本次任务完成'
}[run.value.status]) : '准备就绪');
const scopeTitle = computed(() => props.selectedShot?.shotId === scopeShotId.value ? props.selectedShot.title : state.value?.artifacts.shots.find(shot => shot.id === scopeShotId.value)?.title || scopeShotId.value);
const suggestions = [{
  title: '整理脚本与分镜',
  description: '把故事变成清晰的镜头方案',
  prompt: '请结合当前画布整理脚本与分镜，先给我方案。',
  icon: IconFileText
}, {
  title: '创作图片素材',
  description: '为角色、场景或商品确定视觉方向',
  prompt: '我想创作图片素材，请先梳理画面内容、风格和可复用的素材。',
  icon: IconPhoto
}, {
  title: '用图片生成视频',
  description: '规划动作、运镜与镜头节奏',
  prompt: '我想用现有图片制作视频，请先规划动作、运镜和时长。',
  icon: IconMovie
}];
const referenceDialog = ref(false), preview = ref<AgentReference>();

function referenceName(id: string) {
  const reference = state.value?.references.find(item => item.id === id);
  return (reference?.name || '项目资料') + (reference?.removedAt ? '（已移除）' : '');
}

function previewReference(id: string, message?: AgentMessage) {
  preview.value = message?.referenceSnapshots?.find(item => item.id === id) as AgentReference | undefined || state.value?.references.find(item => item.id === id);
  referenceDialog.value = !!preview.value;
}

async function refreshFileReferences() {
  for (const ref of staleFileReferences.value) {
    try {
      const nodeSource = ref.sourceCanvasId && ref.sourceNodeId;
      const endpoint = nodeSource ? '/references/nodes' : '/references/' + encodeURIComponent(ref.id) + '/refresh';
      const result = await fetch('/api/projects/' + encodeURIComponent(props.projectId) + '/agent' + endpoint, {
        method: 'POST',
        headers: nodeSource ? {'Content-Type': 'application/json'} : undefined,
        body: nodeSource ? JSON.stringify({canvasId: ref.sourceCanvasId, nodeId: ref.sourceNodeId}) : undefined
      });
      const json = await result.json();
      if (!result.ok) throw Error(json.message || '刷新失败');
      const updated = json.data as AgentReference;
      referenceVersions.value = {...referenceVersions.value, [ref.id]: updated.sourceRevision || ''};
    } catch (e) {
      error.value = '刷新「' + ref.name + '」失败：' + (e as Error).message;
      return;
    }
  }
  await ctx.switchConversation?.(conversationId.value);
  await checkFileReferences();
}

async function checkFileReferences() {
  const refs = referenceIds.value.map(id => state.value?.references.find(ref => ref.id === id)).filter((ref): ref is AgentReference => !!ref);
  const stale: AgentReference[] = [];
  for (const ref of refs) {
    try {
      if (ref.removedAt) throw Error('引用已移除');
      if (!ref.sourcePath) {
        if (ref.sourceCanvasId && ref.sourceNodeId && (ref.sourceMissing || ref.sourceChanged || referenceVersions.value[ref.id] !== ref.sourceRevision)) stale.push(ref);
        continue;
      }
      const revision = ref.kind === 'text' ? (await readProjectText(props.projectId, ref.sourcePath)).revision :
          await fetch(projectFileUrl(props.projectId, ref.sourcePath)).then(async response => {
            if (!response.ok) throw Error('文件不存在');
            return crypto.subtle.digest('SHA-256', await response.arrayBuffer());
          }).then(bytes => [...new Uint8Array(bytes)].map(value => value.toString(16).padStart(2, '0')).join(''));
      if (revision !== (referenceVersions.value[ref.id] || ref.sourceRevision)) stale.push(ref);
    } catch {
      stale.push(ref);
    }
  }
  staleFileReferences.value = stale;
}

async function checkGenerationReferences() {
  const current = ++generationCheck;
  if (!state.value || settings.value.executionMode === 'plan' || !settings.value.useImages) {
    generationWarnings.value = [];
    return [];
  }
  try {
    const warnings: string[] = [];
    for (const kind of ['image', 'video'] as const) {
      const response = await fetch('/api/projects/' + encodeURIComponent(props.projectId) + '/agent/references/preflight', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          canvasId: draftCanvasId.value,
          kind,
          modelId: settings.value[kind],
          useImages: settings.value.useImages
        })
      });
      const json = await response.json();
      if (!response.ok) throw Error(json.message || '参考图检查失败');
      for (const warning of json.data.warnings as {
        title: string;
        error: string
      }[]) warnings.push(`${warning.title}：${warning.error}`);
    }
    if (current === generationCheck) generationWarnings.value = warnings;
    return warnings;
  } catch (e) {
    const warnings = ['媒体参考检查失败：' + (e as Error).message];
    if (current === generationCheck) generationWarnings.value = warnings;
    return warnings;
  }
}

function proposalFor(id?: string) {
  return id ? state.value?.proposals?.find(item => item.id === id) : undefined;
}

async function loadConversationDraft(id: string) {
  const saved = await readAssistantUi(props.projectId),
      draftValue = saved.drafts?.[id] || (id === 'default' ? saved.draft : undefined);
  if (!draftValue) {
    draftId = crypto.randomUUID();
    draft.value = '';
    attachments.value = [];
    referenceIds.value = [];
    referenceVersions.value = {};
    draftCanvasId.value = props.canvasId;
    scopeShotId.value = '';
    settings.value = {...state.value?.settings || defaultAgentSettings(), executionMode: 'plan', mode: 'auto'};
    pendingContent = '';
    return;
  }
  draftId = draftValue.draftId;
  draft.value = draftValue.prompt;
  attachments.value = draftValue.attachments;
  referenceIds.value = draftValue.referenceIds;
  referenceVersions.value = draftValue.referenceVersions || Object.fromEntries(draftValue.referenceIds.map(refId => [refId, state.value?.references.find(ref => ref.id === refId)?.sourceRevision]).filter((item): item is [string, string] => !!item[1]));
  draftCanvasId.value = draftValue.canvasId || props.canvasId;
  scopeShotId.value = draftValue.scopeShotId || '';
  settings.value = {
    ...(draftValue.settings || state.value?.settings || defaultAgentSettings()),
    executionMode: draftValue.settings?.executionMode || 'plan'
  };
  pendingContent = draftValue.pendingContent || '';
}

async function switchConversation(id: string) {
  if (!ctx.switchConversation || id === conversationId.value) return;
  await persist();
  ready.value = false;
  try {
    await ctx.switchConversation(id);
    conversationId.value = id;
    loadedSettings = false;
    await loadConversationDraft(id);
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    ready.value = true;
  }
}

async function newConversation() {
  if (!ctx.createConversation) return;
  await persist();
  ready.value = false;
  try {
    const created = await ctx.createConversation();
    if (created) {
      conversationId.value = created.id;
      await loadConversationDraft(created.id);
    }
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    ready.value = true;
  }
}

async function renameCurrent() {
  if (!ctx.renameConversation) return;
  const title = window.prompt('对话名称', currentConversation.value?.title || '新对话')?.trim();
  if (title) await ctx.renameConversation(conversationId.value, title);
}

async function handleProposal(proposal: AgentProposal, action: 'apply' | 'discard' | 'staged') {
  await ctx.command('proposals', {
    requestId: proposal.id,
    proposalId: proposal.id,
    canvasId: proposal.canvasId,
    action
  });
}

function chooseSuggestion(prompt: string) {
  draft.value = prompt;
  draftCanvasId.value = props.canvasId;
  scopeShotId.value = '';
  inputEl.value?.focus();
}

function editShot(shotId: string) {
  scopeShotId.value = shotId;
  draftCanvasId.value = props.canvasId;
  tab.value = '对话';
  if (!draft.value.trim()) draft.value = '请优化这个镜头，保留人物、场景和起始状态，先给出修改建议。';
  void nextTick().then(() => inputEl.value?.focus());
}

function addReference(id: string, sourceCanvasId?: string) {
  if (!referenceIds.value.includes(id)) referenceIds.value = [...referenceIds.value, id];
  const version = state.value?.references.find(ref => ref.id === id)?.sourceRevision;
  if (version) referenceVersions.value = {...referenceVersions.value, [id]: version};
  if (sourceCanvasId && sourceCanvasId !== draftCanvasId.value) {
    draftCanvasId.value = sourceCanvasId;
    scopeShotId.value = '';
  }
  tab.value = '对话';
  void nextTick().then(() => inputEl.value?.focus());
}

async function toggleReference(ref: AgentReference, checked: boolean) {
  if (!checked) {
    removeDraftReference(ref.id);
    return;
  }
  if (referenceIds.value.includes(ref.id)) return;
  try {
    if (ref.sourceCanvasId && ref.sourceNodeId && !ref.explicitOnly) {
      const response = await fetch('/api/projects/' + encodeURIComponent(props.projectId) + '/agent/references/nodes', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({canvasId: ref.sourceCanvasId, nodeId: ref.sourceNodeId})
      });
      const json = await response.json();
      if (!response.ok) throw Error(json.message || '节点引用创建失败');
      await ctx.switchConversation?.(conversationId.value);
      addReference((json.data as AgentReference).id, ref.sourceCanvasId);
    } else addReference(ref.id, ref.sourceCanvasId);
  } catch (e) {
    error.value = '加入引用失败：' + (e as Error).message;
  }
}

function removeDraftReference(id: string) {
  referenceIds.value = referenceIds.value.filter(value => value !== id);
  const next = {...referenceVersions.value};
  delete next[id];
  referenceVersions.value = next;
}

function openAsset(id: string) {
  tab.value = '资产';
  void nextTick().then(() => {
    const asset = state.value?.artifacts.assets.find(item => item.id === id);
    const button = [...(panel.value?.querySelectorAll('.assetEntry>button') || [])].find(item => item.querySelector('span')?.textContent === asset?.title);
    button?.scrollIntoView({block: 'nearest'});
    (button as HTMLButtonElement | undefined)?.focus();
  });
}

defineExpose({editShot, addReference, openAsset, checkReferences: checkFileReferences});
let draftId: string = crypto.randomUUID(), pendingContent = '', disposed = false, loadedSettings = false;
let followLatest = true, positionLatestOnNextMount = true, savedScrollTop = 0, savedPositionValid = false,
    userScrollIntent = false, scrollEpoch = 0, scrollFrame: number | undefined,
    scrollResizeObserver: ResizeObserver | undefined;
const content = computed(() => JSON.stringify([draft.value, attachments.value.map(file => file.id), referenceIds.value, referenceVersions.value, draftCanvasId.value, scopeShotId.value, Object.fromEntries(Object.entries(settings.value).sort(([a], [b]) => a.localeCompare(b)))]));
const conversationContentFingerprint = computed(() => JSON.stringify([state.value?.messages.map(message => [message.id, message.text.length, message.proposalId]), conversationTasks.value.map(task => [task.id, task.status, task.url])]));

function cancelScrollFrame() {
  if (scrollFrame !== undefined) {
    cancelAnimationFrame(scrollFrame);
    scrollFrame = undefined;
  }
}

function scheduleLatest(force = false) {
  if (disposed || !force && !followLatest) return;
  if (force) {
    followLatest = true;
    hasNewContent.value = false;
  }
  const epoch = scrollEpoch;
  cancelScrollFrame();
  scrollFrame = requestAnimationFrame(() => {
    scrollFrame = undefined;
    const element = messagesEl.value;
    if (disposed || epoch !== scrollEpoch || tab.value !== '对话' || !element || !followLatest) return;
    element.scrollTop = element.scrollHeight;
    positionLatestOnNextMount = false;
    savedPositionValid = false;
    followLatest = true;
    hasNewContent.value = false;
  });
}

function restoreSessionPosition() {
  const element = messagesEl.value;
  if (!element) return;
  if (positionLatestOnNextMount) {
    scheduleLatest(true);
    return;
  }
  cancelScrollFrame();
  const epoch = scrollEpoch, top = savedPositionValid ? savedScrollTop : element.scrollTop;
  scrollFrame = requestAnimationFrame(() => {
    scrollFrame = undefined;
    if (disposed || epoch !== scrollEpoch || tab.value !== '对话' || !messagesEl.value) return;
    const current = messagesEl.value;
    current.scrollTop = followLatest ? current.scrollHeight : Math.min(top, current.scrollHeight);
    savedScrollTop = current.scrollTop;
    savedPositionValid = true;
  });
}

function onMessagesScroll() {
  const element = messagesEl.value;
  if (!element) return;
  const atBottom = element.scrollHeight - element.scrollTop - element.clientHeight <= 36;
  if (atBottom) {
    followLatest = true;
    hasNewContent.value = false;
    savedScrollTop = element.scrollTop;
    savedPositionValid = true;
  } else if (userScrollIntent) {
    followLatest = false;
    cancelScrollFrame();
    savedScrollTop = element.scrollTop;
    savedPositionValid = true;
  }
  userScrollIntent = false;
}

function onScrollIntent(event: WheelEvent | TouchEvent) {
  userScrollIntent = true;
  if (event.type === 'wheel' && (event as WheelEvent).deltaY < 0 && !!messagesEl.value?.scrollTop) {
    followLatest = false;
    cancelScrollFrame();
  }
}

function onMessagesKeydown(event: KeyboardEvent) {
  if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key)) {
    userScrollIntent = true;
    if (['ArrowUp', 'PageUp', 'Home'].includes(event.key) || event.key === ' ' && event.shiftKey) {
      followLatest = false;
      cancelScrollFrame();
    }
  }
}

function onMessagesPointerDown(event: PointerEvent) {
  const element = messagesEl.value;
  if (element && event.clientX >= element.getBoundingClientRect().right - 18) userScrollIntent = true;
}

function onMediaLoad() {
  if (followLatest) scheduleLatest(); else if (messagesEl.value && messagesEl.value.scrollHeight - messagesEl.value.scrollTop - messagesEl.value.clientHeight > 36) hasNewContent.value = true;
}

function jumpToLatest() {
  userScrollIntent = false;
  scheduleLatest(true);
}

async function persist() {
  if (!ready.value) return;
  const current = {
    version: 1 as const,
    draftId,
    projectId: props.projectId,
    prompt: draft.value,
    attachments: JSON.parse(JSON.stringify(attachments.value)),
    referenceIds: [...referenceIds.value],
    referenceVersions: {...referenceVersions.value},
    canvasId: draftCanvasId.value,
    scopeShotId: scopeShotId.value || undefined,
    settings: JSON.parse(JSON.stringify(settings.value)),
    pendingContent
  };
  const saved = await readAssistantUi(props.projectId);
  await updateAssistantUi(props.projectId, {
    draft: conversationId.value === 'default' ? current : saved.draft,
    drafts: {...(saved.drafts || {}), [conversationId.value]: current},
    conversationId: conversationId.value
  });
}

void (async () => {
  try {
    const saved = await readAssistantUi(props.projectId);
    conversationId.value = saved.conversationId || state.value?.conversation?.id || 'default';
    await loadConversationDraft(conversationId.value);
    if (!draft.value && state.value) settings.value = {
      ...state.value.settings,
      executionMode: state.value.settings.executionMode || 'plan'
    };
    loadedSettings = !!saved.draft || !!saved.drafts?.[conversationId.value] || !!state.value;
    await nextTick();
    ready.value = true;
  } catch (e) {
    error.value = '草稿恢复失败：' + (e as Error).message;
    ready.value = true;
  }
})();
watch(() => state.value?.settings, value => {
  if (value && !loadedSettings) {
    settings.value = {...value, executionMode: value.executionMode || 'plan'};
    loadedSettings = true;
  }
}, {immediate: true});
watch(content, () => {
  if (!ready.value) return;
  if (pendingContent && pendingContent !== content.value) {
    draftId = crypto.randomUUID();
    pendingContent = '';
  }
  void persist().catch(e => error.value = e.message);
});
watch(() => settings.value.executionMode, mode => {
  if (mode === 'auto' || mode === 'staged') settings.value.mode = mode;
});
watch(referenceIds, ids => {
  const next = {...referenceVersions.value};
  for (const id of Object.keys(next)) if (!ids.includes(id)) delete next[id];
  for (const id of ids) if (!(id in next)) {
    const version = state.value?.references.find(ref => ref.id === id)?.sourceRevision;
    if (version) next[id] = version;
  }
  if (JSON.stringify(next) !== JSON.stringify(referenceVersions.value)) referenceVersions.value = next;
  if (ready.value) void checkFileReferences();
});
watch(() => [state.value?.revision, draftCanvasId.value, settings.value.image, settings.value.video, settings.value.useImages, settings.value.executionMode], () => {
  void checkGenerationReferences();
}, {immediate: true});
watch(() => state.value?.references, () => {
  if (ready.value && referenceIds.value.length) void checkFileReferences();
});

function resetConversationScroll() {
  scrollEpoch++;
  cancelScrollFrame();
  followLatest = true;
  positionLatestOnNextMount = true;
  savedPositionValid = false;
  userScrollIntent = false;
  hasNewContent.value = false;
  void nextTick().then(() => {
    if (ready.value && messagesEl.value) restoreSessionPosition();
  });
}

watch(conversationId, resetConversationScroll);
watch(() => state.value?.conversation?.id, resetConversationScroll);
watch(tab, (value, previous) => {
  if (previous === '对话' && value !== '对话') {
    const element = messagesEl.value;
    if (element) {
      savedScrollTop = element.scrollTop;
      savedPositionValid = true;
    }
    cancelScrollFrame();
    scrollResizeObserver?.disconnect();
    scrollResizeObserver = undefined;
    scrollEpoch++;
  }
}, {flush: 'sync'});
watch([messagesEl, messagesContentEl, ready], () => {
  scrollResizeObserver?.disconnect();
  scrollResizeObserver = undefined;
  if (!ready.value || !messagesEl.value || !messagesContentEl.value) return;
  let previousContentHeight = messagesContentEl.value.scrollHeight;
  scrollResizeObserver = new ResizeObserver(() => {
    const nextHeight = messagesContentEl.value?.scrollHeight || 0, grown = nextHeight > previousContentHeight + 1;
    previousContentHeight = nextHeight;
    if (followLatest) scheduleLatest(); else if (grown) hasNewContent.value = true;
  });
  scrollResizeObserver.observe(messagesEl.value);
  scrollResizeObserver.observe(messagesContentEl.value);
  restoreSessionPosition();
}, {flush: 'post', immediate: true});
watch(conversationContentFingerprint, async () => {
  if (!ready.value) return;
  const epoch = scrollEpoch;
  await nextTick();
  if (disposed || epoch !== scrollEpoch) return;
  if (followLatest) scheduleLatest(); else hasNewContent.value = true;
});
const timer = setInterval(() => {
  const current = run.value;
  if (!current || !running.value) {
    elapsed.value = 0;
    return;
  }
  const started = current.attemptStartedAt || current.loop?.startedAt || current.startedAt;
  elapsed.value = Math.max(0, Math.floor((Date.now() - started) / 1000));
}, 1000);

function onComposerKeydown(event: KeyboardEvent) {
  if (event.key !== 'Enter' || event.shiftKey || event.isComposing || event.keyCode === 229) return;
  event.preventDefault();
  if (!event.repeat) void send();
}

async function send() {
  if (!ready.value || !state.value || busy.value || running.value || sending.value || uploading.value || !hasInput.value) return;
  error.value = '';
  sending.value = true;
  try {
    if (readingLimitWarning.value) throw Error(readingLimitWarning.value);
    await checkFileReferences();
    if (staleFileReferences.value.length) throw Error('引用来源已移动、删除或修改，请重新选择或刷新引用。');
    await checkGenerationReferences();
    await files.value?.flush();
    await nextTick();
    if (pendingContent && pendingContent !== content.value) draftId = crypto.randomUUID();
    pendingContent = content.value;
    await persist();
    if (await ctx.command('messages', {
      requestId: draftId,
      conversationId: conversationId.value,
      canvasId: draftCanvasId.value,
      scopeShotId: scopeShotId.value || undefined,
      settings: settings.value,
      message: draft.value,
      attachmentIds: attachments.value.map(file => file.id),
      referenceIds: referenceIds.value,
      referenceVersions: Object.fromEntries(referenceIds.value.map(id => [id, referenceVersions.value[id] || state.value?.references.find(ref => ref.id === id)?.sourceRevision]).filter((item): item is [string, string] => !!item[1]))
    })) {
      pendingContent = '';
      draftId = crypto.randomUUID();
      draft.value = '';
      attachments.value = [];
      referenceIds.value = [];
      referenceVersions.value = {};
      await persist();
      tab.value = '对话';
      await nextTick();
      jumpToLatest();
    }
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    sending.value = false;
  }
}

onBeforeUnmount(() => {
  disposed = true;
  scrollEpoch++;
  cancelScrollFrame();
  scrollResizeObserver?.disconnect();
  clearInterval(timer);
  document.removeEventListener('pointerdown', closeConversationMenu);
  void persist().catch(() => undefined);
});
</script>
<style scoped>
.creationAssistant {
  position: absolute;
  right: 14px;
  top: 70px;
  bottom: 14px;
  z-index: 30;
  display: flex;
  flex-direction: column;
  width: min(420px, calc(100% - 28px));
  overflow: hidden;
  border: 1px solid var(--h3-border);
  border-radius: 14px;
  background: var(--h3-surface);
  color: var(--h3-text);
  box-shadow: 0 12px 40px #0004;
  font-size: 12px
}

.assistantHeader {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 17px 17px 7px;
  flex-shrink: 0
}

.heading, .headerActions {
  display: flex;
  align-items: center;
  gap: 8px
}

.heading svg {
  color: var(--h3-accent)
}

.heading strong {
  font-size: 14px;
  font-weight: 600
}

.subtitle {
  padding: 0 18px 12px;
  font-size: 11px;
  color: var(--h3-text-secondary)
}

.conversationBar {
  position: relative;
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  white-space: nowrap
}

.conversationPicker {
  position: relative;
  flex: 0 1 auto;
  min-width: 0
}

.conversationSelect {
  display: flex;
  align-items: center;
  gap: 6px;
  max-width: 180px;
  min-height: 28px;
  padding: 4px 8px;
  border: 1px solid var(--h3-border);
  border-radius: 8px;
  background: var(--h3-surface-raised);
  color: var(--h3-text-secondary);
  font-size: 11px
}

.conversationSelect:hover, .conversationSelect[aria-expanded="true"] {
  border-color: var(--h3-accent-border);
  background: var(--h3-surface-hover);
  color: var(--h3-text)
}

.conversationDot {
  width: 5px;
  height: 5px;
  flex: 0 0 5px;
  border-radius: 50%;
  background: var(--h3-accent)
}

.conversationSelectLabel {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap
}

.conversationMenu {
  position: absolute;
  z-index: 40;
  top: calc(100% + 6px);
  left: 0;
  min-width: 190px;
  max-width: 240px;
  padding: 5px;
  border: 1px solid var(--h3-border);
  border-radius: 10px;
  background: var(--h3-surface-raised);
  box-shadow: 0 12px 28px #0006
}

.conversationMenu button {
  display: flex;
  width: 100%;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 9px;
  border-radius: 7px;
  color: var(--h3-text-secondary);
  font-size: 11px;
  text-align: left
}

.conversationMenu button:hover, .conversationMenu button[aria-selected="true"] {
  background: var(--h3-surface-hover);
  color: var(--h3-text)
}

.conversationOptionTitle {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap
}

.conversationActions {
  display: flex;
  align-items: center;
  gap: 2px;
  flex: 0 0 auto
}

.canvasContext {
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  overflow: hidden;
  color: var(--h3-text-muted);
  text-overflow: ellipsis;
  white-space: nowrap
}

.canvasContext i {
  width: 3px;
  height: 3px;
  flex: 0 0 3px;
  border-radius: 50%;
  background: var(--h3-border-strong)
}

button {
  font: inherit;
  border: 0;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  background: transparent;
  color: inherit;
  border-radius: 6px;
  padding: 6px
}

button:hover {
  background: #ffffff0a
}

button:disabled {
  opacity: .45;
  cursor: default
}

button:focus-visible, select:focus-visible {
  outline: 2px solid var(--h3-accent);
  outline-offset: 2px
}

.headerActions {
  color: var(--h3-text-secondary)
}

.views {
  display: flex;
  gap: 6px;
  border-bottom: 1px solid var(--h3-border);
  padding: 0 14px 9px;
  flex-shrink: 0
}

.views button {
  padding: 5px 10px;
  color: var(--h3-text-secondary)
}

.views .active {
  background: #ffffff09;
  color: var(--h3-text)
}

.conversationViewport {
  position: relative;
  display: flex;
  flex: 1;
  min-height: 60px;
  overflow: hidden
}

.messages {
  width: 100%;
  min-width: 0;
  box-sizing: border-box;
  flex: 1;
  min-height: 0;
  overflow: auto;
  overscroll-behavior: contain;
  padding: 20px 18px 44px;
  scrollbar-width: thin
}

.messageContent {
  min-height: 100%
}

.latestNotice {
  position: absolute;
  z-index: 2;
  left: 50%;
  bottom: 10px;
  transform: translateX(-50%);
  padding: 8px 13px;
  border: 1px solid var(--h3-accent-border);
  border-radius: 999px;
  background: var(--h3-surface-raised);
  box-shadow: 0 4px 14px #0004;
  color: var(--h3-accent);
  white-space: nowrap
}

.latestNotice:hover {
  background: var(--h3-surface-hover)
}

.welcome {
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  padding: 0 4px 12px
}

.welcomeIntro {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 15px
}

.welcomeMark {
  box-sizing: border-box;
  flex: 0 0 44px;
  width: 44px;
  height: 44px;
  border: 1px solid var(--h3-accent-border);
  border-radius: 13px;
  color: var(--h3-accent);
  background: var(--h3-surface-raised);
  display: grid;
  place-items: center
}

.welcome h2 {
  font-size: 17px;
  line-height: 1.4;
  letter-spacing: -.2px;
  margin: 0 0 3px;
  color: var(--h3-text);
  font-weight: 600
}

.welcomeCopy {
  min-width: 0
}

.welcomeCopy p {
  color: var(--h3-text-secondary);
  margin: 0;
  line-height: 1.5;
  font-size: 11px
}

.suggestion {
  display: flex;
  width: 100%;
  align-items: center;
  gap: 12px;
  text-align: left;
  padding: 12px 10px;
  margin: 4px 0;
  border: 1px solid var(--h3-border);
  background: var(--h3-surface-raised);
  border-radius: 10px;
  color: var(--h3-text-secondary)
}

.suggestion span {
  flex: 1;
  min-width: 0
}

.suggestion strong {
  display: block;
  color: var(--h3-text);
  font-weight: 500;
  font-size: 12px
}

.suggestion small {
  display: block;
  margin-top: 5px;
  font-size: 11px;
  color: var(--h3-text-muted);
  line-height: 1.5
}

.suggestion:hover {
  background: var(--h3-surface-hover);
  border-color: var(--h3-accent-border)
}

.selectedSuggestion {
  border-color: var(--h3-accent-border)
}

.message {
  margin-bottom: 24px
}

.messageMeta {
  font-size: 10px;
  color: var(--h3-text-muted);
  margin-bottom: 8px
}

.messageMeta button {
  padding: 0 4px;
  color: var(--h3-accent)
}

.user :deep(.assistantText) {
  margin-left: 16px;
  padding: 9px 12px;
  border: 1px solid var(--h3-border);
  border-radius: 12px;
  background: var(--h3-surface-raised)
}

.inputNote {
  padding: 9px;
  background: var(--h3-surface-raised);
  color: var(--h3-text-secondary);
  border-radius: 7px;
  font-size: 11px;
  line-height: 1.7
}

.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  margin: 8px 0
}

.chips button {
  background: var(--h3-surface-hover);
  color: var(--h3-text-secondary);
  font-size: 10px;
  padding: 5px 7px;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis
}

.working {
  color: var(--h3-info);
  display: flex;
  align-items: center;
  gap: 8px
}

.pulse {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--h3-info);
  animation: pulse 1.4s ease-in-out infinite
}

@keyframes pulse {
  50% {
    opacity: .4
  }
}

.assetList {
  display: flex;
  flex-direction: column;
  gap: 10px
}

.assetList > button {
  justify-content: space-between;
  background: var(--h3-surface-raised);
  padding: 11px;
  text-align: left
}

.assetList small, .assetList > p {
  color: var(--h3-text-secondary)
}

.executionHistory ol {
  padding: 0;
  margin: 0;
  list-style: none
}

.executionHistory li {
  border-left: 2px solid var(--h3-border-strong);
  padding: 3px 10px;
  margin-bottom: 15px;
  line-height: 1.7
}

.executionHistory small {
  display: block;
  color: var(--h3-text-muted)
}

.executionHistory .failed {
  border-color: var(--h3-danger-border)
}

.taskStatus {
  margin: 0 14px 8px;
  padding: 7px 10px;
  max-height: 125px;
  overflow: auto;
  border: 1px solid var(--h3-border);
  border-radius: 8px;
  background: var(--h3-surface-raised);
  flex-shrink: 0
}

.statusTitle {
  display: flex;
  justify-content: space-between;
  width: 100%;
  padding: 2px 0;
  color: var(--h3-text)
}

.taskStatus small {
  color: var(--h3-text-secondary)
}

.taskStatus p {
  color: var(--h3-warning);
  line-height: 1.6;
  margin: 7px 0
}

.continue {
  color: var(--h3-accent)
}

.modelNotice, .assistantError {
  margin: 4px 16px 9px;
  font-size: 11px;
  line-height: 1.65
}

.modelNotice {
  color: var(--h3-text-secondary)
}

.modelNotice button {
  color: var(--h3-accent);
  padding: 0
}

.assistantError {
  color: var(--h3-danger);
  max-height: 90px;
  overflow: auto
}

.composer {
  flex-shrink: 0;
  max-height: 48%;
  overflow: auto;
  margin: 0 12px 12px;
  padding: 10px 12px 8px;
  border: 1px solid var(--h3-border);
  border-radius: 16px;
  background: var(--h3-surface-input)
}

.composer:focus-within {
  border-color: var(--h3-accent-border)
}

.scopeBar {
  display: flex;
  align-items: center;
  gap: 5px;
  flex-wrap: wrap;
  color: var(--h3-text-secondary);
  margin-bottom: 5px
}

.scopeBar select {
  max-width: 100%;
  border: 0;
  font: inherit;
  font-size: 10px;
  color: var(--h3-text-secondary);
  background: transparent;
  padding: 4px 2px;
  outline: none
}

.scopeBar select option {
  background: var(--h3-surface-raised)
}

.scopeBar small {
  font-size: 10px;
  color: var(--h3-text-muted)
}

.composer textarea {
  width: 100%;
  min-height: 65px;
  max-height: 150px;
  box-sizing: border-box;
  resize: vertical;
  border: 0;
  outline: none;
  background: transparent;
  color: var(--h3-text);
  font: inherit;
  line-height: 1.8;
  padding: 4px 0
}

.composer textarea::placeholder {
  color: var(--h3-text-muted)
}

.toolbar {
  display: flex;
  align-items: center;
  gap: 2px;
  min-width: 0;
  margin-top: 6px;
  color: var(--h3-text-secondary)
}

.toolbar :deep(.agentSettingsButton) {
  border: 0;
  background: none;
  padding: 5px;
  font-size: 10px;
  max-width: 180px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap
}

.send {
  display: grid;
  place-items: center;
  border-radius: 50%;
  width: 31px;
  height: 31px;
  flex-shrink: 0;
  background: var(--h3-accent);
  color: var(--h3-accent-ink)
}

.send:hover {
  background: var(--h3-accent-hover)
}

.draftOrigin {
  font-size: 10px;
  color: var(--h3-warning)
}

.draftOrigin button {
  padding: 0 3px
}

.referencePicker {
  display: grid;
  gap: 10px;
  max-height: 280px;
  overflow: auto;
  font-size: 12px
}

.referencePicker small {
  color: var(--h3-text-muted);
  line-height: 1.7
}

.referenceImage {
  display: block;
  max-width: 100%;
  max-height: 65vh;
  margin: auto
}

.referenceText {
  white-space: pre-wrap;
  max-height: 60vh;
  overflow: auto
}

.resizeHandle {
  position: absolute;
  z-index: 2;
  touch-action: none;
  user-select: none
}

.resizeLeft {
  left: 0;
  top: 18px;
  bottom: 18px;
  width: 6px;
  cursor: ew-resize
}

.resizeTop {
  left: 18px;
  right: 18px;
  top: 0;
  height: 6px;
  cursor: ns-resize
}

.resizeCorner {
  left: 0;
  top: 0;
  width: 18px;
  height: 18px;
  cursor: nwse-resize
}

.resizeHandle:hover {
  background: color-mix(in srgb, var(--h3-accent) 13%, transparent)
}

.resizing {
  user-select: none
}

@media (max-width: 760px) {
  .creationAssistant {
    right: 8px;
    width: calc(100% - 16px);
    top: 72px;
    bottom: 92px
  }

  .messages {
    padding: 14px
  }

  .welcome {
    padding-bottom: 10px
  }
}

@media (max-height: 650px) {
  .creationAssistant {
    top: 64px
  }

  .welcomeMark {
    display: none
  }

  .welcome h2 {
    font-size: 16px
  }

  .welcomeIntro {
    margin-bottom: 10px
  }

  .suggestion {
    padding: 8px
  }

  .composer textarea {
    min-height: 40px
  }
}

.subtitle .conversationAction {
  color: var(--h3-text-secondary);
  font-size: 10px;
  padding: 5px 6px
}

.subtitle .conversationAction:hover {
  color: var(--h3-text);
  background: var(--h3-surface-hover)
}

.mediaResults {
  display: grid;
  gap: 10px;
  margin-top: 16px
}

.mediaResults h3 {
  font-size: 12px;
  margin: 0 0 2px;
  color: var(--h3-text-secondary)
}

.mediaResult {
  padding: 10px;
  border: 1px solid var(--h3-border);
  border-radius: 9px;
  background: var(--h3-surface)
}

.mediaResult header, .resultActions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap
}

.mediaResult header small, .mediaResult > small {
  color: var(--h3-text-secondary)
}

.mediaResult img, .mediaResult video {
  display: block;
  max-width: 100%;
  max-height: 220px;
  object-fit: contain;
  margin: 8px auto;
  border-radius: 6px
}

.mediaResult p {
  color: var(--h3-danger)
}

.resultActions {
  justify-content: flex-start;
  margin-top: 8px
}

.resultActions button, .resultActions a {
  color: var(--h3-accent);
  font: inherit;
  font-size: 11px;
  text-decoration: none
}

.iterationActions, .batchActions {
  margin: 12px 0;
  padding: 10px;
  border: 1px solid var(--h3-border);
  border-radius: 9px;
  background: var(--h3-surface)
}

.iterationActions header, .batchActions header {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  color: var(--h3-text)
}

.iterationActions header small, .batchActions header small {
  color: var(--h3-text-secondary)
}

.iterationActions p, .batchActions p {
  margin: 7px 0 0;
  color: var(--h3-text-secondary);
  line-height: 1.6
}

.batchActions select {
  background: var(--h3-surface-raised);
  border: 1px solid var(--h3-border-strong);
  color: var(--h3-text-secondary);
  border-radius: 5px;
  padding: 4px;
  font: inherit;
  font-size: 11px
}

.batchPreview {
  list-style: none;
  margin: 9px 0 0;
  padding: 0;
  display: grid;
  gap: 6px
}

.batchPreview li {
  display: grid;
  grid-template-columns:1fr auto;
  gap: 3px 8px;
  padding: 6px;
  border-radius: 6px;
  background: var(--h3-surface-raised)
}

.batchPreview li span {
  color: var(--h3-accent)
}

.batchPreview li small {
  grid-column: 1/-1;
  color: var(--h3-text-secondary)
}

.needsUpdate {
  color: var(--h3-warning) !important
}

.versionCompare {
  display: grid;
  grid-template-columns:repeat(auto-fit, minmax(220px, 1fr));
  gap: 14px
}

.versionCompare article {
  display: grid;
  gap: 8px;
  padding: 10px;
  border: 1px solid var(--h3-border);
  border-radius: 8px;
  background: var(--h3-surface)
}

.versionCompare img, .versionCompare video {
  width: 100%;
  height: 220px;
  object-fit: contain;
  background: var(--h3-surface-input);
  border-radius: 5px
}

.versionCompare small {
  color: var(--h3-text-secondary)
}

.versionCompare button {
  justify-content: center;
  color: var(--h3-accent);
  background: var(--h3-accent-soft)
}

.batchShotPicker {
  display: grid;
  gap: 5px;
  max-height: 130px;
  overflow: auto;
  margin-top: 8px
}

.batchShotPicker label {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 4px 6px;
  border-radius: 5px;
  background: var(--h3-surface-raised)
}

.batchShotPicker input {
  accent-color: var(--h3-accent)
}

.batchShotPicker small {
  margin-left: auto;
  color: var(--h3-warning)
}

.composerActions {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  margin-top: 2px
}

.executionModeRow {
  display: flex;
  align-items: center;
  min-height: 31px
}

.sendActions {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 5px
}

.sendHint {
  color: var(--h3-text-muted);
  font-size: 9px;
  line-height: 1.5;
  white-space: nowrap
}

.executionModeRow .executionModeTrigger {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 27px;
  padding: 4px 7px;
  border: 1px solid var(--h3-border);
  border-radius: 8px;
  background: var(--h3-surface-raised);
  color: var(--h3-text-secondary);
  font-size: 10px;
  line-height: 1
}

.executionModeRow .executionModeTrigger:hover, .executionModeRow .executionModeTrigger[aria-expanded="true"] {
  border-color: var(--h3-accent-border);
  background: var(--h3-surface-hover);
  color: var(--h3-text)
}

.executionModeDot {
  width: 5px;
  height: 5px;
  flex: 0 0 5px;
  border-radius: 50%;
  background: var(--h3-accent)
}

.assetEntry {
  display: grid;
  gap: 5px;
  padding: 9px;
  border: 1px solid var(--h3-border);
  border-radius: 8px;
  background: var(--h3-surface-raised)
}

.assetEntry > button {
  display: flex;
  justify-content: space-between;
  text-align: left
}

.assetEntry > small {
  line-height: 1.5
}

.assetEntry > small button {
  padding: 1px 3px;
  color: var(--h3-accent)
}

.assetThumbnail {
  width: 100%;
  height: 128px;
  object-fit: contain;
  border-radius: 6px;
  background: var(--h3-surface-input)
}

.assetOverview {
  display: grid;
  grid-template-columns:repeat(auto-fit, minmax(165px, 1fr));
  align-content: start
}

.assetOverview > p, .assetOverview > strong, .assetOverview > button {
  grid-column: 1/-1
}

</style>
<style>
.executionModePopover.el-popper {
  padding: 7px;
  border: 1px solid var(--h3-border);
  border-radius: 11px;
  background: var(--h3-surface-raised);
  box-shadow: 0 12px 28px #0006;
  color: var(--h3-text)
}

.executionModePopover.el-popper .el-popper__arrow::before {
  border-color: var(--h3-border);
  background: var(--h3-surface-raised)
}

.executionModePopover.el-popper .executionModeMenu {
  display: grid;
  gap: 3px
}

.executionModeMenuTitle {
  padding: 3px 8px 5px;
  color: var(--h3-text-muted);
  font-size: 10px
}

.executionModePopover.el-popper .executionModeMenu button {
  display: flex;
  width: 100%;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--h3-text-secondary);
  font: inherit;
  text-align: left;
  cursor: pointer
}

.executionModePopover.el-popper .executionModeMenu button:hover, .executionModeMenu button[aria-pressed="true"] {
  background: var(--h3-surface-hover)
}

.executionModePopover.el-popper .executionModeMenu button svg {
  flex-shrink: 0;
  color: var(--h3-accent)
}

.executionModeOptionText {
  display: grid;
  gap: 3px
}

.executionModeOptionText strong {
  color: var(--h3-text);
  font-size: 11px;
  font-weight: 500
}

.executionModeOptionText small {
  color: var(--h3-text-muted);
  font-size: 10px
}

.executionModePopover.el-popper .executionModeMenu button:focus-visible {
  outline: 2px solid var(--h3-accent);
  outline-offset: 1px
}
</style>
