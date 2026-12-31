<template>
  <div class="plannerPage">
    <header class="plannerTopbar">
      <button class="backButton" type="button" @click="emit('cancel')">
        <IconArrowLeft :size="16"/>
        返回创作台
      </button>
      <div class="stepRail" aria-label="创作步骤">
        <span class="done"><i>1</i>创意描述</span><b/>
        <span class="active"><i>2</i>确认脚本</span><b/>
        <span><i>3</i>生成视频</span>
      </div>
      <span class="localBadge"><i/> 本地运行</span>
    </header>

    <main class="plannerMain">
      <section class="plannerHeading">
        <div>
          <span class="eyebrow">SCRIPT STUDIO</span>
          <h1>把想法拆成<br/><strong>可生成的镜头。</strong></h1>
          <p>所选文本模型会扩写画面、动作与运镜。确认后，每个分镜都会创建一个独立的视频生成卡。</p>
        </div>
        <div class="briefCard">
          <span>原始创意</span>
          <p tabindex="0" aria-label="原始创意全文">{{ prompt }}</p>
          <creationAttachments :model-value="attachments" :use-images="useAttachmentImages" readonly/>
          <small v-if="attachments.some(file => file.kind === 'image')" class="attachmentUsage">{{
              useAttachmentImages ? '图片用于理解创作要求，不会自动设为镜头首帧。' : '图片仅保存为项目素材，本次不传给模型。'
            }}</small>
        </div>
      </section>

      <div v-if="analyzing" class="briefAnalyzing"><span class="spinner"/><strong>正在识别创作要求</strong><small>先确认时长、分镜、人物、风格和声音，再生成分镜脚本</small>
      </div>
      <div v-else-if="analysisError" class="errorState compact"><strong>创作要求识别失败</strong>
        <p>{{ analysisError }}</p>
        <button @click="analyze">重新识别</button>
      </div>

      <section v-if="analysis || plan" class="recognizedPanel">
        <div class="recognizedHeading">
          <div><span>BRIEF DETECTED</span><strong>已识别创作要求</strong></div>
          <small>明确内容已自动选中；未说明的部分由 AI 补充</small></div>
        <div class="detectedChips">
          <button v-for="chip in detectedChips" :key="chip.label" type="button" :title="chip.label + '，点击可编辑'"
                  @click="focusSetting(chip.key)"><b>{{ chip.label }}</b>{{ chip.value }}
          </button>
        </div>
        <div v-if="audioPlan" class="audioSummary">
          <label><b>BGM</b><input v-model="audioPlan.bgm" aria-label="背景音乐方案"/></label>
          <label><b>音效/氛围</b><input v-model="audioPlan.ambience" aria-label="音效和环境音方案"/></label>
          <label><b>旁白</b><input v-model="audioPlan.voice" aria-label="旁白方案"/></label>
          <label><b>字幕节奏/样式</b><input v-model="audioPlan.subtitleStyle" aria-label="字幕节奏和样式"/></label>
        </div>
        <p v-if="!plan && analysis?.explicitShots.length" class="timelineDetected">
          已从原文识别到 {{ analysis.explicitShots.length }}
          个时间段：{{ analysis.explicitShots.map((shot) => shot.duration + '秒').join(' / ') }}，分镜合计
          {{ analyzedTimelineDuration }} 秒。
          <template v-if="analyzedTimelineMismatch">与目标 {{ duration }} 秒不一致时仍会保留原时间段，不会自动拉伸。
          </template>
          生成时将逐条保留原画面、字幕和旁白，再由所选文本模型补充运镜与连续性。
        </p>
        <div v-if="!plan && analysis?.explicitShots.length" class="detectedShotList">
          <article v-for="shot in analysis.explicitShots" :key="shot.title + shot.startTime" class="detectedShot">
            <div class="detectedShotTime">{{ shot.startTime }}–{{ shot.endTime }}s</div>
            <div class="detectedShotBody"><strong>{{ shot.title }}</strong>
              <p>{{ shot.scene }}</p><small v-if="shot.overlayText"><b>后期文案</b>{{ shot.overlayText }}</small><small
                  v-if="shot.screenText"><b>画面文字</b>{{ shot.screenText }}</small><small
                  v-if="shot.subtitle"><b>字幕</b>{{ shot.subtitle }}</small><small v-if="shot.narration"><b>{{
                  shot.voiceType || '旁白'
                }}{{ shot.narrationRole ? ' · ' + shot.narrationRole : '' }}</b>{{ shot.narration }}</small><small
                  v-if="shot.audioCue"><b>声音</b>{{ shot.audioCue }}</small><small
                  v-if="shot.transition"><b>转场</b>{{ shot.transition }}</small></div>
          </article>
        </div>
      </section>

      <section v-if="storyBible" class="storyBible">
        <div class="sectionTitle">
          <div><span>CONTINUITY BIBLE</span>
            <h2>全局连续性设定</h2></div>
          <p>以下设定会自动加入每个镜头的生成提示词</p></div>
        <div class="bibleGrid"><label>故事主线<textarea v-model="storyBible.premise" rows="2"
                                                        @input="markStoryBibleEdited('premise')"/></label><label>人物统一设定<textarea
            v-model="storyBible.characters" rows="2" @input="markStoryBibleEdited('characters')"/></label><label>场景统一设定<textarea
            v-model="storyBible.setting" rows="2"
            @input="markStoryBibleEdited('setting')"/></label><label>视觉统一规则<textarea
            v-model="storyBible.visualRules" rows="2" @input="markStoryBibleEdited('visualRules')"/></label></div>
      </section>

      <section class="settingsBar" aria-label="分镜设置">
        <label><span>目标时长（秒）</span><input ref="durationInput" v-model.number="duration" type="number" min="5"
                                               max="120" step="1"/></label>
        <label
            :title="analysis?.explicitShots.length ? '原文已有明确分镜，数量按原脚本保留；生成后可添加或删除镜头' : ''"><span>分镜数量</span><input
            ref="shotCountInput" v-model.number="shotCount" type="number" min="1" max="24" step="1"
            :disabled="!!analysis?.explicitShots.length"/></label>
        <label><span>画面比例</span><select ref="ratioInput" v-model="ratio" @change="syncVisualSettings">
          <option>16:9</option>
          <option>9:16</option>
          <option>1:1</option>
          <option>4:3</option>
          <option>3:4</option>
        </select></label>
        <label><span>创作节奏</span><select ref="paceInput" v-model="pace" @change="syncVisualSettings">
          <option value="快节奏">快节奏</option>
          <option value="标准">标准</option>
          <option value="舒缓">舒缓</option>
        </select></label>
        <label><span>视觉风格</span><input ref="styleInput" v-model="style" type="text" maxlength="80"
                                           @change="syncVisualSettings"/></label>
        <button class="regenerateButton" type="button" :disabled="loading || analyzing || !analysis"
                @click="regenerate">
          <IconRefresh :size="15"/>
          {{ plan ? '重新规划' : '生成分镜脚本' }}
        </button>
      </section>

      <section v-if="planningStarted || plan" class="scriptSection">
        <div class="sectionTitle">
          <div><span>STORYBOARD</span>
            <h2>分镜脚本</h2></div>
          <p v-if="plan"><i/> {{ plan.model }} · {{ plan.shots.length }} 个镜头 · 成片 {{ totalDuration }} 秒 / 目标
            {{ duration }} 秒</p>
        </div>
        <div v-if="plan && durationMismatch" class="durationNotice">
          <span><strong>时长差异</strong>当前分镜合计 {{ totalDuration }} 秒，与目标 {{
              duration
            }} 秒相差 {{ Math.round(Math.abs(totalDuration - duration) * 10) / 10 }} 秒。</span>
          <button type="button" @click="fitTargetDuration">按目标时长平均调整</button>
        </div>
        <div v-if="plan" class="durationNotice">
          <span>这里保存成片目标时长；实际生成档位会在画布选择视频模型后校验。</span></div>
        <div v-if="plan" class="continuityStatus" :class="{ warning: continuityIssues.length }">
          <span>{{
              continuityIssues.length ? continuityIssues.join('；') : '连续性检查通过：所有镜头已按开始/结束状态串联'
            }}</span>
          <button v-if="continuityIssues.length" type="button" @click="realignContinuity">重新对齐</button>
        </div>
        <div v-if="plan?.textMode === 'rules'" class="durationNotice fallback"><span><strong>本地规则模式</strong>本次未调用模型，已按原文整理分镜。</span>
        </div>

        <div v-if="loading" class="planningState">
          <span class="spinner"/>
          <strong>{{ props.textMode === "rules" ? "正在整理本地规则分镜" : "所选文本模型正在扩充脚本" }}</strong>
          <p>{{
              analysis?.explicitShots.length ? '正在逐条补充景别、运镜、动作细节与连续性，不会重拆已有分镜。' : '正在理解情节、拆分镜头并补充画面与运镜，这可能需要一些时间。'
            }}</p>
        </div>
        <div v-else-if="errorMessage" class="errorState"><strong>脚本暂未生成</strong>
          <p>{{ errorMessage }}</p>
          <button @click="generate">重试</button>
        </div>
        <div v-else-if="plan" class="shotList">
          <article v-for="(shot, index) in plan.shots" :key="shot.id" class="shotCard">
            <div class="shotNumber"><span>{{ String(index + 1).padStart(2, '0') }}</span><i/></div>
            <div class="shotEditor">
              <div class="shotHeader">
                <input v-model="shot.title" aria-label="镜头标题"/>
                <span v-if="shot.startTime !== undefined && shot.endTime !== undefined"
                      class="authoredRange">原稿 {{ shot.startTime }}–{{ shot.endTime }}s</span>
                <label class="durationEditor">成片保留 <input v-model.number="shot.targetDuration" type="number"
                                                              min="0.1" max="120" step="0.1"
                                                              @change="syncShotDuration(shot)"/> 秒</label>
              </div>
              <div class="durationHint"><span>成片目标 {{ shot.targetDuration || shot.duration }} 秒</span><span
                  v-if="shot.durationSource === 'user'" class="userAuthored">用户明确指定</span><span v-else
                                                                                                      class="aiAdded">AI 推荐时长</span><small>生成档位由所选视频模型决定</small>
              </div>
              <label class="fieldLabel">镜头脚本<textarea v-model="shot.script" rows="2" aria-label="镜头脚本正文"
                                                          @input="refreshContinuity(shot)"/></label>
              <div class="dialogueGrid">
                <label class="fieldLabel">字幕<textarea v-model="shot.subtitle" rows="2" placeholder="无字幕"/></label>
                <label class="fieldLabel">{{ shot.voiceType || '旁白' }} <input v-model="shot.narrationRole"
                                                                                class="roleInput"
                                                                                placeholder="说话人/角色（可选）"/><textarea
                    v-model="shot.narration" rows="2" :placeholder="'无' + (shot.voiceType || '旁白')"/></label>
              </div>
              <div v-if="detected?.contentType === 'advertisement' || shot.overlayText" class="dialogueGrid">
                <label class="fieldLabel">后期叠加文案<textarea v-model="shot.overlayText" rows="2"
                                                                placeholder="标题、卖点、价格或 CTA；由后期排版"/></label>
                <label class="fieldLabel">音效 / 配音提示<textarea v-model="shot.audioCue" rows="2"
                                                                   placeholder="音效、配音与节拍提示"/></label>
              </div>
              <label v-if="detected?.contentType === 'advertisement' || shot.transition" class="fieldLabel">转场 / 剪辑交接<textarea
                  v-model="shot.transition" rows="2" placeholder="硬切、闪白、滑动、缩放、淡出定格"/></label>
              <label v-if="shot.screenText" class="fieldLabel">道具/屏幕文字<textarea v-model="shot.screenText"
                                                                                      rows="2"/></label>
              <div class="continuityGrid"><label>开始状态<textarea :value="shot.startState" rows="2" readonly
                                                                   aria-label="自动承接上一镜头结束状态"/></label><label>结束状态<textarea
                  v-model="shot.endState" rows="2" @input="refreshContinuity()"/></label></div>
              <p class="continuityLink" :class="{ first: index === 0 }">
                {{ index === 0 ? '建立人物与场景基准' : '承接上一镜头：开始状态会与上一镜头结束状态保持一致' }}</p>
              <label class="fieldLabel">视频生成提示词 <span class="aiAdded">AI 补充，可编辑</span><textarea
                  v-model="shot.videoPrompt" rows="4" aria-label="视频生成提示词"/></label>
              <div class="shotMeta"><span><b>运镜</b>{{
                  shot.camera
                }}</span><span><b>声音</b>{{ shot.narration ? (shot.narrationRole || '旁白') : '无' }}</span></div>
            </div>
            <button class="deleteShot" type="button" title="删除分镜" @click="removeShot(index)">
              <IconTrash :size="15"/>
            </button>
          </article>
          <button class="addShot" type="button" @click="addShot">
            <IconPlus :size="16"/>
            添加分镜
          </button>
        </div>
      </section>
    </main>

    <footer v-if="plan" class="confirmBar">
      <div><span>下一步</span><strong>生成 {{ plan?.shots.length || 0 }} 个镜头并自动合并成片</strong><small>预计成片
        {{ totalDuration }} 秒 · 合并前按各镜头时长裁剪</small></div>
      <button class="refineButton" type="button"
              :disabled="!plan?.shots.length || loading || submitting || hasUnsupportedDuration"
              @click="confirm(false)">进入画布精修
      </button>
      <button type="button" :disabled="!plan?.shots.length || loading || submitting || hasUnsupportedDuration"
              @click="confirm(true)">{{ submitting ? '正在创建项目…' : '确认并开始生成' }}
        <IconArrowRight :size="17"/>
      </button>
    </footer>
  </div>
