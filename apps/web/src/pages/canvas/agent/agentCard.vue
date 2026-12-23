<template>
  <nodeSkeleton :id="id" :data="data" :selected="selected" :node-type="nodeType" :detail="detail" :status-timing="currentTask" :status-timing-status="currentTaskStatus">
    <div class="agentCard nodrag nopan nowheel" @pointerdown.stop @wheel.stop>
      <small v-if="data.shotNumber" class="shotIdentity">镜头 {{ String(data.shotNumber).padStart(2,'0') }} · {{ data.targetDuration }} 秒 · {{ kind === 'shot' ? '脚本' : kind === 'image' ? '来自本镜脚本与参考资产' : '来自本镜分镜图' }}</small>
      <template v-if="kind==='reference' || kind==='brief'">
        <el-image v-if="nodeType==='image' && data.url" :src="data.url" fit="contain" :preview-src-list="[data.url]" preview-teleported />
        <pre v-else>{{ data.text }}</pre><small>{{ data.readStatus || '项目创作资料' }}</small><button v-if="kind==='reference'" :disabled="running||busy" title="从工程移除资料及引用，保留文件和历史" @click="remove('reference')"><IconTrash :size="14" />移除资料</button>
      </template>
      <template v-else-if="kind==='shot'">
        <textarea v-model="script" aria-label="Agent 镜头脚本" :disabled="running || busy || !!shot?.locked" @blur="updateShot({script})" />
        <div class="shotFields"><label>时长<input :value="shot?.duration" type="number" min="0.1" max="15" step="0.1" aria-label="Agent 镜头时长" :disabled="running||busy||!!shot?.locked" @change="updateShot({duration:Number(($event.target as HTMLInputElement).value)})" />秒</label><button title="锁定镜头" :disabled="running||busy" @click="updateShot({locked:!shot?.locked})"><IconLock v-if="shot?.locked" :size="14" /><IconLockOpen v-else :size="14" /></button><button title="向前移动镜头" :disabled="running||busy" @click="move(-1)"><IconArrowUp :size="14" /></button><button title="向后移动镜头" :disabled="running||busy" @click="move(1)"><IconArrowDown :size="14" /></button></div>
        <details><summary>描述、字幕与引用</summary><label>生成描述<textarea :value="shot?.prompt" :disabled="running||busy||!!shot?.locked" @change="updateShot({prompt:($event.target as HTMLTextAreaElement).value})" /></label><label>字幕<input :value="shot?.subtitle" :disabled="running||busy||!!shot?.locked" @change="updateShot({subtitle:($event.target as HTMLInputElement).value})" /></label>
          <label v-for="asset in state?.artifacts.assets" :key="asset.id" class="check"><input type="checkbox" :checked="shot?.assetIds.includes(asset.id)" :disabled="running||busy||!!shot?.locked" @change="toggleAsset(asset.id)" />{{ asset.title }}</label>
          <label v-for="ref in state?.references.filter(r=>r.kind==='image'&&!r.removedAt&&(!r.jobId||shot?.referenceIds.includes(r.id)))" :key="ref.id" class="check"><input type="checkbox" :checked="shot?.referenceIds.includes(ref.id)" :disabled="running||busy||!!shot?.locked" @change="toggleReference(ref.id)" />{{ ref.name }}</label>
        </details>
        <button v-if="selected" :disabled="busy||!!shot?.locked" @click="ctx.openShot?.(targetId)"><IconArrowUp :size="16" />在创作助手中精修</button>
        <button :disabled="running||busy||!!shot?.locked" title="移除镜头及对应的分镜图、视频节点，保留生成文件与历史" @click="remove('shot')"><IconTrash :size="14" />移除镜头</button>
      </template>
      <template v-else>
        <generationTime v-if="data.url && kind==='video'" :timing="selectedTask" status="succeeded"><videoMedia :src="data.url" :metadata="data.mediaMetadata" :generation-duration="Number(selectedTask?.params.duration)" :request-ratio="String(selectedTask?.params.ratio || '')" :keep-duration="shot?.duration" :delivery="state?.artifacts.output" :first-frame-info="selectedTask?.firstFrameInfo" :fit-mode="shot?.framing?.fitMode || state?.settings.videoFit || 'cover'" /></generationTime>
        <videoMedia v-else-if="data.url && kind==='film'" :src="data.url" :metadata="data.mediaMetadata" :delivery="state?.artifacts.output" final />
        <generationTime v-else-if="data.url && (kind==='asset'||kind==='image')" :timing="selectedTask" status="succeeded"><el-image :src="data.url" fit="contain" :preview-src-list="[data.url]" preview-teleported /></generationTime>
        <div v-else class="waiting"><IconMovie v-if="kind==='video'||kind==='film'" :size="26" /><IconPhoto v-else :size="26" /><span>{{ detail }}</span></div>
        <small v-if="kind==='video' && shot">成片保留 {{ shot.duration }} 秒 · {{ selectedTask ? '当前版本生成 ' + selectedTask.params.duration + ' 秒' : '生成前按模型能力映射档位' }}</small>
        <label v-if="kind==='asset'||kind==='image'||kind==='video'" class="cardResolution">{{ kind==='video' ? '视频分辨率' : '图片分辨率' }}
          <select :value="cardResolution" :disabled="running||busy||!!asset?.locked||!!shot?.locked" :aria-label="kind==='video' ? 'Agent 节点视频分辨率' : 'Agent 节点图片分辨率'" @change="changeResolution(($event.target as HTMLSelectElement).value)">
            <option value="">跟随创作设置（{{ inheritedResolutionLabel }}）</option>
            <option v-for="item in resolutionOptions" :key="item.id" :value="item.id" :disabled="item.supported===false">{{ item.label }}{{ item.supported===false ? ' · 不支持' : '' }}</option>
          </select>
        </label>
        <details v-if="kind==='film' && state"><summary>合成前时长检查 · {{ durationClips.length }} 个镜头</summary><durationReview :clips="durationClips" :fps="state.artifacts.output.fps" :settings="state.settings" :disabled="running||busy" @adjust="adjustDurations" @regenerate="regenerateDurationShot" /></details>
        <videoFraming v-if="kind==='video' && shot" :model-value="shot.framing || { fitMode: state?.settings.videoFit || 'cover' }" :ratio="state?.settings.ratio || '16:9'" :image-url="currentFirstFrame" :disabled="running || busy || shot.locked" @update:model-value="updateShot({ framing: $event })" />
        <p v-if="data.message" class="taskError">{{ data.message }}</p>
        <p v-if="data.needsUpdate" class="taskError">引用或设定已修改，继续制作时更新；当前版本仍保留。</p>
        <small v-if="data.modelName">{{ data.modelName }}</small>
        <template v-if="kind==='asset'"><label class="assetDescription">资产设定<textarea :value="asset?.prompt" :disabled="running||busy||!!asset?.locked" @change="updateAsset({prompt:($event.target as HTMLTextAreaElement).value,referenceIds:[...new Set([...(asset?.referenceIds||[]),...(asset?.adoptedReferenceId?[asset.adoptedReferenceId]:[])])],adoptedReferenceId:undefined})" /></label><button :disabled="running||busy" @click="updateAsset({locked:!asset?.locked})"><IconLock v-if="asset?.locked" :size="14" /><IconLockOpen v-else :size="14" />{{ asset?.locked?'已锁定':'锁定资产' }}</button>
          <label>采用参考<select :value="asset?.adoptedReferenceId || ''" :disabled="running||busy||!!asset?.locked" @change="updateAsset({adoptedReferenceId:($event.target as HTMLSelectElement).value||undefined})"><option value="">使用生成结果</option><option v-for="ref in state?.references.filter(r=>r.kind==='image'&&!r.removedAt)" :key="ref.id" :value="ref.id">{{ ref.name }}</option></select></label>
          <button :disabled="running||busy||!!asset?.locked" title="从工程移除资产及引用，保留生成文件与历史" @click="remove('asset')"><IconTrash :size="14" />移除资产</button>
        </template>
        <div class="cardActions"><select v-if="versions.length" :value="data.selectedTaskId" :disabled="running||busy" aria-label="Agent 采用版本" @change="choose(($event.target as HTMLSelectElement).value)"><option v-for="(version,i) in versions" :key="version.id" :value="version.id">版本 {{ i+1 }}{{ version.id===data.selectedTaskId?' · 当前采用':'' }}</option></select><button v-if="kind!=='film'" :disabled="running||busy||!!asset?.locked||!!shot?.locked" @click="regenerate"><IconRefresh :size="14" />{{ data.url?'重新生成':'生成' }}</button><a v-if="data.url" :href="data.url" target="_blank" rel="noopener" download>下载</a><button v-if="kind==='film' && state?.artifacts.shots.length" :disabled="running||busy" @click="ctx.command('film',{requestId:crypto.randomUUID()})">合成草稿</button></div>
      </template>
    </div>
  </nodeSkeleton>
