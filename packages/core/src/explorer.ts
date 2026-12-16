/** Lichess opening explorer: types and parameter helpers (shared by server and web). */

export type Speed = 'bullet' | 'blitz' | 'rapid' | 'classical';

/** Rating buckets of the Lichess explorer: 1600 means 1600-1799, etc. */
export const RATING_BUCKETS = [0, 1000, 1200, 1400, 1600, 1800, 2000, 2200, 2500] as const;

export interface ExplorerMove {
  uci: string;
  san: string;
  white: number;
  draws: number;
  black: number;
  averageRating?: number;
  /**
   * The results of every game reaching the position after the move, whatever the move order
   * (the move's own counts are its games from this position only): what the move is scored on
   * (see scoredResults). Missing: that position not looked up, or too rare to be stored.
   */
  reached?: Results;
}

/** Games won by white, drawn, won by black. */
export interface Results {
  white: number;
  draws: number;
  black: number;
}

/**
 * The results a move is scored on: those of the position it leads to (every move order) when
 * known, else its own games. A score does not depend on the way the next position is reached;
 * the move's own counts still say how often it is played here.
 */
export function scoredResults(m: ExplorerMove): Results {
  return m.reached && m.reached.white + m.reached.draws + m.reached.black > 0 ? m.reached : m;
}

export interface ExplorerResponse {
  white: number;
  draws: number;
  black: number;
  moves: ExplorerMove[];
  opening?: { eco: string; name: string } | null;
}

/**
 * Buckets for "players of my level": the bucket containing the rating, plus its closest
 * neighbour (above if the rating is in the upper half of its bucket, below otherwise).
 */
export function bucketsFor(rating: number): number[] {
  const b = RATING_BUCKETS;
  let i = 0;
  while (i + 1 < b.length && rating >= b[i + 1]!) i++;
  const lo = b[i]!;
  const hi = b[i + 1] ?? lo + 300;
  const [preferred, other] = rating - lo >= (hi - lo) / 2 ? [b[i + 1], b[i - 1]] : [b[i - 1], b[i + 1]];
  const neighbour = preferred ?? other;
  return neighbour === undefined ? [lo] : [lo, neighbour].sort((x, y) => x - y);
}

export function totalGames(x: { white: number; draws: number; black: number }): number {
  return x.white + x.draws + x.black;
}
