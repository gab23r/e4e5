import { describe, expect, it } from 'vitest';
import { totalsFromStored, fullSearch, playUci, START_FEN, type ExplorerResponse } from '../src/index.js';

const after = (...ucis: string[]) => ucis.reduce((fen, u) => playUci(fen, u)!.toFen, START_FEN);
const move = (uci: string, san: string, white: number, draws: number, black: number) => ({ uci, san, white, draws, black });
const pos = (moves: ReturnType<typeof move>[]): ExplorerResponse =>
  ({ white: moves.reduce((n, m) => n + m.white, 0), draws: moves.reduce((n, m) => n + m.draws, 0), black: moves.reduce((n, m) => n + m.black, 0), moves }) as unknown as ExplorerResponse;

// White: 1. e4 (1... e5 60 %, 1... c5 40 %), then 2. Nf3 / 2. d4 after each.
const db = new Map<string, ExplorerResponse>([
  [START_FEN, pos([move('e2e4', 'e4', 500, 200, 300), move('d2d4', 'd4', 400, 300, 300)])],
  [after('e2e4'), pos([move('e7e5', 'e5', 300, 120, 180), move('c7c5', 'c5', 180, 80, 140)])],
  [after('e2e4', 'e7e5'), pos([move('g1f3', 'Nf3', 200, 60, 80), move('d2d4', 'd4', 90, 50, 120)])],
  [after('e2e4', 'c7c5'), pos([move('g1f3', 'Nf3', 90, 40, 110), move('b1c3', 'Nc3', 80, 30, 50)])],
]);
const stored = async (fens: string[]) => new Map(fens.flatMap((f) => (db.has(f) ? [[f, { data: db.get(f)!, exact: true }] as const] : [])));

describe('full search (to the end of the statistics, each position once)', () => {
  it('gives a move exactly the average of what follows it, wherever the analysis starts', async () => {
    const fromStart = await fullSearch(totalsFromStored(stored), START_FEN, 'white');
    const e4 = fromStart.moves.find((m) => m.uci === 'e2e4')!;
    // From the position after 1. e4 (Black to play): my value after each reply.
    const afterE4 = await fullSearch(totalsFromStored(stored), after('e2e4'), 'white');
    const e5 = afterE4.moves.find((m) => m.uci === 'e7e5')!;
    const c5 = afterE4.moves.find((m) => m.uci === 'c7c5')!;
    expect(e4.score).toBeCloseTo(0.6 * e5.score + 0.4 * c5.score, 10);
    expect(e4.line.map((m) => m.san)).toEqual(['e4', 'e5', 'Nf3']);
  });

  it('finds my best move surely for the next moves, then less and less', async () => {
    // No sure move, then halves: my first move after the root is found half the time.
    const options = { sure: 0, decay: 0.5 };
    const e5 = (await fullSearch(totalsFromStored(stored), after('e2e4'), 'white', options)).moves.find((m) => m.uci === 'e7e5')!;
    const afterE5 = await fullSearch(totalsFromStored(stored), after('e2e4', 'e7e5'), 'white', options);
    const own = (290 + 110 / 2 + 50 * 0.5) / (600 + 50);
    expect(e5.score).toBeCloseTo(0.5 * afterE5.moves[0]!.score + 0.5 * own, 10);
    // Within the sure moves (the default): the opponent's move is worth my best answer.
    const sure = (await fullSearch(totalsFromStored(stored), after('e2e4'), 'white')).moves.find((m) => m.uci === 'e7e5')!;
    const best = (await fullSearch(totalsFromStored(stored), after('e2e4', 'e7e5'), 'white')).moves[0]!;
    expect(sure.score).toBeCloseTo(best.score, 10);
  });

  it('does not read what weighs too little in the value', async () => {
    // 1... c5 (40 %) weighs under 0.5: its position is not read, 2. Nf3 / Nc3 not looked at.
    const report = await fullSearch(totalsFromStored(stored), START_FEN, 'white', { minWeight: 0.5 });
    const e4 = report.moves.find((m) => m.uci === 'e2e4')!;
    // Read: the start, 1. e4, 1. d4, 1. e4 e5 and the two moves after it, not 1. e4 c5.
    expect(report.nodes).toBe(6);
    expect(e4.line.map((m) => m.san)).toEqual(['e4', 'e5', 'Nf3']);
  });

  it('stops at the node budget and says so', async () => {
    const report = await fullSearch(totalsFromStored(stored), START_FEN, 'white', { maxNodes: 2 });
    expect(report.truncated).toBe(true);
    expect(report.nodes).toBe(2);
  });
});
