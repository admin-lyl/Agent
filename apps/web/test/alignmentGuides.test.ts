import {describe, expect, test} from 'bun:test';
import {computeAlignment} from '../src/pages/canvas/alignmentGuides';

describe('canvas alignment guides', () => {
    const other = {x: 100, y: 100, width: 200, height: 100};
    test('snaps left edges and reports the vertical guide', () => {
        const guide = computeAlignment({x: 104, y: 400, width: 80, height: 40}, [other], 8);
        expect(guide.dx).toBe(-4);
        expect(guide.vertical).toBe(100);
        expect(guide.dy).toBe(0);
    });
    test('snaps centers on both axes and ignores distant nodes', () => {
        const centered = computeAlignment({x: 160, y: 135, width: 80, height: 40}, [other], 6);
        expect(centered.dx).toBe(0);
        expect(centered.dy).toBe(-5);
        expect(centered.horizontal).toBe(150);
        const far = computeAlignment({x: 500, y: 500, width: 50, height: 50}, [other], 6);
        expect(far).toEqual({dx: 0, dy: 0});
    });
    test('empty targets and zero threshold never snap', () => {
        expect(computeAlignment({x: 0, y: 0, width: 10, height: 10}, [], 8)).toEqual({dx: 0, dy: 0});
        expect(computeAlignment({x: 100, y: 100, width: 10, height: 10}, [other], 0)).toEqual({dx: 0, dy: 0});
    });
});
