<template>
  <div class="plannerPage">
    <header class="plannerTopbar">
      <button class="backButton" type="button" @click="emit('cancel')">
        <IconArrowLeft :size="16" /> 返回创作台
      </button>
      <div class="stepRail" aria-label="创作步骤">
        <span class="done"><i>1</i>创意描述</span><b />
        <span class="active"><i>2</i>确认脚本</span><b />
        <span><i>3</i>生成视频</span>
      </div>
      <span class="localBadge"><i /> 本地运行</span>
    </header>

    <main class="plannerMain">
      <section class="plannerHeading">
        <div>
          <span class="eyebrow">SCRIPT STUDIO</span>
          <h1>把想法拆成<br /><strong>可生成的镜头。</strong></h1>
          <p>本地 Qwen 会扩写画面、动作与运镜。确认后，每个分镜都会创建一个独立的视频生成卡。</p>
        </div>
        <div class="briefCard">
          <span>原始创意</span>
          <p>{{ prompt }}</p>
        </div>
      </section>

      <section v-if="plan?.storyBible" class="storyBible">
        <div class="sectionTitle"><div><span>CONTINUITY BIBLE</span><h2>全局连续性设定</h2></div><p>以下设定会自动加入每个镜头的生成提示词</p></div>
        <div class="bibleGrid"><label>故事主线<textarea v-model="plan.storyBible.premise" rows="2" /></label><label>人物统一设定<textarea v-model="plan.storyBible.characters" rows="2" /></label><label>场景统一设定<textarea v-model="plan.storyBible.setting" rows="2" /></label><label>视觉统一规则<textarea v-model="plan.storyBible.visualRules" rows="2" /></label></div>
      </section>

      <section class="settingsBar" aria-label="分镜设置">
        <label><span>总时长</span><select v-model.number="duration"><option :value="15">15 秒</option><option :value="30">30 秒</option><option :value="45">45 秒</option><option :value="60">60 秒</option><option :value="90">90 秒</option><option :value="120">120 秒</option></select></label>
        <label><span>分镜数量</span><select v-model.number="shotCount"><option v-for="count in availableCounts" :key="count" :value="count">{{ count }} 个镜头</option></select></label>
        <label><span>画面比例</span><select v-model="ratio"><option>16:9</option><option>9:16</option><option>1:1</option><option>4:3</option><option>3:4</option></select></label>
        <label><span>视觉风格</span><select v-model="style"><option>电影感</option><option>纪实</option><option>广告质感</option><option>动画短片</option><option>生活随拍</option></select></label>
        <button class="regenerateButton" type="button" :disabled="loading" @click="generate"><IconRefresh :size="15" />重新规划</button>
      </section>

      <section class="scriptSection">
        <div class="sectionTitle">
          <div><span>STORYBOARD</span><h2>分镜脚本</h2></div>
          <p v-if="plan"><i /> {{ plan.model }} · {{ plan.shots.length }} 个镜头 · 约 {{ totalDuration }} 秒</p>
        </div>
        <div v-if="plan" class="continuityStatus" :class="{ warning: continuityIssues.length }">
          <span>{{ continuityIssues.length ? continuityIssues.join('；') : '连续性检查通过：所有镜头已按开始/结束状态串联' }}</span>
          <button v-if="continuityIssues.length" type="button" @click="realignContinuity">重新对齐</button>
        </div>

        <div v-if="loading" class="planningState">
          <span class="spinner" />
          <strong>本地 Qwen 正在扩充脚本</strong>
          <p>正在理解情节、拆分镜头并补充画面与运镜，这可能需要一些时间。</p>
        </div>
        <div v-else-if="errorMessage" class="errorState"><strong>脚本暂未生成</strong><p>{{ errorMessage }}</p><button @click="generate">重试</button></div>
        <div v-else-if="plan" class="shotList">
          <article v-for="(shot, index) in plan.shots" :key="shot.id" class="shotCard">
            <div class="shotNumber"><span>{{ String(index + 1).padStart(2, '0') }}</span><i /></div>
            <div class="shotEditor">
              <div class="shotHeader">
                <input v-model="shot.title" aria-label="镜头标题" />
                <label>时长 <select v-model.number="shot.duration"><option :value="5">5 秒</option><option :value="10">10 秒</option><option :value="15">15 秒</option></select></label>
              </div>
              <label class="fieldLabel">镜头脚本<textarea v-model="shot.script" rows="2" aria-label="镜头脚本正文" /></label>
              <div class="continuityGrid"><label>开始状态<textarea v-model="shot.startState" rows="2" /></label><label>结束状态<textarea v-model="shot.endState" rows="2" /></label></div>
              <p class="continuityLink" :class="{ first: index === 0 }">{{ index === 0 ? '建立人物与场景基准' : '承接上一镜头：开始状态会与上一镜头结束状态保持一致' }}</p>
              <label class="fieldLabel">视频生成提示词<textarea v-model="shot.videoPrompt" rows="4" aria-label="视频生成提示词" /></label>
              <div class="shotMeta"><span><b>运镜</b>{{ shot.camera }}</span><span><b>旁白</b>{{ shot.narration || '无' }}</span></div>
            </div>
            <button class="deleteShot" type="button" title="删除分镜" @click="removeShot(index)"><IconTrash :size="15" /></button>
          </article>
          <button class="addShot" type="button" @click="addShot"><IconPlus :size="16" /> 添加分镜</button>
        </div>
      </section>
    </main>

    <footer class="confirmBar">
      <div><span>下一步</span><strong>生成 {{ plan?.shots.length || 0 }} 个镜头并自动合并成片</strong><small>确认后回到创作台，所有镜头在后台顺序生成</small></div>
      <button class="refineButton" type="button" :disabled="!plan?.shots.length || loading || submitting" @click="confirm(false)">进入画布精修</button>
      <button type="button" :disabled="!plan?.shots.length || loading || submitting" @click="confirm(true)">{{ submitting ? '正在创建项目…' : '确认并开始生成' }} <IconArrowRight :size="17" /></button>
    </footer>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import { IconArrowLeft, IconArrowRight, IconPlus, IconRefresh, IconTrash } from "@tabler/icons-vue";
