import { Link } from 'react-router-dom';
import { MATURE_DAYS } from './common';
import type { TrainingPosition } from '@mansuba/core';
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
 * tap opens its own training.
 */
export function Progress({ rows }: { rows: ProgressRow[] }) {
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
                {/* The number that says how ready it is: well known (FSRS), not merely learnt once. */}
                <span className={`progress-pct${known === 0 ? ' none' : ''}`} title={t(`Bien sue : prochaine révision dans ${MATURE_DAYS} jours ou plus`, `Well known: next review in ${MATURE_DAYS} days or more`)}>
                  {t(`${total ? Math.round((100 * known) / total) : 0} % bien sues`, `${total ? Math.round((100 * known) / total) : 0}% well known`)}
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
                <span>{t(`${learnt} positions apprises sur ${total}`, `${learnt} of ${total} positions learnt`)}</span>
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

    </section>
  );
}
