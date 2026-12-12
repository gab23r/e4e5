/**
 * The reading of a chapter with the coach (pages/Reading.tsx), written in advance as a script:
 * the main line to its end, then back to the nearest place where the tree branches (the last
 * intersection on the way: its next move), each variation read the same way (its own main line,
 * then its own variations, nearest first), until every move of the chapter has been shown. ◀ ▶ walk the script, so going back and forth always says the same thing.
 *
 * A move reaching a position already read (a transposition) is shown, then the reading goes on
 * with the next variation: nothing is read twice, and a cycle cannot loop.
 */
import type { Repertoire, RepMove } from '@mansuba/core';

/** What the coach says at a step (the words are chosen by the page). */
export type Say =
  | { kind: 'start' }
  /** One of my moves, other moves of mine possible here: read later. */
  | { kind: 'myChoice'; alts: RepMove[] }
  /** The opponent's move read first where it has several: the others later. */
  | { kind: 'theirChoice'; alts: RepMove[] }
  /** Back to an earlier position for another move: `instead` was read before. */
  | { kind: 'jump'; mine: boolean; instead: RepMove; big: boolean }
  /** The move reaches a position already read. */
  | { kind: 'transposition' }
  | { kind: 'done' };

export interface Step {
  /** The moves on the board, from the chapter's start (the last one: the move of this step). */
  line: RepMove[];
  say?: Say;
  /** The line read ends here: the main line, or a variation. */
  end?: 'main' | 'line';
}

/**
 * The moves of a position in their order: the main one (else the first), the others, the paused
 * ones last. `probs` (Paramètres › Ordre des coups adverses: the most played at my level): the
 * opponent's moves by how often they are reached at my level, most played first (equal ones in
 * the PGN's order); my moves keep the PGN's order.
 */
export function ordered(rep: Repertoire, fen: string, probs?: Record<string, number>): RepMove[] {
  const moves = rep.movesAt(fen);
  const active = moves.filter((m) => !m.paused);
  const main = active.find((m) => m.isMain) ?? active[0];
  const pgn = [...(main ? [main] : []), ...active.filter((m) => m !== main)];
  const byFreq = probs && pgn.length > 1 && !rep.isMyTurn(fen) ? [...pgn].sort((a, b) => (probs[b.toFen] ?? 0) - (probs[a.toFen] ?? 0)) : pgn;
  return [...byFreq, ...moves.filter((m) => m.paused)];
}

/** A variation is "big" from this share of the chapter's moves (and at least BIG_MIN moves). */
const BIG_SHARE = 0.25;
const BIG_MIN = 6;

export function readingScript(rep: Repertoire, root: string, probs?: Record<string, number>): Step[] {
  // Moves reachable from each position (each counted once): how big a variation is.
  const sizes = new Map<string, number>();
  const sizeOf = (fen: string): number => {
    const known = sizes.get(fen);
    if (known !== undefined) return known;
    const seen = new Set<string>([fen]);
    const stack = [fen];
    let n = 0;
    while (stack.length) {
      for (const m of rep.movesAt(stack.pop()!)) {
        n++;
        if (!seen.has(m.toFen)) seen.add(m.toFen), stack.push(m.toFen);
      }
    }
    sizes.set(fen, n);
    return n;
  };
  const total = sizeOf(root);

  const steps: Step[] = [{ line: [], say: { kind: 'start' } }];
  /** Positions already shown: reaching one again is a transposition. */
  const read = new Set<string>([root]);

  /** Reads from the end of `prefix`: its main line, then its variations, earliest first. */
  const readFrom = (prefix: RepMove[], main: boolean) => {
    let line = prefix;
    const branches: { at: number; main: RepMove; alts: RepMove[] }[] = [];
    for (;;) {
      const fen = line.at(-1)?.toFen ?? root;
      const [next, ...alts] = ordered(rep, fen, probs);
      if (!next) break;
      if (alts.length) branches.push({ at: line.length, main: next, alts });
      line = [...line, next];
      const transposed = read.has(next.toFen);
      read.add(next.toFen);
      const say: Say | undefined = transposed
        ? { kind: 'transposition' }
        : alts.length
          ? rep.isMyTurn(fen)
            ? { kind: 'myChoice', alts }
            : { kind: 'theirChoice', alts }
          : undefined;
      steps.push({ line, ...(say ? { say } : {}) });
      if (transposed) break;
    }
    // The end of this line (its last step: possibly the move announcing the variation).
    steps[steps.length - 1]!.end = main ? 'main' : 'line';
    // The nearest intersection first (the last one on the way), back up to the first.
    for (const b of [...branches].reverse()) {
      for (const alt of b.alts) {
        const at = [...line.slice(0, b.at), alt];
        const transposed = read.has(alt.toFen);
        read.add(alt.toFen);
        const big = sizeOf(alt.toFen) + 1 >= Math.max(BIG_MIN, BIG_SHARE * total);
        steps.push({ line: at, say: { kind: 'jump', mine: rep.isMyTurn(alt.fromFen), instead: b.main, big } });
        if (transposed) {
          steps.push({ line: at, say: { kind: 'transposition' }, end: 'line' });
          continue;
        }
        readFrom(at, false);
      }
    }
  };

  readFrom([], true);
  steps.push({ line: steps[steps.length - 1]!.line, say: { kind: 'done' } });
  return steps;
}

