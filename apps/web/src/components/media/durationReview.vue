<template>
  <section class="durationReview" aria-label="合成前时长检查">
    <strong>合成前时长检查 · 预计 {{ review.total.toFixed(2) }} 秒</strong>
    <p v-if="review.assessment">{{ settings?.durationMode === 'strict' ? '严格' : '约' }} {{ settings?.targetDuration }}
      秒 · 范围 {{ review.assessment.min }}–{{ review.assessment.max }} 秒</p>
    <p v-if="review.error" class="warning" role="alert">{{ review.error }}</p>
    <article v-for="shot in review.shots" :key="shot.id">
      <span>{{ shot.title }} · 保留 {{ shot.target }} 秒<template v-if="shot.actual"> / 原片 {{
          shot.actual.toFixed(2)
        }} 秒</template></span>
      <small>{{
          shot.status === 'unknown' ? '合成前将读取实长' : shot.status === 'short' ? '原片明显不足' : shot.status === 'pad' ? `补末帧 ${shot.gap!.toFixed(3)} 秒（上限 0.25 秒）` : '按保留时长裁切'
        }}
        <template v-if="Math.abs(shot.duration-shot.target)>0.001"> · 导出 {{ shot.duration.toFixed(3) }} 秒 /
          {{ shot.frames }} 帧
        </template>
      </small>
      <div v-if="shot.status==='short'">
        <button :disabled="disabled || shot.locked" @click="resolve(shot.id,false)">缩短本镜（全片减少
          {{ (shot.duration - Math.floor(shot.actual! * review.fps) / review.fps).toFixed(2) }} 秒）
        </button>
        <button :disabled="disabled || !resolveDurationShortfall(clips,shot.id,true,review.fps)"
                @click="resolve(shot.id,true)">调整相邻镜头（总时长不变）
        </button>
        <button :disabled="disabled || shot.locked" @click="$emit('regenerate',shot.id)">重新生成本镜</button>
      </div>
    </article>
    <p>{{
        settings?.durationMode === 'strict' ? '严格交付从片尾使用素材余量对齐帧数；' : ''
      }}缩短或补帧后请复核动作、字幕完整性。</p>
  </section>
</template>
<script setup lang="ts">
import {computed} from 'vue';
import {reviewDurations, resolveDurationShortfall, type DurationClip} from '@h3-video/shared/videoDuration';
import type {DurationSettings} from '@h3-video/shared/durationPlanning';

const props = defineProps<{ clips: DurationClip[]; fps?: number; settings?: DurationSettings; disabled?: boolean }>();
const emit = defineEmits<{
  adjust: [changes: Array<{ id: string; duration: number }>];
  regenerate: [shotId: string]
}>();
const review = computed(() => reviewDurations(props.clips, props.fps, props.settings));

function resolve(id: string, redistribute: boolean) {
  const changes = resolveDurationShortfall(props.clips, id, redistribute, review.value.fps);
  if (changes) emit('adjust', changes);
}
</script>
<style scoped>
.durationReview {
  display: grid;
  gap: 8px;
  padding: 10px;
  border: 1px solid var(--h3-border, var(--el-border-color));
  border-radius: 8px;
  font-size: 11px;
  line-height: 1.6
}

.durationReview p {
  margin: 0;
  color: var(--h3-text-secondary, var(--el-text-color-secondary))
}

.durationReview article {
  display: grid;
  gap: 3px;
  border-top: 1px solid var(--h3-border, var(--el-border-color));
  padding-top: 7px
}

.durationReview small {
  color: var(--h3-text-muted, var(--el-text-color-secondary))
}

.durationReview .warning {
  color: var(--h3-warning, var(--el-color-warning-dark-2))
}

.durationReview article div {
  display: flex;
  flex-wrap: wrap;
  gap: 5px
}

.durationReview button {
  font: inherit;
  border: 1px solid var(--h3-border, var(--el-border-color));
  border-radius: 5px;
  padding: 4px 6px;
  color: var(--h3-accent, var(--el-color-primary));
  background: transparent;
  cursor: pointer
}

.durationReview button:disabled {
  opacity: .45;
  cursor: default
}
</style>
