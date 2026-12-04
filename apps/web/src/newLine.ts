import type { Color } from '@e4e5/core';
import type { RepertoireDetail, StoredMove } from './api';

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
): StudyLine[] {
  const best = new Map<string, StudyLine>();
  for (const rep of reps)
    for (const c of rep.chapters) {
      if (!c.active) continue;
      const one = mostLikelyUnread([{ ...rep, chapters: [c] }], reach, readIds);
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
): StudyLine | null {
  let top: StudyLine | null = null;
  for (const rep of reps) {
    const probs = reach(rep.color);
    if (!probs) continue;
    const read = new Set(readIds(rep.id));
    const chapters = new Set(rep.chapters.filter((c) => c.active).map((c) => c.id));
    const live = rep.moves.filter((m) => !m.paused && chapters.has(m.chapterId));
    const after = new Map<string, StoredMove[]>();
    for (const m of live) after.set(`${m.chapterId} ${m.fromFen}`, [...(after.get(`${m.chapterId} ${m.fromFen}`) ?? []), m]);
    for (const m of live) {
      if (read.has(m.id)) continue;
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
