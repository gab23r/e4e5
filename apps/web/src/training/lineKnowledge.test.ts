import { describe, expect, it } from 'vitest';
import { playUci, Repertoire, START_FEN, type RepMove } from '@mansuba/core';
import { lineKnowledge } from './lineKnowledge';
import type { PositionCard } from './useTrainingSources';

/** A line (UCI from the start) as a repertoire of `color` and its moves. */
function lineOf(color: 'white' | 'black', ucis: string[]): { rep: Repertoire; path: RepMove[] } {
  const path: RepMove[] = [];
  let fen = START_FEN;
  for (const uci of ucis) {
    const p = playUci(fen, uci)!;
    path.push({ fromFen: fen, toFen: p.toFen, uci, san: p.san, isMain: null });
    fen = p.toFen;
  }
  return { rep: new Repertoire(color, path), path };
}
const card = (interval: number, complete = true): PositionCard => ({ recall: 0.9, due: 0, interval, lapses: 0, complete });

describe('line knowledge', () => {
  // White: 1. e4 e5 2. Nf3 Nc6 3. Bb5: my moves at plies 0, 2, 4.
  const { rep, path } = lineOf('white', ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1b5']);
  const cards = (byPly: Record<number, PositionCard>) => (fen: string) => {
    const i = path.findIndex((m) => m.fromFen === fen);
    return byPly[i];
  };

  it('counts my moves only, and nothing known without cards', () => {
    expect(lineKnowledge(path, rep, () => undefined)).toEqual({ mine: 3, learnt: 0, knownTo: -1, wellKnown: false });
  });

  it('knows the line up to the first move not learnt, holes after it counted as learnt', () => {
    expect(lineKnowledge(path, rep, cards({ 0: card(30), 4: card(30) }))).toEqual({ mine: 3, learnt: 2, knownTo: 0, wellKnown: false });
    // A position with one of my moves still to learn is not known.
    expect(lineKnowledge(path, rep, cards({ 0: card(30), 2: card(30, false) })).knownTo).toBe(0);
  });

  it('is well known when every move is learnt with a long interval', () => {
    expect(lineKnowledge(path, rep, cards({ 0: card(30), 2: card(30), 4: card(5) }))).toEqual({ mine: 3, learnt: 3, knownTo: 4, wellKnown: false });
    expect(lineKnowledge(path, rep, cards({ 0: card(30), 2: card(21), 4: card(40) })).wellKnown).toBe(true);
  });
});
