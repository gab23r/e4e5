/**
 * The order of a review session (Réviser), by repertoire blocks:
 *
 * - each position due is worth `reach × risk`: how often it comes up in a game at my level (the
 *   Lichess statistics) times the risk of having forgotten it now (1 − FSRS's probability of
 *   recall), roughly the games where I could go wrong there. Without statistics (or for a position
 *   they do not reach), the risk alone; ties: the most overdue first;
 * - the positions are grouped by repertoire: the repertoire whose positions due are worth the most
 *   first, its reviews (most valuable first) then its new lines, then the next repertoire. The
 *   repertoires with new lines only come last, in their order.
 *
 * Stopping before the end leaves what was worth the least.
 */

export interface DueEntry<T> {
  item: T;
  /** The repertoire (a block of the session). */
  group: string;
  /** When it became due (ms): the most overdue first among equals. */
  at: number;
  /** Risk of having forgotten it now (0-1): 1 − the lowest probability of recall of its moves due. */
  risk: number;
  /** Probability of reaching it in a game at my level (undefined: unknown). */
  reach?: number;
}

export interface FreshEntry<T> {
  item: T;
  group: string;
}

/** What a position due is worth: reach × risk, the risk alone without statistics. */
export function priorityOf(e: Pick<DueEntry<unknown>, 'risk' | 'reach'>, withStats: boolean): number {
  return withStats ? (e.reach ?? 0) * e.risk : e.risk;
}

/**
 * The session's order: blocks of repertoires (most valuable first), in each the reviews by value
 * then the new lines (`fresh`, kept in their order). `withStats`: the reach is known (statistics).
 */
export function sessionOrder<T>(due: DueEntry<T>[], fresh: FreshEntry<T>[], withStats: boolean): T[] {
  const blocks = new Map<string, { weight: number; first: number; due: (DueEntry<T> & { p: number })[]; fresh: T[] }>();
  const block = (group: string) => {
    let b = blocks.get(group);
    if (!b) blocks.set(group, (b = { weight: 0, first: blocks.size, due: [], fresh: [] }));
    return b;
  };
  for (const e of due) {
    const p = priorityOf(e, withStats);
    const b = block(e.group);
    b.weight += p;
    b.due.push({ ...e, p });
  }
  for (const e of fresh) block(e.group).fresh.push(e.item);
  const ordered = [...blocks.values()].sort((a, b) => {
    // Blocks with reviews first (by what they are worth), then those with new lines only.
    const ra = a.due.length > 0 ? 1 : 0;
    const rb = b.due.length > 0 ? 1 : 0;
    return rb - ra || b.weight - a.weight || a.first - b.first;
  });
  return ordered.flatMap((b) => [...b.due.sort((x, y) => y.p - x.p || x.at - y.at).map((e) => e.item), ...b.fresh]);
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
 * A line goes on only while it succeeds past the positions to do: a mistake (or the move shown) on
 * a position neither due now or soon nor new ends it, the next line comes. On a position to do,
 * the line goes on whatever the answer.
 */
export function stopsLine(toDo: boolean, outcome: 'correct' | 'alternative' | 'mistake' | 'shown' | 'new'): boolean {
  return !toDo && outcome !== 'correct' && outcome !== 'alternative';
}
