export type AlignRect = { x: number; y: number; width: number; height: number };
export type AlignmentGuide = { vertical?: number; horizontal?: number; dx: number; dy: number };

function nearestDelta(moving: number[], targets: number[], threshold: number) {
    let best: number | undefined;
    for (const source of moving) {
        for (const target of targets) {
            const delta = target - source;
            if (Math.abs(delta) <= threshold && (best === undefined || Math.abs(delta) < Math.abs(best))) best = delta;
        }
    }
    return best;
}

/** Align the nearest edges/centers of the moving rectangle to other nodes. */
export function computeAlignment(moving: AlignRect, others: AlignRect[], threshold: number): AlignmentGuide {
    if (!others.length || threshold <= 0) return {dx: 0, dy: 0};
    const movingX = [moving.x, moving.x + moving.width / 2, moving.x + moving.width];
    const movingY = [moving.y, moving.y + moving.height / 2, moving.y + moving.height];
    const otherX = others.flatMap(rect => [rect.x, rect.x + rect.width / 2, rect.x + rect.width]);
    const otherY = others.flatMap(rect => [rect.y, rect.y + rect.height / 2, rect.y + rect.height]);
    const dx = nearestDelta(movingX, otherX, threshold) ?? 0;
    const dy = nearestDelta(movingY, otherY, threshold) ?? 0;
    const guide: AlignmentGuide = {dx, dy};
    if (dx) {
        const aligned = movingX.map(value => value + dx).find(value => otherX.some(target => Math.abs(target - value) < 0.01));
        if (aligned !== undefined) guide.vertical = aligned;
    }
    if (dy) {
        const aligned = movingY.map(value => value + dy).find(value => otherY.some(target => Math.abs(target - value) < 0.01));
        if (aligned !== undefined) guide.horizontal = aligned;
    }
    return guide;
}
