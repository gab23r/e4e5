/**
 * At the end of a line in the reading: the other chapters (of this repertoire or another one, same
 * colour) where the position on the board goes on, by this move order or another (a transposition),
 * each with the move it plays next. A tag opens that chapter on this position, to read on from here.
 * Also this chapter itself, when the position goes on in it by another move order (read earlier
 * in the reading: a transposition), its tag going back to where the reading showed it.
 */
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import type { Color, RepMove } from '@mansuba/core';
import { api, type ChapterMoveHere } from '../api';
import { chapterLabel } from '../chapters';
import { lang, t } from '../i18n';
import { San } from './Nag';

export function ContinuesElsewhere({ fen, color, chapterId, ply, line, sameChapter }: {
  /** The position at the end of the line. */
  fen: string;
  color: Color;
  /** The chapter being read (left out). */
  chapterId: string | undefined;
  /** Half-moves played to reach `fen` from the initial position (for the move number). */
  ply: number;
  /** How to get there: `ucis` from the initial position, or from `from`. */
  line: { ucis: string[]; from?: string };
  /** The position goes on in the chapter being read, by another move order: its moves there (the
   * main one first), and going to where the reading shows it. */
  sameChapter?: { moves: RepMove[]; onGo: () => void };
}) {
  const here = useQuery({ queryKey: ['explorer-reps', fen], queryFn: () => api.chapterMovesAt(fen), staleTime: 60_000 });
  // Per chapter, its moves from here (paused ones left out), the main one first.
  const byChapter = new Map<string, ChapterMoveHere[]>();
  for (const m of here.data ?? []) {
    if (m.color !== color || m.chapterId === chapterId || m.paused) continue;
    (byChapter.get(m.chapterId) ?? byChapter.set(m.chapterId, []).get(m.chapterId)!).push(m);
  }
  const others = [...byChapter.values()]
    .map((ms) => ms.sort((a, b) => Number(b.isMain) - Number(a.isMain)))
    .sort((a, b) => chapterLabel(a[0]!).localeCompare(chapterLabel(b[0]!), lang, { sensitivity: 'base' }));
  const same = sameChapter?.moves.length ? sameChapter : undefined;
  if (!others.length && !same) return null;
  const number = ply % 2 === 0 ? `${ply / 2 + 1}.` : `${(ply + 1) / 2}…`;
  return (
    <div className="reading-elsewhere">
      {same && (
        <>
          <p className="muted small-text">
            {t('Cette position continue dans ce chapitre, par un autre ordre de coups :', 'This position goes on in this chapter, by another move order:')}
          </p>
          <div className="rep-tags">
            <button
              type="button"
              className="rep-tag"
              onClick={same.onGo}
              title={t(`Voir la suite : ${same.moves.map((m) => m.san).join(', ')}`, `See what follows: ${same.moves.map((m) => m.san).join(', ')}`)}
            >
              {t('Voir la suite', 'See what follows')}
              <span className="rep-tag-move">
                {number}
                <San san={same.moves[0]!.san} nags={same.moves[0]!.nags} />
                {same.moves.length > 1 && <span className="rep-tag-more">+{same.moves.length - 1}</span>}
              </span>
            </button>
          </div>
        </>
      )}
      {others.length > 0 && <p className="muted small-text">{t('Cette position continue dans :', 'This position goes on in:')}</p>}
      {others.length > 0 && (
      <div className="rep-tags">
        {others.map((ms) => {
          const c = ms[0]!;
          return (
            <Link
              key={c.chapterId}
              className="rep-tag"
              to={`/r/${c.repertoireId}?${new URLSearchParams({ chapter: c.chapterId, ...(line.from ? { fen: line.from } : {}), line: line.ucis.join(',') })}`}
              title={t(`Continuer dans ${chapterLabel(c)} : ${ms.map((m) => m.san).join(', ')}`, `Go on in ${chapterLabel(c)}: ${ms.map((m) => m.san).join(', ')}`)}
            >
              {chapterLabel(c)}
              <span className="rep-tag-move">
                {number}
                <San san={c.san} nags={c.nags} />
                {ms.length > 1 && <span className="rep-tag-more">+{ms.length - 1}</span>}
              </span>
            </Link>
          );
        })}
      </div>
      )}
    </div>
  );
}
