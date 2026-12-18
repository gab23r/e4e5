/**
 * Training summary per repertoire: positions due now, new moves of the learning goal to learn
 * (no daily limit: a new move is trained like a review sure to fail, by what it is worth), totals. Computed in the browser from the repertoires,
 * the move cards and the reach probabilities, so it is right offline and at once after an answer.
 */
import type { Color } from './position.js';
import { trainingRepertoire, type Repertoire, type RepMove } from './repertoire.js';
import { GOALS, keptPositions, positionReview, reviewLines, trainingPositions, underShaky, type MoveCardTimes, type TrainingPosition } from './training.js';

export interface SummaryRepertoire {
  id: string;
  color: Color;
  active: boolean;
  moves: Iterable<RepMove>;
}

export interface SummaryOptions {
  /** Start of the user's day (ms), for the moves first learnt today. */
  dayStart: number;
  /**
   * The learning goal (core GOALS): new moves are learnt only in the positions coming up in at
   * least this share of the games (0: whole lines), and reviewed there only (the moves learnt
   * deeper wait until a deeper goal is chosen).
   */
  depth: number;
  now: number;
}

export interface RepertoireSummaryCounts {
  repertoireId: string;
  active: boolean;
  /** Positions trained (every position of mine: the moves learnt are reviewed wherever they are). */
  total: number;
  /** Every position of mine in the repertoire (whole lines). */
  positions: number;
  /** Positions of the goal (the new moves are learnt there only). */
  goalTotal: number;
  /** Those learnt (a move of mine there learnt). */
  goalLearnt: number;
  /** Positions of the goal for each goal (core GOALS; null: no reach probabilities). */
  byGoal: Record<string, number> | null;
  /** Lines of the repertoire: its distinct line ends. */
  totalLines: number;
  /** Positions of the goal to review now. */
  due: number;
  /** Lines a review goes through for the due positions (one per path, not per position). */
  dueLines: number;
  /** Positions first learnt today (a new move each). */
  learntToday: number;
  /** Positions of the goal not learnt yet (the new moves to learn). */
  unlearnt: number;
  /** Share (0-1) of the positions trained seen at least once: a move of mine there learnt. */
  seen: number;
  /** New moves this repertoire can take (those of the goal; none when it is not active). */
  newMoves: number;
  /** What there is to do today in this repertoire: positions to review + new moves. */
  toDo: number;
}

/**
 * The part of a repertoire's summary that does not depend on the cards (graph, positions trained
 * at the depth of the lines, totals): computed once per repertoire, reused after every answer.
 */
export interface PreparedSummary {
  id: string;
  active: boolean;
  graph: Repertoire;
  /** Positions trained (every position of mine). */
  list: TrainingPosition[];
  /** Positions of the goal (null: whole lines, or no probabilities to measure it). */
  goal: Set<string> | null;
  positions: number;
  byGoal: Record<string, number> | null;
  totalLines: number;
}

/**
 * `graph` and `all` (its training positions) may be given when already built. `probs`:
 * probability of reaching each position at my level (undefined: no goal can be measured, whole
 * lines). `depth`: the learning goal (core GOALS).
 */
export function prepareSummary(
  r: { id: string; active: boolean; graph: Repertoire; all?: TrainingPosition[] },
  probs: Record<string, number> | undefined,
  depth: number,
): PreparedSummary {
  const { graph } = r;
  const all = r.all ?? trainingPositions(graph);
  const reachOf = (f: string) => probs?.[f];
  return {
    id: r.id,
    active: r.active,
    graph,
    list: all,
    goal: probs && depth > 0 ? keptPositions(all, reachOf, depth) : null,
    positions: all.length,
    byGoal: probs ? Object.fromEntries(GOALS.map((d) => [String(d), keptPositions(all, reachOf, d).size])) : null,
    totalLines: [...graph.reachable()].filter((f) => graph.movesAt(f).length === 0).length,
  };
}

/** The counts of the summary from the prepared repertoires and the move cards (cheap: after every answer). */
export function countSummary(
  prepared: PreparedSummary[],
  cardOf: (fen: string, uci: string) => MoveCardTimes | undefined,
  { dayStart, now }: Omit<SummaryOptions, 'depth'>,
): RepertoireSummaryCounts[] {
  // A position learnt today that is in several repertoires (shared moves) counts once, in the first one.
  const countedToday = new Set<string>();
  const rows = prepared.map((r) => {
    const { graph, list, goal } = r;
    const inGoal = (fen: string) => !goal || goal.has(fen);
    const state = new Map(list.map((p) => [p.fen, positionReview(graph.movesAt(p.fen), (uci) => cardOf(p.fen, uci), now)]));
    // First learnt today: every card of the position made today.
    const firstToday = (fen: string) => {
      const cards = graph.movesAt(fen).map((m) => cardOf(fen, m.uci)).filter((c) => !!c);
      return cards.length > 0 && cards.every((c) => c.createdAt >= dayStart);
    };
    // Under a position last answered wrong on its line: waits for it (not counted).
    const shaky = (fen: string) => graph.movesAt(fen).some((m) => !!cardOf(fen, m.uci)?.relearning);
    // Reviewed within the goal only: the moves learnt deeper wait for a deeper goal.
    const dueSet = new Set(list.filter((p) => inGoal(p.fen) && state.get(p.fen)!.status === 'due' && !underShaky(p.path, shaky)).map((p) => p.fen));
    return {
      r,
      total: list.length,
      seen: list.length ? list.filter((p) => state.get(p.fen)!.learntAt !== null).length / list.length : 0,
      positions: r.positions,
      goalTotal: goal ? goal.size : list.length,
      goalLearnt: list.filter((p) => inGoal(p.fen) && state.get(p.fen)!.learntAt !== null).length,
      byGoal: r.byGoal,
      totalLines: r.totalLines,
      due: dueSet.size,
      // The lines a review goes through (two positions to review on one path: one line).
      dueLines: reviewLines(list.filter((p) => dueSet.has(p.fen)), (f) => dueSet.has(f)).length,
      learntToday: list.filter((p) => {
        if (countedToday.has(p.fen) || !firstToday(p.fen)) return false;
        countedToday.add(p.fen);
        return true;
      }).length,
      unlearnt: list.filter((p) => inGoal(p.fen) && state.get(p.fen)!.learntAt === null).length,
    };
  });
  return rows.map(({ r, ...x }) => {
    const newMoves = r.active ? x.unlearnt : 0;
    return { repertoireId: r.id, active: r.active, ...x, newMoves, toDo: x.due + newMoves };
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
  { dayStart, depth, now }: SummaryOptions,
): RepertoireSummaryCounts[] {
  const prepared = reps.map((r) => prepareSummary({ id: r.id, active: r.active, graph: trainingRepertoire(r.color, r.moves) }, reach?.(r.color), depth));
  return countSummary(prepared, cardOf, { dayStart, now });
}
