import type { StoredMove } from './api';

/**
 * The progress of the reading with the coach (pages/Reading.tsx), on the device, per repertoire:
 * the moves read (their ids: a move shown on the board during the reading), the last line read in
 * each chapter and the last chapter, to go on where the reading was left; the share read, kept for
 * the list of repertoires (which has not the moves).
 */
interface RepertoireReading {
  read: number[];
  /** Per chapter: the last line read (UCI, from the chapter's start). */
  lines: Record<string, string>;
  chapter?: string;
  /** Share of the moves read (0-1), as last computed. */
  share?: number;
}

const KEY = 'readingProgress';

function load(): Record<string, RepertoireReading> {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, RepertoireReading>;
  } catch {
    return {};
  }
}

function save(all: Record<string, RepertoireReading>) {
  try {
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch {
    // Full or unavailable: the progress is not kept.
  }
}

export function readingOf(repertoireId: string): RepertoireReading {
  return load()[repertoireId] ?? { read: [], lines: {} };
}

/** Share of the moves read, among `moves` (a repertoire or one of its chapters). */
export function shareRead(reading: RepertoireReading, moves: StoredMove[]): number {
  if (!moves.length) return 0;
  const read = new Set(reading.read);
  return moves.filter((m) => read.has(m.id)).length / moves.length;
}

/** A step of the reading shown: its moves are read, it is where the reading goes on. */
export function markRead(repertoireId: string, moves: StoredMove[], chapterId: string, line: StoredMove[]) {
  const all = load();
  const r = all[repertoireId] ?? { read: [], lines: {} };
  const read = new Set(r.read);
  for (const m of line) read.add(m.id);
  // Moves no longer in the repertoire are forgotten.
  const ids = new Set(moves.map((m) => m.id));
  const next: RepertoireReading = {
    read: [...read].filter((x) => ids.has(x)),
    lines: { ...r.lines, [chapterId]: line.map((m) => m.uci).join(',') },
    chapter: chapterId,
  };
  next.share = shareRead(next, moves);
  all[repertoireId] = next;
  save(all);
}


/** Moves marked as not read (a move and the ones after it, from Apprendre's menu of a move). */
export function markUnread(repertoireId: string, moves: StoredMove[], ids: number[]) {
  const all = load();
  const r = all[repertoireId];
  if (!r) return;
  const drop = new Set(ids);
  const next: RepertoireReading = { ...r, read: r.read.filter((x) => !drop.has(x)) };
  next.share = shareRead(next, moves);
  all[repertoireId] = next;
  save(all);
}
