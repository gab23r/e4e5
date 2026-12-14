import { describe, expect, it } from 'vitest';
import { positionValue } from '@mansuba/core';
import { NO_STATS_NEW, reachWithFloor, sessionOrder, stopsLine, type SessionEntry } from './reviewOrder';

const e = (item: string, _group: string, value: number, at = 0): SessionEntry<string> => ({ item, value, at });
/** A review: reach × cost × risk. */
const due = (item: string, group: string, risk: number, reach: number, cost = 0.05, at = 0) => e(item, group, positionValue(reach, cost, risk), at);
/** A new line: its best position's reach × cost (risk 1). */
const fresh = (item: string, group: string, reach: number, cost = 0.05, at = 0) => e(item, group, positionValue(reach, cost, 1), at);

describe('training session order', () => {
  it('reviews the frequent position at risk before the rare one, even more overdue', () => {
    expect(sessionOrder([due('rare', 'A', 0.6, 0.01, 0.05, 0), due('frequent', 'A', 0.3, 0.3, 0.05, 100)])).toEqual(['frequent', 'rare']);
  });

  it('learns a frequent new line before reviewing a rare position', () => {
    expect(sessionOrder([due('deep', 'A', 0.2, 0.001), fresh('new', 'A', 0.05)])).toEqual(['new', 'deep']);
  });

  it('reviews a surprising move (high cost) before an obvious one as frequent', () => {
    expect(sessionOrder([due('obvious', 'A', 0.2, 0.1, 0.01), due('surprising', 'A', 0.2, 0.1, 0.3)])).toEqual(['surprising', 'obvious']);
  });

  it('mixes the repertoires: the most valuable position first, whatever its repertoire', () => {
    const order = sessionOrder([e('a1', 'A', 0.01), e('b1', 'B', 0.04), e('a2', 'A', 0.035), e('b2', 'B', 0.03)]);
    expect(order).toEqual(['b1', 'a2', 'b2', 'a1']);
  });

  it('without statistics: by risk, the most overdue first among equals, new lines last', () => {
    const order = sessionOrder([e('late', 'A', 0.5, 0), e('new', 'A', NO_STATS_NEW, 0), e('later', 'A', 0.5, 50), e('risky', 'A', 0.8, 99), e('other-new', 'B', NO_STATS_NEW, 1)]);
    expect(order).toEqual(['risky', 'late', 'later', 'new', 'other-new']);
  });
});

describe('reach of a position the statistics do not hold', () => {
  it('is half the reach of the rarest stored position: under every stored one, never nothing', () => {
    const reach = reachWithFloor({ a: 0.4, b: 0.02, c: 0.005 })!;
    expect(reach('a')).toBe(0.4);
    expect(reach('unknown')).toBe(0.0025);
    // Even at a high risk, it does not pass a stored position its risk would not pass with that reach.
    const order = sessionOrder([due('rare-stored', 'A', 0.5, reach('c')), due('unknown-risky', 'A', 0.9, reach('x')), due('frequent', 'A', 0.2, reach('b'))]);
    expect(order).toEqual(['frequent', 'rare-stored', 'unknown-risky']);
  });
  it('none without statistics', () => {
    expect(reachWithFloor(undefined)).toBeUndefined();
  });
});

describe('a line goes on only while it succeeds', () => {
  it('stops at a mistake or a move shown', () => {
    expect(stopsLine('mistake')).toBe(true);
    expect(stopsLine('shown')).toBe(true);
  });
  it('goes on after a right answer, and while learning new moves', () => {
    expect(stopsLine('correct')).toBe(false);
    expect(stopsLine('alternative')).toBe(false);
    expect(stopsLine('new')).toBe(false);
  });
});
