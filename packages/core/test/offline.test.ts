import { describe, expect, it } from 'vitest';
import { pgnToMoves, recallOf, Repertoire, scheduleReview, trainingPositions, trainingSummary, type FsrsCard } from '../src/index.js';

/** A card as it travels: JSON (dates as strings), like the server sends it and IndexedDB keeps it. */
const roundTrip = (card: FsrsCard): FsrsCard => JSON.parse(JSON.stringify(card)) as FsrsCard;

describe('scheduleReview (FSRS on the device and on the server)', () => {
  const t0 = new Date('2026-11-01T10:00:00Z');
  const t1 = new Date('2026-11-01T10:05:00Z');
  const t2 = new Date('2026-11-03T09:00:00Z');

  it('gives the same card for the same answer at the same time (the fuzz is seeded)', () => {
    const device = scheduleReview(scheduleReview(undefined, 'good', t0).card, 'good', t2);
    const server = scheduleReview(roundTrip(scheduleReview(undefined, 'good', t0).card), 'good', t2);
    expect(server.card).toEqual(device.card);
    expect(server.due.getTime()).toBe(device.due.getTime());
  });

  it('schedules a series of answers from cards read back from JSON', () => {
    let card: FsrsCard | undefined;
    for (const [grade, at] of [['good', t0], ['good', t1], ['good', t2]] as const) card = roundTrip(scheduleReview(card, grade, at).card);
    const after = scheduleReview(card, 'good', new Date('2026-11-10T09:00:00Z'));
    expect(after.reps).toBe(4);
    expect(after.interval).toBeGreaterThan(1);
  });

  it('a mistake brings the move back sooner than a right answer', () => {
    const learnt = roundTrip(scheduleReview(scheduleReview(undefined, 'good', t0).card, 'good', t2).card);
    const later = new Date('2026-11-08T09:00:00Z');
    expect(scheduleReview(learnt, 'again', later).due.getTime()).toBeLessThan(scheduleReview(learnt, 'good', later).due.getTime());
    expect(scheduleReview(learnt, 'again', later).lapses).toBe(1);
  });

  it('recall: 0 before any review, high right after one', () => {
    const next = scheduleReview(undefined, 'good', t0);
    expect(recallOf(next.card, 0, t0)).toBe(0);
    expect(recallOf(next.card, next.reps, t0)).toBeGreaterThan(0.9);
  });
});

describe('trainingSummary (on the device)', () => {
  const white = pgnToMoves('1. e4 e5 (1... c5 2. Nf3) 2. Nf3 Nc6 3. Bb5 *').moves;
  const rep = { id: 'r1', color: 'white' as const, active: true, moves: white };
  const positions = trainingPositions(new Repertoire('white', white));
  const opts = { dayStart: 1_000, depth: 0, now: 10_000 };

  it('counts every new move when nothing is learnt (no daily limit)', () => {
    const [s] = trainingSummary([rep], () => undefined, null, opts);
    expect(s).toMatchObject({ repertoireId: 'r1', positions: positions.length, due: 0, unlearnt: positions.length, newMoves: positions.length, toDo: positions.length });
  });

  it('counts the due positions once answered, and the lines learnt today', () => {
    const learnt = (due: number) => () => ({ due, createdAt: 5_000 });
    const due = trainingSummary([rep], learnt(1_000), null, opts)[0]!;
    expect(due.due).toBe(positions.length);
    expect(due.unlearnt).toBe(0);
    const later = trainingSummary([rep], learnt(99_000), null, opts)[0]!;
    expect(later).toMatchObject({ due: 0, dueLines: 0, learntToday: positions.length, newMoves: 0, toDo: 0 });
    // Learnt before today: not counted as learnt today.
    const before = trainingSummary([rep], () => ({ due: 99_000, createdAt: 500 }), null, opts)[0]!;
    expect(before).toMatchObject({ learntToday: 0 });
  });

  it('seen: share of the trained positions with a move of mine learnt, whatever its recall', () => {
    expect(trainingSummary([rep], () => undefined, null, opts)[0]!.seen).toBe(0);
    const all = trainingSummary([rep], () => ({ due: 1_000, createdAt: 5_000, recall: 0.2 }), null, opts)[0]!;
    expect(all.seen).toBe(1);
    // Only the first position learnt: its share of the positions.
    const first = positions[0]!.fen;
    const one = trainingSummary([rep], (fen) => (fen === first ? { due: 99_000, createdAt: 5_000 } : undefined), null, opts)[0]!;
    expect(one.seen).toBeCloseTo(1 / positions.length);
  });

  it('a goal: new moves learnt and reviewed only in its positions', () => {
    // 1.e4 comes up in every game, the rest in fewer than 1 in 10 (1...c5 2.Nf3 rarer still).
    const reach = () => Object.fromEntries(positions.map((p) => [p.fen, p.path.length === 0 ? 1 : 0.05]));
    const goal = { ...opts, depth: 0.1 };
    const fresh = trainingSummary([rep], () => undefined, reach, goal)[0]!;
    expect(fresh).toMatchObject({ goalTotal: 1, goalLearnt: 0, unlearnt: 1, newMoves: 1 });
    expect(fresh.byGoal).toMatchObject({ '0': positions.length });
    // Everything learnt and due: the goal's position to review only (the deeper ones wait), nothing new.
    const due = trainingSummary([rep], () => ({ due: 1_000, createdAt: 500 }), reach, goal)[0]!;
    expect(due).toMatchObject({ due: 1, goalLearnt: 1, unlearnt: 0 });
    // Whole lines (goal 0): every position to review.
    expect(trainingSummary([rep], () => ({ due: 1_000, createdAt: 500 }), reach, { ...opts, depth: 0 })[0]!.due).toBe(positions.length);
  });

  it('an inactive repertoire takes no new moves', () => {
    expect(trainingSummary([{ ...rep, active: false }], () => undefined, null, opts)[0]!.newMoves).toBe(0);
  });
});