</template>

<script setup lang="ts">
import {computed, nextTick, onMounted, onBeforeUnmount, ref, watch} from "vue";
import {ElMessage} from 'element-plus';
import {uiStorage, type StoryboardDraft} from '../../lib/uiStorage';
import {IconArrowLeft, IconArrowRight, IconPlus, IconRefresh, IconTrash} from "@tabler/icons-vue";
import {
  analyzeStoryboard,
  normalizeStoryboardContinuity,
  planStoryboard,
  type StoryBible,
  type StoryboardAnalysis,
  type StoryboardPlan
} from "../../api/storyboard";
import creationAttachments from '../home/creationAttachments.vue';
import type {CreationAttachment} from '@h3-video/shared/creationAttachments';

const props = withDefaults(defineProps<{
  prompt: string;
  submitting?: boolean;
  textMode?: "model" | "rules";
  textModelId?: string;
  attachments?: CreationAttachment[];
  useAttachmentImages?: boolean;
  videoResolution?: string
}>(), {textMode: "rules", textModelId: "", attachments: () => [], useAttachmentImages: true, videoResolution: '720p'});
const attachmentSelection = () => ({
  attachmentIds: props.attachments.map(file => file.id),
  useAttachmentImages: props.useAttachmentImages
});
const emit = defineEmits<{ cancel: []; confirm: [plan: StoryboardPlan, options: { autoGenerate: boolean }] }>();
const normalizedPrompt = props.prompt.replace(/\*\*/g, "");
const explicitMinutes = Number(normalizedPrompt.match(/(\d+(?:\.\d+)?)\s*(?:分钟|分)/)?.[1] || 0);
const explicitSeconds = Number(normalizedPrompt.match(/(?:时长\s*[：:]\s*)?(\d+(?:\.\d+)?)\s*秒/)?.[1] || 0);
const parsedDuration = Math.max(5, Math.min(120, Math.round(explicitMinutes ? explicitMinutes * 60 : explicitSeconds || 15)));
const duration = ref(parsedDuration);
const shotCount = ref(Math.max(1, Math.min(24, Math.round(parsedDuration / 5))));
const ratio = ref("16:9");
const style = ref("电影感");
const pace = ref("标准");
const storyBibleEditedFields = new Set<keyof StoryBible>();
let automaticVisualRuleTokens: string[] = [];
const analyzing = ref(false);
const analysisError = ref("");
const analysis = ref<StoryboardAnalysis>();
const audioPlan = ref<StoryboardPlan["audioPlan"]>();
const storyBible = ref<StoryBible>();
const planningStarted = ref(false);
const loading = ref(false);
const errorMessage = ref("");
const plan = ref<StoryboardPlan>();
const durationInput = ref<HTMLInputElement>();
const shotCountInput = ref<HTMLInputElement>();
const ratioInput = ref<HTMLSelectElement>();
const paceInput = ref<HTMLSelectElement>();
const styleInput = ref<HTMLInputElement>();
const totalDuration = computed(() => plan.value?.shots.reduce((total, shot) => total + Number(shot.targetDuration ?? shot.duration ?? 0), 0) || 0);
const analyzedTimelineDuration = computed(() => Math.round((analysis.value?.explicitShots.reduce((total, shot) => total + Number(shot.duration || 0), 0) || 0) * 10) / 10);
const analyzedTimelineMismatch = computed(() => Math.abs(analyzedTimelineDuration.value - duration.value) > 0.1);
const durationMismatch = computed(() => !!plan.value && Math.abs(totalDuration.value - duration.value) > 0.1);
const hasUnsupportedDuration = computed(() => false);
const detected = computed(() => plan.value?.detected || analysis.value?.detected);
const detectedChips = computed(() => detected.value ? [
  {key: "duration", label: "目标时长", value: duration.value + " 秒"},
  {key: "shotCount", label: "分镜数量", value: shotCount.value + " 个"},
  {key: "ratio", label: "画面比例", value: ratio.value},
  {key: "pace", label: "创作节奏", value: detected.value.paceDetail || pace.value},
  {key: "style", label: "视觉风格", value: style.value},
  ...(detected.value.contentType === "advertisement" ? [{key: "style", label: "内容类型", value: "动态海报广告"}] : []),
  ...(detected.value.characters ? [{key: "style", label: "人物", value: detected.value.characters}] : []),
] : []);
const continuityIssues = computed(() => {
  if (!plan.value) return [] as string[];
  return plan.value.shots.slice(1).flatMap((shot, index) => shot.startState !== plan.value?.shots[index]?.endState ? [`镜头 ${index + 2} 没有承接镜头 ${index + 1} 的结束状态`] : []);
});

