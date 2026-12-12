import { groupLines, isRelearning, moveBetween, totalGames, recallOf, reviewLines, underShaky, type Repertoire, type RepMove, type TrainingPosition } from '@mansuba/core';
import type { Key } from 'chessground/types';
import type { DrawShape } from 'chessground/draw';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api, type Grade } from '../api';
import { useQuery } from '@tanstack/react-query';
import { Board } from '../components/Board';
import { San } from '../components/Nag';
import { OpeningName } from '../components/OpeningName';
import { answerArrows, inTime, JUMP_MS, REPLAY_MS, REPLAYED_PLIES, REPLY_MS, savedSession, saveSession } from './common';
import { DrillActions, QuizLine, useMyMovesHere, type TrailDot, type TrailResult } from './DrillParts';
import { outcomeOf, type Outcome } from './Feedback';
import { sessionOrder, stopsLine, type DueEntry } from './reviewOrder';
import { Progress, type ProgressRow } from './Progress';
import type { Source } from './useTrainingSources';
import { fmt, plural, t } from '../i18n';
import { Icon } from '../ui';
import { useSettings } from '../settings';
import { countLearntToday, learntTodayCount, useLearntToday } from './learntToday';

/**
 * The new lines to learn in a source (Apprendre): the first position not read of each line, the
 * move of mine before it read (or none).
 */
function learnable<T extends { positions: TrainingPosition[]; rep: Repertoire; isRead: (fen: string, uci: string) => boolean }>(source: T): { source: T; target: TrainingPosition }[] {
  const readAt = (fen: string) => source.rep.movesAt(fen).some((m) => source.isRead(fen, m.uci));
  const out: { source: T; target: TrainingPosition }[] = [];
  for (const target of source.positions) {
    if (readAt(target.fen)) continue;
    const prev = target.path.length >= 2 ? target.path[target.path.length - 2]!.fromFen : null;
    if (prev === null || readAt(prev)) out.push({ source, target });
  }
  return out;
}
/** A line reviewed without a mistake goes on past the moves read for this many moves of mine. */
const LEARN_MORE = 3;
/** ↺ (left of the quiz's line): each move of the line replayed this fast. */
const REWIND_MS = 220;

interface Item {
  source: Source;
  target: TrainingPosition;
}

interface Question extends Item {
  /** The move asked: one of my moves to review (or to learn), at random when several are. */
  expected: RepMove;
  /** The expected move is not learnt yet: it is shown. */
  isNew: boolean;
  /** When the line continues: my last move, then the opponent's reply leading to `target`. */
  lead?: { mine: RepMove; reply: RepMove };
  /** Replayed from the trail (id of the line's dot): nothing is recorded. */
  replay?: number;
  /**
   * The line going on past the moves read (asked at its end: "Continuer la ligne"): shown with its
   * arrows, its moves marked as read in Apprendre.
   */
  discover?: boolean;
  /** The line came here from another repertoire (or chapter) by a transposition, and goes on in this one. */
  transposed?: boolean;
}

/** A line of this session, replayed with ‹ (bottom bar). */
interface TrailEntry extends TrailDot {
  /** Its questions answered, in order (each with the lead that led to it, to replay it as played). */
  questions: Question[];
  /** How each one was answered. */
  results: TrailResult[];
  /** Passed: the question it was passed at (asked for real when coming back to the line). */
  skippedAt?: Question;
}

const trailResult = (outcome: Outcome): TrailResult =>
  outcome === 'correct' || outcome === 'alternative' ? 'right' : outcome === 'new' ? 'new' : 'wrong';
/** A line is wrong as soon as one move was missed (even found afterwards), learnt when only new or right ones. */
const lineResult = (results: TrailResult[]): TrailResult =>
  results.includes('wrong') ? 'wrong' : results.every((r) => r === 'new') ? 'new' : 'right';

/** The training left while browsing the trail: its question, or what was to come after a pause. */
type Live = { question: Question | null } | { next: () => Question | null } | null;
/** The line being answered (`id`: a passed line taken up again, its dot replaced at the end). */
interface LineRef {
  id?: number;
  questions: Question[];
  results: TrailResult[];
}
/** reviewed: all answers; asked: positions already learnt; firstTry: asked and right first time. */
interface Stats {
  reviewed: number;
  asked: number;
  firstTry: number;
}

/** The session put aside when the page is left (explorer, other mode), to take it up again on return. */
interface SavedReview {
  trail: TrailEntry[];
  trailIds: number;
  cursor: number | null;
  current: Question | null;
  live: Live;
  line: LineRef;
  replay: { id: number; rest: Question[] } | null;
  answered: Map<string, number>;
  skipped: Set<string>;
  stats: Stats;
  ahead: boolean;
}
/** Lines of the trail kept when the page is left (the one being replayed is always kept). */
const KEPT_LINES = 5;

/**
 * A saved session with the current versions of its repertoires (reloaded on return: cards and
 * moves may have changed). The question on the board is dropped when its position is no longer trained.
 */
function restore(s: SavedReview | undefined, sources: Source[]): SavedReview | undefined {
  if (!s) return undefined;
  const fix = (q: Question): Question => ({ ...q, source: sources.find((x) => x.id === q.source.id && x.chapterId === q.source.chapterId) ?? q.source });
  const fixAll = (qs: Question[]) => qs.map(fix);
  const trained = (q: Question) => q.replay !== undefined || q.source.positions.some((p) => p.fen === q.target.fen);
  const current = s.current && fix(s.current);
  const live = s.live;
  return {
    ...s,
    trail: s.trail.map((e) => ({ ...e, questions: fixAll(e.questions), skippedAt: e.skippedAt && fix(e.skippedAt) })),
    current: current && trained(current) ? current : null,
    live:
      live &&
      ('question' in live
        ? { question: live.question && fix(live.question) }
        : {
            next: () => {
              const q = live.next();
              return q && fix(q);
            },
          }),
    line: { ...s.line, questions: fixAll(s.line.questions) },
    replay: s.replay && { ...s.replay, rest: fixAll(s.replay.rest) },
  };
}

/** Why a line stops after my move: its end, the shortened lines, or a sequel already reviewed. */
/** `unread`: the moves after it are not read yet in Apprendre (the line can go on, on demand). */
type LineEnd = 'end' | 'cut' | 'done' | 'unread';
/** Pause on the end of a line before the next one. */
const LINE_END_MS = 1100;

/** Same position (cards belong to the user: the same position in two repertoires is one question). */
const same = (a: Item, b: Item) => a.target.fen === b.target.fen;
/**
 * A position answered less than this ago waits behind the others (FSRS learning steps make it due
 * again after a minute): it is not asked twice in a row while something else is to do.
 */
const RECENT_MS = 5 * 60_000;
/**
 * A position due within this delay is reviewed with the line it continues (and the answer
 * recorded): positions answered one after the other become due again seconds apart (learning
 * steps of 1 and 10 min), and the line would otherwise stop just before the next one.
 */
const SOON_MS = 10 * 60_000;

/** Plies from `from` to the nearest position of `targets` in the repertoire (Infinity: none). */
function distanceTo(rep: Repertoire, from: string, targets: Set<string>): number {
  const seen = new Set([from]);
  let frontier = [from];
  for (let d = 0; frontier.length; d++) {
    if (frontier.some((f) => targets.has(f))) return d;
    const next: string[] = [];
    for (const f of frontier) {
      for (const m of rep.movesAt(f)) {
        if (seen.has(m.toFen)) continue;
        seen.add(m.toFen);
        next.push(m.toFen);
      }
    }
    frontier = next;
  }
  return Infinity;
}

/**
 * One of `items` at random, weighted by `chance`. Unknown chances get a small weight (2% of the
 * known total); with none known: main line 2, others 1.
 */
function weightedPick<T>(items: T[], chance: (t: T) => number | undefined, isMain: (t: T) => boolean): T {
  const known = items.map((t) => chance(t) ?? 0);
  const sum = known.reduce((a, b) => a + b, 0);
  const weights = sum > 0 ? known.map((k) => (k > 0 ? k : 0.02 * sum)) : items.map((t) => (isMain(t) ? 2 : 1));
  let r = Math.random() * weights.reduce((a, b) => a + b, 0);
  for (let i = 0; i < items.length; i++) {
    r -= weights[i]!;
    if (r < 0) return items[i]!;
  }
  return items.at(-1)!;
}

/**
 * Spaced-repetition review: the new lines of the day first, then the positions due (oldest first), following the
 * line when the opponent's reply leads to another position waiting to be asked. On demand,
 * "review ahead" continues with learnt positions that are not due yet (soonest first).
 */
