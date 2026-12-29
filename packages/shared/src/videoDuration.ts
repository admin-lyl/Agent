import { durationAssessment, type DurationSettings } from './durationPlanning';

export const maxDurationPadding = 0.25;
export type DurationClip = { id: string; title: string; target: number; actual?: number; locked?: boolean };
export type DurationReview = ReturnType<typeof reviewDurations>;
export function reviewDurations(clips: DurationClip[], fps = 24, settings: DurationSettings = { targetDuration: 0 }) {
  const rate = Number.isFinite(fps) && fps >= 12 && fps <= 60 ? fps : 24;
  const shots = clips.map(clip => {
    const frames = Math.max(1, Math.round(clip.target * rate));
    const duration = frames / rate;
    const actual = clip.actual && Number.isFinite(clip.actual) && clip.actual > 0 ? clip.actual : undefined;
    const gap = actual === undefined ? undefined : Math.max(0, duration - actual);
    return { ...clip, actual, frames, duration, gap, status: gap === undefined ? 'unknown' : gap > maxDurationPadding + 0.000001 ? 'short' : gap > 0.000001 ? 'pad' : 'trim' };
  });
  const plannedFrames = shots.reduce((sum, shot) => sum + shot.frames, 0);
  const strictFrames = settings.durationMode === 'strict' && settings.targetDuration > 0 ? Math.round(settings.targetDuration * rate) : undefined;
  // Adjust from the end, using real spare footage. Never extend a shot beyond bounded padding.
  let remaining = strictFrames === undefined ? 0 : strictFrames - plannedFrames;
  if (!shots.some(shot => shot.status === 'short' || shot.status === 'unknown')) {
    for (const shot of [...shots].reverse()) {
      if (!remaining || shot.locked) continue;
      const change = remaining > 0 ? Math.min(remaining, Math.max(0, Math.floor((shot.actual! + maxDurationPadding) * rate + 0.000001) - shot.frames))
        : -Math.min(-remaining, Math.max(0, shot.frames - Math.ceil(0.1 * rate)));
      shot.frames += change; shot.duration = shot.frames / rate; remaining -= change;
      shot.gap = Math.max(0, shot.duration - shot.actual!);
      shot.status = shot.gap > 0.000001 ? 'pad' : 'trim';
    }
  }
  const total = shots.reduce((sum, shot) => sum + shot.duration, 0);
  const assessment = durationAssessment(total, settings);
  const error = shots.some(shot => shot.status === 'short') ? '部分原片明显短于保留时长，请缩短本镜、调整相邻镜头或重新生成'
    : settings.durationMode === 'strict' && shots.some(shot => shot.status === 'unknown') ? '严格总时长需先读取全部原片实长，合成前会再次检查'
    : remaining ? '现有素材余量或锁定镜头无法满足严格总时长，请调整时间线或补充素材' :
      settings.durationMode !== 'strict' && assessment && assessment.relation !== 'within' ? `成片估算 ${total.toFixed(2)} 秒，超出允许范围 ${assessment.min}–${assessment.max} 秒，请调整镜头或范围` : undefined;
  return { shots, fps: rate, total, plannedTotal: plannedFrames / rate, strictFrames, assessment, error };
}

/** Explicit user action: shorten the deficient shot, then use adjacent real footage where available. */
export function resolveDurationShortfall(clips: DurationClip[], shotId: string, redistribute: boolean, fps = 24) {
  const index = clips.findIndex(clip => clip.id === shotId);
  if (index < 0 || clips[index]!.locked || !(clips[index]!.actual! > 0)) return undefined;
  const original = clips[index]!;
  const frames = clips.map(clip => Math.max(1, Math.round(clip.target * fps)));
  const shortened = Math.max(1, Math.floor(original.actual! * fps + 0.000001));
  let missing = Math.max(0, frames[index]! - shortened);
  if (!missing) return undefined;
  frames[index] = shortened;
  if (redistribute) {
    const candidates = clips.map((clip, i) => ({ clip, i })).filter(({ i, clip }) => i !== index && !clip.locked).sort((a, b) => Math.abs(a.i - index) - Math.abs(b.i - index));
    for (const { clip, i } of candidates) {
      const capacity = clip.actual ? Math.max(0, Math.floor(clip.actual * fps + 0.000001) - frames[i]!) : 0;
      const add = Math.min(capacity, missing); frames[i]! += add; missing -= add;
      if (!missing) break;
    }
    if (missing) return undefined;
  }
  return clips.map((clip, i) => ({ id: clip.id, duration: frames[i]! / fps }));
}
