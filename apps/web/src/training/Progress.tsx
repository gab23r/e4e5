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
export function Progress({ rows, reachOf }: { rows: ProgressRow[]; reachOf?: (source: Source) => ((fen: string) => number) | undefined }) {
  const now = new Date();
  return (
    <section className="progress" aria-label={t('Progrès', 'Progress')}>
      <ul className="progress-rows">
        {rows.map((r) => {
          const cards = r.positions.map((p) => r.source.positionCard(p.fen)).filter((c) => !!c);
          const total = r.positions.length;
          const learnt = cards.filter((c) => c.complete).length;
          // How ready it is: the share of my games where I get through this repertoire without
          // forgetting a move (core preparation, by how often its positions come up at my level).
          // The light part of the bar: the same with every position learnt counted as known.
          const recalls = new Map<string, number>();
          const learntAt = new Set<string>();
          for (const p of r.positions) {
            const known = r.source.rep.movesAt(p.fen).flatMap((m) => {
              const c = r.source.cardOf(p.fen, m.uci);
              return c ? [c.fsrs ? recallOf(c.fsrs, c.reps, now) : c.recall] : [];
            });
            recalls.set(p.fen, Math.max(0, ...known));
            if (known.length) learntAt.add(p.fen);
          }
          const reach = reachOf?.(r.source);
          const ready = Math.round(100 * (preparation(r.positions, (f) => recalls.get(f) ?? 0, reach) ?? 0));
          const covered = 100 * (preparation(r.positions, (f) => (learntAt.has(f) ? 1 : 0), reach) ?? 0);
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
                    `Dans ${ready} % de vos parties dans ce répertoire, vous iriez au bout de votre préparation sans oublier un coup (d’après la fréquence des lignes à votre niveau).`,
                    `In ${ready}% of your games in this repertoire, you would get through your preparation without forgetting a move (by how often the lines come up at your level).`,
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
                aria-label={t(`Prêt à ${ready} %, ${Math.round(covered)} % des parties couvertes par des coups appris`, `${ready}% ready, ${Math.round(covered)}% of the games covered by moves learnt`)}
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
