import { describe, expect, it } from 'vitest';
import { playUci, Repertoire, START_FEN, type RepMove } from '@e4e5/core';
import { readingScript } from './readingScript';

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
  it('reads the main line, then each variation from the earliest branch, nested ones in turn', () => {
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
      // Back to the first branch (Black's 1... c5), then White's 2. Bc4.
      'e4 c5 [jump]',
      'e4 c5 Nf3 <line>',
      'e4 e5 Bc4 [jump] <line>',
      'e4 e5 Bc4 [done]',
    ]);
    const jump = steps[6]!.say;
    expect(jump).toMatchObject({ kind: 'jump', mine: false, instead: { san: 'e5' } });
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