async function generate() {
  planningStarted.value = true;
  loading.value = true;
  errorMessage.value = "";
  try {
    const result = await planStoryboard({
      ...attachmentSelection(),
      prompt: props.prompt,
      textMode: props.textMode,
      textModelId: props.textMode === "model" ? props.textModelId : undefined,
      confirmedBrief: analysis.value,
      duration: duration.value,
      shots: shotCount.value,
      ratio: ratio.value,
      style: style.value,
      pace: pace.value
    });
    result.analysisSource = analysis.value?.executionSource;
    result.shots = result.shots.map((shot) => ({
      ...shot,
      script: shot.script || shot.prompt,
      videoPrompt: shot.videoPrompt || shot.prompt,
      targetDuration: Number(shot.targetDuration ?? shot.duration ?? 5),
      duration: Number(shot.targetDuration ?? shot.duration ?? 5),
      modelDuration: shot.modelDuration || modelDurationFor(Number(shot.targetDuration ?? shot.duration ?? 5))
    }));
    result.detected && (result.detected.shotCount = result.shots.length);
    duration.value = result.detected?.targetDuration || result.duration || duration.value;
    ratio.value = result.detected?.ratio || result.ratio || ratio.value;
    style.value = result.detected?.style || result.style || style.value;
    pace.value = result.detected?.pace || pace.value;
    shotCount.value = result.shots.length;
    const plannedAudio = result.audioPlan || {bgm: "", ambience: "", voice: "", subtitleStyle: ""};
    result.audioPlan = {...plannedAudio, ...(audioPlan.value || {})};
    const plannedStoryBible = result.storyBible || analysis.value?.storyBible || {
      premise: "",
      characters: "",
      setting: "",
      visualRules: ""
    };
    result.storyBible = {...plannedStoryBible};
    if (storyBible.value) {
      for (const field of storyBibleEditedFields) result.storyBible[field] = storyBible.value[field];
    }
    plan.value = normalizeStoryboardContinuity(result, props.prompt);
    audioPlan.value = result.audioPlan;
    storyBible.value = {...plan.value.storyBible!};
    automaticVisualRuleTokens = [style.value, pace.value, ratio.value];
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : "分镜规划失败";
  } finally {
    loading.value = false;
  }
}

