import { Link } from 'react-router-dom';
import { goalProgress, recallOf, type TrainingPosition } from '@mansuba/core';
import type { Source } from './useTrainingSources';
import { fmt, plural, t } from '../i18n';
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
export function Progress({
  rows,
  reachOf,
  goalOf,
}: {
  rows: ProgressRow[];
  reachOf?: (source: Source) => ((fen: string) => number) | undefined;
  /** The positions of the learning goal of a source (undefined: whole lines). */
  goalOf?: (source: Source) => Set<string> | undefined;
}) {
  const now = new Date();
  return (
    <section className="progress" aria-label={t('Progrès', 'Progress')}>
      <ul className="progress-rows">
        {rows.map((r) => {
          // Its positions of the learning goal (the deep lines past it left out).
          const goal = goalOf?.(r.source);
          const positions = goal ? r.positions.filter((p) => goal.has(p.fen)) : r.positions;
          const cards = positions.map((p) => r.source.positionCard(p.fen)).filter((c) => !!c);
          const total = positions.length;
          const learnt = cards.filter((c) => c.complete).length;
          // How far along the goal it is: when the opponent plays one of its lines (by how often
          // they come up at my level), how often I know it down to the goal (core goalProgress).
          // The light part of the bar: the same with every position learnt counted as known.
          const recalls = new Map<string, number>();
          const learntAt = new Set<string>();
          for (const p of positions) {
            const known = r.source.rep.movesAt(p.fen).flatMap((m) => {
              const c = r.source.cardOf(p.fen, m.uci);
              return c ? [c.fsrs ? recallOf(c.fsrs, c.reps, now) : c.recall] : [];
            });
            recalls.set(p.fen, Math.max(0, ...known));
            if (known.length) learntAt.add(p.fen);
          }
          const reach = reachOf?.(r.source);
          const ready = Math.round(100 * (goalProgress(positions, (f) => recalls.get(f) ?? 0, reach) ?? 0));
          const covered = 100 * (goalProgress(positions, (f) => (learntAt.has(f) ? 1 : 0), reach) ?? 0);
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
                {/* How far along the goal it is. */}
                <span
                  className={`progress-pct${ready === 0 ? ' none' : ''}`}
                  title={t(
                    `Quand l’adversaire joue une ligne de ce répertoire (selon la fréquence des lignes à votre niveau), vous la connaissez jusqu’à votre objectif ${ready} fois sur 100.`,
                    `When the opponent plays a line of this repertoire (by how often the lines come up at your level), you know it down to your goal ${ready} times out of 100.`,
                  )}
                >
                  {t(`${ready} %`, `${ready}%`)}
                  {r.to && <Icon name="chevron" size={16} />}
                </span>
              </div>
              {/* Covered (light: positions learnt), ready (full: remembered), both by how often they come up. */}
              <div
                className="progress-bar"
                role="img"
                aria-label={t(`Objectif atteint à ${ready} %, ${Math.round(covered)} % des lignes apprises`, `Goal ${ready}% reached, ${Math.round(covered)}% of the lines learnt`)}
              >
                <span className="learnt" style={{ width: `${covered}%` }} />
                <span className="known" style={{ width: `${ready}%` }} />
              </div>
              <div className="progress-numbers muted">
                <span>{t(`${plural(learnt, 'coup appris', 'coups appris')} sur ${fmt(total)}`, `${plural(learnt, 'move', 'moves')} learnt of ${fmt(total)}`)}</span>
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
