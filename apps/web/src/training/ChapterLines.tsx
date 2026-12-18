import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import type { RepMove } from '@mansuba/core';
import { lineKnowledge } from './lineKnowledge';
import { chapterLines, readingScript } from './readingScript';
import type { Source } from './useTrainingSources';
import { t } from '../i18n';
import { Icon } from '../ui';

/** Ply of a position (0: White's first move), for the move numbers of a chapter starting later. */
const plyOf = (fen: string) => {
  const f = fen.split(' ');
  return 2 * ((Number(f[5]) || 1) - 1) + (f[1] === 'b' ? 1 : 0);
};

/**
 * The lines of the chapter trained (named as in the reading: "2…b6 … 5.Nf3"), each with how far I
 * know it: a segment per move of mine (well known, learnt, not yet), and in words "Sue",
 * "Sue jusqu'à 5.Nf3" or "Pas encore apprise". A line not fully learnt opens its training from the
 * first move I do not know.
 */
export function ChapterLines({ source }: { source: Source }) {
  const rootPly = plyOf(source.root);
  const label = (m: RepMove, i: number) => {
    const ply = rootPly + i;
    return `${ply % 2 === 0 ? `${ply / 2 + 1}.` : `${(ply + 1) / 2}…`}${m.san}`;
  };
  const lines = useMemo(
    () => chapterLines(source.rep, readingScript(source.rep, source.root), label),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [source.rep, source.root],
  );
  // Only the lines through the positions trained here (a part of the chapter: those under it).
  const trained = useMemo(() => new Set(source.positions.map((p) => p.fen)), [source.positions]);
  const rows = lines
    .filter((l) => l.path.some((m) => trained.has(m.fromFen)))
    .map((l) => ({ line: l, k: lineKnowledge(l.path, source.rep, source.positionCard) }))
    .filter((r) => r.k.mine > 0);
  if (rows.length < 2) return null;
  const now = Date.now();
  const fully = rows.filter((r) => r.k.learnt === r.k.mine).length;
  const base = `/r/${source.id}/train?${source.chapterId ? `chapter=${source.chapterId}&` : ''}`;

  return (
    <section className="chapter-lines" aria-label={t('Lignes', 'Lines')}>
      <h4>
        {t('Lignes', 'Lines')} <span className="muted">{t(`${fully} sues sur ${rows.length}`, `${fully} of ${rows.length} known`)}</span>
      </h4>
      <ul>
        {rows.map(({ line, k }) => {
          const mine = line.path.map((m, i) => ({ m, i })).filter(({ m }) => source.rep.isMyTurn(m.fromFen));
          const done = k.learnt === k.mine;
          const status = done
            ? k.wellKnown
              ? t('Bien sue', 'Well known')
              : t('Sue', 'Known')
            : k.knownTo < 0
              ? t('Pas encore apprise', 'Not learnt yet')
              : t(`Sue jusqu’à ${label(line.path[k.knownTo]!, k.knownTo)}`, `Known up to ${label(line.path[k.knownTo]!, k.knownTo)}`);
          // The first move of mine not learnt: the line's training starts there.
          const next = mine.find(({ m }) => !source.positionCard(m.fromFen)?.complete)?.m;
          const content = (
            <>
              <div className="chapter-line-head">
                <span className="chapter-line-name" title={line.full}>
                  {line.name}
                </span>
                <span className={`chapter-line-status${done ? ' done' : k.knownTo < 0 ? ' none' : ''}`}>
                  {done && <Icon name="check" size={14} />}
                  {status}
                </span>
              </div>
              <div
                className="chapter-line-bar"
                role="img"
                aria-label={t(`${k.learnt} coups appris sur ${k.mine}`, `${k.learnt} of ${k.mine} moves learnt`)}
              >
                {mine.map(({ m, i }) => {
                  // As the goal's bar: known (dark), learnt but due now (light), not learnt (the track).
                  const c = source.positionCard(m.fromFen);
                  const state = !c?.complete ? 'new' : source.stateOf(m.fromFen, now).status === 'due' ? 'due' : 'known';
                  return <span key={i} className={state} title={`${label(m, i)} · ${state === 'known' ? t('su', 'known') : state === 'due' ? t('à revoir', 'to review') : t('pas encore appris', 'not learnt yet')}`} />;
                })}
              </div>
            </>
          );
          return (
            <li key={`${line.start}`}>
              {next ? (
                <Link className="chapter-line-link" to={`${base}from=${encodeURIComponent(next.fromFen)}&session=1&all=1`} title={t('S’entraîner sur la suite de cette ligne (jusqu’au bout, même au-delà de l’objectif)', 'Train the rest of this line (to its end, past the goal too)')}>
                  {content}
                </Link>
              ) : (
                <div className="chapter-line-link">{content}</div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
