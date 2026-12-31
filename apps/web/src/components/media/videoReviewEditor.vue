<template>
  <section ref="section" class="videoReviewEditor" aria-label="问题标记与修改意见">
    <header class="reviewEditorHeader">
      <div><strong>问题标记与修改意见</strong>
        <p>自动保存到当前视频版本，可用于重做本镜头。</p></div>
      <div class="reviewSaveActions"><span class="reviewSaveStatus" role="status">{{
          saving ? '正在保存…' : dirty ? '有未保存修改' : !loaded ? '尚未读取意见' : savedAt ? '已保存' : '尚未记录意见'
        }}</span>
        <el-button class="saveVideoReview" size="small" :loading="saving" :disabled="!loaded || !dirty || conflict"
                   @click="flush">保存意见
        </el-button>
      </div>
    </header>
    <p v-if="loading && !loaded">正在读取此版本的审片意见…</p>
    <div v-if="error" class="reviewSaveError" role="alert">
      <p>{{ error }}
        <template v-if="dirty && !conflict"> 当前输入仍保留在面板中，保存成功后再关闭或刷新。</template>
      </p>
      <el-button v-if="!loaded" size="small" @click="load">重新读取意见</el-button>
      <el-button v-else-if="!conflict" size="small" :loading="saving" @click="flush">重试保存</el-button>
      <template v-else>
        <details v-if="latest">
          <summary>查看其他窗口已保存的意见</summary>
          <pre>{{ reviewText(latest) }}</pre>
        </details>
        <p>下方仍是你的当前输入。请选择采用哪份意见。</p>
        <el-button class="adoptRemoteReview" size="small" :loading="loading" @click="resolveConflict(false)">
          采用已保存意见
        </el-button>
        <el-button class="keepLocalReview" size="small" :loading="loading" @click="resolveConflict(true)">
          用当前意见更新
        </el-button>
      </template>
    </div>
    <div v-if="draft.issues.length" class="markedFrameList" aria-label="已标记的画面">
      <button v-for="issue in sortedIssues" :key="issue.frameIndex" type="button"
              @click="emit('select-frame', issue.frameIndex)">{{ timestamp(issue.frameIndex) }} 秒 ·
        {{ issue.categories.length ? issue.categories.map(type => videoIssueLabels[type]).join('、') : '已标记问题' }}
      </button>
    </div>
    <fieldset :disabled="!loaded || loading" class="reviewFields">
      <div v-if="selectedFrame" class="frameIssueEditor">
        <div class="frameIssueHeading"><strong>当前画面 · {{ selectedFrame.timestamp.toFixed(3) }} 秒</strong>
          <el-button v-if="selectedIssue" class="clearFrameIssue" size="small" text type="danger" @click="removeMark">
            清除此帧标记
          </el-button>
        </div>
        <p class="reviewHelp">选择问题类型或填写说明即可添加标记；动作、闪烁等问题可在说明中补充时间范围。</p>
        <div class="reviewIssueCategories" role="group" aria-label="画面问题类型">
          <label v-for="type in videoIssueTypes" :key="type"><input type="checkbox" :value="type"
                                                                    :checked="selectedIssue?.categories.includes(type) || false"
                                                                    @change="toggleCategory(type, ($event.target as HTMLInputElement).checked)"/>{{
              videoIssueLabels[type]
            }}</label>
        </div>
        <label class="reviewTextField">此帧问题说明<textarea class="frameIssueNote" :value="selectedIssue?.note || ''"
                                                             maxlength="1500" rows="3"
                                                             placeholder="例如：1.6 秒附近右手出现多余手指，主体面部与参考图不一致。"
                                                             @input="setNote(($event.target as HTMLTextAreaElement).value)"/></label>
      </div>
      <p v-else class="reviewHelp">点击上方画面的「标记问题」，或先选择一张抽帧，再填写具体问题。</p>
      <label class="reviewTextField overallInstructions">本版本修改意见<textarea v-model="draft.instructions"
                                                                                 class="videoReviewInstructions"
                                                                                 maxlength="4000" rows="4"
                                                                                 placeholder="描述下一版需要怎样修改，以及要保留的部分。例如：修正手部形态，保持人物、服装、背景和镜头时长不变，动作放慢。"/></label>
    </fieldset>
    <videoReviewRework :project-id="frames.projectId" :frame-set-id="frames.id" :canvas-id="canvasId" :node-id="nodeId"
                       :ready="ready && !conflict" :revision="revision" :flush="flush" :before-rework="beforeRework"/>
  </section>
</template>
<script setup lang="ts">
import {computed, nextTick, ref, watch} from "vue";
import type {VideoFrame, VideoFrames} from "@h3-video/shared/videoFrames";
import {videoIssueTypes, videoIssueLabels, type VideoIssueType, type VideoReview} from "@h3-video/shared/videoReview";
import {useVideoReview} from "../../lib/videoReview";
import videoReviewRework from "./videoReviewRework.vue";

