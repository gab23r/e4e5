/**
 * The order of a training session, by repertoire blocks:
 *
 * - each position is worth what training it does to win games (core value.ts): how often it comes
 *   up at my level × what I lose there if I have forgotten my move × the risk of having forgotten
 *   it (1 for a new line, worth its best position); a review and a new line compete on that one
 *   measure, a rare position due losing to a frequent line not learnt yet. Without statistics:
 *   the risk alone, the new lines after the reviews; ties: the most overdue first;
 * - the positions are grouped by repertoire: the repertoire worth the most first, its positions
 *   (most valuable first), then the next repertoire.
 *
 * Stopping before the end leaves what was worth the least.
 */

export interface SessionEntry<T> {
  item: T;
  /** The repertoire (a block of the session). */
  group: string;
  /** What training it is worth now (see above); negative: after everything else (no statistics). */
  value: number;
  /** When it became due (ms), or its rank for a new line: the first among equals. */
  at: number;
}

/** Without statistics: what a review is worth (its risk); a new line comes after every review. */
export const NO_STATS_NEW = -1;

/** The session's order: blocks of repertoires (most valuable first), in each the positions by value. */
export function sessionOrder<T>(entries: SessionEntry<T>[]): T[] {
  const blocks = new Map<string, { weight: number; first: number; entries: SessionEntry<T>[] }>();
  for (const e of entries) {
    let b = blocks.get(e.group);
    if (!b) blocks.set(e.group, (b = { weight: 0, first: blocks.size, entries: [] }));
    b.weight += Math.max(0, e.value);
    b.entries.push(e);
  }
  // Blocks with something worth it first (by what they are worth), then those with new lines only (no statistics).
  const ordered = [...blocks.values()].sort((a, b) => b.weight - a.weight || a.first - b.first);
  return ordered.flatMap((b) => b.entries.sort((x, y) => y.value - x.value || x.at - y.at).map((e) => e.item));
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
