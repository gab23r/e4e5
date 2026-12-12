import { describe, expect, it } from 'vitest';
import { playUci, Repertoire, START_FEN, type RepMove } from '@mansuba/core';
import { chapterLines, ordered, readingScript } from './readingScript';

/** The moves of lines (UCI from the start), as a repertoire of `color`; `main` marks main moves. */
function repOf(color: 'white' | 'black', lines: string[][], main: string[] = []): Repertoire {
  const moves = new Map<string, RepMove>();
  for (const line of lines) {
    let fen = START_FEN;
    for (const uci of line) {
      const p = playUci(fen, uci)!;
      const key = `${fen} ${uci}`;
      if (!moves.has(key)) moves.set(key, { fromFen: fen, toFen: p.toFen, uci, san: p.san, isMain: main.includes(`${fen} ${uci}`) ? true : null });
      fen = p.toFen;
    }
  }
  return new Repertoire(color, moves.values());
}
const sans = (line: RepMove[]) => line.map((m) => m.san).join(' ');

describe('reading script', () => {
  it('reads the main line, then each variation from the nearest branch back up, nested ones in turn', () => {
    // White: 1. e4 e5 2. Nf3 (2. Bc4) Nc6 3. Bb5, and 1... c5 2. Nf3.
    const rep = repOf('white', [
      ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1b5'],
      ['e2e4', 'e7e5', 'f1c4'],
      ['e2e4', 'c7c5', 'g1f3'],
    ]);
    const steps = readingScript(rep, START_FEN);
    expect(steps.map((s) => `${sans(s.line)}${s.say ? ` [${s.say.kind}]` : ''}${s.end ? ` <${s.end}>` : ''}`)).toEqual([
      ' [start]',
      'e4',
      'e4 e5 [theirChoice]',
      'e4 e5 Nf3 [myChoice]',
      'e4 e5 Nf3 Nc6',
      'e4 e5 Nf3 Nc6 Bb5 <main>',
      // Back to the nearest branch (White's 2. Bc4), then up to the first one (Black's 1... c5).
      'e4 e5 Bc4 [jump] <line>',
      'e4 c5 [jump]',
      'e4 c5 Nf3 <line>',
      'e4 c5 Nf3 [done]',
    ]);
    expect(steps[6]!.say).toMatchObject({ kind: 'jump', mine: true, instead: { san: 'Nf3' } });
    expect(steps[7]!.say).toMatchObject({ kind: 'jump', mine: false, instead: { san: 'e5' } });
  });

  it('follows the main move first, and stops a line reaching a position already read', () => {
    // 1. d4 Nf6 2. c4 e6 and 1. c4 e6 2. d4 Nf6 (the same position): main move 1. d4.
    const rep = repOf('white', [['d2d4', 'g8f6', 'c2c4', 'e7e6'], ['c2c4', 'e7e6', 'd2d4', 'g8f6']], [`${START_FEN} d2d4`]);
    const steps = readingScript(rep, START_FEN);
    const last = steps.filter((s) => s.say?.kind === 'transposition');
    expect(sans(steps[1]!.line)).toBe('d4');
    expect(last.map((s) => sans(s.line))).toEqual(['c4 e6 d4 Nf6']);
    expect(steps.at(-1)!.say?.kind).toBe('done');
  });
});

describe('chapter lines', () => {
  const label = (m: RepMove, i: number) => `${i % 2 === 0 ? `${i / 2 + 1}.` : `${(i + 1) / 2}…`}${m.san}`;
  it('names each line by its intersections and its last move, shortening what it shares with the one before', () => {
    // White: 1. e4 e5 2. Nf3 (2. Bc4) Nc6 3. Bb5, and 1... c5 2. Nf3.
    const rep = repOf('white', [
      ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1b5'],
      ['e2e4', 'e7e5', 'f1c4'],
      ['e2e4', 'c7c5', 'g1f3'],
    ]);
    const lines = chapterLines(rep, readingScript(rep, START_FEN), label);
    expect(lines.map((l) => l.full)).toEqual(['1…e5 2.Nf3 … 3.Bb5', '1…e5 2.Bc4', '1…c5 2.Nf3']);
    // 1... e5 2. Bc4 shares 1... e5 with the main line just before it: left out.
    expect(lines.map((l) => l.name)).toEqual(['1…e5 2.Nf3 … 3.Bb5', '… 2.Bc4', '1…c5 2.Nf3']);
    expect(lines[0]!.start).toBe(0);
  });

  it('leaves out the intersections shared with the line before, and keeps the end of a long name', () => {
    // Black: 1. d4 d5 2. c4 e6 3. Nc3 Nf6 4. Bg5 Be7 (4... Nbd7 5. cxd5 exd5) (4... c5 5. cxd5).
    const rep = repOf('black', [
      ['d2d4', 'd7d5', 'c2c4', 'e7e6', 'b1c3', 'g8f6', 'c1g5', 'f8e7'],
      ['d2d4', 'd7d5', 'c2c4', 'e7e6', 'b1c3', 'g8f6', 'c1g5', 'b8d7', 'c4d5', 'e6d5'],
      ['d2d4', 'd7d5', 'c2c4', 'e7e6', 'b1c3', 'g8f6', 'c1g5', 'c7c5', 'c4d5'],
    ]);
    const lines = chapterLines(rep, readingScript(rep, START_FEN), label);
    expect(lines.map((l) => l.full)).toEqual(['4…Be7', '4…Nbd7 … 5…exd5', '4…c5 5.cxd5']);
    const short = chapterLines(rep, readingScript(rep, START_FEN), label, 8);
    expect(short[1]!.name).toBe('… 5…exd5');
  });
});

describe('order of the opponent moves (most played at my level)', () => {
  // White: 1. e4 e5 (main, the PGN's first) / 1... c5; 1. d4 as my other move.
  const rep = repOf('white', [['e2e4', 'e7e5'], ['e2e4', 'c7c5'], ['d2d4']]);
  const afterE4 = playUci(START_FEN, 'e2e4')!.toFen;
  const reach = (uci: string, p: number) => [playUci(afterE4, uci)!.toFen, p] as const;
  const probs = Object.fromEntries([reach('c7c5', 0.6), reach('e7e5', 0.3)]);

  it('puts the opponent’s most played move first, mine stay in the PGN’s order', () => {
    expect(ordered(rep, afterE4).map((m) => m.san)).toEqual(['e5', 'c5']);
    expect(ordered(rep, afterE4, probs).map((m) => m.san)).toEqual(['c5', 'e5']);
    // My moves: not sorted, whatever the probabilities.
    const mine = Object.fromEntries([[playUci(START_FEN, 'd2d4')!.toFen, 0.9]]);
    expect(ordered(rep, START_FEN, mine).map((m) => m.san)).toEqual(['e4', 'd4']);
  });

  it('reads the most played reply first', () => {
    const steps = readingScript(rep, START_FEN, probs);
    expect(sans(steps[2]!.line)).toBe('e4 c5');
  });
});