async function analyze() {
  analyzing.value = true;
  analysisError.value = "";
  try {
    const result = await analyzeStoryboard(props.prompt, {
      ...attachmentSelection(),
      textMode: props.textMode,
      textModelId: props.textMode === "model" ? props.textModelId : undefined
    });
    if (result.detected.contentType === "advertisement" && !result.detected.title) result.detected.title = `${result.detected.targetDuration}秒动态海报广告`;
    analysis.value = result;
    audioPlan.value = {
      ...result.audioPlan,
      bgm: result.detected.bgm || result.audioPlan.bgm,
      ambience: result.detected.ambience || result.audioPlan.ambience,
      voice: result.detected.voice || result.audioPlan.voice,
      subtitleStyle: result.detected.subtitleStyle || result.audioPlan.subtitleStyle
    };
    storyBible.value = {...result.storyBible};
    storyBibleEditedFields.clear();
    automaticVisualRuleTokens = [result.detected.style, result.detected.paceDetail || result.detected.pace, result.detected.ratio];
    duration.value = result.detected.targetDuration;
    shotCount.value = result.detected.shotCount;
    ratio.value = result.detected.ratio;
    style.value = result.detected.style;
    pace.value = result.detected.pace;
  } catch (error) {
    analysisError.value = error instanceof Error ? error.message : "创作要求识别失败";
  } finally {
    analyzing.value = false;
  }
}

function modelDurationFor(value: number): number {
  return Math.max(0.1, Math.round(value * 10) / 10);
}

function applyStoryBibleToPlan() {
  if (!plan.value || !storyBible.value) return;
  plan.value = normalizeStoryboardContinuity({...plan.value, storyBible: {...storyBible.value}}, props.prompt);
}

function markStoryBibleEdited(field: keyof StoryBible) {
  storyBibleEditedFields.add(field);
  applyStoryBibleToPlan();
}

function syncVisualSettings() {
  if (storyBible.value && !storyBibleEditedFields.has("visualRules")) {
    const oldTokens = new Set(automaticVisualRuleTokens.filter(Boolean));
    const preserved = storyBible.value.visualRules
        .split("；")
        .map((item) => item.trim())
        .filter((item) => item && !oldTokens.has(item));
    const nextTokens = [style.value.trim(), pace.value, ratio.value].filter(Boolean);
    storyBible.value.visualRules = [...new Set([...nextTokens, ...preserved])].join("；");
    automaticVisualRuleTokens = nextTokens;
  }
  if (!plan.value) return;
  plan.value.ratio = ratio.value;
  plan.value.style = style.value;
  if (plan.value.detected) {
    plan.value.detected.ratio = ratio.value;
    plan.value.detected.style = style.value;
    plan.value.detected.pace = pace.value;
    plan.value.detected.paceDetail = pace.value;
  }
  applyStoryBibleToPlan();
}

function syncShotDuration(shot: StoryboardPlan["shots"][number]) {
  const target = Math.max(0.1, Math.min(120, Number(shot.targetDuration ?? shot.duration ?? 5)));
  shot.targetDuration = target;
  shot.duration = target;
  shot.modelDuration = modelDurationFor(target);
  shot.durationSource = "user";
}

function fitTargetDuration() {
  if (!plan.value?.shots.length) return;
  if (duration.value > 120) return;
  const weights = plan.value.shots.map((shot) => Math.max(0.1, Number(shot.targetDuration ?? shot.duration ?? 1)));
  const weightTotal = weights.reduce((sum, value) => sum + value, 0);
  let remaining = duration.value;
  plan.value.shots.forEach((shot, index) => {
    const target = index === plan.value!.shots.length - 1
        ? Math.max(0.1, Math.round(remaining * 10) / 10)
        : Math.max(0.1, Math.round((duration.value * weights[index]! / weightTotal) * 10) / 10);
    remaining -= target;
    shot.targetDuration = target;
    shot.duration = target;
    shot.modelDuration = modelDurationFor(target);
    shot.durationSource = "ai";
  });
}

async function regenerate() {
  await generate();
}

function refreshContinuity(editedShot?: StoryboardPlan["shots"][number]) {
  if (editedShot?.script) {
    editedShot.storyBeat = editedShot.script;
    editedShot.action = editedShot.script;
  }
  if (plan.value) plan.value = normalizeStoryboardContinuity(plan.value, props.prompt);
}

function focusSetting(key: string) {
  const refs: Record<string, { value?: HTMLElement }> = {
    duration: durationInput,
    shotCount: shotCountInput,
    ratio: ratioInput,
    pace: paceInput,
    style: styleInput
  };
  const element = refs[key]?.value;
  element?.focus();
  void nextTick(() => element?.scrollIntoView({behavior: "smooth", block: "center"}));
}

