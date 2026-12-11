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
  /** When a step was last read (ms): the repertoire read last (home page, Continuer de lire). */
  at?: number;
}

const KEY = 'readingProgress';

// Parsed once per stored value: the reading page reads it on every render.
let cache: { raw: string; all: Record<string, RepertoireReading> } | null = null;

function load(): Record<string, RepertoireReading> {
  try {
    const raw = localStorage.getItem(KEY) ?? '{}';
    if (cache?.raw !== raw) cache = { raw, all: JSON.parse(raw) as Record<string, RepertoireReading> };
    return cache.all;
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
  window.dispatchEvent(new Event(READING_EVENT));
}

/** Sent on the window when the reading progress changes (what is trained follows it). */
export const READING_EVENT = 'e4e5-reading';

/** The reading progress as stored: changes whenever it does (to recount what follows it). */
export function readingStamp(): string {
  return localStorage.getItem(KEY) ?? '';
}

export function readingOf(repertoireId: string): RepertoireReading {
  return load()[repertoireId] ?? { read: [], lines: {} };
}

/**
 * The moves the reading counts, among `moves` (a repertoire or one of its chapters): not the paused
 * ones, nor those only reached through them (as in the training). Per chapter, from its start (the
 * position no move of it leads to).
 */
const countedCache = new WeakMap<StoredMove[], StoredMove[]>();

export function countedMoves(moves: StoredMove[]): StoredMove[] {
  const known = countedCache.get(moves);
  if (known) return known;
  const out: StoredMove[] = [];
  const byChapter = new Map<string, StoredMove[]>();
  for (const m of moves) (byChapter.get(m.chapterId) ?? byChapter.set(m.chapterId, []).get(m.chapterId)!).push(m);
  for (const list of byChapter.values()) {
    const from = new Map<string, StoredMove[]>();
    for (const m of list) if (!m.paused) (from.get(m.fromFen) ?? from.set(m.fromFen, []).get(m.fromFen)!).push(m);
    const reached = new Set(list.map((m) => m.toFen));
    const starts = [...new Set(list.map((m) => m.fromFen))].filter((f) => !reached.has(f));
    const seen = new Set(starts);
    const stack = [...starts];
    while (stack.length)
      for (const m of from.get(stack.pop()!) ?? []) {
        out.push(m);
        if (!seen.has(m.toFen)) seen.add(m.toFen), stack.push(m.toFen);
      }
  }
  countedCache.set(moves, out);
  return out;
}

/** Share of the moves read, among `moves` (a repertoire or one of its chapters), paused ones left out. */
export function shareRead(reading: RepertoireReading, moves: StoredMove[]): number {
  const counted = countedMoves(moves);
  if (!counted.length) return 0;
  const read = new Set(reading.read);
  return counted.filter((m) => read.has(m.id)).length / counted.length;
}

/**
 * The share read saved again for the repertoire's moves as they are now (a move paused, resumed,
 * deleted or added changes what is counted): the list of repertoires and the home page show it.
 */
export function refreshShare(repertoireId: string, moves: StoredMove[]) {
  const all = load();
  const r = all[repertoireId];
  if (!r) return;
  const share = shareRead(r, moves);
  if (share === r.share) return;
  all[repertoireId] = { ...r, share };
  save(all);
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
    at: Date.now(),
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

/**
 * The repertoire read last and not finished (home page, "Continuer de lire"): its chapter and the
 * last line read there (UCI, from the chapter's start). Readings saved before the time was kept
 * come last.
 */
export function lastReading(): { repertoireId: string; chapterId: string; line: string[]; share: number } | null {
  const best = Object.entries(load())
    .filter(([, r]) => r.chapter && (r.share ?? 0) < 1 && (r.share ?? 0) > 0)
    .sort(([, a], [, b]) => (b.at ?? 0) - (a.at ?? 0))[0];
  if (!best) return null;
  const [repertoireId, r] = best;
  const line = r.lines[r.chapter!];
  return { repertoireId, chapterId: r.chapter!, line: line ? line.split(',') : [], share: r.share ?? 0 };
}

/** The moves read of a repertoire, as "fen uci" (a move in several chapters: read in any of them). */
export function readKeys(repertoireId: string, moves: StoredMove[]): Set<string> {
  const ids = readingOf(repertoireId).read;
  // Same moves and same progress (load() keeps its objects while the storage is unchanged): reused.
  const known = readKeysCache.get(moves);
  if (known?.ids === ids) return known.keys;
  const read = new Set(ids);
  const keys = new Set(moves.filter((m) => read.has(m.id)).map((m) => `${m.fromFen} ${m.uci}`));
  readKeysCache.set(moves, { ids, keys });
  return keys;
}
const readKeysCache = new WeakMap<StoredMove[], { ids: number[]; keys: Set<string> }>();

/** Moves marked as read (a move and the ones after it, from Apprendre's menu of a move). */
export function markReadIds(repertoireId: string, moves: StoredMove[], ids: number[]) {
  const all = load();
  const r = all[repertoireId] ?? { read: [], lines: {} };
  const known = new Set(moves.map((m) => m.id));
  const next: RepertoireReading = { ...r, read: [...new Set([...r.read, ...ids])].filter((x) => known.has(x)) };
  next.share = shareRead(next, moves);
  all[repertoireId] = next;
  save(all);
}
