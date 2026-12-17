import { beforeEach, describe, expect, it } from 'vitest';
import { record, trendOf } from './training/preparationTrend';
import { sessionOf } from './useTrainingSummary';

describe('sessionOf', () => {
  it('is what is due today and the new moves of the day, however many', () => {
    expect(sessionOf(12, 200)).toEqual({ size: 212, done: 12, left: 200, over: false });
    expect(sessionOf(5, 10)).toEqual({ size: 15, done: 5, left: 10, over: false });
  });
  it('is over once nothing is left to do', () => {
    expect(sessionOf(45, 0)).toEqual({ size: 45, done: 45, left: 0, over: true });
    expect(sessionOf(0, 0).over).toBe(true);
  });
});

describe('preparation trend', () => {
  beforeEach(() => {
    const m = new Map<string, string>();
    globalThis.localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) } as Storage;
  });
  const DAY = 86_400_000;
  const G = 0.002;
  const now = new Date(2026, 11, 15, 12).getTime();
  it('has none without an earlier day', () => {
    record(G, 0.5, now);
    expect(trendOf(G, 0.5, now)).toBeNull();
  });
  it('compares with the oldest day of the last week', () => {
    record(G, 0.4, now - 9 * DAY);
    record(G, 0.5, now - 6 * DAY);
    record(G, 0.55, now - 2 * DAY);
    const tr = trendOf(G, 0.6, now)!;
    expect(tr.delta).toBeCloseTo(0.1);
    expect(tr.since).toBe(new Date(2026, 11, 9).getTime());
  });
  it('keeps one history per goal', () => {
    record(G, 0.4, now - 3 * DAY);
    expect(trendOf(0, 0.6, now)).toBeNull();
  });
});