</template>
<script setup lang="ts">
import { computed, inject, ref, watch } from 'vue';
import { IconArrowUp,IconArrowDown,IconLock,IconLockOpen,IconRefresh,IconPhoto,IconMovie,IconTrash } from '@tabler/icons-vue';
import nodeSkeleton from '../nodeSkeleton.vue';
import generationTime from '../../../components/generationTime.vue';
import videoMedia from '../../../components/videoMedia.vue';
import videoFraming from '../../../components/videoFraming.vue';
import durationReview from '../../../components/durationReview.vue';
import type { H3NodeData, NodeType } from '../nodeSpecs';
import { agentRunning, type AgentAsset, type AgentShot } from '../../../../../../shared/agentProject';
import { imageCapability, supportedImageResolution } from '../../../../../../shared/imageGeneration';
import { resolutionTargets, supportedVideoResolution, videoResolutionChoices } from '../../../../../../shared/resolutionProfiles';
import { agentContextKey } from './agentContext';
const props=defineProps<{id:string;data:H3NodeData;selected?:boolean;nodeType:NodeType}>();
const ctx=inject(agentContextKey)!,{state,busy,models}=ctx,kind=computed(()=>props.data.agentKind),targetId=computed(()=>String(props.data.targetId||''));
const shot=computed(()=>state.value?.artifacts.shots.find(s=>s.id===targetId.value)),asset=computed(()=>state.value?.artifacts.assets.find(s=>s.id===targetId.value));
const cardResolution=computed(()=>{const value=kind.value==='asset'?asset.value?.imageResolution:kind.value==='image'?shot.value?.imageResolution:kind.value==='video'?shot.value?.videoResolution:undefined;return !value||value==='model-default'?'':value;});
const inheritedResolution=computed(()=>kind.value==='video'?state.value?.settings.videoResolution||'model-default':state.value?.settings.imageResolution||'model-default');
const inheritedResolutionLabel=computed(()=>inheritedResolution.value==='768p'?'768p · 模型原生':resolutionTargets.find(item=>item.id===inheritedResolution.value)?.label||'模型默认');
const resolutionOptions=computed(()=>{
  const modelId=kind.value==='video'?state.value?.settings.video:state.value?.settings.image;
  const model=models.value.find(item=>item.id===modelId);
  const hasModel=!!modelId;
  if(kind.value==='video')return videoResolutionChoices(model,state.value?.settings.ratio||'16:9').filter(item=>item.id!=='model-default').map(item=>({id:item.id,label:item.label,supported:!hasModel||!model||item.supported}));
  const capability=model?imageCapability(model):undefined;
  return resolutionTargets.map(target=>{const choice=capability?.resolutions.find(item=>item.id===target.id);return {id:target.id,label:target.label,supported:!hasModel||!model||!!choice&&choice.supported!==false&&Object.keys(choice.sizes).length>0};});
});
function changeResolution(value:string){
  if(kind.value==='asset')void updateAsset({imageResolution:value||undefined});
  else if(kind.value==='image')void updateShot({imageResolution:value||undefined});
  else if(kind.value==='video')void updateShot({videoResolution:value||undefined});
}
watch([cardResolution,resolutionOptions,kind],([value,choices])=>{
  if(!value||!choices.some(item=>item.id===value&&item.supported===false))return;
  if(kind.value==='video'){
    const model=models.value.find(item=>item.id===state.value?.settings.video);
    if(model)changeResolution(supportedVideoResolution(model,value,state.value?.settings.ratio||'16:9'));
  }else{
    const model=models.value.find(item=>item.id===state.value?.settings.image);
    if(model){
      const fallback=supportedImageResolution(model,value,state.value?.settings.imageRatio||'16:9');
      changeResolution(resolutionTargets.some(item=>item.id===fallback)?fallback:'');
    }
    else changeResolution('');
  }
});
const selectedTask = computed(() => state.value?.tasks.find(task => task.id === props.data.selectedTaskId));
const currentTask = computed(() => state.value?.tasks.filter(task => task.kind === kind.value && task.targetId === targetId.value).at(-1));
const currentTaskStatus = computed(() => currentTask.value?.status === 'succeeded' ? 'succeeded' : ['failed','cancelled','detached','submission_unknown'].includes(currentTask.value?.status || '') ? 'stopped' : 'running');
const currentFirstFrame = computed(() => { const tasks = state.value?.tasks.filter(task => task.kind === 'image' && task.targetId === targetId.value && task.status === 'succeeded'); return tasks?.find(task => task.id === state.value?.selections['image:' + targetId.value])?.url || tasks?.at(-1)?.url; });
const durationClips = computed(() => state.value?.artifacts.shots.map(item => {
  const tasks = state.value!.tasks.filter(task => task.kind === 'video' && task.targetId === item.id && task.status === 'succeeded' && task.url);
  const task = tasks.find(task => task.id === state.value!.selections['video:' + item.id]) || tasks.at(-1);
  return { id: item.id, title: item.title, target: item.duration, locked: item.locked, actual: task?.metadata?.status === 'ready' ? task.metadata.duration : undefined };
}) || []);
async function adjustDurations(changes: Array<{ id: string; duration: number }>) {
  if (!state.value) return;
  await ctx.command('update', { artifacts: { ...state.value.artifacts, shots: state.value.artifacts.shots.map(item => ({ ...item, duration: changes.find(change => change.id === item.id)?.duration ?? item.duration })) } });
}
function regenerateDurationShot(id: string) { void ctx.command('regenerate', { requestId: crypto.randomUUID(), kind: 'video', targetId: id }); }
const running=computed(()=>agentRunning(state.value)),script=ref('');
watch(()=>shot.value?.script,value=>{script.value=value||'';},{immediate:true});
const versions=computed(()=>props.data.versions as {id:string;url:string}[]||[]);
const detail=computed(()=>props.data.readStatus||({waiting:'等待上游资料',pending:'等待生成',submitting:'正在提交',queued:'队列中',running:'正在生成',succeeded:'已完成',adopted:'采用已有参考',failed:'生成失败',submission_unknown:'提交结果待核对',cancelled:'已取消',detached:'已停止跟踪'}[String(props.data.taskStatus)] || (kind.value==='shot'?`${shot.value?.duration||0} 秒`:'制作节点')));
async function updateShot(patch:Partial<AgentShot>){if(!state.value||!shot.value||running.value||busy.value)return;const next={...shot.value,...patch};if(JSON.stringify(next)===JSON.stringify(shot.value))return;await ctx.command('update',{artifacts:{...state.value.artifacts,shots:state.value.artifacts.shots.map(s=>s.id===targetId.value?next:s)}});}
async function updateAsset(patch:Partial<AgentAsset>){if(!state.value||!asset.value)return;await ctx.command('update',{artifacts:{...state.value.artifacts,assets:state.value.artifacts.assets.map(a=>a.id===targetId.value?{...a,...patch}:a)}});}
function toggleAsset(id:string){if(shot.value)void updateShot({assetIds:shot.value.assetIds.includes(id)?shot.value.assetIds.filter(v=>v!==id):[...shot.value.assetIds,id]});}
function toggleReference(id:string){if(shot.value)void updateShot({referenceIds:shot.value.referenceIds.includes(id)?shot.value.referenceIds.filter(v=>v!==id):[...shot.value.referenceIds,id]});}
async function move(delta:number){if(!state.value)return;const shots=[...state.value.artifacts.shots],at=shots.findIndex(s=>s.id===targetId.value);if(at+delta<0||at+delta>=shots.length)return;[shots[at],shots[at+delta]]=[shots[at+delta]!,shots[at]!];await ctx.command('update',{artifacts:{...state.value.artifacts,shots}});}
function choose(taskId:string){void ctx.command('update',{selection:{kind:kind.value,targetId:targetId.value,taskId}});}
function regenerate(){void ctx.command('regenerate',{requestId:crypto.randomUUID(),kind:kind.value,targetId:targetId.value});}
function remove(kind:'shot'|'asset'|'reference'){void ctx.command('remove',{targets:[{kind,id:targetId.value}]});}
const crypto = window.crypto;
</script>
<style scoped>
.agentCard{display:grid;gap:10px;padding:13px;color:var(--h3-text);font-size:12px}.agentCard video,.agentCard :deep(.el-image){width:100%;height:180px;border-radius:7px;background:var(--h3-surface-input);object-fit:contain}.agentCard pre{max-height:220px;overflow:auto;white-space:pre-wrap;word-break:break-word;font:inherit;line-height:1.7;margin:0}.agentCard small{color:var(--h3-text-muted);font-size:10px}.agentCard textarea{box-sizing:border-box;width:100%;min-height:84px;resize:vertical;line-height:1.65}.agentCard textarea,.agentCard input,.agentCard select{border:1px solid var(--h3-border);border-radius:6px;background:var(--h3-surface-input);color:var(--h3-text);padding:6px;font:inherit}.agentCard button{border:1px solid var(--h3-accent-border);background:var(--h3-accent-soft);color:var(--h3-accent);border-radius:5px;padding:5px 7px;cursor:pointer;display:inline-flex;align-items:center;gap:4px}.agentCard button:disabled{opacity:.45;cursor:default}.shotFields,.cardActions{display:flex;align-items:center;gap:7px}.shotFields input{width:46px}.shotFields label{margin-right:auto;display:flex;align-items:center;gap:4px}.agentCard summary{cursor:pointer;color:var(--h3-text-secondary)}.agentCard details label{display:flex;gap:5px;margin-top:9px;align-items:center}.agentCard details label:not(.check){flex-direction:column;align-items:stretch}.shotComposer{display:flex;gap:6px}.shotComposer input{min-width:0;flex:1}.waiting{display:grid;place-items:center;gap:12px;height:170px;background:var(--h3-surface-raised);border:1px dashed var(--h3-border-strong);border-radius:8px;color:var(--h3-text-muted)}.taskError{color:var(--h3-danger);line-height:1.6;margin:0}.cardActions{flex-wrap:wrap}.cardActions select{max-width:150px}.cardActions a{color:var(--h3-accent);margin-left:auto}.assetDescription{display:grid;gap:5px}.agentCard>label>select{max-width:100%;margin-top:5px}
</style>
