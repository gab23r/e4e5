import { describe, expect, it } from 'vitest';
import { COST_FLOOR, errorCost, lineValues, positionValue, preparation, type ExplorerResponse, type RepMove } from '../src/index.js';

/** A position's statistics from its moves (games won by white, drawn, won by black). */
const stats = (moves: [uci: string, w: number, d: number, b: number][]): ExplorerResponse => {
  const ms = moves.map(([uci, white, draws, black]) => ({ uci, san: uci, white, draws, black }));
  const sum = (k: 'white' | 'draws' | 'black') => ms.reduce((n, m) => n + m[k], 0);
  return { white: sum('white'), draws: sum('draws'), black: sum('black'), moves: ms };
};

describe('errorCost', () => {
  it('costs little for the move nearly everybody plays', () => {
    const s = stats([
      ['e2e4', 450, 100, 450],
      ['d2d4', 20, 5, 25],
    ]);
    expect(errorCost(s, 'e2e4', 'white')).toBe(COST_FLOOR);
  });

  it('costs a lot for a rare move when the natural ones score worse', () => {
    const s = stats([
      ['a2a3', 300, 100, 600], // the natural move: 35 %
      ['b2b4', 140, 20, 40], // mine: 75 %
    ]);
    const cost = errorCost(s, 'b2b4', 'white')!;
    // 5/6 of the players play a2a3, which scores about 0.35 against my 0.7 or so.
    expect(cost).toBeGreaterThan(0.25);
    expect(cost).toBeLessThan(0.35);
  });

  it('counts from my side (black)', () => {
    const s = stats([
      ['e7e5', 600, 100, 300],
      ['c7c5', 30, 10, 60],
    ]);
    expect(errorCost(s, 'c7c5', 'black')!).toBeGreaterThan(0.1);
    expect(errorCost(s, 'c7c5', 'white')).toBe(COST_FLOOR);
  });

  it('shrinks a move of a few games to the average', () => {
    const s = stats([
      ['e2e4', 500, 0, 500],
      ['h2h4', 3, 0, 0], // 100 % in 3 games: barely better than average
    ]);
    expect(errorCost(s, 'h2h4', 'white')!).toBeLessThan(0.1);
  });

  it('scores a move on the position it reaches, every move order counted', () => {
    const s = stats([
      ['a2a3', 300, 100, 600], // the natural move: 35 %
      ['b2b4', 40, 5, 5], // mine: 85 % in its 50 games from here…
    ]);
    const alone = errorCost(s, 'b2b4', 'white')!;
    // …but the position after it scores 40 % over its 1000 games (other move orders): little to lose.
    s.moves[1]!.reached = { white: 350, draws: 100, black: 550 };
    expect(errorCost(s, 'b2b4', 'white')!).toBeLessThan(alone / 3);
  });

  it('is unknown with too few games', () => {
    expect(errorCost(stats([['e2e4', 5, 2, 3]]), 'e2e4', 'white')).toBeUndefined();
  });
});

describe('lineValues', () => {
  const m = (from: string, to: string): RepMove => ({ fromFen: from, toFen: to, uci: `${from}${to}`, san: to });
  // a → b → c (my positions), and a → d.
  const positions = [
    { fen: 'a', path: [] },
    { fen: 'b', path: [m('a', 'a1'), m('a1', 'b')] },
    { fen: 'c', path: [m('a', 'a1'), m('a1', 'b'), m('b', 'b1'), m('b1', 'c')] },
    { fen: 'd', path: [m('a', 'a2'), m('a2', 'd')] },
  ];

  it('gives each position the best of its line', () => {
    const v = lineValues(positions, (f) => ({ a: 0.01, b: 0.002, c: 0.05, d: 0.003 })[f]!);
    expect(Object.fromEntries(v)).toEqual({ a: 0.05, b: 0.05, c: 0.05, d: 0.003 });
  });

  it('multiplies reach, cost and risk, never below the floor of cost', () => {
    expect(positionValue(0.5, 0.2, 0.1)).toBeCloseTo(0.01);
    expect(positionValue(0.5, 0, 1)).toBeCloseTo(0.5 * COST_FLOOR);
  });
});

describe('preparation', () => {
  it('weights the recall of each position by how often it comes up', () => {
    // Known well where it matters (90 % of the games), not learnt in a rare line.
    expect(preparation([{ reach: 0.9, recall: 1 }, { reach: 0.1, recall: 0 }])).toBeCloseTo(0.9);
    expect(preparation([{ reach: 0.1, recall: 1 }, { reach: 0.9, recall: 0 }])).toBeCloseTo(0.1);
  });
  it('is null without any position', () => {
    expect(preparation([])).toBeNull();
  });
});
