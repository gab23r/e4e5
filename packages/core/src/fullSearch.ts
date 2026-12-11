/**
 * The value of each position at my level (prototype, to replace the depth-limited search of
 * bestMoves): expectimax over the explorer statistics, every position computed once and kept
 * (memo):
 * - my turn: I find my best move (of those played often enough, `minGames`) with a probability p,
 *   otherwise I play as an average player of my level (the position's own score):
 *   p · best + (1 − p) · own. p is 1 for my next `sure` moves (a line, a trap, can be learnt that
 *   far), then halves (`decay`) at each move further: the best of noisy win rates does not add up
 *   to an optimistic value far away, and what lies deep weighs little. Two analyses one move
 *   apart see the same moves with p = 1: their scores agree, but for the far end of the lines;
 * - opponent's turn: the average over its replies, weighted by how often each is played (the
 *   replies too rare to be listed: the position's own score);
 * - a position without statistics (too rare to be stored): the score of the move leading there.
 *
 * Scores are shrunk towards their position's score with `prior` pseudo-games (taking the best of
 * noisy win rates otherwise favours moves with few games). A position's own score is shrunk
 * towards 1/2, whatever the path to it, so that its value is the same from every move order.
 *
 * The statistics are read by batches (`read`), breadth first, as long as what a position can
 * weigh in the root's value (its reach × the p's of my moves on the way) is at least `minWeight`:
 * past it, a move counts its own score (near the start, where the sure moves reach far, this cut
 * moves the scores by a point or two). At most
 * `maxNodes` positions (`truncated`).
 *
 * Speed: positions are chessops positions keyed by their Zobrist key (no FEN written or parsed on
 * the way), and the SAN is written only for the moves shown.
 */
import { parseUci } from 'chessops';
import { normalizeMove, type Position } from 'chessops/chess';
import { makeSan } from 'chessops/san';
import { totalGames } from './explorer.js';
import { fenKey, positionFromFen, turnOf, type Color } from './position.js';
import type { PositionTotals } from './statsCodec.js';
import type { StoredStats } from './suggest.js';
import { zobrist } from './zobrist.js';

/** Reads the counts of some positions (null: not in the statistics), in their order. */
export type TotalsReader = (positions: { key: bigint; pos: Position }[]) => Promise<(PositionTotals | null)[]>;

/** A reader over statistics asked by position key (FEN): the remote backend, tests. */
export function totalsFromStored(stored: StoredStats): TotalsReader {
  return async (positions) => {
    const fens = positions.map((p) => fenKey(p.pos));
    const found = await stored(fens);
    return fens.map((f) => found.get(f)?.data ?? null);
  };
}

export interface FullSearchOptions {
  /** A move of mine played in fewer games is not one I would choose. */
  minGames?: number;
  /** Pseudo-games at the position's score added to each move's games (shrinkage). */
  prior?: number;
  /** My next moves where I surely find my best move (p = 1). */
  sure?: number;
  /** Past them, p is multiplied by this at each move of mine. */
  decay?: number;
  /** A position weighing less than this in the root's value is not read (its move's own score). */
  minWeight?: number;
  /** Safety: positions read at most. */
  maxNodes?: number;
  /** Positions read per batch. */
  batch?: number;
}

export interface FullMove {
  uci: string;
  san: string;
  games: number;
  /** Its own score in the explorer, from my side. */
  direct: number;
  /** Its value: my expected score going on with my best moves to the end of the statistics. */
  score: number;
  /** The expected line: the move, then the most played reply, my best move, … */
  line: { uci: string; san: string }[];
}

export interface FullSearchReport {
  moves: FullMove[];
  /** Positions read. */
  nodes: number;
  /** The node budget was hit: the deepest lines are cut. */
  truncated: boolean;
}

const DEFAULTS: Required<FullSearchOptions> = { minGames: 30, prior: 50, sure: 5, decay: 0.5, minWeight: 0.005, maxNodes: 50_000, batch: 400 };

type Totals = PositionTotals;
type TotalsMove = Totals['moves'][number];

function scoreOf(r: { white: number; draws: number; black: number }, color: Color, towards: number, prior: number): number {
  const n = totalGames(r);
  const mine = color === 'white' ? r.white : r.black;
  return (mine + r.draws / 2 + prior * towards) / (n + prior);
}

/** The position after a UCI move (e1g1 castling accepted), null if illegal. */
function after(pos: Position, uci: string): Position | null {
  const parsed = parseUci(uci);
  if (!parsed) return null;
  const move = normalizeMove(pos, parsed);
  if (!pos.isLegal(move)) return null;
  const next = pos.clone();
  next.play(move);
  return next;
}