import { normalizeStoryboardContinuity, planStoryboard, type StoryboardPlan } from "./storyboardApi";

const props = defineProps<{ prompt: string; submitting?: boolean }>();
const emit = defineEmits<{ cancel: []; confirm: [plan: StoryboardPlan, options: { autoGenerate: boolean }] }>();
const explicitMinutes = Number(props.prompt.match(/(\d+(?:\.\d+)?)\s*(?:分钟|分)/)?.[1] || 0);
const explicitSeconds = Number(props.prompt.match(/(\d+(?:\.\d+)?)\s*秒/)?.[1] || 0);
const parsedDuration = Math.max(5, Math.min(120, Math.round(explicitMinutes ? explicitMinutes * 60 : explicitSeconds || 15)));
const durationOptions = [15, 30, 45, 60, 90, 120];
const duration = ref(durationOptions.find((item) => item >= parsedDuration) || 120);
const shotCount = ref(Math.max(1, Math.min(12, Math.ceil(parsedDuration / 15), Math.round(parsedDuration / 5))));
const ratio = ref("16:9");
const style = ref("电影感");
const loading = ref(false);
const errorMessage = ref("");
const plan = ref<StoryboardPlan>();
const availableCounts = computed(() => Array.from({ length: 12 }, (_, index) => index + 1).filter((count) => duration.value / count >= 4 && duration.value / count <= 15));
if (!availableCounts.value.includes(shotCount.value)) {
  shotCount.value = availableCounts.value.reduce((best, count) => Math.abs(count - duration.value / 5) < Math.abs(best - duration.value / 5) ? count : best, availableCounts.value[0] || 1);
}
const totalDuration = computed(() => plan.value?.shots.reduce((total, shot) => total + Number(shot.duration || 0), 0) || 0);
const continuityIssues = computed(() => {
  if (!plan.value) return [] as string[];
  return plan.value.shots.slice(1).flatMap((shot, index) => shot.startState !== plan.value?.shots[index]?.endState ? [`镜头 ${index + 2} 没有承接镜头 ${index + 1} 的结束状态`] : []);
});

