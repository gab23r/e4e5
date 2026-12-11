import { countSummary, isRelearning, recallOf, type PreparedSummary, type RepertoireSummaryCounts } from '@e4e5/core';
import { useQueries, useQuery } from '@tanstack/react-query';
import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { api, type Me, type ReviewCard } from './api';
import { cardsQuery } from './offline/reviews';
import { preparedOf } from './training/graphCache';
import { dayStart, useSettings } from './settings';
import { READING_EVENT, readKeys, readingStamp } from './readingProgress';
import { useGapReach } from './useGaps';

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
 * Training summary per repertoire (lines to review, new lines: the ones read in Apprendre, not
 * reviewed yet, without a daily quota), with the user's settings: the depth of the lines (the gap report gives the probabilities; also the
 * positions trained at each depth). Computed on the device from the repertoires, the move cards
 * and the gap report (core trainingSummary): right offline, and at once after an answer. Loading
 * it loads every repertoire, which keeps them all on the device for offline training.
 */
export function useTrainingSummary(me: Me | undefined): { data: RepertoireSummaryCounts[] | undefined } {
  const { lineDepth, mainMoveOnly } = useSettings();
  const list = useQuery({ queryKey: ['repertoires'], queryFn: api.repertoires, enabled: !!me });
  const reps = useQueries({
    queries: (list.data ?? []).map((r) => ({ queryKey: ['repertoire', r.id], queryFn: () => api.repertoire(r.id), enabled: !!me })),
  });
  const cards = useQuery({ ...cardsQuery, enabled: !!me });
  // The counts follow an answer in a later render: the answer's feedback is drawn first.
  const cardList = useDeferredValue(cards.data);
  const gaps = useGapReach(me);
  const now = useMinute();
  // The reading progress: a move marked unread (or read) changes what is trained, at once.
  const [reading, setReading] = useState(readingStamp);
  useEffect(() => {
    const onChange = () => setReading(readingStamp());
    window.addEventListener(READING_EVENT, onChange);
    return () => window.removeEventListener(READING_EVENT, onChange);
  }, []);
  const repsVersion = reps.map((q) => q.dataUpdatedAt).join();

  // What does not depend on the cards: built once per repertoire version (graphCache).
  const prepared = useMemo(() => {
    if (!list.data || reps.some((q) => !q.data)) return undefined;
    // Shortened lines need the probabilities: wait for them (unless they cannot be had).
    if (lineDepth > 0 && gaps.isLoading) return undefined;
    return reps.map((q) => preparedOf(q.data!, gaps.reach?.[q.data!.color], lineDepth, mainMoveOnly));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list.data, repsVersion, gaps.reach, gaps.isLoading, lineDepth, mainMoveOnly]);

  // The counts, after every answer: cheap, and computed once for all the hooks.
  const data = useMemo(() => {
    if (!prepared || !cardList) return undefined;
    const key = `${dayStart(new Date(now))}|${now}|${reading.length}|${reading}`;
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
    // Only the positions with a move read in Apprendre: new lines learnt (no daily quota), due ones
    // reviewed (one marked unread waits until read again, as in the review).
    const read = new Map(reps.map((q) => [q.data!.id, readKeys(q.data!.id, q.data!.moves)]));
    const value = countSummary(prepared, (fen, uci) => cardMap.get(`${fen} ${uci}`), {
      dayStart: dayStart(new Date(now)),
      newPerDay: Infinity,
      now,
      eligible: (id, fen, moves) => moves.some((m) => read.get(id)?.has(`${fen} ${m.uci}`)),
    });
    last = { prepared, cards: cardList, key, value };
    return value;
  }, [prepared, cardList, now, reading]);
  return { data };
}
