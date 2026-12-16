import { beforeEach, describe, expect, it } from 'vitest';
import { record, trendOf } from './training/preparationTrend';
import { sessionOf } from './useTrainingSummary';

describe('sessionOf', () => {
  it('counts down today’s moves', () => {
    expect(sessionOf(40, 12, 200)).toEqual({ size: 40, done: 12, left: 28, over: false });
  });
  it('is over once its moves are done, however much is left', () => {
    expect(sessionOf(40, 45, 200)).toEqual({ size: 40, done: 40, left: 0, over: true });
  });
  it('is smaller when there is less to do', () => {
    expect(sessionOf(40, 5, 10)).toEqual({ size: 15, done: 5, left: 10, over: false });
    expect(sessionOf(40, 0, 0).over).toBe(true);
  });
});

describe('preparation trend', () => {
  beforeEach(() => {
    const m = new Map<string, string>();
    globalThis.localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) } as Storage;
  });
  const DAY = 86_400_000;
  const now = new Date(2026, 11, 15, 12).getTime();
  it('has none without an earlier day', () => {
    record(0.5, now);
    expect(trendOf(0.5, now)).toBeNull();
  });
  it('compares with the oldest day of the last week', () => {
    record(0.4, now - 9 * DAY);
    record(0.5, now - 6 * DAY);
    record(0.55, now - 2 * DAY);
    const tr = trendOf(0.6, now)!;
    expect(tr.delta).toBeCloseTo(0.1);
    expect(tr.since).toBe(new Date(2026, 11, 9).getTime());
  });
});