function addShot() {
  if (!plan.value || plan.value.shots.length >= 24) return;
  const index = plan.value.shots.length + 1;
  plan.value.shots.push({
    id: crypto.randomUUID(),
    title: `镜头 ${index}`,
    script: "继续推进上一镜头的剧情",
    videoPrompt: "承接上一镜头，继续推进剧情",
    prompt: "承接上一镜头，继续推进剧情",
    duration: 5,
    camera: "中景，缓慢推近",
    narration: ""
  });
  const added = plan.value.shots.at(-1);
  if (added) {
    added.targetDuration = 5;
    added.modelDuration = 5;
    added.durationSource = "ai";
  }
  shotCount.value = plan.value.shots.length;
  plan.value.detected && (plan.value.detected.shotCount = plan.value.shots.length);
  plan.value = normalizeStoryboardContinuity(plan.value, props.prompt);
}

function removeShot(index: number) {
  if (!plan.value?.shots.length || plan.value.shots.length <= 1) return;
  plan.value.shots.splice(index, 1);
  shotCount.value = plan.value.shots.length;
  plan.value.detected && (plan.value.detected.shotCount = plan.value.shots.length);
  plan.value = normalizeStoryboardContinuity(plan.value, props.prompt);
}

function realignContinuity() {
  if (plan.value) plan.value = normalizeStoryboardContinuity(plan.value, props.prompt);
}

function confirm(autoGenerate: boolean) {
  if (!plan.value?.shots.length || hasUnsupportedDuration.value) return;
  syncVisualSettings();
  const normalized = normalizeStoryboardContinuity({
    ...plan.value,
    id: plan.value.id || crypto.randomUUID(),
    duration: duration.value,
    ratio: ratio.value,
    style: style.value
  }, props.prompt);
  emit("confirm", {...normalized, videoResolution: props.videoResolution}, {autoGenerate});
}

let draftId = '';
let disposed = false;
let draftReady = false;

async function flushDraft() {
  if (!draftReady) return;
  const draft = await uiStorage.get('h3-creation-draft-v1');
  // A completed creation clears this draft before navigating to its new canvas.
  if (!draft || draft.draftId !== draftId) return;
  const storyboard: StoryboardDraft = {
    duration: duration.value,
    shotCount: shotCount.value,
    ratio: ratio.value,
    style: style.value,
    pace: pace.value,
    analysis: analysis.value,
    plan: plan.value,
    audioPlan: audioPlan.value,
    storyBible: storyBible.value,
    editedFields: [...storyBibleEditedFields],
    automaticVisualRuleTokens
  };
  await uiStorage.set('h3-creation-draft-v1', {...draft, storyboard});
}

watch([duration, shotCount, ratio, style, pace, analysis, plan, audioPlan, storyBible], () => {
  if (!draftReady || disposed) return;
  void flushDraft().catch(() => ElMessage.error('分镜草稿保存失败，请重试'));
}, {deep: true, flush: 'sync'});
onMounted(async () => {
  const draft = await uiStorage.get('h3-creation-draft-v1');
  if (disposed) return;
  draftId = draft?.draftId || '';
  const saved = draft?.storyboard;
  if (saved && Number.isFinite(saved.duration) && saved.shotCount >= 1 && (!saved.plan || Array.isArray(saved.plan.shots))) {
    duration.value = saved.duration;
    shotCount.value = saved.shotCount;
    ratio.value = saved.ratio;
    style.value = saved.style;
    pace.value = saved.pace;
    analysis.value = saved.analysis;
    plan.value = saved.plan;
    audioPlan.value = saved.audioPlan;
    storyBible.value = saved.storyBible;
    for (const field of saved.editedFields || []) storyBibleEditedFields.add(field);
    automaticVisualRuleTokens = saved.automaticVisualRuleTokens || [];
  }
  if (!analysis.value && !plan.value) await analyze();
  if (disposed) return;
  await nextTick();
  draftReady = true;
  await flushDraft().catch(() => ElMessage.error('分镜草稿保存失败，请重试'));
});
onBeforeUnmount(() => {
  disposed = true;
});
defineExpose({flushDraft});
</script>

<style scoped>
.briefCard {
  min-width: 0;
}

.briefCard :deep(.creationAttachments) {
  margin: 16px 0 0;
}

.attachmentUsage {
  display: block;
  margin-top: 10px;
  color: var(--h3-text-secondary);
  font-size: 11px;
  line-height: 1.6;
}

.plannerPage {
  --accent: var(--h3-accent);
  min-height: 100dvh;
  padding-bottom: 92px;
  background: var(--h3-bg-page);
  color: var(--h3-text)
}

.plannerTopbar {
  position: sticky;
  top: 0;
  z-index: 5;
  display: grid;
  grid-template-columns:1fr auto 1fr;
  align-items: center;
  height: 58px;
  padding: 0 34px;
  border-bottom: 1px solid var(--h3-border);
  background: color-mix(in srgb, var(--h3-bg-page) 91%, transparent);
  backdrop-filter: blur(12px)
}

.backButton {
  display: flex;
  align-items: center;
  gap: 7px;
  width: max-content;
  border: 0;
  background: none;
  color: var(--h3-text-secondary);
  font-size: 12px;
  cursor: pointer
}

.backButton:hover {
  color: #fff
}

.stepRail {
  display: flex;
  align-items: center;
  gap: 10px;
  color: var(--h3-text-muted);
  font-size: 11px
}

.stepRail span {
  display: flex;
  align-items: center;
  gap: 6px;
  white-space: nowrap
}

.stepRail i {
  display: grid;
  width: 20px;
  height: 20px;
  place-items: center;
  border: 1px solid var(--h3-border);
  border-radius: 50%;
  font-style: normal
}

.stepRail b {
  width: 32px;
  height: 1px;
  background: var(--h3-border)
}

.stepRail .done, .stepRail .active {
  color: var(--h3-text-secondary)
}

.stepRail .done i {
  border-color: var(--h3-success-border);
  color: var(--h3-success)
}

.stepRail .active i {
  border-color: var(--accent);
  background: var(--accent);
  color: var(--h3-accent-ink)
}

.localBadge {
  justify-self: end;
  color: var(--h3-text-muted);
  font-size: 11px
}

.localBadge i, .sectionTitle p i {
  display: inline-block;
  width: 7px;
  height: 7px;
  margin-right: 7px;
  border-radius: 50%;
  background: var(--h3-success)
}

