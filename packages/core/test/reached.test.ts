import { describe, expect, it } from 'vitest';
import { nextPositions, playUci, scoredResults, START_FEN, withReached, type ExplorerResponse } from '../src/index.js';

describe('reached', () => {
  const data: ExplorerResponse = {
    white: 60, draws: 20, black: 20,
    moves: [
      { uci: 'e2e4', san: 'e4', white: 55, draws: 20, black: 15 },
      { uci: 'h2h4', san: 'h4', white: 5, draws: 0, black: 5 },
    ],
  };
  it('scores a move on the position it reaches when known, else on its own games', () => {
    const next = nextPositions(START_FEN, data, 0.5);
    expect([...next.keys()]).toEqual(['e2e4']);
    const e4 = playUci(START_FEN, 'e2e4')!.toFen;
    const out = withReached(data, next, (f) => (f === e4 ? { white: 400, draws: 200, black: 400 } : null));
    expect(scoredResults(out.moves[0]!)).toEqual({ white: 400, draws: 200, black: 400 });
    // The move's own counts (how often it is played here) are kept.
    expect(out.moves[0]!.white).toBe(55);
    expect(scoredResults(out.moves[1]!)).toBe(out.moves[1]);
  });
});