export function ReviewMode({
  sources,
  elsewhere = [],
  onReview,
  onCounts,
  onTest,
  reachOf,
  chanceOf,
  sessionKey,
  planSources,
  ex,
  extras,
}: {
  sources: Source[];
  /**
   * Repertoires not trained here where a line can go on: one ending in a position another
   * repertoire goes on from (a transposition) is followed there (nothing of theirs queued).
   */
  elsewhere?: Source[];
  /** `played`: the wrong moves played before (UCI, in order). */
  onReview: (source: Source, fen: string, uci: string, grade: Grade, played?: string[]) => void;
  onCounts: (c: { dueLines: number; freshLines: number; reviewed: number; asked: number; firstTry: number }) => void;
  /** Shown when nothing is left to review. */
  /** Switch to "Se tester" (offered when the review is done). */
  onTest?: () => void;
  /**
   * Probability of reaching a position at the user's level: when given, new positions are
   * learnt most likely first (a position always comes after the one leading to it, since the
   * probability decreases along a line); unknown ones come last, in the repertoire's order.
   */
  reachOf?: (source: Source, fen: string) => number | undefined;
  /**
   * Probability of reaching a position at the user's level (whatever the learning order): picks
   * the branch followed when several continue a line equally well.
   */
  chanceOf?: (source: Source, fen: string) => number | undefined;
  /** The scope of the session: put aside under this key when the page is left, taken up on return. */
  sessionKey?: string;
  /** All the active repertoires (the day's plan of new lines is shared among them); default: `sources`. */
  planSources?: Source[];
  /** The statistics of my level (speeds, rating ranges). */
  ex?: { speeds: string[]; ratings: number[] };
  /**
   * The training's screen, all repertoires: the mistakes to work on again (under the title), the
   * game against the bot (above Apprendre / Réviser).
   */
  extras?: { work?: React.ReactNode; play?: React.ReactNode };
}) {
  /** The session put aside when the page was left (e.g. for the explorer): back where it was. */
  const [saved] = useState(() => (sessionKey ? restore(savedSession<SavedReview>(sessionKey), [...sources, ...elsewhere]) : undefined));
  const [ahead, setAhead] = useState(saved?.ahead ?? false);
  /** Positions (fen) answered in this session, and when last (not asked again when reviewing ahead). */
  const answered = useRef(saved?.answered ?? new Map<string, number>());
  /** Positions (fen) put aside with › Passer, whatever the repertoire (the cards are the user's). */
  const skipped = useRef(saved?.skipped ?? new Set<string>());
  /**
   * The lines of the session in order, finished or passed: a history
   * browsed like back / forward (‹: the line before; ›: the next one,
   * then the training where it was).
   */
  const [trail, setTrail] = useState<TrailEntry[]>(saved?.trail ?? []);
  const trailIds = useRef(saved?.trailIds ?? 0);
  /** The line of the trail on the board (replayed, nothing recorded); null: the training itself. */
  const [cursor, setCursor] = useState<number | null>(saved?.cursor ?? null);
  /** The training left while browsing the trail. */
  const live = useRef<Live>(saved?.live ?? null);
  /** The line being answered. */
  const line = useRef<LineRef>(saved?.line ?? { questions: [], results: [] });
  /** The line of the trail being replayed: its questions left. */
  const replay = useRef<{ id: number; rest: Question[] } | null>(saved?.replay ?? null);
  /** Ends the line being answered: its dot (grey when passed at `skippedAt`). */
  const closeLine = (skippedAt?: Question) => {
    const l = line.current;
    line.current = { questions: [], results: [] };
    if (!l.questions.length && !skippedAt) return;
    const entry = { questions: l.questions, results: l.results, skippedAt, result: skippedAt ? ('passed' as const) : lineResult(l.results) };
    // A passed line answered after all (come back in the queue): its grey dot goes.
    const answeredHere = (e: TrailEntry) => e.result === 'passed' && !!e.skippedAt && l.questions.some((q) => same(q, e.skippedAt!));
    setTrail((t) => [...t.filter((e) => e.id !== l.id && !answeredHere(e)), { ...entry, id: ++trailIds.current }]);
  };
  /**
   * The repertoire of the session's current block: the next question stays in it while it has
   * some left (the order may change after each answer, the block is not left for that).
   */
  const block = useRef<string | null>(null);
  const firstOf = (items: Item[]) => {
    // (Not one under a position missed a moment ago: the queue is only built again after the answer is saved.)
    const open = items.filter((p) => !skipped.current.has(p.target.fen) && !waiting(p.source, p.target));
    // (Not one answered a moment ago: those wait at the end of the queue, the block too.)
    const sameBlock = open.find((p) => p.source.id === block.current && Date.now() - (answered.current.get(p.target.fen) ?? -Infinity) >= RECENT_MS);
    return sameBlock ?? open[0] ?? items.find((p) => !waiting(p.source, p.target));
  };
  const [stats, setStats] = useState<Stats>(saved?.stats ?? { reviewed: 0, asked: 0, firstTry: 0 });
  const [now, setNow] = useState(() => Date.now());
  const [current, setCurrent] = useState<Question | null>(saved?.current ?? null);
  /**
   * A session going on: started from the training's screen (Réviser, Apprendre), it goes on until
   * nothing is left, then the screen again; positions becoming due meanwhile do not start one by
   * themselves (the screen says how many, its button starts them). A session left mid-question:
   * taken up again.
   */
  const [started, setStarted] = useState(() => !!saved?.current);
  /**
   * The session is a step of the history (?session=1, added when it starts): going back (the
   * header's arrow, the phone's gesture) leaves it, back to the training's screen; ended by itself,
   * its step goes too.
   */
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const inSession = params.get('session') === '1';
  const pushedStep = useRef(false);
  const withSession = (on: boolean) => (p: URLSearchParams) => {
    const next = new URLSearchParams(p);
    if (on) next.set('session', '1');
    else next.delete('session');
    return next;
  };
  const beginSession = () => {
    setStarted(true);
    if (!inSession) {
      pushedStep.current = true;
      setParams(withSession(true));
    }
  };
  const [round, setRound] = useState(0);
  const jumpTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  /** The line just ended with the last answer (a badge until the next one). */
  const [lineDone, setLineDone] = useState(false);
  /** The line stopped at its last moves read (more after them): where it can go on. */
  /**
   * A line reviewed without a mistake, more moves after the ones read: it goes on by itself past
   * them (shown with their arrows), for LEARN_MORE moves of mine at most; their number left.
   */
  const [learnLeft, setLearnLeft] = useState<number | null>(null);
  /**
   * "Apprendre 10 nouvelles lignes" (everything done): the lines left to learn, each shown with its
   * arrows to its end; `k` of `n` for the status row.
   */
  const newLines = useRef<Item[]>([]);
  /** The lines started this session (not offered again), and which one this is (k-th). */
  const learntNow = useRef(new Set<string>());
  /** New lines started today (kept on this device): the blue badge counts down from newPerDay. */
  const { newPerDay } = useSettings();
  const learntToday = useLearntToday();
  const [newLine, setNewLine] = useState<{ k: number } | null>(null);
  /** Apprendre started under the day's number (Paramètres): that number, for one pause when it is reached; else null (learning ahead, by choice). */
  const goalAt = useRef<number | null>(null);
  /** The day's number of new lines just reached: the session waits (Terminer, or one more line). */
  const [goalPause, setGoalPause] = useState(false);
  /** The line stopped by a mistake on a position not due: said so in the status row. */
  const [lineStopped, setLineStopped] = useState(false);
  const learnLeftRef = useRef<number | null>(null);
  const setLearning = (n: number | null) => {
    learnLeftRef.current = n;
    setLearnLeft(n);
  };

  useEffect(() => {
    // Back to the app (timers sleep in the background): what became due meanwhile.
    const onVisible = () => document.visibilityState === 'visible' && setNow(Date.now());
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      clearTimeout(jumpTimer.current);
    };
  }, []);

  /**
   * The positions missed in this session (and not found since), and those found since: what is
   * under a missed one on its line waits for it (underShaky), and goes on at once once it is found
   * (before the card answered is saved: its FSRS state lags).
   */
  const missedNow = useRef(new Set<string>());
  const foundNow = useRef(new Set<string>());
  const shakyKey = (source: Source, fen: string) => `${source.id} ${fen}`;
  const shaky = (source: Source, fen: string) => {
    const k = shakyKey(source, fen);
    if (missedNow.current.has(k)) return true;
    if (foundNow.current.has(k)) return false;
    return source.rep.movesAt(fen).some((m) => {
      const c = source.cardOf(fen, m.uci);
      return !!c?.fsrs && isRelearning(c.fsrs);
    });
  };
  /** Under a position last missed on its line: not asked until that one is found. */
  const waiting = (source: Source, target: TrainingPosition) => underShaky(target.path, (f) => shaky(source, f));
  const queue = useMemo(() => {
    const due: (Item & { at: number; risk: number })[] = [];
    const upcoming: (Item & { at: number })[] = [];
    const reach = (item: Item) => reachOf?.(item.source, item.target.fen) ?? -1;
    // Everything in lines (a review always goes through a whole line). New lines: the ones read
    // in Apprendre (a position with a move of mine read), without a daily quota; the others are
    // studied there first (Accueil › Lignes à étudier).
    const linesBySource: Item[][][] = [];
    let unread = 0;
    const toLearn: Item[] = [];
    for (const source of sources) {
      const state = new Map(source.positions.map((p) => [p.fen, source.stateOf(p.fen, now)]));
      const unseenHere: Item[] = [];
      for (const target of source.positions) {
        const { status, at } = state.get(target.fen)!;
        // A position is trained once a move of mine there is read in Apprendre: marked unread
        // ("Tout marquer comme non lu"), it leaves the reviews until read (or learnt again past
        // the moves read, at the end of a line without a mistake).
        const readHere = source.rep.movesAt(target.fen).some((m) => source.isRead(target.fen, m.uci));
        if (!readHere) {
          unread++;
          // The first position not read of its line (the move of mine before it read, or none):
          // where a new line is learnt ("Apprendre 10 nouvelles lignes").
          const prev = target.path.length >= 2 ? target.path[target.path.length - 2]!.fromFen : null;
          if (prev === null || source.rep.movesAt(prev).some((m) => source.isRead(prev, m.uci))) toLearn.push({ source, target });
          continue;
        }
        if (status === 'new') {
          if (!waiting(source, target)) unseenHere.push({ source, target });
        }
        else if (status === 'due') {
          if (waiting(source, target)) continue;
          // Risk of having forgotten it: from the move due the least likely to be found now.
          const { pending } = state.get(target.fen)!;
          let recall = 1;
          for (const m of pending) {
            const c = source.cardOf(target.fen, m.uci);
            if (c) recall = Math.min(recall, recallOf(c.fsrs, c.reps, new Date(now)));
          }
          due.push({ source, target, at, risk: 1 - recall });
        }
        else upcoming.push({ source, target, at });
      }
      // Most likely first (stable sort: the repertoire's order for equal or unknown ones).
      if (reachOf) unseenHere.sort((a, b) => reach(b) - reach(a));
      const lines = groupLines(unseenHere.map((i) => ({ ...i, fen: i.target.fen, path: i.target.path })));
      linesBySource.push(lines.map((line) => line.map(({ source, target }) => ({ source, target }))));
    }
    const remaining = Infinity;
    let chosen: Item[][];
    if (reachOf) {
      // By frequency: the most likely lines first, all repertoires together.
      chosen = linesBySource.flat().sort((a, b) => reach(b[0]!) - reach(a[0]!)).slice(0, remaining);
    } else {
      // Repertoire order: one line of each repertoire in turn, so that none is left behind.
      chosen = [];
      for (let k = 0; chosen.length < remaining && linesBySource.some((l) => l.length > k); k++) {
        for (const lines of linesBySource) if (lines[k] && chosen.length < remaining) chosen.push(lines[k]!);
      }
    }
    const fresh: Item[] = chosen.flat();
    const freshLines = chosen.length;
    if (reachOf) fresh.sort((a, b) => reach(b) - reach(a));
    due.sort((a, b) => a.at - b.at);
    upcoming.sort((a, b) => a.at - b.at);
    const nextDue = upcoming[0] ? new Date(upcoming[0].at) : undefined;
    const early = upcoming.filter((p) => !answered.current.has(p.target.fen));
    // By repertoire blocks (the most valuable first), in each the reviews by value (frequency at my
    // level × risk of having forgotten), then its new lines (see reviewOrder).
    const dueEntries: DueEntry<Item>[] = due.map((d) => ({
      item: { source: d.source, target: d.target },
      group: d.source.id,
      at: d.at,
      risk: d.risk,
      reach: reachOf?.(d.source, d.target.fen),
    }));
    const ordered = sessionOrder(dueEntries, fresh.map((item) => ({ item, group: item.source.id })), !!reachOf);
    const all: Item[] = [...ordered, ...(ahead ? early : [])];
    // Answered a moment ago: after the others (still asked when nothing else is left).
    const recent = (p: Item) => now - (answered.current.get(p.target.fen) ?? -Infinity) < RECENT_MS;
    const items = [...all.filter((p) => !recent(p)), ...all.filter(recent)];
    // To review: the lines formed by the due positions (per repertoire). New: the lines picked.
    // Per repertoire (the rows of the training's screen): lines to review now (due, one per path,
    // and new ones read), new lines to learn.
    const perSource = new Map<Source, { review: number; learn: number }>();
    sources.forEach((source, i) => {
      const set = new Set(due.filter((d) => d.source === source).map((d) => d.target.fen));
      const review = reviewLines(source.positions.filter((p) => set.has(p.fen)), (f) => set.has(f)).length;
      perSource.set(source, { review: review + (linesBySource[i]?.length ?? 0), learn: toLearn.filter((x) => x.source === source).length });
    });
    const dueLines = [...perSource.values()].reduce((n, x) => n + x.review, 0) - freshLines;
    // New lines to learn: the most likely at my level first.
    if (reachOf) toLearn.sort((a, b) => reach(b) - reach(a));
    return { due, fresh, items, unread, nextDue, early: early.length, dueLines, freshLines, toLearn, perSource };
  }, [sources, now, ahead, reachOf]);
  /** The queue as last built (read from timers: learning without end takes the next line from it). */
  const queueRef = useRef(queue);
  queueRef.current = queue;
  /** The new lines of all the active repertoires (planSources), in Apprendre's order: the day's plan. */
  const planOrder = useMemo(() => {
    const all = (planSources ?? sources).flatMap((x) => learnable(x));
    if (reachOf) all.sort((a, b) => (reachOf(b.source, b.target.fen) ?? -1) - (reachOf(a.source, a.target.fen) ?? -1));
    return all;
    // (Read moves change in place: again after each line learnt, and as time goes.)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [planSources, sources, reachOf, learntToday, now]);

  // Re-check what is due when the next position becomes due (learning steps are minutes long),
  // not on a fixed tick: rebuilding the queue costs a frame or more on a phone.
  const nextDueAt = queue.nextDue?.getTime();
  useEffect(() => {
    if (nextDueAt === undefined || !Number.isFinite(nextDueAt)) return;
    const t = setTimeout(() => setNow(Date.now()), Math.min(Math.max(nextDueAt - Date.now(), 1000), 3_600_000));
    return () => clearTimeout(t);
  }, [nextDueAt]);

  useEffect(() => {
    onCounts({ dueLines: queue.dueLines, freshLines: queue.freshLines, ...stats });
  }, [queue.dueLines, queue.freshLines, stats, onCounts]);

  const ask = (q: Question | null) => {
    if (q && q.replay === undefined) block.current = q.source.id;
    // Nothing left: back to the training's screen (what becomes due waits for its button).
    if (!q) setStarted(false);
    setLineDone(false);
    if (!q?.discover) setLearning(null);
    setLineStopped(false);
    setGoalPause(false);
    setCurrent(q);
    setRound((r) => r + 1);
  };
  /** The latest version of a source (its cards change with each answer). */
  const latest = (source: Source) =>
    [...sources, ...elsewhere].find((s) => s.id === source.id && s.chapterId === source.chapterId) ?? source;
  /**
   * Where to start the line of `item`: the highest position of the path leading to it that is to
   * review too (due now or within SOON_MS), so that both are reviewed in one go, the moves between
   * them asked on the way (nextAfter steers the line to `item`). Not a position put aside (Passer)
   * nor one answered a moment ago.
   */
  const lineStart = (item: Item): Item => {
    const source = latest(item.source);
    const horizon = Date.now() + SOON_MS;
    const now = Date.now();
    const byFen = new Map(source.positions.map((t) => [t.fen, t]));
    for (const m of item.target.path) {
      const t = byFen.get(m.fromFen);
      if (!t || t.fen === item.target.fen || skipped.current.has(t.fen)) continue;
      if (now - (answered.current.get(t.fen) ?? -Infinity) < RECENT_MS) continue;
      if (!source.rep.movesAt(t.fen).some((m) => source.isRead(t.fen, m.uci))) continue;
      if (source.stateOf(t.fen, horizon).status === 'due') return { source, target: t };
    }
    return item;
  };
  const question = (item: Item, lead?: Question['lead'], discover = false): Question => {
    const source = latest(item.source);
    const { fen } = item.target;
    // The moves to review (or to learn), else those due soon; none when finishing a line: any of them.
    const now = Date.now();
    const pending = source.stateOf(fen, now).pending;
    const soon = pending.length ? pending : source.stateOf(fen, now + SOON_MS).pending;
    const all = soon.length ? soon : source.rep.movesAt(fen);
    // A move never learnt is asked only once read in Apprendre (the line going on past them: any).
    // (Only my moves read: one marked unread is learnt again past the moves read, not asked.)
    const read = (moves: readonly RepMove[]) => moves.filter((m) => source.isRead(fen, m.uci));
    const known = discover ? [] : read(all).length ? read(all) : read(source.rep.movesAt(fen));
    const pool = known.length ? known : all;
    const expected = pool[Math.floor(Math.random() * pool.length)]!;
    // Never "new" (shown with its arrows): a move comes in the review only once read in Apprendre,
    // so even its first time it is to find, as any review; past the moves read (`discover`): shown.
    return { source, target: item.target, expected, isNew: discover, lead, ...(discover ? { discover } : {}) };
  };

  // A session taken up again: its question is dropped if its move was marked unread meanwhile.
  useEffect(() => {
    if (!current || current.discover || current.replay !== undefined) return;
    const source = latest(current.source);
    if (!source.isRead(current.target.fen, current.expected.uci)) ask(null);
  }, [sources]);
  // Back out of the session (its step left): the training's screen, the session put aside.
  const wasInSession = useRef(inSession);
  useEffect(() => {
    if (wasInSession.current && !inSession && (started || current)) {
      pushedStep.current = false;
      stopPending();
      newLines.current = [];
      setNewLine(null);
      ask(null);
    }
    wasInSession.current = inSession;
  }, [inSession]);
  // Ended by itself (nothing left): its step goes (back over it when it was added here).
  useEffect(() => {
    if (started || !inSession) return;
    if (pushedStep.current) {
      pushedStep.current = false;
      navigate(-1);
    } else setParams(withSession(false), { replace: true });
  }, [started]);
  // A session taken up again (left mid-question): its step, so that back leaves it.
  useEffect(() => {
    if (!started || inSession) return;
    pushedStep.current = true;
    setParams(withSession(true));
  }, []);
  // The first question of a session started (Réviser), and the next one when a line ends with
  // nothing left right then but more coming due during the session.
  useEffect(() => {
    if (!started) return;
    const first = firstOf(queue.items);
    if (!current && first && !jumpTimer.current) ask(question(lineStart(first)));
  }, [current, queue.items, started]);

  /**
   * Next question after answering: a started line is always followed to its end, even when
   * its next positions are not due (nor new ones read in Apprendre). When the
   * opponent has several replies, the branch reaching a position to review soonest.
   */
  const nextAfter = (done: Item & { discover?: boolean; transposed?: boolean }, played: RepMove, handover = true): { next: Question | null; end?: LineEnd } => {
    const discover = !!done.discover;
    const items = queue.items.filter((p) => !same(p, done));
    const source = latest(done.source);
    const pending = new Set(items.filter((p) => p.source.id === source.id).map((p) => p.target.fen));
    // Due soon (learning steps): reviewed with this line rather than alone a moment later.
    const horizon = Date.now() + SOON_MS;
    for (const t of source.positions) {
      if (t.fen !== done.target.fen && source.stateOf(t.fen, horizon).status === 'due' && !waiting(source, t)) pending.add(t.fen);
    }
    const byFen = new Map(source.positions.map((t) => [t.fen, t]));
    // The positions this line went through: a repetition of moves (a cycle in the repertoire)
    // never brings it back to one of them, or it would go round for ever (a position just learnt
    // is due again within minutes, so it is "pending" again).
    const onLine = new Set([...done.target.path.map((m) => m.fromFen), done.target.fen, played.toFen]);
    // Opponent replies leading to a position to train, not already answered in this session
    // (unless it is waiting again in the queue).
    // Seen: the reply read in Apprendre and one of my moves after it read (a move reviewed but
    // marked unread is not: the line stops at the last moves read, as the dots say), unless going
    // on past them (then LEARN_MORE moves at most).
    const readAt = (fen: string) => source.rep.movesAt(fen).some((m) => source.isRead(fen, m.uci));
    let unread = false;
    const options = source.rep.movesAt(played.toFen).flatMap((reply) => {
      const target = byFen.get(reply.toFen);
      if (!target || onLine.has(target.fen)) return [];
      if (!pending.has(target.fen) && answered.current.has(target.fen)) return [];
      if (!discover && !(source.isRead(played.toFen, reply.uci) && readAt(target.fen))) {
        unread = true;
        return [];
      }
      return [{ reply, target, dist: distanceTo(source.rep, target.fen, pending) }];
    });
    if (options.length) {
      // The reply reaching a position to review soonest; ties: at random, weighted by the
      // probability of reaching each position in a game.
      const best = Math.min(...options.map((o) => o.dist));
      const tied = options.filter((o) => o.dist === best);
      const pick = weightedPick(tied, (o) => chanceOf?.(source, o.target.fen), (o) => !!o.reply.isMain);
      // The line as played (the previous moves, my move, the reply), not the path stored for the
      // position: reached by another move order (transposition), the board would jump to it.
      const target = { ...pick.target, path: [...done.target.path, played, pick.reply] };
      const next = question({ source, target }, { mine: played, reply: pick.reply }, discover);
      return { next: done.transposed ? { ...next, transposed: true } : next };
    }
    // Moves not read yet after it: the line can go on, on demand.
    if (unread) {
      const first = firstOf(items);
      return { next: first ? question(lineStart(first)) : null, end: 'unread' };
    }
    // The line stops here: cut (a position of mine follows in the repertoire but is not trained),
    // or every sequel was already reviewed in this session, or its real end.
    const replies = source.rep.movesAt(played.toFen);
    const end: LineEnd = replies.some((r) => source.rep.movesAt(r.toFen).length > 0 && !byFen.has(r.toFen))
      ? 'cut'
      : replies.some((r) => byFen.has(r.toFen))
        ? 'done'
        : 'end';
    // Its real end here, but another repertoire (or the rest of this one, a chapter trained) goes
    // on from this position, reached there by another move order: the line goes on in it.
    if (end === 'end' && handover) {
      for (const other of [...sources, ...elsewhere]) {
        if (other === source || other.color !== source.color || !other.rep.movesAt(played.toFen).length) continue;
        const there = nextAfter({ ...done, source: other }, played, false);
        if (there.next?.lead) return { next: { ...there.next, transposed: true } };
        if (there.end === 'unread') return there;
      }
    }
    const first = firstOf(items);
    return { next: first ? question(lineStart(first)) : null, end };
  };

  const record = (q: Question, outcome: Outcome, wrong?: string[]) => {
    line.current.questions.push(q);
    line.current.results.push(trailResult(outcome));
    // After an alternative (right too: the move asked could not be guessed, then shown): no
    // penalty, the move asked is graded as answered right.
    const right = outcome === 'correct' || outcome === 'alternative';
    // Missed: what follows it on its line waits; found: it goes on (learning a new move: neither).
    if (outcome !== 'new') {
      const k = shakyKey(latest(q.source), q.target.fen);
      (right ? missedNow : foundNow).current.delete(k);
      (right ? foundNow : missedNow).current.add(k);
    }
    const grade: Grade = right ? 'good' : 'again';
    answered.current.set(q.target.fen, Date.now());
    // Bonus position (asked to finish the line, not due soon): only a mistake is recorded, so a
    // right answer leaves its schedule unchanged. Due soon: recorded, so it does not come back alone.
    const card = latest(q.source).cardOf(q.target.fen, q.expected.uci);
    const bonus = card !== undefined && Date.parse(card.due) > Date.now() + SOON_MS;
    // A move already reviewed, learnt again past the moves read (marked unread): shown, its
    // schedule kept (not graded as forgotten).
    const relearnt = outcome === 'new' && card !== undefined;
    if (!(bonus && right) && !relearnt) onReview(q.source, q.target.fen, q.expected.uci, grade, wrong);
    setStats((s) => ({
      reviewed: s.reviewed + 1,
      asked: s.asked + (outcome === 'new' ? 0 : 1),
      firstTry: s.firstTry + (outcome === 'correct' || outcome === 'alternative' ? 1 : 0),
    }));
  };

  /** Another of my moves played instead of the one asked: right, graded good when it is due (soon). */
  const onAlternative = (q: Question, move: Pick<RepMove, 'uci'>) => {
    // Only a move of this repertoire is graded here (one of another repertoire: just not a mistake).
    if (!q.source.rep.movesAt(q.target.fen).some((m) => m.uci === move.uci)) return;
    const card = latest(q.source).cardOf(q.target.fen, move.uci);
    if (card && Date.parse(card.due) <= Date.now() + SOON_MS) onReview(q.source, q.target.fen, move.uci, 'good');
  };

  /** The question waiting for the pause between two lines (› asks it at once), and how it is made. */
  const pending = useRef<(() => void) | null>(null);
  const pendingNext = useRef<(() => Question | null) | null>(null);
  /** Asks `next` after `ms` (or at once on ›). */
  const later = (next: () => Question | null, ms: number) => {
    const go = () => {
      clearTimeout(jumpTimer.current);
      jumpTimer.current = undefined;
      pending.current = null;
      pendingNext.current = null;
      setNow(Date.now());
      ask(next());
    };
    pending.current = go;
    pendingNext.current = next;
    jumpTimer.current = setTimeout(go, ms);
  };
  /** Stops the pause before the next question (browsing the trail). */
  const stopPending = () => {
    clearTimeout(jumpTimer.current);
    jumpTimer.current = undefined;
    pending.current = null;
    pendingNext.current = null;
  };

  /** The first question waiting (after a replay: back where the session was). */
  const firstWaiting = () => {
    const first = firstOf(queue.items);
    return first ? question(lineStart(first)) : null;
  };

  const onAnswered = (q: Question, played: RepMove, outcome: Outcome, wrong?: string[]) => {
    // A line replayed from the trail: its next question as played then (nothing recorded); at its
    // end, after the pause of a line's end, the next line of the trail (then the training).
    if (q.replay !== undefined) {
      const next = replay.current?.rest.shift();
      if (next) return ask({ ...next, isNew: false, replay: replay.current!.id });
      setLineDone(true);
      jumpTimer.current = setTimeout(() => {
        jumpTimer.current = undefined;
        browseNext.current();
      }, LINE_END_MS);
      return;
    }
    record(q, outcome, wrong);
    // A position done: the opponent's reply that led to it and my move are read now (their dot
    // goes; past the moves read too).
    {
      const source = latest(q.source);
      if (q.lead && !source.isRead(q.lead.reply.fromFen, q.lead.reply.uci)) source.markRead(q.lead.reply.fromFen, q.lead.reply.uci);
      if (!source.isRead(played.fromFen, played.uci)) source.markRead(played.fromFen, played.uci);
    }
    // A mistake ends the line: what follows the move missed waits for it (no failing again and
    // again in a line one is lost in); it comes back in a moment, then the line goes on from it.
    if (stopsLine(outcome)) {
      closeLine();
      setLineDone(true);
      setLineStopped(true);
      const first = firstOf(queue.items.filter((p) => !same(p, q)));
      return later(() => (first ? question(lineStart(first)) : null), LINE_END_MS);
    }
    // Learning past the moves read: LEARN_MORE moves of mine, then the next line.
    if (q.discover && learnLeftRef.current !== null) {
      const left = learnLeftRef.current - 1;
      if (left <= 0) {
        setLearning(0);
        closeLine();
        setLineDone(true);
        const first = firstOf(queue.items.filter((p) => !same(p, q)));
        return later(() => (first ? question(lineStart(first)) : null), LINE_END_MS);
      }
      setLearning(left);
    }
    const { next, end } = nextAfter(q, played);
    if (next?.lead) return ask(next);
    // A new line learnt ("Apprendre 10 nouvelles lignes"): the next one, then the end.
    if (q.discover && newLine) {
      closeLine();
      setLineDone(true);
      // The day's number reached with this line: a pause, not the next line by itself.
      if (goalAt.current !== null && learntTodayCount() >= goalAt.current) {
        goalAt.current = null;
        return setGoalPause(true);
      }
      return later(() => nextNewLine(), LINE_END_MS);
    }
    // The moves read are over, more after them: without a mistake on the line, it goes on past
    // them by itself (their arrows shown, a word to say so); with one, the next line.
    if (end === 'unread' && line.current.results.every((r) => r === 'right')) {
      const { next: more } = nextAfter({ ...q, discover: true }, played);
      if (more?.lead) {
        setLearning(LEARN_MORE);
        return ask(more);
      }
    }
    closeLine();
    if (end) setLineDone(true);
    later(() => next, end ? LINE_END_MS : JUMP_MS);
  };
  /**
   * › (bottom bar): the next question now. During the pause after an answer, the one
   * waiting; while asked, this line is passed without recording anything (asked after the others).
   */
  /** The positions of the line of `q` from it (put aside by Passer; by position: cards are the user's). */
  const lineKeys = (q: Item & { expected: RepMove }) => [q.target.fen, ...restOfLine(q.source, q.expected).map((m) => m.toFen)];
  /** The next of the new lines to learn (none left: the end of them, back to what is due). */
  const nextNewLine = (): Question | null => {
    // Without end: the lines learnt so far left out, the ones the queue offers now (a line learnt
    // opens its branches), most likely first; none left: back to the training's screen.
    if (!newLines.current.length) newLines.current = queueRef.current.toLearn.filter((p) => !learntNow.current.has(shakyKey(p.source, p.target.fen)));
    const item = newLines.current.shift();
    if (!item) {
      setNewLine(null);
      return null;
    }
    learntNow.current.add(shakyKey(item.source, item.target.fen));
    countLearntToday();
    setNewLine((x) => (x ? { k: x.k + 1 } : { k: 1 }));
    return question(item, undefined, true);
  };
  /** Apprendre: new lines one after the other, without end (the user stops when they like). */
  const learnNewLines = () => {
    goalAt.current = learntTodayCount() < newPerDay ? newPerDay : null;
    newLines.current = [];
    setNewLine(null);
    beginSession();
    setNow(Date.now());
    ask(nextNewLine());
  };
  /** Terminer (the day's number reached): back to the training's screen. */
  const finishLearning = () => {
    newLines.current = [];
    setNewLine(null);
    ask(null);
  };
  const onSkip = (q: Question) => {
    if (cursor !== null) return browseNext.current();
    // The day's number reached: › (Continuer) learns one more line.
    if (goalPause) return ask(nextNewLine());
    if (pending.current) return pending.current();
    // Learning new lines: the next one.
    if (newLine && q.discover) {
      closeLine(q);
      return ask(nextNewLine());
    }
    closeLine(q);
    for (const k of lineKeys(q)) skipped.current.add(k);
    const items = queue.items.filter((p) => !same(p, q));
    const first = firstOf(items.filter((p) => !skipped.current.has(p.target.fen))) ?? firstOf(items);
    if (first && same(first, q)) return;
    setNow(Date.now());
    ask(first ? question(lineStart(first)) : null);
  };

  /**
   * The line `i` of the trail on the board: replayed from its first move, the opponent replying as
   * then (a passed line: up to the question it was passed at), nothing recorded (the review
   * schedule stays right; the moves to be found, not shown). The training is kept where it was.
   */
  const openAt = (i: number) => {
    const e = trail[i];
    if (!e) return;
    if (cursor === null) live.current = pendingNext.current ? { next: pendingNext.current } : { question: current };
    stopPending();
    setNow(Date.now());
    setCursor(i);
    const [first, ...rest] = e.result === 'passed' && e.skippedAt ? [...e.questions, e.skippedAt] : e.questions;
    if (!first) return;
    replay.current = { id: e.id, rest };
    ask({ ...first, lead: undefined, isNew: false, replay: e.id });
  };

  /** Browsing the trail: the next line, then the training where it was (latest render: called from a timer). */
  const browseNext = useRef(() => {});
  browseNext.current = () => {
    if (cursor === null) return;
    if (cursor + 1 < trail.length) openAt(cursor + 1);
    else backToTraining();
  };

  /** Back to the training, where it was left (the same question, or the one that was coming). */
  const backToTraining = () => {
    stopPending();
    const l = live.current;
    live.current = null;
    replay.current = null;
    setCursor(null);
    setNow(Date.now());
    ask(!l ? firstWaiting() : 'next' in l ? l.next() : l.question && { ...l.question });
  };

  /** ‹ (bottom bar): the line before (from the training: the last one). */
  const onBack = () => {
    const i = cursor === null ? trail.length - 1 : cursor - 1;
    if (i >= 0) openAt(i);
  };

  // Leaving the page (explorer, other mode): the session is put aside, with its last lines and
  // the question on the board (or the one coming after the pause).
  const snapshot = useRef<() => SavedReview>(undefined);
  snapshot.current = () => {
    const start = Math.max(0, Math.min(trail.length - KEPT_LINES, cursor ?? Infinity));
    return {
      trail: trail.slice(start),
      trailIds: trailIds.current,
      cursor: cursor === null ? null : cursor - start,
      current: cursor === null && pendingNext.current ? pendingNext.current() : current,
      live: live.current,
      line: line.current,
      replay: replay.current && { ...replay.current, rest: [...replay.current.rest] },
      answered: answered.current,
      skipped: skipped.current,
      stats,
      ahead,
    };
  };
  useEffect(() => {
    if (!sessionKey) return;
    return () => saveSession(sessionKey, snapshot.current?.());
  }, [sessionKey]);

  if (!current) {
    const nothing = sources.every((s) => s.positions.length === 0);
    // Lines to do now: the due ones (one per path) and the new ones read, not reviewed yet.
    const toDo = queue.items.length > 0 ? Math.max(1, queue.dueLines + queue.freshLines) : 0;
    // New lines left to learn today (the daily number, those started today out), as many as there are.
    // Today's new lines: the first ones Apprendre takes in all the active repertoires (its order),
    // by repertoire (the rows' blue badges add up to the button's); this screen's share of them
    // (one repertoire: its share of the day's plan, not the whole daily number).
    const planToday = planOrder.slice(0, Math.max(0, newPerDay - learntToday));
    /** The chapter of a position (its repertoire's, by its first move of mine there). */
    const chapterAt = (source: Source, fen: string) => source.chapterOf(fen, source.rep.movesAt(fen)[0]?.uci ?? '')?.id;
    // (A chapter trained: only its lines of the plan.)
    const inScope = (item: { source: Source; target: TrainingPosition }) =>
      sources.some((x) => x.id === item.source.id && (!x.chapterId || chapterAt(item.source, item.target.fen) === x.chapterId));
    const toLearnToday = Math.min(planToday.filter(inScope).length, queue.toLearn.length);
    // The rows: the repertoires (several shown), else the chapters of the one trained (several).
    const rows: ProgressRow[] = [];
    if (sources.length > 1) {
      for (const x of sources)
        rows.push({
          key: `${x.id}-${x.chapterId ?? ''}`,
          name: x.name,
          source: x,
          positions: x.positions,
          review: queue.perSource.get(x)?.review ?? 0,
          learn: planToday.filter((i) => i.source.id === x.id).length,
          to: `/r/${x.id}/train${x.chapterId ? `?chapter=${x.chapterId}` : ''}`,
        });
    } else if (sources[0]) {
      const x = sources[0];
      const byChapter = new Map<string, { name: string; positions: TrainingPosition[] }>();
      if (!x.chapterId)
        for (const p of x.positions) {
          const c = x.chapterOf(p.fen, x.rep.movesAt(p.fen)[0]?.uci ?? '');
          if (!c) continue;
          (byChapter.get(c.id) ?? byChapter.set(c.id, { name: c.name, positions: [] }).get(c.id)!).positions.push(p);
        }
      if (byChapter.size > 1) {
        const dueSet = new Set(queue.due.filter((d) => d.source === x).map((d) => d.target.fen));
        for (const [cid, c] of byChapter) {
          const here = new Set(c.positions.map((p) => p.fen));
          const fresh = queue.fresh.filter((i) => i.source === x && here.has(i.target.fen));
          rows.push({
            key: cid,
            name: c.name,
            source: x,
            positions: c.positions,
            review: reviewLines(c.positions.filter((p) => dueSet.has(p.fen)), (f) => dueSet.has(f) && here.has(f)).length + groupLines(fresh.map((i) => ({ ...i, fen: i.target.fen, path: i.target.path }))).length,
            learn: planToday.filter((i) => i.source.id === x.id && chapterAt(i.source, i.target.fen) === cid).length,
            to: `/r/${x.id}/train?chapter=${cid}`,
          });
        }
      } else rows.push({ key: x.id, name: x.name, source: x, positions: x.positions, review: queue.perSource.get(x)?.review ?? 0, learn: toLearnToday });
    }
    return (
      // Everything done: the moment said (a check drawn), where each repertoire stands, and the
      // ways on at the bottom, under the thumb (new lines learnt here, reviewing ahead).
      <div className="review-home">
        <header className="review-home-hero">
          {!nothing && toDo === 0 && (
            <svg className="review-home-check" viewBox="0 0 52 52" aria-hidden="true">
              <circle cx="26" cy="26" r="23" />
              <path d="M15 27l7 7 15-16" />
            </svg>
          )}
          <h2>
            {nothing
              ? t('Rien à entraîner ici', 'Nothing to train here')
              : toDo > 0
                ? t(`${plural(toDo, 'ligne à revoir', 'lignes à revoir')}`, `${plural(toDo, 'line to review', 'lines to review')}`)
                : t('Tout est fait pour l’instant', 'All done for now')}
          </h2>
          {nothing ? (
            <p className="muted">
              {t(
                'Aucune position où c’est à vous de jouer dans ces lignes : ajoutez (et enregistrez) d’abord des coups pour votre camp.',
                'No position where it is your move in these lines: first add (and save) moves for your side.',
              )}
            </p>
          ) : (
            toDo === 0 && queue.nextDue && <p className="muted">{t(`Prochaine révision ${inTime(queue.nextDue)}.`, `Next review ${inTime(queue.nextDue)}.`)}</p>
          )}
        </header>
        {extras?.work}
        {!nothing && <Progress rows={rows} />}
        {extras?.play && <div className="review-play">{extras.play}</div>}
        {/* Two ways on, always in the same place: Apprendre (left), Réviser (right). */}
        <div className="review-more">
          <button type="button" className="btn btn-lg review-learn-btn review-secondary" onClick={learnNewLines} disabled={queue.toLearn.length === 0}>
            {t('Apprendre', 'Learn')}
            {/* Today's share done (or none here), more lines left: it learns ahead (said in small). */}
            {toLearnToday === 0 && queue.toLearn.length > 0 && <small>{t('en avance', 'ahead')}</small>}
            {/* Blue (the colour of the moves not read): the new lines left to learn today. */}
            {toLearnToday > 0 && (
              <span className="btn-badge learn" aria-label={t(`${toLearnToday} à apprendre aujourd’hui`, `${toLearnToday} to learn today`)}>{toLearnToday}</span>
            )}
          </button>
          <button
            type="button"
            className="btn btn-primary btn-lg review-learn-btn"
            disabled={toDo === 0 && queue.early === 0}
            onClick={() => {
              if (toDo === 0) setAhead(true);
              setNow(Date.now());
              beginSession();
            }}
          >
            {t('Réviser', 'Review')}
            {/* Nothing due now: it reviews ahead (said in small). */}
            {toDo === 0 && queue.early > 0 && <small>{t('en avance', 'ahead')}</small>}
            {toDo > 0 && (
              <span className="btn-badge review" aria-label={t(`${plural(toDo, 'ligne', 'lignes')} à revoir`, `${plural(toDo, 'line', 'lines')} to review`)}>{toDo > 99 ? '99+' : toDo}</span>
            )}
          </button>
        </div>
      </div>
    );
  }

  return (
    <Drill
      round={round}
      lineDone={lineDone}
      question={current}
      // A new move to learn: another new move of mine played is learnt instead of the one asked.
      onAnswered={(played, outcome, wrong) => onAnswered(played.uci === current.expected.uci ? current : { ...current, expected: played }, played, outcome, wrong)}
      onSkip={() => onSkip(current)}
      onAlternative={(move) => onAlternative(current, move)}
      onBack={onBack}
      canBack={cursor === null ? trail.length > 0 : cursor > 0}
      browsing={cursor !== null}
      onTraining={backToTraining}
      learnLeft={current.discover && !newLine ? learnLeft : null}
      newLine={current.discover ? newLine : null}
      goalPause={goalPause}
      onFinish={finishLearning}
      stopped={lineStopped}
      ex={ex}
    />
  );
}

/**
 * The line from `move` to its end, as trained: an opponent reply only when it leads to a
 * trained position (shortened lines stop after my move, like the review), main moves first.
 */
function restOfLine(source: Source, move: RepMove): RepMove[] {
  const trained = new Set(source.positions.map((p) => p.fen));
  const main = (moves: readonly RepMove[]) => moves.find((m) => m.isMain) ?? moves[0];
  const out = [move];
  const seen = new Set([move.toFen]);
  for (let fen = move.toFen; out.length < 80; ) {
    const reply = main(source.rep.movesAt(fen).filter((r) => trained.has(r.toFen) && !seen.has(r.toFen)));
    const mine = reply && main(source.rep.movesAt(reply.toFen));
    if (!reply || !mine || seen.has(mine.toFen)) break;
    out.push(reply, mine);
    seen.add(reply.toFen).add(mine.toFen);
    fen = mine.toFen;
  }
  return out;
}

/**
 * One question: one of my moves (`expected`). When the line continues, the board first shows
 * my previous move, then plays the opponent's reply. A new move is shown; two wrong tries or
 * the time running out reveal it. Another move of my repertoire (an alternative) is not a
 * mistake: said so, and the move asked is shown (green arrow) to play it. One button: the piece
 * to move (hint), then the solution (the move is played, helped, and the line goes on). › (bottom bar): the
 * next question.
 */
function Drill({
  round,
  lineDone,
  question,
  onAnswered,
  onAlternative,
  onSkip,
  onBack,
  canBack,
  browsing,
  onTraining,
  learnLeft,
  newLine,
  goalPause,
  onFinish,
  stopped,
  ex,
}: {
  /** Changes with each question. Not used as a React key: the board must stay mounted. */
  round: number;
  question: Question;
  /** `wrong`: the wrong moves played before (UCI, in order). */
  onAnswered: (played: RepMove, outcome: Outcome, wrong: string[]) => void;
  /** Another of my moves played (an alternative): right, the move asked is then shown. */
  onAlternative: (move: Pick<RepMove, 'uci'>) => void;
  /** › (bottom): the next problem (asked: passed, asked again later; the line over: at once). */
  onSkip: () => void;
  /** ‹ (bottom): the problem before, replayed (nothing recorded). */
  onBack: () => void;
  canBack: boolean;
  /** A line of the session replayed is on the board (not the training). */
  browsing: boolean;
  /** Back to the training where it was (from a line replayed). */
  onTraining: () => void;
  /**
   * Learning past the moves read (the line reviewed without a mistake): the moves of mine left to
   * learn (the status row congratulates and says so; 0: done).
   */
  learnLeft: number | null;
  /** Learning new lines (Apprendre): this one is the `k`-th of the session. */
  newLine: { k: number } | null;
  /** The day's number of new lines just reached: Terminer here, or › for one more line. */
  goalPause: boolean;
  onFinish: () => void;
  /** The line was stopped by a mistake on a position not due (the next one comes). */
  stopped: boolean;
  /** The statistics of my level (speeds, rating ranges): the games of a position learnt. */
  ex?: { speeds: string[]; ratings: number[] };
  /** The line ends with the move just played (shown until the next line). */
  lineDone: boolean;
}) {
  const { source, target, expected, isNew, lead } = question;
  /**
   * The moves leading to the question, as shown. Another line coming next whose position is the
   * one on the board plus the opponent's move (reached there by another move order): the board's
   * moves and that move, played as when a line goes on (no moves taken back and played again).
   */
  const shownPath = useRef<{ round: number; path: RepMove[]; follows: boolean }>({ round: -1, path: [], follows: false });
  const lastMoves = useRef<RepMove[]>([]);
  if (shownPath.current.round !== round) {
    let path = target.path;
    let follows = !!lead;
    const last = lastMoves.current.at(-1);
    if (!lead && last && target.path.length > 0) {
      // The opponent's move from the board to the question's position (any move order).
      const m = moveBetween(last.toFen, target.fen);
      if (m) {
        const known = source.rep.movesAt(m.fromFen).find((x) => x.uci === m.uci);
        path = [...lastMoves.current, known ? { ...known, toFen: m.toFen } : (m as RepMove)];
        follows = true;
      }
    }
    shownPath.current = { round, path, follows };
  }
  const { path, follows } = shownPath.current;
  const plies = path.length;
  const fresh = () => ({
    round,
    replied: !follows,
    // Jump to another line: replay its last moves; following the line (or the board one move
    // before it): no replay, the opponent's move played.
    shown: follows ? plies : Math.max(0, plies - REPLAYED_PLIES),
    mistakes: 0,
    /** Another move of my repertoire played instead of the expected one. */
    revealed: isNew,
    /** Alternatives played: each one restarts the clock. */
    retries: 0,
    /** The last alternative played (shown in a bubble; of this repertoire or another one of mine);
     * the move asked is then shown by its arrow. */
    alternative: null as Pick<RepMove, 'uci' | 'san' | 'nags'> | null,
    /** A move of the repertoire put on pause played: not a mistake, try again (bubble). */
    pausedMove: null as RepMove | null,
    /** A new move to learn, and one of my moves here already learnt played: learn a new one (bubble). */
    knownMove: null as RepMove | null,
    /** 1: the piece to move is shown. */
    hinted: false,
    played: null as RepMove | null,
    /** Wrong moves played (UCI, in order): recorded with the answer. */
    wrong: [] as string[],
  });
  const [state, setState] = useState(fresh);
  // New question: reset the state during render (keeps the board mounted, no flash).
  const current = state.round === round ? state : fresh();
  if (state.round !== round) {
    setState(current);
  }
  const { replied, shown, mistakes, revealed, retries, alternative, pausedMove, knownMove, hinted, played, wrong } = current;
  const update = (patch: Partial<typeof current>) => setState((s) => ({ ...s, ...patch }));
  const answers = source.rep.movesAt(target.fen);
  const elsewhere = useMyMovesHere(target.fen, source.color);
  // A new move to learn: the new ones shown in green (any of them is the answer); one of my moves
  // here already learnt, played: said so, learn a new one instead.
  const newHere = isNew ? answers.filter((m) => !source.cardOf(target.fen, m.uci)) : [];
  const learntHere = isNew ? answers.filter((m) => source.cardOf(target.fen, m.uci)) : [];

  useEffect(() => {
    if (replied) return;
    const t = setTimeout(() => update({ replied: true }), REPLY_MS);
    return () => clearTimeout(t);
  }, [replied, round]);

  useEffect(() => {
    if (shown >= plies) return;
    const t = setTimeout(() => update({ shown: shown + 1 }), REPLAY_MS);
    return () => clearTimeout(t);
  }, [shown, plies, round]);

  const asking = replied && shown >= plies && !played;

  const outcome = (helped: boolean) => outcomeOf(isNew, mistakes, revealed || helped);

  const play = (uci: string) => {
    if (!asking) return;
    if (uci !== expected.uci) {
      const otherNew = newHere.find((m) => m.uci === uci);
      if (otherNew) {
        update({ played: otherNew });
        onAnswered(otherNew, outcome(hinted), wrong);
        return;
      }
      const learnt = learntHere.find((m) => m.uci === uci);
      if (learnt) {
        if (!knownMove) onAlternative(learnt);
        update({ retries: retries + 1, knownMove: learnt, alternative: null, pausedMove: null });
        return 'retry';
      }
      // One of my moves here, in this repertoire or another one of the same colour: right too.
      const other = answers.find((m) => m.uci === uci) ?? elsewhere(uci);
      if (other) {
        // Right too: said so, and the move reviewed here is shown (green arrow).
        if (!alternative) onAlternative(other);
        update({ retries: retries + 1, alternative: other, pausedMove: null, knownMove: null });
        return 'retry';
      }
      // A move of mine put on pause: not a mistake, try again.
      const onPause = source.pausedAt(target.fen).find((m) => m.uci === uci);
      if (onPause) {
        update({ retries: retries + 1, pausedMove: onPause, knownMove: null });
        return 'retry';
      }
      update({ mistakes: mistakes + 1, revealed: revealed || mistakes + 1 >= 2, wrong: [...wrong, uci] });
      return false;
    }
    update({ played: expected });
    // New or helped: asked again soon. Right first time, or after an alternative: good.
    onAnswered(expected, alternative && !isNew && mistakes === 0 && !hinted ? 'alternative' : outcome(hinted), wrong);
  };

  /** One button: first the piece to move, then the solution (the move is played, helped). */
  const hint = () => {
    // (A new move whose arrow is hidden (the eye): the piece first, as any move to find.)
    if (!hinted && (!revealed || hiddenNew)) return update({ hinted: true });
    update({ played: expected });
    onAnswered(expected, outcome(true), wrong);
  };

  /** The moves on the board, from the start. */
  let moves: RepMove[];
  if (played) moves = [...path, played];
  else if (!replied && follows) moves = path.slice(0, -1);
  else moves = path.slice(0, shown);
  lastMoves.current = moves;

  /** Going back over the moves of the line (a move tapped, ← →, ↺): the ply shown, null: the live position. */
  const [view, setView] = useState<{ round: number; ply: number } | null>(null);
  const viewPly = view?.round === round && view.ply < moves.length ? view.ply : null;
  const canPrev = (viewPly ?? moves.length) > 0;
  /**
   * ↺ (left of the line): the line replayed on the board from the first move, quickly, then back
   * to the live position (where this position comes from). Stopped by a move tapped or ← →.
   */
  const [rewinding, setRewinding] = useState<number | null>(null);
  const isRewinding = rewinding === round;
  useEffect(() => {
    if (!isRewinding) return;
    const t = setTimeout(() => {
      if (viewPly === null || viewPly + 1 >= moves.length) {
        setView(null);
        setRewinding(null);
      } else setView({ round, ply: viewPly + 1 });
    }, viewPly === 0 ? 350 : REWIND_MS);
    return () => clearTimeout(t);
  }, [isRewinding, viewPly]);
  const rewind = () => {
    if (!moves.length) return;
    setView({ round, ply: 0 });
    setRewinding(round);
  };
  const prevMove = () => {
    setRewinding(null);
    if (canPrev) setView({ round, ply: (viewPly ?? moves.length) - 1 });
  };
  const nextMove = () => {
    setRewinding(null);
    if (viewPly === null) return;
    setView(viewPly + 1 >= moves.length ? null : { round, ply: viewPly + 1 });
  };
  const keys = useRef({ prevMove, nextMove });
  keys.current = { prevMove, nextMove };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === 'ArrowLeft') keys.current.prevMove();
      else if (e.key === 'ArrowRight') keys.current.nextMove();
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  /**
   * A move never read in Apprendre: a dot on it in the line under the board, until it is played
   * here (a move answered is read, see onAnswered). The move asked: new when the question comes
   * (learnt past the moves read, or reviewed though never read), for the eye.
   */
  // New: not read in Apprendre (the same state as the repertoire's, reviewed or not: "Tout marquer
  // comme non lu" brings the dots back). Only the move itself, not what follows it.
  const unread = (m: Pick<RepMove, 'fromFen' | 'uci'>) => !source.isRead(m.fromFen, m.uci);
  // Learning a new move: in how many games at my level its position comes up (Lichess statistics).
  const posStats = useQuery({
    queryKey: ['explorer', target.fen, ex?.speeds, ex?.ratings],
    queryFn: () => api.explorer(target.fen, ex!.speeds, ex!.ratings),
    enabled: !!ex && !!question.discover,
    staleTime: Infinity,
    retry: false,
  });
  const games = question.discover && posStats.data ? totalGames(posStats.data.data) : undefined;
  const onBoard = viewPly === null ? moves : moves.slice(0, viewPly);
  const last = onBoard.at(-1);

  /**
   * The eye (right of the line, a new move asked): its answer shown by an arrow (open) or to be
   * found (closed: the hint shows the piece, two mistakes the arrow). Kept on this device.
   */
  const [newArrows, setNewArrows] = useState(() => localStorage.getItem('reviewNewArrows') !== '0');
  /**
   * The eye shows while the line has new moves (a blue dot: the move asked, or ones already
   * played): it says whether the new moves come with their arrow.
   */
  /**
   * The move asked is learnt here (past the moves read): the eye shows its arrow or not. A move
   * already reviewed (even marked unread) is a real question: no arrow (a right answer keeps the
   * line without a mistake, so that it can go on past the moves read).
   */
  const askedNew = isNew;
  const showEye = (askedNew && asking) || (!!moves.at(-1) && unread(moves.at(-1)!));
  /** A new move asked, its arrow hidden (not yet shown by two mistakes). */
  const hiddenNew = isNew && !newArrows && mistakes < 2;
  const toggleNewArrows = () => {
    localStorage.setItem('reviewNewArrows', newArrows ? '0' : '1');
    setNewArrows(!newArrows);
  };
  const shapes = useMemo<DrawShape[]>(() => {
    if (!asking || viewPly !== null) return [];
    // (Only the moves to learn: my moves already learnt here are not drawn.)
    if (isNew && (newArrows || mistakes >= 2)) return answerArrows(newHere);
    if (isNew) return hinted ? [{ orig: expected.uci.slice(0, 2) as Key, brush: 'repertoire' }] : [];
    if (revealed || alternative) return answerArrows([expected]);
    if (hinted) return [{ orig: expected.uci.slice(0, 2) as Key, brush: 'repertoire' }];
    return [];
  }, [revealed, hinted, asking, expected, alternative, isNew, round, viewPly, newArrows, mistakes]);

  const chapter = useMemo(() => source.chapterOf(target.fen, expected.uci), [source, target.fen, expected.uci]);
  /** This position in the repertoire editor (its chapter, the line on the board). */
  const repertoireTo = `/r/${source.id}?${new URLSearchParams({ ...(chapter ? { chapter: chapter.id } : {}), line: onBoard.map((m) => m.uci).join(',') })}`;

  return (
    <div className="editor play-screen">
      <div className={`editor-board${lineDone && played ? ' line-over' : ''}`}>
        {/* The repertoire and chapter of the question: a link to this position in the editor. */}
        <Link
          to={repertoireTo}
          className="board-rep"
          title={t('Ouvrir cette position dans votre répertoire', 'Open this position in your repertoire')}
        >
          {source.repertoireName}
          {chapter && chapter.name !== source.repertoireName && <span className="board-rep-chapter"> › {chapter.name}</span>}
          {/* Come here from another repertoire by another move order. */}
          {question.transposed && <span className="board-rep-transpo">{t('par transposition', 'by transposition')}</span>}
        </Link>
        {/* Learning a new move: in how many games at my level its position comes up (top right of the board). */}
        {games !== undefined && (
          <span className="board-games" title={t('Parties à votre niveau passant par cette position (statistiques Lichess)', 'Games at your level through this position (Lichess statistics)')}>
            {t(plural(games, 'partie', 'parties'), plural(games, 'game', 'games'))}
          </span>
        )}
        <OpeningName ucis={onBoard.map((m) => m.uci)} />
        <Board
          fen={last?.toFen ?? source.root}
          orientation={source.color}
          lastMove={last?.uci}
          lastMoveNags={last?.nags}
          shapes={shapes}
          onMove={asking && viewPly === null ? play : undefined}
        />
        {pausedMove && asking && (
          <div key={`p${retries}`} className="alt-bubble" role="status">
            ⏸ <strong><San san={pausedMove.san} nags={pausedMove.nags} /></strong>{' '}
            {t('est en pause dans ton répertoire — joue un autre coup', 'is paused in your repertoire: play another move')}
          </div>
        )}
        {knownMove && asking && (
          <div key={`k${retries}`} className="alt-bubble" role="status">
            ✓ <strong><San san={knownMove.san} nags={knownMove.nags} /></strong>{' '}
            {t('est déjà appris — apprends-en un nouveau', 'is already learnt: learn a new one')}
            {newHere.length === 1 ? (
              <>{t(' : ', ': ')}<strong><San san={expected.san} nags={expected.nags} /></strong></>
            ) : (
              t(' (flèches vertes)', ' (green arrows)')
            )}
          </div>
        )}
        {alternative && asking && !pausedMove && (
          <div key={retries} className="alt-bubble" role="status">
            👍 <strong><San san={alternative.san} nags={alternative.nags} /></strong>{' '}
            {t('est un bon coup, mais ici on révise', 'is a good move, but here we review')}{' '}
            <strong><San san={expected.san} nags={expected.nags} /></strong>
          </div>
        )}
        {/* The whole line from the first move (its beginning fading out when too long), annotations
            in colour: a move tapped shows the position after it (the last one: back to the live
            position); ↺ replays it all on the board, quickly (where this position comes from). */}
        <div className="quiz-row">
          <button
            type="button"
            className={`quiz-rewind${isRewinding ? ' on' : ''}`}
            onClick={() => (isRewinding ? (setRewinding(null), setView(null)) : rewind())}
            disabled={!moves.length}
            title={isRewinding ? t('Arrêter et revenir à la position', 'Stop and go back to the position') : t('Rejouer la ligne depuis le début', 'Replay the line from the start')}
            aria-label={t('Rejouer la ligne depuis le début', 'Replay the line from the start')}
          >
            <Icon name="replay" size={16} />
          </button>
          <QuizLine
            moves={moves}
            firstPly={0}
            // Only the last move of the line (the one just played on the board) can carry the dot.
            isNew={(m) => m === moves.at(-1) && unread(m)}
            viewed={viewPly === null ? null : viewPly - 1}
            onPick={(k) => {
              setRewinding(null);
              const ply = k + 1;
              setView(ply >= moves.length ? null : { round, ply });
            }}
          />
          {/* A new move asked: its answer shown by an arrow, or not (to find it). Its place is kept
              otherwise (the line never runs under it, nor jumps when it comes). */}
          {!showEye && <span className="quiz-eye-slot" aria-hidden="true" />}
          {showEye && (
            <button
              type="button"
              className={`quiz-eye${newArrows ? ' on' : ''}`}
              onClick={toggleNewArrows}
              aria-pressed={newArrows}
              title={newArrows ? t('Coups nouveaux montrés par une flèche : la cacher (les trouver)', 'New moves shown with an arrow: hide it (find them)') : t('Coups nouveaux à trouver : les montrer par une flèche', 'New moves to find: show them with an arrow')}
              aria-label={t('Flèche des coups nouveaux', 'Arrow of the new moves')}
            >
              <Icon name={newArrows ? 'eye' : 'eyeOff'} size={18} />
            </button>
          )}
        </div>
        {/* One row of a fixed height under the line: what happened (the line over, a replay), and
            what can be done then; nothing pushes the board or the buttons. */}
        <div className="review-status" role="status">
          {question.replay !== undefined ? (
            <>
              <span className="muted">{t('↺ Ligne rejouée, pas comptée', '↺ Line replayed, not counted')}</span>
              <button type="button" className="link" onClick={onTraining}>{t('Reprendre ›', 'Resume ›')}</button>
            </>
          ) : lineDone && stopped ? (
            <span className="muted">{t('Ce coup revient dans un instant : ligne suivante', 'This move comes back in a moment: next line')}</span>
          ) : goalPause && newLine ? (
            <>
              <span className="review-done">
                <Icon name="check" size={16} />
                {t(`Objectif atteint · ${plural(newLine.k, 'ligne', 'lignes')}`, `Goal reached · ${plural(newLine.k, 'line', 'lines')}`)}
              </span>
              <button type="button" className="btn btn-primary btn-sm review-finish" onClick={onFinish}>{t('Terminer', 'Finish')}</button>
            </>
          ) : lineDone && played ? (
            <span className="review-done">
              <Icon name="check" size={16} />
              {newLine
                ? t(`Ligne apprise · ${plural(newLine.k, 'ligne', 'lignes')} cette séance`, `Line learnt · ${plural(newLine.k, 'line', 'lines')} this session`)
                : learnLeft === 0
                ? t(`${plural(LEARN_MORE, 'coup appris', 'coups appris')} : à la prochaine ligne`, `${plural(LEARN_MORE, 'move learnt', 'moves learnt')}: on to the next line`)
                : t('Ligne revue', 'Line reviewed')}
            </span>
          ) : newLine ? (
            <span className="review-learn">
              <strong>{t('Nouvelle ligne', 'New line')}</strong>{' '}
              {t('— suivez la flèche, ou passez (›).', '— follow the arrow, or skip (›).')}
            </span>
          ) : learnLeft !== null && learnLeft > 0 ? (
            // The line reviewed without a mistake goes on past the moves read: said so, › to stop.
            <span className="review-learn">
              <strong>{t('Sans faute !', 'No mistakes!')}</strong>{' '}
              {learnLeft === LEARN_MORE
                ? t(`Apprenez ${plural(LEARN_MORE, 'coup de plus', 'coups de plus')}, ou passez pour l’instant (›).`, `Learn ${plural(LEARN_MORE, 'more move', 'more moves')}, or skip for now (›).`)
                : t(`Encore ${plural(learnLeft, 'coup', 'coups')} à apprendre, ou passez (›).`, `${plural(learnLeft, 'more move', 'more moves')} to learn, or skip (›).`)}
            </span>
          ) : null}
        </div>
      </div>
      {/* At the bottom of the screen (phone), as against the bot. */}
      <DrillActions
        hinted={hinted || (revealed && !hiddenNew)}
        disabled={!asking}
        solutionTitle={t('Jouer le coup attendu (compté comme aidé), puis la ligne continue', 'Play the expected move (counted as helped), then the line goes on')}
        onHint={hint}
        onPrev={onBack}
        canPrev={canBack}
        onNext={onSkip}
        next={goalPause && newLine ? 'more' : (lineDone && played) || browsing ? 'go' : 'skip'}
      />
    </div>
  );
}
