import { Link } from 'react-router-dom';
import { lineText, LEECH_LAPSES, MATURE_DAYS } from './common';
import type { Source } from './useTrainingSources';
import { t } from '../i18n';

/**
 * Per repertoire: one row, its name and a bar (well known, learnt, out of its positions), the
 * numbers under it; then the positions often failed. Under "Tout est fait" (the review's end).
 */
export function Progress({ sources }: { sources: Source[] }) {
  const now = Date.now();
  return (
    <section className="progress" aria-label={t('Progrès', 'Progress')}>
      <ul className="progress-rows">
        {sources.map((s) => {
          const cards = s.positions.map((p) => s.positionCard(p.fen)).filter((c) => !!c);
          const total = s.positions.length;
          const learnt = cards.filter((c) => c.complete).length;
          const known = cards.filter((c) => c.interval >= MATURE_DAYS).length;
          const due = cards.filter((c) => c.due <= now).length;
          const pct = (n: number) => (total ? `${(100 * n) / total}%` : '0%');
          return (
            <li key={s.id} className="progress-row">
              <div className="progress-head">
                <span className="progress-name">{s.name}</span>
                <span className="progress-pct">{total ? Math.round((100 * learnt) / total) : 0} %</span>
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
                {due > 0 && <span className="progress-due">{t(`${due} à revoir`, `${due} due`)}</span>}
              </div>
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