.plannerMain {
  width: min(1120px, calc(100% - 56px));
  margin: 0 auto;
  padding: 48px 0
}

.plannerHeading {
  display: grid;
  grid-template-columns:1.2fr .8fr;
  gap: 50px;
  align-items: end;
  margin-bottom: 34px
}

.eyebrow, .sectionTitle > div > span {
  color: var(--h3-text-muted);
  font-size: 10px;
  letter-spacing: 2.4px
}

.plannerHeading h1 {
  margin: 14px 0 12px;
  font-size: 45px;
  line-height: 1.08;
  letter-spacing: -1.8px
}

.plannerHeading h1 strong {
  color: var(--accent);
  font-weight: 600
}

.plannerHeading > div > p {
  max-width: 600px;
  margin: 0;
  color: var(--h3-text-secondary);
  font-size: 13px;
  line-height: 1.8
}

.briefCard {
  padding: 18px 20px;
  border: 1px solid var(--h3-border);
  border-radius: 12px;
  background: var(--h3-surface-raised)
}

.briefCard span {
  color: var(--h3-text-muted);
  font-size: 10px;
  letter-spacing: 1.5px
}

.briefCard p {
  max-height: 6.8em;
  margin: 10px 0 0 !important;
  padding-right: 8px;
  overflow-x: hidden;
  overflow-y: auto;
  color: var(--h3-text-secondary) !important;
  font-size: 12px !important;
  line-height: 1.7 !important;
  overflow-wrap: anywhere;
  scrollbar-color: var(--h3-border-strong) var(--h3-surface-raised);
  scrollbar-width: thin;
  white-space: pre-wrap
}

.briefCard p:focus-visible {
  outline: 1px solid var(--h3-accent-border);
  outline-offset: 4px
}

.briefCard p::-webkit-scrollbar {
  width: 6px
}

.briefCard p::-webkit-scrollbar-track {
  border-radius: 6px;
  background: var(--h3-surface-raised)
}

.briefCard p::-webkit-scrollbar-thumb {
  border-radius: 6px;
  background: var(--h3-border-strong)
}

.briefCard p::-webkit-scrollbar-thumb:hover {
  background: var(--h3-border-strong)
}

.settingsBar {
  display: grid;
  grid-template-columns:repeat(4, minmax(0, 1fr)) auto;
  gap: 10px;
  padding: 13px;
  border: 1px solid var(--h3-border);
  border-radius: 12px;
  background: var(--h3-surface)
}

.settingsBar label {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 0 10px;
  border-right: 1px solid var(--h3-border)
}

.settingsBar label span {
  color: var(--h3-text-muted);
  font-size: 9px
}

.settingsBar select, .shotHeader select {
  border: 0;
  outline: 0;
  background: var(--h3-surface);
  color: var(--h3-text);
  font-size: 12px
}

.regenerateButton {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 14px;
  border: 1px solid var(--h3-border);
  border-radius: 8px;
  background: var(--h3-surface-raised);
  color: var(--h3-text-secondary);
  font-size: 11px;
  cursor: pointer
}

.regenerateButton:hover {
  border-color: var(--h3-accent-border);
  color: var(--accent)
}

.regenerateButton:disabled {
  opacity: .5
}

.scriptSection {
  margin-top: 34px
}

.sectionTitle {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  margin-bottom: 16px
}

.sectionTitle h2 {
  margin: 5px 0 0;
  font-size: 24px
}

.sectionTitle p {
  margin: 0;
  color: var(--h3-text-muted);
  font-size: 11px
}

.planningState, .errorState {
  display: flex;
  min-height: 300px;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--h3-border);
  border-radius: 14px;
  background: var(--h3-surface);
  text-align: center
}

.planningState strong, .errorState strong {
  margin-top: 14px;
  font-size: 15px
}

.planningState p, .errorState p {
  color: var(--h3-text-muted);
  font-size: 11px
}

.spinner {
  width: 24px;
  height: 24px;
  border: 2px solid var(--h3-border);
  border-top-color: var(--accent);
  border-radius: 50%;
  animation: spin .8s linear infinite
}

@keyframes spin {
  to {
    transform: rotate(360deg)
  }
}

.errorState button {
  padding: 7px 16px;
  border: 0;
  border-radius: 6px;
  background: var(--accent);
  cursor: pointer
}

.shotList {
  display: grid;
  gap: 12px
}

.shotCard {
  position: relative;
  display: grid;
  grid-template-columns:64px minmax(0, 1fr) 30px;
  gap: 14px;
  padding: 18px;
  border: 1px solid var(--h3-border);
  border-radius: 14px;
  background: var(--h3-surface)
}

.shotCard:focus-within {
  border-color: var(--h3-accent-border)
}

.shotNumber {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 9px;
  padding-top: 4px
}

.shotNumber span {
  color: var(--accent);
  font-size: 14px;
  font-weight: 600;
  letter-spacing: 1px
}

.shotNumber i {
  width: 1px;
  flex: 1;
  background: var(--h3-border-strong)
}

.shotEditor {
  min-width: 0
}

.shotHeader {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 9px
}

.shotHeader > input {
  min-width: 0;
  flex: 1;
  border: 0;
  outline: 0;
  background: transparent;
  color: var(--h3-text);
  font-size: 15px;
  font-weight: 600
}

.shotHeader label {
  display: flex;
  align-items: center;
  gap: 7px;
  color: var(--h3-text-muted);
  font-size: 10px
}

.shotHeader select {
  padding: 5px 8px;
  border: 1px solid var(--h3-border);
  border-radius: 6px
}

.shotEditor > textarea {
  box-sizing: border-box;
  width: 100%;
  min-height: 112px;
  padding: 12px;
  border: 1px solid var(--h3-border);
  border-radius: 9px;
  outline: 0;
  background: var(--h3-surface-input);
  color: var(--h3-text);
  font: 12px/1.8 system-ui;
  resize: vertical
}

.shotEditor > textarea:focus {
  border-color: var(--h3-accent-border)
}

.shotMeta {
  display: grid;
  grid-template-columns:1fr 1fr;
  gap: 12px;
  margin-top: 10px;
  color: var(--h3-text-secondary);
  font-size: 10px
}

.shotMeta span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap
}

.shotMeta b {
  margin-right: 7px;
  color: var(--h3-text-secondary);
  font-weight: 500
}

