import { Link } from 'react-router-dom';
import { lineText, LEECH_LAPSES, MATURE_DAYS } from './common';
import type { TrainingPosition } from '@e4e5/core';
import type { Source } from './useTrainingSources';
import { t } from '../i18n';
import { Icon } from '../ui';

/** A row of the training's screen: a repertoire (all of them shown) or a chapter (one repertoire). */
export interface ProgressRow {
  key: string;
  name: string;
  source: Source;
  /** Its positions (all the source's for a repertoire, the chapter's ones for a chapter). */
  positions: TrainingPosition[];
  /** Lines to review now (green) and today's new lines (blue), as on Réviser / Apprendre. */
  review: number;
  learn: number;
  /** Its own training (a tap on the row), when the screen shows several. */
  to?: string;
}

/**
 * One row per repertoire, or per chapter (one repertoire trained): its name with what there is to
 * do (blue, green), a bar (well known, learnt, out of its positions) and the numbers under it; a
 * tap opens its own training. Then the positions often failed.
 */
export function Progress({ rows, sources }: { rows: ProgressRow[]; sources: Source[] }) {
  return (
    <section className="progress" aria-label={t('Progrès', 'Progress')}>
      <ul className="progress-rows">
        {rows.map((r) => {
          const cards = r.positions.map((p) => r.source.positionCard(p.fen)).filter((c) => !!c);
          const total = r.positions.length;
          const learnt = cards.filter((c) => c.complete).length;
          const known = cards.filter((c) => c.interval >= MATURE_DAYS).length;
          const pct = (n: number) => (total ? `${(100 * n) / total}%` : '0%');
          const content = (
            <>
              <div className="progress-head">
                <span className="progress-name">
                  <span className="progress-title">{r.name}</span>
                  {/* What there is to do in it, as on Apprendre (blue) and Réviser (green). */}
                  {r.learn > 0 && (
                    <span className="row-badge learn" aria-label={t(`${r.learn} nouvelles lignes à apprendre aujourd’hui`, `${r.learn} new lines to learn today`)} title={t(`${r.learn} nouvelles lignes à apprendre aujourd’hui`, `${r.learn} new lines to learn today`)}>
                      {r.learn > 99 ? '99+' : r.learn}
                    </span>
                  )}
                  {r.review > 0 && (
                    <span className="row-badge review" aria-label={t(`${r.review} lignes à revoir`, `${r.review} lines to review`)} title={t(`${r.review} lignes à revoir`, `${r.review} lines to review`)}>
                      {r.review > 99 ? '99+' : r.review}
                    </span>
                  )}
                </span>
                <span className="progress-pct">
                  {total ? Math.round((100 * learnt) / total) : 0} %
                  {r.to && <Icon name="chevron" size={16} />}
                </span>
              </div>
              {/* Learnt (light), well known (full) in it: both out of the positions. */}
              <div
                className="progress-bar"
                role="img"
                aria-label={t(`${learnt} positions apprises sur ${total}, dont ${known} bien sues`, `${learnt} positions learnt out of ${total}, ${known} of them well known`)}
              >
                <span className="learnt" style={{ width: pct(learnt) }} />
                <span className="known" style={{ width: pct(known) }} />
              </div>
              <div className="progress-numbers muted">
                <span>{t(`${learnt} apprises sur ${total}`, `${learnt} learnt of ${total}`)}</span>
                <span title={t(`Prochaine révision dans ${MATURE_DAYS} jours ou plus`, `Next review in ${MATURE_DAYS} days or more`)}>{t(`${known} bien sues`, `${known} well known`)}</span>
              </div>
            </>
          );
          return (
            <li key={r.key} className="progress-row">
              {r.to ? (
                <Link className="progress-link" to={r.to} title={t(`S’entraîner seulement sur ${r.name}`, `Train only ${r.name}`)}>
                  {content}
                </Link>
              ) : (
                content
              )}
            </li>
          );
        })}
      </ul>

      {sources.map((s) => {
        const leeches = s.positions
          .map((p) => ({ p, card: s.positionCard(p.fen) }))
          .filter(({ card }) => card && card.lapses >= LEECH_LAPSES)
          .sort((a, b) => b.card!.lapses - a.card!.lapses);
        if (!leeches.length) return null;
        return (
          <div key={s.id} className="leeches">
            <h4>
              {t(<>Souvent ratées dans {s.name}</>, <>Often missed in {s.name}</>)}{' '}
              <span className="muted small-text">
                {t(
                  `(oubliées ${LEECH_LAPSES} fois ou plus après avoir été apprises)`,
                  `(forgotten ${LEECH_LAPSES} times or more after being learnt)`,
                )}
              </span>
            </h4>
            <ul>
              {leeches.map(({ p, card }) => (
                <li key={p.fen}>
                  <Link to={`/r/${s.id}?fen=${encodeURIComponent(p.fen)}`}>{lineText(p.path) || t('Position initiale', 'Starting position')}</Link>
                  <span className="muted"> · {t(`${card!.lapses} fois`, `${card!.lapses} times`)} · {s.rep.movesAt(p.fen).map((m) => m.san).join(', ')}</span>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </section>
  );
}
