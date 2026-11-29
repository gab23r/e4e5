/**
 * The reading of a chapter with the coach (pages/Reading.tsx), written in advance as a script:
 * the main line to its end, then back to the first place where the tree branches, each variation
 * read the same way (its own main line, then its own variations), until every move of the chapter
 * has been shown. ◀ ▶ walk the script, so going back and forth always says the same thing.
 *
 * A move reaching a position already read (a transposition) is shown, then the reading goes on
 * with the next variation: nothing is read twice, and a cycle cannot loop.
 */
import type { Repertoire, RepMove } from '@e4e5/core';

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

/** The moves of a position, main first (the main one, else the first given). */
export function ordered(rep: Repertoire, fen: string): RepMove[] {
  const moves = rep.movesAt(fen);
  const main = moves.find((m) => m.isMain) ?? moves[0];
  return main ? [main, ...moves.filter((m) => m !== main)] : [];
}

/** A variation is "big" from this share of the chapter's moves (and at least BIG_MIN moves). */
const BIG_SHARE = 0.25;
const BIG_MIN = 6;

export function readingScript(rep: Repertoire, root: string): Step[] {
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
      const [next, ...alts] = ordered(rep, fen);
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
    for (const b of branches) {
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
