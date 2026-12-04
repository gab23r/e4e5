import { Repertoire, type Color } from '@e4e5/core';
import type { RepertoireDetail, StoredMove } from './api';
import { chapterRoot } from './chapters';
import { readingScript } from './training/readingScript';

const moveKey = (m: { fromFen: string; uci: string }) => `${m.fromFen} ${m.uci}`;

/** The moves read of a repertoire, by position and move: read in one chapter, read in all (the same move). */
function readKeysOf(rep: RepertoireDetail, readIds: number[]): Set<string> {
  const read = new Set(readIds);
  return new Set(rep.moves.filter((m) => read.has(m.id)).map(moveKey));
}

/** The moves in several chapters of a repertoire (their common start, e.g. 1.e4 c5 in every Sicilian chapter). */
function sharedKeysOf(rep: RepertoireDetail): Set<string> {
  const chaptersOf = new Map<string, Set<string>>();
  for (const m of rep.moves) {
    if (m.paused) continue;
    const k = moveKey(m);
    chaptersOf.set(k, (chaptersOf.get(k) ?? new Set()).add(m.chapterId));
  }
  return new Set([...chaptersOf].filter(([, c]) => c.size > 1).map(([k]) => k));
}

/** The side to move in a position (FEN). */
const turnOf = (fen: string): Color => (fen.split(' ')[1] === 'b' ? 'black' : 'white');

export interface StudyLine {
  rep: RepertoireDetail;
  /** Its first move not read. */
  move: StoredMove;
  /** After a move of mine: the opponent's reply giving the line's frequency. */
  reply?: StoredMove;
  /** How often it comes up in my games with this colour (0-1). */
  p: number;
}

/**
 * The lines not read yet met most often in practice, the best one of each chapter, at most `n`
 * (mostLikelyUnread per chapter), most frequent first.
 */
export function linesToStudy(
  reps: RepertoireDetail[],
  reach: (color: Color) => Record<string, number> | undefined,
  readIds: (repertoireId: string) => number[],
  n = 3,
  ignored: ReadonlySet<number> = new Set(),
): StudyLine[] {
  const best = new Map<string, StudyLine>();
  for (const rep of reps)
    for (const c of rep.chapters) {
      if (!c.active) continue;
      const one = mostLikelyUnread([{ ...rep, chapters: [c] }], reach, readIds, ignored);
      if (one) best.set(c.id, { ...one, rep });
    }
  return [...best.values()].sort((a, b) => b.p - a.p).slice(0, n);
}

/**
 * The line not read yet (Apprendre) met most often in practice. Its first move not read, among the
 * moves of the active chapters (not paused) of `reps`; how often it comes up is the opponent's
 * move's: that move itself, or, the first move being mine (always played), the opponent's most
 * frequent reply after it (`reply`), e.g. 1…d5 after 1.e4. `reach`: the gap report's probability
 * of reaching each position (per colour); null when none is known.
 */
export function mostLikelyUnread(
  reps: RepertoireDetail[],
  reach: (color: Color) => Record<string, number> | undefined,
  readIds: (repertoireId: string) => number[],
  ignored: ReadonlySet<number> = new Set(),
): StudyLine | null {
  let top: StudyLine | null = null;
  for (const rep of reps) {
    const probs = reach(rep.color);
    if (!probs) continue;
    const read = readKeysOf(rep, readIds(rep.id));
    const chapters = new Set(rep.chapters.filter((c) => c.active).map((c) => c.id));
    const live = rep.moves.filter((m) => !m.paused && chapters.has(m.chapterId));
    const after = new Map<string, StoredMove[]>();
    for (const m of live) after.set(`${m.chapterId} ${m.fromFen}`, [...(after.get(`${m.chapterId} ${m.fromFen}`) ?? []), m]);
    // A chapter is offered from its own moves (the start shared with other chapters is read on the way).
    const shared = sharedKeysOf(rep);
    const ownIn = new Set(live.filter((m) => !shared.has(moveKey(m))).map((m) => m.chapterId));
    for (const m of live) {
      if (read.has(moveKey(m)) || ignored.has(m.id)) continue;
      if (shared.has(moveKey(m)) && ownIn.has(m.chapterId)) continue;
      let p = probs[m.toFen] ?? 0;
      let reply: StoredMove | undefined;
      if (turnOf(m.fromFen) === rep.color) {
        // My move: how often the opponent's most frequent reply comes (none: the line ends here).
        for (const r of after.get(`${m.chapterId} ${m.toFen}`) ?? []) {
          const q = probs[r.toFen] ?? 0;
          if (!reply || q > p) (reply = r), (p = q);
        }
      }
      if (p > (top?.p ?? 0)) top = { rep, move: m, reply, p };
    }
  }
  return top;
}

/**
 * The moves of a line to study: from its first move not read to the end of the line, along the
 * main moves of its chapter (paused ones left out; a move back to a position on the way ends it).
 */
