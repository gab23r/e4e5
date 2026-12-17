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

/** "environ 12 jours" / "environ 3 mois", for `n` days. */
function duration(n: number): string {
  if (n <= 1) return t('aujourd’hui', 'today');
  if (n < 60) return t(`environ ${plural(n, 'jour', 'jours')}`, `about ${plural(n, 'day', 'days')}`);
  const months = Math.round(n / 30);
  return t(`environ ${fmt(months)} mois`, `about ${plural(months, 'month', 'months')}`);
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
  const lost = h.inAWeek !== null ? now - pct(h.inAWeek) : 0;
  const choose = (g: Goal) => {
    setGoal(g);
    setChoosing(false);
  };

  return (
    <section className="goal" aria-labelledby="goal-title">
      <div className="goal-head">
        <div className="goal-name">
          <h3 id="goal-title">
            <span className="muted">{t('Objectif', 'Goal')}</span> {goalName(shown)}
          </h3>
          <p className="muted small-text">{goalReach(shown)}</p>
        </div>
        <span className="goal-pct">{t(`${now} %`, `${now}%`)}</span>
      </div>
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
      <p className="goal-moves">
        {reached
          ? t(`Les ${plural(total, 'coup', 'coups')} de l’objectif sont appris.`, `The goal’s ${plural(total, 'move', 'moves')} are learnt.`)
          : t(
              <>
                {plural(learnt, 'coup appris', 'coups appris')} sur {fmt(total)} · encore {fmt(left)}
                {h.pace > 0 && <>, {duration(Math.ceil(left / h.pace))} à votre rythme</>}
              </>,
              <>
                {plural(learnt, 'move', 'moves')} learnt of {fmt(total)} · {fmt(left)} to go
                {h.pace > 0 && <>, {duration(Math.ceil(left / h.pace))} at your pace</>}
              </>,
            )}
      </p>
      {(points !== 0 || lost > 0) && (
        <p className="muted small-text">
          {points !== 0 && (
            <span className={points > 0 ? 'prep-up' : 'prep-down'}>
              {t(
                `${points > 0 ? '+' : '−'}${plural(Math.abs(points), 'point', 'points')} ${days === 1 ? 'depuis hier' : `en ${days} jours`}`,
                `${points > 0 ? '+' : '−'}${plural(Math.abs(points), 'point', 'points')} ${days === 1 ? 'since yesterday' : `in ${days} days`}`,
              )}
              {lost > 0 ? ' · ' : '.'}
            </span>
          )}
          {lost > 0 && t(`Sans entraînement, ${pct(h.inAWeek!)} % dans une semaine.`, `Without training, ${pct(h.inAWeek!)}% in a week.`)}
        </p>
      )}
      {measured && reached && next !== undefined && !choosing && (
        <button type="button" className="btn btn-primary goal-next" onClick={() => choose(next)}>
          {t(`Passer à « ${goalName(next)} »`, `Go on to “${goalName(next)}”`)}
          {byGoal && <small>{t(`+${fmt(Math.max(0, byGoal[String(next)]! - total))} coups`, `+${fmt(Math.max(0, byGoal[String(next)]! - total))} moves`)}</small>}
        </button>
      )}
      {measured ? (
        <>
          <button type="button" className="link goal-change" aria-expanded={choosing} aria-controls="goal-choices" onClick={() => setChoosing(!choosing)}>
            {choosing ? t('Garder cet objectif', 'Keep this goal') : t('Changer d’objectif', 'Change the goal')}
            <Icon name="chevronDown" size={16} />
          </button>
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
        </>
      ) : (
        <p className="muted small-text">
          {t('Téléchargez les statistiques pour choisir un objectif : sans elles, chaque ligne compte jusqu’au bout.', 'Download the statistics to choose a goal: without them, every line counts to its end.')}
        </p>
      )}
    </section>
  );
}
