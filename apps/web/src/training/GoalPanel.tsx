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
  const { total, learnt, due, byGoal, measured } = h.goal;
  // The goal's moves in one bar: known (dark), learnt but due today (light), still to learn (empty).
  const known = Math.max(0, learnt - due);
  const share = (n: number) => (total > 0 ? (100 * n) / total : 0);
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
        <span className="goal-score">
          <span className="goal-pct">{t(`${now} %`, `${now}%`)}</span>
          {/* The score's change: points of percentage, not moves. */}
          {points !== 0 && (
            <span className={`goal-trend ${points > 0 ? 'prep-up' : 'prep-down'}`}>
              {`${points > 0 ? '+' : '−'}${fmt(Math.abs(points))} pts`} {days === 1 ? t('depuis hier', 'since yesterday') : t(`en ${days} j`, `in ${days} d`)}
            </span>
          )}
        </span>
      </div>
      {choosing && (
        <div id="goal-choices" className="goal-choices" role="radiogroup" aria-label={t('Objectif', 'Goal')}>
          <p className="goal-explain muted small-text">
            {t(
              'Jusqu’où apprendre chaque ligne : elle s’arrête quand sa position devient plus rare que le seuil dans les parties de votre niveau. Plus le seuil est bas, plus les lignes sont longues.',
              'How deep to learn each line: it stops when its position gets rarer than the cut in the games at your level. The lower the cut, the longer the lines.',
            )}
          </p>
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
        role="img"
        aria-label={t(
          `${fmt(known)} coups sus, ${fmt(due)} à revoir aujourd’hui, ${fmt(left)} à apprendre, sur ${fmt(total)}`,
          `${fmt(known)} moves known, ${fmt(due)} to review today, ${fmt(left)} to learn, of ${fmt(total)}`,
        )}
      >
        <span className="known" style={{ width: `${share(known)}%` }} />
        <span className="due" style={{ width: `${share(due)}%` }} />
      </div>
      {/* The bar's parts in words (its legend), how long the rest takes at my pace. */}
      <p className="goal-moves small-text">
        <span className="goal-key known">{t(`${fmt(known)} sus`, `${fmt(known)} known`)}</span>
        {due > 0 && <span className="goal-key due">{t(`${fmt(due)} à revoir`, `${fmt(due)} to review`)}</span>}
        {left > 0 && (
          <span className="goal-key left">
            {t(`${fmt(left)} à apprendre`, `${fmt(left)} to learn`)}
            {h.pace > 0 && <span className="muted"> · {duration(Math.ceil(left / h.pace))}</span>}
          </span>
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
