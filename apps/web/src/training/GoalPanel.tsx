/**
 * The learning goal on the training's screen: how deep the lines are learnt (core GOALS: down to
 * the positions coming up in at least 1 game in 500, 2,000 or 10,000 at my level, or whole lines),
 * how far along it I am, and the way to change it. The deep lines nobody plays are left out of the
 * goal, so that it can be reached: then the next one is offered.
 */
import { GOALS, type Goal } from '@mansuba/core';
import { useState } from 'react';
import { useSettings } from '../settings';
import { fmt, plural, t } from '../i18n';
import { Icon } from '../ui';
import type { HomeworkView } from './ReviewMode';

/** A goal in words: its name, and what it takes in. */
export function goalName(g: Goal): string {
  if (g === GOALS[0]) return t('Les bases', 'The basics');
  if (g === GOALS[1]) return t('Solide', 'Solid');
  if (g === GOALS[2]) return t('Approfondi', 'In depth');
  return t('Tout le répertoire', 'The whole repertoire');
}

/** What a goal takes in, short (the list of goals). */
export function goalReachShort(g: Goal): string {
  return g > 0 ? t(`Au moins 1 partie sur ${fmt(Math.round(1 / g))}`, `At least 1 game in ${fmt(Math.round(1 / g))}`) : t('Chaque ligne jusqu’au bout', 'Every line to its end');
}

export function goalReach(g: Goal): string {
  return g > 0
    ? t(`Les lignes jouées dans au moins 1 partie sur ${fmt(Math.round(1 / g))}`, `The lines played in at least 1 game in ${fmt(Math.round(1 / g))}`)
    : t('Chaque ligne jusqu’à son dernier coup', 'Every line to its last move');
}

const pct = (x: number) => Math.round(100 * x);

/** "≈ 12 jours" / "≈ 3 mois", for `n` days (at my pace). */
function duration(n: number): string {
  if (n <= 1) return t('≈ 1 jour', '≈ 1 day');
  if (n < 60) return t(`≈ ${plural(n, 'jour', 'jours')}`, `≈ ${plural(n, 'day', 'days')}`);
  const months = Math.round(n / 30);
  return t(`≈ ${fmt(months)} mois`, `≈ ${plural(months, 'month', 'months')}`);
}

export function GoalPanel({ homework: h }: { homework: HomeworkView }) {
  const { goal, setGoal } = useSettings();
  const [choosing, setChoosing] = useState(false);
  const { total, learnt, byGoal, measured } = h.goal;
  // Without statistics there is nothing to measure a goal with: whole lines.
  const shown: Goal = measured ? goal : 0;
  const now = h.preparation === null ? 0 : pct(h.preparation);
  const left = Math.max(0, total - learnt);
  const next = GOALS[GOALS.indexOf(shown) + 1];
  const reached = total > 0 && left === 0;
  const points = h.trend && h.preparation !== null ? now - pct(h.preparation - h.trend.delta) : 0;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const days = h.trend ? Math.max(1, Math.round((today.getTime() - h.trend.since) / 86_400_000)) : 0;
  const choose = (g: Goal) => {
    setGoal(g);
    setChoosing(false);
  };

  return (
    <section className="goal" aria-label={t('Objectif', 'Goal')}>
      <div className="goal-head">
        {measured ? (
          <button
            type="button"
            className="goal-pick"
            aria-expanded={choosing}
            aria-controls="goal-choices"
            title={goalReach(shown)}
            onClick={() => setChoosing(!choosing)}
          >
            <span className="muted">{t('Objectif', 'Goal')}</span> {goalName(shown)}
            <Icon name="chevronDown" size={18} />
          </button>
        ) : (
          <h3 className="goal-pick">
            <span className="muted">{t('Objectif', 'Goal')}</span> {goalName(shown)}
          </h3>
        )}
        <span className="goal-pct">{t(`${now} %`, `${now}%`)}</span>
      </div>
      {choosing && (
        <div id="goal-choices" className="goal-choices" role="radiogroup" aria-label={t('Objectif', 'Goal')}>
          {GOALS.map((g) => (
            <button key={g} type="button" role="radio" aria-checked={g === goal} className={g === goal ? 'goal-choice on' : 'goal-choice'} onClick={() => choose(g)}>
              <span className="goal-choice-text">
                <strong>{goalName(g)}</strong>
                <span className="muted small-text">{goalReachShort(g)}</span>
              </span>
              {byGoal && <span className="goal-choice-count">{t(plural(byGoal[String(g)] ?? 0, 'coup', 'coups'), plural(byGoal[String(g)] ?? 0, 'move', 'moves'))}</span>}
              <span className="goal-choice-mark" aria-hidden="true">{g === goal && <Icon name="check" size={18} />}</span>
            </button>
          ))}
        </div>
      )}
      <div
        className="goal-bar"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={now}
        aria-label={t(`Objectif atteint à ${now} %`, `Goal ${now}% reached`)}
      >
        <span style={{ width: `${now}%` }} />
      </div>
      {/* One line: the moves learnt of the goal, how long the rest takes at my pace, the trend. */}
      <p className="goal-moves muted small-text">
        {t(`${fmt(learnt)} / ${plural(total, 'coup', 'coups')}`, `${fmt(learnt)} / ${plural(total, 'move', 'moves')}`)}
        {!reached && h.pace > 0 && <> · {duration(Math.ceil(left / h.pace))}</>}
        {points !== 0 && (
          <>
            {' · '}
            <span className={points > 0 ? 'prep-up' : 'prep-down'}>
              {`${points > 0 ? '+' : '−'}${fmt(Math.abs(points))}`} {days === 1 ? t('depuis hier', 'since yesterday') : t(`en ${days} j`, `in ${days} d`)}
            </span>
          </>
        )}
      </p>
      {measured && reached && next !== undefined && !choosing && (
        <button type="button" className="btn btn-primary goal-next" onClick={() => choose(next)}>
          {t(`Passer à « ${goalName(next)} »`, `Go on to “${goalName(next)}”`)}
          {byGoal && <small>{t(`+${fmt(Math.max(0, byGoal[String(next)]! - total))} coups`, `+${fmt(Math.max(0, byGoal[String(next)]! - total))} moves`)}</small>}
        </button>
      )}
      {!measured && <p className="muted small-text">{t('Téléchargez les statistiques pour choisir un objectif.', 'Download the statistics to choose a goal.')}</p>}
    </section>
  );
}
