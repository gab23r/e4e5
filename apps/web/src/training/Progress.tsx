import { Link } from 'react-router-dom';
import { preparation, recallOf, type TrainingPosition } from '@mansuba/core';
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
  /** Positions to review now. */
  review: number;
  /** Its own training (a tap on the row), when the screen shows several. */
  to?: string;
}

/**
 * One row per repertoire, or per chapter (one repertoire trained): its name with what there is to
 * do (blue, green), a bar (ready, covered, by how often the positions come up) and the numbers under it; a
 * tap opens its own training.
 */
export function Progress({ rows, reachOf }: { rows: ProgressRow[]; reachOf?: (source: Source, fen: string) => number }) {
  const now = new Date();
  return (
    <section className="progress" aria-label={t('Progrès', 'Progress')}>
      <ul className="progress-rows">
        {rows.map((r) => {
          const cards = r.positions.map((p) => r.source.positionCard(p.fen)).filter((c) => !!c);
          const total = r.positions.length;
          const learnt = cards.filter((c) => c.complete).length;
          // How ready it is: the recall of each position (the best of my moves there, 0 if none
          // learnt), weighted by how often it comes up at my level (all alike without statistics)
          // — the share of my games where I would find my move (core preparation). And the share
          // of those games covered by positions learnt at all (the light part of the bar).
          const weighted = r.positions.map((p) => {
            const recalls = r.source.rep.movesAt(p.fen).map((m) => {
              const c = r.source.cardOf(p.fen, m.uci);
              return c ? (c.fsrs ? recallOf(c.fsrs, c.reps, now) : c.recall) : null;
            });
            const known = recalls.filter((x): x is number => x !== null);
            return { reach: reachOf ? reachOf(r.source, p.fen) : 1, recall: Math.max(0, ...known), learnt: known.length > 0 };
          });
          const ready = Math.round(100 * (preparation(weighted) ?? 0));
          const covered = 100 * (preparation(weighted.map((w) => ({ reach: w.reach, recall: w.learnt ? 1 : 0 }))) ?? 0);
          const content = (
            <>
              <div className="progress-head">
                <span className="progress-name">
                  <span className="progress-title">{r.name}</span>
                  {/* What there is to review in it. */}
                  {r.review > 0 && (
                    <span className="row-badge review" aria-label={t(`${r.review} coups à revoir`, `${r.review} moves to review`)} title={t(`${r.review} coups à revoir`, `${r.review} moves to review`)}>
                      {r.review > 99 ? '99+' : r.review}
                    </span>
                  )}
                </span>
                {/* The number that says how ready it is: how often I would find my move in a game. */}
                <span
                  className={`progress-pct${ready === 0 ? ' none' : ''}`}
                  title={t(
                    `Vous retrouveriez votre coup dans ${ready} % des positions de ce répertoire que vous rencontrez en partie (les positions fréquentes à votre niveau comptent plus).`,
                    `You would find your move in ${ready}% of the positions of this repertoire you meet in your games (the positions frequent at your level count more).`,
                  )}
                >
                  {t(`Prêt à ${ready} %`, `${ready}% ready`)}
                  {r.to && <Icon name="chevron" size={16} />}
                </span>
              </div>
              {/* Covered (light: positions learnt), ready (full: remembered), both by how often they come up. */}
              <div
                className="progress-bar"
                role="img"
                aria-label={t(`Prêt à ${ready} %, ${Math.round(covered)} % des parties couvertes par des positions apprises`, `${ready}% ready, ${Math.round(covered)}% of the games covered by positions learnt`)}
              >
                <span className="learnt" style={{ width: `${covered}%` }} />
                <span className="known" style={{ width: `${ready}%` }} />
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