export function lineMoves(rep: RepertoireDetail, move: StoredMove): StoredMove[] {
  const out = [move];
  const seen = new Set([move.fromFen, move.toFen]);
  for (let fen = move.toFen; ; ) {
    const here = rep.moves.filter((m) => m.chapterId === move.chapterId && m.fromFen === fen && !m.paused);
    const next = here.find((m) => m.isMain) ?? here[0];
    if (!next || seen.has(next.toFen)) return out;
    out.push(next);
    seen.add(next.toFen);
    fen = next.toFen;
  }
}

/** Share of a line to study read (0-1; a move read in another chapter counts). */
export function lineProgress(rep: RepertoireDetail, move: StoredMove, readIds: number[]): number {
  const moves = lineMoves(rep, move);
  const read = readKeysOf(rep, readIds);
  return moves.filter((m) => read.has(moveKey(m))).length / moves.length;
}

/** The next move not read of a line to study (all read: its first move). */
export function nextUnread(rep: RepertoireDetail, move: StoredMove, readIds: number[]): StoredMove {
  const read = readKeysOf(rep, readIds);
  return lineMoves(rep, move).find((m) => !read.has(moveKey(m))) ?? move;
}

/** A line of the day, kept on the device: by its moves' ids (its frequency kept as it was chosen). */
export interface ChosenLine {
  repertoireId: string;
  moveId: number;
  replyId?: number;
  p: number;
}

/**
 * Today's lines to study: the ones chosen today, kept (finished or not) until the next day; the
 * ones gone (a line put aside, a move deleted) replaced by the next most likely ones, in other
 * chapters. `candidates`: linesToStudy (all of them, most likely first, the ones put aside left out).
 */
export function todaysLines(
  reps: RepertoireDetail[],
  kept: { day: number; lines: ChosenLine[] } | null,
  today: number,
  candidates: StudyLine[],
  n = 3,
): { lines: StudyLine[]; chosen: ChosenLine[] } {
  const byId = new Map(reps.map((r) => [r.id, r]));
  const lines: StudyLine[] = [];
  if (kept?.day === today)
    for (const c of kept.lines) {
      const rep = byId.get(c.repertoireId);
      const move = rep?.moves.find((m) => m.id === c.moveId);
      if (!rep || !move || !rep.chapters.find((x) => x.id === move.chapterId)?.active) continue;
      const reply = c.replyId === undefined ? undefined : rep.moves.find((m) => m.id === c.replyId);
      lines.push({ rep, move, reply, p: c.p });
    }
  const chapters = new Set(lines.map((l) => l.move.chapterId));
  for (const c of candidates) {
    if (lines.length >= n) break;
    if (chapters.has(c.move.chapterId)) continue;
    chapters.add(c.move.chapterId);
    lines.push(c);
  }
  return { lines, chosen: lines.map((l) => ({ repertoireId: l.rep.id, moveId: l.move.id, replyId: l.reply?.id, p: l.p })) };
}

/**
 * The lines to study in the repertoire's order (the PGN's): for each active chapter, in the order
 * of the repertoires and of their chapters, its first move not read in the reading's order
 * (Apprendre: the main line, then each variation), the opponent's main reply after a move of mine;
 * its frequency when known (0 otherwise). One line per chapter.
 */
export function linesInOrder(
  reps: RepertoireDetail[],
  reach: (color: Color) => Record<string, number> | undefined,
  readIds: (repertoireId: string) => number[],
  ignored: ReadonlySet<number> = new Set(),
): StudyLine[] {
  const out: StudyLine[] = [];
  for (const rep of reps) {
    const read = readKeysOf(rep, readIds(rep.id));
    const probs = reach(rep.color);
    const shared = sharedKeysOf(rep);
    for (const c of [...rep.chapters].sort((a, b) => a.position - b.position)) {
      if (!c.active) continue;
      const live = rep.moves.filter((m) => m.chapterId === c.id && !m.paused);
      const after = new Map<string, StoredMove[]>();
      for (const m of live) after.set(`${m.chapterId} ${m.fromFen}`, [...(after.get(`${m.chapterId} ${m.fromFen}`) ?? []), m]);
      const byKey = new Map(live.map((m) => [moveKey(m), m]));
      // From the chapter's own moves (the start shared with other chapters is read on the way).
      const own = live.some((m) => !shared.has(moveKey(m)));
      for (const step of readingScript(new Repertoire(rep.color, live), chapterRoot(c))) {
        const last = step.line.at(-1);
        const m = last && byKey.get(`${last.fromFen} ${last.uci}`);
        if (!m || read.has(moveKey(m)) || ignored.has(m.id) || (own && shared.has(moveKey(m)))) continue;
        const replies = turnOf(m.fromFen) === rep.color ? (after.get(`${c.id} ${m.toFen}`) ?? []) : [];
        const reply = replies.find((r) => r.isMain) ?? replies[0];
        out.push({ rep, move: m, reply, p: probs?.[(reply ?? m).toFen] ?? 0 });
        break;
      }
    }
  }
  return out;
}
