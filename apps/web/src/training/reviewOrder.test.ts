import { describe, expect, it } from 'vitest';
import { priorityOf, reachWithFloor, sessionOrder, stopsLine, type DueEntry } from './reviewOrder';

const due = (item: string, group: string, risk: number, reach?: number, at = 0): DueEntry<string> => ({ item, group, risk, reach, at });

describe('review session order', () => {
  it('values a position by how often it comes up times the risk of having forgotten it', () => {
    expect(priorityOf({ risk: 0.5, reach: 0.4 }, true)).toBeCloseTo(0.2);
    // Unknown to the statistics: worth nothing beside the ones they reach.
    expect(priorityOf({ risk: 0.9 }, true)).toBe(0);
    // Without statistics: the risk alone.
    expect(priorityOf({ risk: 0.9 }, false)).toBe(0.9);
  });

  it('reviews the frequent position at risk before the rare one, even more overdue', () => {
    const order = sessionOrder([due('rare', 'A', 0.6, 0.01, 0), due('frequent', 'A', 0.3, 0.3, 100)], [], true);
    expect(order).toEqual(['frequent', 'rare']);
  });

  it('groups by repertoire, the most valuable first, its reviews then its new lines', () => {
    const order = sessionOrder(
      [due('a1', 'A', 0.2, 0.1), due('b1', 'B', 0.5, 0.4), due('a2', 'A', 0.5, 0.05), due('b2', 'B', 0.2, 0.1)],
      [
        { item: 'a-new', group: 'A' },
        { item: 'b-new', group: 'B' },
        { item: 'c-new', group: 'C' },
      ],
      true,
    );
    // B is worth 0.22, A 0.045; C has new lines only: last.
    expect(order).toEqual(['b1', 'b2', 'b-new', 'a2', 'a1', 'a-new', 'c-new']);
  });

  it('without statistics: by risk, the most overdue first among equals', () => {
    const order = sessionOrder([due('late', 'A', 0.5, undefined, 0), due('later', 'A', 0.5, undefined, 50), due('risky', 'A', 0.8, undefined, 99)], [], false);
    expect(order).toEqual(['risky', 'late', 'later']);
  });
});

describe('reach of a position the statistics do not hold', () => {
  it('is half the reach of the rarest stored position: under every stored one, never nothing', () => {
    const reach = reachWithFloor({ a: 0.4, b: 0.02, c: 0.005 })!;
    expect(reach('a')).toBe(0.4);
    expect(reach('unknown')).toBe(0.0025);
    // Even at a high risk, it does not pass a stored position its risk would not pass with that reach.
    const order = sessionOrder(
      [due('rare-stored', 'A', 0.5, reach('c')), due('unknown-risky', 'A', 0.9, reach('x')), due('frequent', 'A', 0.2, reach('b'))],
      [],
      true,
    );
    expect(order).toEqual(['frequent', 'rare-stored', 'unknown-risky']);
  });
  it('none without statistics', () => {
    expect(reachWithFloor(undefined)).toBeUndefined();
  });
});

describe('a line goes on only while it succeeds past the positions to do', () => {
  it('stops at a mistake or a move shown on a position not due', () => {
    expect(stopsLine(false, 'mistake')).toBe(true);
    expect(stopsLine(false, 'shown')).toBe(true);
    expect(stopsLine(false, 'correct')).toBe(false);
    expect(stopsLine(false, 'alternative')).toBe(false);
  });
  it('goes on whatever the answer on a position to do', () => {
    expect(stopsLine(true, 'mistake')).toBe(false);
    expect(stopsLine(true, 'shown')).toBe(false);
  });
});