async function generate() {
  loading.value = true; errorMessage.value = "";
  try {
    const result = await planStoryboard({ prompt: props.prompt, duration: duration.value, shots: shotCount.value, ratio: ratio.value, style: style.value });
    result.shots = result.shots.map((shot) => ({ ...shot, script: shot.script || shot.prompt, videoPrompt: shot.videoPrompt || shot.prompt, duration: nearestDuration(shot.duration) }));
    plan.value = normalizeStoryboardContinuity(result, props.prompt);
  } catch (error) { errorMessage.value = error instanceof Error ? error.message : "分镜规划失败"; }
  finally { loading.value = false; }
}
function nearestDuration(value: number) {
  const target = Number(value) || 5;
  return [5, 10, 15].reduce((best, item) => Math.abs(item - target) < Math.abs(best - target) ? item : best, 5);
}
function addShot() {
  if (!plan.value || plan.value.shots.length >= 24) return;
  const index = plan.value.shots.length + 1;
  plan.value.shots.push({ id: crypto.randomUUID(), title: `镜头 ${index}`, script: "继续推进上一镜头的剧情", videoPrompt: "承接上一镜头，继续推进剧情", prompt: "承接上一镜头，继续推进剧情", duration: 5, camera: "中景，缓慢推近", narration: "" });
  plan.value = normalizeStoryboardContinuity(plan.value, props.prompt);
}
function removeShot(index: number) { if (plan.value?.shots.length && plan.value.shots.length > 1) plan.value.shots.splice(index, 1); }
function realignContinuity() { if (plan.value) plan.value = normalizeStoryboardContinuity(plan.value, props.prompt); }
function confirm(autoGenerate: boolean) {
  if (!plan.value?.shots.length) return;
  const normalized = normalizeStoryboardContinuity({ ...plan.value, id: plan.value.id || crypto.randomUUID(), duration: totalDuration.value, ratio: ratio.value, style: style.value }, props.prompt);
  emit("confirm", normalized, { autoGenerate });
}
watch(duration, () => {
  if (!availableCounts.value.includes(shotCount.value)) {
    shotCount.value = availableCounts.value.reduce((best, count) => Math.abs(count - duration.value / 5) < Math.abs(best - duration.value / 5) ? count : best, availableCounts.value[0] || 1);
  }
});
onMounted(generate);
</script>

