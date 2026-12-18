import { Link } from 'react-router-dom';
import { goalProgress, recallOf, type TrainingPosition } from '@mansuba/core';
import type { Source } from './useTrainingSources';
import { fmt, t } from '../i18n';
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
  /** What its pause button pauses: the repertoire, or the chapter. */
  pause?: Pausable;
}

/** A repertoire or a chapter that can be paused (left out of the training) from its row. */
export interface Pausable {
  kind: 'repertoire' | 'chapter';
  id: string;
}

/** A repertoire or chapter paused: a small chip under the others, a tap resumes it. */
export interface PausedRow extends Pausable {
  key: string;
  name: string;
}

/**
 * One row per repertoire, or per chapter (one repertoire trained): its name with what there is to
 * do (blue, green), a bar (ready, covered, by how often the positions come up) and the numbers under it; a
 * tap opens its own training.
 */
export function Progress({
  rows,
  paused = [],
  onActive,
  reachOf,
  goalOf,
}: {
  rows: ProgressRow[];
  /** The repertoires (or chapters) paused, to resume. */
  paused?: PausedRow[];
  /** Pauses (false) or resumes (true) a repertoire or chapter; none: no pause buttons. */
  onActive?: (p: Pausable, active: boolean) => void;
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
          for (const p of positions) {
            const known = r.source.rep.movesAt(p.fen).flatMap((m) => {
              const c = r.source.cardOf(p.fen, m.uci);
              return c ? [c.fsrs ? recallOf(c.fsrs, c.reps, now) : c.recall] : [];
            });
            recalls.set(p.fen, Math.max(0, ...known));
          }
          const reach = reachOf?.(r.source);
          const ready = Math.round(100 * (goalProgress(positions, (f) => recalls.get(f) ?? 0, reach) ?? 0));
          // The bar, as the goal's: known (dark), learnt but due now (light), still to learn (the track).
          const due = Math.min(r.review, learnt);
          const knownN = learnt - due;
          const share = (n: number) => (total > 0 ? (100 * n) / total : 0);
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
              <div
                className="progress-bar"
                role="img"
                aria-label={t(
                  `${fmt(knownN)} coups sus, ${fmt(due)} à revoir, ${fmt(total - learnt)} à apprendre, sur ${fmt(total)}`,
                  `${fmt(knownN)} moves known, ${fmt(due)} to review, ${fmt(total - learnt)} to learn, of ${fmt(total)}`,
                )}
                title={t(
                  `${fmt(knownN)} sus · ${fmt(due)} à revoir · ${fmt(total - learnt)} à apprendre`,
                  `${fmt(knownN)} known · ${fmt(due)} to review · ${fmt(total - learnt)} to learn`,
                )}
              >
                <span className="known" style={{ width: `${share(knownN)}%` }} />
                <span className="due" style={{ width: `${share(due)}%` }} />
              </div>
            </>
          );
          return (
            <li key={r.key} className="progress-row">
              <div className="progress-main">
                {r.to ? (
                  <Link className="progress-link" to={r.to} title={t(`S’entraîner seulement sur ${r.name}`, `Train only ${r.name}`)}>
                    {content}
                  </Link>
                ) : (
                  content
                )}
              </div>
              {onActive && r.pause && (
                <button
                  type="button"
                  className="progress-pause"
                  onClick={() => onActive(r.pause!, false)}
                  aria-label={t(`Mettre ${r.name} en pause`, `Pause ${r.name}`)}
                  title={t(`Mettre ${r.name} en pause`, `Pause ${r.name}`)}
                >
                  <Icon name="pause" size={14} />
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {/* The ones paused: one small chip each, a tap resumes it. */}
      {paused.length > 0 && (
        <div className="progress-paused">
          <span className="muted">{t('En pause', 'Paused')}</span>
          {paused.map((p) => (
            <button
              key={p.key}
              type="button"
              className="paused-chip"
              disabled={!onActive}
              onClick={() => onActive?.(p, true)}
              aria-label={t(`Reprendre ${p.name}`, `Resume ${p.name}`)}
              title={t(`Reprendre ${p.name}`, `Resume ${p.name}`)}
            >
              <Icon name="play" size={11} filled />
              {p.name}
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
