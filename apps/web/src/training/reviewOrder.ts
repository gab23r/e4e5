/**
 * The order of a training session: each position is worth what training it does to win games
 * (core value.ts): how often it comes up at my level × what I lose there if I have forgotten my
 * move × the risk of having forgotten it (1 for a new line, worth its best position). A review and
 * a new line compete on that one measure, whatever their repertoire (one repertoire is trained by
 * opening its own training): a rare position due loses to a frequent line not learnt yet. Without
 * statistics: the risk alone, the new lines after the reviews; ties: the most overdue first.
 *
 * Stopping before the end leaves what was worth the least.
 */

export interface SessionEntry<T> {
  item: T;
  /** What training it is worth now (see above); negative: after everything else (no statistics). */
  value: number;
  /** When it became due (ms), or its rank for a new line: the first among equals. */
  at: number;
}

/** Without statistics: what a review is worth (its risk); a new line comes after every review. */
export const NO_STATS_NEW = -1;

/** The session's order: the positions by value, the most valuable first. */
export function sessionOrder<T>(entries: SessionEntry<T>[]): T[] {
  return [...entries].sort((x, y) => y.value - x.value || x.at - y.at).map((e) => e.item);
}

/**
 * The reach of a position at my level, from the statistics' probabilities (`probs`, by position):
 * a position they do not hold is too rare to be stored (under the threshold of games kept): its
 * reach is somewhere under the rarest one they hold, so it is given half of it (the middle of what
 * it can be). It never counts more than a stored position would, nor for nothing (its risk still
 * orders it among the rare ones).
 */
export function reachWithFloor(probs: Record<string, number> | undefined): ((fen: string) => number) | undefined {
  if (!probs) return undefined;
  let floor = Infinity;
  for (const p of Object.values(probs)) if (p > 0 && p < floor) floor = p;
  const rarest = Number.isFinite(floor) ? floor / 2 : 0;
  return (fen) => {
    const p = probs[fen];
    return p !== undefined && p > 0 ? p : rarest;
  };
}

/**
 * A line goes on only while it succeeds: a mistake (or the move shown) ends it, what follows the
 * move missed waits for it (core underShaky) and the next line comes. Learning a new move (shown
 * with its arrows) never ends it.
 */
export function stopsLine(outcome: 'correct' | 'alternative' | 'mistake' | 'shown' | 'new'): boolean {
  return outcome === 'mistake' || outcome === 'shown';
}
