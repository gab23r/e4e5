/**
 * The results of the positions the moves lead to (ExplorerMove.reached): moves are scored on the
 * position they reach, every move order counted, not on their own games from this position.
 */
import { totalGames, type ExplorerResponse, type Results } from './explorer.js';
import { playUci } from './position.js';

/**
 * The positions after the moves of `data` (each move once, FEN), the moves played in fewer than
 * `minShare` of the games left out.
 */
export function nextPositions(fen: string, data: ExplorerResponse, minShare = 0): Map<string, string> {
  const total = totalGames(data);
  const out = new Map<string, string>();
  for (const m of data.moves) {
    if (total > 0 && totalGames(m) / total < minShare) continue;
    const next = playUci(fen, m.uci);
    if (next) out.set(m.uci, next.toFen);
  }
  return out;
}

/** `data` with the results of the position after each move (`resultsAt` of its FEN), when known. */
export function withReached(data: ExplorerResponse, next: Map<string, string>, resultsAt: (fen: string) => Results | null | undefined): ExplorerResponse {
  return {
    ...data,
    moves: data.moves.map((m) => {
      const f = next.get(m.uci);
      const r = f ? resultsAt(f) : null;
      return r ? { ...m, reached: { white: r.white, draws: r.draws, black: r.black } } : m;
    }),
  };
}
