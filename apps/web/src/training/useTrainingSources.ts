import { positionReview, START_FEN, type Color, type Repertoire, type RepMove, type TrainingPosition } from '@mansuba/core';
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';
import { api, type Grade, type ReviewCard, type TrainingMode } from '../api';
import { cardsQuery, recordReview } from '../offline/reviews';
import { chapterGraph, chapterRoot } from '../chapters';
import { markReadIds, readKeys } from '../readingProgress';
import { graphOf, keptOf, movesOf, positionsFrom, positionsOf } from './graphCache';

/** Summary of the cards of my moves in a position (several moves: the weakest). */
export interface PositionCard {
  /** Mean estimated probability of finding each move now (0 for a move not learnt yet). */
  recall: number;
  /** Earliest next review (ms). */
  due: number;
  /** Shortest interval in days (0 while learning). */
  interval: number;
  /** Most lapses of a move. */
  lapses: number;
  /** Every move of the position is learnt. */
  complete: boolean;
}

/** A repertoire (or one of its chapters) being trained, with its positions; review state comes from the user's move cards. */
export interface Source {
  /** The repertoire (answers are recorded for it). */
  id: string;
  /** The chapter trained (only it), else undefined: the whole repertoire. */
  chapterId?: string;
  name: string;
  /** Where its lines start (a chapter can start at a position). */
  root: string;
  color: Color;
  rep: Repertoire;
  /** Positions to train (limited to the subtree of `from` when given). */
  positions: TrainingPosition[];
  /** Card of one of my moves (learnt in this repertoire or another one). */
  cardOf: (fen: string, uci: string) => ReviewCard | undefined;
  /** What a position needs now: due, new or learnt, and the moves to ask (see core positionReview). */
  stateOf: (fen: string, now: number) => ReturnType<typeof positionReview>;
  /** Summary of the cards of my moves in a position; undefined: none learnt. */
  positionCard: (fen: string) => PositionCard | undefined;
  /** My moves of a position put on pause (left out of the training, still in the repertoire). */
  pausedAt: (fen: string) => RepMove[];
  /** A move read in Apprendre: only those are learnt in the review (no move learnt there before). */
  isRead: (fen: string, uci: string) => boolean;
  /** Marks a move as read (the review going on with a line not read yet: its moves are read). */
  markRead: (fen: string, uci: string) => void;
  /** The repertoire's own name (`name` may add the chapter trained). */
  repertoireName: string;
  /**
   * The chapter one of my moves is in (the chapter trained, else the first active one having it,
   * else the first having moves in that position); undefined for a repertoire of one chapter.
   */
  chapterOf: (fen: string, uci: string) => { id: string; name: string } | undefined;
}

const cardKey = (fen: string, uci: string) => `${fen} ${uci}`;

/** Lines stopped at the positions coming up in at least `minReach` of the games (`probs`: per colour). */
export interface Shorten {
  minReach: number;
  probs: (color: Color) => Record<string, number> | undefined;
}

/**
 * Loads the repertoires `ids` and the user's move cards; `review` records an answer. With
 * `shorten`, only the positions kept by core keptPositions are trained. `chapter`: only this
 * chapter of the (single) repertoire. `elsewhere`: other repertoires (whole) where a line can go on
 * by transposition (returned as `elsewhere`, nothing of theirs queued); a chapter trained adds its
 * whole repertoire.
 */
// Parsed once per card: the queue reads every card's dates after each answer, and only the card
// answered is a new object.
const parsedTimes = new WeakMap<ReviewCard, { due: number; createdAt: number }>();
function timesOf(c: ReviewCard) {
  let t = parsedTimes.get(c);
  if (!t) parsedTimes.set(c, (t = { due: Date.parse(c.due), createdAt: Date.parse(c.createdAt) }));
  return t;
}