const props = defineProps<{
  frames: VideoFrames;
  selectedFrame?: VideoFrame;
  canvasId?: string;
  nodeId?: string;
  beforeRework?: () => Promise<boolean>
}>();
const emit = defineEmits<{ marks: [indices: number[]]; 'select-frame': [index: number] }>();
const {
  draft,
  loaded,
  loading,
  saving,
  dirty,
  savedAt,
  error,
  conflict,
  latest,
  revision,
  load,
  flush,
  resolveConflict
} = useVideoReview(props.frames.projectId, props.frames.id);
const section = ref<HTMLElement>();
const selectedIssue = computed(() => draft.issues.find(issue => issue.frameIndex === props.selectedFrame?.index));
const sortedIssues = computed(() => [...draft.issues].sort((a, b) => a.frameIndex - b.frameIndex));
const ready = computed(() => loaded.value && !loading.value);

function timestamp(index: number) {
  return props.frames.frames.find(frame => frame.index === index)?.timestamp.toFixed(3) ?? '—';
}

function ensureMark(index: number) {
  if (!ready.value || !props.frames.frames.some(frame => frame.index === index)) return;
  let issue = draft.issues.find(issue => issue.frameIndex === index);
  if (!issue) {
    draft.issues.push({frameIndex: index, categories: [], note: ""});
    issue = draft.issues[draft.issues.length - 1]!;
  }
  return issue;
}

async function mark(index: number) {
  ensureMark(index);
  await nextTick();
  reveal();
}

function reveal() {
  section.value?.scrollIntoView({behavior: "smooth", block: "nearest"});
}

function toggleCategory(type: VideoIssueType, checked: boolean) {
  if (!props.selectedFrame) return;
  const issue = ensureMark(props.selectedFrame.index);
  if (!issue) return;
  issue.categories = checked ? [...new Set([...issue.categories, type])] : issue.categories.filter(item => item !== type);
}

function setNote(note: string) {
  if (!props.selectedFrame) return;
  const issue = ensureMark(props.selectedFrame.index);
  if (issue) issue.note = note;
}

function removeMark() {
  draft.issues = draft.issues.filter(issue => issue.frameIndex !== props.selectedFrame?.index);
}

function reviewText(review: VideoReview) {
  return [...review.issues.map(issue => `${issue.timestamp.toFixed(3)} 秒 · ${issue.categories.map(type => videoIssueLabels[type]).join('、') || '已标记问题'}\n${issue.note}`), `修改意见：${review.instructions || '未填写'}`].join('\n\n');
}

watch(() => draft.issues.map(issue => issue.frameIndex), indices => emit('marks', indices), {immediate: true});
defineExpose({ready, mark, flush, reveal});
</script>
<style scoped>
.videoReviewEditor {
  margin-top: 20px;
  padding: 16px;
  border: 1px solid var(--el-border-color);
  border-radius: 10px;
  background: var(--el-fill-color-light);
}

.reviewEditorHeader, .frameIssueHeading, .reviewSaveActions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.reviewEditorHeader {
  align-items: flex-start;
}

.reviewEditorHeader strong, .frameIssueHeading strong {
  font-size: 14px;
}

.reviewEditorHeader p, .reviewHelp {
  color: var(--el-text-color-secondary);
  font-size: 12px;
  line-height: 1.7;
  margin: 8px 0 12px;
}

.reviewSaveActions {
  flex-shrink: 0;
}

.reviewSaveStatus {
  font-size: 12px;
  color: var(--el-text-color-secondary);
}

.reviewFields {
  border: 0;
  margin: 0;
  padding: 0;
  min-width: 0;
}

.frameIssueEditor {
  padding: 14px 0;
  border-top: 1px solid var(--el-border-color-lighter);
}

.reviewIssueCategories {
  display: flex;
  flex-wrap: wrap;
  gap: 10px 16px;
  margin-bottom: 14px;
}

.reviewIssueCategories label {
  display: flex;
  align-items: center;
  gap: 5px;
  font-size: 13px;
  cursor: pointer;
}

.reviewIssueCategories input {
  accent-color: var(--el-color-primary);
}

.reviewTextField {
  display: flex;
  flex-direction: column;
  gap: 8px;
  font-size: 13px;
}

.reviewTextField textarea {
  box-sizing: border-box;
  width: 100%;
  padding: 10px;
  resize: vertical;
  min-height: 72px;
  border: 1px solid var(--el-border-color);
  border-radius: 6px;
  background: var(--el-bg-color);
  color: var(--el-text-color-primary);
  font: inherit;
  line-height: 1.7;
}

.reviewTextField textarea:focus {
  outline: 2px solid var(--el-color-primary);
  outline-offset: 1px;
}

.overallInstructions {
  margin-top: 10px;
}

.markedFrameList {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin: 6px 0 14px;
}

.markedFrameList button {
  max-width: 100%;
  border: 1px solid var(--el-color-warning-light-5);
  border-radius: 5px;
  padding: 5px 8px;
  background: var(--el-color-warning-light-9);
  color: var(--el-color-warning-dark-2);
  cursor: pointer;
  font-size: 12px;
  overflow-wrap: anywhere;
}

.reviewSaveError {
  color: var(--el-color-danger);
  font-size: 13px;
}

.reviewSaveError pre {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  max-height: 180px;
  overflow: auto;
}

@media (max-width: 600px) {
  .videoReviewEditor {
    padding: 12px;
  }

  .reviewEditorHeader {
    flex-direction: column;
    margin-bottom: 12px;
  }

  .reviewSaveActions {
    width: 100%;
  }
}
</style>
