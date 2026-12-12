/**
 * At the end of a line in the reading: the other chapters (of this repertoire or another one, same
 * colour) where the position on the board goes on, by this move order or another (a transposition),
 * each with the move it plays next. A tag opens that chapter on this position, to read on from here.
 */
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import type { Color } from '@mansuba/core';
import { api, type ChapterMoveHere } from '../api';
import { chapterLabel } from '../chapters';
import { lang, t } from '../i18n';
import { San } from './Nag';

export function ContinuesElsewhere({ fen, color, chapterId, ply, line }: {
  /** The position at the end of the line. */
  fen: string;
  color: Color;
  /** The chapter being read (left out). */
  chapterId: string | undefined;
  /** Half-moves played to reach `fen` from the initial position (for the move number). */
  ply: number;
  /** How to get there: `ucis` from the initial position, or from `from`. */
  line: { ucis: string[]; from?: string };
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
  if (!others.length) return null;
  const number = ply % 2 === 0 ? `${ply / 2 + 1}.` : `${(ply + 1) / 2}…`;
  return (
    <div className="reading-elsewhere">
      <p className="muted small-text">{t('Cette position continue dans :', 'This position goes on in:')}</p>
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
    </div>
  );
}
