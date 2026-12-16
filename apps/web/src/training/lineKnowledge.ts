import type { Repertoire, RepMove } from '@mansuba/core';
import { MATURE_DAYS } from './common';
import type { PositionCard } from './useTrainingSources';

/** How well I know a line of a chapter: my moves along it, learnt or not. */
export interface LineKnowledge {
  /** My moves in the line (the positions where it is my turn). */
  mine: number;
  /** Those learnt (every move of mine in the position has a card). */
  learnt: number;
  /** Index in the path of my last move known without a gap from the line's start; -1: the first is not. */
  knownTo: number;
  /** Every move of mine learnt, and well known (next review in MATURE_DAYS or more). */
  wellKnown: boolean;
}

/**
 * My moves along `path` (a chapter line from its start), each looked up by its position's card: how
 * many are learnt, how far the line is known from its start (up to the first move not learnt), and
 * whether it is well known all along.
 */
export function lineKnowledge(path: readonly RepMove[], rep: Repertoire, card: (fen: string) => PositionCard | undefined): LineKnowledge {
  let mine = 0;
  let learnt = 0;
  let knownTo = -1;
  let gap = false;
  let mature = true;
  path.forEach((m, i) => {
    if (!rep.isMyTurn(m.fromFen)) return;
    mine++;
    const c = card(m.fromFen);
    if (c?.complete) {
      learnt++;
      if (!gap) knownTo = i;
      if (c.interval < MATURE_DAYS) mature = false;
    } else {
      gap = true;
      mature = false;
    }
  });
  return { mine, learnt, knownTo, wellKnown: mine > 0 && learnt === mine && mature };
}
