import type { EngineLine } from '@mansuba/core';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getEngine, stopEngine } from './stockfish';

const DEPTH = 22;
/** The quick first pass finding the best move, before the moves of the table are evaluated. */
const FIRST_DEPTH = 14;
/** Engine lines are shown at most this often: each update re-renders the page around the board. */
const FLUSH_MS = 200;

/**
 * Live analysis of `fen` while `enabled`: best lines (by multipv) and current depth.
 *
 * With `candidates` (the moves at the top of the statistics table): a quick search finds the best
 * move, then the candidates and that best move are searched together (Stockfish `searchmoves`, one
 * line each), so each gets its own evaluation (`byMove`). The first line is still the best one.
 */
export function useEngine(fen: string, enabled: boolean, multipv = 3, candidates?: string[]) {
  const [lines, setLines] = useState<EngineLine[]>([]);
  // The evaluation of each move searched in this position, kept across the searches (the deepest
  // one): showing other moves restarts the search without losing the ones already evaluated.
  const [evals, setEvals] = useState<{ fen: string; byMove: Map<string, EngineLine> }>({ fen, byMove: new Map() });
  // The search restarts when the set of candidates changes, not their order.
  const key = candidates ? [...new Set(candidates)].sort().join(' ') : null;
  // App in the background: no search (it would take a core, the phone heating, for nothing).
  const [visible, setVisible] = useState(() => typeof document === 'undefined' || document.visibilityState !== 'hidden');
  useEffect(() => {
    const onChange = () => setVisible(document.visibilityState !== 'hidden');
    document.addEventListener('visibilitychange', onChange);
    return () => document.removeEventListener('visibilitychange', onChange);
  }, []);
  /** The search last started: back from the background, the same one goes on without clearing its lines. */
  const lastSearch = useRef<string | null>(null);

  useEffect(() => {
    const search = `${fen}|${enabled}|${multipv}|${key}`;
    const resumed = lastSearch.current === search;
    lastSearch.current = search;
    if (!resumed) setLines([]);
    if (!enabled || !visible) {
      stopEngine();
      return;
    }
    let alive = true;
    let buffered: EngineLine[] = [];
    let timer: ReturnType<typeof setTimeout> | undefined;
    const flush = () => {
      timer = undefined;
      const batch = buffered;
      buffered = [];
      if (!alive || !batch.length) return;
      setEvals((old) => {
        const byMove = new Map(old.fen === fen ? old.byMove : []);
        for (const line of batch) {
          const uci = line.pv[0]?.uci;
          const had = uci && byMove.get(uci);
          if (uci && (!had || line.depth >= had.depth)) byMove.set(uci, line);
        }
        return { fen, byMove };
      });
      setLines((old) => {
        const next = [...old];
        for (const line of batch) {
          // Resumed: the lines found before the pause stay until the new search gets as deep.
          const had = next[line.multipv - 1];
          if (!(resumed && had && had.depth > line.depth)) next[line.multipv - 1] = line; // one slot per line
        }
        return next;
      });
    };
    const onLine = (line: EngineLine) => {
      if (!alive) return;
      buffered.push(line);
      timer ??= setTimeout(flush, FLUSH_MS);
    };
    if (key === null || key === '') {
      void getEngine().analyse({ fen, multipv, depth: DEPTH, onLine });
    } else {
      let best: string | undefined;
      void getEngine().analyse({
        fen,
        multipv: 1,
        depth: FIRST_DEPTH,
        onLine: (line) => {
          best = line.pv[0]?.uci ?? best;
          onLine(line);
        },
        onDone: () => {
          if (!alive) return;
          const moves = [...new Set([...key.split(' '), ...(best ? [best] : [])])];
          void getEngine().analyse({ fen, multipv: moves.length, depth: DEPTH, searchmoves: moves, onLine });
        },
      });
    }
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [fen, enabled, multipv, key, visible]);

  // Leaving the page: the search would otherwise run on to its depth, taking a core.
  useEffect(() => stopEngine, []);

  // Lines from a shallower depth than the best one are outdated.
  const best = lines[0]?.depth ?? 0;
  const shown = lines.filter((l): l is EngineLine => !!l && l.depth >= best - 1);
  const byMove = useMemo(() => (evals.fen === fen ? evals.byMove : new Map<string, EngineLine>()), [evals, fen]);
  return { lines: shown, byMove, depth: best, maxDepth: DEPTH };
}

/**
 * Stockfish for the statistics table (Éval column): the moves the table shows (told by `onShown`,
 * kept with their position so a previous position's moves are never searched) and its best move
 * are evaluated; before the table tells them (statistics off), a usual search (3 lines). The table's
 * moves never depend on Stockfish (listedMoves): only Stockfish follows the table.
 */
export function useTableEngine(fen: string, enabled: boolean) {
  const [shown, setShown] = useState<{ fen: string; ucis: string[] } | null>(null);
  const engine = useEngine(fen, enabled, 3, shown?.fen === fen ? shown.ucis : undefined);
  const onShown = useCallback((ucis: string[]) => setShown({ fen, ucis }), [fen]);
  return { ...engine, onShown };
}