export function useTrainingSources(ids: string[], from: string | null, shorten?: Shorten | null, chapter?: string | null, elsewhere: string[] = []) {
  const qc = useQueryClient();
  // The repertoires trained, then those where a line can go on (whole, from any position).
  const specs = useMemo(
    () => [
      ...ids.map((id) => ({ id, chapter: chapter ?? null, more: false })),
      ...(chapter && ids.length === 1 ? [{ id: ids[0]!, chapter: null, more: true }] : []),
      ...elsewhere.filter((id) => !ids.includes(id)).map((id) => ({ id, chapter: null, more: true })),
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ids.join(), chapter, elsewhere.join()],
  );
  const repQueries = useQueries({
    queries: specs.map(({ id }) => ({ queryKey: ['repertoire', id], queryFn: () => api.repertoire(id) })),
  });
  const cardQuery = useQuery(cardsQuery);
  // (The repertoires to go on in do not hold the training back.)
  const loading = repQueries.some((q, i) => q.isLoading && !specs[i]!.more) || cardQuery.isLoading;
  const version = repQueries.map((q) => q.dataUpdatedAt).join();

  const cards = useMemo(() => new Map((cardQuery.data ?? []).map((c) => [cardKey(c.fen, c.uci), c])), [cardQuery.data]);

  // The graphs and positions: only when a repertoire changes, not after an answer (graphCache).
  const trained = useMemo(
    () =>
      specs.flatMap(({ id, chapter, more }, i) => {
        const data = repQueries[i]?.data;
        if (!data) return [];
        const info = chapter ? data.chapters.find((c) => c.id === chapter) : undefined;
        // Only my main move where I have several: the others are side lines (or mistakes kept to
        // remember not to play them), not learnt by heart.
        const rep = graphOf(data, info?.id, true);
        const root = info ? chapterRoot(info) : START_FEN;
        const probs = shorten && shorten.minReach > 0 ? shorten.probs(data.color) : undefined;
        const kept = probs ? keptOf(positionsOf(rep), probs, shorten!.minReach) : null;
        // To go on in: every position (a line may come in anywhere, by another move order).
        const positions = more ? positionsOf(rep) : positionsFrom(rep, from ?? root);
        // Paused moves by position: played in training, they are not a mistake (try again).
        const paused = new Map<string, RepMove[]>();
        for (const m of movesOf(data, info?.id)) if (m.paused) paused.set(m.fromFen, [...(paused.get(m.fromFen) ?? []), m]);
        const name = info && info.name !== data.name ? `${data.name} › ${info.name}` : data.name;
        // The graph of each chapter, built when first asked (only to name the chapter of a question).
        let graphs: { chapter: (typeof data.chapters)[number]; graph: Repertoire }[] | null = null;
        /** The chapter a position belongs to in the whole repertoire (by my move there). */
        const ownerOf = (fen: string, uci: string) => {
          if (data.chapters.length < 2) return undefined;
          graphs ??= [...data.chapters]
            .sort((a, b) => Number(b.active) - Number(a.active))
            .map((chapter) => ({ chapter, graph: chapterGraph(data.color, data.moves, chapter.id) }));
          return (graphs.find((g) => g.graph.has(fen, uci)) ?? graphs.find((g) => g.graph.movesAt(fen).length > 0))?.chapter;
        };
        const chapterOf = (fen: string, uci: string) => info ?? ownerOf(fen, uci);
        // A chapter trained (active, as on the repertoire's screen): only its own positions, a
        // position shared with an earlier chapter belonging to that one (the same split as the
        // repertoire's rows, by my move in the whole repertoire).
        let own = kept ? positions.filter((p) => kept.has(p.fen)) : positions;
        if (info?.active && !more) {
          const whole = graphOf(data, null, true);
          own = own.filter((p) => (ownerOf(p.fen, whole.movesAt(p.fen)[0]?.uci ?? '') ?? info).id === info.id);
        }
        const read = new Set(readKeys(id, data.moves)); // its own: markRead adds to it
        return [{ id, chapterId: info?.id, more, data, name, root, rep, paused, read, chapterOf, positions: own }];
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [specs, version, from, shorten],
  );

  // The review state, after every answer: only small functions reading the cards.
  const built = useMemo(
    () =>
      trained.map(({ id, chapterId, more, data, name, root, rep, paused, read, chapterOf, positions }) => {
        const cardOf = (fen: string, uci: string) => cards.get(cardKey(fen, uci));
        const times = (fen: string) => (uci: string) => {
          const c = cardOf(fen, uci);
          return c && timesOf(c);
        };
        const source: Source = {
          id,
          chapterId,
          name,
          repertoireName: data.name,
          chapterOf,
          root,
          color: data.color,
          rep,
          positions,
          pausedAt: (fen) => paused.get(fen) ?? [],
          isRead: (fen, uci) => read.has(`${fen} ${uci}`),
          markRead: (fen, uci) => {
            read.add(`${fen} ${uci}`);
            markReadIds(id, data.moves, data.moves.filter((m) => m.fromFen === fen && m.uci === uci).map((m) => m.id));
          },
          cardOf,
          stateOf: (fen, now) => positionReview(rep.movesAt(fen), times(fen), now),
          positionCard: (fen) => {
            const moves = rep.movesAt(fen);
            const known = moves.map((m) => cardOf(fen, m.uci)).filter((c) => !!c);
            if (!known.length) return undefined;
            return {
              recall: known.reduce((n, c) => n + c.recall, 0) / moves.length,
              due: Math.min(...known.map((c) => Date.parse(c.due))),
              interval: Math.min(...known.map((c) => c.interval)),
              lapses: Math.max(...known.map((c) => c.lapses)),
              complete: known.length === moves.length,
            };
          },
        };
        return { source, more };
      }),
    [trained, cards],
  );
  const sources = useMemo(() => built.filter((b) => !b.more).map((b) => b.source), [built]);
  const goOn = useMemo(() => built.filter((b) => b.more).map((b) => b.source), [built]);

  /** Records an answer: scheduled on the device at once, then recorded in the database. */
  const review = {
    mutate: ({ source, fen, uci, grade, mode, played }: { source: Source; fen: string; uci: string; grade: Grade; mode: TrainingMode; played?: string[] }) =>
      recordReview(qc, source.cardOf(fen, uci), { repertoireId: source.id, fen, uci, grade, mode, ...(played?.length ? { played } : {}) }),
  };

  return { sources, elsewhere: goOn, loading, review };
}
