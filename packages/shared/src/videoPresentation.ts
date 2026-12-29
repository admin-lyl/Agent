export type MediaMetadata = { status: 'ready'; width: number; height: number; duration?: number; hasAudio?: boolean }
    | { status: 'failed'; error: string };
export type VideoFit = 'cover' | 'contain';
export type VideoFraming = { fitMode?: VideoFit; cropX?: number; cropY?: number };
export type VideoOutput = { width: number; height: number; fps: number };
export type FirstFrameInfo = {
    sourceUrl: string;
    original: MediaMetadata;
    preparedUrl?: string;
    prepared?: MediaMetadata;
    framing?: VideoFraming
};

export function ratioNumber(ratio: unknown): number | undefined {
    if (typeof ratio !== 'string' || !/^\d+(?:\.\d+)?:\d+(?:\.\d+)?$/.test(ratio)) return;
    const [w, h] = ratio.split(':').map(Number);
    return w! > 0 && h! > 0 ? w! / h! : undefined;
}

export function ratioMismatch(width: number, height: number, ratio: unknown) {
    const target = ratioNumber(ratio);
    // Allow one percent for codec alignment and common delivery pixel rounding.
    return !!target && Math.abs(width / height / target - 1) > 0.01;
}

export function mediaDimensions(metadata?: MediaMetadata) {
    if (metadata?.status !== 'ready') return '尺寸未读取';
    const ratio = ['9:16', '16:9', '1:1', '4:3', '3:4', '2:3', '3:2', '21:9'].find(value => !ratioMismatch(metadata.width, metadata.height, value));
    return `${metadata.width}×${metadata.height}${ratio ? ' · ' + ratio : ''}`;
}

export function mediaTime(value: unknown) {
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0) return '未读取';
    // Keep fractional seconds visible; 5.88 must not be presented as exactly 6.
    const hundredths = Math.round(n * 100);
    const wholeSeconds = Math.floor(hundredths / 100);
    const fraction = hundredths % 100;
    return `${Math.floor(wholeSeconds / 60)}:${String(wholeSeconds % 60).padStart(2, '0')}${fraction ? '.' + String(fraction).padStart(2, '0').replace(/0$/, '') : ''}`;
}

export function cropPosition(value: unknown) {
    const n = Number(value ?? 0.5);
    return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0.5;
}

export function defaultVideoOutput(ratio: unknown): VideoOutput {
    const r = ratioNumber(ratio) || 16 / 9;
    return r >= 1 ? {width: Math.round(720 * r / 2) * 2, height: 720, fps: 24}
        : {width: 720, height: Math.round(720 / r / 2) * 2, fps: 24};
}
