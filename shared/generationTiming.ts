export type GenerationTiming = {
  createdAt?: number;
  runStartedAt?: number;
  elapsedMs?: number;
  finishedAt?: number;
};

export function generationElapsedMs(timing: GenerationTiming | undefined, now = Date.now()): number | undefined {
  if (!timing) return undefined;
  const accumulated = Number(timing.elapsedMs);
  const started = Number(timing.runStartedAt);
  if (Number.isFinite(started) && started > 0) {
    return Math.max(0, Number.isFinite(accumulated) ? accumulated : 0) + Math.max(0, now - started);
  }
  if (Number.isFinite(accumulated) && accumulated >= 0 && timing.finishedAt) return accumulated;
  return undefined;
}

export function generationDurationLabel(
  timing: GenerationTiming | undefined,
  status: 'running' | 'succeeded' | 'stopped',
  now = Date.now(),
): string | undefined {
  const elapsed = generationElapsedMs(timing, now);
  if (elapsed === undefined) return undefined;
  const seconds = Math.floor(elapsed / 1000);
  const duration = seconds < 60 ? `${seconds}秒`
    : seconds < 3600 ? `${Math.floor(seconds / 60)}分${seconds % 60}秒`
    : `${Math.floor(seconds / 3600)}小时${Math.floor(seconds % 3600 / 60)}分${seconds % 60}秒`;
  return status === 'running' ? `已用时 ${duration}`
    : status === 'succeeded' ? `生成耗时 ${duration}` : `运行了 ${duration}`;
}