/** A line of the chapter, as read: from the step announcing it to the step ending it, and its names. */
export interface ChapterLine {
  /** Steps of the script: where it is announced (the chapter's start for the main line), where it ends. */
  start: number;
  end: number;
  /** Its moves, from the chapter's start to its end. */
  path: RepMove[];
  /** The moves naming it: the one played at each intersection, and the last one (index in `path`). */
  marks: number[];
  /** Its whole name, e.g. "2…b6 … 5.Nf3". */
  full: string;
  /** Its name in a list: what it shares with the line before as "…", at most `max` characters. */
  name: string;
}

/** "…": the moves between two intersections (one character). */
const GAP = '…';

/**
 * The lines of a chapter in reading order, each named by its intersections: the move played at
 * each position where the chapter has several moves, then the last move, with "…" for the moves
 * between them ("1.d4 d5 2.c4 … 3.Nc3 … 5…O-O"). In the list, what a line shares with the one
 * before (the same first intersections) is left out ("… 4…Nbd7 … 6…Nxd5"); a name still too long
 * keeps its end; equal names get a number.
 */
export function chapterLines(rep: Repertoire, steps: Step[], label: (m: RepMove, i: number) => string, max = 46): ChapterLine[] {
  const render = (path: RepMove[], marks: number[], from = 0) =>
    marks
      .slice(from)
      .map((i, k) => {
        const before = k === 0 ? (from > 0 ? marks[from - 1]! : -1) : marks[from + k - 1]!;
        return `${i > before + 1 && (k > 0 || from > 0) ? `${GAP} ` : ''}${label(path[i]!, i)}`;
      })
      .join(' ');
  const out: ChapterLine[] = [];
  const seen = new Map<string, number>();
  for (let s = 0; s < steps.length; s++) {
    const kind = steps[s]!.say?.kind;
    if (kind !== 'start' && kind !== 'jump') continue;
    let e = s;
    while (e < steps.length - 1 && !steps[e]!.end) e++;
    const path = steps[e]!.line;
    if (!path.length) continue;
    const marks = path.map((m, i) => (rep.movesAt(m.fromFen).length > 1 || i === path.length - 1 ? i : -1)).filter((i) => i >= 0);
    const full = render(path, marks);
    // What it shares with the line before: the same first marks, the same moves up to them.
    const prev = out.at(-1);
    let common = 0;
    if (prev) {
      while (
        common < marks.length - 1 &&
        common < prev.marks.length &&
        marks[common] === prev.marks[common] &&
        path.slice(0, marks[common]! + 1).every((m, k) => prev.path[k]?.uci === m.uci)
      )
        common++;
    }
    let name = common > 0 ? `${GAP} ${render(path, marks, common).replace(/^… /, '')}` : full;
    // Still too long: its end.
    for (let from = Math.max(common, 1); name.length > max && from < marks.length; from++) name = `${GAP} ${render(path, marks, from).replace(/^… /, '')}`;
    const n = (seen.get(name) ?? 0) + 1;
    seen.set(name, n);
    out.push({ start: s, end: e, path, marks, full, name: n > 1 ? `${name} (${n})` : name });
  }
  return out;
}
