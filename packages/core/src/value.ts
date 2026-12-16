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
 * How prepared I am: the share of my games where I would find my moves, i.e. the recall of each
 * position (0 for one not learnt) weighted by how often it comes up at my level (`reach`; all
 * equal without statistics). It goes up with the training and down with forgetting. 0 to 1;
 * null without any position.
 */
export function preparation(positions: Iterable<{ reach: number; recall: number }>): number | null {
  let weight = 0;
  let known = 0;
  for (const p of positions) {
    weight += p.reach;
    known += p.reach * p.recall;
  }
  return weight > 0 ? known / weight : null;
}
