export type DurationSettings = {
    targetDuration: number;
    durationMode?: 'approximate' | 'strict';
    durationMin?: number;
    durationMax?: number;
};

export function durationRange(settings: DurationSettings) {
    const target = Number(settings.targetDuration);
    if (!(target > 0)) return undefined;
    const margin = Math.max(2, Math.min(5, target * 0.1));
    return {
        min: settings.durationMin && settings.durationMax ? settings.durationMin : Math.max(0.1, target - margin),
        max: settings.durationMin && settings.durationMax ? settings.durationMax : Math.min(600, target + margin),
    };
}

export function durationAssessment(total: number, settings: DurationSettings) {
    const range = durationRange(settings);
    if (!range || !(total > 0)) return undefined;
    const relation = total < range.min - 0.0001 ? 'short' : total > range.max + 0.0001 ? 'long' : 'within';
    return {...range, total, relation, exactExport: settings.durationMode === 'strict'} as const;
}

/** An existing video remains usable when only its final-cut length changes within its generated slot. */
export function generatedDurationCanCover(target: number, generated: number) {
    return Number.isFinite(target) && Number.isFinite(generated) && target > 0 && generated + 0.0001 >= target;
}
