import { expect, test } from 'bun:test';
import { durationAssessment } from '@h3-video/shared/durationPlanning';
import { reviewDurations, resolveDurationShortfall } from '@h3-video/shared/videoDuration';

test('planning accepts a range without forcing an exact 0.1 second sum', () => {
  expect(durationAssessment(59.8, { targetDuration: 60 })?.relation).toBe('within');
  expect(durationAssessment(66, { targetDuration: 60, durationMin: 55, durationMax: 65 })?.relation).toBe('long');
});

test('review separates light padding from a real shortfall and redistributes only available footage', () => {
  const clips = [{ id: 'a', title: 'A', target: 6, actual: 5.875 }, { id: 'b', title: 'B', target: 5, actual: 5.5 }];
  expect(reviewDurations(clips, 24).shots[0]?.status).toBe('pad');
  const short = [{ ...clips[0]!, actual: 5.5 }, clips[1]!];
  expect(reviewDurations(short, 24).shots[0]?.status).toBe('short');
  expect(resolveDurationShortfall(short, 'a', true, 24)?.map(item => item.duration)).toEqual([5.5, 5.5]);
  expect(resolveDurationShortfall(short, 'a', false, 24)?.map(item => item.duration)).toEqual([5.5, 5]);
});

test('strict export moves only within actual source and padding limits', () => {
  const reviewed = reviewDurations([{ id: 'a', title: 'A', target: 1, actual: 1 }], 24, { targetDuration: 1.25, durationMode: 'strict' });
  expect(reviewed.error).toBeUndefined();
  expect(reviewed.shots[0]?.frames).toBe(30);
  expect(reviewDurations([{ id: 'a', title: 'A', target: 1, actual: 1 }], 24,
    { targetDuration: 1.5, durationMode: 'strict' }).error).toContain('无法满足严格总时长');
});