.deleteShot {
  display: grid;
  width: 28px;
  height: 28px;
  place-items: center;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--h3-text-muted);
  cursor: pointer
}

.deleteShot:hover {
  background: var(--h3-danger-soft);
  color: var(--h3-danger)
}

.addShot {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  min-height: 48px;
  border: 1px dashed var(--h3-border);
  border-radius: 11px;
  background: var(--h3-bg-sidebar);
  color: var(--h3-text-muted);
  cursor: pointer
}

.addShot:hover {
  border-color: var(--accent);
  color: var(--accent)
}

.confirmBar {
  position: fixed;
  right: 0;
  bottom: 0;
  left: 0;
  z-index: 6;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 40px;
  min-height: 74px;
  padding: 9px 40px;
  border-top: 1px solid var(--h3-border);
  background: color-mix(in srgb, var(--h3-surface) 94%, transparent);
  backdrop-filter: blur(14px)
}

.confirmBar div {
  display: grid;
  grid-template-columns:auto auto;
  gap: 2px 10px
}

.confirmBar span {
  grid-row: 1/3;
  align-self: center;
  color: var(--h3-text-muted);
  font-size: 9px;
  letter-spacing: 1.5px;
  writing-mode: vertical-rl
}

.confirmBar strong {
  font-size: 12px
}

.confirmBar small {
  color: var(--h3-text-muted);
  font-size: 9px
}

.confirmBar button {
  display: flex;
  align-items: center;
  gap: 10px;
  height: 42px;
  padding: 0 18px;
  border: 0;
  border-radius: 8px;
  background: var(--accent);
  color: var(--h3-accent-ink);
  font-weight: 650;
  cursor: pointer
}

.confirmBar button:disabled {
  opacity: .45;
  cursor: not-allowed
}

@media (max-width: 820px) {
  .plannerTopbar {
    grid-template-columns:1fr auto;
    padding: 0 18px
  }

  .stepRail {
    display: none
  }

  .plannerMain {
    width: calc(100% - 32px);
    padding-top: 30px
  }

  .plannerHeading {
    grid-template-columns:1fr
  }

  .settingsBar {
    grid-template-columns:1fr 1fr
  }

  .settingsBar label {
    border-right: 0
  }

  .regenerateButton {
    height: 38px
  }

  .shotCard {
    grid-template-columns:38px minmax(0, 1fr) 28px
  }

  .shotMeta {
    grid-template-columns:1fr
  }

  .confirmBar {
    justify-content: space-between;
    padding: 8px 16px
  }

  .confirmBar small {
    display: none
  }
}

.fieldLabel {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-top: 9px;
  color: var(--h3-text-muted);
  font-size: 10px
}

.fieldLabel textarea {
  box-sizing: border-box;
  width: 100%;
  padding: 10px 12px;
  border: 1px solid var(--h3-border);
  border-radius: 9px;
  outline: 0;
  background: var(--h3-surface-input);
  color: var(--h3-text);
  font: 12px/1.8 system-ui;
  resize: vertical
}

.fieldLabel textarea:focus {
  border-color: var(--h3-accent-border)
}

.storyBible {
  margin: 24px 0;
  padding: 18px;
  border: 1px solid var(--h3-border);
  border-radius: 14px;
  background: var(--h3-surface)
}

.bibleGrid {
  display: grid;
  grid-template-columns:1fr 1fr;
  gap: 10px
}

.bibleGrid label, .continuityGrid label {
  display: grid;
  gap: 5px;
  color: var(--h3-text-muted);
  font-size: 10px
}

.bibleGrid textarea, .continuityGrid textarea {
  box-sizing: border-box;
  width: 100%;
  padding: 8px 10px;
  border: 1px solid var(--h3-border);
  border-radius: 8px;
  outline: 0;
  background: var(--h3-surface-input);
  color: var(--h3-text);
  font: 11px/1.6 system-ui;
  resize: vertical
}

.continuityGrid {
  display: grid;
  grid-template-columns:1fr 1fr;
  gap: 9px;
  margin-top: 9px
}

.continuityLink {
  margin: 7px 0 0 !important;
  color: var(--h3-accent) !important;
  font-size: 10px !important
}

.continuityStatus {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 12px;
  padding: 8px 11px;
  border: 1px solid var(--h3-success-border);
  border-radius: 8px;
  background: var(--h3-success-soft);
  color: var(--h3-success);
  font-size: 10px
}

.continuityStatus.warning {
  border-color: var(--h3-warning-border);
  background: var(--h3-warning-soft);
  color: var(--h3-warning)
}

.continuityStatus button {
  border: 0;
  background: transparent;
  color: inherit;
  cursor: pointer;
  text-decoration: underline
}

@media (max-width: 820px) {
  .bibleGrid, .continuityGrid {
    grid-template-columns:1fr
  }
}

.confirmBar .refineButton {
  border: 1px solid var(--h3-border-strong);
  background: var(--h3-surface-raised);
  color: var(--h3-text-secondary)
}

.confirmBar .refineButton:hover {
  border-color: var(--h3-accent-border);
  color: var(--h3-text)
}

.recognizedPanel {
  margin: 0 0 18px;
  padding: 15px 17px;
  border: 1px solid var(--h3-border);
  border-radius: 13px;
  background: var(--h3-surface)
}

.briefAnalyzing {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 18px;
  padding: 18px;
  border: 1px solid var(--h3-border);
  border-radius: 13px;
  background: var(--h3-surface)
}

.briefAnalyzing .spinner {
  flex: 0 0 auto
}

.briefAnalyzing strong {
  font-size: 13px
}

.briefAnalyzing small {
  margin-left: auto;
  color: var(--h3-text-muted);
  font-size: 10px
}

.errorState.compact {
  min-height: 140px;
  margin-bottom: 18px
}

.timelineDetected {
  margin: 12px 0 0;
  padding: 10px 12px;
  border: 1px solid var(--h3-border);
  border-radius: 8px;
  background: var(--h3-surface-input);
  color: var(--h3-text-secondary);
  font-size: 10px;
  line-height: 1.7
}

.detectedShotList {
  display: grid;
  gap: 7px;
  max-height: 360px;
  margin-top: 10px;
  padding-right: 4px;
  overflow: auto;
  scrollbar-color: var(--h3-border-strong) var(--h3-surface-raised);
  scrollbar-width: thin
}

