import { describe, expect, it } from 'vitest';
import type { RepertoireDetail } from './api';
import { lineProgress, linesToStudy, mostLikelyUnread, todaysLines } from './newLine';

// Positions: White to move in "w…" FENs, Black in "b…" ones (the side is the second field).
const W = (x: string) => `${x} w`;
const B = (x: string) => `${x} b`;
const move = (id: number, chapterId: string, fromFen: string, toFen: string, paused = false) =>
  ({ id, chapterId, fromFen, toFen, uci: `m${id}`, san: 'e4', paused }) as unknown as RepertoireDetail['moves'][number];
const rep = (id: string, color: 'white' | 'black', chapters: { id: string; active: boolean }[], moves: RepertoireDetail['moves']) =>
  ({ id, color, chapters, moves }) as unknown as RepertoireDetail;

describe('the new line to study today', () => {
  // White: 1.e4 (mine, always), then 1…d5 (35%) or 1…c5 (45%); a paused chapter reached 90%.
  const white = rep('w', 'white', [{ id: 'c1', active: true }, { id: 'c2', active: false }], [
    move(1, 'c1', W('start'), B('e4'), false),
    move(2, 'c1', B('e4'), W('d5')),
    move(3, 'c1', B('e4'), W('c5')),
    move(4, 'c2', W('start'), B('d4')),
  ]);
  const reach = { white: { [B('e4')]: 1, [W('d5')]: 0.35, [W('c5')]: 0.45, [B('d4')]: 0.9 }, black: {} };
  const at = (color: 'white' | 'black') => reach[color];

  it('my first move: how often the opponent’s most frequent reply comes, not 100%', () => {
    const best = mostLikelyUnread([white], at, () => []);
    expect(best?.move.id).toBe(1);
    expect(best?.reply?.id).toBe(3);
    expect(best?.p).toBe(0.45);
  });
  it('an opponent’s move first: its own frequency; the moves read and the paused ones left out', () => {
    const best = mostLikelyUnread([white], at, () => [1, 3]);
    expect(best?.move.id).toBe(2);
    expect(best?.reply).toBeUndefined();
    expect(best?.p).toBe(0.35);
  });
  it('is null without statistics or with everything read', () => {
    expect(mostLikelyUnread([white], () => undefined, () => [])).toBeNull();
    expect(mostLikelyUnread([white], at, () => [1, 2, 3])).toBeNull();
  });
  it('three lines at most, the best of each chapter, most frequent first', () => {
    const many = rep('m', 'white', [{ id: 'a', active: true }, { id: 'b', active: true }, { id: 'c', active: true }, { id: 'd', active: true }, { id: 'e', active: false }], [
      move(10, 'a', B('x'), W('a1')),
      move(11, 'a', B('x'), W('a2')),
      move(12, 'b', B('x'), W('b1')),
      move(13, 'c', B('x'), W('c1')),
      move(14, 'd', B('x'), W('d1')),
      move(15, 'e', B('x'), W('e1')),
    ]);
    const probs = { white: { [W('a1')]: 0.5, [W('a2')]: 0.4, [W('b1')]: 0.1, [W('c1')]: 0.3, [W('d1')]: 0.2, [W('e1')]: 0.9 }, black: {} };
    const lines = linesToStudy([many], (c) => probs[c], () => []);
    expect(lines.map((l) => l.move.id)).toEqual([10, 13, 14]); // one per chapter; e is paused
  });
  it('a line put aside: its moves are not offered again, the variations from it still are', () => {
    // 1.e4 1…c5 put aside: 1…d5 (after 1.e4) comes instead.
    expect(mostLikelyUnread([white], at, () => [], new Set([1, 3]))?.move.id).toBe(2);
    expect(mostLikelyUnread([white], at, () => [], new Set([1, 2, 3]))).toBeNull();
  });
  it('the progress of a line: its moves read to its end along the main moves', () => {
    const line = rep('l', 'white', [{ id: 'c', active: true }], [
      { ...move(1, 'c', W('s'), B('a')), isMain: true },
      { ...move(2, 'c', B('a'), W('b')), isMain: true },
      move(3, 'c', B('a'), W('x')),
      { ...move(4, 'c', W('b'), B('c')), isMain: true },
    ] as RepertoireDetail['moves']);
    const first = line.moves[0]!;
    expect(lineProgress(line, first, [])).toBe(0);
    expect(lineProgress(line, first, [1, 2])).toBeCloseTo(2 / 3); // 1, 2, 4 (3 is not the main move)
    expect(lineProgress(line, first, [1, 2, 4])).toBe(1);
  });
  it('today’s lines: kept for the day, finished or not; the missing ones taken from the candidates', () => {
    const candidates = linesToStudy([white], at, () => [], Infinity);
    const first = todaysLines([white], null, 10, candidates);
    expect(first.lines.map((l) => l.move.id)).toEqual([1]);
    // Read since (no longer a candidate): kept the same day, gone the next one.
    expect(todaysLines([white], { day: 10, lines: first.chosen }, 10, []).lines.map((l) => l.move.id)).toEqual([1]);
    expect(todaysLines([white], { day: 10, lines: first.chosen }, 11, []).lines).toEqual([]);
  });
  it('chapters sharing their start (1.e4 c5 in each): offered from their own moves, a move read in one counts in all', () => {
    // Black: chapters "Fc4" and "fermée", both 1.e4 c5, then 2.Bc4 (20%) / 2.Nc3 (15%).
    const shared = (id: number, chapterId: string, from: string, to: string, uci: string) =>
      ({ id, chapterId, fromFen: from, toFen: to, uci, san: uci, paused: false }) as unknown as RepertoireDetail['moves'][number];
    const sicilian = rep('s', 'black', [{ id: 'fc4', active: true }, { id: 'closed', active: true }], [
      shared(1, 'fc4', W('start'), B('e4'), 'e2e4'),
      shared(2, 'fc4', B('e4'), W('c5'), 'c7c5'),
      shared(3, 'fc4', W('c5'), B('bc4'), 'f1c4'),
      shared(4, 'closed', W('start'), B('e4'), 'e2e4'),
      shared(5, 'closed', B('e4'), W('c5'), 'c7c5'),
      shared(6, 'closed', W('c5'), B('nc3'), 'b1c3'),
    ]);
    const probs = { white: {}, black: { [B('e4')]: 0.6, [W('c5')]: 0.6, [B('bc4')]: 0.2, [B('nc3')]: 0.15 } };
    const lines = linesToStudy([sicilian], (c) => probs[c], () => [], Infinity);
    expect(lines.map((l) => [l.move.id, l.p])).toEqual([[3, 0.2], [6, 0.15]]); // not 60% each (1.e4)
    // The Fc4 chapter read (1.e4 c5 2.Bc4 there): its 1.e4 and 1…c5 count as read in "fermée" too.
    expect(lineProgress(sicilian, sicilian.moves[3]!, [1, 2, 3])).toBeCloseTo(2 / 3);
  });
});