<style scoped>
.plannerPage{--accent:#b8ff45;min-height:100dvh;padding-bottom:92px;background:radial-gradient(ellipse at 78% 5%,#27322455,transparent 38%),#181b19;color:#edf1ed}.plannerTopbar{position:sticky;top:0;z-index:5;display:grid;grid-template-columns:1fr auto 1fr;align-items:center;height:58px;padding:0 34px;border-bottom:1px solid #2b302c;background:#181b19e8;backdrop-filter:blur(12px)}.backButton{display:flex;align-items:center;gap:7px;width:max-content;border:0;background:none;color:#9ca69e;font-size:12px;cursor:pointer}.backButton:hover{color:#fff}.stepRail{display:flex;align-items:center;gap:10px;color:#687169;font-size:11px}.stepRail span{display:flex;align-items:center;gap:6px;white-space:nowrap}.stepRail i{display:grid;width:20px;height:20px;place-items:center;border:1px solid #3a413b;border-radius:50%;font-style:normal}.stepRail b{width:32px;height:1px;background:#343a35}.stepRail .done,.stepRail .active{color:#cbd2cc}.stepRail .done i{border-color:#72815e;color:var(--accent)}.stepRail .active i{border-color:var(--accent);background:var(--accent);color:#182015}.localBadge{justify-self:end;color:#7f8982;font-size:11px}.localBadge i,.sectionTitle p i{display:inline-block;width:7px;height:7px;margin-right:7px;border-radius:50%;background:#8dd85a;box-shadow:0 0 10px #8dd85a66}.plannerMain{width:min(1120px,calc(100% - 56px));margin:0 auto;padding:48px 0}.plannerHeading{display:grid;grid-template-columns:1.2fr .8fr;gap:50px;align-items:end;margin-bottom:34px}.eyebrow,.sectionTitle>div>span{color:#7e8a80;font-size:10px;letter-spacing:2.4px}.plannerHeading h1{margin:14px 0 12px;font-size:45px;line-height:1.08;letter-spacing:-1.8px}.plannerHeading h1 strong{color:var(--accent);font-weight:600}.plannerHeading>div>p{max-width:600px;margin:0;color:#89938c;font-size:13px;line-height:1.8}.briefCard{padding:18px 20px;border:1px solid #343b35;border-radius:12px;background:#1e231f}.briefCard span{color:#727d75;font-size:10px;letter-spacing:1.5px}.briefCard p{display:-webkit-box;margin:10px 0 0!important;overflow:hidden;color:#cdd3ce!important;font-size:12px!important;line-height:1.7!important;-webkit-box-orient:vertical;-webkit-line-clamp:4}.settingsBar{display:grid;grid-template-columns:repeat(4,minmax(0,1fr)) auto;gap:10px;padding:13px;border:1px solid #303631;border-radius:12px;background:#1d211e}.settingsBar label{display:flex;flex-direction:column;gap:6px;padding:0 10px;border-right:1px solid #303631}.settingsBar label span{color:#6f7972;font-size:9px}.settingsBar select,.shotHeader select{border:0;outline:0;background:#1d211e;color:#e2e7e3;font-size:12px}.regenerateButton{display:flex;align-items:center;gap:6px;padding:0 14px;border:1px solid #414a42;border-radius:8px;background:#252a26;color:#bbc4bc;font-size:11px;cursor:pointer}.regenerateButton:hover{border-color:#6d7a62;color:var(--accent)}.regenerateButton:disabled{opacity:.5}.scriptSection{margin-top:34px}.sectionTitle{display:flex;align-items:flex-end;justify-content:space-between;margin-bottom:16px}.sectionTitle h2{margin:5px 0 0;font-size:24px}.sectionTitle p{margin:0;color:#78827b;font-size:11px}.planningState,.errorState{display:flex;min-height:300px;flex-direction:column;align-items:center;justify-content:center;border:1px solid #303631;border-radius:14px;background:#1c201d;text-align:center}.planningState strong,.errorState strong{margin-top:14px;font-size:15px}.planningState p,.errorState p{color:#778179;font-size:11px}.spinner{width:24px;height:24px;border:2px solid #3b433c;border-top-color:var(--accent);border-radius:50%;animation:spin .8s linear infinite}@keyframes spin{to{transform:rotate(360deg)}}.errorState button{padding:7px 16px;border:0;border-radius:6px;background:var(--accent);cursor:pointer}.shotList{display:grid;gap:12px}.shotCard{position:relative;display:grid;grid-template-columns:64px minmax(0,1fr) 30px;gap:14px;padding:18px;border:1px solid #303631;border-radius:14px;background:#1d211e}.shotCard:focus-within{border-color:#52604e}.shotNumber{display:flex;flex-direction:column;align-items:center;gap:9px;padding-top:4px}.shotNumber span{color:var(--accent);font-size:14px;font-weight:600;letter-spacing:1px}.shotNumber i{width:1px;flex:1;background:linear-gradient(#465044,transparent)}.shotEditor{min-width:0}.shotHeader{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:9px}.shotHeader>input{min-width:0;flex:1;border:0;outline:0;background:transparent;color:#f0f3f0;font-size:15px;font-weight:600}.shotHeader label{display:flex;align-items:center;gap:7px;color:#737e76;font-size:10px}.shotHeader select{padding:5px 8px;border:1px solid #384039;border-radius:6px}.shotEditor>textarea{box-sizing:border-box;width:100%;min-height:112px;padding:12px;border:1px solid #343b35;border-radius:9px;outline:0;background:#181c19;color:#d9ded9;font:12px/1.8 system-ui;resize:vertical}.shotEditor>textarea:focus{border-color:#607255}.shotMeta{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-top:10px;color:#818b83;font-size:10px}.shotMeta span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.shotMeta b{margin-right:7px;color:#a6b0a8;font-weight:500}.deleteShot{display:grid;width:28px;height:28px;place-items:center;border:0;border-radius:6px;background:transparent;color:#687169;cursor:pointer}.deleteShot:hover{background:#302522;color:#ff8d7a}.addShot{display:flex;align-items:center;justify-content:center;gap:7px;min-height:48px;border:1px dashed #3b433c;border-radius:11px;background:#1a1e1b;color:#8e9990;cursor:pointer}.addShot:hover{border-color:var(--accent);color:var(--accent)}.confirmBar{position:fixed;right:0;bottom:0;left:0;z-index:6;display:flex;align-items:center;justify-content:flex-end;gap:40px;min-height:74px;padding:9px 40px;border-top:1px solid #313732;background:#1b1f1ceF;backdrop-filter:blur(14px)}.confirmBar div{display:grid;grid-template-columns:auto auto;gap:2px 10px}.confirmBar span{grid-row:1/3;align-self:center;color:#6e786f;font-size:9px;letter-spacing:1.5px;writing-mode:vertical-rl}.confirmBar strong{font-size:12px}.confirmBar small{color:#717a73;font-size:9px}.confirmBar button{display:flex;align-items:center;gap:10px;height:42px;padding:0 18px;border:0;border-radius:8px;background:var(--accent);color:#172014;font-weight:650;cursor:pointer}.confirmBar button:disabled{opacity:.45;cursor:not-allowed}@media(max-width:820px){.plannerTopbar{grid-template-columns:1fr auto;padding:0 18px}.stepRail{display:none}.plannerMain{width:calc(100% - 32px);padding-top:30px}.plannerHeading{grid-template-columns:1fr}.settingsBar{grid-template-columns:1fr 1fr}.settingsBar label{border-right:0}.regenerateButton{height:38px}.shotCard{grid-template-columns:38px minmax(0,1fr) 28px}.shotMeta{grid-template-columns:1fr}.confirmBar{justify-content:space-between;padding:8px 16px}.confirmBar small{display:none}}
.fieldLabel{display:flex;flex-direction:column;gap:6px;margin-top:9px;color:#737e76;font-size:10px}.fieldLabel textarea{box-sizing:border-box;width:100%;padding:10px 12px;border:1px solid #343b35;border-radius:9px;outline:0;background:#181c19;color:#d9ded9;font:12px/1.8 system-ui;resize:vertical}.fieldLabel textarea:focus{border-color:#607255}
.storyBible{margin:24px 0;padding:18px;border:1px solid #344136;border-radius:14px;background:#1c221d}.bibleGrid{display:grid;grid-template-columns:1fr 1fr;gap:10px}.bibleGrid label,.continuityGrid label{display:grid;gap:5px;color:#7f8a81;font-size:10px}.bibleGrid textarea,.continuityGrid textarea{box-sizing:border-box;width:100%;padding:8px 10px;border:1px solid #343b35;border-radius:8px;outline:0;background:#181c19;color:#d9ded9;font:11px/1.6 system-ui;resize:vertical}.continuityGrid{display:grid;grid-template-columns:1fr 1fr;gap:9px;margin-top:9px}.continuityLink{margin:7px 0 0!important;color:#8fb66b!important;font-size:10px!important}.continuityStatus{display:flex;justify-content:space-between;gap:12px;margin-bottom:12px;padding:8px 11px;border:1px solid #39503c;border-radius:8px;background:#1b281d;color:#9ac77a;font-size:10px}.continuityStatus.warning{border-color:#705b31;background:#292317;color:#e2b95e}.continuityStatus button{border:0;background:transparent;color:inherit;cursor:pointer;text-decoration:underline}@media(max-width:820px){.bibleGrid,.continuityGrid{grid-template-columns:1fr}}
.confirmBar .refineButton{border:1px solid #465248;background:#242a25;color:#c5cec6}
.confirmBar .refineButton:hover{border-color:#71816e;color:#fff}
</style>