.detectedShot {
  display: grid;
  grid-template-columns:62px minmax(0, 1fr);
  gap: 10px;
  padding: 10px 12px;
  border: 1px solid var(--h3-border);
  border-radius: 9px;
  background: var(--h3-surface)
}

.detectedShotTime {
  padding-top: 2px;
  color: var(--accent);
  font-size: 10px;
  font-weight: 650
}

.detectedShotBody {
  display: grid;
  gap: 5px;
  min-width: 0
}

.detectedShotBody > strong {
  color: var(--h3-text);
  font-size: 11px
}

.detectedShotBody p {
  margin: 0;
  color: var(--h3-text-secondary);
  font-size: 10px;
  line-height: 1.65
}

.detectedShotBody small {
  display: flex;
  gap: 7px;
  color: var(--h3-text-muted);
  font-size: 9px;
  line-height: 1.5;
  white-space: pre-wrap
}

.detectedShotBody small b {
  flex: 0 0 auto;
  color: var(--h3-accent);
  font-weight: 550
}

.authoredRange {
  flex: 0 0 auto;
  padding: 3px 7px;
  border-radius: 999px;
  background: var(--h3-accent-soft);
  color: var(--h3-accent);
  font-size: 8px
}

.recognizedHeading {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 12px
}

.recognizedHeading div {
  display: grid;
  gap: 3px
}

.recognizedHeading span {
  color: var(--h3-text-muted);
  font-size: 9px;
  letter-spacing: 2px
}

.recognizedHeading strong {
  font-size: 14px
}

.recognizedHeading small {
  color: var(--h3-text-muted);
  font-size: 10px
}

.detectedChips {
  display: flex;
  flex-wrap: wrap;
  gap: 7px
}

.detectedChips button {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 7px 9px;
  border: 1px solid var(--h3-border);
  border-radius: 8px;
  background: var(--h3-surface-raised);
  color: var(--h3-text);
  font-size: 10px;
  cursor: pointer
}

.detectedChips button:hover {
  border-color: var(--h3-accent-border)
}

.detectedChips b {
  color: var(--h3-text-muted);
  font-size: 8px;
  font-weight: 500
}

.audioSummary {
  display: grid;
  grid-template-columns:repeat(2, minmax(0, 1fr));
  gap: 8px 16px;
  margin-top: 11px;
  padding-top: 10px;
  border-top: 1px solid var(--h3-border);
  color: var(--h3-text-secondary);
  font-size: 10px
}

.audioSummary label {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0
}

.audioSummary b {
  flex: 0 0 auto;
  color: var(--accent);
  font-weight: 500
}

.audioSummary input {
  min-width: 0;
  flex: 1;
  padding: 5px 7px;
  border: 1px solid var(--h3-border);
  border-radius: 6px;
  outline: 0;
  background: var(--h3-surface-input);
  color: var(--h3-text);
  font-size: 10px
}

.settingsBar {
  grid-template-columns:repeat(5, minmax(0, 1fr)) auto
}

.settingsBar select, .settingsBar input {
  border: 0;
  outline: 0;
  background: var(--h3-surface);
  color: var(--h3-text);
  font-size: 12px
}

.settingsBar input {
  min-width: 0;
  width: 100%
}

.durationNotice {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 12px;
  padding: 9px 11px;
  border: 1px solid var(--h3-warning-border);
  border-radius: 8px;
  background: var(--h3-warning-soft);
  color: var(--h3-warning);
  font-size: 10px
}

.durationNotice strong {
  margin-right: 8px;
  color: var(--h3-warning)
}

.durationNotice button {
  border: 0;
  background: transparent;
  color: var(--h3-warning);
  font-size: 10px;
  cursor: pointer;
  text-decoration: underline
}

.durationNotice button:disabled {
  opacity: .4;
  cursor: not-allowed
}

.durationNotice.error {
  border-color: var(--h3-danger-border);
  background: var(--h3-danger-soft);
  color: var(--h3-danger)
}

.durationNotice.error strong {
  color: var(--h3-danger)
}

.durationNotice.fallback {
  border-color: var(--h3-border-strong);
  background: var(--h3-surface-raised);
  color: var(--h3-text-secondary)
}

.durationNotice.fallback strong {
  color: var(--h3-text)
}

.durationEditor input {
  width: 48px;
  padding: 5px 6px;
  border: 1px solid var(--h3-border);
  border-radius: 6px;
  outline: 0;
  background: var(--h3-surface-input);
  color: var(--h3-text);
  font-size: 11px
}

.durationHint {
  display: flex;
  align-items: center;
  gap: 7px;
  margin: -2px 0 7px;
  color: var(--h3-text-muted);
  font-size: 9px
}

.durationHint small {
  margin-left: auto;
  color: var(--h3-text-muted)
}

.aiAdded, .userAuthored {
  display: inline-flex !important;
  width: max-content;
  padding: 2px 6px;
  border-radius: 999px;
  font-size: 8px !important;
  font-weight: 500
}

.aiAdded {
  background: var(--h3-accent-soft);
  color: var(--h3-accent) !important
}

.userAuthored {
  background: var(--h3-surface-raised);
  color: var(--h3-text-secondary) !important
}

.dialogueGrid {
  display: grid;
  grid-template-columns:1fr 1fr;
  gap: 10px
}

.roleInput {
  min-width: 110px;
  margin-left: 6px;
  padding: 3px 6px;
  border: 1px solid var(--h3-border);
  border-radius: 5px;
  outline: 0;
  background: var(--h3-surface-input);
  color: var(--h3-text);
  font-size: 9px
}

@media (max-width: 1000px) {
  .settingsBar {
    grid-template-columns:repeat(3, minmax(0, 1fr))
  }

  .regenerateButton {
    min-height: 38px
  }
}

@media (max-width: 820px) {
  .recognizedHeading {
    align-items: flex-start;
    flex-direction: column
  }

  .settingsBar {
    grid-template-columns:1fr 1fr
  }

  .audioSummary, .dialogueGrid {
    grid-template-columns:1fr
  }

  .durationNotice {
    align-items: flex-start;
    flex-direction: column
  }

  .durationHint {
    align-items: flex-start;
    flex-wrap: wrap
  }

  .durationHint small {
    width: 100%;
    margin-left: 0
  }

  .detectedShot {
    grid-template-columns:1fr
  }

  .shotHeader {
    align-items: flex-start;
    flex-wrap: wrap
  }
}
</style>
