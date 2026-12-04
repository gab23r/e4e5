import { describe, expect, it } from 'vitest';
import type { RepertoireDetail } from './api';
import { linesToStudy, mostLikelyUnread } from './newLine';

// Positions: White to move in "w…" FENs, Black in "b…" ones (the side is the second field).
const W = (x: string) => `${x} w`;
const B = (x: string) => `${x} b`;
const move = (id: number, chapterId: string, fromFen: string, toFen: string, paused = false) =>
  ({ id, chapterId, fromFen, toFen, uci: 'e2e4', san: 'e4', paused }) as unknown as RepertoireDetail['moves'][number];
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
});
