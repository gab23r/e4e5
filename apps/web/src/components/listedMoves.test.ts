import { describe, expect, it } from 'vitest';
import type { ExplorerResponse } from '@e4e5/core';
import { listedMoves } from './LevelTable';

/** [uci, white wins, draws, black wins] */
const stats = (moves: [string, number, number, number][]): ExplorerResponse => ({
  white: moves.reduce((n, m) => n + m[1], 0),
  draws: moves.reduce((n, m) => n + m[2], 0),
  black: moves.reduce((n, m) => n + m[3], 0),
  moves: moves.map(([uci, white, draws, black]) => ({ uci, san: uci, white, draws, black })),
});
const WHITE_TO_MOVE = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -';

describe('the moves of the analysis table', () => {
  // 1000 games: a 60%, b 30%, c 4% (scores well), d 4%, e 2%.
  const data = stats([
    ['a', 300, 0, 300],
    ['b', 150, 0, 150],
    ['c', 35, 0, 5],
    ['d', 10, 0, 30],
    ['e', 10, 0, 10],
  ]);
  it('my move: 5% of the games, or among the 3 best on their own score', () => {
    expect(listedMoves(data, WHITE_TO_MOVE, 'white', () => false)).toEqual(['a', 'b', 'c']);
  });
  it('the opponent’s move: 3% of the games', () => {
    expect(listedMoves(data, WHITE_TO_MOVE, 'black', () => false)).toEqual(['a', 'b', 'c', 'd']);
  });
  it('a move of the repertoire, or Stockfish’s best, whatever its share', () => {
    expect(listedMoves(data, WHITE_TO_MOVE, 'black', (u) => u === 'e')).toContain('e');
    expect(listedMoves(data, WHITE_TO_MOVE, 'white', () => false, 'e')).toContain('e');
  });
});
