/**
 * Training summary per repertoire: positions due now, new lines available today (one daily limit
 * for all repertoires), lines to go through, totals. Computed in the browser from the repertoires,
 * the move cards and the reach probabilities, so it is right offline and at once after an answer.
 */
import type { Color } from './position.js';
import { trainingRepertoire, type Repertoire, type RepMove } from './repertoire.js';
import { groupLines, keptPositions, LINE_DEPTHS, lineStarts, positionReview, reviewLines, trainingPositions, underShaky, type MoveCardTimes, type TrainingPosition } from './training.js';

export interface SummaryRepertoire {
  id: string;
  color: Color;
  active: boolean;
  moves: Iterable<RepMove>;
}

export interface SummaryOptions {
  /** Start of the user's day (ms), for the daily limit of new lines. */
  dayStart: number;
  /** New lines to learn per day, all repertoires together. */
  newPerDay: number;
  /** Depth of the lines: positions coming up in at least this share of the games (0: whole lines). */
  depth: number;
  now: number;
}

export interface RepertoireSummaryCounts {
  repertoireId: string;
  active: boolean;
  /** Positions trained (at the depth of the lines). */
  total: number;
  /** Every position of mine in the repertoire (whole lines). */
  positions: number;
  /** Positions trained at each depth of the lines (null: no reach probabilities). */
  byDepth: Record<string, number> | null;
  /** Lines of the repertoire: its distinct line ends. */
  totalLines: number;
  due: number;
  /** Lines a review goes through for the due positions (one per path, not per position). */
  dueLines: number;
  learntTodayLines: number;
  /** Whole lines not learnt yet. */
  availableLines: number;
  /**
   * New lines to learn (Réviser › Apprendre): the first position not read of each line, the move
   * of mine before it read (or none). Counted only when `eligible` says what is read.
   */
  learnableLines: number;
  /** Share (0-1) of the positions trained seen at least once: a move of mine there learnt. */
  seen: number;
  /** Lines still to learn today, all repertoires together (same for every item). */
  remainingNewLines: number;
  /** New lines this repertoire can take today. */
  newLines: number;
  /** Lines to go through today in this repertoire: to review + new. */
  lines: number;
}

/**
 * The part of a repertoire's summary that does not depend on the cards (graph, positions trained
 * at the depth of the lines, totals): computed once per repertoire, reused after every answer.
 */
export interface PreparedSummary {
  id: string;
  active: boolean;
  graph: Repertoire;
  /** Positions trained (at the depth of the lines). */
  list: TrainingPosition[];
  positions: number;
  byDepth: Record<string, number> | null;
  totalLines: number;
}

/**
 * `graph` and `all` (its training positions) may be given when already built. `probs`:
 * probability of reaching each position at my level (undefined: whole lines).
 */
export function prepareSummary(
  r: { id: string; active: boolean; graph: Repertoire; all?: TrainingPosition[] },
  probs: Record<string, number> | undefined,
  depth: number,
): PreparedSummary {
  const { graph } = r;
  const all = r.all ?? trainingPositions(graph);
  const reachOf = (f: string) => probs?.[f];
  const kept = probs && depth > 0 ? keptPositions(all, reachOf, depth) : null;
  return {
    id: r.id,
    active: r.active,
    graph,
    list: kept ? all.filter((p) => kept.has(p.fen)) : all,
    positions: all.length,
    byDepth: probs ? Object.fromEntries(LINE_DEPTHS.map((d) => [String(d), keptPositions(all, reachOf, d).size])) : null,
    totalLines: [...graph.reachable()].filter((f) => graph.movesAt(f).length === 0).length,
  };
}

/** The counts of the summary from the prepared repertoires and the move cards (cheap: after every answer). */
export function countSummary(
  prepared: PreparedSummary[],
  cardOf: (fen: string, uci: string) => MoveCardTimes | undefined,
  {
    dayStart,
    newPerDay,
    now,
    eligible,
  }: Omit<SummaryOptions, 'depth'> & {
    /**
     * A position can be trained now (e.g. a move of mine there read first): a new one learnt, a due
     * one reviewed (one marked unread waits until read again); default: all.
     */
    eligible?: (repertoireId: string, fen: string, moves: readonly RepMove[]) => boolean;
  },
): RepertoireSummaryCounts[] {
  // A line learnt today that is in several repertoires (shared moves) counts once, in the first one.
  const countedToday = new Set<string>();
  const rows = prepared.map((r) => {
    const { graph, list } = r;
    const state = new Map(list.map((p) => [p.fen, positionReview(graph.movesAt(p.fen), (uci) => cardOf(p.fen, uci), now)]));
    const fresh = list.filter((p) => state.get(p.fen)!.status === 'new' && (!eligible || eligible(r.id, p.fen, graph.movesAt(p.fen))));
    const today = new Set(list.filter((p) => (state.get(p.fen)!.learntAt ?? 0) >= dayStart).map((p) => p.fen));
    // Under a position last answered wrong on its line: waits for it (not counted).
    const shaky = (fen: string) => graph.movesAt(fen).some((m) => !!cardOf(fen, m.uci)?.relearning);
    const dueSet = new Set(
      list
        .filter((p) => state.get(p.fen)!.status === 'due' && (!eligible || eligible(r.id, p.fen, graph.movesAt(p.fen))) && !underShaky(p.path, shaky))
        .map((p) => p.fen),
    );
    return {
      r,
      total: list.length,
      seen: list.length ? list.filter((p) => state.get(p.fen)!.learntAt !== null).length / list.length : 0,
      positions: r.positions,
      byDepth: r.byDepth,
      totalLines: r.totalLines,
      due: dueSet.size,
      // The lines a review goes through (two positions to review on one path: one line).
      dueLines: reviewLines(list.filter((p) => dueSet.has(p.fen)), (f) => dueSet.has(f)).length,
      learntTodayLines: lineStarts(list.filter((p) => today.has(p.fen)), (f) => today.has(f)).filter((p) => {
        if (countedToday.has(p.fen)) return false;
        countedToday.add(p.fen);
        return true;
      }).length,
      availableLines: groupLines(fresh).length,
      learnableLines: eligible
        ? list.filter((p) => {
            if (eligible(r.id, p.fen, graph.movesAt(p.fen))) return false;
            const prev = p.path.length >= 2 ? p.path[p.path.length - 2]!.fromFen : null;
            return prev === null || eligible(r.id, prev, graph.movesAt(prev));
          }).length
        : 0,
    };
  });
  const remaining = Math.max(0, newPerDay - rows.reduce((n, x) => n + x.learntTodayLines, 0));
  return rows.map(({ r, ...x }) => {
    const newLines = r.active ? Math.min(remaining, x.availableLines) : 0;
    return { repertoireId: r.id, active: r.active, ...x, remainingNewLines: remaining, newLines, lines: x.dueLines + newLines };
  });
}

/**
 * `cardOf`: times of my card for a move (shared by every repertoire). `reach`: probability of
 * reaching each position at my level, per colour (null or missing colour: whole lines).
 */
export function trainingSummary(
  reps: SummaryRepertoire[],
  cardOf: (fen: string, uci: string) => MoveCardTimes | undefined,
  reach: ((color: Color) => Record<string, number> | undefined) | null,
  { dayStart, newPerDay, depth, now }: SummaryOptions,
): RepertoireSummaryCounts[] {
  const prepared = reps.map((r) => prepareSummary({ id: r.id, active: r.active, graph: trainingRepertoire(r.color, r.moves) }, reach?.(r.color), depth));
  return countSummary(prepared, cardOf, { dayStart, newPerDay, now });
}
