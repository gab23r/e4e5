/**
 * The searches at my level that took long (the first moves of the game: many positions to read),
 * kept on this device until the statistics change: a few seconds once, then at once.
 *
 * In localStorage, one entry per position, side and settings (a few KB each: only the long
 * searches are kept, a few dozen positions). The key holds the statistics' build and the version of
 * the search: new statistics or another search, the old entries are dropped.
 */
import type { Color, FullMove } from '@mansuba/core';

/** Change when the search's results change (its options, its model). */
const VERSION = 1;
const PREFIX = 'kept-search:';
/** A search reading fewer positions is quick enough to run again. */
export const KEEP_FROM_NODES = 20_000;
/** Moves of a line kept (the table shows the first ones). */
const LINE_KEPT = 16;

let swept = false;
/** Drops the entries of other statistics or another version of the search. */
function sweep(current: string) {
  if (swept) return;
  swept = true;
  for (let i = localStorage.length - 1; i >= 0; i--) {
    const key = localStorage.key(i);
    if (key?.startsWith(PREFIX) && !key.startsWith(current)) localStorage.removeItem(key);
  }
}

export function keptSearch(build: string, speeds: string[], ratings: number[], color: Color, fen: string) {
  const base = `${PREFIX}${VERSION}:${build}:`;
  const key = `${base}${speeds.join(',')}:${ratings.join(',')}:${color}:${fen}`;
  sweep(base);
  return {
    get(): FullMove[] | null {
      try {
        const v = localStorage.getItem(key);
        return v ? (JSON.parse(v) as FullMove[]) : null;
      } catch {
        return null;
      }
    },
    set(moves: FullMove[]) {
      const value = JSON.stringify(moves.map((m) => ({ ...m, line: m.line.slice(0, LINE_KEPT) })));
      try {
        localStorage.setItem(key, value);
      } catch {
        // Full: the kept searches make room (they come back as they are asked again).
        for (let i = localStorage.length - 1; i >= 0; i--) {
          const k = localStorage.key(i);
          if (k?.startsWith(PREFIX)) localStorage.removeItem(k);
        }
        try {
          localStorage.setItem(key, value);
        } catch {
          // Still no room: not kept.
        }
      }
    },
  };
}
