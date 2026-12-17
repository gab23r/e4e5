/**
 * What training a position is worth, to win games: how often it comes up at my level (its reach)
 * times what I lose there if I have forgotten my move (its cost), times the risk of having
 * forgotten it (1 for a move never learnt). One measure for the reviews and the new moves, so they
 * are ordered together: a rare position due loses to a frequent one not learnt yet.
 */
import { scoredResults, totalGames, type ExplorerResponse } from './explorer.js';
import type { Color } from './position.js';
import type { TrainingPosition } from './training.js';

/** Games of a move counted as this many games at the position's average score (shrinks small samples). */
const PRIOR_GAMES = 20;
/** Fewer games than this at the position: its cost is not known (the default is used). */
const MIN_GAMES = 30;
/** No position is worth nothing: an obvious move still has to be played (and its line followed). */
export const COST_FLOOR = 0.01;
/** The cost of a position without statistics (or too few games). */
export const DEFAULT_COST = 0.03;

/**
 * What I lose in a position if I have forgotten my move (`mine`, UCI): I then play as a player of
 * my level does (the moves of the statistics, by how often they are played), each one scoring
 * less than mine costing the difference. An obvious move (the one nearly everybody plays) costs
 * little, a surprising one (rarely played, the natural moves scoring worse) a lot. Scores are
 * shrunk to the position's average by PRIOR_GAMES (a move of a few games says little). Undefined:
 * too few games to say.
 */
export function errorCost(stats: ExplorerResponse, mine: string, color: Color): number | undefined {
  const total = totalGames(stats);
  if (total < MIN_GAMES) return undefined;
  const points = (x: { white: number; draws: number; black: number }) => (color === 'white' ? x.white : x.black) + x.draws / 2;
  const average = points(stats) / total;
  // A move scored on the position it reaches, every move order counted (scoredResults).
  const score = (m: ExplorerResponse['moves'][number]) => {
    const r = scoredResults(m);
    return (points(r) + PRIOR_GAMES * average) / (totalGames(r) + PRIOR_GAMES);
  };
  const own = stats.moves.find((m) => m.uci === mine);
  // My move never played at this level: it scores the average (nothing says better).
  const myScore = own ? score(own) : average;
  let cost = 0;
  for (const m of stats.moves) {
    if (m.uci === mine) continue;
    cost += (totalGames(m) / total) * Math.max(0, myScore - score(m));
  }
  return Math.max(COST_FLOOR, cost);
}

/** What reviewing (or learning, `risk` 1) a position is worth: reach × cost × risk. */
export function positionValue(reach: number, cost: number, risk: number): number {
  return reach * Math.max(COST_FLOOR, cost) * risk;
}

/**
 * What learning the line from each position is worth: the most a position of its line (it or one
 * after it, whatever the branch) is worth learning. A line starting with an obvious move but
 * leading to a surprising one is worth learning for that one (it is reached through the line).
 * `value`: what learning one position is worth (reach × cost).
 */
export function lineValues(positions: readonly TrainingPosition[], value: (fen: string) => number): Map<string, number> {
  const out = new Map<string, number>();
  for (const p of positions) out.set(p.fen, value(p.fen));
  // Deepest first: each position passes its best to the position of mine before it on its line.
  for (const p of [...positions].sort((a, b) => b.path.length - a.path.length)) {
    const prev = p.path.length >= 2 ? p.path[p.path.length - 2]!.fromFen : null;
    if (prev === null || !out.has(prev)) continue;
    const v = out.get(p.fen)!;
    if (v > out.get(prev)!) out.set(prev, v);
  }
  return out;
}

/**
 * How well I know a repertoire, by how often its lines are played: when the opponent plays one of
 * my lines (each of its replies in the repertoire by how often it is played at my level, the
 * replies I have not prepared left out), the chance I get to the end of it without forgetting a
 * move. A line fails at the first position of mine where I do not find my move (1 − `recall`; 1
 * for a position not learnt), the positions after it then never played. Knowing the first moves
 * of a repertoire is not knowing it: a line counts once known to its end.
 *
 * `reach`: how often each position comes up at my level; without it, the opponent's moves of the
 * repertoire in a position are taken as equally likely. 0 to 1; null without any position.
 */
export function preparation(positions: readonly TrainingPosition[], recall: (fen: string) => number, reach?: (fen: string) => number): number | null {
  const mine = new Set(positions.map((p) => p.fen));
  const weightOf = reach ?? (() => 1);
  /** My position before each one on its line (null: the first of mine on it). */
  const prevOf = (p: TrainingPosition) => {
    for (let i = p.path.length - 1; i >= 0; i--) {
      const f = p.path[i]!.fromFen;
      if (f !== p.fen && mine.has(f)) return f;
    }
    return null;
  };
  // The opponent's replies after one of my positions share it by how often each is played,
  // among the replies of the repertoire only (grouped by the position the opponent plays in).
  const groupOf = (p: TrainingPosition) => p.path.at(-1)?.fromFen ?? '';
  const sums = new Map<string, number>();
  for (const p of positions) sums.set(groupOf(p), (sums.get(groupOf(p)) ?? 0) + weightOf(p.fen));
  const share = new Map<string, number>();
  const there = new Map<string, number>(); // the chance to get to a position without a slip before
  let top = 0;
  let fail = 0;
  for (const p of [...positions].sort((a, b) => a.path.length - b.path.length)) {
    const prev = prevOf(p);
    const sum = sums.get(groupOf(p)) || 1;
    const s = (prev === null ? 1 : (share.get(prev) ?? 0)) * (weightOf(p.fen) / sum);
    const reached = prev === null ? 1 : (there.get(prev) ?? 0) * recall(prev);
    share.set(p.fen, s);
    there.set(p.fen, reached);
    if (prev === null) top += s;
    fail += s * reached * (1 - recall(p.fen));
  }
  return top > 0 ? Math.min(1, Math.max(0, 1 - fail / top)) : null;
}

/** The recall at which a move is due again (FSRS's default retention, the one scheduled). */
export const DUE_RECALL = 0.9;

/**
 * How far along the learning goal I am (0 to 1, null without any position): `preparation` over
 * the positions of the goal, a move known when it is not due yet (its recall at least DUE_RECALL),
 * less and less as it gets overdue. A line counts once known down to the goal's depth, by how
 * often it is played: everything of the goal learnt and up to date is 1.
 */
export function goalProgress(positions: readonly TrainingPosition[], recall: (fen: string) => number, reach?: (fen: string) => number): number | null {
  return preparation(positions, (f) => Math.min(1, recall(f) / DUE_RECALL), reach);
}
