import { countSummary, isRelearning, preparation, recallOf, type PreparedSummary, type TrainingPosition, type RepertoireSummaryCounts } from '@mansuba/core';
import { useQueries, useQuery } from '@tanstack/react-query';
import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { api, type Me, type ReviewCard } from './api';
import { cardsQuery } from './offline/reviews';
import { preparedOf } from './training/graphCache';
import { dayStart, useSettings } from './settings';
import { useGapReach } from './useGaps';
import { reachWithFloor } from './training/reviewOrder';

const minute = () => Math.floor(Date.now() / 60_000) * 60_000;

/**
 * The current time to the minute, updated every minute (positions become due as time passes).
 * Rounded so that every user of the summary in the same minute shares the same computation.
 */
function useMinute(): number {
  const [now, setNow] = useState(minute);
  useEffect(() => {
    const timer = setInterval(() => setNow(minute()), 10_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/** Each card's dates and recall, for the minute they were computed in (only the card answered is new). */
const entries = new WeakMap<ReviewCard, { now: number; entry: { due: number; createdAt: number; recall: number; relearning: boolean } }>();

/** The last summary counted, shared by the hooks (badge, pages) asking with the same inputs. */
let last: { prepared: PreparedSummary[]; cards: unknown; key: string; value: RepertoireSummaryCounts[] } | null = null;

/**
 * Training summary per repertoire (positions to review, new moves within the daily limit), with the user's settings: the depth of the lines (the gap report gives the probabilities; also the
 * positions trained at each depth). Computed on the device from the repertoires, the move cards
 * and the gap report (core trainingSummary): right offline, and at once after an answer. Loading
 * it loads every repertoire, which keeps them all on the device for offline training.
 */
export function useTrainingSummary(me: Me | undefined): { data: RepertoireSummaryCounts[] | undefined; homework: Homework | undefined } {
  const list = useQuery({ queryKey: ['repertoires'], queryFn: api.repertoires, enabled: !!me });
  const reps = useQueries({
    queries: (list.data ?? []).map((r) => ({ queryKey: ['repertoire', r.id], queryFn: () => api.repertoire(r.id), enabled: !!me })),
  });
  const cards = useQuery({ ...cardsQuery, enabled: !!me });
  // The counts follow an answer in a later render: the answer's feedback is drawn first.
  const cardList = useDeferredValue(cards.data);
  const gaps = useGapReach(me);
  const now = useMinute();
  const { newPerDay } = useSettings();
  const repsVersion = reps.map((q) => q.dataUpdatedAt).join();

  // What does not depend on the cards: built once per repertoire version (graphCache).
  const prepared = useMemo(() => {
    if (!list.data || reps.some((q) => !q.data)) return undefined;
    // Shortened lines need the probabilities: wait for them (unless they cannot be had).
    // Whole lines (nothing cut by frequency).
    return reps.map((q) => preparedOf(q.data!, gaps.reach?.[q.data!.color], 0, true));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list.data, repsVersion, gaps.reach]);

  // The counts, after every answer: cheap, and computed once for all the hooks.
  const data = useMemo(() => {
    if (!prepared || !cardList) return undefined;
    const key = `${dayStart(new Date(now))}|${now}|${newPerDay}`;
    if (last && last.cards === cardList && last.key === key && last.prepared.length === prepared.length && last.prepared.every((p, i) => p === prepared[i])) {
      return last.value;
    }
    const at = new Date(now);
    const cardMap = new Map(
      cardList.map((c) => {
        let e = entries.get(c);
        if (e?.now !== now) {
          e = { now, entry: { due: Date.parse(c.due), createdAt: Date.parse(c.createdAt), recall: c.fsrs ? recallOf(c.fsrs, c.reps, at) : c.recall, relearning: !!c.fsrs && isRelearning(c.fsrs) } };
          entries.set(c, e);
        }
        return [`${c.fen} ${c.uci}`, e.entry];
      }),
    );
    const value = countSummary(prepared, (fen, uci) => cardMap.get(`${fen} ${uci}`), { dayStart: dayStart(new Date(now)), newPerDay, now });
    last = { prepared, cards: cardList, key, value };
    return value;
  }, [prepared, cardList, now, newPerDay]);

  const homework = useMemo(() => {
    if (!prepared || !cardList) return undefined;
    const today = dayStart(new Date(now));
    const answeredToday = cardList.filter((c) => {
      const last = c.fsrs?.last_review;
      return typeof last === 'string' && Date.parse(last) >= today;
    }).length;
    const byKey = new Map(cardList.map((c) => [`${c.fen} ${c.uci}`, c]));
    const at = new Date(now);
    const later = new Date(now + 7 * DAY);
    const recall = (c: ReviewCard, when: Date) => (c.fsrs ? recallOf(c.fsrs, c.reps, when) : c.recall);
    // Each position of mine of the active repertoires once, per colour, with the best recall of
    // my moves there (any of them will do; 0 if none learnt), now and in a week.
    const byColor = { white: new Map<string, TrainingPosition>(), black: new Map<string, TrainingPosition>() };
    const recallNow = new Map<string, number>();
    const recallLater = new Map<string, number>();
    prepared.forEach((r, i) => {
      if (!r.active) return;
      const color = reps[i]?.data?.color ?? 'white';
      for (const p of r.list) {
        if (byColor[color].has(p.fen)) continue;
        byColor[color].set(p.fen, p);
        const cards = r.graph.movesAt(p.fen).map((m) => byKey.get(`${p.fen} ${m.uci}`)).filter((c) => !!c);
        recallNow.set(`${color} ${p.fen}`, Math.max(0, ...cards.map((c) => recall(c, at))));
        recallLater.set(`${color} ${p.fen}`, Math.max(0, ...cards.map((c) => recall(c, later))));
      }
    });
    // How well I know my lines (core preparation), each colour half of it.
    const score = (recalls: Map<string, number>) => {
      const scores = (['white', 'black'] as const).flatMap((color) => {
        const x = preparation([...byColor[color].values()], (f) => recalls.get(`${color} ${f}`) ?? 0, reachWithFloor(gaps.reach?.[color]));
        return x === null ? [] : [x];
      });
      return scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : null;
    };
    return { answeredToday, preparation: score(recallNow), inAWeek: score(recallLater) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prepared, cardList, now, gaps.reach]);
  return { data, homework };
}

const DAY = 86_400_000;

/** How my homework goes: today's session, and how prepared I am. */
export interface Homework {
  /** Moves answered today (each move once). */
  answeredToday: number;
  /**
   * How prepared I am (0-1, null: no position): when the opponent follows my repertoire, the
   * chance I get to the end of the line without forgetting a move (core preparation).
   */
  preparation: number | null;
  /** The same in 7 days without training (what forgetting costs). */
  inAWeek: number | null;
}

/**
 * Today's session: `size` moves to work on, fewer when there is less to do. `left`: moves still to
 * work on in it; `done`: the session is over (more can be done, ahead).
 */
export function sessionOf(size: number, answeredToday: number, toDo: number): { size: number; done: number; left: number; over: boolean } {
  const total = Math.max(1, Math.min(size, answeredToday + toDo));
  const done = Math.min(answeredToday, total);
  const left = Math.min(total - done, toDo);
  return { size: total, done, left, over: left === 0 };
}

/**
 * What there is to do today in some repertoires (the active ones): their positions to review, plus
 * the new moves left to learn today (the daily limit is shared by all of them).
 */
export function trainingToDo(rows: RepertoireSummaryCounts[]): number {
  const due = rows.reduce((n, s) => n + s.due, 0);
  const unlearnt = rows.reduce((n, s) => n + s.unlearnt, 0);
  return due + Math.min(rows[0]?.remainingNew ?? 0, unlearnt);
}