export async function fullSearch(read: TotalsReader, rootFen: string, color: Color = turnOf(rootFen), options: FullSearchOptions = {}): Promise<FullSearchReport> {
  const o = { ...DEFAULTS, ...Object.fromEntries(Object.entries(options).filter(([, v]) => v !== undefined)) } as Required<FullSearchOptions>;
  const root = positionFromFen(rootFen);
  const rootKey = zobrist(root);

  /** The chance I find my best move at my k-th move after the root (the root's: I choose it). */
  const pAt = (k: number) => (k <= o.sure ? 1 : o.decay ** (k - o.sure));
  /** My move at `ply` half-moves from the root is my k-th after it: k = ⌈ply / 2⌉. */
  const pAtPly = (ply: number) => (ply === 0 ? 1 : pAt(Math.ceil(ply / 2)));

  type Node = { mine: boolean; totals: Totals | null; children: Map<string, bigint> };
  /** The moves followed from a position: my moves played often enough, every reply of the opponent. */
  const followed = (n: Node) => n.totals!.moves.filter((m) => totalGames(m) >= (n.mine ? o.minGames : 1));

  // 1. The positions that weigh enough in the root's value, breadth first, by batches.
  const nodes = new Map<bigint, Node>();
  type Pending = { pos: Position; weight: number };
  let frontier = new Map<bigint, Pending>([[rootKey, { pos: root, weight: 1 }]]);
  let truncated = false;
  for (let ply = 0; frontier.size; ply++) {
    const room = o.maxNodes - nodes.size;
    const level = [...frontier].sort((a, b) => b[1].weight - a[1].weight);
    if (level.length > room) {
      truncated = true;
      level.length = Math.max(0, room);
    }
    if (!level.length) break;
    const next = new Map<bigint, Pending>();
    for (let i = 0; i < level.length; i += o.batch) {
      const part = level.slice(i, i + o.batch);
      const found = await read(part.map(([key, { pos }]) => ({ key, pos })));
      part.forEach(([key, { pos, weight }], j) => {
        const t = found[j];
        const totals = t && totalGames(t) > 0 ? t : null;
        const node: Node = { mine: pos.turn === color, totals, children: new Map() };
        nodes.set(key, node);
        if (!totals) return;
        // My moves: each weighs as much as finding it (the root's: all of it, I choose there);
        // the opponent's replies: their share.
        const total = totalGames(totals);
        const myP = pAtPly(ply);
        for (const m of followed(node)) {
          const w = weight * (node.mine ? myP : totalGames(m) / total);
          // Below the weight (past the root), the move counts its own score: not even played.
          if (w < o.minWeight && key !== rootKey) continue;
          const child = after(pos, m.uci);
          if (!child) continue;
          const childKey = zobrist(child);
          node.children.set(m.uci, childKey);
          if (w < o.minWeight || nodes.has(childKey)) continue;
          if (w > (next.get(childKey)?.weight ?? 0)) next.set(childKey, { pos: child, weight: w });
        }
      });
    }
    frontier = next;
  }

  // 2. The values, each position once (memo), from the end of the statistics back up.
  type Value = { score: number; line: string[] }; // line: UCI moves
  const memo = new Map<string, Value | null>(); // by position and distance from the root
  const inProgress = new Set<bigint>();
  /** The value of a position (null: no statistics, the caller keeps the move's own score). */
  const valueOf = (key: bigint, ply: number): Value | null => {
    const id = `${key} ${ply}`;
    if (memo.has(id)) return memo.get(id)!;
    const node = nodes.get(key);
    // Not read (past the budget), or a cycle (a repetition): the move's own score.
    if (!node?.totals || inProgress.has(key)) return null;
    inProgress.add(key);
    const totals = node.totals;
    const own = scoreOf(totals, color, 0.5, o.prior);
    const through = (m: TotalsMove): Value => {
      const to = node.children.get(m.uci);
      const deeper = to !== undefined ? valueOf(to, ply + 1) : null;
      return deeper ? { score: deeper.score, line: [m.uci, ...deeper.line] } : { score: scoreOf(m, color, own, o.prior), line: [m.uci] };
    };
    let value: Value | null;
    if (node.mine) {
      let best: Value | null = null;
      for (const m of followed(node)) {
        const v = through(m);
        if (!best || v.score > best.score) best = v;
      }
      const p = pAtPly(ply);
      value = best && { score: p * best.score + (1 - p) * own, line: best.line };
    } else {
      const total = totalGames(totals);
      let score = 0;
      let seen = 0;
      let likely: { share: number; line: string[] } | null = null;
      for (const r of followed(node)) {
        const share = totalGames(r) / total;
        seen += share;
        const v = through(r);
        score += share * v.score;
        if (!likely || share > likely.share) likely = { share, line: v.line };
      }
      score += Math.max(0, 1 - seen) * own;
      value = { score, line: likely?.line ?? [] };
    }
    inProgress.delete(key);
    memo.set(id, value);
    return value;
  };

  // 3. The moves of the root: mine (each one's value), or the opponent's (my value after each).
  const rootNode = nodes.get(rootKey);
  if (!rootNode?.totals) return { moves: [], nodes: nodes.size, truncated };
  const own = scoreOf(rootNode.totals, color, 0.5, o.prior);
  /** The SAN of a line from the root (stops at an illegal move). */
  const sans = (ucis: string[]) => {
    const pos = root.clone();
    const out: { uci: string; san: string }[] = [];
    for (const uci of ucis) {
      const parsed = parseUci(uci);
      const move = parsed && normalizeMove(pos, parsed);
      if (!move || !pos.isLegal(move)) break;
      out.push({ uci, san: makeSan(pos, move) });
      pos.play(move);
    }
    return out;
  };
  const moves = rootNode.totals.moves
    .filter((m) => totalGames(m) > 0)
    .map((m) => {
      const to = rootNode.children.get(m.uci);
      const deeper = to !== undefined ? valueOf(to, 1) : null;
      const line = sans([m.uci, ...(deeper?.line ?? [])]);
      return {
        uci: m.uci,
        san: line[0]?.san ?? m.uci,
        games: totalGames(m),
        direct: scoreOf(m, color, 0, 0),
        score: deeper?.score ?? scoreOf(m, color, own, o.prior),
        line,
      };
    })
    .filter((m) => m.line.length > 0)
    .sort((a, b) => b.score - a.score);
  return { moves, nodes: nodes.size, truncated };
}
