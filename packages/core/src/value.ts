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
 * How prepared I am: the share of my games (at my level) where I get through my preparation
 * without forgetting a move — to its end, or until the opponent leaves it. A game fails at the
 * first position of mine where I do not find my move: that position's reach × the chance I got
 * there (every position of mine before it on its line found) × the chance I forget it here
 * (1 − `recall`; 1 for a position not learnt). A position everybody reaches counts no more than
 * the line behind it: knowing the first moves of a repertoire is not being prepared.
 *
 * `reach`: how often each position comes up at my level; without it, the opponent's moves of the
 * repertoire in a position are taken as equally likely. 0 to 1; null without any position.
 */
export function preparation(positions: readonly TrainingPosition[], recall: (fen: string) => number, reach?: (fen: string) => number): number | null {
  const mine = new Set(positions.map((p) => p.fen));
  // Without statistics: the opponent's moves of the repertoire in a position, equally likely.
  let reachOf = reach;
  if (!reachOf) {
    const replies = new Map<string, Set<string>>();
    for (const p of positions)
      for (const m of p.path) if (!mine.has(m.fromFen)) (replies.get(m.fromFen) ?? replies.set(m.fromFen, new Set()).get(m.fromFen)!).add(m.uci);
    const byFen = new Map(positions.map((p) => [p.fen, p.path.reduce((r, m) => (mine.has(m.fromFen) ? r : r / (replies.get(m.fromFen)?.size ?? 1)), 1)]));
    reachOf = (fen) => byFen.get(fen) ?? 0;
  }
  let top = 0;
  let fail = 0;
  for (const p of positions) {
    const before = p.path.filter((m) => mine.has(m.fromFen) && m.fromFen !== p.fen);
    const r = reachOf(p.fen);
    if (before.length === 0) top += r;
    const there = before.reduce((x, m) => x * recall(m.fromFen), 1);
    fail += r * there * (1 - recall(p.fen));
  }
  return top > 0 ? Math.min(1, Math.max(0, 1 - fail / top)) : null;
}
